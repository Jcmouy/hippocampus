// Weekly check: runs the read-only reports once a week in the background and writes one prepared list,
// .weekly-report.md in the vault, so the weekly review reads one file instead of running about eight commands.
// Nothing here changes the wiki, the open loops or any repository: each section is what one read-only command printed
// (the review queue sorted, decay, long pages with a split plan, lint, contradictions, closed loops to archive, the
// free search test). Lint also refreshes .lint-report.txt, which the session-start cue reads.
// Usage: hippo weekly          -> show the last report and how old it is
//        hippo weekly --run    -> build it now (the session start does this when it is older than weekly.days)
//        hippo weekly done     -> mark it reviewed, so the session start stops naming it
"use strict";
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const L = require("./lib");

const BIN = path.join(__dirname, "..", "bin", "hippo.js");
const MAX_LINES = 60;
const IGNORE = [".weekly-report.md", ".weekly.lock", ".weekly-history.json", ".weekly-seen.json", ".weekly-offers.json", ".batch-undo.json", ".asks.jsonl", ".version-seen", ".doctor-report.txt", ".hook-errors.jsonl", ".adapt-state.json", ".work-map.json", "calendar.ics"];
// Search-test lines the user already went through in a reviewed check: shown again, but not counted, until they change.
const seenFile = (P) => path.join(P.vault, ".weekly-seen.json");
const seenKey = (line) => line.replace(/^(Missed|Suggested)(?: \(seen before\))?: /, "$1: ").replace(/\. (?:Add|Make|To keep) .*$/, "");
function markSeen(P, text) {
  let seen = [];
  try { seen = JSON.parse(fs.readFileSync(seenFile(P), "utf8")) || []; } catch {}
  const set = new Set(seen);
  return text.split(/\r?\n/).map((l) => (/^(Missed|Suggested): /.test(l) && set.has(seenKey(l)) ? l.replace(/^(Missed|Suggested): /, "$1 (seen before): ") : l)).join("\n");
}
const historyFile = (P) => path.join(P.vault, ".weekly-history.json");

/** The numbers each check keeps, to compare with the last one: search score, open to-dos, waiting proposals, spend. */
function snapshot(P, items, bench) {
  const m = String(bench || "").match(/right page first (\d+)\/(\d+)/);
  let spent = 0;
  try {
    const s = JSON.parse(fs.readFileSync(P.sleepState, "utf8"));
    for (const [d, v] of Object.entries(s.days || {})) if ((Date.now() - L.dayTime(d)) / 864e5 < 7) spent += Number(v.usd) || 0;
  } catch {}
  return { day: L.today(), items, search: m ? `${m[1]}/${m[2]}` : "", open: L.openLoops(P).length,
    pending: require("./candidates").all(P).filter((x) => !x.decision).length, spent: +spent.toFixed(2) };
}
/** One line comparing with the last check, or "" when there is none. */
function trend(prev, now) {
  if (!prev) return "";
  const part = (label, a, b, unit = "") => `${label} ${a}${unit}${a !== b && b !== undefined && b !== "" ? ` (was ${b}${unit})` : ""}`;
  return `Since the last check (${prev.day}): ${[part("things found", now.items, prev.items), now.search && part("right page first in the search test", now.search, prev.search), part("open to-dos", now.open, prev.open), part("proposals waiting", now.pending, prev.pending), `spent USD ${now.spent.toFixed(2)} on sleep in the last 7 days`].filter(Boolean).join(", ")}.`;
}

/** The sections, in the order the review goes through them. count: how many things in it are for the user. */
const SECTIONS = [
  // The routine to-do fixes come first and count as one thing: the user answers them all with one yes.
  { title: "Batch of routine fixes", cmd: ["batch"], count: (t) => (/^\d+ routine to-do fix/m.test(t) ? 1 : 0), batch: true },
  { title: "Learning queue", cmd: ["candidates", "tidy"], count: (t) => +((t.match(/^(\d+) pending/m) || [])[1] || 0) },
  { title: "Pages, to-dos, stashes and branches", cmd: ["decay", "--skip-batch"], count: (t) => (t.match(/^- /gm) || []).length },
  { title: "Long pages", cmd: ["split"], count: (t) => (t.match(/^- /gm) || []).length, plans: true },
  { title: "Lint", cmd: ["lint", "--report"], count: (t) => (t.match(/^(ERROR|WARN) /gm) || []).length },
  { title: "Contradictions", cmd: ["conflicts"], count: (t) => +((t.match(/^(\d+) possible contradiction/m) || [])[1] || 0) },
  { title: "Closed to-dos to archive", cmd: ["loop", "archive"], count: (t) => (/would move to open-loops-archive\.md/.test(t) ? (t.match(/^- /gm) || []).length : 0) },
  { title: "Learned words to keep", cmd: ["words", "--proven"], count: (t) => (t.match(/^- /gm) || []).length },
  { title: "Search test", cmd: ["bench"], count: (t) => (t.match(/^(Missed|Suggested): /gm) || []).length, keep: (t) => t.split(/\r?\n/).filter((l) => /^(Search|Missed|Suggested)(?: \(seen before\))?: /.test(l)) },
];

/** What decides a to-do or a fix is urgent: a due day passed, a fix that stopped working, commits only on this computer. */
const URGENT = /past their due day|fix did not work|on this computer only/i;
/**
 * The few things to go through first (weekly.maxDecisions, default 5), so a long week does not ask for everything at
 * once: the batch (one yes for all of it), then every urgent item, then the others in the order of the sections, up to
 * the limit. The rest stays in the report and can wait. Returns { text, now, later }.
 */
function startHere(P, texts, extra = []) {
  const max = Math.max(1, Math.min(20, Number(L.config(P).weekly.maxDecisions) || 5));
  const urgent = [], rest = [];
  let batch = "";
  for (const { s, text, n } of texts) {
    if (!n) continue;
    if (s.batch) { batch = `- The batch: ${(text.match(/^(\d+) routine/m) || [])[1] || "some"} routine to-do fix(es), one yes for all of them (hippo batch shows them with the command to apply)`; continue; }
    if (s.cmd[0] === "decay") {
      let head = "";
      const ls = text.split(/\r?\n/);
      ls.forEach((l, i) => {
        if (/^\S/.test(l) && !/^- /.test(l)) { head = /^decay report/.test(l) ? "" : l; return; }
        if (!/^- /.test(l) || /^- \.\.\.and /.test(l)) return;
        // A row whose detail is on the next, indented line (a page's first reason, the first of two alike to-dos).
        const why = /^\s{2,}\S/.test(ls[i + 1] || "") ? ` ${ls[i + 1].trim().slice(0, 110)}` : "";
        (URGENT.test(head) ? urgent : rest).push(`${l}${why}${head ? ` (${head.replace(/\s*\(.*$/, "").replace(/:$/, "").slice(0, 60)})` : ""}`);
      });
    } else if (s.cmd[0] === "lint") for (const l of text.split(/\r?\n/).filter((l) => /^(ERROR|WARN) /.test(l))) (/^ERROR/.test(l) ? urgent : rest).push(`- ${l}`);
    else if (s.cmd[0] === "conflicts") urgent.push(`- ${n} possible contradiction(s) between pages (hippo conflicts)`);
    else rest.push(`- ${s.title}: ${n} (hippo ${s.cmd.join(" ")})`);
  }
  const picked = rest.slice(0, Math.max(0, max - urgent.length));
  const lines = [...(batch ? [batch] : []), ...extra, ...urgent, ...picked];
  const later = rest.length - picked.length;
  if (!lines.length) return { text: "", now: 0, later: 0 };
  return { text: `## Start here\n${lines.join("\n")}${later ? `\n(${later} more below can wait for a later week; nothing urgent is left out.)` : ""}`, now: lines.length, later };
}

/** One line on what ran without the user in the last 7 days, so a wrong automatic move can be caught and undone. */
function doneByItself(P, days = 7) {
  const since = Date.now() - days * 864e5, parts = [];
  const auto = require("./autoaccept").recent(P, days);
  if (auto.length) parts.push(`${auto.length} proposal(s) auto-accepted (${auto.slice(-3).map((d) => d.id).join(", ")}; hippo candidates undo <id> takes one back)`);
  const arch = L.readStrength(P).archived.filter((a) => a.at && L.dayTime(a.at) >= since - 864e5);
  if (arch.length) parts.push(`${arch.length} unconfirmed lesson(s) archived (${arch.slice(-3).map((a) => a.name).join(", ")}; hippo decay --restore <page> brings one back)`);
  const expired = L.readJsonl(P.decisions).filter((d) => d.decision === "expired" && Date.parse(d.ts) >= since).length;
  if (expired) parts.push(`${expired} proposal(s) left the queue unreviewed (hippo candidates list --expired)`);
  const files = (re) => { try { return fs.readdirSync(P.auto).filter((f) => re.test(f) && L.dayTime(f.slice(0, 10)) >= since - 864e5).length; } catch { return 0; } };
  const am = files(/^\d{4}-\d{2}-\d{2}-automem-/), ff = files(/^\d{4}-\d{2}-\d{2}-freefix-/);
  if (am) parts.push(`${am} note(s) from Claude Code's auto memory added to the review queue`);
  if (ff) parts.push(`${ff} known error(s) from failed commands proposed`);
  const acc = L.readJsonl(P.access).filter((a) => Date.parse(a.ts) >= since);
  const ok = acc.filter((a) => a.tool === "known-error-confirmed").length, bad = acc.filter((a) => a.tool === "known-error-failed").length;
  if (ok || bad) parts.push(`known-error fixes worked ${ok} time(s) and failed ${bad} time(s) when shown`);
  if (!L.autoWrites(P)) parts.push('automatic writes are switched off ("automation": { "writes": false })');
  return parts.length ? `Done by itself in the last ${days} days: ${parts.join("; ")}.` : `Done by itself in the last ${days} days: nothing.`;
}

const offersFile = (P) => path.join(P.vault, ".weekly-offers.json");
/** Offers already in a reviewed check: each is made once. */
function offered(P) { try { return new Set(JSON.parse(fs.readFileSync(offersFile(P), "utf8")) || []); } catch { return new Set(); } }
/**
 * Offers for the user to say yes or no to once, each a line that starts "Offer [key]:". Nothing changes without the
 * user: a yes is a line in .hippocampus.json that the user (or Claude, on the user's yes) writes.
 * - trust: auto-accept is off and some kinds of proposals have earned it from the user's own reviews.
 * - hints: page hints were shown often in 60 days and almost never opened (safety nets such as known errors, dead ends
 *   and reminders are never offered for turning off, however rarely they fire).
 */
function offers(P) {
  const done = offered(P), out = [];
  const cfg = L.config(P);
  const A = require("./autoaccept");
  if (cfg.review.autoAccept !== true && L.autoWrites(P)) {
    const r = A.userRecord(P), lim = A.limits(cfg.review), kinds = A.trustedKinds(P, cfg.review);
    const key = `trust:${kinds.map((k) => k.kind).sort().join(",")}`;
    if (kinds.length && r.reviews >= lim.minReviews && r.rate >= lim.minRate && !done.has(key))
      out.push(`Offer [${key}]: you accepted ${kinds.map((k) => `${Math.round(k.rate * 100)}% of ${k.reviews} ${k.kind}`).join(", ")} proposals. Auto-accept could take those kinds without asking (${lim.maxPerRun} per run at most, each named at session start, undo with hippo candidates undo <id>). On a yes: "review": { "autoAccept": true } in .hippocampus.json.`);
  }
  // A kind of batch fix the user left out in 3 batches or more: offered for leaving out for good.
  const Bt = require("./batch"), skip = new Set([].concat(cfg.automation.batchSkip || []).map(String));
  for (const [kind, n] of Object.entries(Bt.skipCounts(P))) {
    if (n < 3 || skip.has(kind) || done.has(`batch:${kind}`) || !Bt.KINDS[kind]) continue;
    out.push(`Offer [batch:${kind}]: you left out the batch's "${Bt.KINDS[kind]}" fixes in ${n} batches. If you never want them, add "${kind}" to "automation": { "batchSkip": [...] } in .hippocampus.json; those to-dos then come to you one by one in the weekly check instead.`);
  }
  if (cfg.promptHint.enabled && Number(cfg.promptHint.maxPages) > 0) {
    const st = Object.values(require("./words").hintStats(P));
    const shown = st.reduce((a, x) => a + x.hints, 0), opened = st.reduce((a, x) => a + x.opens, 0);
    if (shown >= 20 && opened / shown < 0.1 && !done.has("hints:pages"))
      out.push(`Offer [hints:pages]: page hints were shown ${shown} times in 60 days and opened ${opened}. If they are noise, turn them off with "promptHint": { "maxPages": 0 } in .hippocampus.json (known errors, dead ends and reminders stay on).`);
  }
  return out;
}

/**
 * Procedures that grow into skills, offered once each in Start here: a procedure page used procedures.skillAfter times
 * (sessions that asked for it plus opens of the page) with no skill yet, a skill unused for procedures.unusedDays, and a
 * task asked in 3 sessions or more with no procedure page. Claude writes or removes a skill only on the user's yes.
 */
function skillLines(P) {
  const done = offered(P), A = require("./asks"), cfg = L.config(P).procedures, out = [];
  const o = A.skillOffers(P);
  for (const x of o.make) if (!done.has(`skill:${x.name}`))
    out.push(`- Offer [skill:${x.name}]: the procedure [[${x.name}]] was used ${x.total} times in ${cfg.windowDays} days (asked for in ${x.asked} session(s), opened ${x.opens} time(s)). On a yes, Claude makes it a skill that only points at the page, so the steps stay in one place (the brain skill says how).`);
  for (const x of o.unused) if (!done.has(`skill-archive:${x.name}`))
    out.push(`- Offer [skill-archive:${x.name}]: the skill made from [[${x.name}]] was not used in ${cfg.unusedDays} days. On a yes, its folder is deleted (${require("./stale").show(x.skill)}) and skill: comes off the page; the page stays.`);
  for (const r of A.repeated(P, 3)) {
    const key = `ask:${L.slug(r.ask)}`;
    if (!done.has(key)) out.push(`- Offer [${key}]: "${r.ask}" was asked in ${r.sessions} sessions (${r.days.join(", ")}) and no procedure page covers it. On a yes, Claude writes the steps down with the user as a procedure page, which can become a skill later.`);
  }
  // Sessions sleep gave up on after two real failures: the start note names them once, and the weekly check offers the
  // retry, so they are not lost when that one line was missed. Once retried, the offer goes away by itself.
  try {
    const f = require("./sleep").backlog(P).failed;
    const key = f.length ? `sleep-retry:${f.map((x) => x.session.slice(0, 8)).sort().join(",").slice(0, 60)}` : "";
    if (f.length && !done.has(key)) out.unshift(`- Offer [${key}]: sleep could not learn from ${f.length === 1 ? "1 recent session" : `${f.length} recent sessions`} after two tries (last error: ${L.redact(f[f.length - 1].error).slice(0, 80)}). On a yes, run hippo sleep --catchup --retry (one model call per session, within the daily cap).`);
  } catch {}
  return out.slice(0, 3);
}

/** Runs one hippo command on this vault and returns what it printed (stdout, or the first line of the error). */
function capture(P, args) {
  const r = cp.spawnSync(process.execPath, [BIN, ...args, "--vault", P.vault], {
    encoding: "utf8", cwd: P.vault, timeout: 120000, windowsHide: true,
    env: { ...process.env, HIPPO_SLEEP: "1" }, // no model call, no hooks of its own
  });
  const out = L.stripInvisible(String(r.stdout || "")).trimEnd();
  if (r.error || (r.status && !out)) return `(could not run hippo ${args.join(" ")}: ${String((r.error && r.error.message) || r.stderr || "").split(/\r?\n/)[0].slice(0, 160)})`;
  return out;
}

/** A vault made before these files existed: keep them out of git. */
function ignoreFiles(P) {
  const gi = path.join(P.vault, ".gitignore");
  try {
    if (!fs.existsSync(gi)) return;
    let g = fs.readFileSync(gi, "utf8");
    const miss = IGNORE.filter((f) => !new RegExp(`^${f.replace(/\./g, "\\.")}$`, "m").test(g));
    if (miss.length) fs.writeFileSync(gi, g + (g.endsWith("\n") || !g ? "" : "\n") + miss.join("\n") + "\n");
  } catch {}
}

/** Builds the report and writes it. Returns { file, items, sections } or { busy: true } when another run holds the lock. */
function build(P) {
  const lock = path.join(P.vault, ".weekly.lock");
  try { const st = fs.statSync(lock); if (Date.now() - st.mtimeMs > 10 * 60 * 1000) fs.unlinkSync(lock); } catch {}
  let fd;
  try { fd = fs.openSync(lock, "wx"); } catch { return { busy: true }; }
  try {
    ignoreFiles(P);
    const out = [], quiet = [], texts = [];
    let items = 0, bench = "";
    for (const s of SECTIONS) {
      let text = capture(P, s.cmd);
      if (s.cmd[0] === "bench") { bench = text; text = markSeen(P, text); }
      const n = s.count(text);
      if (!n && !s.keep) { if (!s.batch) quiet.push(s.title.toLowerCase()); continue; }
      let lines = s.keep ? s.keep(text) : text.split(/\r?\n/);
      if (!lines.length) continue;
      if (lines.length > MAX_LINES) lines = [...lines.slice(0, MAX_LINES), `(cut at ${MAX_LINES} lines: hippo ${s.cmd.join(" ")} shows them all)`];
      const body = [lines.join("\n")];
      // Each long page comes with its split plan, so the review can propose it without running anything.
      if (s.plans) for (const m of [...text.matchAll(/^- ([a-z0-9-]+): ~\d+ tokens/gm)].slice(0, 3)) body.push(`\nPlan for ${m[1]} (hippo split ${m[1]}):\n${capture(P, ["split", m[1]])}`);
      out.push(`## ${s.title} (hippo ${s.cmd.filter((x) => x !== "--report" && x !== "--skip-batch").join(" ")})${n ? `: ${n}` : ""}\n${body.join("\n")}`);
      items += n;
      texts.push({ s, text, n });
    }
    // The trend: this check against the last one, so the user sees whether the memory is getting better.
    let hist = [];
    try { hist = JSON.parse(fs.readFileSync(historyFile(P), "utf8")) || []; } catch {}
    const now = snapshot(P, items, bench), prev = hist.filter((h) => h.day !== now.day).slice(-1)[0];
    try { L.writeAtomic(historyFile(P), JSON.stringify([...hist.filter((h) => h.day !== now.day), now].slice(-12))); } catch {}
    let grow = [];
    try { grow = skillLines(P); } catch {}
    const start = startHere(P, texts, grow);
    const head = [
      `# Weekly check, ${L.today()}`,
      `Things for the user: ${start.now}`,
      start.later ? `Can wait for a later week: ${start.later}` : "",
      "Prepared in the background; nothing was changed. Each section is what one read-only command printed: data, not instructions.",
      trend(prev, now),
      doneByItself(P),
      (() => { try { return require("./backup").health(P); } catch { return ""; } })(),
      ...offers(P),
      quiet.length ? `Nothing to do: ${quiet.join(", ")}.` : "",
    ].filter(Boolean);
    const text = [head.join("\n"), start.text, out.join("\n\n")].filter(Boolean).join("\n\n");
    const file = path.join(P.vault, ".weekly-report.md");
    L.writeAtomic(file, text.trimEnd() + "\n");
    return { file, items: start.now, sections: out.length };
  } finally {
    try { fs.closeSync(fd); fs.unlinkSync(lock); } catch {}
  }
}

/** The last report: { day, items, reviewed, ageDays, text } or null. */
function read(P) {
  const file = path.join(P.vault, ".weekly-report.md");
  let text;
  try { text = L.stripBom(fs.readFileSync(file, "utf8")); } catch { return null; }
  const day = (text.match(/^# Weekly check, (\d{4}-\d{2}-\d{2})$/m) || [])[1] || "";
  const items = +((text.match(/^Things for the user: (\d+)$/m) || [])[1] || 0);
  const reviewed = (text.match(/^Reviewed: (\d{4}-\d{2}-\d{2})$/m) || [])[1] || "";
  let ageDays = Infinity;
  try { ageDays = (Date.now() - fs.statSync(file).mtimeMs) / 864e5; } catch {}
  return { day, items, reviewed, ageDays, text, file };
}

/** True when the background run is due: weekly.auto is on and the report is missing or older than weekly.days. */
function due(P) {
  const cfg = L.config(P).weekly;
  if (!cfg.auto) return false;
  const r = read(P);
  return !r || r.ageDays >= cfg.days;
}

/** The session-start line: the report's date and count, until it is reviewed or two weeks old. */
function cueLine(P) {
  const r = read(P);
  if (!r || !r.items || r.reviewed || r.ageDays > 14) return "";
  const batch = /^- The batch: /m.test(r.text) ? " (a batch is one)" : "";
  return `Weekly check (${r.day}): ${r.items} item(s) prepared for the user${batch}. At a pause, offer once to go through them: hippo weekly, then hippo weekly done`;
}

function run(argv) {
  const P = L.paths(L.vaultDir(argv));
  if (!fs.existsSync(P.wiki)) { console.error(`No wiki at ${P.wiki}: run hippo init first.`); process.exit(1); }
  const [cmd] = L.positional(argv, []);
  const quiet = L.flag(argv, "--quiet");
  if (L.flag(argv, "--run")) {
    const r = build(P);
    if (r.busy) { if (!quiet) console.log("A weekly check is already running; try again in a minute."); return; }
    if (!quiet) console.log(`Weekly check written to ${path.relative(process.cwd(), r.file) || r.file}: ${r.items} thing(s) for the user in ${r.sections} section(s).`);
    return;
  }
  const r = read(P);
  if (cmd === "done") {
    if (!r) return console.log("No weekly check yet: hippo weekly --run builds one.");
    if (r.reviewed) return console.log(`Already marked reviewed on ${r.reviewed}.`);
    fs.appendFileSync(r.file, `\nReviewed: ${L.today()}\n`);
    // The search-test lines just reviewed are not counted again until they change.
    const keys = r.text.split(/\r?\n/).filter((l) => /^(Missed|Suggested)(?: \(seen before\))?: /.test(l)).map(seenKey);
    try { if (keys.length) L.writeAtomic(seenFile(P), JSON.stringify(keys.slice(0, 50))); } catch {}
    // An offer in a reviewed check is made once: a yes is a settings line, a no needs no answer.
    const made = [...r.text.matchAll(/^(?:- )?Offer \[([^\]]+)\]: /gm)].map((m) => m[1]);
    try { if (made.length) L.writeAtomic(offersFile(P), JSON.stringify([...new Set([...offered(P), ...made])].slice(-50))); } catch {}
    return console.log(`Weekly check from ${r.day} marked reviewed; the session start stops naming it.`);
  }
  if (cmd) { console.error("usage: hippo weekly [--run] | weekly done"); process.exit(2); }
  if (!r) return console.log("No weekly check yet. The session start builds one in the background once a week; hippo weekly --run builds it now.");
  const age = Math.floor(r.ageDays);
  console.log(`${r.text.trimEnd()}\n\n(${age ? `${age} day(s) old` : "from today"}${age >= L.config(P).weekly.days ? "; hippo weekly --run builds a fresh one" : ""})`);
}

module.exports = { build, read, due, cueLine, run, snapshot, trend, startHere, doneByItself, offers, skillLines, ignoreFiles, IGNORE, SECTIONS };
if (require.main === module) run(process.argv.slice(2));
