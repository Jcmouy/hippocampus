"use strict";
// 0.8.8: other assistants get the open loops in the cue's order and capped, and a tie goes to the newest loop.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const L = require("../src/lib");
const { freshVault } = require("./helpers");

const day = (n) => `2026-11-${String(n).padStart(2, "0")}`;

test("memory_open_loops lists the context's loops first, then newest first, 15 at most unless limit says otherwise", () => {
  const v = freshVault(); const P = L.paths(v);
  const lines = [];
  for (let n = 1; n <= 20; n++) lines.push(`${day(n)} (web) web task number ${n}`);
  lines.push(`${day(2)} (api) old api task`, `${day(3)} deploy the api @when:api`);
  fs.writeFileSync(P.loops, "# Open loops\n\n" + lines.map((l) => `- [ ] ${l}\n`).join("")); // no example loop
  const { call } = require("../src/mcp");
  const all = call(P, "memory_open_loops", {}).split("\n");
  assert.match(all[0], /web task number 20$/, "newest first");
  assert.strictEqual(all.filter((l) => l.startsWith("- ")).length, 15);
  assert.match(all[all.length - 1], /and \d+ more in open-loops\.md/);
  const api = call(P, "memory_open_loops", { context: "/w/api" }).split("\n");
  assert.strictEqual(api[0], "Apply now (their trigger matches the context):");
  assert.match(api[1], /deploy the api/);
  assert.strictEqual(api[3], "Other open loops:");
  assert.match(api[4], /old api task/, "a loop tagged with the project comes before newer ones");
  const every = call(P, "memory_open_loops", { limit: 0 });
  assert.strictEqual(every.split("\n").filter((l) => l.startsWith("- ")).length, 22);
  assert.doesNotMatch(every, /more in open-loops\.md/);
});

test("a tie goes to the newest loop in hippo find and in the loops sleep shows the model", () => {
  const v = freshVault(); const P = L.paths(v);
  fs.appendFileSync(P.loops, [1, 2, 3, 4, 5].map((n) => `- [ ] ${day(n)} (api) rotate the billing webhook secret, round ${n}\n`).join(""));
  const hits = require("../src/find").lineHits(P, ["billing", "webhook"]);
  assert.deepStrictEqual(hits.loops.map((x) => x.text.match(/round (\d)/)[1]), ["5", "4", "3"]);
  const tr = { session: "abcd0001xxxx", cwd: "/w/api", start: "2026-12-16T10:00:00Z", turns: [{ role: "U", text: "the billing webhook secret needs rotating" }] };
  const rel = require("../src/sleep").relatedLoops(P, tr, 2);
  assert.deepStrictEqual(rel.map((x) => x.line.match(/round (\d)/)[1]), ["5", "4"]);
});
