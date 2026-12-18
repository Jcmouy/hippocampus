// 0.10.22: a merge with options names its branch; hippo loop next skips trigger-only reminders and prefers this
// project's loops; two sessions trimming the access log at once copy each entry once; memory_next_loop; quick loops;
// decay lists loops freed by a dropped loop and left untouched.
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

test("a merge with -m or --repo names the right branch", () => {
  const C = require("../src/commitcheck");
  assert.strictEqual(C.mergedBranch('git merge --no-ff -m "Merge parser work" origin/feat/parser', "Merge made by the 'ort' strategy.\n p.js | 2 +-"), "feat/parser");
  assert.strictEqual(C.mergedBranch("git merge -s ours feat/old", "Merge made by the 'ours' strategy."), "feat/old");
  assert.strictEqual(C.mergedBranch("gh pr merge --repo me/app 12", "Merged pull request #12 (x)", "/tmp"), "");
  assert.strictEqual(C.mergedBranch("gh pr merge --repo me/app", "Merged pull request #12 (x)", "/tmp"), "");
  assert.strictEqual(C.mergedBranch("git merge", "Merge branch 'feat/z' into main\n a | 1 +"), "feat/z");
  const v = freshVault(), P = L.paths(v);
  loops(P, `- [ ] ${day(-3)} (app) write the release notes for the parser @when:branch:feat/parser`);
  const r = cp.spawnSync(process.execPath, [path.join(ROOT, "hooks", "post-tool.js"), "--vault", v], { encoding: "utf8", input: JSON.stringify({ session_id: "g1", hook_event_name: "PostToolUse", tool_name: "Bash", cwd: "/work/app", tool_input: { command: 'git merge --no-ff -m "Merge parser work" feat/parser' }, tool_response: { stdout: "Merge made by the 'ort' strategy.\n p.js | 2 +-" } }) });
  assert.match(r.stdout, /branch feat\/parser was merged/);
});

test("hippo loop next skips trigger-only reminders and prefers this project's loops", () => {
  const v = freshVault(), P = L.paths(v), elsewhere = dir("neutral"), here = dir("shop");
  loops(P,
    `- [ ] ${day(-200)} (infra) check the old backups @when:terraform`,
    `- [ ] ${day(-100)} (other) rename the legacy cron job`,
    `- [ ] ${day(-10)} (shop) write the cart tests`);
  assert.match(cli(elsewhere, "loop", "next", "--vault", v).stdout, /^Next: .*legacy cron job/);
  assert.match(cli(here, "loop", "next", "--vault", v).stdout, /^Next: .*cart tests\nWhy: .*this project's open loops/);
  loops(P, `- [ ] ${day(-200)} (infra) check the old backups @when:terraform`);
  assert.match(cli(elsewhere, "loop", "next", "--vault", v).stdout, /come up only on their trigger/);
});

test("two sessions trimming the access log at once copy each old entry once", async () => {
  const v = freshVault(), P = L.paths(v), now = Date.now();
  const rows = Array.from({ length: 3000 }, (_, i) => JSON.stringify({ ts: new Date(now - (600 - i / 100) * 864e5).toISOString(), tool: "find", n: i }));
  fs.writeFileSync(P.access, rows.join("\n") + "\n" + JSON.stringify({ ts: new Date(now).toISOString(), tool: "find" }) + "\n");
  const code = `require(${JSON.stringify(path.join(ROOT, "src", "lib.js"))}).trimAccess(require(${JSON.stringify(path.join(ROOT, "src", "lib.js"))}).paths(${JSON.stringify(v)}), { minBytes: 0 })`;
  const run = () => new Promise((res) => cp.spawn(process.execPath, ["-e", code]).on("close", res));
  await Promise.all([run(), run(), run(), run()]);
  assert.strictEqual(L.readJsonl(P.accessArchive).length, 3000);
  assert.strictEqual(L.readJsonl(P.access).length, 1);
  assert.ok(!fs.existsSync(P.accessArchive + ".lock"));
  assert.match(fs.readFileSync(path.join(ROOT, "template", "gitignore"), "utf8"), /\.access-log-archive\.jsonl\.lock/);
});

test("memory_next_loop gives other assistants the same pick", () => {
  const v = freshVault(), P = L.paths(v), here = dir("shop");
  loops(P, `- [ ] ${day(-100)} (other) rename the legacy cron job`, `- [ ] ${day(-10)} (shop) write the cart tests`);
  const M = require("../src/mcp");
  assert.ok(M.tools(P).some((t) => t.name === "memory_next_loop"));
  assert.match(String(M.call(P, "memory_next_loop", { context: here })), /^Next: .*cart tests/);
});

test("quick loops: hippo loop small marks one, and loop next --quick picks only those", () => {
  const v = freshVault(), P = L.paths(v), elsewhere = dir("neutral");
  loops(P, `- [ ] ${day(-100)} (other) rename the legacy cron job`, `- [ ] ${day(-5)} (other) fix the typo in the readme`);
  assert.match(cli(elsewhere, "loop", "next", "--quick", "--vault", v).stdout, /No open loop marked small/);
  const r = cli(elsewhere, "loop", "small", "typo", "--vault", v);
  assert.match(r.stdout, /Marked small: .*typo/);
  assert.match(fs.readFileSync(P.loops, "utf8"), /typo in the readme @size:small/);
  assert.match(cli(elsewhere, "loop", "next", "--quick", "--vault", v).stdout, /^Next: \[small\] .*typo in the readme/);
  assert.match(cli(elsewhere, "loop", "next", "--vault", v).stdout, /^Next: .*legacy cron job/);
  assert.strictEqual(L.loopText(`${day(-5)} (other) fix the typo @size:small`), `${day(-5)} (other) fix the typo`);
  assert.match(cli(elsewhere, "loop", "add", "update the changelog", "--small", "--project", "other", "--vault", v).stdout, /Added: \[small\]/);
  assert.match(cli(elsewhere, "loop", "small", "typo", "--off", "--vault", v).stdout, /No longer marked small/);
});

test("decay lists a loop freed by a dropped loop and untouched for a week", () => {
  const v = freshVault(), P = L.paths(v);
  loops(P, `- [ ] ${day(-20)} (web) migrate the billing tables`, `- [ ] ${day(-19)} (web) remove the old billing code @needs:"billing tables"`);
  require("../src/loop").edit(P, "drop", "migrate billing");
  assert.doesNotMatch(cli(v, "decay", "--vault", v).stdout, /freed when the loop they waited for was dropped/);
  const old = new Date(Date.now() - 9 * 864e5).toISOString();
  fs.writeFileSync(P.access, fs.readFileSync(P.access, "utf8").replace(/"ts":"[^"]+"/g, `"ts":"${old}"`));
  assert.match(cli(v, "decay", "--vault", v).stdout, /freed when the loop they waited for was dropped[^\n]*\n- freed 9 days ago: .*old billing code \(hippo loop drop remove\)/);
  assert.strictEqual(L.config(P).decay.freedDays, 7);
});
