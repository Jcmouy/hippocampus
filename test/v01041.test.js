"use strict";
// 0.10.41: from a review of 0.10.40. Spanish "done" messages ("Listo, mande la factura", "Pague la factura"), a
// suggested test question that also keeps its words in the page, missed questions counted once; and two ideas: the
// background features that did nothing in 30 days, and learned search words offered weekly as page aliases.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const L = require("../src/lib");
const { freshVault } = require("./helpers");

const ROOT = path.join(__dirname, "..");
const run = (args, input) => cp.spawnSync(process.execPath, args, { input: input && JSON.stringify(input), encoding: "utf8", env: { ...process.env, CLAUDE_BIN: "/nonexistent/claude" } });
const hippo = (...args) => run([path.join(ROOT, "bin", "hippo.js"), ...args]).stdout;
const page = (v, name, tldr, body) => {
  fs.writeFileSync(path.join(v, "wiki", "concepts", `${name}.md`), `---\ntitle: ${name}\ntype: concept\nstatus: draft\nconfidence: medium\ncreated: 2026-12-01\nupdated: 2026-12-01\nsources: [[[how-this-vault-works]]]\ntags: [x]\ntldr: ${tldr}\n---\n${body}\n`);
  fs.appendFileSync(path.join(v, "wiki", "index.md"), `\n- [[${name}]] - ${tldr} (draft)\n`);
};

test("Spanish done messages: listo before the action, and common verbs in the past without ya", () => {
  const D = require("../src/donewords");
  for (const t of ["Listo, mand\u00e9 la factura a Ana", "Hecho. Renov\u00e9 el token de Turso", "Termin\u00e9 el backup de Neon", "Pagu\u00e9 la factura", "Ya est\u00e1 el backup de Neon", "Done, sent the invoice"]) assert.ok(D.saysDone(t), t);
  ["todav\u00eda no mand\u00e9 la factura", "tengo que mandar la factura", "\u00bfpagu\u00e9 la factura?"].forEach((t) => assert.ok(!D.saysDone(t), t));
  assert.deepStrictEqual(D.doneParts("Listo, ahora mando la factura"), ["Listo"], "what comes next is not part of what is done");
  assert.deepStrictEqual(D.doneParts("Listo, mand\u00e9 la factura a Ana"), ["Listo mand\u00e9 la factura a Ana"]);
  const v = freshVault(), P = L.paths(v);
  fs.writeFileSync(P.loops, "# Open loops\n\n- [ ] 2026-12-10 Send the December invoice to Ana\n");
  const out = run([path.join(ROOT, "hooks", "prompt-hint.js"), "--vault", v], { session_id: "s1", prompt: "Listo, mand\u00e9 la factura de diciembre a Ana", cwd: require("os").homedir() }).stdout;
  assert.match(out, /may say this open loop is done: 2026-12-10 Send the December invoice to Ana/);
});

test("a suggested test question also keeps its words in the page, and a reviewed miss is not counted again", () => {
  const v = freshVault(), P = L.paths(v);
  page(v, "billing-runbook", "Monthly invoices for clients and the refund steps", "Invoices go out on the 1st. Refunds take five days.");
  fs.writeFileSync(path.join(v, ".search-words.json"), JSON.stringify({ "billing-runbook": { factura: 4, cliente: 3, mensual: 2 } }));
  assert.match(hippo("bench", "--vault", v), /add "factura", "cliente", "mensual" to the aliases of \[\[billing-runbook\]\], then add to wiki\/syntheses\/golden-questions\.md: - Q: factura cliente mensual/);
  const W = require("../src/weekly");
  W.build(P);
  const first = W.read(P);
  assert.match(first.text, /^## Search test \(hippo bench\): (\d+)$/m);
  const n1 = +first.text.match(/^## Search test \(hippo bench\): (\d+)$/m)[1];
  assert.ok(n1 >= 1);
  hippo("weekly", "done", "--vault", v);
  W.build(P);
  const second = W.read(P).text;
  assert.match(second, /^(Missed|Suggested) \(seen before\): /m, "still shown");
  assert.doesNotMatch(second, /^## Search test \(hippo bench\): \d+$/m, "but not counted");
  assert.match(fs.readFileSync(path.join(v, ".gitignore"), "utf8"), /^\.weekly-seen\.json$/m);
});

test("hippo metrics --unused names the background features that did nothing in 30 days", () => {
  const v = freshVault(), P = L.paths(v);
  const old = new Date(Date.now() - 20 * 864e5).toISOString();
  L.appendJsonl(P.access, { ts: old, tool: "find" });
  L.appendJsonl(P.access, { ts: new Date().toISOString(), tool: "hint", page: "x" });
  L.appendJsonl(P.access, { ts: new Date().toISOString(), tool: "hint", page: "y" });
  const out = hippo("metrics", "--unused", "--vault", v);
  assert.match(out, /in the last 30 days \(the access log covers 20 of them\)/);
  assert.match(out, /^- page hints: 2$/m);
  assert.match(out, /^- search \(find\): 1$/m);
  assert.match(out, /^Not used once: .*done in your own words.*known errors from commands \(proposals\)/m);
  assert.match(hippo("metrics", "--vault", v), /^Not used in the last 30 days: /m, "the summary names them too once two weeks are covered");
});

test("learned words seen 3 or more times are offered as page aliases in the weekly check", () => {
  const v = freshVault(), P = L.paths(v);
  page(v, "billing-runbook", "Monthly invoices for clients", "Invoices go out on the 1st.");
  fs.writeFileSync(path.join(v, ".search-words.json"), JSON.stringify({ "billing-runbook": { factura: 4, cobro: 3, once: 1, invoices: 5 }, "no-such-page": { x: 9 } }));
  const out = hippo("words", "--proven", "--vault", v);
  assert.match(out, /^- \[\[billing-runbook\]\]: add "factura", "cobro" to its aliases \(seen 4, 3 times\)$/m, "only words the page lacks, seen 3+ times");
  require("../src/weekly").build(P);
  assert.match(fs.readFileSync(path.join(v, ".weekly-report.md"), "utf8"), /^## Learned words to keep \(hippo words --proven\): 1$/m);
  assert.match(hippo("words", "--vault", v), /^- \[\[billing-runbook\]\]: invoices \(5\), factura \(4\), cobro \(3\), once \(1\)$/m);
});
