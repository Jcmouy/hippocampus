"use strict";
// 0.8.6: only loops done in the last 30 days block a new loop (a task can come back), a note after the done date is
// ignored, and known errors carry an added date so decay lists the old ones nothing brought up.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const L = require("../src/lib");
const { ROOT, freshVault } = require("./helpers");

const hippo = (v, ...args) => cp.spawnSync(process.execPath, [path.join(ROOT, "bin", "hippo.js"), ...args, "--vault", v], { encoding: "utf8", env: { ...process.env, CLAUDE_BIN: "/nonexistent/claude" } });
const sleep = () => require("../src/sleep");
const tr = (id) => ({ session: id, cwd: "/w/api", start: "2026-12-16T10:00:00Z", turns: [] });
const daysAgo = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);

test("a loop done recently blocks it, even with a note after the date; one done long ago does not", () => {
  const v = freshVault(); const P = L.paths(v);
  fs.appendFileSync(P.loops, `- [x] ${daysAgo(5)} (api) merge the cache pull request done ${daysAgo(2)} (merged by the team after review)\n`);
  fs.appendFileSync(P.loops, `- [x] ${daysAgo(400)} (api) renew the domain certificate done ${daysAgo(365)}\n`);
  const r = sleep().writeOutputs(P, tr("cccc0001xxxx"), { title: "a", summary: "s", open_loops: ["merge the cache pull request", "renew the domain certificate"] });
  assert.strictEqual(r.loops, 1);
  const loops = require("../src/candidates").all(P).filter((c) => c.kind === "open-loop");
  assert.match(loops[0].title, /renew the domain certificate/);
});

test("known errors get an added date, and decay lists old ones that nothing brought up", () => {
  const v = freshVault(); const P = L.paths(v);
  const E = require("../src/errors");
  assert.ok(E.add(P, "ECONNREFUSED connect to the database", "start the database first"));
  assert.match(fs.readFileSync(P.knownErrors, "utf8"), new RegExp(`\\| added: ${L.today()}\\s*$`, "m"));
  assert.strictEqual(E.read(P)[0].fix, "start the database first", "the date is not part of the fix");
  fs.appendFileSync(P.knownErrors, `- error: npm ERR code ERESOLVE unable to resolve dependency tree | fix: pin react to 18 | added: ${daysAgo(300)}\n`);
  fs.appendFileSync(P.knownErrors, "- error: permission denied publickey | fix: add the ssh key to the agent\n"); // older line, no date
  const D = require("../src/decay");
  assert.deepStrictEqual(D.oldKnownErrors(P).map((k) => k.line), [E.read(P)[1].line], "only the dated, old one");
  assert.match(hippo(v, "decay").stdout, /Known errors older than 180 days/);
  assert.match(hippo(v, "find", "eresolve", "dependency").stdout, /known error/);
  assert.strictEqual(D.oldKnownErrors(P).length, 0, "a search counts as in use");
  assert.strictEqual(E.match(P, "npm ERR! code ERESOLVE unable to resolve dependency tree").fix, "pin react to 18");
  assert.strictEqual(hippo(v, "errors", "check").status, 0, "dated lines are in the right form");
  assert.strictEqual(hippo(v, "lint").stdout.includes("known-errors.md"), false);
});

test("a known error shown by a hook or another assistant counts as in use", () => {
  const v = freshVault(); const P = L.paths(v);
  fs.writeFileSync(P.knownErrors, `${require("../src/errors").HEADER}- error: ECONNREFUSED connect to the database | fix: start the database first | added: ${daysAgo(300)}\n`);
  assert.strictEqual(require("../src/decay").oldKnownErrors(P).length, 1);
  require("../src/mcp").call(P, "memory_known_errors", { text: "Error: ECONNREFUSED connect to the database at 127.0.0.1:5432" });
  assert.strictEqual(require("../src/decay").oldKnownErrors(P).length, 0);
  const r = cp.spawnSync(process.execPath, [path.join(ROOT, "hooks", "post-tool.js")], { input: JSON.stringify({ session_id: "s1", hook_event_name: "PostToolUseFailure", tool_name: "Bash", error: "Error: ECONNREFUSED connect to the database at 127.0.0.1:5432" }), encoding: "utf8", env: { ...process.env, HIPPO_HOME: v, CLAUDE_BIN: "/nonexistent/claude" } });
  assert.match(r.stdout, /start the database first/);
  assert.ok(L.readJsonl(P.access).some((a) => a.tool === "known-error" && a.key && !a.via), "the hook logs the key");
});
