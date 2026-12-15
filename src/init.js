// Creates a new vault from the template (never overwrites existing files) and wires its git pre-commit hook.
// Usage: hippo init [dir]   (default: --vault, HIPPO_HOME or ~/brain)
"use strict";
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const L = require("./lib");

const TEMPLATE = path.join(__dirname, "..", "template");

function copyTree(src, dest, created = []) {
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name);
    const name = e.name === "gitignore" ? ".gitignore" : e.name === "gitattributes" ? ".gitattributes" : e.name;
    const d = path.join(dest, name);
    if (e.isDirectory()) { fs.mkdirSync(d, { recursive: true }); copyTree(s, d, created); }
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
  const created = copyTree(TEMPLATE, dir);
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
  return { created, gitNote };
}

function run(argv) {
  const pos = L.positional(argv);
  const dir = path.resolve(L.expandHome(pos[0] || L.vaultDir(argv)));
  const { created, gitNote } = init(dir);
  console.log(`vault: ${dir}\n${created.length} file(s) created (existing files were left alone).${gitNote ? "\n" + gitNote : ""}`);
  console.log(`Next: node "${path.join(__dirname, "..", "bin", "hippo.js")}" install --vault "${dir}"`);
}
module.exports = { init, run };
if (require.main === module) run(process.argv.slice(2));
