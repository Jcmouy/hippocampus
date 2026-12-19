"use strict";
// 0.10.38: from a review of 0.10.37. A start note within its size, Spanish verb forms by their endings, typo help only on
// longer words and never in hints, auto memory without index lines or old notes, learned words that keep learning,
// drafts counted by real uses; and three ideas: known errors from a failing then working command, hints that learn,
// and the weekly trend.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const L = require("../src/lib");
const W = require("../src/words");
const { freshVault, tmp } = require("./helpers");

const ROOT = path.join(__dirname, "..");
const hook = (name, v, input) => cp.spawnSync(process.execPath, [path.join(ROOT, "hooks", name), "--vault", v], { input: JSON.stringify(input), encoding: "utf8", env: { ...process.env, CLAUDE_BIN: "/nonexistent/claude" } });
const page = (v, dir, name, title, tldr, body) => {
  fs.mkdirSync(path.join(v, "wiki", dir), { recursive: true });
  fs.writeFileSync(path.join(v, "wiki", dir, `${name}.md`), `---\ntitle: ${title}\ntype: concept\nstatus: draft\nconfidence: medium\ncreated: 2026-12-01\nupdated: 2026-12-01\nsources: [[[how-this-vault-works]]]\ntags: [x]\ntldr: ${tldr}\n---\n${body}\n`);
  fs.appendFileSync(path.join(v, "wiki", "index.md"), `\n- [[${name}]] - ${tldr} (draft)\n`);
};
const same = (w) => W.sameMeaning(L.tokenize(w)[0] || w);

test("Spanish verb forms match by their endings; look-alike words do not", () => {
  for (const w of ["desplegamos", "desplegue", "arreglamos", "cobramos", "actualizamos"]) assert.ok(same(w).length, w);
  assert.ok(same("desplegamos").includes("deploy"));
  for (const w of ["actual", "desplegable", "configurable", "publico"]) assert.deepStrictEqual(same(w), [], w);
});

test("typo help needs 5 letters, and hints never use it", () => {
  assert.strictEqual(W.closest("cart", new Map([["card", 3]])), "", "too short to tell");
  assert.strictEqual(W.closest("deplyo", new Map([["deploy", 3]])), "deploy");
  const v = freshVault(), P = L.paths(v);
  page(v, "concepts", "rollout", "Rollout plan", "How we roll out releases.", "Rollout steps for the mobile release and the canary group.");
  assert.strictEqual(require("../src/find").search(P, ["rolout", "canary"])[0].name, "rollout", "find guesses the typo");
  const h = hook("prompt-hint.js", v, { session_id: "t1", prompt: "status of the rolout and the canery" }).stdout;
  assert.doesNotMatch(h, /rollout/, "a hint rests on the words as written");
});

test("learned words keep learning when a page is full: the oldest seen once make room", () => {
  const v = freshVault(), P = L.paths(v);
  page(v, "concepts", "billing", "Billing", "How customers are charged.", "Invoices go out monthly.");
  const f = path.join(v, "wiki", "concepts", "billing.md");
  for (let i = 0; i < 35; i++) { W.notePrompt(P, `s${i}`, `palabra${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}`); W.learnFromRead(P, `s${i}`, f); }
  W.notePrompt(P, "z", "cobranza");
  W.learnFromRead(P, "z", f);
  const s = W.learned(P).billing;
  assert.strictEqual(Object.keys(s).length, 30);
  assert.strictEqual(s.cobranza, 1, "the newest word is kept");
  assert.ok(!("palabraaa" in s), "the oldest seen once made room");
});

test("auto memory: index lines that point at a note are skipped, however long", () => {
  const home = tmp(), v = freshVault();
  const dir = path.join(home, ".claude", "projects", "-w-x", "memory");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "MEMORY.md"), "- [Deploy notes](deploy.md) - how the shop is deployed to Cloud Run with zero downtime and a smoke test\n- Deploys go out at 0% traffic first\n");
  const old = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = path.join(home, ".claude");
  try { assert.deepStrictEqual(require("../src/automem").newLines(L.paths(v)).map((x) => x.text), ["Deploys go out at 0% traffic first"]); }
  finally { if (old === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = old; }
});

test("a failing command, then a similar one that works, becomes a known-error candidate (no model)", () => {
  const v = freshVault(), P = L.paths(v);
  const fail = (cmd, err, sid = "f1") => hook("post-tool.js", v, { session_id: sid, hook_event_name: "PostToolUseFailure", tool_name: "Bash", tool_input: { command: cmd }, error: err });
  const ok = (cmd, sid = "f1") => hook("post-tool.js", v, { session_id: sid, hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command: cmd }, tool_response: { stdout: "done" } });
  fail("npm run build", "Error: Cannot find module 'vite' imported from /w/app/build.js");
  ok("npm run build");
  assert.ok(!fs.existsSync(P.auto) || !fs.readdirSync(P.auto).some((f) => /freefix/.test(f)), "the same command again is a retry, not a fix");
  fail("npm run build", "Error: Cannot find module 'vite' imported from /w/app/build.js");
  ok("ls -la");
  ok("npm install && npm run build");
  const file = fs.readdirSync(P.auto).find((f) => /freefix/.test(f));
  assert.ok(file, "candidate written");
  const c = require("../src/candidates").all(P).find((x) => x.kind === "known-error");
  assert.match(c.body, /^error: Error: Cannot find module 'vite' imported from .*$/m);
  assert.match(c.body, /^fix: ran `npm install && npm run build` instead of `npm run build`$/m);
  // Accepting it files the line like any known error.
  require("../src/candidates").run(["--vault", v, "accept", c.id]);
  assert.match(fs.readFileSync(P.knownErrors, "utf8"), /Cannot find module 'vite'/);
  fail("npm run build", "Error: Cannot find module 'vite' imported from /w/app/build.js", "f2");
  ok("npm install && npm run build", "f2");
  assert.strictEqual(require("../src/candidates").all(P).filter((x) => x.kind === "known-error").length, 1, "an error already known is not proposed again");
});

test("hints learn: a page hinted again and again but never opened needs a much stronger match", () => {
  const stat = { hints: 4, opens: 0 };
  assert.strictEqual(W.hintBar(stat, 1.5), 3);
  assert.strictEqual(W.hintBar({ hints: 5, opens: 2 }, 1.5), 1.2);
  assert.strictEqual(W.hintBar(undefined, 1.5), 1.5);
  const v = freshVault(), P = L.paths(v);
  for (let i = 0; i < 4; i++) L.logAccess(P, "hint", { page: "billing" });
  L.logAccess(P, "read", { page: "other" });
  assert.deepStrictEqual(W.hintStats(P).billing, { hints: 4, opens: 0 });
  L.logAccess(P, "read", { page: "billing" });
  assert.deepStrictEqual(W.hintStats(P).billing, { hints: 4, opens: 1 });
});

test("the weekly check compares with the last one", () => {
  const v = freshVault(), P = L.paths(v);
  const Wk = require("../src/weekly");
  fs.writeFileSync(path.join(v, ".weekly-history.json"), JSON.stringify([{ day: "2026-01-01", items: 9, search: "5/10", open: 2, pending: 0, spent: 0.1 }]));
  Wk.build(P);
  const text = fs.readFileSync(path.join(v, ".weekly-report.md"), "utf8");
  assert.match(text, /^Since the last check \(2026-01-01\): things for the user \d+ \(was 9\), .*open to-dos \d+ \(was 2\), proposals waiting 0, spent USD 0\.00 on sleep in the last 7 days\.$/m);
  const h = JSON.parse(fs.readFileSync(path.join(v, ".weekly-history.json"), "utf8"));
  assert.strictEqual(h.length, 2);
  assert.strictEqual(h[1].day, L.today());
  assert.match(fs.readFileSync(path.join(v, ".gitignore"), "utf8"), /^\.weekly-history\.json$/m);
});

test("the start note's weekly line is short, and long pages are named once while the list waits", () => {
  const v = freshVault(), P = L.paths(v);
  fs.mkdirSync(path.join(v, "raw"), { recursive: true });
  fs.writeFileSync(path.join(v, "raw", "s.md"), "x");
  page(v, "concepts", "huge", "Huge", "A long page.", `See [[how-this-vault-works]].\n\n## A\n${"word ".repeat(4000)}`);
  require("../src/weekly").build(P);
  const line = require("../src/weekly").cueLine(P);
  assert.ok(L.tokensEst(line) <= 40, `${L.tokensEst(line)} tokens`);
  const cue = require("../src/cue").build(P, v);
  assert.match(cue, /Weekly check \(/);
  assert.doesNotMatch(cue, /Long page/, "the weekly list holds it with its split plan");
});
