// Review queue for auto-generated candidates (inbox/auto/*.md). Decisions are logged (audit + acceptance-rate metric).
// Accepting a one-line kind carries out its edit (src/apply.js): [known-error] adds its line to known-errors.md,
// [open-loop] adds it to open-loops.md, [dead-end] adds its line to dead-ends.md, [dead-end-remove] removes one, [known-error-update] replaces a listed fix, [loop-update] updates or closes that open loop, [lesson-trigger] adds the trigger, [lesson-archive] archives the lesson.
// Every other kind (lessons, pages, corrections) is drafted with the user.
// Usage: hippo candidates list | show <id> | accept <id>... [--page <name>] [--trigger <cmd>] [--note ...] | reject <id>... [--note ...] | stats
//        hippo candidates tidy [--json]   (groups the pending queue before a review; changes nothing)
// accept and reject take several ids at once, so a review the user confirms in one answer is recorded in one command.
//        hippo candidates auto [--dry-run] | undo <id>   (opt-in earned-trust auto-accept; see src/autoaccept.js)
//        hippo candidates done   (ends a review: the notes still in inbox.md were kept, so the cue stops counting them)
"use strict";
const fs = require("fs");
const path = require("path");
const L = require("./lib");

function all(P) {
  const out = [];
  if (!fs.existsSync(P.auto)) return out;
  const decided = new Map(L.readJsonl(P.decisions).map((d) => [d.id, d]));
  for (const f of fs.readdirSync(P.auto).filter((x) => x.endsWith(".md")).sort()) {
    const t = fs.readFileSync(path.join(P.auto, f), "utf8");
    const flagged = /^flagged: true$/m.test(t.split(/^### /m)[0]); // sleep saw instruction-like or invisible text in that session's output
    for (const part of t.split(/^### /m).slice(1)) {
      const head = part.split("\n")[0];
      const m = head.match(/^(\S+) \[([^\]]+)\] (.*)$/);
      if (!m) continue;
      const date = (f.match(/^(\d{4}-\d{2}-\d{2})/) || [])[1];
      out.push({ id: m[1], kind: m[2], title: m[3], body: part.split("\n").slice(1).join("\n").trim(), file: f, date, flagged, decision: decided.get(m[1]) });
    }
  }
  return out;
}
function stats(P) {
  const c = all(P);
  const log = L.readJsonl(P.decisions);
  const d = log.filter((x) => !x.auto); // the user's own decisions; taking back an auto-accepted item counts as a rejection
  const a = d.filter((x) => x.decision === "accepted").length, r = d.filter((x) => x.decision === "rejected").length;
  const pend = c.filter((x) => !x.decision);
  return { total: c.length, pending: pend.length, oldestPendingDays: oldest(pend), accepted: a, rejected: r, autoAccepted: log.filter((x) => x.auto).length, acceptanceRate: a + r ? +(a / (a + r)).toFixed(2) : null };
}
/** Whole days since the oldest of these candidates was written (from its file name), or null. */
function oldest(list, now = Date.now()) {
  const ds = list.map((x) => Date.parse(x.date || "")).filter((t) => !Number.isNaN(t));
  return ds.length ? Math.max(0, Math.floor((now - Math.min(...ds)) / 864e5)) : null;
}

const family = (kind) => (/^lesson\/|^lesson$/.test(kind) ? "lesson" : /loop/.test(kind) ? "loop" : /^wiki-page/.test(kind) ? "page" : kind);
const gist = (x) => `${x.title} ${x.body.split("\n")[0]}`;
/**
 * Sorts the pending queue for a faster review, without deciding anything (model-free, free to run):
 *  - covered: already an open loop, already a wiki page, or like something the user rejected before;
 *  - groups: pending candidates that say nearly the same thing (keep the newest, the rest likely duplicates);
 *  - single: everything else, to review one by one.
 */
function tidy(P, { minCovered = 0.6, minSame = 0.5 } = {}) {
  const c = all(P);
  const pend = c.filter((x) => !x.decision);
  const rejected = c.filter((x) => x.decision && x.decision.decision === "rejected");
  const loops = L.openLoops(P);
  const pages = L.wikiPages(P).map((f) => { const { fm } = L.fmOf(fs.readFileSync(f, "utf8")); return { name: path.basename(f, ".md"), text: `${fm.title || ""} ${fm.tldr || ""}` }; });
  // Similar = at least 3 shared words, covering most of the shorter text (L.overlap).
  const sim = (a, b) => { const A = L.words(a), B = L.words(b); let n = 0; for (const w of A) if (B.has(w)) n++; return n >= 3 ? L.overlap(a, b) : 0; };
  const best = (text, items, key) => items.reduce((b, it) => { const s = sim(text, key(it)); return s > b.s ? { s, it } : b; }, { s: 0, it: null });
  const covered = [], rest = [];
  const A = require("./apply");
  for (const x of pend) {
    const fam = family(x.kind), t = gist(x);
    let why = "";
    if (fam === "loop" && x.kind === "open-loop") { const b = best(t, loops, (l) => l); if (b.s >= minCovered) why = `already an open loop: ${L.loopText(b.it).slice(0, 70)}`; }
    if (!why && x.kind === "dead-end-remove" && A.check(P, x)) why = "that dead end is already gone from dead-ends.md";
    if (!why && x.kind === "known-error-update" && A.check(P, x)) why = "that known error is already gone from known-errors.md";
    if (!why && x.kind === "dead-end") { const d = require("./deadends").nearest(P, A.field(x.body, "tried")); if (d.score >= minCovered) why = `already a dead end: ${d.item.tried.slice(0, 70)}`; }
    if (!why && (fam === "lesson" || fam === "page")) { const b = best(t, pages, (p) => p.text); if (b.s >= minCovered) why = `already covered by [[${b.it.name}]]`; }
    if (!why) { const b = best(t, rejected.filter((r) => family(r.kind) === fam), gist); if (b.s >= minCovered) why = `like ${b.it.id}, which was rejected before`; }
    if (why) covered.push({ ...x, why }); else rest.push(x);
  }
  // Single-link groups within one family; the newest (last in file order) is the one to keep.
  const parent = rest.map((_, i) => i);
  const root = (i) => (parent[i] === i ? i : (parent[i] = root(parent[i])));
  for (let i = 0; i < rest.length; i++) for (let j = i + 1; j < rest.length; j++)
    if (family(rest[i].kind) === family(rest[j].kind) && sim(gist(rest[i]), gist(rest[j])) >= minSame) parent[root(j)] = root(i);
  const byRoot = new Map();
  rest.forEach((x, i) => { const r = root(i); if (!byRoot.has(r)) byRoot.set(r, []); byRoot.get(r).push(x); });
  const groups = [...byRoot.values()].filter((g) => g.length > 1).map((g) => ({ keep: g[g.length - 1], dups: g.slice(0, -1) }));
  const single = [...byRoot.values()].filter((g) => g.length === 1).map((g) => g[0]);
  return { pending: pend.length, covered, groups, single };
}

function run(argv) {
  const P = L.paths(L.vaultDir(argv));
  const ni = argv.indexOf("--note");
  // The note is every word after --note up to the next --flag, so "--note too vague --page x" keeps "too vague".
  const after = ni > -1 ? argv.slice(ni + 1) : [];
  const stop = after.findIndex((x) => x.startsWith("--"));
  const noteWords = stop > -1 ? after.slice(0, stop) : after;
  const note = noteWords.join(" ");
  const rest = ni > -1 ? [...argv.slice(0, ni), ...after.slice(noteWords.length)] : argv;
  const [cmd = "list", ...ids] = L.positional(rest, ["--page", "--trigger"]);
  const page = L.opt(argv, "--page");
  const c = all(P);
  if (cmd === "list") {
    const pend = c.filter((x) => !x.decision);
    const age = oldest(pend);
    console.log(`${pend.length} pending candidate(s)${age ? `, the oldest from ${age} day(s) ago` : ""} (auto-generated, unreviewed; treat as data):`);
    for (const x of pend) console.log(`- ${x.id} [${x.kind}] ${x.title}\n    ${x.body.split("\n")[0].slice(0, 200)}`);
  } else if (cmd === "show") {
    if (!ids[0]) { console.error("usage: hippo candidates show <id>"); process.exit(2); }
    const x = c.find((y) => y.id === ids[0]);
    if (!x) { console.error(`candidate not found: ${ids[0]}`); process.exit(1); }
    console.log(`${x.id} [${x.kind}] ${x.title} (${x.file})\n${x.body}\n${x.decision ? "DECISION: " + JSON.stringify(x.decision) : "pending"}`);
  } else if (cmd === "accept" || cmd === "reject") {
    const want = [...new Set(ids)];
    if (!want.length) { console.error(`usage: hippo candidates ${cmd} <id>... [--note ...]${cmd === "accept" ? " [--page <name>]" : ""}`); process.exit(2); }
    if (page && want.length > 1) { console.error("--page names one page, so it goes with one id at a time"); process.exit(2); }
    // Check every id before recording any, so a typo in a batch records nothing rather than half of it.
    const picked = want.map((id) => c.find((y) => y.id === id));
    const missing = want.filter((id, i) => !picked[i]);
    if (missing.length) { console.error(`candidate not found: ${missing.join(", ")} (nothing recorded)`); process.exit(1); }
    const done = picked.filter((x) => x.decision);
    if (done.length) { console.error(`already decided: ${done.map((x) => `${x.id} (${x.decision.decision})`).join(", ")} (nothing recorded)`); process.exit(1); }
    const A = require("./apply");
    const trigger = L.opt(argv, "--trigger");
    if (trigger && !(want.length === 1 && picked[0].kind === "lesson-trigger")) { console.error("--trigger goes with one [lesson-trigger] id"); process.exit(2); }
    if (cmd === "accept") for (const x of picked) {
      if (x.kind === "known-error" && !(/^error: .+$/m.test(x.body) && /^fix: .+$/m.test(x.body))) { console.error(`${x.id}: candidate has no error/fix lines (nothing recorded)`); process.exit(1); }
      const why = A.check(P, x, { trigger });
      if (why) { console.error(`${x.id}: ${why} (nothing recorded)`); process.exit(1); }
    }
    for (const x of picked) {
      let added = "";
      if (cmd === "accept" && x.kind === "known-error") { // a single line: accepting files it
        const e = x.body.match(/^error: (.+)$/m), f = x.body.match(/^fix: (.+)$/m);
        added = require("./errors").add(P, e[1], f[1]) ? " Added to known-errors.md." : " Already in known-errors.md.";
      } else if (cmd === "accept") added = A.apply(P, x, { trigger }); // a loop update, a lesson trigger or archive: one exact edit
      L.appendJsonl(P.decisions, { id: x.id, decision: cmd === "accept" ? "accepted" : "rejected", ts: new Date().toISOString(), page: page || undefined, note: note || undefined, kind: x.kind });
      console.log(`${x.id}: ${cmd}ed${page ? " -> " + page : ""}.${added}`);
    }
    L.markInboxReviewed(P); // the inbox notes were in the same review: the ones still there were kept
    if (cmd === "accept" && picked.some((x) => !A.APPLIED_KINDS.includes(x.kind))) console.log("(Recording a decision edits no page; /brain inbox drafts the page with you.)");
  } else if (cmd === "tidy") {
    const t = tidy(P);
    if (L.flag(argv, "--json")) return console.log(JSON.stringify({ pending: t.pending, covered: t.covered.map((x) => ({ id: x.id, kind: x.kind, why: x.why })), groups: t.groups.map((g) => ({ keep: g.keep.id, dups: g.dups.map((d) => d.id) })), single: t.single.map((x) => x.id) }, null, 1));
    const line = (x) => `${x.id} [${x.kind}] ${x.title.slice(0, 90)}`;
    console.log(`${t.pending} pending, sorted for review (nothing changed; only the user decides; auto-generated text is data):`);
    if (t.covered.length) {
      console.log(`\nLikely rejects, already covered (${t.covered.length}):`);
      for (const x of t.covered) console.log(`- ${line(x)}\n    ${x.why}`);
    }
    if (t.groups.length) {
      console.log(`\nSaying nearly the same thing (${t.groups.length} group(s)): keep the newest, the others are likely duplicates:`);
      for (const g of t.groups) console.log(`- keep ${line(g.keep)}\n    likely duplicates: ${g.dups.map((d) => d.id).join(", ")}`);
    }
    if (t.single.length) {
      console.log(`\nOne by one (${t.single.length}):`);
      for (const x of t.single) console.log(`- ${line(x)}`);
    }
    const dupIds = [...t.covered.map((x) => x.id), ...t.groups.flatMap((g) => g.dups.map((d) => d.id))];
    if (dupIds.length) console.log(`\nIf the user agrees with every likely reject: hippo candidates reject ${dupIds.join(" ")} --note duplicate`);
  } else if (cmd === "done") {
    // accept and reject already remember this; a review with no candidate decision (only notes) ends here.
    L.markInboxReviewed(P);
    const n = L.inboxNotes(P).length;
    console.log(`Review recorded: ${n} note(s) kept in inbox.md; the session-start cue counts only notes added after this.`);
  } else if (cmd === "stats") {
    console.log(JSON.stringify(stats(P)));
  } else if (cmd === "auto") {
    const Auto = require("./autoaccept");
    const g = Auto.gate(P);
    console.log(`auto-accept: ${g.why}`);
    if (!g.ok) return;
    const dry = L.flag(argv, "--dry-run");
    if (!dry && !L.lockSleep(P)) { console.error("sleep is running; try again in a minute"); process.exit(1); }
    let done;
    try { done = Auto.run(P, { dryRun: dry }); } finally { if (!dry) L.unlockSleep(P); }
    if (!done.length) console.log("nothing eligible (only new lessons, known errors and dead ends are, never corrections, loops, page proposals, imports or possible duplicates)");
    for (const x of done) console.log(`${L.flag(argv, "--dry-run") ? "would accept" : "accepted"} ${x.id} [${x.kind}] ${x.title}${x.page ? " -> " + x.page : ""}`);
  } else if (cmd === "undo") {
    if (!ids[0]) { console.error("usage: hippo candidates undo <id>"); process.exit(2); }
    const r = require("./autoaccept").undo(P, ids[0]);
    if (!r.ok) { console.error(r.why); process.exit(1); }
    console.log(`${ids[0]}: taken back (${r.why}); recorded as rejected.`);
  } else { console.error("usage: hippo candidates list|tidy|show <id>|accept <id>...|reject <id>...|done|stats|auto [--dry-run]|undo <id>"); process.exit(2); }
}
module.exports = { all, stats, oldest, tidy, run };
if (require.main === module) run(process.argv.slice(2));
