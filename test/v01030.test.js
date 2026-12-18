// 0.10.30: a repository and its worktree share one stash list and are looked at once; the stash note follows
// cue.stashDays and gives the to-do command; metrics leaves out stashes of a repository that is gone; the weekly
// review lists branches with commits on this computer only, and old branches never merged.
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
let when = "";
const git = (cwd, ...a) => { const r = cp.spawnSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8", env: when ? { ...process.env, GIT_COMMITTER_DATE: when, GIT_AUTHOR_DATE: when } : process.env }); assert.strictEqual(r.status, 0, r.stderr); return r.stdout; };
const daysAgo = (d, fn) => { when = new Date(Date.now() - d * 864e5).toISOString(); try { fn(); } finally { when = ""; } };
let n = 0;
const change = (repo, m) => { fs.writeFileSync(path.join(repo, `f${++n}.txt`), m); git(repo, "add", "-A"); git(repo, "commit", "-q", "-m", m); };
const repoAt = (name) => { const r = dir(name); git(r, "init", "-q", "-b", "main"); fs.writeFileSync(path.join(r, "base.txt"), "start\n"); git(r, "add", "-A"); git(r, "commit", "-q", "-m", "start"); return r; };
const stashAged = (repo, days, msg) => { fs.appendFileSync(path.join(repo, "base.txt"), msg); daysAgo(days, () => git(repo, "stash", "push", "-q", "-m", msg)); };

test("a repository opened as a worktree too is looked at once, so its stash is listed once", () => {
  const v = freshVault(), P = L.paths(v), repo = repoAt("shop"), wt = repo + "-side", cue = require("../src/cue");
  git(repo, "worktree", "add", "-q", "-b", "side", wt);
  cue.build(P, repo, { log: true }); cue.build(P, wt, { log: true });
  stashAged(repo, 20, "the old cart rewrite");
  const d = cli(os.tmpdir(), "decay", "--vault", v).stdout;
  assert.strictEqual((d.match(/the old cart rewrite/g) || []).length, 1, d);
  assert.match(d, /\n- shop stash@\{0\}, 20 days: on main: the old cart rewrite/);
});

test("the stash note says the age cue.stashDays sets and gives the to-do command", () => {
  const v = freshVault(), P = L.paths(v), repo = repoAt("app"), cue = require("../src/cue");
  fs.writeFileSync(P.config, JSON.stringify({ cue: { stashDays: 3 } }));
  cue.build(P, repo, { log: true });
  stashAged(repo, 4, "four days of the search filter");
  const c = cue.build(P, repo, { log: true });
  assert.match(c, /Stashed 3 days or more ago and not brought back \(.*on a yes: hippo loop add "<what is left in the stash>"; never apply or drop it yourself\):\n  - stash@\{0\}, 4 days ago: on main: four days of the search filter/);
  assert.doesNotMatch(c, /a week/);
});

test("metrics leaves out the stashes of a repository deleted or moved since, instead of counting them as brought back", () => {
  const v = freshVault(), P = L.paths(v), repo = repoAt("gone"), cue = require("../src/cue");
  cue.build(P, repo, { log: true });
  stashAged(repo, 10, "a stash in a folder deleted later");
  assert.match(cue.build(P, repo, { log: true }), /a stash in a folder deleted later/);
  fs.rmSync(path.dirname(repo), { recursive: true, force: true });
  const m = require("../src/metrics").collect(P).commitNotes;
  assert.strictEqual(m.stashesGone, 0);
  assert.strictEqual(m.stashes, 0);
});

test("the weekly review lists branches with commits on this computer only, and old branches never merged", () => {
  const v = freshVault(), P = L.paths(v), cue = require("../src/cue");
  const remote = dir("remote.git"); git(remote, "init", "-q", "--bare", "-b", "main");
  const repo = repoAt("billing");
  git(repo, "remote", "add", "origin", remote); git(repo, "push", "-q", "origin", "main");
  cue.build(P, repo, { log: true }); // a session started here: the repository is known
  git(repo, "checkout", "-q", "-b", "local-only");
  daysAgo(5, () => change(repo, "Draft the refund rules"));
  change(repo, "And the tests for them");
  git(repo, "checkout", "-q", "main");
  git(repo, "checkout", "-q", "-b", "pushed-old");
  daysAgo(40, () => change(repo, "Try the old tax table"));
  git(repo, "push", "-q", "origin", "pushed-old");
  git(repo, "checkout", "-q", "main");
  git(repo, "checkout", "-q", "-b", "merged-old");
  daysAgo(45, () => change(repo, "Rename the invoice field"));
  git(repo, "checkout", "-q", "main"); git(repo, "merge", "-q", "--ff-only", "merged-old"); git(repo, "push", "-q", "origin", "main");
  git(repo, "checkout", "-q", "-b", "squashed");
  daysAgo(35, () => change(repo, "Squash merged on the site"));
  git(repo, "push", "-q", "-u", "origin", "squashed"); git(repo, "push", "-q", "origin", "--delete", "squashed"); git(repo, "fetch", "-q", "--prune");
  git(repo, "checkout", "-q", "main");
  git(repo, "checkout", "-q", "-b", "fresh");
  change(repo, "Today's work"); // on this computer only, but today
  git(repo, "checkout", "-q", "main");
  const d = cli(os.tmpdir(), "decay", "--vault", v).stdout;
  assert.match(d, /Branches with commits on this computer only, the oldest 3 or more days old .*\n- billing local-only: 2 commit\(s\), the oldest 5 days/);
  assert.match(d, /Branches not merged and with no commit for 30 or more days .*\n- billing pushed-old: 40 days/);
  assert.match(d, /\n- billing squashed: 35 days \(its remote branch was deleted: probably merged on GitHub\)/);
  assert.doesNotMatch(d, /merged-old|billing fresh|billing main|squashed: 1 commit/);
  fs.writeFileSync(P.config, JSON.stringify({ decay: { unpushedDays: 0, branchDays: 0 } }));
  assert.doesNotMatch(cli(os.tmpdir(), "decay", "--vault", v).stdout, /^Branches/m);
});
