"use strict";
// 0.10.35: the weekly check runs by itself. Once a week the session start builds, in the background, one prepared list
// of what the weekly review needs; the next session start names it in one line until it is reviewed.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const L = require("../src/lib");
const W = require("../src/weekly");
const { freshVault, tmp } = require("./helpers");

const ROOT = path.join(__dirname, "..");
const BIN = path.join(ROOT, "bin", "hippo.js");
const env = (home) => ({ ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: path.join(home, ".claude"), CLAUDE_BIN: "/nonexistent/claude", CLAUDE_PLUGIN_ROOT: "", GIT_CONFIG_NOSYSTEM: "1" });
const cli = (home, ...args) => cp.spawnSync(process.execPath, [BIN, ...args], { encoding: "utf8", env: env(home), cwd: home });

/** A vault with one page over the size limit and two copies of the same to-do, so decay, split and lint have something. */
function busyVault() {
  const v = freshVault();
  fs.mkdirSync(path.join(v, "raw"), { recursive: true });
  fs.writeFileSync(path.join(v, "raw", "shop.md"), "source");
  fs.mkdirSync(path.join(v, "wiki", "entities"), { recursive: true });
  fs.writeFileSync(path.join(v, "wiki", "entities", "shop.md"), `---\ntitle: Shop\ntype: entity\nstatus: verified\nconfidence: high\ncreated: 2026-12-01\nupdated: 2026-12-01\nsources: [raw/shop.md]\ntags: [shop]\ntldr: The shop project.\n---\nThe shop sells things. See [[how-this-vault-works]].\n\n## Plan\nSell more.\n\n## Release of 2026-12-08\n${"Shipped the cart. ".repeat(600)}\n\n## Payments\n${"Details. ".repeat(700)}\n`);
  fs.appendFileSync(path.join(v, "wiki", "index.md"), "\n- [[shop]] - The shop project (verified)\n");
  fs.appendFileSync(path.join(v, "wiki", "concepts", "how-this-vault-works.md"), "\nSee [[shop]].\n");
  fs.writeFileSync(path.join(v, "open-loops.md"), "# Open loops\n\n- [ ] 2026-12-01 (shop) Write the payments refund test for the shop\n- [ ] 2026-12-02 (shop) Write the payments refund test for the shop checkout\n");
  return v;
}
const snapshot = (v) => L.walk(v).filter((f) => !/[\\/]\.git[\\/]|\.weekly|\.lint-report|\.gitignore$|\.access-log/.test(f)).map((f) => f + ":" + fs.readFileSync(f, "utf8")).sort().join("\n");

test("the weekly check writes one list with the sections that hold something, and changes nothing else", () => {
  const v = busyVault(), P = L.paths(v);
  const before = snapshot(v);
  const r = W.build(P);
  assert.ok(r.items >= 3, JSON.stringify(r));
  const text = fs.readFileSync(path.join(v, ".weekly-report.md"), "utf8");
  assert.match(text, new RegExp(`^# Weekly check, ${L.today()}\nThings for the user: ${r.items}\n`));
  assert.match(text, /^## Long pages \(hippo split\): 1\n[\s\S]*Plan for shop \(hippo split shop\):\nPlan to split \[\[shop\]\]/m);
  assert.match(text, /^## Pages, to-dos, stashes and branches \(hippo decay\): \d+\n[\s\S]*same to-do written twice/m);
  assert.match(text, /^## Lint \(hippo lint\): 1\nWARN +wiki\/entities\/shop\.md: page is ~\d+ tokens/m);
  assert.match(text, /^## Search test \(hippo bench\)(: \d+)?\nSearch: right page first/m);
  assert.match(text, /^Nothing to do: learning queue, contradictions, closed to-dos to archive, learned words to keep\.$/m);
  assert.strictEqual(snapshot(v), before, "the wiki, the loops and the rest of the vault are untouched");
  assert.match(fs.readFileSync(P.lintReport, "utf8"), /page is ~\d+ tokens/, "the lint report the cue reads is refreshed too");
  assert.match(fs.readFileSync(path.join(v, ".gitignore"), "utf8"), /^\.weekly-report\.md$/m);
  assert.ok(!fs.existsSync(path.join(v, ".weekly.lock")), "the lock is gone after the run");
});

test("an old vault's .gitignore gets the two new files once", () => {
  const v = freshVault(), P = L.paths(v);
  const gi = path.join(v, ".gitignore");
  fs.writeFileSync(gi, fs.readFileSync(gi, "utf8").replace(/^\.weekly-report\.md\n|^\.weekly\.lock\n/gm, ""));
  W.build(P); W.build(P);
  const g = fs.readFileSync(gi, "utf8");
  assert.strictEqual((g.match(/^\.weekly-report\.md$/gm) || []).length, 1);
  assert.strictEqual((g.match(/^\.weekly\.lock$/gm) || []).length, 1);
});

test("due: no list or one older than weekly.days; not when weekly.auto is off; a held lock means busy", () => {
  const v = busyVault(), P = L.paths(v);
  assert.strictEqual(W.due(P), true, "no list yet");
  W.build(P);
  assert.strictEqual(W.due(P), false, "fresh");
  const file = path.join(v, ".weekly-report.md"), old = new Date(Date.now() - 8 * 864e5);
  fs.utimesSync(file, old, old);
  assert.strictEqual(W.due(P), true, "a week old");
  fs.writeFileSync(P.config, JSON.stringify({ weekly: { auto: false } }));
  assert.strictEqual(W.due(P), false, "turned off");
  fs.writeFileSync(path.join(v, ".weekly.lock"), "");
  assert.deepStrictEqual(W.build(P), { busy: true });
});

test("the session start names the list in one line, without the lint line, until hippo weekly done", () => {
  const home = tmp(), v = busyVault(), P = L.paths(v);
  W.build(P);
  const cue = require("../src/cue").build(P, v);
  assert.match(cue, new RegExp(`Weekly check \\(${L.today()}\\): \\d+ item\\(s\\) prepared for the user`));
  assert.doesNotMatch(cue, /Last wiki lint:/, "the list holds the lint findings");
  const shown = cli(home, "weekly", "--vault", v);
  assert.match(shown.stdout, /^# Weekly check, /);
  assert.match(shown.stdout, /\(from today\)$/m);
  const d = cli(home, "weekly", "done", "--vault", v);
  assert.match(d.stdout, /marked reviewed/);
  const after = require("../src/cue").build(P, v);
  assert.doesNotMatch(after, /Weekly check \(/);
  assert.match(after, /Last wiki lint: 0 error\(s\), 1 warning\(s\)/, "once reviewed, the lint line is back");
  assert.match(cli(home, "weekly", "done", "--vault", v).stdout, /Already marked reviewed/);
  assert.strictEqual(cli(home, "weekly", "bogus", "--vault", v).status, 2);
});

test("hippo weekly with no list says how one gets built; --run builds it", () => {
  const home = tmp(), v = freshVault();
  assert.match(cli(home, "weekly", "--vault", v).stdout, /No weekly check yet\. The session start builds one/);
  const r = cli(home, "weekly", "--run", "--vault", v);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /Weekly check written to .*: \d+ thing\(s\) for the user/);
});

test("the session-start hook builds a missing list in the background", async () => {
  const home = tmp(), v = busyVault();
  const r = cp.spawnSync(process.execPath, [path.join(ROOT, "hooks", "session-start.js"), "--vault", v], { input: JSON.stringify({ source: "startup", session_id: "s1", cwd: v }), encoding: "utf8", env: env(home) });
  assert.strictEqual(r.status, 0);
  const file = path.join(v, ".weekly-report.md");
  for (let i = 0; i < 100 && !fs.existsSync(file); i++) await new Promise((ok) => setTimeout(ok, 200));
  assert.ok(fs.existsSync(file), "built in the background");
  for (let i = 0; i < 100 && fs.existsSync(path.join(v, ".weekly.lock")); i++) await new Promise((ok) => setTimeout(ok, 200));
});

test("the review skill reads the list but cannot build it or mark it reviewed", () => {
  const sk = fs.readFileSync(path.join(ROOT, "skill", "brain-review", "SKILL.md"), "utf8");
  const dis = sk.match(/^disallowed-tools: (.*)$/m)[1];
  assert.match(dis, /Bash\(node \*hippo\.js" weekly \*--run\*\)/);
  assert.match(dis, /Bash\(node \*hippo\.js" weekly done\*\)/);
  assert.match(sk.match(/^allowed-tools: (.*)$/m)[1], /Bash\(node \*hippo\.js" weekly\)/);
  assert.match(sk, /First run `hippo weekly`/);
});
