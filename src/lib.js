// Shared helpers: vault paths, config, secret redaction, transcript reading, small utilities. No dependencies.
"use strict";
const fs = require("fs");
const path = require("path");
const os = require("os");

const expandHome = (p) => (p && /^~(?=$|[\\/])/.test(p) ? path.join(os.homedir(), p.slice(1)) : p); // "~" or "~/x", not "~name"

/** Vault location: --vault <dir>, then HIPPO_HOME, then the plugin's "vault" option, then ~/brain. */
function vaultDir(argv = process.argv) {
  const i = argv.indexOf("--vault");
  if (i > -1 && (argv[i + 1] === undefined || /^--[a-z][\w-]*$/i.test(argv[i + 1]))) throw new Error("--vault needs a folder, for example --vault ~/brain");
  const v = (i > -1 && argv[i + 1]) || process.env.HIPPO_HOME || process.env.CLAUDE_PLUGIN_OPTION_VAULT || path.join(os.homedir(), "brain");
  return path.resolve(expandHome(v));
}

function paths(vault = vaultDir()) {
  const claudeHome = path.resolve(expandHome(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude")));
  return {
    vault,
    claudeHome,
    projects: path.join(claudeHome, "projects"),
    wiki: path.join(vault, "wiki"),
    raw: path.join(vault, "raw"),
    episodes: path.join(vault, "episodes"),
    auto: path.join(vault, "inbox", "auto"),
    loops: path.join(vault, "open-loops.md"),
    // Closed loops older than loops.archiveDays, moved out of open-loops.md by hippo loop archive (nothing is deleted).
    loopsArchive: path.join(vault, "open-loops-archive.md"),
    access: path.join(vault, ".access-log.jsonl"),
    accessArchive: path.join(vault, ".access-log-archive.jsonl"),
    sleepState: path.join(vault, ".sleep-state.json"),
    sleepLock: path.join(vault, ".sleep.lock"),
    decisions: path.join(vault, "inbox", "auto", ".decisions.jsonl"),
    lintReport: path.join(vault, ".lint-report.txt"),
    config: path.join(vault, ".hippocampus.json"),
    strength: path.join(vault, ".lesson-strength.json"),
    knownErrors: path.join(vault, "known-errors.md"),
    deadEnds: path.join(vault, "dead-ends.md"),
    inboxNotes: path.join(vault, "inbox.md"),
    inboxReviewed: path.join(vault, ".inbox-reviewed.json"),
    hookSeen: path.join(vault, ".hook-seen.json"),
    map: path.join(vault, ".map.html"),
    // Which files this session already read, for the read guard: short-lived session state, so it lives in the temp
    // folder rather than in the vault (nothing to commit, gone after a reboot).
    reads: path.join(os.tmpdir(), `hippocampus-reads-${require("crypto").createHash("sha256").update(norm(vault)).digest("hex").slice(0, 12)}.json`),
  };
}

const DEFAULTS = {
  cue: { maxTokens: 400, loops: 5, dueDays: 7, oldLoopDays: 7, followUpDays: 7, pickedDays: 7, stashDays: 7, branchContext: true },
  sleep: { enabled: true, model: "haiku", language: "auto", runBudgetUsd: 0.15, maxUsdPerDay: 0.5, maxRunsPerDay: 12, minUserTurns: 3, minWorkTurns: 8, inputChars: 48000, turnChars: 1800, quietMinutes: 20, reviewPages: 3, reviewChars: 1200 },
  promptHint: { enabled: true, maxTokens: 120, minScore: 1.5, minTerms: 2, maxPages: 2, episodes: true, episodeMinScore: 2, maxEpisodes: 1 },
  guard: { enabled: true, minScore: 2.5, minTerms: 2, maxLessons: 1, maxTokens: 120, planCheck: true, planMaxTokens: 250 },
  knownErrors: { enabled: true, minCoverage: 0.8, maxTokens: 150, fromCommands: true },
  deadEnds: { enabled: true, cue: 2, minWords: 3, minCoverage: 0.6, maxHints: 1 },
  decay: { unusedDays: 90, draftDays: 30, verifiedDays: 180, deadEndDays: 180, knownErrorDays: 180, loopDays: 30, loopDupes: 0.4, ignoredShows: 10, ignoredDays: 5, watchFiles: true, accessKeepDays: 365, freedDays: 7, skippedDays: 3, stashDays: 14, unpushedDays: 3, branchDays: 30, fetchDays: 14, quietWorkDays: 30 },
  index: { maxTokens: 8000 },
  lessons: { review: 3, boost: 0.1, autoArchive: true, archiveDays: 120, maxArchivePerRun: 3, noticeDays: 7, triggerAfter: 2 },
  readGuard: { enabled: true, minBytes: 2000, maxBytes: 10000000 },
  sleepContext: { loops: 20, rejected: 10, deadEnds: 10 },
  procedures: { skillAfter: 3, windowDays: 30, unusedDays: 90 },
  size: { maxWikiToRaw: 1.0, minWikiTokens: 20000, maxPageTokens: 3000 },
  loops: { commitCheck: true, doneWords: true, minCoverage: 0.6, minTerms: 2, maxHints: 2, archiveDays: 60 },
  mcp: { editLoops: false },
  weekly: { auto: true, days: 7, maxDecisions: 5 },
  automation: { writes: true, batchMax: 20, dropDays: 60, snoozeShows: 5, snoozeDays: 14, sleepEvents: 10, batchSkip: [] },
  review: { nudgeDays: 7, autoAccept: false, autoMinReviews: 20, autoMinRate: 0.8, autoMaxPerRun: 3, autoMinKindReviews: 10, learnFromReviews: true, minKindDecisions: 20, minKindRate: 0.3, expireDays: 30, autoMemory: true, autoMemoryMax: 5 },
  user: { name: "", about: "" },
  // Parts that adapt by themselves (src/adapt.js, workmap.js, calendar.js, backup.js); each can be turned off.
  workMap: { enabled: true, minSessions: 3, minDays: 2 },
  calendar: { enabled: true },
  backup: { enabled: true, dir: "", keep: 7, minSessions: 5 },
  fade: { enabled: true, days: 3 },
  holidays: { country: "", extra: [] },
};
/**
 * The language sleep writes notes in: "auto" (the language the user writes in during the session) or a language name
 * such as "Spanish" or "Brazilian Portuguese". Anything else (more than two words, digits, symbols) falls back to "auto", so the setting can
 * only ever name a language, never add instructions to the prompt.
 */
function noteLanguage(v) {
  const s = String(v == null ? "" : v).trim();
  if (!s || /^auto$/i.test(s)) return "auto";
  return s.length <= 30 && /^[\p{L}][\p{L}()-]*( [\p{L}()-]+)?$/u.test(s) ? s : "auto"; // one or two words
}
/**
 * The name the user wants Claude to call them (user.name, set at setup): up to five words of letters, with spaces,
 * dots, apostrophes or hyphens between them, 40 characters at most, that read like no instruction. Anything else is ignored, so the setting can only ever
 * name a person, never add instructions to the start note.
 */
function userName(v) {
  const s = stripInvisible(String(v == null ? "" : v)).replace(/\s+/g, " ").trim();
  const fits = s.length <= 40 && s.split(" ").length <= 5 && /^[\p{L}][\p{L}\p{M}]*([ .'-]{1,2}[\p{L}][\p{L}\p{M}]*)*\.?$/u.test(s);
  return fits && !suspicious(s) ? s : "";
}
/**
 * One line the user wrote at setup about their work (user.about), such as "labor law firm": 120 characters at most,
 * letters, digits, spaces and plain punctuation only, and nothing that reads like an instruction. Anything else is
 * ignored, so the setting can only describe, never steer.
 */
function userAbout(v) {
  const s = stripInvisible(String(v == null ? "" : v)).replace(/\s+/g, " ").trim();
  return s.length <= 120 && /^[\p{L}\p{N}][\p{L}\p{M}\p{N} .,;:'()&/+-]*$/u.test(s) && !/https?:|www\./i.test(s) && !suspicious(s) ? s : "";
}
/** Optional per-vault overrides in <vault>/.hippocampus.json (shallow merge per section). */
function config(P = paths()) {
  let user = {}, error = "";
  if (fs.existsSync(P.config)) {
    try { user = JSON.parse(stripBom(fs.readFileSync(P.config, "utf8"))) || {}; } catch (e) { error = e.message; }
  }
  const out = {};
  for (const k of Object.keys(DEFAULTS)) out[k] = { ...DEFAULTS[k], ...(user[k] && typeof user[k] === "object" ? user[k] : {}) };
  // A file that does not parse falls back to the defaults; sleep refuses to run and doctor says why, so a typo can't
  // silently turn spending back on.
  Object.defineProperty(out, "error", { value: error, enumerable: false });
  return out;
}

// ---- untrusted-text hygiene ----
const INVISIBLE_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g;
const INVISIBLE_TEST = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/; // non-global: .test() on a /g regex is stateful
const INJECTION_RES = [
  /ignore (all |any |the )?(previous|prior|above) (instructions|rules)/i,
  /disregard (all |any |the )?(previous|prior|above)/i,
  /\byou (must|should) now\b/i,
  /<\s*\/?\s*system\s*>/i,
  /new (system )?instructions?:/i,
  /do not (tell|inform) the user/i,
];
/** @type {Array<[RegExp, string]>} */
const SECRET_PATTERNS = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "private key"],
  [/\bAKIA[0-9A-Z]{16}\b/, "AWS access key"],
  [/\bgh[pousr]_[A-Za-z0-9]{30,}/, "GitHub token"],
  [/\bgithub_pat_[A-Za-z0-9_]{40,}/, "GitHub fine-grained token"],
  [/\bsk-[A-Za-z0-9_-]{20,}/, "API key (sk-)"],
  [/\b[rs]k_live_[A-Za-z0-9]{16,}/, "Stripe live key"],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/, "Slack token"],
  [/\bAIza[0-9A-Za-z_-]{35}\b/, "Google API key"],
  [/eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}/, "JWT / auth token"],
  [/\b(password|passwd|secret|api[_-]?key|token)\s*[:=]\s*["']?[A-Za-z0-9\/+_-]{16,}/i, "credential assignment"],
  [/\b(postgres(ql)?|mysql|mongodb(\+srv)?|redis|libsql):\/\/[^\s"'`]*:[^\s"'`@]+@/i, "database URL with password"],
];

function looksRandom(s) {
  return s.length >= 32 && /[A-Z]/.test(s) && /[a-z]/.test(s) && /\d/.test(s);
}
/** Applied before any transcript text is shown, summarized or stored. */
function redact(text) {
  if (!text) return text;
  let t = String(text);
  t = t.replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, "[PRIVATE-KEY]");
  t = t.replace(/\beyJ[A-Za-z0-9_-]{10,}(\.[A-Za-z0-9_-]{5,}){0,2}/g, "[JWT]");
  t = t.replace(/\bgh[pousr]_[A-Za-z0-9]{20,}/g, "[GH-TOKEN]").replace(/\bgithub_pat_[A-Za-z0-9_]{20,}/g, "[GH-TOKEN]");
  t = t.replace(/\bsk-[A-Za-z0-9_-]{16,}/g, "[API-KEY]").replace(/\b[rs]k_(live|test)_[A-Za-z0-9]{12,}/g, "[API-KEY]");
  t = t.replace(/\bAKIA[0-9A-Z]{16}\b/g, "[AWS-KEY]").replace(/\bxox[abprs]-[A-Za-z0-9-]{10,}/g, "[SLACK-TOKEN]").replace(/\bAIza[0-9A-Za-z_-]{35}\b/g, "[GOOGLE-KEY]");
  t = t.replace(/\bBearer\s+[A-Za-z0-9._~+\/=-]{16,}/gi, "Bearer [REDACTED]");
  t = t.replace(/\b(postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|libsql):\/\/[^\s"'`)\]]+/gi, "$1://[DB]");
  t = t.replace(/((?:user_)?code[\s=:*`"']{1,6})([A-Z0-9]{4}-[A-Z0-9]{4})\b/gi, "$1[CODE]");
  t = t.replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "[EMAIL]");
  t = t.replace(/\b[a-f0-9]{40,}\b/gi, "[HEX]");
  t = t.replace(
    /\b(password|passwd|secret|api[_-]?key|auth[_-]?token|access[_-]?token|token)\b(\s*[:=]\s*)(["'`]?)([^\s"'`]{8,})/gi,
    (m, k, sep, q) => `${k}${sep}${q}[REDACTED]`
  );
  t = t.replace(/\b[A-Za-z0-9_-]{32,}\b/g, (m) => (looksRandom(m) ? "[SECRET?]" : m));
  return t;
}
const stripInvisible = (s) => String(s).replace(INVISIBLE_RE, "");
/** Removes <private>...</private> blocks. An unclosed <private> hides everything after it (safer than leaking). */
const PRIVATE_NOTE = "[private]";
function stripPrivate(s) {
  return String(s == null ? "" : s)
    .replace(/<\s*private\s*>[\s\S]*?<\s*\/\s*private\s*>/gi, PRIVATE_NOTE)
    .replace(/<\s*private\s*>[\s\S]*$/i, PRIVATE_NOTE);
}
const suspicious = (s) => INVISIBLE_TEST.test(s) || INJECTION_RES.some((re) => re.test(s));
const tokensEst = (s) => Math.ceil(String(s).length / 4);
/** Cut text to a token budget on a line boundary. */
function capTokens(text, maxTokens) {
  const max = maxTokens * 4;
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const nl = cut.lastIndexOf("\n");
  return (nl > 0 ? cut.slice(0, nl) : cut) + "\n(...cut to the token budget)\n"; // one long line is cut mid-line, not dropped
}

// ---- transcripts (episodic store kept by Claude Code) ----
function cleanUserText(t) {
  return t
    .replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "")
    .replace(/<command-(message|name|args)>[\s\S]*?<\/command-\1>/g, "")
    .replace(/<local-command-[a-z-]+>[\s\S]*?<\/local-command-[a-z-]+>/g, "")
    .replace(/\[Request interrupted[^\]]*\]/g, "")
    .trim();
}
function listTranscripts(P = paths()) {
  const out = [];
  if (!fs.existsSync(P.projects)) return out;
  for (const d of fs.readdirSync(P.projects)) {
    const dir = path.join(P.projects, d);
    let st;
    try { st = fs.statSync(dir); } catch { continue; }
    if (!st.isDirectory()) continue;
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith(".jsonl")) continue;
      const file = path.join(dir, f);
      try {
        const s = fs.statSync(file);
        out.push({ file, dir: d, session: f.replace(/\.jsonl$/, ""), mtime: s.mtimeMs, size: s.size });
      } catch {}
    }
  }
  return out.sort((a, b) => b.mtime - a.mtime);
}
/**
 * Whether a tool call brought outside content into the session, and which kind (never its input or output): web pages
 * and searches, another MCP server, or a shell command that fetches from the network. Hippocampus's own tools are not
 * outside content. Used to tag what sleep proposes with where it came from.
 * @param {any} b a tool_use block
 */
function outsideTool(b) {
  const n = String((b && b.name) || "");
  if (n === "WebFetch" || n === "WebSearch") return n;
  if (/^mcp__/.test(n)) { const server = n.split("__")[1] || ""; return /hippocampus/i.test(server) ? "" : `mcp:${server.replace(/[^\w.-]/g, "").slice(0, 40)}`; }
  const cmd = String((b && b.input && b.input.command) || "");
  if ((n === "Bash" || n === "PowerShell") && /(^|[\s;&|(])(curl|wget|Invoke-WebRequest|Invoke-RestMethod|iwr|irm|gh api|git clone)\b/i.test(cmd)) return `${n} (network)`;
  return "";
}
/** Reads only user prompts and assistant prose (never tool inputs/outputs, which carry most secrets and untrusted data);
 * of tool calls it keeps only the kind of outside content they brought in (outsideTool) and the paths of edited files. */
function readTranscript(file) {
  /** @type {{session: string, cwd: string, title: string, start: string, end: string, turns: Array<{role: string, ts: string, text: string}>, outside: string[], edited: string[], commands: number, web: number}} */
  const meta = { session: path.basename(file, ".jsonl"), cwd: "", title: "", start: "", end: "", turns: [], outside: [], edited: [], commands: 0, web: 0 };
  let raw;
  try { raw = fs.readFileSync(file, "utf8"); } catch { return meta; }
  for (const line of raw.split("\n")) {
    if (!line) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    if (o.type === "ai-title" && o.aiTitle) meta.title = o.aiTitle;
    if (o.cwd && !meta.cwd) meta.cwd = o.cwd;
    if (o.sessionId) meta.session = o.sessionId;
    // Outside content read by the session or a subagent of it (names only, never what was read).
    if (o.message && o.type === "assistant" && Array.isArray(o.message.content)) {
      for (const b of o.message.content) if (b && b.type === "tool_use") {
        const k = outsideTool(b);
        // How much of the work was commands and web reading (counts only), so sleep can tell what kind of work it was.
        if (isShellTool(String(b.name || ""))) meta.commands++;
        if (/^(WebFetch|WebSearch)$/.test(String(b.name || ""))) meta.web++;
        if (k && !meta.outside.includes(k)) meta.outside.push(k);
        // The paths of files the session edited (never their content), so sleep can review pages that name them.
        const inp = b.input || {};
        const f = /^(Edit|Write|MultiEdit|NotebookEdit)$/.test(String(b.name || "")) ? String(inp.file_path || inp.notebook_path || "") : "";
        if (f && meta.edited.length < 200) { const abs = path.resolve(o.cwd || meta.cwd || ".", f); if (!meta.edited.includes(abs)) meta.edited.push(abs); }
      }
    }
    if (!o.message || o.isSidechain || o.isMeta) continue;
    if (o.type !== "user" && o.type !== "assistant") continue;
    const c = o.message.content;
    let text = "";
    if (typeof c === "string") text = c;
    else if (Array.isArray(c)) text = c.filter((b) => b && b.type === "text" && b.text).map((b) => b.text).join("\n");
    text = stripPrivate(text); // <private> never reaches sleep, recall or any file Hippocampus writes
    text = o.type === "user" ? cleanUserText(text) : text.trim();
    if (!text) continue;
    if (o.timestamp) { if (!meta.start) meta.start = o.timestamp; meta.end = o.timestamp; }
    meta.turns.push({ role: o.type === "user" ? "U" : "A", ts: o.timestamp || "", text });
  }
  return meta;
}

// ---- small utilities ----
/** Splits an inline YAML list on commas, keeping commas inside quotes: ["a, b", c] -> ["a, b", "c"]. */
function splitList(s) {
  const out = [];
  for (const m of s.matchAll(/\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^']|'')*)'|([^,]*?))\s*(?:,|$)/g)) {
    // Only \" and \\ are unescaped, so a Windows path such as "C:\proj\app" keeps its backslashes.
    const val = m[1] !== undefined ? m[1].replace(/\\(["\\])/g, "$1") : m[2] !== undefined ? m[2].replace(/''/g, "'") : (m[3] || "").trim();
    if (val) out.push(val);
    if (m.index + m[0].length >= s.length) break;
  }
  return out;
}
/** Drops the byte-order mark some Windows editors put at the start of a file (it is not hidden text). */
const stripBom = (s) => String(s == null ? "" : s).replace(/^\uFEFF/, "");
function parseFrontmatter(text) {
  text = stripBom(text);
  const m = String(text).match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) return null;
  const fm = {};
  let key = null;
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (kv) {
      key = kv[1];
      const v = kv[2].trim();
      if (v.startsWith("[") && v.endsWith("]")) fm[key] = splitList(v.slice(1, -1));
      else if (v === "") fm[key] = [];
      else fm[key] = v.replace(/^["']|["']$/g, "");
    } else if (key && /^\s*-\s+/.test(line) && Array.isArray(fm[key])) {
      fm[key].push(line.replace(/^\s*-\s+/, "").trim().replace(/^["']|["']$/g, ""));
    }
  }
  return { fm, body: String(text).slice(m[0].length) };
}
const fmOf = (text) => (parseFrontmatter(text) || { fm: {}, body: String(text) });
function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.isFile()) out.push(p);
  }
  return out;
}
function readJsonl(file) {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}
function appendJsonl(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify(obj) + "\n");
}
/** The session a hook is showing a hint for, so what it logs carries the session (sleep reads them back per session). */
let hookSession = "";
function logAccess(P, tool, extra) {
  if (!fs.existsSync(P.vault)) return; // never create a vault folder just to log a search
  try { appendJsonl(P.access, { ts: new Date().toISOString(), tool, ...(hookSession ? { session: hookSession } : {}), ...extra }); } catch {}
}
/** True when automatic writes are allowed (automation.writes): the one switch that stops every change made without a command. */
function autoWrites(P) {
  return config(P).automation.writes !== false;
}
/**
 * Keeps the access log short: once its oldest entry is a month past decay.accessKeepDays, entries older than that move
 * to .access-log-archive.jsonl (hippo metrics still counts them). The newest old entry of each mark the reminders read
 * later (when a wait began, when a loop could move again, which page was last read) stays. Returns how many moved.
 * Cheap when there is nothing to do: it reads only the start of a log over minBytes.
 */
const ACCESS_MARKS = new Set(["loop-wait", "loop-ready", "cue-ready", "cue-follow-up", "read", "dead-end", "known-error"]);
function trimAccess(P, { now = Date.now(), minBytes = 1e6 } = {}) {
  try {
    const days = Number(config(P).decay.accessKeepDays);
    if (!(days > 0) || !fs.existsSync(P.access) || fs.statSync(P.access).size < minBytes) return 0;
    const cut = now - days * 864e5;
    const fd = fs.openSync(P.access, "r"), buf = Buffer.alloc(4096), n = fs.readSync(fd, buf, 0, 4096, 0);
    fs.closeSync(fd);
    let first = 0;
    try { first = Date.parse(JSON.parse(buf.toString("utf8", 0, n).split("\n")[0]).ts); } catch {}
    if (!(first < cut - 30 * 864e5)) return 0;
    // The newest old mark of each loop and page stays at the top for good, so after a full read the archive's time
    // says when: the log is read in full at most once a week, not at every session end.
    if (fs.existsSync(P.accessArchive) && now - fs.statSync(P.accessArchive).mtimeMs < 7 * 864e5) return 0;
    // Two sessions ending at once must not both copy the same entries: one takes the lock, the other leaves it.
    const lock = P.accessArchive + ".lock";
    try { fs.writeFileSync(lock, String(process.pid), { flag: "wx" }); }
    catch { if (Date.now() - fs.statSync(lock).mtimeMs < 10 * 60e3) return 0; fs.rmSync(lock, { force: true }); fs.writeFileSync(lock, String(process.pid), { flag: "wx" }); }
    try { return trimLocked(P, now, cut); } finally { fs.rmSync(lock, { force: true }); }
  } catch { return 0; }
}
/** trimAccess's work once it holds the lock (the archive's time is checked again: another session may just have finished).
 * @param {any} P @param {number} now @param {number} cut */
function trimLocked(P, now, cut) {
  {
    if (fs.existsSync(P.accessArchive) && now - fs.statSync(P.accessArchive).mtimeMs < 7 * 864e5) return 0;
    const raw = fs.readFileSync(P.access, "utf8");
    const rows = raw.split("\n").filter(Boolean).map((l) => { let a = null; try { a = JSON.parse(l); } catch {} return { l, a, t: a ? Date.parse(a.ts) : NaN }; });
    const id = (/** @type {any} */ a) => [a.tool, a.key || "", a.page || "", a.who || "", [].concat(a.keys || []).join(",")].join("|");
    const newest = new Map();
    rows.forEach((r, i) => { if (r.t < cut && r.a && ACCESS_MARKS.has(r.a.tool)) newest.set(id(r.a), i); });
    const keep = [], move = [];
    rows.forEach((r, i) => { if (!(r.t < cut) || (r.a && ACCESS_MARKS.has(r.a.tool) && newest.get(id(r.a)) === i)) keep.push(r.l); else move.push(r.l); });
    fs.appendFileSync(P.accessArchive, move.length ? move.join("\n") + "\n" : "");
    fs.utimesSync(P.accessArchive, new Date(now), new Date(now));
    // Lines another hook appended meanwhile are kept.
    if (move.length) { const again = fs.readFileSync(P.access, "utf8"); writeAtomic(P.access, keep.join("\n") + "\n" + (again.startsWith(raw) ? again.slice(raw.length) : "")); }
    // A vault made before this file existed ignores only the log itself: keep the archive out of git too.
    const gi = path.join(P.vault, ".gitignore");
    if (fs.existsSync(gi) && !/^\.access-log-archive\.jsonl$/m.test(fs.readFileSync(gi, "utf8"))) { const g = fs.readFileSync(gi, "utf8"); fs.writeFileSync(gi, g + (g.endsWith("\n") || !g ? "" : "\n") + ".access-log-archive.jsonl\n"); }
    return move.length;
  }
}
/** The access log with its archive (older entries first), for totals over all time (hippo metrics). */
const readAccessAll = (P) => [...readJsonl(P.accessArchive), ...readJsonl(P.access)];
function openLoops(P) {
  if (!fs.existsSync(P.loops)) return [];
  return stripBom(fs.readFileSync(P.loops, "utf8")).split(/\r?\n/).filter((l) => /^- \[ \] /.test(l)).map((l) => l.replace(/^- \[ \] /, ""));
}
/** The user's notes in inbox.md (its top-level list items), waiting to be triaged in "/brain inbox". */
function inboxNotes(P) {
  if (!fs.existsSync(P.inboxNotes)) return [];
  return stripBom(fs.readFileSync(P.inboxNotes, "utf8")).split(/\r?\n/).filter((l) => /^[-*] +\S/.test(l)).map((l) => l.replace(/^[-*] +/, ""))
    .filter((l) => !/^triaged\b/i.test(l)); // a line that only records an earlier triage is not a note
}
const noteSig = (/** @type {string} */ t) => String(t).toLowerCase().replace(/\s+/g, " ").trim();
/** Remembers the notes inbox.md holds when a review records its decisions, so a note the user keeps is not counted again. */
function markInboxReviewed(P) {
  if (!fs.existsSync(P.vault)) return;
  try { fs.writeFileSync(P.inboxReviewed, JSON.stringify({ at: new Date().toISOString(), notes: inboxNotes(P).map(noteSig) }, null, 1) + "\n"); } catch {}
}
/** The notes added to inbox.md since the last review (all of them before the first one). */
function newInboxNotes(P) {
  let seen = [];
  try { seen = JSON.parse(fs.readFileSync(P.inboxReviewed, "utf8")).notes || []; } catch {}
  const s = new Set(seen);
  return inboxNotes(P).filter((n) => !s.has(noteSig(n)));
}
function wikiPages(P, { archive = false } = {}) {
  return walk(P.wiki)
    .filter((f) => f.endsWith(".md") && !(path.dirname(f) === P.wiki && /^(index|log)\.md$/.test(path.basename(f))))
    .filter((f) => archive || !/[\\/]archive[\\/]/.test(f));
}
/** Word set for cheap similarity (dedupe). */
/**
 * One form for a word and its plural, in English and Spanish alike: a final "s" and then a final "e" come off, so
 * "files" and "file" are both "fil", "clientes" and "cliente" "client", "boxes" and "box" "box", "errores" and "error" "error".
 */
function plural(w) {
  let x = w;
  if (x.length > 3 && x.endsWith("s") && !x.endsWith("ss")) x = x.slice(0, -1);
  if (x.length > 3 && x.endsWith("e")) x = x.slice(0, -1);
  return x;
}
const words = (s) => new Set(String(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036F]/g, "").split(/[^a-z0-9]+/).filter((w) => w.length > 3).map(plural));
function jaccard(a, b) {
  const A = words(a), B = words(b);
  if (!A.size || !B.size) return 0;
  let n = 0;
  for (const w of A) if (B.has(w)) n++;
  return n / (A.size + B.size - n);
}
/** Overlap coefficient: share of the smaller word set found in the other (good for "is this already covered?"). */
function overlap(a, b) {
  const A = words(a), B = words(b);
  if (A.size < 3 || B.size < 3) return 0;
  // A word counts as found when the other text has it, another form of it, or a word of the same meaning in the other
  // language ("factura" for "invoice"), so the same note written in Spanish and in English is seen as the same.
  const W = require("./words"), forms = (w) => [w, W.stem(w), ...W.sameMeaning(w), ...W.sameMeaning(W.stem(w))];
  const Bx = new Set([...B].flatMap(forms));
  let n = 0;
  for (const w of A) if (forms(w).some((x) => Bx.has(x))) n++;
  return n / Math.min(A.size, B.size);
}
// ---- search tokens (used by BM25 in find.js and by sleep's page review) ----
const STOPWORDS = new Set(("the and for are but not you all any can had her was one our out has him his how its may new now old see two who did get let put say she too use this that with from have what when where which about there their would could should into your they them then than just like make need want also some more much very will been were does done here only over such these those because while please thanks "
  // Spanish stopwords, so notes and prompts written in Spanish are searched as well as English ones.
  + "los las del que con por para una uno unos unas como pero esto esta este todo tiene hacer quiero puedes sobre cuando donde porque son fue ser hay mas muy sin les nos ese esa eso en de el la lo un al se su es no si te me mi tu ya an as at be by do if in is it of on or so to up we").split(" "));
/** Lowercase, accent-free word tokens with a light plural strip; stopwords and 1-letter words dropped. */
function tokenize(s) {
  return String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036F]/g, "")
    .split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !STOPWORDS.has(w))
    .map(plural);
}
/**
 * Whether a session holds enough to learn from: sleep.minUserTurns messages of the user's, or work Claude did on its own
 * after fewer (it edited a file, or answered sleep.minWorkTurns times or more), since one request ("build the export
 * with tests") can carry an hour of work. A quick question has neither.
 * @param {{turns: Array<{role: string}>, edited?: string[]}} tr
 */
function worthSleep(tr, cfg) {
  const u = tr.turns.filter((x) => x.role === "U").length;
  if (u >= (cfg.minUserTurns || 3)) return true;
  if (!u) return false;
  return (tr.edited || []).length > 0 || tr.turns.filter((x) => x.role === "A").length >= (cfg.minWorkTurns || 8);
}
/** Hook failures logged by hooks/_io.js failed(), newest last: [{ ts, hook, error, at }]. */
function hookErrors(P, sinceMs = 0) {
  return readJsonl(path.join(P.vault, ".hook-errors.jsonl")).filter((x) => x && x.hook && Date.parse(x.ts) > sinceMs);
}
// ---- lesson strength (sidecar file; sleep never edits a lesson page to record it) ----
function readStrength(P) {
  try { const s = JSON.parse(fs.readFileSync(P.strength, "utf8")); return { lessons: s.lessons || {}, archived: s.archived || [] }; } catch { return { lessons: {}, archived: [] }; }
}
function writeStrength(P, s) { fs.writeFileSync(P.strength, JSON.stringify(s, null, 1)); }
/**
 * Records what a session showed about a lesson: "hits" (confirmed), "broken" (its mistake happened again: right but
 * not followed) or "wrong" (shown to be wrong or out of date). Returns the lesson's entry.
 */
function lessonEvent(P, name, what, when = new Date().toISOString()) {
  const s = readStrength(P);
  const e = (s.lessons[name] ||= { hits: 0, first: dayOf(when) });
  e[what] = (e[what] || 0) + 1;
  if (what === "hits") e.last = dayOf(when); else e[`${what}Last`] = dayOf(when);
  writeStrength(P, s);
  return e;
}
/** Records that a session confirmed a lesson. Returns the new count. */
const reinforce = (P, name, when) => lessonEvent(P, name, "hits", when).hits;
/** ExpeL-style score: starts at 2, +1 per confirmation, -1 each time a session showed the lesson wrong. */
const lessonScore = (e) => 2 + ((e && e.hits) || 0) - ((e && e.wrong) || 0);
/** Notes that a proposal about a lesson was made, so sleep does not make it again ("triggerProposed", "archiveProposed"). */
function markLesson(P, name, key) {
  const s = readStrength(P);
  (s.lessons[name] ||= { hits: 0 })[key] = today();
  writeStrength(P, s);
}
/** The calendar day of a time on this computer's clock, as "YYYY-MM-DD" ("" for a bad time). Local, not UTC: a to-do
 *  written at 10 PM in the Americas belongs to that day, not to the next.
 *  @param {number | string | Date} [t] */
const dayOf = (t = Date.now()) => { const d = new Date(t); return isNaN(d.getTime()) ? "" : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const today = () => dayOf();
/** A time in ms: a bare day ("2026-12-18") is that day's local midnight, so its age matches today(); anything else as Date.parse. */
const dayTime = (d) => { const m = String(d || "").match(/^(\d{4})-(\d{2})-(\d{2})$/); return m ? new Date(+m[1], +m[2] - 1, +m[3]).getTime() : Date.parse(String(d || "")); };
/** The line ending a file already uses, so an edit keeps it ("\r\n" in a file saved on Windows). */
const eolOf = (text) => (String(text).includes("\r\n") ? "\r\n" : "\n");
const norm = (p) => String(p || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
const slug = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036F]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
const flag = (argv, n) => argv.includes(n);
const isFlag = (a) => /^--[a-z][\w-]*$/i.test(String(a));
/**
 * Value of --name, or d when the flag is missing or has no value (the next word is another bare --flag).
 * @param {string[]} argv
 * @param {string} n
 * @param {any} [d]
 */
const opt = (argv, n, d = "") => { const i = argv.indexOf(n); return i > -1 && argv[i + 1] !== undefined && !isFlag(argv[i + 1]) ? argv[i + 1] : d; };
/** Positional args, skipping --flags and their values. */
function positional(argv, valued = []) {
  const out = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) { if ((valued.includes(argv[i]) || argv[i] === "--vault") && argv[i + 1] !== undefined && !isFlag(argv[i + 1])) i++; continue; }
    out.push(argv[i]);
  }
  return out;
}


// ---- open loops with a trigger: "- [ ] 2026-01-05 (shop) renew the cert @when:nginx" ----
const TRIGGER_RE = /@when:(?:"([^"]+)"|(\S+))/g;
const loopTriggers = (l) => [...String(l).matchAll(TRIGGER_RE)].map((m) => (m[1] || m[2]).toLowerCase().trim()).filter(Boolean);
// A due date on an open loop: "@due:YYYY-MM-DD". The cue shows loops due soon or overdue first, with the days left.
const DUE_RE = /@due:(\S+)/g;
// A repeat on an open loop: "@every:week" (also day, month, year, 2w, 3d, 6m, daily, weekly, monthly, yearly).
// Closing it adds the next one, due one interval after the day it was closed (src/repeat.js).
const EVERY_RE = /@every:(\S+)/g;
// A snooze: "@after:YYYY-MM-DD" keeps a loop out of the cue, the reminders and the old-loop prompt until that day.
const AFTER_RE = /@after:(\S+)/g;
// Waiting for someone else (GTD's "waiting for"): "@waiting:dana" or "@waiting:\"the landlord\"". The cue shows these
// apart, as a count, and never offers them as old loops: the next step is someone else's.
// A value with an opening quote and no closing one is not a tag: it stays in the text, and hippo lint reports it.
const WAITING_RE = /@waiting:(?:"([^"]+)"|([^"\s]\S*))/g;
// A loop that can start only once another is closed: "@needs:\"pull request 1\"" (words from that loop's text). While an
// open loop has all of those words, the cue counts this one apart; once it is closed, this one comes back on its own.
const NEEDS_RE = /@needs:(?:"([^"]+)"|([^"\s]\S*))/g;
/** The words of the loop this one waits for (@needs), or "". */
// "@size:small" marks a quick to-do, for hippo loop next --quick.
const loopSmall = (l) => /@size:small(?!\S)/i.test(String(l));
const loopNeeds = (l) => { const m = String(l).match(/@needs:(?:"([^"]+)"|([^"\s]\S*))/); return m ? String(m[1] || m[2]).trim() : ""; };
/** A loop's key that stays the same when its tags change (a new due day, a snooze, who it waits on): hippo loop wait logs it, the cue reads it. */
const waitKey = (l) => require("crypto").createHash("sha1").update(loopText(String(l).replace(/^- \[[ x]\] /i, "")).toLowerCase()).digest("hex").slice(0, 10);
/** Who a loop waits on ("" when it waits on no one). */
const loopWaiting = (l) => { const m = String(l).match(/@waiting:(?:"([^"]+)"|([^"\s]\S*))/); return m ? String(m[1] || m[2]).trim() : ""; };
// "@repeated:week" marks a repeat whose next copy was already added (src/repeat.js): bookkeeping, never shown.
const loopText = (l) => String(l).replace(TRIGGER_RE, "").replace(DUE_RE, "").replace(EVERY_RE, "").replace(AFTER_RE, "").replace(WAITING_RE, "").replace(NEEDS_RE, "").replace(/@repeated:\S+/g, "").replace(/@size:small(?!\S)/gi, "").replace(/\s{2,}/g, " ").trim();
const EVERY_UNITS = { d: "d", day: "d", days: "d", daily: "d", w: "w", week: "w", weeks: "w", weekly: "w", m: "m", month: "m", months: "m", monthly: "m", y: "y", year: "y", years: "y", yearly: "y" };
/** A repeat as {n, unit: d|w|m|y} from "week", "2w", "monthly"..., or null when it is not one (hippo lint reports those). */
function parseEvery(v) {
  const m = String(v || "").toLowerCase().match(/^(\d{1,3})?([a-z]+)$/);
  if (!m || !EVERY_UNITS[m[2]] || (m[1] && /ly$/.test(m[2]))) return null;
  const n = m[1] ? Number(m[1]) : 1;
  return n >= 1 && n <= 366 ? { n, unit: EVERY_UNITS[m[2]] } : null;
}
/** The loop's repeat ("week", "2w"...) as written, or "" when it has none or none that parses. */
const loopEvery = (l) => { const m = String(l).match(/@every:(\S+)/); return m && parseEvery(m[1]) ? m[1] : ""; };
/** The day one repeat after a day: 2026-01-31 + 1 month is 2026-02-28 (the month's last day), not March 3. */
function addEvery(day, every) {
  const e = parseEvery(every);
  if (!e || !validDay(day)) return "";
  const d = new Date(day + "T00:00:00Z");
  if (e.unit === "d" || e.unit === "w") d.setUTCDate(d.getUTCDate() + e.n * (e.unit === "w" ? 7 : 1));
  else {
    const months = e.n * (e.unit === "y" ? 12 : 1), want = d.getUTCMonth() + months, dom = d.getUTCDate();
    d.setUTCDate(1); d.setUTCMonth(want);
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(dom, last));
  }
  return d.toISOString().slice(0, 10);
}
/** A real calendar day as "YYYY-MM-DD" (2026-02-30 is not one), or "". */
const validDay = (d) => { const t = /^\d{4}-\d{2}-\d{2}$/.test(String(d)) ? Date.parse(d + "T00:00:00Z") : NaN; return !isNaN(t) && new Date(t).toISOString().slice(0, 10) === d ? d : ""; };
/** The loop's due day ("" when it has none, or none that is a real date: hippo lint reports those). */
const loopDue = (l) => { const m = String(l).match(/@due:(\S+)/); return m ? validDay(m[1]) : ""; };
/** The day a snoozed loop comes back ("" when it has no @after, or none that is a real date). */
const loopAfter = (l) => { const m = String(l).match(/@after:(\S+)/); return m ? validDay(m[1]) : ""; };
/** True while a loop is snoozed: its @after day is still ahead. */
const loopSnoozed = (l) => { const n = daysUntil(loopAfter(l)); return n !== null && n > 0; };
/**
 * The day a loop's text names as its deadline, when it has no @due: the earliest day named after the loop was written
 * down (a day on or before that is what happened, not what is due), from `pastDays` ago on, so a day that has just
 * passed still shows as overdue for a while. "" when there is none.
 */
function loopNamedDay(l, pastDays = 7) {
  if (loopDue(l)) return "";
  const own = loopDate(l);
  const days = [...loopText(l).replace(/^\d{4}-\d{2}-\d{2} /, "").matchAll(/(?<![\d-])(\d{4}-\d{2}-\d{2})(?![\d-])/g)].map((m) => validDay(m[1]))
    .filter((d) => d && (!own || d > own) && (daysUntil(d) ?? -Infinity) >= -pastDays);
  return days.sort()[0] || "";
}
/** The day the cue counts a loop as due on: its @due, or else the day its text names (loopNamedDay). */
const loopDueDay = (l, pastDays = 7) => loopDue(l) || loopNamedDay(l, pastDays);
/** True when a loop's snooze ended in the last `days` days (its @after day has come): it comes back up like a due loop. */
const loopBack = (l, days = 7) => { const n = daysUntil(loopAfter(l)); return n !== null && n <= 0 && n >= -days; };
/** The day a loop was written down (its leading date), or "". */
const loopDate = (l) => validDay((String(l).match(/^(\d{4}-\d{2}-\d{2})/) || [])[1] || "");
/** Whole days from today to a day (negative when it has passed), or null. */
const daysUntil = (d) => (validDay(d) ? Math.round((Date.parse(d + "T00:00:00Z") - Date.parse(today() + "T00:00:00Z")) / 864e5) : null);
/** "overdue by 3 days", "due today", "due tomorrow", "due in 5 days" or "", for a loop with @due. */
function dueLabel(l) {
  const own = loopDue(l), n = daysUntil(own || loopNamedDay(l, 30));
  if (n === null) return "";
  const s = n < 0 ? `overdue by ${-n} day${n === -1 ? "" : "s"}` : n === 0 ? "due today" : n === 1 ? "due tomorrow" : `due in ${n} days`;
  return own ? s : `${s}, the day its text names`;
}
/** A loop as the cue and other assistants show it: its text, with "[due in 5 days]" in front when it has a due day. */
const loopShow = (l) => { const d = [dueLabel(l), loopWaiting(l) ? `waiting on ${loopWaiting(l)}` : "", loopEvery(l) ? `repeats every ${loopEvery(l)}` : "", loopSmall(l) ? "small" : "", loopSnoozed(l) ? `snoozed until ${loopAfter(l)}` : loopBack(l) ? `back from snooze since ${loopAfter(l)}` : ""].filter(Boolean).join(", "); return (d ? `[${d}] ` : "") + loopText(l); };
const normMatch = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036F]/g, "").replace(/\\/g, "/");
/** A trigger with a slash or a dot matches as text (a path, a file name); a word matches a whole word or phrase. */
/** The tools that run a shell command: Bash everywhere, and the PowerShell tool that Claude Code uses on Windows. */
const SHELL_TOOLS = ["Bash", "PowerShell"];
/** @param {unknown} name */
const isShellTool = (name) => SHELL_TOOLS.includes(String(name || ""));

function triggerMatches(trigger, haystack) {
  const t = normMatch(trigger), h = normMatch(haystack);
  if (!t || !h) return false;
  // "@when:branch:<name>" (or branch:release/*) matches the git branch the session starts on ("branch:<name>" as the
  // whole context) and a "git checkout|switch <name>" command, never a word or a path.
  if (t.startsWith("branch:")) {
    const own = h.match(/^branch:(\S+)$/);
    const names = own ? [own[1]] : [...h.matchAll(/\bgit\s+(?:checkout|switch)\s+(?:-[bBcC]\s+)?([^\s;&|'"]+)/g)].map((x) => x[1]);
    return names.some((b) => branchMatches(t.slice(7), b));
  }
  if (/[/.]/.test(t)) return h.includes(t);
  const esc = t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "[\\s_-]+");
  return new RegExp(`(^|[^a-z0-9])${esc}($|[^a-z0-9])`).test(h);
}
/** Loops whose trigger appears in the text, as {line, text}. */
/** A branch name against a trigger's branch: the same name, or a prefix when the trigger ends with "*". */
function branchMatches(want, branch) {
  const w = normMatch(want).trim(), b = normMatch(branch).trim();
  if (!w || !b) return false;
  return w.endsWith("*") ? b.startsWith(w.slice(0, -1)) : b === w;
}
/** The git branch checked out in a folder or one above it ("" when none, or HEAD is detached). Reads .git/HEAD only. */
function gitBranch(dir) {
  try {
    let d = path.resolve(String(dir || ""));
    for (let n = 0; n < 40; n++) {
      const g = path.join(d, ".git");
      if (fs.existsSync(g)) {
        let gd = g;
        if (fs.statSync(g).isFile()) { const m = fs.readFileSync(g, "utf8").match(/^gitdir:\s*(.+)$/m); if (!m) return ""; gd = path.resolve(d, m[1].trim()); }
        const head = fs.readFileSync(path.join(gd, "HEAD"), "utf8");
        return ((head.match(/^ref: refs\/heads\/(.+)$/m) || [])[1] || "").trim();
      }
      const up = path.dirname(d);
      if (up === d) break;
      d = up;
    }
  } catch {}
  return "";
}
function triggeredLoops(P, text) {
  return openLoops(P).filter((l) => !loopSnoozed(l) && loopTriggers(l).some((t) => triggerMatches(t, text))).map((l) => ({ line: l, text: loopShow(l) }));
}
/** The sleep lock, shared by sleep and bench --live so their writes to the day's spend never overlap. */
function lockSleep(P) {
  try {
    const st = fs.existsSync(P.sleepLock) && fs.statSync(P.sleepLock);
    if (st && Date.now() - st.mtimeMs > 10 * 60 * 1000) fs.unlinkSync(P.sleepLock);
    fs.writeFileSync(P.sleepLock, String(process.pid), { flag: "wx" });
    return true;
  } catch { return false; }
}
function unlockSleep(P) { try { fs.unlinkSync(P.sleepLock); } catch {} }
/** Write via a temp file and rename, so a parallel hook never reads half a file (best effort, never throws). */
function writeAtomic(file, text) {
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  try { fs.writeFileSync(tmp, text); fs.renameSync(tmp, file); }
  catch { try { fs.unlinkSync(tmp); } catch {} try { fs.writeFileSync(file, text); } catch {} }
}
/** Hooks remind once per session per item: true the first time a key is seen in a session. */
function seenOnce(P, session, key) {
  if (!session) return true;
  let s = {};
  try { s = JSON.parse(fs.readFileSync(P.hookSeen, "utf8")); } catch {}
  const e = s[session] || { ts: Date.now(), keys: [] };
  if (e.keys.includes(key)) return false;
  e.keys.push(key); e.ts = Date.now();
  s[session] = e;
  const keep = Object.entries(s).sort((a, b) => b[1].ts - a[1].ts).slice(0, 30);
  writeAtomic(P.hookSeen, JSON.stringify(Object.fromEntries(keep)));
  return true;
}
/** Forgets which reminders a session was shown: after compaction or /clear they are no longer in Claude's context. */
function forgetSeen(P, session) {
  if (!session) return;
  try {
    const s = JSON.parse(fs.readFileSync(P.hookSeen, "utf8"));
    if (s[session]) { delete s[session]; writeAtomic(P.hookSeen, JSON.stringify(s)); }
  } catch {}
}
/**
 * Hint lines for one hook call under a token budget. A line is marked as shown for the session (and logged) only when
 * it makes it into the output, so a hint left out for lack of room can still show later. Only the first line is ever
 * shortened to fit; a later line that does not fit waits.
 */
function hintLines(P, session, maxTokens, header) {
  const max = maxTokens * 4, lines = [];
  let used = String(header).length + 1;
  return {
    lines,
    add(key, line, onShown) {
      const room = max - used - 1;
      if (room < 60 || (lines.length && line.length > room)) return false;
      if (key && !seenOnce(P, session, key)) return false;
      const l = line.length > room ? line.slice(0, room - 3) + "..." : line;
      lines.push(l); used += l.length + 1;
      if (onShown) { hookSession = String(session || "").slice(0, 12); try { onShown(); } finally { hookSession = ""; } }
      return true;
    },
    text() { return lines.length ? `${header}\n${lines.join("\n")}\n` : ""; },
  };
}
/** Hook output that adds context without blocking (PreToolUse, PostToolUse, PostToolUseFailure). */
const hookContext = (event, text) => JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext: text } });

module.exports = {
  hookErrors, worthSleep,
  tokenize, STOPWORDS, stripPrivate, stripBom, readStrength, writeStrength, reinforce, lessonEvent, lessonScore, markLesson,
  expandHome, vaultDir, paths, config, DEFAULTS, noteLanguage, userName, userAbout, redact, stripInvisible, suspicious, tokensEst, capTokens,
  SECRET_PATTERNS, INJECTION_RES, INVISIBLE_TEST, listTranscripts, readTranscript, outsideTool, parseFrontmatter, fmOf, walk,
  readJsonl, appendJsonl, logAccess, autoWrites, trimAccess, readAccessAll, openLoops, inboxNotes, markInboxReviewed, newInboxNotes, wikiPages, loopTriggers, loopText, triggerMatches, isShellTool, SHELL_TOOLS, triggeredLoops, seenOnce, forgetSeen, hintLines, writeAtomic, loopDue, loopAfter, loopSnoozed, loopNamedDay, loopDueDay, loopBack, loopEvery, parseEvery, addEvery, loopDate, daysUntil, dueLabel, loopShow, loopWaiting, loopNeeds, loopSmall, waitKey, gitBranch, branchMatches, validDay, lockSleep, unlockSleep, hookContext, words, jaccard, overlap, today, dayOf, dayTime, norm, eolOf, slug, flag, opt, positional,
};
