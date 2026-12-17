// 0.10.7: a repo written in two letter cases (as Windows allows) is listed once.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const L = require("../src/lib");

test("a repo named in another letter case than the edited files is listed once", () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "hippo-0107-")));
  const repo = path.join(home, "code", "Shop");
  fs.mkdirSync(path.join(repo, "src"), { recursive: true });
  fs.mkdirSync(path.join(repo, ".git"));
  // A file system that ignores case, as Windows does: any spelling of the repo's .git folder exists.
  const real = fs.existsSync, gitDir = L.norm(path.join(repo, ".git"));
  fs.existsSync = (p) => L.norm(p) === gitDir || real(p);
  const old = process.env.HOME;
  try {
    process.env.HOME = home;
    const S = require("../src/sleep");
    const P = L.paths(path.join(home, "brain"));
    const shout = repo.slice(0, -4) + "SHOP";
    const got = S.detectRepos(P, { cwd: home, edited: [path.join(repo, "src", "a.js")], turns: [{ role: "U", text: `look at ${shout}/src/b.js` }] });
    assert.deepStrictEqual(got, [repo]);
  } finally { fs.existsSync = real; if (old === undefined) delete process.env.HOME; else process.env.HOME = old; }
});
