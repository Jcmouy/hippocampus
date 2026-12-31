// Search words beyond the page text, so a search finds a page in the words the user actually uses. Model-free.
//  - Same meaning in English and Spanish: a small built-in list of words that come up in software and project work
//    ("desplegar" finds a page about "deploy"), with Spanish verb forms ("desplegamos", "arregle") matched by their stem.
//  - Typos: a search word that is on no page is matched to the closest word that is (one letter off, two for long words).
//  - Learned from use: when Claude opens a wiki page soon after a message, the message's words become search words for
//    that page (.search-words.json in the vault, kept on this computer: git ignores it). Only words, never the message.
"use strict";
const fs = require("fs");
const path = require("path");
const L = require("./lib");

// Each group holds words that mean the same thing, as tokenize() leaves them (lowercase, no accents, plural cut).
const GROUPS = [
  "deploy deployment desplegar despliegue desplegado deployar",
  "publish publicar publicacion",
  "release lanzamiento lanzar",
  "database db bd",
  "data dato",
  "server servidor",
  "error fallo falla",
  "test testing prueba probar testear",
  "branch rama",
  "merge fusionar mergear",
  "payment pay pago pagar cobro cobrar",
  "price precio cost costo coste",
  "invoice factura facturacion",
  "free gratis gratuito",
  "user usuario",
  "password contrasena",
  "key clave llave",
  "secret secreto",
  "backup respaldo",
  "login signin sesion ingreso iniciar",
  "file archivo fichero",
  "folder carpeta directorio directory",
  "page pagina",
  "search buscar busqueda",
  "update actualizar actualizacion",
  "upgrade migrar migracion migration migrate",
  "install instalar instalacion",
  "setting config configuracion ajuste setup",
  "email correo mail",
  "message mensaje",
  "notification notificacion aviso",
  "event evento",
  "city ciudad",
  "language idioma lenguaje",
  "translation traduccion traducir",
  "review revision revisar",
  "lesson leccion",
  "task tarea pendiente todo",
  "meeting reunion",
  "document documento documentacion doc",
  "step paso",
  "rule regla",
  "limit limite",
  "slow lento lentitud",
  "crash caida",
  "delete borrar eliminar",
  "create crear",
  "build compilar construir",
  "run correr ejecutar",
  "fix arreglar arreglo solucion solucionar",
  "schedule programar cron horario",
  "week semana weekly semanal",
  "daily diario",
  "phone telefono celular",
  "map mapa",
  "hook gancho",
  "repository repo repositorio",
// Each word also as its plural is stored, since tokenize() cuts plurals unevenly ("invoices" is "invoic").
  "send enviar envio mandar",
  "certificate cert certificado",
  "always siempre", "never nunca", "before antes", "after despues",
  "push pushear subir", "pull bajar", "check chequear verificar comprobar", "use usar", "customer client cliente",
  "commit commitear", "write escribir", "read leer", "close cerrar", "open abrir", "start empezar arrancar comenzar",
  "finish terminar", "change cambio cambiar", "add agregar anadir", "remove quitar sacar", "save guardar",
  "renew renewal renovar renovacion",
  "cancel cancelar cancelacion",
  "book booking reservar reserva",
  "report informe reporte",
  "contract contrato",
  "call llamar llamada",
  "month mes monthly mensual",
  "january enero", "february febrero", "march marzo", "april abril", "june junio",
  "july julio", "august agosto", "september septiembre setiembre", "october octubre", "november noviembre", "december diciembre",
  // Everyday work outside software, so a search in the user's words finds a page written in the other language.
  "deadline plazo vencimiento vence", "budget presupuesto", "quote cotizacion", "supplier proveedor", "employee empleado trabajador",
  "salary sueldo salario", "tax impuesto", "complaint reclamo queja", "lawsuit demanda juicio", "letter carta", "appointment cita turno",
  "student alumno estudiante", "course curso", "class clase", "sale venta vender", "purchase compra comprar", "order pedido",
  "receipt recibo", "debt deuda", "loan prestamo", "rent alquiler arriendo", "hearing audiencia", "court juzgado tribunal", "judge juez",
  "lawyer abogado", "dismissal despido cese", "doctor medico", "draft borrador", "template plantilla modelo", "signature firma firmar",
  "agreement acuerdo convenio", "proposal propuesta", "patient paciente", "project proyecto", "company empresa", "partner socio",
].map((g) => [...new Set(g.split(" ").flatMap((w) => [w, `${w}s`, `${w}es`].map((x) => L.tokenize(x)[0] || x)))]);

// What may follow a Spanish verb's stem ("despleg-ar", "despleg-amos", "despleg-ue"), so "desplegable" (a dropdown) or
// "actual" (current) is not taken for a form of "desplegar" or "actualizar".
const ENDINGS = new Set(("ar er ir o a as an amos emos imos ais ado ada ados adas ido ida idos idas ando iendo e es en emo "
  + "aste iste aron ieron io ia ian aba aban abamos ara aran ue uen ues ia ias ian are aria arian ando "
  // and the same with a final "s" already cut by tokenize() ("desplegamos" is stored as "desplegamo")
  + "amo emo imo ai abamo"
  // and with a final "e" cut too ("desplegue" is stored as "desplegu", "desplegaste" as "desplegast")
  + " u ast ist").split(" ").concat([""]));
// Words that look like a verb form but are mostly something else ("publico" is usually "public").
const NOT_A_FORM = new Set(["publico", "publica", "actual", "actuale", "prueba"]);
/** True when a and b are the same word, or forms of one Spanish verb: a shared stem and a verb ending after it. */
const sameWord = (a, b) => {
  if (a === b) return true;
  if (a.length < 5 || b.length < 5 || NOT_A_FORM.has(a) || NOT_A_FORM.has(b)) return false;
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  for (let k = n; k >= 4; k--) if (ENDINGS.has(a.slice(k)) && ENDINGS.has(b.slice(k))) return true;
  return false;
};
/** The other words with the same meaning as this one (not the word itself). */
function sameMeaning(word) {
  const out = new Set();
  for (const g of GROUPS) if (g.some((w) => sameWord(w, word))) for (const w of g) if (w !== word) out.add(w);
  return [...out];
}

/** Edit distance with a cap (stops early once past it). */
function distance(a, b, cap = 2) {
  if (Math.abs(a.length - b.length) > cap) return cap + 1;
  let older = /** @type {number[]} */ ([]), prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      // Two letters swapped ("deplyo" for "deploy") count as one typo.
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cur[j] = Math.min(cur[j], older[j - 2] + 1);
      best = Math.min(best, cur[j]);
    }
    if (best > cap) return cap + 1;
    older = prev; prev = cur;
  }
  return prev[b.length];
}
/** The closest known word for a word on no page: one letter off (two from 8 letters), the most common one on a tie. */
function closest(word, vocab) {
  if (word.length < 5 || /^\d+$/.test(word)) return ""; // "cart" is too short to tell a typo from another word
  const cap = word.length >= 8 ? 2 : 1;
  let best = "", bd = cap + 1, bf = 0;
  for (const [w, df] of vocab) {
    if (w[0] !== word[0] && cap === 1) continue; // a typo rarely changes the first letter of a short word
    const d = distance(word, w, cap);
    if (d < bd || (d === bd && d <= cap && df > bf)) { best = w; bd = d; bf = df; }
  }
  return bd <= cap ? best : "";
}

/** A rough English stem, for other forms of a word: "skipped" and "skipping" are "skip", "deployed" is "deploy". */
function stem(w) {
  let s = w;
  if (s.length > 5 && s.endsWith("ing")) s = s.slice(0, -3);
  else if (s.length > 4 && s.endsWith("ed")) s = s.slice(0, -2);
  else return w;
  if (s.length > 3 && s[s.length - 1] === s[s.length - 2] && !/[lsz]/.test(s[s.length - 1])) s = s.slice(0, -1);
  return s;
}
/** Each stem with the words on the pages that have it. */
function stemIndex(vocab) {
  const idx = new Map();
  for (const w of vocab.keys()) { const s = stem(w); (idx.get(s) || idx.set(s, []).get(s)).push(w); }
  return idx;
}

/**
 * The search, word by word: each word with the words that also count for it and how much (1 for the word itself,
 * 0.9 for another form of it, 0.8 for one with the same meaning, 0.7 for a typo's fix). vocab maps each word on any
 * page to its page count.
 * @returns {{word: string, alts: {t: string, w: number}[]}[]}
 */
function expand(words, vocab, { typos = true } = {}) {
  const idx = stemIndex(vocab);
  return words.map((word) => {
    const alts = vocab.has(word) ? [{ t: word, w: 1 }] : [];
    for (const f of idx.get(stem(word)) || []) if (f !== word) alts.push({ t: f, w: 0.9 });
    for (const m of sameMeaning(word)) if (vocab.has(m)) alts.push({ t: m, w: 0.8 });
    if (!alts.length && typos) { const c = closest(word, vocab); if (c) alts.push({ t: c, w: 0.7 }); }
    if (alts.length > 6) alts.length = 6; // a common stem has many forms: the closest few are enough
    return { word, alts };
  });
}

// ---- learned from use ----
const MAX_PER_PAGE = 30, MAX_FROM_PROMPT = 8, WINDOW_MS = 30 * 60 * 1000;
const learnedFile = (P) => path.join(P.vault, ".search-words.json");
/** Session-local state: the last message's words per session, in the temp folder (gone after a reboot). */
const lastFile = (P) => P.reads.replace(/reads-/, "prompt-");

/** { page: { word: count } } */
function learned(P) {
  try { return JSON.parse(fs.readFileSync(learnedFile(P), "utf8")) || {}; } catch { return {}; }
}
/** The words of a message worth learning: no private text, nothing secret-looking, no numbers, three letters or more. */
function promptWords(prompt) {
  const text = L.redact(L.stripPrivate(String(prompt || ""))).replace(/\[[^\]\s]{2,30}\]/g, " "); // "[private]", "[API-KEY]" and the like are not words
  // Kept as written (lowercase, no accents), one per search form: "files" and "file" are one word, and a word offered for a
  // page's aliases reads as a word ("files", not "fil").
  const out = new Map();
  for (const raw of text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036F]/g, "").split(/[^a-z0-9]+/)) {
    const [t] = L.tokenize(raw);
    if (t && t.length >= 3 && !/^\d+$/.test(t) && !/redacted/.test(raw) && !out.has(t)) out.set(t, raw);
  }
  return [...out.values()].slice(0, MAX_FROM_PROMPT);
}
/** Remembers a message's words for its session, for the page Claude may open next. */
function notePrompt(P, session, prompt) {
  if (!session) return;
  const words = promptWords(prompt);
  let s = {};
  try { s = JSON.parse(fs.readFileSync(lastFile(P), "utf8")) || {}; } catch {}
  s[String(session).slice(0, 80)] = { words, at: Date.now() };
  const keep = Object.entries(s).filter(([k]) => k !== "__missed").sort((a, b) => b[1].at - a[1].at).slice(0, 20);
  try { L.writeAtomic(lastFile(P), JSON.stringify({ ...Object.fromEntries(keep), ...(s.__missed ? { __missed: s.__missed } : {}) })); } catch {}
}
/**
 * Claude opened a wiki page: the words of the session's last message (from the last 30 minutes) that are not already on
 * the page become search words for it. Returns the words added.
 */
/**
 * The words of searches that found nothing in the last ten minutes (hippo find, memory_find), not yet used to teach a
 * page: the page Claude opens next is likely the one those words were looking for.
 */
function missedSearches(P, used) {
  let raw = "";
  try { const fd = fs.openSync(P.access, "r"), size = fs.fstatSync(fd).size, n = Math.min(size, 65536), b = Buffer.alloc(n); fs.readSync(fd, b, 0, n, size - n); fs.closeSync(fd); raw = b.toString("utf8"); } catch { return []; }
  const out = [];
  for (const line of raw.split("\n").slice(-200)) {
    let a = null;
    try { a = JSON.parse(line); } catch { continue; }
    if (!a || a.tool !== "find" || a.hits !== 0 || !a.q || used.includes(a.ts) || Date.now() - Date.parse(a.ts) > 10 * 60 * 1000) continue;
    out.push({ ts: a.ts, words: promptWords(a.q) });
  }
  return out;
}
function learnFromRead(P, session, file) {
  let s = {};
  try { s = JSON.parse(fs.readFileSync(lastFile(P), "utf8")) || {}; } catch {}
  const sk = String(session || "").slice(0, 80);
  const used = Array.isArray(s.__missed) ? s.__missed : [];
  const missed = sk ? missedSearches(P, used) : [];
  let last = s[sk];
  if (last && (last.seen || []).includes(file)) last = undefined;
  if (last && (!last.words || !last.words.length || Date.now() - last.at > WINDOW_MS)) last = undefined;
  if (missed.length) {
    // A search that missed teaches the page opened after it, once: its words go first, then the message's.
    const words = [...new Set([...missed.flatMap((m) => m.words), ...(last ? last.words : [])])].slice(0, MAX_FROM_PROMPT);
    s.__missed = [...used, ...missed.map((m) => m.ts)].slice(-50);
    last = { ...(last || { at: Date.now() }), words };
    s[sk] = last;
  }
  if (!last) return [];
  const rel = path.relative(P.wiki, file);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel) || !file.endsWith(".md") || /^archive[\\/]/.test(rel)) return [];
  const name = path.basename(file, ".md");
  if (/^(index|log|golden-questions)$/.test(name)) return [];
  let text = "";
  try { text = fs.readFileSync(file, "utf8"); } catch { return []; }
  // Words already on the page find it anyway: only the ones it lacks are worth learning.
  const own = new Set(L.tokenize(`${name.replace(/-/g, " ")} ${text}`));
  const tok = (/** @type {string} */ w) => L.tokenize(w)[0] || w;
  const words = last.words.filter((w) => !own.has(tok(w)));
  if (!words.length) return [];
  const all = learned(P);
  const page = (all[name] ||= {});
  // The object keeps the order words were last seen in (a word seen again moves to the end), so when the page is full
  // the words seen once and longest ago make room, and a new word is always kept.
  // A word already kept in another form (an older version kept "fil" or "file" for "files") is the same word: its count
  // carries over to the form just seen.
  for (const w of words) { let n = 1; for (const k of Object.keys(page)) if (tok(k) === tok(w)) { n += page[k]; delete page[k]; } page[w] = n; }
  const order = Object.entries(page).map(([w, n], i) => ({ w, n, i }));
  const keep = order.slice().sort((a, b) => b.n - a.n || b.i - a.i).slice(0, MAX_PER_PAGE);
  const fresh = new Set(words);
  if (order.length > MAX_PER_PAGE) for (const w of fresh) if (!keep.some((k) => k.w === w)) { const out = keep.reverse().findIndex((k) => k.n === 1 && !fresh.has(k.w)); keep.reverse(); if (out > -1) keep.splice(keep.length - 1 - out, 1, order.find((o) => o.w === w)); }
  all[name] = Object.fromEntries(keep.sort((a, b) => a.i - b.i).map((k) => [k.w, k.n]));
  try {
    const first = !fs.existsSync(learnedFile(P));
    L.writeAtomic(learnedFile(P), JSON.stringify(all));
    const gi = path.join(P.vault, ".gitignore");
    if (first && fs.existsSync(gi) && !/^\.search-words\.json$/m.test(fs.readFileSync(gi, "utf8"))) { const g = fs.readFileSync(gi, "utf8"); fs.writeFileSync(gi, g + (g.endsWith("\n") || !g ? "" : "\n") + ".search-words.json\n"); }
  } catch {}
  // A message teaches at most two pages (the first ones opened for it), so a long reading session does not spread it.
  last.pages = (last.pages || 0) + 1;
  last.seen = [...(last.seen || []), file];
  if (last.pages >= 2) delete s[String(session).slice(0, 80)];
  try { L.writeAtomic(lastFile(P), JSON.stringify(s)); } catch {}
  return words;
}

/**
 * How each page's hints went in the last 60 days: { page: { hints, opens } }. An open counts only when the page was
 * read in the same session within 30 minutes of a hint naming it (each hint answered once), so a page read often for
 * other reasons does not look like a hint that helped. A page hinted 4 or more times and never opened needs a much
 * stronger match to be hinted again; one opened after hints needs a little less.
 */
function hintStats(P) {
  const out = {}, since = Date.now() - 60 * 864e5, open = {};
  for (const a of L.readJsonl(P.access)) {
    const t = Date.parse(a.ts);
    if (!a.page || !(t >= since)) continue;
    if (a.tool === "hint") {
      (out[a.page] ||= { hints: 0, opens: 0 }).hints++;
      (open[a.page] ||= []).push({ t, s: a.session || "" });
    } else if (a.tool === "read" && open[a.page]) {
      const i = open[a.page].findIndex((h) => t - h.t >= 0 && t - h.t <= WINDOW_MS && (!h.s || !a.session || h.s === a.session));
      if (i > -1) { out[a.page].opens++; open[a.page].splice(i, 1); }
    }
  }
  return out;
}
/** The score a page needs to be hinted, from how its hints went (see hintStats). */
function hintBar(stat, minScore) {
  if (!stat) return minScore;
  if (stat.hints >= 4 && !stat.opens) return minScore * 2;
  if (stat.opens >= 2) return Math.round(minScore * 8) / 10;
  return minScore;
}

/**
 * Search words learned from use that proved themselves (seen 3 or more times for a page) and that the page does not
 * hold yet: in its aliases they travel with the vault in git, so search finds the page the same way on another computer
 * and from other assistants. [{ page, words: [[word, n]] }]
 */
function proven(P, min = 3) {
  const out = [];
  for (const [page, ws] of Object.entries(learned(P))) {
    const f = L.wikiPages(P).find((x) => path.basename(x, ".md") === page);
    if (!f) continue;
    const have = new Set(L.tokenize(fs.readFileSync(f, "utf8")));
    // Forms of one word kept apart by an older version ("file" and "fil") count together, under the longest form.
    const merged = new Map();
    for (const [w, n] of Object.entries(ws)) { const t = L.tokenize(w)[0] || w, m = merged.get(t); merged.set(t, m ? [m[0].length >= w.length ? m[0] : w, m[1] + n] : [w, n]); }
    const keep = [...merged.entries()].filter(([t, [, n]]) => n >= min && !have.has(t)).map(([, wn]) => wn).sort((a, b) => b[1] - a[1]).slice(0, 5);
    if (keep.length) out.push({ page, words: keep });
  }
  return out.sort((a, b) => b.words[0][1] - a.words[0][1]);
}

function run(argv) {
  const P = L.paths(L.vaultDir(argv));
  if (L.flag(argv, "--proven")) {
    const rows = proven(P);
    if (!rows.length) return console.log("No learned search word has proved itself yet (3 or more times for a page it is not on).");
    console.log("Search words learned from your messages, seen 3 or more times for a page that does not hold them. Adding them to the page's aliases keeps them in git, so search finds the page the same way on another computer and from other assistants:");
    for (const r of rows) console.log(`- [[${r.page}]]: add ${r.words.map(([w]) => `"${w}"`).join(", ")} to its aliases (seen ${r.words.map(([, n]) => n).join(", ")} times)`);
    return;
  }
  const all = learned(P), pages = Object.keys(all);
  if (!pages.length) return console.log("No search words learned yet. They are learned when Claude opens a page soon after your message.");
  for (const p of pages.sort()) console.log(`- [[${p}]]: ${Object.entries(all[p]).sort((a, b) => b[1] - a[1]).map(([w, n]) => `${w} (${n})`).join(", ")}`);
}

module.exports = { missedSearches, proven, run, hintStats, hintBar, GROUPS, stem, sameMeaning, distance, closest, expand, learned, promptWords, notePrompt, learnFromRead };
