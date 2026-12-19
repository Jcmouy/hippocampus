// Known errors for free: when a command fails and, in the same session and within 15 minutes, a similar command (same
// program, not the same line again) works, the pair becomes a [known-error] candidate, with no model call. The failure
// waits in the temp folder (session state, gone after a reboot); the candidate goes to the review queue like any other.
// Never for an error already in known-errors.md, a command that looks secret or like an instruction, or a plain retry.
// At most 2 per session. Turn it off with "knownErrors": { "fromCommands": false }.
"use strict";
const fs = require("fs");
const path = require("path");
const L = require("./lib");
const E = require("./errors");

const WINDOW_MS = 15 * 60 * 1000, MAX_PER_SESSION = 2;
const stateFile = (P) => P.reads.replace(/reads-/, "fails-");
const readState = (P) => { try { return JSON.parse(fs.readFileSync(stateFile(P), "utf8")) || {}; } catch { return {}; } };
const writeState = (P, s) => { try { L.writeAtomic(stateFile(P), JSON.stringify(s)); } catch {} };
const words = (cmd) => new Set(String(cmd).toLowerCase().split(/[^a-z0-9_.@:/-]+/).filter((w) => w.length > 1));
const program = (cmd) => (String(cmd).trim().match(/^(?:sudo\s+|npx\s+|pnpm\s+dlx\s+)?([\w.-]+)/) || [])[1] || "";

/** The line of the output that names the error: the first that reads like one, else the first that is not empty. */
function errorLine(text) {
  const lines = String(text || "").replace(/\x1b\[[0-9;]*m/g, "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return lines.find((l) => E.looksLikeError(l) && !/^(at |\s*at )/.test(l)) || lines[0] || "";
}
const risky = (s) => L.suspicious(s) || L.SECRET_PATTERNS.some(([re]) => re.test(s));

/** A failing command: remember it for this session. */
function failed(P, session, cmd, text) {
  if (!session || !cmd) return;
  const err = E.clean(L.redact(errorLine(text)), 160);
  if (!err || E.signature(err).length < 2 || risky(`${cmd}\n${err}`)) return;
  const s = readState(P);
  const mine = (s[session] ||= { fails: [], made: 0 });
  mine.fails = [...mine.fails.filter((f) => Date.now() - f.at < WINDOW_MS), { cmd: String(cmd).slice(0, 400), err, at: Date.now() }].slice(-3);
  const keep = Object.entries(s).sort((a, b) => Math.max(...b[1].fails.map((f) => f.at), 0) - Math.max(...a[1].fails.map((f) => f.at), 0)).slice(0, 20);
  writeState(P, Object.fromEntries(keep));
}

/**
 * A command that worked: when it fixes a failure of this session, writes the candidate and returns it, else null.
 * @returns {{error: string, fix: string} | null}
 */
function worked(P, session, cmd) {
  if (!session || !cmd) return null;
  const s = readState(P), mine = s[session];
  if (!mine || !mine.fails.length || mine.made >= MAX_PER_SESSION) return null;
  const now = String(cmd).trim(), w = words(now);
  const f = mine.fails.slice().reverse().find((x) => {
    if (Date.now() - x.at > WINDOW_MS || x.cmd.trim() === now || program(x.cmd) !== program(now) || !program(now)) return false;
    const o = words(x.cmd);
    let n = 0;
    for (const t of w) if (o.has(t)) n++;
    return n / Math.max(1, Math.min(w.size, o.size)) >= 0.3;
  });
  if (!f) return null;
  mine.fails = mine.fails.filter((x) => x !== f);
  writeState(P, s);
  const fix = E.clean(L.redact(`ran \`${now.slice(0, 200)}\` instead of \`${f.cmd.slice(0, 120)}\``), 300);
  if (risky(fix) || E.match(P, f.err)) return null;
  // Not twice for the same error: a pending candidate with the same signature is enough.
  const sig = E.signature(f.err).join(" ");
  if (require("./candidates").all(P).some((x) => !x.decision && x.kind === "known-error" && E.signature((x.body.match(/^error: (.+)$/m) || [])[1] || "").join(" ") === sig)) return null;
  mine.made++;
  writeState(P, s);
  fs.mkdirSync(P.auto, { recursive: true });
  const sid = String(session).replace(/[^\w-]/g, "").slice(0, 8) || "session";
  const file = path.join(P.auto, `${L.today()}-freefix-${sid}.md`);
  const head = fs.existsSync(file) ? "" : `---\nstatus: candidate\nsource: a failing command followed by one that worked\ncreated: ${L.today()}\n---\n# Known errors seen fixed in a session (no model call)\nUNREVIEWED. Not loaded anywhere. Review with: hippo candidates list\n\n`;
  fs.appendFileSync(file, `${head}### free${sid}-E${mine.made} [known-error] ${f.err.slice(0, 90).replace(/[\[\]#]/g, "")}\nerror: ${f.err}\nfix: ${fix}\nevidence: in the same session the first command failed with this error and the second, run within 15 minutes, worked; check it was the fix\n\n`);
  return { error: f.err, fix };
}

module.exports = { failed, worked, errorLine, program };
