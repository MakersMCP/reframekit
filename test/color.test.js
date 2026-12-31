"use strict";

// Colors: what a video's own colors come out as in the files and on the
// pages of a plan, by how it stores them and what it says of that, and the
// ground a padded picture is on. The videos are patches of known colors,
// stored without loss, so what is off is the kit's.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { spawnSync } = require("node:child_process");
const { probe: kitProbe } = require("../skills/reframekit/scripts/lib/ffmpeg");
const { toPlain, tableOf, tableName } = require("../skills/reframekit/scripts/lib/hdr");
const { drawLooks } = require("../skills/reframekit/scripts/lib/sheet");
const { describePicture, dir, ffmpeg, frameAt, paintedVideo, windowFrames, cli, runParams, outDir } = require("./helpers");

const PATCHES = [[238, 238, 233], [255, 255, 255], [128, 128, 128], [0, 0, 0], [26, 107, 69], [200, 30, 30], [30, 60, 200], [240, 200, 20], [246, 245, 241], [255, 0, 255], [90, 140, 200], [60, 60, 70]];
// What a Mac shows of an HDR video on an ordinary screen, measured with macOS
// 26.7 (AVFoundation) on patches stored as inHdr() stores them: a color, then
// what it came out as from HLG and from PQ. 255 is a white of 203 cd/m2, and
// what is above it is brighter: 345 is twice that light, 508 4.9 times.
const MAC = [
  [[115, 82, 68], [93, 65, 54], [116, 82, 68]],
  [[194, 150, 130], [134, 102, 88], [196, 152, 132]],
  [[112, 224, 128], [70, 145, 80], [111, 222, 128]],
  [[0, 255, 255], [0, 159, 159], [0, 243, 242]],
  [[224, 163, 46], [151, 108, 27], [225, 165, 46]],
  [[56, 61, 150], [44, 48, 122], [56, 62, 152]],
  [[175, 54, 60], [135, 39, 44], [176, 55, 61]],
  [[52, 52, 52], [49, 49, 49], [52, 52, 52]],
  [[243, 243, 242], [150, 150, 149], [225, 225, 225]],
  [[154, 304, 176], [88, 181, 102], [134, 255, 151]],
  [[345, 345, 345], [194, 194, 194], [250, 250, 250]],
  [[508, 508, 508], [255, 255, 255], [255, 255, 255]],
];
const MATRIX = { bt601: [0.299, 0.114], bt709: [0.2126, 0.0722], bt2020: [0.2627, 0.0593] };

// Red, green and blue, 0 to 255, as brightness and two color differences, 0
// to 255 too, and back.
function stored([r, g, b], matrix, full = false) {
  const [kr, kb] = MATRIX[matrix];
  const y = (kr * r + (1 - kr - kb) * g + kb * b) / 255;
  const [u, v] = [(b / 255 - y) / (2 - 2 * kb), (r / 255 - y) / (2 - 2 * kr)];
  return full ? [255 * y, 128 + 255 * u, 128 + 255 * v] : [16 + 219 * y, 128 + 224 * u, 128 + 224 * v];
}
function shown([Y, U, V]) {
  const [kr, kb] = MATRIX.bt709;
  const [y, u, v] = [(Y - 16) / 219, (U - 128) / 224, (V - 128) / 224];
  const [r, b] = [y + (2 - 2 * kr) * v, y + (2 - 2 * kb) * u];
  return [r, (y - kr * r - kb * b) / (1 - kr - kb), b].map((n) => Math.min(255, Math.max(0, 255 * n)));
}

// The light of a plain color in the red, green and blue of BT.2020 or of Display
// P3, and what that light is stored as where the film is no HDR one.
const FROM_709 = {
  bt2020: [[0.6274, 0.3293, 0.0433], [0.0691, 0.9195, 0.0114], [0.0164, 0.088, 0.8956]],
  p3: [[0.8225, 0.1775, 0], [0.0332, 0.9668, 0], [0.0171, 0.0724, 0.9105]],
};
const LUMA = { bt2020: [0.2627, 0.678, 0.0593], p3: [0.229, 0.6917, 0.0793] };
function lightIn(rgb, primaries) {
  const light = rgb.map((n) => (n / 255 <= 0.04045 ? n / 255 / 12.92 : ((n / 255 + 0.055) / 1.055) ** 2.4));
  return FROM_709[primaries].map((row) => row.reduce((sum, k, i) => sum + k * light[i], 0));
}
const inPlain = (rgb, primaries) => lightIn(rgb, primaries).map((n) => 255 * (n <= 0.0031308 ? 12.92 * n : 1.055 * n ** (1 / 2.4) - 0.055));

// A plain color as BT.2100 stores it, white at 203 cd/m2: PQ, or HLG for a
// screen of 1000 cd/m2.
function inHdr(rgb, kind, primaries) {
  const wide = lightIn(rgb, primaries).map((n) => 203 * n);
  if (kind === "pq") return wide.map((n) => 255 * ((0.8359375 + 18.8515625 * (n / 10000) ** 0.1593017578125) / (1 + 18.6875 * (n / 10000) ** 0.1593017578125)) ** 78.84375);
  const all = LUMA[primaries].reduce((sum, k, i) => sum + k * wide[i], 0) / 1000;
  return wide.map((n) => {
    const e = all > 0 ? (n / 1000) * all ** (1 / 1.2 - 1) : 0;
    return 255 * (e <= 1 / 12 ? Math.sqrt(3 * e) : 0.17883277 * Math.log(12 * e - 0.28466892) + 0.55991073);
  });
}

// Three tenths of a second of the twelve patches, four across. `tags` are what it
// says of its colors, in ffprobe's order: range, matrix, transfer, primaries.
// `primaries` are those it stores them in, where they are not BT.709's.
function patches(name, { width, height, matrix, full = false, hdr = null, primaries = hdr ? "bt2020" : null, deep = Boolean(hdr), tags = [], colors: own = PATCHES }) {
  const file = path.join(dir, `${name}.mkv`);
  const colors = own.map((rgb) => stored(hdr ? inHdr(rgb, hdr, primaries) : primaries ? inPlain(rgb, primaries) : rgb, matrix, full).map((n) => Math.round(deep ? 4 * n : n)));
  const plane = (w, h, i) => {
    const out = deep ? new Uint16Array(w * h) : new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = colors[Math.floor((4 * x) / w) + 4 * Math.floor((3 * y) / h)][i];
    return Buffer.from(out.buffer);
  };
  const one = Buffer.concat([plane(width, height, 0), plane(width / 2, height / 2, 1), plane(width / 2, height / 2, 2)]);
  const [range, space, transfer, named] = tags;
  const said = tags.length ? ["-vf", `setparams=range=${range}${space ? `:colorspace=${space}:color_trc=${transfer}:color_primaries=${named}` : ""}`, "-color_range", range, ...(space ? ["-colorspace", space, "-color_trc", transfer, "-color_primaries", named] : [])] : [];
  const pixels = deep ? "yuv420p10le" : "yuv420p";
  const r = spawnSync("ffmpeg", ["-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", pixels, "-s", `${width}x${height}`, ...(range ? ["-color_range", range] : []), "-framerate", "30", "-i", "pipe:0", ...said, "-c:v", "ffv1", "-pix_fmt", pixels, file], { input: Buffer.concat(Array(9).fill(one)), maxBuffer: 1 << 26 });
  assert.equal(r.status, 0, String(r.stderr));
  const { video } = kitProbe(file);
  const known = (word) => (word === undefined || word === "unknown" ? "" : word);
  assert.deepEqual([video.colorSpace, video.colorTransfer, video.colorPrimaries].map(known), [space, transfer, named].map(known), `${name} says what it should of its colors`);
  if (full) assert.equal(video.colorRange, "pc", name);
  return file;
}

const T709 = ["tv", "bt709", "bt709", "bt709"];
const VIDEOS = [
  ["HD that says nothing", { width: 1280, height: 720, matrix: "bt709" }],
  ["HD that says BT.709", { width: 1280, height: 720, matrix: "bt709", tags: T709 }],
  ["HD in full range", { width: 1280, height: 720, matrix: "bt709", full: true, tags: ["pc", "bt709", "bt709", "bt709"] }],
  ["SD that says nothing", { width: 640, height: 360, matrix: "bt601" }],
  ["SD that says BT.601", { width: 640, height: 360, matrix: "bt601", tags: ["tv", "smpte170m", "smpte170m", "smpte170m"] }],
  ["SD that says BT.709", { width: 640, height: 360, matrix: "bt709", tags: T709 }],
  ["SD in full range that says no more", { width: 640, height: 360, matrix: "bt601", full: true, tags: ["pc"] }],
  ["BT.2020 without HDR", { width: 1280, height: 720, matrix: "bt2020", primaries: "bt2020", deep: true, tags: ["tv", "bt2020nc", "bt2020-10", "bt2020"] }],
  // Its values are taken as they stand: nothing says what light they are.
  ["BT.2020 that names no curve, as a camera's log picture", { width: 1280, height: 720, matrix: "bt2020", deep: true, tags: ["tv", "bt2020nc", "unknown", "bt2020"] }],
  ["Display P3 as the iOS Simulator records it", { width: 1280, height: 720, matrix: "bt709", primaries: "p3", tags: ["tv", "bt709", "iec61966-2-1", "smpte432"] }],
  ["Display P3 as an iPhone's Live Photo has it", { width: 640, height: 360, matrix: "bt601", full: true, primaries: "p3", tags: ["pc", "smpte170m", "bt709", "smpte432"] }],
];
const HDR = [
  ["HLG", { width: 1280, height: 720, matrix: "bt2020", hdr: "hlg", tags: ["tv", "bt2020nc", "arib-std-b67", "bt2020"], colors: MAC.map(([rgb]) => rgb), wanted: MAC.map(([, hlg]) => hlg) }],
  ["PQ", { width: 1280, height: 720, matrix: "bt2020", hdr: "pq", tags: ["tv", "bt2020nc", "smpte2084", "bt2020"], colors: MAC.map(([rgb]) => rgb), wanted: MAC.map(([, , pq]) => pq) }],
  // The light is the same whichever red, green and blue it is stored in. The red of
  // its strong cyan is just black, where a color between two points of the table is
  // off by the most steps, and by none that anybody sees.
  ["PQ in Display P3 as a Mac records its HDR screen", { width: 1280, height: 720, matrix: "bt2020", hdr: "pq", primaries: "p3", most: 11, tags: ["tv", "bt2020nc", "smpte2084", "smpte432"], colors: MAC.map(([rgb]) => rgb), wanted: MAC.map(([, , pq]) => pq) }],
  ["HLG in Display P3", { width: 1280, height: 720, matrix: "bt2020", hdr: "hlg", primaries: "p3", tags: ["tv", "bt2020nc", "arib-std-b67", "smpte432"], colors: MAC.map(([rgb]) => rgb), wanted: MAC.map(([, hlg]) => hlg) }],
];
const fileOf = (name, how) => patches(name.toLowerCase().replace(/[^a-z0-9]+/g, "-"), how);
// What stands in the middle of each patch, and the patch that is farthest from
// what it should be, `wanted`.
const middles = (at) => PATCHES.map((_, i) => at(((i % 4) + 0.5) / 4, (Math.floor(i / 4) + 0.5) / 3));
const farthest = (at, wanted = PATCHES) => middles(at).map((got, i) => ({ rgb: wanted[i], got: got.map(Math.round) })).map((p) => ({ ...p, off: Math.max(...p.got.map((n, k) => Math.abs(n - p.rgb[k]))) })).reduce((a, b) => (b.off > a.off ? b : a));

test("a video's colors are its own in the files, in BT.709 and TV range, whatever way it stores them and whether it says so, HDR ones as a Mac shows them on an ordinary screen, whole, beside a ground, in a window that moves and zooms, and on a blurred copy and in it", async () => {
  for (const [name, how] of [...VIDEOS, ...HDR]) {
    const file = fileOf(name, how);
    const shots = (...modes) => modes.map((mode, i) => ({ n: i + 1, start: i / 10, end: i + 1 < modes.length ? (i + 1) / 10 : 0.2, fade: 0, windows: { "16:9": mode === "follow" ? { mode, w: how.width, h: how.height, path: [[0, 0, 0]] } : { mode } } }));
    // From the whole picture to nine tenths of it, so each patch's middle stays in it.
    const zoom = [{ n: 1, start: 0, end: 0.2, fade: 0, windows: { "16:9": { mode: "follow", w: how.width, h: how.height, path: [[0, 0, 0, how.width], [0.2, 0.05 * how.width, 0.05 * how.height, 0.9 * how.width]] } } }];
    for (const [what, options] of [
      ["whole", { shots: shots("full") }],
      ["padded on a color", { shots: shots("pad") }],
      ["padded on a blurred copy", { shots: shots("pad"), pad: { kind: "blur" } }],
      ["in a window beside a padded shot", { shots: shots("follow", "pad") }],
      ["in a window that moves and zooms", { shots: zoom }],
      ["whole in every file", { shots: shots("full"), mode: "fit" }],
    ]) {
      const seen = await windowFrames(file, { key: "16:9", place: "640x360", ...options });
      if (options.shots === zoom) assert.match(seen.graph, /crop@out/, "the window zooms");
      const at = (x, y) => shown(seen.at(1, Math.round(640 * x), Math.round(360 * y)));
      const { rgb, got, off } = farthest(at, how.wanted);
      assert.ok(off <= (how.most || 5), `${name}, ${what}: ${rgb} came out as ${got}`);
      // All of them a little brighter or darker is a fault no single one shows.
      // On a Mac with Apple's chip ffmpeg's scaler takes a film that is not HDR
      // and stored by another matrix than BT.709 up to 2 down.
      const all = middles(at).flatMap((one, i) => one.map((n, k) => n - (how.wanted || PATCHES)[i][k]));
      const mean = all.reduce((sum, n) => sum + n, 0) / all.length;
      assert.ok(Math.abs(mean) <= (how.hdr ? 1.5 : 2.5), `${name}, ${what}: the patches are off by ${mean.toFixed(2)} on average`);
    }
  }
  // The blurred copy itself, darker as it is meant to be, is the same whether
  // the film is stored as BT.601 or as BT.709. An HDR one's is about that of a
  // film which has its colors in the files: its color is blurred less widely, as
  // it comes to the blur at its full size, not at half of it.
  const blurred = async (file) => {
    const seen = await windowFrames(file, { shots: [{ n: 1, start: 0, end: 0.2, fade: 0, windows: { "9:16": { mode: "pad" } } }], place: "360x640", pad: { kind: "blur" } });
    return [[20, 60], [340, 60], [100, 330 + 230], [180, 40]].flatMap(([x, y]) => shown(seen.at(1, x, y)));
  };
  const named = (name) => fileOf(name, VIDEOS.find(([one]) => one === name)[1]);
  for (const [what, most, one, other] of [
    ["BT.601 and BT.709", 6, named("SD that says nothing"), named("SD that says BT.709")],
    ...HDR.map(([name, how]) => [`${name} and ordinary color`, 14, fileOf(name, how), patches(`as-${name.toLowerCase()}-shows`, { width: 1280, height: 720, matrix: "bt709", tags: T709, colors: how.wanted })]),
  ]) {
    const behind = [await blurred(one), await blurred(other)];
    behind[0].forEach((n, i) => assert.ok(Math.abs(n - behind[1][i]) <= most, `${what}: ${behind.map((list) => list.map(Math.round)).join(" and ")}`));
  }
});

// A phone's screen is higher than 9:16, so on its ground it comes to 305 of the file's
// 360 columns, and its blurred copy to 46 by 97: ffmpeg's colorspace takes no odd size.
test("a phone's recording in Display P3 has its colors on a ground of any kind, whatever size it comes to there", async () => {
  const how = { width: 244, height: 512, matrix: "bt709", primaries: "p3", tags: ["tv", "bt709", "iec61966-2-1", "smpte432"] };
  const file = fileOf("a phone's screen", how);
  for (const [place, pad] of [["360x640", { kind: "blur" }], ["360x640", { kind: "color", hex: "#1a6b45" }], ["360x360", { kind: "blur" }], ["640x360", { kind: "blur" }]]) {
    const seen = await windowFrames(file, { shots: [{ n: 1, start: 0, end: 0.2, fade: 0, windows: { "9:16": { mode: "pad" }, "1:1": { mode: "pad" }, "16:9": { mode: "pad" } } }], key: place === "360x640" ? "9:16" : place === "360x360" ? "1:1" : "16:9", place, pad });
    const [W, H] = place.split("x").map(Number);
    const w = (H * how.width) / how.height;
    const { rgb, got, off } = farthest((x, y) => shown(seen.at(1, Math.round((W - w) / 2 + w * x), Math.round(H * y))));
    assert.ok(off <= 5, `${place} on ${pad.kind}: ${rgb} came out as ${got}`);
  }
});

// A film cut free of its black bars hides them in the file: a player goes by the 720 lines
// it is stored with, and so does ffmpeg from 7.1 on show its middle 536 alone.
test("a video that does not name its matrix is read by the lines it is stored with, also where it hides some of them", async () => {
  const file = path.join(dir, "hides-lines.mp4");
  ffmpeg(["-i", fileOf(...VIDEOS[0]), "-c:v", "libx264", "-crf", "4", "-pix_fmt", "yuv420p", file]);
  const box = Buffer.alloc(40);
  box.writeUInt32BE(40, 0);
  box.write("clap", 4, "latin1");
  [1280, 1, 536, 1, 0, 1, 0, 1].forEach((n, i) => box.writeInt32BE(n, 8 + 4 * i));
  describePicture(file, box);
  const { video } = kitProbe(file);
  assert.ok(video.colorSpace === "" || video.colorSpace === "unknown", video.colorSpace);
  assert.ok([536, 720].includes(video.height), String(video.height));
  const [W, H, key] = video.height === 536 ? [640, 268, "2.388:1"] : [640, 360, "16:9"];
  const seen = await windowFrames(file, { shots: [{ n: 1, start: 0, end: 0.2, fade: 0, windows: { [key]: { mode: "full" } } }], key, place: `${W}x${H}` });
  const { rgb, got, off } = farthest((x, y) => shown(seen.at(1, Math.round(W * x), Math.round(H * y))));
  assert.ok(off <= 6, `${rgb} came out as ${got}`);
});

// Three colors as an HDR video stores them (of 1023), each with a channel that
// the table gets wrong first: with stored values in place of light in it by 32
// to 54 of 255, at 33 points by 4 to 16, with ffmpeg's white taken for lut3d's
// by 3 to 30. What they come to was worked out apart from the kit's code.
test("a strong color between the points of an HDR video's table comes out as the formula has it", () => {
  const [side, white] = [16, 255 * 256];
  for (const [kind, stored, wanted] of [
    ["hlg", [838, 1021, 857], [35.9, 255, 163.2]],
    ["pq", [657, 614, 967], [57.1, 147.6, 255]],
    ["pq", [674, 389, 1017], [0, 0, 255]],
  ]) {
    const work = fs.mkdtempSync(path.join(dir, "table-"));
    fs.writeFileSync(path.join(work, tableName(kind)), tableOf(kind));
    const [r, g, b] = stored.map((n) => Math.round((white * n) / 1023));
    const plain = Buffer.concat([g, b, r].map((n) => Buffer.from(new Uint16Array(side * side).fill(n).buffer)));
    const run = spawnSync("ffmpeg", ["-v", "error", "-f", "rawvideo", "-pix_fmt", "gbrp16le", "-s", `${side}x${side}`, "-i", "pipe:0", "-vf", toPlain(kind), "-f", "rawvideo", "-pix_fmt", "gbrp16le", "pipe:1"], { cwd: work, input: plain });
    assert.equal(run.status, 0, String(run.stderr));
    const got = [2, 0, 1].map((plane) => (255 * run.stdout.readUInt16LE(2 * side * side * plane)) / white);
    got.forEach((n, k) => assert.ok(Math.abs(n - wanted[k]) <= 2, `${kind} ${stored} came out as ${got.map((one) => one.toFixed(1))}, not as ${wanted}`));
  }
});

test("the pages of a plan show a video's colors as its files have them, HDR too", async () => {
  for (const [name, how] of [...VIDEOS, ...HDR]) {
    const info = kitProbe(fileOf(name, how));
    const [page] = await drawLooks({ info, pages: [{ file: "look.png", shot: { n: 1, start: 0, end: 0.2 }, at: 0.1, things: [], more: 0 }], work: dir });
    const png = path.join(dir, "page.png");
    fs.writeFileSync(png, page.png);
    const drawn = frameAt(png, 0);
    const k = Math.min(2, 1400 / how.width);
    const [w, h] = [Math.round(how.width * k), Math.round(how.height * k)];
    const [left, top] = [drawn.width - w - 12, drawn.height - h - 12];
    // Beside the middle of a patch, where a line of the ruler can stand.
    const { rgb, got, off } = farthest((x, y) => drawn.at(Math.round(left + (x - 0.03) * w), Math.round(top + (y - 0.04) * h)), how.wanted);
    // A page reads the picture in 8 bits, whose steps are wide ones in HDR.
    assert.ok(off <= (how.most || (how.hdr ? 9 : 6)), `${name}: ${rgb} is drawn as ${got}`);
  }
});

test("a GIF for a README has the video's own colors, HDR ones as a Mac shows them on an ordinary screen", () => {
  for (const [name, how] of [...VIDEOS, ...HDR]) {
    const out = outDir(`gif-of-${name}`.toLowerCase().replace(/[^a-z0-9]+/g, "-"));
    const run = runParams({ video: fileOf(name, how), for: "readme", json: true, out });
    assert.equal(run.status, 0, run.stderr);
    const { files: [gif], notes } = JSON.parse(run.stdout);
    assert.deepEqual([gif.width, gif.height], [how.width, how.height]);
    const drawn = frameAt(path.join(out, "readme.gif"), 0);
    // Of blue the eye sees a third of what it sees of the others.
    const thirds = ([r, g, b]) => [r, g, b / 3];
    const at = (x, y) => drawn.at(Math.round(x * how.width), Math.round(y * how.height));
    const { rgb, got, off } = farthest((x, y) => thirds(at(x, y)), (how.wanted || PATCHES).map(thirds));
    assert.ok(off <= (how.most || 5), `${name}: ${rgb} came out as ${got}, blue as a third of it`);
    assert.equal(notes.some((note) => /HDR/.test(note)), Boolean(how.hdr), `${name}: ${notes.join(" ")}`);
  }
});

// An MP4 as an iPhone's HDR one is in this: it says how bright the room was that
// its colors are made for (the box amve: 314 lux, white D65).
function saysItsRoom(file) {
  const box = Buffer.alloc(16);
  box.writeUInt32BE(16, 0);
  box.write("amve", 4, "latin1");
  box.writeUInt32BE(3140000, 8);
  box.writeUInt16BE(15635, 12);
  box.writeUInt16BE(16450, 14);
  describePicture(file, box);
}

test("the files of an HDR video say nothing of HDR, neither of its colors nor of the screen and the room it was made for, and the run says what became of its colors", () => {
  // PQ as HDR10 is, with the screen it was made on and its brightest light, which
  // the x264 beside ffmpeg 4.4 does not write, and the room, which ffmpeg reads
  // from 6.1 on.
  const file = path.join(dir, "hdr10.mp4");
  const screen = "mastering-display=G(13250,34500)B(7500,3000)R(34000,16000)WP(15635,16450)L(10000000,50):cll=1000,200";
  const made = spawnSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=640x360:r=30:d=0.4", "-vf", "setparams=range=tv:colorspace=bt2020nc:color_trc=smpte2084:color_primaries=bt2020", "-c:v", "libx264", "-pix_fmt", "yuv420p10le", "-x264-params", screen, "-color_range", "tv", "-colorspace", "bt2020nc", "-color_trc", "smpte2084", "-color_primaries", "bt2020", file]);
  assert.equal(made.status, 0, String(made.stderr));
  saysItsRoom(file);
  const said = (video) => {
    const r = spawnSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_frames", "-show_streams", "-read_intervals", "%+#1", video], { maxBuffer: 1 << 26 });
    assert.equal(r.status, 0, String(r.stderr));
    return String(r.stdout);
  };
  const HDR_SAID = /mastering display|content light|max_luminance|max_content|ambient|smpte2084|bt2020/i;
  assert.match(said(file), /smpte2084/);
  const out = outDir("hdr10");
  const run = cli([file, "--for", "640x360,360x640", "--mode", "pad", "--pad", "blur", "--fps", "30", "--out", out]);
  assert.equal(run.status, 0, run.stderr);
  for (const name of ["640x360.mp4", "360x640.mp4"]) {
    assert.doesNotMatch(said(path.join(out, name)), HDR_SAID, name);
    assert.equal(fs.readFileSync(path.join(out, name)).indexOf("amve"), -1, `${name} says nothing of the room`);
  }
  assert.match(fs.readFileSync(path.join(out, "FORMATS.md"), "utf8"), /The video is in HDR\. The files and the pictures of the plan have it in ordinary color \(SDR\), about as a Mac shows it on an ordinary screen/);
});

test("the ground given as a color is stored as a film's own flat ground of that color is, so no edge shows where the two meet, in the finished file too", async () => {
  const grounds = ["#eeeee9", "#f6f5f1", "#1a6b45", "#0a141e", "#ff00ff", "#583f8b"];
  const rgbOf = (hex) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
  const film = (hex) => {
    const own = stored(rgbOf(hex), "bt709").map(Math.round);
    return { own, file: paintedVideo(path.join(dir, `ground-${hex.slice(1)}.mp4`), { width: 640, height: 360, n: 9, paint: (i, y, u, v) => [y, u, v].forEach((plane, k) => plane.fill(own[k])), output: ["-vf", "setparams=range=tv:colorspace=bt709:color_trc=bt709:color_primaries=bt709", "-color_range", "tv", "-colorspace", "bt709", "-color_trc", "bt709", "-color_primaries", "bt709"] }) };
  };
  for (const hex of grounds) {
    const { own, file } = film(hex);
    const seen = await windowFrames(file, { shots: [{ n: 1, start: 0, end: 0.2, fade: 0, windows: { "9:16": { mode: "pad" } } }], place: "1080x1920", pad: { kind: "color", hex } });
    assert.deepEqual([seen.at(0, 540, 960), seen.at(0, 540, 200)], [own, own], `${hex}: the film's own ground and the one beside it`);
  }
  const { file } = film("#eeeee9");
  const out = outDir("ground");
  const run = cli([file, "--for", "1080x1920", "--mode", "pad", "--pad", "#eeeee9", "--out", out]);
  assert.equal(run.status, 0, run.stderr);
  const frame = frameAt(path.join(out, "1080x1920.mp4"), 0.1);
  const [ground, own] = [frame.at(540, 200), frame.at(540, 960)];
  assert.ok(ground.every((n, k) => Math.abs(n - own[k]) <= 1), `${ground} beside the film's ${own}`);
});

test("a cover has the colors of its file, stored as a JPEG stores them", () => {
  const out = outDir("covers");
  const run = cli([fileOf(...VIDEOS[1]), "--for", "640x360", "--fps", "30", "--cover", "0.1", "--out", out]);
  assert.equal(run.status, 0, run.stderr);
  // Read by the matrix a JPEG has, whatever this ffmpeg takes it for.
  const r = spawnSync("ffmpeg", ["-v", "error", "-i", path.join(out, "640x360-cover.jpg"), "-vf", "scale=in_color_matrix=bt601:in_range=pc:flags=accurate_rnd,format=rgb24", "-f", "rawvideo", "-"], { maxBuffer: 1 << 24 });
  assert.equal(r.stdout.length, 640 * 360 * 3, String(r.stderr));
  const { rgb, got, off } = farthest((x, y) => [...r.stdout.subarray((Math.round(360 * y) * 640 + Math.round(640 * x)) * 3).subarray(0, 3)]);
  assert.ok(off <= 6, `${rgb} came out as ${got}`);
});
