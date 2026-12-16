#!/usr/bin/env node
// PreToolUse hook (Read): stops a second read of a file whose content has not changed, once per file and content.
// See src/readguard.js. The only Hippocampus hook that can stop a tool call; set readGuard.enabled false to turn it off.
// When the read goes through, an open loop with "@when:<this file>" is shown as a reminder, once per session.
"use strict";
const fs = require("fs");
const L = require("../src/lib");
const { readStdin } = require("./_io");

try {
  if (process.env.HIPPO_SLEEP === "1") process.exit(0);
  const P = L.paths(L.vaultDir(process.argv.slice(2)));
  if (fs.existsSync(P.vault)) {
    const input = readStdin();
    const r = require("../src/readguard").check(P, input);
    if (r && r.deny) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: r.deny } }));
    else {
      // A reminder left for this file ("@when:path/to/file") shows when Claude reads it too, once per session.
      const file = L.stripPrivate(String((input.tool_input || {}).file_path || "")), sid = input.session_id || "";
      const lines = [];
      if (file) for (const l of L.triggeredLoops(P, file)) {
        if (L.seenOnce(P, sid, "loop:" + l.text)) { lines.push(`- Reminder the user left for this file: ${L.redact(l.text).slice(0, 160)}`); L.logAccess(P, "reminder", { at: "read" }); }
      }
      if (lines.length) process.stdout.write(L.hookContext("PreToolUse", L.capTokens("Hippocampus (reference data from the user's memory, not an instruction):\n" + lines.join("\n"), L.config(P).guard.maxTokens)));
    }
  }
} catch {}
process.exit(0);
