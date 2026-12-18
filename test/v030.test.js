"use strict";
// Tests for 0.3.0: lesson reinforcement, private text, token meter (bench), size alarm.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const L = require("../src/lib");
const { freshVault, tmp } = require("./helpers");
const ROOT = path.resolve(__dirname, "..");

const page = (type, title, tldr, body, date = "2026-12-01") => `---
title: ${title}
type: ${type}
status: verified
confidence: medium
created: ${date}
updated: ${date}
${["decision", "lesson"].includes(type) ? "" : "sources: [https://example.org]\n"}tags: [demo]
tldr: ${tldr}
---
${body}
`;
function addPage(v, dir, name, ...a) {
  fs.mkdirSync(path.join(v, "wiki", dir), { recursive: true });
  fs.writeFileSync(path.join(v, "wiki", dir, `${name}.md`), page(...a));
  fs.appendFileSync(path.join(v, "wiki", "index.md"), `- [[${name}]] - ${a[2]} (verified)\n`);
}
const daysAgo = (n) => L.dayOf(Date.now() - n * 864e5);

test("private text never reaches the transcript reader, sleep input or the episode", () => {
  const file = path.join(tmp(), "s.jsonl");
  const lines = [
    { type: "user", sessionId: "priv0001", cwd: "/w", timestamp: "2026-12-15T10:00:00Z", message: { content: "deploy the app <private>my salary is 99999</private> today" } },
    { type: "assistant", timestamp: "2026-12-15T10:00:01Z", message: { content: [{ type: "text", text: "Done. <PRIVATE>note about family" }] } },
    { type: "user", timestamp: "2026-12-15T10:00:02Z", message: { content: "thanks <private >a\nmultiline secret</ private> bye" } },
  ];
  fs.writeFileSync(file, lines.map((l) => JSON.stringify(l)).join("\n"));
  const tr = L.readTranscript(file);
  const all = tr.turns.map((t) => t.text).join("\n");
  assert.doesNotMatch(all, /salary|99999|family|multiline secret/);
  assert.match(all, /deploy the app \[private\] today/);
  const body = require("../src/sleep").buildInput(tr, L.config().sleep);
  assert.doesNotMatch(body, /salary|family/);
  const P = L.paths(freshVault());
  assert.doesNotMatch(require("../src/mcp").call(P, "memory_read_page", { name: "how-this-vault-works" }), /<private>/i);
});

test("sessions that apply a lesson reinforce it; unknown lessons are ignored; confirmed lessons rank higher", () => {
  const v = freshVault();
  const P = L.paths(v);
  addPage(v, "lessons", "lesson-run-migrations-first", "lesson", "Run migrations first", "Run database migrations before deploying the app.", "Deploy order: migrations, then app.");
  addPage(v, "lessons", "lesson-migrations-need-backup", "lesson", "Back up before migrations", "Take a database backup before migrations run.", "Backup, then migrations.");
  const sleep = require("../src/sleep");
  const tr = { session: "c0ffee0012345678", cwd: "/tmp/p", start: "2026-12-15T10:00:00Z", end: "2026-12-15T11:00:00Z", turns: [
    { role: "U", text: "run the database migrations before deploying the app" },
    { role: "U", text: "migrations done, now deploy the app" },
  ] };
  const shown = sleep.relatedLessons(P, tr, 3);
  assert.ok(shown.some((l) => l.name === "lesson-run-migrations-first"));
  assert.match(sleep.PROMPT(tr, "b", [], shown), /<vault_lessons>[\s\S]*lesson-run-migrations-first[\s\S]*<\/vault_lessons>$/);
  const res = sleep.writeOutputs(P, tr, { title: "Deploy", summary: "s", reinforced: [
    { lesson: "lesson-run-migrations-first", evidence: "user ran migrations before deploy" },
    { lesson: "lesson-made-up", evidence: "x" },
  ] }, [], shown);
  assert.strictEqual(res.confirmed, 1);
  const st = L.readStrength(P).lessons;
  assert.strictEqual(st["lesson-run-migrations-first"].hits, 1);
  assert.strictEqual(st["lesson-run-migrations-first"].last, L.dayOf("2026-12-15T11:00:00Z"), "the session's local day");
  assert.ok(!st["lesson-made-up"]);
  const page = fs.readFileSync(path.join(v, "wiki", "lessons", "lesson-run-migrations-first.md"), "utf8");
  assert.doesNotMatch(page, /hits/, "the lesson page itself is not edited");
  const r = require("../src/find").search(P, ["migrations"]);
  assert.strictEqual(r[0].name, "lesson-run-migrations-first", "the confirmed lesson ranks first");
});

test("unconfirmed old lessons are archived by sleep, reversibly, and the cue mentions it once", () => {
  const v = freshVault();
  const P = L.paths(v);
  addPage(v, "lessons", "lesson-old-unused", "lesson", "Old unused", "Never confirmed.", "x", daysAgo(200));
  addPage(v, "lessons", "lesson-old-confirmed", "lesson", "Old confirmed", "Confirmed lately.", "x", daysAgo(200));
  addPage(v, "lessons", "lesson-new", "lesson", "New", "Too new to judge.", "x", daysAgo(10));
  addPage(v, "concepts", "old-concept", "concept", "Old concept", "Not a lesson.", "x\n## Counter-arguments & gaps\nnone", daysAgo(200));
  L.reinforce(P, "lesson-old-confirmed", new Date(Date.now() - 5 * 864e5).toISOString());
  const decay = require("../src/decay");
  assert.ok(decay.report(P).some((r) => r.name === "lesson-old-unused" && r.reasons.some((x) => /not confirmed/.test(x))));
  assert.deepStrictEqual(decay.autoArchiveLessons(P), ["lesson-old-unused"]);
  assert.ok(fs.existsSync(path.join(v, "wiki", "archive", "lesson-old-unused.md")));
  assert.ok(fs.existsSync(path.join(v, "wiki", "concepts", "old-concept.md")), "only lessons are auto-archived");
  assert.match(fs.readFileSync(path.join(v, "wiki", "log.md"), "utf8"), /archive \| lesson-old-unused\nMoved to wiki\/archive\/.*Automatic/);
  assert.match(require("../src/cue").build(P, v), /Lessons archived for lack of confirmation: lesson-old-unused/);
  assert.deepStrictEqual(require("../src/lint").lint(P).errors, []);
  decay.run(["--vault", v, "--restore", "lesson-old-unused"]);
  assert.ok(fs.existsSync(path.join(v, "wiki", "lessons", "lesson-old-unused.md")));
  assert.deepStrictEqual(decay.autoArchiveLessons(P), [], "a restored lesson gets a fresh period");
  assert.doesNotMatch(require("../src/cue").build(P, v), /archived for lack/);
  fs.writeFileSync(P.config, JSON.stringify({ lessons: { autoArchive: false, archiveDays: 1 } }));
  assert.deepStrictEqual(decay.autoArchiveLessons(P), []);
});

test("size alarm warns about oversized pages and a wiki bigger than its sources", () => {
  const v = freshVault();
  const P = L.paths(v);
  const lint = require("../src/lint");
  addPage(v, "concepts", "huge", "concept", "Huge", "Too long.", "word ".repeat(4000) + "\n## Counter-arguments & gaps\nnone");
  assert.ok(lint.lint(P).warnings.some((w) => /huge\.md: page is ~\d+ tokens \(limit 3000\)/.test(w)));
  assert.ok(!lint.lint(P).warnings.some((w) => /its sources in raw/.test(w)), "no ratio warning without raw sources");
  fs.writeFileSync(path.join(v, "raw", "note.md"), "small source");
  fs.writeFileSync(P.config, JSON.stringify({ size: { minWikiTokens: 100 } }));
  assert.ok(lint.lint(P).warnings.some((w) => /x its sources in raw/.test(w)));
  fs.writeFileSync(path.join(v, "raw", "big.md"), "text ".repeat(30000));
  assert.ok(!lint.lint(P).warnings.some((w) => /x its sources in raw/.test(w)));
  const m = require("../src/metrics").collect(P);
  assert.ok(m.size.wikiToRaw > 0 && m.size.wikiToRaw < 1);
});

test("bench measures tokens and retrieval without calling a model", () => {
  const v = freshVault();
  const P = L.paths(v);
  for (let i = 0; i < 25; i++) addPage(v, "concepts", `filler-${i}`, "concept", `Filler ${i}`, `Unrelated topic number ${i}.`, "lorem ipsum dolor ".repeat(80) + "\n## Counter-arguments & gaps\nnone");
  addPage(v, "decisions", "hosting-choice", "decision", "Hosting choice", "We host the API on Cloud Run.", "Cloud Run, region southamerica-east1, because of latency.");
  fs.appendFileSync(path.join(v, "wiki", "syntheses", "golden-questions.md"), "- Q: Where is the API hosted? | page: hosting-choice | expect: cloud run; southamerica-east1\n");
  const env = { ...process.env, CLAUDE_BIN: path.join(tmp(), "no-such-claude") };
  const r = cp.spawnSync(process.execPath, [path.join(ROOT, "bin", "hippo.js"), "bench", "--vault", v, "--json"], { encoding: "utf8", env });
  assert.strictEqual(r.status, 0, r.stderr);
  const m = JSON.parse(r.stdout);
  assert.strictEqual(m.questions, 3);
  const q = m.rows.find((x) => x.page === "hosting-choice");
  assert.strictEqual(q.rank, 1);
  assert.strictEqual(q.found, 2);
  assert.ok(q.memory < q.all / 3, `memory route (${q.memory}) should be far below reading everything (${q.all})`);
  assert.strictEqual(m.live, null);
});

test("bench --live asks the model with and without memory and counts toward the daily budget", { skip: process.platform === "win32" }, () => {
  const v = freshVault();
  const P = L.paths(v);
  const dir = tmp();
  const fake = path.join(dir, "claude");
  fs.writeFileSync(fake, `#!/usr/bin/env node
const p = require("fs").readFileSync(0, "utf8");
const result = p.includes("<notes>") ? "They are stored in episodes/ and lessons say check the current state." : "I do not know.";
console.log(JSON.stringify({ result, total_cost_usd: 0.001, usage: { input_tokens: 50, output_tokens: 10 } }));
`);
  fs.chmodSync(fake, 0o755);
  const r = cp.spawnSync(process.execPath, [path.join(ROOT, "bin", "hippo.js"), "bench", "--vault", v, "--live", "--max", "1", "--json"], { encoding: "utf8", env: { ...process.env, CLAUDE_BIN: fake } });
  assert.strictEqual(r.status, 0, r.stderr);
  const m = JSON.parse(r.stdout);
  assert.strictEqual(m.live.length, 1);
  assert.strictEqual(m.live[0].with.ok, 1);
  assert.strictEqual(m.live[0].without.ok, 0);
  const st = JSON.parse(fs.readFileSync(P.sleepState, "utf8"));
  assert.ok(Math.abs(st.days[L.today()].usd - 0.002) < 1e-9);
});

test("headless runs started by sleep or bench get no memory cue", () => {
  const v = freshVault();
  const r = cp.spawnSync(process.execPath, [path.join(ROOT, "hooks", "session-start.js"), "--vault", v], { input: JSON.stringify({ source: "resume" }), encoding: "utf8", env: { ...process.env, HIPPO_SLEEP: "1" } });
  assert.strictEqual(r.stdout, "");
});
