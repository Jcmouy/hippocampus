"use strict";
// 0.10.13: repeats are marked once renewed and stop when dropped; the commit note needs a commit that landed;
// a day named in a loop is offered as its due day; @after snoozes a loop.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const L = require("../src/lib");
const { freshVault, ROOT } = require("./helpers");

const BIN = path.join(ROOT, "bin", "hippo.js");
const day = (n) => L.dayOf(Date.now() + n * 864e5);
const cli = (...args) => cp.spawnSync(process.execPath, [BIN, ...args], { encoding: "utf8", env: { ...process.env, CLAUDE_BIN: "/nonexistent/claude" } });
const hook = (script, v, input) => cp.spawnSync(process.execPath, [path.join(ROOT, "hooks", script), "--vault", v], { input: JSON.stringify(input), encoding: "utf8" });
const ctx = (r) => (r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.additionalContext : "");
const R = require("../src/repeat");

test("a renewed repeat is marked, so editing its copy never adds another; a dropped repeat stops", () => {
  const v = freshVault(), P = L.paths(v);
  fs.writeFileSync(P.loops, "# Open loops\n\n- [x] 2026-12-01 (home) weekly backup @every:week done 2026-12-10 (to the external disk)\n");
  const first = R.renew(P);
  assert.deepStrictEqual(first, [`- [ ] ${L.today()} (home) weekly backup @every:week @due:2026-12-17`], "the note after done is not copied");
  assert.match(fs.readFileSync(P.loops, "utf8"), /- \[x\] 2026-12-01 \(home\) weekly backup @repeated:week done 2026-12-10/);
  fs.writeFileSync(P.loops, fs.readFileSync(P.loops, "utf8").replace("(home) weekly backup @every", "(home) weekly backup of the photos @every"));
  assert.deepStrictEqual(R.renew(P), [], "an edited copy brings no second one");
  assert.strictEqual(L.openLoops(P).length, 1);
  // A 0.10.12 vault: a copy is already there but the closed line is not marked; it gets the mark, and no copy.
  fs.writeFileSync(P.loops, "# Open loops\n\n- [x] 2026-12-01 water plants @every:week done 2026-12-10\n- [ ] 2026-12-10 water plants @every:week @due:2026-12-17\n");
  assert.deepStrictEqual(R.renew(P), []);
  assert.match(fs.readFileSync(P.loops, "utf8"), /water plants @repeated:week done/);
  fs.writeFileSync(P.loops, "# Open loops\n\n- [x] 2026-12-01 (home) feed the fish @every:day dropped 2026-12-08 (gave the fish away)\n");
  assert.deepStrictEqual(R.renew(P), []);
  assert.strictEqual(L.openLoops(P).length, 0);
});

test("the commit note needs git or gh to show the work landed", () => {
  const v = freshVault();
  fs.writeFileSync(path.join(v, "open-loops.md"), "# Open loops\n\n- [ ] 2026-12-02 rotate the Turso token\n");
  const run = (command, stdout, sid) => ctx(hook("post-tool.js", v, { session_id: sid, hook_event_name: "PostToolUse", tool_name: "Bash", tool_input: { command }, tool_response: { stdout } }));
  assert.strictEqual(run('git commit -m "Rotate Turso token"', "On branch main\nnothing to commit, working tree clean", "n1"), "");
  assert.strictEqual(run("git merge rotate-turso-token", "Already up to date.", "n2"), "");
  assert.strictEqual(run("git merge rotate-turso-token", "CONFLICT (content): Merge conflict in env.js\nAutomatic merge failed", "n3"), "");
  assert.match(run('git commit -m "Rotate Turso token"', "[main (root-commit) 1a2b3c4] Rotate Turso token", "n4"), /rotate the Turso token/);
});

test("a day named in a loop with no @due counts as its due day in the cue, and decay offers it", () => {
  const v = freshVault(), P = L.paths(v);
  fs.writeFileSync(P.loops, `# Open loops\n\n- [ ] ${day(-20)} (app) terms page, the law needs it from ${day(30)} and a draft by ${day(10)}\n- [ ] ${day(-2)} (app) check the ${day(-2)} release\n- [ ] ${day(-1)} (app) dated already ${day(5)} @due:${day(4)}\n`);
  assert.strictEqual(L.loopNamedDay(L.openLoops(P)[0]), day(10), "the soonest day ahead");
  assert.strictEqual(L.loopNamedDay(L.openLoops(P)[1]), "", "a day on the loop's own date is what happened, not a deadline (0.10.15)");
  assert.strictEqual(L.loopNamedDay(L.openLoops(P)[2]), "", "a loop with @due is left alone");
  const cue = require("../src/cue").build(P, "/work/app");
  assert.match(cue, /due in 10 days, the day its text names\] .*terms page/, "0.10.14: shown as due, no question");
  assert.match(cli("decay", "--vault", v).stdout, new RegExp(`names a deadline but that have no @due[\\s\\S]*- @due:${day(10)}\\? .*terms page`));
});

test("@after snoozes a loop: out of the cue, the reminders, decay and the apply-now list until that day", () => {
  const v = freshVault(), P = L.paths(v);
  fs.writeFileSync(P.loops, `# Open loops\n\n- [ ] ${day(-40)} (app) translate the help @after:${day(3)} @when:deploy\n- [ ] ${day(-40)} (app) old and awake\n- [ ] ${day(-40)} (app) woke up today @after:${day(0)}\n- [ ] ${day(-1)} (app) typo @after:2026-02-30\n`);
  assert.ok(L.loopSnoozed(L.openLoops(P)[0]));
  assert.ok(!L.loopSnoozed(L.openLoops(P)[2]), "its day has come");
  assert.strictEqual(L.loopText(L.openLoops(P)[0]), `${day(-40)} (app) translate the help`);
  assert.match(L.loopShow(L.openLoops(P)[0]), new RegExp(`^\\[snoozed until ${day(3)}\\] `));
  const cue = require("../src/cue").build(P, "/work/app");
  assert.match(cue, /Open loops \(3, 1 snoozed\):/);
  assert.doesNotMatch(cue, /translate the help/);
  assert.match(cue, /woke up today/);
  assert.strictEqual(L.triggeredLoops(P, "npm run deploy").length, 0, "a snoozed @when stays quiet");
  assert.doesNotMatch(cli("decay", "--vault", v).stdout, /translate the help/);
  assert.match(cli("lint", "--vault", v).stdout, /"@after:2026-02-30" is not a date/);
  const mcp = require("../src/mcp");
  const out = String(mcp.call(P, "memory_open_loops", { context: "deploy", limit: 0 }));
  assert.doesNotMatch(out.includes("Apply now") ? out.split("Other open loops:")[0] : "", /translate the help/, "not in apply now");
  assert.match(out, new RegExp(`- \\[snoozed until ${day(3)}\\] .*translate the help$`, "m"), "listed last, without its trigger");
  const A = require("../src/apply");
  const line = A.applyLoop(P, `loop: ${day(-40)} (app) translate the help @after:${day(3)} @when:deploy\nnow: translate the help pages`);
  assert.match(line, new RegExp(`translate the help pages @after:${day(3)} @when:deploy$`), "an update keeps the snooze");
});
