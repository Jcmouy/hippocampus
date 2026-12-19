// 0.10.1: fixes from the review of 0.10.0 (origin of short user messages, expiry after undo, sessions with expired
// candidates, files a page already knew were gone, and the session-start warning before candidates expire).
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const cp = require("child_process");
const L = require("../src/lib");

const ROOT = path.join(__dirname, "..");
const node = process.execPath;
const env = (home) => ({ ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: path.join(home, ".claude"), CLAUDE_BIN: "/nonexistent/claude", CLAUDE_PLUGIN_ROOT: "", GIT_CONFIG_NOSYSTEM: "1" });
const hippo = (args, home) => cp.spawnSync(node, [path.join(ROOT, "bin", "hippo.js"), ...args], { encoding: "utf8", env: env(home) });
function vault() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "hippo-0101-"));
  const v = path.join(home, "vault");
  hippo(["init", v], home);
  return { home, v, P: L.paths(v) };
}
const day = (n) => L.dayOf(Date.now() - n * 864e5);
const tr = (userTexts, outside = []) => ({ session: "feedc0de12345678", cwd: "/tmp/p", start: `${day(0)}T10:00:00Z`, outside,
  turns: userTexts.flatMap((t) => [{ role: "U", ts: "", text: t }, { role: "A", ts: "", text: "ok" }]) });

test("a short user message does not make a long proposal the user's own", () => {
  const S = require("../src/sleep");
  const long = "Run the staging migration before the deploy, check the replica lag first and roll back on any lock timeout";
  assert.strictEqual(S.originOf(tr(["ok run the staging migration"], ["WebFetch"]), [long]), "outside");
  assert.strictEqual(S.originOf(tr(["run the staging migration before the deploy and check the replica lag first, roll back on a lock timeout"]), [long]), "user");
});

test("a candidate brought back with undo is not expired again by the next sleep", () => {
  const { home, v, P } = vault();
  const C = require("../src/candidates");
  fs.mkdirSync(P.auto, { recursive: true });
  fs.writeFileSync(path.join(P.auto, `${day(40)}-aaaa1111.md`), "---\nstatus: candidate\n---\n### aaaa1111-C1 [lesson/process] Old lesson about caches\nClear the cache after upgrades.\n");
  assert.strictEqual(C.expire(P).length, 1);
  hippo(["candidates", "undo", "aaaa1111-C1", "--vault", v], home);
  assert.strictEqual(C.expire(P).length, 0, "the wait starts again on the day of the undo");
  assert.ok(C.all(P).some((x) => x.id === "aaaa1111-C1" && !x.decision));
});

test("the session-start cue says when candidates are about to expire", () => {
  const { P } = vault();
  fs.mkdirSync(P.auto, { recursive: true });
  fs.writeFileSync(path.join(P.auto, `${day(28)}-aaaa1111.md`), "---\nstatus: candidate\n---\n### aaaa1111-C1 [lesson/process] Old lesson about caches\nClear the cache after upgrades.\n");
  fs.writeFileSync(path.join(P.auto, `${day(1)}-bbbb2222.md`), "---\nstatus: candidate\n---\n### bbbb2222-C1 [lesson/process] New lesson about logs\nRead the logs first.\n");
  assert.match(require("../src/cue").build(P, "/tmp/p"), /1 of them leave the queue unreviewed within 3 days/);
  fs.writeFileSync(P.config, JSON.stringify({ review: { expireDays: 0 } }));
  assert.doesNotMatch(require("../src/cue").build(P, "/tmp/p"), /leave the queue/);
});

test("decay does not flag a file the page already knew was gone", () => {
  const { home, P } = vault();
  const repo = path.join(home, "shop-api");
  fs.mkdirSync(path.join(repo, "src"), { recursive: true });
  const git = (args, when) => cp.spawnSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { encoding: "utf8", env: { ...env(home), GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when } });
  git(["init", "-q"], "2026-01-10T10:00:00Z");
  fs.writeFileSync(path.join(repo, "src", "old.js"), "1");
  git(["add", "."], "2026-01-10T10:00:00Z"); git(["commit", "-qm", "a"], "2026-01-10T10:00:00Z");
  fs.rmSync(path.join(repo, "src", "old.js"));
  git(["add", "-A"], "2026-03-01T10:00:00Z"); git(["commit", "-qm", "b"], "2026-03-01T10:00:00Z");
  fs.mkdirSync(P.episodes, { recursive: true });
  fs.writeFileSync(path.join(P.episodes, "2026-03-01-abc-x.md"), `---\ndate: 2026-03-01\nproject: ${repo}\nprojects: []\n---\n`);
  const page = (name, updated) => fs.writeFileSync(path.join(P.wiki, "concepts", `${name}.md`), `---\ntitle: ${name}\ntype: concept\nstatus: draft\nupdated: ${updated}\ntldr: x\n---\nIn shop-api we removed src/old.js.\n`);
  page("before-removal", "2026-02-01");
  page("after-removal", "2026-04-01");
  assert.deepStrictEqual(require("../src/decay").changedFiles(P).map((c) => c.name), ["before-removal"]);
});

test("a session whose candidates only expired is consolidated again when it grows", () => {
  const src = fs.readFileSync(path.join(ROOT, "src", "sleep.js"), "utf8");
  assert.match(src, /d\.decision !== "expired" && d\.decision !== "restored"/);
});
