"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const ROOT = path.join(__dirname, "..");
function tmp(prefix = "hippo-") { return fs.mkdtempSync(path.join(os.tmpdir(), prefix)); }
function freshVault() {
  const dir = path.join(tmp(), "vault");
  require("../src/init").init(dir);
  return dir;
}
module.exports = { ROOT, tmp, freshVault };
