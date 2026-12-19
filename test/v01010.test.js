// 0.10.10: an option that takes a value but got none stops with one line (exit 2) instead of being ignored, so
// `hippo decay --apply` with no page no longer just prints the report.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const BIN = path.join(__dirname, "..", "bin", "hippo.js");
const vault = fs.mkdtempSync(path.join(os.tmpdir(), "hippo-01010-"));
const run = (...args) => spawnSync(process.execPath, [BIN, ...args], { encoding: "utf8", env: { ...process.env, HOME: vault, CLAUDE_BIN: "/nonexistent/claude" } });
spawnSync(process.execPath, [BIN, "init", vault, "--no-install"], { encoding: "utf8", env: { ...process.env, HOME: vault, USERPROFILE: vault, CLAUDE_CONFIG_DIR: path.join(vault, ".claude"), CLAUDE_BIN: "/nonexistent/claude" } });

test("an option with no value stops with a clear error", () => {
  for (const args of [["decay", "--apply"], ["decay", "--restore"], ["recall", "x", "--project"], ["find", "x", "--max", "--json"], ["map", "--out"], ["errors", "add", "x", "--fix"]]) {
    const r = run(...args, "--vault", vault);
    assert.strictEqual(r.status, 2, args.join(" "));
    assert.match(r.stderr, /needs a value/, args.join(" "));
  }
  const end = run("decay", "--vault", vault, "--apply");
  assert.strictEqual(end.status, 2);
});

test("an option with its value still works", () => {
  assert.match(run("decay", "--restore", "nope", "--vault", vault).stderr, /page not found: nope/);
  assert.strictEqual(run("find", "lesson", "--max", "2", "--vault", vault).status, 0);
  assert.doesNotMatch(run("recall", "x", "--days", "-5", "--vault", vault).stderr, /needs a value/);
});
