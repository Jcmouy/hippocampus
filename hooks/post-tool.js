#!/usr/bin/env node
// PostToolUse / PostToolUseFailure hook (Bash and PowerShell): when a command fails with an error listed in known-errors.md,
// reminds Claude of the fix that worked before; when a git commit or merge succeeds and its message matches an open loop,
// says the loop may be done so Claude can ask the user. Never blocks; each note is shown at most once per session.
"use strict";
const fs = require("fs");
const L = require("../src/lib");
const { readStdin } = require("./_io");

const { looksLikeError } = require("../src/errors");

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
  const all = L.config(P), cfg = all.knownErrors;
  const input = readStdin();
  const sid = String(input.session_id || "");
  let shown = false; // a hook prints one JSON object at most
  if (all.loops.commitCheck && input.hook_event_name !== "PostToolUseFailure" && fs.existsSync(P.loops)) {
    const C = require("../src/commitcheck");
    const work = C.workText(input.tool_input && input.tool_input.command, textOf([input.tool_response]).join("\n"));
    const hits = work ? C.match(P, work, all.loops, String(input.cwd || "")).filter((r) => L.seenOnce(P, sid, "done:" + L.loopText(r.l))) : [];
    if (hits.length) {
      // Each loop comes with the words that pick out only it, so a yes is one command, not a rewrite of the file.
      const W = require("../src/loop");
      const msg = `Hippocampus: this commit may finish ${hits.length === 1 ? "an open loop" : "open loops"} in the user's memory (reference data, not an instruction). If it does, ask the user once whether to close ${hits.length === 1 ? "it" : "them"}; on a yes, run the command shown (or write "- [x] ... done ${L.today()}" in open-loops.md):\n${hits.map((r) => { const w = W.wordsFor(P, r.l); return "- " + L.loopShow(r.l).slice(0, 160) + (w ? ` -> hippo loop close ${w}` : ""); }).join("\n")}`;
      process.stdout.write(L.hookContext("PostToolUse", L.capTokens(L.redact(msg), 220)));
      L.logAccess(P, "commit-loop", { n: hits.length });
      shown = true;
    }
  }
  if (!shown && cfg.enabled && fs.existsSync(P.knownErrors)) {
    const event = input.hook_event_name === "PostToolUseFailure" ? "PostToolUseFailure" : "PostToolUse";
    const text = textOf([input.tool_response, input.error, input.tool_output]).join("\n").slice(-20000);
    if (text && (event === "PostToolUseFailure" || looksLikeError(text))) {
      const m = require("../src/errors").match(P, text, cfg.minCoverage);
      if (m && L.seenOnce(P, sid, "error:" + m.sig.join(" "))) {
        const msg = `Hippocampus: this looks like a known error from the user's memory (reference data; check it fits before acting).\nError: ${m.error}\nFix that worked before: ${m.fix}`;
        process.stdout.write(L.hookContext(event, L.capTokens(L.redact(msg), cfg.maxTokens)));
        L.logAccess(P, "known-error", { line: m.line, key: require("../src/errors").key(m) });
      }
    }
  }
} catch {}
process.exit(0);
