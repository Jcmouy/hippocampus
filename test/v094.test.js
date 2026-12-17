// 0.9.4: kept inbox notes stop being counted, find lists unreviewed notes, doctor sees out-of-date skill copies.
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

function vault() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "hippo-094-"));
  const v = path.join(home, "vault");
  hippo(["init", v], home);
  return { home, v, P: L.paths(v) };
}
function candidate(P, id) {
  fs.mkdirSync(P.auto, { recursive: true });
  fs.writeFileSync(path.join(P.auto, `2026-12-17-${id}.md`), `# Candidates\n\n### ${id} [lesson] A lesson ${id}\nbody ${id}\n`);
}

test("a note kept at a review is not counted again; a note added later is", () => {
  const { home, v, P } = vault();
  const cue = () => require("../src/cue").build(P, "/x");
  fs.appendFileSync(P.inboxNotes, "\n- stage files one by one, not by hunk number\n- read the release notes for node 26\n");
  assert.match(cue(), /New notes in inbox\.md since the last review: 2/);
  candidate(P, "c-1");
  const id = "c-1";
  const r = hippo(["candidates", "reject", id, "--note", "test", "--vault", v], home);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.doesNotMatch(cue(), /inbox\.md/);
  fs.appendFileSync(P.inboxNotes, "- a third note\n");
  assert.match(cue(), /New notes in inbox\.md since the last review: 1/);
});

test("find lists a matching inbox note as unreviewed, and never a private part of it", () => {
  const { home, v, P } = vault();
  fs.appendFileSync(P.inboxNotes, "\n- split commits by staging whole files, not hunks <private>token abc</private>\n");
  const out = hippo(["find", "staging", "hunks", "--vault", v], home).stdout;
  assert.match(out, /unreviewed note \(inbox\.md\): split commits by staging whole files/);
  assert.doesNotMatch(out, /token abc/);
  assert.match(require("../src/mcp").call(P, "memory_find", { query: "staging hunks" }), /unreviewed note in inbox\.md/);
});

test("doctor says when an installed skill differs from this version", () => {
  const { home, v } = vault();
  hippo(["install", "--vault", v], home);
  const fresh = hippo(["doctor", "--vault", v], home).stdout;
  assert.match(fresh, /ok\s+skill brain matches this version/);
  assert.match(fresh, /ok\s+skill brain-review matches this version/);
  fs.appendFileSync(path.join(home, ".claude", "skills", "brain", "SKILL.md"), "\nold text\n");
  assert.match(hippo(["doctor", "--vault", v], home).stdout, /FIX\s+skill brain matches this version[\s\S]*re-run hippo install/);
});
