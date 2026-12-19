// What follows a step: the checks one command runs by itself once it has changed something, so the next step does not
// wait for another command. Model-free and read-only: nothing here edits a file.
//  - pages(P, names): lint and conflicts for the pages a command just wrote (accepting a page, a split), each problem
//    named with its page, so it is fixed now rather than found by the weekly lint.
//  - pluginInstalled(P, cwd): whether Hippocampus runs as a Claude Code plugin, so init does not add hooks twice.
"use strict";
const fs = require("fs");
const path = require("path");
const L = require("./lib");

/**
 * Checks the named wiki pages: lint lines about their files and possible contradictions with other pages.
 * @param {any} P
 * @param {string[]} names
 * @returns {{ missing: string[], problems: string[] }}
 */
function check(P, names) {
  const files = new Map();
  for (const f of L.wikiPages(P)) files.set(path.basename(f, ".md"), path.relative(P.vault, f).replace(/\\/g, "/"));
  const want = [...new Set(names.map((n) => String(n || "").trim().replace(/^\[\[|\]\]$/g, "")).filter(Boolean))];
  const missing = want.filter((n) => !files.has(n));
  const rels = new Set(want.filter((n) => files.has(n)).map((n) => files.get(n)));
  const problems = [];
  if (!rels.size) return { missing, problems };
  const r = require("./lint").lint(P);
  for (const line of [...r.errors, ...r.warnings]) {
    const m = line.match(/^(?:ERROR|WARN)\s+([^:]+):/);
    if (m && rels.has(m[1])) problems.push(line);
  }
  const mine = new Set([...rels].map((f) => path.basename(f, ".md")));
  for (const c of require("./conflicts").find(P)) {
    if (!c.claims.some((x) => mine.has(x.page))) continue;
    problems.push(`CONFLICT ${c.subject} / ${c.attribute}: ${c.claims.map((x) => `${x.value} in ${x.file}:${x.line}`).join(" vs ")}`);
  }
  return { missing, problems };
}

/** The check as lines to print after a command, or "" when there is nothing to check. */
function report(P, names) {
  const { missing, problems } = check(P, names);
  const shown = [...new Set(names)].filter((n) => !missing.includes(n));
  const out = [];
  if (shown.length) out.push(problems.length
    ? `Checked ${shown.map((n) => `[[${n}]]`).join(", ")}: ${problems.length} thing(s) to fix before committing:\n${problems.map((p) => "  " + p).join("\n")}`
    : `Checked ${shown.map((n) => `[[${n}]]`).join(", ")}: lint and contradictions found nothing to fix.`);
  if (missing.length) out.push(`Not in the wiki yet, so not checked: ${missing.map((n) => `[[${n}]]`).join(", ")} (draft the page; the weekly lint checks it after).`);
  return out.join("\n");
}

/** True when Hippocampus is enabled as a Claude Code plugin in the user's or this folder's settings. */
function pluginInstalled(P, cwd = process.cwd()) {
  if (process.env.CLAUDE_PLUGIN_ROOT) return true;
  const files = [path.join(P.claudeHome, "settings.json"), path.join(cwd, ".claude", "settings.json"), path.join(cwd, ".claude", "settings.local.json")];
  for (const f of files) {
    try {
      const s = JSON.parse(L.stripBom(fs.readFileSync(f, "utf8")));
      if (Object.entries(s.enabledPlugins || {}).some(([k, v]) => /^hippocampus@/.test(k) && v)) return true;
    } catch {}
  }
  try { if (/"hippocampus@/.test(fs.readFileSync(path.join(P.claudeHome, "plugins", "installed_plugins.json"), "utf8"))) return true; } catch {}
  return false;
}

/** True when Hippocampus hooks were already added to the user's settings by hippo install. */
function hooksInstalled(P) {
  try { return /session-start\.js/.test(JSON.stringify(JSON.parse(L.stripBom(fs.readFileSync(path.join(P.claudeHome, "settings.json"), "utf8"))).hooks || {})); } catch { return false; }
}

module.exports = { check, report, pluginInstalled, hooksInstalled };
