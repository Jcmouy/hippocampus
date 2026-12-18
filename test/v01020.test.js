// 0.10.20: loops that need each other hold neither; a loop needing a repeating loop is freed once that copy is closed;
// a loop that can move again is not old at once; closing from sleep names the loops now ready; the next session start
// names a freed loop once; decay lists branch reminders whose branch is gone.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const L = require("../src/lib");
const { freshVault, ROOT } = require("./helpers");

const BIN = path.join(ROOT, "bin", "hippo.js");
const day = (n) => L.dayOf(Date.now() + n * 864e5);
const cli = (...args) => cp.spawnSync(process.execPath, [BIN, ...args], { encoding: "utf8", env: { ...process.env, CLAUDE_BIN: "/nonexistent/claude" } });
const loops = (P, ...l) => fs.writeFileSync(P.loops, `# Open loops\n\n${l.join("\n")}\n`);
const cue = (P, opts) => require("../src/cue").build(P, "/x", opts);
// Twelve fresh loops fill the cue, so an old one can only come back on the "still open after" line.
const fill = Array.from({ length: 12 }, (_, i) => `- [ ] ${day(-1)} (web) fresh task ${"abcdefghijkl"[i]}${"mnopqrstuvwx"[i]} item`);

test("two loops that need each other are both listed, and lint says so", () => {
  const v = freshVault(), P = L.paths(v);
  loops(P, `- [ ] ${day(-3)} (web) write the release notes @needs:"tag the release"`, `- [ ] ${day(-3)} (web) tag the release @needs:"release notes"`);
  const c = cue(P);
  assert.match(c, /Open loops \(2\)/);
  assert.doesNotMatch(c, /closed first/);
  assert.match(cli("lint", "--vault", v).stdout, /wait for each other \(@needs\)/);
});

test("a loop that needs a repeating loop is ready once that copy is closed", () => {
  const v = freshVault(), P = L.paths(v);
  loops(P, `- [ ] ${day(-3)} (ops) rotate the backup keys @every:month`, `- [ ] ${day(-3)} (ops) audit the vault after rotation @needs:"rotate backup keys"`);
  assert.match(cli("loop", "list", "--vault", v).stdout, /\[after: rotate the backup keys\]/);
  const r = cli("loop", "close", "rotate", "backup", "--vault", v);
  assert.match(r.stdout, /Next repeat added/);
  assert.match(r.stdout, /Now ready \(it waited for this one\): .*audit the vault/);
  assert.doesNotMatch(cli("loop", "list", "--vault", v).stdout, /\[after:/);
  assert.match(cue(P), /audit the vault after rotation/);
});

test("a loop whose wait ended, or whose needed loop was closed, is not old at once", () => {
  let v = freshVault(), P = L.paths(v);
  loops(P, `- [ ] ${day(-60)} (web) get the signed contract back @waiting:legal`, ...fill);
  assert.strictEqual(cli("loop", "wait", "signed", "contract", "--off", "--vault", v).status, 0);
  assert.doesNotMatch(cue(P), /still open after/);
  assert.ok(!require("../src/decay").oldLoops(P).old.length, "decay counts from the day the wait ended");
  v = freshVault(); P = L.paths(v);
  loops(P, `- [ ] ${day(-60)} (web) merge the auth pull request`, `- [ ] ${day(-60)} (web) deploy the auth service to staging @needs:"auth pull request"`, ...fill);
  assert.strictEqual(cli("loop", "close", "merge", "auth", "--vault", v).status, 0);
  assert.doesNotMatch(cue(P), /still open after/);
});

test("accepting a loop update that closes a loop names the loops now ready", () => {
  const v = freshVault(), P = L.paths(v);
  loops(P, `- [ ] ${day(-2)} (web) merge the auth pull request`, `- [ ] ${day(-2)} (web) deploy the auth service to staging @needs:"auth pull request"`);
  const out = require("../src/apply").apply(P, { kind: "loop-update", body: `loop: ${L.openLoops(P)[0]}\ndone: yes` });
  assert.match(out, /Now ready \(it waited for this one\): .*deploy the auth service/);
});

test("the session start names a loop freed by a hand edit once", () => {
  const v = freshVault(), P = L.paths(v);
  loops(P, `- [ ] ${day(-2)} (web) merge the auth pull request`, `- [ ] ${day(-2)} (web) deploy the auth service to staging @needs:"auth pull request"`);
  assert.match(cue(P, { log: true, session: "s1" }), /closed first: 1/);
  fs.writeFileSync(P.loops, fs.readFileSync(P.loops, "utf8").replace("- [ ] ", "- [x] ").replace("pull request\n", `pull request done ${day(0)}\n`));
  assert.match(cue(P, { log: true, session: "s2" }), /Ready now \(the loop it waited for is closed; mention it once\): .*deploy the auth service/);
  assert.doesNotMatch(cue(P, { log: true, session: "s3" }), /Ready now/);
});

test("decay lists a week-old branch reminder whose branch is in no known repository", () => {
  const v = freshVault(), P = L.paths(v);
  fs.mkdirSync(path.join(v, ".git", "refs", "heads", "feature"), { recursive: true });
  fs.writeFileSync(path.join(v, ".git", "HEAD"), "ref: refs/heads/main\n");
  fs.writeFileSync(path.join(v, ".git", "refs", "heads", "main"), "0".repeat(40) + "\n");
  fs.writeFileSync(path.join(v, ".git", "refs", "heads", "feature", "live"), "0".repeat(40) + "\n");
  fs.writeFileSync(path.join(v, ".git", "packed-refs"), `# pack-refs\n${"1".repeat(40)} refs/remotes/origin/release/2026\n`);
  loops(P,
    `- [ ] ${day(-10)} (web) update the migration notes @when:branch:feature/old-auth`,
    `- [ ] ${day(-10)} (web) check the flag @when:branch:feature/live`,
    `- [ ] ${day(-10)} (web) bump the version @when:branch:release/*`,
    `- [ ] ${day(-2)} (web) write the docs @when:branch:feature/not-made-yet`);
  const gone = require("../src/decay").goneBranchLoops(P);
  assert.deepStrictEqual(gone.map((x) => x.b[0]), ["feature/old-auth"]);
  assert.match(cli("decay", "--vault", v).stdout, /Branch reminders whose branch is in none of your known repositories[\s\S]*branch feature\/old-auth/);
});

test("the README says waiting to-dos stay out of the way", () => {
  assert.match(fs.readFileSync(path.join(ROOT, "README.md"), "utf8"), /waits on someone, or on another to-do, stays out of the way/);
});
