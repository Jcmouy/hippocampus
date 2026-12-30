// Creates a new vault from the template (never overwrites existing files) and wires its git pre-commit hook.
// Usage: hippo init [dir] [--language <name>] [--name <what to call you>] [--about <one line on your work>] [--no-learning] [--no-install]   (default: --vault, HIPPO_HOME or ~/brain)
// Then it goes on by itself: hippo install (unless the plugin or an earlier install brings the hooks), then hippo doctor.
"use strict";
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const L = require("./lib");

const TEMPLATE = path.join(__dirname, "..", "template");
// A vault started in another language: its own versions of the sample pages, index, history and readme, copied before
// the template (which never overwrites), and the English sample pages they replace left out.
const LOCALES = { Spanish: path.join(__dirname, "..", "locale", "es") };
/** "Spanish", "spanish", "Espanol" (with or without the tilde), "es" and the like all name the Spanish locale. */
const localeKey = (lang) => (/^(spanish|espa(n|\u00f1)ol|castellano|es)$/i.test(String(lang || "").trim()) ? "Spanish" : "");
/** The section names the vault's CLAUDE.md gives in English, as notes in that language write them. */
const HEADINGS = { Spanish: { "## Counter-arguments & gaps": "## Contraargumentos y vac\u00edos", "## Contradictions": "## Contradicciones" } };

// keepWiki: the folder already has a wiki, so the template's sample pages are left out
// (they would not be in its index or golden questions, and lint would fail).
function copyTree(src, dest, created = [], keepWiki = false, skipped = [], root = TEMPLATE, leave = new Set()) {
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name);
    const rel = path.relative(root, s).split(path.sep).join("/");
    if (rel === "replaces.json" || leave.has(rel)) continue;
    const name = e.name === "gitignore" ? ".gitignore" : e.name === "gitattributes" ? ".gitattributes" : e.name;
    const d = path.join(dest, name);
    if (e.isDirectory()) { fs.mkdirSync(d, { recursive: true }); copyTree(s, d, created, keepWiki, skipped, root, leave); }
    else if (keepWiki && e.name.endsWith(".md") && e.name !== "log.md" && rel.split("/")[0] === "wiki") {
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

function init(dir, language = "") {
  fs.mkdirSync(dir, { recursive: true });
  const keepWiki = fs.existsSync(path.join(dir, "wiki", "index.md"));
  const skipped = [], created = [];
  const lang = language ? L.noteLanguage(language) : "", key = localeKey(lang), loc = LOCALES[key];
  let leave = new Set();
  if (loc && fs.existsSync(loc)) {
    try { leave = new Set(JSON.parse(fs.readFileSync(path.join(loc, "replaces.json"), "utf8"))); } catch {}
    copyTree(loc, dir, created, keepWiki, skipped, loc);
  }
  copyTree(TEMPLATE, dir, created, keepWiki, skipped, TEMPLATE, leave);
  // The rules for Claude stay in English (it reads them, the user does not), with one section saying which language
  // every page, heading and log line is written in, and how the section names above read in it.
  if (lang && lang !== "auto") {
    const cm = path.join(dir, "CLAUDE.md");
    try {
      const t = fs.readFileSync(cm, "utf8");
      if (created.includes(cm) && !/^## Notes language$/m.test(t)) {
        const h = HEADINGS[key] || {};
        const names = Object.entries(h).map(([en, x]) => `\`${en}\` is \`${x}\``).join(", ");
        fs.writeFileSync(cm, `${t.trimEnd()}\n\n## Notes language\nWrite every wiki page, heading, index line, log entry and to-do in ${lang}, whatever language this file is in. Page names stay kebab-case.${names ? ` Section names this file gives in English are written in ${lang}: ${names}.` : ""}\n`);
      }
    } catch {}
  }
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
  const pos = L.positional(argv, ["--language", "--name", "--about", "--keep-transcripts"]);
  const dir = path.resolve(L.expandHome(pos[0] || L.vaultDir(argv)));
  // "espanol" (with the tilde too), "es" and the like are saved as "Spanish", the name sleep and the vault's rules use.
  const given = L.opt(argv, "--language"), language = given && localeKey(given) ? localeKey(given) : given;
  if (L.flag(argv, "--language") && (!language || L.noteLanguage(language) !== language.trim() && !/^auto$/i.test(language.trim()))) {
    console.error(`--language needs a language name, such as Spanish or auto (got "${given}")`);
    process.exit(2);
  }
  const { created, skipped, gitNote } = init(dir, language || "");
  console.log(`vault: ${dir}\n${created.length} file(s) created (existing files were left alone).`
    + (skipped.length ? `\nthis folder already has a wiki, so the template's ${skipped.length} sample page(s) were not added` : "")
    + (gitNote ? "\n" + gitNote : ""));
  // The notes language, the name to be called, the line about their work and learning off go in a new .hippocampus.json; one that is already there is never
  // changed, so a choice made earlier stays, and the line to add is shown instead.
  const name = L.userName(L.opt(argv, "--name")), want = {};
  if (L.flag(argv, "--name") && !name) console.log(`--name was left out: it takes a name of letters, 40 characters at most (got "${L.opt(argv, "--name")}")`);
  if (language) want.sleep = { language: L.noteLanguage(language) };
  const about = L.userAbout(L.opt(argv, "--about"));
  if (L.flag(argv, "--about") && !about) console.log(`--about was left out: it takes one line of words, 120 characters at most, with no links or instructions`);
  if (name || about) want.user = { ...(name ? { name } : {}), ...(about ? { about } : {}) };
  if (L.flag(argv, "--no-learning")) want.sleep = { ...(want.sleep || {}), enabled: false };
  if (Object.keys(want).length) {
    const file = path.join(dir, ".hippocampus.json");
    if (!fs.existsSync(file)) {
      fs.writeFileSync(file, JSON.stringify(want, null, 2) + "\n");
      if (want.sleep && want.sleep.language) console.log(`notes will be written in: ${want.sleep.language} (saved in .hippocampus.json)`);
      if (name) console.log(`Claude will call you: ${name} (saved in .hippocampus.json)`);
      if (about) console.log(`your work, as Claude will see it: ${about} (saved in .hippocampus.json)`);
      if (want.sleep && want.sleep.enabled === false) console.log(`learning from sessions: off (saved in .hippocampus.json; "sleep": { "enabled": true } turns it on)`);
    } else console.log(`.hippocampus.json already exists, so it was left alone: set ${Object.entries(want).map(([k, v]) => `"${k}": ${JSON.stringify(v).replace(/":/g, "\": ")}`).join(" and ")} there yourself`);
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
