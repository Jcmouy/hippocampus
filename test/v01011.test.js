"use strict";
// 0.10.11: due dates on open loops, old loops come back, a plan check before coding, and long pages split on request.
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
const hook = (script, v, input) => cp.spawnSync(process.execPath, [path.join(ROOT, "hooks", script), "--vault", v], { input: JSON.stringify(input), encoding: "utf8" });
const ctx = (r) => (r.stdout ? JSON.parse(r.stdout).hookSpecificOutput.additionalContext : "");
const loops = (v, lines) => fs.writeFileSync(path.join(v, "open-loops.md"), "# Open loops\n\n" + lines.map((l) => `- [ ] ${l}`).join("\n") + "\n");

test("due dates: parsed, labelled and stripped from the text; a day that is not real is ignored", () => {
  assert.strictEqual(L.loopDue("2026-12-01 (shop) renew @due:2027-01-01"), "2027-01-01");
  assert.strictEqual(L.loopDue("x @due:2027-02-30"), "");
  assert.strictEqual(L.loopText("2026-12-01 (shop) renew the cert @due:2027-01-01 @when:nginx"), "2026-12-01 (shop) renew the cert");
  assert.strictEqual(L.dueLabel(`x @due:${day(0)}`), "due today");
  assert.strictEqual(L.dueLabel(`x @due:${day(1)}`), "due tomorrow");
  assert.strictEqual(L.dueLabel(`x @due:${day(5)}`), "due in 5 days");
  assert.strictEqual(L.dueLabel(`x @due:${day(-3)}`), "overdue by 3 days");
  assert.strictEqual(L.loopShow(`a @due:${day(-1)}`), "[overdue by 1 day] a");
});

test("cue: loops due soon come first (even while waiting for a trigger), and one old hidden loop comes back", () => {
  const v = freshVault();
  const rows = [];
  for (let i = 1; i <= 8; i++) rows.push(`${day(-1)} (app) recent task ${i}`);
  rows.push(`${day(-40)} (app) very old task nobody saw`);
  rows.push(`${day(-20)} (app) legal page @due:${day(3)} @when:deploy`);
  rows.push(`${day(-20)} (app) far task @due:${day(60)}`);
  loops(v, rows);
  const cue = require("../src/cue").build(L.paths(v), "/work/app");
  const lines = cue.split("\n");
  assert.match(lines[2], /^ {2}- \[due in 3 days\] .*legal page( \[due on [^\]]+\])?$/, "a deadline on a day off may carry its note (0.10.62)");
  assert.match(cue, /still open after 40 days .*very old task nobody saw/);
  assert.doesNotMatch(cue, /far task/);
  assert.match(cue, /\.\.\.and \d+ more/);
  fs.writeFileSync(path.join(v, ".hippocampus.json"), JSON.stringify({ cue: { oldLoopDays: 0 } }));
  assert.doesNotMatch(require("../src/cue").build(L.paths(v), "/work/app"), /still open after/);
});

test("decay lists overdue loops and loops older than decay.loopDays; lint flags a bad @due", () => {
  const v = freshVault();
  loops(v, [`${day(-50)} (app) old one`, `${day(-2)} (app) late one @due:${day(-2)}`, `${day(-50)} (app) dated ahead @due:${day(9)}`, `${day(-1)} (app) typo @due:2026-13-01`]);
  const r = cli("decay", "--vault", v);
  assert.match(r.stdout, /past their due day[\s\S]*overdue by 2 days: .*late one/);
  assert.match(r.stdout, /older than 30 days[\s\S]*- 50 days: .*old one/);
  assert.doesNotMatch(r.stdout, /dated ahead/);
  assert.match(cli("lint", "--vault", v).stdout, /"@due:2026-13-01" is not a date/);
});

test("a loop update keeps the loop's @due unless the new text sets one", () => {
  const v = freshVault();
  loops(v, ["2026-12-01 (app) ship it @due:2027-01-05"]);
  const A = require("../src/apply");
  assert.match(A.applyLoop(L.paths(v), "loop: 2026-12-01 (app) ship it @due:2027-01-05\nnow: ship it after review"), /ship it after review @due:2027-01-05$/);
  assert.match(A.applyLoop(L.paths(v), "loop: 2026-12-01 (app) ship it after review @due:2027-01-05\nnow: ship it @due:2027-02-01"), /ship it @due:2027-02-01$/);
});

test("plan check: leaving plan mode names a matching dead end and lesson, once; a short plan or planCheck off says nothing", () => {
  const v = freshVault();
  fs.writeFileSync(path.join(v, "dead-ends.md"), "# Dead ends\n\n- 2026-11-01 (app) polling the Eventbrite API for events | why: rate limited after 50 calls\n");
  fs.mkdirSync(path.join(v, "wiki", "lessons"), { recursive: true });
  fs.writeFileSync(path.join(v, "wiki", "lessons", "lesson-cache.md"), "---\ntitle: Cache\ntype: lesson\nstatus: verified\nconfidence: high\ncreated: 2026-12-01\nupdated: 2026-12-01\ntriggers: [redis cache]\ntldr: Set a TTL on every redis cache key\n---\nBody.\n");
  const plan = "1. Add a redis cache in front of the events list.\n2. Fill it by polling the Eventbrite API for events every minute.\n3. Show them on the map.";
  const r = hook("pre-tool.js", v, { session_id: "p1", tool_name: "ExitPlanMode", tool_input: { plan } });
  const out = ctx(r);
  assert.match(out, /plan check/);
  assert.match(out, /Dead end .*Eventbrite/);
  assert.match(out, /Lesson \[\[lesson-cache\]\] may apply to this plan/);
  assert.strictEqual(hook("pre-tool.js", v, { session_id: "p1", tool_name: "ExitPlanMode", tool_input: { plan } }).stdout, "", "once per session");
  assert.strictEqual(hook("pre-tool.js", v, { session_id: "p2", tool_name: "ExitPlanMode", tool_input: { plan: "do it" } }).stdout, "");
  fs.writeFileSync(path.join(v, ".hippocampus.json"), JSON.stringify({ guard: { planCheck: false } }));
  assert.strictEqual(hook("pre-tool.js", v, { session_id: "p3", tool_name: "ExitPlanMode", tool_input: { plan } }).stdout, "");
  assert.match(fs.readFileSync(path.join(ROOT, "hooks", "hooks.json"), "utf8"), /NotebookEdit\|ExitPlanMode/);
});

const longPage = (extra = "") => `---
title: Shop
type: entity
status: verified
confidence: high
created: 2026-12-01
updated: 2026-12-01
sources: [raw/shop.md]
tags: [project]
tldr: The shop project
---

The shop sells things.

## Plan
The plan is in docs/PLAN.md.

## Release of 2026-12-08
${"Shipped the cart. ".repeat(500)}

## Payments (live since 2026-12-09)
Payments go through the provider. ${"Details. ".repeat(600)}

## Known gaps
${"A gap. ".repeat(200)}
${extra}`;

test("split: a plan first, then --apply makes a hub with parts, index lines, a log entry and fixed section links", () => {
  const v = freshVault();
  fs.mkdirSync(path.join(v, "raw"), { recursive: true });
  fs.writeFileSync(path.join(v, "raw", "shop.md"), "source");
  fs.mkdirSync(path.join(v, "wiki", "entities"), { recursive: true });
  fs.writeFileSync(path.join(v, "wiki", "entities", "shop.md"), longPage());
  fs.appendFileSync(path.join(v, "wiki", "index.md"), "\n## Entities\n- [[shop]] - The shop project (verified)\n");
  fs.writeFileSync(path.join(v, "wiki", "entities", "other.md"), longPage().replace(/title: Shop/, "title: Other").replace(/The shop project/, "Other").replace(/## [\s\S]*/, "See [[shop#Release of 2026-12-08]] and [[shop]].\n"));
  fs.appendFileSync(path.join(v, "wiki", "index.md"), "- [[other]] - Other (verified)\n");
  assert.match(cli("split", "--vault", v).stdout, /shop: ~\d+ tokens/);
  const before = fs.readFileSync(path.join(v, "wiki", "entities", "shop.md"), "utf8");
  const p = cli("split", "shop", "--vault", v);
  assert.match(p.stdout, /new \[\[shop-history\]\].*Release of 2026-12-08 \| Payments/);
  assert.strictEqual(fs.readFileSync(path.join(v, "wiki", "entities", "shop.md"), "utf8"), before, "the plan changes nothing");
  const bad = cli("split", "shop", "--own", "Nope", "--vault", v);
  assert.strictEqual(bad.status, 1);
  assert.match(bad.stderr, /no section heading starts with: nope/);
  const r = cli("split", "shop", "--own", "payments", "--vault", v, "--apply");
  assert.strictEqual(r.status, 0, r.stderr);
  const hub = fs.readFileSync(path.join(v, "wiki", "entities", "shop.md"), "utf8");
  assert.match(hub, /The shop sells things\.\n\n## Parts\n- \[\[shop-history\]\] - Dated updates moved out of shop: Release of 2026-12-08\n- \[\[shop-payments\]\] - Payments: Payments go through the provider\./);
  assert.match(hub, /## Plan[\s\S]*## Known gaps/);
  assert.doesNotMatch(hub, /Shipped the cart|Details\./);
  assert.match(hub, new RegExp(`updated: ${L.today()}`));
  const pay = fs.readFileSync(path.join(v, "wiki", "entities", "shop-payments.md"), "utf8");
  assert.match(pay, /^---\ntitle: "Shop: Payments"\ntype: entity[\s\S]*sources: \[raw\/shop.md\][\s\S]*Part of \[\[shop\]\]/);
  assert.match(fs.readFileSync(path.join(v, "wiki", "index.md"), "utf8"), /- \[\[shop\]\].*\n- \[\[shop-history\]\].*\(verified\)\n- \[\[shop-payments\]\]/);
  assert.match(fs.readFileSync(path.join(v, "wiki", "log.md"), "utf8"), /refactor \| split shop\nMoved 2 section\(s\) into \[\[shop-history\]\], \[\[shop-payments\]\]/);
  assert.match(fs.readFileSync(path.join(v, "wiki", "entities", "other.md"), "utf8"), /\[\[shop-history#Release of 2026-12-08\]\] and \[\[shop\]\]/);
  const lint = cli("lint", "--vault", v);
  assert.strictEqual(lint.status, 0, lint.stdout);
  assert.doesNotMatch(lint.stdout, /shop.md: page is/);
  // A part name taken by a page that this split did not make: it stops before changing anything.
  fs.writeFileSync(path.join(v, "wiki", "entities", "shop.md"), longPage());
  fs.writeFileSync(path.join(v, "wiki", "entities", "shop-payments.md"), "---\ntitle: Shop payments\ntype: entity\n---\nWritten by hand.\n");
  const again = cli("split", "shop", "--own", "payments", "--vault", v, "--apply");
  assert.strictEqual(again.status, 1);
  assert.match(again.stderr, /shop-payments already exists and was not made by splitting shop; nothing was changed/);
});

test("long pages are offered proactively: in the cue from the lint report, and before an edit adds to one", () => {
  const v = freshVault();
  fs.mkdirSync(path.join(v, "wiki", "entities"), { recursive: true });
  const f = path.join(v, "wiki", "entities", "shop.md");
  fs.writeFileSync(f, longPage());
  cli("lint", "--report", "--quiet", "--vault", v);
  assert.match(require("../src/cue").build(L.paths(v), "/work"), /Long page: \[\[shop\]\] ~\d+ tokens, over the 3000-token limit\. Once this session.*hippo split shop/);
  const e = ctx(hook("pre-tool.js", v, { session_id: "e1", tool_name: "Edit", tool_input: { file_path: f } }));
  assert.match(e, /\[\[shop\]\] is already ~\d+ tokens \(limit 3000\)/);
  fs.writeFileSync(f, "---\ntitle: Shop\ntype: entity\n---\nshort\n");
  assert.doesNotMatch(require("../src/cue").build(L.paths(v), "/work"), /Long page/, "a page already short again is not offered");
});
