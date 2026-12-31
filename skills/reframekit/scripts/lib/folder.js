"use strict";

// The output folder.
//
// A run is put together in a hidden folder and moved in only when it
// succeeds, so a failed or stopped run leaves the output folder as it was.
// The hidden folder sits inside the output folder, so every move stays on
// one disk however the folder is mounted or linked. An output folder that
// is not there yet is made first, as mkdir makes any folder, so the umask
// and a default ACL of the folder above decide who else may open it, and
// it goes again when the run fails.
//
// A run killed outright (kill -9, or the system when memory runs out) while
// its files moved in left some of its files there and some of the earlier
// ones in its hidden folder. That folder keeps a record of the moves until
// they are done (recordMoves()), so the next run there puts the earlier
// files back before any work (sweep()). Until 0.2.2 it removed the hidden
// folder with the earlier files in it.
//
// Every run lists the files it leaves in its folder, with their sizes and
// a digest of each ("written" and "hashes"), in crop.json and
// formats.json. A later run replaces only the files still there as it
// wrote them, and is refused before any work when it would replace any
// other file; the files it moves aside at the end are looked at again
// then, so one changed while it rendered stops the move. A folder is an
// earlier run's when at least one of them is there, so a crop.json copied
// elsewhere claims nothing. crop.json also carries a digest of itself as
// written, so a crop.json edited by hand is never planned over, nor after
// it was rendered with --crop, which marks the crop.json it writes as
// edited.
//
// Both also say where the video is from the folder and its size
// ("source"). A folder holds the run of one video: another file of the
// same name somewhere else is another video, and the same file changed
// since is said to be so.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
// What a run says when the system has no file descriptor to give it, and
// the environment every program it starts is given, its PATH of whole
// folders alone.
const { SHORT, startEnv } = require("./tools");
const { cut } = require("./params");
// ps and lsof, which tell a process's start and its open files elsewhere
// than on Linux and Windows, are started by their whole paths, found in
// PATH's absolute folders only, once a run (program.js), never by their
// bare names, which the system would look up in the folder the run was
// started in where PATH holds an empty entry, "." or another relative one;
// where none is found, what they would tell cannot be told. Each is given
// PATH's absolute folders alone (tools.js startEnv()), as ffmpeg is.
const { findProgram } = require("./program");
const { holdWay } = require("./links");
const { homeOf } = require("./given");
const { parsed } = require("./json");
const { NAMES } = require("./places");
const { partName, otherPart } = require("./part");
const { PATH_MOST } = require("./paths");
const { notFile } = require("./errors");

const STAGE = ".reframekit-";
// In it, the folder the files a run replaces or removes are set aside in
// while its own move in, and the record of those moves (finishStage()).
const ASIDE = ".earlier";
const MOVES = ".moves";
const MOVES_MOST = 1048576;
// How long that record can speak of a run going on, in ms: the moves it is
// written right before take a moment.
const MOVES_TAKE = 60_000;
// How a run writes a file into its hidden folder: as a new one, never over a
// file that is there, nor through a link.
const NEW = { flag: "wx" };
const SHEET = /^sheet(-\d+)?\.png$/;
// The pictures to point at things on, eight at most, and those of what was
// followed (sheet.js).
const LOOKS = /^(?:look(-[2-8])?|followed)\.png$/;
// The folders of their own a check of one of this folder's files writes
// in, reframekit-check-<name> beside the file checked: reframekit-check-
// tiktok for tiktok.mp4, reframekit-check-formats for formats.json, as an
// agent's tool gives that place.
// A check's name has a file's letters and digits with dashes between (slug()),
// so a folder of someone else's whose name holds sentences is none, and what a
// run says of its folder holds none of them.
const CHECKS = /^reframekit-check-[\p{L}\p{N}\p{M}-]{1,90}$/u;
// The names of the files a run writes, a video's and a cover's by its place
// or its size (places.js), a GIF's by its own, and of the others it sets aside:
// a check's reports
// and its folder. A record of moves that someone else laid out can name any
// file of the folder, and has a run move and remove none but these.
const OURS = new RegExp(`^(?:crop\\.json|formats\\.json|FORMATS\\.md|(?:sheet|look)(?:-\\d{1,9})?\\.png|followed\\.png|(?:${NAMES.join("|")}|\\d{2,5}x\\d{2,5})(?:\\.mp4|-cover\\.jpg)|readme\\.gif)$`);
const isSetAside = (name) => OURS.test(name) || name === "CHECK.md" || name === "check.json" || CHECKS.test(name);
// The files a folder's own system leaves in it, which a run passes over:
// Finder's .DS_Store and the ._ files macOS writes on a disk of another
// kind, Windows' Thumbs.db and desktop.ini. Each is a file: a folder or a
// link of such a name is someone's, like any other entry.
const SYSTEM_NAME = (name) => name === ".DS_Store" || name.startsWith("._") || /^(thumbs\.db|desktop\.ini)$/i.test(name);
const SYSTEM = (name, folder) => {
  if (!SYSTEM_NAME(name)) return false;
  try {
    return fs.lstatSync(path.join(folder, name)).isFile();
  } catch {
    return false;
  }
};

// Whether `name` in `folder` is a folder itself, not a link to one or a
// file: only such an entry can be a run's hidden folder.
const isFolder = (folder, name) => {
  try {
    return fs.lstatSync(path.join(folder, name)).isDirectory();
  } catch {
    return false;
  }
};

// A folder name from a file's name, letters of any script kept (composed
// first, as macOS stores them decomposed), at most 80 bytes long.
function slug(file) {
  let s = path
    .basename(String(file))
    .normalize("NFC")
    .replace(/\.[^.]+$/, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
  if (Buffer.byteLength(s) > 80) {
    let cut = "";
    for (const ch of s) {
      if (Buffer.byteLength(cut + ch) > 80) break;
      cut += ch;
    }
    s = cut.replace(/-+$/, "");
  }
  return s || "video";
}

// The folder a run writes in by default, named for the video, and for the part
// of it the run is of (part.js), as reframekit-talk-12m30s-13m15s. A GIF for a
// README (`kind` "gif") and the video itself ("whole") have one of their own, as
// they have no windows and their sheet and their report would take the places of
// those the video's other files have.
const defaultOut = (video, part = null, kind = "") => `reframekit-${kind ? `${kind}-` : ""}${slug(video)}${part ? `-${partName(part)}` : ""}`;

// What a folder holds, and what is not made in one that holds something else.
const HOLDS = { gif: "the GIF for a README of an earlier run", whole: "the whole video of an earlier run", "": "the video files of an earlier run" };
const APART = { gif: "a GIF for a README has a folder of its own", whole: "the whole video has a folder of its own", "": "video files have a folder of their own" };

// A file a run opens under a name it picks itself: one of its own in a
// folder (a formats.json, a crop.json, a check.json, a hidden folder's
// .owner), or what another kit wrote beside the video or in the folder
// --brand gives (hints.js). It is read only as a regular file of `most`
// bytes at most, opened without waiting, so a named pipe or a device put
// there under such a name neither holds a run nor fills its memory, where
// a named pipe as an .owner held every run and dry run in the folder and a
// link to /dev/zero took one to 19.7 GB. And it is read only as the file of
// that name itself: a link there is refused, so a folder from someone else
// hands a run no file of another folder. `follow` is for a file the person
// gave, whose links are theirs. readJson() gives what JSON.parse makes of
// it, or null for anything else.
const JSON_MOST = 64 * 1048576;
const OWNER_MOST = 4096;
// The words for a link a run does not follow, and whether an entry is one.
const LINK = "a link, which reframekit follows only for a file it is given";
const LINKED = `it is ${LINK}`;
const isLink = (file) => {
  try {
    return fs.lstatSync(file).isSymbolicLink();
  } catch {
    return false;
  }
};
// What such a file holds, or an error: the system's, or one whose code is
// ENOTFILE for a named pipe, a socket or a device, ELINK for a link that is
// not followed, or EFBIG for a file past `most` bytes, read one byte past
// that at most.
function readBytes(file, { follow = false, most = JSON_MOST } = {}) {
  const { O_RDONLY, O_NOFOLLOW = 0, O_NONBLOCK = 0 } = fs.constants;
  const linked = () => Object.assign(new Error(LINKED), { code: "ELINK" });
  // Windows opens a link all the same, so the entry is looked at first.
  if (!follow && !O_NOFOLLOW && fs.lstatSync(file).isSymbolicLink()) throw linked();
  const other = (what) => Object.assign(new Error(follow ? `it is ${what}, and reframekit reads files: save what it gives to one` : "it is no regular file"), { code: "ENOTFILE" });
  let fd;
  try {
    fd = fs.openSync(file, O_RDONLY | O_NONBLOCK | (follow ? 0 : O_NOFOLLOW));
  } catch (err) {
    throw !follow && err.code === "ELOOP" ? linked() : err.code === "ENXIO" ? other("a socket or a device") : err;
  }
  try {
    const stat = fs.fstatSync(fd);
    if (stat.isDirectory()) throw Object.assign(new Error("it is a folder"), { code: "EISDIR" });
    if (!stat.isFile()) throw other(notFile(stat));
    const buf = Buffer.alloc(Math.min(stat.size, most) + 1);
    let got = 0;
    for (let n; got < buf.length && (n = fs.readSync(fd, buf, got, buf.length - got, null)) > 0; ) got += n;
    if (got > most) throw Object.assign(new Error(`it holds more than ${Math.round(most / 1048576)} MiB`), { code: "EFBIG" });
    return buf.subarray(0, got);
  } finally {
    fs.closeSync(fd);
  }
}
const readText = (file, how = {}) => readBytes(file, how).toString("utf8");
// What a file a person gives by a path holds, as --crop, --cuts, --steps and a
// check's --captions do: a link is followed, and what a shell hands over, as
// <(...) gives /dev/fd/63, is read until it ends. A named pipe on a disk is
// refused: a read of one waits until something writes to it and holds the
// whole process while it does, so that not even Ctrl-C ends the run.
const HANDED = /^\/(?:dev\/(?:fd\/\d+|stdin)|proc\/(?:self|\d+)\/fd\/\d+)$/;
const readGiven = (file) => (HANDED.test(file) ? fs.readFileSync(file) : readBytes(file, { follow: true }));
function readJson(file, how = {}) {
  try {
    return parsed(readText(file, how));
  } catch {
    return null;
  }
}
const readOwner = (file) => readJson(file, { most: OWNER_MOST });

const marked = (raw) => Boolean(raw) && typeof raw === "object" && !Array.isArray(raw) && "reframekit" in raw;

// A short digest of crop.json without its own digest, as JSON.stringify
// writes it: the same for the file read back, whatever its spacing.
function digestOf(raw) {
  const rest = { ...raw };
  delete rest.digest;
  return crypto.createHash("sha256").update(JSON.stringify(rest)).digest("hex").slice(0, 16);
}

// A crop.json whose windows were set by hand: edited since reframekit
// wrote it, so its digest no longer matches, or written by a run that
// rendered such a crop.json, which marks it "edited" so the mark outlives
// the new digest.
const asWritten = (raw) => typeof raw.digest === "string" && raw.digest === digestOf(raw);
const handMade = (raw) => marked(raw) && (raw.edited === true || !asWritten(raw));

// The crop.json a clip's own was cut from, by its path from the clip's folder
// `dir`, for a run of a part of the video (part.js) whose windows were set by
// hand in that other file, `given` its path and `whole` what it held: null for
// one of any other run. The hand's work lies in the plan then, so the next run
// with that same plan, its windows moved once more, may write over the clip's.
// A clip rendered with its own crop.json keeps the plan that one names, where
// nobody changed it. What a shell hands over is no file to know again.
function planBehind(dir, { given, whole, ownCrop }) {
  if (ownCrop) return planOf(whole);
  return sizeOf(real(given)) === null ? null : pathFrom(dir, given);
}

// The plan a folder's crop.json names, where that stands as the run wrote it.
const planOf = (raw) => (marked(raw) && typeof raw.plan === "string" && asWritten(raw) ? raw.plan : null);

// The size of a file, or null for what is no file, a link, a folder or
// nothing at all: never a number, which a formats.json or a check.json
// could give too. It was -1, so one that gave a link, or someone's folder,
// a size of -1 had it taken for the run's own file, and the link's target
// measured or the folder removed.
const sizeOf = (file) => {
  try {
    const st = fs.lstatSync(file);
    return st.isFile() ? st.size : null;
  } catch {
    return null;
  }
};

// A path with its links followed, or as it is when it is not there.
const real = (p) => {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return path.resolve(p);
  }
};

// Where a file is from a folder, as a run records its video: the same
// whatever way the folder and the file are named on the command line,
// through links or with .. in them, and before the folder is made, as /tmp is
// a link on a Mac.
function pathFrom(folder, file) {
  return path.relative(realOf(folder), real(file)).split(path.sep).join("/");
}

// A path with its links followed, also for one that is not there yet: the
// real path of the nearest folder above it that is there, and the rest as
// given.
function realOf(p) {
  const full = path.resolve(String(p));
  const rest = [];
  for (let at = full; ; ) {
    try {
      return path.join(fs.realpathSync.native(at), ...rest);
    } catch {
      const up = path.dirname(at);
      if (up === at) return full;
      rest.unshift(path.basename(at));
      at = up;
    }
  }
}

// A path as a run reframekit suggests gives it: in the parameters of the
// render FORMATS.md and the summary give (report.js nextParams()). It is
// given from the folder the run was started in, `start`, never whole,
// since a whole path names every folder above that one: a hosted job runs
// in a folder of its own and is given its files by whole paths there, so
// the FORMATS.md it kept, which the person downloads, named the worker's
// disk. It starts with ./, or with ../ where it leads out of that folder,
// so no name reads as an option; the folder itself is ., and a path on
// another drive, which no relative path leads to, stays whole.
// The system gives the run that folder as its real one (process.cwd()),
// while a whole path can reach it through a link, as makersmcp starts a
// kit in its base folder and names the files through that folder as it
// names it, a link where its out folder is one. A route from the real
// folder by the path's own names goes up and back down through that link,
// which makersmcp reads from its own name of the folder and misses. So a
// path under the start folder by its own names keeps them, and any other
// is given from the highest folder on its way whose real place is the
// start folder or lies under it, with the names below that folder kept,
// so the route never goes up. A path with no such folder on its way lies
// outside, and is given from the real folder of its own folder, its name
// kept, as the system walks it.
function fromStart(file, start = process.cwd()) {
  const full = path.resolve(start, String(file));
  const home = realOf(start);
  const up = (rel) => path.isAbsolute(rel) || rel === ".." || rel.startsWith(`..${path.sep}`);
  const shown = (rel) => (!rel ? "." : up(rel) ? rel : `.${path.sep}${rel}`);
  const named = path.relative(path.resolve(start), full);
  if (!up(named)) return shown(named);
  const reals = realsOf(full);
  if (reals.get(full) === home) return ".";
  // Whether a real place is the start folder or lies under it, as
  // path.relative() from that folder tells it, which on Windows compares
  // the names in any letters: told by its start, so each folder on the way
  // costs no more than its name, and only the highest is given a route.
  const fold = path.sep === "\\" ? (p) => p.toLowerCase() : (p) => p;
  const inHome = fold(home);
  const inside = (real) => {
    const p = fold(real);
    return p === inHome || p.startsWith(inHome.endsWith(path.sep) ? inHome : `${inHome}${path.sep}`);
  };
  const folders = [];
  for (let at = path.dirname(full); ; at = path.dirname(at)) {
    folders.push(at);
    if (path.dirname(at) === at) break;
  }
  const highest = folders.reverse().find((at) => inside(reals.get(at)));
  if (highest !== undefined) return shown(path.join(path.relative(home, reals.get(highest)), path.relative(highest, full)));
  const rel = path.relative(home, path.join(reals.get(path.dirname(full)), path.basename(full)));
  return path.isAbsolute(rel) ? full : shown(rel);
}

// realOf() of `full` and of every folder on its way to the root, by path,
// found in one walk up: the nearest of them the system resolves gives its
// real path, each below it that path and the names below, and each above
// it its own, as realOf() gives them. A path outside the start folder made
// fromStart() call realOf() for each folder on its way, and realOf() walk
// up again from there, so a path of 2,000 folders that are not there took
// 20 s, and one of the 128 KiB a command line's word may hold, hours.
function realsOf(full) {
  const chain = [];
  for (let at = full; ; at = path.dirname(at)) {
    chain.push(at);
    if (path.dirname(at) === at) break;
  }
  const reals = new Map();
  let found = chain.length;
  for (let i = 0; i < chain.length; i++) {
    try {
      reals.set(chain[i], fs.realpathSync.native(chain[i]));
      found = i;
      break;
    } catch {
      // Not there: the nearest folder above it that is says.
    }
  }
  if (found === chain.length) {
    for (const at of chain) reals.set(at, at);
    return reals;
  }
  // Below it, its real path and the rest of the path's own names, which
  // path.join() would join to the same text: they are the names of a path
  // made whole, with no . or .. among them and one separator between each
  // two. Joined so, rather than by path.join() for each folder, which built
  // a text of thousands of pieces for each.
  const base = chain[found];
  const real = reals.get(base);
  const from = base.endsWith(path.sep) ? base.length : base.length + 1;
  for (let i = found - 1; i >= 0; i--) {
    const rest = chain[i].slice(from);
    reals.set(chain[i], real.endsWith(path.sep) ? `${real}${rest}` : `${real}${path.sep}${rest}`);
  }
  for (let i = found + 1; i < chain.length; i++) reals.set(chain[i], realOf(chain[i]));
  return reals;
}

// What a file holds, to tell later whether it changed: { bytes, hash },
// the hash the first 16 hex digits of the SHA-256 of its bytes, or of its
// first and last MiB for a file over 16 MiB, so a long MP4 is not read
// whole (an edit of one keeps its size seldom, and its index and tags sit
// at its start or end). null when it is not a file.
const MIB = 1024 * 1024;
const hashed = (hash) => hash.digest("hex").slice(0, 16);
function printOf(file) {
  const { O_RDONLY, O_NOFOLLOW = 0, O_NONBLOCK = 0 } = fs.constants;
  let fd = null;
  try {
    if (!fs.lstatSync(file).isFile()) return null;
    fd = fs.openSync(file, O_RDONLY | O_NONBLOCK | O_NOFOLLOW);
    const st = fs.fstatSync(fd);
    if (!st.isFile()) return null;
    const hash = crypto.createHash("sha256");
    const buf = Buffer.alloc(MIB);
    const read = (from, to) => {
      for (let at = from; at < to; ) {
        const got = fs.readSync(fd, buf, 0, Math.min(MIB, to - at), at);
        if (got <= 0) break;
        hash.update(buf.subarray(0, got));
        at += got;
      }
    };
    if (st.size <= 16 * MIB) read(0, st.size);
    else {
      read(0, MIB);
      read(st.size - MIB, st.size);
    }
    return { bytes: st.size, hash: hashed(hash) };
  } catch {
    return null;
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
}

// The same for bytes read already, as a file given to the run is read
// once: what the run went by, however that file changes after.
function printOfBytes(bytes) {
  const hash = crypto.createHash("sha256");
  if (bytes.length <= 16 * MIB) hash.update(bytes);
  else hash.update(bytes.subarray(0, MIB)).update(bytes.subarray(bytes.length - MIB));
  return { bytes: bytes.length, hash: hashed(hash) };
}

// What a folder holds: its files (the hidden folders of runs and the
// system's files left out), the earlier run there and the files of it
// still as it wrote them, and a check's report; and `prints`, what each of
// its files the run may replace or remove held, to tell at the end
// whether it changed meanwhile. `shown` names the folder in an error. The
// crop.json there is read through a link only when it is the one given with
// --crop (`ownCrop`), as when a crop.json is kept elsewhere and linked here.
// `places`, for a dry run, is where the files are that a run finds in the
// folder once it has undone a killed run's moves (placesAfter()), and `at`
// gives the place of each name; `aside`, for both, the lists of an earlier
// run's files that could not go back into the folder (listsAside(),
// listsKept()).
function survey(full, shown = full, { ownCrop = false, places = new Map(), aside = [] } = {}) {
  const at = (n) => places.get(n) || path.join(full, n);
  if (!fs.existsSync(full)) return { exists: false, names: [], run: null, own: new Set(), checks: {}, prints: {}, at };
  let all;
  try {
    all = fs.readdirSync(full);
  } catch (err) {
    throw new Error(`Cannot read ${shown}: ${WHY[err.code] || err.message}; pick another folder with --out`);
  }
  const names = [...new Set([...all, ...places.keys()])].filter((n) => !n.startsWith(STAGE) && !SYSTEM(n, full) && places.get(n) !== null);
  const formats = names.includes("formats.json") ? readJson(at("formats.json")) : null;
  const crop = names.includes("crop.json") ? readJson(at("crop.json"), { follow: ownCrop }) : null;
  const listed = (raw) => marked(raw) && raw.written && typeof raw.written === "object" && !Array.isArray(raw.written);
  const own = new Set();
  const prints = {};
  const print = (n) => (Object.hasOwn(prints, n) ? prints[n] : (prints[n] = printOf(at(n))));
  for (const raw of [formats, crop, ...aside.map((file) => readJson(file))]) {
    if (!listed(raw)) continue;
    const hashed = raw.hashes && typeof raw.hashes === "object" && !Array.isArray(raw.hashes) ? raw.hashes : {};
    for (const [name, bytes] of Object.entries(raw.written)) {
      const n = path.basename(String(name));
      if (n === "crop.json" || n === "formats.json" || !names.includes(n)) continue;
      // At the size the run wrote it, and with the content, where the run
      // recorded a hash (runs of 0.1.0 before that recorded none).
      if (typeof bytes !== "number" || sizeOf(at(n)) !== bytes) continue;
      const hash = Object.hasOwn(hashed, name) ? hashed[name] : undefined;
      if (hash !== undefined && !(print(n) && print(n).hash === hash)) continue;
      own.add(n);
      print(n);
    }
  }
  let run = null;
  if (own.size) {
    if (listed(formats)) own.add("formats.json");
    if (listed(crop)) own.add("crop.json");
    for (const n of ["formats.json", "crop.json"]) if (own.has(n)) print(n);
    // The video the run was of: crop.json's word first, as a plan after a
    // render writes only crop.json.
    const source = [crop, formats].map((raw) => (listed(raw) && raw.source && typeof raw.source.file === "string" ? raw.source : null)).find(Boolean);
    run = {
      video: (listed(crop) && crop.video) || (listed(formats) && formats.video) || null,
      file: source ? source.file : null,
      bytes: source && typeof source.bytes === "number" ? source.bytes : null,
      formats: listed(formats) && Array.isArray(formats.files) ? formats : null,
      // Whether it was of a GIF for a README (readme.js), which writes no
      // crop.json, or of the video itself.
      kind: !listed(crop) && Boolean(formats && formats.gif) ? "gif" : own.has("whole.mp4") || (listed(formats) && Array.isArray(formats.files) && formats.files.some((f) => f && f.place === "whole")) ? "whole" : "",
      // The part of the video it was of, and how long that was.
      part: listed(crop) ? partRan(crop, crop.duration) : partRan(formats, formats && formats.source && formats.source.seconds),
      // crop.json as reframekit wrote it, or edited since.
      cropEdited: own.has("crop.json") && handMade(crop),
      // The plan its windows were cut from (planBehind()).
      plan: planOf(crop),
    };
  }
  // A check's report: check.json says it is reframekit's, and the size of
  // the CHECK.md it wrote with it.
  const check = names.includes("check.json") ? readJson(at("check.json")) : null;
  if (marked(check)) {
    own.add("check.json");
    print("check.json");
    if (reportWritten(path.dirname(at("CHECK.md")), check)) {
      own.add("CHECK.md");
      print("CHECK.md");
    }
  }
  // One that is a link is not read, so whether the CHECK.md beside it is the
  // check's cannot be told: a run leaves the two and says so.
  const unread = names.includes("check.json") && isLink(at("check.json"));
  // The check of one of the run's files, or of its formats.json, in a
  // folder of its own: when it holds that check's two reports and nothing
  // else, it is the folder's, and the file it checked is kept with it, so
  // a run that makes that file again removes the check.
  const checks = {};
  for (const n of names) {
    if (!CHECKS.test(n)) continue;
    const of = checkedIn(at(n));
    if (of && (of === "formats.json" || own.has(of))) {
      own.add(n);
      checks[n] = of;
      prints[n] = { of, inside: { "check.json": printOf(path.join(at(n), "check.json")), "CHECK.md": printOf(path.join(at(n), "CHECK.md")) } };
    }
  }
  return { exists: true, names, run, own, checks, prints, unread, at };
}

// The part of the video a crop.json or a formats.json says its run was of.
function partRan(raw, duration) {
  const time = (t) => (typeof t === "number" && t >= 0 ? t : null);
  return { from: time(raw && raw.from), to: time(raw && raw.to), duration: time(duration) };
}

// Whether the CHECK.md in `dir` is the one the check.json there says the
// check wrote: at its size, and with its content where it gives a hash.
function reportWritten(dir, check) {
  const md = check && check.written && check.written["CHECK.md"];
  if (typeof md !== "number" || sizeOf(path.join(dir, "CHECK.md")) !== md) return false;
  const hash = check.hashes && typeof check.hashes === "object" ? check.hashes["CHECK.md"] : undefined;
  if (hash === undefined) return true;
  const p = printOf(path.join(dir, "CHECK.md"));
  return Boolean(p) && p.hash === hash;
}

// The name of the file beside it that a folder of a check holds the check
// of, when it holds that check's two reports and nothing else (but the
// system's own files); else null.
function checkedIn(at) {
  try {
    if (!fs.lstatSync(at).isDirectory()) return null;
    const inside = fs.readdirSync(at).filter((n) => !SYSTEM(n, at));
    const report = readJson(path.join(at, "check.json"));
    if (!marked(report) || typeof report.checked !== "string" || sizeOf(path.join(at, "check.json")) === null) return null;
    const of = /^\.\.\/([^/\\]+)$/.exec(report.checked);
    if (!of || of[1] === "." || of[1] === "..") return null;
    return inside.every((n) => n === "check.json" || (n === "CHECK.md" && reportWritten(at, report))) ? of[1] : null;
  } catch {
    return null;
  }
}

const WHY = { EACCES: "permission denied", EPERM: "permission denied", EROFS: "the disk is read-only", ENOTDIR: "a file is in the way", ENAMETOOLONG: "the name is too long for this disk", ENOSPC: "no space is left on the disk", EDQUOT: "the disk quota is used up" };

// Why a folder cannot be written, or null when it can: it, or the nearest
// folder above it that exists, has to be a folder that takes new files. A
// drive or a share that is not there stops the walk at its root, and a
// link that leads nowhere stops it there, since mkdir cannot make a
// folder through it.
function unwritable(full) {
  let at = full;
  for (;;) {
    let link = false;
    try {
      link = fs.lstatSync(at).isSymbolicLink();
    } catch {
      // Not there.
    }
    if (fs.existsSync(at)) break;
    if (link) {
      const name = at === full ? "it" : at;
      try {
        fs.statSync(at);
      } catch (err) {
        if (err.code === "ELOOP") return `${name} is a link that leads back to itself`;
      }
      let to = "";
      try {
        to = fs.readlinkSync(at);
      } catch {
        // Left out of the words.
      }
      return `${name} is a link to ${to || "a place"}, which is not there`;
    }
    const up = path.dirname(at);
    if (up === at) return `${at} is not there`;
    at = up;
  }
  try {
    if (!fs.statSync(at).isDirectory()) return WHY.ENOTDIR;
    fs.accessSync(at, fs.constants.W_OK);
    return null;
  } catch (err) {
    return WHY[err.code] || err.message;
  }
}

// The way to the folder a run or a check writes in, `dir` as it was given or
// as the run names it, held from the moment it is made (links.js holdWay()).
// `files` are those the run was given. Its wrong() says why reframekit writes
// nothing there, or null: a link could lead the files elsewhere, as one a
// project or an archive brought, or the folder is no longer the one it was. It
// is asked before any work, and again right before each step that makes, moves
// or removes something in that folder or around it, as a name can lead to
// another folder a moment after a look at it (kit lessons 3.35). Until the run
// has made a folder there it is asked with `made` false: one above that another
// run made for its own, and took away again as it failed, is then made anew.
const wayTo = (dir, files = []) => holdWay(dir, { kit: "reframekit", files: files.filter(Boolean), homeOf });

function mayWrite(dir, way, made = true) {
  const why = way.wrong({ made });
  if (why) throw new Error(`Cannot write to ${dir}: ${why}`);
}
function checkWritable(full, dir, way = wayTo(dir)) {
  const why = unwritable(full);
  if (why) throw new Error(`Cannot write to ${dir}: ${why}`);
  mayWrite(dir, way);
}

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err.code === "EPERM";
  }
};

// When a process started, to tell it from a later one that has its id: on
// Linux the boot and the clock tick it started at, elsewhere but Windows
// what ps says; null when it cannot be told.
function startOf(pid) {
  try {
    if (process.platform === "linux") {
      const boot = fs.readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim();
      const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
      const ticks = stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
      return ticks ? `${boot}:${ticks}` : null;
    }
    if (process.platform === "win32") return null;
    const ps = findProgram("ps");
    if (!ps) return null;
    const r = require("node:child_process").spawnSync(ps, ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8", timeout: 10_000, env: startEnv() });
    return r.status === 0 && r.stdout.trim() ? r.stdout.trim() : null;
  } catch {
    return null;
  }
}

// Whether the process `pid` holds the hidden folder `stage` open, as a run
// holds its own from the start to the end (openStage()): true, false, or
// null where that cannot be told. On Linux its open files are read in
// /proc, which only a process of the same user gives, so a process of
// another user, which runs no run of this user's, is false; elsewhere but
// Windows lsof tells, for a process of the same user, as ps tells the
// user.
function holds(pid, stage) {
  let real;
  try {
    real = fs.realpathSync.native(stage);
  } catch {
    return false;
  }
  if (process.platform === "linux") {
    let fds;
    let own;
    try {
      own = fs.statSync(stage, { bigint: true });
      fds = fs.readdirSync(`/proc/${pid}/fd`);
    } catch {
      return false;
    }
    for (const fd of fds) {
      try {
        const at = `/proc/${pid}/fd/${fd}`;
        if (fs.readlinkSync(at) === real) return true;
        // On a disk that ignores letter case Linux says that path in the
        // letters each name was first looked up with, and what is open there
        // is the folder all the same.
        const one = fs.statSync(at, { bigint: true });
        if (one.isDirectory() && one.dev === own.dev && one.ino === own.ino) return true;
      } catch {
        // Closed meanwhile.
      }
    }
    return false;
  }
  const { spawnSync } = require("node:child_process");
  const psFile = findProgram("ps");
  if (!psFile) return null;
  const ps = spawnSync(psFile, ["-o", "uid=", "-p", String(pid)], { encoding: "utf8", timeout: 10_000, env: startEnv() });
  if (ps.status !== 0 || !ps.stdout.trim()) return null;
  if (typeof process.getuid === "function" && Number(ps.stdout.trim()) !== process.getuid()) return false;
  const lsofFile = findProgram("lsof");
  if (!lsofFile) return null;
  const lsof = spawnSync(lsofFile, ["-a", "-p", String(pid), "-d", "^txt", "-Fn"], { encoding: "utf8", timeout: 10_000, env: startEnv() });
  if (lsof.error || lsof.status === null) return null;
  return lsof.stdout.split("\n").includes(`n${real}`);
}

// Whether the run an owner file names is still going on: its process is
// there, on this machine, it started when the owner file says, and it
// holds the hidden folder `stage` open, as every run holds its own however
// it was started (node with the script or a link to it, the command
// installed, a program that calls the library's reframe()). So neither a
// later process that took the id of a killed run (after a restart, say)
// nor an owner file that names another process, as one put there with
// {"pid": 1} or with a process's true start to stop every run in the
// folder, counts: its hidden folder is removed as a killed run's. Where
// the hold cannot be told, a process of that id started then counts. On
// Windows, where neither a process's start nor its open files can be
// told, a process of that id counts, as a run there writes no start.
//
// The process of a run under another name of the computer, as each container
// has a name of its own and a Mac can take one from its network, or of one on
// another computer that shares the disk, cannot be looked at. Such a run
// counts while its record of the moves is new (movesAt()).
function going(owner, stage) {
  if (!owner || typeof owner.pid !== "number") return false;
  if (owner.host !== os.hostname()) {
    const at = movesAt(stage);
    return at !== null && Math.abs(Date.now() - at) < MOVES_TAKE;
  }
  if (owner.pid === process.pid || !alive(owner.pid)) return false;
  if (process.platform === "win32") return true;
  if (typeof owner.started !== "string" || startOf(owner.pid) !== owner.started) return false;
  return holds(owner.pid, stage) !== false;
}

// The hidden folders in `folder`: its folders named like one, never a
// link of such a name, which a run would follow out of the folder.
function stagesIn(folder) {
  try {
    return fs.readdirSync(folder).filter((n) => n.startsWith(STAGE) && isFolder(folder, n));
  } catch {
    return [];
  }
}

// The runs going on in `folder`, by their hidden folders, read only: each
// owner file with the hidden folder's name (`stage`).
function running(folder) {
  const names = stagesIn(folder);
  return names.map((name) => ({ name, owner: readOwner(path.join(folder, name, ".owner")) })).filter((x) => going(x.owner, path.join(folder, x.name))).map((x) => ({ ...x.owner, stage: x.name }));
}

// When the run of a hidden folder wrote the record of its moves, in ms since
// 1970, or null where this user's run wrote none there.
const mine = (uid) => typeof process.getuid !== "function" || uid === process.getuid();
function movesAt(stage) {
  try {
    const st = fs.lstatSync(path.join(stage, MOVES));
    return st.isFile() && mine(st.uid) ? st.mtimeMs : null;
  } catch {
    return null;
  }
}

// Each hidden folder in `folder` that this user made, as one another user made
// is theirs to remove, given to `look` as { at, held, owner }: held open from
// the look at it to its end, so what goes or is undone is the very folder
// whose owner file was read (removeStage()), `owner` what that file says. The
// folder they are in is held as well (`home`), so that what goes back goes
// into the very one they were found in (undo()).
function eachStage(folder, look) {
  let home;
  try {
    home = openFolder(real(folder));
  } catch {
    // Not there, or not this user's to read.
    return;
  }
  try {
    for (const name of stagesIn(reach(home, folder))) {
      const at = path.join(folder, name);
      let held;
      try {
        held = openFolder(path.join(reach(home, folder), name));
      } catch {
        // Gone meanwhile, or not this user's to open: left as it is.
        continue;
      }
      try {
        if (held.folder && mine(held.uid)) look({ at, held, home, owner: readOwner(path.join(reach(held, at), ".owner")) });
      } finally {
        letGo(held);
      }
    }
  } finally {
    letGo(home);
  }
}

// Each of them whose run is over, as after a kill that left no time to clean
// up, and with `live` those of runs that go on too, given as { at, held, home,
// live }.
// One without its owner file is left for the person to take: it keeps a run's
// finished files after a failed move, or earlier files that could not go back.
// One of another computer is left too, but where it holds a record of moves,
// as nothing else tells whether its run is over.
function eachLeft(folder, look, { live = false } = {}) {
  eachStage(folder, ({ at, held, home, owner }) => {
    if (!owner || typeof owner.pid !== "number" || (owner.host !== os.hostname() && movesAt(reach(held, at)) === null)) return;
    const on = going(owner, at);
    if (live || !on) look({ at, held, home, live: on });
  });
}

// Clears what runs that are over left in `folder`: the moves of one killed
// outright in the middle of them are undone (undo()), and the hidden folders
// go. While another run is going on there, half done moves wait for the run
// after it, as this one stops. `video` is the video this run is given, which
// stays where it is, `shown` names the folder in an error, and `way` is the
// way there. Returns the runs going on (`live`, as running() gives them) and
// what was undone in each hidden folder (`undone`, as unfinished() gives it).
function sweep(folder, video = null, shown = folder, way = wayTo(folder)) {
  const live = running(folder);
  const undone = [];
  const given = video && idOf(video);
  eachLeft(folder, ({ at, held, home }) => {
    // From here on each step is one in the folders held, so they have to be
    // those the way leads to.
    mayWrite(shown, way);
    if (!still(home, folder)) throw new Error(`Cannot write to ${shown}: another folder came in its place while the run worked`);
    const stage = reach(held, at);
    let found;
    try {
      if (live.length && undoing(stage, folder, given)) return;
      found = undo(held, at, home, folder, given);
    } catch (err) {
      throw new Error(`Cannot put ${shown} back as it was before a reframekit run that was killed while its files moved in: ${err.code === "EBUSY" ? "a program holds one of its files open" : WHY[err.code] || err.message}`);
    }
    if (someOf(found)) undone.push({ at, ...found });
    // Files set aside that cannot go back stay where they are, with no owner
    // file, so that no later run removes them.
    if (found && found.stay.length) {
      clear(held, at, ASIDE);
      reopen(held, at);
    } else removeStage(at, held);
  });
  return { live, undone };
}

// ─── the moves of a run killed in the middle of them ───────────────────────

const namesIn = (folder) => {
  try {
    return fs.readdirSync(folder);
  } catch {
    return [];
  }
};

// Whether undoing() found anything to undo or to leave aside.
const someOf = (found) => Boolean(found) && found.back.length + found.gone.length + found.stay.length > 0;

// The record a run leaves in its hidden folder before the first of its
// files moves: each new file by its name, in the order they move, with what it
// holds and when it was written, as `files` gives them, and whether the folder
// holds one of that name (`listed`), which goes aside (`over`). A disk with no
// room for the record takes the files all the same. `way` gives the way into
// the hidden folder, for the write and for the removal of one cut short.
function recordMoves(way, files, listed) {
  try {
    fs.writeFileSync(path.join(way(), MOVES), JSON.stringify(Object.fromEntries(files.map(([name, was]) => [name, { ...was, over: listed.includes(name) }]))), NEW);
  } catch {
    fs.rmSync(path.join(way(), MOVES), GO);
  }
}
function movesOf(stage) {
  const raw = readJson(path.join(stage, MOVES), { most: MOVES_MOST });
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  return new Map(Object.entries(raw).filter(([name, was]) => OURS.test(name) && was && typeof was === "object"));
}

// What a run killed while its files moved in left to undo in `folder`, read
// only, or null where they did not stop half way. `stage` is its hidden
// folder, as reached. They did where one of the files its record names is
// still in there; where there is no record, as reframekit 0.2.2 kept none
// and a full disk takes none, where a finished file is and one set aside
// beside it. Returns the names set aside that go `back`, as their place is
// free or holds the very file that run moved in, that run's own files that
// are `gone` then, where the folder held none of the name before, and those
// set aside that `stay`, as another file has their place now. That run moved
// its files in the order of its record, so one that comes after a file still
// in there was put in the folder by the person, who took it out of there, and
// stays. The video this run is given (`given`, idOf()) stays as it is; a
// crop.json given was read before, and what was read is rendered.
function undoing(stage, folder, given = null) {
  const aside = isFolder(stage, ASIDE) ? namesIn(path.join(stage, ASIDE)).filter(isSetAside) : [];
  const record = movesOf(stage);
  const left = namesIn(stage).filter((name) => OURS.test(name));
  const order = record ? [...record.keys()] : [];
  const first = order.findIndex((name) => left.includes(name));
  if (record ? first < 0 : !(left.length && aside.length)) return null;
  const entry = (name) => fs.lstatSync(path.join(folder, name), { throwIfNoEntry: false });
  const moved = (name) => {
    const was = order.indexOf(name) < first ? record.get(name) : null;
    const now = was ? entry(name) : null;
    return Boolean(now) && now.isFile() && Math.abs(now.mtimeMs - was.mtime) <= 2000 && samePrint(printOf(path.join(folder, name)), was) && !(given && given === idOf(path.join(folder, name)));
  };
  const back = aside.filter((name) => !entry(name) || moved(name));
  const gone = order.filter((name) => !record.get(name).over && !aside.includes(name) && moved(name));
  // Of runs that start here at once, another can have put a file back since
  // the names were read.
  const stay = aside.filter((name) => !back.includes(name) && fs.lstatSync(path.join(stage, ASIDE, name), { throwIfNoEntry: false }));
  return { back, gone, stay };
}

// Undoes them. Each earlier file goes back by one rename, over what that run
// put in its place, and never out of the folder again, so two runs that
// start there at once lose nothing between them, and one killed as it does
// this leaves the rest to the next. The record goes last, before the hidden
// folder does. That one is given held, as `held` at `at`, and so is the folder
// it is in, as `home`, and .earlier is held here, for each step to be one in
// these very folders (through()).
function undo(held, at, home, folder, given) {
  const found = undoing(reach(held, at), reach(home, folder), given);
  if (!found) return null;
  const aside = path.join(at, ASIDE);
  let old = null;
  const step = (make) => {
    try {
      make({ home: through(home, folder, "that folder"), own: through(held, at, HIDDEN), old: old && through(old, aside, `${ASIDE} in ${HIDDEN}`) });
    } catch (err) {
      // Done meanwhile, by another run that started here.
      if (err.code !== "ENOENT") throw err;
    }
  };
  try {
    if (found.back.length) step(({ own }) => (old = hold(path.join(own, ASIDE), `${ASIDE} in ${HIDDEN}`)));
    for (const name of found.gone) step(({ home }) => fs.unlinkSync(path.join(home, name)));
    for (const name of old ? found.back : []) step(({ old, home }) => move(path.join(old, name), path.join(home, name)));
    // One that is a folder, which no run makes, goes too.
    step(({ own }) => removeEntry(path.join(own, MOVES)));
  } finally {
    if (old) letGo(old);
  }
  return found;
}

// The same, read only, for a dry run, which undoes nothing: what a run would
// undo in `folder`, by hidden folder, each { at, back, gone, stay }.
function unfinished(folder, video = null) {
  const list = [];
  const given = video && idOf(video);
  eachLeft(folder, ({ at, held }) => {
    const found = undoing(reach(held, at), folder, given);
    if (someOf(found)) list.push({ at, ...found });
  });
  return list;
}

// Whether a check would find `folder` half changed, read only: "killed" where
// a run that is over left it so, "moving" where one can be at it still, null
// where neither is.
function halfChanged(folder) {
  let found = null;
  const look = ({ at, held, live }) => {
    if (found !== "killed" && someOf(undoing(reach(held, at), folder))) found = live ? "moving" : "killed";
  };
  eachLeft(folder, look, { live: true });
  return found;
}

// Where a run finds each file it puts back, by name, before it does, with
// null for a file that is gone then.
const placesAfter = (list) => new Map(list.flatMap(({ at, back, gone }) => [...back.map((name) => [name, path.join(at, ASIDE, name)]), ...gone.map((name) => [name, null])]));

// The crop.json and the formats.json of an earlier run that could not go
// back, as the person had edited the killed run's own by then: they list the
// earlier files that did. Those of a folder about to be put back (`list`), and
// those an earlier run left in a hidden folder for good, which has no owner
// file (sweep(), finishStage()): each run after it reads them there too.
const LISTS = ["crop.json", "formats.json"];
const listsAside = (list) => list.flatMap(({ at, stay }) => LISTS.filter((name) => stay.includes(name)).map((name) => path.join(at, ASIDE, name)));
function listsKept(folder) {
  const kept = [];
  eachStage(folder, ({ at, held, owner }) => {
    if (!owner && isFolder(reach(held, at), ASIDE)) kept.push(...LISTS.map((name) => path.join(at, ASIDE, name)));
  });
  return kept;
}

// Where a file given is, for a dry run, and what a run would undo before it
// reads it (`undone`, as unfinished() gives it): one that a killed run had set
// aside, in the moment before its own took the name, is put back first, but
// not where its folder may not be written in (wayTo()).
function placeOf(file, video = null) {
  if (!file || fs.existsSync(file) || wayTo(path.dirname(file), [video]).wrong()) return { file, undone: [] };
  const undone = unfinished(path.dirname(path.resolve(file)), video);
  return { file: placesAfter(undone).get(path.basename(file)) || file, undone };
}

// What was undone (sweep()), in words, each hidden folder in one or two
// sentences: `where` names the folder. With `would`, what a run would undo
// (unfinished()). The hidden folder is named where its name is one a run gives
// (makeStage(), and mkdtemp before it), as anyone may have made a folder there
// whose name goes on in words.
const RUN_STAGE = /^\.reframekit-[0-9A-Za-z]{6,8}$/;
const named = (names) => {
  const shown = names.length > 6 ? [...names.slice(0, 5), `${names.length - 5} more`] : names;
  return shown.length > 1 ? `${shown.slice(0, -1).join(", ")} and ${shown[shown.length - 1]}` : shown[0];
};
const undoneNotes = (list, where, would = false) =>
  list.flatMap(({ at, back, gone, stay }) => {
    const half = `A run that was killed while its files moved into ${where} left it half changed`;
    const some = back.length + gone.length > 0;
    if (!stay.length) return some ? [would ? `${half}: the run would first put it back as it was before that run.` : `${half}, so it was put back as it was before that run.`] : [];
    const one = stay.length === 1;
    const kept = RUN_STAGE.test(path.basename(at)) ? `its hidden folder ${path.basename(at)}` : `a hidden folder in it, whose name starts with ${STAGE},`;
    return [
      !some ? `${half}.` : would ? `${half}: the run would first put back what can go back.` : `${half}, so what could go back into it was put back.`,
      `The earlier ${named(stay)} ${would ? "cannot" : "could not"} go back into ${where}, as ${one ? "another file of that name is" : "other files of those names are"} there now: ${kept} keeps ${one ? "it" : "them"} in ${ASIDE}.`,
    ];
  });
// What a run or a refusal says, and such notes after it.
const withNotes = (message, notes) => (notes.length ? [/[.!?]$/.test(message) ? message : `${message}.`, ...notes].join(" ") : message);

// A run going on in `dir`, and how to tell the hidden folder it writes in,
// in words: its name is read from the folder, where anyone may have made
// a folder of such a name, and a path of it is no command to type. One under
// another name of the computer counts for a minute at most (going()), after
// which the folder is put back, so nothing there is to be moved by hand.
const busy = (owner, dir) => new Error(owner.host !== os.hostname() ? `A reframekit run is moving its files into ${dir}, or was killed as it did. Run this again in a minute, once that run is over, or pick another folder with --out.` : `Another reframekit run (process ${owner.pid}) is writing in ${dir}. Wait for it to end, or pick another folder with --out. If no reframekit run is going on, remove the hidden folder it left there, once any earlier files in its ${ASIDE} folder are back in their place: its name starts with .reframekit-, and the .owner file in it names process ${owner.pid}.`);

// A name as a disk that ignores letter case (macOS, Windows, exFAT)
// compares it, as near as can be told: without the code points such disks
// leave out, its accents in one form and in small letters as Unicode folds
// them. Square.mp4 there is the file square.mp4 names.
const folded = (name) => String(name).replace(/\p{Default_Ignorable_Code_Point}/gu, "").normalize("NFD").toLowerCase().toUpperCase().toLowerCase().normalize("NFC");

// A file by what the disk says it is, so one file named two ways (in
// other letters, through a link) is one. Read as BigInt: an NTFS file id
// keeps a sequence number in its top bits, past what a JavaScript number
// holds exactly, and two files would then share an id. On Windows it is looked
// at by its real path: Node 22.12 to 22.16, 24.0 and 24.1 give a file's disk
// there by a link to it, and none by its own name.
const idOf = (file) => {
  try {
    const st = fs.statSync(process.platform === "win32" ? real(file) : file, { bigint: true });
    return `${st.dev}:${st.ino}`;
  } catch {
    return null;
  }
};

// How a refusal names two videos that are not one, each { name, at }: by
// name, or, where the two read the same so, by where each is, as for a link
// that leads to another video than it did, or for two paths alike as far as
// a refusal shows them. Each is cut, by name as a refusal cuts a value of
// the parameters, as the folder's own files give the first, and one written
// by hand can make it 100 KB long.
const apart = (...videos) => {
  const names = videos.map(({ name }) => cut(name));
  return new Set(names).size > 1 ? names : videos.map(({ at }) => cut(at, PATH_MOST));
};

// A real path as a refusal names it, from the start folder's own real path:
// on Windows the start folder can go by a short name, C:\Users\RUNNER~1, or
// through a link, and the way from there led up to the drive and down again.
const fromHere = (at) => path.relative(realOf(process.cwd()), at);

// When the run a folder holds is of another video than `video`: that
// video and this one, as the refusal names them, else null. The run's
// video by where it is, so a film.mp4 of another folder is another video;
// a run that recorded only the name, by its name.
function otherVideo(run, full, video) {
  const other = run.file ? run.file !== pathFrom(full, video) : Boolean(run.video) && run.video !== path.basename(video);
  if (!other) return null;
  const at = run.file ? path.resolve(real(full), run.file) : run.video;
  const [was, now] = apart(
    { name: run.file ? fromHere(at) || run.file : at, at },
    { name: run.file ? path.relative(process.cwd(), path.resolve(video)) || video : path.basename(video), at: real(video) },
  );
  return { was, now };
}

// Whether the crop.json given (`crop`) is the one in the folder `full`, or
// will be once a killed run's moves are undone (`places`).
const isOwnCrop = (crop, full, places = new Map()) => Boolean(crop) && idOf(crop) !== null && [path.join(full, "crop.json"), places.get("crop.json")].some((at) => at && idOf(at) === idOf(crop));

// Before any work: whether a run may write in `dir`. `writes(name)` gives
// the name of a file the run writes that a disk ignoring letter case takes
// `name` for, or null; `crop` is the crop.json given and `cropPrint` what
// it held when the run read it (printOfBytes), `inputs` every file given.
// Returns { dir, exists, run, own, checks, prints, unread, undone, way }, or
// throws, with code OTHER_VIDEO when the folder holds a run for another
// video, and what was undone there (`undone`). `way` is the way to the folder
// (wayTo()), which the run asks at each step there from now on. A run going
// on there stops it: a run's hidden folder is always inside the folder it
// writes in, so one going on there writes in this folder, whatever name it
// was given, through a link or in other letters on a disk that ignores
// them. Its one write is clearing what runs that are over left (sweep()).
function claim(dir, rules) {
  const full = path.resolve(dir);
  const way = wayTo(dir, rules.inputs);
  checkWritable(full, dir, way);
  // Told before the crop.json of a killed run, the one given, gives way to
  // the one before it.
  const ownCrop = isOwnCrop(rules.crop, full);
  const { live, undone } = sweep(full, rules.video, dir, way);
  if (live.length) throw busy(live[0], dir);
  try {
    return { ...judged(dir, full, undone, new Map(), { ...rules, ownCrop }), undone, way };
  } catch (err) {
    err.message = withNotes(err.message, undoneNotes(undone, dir));
    throw Object.assign(err, { undone });
  }
}

// The same for a dry run, writing nothing: throws what claim() throws, but for
// the words on what was undone, as nothing was; `undone` is what a run would
// undo.
function wouldClaim(dir, rules) {
  const full = path.resolve(dir);
  checkWritable(full, dir, wayTo(dir, rules.inputs));
  const [owner] = running(full);
  if (owner) throw busy(owner, dir);
  const list = unfinished(full, rules.video);
  const places = placesAfter(list);
  try {
    return { ...judged(dir, full, list, places, { ...rules, ownCrop: isOwnCrop(rules.crop, full, places) }), undone: list };
  } catch (err) {
    throw Object.assign(err, { undone: list });
  }
}

// What both decide of the folder once a killed run's moves are undone in it
// (`list`), or as if they were (`places`). The crop.json there is then not
// the one the run read, where that one was the killed run's.
function judged(dir, full, list, places, rules) {
  const s = survey(full, dir, { ownCrop: rules.ownCrop, places, aside: [...listsAside(list), ...listsKept(full)] });
  return judge(dir, full, s, list.some(({ back }) => back.includes("crop.json")) ? { ...rules, cropPrint: null } : rules);
}

// What claim() decides from the folder's survey `s`.
function judge(dir, full, s, { video, writes, crop = null, ownCrop = false, cropPrint = null, inputs = [], part = null, kind = "" }) {
  if (!s.exists) return { dir: full, exists: false, ownCrop: false, run: null, own: s.own, checks: s.checks, prints: s.prints, unread: false };
  const givenCrop = crop ? idOf(crop) : null;
  const given = new Set(inputs.map(idOf).filter(Boolean));
  const isGiven = (name) => given.has(idOf(s.at(name)));
  const foreign = s.names.filter((n) => !s.own.has(n) && !isGiven(n));
  if (!s.run && foreign.length) throw new Error(`${dir} is not empty and holds no earlier reframekit run. Pick another folder with --out.`);
  for (const name of s.names) {
    // Only a file written exactly as the run writes it can be the run's
    // own: one in other letters is someone else's that the disk may take
    // for it.
    const as = writes(name);
    if (!as) continue;
    if (as === name && ((ownCrop && name === "crop.json") || (givenCrop && idOf(s.at(name)) === givenCrop))) {
      // The crop.json given, which the run writes again: what it held when
      // the run read it, so that one saved again since, even before this
      // look at the folder, stops the move at the end. A link to it, as to
      // a crop.json kept elsewhere, keeps the print of a link, none: the
      // run replaces the link, never the file it leads to.
      const entry = printOf(s.at(name));
      s.prints[name] = entry ? cropPrint || entry : null;
      continue;
    }
    const other = as === name ? "" : `: it writes ${as}, which a disk that ignores letter case takes for ${name}`;
    if (isGiven(name)) throw new Error(`${name} in ${dir} is a file you gave, and a run there would replace it${other}. Copy it elsewhere or pick another folder with --out.`);
    if (!s.own.has(name) || as !== name) throw new Error(`${name} in ${dir} is ${isLink(s.at(name)) ? LINK : "not a file reframekit wrote"}, and a run there would replace it${other}. Move it, or pick another folder with --out.`);
  }
  if (s.run) {
    const other = ownCrop ? null : otherVideo(s.run, full, video);
    if (other) throw Object.assign(new Error(`${dir} holds a run for ${other.was}, not for ${other.now}. Pick another folder with --out.`), { code: "OTHER_VIDEO" });
    // Nor a GIF's files among a video's, or the other way round, nor the video itself
    // among the files of places.
    if (s.run.kind !== kind) throw Object.assign(new Error(`${dir} holds ${HOLDS[s.run.kind]}, and ${s.run.kind === "whole" && !kind ? "the files for places have a folder of their own" : APART[kind]}. Pick another folder with --out, or leave it out for one named so.`), { code: "OTHER_VIDEO" });
    // Nor over a run of another part, also where its own crop.json is given: a
    // plan of a whole talk gives several clips, each in a folder of its own.
    // Where the folder holds no more than the plan of a GIF, which is there to
    // choose the part by, one of any part takes its place.
    const onlyPlanned = kind === "gif" && !s.own.has("readme.gif");
    const stretch = onlyPlanned ? null : otherPart(s.run.part, part);
    if (stretch) throw Object.assign(new Error(`${dir} holds a run for ${stretch.was}, not for ${stretch.now}. Pick another folder with --out, or leave it out for one named for the part.`), { code: "OTHER_VIDEO" });
    const samePlan = Boolean(crop) && s.run.plan !== null && s.run.plan === pathFrom(full, crop);
    if (s.run.cropEdited && !ownCrop && !samePlan) {
      // The crop.json named as the folder was given, and what to do with it
      // in words: reframekit 0.1.5 gave the --crop to render it with as a
      // word for the shell, where cmd on Windows takes no single quotes.
      const file = path.join(dir, "crop.json");
      throw new Error(crop ? `${file} was edited by hand, and this run would replace it with the windows of ${crop}. Render it by giving it with --crop instead, or move it out of ${dir} first.` : `${file} was edited by hand, and this run would plan over it. Render it by giving it with --crop, or move it out of ${dir} to plan again.`);
    }
  }
  return { dir: full, exists: true, ownCrop, run: s.run, own: s.own, checks: s.checks, prints: s.prints, unread: s.unread };
}

// ─── the hidden folder ─────────────────────────────────────────────────────

const open = new Set();
let handlers = null;
// The runs dropped in this process, as drop() tells of each: those a
// signal stopped, and one that failed a moment before the signal came,
// as when the same signal stopped its ffmpeg first.
const dropped = [];

// The signals that stop a run, by name, with their numbers: Ctrl-C, what
// a supervisor or docker stop sends, a closed terminal, Ctrl-\, and those a
// supervisor, a timer or a limit on processor time sends; Ctrl-Break on
// Windows. ffmpeg.js counts only these, but for that limit, as a stop of an
// ffmpeg or an ffprobe.
const STOPS = process.platform === "win32" ? ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"] : ["SIGINT", "SIGTERM", "SIGHUP", "SIGQUIT", "SIGUSR2", "SIGALRM", "SIGXCPU"];
const SIGNALS = Object.fromEntries(STOPS.map((name) => [name, os.constants.signals[name]]));
// Raised again, these would write the whole process to a core file: the run
// ends with 128 and the signal's number instead.
const CORE = new Set(["SIGQUIT", "SIGXCPU"]);

// Stops every run (`stop` ends its ffmpeg runs) and removes what it was
// putting together, when the process is stopped or ends any other way:
// a signal, a closed terminal, an uncaught error. A signal then ends the
// process by that signal, raised again once the handlers are gone, so
// whatever started it sees the signal and not an exit code; where it does
// not end a process, as on Windows, or would write a core file (CORE), it
// exits with 128 and the signal's number. `tell`, given by the program that
// runs the kit (reframekit.js), says so first: it gets the signal and
// drop()'s word of each run dropped. Its guard stays until the process ends,
// so a signal that comes just after a run failed over it still finds it;
// without `tell`, as when a run is used as a library, the guard goes with the
// last run.
function guard(stop, tell = null) {
  if (handlers) {
    if (tell) Object.assign(handlers, { tell, stays: true });
    return;
  }
  // Each step on its own, so one that fails neither hides the signal nor
  // keeps the others from running.
  const clean = () => {
    try {
      stop();
    } catch {
      // Its runs are gone already.
    }
    for (const rec of [...open]) {
      try {
        drop(rec);
      } catch {
        // Left as it is, for the next run here.
      }
    }
  };
  let stopping = false;
  handlers = { exit: clean, signals: {}, tell, stays: Boolean(tell) };
  process.on("exit", clean);
  for (const [name, n] of Object.entries(SIGNALS)) {
    handlers.signals[name] = () => {
      // A second signal, as a supervisor passes on the one its process
      // group got, changes nothing.
      if (stopping) return;
      stopping = true;
      const said = handlers && handlers.tell;
      clean();
      if (said) {
        try {
          said(name, [...dropped]);
        } catch {
          // Nobody is reading.
        }
      }
      for (const signal of Object.keys(SIGNALS)) process.removeAllListeners(signal);
      process.removeListener("exit", clean);
      handlers = null;
      if (CORE.has(name)) process.exit(128 + n);
      try {
        process.kill(process.pid, name);
      } catch {
        process.exit(128 + n);
      }
      // Only reached where that signal does not end a process.
      setTimeout(() => process.exit(128 + n), 100);
    };
    process.on(name, handlers.signals[name]);
  }
}

function unguard() {
  if (!handlers || open.size || handlers.stays) return;
  process.removeListener("exit", handlers.exit);
  for (const [name, fn] of Object.entries(handlers.signals)) process.removeListener(name, fn);
  handlers = null;
}

// A turn of the event loop, after which the work goes on. Node hears a
// signal only when its loop reads what the system has for it. A run of
// ffprobe or ffmpeg that spawnSync makes holds that off for as long as it
// runs, and so does a promise already settled: a check of files that
// state their length would give the loop no turn before it wrote its
// reports. A signal that came meanwhile is heard here, and guard() ends
// the work there. Two immediates, so that the loop reads once between
// them, in whichever of its phases this is called.
const turn = () => new Promise((resolve) => setImmediate(() => setImmediate(resolve)));

// Makes the hidden folder of a run inside `full`, under a name of its own.
// Nobody but the run's user may write in it from the moment it is there, by
// the mode mkdir is given (SHUT): what a run writes there has names that can
// be told beforehand, and in a folder a team may write in, as under umask 002,
// another of them could put a file or a link at one. The mode is not set after
// it was made: on Linux a chmod can take the team's group off the files made in
// it, and some disks and services refuse one (kit lessons 3.37). Others may
// still look into it, as a dry run of theirs does, and the files in it get
// their modes, their group and the default ACL of the output folder as before.
const SHUT = 0o755;
function makeStage(full, shown, way) {
  for (let tries = 0; ; tries++) {
    const stage = path.join(full, STAGE + crypto.randomBytes(4).toString("hex"));
    mayWrite(shown, way);
    try {
      fs.mkdirSync(stage, { mode: SHUT });
      return stage;
    } catch (err) {
      if (err.code !== "EEXIST" || tries >= 20) throw err;
    }
  }
}

// The file descriptors a run holds from when it opens its hidden folder
// until it is done with it, and lets go of just before it removes that
// folder, so a run that fails as the system leaves it no other one, as when
// ffmpeg cannot be started for want of them, can still remove what it made:
// removing takes one for the hidden folder, one for each folder it is in
// below that, .work and .work/read, and one to read what a folder holds.
// They are of the null device, or of this file where there is none. A run
// that cannot hold them, as the process or the system has as many files
// open as it may, makes nothing.
const RESERVE = 4;
let reserve = [];

function holdReserve(shown) {
  if (reserve.length) return;
  for (const file of [os.devNull, __filename]) {
    try {
      while (reserve.length < RESERVE) reserve.push(fs.openSync(file, "r"));
      return;
    } catch (err) {
      freeReserve();
      if (err.code === "EMFILE" || err.code === "ENFILE") throw new Error(`Cannot take ${shown}: ${SHORT[err.code]}`);
    }
  }
}

function freeReserve() {
  if (open.size) return;
  for (const fd of reserve.splice(0)) {
    try {
      fs.closeSync(fd);
    } catch {
      // Closed already.
    }
  }
}

// Opens the hidden folder for a run inside `full` (makeStage()), once `full`
// and the folders above it that are missing are made. Those are made as mkdir
// makes any folder, so the umask and a default ACL decide who else may open
// them, and go again when the run fails (removeMade()). `shown` is the folder
// as it was given, and `way` the way to it (claim()).
function openStage(full, { stop = () => {}, shown = full, way = wayTo(full) } = {}) {
  guard(stop);
  holdReserve(shown);
  const made = [];
  let stage;
  try {
    mayWrite(shown, way, false);
    way = makeMissing(full, way, made);
    stage = makeStage(full, shown, way);
  } catch (err) {
    const why = way.wrong();
    removeMade(made);
    freeReserve();
    throw why ? new Error(`Cannot write to ${shown}: ${why}`) : err;
  }
  const rec = { dir: full, shown, way, stage, work: path.join(stage, ".work"), made, keep: false, hold: null, room: null };
  open.add(rec);
  try {
    // The hidden folder held open while the run goes on, which tells
    // another run that this one is going on (going()), and .work in it, so
    // that the run knows both from what else has their names (into()). In
    // .work are only files under way, by names that can be told beforehand,
    // so it is this user's alone: another who may write in it could put a link
    // at one of them, which ffmpeg would write through.
    rec.hold = holdNew(stage, hiddenOf(rec));
    // Made by its name, and so in the folder the way leads to only where that
    // is still so.
    mayWrite(shown, way);
    fs.writeFileSync(path.join(wayIn(stage), ".owner"), JSON.stringify({ pid: process.pid, host: os.hostname(), dir: full, started: startOf(process.pid) }), NEW);
    fs.mkdirSync(path.join(wayIn(stage), ".work"), { mode: 0o700 });
    rec.room = holdNew(path.join(wayIn(stage), ".work"), `.work in ${hiddenOf(rec)}`);
  } catch (err) {
    const { wrong } = drop(rec);
    if (wrong) throw new Error(`Cannot write to ${shown}: ${wrong}`);
    // One that holds a file of such a name by now is not as it was made.
    throw err.code === "EEXIST" ? taken(hiddenOf(rec)) : err;
  }
  return rec;
}

// The run's hold of its hidden folder, let go once the run is over, and that
// of .work in it, let go before .work is removed.
function release(rec) {
  leaveWork(rec);
  if (rec.hold) letGo(rec.hold);
  rec.hold = null;
}
function leaveWork(rec) {
  if (rec.room) letGo(rec.room);
  rec.room = null;
}

// Makes the folder `full` and those above it that are missing, and puts those
// it made in `made`, from `full` up, each as the disk says what it is, for
// removeMade(), also where a mkdir stopped half way. None where the way leads
// elsewhere by then (`way`, wayTo()): what has those names can be the user's.
// Returns the way there, whose wrong() from now on tells too where the folder
// it made has another place or is gone, in the words it has for one that was
// there before. A disk that gives a folder another number at every look says
// nothing of that.
function makeMissing(full, way, made) {
  const missing = [];
  for (let at = full; !fs.existsSync(at); at = path.dirname(at)) {
    missing.push(at);
    if (path.dirname(at) === at) break;
  }
  if (!missing.length) return way;
  try {
    fs.mkdirSync(full, { recursive: true });
  } finally {
    const there = missing.flatMap((at) => {
      try {
        const { dev, ino } = fs.lstatSync(at, { bigint: true });
        return [{ at, dev, ino }];
      } catch {
        return [];
      }
    });
    if (!way.wrong()) made.push(...there);
  }
  const [own] = made;
  return {
    wrong(asked) {
      const why = way.wrong(asked);
      if (why || !own || still(own, full)) return why;
      const [now, again] = [0, 1].map(() => fs.lstatSync(full, { bigint: true, throwIfNoEntry: false }));
      if (!now) return "it was moved or removed while the run worked";
      return again && again.dev === now.dev && again.ino === now.ino ? "another folder came in its place while the run worked" : null;
    },
  };
}

// Removes them again, each while it is empty and still that very folder, as
// one of the user's can have come to its name since. One that is not there is
// passed over; rmdir removes no folder that holds anything.
function removeMade(made) {
  for (const one of made) {
    if (!still(one, one.at)) continue;
    try {
      fs.rmdirSync(one.at);
    } catch (err) {
      if (err.code === "ENOTEMPTY" || err.code === "EEXIST") break;
    }
  }
}

// A folder held open, so that what is done in it is done in that very
// folder, whatever is put under its name meanwhile: opened without
// following a link, { fd, dev, ino, uid, folder }, or an error where the
// name is a link, a file or nothing. Windows has no such descriptor: there
// `fd` is null and what it is comes by its name. Its ids as BigInt, as
// idOf() reads them.
function openFolder(at) {
  const { O_RDONLY, O_DIRECTORY = 0, O_NOFOLLOW = 0 } = fs.constants;
  return heldFolder(process.platform === "win32" ? null : fs.openSync(at, O_RDONLY | O_DIRECTORY | O_NOFOLLOW), at);
}
function heldFolder(fd, at) {
  const st = fd === null ? fs.lstatSync(at, { bigint: true }) : fs.fstatSync(fd, { bigint: true });
  return { fd, dev: st.dev, ino: st.ino, uid: Number(st.uid), folder: st.isDirectory() };
}
function letGo(held) {
  if (held.fd === null) return;
  try {
    fs.closeSync(held.fd);
  } catch {
    // Closed already.
  }
}

// How a folder held is reached: through its descriptor on Linux,
// /proc/self/fd/<n>, where no name stands between the look at an entry and
// the step after it, else by its name `at`, looked at against what is held
// before each step (still()). Where /proc is not mounted, as in a chroot or
// a sandbox, the descriptor leads nowhere, and its name is used there too.
function reach(held, at) {
  const through = `/proc/self/fd/${held.fd}`;
  return process.platform === "linux" && held.fd !== null && still(held, `${through}/.`) ? through : at;
}
function still(held, at) {
  try {
    const st = fs.lstatSync(at, { bigint: true });
    return st.isDirectory() && st.dev === held.dev && st.ino === held.ino;
  } catch {
    return false;
  }
}

// What an error calls a hidden folder, and what it says of a folder that has
// lost its name. Another user who may write in the folder one stands in can
// move it away and put a link, or a folder of this user's, at that name, where
// a step by the name would write over, move or remove files of this user's own.
const HIDDEN = "its hidden folder";
const hiddenOf = (rec) => `${HIDDEN} ${path.basename(rec.stage)}`;
const taken = (name) => Object.assign(new Error(`something else took the place of ${name}`), { code: "TAKEN" });

// A folder held as openFolder() holds it, where the name is one, and one the
// run has just made, which holds nothing yet.
function hold(at, name) {
  let held;
  try {
    held = openFolder(at);
  } catch (err) {
    if (err.code !== "EACCES") throw err.code === "ELOOP" || err.code === "ENOTDIR" ? taken(name) : err;
    // One this user may write in and not look at, as a folder others drop
    // files in, takes a check's reports, and is told by its name.
    held = heldFolder(null, at);
  }
  if (!held.folder) throw taken(name);
  return held;
}
// It is this user's, and shut to others' writing by now, with a look at what it
// holds after that too: a folder of another user, or an empty one that others
// may write in, can have come to its name before it was held.
function holdNew(at, name) {
  const held = hold(at, name);
  const bare = () => !fs.readdirSync(reach(held, at)).length;
  try {
    if (bare() && (mine(held.uid) || sameHand(held, at, name))) {
      shut(held);
      if (bare()) return held;
    }
  } catch (err) {
    letGo(held);
    throw err;
  }
  letGo(held);
  throw taken(name);
}

// Whether a folder held that has another user's number is of this process's
// making all the same: an NFS or an SMB disk gives whatever is made on it to
// one number, so a file made there now has that one too.
function sameHand(held, at, name) {
  const file = () => path.join(into(held, at, name), ".tmp");
  let fd;
  try {
    fd = fs.openSync(file(), "wx", 0o600);
  } catch (err) {
    if (err.code === "EACCES" || err.code === "EPERM") return false;
    throw err;
  }
  try {
    return fs.fstatSync(fd).uid === held.uid;
  } finally {
    fs.closeSync(fd);
    fs.unlinkSync(file());
  }
}

// Shuts a folder held to others' writing where it is open to it all the same,
// though it was made shut to them: an ACL a network disk hands down can open
// it, and a folder of this user's that came to its name is no less open.
// Windows has no such modes.
function shut(held) {
  if (held.fd === null) return;
  const { mode } = fs.fstatSync(held.fd);
  if (mode & 0o022) setMode(held.fd, mode & 0o7755);
}

// Gives a folder held a mode, or the same without its setgid bit where that one
// is refused, as a systemd service with RestrictSUIDSGID=yes refuses it. Where
// both are, it keeps the mode it has, and the run goes on.
function setMode(fd, mode) {
  for (const each of [mode, mode & 0o777]) {
    try {
      return fs.fchmodSync(fd, each);
    } catch {
      // Its disk keeps no modes, or lets nobody change one.
    }
  }
}

// Opens a hidden folder that stays, for people to take files out of, and the
// folder of earlier files in it, to those a folder made in it now is open to,
// as the umask or a default ACL of the output folder has it: whoever may take
// the finished files from that folder may take these.
function reopen(held, at) {
  let old = null;
  try {
    const way = through(held, at, HIDDEN);
    const like = path.join(way, ".open");
    fs.mkdirSync(like);
    const { mode } = fs.lstatSync(like);
    fs.rmdirSync(like);
    old = openFolder(path.join(way, ASIDE));
    for (const { fd } of [old, held]) if (fd !== null) setMode(fd, mode & 0o7777);
  } catch {
    // They stay as they are, which others can read.
  } finally {
    if (old) letGo(old);
  }
}

// The way into a folder held, asked for right before each step in it: its name
// is looked at first, and the step is not made where something else has it.
// Where nothing has, the system's own words say so.
function into(held, at, name) {
  if (!still(held, at)) {
    fs.lstatSync(at);
    throw taken(name);
  }
  return reach(held, at);
}
// The same for a step that puts a file back, which goes on in the folder
// itself, whatever has its name by then, where that can be reached so.
function through(held, at, name) {
  const way = reach(held, at);
  return way === at ? into(held, at, name) : way;
}

// The way into the hidden folder of a run of this process, or into .work in
// it, by its path: for ffmpeg, which runs there, and for what the run moves
// and removes there itself. Any other folder is its own way in.
function wayIn(at) {
  for (const rec of open) {
    if (at !== rec.stage && (at !== rec.work || !rec.room)) continue;
    const own = into(rec.hold, rec.stage, hiddenOf(rec));
    return at === rec.stage ? own : into(rec.room, at, `.work in ${hiddenOf(rec)}`);
  }
  return at;
}
// Where a run writes a finished file, a new one (NEW), by the folder's name, so
// that an error of the system's names it.
function sure(rec) {
  into(rec.hold, rec.stage, hiddenOf(rec));
  return rec.stage;
}

// Removes what a folder held holds, but for the entry `keep`: a folder in
// it is opened without following a link, emptied through its own
// descriptor and then removed by its name, which removes no folder that
// holds anything, and anything else is unlinked, a link as the link itself.
// A removal of a whole tree by its path (rmSync recursive) follows a link
// put in the place of a folder between the look at it and the step into
// it: a folder of someone else's, planted as a killed run's hidden folder,
// had a run delete the files of any folder of the person's that way. What
// cannot go stays, and the rest goes: the first error, or null.
const GO = { force: true, maxRetries: 5, retryDelay: 100 };
function clear(held, at, keep = null) {
  const dir = reach(held, at);
  const look = () => {
    if (dir === at && !still(held, at)) throw Object.assign(new Error(`${at} is another folder now`), { code: "ESTALE" });
  };
  let failed = null;
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch (err) {
    return err;
  }
  for (const name of names) {
    if (name === keep) continue;
    try {
      const err = removeEntry(path.join(dir, name), look);
      if (err) throw err;
    } catch (err) {
      failed = failed || err;
    }
  }
  return failed;
}

// The same for one entry, whatever it is: the first error, or null. `look`
// throws where the folder it is in has lost its name, once the entry is known
// and right before it goes.
function removeEntry(at, look = () => {}) {
  try {
    const stat = fs.lstatSync(at, { throwIfNoEntry: false });
    if (!stat) return null;
    let held = null;
    if (stat.isDirectory()) {
      try {
        held = openFolder(at);
      } catch (err) {
        // A link or a file put in the folder's place since.
        if (err.code !== "ELOOP" && err.code !== "ENOTDIR") throw err;
      }
    }
    if (!held) {
      look();
      fs.rmSync(at, GO);
      return null;
    }
    try {
      look();
      const err = clear(held, at);
      if (err) return err;
    } finally {
      letGo(held);
    }
    fs.rmdirSync(at);
    return null;
  } catch (err) {
    return err;
  }
}

// A failed or stopped run: its hidden folder goes, and the folders made
// for it, while empty. Removing tries again for a second or so, as
// Windows keeps a file a killed ffmpeg had open until ffmpeg is gone, and
// one that is ending can still write another. What still cannot go stays
// with its owner file, which goes last, and so do the folders above it;
// the next run in that folder removes it, once this process is over. A
// failure here never takes the place of the error that stopped the run.
const AGAIN = new Set(["EBUSY", "ENOTEMPTY", "EPERM", "EMFILE", "ENFILE"]);
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// Whether the hidden folder is gone. `held` is it held open, as a run holds
// its own (openStage()) and sweep() each it looks at.
function removeStage(stage, held) {
  for (let tries = 1; ; tries++) {
    let err = clear(held, stage, ".owner");
    // The name is a folder of its own, the one held: another put there
    // meanwhile, or a link, stays.
    if (!still(held, stage)) return !fs.existsSync(stage);
    if (!err) {
      try {
        fs.rmSync(path.join(reach(held, stage), ".owner"), GO);
        fs.rmdirSync(stage);
        return true;
      } catch (e) {
        err = e;
      }
    }
    // Left for the next run. Node.js 24 gives no code of a folder in use.
    if ((err.code && !AGAIN.has(err.code)) || tries > 5) return false;
    pause(100 * tries);
  }
}

// A run's own hidden folder, held since it was made: whether it is gone. One
// the run never got to hold is empty.
function removeOwn(rec) {
  leaveWork(rec);
  try {
    if (rec.hold) return removeStage(rec.stage, rec.hold);
    fs.rmdirSync(rec.stage);
    return true;
  } catch {
    return !fs.existsSync(rec.stage);
  }
}

// Returns what it did, as a stopped run says it: { shown, the folder as
// given; stage, the hidden folder; gone, whether that went; taken, whether
// something else has its name; wrong, what is wrong with the way to the folder
// by then (wayTo()), or null }, or null for a run no longer going on.
function drop(rec) {
  if (!open.has(rec)) return null;
  open.delete(rec);
  freeReserve();
  const gone = rec.keep ? false : removeOwn(rec);
  const told = { shown: rec.shown, stage: rec.stage, gone, taken: !gone && !(rec.hold && still(rec.hold, rec.stage)), wrong: rec.way.wrong() };
  release(rec);
  removeMade(rec.made);
  dropped.push(told);
  unguard();
  return told;
}

// A rename, or a copy and a delete when the two names are on different
// disks.
function move(from, to) {
  try {
    fs.renameSync(from, to);
  } catch (err) {
    if (err.code !== "EXDEV") throw err;
    fs.cpSync(from, to, { recursive: true, errorOnExist: false, force: true });
    const left = removeEntry(from);
    if (left) throw left;
  }
}

const samePrint = (a, b) => (!a && !b) || (Boolean(a) && Boolean(b) && a.bytes === b.bytes && a.hash === b.hash);

// Why `name` in `dir` is no longer what claim() found there (`folder`,
// what it returned), or null: a file that changed since, one that turned
// up meanwhile, or a folder of a check that no longer holds that check
// alone or whose reports changed.
function changedSince(folder, dir, name) {
  const at = path.join(dir, name);
  if (!Object.hasOwn(folder.prints, name)) return `${name} turned up while the run went on`;
  const was = folder.prints[name];
  if (was && was.inside) {
    if (checkedIn(at) !== was.of) return `${name} changed while the run went on`;
    for (const [n, p] of Object.entries(was.inside)) if (!samePrint(printOf(path.join(at, n)), p)) return `${name}/${n} changed while the run went on`;
    return null;
  }
  return samePrint(printOf(at), was) ? null : `${name} changed while the run went on`;
}

// Whether two names in a folder are one file, as on a disk that ignores
// letter case.
function sameFile(a, b) {
  try {
    const x = fs.lstatSync(a, { bigint: true });
    const y = fs.lstatSync(b, { bigint: true });
    return x.dev === y.dev && x.ino === y.ino;
  } catch {
    return false;
  }
}

// Moves a finished run into its folder. The earlier files in `remove` are
// moved aside first, then each it replaces right before the new one takes
// its place, so no name is missing for longer than that, and all are put
// back if any move fails; the finished files then stay in the hidden folder,
// which the error names. The folders they go between are held open, and each
// move is one between these very folders: none is made once something else has
// the name of one, or the way to the folder leads elsewhere (wayTo()), and the
// way back goes by the folders themselves (into(), through()). A record of the
// moves goes before them, for the next run here where this one is killed in
// the middle of them (undo()). Before anything moves, the folder is looked at again
// against what claim() found in it (`folder`), so that nothing saved into
// it while the run went on is replaced or removed: a file changed since,
// one that turned up meanwhile, or one in other letters that a disk
// ignoring letter case takes for a name the run writes (or takes for the
// same file as a name it removes) stops the move.
function finishStage(rec, remove = [], folder = null) {
  const { dir, stage, way } = rec;
  // What took the folder's place while the run went on, or a link on its way.
  mayWrite(rec.shown, way);
  // The run's own work goes first; what of it cannot go now goes with the
  // hidden folder, by this run or the next one here, and is no finished file.
  const work = path.basename(rec.work);
  leaveWork(rec);
  removeEntry(path.join(wayIn(stage), work), () => wayIn(stage));
  // In one order on every disk.
  const names = fs.readdirSync(wayIn(stage)).filter((n) => ![".owner", ASIDE, MOVES, work].includes(n)).sort();
  const earlier = path.join(stage, ASIDE);
  try {
    fs.mkdirSync(path.join(wayIn(stage), ASIDE), { mode: SHUT });
  } catch (err) {
    throw err.code === "EEXIST" ? taken(`${ASIDE} in ${hiddenOf(rec)}`) : err;
  }
  const held = { own: rec.hold, old: null, home: null };
  // In the order they are looked at before a move: .earlier last, whose own
  // path goes by the hidden folder's name.
  const ways = (by) => ({ home: by(held.home, dir, rec.shown), own: by(held.own, stage, hiddenOf(rec)), old: by(held.old, earlier, `${ASIDE} in ${hiddenOf(rec)}`) });
  // The same for a step forward, of which there is none once the way to the
  // folder leads elsewhere.
  const onward = () => {
    const why = way.wrong();
    if (why) throw new Error(why);
    return ways(into);
  };
  const aside = [];
  const moved = [];
  try {
    held.old = holdNew(path.join(wayIn(stage), ASIDE), `${ASIDE} in ${hiddenOf(rec)}`);
    held.home = hold(dir, rec.shown);
    // What each new file holds, for the record, read before the last look at
    // the folder: the time from that look to the first move is one in which a
    // file saved into the folder is lost.
    const files = names.map((name) => [name, { ...printOf(path.join(stage, name)), mtime: fs.lstatSync(path.join(stage, name)).mtimeMs }]);
    // Only a file of the very name goes aside, and only as claim() found
    // it.
    const there = onward().home;
    const listed = fs.readdirSync(there);
    const going = [...new Set([...names, ...remove])];
    for (const name of going) {
      const why = folder && listed.includes(name) ? changedSince(folder, there, name) : null;
      if (why) throw new Error(why);
      const other = listed.find((n) => n !== name && folded(n) === folded(name));
      if (other && (names.includes(name) || sameFile(path.join(there, name), path.join(there, other)))) throw new Error(`${other} is there, which a disk that ignores letter case takes for ${name}`);
    }
    const setAside = (name) => {
      if (!listed.includes(name)) return;
      const { old, home } = onward();
      move(path.join(home, name), path.join(old, name));
      aside.push(name);
    };
    recordMoves(() => onward().own, files, listed);
    for (const name of going) if (!names.includes(name)) setAside(name);
    for (const name of names) {
      setAside(name);
      const { own, home } = onward();
      move(path.join(own, name), path.join(home, name));
      moved.push(name);
    }
  } catch (err) {
    // The way to the folder where that leads elsewhere by now, else what the
    // system refused, by the folders' names.
    const why = way.wrong() || [[held.own, stage], [held.old, earlier], [held.home, dir]].reduce((text, [one, at]) => (one ? text.split(reach(one, at) + path.sep).join(at + path.sep) : text), err.message);
    const stuck = [];
    const stay = [];
    for (const name of moved.reverse()) {
      try {
        const { own, home } = ways(through);
        move(path.join(home, name), path.join(own, name));
      } catch {
        // Left where it is.
        stay.push(name);
      }
    }
    for (const name of aside.reverse()) {
      try {
        const { old, home } = ways(through);
        move(path.join(old, name), path.join(home, name));
      } catch {
        // Left in .earlier.
        stuck.push(name);
      }
    }
    rec.keep = true;
    for (const name of [MOVES, ".owner"]) {
      try {
        fs.rmSync(path.join(through(rec.hold, stage, HIDDEN), name), { force: true });
      } catch {
        // Not in the folder that has its name now.
      }
    }
    reopen(rec.hold, stage);
    // Named by its own name, in words, where it still has it.
    const kept = still(rec.hold, stage) ? `${hiddenOf(rec)}, which stays until you remove it` : `${HIDDEN}, which is no longer at ${path.basename(stage)}`;
    // An earlier file that went back took the place of the new one.
    const left = stay.filter((name) => !aside.includes(name) || stuck.includes(name));
    open.delete(rec);
    release(rec);
    freeReserve();
    unguard();
    // Named as the folder was given, as every other error names it.
    const failed = `Moving the finished files into ${rec.shown} failed (${why}).`;
    const back = left.length ? `the new ${named(left)} could not be taken out again` : "";
    throw new Error(stuck.length ? `${failed} The earlier ${named(stuck)} could not go back: ${stuck.length === 1 ? "it is" : "they are"} in ${ASIDE} in ${kept}, with the finished files${back && `, and ${back}`}.` : `${failed} The folder is as it was${back && `, but ${back}`}; the finished files are in ${kept}.`);
  } finally {
    for (const one of [held.old, held.home]) if (one) letGo(one);
  }
  // The files are in their folder; what is left is the earlier files set
  // aside, which the next run here removes if they cannot go now.
  open.delete(rec);
  freeReserve();
  removeOwn(rec);
  release(rec);
  unguard();
}

module.exports = { slug, defaultOut, digestOf, handMade, planBehind, survey, claim, wouldClaim, checkWritable, unwritable, wayTo, WHY, CHECKS, SYSTEM, SIGNALS, guard, turn, openStage, wayIn, sure, NEW, finishStage, drop, sweep, halfChanged, placeOf, undoneNotes, withNotes, running, startOf, holds, going, readText, readGiven, readJson, readOwner, LINK, LINKED, isLink, marked, printOf, printOfBytes, sizeOf, folded, pathFrom, fromStart, fromHere, real, apart, idOf, reportWritten, makeMissing, removeMade, hold, letGo, into, through, reach, SHEET, STAGE, LOOKS };
