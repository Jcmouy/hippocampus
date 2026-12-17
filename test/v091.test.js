// 0.9.1: the settings example in docs/reference.md lists every setting with its default, so it cannot drift from the code.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const L = require("../src/lib");

test("the settings example in docs/reference.md matches the defaults in the code", () => {
  const ref = fs.readFileSync(path.join(__dirname, "..", "docs", "reference.md"), "utf8");
  const m = ref.match(/```json\r?\n(\{\r?\n\s*"cue"[\s\S]*?\r?\n\})\r?\n```/);
  assert.ok(m, "docs/reference.md has the settings example");
  assert.deepStrictEqual(JSON.parse(m[1]), JSON.parse(JSON.stringify(L.DEFAULTS)));
});
