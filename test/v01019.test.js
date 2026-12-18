// 0.10.19: a reworded waiting loop keeps the day its wait started; sleep can end a wait; a broken @waiting quote is
// reported; the same name again keeps the count; decay suggests @waiting; @needs holds a loop back until another one
// is closed; @when:branch:<name> comes up on that git branch.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const os = require("os");
const cp = require("child_process");
const L = require("../src/lib");
const { freshVault, ROOT } = require("./helpers");

const BIN = path.join(ROOT, "bin", "hippo.js");
const day = (n) => L.dayOf(Date.now() + n * 864e5);
const cli = (...args) => cp.spawnSync(process.execPath, [BIN, ...args], { encoding: "utf8", env: { ...process.env, CLAUDE_BIN: "/nonexistent/claude" } });
const loops = (P, ...l) => fs.writeFileSync(P.loops, `# Open loops\n\n${l.join("\n")}\n`);
const file = (P) => fs.readFileSync(P.loops, "utf8");

test("a waiting loop reworded since keeps the day its wait started", () => {
  const v = freshVault(), P = L.paths(v);
  loops(P, `- [ ] ${day(-40)} (web) get the contract back`);
  assert.strictEqual(cli("loop", "wait", "contract", "--on", "dana", "--vault", v).status, 0);
  require("../src/apply").applyLoop(P, `loop: ${L.openLoops(P)[0]}\nnow: get the signed contract back from legal`);
  assert.match(file(P), /get the signed contract back from legal @waiting:dana/);
  assert.doesNotMatch(require("../src/cue").build(P, "/x"), /Waiting on dana for/, "the wait started today, not 40 days ago");
});

test("sleep ends a wait when the reply came, keeping the loop's other tags", () => {
  const v = freshVault(), P = L.paths(v), S = require("../src/sleep");
  loops(P, "- [ ] 2026-12-10 (web) Get Priya's review of the pricing page @waiting:Priya @due:2026-12-30");
  assert.match(S.PROMPT("x", "y"), /set "waiting_on" to "none"/);
  const t = { session: "abcd1234abcd9999", cwd: "/tmp/web", start: "2026-12-15T10:00:00Z", turns: [{ role: "U", text: "priya review pricing page" }] };
  const res = S.writeOutputs(P, t, { title: "x", summary: "s", loop_updates: [{ loop: "L1", now: "Answer Priya's review comments on the pricing page", waiting_on: "none", evidence: "Priya replied" }] }, [], [], S.relatedLoops(P, t, 20));
  assert.strictEqual(res.loopUpdates, 1);
  const c = require("../src/candidates").all(P).find((x) => x.kind === "loop-update");
  assert.match(c.body, /waiting: off/);
  assert.strictEqual(cli("candidates", "accept", c.id, "--vault", v).status, 0);
  assert.match(file(P), /- \[ \] 2026-12-10 \(web\) Answer Priya's review comments on the pricing page @due:2026-12-30\n/);
  // "none" alone, with the text unchanged, still ends the wait.
  loops(P, "- [ ] 2026-12-10 (web) Hear back from the venue @waiting:venue");
  const t2 = { ...t, session: "abcd1234abcd8888", turns: [{ role: "U", text: "hear back venue" }] };
  assert.strictEqual(S.writeOutputs(P, t2, { title: "x", summary: "s", loop_updates: [{ loop: "L1", now: "", waiting_on: "none", evidence: "they answered" }] }, [], [], S.relatedLoops(P, t2, 20)).loopUpdates, 1);
  const c2 = require("../src/candidates").all(P).find((x) => x.kind === "loop-update" && /venue/.test(x.body));
  require("../src/apply").applyLoop(P, c2.body);
  assert.match(file(P), /- \[ \] 2026-12-10 \(web\) Hear back from the venue\n/);
});

test("a @waiting quote that never closes is not read as a name, and lint says so", () => {
  const v = freshVault(), P = L.paths(v);
  loops(P, `- [ ] ${day(-1)} (web) hear back @waiting:"the landlord`);
  assert.strictEqual(L.loopWaiting(L.openLoops(P)[0]), "");
  assert.doesNotMatch(L.loopShow(L.openLoops(P)[0]), /waiting on "/);
  assert.match(cli("lint", "--vault", v).stdout, /"@waiting:" opens a quote that never closes/);
});

test("the same name again keeps the count where it was", () => {
  const v = freshVault(), P = L.paths(v);
  loops(P, `- [ ] ${day(-2)} (web) get the keys @waiting:sam`);
  const before = file(P);
  const r = cli("loop", "wait", "keys", "--on", "Sam", "--vault", v);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /Already waiting on sam/);
  assert.strictEqual(file(P), before);
  assert.ok(!L.readJsonl(P.access).some((a) => a.tool === "loop-wait"), "no new start day");
});

test("decay suggests @waiting for a loop whose text says it waits on someone", () => {
  const v = freshVault(), P = L.paths(v);
  loops(P, `- [ ] ${day(-2)} (web) Pull request is open: wait for the owner's review`, `- [ ] ${day(-2)} (web) esperando respuesta del contador`, `- [ ] ${day(-2)} (web) ship the release notes`, `- [ ] ${day(-2)} (web) wait for the vendor @waiting:vendor`);
  const hints = require("../src/decay").oldLoops(P).waitHints.map((r) => L.loopText(r.l));
  assert.deepStrictEqual(hints.map((h) => h.replace(/^\S+ \(web\) /, "")), ["Pull request is open: wait for the owner's review", "esperando respuesta del contador"]);
  assert.match(cli("decay", "--vault", v).stdout, /text says they wait on someone[\s\S]*hippo loop wait [^)]*--on <who>/);
});

test("@needs holds a loop back until the loop it names is closed", () => {
  const v = freshVault(), P = L.paths(v);
  loops(P, `- [ ] ${day(-1)} (web) merge the auth pull request`);
  let r = cli("loop", "add", "deploy the auth service to staging", "--project", "web", "--needs", "auth pull request", "--vault", v);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(file(P), /deploy the auth service to staging @needs:"auth pull request"/);
  assert.strictEqual(cli("loop", "add", "x y z deploy", "--project", "web", "--needs", "nothing like this", "--vault", v).status, 1, "--needs must name one open loop");
  const C = require("../src/cue");
  let cue = C.build(P, "/x");
  assert.match(cue, /Waiting for another loop to be closed first: 1/);
  assert.doesNotMatch(cue, /deploy the auth service/);
  assert.match(cli("loop", "list", "--vault", v).stdout, /\[after: merge the auth pull request\] .*deploy the auth service to staging/);
  r = cli("loop", "close", "merge", "auth", "--vault", v);
  assert.match(r.stdout, /Now ready \(it waited for this one\): .*deploy the auth service to staging/);
  cue = C.build(P, "/x");
  assert.match(cue, /deploy the auth service to staging/);
  assert.doesNotMatch(cue, /Waiting for another loop/);
  assert.doesNotMatch(cue, /@needs/);
});

test("@when:branch:<name> comes up when the session starts on that git branch, or a command switches to it", () => {
  const v = freshVault(), P = L.paths(v);
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "hippo-br-"));
  fs.mkdirSync(path.join(repo, ".git"));
  fs.writeFileSync(path.join(repo, ".git", "HEAD"), "ref: refs/heads/docs/migration-plan\n");
  fs.mkdirSync(path.join(repo, "src"));
  loops(P, `- [ ] ${day(-1)} (web) answer decisions D1-D4 @when:branch:docs/migration-plan`, `- [ ] ${day(-1)} (web) tag the release @when:branch:release/*`);
  assert.strictEqual(L.gitBranch(path.join(repo, "src")), "docs/migration-plan");
  const cue = require("../src/cue").build(P, path.join(repo, "src"));
  assert.match(cue, /answer decisions D1-D4/);
  assert.doesNotMatch(cue, /tag the release/);
  assert.ok(L.triggerMatches("branch:release/*", "git switch release/1.2"));
  assert.ok(!L.triggerMatches("branch:release/*", "/home/me/release/notes.md"), "a branch trigger never matches a path");
  assert.match(require("../src/cue").build(P, os.tmpdir()), /Reminders waiting for their trigger: 2/);
});
