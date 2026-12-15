// Earned-trust auto-accept: an opt-in way for learned lessons and known errors to become knowledge without a review.
// It is off unless the user turns it on ("review": { "autoAccept": true }), and even then it waits until the user has
// reviewed review.autoMinReviews candidates themselves and accepted at least review.autoMinRate of them.
//
// What it may accept: only a [lesson/...] written by sleep (kept as a draft lesson page, low confidence) and a
// [known-error] line. Never a correction, an open loop, a page proposal, an imported lesson pack, a possible duplicate,
// or anything with instruction-like or invisible text: those always wait for the user. Each run accepts a few at most
// (review.autoMaxPerRun), every one is logged with auto: true and named in the next session-start cue, and
// "hippo candidates undo <id>" takes it back (the page is archived, never deleted). Undoing counts as a rejection,
// so the acceptance rate, and with it this permission, drops if the auto-accepted items are not good.
"use strict";
const fs = require("fs");
const path = require("path");
const L = require("./lib");

/** The user's own decisions (auto-accepted ones left out), so the rate measures the user's judgement, not this module's. */
function userRecord(P) {
  const d = L.readJsonl(P.decisions).filter((x) => !x.auto);
  const accepted = d.filter((x) => x.decision === "accepted").length, rejected = d.filter((x) => x.decision === "rejected").length;
  const n = accepted + rejected;
  return { reviews: n, rate: n ? accepted / n : 0 };
}

/** Whether auto-accept may run now, and why not when it may not. */
function gate(P, cfg = L.config(P).review) {
  if (cfg.autoAccept !== true) return { ok: false, why: 'off (turn it on with "review": { "autoAccept": true } in .hippocampus.json)' };
  const r = userRecord(P);
  if (r.reviews < cfg.autoMinReviews) return { ok: false, why: `waiting for trust: you have reviewed ${r.reviews} of the ${cfg.autoMinReviews} candidates it needs`, ...r };
  if (r.rate < cfg.autoMinRate) return { ok: false, why: `waiting for trust: you accepted ${Math.round(r.rate * 100)}% of what you reviewed, below ${Math.round(cfg.autoMinRate * 100)}%`, ...r };
  return { ok: true, why: `on: you accepted ${Math.round(r.rate * 100)}% of ${r.reviews} reviews`, ...r };
}

/** Why a pending candidate is not eligible, or "" when it is. */
function ineligible(x) {
  const lesson = /^lesson\//.test(x.kind) && x.kind !== "lesson/imported";
  if (!lesson && x.kind !== "known-error") return "kind";
  if (/-pack-/.test(x.file)) return "imported";
  if (x.flagged) return "suspicious";
  if (/possible duplicate of/.test(x.body)) return "duplicate";
  if (L.suspicious(`${x.title}\n${x.body}`) || L.SECRET_PATTERNS.some(([re]) => re.test(`${x.title}\n${x.body}`))) return "suspicious";
  if (x.kind === "known-error" && !(/^error: .+$/m.test(x.body) && /^fix: .+$/m.test(x.body))) return "malformed";
  return "";
}

const lessonName = (title) => `lesson-${L.slug(title).replace(/^lesson-?/, "") || "untitled"}`.slice(0, 48).replace(/-+$/, "");

/** Write one auto-accepted lesson as a draft page and list it in the index. Returns the page name, or "" if the name is taken. */
function writeLesson(P, x) {
  const name = lessonName(x.title);
  const dir = path.join(P.wiki, "lessons");
  const file = path.join(dir, `${name}.md`);
  if (fs.existsSync(file) || fs.existsSync(path.join(P.wiki, "archive", `${name}.md`))) return "";
  // Plain text only: links would point at pages that may not exist, and leading YAML characters would change the value.
  const plain = (v) => String(v).replace(/\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g, "$1");
  const yaml = (v) => plain(v).replace(/[\r\n]+/g, " ").replace(/:/g, " -").replace(/^[\s\[\]{}"'#>|*&!%@`,-]+/, "").trim();
  const lines = plain(x.body).split("\n");
  const text = lines.filter((l) => !/^evidence: /.test(l)).join(" ").replace(/\s+/g, " ").trim();
  const evidence = (lines.find((l) => /^evidence: /.test(l)) || "").replace(/^evidence: /, "");
  const tldr = yaml(text).slice(0, 200) || "Auto-accepted lesson";
  const title = yaml(x.title).slice(0, 80) || "Auto-accepted lesson";
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, `---
title: ${title}
type: lesson
status: draft
confidence: low
created: ${L.today()}
updated: ${L.today()}
tags: [lesson, auto-accepted]
tldr: ${tldr}
origin: auto-accepted candidate ${x.id}
---

${text}

Evidence (from the session, not verified): ${evidence || "(none)"}

Auto-accepted on ${L.today()} because you had turned on auto-accept and trusted most of what sleep proposed. It is a draft: confirm it, edit it, or take it back with \`hippo candidates undo ${x.id}\`.
`);
  const idx = path.join(P.wiki, "index.md");
  let t = fs.existsSync(idx) ? fs.readFileSync(idx, "utf8") : "# Index\n";
  const line = `- [[${name}]] - ${tldr} (draft, auto-accepted)`;
  t = /^## Lessons\s*$/m.test(t) ? t.replace(/^## Lessons\s*$/m, (h) => `${h}\n${line}`) : `${t.trimEnd()}\n\n## Lessons\n${line}\n`;
  fs.writeFileSync(idx, t);
  fs.appendFileSync(path.join(P.wiki, "log.md"), `\n## [${L.today()}] capture | Auto-accepted lesson: ${title}\nFrom candidate ${x.id} (review.autoAccept). Undo: hippo candidates undo ${x.id}\n`);
  return name;
}

/** Accept what the gate allows. Returns [{ id, kind, page?, error? }]. dryRun lists without writing. */
function run(P, { dryRun = false } = {}) {
  const cfg = L.config(P).review;
  if (!gate(P, cfg).ok) return [];
  const C = require("./candidates");
  const out = [];
  for (const x of C.all(P).filter((y) => !y.decision && !ineligible(y))) {
    if (out.length >= cfg.autoMaxPerRun) break;
    if (dryRun) { out.push({ id: x.id, kind: x.kind, title: x.title }); continue; }
    let page = "", error = "";
    if (x.kind === "known-error") {
      const e = x.body.match(/^error: (.+)$/m)[1], f = x.body.match(/^fix: (.+)$/m)[1];
      try { if (!require("./errors").add(P, e, f)) continue; } catch { continue; } // already listed or unusable: the user decides
      error = e;
    } else {
      page = writeLesson(P, x);
      if (!page) continue; // a page with that name exists: leave the candidate for the user
    }
    L.appendJsonl(P.decisions, { id: x.id, decision: "accepted", auto: true, ts: new Date().toISOString(), page: page || undefined, kind: x.kind });
    out.push({ id: x.id, kind: x.kind, title: x.title, page, error });
  }
  return out;
}

/** Take back one auto-accepted item: archive its page or remove its known-errors line, and record a rejection. */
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
  } else {
    const x = require("./candidates").all(P).find((y) => y.id === id);
    const e = x && (x.body.match(/^error: (.+)$/m) || [])[1];
    if (e && fs.existsSync(P.knownErrors)) {
      const E = require("./errors");
      const sig = E.signature(e).join(" ");
      const t = fs.readFileSync(P.knownErrors, "utf8");
      const kept = t.split(/\r?\n/).filter((l) => { const m = l.match(/^- error: (.+?) \| fix: /); return !(m && E.signature(m[1]).join(" ") === sig); });
      fs.writeFileSync(P.knownErrors, kept.join("\n"));
      did = "removed its line from known-errors.md";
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

module.exports = { gate, ineligible, run, undo, recent, userRecord, lessonName };
