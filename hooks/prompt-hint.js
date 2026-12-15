#!/usr/bin/env node
// UserPromptSubmit hook (OPT-IN, off by default): just-in-time recall. When the prompt strongly matches
// wiki pages, adds one or two lines (name + tldr, capped tokens) so Claude knows a page exists. Never adds page bodies.
// Enable with { "promptHint": { "enabled": true } } in <vault>/.hippocampus.json.
"use strict";
const fs = require("fs");
const L = require("../src/lib");
const { readStdin } = require("./_io");

const STOP = new Set("this that with from have what when where which about there their would could should into your yours they them then than just like make need want also some more much very will been were does done here only over such these those because while please could thanks hola para como pero esto esta este todo tiene hacer quiero puedes sobre cuando donde porque".split(" "));
try {
  if (process.env.HIPPO_SLEEP === "1") process.exit(0); // headless runs started by sleep or bench get no memory
  const argv = process.argv.slice(2);
  const P = L.paths(L.vaultDir(argv));
  const cfg = L.config(P).promptHint;
  if (!cfg.enabled || !fs.existsSync(P.wiki)) process.exit(0);
  const prompt = L.stripPrivate(String(readStdin().prompt || ""));
  const terms = [...new Set(prompt.toLowerCase().normalize("NFD").replace(/[\u0300-\u036F]/g, "").split(/[^a-z0-9-]+/).filter((w) => w.length > 3 && !STOP.has(w)))].slice(0, 12);
  if (terms.length) {
    const rows = require("../src/find").search(P, terms, { max: cfg.maxPages }).filter((r) => r.score >= cfg.minScore && +r.matched.split("/")[0] >= cfg.minTerms);
    if (rows.length) {
      const out = "Possibly relevant wiki pages (reference data; open a page before relying on it):\n" + rows.map((r) => `- [[${r.name}]] ${r.file}: ${r.tldr.slice(0, 160)}`).join("\n") + "\n";
      process.stdout.write(L.capTokens(out, cfg.maxTokens));
      for (const r of rows) L.logAccess(P, "hint", { page: r.name });
    }
  }
} catch {}
process.exit(0);
