// A daily copy of the vault, on by itself once there is enough to lose: backup.minSessions sessions learned from (the
// episodes) or any accepted review. It runs at most once a day, in the background after the session-start catch-up,
// and keeps the last backup.keep copies. The copy goes to backup.dir, or by default to hippocampus-backups/<vault>
// in the home folder (another place on the same disk: it guards against a deleted or broken vault, and backup.dir on
// another drive or a synced folder guards against losing the computer; the start note offers that once).
// A vault with a git remote is skipped unless backup.dir is set: pushing is its backup. The copy leaves out .git,
// lock files and the sleep scratch folder; files that did not change are hard links to the copy before (one copy's
// room for seven), and a file it cannot read is left out and counted, never a reason to lose the day's copy. doctor
// and the weekly check say when copies fail or stop. Usage: hippo backup [--now] [--list]. To restore, copy a dated folder back.
// backup.enabled false or automation.writes false stops it.
"use strict";
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const L = require("./lib");

/** Where the copies go. */
function dir(P) {
  const set = String(L.config(P).backup.dir || "").trim();
  const base = process.env.HIPPO_BACKUP_DIR || path.join(require("os").homedir(), "hippocampus-backups"); // the variable is for tests
  return set ? path.resolve(L.expandHome(set)) : path.join(base, path.basename(P.vault) || "vault");
}
function hasRemote(P) {
  if (!fs.existsSync(path.join(P.vault, ".git"))) return false;
  const r = cp.spawnSync("git", ["-C", P.vault, "remote"], { encoding: "utf8", timeout: 10000 });
  return r.status === 0 && !!r.stdout.trim();
}
/** Enough to lose: sessions learned from, or a review the user made. */
function worthIt(P) {
  const min = Math.max(1, Math.floor(+L.config(P).backup.minSessions) || 5);
  let eps = 0;
  try { eps = fs.readdirSync(P.episodes).filter((f) => f.endsWith(".md")).length; } catch {}
  return eps >= min || L.readJsonl(P.decisions).some((d) => d.decision === "accepted");
}
/** Why no copy is made now ("" when one should be). */
function why(P) {
  const cfg = L.config(P).backup;
  if (cfg.enabled === false) return "backup.enabled is false";
  if (!L.autoWrites(P)) return "automation.writes is false";
  if (!String(cfg.dir || "").trim() && hasRemote(P)) return "the vault has a git remote (pushing is its backup; set backup.dir to copy it too)";
  if (!worthIt(P)) return `not enough to lose yet (backup.minSessions ${cfg.minSessions})`;
  const out = dir(P), v = L.norm(P.vault);
  if (L.norm(out) === v || L.norm(out).startsWith(v + "/")) return "backup.dir is inside the vault";
  return "";
}
const SKIP = /^(\.git|\.sleep-cwd|node_modules)$|\.lock$|\.tmp$|\.partial$/;
const BIG = 50 * 1024 * 1024, SMALL = 1024 * 1024;
/** The dated copies, oldest first. */
function list(P) {
  try { return fs.readdirSync(dir(P)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort(); } catch { return []; }
}
/**
 * Copies the vault into dest, file by file. A file that did not change since the last copy (same size and time) is a
 * hard link to it, so seven daily copies take about the room of one; where links do not work (another drive, FAT) it
 * is copied. A file that cannot be read (a broken link, one removed while copying) is left out and counted, never a
 * reason to lose the whole copy. Files over 50 MB are left out and named.
 */
function copyTree(src, dest, prev, st, rel = "") {
  fs.mkdirSync(dest, { recursive: true });
  let names = [];
  try { names = fs.readdirSync(src, { withFileTypes: true }); } catch { st.unreadable++; return; }
  for (const d of names) {
    if (SKIP.test(d.name)) continue;
    const from = path.join(src, d.name), to = path.join(dest, d.name), r = rel ? `${rel}/${d.name}` : d.name;
    try {
      const s = fs.statSync(from); // follows a link; a broken one throws and is counted below
      if (s.isDirectory()) { if (!d.isSymbolicLink()) copyTree(from, to, prev && path.join(prev, d.name), st, r); continue; }
      if (!s.isFile()) continue;
      if (s.size > BIG) { st.big.push(r); continue; }
      const old = prev && path.join(prev, d.name);
      let linked = false;
      if (old) {
        try {
          const o = fs.statSync(old);
          // Same size and time; a small file (most of a vault) is also compared byte for byte, so an edit made within
          // the same second that kept the size is still copied.
          if (o.size === s.size && Math.floor(o.mtimeMs / 1000) === Math.floor(s.mtimeMs / 1000) && (s.size > SMALL || fs.readFileSync(old).equals(fs.readFileSync(from)))) { fs.linkSync(old, to); linked = true; }
        } catch {}
      }
      if (linked) st.linked++;
      else { fs.copyFileSync(from, to); try { fs.utimesSync(to, s.atime, s.mtime); } catch {} st.copied++; st.bytes += s.size; }
    } catch { st.unreadable++; }
  }
}
/** Makes today's copy if it is due (or always, with force). Returns the folder made, or "". */
function daily(P, { force = false } = {}) {
  if (!fs.existsSync(P.vault) || (!force && why(P))) return "";
  const out = dir(P), day = L.today();
  if (!force && list(P).includes(day)) return "";
  const A = require("./adapt");
  const dest = path.join(out, day), tmp = dest + ".partial";
  const st = { copied: 0, linked: 0, unreadable: 0, bytes: 0, big: /** @type {string[]} */ ([]) };
  try {
    fs.rmSync(tmp, { recursive: true, force: true });
    fs.mkdirSync(out, { recursive: true });
    const before = list(P).filter((d) => d !== day), prev = before.length ? path.join(out, before[before.length - 1]) : null;
    copyTree(P.vault, tmp, prev, st);
    fs.rmSync(dest, { recursive: true, force: true });
    fs.renameSync(tmp, dest);
    const keep = Math.max(1, Math.floor(+L.config(P).backup.keep) || 7);
    for (const old of list(P).slice(0, -keep)) fs.rmSync(path.join(out, old), { recursive: true, force: true });
  } catch (e) {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
    const s = A.readState(P);
    s.backup = { ...(s.backup || {}), error: String(e && e.message || e).slice(0, 200), errorDay: day };
    A.writeState(P, s);
    throw e;
  }
  const s = A.readState(P);
  s.backup = { last: day, copied: st.copied, linked: st.linked, unreadable: st.unreadable, bytes: st.bytes, big: st.big.slice(0, 5), bigCount: st.big.length };
  A.writeState(P, s);
  return dest;
}
/**
 * How the daily copy is doing, in one line for doctor and the weekly check, or "" when all is well or it is off.
 * A failure, or no new copy for 3 days while one is due, is a problem; files left out are named.
 */
function health(P) {
  const cfg = L.config(P).backup;
  if (cfg.enabled === false || !L.autoWrites(P)) return "";
  const b = require("./adapt").readState(P).backup || {}, last = list(P).slice(-1)[0] || "";
  const age = last ? -(L.daysUntil(last) ?? 0) : null;
  const parts = [];
  if (b.error && (!b.last || String(b.errorDay) >= String(b.last))) parts.push(`the last daily copy failed on ${b.errorDay}: ${b.error}`);
  else if (!why(P) && age !== null && age >= 3) parts.push(`no daily copy since ${last} (${age} days)`);
  if (b.last && b.bigCount) parts.push(`${b.bigCount} file(s) over 50 MB left out of the copies (${(b.big || []).join(", ")}${b.bigCount > (b.big || []).length ? ", ..." : ""})`);
  if (b.last && b.unreadable) parts.push(`${b.unreadable} file(s) could not be read on ${b.last} (a broken link, or removed while copying) and were left out`);
  return parts.length ? `Backup: ${parts.join("; ")}. Copies go to ${dir(P)} (hippo backup shows them; hippo backup --now makes one).` : "";
}
/** The one-time start-note line, once a first copy exists ("" otherwise). */
function cueLine(P, log, state) {
  if (L.config(P).backup.enabled === false || !list(P).length) return "";
  if (!require("./adapt").once(P, "backup", log, state)) return "";
  const set = String(L.config(P).backup.dir || "").trim();
  return set
    ? `The notes are now copied every day to ${dir(P)} (the last ${L.config(P).backup.keep}). Tell the user once.`
    : `The notes are now copied every day to ${dir(P)} (the last ${L.config(P).backup.keep} days), on this computer. Tell the user once, and offer to keep the copies on another drive or a synced folder instead: on a yes, set "backup": { "dir": "<that folder>" } in .hippocampus.json.`;
}
function run(argv) {
  const P = L.paths(L.vaultDir(argv));
  if (L.flag(argv, "--now")) {
    const made = daily(P, { force: true });
    return console.log(made ? `backup: copied the vault to ${made}` : "backup: nothing copied (the vault was not found)");
  }
  const copies = list(P), reason = why(P), b = require("./adapt").readState(P).backup || {};
  console.log(`backup: ${reason ? `off for now: ${reason}` : "on, once a day"}; copies go to ${dir(P)}`);
  if (b.last) console.log(`  last copy ${b.last}: ${b.copied || 0} file(s) copied, ${b.linked || 0} unchanged (shared with the copy before, so they take no extra room)`);
  const h = health(P);
  if (h) console.log(`  ${h}`);
  for (const c of copies) console.log(`  - ${c}`);
  if (!copies.length) console.log("  (no copies yet; hippo backup --now makes one)");
}

module.exports = { daily, list, dir, why, worthIt, health, cueLine, run, copyTree };
