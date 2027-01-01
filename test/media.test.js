"use strict";

// The kinds of video reframekit reads (lib/media.js): each is told by its
// own first bytes and opened with its format named, so that neither the name
// of a video nor what is in it has ffprobe or ffmpeg open another file, and
// a file that only a folder's formats.json names is read as the folder's own
// file, through no link, from the first look at it to the last.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");
const { tell, hold, TABLE, READS } = require("../skills/reframekit/scripts/lib/media");
const { probe } = require("../skills/reframekit/scripts/lib/ffmpeg");
const { layoutOf } = require("../skills/reframekit/scripts/lib/check");
const { loudnessOf } = require("../skills/reframekit/scripts/lib/render");
const { printOf } = require("../skills/reframekit/scripts/lib/folder");
const { dir, ffmpeg, fixture, loudness, cli, outDir } = require("./helpers");

const posix = { skip: process.platform === "win32" ? "the stand-ins are shell scripts" : false };
const linux = { skip: process.platform !== "linux" ? "only Linux reads a file through /proc/self/fd" : false };
const at = (name) => path.join(dir, name);
const json = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const which = (name) => spawnSync("sh", ["-c", `command -v ${name}`], { encoding: "utf8" }).stdout.trim();
const listed = (kind) => spawnSync("ffmpeg", ["-hide_banner", `-${kind}`], { encoding: "utf8", maxBuffer: 1 << 26 }).stdout;
const encoders = new Set([...listed("encoders").matchAll(/^ [A-Z.]{6} (\S+)/gm)].map((m) => m[1]));
const demuxers = new Set([...listed("demuxers").matchAll(/^ [D ]..? ?(\S+)/gm)].flatMap((m) => m[1].split(",")));

// Stand-ins for ffmpeg and ffprobe that leave a line with the arguments of
// each start in `log`, and then run the real one, with `first` before it for
// a start whose arguments hold `on`: the environment that names them.
let made = 0;
function logged(log, { on = null, first = "" } = {}) {
  const bin = outDir(`logged-${++made}`);
  fs.mkdirSync(bin);
  const env = { ...process.env };
  for (const [name, variable] of [["ffmpeg", "FFMPEG_PATH"], ["ffprobe", "FFPROBE_PATH"]]) {
    const file = path.join(bin, name);
    fs.writeFileSync(file, `#!/bin/sh\necho "${name} $*" >> "${log}"\n${on ? `case " $* " in *"${on}"*) ${first};; esac\n` : ""}exec "${which(name)}" "$@"\n`);
    fs.chmodSync(file, 0o755);
    env[variable] = file;
  }
  return env;
}

// The packets of a file's picture, each its size and its checksum.
function packets(file) {
  const r = spawnSync("ffmpeg", ["-hide_banner", "-nostdin", "-v", "error", "-i", file, "-map", "0:V:0", "-c", "copy", "-f", "framecrc", "pipe:1"], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.split("\n").filter((l) => /^\d/.test(l)).map((l) => l.split(",").slice(4, 6).join(",").trim());
}

const latin = (text) => Buffer.from(text, "latin1");
const u32 = (n) => Buffer.from([n >>> 24, n >>> 16, n >>> 8, n]);
const box = (kind, ...body) => Buffer.concat([u32(8 + Buffer.concat(body).length), latin(kind), ...body]);
const chunk = (kind, length) => Buffer.concat([u32(length), latin(kind), Buffer.alloc(length + 4)]);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const ebml = (type) => Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x80 | (7 + type.length), 0x42, 0x86, 0x81, 1, 0x42, 0x82, 0x80 | type.length]), latin(type)]);
const packetsOf = (size, first = 0) => Buffer.concat([Buffer.alloc(first), ...Array(6).fill(Buffer.concat([Buffer.from([0x47, 1, 0, 0x10]), Buffer.alloc(size - 4, 0xff)]))]);
// Bytes of no kind, as a part of a packet or a recorder's own head can be.
const junk = (length) => Buffer.alloc(length, 0x55);
// A pack of an MPEG-PS, as MPEG-2 and as MPEG-1 have it, and a packet.
const pack2 = Buffer.from([0, 0, 1, 0xba, 0x44, 0, 4, 0, 4, 1, 0, 0, 3, 0xf8 | 2, 0xff, 0xff]);
const pack1 = Buffer.from([0, 0, 1, 0xba, 0x21, 0, 1, 0, 1, 0x80, 0, 1]);
const packet = (id, length = 200) => Buffer.concat([Buffer.from([0, 0, 1, id, length >> 8, length & 255]), Buffer.alloc(length, 0x33)]);
// A start code of an MPEG video, with a few bytes of what it starts.
const code = (id, length = 40) => Buffer.concat([Buffer.from([0, 0, 1, id]), Buffer.alloc(length, 0x66)]);
// A MOV whose one track is an MPEG-PS, as QuickTime wrapped an MPEG-1 film.
const packed = (ps) => Buffer.concat([box("moov", box("trak", box("mdia", box("hdlr", Buffer.alloc(4), latin("mhlrMPEG"), Buffer.alloc(12))))), box("mdat", ps)]);
// The sectors of a Video CD, 2352 bytes each, which hold `ps`, 2324 bytes a
// sector, between their own, after `empty` ones.
const sectors = (ps, empty = 0) =>
  Buffer.concat(
    Array.from({ length: empty + Math.ceil(ps.length / 2324) }, (_, n) => {
      const sector = Buffer.alloc(2352);
      Buffer.from([0, ...Array(10).fill(0xff), 0, 0, 2, n % 75, 2, 1, 1, 0x62, 0x0f, 1, 1, 0x62, 0x0f]).copy(sector);
      if (n >= empty) ps.copy(sector, 24, (n - empty) * 2324, (n - empty + 1) * 2324);
      return sector;
    }),
  );
// An ID3v2 tag that holds one title, with a footer if it is to have one.
function id3(title = "a title", footer = false) {
  const text = Buffer.concat([Buffer.from([3]), latin(title)]);
  const frame = Buffer.concat([latin("TIT2"), seven(text.length), Buffer.alloc(2), text]);
  const head = (mark) => Buffer.concat([latin(mark), Buffer.from([4, 0, footer ? 0x10 : 0]), seven(frame.length)]);
  return Buffer.concat([head("ID3"), frame, ...(footer ? [head("3DI")] : [])]);
}
const seven = (n) => Buffer.from([(n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127]);
const vp8x = (flags) => Buffer.concat([latin("RIFF\0\0\0\0WEBPVP8X\x0a\0\0\0"), Buffer.from([flags]), Buffer.alloc(9)]);

// First bytes of each format of the table, one or more of each.
const HEADS = {
  // With its type, and with a header that gives none and an empty one.
  matroska: [ebml("matroska"), ebml("webm"), Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x84, 0x42, 0x86, 0x81, 1, 0x18, 0x53, 0x80, 0x67]), Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x80, 0x18, 0x53, 0x80, 0x67])],
  avi: [latin("RIFF\0\0\0\0AVI LIST"), latin("RIFF\0\0\0\0AMV LIST"), latin("ON2 \0\0\0\0ON2fLIST")],
  asf: [Buffer.from([0x30, 0x26, 0xb2, 0x75, 0x8e, 0x66, 0xcf, 0x11, 0xa6, 0xd9, 0, 0xaa, 0, 0x62, 0xce, 0x6c])],
  flv: [latin("FLV\x01\x05\0\0\0\x09\0\0\0\0")],
  mxf: [Buffer.from([6, 0x0e, 0x2b, 0x34, 2, 5, 1, 1, 0x0d, 1, 2, 1, 1, 2, 4, 0, 0x83, 0, 0, 0x78, 0, 1, 0, 3])],
  dv: [Buffer.from([0x1f, 7, 0, 0x3f, 0, 0]), Buffer.from([0x1f, 7, 0, 0xbf, 0, 0])],
  ogg: [latin("OggS\0\x02")],
  ivf: [latin("DKIF\0\0\x20\0VP80")],
  // The second a picture with no zero byte, in which the letters stand that
  // a manifest and a description of a stream are told by.
  yuv4mpegpipe: [latin("YUV4MPEG2 W2 H2 F25:1 Ip\nFRAME\n"), latin(`YUV4MPEG2 W64 H64 F25:1 Ip C420jpeg\nFRAME\n${"F".repeat(900)}<MpD\nc=IN IP${"F".repeat(5000)}`)],
  nut: [latin("nut/multimedia container\0NM")],
  rm: [latin(".RMF\0\0\0\x12")],
  swf: [latin("FWS\x08\0\0\0\0"), latin("CWS\x08\0\0\0\0"), latin("ZWS\x0d\0\0\0\0")],
  wtv: [Buffer.from([0xb7, 0xd8, 0, 0x20, 0x37, 0x49, 0xda, 0x11, 0xa6, 0x4e, 0, 7, 0xe9, 0x5e, 0xad, 0x8d])],
  gif: [latin("GIF87a\x01\0"), latin("GIF89a\x01\0")],
  apng: [Buffer.concat([PNG, chunk("IHDR", 13), chunk("iCCP", 9000), chunk("acTL", 8), chunk("IDAT", 4)])],
  webp_anim: [vp8x(0x02), vp8x(0x12)],
  png_pipe: [Buffer.concat([PNG, chunk("IHDR", 13), chunk("IDAT", 4), chunk("acTL", 8)])],
  jpeg_pipe: [Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]), Buffer.from([13, 10, 0xff, 0xd8, 0xff, 0xe0, 0, 16])],
  mpjpeg: [latin("--frame\r\nContent-Type: image/jpeg\r\nContent-Length: 3\r\n\r\n\xff\xd8\xff"), latin("--a\nX-Time: 1.5\ncontent-type:image/jpeg\n\n\xff\xd8\xff")],
  webp_pipe: [latin("RIFF\0\0\0\0WEBPVP8 "), vp8x(0x10)],
  bmp_pipe: [latin("BM\x36\x10\0\0\0\0\0\0\x36\0\0\0\x28\0\0\0\x10\0\0\0")],
  tiff_pipe: [latin("II*\0\x08\0\0\0"), latin("MM\0*\0\0\0\x08")],
  mov: [Buffer.concat([box("ftyp", latin("isom\0\0\0\0")), box("moov", Buffer.alloc(8))]), box("wide"), box("skip", Buffer.alloc(4)), Buffer.concat([box("abcd", Buffer.alloc(4)), box("moov")]), Buffer.concat([box("styp", latin("msdh\0\0\0\0")), box("moof")]), Buffer.concat([u32(1), latin("mdat"), Buffer.from([0, 0, 0, 0, 0, 0, 0, 24]), Buffer.alloc(8)])],
  // The last starts with null packets, which say that they hold nothing.
  mpegts: [packetsOf(188), packetsOf(192, 4), packetsOf(204), Buffer.concat(Array(6).fill(Buffer.concat([Buffer.from([0x47, 0x1f, 0xff, 0]), Buffer.alloc(184)])))],
  mpeg: [Buffer.from([0, 0, 1, 0xba, 0x44]), latin("RIFF\0\0\0\0CDXAfmt "), packed(pack2)],
  mpegvideo: [Buffer.from([0, 0, 1, 0xb3, 0x14, 0]), Buffer.concat([Buffer.alloc(40), Buffer.from([0, 0, 1, 0xb3, 0x14, 0])])],
  m4v: [Buffer.from([0, 0, 1, 0xb0, 1, 0]), Buffer.from([0, 0, 1, 0, 0, 0, 1, 0x20, 0, 0xc4, 0, 0, 1, 0xb6, 0x10]), Buffer.from([0, 0, 0, 1, 0x20, 0, 0xc4, 0, 0, 1, 0xb6, 0x10])],
  obu: [Buffer.from([0x12, 0, 0x0a, 0x0b])],
};

const NONE = `it is not a kind of video reframekit reads, or it is cut short or damaged. It reads ${READS}: turn any other into an MP4 first`;

test("each format of the table is told by the file's own first bytes, also behind one ID3v2 tag or more, whatever the file is called, but for an MP4 behind one, which is refused, and a kind of file outside the table is told as none", () => {
  assert.deepEqual(Object.keys(HEADS).sort(), [...new Set(TABLE.map((row) => row.format))].sort());
  const file = at("told.mkv");
  for (const [format, heads] of Object.entries(HEADS)) {
    for (const [i, head] of heads.entries()) {
      fs.writeFileSync(file, head);
      assert.deepEqual(tell(file), { format, skip: 0 }, `${format} ${i}`);
      for (const tags of [[id3()], [id3("with a footer", true), id3("x".repeat(3000))]]) {
        fs.writeFileSync(file, Buffer.concat([...tags, head]));
        if (format === "mov") assert.throws(() => tell(file), { why: "it starts with an ID3v2 tag, and ffmpeg can read an MP4 or a MOV behind one from the wrong place, or not at all: give a copy of it without the tag" });
        else assert.deepEqual(tell(file), { format, skip: Buffer.concat(tags).length }, `${format} ${i} behind ${tags.length}`);
      }
    }
  }
  // Text, bytes with no mark, a document type no Matroska file has, a
  // Matroska's header cut before its type, a RIFF of another kind, a sound,
  // a JPEG XL and a JPEG 2000 in their boxes, a raw H.264 stream, a PSD, a
  // multipart answer of no JPEG, and marks cut short.
  const others = [latin("some notes\n"), Buffer.alloc(5000), Buffer.alloc(5000, 0xff), ebml("other"), ebml("matroska").subarray(0, 9), latin("RIFF\0\0\0\0WAVEfmt "), latin("fLaC\0\0\0\x22"), Buffer.concat([box("JXL ", Buffer.from([0x0d, 0x0a, 0x87, 0x0a])), box("ftyp", latin("jxl \0\0\0\0jxl "))]), Buffer.concat([box("jP  ", Buffer.from([0x0d, 0x0a, 0x87, 0x0a])), box("ftyp", latin("jp2 \0\0\0\0jp2 "))]), Buffer.from([0, 0, 0, 1, 0x67, 0x42]), latin("8BPS\0\x01"), latin("--a\r\nContent-Type: text/html\r\n\r\nimage/jpeg"), ...Object.values(HEADS).flat().filter((head) => head.length > 4).map((head) => head.subarray(0, 2))];
  for (const [i, body] of others.entries()) {
    fs.writeFileSync(file, body);
    assert.throws(() => tell(file), { message: NONE, why: NONE }, `other ${i}: ${body.subarray(0, 8).toString("hex")}`);
  }
  fs.writeFileSync(file, "");
  assert.throws(() => tell(file), { message: "it is empty" });
});

test("a stream whose own start lies after other bytes, as far in as ffmpeg looks for it, is told as one, as a recording begun in its middle is, and so is a DV or an MPEG video that starts inside a frame, and a list of files whose lines stand as far apart as the packets of an MPEG-TS as a list", () => {
  const file = at("later.mkv");
  const told = (...parts) => {
    fs.writeFileSync(file, Buffer.concat(parts));
    return tell(file).format;
  };
  const packets = packetsOf(188);
  const mxf = HEADS.mxf[0];
  const later = {
    // One sync byte lost among the first, a recorder's head, and a cut.
    mpegts: [Buffer.concat([packets.subarray(0, 188), Buffer.from([0]), packets.subarray(189), packets]), Buffer.concat([junk(3760), packets]), Buffer.concat([junk(1_000_000), packetsOf(192)])],
    // Zeros, the rest of a packet, streams of packets with no pack, and the
    // sectors of a Video CD, each a pack and a packet, cut in one of them.
    mpeg: [Buffer.concat([Buffer.alloc(40), pack2, packet(0xbb, 18), packet(0xe0)]), Buffer.concat([junk(700), pack2, packet(0xe0), packet(0xc0)]), Buffer.concat([junk(1_000_000), pack1, packet(0xe0), packet(0xc0)]), Buffer.concat([packet(0xe0), packet(0xc0), packet(0xe0)]), sectors(Buffer.concat(Array(4).fill(Buffer.concat([pack1, packet(0xe0, 2306)])))).subarray(1000)],
    mxf: [Buffer.concat([junk(1), mxf]), Buffer.concat([junk(65536), mxf])],
    // A box of another kind first, however long.
    mov: [Buffer.concat([box("thmb", junk(1_200_000)), box("ftyp", latin("isom\0\0\0\0")), box("moov")])],
    // The header of each of a frame's sequences, the first at 9,000 bytes.
    dv: [Buffer.concat([junk(9000), ...[0, 1, 2, 3, 4].map((n) => Buffer.concat([Buffer.from([0x1f, (n << 4) | 7, 0, 0x3f]), junk(11996)]))])],
    // From a group of pictures, a picture and the inside of one on.
    mpegvideo: [Buffer.concat([code(0xb8), code(0), code(1), code(0xb3), code(0xb5), code(0)]), Buffer.concat([code(0), code(1), code(0xb3), code(0)]), Buffer.concat([junk(5000), code(2), code(0), code(1), code(0xb3)])],
    m4v: [Buffer.concat([code(0xb2), code(0xb0), code(0xb5), code(0), code(0x20), code(0xb6)]), Buffer.concat([junk(5000), code(0xb6), code(0xb3), code(0), code(0x20), code(0xb6)])],
  };
  for (const [format, heads] of Object.entries(later)) {
    for (const [i, head] of heads.entries()) assert.equal(told(head), format, `${format} ${i}`);
  }
  // Not one farther in, nor bytes that only read like a packet's first, nor
  // an H.264 stream whose first codes read like an MPEG-4 one's; nor, as an
  // MPEG video, the damaged packets of an MPEG-PS, which hold one between
  // their own codes, or an AVS stream, whose codes are of the same form.
  const holds = Buffer.concat([code(0xb3), code(0), code(1), code(0x20), code(0xb6)]);
  for (const head of [Buffer.concat([junk(1 << 20), packets]), Buffer.concat([junk(1 << 20), pack2, packet(0xe0), packet(0xc0)]), Buffer.concat([junk(65537), mxf]), Buffer.alloc(5000, 0x47), Buffer.concat([packet(0xe0), junk(500)]), Buffer.from([0, 0, 1, 9, 0x10, 0, 0, 1, 0x27, 0x42, 0, 0x1e, 0, 0, 1, 0x65, 0x88]), Buffer.concat([junk(9), code(0xe0), holds]), Buffer.concat([junk(9), code(0xb0), code(0xb3), code(0), code(1), code(0xb6), code(0)])]) {
    assert.throws(() => told(head), { message: NONE });
  }
  // Nor fifteen that look like packets in the middle of other bytes, nor a
  // long page that holds a letter G at the distance of a packet, however often.
  for (const size of [188, 192, 204]) {
    const some = junk(300_000);
    for (let n = 0; n < 15; n++) some.write("\x47\x01\x00\x10", 9000 + n * size, "latin1");
    assert.throws(() => told(some), { message: NONE }, `fifteen ${size} apart`);
    const page = Buffer.from(`<!DOCTYPE html>\n${"a page of text, ".repeat(20_000)}`);
    for (let n = 0; n < 60; n++) page.write("Gxx1", 9000 + n * size, "latin1");
    assert.throws(() => told(page), { message: NONE }, `a page with letters ${size} apart`);
  }
  // Nor a piece of an AVI, whose picture's chunks are the frames of an MPEG-4
  // or an MPEG-2 stream, behind the head of each: read as the stream alone it
  // would be a video without the file's sound, and as long as that piece.
  const frame = (kind, body) => Buffer.concat([latin(kind), Buffer.from([body.length & 255, body.length >> 8, 0, 0]), body]);
  for (const body of [Buffer.concat([code(0), code(0x20), code(0xb6)]), Buffer.concat([code(0xb3), code(0), code(1)])]) {
    for (const kind of ["00dc", "00db", "12dc"]) {
      for (const first of [junk(5000), Buffer.alloc(512)]) assert.throws(() => told(first, frame(kind, body), frame("01wb", junk(300)), frame(kind, body)), { message: NONE }, kind);
    }
    assert.match(told(junk(5000), latin("00dx"), Buffer.alloc(4), body), /^(?:m4v|mpegvideo)$/);
  }
  const line = (n) => `#EXTINF:6.0,\nhttps://example.com/G/${String(n).padStart(4, "0")}.ts?token=`;
  for (const size of [188, 192, 204]) {
    const list = `#EXTM3U\n${Array.from({ length: 20 }, (_, n) => `${line(n).padEnd(size - 1, "Gx")}\n`).join("")}`;
    assert.throws(() => told(Buffer.from(list)), { message: /^it is an HLS playlist, a list of other files/ }, `lines of ${size}`);
  }
});

test("each part of a kind's mark counts: a file with all but one of them is not told as that kind, and neither is one whose mark lies behind more boxes or tags than are looked through", () => {
  const file = at("almost.mp4");
  const told = (...parts) => {
    fs.writeFileSync(file, Buffer.concat(parts));
    return tell(file).format;
  };
  const none = (name, ...parts) => assert.throws(() => told(...parts), { message: NONE }, name);
  // Packets that hold nothing, and are no null packets by their number.
  const other = Buffer.concat(Array(6).fill(Buffer.concat([Buffer.from([0x47, 0x1f, 0xfe, 0]), Buffer.alloc(184)])));
  none("empty packets of a program", other);
  // The five sequences of a DV: four of them, and five with one byte of the
  // third one's header changed.
  const sequences = (n) => Buffer.concat([junk(9000), ...Array.from({ length: n }, () => Buffer.concat([Buffer.from([0x1f, 7, 0, 0x3f]), junk(11996)]))]);
  assert.equal(told(sequences(5)), "dv");
  none("four sequences", sequences(4));
  for (const [byte, value] of [[0, 0x1e], [1, 0x06], [2, 1], [3, 0x3e]]) {
    const changed = sequences(5);
    changed[9000 + 2 * 12000 + byte] = value;
    none(`byte ${byte} of a sequence`, changed);
  }
  // Two units of an MPEG-PS that end the file, and two that do not.
  assert.equal(told(junk(700), pack2, packet(0xe0)), "mpeg");
  none("two units and more", junk(700), pack2, packet(0xe0), junk(50));
  // The sectors of a Video CD: two of them, and more with a pack and no packet.
  const sector = Buffer.concat([pack2, packet(0xe0, 2324 - pack2.length - 6)]);
  assert.equal(told(junk(100), sectors(Buffer.concat([sector, sector, sector]))), "mpeg");
  none("two sectors", junk(100), sectors(Buffer.concat([sector, sector])));
  none("packs alone", junk(100), sectors(Buffer.concat(Array(5).fill(Buffer.concat([pack2, junk(2324 - pack2.length)])))));
  // The handler of an MPEG-PS in a MOV: its words elsewhere in one, and in a
  // file with no box.
  assert.equal(told(packed(pack2)), "mpeg");
  assert.equal(told(box("free", latin("mhlrMPEG")), box("moov", Buffer.alloc(8)), box("mdat", pack2)), "mov");
  none("a text with a handler's words", latin("some notes on hdlr\0\0\0\0mhlrMPEG and the like\n"));
  // The box a MOV is told by, as the thousandth and as the one after it, and
  // a tag before a GIF, each of 10 bytes.
  const boxes = (n) => Buffer.concat(Array(n).fill(box("abcd")));
  assert.equal(told(boxes(999), box("moov")), "mov");
  none("a thousand boxes", boxes(1000), box("moov"));
  const tags = (n) => Buffer.concat(Array(n).fill(Buffer.concat([latin("ID3\x04\0\0"), seven(0)])));
  assert.equal(told(tags(1000), HEADS.gif[0]), "gif");
  none("a thousand tags", tags(1001), HEADS.gif[0]);
});

test("a recording begun in its middle is planned from there on: an MPEG-TS behind a recorder's head as without it, and an MPEG-PS, a DV, an MPEG-2 and an MPEG-4 stream cut at a byte from their next packet, frame or header on", () => {
  const made = (name, args, size = "320x240") => {
    ffmpeg(["-f", "lavfi", "-i", `testsrc2=s=${size}:r=25:d=4`, ...args, at(name)]);
    return fs.readFileSync(at(name));
  };
  const planned = (name, ...parts) => {
    if (parts.length) fs.writeFileSync(at(name), Buffer.concat(parts));
    const out = at(`plan of ${name}`);
    const r = cli([at(name), "--plan", "--for", "square", "--out", out]);
    assert.equal(r.status, 0, r.stderr);
    const { width, height, duration, shots } = json(path.join(out, "crop.json"));
    return { width, height, duration, shots: shots.length };
  };
  const ts = made("later.ts", ["-c:v", "mpeg2video"]);
  const bare = planned("later.ts");
  assert.ok(bare.width === 320 && bare.duration > 3.9, JSON.stringify(bare));
  assert.deepEqual(planned("later junk.ts", junk(3760), ts), bare);
  const ps = made("later.mpg", ["-c:v", "mpeg1video", "-g", "12", "-f", "mpeg"]);
  const cut = planned("later cut.mpg", ps.subarray(Math.floor(ps.length / 4) + 5));
  assert.ok(cut.width === 320 && cut.duration > 2 && cut.duration < 3.9, JSON.stringify(cut));
  for (const [name, codec, args, size] of [["later.dv", "dvvideo", ["-pix_fmt", "yuv420p"], "720x576"], ["later.m2v", "mpeg2video", ["-g", "12", "-f", "mpeg2video"]], ["later.m4v", "mpeg4", ["-g", "12", "-f", "m4v"]]]) {
    const body = made(name, ["-c:v", codec, ...args], size);
    const whole = planned(name);
    // In the 27th of a DV's 100 frames, a third of the way in, and in one of
    // the first pictures of the others, which take the most bytes.
    const rest = planned(`cut ${name}`, body.subarray(Math.floor(body.length * 0.2633)));
    assert.deepEqual([rest.width, rest.height], [whole.width, whole.height], name);
    assert.ok(whole.duration > 3.9 && rest.duration > 2.3 && rest.duration < whole.duration, `${name}: ${JSON.stringify([whole, rest])}`);
  }
});

test("a Video CD's file, whose sectors stand between the packets, is planned as the film on it, whole or cut in its middle, and so is a MOV that holds an MPEG-PS as its one track", () => {
  const film = at("disc.mpg");
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=352x288:r=25:d=4", "-f", "lavfi", "-i", "sine=d=4:r=44100", "-target", "pal-vcd", film]);
  const ps = fs.readFileSync(film);
  const planned = (name, body) => {
    if (body) fs.writeFileSync(at(name), body);
    const out = at(`plan of ${name}`);
    const r = cli([at(name), "--plan", "--for", "square", "--out", out]);
    assert.equal(r.status, 0, r.stderr);
    const { width, height, duration, shots } = json(path.join(out, "crop.json"));
    return { width, height, duration, shots: shots.length };
  };
  const bare = planned("disc.mpg");
  assert.ok(bare.height === 288 && bare.duration > 3.9, JSON.stringify(bare));
  const riff = latin("RIFF\0\0\0\0CDXAfmt \x10\0\0\0\0\0\0\0\x11\x11XA\0\0\0\0\0\0data\0\0\0\0");
  // The 30 empty sectors a disc's track starts with come to 70 KB.
  assert.deepEqual(planned("AVSEQ01.DAT", Buffer.concat([riff, sectors(ps, 30)])), bare);
  assert.deepEqual(planned("wrapped.mov", packed(ps)), bare);
  const disc = sectors(ps);
  const cut = planned("cut.dat", disc.subarray(Math.floor(disc.length / 4) + 5));
  assert.ok(cut.height === 288 && cut.duration > 2.2 && cut.duration < 3.4, JSON.stringify(cut));
});

test("a photo that is two JPEGs, as a phone's HDR photo is, is no video, and JPEGs in a multipart answer, as a camera on the network sends them, are rendered as the film they are", () => {
  const [photo, gain] = ["320x240", "80x60"].map((size) => {
    ffmpeg(["-f", "lavfi", "-i", `color=c=navy:s=${size}`, "-frames:v", "1", "-c:v", "mjpeg", "-f", "image2", "-update", "1", at("part.jpg")]);
    return fs.readFileSync(at("part.jpg"));
  });
  for (const name of ["hdr.jpg", "hdr.mp4"]) {
    fs.writeFileSync(at(name), Buffer.concat([photo, gain]));
    const r = cli([at(name), "--for", "square", "--out", at("photo-out")]);
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.stderr, `reframekit: ${at(name)} is a still picture or shorter than a quarter of a second, not a video to reframe\n`);
    assert.ok(!fs.existsSync(at("photo-out")));
  }
  const camera = at("camera.mjpg");
  ffmpeg(["-i", fixture("twoShots"), "-an", "-c:v", "mjpeg", "-f", "mpjpeg", camera]);
  const out = at("camera-out");
  const r = cli([camera, "--for", "180x320", "--out", out]);
  assert.equal(r.status, 0, r.stderr);
  const crop = json(path.join(out, "crop.json"));
  assert.ok(Math.abs(crop.duration - 4) < 0.9 && crop.shots.length === 2, JSON.stringify([crop.duration, crop.shots.length]));
  assert.ok(packets(path.join(out, "180x320.mp4")).length >= 99);
});

test("a file of each kind whose encoder this ffmpeg has is read as its own kind under any name, with the size and the length ffprobe gives it", () => {
  const picture = ["-f", "lavfi", "-i", "testsrc2=s=320x240:r=25:d=2"];
  const kinds = [
    ["matroska", "a.mkv", "mpeg4"], ["matroska", "a.webm", "libvpx"], ["avi", "a.avi", "mpeg4"], ["asf", "a.wmv", "wmv2"], ["flv", "a.flv", "flv"], ["ogg", "a.ogv", "libtheora"], ["ivf", "a.ivf", "libvpx"],
    ["yuv4mpegpipe", "a.y4m", "wrapped_avframe"], ["nut", "a.nut", "mpeg4"], ["rm", "a.rm", "rv10"], ["swf", "a.swf", "flv"], ["wtv", "a.wtv", "mpeg2video"], ["gif", "a.gif", "gif"], ["apng", "a.apng", "apng", ["-f", "apng"]],
    ["mov", "a.mov", "mpeg4"], ["mov", "a.mp4", "mpeg4"], ["mov", "a.3gp", "mpeg4"], ["mov", "fragments.mp4", "mpeg4", ["-movflags", "frag_keyframe+empty_moov"]], ["mpegts", "a.ts", "mpeg2video"], ["mpegts", "a.m2ts", "mpeg2video"], ["mpeg", "a.mpg", "mpeg1video"],
    ["mpegvideo", "a.m2v", "mpeg2video", ["-f", "mpeg2video"]], ["m4v", "a.m4v", "mpeg4", ["-f", "m4v"]], ["mxf", "a.mxf", "mpeg2video"], ["jpeg_pipe", "a.mjpeg", "mjpeg", ["-f", "mjpeg"]], ["mpjpeg", "a.mjpg", "mjpeg", ["-f", "mpjpeg"]],
  ];
  const read = new Set();
  for (const [format, name, codec, more = []] of kinds) {
    if (!encoders.has(codec)) continue;
    const file = at(`kind of ${name}`);
    ffmpeg([...picture, "-c:v", codec, ...more, file]);
    // Under a name of another kind, or of none.
    const named = at(`${read.size}.txt`);
    fs.renameSync(file, named);
    assert.deepEqual(tell(named), { format, skip: 0 }, name);
    const info = probe(named);
    assert.deepEqual([info.demuxer, info.video.displayWidth, info.video.displayHeight], [format, 320, 240], name);
    // A raw stream states no length, or none that holds.
    if (!info.unstated && !["mpegvideo", "m4v"].includes(format)) assert.ok(Math.abs(info.duration - 2) < 0.35, `${name}: ${info.duration} s`);
    read.add(format);
  }
  for (const format of ["matroska", "avi", "mov", "mpegts", "mpeg", "gif", "jpeg_pipe", "mpjpeg"]) assert.ok(read.has(format), [...read].join(" "));
});

test("an AVI, a Matroska file and an MPEG-TS behind an ID3v2 tag, one longer than ffmpeg 9 looks past, are planned and rendered as without it, on every ffmpeg", () => {
  for (const [name, codec] of [["tagged.avi", "mpeg4"], ["tagged.mkv", "mpeg4"], ["tagged.ts", "mpeg2video"]]) {
    const bare = at(`bare ${name}`);
    ffmpeg(["-i", fixture("twoShots"), "-c:v", codec, "-q:v", "3", "-g", "10", "-an", bare]);
    const tagged = at(name);
    fs.writeFileSync(tagged, Buffer.concat([id3("one", true), id3("a cover ".repeat(10_000)), fs.readFileSync(bare)]));
    const [plain, behind] = [bare, tagged].map((file, i) => {
      const out = outDir(`tagged-${i}-${name}`);
      const run = cli([file, "--for", "180x320", "--out", out]);
      assert.equal(run.status, 0, `${name}: ${run.stderr}`);
      const { width, height, duration, shots } = json(path.join(out, "crop.json"));
      return { width, height, duration, shots, picture: packets(path.join(out, "180x320.mp4")) };
    });
    assert.ok(plain.shots.length > 1, JSON.stringify(plain.shots));
    assert.deepEqual(behind, plain, name);
  }
});

test("the README names every kind of video the table reads, as a refusal names them, and SKILL.md says what the refusals of the others mean", () => {
  const read = (...file) => fs.readFileSync(path.join(__dirname, "..", ...file), "utf8");
  assert.ok(read("README.md").includes(`The video is read as what it holds, told by its own first bytes and never by its name: ${READS}.`), READS);
  const skill = read("skills", "reframekit", "SKILL.md");
  for (const said of ["it is not a kind of video reframekit reads, or it is cut short or damaged", "it is an HLS playlist", "it starts with an ID3v2 tag"]) assert.ok(skill.includes(`"${said}`), said);
});

test("a video whose name reads as a numbered series of pictures, or as one plane of three, is read as the file it is, in a run and in a check, and nothing beside it is", () => {
  const folder = at("pattern-names");
  fs.mkdirSync(folder);
  for (const name of ["v0.png", "v1.png"]) ffmpeg(["-f", "lavfi", "-i", "color=red:s=640x360", "-frames:v", "1", "-f", "image2", "-update", "1", path.join(folder, name)]);
  for (const name of ["v.U", "v.V"]) fs.writeFileSync(path.join(folder, name), Buffer.alloc(720 * 576));
  const film = fixture("twoShots");
  const plain = cli([film, "--for", "180x320", "--out", at("pattern-plain")]);
  assert.equal(plain.status, 0, plain.stderr);
  for (const [i, name] of ["v%d.png", "v.Y"].entries()) {
    fs.copyFileSync(film, path.join(folder, name));
    const r = cli([name, "--for", "180x320", "--out", at(`pattern-${i}`)], { cwd: folder });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(packets(path.join(at(`pattern-${i}`), "180x320.mp4")), packets(path.join(at("pattern-plain"), "180x320.mp4")), name);
    const check = cli(["check", name, "--for", "youtube", "--out", at(`pattern-check-${i}`)], { cwd: folder });
    assert.ok([0, 1].includes(check.status), check.stderr);
    const rows = Object.fromEntries(json(path.join(at(`pattern-check-${i}`), "check.json")).results[0].checks.map((c) => [c.name, c.found]));
    assert.deepEqual([rows.size, rows.length], ["640x360", "4.00 s"], name);
  }
});

// Lists of other files, each naming `secret`, and what a refusal calls it.
const lists = (secret) => [
  ["an HLS playlist", `#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:8\n#EXT-X-MEDIA-SEQUENCE:0\n#EXTINF:4,\n${secret}\n#EXT-X-ENDLIST\n`],
  ["an ffconcat list", `ffconcat version 1.0\nfile '${secret}'\n`],
  ["a DASH manifest", `<?xml version="1.0"?>\n<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" profiles="urn:mpeg:dash:profile:isoff-on-demand:2011" type="static" mediaPresentationDuration="PT4S" minBufferTime="PT1S">\n<Period><AdaptationSet mimeType="video/mp4"><Representation id="a" bandwidth="128000" codecs="avc1.42c01e" width="640" height="360"><BaseURL>${secret}</BaseURL></Representation></AdaptationSet></Period>\n</MPD>\n`],
  ["an IMF composition", '<?xml version="1.0"?>\n<CompositionPlaylist xmlns="http://www.smpte-ra.org/schemas/2067-3/2016"></CompositionPlaylist>\n'],
  ["an SDP description", "v=0\no=- 0 0 IN IP4 127.0.0.1\ns=x\nc=IN IP4 127.0.0.1\nt=0 0\nm=video 5004 RTP/AVP 96\n"],
  ["a VobSub index", "# VobSub index file, v7 (do not modify this line!)\nsize: 720x576\n"],
  // ffmpeg looks for a mark in as much text as this.
  ["a DASH manifest", `<?xml version="1.0"?>\n<!--${"x".repeat(1000 * 1024)}-->\n<MPD></MPD>\n`],
];

test("a playlist, a manifest or any other list of files, whatever it is called, is refused before ffprobe or ffmpeg opens it, as the video, as a lone file to check, as one a checked folder's formats.json names and as one kept from an earlier run, so the files it names are never opened", posix, () => {
  const secret = at("secret.ts");
  ffmpeg(["-i", fixture("twoShots"), "-c", "copy", "-f", "mpegts", secret]);
  const calls = at("list-calls.txt");
  const env = logged(calls);
  const list = at("list.mp4");
  const why = (what) => `it is ${what}, ${what === "an SDP description" ? "which has ffmpeg wait for a stream from the network" : "a list of other files for ffmpeg to open"}, and reframekit reads video files: give it the video itself`;
  for (const [what, text] of lists(secret)) {
    fs.writeFileSync(list, text);
    const run = cli([list, "--for", "180x320", "--out", at("list-out")], { env });
    assert.equal(run.status, 1, run.stderr);
    assert.equal(run.stderr, `reframekit: Cannot read ${list}: ${why(what)}\n`);
    assert.ok(!fs.existsSync(at("list-out")));
    const lone = cli(["check", list, "--for", "youtube", "--out", at("list-lone")], { env });
    assert.equal(lone.status, 1, lone.stderr);
    assert.equal(lone.stderr, `reframekit: Cannot read ${list}: ${why(what)}\n`);
    assert.ok(!fs.existsSync(at("list-lone")));
  }
  // The same files named by a folder's formats.json, each under two names,
  // one of a playlist.
  const folder = at("list-checked");
  fs.mkdirSync(folder);
  const named = lists(secret).flatMap(([what, text], i) => [`listed-${i}.mp4`, `listed-${i}.m3u8`].map((file) => ({ file, what, text })));
  for (const { file, text } of named) fs.writeFileSync(path.join(folder, file), text);
  fs.writeFileSync(path.join(folder, "formats.json"), JSON.stringify({ reframekit: "0.2.0", files: named.map(({ file }) => ({ file, place: "tiktok" })) }));
  const check = cli(["check", folder], { env });
  assert.equal(check.status, 1, check.stderr);
  assert.deepEqual(json(path.join(folder, "check.json")).results.map((x) => [x.file, x.checks[0].found]), named.map(({ file, what }) => [file, `cannot be read: ${why(what)}`]));
  // And as files an earlier run left, whose formats.json gives their size
  // and hash, and no loudness.
  const kept = outDir("list-kept");
  const first = cli([fixture("twoShots"), "--for", "180x320", "--out", kept]);
  assert.equal(first.status, 0, first.stderr);
  const raw = json(path.join(kept, "formats.json"));
  const entry = raw.files[0];
  const left = lists(secret).map(([what, text], i) => {
    const place = `${100 + 2 * i}x100`;
    const file = path.join(kept, `${place}.mp4`);
    fs.writeFileSync(file, text);
    raw.written[`${place}.mp4`] = Buffer.byteLength(text);
    raw.hashes[`${place}.mp4`] = printOf(file).hash;
    raw.files.push({ ...entry, place, file: `${place}.mp4`, lufs: "x", truePeak: "x" });
    return [`${place}.mp4`, `cannot be read: ${why(what)}`, null];
  });
  fs.writeFileSync(path.join(kept, "formats.json"), JSON.stringify(raw));
  fs.rmSync(path.join(kept, "crop.json"));
  const again = cli([fixture("twoShots"), "--for", "180x320", "--out", kept], { env });
  assert.equal(again.status, 0, again.stderr);
  const files = json(path.join(kept, "formats.json")).files.filter((f) => f.file !== "180x320.mp4");
  assert.deepEqual(files.map((f) => [f.file, f.checks[0].found, f.lufs]), left);
  assert.ok(files.every((f) => f.pass === false));
  const said = fs.readFileSync(calls, "utf8");
  for (const name of ["list.mp4", "listed-", "x100.mp4", "secret"]) assert.ok(!said.includes(name), `${name} was given to ffprobe or ffmpeg`);
});

test("every start of ffprobe and ffmpeg that opens a video names its format, so a file put in its place while the run works is read as that format or not at all", posix, () => {
  const calls = at("format-calls.txt");
  const env = logged(calls);
  const film = fixture("twoShots");
  // One read as it is, one read from a copy, and one that states no length.
  const ts = at("named by format.ts");
  ffmpeg(["-i", film, "-c", "copy", "-f", "mpegts", ts]);
  const live = at("no length.mkv");
  const pipe = spawnSync("sh", ["-c", `"${which("ffmpeg")}" -hide_banner -v error -i "${film}" -c copy -f matroska pipe:1 | cat > "${live}"`], { encoding: "utf8" });
  assert.equal(pipe.status, 0, pipe.stderr);
  const runs = [
    [film, "--for", "180x320", "--out", at("format-film")],
    // It keeps the file of the run before.
    [film, "--for", "180x180", "--out", at("format-film")],
    ["check", at("format-film")],
    [ts, "--for", "180x320", "--out", at("format-ts")],
    [live, "--for", "180x320", "--plan", "--out", at("format-live")],
    ["check", live, "--for", "youtube", "--out", at("format-lone")],
  ];
  for (const args of runs) {
    const r = cli(args, { env });
    assert.ok((args[0] === "check" ? [0, 1] : [0]).includes(r.status), `${args.join(" ")}: ${r.stderr}`);
  }
  const formats = new Set();
  for (const line of fs.readFileSync(calls, "utf8").split("\n")) {
    for (const [, before, after] of line.matchAll(/(.*?) -i (?=(.*))/g)) {
      const format = /-f (\S+)$/.exec(before);
      assert.ok(format, `no format is named before -i ${after}`);
      formats.add(format[1]);
    }
    // Every ffprobe that reads a file reads it as an input given with -i.
    if (/^ffprobe .*-(show|print)/.test(line)) assert.match(line, / -i /);
  }
  for (const format of ["mov", "mpegts", "matroska"]) assert.ok(formats.has(format), [...formats].join(" "));
});

test("a file that a checked folder's formats.json names is read as the folder's own file: a link there has no fact of the file it leads to in CHECK.md, check.json or the summary, and a named pipe, a folder and an empty file fail their row at once", { ...posix, timeout: 60_000 }, () => {
  const folder = at("linked-check");
  const away = at("linked-away");
  fs.mkdirSync(folder);
  fs.mkdirSync(away);
  fs.copyFileSync(fixture("fourShots"), path.join(away, "private.mp4"));
  fs.symlinkSync(path.join(away, "private.mp4"), path.join(folder, "tiktok.mp4"));
  fs.symlinkSync("/etc/hostname", path.join(folder, "x.mp4"));
  fs.symlinkSync(path.join(away, "nothing"), path.join(folder, "feed.mp4"));
  assert.equal(spawnSync("mkfifo", [path.join(folder, "reels.mp4")]).status, 0);
  fs.mkdirSync(path.join(folder, "shorts.mp4"));
  fs.writeFileSync(path.join(folder, "youtube.mp4"), "");
  fs.copyFileSync(fixture("twoShots"), path.join(folder, "linkedin.mp4"));
  const names = ["tiktok", "x", "feed", "reels", "shorts", "youtube", "linkedin", "square"];
  // And a name no disk takes, and one with a NUL in it, which is no name.
  const files = [...names.map((name) => ({ file: `${name}.mp4`, place: name })), { file: `${"n".repeat(300)}.mp4`, place: "square" }, { file: "a\0b.mp4", place: "square" }];
  fs.writeFileSync(path.join(folder, "formats.json"), JSON.stringify({ reframekit: "0.2.0", files }));
  const r = cli(["check", folder], { timeout: 50_000 });
  assert.equal(r.status, 1, r.stderr);
  const { results } = json(path.join(folder, "check.json"));
  const link = "cannot be read: it is a link, which reframekit follows only for a file it is given";
  assert.deepEqual(results.slice(0, 6).map((x) => [x.file, x.checks.map((c) => c.found)]), [
    ["tiktok.mp4", [link]], ["x.mp4", [link]], ["feed.mp4", [link]],
    ["reels.mp4", ["cannot be read: it is a named pipe, and reframekit reads files: save what it gives to one"]],
    ["shorts.mp4", ["cannot be read: it is a folder"]],
    ["youtube.mp4", ["cannot be read: it is empty"]],
  ]);
  // The folder's own files are measured, and one that is not there is said
  // to be missing, as before.
  assert.equal(results[6].checks.find((c) => c.name === "size").found, "640x360");
  for (const one of results.slice(7)) assert.deepEqual(one.checks.map((c) => c.found), ["missing"], one.file);
  assert.equal(results.length, 10);
  for (const text of [r.stdout, fs.readFileSync(path.join(folder, "CHECK.md"), "utf8"), fs.readFileSync(path.join(folder, "check.json"), "utf8")]) assert.doesNotMatch(text, /320x180|12\.0\d s/);
  // Such a link given as the file to check is the person's own, and so is
  // one given as the formats.json.
  const lone = cli(["check", path.join(folder, "tiktok.mp4"), "--for", "youtube", "--out", at("linked-lone")]);
  assert.equal(json(path.join(at("linked-lone"), "check.json")).results[0].checks.find((c) => c.name === "size").found, "320x180", lone.stderr);
  const elsewhere = path.join(away, "formats.json");
  fs.renameSync(path.join(folder, "formats.json"), elsewhere);
  fs.symlinkSync(elsewhere, path.join(folder, "formats.json"));
  const found = cli(["check", folder, "--out", at("linked-found")]);
  assert.equal(found.status, 1);
  assert.match(found.stderr, new RegExp(`^reframekit: Cannot read ${path.join(folder, "formats.json")}: it is a link, which reframekit follows only for a file it is given$`, "m"));
  const given = cli(["check", path.join(folder, "formats.json"), "--for", "linkedin", "--out", at("linked-given")]);
  assert.equal(json(path.join(at("linked-given"), "check.json")).results[0].checks.find((c) => c.name === "size").found, "640x360", given.stderr);
});

test("a listed or kept file is held open from the first look at it to the last, so a link put in its place meanwhile has nothing of the file it leads to in the reports", linux, async () => {
  const away = at("held-away.mp4");
  fs.copyFileSync(fixture("fourShots"), away);
  // An ffprobe that, as it starts, puts a link in the file's place.
  const folder = at("held-check");
  fs.mkdirSync(folder);
  const name = path.join(folder, "youtube.mp4");
  fs.copyFileSync(fixture("twoShots"), name);
  fs.writeFileSync(path.join(folder, "formats.json"), JSON.stringify({ reframekit: "0.2.0", files: [{ file: "youtube.mp4", place: "youtube" }] }));
  const swap = `rm -f "${name}"; ln -s "${away}" "${name}"`;
  const r = cli(["check", folder], { env: logged(at("held-calls.txt"), { on: " -show_format ", first: swap }) });
  assert.ok([0, 1].includes(r.status), r.stderr);
  assert.ok(fs.lstatSync(name).isSymbolicLink());
  const rows = Object.fromEntries(json(path.join(folder, "check.json")).results[0].checks.map((c) => [c.name, c.found]));
  assert.deepEqual([rows.size, rows.length], ["640x360", "4.00 s"]);
  assert.doesNotMatch(fs.readFileSync(path.join(folder, "CHECK.md"), "utf8"), /320x180|12\.00 s/);

  // One a run keeps from an earlier run, measured again by an ffprobe that
  // puts the link there as it starts.
  const out = at("held-kept");
  const first = cli([fixture("twoShots"), "--for", "square,640x360", "--out", out]);
  assert.equal(first.status, 0, first.stderr);
  const kept = path.join(out, "640x360.mp4");
  const again = cli([fixture("twoShots"), "--for", "square", "--out", out], { env: logged(at("held-kept-calls.txt"), { on: "-of json", first: `case "$*" in *fd/3*|*/640x360.mp4*) rm -f "${kept}"; ln -s "${away}" "${kept}";; esac` }) });
  assert.equal(again.status, 0, again.stderr);
  assert.ok(fs.lstatSync(kept).isSymbolicLink());
  const entry = json(path.join(out, "formats.json")).files.find((f) => f.file === "640x360.mp4");
  assert.deepEqual([entry.width, entry.height, entry.seconds, entry.pass], [640, 360, 4, true]);

  // By the functions themselves: what each read gives is the file held.
  const one = at("held.mp4");
  fs.copyFileSync(fixture("twoShots"), one);
  const quiet = at("held-quiet.mp4");
  ffmpeg(["-i", away, "-c:v", "copy", "-af", "volume=0.05", "-c:a", "aac", quiet]);
  const held = hold(one);
  try {
    fs.rmSync(one);
    fs.symlinkSync(quiet, one);
    const info = probe(one, "held.mp4", held);
    assert.deepEqual([info.video.width, info.video.height], [640, 360]);
    assert.equal(info.bytes, fs.statSync(fixture("twoShots")).size);
    assert.deepEqual(layoutOf(held.fd), layoutOf(fixture("twoShots")));
    const { integrated } = await loudnessOf(one, dir, "held.mp4", info);
    const own = loudness(fixture("twoShots")).integrated;
    assert.ok(Math.abs(integrated - own) < 0.2 && Math.abs(own - loudness(quiet).integrated) > 5, `${integrated} LUFS, its own is ${own}`);
  } finally {
    held.close();
  }
  assert.throws(() => hold(one), { message: "it is a link, which reframekit follows only for a file it is given" });
});
