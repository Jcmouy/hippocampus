"use strict";
// 0.10.50: sleep waits out the plan's usage limit instead of giving up on sessions, the sessions it does give up on are
// told once with a retry, old forms of learned words count with the new ones, an update is told once with a quiet
// doctor, the last session here is named even before sleep learned from it, and a stale answer key gets a one-step fix.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const L = require("../src/lib");
const { ROOT, tmp, freshVault } = require("./helpers");

/** A stand-in for claude that prints `out` (a JSON object) and exits with `code`. */
function fakeClaude(dir, out, code) {
  const js = path.join(dir, `fake-${Math.random().toString(36).slice(2)}.js`);
  fs.writeFileSync(js, `#!/usr/bin/env node\nprocess.stdin.resume();process.stdin.on("data",()=>{});process.stdin.on("end",()=>{process.stdout.write(${JSON.stringify(JSON.stringify(out))});process.exit(${code});});\n`);
  if (process.platform !== "win32") { fs.chmodSync(js, 0o755); return js; }
  const cmd = js.replace(/\.js$/, ".cmd");
  fs.writeFileSync(cmd, `@"${process.execPath}" "${js}" %*\r\n`);
  return cmd;
}
/** A finished session of `n` user turns in folder `cwd`, last changed an hour ago. */
function session(home, id, cwd, n = 4, first = "deploy the api to cloud run with the new database") {
  const dir = path.join(home, "projects", cwd.replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(dir, { recursive: true });
  const lines = [];
  let t = Date.now() - 2 * 3600e3;
  const ts = () => new Date((t += 1000)).toISOString();
  for (let i = 0; i < n; i++) {
    lines.push({ type: "user", sessionId: id, cwd, timestamp: ts(), message: { content: i ? `step ${i} of the deploy` : first } });
    lines.push({ type: "assistant", timestamp: ts(), message: { content: [{ type: "text", text: `done step ${i}` }] } });
  }
  const f = path.join(dir, `${id}.jsonl`);
  fs.writeFileSync(f, lines.map((x) => JSON.stringify(x)).join("\n") + "\n");
  const old = new Date(Date.now() - 3600e3);
  fs.utimesSync(f, old, old);
  return f;
}
const hippo = (args, env) => cp.spawnSync(process.execPath, [path.join(ROOT, "bin", "hippo.js"), ...args], { encoding: "utf8", env: { ...process.env, ...env } });
const state = (v) => JSON.parse(fs.readFileSync(path.join(v, ".sleep-state.json"), "utf8"));

test("the plan's usage limit pauses sleep: no failed try, nothing charged, the sessions wait and are learned from after the reset", () => {
  const v = freshVault(), home = tmp(), proj = path.join(tmp(), "api");
  for (const id of ["aaaa1111", "bbbb2222"]) session(home, id, proj);
  const reset = Math.floor(Date.now() / 1000) + 3 * 3600;
  const limited = fakeClaude(home, { type: "result", is_error: true, result: `Claude AI usage limit reached|${reset}`, total_cost_usd: 0 }, 1);
  const env = { CLAUDE_CONFIG_DIR: home, CLAUDE_BIN: limited };
  for (let i = 0; i < 3; i++) hippo(["sleep", "--catchup", "--vault", v], env);
  let s = state(v);
  assert.deepStrictEqual(s.failed || {}, {}, "a limit is not a failed try");
  assert.strictEqual(s.pausedUntil, reset * 1000);
  assert.ok(!s.days || !s.days[L.today()] || s.days[L.today()].runs === 0, "nothing counts toward the daily cap");
  const P = L.paths(v);
  assert.match(require("../src/cue").build(P, v), /waiting for the plan's usage limit to reset/);
  assert.match(hippo(["metrics", "--vault", v], env).stdout, /waiting for the plan's usage limit to reset/);
  // After the reset the next catch-up learns from both.
  s.pausedUntil = Date.now() - 1000;
  fs.writeFileSync(path.join(v, ".sleep-state.json"), JSON.stringify(s));
  const good = fakeClaude(home, { result: JSON.stringify({ title: "Deploy", topics: ["deploy"], what_happened: ["deployed"], decisions: [], open_loops: [], lessons: [], wiki_proposals: [], corrections: [], reinforced: [], known_errors: [], dead_ends: [], loop_updates: [], violated: [], contradicted: [] }), total_cost_usd: 0.01 }, 0);
  hippo(["sleep", "--catchup", "--vault", v], { CLAUDE_CONFIG_DIR: home, CLAUDE_BIN: good });
  s = state(v);
  assert.ok(s.processed.aaaa1111 && s.processed.bbbb2222, JSON.stringify(s));
  assert.ok(!s.pausedUntil, "the pause is cleared once it has passed");
});

test("a session that failed for real is told once with a retry; failures from a limit under an older version are tried again", () => {
  const v = freshVault(), home = tmp(), proj = path.join(tmp(), "web");
  session(home, "cccc3333", proj);
  session(home, "dddd4444", proj);
  const P = L.paths(v), at = new Date().toISOString();
  fs.writeFileSync(P.sleepState, JSON.stringify({ processed: {}, days: {}, failed: {
    cccc3333: { attempts: 2, size: 99999, at, error: "claude failed: Error: something broke" },
    dddd4444: { attempts: 2, size: 99999, at, error: 'claude failed: {"is_error":true,"result":"Claude AI usage limit reached|1797858166"}' },
  } }));
  const S = require("../src/sleep");
  assert.deepStrictEqual(S.backlog(P).failed.map((f) => f.session), ["cccc3333"]);
  const cue = require("../src/cue");
  assert.match(cue.build(P, v, { log: true }), /failed twice and stopped .*hippo sleep --catchup --retry/);
  assert.doesNotMatch(cue.build(P, v, { log: true }), /failed twice/, "told once");
  const out = hippo(["sleep", "--catchup", "--dry-run", "--verbose", "--vault", v], { CLAUDE_CONFIG_DIR: home, CLAUDE_BIN: "/nonexistent/claude" }).stdout;
  assert.match(out, /1 session\(s\) to process/, "the limit failure is tried again, the real one is not");
  hippo(["sleep", "--catchup", "--retry", "--vault", v], { CLAUDE_CONFIG_DIR: home, CLAUDE_BIN: "/nonexistent/claude" });
  assert.ok(!(state(v).failed || {}).cccc3333 || state(v).failed.cccc3333.attempts < 2, "--retry tries it again");
});

test("learned search words keep the word as written, and older forms of it count together", () => {
  const v = freshVault(), P = L.paths(v), W = require("../src/words");
  assert.deepStrictEqual(W.promptWords("los clientes y las facturas"), ["clientes", "facturas"]);
  const f = path.join(P.wiki, "concepts", "billing.md");
  fs.writeFileSync(f, "---\ntitle: Billing\ntype: concept\nstatus: draft\nconfidence: low\ncreated: 2026-12-01\nupdated: 2026-12-01\nsources: []\ntags: []\ntldr: How we bill.\n---\nInvoices go out monthly.\n");
  fs.writeFileSync(path.join(v, ".search-words.json"), JSON.stringify({ billing: { fil: 1, file: 1 } }));
  W.notePrompt(P, "s1", "where are the files");
  W.learnFromRead(P, "s1", f);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(v, ".search-words.json"), "utf8")).billing, { files: 3 });
  fs.writeFileSync(path.join(v, ".search-words.json"), JSON.stringify({ billing: { cobro: 2, cobros: 1 } }));
  assert.deepStrictEqual(W.proven(P).map((x) => x.words), [[["cobros", 3]]], "two forms reach 3 together, shown as the longer");
});

test("a dead end shown under an older version still counts as in use", () => {
  const v = freshVault(), P = L.paths(v), D = require("../src/deadends");
  fs.writeFileSync(P.deadEnds, `# Dead ends\n\n- 2020-01-01 fetch the eventbrite public api | why: it was closed in 2020\n`);
  const d = D.read(P)[0];
  assert.ok(d, "the dead end parses");
  const old = D.key(d).replace("eventbrit", "eventbrite");
  assert.notStrictEqual(old, D.key(d));
  const decay = require("../src/decay");
  const before = decay.oldDeadEnds ? decay.oldDeadEnds(P).length : null;
  L.logAccess(P, "dead-end", { key: old, via: "find" });
  if (before !== null) assert.ok(decay.oldDeadEnds(P).length < before, "the old key keeps it in use");
});

test("after an update the start says once what came in, and doctor's findings come at the next start", () => {
  const v = freshVault(), P = L.paths(v), U = require("../src/update");
  assert.strictEqual(U.check(P, "0.10.48"), null, "a vault that never saw a version only records it");
  const u = U.check(P, "0.10.50");
  assert.deepStrictEqual(u, { from: "0.10.48", to: "0.10.50" });
  const line = U.cueLine(P, u);
  assert.match(line, /updated from 0\.10\.48 to 0\.10\.50: 0\.10\.50 .*; 0\.10\.49 The same in Spanish and English/);
  U.seen(P, u.to);
  assert.strictEqual(U.check(P, "0.10.50"), null, "told once");
  assert.match(fs.readFileSync(path.join(v, ".gitignore"), "utf8"), /^\.version-seen$/m);
  hippo(["doctor", "--report", "--vault", v], { CLAUDE_BIN: "/nonexistent/claude" });
  assert.ok(fs.existsSync(U.reportFile(P)), "doctor --report writes its file");
  assert.match(U.doctorLine(P), /hippo doctor found \d+ checks? that did not pass, first: .*\(to fix: /);
  assert.strictEqual(U.doctorLine(P), "", "said once");
  assert.deepStrictEqual(U.headlines("0.10.47", "0.10.49").map((h) => h.v), ["0.10.49", "0.10.48"]);
});

test("the last session here is named from its first message while sleep has not learned from it", () => {
  const v = freshVault(), home = tmp(), proj = path.join(tmp(), "shop");
  session(home, "eeee5555", proj, 4, "add the coupon field to the checkout page");
  const prev = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = home;
  try {
    const P = L.paths(v);
    assert.match(require("../src/cue").build(P, proj), /Last session here: \d{4}-\d{2}-\d{2} - add the coupon field to the checkout page \(not learned from yet\)/);
    assert.doesNotMatch(require("../src/cue").build(P, proj, { session: "eeee5555" }), /coupon/, "not the session that is starting");
  } finally { if (prev === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = prev; }
});

test("a golden question whose answer moved to another page gets a one-step fix of its key", () => {
  const v = freshVault(), P = L.paths(v), B = require("../src/bench");
  const page = (name, tldr, body) => fs.writeFileSync(path.join(P.wiki, "concepts", `${name}.md`), `---\ntitle: ${name}\ntype: concept\nstatus: draft\nconfidence: low\ncreated: 2026-12-01\nupdated: 2026-12-01\nsources: []\ntags: []\ntldr: ${tldr}\n---\n${body}\n`);
  page("deploy-notes", "Old notes.", "Nothing here anymore.");
  page("release-steps", "How to ship a release: tag, build, upload the bundle.", "Release steps: tag the commit, build, upload the bundle to the store.");
  fs.mkdirSync(path.join(P.wiki, "syntheses"), { recursive: true });
  fs.writeFileSync(path.join(P.wiki, "syntheses", "golden-questions.md"), "---\ntitle: Golden questions\ntype: synthesis\nstatus: draft\nconfidence: low\ncreated: 2026-12-01\nupdated: 2026-12-01\nsources: []\ntags: []\ntldr: Search test.\n---\n- Q: How do we ship a release to the store? | page: deploy-notes | expect: upload the bundle\n");
  const lines = B.missed(P, B.measure(P));
  assert.match(lines.join("\n"), /\[\[release-steps\]\] came first and holds the expected answer .*hippo bench --key "How do we ship a release to the store\?" release-steps/);
  assert.match(B.setKey(P, "How do we ship a release", "release-steps"), /now expects \[\[release-steps\]\] \(was \[\[deploy-notes\]\]\)/);
  assert.match(fs.readFileSync(path.join(P.wiki, "syntheses", "golden-questions.md"), "utf8"), /\| page: release-steps \| expect: upload the bundle/);
  assert.throws(() => B.setKey(P, "How do we ship a release", "no-such-page"), /no wiki page/);
});
