// Health metrics of the memory system: is it learning, is it cheap, is it used? Usage: hippo metrics [--json]
"use strict";
const fs = require("fs");
const path = require("path");
const L = require("./lib");
/** What a paused sleep waits for, by the kind of refusal (src/sleep.js limitKind). */
const PAUSE = { "signed-out": "paused: claude is not signed in (run claude, then /login); tries again", busy: "paused: the service was busy; tries again" };

/** Procedure pages and how often Claude opened each in the last procedures.windowDays; the most used are worth a skill. */
function procedureUse(P, pages) {
  const cfg = L.config(P).procedures;
  const names = pages.filter((f) => L.fmOf(fs.readFileSync(f, "utf8")).fm.type === "procedure").map((f) => path.basename(f, ".md"));
  const since = Date.now() - cfg.windowDays * 864e5;
  const uses = Object.fromEntries(names.map((n) => [n, 0]));
  for (const a of L.readJsonl(P.access)) if (a.tool === "read" && a.page in uses && Date.parse(a.ts) >= since) uses[a.page]++;
  const ranked = Object.entries(uses).sort((a, b) => b[1] - a[1]);
  // Worth a skill: used procedures.skillAfter times, counting opens and sessions that asked for it, with no skill yet.
  const A = require("./asks");
  return { total: names.length, windowDays: cfg.windowDays, used: ranked.filter((x) => x[1] > 0).map(([name, reads]) => ({ name, reads })), worthASkill: A.skillOffers(P).make.map((x) => x.name), repeatedAsks: A.repeated(P, 2).length };
}

/** How much the sleep input limit cuts from the most recent sessions sleep would process (no model calls). */
function longSessions(P, transcripts, n = 20) {
  const cfg = L.config(P).sleep, S = require("./sleep");
  const rows = [];
  for (const t of [...transcripts].sort((a, b) => b.mtime - a.mtime)) {
    if (rows.length >= n) break;
    const tr = L.readTranscript(t.file);
    if (!L.worthSleep(tr, cfg)) continue;
    rows.push(S.inputStats(tr, cfg));
  }
  const cut = rows.filter((r) => r.omitted > 0);
  return {
    measured: rows.length, cut: cut.length, inputChars: cfg.inputChars,
    avgOmittedPct: cut.length ? Math.round(cut.reduce((a, r) => a + r.omittedPct, 0) / cut.length) : 0,
    userTurnsOmitted: cut.reduce((a, r) => a + r.userTurnsOmitted, 0), errorLinesOmitted: cut.reduce((a, r) => a + r.errorLinesOmitted, 0),
  };
}

function collect(P) {
  const m = {};
  const pages = L.wikiPages(P);
  m.pages = { total: pages.length, byStatus: {}, byType: {} };
  for (const f of pages) {
    const { fm } = L.fmOf(fs.readFileSync(f, "utf8"));
    m.pages.byStatus[fm.status] = (m.pages.byStatus[fm.status] || 0) + 1;
    m.pages.byType[fm.type] = (m.pages.byType[fm.type] || 0) + 1;
  }
  m.archived = L.walk(path.join(P.wiki, "archive")).filter((f) => f.endsWith(".md")).length;
  m.episodes = L.walk(P.episodes).filter((f) => f.endsWith(".md")).length;
  const loops = fs.existsSync(P.loops) ? fs.readFileSync(P.loops, "utf8").split(/\r?\n/) : [];
  // Closed loops moved to open-loops-archive.md (hippo loop archive) still count as closed.
  const archived = fs.existsSync(P.loopsArchive) ? fs.readFileSync(P.loopsArchive, "utf8").split(/\r?\n/).filter((l) => /^- \[x\]/i.test(l)) : [];
  // To-do health: is the list being worked through, or only growing?
  const cfgAll = L.config(P), open = L.openLoops(P), shut = loops.filter((l) => /^- \[x\]/i.test(l)).concat(archived);
  const ended = (/** @type {string} */ word) => shut.filter((l) => { const d = (l.match(new RegExp(`\\s${word} (\\d{4}-\\d{2}-\\d{2})\\b`, "i")) || [])[1]; const n = L.daysUntil(d || ""); return n !== null && n <= 0 && n >= -30; }).length;
  m.openLoops = {
    open: loops.filter((l) => /^- \[ \]/.test(l)).length, closed: shut.length,
    old: open.filter((l) => { const n = L.daysUntil(L.loopDate(l)); return n !== null && -n > cfgAll.decay.loopDays; }).length,
    dueSoon: open.filter((l) => !L.loopSnoozed(l) && (L.daysUntil(L.loopDueDay(l, cfgAll.cue.dueDays)) ?? Infinity) <= cfgAll.cue.dueDays).length,
    snoozed: open.filter((l) => L.loopSnoozed(l)).length,
    waiting: open.filter((l) => L.loopWaiting(l)).length, archived: archived.length,
    closedLast30: ended("done"), droppedLast30: ended("dropped"),
    addedLast30: open.concat(shut.map((l) => l.replace(/^- \[x\] /i, ""))).filter((l) => { const n = L.daysUntil(L.loopDate(l.replace(/^- \[ \] /, ""))); return n !== null && n <= 0 && n >= -30; }).length,
  };
  const st = require("./candidates").stats(P);
  m.candidates = { ...st, autoAccept: require("./autoaccept").gate(P).why };
  let sleep = { processed: {} };
  try { sleep = JSON.parse(fs.readFileSync(P.sleepState, "utf8")); } catch {}
  const costs = Object.values(sleep.processed || {}).filter((p) => !p.short).map((p) => p.cost || 0); // a short session is only marked seen
  const total = costs.reduce((a, b) => a + b, 0);
  m.sleep = { sessionsConsolidated: costs.length, totalUsd: +total.toFixed(4), avgUsd: costs.length ? +(total / costs.length).toFixed(4) : 0 };
  { const bl = require("./sleep").backlog(P); m.sleep.gaveUp = bl.failed.length; m.sleep.waitingForCap = bl.capped.length; m.sleep.waitingForLimitUntil = bl.pausedUntil ? new Date(bl.pausedUntil).toISOString() : ""; m.sleep.pauseKind = bl.kind; }
  const acc = L.readAccessAll(P); // with the archive: totals over all time
  m.retrieval = { recallCalls: acc.filter((a) => a.tool === "recall").length, recallWithHits: acc.filter((a) => a.tool === "recall" && a.hits > 0).length, findCalls: acc.filter((a) => a.tool === "find" && !(a.rank > 0)).length, pageReads: acc.filter((a) => a.tool === "read").length, promptHints: acc.filter((a) => a.tool === "hint").length, stalePageNotes: acc.filter((a) => a.tool === "stale-page").length };
  m.cueTokensApprox = L.tokensEst(require("./cue").build(P, P.vault));
  const idx = path.join(P.wiki, "index.md");
  m.indexTokensApprox = fs.existsSync(idx) ? L.tokensEst(fs.readFileSync(idx, "utf8")) : 0;
  const sz = require("./lint").sizes(P);
  m.size = { wikiTokensApprox: sz.wiki, rawTokensApprox: sz.raw, wikiToRaw: sz.raw ? +(sz.wiki / sz.raw).toFixed(2) : null };
  const strength = L.readStrength(P);
  const lessonPages = pages.filter((f) => L.fmOf(fs.readFileSync(f, "utf8")).fm.type === "lesson").map((f) => path.basename(f, ".md"));
  const conf = lessonPages.map((n) => (strength.lessons[n] ? strength.lessons[n].hits : 0));
  const ent = lessonPages.map((n) => strength.lessons[n] || {});
  m.lessons = { total: lessonPages.length, confirmed: conf.filter((h) => h > 0).length, confirmations: conf.reduce((a, b) => a + b, 0), autoArchived: strength.archived.length,
    brokenAgain: ent.filter((e) => e.broken).length, shownWrong: ent.filter((e) => e.wrong).length, atZero: ent.filter((e) => (e.hits || e.wrong) && L.lessonScore(e) <= 0).length };
  m.readGuard = require("./readguard").stats(P);
  m.procedures = procedureUse(P, pages);
  m.deadEnds = { total: require("./deadends").read(P).length, shown: acc.filter((a) => a.tool === "dead-end" && !a.via).length, viaMcp: acc.filter((a) => a.tool === "dead-end" && a.via === "mcp").length };
  m.knownErrors = { total: require("./errors").read(P).length, shown: acc.filter((a) => a.tool === "known-error" && !a.via).length,
    viaMcp: acc.filter((a) => (a.tool === "known-error" || a.tool === "errors") && a.via === "mcp").length }; // "errors" was the name before 0.8.3
  // "What should I do next?" (hippo loop next, memory_next_loop): how often it is asked, and how many of its picks were done.
  const picks = new Set(acc.filter((a) => a.tool === "loop-next" && a.key).map((a) => String(a.key)));
  const doneKeys = new Set(shut.filter((l) => /\sdone \d{4}-\d{2}-\d{2}\b/i.test(l)).map((l) => L.waitKey(l.replace(/\s(?:done|dropped) \d{4}-\d{2}-\d{2}\b.*$/i, ""))));
  m.nextLoop = { asked: acc.filter((a) => a.tool === "loop-next").length, quick: acc.filter((a) => a.tool === "loop-next" && a.quick).length, skipped: acc.filter((a) => a.tool === "loop-skip").length, picked: picks.size, pickedDone: [...picks].filter((k) => doneKeys.has(k)).length };
  // Commit and stash notes at the session start, and what came of them: a reverted commit now in dead-ends.md, an
  // unfinished one that a loop (open or closed) now covers, a stash no longer in its repository's stash list.
  const notes = acc.filter((a) => a.tool === "cue-commit-notes").flatMap((a) => [].concat(a.items || []));
  const C = require("./commitcheck"), allLoops = [...L.openLoops(P), ...require("./loop").closedLines(P)].map((l) => new Set(L.tokenize(L.loopText(l))));
  const covered = (/** @type {string} */ s) => { const w = [...new Set(C.workWords(s))]; return w.length > 0 && allLoops.some((t) => w.filter((x) => t.has(x)).length >= Math.min(2, w.length)); };
  const rev = notes.filter((x) => x.k === "r"), unf = notes.filter((x) => x.k === "u");
  const stashNotes = acc.filter((a) => a.tool === "cue-stash");
  // A repository deleted or moved since cannot say what came of its stashes: left out rather than counted as brought back.
  const gone = stashNotes.filter((a) => a.repo && fs.existsSync(String(a.repo))).flatMap((a) => { const now = new Set(C.stashes(P, a.repo, { days: 0, all: true }).map((x) => x.key)); return [].concat(a.keys || []).map((k) => !now.has(String(k))); });
  m.commitNotes = { reverted: rev.length, keptAsDeadEnd: rev.filter((x) => require("./deadends").match(P, String(x.s || "")).length > 0).length, unfinished: unf.length, withLoop: unf.filter((x) => covered(String(x.s || ""))).length, stashes: gone.length, stashesGone: gone.filter(Boolean).length };
  const waitingLoops = L.openLoops(P).filter((l) => L.loopTriggers(l).length).length;
  m.reminders = { waiting: waitingLoops, shown: acc.filter((a) => a.tool === "reminder").length };
  const tr = L.listTranscripts(P);
  m.longSessions = longSessions(P, tr);
  m.transcripts = { count: tr.length, oldest: tr.length ? L.dayOf(Math.min(...tr.map((t) => t.mtime))) : null };
  return m;
}

// Each feature that works in the background, and how to tell from the access log that it did something.
/** @type {Array<[string, (a: any) => boolean]>} */
const FEATURES = [
  ["page hints", (a) => a.tool === "hint"], ["past-session hints", (a) => a.tool === "hint-episode"],
  ["lesson before a command", (a) => a.tool === "guard" && a.at !== "plan"], ["plan check", (a) => a.tool === "guard" && a.at === "plan"],
  ["known error fixes", (a) => a.tool === "known-error"], ["dead-end warnings", (a) => a.tool === "dead-end"],
  ["triggered reminders (@when)", (a) => a.tool === "reminder"], ["done by a commit", (a) => a.tool === "commit-loop" || a.tool === "merge-loop"],
  ["done in your own words", (a) => a.tool === "done-words"], ["notes on code a page names", (a) => a.tool === "stale-page"],
  ["re-read stop", (a) => a.tool === "read-guard"], ["search (find)", (a) => a.tool === "find"], ["past sessions (recall)", (a) => a.tool === "recall"],
  ["what to do next", (a) => a.tool === "loop-next"], ["git notes at session start", (a) => /^cue-(commits|commit-notes|stash)$/.test(a.tool)],
  ["quick review offer", (a) => a.tool === "cue-quick"], ["follow-up on waiting to-dos", (a) => a.tool === "cue-follow-up"],
];
/**
 * What each background feature did in the last `days` days: [{ name, n }], plus the days the access log covers and the
 * proposals from failing commands and Claude Code's auto memory, so the user can see what never fires and could go.
 */
function usage(P, days = 30) {
  const since = Date.now() - days * 864e5, acc = L.readAccessAll(P).filter((a) => Date.parse(a.ts) >= since);
  const first = acc.length ? Math.min(...acc.map((a) => Date.parse(a.ts))) : Date.now();
  const rows = FEATURES.map(([name, f]) => ({ name, n: acc.filter(f).length }));
  const files = (re) => { try { return fs.readdirSync(P.auto).filter((f) => re.test(f) && Date.parse(f.slice(0, 10)) >= since - 864e5).length; } catch { return 0; } };
  rows.push({ name: "known errors from commands (proposals)", n: files(/^\d{4}-\d{2}-\d{2}-freefix-/) });
  rows.push({ name: "notes from Claude Code's auto memory (proposals)", n: files(/^\d{4}-\d{2}-\d{2}-automem-/) });
  return { days, covered: Math.max(0, Math.round((Date.now() - first) / 864e5)), rows };
}

function run(argv) {
  const P = L.paths(L.vaultDir(argv));
  const m = collect(P);
  if (L.flag(argv, "--unused")) {
    const u = usage(P);
    const unused = u.rows.filter((r) => !r.n).map((r) => r.name), used = u.rows.filter((r) => r.n).sort((a, b) => b.n - a.n);
    console.log(`What each background feature did in the last ${u.days} days (the access log covers ${u.covered} of them${u.covered < 14 ? "; too early to judge, look again after two weeks of use" : ""}):`);
    for (const r of used) console.log(`- ${r.name}: ${r.n}`);
    console.log(unused.length ? `Not used once: ${unused.join(", ")}. Each can be turned off in .hippocampus.json (docs/reference.md lists the setting), or kept if it should fire rarely.` : "Every feature did something.");
    return;
  }
  if (L.flag(argv, "--json")) return console.log(JSON.stringify(m, null, 1));
  console.log(`Pages: ${m.pages.total} (${Object.entries(m.pages.byStatus).map(([k, v]) => `${v} ${k}`).join(", ") || "none"}) | archived: ${m.archived}`);
  const ol = m.openLoops;
  console.log(`Episodes: ${m.episodes} | Open loops: ${ol.open} open (${ol.old} older than ${L.config(P).decay.loopDays} days, ${ol.dueSoon} due soon or overdue, ${ol.snoozed} snoozed, ${ol.waiting} waiting on someone else), ${ol.closed} closed in all${ol.archived ? ` (${ol.archived} of them in open-loops-archive.md)` : ""}`);
  console.log(`  last 30 days: ${ol.addedLast30} added, ${ol.closedLast30} done, ${ol.droppedLast30} dropped${ol.addedLast30 > ol.closedLast30 + ol.droppedLast30 + 5 ? " (the list grows faster than it is worked through: hippo decay lists what to close, snooze or date)" : ""}`);
  console.log(`Candidates: ${m.candidates.pending} pending, ${m.candidates.accepted} accepted, ${m.candidates.rejected} rejected${m.candidates.autoAccepted ? `, ${m.candidates.autoAccepted} auto-accepted` : ""}, acceptance ${m.candidates.acceptanceRate ?? "n/a"}; auto-accept ${m.candidates.autoAccept}`);
  const kinds = Object.entries(m.candidates.byKind || {});
  if (kinds.length || m.candidates.expired) console.log(`  by kind: ${kinds.map(([k, v]) => `${k} ${Math.round(v.rate * 100)}% of ${v.accepted + v.rejected}`).join(", ") || "none yet"}${m.candidates.heldBack.length ? ` | held back (you keep few, so sleep proposes at most 1 per session, backed by your words): ${m.candidates.heldBack.join(", ")}` : ""}${m.candidates.expired ? ` | expired unreviewed: ${m.candidates.expired}` : ""}`);
  console.log(`Sleep: ${m.sleep.sessionsConsolidated} sessions consolidated, $${m.sleep.totalUsd} total ($${m.sleep.avgUsd} avg)${m.sleep.gaveUp ? ` | gave up on ${m.sleep.gaveUp} in the last 14 days after two failed tries (hippo sleep --catchup --retry)` : ""}${m.sleep.waitingForCap ? ` | ${m.sleep.waitingForCap} waiting because the daily limit was reached` : ""}${m.sleep.waitingForLimitUntil ? ` | ${PAUSE[m.sleep.pauseKind] || "waiting for the plan's usage limit to reset"} (${m.sleep.waitingForLimitUntil})` : ""}`);
  console.log(`Retrieval: recall ${m.retrieval.recallCalls} (${m.retrieval.recallWithHits} with hits), find ${m.retrieval.findCalls}, wiki pages opened ${m.retrieval.pageReads}, prompt hints ${m.retrieval.promptHints}, stale-page notes ${m.retrieval.stalePageNotes} (code a page names changed after it)`);
  console.log(`Lessons: ${m.lessons.total} (${m.lessons.confirmed} confirmed by a session, ${m.lessons.confirmations} confirmations; ${m.lessons.brokenAgain} broken again, ${m.lessons.shownWrong} shown wrong, ${m.lessons.atZero} at score 0) | auto-archived: ${m.lessons.autoArchived}`);
  console.log(`Read guard: ${m.readGuard.stopped} re-read(s) of unchanged files stopped, ${m.readGuard.readAnyway} read anyway, ~${m.readGuard.savedTokensApprox} tokens saved`);
  console.log(`Procedures: ${m.procedures.total}${m.procedures.used.length ? ` | opened in the last ${m.procedures.windowDays} days: ${m.procedures.used.slice(0, 5).map((x) => `${x.name} (${x.reads})`).join(", ")}` : ""}${m.procedures.worthASkill.length ? ` | used often enough to offer as a skill (with the user's yes): ${m.procedures.worthASkill.join(", ")}` : ""}${m.procedures.repeatedAsks ? ` | ${m.procedures.repeatedAsks} task(s) asked in 2 sessions or more with no procedure page yet` : ""}`);
  console.log(`Dead ends: ${m.deadEnds.total} listed, shown ${m.deadEnds.shown} time(s) before a command or at a prompt${m.deadEnds.viaMcp ? `, looked up ${m.deadEnds.viaMcp} time(s) by another assistant` : ""}`);
  console.log(`Known errors: ${m.knownErrors.total} listed, fix shown ${m.knownErrors.shown} time(s) after a failing command or in your message${m.knownErrors.viaMcp ? `, looked up ${m.knownErrors.viaMcp} time(s) by another assistant` : ""}`);
  const nx = m.nextLoop;
  if (nx.asked) console.log(`What to do next: asked ${nx.asked} time(s)${nx.quick ? ` (${nx.quick} for a quick one)` : ""}${nx.skipped ? `, ${nx.skipped} time(s) with a skip` : ""}, ${nx.picked} different loop(s) picked, ${nx.pickedDone} of them done since`);
  const cn = m.commitNotes;
  if (cn.reverted || cn.unfinished || cn.stashes) console.log(`Commit and stash notes at session start: ${cn.reverted} reverted commit(s) named, ${cn.keptAsDeadEnd} kept as a dead end; ${cn.unfinished} unfinished commit(s), ${cn.withLoop} with a to-do now; ${cn.stashes} old stash(es), ${cn.stashesGone} brought back or dropped since`);
  console.log(`Triggered reminders (@when): ${m.reminders.waiting} open, shown ${m.reminders.shown} time(s) when their word, command or file came up`);
  const ls = m.longSessions;
  console.log(`Long sessions: ${ls.measured ? `${ls.cut} of the last ${ls.measured} sessions are longer than the sleep input (${ls.inputChars} chars)${ls.cut ? `; on average ${ls.avgOmittedPct}% of each is left out, holding ${ls.userTurnsOmitted} of your messages and ${ls.errorLinesOmitted} error-like lines` : ""}` : "no sessions to measure yet"}`);
  console.log(`Size: wiki ~${m.size.wikiTokensApprox} tokens, raw sources ~${m.size.rawTokensApprox} tokens${m.size.wikiToRaw !== null ? ` (wiki is ${m.size.wikiToRaw}x its sources)` : ""}`);
  const u = usage(P), unused = u.rows.filter((r) => !r.n).map((r) => r.name);
  if (u.covered >= 14 && unused.length) console.log(`Not used in the last ${u.days} days: ${unused.join(", ")} (hippo metrics --unused shows each count)`);
  console.log(`Always-loaded cost: cue ~${m.cueTokensApprox} tokens | index (read on demand) ~${m.indexTokensApprox} tokens | transcripts kept: ${m.transcripts.count} ${m.transcripts.oldest ? ` (oldest ${m.transcripts.oldest})` : ""}`);
}
module.exports = { collect, procedureUse, longSessions, usage, run };
if (require.main === module) run(process.argv.slice(2));
