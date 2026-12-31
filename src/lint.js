// Deterministic structural lint for the vault (no LLM, no dependencies). Exit 1 on any ERROR; warnings never fail.
// Semantic checks (contradictions, stale claims, missing concepts) are done by Claude via "/brain lint".
// Usage: hippo lint [--quiet] [--report] [--fix-links]
//   --report     also writes .lint-report.txt for the session-start cue
//   --fix-links  rewrites a broken [[link]] to the one existing page whose name is clearly closest (git shows the change)
"use strict";
const fs = require("fs");
const path = require("path");
const L = require("./lib");

const TYPES = new Set(["source", "entity", "concept", "comparison", "synthesis", "decision", "lesson", "procedure"]);
const STATUSES = new Set(["draft", "verified", "disputed", "stale"]);
const NEEDS_SOURCES = new Set(["source", "entity", "concept", "comparison", "synthesis"]);
const LOG_OPS = "ingest|query|lint|capture|decision|refactor|init|archive";
const LINK_RE = /\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g;
/** Edit distance, capped: enough to catch typos and renamed pages like [[cortx-memory]] -> [[cortex-memory]]. */
function distance(a, b) {
  if (Math.abs(a.length - b.length) > 4) return 99;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
/** The single clearly-closest page name, or "" when none is close or two are equally close. */
function closestName(link, names) {
  const target = L.slug(link) || link.toLowerCase();
  const limit = Math.max(2, Math.floor(target.length / 5));
  let best = "", bestD = 99, tie = false;
  for (const n of names) {
    const d = n === target ? 0 : distance(target, n);
    if (d < bestD) { best = n; bestD = d; tie = false; } else if (d === bestD) tie = true;
  }
  return bestD <= limit && !tie ? best : "";
}
const stripCode = (s) => s.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "");

function lint(P) {
  const cfg = L.config(P);
  const errors = [], warnings = [], fixes = [];
  const rel = (f) => path.relative(P.vault, f).replace(/\\/g, "/");
  const err = (f, m) => errors.push(`ERROR  ${rel(f)}: ${m}`);
  const warn = (f, m) => warnings.push(`WARN   ${rel(f)}: ${m}`);
  const scan = (file, text, { lenient = false } = {}) => {
    text = L.stripBom(text); // a BOM from a Windows editor is not hidden text
    if (L.INVISIBLE_TEST.test(text)) (lenient ? warn : err)(file, "invisible/bidi Unicode characters (possible hidden instructions)");
    for (const [re, name] of L.SECRET_PATTERNS) if (re.test(text)) err(file, `possible secret: ${name}`);
    for (const re of L.INJECTION_RES) if (re.test(text)) warn(file, `instruction-like text (${re.source.slice(0, 40)}...): check it is quoted data, not obeyed`);
  };
  const today = L.today();

  const pages = L.wikiPages(P, { archive: true });
  const byName = new Map();
  for (const f of pages) {
    const n = path.basename(f, ".md");
    if (byName.has(n)) err(f, `duplicate page name '${n}' (also ${rel(byName.get(n))}); names must be unique`);
    else byName.set(n, f);
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(n)) warn(f, "filename should be kebab-case [a-z0-9-]");
  }
  const inbound = new Map([...byName.keys()].map((k) => [k, 0]));
  const autoDraft = new Map(); // auto-accepted drafts: page -> candidate id, so the orphan warning says what to do
  for (const f of pages) {
    const text = fs.readFileSync(f, "utf8");
    scan(f, text);
    const parsed = L.parseFrontmatter(text);
    if (!parsed) { err(f, "missing YAML frontmatter"); continue; }
    const { fm, body } = parsed;
    const origin = String(fm.origin || "").match(/^auto-accepted candidate (\S+)$/);
    if (origin && fm.status === "draft") autoDraft.set(path.basename(f, ".md"), origin[1]);
    for (const k of ["title", "type", "status", "created", "updated", "tldr"]) if (!fm[k] || (Array.isArray(fm[k]) && !fm[k].length)) err(f, `frontmatter missing '${k}'`);
    if (fm.type && !TYPES.has(fm.type)) err(f, `invalid type '${fm.type}' (${[...TYPES].join("|")})`);
    if (fm.status && !STATUSES.has(fm.status)) err(f, `invalid status '${fm.status}' (${[...STATUSES].join("|")})`);
    for (const k of ["created", "updated", "valid_until"]) if (fm[k] && !Array.isArray(fm[k]) && !/^\d{4}-\d{2}-\d{2}$/.test(fm[k])) err(f, `'${k}' must be YYYY-MM-DD`);
    if (fm.updated && fm.created && fm.updated < fm.created) err(f, "'updated' is before 'created'");
    if (NEEDS_SOURCES.has(fm.type)) {
      const src = Array.isArray(fm.sources) ? fm.sources : [];
      if (!src.length) err(f, "needs at least one entry in 'sources' (raw/... path, URL or [[wikilink]])");
      for (const s of src) if (s.startsWith("raw/") && !fs.existsSync(path.join(P.vault, s))) err(f, `source file not found: ${s}`);
    }
    if (fm.valid_until && !Array.isArray(fm.valid_until) && fm.valid_until < today) warn(f, `valid_until ${fm.valid_until} has passed: re-verify`);
    if (fm.status === "verified" && fm.updated && (Date.parse(today) - Date.parse(fm.updated)) / 864e5 > cfg.decay.verifiedDays) warn(f, `verified but not updated for over ${cfg.decay.verifiedDays} days`);
    // The same section in the notes' language counts ("## Contraargumentos y vac\u00edos", "## Contra-argumentos e lacunas").
    if (fm.type === "concept" && !/^##\s+(?:Counter-arguments|Contraargumentos|Contra-argumentos|Contrargumentos|Objeciones|Obje[c\u00e7][o\u00f5]es)/im.test(body)) warn(f, "concept page lacks a '## Counter-arguments & gaps' section (in the notes' language, e.g. '## Contraargumentos y vac\u00edos')");
    for (const m of stripCode(body).matchAll(LINK_RE)) {
      const l = m[1].trim();
      if (!byName.has(l)) {
        const near = closestName(l, [...byName.keys()]);
        err(f, `broken wikilink [[${l}]]${near ? ` (did you mean [[${near}]]? hippo lint --fix-links repairs it)` : ""}`);
        if (near) fixes.push({ file: f, from: l, to: near });
      }
      else if (l !== path.basename(f, ".md")) inbound.set(l, inbound.get(l) + 1);
    }
  }

  const indexFile = path.join(P.wiki, "index.md");
  if (!fs.existsSync(indexFile)) err(indexFile, "index.md missing");
  else {
    const itext = fs.readFileSync(indexFile, "utf8");
    scan(indexFile, itext);
    const indexed = new Set([...stripCode(itext).matchAll(LINK_RE)].map((m) => m[1].trim()));
    for (const [n, f] of byName) if (!indexed.has(n) && !/[\\/]archive[\\/]/.test(f)) err(f, "page is not listed in wiki/index.md");
    for (const n of indexed) if (!byName.has(n)) err(indexFile, `index lists missing page [[${n}]]`);
    const tok = L.tokensEst(itext);
    if (tok > cfg.index.maxTokens) warn(indexFile, `index is ~${tok} tokens (budget ${cfg.index.maxTokens}): split into per-category indexes or add a search engine (see docs/ideas.md)`);
  }
  for (const [n, c] of inbound) {
    if (c !== 0 || /[\\/]archive[\\/]/.test(byName.get(n))) continue;
    warn(byName.get(n), autoDraft.has(n)
      ? `auto-accepted draft not linked from another page yet: link it from a related page when you confirm it, or take it back with hippo candidates undo ${autoDraft.get(n)}`
      : "orphan: no inbound links from other pages");
  }

  const logFile = path.join(P.wiki, "log.md");
  if (!fs.existsSync(logFile)) err(logFile, "log.md missing");
  else {
    const ltext = fs.readFileSync(logFile, "utf8");
    scan(logFile, ltext);
    const re = new RegExp(`^## \\[\\d{4}-\\d{2}-\\d{2}\\] (${LOG_OPS}) \\| .+`);
    ltext.split(/\r?\n/).forEach((line, i) => { if (/^## /.test(line) && !re.test(line)) err(logFile, `line ${i + 1}: log entry must match '## [YYYY-MM-DD] op | title'`); });
  }

  for (const f of L.walk(P.raw)) if (/\.(md|txt|html|json|csv)$/i.test(f)) scan(f, fs.readFileSync(f, "utf8"), { lenient: true });
  for (const dir of [P.episodes, path.join(P.vault, "inbox"), path.join(P.vault, "memory")]) for (const f of L.walk(dir)) if (/\.(md|jsonl)$/i.test(f)) scan(f, fs.readFileSync(f, "utf8"));
  for (const f of [P.loops, P.knownErrors, P.deadEnds, path.join(P.vault, "inbox.md"), path.join(P.vault, "CLAUDE.md")]) if (fs.existsSync(f)) scan(f, fs.readFileSync(f, "utf8"));

  // One-line files: a line that starts like an entry but is not in the form is silently ignored by the hooks, so say so.
  const oneLine = [[P.knownErrors, /^- /, require("./errors").LINE, "- error: <error text> | fix: <what fixed it>"],
    [P.deadEnds, /^- /, require("./deadends").LINE, "- YYYY-MM-DD (project) <what was tried> | why: <why not>"],
    [P.loops, /^- ?\[/, /^- \[( |x|X)\] /, "- [ ] YYYY-MM-DD (project) text"]];
  for (const [f, starts, ok, form] of oneLine) {
    if (!fs.existsSync(f)) continue;
    L.stripBom(fs.readFileSync(f, "utf8")).split(/\r?\n/).forEach((l, i) => { if (starts.test(l) && !ok.test(l)) warn(f, `line ${i + 1} is not in the form "${form}", so it is ignored`); });
  }

  // days-off.md: a line with a date that is not in the form, or not a real day, is ignored, so the day would count as
  // a working day.
  const off = require("./adapt").daysOffFile(P);
  if (fs.existsSync(off)) {
    const text = fs.readFileSync(off, "utf8");
    scan(off, text);
    L.stripBom(text).split(/\r?\n/).forEach((l, i) => {
      if (!/^- /.test(l)) return;
      const m = l.trim().match(/^- (\d{4}-\d{2}-\d{2}|\d{2}-\d{2})(\s|$)/);
      const real = m && (m[1].length === 5 ? L.validDay(`2024-${m[1]}`) : L.validDay(m[1]));
      if (!real) warn(off, `line ${i + 1} is not "- YYYY-MM-DD what it is" (or "- MM-DD" every year) with a real day, so it is not counted as a day off`);
    });
  }

  // A due day that is not a real date is ignored by the cue, so the loop would never come up as due.
  const allLoopLines = fs.existsSync(P.loops) ? L.stripBom(fs.readFileSync(P.loops, "utf8")).split(/\r?\n/).filter((x) => /^- \[[ xX]\] /.test(x)) : [];
  if (fs.existsSync(P.loops)) L.stripBom(fs.readFileSync(P.loops, "utf8")).split(/\r?\n/).forEach((l, i) => {
    if (!/^- \[ \] /.test(l)) return; // a closed loop's tags are never read (hippo loop reopen brings them back, and lint then)
    // A quoted value with no closing quote is not read as a tag: the loop waits on no one, or for no loop.
    for (const m of l.matchAll(/@(waiting|needs|when):"([^"]*)$/g)) warn(P.loops, `line ${i + 1}: "@${m[1]}:" opens a quote that never closes, so it is not read (write @${m[1]}:"${m[2].trim()}")`);
    for (const m of l.matchAll(/@(waiting|needs):(\s|$)/g)) warn(P.loops, `line ${i + 1}: "@${m[1]}:" has nothing after it, so it is not read`);
    // @needs whose words are in no loop at all (open or closed) is probably mistyped: the loop never waits.
    const need = /^- \[ \] /.test(l) ? L.loopNeeds(l) : "";
    if (need && !require("./loop").find(allLoopLines.map((x) => x.replace(/^- \[[xX]\] /, "- [ ] ")), need).some((h) => h.line.slice(6) !== l.slice(6))) warn(P.loops, `line ${i + 1}: "@needs:${need}" names no loop in open-loops.md (no loop has all of those words), so this loop never waits`);
    // Loops that wait for each other: neither is held (hiding both would lose them), so the @needs does nothing.
    if (need) { const Lp = require("./loop"), circ = Lp.circular(L.openLoops(P), l.slice(6), Lp.closedLines(P)); if (circ.length) warn(P.loops, `line ${i + 1}: this loop and "${L.loopText(circ[0]).replace(/^\d{4}-\d{2}-\d{2} (\([^)]*\) )?/, "").slice(0, 60)}" wait for each other (@needs), so neither waits; take the @needs off one of them`); }
    for (const m of l.matchAll(/@due:(\S*)/g)) if (!L.validDay(m[1])) warn(P.loops, `line ${i + 1}: "@due:${m[1]}" is not a date in the form @due:YYYY-MM-DD, so it is ignored`);
    for (const m of l.matchAll(/@after:(\S*)/g)) if (!L.validDay(m[1])) warn(P.loops, `line ${i + 1}: "@after:${m[1]}" is not a date in the form @after:YYYY-MM-DD, so the loop is not snoozed`);
    if (/^- \[ \]/.test(l) && L.loopAfter(l) && L.loopDue(l) && L.loopAfter(l) > L.loopDue(l)) warn(P.loops, `line ${i + 1}: snoozed until ${L.loopAfter(l)}, after its due day ${L.loopDue(l)}, so it stays hidden until it is overdue`);
    for (const m of l.matchAll(/@size:(\S*)/gi)) if (m[1].toLowerCase() !== "small") warn(P.loops, `line ${i + 1}: "@size:${m[1]}" is not a known size (only @size:small, a quick to-do, is read), so it is ignored`);
    for (const m of l.matchAll(/@every:(\S*)/g)) if (!L.parseEvery(m[1])) warn(P.loops, `line ${i + 1}: "@every:${m[1]}" is not a repeat (use day, week, month, year, or a number with d, w, m or y, such as 2w), so it is ignored`);
  });

  // Size alarm: a wiki that outgrows its sources is drifting into copies and repetition.
  const size = sizes(P);
  if (cfg.size.maxPageTokens) for (const p of size.pages) if (p.tokens > cfg.size.maxPageTokens) warn(p.f, `page is ~${p.tokens} tokens (limit ${cfg.size.maxPageTokens}): split it or move detail back to raw/`);
  if (cfg.size.maxWikiToRaw && size.raw > 0 && size.wiki >= cfg.size.minWikiTokens && size.wiki > size.raw * cfg.size.maxWikiToRaw)
    warn(P.wiki, `wiki is ~${size.wiki} tokens, ${(size.wiki / size.raw).toFixed(1)}x its sources in raw/ (~${size.raw}): condense repeated pages before adding more (size.maxWikiToRaw ${cfg.size.maxWikiToRaw})`);

  // Golden questions: deterministic knowledge regression test.
  // Line format in wiki/syntheses/golden-questions.md:  - Q: question | page: page-name | expect: keyword; keyword
  let golden = 0;
  const gfile = path.join(P.wiki, "syntheses", "golden-questions.md");
  if (fs.existsSync(gfile)) {
    for (const line of fs.readFileSync(gfile, "utf8").split(/\r?\n/)) {
      const m = line.match(/^- Q: (.+?) \| page: ([a-z0-9-]+) \| expect: (.+)$/);
      if (!m) continue;
      golden++;
      const f = byName.get(m[2]);
      if (!f) { err(gfile, `golden question references missing page '${m[2]}'`); continue; }
      const body = fs.readFileSync(f, "utf8").toLowerCase();
      for (const kw of m[3].split(";").map((s) => s.trim().toLowerCase()).filter(Boolean)) if (!body.includes(kw)) err(gfile, `golden regression: '${m[2]}' no longer contains '${kw}' (${m[1].slice(0, 50)})`);
    }
  }
  return { pages: pages.length, errors, warnings, golden, fixes };
}

const TEXT_RE = /\.(md|txt|html?|json|csv|tsv|xml|ya?ml|rst|org|tex)$/i;
/** Approximate token size of the wiki pages and of the sources in raw/ (a PDF or other binary counts as if a quarter of its bytes were text). */
function sizes(P) {
  const pages = L.wikiPages(P).map((f) => ({ f, tokens: L.tokensEst(fs.readFileSync(f, "utf8")) }));
  let raw = 0;
  for (const f of L.walk(P.raw)) {
    if (/[\\/]assets[\\/]/.test(f) || /\.gitkeep$/.test(f)) continue;
    try { raw += TEXT_RE.test(f) ? L.tokensEst(fs.readFileSync(f, "utf8")) : Math.ceil(fs.statSync(f).size / 16); } catch {}
  }
  return { pages, wiki: pages.reduce((a, p) => a + p.tokens, 0), raw };
}

/** Applies the unambiguous link repairs found by lint(). Only touches the [[link]] text itself. */
function fixLinks(P, fixes) {
  const byFile = new Map();
  for (const x of fixes) (byFile.get(x.file) || byFile.set(x.file, []).get(x.file)).push(x);
  for (const [file, list] of byFile) {
    let t = fs.readFileSync(file, "utf8");
    const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    for (const { from, to } of list) t = t.replace(new RegExp(`\\[\\[\\s*${esc(from)}\\s*(?=[\\]|#])`, "g"), `[[${to}`);
    fs.writeFileSync(file, t);
    for (const { from, to } of list) console.log(`fixed ${path.relative(P.vault, file).replace(/\\/g, "/")}: [[${from}]] -> [[${to}]]`);
  }
  return fixes.length;
}

function run(argv) {
  const P = L.paths(L.vaultDir(argv));
  let r = lint(P);
  if (L.flag(argv, "--fix-links") && r.fixes.length) { fixLinks(P, r.fixes); r = lint(P); }
  const lines = [...r.errors, ...r.warnings];
  const summary = `lint: ${r.pages} pages, ${r.errors.length} error(s), ${r.warnings.length} warning(s)` + (r.golden ? ` [golden: ${r.golden}]` : "");
  if (L.flag(argv, "--report")) fs.writeFileSync(P.lintReport, [...lines, summary].join("\n") + "\n");
  if (!L.flag(argv, "--quiet") || r.errors.length) lines.forEach((l) => console.log(l));
  console.log(summary);
  process.exitCode = r.errors.length ? 1 : 0;
}
module.exports = { lint, run, closestName, fixLinks, sizes };
if (require.main === module) run(process.argv.slice(2));
