"use strict";
// Tests for 0.6.4: clear errors without a vault, no stray files, and small CLI fixes found in the third review.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const { ROOT, tmp, freshVault } = require("./helpers");
const L = require("../src/lib");

const BIN = path.join(ROOT, "bin", "hippo.js");
function hippo(args, opts = {}) {
  const home = tmp();
  const env = { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: path.join(home, ".claude"), CLAUDE_BIN: "/nonexistent/claude", ...opts.env };
  delete env.HIPPO_HOME;
  return cp.spawnSync(process.execPath, [BIN, ...args], { encoding: "utf8", env, cwd: opts.cwd || home });
}

test("commands that need a vault say so in one line, and create nothing", () => {
  const v = path.join(tmp(), "missing");
  for (const args of [["find", "docker"], ["cue"], ["candidates", "list"], ["pack", "export"], ["errors", "list"], ["metrics"]]) {
    const r = hippo([...args, "--vault", v]);
    assert.strictEqual(r.status, 1, args.join(" "));
    assert.match(r.stderr, /No vault at .*run hippo init first/);
  }
  const r = hippo(["recall", "docker", "--vault", v]); // recall reads Claude Code's transcripts, so it still runs
  assert.strictEqual(r.status, 0);
  assert.ok(!fs.existsSync(v), "no vault folder or access log was created");
});

test("a search does not create a missing vault folder to log itself", () => {
  const v = path.join(tmp(), "gone");
  L.logAccess(L.paths(v), "find", { q: "x" });
  assert.ok(!fs.existsSync(v));
});

test("candidates show: usage without an id, exit 1 for an unknown id", () => {
  const v = freshVault();
  assert.strictEqual(hippo(["candidates", "show", "--vault", v]).status, 2);
  const r = hippo(["candidates", "show", "nope", "--vault", v]);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /candidate not found: nope/);
});

test("sleep with no mode prints its usage and exits 2", () => {
  const r = hippo(["sleep", "--vault", freshVault()]);
  assert.strictEqual(r.status, 2);
  assert.match(r.stderr, /usage: hippo sleep/);
});

test("pack export with no lessons writes no file", () => {
  const v = freshVault();
  for (const f of fs.readdirSync(path.join(v, "wiki", "lessons"))) fs.unlinkSync(path.join(v, "wiki", "lessons", f));
  const cwd = tmp();
  const r = hippo(["pack", "export", "--vault", v], { cwd });
  assert.strictEqual(r.status, 0);
  assert.match(r.stdout, /no lessons to export/);
  assert.deepStrictEqual(fs.readdirSync(cwd), []);
});

test("lint tells how to finish an auto-accepted draft that only the index links to", () => {
  const v = freshVault();
  fs.writeFileSync(path.join(v, "wiki", "lessons", "lesson-auto-one.md"), "---\ntitle: Auto one\ntype: lesson\nstatus: draft\nconfidence: low\ncreated: 2026-12-15\nupdated: 2026-12-15\ntags: [lesson, auto-accepted]\ntldr: x\norigin: auto-accepted candidate abcd1234-C1\n---\n\nx\n");
  const idx = path.join(v, "wiki", "index.md");
  fs.writeFileSync(idx, fs.readFileSync(idx, "utf8").replace(/^## Lessons\s*$/m, "## Lessons\n- [[lesson-auto-one]] - x (draft, auto-accepted)"));
  const r = hippo(["lint", "--vault", v]);
  assert.match(r.stdout, /auto-accepted draft not linked from another page yet.*hippo candidates undo abcd1234-C1/);
  assert.doesNotMatch(r.stdout, /orphan/);
});

test("undo of an auto-accepted known error says so when its line is already gone", () => {
  const v = freshVault();
  const P = L.paths(v);
  L.appendJsonl(P.decisions, { id: "abcd1234-C2", decision: "accepted", auto: true, ts: new Date().toISOString(), error: "ECONNREFUSED 5432", kind: "known-error" });
  const r = require("../src/autoaccept").undo(P, "abcd1234-C2");
  assert.ok(r.ok);
  assert.match(r.why, /no longer in known-errors\.md/);
});

test("the MCP server answers a line that is not JSON with a parse error, and an empty page name with a hint", () => {
  const v = freshVault();
  const input = ["not json", "", JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "memory_read_page", arguments: {} } })].join("\n") + "\n";
  const r = cp.spawnSync(process.execPath, [BIN, "mcp", "--vault", v], { input, encoding: "utf8" });
  const out = r.stdout.trim().split("\n").map((l) => JSON.parse(l));
  assert.strictEqual(out.length, 2);
  assert.deepStrictEqual(out[0], { jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } });
  assert.match(out[1].result.content[0].text, /Give the page name/);
});

// ---- contradiction detector: word order of Spanish and Portuguese, versions, plans ----
const Cf = require("../src/conflicts");
function pairOf(a, b) {
  const v = freshVault();
  const w = (n, title, type, upd, body) => fs.writeFileSync(path.join(v, "wiki", type === "entity" ? "entities" : "concepts", `${n}.md`),
    `---\ntitle: ${title}\ntype: ${type}\nstatus: draft\nconfidence: low\ncreated: 2026-01-01\nupdated: ${upd}\nsources: [x]\ntldr: x\n---\n${body}\n`);
  w("app", "App", "entity", "2026-01-01", a);
  w("notes", "Notes", "concept", "2026-02-01", `In [[app]]: ${b}`);
  return Cf.find(L.paths(v)).map((f) => f.attribute);
}

test("'el timeout de la API' is the timeout, as 'the API timeout' is", () => {
  assert.deepStrictEqual(pairOf("The API timeout is 30 seconds.", "El timeout de la API es de 45 segundos."), ["timeout"]);
  assert.deepStrictEqual(pairOf("The API timeout is 30 seconds.", "El timeout de la API es de 30 segundos."), []);
  assert.deepStrictEqual(pairOf("The timeout of the connection to the API is 30 s.", "El timeout de conexi\u00F3n de la API es de 60 segundos."), ["timeout"]);
});

test("a version belongs to what it versions, and 20 agrees with 20.11", () => {
  assert.deepStrictEqual(pairOf("Node version 20.", "Node version 20.11."), []);
  assert.deepStrictEqual(pairOf("Node version 20. Python version 3.12.", "La versi\u00F3n de Node es 20 y la de Python es 3.12."), []);
  assert.deepStrictEqual(pairOf("Node version 20. Python version 3.12.", "La versi\u00F3n de Node es 22 y la de Python es 3.12."), ["node version"]);
  assert.deepStrictEqual(pairOf("Postgres 15 is installed.", "Postgres 16 runs here."), ["postgres version"]);
});

test("a plan is not a current claim", () => {
  assert.deepStrictEqual(pairOf("Postgres 15 is installed.", "Upgrade to Postgres 16 next week."), []);
  assert.deepStrictEqual(pairOf("Postgres 15 is installed.", "Vamos a pasar a Postgres 16."), []);
});

test("servers, servidores and release dates in Spanish are compared too", () => {
  assert.deepStrictEqual(pairOf("We have 3 servers.", "Tenemos 4 servidores."), ["server"]);
  assert.deepStrictEqual(pairOf("We have 3 servers.", "Tenemos 3 servidores."), []);
  assert.deepStrictEqual(pairOf("Released on 2026-03-01.", "Lanzado el 2 de marzo de 2026."), ["released"]);
  assert.deepStrictEqual(pairOf("Released on 2026-03-01.", "Lanzado el 1 de marzo de 2026."), []);
});

test("undo finds an auto-accepted known error whose text was cleaned when it was written", () => {
  const v = freshVault();
  const P = L.paths(v);
  const raw = "permission denied for user admin@example.com on table orders";
  assert.ok(require("../src/errors").add(P, raw, "grant select to the app role"));
  L.appendJsonl(P.decisions, { id: "abcd1234-C3", decision: "accepted", auto: true, ts: new Date().toISOString(), error: raw, kind: "known-error" });
  const r = require("../src/autoaccept").undo(P, "abcd1234-C3");
  assert.match(r.why, /removed its line/);
  assert.doesNotMatch(fs.readFileSync(P.knownErrors, "utf8"), /permission denied/);
});
