// 0.10.8: `hippo recall --project` also finds the sessions that edited files in the project, not only those that
// started in it (a session started in the home folder has the home folder as its cwd).
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

test("recall --project keeps a session started elsewhere that edited files in the project", () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "hippo-0108-")));
  const projects = path.join(home, ".claude", "projects"), dir = path.join(projects, "home-dir");
  fs.mkdirSync(dir, { recursive: true });
  const cart = path.join(home, "code", "shop-api", "src", "cart.js");
  const row = (o) => JSON.stringify({ cwd: home, sessionId: o.s, timestamp: new Date().toISOString(), ...o.r });
  const session = (s, edits) => [
    row({ s, r: { type: "user", message: { role: "user", content: "fix the cart totals rounding" } } }),
    row({ s, r: { type: "assistant", message: { role: "assistant", content: [{ type: "text", text: "fixed the cart totals rounding" }, ...edits.map((f) => ({ type: "tool_use", name: "Edit", input: { file_path: f } }))] } } }),
  ].join("\n");
  fs.writeFileSync(path.join(dir, "edited.jsonl"), session("aaaa1111", [cart]));
  fs.writeFileSync(path.join(dir, "other.jsonl"), session("bbbb2222", [path.join(home, "notes", "todo.md")]));
  const R = require("../src/recall");
  const P = { projects, vault: path.join(home, "brain"), episodes: path.join(home, "brain", "episodes") };
  const sessions = (project) => [...new Set(R.transcripts(P, ["cart", "totals"], { project }).top.map((h) => h.session))].sort();
  assert.deepStrictEqual(sessions(""), ["aaaa1111", "bbbb2222"]);
  assert.deepStrictEqual(sessions("shop-api"), ["aaaa1111"]);
  assert.deepStrictEqual(sessions("nothing-here"), []);
});
