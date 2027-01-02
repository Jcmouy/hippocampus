// Health check of the installation: node, vault, hooks, skill, lint, always-loaded token cost.
"use strict";
const fs = require("fs");
const path = require("path");
const L = require("./lib");

function run(argv) {
  const P = L.paths(L.vaultDir(argv));
  // --report (started in the background after an update): the same check, written to a file the next session start reads.
  if (L.flag(argv, "--report")) {
    const out = [], log = console.log;
    console.log = (...a) => { out.push(a.join(" ")); };
    try { check(P); } catch (e) { out.push(`FIX  doctor could not finish: ${String(/** @type {Error} */ (e).message).slice(0, 120)}`); } finally { console.log = log; }
    try { fs.writeFileSync(require("./update").reportFile(P), out.join("\n") + "\n"); } catch {}
    return;
  }
  check(P);
}
/** @param {ReturnType<typeof L.paths>} P */
function check(P) {
  const ok = (b, m, fix) => (console.log(`${b ? "ok  " : "FIX "} ${m}${!b && fix ? `\n       -> ${fix}` : ""}`), b);
  const major = +process.versions.node.split(".")[0];
  ok(major >= 22, `node ${process.versions.node} (needs 22+)`, "install Node.js 22 or newer (Node 18 and 20 are past end of life)");
  ok(fs.existsSync(path.join(P.vault, "wiki", "index.md")), `vault at ${P.vault}`, `hippo init "${P.vault}"`);
  const cfgErr = L.config(P).error;
  if (fs.existsSync(P.config)) ok(!cfgErr, `settings file .hippocampus.json${cfgErr ? ` does not parse: ${cfgErr}` : " reads fine"}`, "fix the JSON (a trailing comma is the usual cause); until then sleep does not run and the defaults apply");
  {
    const raw = L.config(P).sleep.language, lang = L.noteLanguage(raw);
    const fine = lang === "auto" ? /^\s*auto\s*$/i.test(String(raw)) || !String(raw).trim() : lang === String(raw).trim();
    ok(fine, `notes are written in: ${lang === "auto" ? "auto (the language you write in)" : lang}`, `"sleep.language" must be "auto" or a language name such as "Spanish" (got ${JSON.stringify(raw)}); until then "auto" applies`);
  }
  {
    const raw = L.config(P).user.name, name = L.userName(raw);
    if (String(raw == null ? "" : raw).trim()) ok(!!name, `Claude calls you: ${name}`, `"user.name" must be a name of letters, 40 characters at most (got ${JSON.stringify(String(raw).slice(0, 60))}); until then it is not used`);
    const rawA = L.config(P).user.about, about = L.userAbout(rawA);
    if (String(rawA == null ? "" : rawA).trim()) ok(!!about, `your work, as Claude sees it: ${about}`, `"user.about" must be one line of words, 120 characters at most, with no links or instructions (got ${JSON.stringify(String(rawA).slice(0, 60))}); until then it is not used`);
  }
  {
    const r = L.config(P).review, g = require("./autoaccept").gate(P);
    ok(typeof r.autoAccept === "boolean", `auto-accept of learned lessons: ${g.why}`, `"review.autoAccept" must be true or false (got ${JSON.stringify(r.autoAccept)}); until then it stays off`);
  }
  let settings = {};
  try { settings = JSON.parse(fs.readFileSync(path.join(P.claudeHome, "settings.json"), "utf8")); } catch {}
  const hooks = JSON.stringify(settings.hooks || {});
  const plugin = Object.entries(settings.enabledPlugins || {}).some(([k, v]) => /^hippocampus@/.test(k) && v) || !!process.env.CLAUDE_PLUGIN_ROOT;
  // Only hooks that point into Hippocampus count, the same test uninstall uses: a hook of the user's own that happens to
  // be called session-start.js is not ours, so it is neither a duplicate nor proof that ours is installed.
  const mine = require("./install").ourHooks(settings);
  const manual = ["session-start", "session-end", "pre-compact"].some((h) => mine.includes(h));
  if (plugin) {
    console.log("ok   installed as a Claude Code plugin (hooks and the brain skill come from the plugin)");
    ok(!manual, "no duplicate manual install", "hooks were also added by hippo install: run hippo uninstall so they don't run twice");
  } else {
    const has = (h) => mine.includes(h.replace(/\.js$/, ""));
    for (const h of ["session-start.js", "session-end.js", "pre-compact.js"]) ok(has(h), `hook ${h} registered`, "install the plugin (see README) or run hippo install");
    for (const h of ["pre-tool.js", "post-tool.js"]) ok(has(h), `hook ${h} registered`, "added in 0.4.0: re-run hippo install to get the mistake and known-error reminders");
    ok(has("prompt-hint.js"), "hook prompt-hint.js registered", "re-run hippo install to get reminders, dead ends and known-error fixes at your prompt");
    ok(has("read-guard.js"), "hook read-guard.js registered", "added in 0.7.0: re-run hippo install to stop re-reads of unchanged files");
    const m = hooks.match(/"--vault","((?:\\\\|[^"\\])+)"|--vault \\"((?:\\\\|[^"\\])+)\\"/);
    if (m) ok(path.resolve(JSON.parse(`"${m[1] || m[2]}"`)) === P.vault, `hooks point at this vault`, "re-run hippo install with the right --vault");
    // The skills are copies: after a git pull of Hippocampus they stay as they were until hippo install runs again.
    for (const s of require("./install").skillFiles(P.claudeHome)) {
      const have = (f) => { try { return fs.readFileSync(f.dest, "utf8"); } catch { return null; } };
      if (!ok(fs.existsSync(path.join(s.dest, "SKILL.md")), `skill ${s.name} installed`, "re-run hippo install")) continue;
      ok(s.files.every((f) => have(f) === f.text), `skill ${s.name} matches this version of Hippocampus`, "re-run hippo install (it changed since the last install, or was edited by hand)");
    }
    ok(/PowerShell/.test(hooks), "hooks also listen to the PowerShell tool", "added in 0.9.2: re-run hippo install so reminders show for PowerShell commands too");
  }
  {
    const S = require("./stale"), old = S.scan(P, process.cwd());
    ok(!old.length, old.length ? `instruction files name ${old.length} old command(s) that no longer exist:\n${old.map((x) => `       - ${S.label(x)}`).join("\n")}` : "instruction files (CLAUDE.md) name no old commands", "change those lines to the hippo command; Hippocampus never edits a CLAUDE.md itself");
  }
  {
    const errs = L.hookErrors(P, Date.now() - 7 * 864e5);
    const by = [...errs.reduce((m, x) => m.set(`${x.hook}: ${x.error}${x.at ? ` (${x.at})` : ""}`, (m.get(`${x.hook}: ${x.error}${x.at ? ` (${x.at})` : ""}`) || 0) + 1), new Map())];
    ok(!errs.length, errs.length ? `hooks failed ${errs.length} time(s) in the last 7 days:\n${by.slice(0, 5).map(([k, n]) => `       - ${n}x ${L.redact(k).slice(0, 160)}`).join("\n")}` : "no hook failed in the last 7 days", "update Hippocampus, then re-run; if it keeps failing, report the lines above (they hold no message text) at the project's GitHub issues");
  }
  {
    // The daily copy of the notes: failed, stopped, or leaving files out.
    const B = require("./backup"), h = B.health(P), b = require("./adapt").readState(P).backup || {};
    if (/failed|no daily copy since/.test(h)) ok(false, h.replace(/^Backup: /, "backup: "), "check that the copies folder can be written (backup.dir in .hippocampus.json), then hippo backup --now");
    else if (h) console.log(`note ${h.replace(/^Backup: /, "backup: ")}`);
    else if (b.last) console.log(`ok   daily copy of the notes: last on ${b.last} in ${B.dir(P)}`);
    else console.log(`info daily copy of the notes: ${B.why(P) || "none made yet (the first comes at a session start)"}`);
  }
  // Check the very model command, or claude, that sleep and bench will run, started the same way (no model call).
  const sl = require("./sleep");
  if (process.env.HIPPO_MODEL_CMD) {
    const cmd = process.env.HIPPO_MODEL_CMD;
    ok(sl.commandExists(cmd), `model command for the sleep job: ${cmd} (HIPPO_MODEL_CMD)`, "set HIPPO_MODEL_CMD to the command that asks your model, by full path or by a name on PATH (see docs/api.md)");
  } else {
    const bin = sl.claudeBin();
    const claude = sl.spawnClaude(bin, ["--version"], { timeout: 20000 });
    const ver = (claude.stdout || "").trim().split(/\r?\n/)[0];
    ok(claude.status === 0, `claude CLI reachable for the sleep job: ${bin}${ver ? " (" + ver + ")" : ""}`, process.env.CLAUDE_BIN ? `CLAUDE_BIN points at ${process.env.CLAUDE_BIN}, which did not run` : "install Claude Code, or set CLAUDE_BIN to the full path of claude (or HIPPO_MODEL_CMD for another model)");
  }
  if (fs.existsSync(P.wiki)) {
    const r = require("./lint").lint(P);
    ok(!r.errors.length, `lint: ${r.errors.length} error(s), ${r.warnings.length} warning(s)`, "hippo lint");
  }
  const cue = require("./cue").build(P, process.cwd());
  console.log(`info session-start cue ~${L.tokensEst(cue)} tokens (budget ${L.config(P).cue.maxTokens}); prompt hints ${L.config(P).promptHint.enabled ? "on" : "off"}`);
}
module.exports = { run };
if (require.main === module) run(process.argv.slice(2));
