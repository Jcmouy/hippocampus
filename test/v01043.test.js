"use strict";
// 0.10.43: from a review of 0.10.42. The batch never drops a to-do another one waits for, never snoozes one because of
// a busy day, and its undo no longer loses later edits; the weekly trend counts what it says; sleep sees known errors
// shown on a failing command. Two ideas: the batch learns from the kinds you skip, and a to-do it snoozed that comes
// back untouched is offered as a drop.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const L = require("../src/lib");
const { freshVault } = require("./helpers");

const ROOT = path.join(__dirname, "..");
const run = (args, input) => cp.spawnSync(process.execPath, args, { input: input && JSON.stringify(input), encoding: "utf8", env: { ...process.env, CLAUDE_BIN: "/nonexistent/claude" } });
const day = (n) => L.dayOf(Date.now() + n * 864e5);
const shown = (P, l, sessions, days) => {
  const k = require("../src/cue").loopKey(l);
  for (let i = 0; i < sessions; i++) L.appendJsonl(P.access, { ts: new Date(Date.now() - (i % days) * 864e5).toISOString(), tool: "cue-loops", session: `s${i}`, keys: [k] });
};

test("the batch never drops a to-do another one waits for, and a busy day alone never snoozes one", () => {
  const v = freshVault(), P = L.paths(v);
  fs.writeFileSync(P.loops, `# Open loops\n\n- [ ] ${L.today()} (web) Write the release notes for the app\n- [ ] ${day(-70)} (web) Set up the staging server\n- [ ] ${day(-1)} (web) Deploy the app @needs:"staging server"\n- [ ] ${day(-80)} (web) Pick a nicer font for the footer\n`);
  const [notes] = L.openLoops(P);
  shown(P, notes, 6, 1); // six sessions, all today
  const B = require("../src/batch");
  const list = B.plan(P);
  assert.deepStrictEqual(list.map((x) => [x.action, L.loopText(x.loop).replace(/^\S+ \(web\) /, "")]), [["drop", "Pick a nicer font for the footer"]], JSON.stringify(list.map(B.show)));
  shown(P, notes, 6, 3); // now on three different days
  assert.ok(B.plan(P).some((x) => x.action === "snooze" && /release notes/.test(x.loop)));
});

test("a to-do the batch snoozed that comes back untouched is offered as a drop", () => {
  const v = freshVault(), P = L.paths(v);
  fs.writeFileSync(P.loops, `# Open loops\n\n- [ ] ${day(-20)} (web) Write the release notes for the app\n`);
  shown(P, L.openLoops(P)[0], 6, 3);
  const B = require("../src/batch");
  assert.strictEqual(B.plan(P)[0].action, "snooze");
  B.apply(P);
  assert.ok(L.loopSnoozed(L.openLoops(P)[0]));
  // The snooze ends (its day passes) and the to-do is shown again, untouched.
  fs.writeFileSync(P.loops, fs.readFileSync(P.loops, "utf8").replace(/@after:\S+/, `@after:${day(-1)}`));
  shown(P, L.openLoops(P)[0], 6, 3);
  const x = B.plan(P)[0];
  assert.strictEqual(x.action, "drop");
  assert.strictEqual(x.kind, "drop-snoozed");
  assert.match(B.show(x), /snoozed by the batch on \d{4}-\d{2}-\d{2} and still untouched/);
});

test("undo refuses when the to-do files changed after the batch, unless forced", () => {
  const v = freshVault(), P = L.paths(v);
  fs.writeFileSync(P.loops, `# Open loops\n\n- [ ] ${day(-80)} (web) Pick a nicer font for the footer\n`);
  const before = fs.readFileSync(P.loops, "utf8");
  const B = require("../src/batch");
  B.apply(P);
  fs.appendFileSync(P.loops, `- [ ] ${L.today()} (web) A new to-do added later\n`);
  const r = run([path.join(ROOT, "bin", "hippo.js"), "batch", "--undo", "--vault", v]);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /changed after the batch .* Nothing was changed/);
  assert.match(fs.readFileSync(P.loops, "utf8"), /A new to-do added later/);
  const f = run([path.join(ROOT, "bin", "hippo.js"), "batch", "--undo", "--force", "--vault", v]);
  assert.strictEqual(f.status, 0, f.stderr);
  assert.strictEqual(fs.readFileSync(P.loops, "utf8"), before);
});

test("the batch learns the kinds you skip: offered once after 3 batches, then left out on your yes", () => {
  const v = freshVault(), P = L.paths(v);
  fs.writeFileSync(P.loops, `# Open loops\n\n- [ ] ${day(-80)} (web) Pick a nicer font for the footer\n`);
  const B = require("../src/batch"), W = require("../src/weekly");
  for (let i = 0; i < 3; i++) L.logAccess(P, "batch", { done: 0, failed: 0, skipped: 1, skippedKinds: ["old"] });
  assert.deepStrictEqual(B.skipCounts(P), { old: 3 });
  const o = W.offers(P).find((x) => /^Offer \[batch:old\]/.test(x));
  assert.match(o, /left out the batch's "untouched for long" fixes in 3 batches/);
  // A real --skip is logged by kind.
  const shown1 = run([path.join(ROOT, "bin", "hippo.js"), "batch", "--apply", "--skip", "1", "--vault", v]);
  assert.match(shown1.stdout, /Every fix was left out: nothing was changed/);
  assert.deepStrictEqual(B.skipCounts(P), { old: 4 });
  fs.writeFileSync(P.config, JSON.stringify({ automation: { batchSkip: ["old"] } }));
  assert.deepStrictEqual(B.plan(P), []);
  assert.ok(!W.offers(P).some((x) => /batch:old/.test(x)), "not offered once it is left out");
  assert.match(run([path.join(ROOT, "bin", "hippo.js"), "decay", "--skip-batch", "--vault", v]).stdout, /nicer font/, "the to-do comes to the user instead");
});

test("a known error shown on a failing command carries the session, so sleep sees it", () => {
  const v = freshVault(), P = L.paths(v);
  fs.writeFileSync(P.knownErrors, "# Known errors\n\n- error: listen EADDRINUSE address already in use | fix: stop the old dev server first\n");
  const r = run([path.join(ROOT, "hooks", "post-tool.js"), "--vault", v], { hook_event_name: "PostToolUseFailure", session_id: "abcdef0123456789", tool_name: "Bash", tool_input: { command: "npm run dev" }, error: "Error: listen EADDRINUSE: address already in use :::3000", cwd: v });
  assert.match(r.stdout, /known error/i, r.stdout + r.stderr);
  const e = L.readJsonl(P.access).find((a) => a.tool === "known-error");
  assert.strictEqual(e.session, "abcdef012345");
  assert.deepStrictEqual(require("../src/sleep").sessionEvents(P, { session: "abcdef0123456789" }, 10), ['A known error and its fix were shown: "listen EADDRINUSE address already in use"']);
});

test("the weekly trend counts what it says, and the review lists the batch fresh", () => {
  const W = require("../src/weekly");
  assert.match(W.trend({ day: "2026-01-01", items: 9, search: "", open: 1, pending: 0, spent: 0 }, { items: 12, search: "", open: 1, pending: 0, spent: 0 }), /^Since the last check \(2026-01-01\): things found 12 \(was 9\)/);
  assert.match(fs.readFileSync(path.join(ROOT, "skill", "brain-review", "SKILL.md"), "utf8"), /always from this run of `hippo batch`, never from the weekly report/);
  assert.match(fs.readFileSync(path.join(ROOT, "skill", "brain", "SKILL.md"), "utf8"), /`batch` lists it fresh/);
});
