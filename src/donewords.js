// Done in the user's own words: a message that says something is finished ("ya mande la factura", "deployed the fix",
// "listo el backup") and shares the words of an open loop's action gets one line in the prompt hint, so Claude can ask
// once whether to close it, as after a commit (src/commitcheck.js). No model call, and nothing is closed here.
// A question, or a message that says something is not done yet, never counts. Off with "loops": { "doneWords": false }.
"use strict";
const L = require("./lib");

// English: a finished act. Spanish: "listo", "hecho", "terminado"..., or "ya" + a verb in the past ("ya mande", "ya lo subi").
const DONE_EN = /\b(done|finished|completed|sent|shipped|deployed|merged|paid|fixed|submitted|released|published|renewed|cancelled|canceled|booked|uploaded|delivered|resolved)\b/i;
const DONE_ES = /(?:^|[^\p{L}])(?:list[oa]s?|hech[oa]s?|terminad[oa]s?|completad[oa]s?|resuelt[oa]s?|enviad[oa]s?|pagad[oa]s?|ya\s+(?:(?:l[oa]s?|le|les|se|me|te|nos)\s+)?\p{L}+(?:\u00E9|\u00F3|\u00ED|aste|iste|amos|imos))(?=$|[^\p{L}])/iu;
const NOT_DONE = /\?|\b(not|never|didn't|did not|haven't|hasn't|isn't|wasn't|won't|can't|cannot|yet to|still need|todav[i\u00ED]a no|a[u\u00FA]n no|no (?:lo |la |los |las )?(?:pude|hice|mand[e\u00E9]|termin[e\u00E9]|envi[e\u00E9])|falta|pendiente|cuando|(?:voy|vas|vamos|van|tengo que|hay que) a?\s|si (?:ya|termin))/i;

/** Whether the message says something is finished. */
function saysDone(text) {
  const t = String(text || "").slice(0, 2000);
  return !NOT_DONE.test(t) && (DONE_EN.test(t) || DONE_ES.test(t));
}

/**
 * Open loops the message may say are done: the same word test as a commit (loops.minTerms words of the loop's action,
 * loops.minCoverage of the shorter side), with the message's words also counted through their English or Spanish
 * equivalent ("factura" for "invoice"), so a message in one language finds a loop written in the other.
 */
function match(P, text, cfg = L.config(P).loops, cwd = "") {
  if (cfg.doneWords === false || !saysDone(text)) return [];
  const C = require("./commitcheck"), W = require("./words");
  const vocab = new Set(L.openLoops(P).flatMap((l) => L.tokenize(C.head(l))));
  const alts = W.expand(L.tokenize(text), vocab, { typos: false }).flatMap((x) => x.alts.map((a) => a.t));
  return C.match(P, `${text} ${alts.join(" ")}`, cfg, cwd);
}

module.exports = { saysDone, match };
