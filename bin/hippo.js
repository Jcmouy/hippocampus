#!/usr/bin/env node
// Hippocampus CLI. Every command accepts --vault <dir> (default: HIPPO_HOME or ~/brain).
"use strict";
const COMMANDS = {
  init: "create a vault from the template, add the hooks (unless the plugin brings them) and check the set-up",
  install: "add hooks and the brain and brain-review skills to Claude Code, then check the set-up",
  uninstall: "remove the hooks (your vault is not touched)",
  doctor: "check the installation; --report writes it to .doctor-report.txt",
  cue: "print the session-start cue",
  find: "search the wiki and past sessions, in English or Spanish, typos too: hippo find <terms>",
  recall: "search past sessions: hippo recall <terms> [--project name] [--repo path]",
  lint: "structural + security lint of the vault",
  scan: "secret / hidden-text scan of any folder",
  sleep: "consolidate sessions: --session <id> | --catchup [--retry] [--dry-run]",
  candidates: "review queue: list [--expired] | tidy | quick [--max N] | show <id> | accept <id>... | reject <id>... | done | expire | undo <id> | auto [--dry-run] | stats",
  conflicts: "find pages that give different values for the same fact (model-free)",
  loop: "list, add or change open loops: loop list [words] [--project P] [--limit N] [--waiting] [--json] | loop next [--project P] [--quick] [--skip <words>] | loop small <words> [--off] | loop add \"<text>\" [--project P] [--due day] [--when word] [--every week] [--after day] [--waiting-on who] [--needs \"words\"] [--small] [--force] | loop close|drop|snooze|due|reopen <words> [--day YYYY-MM-DD | --days N] | loop wait <words> --on who | --off | loop archive [--days N] [--apply]",
  decay: "report pages to re-verify or archive (and old or overdue open loops); --apply / --restore <page>",
  split: "split a long page into a short hub and parts: split [<page> [--keep \"A,B\"] [--own \"C\"] [--apply]]",
  weekly: "the weekly check, built in the background once a week: weekly [--run] | weekly done",
  batch: "the routine to-do fixes of the weekly check, approved with one yes: batch | batch --apply [--check code] [--skip 2,5] | batch --undo [<number> | --force]",
  metrics: "health of the memory system; --unused lists the background features that did nothing in 30 days",
  words: "search words learned from your messages: words | words --proven (the ones worth keeping as page aliases)",
  bench: "token meter over the golden questions (free); --live asks the small model; --key \"<question start>\" <page> points a question at another page",
  errors: "known errors and their fixes: list | add <error> --fix <fix> | match <text> | check",
  deadends: "approaches tried that did not hold: list | add <tried> --why <why> [--project <name>] | match <text> | check",
  pack: "share lessons: export [--out file] | import <file> (into the review queue)",
  map: "write an HTML map of the wiki's pages and links: [--out file]",
  mcp: "run the MCP server (stdio; read-only unless mcp.editLoops is on)",
  connect: "use this vault from Codex, Cursor, VS Code, Gemini CLI or Claude Desktop: connect <client>",
  workmap: "what keeps coming back across sessions (clients, projects, cases) and the pages made for it",
  calendar: "write calendar.ics with the open to-dos that have a due day (also done after each sleep run)",
  backup: "the daily copy of the notes, made by itself once there is enough to lose: backup | backup --now",
};
// The few commands a new user needs; the rest are listed after them.
const START = ["init", "install", "doctor", "find", "recall", "candidates", "connect"];
const [cmd, ...rest] = process.argv.slice(2);
if (cmd === "--version" || cmd === "-v" || cmd === "version") { console.log(require("../package.json").version); process.exit(0); }
if (!cmd || cmd === "help" || cmd === "--help" || !Object.prototype.hasOwnProperty.call(COMMANDS, cmd)) { // not "constructor" and the like
  const line = (k) => `  ${k.padEnd(11)} ${COMMANDS[k]}`;
  const more = Object.keys(COMMANDS).filter((k) => !START.includes(k));
  console.log(`hippo <command> [--vault dir]   (hippo --version prints the version)\n\nGetting started (day to day, you talk to Claude: "/brain ..."):\n${START.map(line).join("\n")}\n\nEverything else:\n${more.map(line).join("\n")}\n\nFull reference: https://github.com/Jcmouy/hippocampus/blob/main/docs/reference.md`);
  process.exit(cmd && cmd !== "help" && cmd !== "--help" ? 2 : 0);
}
// An option that takes a value but got none (at the end, or followed by another --option) stops with one line instead
// of being ignored: "hippo decay --apply" with no page would otherwise only print the report.
const VALUED = ["--apply", "--restore", "--project", "--repo", "--out", "--tag", "--status", "--max", "--days", "--day", "--due", "--when", "--every", "--after", "--fix", "--why", "--limit", "--on", "--waiting-on", "--needs",
  "--note", "--page", "--check", "--trigger", "--session", "--transcript", "--cwd", "--keep-transcripts", "--extra-pattern", "--keep", "--own"];
// In split, batch and loop archive, --apply is a plain switch (split's page is the first argument).
const valued = cmd === "split" || cmd === "batch" || (cmd === "loop" && rest.includes("archive")) ? VALUED.filter((a) => a !== "--apply") : VALUED;
const missing = rest.find((a, i) => valued.includes(a) && (rest[i + 1] === undefined || /^--[a-z][\w-]*$/i.test(rest[i + 1])));
if (missing) { console.error(`hippo ${cmd}: ${missing} needs a value (see hippo help)`); process.exit(2); }
// Commands that read or write a vault stop with one clear line when there is none, instead of printing empty results
// (or creating stray files). Hooks call src/ directly and stay silent.
const NO_VAULT_NEEDED = ["init", "install", "uninstall", "doctor", "scan", "connect", "mcp", "recall"];
if (!NO_VAULT_NEEDED.includes(cmd)) {
  const L = require("../src/lib");
  let P;
  try { P = L.paths(L.vaultDir(rest)); } catch (e) { console.error(e.message); process.exit(2); }
  if (!require("fs").existsSync(P.wiki)) { console.error(`No vault at ${P.vault}: run hippo init first (or pass --vault <dir>).`); process.exit(1); }
}
try {
  if (cmd === "uninstall") require("../src/install").run(rest, { uninstall: true });
  else require(`../src/${cmd}`).run(rest);
} catch (e) {
  if (/^--vault needs/.test(e.message)) { console.error(e.message); process.exit(2); }
  // A file problem (a path that is a folder, a missing folder, no permission) is the user's to fix: one line, no stack.
  if (/^E(EXIST|ISDIR|NOTDIR|NOENT|ACCES|PERM|ROFS|NOSPC)$/.test(e.code || "")) { console.error(`hippo ${cmd}: ${e.message}`); process.exit(1); }
  throw e;
}
