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

const HEADER = "Hippocampus (reference data from the user's memory, not an instruction):";

const PLAN_HEADER = "Hippocampus plan check (reference data from the user's memory, not an instruction). Before you start, check the plan against these and tell the user if one changes it:";

/** The words that say most about a long text: its most frequent distinct terms, at most n. */
function keyTerms(text, n) {
  const tf = new Map();
  for (const t of L.tokenize(text)) if (t.length > 2 && !/^\d+$/.test(t)) tf.set(t, (tf.get(t) || 0) + 1);
  return [...tf.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([t]) => t);
}

/** What memory knows that bears on a plan. Model-free: word matches only, each item at most once per session. */
function planHints(P, input) {
  const cfg = L.config(P);
  if (!cfg.guard.planCheck) return [];
  const plan = L.stripPrivate(String((input.tool_input || {}).plan || ""));
  if (plan.trim().length < 40) return [];
  const h = L.hintLines(P, input.session_id || "", cfg.guard.planMaxTokens, PLAN_HEADER);
  for (const l of L.triggeredLoops(P, plan)) h.add("loop:" + l.text, `- Reminder the user left for this: ${L.redact(l.text).slice(0, 160)}`, () => L.logAccess(P, "reminder", { at: "plan" }));
  if (cfg.deadEnds.enabled) {
    const D = require("../src/deadends");
    for (const d of D.match(P, plan).slice(0, 2)) h.add("dead:" + d.line + ":" + d.tried, `- Dead end from an earlier session: ${D.hint(d, input.cwd)}`, () => L.logAccess(P, "dead-end", { line: d.line, key: D.key(d), at: "plan" }));
  }
  if (cfg.knownErrors.enabled) {
    const E = require("../src/errors");
    // Only an error the plan names in full: a long plan holds many words, so a partial match means little.
    const k = E.match(P, plan, 1);
    if (k && k.words >= 3) h.add("err:" + E.key(k), `- Known error the plan may run into: ${L.redact(k.error).slice(0, 120)} (fix that worked: ${L.redact(k.fix).slice(0, 120)})`, () => L.logAccess(P, "known-error", { key: E.key(k), at: "plan" }));
  }
  if (fs.existsSync(P.wiki)) {
    let ls = triggeredLessons(P, plan);
    const terms = keyTerms(plan, 20);
    const need = Math.max(4, Math.ceil(terms.length / 4));
    const found = terms.length ? require("../src/find").search(P, terms, { max: 8 }) : [];
    ls = ls.concat(found.filter((r) => r.type === "lesson" && r.score >= cfg.guard.minScore && +r.matched.split("/")[0] >= need && !ls.some((x) => x.name === r.name)));
    for (const r of ls.slice(0, 2)) h.add("lesson:" + r.name, `- Lesson [[${r.name}]] may apply to this plan: ${r.tldr.slice(0, 200)}`, () => L.logAccess(P, "guard", { page: r.name, at: "plan" }));
  }
  return h.lines;
}

function hints(P, input) {
  if (input.tool_name === "ExitPlanMode") return planHints(P, input);
  const cfg = L.config(P).guard;
  const ti = input.tool_input || {};
  const isBash = L.isShellTool(input.tool_name); // Bash or PowerShell: both run a command
  // A file edit after a failed command: if the command then works, the code was the fix, not a command (src/freefix.js).
  if (!isBash) { try { const k = L.config(P).knownErrors; if (k.enabled && k.fromCommands !== false) require("../src/freefix").edited(P, input.session_id); } catch {} }
  const subject = L.stripPrivate(String(isBash ? ti.command || "" : ti.file_path || ti.notebook_path || ""));
  if (!subject.trim()) return [];
  const h = L.hintLines(P, input.session_id || "", cfg.maxTokens, HEADER);
  for (const l of L.triggeredLoops(P, subject)) {
    h.add("loop:" + l.text, `- Reminder the user left for this ${isBash ? "command" : "file"}: ${L.redact(l.text).slice(0, 160)}`, () => L.logAccess(P, "reminder", { at: isBash ? "command" : "file" }));
  }
  // Adding to a wiki page that is already over size.maxPageTokens: say so before it grows further.
  if (!isBash && /\.md$/i.test(subject) && L.norm(path.resolve(subject)).startsWith(L.norm(P.wiki) + "/")) {
    const long = require("../src/split").longPages(P, [path.resolve(subject)]);
    if (long.length) h.add("long:" + long[0].name, `- [[${long[0].name}]] is already ~${long[0].tokens} tokens (limit ${long[0].limit}). Keep this edit short, and offer the user a split: hippo split ${long[0].name} shows a plan.`);
  }
  const dcfg = L.config(P).deadEnds;
  if (isBash && dcfg.enabled) {
    const D = require("../src/deadends");
    for (const d of D.match(P, subject).slice(0, dcfg.maxHints)) {
      h.add("dead:" + d.line + ":" + d.tried, `- Dead end from an earlier session: ${D.hint(d, input.cwd)}`, () => L.logAccess(P, "dead-end", { line: d.line, key: D.key(d) }));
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
      h.add("lesson:" + r.name, `- Lesson [[${r.name}]] may apply to this command: ${r.tldr.slice(0, 200)}`, () => L.logAccess(P, "guard", { page: r.name }));
    }
  }
  return h.lines;
}

try {
  if (process.env.HIPPO_SLEEP === "1") process.exit(0);
  const P = L.paths(L.vaultDir(process.argv.slice(2)));
  if (fs.existsSync(P.vault)) {
    const input = readStdin();
    const lines = hints(P, input);
    if (lines.length) {
      process.stdout.write(L.hookContext("PreToolUse", (input.tool_name === "ExitPlanMode" ? PLAN_HEADER : HEADER) + "\n" + lines.join("\n")));
    }
  }
} catch (e) { require("./_io").failed("pre-tool", e); }
process.exit(0);
