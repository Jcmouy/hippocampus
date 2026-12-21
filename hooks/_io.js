// Small helpers shared by the hook scripts. Hooks must never break a session: every failure is swallowed.
"use strict";
const fs = require("fs");
const path = require("path");
const cp = require("child_process");

function readStdin() {
  try { const t = fs.readFileSync(0, "utf8"); return t ? JSON.parse(t) : {}; } catch { return {}; }
}
/** Start a tool in the background and return at once (SessionEnd hooks get about 1.5 s in total). */
function detached(script, args) {
  try {
    cp.spawn(process.execPath, [path.join(__dirname, "..", "src", script), ...args], { detached: true, stdio: "ignore", windowsHide: true }).unref();
  } catch {}
}
/**
 * A hook that failed stays silent for the session, as it must, but leaves one line in the vault's .hook-errors.jsonl
 * (local, git-ignored, last 200 kept): which hook, when, and the error's first line, never its input. The next session
 * start says once that hooks failed, and hippo doctor lists them.
 */
function failed(hook, e) {
  try {
    const L = require("../src/lib");
    const P = L.paths(L.vaultDir(process.argv.slice(2)));
    if (!fs.existsSync(P.vault)) return;
    const f = path.join(P.vault, ".hook-errors.jsonl");
    const err = /** @type {Error} */ (e || new Error("unknown"));
    const where = (String(err.stack || "").split("\n").find((l) => /[\\/](src|hooks)[\\/][\w.-]+\.js:\d+/.test(l)) || "").match(/([\w.-]+\.js:\d+)/);
    const line = { ts: new Date().toISOString(), hook, error: L.redact(String(err.message || err).split(/\r?\n/)[0]).slice(0, 160), at: where ? where[1] : "" };
    const first = !fs.existsSync(f);
    fs.appendFileSync(f, JSON.stringify(line) + "\n");
    const gi = path.join(P.vault, ".gitignore");
    if (first && fs.existsSync(gi) && !/^\.hook-errors\.jsonl$/m.test(fs.readFileSync(gi, "utf8"))) { const g = fs.readFileSync(gi, "utf8"); fs.writeFileSync(gi, g + (g.endsWith("\n") || !g ? "" : "\n") + ".hook-errors.jsonl\n"); }
    const all = fs.readFileSync(f, "utf8").split("\n").filter(Boolean);
    if (all.length > 300) fs.writeFileSync(f, all.slice(-200).join("\n") + "\n");
  } catch {}
}
module.exports = { readStdin, detached, failed };
