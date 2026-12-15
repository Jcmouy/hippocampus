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
module.exports = { readStdin, detached };
