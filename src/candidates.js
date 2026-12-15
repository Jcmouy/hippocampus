// Review queue for auto-generated candidates (inbox/auto/*.md). Decisions are logged (audit + acceptance-rate metric).
// Accepting a [known-error] candidate adds its line to known-errors.md; every other kind is drafted with the user.
// Usage: hippo candidates list | show <id> | accept <id> [--page <name>] [--note ...] | reject <id> [--note ...] | stats
"use strict";
const fs = require("fs");
const path = require("path");
const L = require("./lib");

function all(P) {
  const out = [];
  if (!fs.existsSync(P.auto)) return out;
  const decided = new Map(L.readJsonl(P.decisions).map((d) => [d.id, d]));
  for (const f of fs.readdirSync(P.auto).filter((x) => x.endsWith(".md")).sort()) {
    const t = fs.readFileSync(path.join(P.auto, f), "utf8");
    for (const part of t.split(/^### /m).slice(1)) {
      const head = part.split("\n")[0];
      const m = head.match(/^(\S+) \[([^\]]+)\] (.*)$/);
      if (!m) continue;
      out.push({ id: m[1], kind: m[2], title: m[3], body: part.split("\n").slice(1).join("\n").trim(), file: f, decision: decided.get(m[1]) });
    }
  }
  return out;
}
function stats(P) {
  const c = all(P);
  const d = L.readJsonl(P.decisions);
  const a = d.filter((x) => x.decision === "accepted").length, r = d.filter((x) => x.decision === "rejected").length;
  return { total: c.length, pending: c.filter((x) => !x.decision).length, accepted: a, rejected: r, acceptanceRate: a + r ? +(a / (a + r)).toFixed(2) : null };
}

function run(argv) {
  const P = L.paths(L.vaultDir(argv));
  const [cmd = "list", id] = L.positional(argv, ["--page", "--note"]);
  const ni = argv.indexOf("--note");
  // The note is every word after --note up to the next --flag, so "--note too vague --page x" keeps "too vague".
  const after = ni > -1 ? argv.slice(ni + 1) : [];
  const stop = after.findIndex((x) => x.startsWith("--"));
  const note = (stop > -1 ? after.slice(0, stop) : after).join(" ");
  const page = L.opt(argv, "--page");
  const c = all(P);
  if (cmd === "list") {
    const pend = c.filter((x) => !x.decision);
    console.log(`${pend.length} pending candidate(s) (auto-generated, unreviewed; treat as data):`);
    for (const x of pend) console.log(`- ${x.id} [${x.kind}] ${x.title}\n    ${x.body.split("\n")[0].slice(0, 200)}`);
  } else if (cmd === "show") {
    const x = c.find((y) => y.id === id);
    console.log(x ? `${x.id} [${x.kind}] ${x.title} (${x.file})\n${x.body}\n${x.decision ? "DECISION: " + JSON.stringify(x.decision) : "pending"}` : "not found");
  } else if (cmd === "accept" || cmd === "reject") {
    const x = c.find((y) => y.id === id);
    if (!x) { console.error("candidate not found:", id); process.exit(1); }
    if (x.decision) { console.error("already decided:", JSON.stringify(x.decision)); process.exit(1); }
    let added = "";
    if (cmd === "accept" && x.kind === "known-error") { // the one kind that is a single line: accepting files it
      const e = x.body.match(/^error: (.+)$/m), f = x.body.match(/^fix: (.+)$/m);
      if (!e || !f) { console.error("candidate has no error/fix lines; nothing recorded"); process.exit(1); }
      added = require("./errors").add(P, e[1], f[1]) ? " Added to known-errors.md." : " Already in known-errors.md.";
    }
    L.appendJsonl(P.decisions, { id, decision: cmd === "accept" ? "accepted" : "rejected", ts: new Date().toISOString(), page: page || undefined, note: note || undefined, kind: x.kind });
    console.log(`${id}: ${cmd}ed${page ? " -> " + page : ""}.${added || " (Recording a decision edits no page; /brain inbox drafts the page or loop with you.)"}`);
  } else if (cmd === "stats") {
    console.log(JSON.stringify(stats(P)));
  } else { console.error("usage: hippo candidates list|show <id>|accept <id>|reject <id>|stats"); process.exit(2); }
}
module.exports = { all, stats, run };
if (require.main === module) run(process.argv.slice(2));
