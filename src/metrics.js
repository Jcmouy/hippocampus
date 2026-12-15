// Health metrics of the memory system: is it learning, is it cheap, is it used? Usage: hippo metrics [--json]
"use strict";
const fs = require("fs");
const path = require("path");
const L = require("./lib");

function collect(P) {
  const m = {};
  const pages = L.wikiPages(P);
  m.pages = { total: pages.length, byStatus: {}, byType: {} };
  for (const f of pages) {
    const { fm } = L.fmOf(fs.readFileSync(f, "utf8"));
    m.pages.byStatus[fm.status] = (m.pages.byStatus[fm.status] || 0) + 1;
    m.pages.byType[fm.type] = (m.pages.byType[fm.type] || 0) + 1;
  }
  m.archived = L.walk(path.join(P.wiki, "archive")).filter((f) => f.endsWith(".md")).length;
  m.episodes = L.walk(P.episodes).filter((f) => f.endsWith(".md")).length;
  const loops = fs.existsSync(P.loops) ? fs.readFileSync(P.loops, "utf8").split(/\r?\n/) : [];
  m.openLoops = { open: loops.filter((l) => /^- \[ \]/.test(l)).length, closed: loops.filter((l) => /^- \[x\]/i.test(l)).length };
  const st = require("./candidates").stats(P);
  const reviewed = st.accepted + st.rejected;
  m.candidates = { ...st, autonomyHint: reviewed >= 20 ? (st.acceptanceRate >= 0.8 ? "eligible to consider level 2" : "keep level 1") : `need ${20 - reviewed} more reviews before considering level 2` };
  let sleep = { processed: {} };
  try { sleep = JSON.parse(fs.readFileSync(P.sleepState, "utf8")); } catch {}
  const costs = Object.values(sleep.processed || {}).map((p) => p.cost || 0);
  const total = costs.reduce((a, b) => a + b, 0);
  m.sleep = { sessionsConsolidated: costs.length, totalUsd: +total.toFixed(4), avgUsd: costs.length ? +(total / costs.length).toFixed(4) : 0 };
  const acc = L.readJsonl(P.access);
  m.retrieval = { recallCalls: acc.filter((a) => a.tool === "recall").length, recallWithHits: acc.filter((a) => a.tool === "recall" && a.hits > 0).length, findCalls: acc.filter((a) => a.tool === "find").length, promptHints: acc.filter((a) => a.tool === "hint").length };
  m.cueTokensApprox = L.tokensEst(require("./cue").build(P, P.vault));
  const idx = path.join(P.wiki, "index.md");
  m.indexTokensApprox = fs.existsSync(idx) ? L.tokensEst(fs.readFileSync(idx, "utf8")) : 0;
  const sz = require("./lint").sizes(P);
  m.size = { wikiTokensApprox: sz.wiki, rawTokensApprox: sz.raw, wikiToRaw: sz.raw ? +(sz.wiki / sz.raw).toFixed(2) : null };
  const strength = L.readStrength(P);
  const lessonPages = pages.filter((f) => L.fmOf(fs.readFileSync(f, "utf8")).fm.type === "lesson").map((f) => path.basename(f, ".md"));
  const conf = lessonPages.map((n) => (strength.lessons[n] ? strength.lessons[n].hits : 0));
  m.lessons = { total: lessonPages.length, confirmed: conf.filter((h) => h > 0).length, confirmations: conf.reduce((a, b) => a + b, 0), autoArchived: strength.archived.length };
  const tr = L.listTranscripts(P);
  m.transcripts = { count: tr.length, oldest: tr.length ? new Date(Math.min(...tr.map((t) => t.mtime))).toISOString().slice(0, 10) : null };
  return m;
}

function run(argv) {
  const P = L.paths(L.vaultDir(argv));
  const m = collect(P);
  if (L.flag(argv, "--json")) return console.log(JSON.stringify(m, null, 1));
  console.log(`Pages: ${m.pages.total} (${Object.entries(m.pages.byStatus).map(([k, v]) => `${v} ${k}`).join(", ") || "none"}) | archived: ${m.archived}`);
  console.log(`Episodes: ${m.episodes} | Open loops: ${m.openLoops.open} open, ${m.openLoops.closed} closed`);
  console.log(`Candidates: ${m.candidates.pending} pending, ${m.candidates.accepted} accepted, ${m.candidates.rejected} rejected, acceptance ${m.candidates.acceptanceRate ?? "n/a"} -> ${m.candidates.autonomyHint}`);
  console.log(`Sleep: ${m.sleep.sessionsConsolidated} sessions consolidated, $${m.sleep.totalUsd} total ($${m.sleep.avgUsd} avg)`);
  console.log(`Retrieval: recall ${m.retrieval.recallCalls} (${m.retrieval.recallWithHits} with hits), find ${m.retrieval.findCalls}, prompt hints ${m.retrieval.promptHints}`);
  console.log(`Lessons: ${m.lessons.total} (${m.lessons.confirmed} confirmed by a session, ${m.lessons.confirmations} confirmations) | auto-archived: ${m.lessons.autoArchived}`);
  console.log(`Size: wiki ~${m.size.wikiTokensApprox} tokens, raw sources ~${m.size.rawTokensApprox} tokens${m.size.wikiToRaw !== null ? ` (wiki is ${m.size.wikiToRaw}x its sources)` : ""}`);
  console.log(`Always-loaded cost: cue ~${m.cueTokensApprox} tokens | index (read on demand) ~${m.indexTokensApprox} tokens | transcripts kept: ${m.transcripts.count} (oldest ${m.transcripts.oldest})`);
}
module.exports = { collect, run };
if (require.main === module) run(process.argv.slice(2));
