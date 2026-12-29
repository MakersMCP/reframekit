"use strict";

// What the head of a Matroska file or a WebM says of its tracks and of the
// program that wrote it, read element by element from the file: ffprobe does not
// tell whether a track states its rate, and gives a guess in its place, as if the
// file had said it. Nor does it tell who wrote the file, where a tag of the file
// it was made of names another program.

const fs = require("node:fs");
const { ofFile } = require("./given");

// The elements looked at, by their ids.
const SEGMENT = 0x18538067;
const ABOUT = 0x1549a966;
const WRITER = 0x4d80;
const TRACKS = 0x1654ae6b;
const TRACK = 0xae;
const FRAME_LASTS = 0x23e383;

// The tracks stand in the first elements of a file, and what it says of itself
// does. A list of them longer than this is none a video has.
const PART_MOST = 4 * 1024 * 1024;
const ELEMENTS_MOST = 1000;

// The element that starts at `at` in the bytes: { id, start, end } of what it
// holds, `end` Infinity where it is as long as the file, as a recording that is
// written while it goes on leaves it; or null for none. The first bit set of an
// id and of a size says how many bytes it takes.
function elementAt(bytes, at) {
  const wide = Math.clz32(bytes[at]) - 23;
  const from = at + wide;
  const long = Math.clz32(bytes[from]) - 23;
  if (from >= bytes.length || wide > 4 || long > 8 || from + long > bytes.length) return null;
  let size = bytes[from] & (0xff >> long);
  let open = size === 0xff >> long;
  for (const byte of bytes.subarray(from + 1, from + long)) {
    size = size * 256 + byte;
    open = open && byte === 0xff;
  }
  return { id: bytes.readUIntBE(at, wide), start: from + long, end: open ? Infinity : from + long + size };
}

// The elements in bytes[from, to), one after another.
function elementsIn(bytes, from, to) {
  const list = [];
  for (let at = from; at < to; at = list[list.length - 1].end) {
    const element = elementAt(bytes, at);
    if (!element || element.end > to) break;
    list.push(element);
  }
  return list;
}

// What the element `id` of the segment holds, or null where the file has none
// before its media. `skip` bytes stand before the file's own first one.
function partOf(fd, id, skip) {
  const head = Buffer.alloc(12);
  let at = skip;
  for (let n = 0; n < ELEMENTS_MOST; n++) {
    const got = fs.readSync(fd, head, 0, head.length, at);
    const element = got ? elementAt(head.subarray(0, got), 0) : null;
    if (!element) return null;
    const length = element.end - element.start;
    if (element.id === id) {
      if (length > PART_MOST) return null;
      const part = Buffer.alloc(length);
      return part.subarray(0, fs.readSync(fd, part, 0, length, at + element.start));
    }
    // The segment holds all the others, and each of them is passed whole.
    at += element.id === SEGMENT ? element.start : element.end;
  }
  return null;
}

// What `read` finds in a file, by its path or its descriptor, or `none` where it
// cannot be read.
function readIn(file, read, none) {
  try {
    return (typeof file === "number" ? read(file) : ofFile(file, read)) || none;
  } catch {
    return none;
  }
}

// Whether a Matroska file or a WebM leaves the rate of its track `index` unsaid:
// how long a frame is shown (DefaultDuration). So does a browser that records a
// screen. False where it cannot be told.
const rateUnsaid = (file, index, skip = 0) => readIn(file, (fd) => {
  const tracks = partOf(fd, TRACKS, skip);
  const track = tracks && elementsIn(tracks, 0, tracks.length).filter(({ id }) => id === TRACK)[index];
  return Boolean(track) && !elementsIn(tracks, track.start, track.end).some(({ id, start, end }) => id === FRAME_LASTS && tracks.subarray(start, end).some(Boolean));
}, false);

// The library that wrote such a file, by its own name for itself (MuxingApp), as
// "Lavf62.3.100" of ffmpeg's; "" where it cannot be told.
const writerOf = (file, skip = 0) => readIn(file, (fd) => {
  const about = partOf(fd, ABOUT, skip);
  const writer = about && elementsIn(about, 0, about.length).find(({ id }) => id === WRITER);
  return writer ? about.toString("utf8", writer.start, writer.end) : "";
}, "");

module.exports = { rateUnsaid, writerOf };
