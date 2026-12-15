"use strict";
// Tests for 0.4.3: bench --live respects the sleep lock, restore of untyped pages, temp files ignored.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const L = require("../src/lib");
const { freshVault, tmp, ROOT } = require("./helpers");

const hippo = (args, opts = {}) => cp.spawnSync(process.execPath, [path.join(ROOT, "bin", "hippo.js"), ...args], { encoding: "utf8", ...opts });

test("bench --live waits for a running sleep job instead of racing it, and leaves the lock alone", () => {
  const v = freshVault(), P = L.paths(v);
  fs.writeFileSync(P.sleepLock, "12345");
  const r = hippo(["bench", "--vault", v, "--live", "--json"], { env: { ...process.env, CLAUDE_BIN: path.join(tmp(), "no-such-claude") } });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(JSON.stringify(JSON.parse(r.stdout).live), /sleep job is running/);
  assert.ok(fs.existsSync(P.sleepLock), "the other run's lock is kept");
});

test("bench --live releases the lock when it is done", () => {
  const v = freshVault(), P = L.paths(v);
  hippo(["bench", "--vault", v, "--live", "--max", "1", "--json"], { env: { ...process.env, CLAUDE_BIN: path.join(tmp(), "no-such-claude") } });
  assert.ok(!fs.existsSync(P.sleepLock));
});

test("restoring an archived page with no type puts it in concepts/", () => {
  const v = freshVault(), P = L.paths(v);
  const f = path.join(P.wiki, "concepts", "odd-page.md");
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, "---\ntitle: Odd\ntldr: no type here\n---\nbody\n");
  assert.strictEqual(hippo(["decay", "--vault", v, "--apply", "odd-page"]).status, 0);
  assert.strictEqual(hippo(["decay", "--vault", v, "--restore", "odd-page"]).status, 0);
  assert.ok(fs.existsSync(f));
  assert.ok(!fs.existsSync(path.join(P.wiki, "undefineds")));
});

test("new vaults ignore leftover temp files", () => {
  const v = freshVault();
  assert.match(fs.readFileSync(path.join(v, ".gitignore"), "utf8"), /^\*\.tmp$/m);
});
