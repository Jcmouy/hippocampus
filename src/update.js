// After the plugin updates: the first session start says once which version came in and what it changed (the headline
// of each new version in CHANGELOG.md, at most 3), and runs hippo doctor in the background. The next session start
// names what doctor found to fix, once, and says nothing when all is well. Model-free; nothing here edits the vault's
// notes: it keeps two local files, .version-seen and .doctor-report.txt (both git-ignored).
"use strict";
const fs = require("fs");
const path = require("path");
const L = require("./lib");

const ROOT = path.join(__dirname, "..");
const seenFile = (P) => path.join(P.vault, ".version-seen");
const reportFile = (P) => path.join(P.vault, ".doctor-report.txt");
/** This copy's version, from package.json. */
const version = () => { try { return String(JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).version || ""); } catch { return ""; } };
/** -1, 0 or 1, comparing "0.10.9" and "0.10.10" by their numbers. */
function compare(a, b) {
  const x = String(a).split(".").map(Number), y = String(b).split(".").map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d < 0 ? -1 : 1; }
  return 0;
}
/** The headline of each version after `from` up to `to` in CHANGELOG.md, newest first: [{ v, line }]. */
function headlines(from, to, text) {
  const out = [];
  let src = text;
  if (src === undefined) { try { src = fs.readFileSync(path.join(ROOT, "CHANGELOG.md"), "utf8"); } catch { return out; } }
  for (const m of String(src).matchAll(/^## (\d+\.\d+\.\d+)\s*\r?\n+([^\r\n]+)/gm)) {
    const v = m[1];
    if (compare(v, from) > 0 && compare(v, to) <= 0) out.push({ v, line: m[2].replace(/^[-*]\s+/, "").replace(/\*\*/g, "").trim().slice(0, 140) });
  }
  return out;
}
/**
 * The version the vault last saw and this one, when they differ: { from, to }, or null. A vault that never saw a version
 * (a new install, or one from before 0.10.50) only records it, since there is nothing new to tell.
 */
function check(P, now = version()) {
  if (!now) return null;
  let from = "";
  try { from = fs.readFileSync(seenFile(P), "utf8").trim(); } catch {}
  if (!from) { try { fs.writeFileSync(seenFile(P), now + "\n"); ignore(P); } catch {} return null; }
  return from === now ? null : { from, to: now };
}
/** Keeps the local files out of git in a vault made before they existed. */
function ignore(P) {
  const gi = path.join(P.vault, ".gitignore");
  try {
    if (!fs.existsSync(gi)) return;
    const g = fs.readFileSync(gi, "utf8"), add = [".version-seen", ".doctor-report.txt"].filter((f) => !new RegExp(`^${f.replace(/\./g, "\\.")}$`, "m").test(g));
    if (add.length) fs.writeFileSync(gi, g + (g.endsWith("\n") || !g ? "" : "\n") + add.join("\n") + "\n");
  } catch {}
}
/** Records that the update was told, and starts doctor in the background (its report waits for the next start). */
function seen(P, to, startDoctor) {
  try { fs.writeFileSync(seenFile(P), to + "\n"); ignore(P); } catch {}
  try { fs.unlinkSync(reportFile(P)); } catch {}
  if (startDoctor) startDoctor();
}
/** The cue line for a new version, or "". */
function cueLine(P, u) {
  if (!u) return "";
  const newer = compare(u.to, u.from) > 0, hs = newer ? headlines(u.from, u.to) : [];
  const what = hs.length ? `: ${hs.slice(0, 3).map((h) => `${h.v} ${h.line.replace(/\.$/, "")}`).join("; ")}${hs.length > 3 ? ` (+${hs.length - 3} more in CHANGELOG.md)` : ""}` : "";
  return `Hippocampus was updated from ${u.from} to ${u.to}${what}. Tell the user in one line, once. hippo doctor is checking the install in the background.`;
}
/** What doctor found after the update, once: "" when it found nothing to fix or has not finished. */
function doctorLine(P) {
  let text = "";
  try { text = fs.readFileSync(reportFile(P), "utf8"); } catch { return ""; }
  try { fs.unlinkSync(reportFile(P)); } catch {}
  // A failed check is its own line ("FIX  hook x registered") and, below it, what to do ("-> run hippo install").
  const lines = text.split(/\r?\n/), fixes = [];
  lines.forEach((l, i) => { if (/^FIX /.test(l)) { const hint = /^\s+-> /.test(lines[i + 1] || "") ? lines[i + 1].replace(/^\s+-> /, "").trim() : ""; fixes.push(`${l.replace(/^FIX\s+/, "").trim()}${hint ? ` (to fix: ${hint})` : ""}`); } });
  if (!fixes.length) return "";
  return `After the update, hippo doctor found ${fixes.length} check${fixes.length > 1 ? "s" : ""} that did not pass, first: ${L.redact(fixes[0]).slice(0, 160)}${fixes.length > 1 ? ` (+${fixes.length - 1}; hippo doctor lists them)` : ""}. Tell the user once.`;
}
module.exports = { version, compare, headlines, check, seen, cueLine, doctorLine, reportFile, seenFile };
