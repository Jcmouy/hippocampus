"use strict";
// 0.10.36: search that learns from use. A search word also counts through other forms of it, a word with the same
// meaning in English or Spanish, and a typo's fix; a wiki page opened after a message learns the message's words; pages
// linked from the best match get a small boost; find shows past sessions too; prompt hints are on by default.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const L = require("../src/lib");
const F = require("../src/find");
const W = require("../src/words");
const { freshVault, tmp } = require("./helpers");

const ROOT = path.join(__dirname, "..");
const page = (v, dir, name, title, tldr, body) => {
  fs.mkdirSync(path.join(v, "wiki", dir), { recursive: true });
  const file = path.join(v, "wiki", dir, `${name}.md`);
  fs.writeFileSync(file, `---\ntitle: ${title}\ntype: concept\nstatus: draft\nconfidence: medium\ncreated: 2026-12-01\nupdated: 2026-12-01\nsources: [[[how-this-vault-works]]]\ntags: [x]\ntldr: ${tldr}\n---\n${body}\n`);
  fs.appendFileSync(path.join(v, "wiki", "index.md"), `\n- [[${name}]] - ${tldr} (draft)\n`);
  return file;
};
const names = (P, q) => F.search(P, [q]).map((r) => r.name);
const hook = (name, v, input, home) => cp.spawnSync(process.execPath, [path.join(ROOT, "hooks", name), "--vault", v], { input: JSON.stringify(input), encoding: "utf8", env: { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_BIN: "/nonexistent/claude" } });

function shop() {
  const v = freshVault();
  page(v, "concepts", "release-steps", "Release steps", "How we deploy the shop.", "Build the image, deploy it at 0% traffic, test, then move traffic. Skip the cache warm-up.");
  page(v, "concepts", "billing", "Billing", "How customers are charged.", "Invoices go out monthly.");
  return { v, P: L.paths(v) };
}

test("a Spanish word, a verb form and a swapped letter find the English page", () => {
  const { P } = shop();
  assert.strictEqual(names(P, "desplegar")[0], "release-steps");
  assert.strictEqual(names(P, "desplegamos la tienda")[0], "release-steps");
  assert.strictEqual(names(P, "deplyo")[0], "release-steps", "two letters swapped count as one typo");
  assert.strictEqual(names(P, "skipped")[0], "release-steps", "another form of a word");
  assert.strictEqual(names(P, "factura")[0], "billing");
  assert.deepStrictEqual(names(P, "qzxv"), [], "a word close to nothing finds nothing");
  assert.match(F.search(P, ["desplegar"])[0].matched, /^1\/1$/);
});

test("same meaning and typos: the pieces", () => {
  assert.ok(W.sameMeaning("desplegue").includes("deploy"));
  assert.ok(W.sameMeaning("deploy").includes("desplegar"));
  assert.deepStrictEqual(W.sameMeaning("banana"), []);
  assert.strictEqual(W.distance("deplyo", "deploy"), 1);
  assert.strictEqual(W.distance("kitten", "sitting", 3), 3);
  assert.strictEqual(W.stem("skipped"), "skip");
  assert.strictEqual(W.stem("running"), "run");
  const vocab = new Map([["deploy", 3], ["depot", 1]]);
  assert.strictEqual(W.closest("deplyo", vocab), "deploy");
  assert.strictEqual(W.closest("abc", vocab), "", "too short to guess");
});

test("a page opened after a message learns the message's words, and search then finds it by them", () => {
  const { v, P } = shop();
  const file = path.join(v, "wiki", "concepts", "billing.md");
  assert.deepStrictEqual(names(P, "cobranza"), [], "no page has the word yet");
  W.notePrompt(P, "s1", "donde quedo la cobranza de los clientes? <private>secret plan</private>");
  const learned = W.learnFromRead(P, "s1", file);
  assert.ok(learned.includes("cobranza") && learned.includes("clientes"), learned.join(","));
  assert.ok(!learned.some((w) => /secret|plan/.test(w)), "private text is never learned");
  const store = JSON.parse(fs.readFileSync(path.join(v, ".search-words.json"), "utf8"));
  assert.strictEqual(store.billing.cobranza, 1);
  assert.strictEqual(names(P, "cobranza")[0], "billing");
  assert.match(fs.readFileSync(path.join(v, ".gitignore"), "utf8"), /^\.search-words\.json$/m);
  assert.deepStrictEqual(W.learnFromRead(P, "s1", file), [], "the same page does not learn the same message twice");
});

test("learning has limits: index and log, old messages, a third page and other sessions learn nothing", () => {
  const { v, P } = shop();
  const a = path.join(v, "wiki", "concepts", "billing.md"), b = path.join(v, "wiki", "concepts", "release-steps.md");
  const c = page(v, "concepts", "third", "Third", "A third page.", "x");
  W.notePrompt(P, "s1", "cobranza mensual");
  assert.deepStrictEqual(W.learnFromRead(P, "s1", path.join(v, "wiki", "index.md")), []);
  assert.deepStrictEqual(W.learnFromRead(P, "s2", a), [], "another session's message");
  assert.ok(W.learnFromRead(P, "s1", a).length);
  assert.ok(W.learnFromRead(P, "s1", b).length);
  assert.deepStrictEqual(W.learnFromRead(P, "s1", c), [], "a message teaches two pages at most");
  W.notePrompt(P, "s3", "cobranza mensual");
  const state = P.reads.replace(/reads-/, "prompt-");
  const s = JSON.parse(fs.readFileSync(state, "utf8"));
  s.s3.at -= 31 * 60 * 1000;
  fs.writeFileSync(state, JSON.stringify(s));
  assert.deepStrictEqual(W.learnFromRead(P, "s3", a), [], "a message from over half an hour ago");
});

test("the hooks do the learning: a message, then Claude reads the page", () => {
  const { v } = shop();
  const home = tmp();
  hook("prompt-hint.js", v, { session_id: "h1", prompt: "necesito revisar la cobranza mensual", cwd: v }, home);
  hook("read-guard.js", v, { session_id: "h1", cwd: v, tool_name: "Read", tool_input: { file_path: path.join(v, "wiki", "concepts", "billing.md") } }, home);
  const store = JSON.parse(fs.readFileSync(path.join(v, ".search-words.json"), "utf8"));
  assert.ok(store.billing && store.billing.cobranza === 1, JSON.stringify(store));
});

test("a page linked from the best match ranks above an equal page that is not", () => {
  const v = freshVault(), P = L.paths(v);
  page(v, "concepts", "kiln", "Kiln", "The kiln.", "Kiln notes. Firing schedule in [[glaze-b]].");
  page(v, "concepts", "glaze-a", "Glaze a", "Glazes.", "Kiln glaze.");
  page(v, "concepts", "glaze-b", "Glaze b", "Glazes.", "Kiln glaze.");
  const r = F.search(P, ["kiln"]);
  assert.strictEqual(r[0].name, "kiln");
  assert.ok(r.findIndex((x) => x.name === "glaze-b") < r.findIndex((x) => x.name === "glaze-a"), r.map((x) => x.name).join(","));
});

test("hippo find shows past sessions under the pages", () => {
  const { v } = shop();
  fs.mkdirSync(path.join(v, "episodes"), { recursive: true });
  fs.writeFileSync(path.join(v, "episodes", "2026-11-20-abcd1234-deploy.md"), "---\ndate: 2026-11-20\nsession: abcd1234\ntitle: Deploy went to the old revision\nsummary: A stale traffic block sent visitors back; rewriting it fixed the deploy.\ntopics: [deploy, traffic]\nstatus: unreviewed\n---\n## What happened\n- rewrote the traffic block\n");
  const r = cp.spawnSync(process.execPath, [path.join(ROOT, "bin", "hippo.js"), "find", "deploy", "traffic", "--vault", v], { encoding: "utf8" });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /=== PAST SESSIONS[^\n]*\n- 2026-11-20 Deploy went to the old revision: A stale traffic block/);
  const none = cp.spawnSync(process.execPath, [path.join(ROOT, "bin", "hippo.js"), "find", "billing", "--vault", v], { encoding: "utf8" });
  assert.doesNotMatch(none.stdout, /PAST SESSIONS/);
});

test("prompt hints are on by default", () => {
  assert.strictEqual(L.config(L.paths(freshVault())).promptHint.enabled, true);
});
