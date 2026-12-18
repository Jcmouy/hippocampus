// 0.10.25: the session-start note shows each loop once; hippo loop next --skip (and memory_next_loop skip) gives
// "something else"; sleep marks a quick new follow-up with @size:small.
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
const times = (text, re) => (text.match(new RegExp(re, "g")) || []).length;

test("the session-start note shows a loop once, on its own line when it has one", () => {
  const v = freshVault(), P = L.paths(v), here = dir("shop"), cue = require("../src/cue");
  loops(P, `- [ ] ${day(-20)} (shop) migrate the billing tables`, `- [ ] ${day(-19)} (shop) remove the old billing code @needs:"billing tables"`, `- [ ] ${day(-2)} (shop) write the cart tests`);
  require("../src/loop").edit(P, "drop", "migrate billing");
  cli(here, "loop", "next", "--vault", v);
  const c = cue.build(P, here, { log: true, session: "s1" });
  assert.strictEqual(times(c, "old billing code"), 1, c);
  assert.match(c, /No longer held .*old billing code/);
  assert.match(c, /Open loops \(2\):\n {2}- .*cart tests/);
  // Only the picked loop is open: no empty list, one line for it.
  const v2 = freshVault(), P2 = L.paths(v2);
  loops(P2, `- [ ] ${day(-30)} (shop) rename the legacy cron job`);
  cli(here, "loop", "next", "--vault", v2);
  const c2 = cue.build(P2, here, { log: true, session: "s2" });
  assert.strictEqual(times(c2, "legacy cron job"), 1, c2);
  assert.match(c2, /Picked last time .*legacy cron job/);
  assert.doesNotMatch(c2, /Open loops/);
});

test("hippo loop next --skip gives the next best loop and changes nothing", () => {
  const v = freshVault(), P = L.paths(v), elsewhere = dir("neutral");
  loops(P, `- [ ] ${day(-50)} (x) rename the legacy cron job`, `- [ ] ${day(-5)} (x) write the cart tests`);
  const before = fs.readFileSync(P.loops, "utf8");
  assert.match(cli(elsewhere, "loop", "next", "--vault", v).stdout, /^Next: .*legacy cron job/);
  assert.match(cli(elsewhere, "loop", "next", "--skip", "cron", "--vault", v).stdout, /^Next: .*cart tests\nWhy: .*the other open loops/);
  assert.match(cli(elsewhere, "loop", "next", "--skip", "cron", "--skip", "cart", "--vault", v).stdout, /No open loop is free to move now \(2 skipped\)/);
  assert.match(cli(elsewhere, "loop", "next", "--skip", "zebra", "--vault", v).stdout, /No open loop has all of the words "zebra", so nothing was skipped/);
  assert.strictEqual(fs.readFileSync(P.loops, "utf8"), before);
  // A skipped pick is not brought back as "picked last time".
  assert.doesNotMatch(require("../src/cue").build(P, elsewhere, { log: true, session: "s3" }), /Picked last time .*legacy cron/);
  const M = require("../src/mcp");
  assert.match(String(M.call(P, "memory_next_loop", { context: elsewhere, skip: "cron" })), /^Next: .*cart tests/);
  assert.match(String(M.call(P, "memory_next_loop", { context: elsewhere, skip: ["cron", "cart"] })), /2 skipped/);
  assert.ok(M.tools(P).find((t) => t.name === "memory_next_loop").inputSchema.properties.skip);
});

test("sleep marks a quick new follow-up as small, and accepting it keeps the mark", () => {
  const v = freshVault(), P = L.paths(v), S = require("../src/sleep");
  assert.match(S.PROMPT("x", "y"), /end its text with @size:small/);
  const t = { session: "abcd1234abcd1234", cwd: "/tmp/web", start: "2026-12-15T10:00:00Z", turns: [{ role: "U", text: "quick one later: fix the typo in the footer" }] };
  S.writeOutputs(P, t, { title: "x", summary: "s", open_loops: ["Fix the typo in the footer @size:small"] }, [], [], S.relatedLoops(P, t, 20));
  const C = require("../src/candidates");
  const nl = C.all(P).find((x) => x.kind === "open-loop");
  assert.strictEqual(cli(v, "candidates", "accept", nl.id, "--vault", v).status, 0);
  assert.ok(L.openLoops(P).some((l) => /typo in the footer/.test(l) && L.loopSmall(l)));
});
