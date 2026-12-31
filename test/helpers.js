"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const ROOT = path.join(__dirname, "..");
// The daily copy of the notes (src/backup.js) goes to a temporary folder in tests, never to the home folder.
process.env.HIPPO_BACKUP_DIR ||= fs.mkdtempSync(path.join(os.tmpdir(), "hippo-backups-"));
function tmp(prefix = "hippo-") { return fs.mkdtempSync(path.join(os.tmpdir(), prefix)); }
function freshVault() {
  const dir = path.join(tmp(), "vault");
  require("../src/init").init(dir);
  return dir;
}
module.exports = { ROOT, tmp, freshVault };
