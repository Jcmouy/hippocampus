// 0.10.17: hippo loop add keeps private text out; the cue's "and N more" line points to hippo loop list; @repeated is
// never shown; reminders shown in many sessions and never changed are listed by decay; @waiting loops are shown apart;
// hippo loop archive moves loops closed long ago to open-loops-archive.md, and reopen and metrics still read them.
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
const file = (P) => fs.readFileSync(P.loops, "utf8");

test("hippo loop add never writes text marked private", () => {
  const v = freshVault(), P = L.paths(v);
  loops(P);
  const r = cli("loop", "add", "call the bank about <private>card 4111 ending</private> the fee", "--project", "home", "--when", "<private>acct 77</private>bank", "--vault", v);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.doesNotMatch(file(P), /4111|acct 77/);
  assert.match(file(P), /call the bank about \[private\] the fee/);
});

test("the cue's line for the loops it leaves out points to hippo loop list, not the whole file", () => {
  const v = freshVault(), P = L.paths(v);
  loops(P, ...Array.from({ length: 9 }, (_, i) => `- [ ] ${day(-i)} (web) web task number ${i}`));
  const out = require("../src/cue").build(P, "/x");
  assert.match(out, /\.\.\.and \d+ more \(hippo loop list shows them all\)/);
  assert.doesNotMatch(out, /more in open-loops\.md/);
  assert.doesNotMatch(require("../src/loop").list(P, { limit: 3 }), /open-loops\.md/);
});

test("a loop marked @repeated never shows the tag", () => {
  const P = L.paths(freshVault());
  loops(P, `- [ ] ${day(-1)} (home) water the plants @repeated:week`);
  assert.strictEqual(L.loopText(`${day(-1)} (home) water the plants @repeated:week`), `${day(-1)} (home) water the plants`);
  assert.doesNotMatch(require("../src/cue").build(P, "/x"), /@repeated/);
  assert.doesNotMatch(require("../src/loop").list(P, {}), /@repeated/);
});

test("decay lists a loop the cue showed in many sessions and nobody changed", () => {
  const v = freshVault(), P = L.paths(v);
  loops(P, `- [ ] ${day(-2)} (web) rotate the staging keys`, `- [ ] ${day(-2)} (web) answer the design review`);
  const hook = path.join(ROOT, "hooks", "session-start.js");
  for (let i = 0; i < 10; i++) cp.spawnSync(process.execPath, [hook], { input: JSON.stringify({ session_id: `s${i}`, cwd: "/x", source: "resume" }), env: { ...process.env, HIPPO_HOME: v, CLAUDE_BIN: "/nonexistent/claude" } });
  // The same session again (after a compaction) is not a new show.
  cp.spawnSync(process.execPath, [hook], { input: JSON.stringify({ session_id: "s3", cwd: "/x", source: "compact" }), env: { ...process.env, HIPPO_HOME: v, CLAUDE_BIN: "/nonexistent/claude" } });
  assert.ok(L.readJsonl(P.access).some((a) => a.tool === "cue-loops"), "session start logs the loops it showed");
  // Spread the shows over ten days (decay.ignoredDays asks for 5 different days).
  fs.writeFileSync(P.access, L.readJsonl(P.access).map((a) => JSON.stringify(a.tool === "cue-loops" ? { ...a, ts: new Date(Date.now() - Number(String(a.session).slice(1)) * 864e5).toISOString() } : a)).join("\n") + "\n");
  const D = require("../src/decay");
  assert.deepStrictEqual(D.ignoredLoops(P).map((r) => [r.l.replace(/^\S+ /, ""), r.shows]), [["(web) rotate the staging keys", 10], ["(web) answer the design review", 10]]);
  assert.strictEqual(cli("loop", "snooze", "staging", "--vault", v).status, 0);
  assert.deepStrictEqual(D.ignoredLoops(P).map((r) => r.l.replace(/^\S+ /, "")), ["(web) answer the design review"], "a change starts the count again");
  assert.match(cli("decay", "--vault", v).stdout, /shown at the start of 10 or more sessions[\s\S]*shown in 10 sessions on \d+ days: .*answer the design review/);
  fs.writeFileSync(P.config, JSON.stringify({ decay: { ignoredShows: 0 } }));
  assert.deepStrictEqual(D.ignoredLoops(P), [], "0 turns it off");
});

test("a loop waiting on someone else is counted apart, never offered as old, and listed with --waiting", () => {
  const v = freshVault(), P = L.paths(v);
  loops(P, `- [ ] ${day(-40)} (web) old task nobody touched`, `- [ ] ${day(-1)} (web) ship the release notes`);
  let r = cli("loop", "add", "signed contract from legal", "--project", "web", "--waiting-on", "the legal team", "--vault", v);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(file(P), /signed contract from legal @waiting:"the legal team"/);
  assert.strictEqual(cli("loop", "wait", "old task", "--on", "dana", "--vault", v).status, 0);
  assert.match(file(P), /old task nobody touched @waiting:dana/);
  const cue = require("../src/cue").build(P, "/x");
  assert.match(cue, /Waiting on someone else: 2 \(not listed; hippo loop list --waiting shows them\)/);
  assert.doesNotMatch(cue, /old task|signed contract|still open after/);
  assert.match(cue, /ship the release notes/);
  assert.strictEqual(require("../src/decay").oldLoops(P).old.length, 0, "a loop waiting on someone else is not listed as old");
  r = cli("loop", "list", "--waiting", "--vault", v);
  assert.match(r.stdout, /\[waiting on the legal team\] .*signed contract/);
  assert.match(r.stdout, /\[waiting on dana\] .*old task/);
  assert.doesNotMatch(r.stdout, /release notes/);
  assert.strictEqual(cli("loop", "wait", "old task", "--off", "--vault", v).status, 0);
  assert.doesNotMatch(file(P), /@waiting:dana/);
  assert.strictEqual(cli("loop", "wait", "release", "--vault", v).status, 1, "wait needs --on or --off");
  assert.match(cli("metrics", "--vault", v).stdout, /1 waiting on someone else/);
  // A loop that is due shows even while it waits on someone.
  loops(P, `- [ ] ${day(-1)} (web) the vendor's quote @waiting:vendor @due:${day(1)}`);
  assert.match(require("../src/cue").build(P, "/x"), /\[due tomorrow, waiting on vendor\]/);
});

test("hippo loop archive moves loops closed long ago, and reopen and metrics still find them", () => {
  const v = freshVault(), P = L.paths(v);
  loops(P, `- [ ] ${day(-5)} (web) still open`, `- [x] ${day(-100)} (web) fixed the old login bug done ${day(-90)}`,
    `- [x] ${day(-100)} (web) the old export idea dropped ${day(-80)}`, `- [x] ${day(-20)} (web) closed this month done ${day(-10)}`,
    `- [x] ${day(-100)} (web) water the plants @every:week done ${day(-70)}`);
  let r = cli("loop", "archive", "--vault", v);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /2 loops closed more than 60 days ago would move/);
  assert.ok(!fs.existsSync(P.loopsArchive), "a dry run writes nothing");
  assert.match(cli("decay", "--vault", v).stdout, /Closed loops closed more than 60 days ago: 2/);
  r = cli("loop", "archive", "--apply", "--vault", v);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.doesNotMatch(file(P), /old login bug|old export idea/);
  assert.match(file(P), /closed this month/);
  assert.match(file(P), /water the plants @every:week/, "a repeat not yet renewed stays");
  const arch = fs.readFileSync(P.loopsArchive, "utf8");
  assert.match(arch, /fixed the old login bug done/);
  assert.match(arch, /the old export idea dropped/);
  assert.match(cli("metrics", "--vault", v).stdout, /4 closed in all \(2 of them in open-loops-archive\.md\)/);
  r = cli("loop", "reopen", "login", "--vault", v);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /back in open-loops\.md/);
  assert.match(file(P), /- \[ \] \S+ \(web\) fixed the old login bug\n/);
  assert.doesNotMatch(fs.readFileSync(P.loopsArchive, "utf8"), /login/);
  assert.match(cli("loop", "archive", "--days", "5", "--vault", v).stdout, /1 loop closed more than 5 days ago/);
});
