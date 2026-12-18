// 0.10.24: lint checks only open loops' tags; /brain keeps the open-loop details in loops.md; the session start names
// once a loop that hippo loop next picked and is still open; docs name this project's tier and asking what's next.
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

test("lint checks the tags of open loops only", () => {
  const v = freshVault(), P = L.paths(v);
  loops(P, `- [x] ${day(-5)} (web) old thing @due:soon @after:later @every:often @size:quick done ${day(-1)}`, `- [ ] ${day(-2)} (web) new thing @due:soon`);
  const out = cli(v, "lint", "--vault", v), text = out.stdout + out.stderr;
  assert.doesNotMatch(text, /line 3:/);
  assert.match(text, /line 4: "@due:soon" is not a date/);
});

test("/brain keeps the open-loop details in loops.md and reads them only when loops come up", () => {
  const skill = fs.readFileSync(path.join(ROOT, "skill", "brain", "SKILL.md"), "utf8");
  const loopsDoc = fs.readFileSync(path.join(ROOT, "skill", "brain", "loops.md"), "utf8");
  assert.ok(skill.length < 9500, `SKILL.md is ${skill.length} bytes`);
  assert.match(skill, /read `loops\.md` \(same folder\)/);
  assert.match(loopsDoc, /hippo loop next --quick/);
  assert.match(loopsDoc, /then this project's, then the one free the longest/);
  assert.match(loopsDoc, /never delete a line/);
  // A manual install copies it too.
  const v = freshVault(), home = path.join(v, ".claude-home");
  const r = cp.spawnSync(process.execPath, [BIN, "install", "--vault", v], { encoding: "utf8", env: { ...process.env, CLAUDE_CONFIG_DIR: home } });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(path.join(home, "skills", "brain", "loops.md")));
});

test("the session start names once a loop that loop next picked and is still open", () => {
  const v = freshVault(), P = L.paths(v), here = dir("shop"), other = dir("blog");
  loops(P, `- [ ] ${day(-100)} (shop) rename the legacy cron job`, `- [ ] ${day(-5)} (shop) write the cart tests`);
  assert.match(cli(here, "loop", "next", "--vault", v).stdout, /^Next: .*legacy cron job/);
  const cue = require("../src/cue");
  assert.doesNotMatch(cue.build(P, other, { log: true, session: "s0" }), /Picked last time/);
  const first = cue.build(P, here, { log: true, session: "s1" });
  assert.match(first, /Picked last time as the next thing to do, still open: .*legacy cron job \(mention it once; when done: hippo loop close/);
  assert.doesNotMatch(cue.build(P, here, { log: true, session: "s2" }), /Picked last time/);
  // Once the picked loop is closed, it is not named.
  cli(here, "loop", "next", "--vault", v);
  require("../src/loop").edit(P, "close", "legacy cron");
  assert.doesNotMatch(cue.build(P, here, { log: true, session: "s3" }), /Picked last time/);
  assert.strictEqual(L.config(P).cue.pickedDays, 7);
});

test("docs name this project's tier and asking what to do next", () => {
  assert.match(fs.readFileSync(path.join(ROOT, "README.md"), "utf8"), /Ask what to do next/);
  assert.match(fs.readFileSync(path.join(ROOT, "docs", "reference.md"), "utf8"), /`cue\.pickedDays`/);
});
