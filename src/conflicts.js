// Contradiction detector: a cheap, model-free pass that finds wiki pages giving different values for the same fact,
// such as "Postgres version 15" on one page and "Postgres version 16" on another, or two different deadlines.
// Usage: hippo conflicts [--json]
//
// How it works: each sentence or bullet is split into claims of the form (subject, attribute, value).
//  - subject: the one wiki page the sentence is about: a [[link]], a page title or alias written in the text, or else
//    the page the sentence is on. Sentences about two or more subjects are skipped, because the value is ambiguous.
//  - value: a date, a version, an amount of money, a percentage, or a number with a unit (300s, 2 GB, 10 instances),
//    or a bare number after a word such as "port", "timeout" or "limit".
//  - attribute: the nearest meaningful word before the value ("version", "timeout"), or the unit word after it.
// Values are normalized (300s equals 5 min), and sentences that describe a change ("was", "previously", "from X to Y")
// are skipped, since history is not a contradiction. Only claims on two different pages are compared, and a pair that
// one of the pages already lists under "## Contradictions" is not reported again. It is a hint for the semantic lint,
// not a verdict: Claude (or you) decides which page is right.
"use strict";
const fs = require("fs");
const path = require("path");
const L = require("./lib");

const MONTHS = "jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec";
const UNITS = {
  ms: ["time", 0.001], s: ["time", 1], sec: ["time", 1], secs: ["time", 1], second: ["time", 1], seconds: ["time", 1],
  m: ["time", 60], min: ["time", 60], mins: ["time", 60], minute: ["time", 60], minutes: ["time", 60],
  h: ["time", 3600], hr: ["time", 3600], hrs: ["time", 3600], hour: ["time", 3600], hours: ["time", 3600],
  day: ["days", 1], days: ["days", 1], week: ["days", 7], weeks: ["days", 7], month: ["months", 1], months: ["months", 1], year: ["months", 12], years: ["months", 12],
  b: ["bytes", 1], kb: ["bytes", 1e3], mb: ["bytes", 1e6], gb: ["bytes", 1e9], tb: ["bytes", 1e12], kib: ["bytes", 1024], mib: ["bytes", 1048576], gib: ["bytes", 1073741824],
  tokens: ["tokens", 1], token: ["tokens", 1], k: ["count", 1e3],
};
// Countable unit words: "10 instances". The word itself is the attribute.
const COUNT_WORDS = new Set("instances instance replicas replica workers worker threads thread retries retry cores core cpus cpu nodes node pages users seats requests connections shards partitions attempts".split(" "));
// Words after which a bare number is a value: "port 5432", "limit 100".
const BARE_OK = new Set("version port timeout limit max maximum min minimum retries replicas instances workers threads price cost budget quota ttl size capacity deadline release node python postgres java".split(" "));
// Words that mean the sentence reports a change or the past, not a current claim.
const HISTORY = /\b(was|were|previously|formerly|used to|no longer|deprecated|until|before|upgraded|downgraded|migrated|changed|instead of|replaced|old|older|legacy|from \S+ to)\b|->|=>|\u2192/i;
// Attributes that number things rather than measure them ("task 5.5", "step 3", "section 2.1"): never a fact to compare.
const ID_WORDS = new Set("task step phase stage section chapter part item figure table page line rule issue ticket pr pull commit episode round question point note row column level tier option".split(" "));
const STOP = new Set("the a an is are be of to in on at for and or with by as it its this that these those set sets use uses using runs run has have had our we your my their its about around approx approximately roughly default currently now today per each every than then also only just".split(" "));

const deaccent = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036F]/g, "");
const fold = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036F]/g, "");
const singular = (w) => (w.length > 4 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);

/** Values in one sentence: [{ kind, norm, text, index, attrAfter }]. */
function values(s) {
  const out = [], taken = [];
  const free = (i, n) => !taken.some(([a, b]) => i < b && i + n > a);
  const add = (m, v) => { if (!free(m.index, m[0].length)) return; taken.push([m.index, m.index + m[0].length]); out.push({ ...v, text: m[0].trim(), index: m.index, end: m.index + m[0].length }); };
  for (const m of s.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) add(m, { kind: "date", norm: m[0] });
  for (const m of s.matchAll(new RegExp(`\\b(\\d{1,2}) (${MONTHS})[a-z]* (\\d{4})\\b|\\b(${MONTHS})[a-z]* (\\d{1,2}),? (\\d{4})\\b`, "gi")))
    add(m, { kind: "date", norm: fold(m[0]).replace(/,/g, "") });
  for (const m of s.matchAll(/(?:\$|USD ?|US\$)\s?(\d+(?:,\d{3})*(?:\.\d+)?)|(\d+(?:,\d{3})*(?:\.\d+)?)\s?(?:USD|dollars)\b/g)) add(m, { kind: "money", norm: String(+String(m[1] || m[2]).replace(/,/g, "")) });
  for (const m of s.matchAll(/(\d+(?:\.\d+)?)\s?%/g)) add(m, { kind: "percent", norm: String(+m[1]) });
  for (const m of s.matchAll(/\b(\d+(?:,\d{3})*(?:\.\d+)?)\s?([a-z]+)\b/gi)) {
    const n = +m[1].replace(/,/g, ""), u = m[2].toLowerCase();
    if (UNITS[u]) add(m, { kind: UNITS[u][0], norm: String(+(n * UNITS[u][1]).toPrecision(6)) });
    else if (COUNT_WORDS.has(u)) add(m, { kind: "count", norm: String(n), attrAfter: singular(u) });
  }
  for (const m of s.matchAll(/(?:^|[\s(])(v?)(\d+\.\d+(?:\.\d+)*)\b/gi)) {
    const at = m.index + m[0].length - m[1].length - m[2].length;
    add({ index: at, 0: m[1] + m[2] }, { kind: "version", norm: m[2] });
  }
  for (const m of s.matchAll(/\b\d+(?:,\d{3})*\b/g)) if (free(m.index, m[0].length)) out.push({ kind: "bare", norm: String(+m[0].replace(/,/g, "")), text: m[0], index: m.index, end: m.index + m[0].length });
  return out.sort((a, b) => a.index - b.index);
}

/** The attribute of a value: the last meaningful word in the three words before it, or the unit word after it. */
function attribute(s, v, subjectWords) {
  if (v.attrAfter) return v.attrAfter;
  const before = fold(s.slice(0, v.index)).split(/[^a-z0-9-]+/).filter(Boolean).slice(-3).reverse();
  for (const w of before) if (w.length > 2 && !STOP.has(w) && !subjectWords.has(w) && !/^\d/.test(w)) return singular(w);
  return "";
}

/** Split a body into sentences with their line numbers, leaving out code, tables' header rows and quoted text. */
function sentences(body, offset) {
  const out = [];
  let code = false, section = "";
  body.split(/\r?\n/).forEach((line, i) => {
    if (/^\s*(```|~~~)/.test(line)) { code = !code; return; }
    if (code || /^\s*>/.test(line) || /^\s*\|?\s*:?-{3,}/.test(line)) return;
    const h = line.match(/^#{1,6}\s+(.*)/);
    if (h) { section = fold(h[1]); return; }
    if (/^(contradictions|counter-arguments|history|changelog)/.test(section)) return;
    for (const part of line.replace(/`[^`]*`/g, " ").split(/(?<=[.;!?])\s+(?=[A-Z[])|\s+\|\s+/)) if (/\d/.test(part)) out.push({ text: part, line: offset + i + 1 });
  });
  return out;
}

function claims(P) {
  const pages = L.wikiPages(P).map((f) => {
    const t = L.stripBom(fs.readFileSync(f, "utf8"));
    const { fm, body } = L.fmOf(t);
    const name = path.basename(f, ".md");
    const offset = t.split(/\r?\n/).length - body.split(/\r?\n/).length;
    const aliases = Array.isArray(fm.aliases) ? fm.aliases : fm.aliases ? [fm.aliases] : [];
    return { name, file: path.relative(P.vault, f).replace(/\\/g, "/"), fm, body, offset,
      labels: [...new Set([fm.title, ...aliases].map((x) => fold(x).trim()).filter((x) => x.length >= 4))],
      // Names matched in plain text keep their case ("Postgres", not "costs"), so a page titled with a common word
      // does not claim every sentence that uses that word.
      names: [...new Set([fm.title, ...aliases].map((x) => deaccent(x).trim()).filter((x) => x.length >= 2 && /[A-Z0-9]/.test(x)))] };
  });
  const byName = new Map(pages.map((p) => [p.name, p]));
  // One regular expression for every page name written in plain text, built once (a vault can have thousands of sentences).
  const owners = new Map();
  for (const q of pages) for (const n of q.names) (owners.get(n) || owners.set(n, new Set()).get(n)).add(q.name);
  const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const namesRe = owners.size ? new RegExp(`(?<![A-Za-z0-9])(?:${[...owners.keys()].sort((x, y) => y.length - x.length).map(esc).join("|")})(?![A-Za-z0-9])`, "g") : null;
  const out = [];
  for (const p of pages) {
    const contra = fold((p.body.split(/^#{1,6}\s+contradictions/im)[1] || "").split(/^#{1,6}\s/m)[0]);
    p.listed = new Set([...contra.matchAll(/\[\[([^\]|#]+)/g)].map((m) => m[1].trim()));
    for (const s of sentences(p.body, p.offset)) {
      if (HISTORY.test(s.text)) continue;
      const subjects = new Set([...s.text.matchAll(/\[\[([^\]|#]+)/g)].map((m) => m[1].trim()).filter((n) => byName.has(n)));
      if (namesRe) for (const m of deaccent(s.text).matchAll(namesRe)) for (const n of owners.get(m[0])) if (n !== p.name) subjects.add(n);
      if (subjects.size > 1) continue;
      const subject = subjects.size ? [...subjects][0] : p.name;
      const sp = byName.get(subject);
      const subjectWords = new Set([subject, ...sp.labels].join(" ").split(/[^a-z0-9]+/).filter(Boolean));
      const plain = s.text.replace(/\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g, (m, n) => n.replace(/-/g, " "));
      const vs = values(plain);
      const seen = new Map();
      for (const v of vs) {
        const attr = attribute(plain, v, subjectWords);
        if (!attr) continue;
        if (v.kind === "bare" && !BARE_OK.has(attr)) continue;
        if (ID_WORDS.has(attr)) continue;
        const key = `${subject}|${attr}|${v.kind === "bare" ? "number" : v.kind}`;
        if (seen.has(key)) { seen.set(key, null); continue; } // two values for one key in one sentence: a range or a comparison
        seen.set(key, { key, subject, attr, kind: v.kind, value: v.norm, text: v.text, page: p.name, file: p.file, line: s.line, updated: String(p.fm.updated || p.fm.created || "") });
      }
      for (const c of seen.values()) if (c) out.push(c);
    }
  }
  return { claims: out, byName };
}

function find(P) {
  const { claims: all, byName } = claims(P);
  const groups = new Map();
  for (const c of all) (groups.get(c.key) || groups.set(c.key, []).get(c.key)).push(c);
  const found = [];
  for (const list of groups.values()) {
    const vals = new Set(list.map((c) => c.value));
    if (vals.size < 2) continue;
    const pagesOf = new Set(list.map((c) => c.page));
    if (pagesOf.size < 2) continue;
    // One claim per page and value, newest page first.
    const uniq = [...new Map(list.map((c) => [`${c.page}|${c.value}`, c])).values()].sort((a, b) => b.updated.localeCompare(a.updated));
    const pairs = [];
    for (let i = 0; i < uniq.length; i++) for (let j = i + 1; j < uniq.length; j++) {
      const a = uniq[i], b = uniq[j];
      if (a.page === b.page || a.value === b.value) continue;
      if (byName.get(a.page).listed.has(b.page) || byName.get(b.page).listed.has(a.page)) continue;
      pairs.push([a, b]);
    }
    if (!pairs.length) continue;
    const c = list[0];
    found.push({ subject: c.subject, attribute: c.attr, kind: c.kind,
      claims: uniq.filter((x) => pairs.some(([a, b]) => a === x || b === x)).map(({ page, file, line, text, updated }) => ({ page, file, line, value: text, updated })) });
  }
  return found.sort((a, b) => a.subject.localeCompare(b.subject) || a.attribute.localeCompare(b.attribute));
}

function run(argv) {
  const P = L.paths(L.vaultDir(argv));
  if (!fs.existsSync(P.wiki)) { console.error(`No wiki at ${P.wiki}: run hippo init first.`); process.exit(1); }
  const found = find(P);
  if (L.flag(argv, "--json")) return console.log(JSON.stringify(found, null, 1));
  if (!found.length) return console.log("conflicts: no pages give different values for the same fact");
  for (const f of found) {
    console.log(`${f.subject} / ${f.attribute}`);
    f.claims.forEach((c, i) => console.log(`  ${c.value.padEnd(12)} ${c.file}:${c.line}${c.updated ? `  (updated ${c.updated}${i === 0 ? ", newest" : ""})` : ""}`));
  }
  console.log(`\n${found.length} possible contradiction(s). Check each against its sources; record a real one under "## Contradictions" on both pages and set status: disputed.`);
}
module.exports = { find, values, attribute, sentences, run };
if (require.main === module) run(process.argv.slice(2));
