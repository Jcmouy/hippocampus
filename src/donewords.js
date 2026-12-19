// Done in the user's own words: a message that says something is finished ("ya mande la factura", "deployed the fix",
// "listo el backup") and shares the words of an open loop's action gets one line in the prompt hint, so Claude can ask
// once whether to close it, as after a commit (src/commitcheck.js). No model call, and nothing is closed here.
// A question, or a message that says something is not done yet, never counts. Off with "loops": { "doneWords": false }.
"use strict";
const L = require("./lib");

// English: a finished act. Spanish: "listo", "hecho", "terminado"..., "ya" + a verb in the past ("ya mande", "ya lo subi"),
// "ya esta" or "quedo", or a common verb in the past said of oneself, with or without "ya" ("mande", "pague", "termine").
const DONE_EN = /\b(done|finished|completed|sent|shipped|deployed|merged|paid|fixed|submitted|released|published|renewed|cancelled|canceled|booked|uploaded|delivered|resolved)\b/i;
const DONE_ES = /(?:^|[^\p{L}])(?:list[oa]s?|hech[oa]s?|terminad[oa]s?|completad[oa]s?|resuelt[oa]s?|enviad[oa]s?|pagad[oa]s?|ya\s+est\u00E1|qued\u00F3|(?:l[oa]s?\s+|le\s+|les\s+|se\s+)?(?:mand\u00E9|envi\u00E9|pagu\u00E9|sub\u00ED|termin\u00E9|arregl\u00E9|renov\u00E9|cerr\u00E9|publiqu\u00E9|desplegu\u00E9|hice|cancel\u00E9|reserv\u00E9|llam\u00E9|complet\u00E9|resolv\u00ED|actualic\u00E9|instal\u00E9|migr\u00E9|configur\u00E9|borr\u00E9|entregu\u00E9|firm\u00E9|compr\u00E9|solucion\u00E9|correg\u00ED)|ya\s+(?:(?:l[oa]s?|le|les|se|me|te|nos)\s+)?\p{L}+(?:\u00E9|\u00F3|\u00ED|aste|iste|amos|imos))(?=$|[^\p{L}])/iu;
const NOT_DONE = /\?|\b(not|never|didn't|did not|haven't|hasn't|isn't|wasn't|won't|can't|cannot|yet to|still need|todav[i\u00ED]a no|a[u\u00FA]n no|no (?:lo |la |los |las )?(?:pude|hice|mand[e\u00E9]|termin[e\u00E9]|envi[e\u00E9])|falta|pendiente|cuando|(?:voy|vas|vamos|van|tengo que|hay que) a?\s|si (?:ya|termin))/i;

// Where one part of a message ends and the next begins: punctuation, or a word that moves on to what comes next
// ("the login is done, now write the tests": only the first part says something is done).
const CLAUSE = /[.,;:!\n]+|\s(?:now|next|then|but|after that|afterwards|also|and then|ahora|luego|despu\u00E9s|despues|pero|tambi\u00E9n|tambien|y despu\u00E9s|y despues)\s/i;
const NEXT = /^(?:now|next|then|ahora|luego|despu|voy|vamos|tengo que|hay que|falta)/i; // the next part moves on to what comes next
const LONE = /^(?:(?:all |ya )?(?:done|finished|listo|lista|hecho|hecha|terminado|terminada|ready)|ya\s+est\u00E1|ok,? (?:done|listo))$/i;
/** The parts of the message that say something is finished; [] for a question. */
function doneParts(text) {
  const t = String(text || "").slice(0, 2000);
  if (/\?/.test(t)) return [];
  // Parts, each with whether a word that moves on ("now", "ahora"...) comes before it.
  const bits = t.split(new RegExp(`(${CLAUSE.source})`, "i")), parts = [];
  let moved = false;
  for (let i = 0; i < bits.length; i++) {
    if (i % 2) { if (/[a-z]/i.test(bits[i])) moved = true; continue; }
    const c = bits[i].trim();
    if (c) { parts.push({ c, moved }); moved = false; }
  }
  // "Listo, mande la factura": a part that is only the done word says it of the part that follows, unless that part
  // moves on to what comes next ("Listo, ahora mando la factura").
  for (let i = 0; i < parts.length - 1; i++) if (LONE.test(parts[i].c) && !parts[i + 1].moved && !NEXT.test(parts[i + 1].c)) { parts[i + 1].c = `${parts[i].c} ${parts[i + 1].c}`; parts[i].c = ""; }
  return parts.map((p) => p.c).filter((c) => c && !NOT_DONE.test(c) && (DONE_EN.test(c) || DONE_ES.test(c)));
}
/** Whether the message says something is finished. */
function saysDone(text) {
  return doneParts(text).length > 0;
}

/**
 * Open loops the message may say are done: the word test of a commit (loops.minTerms words of the loop's action), but
 * covering loops.minCoverage of the loop's action itself, with the message's words also counted through their English or Spanish
 * equivalent ("factura" for "invoice"), so a message in one language finds a loop written in the other.
 */
function match(P, text, cfg = L.config(P).loops, cwd = "") {
  const parts = cfg.doneWords === false ? [] : doneParts(text);
  if (!parts.length) return [];
  text = parts.join(" ");
  const C = require("./commitcheck"), W = require("./words");
  const vocab = new Set(L.openLoops(P).flatMap((l) => L.tokenize(C.head(l))));
  const alts = W.expand(L.tokenize(text), vocab, { typos: false }).flatMap((x) => x.alts.map((a) => a.t));
  // A message is short, so it must cover most of the loop's action itself, not only most of its own words
  // ("the login flow is done" does not finish "write tests for the login flow").
  return C.match(P, `${text} ${alts.join(" ")}`, cfg, cwd).filter((r) => r.shared / Math.max(1, new Set(L.tokenize(C.head(r.l))).size) >= cfg.minCoverage);
}

module.exports = { saysDone, doneParts, match };
