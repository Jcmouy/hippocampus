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
  // A commit whose message says the work is not finished (WIP, TODO:, fixup!) finishes no loop.
  const subject = (cmd.match(/(?:^|\s)(?:-m|--message(?:=|\s))\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+))/) || []).slice(1).find(Boolean) || ((String(output || "").slice(0, 4000).match(/^\[[^\]]+\]\s+(.+)$/m) || [])[1] || "");
  if (UNFINISHED.test(subject)) return "";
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
  // The commit and the loop may be in different languages ("send invoice to Dana" for "Mandar la factura a Dana").
  const W = require("./words"), forms = (/** @type {string} */ w) => [w, W.stem(w), ...W.sameMeaning(w)];
  const Cx = new Set([...C].flatMap(forms));
  const rows = [];
  for (const l of L.openLoops(P)) {
    const tag = ((l.match(/^\d{4}-\d{2}-\d{2} \(([^)]*)\)/) || [])[1] || "").toLowerCase();
    if (here && tag && !D.inProject({ project: tag }, cwd)) continue;
    const T = [...new Set(L.tokenize(head(l)))];
    if (T.length < 2) continue;
    const shared = T.filter((w) => forms(w).some((x) => Cx.has(x))).length, cover = shared / Math.min(T.length, C.size);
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
  const strip = (/** @type {string} */ b) => b.replace(/^(?:origin|upstream)\//, "");
  const git = argAfter(cmd, /\bgit(?:\s+-\S+(?:\s+\S+)?)*\s+merge(?=\s|$)/i, GIT_VALUED);
  if (git.found) {
    if (git.arg) return strip(git.arg);
    const m = out.match(/^Merge (?:remote-tracking )?branch '([^']+)'/m);
    return m ? strip(m[1]) : "";
  }
  const gh = argAfter(cmd, /\bgh\s+pr\s+merge\b/i, GH_VALUED);
  if (!gh.found) return "";
  const del = out.match(/Deleted (?:local |remote )?branch ([\w./-]+)/i);
  if (del) return del[1];
  if (/^#?\d+$|^https?:/.test(gh.arg)) return "";
  return gh.arg || (cwd && !gh.repo ? L.gitBranch(cwd) : "");
}
// Options that take a value, so the word after them is not the branch.
const GIT_VALUED = new Set(["-m", "--message", "-s", "--strategy", "-X", "--strategy-option", "-F", "--file", "--into-name", "--cleanup", "-S", "--gpg-sign"]);
const GH_VALUED = new Set(["-R", "--repo", "-t", "--subject", "-b", "--body", "-F", "--body-file", "-A", "--author-email", "--match-head-commit"]);
/** The first word that is not an option after the command (quotes kept together), up to ; & or |. */
function argAfter(cmd, re, valued) {
  const m = re.exec(cmd);
  if (!m) return { found: false, arg: "", repo: false };
  const words = [...cmd.slice(m.index + m[0].length).split(/[;&|]/)[0].matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+)/g)].map((w) => w[1] ?? w[2] ?? w[3]);
  let repo = false;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (w === "-R" || w === "--repo" || w.startsWith("--repo=")) repo = true;
    if (valued.has(w)) { i++; continue; }
    if (w.startsWith("-")) continue;
    return { found: true, arg: w, repo };
  }
  return { found: true, arg: "", repo };
}
/** Open loops that come up only on that branch by name (@when:branch:<name>, not a prefix with "*"): once it is merged they never come up again. */
function branchLoops(P, branch) {
  if (!branch) return [];
  const b = branch.toLowerCase();
  return L.openLoops(P).filter((l) => L.loopTriggers(l).some((t) => t.startsWith("branch:") && !t.endsWith("*") && t.slice(7).toLowerCase() === b));
}
/**
 * The repository folder that holds dir and the commit its HEAD points at, read from the .git files (a branch's loose
 * ref, packed-refs, a detached HEAD, a worktree's commondir) without running git, so a session start in a repository
 * that has not moved costs no process. {root: "", sha: ""} outside a repository or when it cannot be read.
 */
function headOf(dir) {
  const fs = require("fs"), path = require("path");
  try {
    let d = path.resolve(String(dir || ""));
    for (let n = 0; n < 40; n++) {
      const g = path.join(d, ".git");
      if (fs.existsSync(g)) {
        let gd = g;
        if (fs.statSync(g).isFile()) { const m = fs.readFileSync(g, "utf8").match(/^gitdir:\s*(.+)$/m); if (!m) return { root: "", sha: "" }; gd = path.resolve(d, m[1].trim()); }
        const cf = path.join(gd, "commondir"), common = fs.existsSync(cf) ? path.resolve(gd, fs.readFileSync(cf, "utf8").trim()) : gd;
        const h = fs.readFileSync(path.join(gd, "HEAD"), "utf8").trim();
        const ref = (h.match(/^ref: (\S+)$/) || [])[1];
        if (!ref) return { root: d, sha: /^[0-9a-f]{40,64}$/.test(h) ? h : "", common };
        for (const base of [gd, common]) { const f = path.join(base, ref); if (fs.existsSync(f)) return { root: d, sha: fs.readFileSync(f, "utf8").trim(), common }; }
        const packed = path.join(common, "packed-refs");
        const m = fs.existsSync(packed) ? fs.readFileSync(packed, "utf8").split(/\r?\n/).map((l) => l.match(/^([0-9a-f]{40,64}) (\S+)$/)).find((x) => x && x[2] === ref) : null;
        return { root: d, sha: m ? m[1] : "", common };
      }
      const up = path.dirname(d);
      if (up === d) break;
      d = up;
    }
  } catch {}
  return { root: "", sha: "" };
}
/** A commit message that says the work is not finished: one that starts with WIP, or with TODO:, FIXME:, temp: or tmp:
 *  (a colon or brackets: "Temp sensor readings" and "Todo app" are not), after a "feat(cart):" prefix too ("WIP
 *  checkout", "TODO: wire the form", "[temp] stub"; not "Remove the WIP banner"), "[WIP]" or "(WIP)" anywhere, "work in
 *  progress", or a fixup!/squash!/amend! commit. */
const UNFINISHED = /^(?:fixup!|squash!|amend!)|^(?:\w+(?:\([^)]*\))?!?:\s*)?(?:wip(?:[:\s-]|$)|(?:todo|fixme|temp|tmp)(?::|$)|[[(](?:wip|todo|fixme|temp|tmp)[\])])|[[(]wip[\])]|\b(?:work in progress|half done|not done yet|a medias|sin terminar|falta terminar|en progreso|incompleto)\b/i;
/** Its words without the WIP markers, for comparing it with later commits and open loops. */
const workWords = (/** @type {string} */ s) => L.tokenize(String(s).replace(/^(?:fixup!|squash!|amend!)\s*/i, "").replace(/^[[(]?(?:todo|fixme|temp|tmp)[\])]?(?=[:\s-]|$)/i, " ").replace(/\b(?:wip|work in progress|half done|not done yet|a medias|sin terminar|falta terminar|en progreso|incompleto)\b/gi, " "));
/**
 * Commits that landed in the repository at cwd since the last session start there, made outside Claude Code (by hand,
 * in another editor, or merged on GitHub and pulled), that may finish open loops: the same word match as after a
 * commit Claude runs, plus the loops that come up only on a branch a merge commit brought in. The first session in a
 * repository only remembers where it is. A loop already named (here or after a commit or merge Claude ran) is not named
 * again, and at most loops.maxHints are. save: remember HEAD for next time (the session start does; hippo cue does not).
 * @returns {Array<{l: string, commit: string, subject: string}>}
 */
function sinceLast(P, cwd, { save = false } = {}) { return review(P, cwd, { save }).loops; }
/** Remember where HEAD is in the repository at cwd, so the next session start looks only at the commits after it. */
function remember(P, cwd) {
  const fs = require("fs");
  const { root, sha } = headOf(cwd);
  if (!root || !sha) return;
  const file = require("path").join(P.vault, ".commit-seen.json"), key = L.norm(root);
  /** @type {Record<string, {sha: string, at: number, dir?: string}>} */
  let seen = {};
  try { seen = JSON.parse(fs.readFileSync(file, "utf8")) || {}; } catch {}
  seen[key] = { sha, at: Date.now(), dir: root }; // dir as it is spelled, for the weekly stash check
  const keep = Object.entries(seen).sort((a, b) => Number(b[1].at) - Number(a[1].at)).slice(0, 50); // a few dozen repositories
  try {
    const first = !fs.existsSync(file);
    L.writeAtomic(file, JSON.stringify(Object.fromEntries(keep)));
    // A vault made before this file existed: keep it out of git too.
    const gi = require("path").join(P.vault, ".gitignore");
    if (first && fs.existsSync(gi) && !/^\.commit-seen\.json$/m.test(fs.readFileSync(gi, "utf8"))) { const g = fs.readFileSync(gi, "utf8"); fs.writeFileSync(gi, g + (g.endsWith("\n") || !g ? "" : "\n") + ".commit-seen.json\n"); }
  } catch {}
}
/**
 * What the commits since the last session start in this repository say (see sinceLast for which commits): the loops
 * they may finish; commits reverted (git's 'Revert "..."'), not applied again later and not already a dead end, to
 * offer as a dead end; and commits whose message says the work is not finished (WIP, temp, TODO, fixup!), with no later
 * commit about the same work and no open loop that covers it, to offer as a to-do. At most loops.maxHints loops and
 * two of each other kind, newest first. Nothing is written but the remembered HEAD.
 * @returns {{loops: Array<{l: string, commit: string, subject: string}>, reverted: Array<{commit: string, subject: string}>, unfinished: Array<{commit: string, subject: string}>}}
 */
function review(P, cwd, { save = false } = {}) {
  const none = { loops: [], reverted: [], unfinished: [] };
  const fs = require("fs");
  const cfg = L.config(P).loops;
  if (!cfg.commitCheck || !cwd) return none;
  const { root, sha } = headOf(cwd);
  if (!root || !sha) return none;
  const file = require("path").join(P.vault, ".commit-seen.json"), key = L.norm(root);
  /** @type {Record<string, {sha: string, at: number, dir?: string}>} */
  let seen = {};
  try { seen = JSON.parse(fs.readFileSync(file, "utf8")) || {}; } catch {}
  const before = seen[key];
  if (before && before.sha === sha) return none;
  if (save) remember(P, cwd);
  if (!before) return none;
  const git = (/** @type {string[]} */ args) => require("child_process").spawnSync("git", ["-C", root, "log", "-n", "50", "--format=%h%x1f%s%x1f%b%x1e", ...args], { encoding: "utf8", windowsHide: true, timeout: 3000 });
  let r = git([`${before.sha}..${sha}`]);
  // History rewritten since (a rebase, a reset, a force-pull): the commits since that time instead.
  if (r.status !== 0) r = git([`--since=${new Date(Number(before.at) || 0).toISOString()}`, sha]);
  if (r.status !== 0 || !r.stdout) return none;
  const told = new Set();
  const noted = new Set(); // reverted and unfinished commits already named at a session start
  for (const a of L.readJsonl(P.access)) {
    if (["commit-loop", "merge-loop", "cue-commits"].includes(a.tool)) for (const k of [].concat(a.keys || [])) told.add(String(k));
    if (a.tool === "cue-commit-notes") for (const k of [].concat(a.commits || [])) noted.add(String(k));
  }
  /** @type {Map<string, {l: string, commit: string, subject: string}>} */
  const out = new Map();
  const commits = r.stdout.split("\x1e").map((rec) => rec.replace(/^\s+/, "").split("\x1f")).filter((x) => x[0]); // newest first
  const reverted = [], unfinished = [], D = require("./deadends");
  commits.forEach(([h = "", s = ""], i) => {
    if (noted.has(h)) return;
    const later = commits.slice(0, i).map((x) => String(x[1] || ""));
    const rv = s.match(/^Revert "(.+)"$/);
    // A reverted merge ('Revert "Merge pull request #4 from someone/seat-lock"'): the branch's words, not the merge line.
    const mb = rv && (rv[1].match(/^Merge pull request (#\d+) from [^/\s]+\/(\S+)/) || rv[1].match(/^Merge (?:remote-tracking )?branch '([^']+)'()/));
    const tried = !rv ? "" : !mb ? rv[1] : `the ${(mb[2] || mb[1].replace(/^(?:origin|upstream)\//, "")).replace(/[\/_.-]+/g, " ").trim()} branch${mb[2] ? ` (pull request ${mb[1]})` : ""}`;
    if (rv && L.config(P).deadEnds.enabled && !/^Revert "/.test(rv[1]) && !later.some((x) => x === `Reapply "${rv[1]}"` || x === rv[1]) && !D.match(P, tried).length) reverted.push({ commit: h, subject: tried.slice(0, 100) });
    else if (!rv && !/^Merge /.test(s) && UNFINISHED.test(s)) {
      const w = new Set(workWords(s));
      const done = later.some((x) => workWords(x).filter((t) => w.has(t)).length >= Math.min(2, w.size)); // a later commit on the same work
      if (w.size && !done && !match(P, [...w].join(" "), { ...cfg, maxHints: 1 }, cwd).length) unfinished.push({ commit: h, subject: s.slice(0, 100) });
    }
  });
  for (const rec of L.openLoops(P).length ? commits : []) {
    const [h = "", s = "", b = ""] = rec;
    if (UNFINISHED.test(s)) continue; // its message says the work is not finished: it finishes no loop
    const branch = ((s.match(/^Merge pull request #\d+ from [^/\s]+\/(\S+)/) || s.match(/^Merge (?:remote-tracking )?branch '([^']+)'/) || [])[1] || "").replace(/^(?:origin|upstream)\//, "");
    const text = [s, b.slice(0, 500), branch.replace(/[\/_.-]+/g, " ")].join(" ");
    const found = [...match(P, text, cfg, cwd).map((x) => x.l), ...branchLoops(P, branch)];
    for (const l of found) if (!out.has(l) && !told.has(L.waitKey(l))) out.set(l, { l, commit: h, subject: s.slice(0, 80) });
  }
  return { loops: [...out.values()].slice(0, Math.max(1, Number(cfg.maxHints) || 2)), reverted: reverted.slice(0, 2), unfinished: unfinished.slice(0, 2) };
}
/**
 * Changes stashed in the repository at cwd (git stash) at least cue.stashDays days ago and still in the stash list, not
 * yet named at a session start: read from the stash's reflog in .git, so no git command runs. Each one is named once.
 * Only the stash's message, index and day are read, never who made it. At most two, oldest first; with all, every
 * one at least days old, named before or not (the weekly review's list).
 * @returns {Array<{key: string, ref: string, days: number, message: string}>}
 */
function stashes(P, cwd, { days = Number(L.config(P).cue.stashDays), all = false } = {}) {
  const fs = require("fs"), path = require("path");
  if ((!all && !(days > 0)) || !cwd) return [];
  const { root, common } = headOf(cwd);
  if (!root || !common) return [];
  let raw = "";
  try { raw = fs.readFileSync(path.join(common, "logs", "refs", "stash"), "utf8"); } catch { return []; }
  const lines = raw.split(/\r?\n/).filter(Boolean);
  const told = new Set();
  if (!all) for (const a of L.readJsonl(P.access)) if (a.tool === "cue-stash") for (const k of [].concat(a.keys || [])) told.add(String(k));
  const out = [];
  lines.forEach((line, i) => {
    const m = line.match(/^[0-9a-f]{40,64} ([0-9a-f]{40,64}) .*? (\d{9,}) [+-]\d{4}\t(.*)$/);
    if (!m) return;
    const age = Math.floor((Date.now() - Number(m[2]) * 1000) / 864e5);
    if (age < days || told.has(m[1].slice(0, 12))) return;
    out.push({ key: m[1].slice(0, 12), ref: `stash@{${lines.length - 1 - i}}`, days: age, message: m[3].replace(/^(?:WIP on|On) ([^:]+): (?:[0-9a-f]{7,64} )?/, (_, b) => (b === "(no branch)" ? "" : `on ${b}: `)).slice(0, 120) });
  });
  return all ? out : out.slice(0, 2);
}
module.exports = { workText, workWords, match, head, mergedBranch, branchLoops, headOf, sinceLast, review, remember, stashes, UNFINISHED, IS_COMMIT };
