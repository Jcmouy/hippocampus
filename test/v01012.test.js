"use strict";
// 0.10.12: split keeps Windows line endings and adds to its own parts on a second run; dates follow the local clock;
// repeating loops (@every); and a commit or merge that matches an open loop says it may be done.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const L = require("../src/lib");
const { freshVault, ROOT } = require("./helpers");

const BIN = path.join(ROOT, "bin", "hippo.js");
const cli = (...args) => cp.spawnSync(process.execPath, [BIN, ...args], { encoding: "utf8", env: { ...process.env, CLAUDE_BIN: "/nonexistent/claude" } });
const hook = (script, v, input, env = {}) => cp.spawnSync(process.execPath, [path.join(ROOT, "hooks", script), "--vault", v], { input: JSON.stringify(input), encoding: "utf8", env: { ...process.env, ...env } });
const ctx = (r) => (r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.additionalContext : "");
const page = (release, extra = "") => `---
title: Shop
type: entity
status: verified
confidence: high
created: 2026-12-01
updated: 2026-12-01
sources: [raw/shop.md]
tldr: The shop project
---

The shop sells things.

## Plan
The plan is in docs/PLAN.md.

## Release of ${release}
${"Shipped the cart. ".repeat(900)}
${extra}`;
function shopVault(text) {
  const v = freshVault();
  fs.mkdirSync(path.join(v, "raw"), { recursive: true });
  fs.writeFileSync(path.join(v, "raw", "shop.md"), "source");
  fs.mkdirSync(path.join(v, "wiki", "entities"), { recursive: true });
  fs.writeFileSync(path.join(v, "wiki", "entities", "shop.md"), text);
  fs.appendFileSync(path.join(v, "wiki", "index.md"), "\n## Entities\n- [[shop]] - The shop project (verified)\n");
  return v;
}

test("split on a page with Windows line endings writes CRLF only, never a doubled \\r", () => {
  const v = shopVault(page("2026-12-08").replace(/\n/g, "\r\n"));
  const r = cli("split", "shop", "--vault", v, "--apply");
  assert.strictEqual(r.status, 0, r.stderr);
  for (const f of ["shop.md", "shop-history.md"]) {
    const t = fs.readFileSync(path.join(v, "wiki", "entities", f), "utf8");
    assert.doesNotMatch(t, /\r\r/, f);
    assert.doesNotMatch(t, /[^\r]\n/, `${f} has a bare LF`);
    assert.match(t, /^---\r\ntitle: /);
  }
});

test("a second split adds to the parts an earlier split made, without new index or Parts lines", () => {
  const v = shopVault(page("2026-12-08"));
  assert.strictEqual(cli("split", "shop", "--vault", v, "--apply").status, 0);
  const f = path.join(v, "wiki", "entities", "shop.md");
  fs.appendFileSync(f, `\n## Release of 2026-12-20\n${"Fixed the checkout. ".repeat(900)}\n`);
  const plan = cli("split", "shop", "--vault", v);
  assert.match(plan.stdout, /add to \[\[shop-history\]\].*Release of 2026-12-20/);
  const r = cli("split", "shop", "--vault", v, "--apply");
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /added to: shop-history/);
  const hist = fs.readFileSync(path.join(v, "wiki", "entities", "shop-history.md"), "utf8");
  assert.match(hist, /## Release of 2026-12-08[\s\S]*## Release of 2026-12-20[\s\S]*Fixed the checkout/);
  assert.strictEqual((hist.match(/^---$/gm) || []).length, 2, "one frontmatter");
  assert.match(hist, new RegExp(`updated: ${L.today()}`));
  const hub = fs.readFileSync(f, "utf8");
  assert.strictEqual((hub.match(/\[\[shop-history\]\]/g) || []).length, 1, "one Parts line");
  assert.doesNotMatch(hub, /Fixed the checkout/);
  assert.strictEqual((fs.readFileSync(path.join(v, "wiki", "index.md"), "utf8").match(/\[\[shop-history\]\]/g) || []).length, 1, "one index line");
  const lint = cli("lint", "--vault", v);
  assert.strictEqual(lint.status, 0, lint.stdout);
});

test("dates follow the computer's own clock, not UTC", () => {
  const at = Date.parse("2026-12-19T01:30:00Z"); // 10:30 PM on the 18th in Sao Paulo
  const r = cp.spawnSync(process.execPath, ["-e", `process.stdout.write(require(${JSON.stringify(path.join(ROOT, "src", "lib"))}).dayOf(${at}))`], { encoding: "utf8", env: { ...process.env, TZ: "America/Sao_Paulo" } });
  assert.strictEqual(r.stdout, "2026-12-18");
  assert.strictEqual(L.dayOf("not a date"), "");
  const d = new Date();
  assert.strictEqual(L.today(), `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`);
});

test("repeats: @every parses, adds whole intervals (month ends clamp) and shows on the loop", () => {
  assert.deepStrictEqual(L.parseEvery("week"), { n: 1, unit: "w" });
  assert.deepStrictEqual(L.parseEvery("3d"), { n: 3, unit: "d" });
  assert.deepStrictEqual(L.parseEvery("monthly"), { n: 1, unit: "m" });
  for (const bad of ["fortnight", "0w", "2weekly", "", "w2"]) assert.strictEqual(L.parseEvery(bad), null, bad);
  assert.strictEqual(L.addEvery("2026-01-31", "month"), "2026-02-28");
  assert.strictEqual(L.addEvery("2026-12-28", "week"), "2027-01-04");
  assert.strictEqual(L.addEvery("2024-02-29", "year"), "2025-02-28");
  assert.strictEqual(L.loopText("2026-12-01 (home) backup @every:week"), "2026-12-01 (home) backup");
  assert.match(L.loopShow("2026-12-01 (home) backup @every:2w"), /^\[repeats every 2w\] /);
});

test("closing a repeating loop adds its next copy once: by a loop update, and at session start after a hand edit", () => {
  const v = freshVault();
  const lp = path.join(v, "open-loops.md");
  fs.writeFileSync(lp, "# Open loops\n\n- [ ] 2026-12-01 (home) take the weekly backup @every:week @when:backup @due:2026-12-08\n");
  const A = require("../src/apply");
  const out = A.applyLoop(L.paths(v), "loop: 2026-12-01 (home) take the weekly backup @every:week @when:backup @due:2026-12-08\ndone: yes");
  const next = L.addEvery(L.today(), "week");
  assert.match(out, new RegExp(`- \\[ \\] ${L.today()} \\(home\\) take the weekly backup @every:week @when:backup @due:${next}$`));
  let open = L.openLoops(L.paths(v));
  assert.strictEqual(open.length, 1);
  assert.strictEqual(require("../src/repeat").renew(L.paths(v)).length, 0, "already renewed");
  // Closed by hand (as Claude usually does): the next session start adds the copy, once.
  fs.writeFileSync(lp, fs.readFileSync(lp, "utf8").replace(/- \[ \] (.*)$/m, "- [x] $1 done 2026-12-10"));
  const r = hook("session-start.js", v, { source: "resume", cwd: "/work" });
  assert.match(r.stdout, /repeats every week.*take the weekly backup/);
  open = L.openLoops(L.paths(v));
  assert.deepStrictEqual(open.map((l) => L.loopDue(l)), ["2026-12-17"]);
  hook("session-start.js", v, { source: "resume", cwd: "/work" });
  assert.strictEqual(L.openLoops(L.paths(v)).length, 1, "no second copy");
  // A loop without @every, or a bad one, never repeats; lint names the bad one.
  fs.appendFileSync(lp, "- [x] 2026-12-01 plain one done 2026-12-02\n- [ ] 2026-12-01 odd one @every:fortnight\n");
  assert.strictEqual(require("../src/repeat").renew(L.paths(v)).length, 0);
  assert.match(cli("lint", "--vault", v).stdout, /"@every:fortnight" is not a repeat/);
});

test("a commit or merge whose message matches an open loop says the loop may be done, once per session", () => {
  const v = freshVault();
  fs.writeFileSync(path.join(v, "open-loops.md"), "# Open loops\n\n- [ ] 2026-12-02 (app) rotate the Turso token\n- [ ] 2026-12-03 (app) write the privacy page\n- [ ] 2026-12-04 (app) token\n- [ ] 2026-12-05 (shop) rotate the Turso token\n");
  const run = (command, output, sid = "c1", event = "PostToolUse") => ctx(hook("post-tool.js", v, { session_id: sid, hook_event_name: event, tool_name: "Bash", cwd: "/work/app", tool_input: { command }, tool_response: { stdout: output } }));
  const a = run('git commit -m "Rotate Turso token in the env loader"', "[main 1a2b3c4] Rotate Turso token in the env loader\n 1 file changed");
  assert.match(a, /this commit may finish an open loop[\s\S]*ask the user once whether to close it[\s\S]*- 2026-12-02 \(app\) rotate the Turso token/);
  assert.doesNotMatch(a, /privacy page|\(app\) token$|\(shop\)/m, "another project's loop is left out");
  assert.strictEqual(run('git commit -m "Rotate Turso token again"', "[main 5d6e7f8] Rotate Turso token again"), "", "once per session");
  assert.match(run("gh pr merge 7 --squash", "Squashed and merged pull request #7 (Write the privacy page)", "c2"), /write the privacy page/);
  assert.match(run("git merge feature/privacy-page-write", "Updating 1a2..3b4\nFast-forward\n page.md | 2 +", "c3"), /write the privacy page/);
  assert.strictEqual(run("git status", "", "c4"), "", "not a commit");
  assert.strictEqual(run('git commit -m "Rotate Turso token"', "error", "c5", "PostToolUseFailure"), "", "a failed commit says nothing");
  assert.strictEqual(run('git commit -m "Update the token docs"', "[main 9] Update the token docs", "c6"), "", "one shared word is not enough");
  fs.writeFileSync(path.join(v, ".hippocampus.json"), JSON.stringify({ loops: { commitCheck: false } }));
  assert.strictEqual(run('git commit -m "Rotate Turso token"', "[main 7c8d9e0] Rotate Turso token", "c7"), "");
});
