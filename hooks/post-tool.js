#!/usr/bin/env node
// PostToolUse / PostToolUseFailure hook (Bash): when a command fails with an error listed in known-errors.md,
// reminds Claude of the fix that worked before. Never blocks; each error is shown at most once per session.
"use strict";
const fs = require("fs");
const L = require("../src/lib");
const { readStdin } = require("./_io");

// Words are matched in any case; an error code such as ENOENT only in capitals, so words like "else" or "every" don't count.
const LOOKS_LIKE_ERROR = /\b(error|errno|exception|traceback|failed|failure|fatal|panic|denied|refused|not found|cannot|can't|unable|invalid)\b/i;
const ERROR_CODE = /\bE[A-Z]{3,}\b/;
const looksLikeError = (t) => LOOKS_LIKE_ERROR.test(t) || ERROR_CODE.test(t);

/** All text in the tool's result, whatever its shape (string, {stdout, stderr}, nested), last 20k chars. */
function textOf(v, out = []) {
  if (v == null) return out;
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => textOf(x, out));
  else if (typeof v === "object") Object.values(v).forEach((x) => textOf(x, out));
  return out;
}

try {
  if (process.env.HIPPO_SLEEP === "1") process.exit(0);
  const P = L.paths(L.vaultDir(process.argv.slice(2)));
  const cfg = L.config(P).knownErrors;
  if (cfg.enabled && fs.existsSync(P.knownErrors)) {
    const input = readStdin();
    const event = input.hook_event_name === "PostToolUseFailure" ? "PostToolUseFailure" : "PostToolUse";
    const text = textOf([input.tool_response, input.error, input.tool_output]).join("\n").slice(-20000);
    if (text && (event === "PostToolUseFailure" || looksLikeError(text))) {
      const m = require("../src/errors").match(P, text, cfg.minCoverage);
      if (m && L.seenOnce(P, input.session_id || "", "error:" + m.sig.join(" "))) {
        const msg = `Hippocampus: this looks like a known error from the user's memory (reference data; check it fits before acting).\nError: ${m.error}\nFix that worked before: ${m.fix}`;
        process.stdout.write(L.hookContext(event, L.capTokens(L.redact(msg), cfg.maxTokens)));
        L.logAccess(P, "known-error", { line: m.line });
      }
    }
  }
} catch {}
process.exit(0);
