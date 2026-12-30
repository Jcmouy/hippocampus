// Contradiction detector: a cheap, model-free pass that finds wiki pages giving different values for the same fact,
// such as "Postgres version 15" on one page and "Postgres version 16" on another, or two different deadlines.
// Usage: hippo conflicts [--json]
//
// How it works: each sentence or bullet is split into claims of the form (subject, attribute, value).
//  - subject: the one wiki page the sentence is about: a [[link]], a page title or alias written in the text, or else
//    the page the sentence is on. Sentences about two or more subjects are skipped, because the value is ambiguous.
//  - value: a date, a version, an amount of money, a percentage, or a number with a unit (300s, 2 GB, 10 instances),
//    or a bare number after a word such as "port", "timeout" or "limit".
//  - attribute: the nearest meaningful word before the value ("version", "timeout"), the word it completes ("timeout" in
//    "el timeout de la API es 45 s"), or the unit word after it. A version is tied to what it versions ("node version"),
//    and 20 agrees with 20.11.
// Values are normalized (300s equals 5 min, "1,5 GB" equals "1.5 GB", "15 de diciembre de 2026" equals 2026-12-15),
// and words in Spanish and Portuguese map to the same English keys ("puerto" is "port"). Sentences that describe a change
// ("was", "previously", "from X to Y") or a plan ("upgrade to", "next week") are skipped: neither is the current state. Only claims on two different pages are compared, and a pair that
// one of the pages already lists under "## Contradictions" is not reported again. It is a hint for the semantic lint,
// not a verdict: Claude (or you) decides which page is right.
"use strict";
const fs = require("fs");
const path = require("path");
const L = require("./lib");

// ---- words, per language ----
// English, Spanish and Portuguese are built in. Each list maps words of that language to one English key, so a page
// written in Spanish ("el puerto es 5433") and one in English ("port 5432") are compared with each other. To add a
// language, add its words to these tables; everything is matched without accents and in lowercase.
const MONTH_NAMES = {
  1: "jan january ene enero janeiro", 2: "feb february febrero fev fevereiro", 3: "mar march marzo marco",
  4: "apr april abr abril", 5: "may mayo mai maio", 6: "jun june junio junho", 7: "jul july julio julho",
  8: "aug august ago agosto", 9: "sep sept september set septiembre setiembre setembro", 10: "oct october octubre out outubro",
  11: "nov november noviembre novembro", 12: "dec december dic diciembre dez dezembro",
};
const MONTH = new Map(Object.entries(MONTH_NAMES).flatMap(([n, w]) => w.split(" ").map((x) => [x, +n])));
const MONTH_RE = [...MONTH.keys()].sort((a, b) => b.length - a.length).join("|");
const unitList = (kind, factor, words) => words.split(" ").map((w) => [w, [kind, factor]]);
const UNITS = Object.fromEntries([
  ...unitList("time", 0.001, "ms milliseconds millisecond milisegundos milisegundo"),
  ...unitList("time", 1, "s sec secs second seconds seg segundo segundos"),
  ...unitList("time", 60, "m min mins minute minutes minuto minutos"),
  ...unitList("time", 3600, "h hr hrs hour hours hora horas"),
  ...unitList("days", 1, "day days dia dias"),
  ...unitList("days", 7, "week weeks semana semanas"),
  ...unitList("months", 1, "month months mes meses"),
  ...unitList("months", 12, "year years ano anos"),
  ...unitList("bytes", 1, "b bytes"), ...unitList("bytes", 1e3, "kb"), ...unitList("bytes", 1e6, "mb"), ...unitList("bytes", 1e9, "gb"),
  ...unitList("bytes", 1e12, "tb"), ...unitList("bytes", 1024, "kib"), ...unitList("bytes", 1048576, "mib"), ...unitList("bytes", 1073741824, "gib"),
  ...unitList("tokens", 1, "token tokens"),
  ...unitList("distance", 1, "meter meters metro metros"), ...unitList("distance", 1000, "km"),
]);
// One English key for each attribute word. Words not listed are used as they are.
const SYNONYMS = new Map(Object.entries({
  port: "port puerto porta",
  version: "version versao release",
  timeout: "timeout espera",
  limit: "limit limite tope",
  cost: "cost costs price precio precios costo coste cuesta cuestan vale valen sale salen preco custo custa custam",
  deadline: "deadline due plazo vencimiento vence entrega prazo",
  size: "size tamano tamanho",
  capacity: "capacity capacidad capacidade",
  quota: "quota cuota cota",
  budget: "budget presupuesto orcamento",
  max: "max maximum maximo maxima",
  min: "min minimum minimo minima",
  instance: "instance instancia",
  replica: "replica",
  worker: "worker trabajador",
  thread: "thread hilo",
  retry: "retry retrie reintento tentativa",
  core: "core nucleo",
  node: "node nodo",
  user: "user usuario",
  connection: "connection conexion conexao",
  attempt: "attempt intento",
  seat: "seat asiento",
  request: "request peticion solicitud requisicao",
  server: "server servidor",
  released: "released lanzado lanzada lanzamiento lancado lancada lancamento",
}).flatMap(([key, w]) => w.split(" ").map((x) => [x, key])));
// Spanish and Portuguese plurals in "-es" lose only the "s" in singular(): "versiones" -> "versione" -> "version".
const canon = (w) => SYNONYMS.get(w) || (w.endsWith("e") && SYNONYMS.get(w.slice(0, -1))) || w;
// Countable unit words: "10 instances", "10 instancias". The word itself (in English) is the attribute.
const COUNT_WORDS = new Set("instance replica worker thread retry core cpu node page user seat request connection shard partition attempt server".split(" "));
// Keys after which a bare number is a value: "port 5432", "puerto 5432".
const BARE_OK = new Set("version port timeout limit max min retry replica instance worker thread cost budget quota ttl size capacity deadline node python postgres java".split(" "));
// Words that mean the sentence reports a change, the past or a plan, not a current claim (matched without accents).
const HISTORY = new RegExp([
  "\\b(was|were|previously|formerly|used to|no longer|deprecated|until|before|upgraded|downgraded|migrated|changed|instead of|replaced|old|older|legacy|from \\S+ to)\\b",
  // ...or a plan, which is not the current state either.
  "\\b(upgrade to|migrate to|move to|switch to|planned|upcoming|next (week|month|quarter|year|sprint|release)|proxim[oa]s? (semana|mes|ano|sprint|version)|vamos a|planea\\w*|planej\\w*|em breve)\\b",
  "\\b(era|eran|fue|fueron|antes|anteriormente|ya no|hasta|migr\\w+|cambi\\w+|actualiz\\w+|en vez de|en lugar de|reemplaz\\w+|viejo|vieja|antiguo|antigua|pas\\w+ de \\S+ a)\\b",
  "\\b(foi|foram|nao mais|ate|mud\\w+|atualiz\\w+|em vez de|substitu\\w+|velho|velha|antigo|antiga|de \\d\\S* para)\\b",
  "\\bde \\d\\S* a \\d", "->", "=>", "\\u2192",
].join("|"), "i");
// Attributes that number things rather than measure them ("task 5.5", "tarea 5.5", "step 3"): never a fact to compare.
const ID_WORDS = new Set(("task step phase stage section chapter part item figure table page line rule issue ticket pr pull commit episode round question point note row column level tier option "
  + "tarea paso fase etapa seccion capitulo parte figura tabla pagina linea regla ronda pregunta punto nota fila columna nivel opcion "
  + "tarefa passo secao tabela linha regra rodada pergunta ponto coluna opcao").split(" "));
const STOP = new Set(("the a an is are be of to in on at for and or with by as it its this that these those set sets use uses using runs run has have had our we your my their about around approx approximately roughly default currently now today per each every than then also only just again still seen saw noticed observed "
  + "el la los las lo de del un una unos unas es son esta estan ser usa usan usamos corre corren tiene tienen en con por para y o u que se su sus al como cada actualmente hoy aprox aproximadamente unos otra vez nuevamente todavia visto vimos "
  + "o os as do da dos das um uma e sao estao usa usam em com seu sua ao cada atualmente hoje cerca novamente ainda visto vimos").split(" "));

const deaccent = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036F]/g, "");
const fold = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036F]/g, "");
const singular = (w) => (w.length > 4 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);

/**
 * A number as written: "1,200" and "1.200,5" use thousands separators, "1,5" is a decimal comma (Spanish, Portuguese).
 * A comma followed by exactly three digits is a thousands separator; any other single comma is a decimal point.
 */
function parseNum(t, money = false) { // money: also prices and counts, which are never fractions like 1.200
  let x = String(t);
  if (x.includes(",") && x.includes(".")) x = x.lastIndexOf(",") > x.lastIndexOf(".") ? x.replace(/\./g, "").replace(",", ".") : x.replace(/,/g, "");
  else if (x.includes(",")) x = /^\d{1,3}(,\d{3})+$/.test(x) ? x.replace(/,/g, "") : x.replace(",", ".");
  else if (money && /^\d{1,3}(\.\d{3})+$/.test(x)) x = x.replace(/\./g, ""); // "$1.200" and "1.000 usuarios" are thousands, not 1.2 and 1
  return +x;
}
const NUM = "\\d+(?:[.,]\\d+)*";
const iso = (y, m, d) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

/** Values in one sentence (already lowercase-insensitive, without accents): [{ kind, norm, text, index, attrAfter }]. */
function values(s) {
  const out = [], taken = [];
  const free = (i, n) => !taken.some(([a, b]) => i < b && i + n > a);
  const add = (m, v) => { if (!free(m.index, m[0].length)) return; taken.push([m.index, m.index + m[0].length]); out.push({ ...v, text: m[0].trim(), index: m.index, end: m.index + m[0].length }); };
  // Dates, all written as YYYY-MM-DD so "2026-12-15", "Dec 15, 2026" and "15 de diciembre de 2026" are the same value.
  for (const m of s.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) add(m, { kind: "date", norm: m[0] });
  for (const m of s.matchAll(new RegExp(`\\b(\\d{1,2})(?: de| of)? (${MONTH_RE})\\.?(?: de| del)?,? (\\d{4})\\b`, "gi"))) add(m, { kind: "date", norm: iso(m[3], MONTH.get(m[2].toLowerCase()), m[1]) });
  for (const m of s.matchAll(new RegExp(`\\b(${MONTH_RE})\\.? (\\d{1,2}),? (\\d{4})\\b`, "gi"))) add(m, { kind: "date", norm: iso(m[3], MONTH.get(m[1].toLowerCase()), m[2]) });
  // Money. "$" alone is the same kind as US dollars; other currencies are their own kind, so they are never compared.
  const CUR = [["usd", "(?:US\\$|USD ?|\\$)\\s?", "\\s?(?:usd|dollars?|dolares?)\\b"], ["eur", "(?:\\u20AC|EUR ?)\\s?", "\\s?(?:eur|euros?)\\b"], ["pesos", "(?:UYU ?|ARS ?|MXN ?)\\s?", "\\s?pesos?\\b"], ["reais", "R\\$\\s?", "\\s?reais\\b"]];
  for (const [cur, pre, post] of [CUR[3], ...CUR.slice(0, 3)]) {
    for (const m of s.matchAll(new RegExp(`${pre}(${NUM})`, "gi"))) add(m, { kind: `money-${cur}`, norm: String(parseNum(m[1], true)) });
    for (const m of s.matchAll(new RegExp(`\\b(${NUM})${post}`, "gi"))) add(m, { kind: `money-${cur}`, norm: String(parseNum(m[1], true)) });
  }
  for (const m of s.matchAll(new RegExp(`\\b(${NUM})\\s?(?:%|por ciento|percent|por cento)`, "gi"))) add(m, { kind: "percent", norm: String(parseNum(m[1])) });
  for (const m of s.matchAll(new RegExp(`\\b(${NUM})\\s?([a-z]+)\\b`, "gi"))) {
    const u = m[2].toLowerCase();
    if (/\d\.\d+\.\d/.test(m[1])) continue; // 1.2.3 is a version, not an amount
    if (UNITS[u]) add(m, { kind: UNITS[u][0], norm: String(+(parseNum(m[1]) * UNITS[u][1]).toPrecision(6)) });
    else if (COUNT_WORDS.has(canon(singular(u)))) add(m, { kind: "count", norm: String(parseNum(m[1], true)), attrAfter: canon(singular(u)) });
  }
  for (const m of s.matchAll(/(?:^|[\s(])(v?)(\d+\.\d+(?:\.\d+)*)\b/gi)) {
    const at = m.index + m[0].length - m[1].length - m[2].length;
    add({ index: at, 0: m[1] + m[2] }, { kind: "version", norm: m[2] });
  }
  for (const m of s.matchAll(/\b\d+(?:,\d{3})*\b/g)) if (free(m.index, m[0].length)) out.push({ kind: "bare", norm: String(parseNum(m[0])), text: m[0], index: m.index, end: m.index + m[0].length });
  return out.sort((a, b) => a.index - b.index);
}

/** The attribute of a value: the nearest meaningful word in the five words before it (Spanish and Portuguese put "de" and "es" in between), or the word it completes ("timeout" in "el timeout de la API es 45 s"), or the unit word after it. */
function attribute(s, v, subjectWords) {
  if (v.attrAfter) return v.attrAfter;
  const before = fold(s.slice(0, v.index)).split(/[^a-z0-9-]+/).filter(Boolean).slice(-8).reverse();
  const ok = (w) => w.length > 2 && !STOP.has(w) && !subjectWords.has(w) && !/^\d/.test(w);
  // "the timeout of the API is 30", "el timeout de la API es 45": a word right after "of"/"de" (with or without an article)
  // completes the word before it, so the attribute is that earlier word when there is one.
  // The word it completes is the one right before "of"/"de" (or before "of the"/"de la"); anything else stays as it is.
  const headOf = (i) => (OF.has(before[i + 1]) ? i + 2 : ARTICLES.has(before[i + 1]) && OF.has(before[i + 2]) ? i + 3 : -1);
  let i = before.findIndex(ok), of = "";
  if (i === -1 || i >= 5) return ""; // the nearest word must be within five words of the value
  for (let h = headOf(i); h > -1 && h < before.length && ok(before[h]) && !PRODUCTS.has(before[i]); h = headOf(i)) { of = before[i]; i = h; }
  const w = before[i];
  if (ID_WORDS.has(w) || ID_WORDS.has(singular(w))) return "#id";
  const word = (x) => (PRODUCTS.has(x) ? x : canon(singular(x))); // "postgres" is a name, not a plural
  const attr = word(w);
  // A version belongs to the thing it versions: "Node version 20", "la version de Node es 20" and "Node 20" are all
  // "node version", so the Node and Python versions on one page are never compared with each other.
  if (attr === "version") {
    const q = of || (ok(before[i + 1] || "") && !OF.has(before[i + 1]) ? before[i + 1] : "");
    return q && word(q) !== "version" ? `${word(q)} version` : "version";
  }
  return PRODUCTS.has(attr) ? `${attr} version` : attr;
}
const PRODUCTS = new Set("python postgres java node".split(" "));
const OF = new Set("of to for de del da do das dos para".split(" "));
const ARTICLES = new Set("the a an el la los las o a os as".split(" "));
// Attributes whose value is a version: "20" and "20.11" agree (20.11 is a 20), so only different versions are reported.
const isVersion = (attr) => attr === "version" || attr.endsWith(" version");
const sameVersion = (a, b) => a.startsWith(`${b}.`) || b.startsWith(`${a}.`);

/** Split a body into sentences with their line numbers, leaving out code, tables' header rows and quoted text. */
function sentences(body, offset) {
  const out = [];
  let code = false, section = "";
  body.split(/\r?\n/).forEach((line, i) => {
    if (/^\s*(```|~~~)/.test(line)) { code = !code; return; }
    if (code || /^\s*>/.test(line) || /^\s*\|?\s*:?-{3,}/.test(line)) return;
    const h = line.match(/^#{1,6}\s+(.*)/);
    if (h) { section = fold(h[1]); return; }
    if (/^(contradictions|counter-arguments|history|changelog|contradicciones|contradicoes|contraargumentos|contra-argumentos|historial|historia|historico|cambios)/.test(section)) return;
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
      names: [...new Set([fm.title, ...aliases].map((x) => deaccent(x).trim()).filter((x) => x.length >= 2 && /[A-Z0-9]/.test(x)))],
      listed: /** @type {Set<string>} */ (new Set()) }; // filled below, from the page's Contradictions section
  });
  const byName = new Map(pages.map((p) => [p.name, p]));
  // One regular expression for every page name written in plain text, built once (a vault can have thousands of sentences).
  const owners = new Map();
  for (const q of pages) for (const n of q.names) (owners.get(n) || owners.set(n, new Set()).get(n)).add(q.name);
  const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const namesRe = owners.size ? new RegExp(`(?<![A-Za-z0-9])(?:${[...owners.keys()].sort((x, y) => y.length - x.length).map(esc).join("|")})(?![A-Za-z0-9])`, "g") : null;
  const out = [];
  for (const p of pages) {
    const contra = fold((p.body.split(/^#{1,6}\s+(?:contradictions|contradicciones|contradi[c\u00e7][o\u00f5]es)/im)[1] || "").split(/^#{1,6}\s/m)[0]);
    p.listed = new Set([...contra.matchAll(/\[\[([^\]|#]+)/g)].map((m) => m[1].trim()));
    for (const s of sentences(p.body, p.offset)) {
      if (HISTORY.test(deaccent(s.text))) continue;
      const subjects = new Set([...s.text.matchAll(/\[\[([^\]|#]+)/g)].map((m) => m[1].trim()).filter((n) => byName.has(n)));
      if (namesRe) for (const m of deaccent(s.text).matchAll(namesRe)) for (const n of owners.get(m[0])) if (n !== p.name) subjects.add(n);
      if (subjects.size > 1) continue;
      const subject = subjects.size ? [...subjects][0] : p.name;
      const sp = byName.get(subject);
      const subjectWords = new Set([subject, ...sp.labels].join(" ").split(/[^a-z0-9]+/).filter(Boolean));
      const plain = deaccent(s.text.replace(/\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g, (m, n) => n.replace(/-/g, " ")));
      const vs = values(plain);
      const seen = new Map();
      for (const v of vs) {
        const attr = attribute(plain, v, subjectWords);
        if (!attr) continue;
        if (v.kind === "bare" && !BARE_OK.has(attr) && !isVersion(attr)) continue;
        if (attr === "#id" || ID_WORDS.has(attr)) continue;
        // A version and a plain number are the same kind of value: "version 16" and "version 15.2" are compared.
        const key = `${subject}|${attr}|${v.kind === "bare" || v.kind === "version" ? "number" : v.kind}`;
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
      if (isVersion(a.attr) && sameVersion(a.value, b.value)) continue;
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
