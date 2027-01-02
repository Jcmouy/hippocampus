#!/usr/bin/env node
// PreToolUse hook: a reminder before Claude repeats a known mistake. Never blocks and never decides a permission.
// Commands are those of the Bash tool and of the PowerShell tool (Claude Code on Windows uses both).
//  - Commands: lessons whose "triggers:" appear in the command, or that match it strongly (BM25), are named with their tldr.
//  - Commands: a dead end (an approach tried before that did not hold) that the command closely matches.
//  - Commands and file edits (Edit, Write, MultiEdit, NotebookEdit): open loops with "@when:<word or path>" that the command or file path mentions.
//  - Plans (ExitPlanMode, when Claude leaves plan mode): dead ends, lessons, known errors and @when loops the plan
//    closely matches, so a plan that walks into something tried before is caught before any code is written.
// Each item is shown at most once per session. Output is JSON additionalContext (plain stdout is not shown to Claude here).
"use strict";
const fs = require("fs");
const L = require("../src/lib");
const { readStdin } = require("./_io");

try {
  if (process.env.HIPPO_SLEEP === "1") process.exit(0);
  const P = L.paths(L.vaultDir(process.argv.slice(2)));
  if (fs.existsSync(P.vault)) {
    const text = require("../src/notices").beforeTool(P, readStdin());
    if (text) process.stdout.write(L.hookContext("PreToolUse", text));
  }
} catch (e) { require("./_io").failed("pre-tool", e); }
process.exit(0);
