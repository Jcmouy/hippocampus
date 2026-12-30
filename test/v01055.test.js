"use strict";
// 0.10.55: the system learns from what the user says: a "no" to a short repeated request sticks, accepted preferences
// are in every start note, the learning step fits work that is not code, sessions held back by the daily limit are
// named and caught up first, and the installer can add "Open Claude here" to folders.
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
function session(home, id, cwd, ageH = 3) {
  const dir = path.join(home, "projects", cwd.replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(dir, { recursive: true });
  let t = Date.now() - ageH * 3600e3;
  const ts = () => new Date((t += 1000)).toISOString(), lines = [];
  for (const u of ["Redact\u00e1 una demanda laboral", "Cambi\u00e1 el segundo p\u00e1rrafo", "Agreg\u00e1 la fecha", "Gracias"]) {
    lines.push({ type: "user", sessionId: id, cwd, timestamp: ts(), message: { content: u } });
    lines.push({ type: "assistant", timestamp: ts(), message: { content: [{ type: "text", text: "Listo." }] } });
  }
  const f = path.join(dir, `${id}.jsonl`);
  fs.writeFileSync(f, lines.map((x) => JSON.stringify(x)).join("\n") + "\n");
  const old = new Date(Date.now() - ageH * 3600e3 + 60e3);
  fs.utimesSync(f, old, old);
}
const answer = { result: JSON.stringify({ title: "Demanda", ask: "redactar una demanda", summary: "Se redact\u00f3 una demanda.", topics: [], what_happened: ["borrador"], decisions: [], open_loops: [], lessons: [], wiki_proposals: [], corrections: [], reinforced: [], known_errors: [], dead_ends: [], loop_updates: [], violated: [], contradicted: [] }), total_cost_usd: 0.01 };
const run = (args, env) => cp.spawnSync(process.execPath, [path.join(ROOT, "bin", "hippo.js"), ...args], { encoding: "utf8", env: { ...process.env, ...env } });
const procedures = (v, env) => (run(["candidates", "list", "--vault", v], env).stdout.match(/\[wiki-page\/procedure\]/g) || []).length;

test("a short request asked again and again is proposed as a procedure once, and a no to it sticks", () => {
  const v = freshVault(), home = tmp(), proj = path.join(tmp(), "estudio"), env = { CLAUDE_CONFIG_DIR: home, CLAUDE_BIN: fakeClaude(home, answer) };
  for (let i = 0; i < 6; i++) { session(home, `aaaa000${i}`, proj); run(["sleep", "--session", `aaaa000${i}`, "--vault", v], env); }
  assert.strictEqual(procedures(v, env), 1, "one proposal while it waits, not one per session");
  const ids = run(["candidates", "list", "--vault", v], env).stdout.match(/aaaa\d+-C\d/g);
  run(["candidates", "reject", ...ids, "--note", "no", "--vault", v], env);
  session(home, "bbbb0001", proj);
  run(["sleep", "--session", "bbbb0001", "--vault", v], env);
  assert.strictEqual(procedures(v, env), 0, "turned down: not proposed again");
  const A = require("../src/asks"), P = L.paths(v);
  assert.strictEqual(A.proposal(P, "redactar una demanda"), "rejected");
  assert.deepStrictEqual(A.repeated(P, 3), [], "and the weekly check does not offer it either");
});

test("accepted preferences are in every start note, count as use, and a waiting preference does not expire", () => {
  const v = freshVault(), P = L.paths(v);
  fs.writeFileSync(path.join(v, "open-loops.md"), "# Open loops\n");
  fs.writeFileSync(path.join(P.wiki, "lessons", "escritos-formales.md"), "---\ntitle: Escritos formales\ntype: lesson\nstatus: verified\nconfidence: high\ncreated: 2026-12-30\nupdated: 2026-12-30\ntags: [escritos]\ntldr: En los escritos judiciales tratar al juez de usted y usar f\u00f3rmulas formales.\n---\nTexto.\n");
  fs.writeFileSync(path.join(P.wiki, "lessons", "plazos.md"), "---\ntitle: Plazos\ntype: lesson\nstatus: verified\nconfidence: high\ncreated: 2026-12-30\nupdated: 2026-12-30\ntags: [preferencia]\ntldr: Poner siempre el plazo de vencimiento al principio de cada nota al cliente.\n---\nTexto.\n");
  L.appendJsonl(P.decisions, { id: "aaaa0001-C1", decision: "accepted", page: "escritos-formales", kind: "lesson/preference", ts: new Date().toISOString() });
  const cue = require("../src/cue").build(P, tmp(), { log: true, session: "s1" });
  assert.match(cue, /How the user wants things done \(their preferences, accepted by them; apply where they fit\):\n {2}- \[\[(escritos-formales|plazos)\]\]: /);
  assert.match(cue, /\[\[escritos-formales\]\]: En los escritos judiciales tratar al juez de usted/, "accepted as a preference in the review");
  assert.match(cue, /\[\[plazos\]\]: Poner siempre el plazo/, "tagged as a preference on the page");
  assert.ok(L.readJsonl(P.access).some((a) => a.tool === "cue-preference" && a.page === "escritos-formales"), "showing it counts as use, so it is not archived as unused");
  // A preference waiting for review stays; another kind expires as before.
  fs.mkdirSync(P.auto, { recursive: true });
  fs.writeFileSync(path.join(P.auto, "2026-01-01-cccc0001.md"), "---\nstatus: candidate\nsession: cccc0001\ncreated: 2026-01-01\n---\n# Candidates\n\n### cccc0001-C1 [lesson/preference] Tono formal\nUsar usted.\n\n### cccc0001-C2 [lesson/process] Revisar\nRevisar dos veces.\n");
  const gone = require("../src/candidates").expire(P, { now: Date.parse("2026-03-01") }).map((x) => x.id);
  assert.deepStrictEqual(gone, ["cccc0001-C2"]);
});

test("the learning step is written for any work, not only code, and tags the field of the work", () => {
  const p = require("../src/sleep").PROMPT({ session: "x", cwd: "/x" }, "U: hola");
  assert.doesNotMatch(p, /coding-assistant|only technologies/);
  assert.match(p, /the work may be code, writing, research or any other task/);
  assert.match(p, /a field \(such as labor law or accounting\), a kind of document or task; never names of people or clients/);
});

test("sessions held back by the daily limit are named in the start note and in metrics, and caught up first", () => {
  const v = freshVault(), home = tmp(), proj = path.join(tmp(), "estudio"), env = { CLAUDE_CONFIG_DIR: home, CLAUDE_BIN: fakeClaude(home, answer) };
  fs.writeFileSync(path.join(v, ".hippocampus.json"), JSON.stringify({ sleep: { maxRunsPerDay: 2 } }));
  for (let i = 0; i < 6; i++) { session(home, `dddd000${i}`, proj, 5 - i * 0.1); run(["sleep", "--session", `dddd000${i}`, "--vault", v], env); }
  const P = L.paths(v), held = require("../src/sleep").backlog(P).capped;
  assert.strictEqual(held.length, 4);
  assert.match(require("../src/cue").build(P, proj), /Learning from 4 sessions is waiting: the daily limit \(sleep\.maxRunsPerDay 2, maxUsdPerDay 0\.5\) was reached/);
  assert.match(run(["metrics", "--vault", v], env).stdout, /4 waiting because the daily limit was reached/);
  // The next day: the held-back sessions are learned from first, and once learned from they no longer wait.
  const s = JSON.parse(fs.readFileSync(P.sleepState, "utf8")); s.days = {}; fs.writeFileSync(P.sleepState, JSON.stringify(s));
  fs.writeFileSync(path.join(v, ".hippocampus.json"), JSON.stringify({ sleep: { maxRunsPerDay: 12 } }));
  session(home, "eeee0001", proj, 1);
  run(["sleep", "--catchup", "--vault", v], env);
  const after = JSON.parse(fs.readFileSync(P.sleepState, "utf8"));
  for (const h of held) assert.ok(after.processed[h.session], `${h.session} learned from`);
  assert.strictEqual(require("../src/sleep").backlog(P).capped.length, 0);
  assert.doesNotMatch(require("../src/cue").build(P, proj), /is waiting: the daily limit/);
});

test("the installer can add Open Claude here to folders, in the user's own registry", () => {
  const s = fs.readFileSync(path.join(ROOT, "scripts", "install-windows.ps1"), "utf8");
  for (const k of ["HKCU:\\Software\\Classes\\Directory\\shell\\HippocampusClaude", "HKCU:\\Software\\Classes\\Directory\\Background\\shell\\HippocampusClaude", "cd /d \"%V\"", "Abrir Claude aqu\\u00ed", "Mostrar m\\u00e1s opciones"]) assert.ok(s.includes(k), k);
  assert.doesNotMatch(s, /HKLM:|HKEY_LOCAL_MACHINE/, "no administrator rights needed");
});
