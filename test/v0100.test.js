// 0.10.0: sleep learns from the user's reviews, every candidate says where it came from, unreviewed candidates expire,
// the golden-questions answer key stays out of search, and decay flags pages whose code files changed.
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
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "hippo-0100-"));
  const v = path.join(home, "vault");
  hippo(["init", v], home);
  return { home, v, P: L.paths(v) };
}
const day = (n) => L.dayOf(Date.now() - n * 864e5);
/** n decisions of one kind, `ok` of them accepted. */
function decisions(P, kind, n, ok, extra = {}) {
  for (let i = 0; i < n; i++) L.appendJsonl(P.decisions, { id: `old${kind.replace(/\W/g, "")}${extra.auto ? "auto" : ""}-C${i}`, decision: i < ok ? "accepted" : "rejected", ts: new Date().toISOString(), kind, ...extra });
}
const model = (over = {}) => ({ title: "Worked on the deploy", summary: "Deploy work.", topics: [], what_happened: ["did things"], decisions: [], open_loops: [], lessons: [], wiki_proposals: [], ...over });
const tr = (userTexts, outside = []) => ({ session: "feedc0de12345678", cwd: "/tmp/p", start: `${day(0)}T10:00:00Z`, outside,
  turns: userTexts.flatMap((t) => [{ role: "U", ts: "", text: t }, { role: "A", ts: "", text: "ok" }]) });
const cands = (P) => require("../src/candidates").all(P).filter((x) => !x.decision);

test("a kind the user mostly rejects is held back: at most one, and only one the user's own words back", () => {
  const { P } = vault();
  const C = require("../src/candidates");
  decisions(P, "open-loop", 25, 5);
  decisions(P, "lesson/process", 25, 20);
  decisions(P, "open-loop", 30, 30, { auto: true }); // auto-accepted ones are not the user's record
  assert.deepStrictEqual(C.heldBack(P).map((h) => h.kind), ["open-loop"]);
  assert.match(require("../src/sleep").PROMPT(tr(["x"]), "body", [], [], "auto", [], [], [], C.heldBack(P)), /open_loops \(kept 20% of 25\)/);
  const S = require("../src/sleep");
  const res = S.writeOutputs(P, tr(["remind me to renew the staging certificate before friday please"]), model({
    open_loops: ["Renew the staging certificate before Friday", "Clean up the old docker images someday", "Write the quarterly report summary"],
    lessons: [{ title: "Pin the node version", text: "Pin the node version in CI so builds stay the same.", evidence: "CI broke", kind: "process" }],
  }));
  const pend = cands(P);
  assert.strictEqual(res.heldBack, 2);
  assert.deepStrictEqual(pend.filter((x) => x.kind === "open-loop").map((x) => x.title), ["Renew the staging certificate before Friday"]);
  assert.strictEqual(pend.filter((x) => x.kind.startsWith("lesson")).length, 1, "a kind the user keeps is untouched");
  assert.strictEqual(C.stats(P).byKind["open-loop"].rate, 0.2);
  fs.writeFileSync(P.config, JSON.stringify({ review: { learnFromReviews: false } }));
  assert.deepStrictEqual(C.heldBack(P), []);
});

test("every proposal says where it came from, and auto-accept never takes an outside one", () => {
  const { home, v, P } = vault();
  const S = require("../src/sleep");
  const out = model({ lessons: [
    { title: "Use the retry flag on flaky uploads", text: "The uploader needs its retry flag on flaky networks.", evidence: "read in the docs", kind: "environment" },
    { title: "Commit small", text: "Keep commits small and focused on one change each time.", evidence: "keep commits small and focused on one change", kind: "preference" },
  ] });
  S.writeOutputs(P, tr(["please keep commits small and focused on one change each time"], ["WebFetch"]), out);
  const [a, b] = cands(P);
  assert.match(a.body, /^origin: outside \(the session read WebFetch; check it against the source/m);
  assert.match(b.body, /^origin: user /m);
  const A = require("../src/autoaccept");
  assert.strictEqual(A.ineligible(a), "outside");
  assert.strictEqual(A.ineligible(b), "");
  assert.match(hippo(["candidates", "list", "--vault", v], home).stdout, /Use the retry flag on flaky uploads \(outside origin: verify\)/);
  // Auto-accept takes the user-backed lesson; its page keeps the origin out of the lesson text.
  fs.writeFileSync(P.config, JSON.stringify({ review: { autoAccept: true, autoMinReviews: 1, autoMinKindReviews: 3 } }));
  decisions(P, "lesson/process", 5, 5);
  decisions(P, "lesson/preference", 3, 3); // trust is earned per kind (0.10.42)
  const done = A.run(P);
  assert.deepStrictEqual(done.map((x) => x.id), [b.id]);
  const pageText = fs.readFileSync(path.join(P.wiki, "lessons", `${done[0].page}.md`), "utf8").split("\n---\n")[1];
  assert.match(pageText, /^Keep commits small and focused on one change each time\.$/m);
  assert.match(pageText, /\(origin: user\)/);
  const { P: P2 } = vault();
  S.writeOutputs(P2, tr(["hello there"]), model({ lessons: [out.lessons[0]] }));
  assert.match(cands(P2)[0].body, /^origin: session \(worked out in the session\)/m);
});

test("the transcript reader names outside tools only (web, other MCP servers, network commands), never their content", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hippo-0100-tr-"));
  const f = path.join(dir, "s.jsonl");
  const use = (name, input) => JSON.stringify({ type: "assistant", message: { role: "assistant", content: [{ type: "tool_use", name, input }] } });
  fs.writeFileSync(f, [
    JSON.stringify({ type: "user", message: { role: "user", content: "hi" }, cwd: "/tmp/p" }),
    use("WebFetch", { url: "https://example.com/secret-page" }), use("mcp__hippocampus__memory_find", { query: "x" }),
    use("mcp__github__get_issue", {}), use("Bash", { command: "ls -la" }), use("Bash", { command: "cd x && curl -s https://example.com" }),
    use("WebFetch", { url: "https://example.com/other" }),
  ].join("\n"));
  const t = L.readTranscript(f);
  assert.deepStrictEqual(t.outside, ["WebFetch", "mcp:github", "Bash (network)"]);
  assert.doesNotMatch(JSON.stringify(t), /example\.com/);
});

test("candidates unreviewed for review.expireDays expire, count as neither accepted nor rejected, and can come back", () => {
  const { home, v, P } = vault();
  const C = require("../src/candidates");
  fs.mkdirSync(P.auto, { recursive: true });
  fs.writeFileSync(path.join(P.auto, `${day(40)}-aaaa1111.md`), "---\nstatus: candidate\n---\n### aaaa1111-C1 [lesson/process] Old lesson about caches\nClear the cache after upgrades.\n");
  fs.writeFileSync(path.join(P.auto, `${day(2)}-bbbb2222.md`), "---\nstatus: candidate\n---\n### bbbb2222-C1 [lesson/process] New lesson about logs\nRead the logs first.\n");
  assert.match(hippo(["candidates", "expire", "--dry-run", "--vault", v], home).stdout, /1 candidate\(s\) would expire/);
  assert.strictEqual(cands(P).length, 2, "a dry run changes nothing");
  hippo(["sleep", "--catchup", "--vault", v], home); // sleep expires them on its run
  assert.deepStrictEqual(cands(P).map((x) => x.id), ["bbbb2222-C1"]);
  const st = C.stats(P);
  assert.strictEqual(st.expired, 1);
  assert.strictEqual(st.accepted + st.rejected, 0);
  const list = hippo(["candidates", "list", "--vault", v], home).stdout;
  assert.match(list, /1 more expired unreviewed/);
  assert.match(hippo(["candidates", "list", "--expired", "--vault", v], home).stdout, /aaaa1111-C1/);
  // Not refused: sleep may propose it again.
  const S = require("../src/sleep");
  S.writeOutputs(P, tr(["hi"]), model({ lessons: [{ title: "Old lesson about caches", text: "Clear the cache after upgrades.", evidence: "x", kind: "process" }] }));
  assert.ok(cands(P).some((x) => x.id.startsWith("feedc0de")));
  const u = hippo(["candidates", "undo", "aaaa1111-C1", "--vault", v], home);
  assert.match(u.stdout, /back in the review queue/);
  assert.ok(cands(P).some((x) => x.id === "aaaa1111-C1"));
  hippo(["candidates", "expire", "--vault", v], home);
  const r = hippo(["candidates", "reject", "aaaa1111-C1", "--vault", v], home); // an expired one can be decided directly
  assert.strictEqual(r.status, 0, r.stderr);
  fs.writeFileSync(P.config, JSON.stringify({ review: { expireDays: 0 } }));
  assert.match(hippo(["candidates", "expire", "--vault", v], home).stdout, /expiry is off/);
});

test("search leaves out the golden-questions answer key unless asked for it by name", () => {
  const { P } = vault();
  const syn = path.join(P.wiki, "syntheses");
  fs.mkdirSync(syn, { recursive: true });
  fs.writeFileSync(path.join(syn, "golden-questions.md"), "---\ntitle: Golden questions\ntype: synthesis\nstatus: verified\ntldr: Questions and answers.\n---\n- Q: how do we rotate the backup encryption key | page: backup-key-rotation | expect: rotate\n");
  fs.writeFileSync(path.join(P.wiki, "concepts", "backup-key-rotation.md"), "---\ntitle: Backup key rotation\ntype: concept\nstatus: draft\ntldr: How the backup key is changed.\n---\nWe change it yearly.\n");
  const F = require("../src/find");
  const names = (q) => F.search(P, [q]).map((r) => r.name);
  assert.ok(!names("how do we rotate the backup encryption key").includes("golden-questions"));
  assert.strictEqual(names("how do we rotate the backup encryption key")[0], "backup-key-rotation");
  assert.strictEqual(names("golden questions")[0], "golden-questions");
});

test("decay flags a page whose code file changed after it, or is gone from its repo, and skips example paths", () => {
  const { home, v, P } = vault();
  const repo = path.join(home, "shop-api");
  fs.mkdirSync(path.join(repo, "src"), { recursive: true });
  const git = (args, when = "2026-01-10T10:00:00Z") => cp.spawnSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { encoding: "utf8", env: { ...env(home), GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when } });
  git(["init", "-q"]);
  fs.writeFileSync(path.join(repo, "src", "cart.js"), "1");
  fs.writeFileSync(path.join(repo, "src", "old.js"), "1");
  git(["add", "."]); git(["commit", "-qm", "a"]);
  fs.writeFileSync(path.join(repo, "src", "cart.js"), "2");
  fs.rmSync(path.join(repo, "src", "old.js"));
  git(["add", "-A"]); git(["commit", "-qm", "b"], "2026-03-01T10:00:00Z");
  fs.mkdirSync(P.episodes, { recursive: true });
  fs.writeFileSync(path.join(P.episodes, "2026-03-01-abc-x.md"), `---\ndate: 2026-03-01\nproject: ${repo}\nprojects: []\n---\n`);
  const page = (name, updated, body) => fs.writeFileSync(path.join(P.wiki, "concepts", `${name}.md`), `---\ntitle: ${name}\ntype: concept\nstatus: draft\nupdated: ${updated}\ntldr: x\n---\n${body}\n`);
  page("cart-rules", "2026-02-01", "In shop-api the totals live in src/cart.js and the discount in src/old.js. See https://example.com/src/x.js and wiki/index.md.");
  page("cart-fresh", "2026-04-01", "In shop-api the totals live in src/cart.js.");
  page("example-path", "2026-02-01", "A path such as src/never/there.ts is only an example.");
  const D = require("../src/decay");
  const got = D.changedFiles(P).map((c) => `${c.name} ${c.file} ${c.gone ? "gone" : "changed"} ${c.repo}`).sort();
  assert.deepStrictEqual(got, ["cart-rules src/cart.js changed shop-api", "cart-rules src/old.js gone shop-api"]);
  const out = hippo(["decay", "--vault", v], home).stdout;
  assert.match(out, /names src\/cart\.js, which changed in shop-api on 2026-03-01, after this page's last update \(2026-02-01\): re-verify/);
  assert.match(out, /names src\/old\.js, which is no longer in shop-api/);
  fs.writeFileSync(P.config, JSON.stringify({ decay: { watchFiles: false } }));
  assert.deepStrictEqual(D.changedFiles(P), []);
});
