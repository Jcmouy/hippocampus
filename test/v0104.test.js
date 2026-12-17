// 0.10.4: the vault's own folder name (such as "brain") does not count as naming a project, and archived pages get no
// stale-page note.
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
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "hippo-0104-"));
  const v = path.join(home, "brain");
  cp.spawnSync(process.execPath, [path.join(ROOT, "bin", "hippo.js"), "init", v], { encoding: "utf8", env: env(home) });
  const P = L.paths(v);
  const git = (dir, args, when) => cp.spawnSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], { encoding: "utf8", env: { ...env(home), GIT_AUTHOR_DATE: when, GIT_COMMITTER_DATE: when } });
  git(v, ["init", "-q"], "2026-01-01T10:00:00Z"); // the vault is a git repo too, as most are
  const repo = path.join(home, "shop-api");
  fs.mkdirSync(path.join(repo, "src"), { recursive: true });
  git(repo, ["init", "-q"], "2026-01-10T10:00:00Z");
  fs.writeFileSync(path.join(repo, "src", "cart.js"), "1");
  git(repo, ["add", "."], "2026-01-10T10:00:00Z"); git(repo, ["commit", "-qm", "a"], "2026-01-10T10:00:00Z");
  fs.writeFileSync(path.join(repo, "src", "cart.js"), "2");
  git(repo, ["add", "-A"], "2026-03-01T10:00:00Z"); git(repo, ["commit", "-qm", "b"], "2026-03-01T10:00:00Z");
  fs.mkdirSync(P.episodes, { recursive: true });
  fs.writeFileSync(path.join(P.episodes, "2026-03-01-abc-x.md"), `---\ndate: 2026-03-01\nproject: ${repo}\nprojects: []\n---\n`);
  const page = (dir, name, body) => { const f = path.join(P.wiki, dir, `${name}.md`); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, `---\ntitle: ${name}\ntype: concept\nstatus: draft\nupdated: 2026-02-01\ntldr: cart totals\n---\n${body}\n`); return f; };
  return { home, v, P, repo, page };
}

test("a page that mentions the vault's own name still gets its code checked in the other repos", () => {
  const { P, repo, page } = setup();
  page("concepts", "cart-notes", "Kept in my brain: the totals live in src/cart.js.");
  assert.deepStrictEqual(require("../src/decay").changedFiles(P).map((c) => `${c.name} ${c.repo}`), ["cart-notes shop-api"]);
  const S = require("../src/sleep");
  const cfg = { ...L.config(P).sleep, reviewPages: 3, reviewChars: 300 };
  const got = S.editedPages(P, { session: "x", cwd: repo, turns: [], outside: [], edited: [path.join(repo, "src", "cart.js")] }, cfg);
  assert.deepStrictEqual(got.map((p) => p.name), ["cart-notes"]);
});

test("an archived page gets no stale-page note when opened", () => {
  const { home, v, page } = setup();
  const f = page("archive", "old-cart", "In shop-api the totals live in src/cart.js.");
  const out = cp.spawnSync(process.execPath, [path.join(ROOT, "hooks", "read-guard.js"), "--vault", v], { input: JSON.stringify({ session_id: "s1", tool_name: "Read", tool_input: { file_path: f }, cwd: home }), encoding: "utf8", env: env(home) }).stdout;
  assert.strictEqual(out, "");
});
