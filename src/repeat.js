// Repeating open loops: a closed "- [x] ... @every:week ... done 2026-03-02" gets its next copy,
// "- [ ] <today> ... @every:week @due:2026-03-09", added once to open-loops.md (no model call). The closed line's
// @every then becomes @repeated, so editing the new copy never brings a second one. A loop closed as "dropped DATE"
// stops repeating. To stop a repeat otherwise, remove @every from the open copy before closing it.
"use strict";
const fs = require("fs");
const L = require("./lib");

// The loop without its box and its closing ("done 2026-03-02" or "dropped 2026-03-02", and any note after it).
const body = (l) => String(l).replace(/^- \[[ x]\] /i, "").replace(/\s+(?:done|dropped) \d{4}-\d{2}-\d{2}\b.*$/i, "").trim();
const dropped = (l) => /\sdropped \d{4}-\d{2}-\d{2}\b/i.test(String(l));
/** What makes two loop lines the same to-do: their text and project, without date, @due and done day. */
const keyOf = (l) => L.loopText(body(l)).replace(/^\d{4}-\d{2}-\d{2} /, "").toLowerCase();

/** The next copy of a closed repeating loop, as an open line, or "". */
function nextLine(l, today = L.today()) {
  const every = L.loopEvery(l);
  if (!every || !/^- \[x\] /i.test(l) || dropped(l)) return "";
  const done = L.validDay((String(l).match(/\sdone (\d{4}-\d{2}-\d{2})\b/i) || [])[1] || "") || today;
  const due = L.addEvery(done, every);
  const rest = body(l).replace(/^\d{4}-\d{2}-\d{2} /, "").replace(/\s*@(?:due|after):\S+/g, "").trim(); // a snooze was for the closed one
  return due && rest ? `- [ ] ${today} ${rest} @due:${due}` : "";
}

/** Adds the next copy of each closed repeating loop and marks the closed line @repeated. Returns the lines added. */
function renew(P) {
  if (!fs.existsSync(P.loops)) return [];
  const raw = fs.readFileSync(P.loops, "utf8"), eol = L.eolOf(raw);
  const lines = L.stripBom(raw).split(/\r?\n/);
  const added = [];
  let changed = false;
  lines.forEach((l, i) => {
    if (!/^- \[x\] /i.test(l) || !L.loopEvery(l) || dropped(l)) return;
    const k = keyOf(l);
    // A copy already there (written by 0.10.12, which did not mark the line) only needs the mark.
    const has = lines.slice(i + 1).some((x) => /^- \[[ x]\] /i.test(x) && keyOf(x) === k) || added.some((x) => keyOf(x) === k);
    const n = has ? "" : nextLine(l);
    if (n) added.push(n);
    if (has || n) { lines[i] = l.replace(/@every:(\S+)/, "@repeated:$1"); changed = true; }
  });
  if (!changed) return [];
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  L.writeAtomic(P.loops, [...lines, ...added, ""].join(eol));
  return added;
}
module.exports = { renew, nextLine, keyOf, body };
