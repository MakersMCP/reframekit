"use strict";

// What a path reframekit takes may hold, so that every path it then makes
// in it is one the system takes. Linux takes no path of 4096 bytes, as
// PATH_MAX counts the NUL that ends it, and no name, of a file or a
// folder, of more than 255 bytes, as ext4 and APFS count it; NTFS counts
// 255 characters of UTF-16. A path or a name past them reached the user in
// 0.2.0 as Node's raw ENAMETOOLONG, as a cause that was not the one ("no
// such file"), or as a run that stopped part way where its dry run said it
// would work, and an out folder of 4050 to 4067 bytes left the run's
// hidden folder behind. So each path is held, before any work, to the
// bound that leaves room for the longest path reframekit makes in it,
// counted from the code below, and each name in it to 255.
//
// build() holds the values alone: each name, and a whole path as it is
// written. As the parameters are taken, the folder reframekit runs in is
// put before a relative path, and that whole path is held the same way, so
// a --params-once file stays where they are refused, and a dry run is
// refused as the run is (reframekit.js takeChecks()). What rests on what is
// on the disk, as whether --brand names a folder or a file, is held where
// that is read, before any work, in a dry run too.

const path = require("node:path");
const { cut } = require("./params");

const PATH_MOST = 4095;
const NAME_MOST = 255;
const WINDOWS = process.platform === "win32";
const NAME_UNIT = WINDOWS ? "characters" : "bytes";

// A name's size as its disk counts it: bytes of UTF-8 on Linux's disks and
// APFS, characters of UTF-16 on NTFS. A path's in bytes.
const nameSize = (name) => (WINDOWS ? String(name).length : Buffer.byteLength(String(name)));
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
// removed through each of those paths.
const STAGE_ROOM = "/.reframekit-".length + 8;
const OUT_ROOM = Math.max(STAGE_ROOM + "/.work/".length + "pass-12-0.log.mbtree.temp".length, STAGE_ROOM + "/.earlier".length + 2 * (1 + NAME_MOST));
const OUT_MOST = PATH_MOST - OUT_ROOM;
// The room a check takes in the folder it writes its reports in: each is
// written under a passing name first, ".check.json-" and 8 hex digits
// (check.js writeReports()), 21 bytes with the slash before it.
const REPORT_ROOM = "/.check.json-".length + 8;
const REPORT_MOST = PATH_MOST - REPORT_ROOM;

// The first name in `p` longer than a disk takes, with its size, or null.
// Its names are what lies between its slashes, and on Windows its
// backslashes too.
function longName(p) {
  for (const name of String(p).split(WINDOWS ? /[\\/]/ : "/")) {
    const size = nameSize(name);
    if (size > NAME_MOST) return { name, size };
  }
  return null;
}

// The refusal of a name past NAME_MOST in the value `given` of `what`, as
// "The video's path" or "--out", with what to do (`fix`), or null.
function nameRefused(what, given, fix) {
  const long = longName(given);
  return long ? new Error(`${what} holds a name of ${long.size} ${NAME_UNIT}, longer than the ${NAME_MOST} a disk takes in one name: ${cut(long.name)}. ${fix}`) : null;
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

module.exports = { PATH_MOST, NAME_MOST, NAME_UNIT, OUT_ROOM, OUT_MOST, REPORT_ROOM, REPORT_MOST, STAGE_ROOM, nameSize, pathSize, longName, nameRefused, asWritten, pathRefused };
