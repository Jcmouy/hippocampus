// Small, exact edits that the user's "accept" of a candidate carries out (candidates.js), each checked before anything
// is recorded: add, update or close one open loop, add a trigger to one lesson, archive one lesson, add or remove one dead end.
// Sleep only proposes these; nothing here runs without the user's accept.
"use strict";
const fs = require("fs");
const path = require("path");
const L = require("./lib");

const field = (body, k) => ((String(body).match(new RegExp(`^${k}: (.+)$`, "m")) || [])[1] || "").trim();

// ---- open loops ----
/** Index of the open-loop line whose text (after "- [ ] ") is exactly `orig`, or -1. */
function findLoop(lines, orig) {
  return lines.findIndex((l) => /^- \[ \] /.test(l) && l.replace(/^- \[ \] /, "").trim() === String(orig).trim());
}
/** Checks a [loop-update] candidate; returns "" when it can be applied, or why not. */
function checkLoop(P, body) {
  const orig = field(body, "loop");
  if (!orig || !(field(body, "now") || /^yes$/i.test(field(body, "done")) || /^off$/i.test(field(body, "waiting")))) return "candidate has no loop/now or done lines";
  if (!fs.existsSync(P.loops)) return "open-loops.md not found";
  const lines = L.stripBom(fs.readFileSync(P.loops, "utf8")).split(/\r?\n/);
  return findLoop(lines, orig) > -1 ? "" : "that loop is no longer open as written (closed or edited since): edit open-loops.md by hand";
}
/**
 * Applies a [loop-update]: "done: yes" closes the loop as "- [x] ... done YYYY-MM-DD"; "now: <text>" rewrites it,
 * keeping its date, its (project) and any @when, @due, @every, @after, @waiting, @needs, @repeated or @size the new text leaves out ("waiting: off" drops @waiting). Closing an @every loop adds its next copy. Returns the new line.
 */
function applyLoop(P, body) {
  const why = checkLoop(P, body);
  if (why) throw new Error(why);
  const raw = fs.readFileSync(P.loops, "utf8");
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const lines = L.stripBom(raw).split(/\r?\n/);
  const orig = field(body, "loop"), i = findLoop(lines, orig);
  let line;
  if (/^yes$/i.test(field(body, "done"))) line = `- [x] ${orig} done ${L.today()}`;
  else {
    const head = (orig.match(/^(\d{4}-\d{2}-\d{2} )?(\([^)]*\) )?/) || [""])[0];
    let now = field(body, "now").replace(/^\d{4}-\d{2}-\d{2} /, "").replace(/^\([^)]*\) /, "");
    if (!now) now = L.loopText(orig).replace(/^\d{4}-\d{2}-\d{2} /, "").replace(/^\([^)]*\) /, ""); // only "waiting: off"
    // A due day is kept unless the new text sets its own.
    // "waiting: off" (the reply came, the next step is the user's again) drops the @waiting the loop had.
    const off = /^off$/i.test(field(body, "waiting"));
    const keep = (orig.match(/@(?:when|due|every|after|waiting|needs|repeated|size):(?:"[^"]+"|\S+)/g) || []).filter((t) => !(off && t.startsWith("@waiting:")) && !now.includes(t) && !["@due:", "@every:", "@after:", "@waiting:", "@needs:", "@repeated:", "@size:"].some((k) => t.startsWith(k) && now.includes(k)));
    line = `- [ ] ${head}${now}${keep.length ? " " + keep.join(" ") : ""}`;
  }
  lines[i] = line;
  L.writeAtomic(P.loops, lines.join(eol));
  // A rewrite that now waits on someone else starts the wait today, for the cue's follow-up nudge.
  if (L.loopWaiting(line) && L.loopWaiting(line).toLowerCase() !== L.loopWaiting(orig).toLowerCase()) L.logAccess(P, "loop-wait", { key: L.waitKey(line), who: L.loopWaiting(line), day: L.loopDate(line.replace(/^- \[ \] /, "")) });
  // A wait that ended ("waiting: off"): the loop can move again from today, so its age as an old loop counts from now.
  if (!line.startsWith("- [x] ") && L.loopWaiting(orig) && !L.loopWaiting(line)) L.logAccess(P, "loop-ready", { key: L.waitKey(line), day: L.loopDate(line.replace(/^- \[ \] /, "")) });
  // A repeating loop (@every) gets its next copy, due one interval after today.
  if (line.startsWith("- [x] ")) { const next = require("./repeat").renew(P); if (next.length) return `${line}${eol}${next.join(eol)}`; }
  return line;
}

/** The loop line an [open-loop] candidate would add: "YYYY-MM-DD (project) text", from its first line and project. */
function newLoopLine(x) {
  const first = String(x.body).split("\n").find((l) => l.trim() && !/^(project|evidence): /.test(l)) || "";
  let text = L.redact(L.stripInvisible(L.stripPrivate(first))).replace(/^- \[[ x]\] /i, "").replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim();
  const date = (text.match(/^(\d{4}-\d{2}-\d{2}) /) || [])[1] || (/^\d{4}-\d{2}-\d{2}$/.test(x.date || "") ? x.date : L.today());
  text = text.replace(/^\d{4}-\d{2}-\d{2} /, "");
  const proj = /^\([^)]*\) /.test(text) ? "" : require("./deadends").projectName(field(x.body, "project"));
  return text ? `${date} ${proj ? `(${proj}) ` : ""}${text.slice(0, 240)}` : "";
}
/** Checks an [open-loop] candidate; returns "" when it can be added, or why not. */
function checkNewLoop(P, x) {
  const line = newLoopLine(x);
  if (!line) return "candidate has no loop text";
  if (L.suspicious(line) || L.SECRET_PATTERNS.some(([re]) => re.test(line))) return "the loop text looks like a secret or an instruction: write the loop by hand if it is real";
  return "";
}
/** Appends an [open-loop] to open-loops.md (unless the same text is already open). Returns the note for the user. */
function addLoop(P, x) {
  const line = newLoopLine(x);
  const same = (l) => L.loopText(l).replace(/^\d{4}-\d{2}-\d{2} (\([^)]*\) )?/, "").toLowerCase() === L.loopText(line).replace(/^\d{4}-\d{2}-\d{2} (\([^)]*\) )?/, "").toLowerCase();
  if (L.openLoops(P).some(same)) return " Already open in open-loops.md.";
  const cur = fs.existsSync(P.loops) ? fs.readFileSync(P.loops, "utf8") : "# Open loops\nFormat: `- [ ] YYYY-MM-DD (project) text`. Close with `- [x] ... done YYYY-MM-DD`; never delete.\n\n";
  const eol = L.eolOf(cur);
  L.writeAtomic(P.loops, `${cur}${cur.endsWith("\n") || !cur ? "" : eol}- [ ] ${line}${eol}`);
  return ` open-loops.md now has: - [ ] ${line}`;
}

// ---- lessons ----
function lessonFile(P, name) {
  return L.wikiPages(P).find((f) => path.basename(f, ".md") === name && L.fmOf(fs.readFileSync(f, "utf8")).fm.type === "lesson") || "";
}
/** A trigger is one command-like phrase: no line breaks, commas, brackets or quotes; 2 to 60 characters. */
const cleanTrigger = (t) => L.stripInvisible(String(t || "")).replace(/[\r\n,\[\]"'`]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);

function checkLesson(P, body, kind, trigger) {
  const name = field(body, "lesson");
  if (!name) return "candidate has no lesson line";
  const f = lessonFile(P, name);
  if (!f) return `lesson [[${name}]] not found in the wiki (archived or renamed?)`;
  if (kind === "lesson-trigger") {
    const t = cleanTrigger(trigger || field(body, "trigger"));
    if (t.length < 2) return "no trigger to add: give one with --trigger \"<command>\"";
    const fm = L.fmOf(fs.readFileSync(f, "utf8")).fm;
    if (fm.triggers && (Array.isArray(fm.triggers) ? fm.triggers.length : String(fm.triggers).trim())) return `[[${name}]] already has triggers: edit them by hand`;
  }
  return "";
}
/** Adds "triggers: [<command>]" to a lesson's frontmatter and bumps updated:. Returns the trigger. */
function addTrigger(P, body, trigger) {
  const why = checkLesson(P, body, "lesson-trigger", trigger);
  if (why) throw new Error(why);
  const name = field(body, "lesson"), f = lessonFile(P, name);
  const t = cleanTrigger(trigger || field(body, "trigger"));
  const text = fs.readFileSync(f, "utf8");
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const m = L.stripBom(text).match(/^---\r?\n([\s\S]*?)\r?\n---/);
  let fmText = m[1].split(/\r?\n/).filter((l) => !/^triggers:\s*(\[\s*\])?\s*$/.test(l));
  fmText = fmText.map((l) => (/^updated:/.test(l) ? `updated: ${L.today()}` : l));
  fmText.push(`triggers: [${t}]`);
  const out = `---${eol}${fmText.join(eol)}${eol}---` + L.stripBom(text).slice(m[0].length);
  fs.writeFileSync(f, out);
  fs.appendFileSync(path.join(P.wiki, "log.md"), `\n## [${L.today()}] capture | Reminder added to ${name}\nThe lesson was not followed in several sessions; it now shows before commands that contain: ${t}\n`);
  return t;
}
/** Archives a lesson that sessions showed to be wrong (reversible with hippo decay --restore). */
function archiveLesson(P, body) {
  const why = checkLesson(P, body, "lesson-archive");
  if (why) throw new Error(why);
  const name = field(body, "lesson");
  require("./decay").archivePage(P, lessonFile(P, name), name, "Approved by the user: sessions showed this lesson to be wrong or out of date.");
  const s = L.readStrength(P);
  s.archived.push({ name, at: L.today() });
  s.archived = s.archived.slice(-50);
  L.writeStrength(P, s);
  return name;
}

/** "" when accepting this candidate can be carried out (or needs no edit), otherwise why not. */
function check(P, x, opts = {}) {
  if (x.kind === "dead-end") return field(x.body, "tried") && field(x.body, "why") ? "" : "candidate has no tried/why lines";
  if (x.kind === "dead-end-remove") {
    const line = field(x.body, "dead-end");
    if (!line) return "candidate has no dead-end line";
    return fs.existsSync(P.deadEnds) && fs.readFileSync(P.deadEnds, "utf8").split(/\r?\n/).some((l) => l.trim() === line) ? "" : "that dead end is no longer in dead-ends.md as written (removed or edited since)";
  }
  if (x.kind === "known-error-update") {
    const e = field(x.body, "error");
    if (!e || !field(x.body, "fix")) return "candidate has no error/fix lines";
    const sig = require("./errors").signature(e).join(" ");
    return require("./errors").read(P).some((k) => k.sig.join(" ") === sig) ? "" : "that known error is no longer in known-errors.md (removed or edited since)";
  }
  if (x.kind === "loop-update") return checkLoop(P, x.body);
  if (x.kind === "open-loop") return checkNewLoop(P, x);
  if (x.kind === "lesson-trigger") return checkLesson(P, x.body, x.kind, opts.trigger);
  if (x.kind === "lesson-archive") return checkLesson(P, x.body, x.kind);
  if (x.kind === "day-off") return L.validDay(field(x.body, "day")) ? "" : "candidate has no day line";
  return "";
}
/** Carries out the accept; returns a short note for the user, or "" for kinds that are drafted with the user instead. */
function apply(P, x, opts = {}) {
  if (x.kind === "dead-end") {
    return require("./deadends").add(P, field(x.body, "tried"), field(x.body, "why"), field(x.body, "project"), x.date) ? " Added to dead-ends.md." : " Already in dead-ends.md.";
  }
  if (x.kind === "dead-end-remove") return require("./deadends").remove(P, field(x.body, "dead-end")) ? " Removed from dead-ends.md." : " It was no longer in dead-ends.md.";
  if (x.kind === "known-error-update") return require("./errors").setFix(P, field(x.body, "error"), field(x.body, "fix")) ? " Its fix in known-errors.md is replaced." : " That error was no longer in known-errors.md.";
  if (x.kind === "loop-update") {
    // Loops that waited for this one (@needs) and wait for no open loop now are named, as hippo loop close does.
    const B = require("./loop"), before = B.heldKeys(P);
    const now = applyLoop(P, x.body), freed = B.freedSince(P, before);
    return ` open-loops.md now has: ${now}${freed.length ? `\nNow ready (it waited for this one): ${freed.map((l) => L.loopText(l).slice(0, 120)).join("; ")}` : ""}`;
  }
  if (x.kind === "open-loop") return addLoop(P, x);
  if (x.kind === "lesson-trigger") return ` [[${field(x.body, "lesson")}]] now shows before commands containing: ${addTrigger(P, x.body, opts.trigger)}`;
  if (x.kind === "lesson-archive") return ` [[${archiveLesson(P, x.body)}]] moved to wiki/archive/ (undo: hippo decay --restore ${field(x.body, "lesson")})`;
  if (x.kind === "day-off") {
    const yearly = /^yearly: yes$/m.test(x.body);
    return require("./adapt").addDayOff(P, field(x.body, "day"), field(x.body, "why"), yearly) ? ` Added to days-off.md${yearly ? " (every year)" : ""}.` : " Already in days-off.md.";
  }
  return "";
}
const APPLIED_KINDS = ["known-error", "known-error/command", "known-error-update", "open-loop", "dead-end", "dead-end-remove", "loop-update", "lesson-trigger", "lesson-archive", "day-off"];

module.exports = { check, apply, applyLoop, newLoopLine, addTrigger, archiveLesson, cleanTrigger, field, APPLIED_KINDS };
