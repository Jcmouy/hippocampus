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
  fs.writeFileSync(js, `#!/usr/bin/env node\nlet i="";process.stdin.on("data",(d)=>i+=d);process.stdin.on("end",()=>{require("fs").writeFileSync(${JSON.stringify(seen)},JSON.stringify({args:process.argv.slice(2),prompt:i.length,sleep:process.env.HIPPO_SLEEP,app:process.env.MY_APP_DOOR||"",name:process.env.HIPPO_MODEL_NAME||"",price:process.env.HIPPO_MODEL_PRICE||"",home:process.env.HIPPO_HOME}));process.stdout.write(${JSON.stringify(JSON.stringify(out))});process.exit(${code});});\n`);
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
  // A .js model command runs with Node everywhere, with no executable bit and no .cmd on Windows.
  const js = path.join(home, "plain-model.js");
  fs.writeFileSync(js, `process.stdout.write(JSON.stringify({ text: "plain", cost: 0 }));\n`);
  if (process.platform !== "win32") fs.chmodSync(js, 0o644);
  assert.strictEqual(S.runCommand(js, cfg, "x").text, "plain");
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
  const slept = await memory.sleep({ transcript, modelCommand: m.bin, env: { MY_APP_DOOR: "http://127.0.0.1:1", HIPPO_MODEL_NAME: "gpt-5-mini", HIPPO_MODEL_PRICE: "1,2", HIPPO_HOME: home } });
  assert.strictEqual(slept.ok, true, slept.output);
  assert.ok(fs.existsSync(m.seen), "sleep asked the app's model, not claude");
  const seen = JSON.parse(fs.readFileSync(m.seen, "utf8"));
  assert.strictEqual(seen.app, "http://127.0.0.1:1", "the app's env reached its command");
  assert.strictEqual(seen.home, v, "but not a different vault");
  assert.deepStrictEqual([seen.name, seen.price], ["gpt-5-mini", "1,2"], "the model's own settings reach it");
  assert.strictEqual(hippo.version, require("../package.json").version);
});

test("api.js gives the same notes as Claude Code's hooks: before a command, after a failed one, on a prompt", async () => {
  const hippo = require("../api"), v = freshVault(), P = L.paths(v), home = tmp();
  require("../src/errors").add(P, "ENOENT: no such file or directory, open 'config.json'", "run npm run setup first, it writes config.json");
  require("../src/deadends").add(P, "npm install with legacy peer deps", "breaks the build of the reports module");
  run(["loop", "add", "Avisar a Ana antes de publicar", "--when", "publish"], { HIPPO_HOME: v });
  const memory = hippo.open({ vault: v, transcripts: home });
  const hook = (name, input) => cp.spawnSync(process.execPath, [path.join(ROOT, "hooks", name), "--vault", v], { input: JSON.stringify(input), encoding: "utf8", env: { ...process.env, HIPPO_SLEEP: "" } }).stdout;
  const ctx = (out) => (out ? JSON.parse(out).hookSpecificOutput.additionalContext : "");

  // Before a command: the reminder and the dead end, the same text as the hook's.
  const cmd = "npm install --legacy-peer-deps && npm run publish";
  const api = memory.beforeTool({ kind: "command", command: cmd, session: "api-1", cwd: home });
  assert.match(api, /Avisar a Ana antes de publicar/);
  assert.match(api, /Dead end from an earlier session/);
  assert.strictEqual(api, ctx(hook("pre-tool.js", { tool_name: "Bash", tool_input: { command: cmd }, session_id: "hook-1", cwd: home })));
  assert.strictEqual(memory.beforeTool({ kind: "command", command: cmd, session: "api-1", cwd: home }), "", "once per session");

  // After a failed command: the fix that worked before.
  const err = "Error: ENOENT: no such file or directory, open 'config.json'";
  const after = memory.afterTool({ command: "node report.js", output: err, failed: true, session: "api-2", cwd: home });
  assert.match(after, /Fix that worked before: run npm run setup first/);
  assert.strictEqual(after, ctx(hook("post-tool.js", { tool_name: "Bash", hook_event_name: "PostToolUseFailure", tool_input: { command: "node report.js" }, error: err, tool_response: err, session_id: "hook-2", cwd: home })));

  // On a prompt: the same reminder, in the prompt hint's words.
  const prompt = memory.promptHint({ prompt: "Vamos a publish la versión nueva del informe", session: "api-3", cwd: home });
  assert.match(prompt, /Reminder the user left for this topic: .*Avisar a Ana/);
  assert.strictEqual(prompt, hook("prompt-hint.js", { prompt: "Vamos a publish la versión nueva del informe", session_id: "hook-3", cwd: home }));

  // An edit and a plan take the same path; no vault, no notes.
  assert.strictEqual(typeof memory.beforeTool({ kind: "edit", file: path.join(home, "a.txt"), session: "api-4" }), "string");
  assert.strictEqual(hippo.open({ vault: path.join(home, "none") }).beforeTool({ kind: "command", command: cmd }), "");
});

test("scripts/model-openai-compatible.js: sleep with ChatGPT, Gemini or a local model, against a stand-in endpoint", async () => {
  const http = require("http"), home = tmp();
  const seen = [];
  let mode = "ok";
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      seen.push({ url: req.url, auth: req.headers.authorization || "", body: JSON.parse(body) });
      if (mode === "limit") return res.writeHead(429, { "content-type": "application/json", "retry-after": "60" }).end(JSON.stringify({ error: { message: "Rate limit reached" } }));
      if (mode === "bad") return res.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: "Incorrect API key" } }));
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ choices: [{ message: { content: episode() } }], usage: { prompt_tokens: 1000, completion_tokens: 200 } }));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}/v1`;
  const cmd = path.join(ROOT, "scripts", "model-openai-compatible.js");
  // The stand-in answers in this process, so the command runs without blocking it.
  const spawn = (args, env, input = "") => new Promise((resolve) => {
    const c = cp.spawn(process.execPath, args, { env: { ...process.env, ...env } });
    let stdout = "", stderr = "";
    c.stdout.on("data", (d) => (stdout += d));
    c.stderr.on("data", (d) => (stderr += d));
    c.on("close", (status) => resolve({ status, stdout, stderr }));
    c.stdin.end(input);
  });
  const ask = (env) => spawn([cmd, "--model", "haiku", "--budget", "0.15"], { HIPPO_MODEL_URL: url, ...env }, "the prompt");
  try {
    // ChatGPT (OpenAI's API): the key as a bearer token, the model named, the cost from the price given.
    let r = await ask({ HIPPO_MODEL_KEY: "sk-test", HIPPO_MODEL_NAME: "gpt-5-mini", HIPPO_MODEL_PRICE: "0.25,2" });
    assert.strictEqual(r.status, 0, r.stdout);
    let out = JSON.parse(r.stdout);
    assert.strictEqual(JSON.parse(out.text).title, "Informe de la sucesión");
    assert.strictEqual(out.cost, (1000 * 0.25 + 200 * 2) / 1e6);
    assert.deepStrictEqual([out.tokensIn, out.tokensOut], [1000, 200]);
    assert.strictEqual(seen.at(-1).url, "/v1/chat/completions");
    assert.strictEqual(seen.at(-1).auth, "Bearer sk-test");
    assert.strictEqual(seen.at(-1).body.model, "gpt-5-mini");
    assert.strictEqual(seen.at(-1).body.messages[0].content, "the prompt");
    // A local model: no key, no cost. A model sleep passes that is not a Claude name is used when none is named.
    r = await spawn([cmd, "--model", "llama3.1"], { HIPPO_MODEL_URL: url, HIPPO_MODEL_KEY: "", HIPPO_MODEL_NAME: "" }, "the prompt");
    out = JSON.parse(r.stdout);
    assert.strictEqual(seen.at(-1).auth, "");
    assert.strictEqual(seen.at(-1).body.model, "llama3.1");
    assert.strictEqual(out.cost, 0);
    // Sleep's default model is Claude's: it never goes to another provider, and nothing is counted as spent.
    const sent = seen.length;
    r = await ask({ HIPPO_MODEL_KEY: "k", HIPPO_MODEL_NAME: "" });
    out = JSON.parse(r.stdout);
    assert.notStrictEqual(r.status, 0);
    assert.match(out.error, /HIPPO_MODEL_NAME/);
    assert.strictEqual(out.cost, 0);
    assert.strictEqual(seen.length, sent, "no request was sent");
    // A rate limit is a limit, with when to try again; a refused key is a failure.
    mode = "limit";
    r = await ask({ HIPPO_MODEL_KEY: "k", HIPPO_MODEL_NAME: "gpt-5-mini" });
    out = JSON.parse(r.stdout);
    assert.notStrictEqual(r.status, 0);
    assert.strictEqual(out.limited, true);
    assert.ok(Date.parse(out.resetAt) > Date.now());
    mode = "bad";
    r = await ask({ HIPPO_MODEL_KEY: "k", HIPPO_MODEL_NAME: "gpt-5-mini" });
    assert.match(JSON.parse(r.stdout).error, /Incorrect API key/);
    // The key never goes to a plain-http address that isn't this computer.
    r = await spawn([cmd], { HIPPO_MODEL_URL: "http://example.com/v1", HIPPO_MODEL_KEY: "k" }, "x");
    assert.match(JSON.parse(r.stdout).error, /must be an https address/);
    // End to end: sleep consolidates a session through it.
    mode = "ok";
    const v = freshVault(), P = L.paths(v);
    session(home, "oooo0001", path.join(tmp(), "Estudio"));
    const before = seen.length;
    const s = await spawn([path.join(ROOT, "bin", "hippo.js"), "sleep", "--session", "oooo0001", "--vault", v], { HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: home, CLAUDE_BIN: "/nonexistent/claude", HIPPO_MODEL_CMD: cmd, HIPPO_MODEL_URL: url, HIPPO_MODEL_KEY: "k", HIPPO_MODEL_NAME: "gpt-5-mini" });
    assert.strictEqual(s.status, 0, s.stderr);
    assert.strictEqual(seen.length, before + 1, "one call");
    assert.match(seen.at(-1).body.messages[0].content, /plantilla nueva/, "the session went to the model");
    assert.ok(fs.readdirSync(path.join(v, "episodes"), { recursive: true }).some((f) => String(f).endsWith(".md") && !/README/i.test(String(f))), "the episode was written");
    void P;
  } finally {
    server.close();
  }
});

test("doctor finds a model command named on PATH, as sleep would run it, and reports a missing one", () => {
  const v = freshVault();
  const line = (cmd) => run(["doctor", "--vault", v], { HIPPO_MODEL_CMD: cmd }).stdout.split("\n").find((x) => /model command for the sleep job/.test(x)) || "";
  assert.match(line("node"), /^ok /);
  assert.match(line("no-such-model-command"), /^(?!ok )/);
  assert.match(line(path.join(v, "none.js")), /^(?!ok )/);
});
