#!/usr/bin/env node
// PostToolUse / PostToolUseFailure hook (Bash and PowerShell): when a command fails with an error listed in known-errors.md,
// reminds Claude of the fix that worked before; when a git commit or merge succeeds and its message matches an open loop,
// says the loop may be done so Claude can ask the user;
// after a merge it also names the reminders that came up only on the merged branch (@when:branch:<name>); a failing
// command followed by a similar one that works becomes a known-error candidate (src/freefix.js). Never blocks; each note is shown at most once per session.
"use strict";
const L = require("../src/lib");
const { readStdin } = require("./_io");

try {
  if (process.env.HIPPO_SLEEP === "1") process.exit(0);
  const P = L.paths(L.vaultDir(process.argv.slice(2)));
  const out = require("../src/notices").afterTool(P, readStdin());
  if (out) process.stdout.write(L.hookContext(out.event, out.text));
} catch (e) { require("./_io").failed("post-tool", e); }
process.exit(0);
