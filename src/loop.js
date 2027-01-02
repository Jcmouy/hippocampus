// hippo loop: list, add, close, drop, snooze, date, mark as waiting or reopen one open loop by a few of its words, so neither Claude nor the user has to
// read and rewrite open-loops.md by hand. Every change keeps the line (a closed loop stays as "- [x] ... done DATE"),
// and closing a repeating loop adds its next copy. No model call.
"use strict";
const fs = require("fs");
const L = require("./lib");

const ACTIONS = ["list", "next", "add", "close", "drop", "snooze", "due", "wait", "small", "reopen", "archive"];
const USAGE = "hippo loop close|drop|snooze|due <words from the loop> [--day YYYY-MM-DD | --days N]  (snooze: 7 days unless told)\n"
  + "hippo loop add \"<text>\" [--project name] [--due YYYY-MM-DD] [--when word] [--every week] [--after YYYY-MM-DD] [--waiting-on who] [--needs \"words from the loop it waits for\"] [--small] [--force]\n"
  + "hippo loop wait <words from the loop> --on <who> | --off  (waiting on someone else: shown apart, never offered as old)\n"
  + "hippo loop reopen <words from a closed loop>  (undoes a close or a drop, also one moved to open-loops-archive.md)\n"
  + "hippo loop list [words] [--project name] [--limit N] [--waiting] [--json]  (open loops only, in the session-start order; --json for other apps)\n"
  + "hippo loop small <words from the loop> [--off]  (marks a quick to-do, @size:small)\n"
  + "hippo loop next [--project name] [--quick] [--skip <words>]  (the one open loop to do now, and why; --quick: a small one; --skip: something else)\n"
  + "hippo loop archive [--days N] [--apply]  (moves loops closed more than N days ago to open-loops-archive.md; a dry run unless --apply)";

/** The words of a loop that matching looks at: its project and text, without its leading date and its @tags. */
const loopWords = (/** @type {string} */ line) => new Set(L.tokenize(L.loopText(String(line).replace(/^- \[[ x]\] /i, "")).replace(/^\d{4}-\d{2}-\d{2} /, "")));
/** The words that say what a loop is about: its text alone, without date, project and @tags (for near-copy checks). */
const textWords = (/** @type {string} */ line) => new Set(L.tokenize(L.loopText(String(line).replace(/^- \[[ x]\] /i, "")).replace(/^\d{4}-\d{2}-\d{2} /, "").replace(/^\([^)]*\) /, "")));
/** Open loops whose text holds every word asked for, as {i, line} (i is the line's index in the file). */
function find(lines, words) {
  const q = [...new Set(L.tokenize(words))];
  if (!q.length) return [];
  return lines.map((line, i) => ({ i, line })).filter((x) => /^- \[ \] /.test(x.line)).filter((x) => {
    const t = loopWords(x.line);
    return q.every((w) => t.has(w));
  });
}
/** Closed loop lines ("- [x] ..."), from open-loops.md and its archive. */
function closedLines(P) {
  return [P.loops, P.loopsArchive].filter((f) => f && fs.existsSync(f)).flatMap((f) => L.stripBom(fs.readFileSync(f, "utf8")).split(/\r?\n/)).filter((l) => /^- \[[xX]\] /.test(l));
}
/**
 * The open loops a loop names in its @needs (all of the words are in their text), leaving out itself and a repeating
 * loop (@every) whose copy was closed on or after the day this loop was written: that time is done, and the open copy
 * is the next time.
 * @param {string[]} open open loop lines, without "- [ ] "
 * @param {string} l
 * @param {string[]} closed closed loop lines
 */
function needed(open, l, closed) {
  const w = L.loopNeeds(l);
  if (!w) return [];
  const R = require("./repeat"), day = L.loopDate(l) || "";
  return find(open.map((x) => "- [ ] " + x), w).map((h) => h.line.slice(6)).filter((x) => x !== l)
    .filter((x) => !(L.loopEvery(x) && closed.some((c) => R.keyOf(c) === R.keyOf("- [ ] " + x) && ((c.match(/\s(?:done|dropped) (\d{4}-\d{2}-\d{2})\b/i) || [])[1] || "") >= day)));
}
/** Every open loop that a loop waits for, directly or through the loops those wait for. */
function chain(open, l, closed, acc = new Set(), depth = 0) {
  if (depth > 25) return acc;
  for (const x of needed(open, l, closed)) if (!acc.has(x)) { acc.add(x); chain(open, x, closed, acc, depth + 1); }
  return acc;
}
/**
 * The open loop that a loop waits for (@needs), or "" when none is open, so the loop can start. A loop never waits for
 * itself, and loops that wait for each other (A needs B, B needs A) hold neither one: hiding both would lose them.
 * @param {string[]} open open loop lines, without "- [ ] "
 * @param {string} l
 * @param {string[]} [closed] closed loop lines (for repeating loops)
 */
function blocker(open, l, closed = []) {
  return needed(open, l, closed).find((x) => !chain(open, x, closed).has(l)) || "";
}
/** Open loops that wait for each other through @needs (each is in the other's chain), so neither is held. */
function circular(open, l, closed = []) {
  return needed(open, l, closed).filter((x) => chain(open, x, closed).has(l));
}
/** A function that tells which open loop holds a loop back (@needs), with the vault's closed loops read once. */
function heldBy(P, open = L.openLoops(P)) {
  const closed = closedLines(P);
  return (/** @type {string} */ l) => blocker(open, l, closed);
}
/** The keys (L.waitKey) of the open loops held back by @needs right now. */
function heldKeys(P) {
  const open = L.openLoops(P), h = heldBy(P, open);
  return new Set(open.filter((l) => L.loopNeeds(l) && h(l)).map((l) => L.waitKey(l)));
}
/**
 * The open loops held back before (keys from heldKeys) that no open loop holds now; each is logged as ready today,
 * so its age as an old loop counts from now and the next session start names it once.
 */
function freedSince(P, before, { dropped = false } = {}) {
  if (!before.size) return [];
  const open = L.openLoops(P), h = heldBy(P, open);
  const freed = open.filter((l) => before.has(L.waitKey(l)) && !h(l));
  for (const l of freed) L.logAccess(P, "loop-ready", { key: L.waitKey(l), day: L.loopDate(l), freed: true, ...(dropped ? { dropped: true } : {}) });
  return freed;
}
/**
 * When each loop could last move again, from the access log: the newest session start that saw it held back (@needs)
 * or waiting on someone (loop-held), or the day it was freed or its wait ended (loop-ready). pending holds the keys of
 * loops freed from @needs that no session start has named yet (cue-ready).
 */
function readyMarks(P) {
  const since = new Map(), freed = new Map(), named = new Map(), dropped = new Set();
  for (const a of L.readJsonl(P.access)) {
    const t = Date.parse(a.ts);
    if (!(t > 0)) continue;
    if (a.tool === "loop-held") for (const k of [].concat(a.needs || [], a.waiting || [])) since.set(String(k), t);
    if (a.tool === "loop-held") for (const k of [].concat(a.needs || [])) freed.set(String(k), t);
    if (a.tool === "loop-ready" && a.key) { since.set(String(a.key), t); if (a.freed) freed.set(String(a.key), t); if (a.dropped) dropped.add(String(a.key)); else dropped.delete(String(a.key)); }
    if (a.tool === "cue-ready") for (const k of [].concat(a.keys || [])) named.set(String(k), t);
  }
  const pending = new Set([...freed].filter(([k, t]) => !(Number(named.get(k)) >= t)).map(([k]) => k));
  return { since, pending, dropped };
}
/** Days a loop has been open and free to move: from its date, or from when it last waited (readyMarks), the later. */
function startAge(l, marks, now = Date.now()) {
  const fromDate = L.loopDate(l) ? -(L.daysUntil(L.loopDate(l)) ?? 0) : null;
  const at = marks.since.get(L.waitKey(l));
  if (at === undefined) return fromDate;
  const fromMark = Math.max(0, Math.floor((now - Number(at)) / 864e5));
  return fromDate === null ? fromMark : Math.min(fromDate, fromMark);
}
/**
 * The fewest words, taken in order from the start of a loop's text, that pick out only that open loop, so a note can
 * show the exact command ("hippo loop close rotate turso token"). "" when no such words exist (two loops alike).
 */
function wordsFor(P, loop) {
  if (!fs.existsSync(P.loops)) return "";
  const lines = L.stripBom(fs.readFileSync(P.loops, "utf8")).split(/\r?\n/);
  const text = L.loopText(String(loop).replace(/^- \[ \] /, "")).replace(/^\d{4}-\d{2}-\d{2} /, "").replace(/^\([^)]*\) /, "");
  const picked = [];
  for (const w of text.split(/[^\p{L}\p{N}]+/u)) {
    const t = L.tokenize(w);
    if (t.length !== 1 || !/^[a-z0-9]+$/.test(w.toLowerCase().normalize("NFD").replace(/[\u0300-\u036F]/g, "")) || picked.some((p) => L.tokenize(p)[0] === t[0])) continue;
    picked.push(w.toLowerCase());
    const hits = find(lines, picked.join(" "));
    if (hits.length === 1 && hits[0].line.replace(/^- \[ \] /, "").trim() === String(loop).replace(/^- \[ \] /, "").trim()) return picked.join(" ");
    if (picked.length >= 8) break;
  }
  return "";
}
/** The day an action needs: --day, or today plus --days, or (for snooze) a week from today. "" when none fits. */
function dayFor(action, { day = "", days = "" } = {}) {
  if (day) return L.validDay(day);
  const n = days === "" ? (action === "snooze" ? 7 : NaN) : Number(days);
  if (!Number.isInteger(n) || n < 0 || n > 3660) return "";
  return L.dayOf(L.dayTime(L.today()) + n * 864e5 + 12 * 36e5); // noon, so a clock change never moves the day
}
/** A loop line without one @tag (also a quoted one, as @waiting:"the landlord"). */
const dropTag = (line, tag) => line.replace(new RegExp(`\\s*@${tag}:(?:"[^"]*"|\\S+)`, "g"), "").replace(/\s+$/, "");
/** Sets one @tag:value on a loop line, replacing any it had. */
const setTag = (line, tag, day) => `${dropTag(line, tag)} @${tag}:${day}`;
/**
 * Who a loop waits on, cleaned for the line: one line, no quotes or private text, 40 characters at most. bad is true
 * for a name that looks like a secret, an instruction or another @tag.
 */
function cleanWho(/** @type {unknown} */ v) {
  const who = L.stripInvisible(L.stripPrivate(String(v || ""))).replace(/["\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 40).trim();
  if (!/[\p{L}\p{N}]/u.test(who)) return { who: "", bad: false };
  return { who, bad: L.suspicious(who) || L.SECRET_PATTERNS.some(([re]) => re.test(who)) || /@\w+:/.test(who) };
}
/** The @waiting tag for a name: quoted when it has a space. */
const waitTag = (/** @type {string} */ who) => `@waiting:${/\s/.test(who) ? `"${who}"` : who}`;

/**
 * Changes one open loop. Returns { ok, message, before, after, added }: ok is false, with nothing written, when no loop
 * or more than one matches, or the day is missing or not a real date.
 * @param {any} P
 * @param {string} action close | drop | snooze | due | wait | small | reopen
 * @param {string} words
 * @param {{day?: string, days?: string | number, on?: string, off?: boolean}} [opts]
 */
function edit(P, action, words, opts = {}) {
  const fail = (/** @type {string} */ message) => ({ ok: false, message, before: "", after: "", added: /** @type {string[]} */ ([]) });
  if (!ACTIONS.includes(action) || action === "add" || action === "list" || action === "next" || action === "archive") return fail(`Unknown action "${action}". ${USAGE}`);
  if (!fs.existsSync(P.loops)) return fail("open-loops.md not found: there are no open loops.");
  const raw = fs.readFileSync(P.loops, "utf8"), eol = L.eolOf(raw);
  const lines = L.stripBom(raw).split(/\r?\n/);
  if (!L.tokenize(words).length) return fail(`Give a few words from the loop's own text (words like "the" or "to", and the date, don't count). Nothing was changed.\n${USAGE}`);
  if (action === "reopen") return reopen(P, lines, eol, words, fail);
  const { who, bad } = action === "wait" && !opts.off ? cleanWho(opts.on) : { who: "", bad: false };
  if (action === "wait" && !opts.off && !who) return fail(`wait needs who the loop waits on (--on dana, or --on "the landlord"), or --off to clear it. Nothing was changed.`);
  if (bad) return fail("That name looks like a secret or an instruction, so nothing was changed.");
  const hits = find(lines, words);
  if (!hits.length) return fail(`No open loop has all of these words: ${String(words).trim() || "(none given)"}. Nothing was changed.`);
  if (hits.length > 1) return fail(`${hits.length} open loops have these words; add a word or two so only one does. Nothing was changed.\n${hits.slice(0, 6).map((h) => `- ${L.loopText(h.line.replace(/^- \[ \] /, "")).slice(0, 120)}`).join("\n")}`);
  const { i, line } = hits[0];
  const text = line.replace(/^- \[ \] /, "").replace(/\s+$/, "");
  let after;
  if (action === "close") after = `- [x] ${text} done ${L.today()}`;
  else if (action === "drop") after = `- [x] ${text} dropped ${L.today()}`;
  else if (action === "wait") {
    if (opts.off && !L.loopWaiting(line)) return fail(`That loop waits on no one: ${L.loopText(text).slice(0, 160)}. Nothing was changed.`);
    // The same name again keeps the day the wait started (the cue's follow-up counts from it).
    if (!opts.off && L.loopWaiting(line).toLowerCase() === who.toLowerCase()) return { ok: true, message: `Already waiting on ${L.loopWaiting(line)}: ${L.loopText(text).slice(0, 160)}. Nothing was changed.`, before: line, after: line, added: [] };
    after = opts.off ? dropTag(line, "waiting") : `${dropTag(line, "waiting")} ${waitTag(who)}`;
  } else if (action === "small") {
    if (opts.off ? !L.loopSmall(line) : L.loopSmall(line)) return { ok: true, message: `${opts.off ? "Not marked small" : "Already marked small"}: ${L.loopText(text).slice(0, 160)}. Nothing was changed.`, before: line, after: line, added: [] };
    after = opts.off ? dropTag(line, "size") : `${dropTag(line, "size")} @size:small`;
  } else {
    const day = dayFor(action, { day: opts.day || "", days: opts.days === undefined ? "" : String(opts.days) });
    if (!day) return fail(`${action} needs a real day: --day YYYY-MM-DD or --days N${action === "due" ? "" : " (default 7)"}. Nothing was changed.`);
    if (action === "snooze" && !(L.daysUntil(day) > 0)) return fail(`A snooze needs a day after today (got ${day}). Nothing was changed.`);
    after = setTag(line, action === "snooze" ? "after" : "due", day);
  }
  const before = action === "close" || action === "drop" ? heldKeys(P) : new Set();
  lines[i] = after;
  L.writeAtomic(P.loops, lines.join(eol));
  // The day the wait started, for the cue's follow-up nudge (cue.followUpDays).
  if (action === "wait" && !opts.off) L.logAccess(P, "loop-wait", { key: L.waitKey(after), who, day: L.loopDate(text) });
  const added = action === "close" ? require("./repeat").renew(P) : [];
  // Loops that waited for this one (@needs) and now wait for no open loop.
  const freed = freedSince(P, before, { dropped: action === "drop" });
  // A wait that ended: the loop can move again from today (its age as an old loop counts from now).
  if (action === "wait" && opts.off) L.logAccess(P, "loop-ready", { key: L.waitKey(after), day: L.loopDate(text) });
  const note = action === "snooze" && L.loopDue(after) && L.loopAfter(after) > L.loopDue(after) ? ` (its due day ${L.loopDue(after)} comes first, so it stays hidden until it is overdue)` : "";
  const verb = { close: "Closed", drop: "Dropped", snooze: `Snoozed until ${L.loopAfter(after)}${note}`, due: `Due on ${L.loopDue(after)}`, wait: opts.off ? "No longer waiting" : `Waiting on ${who}`, small: opts.off ? "No longer marked small" : "Marked small" }[action];
  return { ok: true, message: `${verb}: ${L.loopText(text).slice(0, 160)}${added.length ? `\nNext repeat added: ${added.map((a) => L.loopShow(a.replace(/^- \[ \] /, ""))).join("; ")}` : ""}${freed.length ? (action === "drop" ? `\nNo longer held (it waited for the loop just dropped; drop it too if it depended on that one): ` : `\nNow ready (it waited for this one): `) + freed.map((l) => L.loopText(l).slice(0, 120)).join("; ") : ""}`, before: line, after, added };
}

/**
 * Opens a closed loop again ("- [x] ... done DATE" or "dropped DATE" back to "- [ ] ..."), for a close made by mistake.
 * When several closed loops match and they are all the same to-do (the closed copies of a repeat), the last one is
 * reopened. A repeat's next copy, added when it was closed, is taken out again if it is still open and unchanged;
 * a copy that was changed or closed stays, and the reopened line keeps @repeated so no third copy is made.
 */
function reopen(P, lines, eol, words, fail) {
  const R = require("./repeat");
  const q = [...new Set(L.tokenize(words))];
  const match = (/** @type {string[]} */ arr) => arr.map((line, i) => ({ i, line })).filter((x) => /^- \[x\] /i.test(x.line)).filter((x) => {
    const t = loopWords("- [ ] " + R.body(x.line));
    return q.every((w) => t.has(w));
  });
  // A loop moved to open-loops-archive.md (hippo loop archive) is looked for there only when none in open-loops.md matches.
  let hits = match(lines), arch = /** @type {{lines: string[], eol: string} | null} */ (null);
  if (!hits.length && fs.existsSync(P.loopsArchive)) {
    const raw = fs.readFileSync(P.loopsArchive, "utf8");
    arch = { lines: L.stripBom(raw).split(/\r?\n/), eol: L.eolOf(raw) };
    hits = match(arch.lines);
  }
  if (!hits.length) return fail(`No closed loop has all of these words: ${String(words).trim()}. Nothing was changed.`);
  const same = (/** @type {string} */ l) => R.keyOf(l).replace(/\s*@(?:repeated|every):\S+/g, "").trim();
  if (hits.length > 1 && new Set(hits.map((h) => same(h.line))).size > 1) return fail(`${hits.length} closed loops have these words; add a word or two so only one does. Nothing was changed.\n${hits.slice(-6).reverse().map((h) => `- ${L.loopText(R.body(h.line)).slice(0, 120)}`).join("\n")}`);
  const { i, line } = hits[hits.length - 1];
  let text = R.body(line), note = "";
  if (/@repeated:\S+/.test(text)) {
    // Its next copy is taken out only when it is still open and exactly as it was added; otherwise the line keeps
    // @repeated, so closing it again adds no third copy. (A line from the archive was above every open line.)
    const k = same(line), every = line.replace(/@repeated:(\S+)/, "@every:$1"), from = arch ? -1 : i;
    const j = lines.findIndex((x, n) => n > from && /^- \[ \] /.test(x) && same(x) === k);
    const day = j > from ? (lines[j].match(/^- \[ \] (\d{4}-\d{2}-\d{2}) /) || [])[1] || "" : "";
    if (j > from && lines[j].trim() === R.nextLine(every, day)) { lines.splice(j, 1); text = R.body(every); note = "\nIts next copy, added when it was closed, was taken out."; }
    else note = "\nIts next copy was changed or closed since, so it stays; this one stays marked as repeated, so closing it again adds no copy.";
  }
  // A note written after the close ("done 2026-12-07 (codes already 12 characters)") is what was learned: it stays.
  const kept = ((line.match(/\s(?:done|dropped) \d{4}-\d{2}-\d{2}\b(.*)$/i) || [])[1] || "").replace(/^[\s.,;:-]+/, "").trim();
  const after = `- [ ] ${text}${kept ? ` ${kept}` : ""}`;
  if (!arch) { lines[i] = after; L.writeAtomic(P.loops, lines.join(eol)); }
  else {
    // Back at the end of open-loops.md first, then out of the archive: a stop in between leaves a copy, never a loss.
    let n = lines.length;
    while (n > 0 && !lines[n - 1].trim()) n--;
    lines.splice(n, 0, after);
    if (!lines.length || lines[lines.length - 1] !== "") lines.push("");
    L.writeAtomic(P.loops, lines.join(eol));
    arch.lines.splice(i, 1);
    L.writeAtomic(P.loopsArchive, arch.lines.join(arch.eol));
    note += "\nIt was in open-loops-archive.md and is back in open-loops.md.";
  }
  return { ok: true, message: `Reopened: ${L.loopText(after.slice(6)).slice(0, 160)}${note}`, before: line, after, added: /** @type {string[]} */ ([]) };
}

/**
 * Moves closed loops ("- [x] ... done DATE" or "dropped DATE") closed more than `days` days ago from open-loops.md to
 * open-loops-archive.md, oldest first, so the file the tools read every session stays short. Nothing is deleted:
 * reopen and metrics read the archive too. A dry run (nothing written) unless apply. Returns { lines, message }.
 * @param {any} P
 * @param {{days?: number | string, apply?: boolean}} [o]
 */
function archive(P, o = {}) {
  // A --days that is not a whole number is refused, not read as the default.
  const days = o.days === undefined || o.days === null ? Number(L.config(P).loops.archiveDays) : /^\s*-?\d+(?:\.\d+)?\s*$/.test(String(o.days)) ? Number(o.days) : NaN;
  if (!(days >= 0) || !Number.isInteger(days)) return { lines: [], message: `--days needs a whole number of days (got ${L.stripInvisible(String(o.days)).slice(0, 20)}). Nothing was moved.`, ok: false };
  if (!fs.existsSync(P.loops)) return { lines: [], message: "open-loops.md not found: nothing to archive.", ok: true };
  const raw = fs.readFileSync(P.loops, "utf8"), eol = L.eolOf(raw);
  const lines = L.stripBom(raw).split(/\r?\n/);
  const closedOn = (/** @type {string} */ l) => L.validDay((l.match(/\s(?:done|dropped) (\d{4}-\d{2}-\d{2})\b/i) || [])[1] || "");
  // A repeat waiting for its next copy (closed with @every, not yet renewed) stays until session start adds the copy.
  const old = lines.filter((l) => /^- \[x\] /i.test(l) && !L.loopEvery(l) && closedOn(l) && -(L.daysUntil(closedOn(l)) ?? 0) > days);
  if (!old.length) return { lines: [], message: `No loop was closed more than ${days} days ago: nothing to archive.`, ok: true };
  const head = `${old.length} loop${old.length > 1 ? "s" : ""} closed more than ${days} days ago`;
  if (!o.apply) return { lines: old, message: `${head} would move to open-loops-archive.md (nothing is deleted; hippo loop reopen still finds them):\n${old.slice(0, 10).map((l) => `- ${L.redact(L.stripInvisible(L.loopText(require("./repeat").body(l)))).slice(0, 110)}`).join("\n")}${old.length > 10 ? `\n- ...and ${old.length - 10} more` : ""}\nAdd --apply to move them.`, ok: true };
  // A new archive takes the line endings of open-loops.md (CRLF on a Windows vault).
  const cur = fs.existsSync(P.loopsArchive) ? fs.readFileSync(P.loopsArchive, "utf8") : ["# Open loops archive", "Closed loops moved here from open-loops.md by hippo loop archive. Nothing here is deleted; hippo loop reopen <words> brings one back.", "", ""].join(eol);
  const aeol = L.eolOf(cur);
  // The archive first, then open-loops.md: a stop in between leaves a copy in both, never a loss.
  L.writeAtomic(P.loopsArchive, `${cur}${cur.endsWith("\n") ? "" : aeol}${old.join(aeol)}${aeol}`);
  const set = new Set(old);
  L.writeAtomic(P.loops, lines.filter((l) => !set.has(l)).join(eol));
  return { lines: old, message: `Moved ${head} to open-loops-archive.md.`, ok: true };
}

/**
 * The open loops as text, in the session-start order (due soon, then trigger matches, then the context's project, then
 * newest first). Shared by hippo loop list and the MCP memory_open_loops. words keeps loops that have them all;
 * project keeps that project's loops; waiting keeps those waiting on someone else (@waiting); limit 0 lists all.
 * @param {any} P
 * @param {{context?: string, branch?: string, limit?: number, words?: string, project?: string, waiting?: boolean, more?: string}} [o]
 */
/**
 * The open loops `list` shows, filtered and ranked: those to apply now (due soon, or their trigger matches the context),
 * then the rest up to the limit, and how many more there are.
 */
function ranked(P, o = {}) {
  let loops = L.openLoops(P);
  const proj = o.project ? require("./deadends").projectName(o.project).toLowerCase() : "";
  if (proj) loops = loops.filter((l) => ((l.match(/^\d{4}-\d{2}-\d{2} \(([^)]*)\)/) || [])[1] || "").toLowerCase() === proj);
  if (o.waiting) loops = loops.filter((l) => L.loopWaiting(l));
  if (o.words && L.tokenize(o.words).length) { const keep = new Set(find(loops.map((l) => "- [ ] " + l), o.words).map((h) => h.i)); loops = loops.filter((_, n) => keep.has(n)); }
  const ctx = String(o.context || "");
  const lim = Number.isFinite(o.limit) && Number(o.limit) >= 0 ? Math.floor(Number(o.limit)) : 15;
  const all = loops.length ? require("./cue").rankLoops(loops, ctx, { dueDays: L.config(P).cue.dueDays, branch: o.branch || "" }) : [];
  const due = all.filter((x) => x.due || (ctx && x.hit));
  const rest = all.filter((x) => !due.includes(x)).slice(0, lim ? Math.max(0, lim - due.length) : undefined);
  return { due, rest, left: all.length - due.length - rest.length, filtered: Boolean(proj || o.words || o.waiting), project: proj };
}

function list(P, o = {}) {
  const { due, rest, left, filtered, project } = ranked(P, o);
  if (!due.length && !rest.length) return o.waiting && !project && !o.words ? "No open loop waits on someone else." : filtered ? "No open loop matches." : "No open loops.";
  const held = heldBy(P);
  const show = (/** @type {string} */ l) => { const b = held(l); return L.stripInvisible(L.redact((b ? `[after: ${L.loopText(b).replace(/^\d{4}-\d{2}-\d{2} (\([^)]*\) )?/, "").slice(0, 60)}] ` : "") + L.loopShow(l))); };
  return [
    ...(due.length ? [due.some((x) => x.due) ? "Apply now (due soon, or their trigger matches the context):" : "Apply now (their trigger matches the context):", ...due.map((x) => "- " + show(x.l)), ""] : []),
    ...(due.length && rest.length ? ["Other open loops:"] : []),
    ...rest.map((x) => { const t = x.snoozed ? [] : L.loopTriggers(x.l); return "- " + show(x.l) + (t.length ? ` (when: ${t.join(", ")})` : ""); }),
    ...(left > 0 ? [`...and ${left} more ${o.more || "(call again with limit 0 to list them all)"}`] : []),
  ].join("\n").trim();
}

/**
 * The same loops as data, for other apps (`hippo loop list --json`): each with the day it was added, its project, its
 * text without tags (redacted), whether it is to apply now, and its due day, triggers and who it waits on.
 */
function listData(P, o = {}) {
  const { due, rest, left } = ranked(P, o);
  const item = (/** @type {{ l: string }} */ x, /** @type {boolean} */ now) => {
    const m = x.l.match(/^(\d{4}-\d{2}-\d{2})? ?(?:\(([^)]*)\) )?/) || [];
    return { added: m[1] || "", project: m[2] || "", text: L.stripInvisible(L.redact(L.loopText(x.l).replace(/^\d{4}-\d{2}-\d{2} (\([^)]*\) )?/, ""))), now, due: L.loopDueDay(x.l) || "", when: L.loopTriggers(x.l), waiting: L.loopWaiting(x.l) };
  };
  return { loops: [...due.map((x) => item(x, true)), ...rest.map((x) => item(x, false))], more: left };
}

/**
 * The one open loop to do now, and why: due or overdue first (soonest first), then one whose trigger matches the folder
 * or branch, then one just freed by the loop it waited for, then this project's, then the one free to move for the
 * longest. Snoozed loops, loops held back by @needs, loops waiting on someone else and reminders that come up only on
 * their trigger (@when) are skipped unless due. quick keeps only loops marked @size:small. skip leaves out the loops
 * with all of those words ("something else"), and changes nothing in the file.
 * @param {any} P
 * @param {{context?: string, branch?: string, project?: string, quick?: boolean, skip?: string | string[], log?: boolean}} [o]
 */
function next(P, o = {}) {
  let open = L.openLoops(P);
  const all = open;
  const proj = o.project ? require("./deadends").projectName(o.project).toLowerCase() : "";
  if (proj) open = open.filter((l) => ((l.match(/^\d{4}-\d{2}-\d{2} \(([^)]*)\)/) || [])[1] || "").toLowerCase() === proj);
  if (!open.length) return proj ? "No open loop matches." : "No open loops.";
  const held = heldBy(P, all), marks = readyMarks(P), ctx = String(o.context || "");
  // "Something else": the loops with all of the words of a --skip are left out this time.
  const passed = new Set(), skips = [].concat(o.skip ?? []).map((s) => String(s ?? "").slice(0, 200));
  if (skips.some((s) => !L.tokenize(s).length)) return 'Say which loop to skip with a few words from it, like: hippo loop next --skip "billing module". Nothing was skipped.';
  for (const w of skips) {
    const hits = find(open.map((l) => "- [ ] " + l), w);
    if (!hits.length) return `No open loop has all of the words "${L.stripInvisible(L.redact(w)).slice(0, 60)}", so nothing was skipped. Give a few words from the loop to skip.`;
    for (const h of hits) passed.add(L.waitKey(open[h.i]));
  }
  if (passed.size) L.logAccess(P, "loop-skip", { keys: [...passed] }); // the session start does not bring a skipped pick back
  const ranked = require("./cue").rankLoops(open, ctx, { dueDays: L.config(P).cue.dueDays, branch: o.branch || "" });
  const skip = { held: 0, waiting: 0, snoozed: 0, trigger: 0, big: 0, passed: 0 };
  const free = ranked.filter((x) => {
    if (passed.has(L.waitKey(x.l))) return !++skip.passed;
    if (x.snoozed) return !++skip.snoozed;
    if (held(x.l)) return !++skip.held;
    if (L.loopWaiting(x.l) && !x.due) return !++skip.waiting;
    // "Remind me when I touch X": it comes up when X does, as in the session-start note.
    if (x.triggers && !x.hit && !x.due) return !++skip.trigger;
    if (o.quick && !L.loopSmall(x.l)) return !++skip.big;
    return true;
  });
  if (!free.length) {
    if (o.quick && skip.big) return skip.passed ? `No other open loop marked small is free to move now (${skip.passed} skipped).` : "No open loop marked small is free to move now. Mark a quick one with: hippo loop small <words from it>";
    const why = [skip.passed && `${skip.passed} skipped`, skip.held && `${skip.held} wait for another loop`, skip.waiting && `${skip.waiting} wait on someone else`, skip.trigger && `${skip.trigger} come up only on their trigger`, skip.snoozed && `${skip.snoozed} snoozed`].filter(Boolean).join(", ");
    return `No open loop is free to move now${why ? ` (${why})` : ""}.`;
  }
  const D = require("./deadends"), here = ctx ? String(D.projectOf(ctx) || "").toLowerCase() : "";
  const ours = (/** @type {string} */ l) => !!here && D.tagFits(((l.match(/^\d{4}-\d{2}-\d{2} \(([^)]*)\)/) || [])[1] || "").toLowerCase(), here);
  const age = (/** @type {any} */ x) => startAge(x.l, marks) ?? 0;
  const tier = (/** @type {any} */ x) => (x.due ? 0 : x.hit ? 1 : marks.pending.has(L.waitKey(x.l)) ? 2 : ours(x.l) ? 3 : 4);
  const best = [...free].sort((a, b) => tier(a) - tier(b) || (a.due && b.due ? (a.left ?? 0) - (b.left ?? 0) : 0) || age(b) - age(a))[0];
  const t = tier(best), left = best.left;
  const why = t === 0 ? (best.back && L.loopDueDay(best.l, L.config(P).cue.dueDays) === "" ? "its snooze just ended" : left === null ? "it is due" : left < 0 ? `it is ${-left} day${left === -1 ? "" : "s"} overdue` : left === 0 ? "it is due today" : `it is due in ${left} day${left === 1 ? "" : "s"}`)
    : t === 1 ? "its trigger matches this folder or branch"
    : t === 2 ? (marks.dropped.has(L.waitKey(best.l)) ? "the loop it waited for was dropped, not done, so check it still makes sense" : "the loop it waited for is done")
    : t === 3 ? `it has been free to move for ${age(best)} day${age(best) === 1 ? "" : "s"}, the longest of this project's ${passed.size ? "other " : ""}open loops`
    : `it has been free to move for ${age(best)} day${age(best) === 1 ? "" : "s"}, the longest of the ${passed.size ? "other " : ""}open loops`;
  const w = wordsFor(P, best.l);
  if (o.log !== false) L.logAccess(P, "loop-next", { key: L.waitKey(best.l), tier: t, ...(o.quick ? { quick: true } : {}) }); // metrics: how often it is asked, and whether its pick gets done
  return L.stripInvisible(L.redact([
    `Next: ${L.loopShow(best.l)}`,
    `Why: ${why}.`,
    ...(w ? [`Done? hippo loop close ${w}   Not now? hippo loop snooze ${w}`] : []),
    ...(free.length > 1 ? [`(${free.length - 1} other open loop${free.length === 2 ? " is" : "s are"} ${o.quick ? "small and " : ""}free to move; hippo loop list shows them.)`] : []),
  ].join("\n")));
}

/**
 * Adds one open loop: "- [ ] <today> (<project>) <text> [@due:..] [@when:..] [@every:..] [@after:..] [@waiting:..]".
 * <private>...</private> text never reaches the file (it becomes "[private]"). Refuses a text
 * that looks like a secret or an instruction, a bad day or repeat, and (unless force) a loop that looks like one
 * already open in the same project (decay.loopDupes of all their words alike, or 60% of the new words already in it), naming it, so the same to-do is not written twice.
 * @param {any} P
 * @param {string} text
 * @param {{project?: string, due?: string, when?: string, every?: string, after?: string, waitingOn?: string, needs?: string, small?: boolean, force?: boolean}} [o]
 */
function add(P, text, o = {}) {
  const fail = (/** @type {string} */ message) => ({ ok: false, message, line: "" });
  const t = L.stripInvisible(L.stripPrivate(text)).replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim().replace(/^- \[[ x]\] /i, "").replace(/^\d{4}-\d{2}-\d{2} /, "");
  if (!t || !L.tokenize(t).length) return fail(`Say what the loop is: ${USAGE}`);
  if (/@(?:due|when|every|after|waiting|needs|repeated|size):/.test(t)) return fail("Put due days, triggers, repeats, who it waits on, the loop it waits for and a quick size in --due, --when, --every, --after, --waiting-on, --needs and --small, not in the text. Nothing was added.");
  if (L.suspicious(t) || L.SECRET_PATTERNS.some(([re]) => re.test(t))) return fail("That text looks like a secret or an instruction, so it was not added. Nothing was added.");
  const tags = [];
  for (const [k, v] of [["due", o.due], ["after", o.after]]) if (v) { if (!L.validDay(v)) return fail(`--${k} needs a real day as YYYY-MM-DD (got ${v}). Nothing was added.`); tags.push(`@${k}:${v}`); }
  if (o.after && !(L.daysUntil(o.after) > 0)) return fail(`--after needs a day after today, as a snooze does (got ${o.after}). Nothing was added.`);
  const late = o.after && o.due && o.after > o.due ? ` (its due day ${o.due} comes first, so it stays hidden until it is overdue)` : "";
  if (o.small) tags.push("@size:small");
  if (o.every) { if (!L.parseEvery(o.every)) return fail(`--every needs a repeat such as day, week, month, year or 2w (got ${o.every}). Nothing was added.`); tags.push(`@every:${o.every}`); }
  const when = L.stripInvisible(L.stripPrivate(o.when || "")).replace(/["\r\n]+/g, " ").trim();
  if (when && (L.suspicious(when) || L.SECRET_PATTERNS.some(([re]) => re.test(when)))) return fail("That trigger looks like a secret or an instruction, so it was not added. Nothing was added.");
  if (when) tags.push(/\s/.test(when) ? `@when:"${when}"` : `@when:${when}`);
  if (o.waitingOn !== undefined) {
    const { who, bad } = cleanWho(o.waitingOn);
    if (!who || bad) return fail(`--waiting-on needs a name${bad ? " that does not look like a secret or an instruction" : ""} (--waiting-on dana, or --waiting-on "the landlord"). Nothing was added.`);
    tags.push(waitTag(who));
  }
  if (o.needs !== undefined) {
    const nw = L.stripInvisible(L.stripPrivate(String(o.needs))).replace(/["\r\n]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
    const hits = nw && L.tokenize(nw).length ? find(L.openLoops(P).map((l) => "- [ ] " + l), nw) : [];
    if (hits.length !== 1) return fail(`--needs takes a few words from the one open loop this one waits for; ${hits.length ? `${hits.length} open loops have them, add a word` : "no open loop has all of them"}. Nothing was added.`);
    tags.push(/\s/.test(nw) ? `@needs:"${nw}"` : `@needs:${nw}`);
  }
  const D = require("./deadends");
  const proj = /^\([^)]*\) /.test(t) ? "" : D.projectName(o.project || "") || D.projectOf(o.project === undefined ? process.cwd() : "");
  const line = `${L.today()} ${proj ? `(${proj}) ` : ""}${t.slice(0, 240)}${tags.length ? " " + tags.join(" ") : ""}`;
  const tag = ((line.match(/^\d{4}-\d{2}-\d{2} \(([^)]*)\)/) || [])[1] || "").toLowerCase();
  const w = textWords(line), min = Number(L.config(P).decay.loopDupes) || 0.4;
  let best = { l: "", score: 0, same: false };
  for (const l of L.openLoops(P)) {
    const lt = ((l.match(/^\d{4}-\d{2}-\d{2} \(([^)]*)\)/) || [])[1] || "").toLowerCase();
    if (tag && lt && tag !== lt) continue;
    const o2 = textWords(l);
    let n = 0;
    for (const x of w) if (o2.has(x)) n++;
    const score = n / (w.size + o2.size - n || 1), same = score >= 0.999;
    // Alike by all their words (as hippo decay counts), or most of the new words already in one longer open loop.
    if (!same && (n < 3 || (score < min && n / w.size < 0.6))) continue;
    if (same || (!best.same && score > best.score) || !best.l) best = { l, score, same };
  }
  if (best.l && (best.same || !o.force))
    return fail(`${best.same ? "The same loop is already open" : "A loop like this is already open"}: ${L.loopText(best.l).slice(0, 160)}\nAdd to that one instead${best.same ? "" : ", or add this one anyway with --force"}. Nothing was added.`);
  const cur = fs.existsSync(P.loops) ? fs.readFileSync(P.loops, "utf8") : "# Open loops\nFormat: `- [ ] YYYY-MM-DD (project) text`. Close with `- [x] ... done YYYY-MM-DD`; never delete.\n\n";
  const eol = L.eolOf(cur);
  L.writeAtomic(P.loops, `${cur}${cur.endsWith("\n") || !cur ? "" : eol}- [ ] ${line}${eol}`);
  return { ok: true, message: `Added: ${L.loopShow(line)}${late}`, line };
}

function run(argv) {
  const P = L.paths(L.vaultDir(argv));
  const words = L.positional(argv, ["--day", "--days", "--project", "--due", "--when", "--every", "--after", "--limit", "--on", "--waiting-on", "--needs"]);
  const action = words.shift() || "";
  if (!action || !ACTIONS.includes(action)) { console.error(USAGE); process.exit(2); }
  if (action === "list") {
    const pr = L.opt(argv, "--project"), lim = L.opt(argv, "--limit");
    if (lim !== undefined && lim !== "" && !/^\d+$/.test(lim)) { console.error(`--limit needs a whole number (0 lists them all; got ${L.stripInvisible(lim).slice(0, 20)}). Nothing was listed.`); process.exit(2); }
    const o = { context: pr || process.cwd(), branch: pr ? "" : L.gitBranch(process.cwd()), project: pr || "", words: words.join(" "), waiting: L.flag(argv, "--waiting"), limit: lim === undefined || lim === "" ? 0 : Number(lim), more: "(add --limit 0 to list them all)" };
    console.log(L.flag(argv, "--json") ? JSON.stringify(listData(P, o)) : list(P, o));
    return;
  }
  if (action === "next") {
    const pr = L.opt(argv, "--project");
    const skip = argv.flatMap((x, i) => (x === "--skip" ? [argv[i + 1] === undefined || /^--/.test(argv[i + 1]) ? "" : argv[i + 1]] : []));
    console.log(next(P, { context: pr || process.cwd(), branch: pr ? "" : L.gitBranch(process.cwd()), project: pr || "", quick: L.flag(argv, "--quick"), skip }));
    return;
  }
  if (action === "archive") {
    const d = L.opt(argv, "--days");
    const r = archive(P, { days: d === "" || d === undefined ? undefined : d, apply: L.flag(argv, "--apply") });
    (r.ok ? console.log : console.error)(r.message);
    if (!r.ok) process.exit(1);
    return;
  }
  const r = action === "add"
    ? add(P, words.join(" "), { project: argv.includes("--project") ? L.opt(argv, "--project") : undefined, due: L.opt(argv, "--due"), when: L.opt(argv, "--when"), every: L.opt(argv, "--every"), after: L.opt(argv, "--after"), waitingOn: argv.includes("--waiting-on") ? L.opt(argv, "--waiting-on") : undefined, needs: argv.includes("--needs") ? L.opt(argv, "--needs") : undefined, small: L.flag(argv, "--small"), force: L.flag(argv, "--force") })
    : edit(P, action, words.join(" "), { day: L.opt(argv, "--day") || "", days: L.opt(argv, "--days") ?? undefined, on: L.opt(argv, "--on"), off: L.flag(argv, "--off") });
  (r.ok ? console.log : console.error)(r.message);
  if (!r.ok) process.exit(1);
  // A close or a drop goes straight on to what to do next, without counting it as asked for (no "picked" follow-up).
  if ((action === "close" || action === "drop") && r.after !== r.before) {
    const n = next(P, { context: process.cwd(), branch: L.gitBranch(process.cwd()), log: false });
    if (/^Next: /.test(n)) console.log(n);
  }
}
module.exports = { edit, add, list, listData, next, find, needed, blocker, circular, closedLines, heldBy, heldKeys, freedSince, readyMarks, startAge, archive, wordsFor, dayFor, cleanWho, waitTag, run, ACTIONS, USAGE };
