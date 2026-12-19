"use strict";
// 0.10.44: from a review of 0.10.43. An undone batch leaves no false "snoozed before" behind, and the undo message says
// what really happened. Two ideas: put back one change of the batch by its number, and the batch list for other
// assistants through the read-only MCP server.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const L = require("../src/lib");
const { freshVault } = require("./helpers");

const ROOT = path.join(__dirname, "..");
const hippo = (...args) => cp.spawnSync(process.execPath, [path.join(ROOT, "bin", "hippo.js"), ...args], { encoding: "utf8", env: { ...process.env, CLAUDE_BIN: "/nonexistent/claude" } });
const day = (n) => L.dayOf(Date.now() + n * 864e5);
const shown = (P, l) => {
  const k = require("../src/cue").loopKey(l);
  for (let i = 0; i < 6; i++) L.appendJsonl(P.access, { ts: new Date(Date.now() - (i % 3) * 864e5).toISOString(), tool: "cue-loops", session: `s${i}-${Math.random()}`, keys: [k] });
};

test("an undone batch never counts as having snoozed a to-do, and the undo message says only what happened", () => {
  const v = freshVault(), P = L.paths(v);
  fs.writeFileSync(P.loops, `# Open loops\n\n- [ ] ${day(-20)} (web) Write the release notes for the app\n`);
  const B = require("../src/batch");
  shown(P, L.openLoops(P)[0]);
  B.apply(P);
  const u = B.undo(P);
  assert.ok(u.ok);
  assert.ok(!/gone too/.test(u.message), u.message);
  shown(P, L.openLoops(P)[0]);
  assert.strictEqual(B.plan(P)[0].action, "snooze", "offered as a snooze again, not as a drop");
  // A forced undo over a later edit says so.
  B.apply(P);
  fs.appendFileSync(P.loops, `- [ ] ${L.today()} (web) A later to-do\n`);
  assert.match(B.undo(P, { force: true }).message, /The changes made after it are gone too/);
});

test("one change of the batch can be put back by its number, even after other edits", () => {
  const v = freshVault(), P = L.paths(v);
  fs.writeFileSync(P.loops, `# Open loops\n\n- [ ] ${day(-3)} (web) Send the contract to the agency, due on ${day(10)}\n- [ ] ${day(-80)} (web) Pick a nicer font for the footer\n- [ ] ${day(-20)} (web) Write the release notes for the app\n`);
  shown(P, L.openLoops(P)[2]);
  const B = require("../src/batch");
  const list = B.plan(P);
  assert.deepStrictEqual(list.map((x) => x.action), ["due", "snooze", "drop"]);
  B.apply(P);
  fs.appendFileSync(P.loops, `- [ ] ${L.today()} (web) A later to-do\n`);
  assert.strictEqual(B.undo(P).ok, false, "the whole undo is refused after an edit");
  const r = hippo("batch", "--undo", "3", "--vault", v);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /Put back change 3: .*Pick a nicer font for the footer/);
  const t = fs.readFileSync(P.loops, "utf8");
  assert.match(t, /^- \[ \] .*Pick a nicer font for the footer$/m, "open again");
  assert.match(t, /A later to-do/, "the later edit stays");
  assert.match(t, /@due:/, "the other changes stay");
  assert.match(hippo("batch", "--undo", "3", "--vault", v).stderr, /already put back/);
  // A snooze put back alone is not remembered as snoozed by the batch.
  assert.strictEqual(B.undoOne(P, 2).ok, true);
  assert.ok(!L.loopSnoozed(L.openLoops(P).find((l) => /release notes/.test(l))));
  shown(P, L.openLoops(P).find((l) => /release notes/.test(l)));
  assert.ok(B.plan(P).some((x) => x.action === "snooze" && /release notes/.test(x.loop)));
  // A to-do changed since is left as it is.
  fs.writeFileSync(P.loops, fs.readFileSync(P.loops, "utf8").replace(/@due:\S+/, `@due:${day(20)}`));
  assert.match(B.undoOne(P, 1).message, /changed since the batch, so it is left as it is now/);
});

test("other assistants see the batch through the read-only MCP server, and cannot apply it", () => {
  const v = freshVault(), P = L.paths(v);
  fs.writeFileSync(P.loops, `# Open loops\n\n- [ ] ${day(-80)} (web) Pick a nicer font for the footer\n`);
  const M = require("../src/mcp");
  const out = M.call(P, "memory_batch", {});
  assert.match(out, /^1 routine to-do fix\(es\) waiting for the user's yes/);
  assert.match(out, /1\. drop: .*Pick a nicer font for the footer/);
  assert.match(out, /The user applies them with: hippo batch --apply --check \w{6}/);
  assert.match(fs.readFileSync(P.loops, "utf8"), /^- \[ \] /m, "nothing changed");
  fs.writeFileSync(P.loops, "# Open loops\n\n");
  assert.strictEqual(M.call(P, "memory_batch", {}), "No routine to-do fix is waiting.");
  const r = cp.spawnSync(process.execPath, [path.join(ROOT, "bin", "hippo.js"), "mcp", "--vault", v], { encoding: "utf8", input: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n' });
  assert.ok(JSON.parse(r.stdout.split("\n")[0]).result.tools.some((t) => t.name === "memory_batch" && /Read-only/.test(t.description)));
});
