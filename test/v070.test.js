"use strict";
// 0.7.0: read guard, Mem0-style loop updates and rejected filter, lesson score, procedures, candidates tidy.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const L = require("../src/lib");
const { ROOT, tmp, freshVault } = require("./helpers");

const hippo = (v, ...args) => cp.spawnSync(process.execPath, [path.join(ROOT, "bin", "hippo.js"), ...args, "--vault", v], { encoding: "utf8", env: { ...process.env, CLAUDE_BIN: "/nonexistent/claude" } });
const hook = (script, v, input) => cp.spawnSync(process.execPath, [path.join(ROOT, "hooks", script), "--vault", v], { input: JSON.stringify(input), encoding: "utf8" });
const LESSON = "lesson-verify-memory-before-asserting";
const tr = (sid, userText = "", cwd = "/tmp/shop") => ({ session: sid, cwd, start: "2026-12-15T10:00:00Z", turns: userText ? [{ role: "U", text: userText }] : [] });
const sleep = () => require("../src/sleep");
const cands = (P) => require("../src/candidates").all(P);
const big = (s) => s.repeat(Math.ceil(3000 / s.length));

test("read guard stops the second read of unchanged content once, per session and agent", () => {
  const v = freshVault(); const P = L.paths(v);
  const RG = require("../src/readguard");
  const f = path.join(tmp(), "notes.md"); fs.writeFileSync(f, big("alpha beta gamma\n"));
  const inp = (extra = {}) => ({ session_id: "s1", tool_name: "Read", tool_input: { file_path: f }, cwd: path.dirname(f), ...extra });
  assert.strictEqual(RG.check(P, inp()), null, "first read passes");
  const d = RG.check(P, inp());
  assert.ok(d && /has not changed/.test(d.deny), "second read is stopped");
  assert.strictEqual(RG.check(P, inp()), null, "insisting goes through");
  assert.strictEqual(RG.check(P, inp()), null, "and keeps going through for that content");
  assert.strictEqual(RG.check(P, inp({ agent_id: "sub1" })), null, "a subagent has its own context");
  assert.strictEqual(RG.check(P, inp({ tool_input: { file_path: f, offset: 10, limit: 5 } })), null, "another range is another read");
  fs.writeFileSync(f, big("changed content here\n"));
  assert.strictEqual(RG.check(P, inp()), null, "changed content passes");
  assert.ok(RG.check(P, inp()), "and is guarded again");
  RG.reset(P, "s1");
  assert.strictEqual(RG.check(P, inp()), null, "after compaction or /clear the read passes");
  const small = path.join(tmp(), "tiny.md"); fs.writeFileSync(small, "short");
  const si = { session_id: "s1", tool_input: { file_path: small } };
  assert.strictEqual(RG.check(P, si), null); assert.strictEqual(RG.check(P, si), null, "small files are never stopped");
  const st = RG.stats(P);
  assert.strictEqual(st.stopped, 2); assert.strictEqual(st.readAnyway, 1); assert.ok(st.savedTokensApprox > 0);
  assert.ok(!fs.readFileSync(P.access, "utf8").includes(f), "the access log keeps no file paths");
});

test("read guard hook prints a PreToolUse deny, can be turned off, and pre-compact resets it", () => {
  const v = freshVault(); const P = L.paths(v);
  const f = path.join(tmp(), "big.md"); fs.writeFileSync(f, big("delta epsilon\n"));
  const input = { session_id: "h1", hook_event_name: "PreToolUse", tool_name: "Read", tool_input: { file_path: f } };
  assert.strictEqual(hook("read-guard.js", v, input).stdout, "");
  const out = JSON.parse(hook("read-guard.js", v, input).stdout).hookSpecificOutput;
  assert.strictEqual(out.hookEventName, "PreToolUse");
  assert.strictEqual(out.permissionDecision, "deny");
  hook("pre-compact.js", v, { session_id: "h1", hook_event_name: "PreCompact" });
  assert.strictEqual(hook("read-guard.js", v, input).stdout, "", "compaction reset the guard");
  const cfg = path.join(v, ".hippocampus.json");
  const c = fs.existsSync(cfg) ? JSON.parse(fs.readFileSync(cfg, "utf8")) : {};
  fs.writeFileSync(cfg, JSON.stringify({ ...c, readGuard: { enabled: false } }));
  assert.strictEqual(hook("read-guard.js", v, input).stdout, "", "turned off");
  assert.match(hook("read-guard.js", v, { ...input, tool_input: {} }).stderr, /^$/, "bad input never fails");
});

test("read guard counts wiki page reads, which metrics turns into procedure use", () => {
  const v = freshVault(); const P = L.paths(v);
  const RG = require("../src/readguard");
  fs.mkdirSync(path.join(P.wiki, "procedures"), { recursive: true });
  const proc = path.join(P.wiki, "procedures", "deploy-shop.md");
  fs.writeFileSync(proc, `---\ntitle: Deploy the shop\ntype: procedure\nstatus: draft\nconfidence: medium\ncreated: 2026-12-15\nupdated: 2026-12-15\ntags: [deploy]\ntldr: Steps to deploy the shop.\n---\nSteps. See [[how-this-vault-works]].\n`);
  for (let i = 0; i < 5; i++) RG.check(P, { session_id: `p${i}`, tool_input: { file_path: proc } });
  RG.check(P, { session_id: "p9", tool_input: { file_path: path.join(P.wiki, "index.md") } });
  const u = require("../src/metrics").procedureUse(P, L.wikiPages(P));
  assert.strictEqual(u.total, 1);
  assert.deepStrictEqual(u.used, [{ name: "deploy-shop", reads: 5 }]);
  assert.deepStrictEqual(u.worthASkill, ["deploy-shop"]);
  const m = require("../src/metrics").collect(P);
  assert.ok(m.procedures && m.readGuard);
});

test("lint accepts a procedure page without sources", () => {
  const v = freshVault(); const P = L.paths(v);
  fs.writeFileSync(path.join(P.wiki, "procedures", "release-app.md"), `---\ntitle: Release the app\ntype: procedure\nstatus: draft\nconfidence: medium\ncreated: 2026-12-15\nupdated: 2026-12-15\ntags: [release]\ntldr: Steps to release.\n---\nSteps, linked from [[how-this-vault-works]].\n`);
  fs.appendFileSync(path.join(P.wiki, "index.md"), "\n## Procedures\n- [[release-app]] - Steps to release. (draft)\n");
  const r = require("../src/lint").lint(P);
  assert.ok(!r.errors.some((e) => /release-app/.test(e)), r.errors.join("\n"));
});

test("sleep shows the project's loops and past rejections, and the prompt carries them", () => {
  const v = freshVault(); const P = L.paths(v);
  fs.appendFileSync(P.loops, "- [ ] 2026-12-01 (shop) Rotate the payment webhook secret @when:stripe\n- [ ] 2026-12-02 (garden) Plant tomatoes\n");
  const t = tr("aaaa1111bbbb2222", "the payment webhook keeps failing, rotate it");
  const loops = sleep().relatedLoops(P, t, 20);
  assert.strictEqual(loops.length, 1);
  assert.strictEqual(loops[0].id, "L1");
  assert.match(loops[0].line, /Rotate the payment webhook/);
  const p = sleep().PROMPT(t, "U: hi", [], [], "auto", loops, [{ kind: "open-loop", title: "Rename the webhook route" }]);
  assert.match(p, /<vault_loops>\nL1: /);
  assert.match(p, /<vault_rejected>\n- \[open-loop\] Rename the webhook route/);
  assert.match(p, /loop_updates/);
});

test("loop updates become candidates, and accepting them edits open-loops.md", () => {
  const v = freshVault(); const P = L.paths(v);
  fs.appendFileSync(P.loops, "- [ ] 2026-12-01 (shop) Rotate the payment webhook secret @when:stripe\n- [ ] 2026-12-02 (shop) Write the refund email\n");
  const t = tr("cccc3333dddd4444", "payment webhook refund email");
  const shown = sleep().relatedLoops(P, t, 20);
  const idOf = (re) => shown.find((l) => re.test(l.line)).id;
  const res = sleep().writeOutputs(P, t, { title: "Shop work", summary: "s", loop_updates: [
    { loop: idOf(/webhook/), done: true, evidence: "rotated it" },
    { loop: idOf(/refund/), now: "Write the refund email in Spanish too", evidence: "user asked" },
    { loop: "L99", done: true }, { loop: idOf(/refund/), done: true },
  ] }, [], [], shown);
  assert.strictEqual(res.loopUpdates, 2, "unknown ids and a second update of one loop are dropped");
  const c = cands(P).filter((x) => x.kind === "loop-update");
  assert.strictEqual(c.length, 2);
  const done = c.find((x) => /done: yes/.test(x.body)), upd = c.find((x) => /now: /.test(x.body));
  assert.strictEqual(hippo(v, "candidates", "accept", done.id).status, 0);
  assert.strictEqual(hippo(v, "candidates", "accept", upd.id).status, 0);
  const loops = fs.readFileSync(P.loops, "utf8");
  assert.match(loops, new RegExp(`- \\[x\\] 2026-12-01 \\(shop\\) Rotate the payment webhook secret @when:stripe done ${L.today()}`));
  assert.match(loops, /- \[ \] 2026-12-02 \(shop\) Write the refund email in Spanish too/);
  assert.doesNotMatch(loops, /- \[ \] 2026-12-02 \(shop\) Write the refund email\n/);
});

test("a loop update whose loop changed meanwhile records nothing", () => {
  const v = freshVault(); const P = L.paths(v);
  fs.appendFileSync(P.loops, "- [ ] 2026-12-01 (shop) Rotate the payment webhook secret\n");
  const t = tr("eeee5555ffff6666", "rotate payment webhook");
  const shown = sleep().relatedLoops(P, t, 20);
  sleep().writeOutputs(P, t, { title: "x", summary: "s", loop_updates: [{ loop: "L1", done: true }] }, [], [], shown);
  fs.writeFileSync(P.loops, fs.readFileSync(P.loops, "utf8").replace("Rotate the payment", "Rotate now the payment"));
  const c = cands(P).find((x) => x.kind === "loop-update");
  const r = hippo(v, "candidates", "accept", c.id);
  assert.notStrictEqual(r.status, 0);
  assert.match(r.stderr, /nothing recorded/);
  assert.ok(!cands(P).find((x) => x.id === c.id).decision);
});

test("anything close to a rejected candidate is not proposed again", () => {
  const v = freshVault(); const P = L.paths(v);
  const t = tr("1111aaaa2222bbbb");
  sleep().writeOutputs(P, t, { title: "a", summary: "s", open_loops: ["Migrate the shop database to Postgres 16"] });
  const first = cands(P).find((x) => x.kind === "open-loop");
  assert.strictEqual(hippo(v, "candidates", "reject", first.id, "--note", "no").status, 0);
  const res = sleep().writeOutputs(P, tr("3333cccc4444dddd"), { title: "b", summary: "s", open_loops: ["Migrate the shop database to Postgres 16 soon", "Buy a new keyboard"] });
  assert.strictEqual(res.loops, 1);
  assert.ok(sleep().relatedRejected(P, tr("5555", "migrate shop database postgres"), 10).length === 1);
});

test("a lesson broken twice proposes a trigger once; accepting adds it to the lesson", () => {
  const v = freshVault(); const P = L.paths(v);
  const shownL = [{ name: LESSON }];
  const out = (cmd) => ({ title: "x", summary: "s", violated: [{ lesson: LESSON, evidence: "stated a stale version", command: cmd }] });
  let r = sleep().writeOutputs(P, tr("b1b1b1b1b1b1b1b1"), out("git push"), [], shownL);
  assert.strictEqual(r.broken, 1); assert.strictEqual(r.lessonProposals, 0);
  r = sleep().writeOutputs(P, tr("b2b2b2b2b2b2b2b2"), out("git push"), [], shownL);
  assert.strictEqual(r.lessonProposals, 1);
  r = sleep().writeOutputs(P, tr("b3b3b3b3b3b3b3b3"), out("git push"), [], shownL);
  assert.strictEqual(r.lessonProposals, 0, "proposed only once");
  assert.strictEqual(L.readStrength(P).lessons[LESSON].broken, 3);
  const unknown = sleep().writeOutputs(P, tr("b4b4b4b4b4b4b4b4"), { title: "x", summary: "s", violated: [{ lesson: "lesson-not-shown" }] }, [], shownL);
  assert.strictEqual(unknown.broken, 0, "only lessons the model was shown count");
  const c = cands(P).find((x) => x.kind === "lesson-trigger");
  assert.match(c.body, /trigger: git push/);
  const r2 = hippo(v, "candidates", "accept", c.id, "--trigger", "npm publish");
  assert.strictEqual(r2.status, 0, r2.stderr);
  const page = fs.readFileSync(path.join(P.wiki, "lessons", `${LESSON}.md`), "utf8");
  assert.match(page, /^triggers: \[npm publish\]$/m);
  assert.match(fs.readFileSync(path.join(P.wiki, "log.md"), "utf8"), /capture \| Reminder added to lesson-verify/);
  assert.deepStrictEqual(require("../src/lint").lint(P).errors, []);
});

test("a lesson trigger is refused when the lesson already has triggers", () => {
  const v = freshVault(); const P = L.paths(v);
  const shownL = [{ name: LESSON }];
  for (const s of ["c1c1c1c1c1c1c1c1", "c2c2c2c2c2c2c2c2"]) sleep().writeOutputs(P, tr(s), { title: "x", summary: "s", violated: [{ lesson: LESSON, command: "deploy" }] }, [], shownL);
  const f = path.join(P.wiki, "lessons", `${LESSON}.md`);
  fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace("tags: [lesson, memory]", "tags: [lesson, memory]\ntriggers: [kubectl]"));
  const c = cands(P).find((x) => x.kind === "lesson-trigger");
  const r = hippo(v, "candidates", "accept", c.id);
  assert.notStrictEqual(r.status, 0);
  assert.match(r.stderr, /already has triggers/);
});

test("a lesson shown wrong twice reaches score 0 and is proposed for archiving", () => {
  const v = freshVault(); const P = L.paths(v);
  const shownL = [{ name: LESSON }];
  const out = { title: "x", summary: "s", contradicted: [{ lesson: LESSON, evidence: "out of date" }] };
  let r = sleep().writeOutputs(P, tr("d1d1d1d1d1d1d1d1"), out, [], shownL);
  assert.strictEqual(r.wrong, 1); assert.strictEqual(r.lessonProposals, 0);
  r = sleep().writeOutputs(P, tr("d2d2d2d2d2d2d2d2"), out, [], shownL);
  assert.strictEqual(r.lessonProposals, 1);
  assert.strictEqual(L.lessonScore(L.readStrength(P).lessons[LESSON]), 0);
  const c = cands(P).find((x) => x.kind === "lesson-archive");
  assert.match(c.body, /score: 0/);
  assert.strictEqual(hippo(v, "candidates", "accept", c.id).status, 0);
  assert.ok(!fs.existsSync(path.join(P.wiki, "lessons", `${LESSON}.md`)));
  assert.ok(fs.existsSync(path.join(P.wiki, "archive", `${LESSON}.md`)));
});

test("a re-learned process lesson is still a confirmation; one lesson counts once per session", () => {
  const v = freshVault(); const P = L.paths(v);
  const r = sleep().writeOutputs(P, tr("e1e1e1e1e1e1e1e1"), { title: "x", summary: "s",
    lessons: [{ title: "Verify memory before asserting", text: "A memory is a claim about the past; check the current code before stating it.", evidence: "x", kind: "process" }],
    violated: [{ lesson: LESSON }] }, [], [{ name: LESSON }]);
  assert.strictEqual(r.confirmed, 1); assert.strictEqual(r.broken, 0);
});

test("a procedure proposal names a matching repo doc instead of copying it", () => {
  const v = freshVault(); const P = L.paths(v);
  const repo = path.join(tmp(), "shop"); fs.mkdirSync(path.join(repo, "docs"), { recursive: true });
  fs.writeFileSync(path.join(repo, "docs", "DEPLOY.md"), "steps"); fs.writeFileSync(path.join(repo, "README.md"), "x");
  const t = tr("f1f1f1f1f1f1f1f1", "", repo);
  assert.deepStrictEqual(sleep().repoDocs(P, t, "Deploying the shop"), ["shop/docs/DEPLOY.md"]);
  sleep().writeOutputs(P, t, { title: "x", summary: "s", wiki_proposals: [{ title: "Deploy the shop", type: "procedure", tldr: "How to deploy the shop to production." }] });
  const c = cands(P).find((x) => x.kind === "wiki-page/procedure");
  assert.ok(c, "procedure is a known proposal type");
  assert.match(c.body, /repo-doc: shop\/docs\/DEPLOY\.md/);
});

test("candidates tidy groups duplicates and spots covered items", () => {
  const v = freshVault(); const P = L.paths(v);
  sleep().writeOutputs(P, tr("a9a9a9a9a9a9a9a9"), { title: "x", summary: "s", open_loops: ["Rotate the stripe payment webhook secret soon", "Add retries to the email sending worker"] });
  fs.appendFileSync(P.loops, "- [ ] 2026-12-01 (shop) Rotate the payment webhook secret for stripe\n"); // added by hand after sleep proposed it
  // Sleep no longer queues a loop that is already waiting for review (0.8.5), but a queue built before that, or by
  // hand, can still hold one: the second session's candidates are written into another vault and copied over.
  const other = L.paths(freshVault());
  const r = sleep().writeOutputs(other, tr("b9b9b9b9b9b9b9b9"), { title: "y", summary: "s", open_loops: ["Add retries to the email sending worker queue", "Paint the fence"] });
  fs.copyFileSync(r.candFile, path.join(P.auto, path.basename(r.candFile)));
  const t = require("../src/candidates").tidy(P);
  assert.strictEqual(t.pending, 4);
  assert.strictEqual(t.covered.length, 1);
  assert.match(t.covered[0].why, /already an open loop/);
  assert.strictEqual(t.groups.length, 1);
  assert.match(t.groups[0].keep.title, /queue/);
  const out = hippo(v, "candidates", "tidy");
  assert.strictEqual(out.status, 0);
  assert.match(out.stdout, /hippo candidates reject .* --note duplicate/);
  assert.strictEqual(JSON.parse(hippo(v, "candidates", "tidy", "--json").stdout).pending, 4);
});

test("install and the plugin hooks register the read guard", () => {
  const s = require("../src/install").plan({}, { vault: "/v" });
  const pre = s.hooks.PreToolUse;
  assert.strictEqual(pre[0].matcher, "Read");
  assert.match(JSON.stringify(pre[0]), /read-guard\.js/);
  const plugin = JSON.parse(fs.readFileSync(path.join(ROOT, "hooks", "hooks.json"), "utf8")).hooks.PreToolUse;
  assert.ok(plugin.some((h) => h.matcher === "Read" && /read-guard\.js/.test(JSON.stringify(h))));
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).version;
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(ROOT, ".claude-plugin", "plugin.json"), "utf8")).version, pkg);
});

test("inputStats measures what the sleep input limit leaves out of a long session", () => {
  const S = sleep();
  const cfg = { inputChars: 1000, turnChars: 1800 };
  const turns = [];
  for (let i = 0; i < 30; i++) turns.push({ role: i % 2 ? "A" : "U", text: i === 15 ? "The build failed with error ENOENT on the config file" : `message number ${i} `.repeat(4) });
  const st = S.inputStats({ turns }, cfg);
  assert.ok(st.chars > 1000);
  assert.strictEqual(st.omitted, st.chars - 1000);
  assert.ok(st.omittedPct > 0 && st.omittedPct < 100);
  assert.ok(st.userTurnsOmitted >= 5, "user messages in the middle are counted");
  assert.strictEqual(st.errorLinesOmitted, 1);
  assert.match(S.buildInput({ turns }, cfg), /middle of session omitted/);
  const short = S.inputStats({ turns: turns.slice(0, 2) }, cfg);
  assert.deepStrictEqual([short.omitted, short.omittedPct], [0, 0]);
});

test("metrics reports long sessions from the transcripts on disk, without model calls", () => {
  const v = freshVault();
  const home = tmp("claude-");
  const dir = path.join(home, "projects", "p1"); fs.mkdirSync(dir, { recursive: true });
  const line = (type, text, i) => JSON.stringify({ type, sessionId: "s-long", cwd: "/tmp/x", timestamp: `2026-12-15T10:${String(i).padStart(2, "0")}:00Z`, message: { role: type, content: text } });
  const rows = [];
  for (let i = 0; i < 60; i++) rows.push(line(i % 2 ? "assistant" : "user", (i === 31 ? "Traceback: request failed\n" : "") + "word ".repeat(400), i));
  fs.writeFileSync(path.join(dir, "s-long.jsonl"), rows.join("\n"));
  fs.writeFileSync(path.join(dir, "s-short.jsonl"), [line("user", "hi", 1), line("assistant", "hello", 2), line("user", "a", 3), line("assistant", "b", 4), line("user", "c", 5)].join("\n"));
  const old = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = home;
  try {
    const m = require("../src/metrics").collect(L.paths(v));
    assert.strictEqual(m.longSessions.measured, 2);
    assert.strictEqual(m.longSessions.cut, 1);
    assert.ok(m.longSessions.avgOmittedPct > 0);
    assert.ok(m.longSessions.userTurnsOmitted > 0);
    assert.strictEqual(m.longSessions.errorLinesOmitted, 1);
  } finally { if (old === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = old; }
  const out = cp.spawnSync(process.execPath, [path.join(ROOT, "bin", "hippo.js"), "metrics", "--vault", v], { encoding: "utf8", env: { ...process.env, CLAUDE_CONFIG_DIR: home, CLAUDE_BIN: "/nonexistent/claude" } });
  assert.match(out.stdout, /Long sessions: 1 of the last 2 sessions are longer than the sleep input/);
});
