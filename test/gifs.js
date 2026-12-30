"use strict";

// What the tests of --for readme share: a run of it, its GIF's pictures read back
// by ffmpeg, and films to make one of.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { dir, ffmpeg, runParams, outDir, paintedVideo, numbered } = require("./helpers");

const run = (video, more = {}, name = Object.entries(more).flat().join("-").replace(/\W+/g, "-") || "plain") => {
  const out = more.out || outDir(`gif-${path.basename(video).replace(/\W/g, "-")}-${name}`);
  const made = runParams({ video, for: "readme", json: true, out, ...more });
  return { out, status: made.status, stderr: made.stderr, stdout: made.stdout };
};
const made = (video, more, name) => {
  const r = run(video, more, name);
  assert.equal(r.status, 0, r.stderr);
  const formats = JSON.parse(r.stdout);
  return { ...r, ...formats, file: path.join(r.out, "readme.gif"), text: () => fs.readFileSync(path.join(r.out, "FORMATS.md"), "utf8") };
};
const refused = (video, more, name) => {
  const r = run(video, more, name);
  assert.notEqual(r.status, 0, r.stdout);
  return JSON.parse(r.stdout).error;
};

// The GIF's pictures as a browser shows them, one for each `delay` hundredths of
// a second, `width` by `height` in red, green and blue.
function shownBy(file, { delay, width, height }) {
  const r = spawnSync("ffmpeg", ["-v", "error", "-i", file, "-vf", `fps=100/${delay}:start_time=0,scale=${width}:${height}:flags=area+accurate_rnd,format=rgb24`, "-f", "rawvideo", "-"], { maxBuffer: 1 << 29 });
  if (r.status !== 0) throw new Error(String(r.stderr));
  const size = 3 * width * height;
  return Array.from({ length: Math.floor(r.stdout.length / size) }, (_, k) => r.stdout.subarray(k * size, (k + 1) * size));
}
// The number numbered() painted in each of them.
const numbersShown = (file, delay) => shownBy(file, { delay, width: 320, height: 180 }).map((px) => Array.from({ length: 16 }, (_, b) => (px[3 * (90 * 320 + b * 20 + 10) + 1] > 120 ? 2 ** b : 0)).reduce((x, y) => x + y));
const range = (from, to) => Array.from({ length: to - from }, (_, i) => from + i);
const lead = (list, n) => list.slice(0, n);

// Stands still, in the middle of what moves: `still` frames of one number.
const waiting = (file, { before = 50, still = 125, after = 75, paint = null }) => paintedVideo(file, { rate: "25", n: before + still + after, paint: (i, y, u, v) => { numbered(i < before ? i : i < before + still ? before : i - still + 1, y); if (paint) paint(i, y, u, v); } });

// A film of ffmpeg's own pictures, made as `args` say.
const drawn = (name, source, args = [], pixels = "yuv420p") => {
  const file = path.join(dir, name);
  ffmpeg(["-f", "lavfi", "-i", source, "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", pixels, ...args, file]);
  return file;
};

// How far the GIF's pixels lie from the video's, in levels of the color that is
// furthest off, at the pictures given: { flat, all }, the most of those on flat
// ground, whose neighbors as far as four pixels off, the ones a GIF's ground is
// evened with, are within two levels, and the most of all.
function awayFrom(video, file, { delay, width, height }, at) {
  const r = spawnSync("ffmpeg", ["-v", "error", "-i", video, "-vf", `fps=100/${delay},scale=${width}:${height}:flags=lanczos+accurate_rnd+full_chroma_int,format=rgb24`, "-f", "rawvideo", "-"], { maxBuffer: 1 << 29 });
  const size = 3 * width * height;
  const shown = shownBy(file, { delay, width, height });
  return at.map((k) => {
    const own = r.stdout.subarray(k * size, (k + 1) * size);
    const out = { flat: 0, all: 0 };
    for (let y = 4; y < height - 4; y++) for (let x = 4; x < width - 4; x++) {
      const i = 3 * (y * width + x);
      const far = Math.max(...[0, 1, 2].map((c) => Math.abs(own[i + c] - shown[k][i + c])));
      out.all = Math.max(out.all, far);
      if (far <= out.flat) continue;
      const near = [1, 2, 3, 4].flatMap((n) => [-n, n, -n * width, n * width]).every((d) => [0, 1, 2].every((c) => Math.abs(own[i + 3 * d + c] - own[i + c]) <= 2));
      if (near) out.flat = far;
    }
    return out;
  });
}

module.exports = { run, made, refused, shownBy, numbersShown, range, lead, waiting, drawn, awayFrom };
