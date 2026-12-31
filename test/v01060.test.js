"use strict";
// 0.10.60: the self-adapting parts of 0.10.59 made sturdier and joined to the rest. A work-map page never takes a name
// another page has; quiet work is not offered for discarding, and the weekly check names quiet work with open to-dos;
// pages seen in the same sessions link to each other and a repeated decision is listed once; the daily copy survives a
// file it cannot read, shares unchanged files between copies and says when it fails; holidays that move each year count
// as days off; a calendar imported again loses the to-dos closed since.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const L = require("../src/lib");
const { tmp, freshVault } = require("./helpers");

const tr = (id, day, cwd) => ({ session: id, cwd, start: `${day}T10:00:00Z`, turns: [] });
const page = (name, type) => `---\ntitle: ${name}\ntype: ${type}\nstatus: verified\nconfidence: high\ncreated: 2026-12-01\nupdated: 2026-12-01\nsources: [raw/x.md]\ntags: []\ntldr: x\n---\nx\n`;
const daysAgo = (n) => new Date(Date.parse(L.today() + "T00:00:00Z") - n * 864e5).toISOString().slice(0, 10);

test("a work-map page never takes a name another page already has", () => {
  const v = freshVault(), P = L.paths(v), W = require("../src/workmap");
  fs.mkdirSync(path.join(P.wiki, "concepts"), { recursive: true });
  fs.writeFileSync(path.join(P.wiki, "concepts", "acme.md"), page("Acme", "concept"));
  for (const [id, d] of [["a1", "2026-12-01"], ["a2", "2026-12-02"], ["a3", "2026-12-03"]]) W.record(P, tr(id, d, "/nowhere"), { title: "t", entities: [{ name: "Acme", kind: "client" }] });
  assert.ok(fs.existsSync(path.join(P.wiki, "entities", "acme-work.md")), "made under another name");
  assert.ok(!fs.existsSync(path.join(P.wiki, "entities", "acme.md")));
  const names = L.wikiPages(P).map((f) => path.basename(f, ".md"));
  assert.strictEqual(names.length, new Set(names).size, "page names stay unique");
});

test("pages seen in the same sessions link to each other, and a repeated decision is listed once", () => {
  const v = freshVault(), P = L.paths(v), W = require("../src/workmap");
  const proj = path.join(tmp(), "acme-portal");
  for (const [id, d] of [["b1", "2026-12-01"], ["b2", "2026-12-02"], ["b3", "2026-12-03"]]) W.record(P, tr(id, d, proj), { title: "t", entities: [{ name: "Acme", kind: "client" }], decisions: ["Use plan B"] });
  const a = fs.readFileSync(path.join(P.wiki, "entities", "acme.md"), "utf8"), b = fs.readFileSync(path.join(P.wiki, "entities", "acme-portal.md"), "utf8");
  assert.match(a, /## Related\n- \[\[acme-portal\]\] \(in 3 of the same sessions\)/);
  assert.match(b, /## Related\n- \[\[acme\]\]/);
  assert.strictEqual((a.match(/Use plan B/g) || []).length, 1, "the decision once, with the day it was first taken");
  assert.ok(a.includes(`- ${L.dayOf("2026-12-01T10:00:00Z")}: Use plan B`), "dated the first session's day");
});

test("quiet work is not offered for discarding, and quiet work with open to-dos is named", () => {
  const v = freshVault(), P = L.paths(v), W = require("../src/workmap"), D = require("../src/decay");
  for (const [id, n] of [["c1", 70], ["c2", 69], ["c3", 68]]) W.record(P, tr(id, daysAgo(n), "/nowhere"), { title: "t", entities: [{ name: "Sucesion Perez", kind: "case" }] });
  const f = path.join(P.wiki, "entities", "sucesion-perez.md");
  fs.writeFileSync(f, fs.readFileSync(f, "utf8").replace(/^updated: .*$/m, `updated: ${daysAgo(68)}`).replace(/^created: .*$/m, `created: ${daysAgo(68)}`));
  assert.ok(!D.report(P).some((r) => r.name === "sucesion-perez"), "no draft-age or unused offer while nothing is open");
  fs.appendFileSync(P.loops, `- [ ] ${daysAgo(70)} Pedir la partida para Sucesion Perez\n`);
  const row = D.report(P).find((r) => r.name === "sucesion-perez");
  assert.ok(row, "named once a to-do waits");
  assert.match(row.reasons.join(" "), /quiet work: no session since .* and 1 open to-do\(s\) name it/);
  assert.doesNotMatch(row.reasons.join(" "), /verify or discard|archive candidate/);
});

test("the daily copy survives a file it cannot read, and shares unchanged files with the copy before", { skip: process.platform === "win32" }, () => {
  const v = freshVault(), P = L.paths(v), B = require("../src/backup");
  fs.symlinkSync(path.join(v, "nothing-here"), path.join(v, "raw", "broken.md"));
  fs.writeFileSync(path.join(v, "raw", "big-enough.md"), "x".repeat(1000));
  const first = B.daily(P, { force: true });
  assert.ok(first && fs.existsSync(path.join(first, "raw", "big-enough.md")), "copied despite the broken link");
  const st = require("../src/adapt").readState(P).backup || {};
  assert.strictEqual(st.unreadable, 1);
  assert.match(B.health(P), /1 file\(s\) could not be read/);
  // A second copy (another day) links the unchanged file instead of copying it.
  const later = path.join(B.dir(P), "2000-01-01");
  fs.renameSync(first, later);
  const second = B.daily(P, { force: true });
  assert.strictEqual(fs.statSync(path.join(second, "raw", "big-enough.md")).ino, fs.statSync(path.join(later, "raw", "big-enough.md")).ino, "a hard link, no extra room");
  assert.ok((require("../src/adapt").readState(P).backup || {}).linked > 0);
});

test("a failed copy is remembered and said in the start note (doctor and the weekly check show the same line)", () => {
  const v = freshVault(), P = L.paths(v), A = require("../src/adapt"), B = require("../src/backup");
  fs.mkdirSync(B.dir(P), { recursive: true });
  fs.mkdirSync(path.join(B.dir(P), "2026-01-01"));
  const s = A.readState(P);
  s.backup = { last: "2026-01-01", error: "EACCES: permission denied", errorDay: L.today() };
  A.writeState(P, s);
  assert.match(B.health(P), /the last daily copy failed on .*: EACCES/);
  assert.match(require("../src/cue").build(P, "/x"), /Backup: the last daily copy failed/);
});

test("holidays that move each year count as days off (Carnival, Semana de Turismo, Easter, Mondays)", () => {
  const AD = require("../src/adapt");
  assert.strictEqual(new Date(AD.easter(2026)).toISOString().slice(0, 10), "2026-04-05");
  assert.strictEqual(new Date(AD.easter(2027)).toISOString().slice(0, 10), "2027-03-28");
  const v = freshVault(), P = L.paths(v);
  fs.writeFileSync(path.join(v, ".hippocampus.json"), JSON.stringify({ holidays: { country: "UY" } }));
  const h = AD.holidays(P, "2026-03-25", 20);
  for (const d of ["2026-03-30", "2026-03-31", "2026-04-01", "2026-04-02", "2026-04-03"]) assert.ok(h.includes(d), `Semana de Turismo ${d}`);
  assert.ok(AD.holidays(P, "2026-02-10", 10).includes("2026-02-16"), "Carnival Monday");
  fs.writeFileSync(path.join(v, ".hippocampus.json"), JSON.stringify({ holidays: { country: "US" } }));
  assert.ok(AD.holidays(P, "2026-11-20", 10).includes("2026-11-26"), "Thanksgiving");
});

test("a calendar imported again loses the to-dos closed since (cancelled, same event)", () => {
  const v = freshVault(), P = L.paths(v), C = require("../src/calendar");
  const due = daysAgo(-5);
  fs.writeFileSync(P.loops, `# Open loops\n- [ ] 2026-12-30 Presentar el escrito @due:${due}\n`);
  C.write(P);
  const uid = (fs.readFileSync(C.file(P), "utf8").match(/^UID:(.*)$/m) || [])[1];
  fs.writeFileSync(P.loops, `# Open loops\n- [x] 2026-12-30 Presentar el escrito @due:${due} done ${L.today()}\n`);
  C.write(P);
  const ics = fs.readFileSync(C.file(P), "utf8");
  assert.strictEqual((ics.match(/^UID:(.*)$/m) || [])[1], uid, "the same event");
  assert.match(ics, /STATUS:CANCELLED/);
});
