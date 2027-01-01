"use strict";
// 0.10.63 (unreleased): Hippocampus for apps that bring their own AI. A stable way in (api.js); sleep asks any model
// through a command (HIPPO_MODEL_CMD) instead of claude; the open loops and the review queue as JSON; a lesson accepted
// in another app's review becomes a draft page that Hippocampus writes, as auto-accept does.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const L = require("../src/lib");
const { ROOT, tmp, freshVault } = require("./helpers");

const run = (args, env = {}) => cp.spawnSync(process.execPath, [path.join(ROOT, "bin", "hippo.js"), ...args], { encoding: "utf8", env: { ...process.env, ...env } });

/** A command that answers as a model through the HIPPO_MODEL_CMD protocol, and records its arguments. */
function fakeModel(dir, out, code = 0) {
  const js = path.join(dir, `model-${Math.random().toString(36).slice(2)}.js`);
  const seen = `${js}.args`;
  fs.writeFileSync(js, `#!/usr/bin/env node\nlet i="";process.stdin.on("data",(d)=>i+=d);process.stdin.on("end",()=>{require("fs").writeFileSync(${JSON.stringify(seen)},JSON.stringify({args:process.argv.slice(2),prompt:i.length,sleep:process.env.HIPPO_SLEEP}));process.stdout.write(${JSON.stringify(JSON.stringify(out))});process.exit(${code});});\n`);
  if (process.platform !== "win32") { fs.chmodSync(js, 0o755); return { bin: js, seen }; }
  const cmd = js.replace(/\.js$/, ".cmd");
  fs.writeFileSync(cmd, `@"${process.execPath}" "${js}" %*\r\n`);
  return { bin: cmd, seen };
}
function session(home, id, cwd) {
  const dir = path.join(home, "projects", cwd.replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(dir, { recursive: true });
  let t = Date.now() - 3 * 3600e3;
  const ts = () => new Date((t += 1000)).toISOString(), lines = [];
  for (const u of ["Armemos el informe de la sucesión", "Usá la plantilla nueva del estudio", "Revisá las fechas", "Gracias"]) {
    lines.push({ type: "user", sessionId: id, cwd, timestamp: ts(), message: { content: u } });
    lines.push({ type: "assistant", cwd, timestamp: ts(), message: { content: [{ type: "text", text: "Listo." }] } });
  }
  const f = path.join(dir, `${id}.jsonl`);
  fs.writeFileSync(f, lines.map((x) => JSON.stringify(x)).join("\n") + "\n");
  const old = new Date(Date.now() - 2 * 3600e3);
  fs.utimesSync(f, old, old);
  return f;
}
const episode = (extra = {}) => JSON.stringify({ title: "Informe de la sucesión", ask: "", summary: "s", topics: [], what_happened: ["x"], decisions: [], open_loops: [], lessons: [], wiki_proposals: [], corrections: [], reinforced: [], known_errors: [], dead_ends: [], loop_updates: [], violated: [], contradicted: [], ...extra });

test("sleep asks any model through HIPPO_MODEL_CMD, with the model and budget as a hint, and counts its cost", () => {
  const v = freshVault(), home = tmp(), P = L.paths(v);
  const m = fakeModel(home, { text: episode({ lessons: [{ title: "Usar la plantilla nueva del estudio", text: "Los informes del estudio usan la plantilla nueva.", evidence: "Usá la plantilla nueva del estudio", kind: "process" }] }), cost: 0.002, tokensIn: 900, tokensOut: 120 });
  session(home, "mmmm0001", path.join(tmp(), "Estudio"));
  const r = run(["sleep", "--session", "mmmm0001", "--vault", v], { HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: home, CLAUDE_BIN: "/nonexistent/claude", HIPPO_MODEL_CMD: m.bin });
  assert.strictEqual(r.status, 0, r.stderr);
  const seen = JSON.parse(fs.readFileSync(m.seen, "utf8"));
  assert.deepStrictEqual(seen.args.slice(0, 2), ["--model", "haiku"]);
  assert.strictEqual(seen.args[2], "--budget");
  assert.strictEqual(seen.sleep, "1");
  assert.ok(seen.prompt > 100, "the prompt went in on stdin");
  assert.ok(require("../src/candidates").all(P).some((x) => /^lesson\//.test(x.kind)), "the model's lesson is a candidate");
});

test("a model command that reports its limit stops sleep's calls until the reset, and a failure counts as a try", () => {
  const S = require("../src/sleep"), home = tmp(), cfg = { model: "m", runBudgetUsd: 0.15 };
  const limited = fakeModel(home, { error: "usage limit reached", limited: true, resetAt: "2027-01-02T09:00:00Z" }, 1);
  assert.throws(() => S.runCommand(limited.bin, cfg, "x"), (e) => e.limited === Date.parse("2027-01-02T09:00:00Z") && e.cost === 0 && e.ran === false);
  const failed = fakeModel(home, { error: "bad key" }, 1);
  assert.throws(() => S.runCommand(failed.bin, cfg, "x"), (e) => /bad key/.test(e.message) && e.cost === 0.15 && e.ran === true);
  assert.throws(() => S.runCommand(path.join(home, "none"), cfg, "x"), (e) => e.cost === 0 && e.ran === false);
  const ok = fakeModel(home, { text: "{}", cost: 0.001 });
  assert.deepStrictEqual(S.runCommand(ok.bin, cfg, "x"), { text: "{}", cost: 0.001, tokensIn: 0, tokensOut: 0 });
});

test("hippo loop list --json gives the same loops as data, in the same order", () => {
  const v = freshVault(), env = { HIPPO_HOME: v };
  run(["loop", "add", "Llamar al escribano", "--due", L.today()], env);
  run(["loop", "add", "Revisar el contrato", "--waiting-on", "Ana"], env);
  const data = JSON.parse(run(["loop", "list", "--json", "--limit", "0"], env).stdout);
  const texts = data.loops.map((x) => x.text);
  assert.ok(texts.indexOf("Llamar al escribano") < texts.indexOf("Revisar el contrato"), "due first, as the text list");
  const call = data.loops.find((x) => x.text === "Llamar al escribano");
  assert.strictEqual(call.now, true);
  assert.strictEqual(call.due, L.today());
  assert.strictEqual(data.loops.find((x) => x.text === "Revisar el contrato").waiting, "Ana");
  assert.strictEqual(data.more, 0);
});

test("hippo candidates list --json, and accept --as-draft writes an accepted lesson's draft page", () => {
  const v = freshVault(), P = L.paths(v), env = { HIPPO_HOME: v };
  fs.mkdirSync(P.auto, { recursive: true });
  fs.writeFileSync(path.join(P.auto, "2027-01-01-app.md"), "---\nstatus: candidate\nsession: apppp001\ncreated: 2027-01-01\n---\n# Candidates\n\n### apppp001-C1 [lesson/process] Usar la plantilla nueva del estudio\nLos informes usan la plantilla nueva.\nevidence: la sesión del lunes\n\n### apppp001-C2 [open-loop] Pedir la partida\nPedir la partida de nacimiento.\n");
  const items = JSON.parse(run(["candidates", "list", "--json"], env).stdout).items;
  const lesson = items.find((x) => x.lesson), loop = items.find((x) => !x.lesson);
  assert.ok(lesson && loop, JSON.stringify(items));
  assert.strictEqual(loop.applied, true);
  assert.strictEqual(lesson.applied, false);
  // --as-draft is for one lesson, with no --page.
  assert.notStrictEqual(run(["candidates", "accept", loop.id, "--as-draft"], env).status, 0);
  assert.notStrictEqual(run(["candidates", "accept", lesson.id, "--as-draft", "--page", "x"], env).status, 0);
  const r = run(["candidates", "accept", lesson.id, "--as-draft", "--note", "app"], env);
  assert.strictEqual(r.status, 0, r.stderr);
  const page = path.join(P.wiki, "lessons", "lesson-usar-la-plantilla-nueva-del-estudio.md");
  const text = fs.readFileSync(page, "utf8");
  assert.match(text, /^status: draft$/m);
  assert.match(text, /^tags: \[lesson, accepted\]$/m);
  assert.match(text, /Accepted in a review on/);
  assert.match(fs.readFileSync(path.join(P.wiki, "index.md"), "utf8"), /\[\[lesson-usar-la-plantilla-nueva-del-estudio\]\] .*\(draft, accepted\)/);
  const d = L.readJsonl(P.decisions).find((x) => x.id === lesson.id);
  assert.strictEqual(d.page, "lesson-usar-la-plantilla-nueva-del-estudio");
  // The same title again: the name is taken, nothing recorded.
  fs.writeFileSync(path.join(P.auto, "2027-01-02-app.md"), "---\nstatus: candidate\nsession: apppp002\ncreated: 2027-01-02\n---\n# Candidates\n\n### apppp002-C1 [lesson/process] Usar la plantilla nueva del estudio\nOtra vez.\n");
  const again = JSON.parse(run(["candidates", "list", "--json"], env).stdout).items.find((x) => x.lesson);
  assert.notStrictEqual(run(["candidates", "accept", again.id, "--as-draft"], env).status, 0);
});

test("api.js: one way in, with the app's own transcripts folder and any model", async () => {
  const hippo = require("../api"), v = freshVault(), home = tmp();
  const memory = hippo.open({ vault: v, transcripts: home });
  assert.strictEqual(memory.exists(), true);
  assert.strictEqual(memory.paths.projects, path.join(home, "projects"));
  assert.match(memory.startNote({ cwd: tmp(), session: "s1" }), /\S/);
  assert.strictEqual(hippo.open({ vault: path.join(home, "none") }).startNote({ cwd: home }), "");
  const file = memory.transcriptFile({ cwd: "/work/Estudio Pérez", session: "abc" });
  assert.strictEqual(file, path.join(home, "projects", "-work-Estudio-P-rez", "abc.jsonl"));
  const added = await (async () => { run(["loop", "add", "Llamar al escribano"], { HIPPO_HOME: v }); return memory.loops.list(); })();
  assert.ok(added.loops.some((x) => x.text === "Llamar al escribano"));
  assert.strictEqual((await memory.loops.close("Llamar al escribano")).ok, true);
  assert.ok(!memory.loops.list().loops.some((x) => x.text === "Llamar al escribano"));
  assert.deepStrictEqual(memory.candidates.list(), []);
  const m = fakeModel(home, { text: episode(), cost: 0 });
  const transcript = session(home, "aaaa0001", path.join(tmp(), "Estudio"));
  const slept = await memory.sleep({ transcript, modelCommand: m.bin });
  assert.strictEqual(slept.ok, true, slept.output);
  assert.ok(fs.existsSync(m.seen), "sleep asked the app's model, not claude");
  assert.strictEqual(hippo.version, require("../package.json").version);
});
