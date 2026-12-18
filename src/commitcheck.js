// After a git commit or merge (or gh pr merge) succeeds, finds open loops the work may have finished, by the words
// the commit message or branch shares with the loop. The post-tool hook shows them once, so Claude can ask the user
// whether to close them. No model call, and nothing is closed here.
"use strict";
const L = require("./lib");

const IS_COMMIT = /\bgit(?:\s+-\S+(?:\s+\S+)?)*\s+(commit|merge)(?![\w-])|\bgh\s+pr\s+merge\b/i;
// What git or gh prints when the work really landed: a commit's "[main 1a2b3c4] message", a merge's
// "Fast-forward" or "Merge made by" (or, in any language git prints in, its list of changed files: " page.md | 2 +"),
// gh's "Merged pull request" (also "Squashed and merged", "Rebased and merged").
const LANDED = /^\[[^\]\s]+(?: \([^)]*\))? [0-9a-f]{7,}\]|^Fast-forward\b|^Merge made by\b|^Avance r\u00e1pido\b|^Merge hecho por\b|^ \S.* \| +(?:\d+ ?[+-]*|Bin\b.*)$|merged pull request #\d+/im;
/** The words that describe the work: -m messages, branch names after merge, and git's or gh's own summary lines.
 *  "" unless the output shows the commit or merge landed ("nothing to commit" or a conflict says nothing). */
function workText(command, output) {
  const cmd = String(command || "");
  if (!IS_COMMIT.test(cmd) || !LANDED.test(String(output || "").slice(0, 4000))) return "";
  const out = [];
  for (const m of cmd.matchAll(/(?:^|\s)(?:-m|--message(?:=|\s))\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+))/g)) out.push(m[1] || m[2] || m[3] || "");
  for (const m of cmd.matchAll(/\b(?:merge|pr\s+merge)\s+(?:-\S+\s+)*([\w./-]+)/gi)) if (!/^\d+$/.test(m[1])) out.push(m[1].replace(/[\/_.-]+/g, " "));
  for (const line of String(output || "").slice(0, 4000).split(/\r?\n/)) {
    const c = line.match(/^\[[^\]]+\]\s+(.+)$/) || line.match(/Merged pull request #\d+\s*\((.+)\)/i) || line.match(/^Merge (?:branch|pull request) .*?([\w./-]+)'?$/i);
    if (c) out.push(c[1].replace(/[\/_-]+/g, " "));
  }
  return out.join(" ").slice(0, 2000);
}
/** The loop's action: its text up to the first colon, full stop, semicolon or bracket ("Rotate the Turso token: ..."). */
const head = (l) => L.loopText(l).replace(/^\d{4}-\d{2}-\d{2} /, "").replace(/^\([^)]*\) /, "").split(/[:;(]|\.\s|\.$/)[0];
/**
 * Open loops the work may finish: at least minTerms words shared between the work and the loop's action, and those words
 * are minCoverage of the shorter of the two (a short commit message and a long loop can still match). Inside a project,
 * a loop tagged with another project is left out.
 */
function match(P, text, cfg = L.config(P).loops, cwd = "") {
  const D = require("./deadends"), here = cwd ? D.projectOf(cwd) : "";
  const C = new Set(L.tokenize(text));
  if (C.size < 2) return [];
  const rows = [];
  for (const l of L.openLoops(P)) {
    const tag = ((l.match(/^\d{4}-\d{2}-\d{2} \(([^)]*)\)/) || [])[1] || "").toLowerCase();
    if (here && tag && !D.inProject({ project: tag }, cwd)) continue;
    const T = [...new Set(L.tokenize(head(l)))];
    if (T.length < 2) continue;
    const shared = T.filter((w) => C.has(w)).length, cover = shared / Math.min(T.length, C.size);
    if (shared >= cfg.minTerms && cover >= cfg.minCoverage) rows.push({ l, cover, shared });
  }
  return rows.sort((a, b) => b.shared - a.shared || b.cover - a.cover).slice(0, cfg.maxHints);
}
/**
 * The branch a merge just brought in: "git merge feature/x" (a remote's "origin/" taken off), git's "Merge branch 'x'",
 * gh's "Deleted branch x", or, for "gh pr merge" with no branch named, the branch the folder is on. "" unless the merge
 * landed, or for "gh pr merge 12", whose branch the output does not name.
 */
function mergedBranch(command, output, cwd = "") {
  const cmd = String(command || ""), out = String(output || "").slice(0, 4000);
  if (!LANDED.test(out)) return "";
  const git = cmd.match(/\bgit(?:\s+-\S+(?:\s+\S+)?)*\s+merge\s+((?:-\S+\s+)*)([^\s;&|]+)/i);
  if (git && !/^-/.test(git[2])) return git[2].replace(/^(?:origin|upstream)\//, "");
  if (/\bgit\b/i.test(cmd) && /\bmerge\b/i.test(cmd)) {
    const m = out.match(/^Merge (?:remote-tracking )?branch '([^']+)'/m);
    return m ? m[1].replace(/^(?:origin|upstream)\//, "") : "";
  }
  if (!/\bgh\s+pr\s+merge\b/i.test(cmd)) return "";
  const del = out.match(/Deleted (?:local |remote )?branch ([\w./-]+)/i);
  if (del) return del[1];
  const arg = (cmd.match(/\bpr\s+merge\s+((?:-\S+\s+)*)([^\s;&|]*)/i) || [])[2] || "";
  if (/^\d+$|^#\d+$|^https?:/.test(arg)) return "";
  return arg && !arg.startsWith("-") ? arg : cwd ? L.gitBranch(cwd) : "";
}
/** Open loops that come up only on that branch by name (@when:branch:<name>, not a prefix with "*"): once it is merged they never come up again. */
function branchLoops(P, branch) {
  if (!branch) return [];
  const b = branch.toLowerCase();
  return L.openLoops(P).filter((l) => L.loopTriggers(l).some((t) => t.startsWith("branch:") && !t.endsWith("*") && t.slice(7).toLowerCase() === b));
}
module.exports = { workText, match, head, mergedBranch, branchLoops, IS_COMMIT };
