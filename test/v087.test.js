"use strict";
// 0.8.7: a listed known error that a session fixed another way is proposed as a [known-error-update], and the cue
// shows the newest open loops first within the same relevance.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const L = require("../src/lib");
const { ROOT, freshVault } = require("./helpers");

const hippo = (v, ...args) => cp.spawnSync(process.execPath, [path.join(ROOT, "bin", "hippo.js"), ...args, "--vault", v], { encoding: "utf8", env: { ...process.env, CLAUDE_BIN: "/nonexistent/claude" } });
const sleep = () => require("../src/sleep");
const tr = (id) => ({ session: id, cwd: "/w/api", start: "2026-12-16T10:00:00Z", turns: [] });
const upd = (P) => require("../src/candidates").all(P).filter((c) => c.kind === "known-error-update");
const ERR = "npm ERR! code ERESOLVE unable to resolve dependency tree";

test("a listed error fixed another way becomes a [known-error-update]; accepting replaces the fix", () => {
  const v = freshVault(); const P = L.paths(v); const E = require("../src/errors");
  E.add(P, "npm ERR code ERESOLVE unable to resolve dependency tree", "run npm install with legacy peer deps");
  const same = sleep().writeOutputs(P, tr("eeee0001xxxx"), { title: "a", summary: "s", known_errors: [{ error: ERR, fix: "run npm install with legacy peer deps" }] });
  assert.deepStrictEqual([same.errors, same.errorUpdates], [0, 0], "same fix: nothing to propose");
  const r = sleep().writeOutputs(P, tr("eeee0002xxxx"), { title: "b", summary: "s", known_errors: [{ error: ERR, fix: "pin react to 18 in package.json" }] });
  assert.deepStrictEqual([r.errors, r.errorUpdates], [0, 1]);
  const c = upd(P)[0];
  assert.match(c.body, /^old fix: run npm install with legacy peer deps$/m);
  // a second session with the same new fix does not queue it twice
  assert.strictEqual(sleep().writeOutputs(P, tr("eeee0003xxxx"), { title: "c", summary: "s", known_errors: [{ error: ERR, fix: "pin react to 18" }] }).errorUpdates, 0);
  const a = hippo(v, "candidates", "accept", c.id);
  assert.strictEqual(a.status, 0, a.stderr);
  assert.match(a.stdout, /fix in known-errors\.md is replaced/);
  assert.strictEqual(E.read(P).length, 1);
  assert.strictEqual(E.read(P)[0].fix, "pin react to 18 in package.json");
  assert.strictEqual(E.read(P)[0].date, L.today());
  assert.strictEqual(require("../src/autoaccept").ineligible({ ...c, decision: undefined }), "kind", "never auto-accepted");
});

test("a refused new fix is not proposed again, and a removed line cannot be updated", () => {
  const v = freshVault(); const P = L.paths(v); const E = require("../src/errors");
  E.add(P, "npm ERR code ERESOLVE unable to resolve dependency tree", "run npm install with legacy peer deps");
  sleep().writeOutputs(P, tr("ffff0001xxxx"), { title: "a", summary: "s", known_errors: [{ error: ERR, fix: "pin react to 18 in package.json" }] });
  const c = upd(P)[0];
  assert.strictEqual(hippo(v, "candidates", "reject", c.id, "--note", "both work").status, 0);
  assert.strictEqual(sleep().writeOutputs(P, tr("ffff0002xxxx"), { title: "b", summary: "s", known_errors: [{ error: ERR, fix: "pin react to 18" }] }).errorUpdates, 0);
  sleep().writeOutputs(P, tr("ffff0003xxxx"), { title: "c", summary: "s", known_errors: [{ error: ERR, fix: "delete the lock file and node_modules, then install again" }] });
  const c2 = upd(P).find((x) => !x.decision);
  assert.ok(c2, "a different new fix is still proposed");
  fs.writeFileSync(P.knownErrors, E.HEADER);
  assert.ok(require("../src/candidates").tidy(P).covered.some((x) => x.id === c2.id && /already gone/.test(x.why)), "tidy marks it covered");
  const a = hippo(v, "candidates", "accept", c2.id);
  assert.notStrictEqual(a.status, 0);
  assert.match(a.stderr, /no longer in known-errors\.md/);
});

test("the cue shows the newest open loops first within the same relevance", () => {
  const v = freshVault(); const P = L.paths(v);
  const lines = ["2026-12-01 (web) oldest web loop", "2026-12-05 (api) older api loop", "2026-12-10 (web) newest web loop", "2026-12-08 (api) newer api loop"];
  fs.appendFileSync(P.loops, lines.map((l) => `- [ ] ${l}\n`).join(""));
  const out = hippo(v, "cue").stdout;
  assert.ok(out.indexOf("newest web loop") < out.indexOf("newer api loop") && out.indexOf("newer api loop") < out.indexOf("older api loop") && out.indexOf("older api loop") < out.indexOf("oldest web loop"), out);
  const inApi = require("../src/cue").build(P, "/w/api");
  assert.ok(inApi.indexOf("newer api loop") < inApi.indexOf("older api loop") && inApi.indexOf("older api loop") < inApi.indexOf("newest web loop"), "project loops still come first: " + inApi);
});

test("a new fix that repeats the old one's words to say it stopped working is still proposed", () => {
  const v = freshVault(); const P = L.paths(v); const E = require("../src/errors");
  E.add(P, "npm ERR code ERESOLVE unable to resolve dependency tree", "run npm install --legacy-peer-deps");
  const same = sleep().writeOutputs(P, tr("abab0001xxxx"), { title: "a", summary: "s", known_errors: [{ error: ERR, fix: "npm install --legacy-peer-deps" }] });
  assert.strictEqual(same.errorUpdates, 0, "nothing new in the fix");
  const r = sleep().writeOutputs(P, tr("abab0002xxxx"), { title: "b", summary: "s", known_errors: [{ error: ERR, fix: "--legacy-peer-deps no longer works on npm 11; pin react to 18 instead" }] });
  assert.strictEqual(r.errorUpdates, 1);
});
