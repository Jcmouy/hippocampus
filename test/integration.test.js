"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const L = require("../src/lib");
const { ROOT, tmp, freshVault } = require("./helpers");

const node = (args, opts = {}) => cp.spawnSync(process.execPath, args, { encoding: "utf8", ...opts });

test("install merges hooks idempotently and uninstall removes only ours", () => {
  const home = tmp("claude-");
  const v = freshVault();
  const settings = path.join(home, "settings.json");
  const other = { matcher: "Bash", hooks: [{ type: "command", command: "echo mine" }] };
  fs.writeFileSync(settings, JSON.stringify({ model: "x", hooks: { PreToolUse: [other] } }));
  const env = { ...process.env, CLAUDE_CONFIG_DIR: home };
  for (let i = 0; i < 2; i++) assert.strictEqual(node([path.join(ROOT, "bin/hippo.js"), "install", "--vault", v], { env }).status, 0);
  const s = JSON.parse(fs.readFileSync(settings, "utf8"));
  assert.strictEqual(s.model, "x");
  assert.strictEqual(s.hooks.SessionStart.length, 1, "no duplicates after two installs");
  assert.deepStrictEqual(s.hooks.PreToolUse[0], other, "the user's own hook is kept first");
  assert.strictEqual(s.hooks.PreToolUse.length, 3, "ours (the read guard and the command hook) are added once, beside it");
  assert.ok(fs.existsSync(path.join(home, "skills", "brain", "SKILL.md")));
  assert.doesNotMatch(fs.readFileSync(path.join(home, "skills", "brain", "SKILL.md"), "utf8"), /\{\{HIPPO\}\}/);
  assert.strictEqual(node([path.join(ROOT, "bin/hippo.js"), "uninstall"], { env }).status, 0);
  const u = JSON.parse(fs.readFileSync(settings, "utf8"));
  assert.deepStrictEqual(u.hooks, { PreToolUse: [other] });
});

test("session-start hook prints the cue; session-end returns fast", () => {
  const v = freshVault();
  const home = tmp("claude-");
  const env = { ...process.env, CLAUDE_CONFIG_DIR: home, HIPPO_SLEEP_DRYRUN: "1" };
  const start = node([path.join(ROOT, "hooks/session-start.js"), "--vault", v], { input: JSON.stringify({ cwd: v, source: "startup" }), env });
  assert.strictEqual(start.status, 0);
  assert.match(start.stdout, /Hippocampus cue/);
  // Starting node itself can take most of a second on a busy CI machine, so measure that and allow it on top of the budget.
  const b0 = Date.now();
  node(["-e", ""], {});
  const startup = Date.now() - b0;
  const t0 = Date.now();
  const end = node([path.join(ROOT, "hooks/session-end.js"), "--vault", v], { input: JSON.stringify({ session_id: "none", transcript_path: "/nonexistent" }), env });
  assert.strictEqual(end.status, 0);
  assert.ok(Date.now() - t0 < 1500 + startup, `SessionEnd hooks share a 1.5 s budget (took ${Date.now() - t0} ms, node startup ${startup} ms)`);
});

test("prompt hint names a matching page by default (0.10.36) and is silent when turned off", () => {
  const v = freshVault();
  const input = JSON.stringify({ prompt: "how does this vault store episodes and the memory model?" });
  const on = node([path.join(ROOT, "hooks/prompt-hint.js"), "--vault", v], { input });
  assert.match(on.stdout, /how-this-vault-works/);
  fs.writeFileSync(path.join(v, ".hippocampus.json"), JSON.stringify({ promptHint: { enabled: false } }));
  const off = node([path.join(ROOT, "hooks/prompt-hint.js"), "--vault", v], { input });
  assert.strictEqual(off.stdout, "");
});

test("MCP server lists tools and answers a search", () => {
  const v = freshVault();
  const msgs = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    { jsonrpc: "2.0", id: 2, method: "tools/list" },
    { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "memory_find", arguments: { query: "vault" } } },
    { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "memory_open_loops", arguments: {} } },
  ];
  const r = node([path.join(ROOT, "bin/hippo.js"), "mcp", "--vault", v], { input: msgs.map((m) => JSON.stringify(m)).join("\n") + "\n" });
  const out = r.stdout.trim().split("\n").map((l) => JSON.parse(l));
  assert.strictEqual(out.length, 4);
  assert.strictEqual(out[1].result.tools.length, 8);
  assert.match(out[2].result.content[0].text, /how-this-vault-works/);
  assert.match(out[3].result.content[0].text, /Ingest a first source/);
});

test("scan finds a planted secret and honours the allow marker", () => {
  const d = tmp();
  fs.writeFileSync(path.join(d, "a.md"), "token " + "gh" + "p_" + "q".repeat(36) + "\n");
  fs.writeFileSync(path.join(d, "b.md"), "fixture " + "sk-" + "w".repeat(30) + " hippo-scan: allow\n");
  const found = require("../src/scan").scan(d);
  assert.strictEqual(found.length, 1);
  assert.strictEqual(found[0].file, "a.md");
});

test("the CLI prints help", () => {
  const r = node([path.join(ROOT, "bin/hippo.js"), "help"]);
  assert.strictEqual(r.status, 0);
  assert.match(r.stdout, /install/);
});
