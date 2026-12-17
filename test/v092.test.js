// 0.9.2: reminders reach the PowerShell tool too, forked sessions get the cue, and the read-only review skill is wired in.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const cp = require("child_process");
const L = require("../src/lib");

const ROOT = path.join(__dirname, "..");
const node = process.execPath;
const run = (script, input, vault) => cp.spawnSync(node, [path.join(ROOT, "hooks", script), "--vault", vault], { input: JSON.stringify(input), encoding: "utf8", env: { ...process.env, HIPPO_SLEEP: "" } }).stdout;

function vault() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hippo-092-"));
  const v = path.join(dir, "vault");
  cp.spawnSync(node, [path.join(ROOT, "bin", "hippo.js"), "init", v], { encoding: "utf8", env: { ...process.env, HOME: dir, USERPROFILE: dir } });
  return v;
}

test("the plugin's hooks and hippo install listen to Bash and PowerShell alike", () => {
  const plugin = JSON.parse(fs.readFileSync(path.join(ROOT, "hooks", "hooks.json"), "utf8")).hooks;
  const plan = require("../src/install").plan({}, { vault: "/v", autoMemory: false, keepTranscripts: 0, shellForm: false }).hooks;
  for (const hooks of [plugin, plan]) {
    const matchers = (ev, script) => hooks[ev].filter((g) => JSON.stringify(g).includes(script)).map((g) => g.matcher.split("|"));
    for (const m of matchers("PreToolUse", "pre-tool.js")) assert.ok(m.includes("Bash") && m.includes("PowerShell"));
    for (const ev of ["PostToolUse", "PostToolUseFailure"]) for (const m of matchers(ev, "post-tool.js")) assert.deepStrictEqual(m.sort(), ["Bash", "PowerShell"]);
    assert.ok(hooks.SessionStart[0].matcher.split("|").includes("fork"));
  }
  // The plugin and hippo install register the same scripts on the same events with the same matchers.
  const shape = (hooks) => Object.keys(hooks).sort().map((ev) => ev + ":" + hooks[ev].map((g) => `${g.matcher || ""}>${(JSON.stringify(g).match(/[\w-]+\.js/) || [""])[0]}`).sort().join(","));
  assert.deepStrictEqual(shape(plugin), shape(plan));
});

test("a PowerShell command gets the same dead-end and known-error reminders as a Bash one", () => {
  const v = vault();
  fs.appendFileSync(path.join(v, "dead-ends.md"), "- 2026-12-01 (demo) npm install --global yarn to fix the build | why: the build needs corepack\n");
  fs.appendFileSync(path.join(v, "known-errors.md"), "- error: running scripts is disabled on this system | fix: Set-ExecutionPolicy -Scope CurrentUser RemoteSigned\n");
  for (const tool of ["Bash", "PowerShell"]) {
    const pre = run("pre-tool.js", { tool_name: tool, session_id: "s-" + tool, cwd: "/x/demo", tool_input: { command: "npm install --global yarn" } }, v);
    assert.match(pre, /Dead end from an earlier session: npm install --global yarn/, tool);
    const post = run("post-tool.js", { hook_event_name: "PostToolUse", tool_name: tool, session_id: "s-" + tool, tool_response: { stdout: "", stderr: "npm : File C:\\npm.ps1 cannot be loaded because running scripts is disabled on this system." } }, v);
    assert.match(post, /Set-ExecutionPolicy/, tool);
  }
});

test("PowerShell's and cmd's missing-command message reads as an error", () => {
  const E = require("../src/errors");
  assert.ok(E.looksLikeError("git : The term 'git' is not recognized as the name of a cmdlet, function, script file, or operable program."));
  assert.ok(E.looksLikeError("'gti' is not recognized as an internal or external command"));
  assert.ok(L.isShellTool("PowerShell") && L.isShellTool("Bash") && !L.isShellTool("Read"));
});

function frontmatter(file) {
  const t = fs.readFileSync(file, "utf8");
  const fm = t.split(/^---$/m)[1];
  /** @type {Record<string, string>} */
  const out = {};
  for (const line of fm.split(/\r?\n/)) { const m = line.match(/^([a-z_-]+):\s*(.*)$/); if (m) out[m[1]] = m[2]; }
  return out;
}

test("the /brain skill pre-approves only read-only commands, for Bash and PowerShell", () => {
  const fm = frontmatter(path.join(ROOT, "skill", "brain", "SKILL.md"));
  const rules = fm["allowed-tools"].match(/\w+\([^)]*\)/g) || [];
  assert.ok(rules.length >= 10);
  for (const r of rules) assert.doesNotMatch(r, /accept|reject|undo|auto|add |apply|restore|init|install|sleep|pack|map|fix/, r);
  for (const r of rules.filter((x) => x.startsWith("Bash("))) assert.ok(rules.includes(r.replace(/^Bash/, "PowerShell")), r);
  assert.ok((fm.description + fm.when_to_use).length <= 1536, "description and when_to_use fit the skill listing");
  assert.match(fm.when_to_use, /qu\u00e9 sabemos/);
});

test("brain-review runs forked, waits for its result, and cannot write or decide", () => {
  const fm = frontmatter(path.join(ROOT, "skill", "brain-review", "SKILL.md"));
  assert.strictEqual(fm.context, "fork");
  assert.strictEqual(fm.background, "false");
  for (const w of ["candidates accept", "candidates reject", "candidates undo", "Edit", "Write"]) assert.ok(fm["disallowed-tools"].includes(w), w);
  assert.doesNotMatch(fm["allowed-tools"], /accept|reject|undo|Edit|Write/);
});

test("hippo install copies both skills and fills in the plugin root", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "hippo-092h-"));
  const v = vault();
  cp.spawnSync(node, [path.join(ROOT, "bin", "hippo.js"), "install", "--vault", v], { encoding: "utf8", env: { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: path.join(home, ".claude") } });
  for (const s of ["brain", "brain-review"]) {
    const t = fs.readFileSync(path.join(home, ".claude", "skills", s, "SKILL.md"), "utf8");
    assert.doesNotMatch(t, /\$\{CLAUDE_PLUGIN_ROOT\}/, s);
  }
  assert.match(fs.readFileSync(path.join(home, ".claude", "settings.json"), "utf8"), /PowerShell/);
});
