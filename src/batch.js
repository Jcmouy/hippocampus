// hippo batch: the routine to-do fixes of the weekly review, gathered into one list the user approves with one yes.
// Only changes whose evidence is mechanical go in: a deadline the to-do's own text names (set as @due), a to-do whose
// text says it waits on someone (marked @waiting), the second copy of a to-do written twice word for word (dropped), a
// to-do shown at session start snoozeShows times or more, on 3 different days or more, and never touched (snoozed
// snoozeDays days; one the batch snoozed before that comes back untouched is offered as a drop instead), a to-do nobody
// could move for dropDays days and that no other open to-do waits for (dropped), and closed to-dos old enough for the
// archive (moved). A kind of fix named in automation.batchSkip is left out (the weekly check offers that once a kind
// was skipped in 3 batches). Anything that needs
// judgment stays in the weekly report for the user. Every change goes through hippo loop's own code (nothing is ever
// deleted: a drop is "- [x] ... dropped DATE"), the files are copied first, and hippo batch --undo puts them back.
// Usage: hippo batch                     -> the list (changes nothing)
//        hippo batch --apply [--check code] [--skip 2,5] -> make every change on the list except the numbers skipped
//                                          (--check: only if the list is still the one shown, by its code)
//        hippo batch --undo 3              -> put back change 3 alone, if its to-do is still as the batch left it
//        hippo batch --undo [--force]      -> put open-loops.md and its archive back as they were before the last --apply
//                                          (refused when they changed since, unless --force)
"use strict";
const fs = require("fs");
const path = require("path");
const L = require("./lib");

const undoFile = (P) => path.join(P.vault, ".batch-undo.json");
/** Who a to-do waits on, read from its own words ("waiting for Dana", "esperando a Dana"), or "someone". */
function whoFrom(text) {
  const m = String(text).match(/\b(?:wait(?:ing)?\s+(?:for|on)|awaiting|esperando(?:\s+respuesta\s+de)?|esperar(?:\s+respuesta\s+de)?|a\s+la\s+espera\s+de)\s+(the\s+|a\s+|an\s+|al\s+|la\s+|el\s+|del\s+|a\s+)?([\p{L}][\p{L}\p{N}-]{1,30})((?:'|\u2019)s\b)?/iu);
  const w = m ? m[2] : "";
  if (!w || L.STOPWORDS.has(w.toLowerCase()) || /^(que|por|respuesta|reply|answer|review|approval|it|them|this|that)$/i.test(w)) return "someone";
  // "wait for the owner's review" waits on the owner: the article stays with a common noun, a name stands alone.
  const art = m && m[1] && /^(the|al|la|el|del)\s+$/i.test(m[1]) ? m[1].trim().toLowerCase().replace(/^al$/, "el").replace(/^del$/, "el") + " " : "";
  return require("./loop").cleanWho(art + w).who || "someone";
}

/** The kind of a fix, as automation.batchSkip and the skip counts name it. */
const KINDS = { due: "deadline from the text", wait: "waiting from the text", copy: "exact copy", old: "untouched for long", snooze: "snooze", "drop-snoozed": "snoozed and still untouched", archive: "archive" };
const kindOf = (x) => (x.action === "drop" ? (x.exact ? "copy" : x.snoozed ? "drop-snoozed" : "old") : x.action);
/** The to-dos the batch snoozed before: waitKey -> day. */
function snoozedBefore(P) {
  const m = new Map(), acc = L.readJsonl(P.access);
  // A batch undone as a whole, or one snooze undone by its number, never snoozed anything.
  const undone = new Set(acc.filter((a) => a.tool === "batch-undo" && a.batch).map((a) => String(a.batch)));
  for (const a of acc) {
    if (a.tool === "batch-snoozed" && !(a.batch && undone.has(String(a.batch)))) for (const k of [].concat(a.keys || [])) m.set(String(k), L.dayOf(a.ts));
    if (a.tool === "batch-undo-one" && a.key) m.delete(String(a.key));
  }
  return m;
}
/** How many batches skipped each kind of fix (from what --apply logged), in the last 90 days: { kind: n }. */
function skipCounts(P) {
  const out = {}, since = Date.now() - 90 * 864e5;
  for (const a of L.readJsonl(P.access)) if (a.tool === "batch" && Date.parse(a.ts) >= since) for (const k of new Set([].concat(a.skippedKinds || []))) out[k] = (out[k] || 0) + 1;
  return out;
}

/**
 * The list: [{ n, action, loop, words, day?, who?, why }], at most automation.batchMax (the oldest evidence first).
 * action is due | wait | drop | snooze | archive. A to-do appears once, with the first change that fits it.
 */
function plan(P) {
  const cfg = L.config(P).automation;
  if (!fs.existsSync(P.loops)) return [];
  const D = require("./decay"), B = require("./loop");
  const open = L.openLoops(P), isHeld = B.heldBy(P, open), marks = B.readyMarks(P);
  // A to-do another open to-do waits for (@needs) is never dropped: dropping it would leave the other one stuck.
  const closed = B.closedLines(P), needed = new Set();
  for (const l of open) if (L.loopNeeds(l)) for (const n of B.needed(open, l, closed)) needed.add(n);
  const skipKinds = new Set([].concat(cfg.batchSkip || []).map(String));
  const taken = new Set(), out = /** @type {any[]} */ ([]);
  const push = (/** @type {any} */ x) => {
    if (taken.has(x.loop) && x.action !== "archive") return;
    if (skipKinds.has(kindOf(x))) return;
    if (x.action === "drop" && needed.has(x.loop)) return;
    const words = x.action === "archive" ? "" : B.wordsFor(P, x.loop);
    if (x.action !== "archive" && !words && !x.exact) return; // no words pick it out alone: the user decides
    taken.add(x.loop);
    out.push({ ...x, words });
  };
  const lp = D.oldLoops(P);
  // 1. A deadline the to-do names in its own text, still ahead or today (a past one needs the user: done or late?).
  for (const r of lp.named) if ((L.daysUntil(r.day) ?? -1) >= 0 && !L.loopDue(r.l)) push({ action: "due", loop: r.l, day: r.day, why: `its text names ${r.day} as the deadline` });
  // 2. Its own text says it waits on someone.
  for (const r of lp.waitHints) push({ action: "wait", loop: r.l, who: whoFrom(L.loopText(r.l)), why: "its text says it waits on someone" });
  // 3. The same to-do written twice, word for word: the newer copy goes.
  for (const d of lp.dupes.filter((d) => d.score >= 0.999)) {
    const [keep, copy] = [d.a, d.b].sort((a, b) => String(L.loopDate(a)).localeCompare(String(L.loopDate(b))));
    // Word for word the same, so no words pick out one copy: it is changed by its whole line (the dates differ).
    if (!taken.has(keep) && keep !== copy) push({ action: "drop", loop: copy, exact: true, why: `the same to-do is already open: ${L.loopText(keep).slice(0, 70)}` });
  }
  // 4. Shown at session start again and again and never touched: snoozed, so it comes back on a set day.
  const shows = Number(cfg.snoozeShows) || 0, days = Math.max(1, Math.min(90, Number(cfg.snoozeDays) || 14));
  if (shows > 0) {
    // Sessions and days both count, so a busy day of many sessions never snoozes a to-do written that morning.
    const C = require("./cue"), seen = new Map(), before = snoozedBefore(P);
    for (const a of L.readJsonl(P.access)) if (a.tool === "cue-loops" && Array.isArray(a.keys)) for (const k of a.keys) { const s = seen.get(k) || { s: new Set(), d: new Set() }; s.s.add(String(a.session || a.ts)); s.d.add(L.dayOf(a.ts)); seen.set(k, s); }
    for (const l of open) {
      if (L.loopSnoozed(l) || L.loopWaiting(l) || L.loopDue(l) || L.loopEvery(l) || isHeld(l)) continue;
      const e = seen.get(C.loopKey(l)), n = e ? e.s.size : 0, nd = e ? e.d.size : 0;
      if (n < shows || nd < 3) continue;
      // Snoozed once by the batch and back untouched: a second snooze would only hide it again.
      const was = before.get(L.waitKey(l));
      if (was) push({ action: "drop", loop: l, snoozed: was, why: `snoozed by the batch on ${was} and still untouched after ${n} sessions` });
      else push({ action: "snooze", loop: l, day: B.dayFor("snooze", { days: String(days) }), why: `shown at the start of ${n} sessions on ${nd} days and never changed` });
    }
  }
  // 5. Nobody could move it for dropDays days: no due day, no wait, nothing it waits for, not a repeat.
  const dropDays = Number(cfg.dropDays) || 0;
  if (dropDays > 0) for (const l of open) {
    if (L.loopSnoozed(l) || L.loopWaiting(l) || L.loopDue(l) || L.loopEvery(l) || L.loopNamedDay(l, 30) || isHeld(l) || L.loopTriggers(l).length) continue;
    const age = B.startAge(l, marks);
    if (age !== null && age >= dropDays) push({ action: "drop", loop: l, age, why: `untouched for ${age} days` });
  }
  // 6. Closed to-dos old enough for the archive: one line for all of them.
  const arch = B.archive(P, {}).lines;
  if (arch.length) out.push({ action: "archive", loop: "", words: "", count: arch.length, why: `${arch.length} closed to-do(s) older than ${L.config(P).loops.archiveDays} days` });
  const max = Math.max(1, Math.min(100, Number(cfg.batchMax) || 20));
  return out.slice(0, max).map((x, i) => ({ n: i + 1, kind: kindOf(x), ...x }));
}

/** Drops one open loop by its whole line (an exact copy of another, which no words pick out alone). */
function dropLine(P, loop) {
  const raw = fs.readFileSync(P.loops, "utf8"), eol = L.eolOf(raw), lines = L.stripBom(raw).split(/\r?\n/);
  const i = lines.findIndex((l) => l.replace(/\s+$/, "") === `- [ ] ${String(loop).replace(/\s+$/, "")}`);
  if (i < 0) return { ok: false, message: "the line is no longer in open-loops.md" };
  const before = lines[i];
  lines[i] = `- [x] ${lines[i].slice(6).replace(/\s+$/, "")} dropped ${L.today()}`;
  L.writeAtomic(P.loops, lines.join(eol));
  return { ok: true, message: "", before, after: lines[i] };
}

/** One line per change, as the user reads it. */
function show(x) {
  const t = L.redact(L.stripInvisible(L.loopText(x.loop))).slice(0, 100);
  const what = { due: `due on ${x.day}`, wait: `mark as waiting on ${x.who}`, drop: "drop", snooze: `snooze until ${x.day}`, archive: `move ${x.count} closed to-do(s) to open-loops-archive.md` }[x.action];
  return `${x.n}. ${what}${t ? `: ${t}` : ""} (${x.why})`;
}

/** A short code for a list, so --apply --check <code> makes exactly the changes the user saw (numbers never shift). */
const code = (list) => require("crypto").createHash("sha1").update(list.map(show).join("\n")).digest("hex").slice(0, 6);

/** The numbers in --skip ("2,5" or "2 5"). */
const skipped = (s) => new Set(String(s || "").split(/[\s,]+/).filter((x) => /^\d+$/.test(x)).map(Number));

/** Makes the changes. Returns { done: [lines], failed: [lines] }. The files are copied first for --undo. */
function apply(P, { skip = "", check = "" } = {}) {
  const list = plan(P), no = skipped(skip), B = require("./loop");
  if (check && check !== code(list)) return { done: [], failed: [], changed: true };
  if (!list.length) return { done: [], failed: [], none: true };
  // Every fix left out: nothing changes, but the skip still counts toward learning which kinds the user does not want.
  if (!list.filter((x) => !no.has(x.n)).length) { L.logAccess(P, "batch", { done: 0, failed: 0, skipped: no.size, skippedKinds: list.map((x) => x.kind) }); return { done: [], failed: [], none: true, all: true }; }
  const copy = (f) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8") : null);
  // A vault made before 0.10.42 does not ignore the undo file yet: add it before writing it, so git never takes it in.
  try { require("./weekly").ignoreFiles(P); } catch {}
  const id = require("crypto").randomBytes(4).toString("hex");
  const before = { id, day: L.today(), at: new Date().toISOString(), loops: copy(P.loops), archive: copy(P.loopsArchive) };
  L.writeAtomic(undoFile(P), JSON.stringify(before));
  const done = [], failed = [], snoozed = [], changes = [];
  for (const x of list) {
    if (no.has(x.n)) continue;
    let r;
    if (x.action === "archive") r = B.archive(P, { apply: true });
    else if (x.action === "due") r = B.edit(P, "due", x.words, { day: x.day });
    else if (x.action === "snooze") { r = B.edit(P, "snooze", x.words, { day: x.day }); if (r.ok) snoozed.push(L.waitKey(r.after)); }
    else if (x.action === "wait") r = B.edit(P, "wait", x.words, { on: x.who });
    else if (x.exact) r = dropLine(P, x.loop);
    else r = B.edit(P, "drop", x.words);
    // Each change keeps its line before and after, so hippo batch --undo <n> can put back that one alone.
    if (r.ok && x.action !== "archive" && r.before && r.after) changes.push({ n: x.n, kind: x.kind, before: r.before, after: r.after, key: L.waitKey(r.after) });
    (r.ok ? done : failed).push(`${show(x)}${r.ok ? "" : `: not changed (${String(r.message).split("\n")[0]})`}`);
  }
  L.logAccess(P, "batch", { done: done.length, failed: failed.length, skipped: no.size, skippedKinds: list.filter((x) => no.has(x.n)).map((x) => x.kind) });
  if (snoozed.length) L.logAccess(P, "batch-snoozed", { keys: snoozed, batch: id });
  // What the files hold now, so an undo can tell whether anything changed them since.
  L.writeAtomic(undoFile(P), JSON.stringify({ ...before, changes, after: { loops: digest(copy(P.loops)), archive: digest(copy(P.loopsArchive)) } }));
  return { done, failed };
}

/** Puts back the files copied by the last --apply, if nothing changed them since. */
function undo(P, { force = false } = {}) {
  let u;
  try { u = JSON.parse(fs.readFileSync(undoFile(P), "utf8")); } catch { return { ok: false, message: "No batch to undo." }; }
  // A change made since the batch (a to-do added, closed or edited) would be lost: refuse unless told.
  const now = (f) => digest(fs.existsSync(f) ? fs.readFileSync(f, "utf8") : null);
  if (!force && u.after && (now(P.loops) !== u.after.loops || now(P.loopsArchive) !== u.after.archive))
    return { ok: false, message: `open-loops.md changed after the batch of ${u.day}, so an undo would lose those changes too. Nothing was changed. Take back one change at a time instead (hippo loop reopen <words> for a drop, or edit open-loops.md), or undo it all anyway with hippo batch --undo --force.` };
  const put = (f, text) => { if (text === null) { try { fs.unlinkSync(f); } catch {} } else L.writeAtomic(f, text); };
  const changed = !!(u.after && (now(P.loops) !== u.after.loops || now(P.loopsArchive) !== u.after.archive));
  put(P.loops, u.loops);
  if (u.archive !== undefined) put(P.loopsArchive, u.archive);
  try { fs.unlinkSync(undoFile(P)); } catch {}
  L.logAccess(P, "batch-undo", { batch: u.id || undefined });
  const files = u.archive !== null ? "open-loops.md and open-loops-archive.md back as they were" : "open-loops.md back as it was";
  return { ok: true, message: `Put ${files} before the batch of ${u.day}.${changed ? " The changes made after it are gone too (--force)." : ""}` };
}

/**
 * Puts back one change of the last batch, by its number, if its line is still as the batch left it: the other changes
 * and any edit made since stay. An archive move is undone only with the whole batch.
 */
function undoOne(P, n) {
  let u;
  try { u = JSON.parse(fs.readFileSync(undoFile(P), "utf8")); } catch { return { ok: false, message: "No batch to undo." }; }
  const c = (u.changes || []).find((x) => x.n === n);
  if (!c) return { ok: false, message: `Change ${n} of the batch of ${u.day} is not one that can be put back alone (it was skipped, failed, or moved closed to-dos to the archive: hippo batch --undo puts back the whole batch). Nothing was changed.` };
  if (c.undone) return { ok: false, message: `Change ${n} was already put back. Nothing was changed.` };
  const raw = fs.existsSync(P.loops) ? fs.readFileSync(P.loops, "utf8") : "", eol = L.eolOf(raw), lines = L.stripBom(raw).split(/\r?\n/);
  const i = lines.findIndex((l) => l.replace(/\s+$/, "") === String(c.after).replace(/\s+$/, ""));
  if (i < 0) return { ok: false, message: `The to-do of change ${n} was changed since the batch, so it is left as it is now. Nothing was changed.` };
  lines[i] = c.before;
  L.writeAtomic(P.loops, lines.join(eol));
  c.undone = true;
  L.writeAtomic(undoFile(P), JSON.stringify(u));
  L.logAccess(P, "batch-undo-one", { batch: u.id || undefined, n, key: c.key, kind: c.kind });
  return { ok: true, message: `Put back change ${n}: ${L.redact(L.stripInvisible(L.loopText(String(c.before).replace(/^- \[[ x]\] /i, "")))).slice(0, 120)}` };
}

/** A short fingerprint of a file's text (null for a missing file). */
const digest = (t) => (t === null ? null : require("crypto").createHash("sha1").update(String(t)).digest("hex").slice(0, 16));

/**
 * True when the vault's .gitignore has uncommitted changes and every one of them is a line Hippocampus adds there
 * (an old vault gets them on its first batch or weekly check). Then the commit takes it too, so git status stays clean;
 * any other change to it is the user's, and stays out.
 */
function onlyIgnoreLines(P) {
  const r = require("child_process").spawnSync("git", ["-C", P.vault, "diff", "--no-color", "--no-ext-diff", "-U0", "--", ".gitignore"], { encoding: "utf8", timeout: 10000 });
  if (r.status !== 0 || !r.stdout) return false;
  const own = new Set(require("./weekly").IGNORE);
  const changed = r.stdout.split(/\r?\n/).filter((l) => /^[+-]/.test(l) && !/^(\+\+\+|---) /.test(l));
  return changed.length > 0 && changed.every((l) => l[0] === "+" && own.has(l.slice(1).trim()));
}

/** The git command that saves the change in the vault's history, when the vault is a git repository ("" otherwise). */
function commitCommand(P) {
  if (!fs.existsSync(path.join(P.vault, ".git"))) return "";
  const files = ["open-loops.md", "open-loops-archive.md"].filter((f) => fs.existsSync(path.join(P.vault, f)));
  if (onlyIgnoreLines(P)) files.push(".gitignore");
  const q = (s) => (/[\s"]/.test(s) ? `"${s.replace(/"/g, '\\"')}"` : s);
  return `git -C ${q(P.vault)} add ${files.join(" ")} && git -C ${q(P.vault)} commit -m "batch: weekly to-do fixes"`;
}

function run(argv) {
  const P = L.paths(L.vaultDir(argv));
  if (L.flag(argv, "--undo")) {
    const num = argv[argv.indexOf("--undo") + 1];
    const r = /^\d+$/.test(String(num)) ? undoOne(P, Number(num)) : undo(P, { force: L.flag(argv, "--force") });
    (r.ok ? console.log : console.error)(r.message);
    if (!r.ok) process.exitCode = 1;
    return;
  }
  if (L.flag(argv, "--apply")) {
    const r = apply(P, { skip: L.opt(argv, "--skip") || "", check: L.opt(argv, "--check") || "" });
    if (r.changed) { console.error("The batch changed since that list was shown (a to-do was edited or added), so nothing was changed. Show it again with hippo batch."); process.exitCode = 1; return; }
    if (r.none) return console.log(r.all ? "Every fix was left out: nothing was changed." : "Nothing in the batch: nothing was changed.");
    if (r.done.length) console.log(`Changed ${r.done.length}:\n${r.done.join("\n")}`);
    if (r.failed.length) console.log(`Left as they were (${r.failed.length}):\n${r.failed.join("\n")}`);
    console.log("Undo all of it: hippo batch --undo   One change: hippo batch --undo <number>");
    const c = commitCommand(P);
    if (c && r.done.length) console.log(`To keep it in the vault's history, the user runs:\n${c}`);
    return;
  }
  const list = plan(P);
  if (!list.length) return console.log("Nothing in the batch: no routine to-do fix is waiting.");
  const c = code(list);
  console.log(`${list.length} routine to-do fix(es), each from the to-do's own words or how it was used (nothing changes until the user says yes):\n${list.map(show).join("\n")}\nAll of them: hippo batch --apply --check ${c}   All but some: hippo batch --apply --check ${c} --skip 2,5   Undo after: hippo batch --undo (all) or --undo 3 (one)`);
}

module.exports = { plan, apply, undo, undoOne, show, code, whoFrom, commitCommand, onlyIgnoreLines, skipCounts, KINDS, run };
if (require.main === module) run(process.argv.slice(2));
