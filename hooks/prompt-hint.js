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

// Common words that carry no topic. The last few are Spanish, so prompts written in Spanish get useful hints too.
const STOP = new Set("this that with from have what when where which about there their would could should into your yours they them then than just like make need want also some more much very will been were does done here only over such these those because while please could thanks hola para como pero esto esta este todo tiene hacer quiero puedes sobre cuando donde porque".split(" "));

const HEADER = "Hippocampus (reference data from the user's memory; open a page before relying on it):";

function hint(P, input) {
  const cfg = L.config(P).promptHint;
  const prompt = L.stripPrivate(String(input.prompt || ""));
  // The message's words wait for the page Claude opens next, which learns them as search words (src/words.js).
  try { require("../src/words").notePrompt(P, input.session_id, prompt); } catch {}
  const h = L.hintLines(P, input.session_id || "", cfg.maxTokens, HEADER);
  // A known error's fix comes first: it is the hint most likely to save a wasted step.
  const kcfg = L.config(P).knownErrors;
  if (kcfg.enabled && fs.existsSync(P.knownErrors)) {
    const E = require("../src/errors");
    const m = E.looksLikeError(prompt) ? E.match(P, prompt, kcfg.minCoverage) : null;
    if (m) h.add("error:" + m.sig.join(" "), `- Known error from the user's memory: ${L.redact(m.error).slice(0, 160)} | fix that worked before: ${L.redact(m.fix).slice(0, 200)}`, () => L.logAccess(P, "known-error", { line: m.line, key: require("../src/errors").key(m), at: "prompt" }));
  }
  for (const l of L.triggeredLoops(P, prompt)) {
    h.add("loop:" + l.text, `- Reminder the user left for this topic: ${L.redact(l.text).slice(0, 160)}`, () => L.logAccess(P, "reminder", { at: "prompt" }));
  }
  const dcfg = L.config(P).deadEnds;
  if (dcfg.enabled) {
    const D = require("../src/deadends");
    for (const d of D.match(P, prompt).slice(0, dcfg.maxHints)) {
      h.add("dead:" + d.line + ":" + d.tried, `- Dead end from an earlier session: ${D.hint(d, input.cwd)}`, () => L.logAccess(P, "dead-end", { line: d.line, key: D.key(d) }));
    }
  }
  // A message that says something is done and names an open loop's action: offer once to close it, as after a commit.
  const lcfg = L.config(P).loops;
  if (lcfg.doneWords !== false && fs.existsSync(P.loops)) {
    const Lp = require("../src/loop");
    for (const r of require("../src/donewords").match(P, prompt, lcfg, String(input.cwd || ""))) {
      const key = "done:" + L.loopText(r.l); // the same key as after a commit: named once per session either way
      const w = Lp.wordsFor(P, r.l);
      h.add(key, `- The user's message may say this open loop is done: ${L.redact(L.loopShow(r.l)).slice(0, 160)}. If so, ask once whether to close it${w ? `; on a yes: hippo loop close ${w}` : ""}`, () => L.logAccess(P, "done-words", { keys: [L.waitKey(r.l)] }));
    }
  }
  if (cfg.enabled) {
    const terms = [...new Set(prompt.toLowerCase().normalize("NFD").replace(/[\u0300-\u036F]/g, "").split(/[^a-z0-9-]+/).filter((w) => w.length > 3 && !STOP.has(w)))].slice(0, 12);
    const find = require("../src/find");
    if (terms.length && fs.existsSync(P.wiki)) {
      // No typo guesses here: a hint nobody asked for should rest on the words as written.
      // Hints learn from use: a page hinted again and again but never opened needs a stronger match (src/words.js).
      const W = require("../src/words"), stats = W.hintStats(P);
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

try {
  if (process.env.HIPPO_SLEEP === "1") process.exit(0); // headless runs started by sleep or bench get no memory
  const P = L.paths(L.vaultDir(process.argv.slice(2)));
  if (fs.existsSync(P.vault)) {
    const out = hint(P, readStdin());
    if (out) process.stdout.write(out);
  }
} catch (e) { require("./_io").failed("prompt-hint", e); }
process.exit(0);
