"use strict";
// 0.10.58: a guided installer for macOS, the same questions and steps as the Windows one. It runs here against stand-in
// programs (uname, curl, Claude Code, hdiutil, osacompile...) in a bin folder of their own, so no network is used and
// nothing outside a temporary home is touched.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const { ROOT, tmp } = require("./helpers");

const SCRIPT = path.join(ROOT, "scripts", "install-mac.sh");
const unix = process.platform !== "win32" && !cp.spawnSync("bash", ["-c", "command -v sha256sum"]).status;
const VER = "v26.15.1";

function sandbox({ node = false, claude = false, plugin = false, obsidian = false, darwin = true, badSum = false } = {}) {
  const home = tmp("hippo-mac-"), bin = path.join(home, ".fakebin"), fake = path.join(home, ".fake");
  fs.mkdirSync(bin, { recursive: true }); fs.mkdirSync(fake, { recursive: true });
  // Only these real tools, so a node or claude elsewhere on this computer is not seen.
  for (const t of ["bash", "sh", "env", "sed", "grep", "tr", "wc", "tar", "gzip", "cut", "mktemp", "tee", "cp", "mv", "rm", "mkdir", "ln", "cat", "dirname", "sleep", "git", "touch", "head", "chmod", "sha256sum", "ls"]) {
    const w = cp.spawnSync("bash", ["-c", `command -v ${t}`], { encoding: "utf8", env: { PATH: "/usr/local/bin:/usr/bin:/bin" } }).stdout.trim();
    if (w) fs.symlinkSync(w, path.join(bin, t));
  }
  const sh = (name, body) => { fs.writeFileSync(path.join(bin, name), `#!/bin/bash\n${body}\n`); fs.chmodSync(path.join(bin, name), 0o755); };
  if (darwin) sh("uname", '[ "$1" = -m ] && echo arm64 || echo Darwin');
  sh("xcode-select", 'exit 0');
  sh("pgrep", 'exit 1');
  sh("shasum", 'sha256sum "$3"');
  sh("hdiutil", `echo "hdiutil $*" >>"${fake}/calls.log"; if [ "$1" = attach ]; then mkdir -p "$6/Obsidian.app/Contents"; fi`);
  sh("osacompile", 'mkdir -p "$2/Contents/Resources" && cp "$3" "$2/Contents/Resources/script.applescript"');
  sh("curl", `out=""; url=""
while [ $# -gt 0 ]; do case "$1" in -o) out="$2"; shift 2 ;; -*) shift ;; *) url="$1"; shift ;; esac; done
case "$url" in
  https://nodejs.org/dist/index.json) f=index.json ;;
  https://nodejs.org/dist/${VER}/SHASUMS256.txt) f=SHASUMS256.txt ;;
  https://nodejs.org/dist/${VER}/node-${VER}-darwin-arm64.tar.gz) f=node.tar.gz ;;
  https://claude.ai/install.sh) f=claude-install.sh ;;
  https://api.github.com/repos/obsidianmd/obsidian-releases/releases/latest) f=obsidian.json ;;
  https://github.com/obsidianmd/obsidian-releases/releases/download/*) f=obsidian.dmg ;;
  *) echo "unexpected url $url" >&2; exit 22 ;;
esac
echo "curl $url" >>"${fake}/calls.log"
if [ -n "$out" ]; then cp "${fake}/$f" "$out"; else cat "${fake}/$f"; fi`);
  // Node.js as nodejs.org would serve it: an index naming the LTS, a tarball whose node runs the node of this test.
  fs.writeFileSync(path.join(fake, "index.json"), `[\n{"version":"v27.0.0","lts":false},\n{"version":"${VER}","date":"2026-12-17","lts":"Krypton"},\n{"version":"v26.15.0","lts":"Krypton"}\n]\n`);
  const nd = path.join(fake, "pkg", `node-${VER}-darwin-arm64`, "bin");
  fs.mkdirSync(nd, { recursive: true });
  for (const b of ["node", "npm", "npx"]) { fs.writeFileSync(path.join(nd, b), `#!/bin/bash\nexec "${process.execPath}" "$@"\n`); fs.chmodSync(path.join(nd, b), 0o755); }
  cp.spawnSync("tar", ["-czf", path.join(fake, "node.tar.gz"), "-C", path.join(fake, "pkg"), `node-${VER}-darwin-arm64`]);
  const sum = cp.spawnSync("sha256sum", [path.join(fake, "node.tar.gz")], { encoding: "utf8" }).stdout.split(" ")[0];
  fs.writeFileSync(path.join(fake, "SHASUMS256.txt"), `${badSum ? "0".repeat(64) : sum}  node-${VER}-darwin-arm64.tar.gz\n${"1".repeat(64)}  node-${VER}-darwin-x64.tar.gz\n`);
  if (node) for (const b of ["node", "npm", "npx"]) fs.symlinkSync(path.join(nd, b), path.join(bin, b));
  // Claude Code: plugin list, install, update and configure, each call written down.
  const fakeClaude = `#!/usr/bin/env node
const fs = require("fs"), st = ${JSON.stringify(path.join(fake, "plugins.json"))};
const a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(path.join(fake, "calls.log"))}, "claude " + a.join(" ") + "\\n");
const list = fs.existsSync(st) ? JSON.parse(fs.readFileSync(st, "utf8")) : [];
if (a[0] === "--version") console.log("2.1.0 (Claude Code)");
else if (a[0] === "plugin" && a[1] === "list") console.log(JSON.stringify(list));
else if (a[0] === "plugin" && a[1] === "install") {
  fs.writeFileSync(st, JSON.stringify([{ id: "hippocampus@hippocampus", version: require(${JSON.stringify(path.join(ROOT, "package.json"))}).version, installPath: ${JSON.stringify(ROOT)} }]));
  console.log("{}");
} else if (a[0] === "plugin" && a[1] === "configure") fs.appendFileSync(${JSON.stringify(path.join(fake, "calls.log"))}, "stdin " + fs.readFileSync(0, "utf8") + "\\n");
`;
  fs.writeFileSync(path.join(fake, "claude"), fakeClaude);
  fs.writeFileSync(path.join(fake, "claude-install.sh"), `mkdir -p "$HOME/.local/bin" && cp "${path.join(fake, "claude")}" "$HOME/.local/bin/claude" && chmod +x "$HOME/.local/bin/claude"\n`);
  if (claude) { fs.copyFileSync(path.join(fake, "claude"), path.join(bin, "claude")); fs.chmodSync(path.join(bin, "claude"), 0o755); }
  if (plugin) fs.writeFileSync(path.join(fake, "plugins.json"), JSON.stringify([{ id: "hippocampus@hippocampus", version: "0.10.50", installPath: ROOT }]));
  fs.writeFileSync(path.join(fake, "obsidian.json"), JSON.stringify({ assets: [{ name: "Obsidian-1.9.0.dmg", browser_download_url: "https://github.com/obsidianmd/obsidian-releases/releases/download/v1.9.0/Obsidian-1.9.0.dmg" }, { name: "Obsidian-1.9.0-arm64.dmg", browser_download_url: "https://example.com/x.dmg" }] }));
  fs.writeFileSync(path.join(fake, "obsidian.dmg"), "");
  if (obsidian) fs.mkdirSync(path.join(home, "Applications", "Obsidian.app"), { recursive: true });
  const run = (answers) => {
    fs.writeFileSync(path.join(fake, "answers"), answers.join("\n") + "\n");
    return cp.spawnSync("bash", [SCRIPT], { encoding: "utf8", timeout: 120000, input: "",
      env: { HOME: home, PATH: bin, SHELL: "/bin/zsh", LANG: "C.UTF-8", HIPPO_TTY: path.join(fake, "answers"), HIPPO_MARKETPLACE: ROOT, CLAUDE_CONFIG_DIR: path.join(home, ".claude"), CLAUDE_BIN: "/nonexistent/claude" } });
  };
  const calls = () => (fs.existsSync(path.join(fake, "calls.log")) ? fs.readFileSync(path.join(fake, "calls.log"), "utf8") : "");
  return { home, run, calls };
}
const read = (f) => fs.readFileSync(f, "utf8");

test("the Mac installer parses, waits for its last line to run, and never asks for an administrator password", () => {
  const s = read(SCRIPT);
  if (unix) assert.strictEqual(cp.spawnSync("bash", ["-n", SCRIPT]).status, 0, "bash can read it");
  assert.match(s.trimEnd(), /\nmain "\$@"$/, "everything runs from the last line, so a download cut short runs nothing");
  assert.doesNotMatch(s, /\bsudo\b/);
  assert.doesNotMatch(s, /--no-learning/, "learning stays on; the installer only says how to turn it off");
  for (const q of ["Idioma de las notas", "Claude le llame", "a qué se dedica", "Carpeta donde se guardan las notas", "responde siempre en", "Obsidian", "Aprendizaje: al cerrar cada sesi", "<private>"]) assert.ok(s.includes(q), q);
});

test("on a Mac with nothing installed it installs Node.js, Claude Code, the plugin and Obsidian, and makes the vault and the icon", { skip: !unix }, () => {
  const S = sandbox();
  const r = S.run(["1", "María José", "Estudio jurídico de derecho laboral", "", "", "", "", "", ""]);
  const out = r.stdout + r.stderr;
  assert.strictEqual(r.status, 0, out);
  assert.match(out, /Esto es lo que voy a hacer/);
  assert.match(out, /Instalar Node.js en ~\/.local, sin contraseña de administrador/);
  assert.ok(fs.existsSync(path.join(S.home, ".local", "share", "hippocampus", "node", "bin", "node")) && fs.lstatSync(path.join(S.home, ".local", "bin", "node")).isSymbolicLink(), "Node.js in ~/.local");
  assert.ok(fs.existsSync(path.join(S.home, ".local", "bin", "claude")), "Claude Code from its installer");
  assert.match(S.calls(), new RegExp(`claude plugin install hippocampus --marketplace ${ROOT.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} --json\\n`), "the default folder needs no option");
  const v = path.join(S.home, "brain");
  assert.deepStrictEqual(JSON.parse(read(path.join(v, ".hippocampus.json"))), { sleep: { language: "Spanish" }, user: { name: "María José", about: "Estudio jurídico de derecho laboral" } });
  assert.ok(fs.existsSync(path.join(v, "wiki", "index.md")));
  assert.strictEqual(JSON.parse(read(path.join(S.home, ".claude", "settings.json"))).language, "spanish");
  const app = path.join(S.home, "Desktop", "Claude.app", "Contents", "Resources");
  const as = read(path.join(app, "script.applescript"));
  assert.ok(as.includes(`openClaude("${path.join(S.home, "Documents")}")`), "a double-click opens the work folder");
  assert.match(as, /on open theItems/, "a folder dropped on the icon opens Claude there");
  assert.ok(as.includes(`quoted form of "${path.join(S.home, ".local", "bin", "claude")}"`));
  assert.ok(fs.existsSync(path.join(app, "hippocampus-installer")));
  assert.ok(fs.existsSync(path.join(S.home, "Documents")));
  assert.ok(fs.existsSync(path.join(S.home, "Applications", "Obsidian.app")), "Obsidian from its release, into ~/Applications");
  assert.match(S.calls(), /releases\/download\/v1\.9\.0\/Obsidian-1\.9\.0\.dmg/, "the universal build");
  const ob = JSON.parse(read(path.join(S.home, "Library", "Application Support", "obsidian", "obsidian.json")));
  assert.deepStrictEqual(Object.values(ob.vaults).map((x) => [x.path, x.open]), [[v, true]]);
  assert.match(read(path.join(S.home, ".zshrc")), /export PATH="\$HOME\/\.local\/bin:\$PATH"/);
  assert.match(out, /Listo\. Falta esto/);
  assert.match(out, /Haga doble clic en el ícono Claude del escritorio/);
  assert.match(out, /arrástrela sobre el ícono/);
  assert.match(out, /entre <private> y <\/private> nunca se envía/);
  assert.ok(fs.existsSync(path.join(S.home, "hippocampus-install.log")));

  // Run again in English with another folder: nothing is installed twice, the plugin is updated and pointed there.
  const r2 = S.run(["2", "", "", "~/notes", "n", ""]);
  const out2 = r2.stdout + r2.stderr;
  assert.strictEqual(r2.status, 0, out2);
  assert.doesNotMatch(out2, /Install Node.js|Install Claude Code|Install Obsidian/);
  assert.match(S.calls(), /claude plugin marketplace update hippocampus\nclaude plugin update hippocampus@hippocampus\n/);
  assert.ok(S.calls().includes(`stdin {"vault": ${JSON.stringify(path.join(S.home, "notes"))}}`));
  assert.strictEqual(JSON.parse(read(path.join(S.home, "notes", ".hippocampus.json"))).sleep.language, "English");
  assert.strictEqual((read(path.join(S.home, ".zshrc")).match(/\.local\/bin/g) || []).length, 1, "the PATH line is added once");
  assert.match(out2, /Quit Terminal, open it again, type claude/);
});

test("the Mac installer refuses a folder that syncs to the cloud, and changes nothing on a no", { skip: !unix }, () => {
  const S = sandbox({ node: true, claude: true });
  const r = S.run(["1", "", "", "~/Library/Mobile Documents/com~apple~CloudDocs/brain", "~/brain", "n", "n", "n", "n"]);
  const out = r.stdout + r.stderr;
  assert.strictEqual(r.status, 0, out);
  assert.match(out, /Esa carpeta se sincroniza con la nube/);
  assert.match(out, /Crear la memoria en .*\/brain \(no se pisa/);
  assert.match(out, /no se cambió nada/);
  assert.ok(!fs.existsSync(path.join(S.home, "brain")));
  assert.doesNotMatch(S.calls(), /plugin install/);
});

test("the Mac installer stops when the Node.js download does not match its checksum, and runs only on a Mac", { skip: !unix }, () => {
  const S = sandbox({ badSum: true, claude: true });
  const r = S.run(["2", "", "", "", "n", "y", ""]);
  assert.strictEqual(r.status, 1);
  assert.match(r.stdout + r.stderr, /does not match the published one/);
  assert.ok(!fs.existsSync(path.join(S.home, ".local", "share", "hippocampus", "node")), "nothing unpacked");
  assert.ok(!fs.existsSync(path.join(S.home, "brain")));
  const L = sandbox({ darwin: false }).run([]);
  assert.strictEqual(L.status, 1);
  assert.match(L.stdout, /This installer is for macOS/);
});
