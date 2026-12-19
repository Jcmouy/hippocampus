// Read guard: Claude Code reloads a whole file every time it is read again, even when nothing in it changed
// (the "file unchanged since your last Read" stub was removed in Claude Code 2.1.317). This stops the second read
// of a file whose content is the same (compared by hash) once, with a note; if Claude reads it again anyway it goes
// through, because the copy may have dropped out of its context. Compaction or /clear starts the count over.
// State is per session and per subagent, kept in the temp folder; the access log stores only short hashes, never paths.
// It also records reads of wiki pages, so decay and the procedure counts in metrics see what is really used.
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const L = require("./lib");

const MAX_SESSIONS = 20, MAX_FILES = 500;
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const load = (P) => { try { return JSON.parse(fs.readFileSync(P.reads, "utf8")) || {}; } catch { return {}; } };
function save(P, s) {
  const keep = Object.entries(s).sort((a, b) => b[1].ts - a[1].ts).slice(0, MAX_SESSIONS);
  L.writeAtomic(P.reads, JSON.stringify(Object.fromEntries(keep)));
}
/** Session key: the session plus the subagent, since a subagent does not see what the main thread read. */
const sessionKey = (input) => `${input.session_id || ""}|${input.agent_id || ""}`;

/** Logs a read of a wiki page (by name only), so retrieval counts include pages Claude opened directly. */
function logWikiRead(P, abs, input = {}) {
  const rel = path.relative(P.wiki, abs);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel) || !abs.endsWith(".md")) return;
  const name = path.basename(abs, ".md");
  if (/^(index|log)$/.test(name) && path.dirname(abs) === P.wiki) return;
  L.logAccess(P, "read", { page: name, session: String(input.session_id || "").slice(0, 12) || undefined });
}

/**
 * Decides one Read call. Returns { deny: reason } to stop it, or null to let it through.
 * Never throws: any problem (a missing file, no session id, an unreadable state file) lets the read go through.
 */
function check(P, input) {
  try {
    const cfg = L.config(P).readGuard;
    const ti = input.tool_input || {};
    if (!ti.file_path || !input.session_id) return null;
    const abs = path.resolve(input.cwd || process.cwd(), L.expandHome(String(ti.file_path)));
    let st;
    try { st = fs.statSync(abs); } catch { return null; }
    if (!st.isFile()) return null;
    if (!cfg.enabled || st.size < cfg.minBytes || st.size > cfg.maxBytes) { logWikiRead(P, abs, input); return null; }
    const h = sha(fs.readFileSync(abs)).slice(0, 16);
    const fileKey = `${L.norm(abs)}#${ti.offset || ""}:${ti.limit || ""}:${ti.pages || ""}`;
    const sk = sessionKey(input);
    const s = load(P);
    const e = (s[sk] ||= { ts: Date.now(), files: {} });
    e.ts = Date.now();
    const prev = e.files[fileKey];
    const k = sha(sk + fileKey + h).slice(0, 10); // ties a deny to a later insist in the log, without the path
    if (prev && prev.h === h && !prev.denied) {
      prev.denied = true; prev.t = Date.now();
      save(P, s);
      L.logAccess(P, "read-guard", { action: "deny", bytes: st.size, k });
      const name = path.basename(abs);
      return { deny: `Hippocampus read guard: ${name} has not changed since you read it earlier in this session (same content hash), so reading it again would load the whole file a second time. Use the copy you already have. If it is no longer in your context, read it again and that read will go through.` };
    }
    if (prev && prev.h === h) L.logAccess(P, "read-guard", { action: "insist", k }); // Claude needed it again: let it be
    e.files[fileKey] = { h, denied: !!(prev && prev.h === h), t: Date.now() };
    const keys = Object.keys(e.files);
    if (keys.length > MAX_FILES) keys.sort((a, b) => e.files[a].t - e.files[b].t).slice(0, keys.length - MAX_FILES).forEach((x) => delete e.files[x]);
    save(P, s);
    logWikiRead(P, abs, input);
    return null;
  } catch { return null; }
}

/** Forgets what a session read (all its subagents too): after compaction or /clear the file contents are gone from context. */
function reset(P, sessionId) {
  if (!sessionId) return;
  try {
    const s = load(P);
    let n = 0;
    for (const k of Object.keys(s)) if (k.startsWith(sessionId + "|")) { delete s[k]; n++; }
    if (n) save(P, s);
  } catch {}
}

/** What the guard did, from the access log: stopped reads, reads Claude made anyway, and the tokens it likely saved. */
function stats(P) {
  const rows = L.readAccessAll(P).filter((a) => a.tool === "read-guard");
  const insisted = new Set(rows.filter((a) => a.action === "insist").map((a) => a.k));
  const denies = rows.filter((a) => a.action === "deny");
  const kept = denies.filter((a) => !insisted.has(a.k));
  return { stopped: denies.length, readAnyway: denies.length - kept.length, savedTokensApprox: Math.round(kept.reduce((n, a) => n + (+a.bytes || 0), 0) / 4) };
}

module.exports = { check, reset, stats, sessionKey };
