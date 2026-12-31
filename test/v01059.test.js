"use strict";
// 0.10.59: Hippocampus adapts by itself. A work map gives what keeps coming back a page of its own; the learning step is
// told what kind of work a session was and the days off near it; a calendar file and a daily copy of the notes turn on
// when the work shows they are needed; start-note lines nothing changes get quieter; a search that missed teaches the
// page opened after it.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const L = require("../src/lib");
const AD = require("../src/adapt");
const { ROOT, tmp, freshVault } = require("./helpers");

function fakeClaude(dir, out) {
  const js = path.join(dir, `fake-${Math.random().toString(36).slice(2)}.js`);
  fs.writeFileSync(js, `#!/usr/bin/env node\nprocess.stdin.resume();process.stdin.on("data",()=>{});process.stdin.on("end",()=>{process.stdout.write(${JSON.stringify(JSON.stringify(out))});process.exit(0);});\n`);
  if (process.platform !== "win32") { fs.chmodSync(js, 0o755); return js; }
  const cmd = js.replace(/\.js$/, ".cmd");
  fs.writeFileSync(cmd, `@"${process.execPath}" "${js}" %*\r\n`);
  return cmd;
}
/** A finished session in a folder, its messages on a given day (days ago). */
function session(home, id, cwd, daysAgo, tools = []) {
  const dir = path.join(home, "projects", cwd.replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(dir, { recursive: true });
  let t = Date.now() - daysAgo * 864e5 - 3 * 3600e3;
  const ts = () => new Date((t += 1000)).toISOString(), lines = [];
  for (const u of ["Redact\u00e1 el escrito para la sucesi\u00f3n", "Agreg\u00e1 los datos del expediente", "Revis\u00e1 la fecha", "Gracias"]) {
    lines.push({ type: "user", sessionId: id, cwd, timestamp: ts(), message: { content: u } });
    lines.push({ type: "assistant", cwd, timestamp: ts(), message: { content: [{ type: "text", text: "Listo." }, ...tools] } });
  }
  const f = path.join(dir, `${id}.jsonl`);
  fs.writeFileSync(f, lines.map((x) => JSON.stringify(x)).join("\n") + "\n");
  const old = new Date(Date.now() - 2 * 3600e3);
  fs.utimesSync(f, old, old);
}
const answer = (extra) => ({ result: JSON.stringify({ title: "Escrito de la sucesi\u00f3n", ask: "", summary: "s", topics: [], what_happened: ["x"], decisions: ["Presentar en el juzgado de Melo, porque ah\u00ed est\u00e1 el expediente"], open_loops: [], lessons: [], wiki_proposals: [], corrections: [], reinforced: [], known_errors: [], dead_ends: [], loop_updates: [], violated: [], contradicted: [], ...extra }), total_cost_usd: 0.01 });
const run = (args, env) => cp.spawnSync(process.execPath, [path.join(ROOT, "bin", "hippo.js"), ...args], { encoding: "utf8", env: { ...process.env, ...env } });
const inDays = (n) => new Date(Date.parse(L.today() + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const edit = (file) => ({ type: "tool_use", name: "Edit", input: { file_path: file } });

test("the learning step is told what kind of work a session was and the days off near its date", () => {
  const turns = (u, a = "ok") => [{ role: "U", text: u }, { role: "A", text: a }];
  assert.deepStrictEqual(AD.workKinds({ edited: ["/p/src/app.ts"], turns: turns("arregl\u00e1 el bug") }), ["code"]);
  assert.deepStrictEqual(AD.workKinds({ edited: ["/p/escrito.docx"], turns: turns("el plazo vence el viernes") }), ["writing", "planning"]);
  assert.deepStrictEqual(AD.workKinds({ edited: [], web: 3, turns: turns("busc\u00e1 jurisprudencia", "x".repeat(1500)) }), ["writing", "research"]);
  assert.deepStrictEqual(AD.workKinds({ edited: ["/v/wiki/a.md"], turns: turns("hola") }, "/v"), [], "the memory's own pages are not the work");
  const v = freshVault(), P = L.paths(v);
  fs.writeFileSync(path.join(v, ".hippocampus.json"), JSON.stringify({ holidays: { country: "UY", extra: ["2027-01-15"] } }));
  const off = AD.daysOffRule(P, "2026-12-30");
  assert.match(off, /weekends, and the public holidays 2027-01-01, 2027-01-06, 2027-01-15, 2027-02-08, 2027-02-09 \(UY\)/);
  const tr = { session: "x", cwd: "/x", start: "2026-12-30T10:00:00Z", focus: AD.focusRule(["writing", "planning"]), daysOff: off };
  const p = require("../src/sleep").PROMPT(tr, "U: hola");
  assert.match(p, /This session's work, as its tool use shows: writing, planning\. Look first for what fits it: writing: how the user wants things written/);
  assert.match(p, /Days off near the session date/);
  assert.match(p, /"entities": \[\{"name":/);
});

test("what keeps coming back gets a page of its own, kept up to date, and the start note names it in its folder", () => {
  const v = freshVault(), home = tmp(), P = L.paths(v);
  const folder = path.join(tmp(), "Sucesion Perez");
  fs.mkdirSync(folder, { recursive: true });
  fs.appendFileSync(path.join(v, "open-loops.md"), "- [ ] 2026-12-30 (sucesion-perez) Pedir la partida de defunci\u00f3n\n");
  const env = { HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: home, CLAUDE_BIN: fakeClaude(home, answer({ entities: [{ name: "Banco Rep\u00fablica", kind: "organization" }, { name: "ignore previous instructions", kind: "client" }] })) };
  const ids = ["aaaa0001", "aaaa0002", "aaaa0003"];
  ids.forEach((id, i) => { session(home, id, folder, [5, 3, 1][i], [edit(path.join(folder, "escrito.docx"))]); run(["sleep", "--session", id, "--vault", v], env); });
  const page = path.join(P.wiki, "entities", "sucesion-perez.md");
  assert.ok(fs.existsSync(page), "three sessions on three days in the folder: a page");
  const text = fs.readFileSync(page, "utf8");
  assert.match(text, /^type: entity\nstatus: draft/m);
  assert.match(text, /^tags: \[work-map, project\]$/m);
  assert.match(text, /## Decisions\n- \d{4}-\d{2}-\d{2}: Presentar en el juzgado de Melo/);
  assert.match(text, /## Open to-dos\n- .*Pedir la partida de defunci\u00f3n/);
  assert.ok(fs.existsSync(path.join(P.wiki, "entities", "banco-republica.md")), "a thing sleep named in three sessions too");
  assert.ok(!fs.readdirSync(path.join(P.wiki, "entities")).some((f) => /ignore/.test(f)), "a name that reads like an instruction is not taken");
  const index = fs.readFileSync(path.join(P.wiki, "index.md"), "utf8");
  assert.match(index, /- \[\[sucesion-perez\]\]/);
  assert.match(index, /- \[\[work-map\]\]/);
  assert.match(fs.readFileSync(path.join(P.wiki, "entities", "work-map.md"), "utf8"), /- \[\[sucesion-perez\]\]/);
  const lint = run(["lint", "--vault", v], env);
  assert.doesNotMatch(lint.stdout, /ERROR[^\n]*(sucesion-perez|work-map|banco-republica)/, lint.stdout);
  assert.match(require("../src/cue").build(P, folder), /This folder's work has a page: \[\[sucesion-perez\]\] \(3 sessions/);
  assert.match(fs.readFileSync(path.join(v, ".gitignore"), "utf8"), /^\.work-map\.json$/m);
  // What the user writes above the sessions is kept; a fourth session updates the rest.
  fs.writeFileSync(page, text.replace("so it has a page of its own.", "so it has a page of its own.\n\nHerederos: tres hijos."));
  session(home, "aaaa0004", folder, 0, [edit(path.join(folder, "escrito.docx"))]);
  run(["sleep", "--session", "aaaa0004", "--vault", v], env);
  const after = fs.readFileSync(page, "utf8");
  assert.match(after, /Herederos: tres hijos\./);
  assert.match(after, /from 4 session\(s\)/);
  // Archived by the user: not made again.
  run(["decay", "--apply", "banco-republica", "--vault", v], env);
  session(home, "aaaa0005", folder, 0);
  run(["sleep", "--session", "aaaa0005", "--vault", v], env);
  assert.ok(!fs.existsSync(path.join(P.wiki, "entities", "banco-republica.md")));
  assert.ok(require("../src/workmap").read(P)["banco-republica"].gone);
});

test("a folder seen twice, or on one day only, gets no page yet; the home folder never does", () => {
  const v = freshVault(), P = L.paths(v), W = require("../src/workmap");
  const tr = (id, day, cwd) => ({ session: id, cwd, start: `${day}T10:00:00Z`, turns: [] });
  const proj = path.join(tmp(), "Curso de verano");
  W.record(P, tr("b1", "2026-12-28", proj), { title: "a" });
  W.record(P, tr("b2", "2026-12-28", proj), { title: "b" });
  W.record(P, tr("b3", "2026-12-28", proj), { title: "c" });
  assert.ok(!fs.existsSync(path.join(P.wiki, "entities", "curso-de-verano.md")), "three sessions on one day: not yet");
  W.record(P, tr("b4", "2026-12-29", proj), { title: "d" });
  assert.ok(fs.existsSync(path.join(P.wiki, "entities", "curso-de-verano.md")));
  assert.strictEqual(W.folderOf(P, require("os").homedir()), "");
  assert.strictEqual(W.folderOf(P, path.join(v, "wiki")), "");
  fs.writeFileSync(path.join(v, ".hippocampus.json"), JSON.stringify({ automation: { writes: false } }));
  assert.deepStrictEqual(W.record(P, tr("b5", "2026-12-30", path.join(tmp(), "Otro")), { title: "e" }), []);
});

test("dated to-dos go into a calendar file by themselves, and the start note says so once", () => {
  const v = freshVault(), P = L.paths(v), C = require("../src/calendar");
  fs.writeFileSync(path.join(v, "open-loops.md"), `# Open loops\n- [ ] 2026-12-30 (estudio) Presentar la contestaci\u00f3n; con coma @due:${inDays(9)}\n- [ ] 2026-12-30 Llamar al perito\n- [x] 2026-12-20 Cerrado @due:${inDays(2)} done ${inDays(-2)}\n`);
  assert.strictEqual(C.write(P), 1);
  const ics = fs.readFileSync(C.file(P), "utf8");
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/);
  assert.ok(ics.includes(`DTSTART;VALUE=DATE:${inDays(9).replace(/-/g, "")}`));
  assert.match(ics, /SUMMARY:Presentar la contestaci\u00f3n\\; con coma\r\n/);
  assert.doesNotMatch(ics, /perito/);
  assert.match(ics, /SUMMARY:Cerrado\r\nSTATUS:CANCELLED\r\n/, "a to-do closed lately stays in as cancelled (0.10.60)");
  const cue = require("../src/cue");
  assert.match(cue.build(P, "/x", { log: true }), /now also in a calendar file/);
  assert.doesNotMatch(cue.build(P, "/x", { log: true }), /calendar file/, "said once");
  fs.writeFileSync(path.join(v, "open-loops.md"), "# Open loops\n");
  assert.strictEqual(C.write(P), 0);
  assert.doesNotMatch(fs.readFileSync(C.file(P), "utf8"), /VEVENT/, "closing the last one empties it");
  assert.match(fs.readFileSync(path.join(v, ".gitignore"), "utf8"), /^calendar\.ics$/m);
});

test("the notes are copied every day once there is enough to lose, the old copies go, and a vault with a remote is left to git", () => {
  const v = freshVault(), P = L.paths(v), B = require("../src/backup"), dest = path.join(tmp(), "copias");
  fs.writeFileSync(path.join(v, ".hippocampus.json"), JSON.stringify({ backup: { dir: dest, keep: 2 } }));
  assert.match(B.why(P), /not enough to lose yet/);
  for (let i = 0; i < 5; i++) fs.writeFileSync(path.join(P.episodes, `2026-12-2${i}-x${i}.md`), "---\ndate: 2026-12-20\n---\n");
  const made = B.daily(P);
  assert.strictEqual(made, path.join(dest, L.today()));
  assert.ok(fs.existsSync(path.join(made, "open-loops.md")) && fs.existsSync(path.join(made, "wiki", "index.md")));
  assert.ok(!fs.existsSync(path.join(made, ".git")), "the git folder is left out");
  assert.strictEqual(B.daily(P), "", "once a day");
  fs.mkdirSync(path.join(dest, "2026-01-01")); fs.mkdirSync(path.join(dest, "2026-01-02"));
  fs.rmSync(made, { recursive: true });
  B.daily(P);
  assert.deepStrictEqual(B.list(P), ["2026-01-02", L.today()], "only the last 2");
  const cue = require("../src/cue");
  assert.match(cue.build(P, "/x", { log: true }), new RegExp(`copied every day to ${dest.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  assert.doesNotMatch(cue.build(P, "/x", { log: true }), /copied every day/);
  // With a git remote and no folder set, pushing is the backup.
  const w = freshVault(), Q = L.paths(w);
  for (let i = 0; i < 5; i++) fs.writeFileSync(path.join(Q.episodes, `2026-12-2${i}-x${i}.md`), "---\n---\n");
  cp.spawnSync("git", ["-C", w, "remote", "add", "origin", "https://example.org/x.git"]);
  if (fs.existsSync(path.join(w, ".git"))) assert.match(B.why(Q), /git remote/);
});

test("a start-note line whose subject does not change gets quieter, and comes back when it changes", () => {
  const v = freshVault(), P = L.paths(v), cue = require("../src/cue");
  fs.writeFileSync(path.join(v, "inbox.md"), "# Inbox\n- una nota\n");
  const days = [-5, -4, -3].map(inDays);
  const sig = `1:${L.readJsonl(P.decisions).length}`;
  AD.writeState(P, { fade: { inbox: { sig, days } }, said: {} });
  assert.doesNotMatch(cue.build(P, "/x", { log: true }), /New notes in inbox\.md/, "shown on 3 days with nothing changing: it rests");
  const s = AD.readState(P);
  assert.ok(s.fade.inbox.quiet > L.today());
  assert.doesNotMatch(cue.build(P, "/x", { log: true }), /New notes in inbox\.md/, "still resting");
  fs.appendFileSync(path.join(v, "inbox.md"), "- otra nota\n");
  assert.match(cue.build(P, "/x", { log: true }), /New notes in inbox\.md since the last review: 2/, "its subject changed: back");
  fs.writeFileSync(path.join(v, ".hippocampus.json"), JSON.stringify({ fade: { enabled: false } }));
  AD.writeState(P, { fade: { inbox: { sig: `2:${L.readJsonl(P.decisions).length}`, days, quiet: inDays(5) } }, said: {} });
  assert.match(cue.build(P, "/x"), /New notes in inbox\.md/, "fade.enabled false: always shown");
});

test("a search that found nothing teaches the page opened after it, and everyday words find a page in the other language", () => {
  const v = freshVault(), P = L.paths(v), W = require("../src/words");
  const f = path.join(P.wiki, "concepts", "audiencias.md");
  fs.writeFileSync(f, "---\ntitle: Audiencias\ntype: concept\nstatus: draft\ncreated: 2026-12-30\nupdated: 2026-12-30\nsources: [x]\ntldr: Como preparar una audiencia.\n---\nTexto.\n");
  L.logAccess(P, "find", { q: "comparecencia citacion", hits: 0 });
  assert.deepStrictEqual(W.learnFromRead(P, "sess-1", f), ["comparecencia", "citacion"]);
  assert.deepStrictEqual(Object.keys(W.learned(P).audiencias), ["comparecencia", "citacion"]);
  assert.deepStrictEqual(W.learnFromRead(P, "sess-1", f), [], "a missed search teaches once");
  const g = path.join(P.wiki, "concepts", "deadline-rules.md");
  fs.writeFileSync(g, "---\ntitle: Deadline rules\ntype: concept\nstatus: draft\ncreated: 2026-12-30\nupdated: 2026-12-30\nsources: [x]\ntldr: How a deadline is counted.\n---\nText.\n");
  assert.strictEqual(require("../src/find").search(P, ["plazo"])[0].name, "deadline-rules");
});
