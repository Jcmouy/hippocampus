// Earned-trust auto-accept: an opt-in way for learned lessons, known errors and dead ends to become knowledge without a review.
// It is off unless the user turns it on ("review": { "autoAccept": true }), and even then it waits until the user has
// reviewed review.autoMinReviews candidates themselves and accepted at least review.autoMinRate of them.
//
// What it may accept: only a [lesson/...] written by sleep (kept as a draft lesson page, low confidence), a
// [known-error] line and a [dead-end] line. Never a correction, an open loop, a page proposal, an imported lesson pack, a possible duplicate,
// anything that rests on outside content (origin: outside), or anything with instruction-like or invisible text: those always wait for the user. Each run accepts a few at most
// (review.autoMaxPerRun), every one is logged with auto: true and named in the next session-start cue, and
// "hippo candidates undo <id>" takes it back (the page is archived, never deleted; a line is removed). Undoing counts as a rejection,
// so the acceptance rate, and with it this permission, drops if the auto-accepted items are not good.
// Trust is also earned per kind: a [lesson/mistake] is auto-accepted only when the user has reviewed review.autoMinKindReviews
// of that kind and accepted review.autoMinRate of them, so a kind the user often turns down always waits for the user.
// automation.writes: false stops it, like every other automatic write.
"use strict";
const fs = require("fs");
const path = require("path");
const L = require("./lib");

/** The user's own decisions (auto-accepted ones left out), so the rate measures the user's judgement, not this module's. */
const NOT_SLEEP = new Set(["lesson/imported", "lesson/auto-memory", "known-error/command"]);
function userRecord(P) {
  const d = L.readJsonl(P.decisions).filter((x) => !x.auto && !NOT_SLEEP.has(x.kind)); // trust is earned on what sleep proposed
  const accepted = d.filter((x) => x.decision === "accepted").length, rejected = d.filter((x) => x.decision === "rejected").length;
  const n = accepted + rejected;
  return { reviews: n, rate: n ? accepted / n : 0 };
}

/** The user's own decisions per kind: { kind: { accepted, rejected, reviews, rate } }. */
function kindRecord(P) {
  const out = {};
  for (const x of L.readJsonl(P.decisions)) {
    if (x.auto || NOT_SLEEP.has(x.kind) || !x.kind || (x.decision !== "accepted" && x.decision !== "rejected")) continue;
    const r = (out[x.kind] ||= { accepted: 0, rejected: 0, reviews: 0, rate: 0 });
    r[x.decision]++; r.reviews++; r.rate = r.accepted / r.reviews;
  }
  return out;
}
/** The kinds the user trusts enough for auto-accept, by their own reviews of that kind: [{ kind, reviews, rate }]. */
function trustedKinds(P, cfg = L.config(P).review) {
  const lim = limits(cfg);
  return Object.entries(kindRecord(P)).filter(([k, r]) => (/^lesson\//.test(k) || k === "known-error" || k === "dead-end") && r.reviews >= lim.minKindReviews && r.rate >= lim.minRate)
    .map(([kind, r]) => ({ kind, reviews: r.reviews, rate: r.rate }));
}

/** The thresholds, with a bad value (text, a negative number, a rate under 50%) replaced by its default rather than trusted. */
function limits(cfg) {
  const num = (v, lo, hi, d) => (typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi ? v : d);
  return { minReviews: Math.floor(num(cfg.autoMinReviews, 1, 1e6, 20)), minRate: num(cfg.autoMinRate, 0.5, 1, 0.8), maxPerRun: Math.floor(num(cfg.autoMaxPerRun, 1, 10, 3)), minKindReviews: Math.floor(num(cfg.autoMinKindReviews, 3, 1e6, 10)) };
}

/** Whether auto-accept may run now, and why not when it may not. */
function gate(P, cfg = L.config(P).review) {
  const lim = limits(cfg);
  if (!L.autoWrites(P)) return { ok: false, why: 'off: automatic writes are switched off ("automation": { "writes": false })' };
  if (cfg.autoAccept !== true) return { ok: false, why: 'off (turn it on with "review": { "autoAccept": true } in .hippocampus.json)' };
  const r = userRecord(P);
  if (r.reviews < lim.minReviews) return { ok: false, why: `waiting for trust: you have reviewed ${r.reviews} of the ${lim.minReviews} candidates it needs`, ...r };
  if (r.rate < lim.minRate) return { ok: false, why: `waiting for trust: you accepted ${Math.round(r.rate * 100)}% of what you reviewed, below ${Math.round(lim.minRate * 100)}%`, ...r };
  const kinds = trustedKinds(P, cfg);
  if (!kinds.length) return { ok: false, why: `waiting for trust by kind: no kind has ${lim.minKindReviews} reviews of yours with ${Math.round(lim.minRate * 100)}% accepted yet`, ...r };
  return { ok: true, why: `on for ${kinds.map((k) => `${k.kind} (${Math.round(k.rate * 100)}% of ${k.reviews})`).join(", ")}: you accepted ${Math.round(r.rate * 100)}% of ${r.reviews} reviews`, ...r, kinds: kinds.map((k) => k.kind) };
}

/** Why a pending candidate is not eligible, or "" when it is. */
function ineligible(x) {
  const lesson = /^lesson\//.test(x.kind) && x.kind !== "lesson/imported" && x.kind !== "lesson/auto-memory"; // written by someone else: always the user's call
  if (!lesson && x.kind !== "known-error" && x.kind !== "dead-end") return "kind";
  if (/-pack-/.test(x.file)) return "imported";
  if (x.flagged) return "suspicious";
  if (/possible duplicate of/.test(x.body)) return "duplicate";
  if (/^origin: outside\b/m.test(x.body)) return "outside"; // it rests on a web page or another tool the user may not have read
  if (L.suspicious(`${x.title}\n${x.body}`) || L.SECRET_PATTERNS.some(([re]) => re.test(`${x.title}\n${x.body}`))) return "suspicious";
  if (x.kind === "known-error" && !(/^error: .+$/m.test(x.body) && /^fix: .+$/m.test(x.body))) return "malformed";
  if (x.kind === "dead-end" && !(/^tried: .+$/m.test(x.body) && /^why: .+$/m.test(x.body))) return "malformed";
  return "";
}

/** "lesson-" and the title in kebab-case, cut at a whole word so the name stays readable (48 characters at most). */
function lessonName(title) {
  const words = String(title).normalize("NFD").replace(/[\u0300-\u036F]/g, "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (words[0] === "lesson") words.shift();
  let name = "lesson";
  for (const w of words) { if (`${name}-${w}`.length > 48) break; name += `-${w}`; }
  return name === "lesson" ? `lesson-${(words[0] || "untitled").slice(0, 41)}` : name;
}

/**
 * Write one lesson as a draft page and list it in the index: auto-accepted (how "auto"), or accepted by the user in
 * another app's review (how "review", `hippo candidates accept <id> --as-draft`). Returns the page name, or "" if the
 * name is taken.
 * @param {"auto" | "review"} [how]
 */
function writeLesson(P, x, how = "auto") {
  const auto = how === "auto";
  const name = lessonName(x.title);
  const dir = path.join(P.wiki, "lessons");
  const file = path.join(dir, `${name}.md`);
  // Page names are unique across the whole wiki, archive included.
  if (L.wikiPages(P, { archive: true }).some((f) => path.basename(f, ".md") === name)) return "";
  // Plain text only: links would point at pages that may not exist, and leading YAML characters would change the value.
  const plain = (v) => String(v).replace(/\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g, "$1");
  const yaml = (v) => plain(v).replace(/[\r\n]+/g, " ").replace(/:/g, " -").replace(/^[\s\[\]{}"'#>|*&!%@`,-]+/, "").trim();
  const lines = plain(x.body).split("\n");
  const text = lines.filter((l) => !/^(evidence|origin): /.test(l)).join(" ").replace(/\s+/g, " ").trim();
  const evidence = (lines.find((l) => /^evidence: /.test(l)) || "").replace(/^evidence: /, "");
  const origin = ((lines.find((l) => /^origin: /.test(l)) || "").match(/^origin: (\w+)/) || [])[1] || "";
  const tldr = yaml(text).slice(0, 200) || (auto ? "Auto-accepted lesson" : "Accepted lesson");
  const title = yaml(x.title).slice(0, 80) || (auto ? "Auto-accepted lesson" : "Accepted lesson");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, `---
title: ${title}
type: lesson
status: draft
confidence: low
created: ${L.today()}
updated: ${L.today()}
tags: [lesson, ${auto ? "auto-accepted" : "accepted"}]
tldr: ${tldr}
origin: ${auto ? "auto-accepted candidate" : "candidate"} ${x.id}${auto ? "" : ", accepted in a review"}
---

${text}

Evidence (from the session, not verified): ${evidence || "(none)"}${origin ? ` (origin: ${origin})` : ""}

${auto ? `Auto-accepted on ${L.today()} because you had turned on auto-accept and trusted most of what sleep proposed. It is a draft: confirm it, edit it, or take it back with \`hippo candidates undo ${x.id}\`.` : `Accepted in a review on ${L.today()}. It is a draft: confirm it or edit it in a review.`}
`);
  const idx = path.join(P.wiki, "index.md");
  let t = fs.existsSync(idx) ? fs.readFileSync(idx, "utf8") : "# Index\n";
  const line = `- [[${name}]] - ${tldr} (draft, ${auto ? "auto-accepted" : "accepted"})`;
  t = /^## Lessons\s*$/m.test(t) ? t.replace(/^## Lessons\s*$/m, (h) => `${h}\n${line}`) : `${t.trimEnd()}\n\n## Lessons\n${line}\n`;
  fs.writeFileSync(idx, t);
  fs.appendFileSync(path.join(P.wiki, "log.md"), auto ? `\n## [${L.today()}] capture | Auto-accepted lesson: ${title}\nFrom candidate ${x.id} (review.autoAccept). Undo: hippo candidates undo ${x.id}\n` : `\n## [${L.today()}] capture | Lesson accepted in a review: ${title}\nFrom candidate ${x.id}.\n`);
  return name;
}

/** Accept what the gate allows. Returns [{ id, kind, page?, error? }]. dryRun lists without writing. */
function run(P, { dryRun = false } = {}) {
  const cfg = L.config(P).review;
  const g = gate(P, cfg);
  if (!g.ok) return [];
  const C = require("./candidates"), trusted = new Set((/** @type {any} */ (g)).kinds || []);
  const out = [];
  for (const x of C.all(P).filter((y) => !y.decision && !ineligible(y) && trusted.has(y.kind))) {
    if (out.length >= limits(cfg).maxPerRun) break;
    if (dryRun) { out.push({ id: x.id, kind: x.kind, title: x.title }); continue; }
    let page = "", error = "", deadEnd = "";
    if (x.kind === "dead-end") {
      const A = require("./apply");
      try { if (!require("./deadends").add(P, A.field(x.body, "tried"), A.field(x.body, "why"), A.field(x.body, "project"), x.date)) continue; } catch { continue; }
      deadEnd = A.field(x.body, "tried");
    } else if (x.kind === "known-error") {
      const e = x.body.match(/^error: (.+)$/m)[1], f = x.body.match(/^fix: (.+)$/m)[1];
      try { if (!require("./errors").add(P, e, f)) continue; } catch { continue; } // already listed or unusable: the user decides
      error = e;
    } else {
      page = writeLesson(P, x);
      if (!page) continue; // a page with that name exists: leave the candidate for the user
    }
    L.appendJsonl(P.decisions, { id: x.id, decision: "accepted", auto: true, ts: new Date().toISOString(), page: page || undefined, error: error || undefined, deadEnd: deadEnd || undefined, kind: x.kind });
    out.push({ id: x.id, kind: x.kind, title: x.title, page, error, deadEnd });
  }
  return out;
}

/** Take back one auto-accepted item: archive its page or remove its known-errors or dead-ends line, and record a rejection. */
function undo(P, id) {
  const last = new Map(L.readJsonl(P.decisions).map((d) => [d.id, d])).get(id);
  if (!last) return { ok: false, why: `no decision recorded for ${id}` };
  if (!last.auto || last.decision !== "accepted") return { ok: false, why: `${id} was not auto-accepted (it was ${last.decision} by you); nothing to undo` };
  let did = "";
  if (last.page) {
    const f = path.join(P.wiki, "lessons", `${last.page}.md`);
    if (fs.existsSync(f)) {
      try { require("./decay").archivePage(P, f, last.page, `Auto-accepted lesson taken back with hippo candidates undo ${id}.`); } catch (e) { return { ok: false, why: e.message }; }
      did = `archived ${last.page}`;
    }
    else did = `${last.page} was already moved or removed`;
  } else if (last.kind === "dead-end" || last.deadEnd) {
    did = last.deadEnd && require("./deadends").removeTried(P, last.deadEnd) ? "removed its line from dead-ends.md" : "its line was no longer in dead-ends.md";
  } else {
    // The error is kept in the decision log, so undo works even if the inbox file was cleaned up since.
    const x = last.error ? null : require("./candidates").all(P).find((y) => y.id === id);
    const e = last.error || (x && (x.body.match(/^error: (.+)$/m) || [])[1]);
    if (e && fs.existsSync(P.knownErrors)) {
      const E = require("./errors");
      const sig = E.signature(E.clean(e, 240)).join(" "); // the line holds the cleaned text (secrets, emails, private text removed)
      const t = fs.readFileSync(P.knownErrors, "utf8");
      const kept = t.split(/\r?\n/).filter((l) => { const m = l.match(/^- error: (.+?) \| fix: /); return !(m && E.signature(m[1]).join(" ") === sig); });
      if (kept.length < t.split(/\r?\n/).length) {
        fs.writeFileSync(P.knownErrors, kept.join(L.eolOf(t)));
        did = "removed its line from known-errors.md";
      } else did = "its line was no longer in known-errors.md";
    }
  }
  L.appendJsonl(P.decisions, { id, decision: "rejected", ts: new Date().toISOString(), note: "auto-accept undone by the user", kind: last.kind });
  return { ok: true, why: did || "recorded as rejected" };
}

/** Auto-accepted items from the last `days` days that the user has not taken back, newest last. */
function recent(P, days) {
  const all = L.readJsonl(P.decisions);
  const last = new Map(all.map((d) => [d.id, d]));
  return all.filter((d) => d.auto && last.get(d.id) === d && Date.now() - Date.parse(d.ts) < days * 864e5);
}

module.exports = { gate, limits, ineligible, run, undo, recent, userRecord, kindRecord, trustedKinds, lessonName, writeLesson };
