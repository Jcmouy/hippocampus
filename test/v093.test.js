// 0.9.3: inbox.md notes reach the review and the cue; brain-review cannot repair links or write a report.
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

function vault() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hippo-093-"));
  const v = path.join(dir, "vault");
  cp.spawnSync(node, [path.join(ROOT, "bin", "hippo.js"), "init", v], { encoding: "utf8", env: { ...process.env, HOME: dir, USERPROFILE: dir } });
  return v;
}

/** The skill's permission rules, and whether one matches a command the way Claude Code's wildcard rules do (* = anything). */
function rules(skill, field) {
  const fm = fs.readFileSync(path.join(ROOT, "skill", skill, "SKILL.md"), "utf8").split("\n---")[0];
  const line = (fm.match(new RegExp("^" + field + ": (.*)$", "m")) || [])[1] || "";
  return [...line.matchAll(/(Bash|PowerShell)\(([^)]*)\)/g)].map((m) => ({ tool: m[1], re: new RegExp("^" + m[2].split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$") }));
}
const hits = (list, tool, cmd) => list.some((r) => r.tool === tool && r.re.test(cmd));

test("brain-review never runs a writing lint without asking, whatever the order of the flags", () => {
  const allow = rules("brain-review", "allowed-tools"), deny = rules("brain-review", "disallowed-tools");
  const H = 'node "/p/bin/hippo.js"';
  for (const tool of ["Bash", "PowerShell"]) {
    for (const cmd of [`${H} lint --fix-links`, `${H} lint --vault /v --fix-links`, `${H} lint --report --quiet`, `${H} lint --quiet --vault /v --report`])
      assert.ok(hits(deny, tool, cmd), `${tool}: ${cmd}`);
    for (const cmd of [`${H} lint`, `${H} lint --vault /v`, `${H} candidates tidy --vault /v`])
      assert.ok(hits(allow, tool, cmd) && !hits(deny, tool, cmd), `${tool}: ${cmd}`);
  }
});

test("no write command runs without a prompt under either skill's allowed rules", () => {
  const H = 'node "/p/bin/hippo.js"';
  const writes = ["candidates accept 3", "candidates reject 3 4", "candidates undo 3", "candidates auto", "decay --apply x", "errors add e --fix f",
    "deadends add t --why w", "pack import f", "init /v", "install", "sleep --catchup", "lint --fix-links", "lint --vault /v --fix-links", "map --out f"];
  for (const skill of ["brain", "brain-review"]) {
    const allow = rules(skill, "allowed-tools"), deny = rules(skill, "disallowed-tools");
    for (const tool of ["Bash", "PowerShell"]) for (const w of writes)
      for (const cmd of [`${H} ${w}`, `${H} ${w} --vault /v`])
        assert.ok(!hits(allow, tool, cmd) || hits(deny, tool, cmd), `${skill} ${tool}: ${cmd}`);
  }
});

test("notes in inbox.md are counted for the cue, not the lines that record a triage", () => {
  const v = vault(), P = L.paths(v);
  assert.deepStrictEqual(L.inboxNotes(P), []); // the template has none
  assert.doesNotMatch(require("../src/cue").build(P, "/x"), /inbox\.md/);
  fs.appendFileSync(P.inboxNotes, "\n- Triaged 2026-12-09: two drafts became lessons\n- 2026-12-10 (lesson draft) stage files, not hunks\n* read https://example.com/post later\n  - a sub-point\n");
  assert.strictEqual(L.inboxNotes(P).length, 2);
  assert.match(require("../src/cue").build(P, "/x"), /New notes in inbox\.md since the last review: 2/);
});

test("the review skills and the template know inbox.md is triaged in /brain inbox", () => {
  const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), "utf8");
  assert.match(read("skill", "brain-review", "SKILL.md"), /inbox\.md/);
  assert.match(read("skill", "brain", "SKILL.md"), /notes in `inbox\.md`/);
  assert.match(read("skill", "brain", "workflows.md"), /notes in `inbox\.md`/);
  assert.match(read("template", "inbox.md"), /\/brain inbox/);
  const out = cp.spawnSync(node, [path.join(ROOT, "bin", "hippo.js"), "help"], { encoding: "utf8" });
  assert.match(out.stdout + out.stderr, /brain and brain-review skills/);
});
