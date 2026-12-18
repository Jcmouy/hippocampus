// 0.10.27: a waiting loop named under "Commits since" is not counted or followed up again; --limit and --days refuse
// a value that is not a whole number; the session start notes a commit reverted, or left unfinished by its message,
// since the last session here.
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
const git = (cwd, ...a) => { const r = cp.spawnSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8" }); assert.strictEqual(r.status, 0, r.stderr); return r.stdout; };
let n = 0; // a commit that changes a file, so it can be reverted
const change = (repo, m) => { fs.writeFileSync(path.join(repo, `f${++n}.txt`), m); git(repo, "add", "-A"); git(repo, "commit", "-q", "-m", m); };
const repoAt = (name) => { const r = dir(name); git(r, "init", "-q", "-b", "main"); git(r, "commit", "-q", "--allow-empty", "-m", "start"); return r; };

test("a waiting loop that a commit may finish is named once: not counted as waiting, not asked about as a follow-up", () => {
  const v = freshVault(), P = L.paths(v), repo = repoAt("shop"), cue = require("../src/cue");
  loops(P, `- [ ] ${day(-20)} (shop) Merge the invoice export once Dana reviews it @waiting:dana`, `- [ ] ${day(-20)} (shop) Ship the newsletter form @waiting:sam`);
  cue.build(P, repo, { log: true, session: "s1" });
  git(repo, "commit", "-q", "--allow-empty", "-m", "Merge the invoice export");
  const c = cue.build(P, repo, { log: true, session: "s2" });
  assert.match(c, /Commits since the last session here may finish an open loop/);
  assert.strictEqual((c.match(/invoice export once Dana/g) || []).length, 1, c);
  assert.match(c, /Waiting on someone else: 1 \(not listed/);
  assert.doesNotMatch(c, /Waiting on dana for/);
});

test("loop list --limit and loop archive --days refuse a value that is not a whole number", () => {
  const v = freshVault(), P = L.paths(v), here = dir("neutral");
  loops(P, `- [x] ${day(-200)} (x) old thing done ${day(-190)}`, `- [ ] ${day(-1)} (x) write the cart tests`);
  const l = cli(here, "loop", "list", "--vault", v, "--limit", "five");
  assert.strictEqual(l.status, 2); assert.match(l.stderr, /--limit needs a whole number \(0 lists them all; got five\)\. Nothing was listed\./);
  assert.strictEqual(cli(here, "loop", "list", "--vault", v, "--limit", "1").status, 0);
  const a = cli(here, "loop", "archive", "--vault", v, "--days", "ninety", "--apply");
  assert.strictEqual(a.status, 1); assert.match(a.stderr, /--days needs a whole number of days \(got ninety\)\. Nothing was moved\./);
  assert.match(fs.readFileSync(P.loops, "utf8"), /old thing done/); // nothing moved
  assert.strictEqual(cli(here, "loop", "archive", "--vault", v, "--days", "30").status, 0);
  assert.strictEqual(require("../src/loop").archive(P, { days: 30 }).ok, true);
  assert.strictEqual(require("../src/loop").archive(P, { days: "1.5" }).ok, false);
});

test("a commit reverted since the last session start is offered as a dead end, unless it already is one", () => {
  const v = freshVault(), P = L.paths(v), repo = repoAt("tickets"), cue = require("../src/cue");
  cue.build(P, repo, { log: true, session: "s1" });
  change(repo, "Use the \"fast\" ticket API for sales");
  git(repo, "revert", "--no-edit", "HEAD");
  const c = cue.build(P, repo, { log: true, session: "s2" });
  assert.match(c, /Reverted since the last session here: "Use the 'fast' ticket API for sales" \(commit [0-9a-f]{7,}\)\. If it was an approach that did not hold, ask the user once whether to keep it as a dead end; on a yes: hippo deadends add "Use the 'fast' ticket API for sales" --why "<why it was reverted>"/);
  assert.match(fs.readFileSync(P.access, "utf8"), /"tool":"cue-commit-notes","reverted":1,"unfinished":0/);
  // A revert of a commit already kept as a dead end is not offered.
  cli(repo, "deadends", "add", "Use the slow ticket API for refunds", "--why", "rate limits", "--vault", v);
  change(repo, "Use the slow ticket API for refunds");
  git(repo, "revert", "--no-edit", "HEAD");
  assert.doesNotMatch(cue.build(P, repo, { log: true, session: "s3" }), /Reverted since/);
  // A revert that was reapplied later is not offered either.
  change(repo, "Cache the seat map");
  git(repo, "revert", "--no-edit", "HEAD");
  git(repo, "revert", "--no-edit", "HEAD");
  assert.doesNotMatch(cue.build(P, repo, { log: true, session: "s4" }), /Reverted since/);
  // Off with deadEnds.enabled false.
  fs.writeFileSync(P.config, JSON.stringify({ deadEnds: { enabled: false } }));
  change(repo, "Try the websocket seat lock"); git(repo, "revert", "--no-edit", "HEAD");
  assert.deepStrictEqual(require("../src/commitcheck").review(P, repo, {}).reverted, []);
});

test("a commit left unfinished by its message, with no later commit on it and no open loop, is offered as a to-do", () => {
  const v = freshVault(), P = L.paths(v), repo = repoAt("store"), cue = require("../src/cue");
  loops(P, `- [ ] ${day(-2)} (store) finish the coupon field validation`);
  cue.build(P, repo, { log: true, session: "s1" });
  for (const m of ["WIP: checkout form validation", "Add the todo list page", "TODO: wire the payment webhook", "Finish the payment webhook wiring", "fixup! coupon field validation", "temp: logging"]) git(repo, "commit", "-q", "--allow-empty", "-m", m);
  const c = cue.build(P, repo, { log: true, session: "s2" });
  assert.match(c, /Unfinished, by its message, since the last session here: "WIP: checkout form validation" \(commit [0-9a-f]{7,}\)\. If that work is still open, ask the user once whether to add a to-do; on a yes: hippo loop add "<what is left to do>"/);
  assert.doesNotMatch(c, /Unfinished.*todo list page/); // "todo" as a word, not a marker
  assert.doesNotMatch(c, /Unfinished.*payment webhook/); // a later commit finished it
  assert.doesNotMatch(c, /Unfinished.*coupon/); // an open loop already holds it
  assert.strictEqual((c.match(/^Unfinished/gm) || []).length, 2, c); // at most two: WIP and temp
  assert.ok(require("../src/commitcheck").UNFINISHED.test("[WIP] draft"));
  assert.ok(!require("../src/commitcheck").UNFINISHED.test("Template engine"));
});
