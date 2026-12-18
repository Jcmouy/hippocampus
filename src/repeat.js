// Repeating open loops: a closed "- [x] ... @every:week ... done 2026-03-02" gets its next copy,
// "- [ ] <today> ... @every:week @due:2026-03-09", added once to open-loops.md (no model call).
// To stop a repeat, remove @every from the closed line or from the open copy before closing it.
"use strict";
const fs = require("fs");
const L = require("./lib");

const body = (l) => String(l).replace(/^- \[[ x]\] /i, "").replace(/\s+done \d{4}-\d{2}-\d{2}\s*$/i, "").trim();
/** What makes two loop lines the same to-do: their text and project, without date, @due and done day. */
const keyOf = (l) => L.loopText(body(l)).replace(/^\d{4}-\d{2}-\d{2} /, "").toLowerCase();

/** The next copy of a closed repeating loop, as an open line, or "". */
function nextLine(l, today = L.today()) {
  const every = L.loopEvery(l);
  if (!every || !/^- \[x\] /i.test(l)) return "";
  const done = L.validDay((String(l).match(/\sdone (\d{4}-\d{2}-\d{2})\s*$/i) || [])[1] || "") || today;
  const due = L.addEvery(done, every);
  const rest = body(l).replace(/^\d{4}-\d{2}-\d{2} /, "").replace(/\s*@due:\S+/g, "").trim();
  return due && rest ? `- [ ] ${today} ${rest} @due:${due}` : "";
}

/** Adds the next copy of each closed repeating loop that has no later copy. Returns the lines added. */
function renew(P) {
  if (!fs.existsSync(P.loops)) return [];
  const raw = fs.readFileSync(P.loops, "utf8"), eol = L.eolOf(raw);
  const lines = L.stripBom(raw).split(/\r?\n/);
  const added = [];
  lines.forEach((l, i) => {
    if (!/^- \[x\] /i.test(l) || !L.loopEvery(l)) return;
    const k = keyOf(l);
    if (lines.slice(i + 1).some((x) => /^- \[[ x]\] /i.test(x) && keyOf(x) === k) || added.some((x) => keyOf(x) === k)) return;
    const n = nextLine(l);
    if (n) added.push(n);
  });
  if (!added.length) return [];
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  L.writeAtomic(P.loops, [...lines, ...added, ""].join(eol));
  return added;
}
module.exports = { renew, nextLine, keyOf };
