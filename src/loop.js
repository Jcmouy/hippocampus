// hippo loop: close, drop, snooze or date one open loop by a few of its words, so neither Claude nor the user has to
// read and rewrite open-loops.md by hand. Every change keeps the line (a closed loop stays as "- [x] ... done DATE"),
// and closing a repeating loop adds its next copy. No model call.
"use strict";
const fs = require("fs");
const L = require("./lib");

const ACTIONS = ["close", "drop", "snooze", "due"];
const USAGE = "hippo loop close|drop|snooze|due <words from the loop> [--day YYYY-MM-DD | --days N]  (snooze: 7 days unless told)";

/** Open loops whose text holds every word asked for, as {i, line} (i is the line's index in the file). */
function find(lines, words) {
  const q = [...new Set(L.tokenize(words))];
  if (!q.length) return [];
  return lines.map((line, i) => ({ i, line })).filter((x) => /^- \[ \] /.test(x.line)).filter((x) => {
    const t = new Set(L.tokenize(L.loopText(x.line.replace(/^- \[ \] /, ""))));
    return q.every((w) => t.has(w));
  });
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
  if (!ACTIONS.includes(action)) return fail(`Unknown action "${action}". ${USAGE}`);
  if (!fs.existsSync(P.loops)) return fail("open-loops.md not found: there are no open loops.");
  const raw = fs.readFileSync(P.loops, "utf8"), eol = L.eolOf(raw);
  const lines = L.stripBom(raw).split(/\r?\n/);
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

function run(argv) {
  const P = L.paths(L.vaultDir(argv));
  const words = L.positional(argv, ["--day", "--days"]);
  const action = words.shift() || "";
  if (!action || !ACTIONS.includes(action)) { console.error(USAGE); process.exit(2); }
  const r = edit(P, action, words.join(" "), { day: L.opt(argv, "--day") || "", days: L.opt(argv, "--days") ?? undefined });
  (r.ok ? console.log : console.error)(r.message);
  if (!r.ok) process.exit(1);
}
module.exports = { edit, find, dayFor, run, ACTIONS, USAGE };
