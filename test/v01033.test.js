// 0.10.33: an old branch that is checked out, here or in a worktree, is marked, since git branch -D refuses it.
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
const withRemote = (name) => {
  const remote = dir(name + ".git"); git(remote, "init", "-q", "--bare", "-b", "main");
  const r = dir(name); git(r, "init", "-q", "-b", "main"); change(r, "start");
  git(r, "remote", "add", "origin", remote); git(r, "push", "-q", "-u", "origin", "main");
  return { r, remote };
};
const decay = (v) => cli(os.tmpdir(), "decay", "--vault", v).stdout;

test("an old branch checked out here or in a worktree is marked, since git refuses to delete it", () => {
  const v = freshVault(), P = L.paths(v), { r } = withRemote("desk");
  require("../src/cue").build(P, r, { log: true });
  for (const b of ["here", "elsewhere", "free"]) { git(r, "checkout", "-q", "-b", b); daysAgo(40, () => change(r, `Work on ${b}`)); git(r, "push", "-q", "origin", b); git(r, "checkout", "-q", "main"); }
  git(r, "checkout", "-q", "here");
  git(r, "worktree", "add", "-q", r + "-wt", "elsewhere");
  const d = decay(v);
  assert.match(d, /\n- desk here: 40 days \(checked out, here or in a worktree: switch away or remove the worktree before deleting it\)/);
  assert.match(d, /\n- desk elsewhere: 40 days \(checked out, here or in a worktree/);
  assert.match(d, /\n- desk free: 40 days\n/);
});
