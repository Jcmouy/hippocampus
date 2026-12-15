// Forgetting = lowering accessibility, never silent deletion. Report-only by default.
// Usage: hippo decay                  -> report of pages to re-verify or archive
//        hippo decay --apply <page>   -> move ONE page to wiki/archive/, update the index, log it (a user-approved action)
//        hippo decay --restore <page> -> move it back (undo)
"use strict";
const fs = require("fs");
const path = require("path");
const L = require("./lib");

const HEADINGS = { sources: "Sources", concepts: "Concepts", entities: "Entities", comparisons: "Comparisons", syntheses: "Syntheses", decisions: "Decisions", lessons: "Lessons" };
const folderOf = (type) => (type === "source" ? "sources" : type === "entity" ? "entities" : type === "synthesis" ? "syntheses" : type + "s");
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
    const idle = Math.min(upd ?? 9999, acc ?? 9999);
    const reasons = [];
    if (fm.valid_until && fm.valid_until < L.today()) reasons.push(`expired valid_until ${fm.valid_until}: re-verify or mark stale`);
    if (fm.status === "draft" && upd > cfg.draftDays) reasons.push(`draft for ${upd} days: verify or discard`);
    if (fm.status === "verified" && upd > cfg.verifiedDays) reasons.push(`verified but ${upd} days old: lower confidence or re-verify`);
    if (idle > cfg.unusedDays && fm.type !== "decision") reasons.push(`unused for ${idle} days (no update, no retrieval): archive candidate`);
    if (reasons.length) rows.push({ name, reasons });
  }
  return rows;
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
    const lineRe = new RegExp(`^- \\[\\[${name}\\]\\].*\\r?\\n?`, "m");
    const { fm } = L.fmOf(fs.readFileSync(f, "utf8"));
    if (apply) {
      const dest = path.join(P.wiki, "archive", path.basename(f));
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.renameSync(f, dest);
      t = t.replace(lineRe, "");
      if (!/## Archive/.test(t)) t = t.trimEnd() + "\n\n## Archive\n";
      t = t.trimEnd() + `\n- [[${name}]] - archived ${L.today()} (restore with: hippo decay --restore ${name})\n`;
      fs.writeFileSync(idx, t);
      logEntry("archive", name, `Moved to wiki/archive/ (accessibility lowered, content kept). Approved by the user. Undo: hippo decay --restore ${name}`);
      console.log(`archived [[${name}]] -> wiki/archive/. Undo: hippo decay --restore ${name}`);
    } else {
      const folder = folderOf(fm.type);
      const dest = path.join(P.wiki, folder, path.basename(f));
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.renameSync(f, dest);
      t = t.replace(lineRe, "");
      const heading = HEADINGS[folder] || "Concepts";
      const entry = `- [[${name}]] - ${fm.tldr || ""} (${fm.status})\n`;
      const hre = new RegExp(`(## ${heading}\\r?\\n)`);
      t = hre.test(t) ? t.replace(hre, `$1${entry}`) : t.trimEnd() + `\n\n## ${heading}\n${entry}`;
      fs.writeFileSync(idx, t);
      logEntry("refactor", `restore ${name}`, "Restored from wiki/archive/ by the user.");
      console.log(`restored [[${name}]] -> wiki/${folder}/ and re-added to the index`);
    }
    return;
  }
  const cfg = L.config(P).decay;
  const rows = report(P);
  console.log(`decay report. Thresholds: unused ${cfg.unusedDays}d, draft ${cfg.draftDays}d, verified ${cfg.verifiedDays}d.`);
  if (!rows.length) console.log("nothing to review.");
  for (const r of rows) console.log(`- [[${r.name}]]\n    ${r.reasons.join("\n    ")}`);
  console.log("\nThis report changes nothing. Archiving is per page and needs the user's approval: hippo decay --apply <page>");
}
module.exports = { report, run };
if (require.main === module) run(process.argv.slice(2));
