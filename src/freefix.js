// Known errors for free: when a command fails, other commands run, and then the failed command works, the commands in
// between are the fix: "npm run dev" fails with "Cannot find module", "npm install" runs, "npm run dev" works. The pair
// becomes a [known-error/command] candidate, with no model call. A plain retry that works fixed nothing and is
// skipped, and so are read-only commands in between (ls, cat, git status...). The failure waits in the temp folder
// (session state, gone after a reboot) for 15 minutes; the candidate goes to the review queue like any other, has its
// own review record (so rejecting these never holds back what sleep proposes) and is never auto-accepted.
// Never for an error already in known-errors.md or pending, a command that looks secret or like an instruction.
// At most 2 per session. Turn it off with "knownErrors": { "fromCommands": false }.
"use strict";
const fs = require("fs");
const path = require("path");
const L = require("./lib");
const E = require("./errors");

const WINDOW_MS = 15 * 60 * 1000, MAX_PER_SESSION = 2, MAX_STEPS = 3;
const KIND = "known-error/command";
const stateFile = (P) => P.reads.replace(/reads-/, "fails-");
const readState = (P) => { try { return JSON.parse(fs.readFileSync(stateFile(P), "utf8")) || {}; } catch { return {}; } };
const writeState = (P, s) => { try { L.writeAtomic(stateFile(P), JSON.stringify(s)); } catch {} };
/** The parts of a command line joined by && or ;, without a leading "cd <folder>" (the same command run from a folder). */
const parts = (cmd) => String(cmd).split(/\s*(?:&&|;)\s*/).map((x) => x.trim().replace(/\s+/g, " ")).filter(Boolean);
const isCd = (x) => /^(cd|set-location|sl|pushd)\b/i.test(x);
const base = (cmd) => parts(cmd).filter((x, i, a) => !(isCd(x) && i < a.length - 1)).join(" && ");
const program = (cmd) => (String(cmd).trim().match(/^(?:sudo\s+|npx\s+|pnpm\s+dlx\s+)?([\w.-]+)/) || [])[1] || "";
/** A command that only looks: it cannot have fixed anything. */
const READ_ONLY = /^(ls|dir|ll|cat|type|head|tail|less|more|pwd|echo|printf|which|where|whoami|grep|rg|find|fd|tree|wc|stat|file|clear|cls|history|get-childitem|gci|get-content|gc|get-location|select-string|write-host|write-output|test-path|git (status|log|diff|show|branch|remote|rev-parse|config --get|blame|reflog))\b/i;
const readOnly = (x) => isCd(x) || READ_ONLY.test(x) || /\s(--version|-v|--help|-h)$/i.test(x);
/** The line of the output that names the error: the first that reads like one, else the first that is not empty. */
function errorLine(text) {
  const lines = String(text || "").replace(/\x1b\[[0-9;]*m/g, "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  return lines.find((l) => E.looksLikeError(l) && !/^(at |\s*at )/.test(l)) || lines[0] || "";
}
const risky = (s) => L.suspicious(s) || L.SECRET_PATTERNS.some(([re]) => re.test(s));

/** A failing command: remember it for this session, with the commands that run after it. */
function failed(P, session, cmd, text) {
  if (!session || !cmd) return;
  const err = E.clean(L.redact(errorLine(text)), 160).replace(/^(error:\s*)+/i, "");
  const b = base(cmd);
  if (!err || !b || E.signature(err).length < 2 || risky(`${cmd}\n${err}`)) return;
  const s = readState(P);
  const mine = (s[session] ||= { fails: [], made: 0 });
  const old = mine.fails.find((f) => f.base === b); // the same command failing again keeps its first steps
  mine.fails = [...mine.fails.filter((f) => f !== old && Date.now() - f.at < WINDOW_MS), { base: b.slice(0, 400), err, at: Date.now(), steps: old ? old.steps : [] }].slice(-3);
  const keep = Object.entries(s).sort((a, c) => Math.max(...c[1].fails.map((f) => f.at), 0) - Math.max(...a[1].fails.map((f) => f.at), 0)).slice(0, 20);
  writeState(P, Object.fromEntries(keep));
}

/**
 * A command that worked: when it is a failed command of this session working now after other commands ran, writes the
 * candidate (those commands are the fix) and returns it; else it notes the command as a possible step and returns null.
 * @returns {{error: string, fix: string} | null}
 */
function worked(P, session, cmd) {
  if (!session || !cmd) return null;
  const s = readState(P), mine = s[session];
  if (!mine || !mine.fails.length) return null;
  mine.fails = mine.fails.filter((f) => Date.now() - f.at < WINDOW_MS);
  const ps = parts(cmd).filter((x, i, a) => !(isCd(x) && i < a.length - 1));
  // "npm install && npm run build" after "npm run build" failed: the last part is the failed command, the rest the fix.
  const f = mine.fails.slice().reverse().find((x) => ps.join(" && ") === x.base || ps.slice(-parts(x.base).length).join(" && ") === x.base);
  const steps = (x) => x.filter((p) => !readOnly(p));
  if (!f) {
    const add = steps(ps);
    if (add.length) for (const x of mine.fails) x.steps = [...x.steps, ...add].slice(-MAX_STEPS);
    writeState(P, s);
    return null;
  }
  mine.fails = mine.fails.filter((x) => x !== f);
  const fix = [...f.steps, ...steps(ps.slice(0, ps.length - parts(f.base).length))].slice(-MAX_STEPS);
  writeState(P, s);
  if (!fix.length || mine.made >= MAX_PER_SESSION) return null; // a plain retry that worked fixed nothing
  const fixText = E.clean(L.redact(`run ${fix.map((x) => `\`${x.slice(0, 120)}\``).join(", then ")}, then \`${f.base.slice(0, 120)}\` again`), 300);
  if (risky(fixText) || E.match(P, f.err)) return null;
  // Not twice for the same error: a pending candidate with the same signature is enough.
  const sig = E.signature(f.err).join(" ");
  if (require("./candidates").all(P).some((x) => !x.decision && /^known-error(\/command)?$/.test(x.kind) && E.signature((x.body.match(/^error: (.+)$/m) || [])[1] || "").join(" ") === sig)) return null;
  mine.made = (mine.made || 0) + 1;
  writeState(P, s);
  fs.mkdirSync(P.auto, { recursive: true });
  const sid = String(session).replace(/[^\w-]/g, "").slice(0, 8) || "session";
  const file = path.join(P.auto, `${L.today()}-freefix-${sid}.md`);
  const head = fs.existsSync(file) ? "" : `---\nstatus: candidate\nsource: a failing command that worked after other commands ran\ncreated: ${L.today()}\n---\n# Known errors seen fixed in a session (no model call)\nUNREVIEWED. Not loaded anywhere. Review with: hippo candidates list\n\n`;
  fs.appendFileSync(file, `${head}### free${sid}-E${mine.made} [${KIND}] ${f.err.slice(0, 90).replace(/[\[\]#]/g, "")}\nerror: ${f.err}\nfix: ${fixText}\nevidence: in the same session \`${f.base.slice(0, 120)}\` failed with this error, the commands named in the fix ran, and then it worked; check they were the fix\n\n`);
  return { error: f.err, fix: fixText };
}

module.exports = { failed, worked, errorLine, program, base, KIND };
