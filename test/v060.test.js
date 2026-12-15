"use strict";
// Tests for 0.6.0: the contradiction detector reads Spanish and Portuguese notes too.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const L = require("../src/lib");
const { freshVault } = require("./helpers");
const C = require("../src/conflicts");

function page(v, folder, name, fm, body) {
  const head = Object.entries({ type: "concept", status: "draft", confidence: "medium", created: "2026-01-01", sources: "[raw/x.md]", tldr: "x", ...fm }).map(([k, val]) => `${k}: ${val}`).join("\n");
  fs.writeFileSync(path.join(v, "wiki", folder, `${name}.md`), `---\ntitle: ${fm.title || name}\n${head}\n---\n${body}\n`);
}
function pair(a, b) {
  const v = freshVault();
  page(v, "entities", "postgres", { title: "Postgres", type: "entity", updated: "2026-02-01" }, a);
  page(v, "decisions", "db-setup", { title: "DB setup", type: "decision", updated: "2026-03-01" }, b);
  return C.find(L.paths(v));
}

test("a port written in Spanish is compared with the same port written in English", () => {
  const f = pair("Postgres port 5432.", "El puerto de [[postgres]] es 5433.");
  assert.strictEqual(f.length, 1);
  assert.match(`${f[0].subject} / ${f[0].attribute}`, /postgres \/ port/);
  assert.deepStrictEqual(pair("Postgres port 5432.", "El puerto de [[postgres]] es 5432."), []);
});

test("Portuguese works the same way, and accents do not matter", () => {
  assert.strictEqual(pair("Postgres version 16.", "A vers\u00E3o do [[postgres]] \u00E9 15.").length, 1);
  assert.strictEqual(pair("Postgres versi\u00F3n 16.", "La version de [[postgres]] es 15.").length, 1);
});

test("Spanish units are converted before comparing: 30 segundos is 30 s, and 45 s is different", () => {
  assert.strictEqual(pair("Postgres timeout 45s.", "La espera de [[postgres]] es de 30 segundos.").length, 1);
  assert.deepStrictEqual(pair("Postgres timeout 30s.", "La espera de [[postgres]] es de 30 segundos."), []);
  assert.deepStrictEqual(pair("Postgres backups use 1.5 GB.", "Los backups de [[postgres]] usan 1,5 GB."), []);
});

test("dates written in different languages and formats are the same date", () => {
  assert.deepStrictEqual(pair("Postgres upgrade deadline 2026-12-15.", "El plazo de [[postgres]] vence el 15 de diciembre de 2026."), []);
  assert.strictEqual(pair("Postgres upgrade deadline 2026-12-20.", "El plazo de [[postgres]] vence el 15 de diciembre de 2026.").length, 1);
  assert.deepStrictEqual(pair("Postgres upgrade deadline Dec 15, 2026.", "O prazo do [[postgres]] vence em 15 de dezembro de 2026."), []);
});

test("sentences about the past, numbered steps and other currencies are not reported", () => {
  assert.deepStrictEqual(pair("Postgres version 16.", "Antes us\u00E1bamos la versi\u00F3n 14 de [[postgres]]."), []);
  assert.deepStrictEqual(pair("Postgres version 16.", "Migramos [[postgres]] de 14 a 16."), []);
  assert.deepStrictEqual(pair("Postgres is in plan tarea 5.5.", "[[postgres]] queda en la tarea 5.4."), []);
  assert.deepStrictEqual(pair("Postgres hosting costs $20.", "El hosting de [[postgres]] cuesta 20 euros."), []);
});

test("numbers with a decimal comma or thousands separators are read as written", () => {
  const n = (t) => C.values(t).map((x) => [x.kind, x.norm]);
  assert.deepStrictEqual(n("1,5 GB"), n("1.5 GB"));
  assert.deepStrictEqual(n("$1,200"), [["money-usd", "1200"]]);
  assert.deepStrictEqual(n("$1.200"), [["money-usd", "1200"]]);
  assert.deepStrictEqual(n("1.234,5 km"), [["distance", "1234500"]]);
});

test("the conflicts module has no non-ASCII characters in its source", () => {
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname, "..", "src", "conflicts.js"), "utf8"), /[^\x00-\x7F]/);
});

// ---- review in one answer ----
const cp = require("child_process");
const { tmp, ROOT } = require("./helpers");
const NO_CLAUDE = { ...process.env, CLAUDE_BIN: path.join(tmp(), "no-such-claude") };
const hippo = (args) => cp.spawnSync(process.execPath, [path.join(ROOT, "bin", "hippo.js"), ...args], { encoding: "utf8", env: NO_CLAUDE });
function queue(date) {
  const v = freshVault();
  const P = L.paths(v);
  fs.mkdirSync(P.auto, { recursive: true });
  fs.writeFileSync(path.join(P.auto, `${date}-abc.md`), ["a1", "a2", "a3"].map((id) => `### ${id} [lesson] Lesson ${id}\nbody of ${id}\n`).join("\n"));
  return { v, P };
}
const daysAgo = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);

test("candidates accept and reject take several ids, and a long note does not become ids", () => {
  const { v, P } = queue(daysAgo(1));
  const r = hippo(["candidates", "reject", "a1", "a2", "--vault", v, "--note", "too vague to keep"]);
  assert.strictEqual(r.status, 0, r.stderr);
  const d = L.readJsonl(P.decisions);
  assert.deepStrictEqual(d.map((x) => [x.id, x.decision, x.note]), [["a1", "rejected", "too vague to keep"], ["a2", "rejected", "too vague to keep"]]);
  assert.match(hippo(["candidates", "list", "--vault", v]).stdout, /^1 pending/);
});

test("a batch with an unknown or already decided id records nothing", () => {
  const { v, P } = queue(daysAgo(1));
  assert.strictEqual(hippo(["candidates", "accept", "a1", "nope", "--vault", v]).status, 1);
  assert.strictEqual(L.readJsonl(P.decisions).length, 0);
  hippo(["candidates", "accept", "a1", "--vault", v]);
  const r = hippo(["candidates", "reject", "a1", "a2", "--vault", v]);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /already decided: a1/);
  assert.strictEqual(L.readJsonl(P.decisions).length, 1);
  assert.strictEqual(hippo(["candidates", "accept", "a2", "a3", "--page", "x", "--vault", v]).status, 2, "--page goes with one id");
  assert.strictEqual(hippo(["candidates", "accept", "--vault", v]).status, 2);
});

test("the cue asks for a review once candidates have waited a week, and says how old the queue is", () => {
  const cue = (v) => require("../src/cue").build(L.paths(v), "/x");
  const fresh = queue(daysAgo(2)), old = queue(daysAgo(9));
  assert.match(cue(fresh.v), /review: 3 \(the user can say "\/brain inbox"\)/);
  assert.match(cue(old.v), /3, the oldest from 9 days ago.*offer a quick review/);
  fs.writeFileSync(path.join(old.v, ".hippocampus.json"), '{"review":{"nudgeDays":0}}');
  assert.doesNotMatch(cue(old.v), /offer a quick review/, "0 turns the nudge off");
  assert.match(hippo(["candidates", "list", "--vault", old.v]).stdout, /the oldest from 9 day/);
});
