// Health check of the installation: node, vault, hooks, skill, lint, always-loaded token cost.
"use strict";
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const L = require("./lib");

function run(argv) {
  const P = L.paths(L.vaultDir(argv));
  const ok = (b, m, fix) => console.log(`${b ? "ok  " : "FIX "} ${m}${!b && fix ? `\n       -> ${fix}` : ""}`);
  const major = +process.versions.node.split(".")[0];
  ok(major >= 18, `node ${process.versions.node} (needs 18+)`, "install Node.js 18 or newer");
  ok(fs.existsSync(path.join(P.vault, "wiki", "index.md")), `vault at ${P.vault}`, `hippo init "${P.vault}"`);
  let settings = {};
  try { settings = JSON.parse(fs.readFileSync(path.join(P.claudeHome, "settings.json"), "utf8")); } catch {}
  const hooks = JSON.stringify(settings.hooks || {});
  for (const h of ["session-start.js", "session-end.js", "pre-compact.js"]) ok(hooks.includes(h), `hook ${h} registered`, "hippo install");
  const m = hooks.match(/"--vault","([^"]+)"|--vault \\"([^\\"]+)\\"/);
  if (m) ok(path.resolve(JSON.parse(`"${m[1] || m[2]}"`)) === P.vault, `hooks point at this vault`, "re-run hippo install with the right --vault");
  ok(fs.existsSync(path.join(P.claudeHome, "skills", "brain", "SKILL.md")), "skill /brain installed", "hippo install");
  const claude = cp.spawnSync(process.platform === "win32" ? "claude.exe" : "claude", ["--version"], { encoding: "utf8" });
  ok(claude.status === 0 || !!process.env.CLAUDE_BIN, `claude CLI reachable for the sleep job${claude.stdout ? " (" + claude.stdout.trim() + ")" : ""}`, "put claude on PATH or set CLAUDE_BIN");
  if (fs.existsSync(P.wiki)) {
    const r = require("./lint").lint(P);
    ok(!r.errors.length, `lint: ${r.errors.length} error(s), ${r.warnings.length} warning(s)`, "hippo lint");
  }
  const cue = require("./cue").build(P, process.cwd());
  console.log(`info session-start cue ~${L.tokensEst(cue)} tokens (budget ${L.config(P).cue.maxTokens}); prompt hints ${L.config(P).promptHint.enabled ? "on" : "off"}`);
}
module.exports = { run };
if (require.main === module) run(process.argv.slice(2));
