#!/usr/bin/env node
// Hippocampus CLI. Every command accepts --vault <dir> (default: HIPPO_HOME or ~/brain).
"use strict";
const COMMANDS = {
  init: "create a vault from the template",
  install: "add hooks and the /brain skill to Claude Code",
  uninstall: "remove the hooks (your vault is not touched)",
  doctor: "check the installation",
  cue: "print the session-start cue",
  find: "search the wiki: hippo find <terms>",
  recall: "search past sessions: hippo recall <terms> [--repo path]",
  lint: "structural + security lint of the vault",
  scan: "secret / hidden-text scan of any folder",
  sleep: "consolidate sessions: --session <id> | --catchup [--dry-run]",
  candidates: "review queue: list | show | accept | reject | stats",
  decay: "report pages to re-verify or archive; --apply / --restore <page>",
  metrics: "health of the memory system",
  bench: "token meter over the golden questions (free); --live asks the small model",
  errors: "known errors and their fixes: list | add <error> --fix <fix> | match <text>",
  pack: "share lessons: export [--out file] | import <file> (into the review queue)",
  map: "write an HTML map of the wiki's pages and links: [--out file]",
  mcp: "run the read-only MCP server (stdio)",
};
const [cmd, ...rest] = process.argv.slice(2);
if (cmd === "--version" || cmd === "-v" || cmd === "version") { console.log(require("../package.json").version); process.exit(0); }
if (!cmd || cmd === "help" || cmd === "--help" || !COMMANDS[cmd]) {
  console.log(`hippo <command> [--vault dir]   (hippo --version prints the version)\n\n${Object.entries(COMMANDS).map(([k, v]) => `  ${k.padEnd(11)} ${v}`).join("\n")}`);
  process.exit(cmd && cmd !== "help" && cmd !== "--help" ? 2 : 0);
}
try {
  if (cmd === "uninstall") require("../src/install").run(rest, { uninstall: true });
  else require(`../src/${cmd}`).run(rest);
} catch (e) {
  if (/^--vault needs/.test(e.message)) { console.error(e.message); process.exit(2); }
  throw e;
}
