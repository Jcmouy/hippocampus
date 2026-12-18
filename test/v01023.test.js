// 0.10.23: loop next says when the loop it waited for was dropped, not done; an unknown @size stays in the text and
// lint warns about it; other assistants can mark a loop small; the weekly review covers every decay list of loops and
// proposes quick ones; metrics counts "what should I do next".
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const cp = require("child_process");
const L = require("../src/lib");
const { freshVault, ROOT } = require("./helpers");

const BIN = path.join(ROOT, "bin", "hippo.js");
const day = (n) => L.dayOf(Date.now() + n * 864e5);
const cli = (cwd, ...args) => cp.spawnSync(process.execPath, [BIN, ...args], { cwd, encoding: "utf8", env: { ...process.env, CLAUDE_BIN: "/nonexistent/claude" } });
const loops = (P, ...l) => fs.writeFileSync(P.loops, `# Open loops\n\n${l.join("\n")}\n`);
const dir = (name) => { const d = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "hippo-")), name); fs.mkdirSync(d); return d; };

test("loop next says the loop it waited for was dropped, not done", () => {
  const v = freshVault(), P = L.paths(v), elsewhere = dir("neutral");
  loops(P, `- [ ] ${day(-20)} (web) migrate the billing tables`, `- [ ] ${day(-19)} (web) remove the old billing code @needs:"billing tables"`);
  require("../src/loop").edit(P, "drop", "migrate billing");
  const r = cli(elsewhere, "loop", "next", "--vault", v).stdout;
  assert.match(r, /^Next: .*old billing code\nWhy: the loop it waited for was dropped, not done/);
  assert.doesNotMatch(r, /is closed|is done/);
  loops(P, `- [ ] ${day(-20)} (web) migrate the billing tables`, `- [ ] ${day(-19)} (web) remove the old billing code @needs:"billing tables"`);
  require("../src/loop").edit(P, "close", "migrate billing");
  assert.match(cli(elsewhere, "loop", "next", "--vault", v).stdout, /^Next: .*old billing code\nWhy: the loop it waited for is done\./);
});

test("an unknown @size stays in the loop's text and lint warns about it", () => {
  const v = freshVault(), P = L.paths(v);
  assert.strictEqual(L.loopText(`${day(-5)} (web) fix the typo @size:quick`), `${day(-5)} (web) fix the typo @size:quick`);
  assert.strictEqual(L.loopText(`${day(-5)} (web) fix the typo @size:Small`), `${day(-5)} (web) fix the typo`);
  loops(P, `- [ ] ${day(-5)} (web) fix the typo @size:quick`, `- [ ] ${day(-4)} (web) rename the job @size:small`);
  const out = cli(v, "lint", "--vault", v);
  assert.match(out.stdout + out.stderr, /"@size:quick" is not a known size/);
  assert.doesNotMatch(out.stdout + out.stderr, /"@size:small" is not a known size/);
});

test("other assistants can mark a loop small, and take the mark off", () => {
  const v = freshVault(), P = L.paths(v);
  fs.writeFileSync(path.join(v, ".hippocampus.json"), JSON.stringify({ mcp: { editLoops: true } }));
  loops(P, `- [ ] ${day(-5)} (web) fix the typo in the readme`);
  const M = require("../src/mcp");
  const tool = M.tools(P).find((t) => t.name === "memory_update_loop");
  assert.ok(tool.inputSchema.properties.action.enum.includes("small"));
  assert.match(String(M.call(P, "memory_update_loop", { action: "small", words: "typo readme" })), /Marked small/);
  assert.match(fs.readFileSync(P.loops, "utf8"), /typo in the readme @size:small/);
  assert.match(String(M.call(P, "memory_update_loop", { action: "small", words: "typo readme", off: true })), /No longer marked small/);
  assert.doesNotMatch(fs.readFileSync(P.loops, "utf8"), /@size:/);
});

test("the weekly review covers gone branches, loops freed by a drop, and proposes quick ones", () => {
  const s = fs.readFileSync(path.join(ROOT, "skill", "brain-review", "SKILL.md"), "utf8");
  assert.match(s, /branch reminder it lists whose branch is in none of the known repositories/);
  assert.match(s, /freed by a dropped loop/);
  assert.match(s, /hippo loop small <words from it>/);
  assert.doesNotMatch(s.split("\n").find((l) => l.startsWith("allowed-tools:")), /loop small/);
});

test("metrics counts loop next and how many of its picks were done", () => {
  const v = freshVault(), P = L.paths(v), elsewhere = dir("neutral");
  loops(P, `- [ ] ${day(-100)} (other) rename the legacy cron job`, `- [ ] ${day(-5)} (other) fix the typo @size:small`);
  cli(elsewhere, "loop", "next", "--vault", v);
  cli(elsewhere, "loop", "next", "--quick", "--vault", v);
  require("../src/loop").edit(P, "close", "legacy cron");
  const m = require("../src/metrics").collect(P);
  assert.deepStrictEqual(m.nextLoop, { asked: 2, quick: 1, skipped: 0, picked: 2, pickedDone: 1 });
  assert.match(cli(v, "metrics", "--vault", v).stdout, /What to do next: asked 2 time\(s\) \(1 for a quick one\), 2 different loop\(s\) picked, 1 of them done since/);
});
