"use strict";
// 0.10.57: a deadline that a session moves takes its new due day, and a preference that a session contradicts
// goes up for review at once instead of leaving the start note with nothing to review.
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
  for (const u of ["Redact\u00e1 la contestaci\u00f3n", "El juzgado prorrog\u00f3 el plazo; desde ahora trat\u00e1 al juez de vos", "Agreg\u00e1 la fecha", "Gracias"]) {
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

test("a deadline a session moves takes its new due day, and the start note counts down to it", () => {
  const v = freshVault(), home = tmp(), proj = path.join(tmp(), "estudio"), P = L.paths(v);
  fs.writeFileSync(path.join(v, "open-loops.md"), `# Open loops\n- [ ] 2026-12-30 (estudio) Presentar la contestaci\u00f3n @due:${inDays(9)}\n- [ ] 2026-12-30 (estudio) Llamar al perito @due:${inDays(5)}\n`);
  const out = answer({ loop_updates: [
    { loop: "L1", now: `Presentar la contestaci\u00f3n (prorrogado) @due:${inDays(21)}`, waiting_on: "", done: false, evidence: "el juzgado prorrog\u00f3 el plazo" },
    { loop: "L2", now: "Llamar al perito (otro d\u00eda) @due:2031-01-01", waiting_on: "", done: false, evidence: "otro d\u00eda" }] });
  const env = { CLAUDE_CONFIG_DIR: home, CLAUDE_BIN: fakeClaude(home, out) };
  session(home, "eeee0001", proj);
  run(["sleep", "--session", "eeee0001", "--vault", v], env);
  const ids = require("../src/candidates").all(P).filter((x) => x.id.startsWith("eeee0001")).map((x) => x.id);
  assert.strictEqual(ids.length, 2, "both updates proposed");
  for (const id of ids) run(["candidates", "accept", id, "--vault", v], env);
  const loops = fs.readFileSync(path.join(v, "open-loops.md"), "utf8");
  assert.ok(loops.includes(`Presentar la contestaci\u00f3n (prorrogado) @due:${inDays(21)}`), "the new day replaces the old one");
  assert.ok(!loops.includes("@due:2031-01-01"), "a day years away is not taken");
  assert.ok(loops.includes(`Llamar al perito (otro d\u00eda) @due:${inDays(5)}`), "so the old day stays");
  assert.match(require("../src/cue").build(P, proj), /\[due in 21 days\] 2026-12-30 \(estudio\) Presentar la contestaci\u00f3n \(prorrogado\)/);
  const p = require("../src/sleep").PROMPT({ session: "x", cwd: "/x", start: "2026-12-30T10:00:00Z" }, "U: hola");
  assert.match(p, /moves a loop's date[^.]*give "now" with the new day as @due:YYYY-MM-DD/);
});

test("a preference a session contradicts goes up for review at once, with what the session showed", () => {
  const v = freshVault(), home = tmp(), proj = path.join(tmp(), "estudio"), P = L.paths(v);
  lesson(P, "trato-formal", "En los escritos tratar siempre al juez de usted.", "preference");
  lesson(P, "carpeta-cliente", "Guardar los borradores en la carpeta del cliente.");
  const out = answer({ contradicted: [
    { lesson: "trato-formal", evidence: "desde ahora trat\u00e1 al juez de vos" },
    { lesson: "carpeta-cliente", evidence: "lo guard\u00f3 en otra carpeta" }] });
  const env = { CLAUDE_CONFIG_DIR: home, CLAUDE_BIN: fakeClaude(home, out) };
  session(home, "ffff0001", proj);
  run(["sleep", "--session", "ffff0001", "--vault", v], env);
  assert.deepStrictEqual(require("../src/cue").preferences(P), [], "it leaves the start note");
  const c = require("../src/candidates").all(P).filter((x) => x.id.startsWith("ffff0001"));
  const corr = c.filter((x) => x.kind === "correction");
  assert.strictEqual(corr.length, 1, "one review item, for the preference only");
  assert.match(corr[0].title, /\[\[trato-formal\]\]/);
  assert.match(corr[0].body, /page says: En los escritos tratar siempre al juez de usted\./);
  assert.match(corr[0].body, /session showed: the user may now want this another way: desde ahora trat\u00e1 al juez de vos/);
  // A second contradiction before the review does not add another item.
  session(home, "ffff0002", proj);
  run(["sleep", "--session", "ffff0002", "--vault", v], env);
  assert.strictEqual(require("../src/candidates").all(P).filter((x) => x.kind === "correction").length, 1);
});
