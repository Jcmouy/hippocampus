"use strict";
// 0.8.1: dead ends follow the repository, two-word dead ends match, sleep proposes removing stale ones, and find,
// decay, the MCP server and metrics see dead ends and triggered reminders.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const L = require("../src/lib");
const { ROOT, tmp, freshVault } = require("./helpers");

const hippo = (v, ...args) => cp.spawnSync(process.execPath, [path.join(ROOT, "bin", "hippo.js"), ...args, "--vault", v], { encoding: "utf8", env: { ...process.env, CLAUDE_BIN: "/nonexistent/claude" } });
const hook = (script, v, input) => cp.spawnSync(process.execPath, [path.join(ROOT, "hooks", script), "--vault", v], { input: JSON.stringify(input), encoding: "utf8" });
const D = () => require("../src/deadends");
const out = (extra = {}) => ({ title: "Events import", summary: "Imported events.", topics: [], what_happened: ["did things"], decisions: [], open_loops: [], lessons: [], dead_ends: [], wiki_proposals: [], corrections: [], reinforced: [], known_errors: [], loop_updates: [], violated: [], contradicted: [], ...extra });

test("a dead end belongs to the git repository, so a subfolder still sees it, and same-named folders elsewhere do not mix", () => {
  const v = freshVault(); const P = L.paths(v);
  const repo = path.join(tmp(), "Shop"); fs.mkdirSync(path.join(repo, ".git"), { recursive: true }); fs.mkdirSync(path.join(repo, "src", "lib"), { recursive: true });
  assert.strictEqual(D().projectOf(path.join(repo, "src", "lib")), "shop", "the repo root names the project");
  assert.strictEqual(D().projectOf(path.join(tmp(), "loose")), "loose", "no repo: the folder's own name");
  D().add(P, "Fetch events from the Eventbrite public API", "the API needs a paid plan", D().projectOf(path.join(repo, "src")), "2026-12-10");
  assert.strictEqual(D().read(P)[0].project, "shop");
  assert.strictEqual(D().forProject(P, path.join(repo, "src", "lib")).length, 1, "shown in a subfolder");
  assert.strictEqual(D().forProject(P, "C:\\code\\shop\\web").length, 1, "a Windows subfolder of a folder named like the project");
  const otherRepo = path.join(tmp(), "blog"); fs.mkdirSync(path.join(otherRepo, ".git"), { recursive: true }); fs.mkdirSync(path.join(otherRepo, "src"));
  assert.strictEqual(D().forProject(P, path.join(otherRepo, "src")).length, 0);
});

test("a two-word dead end matches when both words are there, and still needs both", () => {
  const v = freshVault(); const P = L.paths(v);
  D().add(P, "Eventbrite API", "needs a paid plan", "shop");
  assert.strictEqual(D().match(P, "curl https://www.eventbriteapi.com && call the Eventbrite API for events").length, 1);
  assert.strictEqual(D().match(P, "open the eventbrite page").length, 0, "one of the two words is not enough");
  const r = hook("pre-tool.js", v, { session_id: "s1", cwd: "/x/shop", tool_name: "Bash", tool_input: { command: "node fetch.js --source eventbrite --api" } });
  assert.match(r.stdout, /Dead end from an earlier session: Eventbrite API/);
});

test("sleep sees the project's dead ends, proposes removing one that no longer holds, and accept removes the line", () => {
  const v = freshVault(); const P = L.paths(v);
  D().add(P, "Use the Meetup GraphQL API", "it needs a Pro organizer account", "shop");
  D().add(P, "Parse venue pages with regular expressions", "the markup changes per venue", "blog");
  const line = D().rawLine(P, D().read(P)[0].line);
  assert.match(line, /^- \d{4}-\d{2}-\d{2} \(shop\) Use the Meetup GraphQL API \| why:/);
  const shown = [{ id: "D1", line, tried: "Use the Meetup GraphQL API", why: "it needs a Pro organizer account" }];
  const S = require("../src/sleep");
  const res = S.writeOutputs(P, { session: "cccc3333-x", cwd: "/home/u/shop", start: "2026-12-16T10:00:00Z", turns: [{ role: "U", text: "meetup graphql now works" }] },
    out({ dead_end_updates: [{ dead_end: "d1", evidence: "the free plan now allows GraphQL queries" }, { dead_end: "D9", evidence: "unknown id" }] }), [], [], [], shown);
  assert.strictEqual(res.deadEndUpdates, 1, "an unknown id is dropped");
  const C = require("../src/candidates");
  const c = C.all(P).find((x) => x.kind === "dead-end-remove");
  assert.ok(c, "a [dead-end-remove] candidate is written");
  assert.match(c.body, /^dead-end: - \d{4}/m);
  const r = hippo(v, "candidates", "accept", c.id);
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /Removed from dead-ends\.md/);
  assert.ok(!D().read(P).some((d) => /Meetup/.test(d.tried)), "the line is gone");
  assert.ok(D().read(P).some((d) => /venue pages/.test(d.tried)), "the other line stays");
  // A second proposal for a line already gone is reported as covered by tidy, and accept refuses it.
  S.writeOutputs(P, { session: "dddd4444-x", cwd: "/home/u/shop", start: "2026-12-16T11:00:00Z", turns: [{ role: "U", text: "x" }] }, out({ dead_end_updates: [{ dead_end: "D1", evidence: "again" }] }), [], [], [], shown);
  const c2 = C.all(P).find((x) => x.kind === "dead-end-remove" && x.id.startsWith("dddd4444"));
  assert.ok(C.tidy(P).covered.some((x) => x.id === c2.id && /already gone/.test(x.why)));
  const r2 = hippo(v, "candidates", "accept", c2.id);
  assert.notStrictEqual(r2.status, 0);
  assert.match(r2.stderr, /no longer in dead-ends\.md/);
});

test("the sleep prompt lists the project's dead ends, and the dry run counts them", () => {
  const S = require("../src/sleep");
  const src = fs.readFileSync(path.join(ROOT, "src", "sleep.js"), "utf8");
  assert.match(src, /"dead_end_updates"/);
  assert.match(src, /<vault_dead_ends>/);
  assert.strictEqual(L.config(L.paths(freshVault())).sleepContext.deadEnds, 10);
  assert.ok(typeof S.writeOutputs === "function");
});

test("find lists matching dead ends and known errors, decay lists old dead ends, and the MCP server answers memory_dead_ends", () => {
  const v = freshVault(); const P = L.paths(v);
  D().add(P, "Poll the status endpoint every second", "rate limited after 60 calls a minute", "api", "2026-01-02");
  require("../src/errors").add(P, "429 Too Many Requests rate limit exceeded", "use the webhook");
  assert.match(hippo(v, "decay").stdout, /Dead ends older than 180 days[\s\S]*Poll the status endpoint/);
  const f = hippo(v, "find", "rate", "limit");
  assert.strictEqual(f.status, 0, f.stderr);
  assert.match(f.stdout, /dead end \(dead-ends\.md line \d+\): Poll the status endpoint/);
  assert.match(f.stdout, /known error \(known-errors\.md line \d+\): 429 Too Many Requests/);
  assert.ok(!/dead end/.test(hippo(v, "find", "kubernetes", "ingress").stdout));
  assert.doesNotMatch(hippo(v, "decay").stdout, /Poll the status endpoint/, "found just now with find: still in use");
  fs.writeFileSync(path.join(v, ".hippocampus.json"), JSON.stringify({ decay: { deadEndDays: 0 } }));
  assert.ok(!/Dead ends older/.test(hippo(v, "decay").stdout), "0 turns it off");
  const msgs = [
    { jsonrpc: "2.0", id: 1, method: "tools/list" },
    { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "memory_dead_ends", arguments: { text: "a loop to poll the status endpoint every second" } } },
    { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "memory_dead_ends", arguments: { context: "/home/u/api" } } },
    { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "memory_dead_ends", arguments: { text: "deploy the frontend" } } },
  ];
  const r = cp.spawnSync(process.execPath, [path.join(ROOT, "bin", "hippo.js"), "mcp", "--vault", v], { input: msgs.map((m) => JSON.stringify(m)).join("\n") + "\n", encoding: "utf8" });
  const res = r.stdout.trim().split("\n").map((l) => JSON.parse(l));
  assert.ok(res[0].result.tools.some((t) => t.name === "memory_dead_ends"));
  assert.match(res[1].result.content[0].text, /Poll the status endpoint every second \(why not: rate limited/);
  assert.match(res[2].result.content[0].text, /\(api\) Poll the status endpoint/);
  assert.match(res[3].result.content[0].text, /No dead end matches/);
  const m = hippo(v, "metrics");
  assert.match(m.stdout, /looked up 2 time\(s\) by another assistant/);
});

test("metrics counts triggered reminders, and the cue drops the colon after a session with no summary and counts a subfolder as here", () => {
  const v = freshVault(); const P = L.paths(v);
  fs.appendFileSync(P.loops, "\n- [ ] 2026-12-16 (api) add retry to the webhook handler @when:webhook\n");
  hook("prompt-hint.js", v, { session_id: "s1", cwd: "/x/api", prompt: "let us work on the webhook handler" });
  hook("pre-tool.js", v, { session_id: "s2", cwd: "/x/api", tool_name: "Bash", tool_input: { command: "node webhook.js" } });
  assert.match(hippo(v, "metrics").stdout, /Triggered reminders \(@when\): 1 open, shown 2 time\(s\)/);
  const repo = path.join(tmp(), "api");
  fs.mkdirSync(path.join(repo, "src"), { recursive: true });
  fs.writeFileSync(path.join(P.episodes, "2026-12-16-eeee5555-x.md"), `---\ntitle: Webhook work\ndate: 2026-12-16\nproject: ${repo}\nstatus: unreviewed\n---\nbody\n`);
  const cue = require("../src/cue").build(P, path.join(repo, "src"));
  assert.match(cue, /Last session here: 2026-12-16 - Webhook work\n/);
  assert.ok(!/Webhook work:/.test(cue), "no trailing colon without a summary");
  const elsewhere = require("../src/cue").build(P, path.join(tmp(), "other"));
  assert.match(elsewhere, /Last session \(any project\)/);
});
