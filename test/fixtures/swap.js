"use strict";

// Loaded with --require before the kit: changes SWAP_TO, a --params-once
// file, as another program could while the run reads it. SWAP_AT says
// when: open, just before the run opens it; close, once the run has read
// it and closed it, or, as the run holds it open, once it has read it to
// its end; unlink, in the instant before the run removes it. SWAP_HOW says
// how:
//
//   rename     renames SWAP_FROM over it (the default, with a SWAP_FROM)
//   remove     removes it (the default, with no SWAP_FROM)
//   recreate   removes it and writes a new file of SWAP_TEXT at its name
//   link       removes it and puts a link to SWAP_FROM at its name
//   hardlink   gives it a second name, SWAP_FROM
//   move       moves it to SWAP_FROM and writes a new file of SWAP_TEXT at
//              its name
//
// The real call of the moment is made after the change.

const fs = require("node:fs");

const { SWAP_AT: at, SWAP_FROM: from = "", SWAP_TO: to, SWAP_TEXT: text = "{}" } = process.env;
const how = process.env.SWAP_HOW || (from ? "rename" : "remove");
const open = fs.openSync;
const close = fs.closeSync;
const read = fs.readSync;
const unlink = fs.unlinkSync;
let done = false;
let fd = null;
const swap = () => {
  done = true;
  if (how === "rename") fs.renameSync(from, to);
  else if (how === "remove") unlink(to);
  else if (how === "recreate") {
    unlink(to);
    fs.writeFileSync(to, text);
  } else if (how === "link") {
    unlink(to);
    fs.symlinkSync(from, to);
  } else if (how === "hardlink") fs.linkSync(to, from);
  else if (how === "move") {
    fs.renameSync(to, from);
    fs.writeFileSync(to, text);
  } else throw new Error(`SWAP_HOW ${how}`);
};
fs.openSync = function (file, ...rest) {
  if (!done && at === "open" && String(file) === to) swap();
  const opened = open.call(this, file, ...rest);
  if (fd === null && String(file) === to) fd = opened;
  return opened;
};
fs.readSync = function (reading, ...rest) {
  const n = read.call(this, reading, ...rest);
  // The read that finds the end of the file.
  if (!done && at === "close" && reading === fd && n === 0) swap();
  return n;
};
fs.closeSync = function (closing) {
  const r = close.call(this, closing);
  if (!done && at === "close" && closing === fd) swap();
  return r;
};
fs.unlinkSync = function (file, ...rest) {
  if (!done && at === "unlink" && String(file) === to) swap();
  return unlink.call(this, file, ...rest);
};
