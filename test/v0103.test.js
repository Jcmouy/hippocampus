// 0.10.3: the stale-page note also comes with memory_read_page, and sleep only links a page to files edited in the
// project it names.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const cp = require("child_process");
const L = require("../src/lib");

const ROOT = path.join(__dirname, "..");
const env = (home) => ({ ...process.env, HOME: home, USERPROFILE: home, CLAUDE_BIN: "/nonexistent/claude", CLAUDE_PLUGIN_ROOT: "", GIT_CONFIG_NOSYSTEM: "1" });
function withRepo() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "hippo-0103-"));
  const v = path.join(home, "vault");
  cp.spawnSync(process.execPath, [path.join(ROOT, "bin", "hippo.js"), "init", v], { encoding: "utf8", env: env(home) });
  const P = L.paths(v);
  const repo = path.join(home, "shop-api");
  fs.mkdirSync(path.join(repo, "src"), { recursive: true });
  const git = (args, when) => cp.spawnSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { encoding: "utf8", env: { ...env(home), GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when } });
  git(["init", "-q"], "2026-01-10T10:00:00Z");
  fs.writeFileSync(path.join(repo, "src", "index.js"), "1");
  git(["add", "."], "2026-01-10T10:00:00Z"); git(["commit", "-qm", "a"], "2026-01-10T10:00:00Z");
  fs.writeFileSync(path.join(repo, "src", "index.js"), "2");
  git(["add", "-A"], "2026-03-01T10:00:00Z"); git(["commit", "-qm", "b"], "2026-03-01T10:00:00Z");
  fs.mkdirSync(P.episodes, { recursive: true });
  fs.writeFileSync(path.join(P.episodes, "2026-03-01-abc-x.md"), `---\ndate: 2026-03-01\nproject: ${repo}\nprojects: []\n---\n`);
  const page = (name, updated, body) => fs.writeFileSync(path.join(P.wiki, "concepts", `${name}.md`), `---\ntitle: ${name}\ntype: concept\nstatus: draft\nupdated: ${updated}\ntldr: entry point\n---\n${body}\n`);
  return { home, P, repo, page };
}

test("memory_read_page carries the same note when the code a page names moved on", () => {
  const { P, page } = withRepo();
  page("shop-entry", "2026-02-01", "In shop-api the entry point is src/index.js.");
  page("shop-entry-new", "2026-04-01", "In shop-api the entry point is src/index.js.");
  const M = require("../src/mcp");
  assert.match(M.call(P, "memory_read_page", { name: "shop-entry" }), /^Note: \[\[shop-entry\]\] was last updated 2026-02-01, but the code it names moved on since: src\/index\.js/);
  assert.match(M.call(P, "memory_read_page", { name: "shop-entry-new" }), /^---/);
  assert.strictEqual(require("../src/metrics").collect(P).retrieval.stalePageNotes, 1, "metrics counts the notes shown");
});

test("sleep links a page to an edited file only inside the project the page names", () => {
  const { home, P, repo, page } = withRepo();
  page("shop-entry", "2026-02-01", "In shop-api the entry point is src/index.js.");
  page("generic-entry", "2026-02-01", "Most apps start at src/index.js.");
  const other = path.join(home, "blog"); fs.mkdirSync(other);
  const S = require("../src/sleep");
  const cfg = { ...L.config(P).sleep, reviewPages: 3, reviewChars: 300 };
  const names = (edited) => S.editedPages(P, { session: "x", cwd: other, turns: [], outside: [], edited }, cfg).map((p) => p.name).sort();
  assert.deepStrictEqual(names([path.join(other, "src", "index.js")]), ["generic-entry"], "another project's src/index.js");
  assert.deepStrictEqual(names([path.join(repo, "src", "index.js")]), ["generic-entry", "shop-entry"]);
});
