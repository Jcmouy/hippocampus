"use strict";
// 0.10.39: from a review of 0.10.38. Known errors from commands only when the failed command later works, with the
// commands in between as the fix, under their own kind; hint opens counted only in the same session soon after the
// hint; and two ideas: the weekly search test names the questions it missed, and a message that says a to-do is done
// offers to close it.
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

test("known errors from commands: a different command that works is not a fix; what ran before the same command works is", () => {
  const F = require("../src/freefix");
  const v = freshVault(), P = L.paths(v);
  const seq = (sid, steps) => { let r = null; for (const [k, c, o] of steps) { if (k === "F") F.failed(P, sid, c, o); else r = F.worked(P, sid, c) || r; } return r; };
  assert.strictEqual(seq("a1", [["F", "git push", "error: failed to push some refs to origin"], ["S", "git status"]]), null);
  assert.strictEqual(seq("a2", [["F", "node build.js", "Error: ENOENT: no such file or directory, open 'config.json'"], ["S", "node --version"]]), null);
  assert.strictEqual(seq("a3", [["F", "npm test", "Error: expected 2 to equal 3 in src/a.test.js"], ["S", "npm run build"], ["S", "npm test"]]).fix, "run `npm run build`, then `npm test` again", "only once the failed command works");
  assert.strictEqual(seq("a4", [["F", "npm test", "Error: expected 2 to equal 3 in src/b.test.js"], ["S", "ls"], ["S", "git status"], ["S", "npm test"]]), null, "only looking in between fixed nothing");
  const r = seq("a5", [["F", "cd app && npm run dev", "Error: Cannot find module 'react-dom'"], ["S", "cd app && npm install"], ["S", "cd app && npm run dev"]]);
  assert.strictEqual(r.fix, "run `npm install`, then `npm run dev` again", "the folder change is not part of the command");
  assert.strictEqual(r.error, "Cannot find module 'react-dom'", "no doubled 'error:'");
  const kinds = require("../src/candidates").all(P).map((x) => x.kind);
  assert.ok(kinds.length >= 2 && kinds.every((k) => k === "known-error/command"));
});

test("known errors from commands have their own kind: never auto-accepted, and their rejects hold back nothing sleep proposes", () => {
  const C = require("../src/candidates"), A = require("../src/autoaccept");
  const v = freshVault(), P = L.paths(v);
  fs.mkdirSync(P.auto, { recursive: true });
  let body = "";
  for (let i = 1; i <= 25; i++) body += `### freeabc-E${i} [known-error/command] Thing ${i} failed\nerror: Thing ${i} failed with code ${i}\nfix: run \`fix${i}\`, then \`go${i}\` again\nevidence: x\n\n`;
  fs.writeFileSync(path.join(P.auto, "2026-12-19-freefix-abc.md"), `---\nstatus: candidate\n---\n${body}`);
  const all = C.all(P);
  assert.strictEqual(A.ineligible(all[0]), "kind");
  for (const x of all) L.appendJsonl(P.decisions, { id: x.id, decision: "rejected", ts: new Date().toISOString(), kind: x.kind });
  assert.deepStrictEqual(C.record(P), {}, "not in the per-kind record that holds back sleep's proposals");
  assert.strictEqual(A.userRecord(P).reviews, 0, "nor in the trust that auto-accept needs");
});

test("a hint counts as opened only when the same session reads the page within 30 minutes", () => {
  const W = require("../src/words");
  const v = freshVault(), P = L.paths(v);
  const at = (min) => new Date(Date.now() - 3 * 3600e3 + min * 60e3).toISOString();
  const lines = [
    { ts: at(0), tool: "hint", page: "billing", session: "s1" },
    { ts: at(5), tool: "read", page: "billing", session: "s2" }, // another session: not this hint
    { ts: at(10), tool: "hint", page: "billing", session: "s3" },
    { ts: at(90), tool: "read", page: "billing", session: "s3" }, // too late
    { ts: at(100), tool: "hint", page: "billing", session: "s4" },
    { ts: at(110), tool: "read", page: "billing", session: "s4" }, // counts
    { ts: at(111), tool: "read", page: "billing", session: "s4" }, // the same hint answered once
  ];
  fs.writeFileSync(P.access, lines.map((x) => JSON.stringify(x)).join("\n") + "\n");
  assert.deepStrictEqual(W.hintStats(P).billing, { hints: 3, opens: 1 });
});

test("the search test names a missed question, the page that came first and the words to add", () => {
  const v = freshVault(), P = L.paths(v);
  const g = path.join(P.wiki, "syntheses", "golden-questions.md");
  fs.mkdirSync(path.dirname(g), { recursive: true });
  fs.writeFileSync(g, "---\ntitle: Golden questions\ntype: synthesis\nstatus: draft\nconfidence: low\ncreated: 2026-12-01\nupdated: 2026-12-01\nsources: []\ntags: []\ntldr: answer key\n---\n- Q: How does this vault work with quarantine? | page: no-such-page | expect: x\n");
  const out = run([path.join(ROOT, "bin", "hippo.js"), "bench", "--vault", v]).stdout;
  assert.match(out, /^Missed: "How does this vault work with quarantine\?" expects \[\[no-such-page\]\], which is not in the wiki: fix the answer key\.$/m);
  const Wk = require("../src/weekly");
  Wk.build(P);
  const text = fs.readFileSync(path.join(v, ".weekly-report.md"), "utf8");
  assert.match(text, /^## Search test \(hippo bench\): 1\nSearch: .*\nMissed: /m, "a missed question is a thing for the user");
});

test("a message that says a to-do is done offers once to close it; a question or a not-yet does not", () => {
  const D = require("../src/donewords");
  for (const t of ["ya mandé la factura", "I renewed the token", "listo el backup", "deployed the fix", "ya lo subí"]) assert.ok(D.saysDone(t), t);
  for (const t of ["todavía no mandé la factura", "did you renew the token?", "we still need to deploy", "mandar la factura mañana", "the token was not renewed"]) assert.ok(!D.saysDone(t), t);
  const v = freshVault(), P = L.paths(v);
  fs.writeFileSync(P.loops, "# Open loops\n\n- [ ] 2026-12-10 Send the December invoice to Ana\n- [ ] 2026-12-11 Renew the Turso token before it expires\n");
  const ask = (prompt, sid = "d1") => hook("prompt-hint.js", v, { session_id: sid, prompt, cwd: require("os").homedir() }).stdout;
  assert.match(ask("ya mandé la factura de diciembre a Ana"), /may say this open loop is done: 2026-12-10 Send the December invoice to Ana\. If so, ask once whether to close it; on a yes: hippo loop close \w+/);
  assert.doesNotMatch(ask("ya mandé la factura de diciembre a Ana"), /open loop is done/, "once per session");
  assert.doesNotMatch(ask("todavía no mandé la factura de diciembre a Ana", "d2"), /open loop is done/);
  fs.writeFileSync(path.join(v, ".hippocampus.json"), JSON.stringify({ loops: { doneWords: false } }));
  assert.doesNotMatch(ask("I renewed the Turso token", "d3"), /open loop is done/);
});
