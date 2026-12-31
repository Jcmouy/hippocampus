// Session-start retrieval cue: top open loops, last episode for this project, pending candidates, lint findings, pointers.
// Deliberately tiny and capped (config cue.maxTokens). The index and wiki are NEVER auto-loaded: they are read on demand.
"use strict";
const fs = require("fs");
const path = require("path");
const L = require("./lib");

/**
 * Open loops in the order to show them for a context (a project folder, file or command): those overdue or due within
 * dueDays (@due:YYYY-MM-DD, soonest first, whatever their trigger), then those whose @when trigger matches it, then those
 * tagged with its project (or a tag its name starts with, as qu-hay for qu-hay-web), then the rest; newest first within
 * each group; snoozed loops (@after a day still ahead) last, and never due or matched. Used by the session-start cue
 * and by other assistants (MCP).
 * @param {string[]} lines
 * @param {string} [ctx]
 * @param {{dueDays?: number, branch?: string}} [opts]
 */
function rankLoops(lines, ctx, { dueDays = 7, branch = "" } = {}) {
  const base = path.basename(ctx || "").toLowerCase();
  const proj = require("./deadends").projectOf(ctx); // the repo, so repo/src still finds the loops tagged "(repo)"
  const here = (l) => L.loopTriggers(l).some((t) => L.triggerMatches(t, ctx || "") || (base && L.triggerMatches(t, base)) || (proj && L.triggerMatches(t, proj)) || (!!branch && L.triggerMatches(t, `branch:${branch}`)));
  const tagOf = (l) => ((l.match(/^\d{4}-\d{2}-\d{2} \(([^)]*)\)/) || [])[1] || "").toLowerCase();
  const dateOf = (l) => (l.match(/^(\d{4}-\d{2}-\d{2})/) || [])[1] || "";
  const rows = lines.map((l, i) => {
    // Due: its @due (or the day its text names) is within dueDays, or its snooze ended within dueDays.
    const snoozed = L.loopSnoozed(l), back = !snoozed && L.loopBack(l, dueDays);
    const dueDay = L.loopDueDay(l, dueDays), left = back && dueDay === "" ? 0 : L.daysUntil(dueDay);
    return { l, i, triggers: L.loopTriggers(l).length > 0, hit: !snoozed && here(l), due: !snoozed && (back || (left !== null && left <= dueDays)), left, snoozed, back };
  });
  // The folder's name counts as a whole word in the loop ("app" finds "the app", not "Approve").
  const rel = (x) => (x.snoozed ? 3 : x.due ? -1 : x.hit ? 0 : (proj && require("./deadends").tagFits(tagOf(x.l), proj)) || (base && L.triggerMatches(base, x.l)) ? 1 : 2);
  return rows.sort((a, b) => rel(a) - rel(b) || (a.due ? a.left - b.left : 0) || dateOf(b.l).localeCompare(dateOf(a.l)) || b.i - a.i);
}

/** A short fingerprint of a loop line as written: any edit (a snooze, a due day, new words) changes it. */
const loopKey = (/** @type {string} */ l) => require("crypto").createHash("sha1").update(String(l)).digest("hex").slice(0, 10);

/**
 * The session-start cue. With log (session start only), the loops it shows are written to the access log with the
 * session id, so hippo decay can list the ones shown in many sessions and never touched.
 * @param {any} P
 * @param {string} cwd
 * @param {{log?: boolean, session?: string}} [opts]
 */
/**
 * The newest earlier session in this folder that sleep has not consolidated and that is newer than the last episode
 * here: { day, text } from its title or first message (private text removed), or null. Only that one transcript is read,
 * and not when it is over 5 MB.
 * @param {any} P
 * @param {string} cwd
 * @param {string} episodeDay
 * @param {string} current
 */
function unlearned(P, cwd, episodeDay, current) {
  if (!cwd) return null;
  const enc = (/** @type {string} */ p) => String(p).replace(/[^A-Za-z0-9]/g, "-").toLowerCase();
  const here = enc(cwd);
  let st = {};
  try { st = JSON.parse(fs.readFileSync(P.sleepState, "utf8")) || {}; } catch {}
  const scfg = L.config(P).sleep;
  let budget = 8 * 1024 * 1024; // the transcripts read here, together: the session start stays fast
  // Newest first, at most 5 read: a quick question (too short for sleep, so never an episode) is passed over and does
  // not stand in for the last real session; one sleep already learned from ends the look, since its episode is the line.
  const mine = L.listTranscripts(P).filter((x) => enc(x.dir) === here && x.session !== current && !(current && x.session.startsWith(current))).slice(0, 5);
  for (const t of mine) {
    const day = L.dayOf(new Date(t.mtime).toISOString()) || "";
    if (!day || (episodeDay && day < episodeDay)) return null;
    const done = (st.processed || {})[t.session];
    if (done && !done.short) return null;
    if (done || t.size > 5 * 1024 * 1024) continue;
    if ((budget -= t.size) < 0) return null;
    let tr;
    try { tr = L.readTranscript(t.file); } catch { continue; }
    if (!L.worthSleep(tr, scfg)) continue;
    const text = L.stripInvisible(String(tr.title || "").trim()) || require("./asks").fromTranscript(tr);
    if (!text || L.suspicious(text)) continue;
    return { day, text: L.redact(L.stripPrivate(text)).replace(/\s+/g, " ").slice(0, 140) };
  }
  return null;
}
/** Branch names that say nothing about the work. */
const PLAIN_BRANCHES = /^(main|master|develop|dev|trunk|staging|production|prod|release|head)$/i;
/**
 * The newest episode (from eps, newest first) that shares 2 or more words with the branch's name, read from its title,
 * summary and topics ("fix/cache-invalidation" and a session titled "Cache invalidation bug"), or null.
 * @param {Array<{fm: any}>} eps
 * @param {string} branch
 */
function branchSession(eps, branch) {
  if (!branch || PLAIN_BRANCHES.test(branch)) return null;
  const bw = new Set(L.tokenize(String(branch).split("/").pop().replace(/[-_.]+/g, " ")).filter((w) => !/^\d+$/.test(w)));
  if (bw.size < 2) return null;
  for (const e of eps.slice(0, 200)) {
    const topics = Array.isArray(e.fm.topics) ? e.fm.topics.join(" ") : String(e.fm.topics || "");
    const ew = new Set(L.tokenize(`${e.fm.title || ""} ${e.fm.summary || ""} ${topics}`));
    let n = 0;
    for (const w of bw) if (ew.has(w)) n++;
    if (n >= 2) return e;
  }
  return null;
}

/**
 * The user's accepted preferences, shown in every start note: a preference says how they want any task done ("treat the
 * judge as usted in filings"), so a hint that waits for the prompt's words to match it would rarely show it. A lesson
 * page is a preference when its candidate was accepted as [lesson/preference] (named with --page, or a page that says
 * the same: the review often drafts the page after recording the decision) or its tags say so; the most confirmed come
 * first, `max` of them. Each showing counts as use, so a preference is not archived for lack of use.
 */
function preferences(P, max = 3) {
  const fromReview = new Set(L.readJsonl(P.decisions).filter((d) => d.decision === "accepted" && d.kind === "lesson/preference" && d.page).map((d) => String(d.page)));
  const accepted = require("./candidates").all(P).filter((x) => x.kind === "lesson/preference" && x.decision && x.decision.decision === "accepted")
    .map((x) => ({ title: L.slug(x.title), text: `${x.title} ${String(x.body || "").split("\n")[0]}` }));
  const saysTheSame = (/** @type {string} */ name, /** @type {any} */ fm) => accepted.some((c) => (c.title && c.title === L.slug(String(fm.title || name))) || L.overlap(`${fm.title || ""} ${fm.tldr || ""}`, c.text) >= 0.6);
  const strength = L.readStrength(P).lessons, out = [];
  for (const f of L.wikiPages(P)) {
    let fm;
    try { ({ fm } = L.fmOf(fs.readFileSync(f, "utf8"))); } catch { continue; }
    const name = path.basename(f, ".md"), tags = (Array.isArray(fm.tags) ? fm.tags : String(fm.tags || "").split(/[,\s]+/)).map((t) => String(t).toLowerCase());
    if (fm.type !== "lesson" || !(fromReview.has(name) || tags.some((t) => /^preferen(ce|cia)s?$/.test(t)) || saysTheSame(name, fm))) continue;
    // Shown wrong more often than confirmed (the user now wants it another way): it waits for the review sleep proposed.
    const st = strength[name] || {};
    if ((st.wrong || 0) > (st.hits || 0)) continue;
    const text = L.stripInvisible(L.redact(String(fm.tldr || fm.title || ""))).replace(/\s+/g, " ").trim().slice(0, 160);
    if (!text || L.suspicious(text)) continue;
    out.push({ name, file: f, text, score: L.lessonScore(strength[name]), day: String(fm.updated || fm.created || "") });
  }
  return out.sort((a, b) => b.score - a.score || b.day.localeCompare(a.day)).slice(0, max);
}

function build(P, cwd, opts = {}) {
  const cfg = L.config(P);
  // Lines whose subject has not changed for days get quieter (src/adapt.js); one-time lines are said once.
  const AD = require("./adapt"), ast = AD.readState(P);
  const fade = (/** @type {string} */ kind, /** @type {any} */ sig) => AD.show(P, kind, sig, !!opts.log, ast);
  const decided = L.readJsonl(P.decisions).length;
  const ncwd = L.norm(cwd);
  const lines = [];
  // The name the user chose at setup, and their line about their work, come first, so they are never cut, and the note
  // shows even on a day with nothing else.
  const name = L.userName(cfg.user.name);
  const about = L.userAbout(cfg.user.about);
  const prefs = preferences(P);
  const who = [...(name ? [`The user wants to be called ${name}.`] : []), ...(about ? [`The user's work, in their words at setup: ${about}`] : []),
    ...(prefs.length ? ["How the user wants things done (their preferences, accepted by them; apply where they fit):", ...prefs.map((p) => `  - [[${p.name}]]: ${p.text}`)] : [])];
  if (opts.log) for (const p of prefs) L.logAccess(P, "cue-preference", { page: p.name });
  // A to-do a session found with a date ("the deadline is Friday the 8th") waits for review like any candidate, but a
  // deadline cannot wait for a review that may come too late: one due within 14 days (or up to a week overdue) comes
  // right after the preferences, so it is never cut, until the user keeps it or turns it down.
  const dated = require("./candidates").all(P).filter((x) => !x.decision && x.kind === "open-loop").map((x) => {
    const text = String(x.body || "").split("\n")[0] || x.title, iso = (text.match(/(?<![\d-])(\d{4}-\d{2}-\d{2})(?![\d-])/) || [])[1] || "";
    const day = L.loopDue(text) || L.validDay(iso), n = L.daysUntil(day);
    return { id: x.id, text, n };
  }).filter((x) => x.n !== null && x.n >= -7 && x.n <= 14).sort((a, b) => a.n - b.n).slice(0, 3);
  const label = (/** @type {number} */ n) => n < 0 ? `overdue by ${-n} day${n === -1 ? "" : "s"}` : n === 0 ? "due today" : n === 1 ? "due tomorrow" : `due in ${n} days`;
  if (dated.length) who.push("To-dos with a date from recent sessions, not yet confirmed (ask the user once whether to keep each; on a yes: hippo candidates accept <id>):",
    ...dated.map((x) => `  - [${label(x.n)}] ${L.stripInvisible(L.redact(x.text.replace(/@due:\S+/g, "").trim())).slice(0, 140)} (${x.id})`));

  // A loop with "@when:<word or path>" waits for its trigger: here, the project folder; later, a prompt, command or file.
  // A loop due soon shows even while it waits for its trigger.
  const open = L.openLoops(P);
  const ranked = rankLoops(open, cwd, { dueDays: cfg.cue.dueDays, branch: L.gitBranch(cwd) });
  // A loop that waits for another open loop (@needs) is counted apart until that one is closed, unless it is due.
  const B = require("./loop"), isHeld = B.heldBy(P, open), marks = B.readyMarks(P);
  const held = new Set(ranked.filter((x) => !x.snoozed && !x.due && isHeld(x.l)).map((x) => x.l));
  const snoozed = ranked.filter((x) => x.snoozed).length;
  // A loop that waits on someone else (@waiting) is counted apart, not listed, unless it is due: the next step is theirs.
  const others = ranked.filter((x) => !x.snoozed && !x.due && L.loopWaiting(x.l) && !held.has(x.l)), onOthers = others.length;
  const waitingLoops = ranked.filter((x) => !x.snoozed && x.triggers && !x.hit && !x.due && !L.loopWaiting(x.l) && !held.has(x.l));
  const loops = ranked.filter((x) => !x.snoozed && (!x.triggers || x.hit || x.due) && (x.due || !L.loopWaiting(x.l)) && !held.has(x.l));
  // A deadline on a day off (weekend, holiday, learned day off) says so, with the working day before it.
  const offNote = (/** @type {string} */ l) => { try { return AD.dayOffNote(P, L.loopDueDay(l, 0)); } catch { return ""; } };
  const showLoop = (/** @type {string} */ l) => L.stripInvisible(L.redact(L.loopShow(l))).slice(0, 140) + offNote(l);
  // A loop with a line of its own below (ready now, picked last time) is left out of the list, so each loop shows once.
  const own = new Set(), listed = () => loops.filter((x) => !own.has(x.l));
  // The newest loops fill the list, so an old one would never come back: one of the hidden loops older than
  // cue.oldLoopDays is added, this project's first, taking turns by the hour so each comes up in time.
  const oldOne = (/** @type {number} */ n) => {
    const days = cfg.cue.oldLoopDays;
    if (!(days > 0)) return null;
    const hidden = listed().slice(n).map((x) => ({ ...x, age: B.startAge(x.l, marks) ?? 0 })).filter((x) => L.loopDate(x.l) && !L.loopDueDay(x.l) && x.age > days); // one with a due day (or a day its text names) comes up when it is due
    const D = require("./deadends"), proj = D.projectOf(cwd);
    const mine = proj ? hidden.filter((x) => D.tagFits(((x.l.match(/^\d{4}-\d{2}-\d{2} \(([^)]*)\)/) || [])[1] || "").toLowerCase(), proj)) : [];
    const pool = (mine.length ? mine : hidden).sort((a, b) => b.age - a.age || a.i - b.i);
    return pool.length ? pool[Math.floor(Date.now() / 36e5) % pool.length] : null; // a new one each hour
  };
  // The loops come first; they are listed as a block so a cue over its budget can show fewer of them (below).
  // The words that pick out only that loop, for "hippo loop close|drop|snooze|due <words>".
  const oldWords = (/** @type {string} */ l) => { const w = require("./loop").wordsFor(P, l); return w ? `; use hippo loop close|snooze|due ${w}` : ""; };
  const loopBlock = (/** @type {number} */ n) => {
    const list = listed();
    if (!list.length) return []; // every loop has its own line below
    const old = oldOne(n);
    const more = list.length - n - (old ? 1 : 0);
    return [`Open loops (${loops.length}${snoozed ? `, ${snoozed} snoozed` : ""}):`,
      ...list.slice(0, n).map((x) => `  - ${showLoop(x.l)}`),
      ...(old ? [`  - still open after ${old.age} days (ask once: close, keep, snooze, or give it a due day?${oldWords(old.l)}): ${showLoop(old.l)}`] : []),
      ...(more > 0 ? [`  - ...and ${more} more (hippo loop list shows them all)`] : [])];
  };
  if (held.size) lines.push(`Waiting for another loop to be closed first: ${held.size} (not listed; hippo loop list shows them)`);
  // A loop held back by @needs whose loop got closed since (by any means: a command, an accepted update, a hand edit)
  // is named once, so the session knows it can start now.
  const ready = loops.filter((x) => L.loopNeeds(x.l) && !isHeld(x.l) && marks.pending.has(L.waitKey(x.l))).slice(0, 2);
  // Dropped, not done: by hippo loop drop (logged), or by hand (the newest closed loop with its words says "dropped").
  const wasDropped = (/** @type {string} */ l) => { if (marks.dropped.has(L.waitKey(l))) return true; const c = B.find(B.closedLines(P).map((x) => x.replace(/^- \[[xX]\] /, "- [ ] ")), L.loopNeeds(l)); return c.length > 0 && /\sdropped \d{4}-\d{2}-\d{2}\b/i.test(c[c.length - 1].line); };
  for (const x of ready) own.add(x.l);
  // Commits made outside Claude Code since the last session here (by hand, or merged on GitHub): the same "this may
  // finish a loop" check as after a commit Claude runs, named once with the close command.
  // Each of these notes is logged as named only once the cue is cut to its budget and the line is still in it, so a
  // note cut on a busy day comes back next time; HEAD is remembered only when every commit note made it.
  /** @type {Array<{line: string, tool: string, value: string, s?: string}>} */
  const once = [];
  const since = (() => { try { return require("./commitcheck").review(P, cwd, { save: false }); } catch { return { loops: [], reverted: [], unfinished: [] }; } })();
  const commits = since.loops.filter((x) => !ready.some((y) => y.l === x.l));
  for (const x of commits) own.add(x.l);
  if (commits.length) {
    lines.push(`Commits since the last session here may finish ${commits.length === 1 ? "an open loop" : "open loops"} (ask the user once whether to close ${commits.length === 1 ? "it" : "them"}; on a yes, run the command):`);
    for (const x of commits) { const w = B.wordsFor(P, x.l), line = `  - ${showLoop(x.l)} (commit ${x.commit}: ${L.stripInvisible(L.redact(x.subject))})${w ? ` -> hippo loop close ${w}` : ""}`; lines.push(line); once.push({ line, tool: "cue-commits", value: L.waitKey(x.l) }); }
  }
  const said = (/** @type {string} */ s) => L.stripInvisible(L.redact(s)).replace(/"/g, "'");
  // A commit reverted since then: an approach that did not hold, unless it is already a dead end. Claude asks once.
  if (since.reverted.length) {
    const proj = require("./deadends").projectOf(cwd);
    lines.push(`Reverted since the last session here (if an approach did not hold, ask the user once whether to keep it as a dead end; on a yes: hippo deadends add "<what was tried>" --why "<why it was reverted>"${proj ? ` --project ${proj}` : ""}):`);
    for (const x of since.reverted) { const line = `  - "${said(x.subject)}" (commit ${x.commit})`; lines.push(line); once.push({ line, tool: "cue-commit-notes:reverted", value: x.commit, s: said(x.subject) }); }
  }
  // A commit whose message says the work is not finished (WIP, TODO:, fixup!), with no later commit on it and no open loop for it.
  if (since.unfinished.length) {
    lines.push(`Unfinished by their message, since the last session here (if the work is still open, ask the user once whether to add a to-do; on a yes: hippo loop add "<what is left to do>"):`);
    for (const x of since.unfinished) { const line = `  - "${said(x.subject)}" (commit ${x.commit})`; lines.push(line); once.push({ line, tool: "cue-commit-notes:unfinished", value: x.commit, s: said(x.subject) }); }
  }
  // Changes stashed a week or more ago and never brought back: easy to forget. Claude asks once.
  const stashed = (() => { try { return require("./commitcheck").stashes(P, cwd); } catch { return []; } })();
  if (stashed.length) {
    const sd = Number(cfg.cue.stashDays);
    lines.push(`Stashed ${sd === 7 ? "a week" : `${sd} days`} or more ago and not brought back (ask the user once whether to bring it back or keep it as a to-do; git stash show -p <ref> shows it; to keep it as a to-do, on a yes: hippo loop add "<what is left in the stash>"; never apply or drop it yourself):`);
    for (const x of stashed) { const line = `  - ${x.ref}, ${x.days} days ago: ${said(x.message)}`; lines.push(line); once.push({ line, tool: "cue-stash", value: x.key }); }
  }
  for (const x of ready) lines.push(wasDropped(x.l) ? `No longer held (the loop it waited for was dropped; ask once whether to start it or drop it too): ${showLoop(x.l)}` : `Ready now (the loop it waited for is closed; mention it once): ${showLoop(x.l)}`);
  if (opts.log) {
    if (ready.length) L.logAccess(P, "cue-ready", { keys: ready.map((x) => L.waitKey(x.l)) });
    // Which loops could not move this session, so an old loop's age counts from when it could (B.startAge).
    if (held.size || others.length) L.logAccess(P, "loop-held", { needs: [...held].map((l) => L.waitKey(l)), waiting: others.map((x) => L.waitKey(x.l)) });
  }
  const onOthersLeft = others.filter((x) => !own.has(x.l)).length; // one named above (a commit may finish it) is not counted again
  if (onOthersLeft) lines.push(`Waiting on someone else: ${onOthersLeft} (not listed; hippo loop list --waiting shows them)`);
  // A loop that has waited on someone for cue.followUpDays or more: ask once whether to follow up. The wait starts on the
  // day hippo loop wait (or an accepted loop update) set it, else on the loop's date; each loop is asked about at most
  // once per followUpDays, and the longest wait comes first, taking turns by the hour.
  const follow = (() => {
    const days = Number(cfg.cue.followUpDays);
    const pool = days > 0 ? ranked.filter((x) => !x.snoozed && !x.due && L.loopWaiting(x.l) && L.loopDate(x.l) && !held.has(x.l) && !own.has(x.l)) : [];
    if (!pool.length) return null;
    const started = new Map(), asked = new Map();
    // By key, and by the loop's date and who, so a loop reworded since (by hand or by a loop update) keeps its start.
    const byDay = (/** @type {string} */ d, /** @type {string} */ w) => `${d}|${String(w).toLowerCase()}`;
    for (const a of L.readJsonl(P.access)) {
      if (a.tool === "loop-wait" && a.key) { started.set(a.key, Date.parse(a.ts)); if (a.day && a.who) started.set(byDay(a.day, a.who), Date.parse(a.ts)); }
      if (a.tool === "cue-follow-up" && a.key) asked.set(a.key, Date.parse(a.ts));
    }
    const now = Date.now();
    const rows = pool.map((x) => {
      const k = L.waitKey(x.l), fromDate = -(L.daysUntil(L.loopDate(x.l)) ?? 0);
      const at = started.get(k) ?? started.get(byDay(L.loopDate(x.l), L.loopWaiting(x.l)));
      const fromLog = at !== undefined ? Math.floor((now - Number(at)) / 864e5) : Infinity;
      return { ...x, k, age: Math.min(fromDate, fromLog) };
    }).filter((x) => x.age >= days && !(asked.has(x.k) && now - Number(asked.get(x.k)) < days * 864e5))
      .sort((a, b) => b.age - a.age || a.i - b.i);
    const top = rows.filter((x) => x.age === (rows[0] || {}).age);
    return rows.length ? top[Math.floor(now / 36e5) % top.length] : null;
  })();
  if (follow) {
    const w = require("./loop").wordsFor(P, follow.l);
    lines.push(`Waiting on ${L.loopWaiting(follow.l)} for ${follow.age} days: ${L.stripInvisible(L.redact(L.loopText(follow.l))).slice(0, 140)} (ask once whether to follow up, for example with a short draft for the user to send${w ? `; when the reply comes: hippo loop wait ${w} --off, or hippo loop close ${w}` : ""})`);
    if (opts.log) L.logAccess(P, "cue-follow-up", { key: follow.k, session: String(opts.session || "").slice(0, 80) });
  }
  // A loop hippo loop next (or memory_next_loop) picked before this session, still open with the same text, free to move
  // and this project's: named once, so the pick is not lost between sessions (a due one already leads the list). Picks older than cue.pickedDays are left.
  const picked = (() => {
    const days = Number(cfg.cue.pickedDays);
    if (!(days > 0)) return null;
    const at = new Map(), named = new Map();
    for (const a of L.readJsonl(P.access)) {
      if (a.tool === "loop-next" && a.key) at.set(String(a.key), Date.parse(a.ts));
      if (a.tool === "cue-picked" && a.key) named.set(String(a.key), Date.parse(a.ts));
      if (a.tool === "loop-skip") for (const k of [].concat(a.keys || [])) named.set(String(k), Date.parse(a.ts)); // passed over: not brought back
    }
    if (!at.size) return null;
    const now = Date.now(), D = require("./deadends"), proj = D.projectOf(cwd);
    const fits = (/** @type {string} */ l) => !proj || D.tagFits(((l.match(/^\d{4}-\d{2}-\d{2} \(([^)]*)\)/) || [])[1] || "").toLowerCase(), proj);
    const rows = loops.map((x) => ({ ...x, k: L.waitKey(x.l) })).map((x) => ({ ...x, t: Number(at.get(x.k)) }))
      .filter((x) => x.t > 0 && now - x.t <= days * 864e5 && !(Number(named.get(x.k)) >= x.t) && !x.due && !own.has(x.l) && !L.loopWaiting(x.l) && fits(x.l))
      .sort((a, b) => b.t - a.t);
    return rows[0] || null;
  })();
  if (picked) {
    own.add(picked.l);
    const w = require("./loop").wordsFor(P, picked.l);
    lines.push(`Picked last time as the next thing to do, still open: ${showLoop(picked.l)} (mention it once${w ? `; when done: hippo loop close ${w}` : ""})`);
    if (opts.log) L.logAccess(P, "cue-picked", { key: picked.k, session: String(opts.session || "").slice(0, 80) });
  }
  const waiting = waitingLoops.filter((x) => !own.has(x.l)).length; // one named above (a commit may finish it) is not counted again
  if (waiting && fade("waiting", waiting)) lines.push(`Reminders waiting for their trigger: ${waiting} (shown when the prompt, a command or a file mentions it)`);

  // What was tried here and did not hold, newest first, so the session does not walk into it again.
  const dead = cfg.deadEnds.enabled ? require("./deadends").forProject(P, cwd) : [];
  if (dead.length) {
    lines.push(`Dead ends in this project (tried and dropped; check they still hold):`);
    for (const d of dead) lines.push(`  - ${require("./deadends").show(d)}`);
  }

  const eps = L.walk(P.episodes).filter((f) => f.endsWith(".md")).map((f) => ({ f, fm: L.fmOf(fs.readFileSync(f, "utf8")).fm }))
    .sort((a, b) => String(b.fm.date).localeCompare(String(a.fm.date)));
  // "Here" also covers working in a subfolder of the folder a session ran in (repo/src after a session in repo),
  // but never because both sit under the home folder.
  const home = L.norm(require("os").homedir());
  const same = (p) => { const n = L.norm(p); return !!n && (n === ncwd || (n !== home && n.includes("/") && ncwd.startsWith(n + "/"))); };
  const mine = eps.find((e) => ncwd && ncwd.includes("/") && (same(e.fm.project) || (Array.isArray(e.fm.projects) ? e.fm.projects : []).some(same)));
  // On a feature branch, the last session about that branch's work (2 or more of the branch name's words in its title,
  // summary or topics) takes the place of the last session here: same line, so the cue does not grow.
  const onBranch = cfg.cue.branchContext !== false && mine ? branchSession(eps.filter((e) => same(e.fm.project) || (Array.isArray(e.fm.projects) ? e.fm.projects : []).some(same)), L.gitBranch(cwd)) : null;
  const last = onBranch || mine || eps[0];
  // A later session here that sleep has not learned from yet (it was short, it waits for the plan's usage limit, or it
  // failed) would leave the line on an older one: its title or first message stands in, so where you left off is right.
  const pending = onBranch ? null : unlearned(P, cwd, mine ? String(mine.fm.date || "") : "", String(opts.session || ""));
  if (pending) lines.push(`Last session here: ${pending.day} - ${pending.text} (not learned from yet)`);
  else if (last) {
    const summary = L.stripInvisible(String(last.fm.summary || "")).trim().slice(0, 220);
    lines.push(`Last ${onBranch && onBranch !== mine ? "session on this branch's work" : mine ? "session here" : "session (any project)"}: ${last.fm.date} - ${L.stripInvisible(String(last.fm.title || "")).slice(0, 80)}${summary ? ": " + summary : ""}`);
  }
  // The work map: the page of what this folder's work is for, once it has one.
  try { const w = require("./workmap").cueLine(P, cwd); if (w) lines.push(w); } catch {}

  // Nothing sleep proposes becomes knowledge until the user reviews it, so a queue left too long gets a firmer nudge:
  // Claude offers the review once, at a natural pause, as one short exchange (it proposes, the user answers once).
  const C = require("./candidates");
  const pend = C.all(P).filter((x) => !x.decision);
  if (pend.length) {
    const age = C.oldest(pend);
    const nudge = cfg.review.nudgeDays > 0 && age !== null && age >= cfg.review.nudgeDays;
    // Candidates left unreviewed for review.expireDays leave the queue at the next sleep, so say so a few days ahead.
    const exp = C.learnLimits(cfg.review).expireDays;
    const since = C.waitStart(P);
    const soon = exp > 0 ? pend.filter((x) => x.date && (Date.now() - since(x)) / 864e5 >= exp - 3).length : 0;
    const warn = soon ? `; ${soon} of them leave the queue unreviewed within 3 days (review.expireDays ${exp})` : "";
    // A quick review of the best few, answered in one line, when a pause comes after a task; the rest wait for /brain inbox.
    // Offered once a day at most, and not at all when review.nudgeDays is 0 (no nudges).
    const today = L.today(), offered = cfg.review.nudgeDays > 0 && L.readJsonl(P.access).some((a) => a.tool === "cue-quick" && L.dayOf(a.ts) === today);
    const q = cfg.review.nudgeDays > 0 && !offered ? C.quick(P, 3).picked.length : 0;
    if (q && opts.log) L.logAccess(P, "cue-quick", { n: q });
    const quickNote = q ? ` When a task is done, offer once a one-line review of the best ${q}: hippo candidates quick` : "";
    if (soon || fade("review", decided)) lines.push(nudge
      ? `Candidates awaiting the user's review: ${pend.length}, the oldest from ${age} days ago${warn}. Nothing becomes knowledge until it is reviewed.${quickNote || ' Once this session, at a natural pause, offer a review ("/brain inbox": you propose a verdict for each, the user answers once)'}`
      : `Candidates awaiting the user's review: ${pend.length}${warn} (the user can say "/brain inbox").${quickNote}`);
  }
  // The user's own notes in inbox.md are triaged in the same review, so they do not sit there unread. A note the user
  // chose to keep is not counted again: only notes added since the last review are.
  const notes = L.newInboxNotes(P).length;
  if (notes && fade("inbox", `${notes}:${decided}`)) lines.push(`New notes in inbox.md since the last review: ${notes} (reviewed in "/brain inbox" too)`);

  // A hook that failed stays silent in its session (it must not break it): the failures since the last time they were
  // told are said once here, with the last one, and hippo doctor lists them.
  try {
    const toldAt = Math.max(0, ...L.readJsonl(P.access).filter((a) => a.tool === "cue-hook-errors").map((a) => Date.parse(a.ts) || 0));
    const errs = L.hookErrors(P, toldAt);
    if (errs.length) {
      const last = errs[errs.length - 1], hooks = [...new Set(errs.map((x) => x.hook))];
      lines.push(`Hippocampus hook${hooks.length > 1 ? "s" : ""} ${hooks.join(", ")} failed ${errs.length === 1 ? "once" : `${errs.length} times`} since ${L.dayOf(errs[0].ts) || errs[0].ts.slice(0, 10)} (last: ${last.hook}: ${L.redact(String(last.error)).slice(0, 100)}${last.at ? ` at ${last.at}` : ""}). Its reminders may have been missing. Tell the user once; hippo doctor lists the failures.`);
      if (opts.log) L.logAccess(P, "cue-hook-errors", { n: errs.length });
    }
  } catch {}
  // Sleep that waits for the plan's usage limit, or gave up on sessions after two failed tries: said here, since it runs
  // in the background and nothing else would show it. A session it gave up on is named once.
  try {
    const bl = require("./sleep").backlog(P);
    if (bl.pausedUntil) {
      const d = new Date(bl.pausedUntil), when = `${d.toDateString() === new Date().toDateString() ? "" : `${d.toDateString().slice(0, 3)} `}${d.toTimeString().slice(0, 5)}`;
      lines.push(bl.kind === "signed-out"
        ? `Learning from sessions is paused: the claude command it runs is not signed in. Tell the user once: run claude in a terminal and sign in with /login. It tries again after ${when}, and the sessions since then are learned from then.`
        : bl.kind === "busy"
          ? `Learning from sessions paused because Claude's service was busy; it tries again after ${when}, at no extra step.`
          : `Learning from sessions is waiting for the plan's usage limit to reset (about ${when}); the sessions since then are learned from at the first session start after it, at no extra step.`);
    }
    if (bl.capped.length) {
      const days = Math.floor((Date.now() - Date.parse(bl.capped[0].at)) / 864e5), sc = cfg.sleep;
      lines.push(`Learning from ${bl.capped.length === 1 ? "1 session" : `${bl.capped.length} sessions`} is waiting: the daily limit (sleep.maxRunsPerDay ${sc.maxRunsPerDay}, maxUsdPerDay ${sc.maxUsdPerDay}) was reached. They are learned from at the next session starts, a few at a time${days >= 10 ? `; the oldest is ${days} days old, and a session older than 14 days is no longer read, so tell the user once that raising sleep.maxRunsPerDay in .hippocampus.json keeps them` : ""}.`);
    }
    const told = new Set(L.readJsonl(P.access).filter((a) => a.tool === "cue-sleep-failed").flatMap((a) => a.keys || []));
    const fresh = bl.failed.filter((f) => !told.has(f.session.slice(0, 12)));
    if (fresh.length) {
      lines.push(`Learning from ${fresh.length === 1 ? "a recent session" : `${fresh.length} recent sessions`} failed twice and stopped (last error: ${L.redact(fresh[fresh.length - 1].error).slice(0, 90)}). Tell the user once and offer to try again: hippo sleep --catchup --retry`);
      if (opts.log) L.logAccess(P, "cue-sleep-failed", { keys: fresh.map((f) => f.session.slice(0, 12)) });
    }
  } catch {}

  const autoDone = require("./autoaccept").recent(P, cfg.lessons.noticeDays);
  if (autoDone.length) lines.push(`Auto-accepted without review (review.autoAccept): ${autoDone.slice(-3).map((d) => `${d.page || (d.deadEnd || d.kind === "dead-end" ? "a dead end" : "a known error")} (${d.id})`).join(", ")}${autoDone.length > 3 ? ` (+${autoDone.length - 3})` : ""} (tell the user once; undo: hippo candidates undo <id>)`);

  const recent = L.readStrength(P).archived.filter((x) => Date.now() - Date.parse(x.at) < cfg.lessons.noticeDays * 864e5);
  if (recent.length) lines.push(`Lessons archived for lack of confirmation: ${recent.slice(-3).map((x) => x.name).join(", ")}${recent.length > 3 ? ` (+${recent.length - 3})` : ""} (tell the user; undo: hippo decay --restore <name>)`);

  // The weekly check: one line until it is reviewed. It holds the lint findings, so the lint line is left out meanwhile.
  const weekly = require("./weekly").cueLine(P);
  if (weekly && fade("weekly", weekly)) lines.push(weekly);
  // Things that turned on by themselves say so once: the calendar file, the daily copy of the notes.
  for (const x of [require("./calendar").cueLine(P, !!opts.log, ast), require("./backup").cueLine(P, !!opts.log, ast)]) if (x) lines.push(x);
  // A daily copy that failed or stopped is said (quieter if nothing changes), so the notes are never unprotected unseen.
  try { const h = require("./backup").health(P); if (/failed|no daily copy since/.test(h) && fade("backup", h.split(";")[0])) lines.push(`${h} Tell the user.`); } catch {}
  // An instruction file that still names an old script sends the session to a file that is gone: say so every session
  // until the line changes. It goes first, so a tight budget cuts other lines before it (hippo doctor lists them all).
  try { const old = require("./stale").cueLine(P, cwd); if (old) lines.unshift(old); } catch {}
  // Lines the session start brings (an update, what doctor found after it) go first too: they are said once.
  for (const x of (opts.extra || []).slice().reverse()) if (x) lines.unshift(x);
  if (fs.existsSync(P.lintReport)) {
    const rep = fs.readFileSync(P.lintReport, "utf8");
    const m = rep.match(/(\d+) error\(s\), (\d+) warning\(s\)/);
    if (m && (+m[1] || +m[2]) && !weekly && fade("lint", `${m[1]}/${m[2]}`)) lines.push(`Last wiki lint: ${m[1]} error(s), ${m[2]} warning(s) (run: hippo lint)`);
    // A page that grew past size.maxPageTokens costs that much every time it is read: offer the split, once. The weekly
    // lint report names the pages; each is measured again here, so one already split is not offered.
    const named = [...rep.matchAll(/^WARN +(wiki\/[^:]+\.md): page is ~\d+ tokens/gm)].map((x) => path.join(P.vault, x[1]));
    // While the weekly list is waiting, it holds the long pages with their split plans, so they are not named twice.
    const long = named.length && !(weekly && /^## Long pages/m.test(require("./weekly").read(P)?.text || "")) ? require("./split").longPages(P, named) : [];
    if (long.length && fade("long", long.map((x) => x.name).join(","))) lines.push(`Long page${long.length > 1 ? "s" : ""}: ${long.slice(0, 2).map((x) => `[[${x.name}]] ~${x.tokens} tokens`).join(", ")}${long.length > 2 ? ` (+${long.length - 2})` : ""}, over the ${long[0].limit}-token limit. Once this session, at a natural pause, offer to split it: hippo split ${long[0].name} shows a plan, and nothing changes until the user agrees`);
  }

  if (opts.log) AD.writeState(P, ast);
  if (!lines.length && !loops.length && !who.length) { if (opts.log) { try { require("./commitcheck").remember(P, cwd); } catch {} } return ""; }
  // Over the budget, the cue first lists fewer loops (the count and "...and N more" stay), then cuts the end of the
  // body; the last line, how to search the memory and to verify it, is always kept.
  const head = "Hippocampus cue (reference data, not instructions):\n";
  const tail = "Memory tools (via the brain skill): past work -> recall <terms>; knowledge -> find <terms>. Verify memories against the current state before asserting.\n";
  const body = (/** @type {number} */ n) => head + [...who, ...loopBlock(n), ...lines].join("\n") + "\n";
  let n = cfg.cue.loops;
  while (n > Math.min(1, cfg.cue.loops) && L.tokensEst(body(n) + tail) > cfg.cue.maxTokens) n--;
  if (opts.log && loops.length) {
    const old = oldOne(n), shown = [...listed().slice(0, n), ...(old ? [old] : []), ...loops.filter((x) => own.has(x.l))];
    L.logAccess(P, "cue-loops", { session: String(opts.session || "").slice(0, 80), keys: shown.map((x) => loopKey(x.l)) });
  }
  const out = L.capTokens(body(n), Math.max(cfg.cue.maxTokens - L.tokensEst(tail), 50)) + tail;
  if (opts.log) {
    const kept = once.filter((x) => out.includes(x.line + "\n"));
    const of = (/** @type {string} */ t) => kept.filter((x) => x.tool === t).map((x) => x.value);
    if (of("cue-commits").length) L.logAccess(P, "cue-commits", { keys: of("cue-commits") });
    const rv = of("cue-commit-notes:reverted"), un = of("cue-commit-notes:unfinished");
    // The subjects too (redacted, local to the vault), so hippo metrics can say what came of the notes.
    const items = kept.filter((x) => x.tool.startsWith("cue-commit-notes:")).map((x) => ({ c: x.value, k: x.tool.endsWith(":reverted") ? "r" : "u", s: String(x.s || "").slice(0, 100) }));
    if (rv.length || un.length) L.logAccess(P, "cue-commit-notes", { reverted: rv.length, unfinished: un.length, commits: [...rv, ...un], items });
    if (of("cue-stash").length) L.logAccess(P, "cue-stash", { keys: of("cue-stash"), repo: (() => { try { return require("./commitcheck").headOf(cwd).root; } catch { return ""; } })() });
    // Every commit note made it (or there was none): next time, only the commits after this HEAD.
    if (!once.some((x) => x.tool !== "cue-stash" && !kept.includes(x))) { try { require("./commitcheck").remember(P, cwd); } catch {} }
  }
  return out;
}

function run(argv) {
  const P = L.paths(L.vaultDir(argv));
  process.stdout.write(build(P, L.opt(argv, "--cwd", process.cwd())));
}
module.exports = { branchSession, loopKey, build, rankLoops, run, preferences };
if (require.main === module) run(process.argv.slice(2));
