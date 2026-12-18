// 0.10.29: commit and stash notes cut by the token budget come back; TODO/FIXME/temp/tmp need a colon or brackets;
// decay lists old stashes in every recent repository; metrics says what came of the notes.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const cp = require("child_process");
const L = require("../src/lib");
const { freshVault, ROOT } = require("./helpers");

const BIN = path.join(ROOT, "bin", "hippo.js");
const cli = (cwd, ...args) => cp.spawnSync(process.execPath, [BIN, ...args], { cwd, encoding: "utf8", env: { ...process.env, CLAUDE_BIN: "/nonexistent/claude" } });
const dir = (name) => { const d = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "hippo-")), name); fs.mkdirSync(d); return d; };
const git = (cwd, ...a) => { const r = cp.spawnSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8", env: process.env.HIPPO_TEST_DATE ? { ...process.env, GIT_COMMITTER_DATE: process.env.HIPPO_TEST_DATE } : process.env }); assert.strictEqual(r.status, 0, r.stderr); return r.stdout; };
let n = 0;
const change = (repo, m) => { fs.writeFileSync(path.join(repo, `f${++n}.txt`), m); git(repo, "add", "-A"); git(repo, "commit", "-q", "-m", m); };
const repoAt = (name) => { const r = dir(name); git(r, "init", "-q", "-b", "main"); fs.writeFileSync(path.join(r, "base.txt"), "start\n"); git(r, "add", "-A"); git(r, "commit", "-q", "-m", "start"); return r; };
const stashAged = (repo, days, msg) => {
  fs.appendFileSync(path.join(repo, "base.txt"), msg);
  process.env.HIPPO_TEST_DATE = new Date(Date.now() - days * 864e5).toISOString();
  try { git(repo, "stash", "push", "-q", "-m", msg); } finally { delete process.env.HIPPO_TEST_DATE; }
};

test("notes cut by the token budget are not counted as named, and come back at the next session start", () => {
  const v = freshVault(), P = L.paths(v), repo = repoAt("shop"), cue = require("../src/cue");
  fs.writeFileSync(P.config, JSON.stringify({ cue: { maxTokens: 160 } }));
  cue.build(P, repo, { log: true, session: "s1" });
  for (const k of [1, 2]) { change(repo, `Use the experimental streaming exporter number ${k} for the nightly reports`); git(repo, "revert", "--no-edit", "HEAD"); }
  git(repo, "commit", "-q", "--allow-empty", "-m", "WIP: invoice PDF layout with the new brand fonts and margins");
  stashAged(repo, 10, "half of the dashboard chart refactor");
  const a = cue.build(P, repo, { log: true, session: "s2" });
  assert.match(a, /cut to the token budget/);
  assert.match(a, /Reverted since the last session here \(/);
  assert.doesNotMatch(a, /dashboard chart refactor/);
  const logged = L.readJsonl(P.access);
  assert.ok(!logged.some((x) => x.tool === "cue-stash"), "a stash that was cut is not logged as named");
  fs.writeFileSync(P.config, JSON.stringify({ cue: { maxTokens: 2000 } }));
  const b = cue.build(P, repo, { log: true, session: "s3" });
  assert.match(b, /Stashed a week or more ago and not brought back .*\n  - stash@\{0\}, 10 days ago: on main: half of the dashboard chart refactor/);
  assert.match(b, /WIP: invoice PDF layout/); // the commit note cut last time comes back (HEAD was not remembered)
  for (const k of [1, 2]) assert.strictEqual(a.includes(`exporter number ${k}`) + b.includes(`exporter number ${k}`), 1, `number ${k}`); // each named once: cut ones come back, named ones do not
  const c = cue.build(P, repo, { log: true, session: "s4" });
  assert.doesNotMatch(c, /Stashed|Reverted|Unfinished/);
});

test("TODO, FIXME, temp and tmp count as unfinished only with a colon or brackets", () => {
  const { UNFINISHED } = require("../src/commitcheck");
  for (const s of ["Temp sensor readings", "tmp dir cleanup", "Todo app: add filter", "Fixme parser", "TODO list sorting"]) assert.ok(!UNFINISHED.test(s), s);
  for (const s of ["TODO: wire it", "temp: logging", "[tmp] stub", "(fixme) parser", "WIP checkout", "feat(cart): todo: x"]) assert.ok(UNFINISHED.test(s), s);
});

test("decay lists old stashes in every repository a session started in this month, and metrics says what came of the notes", () => {
  const v = freshVault(), P = L.paths(v), repo = repoAt("store"), cue = require("../src/cue"), here = dir("neutral");
  cue.build(P, repo, { log: true, session: "s1" }); // remembers the repository
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(v, ".commit-seen.json"), "utf8"))[L.norm(repo)].dir, repo);
  stashAged(repo, 20, "the old cart rewrite");
  stashAged(repo, 3, "this week's try");
  const d = cli(here, "decay", "--vault", v).stdout;
  assert.match(d, /Stashes left for 14 or more days in your repositories .*\n- store stash@\{1\}, 20 days: on main: the old cart rewrite/);
  assert.doesNotMatch(d, /this week's try|example\.com/);
  // metrics: a reverted commit kept as a dead end, an unfinished one with a to-do, a stash dropped since.
  change(repo, "Use the websocket seat lock"); git(repo, "revert", "--no-edit", "HEAD");
  git(repo, "commit", "-q", "--allow-empty", "-m", "WIP: invoice PDF layout");
  cue.build(P, repo, { log: true, session: "s2" });
  cli(here, "deadends", "add", "Use the websocket seat lock", "--why", "locks leaked", "--vault", v);
  cli(here, "loop", "add", "Finish the invoice PDF layout", "--vault", v);
  git(repo, "stash", "drop", "-q", "stash@{1}");
  const m = cli(here, "metrics", "--vault", v).stdout;
  assert.match(m, /Commit and stash notes at session start: 1 reverted commit\(s\) named, 1 kept as a dead end; 1 unfinished commit\(s\), 1 with a to-do now; 1 old stash\(es\), 1 brought back or dropped since/);
  fs.writeFileSync(P.config, JSON.stringify({ decay: { stashDays: 0 } }));
  assert.deepStrictEqual(require("../src/decay").oldStashes(P), []);
});
