// Secret / hidden-text scan of any folder (for CI, pre-commit, or before you publish a vault or repo).
// Usage: hippo scan [dir] [--extra-pattern <regex>]...   Exit 1 if a possible secret is found.
"use strict";
const fs = require("fs");
const path = require("path");
const L = require("./lib");

const SKIP_DIRS = new Set([".git", "node_modules", ".obsidian"]);
const TEXT = /\.(md|txt|js|cjs|mjs|ts|json|jsonl|ya?ml|toml|ps1|sh|bat|cmd|py|html|css|env|ini|cfg)$|^\.[a-z]+rc$|^[^.]+$/i;

function files(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) files(p, out);
    else if (e.isFile() && TEXT.test(e.name) && fs.statSync(p).size < 2e6) out.push(p);
  }
  return out;
}
function scan(dir, extra = []) {
  const found = [];
  /** @type {Array<[RegExp, string]>} */
  const patterns = [...L.SECRET_PATTERNS, ...extra.map((s) => /** @type {[RegExp, string]} */ ([new RegExp(s, "i"), `custom pattern ${s}`]))];
  for (const f of files(dir)) {
    const lines = L.stripBom(fs.readFileSync(f, "utf8")).split(/\r?\n/); // a leading BOM from a Windows editor is not hidden text
    lines.forEach((line, i) => {
      if (/hippo-scan:\s*allow/.test(line)) return; // explicit, reviewable exception (e.g. a test fixture)
      for (const [re, name] of patterns) if (re.test(line)) found.push({ file: path.relative(dir, f).replace(/\\/g, "/"), line: i + 1, what: name });
      if (L.INVISIBLE_TEST.test(line)) found.push({ file: path.relative(dir, f).replace(/\\/g, "/"), line: i + 1, what: "invisible/bidi Unicode" });
    });
  }
  return found;
}
function run(argv) {
  const dir = path.resolve(L.positional(argv, ["--extra-pattern"])[0] || ".");
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) { console.error(`scan: no folder at ${dir}`); process.exit(2); }
  const extra = argv.flatMap((a, i) => (a === "--extra-pattern" ? [argv[i + 1]] : [])).filter(Boolean);
  const found = scan(dir, extra);
  for (const x of found) console.log(`${x.file}:${x.line}  ${x.what}`);
  console.log(`scan: ${found.length} finding(s) in ${dir}`);
  process.exitCode = found.length ? 1 : 0;
}
module.exports = { scan, run };
if (require.main === module) run(process.argv.slice(2));
