// 0.10.26: commits made outside Claude Code are checked at the next session start; a loop skipped on several days is
// listed by decay; fixes for --quick with --skip, an empty --skip, and the loop help text.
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

test("a commit made outside Claude since the last session start may finish a loop, named once", () => {
  const v = freshVault(), P = L.paths(v), repo = dir("shop"), cue = require("../src/cue");
  git(repo, "init", "-q", "-b", "main"); git(repo, "commit", "-q", "--allow-empty", "-m", "start");
  loops(P, `- [ ] ${day(-3)} (shop) Rotate the staging database password: ask ops first`, `- [ ] ${day(-3)} (shop) Finish the page split @when:branch:split-pages`, `- [ ] ${day(-3)} (shop) write the cart tests`);
  const first = cue.build(P, repo, { log: true, session: "s1" });
  assert.doesNotMatch(first, /Commits since/); // the first session only remembers where the repository is
  git(repo, "commit", "-q", "--allow-empty", "-m", "Rotate the staging database password");
  git(repo, "checkout", "-q", "-b", "split-pages"); git(repo, "commit", "-q", "--allow-empty", "-m", "split"); git(repo, "checkout", "-q", "main");
  git(repo, "merge", "-q", "--no-ff", "split-pages", "-m", "Merge pull request #3 from someone/split-pages");
  assert.doesNotMatch(cue.build(P, repo, {}), /Rotate.*\n.*Rotate/); // hippo cue (no log) shows it without remembering
  const c = cue.build(P, repo, { log: true, session: "s2" });
  assert.match(c, /Commits since the last session here may finish open loops/);
  assert.match(c, /Rotate the staging database password.*\(commit [0-9a-f]{7,}: Rotate the staging database password\) -> hippo loop close rotate/);
  assert.match(c, /Finish the page split.*Merge pull request #3/);
  assert.strictEqual((c.match(/ask ops first/g) || []).length, 1, c); // not listed again under Open loops
  assert.doesNotMatch(c, /Reminders waiting for their trigger/); // the branch reminder is named above, not counted
  assert.match(fs.readFileSync(path.join(v, ".gitignore"), "utf8"), /^\.commit-seen\.json$/m);
  assert.doesNotMatch(cue.build(P, repo, { log: true, session: "s3" }), /Commits since/); // HEAD did not move
  // A new commit whose loop was already named (or named after a commit Claude ran) is not named again.
  git(repo, "commit", "-q", "--allow-empty", "-m", "Rotate the staging database password again");
  L.logAccess(P, "commit-loop", { n: 1, keys: [L.waitKey(L.openLoops(P).find((l) => /cart tests/.test(l)))] });
  git(repo, "commit", "-q", "--allow-empty", "-m", "write the cart tests");
  assert.doesNotMatch(cue.build(P, repo, { log: true, session: "s4" }), /Commits since/);
  // Off with loops.commitCheck.
  fs.writeFileSync(P.config, JSON.stringify({ loops: { commitCheck: false } }));
  git(repo, "commit", "-q", "--allow-empty", "-m", "Finish the page split");
  assert.deepStrictEqual(require("../src/commitcheck").sinceLast(P, repo, {}), []);
});

test("the post-tool hook logs which loops it named, so the session start does not name them again", () => {
  const src = fs.readFileSync(path.join(ROOT, "src", "notices.js"), "utf8"); // the hook's work, shared with api.js
  assert.match(src, /"commit-loop", \{ n: hits\.length, keys:/);
  assert.match(src, /"merge-loop", \{ n: onBranch\.length, branch, keys:/);
  assert.match(fs.readFileSync(path.join(ROOT, "template", "gitignore"), "utf8"), /^\.commit-seen\.json$/m);
});

test("a loop skipped on several days is listed by decay, and metrics counts the skips", () => {
  const v = freshVault(), P = L.paths(v), here = dir("neutral");
  loops(P, `- [ ] ${day(-5)} (x) rewrite the billing module`, `- [ ] ${day(-4)} (x) write the cart tests`);
  const key = L.waitKey(L.openLoops(P)[0]);
  const at = (n) => new Date(Date.now() - n * 864e5).toISOString();
  const log = fs.existsSync(P.access) ? fs.readFileSync(P.access, "utf8") : "";
  fs.writeFileSync(P.access, log + [1, 2].map((n) => JSON.stringify({ ts: at(n), tool: "loop-skip", keys: [key] })).join("\n") + "\n");
  assert.deepStrictEqual(require("../src/decay").skippedLoops(P), []); // two days: not yet
  cli(here, "loop", "next", "--vault", v, "--skip", "billing module");
  const s = require("../src/decay").skippedLoops(P);
  assert.strictEqual(s.length, 1); assert.strictEqual(s[0].days, 3);
  const r = cli(here, "decay", "--vault", v);
  assert.match(r.stdout, /Open loops skipped as the next thing to do on 3 or more days this month.*\n- skipped on 3 days: \d{4}-\d{2}-\d{2} \(x\) rewrite the billing module \(hippo loop snooze rewrite\)/);
  const m = cli(here, "metrics", "--vault", v);
  assert.match(m.stdout, /What to do next: asked 1 time\(s\), 3 time\(s\) with a skip/);
  assert.strictEqual(L.config(P).decay.skippedDays, 3);
  fs.writeFileSync(P.config, JSON.stringify({ decay: { skippedDays: 0 } }));
  assert.deepStrictEqual(require("../src/decay").skippedLoops(P), []);
  assert.match(fs.readFileSync(path.join(ROOT, "skill", "brain-review", "SKILL.md"), "utf8"), /skipped as the next thing to do/);
});

test("--quick with --skip says the small ones were skipped, and an empty --skip skips nothing", () => {
  const v = freshVault(), P = L.paths(v), here = dir("neutral");
  loops(P, `- [ ] ${day(-5)} (x) rename the footer file @size:small`, `- [ ] ${day(-4)} (x) rewrite the billing module`);
  const q = cli(here, "loop", "next", "--vault", v, "--quick", "--skip", "footer").stdout;
  assert.match(q, /No other open loop marked small is free to move now \(1 skipped\)/);
  assert.doesNotMatch(q, /Mark a quick one/);
  for (const args of [["--skip"], ["--skip", "--quick"], ["--skip", ""]]) {
    const r = cli(here, "loop", "next", "--vault", v, ...args).stdout;
    assert.match(r, /Say which loop to skip with a few words from it/, args.join(" "));
    assert.doesNotMatch(r, /^Next:/m);
  }
  assert.match(require("../src/loop").next(P, { skip: "  " }), /Say which loop to skip/);
});

test("the loop help, the reference and the guide for other assistants name every option", () => {
  const { USAGE } = require("../src/loop");
  const help = cp.spawnSync(process.execPath, [BIN, "help"], { encoding: "utf8" });
  const text = help.stdout + help.stderr;
  const ref = fs.readFileSync(path.join(ROOT, "docs", "reference.md"), "utf8");
  const row = (cmd) => ref.split("\n").find((l) => l.startsWith("| `hippo loop " + cmd)) || "";
  const flags = (line) => [...new Set(line.match(/--[a-z-]+/g) || [])];
  for (const cmd of ["add", "list", "next"]) {
    const u = USAGE.split("\n").find((l) => l.startsWith("hippo loop " + cmd)) || "";
    for (const f of flags(u)) {
      assert.ok(row(cmd).includes(f), `reference row for loop ${cmd} lacks ${f}`);
      assert.ok(new RegExp(`loop ${cmd} [^|]*${f}`).test(text), `hippo help for loop ${cmd} lacks ${f}`);
    }
  }
  assert.match(fs.readFileSync(path.join(ROOT, "docs", "other-assistants.md"), "utf8"), /memory_next_loop` when the user asks what to do next \(with `quick` for something small, `skip` for something else\)/);
});
