// 0.10.28: a commit marked unfinished finishes no loop; a reverted merge is named by its branch; WIP counts only at
// the start or in brackets; a stash left for a week is named once at the session start.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const cp = require("child_process");
const L = require("../src/lib");
const { freshVault } = require("./helpers");

const day = (n) => L.dayOf(Date.now() + n * 864e5);
const loops = (P, ...l) => fs.writeFileSync(P.loops, `# Open loops\n\n${l.join("\n")}\n`);
const dir = (name) => { const d = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "hippo-")), name); fs.mkdirSync(d); return d; };
const git = (cwd, ...a) => { const r = cp.spawnSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...a], { encoding: "utf8", env: process.env.HIPPO_TEST_DATE ? { ...process.env, GIT_COMMITTER_DATE: process.env.HIPPO_TEST_DATE } : process.env }); assert.strictEqual(r.status, 0, r.stderr); return r.stdout; };
const repoAt = (name) => { const r = dir(name); git(r, "init", "-q", "-b", "main"); git(r, "commit", "-q", "--allow-empty", "-m", "start"); return r; };

test("a commit marked unfinished does not count as finishing the loop it matches", () => {
  const v = freshVault(), P = L.paths(v), repo = repoAt("shop"), cue = require("../src/cue"), C = require("../src/commitcheck");
  loops(P, `- [ ] ${day(-2)} (shop) Add checkout form validation`);
  cue.build(P, repo, { log: true, session: "s1" });
  git(repo, "commit", "-q", "--allow-empty", "-m", "WIP: checkout form validation");
  assert.doesNotMatch(cue.build(P, repo, { log: true, session: "s2" }), /may finish/);
  // After a commit Claude runs too.
  assert.strictEqual(C.workText('git commit -m "WIP: checkout form validation"', "[main 1a2b3c4] WIP: checkout form validation\n 1 file changed"), "");
  assert.strictEqual(C.workText("git commit -m 'fixup! checkout form validation'", "[main 1a2b3c4] fixup! checkout form validation\n 1 file changed"), "");
  assert.match(C.workText('git commit -m "Add checkout form validation"', "[main 1a2b3c4] Add checkout form validation\n 1 file changed"), /checkout form validation/);
  git(repo, "commit", "-q", "--allow-empty", "-m", "Finish the checkout form validation");
  assert.match(cue.build(P, repo, { log: true, session: "s3" }), /may finish an open loop/);
});

test("WIP counts as unfinished only at the start of the message or in brackets", () => {
  const { UNFINISHED } = require("../src/commitcheck");
  for (const s of ["WIP: checkout", "wip checkout", "feat(cart): WIP checkout", "Checkout form (WIP)", "[wip] cart", "TODO: wire it", "fixup! cart"]) assert.ok(UNFINISHED.test(s), s);
  for (const s of ["Remove the WIP banner from the dashboard", "Drop the wip label check", "Add the todo list page", "Template engine", "temperature sensor"]) assert.ok(!UNFINISHED.test(s), s);
});

test("a reverted merge is offered as a dead end by its branch's words, not the merge line", () => {
  const v = freshVault(), P = L.paths(v), repo = repoAt("tickets"), cue = require("../src/cue");
  cue.build(P, repo, { log: true, session: "s1" });
  git(repo, "checkout", "-q", "-b", "feature-seat-lock");
  fs.writeFileSync(path.join(repo, "a.txt"), "a"); git(repo, "add", "-A"); git(repo, "commit", "-q", "-m", "seat lock");
  git(repo, "checkout", "-q", "main");
  git(repo, "merge", "-q", "--no-ff", "feature-seat-lock", "-m", "Merge pull request #4 from someone/feature-seat-lock");
  git(repo, "revert", "--no-edit", "-m", "1", "HEAD");
  const c = cue.build(P, repo, { log: true, session: "s2" });
  assert.match(c, /Reverted since the last session here \(.*\):\n  - "the feature seat lock branch \(pull request #4\)"/);
  assert.doesNotMatch(c, /Merge pull request #4/);
});

test("a stash left for a week is named once at the session start, without who made it", () => {
  const v = freshVault(), P = L.paths(v), repo = repoAt("store"), cue = require("../src/cue");
  fs.writeFileSync(path.join(repo, "cart.js"), "a\n"); git(repo, "add", "-A"); git(repo, "commit", "-q", "-m", "cart");
  fs.writeFileSync(path.join(repo, "cart.js"), "b\n");
  process.env.HIPPO_TEST_DATE = new Date(Date.now() - 10 * 864e5).toISOString();
  try { git(repo, "stash", "push", "-q", "-m", "half the cart rewrite"); } finally { delete process.env.HIPPO_TEST_DATE; }
  fs.writeFileSync(path.join(repo, "cart.js"), "c\n"); git(repo, "stash", "push", "-q", "-m", "this morning's try"); // too new
  const c = cue.build(P, repo, { log: true, session: "s1" });
  assert.match(c, /Stashed a week or more ago and not brought back \(ask the user once whether to bring it back or keep it as a to-do; git stash show -p <ref> shows it; to keep it as a to-do, on a yes: hippo loop add "<what is left in the stash>"; never apply or drop it yourself\):\n  - stash@\{1\}, 10 days ago: on main: half the cart rewrite\n/);
  assert.doesNotMatch(c, /this morning's try|example\.com/);
  assert.doesNotMatch(cue.build(P, repo, { log: true, session: "s2" }), /Stashed/); // named once
  fs.writeFileSync(P.config, JSON.stringify({ cue: { stashDays: 0 } }));
  assert.deepStrictEqual(require("../src/commitcheck").stashes(P, repo), []);
  assert.strictEqual(L.config(L.paths(freshVault())).cue.stashDays, 7);
});
