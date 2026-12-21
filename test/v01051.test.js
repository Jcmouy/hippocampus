"use strict";
// 0.10.51: a quick question no longer stands in for the last real session, a signed-out claude is told as such and a
// reset time in words is read, bench --key dates and logs its edit, a failed hook is noticed, and the weekly check
// offers to retry the sessions sleep gave up on.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const L = require("../src/lib");
const { ROOT, tmp, freshVault } = require("./helpers");

function session(home, id, cwd, n, first, agoMs) {
  const dir = path.join(home, "projects", cwd.replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(dir, { recursive: true });
  const lines = [];
  let t = Date.now() - agoMs;
  const ts = () => new Date((t += 1000)).toISOString();
  for (let i = 0; i < n; i++) {
    lines.push({ type: "user", sessionId: id, cwd, timestamp: ts(), message: { content: i ? `more on it ${i}` : first } });
    lines.push({ type: "assistant", timestamp: ts(), message: { content: [{ type: "text", text: "ok" }] } });
  }
  const f = path.join(dir, `${id}.jsonl`);
  fs.writeFileSync(f, lines.map((x) => JSON.stringify(x)).join("\n") + "\n");
  const d = new Date(Date.now() - agoMs);
  fs.utimesSync(f, d, d);
}
function withHome(home, fn) {
  const prev = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = home;
  try { return fn(); } finally { if (prev === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = prev; }
}

test("a quick question does not stand in for the last real session; a real one not learned from yet still does", () => {
  const v = freshVault(), home = tmp(), proj = path.join(tmp(), "pay"), P = withHome(home, () => L.paths(v));
  session(home, "real0001", proj, 5, "migrate the payments to the new provider", 26 * 3600e3);
  fs.writeFileSync(path.join(P.episodes, "e.md"), `---\ndate: ${L.dayOf(new Date(Date.now() - 26 * 3600e3).toISOString())}\nsession: real0001\nproject: ${proj}\ntitle: Payments migration\nsummary: Webhooks left.\n---\n`);
  fs.writeFileSync(P.sleepState, JSON.stringify({ processed: { real0001: { size: 1 } }, days: {} }));
  session(home, "short001", proj, 1, "what time is it in tokyo", 2 * 3600e3);
  const cue = require("../src/cue");
  withHome(home, () => {
    const out = cue.build(P, proj);
    assert.match(out, /Last session here: .*Payments migration/);
    assert.doesNotMatch(out, /tokyo/);
  });
  session(home, "next0001", proj, 4, "add the refund button to the orders page", 3 * 3600e3);
  withHome(home, () => assert.match(cue.build(P, proj), /Last session here: .*add the refund button .*not learned from yet/, "a real session behind a quick question is found"));
});

test("a signed-out claude is told as a sign-in to do, a busy service briefly, and reset times in words are read", () => {
  const S = require("../src/sleep");
  assert.strictEqual(S.limitKind("Invalid API key · Please run /login"), "signed-out");
  assert.strictEqual(S.limitKind("API Error: 529 overloaded_error"), "busy");
  assert.strictEqual(S.limitKind("5-hour limit reached ∙ resets 3pm"), "limit");
  const now = new Date(2026, 11, 21, 9, 21).getTime(); // a Monday, 9:21
  assert.strictEqual(new Date(S.resetAt("5-hour limit reached ∙ resets 3pm", now)).getHours(), 15);
  assert.strictEqual(new Date(S.resetAt("resets 3:30pm (America/Montevideo)", now)).getMinutes(), 30);
  const mon = new Date(S.resetAt("Weekly limit reached ∙ resets Mon 9am", now));
  assert.deepStrictEqual([mon.getDay(), mon.getDate(), mon.getHours()], [1, 28, 9], "the next Monday, since 9am today has passed");
  assert.strictEqual(new Date(S.resetAt("resets 8am", now)).getDate(), 22, "tomorrow");
  assert.strictEqual(S.resetAt("overloaded", now), now + 15 * 60 * 1000);
  const v = freshVault(), P = L.paths(v);
  fs.writeFileSync(P.sleepState, JSON.stringify({ processed: {}, days: {}, pausedUntil: Date.now() + 3600e3, pauseReason: "claude limited: Please run /login", pauseKind: "signed-out" }));
  const out = require("../src/cue").build(P, v);
  assert.match(out, /not signed in\. Tell the user once: run claude in a terminal and sign in with \/login/);
  assert.doesNotMatch(out, /usage limit/);
});

test("bench --key moves the page's updated: to today and says so in log.md", () => {
  const v = freshVault(), P = L.paths(v), B = require("../src/bench");
  fs.writeFileSync(path.join(P.wiki, "concepts", "release-steps.md"), "---\ntitle: Release steps\ntype: concept\nstatus: draft\nconfidence: low\ncreated: 2026-12-01\nupdated: 2026-12-01\nsources: []\ntags: []\ntldr: Ship.\n---\nUpload the bundle.\n");
  fs.mkdirSync(path.join(P.wiki, "syntheses"), { recursive: true });
  const g = path.join(P.wiki, "syntheses", "golden-questions.md");
  fs.writeFileSync(g, "---\ntitle: Golden questions\ntype: synthesis\nstatus: draft\nconfidence: low\ncreated: 2026-12-01\nupdated: 2026-12-01\nsources: []\ntags: []\ntldr: Search test.\n---\n- Q: How do we ship a release? | page: deploy-notes | expect: upload the bundle\n");
  B.setKey(P, "How do we ship a release", "release-steps");
  assert.match(fs.readFileSync(g, "utf8"), new RegExp(`^updated: ${L.today()}$`, "m"));
  assert.match(fs.readFileSync(g, "utf8"), /^created: 2026-12-01$/m, "only updated: moves");
  assert.match(fs.readFileSync(path.join(P.wiki, "log.md"), "utf8"), /refactor \| Golden question key\n"How do we ship a release\?" now expects \[\[release-steps\]\] \(was \[\[deploy-notes\]\]\)/);
});

test("a hook that fails leaves a line, the next start says so once, and doctor lists it", () => {
  const v = freshVault(), P = L.paths(v), d = tmp();
  const script = path.join(d, "boom.js");
  fs.writeFileSync(script, `require(${JSON.stringify(path.join(ROOT, "hooks", "_io.js"))}).failed("pre-tool", new Error("Cannot read properties of undefined (reading 'cwd')"));\n`);
  cp.spawnSync(process.execPath, [script, "--vault", v], { encoding: "utf8" });
  cp.spawnSync(process.execPath, [script, "--vault", v], { encoding: "utf8" });
  assert.strictEqual(L.hookErrors(P).length, 2);
  assert.match(fs.readFileSync(path.join(v, ".gitignore"), "utf8"), /^\.hook-errors\.jsonl$/m);
  const cue = require("../src/cue");
  assert.match(cue.build(P, v, { log: true }), /hook pre-tool failed 2 times since .*reading 'cwd'.*hippo doctor lists the failures/);
  assert.doesNotMatch(cue.build(P, v, { log: true }), /failed 2 times/, "said once");
  const doc = cp.spawnSync(process.execPath, [path.join(ROOT, "bin", "hippo.js"), "doctor", "--vault", v], { encoding: "utf8", env: { ...process.env, CLAUDE_BIN: "/nonexistent/claude" } }).stdout;
  assert.match(doc, /FIX +hooks failed 2 time\(s\) in the last 7 days:\n +- 2x pre-tool: Cannot read properties/);
  // A real hook run with a broken input still exits 0 and logs nothing when nothing failed.
  const r = cp.spawnSync(process.execPath, [path.join(ROOT, "hooks", "pre-compact.js"), "--vault", v], { input: "{}", encoding: "utf8" });
  assert.strictEqual(r.status, 0);
  assert.strictEqual(L.hookErrors(P).length, 2);
});

test("the weekly check offers to retry the sessions sleep gave up on, and the offer goes once they are retried", () => {
  const v = freshVault(), P = L.paths(v), W = require("../src/weekly");
  const at = new Date().toISOString();
  fs.writeFileSync(P.sleepState, JSON.stringify({ processed: {}, days: {}, failed: { ffff6666: { attempts: 2, size: 10, at, error: "claude failed: Error: something broke" } } }));
  assert.match(W.skillLines(P).join("\n"), /Offer \[sleep-retry:ffff6666\]: sleep could not learn from 1 recent session after two tries .*hippo sleep --catchup --retry/);
  fs.writeFileSync(P.sleepState, JSON.stringify({ processed: {}, days: {}, failed: {} }));
  assert.doesNotMatch(W.skillLines(P).join("\n"), /sleep-retry/);
});
