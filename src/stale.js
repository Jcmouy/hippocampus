// Old commands in instruction files. Before the plugin, a vault ran its own scripts (node tools/wiki-find.js and the
// like); a CLAUDE.md that still names them sends every session to a file that is gone. This only reads: changing a
// CLAUDE.md is the user's call, so it names the line and the hippo command that replaces it.
"use strict";
const fs = require("fs");
const path = require("path");
const L = require("./lib");

/** The hippo commands an old script name can stand for (kept in step with bin/hippo.js by a test). */
const COMMANDS = ["init", "install", "uninstall", "doctor", "cue", "find", "recall", "lint", "scan", "sleep", "candidates", "conflicts", "loop", "decay", "split", "weekly", "batch", "metrics", "words", "bench", "errors", "deadends", "pack", "map", "mcp", "connect", "workmap", "calendar", "backup"];

/** The hippo command for an old script name ("wiki-find" -> "find", "recall" -> "recall"), or "". */
function commandFor(name) {
  const n = String(name).toLowerCase().replace(/^(wiki|brain|hippo|cortex)-/, "");
  return COMMANDS.includes(n) ? n : "";
}

/** The instruction files a session here reads: the global one, the vault's and the project's. */
function files(P, cwd) {
  const out = [path.join(P.claudeHome, "CLAUDE.md"), path.join(P.vault, "CLAUDE.md")];
  if (cwd) out.push(path.join(cwd, "CLAUDE.md"), path.join(cwd, ".claude", "CLAUDE.md"));
  const seen = new Set();
  return out.filter((f) => { const k = L.norm(path.resolve(f)); if (seen.has(k)) return false; seen.add(k); return true; });
}

// A path that ends in tools/<name>.js, written with / or \, after a space, a quote, a backtick or a bracket.
const SCRIPT_RE = /(?:^|[\s`"'(\[=])((?:~|\$HOME|%USERPROFILE%|[A-Za-z]:)?(?:[\w.~:$%\\/-]*[\\/])?tools[\\/]([\w-]+)\.js)(?![\w.])/g;

/** Where a script path points, read from the file that names it (null when it can't be told, such as a variable). */
function resolve(p, file) {
  let s = String(p).replace(/^\$HOME(?=[\\/])|^%USERPROFILE%(?=[\\/])/i, "~");
  if (/[$%]/.test(s)) return null;
  s = L.expandHome(s);
  if (/^[A-Za-z]:/.test(s) && process.platform !== "win32") return null;
  return path.isAbsolute(s) ? s : path.resolve(path.dirname(file), s);
}

/** Each line of a file that names a script that is gone and has a hippo command in its place. */
function scanFile(file) {
  let text;
  try { text = fs.readFileSync(file, "utf8"); } catch { return []; }
  const found = [];
  text.split(/\r?\n/).forEach((line, i) => {
    for (const m of line.matchAll(SCRIPT_RE)) {
      const cmd = commandFor(m[2]);
      if (!cmd) continue;
      const where = resolve(m[1], file);
      if (!where || fs.existsSync(where)) continue;
      found.push({ file, line: i + 1, script: m[1], cmd: `hippo ${cmd}` });
    }
  });
  return found;
}

/** Every old command named in the instruction files of a session here. */
function scan(P, cwd) {
  return files(P, cwd).flatMap(scanFile);
}

/** A file's path as the user knows it: ~ for the home folder. */
function show(file) {
  const home = require("os").homedir();
  return L.norm(file).startsWith(L.norm(home) + "/") ? "~" + file.slice(home.length).replace(/\\/g, "/") : file;
}

const label = (x) => `${show(x.file)} line ${x.line}: ${x.script} no longer exists, ${x.cmd} replaces it`;

/** The cue's one line, or "" when no instruction file names an old command. */
function cueLine(P, cwd) {
  const all = scan(P, cwd);
  if (!all.length) return "";
  return `Old command in an instruction file: ${label(all[0])}${all.length > 1 ? ` (+${all.length - 1} more; hippo doctor lists them)` : ""}. Use the hippo command meanwhile, and ask the user once whether to change the line; never edit it without their yes`;
}

module.exports = { scan, scanFile, files, commandFor, cueLine, label, show, COMMANDS };
