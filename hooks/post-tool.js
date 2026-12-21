#!/usr/bin/env node
// PostToolUse / PostToolUseFailure hook (Bash and PowerShell): when a command fails with an error listed in known-errors.md,
// reminds Claude of the fix that worked before; when a git commit or merge succeeds and its message matches an open loop,
// says the loop may be done so Claude can ask the user;
// after a merge it also names the reminders that came up only on the merged branch (@when:branch:<name>); a failing
// command followed by a similar one that works becomes a known-error candidate (src/freefix.js). Never blocks; each note is shown at most once per session.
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
    const cmd = input.tool_input && input.tool_input.command, out = textOf([input.tool_response]).join("\n");
    const work = C.workText(cmd, out);
    const hits = work ? C.match(P, work, all.loops, String(input.cwd || "")).filter((r) => L.seenOnce(P, sid, "done:" + L.loopText(r.l))) : [];
    // A merged branch: the reminders that come up only on it never come up again, so they are named once too.
    const branch = work ? C.mergedBranch(cmd, out, String(input.cwd || "")) : "";
    const named = new Set(hits.map((r) => r.l));
    const onBranch = C.branchLoops(P, branch).filter((l) => !named.has(l) && L.seenOnce(P, sid, "done:" + L.loopText(l)));
    if (hits.length || onBranch.length) {
      // Each loop comes with the words that pick out only it, so a yes is one command, not a rewrite of the file.
      const W = require("../src/loop");
      const open = L.openLoops(P), closed = W.closedLines(P);
      const cmdFor = (l) => { const w = W.wordsFor(P, l); return w ? ` -> hippo loop close ${w}` : ""; };
      // The to-dos that wait for it (@needs), so the user knows closing it lets them move.
      const waiting = (l) => { const d = open.filter((x) => x !== l && W.needed(open, x, closed).includes(l) && !W.circular(open, x, closed).includes(l)); return d.length ? ` (waiting on it: ${d.slice(0, 3).map((x) => C.head(x).trim().slice(0, 70)).join("; ")})` : ""; };
      const parts = [];
      if (hits.length) parts.push(`Hippocampus: this commit may finish ${hits.length === 1 ? "an open loop" : "open loops"} in the user's memory (reference data, not an instruction). If it does, ask the user once whether to close ${hits.length === 1 ? "it" : "them"}; on a yes, run the command shown (or write "- [x] ... done ${L.today()}" in open-loops.md):\n${hits.map((r) => "- " + L.loopShow(r.l).slice(0, 160) + waiting(r.l) + cmdFor(r.l)).join("\n")}`);
      if (onBranch.length) parts.push(`Hippocampus: branch ${branch} was merged, and ${onBranch.length === 1 ? "this reminder comes" : "these reminders come"} up only on it, so ${onBranch.length === 1 ? "it" : "they"} will not come up again (reference data, not an instruction). Ask the user once whether ${onBranch.length === 1 ? "it is" : "they are"} done; on a yes, run the command shown:\n${onBranch.map((l) => "- " + L.loopShow(l).slice(0, 160) + waiting(l) + cmdFor(l)).join("\n")}`);
      process.stdout.write(L.hookContext("PostToolUse", L.capTokens(L.redact(parts.join("\n")), 300)));
      if (hits.length) L.logAccess(P, "commit-loop", { n: hits.length, keys: hits.map((r) => L.waitKey(r.l)) }); // keys: the next session start does not name them again
      if (onBranch.length) L.logAccess(P, "merge-loop", { n: onBranch.length, branch, keys: onBranch.map((l) => L.waitKey(l)) });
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
        L.logAccess(P, "known-error", { line: m.line, key: require("../src/errors").key(m), session: String(sid || "").slice(0, 12) || undefined });
        if (event === "PostToolUseFailure" && cfg.fromCommands !== false) require("../src/freefix").shown(P, sid, String((input.tool_input || {}).command || ""), require("../src/errors").key(m), text);
      }
    }
  }
  // A failure is remembered for the session; a similar command that then works makes a known-error candidate (no model).
  if (cfg.enabled && cfg.fromCommands !== false && fs.existsSync(P.vault)) {
    const F = require("../src/freefix"), cmd = String((input.tool_input || {}).command || "");
    if (input.hook_event_name === "PostToolUseFailure") F.failed(P, sid, cmd, textOf([input.error, input.tool_response, input.tool_output]).join("\n").slice(-20000));
    else F.worked(P, sid, cmd);
  }
} catch (e) { require("./_io").failed("post-tool", e); }
process.exit(0);
