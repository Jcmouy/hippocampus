"use strict";
// 0.6.6: hippo init on a folder that already has a wiki adds the missing structure but not the sample pages.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const { tmp, ROOT } = require("./helpers");

const NO_CLAUDE = { ...process.env, CLAUDE_BIN: path.join(tmp(), "no-such-claude") };
const hippo = (args) => cp.spawnSync(process.execPath, [path.join(ROOT, "bin", "hippo.js"), ...args], { encoding: "utf8", env: NO_CLAUDE, cwd: tmp() });

test("init on an existing wiki leaves out the sample pages, so lint stays clean", () => {
  const dir = path.join(tmp(), "vault");
  fs.mkdirSync(path.join(dir, "wiki"), { recursive: true });
  fs.writeFileSync(path.join(dir, "wiki", "index.md"), "# Index\n\nNo pages yet.\n");
  const r = hippo(["init", dir]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /already has a wiki, so the template's \d+ sample page\(s\) were not added/);
  assert.ok(!fs.existsSync(path.join(dir, "wiki", "concepts", "how-this-vault-works.md")));
  assert.ok(!fs.existsSync(path.join(dir, "wiki", "lessons", "lesson-verify-memory-before-asserting.md")));
  assert.ok(!fs.existsSync(path.join(dir, "wiki", "syntheses", "golden-questions.md")));
  assert.strictEqual(fs.readFileSync(path.join(dir, "wiki", "index.md"), "utf8"), "# Index\n\nNo pages yet.\n");
  for (const f of ["known-errors.md", "open-loops.md", "CLAUDE.md", path.join("wiki", "log.md"), path.join("githooks", "pre-commit")])
    assert.ok(fs.existsSync(path.join(dir, f)), `${f} should be added`);
  const lint = hippo(["lint", "--vault", dir]);
  assert.doesNotMatch(lint.stdout, /ERROR/);
});

test("init on a new folder still adds the sample pages", () => {
  const dir = path.join(tmp(), "vault");
  const r = hippo(["init", dir]);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /sample page/);
  assert.ok(fs.existsSync(path.join(dir, "wiki", "concepts", "how-this-vault-works.md")));
  assert.ok(fs.existsSync(path.join(dir, "wiki", "syntheses", "golden-questions.md")));
});
