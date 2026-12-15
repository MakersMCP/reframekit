"use strict";

// Loaded with --require before the kit: each time the run starts a program,
// through any of child_process's ways, or looks at a folder or a file on
// the disk, by any of the calls below that a run makes for its folder, its
// video and its other files, notes whether the file SPAWNED_WATCH names is
// still there, a line in the file SPAWNED_LOG names. A --params-once file
// has to be gone before the first.

const fs = require("node:fs");
const cp = require("node:child_process");

const watch = process.env.SPAWNED_WATCH;
const log = process.env.SPAWNED_LOG;
const note = (name, what) => fs.appendFileSync(log, `${fs.existsSync(watch) ? "there" : "gone"} ${name} ${JSON.stringify(String(what))}\n`);
for (const name of ["spawn", "spawnSync", "execFile", "execFileSync", "exec", "execSync", "fork"]) {
  const original = cp[name];
  cp[name] = function (...args) {
    note(name, args[0]);
    return original.apply(this, args);
  };
}
// The looks the kit's own reads of its parameters make (lstatSync,
// openSync, fstatSync, readSync, closeSync, unlinkSync) are not among
// these, nor are those Node makes to load the kit's modules.
for (const name of ["existsSync", "statSync", "readdirSync", "opendirSync", "mkdirSync", "mkdtempSync", "accessSync", "readFileSync", "writeFileSync", "renameSync", "rmSync"]) {
  const original = fs[name];
  fs[name] = function (...args) {
    const what = String(args[0]);
    if (what !== log && what !== watch && !what.startsWith(__dirname.replace(/test[\\/]fixtures$/, "skills"))) note(name, what);
    return original.apply(this, args);
  };
}
