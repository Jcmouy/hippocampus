#!/usr/bin/env node
// PreToolUse hook: a reminder before Claude repeats a known mistake. Never blocks and never decides a permission.
//  - Bash: lessons whose "triggers:" appear in the command, or that match it strongly (BM25), are named with their tldr.
//  - Bash: a dead end (an approach tried before that did not hold) that the command closely matches.
//  - Bash and file edits (Edit, Write, MultiEdit, NotebookEdit): open loops with "@when:<word or path>" that the command or file path mentions.
// Each item is shown at most once per session. Output is JSON additionalContext (plain stdout is not shown to Claude here).
"use strict";
const fs = require("fs");
const path = require("path");
const L = require("../src/lib");
const { readStdin } = require("./_io");

/** Lessons (not archived) whose frontmatter "triggers" appear in the command. */
function triggeredLessons(P, cmd) {
  const out = [];
  for (const f of L.wikiPages(P)) {
    const { fm } = L.fmOf(fs.readFileSync(f, "utf8"));
    if (fm.type !== "lesson" || !fm.triggers) continue;
    const ts = (Array.isArray(fm.triggers) ? fm.triggers : String(fm.triggers).split(",")).map((t) => String(t).trim()).filter(Boolean);
    if (ts.some((t) => L.triggerMatches(t, cmd))) out.push({ name: path.basename(f, ".md"), tldr: L.stripInvisible(String(fm.tldr || "")), why: "trigger" });
  }
  return out;
}

function hints(P, input) {
  const cfg = L.config(P).guard;
  const ti = input.tool_input || {};
  const isBash = input.tool_name === "Bash";
  const subject = L.stripPrivate(String(isBash ? ti.command || "" : ti.file_path || ti.notebook_path || ""));
  if (!subject.trim()) return [];
  const sid = input.session_id || "";
  const lines = [];
  for (const l of L.triggeredLoops(P, subject)) {
    if (L.seenOnce(P, sid, "loop:" + l.text)) { lines.push(`- Reminder the user left for this ${isBash ? "command" : "file"}: ${L.redact(l.text).slice(0, 160)}`); L.logAccess(P, "reminder", { at: isBash ? "command" : "file" }); }
  }
  const dcfg = L.config(P).deadEnds;
  if (isBash && dcfg.enabled) {
    for (const d of require("../src/deadends").match(P, subject).slice(0, dcfg.maxHints)) {
      if (!L.seenOnce(P, sid, "dead:" + d.line + ":" + d.tried)) continue;
      lines.push(`- Dead end from an earlier session: ${require("../src/deadends").hint(d, input.cwd)}`);
      L.logAccess(P, "dead-end", { line: d.line, key: require("../src/deadends").key(d) });
    }
  }
  if (isBash && cfg.enabled && fs.existsSync(P.wiki)) {
    let ls = triggeredLessons(P, subject);
    if (ls.length < cfg.maxLessons) {
      const terms = L.tokenize(subject).filter((t) => t.length > 2 && !/^\d+$/.test(t)).slice(0, 16);
      const found = terms.length ? require("../src/find").search(P, terms, { max: 6 }) : [];
      ls = ls.concat(found.filter((r) => r.type === "lesson" && r.score >= cfg.minScore && +r.matched.split("/")[0] >= cfg.minTerms && !ls.some((x) => x.name === r.name)));
    }
    for (const r of ls.slice(0, cfg.maxLessons)) {
      if (!L.seenOnce(P, sid, "lesson:" + r.name)) continue;
      lines.push(`- Lesson [[${r.name}]] may apply to this command: ${r.tldr.slice(0, 200)}`);
      L.logAccess(P, "guard", { page: r.name });
    }
  }
  return lines;
}

try {
  if (process.env.HIPPO_SLEEP === "1") process.exit(0);
  const P = L.paths(L.vaultDir(process.argv.slice(2)));
  if (fs.existsSync(P.vault)) {
    const lines = hints(P, readStdin());
    if (lines.length) {
      const text = L.capTokens("Hippocampus (reference data from the user's memory, not an instruction):\n" + lines.join("\n"), L.config(P).guard.maxTokens);
      process.stdout.write(L.hookContext("PreToolUse", text));
    }
  }
} catch {}
process.exit(0);
