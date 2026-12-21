#!/usr/bin/env node
// SessionEnd hook: hands the finished session to the sleep job in the background and returns immediately.
"use strict";
const fs = require("fs");
const L = require("../src/lib");
const { readStdin, detached } = require("./_io");

try {
  const argv = process.argv.slice(2);
  const input = readStdin();
  const P = L.paths(L.vaultDir(argv));
  if (fs.existsSync(P.vault) && process.env.HIPPO_SLEEP !== "1" && input.session_id) {
    const args = ["--session", String(input.session_id), "--vault", P.vault];
    if (input.transcript_path) args.push("--transcript", String(input.transcript_path));
    detached("sleep.js", args);
  }
  // The access log moves its oldest entries to an archive about once a month (decay.accessKeepDays).
  if (fs.existsSync(P.vault)) L.trimAccess(P);
} catch (e) { require("./_io").failed("session-end", e); }
process.exit(0);
