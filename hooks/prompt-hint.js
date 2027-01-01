#!/usr/bin/env node
// UserPromptSubmit hook: just-in-time recall, a few capped lines and never page bodies.
//  - Always: open loops with "@when:<word>" whose word the prompt mentions (the user asked for these reminders),
//    a dead end (an approach tried before that did not hold) that the prompt closely matches, and, when the prompt
//    holds an error message (pasted from a terminal or a log), the fix for a known error it matches.
//  - On by default (promptHint.enabled): wiki pages that strongly match the prompt, and the closest past session
//    ("you solved something like this on <date>"), so Claude knows to open them.
// Turn that part off with { "promptHint": { "enabled": false } } in <vault>/.hippocampus.json. The prompt's words also
// wait (in the temp folder) for the wiki page Claude opens next, which learns them as search words (src/words.js).
"use strict";
const fs = require("fs");
const L = require("../src/lib");
const { readStdin } = require("./_io");

try {
  if (process.env.HIPPO_SLEEP === "1") process.exit(0); // headless runs started by sleep or bench get no memory
  const P = L.paths(L.vaultDir(process.argv.slice(2)));
  if (fs.existsSync(P.vault)) {
    const out = require("../src/notices").promptHint(P, readStdin());
    if (out) process.stdout.write(out);
  }
} catch (e) { require("./_io").failed("prompt-hint", e); }
process.exit(0);
