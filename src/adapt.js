// Hippocampus adapts by itself to the work it sees, with nothing to set up (model-free):
//  - What kind of work a session was (code, writing, research, planning), from what it did, so the learning step looks
//    for what fits that work.
//  - The days off near a date (weekends, the public holidays of the country the computer's time zone is in, fixed
//    and moving ones like Carnival or Easter, and holidays.extra), so a deadline worked out from "in 10 working days" lands on a working day.
//  - Start-note lines that keep showing with nothing changing get quieter: shown every few days, then less often,
//    until what they speak of changes (fade).
// Local state lives in .adapt-state.json in the vault (git ignores it).
"use strict";
const fs = require("fs");
const path = require("path");
const L = require("./lib");

const CODE_EXT = /\.(js|mjs|cjs|ts|tsx|jsx|py|go|rs|java|kt|cs|rb|php|c|cc|cpp|h|hpp|swift|scala|sh|ps1|psm1|sql|css|scss|html|vue|svelte|ya?ml|toml|gradle|dart|lua|r|ipynb)$/i;
const DOC_EXT = /\.(md|markdown|txt|docx?|odt|rtf|tex|pages|pptx?|xlsx?|csv)$/i;
const DATE_WORDS = /\b(\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}(\/\d{2,4})?|deadline|due|by (monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|next week)|plazo|vence|vencimiento|fecha l[i\u00ed]mite|antes del? (lunes|martes|mi[e\u00e9]rcoles|jueves|viernes|s[a\u00e1]bado|domingo)|ma[n\u00f1]ana|la semana que viene|pr[o\u00f3]xima semana|calendario|agenda|reuni[o\u00f3]n|meeting|schedule)\b/i;

/**
 * The kinds of work a session was, from what it did (never from what it says it was):
 * code (code files edited, or several commands), writing (documents edited, or long answers with no code),
 * research (web pages read), planning (dates and deadlines in the user's messages).
 * @param {{edited?: string[], commands?: number, web?: number, turns: Array<{role: string, text: string}>, cwd?: string}} tr
 * @param {string} [vault] files inside the vault are the memory's own upkeep, not the work
 */
function workKinds(tr, vault = "") {
  const v = vault ? L.norm(vault) : "";
  const edited = (tr.edited || []).filter((f) => !v || !L.norm(f).startsWith(v));
  const code = edited.filter((f) => CODE_EXT.test(f)).length, docs = edited.filter((f) => DOC_EXT.test(f)).length;
  const kinds = [];
  if (code || (tr.commands || 0) >= 3) kinds.push("code");
  const longest = Math.max(0, ...tr.turns.filter((t) => t.role === "A").map((t) => t.text.length));
  if (docs || (!kinds.includes("code") && longest >= 1200)) kinds.push("writing");
  if ((tr.web || 0) >= 2) kinds.push("research");
  if (tr.turns.some((t) => t.role === "U" && DATE_WORDS.test(t.text))) kinds.push("planning");
  return kinds;
}
const FOCUS = {
  code: "errors and their fixes (known_errors), approaches that failed (dead_ends) and mistakes worth a lesson",
  writing: "how the user wants things written (wording, tone, format, what to always include): lessons of kind preference",
  research: "sources and findings worth a page of their own (wiki_proposals of type synthesis), saying where each fact came from",
  planning: "dated follow-ups and deadlines (open_loops ending with @due:YYYY-MM-DD) and decisions with their reason",
};
/** The prompt line that points the learning step at what fits this session's work ("" when nothing showed). */
function focusRule(kinds) {
  if (!kinds.length) return "";
  return `\nThis session's work, as its tool use shows: ${kinds.join(", ")}. Look first for what fits it: ${kinds.map((k) => `${k}: ${FOCUS[k]}`).join("; ")}. The other keys still apply when the transcript supports them.`;
}

// ---- days off ----
// Fixed-date national public holidays (MM-DD); the ones that move each year are in MOVING below. holidays.extra adds
// others (a regional holiday, a court recess), and holidays.country picks a country when the time zone does not say.
const FIXED = {
  UY: ["01-01", "01-06", "05-01", "06-19", "07-18", "08-25", "11-02", "12-25"],
  AR: ["01-01", "03-24", "04-02", "05-01", "05-25", "06-20", "07-09", "12-08", "12-25"],
  ES: ["01-01", "01-06", "05-01", "08-15", "10-12", "11-01", "12-06", "12-08", "12-25"],
  MX: ["01-01", "05-01", "09-16", "12-25"],
  CL: ["01-01", "05-01", "05-21", "09-18", "09-19", "12-08", "12-25"],
  BR: ["01-01", "04-21", "05-01", "09-07", "10-12", "11-02", "11-15", "11-20", "12-25"],
  US: ["01-01", "06-19", "07-04", "11-11", "12-25"],
  GB: ["01-01", "12-25", "12-26"],
};
/** @type {Array<[RegExp, string]>} */
const ZONES = [
  [/^America\/Montevideo$/, "UY"], [/^America\/(Argentina\/|Buenos_Aires$|Cordoba$|Mendoza$)/, "AR"], [/^(Europe\/Madrid|Atlantic\/Canary|Africa\/Ceuta)$/, "ES"],
  [/^America\/(Mexico_City|Monterrey|Merida|Cancun|Chihuahua|Hermosillo|Mazatlan|Tijuana|Matamoros|Bahia_Banderas)$/, "MX"], [/^America\/(Santiago|Punta_Arenas)$|^Pacific\/Easter$/, "CL"],
  [/^America\/(Sao_Paulo|Bahia|Fortaleza|Recife|Belem|Manaus|Cuiaba|Campo_Grande|Porto_Velho|Maceio|Araguaina|Rio_Branco|Boa_Vista|Santarem|Noronha)$/, "BR"],
  [/^America\/(New_York|Chicago|Denver|Los_Angeles|Phoenix|Anchorage|Detroit|Boise|Indiana\/.*|Kentucky\/.*)$|^Pacific\/Honolulu$/, "US"], [/^Europe\/London$/, "GB"],
];
/** The country of the computer's time zone, or holidays.country when it is set ("" when neither says). */
function country(P) {
  const set = String(L.config(P).holidays.country || "").toUpperCase();
  if (FIXED[set]) return set;
  let tz = "";
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch {}
  const hit = ZONES.find(([re]) => re.test(tz));
  return hit ? hit[1] : "";
}
/** Easter Sunday of a year (Gregorian calendar, the anonymous algorithm), as a UTC time. */
function easter(y) {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return Date.UTC(y, month - 1, day);
}
const day = (t) => new Date(t).toISOString().slice(0, 10);
/** Days from Easter (negative: before it). */
const fromEaster = (y, ...offsets) => offsets.map((o) => day(easter(y) + o * 864e5));
/**
 * Uruguay's movable holidays (Ley 16.805, art. 1): one on a Tuesday or Wednesday is kept the Monday before, one on a
 * Thursday or Friday the Monday after; on a Saturday, Sunday or Monday it stays.
 */
function toMonday(y, month, d) {
  const t = Date.UTC(y, month - 1, d), wd = new Date(t).getUTCDay();
  const shift = wd === 2 ? -1 : wd === 3 ? -2 : wd === 4 ? 4 : wd === 5 ? 3 : 0;
  return day(t + shift * 864e5);
}
/** The nth weekday (0 Sunday .. 6 Saturday) of a month; n -1 is the last one. */
function nth(y, month, weekday, n) {
  if (n > 0) { const first = new Date(Date.UTC(y, month - 1, 1)).getUTCDay(); return day(Date.UTC(y, month - 1, 1 + ((weekday - first + 7) % 7) + (n - 1) * 7)); }
  const lastDay = new Date(Date.UTC(y, month, 0)), back = (lastDay.getUTCDay() - weekday + 7) % 7;
  return day(lastDay.getTime() - back * 864e5);
}
// Holidays that move each year: from Easter (Carnival, Semana de Turismo / Holy Week, Good Friday, Corpus Christi) or
// on a set weekday of a month (US and UK Mondays, Thanksgiving, Mexico's Mondays).
/** @type {Record<string, (y: number) => string[]>} */
const MOVING = {
  UY: (y) => [...fromEaster(y, -48, -47, -6, -5, -4, -3, -2), toMonday(y, 4, 19), toMonday(y, 5, 18), toMonday(y, 10, 12)],
  AR: (y) => fromEaster(y, -48, -47, -3, -2),
  ES: (y) => fromEaster(y, -2),
  MX: (y) => [nth(y, 2, 1, 1), nth(y, 3, 1, 3), nth(y, 11, 1, 3), ...fromEaster(y, -3, -2)],
  CL: (y) => fromEaster(y, -2, -1),
  BR: (y) => fromEaster(y, -48, -47, -2, 60),
  US: (y) => [nth(y, 1, 1, 3), nth(y, 2, 1, 3), nth(y, 5, 1, -1), nth(y, 9, 1, 1), nth(y, 10, 1, 2), nth(y, 11, 4, 4)],
  GB: (y) => [...fromEaster(y, -2, 1), nth(y, 5, 1, 1), nth(y, 5, 1, -1), nth(y, 8, 1, -1)],
};
// ---- days off learned from the sessions ----
// days-off.md in the vault: one line per day, "- YYYY-MM-DD what it is", or "- MM-DD what it is" for one that comes
// back every year. Sleep proposes a [day-off] when a session says a day is off (a local holiday, a court recess, the
// office closed); accepting it adds the line. The user can add or remove lines freely.
const daysOffFile = (P) => path.join(P.vault, "days-off.md");
const OFF_LINE = /^- (\d{4}-\d{2}-\d{2}|\d{2}-\d{2})(?:\s+(.*))?$/;
/** The learned days off: [{ day: "YYYY-MM-DD" or "MM-DD", why }]. */
function learned(P) {
  try {
    return L.stripBom(fs.readFileSync(daysOffFile(P), "utf8")).split(/\r?\n/).map((l) => l.trim().match(OFF_LINE)).filter(Boolean)
      .map((m) => ({ day: m[1], why: (m[2] || "").trim() })).filter((x) => x.day.length === 5 ? L.validDay(`2024-${x.day}`) : L.validDay(x.day));
  } catch { return []; }
}
/** Adds a day off to days-off.md (yearly: as MM-DD). Returns false when it is already there. */
function addDayOff(P, day, why, yearly = false) {
  const key = yearly ? day.slice(5) : day;
  if (learned(P).some((x) => x.day === key || (x.day.length === 5 && x.day === day.slice(5)))) return false;
  const f = daysOffFile(P), line = `- ${key} ${String(why || "").replace(/\s+/g, " ").trim().slice(0, 100)}`.trimEnd();
  const head = "# Days off\nDays that count as days off when a deadline is counted in working days, besides weekends and the public holidays of your country. One per line: `- YYYY-MM-DD what it is`, or `- MM-DD what it is` for one that comes back every year. Hippocampus adds the ones you accept from a session; add or remove lines freely.\n\n";
  const text = fs.existsSync(f) ? fs.readFileSync(f, "utf8") : head;
  fs.writeFileSync(f, text.replace(/\n?$/, "\n") + line + "\n");
  return true;
}
/** Whether a day already counts as off: a weekend, a holiday of the country, holidays.extra or days-off.md. */
function isOff(P, day) {
  const t = Date.parse(`${day}T00:00:00Z`);
  if (!Number.isFinite(t)) return false;
  const wd = new Date(t).getUTCDay();
  return wd === 0 || wd === 6 || holidays(P, day, 1).includes(day);
}
/** The last working day before a day (a weekend, a holiday or a learned day off skipped), or "" when none in 14 days. */
function workingDayBefore(P, day) {
  let t = Date.parse(`${day}T00:00:00Z`);
  if (!Number.isFinite(t)) return "";
  for (let i = 0; i < 14; i++) { t -= 864e5; const d = new Date(t).toISOString().slice(0, 10); if (!isOff(P, d)) return d; }
  return "";
}
/**
 * A note for a deadline that lands on a day off (a weekend, a holiday, a learned day off): "" otherwise, or when the
 * day has passed. Shown beside the to-do, so the work is planned for the working day before.
 */
function dayOffNote(P, day) {
  if (!L.validDay(day) || (L.daysUntil(day) ?? -1) < 0 || !isOff(P, day)) return "";
  const t = new Date(`${day}T00:00:00Z`), wd = t.getUTCDay(), before = workingDayBefore(P, day);
  const what = wd === 0 || wd === 6 ? ["Sunday", "", "", "", "", "", "Saturday"][wd] : "a day off";
  return ` [due on ${what}${before ? `; the last working day before is ${before}` : ""}]`;
}
/** Holidays (YYYY-MM-DD) from a day for n days: the fixed and moving ones of the country, holidays.extra and days-off.md. */
function holidays(P, from, n = 45) {
  const c = country(P), fixed = new Set(FIXED[c] || []);
  const mine = learned(P);
  for (const x of mine) if (x.day.length === 5) fixed.add(x.day);
  const y0 = Number(String(from).slice(0, 4));
  const moving = new Set(MOVING[c] && Number.isFinite(y0) ? [y0, y0 + 1].flatMap((y) => MOVING[c](y)) : []);
  const extra = new Set([...(Array.isArray(L.config(P).holidays.extra) ? L.config(P).holidays.extra : []).map(String), ...mine.filter((x) => x.day.length === 10).map((x) => x.day)].filter((d) => L.validDay(d)));
  const out = [], t0 = Date.parse(`${from}T00:00:00Z`);
  if (!Number.isFinite(t0)) return out;
  for (let i = 0; i < n; i++) { const d = new Date(t0 + i * 864e5).toISOString().slice(0, 10); if (fixed.has(d.slice(5)) || moving.has(d) || extra.has(d)) out.push(d); }
  return out;
}
/** The prompt line on days off near the session date ("" when the country is not known and no holiday is set). */
function daysOffRule(P, day) {
  const h = holidays(P, day), c = country(P);
  if (!h.length && !c) return "";
  return `\nDays off near the session date: weekends${h.length ? `, and the public holidays ${h.join(", ")}` : ""}${c ? ` (${c})` : ""}. When the session counts working days or business days to a deadline, skip them.`;
}

// ---- state ----
const stateFile = (P) => path.join(P.vault, ".adapt-state.json");
/** @returns {{fade: Record<string, {sig: string, days: string[], quiet?: string, level?: number}>, said: Record<string, string>, backup?: {last?: string, error?: string, errorDay?: string, copied?: number, linked?: number, unreadable?: number, bytes?: number, big?: string[], bigCount?: number}}} */
function readState(P) {
  try { const s = JSON.parse(fs.readFileSync(stateFile(P), "utf8")); if (s && typeof s === "object") return { fade: s.fade || {}, said: s.said || {}, ...(s.backup ? { backup: s.backup } : {}) }; } catch {}
  return { fade: {}, said: {} };
}
function writeState(P, s) {
  try {
    const first = !fs.existsSync(stateFile(P));
    L.writeAtomic(stateFile(P), JSON.stringify(s));
    if (first) ignore(P, ".adapt-state.json");
  } catch {}
}
/** Adds a line to the vault's .gitignore once (a vault made before the file existed). */
function ignore(P, name) {
  const gi = path.join(P.vault, ".gitignore");
  try {
    if (!fs.existsSync(gi)) return;
    const g = fs.readFileSync(gi, "utf8");
    if (!new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "m").test(g)) fs.writeFileSync(gi, g + (g.endsWith("\n") || !g ? "" : "\n") + name + "\n");
  } catch {}
}

/**
 * Whether a start-note line of this kind shows today. sig is what the line speaks of (a count, a page, a report): while
 * it stays the same, the line shows on fade.days different days, then rests for fade.days days, then twice as long each
 * time (up to 30 days). When sig changes, the line is back to every session. With log (the real session start) the
 * showing is recorded; without it nothing is written.
 */
function show(P, kind, sig, log, state) {
  const cfg = L.config(P).fade;
  if (cfg.enabled === false) return true;
  const s = state || readState(P), today = L.today(), days = Math.max(1, Math.floor(+cfg.days) || 3);
  let f = s.fade[kind];
  if (!f || f.sig !== String(sig)) f = { sig: String(sig), days: [] };
  if (f.quiet && today < f.quiet) { s.fade[kind] = f; return false; }
  if (f.quiet && today >= f.quiet) { f.days = []; delete f.quiet; }
  if (!f.days.includes(today)) {
    if (f.days.length >= days) {
      const rest = Math.min(30, days * 2 ** (f.level || 0));
      f.quiet = new Date(Date.parse(`${today}T00:00:00Z`) + rest * 864e5).toISOString().slice(0, 10);
      f.level = (f.level || 0) + 1;
      s.fade[kind] = f;
      if (log && !state) writeState(P, s);
      return false;
    }
    if (log) f.days.push(today);
  }
  s.fade[kind] = f;
  if (log && !state) writeState(P, s);
  return true;
}
/** True the first time a one-time line (key) is shown; with log, it is marked as said. */
function once(P, key, log, state) {
  const s = state || readState(P);
  if (s.said[key]) return false;
  if (log) { s.said[key] = L.today(); if (!state) writeState(P, s); }
  return true;
}

module.exports = { workKinds, focusRule, FOCUS, country, holidays, easter, MOVING, toMonday, workingDayBefore, dayOffNote, learned, addDayOff, isOff, daysOffFile, daysOffRule, FIXED, readState, writeState, ignore, show, once, stateFile };
