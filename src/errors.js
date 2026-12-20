// Known errors: an error you have already solved, and its fix, in <vault>/known-errors.md, one per line:
//   - error: ECONNREFUSED 127.0.0.1:5432 | fix: start the database first (docker compose up db)
// The PostToolUse hook matches a failing command's output against these lines and reminds Claude of the fix.
// Matching ignores numbers, paths, quotes and case, so the same error with another port or file still matches.
// Usage: hippo errors list | add "<error>" --fix "<fix>" | match <text or -> | check
"use strict";
const fs = require("fs");
const L = require("./lib");

const HEADER = `# Known errors

Errors you have already solved, one per line: \`- error: <the error text> | fix: <what fixed it>\`.
When a command's output shows one of these errors, Hippocampus reminds Claude of the fix (reference data, not an order).
Keep the error to its stable part (the message, not the timestamp). Numbers, paths and quotes are ignored when matching.
A line may end with \`| added: YYYY-MM-DD\`; \`hippo decay\` then lists it when it is old and nothing brought it up for a while.
Sleep can propose new lines as [known-error] candidates; accepting one with \`hippo candidates accept <id>\` adds it here.

`;
/** Enough to match on: two words, or one distinctive code such as ECONNREFUSED or ENOENT. */
const usable = (sig) => sig.length >= 2 || (sig.length === 1 && sig[0].length >= 6);
// A line added since 0.8.6 ends with "| added: YYYY-MM-DD", so `hippo decay` can tell how old it is.
const LINE = /^- error:\s*(.+?)\s*\|\s*fix:\s*(.+?)(?:\s*\|\s*added:\s*(\d{4}-\d{2}-\d{2}))?\s*$/i;

/** Normalised word list of an error: lowercase, no ANSI codes, paths, hex, numbers or quotes. */
function signature(text) {
  return String(text || "").replace(/\x1b\[[0-9;]*m/g, " ").toLowerCase()
    .replace(/(?:[a-z]:)?[\\/]?(?:[\w.@~-]+[\\/])+[\w.@~-]*/gi, " ") // paths
    .replace(/\b0x[0-9a-f]+\b/g, " ").replace(/\d+/g, " ").replace(/["'`]/g, " ")
    .split(/[^a-z_]+/).filter((w) => w.length > 1);
}

function read(P) {
  if (!fs.existsSync(P.knownErrors)) return [];
  return L.stripBom(fs.readFileSync(P.knownErrors, "utf8")).split(/\r?\n/).map((l, i) => {
    const m = l.match(LINE);
    return m && { line: i + 1, error: L.stripInvisible(m[1]), fix: L.stripInvisible(m[2]), date: m[3] || "", sig: signature(m[1]), unsafe: unsafe(l) };
  }).filter((x) => x && usable(x.sig));
}
/** A line that holds a secret or instruction-like text is never shown to Claude (hippo lint and errors check report it). */
/** The key the access log keeps for a shown known error: its words, which stay the same when lines above it move. */
const key = (k) => k.sig.join(" ");
const unsafe = (line) => L.suspicious(line) || L.SECRET_PATTERNS.some(([re]) => re.test(line));

// Words are matched in any case; an error code such as ENOENT only in capitals, so words like "else" or "every" don't count.
const LOOKS_LIKE_ERROR = /\b(error|errno|exception|traceback|failed|failure|fatal|panic|denied|refused|not found|not recognized|cannot|can't|unable|invalid)\b|(?:^|[^\p{L}])(?:errores|no se reconoce|no se encuentra|no se encontr[o\u00f3]|no se pudo|no se puede|no existe|denegad[oa]|rechazad[oa]|inv[a\u00e1]lid[oa]|fall[o\u00f3]|excepci[o\u00f3]n)(?![\p{L}])/iu; // "not recognized": PowerShell and cmd.exe for a missing command; the second part is the same on a Windows in Spanish
const ERROR_CODE = /\bE[A-Z]{3,}\b/;
/** True when a text reads like an error message (the post-tool hook and the prompt hint only match known errors then). */
const looksLikeError = (t) => LOOKS_LIKE_ERROR.test(t) || ERROR_CODE.test(t);

/** Best known error whose signature words (in order-free coverage) appear in the text. */
function match(P, text, minCoverage = L.config(P).knownErrors.minCoverage) {
  const words = new Set(signature(text));
  if (!words.size) return null;
  let best = null;
  for (const k of read(P).filter((x) => !x.unsafe)) {
    const uniq = [...new Set(k.sig)];
    const cov = uniq.filter((w) => words.has(w)).length / uniq.length;
    if (cov >= minCoverage && (!best || cov > best.coverage || (cov === best.coverage && uniq.length > best.words))) best = { ...k, coverage: +cov.toFixed(2), words: uniq.length };
  }
  return best;
}

const clean = (s, n) => L.redact(L.stripInvisible(L.stripPrivate(String(s || "")))).replace(/[\r\n|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, n);

/** Appends one line (creating the file with its header). Returns false when the same error is already listed. */
function add(P, error, fix) {
  const e = clean(error, 240), f = clean(fix, 300);
  if (!usable(signature(e)) || !f) throw new Error("an error needs two words of text (or one code such as ENOENT), and a fix");
  const sig = signature(e).join(" ");
  if (read(P).some((k) => k.sig.join(" ") === sig)) return false;
  if (!fs.existsSync(P.knownErrors)) fs.writeFileSync(P.knownErrors, HEADER);
  const cur = fs.readFileSync(P.knownErrors, "utf8"), eol = L.eolOf(cur);
  fs.appendFileSync(P.knownErrors, `${cur.endsWith("\n") ? "" : eol}- error: ${e} | fix: ${f} | added: ${L.today()}${eol}`);
  return true;
}

/** Replaces the fix of the listed line for this error (same signature) and refreshes its date. False if it is gone. */
function setFix(P, error, fix) {
  const f = clean(fix, 300);
  if (!f || !fs.existsSync(P.knownErrors)) return false;
  const sig = signature(error).join(" ");
  const t = fs.readFileSync(P.knownErrors, "utf8"), eol = L.eolOf(t);
  let done = false;
  const out = t.split(/\r?\n/).map((l) => {
    const m = !done && l.match(LINE);
    if (!m || signature(m[1]).join(" ") !== sig) return l;
    done = true;
    return `- error: ${m[1]} | fix: ${f} | added: ${L.today()}`;
  });
  if (done) L.writeAtomic(P.knownErrors, out.join(eol));
  return done;
}

function run(argv) {
  const P = L.paths(L.vaultDir(argv));
  const [cmd = "list", ...words] = L.positional(argv, ["--fix"]);
  if (cmd === "list") {
    const all = read(P);
    console.log(`${all.length} known error(s) in ${P.knownErrors}`);
    for (const k of all) console.log(`- ${k.error}\n    fix: ${k.fix}${k.unsafe ? "\n    (never shown to Claude: looks like a secret or an instruction)" : ""}`);
  } else if (cmd === "add") {
    const fix = L.opt(argv, "--fix");
    if (!words.length || !fix) { console.error('usage: hippo errors add "<error text>" --fix "<what fixed it>"'); process.exit(2); }
    try { console.log(add(P, words.join(" "), fix) ? "added to known-errors.md" : "already listed"); }
    catch (e) { console.error(e.message); process.exit(2); }
  } else if (cmd === "match") {
    if (!words.length && process.stdin.isTTY) { console.error("usage: hippo errors match <text>  (or pipe the output: some-command 2>&1 | hippo errors match -)"); process.exit(2); }
    const text = words[0] === "-" || !words.length ? fs.readFileSync(0, "utf8") : words.join(" ");
    const m = match(P, text);
    console.log(m ? `matches line ${m.line} (coverage ${m.coverage}): ${m.error}\n  fix: ${m.fix}` : "no known error matches");
    process.exitCode = m ? 0 : 1;
  } else if (cmd === "check") {
    const all = read(P), risky = all.filter((k) => k.unsafe);
    const bad = fs.existsSync(P.knownErrors) ? fs.readFileSync(P.knownErrors, "utf8").split(/\r?\n/).filter((l) => /^- /.test(l) && !LINE.test(l)).length : 0;
    console.log(`${all.length - risky.length} usable line(s)${bad ? `, ${bad} line(s) not in the "- error: ... | fix: ..." form` : ""}`);
    for (const k of risky) console.log(`line ${k.line} is never shown to Claude: it looks like a secret or an instruction. Edit or remove it.`);
    process.exitCode = bad || risky.length ? 1 : 0;
  } else { console.error("usage: hippo errors list | add <error> --fix <fix> | match <text|-> | check"); process.exit(2); }
}
module.exports = { signature, read, match, add, setFix, key, run, clean, looksLikeError, LINE, HEADER };
if (require.main === module) run(process.argv.slice(2));
