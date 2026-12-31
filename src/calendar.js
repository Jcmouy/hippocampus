// Deadlines as a calendar file, on by itself once a to-do has a due day: calendar.ics in the vault, rewritten after
// each sleep run with one all-day event per open to-do that has a due day (@due:, or a day its text names). A calendar
// app can import it (a copy: importing again updates it, since each to-do keeps its event's UID), or subscribe to it
// when the vault is in a folder it can read. Only the to-do's text goes in, redacted, and nothing else; a to-do closed
// in the last 60 days stays in as a cancelled event, so importing again takes it off. git ignores the file (it is rebuilt).
// The start note says once where it is. calendar.enabled false or automation.writes false stops it.
"use strict";
const fs = require("fs");
const path = require("path");
const L = require("./lib");

const file = (P) => path.join(P.vault, "calendar.ics");
const esc = (s) => String(s).replace(/[\\;,]/g, (c) => "\\" + c).replace(/\r?\n/g, " ");
/** Lines of an .ics file are at most 75 bytes; longer ones go on with a space at the start of the next line. */
function fold(line) {
  const out = [];
  let cur = "";
  for (const ch of line) {
    if (Buffer.byteLength(cur + ch) > 74) { out.push(cur); cur = " " + ch; } else cur += ch;
  }
  out.push(cur);
  return out.join("\r\n");
}
const CLOSED_DAYS = 60;
/** Closed to-dos (box ticked) closed in the last 60 days, without box and closing, as open lines would read. */
function closedLoops(P) {
  if (!fs.existsSync(P.loops)) return [];
  return L.stripBom(fs.readFileSync(P.loops, "utf8")).split(/\r?\n/).filter((l) => /^- \[x\] /i.test(l)).map((l) => {
    const on = L.validDay((l.match(/\s(?:done|dropped) (\d{4}-\d{2}-\d{2})\b/i) || [])[1] || "");
    return { line: l.replace(/^- \[x\] /i, "").replace(/\s+(?:done|dropped) \d{4}-\d{2}-\d{2}\b.*$/i, "").trim(), on };
  }).filter((x) => x.on && -(L.daysUntil(x.on) ?? 0) <= CLOSED_DAYS).map((x) => x.line);
}
const ev = (l, cancelled) => ({
  day: L.loopDueDay(l, 0),
  text: L.stripInvisible(L.redact(L.loopText(l))).replace(/^\d{4}-\d{2}-\d{2} (\([^)]*\) )?/, "").replace(/@\w+:\S+/g, "").replace(/\s+/g, " ").trim().slice(0, 200),
  // The same to-do keeps the same event when its date moves or it is closed, so importing again updates it.
  uid: require("crypto").createHash("sha1").update(L.loopText(l)).digest("hex").slice(0, 16),
  cancelled,
});
/**
 * The open to-dos with a due day, and the ones closed in the last 60 days marked cancelled (so importing the file
 * again takes them off a calendar that has the earlier copy): [{ day, text, uid, cancelled }].
 */
function events(P) {
  const open = L.openLoops(P).map((l) => ev(l, false)), uids = new Set(open.map((e) => e.uid));
  const shut = closedLoops(P).map((l) => ev(l, true)).filter((e) => !uids.has(e.uid));
  return [...open, ...shut].filter((e) => e.day && L.validDay(e.day)).slice(0, 250);
}
/** Writes calendar.ics when there is a dated to-do (or when the file is already there). Returns the number of events. */
function write(P) {
  if (L.config(P).calendar.enabled === false || !L.autoWrites(P) || !fs.existsSync(P.vault)) return 0;
  const all = events(P), f = file(P), live = all.filter((e) => !e.cancelled).length;
  if (!live && !fs.existsSync(f)) return 0;
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const next = (d) => new Date(Date.parse(`${d}T00:00:00Z`) + 864e5).toISOString().slice(0, 10).replace(/-/g, "");
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Hippocampus//Deadlines//EN", "CALSCALE:GREGORIAN", "X-WR-CALNAME:Hippocampus",
    ...all.flatMap((e) => ["BEGIN:VEVENT", `UID:${e.uid}@hippocampus`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${e.day.replace(/-/g, "")}`, `DTEND;VALUE=DATE:${next(e.day)}`, fold(`SUMMARY:${esc(e.text)}`),
      ...(e.cancelled ? ["STATUS:CANCELLED", "SEQUENCE:1"] : []), "END:VEVENT"]),
    "END:VCALENDAR"];
  const body = lines.join("\r\n") + "\r\n";
  // Only the events count when comparing, so the stamp alone never rewrites the file.
  const old = fs.existsSync(f) ? fs.readFileSync(f, "utf8") : "";
  if (old.replace(/^DTSTAMP:.*$/gm, "") === body.replace(/^DTSTAMP:.*$/gm, "")) return live;
  const first = !old;
  L.writeAtomic(f, body);
  if (first) require("./adapt").ignore(P, "calendar.ics");
  return live;
}
/** The one-time start-note line that says where the calendar file is ("" before it exists or once said). */
function cueLine(P, log, state) {
  const f = file(P);
  if (L.config(P).calendar.enabled === false || !fs.existsSync(f)) return "";
  if (!require("./adapt").once(P, "calendar", log, state)) return "";
  return `The to-dos with a due day are now also in a calendar file: ${f}. Tell the user once: a calendar app (Google Calendar, Outlook, Apple Calendar) can import it. An import is a copy: the file follows the to-dos, and importing it again brings the calendar up to date (a moved date moves the same event; a closed to-do comes back marked cancelled, which most apps take off).`;
}

function run(argv) {
  const P = L.paths(L.vaultDir(argv)), n = write(P);
  console.log(n ? `calendar: ${n} dated to-do(s) in ${file(P)}` : L.config(P).calendar.enabled === false ? "calendar: off (calendar.enabled is false)" : "calendar: no open to-do has a due day yet");
}
module.exports = { run, write, events, closedLoops, cueLine, file };
