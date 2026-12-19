// Creates a new vault from the template (never overwrites existing files) and wires its git pre-commit hook.
// Usage: hippo init [dir] [--language <name>] [--no-install]   (default: --vault, HIPPO_HOME or ~/brain)
// Then it goes on by itself: hippo install (unless the plugin or an earlier install brings the hooks), then hippo doctor.
"use strict";
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const L = require("./lib");

const TEMPLATE = path.join(__dirname, "..", "template");

// keepWiki: the folder already has a wiki, so the template's sample pages are left out
// (they would not be in its index or golden questions, and lint would fail).
function copyTree(src, dest, created = [], keepWiki = false, skipped = []) {
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name);
    const name = e.name === "gitignore" ? ".gitignore" : e.name === "gitattributes" ? ".gitattributes" : e.name;
    const d = path.join(dest, name);
    if (e.isDirectory()) { fs.mkdirSync(d, { recursive: true }); copyTree(s, d, created, keepWiki, skipped); }
    else if (keepWiki && e.name.endsWith(".md") && e.name !== "log.md" && path.relative(TEMPLATE, s).split(path.sep)[0] === "wiki") {
      if (!fs.existsSync(d)) skipped.push(d);
    }
    else if (!fs.existsSync(d)) {
      const cli = path.join(__dirname, "..", "bin", "hippo.js").replace(/\\/g, "/");
      const t = fs.readFileSync(s, "utf8").replace(/\{\{TODAY\}\}/g, L.today()).replace(/\{\{HIPPO_CLI\}\}/g, cli);
      fs.writeFileSync(d, t);
      created.push(d);
    }
  }
  return created;
}

function init(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const keepWiki = fs.existsSync(path.join(dir, "wiki", "index.md"));
  const skipped = [];
  const created = copyTree(TEMPLATE, dir, [], keepWiki, skipped);
  const git = (args) => cp.spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" });
  let gitNote = "";
  if (!fs.existsSync(path.join(dir, ".git"))) {
    const r = git(["init", "-q"]);
    gitNote = r.status === 0 ? "git repository initialised" : "git not found: install git to version the vault";
  }
  if (fs.existsSync(path.join(dir, ".git"))) {
    const cur = (git(["config", "--get", "core.hooksPath"]).stdout || "").trim();
    try { fs.chmodSync(path.join(dir, "githooks", "pre-commit"), 0o755); } catch {}
    if (!cur || cur === "githooks") {
      git(["config", "core.hooksPath", "githooks"]);
      gitNote = (gitNote ? gitNote + "; " : "") + "pre-commit hook enabled (raw/ immutable, lint and secret scan)";
    } else gitNote = (gitNote ? gitNote + "; " : "") + `your git hooks folder (${cur}) was kept; to use ours run: git -C "${dir}" config core.hooksPath githooks`;
  }
  return { created, skipped, gitNote };
}

function run(argv) {
  const pos = L.positional(argv, ["--language", "--keep-transcripts"]);
  const dir = path.resolve(L.expandHome(pos[0] || L.vaultDir(argv)));
  const language = L.opt(argv, "--language");
  if (L.flag(argv, "--language") && (!language || L.noteLanguage(language) !== language.trim() && !/^auto$/i.test(language.trim()))) {
    console.error(`--language needs a language name, such as Spanish or auto (got "${language}")`);
    process.exit(2);
  }
  const { created, skipped, gitNote } = init(dir);
  console.log(`vault: ${dir}\n${created.length} file(s) created (existing files were left alone).`
    + (skipped.length ? `\nthis folder already has a wiki, so the template's ${skipped.length} sample page(s) were not added` : "")
    + (gitNote ? "\n" + gitNote : ""));
  if (language) {
    const file = path.join(dir, ".hippocampus.json");
    if (!fs.existsSync(file)) {
      fs.writeFileSync(file, JSON.stringify({ sleep: { language: L.noteLanguage(language) } }, null, 2) + "\n");
      console.log(`notes will be written in: ${L.noteLanguage(language)} (saved in .hippocampus.json)`);
    } else console.log(`.hippocampus.json already exists, so it was left alone: set "sleep": { "language": "${L.noteLanguage(language)}" } there yourself`);
  }
  // Set-up goes on by itself: the hooks (unless the plugin or an earlier install already brings them), then the check.
  const A = require("./after"), P = L.paths(dir), v = ["--vault", dir];
  const pass = ["--auto-memory", "--prompt-hint", "--shell-form"].filter((f) => L.flag(argv, f));
  if (L.opt(argv, "--keep-transcripts")) pass.push("--keep-transcripts", L.opt(argv, "--keep-transcripts"));
  const why = L.flag(argv, "--no-install") ? "--no-install" : A.pluginInstalled(P) ? "the Claude Code plugin already brings the hooks" : A.hooksInstalled(P) ? "hippo install already added the hooks" : "";
  if (why) console.log(`\nHooks: not added (${why}).`);
  else { console.log("\nAdding the hooks and skills (hippo install):"); require("./install").run([...v, ...pass], { doctor: false }); }
  console.log("\nChecking the set-up (hippo doctor):");
  require("./doctor").run(v);
}
module.exports = { init, run };
if (require.main === module) run(process.argv.slice(2));
