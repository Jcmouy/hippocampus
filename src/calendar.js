// Deadlines as a calendar file, on by itself once a to-do has a due day: calendar.ics in the vault, rewritten after
// each sleep run with one all-day event per open to-do that has a due day (@due:, or a day its text names). A calendar
// app can import it, or subscribe to it when the vault is in a folder it can read. Only the to-do's text goes in,
// redacted, and nothing else; closing a to-do takes its event out at the next run. git ignores the file (it is rebuilt).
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
/** The open to-dos with a due day: [{ day, text, uid }]. */
function events(P) {
  return L.openLoops(P).map((l) => ({ l, day: L.loopDueDay(l, 0) })).filter((x) => x.day && L.validDay(x.day)).map((x) => ({
    day: x.day,
    text: L.stripInvisible(L.redact(L.loopText(x.l))).replace(/^\d{4}-\d{2}-\d{2} (\([^)]*\) )?/, "").replace(/@\w+:\S+/g, "").replace(/\s+/g, " ").trim().slice(0, 200),
    uid: require("crypto").createHash("sha1").update(L.loopText(x.l)).digest("hex").slice(0, 16),
  })).slice(0, 200);
}
/** Writes calendar.ics when there is a dated to-do (or when the file is already there). Returns the number of events. */
function write(P) {
  if (L.config(P).calendar.enabled === false || !L.autoWrites(P) || !fs.existsSync(P.vault)) return 0;
  const ev = events(P), f = file(P);
  if (!ev.length && !fs.existsSync(f)) return 0;
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const next = (d) => new Date(Date.parse(`${d}T00:00:00Z`) + 864e5).toISOString().slice(0, 10).replace(/-/g, "");
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Hippocampus//Deadlines//EN", "CALSCALE:GREGORIAN", "X-WR-CALNAME:Hippocampus",
    ...ev.flatMap((e) => ["BEGIN:VEVENT", `UID:${e.uid}@hippocampus`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${e.day.replace(/-/g, "")}`, `DTEND;VALUE=DATE:${next(e.day)}`, fold(`SUMMARY:${esc(e.text)}`), "END:VEVENT"]),
    "END:VCALENDAR"];
  const body = lines.join("\r\n") + "\r\n";
  // Only the events count when comparing, so the stamp alone never rewrites the file.
  const old = fs.existsSync(f) ? fs.readFileSync(f, "utf8") : "";
  if (old.replace(/^DTSTAMP:.*$/gm, "") === body.replace(/^DTSTAMP:.*$/gm, "")) return ev.length;
  const first = !old;
  L.writeAtomic(f, body);
  if (first) require("./adapt").ignore(P, "calendar.ics");
  return ev.length;
}
/** The one-time start-note line that says where the calendar file is ("" before it exists or once said). */
function cueLine(P, log, state) {
  const f = file(P);
  if (L.config(P).calendar.enabled === false || !fs.existsSync(f)) return "";
  if (!require("./adapt").once(P, "calendar", log, state)) return "";
  return `The to-dos with a due day are now also in a calendar file: ${f}. Tell the user once: a calendar app (Google Calendar, Outlook, Apple Calendar) can import it, and it is rebuilt as to-dos change.`;
}

function run(argv) {
  const P = L.paths(L.vaultDir(argv)), n = write(P);
  console.log(n ? `calendar: ${n} dated to-do(s) in ${file(P)}` : L.config(P).calendar.enabled === false ? "calendar: off (calendar.enabled is false)" : "calendar: no open to-do has a due day yet");
}
module.exports = { run, write, events, cueLine, file };
