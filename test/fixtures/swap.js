"use strict";

// Loaded with --require before the kit: changes SWAP_TO, a --params-once
// file, as another program could while the run reads or removes it.
// SWAP_AT says when:
//
//   open     just before the run opens it
//   close    once the run has read it to its end
//   take     once the run has taken its parameters, before the removal
//            looks at the file held (the descriptor's second fstat)
//   aside    just before the run renames it aside (lib/params.js
//            removeFile())
//   look     once it is aside, just before the run looks at what the
//            private name holds
//   unlink   just before the run removes the private name
//
// SWAP_HOW says how, one change or several with commas, each on the name
// or, for those of the file itself, where the file is then (at the private
// name from look on):
//
//   rename     renames SWAP_FROM over the name (the default, with a
//              SWAP_FROM)
//   remove     removes what is at the name, or the file aside from look on
//              (the default, with no SWAP_FROM)
//   recreate   removes what is at the name, if anything, and writes a new
//              file of SWAP_TEXT there
//   take       writes a new file of SWAP_TEXT at the name, where it is free
//   link       removes what is at the name and puts a link to SWAP_FROM
//              there
//   fifo       removes what is at the name and makes a named pipe there
//   folder     removes what is at the name and makes a folder there
//   hardlink   gives the file a second name, SWAP_FROM
//   rewrite    writes SWAP_TEXT into the file itself, which keeps its inode
//   move       moves the file to SWAP_FROM and writes a new file of
//              SWAP_TEXT at the name
//   chmod      changes the file's mode, which changes no byte of it
//   fail       makes the run's own call of the moment (aside, look or
//              unlink) fail with the error code SWAP_CODE, as a disk can
//
// The run's own call of the moment is made after the change.

const fs = require("node:fs");

const { SWAP_AT: at, SWAP_FROM: from = "", SWAP_TO: to, SWAP_TEXT: text = '{"video": "new.mp4", "dry-run": true}' } = process.env;
const hows = (process.env.SWAP_HOW || (from ? "rename" : "remove")).split(",");
const failing = () => hows.includes("fail") && Object.assign(new Error(`${process.env.SWAP_CODE}: as the test makes it`), { code: process.env.SWAP_CODE });
const real = { open: fs.openSync, close: fs.closeSync, read: fs.readSync, fstat: fs.fstatSync, rename: fs.renameSync, lstat: fs.lstatSync, unlink: fs.unlinkSync };
let done = false;
let fd = null;
let fstats = 0;
let aside = null;
// Where the file is now: aside from the look on.
const file = () => (aside && (at === "look" || at === "unlink") ? aside : to);
const clear = (name) => {
  const st = real.lstat(name, { throwIfNoEntry: false });
  if (!st) return;
  if (st.isDirectory()) fs.rmSync(name, { recursive: true });
  else real.unlink(name);
};
const swap = () => {
  done = true;
  for (const how of hows) {
    if (how === "rename") real.rename(from, to);
    else if (how === "remove") real.unlink(file());
    else if (how === "recreate") {
      clear(to);
      fs.writeFileSync(to, text);
    } else if (how === "take") fs.writeFileSync(to, text, { flag: "wx" });
    else if (how === "link") {
      clear(to);
      fs.symlinkSync(from, to);
    } else if (how === "fifo") {
      clear(to);
      const r = require("node:child_process").spawnSync("mkfifo", [to]);
      if (r.status !== 0) throw new Error(`mkfifo ${to}`);
    } else if (how === "folder") {
      clear(to);
      fs.mkdirSync(to);
    } else if (how === "hardlink") fs.linkSync(file(), from);
    else if (how === "chmod") fs.chmodSync(file(), 0o600);
    else if (how === "fail") continue;
    else if (how === "rewrite") fs.writeFileSync(file(), text);
    else if (how === "move") {
      real.rename(to, from);
      fs.writeFileSync(to, text);
    } else throw new Error(`SWAP_HOW ${how}`);
  }
};
fs.openSync = function (name, ...rest) {
  if (!done && at === "open" && String(name) === to) swap();
  const opened = real.open.call(this, name, ...rest);
  if (fd === null && String(name) === to) fd = opened;
  return opened;
};
fs.readSync = function (reading, ...rest) {
  const n = real.read.call(this, reading, ...rest);
  // The read that finds the end of the file.
  if (!done && at === "close" && reading === fd && n === 0) swap();
  return n;
};
fs.closeSync = function (closing) {
  const r = real.close.call(this, closing);
  if (!done && at === "close" && closing === fd) swap();
  return r;
};
fs.fstatSync = function (of, ...rest) {
  if (of === fd && ++fstats === 2 && !done && at === "take") swap();
  return real.fstat.call(this, of, ...rest);
};
fs.renameSync = function (name, into, ...rest) {
  if (String(name) === to && !aside) {
    aside = String(into);
    if (!done && at === "aside") {
      swap();
      if (failing()) throw failing();
    }
  }
  return real.rename.call(this, name, into, ...rest);
};
fs.lstatSync = function (name, ...rest) {
  if (!done && at === "look" && aside && String(name) === aside) {
    swap();
    if (failing()) throw failing();
  }
  return real.lstat.call(this, name, ...rest);
};
fs.unlinkSync = function (name, ...rest) {
  if (!done && at === "unlink" && aside && String(name) === aside) {
    swap();
    if (failing()) throw failing();
  }
  return real.unlink.call(this, name, ...rest);
};
