"use strict";
// 0.10.46: from real use. A CLAUDE.md that still names the old vault scripts (node tools/wiki-find.js and the like)
// sent a session to files that were gone; doctor and the session cue now name the line and the hippo command in its
// place. The batch's commit command also takes the .gitignore lines that Hippocampus added.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const L = require("../src/lib");
const S = require("../src/stale");
const { freshVault } = require("./helpers");

const day = (n) => L.dayOf(Date.now() + n * 864e5);

test("an old script named in the vault's CLAUDE.md is found, with the hippo command that replaces it", () => {
  const v = freshVault(), P = L.paths(v);
  fs.writeFileSync(path.join(v, "CLAUDE.md"), "Run `node tools/wiki-lint.js` after every change.\nSearch: node tools/wiki-find.js <terms>\nBuild: node tools/build.js\nAlso node mytools/recall.js\n");
  const found = S.scanFile(path.join(v, "CLAUDE.md"));
  assert.deepStrictEqual(found.map((x) => [x.line, x.cmd]), [[1, "hippo lint"], [2, "hippo find"]], "only scripts that hippo replaces, under a tools folder");
  assert.match(S.label(found[1]), /line 2: tools\/wiki-find\.js no longer exists, hippo find replaces it/);
  fs.mkdirSync(path.join(v, "tools"));
  fs.writeFileSync(path.join(v, "tools", "wiki-lint.js"), "");
  assert.deepStrictEqual(S.scanFile(path.join(v, "CLAUDE.md")).map((x) => x.line), [2], "a script that still exists is not old");
  assert.ok(S.files(P, v).length >= 2);
});

test("the session cue warns about an old command in the global CLAUDE.md, and stops once the line changes", () => {
  const v = freshVault(), home = fs.mkdtempSync(path.join(os.tmpdir(), "hippo-home-"));
  const was = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = home;
  try {
    const P = L.paths(v), g = path.join(home, "CLAUDE.md");
    fs.writeFileSync(g, `Past work: node ${path.join(v, "tools", "recall.js").replace(/\\/g, "/")} <terms>\n`);
    const cue = require("../src/cue").build(P, os.tmpdir());
    assert.match(cue, /Old command in an instruction file: .*CLAUDE\.md line 1: .*tools\/recall\.js no longer exists, hippo recall replaces it/);
    assert.match(cue, /never edit it without their yes/);
    fs.writeFileSync(g, "Past work: hippo recall <terms>\n");
    assert.doesNotMatch(require("../src/cue").build(P, os.tmpdir()), /Old command/);
  } finally {
    if (was === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = was;
  }
});

test("the old-script names follow the commands hippo has", () => {
  const bin = fs.readFileSync(path.join(__dirname, "..", "bin", "hippo.js"), "utf8");
  const block = bin.slice(bin.indexOf("const COMMANDS = {"), bin.indexOf("};", bin.indexOf("const COMMANDS = {")));
  const names = [...block.matchAll(/^ {2}([a-z]+):/gm)].map((m) => m[1]);
  assert.deepStrictEqual([...S.COMMANDS].sort(), names.sort());
  assert.strictEqual(S.commandFor("wiki-find"), "find");
  assert.strictEqual(S.commandFor("build"), "");
});

const git = (v, ...a) => spawnSync("git", ["-C", v, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8" });

test("the batch's commit command takes the .gitignore lines it added, and leaves the user's own edits out", () => {
  const B = require("../src/batch");
  const v = freshVault(), P = L.paths(v), gi = path.join(v, ".gitignore");
  fs.writeFileSync(gi, "# an older vault\n.env*\n");
  fs.writeFileSync(P.loops, `# Open loops\n\n- [ ] ${day(-80)} (web) Pick a nicer font for the footer\n`);
  git(v, "init", "-q"); git(v, "add", "-A"); git(v, "commit", "-qm", "start");
  B.apply(P);
  assert.match(B.commitCommand(P), / add open-loops\.md.* \.gitignore && /);
  const cmd = B.commitCommand(P).replace(/^git -C \S+ /, "").split(" && ")[0].split(" ").slice(1);
  git(v, "add", ...cmd); git(v, "commit", "-qm", "batch");
  assert.strictEqual(git(v, "status", "--porcelain", "--", ".gitignore").stdout, "", "git status stays clean");
  fs.appendFileSync(gi, "secret-notes/\n");
  assert.doesNotMatch(B.commitCommand(P), /\.gitignore/, "a change of the user's own stays out of the command");
});
