"use strict";

// What a path reframekit takes may hold, so that every path it then makes
// in it is one the system takes. Linux takes no path of 4096 bytes, as
// PATH_MAX counts the NUL that ends it. What a name, of a file or a folder,
// may be is its disk's to say: 255 bytes on ext4, 255 characters of UTF-16
// on NTFS, on Linux too. A path or a name past them reached the user in
// 0.2.0 as Node's raw ENAMETOOLONG, as a cause that was not the one ("no
// such file"), or as a run that stopped part way where its dry run said it
// would work, and an out folder of 4049 to 4067 bytes left the run's hidden
// folder behind. So each path is held, before any work, to the bound that
// leaves room for the longest path reframekit makes in it, counted from the
// code below, each name in it to 255 characters, and then to what its own
// disk takes, which is asked (diskRefused()).
//
// build() holds the values alone: each name, and a whole path as it is
// written. As the parameters are taken, the folder reframekit runs in is
// put before a relative path, and that whole path is held the same way, so
// a --params-once file stays where they are refused, and a dry run is
// refused as the run is (reframekit.js takeChecks()). What rests on what is
// on the disk, as whether --brand names a folder or a file, is held where
// that is read, before any work, in a dry run too.

const fs = require("node:fs");
const path = require("node:path");
const { cut } = require("./params");

const PATH_MOST = 4095;
const NAME_MOST = 255;
const WINDOWS = process.platform === "win32";

// A name's size in characters of UTF-16, as NTFS counts it, which takes 255:
// no more than that fit in the 255 bytes ext4 takes either. A path's in
// bytes.
const nameSize = (name) => String(name).length;
const pathSize = (p) => Buffer.byteLength(String(p));

// The room reframekit takes in the out folder, past its whole path, as
// folder.js and the run make it: its hidden folder, "/.reframekit-" and 8
// hex digits (folder.js STAGE and makeStage()), 21 bytes; in it the work
// folder, "/.work", where the longest name a run writes is x264's notes on
// a first pass, "pass-12-0.log.mbtree.temp" for the twelfth file
// (render.js, -passlogfile pass-<id>), 53 bytes in all; and "/.earlier",
// where the move at the end sets aside the files of the folder it
// replaces or removes (folder.js finishStage()), a check's folder among
// them, whose name a disk can make 255 bytes long and which can hold a
// file of the system's own of 255 bytes more, as macOS's ._ files
// (folder.js SYSTEM), 542 bytes in all, the most. The hidden folder is
// removed through each of those paths. A run's own names alone take 53
// (RUN_ROOM): that is the room asked of the system (diskRefused()), so one
// with a lower bound than Linux's, as macOS, refuses no folder for longer
// names than those in it.
const STAGE_ROOM = "/.reframekit-".length + 8;
const RUN_ROOM = STAGE_ROOM + "/.work/".length + "pass-12-0.log.mbtree.temp".length;
const OUT_ROOM = Math.max(RUN_ROOM, STAGE_ROOM + "/.earlier".length + 2 * (1 + NAME_MOST));
const OUT_MOST = PATH_MOST - OUT_ROOM;
// The room a check takes in the folder it writes its reports in: each is
// written under a passing name first, ".check.json-" and 8 hex digits
// (check.js writeReports()), 21 bytes with the slash before it.
const REPORT_ROOM = "/.check.json-".length + 8;
const REPORT_MOST = PATH_MOST - REPORT_ROOM;

// The first name in `p` longer than NAME_MOST, with its size, or null. Its
// names are what lies between its slashes, and on Windows its backslashes
// too. A web address given for a file to read has no names of a disk's: it
// is told as no file, however long a part of it, as a signed one's is. One
// given for a folder to write in (`folder`) is a folder's path.
const ADDRESS = /^[a-z][a-z0-9+.-]*:\/\//i;
function longName(p, { folder = false } = {}) {
  if (!folder && ADDRESS.test(String(p))) return null;
  for (const name of String(p).split(WINDOWS ? /[\\/]/ : "/")) {
    const size = nameSize(name);
    if (size > NAME_MOST) return { name, size };
  }
  return null;
}

// The refusal of a name past NAME_MOST in the value `given` of `what`, as
// "The video's path" or "--out", with what to do (`fix`), or null.
function nameRefused(what, given, fix, { folder = false } = {}) {
  const long = longName(given, { folder });
  return long ? new Error(`${what} holds a name of ${long.size} characters, longer than the ${NAME_MOST} a disk takes in one name: ${cut(long.name)}. ${fix}`) : null;
}

// The refusal of the value `given` of `what` where the system does not take
// its whole path, as macOS takes none of 1024 bytes, with the room a run's
// own files take in it (`own`), or its own disk a name in it, with what to
// do (`fix`, or `nameFix` for a name), or null. The disk is asked, before
// any work and in a dry run too: lstat answers ENAMETOOLONG where making the
// file would, and makes nothing. A name past a folder that is not there is
// not looked at, so each is asked for right under the nearest one that is.
// Of a folder to write in (`folder`) every name is, as a run makes all of
// them on that folder's disk; of a file to read the first alone, as a folder
// that is not there can be a disk's that is not mounted, which may take a
// name that this one does not: such a file is one that is not there. The
// system answers the same for a whole path, so one as long, but of names of
// one letter, is asked first.
function diskRefused(what, given, { own = 0, fix, nameFix, folder = false }) {
  const past = (file) => {
    try {
      fs.lstatSync(file);
      return false;
    } catch (err) {
      return err.code === "ENAMETOOLONG";
    }
  };
  if (!folder && ADDRESS.test(String(given))) return null;
  const whole = path.resolve(String(given));
  const names = [];
  let at = whole;
  while (path.dirname(at) !== at) {
    try {
      fs.statSync(at);
      break;
    } catch {
      names.unshift(path.basename(at));
      at = path.dirname(at);
    }
  }
  const size = pathSize(whole);
  const rest = size + own - pathSize(at);
  if (past(`${at}${`${path.sep}a`.repeat(rest >> 1)}${"a".repeat(rest % 2)}`)) return new Error(`${what} is ${size} bytes as a whole path${own ? `, ${size + own} with what reframekit makes in it` : ""}, longer than the system takes: ${cut(given)}. ${fix}`);
  // Of a name with a sign Windows takes in none, lstat says only that nothing is
  // there, and mkdir would refuse it once the run's work is done.
  const odd = folder && process.platform === "win32" ? /[<>:"|?*\x00-\x1f]/.exec(names.join("")) : null;
  if (odd) return new Error(`${what} holds a name with ${odd[0] < " " ? "a control character" : `a ${odd[0]}`} in it, which Windows takes in no name. ${nameFix}`);
  const name = (folder ? names : names.slice(0, 1)).find((each) => past(path.join(at, each)));
  return name === undefined ? null : new Error(`${what} holds a name of ${pathSize(name)} bytes, longer than its disk takes: ${cut(name)}. ${nameFix}`);
}

// A whole path as it is written, as the system reads it: its . and ..
// read, and no separator at its end but the root's. It reads no folder,
// as build() reads nothing but the values.
function asWritten(p) {
  const normal = path.normalize(String(p));
  const end = path.sep === "\\" ? /[\\/]+$/ : /\/+$/;
  return normal.length > path.parse(normal).root.length ? normal.replace(end, "") : normal;
}

// The refusal of `whole`, the whole path that the value `given` of `what`
// stands for, where it and the room reframekit takes in it (`room`) pass
// PATH_MOST, with what to do (`fix`), or null. `relative` says the folder
// reframekit runs in was put before the value given.
function pathRefused(what, given, whole, { room = 0, fix, relative = false }) {
  const size = pathSize(whole);
  const most = PATH_MOST - room;
  if (size <= most) return null;
  const counted = relative ? `${size} bytes once the folder reframekit runs in is put before it` : `${size} bytes`;
  if (!room) return new Error(`${what} is ${counted}, longer than the ${PATH_MOST} bytes a path may have: ${cut(given)}. ${fix}`);
  return new Error(`${what} takes a folder of at most ${most} bytes as a whole path, so that what reframekit makes in it, up to ${room} bytes more, stays within the ${PATH_MOST} bytes a path may have, and ${cut(given)} is ${counted}. ${fix}`);
}

module.exports = { PATH_MOST, NAME_MOST, RUN_ROOM, OUT_ROOM, OUT_MOST, REPORT_ROOM, REPORT_MOST, STAGE_ROOM, nameSize, pathSize, longName, nameRefused, diskRefused, asWritten, pathRefused };
