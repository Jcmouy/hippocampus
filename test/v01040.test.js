"use strict";
// 0.10.40: from a review of 0.10.39. No fix learned from commands when code was edited in between, missed search
// questions that suggest only rare words, a closing offer read from the part of the message that says done; and two
// ideas: known errors confirmed (or doubted) by use, and an answer key that grows from real use.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const L = require("../src/lib");
const { freshVault } = require("./helpers");

const ROOT = path.join(__dirname, "..");
const run = (args, input) => cp.spawnSync(process.execPath, args, { input: input && JSON.stringify(input), encoding: "utf8", env: { ...process.env, CLAUDE_BIN: "/nonexistent/claude" } });
const hook = (name, v, input) => run([path.join(ROOT, "hooks", name), "--vault", v], input);
const page = (v, name, tldr, body) => {
  fs.writeFileSync(path.join(v, "wiki", "concepts", `${name}.md`), `---\ntitle: ${name}\ntype: concept\nstatus: draft\nconfidence: medium\ncreated: 2026-12-01\nupdated: 2026-12-01\nsources: [[[how-this-vault-works]]]\ntags: [x]\ntldr: ${tldr}\n---\n${body}\n`);
  fs.appendFileSync(path.join(v, "wiki", "index.md"), `\n- [[${name}]] - ${tldr} (draft)\n`);
};

test("a failure fixed by editing code teaches no command fix", () => {
  const v = freshVault(), P = L.paths(v);
  const fail = (cmd, err) => hook("post-tool.js", v, { session_id: "e1", hook_event_name: "PostToolUseFailure", tool_name: "Bash", tool_input: { command: cmd }, error: err });
  const ok = (cmd) => hook("post-tool.js", v, { session_id: "e1", hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: cmd }, tool_response: { stdout: "ok" } });
  fail("npm test", "FAIL src/cart.test.js\nError: expected 3 to equal 4");
  hook("pre-tool.js", v, { session_id: "e1", hook_event_name: "PreToolUse", tool_name: "Edit", tool_input: { file_path: path.join(v, "..", "src", "cart.js"), old_string: "a", new_string: "b" } });
  ok("npx eslint src/cart.js --fix");
  ok("npm test");
  assert.ok(!fs.existsSync(P.auto) || !fs.readdirSync(P.auto).some((f) => /freefix/.test(f)), "the edit was the fix");
  // Without an edit the same steps still teach the fix.
  fail("npm run dev", "Error: Cannot find module 'react-dom'");
  ok("npm install");
  ok("npm run dev");
  assert.ok(fs.readdirSync(P.auto).some((f) => /freefix/.test(f)));
});

test("a known error's fix is confirmed when the command then works, and doubted when it fails again", () => {
  const v = freshVault(), P = L.paths(v);
  require("../src/errors").add(P, "Error: connect ECONNREFUSED 127.0.0.1:5432", "start the database with docker compose up -d db");
  const E = require("../src/errors"), key = E.key(E.read(P)[0]);
  const fail = (sid) => hook("post-tool.js", v, { session_id: sid, hook_event_name: "PostToolUseFailure", tool_name: "Bash", tool_input: { command: "npm run migrate" }, error: "Error: connect ECONNREFUSED 127.0.0.1:5432" });
  const ok = (sid) => hook("post-tool.js", v, { session_id: sid, hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: "npm run migrate" }, tool_response: { stdout: "ok" } });
  const wait = () => { const t = Date.now() + 1100; while (Date.now() < t); };
  const D = require("../src/decay");
  fail("k1"); ok("k1");
  assert.ok(L.readJsonl(P.access).some((a) => a.tool === "known-error-confirmed" && a.key === key));
  for (const sid of ["k2", "k3"]) { fail(sid); wait(); fail(sid); }
  assert.strictEqual(L.readJsonl(P.access).filter((a) => a.tool === "known-error-failed").length, 2);
  assert.strictEqual(D.staleFixes(P).length, 1, "failed again in two sessions since it last worked");
  assert.match(run([path.join(ROOT, "bin", "hippo.js"), "decay", "--vault", v]).stdout, /Known errors whose fix did not work the last times it was shown[^\n]*\n- line \d+: .*ECONNREFUSED/);
  fail("k4"); ok("k4");
  assert.strictEqual(D.staleFixes(P).length, 0, "working again clears it");
});

test("a missed question suggests only words few pages use, never generic ones", () => {
  const v = freshVault(), P = L.paths(v);
  for (let i = 0; i < 12; i++) page(v, `filler-${i}`, `Filler page ${i} about deployment`, "The first step and the target come first here.");
  page(v, "db-schema", "How the schema is created", "Tables are made by migrations.");
  const g = path.join(P.wiki, "syntheses", "golden-questions.md");
  fs.writeFileSync(g, fs.readFileSync(g, "utf8").replace(/\n- Q:.*/g, "") + "\n- Q: What happens first in the deployment bootstrap? | page: db-schema | expect: migrations\n");
  const out = run([path.join(ROOT, "bin", "hippo.js"), "bench", "--vault", v]).stdout;
  const line = out.split("\n").find((l) => l.startsWith("Missed:"));
  assert.ok(line, out);
  assert.match(line, /Add "bootstrap"/);
  assert.doesNotMatch(line, /"first"|"happens"|"deployment"/);
});

test("a closing offer reads only the part of the message that says something is done", () => {
  const D = require("../src/donewords");
  assert.deepStrictEqual(D.doneParts("The login flow is done, now write tests for it"), ["The login flow is done"]);
  const v = freshVault(), P = L.paths(v);
  fs.writeFileSync(P.loops, "# Open loops\n\n- [ ] 2026-12-12 Write tests for the login flow\n- [ ] 2026-12-11 Renew the Turso token before it expires\n");
  const ask = (prompt, sid) => hook("prompt-hint.js", v, { session_id: sid, prompt, cwd: require("os").homedir() }).stdout;
  assert.doesNotMatch(ask("The login flow is done, now write tests for it", "c1"), /open loop is done/);
  assert.doesNotMatch(ask("Write the tests for the login flow next, the flow itself is finished", "c2"), /open loop is done/);
  assert.match(ask("I renewed the Turso token, next the backup", "c3"), /open loop is done: 2026-12-11 Renew the Turso token/);
});

test("the search test suggests one question from real use for a page no golden question covers", () => {
  const v = freshVault(), P = L.paths(v);
  page(v, "billing-runbook", "Monthly invoices for clients and the refund steps", "Invoices go out on the 1st. Refunds take five days.");
  fs.writeFileSync(path.join(v, ".search-words.json"), JSON.stringify({ "billing-runbook": { factura: 4, cliente: 3, mensual: 2, once: 1 } }));
  const out = run([path.join(ROOT, "bin", "hippo.js"), "bench", "--vault", v]).stdout;
  assert.match(out, /^Suggested: your own words led to \[\[billing-runbook\]\] 9 times and no golden question covers it\. To keep search finding it on any computer, add "factura", "cliente", "mensual" to the aliases of \[\[billing-runbook\]\], then add to wiki\/syntheses\/golden-questions\.md: - Q: factura cliente mensual \| page: billing-runbook \| expect: \S+; \S+$/m);
  require("../src/weekly").build(P);
  assert.match(fs.readFileSync(path.join(v, ".weekly-report.md"), "utf8"), /^Suggested: /m);
  const g = path.join(P.wiki, "syntheses", "golden-questions.md");
  fs.appendFileSync(g, "\n- Q: factura cliente | page: billing-runbook | expect: invoices\n");
  assert.doesNotMatch(run([path.join(ROOT, "bin", "hippo.js"), "bench", "--vault", v]).stdout, /^Suggested: /m, "covered now");
});
