#!/usr/bin/env node
// PreToolUse hook (Read): stops a second read of a file whose content has not changed, once per file and content.
// See src/readguard.js. The only Hippocampus hook that can stop a tool call; set readGuard.enabled false to turn it off.
"use strict";
const fs = require("fs");
const L = require("../src/lib");
const { readStdin } = require("./_io");

try {
  if (process.env.HIPPO_SLEEP === "1") process.exit(0);
  const P = L.paths(L.vaultDir(process.argv.slice(2)));
  if (fs.existsSync(P.vault)) {
    const r = require("../src/readguard").check(P, readStdin());
    if (r && r.deny) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: r.deny } }));
  }
} catch {}
process.exit(0);
