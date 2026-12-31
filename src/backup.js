// A daily copy of the vault, on by itself once there is enough to lose: backup.minSessions sessions learned from (the
// episodes) or any accepted review. It runs at most once a day, in the background after the session-start catch-up,
// and keeps the last backup.keep copies. The copy goes to backup.dir, or by default to hippocampus-backups/<vault>
// in the home folder (another place on the same disk: it guards against a deleted or broken vault, and backup.dir on
// another drive or a synced folder guards against losing the computer; the start note offers that once).
// A vault with a git remote is skipped unless backup.dir is set: pushing is its backup. The copy leaves out .git,
// lock files and the sleep scratch folder. Usage: hippo backup [--now] [--list]. To restore, copy a dated folder back.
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
const SKIP = /^(\.git|\.sleep-cwd|node_modules)$|\.lock$|\.tmp$/;
/** The dated copies, oldest first. */
function list(P) {
  try { return fs.readdirSync(dir(P)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort(); } catch { return []; }
}
/** Makes today's copy if it is due (or always, with force). Returns the folder made, or "". */
function daily(P, { force = false } = {}) {
  if (!fs.existsSync(P.vault) || (!force && why(P))) return "";
  const out = dir(P), day = L.today();
  if (!force && list(P).includes(day)) return "";
  const dest = path.join(out, day), tmp = dest + ".partial";
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  fs.cpSync(P.vault, tmp, { recursive: true, filter: (src) => !SKIP.test(path.basename(src)) && !(fs.statSync(src).isFile() && fs.statSync(src).size > 50 * 1024 * 1024) });
  fs.rmSync(dest, { recursive: true, force: true });
  fs.renameSync(tmp, dest);
  const keep = Math.max(1, Math.floor(+L.config(P).backup.keep) || 7);
  for (const old of list(P).slice(0, -keep)) fs.rmSync(path.join(out, old), { recursive: true, force: true });
  const s = require("./adapt").readState(P);
  s.backup = { last: day };
  require("./adapt").writeState(P, s);
  return dest;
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
  const copies = list(P), reason = why(P);
  console.log(`backup: ${reason ? `off for now: ${reason}` : "on, once a day"}; copies go to ${dir(P)}`);
  for (const c of copies) console.log(`  - ${c}`);
  if (!copies.length) console.log("  (no copies yet; hippo backup --now makes one)");
}

module.exports = { daily, list, dir, why, worthIt, cueLine, run };
