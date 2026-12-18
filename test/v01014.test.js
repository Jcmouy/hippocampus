// 0.10.14: a loop comes back when its snooze ends; the folder name matches whole words; a repeat's copy drops the old
// snooze; a day the text names counts as due (no repeated question); merges are seen in any language git prints in;
// hippo loop (and the opt-in memory_update_loop); decay lists to-dos written twice.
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
const loops = (P, ...l) => fs.writeFileSync(P.loops, `# Open loops\n\n${l.map((x) => `- [ ] ${x}`).join("\n")}\n`);

test("a loop whose snooze has ended comes back to the top of the cue, even when it is old", () => {
  const v = freshVault(), P = L.paths(v);
  const newer = [1, 2, 3, 4, 5, 6].map((n) => `${day(-n)} (shop) newer thing ${n}`);
  loops(P, ...newer, `${day(-40)} (shop) test push notifications on an iPhone @after:${day(-1)}`);
  const cue = require("../src/cue").build(P, "/work/other");
  const list = cue.split("\n").filter((l) => /^ {2}- /.test(l));
  assert.match(list[0], /back from snooze since .*iPhone/, "first in the list");
  // Still snoozed: not listed at all.
  loops(P, ...newer, `${day(-40)} (shop) test push notifications on an iPhone @after:${day(2)}`);
  assert.doesNotMatch(require("../src/cue").build(P, "/work/other"), /iPhone/);
});

test("the folder's name ranks a loop only as a whole word", () => {
  const { rankLoops } = require("../src/cue");
  const r = rankLoops([`${day(-9)} Approve the happy-path tests`, `${day(-1)} Something newer`, `${day(-8)} Fix the app login`], "/home/x/app");
  assert.deepStrictEqual(r.map((x) => x.l.split(" ").slice(1, 3).join(" ")), ["Fix the", "Something newer", "Approve the"]);
});

test("a repeat's next copy leaves the old snooze behind, and lint warns about a snooze past the due day", () => {
  const R = require("../src/repeat");
  assert.strictEqual(R.nextLine("- [x] 2026-12-01 (x) back up the db @every:week @after:2026-12-30 done 2026-12-18", "2026-12-18"),
    "- [ ] 2026-12-18 (x) back up the db @every:week @due:2026-12-25");
  const v = freshVault(), P = L.paths(v);
  loops(P, `${day(-1)} pay the rent @due:${day(3)} @after:${day(5)}`);
  assert.match(cli("lint", "--vault", v).stdout, new RegExp(`snoozed until ${day(5)}, after its due day ${day(3)}`));
});

test("a day the text names counts as due without asking every session", () => {
  const v = freshVault(), P = L.paths(v);
  loops(P, `${day(-30)} (shop) terms page, the law needs it from ${day(5)}`, `${day(-1)} (shop) something else`);
  const cue = require("../src/cue").build(P, "/work/shop");
  assert.match(cue, /^ {2}- \[due in 5 days, the day its text names\] .*terms page/m);
  assert.doesNotMatch(cue, /ask once whether to add @due/);
  assert.match(require("../src/mcp").call(P, "memory_open_loops", {}), /Apply now[\s\S]*terms page/);
});

test("a merge counts as landed whatever language git prints in, and not when nothing merged", () => {
  const C = require("../src/commitcheck");
  assert.ok(C.workText("git merge feature/rotate-token", "Actualizando 1a2..3b4\nAvance r\u00e1pido\n page.md | 2 +\n 1 archivo cambiado, 1 inserci\u00f3n(+)"));
  assert.ok(C.workText("git merge feature/rotate-token", "Mise \u00e0 jour 1a2..3b4\n src/a.js | 4 ++--"));
  assert.strictEqual(C.workText("git merge feature/rotate-token", "Ya est\u00e1 actualizado."), "");
  assert.strictEqual(C.workText("git merge feature/x", "CONFLICTO (contenido): conflicto de fusi\u00f3n en a.md\nFusi\u00f3n autom\u00e1tica fall\u00f3"), "");
});

test("hippo loop closes, drops, snoozes and dates one loop by its words, and refuses when several match", () => {
  const v = freshVault(), P = L.paths(v);
  loops(P, `${day(-5)} (shop) rotate the payments token`, `${day(-4)} (shop) water plants @every:week`, `${day(-3)} (shop) renew the cert`, `${day(-2)} (shop) renew the domain`);
  let r = cli("loop", "snooze", "payments", "token", "--days", "3", "--vault", v);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`Snoozed until ${day(3)}: .*rotate the payments token`));
  assert.ok(L.openLoops(P).some((l) => l.endsWith(`rotate the payments token @after:${day(3)}`)));
  r = cli("loop", "due", "payments", "--day", day(9), "--vault", v);
  assert.match(fs.readFileSync(P.loops, "utf8"), new RegExp(`payments token @after:${day(3)} @due:${day(9)}`));
  r = cli("loop", "renew", "--vault", v);
  assert.strictEqual(r.status, 2, "an unknown action shows the usage");
  r = cli("loop", "close", "renew", "--vault", v);
  assert.strictEqual(r.status, 1);
  assert.match(r.stderr, /2 open loops have these words[\s\S]*renew the cert[\s\S]*renew the domain/);
  r = cli("loop", "close", "renew", "cert", "--vault", v);
  assert.match(fs.readFileSync(P.loops, "utf8"), new RegExp(`- \\[x\\] ${day(-3)} \\(shop\\) renew the cert done ${L.today()}`));
  r = cli("loop", "close", "water", "plants", "--vault", v);
  assert.match(r.stdout, /Next repeat added: \[due in 7 days, repeats every week\] .*water plants/);
  r = cli("loop", "drop", "domain", "--vault", v);
  assert.match(fs.readFileSync(P.loops, "utf8"), new RegExp(`renew the domain dropped ${L.today()}`));
  assert.strictEqual(cli("loop", "snooze", "payments", "--day", day(-1), "--vault", v).status, 1, "a snooze needs a day ahead");
  assert.strictEqual(cli("loop", "close", "nothing", "like", "this", "--vault", v).status, 1);
});

test("memory_update_loop is offered only when the user turns it on", () => {
  const v = freshVault(), P = L.paths(v), M = require("../src/mcp");
  loops(P, `${day(-5)} (shop) rotate the payments token`);
  assert.ok(!M.tools(P).some((t) => t.name === "memory_update_loop"));
  assert.throws(() => M.call(P, "memory_update_loop", { action: "close", words: "payments token" }), /is off/);
  fs.writeFileSync(P.config, JSON.stringify({ mcp: { editLoops: true } }));
  assert.ok(M.tools(P).some((t) => t.name === "memory_update_loop"));
  assert.match(M.call(P, "memory_update_loop", { action: "close", words: "payments token" }), /Closed: .*rotate the payments token/);
  assert.strictEqual(L.openLoops(P).length, 0);
});

test("decay lists open loops written twice in the same project", () => {
  const v = freshVault(), P = L.paths(v);
  loops(P, `${day(-9)} (shop) withdrawal button and terms-of-sale page, required by the consumer law from ${day(60)}`,
    `${day(-7)} (shop) withdrawal button and terms-of-sale page deferred until the accountant confirms the consumer law`,
    `${day(-6)} (blog) withdrawal button and terms-of-sale page for the consumer law`, `${day(-2)} (shop) renew the cert`);
  const d = require("../src/decay").loopDupes(P);
  assert.strictEqual(d.length, 1, "the blog one is another project");
  assert.match(d[0].a + d[0].b, /required by[\s\S]*deferred/);
  assert.match(cli("decay", "--vault", v).stdout, /look like the same to-do written twice[\s\S]*% alike/);
});
