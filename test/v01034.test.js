"use strict";
// 0.10.34: commands start the next step. Accepting a page checks it; split checks its pages; closing a loop shows the
// next one; init adds the hooks (unless the plugin brings them) and checks the set-up; install checks it too; importing
// a lesson pack sorts it for review.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const L = require("../src/lib");
const { freshVault, tmp } = require("./helpers");

const BIN = path.join(__dirname, "..", "bin", "hippo.js");
const env = (home) => ({ ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: path.join(home, ".claude"), CLAUDE_BIN: "/nonexistent/claude", CLAUDE_PLUGIN_ROOT: "", GIT_CONFIG_NOSYSTEM: "1" });
const cli = (home, ...args) => cp.spawnSync(process.execPath, [BIN, ...args], { encoding: "utf8", env: env(home), cwd: home });

const page = (v, dir, name, title, body) => {
  fs.mkdirSync(path.join(v, "wiki", dir), { recursive: true });
  fs.writeFileSync(path.join(v, "wiki", dir, `${name}.md`), `---\ntitle: ${title}\ntype: entity\nstatus: draft\nconfidence: medium\ncreated: 2026-12-01\nupdated: 2026-12-01\nsources: [[[how-this-vault-works]]]\ntags: [x]\ntldr: ${title} in one line.\n---\n${body}\n`);
  fs.appendFileSync(path.join(v, "wiki", "index.md"), `\n- [[${name}]] - ${title} (draft)\n`);
};
const candidate = (v, id, kind, title) => {
  fs.mkdirSync(path.join(v, "inbox", "auto"), { recursive: true });
  fs.appendFileSync(path.join(v, "inbox", "auto", `${L.today()}-test.md`), `### ${id} [${kind}] ${title}\nbody line\n\n`);
};

test("accepting a candidate as a page checks that page: lint and contradictions, named with the page", () => {
  const home = tmp(), v = path.join(home, "vault");
  require("../src/init").init(v);
  page(v, "entities", "db-server", "Db Server", "The db server listens on port 5432. See [[db-notes]].");
  page(v, "entities", "db-notes", "Db Notes", "[[db-server]] port 5433 since the move.");
  candidate(v, "t-C1", "wiki-page", "Db notes");
  const r = cli(home, "candidates", "accept", "t-C1", "--page", "db-notes", "--vault", v);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /t-C1: accepted -> db-notes\./);
  assert.match(r.stdout, /Checked \[\[db-notes\]\]: \d+ thing\(s\) to fix before committing:[\s\S]*CONFLICT db-server \/ port: /);
  assert.doesNotMatch(r.stdout, /Recording a decision edits no page/, "the page is already drafted");
});

test("accepting with a page not drafted yet says so; a clean page reads as clean", () => {
  const home = tmp(), v = path.join(home, "vault");
  require("../src/init").init(v);
  candidate(v, "t-C1", "wiki-page", "Later page");
  candidate(v, "t-C2", "wiki-page", "Clean page");
  page(v, "concepts", "clean-page", "Clean Page", "Links to [[how-this-vault-works]].");
  fs.appendFileSync(path.join(v, "wiki", "concepts", "how-this-vault-works.md"), "\nSee also [[clean-page]].\n");
  const a = cli(home, "candidates", "accept", "t-C1", "--page", "later-page", "--vault", v);
  assert.match(a.stdout, /Not in the wiki yet, so not checked: \[\[later-page\]\]/);
  const b = cli(home, "candidates", "accept", "t-C2", "--page", "clean-page", "--vault", v);
  assert.match(b.stdout, /Checked \[\[clean-page\]\]: lint and contradictions found nothing to fix\./, b.stdout);
});

test("split --apply checks the hub and its parts itself", () => {
  const home = tmp(), v = path.join(home, "vault");
  require("../src/init").init(v);
  fs.mkdirSync(path.join(v, "raw"), { recursive: true });
  fs.writeFileSync(path.join(v, "raw", "shop.md"), "source");
  const body = `The shop sells things.\n\n## Plan\nSell more.\n\n## Release of 2026-12-08\n${"Shipped the cart. ".repeat(600)}\n\n## Payments\n${"Details. ".repeat(700)}\n`;
  fs.mkdirSync(path.join(v, "wiki", "entities"), { recursive: true });
  fs.writeFileSync(path.join(v, "wiki", "entities", "shop.md"), `---\ntitle: Shop\ntype: entity\nstatus: verified\nconfidence: high\ncreated: 2026-12-01\nupdated: 2026-12-01\nsources: [raw/shop.md]\ntags: [shop]\ntldr: The shop project.\n---\n${body}`);
  fs.appendFileSync(path.join(v, "wiki", "index.md"), "\n- [[shop]] - The shop project (verified)\n");
  const r = cli(home, "split", "shop", "--own", "payments", "--vault", v, "--apply");
  assert.strictEqual(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /Run hippo lint/);
  assert.match(r.stdout, /Checked \[\[shop\]\], \[\[shop-history\]\], \[\[shop-payments\]\]: /);
});

test("closing a loop shows the next one without counting it as asked for", () => {
  const home = tmp(), v = path.join(home, "vault");
  require("../src/init").init(v);
  fs.writeFileSync(path.join(v, "open-loops.md"), `# Open loops\n\n- [ ] 2026-12-01 (shop) Ship the cart page\n- [ ] 2026-12-02 (shop) Write the payments test\n`);
  const P = L.paths(v);
  const r = cli(home, "loop", "close", "cart", "page", "--vault", v);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /Closed: .*Ship the cart page/);
  assert.match(r.stdout, /\nNext: .*Write the payments test/);
  assert.ok(!L.readJsonl(P.access).some((a) => a.tool === "loop-next"), "an automatic next is not a pick");
  const last = cli(home, "loop", "close", "payments", "test", "--vault", v);
  assert.doesNotMatch(last.stdout, /Next:/, "nothing left: no next line");
});

test("init adds the hooks and checks the set-up; not when the plugin brings them, already there, or --no-install", () => {
  const home = tmp(), v = path.join(home, "vault");
  const r = cli(home, "init", v);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /Adding the hooks and skills \(hippo install\):[\s\S]*Hooks added to/);
  assert.match(r.stdout, /Checking the set-up \(hippo doctor\):[\s\S]*ok {3}vault at /);
  const settings = path.join(home, ".claude", "settings.json");
  assert.match(fs.readFileSync(settings, "utf8"), /session-start\.js/);
  const again = cli(home, "init", v);
  assert.match(again.stdout, /Hooks: not added \(hippo install already added the hooks\)\./);
  assert.strictEqual(fs.readdirSync(path.join(home, ".claude")).filter((f) => f.startsWith("settings.json.bak")).length, 0, "no second install, so no backup");

  const h2 = tmp(), v2 = path.join(h2, "vault");
  fs.mkdirSync(path.join(h2, ".claude"), { recursive: true });
  fs.writeFileSync(path.join(h2, ".claude", "settings.json"), JSON.stringify({ enabledPlugins: { "hippocampus@hippocampus": true } }));
  const p = cli(h2, "init", v2);
  assert.match(p.stdout, /Hooks: not added \(the Claude Code plugin already brings the hooks\)\./);
  assert.doesNotMatch(fs.readFileSync(path.join(h2, ".claude", "settings.json"), "utf8"), /session-start/);
  assert.match(p.stdout, /installed as a Claude Code plugin/);

  const h3 = tmp(), v3 = path.join(h3, "vault");
  const n = cli(h3, "init", v3, "--no-install");
  assert.match(n.stdout, /Hooks: not added \(--no-install\)\./);
  assert.ok(!fs.existsSync(path.join(h3, ".claude", "settings.json")));
});

test("install checks the set-up when it is done", () => {
  const home = tmp(), v = path.join(home, "vault");
  require("../src/init").init(v);
  const r = cli(home, "install", "--vault", v);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /Checking the set-up \(hippo doctor\):[\s\S]*ok {3}hook session-start\.js registered/);
  assert.doesNotMatch(r.stdout, /Check with: hippo doctor/);
});

test("a lesson pack import sorts what it added: already covered and near-duplicates", () => {
  const home = tmp(), v = path.join(home, "vault");
  require("../src/init").init(v);
  const pack = { format: "hippocampus-lessons", exported: "2026-12-01", lessons: [
    { title: "Pin the Node version in CI builds", tldr: "Unpinned Node broke the CI build when a new major version came out.", body: "x" },
    { title: "Pin the Node version in CI", tldr: "Unpinned Node broke the CI build when a new major version came out.", body: "y" },
    { title: "Rotate deploy tokens monthly", tldr: "Old deploy tokens leak through logs and forks.", body: "z" },
  ] };
  const file = path.join(home, "pack.json");
  fs.writeFileSync(file, JSON.stringify(pack));
  const r = cli(home, "pack", "import", file, "--vault", v);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /3 lesson\(s\) added to the review queue/);
  assert.match(r.stdout, /Sorted for review: 0 already covered \(likely rejects\), 1 group\(s\) saying nearly the same thing\.\n- keep pack[0-9a-f]+-L2, likely duplicates: pack[0-9a-f]+-L1/);
});
