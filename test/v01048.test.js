"use strict";
// 0.10.48: from real use. doctor took a user's own hook named session-start.js for one of Hippocampus's, so with the
// plugin it warned of a duplicate manual install, and without it counted a hook that is not ours as installed. It now
// uses the same test as uninstall: the hook's path points into Hippocampus.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const { freshVault, tmp, ROOT } = require("./helpers");

const own = { SessionStart: [{ hooks: [{ type: "command", command: "node ~/.claude/hooks/session-start.js" }] }] };
function doctor(settings) {
  const home = tmp(), cfg = path.join(home, ".claude"), v = freshVault();
  fs.mkdirSync(cfg, { recursive: true });
  fs.writeFileSync(path.join(cfg, "settings.json"), JSON.stringify(settings));
  return cp.spawnSync(process.execPath, [path.join(ROOT, "bin", "hippo.js"), "doctor", "--vault", v], { encoding: "utf8",
    env: { ...process.env, HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: cfg, CLAUDE_BIN: "/nonexistent/claude", CLAUDE_PLUGIN_ROOT: "" } }).stdout;
}

test("with the plugin, the user's own session-start.js hook is not a duplicate install", () => {
  const out = doctor({ enabledPlugins: { "hippocampus@hippocampus": true }, hooks: own });
  assert.match(out, /^ok\s+no duplicate manual install/m);
  assert.doesNotMatch(out, /hippo uninstall/);
});

test("with the plugin, hooks that point into Hippocampus are still named as a duplicate", () => {
  const ours = { SessionStart: [{ hooks: [{ type: "command", command: process.execPath, args: [path.join(ROOT, "hooks", "session-start.js"), "--vault", "/v"] }] }] };
  assert.match(doctor({ enabledPlugins: { "hippocampus@hippocampus": true }, hooks: ours }), /^FIX\s+no duplicate manual install/m);
});

test("without the plugin, a hook of the user's own does not count as Hippocampus installed", () => {
  assert.match(doctor({ hooks: own }), /^FIX\s+hook session-start\.js registered/m);
  assert.deepStrictEqual(require("../src/install").ourHooks({ hooks: own }), []);
});
