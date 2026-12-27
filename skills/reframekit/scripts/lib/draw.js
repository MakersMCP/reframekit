"use strict";

// Pictures without a dependency or ffmpeg's text filters, which not every
// build has: a small RGB canvas, a 5x7 pixel font and a PNG writer.

const zlib = require("node:zlib");

function rgb(hex) {
  const v = parseInt(String(hex).replace("#", ""), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

function canvas(width, height, background) {
  const px = Buffer.alloc(width * height * 3);
  const [r, g, b] = rgb(background);
  for (let i = 0; i < width * height; i++) {
    px[i * 3] = r;
    px[i * 3 + 1] = g;
    px[i * 3 + 2] = b;
  }
  const blend = (x, y, color, alpha = 1) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const i = (y * width + x) * 3;
    px[i] = Math.round(px[i] * (1 - alpha) + color[0] * alpha);
    px[i + 1] = Math.round(px[i + 1] * (1 - alpha) + color[1] * alpha);
    px[i + 2] = Math.round(px[i + 2] * (1 - alpha) + color[2] * alpha);
  };
  const c = {
    width,
    height,
    px,
    rect(x, y, w, h, color, alpha = 1) {
      const col = rgb(color);
      for (let yy = Math.max(0, Math.round(y)); yy < Math.min(height, Math.round(y + h)); yy++) {
        for (let xx = Math.max(0, Math.round(x)); xx < Math.min(width, Math.round(x + w)); xx++) blend(xx, yy, col, alpha);
      }
    },
    // An outline `thick` pixels wide inside the box, dashed when `dash` is
    // the length of a dash.
    frame(x, y, w, h, color, { thick = 2, dash = 0, alpha = 1 } = {}) {
      const x0 = Math.round(x);
      const y0 = Math.round(y);
      const x1 = Math.round(x + w);
      const y1 = Math.round(y + h);
      const col = rgb(color);
      const on = (i) => !dash || Math.floor(i / dash) % 2 === 0;
      for (let t = 0; t < thick; t++) {
        for (let xx = x0; xx < x1; xx++) {
          if (!on(xx - x0)) continue;
          blend(xx, y0 + t, col, alpha);
          blend(xx, y1 - 1 - t, col, alpha);
        }
        for (let yy = y0; yy < y1; yy++) {
          if (!on(yy - y0)) continue;
          blend(x0 + t, yy, col, alpha);
          blend(x1 - 1 - t, yy, col, alpha);
        }
      }
    },
    // RGB pixels (w x h, 3 bytes each) copied in at x, y.
    blit(pixels, w, h, x, y) {
      for (let yy = 0; yy < h; yy++) {
        const ty = Math.round(y) + yy;
        if (ty < 0 || ty >= height) continue;
        for (let xx = 0; xx < w; xx++) {
          const tx = Math.round(x) + xx;
          if (tx < 0 || tx >= width) continue;
          const s = (yy * w + xx) * 3;
          const d = (ty * width + tx) * 3;
          px[d] = pixels[s];
          px[d + 1] = pixels[s + 1];
          px[d + 2] = pixels[s + 2];
        }
      }
    },
    // Words in the font's letters, those with an accent as the bare ones, and
    // a question mark for one the font has no shape for.
    text(x, y, string, color, scale = 2) {
      const col = rgb(color);
      let cx = Math.round(x);
      for (const ch of bare(string)) {
        const glyph = FONT[ch] || FONT["?"];
        for (let row = 0; row < 7; row++) {
          for (let k = 0; k < 5; k++) {
            if (glyph[row][k] !== "#") continue;
            for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) blend(cx + k * scale + dx, Math.round(y) + row * scale + dy, col, 1);
          }
        }
        cx += 6 * scale;
      }
      return cx;
    },
    textWidth: (string, scale = 2) => Array.from(bare(string)).length * 6 * scale - scale,
  };
  return c;
}

const GLYPHS = `
A .###. #...# #...# ##### #...# #...# #...#
B ####. #...# #...# ####. #...# #...# ####.
C .###. #...# #.... #.... #.... #...# .###.
D ####. #...# #...# #...# #...# #...# ####.
E ##### #.... #.... ####. #.... #.... #####
F ##### #.... #.... ####. #.... #.... #....
G .###. #...# #.... #.### #...# #...# .####
H #...# #...# #...# ##### #...# #...# #...#
I .###. ..#.. ..#.. ..#.. ..#.. ..#.. .###.
J ..### ...#. ...#. ...#. ...#. #..#. .##..
K #...# #..#. #.#.. ##... #.#.. #..#. #...#
L #.... #.... #.... #.... #.... #.... #####
M #...# ##.## #.#.# #.#.# #...# #...# #...#
N #...# #...# ##..# #.#.# #..## #...# #...#
O .###. #...# #...# #...# #...# #...# .###.
P ####. #...# #...# ####. #.... #.... #....
Q .###. #...# #...# #...# #.#.# #..#. .##.#
R ####. #...# #...# ####. #.#.. #..#. #...#
S .#### #.... #.... .###. ....# ....# ####.
T ##### ..#.. ..#.. ..#.. ..#.. ..#.. ..#..
U #...# #...# #...# #...# #...# #...# .###.
V #...# #...# #...# #...# #...# .#.#. ..#..
W #...# #...# #...# #.#.# #.#.# #.#.# .#.#.
X #...# #...# .#.#. ..#.. .#.#. #...# #...#
Y #...# #...# .#.#. ..#.. ..#.. ..#.. ..#..
Z ##### ....# ...#. ..#.. .#... #.... #####
0 .###. #...# #..## #.#.# ##..# #...# .###.
1 ..#.. .##.. ..#.. ..#.. ..#.. ..#.. .###.
2 .###. #...# ....# ...#. ..#.. .#... #####
3 ##### ...#. ..#.. ...#. ....# #...# .###.
4 ...#. ..##. .#.#. #..#. ##### ...#. ...#.
5 ##### #.... ####. ....# ....# #...# .###.
6 ..##. .#... #.... ####. #...# #...# .###.
7 ##### ....# ...#. ..#.. .#... .#... .#...
8 .###. #...# #...# .###. #...# #...# .###.
9 .###. #...# #...# .#### ....# ...#. .##..
. ..... ..... ..... ..... ..... .##.. .##..
: ..... .##.. .##.. ..... .##.. .##.. .....
- ..... ..... ..... ##### ..... ..... .....
+ ..... ..#.. ..#.. ##### ..#.. ..#.. .....
/ ..... ....# ...#. ..#.. .#... #.... .....
( ...#. ..#.. .#... .#... .#... ..#.. ...#.
) .#... ..#.. ...#. ...#. ...#. ..#.. .#...
% ##... ##..# ...#. ..#.. .#... #..## ...##
, ..... ..... ..... ..... .##.. ..#.. .#...
= ..... ..... ##### ..... ##### ..... .....
> .#... ..#.. ...#. ....# ...#. ..#.. .#...
< ...#. ..#.. .#... #.... .#... ..#.. ...#.
' ..#.. ..#.. .#... ..... ..... ..... .....
? .###. #...# ....# ...#. ..#.. ..... ..#..
_ ..... ..... ..... ..... ..... ..... #####
& .##.. #..#. #.#.. .#... #.#.# #..#. .##.#
! ..#.. ..#.. ..#.. ..#.. ..#.. ..... ..#..
# .#.#. .#.#. ##### .#.#. ##### .#.#. .#.#.
@ .###. #...# #.### #.#.# #.##. #.... .###.
~ ..... ..... .#... #.#.# ...#. ..... .....
| ..#.. ..#.. ..#.. ..#.. ..#.. ..#.. ..#..
`;

const FONT = { " ": Array(7).fill(".....") };
for (const line of GLYPHS.trim().split("\n")) {
  const [ch, ...rows] = line.split(" ");
  FONT[ch] = rows;
}

// ─── words the font can draw ───────────────────────────────────────────────

// The letters no accent comes off of, as the plain ones they are read as, and
// the signs names often have in another shape: dashes, quotes, brackets. The
// signs stand by their code points, as many look alike in an editor.
const PLAIN = {
  "Ø": "O", "Æ": "AE", "Œ": "OE", "Ł": "L", "Đ": "D", "Ð": "D", "Þ": "TH", "Ħ": "H", "Ŧ": "T", "Ŋ": "N", "Ŀ": "L", "Ĳ": "IJ",
  "ẞ": "SS", "Ə": "E", "Ǝ": "E", "Ɛ": "E", "Ɔ": "O", "Ɓ": "B", "Ɗ": "D", "Ɖ": "D", "Ƒ": "F", "Ɣ": "G", "Ɨ": "I", "Ƙ": "K",
  "Ɲ": "N", "Ʉ": "U", "Ʋ": "V", "Ƴ": "Y", "Ƶ": "Z", "\u2026": "...",
};
const SIGNS = {
  "-": "\u2010\u2011\u2012\u2013\u2014\u2015\u2212",
  "'": '"\u2018\u2019\u201b\u201c\u201d\u201e\u201f\u2032\u2033\u02bb\u02bc',
  "<": "\u00ab\u2039",
  ">": "\u00bb\u203a",
  "(": "[{",
  ")": "]}",
  "/": "\u2044\u29f8",
  ",": "\u201a",
  ".": "\u00b7\u2022",
  X: "\u00d7",
};
for (const [plain, others] of Object.entries(SIGNS)) for (const other of others) PLAIN[other] = plain;

// The letters that are a fraction, as a half.
const FRACTION = /(\p{Nd}?)([\u00bc-\u00be\u2150-\u215f\u2189])/gu;

// A text in the font's letters: capitals without their accents (ş as S), the
// letters and signs above as their plain ones, and a wide letter, as Japanese
// keyboards write them, or a blank of another width as the usual one. A
// fraction comes apart, with a blank after a digit: "1½" is "1 1/2", not
// "11/2". What no screen shows is left out, and a letter the font has no
// shape for stays.
function bare(text) {
  const apart = String(text).normalize("NFD").replace(FRACTION, (all, digit, part) => (digit && `${digit} `) + part.normalize("NFKD"));
  const plain = Array.from(apart, (ch) => {
    const usual = ch.normalize("NFKD");
    const one = Array.from(usual).length === 1 ? usual : ch;
    return PLAIN[one.toUpperCase()] ?? one;
  });
  return plain.join("").replace(/[\p{M}\p{Default_Ignorable_Code_Point}]/gu, "").toUpperCase();
}

// Stands for a letter that cannot be drawn: no file name holds it.
const GAP = "\0";
// Double quotes in all their shapes. They stand as " here and as “ and ” once
// they are a pair, and are drawn as ' like the single ones.
const DOUBLE_QUOTE = /["\u201c\u201d\u201e\u201f\uff02]/;
// A quote opens after a blank or a sign, or right before what is left out,
// and closes the other way round. One between two letters is an apostrophe,
// and a double one after a word and before a blank stands for inches (55").
const DOUBLE_PAIR = /(?:(?<![A-Z0-9])"|"(?! ))([^"]*)"/g;
const SINGLE_PAIR = /(?:(?<![A-Z0-9])'|'(?=\0))([^']*(?:(?<=[A-Z0-9])'(?=[A-Z0-9])[^']*)*)(?:(?<=\0)'|'(?![A-Z0-9]))/g;
// What an apostrophe ties to a word that is left out: 's after it, l' before
// it, a Turkish ending of up to five letters. The 's is looked for before the
// pairs of quotes, as "Kids'" behind it would make one with it.
const POSSESSIVE = /(?<=\0)'S(?![A-Z0-9'\0])/g;
const TIED = /(?<=\0)'[A-Z]{0,5}(?![A-Z0-9])|(?<![A-Z0-9])[A-Z]{0,2}'(?=\0)/g;
// The # or @ of a tag or an account whose name is left out.
const TAG = /[#@](?=\0)/g;
// The blanks and signs that part words, without the brackets and quotes, which
// belong to the words inside of them.
const BETWEEN = "[ _.,:+=/&!~|-]*";
const INSIDE = `[ _.,:+=/&!~|${GAP}-]*`;
const EMPTY_PAIR = new RegExp(["()", "<>", "“”"].map(([open, close]) => `\\${open}${INSIDE}${GAP}${INSIDE}\\${close}`).join("|"), "g");
const GAPS = new RegExp(`(${BETWEEN})${GAP}(?:${INSIDE}${GAP})?(${BETWEEN})`, "g");
const OPENS = ["(", "<", "“", undefined];
const CLOSES = [")", ">", "”", undefined];

// A name in the font's letters, with a GAP for each it has no shape for and
// the double quotes apart from the single ones, which may be apostrophes.
function withGaps(name) {
  const drawable = (part) => Array.from(bare(part), (ch) => (FONT[ch] ? ch : GAP)).join("");
  return String(name).split(DOUBLE_QUOTE).map(drawable).join('"');
}

// Takes out the brackets and quotes with nothing but gaps in them, and those
// round them.
function withoutEmptyPairs(text) {
  const less = text.replace(EMPTY_PAIR, GAP);
  return less === text ? text : withoutEmptyPairs(less);
}

// A file's name for a title, in the font's letters. Those it has no shape for
// are left out, and the blanks and signs round them made one: "tour - 金色 -
// teaser.mp4" is "TOUR - TEASER.MP4", and a "!" keeps a blank behind it, which
// Chinese and Japanese are written without. A name of which no letter and no
// digit is left before its extension is "".
function drawnName(name) {
  const letters = withGaps(name);
  if (!letters.includes(GAP)) return bare(name);
  const [extension] = /\.[A-Z0-9]+$/.exec(letters) || [""];
  const paired = letters
    .slice(0, letters.length - extension.length)
    .replace(POSSESSIVE, "")
    .replace(DOUBLE_PAIR, "“$1”")
    .replace(SINGLE_PAIR, "“$1”")
    .replace(TIED, "")
    .replace(TAG, "");
  const stem = withoutEmptyPairs(paired)
    .replace(GAPS, (all, before, after, at, whole) => {
      const outermost = OPENS.includes(whole[at - 1]) || CLOSES.includes(whole[at + all.length]);
      return outermost ? "" : (before || after || " ").replace(/!$/, "! ");
    })
    .replace(/[“”"]/g, "'");
  return /[A-Z0-9]/.test(stem) ? stem + extension : "";
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "latin1");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

// 8-bit RGB, each row filtered against the pixel to its left.
function png(c, text = {}) {
  const { width, height, px } = c;
  const stride = width * 3;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 1;
    for (let x = 0; x < stride; x++) {
      const v = px[y * stride + x];
      const left = x >= 3 ? px[y * stride + x - 3] : 0;
      raw[y * (stride + 1) + 1 + x] = (v - left) & 0xff;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const notes = Object.entries(text).map(([k, v]) => chunk("tEXt", Buffer.from(`${k}\0${v}`, "latin1")));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), ...notes, chunk("IDAT", zlib.deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

module.exports = { canvas, png, rgb, bare, drawnName };
