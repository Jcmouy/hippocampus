"use strict";
// 0.10.49: the same in Spanish and English. Windows errors in Spanish count as errors, a commit closes a to-do
// written in the other language, the same note in either language is a duplicate, plurals match their singulars in
// both languages, and an unfinished commit is noticed in Spanish too.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const L = require("../src/lib");
const { freshVault } = require("./helpers");

test("errors from a Windows in Spanish count as errors, like their English versions", () => {
  const E = require("../src/errors");
  for (const t of ['El término "hippo" no se reconoce como nombre de un cmdlet', "No se encuentra el archivo", "Acceso denegado", "no se pudo conectar con el servidor", "is not recognized as the name of a cmdlet", "Access is denied"])
    assert.ok(E.looksLikeError(t), t);
  for (const t of ["Reintentar más tarde", "todo listo", "las fallas de diseño de la página"]) assert.ok(!E.looksLikeError(t), t);
});

test("a commit closes a to-do written in the other language", () => {
  const v = freshVault(), P = L.paths(v);
  fs.writeFileSync(P.loops, "# Open loops\n\n- [ ] 2026-12-18 (web) Mandar la factura a Dana\n- [ ] 2026-12-18 (web) Renew the staging certificate\n");
  const CC = require("../src/commitcheck");
  assert.match(CC.match(P, "send invoice to Dana").map((x) => x.l).join("|"), /Mandar la factura a Dana/);
  assert.match(CC.match(P, "renovar el certificado de staging").map((x) => x.l).join("|"), /Renew the staging certificate/);
  assert.deepStrictEqual(CC.match(P, "update the readme"), []);
});

test("the same note in Spanish and English is a duplicate; different notes are not", () => {
  assert.ok(L.overlap("Always run the tests before pushing to main", "Siempre correr los tests antes de pushear a main") >= 0.6);
  assert.ok(L.overlap("Always run the tests before pushing to main", "Guardar las facturas de los clientes en la carpeta compartida") < 0.6);
});

test("plurals match their singulars in both languages", () => {
  for (const [a, b] of [["clientes", "cliente"], ["mensajes", "mensaje"], ["errores", "error"], ["files", "file"], ["boxes", "box"], ["classes", "class"]])
    assert.strictEqual(L.tokenize(a)[0], L.tokenize(b)[0], `${a} / ${b}`);
});

test("an unfinished commit is noticed in Spanish too", () => {
  const { UNFINISHED } = require("../src/commitcheck");
  for (const s of ["login a medias", "sin terminar: el login", "wip: login"]) assert.ok(UNFINISHED.test(s), s);
  assert.ok(!UNFINISHED.test("feat: login listo"));
});
