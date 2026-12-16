// Forgetting = lowering accessibility, never silent deletion. Report-only by default.
// Usage: hippo decay                  -> report of pages to re-verify or archive
//        hippo decay --apply <page>   -> move ONE page to wiki/archive/, update the index, log it (a user-approved action)
//        hippo decay --restore <page> -> move it back (undo)
"use strict";
const fs = require("fs");
const path = require("path");
const L = require("./lib");

const HEADINGS = { sources: "Sources", concepts: "Concepts", entities: "Entities", comparisons: "Comparisons", syntheses: "Syntheses", decisions: "Decisions", lessons: "Lessons", procedures: "Procedures" };
const FOLDERS = { source: "sources", entity: "entities", synthesis: "syntheses", concept: "concepts", comparison: "comparisons", decision: "decisions", lesson: "lessons", procedure: "procedures" };
/** Folder for a page type; a page with no known type goes back to concepts/ rather than a made-up folder. */
const folderOf = (type) => FOLDERS[type] || "concepts";
const escRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const daysSince = (d) => (d ? Math.floor((Date.now() - Date.parse(d)) / 864e5) : null);

function report(P) {
  const cfg = L.config(P).decay;
  const lastAccess = {};
  for (const a of L.readJsonl(P.access)) if (a.page) lastAccess[a.page] = a.ts.slice(0, 10);
  const rows = [];
  for (const f of L.wikiPages(P)) {
    const name = path.basename(f, ".md");
    const { fm } = L.fmOf(fs.readFileSync(f, "utf8"));
    const upd = daysSince(fm.updated), acc = lastAccess[name] ? daysSince(lastAccess[name]) : null;
    const known = [upd, acc, daysSince(fm.created)].filter(Number.isFinite);
    const idle = known.length ? Math.min(...known) : null; // a page with no usable date is reported by lint, not guessed here
    const reasons = [];
    if (fm.valid_until && fm.valid_until < L.today()) reasons.push(`expired valid_until ${fm.valid_until}: re-verify or mark stale`);
    if (fm.status === "draft" && upd > cfg.draftDays) reasons.push(`draft for ${upd} days: verify or discard`);
    if (fm.status === "verified" && upd > cfg.verifiedDays) reasons.push(`verified but ${upd} days old: lower confidence or re-verify`);
    if (idle !== null && idle > cfg.unusedDays && fm.type !== "decision") reasons.push(`unused for ${idle} days (no update, no retrieval): archive candidate`);
    if (reasons.length) rows.push({ name, reasons });
  }
  for (const w of weakLessons(P)) {
    const row = rows.find((r) => r.name === w.name) || (rows.push({ name: w.name, reasons: [] }), rows[rows.length - 1]);
    row.reasons.push(`lesson not confirmed by any session for ${w.idle} days (confirmations so far: ${w.hits})${w.hits ? "" : ": sleep archives it when lessons.autoArchive is on"}`);
  }
  return rows;
}

/** Dead ends older than decay.deadEndDays: their reason may have expired (a library fixed, a plan changed). */
function oldDeadEnds(P) {
  const days = L.config(P).decay.deadEndDays;
  if (!(days > 0)) return [];
  // One that a hook or another assistant brought up within that time is still in use: it is left out.
  const D = require("./deadends");
  const used = new Set(L.readJsonl(P.access).filter((a) => a.tool === "dead-end" && a.key && daysSince(a.ts) <= days).map((a) => a.key));
  return D.read(P).map((d) => ({ ...d, age: daysSince(d.date) })).filter((d) => Number.isFinite(d.age) && d.age > days && !used.has(D.key(d)));
}

/** Known errors older than decay.knownErrorDays (by their "| added:" date): the fix may no longer be the right one
 * (a tool upgraded, a setup changed). One a hook, a search or another assistant brought up within that time is left out. */
function oldKnownErrors(P) {
  const days = L.config(P).decay.knownErrorDays;
  if (!(days > 0)) return [];
  const E = require("./errors");
  const used = new Set(L.readJsonl(P.access).filter((a) => a.tool === "known-error" && a.key && daysSince(a.ts) <= days).map((a) => a.key));
  return E.read(P).filter((k) => k.date).map((k) => ({ ...k, age: daysSince(k.date) })).filter((k) => Number.isFinite(k.age) && k.age > days && !used.has(E.key(k)));
}

/** Moves one page to wiki/archive/, updates the index and logs why. Reversible with --restore. */
function archivePage(P, f, name, why) {
  const idx = path.join(P.wiki, "index.md");
  let t = fs.existsSync(idx) ? fs.readFileSync(idx, "utf8") : "# Index\n";
  const dest = path.join(P.wiki, "archive", path.basename(f));
  if (fs.existsSync(dest)) throw new Error(`wiki/archive/ already has ${path.basename(f)}: rename or remove one of the two first`);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.renameSync(f, dest);
  t = t.replace(new RegExp(`^- \\[\\[${escRe(name)}\\]\\].*\\r?\\n?`, "m"), "");
  if (!/## Archive/.test(t)) t = t.trimEnd() + "\n\n## Archive\n";
  t = t.trimEnd() + `\n- [[${name}]] - archived ${L.today()} (restore with: hippo decay --restore ${name})\n`;
  fs.writeFileSync(idx, t);
  fs.appendFileSync(path.join(P.wiki, "log.md"), `\n## [${L.today()}] archive | ${name}\nMoved to wiki/archive/ (accessibility lowered, content kept). ${why} Undo: hippo decay --restore ${name}\n`);
}

/** Lessons that no session has confirmed for lessons.archiveDays (counting edits, retrievals and confirmations). */
function weakLessons(P) {
  const cfg = L.config(P).lessons;
  const strength = L.readStrength(P).lessons;
  const lastAccess = {};
  for (const a of L.readJsonl(P.access)) if (a.page) lastAccess[a.page] = a.ts.slice(0, 10);
  const out = [];
  for (const f of L.wikiPages(P)) {
    const { fm } = L.fmOf(fs.readFileSync(f, "utf8"));
    if (fm.type !== "lesson") continue;
    const name = path.basename(f, ".md");
    const st = strength[name] || { hits: 0 };
    const dates = [fm.created, fm.updated, st.last, st.restored, lastAccess[name]].filter((d) => d && !isNaN(Date.parse(d)));
    const idle = dates.length ? Math.min(...dates.map(daysSince)) : null;
    if (idle === null || idle < cfg.archiveDays) continue;
    if (st.last && daysSince(st.last) < cfg.archiveDays) continue;
    out.push({ f, name, hits: st.hits, idle });
  }
  return out.sort((a, b) => a.hits - b.hits || b.idle - a.idle);
}
/** Called by sleep: archives up to maxArchivePerRun unconfirmed lessons when lessons.autoArchive is on. */
function autoArchiveLessons(P) {
  const cfg = L.config(P).lessons;
  if (!cfg.autoArchive) return [];
  const done = [];
  for (const w of weakLessons(P).filter((x) => x.hits === 0).slice(0, cfg.maxArchivePerRun)) {
    try { archivePage(P, w.f, w.name, `Automatic: no session confirmed this lesson in ${w.idle} days (lessons.autoArchive).`); } catch { continue; } // name taken in archive: leave it
    done.push(w.name);
  }
  if (done.length) {
    const s = L.readStrength(P);
    for (const n of done) s.archived.push({ name: n, at: L.today() });
    s.archived = s.archived.slice(-50);
    L.writeStrength(P, s);
  }
  return done;
}

function run(argv) {
  const P = L.paths(L.vaultDir(argv));
  const apply = L.opt(argv, "--apply"), restore = L.opt(argv, "--restore");
  const logEntry = (op, title, body) => fs.appendFileSync(path.join(P.wiki, "log.md"), `\n## [${L.today()}] ${op} | ${title}\n${body}\n`);
  const idx = path.join(P.wiki, "index.md");
  if (apply || restore) {
    const name = apply || restore;
    const f = L.wikiPages(P, { archive: true }).find((x) => path.basename(x, ".md") === name);
    if (!f) { console.error("page not found:", name); process.exit(1); }
    const inArchive = /[\\/]archive[\\/]/.test(f);
    if (apply && inArchive) { console.error("already archived"); process.exit(1); }
    if (restore && !inArchive) { console.error("not archived"); process.exit(1); }
    let t = fs.existsSync(idx) ? fs.readFileSync(idx, "utf8") : "# Index\n";
    const lineRe = new RegExp(`^- \\[\\[${escRe(name)}\\]\\].*\\r?\\n?`, "m");
    const { fm } = L.fmOf(fs.readFileSync(f, "utf8"));
    if (apply) {
      try { archivePage(P, f, name, "Approved by the user."); } catch (e) { console.error(e.message + "; nothing was moved."); process.exit(1); }
      console.log(`archived [[${name}]] -> wiki/archive/. Undo: hippo decay --restore ${name}`);
    } else {
      const folder = folderOf(fm.type);
      const dest = path.join(P.wiki, folder, path.basename(f));
      if (fs.existsSync(dest)) { console.error(`wiki/${folder}/ already has a page named ${name}; nothing was moved. Rename one of them first.`); process.exit(1); }
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.renameSync(f, dest);
      t = t.replace(lineRe, "");
      const heading = HEADINGS[folder] || "Concepts";
      const entry = `- [[${name}]] - ${fm.tldr || ""} (${fm.status})\n`;
      const hre = new RegExp(`(## ${heading}\\r?\\n)`);
      t = hre.test(t) ? t.replace(hre, `$1${entry}`) : t.trimEnd() + `\n\n## ${heading}\n${entry}`;
      fs.writeFileSync(idx, t);
      logEntry("refactor", `restore ${name}`, "Restored from wiki/archive/ by the user.");
      if (fm.type === "lesson") { const st = L.readStrength(P); (st.lessons[name] ||= { hits: 0 }).restored = L.today(); st.archived = st.archived.filter((x) => x.name !== name); L.writeStrength(P, st); }
      console.log(`restored [[${name}]] -> wiki/${folder}/ and re-added to the index`);
    }
    return;
  }
  const cfg = L.config(P).decay;
  const rows = report(P);
  console.log(`decay report. Thresholds: unused ${cfg.unusedDays}d, draft ${cfg.draftDays}d, verified ${cfg.verifiedDays}d.`);
  const old = oldDeadEnds(P), oldErr = oldKnownErrors(P);
  if (!rows.length && !old.length && !oldErr.length) console.log("nothing to review.");
  for (const r of rows) console.log(`- [[${r.name}]]\n    ${r.reasons.join("\n    ")}`);
  if (old.length) console.log(`Dead ends older than ${cfg.deadEndDays} days and not brought up in that time (check the reason still holds; delete the line in dead-ends.md if not):\n${old.map((d) => `- line ${d.line}, ${d.age} days: ${d.tried.slice(0, 100)}`).join("\n")}`);
  if (oldErr.length) console.log(`Known errors older than ${cfg.knownErrorDays} days and not brought up in that time (check the fix still works; delete the line in known-errors.md if not):\n${oldErr.map((k) => `- line ${k.line}, ${k.age} days: ${k.error.slice(0, 100)}`).join("\n")}`);
  console.log("\nThis report changes nothing. Archiving is per page and needs the user's approval: hippo decay --apply <page>. The one exception: with lessons.autoArchive on, sleep archives lessons that no session confirmed (undo with --restore).");
}
module.exports = { report, oldDeadEnds, oldKnownErrors, run, archivePage, weakLessons, autoArchiveLessons };
if (require.main === module) run(process.argv.slice(2));
