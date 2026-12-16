#!/usr/bin/env node
// UserPromptSubmit hook: just-in-time recall, a few capped lines and never page bodies.
//  - Always: open loops with "@when:<word>" whose word the prompt mentions (the user asked for these reminders),
//    a dead end (an approach tried before that did not hold) that the prompt closely matches, and, when the prompt
//    holds an error message (pasted from a terminal or a log), the fix for a known error it matches.
//  - Opt-in (promptHint.enabled): wiki pages that strongly match the prompt, and the closest past session
//    ("you solved something like this on <date>"), so Claude knows to open them.
// Enable the opt-in part with { "promptHint": { "enabled": true } } in <vault>/.hippocampus.json, or hippo install --prompt-hint.
"use strict";
const fs = require("fs");
const L = require("../src/lib");
const { readStdin } = require("./_io");

// Common words that carry no topic. The last few are Spanish, so prompts written in Spanish get useful hints too.
const STOP = new Set("this that with from have what when where which about there their would could should into your yours they them then than just like make need want also some more much very will been were does done here only over such these those because while please could thanks hola para como pero esto esta este todo tiene hacer quiero puedes sobre cuando donde porque".split(" "));

function hint(P, input) {
  const cfg = L.config(P).promptHint;
  const prompt = L.stripPrivate(String(input.prompt || ""));
  const sid = input.session_id || "";
  const lines = [];
  for (const l of L.triggeredLoops(P, prompt)) {
    if (L.seenOnce(P, sid, "loop:" + l.text)) { lines.push(`- Reminder the user left for this topic: ${L.redact(l.text).slice(0, 160)}`); L.logAccess(P, "reminder", { at: "prompt" }); }
  }
  const dcfg = L.config(P).deadEnds;
  if (dcfg.enabled) {
    const D = require("../src/deadends");
    for (const d of D.match(P, prompt).slice(0, dcfg.maxHints)) {
      if (!L.seenOnce(P, sid, "dead:" + d.line + ":" + d.tried)) continue;
      lines.push(`- Dead end from an earlier session: ${D.hint(d, input.cwd)}`);
      L.logAccess(P, "dead-end", { line: d.line, key: D.key(d) });
    }
  }
  const kcfg = L.config(P).knownErrors;
  if (kcfg.enabled && fs.existsSync(P.knownErrors)) {
    const E = require("../src/errors");
    const m = E.looksLikeError(prompt) ? E.match(P, prompt, kcfg.minCoverage) : null;
    if (m && L.seenOnce(P, sid, "error:" + m.sig.join(" "))) {
      lines.push(`- Known error from the user's memory: ${L.redact(m.error).slice(0, 160)} | fix that worked before: ${L.redact(m.fix).slice(0, 200)}`);
      L.logAccess(P, "known-error", { line: m.line, at: "prompt" });
    }
  }
  if (cfg.enabled) {
    const terms = [...new Set(prompt.toLowerCase().normalize("NFD").replace(/[\u0300-\u036F]/g, "").split(/[^a-z0-9-]+/).filter((w) => w.length > 3 && !STOP.has(w)))].slice(0, 12);
    const find = require("../src/find");
    if (terms.length && fs.existsSync(P.wiki)) {
      const rows = find.search(P, terms, { max: cfg.maxPages }).filter((r) => r.score >= cfg.minScore && +r.matched.split("/")[0] >= cfg.minTerms);
      for (const r of rows) { lines.push(`- Possibly relevant page [[${r.name}]] ${r.file}: ${r.tldr.slice(0, 160)}`); L.logAccess(P, "hint", { page: r.name }); }
    }
    if (terms.length && cfg.episodes) {
      const eps = find.searchEpisodes(P, terms, { max: cfg.maxEpisodes }).filter((e) => {
        const [hit, of] = e.matched.split("/").map(Number); // BM25 scores are small in a young vault, so half the words also counts
        return hit >= cfg.minTerms && (e.score >= cfg.episodeMinScore || hit / of >= 0.5);
      });
      for (const e of eps) {
        if (!L.seenOnce(P, sid, "episode:" + e.file)) continue;
        lines.push(`- Something similar came up on ${e.date}: ${L.redact(e.title).slice(0, 80)}: ${L.redact(e.summary).slice(0, 200)} (details: ${e.file}, or hippo recall)`);
        L.logAccess(P, "hint-episode", { page: e.file });
      }
    }
  }
  return lines;
}

try {
  if (process.env.HIPPO_SLEEP === "1") process.exit(0); // headless runs started by sleep or bench get no memory
  const P = L.paths(L.vaultDir(process.argv.slice(2)));
  if (fs.existsSync(P.vault)) {
    const lines = hint(P, readStdin());
    if (lines.length) {
      const out = "Hippocampus (reference data from the user's memory; open a page before relying on it):\n" + lines.join("\n") + "\n";
      process.stdout.write(L.capTokens(out, L.config(P).promptHint.maxTokens));
    }
  }
} catch {}
process.exit(0);
