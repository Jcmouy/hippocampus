"use strict";
// Tests for 0.4.2: backslashes in quoted lists, values that start with --, npm installs on Windows.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const L = require("../src/lib");
const { freshVault, tmp, ROOT } = require("./helpers");

test("a quoted Windows path in an inline list keeps its backslashes", () => {
  const { fm } = L.fmOf('---\ntriggers: ["C:\\proj\\app", "say \\"hi\\"", "C:\\\\x"]\n---\nb');
  assert.deepStrictEqual(fm.triggers, ["C:\\proj\\app", 'say "hi"', "C:\\x"]);
});

test("a value that starts with -- is kept; a bare flag still counts as missing", () => {
  assert.strictEqual(L.opt(["--fix", "--force fixed it"], "--fix"), "--force fixed it");
  assert.strictEqual(L.opt(["--max", "--vault", "x"], "--max", "3"), "3");
  assert.deepStrictEqual(L.positional(["add", "--fix", "--force fixed", "the", "error"], ["--fix"]), ["add", "the", "error"]);
  const v = freshVault();
  const r = cp.spawnSync(process.execPath, [path.join(ROOT, "bin", "hippo.js"), "errors", "add", "module not found express", "--fix", "--save the dependency", "--vault", v], { encoding: "utf8" });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(fs.readFileSync(L.paths(v).knownErrors, "utf8"), /fix: --save the dependency/);
});

test("npm's claude.cmd resolves to the program beside it (claude.exe first, then cli.js)", () => {
  const { npmTarget } = require("../src/sleep");
  const d = tmp(), pkg = path.join(d, "node_modules", "@anthropic-ai", "claude-code");
  const cmd = path.join(d, "claude.cmd");
  assert.strictEqual(npmTarget(cmd), null);
  fs.mkdirSync(path.join(pkg, "bin"), { recursive: true });
  fs.writeFileSync(path.join(pkg, "cli.js"), "");
  assert.deepStrictEqual(npmTarget(cmd), { file: process.execPath, pre: [path.join(pkg, "cli.js")] });
  fs.writeFileSync(path.join(pkg, "bin", "claude.exe"), "");
  assert.deepStrictEqual(npmTarget(cmd), { file: path.join(pkg, "bin", "claude.exe"), pre: [] });
  assert.strictEqual(npmTarget(path.join(d, "claude.exe")), null);
});

test("on Windows, an npm install with cli.js runs without the shell and gets its arguments intact", { skip: process.platform !== "win32" }, () => {
  const d = tmp(), pkg = path.join(d, "node_modules", "@anthropic-ai", "claude-code");
  fs.mkdirSync(pkg, { recursive: true });
  fs.writeFileSync(path.join(pkg, "cli.js"), "process.stdout.write(JSON.stringify(process.argv.slice(2)));\n");
  const cmd = path.join(d, "claude.cmd");
  fs.writeFileSync(cmd, "@echo this shim should not run\r\n");
  const r = require("../src/sleep").spawnClaude(cmd, ["-p", "--tools", "", "--model", "a b"]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.deepStrictEqual(JSON.parse(r.stdout), ["-p", "--tools", "", "--model", "a b"]);
});
