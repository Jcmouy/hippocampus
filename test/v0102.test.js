// 0.10.2: a restored candidate is not called about to expire, and decay reads Windows-style paths in pages.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const cp = require("child_process");
const L = require("../src/lib");

const ROOT = path.join(__dirname, "..");
const env = (home) => ({ ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: path.join(home, ".claude"), CLAUDE_BIN: "/nonexistent/claude", CLAUDE_PLUGIN_ROOT: "", GIT_CONFIG_NOSYSTEM: "1" });
const hippo = (args, home) => cp.spawnSync(process.execPath, [path.join(ROOT, "bin", "hippo.js"), ...args], { encoding: "utf8", env: env(home) });
const day = (n) => L.dayOf(Date.now() - n * 864e5);
function vault() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "hippo-0102-"));
  const v = path.join(home, "vault");
  hippo(["init", v], home);
  return { home, v, P: L.paths(v) };
}

test("a candidate brought back with undo is not called about to expire at session start", () => {
  const { home, v, P } = vault();
  fs.mkdirSync(P.auto, { recursive: true });
  fs.writeFileSync(path.join(P.auto, `${day(40)}-aaaa1111.md`), "---\nstatus: candidate\n---\n### aaaa1111-C1 [lesson/process] Old lesson about caches\nClear the cache after upgrades.\n");
  require("../src/candidates").expire(P);
  hippo(["candidates", "undo", "aaaa1111-C1", "--vault", v], home);
  const cue = require("../src/cue").build(P, "/tmp/p");
  assert.match(cue, /Candidates awaiting the user's review: 1/);
  assert.doesNotMatch(cue, /leave the queue/);
});

test("decay reads a page's Windows-style paths as the same file, and skips absolute ones", () => {
  const D = require("../src/decay");
  assert.deepStrictEqual(D.namedFiles("see src\\lib\\cart.ts, C:\\Users\\x\\a.js, wiki\\index.md and src/b.js"), ["src/lib/cart.ts", "src/b.js"]);
});

/** A vault plus a git repo "shop-api" whose src/cart.js changed on 2026-03-01, known to the vault through an episode. */
function withRepo() {
  const { home, v, P } = vault();
  const repo = path.join(home, "shop-api");
  fs.mkdirSync(path.join(repo, "src"), { recursive: true });
  const git = (args, when) => cp.spawnSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { encoding: "utf8", env: { ...env(home), GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when } });
  git(["init", "-q"], "2026-01-10T10:00:00Z");
  fs.writeFileSync(path.join(repo, "src", "cart.js"), "1");
  git(["add", "."], "2026-01-10T10:00:00Z"); git(["commit", "-qm", "a"], "2026-01-10T10:00:00Z");
  fs.writeFileSync(path.join(repo, "src", "cart.js"), "2");
  git(["add", "-A"], "2026-03-01T10:00:00Z"); git(["commit", "-qm", "b"], "2026-03-01T10:00:00Z");
  fs.mkdirSync(P.episodes, { recursive: true });
  fs.writeFileSync(path.join(P.episodes, "2026-03-01-abc-x.md"), `---\ndate: 2026-03-01\nproject: ${repo}\nprojects: []\n---\n`);
  const page = (name, updated, body, type = "concept") => { const f = path.join(P.wiki, type === "lesson" ? "lessons" : "concepts", `${name}.md`); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, `---\ntitle: ${name}\ntype: ${type}\nstatus: draft\nupdated: ${updated}\ntldr: how cart totals work\n---\n${body}\n`); return f; };
  return { home, v, P, repo, page };
}

test("opening a wiki page whose code changed since its update adds a note, once per session", () => {
  const { home, v, P, page } = withRepo();
  const f = page("cart-rules", "2026-02-01", "In shop-api the totals live in src/cart.js.");
  const fresh = page("cart-fresh", "2026-04-01", "In shop-api the totals live in src/cart.js.");
  const run = (file, session = "s1") => cp.spawnSync(process.execPath, [path.join(ROOT, "hooks", "read-guard.js"), "--vault", v], { input: JSON.stringify({ session_id: session, tool_name: "Read", tool_input: { file_path: file }, cwd: home }), encoding: "utf8", env: env(home) }).stdout;
  const out = run(f);
  assert.match(out, /\[\[cart-rules\]\] was last updated 2026-02-01, but the code it names moved on since: src\/cart\.js \(changed in shop-api on 2026-03-01\)/);
  assert.doesNotMatch(run(f), /cart-rules/, "once per session");
  assert.strictEqual(run(fresh), "", "a page updated after the change gets nothing");
  fs.writeFileSync(P.config, JSON.stringify({ decay: { watchFiles: false } }));
  assert.strictEqual(run(f, "s2"), "", "decay.watchFiles false turns it off");
});

test("sleep reviews first the pages that name a file the session edited", () => {
  const { home, P, repo, page } = withRepo();
  page("cart-rules", "2026-02-01", "In shop-api the totals live in src/cart.js.");
  page("cart-lesson", "2026-02-01", "Check src/cart.js before release.", "lesson");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hippo-0102-tr-"));
  const file = path.join(dir, "s.jsonl");
  const use = (name, input) => JSON.stringify({ type: "assistant", cwd: repo, message: { role: "assistant", content: [{ type: "tool_use", name, input }] } });
  fs.writeFileSync(file, [
    JSON.stringify({ type: "user", message: { role: "user", content: "fix the rounding bug please" }, cwd: repo }),
    use("Edit", { file_path: "src/cart.js", old_string: "secret-old", new_string: "secret-new" }), use("Write", { file_path: path.join(repo, "README.md"), content: "x" }),
  ].join("\n"));
  const tr = L.readTranscript(file);
  assert.deepStrictEqual(tr.edited, [path.join(repo, "src", "cart.js"), path.join(repo, "README.md")]);
  assert.doesNotMatch(JSON.stringify(tr), /secret-/, "never the edit's content");
  const S = require("../src/sleep");
  const cfg = { ...L.config(P).sleep, reviewPages: 3, reviewChars: 400 };
  const pages = S.relatedPages(P, tr, cfg);
  assert.strictEqual(pages[0].name, "cart-rules");
  assert.deepStrictEqual(pages[0].edited, ["src/cart.js"]);
  assert.ok(!pages.some((p) => p.name === "cart-lesson"), "lessons have their own review");
  assert.match(S.PROMPT(tr, "body", pages, [], "auto", [], [], [], []), /this session edited files this page names: src\/cart\.js/);
  fs.writeFileSync(P.config, JSON.stringify({ decay: { watchFiles: false } }));
  assert.deepStrictEqual(S.editedPages(P, tr, cfg), []);
});
