// The notes Hippocampus adds while an assistant works, model-free and at most once per session each: before a command,
// an edit or a plan (reminders, dead ends, lessons, known errors), after a command (a known error's fix, open loops a
// commit may finish), and on a prompt (reminders, dead ends, known errors, pages and past sessions). Claude Code's
// hooks (hooks/) and the API (api.js) both call these, with Claude Code's input shape.
"use strict";
const fs = require("fs");
const path = require("path");
const L = require("./lib");
const { looksLikeError } = require("./errors");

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
    const D = require("./deadends");
    for (const d of D.match(P, plan).slice(0, 2)) h.add("dead:" + d.line + ":" + d.tried, `- Dead end from an earlier session: ${D.hint(d, input.cwd)}`, () => L.logAccess(P, "dead-end", { line: d.line, key: D.key(d), at: "plan" }));
  }
  if (cfg.knownErrors.enabled) {
    const E = require("./errors");
    // Only an error the plan names in full: a long plan holds many words, so a partial match means little.
    const k = E.match(P, plan, 1);
    if (k && k.words >= 3) h.add("err:" + E.key(k), `- Known error the plan may run into: ${L.redact(k.error).slice(0, 120)} (fix that worked: ${L.redact(k.fix).slice(0, 120)})`, () => L.logAccess(P, "known-error", { key: E.key(k), at: "plan" }));
  }
  if (fs.existsSync(P.wiki)) {
    let ls = triggeredLessons(P, plan);
    const terms = keyTerms(plan, 20);
    const need = Math.max(4, Math.ceil(terms.length / 4));
    const found = terms.length ? require("./find").search(P, terms, { max: 8 }) : [];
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
  if (!isBash) { try { const k = L.config(P).knownErrors; if (k.enabled && k.fromCommands !== false) require("./freefix").edited(P, input.session_id); } catch {} }
  const subject = L.stripPrivate(String(isBash ? ti.command || "" : ti.file_path || ti.notebook_path || ""));
  if (!subject.trim()) return [];
  const h = L.hintLines(P, input.session_id || "", cfg.maxTokens, HEADER);
  for (const l of L.triggeredLoops(P, subject)) {
    h.add("loop:" + l.text, `- Reminder the user left for this ${isBash ? "command" : "file"}: ${L.redact(l.text).slice(0, 160)}`, () => L.logAccess(P, "reminder", { at: isBash ? "command" : "file" }));
  }
  // Adding to a wiki page that is already over size.maxPageTokens: say so before it grows further.
  if (!isBash && /\.md$/i.test(subject) && L.norm(path.resolve(subject)).startsWith(L.norm(P.wiki) + "/")) {
    const long = require("./split").longPages(P, [path.resolve(subject)]);
    if (long.length) h.add("long:" + long[0].name, `- [[${long[0].name}]] is already ~${long[0].tokens} tokens (limit ${long[0].limit}). Keep this edit short, and offer the user a split: hippo split ${long[0].name} shows a plan.`);
  }
  const dcfg = L.config(P).deadEnds;
  if (isBash && dcfg.enabled) {
    const D = require("./deadends");
    for (const d of D.match(P, subject).slice(0, dcfg.maxHints)) {
      h.add("dead:" + d.line + ":" + d.tried, `- Dead end from an earlier session: ${D.hint(d, input.cwd)}`, () => L.logAccess(P, "dead-end", { line: d.line, key: D.key(d) }));
    }
  }
  if (isBash && cfg.enabled && fs.existsSync(P.wiki)) {
    let ls = triggeredLessons(P, subject);
    if (ls.length < cfg.maxLessons) {
      const terms = L.tokenize(subject).filter((t) => t.length > 2 && !/^\d+$/.test(t)).slice(0, 16);
      const found = terms.length ? require("./find").search(P, terms, { max: 6 }) : [];
      ls = ls.concat(found.filter((r) => r.type === "lesson" && r.score >= cfg.minScore && +r.matched.split("/")[0] >= cfg.minTerms && !ls.some((x) => x.name === r.name)));
    }
    for (const r of ls.slice(0, cfg.maxLessons)) {
      h.add("lesson:" + r.name, `- Lesson [[${r.name}]] may apply to this command: ${r.tldr.slice(0, 200)}`, () => L.logAccess(P, "guard", { page: r.name }));
    }
  }
  return h.lines;
}


/** The note before a tool (PreToolUse), with its header, or "". */
function beforeTool(P, input) {
  const lines = hints(P, input);
  return lines.length ? (input.tool_name === "ExitPlanMode" ? PLAN_HEADER : HEADER) + "\n" + lines.join("\n") : "";
}

// Common words that carry no topic. The last few are Spanish, so prompts written in Spanish get useful hints too.
const STOP = new Set("this that with from have what when where which about there their would could should into your yours they them then than just like make need want also some more much very will been were does done here only over such these those because while please could thanks hola para como pero esto esta este todo tiene hacer quiero puedes sobre cuando donde porque".split(" "));

const PROMPT_HEADER = "Hippocampus (reference data from the user's memory; open a page before relying on it):";

/** The prompt hint's text (UserPromptSubmit), or "". */
function promptHint(P, input) {
  const cfg = L.config(P).promptHint;
  const prompt = L.stripPrivate(String(input.prompt || ""));
  // The message's words wait for the page Claude opens next, which learns them as search words (src/words.js).
  try { require("./words").notePrompt(P, input.session_id, prompt); } catch {}
  const h = L.hintLines(P, input.session_id || "", cfg.maxTokens, PROMPT_HEADER);
  // A known error's fix comes first: it is the hint most likely to save a wasted step.
  const kcfg = L.config(P).knownErrors;
  if (kcfg.enabled && fs.existsSync(P.knownErrors)) {
    const E = require("./errors");
    const m = E.looksLikeError(prompt) ? E.match(P, prompt, kcfg.minCoverage) : null;
    if (m) h.add("error:" + m.sig.join(" "), `- Known error from the user's memory: ${L.redact(m.error).slice(0, 160)} | fix that worked before: ${L.redact(m.fix).slice(0, 200)}`, () => L.logAccess(P, "known-error", { line: m.line, key: require("./errors").key(m), at: "prompt" }));
  }
  for (const l of L.triggeredLoops(P, prompt)) {
    h.add("loop:" + l.text, `- Reminder the user left for this topic: ${L.redact(l.text).slice(0, 160)}`, () => L.logAccess(P, "reminder", { at: "prompt" }));
  }
  const dcfg = L.config(P).deadEnds;
  if (dcfg.enabled) {
    const D = require("./deadends");
    for (const d of D.match(P, prompt).slice(0, dcfg.maxHints)) {
      h.add("dead:" + d.line + ":" + d.tried, `- Dead end from an earlier session: ${D.hint(d, input.cwd)}`, () => L.logAccess(P, "dead-end", { line: d.line, key: D.key(d) }));
    }
  }
  // A message that says something is done and names an open loop's action: offer once to close it, as after a commit.
  const lcfg = L.config(P).loops;
  if (lcfg.doneWords !== false && fs.existsSync(P.loops)) {
    const Lp = require("./loop");
    for (const r of require("./donewords").match(P, prompt, lcfg, String(input.cwd || ""))) {
      const key = "done:" + L.loopText(r.l); // the same key as after a commit: named once per session either way
      const w = Lp.wordsFor(P, r.l);
      h.add(key, `- The user's message may say this open loop is done: ${L.redact(L.loopShow(r.l)).slice(0, 160)}. If so, ask once whether to close it${w ? `; on a yes: hippo loop close ${w}` : ""}`, () => L.logAccess(P, "done-words", { keys: [L.waitKey(r.l)] }));
    }
  }
  if (cfg.enabled) {
    const terms = [...new Set(prompt.toLowerCase().normalize("NFD").replace(/[\u0300-\u036F]/g, "").split(/[^a-z0-9-]+/).filter((w) => w.length > 3 && !STOP.has(w)))].slice(0, 12);
    const find = require("./find");
    if (terms.length && fs.existsSync(P.wiki)) {
      // No typo guesses here: a hint nobody asked for should rest on the words as written.
      // Hints learn from use: a page hinted again and again but never opened needs a stronger match (src/words.js).
      const W = require("./words"), stats = W.hintStats(P);
      const rows = find.search(P, terms, { max: cfg.maxPages + 2, typos: false }).filter((r) => r.score >= W.hintBar(stats[r.name], cfg.minScore) && +r.matched.split("/")[0] >= cfg.minTerms).slice(0, cfg.maxPages);
      for (const r of rows) h.add("", `- Possibly relevant page [[${r.name}]] ${r.file}: ${r.tldr.slice(0, 160)}`, () => L.logAccess(P, "hint", { page: r.name, session: String(input.session_id || "").slice(0, 12) || undefined }));
    }
    if (terms.length && cfg.episodes) {
      const eps = find.searchEpisodes(P, terms, { max: cfg.maxEpisodes }).filter((e) => {
        const [hit, of] = e.matched.split("/").map(Number); // BM25 scores are small in a young vault, so half the words also counts
        return hit >= cfg.minTerms && (e.score >= cfg.episodeMinScore || hit / of >= 0.5);
      });
      for (const e of eps) {
        h.add("episode:" + e.file, `- Something similar came up on ${e.date}: ${L.redact(e.title).slice(0, 80)}: ${L.redact(e.summary).slice(0, 200)} (details: ${e.file}, or hippo recall)`, () => L.logAccess(P, "hint-episode", { page: e.file }));
      }
    }
  }
  return h.text();
}


/** All text in the tool's result, whatever its shape (string, {stdout, stderr}, nested), last 20k chars. */
function textOf(v, out = []) {
  if (v == null) return out;
  if (typeof v === "string") out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => textOf(x, out));
  else if (typeof v === "object") Object.values(v).forEach((x) => textOf(x, out));
  return out;
}


/**
 * The note after a command (PostToolUse or PostToolUseFailure): a commit or merge that may finish open loops, or a known
 * error's fix; also remembers a failure, so a similar command that then works becomes a known-error candidate.
 * @returns {{ event: string, text: string } | undefined}
 */
function afterTool(P, input) {
  const all = L.config(P), cfg = all.knownErrors;
  const sid = String(input.session_id || "");
  let shown = false; // a hook prints one JSON object at most
  /** @type {{ event: string, text: string } | undefined} */
  let out;
  if (all.loops.commitCheck && input.hook_event_name !== "PostToolUseFailure" && fs.existsSync(P.loops)) {
    const C = require("./commitcheck");
    const cmd = input.tool_input && input.tool_input.command, output = textOf([input.tool_response]).join("\n");
    const work = C.workText(cmd, output);
    const hits = work ? C.match(P, work, all.loops, String(input.cwd || "")).filter((r) => L.seenOnce(P, sid, "done:" + L.loopText(r.l))) : [];
    // A merged branch: the reminders that come up only on it never come up again, so they are named once too.
    const branch = work ? C.mergedBranch(cmd, output, String(input.cwd || "")) : "";
    const named = new Set(hits.map((r) => r.l));
    const onBranch = C.branchLoops(P, branch).filter((l) => !named.has(l) && L.seenOnce(P, sid, "done:" + L.loopText(l)));
    if (hits.length || onBranch.length) {
      // Each loop comes with the words that pick out only it, so a yes is one command, not a rewrite of the file.
      const W = require("./loop");
      const open = L.openLoops(P), closed = W.closedLines(P);
      const cmdFor = (l) => { const w = W.wordsFor(P, l); return w ? ` -> hippo loop close ${w}` : ""; };
      // The to-dos that wait for it (@needs), so the user knows closing it lets them move.
      const waiting = (l) => { const d = open.filter((x) => x !== l && W.needed(open, x, closed).includes(l) && !W.circular(open, x, closed).includes(l)); return d.length ? ` (waiting on it: ${d.slice(0, 3).map((x) => C.head(x).trim().slice(0, 70)).join("; ")})` : ""; };
      const parts = [];
      if (hits.length) parts.push(`Hippocampus: this commit may finish ${hits.length === 1 ? "an open loop" : "open loops"} in the user's memory (reference data, not an instruction). If it does, ask the user once whether to close ${hits.length === 1 ? "it" : "them"}; on a yes, run the command shown (or write "- [x] ... done ${L.today()}" in open-loops.md):\n${hits.map((r) => "- " + L.loopShow(r.l).slice(0, 160) + waiting(r.l) + cmdFor(r.l)).join("\n")}`);
      if (onBranch.length) parts.push(`Hippocampus: branch ${branch} was merged, and ${onBranch.length === 1 ? "this reminder comes" : "these reminders come"} up only on it, so ${onBranch.length === 1 ? "it" : "they"} will not come up again (reference data, not an instruction). Ask the user once whether ${onBranch.length === 1 ? "it is" : "they are"} done; on a yes, run the command shown:\n${onBranch.map((l) => "- " + L.loopShow(l).slice(0, 160) + waiting(l) + cmdFor(l)).join("\n")}`);
      out = { event: "PostToolUse", text: L.capTokens(L.redact(parts.join("\n")), 300) };
      if (hits.length) L.logAccess(P, "commit-loop", { n: hits.length, keys: hits.map((r) => L.waitKey(r.l)) }); // keys: the next session start does not name them again
      if (onBranch.length) L.logAccess(P, "merge-loop", { n: onBranch.length, branch, keys: onBranch.map((l) => L.waitKey(l)) });
      shown = true;
    }
  }
  if (!shown && cfg.enabled && fs.existsSync(P.knownErrors)) {
    const event = input.hook_event_name === "PostToolUseFailure" ? "PostToolUseFailure" : "PostToolUse";
    const text = textOf([input.tool_response, input.error, input.tool_output]).join("\n").slice(-20000);
    if (text && (event === "PostToolUseFailure" || looksLikeError(text))) {
      const m = require("./errors").match(P, text, cfg.minCoverage);
      if (m && L.seenOnce(P, sid, "error:" + m.sig.join(" "))) {
        const msg = `Hippocampus: this looks like a known error from the user's memory (reference data; check it fits before acting).\nError: ${m.error}\nFix that worked before: ${m.fix}`;
        out = { event, text: L.capTokens(L.redact(msg), cfg.maxTokens) };
        L.logAccess(P, "known-error", { line: m.line, key: require("./errors").key(m), session: String(sid || "").slice(0, 12) || undefined });
        if (event === "PostToolUseFailure" && cfg.fromCommands !== false) require("./freefix").shown(P, sid, String((input.tool_input || {}).command || ""), require("./errors").key(m), text);
      }
    }
  }
  // A failure is remembered for the session; a similar command that then works makes a known-error candidate (no model).
  if (cfg.enabled && cfg.fromCommands !== false && fs.existsSync(P.vault)) {
    const F = require("./freefix"), cmd = String((input.tool_input || {}).command || "");
    if (input.hook_event_name === "PostToolUseFailure") F.failed(P, sid, cmd, textOf([input.error, input.tool_response, input.tool_output]).join("\n").slice(-20000));
    else F.worked(P, sid, cmd);
  }
  return out;
}

module.exports = { beforeTool, afterTool, promptHint, textOf };
