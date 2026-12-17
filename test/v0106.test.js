// 0.10.6: a session started in the home folder takes its project from the repo whose files it edited, a project tag
// covers the repos whose names start with it (qu-hay for qu-hay-web), and sleep looks for related dead ends in the
// repos the session worked in.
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
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "hippo-0106-")));
  const v = path.join(home, "brain");
  cp.spawnSync(process.execPath, [path.join(ROOT, "bin", "hippo.js"), "init", v], { encoding: "utf8", env: env(home) });
  const repo = (name) => { const r = path.join(home, "code", name); fs.mkdirSync(path.join(r, "src"), { recursive: true }); fs.mkdirSync(path.join(r, ".git")); return r; };
  return { home, v, P: L.paths(v), repo };
}
/** Runs fn with the home folder set to home, as a session started there would see it. */
function asHome(home, fn) {
  const old = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  process.env.HOME = home; process.env.USERPROFILE = home;
  try { return fn(); } finally { for (const [k, x] of Object.entries(old)) { if (x === undefined) delete process.env[k]; else process.env[k] = x; } }
}
const model = (over = {}) => ({ title: "Worked on the cart", summary: "Cart work.", topics: [], what_happened: ["did things"], decisions: [], open_loops: [], lessons: [], wiki_proposals: [], ...over });
const tr = (cwd, edited) => ({ session: "c0ffee0012345678", cwd, start: new Date().toISOString(), outside: [], edited,
  turns: [{ role: "U", ts: "", text: "remind me to check the cart totals after the release" }, { role: "A", ts: "", text: "ok" }] });

test("a session started in the home folder tags its proposals with the one repo whose files it edited", () => {
  const { home, P, repo } = setup();
  const shop = repo("shop-api"), web = repo("shop-web");
  const S = require("../src/sleep");
  const loops = () => require("../src/candidates").all(P).filter((x) => x.kind === "open-loop" && !x.decision);
  asHome(home, () => {
    assert.deepStrictEqual(S.editedRepos(P, tr(home, [path.join(shop, "src", "cart.js"), path.join(P.vault, "wiki", "x.md")])), [shop]);
    S.writeOutputs(P, tr(home, [path.join(shop, "src", "cart.js")]), model({ open_loops: ["Check the cart totals after the release"] }));
  });
  assert.match(loops()[0].body, /^project: shop-api$/m);
  for (const x of loops()) fs.rmSync(x.file, { force: true });
  // Two repos edited: no guess.
  asHome(home, () => S.writeOutputs(P, { ...tr(home, [path.join(shop, "src", "cart.js"), path.join(web, "src", "cart.js")]), session: "c0ffee0098765432" }, model({ open_loops: ["Check the cart totals after the release"] })));
  assert.ok(loops().length && !loops().some((x) => /^project: /m.test(x.body)));
  // The repos it edited are listed in the episode too.
  assert.deepStrictEqual(asHome(home, () => S.detectRepos(P, tr(home, [path.join(shop, "src", "cart.js")]))), [shop]);
});

test("a project tag covers the repos whose names start with it, in the cue, the dead ends and MCP", () => {
  const D = require("../src/deadends");
  assert.ok(D.tagFits("qu-hay", "qu-hay-local-events"));
  assert.ok(D.tagFits("qu-hay", "qu-hay"));
  assert.ok(!D.tagFits("shop", "shopping"), "a prefix counts only before a dash");
  assert.ok(!D.tagFits("ab", "ab-x"), "a short tag must match exactly");
  const { home, repo } = setup();
  const web = repo("qu-hay-web");
  const ranked = require("../src/cue").rankLoops(["2026-01-01 (other) Renew the domain", "2026-01-02 (qu-hay) Check the event cards on mobile"], path.join(web, "src")).map((x) => x.l);
  assert.match(ranked[0], /\(qu-hay\)/);
  asHome(home, () => assert.ok(D.inProject({ project: "qu-hay" }, path.join(web, "src"))));
  asHome(home, () => assert.ok(!D.inProject({ project: "qu" }, path.join(web, "src"))));
});

test("sleep finds a project's dead ends through the repo the session edited, not only the folder it started in", () => {
  const { home, P, repo } = setup();
  const shop = repo("shop-api");
  const D = require("../src/deadends");
  D.add(P, "cache the cart in localStorage", "totals went stale between tabs", "shop-api");
  const S = require("../src/sleep");
  const t = { ...tr(home, [path.join(shop, "src", "cart.js")]), turns: [{ role: "U", ts: "", text: "fix the totals" }] };
  assert.deepStrictEqual(asHome(home, () => S.relatedDeadEnds(P, t, 3)).map((d) => d.tried), ["cache the cart in localStorage"]);
  assert.deepStrictEqual(asHome(home, () => S.relatedDeadEnds(P, { ...t, edited: [] }, 3)), []);
});
