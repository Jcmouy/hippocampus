// 0.10.21: the access log moves old entries to an archive file; a dropped blocker says "no longer held", not "ready";
// other assistants get branch reminders; a merge names the reminders of the merged branch once; the commit note names
// the loops waiting on the one it may finish; hippo loop next picks one loop to do now.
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
const cli = (...args) => cp.spawnSync(process.execPath, [BIN, ...args], { encoding: "utf8", env: { ...process.env, CLAUDE_BIN: "/nonexistent/claude" } });
const hook = (script, v, input) => cp.spawnSync(process.execPath, [path.join(ROOT, "hooks", script), "--vault", v], { input: JSON.stringify(input), encoding: "utf8" });
const ctx = (r) => { try { return JSON.parse(r.stdout).hookSpecificOutput.additionalContext; } catch { return ""; } };
const loops = (P, ...l) => fs.writeFileSync(P.loops, `# Open loops\n\n${l.join("\n")}\n`);
const repo = (branch) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "hippo-repo-")); fs.mkdirSync(path.join(d, ".git")); fs.writeFileSync(path.join(d, ".git", "HEAD"), `ref: refs/heads/${branch}\n`); return d; };

test("old access log entries move to an archive file, keeping the newest mark of each loop", () => {
  const v = freshVault(), P = L.paths(v), now = Date.now();
  const iso = (d) => new Date(now - d * 864e5).toISOString();
  const rows = [];
  for (let i = 0; i < 50; i++) rows.push({ ts: iso(500 - i), tool: "read", page: "old-page" });
  rows.push({ ts: iso(450), tool: "loop-wait", key: "k1", who: "dana", day: day(-450) });
  rows.push({ ts: iso(420), tool: "loop-wait", key: "k1", who: "dana", day: day(-420) });
  rows.push({ ts: iso(3), tool: "find", n: 1 });
  fs.writeFileSync(P.access, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
  const moved = L.trimAccess(P, { minBytes: 0 });
  assert.strictEqual(moved, 50);
  const main = L.readJsonl(P.access);
  assert.ok(main.some((a) => a.tool === "find"));
  assert.ok(main.some((a) => a.tool === "loop-wait" && a.day === day(-420)), "the newest wait mark stays");
  assert.ok(!main.some((a) => a.tool === "loop-wait" && a.day === day(-450)));
  assert.strictEqual(main.filter((a) => a.tool === "read").length, 1, "the newest read of the page stays");
  assert.strictEqual(L.readAccessAll(P).length, rows.length);
  assert.match(fs.readFileSync(path.join(v, ".gitignore"), "utf8"), /\.access-log-archive\.jsonl/);
  assert.strictEqual(L.trimAccess(P, { minBytes: 0 }), 0, "nothing more to move");
  assert.strictEqual(L.config(P).decay.accessKeepDays, 365);
});

test("dropping the loop another needs says it is no longer held, not ready", () => {
  const v = freshVault(), P = L.paths(v);
  loops(P, `- [ ] ${day(-3)} (web) migrate the billing tables`, `- [ ] ${day(-2)} (web) remove the old billing code @needs:"billing tables"`);
  const r = cli("loop", "drop", "migrate", "billing", "--vault", v);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /No longer held \(it waited for the loop just dropped/);
  assert.doesNotMatch(r.stdout, /Now ready/);
  const c = require("../src/cue").build(P, "/x", { log: true, session: "d1" });
  assert.match(c, /No longer held \(the loop it waited for was dropped; ask once whether to start it or drop it too\): .*old billing code/);
});

test("other assistants get the reminders of the branch their folder is on", () => {
  const v = freshVault(), P = L.paths(v), d = repo("feat/parser");
  loops(P, `- [ ] ${day(-3)} (web) update the parser docs @when:branch:feat/parser`, `- [ ] ${day(-3)} (web) something else entirely`);
  const out = String(require("../src/mcp").call(P, "memory_open_loops", { context: d, limit: 0 }));
  assert.match(out, /Apply now[^\n]*\n- [^\n]*parser docs/);
});

test("a merge names the reminders of the merged branch once, and the commit note names the loops waiting", () => {
  const v = freshVault(), P = L.paths(v);
  loops(P,
    `- [ ] ${day(-3)} (app) write the release notes for the parser @when:branch:feat/parser`,
    `- [ ] ${day(-3)} (app) remove the legacy tokenizer flag`,
    `- [ ] ${day(-2)} (app) announce the tokenizer cleanup @needs:"legacy tokenizer flag"`);
  const run = (command, stdout, sid = "m1") => ctx(hook("post-tool.js", v, { session_id: sid, hook_event_name: "PostToolUse", tool_name: "Bash", cwd: "/work/app", tool_input: { command }, tool_response: { stdout } }));
  const m = run("git merge origin/feat/parser", "Updating 1a2b..3c4d\nFast-forward\n src/parser.js | 2 +-");
  assert.match(m, /branch feat\/parser was merged[\s\S]*release notes for the parser -> hippo loop close/);
  assert.strictEqual(run("git merge origin/feat/parser", "Fast-forward\n src/parser.js | 2 +-"), "", "shown once a session");
  assert.strictEqual(run("git merge feat/parser", "CONFLICT (content): Merge conflict in src/parser.js", "m2"), "", "nothing when the merge did not land");
  const c = run('git commit -m "Remove legacy tokenizer flag"', "[main 1a2b3c4] Remove legacy tokenizer flag\n 1 file changed");
  assert.match(c, /legacy tokenizer flag \(waiting on it: announce the tokenizer cleanup\) -> hippo loop close/);
  const C = require("../src/commitcheck");
  assert.strictEqual(C.mergedBranch("gh pr merge -s -d", "Merged pull request #4 (x)\nDeleted branch fix/q and switched to branch main"), "fix/q");
  assert.strictEqual(C.mergedBranch("gh pr merge 12", "Merged pull request #12 (x)"), "");
});

test("hippo loop next picks one loop: due first, then the oldest free one, skipping held, waiting and snoozed loops", () => {
  const v = freshVault(), P = L.paths(v);
  loops(P,
    `- [ ] ${day(-80)} (web) clean up the staging bucket`,
    `- [ ] ${day(-20)} (web) write the onboarding guide`,
    `- [ ] ${day(-90)} (web) ask about the invoice @waiting:dana`,
    `- [ ] ${day(-95)} (web) ship the beta @needs:"onboarding guide"`,
    `- [ ] ${day(-99)} (web) renew the domain @after:${day(20)}`);
  let r = cli("loop", "next", "--vault", v);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /^Next: .*staging bucket\nWhy: it has been free to move for 80 days/);
  assert.match(r.stdout, /hippo loop close clean/);
  fs.appendFileSync(P.loops, `- [ ] ${day(-1)} (web) pay the hosting bill @due:${day(2)}\n`);
  r = cli("loop", "next", "--vault", v);
  assert.match(r.stdout, /^Next: .*hosting bill\nWhy: it is due in 2 days/);
  loops(P, `- [ ] ${day(-5)} (web) ask about the invoice @waiting:dana`);
  assert.match(cli("loop", "next", "--vault", v).stdout, /No open loop is free to move now \(1 wait on someone else\)/);
  assert.strictEqual(require("../src/loop").edit(P, "next", "invoice").ok, false);
  assert.match(fs.readFileSync(path.join(ROOT, "skill", "brain", "SKILL.md"), "utf8"), /allowed-tools:.*Bash\(node \*hippo\.js" loop next\*\)/);
});

test("an access log whose old entries are all kept marks is read in full at most once a week", () => {
  const v = freshVault(), P = L.paths(v), now = Date.now();
  const old = new Date(now - 500 * 864e5).toISOString();
  fs.writeFileSync(P.access, [{ ts: old, tool: "read", page: "a" }, { ts: old, tool: "read", page: "b" }, { ts: new Date(now).toISOString(), tool: "find" }].map((r) => JSON.stringify(r)).join("\n") + "\n");
  assert.strictEqual(L.trimAccess(P, { minBytes: 0 }), 0);
  assert.ok(fs.existsSync(P.accessArchive), "the full read is stamped");
  const before = fs.readFileSync(P.access, "utf8");
  fs.appendFileSync(P.access, JSON.stringify({ ts: old, tool: "find" }) + "\n");
  assert.strictEqual(L.trimAccess(P, { minBytes: 0 }), 0, "not read again within the week");
  assert.strictEqual(L.trimAccess(P, { minBytes: 0, now: now + 8 * 864e5 }), 1, "read again a week later");
  assert.strictEqual(fs.readFileSync(P.access, "utf8"), before);
});
