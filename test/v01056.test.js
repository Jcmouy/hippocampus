"use strict";
// 0.10.56: a deadline said in a session reminds before and after review, a preference accepted the usual way shows,
// the learning step sees the preferences so a changed one gives way, a duplicate's rejection does not block the
// request, and a session that failed is not counted as waiting for the daily cap.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const L = require("../src/lib");
const { ROOT, tmp, freshVault } = require("./helpers");

function fakeClaude(dir, out) {
  const js = path.join(dir, `fake-${Math.random().toString(36).slice(2)}.js`);
  fs.writeFileSync(js, `#!/usr/bin/env node\nprocess.stdin.resume();process.stdin.on("data",()=>{});process.stdin.on("end",()=>{process.stdout.write(${JSON.stringify(JSON.stringify(out))});process.exit(0);});\n`);
  if (process.platform !== "win32") { fs.chmodSync(js, 0o755); return js; }
  const cmd = js.replace(/\.js$/, ".cmd");
  fs.writeFileSync(cmd, `@"${process.execPath}" "${js}" %*\r\n`);
  return cmd;
}
function session(home, id, cwd) {
  const dir = path.join(home, "projects", cwd.replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(dir, { recursive: true });
  let t = Date.now() - 3 * 3600e3;
  const ts = () => new Date((t += 1000)).toISOString(), lines = [];
  for (const u of ["Redact\u00e1 la contestaci\u00f3n", "Record\u00e1me que el plazo vence el viernes", "Agreg\u00e1 la fecha", "Gracias"]) {
    lines.push({ type: "user", sessionId: id, cwd, timestamp: ts(), message: { content: u } });
    lines.push({ type: "assistant", timestamp: ts(), message: { content: [{ type: "text", text: "Listo." }] } });
  }
  const f = path.join(dir, `${id}.jsonl`);
  fs.writeFileSync(f, lines.map((x) => JSON.stringify(x)).join("\n") + "\n");
  const old = new Date(Date.now() - 2 * 3600e3);
  fs.utimesSync(f, old, old);
}
const answer = (extra) => ({ result: JSON.stringify({ title: "Contestaci\u00f3n", ask: "", summary: "s", topics: [], what_happened: ["x"], decisions: [], open_loops: [], lessons: [], wiki_proposals: [], corrections: [], reinforced: [], known_errors: [], dead_ends: [], loop_updates: [], violated: [], contradicted: [], ...extra }), total_cost_usd: 0.01 });
const run = (args, env) => cp.spawnSync(process.execPath, [path.join(ROOT, "bin", "hippo.js"), ...args], { encoding: "utf8", env: { ...process.env, ...env } });
const inDays = (n) => new Date(Date.parse(L.today() + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const lesson = (P, name, tldr, tags = "escritos") => fs.writeFileSync(path.join(P.wiki, "lessons", `${name}.md`), `---\ntitle: ${name}\ntype: lesson\nstatus: verified\nconfidence: high\ncreated: 2026-12-30\nupdated: 2026-12-30\ntags: [${tags}]\ntldr: ${tldr}\n---\nTexto.\n`);

test("a deadline from a session keeps its day, is in the start note while it waits for review, and stays due once kept", () => {
  const v = freshVault(), home = tmp(), proj = path.join(tmp(), "estudio");
  fs.writeFileSync(path.join(v, "open-loops.md"), "# Open loops\n");
  const out = answer({ open_loops: [`Presentar la contestaci\u00f3n antes del viernes @due:${inDays(9)}`, "Llamar al perito @due:2031-01-01", "Pedir el expediente @due:2027-13-01"] });
  const env = { CLAUDE_CONFIG_DIR: home, CLAUDE_BIN: fakeClaude(home, out) };
  session(home, "aaaa0001", proj);
  run(["sleep", "--session", "aaaa0001", "--vault", v], env);
  const cand = fs.readFileSync(path.join(v, "inbox", "auto", fs.readdirSync(path.join(v, "inbox", "auto")).find((f) => f.includes("aaaa0001"))), "utf8");
  assert.ok(cand.includes(`Presentar la contestaci\u00f3n antes del viernes @due:${inDays(9)}`), "a real day keeps its tag");
  assert.match(cand, /Llamar al perito\n/, "a day years away loses the tag");
  assert.match(cand, /Pedir el expediente\n/, "a day that does not exist loses the tag");
  const P = L.paths(v), cue = require("../src/cue").build(P, proj);
  assert.match(cue, /To-dos with a date from recent sessions, not yet confirmed \(ask the user once whether to keep each; on a yes: hippo candidates accept <id>\):\n {2}- \[due in 9 days\] Presentar la contestaci\u00f3n antes del viernes \(aaaa0001-C\d\)/);
  assert.doesNotMatch(cue, /Llamar al perito/, "only a day within 14 days");
  const id = cue.match(/\((aaaa0001-C\d)\)/)[1];
  run(["candidates", "accept", id, "--vault", v], env);
  const after = require("../src/cue").build(P, proj);
  assert.doesNotMatch(after, /not yet confirmed/);
  assert.match(after, /\[due in 9 days\] 20\d\d-\d\d-\d\d \(estudio\) Presentar la contestaci\u00f3n antes del viernes/, "kept: a to-do with its due day");
  const p = require("../src/sleep").PROMPT({ session: "x", cwd: "/x", start: "2026-12-30T10:00:00Z" }, "U: hola");
  assert.ok(p.includes(`Session date: ${L.dayOf("2026-12-30T10:00:00Z")}`), "the day on this computer's clock");
  assert.match(p, /end its text with @due:YYYY-MM-DD/);
});

test("a preference accepted without naming its page shows once the page says the same, and the learning step always sees it", () => {
  const v = freshVault(), P = L.paths(v);
  fs.mkdirSync(P.auto, { recursive: true });
  fs.writeFileSync(path.join(P.auto, "2026-12-30-bbbb0001.md"), "---\nstatus: candidate\nsession: bbbb0001\ncreated: 2026-12-30\n---\n# Candidates\n\n### bbbb0001-C1 [lesson/preference] Tratar al juez de usted\nEn los escritos tratar siempre al juez de usted y usar f\u00f3rmulas formales.\n");
  L.appendJsonl(P.decisions, { id: "bbbb0001-C1", decision: "accepted", kind: "lesson/preference", ts: new Date().toISOString() });
  lesson(P, "trato-formal", "En los escritos tratar siempre al juez de usted y usar f\u00f3rmulas formales.");
  lesson(P, "otra", "Guardar los borradores en la carpeta del cliente.");
  const names = require("../src/cue").preferences(P).map((p) => p.name);
  assert.deepStrictEqual(names, ["trato-formal"], "the page that says the same, not every lesson");
  // A session about something else still shows it to the learning step.
  const shown = require("../src/sleep").relatedLessons(P, { turns: [{ role: "U", text: "calcular la liquidaci\u00f3n de un despido" }], cwd: "/x" }, 3).map((x) => x.name);
  assert.ok(shown.includes("trato-formal"));
  // Shown wrong more often than confirmed: it leaves the start note and waits for the review.
  L.lessonEvent(P, "trato-formal", "wrong");
  assert.deepStrictEqual(require("../src/cue").preferences(P), []);
  L.lessonEvent(P, "trato-formal", "hits"); L.lessonEvent(P, "trato-formal", "hits");
  assert.deepStrictEqual(require("../src/cue").preferences(P).map((p) => p.name), ["trato-formal"]);
});

test("a proposal rejected only as a duplicate does not block the request, and a failed session no longer waits for the cap", () => {
  const v = freshVault(), P = L.paths(v), A = require("../src/asks");
  fs.mkdirSync(P.auto, { recursive: true });
  fs.writeFileSync(path.join(P.auto, "2026-12-30-cccc0001.md"), "---\nstatus: candidate\nsession: cccc0001\ncreated: 2026-12-30\n---\n# Candidates\n\n### cccc0001-C1 [wiki-page/procedure] redactar una demanda\nAsked in 2 sessions.\n");
  L.appendJsonl(P.decisions, { id: "cccc0001-C1", decision: "rejected", note: "duplicate", kind: "wiki-page/procedure", ts: new Date().toISOString() });
  assert.strictEqual(A.proposal(P, "redactar una demanda"), "");
  L.appendJsonl(P.decisions, { id: "cccc0001-C1", decision: "rejected", note: "no", kind: "wiki-page/procedure", ts: new Date().toISOString() });
  assert.strictEqual(A.proposal(P, "redactar una demanda"), "rejected");
  // A session held back by the cap that then fails is a failure to retry, not a session waiting for the cap.
  const home = tmp(), proj = path.join(tmp(), "estudio"), bad = { result: "not json", total_cost_usd: 0.01 };
  session(home, "dddd0001", proj);
  fs.writeFileSync(P.sleepState, JSON.stringify({ processed: {}, days: {}, capped: { dddd0001: new Date().toISOString() } }));
  run(["sleep", "--session", "dddd0001", "--vault", v], { CLAUDE_CONFIG_DIR: home, CLAUDE_BIN: fakeClaude(home, bad) });
  assert.strictEqual(require("../src/sleep").backlog(P).capped.length, 0);
});
