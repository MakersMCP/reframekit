"use strict";

// What kind of video a file is, told by its own first bytes before ffprobe
// or ffmpeg opens it, against one table of the kinds reframekit reads
// (TABLE), so that every call that opens it names its demuxer with -f (see
// opening() in ffmpeg.js). Left to guess, both go by names and by contents
// that open other files: a name with % in it, or one that ends in .y, is
// read by their image2 demuxer as a numbered series, a glob or the planes
// beside it, and an HLS playlist, a DASH manifest or an ffconcat list saved
// as film.mp4 has them open the files it names, whose picture and sound
// then stood in the files the run made. Given -f, they read the file with
// that one demuxer, and none in the table opens a file but the one it is
// given, so neither the name nor what is in the file reaches another. The
// rule is the MakersMCP kits' (kit lessons 2.10, 2.11 and 2.32), as
// musicfit and voiceoverfit have it.

const fs = require("node:fs");
const path = require("node:path");
const { TOP } = require("./mp4");
const { SHORT } = require("./tools");
const { LINKED } = require("./folder");

// How much of a file is read after its ID3v2 tags to tell its kind: each row
// of the table finds its marks in the first few hundred bytes, but for an
// animated PNG, whose mark comes before its first picture, after its colour
// profile. SCAN is how many bytes of another kind an MXF may have before its
// own start (LATER).
const HEAD = 128 * 1024;
const SCAN = 64 * 1024;
// How far into a file ffmpeg looks for what tells its kind: a list's mark
// can come after as much text as that (LISTS), and a stream's own start
// after as many other bytes (LATER).
const PROBED = 1024 * 1024;
// How many ID3v2 tags in a row are passed.
const TAGS_MOST = 1000;

const ascii = (b, at, text) => b.length >= at + text.length && b.toString("latin1", at, at + text.length) === text;
const bytes = (b, at, list) => b.length >= at + list.length && list.every((x, i) => b[at + i] === x);

// The length of the ID3v2 tag whose first 10 bytes are `head`, as ffmpeg
// tells one: "ID3", a version and a revision that are not 0xff, a size in
// four bytes of seven bits each, and 10 bytes more when its flags give it a
// footer. 0 for no such header.
function id3Length(head) {
  if (head.length < 10 || !ascii(head, 0, "ID3") || head[3] === 0xff || head[4] === 0xff) return 0;
  if ((head[6] | head[7] | head[8] | head[9]) & 0x80) return 0;
  return 10 + head[6] * 2 ** 21 + head[7] * 2 ** 14 + head[8] * 2 ** 7 + head[9] + (head[5] & 0x10 ? 10 : 0);
}

// MPEG-TS: packets in a row, each starting with its sync byte and saying that
// it holds something or that it is a null packet, in packets of 188 bytes, 192
// (M2TS) or 204. Five of them from the first packet on; with `within`, from a
// place in the first `within` bytes, sixteen, or five that end the file, `rest`
// bytes long, and one of them at least goes on with what an earlier one
// started: many a long text holds a letter G that far apart a few times over,
// and a page of even lines does so often, each with a letter behind it.
function transport(b, within, rest) {
  const starts = (at) => b[at] === 0x47 && ((b[at + 3] & 0x30) !== 0 || ((b[at + 1] & 0x1f) === 0x1f && b[at + 2] === 0xff));
  const most = within ? 16 : 5;
  const goesOn = (at, n, size) => Array.from({ length: n }, (_, k) => b[at + k * size + 1]).some((second) => second < 0x20);
  for (const size of [188, 192, 204]) {
    for (let at = 0; at < (within || size) && at + 4 * size + 3 < b.length; at++) {
      let n = 0;
      while (n < most && starts(at + n * size)) n++;
      if ((n === most || (n >= 5 && at + n * size + 3 >= rest)) && (!within || goesOn(at, n, size))) return true;
    }
  }
  return false;
}

// MPEG-PS: the length of the pack header, the system header or the packet
// that starts at `at`, or 0 where none does.
function programUnit(b, at) {
  if (at + 14 > b.length || b[at] || b[at + 1] || b[at + 2] !== 1 || b[at + 3] < 0xba) return 0;
  if (b[at + 3] !== 0xba) return 6 + b.readUInt16BE(at + 4);
  if ((b[at + 4] & 0xc0) === 0x40) return 14 + (b[at + 13] & 7);
  return (b[at + 4] & 0xf0) === 0x20 ? 12 : 0;
}
// Whether three of them follow one another from a place in `b`, or fewer
// that end the file, `size` bytes long; or a pack and a packet do in each of
// three sectors of a Video CD, SECTOR bytes from one to the next, copied off
// the disc with each sector's own bytes about them.
const SECTOR = 2352;
function program(b, size) {
  const follow = (from) => {
    let at = from;
    for (let n = 0, length; n < 3 && (length = programUnit(b, at)); n++) {
      at += length;
      if (n === 2 || at === size) return true;
    }
    return false;
  };
  const inSector = (at) => {
    const pack = b[at + 3] === 0xba ? programUnit(b, at) : 0;
    return pack > 0 && programUnit(b, at + pack) > 0;
  };
  for (let at = 0; at < b.length; at++) if (programUnit(b, at) && (follow(at) || [0, 1, 2].every((n) => inSector(at + n * SECTOR)))) return true;
  return false;
}

// The code of a stream's first start code, 00 00 01 and the code, which
// more zero bytes may come before, or -1; and an MPEG-4 stream, which can
// start with its object or its layer too, as long as a picture of its own
// follows: an H.264 one's first codes read like those two, and it has none.
function startCode(b) {
  let at = 0;
  while (at < b.length && b[at] === 0) at++;
  return at >= 2 && b[at] === 1 && at + 1 < b.length ? b[at + 1] : -1;
}
const VOP = Buffer.from([0x00, 0x00, 0x01, 0xb6]);
function mpeg4(b) {
  const code = startCode(b);
  return code === 0xb0 || (code >= 0 && code <= 0x2f && b.includes(VOP));
}

// An MPEG-1, MPEG-2 or, with `four`, MPEG-4 stream in a file of its own that
// starts with another of its headers or inside a picture, by the start codes
// in it: a header the reader needs, a sequence's or a layer's, and a
// picture's, and none that such a stream does not have. An MPEG-PS has the
// same two between its packets' own, and an AVS stream codes of the same
// form, and read as the stream alone neither gives its picture whole. Nor does
// a piece of an AVI, each of whose pictures stands behind the head of its
// chunk, 00dc and its length, and whose sound would be lost.
const START = Buffer.from([0x00, 0x00, 0x01]);
const CHUNK = /^\d\dd[bc]$/;
function raw(b, four) {
  const codes = new Set();
  for (let at = b.indexOf(START); at >= 0 && at + 3 < b.length; at = b.indexOf(START, at + 3)) {
    if (at >= 8 && CHUNK.test(b.toString("latin1", at - 8, at - 4))) return false;
    codes.add(b[at + 3]);
  }
  const header = (code) => (four ? code >= 0x20 && code <= 0x2f : code === 0xb3);
  const foreign = (code) => code >= 0xb9 || (four ? code >= 0x30 && code <= 0xaf : [0xb0, 0xb1, 0xb6].includes(code));
  return codes.has(four ? 0xb6 : 0x00) && [...codes].some(header) && ![...codes].some(foreign);
}

// A DV whose first frame is cut, by the header each of its sequences of
// 12,000 bytes starts with, five of them in a row.
function sequences(b) {
  const header = (at) => b[at] === 0x1f && (b[at + 1] & 0x07) === 0x07 && b[at + 2] === 0 && (b[at + 3] & 0x7f) === 0x3f;
  for (let at = 0; at <= 12000; at++) if ([0, 1, 2, 3, 4].every((n) => header(at + n * 12000))) return true;
  return false;
}

// Matroska and WebM: an EBML header whose document type, its element
// 0x4282, is one of the two, or that is whole and gives none. Any other type
// is no file of theirs, and ffmpeg prints it as it stands in the file.
function matroska(b) {
  if (!bytes(b, 0, [0x1a, 0x45, 0xdf, 0xa3])) return false;
  // A size of 1 to 8 bytes, whose first bit set says how many.
  const size = (at) => {
    const width = Math.clz32(b[at]) - 23;
    if (at >= b.length || width > 8 || at + width > b.length) return null;
    let n = b[at] & (0xff >> width);
    for (let i = 1; i < width; i++) n = n * 256 + b[at + i];
    return { n, end: at + width };
  };
  const header = size(4);
  if (!header) return false;
  const end = Math.min(b.length, header.end + header.n);
  for (let at = header.end; at < end; ) {
    // An element's id takes 1 to 4 bytes, by its first bit set too.
    const id = Math.clz32(b[at]) - 23;
    const held = id <= 4 ? size(at + id) : null;
    if (!held) return false;
    if (id === 2 && b[at] === 0x42 && b[at + 1] === 0x82) return ["matroska", "webm"].includes(b.toString("latin1", held.end, held.end + held.n).replace(/\0+$/, ""));
    at = held.end + held.n;
  }
  return header.end + header.n <= b.length;
}

// An animated PNG: a PNG with an acTL chunk before its first IDAT.
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
function animated(b) {
  if (!bytes(b, 0, PNG)) return false;
  for (let at = 8; at + 8 <= b.length; at += 12 + b.readUInt32BE(at)) {
    if (ascii(b, at + 4, "acTL")) return true;
    if (ascii(b, at + 4, "IDAT")) return false;
  }
  return false;
}

// An MP4, a MOV or one of their kin: a box of one of the kinds ffmpeg takes
// a file for one by, or that such a file or a fragment of one starts with
// (mp4.js TOP), among its first 1000 boxes, each its size in 4 bytes, or in
// 8 more when that is 1, or to the end of the file when it is 0, and its
// kind in 4. A JPEG 2000 or a JPEG XL picture has boxes too, an ftyp of its
// own brand among them, and is none.
const BOXES = new Set([...TOP, "ediw", "junk", "pict", "prfl"]);
const PICTURES = new Set(["jp2 ", "jpx ", "jxl "]);
function boxed(b, size, fd, tag) {
  const head = Buffer.alloc(16);
  for (let at = 0, n = 0; at + 8 <= size && n < 1000; n++) {
    const got = fs.readSync(fd, head, 0, head.length, tag + at);
    if (got < 8) return false;
    const kind = head.toString("latin1", 4, 8);
    let length = head.readUInt32BE(0);
    let header = 8;
    if (length === 1) {
      header = 16;
      length = got < 16 ? Infinity : Number(head.readBigUInt64BE(8));
    } else if (length === 0) length = size - at;
    if (length < header) return false;
    if (BOXES.has(kind)) return !(kind === "ftyp" && PICTURES.has(head.toString("latin1", 8, 12)));
    at += length;
  }
  return false;
}

// A MOV that holds an MPEG-PS as its one track, as QuickTime wrapped an
// MPEG-1 film, told as ffmpeg tells one, by its media handler: ffmpeg's MOV
// demuxer takes pieces of that stream for pictures, and its MPEG-PS one
// finds the stream in the file.
const PACKED = Buffer.from("mhlrMPEG");
function packed(b, size, fd, tag) {
  const at = b.indexOf(PACKED);
  return at >= 8 && ascii(b, at - 8, "hdlr") && boxed(b, size, fd, tag);
}

// A JPEG, or JPEGs one after another, as Motion JPEG video in a file of its
// own is, which some cameras start with a line break; and the same with the
// head of a multipart answer before each, as a camera on the network sends
// it.
function jpeg(b) {
  let at = 0;
  while (b[at] === 0x0d || b[at] === 0x0a) at++;
  return bytes(b, at, [0xff, 0xd8, 0xff]);
}
const multipart = (b) => /^--[^\r\n]*\r?\n(?:[^\r\n:]+:[^\r\n]*\r?\n)*?content-type:[ \t]*image\/jpeg[ \t]*\r?\n/i.test(b.toString("latin1", 0, 1024));

const ASF = [0x30, 0x26, 0xb2, 0x75, 0x8e, 0x66, 0xcf, 0x11, 0xa6, 0xd9, 0x00, 0xaa, 0x00, 0x62, 0xce, 0x6c];
const WTV = [0xb7, 0xd8, 0x00, 0x20, 0x37, 0x49, 0xda, 0x11, 0xa6, 0x4e, 0x00, 0x07, 0xe9, 0x5e, 0xad, 0x8d];
// The key of a header partition pack, which an MXF starts with.
const MXF = [0x06, 0x0e, 0x2b, 0x34, 0x02, 0x05, 0x01, 0x01, 0x0d, 0x01, 0x02, 0x01, 0x01, 0x02];
const MXF_KEY = Buffer.from(MXF);
const webp = (b) => ascii(b, 0, "RIFF") && ascii(b, 8, "WEBP");

// The kinds of video reframekit reads, each as the -f that names ffmpeg's
// demuxer for it and how the file tells it: `b`, its first HEAD bytes after
// its ID3v2 tags, `size`, how many it has after them, `fd`, the file, and
// `tag`, how many the tags take. MARKED are read first, each with a mark of
// its own at a fixed place, an MP4 or a MOV by its boxes last. The still
// pictures are told so that a run refuses them as such: their demuxers read
// the one file, as image2 does not.
const MARKED = [
  { format: "matroska", test: matroska },
  { format: "avi", test: (b) => (ascii(b, 0, "RIFF") && ["AVI ", "AVIX", "AVI\x19", "AMV "].some((form) => ascii(b, 8, form))) || (ascii(b, 0, "ON2 ") && ascii(b, 8, "ON2f")) },
  { format: "asf", test: (b) => bytes(b, 0, ASF) },
  { format: "flv", test: (b) => ascii(b, 0, "FLV") && b.length >= 9 && b[3] < 5 && b[5] === 0 && b.readUInt32BE(5) > 8 },
  { format: "mxf", test: (b) => bytes(b, 0, MXF) },
  { format: "dv", test: (b) => bytes(b, 0, [0x1f, 0x07, 0x00]) && (b[3] === 0x3f || b[3] === 0xbf) },
  { format: "ogg", test: (b) => ascii(b, 0, "OggS") && b[4] === 0 },
  { format: "ivf", test: (b) => ascii(b, 0, "DKIF") },
  { format: "yuv4mpegpipe", test: (b) => ascii(b, 0, "YUV4MPEG2 ") },
  { format: "nut", test: (b) => ascii(b, 0, "nut/multimedia container\0") },
  { format: "rm", test: (b) => ascii(b, 0, ".RMF\0\0") },
  { format: "swf", test: (b) => ["FWS", "CWS", "ZWS"].some((mark) => ascii(b, 0, mark)) && b.length >= 8 && b[3] > 0 && b[3] < 60 },
  { format: "wtv", test: (b) => bytes(b, 0, WTV) },
  { format: "gif", test: (b) => ascii(b, 0, "GIF87a") || ascii(b, 0, "GIF89a") },
  { format: "apng", test: animated },
  { format: "webp_anim", test: (b) => webp(b) && ascii(b, 12, "VP8X") && b.length > 20 && (b[20] & 2) !== 0 },
  { format: "png_pipe", test: (b) => bytes(b, 0, PNG) },
  { format: "jpeg_pipe", test: jpeg },
  { format: "mpjpeg", test: multipart },
  { format: "webp_pipe", test: webp },
  { format: "bmp_pipe", test: (b) => ascii(b, 0, "BM") && b.length >= 18 && b.readUInt32LE(6) === 0 && b.readUInt32LE(14) >= 12 && b.readUInt32LE(14) <= 255 },
  { format: "tiff_pipe", test: (b) => bytes(b, 0, [0x49, 0x49, 0x2a, 0x00]) || bytes(b, 0, [0x4d, 0x4d, 0x00, 0x2a]) },
  // A Video CD's file, an MPEG-PS in the disc's sectors.
  { format: "mpeg", test: (b) => ascii(b, 0, "RIFF") && ascii(b, 8, "CDXA") },
  { format: "mpeg", test: packed },
  { format: "mov", test: boxed },
];

// The streams, an MPEG-TS among them, which has no mark but its packets. The
// lists (LISTS) are looked for before them, as a long one can have lines
// that stand as far apart as those packets, and not before MARKED, as a
// picture with no zero byte near its start, such as a Y4M's, can hold any
// few letters.
const STREAMS = [
  { format: "mpegts", test: (b) => transport(b) },
  { format: "mpeg", test: (b) => bytes(b, 0, [0x00, 0x00, 0x01, 0xba]) },
  { format: "mpegvideo", test: (b) => startCode(b) === 0xb3 },
  { format: "m4v", test: mpeg4 },
  { format: "obu", test: (b) => bytes(b, 0, [0x12, 0x00, 0x0a]) },
];
const TABLE = [...MARKED, ...STREAMS];

// The kinds of the table whose own start may lie up to PROBED bytes in, in a
// file told as none of it by its first bytes: a broadcast recorded from its
// middle, or cut, with a part of a packet or a recorder's own head first, an
// MXF with the run-in the format allows, up to SCAN bytes, and a DV or an
// MPEG video that starts inside a frame. ffmpeg's demuxers find that start
// themselves.
const LATER = [
  { format: "mpegts", test: (b, rest) => transport(b, b.length, rest) },
  { format: "mpeg", test: program },
  { format: "mxf", test: (b) => b.subarray(0, SCAN + MXF.length).includes(MXF_KEY) },
  { format: "dv", test: sequences },
  { format: "mpegvideo", test: (b) => raw(b, false) },
  { format: "m4v", test: (b) => raw(b, true) },
];

// The kinds of video in the table, in words, as a refusal and the README
// name them.
const READS = "MP4, MOV, 3GP, Matroska, WebM, AVI, WMV, FLV, MPEG-TS, MPEG-PS, MXF, DV, Ogg, GIF, APNG, animated WebP, IVF, Y4M, NUT, RealMedia, SWF, WTV, and MPEG-1, MPEG-2, MPEG-4, AV1 or Motion JPEG video in a file of its own";

// Lists of other files or streams, each by the mark ffmpeg knows it by in
// the text before the file's first NUL byte, as far in as ffmpeg looks for
// it (PROBED). None is in the table, so none is ever opened as one: they are
// told so that the refusal can say what the file is, and what ffmpeg would
// do with it.
const LISTS = [
  [/^#EXTM3U/, "an HLS playlist"],
  [/^ffconcat version/, "an ffconcat list"],
  [/<MPD/i, "a DASH manifest"],
  [/<CompositionPlaylist/i, "an IMF composition"],
  [/(?:^|\n\r?)c=IN IP/, "an SDP description", "which has ffmpeg wait for a stream from the network"],
  [/^# VobSub index file/, "a VobSub index"],
];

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
    let tag = 0;
    for (let n = 0, length; n < TAGS_MOST && tag < stat.size && (length = id3Length(readAt(fd, tag, 10))); n++) tag += length;
    const head = readAt(fd, tag, HEAD);
    const among = (rows, b = head) => rows.find(({ test }) => test(b, stat.size - tag, fd, tag));
    const further = () => (head.length < HEAD ? head : readAt(fd, tag, PROBED));
    let row = among(MARKED);
    if (!row) {
      const start = head.includes(0) ? head : further();
      const nul = start.indexOf(0);
      const text = start.toString("latin1", 0, nul < 0 ? start.length : nul);
      const list = LISTS.find(([mark]) => mark.test(text));
      if (list) throw refused(`it is ${list[1]}, ${list[2] || "a list of other files for ffmpeg to open"}, and reframekit reads video files: give it the video itself`);
      row = among(STREAMS) || among(LATER, further());
    }
    if (!row) throw refused(`it is not a kind of video reframekit reads, or it is cut short or damaged. It reads ${READS}: turn any other into an MP4 first`);
    if (tag && row.format === "mov") throw refused("it starts with an ID3v2 tag, and ffmpeg can read an MP4 or a MOV behind one from the wrong place, or not at all: give a copy of it without the tag");
    return { fd, format: row.format, skip: tag };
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
