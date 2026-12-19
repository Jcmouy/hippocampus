"use strict";
// 0.10.45: from a review of 0.10.44. The batch keeps its undo file out of git in a vault made before 0.10.42, and other
// assistants are told when to call memory_batch.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const L = require("../src/lib");
const { freshVault } = require("./helpers");

const day = (n) => L.dayOf(Date.now() + n * 864e5);

test("the batch adds its undo file to the vault's .gitignore before it writes it", () => {
  const v = freshVault(), P = L.paths(v);
  const gi = path.join(v, ".gitignore");
  fs.writeFileSync(gi, "# an older vault\n.env*\n"); // made before 0.10.42: no batch or weekly files listed
  fs.writeFileSync(P.loops, `# Open loops\n\n- [ ] ${day(-80)} (web) Pick a nicer font for the footer\n`);
  require("../src/batch").apply(P);
  const g = fs.readFileSync(gi, "utf8");
  assert.match(g, /^\.batch-undo\.json$/m);
  assert.match(g, /^\.weekly-offers\.json$/m);
  assert.match(g, /^\.env\*$/m, "the lines already there stay");
  require("../src/batch").apply(P);
  assert.strictEqual((fs.readFileSync(gi, "utf8").match(/^\.batch-undo\.json$/gm) || []).length, 1, "added once");
});

test("other assistants are told when to call memory_batch", () => {
  assert.match(require("../src/mcp").INSTRUCTIONS, /call memory_batch and show its list; only the user applies it/);
  assert.match(require("../src/connect").AGENTS_BLOCK, /call memory_batch and show its list; only the user applies it/);
});
