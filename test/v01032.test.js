// 0.10.32: a branch merged into the remote's main branch (on GitHub, not pulled yet) is not listed as unmerged; a listed
// branch names the open loop it may be about; a repository not fetched for decay.fetchDays is named, since the lists
// compare with what git last fetched.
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

test("a branch merged on the remote's main branch, not pulled yet, is not listed as not merged", () => {
  const v = freshVault(), P = L.paths(v), { r, remote } = withRemote("pay");
  require("../src/cue").build(P, r, { log: true });
  git(r, "checkout", "-q", "-b", "card-form"); daysAgo(40, () => change(r, "Card form")); git(r, "push", "-q", "-u", "origin", "card-form");
  git(r, "checkout", "-q", "-b", "still-open"); daysAgo(40, () => change(r, "Still open work")); git(r, "push", "-q", "-u", "origin", "still-open");
  git(r, "checkout", "-q", "main");
  const other = path.join(dir("clone"), "x"); git(os.tmpdir(), "clone", "-q", remote, other);
  git(other, "merge", "-q", "--no-ff", "origin/card-form", "-m", "Merge pull request #1 from someone/card-form"); git(other, "push", "-q", "origin", "main");
  git(r, "fetch", "-q");
  const d = decay(v);
  assert.match(d, /\n- pay still-open: 40 days/);
  assert.doesNotMatch(d, /card-form/);
});

test("a listed branch names the open loop it may be about: a branch reminder for it, or its words", () => {
  const v = freshVault(), P = L.paths(v), { r } = withRemote("shop");
  fs.appendFileSync(P.loops, "\n- [ ] 2026-11-01 (shop) Finish the refund rules for partial orders\n- [ ] 2026-11-02 (shop) Review the coupon stacking @when:branch:coupons\n");
  require("../src/cue").build(P, r, { log: true });
  git(r, "checkout", "-q", "-b", "refund-rules"); daysAgo(5, () => change(r, "Refund rules draft"));
  git(r, "checkout", "-q", "main"); git(r, "checkout", "-q", "-b", "coupons"); daysAgo(45, () => change(r, "Coupons")); git(r, "push", "-q", "-u", "origin", "coupons");
  git(r, "checkout", "-q", "main");
  const d = decay(v);
  assert.match(d, /\n- shop refund-rules: 1 commit\(s\), the oldest 5 days; to-do it may be about: 2026-11-01 \(shop\) Finish the refund rules for partial orders/);
  assert.match(d, /\n- shop coupons: 45 days; to-do it may be about: 2026-11-02 \(shop\) Review the coupon stacking/);
});

test("a repository with a branch listed and not fetched for decay.fetchDays is named, so the lists are read with care", () => {
  const v = freshVault(), P = L.paths(v), { r } = withRemote("ledger");
  require("../src/cue").build(P, r, { log: true });
  git(r, "checkout", "-q", "-b", "old-try"); daysAgo(6, () => change(r, "Old try")); git(r, "checkout", "-q", "main");
  assert.doesNotMatch(decay(v), /not updated in/);
  const common = path.join(r, ".git"), old = new Date(Date.now() - 20 * 864e5);
  const touch = (f) => { if (fs.statSync(f).isDirectory()) { for (const e of fs.readdirSync(f)) touch(path.join(f, e)); } else fs.utimesSync(f, old, old); };
  for (const f of ["FETCH_HEAD", "logs/refs/remotes", "refs/remotes"]) if (fs.existsSync(path.join(common, f))) touch(path.join(common, f));
  assert.match(decay(v), /not updated in 14 or more days, so a push or merge made elsewhere is not seen .*\n- ledger: last updated 20 days ago/);
});
