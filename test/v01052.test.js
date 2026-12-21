"use strict";
// 0.10.52: a session with one request and a lot of work by Claude is learned from, a quick question still is not, a
// session marked too short by an older version is looked at once more, and the start note reads a bounded amount.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const L = require("../src/lib");
const { ROOT, tmp, freshVault } = require("./helpers");

/** One request, then `steps` answers by Claude (editing files when `edits`), then a thanks. */
function autonomous(home, id, cwd, steps, edits) {
  const dir = path.join(home, "projects", cwd.replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(dir, { recursive: true });
  const lines = [];
  let t = Date.now() - 2 * 3600e3;
  const ts = () => new Date((t += 1000)).toISOString();
  lines.push({ type: "user", sessionId: id, cwd, timestamp: ts(), message: { content: "build the csv export with tests" } });
  for (let i = 0; i < steps; i++) {
    const use = edits ? { type: "tool_use", name: "Edit", input: { file_path: path.join(cwd, `src/f${i}.js`) } } : { type: "tool_use", name: "Bash", input: { command: "npm test" } };
    lines.push({ type: "assistant", timestamp: ts(), message: { content: [{ type: "text", text: `step ${i}` }, use] } });
    lines.push({ type: "user", timestamp: ts(), message: { content: [{ type: "tool_result", content: "ok" }] } });
  }
  lines.push({ type: "user", timestamp: ts(), message: { content: "great, thanks" } });
  const f = path.join(dir, `${id}.jsonl`);
  fs.writeFileSync(f, lines.map((x) => JSON.stringify(x)).join("\n") + "\n");
  const old = new Date(Date.now() - 3600e3);
  fs.utimesSync(f, old, old);
  return f;
}

test("one request with work by Claude is worth learning from; a quick question is not", () => {
  const home = tmp(), cwd = path.join(tmp(), "app"), cfg = L.config(L.paths(freshVault())).sleep;
  assert.ok(L.worthSleep(L.readTranscript(autonomous(home, "a1", cwd, 3, true)), cfg), "it edited files");
  assert.ok(L.worthSleep(L.readTranscript(autonomous(home, "a2", cwd, 10, false)), cfg), "ten answers by Claude");
  assert.ok(!L.worthSleep(L.readTranscript(autonomous(home, "a3", cwd, 1, false)), cfg), "a quick question");
  assert.ok(!L.worthSleep({ turns: [], edited: ["x"] }, cfg), "no message of the user's at all");
});

test("sleep consolidates a one-request session that edited files, and looks again at one an older version marked short", () => {
  const v = freshVault(), home = tmp(), cwd = path.join(tmp(), "app");
  autonomous(home, "auto0001", cwd, 6, true);
  autonomous(home, "auto0002", cwd, 6, true);
  autonomous(home, "quick001", cwd, 0, false);
  const P = L.paths(v);
  fs.writeFileSync(P.sleepState, JSON.stringify({ processed: { auto0002: { size: 99999999, at: new Date().toISOString(), short: true } }, days: {} }));
  const r = cp.spawnSync(process.execPath, [path.join(ROOT, "bin", "hippo.js"), "sleep", "--catchup", "--dry-run", "--verbose", "--vault", v], { encoding: "utf8", env: { ...process.env, CLAUDE_CONFIG_DIR: home, CLAUDE_BIN: "/nonexistent/claude" } });
  const out = r.stdout + r.stderr;
  assert.match(out, /3 session\(s\) to process/, out);
  assert.match(out, /auto0001 \{"dry":true/);
  assert.match(out, /auto0002 \{"dry":true/, "the older short mark is looked at again");
  assert.match(out, /quick001 \{"skipped":"only 2 user turns and little work"\}/);
});

test("the start note reads at most 8 MB of transcripts to find the last session", () => {
  const v = freshVault(), home = tmp(), cwd = path.join(tmp(), "big");
  const dir = path.join(home, "projects", cwd.replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(dir, { recursive: true });
  // Three quick questions of 3 MB each (one huge tool output), newer than the real session behind them.
  for (let i = 0; i < 3; i++) {
    const f = path.join(dir, `q${i}.jsonl`);
    fs.writeFileSync(f, JSON.stringify({ type: "user", sessionId: `q${i}`, cwd, timestamp: new Date().toISOString(), message: { content: "what is this error" } }) + "\n" + JSON.stringify({ type: "assistant", timestamp: new Date().toISOString(), message: { content: [{ type: "text", text: "x".repeat(3 * 1024 * 1024) }] } }) + "\n");
    const d = new Date(Date.now() - (i + 1) * 60e3);
    fs.utimesSync(f, d, d);
  }
  const rf = path.join(dir, "real0001.jsonl");
  fs.writeFileSync(rf, ["build the csv export with tests", "add the header row", "now the totals", "ship it"].map((c, i) => JSON.stringify({ type: "user", sessionId: "real0001", cwd, timestamp: new Date(Date.now() - 3600e3 + i * 1000).toISOString(), message: { content: c } })).join("\n") + "\n");
  const d = new Date(Date.now() - 3600e3);
  fs.utimesSync(rf, d, d);
  const prev = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = home;
  try {
    const P = L.paths(v), cue = require("../src/cue");
    const t0 = Date.now(), out = cue.build(P, cwd);
    assert.doesNotMatch(out, /csv export/, "past 8 MB it stops looking");
    for (let i = 1; i < 3; i++) fs.rmSync(path.join(dir, `q${i}.jsonl`));
    assert.match(cue.build(P, cwd), /Last session here: .*build the csv export with tests/, "within 8 MB it finds it");
    assert.ok(Date.now() - t0 < 5000);
  } finally { if (prev === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = prev; }
});
