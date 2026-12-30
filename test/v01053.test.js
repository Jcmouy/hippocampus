"use strict";
// 0.10.53: a vault started in Spanish is Spanish from the first page, and the checks accept Spanish section names.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const L = require("../src/lib");
const { ROOT, tmp, freshVault } = require("./helpers");

const hippo = (args) => cp.spawnSync(process.execPath, [path.join(ROOT, "bin", "hippo.js"), ...args], { encoding: "utf8", env: { ...process.env, CLAUDE_BIN: "/nonexistent/claude" } });

test("init --language Spanish writes the sample pages, index, history, to-do and readme in Spanish, and lint and bench pass", () => {
  const v = path.join(tmp(), "boveda");
  const out = hippo(["init", v, "--language", "español", "--no-install"]).stdout;
  assert.match(out, /notes will be written in: Spanish/, "español is saved as Spanish");
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(v, ".hippocampus.json"), "utf8")), { sleep: { language: "Spanish" } });
  const wiki = path.join(v, "wiki");
  assert.ok(fs.existsSync(path.join(wiki, "concepts", "como-funciona-esta-boveda.md")));
  assert.ok(fs.existsSync(path.join(wiki, "lessons", "leccion-verificar-la-memoria-antes-de-afirmar.md")));
  assert.ok(!fs.existsSync(path.join(wiki, "concepts", "how-this-vault-works.md")), "the English sample pages are left out");
  assert.ok(!fs.existsSync(path.join(wiki, "lessons", "lesson-verify-memory-before-asserting.md")));
  assert.ok(!fs.existsSync(path.join(v, "replaces.json")));
  assert.match(fs.readFileSync(path.join(wiki, "index.md"), "utf8"), /^# Índice$/m);
  assert.match(fs.readFileSync(path.join(wiki, "log.md"), "utf8"), /Bóveda creada a partir de la plantilla/);
  assert.match(fs.readFileSync(path.join(v, "open-loops.md"), "utf8"), /\(inicio\) Cargar una primera fuente/);
  assert.match(fs.readFileSync(path.join(v, "README.md"), "utf8"), /^# Mi bóveda de memoria$/m);
  assert.doesNotMatch(fs.readFileSync(path.join(wiki, "concepts", "como-funciona-esta-boveda.md"), "utf8"), /\{\{TODAY\}\}/);
  const rules = fs.readFileSync(path.join(v, "CLAUDE.md"), "utf8");
  assert.match(rules, /## Notes language\nWrite every wiki page, heading, index line, log entry and to-do in Spanish/);
  assert.match(rules, /`## Counter-arguments & gaps` is `## Contraargumentos y vacíos`/);
  assert.match(hippo(["lint", "--vault", v]).stdout, /0 error\(s\), 0 warning\(s\)/);
  assert.match(hippo(["bench", "--vault", v]).stdout, /right page first 2\/2/);
});

test("a vault started in English, or with no language, is as before", () => {
  const v = freshVault();
  assert.ok(fs.existsSync(path.join(v, "wiki", "concepts", "how-this-vault-works.md")));
  assert.doesNotMatch(fs.readFileSync(path.join(v, "CLAUDE.md"), "utf8"), /## Notes language/);
  const w = path.join(tmp(), "fr");
  hippo(["init", w, "--language", "French", "--no-install"]);
  assert.ok(fs.existsSync(path.join(w, "wiki", "concepts", "how-this-vault-works.md")), "no French pages: the English ones");
  assert.match(fs.readFileSync(path.join(w, "CLAUDE.md"), "utf8"), /## Notes language\nWrite every wiki page, heading, index line, log entry and to-do in French, whatever language this file is in\. Page names stay kebab-case\.\n/);
});

test("lint takes a Spanish or Portuguese counter-arguments section and names the Spanish heading", () => {
  const v = freshVault(), P = L.paths(v);
  const page = (name, body) => fs.writeFileSync(path.join(P.wiki, "concepts", `${name}.md`), `---\ntitle: ${name}\ntype: concept\nstatus: draft\nconfidence: low\ncreated: 2026-12-30\nupdated: 2026-12-30\nsources: ["https://example.org"]\ntags: []\ntldr: x.\n---\nResumen.\n\n${body}\n`);
  page("plazo-a", "El plazo de prescripción es de 2 años según [[plazo-b]].\n\n## Contraargumentos y vacíos\nNada.");
  page("plazo-b", "El plazo de prescripción es de 5 años.\n\n## Contra-argumentos e lacunas\nNada.\n\n## Contradicciones\n- [[plazo-a]] dice otra cosa.");
  const r = require("../src/lint").lint(P);
  assert.ok(!r.warnings.some((w) => /Counter-arguments/.test(w) && /plazo-/.test(w)), r.warnings.join("\n"));
  page("plazo-c", "Sin la sección.");
  assert.ok(require("../src/lint").lint(P).warnings.some((w) => /plazo-c.*Contraargumentos y vac/.test(w)), "the warning names the Spanish heading too");
});

test("a contradiction already listed under a Spanish '## Contradicciones' section is not reported again", () => {
  const v = freshVault(), P = L.paths(v), C = require("../src/conflicts");
  const write = (dir, name, title, type, body) => fs.writeFileSync(path.join(P.wiki, dir, `${name}.md`), `---\ntitle: ${title}\ntype: ${type}\nstatus: draft\nconfidence: low\ncreated: 2026-12-01\nupdated: 2026-12-01\nsources: ["https://example.org"]\ntags: []\ntldr: x.\n---\n${body}\n`);
  write("entities", "postgres", "Postgres", "entity", "Postgres port 5432.");
  write("decisions", "db-setup", "DB setup", "decision", "El puerto de [[postgres]] es 5433.");
  assert.strictEqual(C.find(P).length, 1);
  write("decisions", "db-setup", "DB setup", "decision", "El puerto de [[postgres]] es 5433.\n\n## Contradicciones\n- [[postgres]] dice 5432; se usa 5433 desde la migración.");
  assert.strictEqual(C.find(P).length, 0);
});
