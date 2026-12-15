"use strict";
// Tests for 0.4.4: fixes from a fourth review.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const L = require("../src/lib");
const { freshVault, tmp, ROOT } = require("./helpers");

const NO_CLAUDE = { ...process.env, CLAUDE_BIN: path.join(tmp(), "no-such-claude") };
const hippo = (args, opts = {}) => cp.spawnSync(process.execPath, [path.join(ROOT, "bin", "hippo.js"), ...args], { encoding: "utf8", env: NO_CLAUDE, ...opts });
const hook = (name, v, input) => cp.spawnSync(process.execPath, [path.join(ROOT, "hooks", name), "--vault", v], { encoding: "utf8", input: JSON.stringify(input), env: NO_CLAUDE });

test("the known-error hook ignores ordinary output that only has words like else or every", () => {
  const v = freshVault(), P = L.paths(v);
  fs.appendFileSync(P.knownErrors, "- error: every file listed done | fix: nothing to fix\n");
  const ok = hook("post-tool.js", v, { hook_event_name: "PostToolUse", session_id: "s1", tool_response: { stdout: "every file listed, done" } });
  assert.strictEqual(ok.stdout, "");
  const code = hook("post-tool.js", v, { hook_event_name: "PostToolUse", session_id: "s2", tool_response: { stdout: "ENOENT every file listed done" } });
  assert.match(code.stdout, /nothing to fix/, "a real error code still counts");
});

test("candidates: --note stops at the next flag", () => {
  const v = freshVault(), P = L.paths(v);
  fs.mkdirSync(P.auto, { recursive: true });
  fs.writeFileSync(path.join(P.auto, "x.md"), "---\n---\n### abc-C1 [lesson/process] T\nbody\n");
  assert.strictEqual(hippo(["candidates", "reject", "abc-C1", "--note", "too", "vague", "--page", "foo", "--vault", v]).status, 0);
  const d = L.readJsonl(P.decisions)[0];
  assert.strictEqual(d.note, "too vague");
  assert.strictEqual(d.page, "foo");
});

test("the MCP server ignores a line that is not a request object instead of crashing", () => {
  const v = freshVault();
  const r = hippo(["mcp", "--vault", v], { input: 'null\n[1]\n{"jsonrpc":"2.0","id":7,"method":"tools/list","params":null}\n' });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(JSON.parse(r.stdout.trim()).id, 7);
});

test("recall matches words with or without accents", () => {
  const recall = require("../src/recall");
  const v = freshVault(), P = L.paths(v);
  fs.writeFileSync(path.join(P.episodes, "2026-01-01-aaaa-x.md"), "---\ndate: 2026-01-01\ntitle: Configuración del servidor\nsummary: se cambió la configuración\n---\n");
  assert.strictEqual(recall.episodes(P, ["configuracion"]).length, 1);
});

test("capTokens keeps the start of one long line instead of dropping it", () => {
  const out = L.capTokens("x".repeat(100), 5);
  assert.ok(out.startsWith("xxxxx"));
});

test("expandHome expands ~ and ~/ only", () => {
  assert.strictEqual(L.expandHome("~foo"), "~foo");
  assert.ok(!L.expandHome("~/brain").startsWith("~"));
});

test("sleep keeps lesson kinds to the known four, so a candidate header can't break", () => {
  const sleep = require("../src/sleep");
  const v = freshVault(), P = L.paths(v);
  const tr = { session: "kind0000-1111", cwd: v, start: "2026-01-02T00:00:00Z", end: "", turns: [] };
  const r = sleep.writeOutputs(P, tr, { title: "T", summary: "S", lessons: [{ title: "Odd kind", text: "Run the tests before pushing every time.", evidence: "e", kind: "mistake] fake" }] });
  const t = fs.readFileSync(r.candFile, "utf8");
  assert.match(t, /\[lesson\/process\] Odd kind/);
  assert.strictEqual(require("../src/candidates").all(P).length, 1);
});

test("restore never overwrites a newer page with the same name", () => {
  const v = freshVault(), P = L.paths(v);
  const f = path.join(P.wiki, "concepts", "twin.md");
  const page = (s) => `---\ntitle: Twin\ntype: concept\nstatus: draft\ntldr: ${s}\n---\n${s}\n`;
  fs.writeFileSync(f, page("old"));
  assert.strictEqual(hippo(["decay", "--vault", v, "--apply", "twin"]).status, 0);
  fs.writeFileSync(f, page("new"));
  const r = hippo(["decay", "--vault", v, "--restore", "twin"]);
  assert.strictEqual(r.status, 1);
  assert.match(fs.readFileSync(f, "utf8"), /new/);
  assert.ok(fs.existsSync(path.join(P.wiki, "archive", "twin.md")));
});

test("decay does not report a page with no dates as unused for 9999 days", () => {
  const v = freshVault(), P = L.paths(v);
  fs.writeFileSync(path.join(P.wiki, "concepts", "nodate.md"), "---\ntitle: N\ntype: concept\n---\nx\n");
  const rows = require("../src/decay").report(P);
  assert.ok(!JSON.stringify(rows).includes("9999"));
});

test("bench --live checks the daily budget before every call", { skip: process.platform === "win32" && "uses a shell-script fake claude" }, () => {
  const v = freshVault(), P = L.paths(v);
  fs.writeFileSync(path.join(P.wiki, "syntheses", "golden-questions.md"), "- Q: what is it? | page: how-this-vault-works | expect: vault\n");
  fs.writeFileSync(P.config, JSON.stringify({ sleep: { maxUsdPerDay: 0.5 } }));
  const dir = tmp(), calls = path.join(dir, "calls"), fake = path.join(dir, "claude");
  fs.writeFileSync(fake, `#!/bin/sh\necho x >> "${calls}"\ncat > /dev/null\necho '{"result":"the vault","total_cost_usd":0.5}'\n`);
  fs.chmodSync(fake, 0o755);
  const r = hippo(["bench", "--vault", v, "--live", "--json"], { env: { ...process.env, CLAUDE_BIN: fake } });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.strictEqual(fs.readFileSync(calls, "utf8").trim().split("\n").length, 1, "the second call waits for tomorrow");
});

test("the map does not call a link to an archived page broken", () => {
  const v = freshVault(), P = L.paths(v);
  fs.mkdirSync(path.join(P.wiki, "archive"), { recursive: true });
  fs.writeFileSync(path.join(P.wiki, "archive", "gone.md"), "---\ntitle: Gone\n---\n");
  fs.writeFileSync(path.join(P.wiki, "concepts", "here.md"), "---\ntitle: Here\n---\nsee [[gone]] and [[nowhere]]\n");
  const g = require("../src/map").graph(P);
  assert.deepStrictEqual(g.broken.map((b) => b.to), ["nowhere"]);
});

test("hippo --version prints the package version", () => {
  const r = hippo(["--version"]);
  assert.strictEqual(r.stdout.trim(), require("../package.json").version);
});

test("init keeps a git hooks folder the user already set", () => {
  const dir = path.join(tmp(), "v");
  fs.mkdirSync(dir, { recursive: true });
  if (cp.spawnSync("git", ["-C", dir, "init", "-q"]).status !== 0) return;
  cp.spawnSync("git", ["-C", dir, "config", "core.hooksPath", "my-hooks"]);
  require("../src/init").init(dir);
  assert.strictEqual(cp.spawnSync("git", ["-C", dir, "config", "--get", "core.hooksPath"], { encoding: "utf8" }).stdout.trim(), "my-hooks");
});

test("scan says so when the folder does not exist", () => {
  const r = hippo(["scan", path.join(tmp(), "nope")]);
  assert.strictEqual(r.status, 2);
  assert.match(r.stderr, /no folder/);
});

test("a settings file that does not parse stops sleep and bench --live, and doctor names it", () => {
  const v = freshVault(), P = L.paths(v);
  fs.writeFileSync(P.config, '{ "sleep": { "enabled": false }, }');
  assert.ok(L.config(P).error);
  const s = hippo(["sleep", "--catchup", "--verbose", "--vault", v]);
  assert.match(s.stdout, /does not parse/);
  assert.ok(!fs.existsSync(P.sleepState));
  const d = hippo(["doctor", "--vault", v]);
  assert.match(d.stdout, /FIX\s+settings file .hippocampus.json does not parse/);
});

test("files saved with a byte-order mark (some Windows editors) read normally", () => {
  const v = freshVault(), P = L.paths(v);
  const f = path.join(P.wiki, "concepts", "how-this-vault-works.md");
  fs.writeFileSync(f, "\uFEFF" + fs.readFileSync(f, "utf8"));
  fs.writeFileSync(P.loops, "\uFEFF- [ ] 2026-01-01 first loop\n");
  fs.writeFileSync(P.knownErrors, "\uFEFF- error: ECONNREFUSED connection refused | fix: start the db\n");
  const r = require("../src/lint").lint(P);
  assert.deepStrictEqual(r.errors, []);
  assert.strictEqual(L.openLoops(P).length, 1);
  assert.strictEqual(require("../src/errors").read(P).filter((k) => !k.unsafe).length, 1);
  assert.strictEqual(require("../src/scan").scan(v).length, 0);
  fs.writeFileSync(P.config, '\uFEFF{ "sleep": { "enabled": false } }');
  assert.strictEqual(L.config(P).error, "");
  assert.strictEqual(L.config(P).sleep.enabled, false);
});

test("an unknown command such as constructor prints the help instead of crashing", () => {
  const r = hippo(["constructor"]);
  assert.strictEqual(r.status, 2);
  assert.match(r.stdout, /hippo <command>/);
});

test("memory_find keeps max between 1 and 20", () => {
  const v = freshVault(), P = L.paths(v);
  const out = require("../src/mcp").call(P, "memory_find", { query: "vault", max: -3 });
  assert.match(out, /how-this-vault-works/);
});

test("a file problem is reported in one line, not a stack trace", () => {
  const v = freshVault();
  const r = hippo(["map", "--vault", v, "--out", tmp()]);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /^hippo map: EISDIR/);
  assert.ok(!/\n\s+at /.test(r.stderr));
});
