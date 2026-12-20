// Wires Hippocampus into Claude Code: hooks in ~/.claude/settings.json (merged, backed up, idempotent) and the /brain and brain-review skills.
// Usage: hippo install [--vault dir] [--auto-memory] [--keep-transcripts N] [--prompt-hint] [--shell-form] [--dry-run]
//        hippo uninstall [--dry-run]
// Never edits any CLAUDE.md: it prints a suggested snippet instead, because instruction files deserve a human review.
"use strict";
const fs = require("fs");
const path = require("path");
const L = require("./lib");

const ROOT = path.resolve(__dirname, "..");
const HOOKS = path.join(ROOT, "hooks");
const MARK = "hippocampus"; // entries we own are recognised by their script path

function hookEntry(script, vault, shellForm, timeout) {
  const file = path.join(HOOKS, script);
  return shellForm
    ? { type: "command", command: `node "${file}" --vault "${vault}"`, timeout }
    : { type: "command", command: process.execPath, args: [file, "--vault", vault], timeout };
}
// The tools that run shell commands: Bash, and on Windows the PowerShell tool (hooks that match only "Bash" never see it).
const SHELLS = L.SHELL_TOOLS.join("|");
const SCRIPTS = ["session-start", "session-end", "pre-compact", "prompt-hint", "pre-tool", "post-tool", "read-guard"];
// Ours: points into this repo's hooks folder, or (after the repo moved) at one of our script names inside a
// folder called hippocampus. A user's own hook that merely mentions the word is left alone.
const OURS_RE = new RegExp(`${MARK}[^"]*?hooks(?:\\\\|/)+(?:${SCRIPTS.join("|")})\\.js`, "i");
const ours = (h) => { const j = JSON.stringify(h || {}); return j.includes(JSON.stringify(HOOKS).slice(1, -1)) || OURS_RE.test(j); };

/** The Hippocampus scripts the settings run as hooks (by path, as uninstall finds them), e.g. ["session-start", ...]. A user's own hook with the same file name is not one. */
function ourHooks(settings) {
  const out = new Set();
  for (const groups of Object.values((settings && settings.hooks) || {}))
    for (const g of [].concat(groups || [])) for (const h of (g && g.hooks) || []) {
      if (!ours(h)) continue;
      const m = JSON.stringify(h).match(new RegExp(`(?:\\\\|/)(${SCRIPTS.join("|")})\\.js`, "i"));
      if (m) out.add(m[1].toLowerCase());
    }
  return [...out];
}

function removeOurs(settings) {
  const hooks = settings.hooks || {};
  for (const ev of Object.keys(hooks)) {
    hooks[ev] = (hooks[ev] || []).map((g) => ({ ...g, hooks: (g.hooks || []).filter((h) => !ours(h)) })).filter((g) => (g.hooks || []).length);
    if (!hooks[ev].length) delete hooks[ev];
  }
  if (Object.keys(hooks).length) settings.hooks = hooks; else delete settings.hooks;
  return settings;
}

function plan(settings, { vault, autoMemory, keepTranscripts, shellForm }) {
  const s = removeOurs(JSON.parse(JSON.stringify(settings)));
  s.hooks ||= {};
  const add = (ev, matcher, script, timeout) => {
    const g = { hooks: [hookEntry(script, vault, shellForm, timeout)] };
    if (matcher) g.matcher = matcher;
    (s.hooks[ev] ||= []).push(g);
  };
  add("SessionStart", "startup|resume|clear|compact|fork", "session-start.js", 15);
  add("SessionEnd", "", "session-end.js", 5);
  add("PreCompact", "", "pre-compact.js", 10);
  add("UserPromptSubmit", "", "prompt-hint.js", 5); // reminders, dead ends and known-error fixes always; page and episode hints unless promptHint.enabled is false
  add("PreToolUse", "Read", "read-guard.js", 5); // stops a second read of an unchanged file, once (readGuard.enabled)
  add("PreToolUse", `${SHELLS}|Edit|Write|MultiEdit|NotebookEdit|ExitPlanMode`, "pre-tool.js", 5); // lesson and reminder before a command, an edit or a plan; never blocks
  add("PostToolUse", SHELLS, "post-tool.js", 5); // known error -> the fix that worked before
  add("PostToolUseFailure", SHELLS, "post-tool.js", 5);
  if (autoMemory) s.autoMemoryDirectory = path.join(vault, "memory");
  if (keepTranscripts) s.cleanupPeriodDays = Math.max(+keepTranscripts || 0, s.cleanupPeriodDays || 0);
  return s;
}

/** Copies every skill in skill/ (brain, brain-review) to <claudeHome>/skills/<name>; returns the folders. */
/** The skills a manual install copies, file by file, as they are written into ~/.claude/skills (doctor compares them). */
function skillFiles(claudeHome) {
  const out = [];
  for (const name of fs.readdirSync(path.join(ROOT, "skill"))) {
    const src = path.join(ROOT, "skill", name);
    if (!fs.existsSync(path.join(src, "SKILL.md"))) continue;
    const dest = path.join(claudeHome, "skills", name);
    // The plugin gets ${CLAUDE_PLUGIN_ROOT} from Claude Code; a manual install fills it in.
    const files = fs.readdirSync(src).map((f) => ({ dest: path.join(dest, f), text: fs.readFileSync(path.join(src, f), "utf8").split("${CLAUDE_PLUGIN_ROOT}").join(ROOT) }));
    out.push({ name, dest, files });
  }
  return out;
}
function copySkill(claudeHome, dry) {
  const skills = skillFiles(claudeHome);
  if (!dry) for (const s of skills) {
    fs.mkdirSync(s.dest, { recursive: true });
    for (const f of s.files) fs.writeFileSync(f.dest, f.text);
  }
  return skills.map((s) => s.dest);
}

function run(argv, { uninstall = false, doctor = true } = {}) {
  const P = L.paths(L.vaultDir(argv));
  const dry = L.flag(argv, "--dry-run");
  const file = path.join(P.claudeHome, "settings.json");
  let settings = {};
  if (fs.existsSync(file)) {
    try { settings = JSON.parse(fs.readFileSync(file, "utf8")); }
    catch (e) { console.error(`Cannot parse ${file} (${e.message}). Fix it first; nothing was changed.`); process.exit(1); }
  }
  const next = uninstall ? removeOurs(JSON.parse(JSON.stringify(settings))) : plan(settings, {
    vault: P.vault, autoMemory: L.flag(argv, "--auto-memory"), keepTranscripts: L.opt(argv, "--keep-transcripts"), shellForm: L.flag(argv, "--shell-form"),
  });
  if (dry) { console.log(JSON.stringify(next, null, 2)); console.log("\n(dry run: nothing written)"); return; }
  fs.mkdirSync(P.claudeHome, { recursive: true });
  if (fs.existsSync(file)) {
    const bak = `${file}.bak-${new Date().toISOString().replace(/[:.]/g, "-")}`;
    fs.copyFileSync(file, bak);
    console.log(`backup: ${bak}`);
  }
  fs.writeFileSync(file, JSON.stringify(next, null, 2) + "\n");
  if (uninstall) {
    console.log(`Removed Hippocampus hooks from ${file}. The skill folders and your vault were left in place.`);
    console.log(`To remove the skills too, delete ${path.join(P.claudeHome, "skills", "brain")} and ${path.join(P.claudeHome, "skills", "brain-review")}. Your vault is yours: nothing in it was touched.`);
    return;
  }
  const skills = copySkill(P.claudeHome, false);
  if (L.flag(argv, "--prompt-hint")) {
    let c = {};
    try { c = JSON.parse(fs.readFileSync(P.config, "utf8")); } catch {}
    c.promptHint = { ...(c.promptHint || {}), enabled: true };
    fs.writeFileSync(P.config, JSON.stringify(c, null, 2) + "\n");
  }
  console.log(`Hooks added to ${file} (SessionStart, SessionEnd, PreCompact, UserPromptSubmit, PreToolUse with the read guard, PostToolUse, PostToolUseFailure).`);
  console.log(`Skills installed: ${skills.join(", ")} (use /brain in Claude Code).`);
  if (!fs.existsSync(P.vault)) console.log(`Vault not found at ${P.vault}: run "hippo init" first.`);
  console.log(`\nOptional, after you review it: add these lines to ~/.claude/CLAUDE.md so every session knows the vault exists:\n
## Memory (Hippocampus)
- Long-term knowledge lives in ${P.vault} (wiki, episodes, open loops). Use the /brain skill to query, ingest, recall or review.
- A memory is a claim about the past: verify it against the current code or site before asserting it.\n`);
  console.log("Restart Claude Code so the hooks load.");
  if (doctor && fs.existsSync(P.vault)) { console.log("\nChecking the set-up (hippo doctor):"); require("./doctor").run(argv); }
}
module.exports = { plan, removeOurs, ourHooks, skillFiles, run };
if (require.main === module) run(process.argv.slice(2), { uninstall: process.argv.includes("--uninstall") });
