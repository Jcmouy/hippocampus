// 0.10.2: a restored candidate is not called about to expire, and decay reads Windows-style paths in pages.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const cp = require("child_process");
const L = require("../src/lib");

const ROOT = path.join(__dirname, "..");
const env = (home) => ({ ...process.env, HOME: home, USERPROFILE: home, CLAUDE_BIN: "/nonexistent/claude", CLAUDE_PLUGIN_ROOT: "", GIT_CONFIG_NOSYSTEM: "1" });
const hippo = (args, home) => cp.spawnSync(process.execPath, [path.join(ROOT, "bin", "hippo.js"), ...args], { encoding: "utf8", env: env(home) });
const day = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
function vault() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "hippo-0102-"));
  const v = path.join(home, "vault");
  hippo(["init", v], home);
  return { home, v, P: L.paths(v) };
}

test("a candidate brought back with undo is not called about to expire at session start", () => {
  const { home, v, P } = vault();
  fs.mkdirSync(P.auto, { recursive: true });
  fs.writeFileSync(path.join(P.auto, `${day(40)}-aaaa1111.md`), "---\nstatus: candidate\n---\n### aaaa1111-C1 [lesson/process] Old lesson about caches\nClear the cache after upgrades.\n");
  require("../src/candidates").expire(P);
  hippo(["candidates", "undo", "aaaa1111-C1", "--vault", v], home);
  const cue = require("../src/cue").build(P, "/tmp/p");
  assert.match(cue, /Candidates awaiting the user's review: 1/);
  assert.doesNotMatch(cue, /leave the queue/);
});

test("decay reads a page's Windows-style paths as the same file, and skips absolute ones", () => {
  const D = require("../src/decay");
  assert.deepStrictEqual(D.namedFiles("see src\\lib\\cart.ts, C:\\Users\\x\\a.js, wiki\\index.md and src/b.js"), ["src/lib/cart.ts", "src/b.js"]);
});
