// Forgetting = lowering accessibility, never silent deletion. Report-only by default.
// Usage: hippo decay                  -> report of pages to re-verify or archive (also pages naming a code file that changed since)
//        hippo decay --apply <page>   -> move ONE page to wiki/archive/, update the index, log it (a user-approved action)
//        hippo decay --restore <page> -> move it back (undo)
"use strict";
const fs = require("fs");
const path = require("path");
const L = require("./lib");

const HEADINGS = { sources: "Sources", concepts: "Concepts", entities: "Entities", comparisons: "Comparisons", syntheses: "Syntheses", decisions: "Decisions", lessons: "Lessons", procedures: "Procedures" };
const FOLDERS = { source: "sources", entity: "entities", synthesis: "syntheses", concept: "concepts", comparison: "comparisons", decision: "decisions", lesson: "lessons", procedure: "procedures" };
/** Folder for a page type; a page with no known type goes back to concepts/ rather than a made-up folder. */
const folderOf = (type) => FOLDERS[type] || "concepts";
const escRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const daysSince = (d) => (d ? Math.floor((Date.now() - L.dayTime(d)) / 864e5) : null);

function report(P) {
  const cfg = L.config(P).decay;
  const lastAccess = {};
  // The days in the last 60 a page was opened or found first by a search (a hint alone is not a use: nobody chose it).
  const usedOn = {};
  for (const a of L.readJsonl(P.access)) {
    if (!a.page) continue;
    lastAccess[a.page] = L.dayOf(a.ts);
    if (a.tool === "read" || (a.tool === "find" && !(a.rank > 0))) if (daysSince(L.dayOf(a.ts)) <= 60) (usedOn[a.page] ||= new Set()).add(L.dayOf(a.ts));
  }
  const rows = [];
  for (const f of L.wikiPages(P)) {
    const name = path.basename(f, ".md");
    const { fm } = L.fmOf(fs.readFileSync(f, "utf8"));
    const upd = daysSince(fm.updated), acc = lastAccess[name] ? daysSince(lastAccess[name]) : null;
    const known = [upd, acc, daysSince(fm.created)].filter(Number.isFinite);
    const idle = known.length ? Math.min(...known) : null; // a page with no usable date is reported by lint, not guessed here
    const reasons = [];
    if (fm.valid_until && fm.valid_until < L.today()) reasons.push(`expired valid_until ${fm.valid_until}: re-verify or mark stale`);
    const used = usedOn[name] ? usedOn[name].size : 0;
    // A work-map page is kept up to date by the sessions themselves: not a draft waiting for review, and not unused
    // while the work is quiet (quiet work with open to-dos is listed below).
    const tags = Array.isArray(fm.tags) ? fm.tags.map(String) : String(fm.tags || "").split(",").map((t) => t.trim());
    if (tags.includes("work-map")) { if (reasons.length) rows.push({ name, reasons }); continue; }
    if (fm.status === "draft" && used >= 3) reasons.push(`draft, but used on ${used} days this month and last (opened, or first in a search): check it against its sources and mark it verified, or fix it`);
    else if (fm.status === "draft" && upd > cfg.draftDays) reasons.push(`draft for ${upd} days: verify or discard`);
    if (fm.status === "verified" && upd > cfg.verifiedDays) reasons.push(`verified but ${upd} days old: lower confidence or re-verify`);
    if (idle !== null && idle > cfg.unusedDays && fm.type !== "decision") reasons.push(`unused for ${idle} days (no update, no retrieval): archive candidate`);
    if (reasons.length) rows.push({ name, reasons });
  }
  try {
    for (const q of require("./workmap").quiet(P, cfg.quietWorkDays || 30)) {
      const row = rows.find((r) => r.name === q.page) || (rows.push({ name: q.page, reasons: [] }), rows[rows.length - 1]);
      row.reasons.push(`quiet work: no session since ${q.last} (${q.idle} days), and ${q.loops.length} open to-do(s) name it: pick them up, or close the ones that no longer apply (the page stays)`);
    }
  } catch {}
  for (const w of weakLessons(P)) {
    const row = rows.find((r) => r.name === w.name) || (rows.push({ name: w.name, reasons: [] }), rows[rows.length - 1]);
    row.reasons.push(`lesson not confirmed by any session for ${w.idle} days (confirmations so far: ${w.hits})${w.hits ? "" : ": sleep archives it when lessons.autoArchive is on"}`);
  }
  return rows;
}

/** Dead ends older than decay.deadEndDays: their reason may have expired (a library fixed, a plan changed). */
function oldDeadEnds(P) {
  const days = L.config(P).decay.deadEndDays;
  if (!(days > 0)) return [];
  // One that a hook or another assistant brought up within that time is still in use: it is left out.
  const D = require("./deadends");
  // A key logged by an older version keeps that version's word forms ("file" where 0.10.49 has "fil"): read again, it matches.
  const now = (/** @type {string} */ k) => String(k).split(" ").map((w) => L.tokenize(w)[0] || w).join(" ");
  const used = new Set(L.readJsonl(P.access).filter((a) => a.tool === "dead-end" && a.key && daysSince(a.ts) <= days).flatMap((a) => [a.key, now(a.key)]));
  return D.read(P).map((d) => ({ ...d, age: daysSince(d.date) })).filter((d) => Number.isFinite(d.age) && d.age > days && !used.has(D.key(d)));
}

/** Known errors older than decay.knownErrorDays (by their "| added:" date): the fix may no longer be the right one
 * (a tool upgraded, a setup changed). One a hook, a search or another assistant brought up within that time is left out. */
/**
 * Known errors whose fix, once shown, did not work: the failed command failed again with the same error in 2 or more
 * sessions of the last 60 days, with no session since in which the fix worked (src/freefix.js logs both).
 */
function staleFixes(P) {
  const since = Date.now() - 60 * 864e5, by = new Map();
  for (const a of L.readJsonl(P.access)) {
    if ((a.tool !== "known-error-failed" && a.tool !== "known-error-confirmed") || !a.key || !(Date.parse(a.ts) >= since)) continue;
    const r = by.get(a.key) || { failed: 0, last: "" };
    if (a.tool === "known-error-failed") { r.failed++; r.last = "failed"; } else { r.failed = 0; r.last = "confirmed"; } // a fix that worked starts the count again
    by.set(a.key, r);
  }
  const E = require("./errors");
  return E.read(P).filter((k) => { const r = by.get(E.key(k)); return r && r.failed >= 2 && r.last === "failed"; }).map((k) => ({ line: k.line, error: k.error, fix: k.fix }));
}
function oldKnownErrors(P) {
  const days = L.config(P).decay.knownErrorDays;
  if (!(days > 0)) return [];
  const E = require("./errors");
  const used = new Set(L.readJsonl(P.access).filter((a) => a.tool === "known-error" && a.key && daysSince(a.ts) <= days).map((a) => a.key));
  return E.read(P).filter((k) => k.date).map((k) => ({ ...k, age: daysSince(k.date) })).filter((k) => Number.isFinite(k.age) && k.age > days && !used.has(E.key(k)));
}

/**
 * Open loops to look at again: those whose @due day has passed, and those written down more than decay.loopDays ago
 * with no due day still ahead (the cue lists the newest loops, so old ones can sit unseen).
 */
/** Words that say a loop waits on someone else (English and Spanish). */
const WAIT_WORDS = /\b(?:wait(?:ing)?\s+(?:for|on)\s+(?:the\s+|a\s+|an\s+|their\s+|his\s+|her\s+)?(?![0-9])\w|awaiting\b|pending\s+(?:review|approval|reply|answer)|esperando\s+(?:a|al|la|el|que|por|respuesta)\b|esperar\s+(?:a|al|la|el|que|por|respuesta)\b|a\s+la\s+espera\s+de)/i;
/**
 * The to-do list grows faster than it is worked through (more than 5 added beyond those closed or dropped in the last
 * 30 days, as hippo metrics counts): the five oldest open loops that could move, with no due day and not waiting on
 * anyone or on another loop, each with the words that pick it out, so the weekly review can propose close, snooze or drop.
 */
function growingLoops(P) {
  const lines = fs.existsSync(P.loops) ? L.stripBom(fs.readFileSync(P.loops, "utf8")).split(/\r?\n/) : [];
  const shut = lines.filter((l) => /^- \[x\] /i.test(l));
  const within = (d) => { const n = L.daysUntil(d || ""); return n !== null && n <= 0 && n >= -30; };
  const ended = (word) => shut.filter((l) => within((l.match(new RegExp(`\\s${word} (\\d{4}-\\d{2}-\\d{2})\\b`, "i")) || [])[1])).length;
  const open = L.openLoops(P);
  const added = open.concat(shut.map((l) => l.replace(/^- \[x\] /i, ""))).filter((l) => within(L.loopDate(l))).length;
  const done = ended("done"), dropped = ended("dropped");
  if (added <= done + dropped + 5) return { added, done, dropped, loops: [] };
  const B = require("./loop"), isHeld = B.heldBy(P, open), marks = B.readyMarks(P);
  const loops = open.filter((l) => !L.loopSnoozed(l) && !L.loopWaiting(l) && !isHeld(l) && L.daysUntil(L.loopDue(l)) === null && !L.loopNamedDay(l, 30))
    .map((l) => ({ l, age: B.startAge(l, marks) ?? 0 })).filter((x) => x.age >= 7).sort((a, b) => b.age - a.age).slice(0, 5)
    .map((x) => ({ ...x, words: B.wordsFor(P, x.l) }));
  return { added, done, dropped, loops };
}

function oldLoops(P) {
  const days = L.config(P).decay.loopDays;
  const archivable = require("./loop").archive(P, {}).lines.length;
    const open = L.openLoops(P), B = require("./loop"), isHeld = B.heldBy(P, open), marks = B.readyMarks(P);
  // Age counts from the day the loop could last move (a wait that ended, a loop it needed that was closed).
  const rows = open.filter((l) => !L.loopSnoozed(l)).map((l) => ({ l, age: B.startAge(l, marks), left: L.daysUntil(L.loopDue(l)) }));
  // A loop that waits for another open loop (@needs) is not old: it cannot start yet.
  const old = days > 0 ? rows.filter((r) => r.age !== null && r.age > days && r.left === null && !L.loopWaiting(r.l) && !isHeld(r.l)).sort((a, b) => (b.age ?? 0) - (a.age ?? 0)) : [];
  const listed = new Set(old.map((r) => r.l));
  return {
    dupes: loopDupes(P),
    named: rows.filter((r) => L.loopNamedDay(r.l, 30)).map((r) => ({ ...r, day: L.loopNamedDay(r.l, 30) })).sort((a, b) => a.day.localeCompare(b.day)),
    overdue: rows.filter((r) => r.left !== null && r.left < 0).sort((a, b) => (a.left ?? 0) - (b.left ?? 0)),
    old,
    ignored: ignoredLoops(P).filter((r) => !listed.has(r.l)), // an old loop is listed once, with the old ones
    skipped: skippedLoops(P).filter((r) => !listed.has(r.l)).map((r) => ({ ...r, words: B.wordsFor(P, r.l) })),
    archivable,
    // Loops whose own text says they wait on someone, with no @waiting: marking them keeps them out of the way.
    waitHints: rows.filter((r) => !L.loopWaiting(r.l) && WAIT_WORDS.test(L.loopText(r.l))).map((r) => ({ ...r, words: B.wordsFor(P, r.l) })),
  };
}

/**
 * Open loops the session-start cue showed in decay.ignoredShows (default 10; 0 turns it off) different sessions or
 * more, on decay.ignoredDays (default 5) different days or more, exactly as they are now (any edit starts the count
 * again), and that are not snoozed, overdue or waiting on someone else: reminders read and passed over each time, to
 * close, snooze or drop. Several sessions in one busy day count as one day, so a loop added this week is not listed.
 * Most shown first.
 * @returns {Array<{l: string, shows: number, days: number}>}
 */
function ignoredLoops(P) {
  const cfg = L.config(P).decay, min = Number(cfg.ignoredShows), minDays = Math.max(1, Number(cfg.ignoredDays) || 1);
  if (!(min > 0)) return [];
  const { loopKey } = require("./cue");
  /** @type {Map<string, {s: Set<string>, d: Set<string>}>} */
  const seen = new Map();
  for (const a of L.readJsonl(P.access)) {
    if (a.tool !== "cue-loops" || !Array.isArray(a.keys)) continue;
    const s = String(a.session || a.ts), d = L.dayOf(a.ts);
    for (const k of a.keys) {
      if (!seen.has(k)) seen.set(k, { s: new Set(), d: new Set() });
      const e = /** @type {{s: Set<string>, d: Set<string>}} */ (seen.get(k));
      e.s.add(s); e.d.add(d);
    }
  }
  return L.openLoops(P).filter((l) => !L.loopSnoozed(l) && !L.loopWaiting(l) && !((L.daysUntil(L.loopDue(l)) ?? 0) < 0))
    .map((l) => { const e = seen.get(loopKey(l)); return { l, shows: e ? e.s.size : 0, days: e ? e.d.size : 0 }; })
    .filter((r) => r.shows >= min && r.days >= minDays).sort((a, b) => b.shows - a.shows);
}

/**
 * Open loops passed over with hippo loop next --skip (or memory_next_loop's skip) on decay.skippedDays (default 3; 0 turns
 * it off) different days or more in the last 30 days, as they are now (a reworded loop starts again), and that are not
 * snoozed or waiting on someone else: picked as the thing to do and turned down each time, so it may need a snooze, a
 * wait, smaller steps or a drop. Most skipped first.
 * @returns {Array<{l: string, days: number}>}
 */
function skippedLoops(P) {
  const min = Number(L.config(P).decay.skippedDays);
  if (!(min > 0)) return [];
  /** @type {Map<string, Set<string>>} */
  const seen = new Map();
  for (const a of L.readJsonl(P.access)) {
    if (a.tool !== "loop-skip" || daysSince(a.ts) > 30) continue;
    for (const k of [].concat(a.keys || [])) { if (!seen.has(String(k))) seen.set(String(k), new Set()); /** @type {Set<string>} */ (seen.get(String(k))).add(L.dayOf(a.ts)); }
  }
  if (!seen.size) return [];
  return L.openLoops(P).filter((l) => !L.loopSnoozed(l) && !L.loopWaiting(l))
    .map((l) => ({ l, days: (seen.get(L.waitKey(l)) || new Set()).size })).filter((r) => r.days >= min).sort((a, b) => b.days - a.days);
}

/**
 * Open loops that look like the same to-do written twice: in the same project (or one has none), sharing at least 3
 * words and decay.loopDupes (0 to 1, default 0.4) of all their words. Each pair once, the closest first.
 * @returns {Array<{a: string, b: string, score: number}>}
 */
function loopDupes(P) {
  const min = Number(L.config(P).decay.loopDupes);
  if (!(min > 0)) return [];
  const tag = (/** @type {string} */ l) => ((l.match(/^\d{4}-\d{2}-\d{2} \(([^)]*)\)/) || [])[1] || "").toLowerCase();
  const rows = L.openLoops(P).map((l) => ({ l, t: tag(l), w: new Set(L.tokenize(L.loopText(l).replace(/^\d{4}-\d{2}-\d{2} (\([^)]*\) )?/, ""))) }));
  const out = [];
  for (let i = 0; i < rows.length; i++) for (let j = i + 1; j < rows.length; j++) {
    const a = rows[i], b = rows[j];
    if (a.t && b.t && a.t !== b.t) continue;
    let n = 0;
    for (const x of a.w) if (b.w.has(x)) n++;
    const score = n / (a.w.size + b.w.size - n || 1);
    if (n >= 3 && score >= min) out.push({ a: a.l, b: b.l, score });
  }
  return out.sort((x, y) => y.score - x.score);
}

/** The git repos this vault knows: the vault itself and the projects its episodes ran in, where they still exist. */
function knownRepos(P, { maxEpisodes = Infinity } = {}) {
  const found = new Map();
  const add = (p) => {
    const dir = L.expandHome(String(p || "").trim());
    if (!dir || found.has(L.norm(dir))) return;
    try { if (fs.existsSync(path.join(dir, ".git"))) found.set(L.norm(dir), dir); } catch {}
  };
  add(P.vault);
  // Episode files start with their date, so the newest come last; a hook reads only the newest maxEpisodes.
  const eps = L.walk(P.episodes).filter((x) => x.endsWith(".md")).sort((a, b) => path.basename(a).localeCompare(path.basename(b)));
  for (const f of eps.slice(-Math.min(eps.length, maxEpisodes))) {
    const { fm } = L.fmOf(fs.readFileSync(f, "utf8"));
    add(fm.project);
    for (const x of [].concat(fm.projects || [])) add(x);
  }
  return [...found.values()];
}
/**
 * The repositories to look at for stashes and branches: the known ones plus every one a session started in during the
 * last 30 days (.commit-seen.json), each once even when opened as a worktree too (they share one stash list and one set
 * of branches), named after the main repository's folder.
 * @returns {Array<{dir: string, common: string, name: string}>}
 */
function recentRepos(P) {
  const dirs = new Map(knownRepos(P).map((d) => [L.norm(d), d]));
  try {
    const seen = JSON.parse(fs.readFileSync(path.join(P.vault, ".commit-seen.json"), "utf8")) || {};
    for (const [k, v] of Object.entries(seen)) if (v && Date.now() - Number(v.at) < 30 * 864e5 && !dirs.has(k)) dirs.set(k, String(v.dir || k));
  } catch {}
  const C = require("./commitcheck"), byCommon = new Map();
  for (const d of dirs.values()) {
    try {
      if (!fs.existsSync(d)) continue;
      const { root, common } = C.headOf(d);
      if (!root || !common) continue;
      // The real path: on Windows a worktree's link to its repository is written with long folder names, while the
      // repository may be known by its short 8.3 name (C:\Users\RUNNER~1\...); both must give one key.
      let key = common;
      try { key = fs.realpathSync.native(common); } catch {}
      if (byCommon.has(L.norm(key))) continue;
      byCommon.set(L.norm(key), { dir: root, common, name: path.basename(common) === ".git" ? path.basename(path.dirname(common)) : path.basename(root) });
    } catch {}
  }
  return [...byCommon.values()];
}
/**
 * Stashes left for decay.stashDays or more in the repositories you worked in: the known ones, and every repository a
 * session started in during the last 30 days (.commit-seen.json), so one in a project you stopped opening is not lost.
 * @returns {Array<{repo: string, ref: string, days: number, message: string}>}
 */
function oldStashes(P) {
  const days = Number(L.config(P).decay.stashDays);
  if (!(days > 0)) return [];
  const C = require("./commitcheck"), out = [];
  for (const r of recentRepos(P)) { try { for (const x of C.stashes(P, r.dir, { days, all: true })) out.push({ repo: r.name, ref: x.ref, days: x.days, message: x.message }); } catch {} }
  return out.sort((a, b) => b.days - a.days);
}
/**
 * Work that lives only in one repository's branches and is easy to lose: local branches with commits not on any remote
 * branch, the oldest of them made decay.unpushedDays or more days ago (only in a repository that has a remote); and local
 * branches not merged into the main branch and with no commit for decay.branchDays or more days. git runs only here
 * (the weekly review), never at a session start, and only reads.
 * Each branch carries the open loop it may be about (a branch reminder for it, or its words), and a repository whose
 * remote branches were last updated decay.fetchDays or more days ago, with a branch listed, is named in stale: the
 * lists compare with what git last fetched, so a push or merge made elsewhere since is not seen.
 * @returns {{unpushed: Array<{repo: string, branch: string, days: number, count: number, loop: string}>, old: Array<{repo: string, branch: string, days: number, gone: boolean, out: boolean, loop: string}>, stale: Array<{repo: string, days: number | null}>}}
 */
function branchWork(P) {
  const cfg = L.config(P).decay, upDays = Number(cfg.unpushedDays), oldDays = Number(cfg.branchDays);
  /** @type {any[]} */
  const unpushed = [], old = [], stale = [];
  if (!(upDays > 0) && !(oldDays > 0)) return { unpushed, old, stale };
  const C = require("./commitcheck");
  const loopFor = (/** @type {string} */ b, /** @type {string} */ dir) => {
    const words = b.replace(/[\/_.-]+/g, " ");
    try { return C.branchLoops(P, b)[0] || (C.match(P, words, { ...L.config(P).loops, maxHints: 1 }, dir)[0] || {}).l || ""; } catch { return ""; }
  };
  const now = Date.now() / 1000;
  for (const r of recentRepos(P)) {
    const git = (/** @type {string[]} */ a) => { const x = require("child_process").spawnSync("git", ["-C", r.dir, ...a], { encoding: "utf8", windowsHide: true, timeout: 5000 }); return x.status === 0 ? String(x.stdout || "") : ""; };
    const refs = (/** @type {string} */ f) => git(["for-each-ref", `--format=${f}`, "refs/heads"]).split(/\r?\n/).map((l) => l.split("\t")).filter((x) => x[0] && x[1]);
    const base = "%(refname:short)%09%(committerdate:unix)%09%(upstream:track)%09%(HEAD)";
    let heads = refs(base + "%(worktreepath)"); // %(worktreepath) needs git 2.23 or later
    if (!heads.length) heads = refs(base);
    if (!heads.length) continue;
    const hasRemote = git(["remote"]).trim() !== "";
    const told = new Set();
    // Pushed once, and its remote branch deleted since: most often merged on GitHub (a squash or rebase merge leaves
    // the local commits on no remote branch), so not "on this computer only".
    const gone = new Set(heads.filter((x) => /\[gone\]/.test(x[2] || "")).map((x) => x[0]));
    // Checked out here or in a worktree: git branch -D refuses it, so it is not offered for deleting.
    const out = new Set(heads.filter((x) => /\S/.test(String(x[3] || "").replace(/^ /, ""))).map((x) => x[0]));
    if (upDays > 0 && hasRemote) {
      // One git log for all branches: each commit on no remote branch, with the branch it was reached from.
      /** @type {Map<string, number[]>} */
      const by = new Map();
      for (const l of git(["log", "--branches", "--not", "--remotes", "--source", "--format=%ct%x09%S", "-n", "2000"]).split(/\r?\n/)) {
        const m = l.match(/^(\d+)\t(?:refs\/heads\/)?(.+)$/);
        if (m) by.set(m[2], [...(by.get(m[2]) || []), Number(m[1])]);
      }
      for (const [b, ts] of by) {
        const days = Math.floor((now - Math.min(...ts)) / 86400);
        if (days >= upDays && !gone.has(b)) { unpushed.push({ repo: r.name, branch: b, days, count: ts.length, loop: loopFor(b, r.dir) }); told.add(b); }
      }
    }
    if (oldDays > 0) {
      const remoteHead = (git(["symbolic-ref", "-q", "--short", "refs/remotes/origin/HEAD"]).trim().match(/^[^/]+\/(.+)$/) || [])[1];
      const main = [remoteHead, "main", "master", "trunk"].find((b) => b && heads.some((x) => x[0] === b));
      if (!main) continue;
      const noMerged = (/** @type {string} */ ref) => new Set(git(["for-each-ref", `--no-merged=${ref}`, "--format=%(refname:short)", "refs/heads"]).split(/\r?\n/).filter(Boolean));
      const unmerged = noMerged(main);
      // Merged on GitHub and not pulled yet: merged into the remote's copy of the main branch, so not listed.
      for (const rm of git(["for-each-ref", "--format=%(refname:short)", `refs/remotes/*/${main}`]).split(/\r?\n/).filter(Boolean)) {
        const there = noMerged(rm);
        for (const b of [...unmerged]) if (!there.has(b)) unmerged.delete(b);
      }
      for (const [b, t] of heads) {
        const days = Math.floor((now - Number(t)) / 86400);
        if (b !== main && unmerged.has(b) && !told.has(b) && days >= oldDays) old.push({ repo: r.name, branch: b, days, gone: gone.has(b), out: out.has(b), loop: loopFor(b, r.dir) });
      }
    }
  }
  // A repository with a branch listed whose remote branches were not updated (fetch, pull or push) for fetchDays.
  const fetchDays = Number(cfg.fetchDays);
  if (fetchDays > 0) for (const r of recentRepos(P)) {
    if (![...unpushed, ...old].some((x) => x.repo === r.name)) continue;
    let last = 0;
    const look = (/** @type {string} */ f) => { try { const st = fs.statSync(f); if (st.isDirectory()) { for (const e of fs.readdirSync(f)) look(path.join(f, e)); } else last = Math.max(last, st.mtimeMs); } catch {} };
    look(path.join(r.common, "FETCH_HEAD")); look(path.join(r.common, "logs", "refs", "remotes")); look(path.join(r.common, "refs", "remotes"));
    const days = last ? Math.floor((Date.now() - last) / 864e5) : null;
    if (days === null || days >= fetchDays) stale.push({ repo: r.name, days });
  }
  return { unpushed: unpushed.sort((a, b) => b.days - a.days), old: old.sort((a, b) => b.days - a.days), stale };
}
/** The branch names a repository has, local and remote ("origin/feature/x" counts as "feature/x"), read from .git. */
function gitBranches(dir) {
  const out = new Set();
  try {
    let gd = path.join(dir, ".git");
    if (fs.statSync(gd).isFile()) { const m = fs.readFileSync(gd, "utf8").match(/^gitdir:\s*(.+)$/m); if (!m) return out; gd = path.resolve(dir, m[1].trim()); }
    const cf = path.join(gd, "commondir"); // a worktree keeps its refs in the main repository
    if (fs.existsSync(cf)) gd = path.resolve(gd, fs.readFileSync(cf, "utf8").trim());
    const name = (/** @type {string} */ ref) => { const m = ref.match(/^refs\/heads\/(.+)$/) || ref.match(/^refs\/remotes\/[^/]+\/(.+)$/); return m && m[1] !== "HEAD" ? m[1] : ""; };
    const walk = (/** @type {string} */ rel) => {
      const abs = path.join(gd, rel);
      if (!fs.existsSync(abs)) return;
      for (const e of fs.readdirSync(abs, { withFileTypes: true })) { const r = rel + "/" + e.name; if (e.isDirectory()) walk(r); else if (name(r)) out.add(name(r)); }
    };
    walk("refs/heads"); walk("refs/remotes");
    const packed = path.join(gd, "packed-refs");
    if (fs.existsSync(packed)) for (const l of fs.readFileSync(packed, "utf8").split(/\r?\n/)) { const m = l.match(/^[0-9a-f]{7,64} (refs\/\S+)$/); if (m && name(m[1])) out.add(name(m[1])); }
  } catch {}
  return out;
}
/**
 * Open loops brought up on a git branch (@when:branch:<name>) that is in none of the repositories hippo knows (the
 * vault and the projects in episodes), a week or more after they were written: the branch was merged and deleted, or
 * renamed, so the reminder can never come up. A newer one may name a branch not made yet, so it is left alone.
 */
function goneBranchLoops(P) {
  const want = L.openLoops(P).filter((l) => !L.loopSnoozed(l)).map((l) => ({ l, b: L.loopTriggers(l).filter((t) => t.startsWith("branch:")).map((t) => t.slice(7)) }))
    .filter((x) => x.b.length && -(L.daysUntil(L.loopDate(x.l)) ?? 0) >= 7);
  if (!want.length) return [];
  const names = [...new Set(knownRepos(P).flatMap((r) => [...gitBranches(r)]))];
  if (!names.length) return [];
  return want.filter((x) => x.b.every((b) => !names.some((n) => L.branchMatches(b, n)))).map((x) => ({ ...x, words: require("./loop").wordsFor(P, x.l) }));
}
/**
 * Open loops freed because the loop they needed (@needs) was dropped, not done, and not changed in decay.freedDays since:
 * the work they waited for will not happen, so start each one or drop it too.
 */
function droppedFreed(P) {
  const days = Number(L.config(P).decay.freedDays) || 0;
  if (!(days > 0)) return [];
  const B = require("./loop"), marks = B.readyMarks(P), open = L.openLoops(P), held = B.heldBy(P, open), now = Date.now();
  return open.filter((l) => marks.dropped.has(L.waitKey(l)) && !L.loopSnoozed(l) && !L.loopDue(l) && !L.loopWaiting(l) && !held(l))
    .map((l) => ({ l, days: Math.floor((now - Number(marks.since.get(L.waitKey(l)))) / 864e5), words: B.wordsFor(P, l) }))
    .filter((x) => x.days >= days);
}
const VAULT_DIRS = /^(wiki|raw|episodes|inbox|memory|template)\//; // the vault's own files, which change all the time
/**
 * Relative file paths a page names (src/lib/start-point.ts, or src\\lib\\start-point.ts as Windows writes it, read as
 * the same path), without links, URLs, absolute paths or the vault's own folders.
 */
function namedFiles(body) {
  const text = String(body).replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, " ").replace(/\[\[[^\]]*\]\]/g, " ");
  const out = new Set();
  for (const m of text.matchAll(/(?<![\w.:/\\~-])((?:[\w.-]+[/\\])+[\w.-]+\.[A-Za-z][A-Za-z0-9]{0,5})(?![\w/\\])/g)) {
    const rel = m[1].replace(/\\/g, "/").replace(/^\.\//, "");
    if (!VAULT_DIRS.test(rel) && !rel.split("/").includes("..")) out.add(rel);
  }
  return [...out];
}
/** One git question with a short timeout; "" when git is missing or says nothing. */
function git(repo, args, timeout = 5000) {
  const r = require("child_process").spawnSync("git", ["-C", repo, ...args], { encoding: "utf8", windowsHide: true, timeout });
  return r.status === 0 ? String(r.stdout || "").trim() : "";
}
/**
 * Pages that name a code file which changed after the page was last updated, or which is gone from its repo (deleted
 * or moved), so the page may describe code that is no longer there. The repo is the one known repo that has the file,
 * or, for a file gone from all of them, the one repo the page names whose history had it; when the page names repos
 * and none of them has the file, or more than one could be meant, the file is skipped rather than guessed. Lessons are
 * left out: the file a lesson names is where its mistake was seen, and sessions confirm or break lessons instead.
 * Reported by hippo decay, and for one page by the read hook when Claude opens it (pages, with a short git timeout and
 * a few checks, so the hook stays fast); decay.watchFiles: false turns both off.
 * @param {any} P
 * @param {{maxChecks?: number, pages?: string[] | null, timeoutMs?: number, maxEpisodes?: number}} [opts]
 * @returns {Array<{name: string, file: string, repo: string, date: string, gone: boolean, updated: string}>}
 */
function changedFiles(P, opts = {}) {
  const { maxChecks = 300, pages = null, timeoutMs = 5000, maxEpisodes = Infinity } = opts;
  if (L.config(P).decay.watchFiles === false) return [];
  const list = pages || L.wikiPages(P);
  if (pages && !pages.some((f) => { try { return namedFiles(L.fmOf(fs.readFileSync(f, "utf8")).body).length > 0; } catch { return false; } })) return [];
  const repos = knownRepos(P, { maxEpisodes });
  if (!repos.length) return [];
  const out = [];
  const cache = new Map();
  // "YYYY-MM-DD seconds": the day of the last commit that touched the path, and its exact time for same-day ties.
  const lastChange = (repo, rel) => {
    const k = `${repo}\n${rel}`;
    if (!cache.has(k)) cache.set(k, cache.size < maxChecks ? git(repo, ["log", "-1", "--format=%cs %ct", "--", rel], timeoutMs) : "");
    return cache.get(k);
  };
  const secondsOf = (s) => Number(String(s).split(" ")[1]) || 0;
  for (const f of list) {
    let text0;
    try { text0 = fs.readFileSync(f, "utf8"); } catch { continue; }
    const { fm, body } = L.fmOf(text0);
    // A lesson names the file where its mistake was seen as evidence, not as code it describes; lessons are checked by
    // the sessions that apply or break them (sleep), so a later change to that file does not make one out of date.
    if (fm.type === "lesson") continue;
    const updated = String(fm.updated || fm.created || "");
    if (!/^\d{4}-\d{2}-\d{2}/.test(updated)) continue;
    const files = namedFiles(body);
    if (!files.length) continue;
    const text = `${path.basename(f, ".md")} ${fm.title || ""} ${[].concat(fm.tags || []).join(" ")} ${body}`.toLowerCase();
    // The vault's own folder name (say "brain") shows up on many of its pages without meaning that project, so only
    // the other repos count as named.
    const named = repos.filter((r) => L.norm(r) !== L.norm(P.vault) && path.basename(r).length >= 3 && text.includes(path.basename(r).toLowerCase()));
    for (const rel of files) {
      const have = repos.filter((r) => { try { return fs.existsSync(path.join(r, rel)); } catch { return false; } });
      let repo = "", gone = false;
      if (have.length) {
        const pick = named.length ? have.filter((r) => named.includes(r)) : have;
        if (pick.length !== 1) continue; // another repo is meant, or the page does not say which one
        repo = pick[0];
      } else {
        const had = (named.length ? named : repos).filter((r) => lastChange(r, rel));
        if (had.length !== 1) continue; // never in a known repo (an example path), or more than one could be meant
        repo = had[0]; gone = true;
      }
      const last = lastChange(repo, rel), date = last.split(" ")[0], day = updated.slice(0, 10);
      // A file removed before the page was last updated is one the page already knew was gone (a record of a removal).
      // Removed the same day: the page knew when its own last commit in the vault came with the removal or after it.
      if (gone && date === day && secondsOf(last) && secondsOf(lastChange(P.vault, path.relative(P.vault, f).replace(/\\/g, "/"))) >= secondsOf(last)) continue;
      if (date && (gone ? date >= day : date > day)) out.push({ name: path.basename(f, ".md"), file: rel, repo: path.basename(repo), date, gone, updated: day });
    }
  }
  return out;
}

/**
 * One line for a page someone is about to rely on, when code it names changed after its last update (or is gone), or "".
 * Kept cheap for hooks and the MCP server: a few short git calls and the newest 200 episodes.
 */
function staleLine(P, file) {
  try {
    const hits = changedFiles(P, { pages: [file], maxChecks: 5, timeoutMs: 700, maxEpisodes: 200 });
    if (!hits.length) return "";
    const what = hits.slice(0, 2).map((c) => (c.gone ? `${c.file} (no longer in ${c.repo})` : `${c.file} (changed in ${c.repo} on ${c.date})`)).join(", ");
    return `[[${hits[0].name}]] was last updated ${hits[0].updated}, but the code it names moved on since: ${what}${hits.length > 2 ? ` (+${hits.length - 2})` : ""}. Check the code before relying on the page, and offer to update it.`;
  } catch { return ""; }
}
/** Moves one page to wiki/archive/, updates the index and logs why. Reversible with --restore. */
function archivePage(P, f, name, why) {
  const idx = path.join(P.wiki, "index.md");
  let t = fs.existsSync(idx) ? fs.readFileSync(idx, "utf8") : "# Index\n";
  const dest = path.join(P.wiki, "archive", path.basename(f));
  if (fs.existsSync(dest)) throw new Error(`wiki/archive/ already has ${path.basename(f)}: rename or remove one of the two first`);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.renameSync(f, dest);
  t = t.replace(new RegExp(`^- \\[\\[${escRe(name)}\\]\\].*\\r?\\n?`, "m"), "");
  if (!/## Archive/.test(t)) t = t.trimEnd() + "\n\n## Archive\n";
  t = t.trimEnd() + `\n- [[${name}]] - archived ${L.today()} (restore with: hippo decay --restore ${name})\n`;
  fs.writeFileSync(idx, t);
  fs.appendFileSync(path.join(P.wiki, "log.md"), `\n## [${L.today()}] archive | ${name}\nMoved to wiki/archive/ (accessibility lowered, content kept). ${why} Undo: hippo decay --restore ${name}\n`);
}

/** Lessons that no session has confirmed for lessons.archiveDays (counting edits, retrievals and confirmations). */
function weakLessons(P) {
  const cfg = L.config(P).lessons;
  const strength = L.readStrength(P).lessons;
  const lastAccess = {};
  for (const a of L.readJsonl(P.access)) if (a.page) lastAccess[a.page] = L.dayOf(a.ts);
  const out = [];
  for (const f of L.wikiPages(P)) {
    const { fm } = L.fmOf(fs.readFileSync(f, "utf8"));
    if (fm.type !== "lesson") continue;
    const name = path.basename(f, ".md");
    const st = strength[name] || { hits: 0 };
    const dates = [fm.created, fm.updated, st.last, st.restored, lastAccess[name]].filter((d) => d && !isNaN(Date.parse(d)));
    const idle = dates.length ? Math.min(...dates.map(daysSince)) : null;
    if (idle === null || idle < cfg.archiveDays) continue;
    if (st.last && daysSince(st.last) < cfg.archiveDays) continue;
    out.push({ f, name, hits: st.hits, idle });
  }
  return out.sort((a, b) => a.hits - b.hits || b.idle - a.idle);
}
/** Called by sleep: archives up to maxArchivePerRun unconfirmed lessons when lessons.autoArchive is on. */
function autoArchiveLessons(P) {
  const cfg = L.config(P).lessons;
  if (!cfg.autoArchive || !L.autoWrites(P)) return []; // automation.writes: false stops every automatic write
  const done = [];
  for (const w of weakLessons(P).filter((x) => x.hits === 0).slice(0, cfg.maxArchivePerRun)) {
    try { archivePage(P, w.f, w.name, `Automatic: no session confirmed this lesson in ${w.idle} days (lessons.autoArchive).`); } catch { continue; } // name taken in archive: leave it
    done.push(w.name);
  }
  if (done.length) {
    const s = L.readStrength(P);
    for (const n of done) s.archived.push({ name: n, at: L.today() });
    s.archived = s.archived.slice(-50);
    L.writeStrength(P, s);
  }
  return done;
}

function run(argv) {
  const P = L.paths(L.vaultDir(argv));
  const apply = L.opt(argv, "--apply"), restore = L.opt(argv, "--restore");
  const logEntry = (op, title, body) => fs.appendFileSync(path.join(P.wiki, "log.md"), `\n## [${L.today()}] ${op} | ${title}\n${body}\n`);
  const idx = path.join(P.wiki, "index.md");
  if (apply || restore) {
    const name = apply || restore;
    const f = L.wikiPages(P, { archive: true }).find((x) => path.basename(x, ".md") === name);
    if (!f) { console.error("page not found:", name); process.exit(1); }
    const inArchive = /[\\/]archive[\\/]/.test(f);
    if (apply && inArchive) { console.error("already archived"); process.exit(1); }
    if (restore && !inArchive) { console.error("not archived"); process.exit(1); }
    let t = fs.existsSync(idx) ? fs.readFileSync(idx, "utf8") : "# Index\n";
    const lineRe = new RegExp(`^- \\[\\[${escRe(name)}\\]\\].*\\r?\\n?`, "m");
    const { fm } = L.fmOf(fs.readFileSync(f, "utf8"));
    if (apply) {
      try { archivePage(P, f, name, "Approved by the user."); } catch (e) { console.error(e.message + "; nothing was moved."); process.exit(1); }
      console.log(`archived [[${name}]] -> wiki/archive/. Undo: hippo decay --restore ${name}`);
    } else {
      const folder = folderOf(fm.type);
      const dest = path.join(P.wiki, folder, path.basename(f));
      if (fs.existsSync(dest)) { console.error(`wiki/${folder}/ already has a page named ${name}; nothing was moved. Rename one of them first.`); process.exit(1); }
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.renameSync(f, dest);
      t = t.replace(lineRe, "");
      const heading = HEADINGS[folder] || "Concepts";
      const entry = `- [[${name}]] - ${fm.tldr || ""} (${fm.status})\n`;
      const hre = new RegExp(`(## ${heading}\\r?\\n)`);
      t = hre.test(t) ? t.replace(hre, `$1${entry}`) : t.trimEnd() + `\n\n## ${heading}\n${entry}`;
      fs.writeFileSync(idx, t);
      logEntry("refactor", `restore ${name}`, "Restored from wiki/archive/ by the user.");
      if (fm.type === "lesson") { const st = L.readStrength(P); (st.lessons[name] ||= { hits: 0 }).restored = L.today(); st.archived = st.archived.filter((x) => x.name !== name); L.writeStrength(P, st); }
      console.log(`restored [[${name}]] -> wiki/${folder}/ and re-added to the index`);
    }
    return;
  }
  const cfg = L.config(P).decay;
  const rows = report(P);
  console.log(`decay report. Thresholds: unused ${cfg.unusedDays}d, draft ${cfg.draftDays}d, verified ${cfg.verifiedDays}d.`);
  const old = oldDeadEnds(P), oldErr = oldKnownErrors(P), stale = staleFixes(P);
  for (const c of changedFiles(P)) {
    const row = rows.find((r) => r.name === c.name) || (rows.push({ name: c.name, reasons: [] }), rows[rows.length - 1]);
    row.reasons.push(c.gone ? `names ${c.file}, which is no longer in ${c.repo} (deleted or moved, ${c.date}): update or re-verify`
      : `names ${c.file}, which changed in ${c.repo} on ${c.date}, after this page's last update (${c.updated}): re-verify`);
  }
  const lp = oldLoops(P), gone = goneBranchLoops(P), freed = droppedFreed(P), stashed = oldStashes(P), bw = branchWork(P);
  const oldSet = new Set([...lp.old, ...lp.overdue].map((r) => r.l)), grow = growingLoops(P);
  grow.loops = grow.loops.filter((x) => !oldSet.has(x.l));
  // --skip-batch (the weekly check): to-dos that hippo batch already fixes with one yes are not listed again here.
  if (L.flag(argv, "--skip-batch")) {
    const plan = require("./batch").plan(P), inBatch = new Set(plan.map((x) => x.loop));
    const out = (/** @type {{l: string}} */ r) => !inBatch.has(r.l);
    lp.named = lp.named.filter(out); lp.waitHints = lp.waitHints.filter(out); lp.old = lp.old.filter(out);
    lp.ignored = lp.ignored.filter(out); lp.skipped = lp.skipped.filter(out); grow.loops = grow.loops.filter(out);
    lp.dupes = lp.dupes.filter((d) => !inBatch.has(d.a) && !inBatch.has(d.b));
    if (plan.some((x) => x.action === "archive")) lp.archivable = 0;
  }
  if (!grow.loops.length && !stashed.length && !bw.unpushed.length && !bw.old.length && !rows.length && !old.length && !oldErr.length && !stale.length && !lp.overdue.length && !lp.old.length && !lp.named.length && !lp.dupes.length && !lp.ignored.length && !lp.skipped.length && !lp.archivable && !lp.waitHints.length && !gone.length && !freed.length) console.log("nothing to review.");
  for (const r of rows) console.log(`- [[${r.name}]]\n    ${r.reasons.join("\n    ")}`);
  if (old.length) console.log(`Dead ends older than ${cfg.deadEndDays} days and not brought up in that time (check the reason still holds; delete the line in dead-ends.md if not):\n${old.map((d) => `- line ${d.line}, ${d.age} days: ${d.tried.slice(0, 100)}`).join("\n")}`);
  if (oldErr.length) console.log(`Known errors older than ${cfg.knownErrorDays} days and not brought up in that time (check the fix still works; delete the line in known-errors.md if not):\n${oldErr.map((k) => `- line ${k.line}, ${k.age} days: ${k.error.slice(0, 100)}`).join("\n")}`);
  if (stale.length) console.log(`Known errors whose fix did not work the last times it was shown (the command failed again with the same error; check the fix and change it in known-errors.md, or delete the line):\n${stale.map((k) => `- line ${k.line}: ${L.redact(k.error).slice(0, 90)} | fix: ${L.redact(k.fix).slice(0, 90)}`).join("\n")}`);
  const loopLine = (/** @type {string} */ l) => L.redact(L.stripInvisible(L.loopText(l))).slice(0, 110);
  if (lp.overdue.length) console.log(`Open loops past their due day (do it, close it with [x], or move @due):\n${lp.overdue.map((r) => `- ${L.dueLabel(r.l)}: ${loopLine(r.l)}`).join("\n")}`);
  if (lp.old.length) console.log(`Open loops older than ${cfg.loopDays} days, counted from the last day they could move (close with [x] ... done YYYY-MM-DD, keep, snooze with @after:YYYY-MM-DD, or add @due:YYYY-MM-DD or @when:<word>):\n${lp.old.slice(0, 25).map((r) => `- ${r.age} days: ${loopLine(r.l)}`).join("\n")}${lp.old.length > 25 ? `\n- ...and ${lp.old.length - 25} more` : ""}`);
  if (lp.named.length) console.log(`Open loops whose text names a deadline but that have no @due (the cue counts that day as due; add @due if it is the real deadline, or another day, or close the loop if that day has passed and it is done):\n${lp.named.slice(0, 25).map((r) => `- @due:${r.day}? ${loopLine(r.l)}`).join("\n")}`);
  if (lp.ignored.length) console.log(`Open loops shown at the start of ${cfg.ignoredShows} or more sessions, on ${cfg.ignoredDays} or more days, and never changed (a reminder read and passed over each time: close it, snooze it, give it a due day, or drop it; hippo loop close|snooze|due|drop <words>):\n${lp.ignored.slice(0, 15).map((r) => `- shown in ${r.shows} sessions on ${r.days} days: ${loopLine(r.l)}`).join("\n")}${lp.ignored.length > 15 ? `\n- ...and ${lp.ignored.length - 15} more` : ""}`);
  if (lp.skipped.length) console.log(`Open loops skipped as the next thing to do on ${cfg.skippedDays} or more days this month (picked and turned down each time: snooze it, mark it as waiting on someone, split it into a smaller first step, or drop it):\n${lp.skipped.slice(0, 10).map((r) => `- skipped on ${r.days} days: ${loopLine(r.l)}${r.words ? ` (hippo loop snooze ${r.words})` : ""}`).join("\n")}${lp.skipped.length > 10 ? `\n- ...and ${lp.skipped.length - 10} more` : ""}`);
  if (lp.waitHints.length) console.log(`Open loops whose text says they wait on someone, with no @waiting (mark one and the cue only counts it, then asks once whether to follow up: hippo loop wait <words> --on <who>):\n${lp.waitHints.slice(0, 10).map((r) => `- ${loopLine(r.l)}${r.words ? ` (hippo loop wait ${r.words} --on <who>)` : ""}`).join("\n")}${lp.waitHints.length > 10 ? `\n- ...and ${lp.waitHints.length - 10} more` : ""}`);
  if (gone.length) console.log(`Branch reminders whose branch is in none of your known repositories (merged and deleted, or renamed), so they can never come up (close it, drop it, or point it at the new branch):\n${gone.slice(0, 10).map((x) => `- branch ${x.b.join(", ")}: ${loopLine(x.l)}${x.words ? ` (hippo loop close ${x.words})` : ""}`).join("\n")}`);
  if (freed.length) console.log(`Open loops freed when the loop they waited for was dropped (not done), untouched for ${cfg.freedDays} days or more (start it, or drop it too if it depended on that work):\n${freed.slice(0, 10).map((x) => `- freed ${x.days} days ago: ${loopLine(x.l)}${x.words ? ` (hippo loop drop ${x.words})` : ""}`).join("\n")}`);
  if (stashed.length) console.log(`Stashes left for ${cfg.stashDays} or more days in your repositories (ask whether to bring each back, keep it as a to-do or drop it; the user runs git stash pop or git stash drop):\n${stashed.slice(0, 10).map((x) => `- ${x.repo} ${x.ref}, ${x.days} days: ${L.redact(L.stripInvisible(x.message))}`).join("\n")}${stashed.length > 10 ? `\n- ...and ${stashed.length - 10} more` : ""}`);
  const bname = (/** @type {string} */ b) => L.redact(L.stripInvisible(b)).slice(0, 80);
  const withLoop = (/** @type {{loop: string}} */ x) => (x.loop ? `; to-do it may be about: ${loopLine(x.loop)}` : "");
  if (bw.unpushed.length) console.log(`Branches with commits on this computer only, the oldest ${cfg.unpushedDays} or more days old (a disk failure or a deleted folder loses them; ask whether to push each; the user runs git push):\n${bw.unpushed.slice(0, 10).map((x) => `- ${x.repo} ${bname(x.branch)}: ${x.count} commit(s), the oldest ${x.days} days${withLoop(x)}`).join("\n")}${bw.unpushed.length > 10 ? `\n- ...and ${bw.unpushed.length - 10} more` : ""}`);
  if (bw.old.length) console.log(`Branches not merged and with no commit for ${cfg.branchDays} or more days (ask whether to finish it, keep it as a to-do or delete it; the user runs git branch -D):\n${bw.old.slice(0, 10).map((x) => `- ${x.repo} ${bname(x.branch)}: ${x.days} days${x.gone ? " (its remote branch was deleted: probably merged on GitHub)" : ""}${x.out ? " (checked out, here or in a worktree: switch away or remove the worktree before deleting it)" : ""}${withLoop(x)}`).join("\n")}${bw.old.length > 10 ? `\n- ...and ${bw.old.length - 10} more` : ""}`);
  if (bw.stale.length) console.log(`These lists compare with what git last fetched from the remote, and these repositories were not updated in ${cfg.fetchDays} or more days, so a push or merge made elsewhere is not seen (the user runs git fetch, then hippo decay again):\n${bw.stale.map((x) => `- ${x.repo}: ${x.days === null ? "never fetched" : `last updated ${x.days} days ago`}`).join("\n")}`);
  if (lp.archivable) console.log(`Closed loops closed more than ${L.config(P).loops.archiveDays} days ago: ${lp.archivable} (hippo loop archive --apply moves them to open-loops-archive.md, so open-loops.md stays short; nothing is deleted)`);
  if (grow.loops.length) console.log(`The to-do list grows faster than it is worked through (${grow.added} added, ${grow.done} done and ${grow.dropped} dropped in the last 30 days). The oldest that could move, with no due day (propose close, snooze or drop for each):\n${grow.loops.map((x) => `- ${x.age} days: ${loopLine(x.l)}${x.words ? ` (hippo loop close|snooze|drop ${x.words})` : ""}`).join("\n")}`);
  if (lp.dupes.length) console.log(`Open loops that look like the same to-do written twice (merge them: fold one into the other, then hippo loop drop <words> for the copy):\n${lp.dupes.slice(0, 10).map((d) => `- ${Math.round(d.score * 100)}% alike:\n    ${loopLine(d.a)}\n    ${loopLine(d.b)}`).join("\n")}`);
  console.log("\nThis report changes nothing. Archiving is per page and needs the user's approval: hippo decay --apply <page>. The one exception: with lessons.autoArchive on, sleep archives lessons that no session confirmed (undo with --restore).");
}
module.exports = { report, growingLoops, oldLoops, oldStashes, recentRepos, branchWork, goneBranchLoops, droppedFreed, gitBranches, ignoredLoops, skippedLoops, loopDupes, oldDeadEnds, oldKnownErrors, staleFixes, changedFiles, namedFiles, staleLine, knownRepos, run, archivePage, weakLessons, autoArchiveLessons };
if (require.main === module) run(process.argv.slice(2));
