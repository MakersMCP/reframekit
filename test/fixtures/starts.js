"use strict";

// Loaded first (--require), so every module the kit loads after it takes
// these: notes in STARTS_LOG the program each start of a child is given,
// as spawn, spawnSync and the rest of node:child_process are given it, one
// line each, its name and the program as JSON. A test reads whether each
// was a whole path or a bare name, which the system would look up itself.

const fs = require("node:fs");
const cp = require("node:child_process");

const log = process.env.STARTS_LOG;
for (const name of ["spawn", "spawnSync", "execFile", "execFileSync", "exec", "execSync", "fork"]) {
  const real = cp[name];
  cp[name] = function started(file, ...rest) {
    fs.appendFileSync(log, `${name} ${JSON.stringify(String(file))}\n`);
    return real.call(this, file, ...rest);
  };
}
