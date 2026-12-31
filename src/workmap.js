// The work map: what keeps coming back across sessions (a client, a project, a case, a course, a product) gets a page
// of its own, with nothing to set up. Model-free bookkeeping:
//  - Each session counts toward the folder it ran in (the clearest sign of what the work was for) and toward the
//    things sleep named in "entities". The tally is in .work-map.json in the vault (git ignores it).
//  - Once one came up in workMap.minSessions sessions on workMap.minDays different days, its page is made under
//    wiki/entities/, as a draft tagged work-map, listed in the index and on the [[work-map]] page: its sessions, the
//    decisions they took and the open to-dos that name it. Later sessions keep that part up to date; what the user
//    writes above "## Sessions" is kept, and taking the work-map tag off stops the updates.
//  - A page archived or deleted is not made again. automation.writes false or workMap.enabled false stops it all.
//  - The start note names the page when Claude starts in its folder.
"use strict";
const fs = require("fs");
const path = require("path");
const L = require("./lib");

const mapFile = (P) => path.join(P.vault, ".work-map.json");
const MARK = "## Sessions";
const HUB = "work-map";

/** @returns {Record<string, {name: string, kind: string, folder?: string, sessions: Array<{s: string, d: string, t: string, ep?: string, dec?: string[]}>, page?: string, gone?: boolean}>} */
function read(P) {
  try { const m = JSON.parse(fs.readFileSync(mapFile(P), "utf8")); return m && typeof m === "object" && !Array.isArray(m) ? m : {}; } catch { return {}; }
}
function write(P, m) {
  const first = !fs.existsSync(mapFile(P));
  L.writeAtomic(mapFile(P), JSON.stringify(m));
  if (first) require("./adapt").ignore(P, ".work-map.json");
}

/** A name worth a page: up to 6 words, 60 characters, letters, digits and plain punctuation, reading like no instruction. */
function cleanName(v) {
  const s = L.stripInvisible(L.redact(String(v == null ? "" : v))).replace(/\s+/g, " ").trim().replace(/[.,;:]+$/, "");
  if (!s || s.length > 60 || s.split(" ").length > 6 || /redacted|https?:|www\.|@/i.test(s)) return "";
  if (!/^[\p{L}\p{N}][\p{L}\p{M}\p{N} .&'()+/-]*$/u.test(s) || /^\d+$/.test(s) || L.suspicious(s)) return "";
  return s;
}
const KINDS = ["client", "project", "case", "course", "product", "person", "organization", "other"];
const keyOf = (name) => L.slug(name).slice(0, 60);

/** The folder a session ran in, when it stands for a piece of work (not the home folder, the vault or a temp folder). */
function folderOf(P, cwd) {
  if (!cwd) return "";
  const n = L.norm(cwd), home = L.norm(require("os").homedir()), tmp = L.norm(require("os").tmpdir());
  if (n === home || n === tmp || n === L.norm(P.vault) || n.startsWith(L.norm(P.vault) + "/")) return "";
  const base = path.basename(String(cwd).replace(/[\\/]+$/, ""));
  // Folders that hold work without being a piece of work: the usual ones, synced folders, and new or scratch folders.
  if (/^(desktop|escritorio|documents|documentos|mis documentos|my documents|downloads|descargas|src|code|projects|proyectos|repos|work|trabajo|onedrive( - .*)?|dropbox|google ?drive|mi unidad|my drive|icloud ?drive|box|new folder( \(\d+\))?|nueva carpeta( \(\d+\))?|untitled( folder)?|sin t[i\u00ed]tulo|test|tests|testing|prueba|pruebas|temp|tmp|scratch|borrador|borradores|misc|varios|old|viejo)$/i.test(base)) return "";
  return cleanName(base.replace(/[_]+/g, " "));
}

/**
 * Counts one session toward its folder and the things sleep named. Returns the pages made or updated.
 * @param {any} j the model's answer (j.entities, j.decisions)
 */
function record(P, tr, j, epFile) {
  const cfg = L.config(P).workMap;
  if (cfg.enabled === false || !L.autoWrites(P)) return [];
  const m = read(P), sid = tr.session.slice(0, 8), day = L.dayOf(tr.start || Date.now()) || L.today();
  const title = String(j && j.title || "").replace(/\s+/g, " ").trim().slice(0, 80) || "session";
  const dec = (Array.isArray(j && j.decisions) ? j.decisions : []).map((x) => L.stripInvisible(L.redact(String(x || ""))).replace(/\s+/g, " ").trim().slice(0, 160)).filter(Boolean).slice(0, 3);
  const named = [];
  const folder = folderOf(P, tr.cwd);
  if (folder) named.push({ name: folder, kind: "project", folder: L.norm(tr.cwd) });
  for (const e of (Array.isArray(j && j.entities) ? j.entities : []).slice(0, 4)) {
    const name = cleanName(e && (typeof e === "string" ? e : e.name));
    if (!name) continue;
    const kind = KINDS.includes(String(e && e.kind || "").toLowerCase()) ? String(e.kind).toLowerCase() : "other";
    named.push({ name, kind });
  }
  const touched = new Set();
  for (const e of named) {
    const k = keyOf(e.name);
    if (!k || touched.has(k)) continue;
    touched.add(k);
    const cur = (m[k] ||= { name: e.name, kind: e.kind, sessions: [] });
    if (e.folder && !cur.folder) cur.folder = e.folder;
    if (cur.kind === "other" && e.kind !== "other") cur.kind = e.kind;
    const row = { s: sid, d: day, t: title, ...(epFile ? { ep: path.basename(epFile) } : {}), ...(dec.length ? { dec } : {}) };
    const at = cur.sessions.findIndex((x) => x.s === sid);
    if (at > -1) cur.sessions[at] = row; else cur.sessions.push(row);
    cur.sessions = cur.sessions.sort((a, b) => a.d.localeCompare(b.d)).slice(-50);
  }
  const out = [];
  // Twice: a page made in this run shows up under Related on the pages of the same session.
  for (const pass of [1, 2]) {
    for (const [k, e] of Object.entries(m)) {
      if (!touched.has(k) || e.gone) continue;
      const days = new Set(e.sessions.map((x) => x.d)).size;
      if (!e.page && (e.sessions.length < cfg.minSessions || days < cfg.minDays)) continue;
      const done = writePage(P, k, e, m);
      if (done && !out.includes(done)) out.push(done);
    }
    if (pass === 1 && !out.length) break;
  }
  write(P, m);
  return out;
}

const pageFile = (P, name) => path.join(P.wiki, "entities", `${name}.md`);
/** Open to-dos that name the thing, or carry its folder's tag. */
function loopsFor(P, e) {
  const words = L.tokenize(e.name), tag = L.slug(e.name);
  return L.openLoops(P).filter((l) => {
    const t = L.tokenize(L.loopText(l)), tagged = ((l.match(/^\d{4}-\d{2}-\d{2} \(([^)]*)\)/) || [])[1] || "").toLowerCase();
    return (tagged && L.slug(tagged) === tag) || (words.length && words.every((w) => t.includes(w)));
  }).slice(0, 8);
}
/** Other pages of the map that came up in the same sessions (at least 2, or every one of a page with fewer). */
function related(e, m, self) {
  const mine = new Set(e.sessions.map((x) => x.s));
  return Object.values(m).filter((o) => o !== e && o.page && !o.gone && o.page !== self)
    .map((o) => ({ page: String(o.page), n: o.sessions.filter((x) => mine.has(x.s)).length, of: o.sessions.length }))
    .filter((o) => o.n >= Math.min(2, o.of, mine.size)).sort((a, b) => b.n - a.n).slice(0, 6);
}
function section(P, e, m = {}, self = "") {
  const first = e.sessions[0].d, last = e.sessions[e.sessions.length - 1].d;
  // A decision repeated in later sessions is listed once, with the day it was first taken.
  const seen = new Set();
  const decs = e.sessions.flatMap((x) => (x.dec || []).map((d) => ({ d: x.d, t: d }))).filter((x) => { const k = L.tokenize(x.t).join(" ") || x.t.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }).map((x) => `${x.d}: ${x.t}`).slice(-8);
  const loops = loopsFor(P, e), rel = related(e, m, self);
  return [MARK, ...e.sessions.slice(-15).reverse().map((x) => `- ${x.d}: ${x.t}${x.ep ? ` (episodes/${x.ep})` : ""}`), "",
    "## Decisions", ...(decs.length ? decs.map((d) => `- ${d}`) : ["- (none recorded yet)"]), "",
    "## Open to-dos", ...(loops.length ? loops.map((l) => `- ${L.loopShow(l)}`) : ["- (none in open-loops.md)"]), "",
    ...(rel.length ? ["## Related", ...rel.map((r) => `- [[${r.page}]] (in ${r.n} of the same sessions)`), ""] : []),
    `Kept up to date by Hippocampus from ${e.sessions.length} session(s) between ${first} and ${last}. Remove the work-map tag to stop the updates; see [[${HUB}]].`, ""].join("\n");
}
/**
 * The page name for a thing: its slug, or "<slug>-work" when a page of another kind already has that name elsewhere in
 * the wiki (page names are unique across folders). "" when both are taken.
 */
function nameFor(P, k, e) {
  if (e.page) return String(e.page);
  const own = L.norm(pageFile(P, k));
  const taken = new Set(L.wikiPages(P).filter((f) => L.norm(f) !== own).map((f) => path.basename(f, ".md")));
  taken.add(HUB);
  if (!taken.has(k)) return k;
  return taken.has(`${k}-work`) ? "" : `${k}-work`;
}
/** Makes the page, or brings its kept-up-to-date part up to date. Returns its name, or "" when nothing changed. */
function writePage(P, key, e, m = {}) {
  const k = nameFor(P, key, e);
  if (!k) return "";
  const f = pageFile(P, k);
  const archived = fs.existsSync(path.join(P.wiki, "archive")) && fs.readdirSync(path.join(P.wiki, "archive"), { recursive: true }).some((x) => path.basename(String(x)) === `${k}.md`);
  if (e.page && !fs.existsSync(f)) { e.gone = true; return ""; } // archived or deleted by the user: not made again
  if (!e.page && archived) { e.gone = true; return ""; }
  const n = e.sessions.length, first = e.sessions[0].d, kind = e.kind === "other" ? "work" : e.kind;
  const eps = e.sessions.filter((x) => x.ep).slice(-5).map((x) => `episodes/${x.ep}`);
  const today = L.today();
  if (fs.existsSync(f)) {
    const text = fs.readFileSync(f, "utf8"), p = L.parseFrontmatter(text);
    if (!p || !String(text).includes(MARK)) { if (!e.page) e.gone = true; return ""; } // a page of the user's own: left alone
    const tags = Array.isArray(p.fm.tags) ? p.fm.tags : String(p.fm.tags || "").split(",");
    if (!tags.map((t) => String(t).trim()).includes("work-map")) return "";
    const head = text.slice(0, text.indexOf(MARK));
    const next = head.replace(/^updated: .*$/m, `updated: ${today}`).replace(/^sources: .*$/m, `sources: [${eps.join(", ") || `[[${HUB}]]`}]`) + section(P, e, m, k);
    if (next === text) return "";
    fs.writeFileSync(f, next);
    e.page = k;
    return k;
  }
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tldr = `A ${kind} that came up in ${n} sessions since ${first}: its sessions, decisions and open to-dos, kept up to date.`;
  fs.writeFileSync(f, `---
title: ${e.name.replace(/:/g, " -")}
type: entity
status: draft
confidence: low
created: ${today}
updated: ${today}
sources: [${eps.join(", ") || `[[${HUB}]]`}]
tags: [work-map, ${kind}]
tldr: ${tldr}
origin: work map (hippocampus, from ${n} sessions)
---
${e.name} came up in ${n} sessions, so it has a page of its own. Write what matters about it here, above the sessions: it is kept.

${section(P, e, m, k)}`);
  e.page = k;
  hub(P, k, tldr);
  return k;
}
/** The [[work-map]] page lists every page the map made, and the index lists both. */
function hub(P, k, tldr) {
  const f = pageFile(P, HUB), today = L.today();
  if (!fs.existsSync(f)) {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, `---
title: Work map
type: entity
status: draft
confidence: low
created: ${today}
updated: ${today}
sources: [.work-map.json]
tags: [work-map]
tldr: What keeps coming back across sessions (clients, projects, cases, courses), one page each, made and kept up to date by Hippocampus.
---
Each page below was made after it came up in several sessions on different days. Archive one you do not want (hippo decay --apply <page>): it is not made again.

## Pages
`);
    indexLine(P, HUB, "What keeps coming back across sessions (clients, projects, cases, courses), one page each, made and kept up to date by Hippocampus.");
  }
  const text = fs.readFileSync(f, "utf8");
  if (!text.includes(`[[${k}]]`)) fs.writeFileSync(f, text.replace(/^updated: .*$/m, `updated: ${today}`).replace(/\n?$/, "\n") + `- [[${k}]] - ${tldr}\n`);
  indexLine(P, k, tldr);
}
function indexLine(P, k, tldr) {
  const f = path.join(P.wiki, "index.md");
  if (!fs.existsSync(f)) return;
  let text = fs.readFileSync(f, "utf8");
  if (text.includes(`[[${k}]]`)) return;
  const line = `- [[${k}]] - ${tldr} (draft)`;
  const m = text.match(/^## (Entities|Entidades)\s*$/m);
  if (m && m.index !== undefined) {
    const at = text.indexOf("\n", m.index) + 1;
    text = text.slice(0, at) + line + "\n" + text.slice(at);
  } else text = text.replace(/\n?$/, "\n") + `\n## ${/^span/i.test(String(L.config(P).sleep.language)) ? "Entidades" : "Entities"}\n${line}\n`;
  fs.writeFileSync(f, text);
}

/**
 * Work that went quiet with to-dos still open: pages of the map with no session for `days` days whose open to-dos name
 * them. The weekly check lists them, so nothing waits forgotten.
 * @returns {Array<{page: string, name: string, last: string, idle: number, loops: string[]}>}
 */
function quiet(P, days = 30) {
  const out = [];
  for (const e of Object.values(read(P))) {
    if (!e.page || e.gone || !fs.existsSync(pageFile(P, String(e.page)))) continue;
    const last = e.sessions.length ? e.sessions[e.sessions.length - 1].d : "", idle = -(L.daysUntil(last) ?? 0);
    if (!last || idle < days) continue;
    const loops = loopsFor(P, e);
    if (loops.length) out.push({ page: String(e.page), name: e.name, last, idle, loops });
  }
  return out.sort((a, b) => b.idle - a.idle);
}
/** The start-note line for the page of the work in this folder ("" when it has none). */
function cueLine(P, cwd) {
  if (L.config(P).workMap.enabled === false) return "";
  const n = L.norm(cwd || "");
  const hit = Object.values(read(P)).find((e) => e.page && !e.gone && e.folder && (n === e.folder || n.startsWith(e.folder + "/")));
  if (!hit || !fs.existsSync(pageFile(P, String(hit.page)))) return "";
  return `This folder's work has a page: [[${hit.page}]] (${hit.sessions.length} sessions; its decisions and open to-dos; read it when the task touches them)`;
}

function run(argv) {
  const P = L.paths(L.vaultDir(argv)), m = read(P), cfg = L.config(P).workMap;
  const rows = Object.entries(m).sort((a, b) => b[1].sessions.length - a[1].sessions.length);
  console.log(`work map: ${rows.length} thing(s) seen; a page is made after ${cfg.minSessions} sessions on ${cfg.minDays} different days${cfg.enabled === false ? " (off: workMap.enabled is false)" : ""}`);
  for (const [k, e] of rows.slice(0, 40)) console.log(`  - ${e.name} (${e.kind}): ${e.sessions.length} session(s), ${new Set(e.sessions.map((x) => x.d)).size} day(s)${e.gone ? ", page removed by you (not made again)" : e.page ? `, page [[${e.page}]]` : ""}`);
}
module.exports = { run, record, read, cueLine, quiet, nameFor, cleanName, folderOf, writePage, loopsFor, mapFile, HUB };
