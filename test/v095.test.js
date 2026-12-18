// 0.9.5: macOS CI weekly and on demand, "candidates done" ends a review of notes only, find tells new notes from kept
// ones, and a cue over its budget shows fewer loops and keeps its last line.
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
const hippo = (args, home) => cp.spawnSync(node, [path.join(ROOT, "bin", "hippo.js"), ...args], { encoding: "utf8", env: { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_BIN: "/nonexistent/claude", CLAUDE_PLUGIN_ROOT: "" } });
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

function vault() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "hippo-095-"));
  const v = path.join(home, "vault");
  hippo(["init", v], home);
  return { home, v, P: L.paths(v) };
}

test("macOS CI runs weekly and on demand, not on every push; the main CI has no macOS job", () => {
  const mac = read(".github/workflows/ci-macos.yml");
  assert.match(mac, /schedule:\s*\n\s*- cron:/);
  assert.match(mac, /workflow_dispatch:/);
  assert.doesNotMatch(mac, /^on:.*push/m);
  assert.doesNotMatch(mac, /^\s+push:/m);
  assert.doesNotMatch(read(".github/workflows/ci.yml"), /macos-/);
});

test("candidates done ends a review with no candidate decision: kept notes stop counting, new ones count", () => {
  const { home, v, P } = vault();
  const cue = () => require("../src/cue").build(P, "/x");
  fs.appendFileSync(P.inboxNotes, "\n- read the release notes for node 26\n- try the weekly backup restore\n");
  assert.match(cue(), /New notes in inbox\.md since the last review: 2/);
  const r = hippo(["candidates", "done", "--vault", v], home);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /2 note\(s\) kept in inbox\.md/);
  assert.doesNotMatch(cue(), /inbox\.md/);
  fs.appendFileSync(P.inboxNotes, "- a third note\n");
  assert.match(cue(), /New notes in inbox\.md since the last review: 1/);
});

test("the skills end a review with candidates done, and brain-review cannot run it", () => {
  assert.match(read("skill/brain/SKILL.md"), /end with `candidates done`/);
  assert.match(read("skill/brain/workflows.md"), /hippo candidates done/);
  const fm = read("skill/brain-review/SKILL.md").split("\n---")[0];
  const deny = (fm.match(/^disallowed-tools: (.*)$/m) || [])[1] || "";
  const allow = (fm.match(/^allowed-tools: (.*)$/m) || [])[1] || "";
  for (const tool of ["Bash", "PowerShell"]) assert.ok(deny.includes(`${tool}(node *hippo.js" candidates done*)`), tool);
  assert.doesNotMatch(allow, /candidates done/);
  assert.match(hippo(["help"], os.tmpdir()).stdout, /\| done \|/);
});

test("find and memory_find tell a new inbox note from one kept after a review", () => {
  const { home, v, P } = vault();
  fs.appendFileSync(P.inboxNotes, "\n- split commits by staging whole files, not hunks\n");
  hippo(["candidates", "done", "--vault", v], home);
  fs.appendFileSync(P.inboxNotes, "- check that staging whole files keeps hunks together\n");
  const out = hippo(["find", "staging", "hunks", "--vault", v], home).stdout;
  assert.match(out, /note kept after a review \(inbox\.md\): split commits by staging whole files/);
  assert.match(out, /unreviewed note \(inbox\.md\): check that staging whole files/);
  const mcp = require("../src/mcp").call(P, "memory_find", { query: "staging hunks" });
  assert.match(mcp, /note kept in inbox\.md after a review: split commits/);
  assert.match(mcp, /unreviewed note in inbox\.md: check that staging/);
});

test("a cue over its budget shows fewer loops and keeps its last line", () => {
  const { P } = vault();
  const long = (i) => `- [ ] 2026-12-${String(10 + i).padStart(2, "0")} (proj) ${"loop number " + i + " with a long description of what is still open ".repeat(4)}`;
  fs.writeFileSync(P.loops, "# Open loops\n\n" + Array.from({ length: 12 }, (_, i) => long(i)).join("\n") + "\n");
  fs.appendFileSync(P.inboxNotes, "\n- a note\n");
  fs.writeFileSync(P.config, JSON.stringify({ cue: { maxTokens: 200 } }));
  const out = require("../src/cue").build(P, "/x");
  assert.ok(L.tokensEst(out) <= L.config(P).cue.maxTokens, `cue is ~${L.tokensEst(out)} tokens`);
  assert.match(out, /Open loops \(12\):/);
  assert.match(out, /more \(hippo loop list shows them all\)/);
  assert.match(out, /New notes in inbox\.md since the last review: 1/);
  assert.match(out, /Verify memories against the current state before asserting\.\n$/);
  assert.ok((out.match(/^ {2}- 2026-12-/gm) || []).length < 5, "fewer than the usual 5 loops");
});
