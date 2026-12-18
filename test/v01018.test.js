// 0.10.18: the review skill may run hippo decay; a reminder counts as ignored only over several days; reopen keeps the
// close note; a new archive matches open-loops.md's line endings; the cue asks once to follow up on a long wait; sleep
// can mark a loop as waiting on someone; other assistants can mark one as waiting too.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const L = require("../src/lib");
const { freshVault, ROOT } = require("./helpers");

const BIN = path.join(ROOT, "bin", "hippo.js");
const day = (n) => L.dayOf(Date.now() + n * 864e5);
const cli = (...args) => cp.spawnSync(process.execPath, [BIN, ...args], { encoding: "utf8", env: { ...process.env, CLAUDE_BIN: "/nonexistent/claude" } });
const loops = (P, ...l) => fs.writeFileSync(P.loops, `# Open loops\n\n${l.join("\n")}\n`);
const file = (P) => fs.readFileSync(P.loops, "utf8");

test("the review skill may run hippo decay and hippo loop list, but never decay --apply or --restore", () => {
  const md = fs.readFileSync(path.join(ROOT, "skill", "brain-review", "SKILL.md"), "utf8");
  const field = (k) => (md.match(new RegExp(`^${k}: (.+)$`, "m")) || [])[1] || "";
  assert.match(field("allowed-tools"), /Bash\(node \*hippo\.js" decay\*\)/);
  assert.match(field("allowed-tools"), /Bash\(node \*hippo\.js" loop list\*\)/);
  assert.doesNotMatch(field("disallowed-tools"), /(^|\s)decay \*(\s|$)/, "no rule that blocks every decay");
  assert.match(field("disallowed-tools"), /decay \*--apply\*/);
  assert.match(field("disallowed-tools"), /decay \*--restore\*/);
  assert.match(md, /hippo loop list --limit 0/);
});

test("a reminder shown in many sessions on one busy day is not listed as ignored", () => {
  const v = freshVault(), P = L.paths(v);
  loops(P, `- [ ] ${day(-1)} (web) rotate the staging keys`);
  const key = require("../src/cue").loopKey(`${day(-1)} (web) rotate the staging keys`);
  const row = (i, d) => JSON.stringify({ ts: new Date(Date.now() - d * 864e5).toISOString(), tool: "cue-loops", session: `s${i}`, keys: [key] });
  fs.writeFileSync(P.access, Array.from({ length: 12 }, (_, i) => row(i, 0)).join("\n") + "\n");
  const D = require("../src/decay");
  assert.deepStrictEqual(D.ignoredLoops(P), [], "12 sessions on one day");
  fs.writeFileSync(P.access, Array.from({ length: 12 }, (_, i) => row(i, i % 6)).join("\n") + "\n");
  assert.deepStrictEqual(D.ignoredLoops(P).map((r) => [r.shows, r.days]), [[12, 6]]);
  assert.match(cli("decay", "--vault", v).stdout, /on 5 or more days[\s\S]*shown in 12 sessions on 6 days: .*rotate the staging keys/);
});

test("reopen keeps the note written after the close", () => {
  const v = freshVault(), P = L.paths(v);
  loops(P, `- [x] ${day(-3)} (web) send the invoice to the client done ${day(-1)} (they paid by phone)`);
  const r = cli("loop", "reopen", "invoice", "client", "--vault", v);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(file(P), new RegExp(`^- \\[ \\] ${day(-3)} \\(web\\) send the invoice to the client \\(they paid by phone\\)$`, "m"));
});

test("a new archive file uses open-loops.md's line endings", () => {
  const v = freshVault(), P = L.paths(v);
  fs.writeFileSync(P.loops, `# Open loops\r\n\r\n- [x] 2025-01-02 (web) ship the old thing done 2025-01-03\r\n- [ ] ${day(-1)} (web) keep this\r\n`);
  const r = cli("loop", "archive", "--apply", "--vault", v);
  assert.strictEqual(r.status, 0, r.stderr);
  const arch = fs.readFileSync(P.loopsArchive, "utf8");
  assert.match(arch, /ship the old thing/);
  assert.doesNotMatch(arch.replace(/\r\n/g, ""), /\n/, "every line ends in CRLF");
});

test("the cue asks once whether to follow up on a loop that has waited on someone for a week", () => {
  const v = freshVault(), P = L.paths(v);
  loops(P, `- [ ] ${day(-12)} (web) get the signed contract back @waiting:dana`, `- [ ] ${day(-1)} (web) ship the release notes`);
  const C = require("../src/cue");
  let cue = C.build(P, "/x", { log: true, session: "a1" });
  assert.match(cue, /Waiting on dana for 12 days: .*get the signed contract back \(ask once whether to follow up.*hippo loop wait [^)]*--off/);
  assert.doesNotMatch(C.build(P, "/x", { log: true, session: "a2" }), /for 12 days/, "asked once, not again the next session");
  // A wait set today starts the count again, whatever the loop's date.
  loops(P, `- [ ] ${day(-30)} (web) hear back about the venue`);
  assert.strictEqual(cli("loop", "wait", "venue", "--on", "the caterer", "--vault", v).status, 0);
  assert.ok(L.readJsonl(P.access).some((a) => a.tool === "loop-wait" && a.who === "the caterer"));
  assert.doesNotMatch(C.build(P, "/x"), /Waiting on the caterer for/);
  fs.writeFileSync(P.config, JSON.stringify({ cue: { followUpDays: 0 } }));
  loops(P, `- [ ] ${day(-20)} (web) get the keys @waiting:sam`);
  assert.doesNotMatch(C.build(P, "/x"), /Waiting on sam for/, "0 turns it off");
});

test("sleep can mark a loop as waiting on someone, and accepting it keeps the loop's other tags", () => {
  const v = freshVault(), P = L.paths(v), S = require("../src/sleep");
  fs.appendFileSync(P.loops, "- [ ] 2026-12-01 (web) Deploy the pricing page @due:2026-12-30\n");
  assert.match(S.PROMPT("x", "y"), /"waiting_on"/);
  const t = { session: "abcd1234abcd1234", cwd: "/tmp/web", start: "2026-12-15T10:00:00Z", turns: [{ role: "U", text: "deploy the pricing page" }] };
  const shown = S.relatedLoops(P, t, 20);
  const res = S.writeOutputs(P, t, { title: "x", summary: "s", open_loops: ["Get the logo files @waiting:\"the design team\""],
    loop_updates: [{ loop: "L1", now: "", waiting_on: "Priya", evidence: "asked Priya to review and deploy" }] }, [], [], shown);
  assert.strictEqual(res.loopUpdates, 1);
  const C = require("../src/candidates");
  const upd = C.all(P).find((x) => x.kind === "loop-update");
  assert.match(upd.body, /now: .*Deploy the pricing page @waiting:Priya/);
  const nl = C.all(P).find((x) => x.kind === "open-loop");
  assert.match(nl.body, /Get the logo files @waiting:"the design team"/);
  assert.strictEqual(cli("candidates", "accept", upd.id, "--vault", v).status, 0);
  assert.match(file(P), /- \[ \] 2026-12-01 \(web\) Deploy the pricing page @waiting:Priya @due:2026-12-30|- \[ \] 2026-12-01 \(web\) Deploy the pricing page @due:2026-12-30 @waiting:Priya/);
  assert.ok(L.readJsonl(P.access).some((a) => a.tool === "loop-wait" && a.who === "Priya"), "the wait starts when it is accepted");
});

test("other assistants can mark a loop as waiting on someone, and add one that waits", () => {
  const v = freshVault(), P = L.paths(v), M = require("../src/mcp");
  loops(P, `- [ ] ${day(-2)} (web) get the signed contract back`);
  fs.writeFileSync(P.config, JSON.stringify({ mcp: { editLoops: true } }));
  const upd = M.tools(P).find((t) => t.name === "memory_update_loop");
  assert.ok(upd.inputSchema.properties.action.enum.includes("wait"));
  assert.match(M.call(P, "memory_update_loop", { action: "wait", words: "signed contract", on: "the legal team" }), /Waiting on the legal team/);
  assert.match(file(P), /get the signed contract back @waiting:"the legal team"/);
  assert.match(M.call(P, "memory_update_loop", { action: "wait", words: "signed contract", off: true }), /No longer waiting/);
  assert.doesNotMatch(file(P), /@waiting/);
  assert.throws(() => M.call(P, "memory_update_loop", { action: "reopen", words: "signed contract" }), /close, drop, snooze, due, wait or small/);
  assert.ok(M.tools(P).find((t) => t.name === "memory_add_loop").inputSchema.properties.waiting);
  M.call(P, "memory_add_loop", { text: "receive the new laptop", waiting: "IT" });
  assert.match(file(P), /receive the new laptop @waiting:IT/);
});
