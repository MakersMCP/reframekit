"use strict";

// What kind of video a file is, told by its own first bytes before ffprobe
// or ffmpeg opens it (kinds.js, which the MakersMCP kits share), so that
// every call that opens it names its demuxer with -f (see opening() in
// ffmpeg.js). Left to guess, both go by names and by contents that open
// other files, and an HLS playlist, a DASH manifest or an ffconcat list
// saved as film.mp4 has them open the files it names, whose picture and
// sound then stood in the files the run made. Here are the kinds reframekit
// reads (KINDS), the opening and holding of the file and what a refusal says
// of it. The rule is the kits' (kit lessons 2.10, 2.11 and 2.32).

const fs = require("node:fs");
const path = require("node:path");
const kinds = require("./kinds");
const { SHORT } = require("./tools");
const { LINKED } = require("./folder");

// The kinds given to ffprobe and ffmpeg, by the ids of their rows in
// kinds.js: those of video, and the still pictures, which a run refuses as
// such: their demuxers read the one file, as image2 does not. A file of any
// other row, a sound among them, is told as none. A kind the shared table
// gains is read only once its id stands here.
const KINDS = new Set([
  ...["mov", "matroska", "avi", "asf", "flv", "mpegts", "mpeg", "vcd", "mpeg_in_mov", "mxf", "dv", "ogg", "gif", "apng", "webp_anim", "ivf", "yuv4mpegpipe", "nut", "rm", "swf", "wtv", "mpegvideo", "m4v", "obu", "mpjpeg"],
  ...["png_pipe", "jpeg_pipe", "webp_pipe", "bmp_pipe", "tiff_pipe", "heif"],
]);
const TABLE = kinds.ROWS.filter(({ id }) => KINDS.has(id));

// The kinds of video in the table, in words, as a refusal and the README
// name them.
const READS = "MP4, MOV, 3GP, Matroska, WebM, AVI, WMV, FLV, MPEG-TS, MPEG-PS, MXF, DV, Ogg, GIF, APNG, animated WebP, IVF, Y4M, NUT, RealMedia, SWF, WTV, and MPEG-1, MPEG-2, MPEG-4, AV1 or Motion JPEG video in a file of its own";

// The lists of other files or streams, by the ids kinds.js has for them: what
// a refusal calls each, and what ffmpeg would do with it.
const FILES = "a list of other files for ffmpeg to open";
const LISTS = {
  hls: `an HLS playlist, ${FILES}`,
  ffconcat: `an ffconcat list, ${FILES}`,
  dash: `a DASH manifest, ${FILES}`,
  imf: `an IMF composition, ${FILES}`,
  sdp: "an SDP description, which has ffmpeg wait for a stream from the network",
  vobsub: `a VobSub index, ${FILES}`,
};

// The error for a file that cannot be read, `why` in words: probe() and the
// check name the file before it.
const refused = (why) => Object.assign(new Error(why), { why });

// What an entry that is no regular file is.
function notFile(stat) {
  if (stat.isFile()) return null;
  if (stat.isDirectory()) return "a folder";
  return stat.isSymbolicLink() ? "a link" : stat.isFIFO() ? "a named pipe" : stat.isSocket() ? "a socket" : "a device";
}

// Up to `length` bytes of a file from `at` on.
function readAt(fd, at, length) {
  const read = Buffer.alloc(length);
  let got = 0;
  for (let n; got < length && (n = fs.readSync(fd, read, got, length - got, at + got)); ) got += n;
  return read.subarray(0, got);
}

// Opens the video `file`, a whole path, as a regular file and without
// waiting, as a named pipe with nothing writing to it would have it wait,
// and tells its kind: { fd, format, skip }, the file left open for the
// caller to close and `skip` the bytes of its ID3v2 tags, which every read
// passes: ffmpeg 4.4 and 8 hand each demuxer the file past them, and 9 only
// a few. An MP4 or a MOV behind one is refused, as it counts where its
// pictures lie from the file's first byte. With `follow` false a link is
// refused, not followed. One that is no file, is empty, is a list of other
// files or is of no kind in the table is refused.
function open(file, { follow = true } = {}) {
  const { O_RDONLY, O_NONBLOCK = 0, O_NOFOLLOW = 0 } = fs.constants;
  let fd;
  try {
    // Windows opens a link all the same, so the entry is looked at first.
    if (!follow && fs.lstatSync(file).isSymbolicLink()) throw refused(LINKED);
    fd = fs.openSync(file, O_RDONLY | O_NONBLOCK | (follow ? 0 : O_NOFOLLOW));
    const stat = fs.fstatSync(fd);
    const what = notFile(stat);
    if (what) throw refused(what === "a folder" ? "it is a folder" : `it is ${what}, and reframekit reads files: save what it gives to one`);
    if (!stat.size) throw refused("it is empty");
    const told = kinds.tell(stat.size, (at, length) => readAt(fd, at, length));
    if (told.list) throw refused(`it is ${LISTS[told.list]}, and reframekit reads video files: give it the video itself`);
    if (!KINDS.has(told.row)) throw refused(`it is not a kind of video reframekit reads, or it is cut short or damaged. It reads ${READS}: turn any other into an MP4 first`);
    if (told.tagged) throw refused("it starts with an ID3v2 tag, and ffmpeg can read an MP4 or a MOV behind one from the wrong place, or not at all: give a copy of it without the tag");
    return { fd, format: told.format, skip: told.skip };
  } catch (err) {
    if (fd !== undefined) fs.closeSync(fd);
    if (err.why) throw err;
    const { code } = err;
    if (code === "EMFILE" || code === "ENFILE") throw refused(SHORT[code]);
    // A name longer than a disk takes, or with a NUL in it, as a formats.json
    // can list, is that of no file.
    throw refused(["ENOENT", "ENOTDIR", "ENAMETOOLONG", "ERR_INVALID_ARG_VALUE"].includes(code) ? "no such file" : code === "EACCES" || code === "EPERM" ? "permission denied" : code === "ELOOP" ? (follow ? "it is a link that leads back to itself" : LINKED) : code === "ENXIO" ? "it is a socket or a device, and reframekit reads files: save what it gives to one" : code || err.message);
  }
}

// The kind of the video `file`, a whole path: { format, skip }, its -f and
// the bytes every read passes before it (see open()).
function tell(file) {
  const { fd, format, skip } = open(file);
  fs.closeSync(fd);
  return { format, skip };
}

// A file that a folder's formats.json names, which may have come from
// someone else, opened without following a link and held open from the look
// that told its kind to the last read of it: { file, fd, format, skip, at,
// fds, close }, `file` its whole path, `at` what ffprobe and ffmpeg open and
// `fds` what each start of them is passed as its descriptor 3 (ffmpeg.js
// opening()). On Linux they read it
// through that descriptor, /proc/self/fd/3, whose open starts at an offset
// of its own, so a link put in its place after the look reaches no other
// file. macOS's /dev/fd shares one offset between two readers and Windows
// has neither, so there they open its name (README, Limits).
function hold(file) {
  const { fd, format, skip } = open(file, { follow: false });
  const through = process.platform === "linux" && fs.existsSync("/proc/self/fd");
  const whole = path.resolve(file);
  return { file: whole, fd, format, skip, at: through ? "/proc/self/fd/3" : whole, fds: through ? [fd] : [], close: () => fs.closeSync(fd) };
}

module.exports = { tell, hold, notFile, TABLE, READS };
