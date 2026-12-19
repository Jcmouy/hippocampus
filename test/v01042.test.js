"use strict";
// 0.10.42: automation that asks less. The routine to-do fixes of the weekly check in one batch with one yes (and undo),
// a short Start here list, a line on what ran by itself, offers made once, auto-accept earned per kind, one switch for
// every automatic write, the hooks' events read back by sleep, and the last session about the branch you are on.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const L = require("../src/lib");
const { freshVault } = require("./helpers");

const ROOT = path.join(__dirname, "..");
const run = (args, input) => cp.spawnSync(process.execPath, args, { input: input && JSON.stringify(input), encoding: "utf8", env: { ...process.env, CLAUDE_BIN: "/nonexistent/claude" } });
const hippo = (...args) => run([path.join(ROOT, "bin", "hippo.js"), ...args]);
const day = (n) => L.dayOf(Date.now() + n * 864e5);

function loopsVault() {
  const v = freshVault(), P = L.paths(v);
  fs.writeFileSync(P.loops, [
    "# Open loops", "",
    `- [ ] ${day(-3)} (web) Send the contract to the agency, due on ${day(10)}`,
    `- [ ] ${day(-2)} (web) Merge the backend pull request: wait for the owner's review`,
    `- [ ] ${day(-5)} (web) Rotate the staging database password`,
    `- [ ] ${day(-1)} (web) Rotate the staging database password`,
    `- [ ] ${day(-90)} (web) Look into a nicer font for the footer`,
    `- [x] ${day(-120)} (web) Old finished thing done ${day(-100)}`,
    "",
  ].join("\n"));
  return { v, P };
}

test("the batch gathers the routine to-do fixes, applies them with one yes, and undo puts the files back", () => {
  const { v, P } = loopsVault();
  const B = require("../src/batch");
  const list = B.plan(P);
  const kinds = list.map((x) => x.action);
  assert.deepStrictEqual(kinds, ["due", "wait", "drop", "drop", "archive"], JSON.stringify(list.map(B.show)));
  assert.strictEqual(list[0].day, day(10));
  assert.strictEqual(list[1].who, "the owner");
  assert.match(B.show(list[2]), /drop: .*Rotate the staging database password \(the same to-do is already open/);
  assert.strictEqual(L.loopDate(list[2].loop), day(-1), "the newer copy goes");
  assert.match(B.show(list[3]), /untouched for 9\d days/);
  const before = fs.readFileSync(P.loops, "utf8");
  const shown = hippo("batch", "--vault", v).stdout;
  const code = (shown.match(/--check (\w+)/) || [])[1];
  assert.ok(code, shown);
  assert.strictEqual(fs.readFileSync(P.loops, "utf8"), before, "the list changes nothing");
  // A list that changed since it was shown is refused as a whole.
  const bad = hippo("batch", "--apply", "--check", "000000", "--vault", v);
  assert.strictEqual(bad.status, 1);
  assert.strictEqual(fs.readFileSync(P.loops, "utf8"), before);
  const r = hippo("batch", "--apply", "--check", code, "--skip", "4", "--vault", v);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /Changed 4:/);
  const after = fs.readFileSync(P.loops, "utf8");
  assert.match(after, new RegExp(`Send the contract to the agency, due on ${day(10)} @due:${day(10)}`));
  assert.match(after, /wait for the owner's review @waiting:"the owner"/);
  assert.match(after, new RegExp(`- \\[x\\] ${day(-1)} \\(web\\) Rotate the staging database password dropped ${L.today()}`));
  assert.match(after, /- \[ \] .*Look into a nicer font for the footer$/m, "the skipped one stays as it was");
  assert.ok(!/Old finished thing/.test(after), "archived");
  assert.match(fs.readFileSync(P.loopsArchive, "utf8"), /Old finished thing/);
  const u = hippo("batch", "--undo", "--vault", v);
  assert.strictEqual(u.status, 0, u.stderr);
  assert.strictEqual(fs.readFileSync(P.loops, "utf8"), before);
  assert.ok(!fs.existsSync(P.loopsArchive), "an archive the batch made is taken away again");
});

test("the batch prints the commit line in a git vault and never commits", () => {
  const { v, P } = loopsVault();
  cp.spawnSync("git", ["init", "-q", v]);
  const r = hippo("batch", "--apply", "--vault", v);
  assert.match(r.stdout, /git -C .* add open-loops\.md open-loops-archive\.md && git -C .* commit -m "batch: weekly to-do fixes"/);
  const log = cp.spawnSync("git", ["-C", v, "log", "--oneline"], { encoding: "utf8" });
  assert.notStrictEqual(log.status, 0, "no commit was made");
  assert.ok(P);
});

test("the weekly check starts with the batch as one thing and a short Start here list; decay does not list the batch again", () => {
  const { v, P } = loopsVault();
  const decay = hippo("decay", "--skip-batch", "--vault", v).stdout;
  assert.ok(!/names a deadline/.test(decay), decay);
  assert.ok(!/same to-do written twice/.test(decay), decay);
  assert.match(hippo("decay", "--vault", v).stdout, /names a deadline/, "plain decay still lists it");
  fs.writeFileSync(P.config, JSON.stringify({ weekly: { maxDecisions: 2 } }));
  // Many old to-dos the batch leaves to the user (each named by a deadline already passed), and one overdue.
  fs.appendFileSync(P.loops, Array.from({ length: 6 }, (_, i) => `- [ ] ${day(-40 - i)} (app${i}) Item number ${"abcdef"[i]} of the cleanup, by ${day(-2)}\n`).join("") + `- [ ] ${day(-10)} (ops) Renew the certificate @due:${day(-1)}\n`);
  const W = require("../src/weekly");
  W.build(P);
  const t = W.read(P).text;
  assert.match(t, /^## Start here\n- The batch: \d+ routine to-do fix\(es\), one yes/m, t);
  const start = t.split("## Start here\n")[1].split("\n\n")[0];
  assert.match(start, /Renew the certificate/, "an urgent item is always there");
  assert.match(start, /more below can wait for a later week; nothing urgent is left out/);
  const n = +(t.match(/^Things for the user: (\d+)$/m) || [])[1];
  assert.strictEqual(n, start.split("\n").filter((l) => /^- /.test(l)).length);
  assert.match(t, /^Can wait for a later week: \d+$/m);
  assert.match(t, /^## Batch of routine fixes \(hippo batch\): 1$/m);
  assert.match(W.cueLine(P), /item\(s\) prepared for the user \(a batch is one\)/);
  assert.ok(L.tokensEst(W.cueLine(P)) <= 40, "the line stays short");
});

test("the weekly check names what ran by itself, and makes each offer once", () => {
  const v = freshVault(), P = L.paths(v);
  L.appendJsonl(P.decisions, { id: "s1-C1", decision: "accepted", auto: true, ts: new Date().toISOString(), kind: "lesson/mistake", page: "lesson-x" });
  const st = L.readStrength(P); st.archived.push({ name: "lesson-old", at: L.today() }); L.writeStrength(P, st);
  L.logAccess(P, "known-error-confirmed", { key: "a b" });
  const W = require("../src/weekly");
  const line = W.doneByItself(P);
  assert.match(line, /1 proposal\(s\) auto-accepted \(s1-C1; hippo candidates undo <id>/);
  assert.match(line, /1 unconfirmed lesson\(s\) archived \(lesson-old; hippo decay --restore/);
  assert.match(line, /known-error fixes worked 1 time\(s\) and failed 0/);
  // Page hints shown often and never opened: offered for turning off, once.
  const hints = Array.from({ length: 25 }, (_, i) => JSON.stringify({ ts: new Date(Date.now() - i * 6e4).toISOString(), tool: "hint", page: "p" + (i % 3), session: "s" + i })).join("\n") + "\n";
  fs.appendFileSync(P.access, hints);
  assert.ok(W.offers(P).some((o) => /^Offer \[hints:pages\]: page hints were shown 25 times in 60 days and opened 0/.test(o)));
  W.build(P);
  assert.match(W.read(P).text, /^Offer \[hints:pages\]/m);
  hippo("weekly", "done", "--vault", v);
  assert.ok(!W.offers(P).some((o) => /hints:pages/.test(o)), "not offered again once in a reviewed check");
  // Auto-accept offered when it is off and a kind earned it.
  for (let i = 0; i < 20; i++) L.appendJsonl(P.decisions, { id: `d${i}`, decision: i < 18 ? "accepted" : "rejected", ts: "2026-01-01T00:00:00Z", kind: i < 12 ? "lesson/mistake" : "dead-end" });
  const o = W.offers(P).find((x) => /^Offer \[trust:/.test(x));
  assert.match(o, /^Offer \[trust:lesson\/mistake\]: you accepted 100% of 12 lesson\/mistake proposals/, "dead-end has 8 reviews: not yet");
  fs.writeFileSync(P.config, JSON.stringify({ automation: { writes: false } }));
  assert.ok(!W.offers(P).some((x) => /trust/.test(x)), "no auto-accept offer while automatic writes are off");
  assert.match(W.doneByItself(P), /automatic writes are switched off/);
});

test("auto-accept takes only the kinds the user trusts, and the one switch stops every automatic write", () => {
  const v = freshVault(), P = L.paths(v);
  fs.writeFileSync(P.config, JSON.stringify({ review: { autoAccept: true } }));
  for (let i = 0; i < 20; i++) L.appendJsonl(P.decisions, { id: `d${i}`, decision: i < 17 ? "accepted" : "rejected", ts: "2026-01-01T00:00:00Z", kind: i < 12 ? "lesson/mistake" : "known-error" });
  fs.mkdirSync(P.auto, { recursive: true });
  fs.writeFileSync(path.join(P.auto, `${L.today()}-s1.md`), [
    "### s1-C1 [lesson/mistake] Run migrations before seeding\nSeeding first fails on a fresh database.\nevidence: seen twice\n",
    "### s1-C2 [lesson/process] Squash the commits before a merge\nKeep the history short.\nevidence: x\n",
    "### s1-C3 [known-error] EADDRINUSE address already in use\nerror: listen EADDRINUSE address already in use\nfix: stop the old dev server first\nevidence: seen\n",
  ].join("\n"));
  const A = require("../src/autoaccept");
  const g = A.gate(P);
  assert.ok(g.ok, g.why);
  assert.match(g.why, /^on for lesson\/mistake \(\d+% of 12\)/);
  assert.deepStrictEqual(A.trustedKinds(P).map((k) => k.kind), ["lesson/mistake"], "known-error has 8 reviews, under 10");
  fs.writeFileSync(P.config, JSON.stringify({ review: { autoAccept: true }, automation: { writes: false } }));
  assert.match(A.gate(P).why, /automatic writes are switched off/);
  assert.deepStrictEqual(A.run(P), []);
  assert.strictEqual(require("../src/automem").collect(P), 0);
  fs.writeFileSync(P.config, JSON.stringify({ review: { autoAccept: true } }));
  assert.deepStrictEqual(A.run(P).map((x) => x.id), ["s1-C1"], "process and known-error wait for the user");
});

test("hooks log the session with what they show, and sleep reads it back for that session only", () => {
  const v = freshVault(), P = L.paths(v);
  fs.writeFileSync(P.knownErrors, "# Known errors\n\n- error: listen EADDRINUSE address already in use | fix: stop the old dev server first\n");
  const E = require("../src/errors"), k = E.key(E.read(P)[0]);
  const h = L.hintLines(P, "abcdef0123456789", 200, "Memory:");
  h.add("err:x", "- a known error", () => L.logAccess(P, "known-error", { key: k }));
  L.logAccess(P, "known-error-failed", { key: k, session: "abcdef012345" });
  L.logAccess(P, "guard", { page: "lesson-other", session: "zzzzzzzzzzzz" });
  L.logAccess(P, "dead-end", { key: "nothing" });
  const acc = L.readJsonl(P.access);
  assert.strictEqual(acc[0].session, "abcdef012345", "the hint's log entry carries the session");
  assert.strictEqual(acc[3].session, undefined, "outside a hint, nothing is added");
  const S = require("../src/sleep");
  const tr = { session: "abcdef0123456789-rest", cwd: "/x", turns: [] };
  const ev = S.sessionEvents(P, tr, 10);
  assert.deepStrictEqual(ev, [
    'A known error and its fix were shown: "listen EADDRINUSE address already in use"',
    'The fix the memory gave for a known error did not work: the command failed again with "listen EADDRINUSE address already in use"',
  ]);
  assert.deepStrictEqual(S.sessionEvents(P, tr, 0), []);
  const prompt = S.PROMPT({ session: "x", cwd: "/x" }, "U: hi", [], [], "auto", [], [], [], [], ev);
  assert.match(prompt, /<memory_events>\n- A known error and its fix were shown/);
  assert.match(prompt, /Never propose anything from <memory_events> alone/);
  assert.ok(!/<memory_events>/.test(S.PROMPT({ session: "x", cwd: "/x" }, "U: hi")), "no block when nothing was shown");
});

test("on a feature branch the cue names the last session about that branch's work, in place of the last one", () => {
  const C = require("../src/cue");
  const eps = [
    { fm: { date: "2026-12-18", title: "Billing page copy", summary: "New wording.", topics: ["billing"] } },
    { fm: { date: "2026-12-10", title: "Cache invalidation bug", summary: "Found the stale key.", topics: ["cache"] } },
  ];
  assert.strictEqual(C.branchSession(eps, "fix/cache-invalidation"), eps[1]);
  assert.strictEqual(C.branchSession(eps, "main"), null);
  assert.strictEqual(C.branchSession(eps, "fix/cache"), null, "one word is not enough");
  assert.strictEqual(C.branchSession(eps, "feature/search-ranking"), null);
});
