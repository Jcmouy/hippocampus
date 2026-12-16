"use strict";
// 0.8.3: reminders show again after /compact or /clear, a known error's fix shows when the user pastes the error,
// reading a file brings up its @when reminder, MCP lookups count in metrics, and lint names malformed one-line entries.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const L = require("../src/lib");
const { ROOT, freshVault } = require("./helpers");

const hippo = (v, ...args) => cp.spawnSync(process.execPath, [path.join(ROOT, "bin", "hippo.js"), ...args, "--vault", v], { encoding: "utf8", env: { ...process.env, CLAUDE_BIN: "/nonexistent/claude" } });
const hook = (script, v, input) => cp.spawnSync(process.execPath, [path.join(ROOT, "hooks", script), "--vault", v], { input: JSON.stringify(input), encoding: "utf8", env: { ...process.env, HIPPO_SLEEP: "" } });

test("forgetSeen lets a reminder show again in the same session, and leaves other sessions alone", () => {
  const v = freshVault(); const P = L.paths(v);
  assert.ok(L.seenOnce(P, "s1", "loop:x"));
  assert.ok(L.seenOnce(P, "s2", "loop:x"));
  assert.ok(!L.seenOnce(P, "s1", "loop:x"));
  L.forgetSeen(P, "s1");
  assert.ok(L.seenOnce(P, "s1", "loop:x"), "shown again after forgetting");
  assert.ok(!L.seenOnce(P, "s2", "loop:x"), "the other session still remembers");
  L.forgetSeen(P, ""); // no session: nothing happens
});

test("after compaction a @when reminder shows again", () => {
  const v = freshVault(); const P = L.paths(v);
  fs.appendFileSync(P.loops, "- [ ] 2026-12-01 (api) add retry to the webhook handler @when:webhook\n");
  const ask = () => hook("prompt-hint.js", v, { session_id: "s9", prompt: "the webhook keeps failing" }).stdout;
  assert.match(ask(), /add retry/);
  assert.doesNotMatch(ask(), /add retry/, "once per session");
  hook("pre-compact.js", v, { session_id: "s9", trigger: "auto" });
  assert.match(ask(), /add retry/, "shown again after compaction");
  assert.doesNotMatch(ask(), /add retry/);
  hook("session-start.js", v, { session_id: "s9", source: "clear", cwd: v });
  assert.match(ask(), /add retry/, "shown again after /clear");
});

test("a known error pasted into the prompt brings up its fix, once", () => {
  const v = freshVault(); const P = L.paths(v);
  require("../src/errors").add(P, "connect ECONNREFUSED 127.0.0.1:5432", "start the database first");
  const say = (prompt) => hook("prompt-hint.js", v, { session_id: "e1", prompt }).stdout;
  assert.doesNotMatch(say("how do I connect to the database on port 5432"), /start the database/, "not an error message");
  const out = say("I get this: Error: connect ECONNREFUSED 127.0.0.1:5433");
  assert.match(out, /Known error/);
  assert.match(out, /start the database first/);
  assert.doesNotMatch(say("Error: connect ECONNREFUSED 127.0.0.1:5433 again"), /start the database/, "once per session");
  const acc = L.readJsonl(P.access).filter((a) => a.tool === "known-error");
  assert.strictEqual(acc.length, 1);
  assert.strictEqual(acc[0].at, "prompt");
});

test("reading a file brings up its @when reminder, once, and the read guard still works", () => {
  const v = freshVault(); const P = L.paths(v);
  fs.appendFileSync(P.loops, "- [ ] 2026-12-01 (api) check the timeout before release @when:src/billing.js\n");
  const file = path.join(v, "src", "billing.js");
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, "x");
  const read = () => hook("read-guard.js", v, { session_id: "r1", tool_name: "Read", tool_input: { file_path: file } }).stdout;
  const first = read();
  assert.match(first, /check the timeout/);
  assert.strictEqual(JSON.parse(first).hookSpecificOutput.additionalContext.includes("not an instruction"), true);
  const second = read();
  assert.doesNotMatch(second, /check the timeout/, "the reminder shows once");
  const other = hook("read-guard.js", v, { session_id: "r1", tool_name: "Read", tool_input: { file_path: path.join(v, "src", "other.js") } }).stdout;
  assert.doesNotMatch(other, /check the timeout/);
});

test("metrics counts known errors looked up by another assistant, old log names included", () => {
  const v = freshVault(); const P = L.paths(v);
  require("../src/errors").add(P, "connect ECONNREFUSED 127.0.0.1:5432", "start the database first");
  L.logAccess(P, "known-error", { line: 9, via: "mcp" });
  L.logAccess(P, "errors", { line: 9, via: "mcp" });
  L.logAccess(P, "known-error", { line: 9 });
  const out = hippo(v, "metrics").stdout;
  assert.match(out, /Known errors: 1 listed, fix shown 1 time\(s\).*looked up 2 time\(s\) by another assistant/);
});

test("lint warns about lines that look like entries but are not in the form", () => {
  const v = freshVault(); const P = L.paths(v);
  fs.appendFileSync(P.knownErrors, "- ECONNREFUSED: start the database\n- error: ENOENT foo | fix: create it\n");
  fs.appendFileSync(P.deadEnds, "- poll every second, rate limited\n");
  fs.appendFileSync(P.loops, "- [] call the bank\n-[ ] other\n- [ ] 2026-12-01 fine\n");
  const out = hippo(v, "lint").stdout + hippo(v, "lint").stderr;
  assert.match(out, /known-errors\.md: line \d+ is not in the form/);
  assert.match(out, /dead-ends\.md: line \d+ is not in the form/);
  assert.match(out, /open-loops\.md: line \d+ is not in the form/);
  assert.strictEqual((out.match(/known-errors\.md: line/g) || []).length, 1, "the well-formed error is fine");
  assert.strictEqual((out.match(/open-loops\.md: line/g) || []).length, 2, "both broken loops, not the good one");
});

test("the summary instructions keep approaches tried and dropped", () => {
  const v = freshVault();
  assert.match(hook("pre-compact.js", v, { session_id: "c1" }).stdout, /tried and dropped/);
});
