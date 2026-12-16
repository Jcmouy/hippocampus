"use strict";
// 0.8.4: a hint cut for lack of room is not marked as shown, a rejected known error is not proposed again,
// doctor checks the prompt hook, and another assistant's memory_find lists dead ends, loops and known errors.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const L = require("../src/lib");
const { ROOT, freshVault } = require("./helpers");

const hippo = (v, ...args) => cp.spawnSync(process.execPath, [path.join(ROOT, "bin", "hippo.js"), ...args, "--vault", v], { encoding: "utf8", env: { ...process.env, CLAUDE_BIN: "/nonexistent/claude" } });
const hook = (script, v, input) => cp.spawnSync(process.execPath, [path.join(ROOT, "hooks", script), "--vault", v], { input: JSON.stringify(input), encoding: "utf8", env: { ...process.env, HIPPO_SLEEP: "" } });

function crowded() {
  const v = freshVault(); const P = L.paths(v);
  require("../src/errors").add(P, "connect ECONNREFUSED 127.0.0.1:5432 while starting the api server", "start the database container first with docker compose up -d db, then wait for the healthcheck before running migrations");
  require("../src/deadends").add(P, "connect the api server to a database on a network share", "postgres refuses data directories on SMB shares, locking fails", "api");
  fs.appendFileSync(P.loops, "- [ ] 2026-12-01 (api) move the api server database config to env vars before release @when:database\n");
  return { v, P };
}
const PROMPT = "the api server fails with Error: connect ECONNREFUSED 127.0.0.1:5432 while starting the api server when I connect the database on a network share";

test("hintLines marks a line shown only when it fits, and shortens only the first", () => {
  const v = freshVault(); const P = L.paths(v);
  const h = L.hintLines(P, "b1", 40, "Header:");
  assert.ok(h.add("a", "- " + "x".repeat(300)), "a long first line is shortened");
  assert.ok(h.lines[0].endsWith("..."));
  assert.ok(!h.add("b", "- short one"), "no room left");
  assert.ok(L.seenOnce(P, "b1", "b"), "the line left out was not marked as shown");
  assert.ok(!L.seenOnce(P, "b1", "a"));
  assert.ok(h.text().length <= 40 * 4 + 1);
});

test("at a crowded prompt the known error's fix comes first, and what did not fit can still show later", () => {
  const { v, P } = crowded();
  const out = hook("prompt-hint.js", v, { session_id: "c1", cwd: "/x/api", prompt: PROMPT }).stdout;
  assert.match(out, /fix that worked before: start the database container/);
  assert.doesNotMatch(out, /cut to the token budget/);
  const shown = L.readJsonl(P.access).map((a) => a.tool);
  assert.ok(shown.includes("known-error"));
  // the dead end did not fit: it was neither logged nor marked, so the command still brings it up
  assert.doesNotMatch(out, /network share/, "no room for the dead end at this budget");
  assert.ok(!shown.includes("dead-end"), "not logged as shown");
  const cmd = hook("pre-tool.js", v, { session_id: "c1", cwd: "/x/api", tool_name: "Bash", tool_input: { command: "connect the api server to a database on a network share" } }).stdout;
  assert.match(cmd, /network share/);
  // the fix was shown at the prompt, so a failing command does not repeat it
  assert.strictEqual(hook("post-tool.js", v, { session_id: "c1", hook_event_name: "PostToolUseFailure", tool_name: "Bash", error: "Error: connect ECONNREFUSED 127.0.0.1:5432 while starting the api server" }).stdout, "");
});

test("sleep does not propose a known error the user rejected", () => {
  const v = freshVault(); const P = L.paths(v);
  const sleep = require("../src/sleep");
  const tr = { session: "e84e0001aaaa", cwd: "/w", start: "2026-12-16T10:00:00Z", turns: [] };
  const ke = [{ error: "npm ERR! code ERESOLVE unable to resolve dependency tree", fix: "pin react to 18" }];
  assert.strictEqual(sleep.writeOutputs(P, tr, { title: "Fix build", summary: "s", known_errors: ke }).errors, 1);
  const c = require("../src/candidates").all(P).find((x) => x.kind === "known-error");
  assert.strictEqual(hippo(v, "candidates", "reject", c.id, "--note", "too specific").status, 0);
  const r = sleep.writeOutputs(P, { ...tr, session: "e84e0002bbbb" }, { title: "Fix build again", summary: "s", known_errors: ke });
  assert.strictEqual(r.errors, 0, "a rejected known error is not proposed again");
});

test("memory_find lists matching dead ends, open loops and known errors after the pages", () => {
  const { P } = crowded();
  const out = require("../src/mcp").call(P, "memory_find", { query: "api server database" });
  assert.match(out, /dead end: connect the api server/);
  assert.match(out, /open loop: .*env vars/);
  assert.match(out, /known error: connect ECONNREFUSED/);
});

test("doctor checks the prompt hook on a manual install", () => {
  assert.match(fs.readFileSync(path.join(ROOT, "src", "doctor.js"), "utf8"), /prompt-hint\.js registered/);
});
