"use strict";
// 0.10.47: procedures that grow into skills. Sleep notes what each session asked for (short sessions too, model-free),
// proposes a procedure the second time a task comes back, proposes a change when a session does a step another way,
// and the weekly check offers once to make a much-used procedure a skill, to remove an unused one, or to write down a
// task asked again and again. Nothing becomes a page or a skill without the user's yes.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const L = require("../src/lib");
const A = require("../src/asks");
const S = require("../src/sleep");
const W = require("../src/weekly");
const { freshVault, tmp, ROOT } = require("./helpers");

const day = (n) => L.dayOf(Date.now() - n * 864e5);
const model = (over = {}) => ({ title: "Deploy work", summary: "Deployed.", topics: [], what_happened: ["deployed"], decisions: [], open_loops: [], lessons: [], wiki_proposals: [], ...over });
const tr = (session, texts, n = 0) => ({ session, cwd: "/tmp/p", start: `${day(n)}T10:00:00Z`, outside: [], turns: texts.flatMap((t) => [{ role: "U", ts: "", text: t }, { role: "A", ts: "", text: "ok" }]) });
const pending = (P) => require("../src/candidates").all(P).filter((x) => !x.decision);
function procedure(P, name, extra = "") {
  const f = path.join(P.wiki, "procedures", `${name}.md`);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, `---\ntitle: Deploy the app to Cloud Run\ntype: procedure\nstatus: draft\nconfidence: medium\ncreated: ${day(0)}\nupdated: ${day(0)}\ntags: [deploy]\ntldr: Build the image and deploy the app to Cloud Run.\n${extra}---\n1. Build.\n2. Deploy.\n`);
  return f;
}

test("two asks for the same task match across Spanish and English, other tasks do not", () => {
  assert.ok(A.similarity("Deployá la app a Cloud Run otra vez", "deploy the app to cloud run") >= A.ALIKE);
  assert.strictEqual(A.similarity("update the changelog", "write the release notes"), 0);
  assert.strictEqual(A.fromTranscript(tr("s", ["/clear", "ok", "renew the staging certificate"])), "renew the staging certificate");
});

test("the second time a task is asked, sleep proposes a procedure with the sessions that did it", () => {
  const v = freshVault(), P = L.paths(v);
  S.writeOutputs(P, tr("aaaa1111bbbb", ["deploy the app to cloud run please"], 3), model({ ask: "deploy the app to Cloud Run" }));
  assert.ok(!pending(P).some((x) => x.kind === "wiki-page/procedure"), "once is not a pattern");
  S.writeOutputs(P, tr("cccc2222dddd", ["hacé el deploy de la app a cloud run"]), model({ ask: "deploy the app to cloud run again" }));
  const c = pending(P).find((x) => x.kind === "wiki-page/procedure");
  assert.ok(c, "proposed the second time");
  assert.match(c.body, /repeated: asked in 2 sessions/);
  assert.match(c.body, /earlier episodes: .*aaaa1111/);
  assert.strictEqual(A.all(P).length, 2);
  // Once a procedure page covers it, the ask is not proposed again.
  procedure(P, "deploy-app");
  S.writeOutputs(P, tr("eeee3333ffff", ["deploy the app to cloud run"]), model({ ask: "deploy the app to cloud run" }));
  assert.strictEqual(pending(P).filter((x) => x.kind === "wiki-page/procedure").length, 1);
});

test("a step done another way on a procedure the session was shown becomes a procedure-update proposal", () => {
  const v = freshVault(), P = L.paths(v);
  procedure(P, "deploy-app");
  const shown = S.relatedPages(P, tr("abab1212cdcd", ["deploy the app to cloud run"]), L.config(P).sleep);
  assert.ok(shown.some((p) => p.name === "deploy-app" && p.type === "procedure"), "the procedure asked for is shown to the model");
  assert.match(S.PROMPT(tr("x", ["y"]), "body", shown), /<page name="deploy-app" type="procedure">/);
  S.writeOutputs(P, tr("abab1212cdcd", ["deploy the app to cloud run"]), model({ procedure_updates: [
    { page: "deploy-app", change: "Build with --platform linux/amd64, the plain build failed on the new laptop", evidence: "the build worked with the flag" },
    { page: "not-shown", change: "Something else entirely about another page", evidence: "x" }] }), shown);
  const u = pending(P).filter((x) => x.kind === "procedure-update");
  assert.strictEqual(u.length, 1);
  assert.match(u[0].body, /^page: deploy-app$/m);
});

test("a short session still counts its ask, and stops taking a catch-up place", () => {
  const v = freshVault(), d = tmp(), P = L.paths(v);
  const f = path.join(d, "beef0000-0000-4000-8000-000000000000.jsonl");
  fs.writeFileSync(f, [JSON.stringify({ type: "user", sessionId: "beef0000-0000-4000-8000-000000000000", cwd: "/x", message: { role: "user", content: "renew the staging certificate" } }),
    JSON.stringify({ type: "assistant", sessionId: "beef0000-0000-4000-8000-000000000000", message: { role: "assistant", content: [{ type: "text", text: "done" }] } })].join("\n") + "\n");
  cp.spawnSync(process.execPath, [path.join(ROOT, "bin", "hippo.js"), "sleep", "--vault", v, "--transcript", f], { encoding: "utf8", env: { ...process.env, CLAUDE_BIN: "/nonexistent/claude" } });
  assert.deepStrictEqual(A.all(P).map((x) => [x.ask, x.how]), [["renew the staging certificate", "short"]]);
  const st = JSON.parse(fs.readFileSync(P.sleepState, "utf8"));
  assert.strictEqual(Object.values(st.processed)[0].short, true);
  assert.strictEqual(require("../src/metrics").collect(P).sleep.sessionsConsolidated, 0, "not counted as consolidated");
});

test("the weekly check offers a much-used procedure as a skill once, and a skill unused for 90 days for removal", () => {
  const v = freshVault(), P = L.paths(v);
  const f = procedure(P, "deploy-app");
  for (const [s, n] of [["s1", 9], ["s2", 5], ["s3", 1]]) A.record(P, { session: s, day: day(n), ask: "deploy the app to cloud run" });
  const lines = W.skillLines(P);
  assert.ok(lines.some((l) => /^- Offer \[skill:deploy-app\]: the procedure \[\[deploy-app\]\] was used 3 times/.test(l)), lines.join("\n"));
  W.build(P);
  assert.match(W.read(P).text, /^- Offer \[skill:deploy-app\]/m, "in Start here");
  cp.spawnSync(process.execPath, [path.join(ROOT, "bin", "hippo.js"), "weekly", "done", "--vault", v]);
  assert.ok(!W.skillLines(P).some((l) => /skill:deploy-app/.test(l)), "made once");
  // A skill that points at the page, made 100 days ago and unused since: offered for removal.
  fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace(`created: ${day(0)}`, `created: ${day(100)}`).replace("tags: [deploy]", "tags: [deploy]\nskill: ~/.claude/skills/deploy-app/SKILL.md"));
  fs.writeFileSync(path.join(v, ".asks.jsonl"), "");
  assert.ok(W.skillLines(P).some((l) => /^- Offer \[skill-archive:deploy-app\]/.test(l)));
});

test("a task asked in 3 sessions with no procedure page is offered as one", () => {
  const v = freshVault(), P = L.paths(v);
  for (const [s, n] of [["s1", 20], ["s2", 9], ["s3", 2]]) A.record(P, { session: s, day: day(n), ask: "renew the staging certificate", how: "short" });
  assert.ok(W.skillLines(P).some((l) => /^- Offer \[ask:renew-the-staging-certificate\]: "renew the staging certificate" was asked in 3 sessions/.test(l)));
  assert.ok(fs.readFileSync(path.join(v, ".gitignore"), "utf8").includes(".asks.jsonl"), "kept out of git");
});
