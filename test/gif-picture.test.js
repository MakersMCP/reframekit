"use strict";

// --for readme: how its GIF is drawn. The size it may weigh, on recordings that
// make it hard, its colors held to the video's, and any shape of picture.

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { dir, paintedVideo } = require("./helpers");
const { made, refused, shownBy, drawn, awayFrom } = require("./gifs");
const { run } = require("../skills/reframekit/scripts/lib/ffmpeg");
const { gifInfo } = require("../skills/reframekit/scripts/lib/gifsize");
const { Ground, Survey, Coder } = require("../skills/reframekit/scripts/lib/gif");

test("a GIF weighs what was asked for at most, and nearly all of it where the video has more to show", () => {
  // Every pixel another one in every frame, as no real recording has it.
  let seed = 1;
  const noise = (i, y) => { for (let k = 0; k < y.length; k++) y[k] = 60 + (((seed = Math.imul(seed, 1103515245) + 12345) >>> 16) & 127); };
  const film = paintedVideo(path.join(dir, "noise.mp4"), { rate: "25", n: 100, paint: noise });
  for (const mb of [1, 3]) {
    const { files: [f] } = made(film, { mb });
    assert.ok(f.bytes <= mb * 1e6 && f.bytes > 0.8 * mb * 1e6, `${mb} MB: ${f.bytes}`);
    assert.ok(f.pass);
  }
  const long = paintedVideo(path.join(dir, "noise-long.mp4"), { width: 160, height: 90, rate: "10", n: 550, paint: noise });
  const said = refused(long, { mb: 0.5 });
  assert.match(said, /^noise-long\.mp4 makes no GIF of 0\.5 MB: 55\.00 s of it weigh more even at 160x90 and 5 frames a second\. Give a shorter part with --from and --to, a smaller part of its picture with --area, or a larger --mb$/);
});

test("flat colors come out as they are, and a box that moved leaves nothing behind", () => {
  const patches = (i, y, u, v) => {
    for (let r = 0; r < 180; r++) for (let x = 0; x < 320; x++) y[r * 320 + x] = 40 + 8 * (Math.floor(x / 40) + 8 * Math.floor(r / 60));
    for (let r = 0; r < 90; r++) for (let x = 0; x < 160; x++) {
      u[r * 160 + x] = 100 + 8 * (Math.floor(x / 20) % 7);
      v[r * 160 + x] = 100 + 9 * ((Math.floor(x / 20) + 3 * Math.floor(r / 30)) % 7);
    }
    const at = Math.min(260, 4 * i);
    for (let r = 70; r < 110; r++) y.fill(225, r * 320 + at, r * 320 + at + 40);
  };
  const film = paintedVideo(path.join(dir, "patches.mp4"), { rate: "25", n: 100, paint: patches });
  const { file } = made(film);
  for (const { flat, all } of awayFrom(film, file, { delay: 4, width: 320, height: 180 }, [30, 60, 99])) assert.ok(flat <= 1 && all <= 24, `${flat} ${all}`);
});

test("a fade of grays has no tint, and ground that never rests is right soon after it", () => {
  // Strips that fade from one gray into another, each a frame after the one to
  // its right, while a pixel here and there changes a little all the time, as a
  // coder's noise does. The color of the strip beside it is all but right then.
  const strip = (i, x) => 225 - 2 * Math.min(20, Math.max(0, i - 27 + Math.floor(x / 40)));
  const film = paintedVideo(path.join(dir, "fade.mp4"), { rate: "25", n: 75, paint: (i, y) => {
    for (let r = 0; r < 180; r++) for (let x = 0; x < 320; x++) y[r * 320 + x] = strip(i, x);
    for (let r = 0; r < 180; r += 4) for (const x of [2, 316]) y[r * 320 + x] += 6 + 5 * (i % 2);
  } });
  const { file } = made(film);
  const shown = shownBy(file, { delay: 4, width: 320, height: 180 });
  for (const [k, px] of shown.slice(0, 75).entries()) {
    let tint = 0;
    for (let p = 0; p < px.length; p += 3) tint = Math.max(tint, Math.max(px[p], px[p + 1], px[p + 2]) - Math.min(px[p], px[p + 1], px[p + 2]));
    assert.ok(tint <= 2, `picture ${k} is off gray by ${tint}`);
  }
  for (const { flat } of awayFrom(film, file, { delay: 4, width: 320, height: 180 }, [62, 68, 74])) assert.ok(flat <= 1, `ground is off by ${flat}`);
});

test("a GIF keeps the shape of any picture: one of odd edges, a very wide, a very tall and a tiny one, and wide pixels as a player shows them", () => {
  const size = (file) => {
    const { files: [f], file: gif } = made(file);
    const info = gifInfo(gif);
    assert.deepEqual([info.width, info.height], [f.width, f.height]);
    assert.ok(f.pass, JSON.stringify(f.checks));
    return [f.width, f.height];
  };
  assert.deepEqual(size(drawn("odd-edge.mp4", "testsrc=s=641x361:r=10:d=1", [], "yuv444p")), [641, 361]);
  assert.deepEqual(size(drawn("wide.mp4", "testsrc2=s=2400x120:r=10:d=1")), [1700, 86]);
  assert.deepEqual(size(drawn("tall-strip.mp4", "testsrc2=s=120x2400:r=10:d=1")), [69, 1380]);
  assert.deepEqual(size(drawn("tiny.mp4", "testsrc=s=32x32:r=10:d=1")), [32, 32]);
  assert.deepEqual(size(drawn("pal.mp4", "testsrc=s=720x576:r=10:d=1", ["-vf", "setsar=16/15"])), [768, 576]);
});

// A still page in the noise of a camera, some levels up and down in every pixel
// of every frame, with a small box that goes round on it.
const noisy = (file, { width = 640, height = 360, n = 75, levels = 6 } = {}) => {
  let seed = 11;
  return paintedVideo(path.join(dir, file), { width, height, rate: "25", n, paint: (i, y) => {
    for (let r = 0, k = 0; r < height; r++) for (let x = 0; x < width; x++, k++) {
      const ink = r % 24 < 9 && x > 40 && x < width - 60 && (x >> 3) % 5 && (x + 3 * r) % 7 < 4;
      seed = Math.imul(seed, 1103515245) + 12345;
      y[k] = (ink ? 90 : 150) + (((seed >>> 16) % (2 * levels + 1)) - levels);
    }
    for (let r = 300; r < 330; r++) y.fill(225, r * width + 40 + 6 * i, r * width + 80 + 6 * i);
  } });
};

test("a recording with a camera's noise in it is made at any size, none is refused for a size nobody drew, and the most of the size is used", () => {
  const film = noisy("noisy.mp4");
  const wide = [];
  for (const mb of [0.5, 1, 2, 4]) {
    const { files: [f] } = made(film, { mb });
    assert.ok(f.bytes <= mb * 1e6 && (f.width === 640 || f.bytes > 0.6 * mb * 1e6), `${mb} MB: ${f.width}x${f.height}, ${f.bytes}`);
    wide.push(f.width ** 1.5 * f.fps ** 0.6);
  }
  // More room is never a smaller GIF.
  assert.ok(wide.every((w, k) => !k || w >= 0.95 * wide[k - 1]), String(wide));
});

test("a first drawing at the smallest step there is refuses nothing: one that leaves room is drawn wider, and one that looked too large is drawn to its end", () => {
  // It zooms on and on, every pixel another one in every frame.
  const film = drawn("zoom.mp4", "mandelbrot=s=640x360:r=25", ["-t", "6"]);
  for (const mb of [0.5, 0.7]) {
    const { files: [f] } = made(film, { mb });
    assert.ok(f.bytes <= mb * 1e6 && f.bytes > 0.75 * mb * 1e6 && f.width <= 340, `${mb} MB: ${f.width} wide, ${f.bytes}`);
  }
});

// Whole numbers under n, the same each time.
const dice = (seed) => (n) => ((seed = Math.imul(seed, 1103515245) + 12345) >>> 16) % n;

test("the few dark pixels of letters keep a dark color in a recording whose ground goes through thousands", async () => {
  const [w, h] = [640, 360];
  const survey = new Survey(w, h);
  const any = dice(3);
  for (let i = 0; i < 60; i++) {
    const px = Buffer.alloc(3 * w * h);
    for (let block = 0; block < 144; block++) {
      const color = [90 + any(160), 90 + any(160), 90 + any(160)];
      const [x, y] = [40 * (block % 16), 40 * Math.floor(block / 16)];
      for (let r = y; r < y + 40; r++) for (let c = 3 * (r * w + x); c < 3 * (r * w + x + 40); c++) px[c] = color[c % 3];
    }
    for (let k = 0; k < 300; k++) {
      const at = 3 * ((100 + any(12)) * w + 100 + any(200));
      for (let c = 0; c < 3; c++) px[at + c] = any(40);
    }
    await survey.next(px);
  }
  const off = Math.min(...(await survey.table(255)).slice(1).map((q) => Math.max(...q.map((v) => Math.abs(v - 20)))));
  assert.ok(off <= 20, `the darkest of the ground is ${off} off the letters`);
});

test("a picture that takes its time to draw is waited for, though the program that read it has ended, and one that needs no more ends it", async () => {
  // Node in ffmpeg's place writes three chunks and ends.
  const writes = 'for (const c of "abc") process.stdout.write(c.repeat(40000));';
  let at = 0;
  let got = "";
  const whole = await run(["-e", writes], { tool: process.execPath, onChunk: async (chunk) => {
    assert.equal(at++, 0, "two at a time");
    await new Promise((resolve) => setTimeout(resolve, 300));
    got += chunk;
    at--;
  } });
  assert.deepEqual([whole.code, whole.enough, at], [0, undefined, 0]);
  assert.ok(got === "a".repeat(40000) + "b".repeat(40000) + "c".repeat(40000), `${got.length} characters`);
  const start = Date.now();
  const some = await run(["-e", `${writes} setTimeout(() => {}, 60_000);`], { tool: process.execPath, onChunk: async () => false });
  assert.deepEqual([some.code, some.enough], [0, true]);
  assert.ok(Date.now() - start < 30_000, `${Date.now() - start} ms`);
});

// The pixels in one picture's codes, read by what GIF says of them alone: a
// message where they do not end where they have to.
function readCodes(data, bits, count) {
  const clear = 1 << bits;
  const length = new Uint16Array(4096).fill(1);
  let [at, acc, have, size, next, last, got] = [0, 0, 0, bits + 1, clear + 2, -1, 0];
  for (;;) {
    while (have < size) {
      if (at === data.length) return `no end after ${got}`;
      acc |= data[at++] << have;
      have += 8;
    }
    const code = acc & ((1 << size) - 1);
    acc >>>= size;
    have -= size;
    if (code === clear + 1) return got === count && at === data.length ? null : `an end after ${got} of ${count}`;
    if (code === clear) [size, next, last] = [bits + 1, clear + 2, -1];
    else {
      if (last >= 0 && next < 4096) {
        length[next++] = length[last] + 1;
        if (next === 1 << size && size < 12) size++;
      }
      if (code >= next) return "a code that stands for nothing";
      got += length[code];
      last = code;
    }
  }
}

test("the codes of every picture end as GIF has it, also where the last one makes them a bit longer", async () => {
  const any = dice(9);
  const [w, h, colors] = [43, 13, 30];
  const table = [[0, 0, 0], ...Array.from({ length: colors }, () => [any(256), any(256), any(256)])];
  const coder = new Coder({ width: w, height: h, table, lossy: 5, soft: false, wait: 1 });
  const ground = new Ground(w, h);
  const make = (k) => Buffer.concat(Array.from({ length: w * h }, () => Buffer.from(table[1 + any(1 + (k % colors))])));
  let count = 0;
  for (let k = 0, frame = make(0); k < 600; k++) {
    const then = make(k + 1);
    await ground.next(frame);
    const image = await coder.add(ground, then);
    frame = then;
    if (!image) continue;
    count++;
    assert.equal(readCodes(image.data, image.bits, image.width * image.height), null, `picture ${k}`);
  }
  assert.ok(count > 500, String(count));
});

test("a page on show for two frames of a long recording has its own colors in the GIF", () => {
  // Two frames of 240, between those the colors of letters are taken from.
  const film = paintedVideo(path.join(dir, "flash.mp4"), { rate: "10", n: 240, paint: (i, y, u, v) => {
    const flash = i === 134 || i === 135;
    y.fill(flash ? 120 : 210);
    u.fill(flash ? 180 : 128);
    v.fill(flash ? 90 : 128);
    for (let r = 60; r < 80; r++) y.fill(60, r * 320 + (i % 100), r * 320 + (i % 100) + 30);
  } });
  const { file, files: [f] } = made(film);
  assert.equal(f.fps, 10);
  const [{ flat }] = awayFrom(film, file, { delay: 10, width: 320, height: 180 }, [134]);
  assert.ok(flat <= 6, `the page is off by ${flat}`);
});
