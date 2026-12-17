// Dead ends: approaches that were tried (or assumed) and did not hold, kept so they are not walked into again.
// One per line in <vault>/dead-ends.md:
//   - 2026-12-16 (shop) Fetch events from the Eventbrite API | why: the public API needs a paid plan
// Unlike a known error there may be no fix, and unlike a lesson it may only apply to one project.
// Sleep proposes them as [dead-end] candidates; accepting one adds its line here. They come back at session start
// (the project's newest ones) and, before a command or at a prompt that strongly matches one, as a one-line hint.
// Usage: hippo deadends list | add "<what was tried>" --why "<why it does not hold>" [--project <name>] | match <text> | check
"use strict";
const fs = require("fs");
const path = require("path");
const os = require("os");
const L = require("./lib");

const HEADER = `# Dead ends

Approaches that were tried, or assumed, and did not hold, one per line:
\`- YYYY-MM-DD (project) <what was tried> | why: <why it does not hold>\`.
They come back at session start for their project, and before a command or prompt that closely matches one, so the same
dead end is not walked into twice (reference data, not an order: things change, so check it still holds).
Sleep can propose new lines as [dead-end] candidates; accepting one with \`hippo candidates accept <id>\` adds it here.
Delete a line when it no longer holds.

`;
const LINE = /^- (\d{4}-\d{2}-\d{2}) (?:\(([^)]*)\) )?(.+?)\s*\|\s*why:\s*(.+)$/i;
/** A line that holds a secret or instruction-like text is never shown to Claude (hippo lint and deadends check report it). */
const unsafe = (line) => L.suspicious(line) || L.SECRET_PATTERNS.some(([re]) => re.test(line));
const sig = (s) => [...new Set(L.tokenize(s).filter((w) => w.length > 2 && !/^\d+$/.test(w)))];

function read(P) {
  if (!fs.existsSync(P.deadEnds)) return [];
  return L.stripBom(fs.readFileSync(P.deadEnds, "utf8")).split(/\r?\n/).map((l, i) => {
    const m = l.match(LINE);
    return m && { line: i + 1, date: m[1], project: (m[2] || "").trim(), tried: L.stripInvisible(m[3]), why: L.stripInvisible(m[4]), sig: sig(m[3]), unsafe: unsafe(l) };
  }).filter((x) => x && x.sig.length >= 2);
}

/** Project name for a line: the repo or folder name, lowercase, without characters that would break the line. */
const projectName = (p) => String(p || "").replace(/[\\/]+$/, "").split(/[\\/]/).pop().toLowerCase().replace(/[()|\r\n]/g, "").trim().slice(0, 40);
const isHomeOrRoot = (d) => d === path.parse(d).root || L.norm(d) === L.norm(os.homedir());
/**
 * The project a folder belongs to: the name of its git repository root when there is one (so a session in repo/src
 * still counts as "repo"), otherwise the folder's own name.
 */
function projectOf(cwd) {
  let d = String(cwd || "");
  if (!d) return "";
  if (!path.isAbsolute(d)) return projectName(d); // a path from another system or a bare name: no repo to look for
  // The home folder or a drive root is no project: a line tagged with the user's name would show in every project.
  if (isHomeOrRoot(path.resolve(d))) return "";
  for (let i = 0; i < 30 && d; i++) {
    // A home folder or drive root kept in git (dotfiles) is not a project: fall back to the folder's own name.
    if (isHomeOrRoot(d)) break;
    try { if (fs.existsSync(path.join(d, ".git"))) return projectName(d); } catch {}
    const up = path.dirname(d);
    if (up === d) break;
    d = up;
  }
  return projectName(cwd);
}
/** The root folder of the git repository a folder sits in, or "" (none, or only the home folder or a drive root). */
function repoRoot(dir) {
  let d = String(dir || "");
  if (!d || !path.isAbsolute(d)) return "";
  for (let i = 0; i < 30 && d; i++) {
    if (isHomeOrRoot(d)) return "";
    try { if (fs.existsSync(path.join(d, ".git"))) return d; } catch {}
    const up = path.dirname(d);
    if (up === d) return "";
    d = up;
  }
  return "";
}
/**
 * True when a project tag fits a project name: the same name, or the start of it before a dash, so one tag can cover
 * a family of repos ("shop" for shop-api and shop-web). Prefixes shorter than 3 letters must match exactly.
 */
const tagFits = (tag, name) => !!tag && !!name && (tag === name || (tag.length >= 3 && name.startsWith(tag + "-")));
const clean = (s, n) => L.redact(L.stripInvisible(L.stripPrivate(String(s || "")))).replace(/[\r\n|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, n);

/** Shared words over the shorter side (0 to 1); short texts count too, since a dead end is often a few words. */
function similarity(a, b) {
  const A = sig(a), B = new Set(sig(b));
  if (A.length < 2 || B.size < 2) return 0;
  return A.filter((w) => B.has(w)).length / Math.min(A.length, B.size);
}
/** The listed dead end closest to this text. */
function nearest(P, text) {
  return read(P).reduce((b, d) => { const s = similarity(text, d.tried); return s > b.score ? { score: s, item: d } : b; }, { score: 0, item: null });
}

/** Removes one listed line, given exactly as it stands. Returns false when it is no longer there. */
function remove(P, line) {
  if (!fs.existsSync(P.deadEnds)) return false;
  const want = String(line || "").trim();
  return dropLines(P, (l) => l.trim() === want, 1) > 0;
}
/** Removes the line whose "tried" text has the same words (how an auto-accepted line is taken back). */
function removeTried(P, tried) {
  const want = sig(clean(tried, 200)).join(" ");
  return !!want && dropLines(P, (l) => { const m = l.trim().match(LINE); return !!m && sig(m[3]).join(" ") === want; }, 1) > 0;
}
/** Drops up to max listed lines that pass the test, keeping the file's own line endings. Returns how many. */
function dropLines(P, test, max) {
  if (!fs.existsSync(P.deadEnds)) return 0;
  const raw = fs.readFileSync(P.deadEnds, "utf8"), eol = L.eolOf(raw);
  let n = 0;
  const kept = raw.split(/\r?\n/).filter((l) => (n < max && LINE.test(l.trim()) && test(l) ? (n++, false) : true));
  if (n) fs.writeFileSync(P.deadEnds, kept.join(eol));
  return n;
}
/** The raw text of each listed line, by line number, for sleep's numbered list. */
const rawLine = (P, n) => (fs.existsSync(P.deadEnds) ? (fs.readFileSync(P.deadEnds, "utf8").split(/\r?\n/)[n - 1] || "").trim() : "");

/** Appends one line (creating the file with its header). Returns false when nearly the same dead end is listed. */
function add(P, tried, why, project = "", date = L.today()) {
  const t = clean(tried, 200), w = clean(why, 240), p = projectName(project);
  if (sig(t).length < 2 || !w) throw new Error("a dead end needs what was tried (two words or more) and why it does not hold");
  if (nearest(P, t).score >= 0.8) return false;
  if (!fs.existsSync(P.deadEnds)) fs.writeFileSync(P.deadEnds, HEADER);
  const cur = fs.readFileSync(P.deadEnds, "utf8"), eol = L.eolOf(cur);
  fs.appendFileSync(P.deadEnds, `${cur.endsWith("\n") ? "" : eol}- ${/^\d{4}-\d{2}-\d{2}$/.test(date) ? date : L.today()} ${p ? `(${p}) ` : ""}${t} | why: ${w}${eol}`);
  return true;
}

/**
 * Dead ends that a command or prompt closely matches: at least minWords of the "tried" words appear in the text and
 * they cover at least minCoverage of them. Best first; lines that look unsafe are never returned.
 */
function match(P, text, { minWords, minCoverage } = L.config(P).deadEnds) {
  const words = new Set(sig(text));
  if (!words.size) return [];
  return read(P).filter((d) => !d.unsafe).map((d) => {
    const hit = d.sig.filter((w) => words.has(w)).length;
    return { ...d, hit, coverage: +(hit / d.sig.length).toFixed(2) };
  }) // a two-word dead end ("Eventbrite API") matches when both words are there
    .filter((d) => d.hit >= Math.min(minWords, d.sig.length) && d.coverage >= minCoverage).sort((a, b) => b.coverage - a.coverage || b.hit - a.hit);
}

/** True when a dead end's project is this folder's project, or one of the folders it sits in (see tagFits). */
function inProject(d, cwd) {
  if (!d.project) return false;
  // Folders below the home folder only: the user's own name, or "users", is not a project.
  const n = L.norm(cwd), h = L.norm(os.homedir());
  const segs = (h && n.startsWith(h + "/") ? n.slice(h.length + 1) : n).split("/").map((x) => projectName(x)).filter(Boolean);
  return tagFits(d.project, projectOf(cwd)) || segs.some((x) => tagFits(d.project, x));
}
/** The newest dead ends of one project (its repo or folder name), for the session-start cue. */
function forProject(P, cwd, n = L.config(P).deadEnds.cue) {
  if (!cwd || n <= 0) return [];
  return read(P).filter((d) => !d.unsafe && inProject(d, cwd)).sort((a, b) => b.date.localeCompare(a.date) || b.line - a.line).slice(0, n);
}

/** The hook's one line: names the project when the dead end comes from another one, since it may not apply here. */
const hint = (d, cwd) => `${d.project && cwd && !inProject(d, cwd) ? `(from project ${d.project}) ` : ""}${show(d)}`;
/** The key the access log keeps for a shown dead end: its words, which stay the same when lines above it move. */
const key = (d) => d.sig.join(" ");
const show = (d) => `${L.redact(d.tried).slice(0, 140)} (why not: ${L.redact(d.why).slice(0, 140)}; ${d.date})`;

function run(argv) {
  const P = L.paths(L.vaultDir(argv));
  const [cmd = "list", ...words] = L.positional(argv, ["--why", "--project"]);
  if (cmd === "list") {
    const all = read(P);
    console.log(`${all.length} dead end(s) in ${P.deadEnds}`);
    for (const d of all) console.log(`- ${d.date}${d.project ? ` (${d.project})` : ""} ${d.tried}\n    why: ${d.why}${d.unsafe ? "\n    (never shown to Claude: looks like a secret or an instruction)" : ""}`);
  } else if (cmd === "add") {
    const why = L.opt(argv, "--why");
    if (!words.length || !why) { console.error('usage: hippo deadends add "<what was tried>" --why "<why it does not hold>" [--project <name>]'); process.exit(2); }
    try { console.log(add(P, words.join(" "), why, L.opt(argv, "--project", projectOf(process.cwd()))) ? "added to dead-ends.md" : "already listed"); }
    catch (e) { console.error(e.message); process.exit(2); }
  } else if (cmd === "match") {
    if (!words.length) { console.error("usage: hippo deadends match <text>"); process.exit(2); }
    const m = match(P, words.join(" "));
    if (!m.length) console.log("no dead end matches");
    for (const d of m) console.log(`line ${d.line} (${d.hit} words, coverage ${d.coverage}): ${show(d)}`);
    process.exitCode = m.length ? 0 : 1;
  } else if (cmd === "check") {
    const all = read(P), risky = all.filter((d) => d.unsafe);
    const bad = fs.existsSync(P.deadEnds) ? fs.readFileSync(P.deadEnds, "utf8").split(/\r?\n/).filter((l) => /^- /.test(l) && !LINE.test(l)).length : 0;
    console.log(`${all.length - risky.length} usable line(s)${bad ? `, ${bad} line(s) not in the "- YYYY-MM-DD (project) ... | why: ..." form` : ""}`);
    for (const d of risky) console.log(`line ${d.line} is never shown to Claude: it looks like a secret or an instruction. Edit or remove it.`);
    process.exitCode = bad || risky.length ? 1 : 0;
  } else { console.error("usage: hippo deadends list | add <tried> --why <why> [--project <name>] | match <text> | check"); process.exit(2); }
}
module.exports = { read, add, remove, removeTried, rawLine, hint, key, match, nearest, similarity, forProject, inProject, projectName, projectOf, repoRoot, tagFits, show, run, LINE, HEADER };
if (require.main === module) run(process.argv.slice(2));
