// 0.10.5: a file removed in the same commit that updated the page is not reported as gone, lessons get no stale-page
// check, a page opened through the MCP server counts as a read, and hippo metrics counts searches, not pages found.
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
function setup() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "hippo-0105-"));
  const v = path.join(home, "brain");
  cp.spawnSync(process.execPath, [path.join(ROOT, "bin", "hippo.js"), "init", v], { encoding: "utf8", env: env(home) });
  const P = L.paths(v);
  const git = (args, when) => cp.spawnSync("git", ["-C", v, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { encoding: "utf8", env: { ...env(home), GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when } });
  const page = (dir, name, type, body, updated) => { const f = path.join(P.wiki, dir, `${name}.md`); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, `---\ntitle: ${name}\ntype: ${type}\nstatus: draft\nupdated: ${updated}\ntldr: tools\n---\n${body}\n`); return f; };
  // The vault's own tools/ folder, committed in January.
  git(["init", "-q"], "2026-01-01T10:00:00Z");
  fs.mkdirSync(path.join(v, "tools"), { recursive: true });
  fs.writeFileSync(path.join(v, "tools", "lint.js"), "1");
  fs.writeFileSync(path.join(v, "tools", "find.js"), "1");
  git(["add", "-A"], "2026-01-05T10:00:00Z"); git(["commit", "--no-verify", "-qm", "tools"], "2026-01-05T10:00:00Z");
  return { home, v, P, git, page };
}

test("a file removed in the commit that also updated the page is not reported as gone; removed later that day, it is", () => {
  const { P, v, git, page } = setup();
  // Morning: tools/lint.js is removed and the page that names it is updated in the same commit.
  page("decisions", "setup", "decision", "First installed with tools/lint.js; the plugin replaced it.", "2026-03-01");
  fs.rmSync(path.join(v, "tools", "lint.js"));
  git(["add", "-A"], "2026-03-01T09:00:00Z"); git(["commit", "--no-verify", "-qm", "replace tools"], "2026-03-01T09:00:00Z");
  // Afternoon: tools/find.js is removed, after the page that names it was last committed in the morning.
  page("concepts", "search", "concept", "Search runs tools/find.js.", "2026-03-01");
  git(["add", "-A"], "2026-03-01T09:30:00Z"); git(["commit", "--no-verify", "-qm", "page"], "2026-03-01T09:30:00Z");
  fs.rmSync(path.join(v, "tools", "find.js"));
  git(["add", "-A"], "2026-03-01T15:00:00Z"); git(["commit", "--no-verify", "-qm", "drop find"], "2026-03-01T15:00:00Z");
  assert.deepStrictEqual(require("../src/decay").changedFiles(P).map((c) => `${c.name} ${c.file} ${c.gone}`), ["search tools/find.js true"]);
});

test("a lesson that names the file where its mistake was seen gets no stale-page check", () => {
  const { P, v, git, page } = setup();
  page("lessons", "lesson-regex", "lesson", "Observed in tools/lint.js: a global regex keeps its state between test calls.", "2026-02-01");
  page("concepts", "lint-tool", "concept", "The lint lives in tools/lint.js.", "2026-02-01");
  git(["add", "-A"], "2026-02-01T10:00:00Z"); git(["commit", "--no-verify", "-qm", "pages"], "2026-02-01T10:00:00Z");
  fs.rmSync(path.join(v, "tools", "lint.js"));
  git(["add", "-A"], "2026-04-01T10:00:00Z"); git(["commit", "--no-verify", "-qm", "drop lint"], "2026-04-01T10:00:00Z");
  const D = require("../src/decay");
  assert.deepStrictEqual(D.changedFiles(P).map((c) => c.name), ["lint-tool"]);
  assert.strictEqual(D.staleLine(P, path.join(P.wiki, "lessons", "lesson-regex.md")), "");
});

test("a page opened through the MCP server counts as a read; metrics counts each search once, empty ones too", () => {
  const { P, page } = setup();
  page("procedures", "release", "procedure", "1. Bump the version.\n2. Push.", "2026-02-01");
  const M = require("../src/mcp");
  M.call(P, "memory_read_page", { name: "release" });
  M.call(P, "memory_find", { query: "the" }); // matches nothing useful or a few pages: one search either way
  M.call(P, "memory_find", { query: "zzqqxx" }); // matches nothing
  M.call(P, "memory_find", { query: "" }); // no terms: no search
  const acc = L.readJsonl(P.access);
  assert.ok(acc.some((a) => a.tool === "read" && a.page === "release" && a.via === "mcp"));
  assert.ok(!acc.some((a) => a.tool === "find" && a.page === "release" && a.q === undefined), "a page read is not logged as a search");
  const Me = require("../src/metrics");
  const m = Me.collect(P);
  assert.strictEqual(m.retrieval.findCalls, 2);
  assert.strictEqual(m.retrieval.pageReads, 1);
  assert.deepStrictEqual(Me.procedureUse(P, L.wikiPages(P)).used, [{ name: "release", reads: 1 }]);
});

test("hippo find logs one search with its top pages, and one line for a search that finds nothing", () => {
  const { home, v, P } = setup();
  const hippo = (...a) => cp.spawnSync(process.execPath, [path.join(ROOT, "bin", "hippo.js"), ...a, "--vault", v], { encoding: "utf8", env: env(home) });
  hippo("find", "vault");
  hippo("find", "zzqqxx");
  const finds = L.readJsonl(P.access).filter((a) => a.tool === "find");
  assert.ok(finds.length >= 2);
  assert.strictEqual(finds.filter((a) => !(a.rank > 0)).length, 2);
  assert.ok(finds.some((a) => a.hits === 0 && !a.page));
});
