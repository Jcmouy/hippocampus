// What the user asked for, one line per session, so a task asked again and again can become a procedure and then a
// skill. Sleep writes the line from its own model call (no extra cost); a session too short for sleep gets its first
// message instead, model-free. Nothing here writes a page or a skill: the second time an ask comes back, sleep
// proposes a procedure page for review; the third time (asks plus opens of that page), the weekly check offers to make
// it a skill, which Claude writes only on the user's yes.
// The file is <vault>/.asks.jsonl, git-ignored: { session, day, project, ask, episode, how } per line.
"use strict";
const fs = require("fs");
const path = require("path");
const L = require("./lib");

const MAX = 500;
const file = (P) => path.join(P.vault, ".asks.jsonl");
const clean = (s, n = 140) => L.stripInvisible(L.redact(String(s || ""))).replace(/\s+/g, " ").trim().slice(0, n);

/** All recorded asks, oldest first. */
const all = (P) => L.readJsonl(file(P)).filter((x) => x && x.session && x.ask);

/** The ask of a session from its first message: the first one with at least 2 search words that is not a command. */
function fromTranscript(tr) {
  for (const t of tr.turns || []) {
    if (t.role !== "U") continue;
    const text = String(t.text || "").trim();
    if (!text || /^[/!]/.test(text)) continue;
    if (L.tokenize(text).length >= 2) return clean(text.split(/\r?\n/)[0], 140);
  }
  return "";
}

/** Records (or replaces) the ask of one session. Returns the line written, or null when there is nothing to keep. */
function record(P, { session, day, project = "", ask, episode = "", how = "sleep" }) {
  const a = clean(ask);
  if (!session || L.tokenize(a).length < 2 || L.suspicious(a)) return null;
  const line = { session: String(session), day: day || L.today(), project: clean(project, 60), ask: a, episode: episode ? path.basename(episode) : "", how };
  const keep = all(P).filter((x) => x.session !== line.session);
  keep.push(line);
  try { L.writeAtomic(file(P), keep.slice(-MAX).map((x) => JSON.stringify(x)).join("\n") + "\n"); } catch { return null; }
  return line;
}

/** True when a session already has its ask on file. */
const has = (P, session) => all(P).some((x) => x.session === String(session));

/** The words of a text, each with its other forms and same-meaning words, for comparing two asks across languages. */
function terms(text) {
  const W = require("./words");
  return L.tokenize(text).map((t) => new Set([t, W.stem(t), ...W.sameMeaning(t)]));
}
const same = (a, b) => [...a].some((x) => b.has(x) || [...b].some((y) => x.length >= 5 && y.length >= 5 && (x.startsWith(y) || y.startsWith(x))));
/** How alike two asks are: shared words over the shorter ask's words (0..1); 0 when either has fewer than 2 words. */
function similarity(a, b) {
  const A = terms(a), B = terms(b);
  if (A.length < 2 || B.length < 2) return 0;
  const [small, big] = A.length <= B.length ? [A, B] : [B, A];
  let n = 0;
  for (const s of small) if (big.some((t) => same(s, t))) n++;
  return n >= 2 ? n / small.length : 0;
}
const ALIKE = 0.6;

/** Asks from other sessions like this one, newest last (one per session), within `days`. */
function matches(P, ask, session = "", days = 90) {
  const since = Date.now() - days * 864e5;
  return all(P).filter((x) => x.session !== String(session) && L.dayTime(x.day) >= since && similarity(ask, x.ask) >= ALIKE);
}

/** Procedure pages: [{ name, file, fm, text }]. */
function procedures(P) {
  return L.wikiPages(P).map((f) => { const t = fs.readFileSync(f, "utf8"); return { name: path.basename(f, ".md"), file: f, fm: L.fmOf(t).fm, text: t }; })
    .filter((p) => p.fm.type === "procedure");
}
/** The procedure page this ask is about, or null. */
function procedureFor(P, ask) {
  let best = null, score = 0;
  for (const p of procedures(P)) {
    const s = similarity(ask, `${p.fm.title || p.name} ${p.fm.tldr || ""}`);
    if (s > score) { best = p; score = s; }
  }
  return score >= ALIKE ? best : null;
}

/** A skill already points at this procedure page: its `skill:` front matter, or a skill in ~/.claude/skills that names it. */
function skillOf(P, p) {
  if (p.fm.skill) return String(p.fm.skill);
  const dir = path.join(P.claudeHome, "skills");
  let names = [];
  try { names = fs.readdirSync(dir); } catch {}
  for (const n of names) {
    const f = path.join(dir, n, "SKILL.md");
    try { if (fs.readFileSync(f, "utf8").includes(`procedures/${p.name}.md`)) return f; } catch {}
  }
  return "";
}

/** How a procedure was used in the last `days`: opens of its page and sessions that asked for it. */
function use(P, p, days) {
  const since = Date.now() - days * 864e5;
  const opens = L.readAccessAll(P).filter((a) => a.tool === "read" && a.page === p.name && Date.parse(a.ts) >= since).length;
  const about = `${p.fm.title || p.name} ${p.fm.tldr || ""}`;
  const asked = all(P).filter((x) => L.dayTime(x.day) >= since && similarity(about, x.ask) >= ALIKE).length;
  return { opens, asked, total: opens + asked };
}

/**
 * The procedure pages worth offering as a skill (used procedures.skillAfter times or more in procedures.windowDays,
 * counting asks and opens, with no skill yet), and the skills unused for procedures.unusedDays (offered for removal).
 */
function skillOffers(P) {
  const cfg = L.config(P).procedures, make = [], unused = [];
  for (const p of procedures(P)) {
    const skill = skillOf(P, p);
    if (!skill) {
      const u = use(P, p, cfg.windowDays);
      if (u.total >= cfg.skillAfter) make.push({ name: p.name, ...u });
      continue;
    }
    const age = (Date.now() - L.dayTime(String(p.fm.created || p.fm.updated || L.today()))) / 864e5;
    if (age >= cfg.unusedDays && use(P, p, cfg.unusedDays).total === 0) unused.push({ name: p.name, skill });
  }
  return { make, unused };
}

/**
 * Whether a proposal to write an ask like this one down as a page is waiting for review ("pending") or was turned down
 * ("rejected"), else "". Asks are short ("redactar una demanda"), so they are matched the way asks are, not by the word
 * overlap used for longer texts, which sees nothing in two words. `skip` leaves out one session's own candidates.
 */
function proposal(P, ask, skip = "") {
  let out = "";
  for (const c of require("./candidates").all(P)) {
    if (!/^wiki-page/.test(c.kind) || (skip && c.id.startsWith(skip + "-")) || similarity(ask, c.title) < ALIKE) continue;
    const d = c.decision && c.decision.decision;
    // A copy turned down as a duplicate of another proposal says nothing about the request itself.
    if (d === "rejected" && !/^duplicate\b/i.test(String(c.decision.note || ""))) return "rejected";
    if (!d) out = "pending";
  }
  return out;
}

/** Repeated asks with no procedure page yet: [{ ask, sessions, days }] with at least `min` sessions, newest ask shown. */
function repeated(P, min = 3, days = 90) {
  const since = Date.now() - days * 864e5;
  const recent = all(P).filter((x) => L.dayTime(x.day) >= since);
  const used = new Set(), out = [];
  for (let i = recent.length - 1; i >= 0; i--) {
    const x = recent[i];
    if (used.has(x.session)) continue;
    const group = recent.filter((y) => !used.has(y.session) && similarity(x.ask, y.ask) >= ALIKE);
    if (group.length >= min && !procedureFor(P, x.ask) && proposal(P, x.ask) !== "rejected") out.push({ ask: x.ask, sessions: group.length, days: [...new Set(group.map((g) => g.day))].sort() });
    for (const g of group) used.add(g.session);
  }
  return out;
}

module.exports = { file, all, record, has, fromTranscript, similarity, matches, procedures, procedureFor, skillOf, use, skillOffers, repeated, proposal, ALIKE };
