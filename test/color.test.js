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
const { drawLooks } = require("../skills/reframekit/scripts/lib/sheet");
const { dir, frameAt, paintedVideo, windowFrames, cli, outDir } = require("./helpers");

const PATCHES = [[238, 238, 233], [255, 255, 255], [128, 128, 128], [0, 0, 0], [26, 107, 69], [200, 30, 30], [30, 60, 200], [240, 200, 20], [246, 245, 241], [255, 0, 255], [90, 140, 200], [60, 60, 70]];
// What a Mac shows of an HDR video on an ordinary screen, measured with macOS
// 26.7 (AVFoundation) on patches stored as inHdr() stores them: a color, then
// what it came out as from HLG and from PQ. 255 is a white of 203 cd/m2, and
// what is above it is brighter: 345 is twice that light, 508 4.9 times.
const MAC = [
  [[115, 82, 68], [93, 65, 54], [116, 82, 68]],
  [[194, 150, 130], [134, 102, 88], [196, 152, 132]],
  [[98, 122, 157], [71, 89, 116], [100, 123, 159]],
  [[103, 189, 170], [67, 127, 114], [103, 191, 173]],
  [[214, 126, 44], [150, 86, 28], [217, 127, 44]],
  [[56, 61, 150], [44, 48, 122], [56, 62, 152]],
  [[231, 199, 31], [149, 128, 16], [231, 198, 30]],
  [[52, 52, 52], [49, 49, 49], [52, 52, 52]],
  [[243, 243, 242], [150, 150, 149], [225, 225, 225]],
  [[345, 240, 154], [207, 142, 89], [255, 216, 137]],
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

// A plain color as BT.2100 stores it, white at 203 cd/m2: PQ, or HLG for a
// screen of 1000 cd/m2.
function inHdr(rgb, kind) {
  const light = rgb.map((n) => (n / 255 <= 0.04045 ? n / 255 / 12.92 : ((n / 255 + 0.055) / 1.055) ** 2.4));
  const wide = [[0.6274, 0.3293, 0.0433], [0.0691, 0.9195, 0.0114], [0.0164, 0.088, 0.8956]].map((row) => 203 * row.reduce((sum, k, i) => sum + k * light[i], 0));
  if (kind === "pq") return wide.map((n) => 255 * ((0.8359375 + 18.8515625 * (n / 10000) ** 0.1593017578125) / (1 + 18.6875 * (n / 10000) ** 0.1593017578125)) ** 78.84375);
  const all = (0.2627 * wide[0] + 0.678 * wide[1] + 0.0593 * wide[2]) / 1000;
  return wide.map((n) => {
    const e = all > 0 ? (n / 1000) * all ** (1 / 1.2 - 1) : 0;
    return 255 * (e <= 1 / 12 ? Math.sqrt(3 * e) : 0.17883277 * Math.log(12 * e - 0.28466892) + 0.55991073);
  });
}

// Three tenths of a second of the twelve patches, four across. `tags` are what it
// says of its colors, in ffprobe's order: range, matrix, transfer, primaries.
function patches(name, { width, height, matrix, full = false, hdr = null, tags = [], colors: own = PATCHES }) {
  const file = path.join(dir, `${name}.mkv`);
  const deep = Boolean(hdr);
  const colors = own.map((rgb) => stored(hdr ? inHdr(rgb, hdr) : rgb, matrix, full).map((n) => Math.round(deep ? 4 * n : n)));
  const plane = (w, h, i) => {
    const out = deep ? new Uint16Array(w * h) : new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = colors[Math.floor((4 * x) / w) + 4 * Math.floor((3 * y) / h)][i];
    return Buffer.from(out.buffer);
  };
  const one = Buffer.concat([plane(width, height, 0), plane(width / 2, height / 2, 1), plane(width / 2, height / 2, 2)]);
  const [range, space, transfer, primaries] = tags;
  const said = tags.length ? ["-vf", `setparams=range=${range}${space ? `:colorspace=${space}:color_trc=${transfer}:color_primaries=${primaries}` : ""}`, "-color_range", range, ...(space ? ["-colorspace", space, "-color_trc", transfer, "-color_primaries", primaries] : [])] : [];
  const pixels = deep ? "yuv420p10le" : "yuv420p";
  const r = spawnSync("ffmpeg", ["-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", pixels, "-s", `${width}x${height}`, ...(range ? ["-color_range", range] : []), "-framerate", "30", "-i", "pipe:0", ...said, "-c:v", "ffv1", "-pix_fmt", pixels, file], { input: Buffer.concat(Array(9).fill(one)), maxBuffer: 1 << 26 });
  assert.equal(r.status, 0, String(r.stderr));
  const { video } = kitProbe(file);
  assert.deepEqual([video.colorSpace, video.colorTransfer].map((s) => (/^(|unknown)$/.test(s) ? "" : s)), [space || "", transfer || ""], `${name} says what it should of its colors`);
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
  ["BT.2020 without HDR", { width: 1280, height: 720, matrix: "bt2020", tags: ["tv", "bt2020nc", "bt2020-10", "bt2020"] }],
];
const HDR = [
  ["HLG", { width: 1280, height: 720, matrix: "bt2020", hdr: "hlg", tags: ["tv", "bt2020nc", "arib-std-b67", "bt2020"], colors: MAC.map(([rgb]) => rgb), wanted: MAC.map(([, hlg]) => hlg) }],
  ["PQ", { width: 1280, height: 720, matrix: "bt2020", hdr: "pq", tags: ["tv", "bt2020nc", "smpte2084", "bt2020"], colors: MAC.map(([rgb]) => rgb), wanted: MAC.map(([, , pq]) => pq) }],
];
const fileOf = (name, how) => patches(name.toLowerCase().replace(/[^a-z0-9]+/g, "-"), how);
// The patch that is farthest from what it should be, `wanted`.
const farthest = (at, wanted = PATCHES) => wanted.map((rgb, i) => ({ rgb, got: at(((i % 4) + 0.5) / 4, (Math.floor(i / 4) + 0.5) / 3).map(Math.round) })).map((p) => ({ ...p, off: Math.max(...p.got.map((n, k) => Math.abs(n - p.rgb[k]))) })).reduce((a, b) => (b.off > a.off ? b : a));

test("a video's colors are its own in the files, in BT.709 and TV range, whatever way it stores them and whether it says so, HDR ones as a Mac shows them on an ordinary screen, whole, beside a ground and on a blurred copy", async () => {
  for (const [name, how] of [...VIDEOS, ...HDR]) {
    const file = fileOf(name, how);
    const shots = (...modes) => modes.map((mode, i) => ({ n: i + 1, start: i / 10, end: i + 1 < modes.length ? (i + 1) / 10 : 0.2, fade: 0, windows: { "16:9": mode === "follow" ? { mode, w: how.width, h: how.height, path: [[0, 0, 0]] } : { mode } } }));
    for (const [what, options] of [
      ["whole", { shots: shots("full") }],
      ["padded on a color", { shots: shots("pad") }],
      ["padded on a blurred copy", { shots: shots("pad"), pad: { kind: "blur" } }],
      ["in a window beside a padded shot", { shots: shots("follow", "pad") }],
    ]) {
      const seen = await windowFrames(file, { key: "16:9", place: "640x360", ...options });
      const { rgb, got, off } = farthest((x, y) => shown(seen.at(1, Math.round(640 * x), Math.round(360 * y))), how.wanted);
      assert.ok(off <= 5, `${name}, ${what}: ${rgb} came out as ${got}`);
    }
  }
  // The blurred copy itself, darker as it is meant to be, is the same whether
  // the film is stored as BT.601 or as BT.709.
  const behind = [];
  for (const name of ["SD that says nothing", "SD that says BT.709"]) {
    const seen = await windowFrames(fileOf(name, VIDEOS.find(([one]) => one === name)[1]), { shots: [{ n: 1, start: 0, end: 0.2, fade: 0, windows: { "9:16": { mode: "pad" } } }], place: "360x640", pad: { kind: "blur" } });
    behind.push([[20, 60], [340, 60], [100, 330 + 230], [180, 40]].flatMap(([x, y]) => shown(seen.at(1, x, y))));
  }
  behind[0].forEach((n, i) => assert.ok(Math.abs(n - behind[1][i]) <= 6, `${behind.map((list) => list.map(Math.round)).join(" and ")}`));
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
    assert.ok(off <= 6, `${name}: ${rgb} is drawn as ${got}`);
  }
});

test("the files of an HDR video say nothing of HDR, neither of its colors nor of the screen it was made for, and the run says what became of its colors", (t) => {
  // As a phone's HDR10 is: PQ, with the screen and the brightest light of it.
  const file = path.join(dir, "hdr10.mp4");
  const screen = "mastering-display=G(13250,34500)B(7500,3000)R(34000,16000)WP(15635,16450)L(10000000,50):cll=1000,200";
  const made = spawnSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=640x360:r=30:d=0.4", "-vf", "setparams=range=tv:colorspace=bt2020nc:color_trc=smpte2084:color_primaries=bt2020", "-c:v", "libx264", "-pix_fmt", "yuv420p10le", "-x264-params", screen, "-color_range", "tv", "-colorspace", "bt2020nc", "-color_trc", "smpte2084", "-color_primaries", "bt2020", file]);
  assert.equal(made.status, 0, String(made.stderr));
  const said = (video) => String(spawnSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_frames", "-show_streams", "-read_intervals", "%+#1", video], { maxBuffer: 1 << 26 }).stdout);
  const HDR_SAID = /mastering display|content light|max_luminance|max_content|smpte2084|bt2020/i;
  assert.match(said(file), /smpte2084/);
  if (!/mastering display/i.test(said(file))) return t.skip("this x264 does not write the screen a video was made for");
  const out = outDir("hdr10");
  const run = cli([file, "--for", "640x360,360x640", "--mode", "pad", "--pad", "blur", "--fps", "30", "--out", out]);
  assert.equal(run.status, 0, run.stderr);
  for (const name of ["640x360.mp4", "360x640.mp4"]) assert.doesNotMatch(said(path.join(out, name)), HDR_SAID, name);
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
