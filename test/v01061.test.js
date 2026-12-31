"use strict";
// 0.10.61: days off learned from the sessions. When a session says a day is off (a local holiday, a court recess, the
// office closed), sleep proposes a [day-off]; accepting it adds the day to days-off.md, and deadlines counted in working
// days skip it, in any country. A day that already counts as off (a weekend, a holiday the country has) is not proposed.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const L = require("../src/lib");
const AD = require("../src/adapt");
const { ROOT, tmp, freshVault } = require("./helpers");

function fakeClaude(dir, out) {
  const js = path.join(dir, `fake-${Math.random().toString(36).slice(2)}.js`);
  fs.writeFileSync(js, `#!/usr/bin/env node\nprocess.stdin.resume();process.stdin.on("data",()=>{});process.stdin.on("end",()=>{process.stdout.write(${JSON.stringify(JSON.stringify(out))});process.exit(0);});\n`);
  if (process.platform !== "win32") { fs.chmodSync(js, 0o755); return js; }
  const cmd = js.replace(/\.js$/, ".cmd");
  fs.writeFileSync(cmd, `@"${process.execPath}" "${js}" %*\r\n`);
  return cmd;
}
function session(home, id, cwd) {
  const dir = path.join(home, "projects", cwd.replace(/[^A-Za-z0-9]/g, "-"));
  fs.mkdirSync(dir, { recursive: true });
  let t = Date.now() - 3 * 3600e3;
  const ts = () => new Date((t += 1000)).toISOString(), lines = [];
  for (const u of ["El lunes que viene la oficina cierra por el feriado de la ciudad", "Entonces el plazo de diez d\u00edas h\u00e1biles corre desde el martes", "Revis\u00e1 la fecha", "Gracias"]) {
    lines.push({ type: "user", sessionId: id, cwd, timestamp: ts(), message: { content: u } });
    lines.push({ type: "assistant", cwd, timestamp: ts(), message: { content: [{ type: "text", text: "Listo." }] } });
  }
  const f = path.join(dir, `${id}.jsonl`);
  fs.writeFileSync(f, lines.map((x) => JSON.stringify(x)).join("\n") + "\n");
  const old = new Date(Date.now() - 2 * 3600e3);
  fs.utimesSync(f, old, old);
}
const answer = (extra) => ({ result: JSON.stringify({ title: "Plazo del escrito", ask: "", summary: "s", topics: [], what_happened: ["x"], decisions: [], open_loops: [], lessons: [], wiki_proposals: [], corrections: [], reinforced: [], known_errors: [], dead_ends: [], loop_updates: [], violated: [], contradicted: [], ...extra }), total_cost_usd: 0.01 });
const run = (args, env) => cp.spawnSync(process.execPath, [path.join(ROOT, "bin", "hippo.js"), ...args], { encoding: "utf8", env: { ...process.env, ...env } });
const plus = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
/** The first day from n days ahead that matches (weekday from 0 Sunday). */
function ahead(P, n, want) { let d = plus(L.today(), n); for (let i = 0; i < 30 && !want(d); i++) d = plus(d, 1); return d; }
const wd = (d) => new Date(`${d}T00:00:00Z`).getUTCDay();

test("a day off a session names is proposed once for review, and a day already off is not", () => {
  const v = freshVault(), home = tmp(), P = L.paths(v);
  const work = ahead(P, 10, (d) => wd(d) > 0 && wd(d) < 6 && !AD.isOff(P, d));
  const known = ahead(P, 20, (d) => wd(d) > 0 && wd(d) < 6 && !AD.isOff(P, d));
  const saturday = ahead(P, 3, (d) => wd(d) === 6);
  fs.writeFileSync(path.join(v, ".hippocampus.json"), JSON.stringify({ holidays: { extra: [known] } }));
  const env = { HOME: home, USERPROFILE: home, CLAUDE_CONFIG_DIR: home, CLAUDE_BIN: fakeClaude(home, answer({ days_off: [
    { day: work, why: "feriado de la ciudad", evidence: "la oficina cierra por el feriado de la ciudad" },
    { day: saturday, why: "s\u00e1bado", evidence: "x" },
    { day: known, why: "ya listado", evidence: "x" },
    { day: "2026-02-30", why: "no existe", evidence: "x" },
  ] })) };
  const folder = path.join(tmp(), "Estudio");
  fs.mkdirSync(folder, { recursive: true });
  session(home, "dddd0001", folder);
  run(["sleep", "--session", "dddd0001", "--vault", v], env);
  const all = require("../src/candidates").all(P).filter((x) => x.kind === "day-off");
  assert.strictEqual(all.length, 1, "only the working day that is not already off");
  assert.match(all[0].body, new RegExp(`^day: ${work}$`, "m"));
  assert.match(all[0].body, /accepting adds this day to days-off\.md/);
  // A second session naming it again while it waits: not proposed twice.
  session(home, "dddd0002", folder);
  run(["sleep", "--session", "dddd0002", "--vault", v], env);
  assert.strictEqual(require("../src/candidates").all(P).filter((x) => x.kind === "day-off").length, 1);
});

test("accepting a day off adds it to days-off.md, and deadlines in working days skip it", () => {
  const v = freshVault(), P = L.paths(v), A = require("../src/apply");
  const day = ahead(P, 10, (d) => wd(d) > 0 && wd(d) < 6 && !AD.isOff(P, d));
  const note = A.apply(P, { kind: "day-off", body: `day: ${day}\nwhy: feriado de la ciudad\nevidence: x` });
  assert.match(note, /Added to days-off\.md/);
  assert.match(fs.readFileSync(path.join(v, "days-off.md"), "utf8"), new RegExp(`^- ${day} feriado de la ciudad$`, "m"));
  assert.ok(AD.isOff(P, day));
  assert.ok(AD.holidays(P, plus(day, -2), 5).includes(day));
  assert.match(AD.daysOffRule(P, plus(day, -2)), new RegExp(day));
  assert.match(A.apply(P, { kind: "day-off", body: `day: ${day}\nwhy: otra vez` }), /Already in days-off\.md/);
  // One that comes back every year counts every year.
  A.apply(P, { kind: "day-off", body: `day: 2027-07-08\nwhy: fiesta patronal\nyearly: yes` });
  assert.match(fs.readFileSync(path.join(v, "days-off.md"), "utf8"), /^- 07-08 fiesta patronal$/m);
  assert.ok(AD.holidays(P, "2029-07-01", 10).includes("2029-07-08"));
  // The review list marks a day already off as covered.
  assert.strictEqual(A.check(P, { kind: "day-off", body: "why: x" }), "candidate has no day line");
});

test("the learning step is asked for days off, never a vacation", () => {
  const p = require("../src/sleep").PROMPT({ session: "x", cwd: "/x", start: "2026-12-30T10:00:00Z" }, "U: hola");
  assert.match(p, /"days_off": \[\{"day":"YYYY-MM-DD"/);
  assert.match(p, /Never a day off the user only takes for themselves \(a vacation, a sick day\)/);
});
