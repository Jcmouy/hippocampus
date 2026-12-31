"use strict";
// 0.10.62: Uruguay's holidays that move to a Monday (Ley 16.805) count on the right day; folders that hold work without
// being a piece of work (synced, new or scratch folders) get no work-map page; the daily copy links unchanged files on
// every system, and a small file edited within the same second at the same size is still copied; a deadline on a day
// off says so in the start note with the working day before it; hippo lint names a line of days-off.md it cannot read.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const L = require("../src/lib");
const AD = require("../src/adapt");
const { freshVault } = require("./helpers");

const plus = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const wd = (d) => new Date(`${d}T00:00:00Z`).getUTCDay();

test("Uruguay's April 19, May 18 and October 12 move to a Monday when the law says so", () => {
  assert.strictEqual(AD.toMonday(2027, 10, 12), "2027-10-11", "a Tuesday: the Monday before");
  assert.strictEqual(AD.toMonday(2029, 4, 19), "2029-04-23", "a Thursday: the Monday after");
  assert.strictEqual(AD.toMonday(2026, 5, 18), "2026-05-18", "a Monday stays");
  const v = freshVault(), P = L.paths(v);
  fs.writeFileSync(path.join(v, ".hippocampus.json"), JSON.stringify({ holidays: { country: "UY" } }));
  const h = AD.holidays(P, "2027-04-01", 200);
  assert.ok(h.includes("2027-10-11") && !h.includes("2027-10-12"));
  assert.ok(h.includes("2027-04-19") && h.includes("2027-05-17"), "April 19 (a Monday) and May 18 (a Tuesday, so May 17)");
});

test("synced, new and scratch folders get no work-map page", () => {
  const v = freshVault(), P = L.paths(v), W = require("../src/workmap");
  for (const f of ["OneDrive", "OneDrive - Estudio", "Dropbox", "Google Drive", "Nueva carpeta", "New folder (2)", "test", "temp", "Sin t\u00edtulo"]) assert.strictEqual(W.folderOf(P, path.join("/somewhere", f)), "", f);
  assert.strictEqual(W.folderOf(P, path.join("/somewhere", "Sucesion Perez")), "Sucesion Perez");
});

test("the daily copy links unchanged files on every system, and copies a same-second edit that kept the size", () => {
  const v = freshVault(), P = L.paths(v), B = require("../src/backup");
  const f = path.join(v, "raw", "note.md");
  fs.writeFileSync(f, "aaaa");
  fs.writeFileSync(path.join(v, "raw", "same.md"), "stays");
  const first = B.daily(P, { force: true }), earlier = path.join(B.dir(P), "2000-01-01");
  fs.renameSync(first, earlier);
  // Same size, same time to the second, other bytes.
  const st = fs.statSync(path.join(earlier, "raw", "note.md"));
  fs.writeFileSync(f, "bbbb");
  fs.utimesSync(f, st.atime, st.mtime);
  const second = B.daily(P, { force: true });
  assert.strictEqual(fs.readFileSync(path.join(second, "raw", "note.md"), "utf8"), "bbbb", "the edit is in the new copy");
  assert.strictEqual(fs.readFileSync(path.join(earlier, "raw", "note.md"), "utf8"), "aaaa", "the earlier copy keeps its own");
  assert.strictEqual(fs.statSync(path.join(second, "raw", "same.md")).ino, fs.statSync(path.join(earlier, "raw", "same.md")).ino, "the unchanged file is shared");
});

test("a deadline on a day off says so in the start note, with the working day before it", () => {
  const v = freshVault(), P = L.paths(v);
  let sat = plus(L.today(), 3);
  while (wd(sat) !== 6 || AD.isOff(P, plus(sat, -1))) sat = plus(sat, 1);
  fs.appendFileSync(P.loops, `- [ ] ${L.today()} Presentar el escrito @due:${sat}\n`);
  assert.match(require("../src/cue").build(P, "/x"), new RegExp(`Presentar el escrito.*\\[due on Saturday; the last working day before is ${plus(sat, -1)}\\]`));
  assert.strictEqual(AD.dayOffNote(P, plus(sat, -1)), "", "a working day needs no note");
});

test("hippo lint names a line of days-off.md it cannot count", () => {
  const v = freshVault(), P = L.paths(v);
  fs.writeFileSync(path.join(v, "days-off.md"), "# Days off\n- 2027-02-30 no existe\n- 07-08 fiesta patronal\n- el lunes\n");
  const w = require("../src/lint").lint(P).warnings.filter((x) => /days-off\.md/.test(x));
  assert.strictEqual(w.length, 2, w.join("\n"));
  assert.match(w[0], /line 2 is not/);
});
