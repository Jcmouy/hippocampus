"use strict";
// 0.8.5: sleep does not queue what an earlier session already queued or what is already done, proposes at most
// three loops, and a dead end found by search counts as in use for decay.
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
const kinds = (P, k) => require("../src/candidates").all(P).filter((c) => c.kind.split("/")[0] === k);

test("a loop, lesson, dead end or known error already waiting for review is not queued again", () => {
  const v = freshVault(); const P = L.paths(v);
  const out = {
    title: "a", summary: "s",
    open_loops: ["add retry to the webhook handler"],
    lessons: [{ title: "Run migrations before tests", text: "The test database needs the latest migrations or the suite fails on missing tables.", kind: "process" }],
    dead_ends: [{ tried: "poll the status endpoint every second", why: "rate limited after 60 calls" }],
    known_errors: [{ error: "npm ERR! code ERESOLVE unable to resolve dependency tree", fix: "pin react to 18" }],
  };
  const r1 = sleep().writeOutputs(P, tr("aaaa0001xxxx"), out);
  assert.deepStrictEqual([r1.loops, r1.errors, r1.deadEnds], [1, 1, 1]);
  const again = { ...out, title: "b", open_loops: ["add retries to the webhook handler"] };
  const r2 = sleep().writeOutputs(P, tr("aaaa0002xxxx"), again);
  assert.deepStrictEqual([r2.loops, r2.errors, r2.deadEnds], [0, 0, 0]);
  assert.strictEqual(kinds(P, "open-loop").length, 1);
  assert.strictEqual(kinds(P, "lesson").length, 1);
  // once the first is decided, a new session may propose it again (a rejection still blocks it, an accept lists it)
  const c = kinds(P, "open-loop")[0];
  assert.strictEqual(hippo(v, "candidates", "accept", c.id).status, 0);
  assert.strictEqual(sleep().writeOutputs(P, tr("aaaa0003xxxx"), { ...again, open_loops: ["Add retry to the webhook handler."] }).loops, 0, "now it is an open loop");
});

test("a loop already done is not proposed again, and at most three loops per session", () => {
  const v = freshVault(); const P = L.paths(v);
  fs.appendFileSync(P.loops, `- [x] ${L.today()} (api) rotate the api key done ${L.today()}\n`);
  assert.strictEqual(sleep().writeOutputs(P, tr("bbbb0001xxxx"), { title: "c", summary: "s", open_loops: ["rotate the api key"] }).loops, 0);
  const many = ["write the release notes for billing", "update the staging database schema", "ask the designer for the logo files", "renew the domain certificate soon", "migrate the cron jobs to the scheduler"];
  assert.strictEqual(sleep().writeOutputs(P, tr("bbbb0002xxxx"), { title: "d", summary: "s", open_loops: many }).loops, 3);
  assert.match(sleep().PROMPT({ session: "x", cwd: "/w", turns: [] }, ""), /never for the upkeep of this memory itself/);
});

test("a dead end found with find or memory_find counts as in use for decay", () => {
  const v = freshVault(); const P = L.paths(v);
  require("../src/deadends").add(P, "scrape the listing page with fetch", "the page renders client side", "api", "2025-01-01");
  assert.strictEqual(require("../src/decay").oldDeadEnds(P).length, 1);
  assert.match(hippo(v, "find", "scrape", "listing").stdout, /dead end/);
  assert.strictEqual(require("../src/decay").oldDeadEnds(P).length, 0);
  const acc = L.readJsonl(P.access).filter((a) => a.tool === "dead-end");
  assert.strictEqual(acc[0].via, "find", "not counted as a hook hint");
  require("../src/mcp").call(P, "memory_find", { query: "scrape listing" });
  assert.ok(L.readJsonl(P.access).some((a) => a.tool === "dead-end" && a.via === "mcp"));
});
