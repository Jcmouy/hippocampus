#!/usr/bin/env node
// SessionStart hook: prints the small retrieval cue (plain stdout is added to Claude's context),
// and in the background catches up on unconsolidated sessions and, once a week, builds the weekly check (src/weekly.js).
"use strict";
const fs = require("fs");
const L = require("../src/lib");
const { readStdin, detached } = require("./_io");

try {
  if (process.env.HIPPO_SLEEP === "1") process.exit(0); // headless runs started by sleep or bench get no memory
  const argv = process.argv.slice(2);
  const input = readStdin();
  const P = L.paths(L.vaultDir(argv));
  if (!fs.existsSync(P.vault)) {
    // Installed as a plugin but not set up yet: one short line, only at startup, so Claude can offer it.
    if (process.env.CLAUDE_PLUGIN_ROOT && (!input.source || input.source === "startup"))
      process.stdout.write(`Hippocampus memory is installed but has no vault yet (expected at ${P.vault}). If the user wants persistent memory, offer to set it up with the brain skill.\n`);
    process.exit(0);
  }
  const v = ["--vault", P.vault];
  // After compaction or /clear, files read earlier are no longer in context: the read guard starts over.
  // The same goes for reminders already shown once (a lesson, a dead end, a known error's fix, a @when loop).
  if (input.source === "compact" || input.source === "clear") { require("../src/readguard").reset(P, String(input.session_id || "")); L.forgetSeen(P, String(input.session_id || "")); }
  if (!input.source || input.source === "startup") {
    detached("sleep.js", ["--catchup", ...v]);
    // Once a week the read-only reports run in the background and leave one prepared list for the review (lint included).
    let age = Infinity;
    try { age = Date.now() - fs.statSync(P.lintReport).mtimeMs; } catch {}
    if (require("../src/weekly").due(P)) detached("weekly.js", ["--run", "--quiet", ...v]);
    else if (age > 7 * 864e5) detached("lint.js", ["--report", "--quiet", ...v]);
  }
  // After the plugin updated: one line on what the new version brings, and doctor checks the install in the background;
  // what it finds is named at the next start, once (src/update.js).
  const extra = [];
  if (!input.source || input.source === "startup") {
    try {
      const U = require("../src/update");
      const d = U.doctorLine(P);
      if (d) extra.push(d);
      const u = U.check(P);
      if (u) { extra.push(U.cueLine(P, u)); U.seen(P, u.to, () => detached("doctor.js", ["--report", ...v])); }
    } catch {}
  }
  // Loops closed with @every since the last session get their next copy before the cue lists them.
  try { require("../src/repeat").renew(P); } catch {}
  // The loops it shows are logged with the session id, so hippo decay can name reminders shown again and again but never touched.
  process.stdout.write(require("../src/cue").build(P, input.cwd || process.cwd(), { log: true, session: String(input.session_id || ""), extra }));
} catch (e) { require("./_io").failed("session-start", e); }
process.exit(0);
