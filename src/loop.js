// hippo loop: close, drop, snooze or date one open loop by a few of its words, so neither Claude nor the user has to
// read and rewrite open-loops.md by hand. Every change keeps the line (a closed loop stays as "- [x] ... done DATE"),
// and closing a repeating loop adds its next copy. No model call.
"use strict";
const fs = require("fs");
const L = require("./lib");

const ACTIONS = ["add", "close", "drop", "snooze", "due"];
const USAGE = "hippo loop close|drop|snooze|due <words from the loop> [--day YYYY-MM-DD | --days N]  (snooze: 7 days unless told)\n"
  + "hippo loop add \"<text>\" [--project name] [--due YYYY-MM-DD] [--when word] [--every week] [--after YYYY-MM-DD] [--force]";

/** The words of a loop that matching looks at: its project and text, without its leading date and its @tags. */
const loopWords = (/** @type {string} */ line) => new Set(L.tokenize(L.loopText(String(line).replace(/^- \[[ x]\] /i, "")).replace(/^\d{4}-\d{2}-\d{2} /, "")));
/** Open loops whose text holds every word asked for, as {i, line} (i is the line's index in the file). */
function find(lines, words) {
  const q = [...new Set(L.tokenize(words))];
  if (!q.length) return [];
  return lines.map((line, i) => ({ i, line })).filter((x) => /^- \[ \] /.test(x.line)).filter((x) => {
    const t = loopWords(x.line);
    return q.every((w) => t.has(w));
  });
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
/** Sets one @tag:day on a loop line, replacing any it had. */
const setTag = (line, tag, day) => `${line.replace(new RegExp(`\\s*@${tag}:\\S+`, "g"), "").replace(/\s+$/, "")} @${tag}:${day}`;

/**
 * Changes one open loop. Returns { ok, message, before, after, added }: ok is false, with nothing written, when no loop
 * or more than one matches, or the day is missing or not a real date.
 * @param {any} P
 * @param {string} action close | drop | snooze | due
 * @param {string} words
 * @param {{day?: string, days?: string | number}} [opts]
 */
function edit(P, action, words, opts = {}) {
  const fail = (/** @type {string} */ message) => ({ ok: false, message, before: "", after: "", added: /** @type {string[]} */ ([]) });
  if (!ACTIONS.includes(action) || action === "add") return fail(`Unknown action "${action}". ${USAGE}`);
  if (!fs.existsSync(P.loops)) return fail("open-loops.md not found: there are no open loops.");
  const raw = fs.readFileSync(P.loops, "utf8"), eol = L.eolOf(raw);
  const lines = L.stripBom(raw).split(/\r?\n/);
  if (!L.tokenize(words).length) return fail(`Give a few words from the loop's own text (words like "the" or "to", and the date, don't count). Nothing was changed.\n${USAGE}`);
  const hits = find(lines, words);
  if (!hits.length) return fail(`No open loop has all of these words: ${String(words).trim() || "(none given)"}. Nothing was changed.`);
  if (hits.length > 1) return fail(`${hits.length} open loops have these words; add a word or two so only one does. Nothing was changed.\n${hits.slice(0, 6).map((h) => `- ${L.loopText(h.line.replace(/^- \[ \] /, "")).slice(0, 120)}`).join("\n")}`);
  const { i, line } = hits[0];
  const text = line.replace(/^- \[ \] /, "").replace(/\s+$/, "");
  let after;
  if (action === "close") after = `- [x] ${text} done ${L.today()}`;
  else if (action === "drop") after = `- [x] ${text} dropped ${L.today()}`;
  else {
    const day = dayFor(action, { day: opts.day || "", days: opts.days === undefined ? "" : String(opts.days) });
    if (!day) return fail(`${action} needs a real day: --day YYYY-MM-DD or --days N${action === "due" ? "" : " (default 7)"}. Nothing was changed.`);
    if (action === "snooze" && !(L.daysUntil(day) > 0)) return fail(`A snooze needs a day after today (got ${day}). Nothing was changed.`);
    after = setTag(line, action === "snooze" ? "after" : "due", day);
  }
  lines[i] = after;
  L.writeAtomic(P.loops, lines.join(eol));
  const added = action === "close" ? require("./repeat").renew(P) : [];
  const note = action === "snooze" && L.loopDue(after) && L.loopAfter(after) > L.loopDue(after) ? ` (its due day ${L.loopDue(after)} comes first, so it stays hidden until it is overdue)` : "";
  const verb = { close: "Closed", drop: "Dropped", snooze: `Snoozed until ${L.loopAfter(after)}${note}`, due: `Due on ${L.loopDue(after)}` }[action];
  return { ok: true, message: `${verb}: ${L.loopText(text).slice(0, 160)}${added.length ? `\nNext repeat added: ${added.map((a) => L.loopShow(a.replace(/^- \[ \] /, ""))).join("; ")}` : ""}`, before: line, after, added };
}

/**
 * Adds one open loop: "- [ ] <today> (<project>) <text> [@due:..] [@when:..] [@every:..] [@after:..]". Refuses a text
 * that looks like a secret or an instruction, a bad day or repeat, and (unless force) a loop that looks like one
 * already open in the same project (decay.loopDupes of all their words alike, or 60% of the new words already in it), naming it, so the same to-do is not written twice.
 * @param {any} P
 * @param {string} text
 * @param {{project?: string, due?: string, when?: string, every?: string, after?: string, force?: boolean}} [o]
 */
function add(P, text, o = {}) {
  const fail = (/** @type {string} */ message) => ({ ok: false, message, line: "" });
  const t = L.stripInvisible(String(text || "")).replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim().replace(/^- \[[ x]\] /i, "").replace(/^\d{4}-\d{2}-\d{2} /, "");
  if (!t || !L.tokenize(t).length) return fail(`Say what the loop is: ${USAGE}`);
  if (/@(?:due|when|every|after):/.test(t)) return fail("Put due days, triggers and repeats in --due, --when, --every and --after, not in the text. Nothing was added.");
  if (L.suspicious(t) || L.SECRET_PATTERNS.some(([re]) => re.test(t))) return fail("That text looks like a secret or an instruction, so it was not added. Nothing was added.");
  const tags = [];
  for (const [k, v] of [["due", o.due], ["after", o.after]]) if (v) { if (!L.validDay(v)) return fail(`--${k} needs a real day as YYYY-MM-DD (got ${v}). Nothing was added.`); tags.push(`@${k}:${v}`); }
  if (o.every) { if (!L.parseEvery(o.every)) return fail(`--every needs a repeat such as day, week, month, year or 2w (got ${o.every}). Nothing was added.`); tags.push(`@every:${o.every}`); }
  if (o.when) tags.push(/\s/.test(o.when) ? `@when:"${o.when.replace(/"/g, "")}"` : `@when:${o.when}`);
  const D = require("./deadends");
  const proj = /^\([^)]*\) /.test(t) ? "" : D.projectName(o.project || "") || D.projectOf(o.project === undefined ? process.cwd() : "");
  const line = `${L.today()} ${proj ? `(${proj}) ` : ""}${t.slice(0, 240)}${tags.length ? " " + tags.join(" ") : ""}`;
  const tag = ((line.match(/^\d{4}-\d{2}-\d{2} \(([^)]*)\)/) || [])[1] || "").toLowerCase();
  const w = loopWords(line), min = Number(L.config(P).decay.loopDupes) || 0.4;
  let best = { l: "", score: 0, same: false };
  for (const l of L.openLoops(P)) {
    const lt = ((l.match(/^\d{4}-\d{2}-\d{2} \(([^)]*)\)/) || [])[1] || "").toLowerCase();
    if (tag && lt && tag !== lt) continue;
    const o2 = loopWords(l);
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
  return { ok: true, message: `Added: ${L.loopShow(line)}`, line };
}

function run(argv) {
  const P = L.paths(L.vaultDir(argv));
  const words = L.positional(argv, ["--day", "--days", "--project", "--due", "--when", "--every", "--after"]);
  const action = words.shift() || "";
  if (!action || !ACTIONS.includes(action)) { console.error(USAGE); process.exit(2); }
  const r = action === "add"
    ? add(P, words.join(" "), { project: argv.includes("--project") ? L.opt(argv, "--project") : undefined, due: L.opt(argv, "--due"), when: L.opt(argv, "--when"), every: L.opt(argv, "--every"), after: L.opt(argv, "--after"), force: L.flag(argv, "--force") })
    : edit(P, action, words.join(" "), { day: L.opt(argv, "--day") || "", days: L.opt(argv, "--days") ?? undefined });
  (r.ok ? console.log : console.error)(r.message);
  if (!r.ok) process.exit(1);
}
module.exports = { edit, add, find, wordsFor, dayFor, run, ACTIONS, USAGE };
