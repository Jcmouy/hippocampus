#!/usr/bin/env node
// PreToolUse hook (Read): stops a second read of a file whose content has not changed, once per file and content.
// See src/readguard.js. The only Hippocampus hook that can stop a tool call; set readGuard.enabled false to turn it off.
// When the read goes through, an open loop with "@when:<this file>" is shown as a reminder, once per session, and a wiki
// page whose named code files changed since its last update gets a note to check the code first (decay.watchFiles).
"use strict";
const fs = require("fs");
const L = require("../src/lib");
const { readStdin } = require("./_io");

/** Adds, once per session and page, the code files a wiki page names that changed after it (see decay.changedFiles). */
function staleNote(P, input, file, h) {
  try {
    const path = require("path");
    const abs = path.resolve(input.cwd || process.cwd(), L.expandHome(file));
    const rel = path.relative(P.wiki, abs);
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel) || !abs.endsWith(".md")) return;
    const name = path.basename(abs, ".md");
    if (/^(index|log)$/.test(name) && path.dirname(abs) === P.wiki) return;
    const hits = require("../src/decay").changedFiles(P, { pages: [abs], maxChecks: 5, timeoutMs: 700, maxEpisodes: 200 });
    if (!hits.length) return;
    const what = hits.slice(0, 2).map((c) => (c.gone ? `${c.file} (no longer in ${c.repo})` : `${c.file} (changed in ${c.repo} on ${c.date})`)).join(", ");
    h.add("stale:" + name, `- [[${name}]] was last updated ${hits[0].updated}, but the code it names moved on since: ${what}${hits.length > 2 ? ` (+${hits.length - 2})` : ""}. Check the code before relying on the page, and offer to update it.`, () => L.logAccess(P, "stale-page", { page: name }));
  } catch {}
}

try {
  if (process.env.HIPPO_SLEEP === "1") process.exit(0);
  const P = L.paths(L.vaultDir(process.argv.slice(2)));
  if (fs.existsSync(P.vault)) {
    const input = readStdin();
    const r = require("../src/readguard").check(P, input);
    if (r && r.deny) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: r.deny } }));
    else {
      // A reminder left for this file ("@when:path/to/file") shows when Claude reads it too, once per session.
      const file = L.stripPrivate(String((input.tool_input || {}).file_path || ""));
      const h = L.hintLines(P, input.session_id || "", L.config(P).guard.maxTokens, "Hippocampus (reference data from the user's memory, not an instruction):");
      if (file) for (const l of L.triggeredLoops(P, file)) {
        h.add("loop:" + l.text, `- Reminder the user left for this file: ${L.redact(l.text).slice(0, 160)}`, () => L.logAccess(P, "reminder", { at: "read" }));
      }
      // A wiki page that names code which changed after the page was last updated gets a note to check the code first.
      if (file) staleNote(P, input, file, h);
      if (h.lines.length) process.stdout.write(L.hookContext("PreToolUse", h.text().trimEnd()));
    }
  }
} catch {}
process.exit(0);
