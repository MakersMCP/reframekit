"use strict";

// --for readme: a GIF of the video for a README. Its frames read back by ffmpeg
// and held to the video's, the size it may weigh, the waits and the part of the
// picture, what a plan shows and leaves, what the program says, and what it
// refuses.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { dir, ffmpeg, cli, runParams, outDir, probe, paintedVideo, recording, numbered, fixture } = require("./helpers");
const { gifInfo } = require("../skills/reframekit/scripts/lib/gifsize");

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

test("the GIF has the frames of the part asked for, each for its time, and rests on the last one", () => {
  const film = paintedVideo(path.join(dir, "counted.mp4"), { rate: "25", n: 100, paint: numbered });
  const whole = made(film);
  assert.deepEqual([whole.files[0].width, whole.files[0].height, whole.files[0].fps], [320, 180, 25]);
  assert.deepEqual(lead(numbersShown(whole.file, 4), 100), range(0, 100));
  assert.equal(whole.files[0].seconds, 4.96);
  const part = made(film, { from: 1, to: 3 });
  assert.deepEqual(lead(numbersShown(part.file, 4), 50), range(25, 75));
  assert.equal(part.files[0].seconds, 2.96);
  // A browser stands on the last picture for a second, then begins again.
  assert.deepEqual(new Set(numbersShown(part.file, 4).slice(50)), new Set([74]));
  assert.deepEqual([part.from, part.to, part.gif.lasts, part.gif.ends], [1, 3, 2, null]);
});

test("what formats.json says of the GIF is what ffprobe and the file itself say", () => {
  const film = fixture("twoShots");
  const { files, file, out, shots } = made(film);
  assert.deepEqual(shots.map((s) => [s.n, s.start, s.end]), [[1, 0, 2], [2, 2, 4]]);
  const info = probe(file);
  const says = gifInfo(file);
  const [f] = files;
  assert.deepEqual([info.video.width, info.video.height, info.video.codec, info.audio], [f.width, f.height, "gif", undefined]);
  assert.deepEqual([says.width, says.height, says.images, says.loops, says.quick, says.whole], [f.width, f.height, f.pictures, 0, 0, true]);
  assert.equal(says.seconds, f.seconds);
  assert.equal(f.bytes, fs.statSync(file).size);
  assert.ok(f.pass, JSON.stringify(f.checks));
  assert.deepEqual(fs.readdirSync(out).sort(), ["FORMATS.md", "formats.json", "look.png", "readme.gif", "sheet.png"]);
  // Nothing of it is a GIF.
  assert.equal(gifInfo(path.join(out, "sheet.png")), null);
  assert.equal(gifInfo(film), null);
});

// Stands still, in the middle of what moves: `still` frames of one number.
const waiting = (file, { before = 50, still = 125, after = 75, paint = null }) => paintedVideo(file, { rate: "25", n: before + still + after, paint: (i, y, u, v) => { numbered(i < before ? i : i < before + still ? before : i - still + 1, y); if (paint) paint(i, y, u, v); } });

test("a wait in the recording is told, and with --waits all but its first seconds are left out, while every frame round it stays in its order", () => {
  const film = waiting(path.join(dir, "waits.mp4"), {});
  const plain = made(film);
  assert.equal(plain.gif.stills.length, 1);
  const [still] = plain.gif.stills;
  assert.ok(Math.abs(still.from - 2) < 0.11 && still.to > 6.5 && still.to < 7, JSON.stringify(still));
  assert.match(plain.text(), /The recording waits, with nothing or next to nothing changing, from 2\.\d\d s to 6\.\d\d s\. --waits 1 leaves 1 s of each and makes the GIF 3\.\d\d s shorter\./);
  assert.deepEqual(plain.gif.passed, []);
  const short = made(film, { waits: 1 });
  const [passed] = short.gif.passed;
  assert.equal(short.gif.passed.length, 1);
  assert.ok(Math.abs(passed.from - still.from - 1) < 0.01 && passed.to === still.to, JSON.stringify([passed, still]));
  const gone = passed.to - passed.from;
  assert.ok(Math.abs(short.gif.lasts - (10 - gone)) < 0.01, JSON.stringify(short.gif));
  assert.ok(Math.abs(short.files[0].seconds - (plain.files[0].seconds - gone)) < 0.05);
  // Every number once, in its order, and the one that waits about a second long.
  const shown = numbersShown(short.file, 4);
  assert.deepEqual([...new Set(shown)], range(0, 126));
  const stands = shown.filter((n) => n === 50).length;
  assert.ok(stands >= 28 && stands <= 40, String(stands));
  for (const n of [...range(0, 50), ...range(51, 125)]) assert.equal(shown.filter((x) => x === n).length, 1, String(n));
  assert.match(short.text(), new RegExp(`${gone.toFixed(2)} s in which the recording waits are left out: 1 s of each wait stay\\.`));
  // One that waits for no longer than that has nothing left out.
  const none = made(film, { waits: 6 });
  assert.deepEqual([none.gif.passed, none.gif.lasts], [[], 10]);
  assert.match(none.text(), /It has no wait longer than the 6 s of --waits\./);
});

test("a caret that blinks in one place is a wait, and letters typed are none", () => {
  const cell = (y, x, row, on) => { for (let r = row; r < row + 10; r++) y.fill(on ? 220 : 40, r * 320 + x, r * 320 + x + 4); };
  const caret = paintedVideo(path.join(dir, "caret.mp4"), { rate: "25", n: 200, paint: (i, y) => { y.fill(40); cell(y, 100, 80, Math.floor(i / 12) % 2); } });
  const typed = paintedVideo(path.join(dir, "typed.mp4"), { rate: "25", n: 200, paint: (i, y) => { y.fill(40); for (let k = 0; k <= i / 8; k++) cell(y, 20 + 8 * k, 80, true); } });
  const stills = (film) => JSON.parse(run(film, { plan: true }).stdout).gif.stills;
  assert.deepEqual(stills(caret), [{ from: 0, to: 8 }]);
  assert.deepEqual(stills(typed), []);
});

// Four blocks of their own brightness in the corners of x, y, w, h.
const cornered = (x, y, w, h, W = 320) => (i, luma) => {
  luma.fill(40);
  [[x, y, 90], [x + w - 8, y, 130], [x, y + h - 8, 170], [x + w - 8, y + h - 8, 210]].forEach(([a, b, value]) => {
    for (let r = b; r < b + 8; r++) luma.fill(value, r * W + a, r * W + a + 8);
  });
  // Something that goes on.
  for (let r = y + 20; r < y + 28; r++) luma.fill(235, r * W + x + 20 + (i % 40), r * W + x + 28 + (i % 40));
};
const corners = (file, w, h) => {
  const [px] = shownBy(file, { delay: 4, width: w, height: h });
  return [[2, 2], [w - 3, 2], [2, h - 3], [w - 3, h - 3]].map(([x, y]) => px[3 * (y * w + x) + 1]);
};

test("--area is the part of the picture the GIF shows, to the pixel, in the video as a player shows it", () => {
  const film = paintedVideo(path.join(dir, "area.mp4"), { rate: "25", n: 25, paint: cornered(100, 50, 120, 80) });
  const { files: [f], file, gif, text } = made(film, { area: "100,50 120x80" });
  assert.deepEqual([f.width, f.height, gif.shows], [120, 80, [100, 50, 120, 80]]);
  // Luma 90, 130, 170 and 210 of 16 to 235, in 0 to 255.
  corners(file, 120, 80).forEach((got, k) => assert.ok(Math.abs(got - [86, 133, 179, 226][k]) <= 3, `${k}: ${got}`));
  assert.match(text(), /- The part 100,50 120x80 of the picture\./);
  // Edges go to even pixels, never outside of what was asked for, and one read a
  // little past an edge of the picture ends there.
  assert.deepEqual(made(film, { area: "101,51 120x80", plan: true }).gif.shows, [102, 52, 118, 78]);
  assert.deepEqual(made(film, { area: "200,100 122x81", plan: true }).gif.shows, [200, 100, 120, 80]);
  assert.match(refused(film, { area: "200,100 160x90" }), /^--area 200,100 160x90 reaches past the picture, which is 320x180$/);
  assert.match(refused(film, { area: "400,10 40x40" }), /reaches past the picture/);
  // A phone held upright: its file lies, and says by how much it is turned.
  const lying = paintedVideo(path.join(dir, "lying.mp4"), { rate: "25", n: 25, paint: cornered(0, 0, 320, 180) });
  const turned = path.join(dir, "turned.mov");
  ffmpeg(["-display_rotation", "-90", "-i", lying, "-c", "copy", turned]);
  const up = made(turned);
  assert.deepEqual([up.files[0].width, up.files[0].height], [180, 320]);
  // Turned by a quarter to the right: the lower left corner is the upper left one.
  corners(up.file, 180, 320).forEach((got, k) => assert.ok(Math.abs(got - [179, 86, 226, 133][k]) <= 3, `${k}: ${got}`));
  assert.deepEqual(made(turned, { area: "20,40 100x200", plan: true }).gif.shows, [20, 40, 100, 200]);
});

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

// How far the GIF's pixels lie from the video's, in levels of the color that is
// furthest off, at the pictures given: { flat, all }, the most of those on flat
// ground, whose neighbors as far as three pixels off are within two levels, and
// the most of all.
function awayFrom(video, file, { delay, width, height }, at) {
  const r = spawnSync("ffmpeg", ["-v", "error", "-i", video, "-vf", `fps=100/${delay},scale=${width}:${height}:flags=lanczos+accurate_rnd+full_chroma_int,format=rgb24`, "-f", "rawvideo", "-"], { maxBuffer: 1 << 29 });
  const size = 3 * width * height;
  const shown = shownBy(file, { delay, width, height });
  return at.map((k) => {
    const own = r.stdout.subarray(k * size, (k + 1) * size);
    const out = { flat: 0, all: 0 };
    for (let y = 3; y < height - 3; y++) for (let x = 3; x < width - 3; x++) {
      const i = 3 * (y * width + x);
      const far = Math.max(...[0, 1, 2].map((c) => Math.abs(own[i + c] - shown[k][i + c])));
      out.all = Math.max(out.all, far);
      if (far <= out.flat) continue;
      const near = [-3, 3, -3 * width, 3 * width, -1, 1, -width, width].every((d) => [0, 1, 2].every((c) => Math.abs(own[i + 3 * d + c] - own[i + c]) <= 2));
      if (near) out.flat = far;
    }
    return out;
  });
}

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

test("a plan shows the moments of the video and its picture with a ruler, makes no GIF, and leaves an earlier one where it is", () => {
  const film = fixture("twoShots");
  const out = outDir("gif-planned");
  const plan = made(film, { plan: true, out });
  assert.deepEqual(fs.readdirSync(out).sort(), ["FORMATS.md", "formats.json", "look-2.png", "look.png", "sheet.png"]);
  assert.deepEqual([plan.plan, plan.files, plan.gif.lasts, plan.gif.mb], [true, [], 4, 5]);
  assert.ok(plan.gif.moments.length >= 4 && plan.gif.moments[0] === 0 && plan.gif.moments.at(-1) > 3.8, String(plan.gif.moments));
  assert.deepEqual(plan.look.map((p) => p.page), ["look.png", "look-2.png"]);
  assert.match(plan.text(), /# A GIF of twoShots\.mp4 for a README: the plan\n\n640x360, 4\.00 s\. Nothing was made for this plan\./);
  // Then the GIF of a part of it, in the same folder.
  const { files: [f] } = made(film, { from: 0.5, to: 1.5, out });
  assert.deepEqual(fs.readdirSync(out).sort(), ["FORMATS.md", "formats.json", "look.png", "readme.gif", "sheet.png"]);
  const bytes = fs.readFileSync(path.join(out, "readme.gif"));
  // And a plan again, which has to be of the same part now.
  const again = made(film, { from: 0.5, to: 1.5, plan: true, out });
  assert.deepEqual(fs.readFileSync(path.join(out, "readme.gif")), bytes);
  assert.deepEqual(again.files.map((x) => [x.file, x.earlier, x.width, x.bytes]), [["readme.gif", true, f.width, f.bytes]]);
  assert.match(again.text(), /- readme\.gif in this folder is of an earlier run, which this plan left as it is\./);
  assert.match(refused(film, { from: 2, to: 3, out }), /holds a run for the part from 0\.50 s to 1\.50 s, not for the part from 2\.00 s to 3\.00 s\. Pick another folder with --out/);
});

test("a GIF and the video files of the other places have a folder each", () => {
  const film = fixture("twoShots");
  const cwd = outDir("gif-folders");
  fs.mkdirSync(cwd);
  const go = (more) => runParams({ video: film, json: true, ...more }, { cwd });
  assert.equal(go({ for: "readme" }).status, 0);
  assert.equal(go({ for: "320x180" }).status, 0);
  assert.equal(go({ for: "readme", from: 1, to: 2 }).status, 0);
  assert.deepEqual(fs.readdirSync(cwd).sort(), ["reframekit-gif-twoshots", "reframekit-gif-twoshots-1s-2s", "reframekit-twoshots"]);
  const said = (more) => JSON.parse(go(more).stdout).error;
  assert.match(said({ for: "readme", out: "reframekit-twoshots" }), /^reframekit-twoshots holds the video files of an earlier run, and a GIF for a README has a folder of its own\. Pick another folder with --out, or leave it out for one named so\.$/);
  assert.match(said({ for: "320x180", out: "reframekit-gif-twoshots" }), /^reframekit-gif-twoshots holds the GIF for a README of an earlier run, and video files have a folder of their own\. /);
  // Nothing of either changed.
  assert.ok(fs.existsSync(path.join(cwd, "reframekit-twoshots", "crop.json")) && fs.existsSync(path.join(cwd, "reframekit-gif-twoshots", "readme.gif")));
});

test("what a GIF has no use for is refused in words, before the video is read", () => {
  const film = path.join(dir, "not-there.mp4");
  const words = (more) => refused(film, more, "none");
  for (const [more, said] of [
    [{ for: "readme,square" }, "--for readme makes a GIF in a run of its own: give the other places a run of theirs"],
    [{ for: "gif" }, "--for does not know gif: readme makes a GIF for a README on GitHub"],
    [{ for: "github" }, "--for does not know github: readme makes a GIF for a README on GitHub"],
    [{ for: "square", mb: 3 }, "--mb is for a GIF, which --for readme makes"],
    [{ for: "square", area: "0,0 100x100" }, "--area is for a GIF, which --for readme makes"],
    [{ for: "all", waits: 1 }, "--waits is for a GIF, which --for readme makes"],
    [{ mode: "pad" }, "--mode is not for the GIF --for readme makes: it keeps the picture's own shape, or that of the part --area gives"],
    [{ lufs: -14 }, "--lufs is not for the GIF --for readme makes: it has no sound"],
    [{ focus: [{ at: 1, x: 10, y: 10 }] }, "focus is not for the GIF --for readme makes: it has no windows that move: --area gives the part of the picture it shows"],
    [{ mb: 0.2 }, "--mb takes the most megabytes the GIF may weigh, 0.5 to 10, not 0.2"],
    [{ mb: 25 }, "--mb takes the most megabytes the GIF may weigh, 0.5 to 10, not 25"],
    [{ mb: "small" }, "--mb takes the most megabytes the GIF may weigh, 0.5 to 10, not small"],
    [{ area: "10%,10% 50%x50%" }, "--area takes a part of the picture in the video's pixels, its left and top edge and then its size, such as '700,60 2080x1580', not 10%,10% 50%x50%"],
    [{ area: "0,0 20x400" }, "--area takes at least 32x32 pixels, not 20x400"],
    [{ waits: 0.1 }, "--waits takes the seconds a still stretch may last, 0.3 to 30, not 0.1"],
    [{ fps: 60 }, "--fps takes 5 to 50 for a GIF, the most frames a second it may have"],
  ]) assert.equal(words(more), said);
  // MB may stand behind the number.
  const film2 = fixture("twoShots");
  assert.equal(JSON.parse(run(film2, { mb: "2.5 MB", "dry-run": true }).stdout).mb, 2.5);
});

test("check holds a GIF to GitHub's size and to what a demo needs, and says what is wrong with one", () => {
  const film = paintedVideo(path.join(dir, "checked.mp4"), { rate: "10", n: 20, paint: numbered });
  const { file, out } = made(film);
  const check = (target, more = {}) => {
    const r = runParams({ command: "check", target, json: true, out: outDir(`gif-check-${path.basename(target)}`), ...more });
    const report = JSON.parse(r.stdout);
    return { status: r.status, rows: report.results.map((x) => [x.place, x.pass, x.checks.filter((c) => c.status !== "pass" && c.status !== "info").map((c) => `${c.status} ${c.name}: ${c.found}`)]) };
  };
  assert.deepEqual(check(file), { status: 0, rows: [["readme", true, []]] });
  assert.deepEqual(check(out, { out: undefined }), { status: 0, rows: [["readme", true, []]] });
  const bytes = fs.readFileSync(file);
  const other = (name, change) => {
    const at = path.join(dir, name);
    fs.writeFileSync(at, change(Buffer.from(bytes)));
    return at;
  };
  // One that plays once, as many tools write it: its loop's block taken out.
  const loop = bytes.indexOf("NETSCAPE2.0") - 3;
  assert.deepEqual(check(other("once.gif", (b) => Buffer.concat([b.subarray(0, loop), b.subarray(loop + 19)]))).rows, [["readme", true, ["warn repeats: it plays once and stops"]]]);
  assert.deepEqual(check(other("thrice.gif", (b) => (b.writeUInt16LE(2, loop + 16), b))).rows, [["readme", true, ["warn repeats: it plays 3 times and stops"]]]);
  // A delay of a hundredth, which browsers slow down to ten.
  assert.deepEqual(check(other("quick.gif", (b) => (b.writeUInt16LE(1, b.indexOf(Buffer.from([0x21, 0xf9, 4])) + 4), b))).rows, [["readme", true, ["warn pictures: 1 of 20 are shorter, and browsers show such a one for 0.1 s"]]]);
  // One cut short in its download.
  const cut = check(other("cut.gif", (b) => b.subarray(0, Math.floor(b.length / 2))));
  assert.equal(cut.status, 1);
  assert.match(cut.rows[0][2][0], /^fail file: ends inside of a picture, after \d+ whole ones$/);
  // One over GitHub's 10 MB: the bytes behind its end count.
  const large = check(other("large.gif", (b) => Buffer.concat([b, Buffer.alloc(1e7)])));
  assert.deepEqual([large.status, large.rows], [1, [["readme", false, ["fail file size: 10.0 MB"]]]]);
  // And a video is no GIF.
  assert.deepEqual(check(film, { for: "readme" }).rows, [["readme", false, ["fail container: MP4"]]]);
});

test("the frames a second are the video's at most, and those --fps asks for", () => {
  const film = (rate, n, name) => paintedVideo(path.join(dir, `${name}.mp4`), { rate, n, paint: numbered });
  const fast = film("50", 100, "fifty");
  assert.equal(made(fast).files[0].fps, 25);
  const all = made(fast, { fps: 50 });
  assert.equal(all.files[0].fps, 50);
  assert.deepEqual(lead(numbersShown(all.file, 2), 100), range(0, 100));
  const slow = made(fast, { fps: 12 });
  assert.equal(slow.files[0].fps, 11.111);
  const ten = made(film("10", 20, "ten"));
  assert.deepEqual([ten.files[0].fps, ten.files[0].pictures], [10, 20]);
  assert.deepEqual(lead(numbersShown(ten.file, 10), 20), range(0, 20));
  // One of two frames a second is drawn at five, with a picture for each frame.
  const two = made(film("2", 8, "two"));
  assert.deepEqual([two.files[0].fps, two.files[0].pictures, two.files[0].seconds], [5, 8, 4.6]);
});

test("a GIF ends at about a minute, at a change of screen where one is near, and goes on to three with --no-trim", () => {
  // A square that jumps every ten seconds, the picture another one from 52 s on.
  const paint = (i, y) => {
    y.fill(i < 260 ? 60 : 180);
    const at = 40 * (Math.floor(i / 50) % 6);
    for (let r = 60; r < 90; r++) y.fill(230, r * 320 + at, r * 320 + at + 30);
  };
  const long = paintedVideo(path.join(dir, "long.mp4"), { rate: "5", n: 400, paint });
  const cut = made(long);
  assert.deepEqual([cut.gif.whole, cut.gif.lasts, cut.gif.ends.atCut, cut.files[0].trimmed !== null], [80, 52, true, true]);
  assert.match(cut.text(), /- It ends at 52\.00 s of the video, where the picture changes: a GIF for a README lasts a minute at most, and all of it would be 80\.00 s\./);
  // The part of it that is asked for by its seconds, and all of it.
  assert.equal(made(long, { seconds: 20 }).gif.lasts, 20);
  const whole = made(long, { "no-trim": true });
  assert.deepEqual([whole.gif.lasts, whole.gif.ends], [80, null]);
  const longer = paintedVideo(path.join(dir, "longer.mp4"), { rate: "5", n: 950, paint });
  assert.match(refused(longer, { "no-trim": true }), /180 s/);
});

test("the program draws the very same GIF from the same call, and says what it is called with", () => {
  const film = fixture("twoShots");
  const one = made(film, { from: 0.5, to: 2.5, mb: 1, area: "0,0 320x180" }, "same-1");
  const two = made(film, { from: 0.5, to: 2.5, mb: 1, area: "0,0 320x180" }, "same-2");
  assert.deepEqual(fs.readFileSync(one.file), fs.readFileSync(two.file));
  // The command line's own form of the call makes the same one too.
  const out = outDir("gif-by-flags");
  const r = cli([film, "--for", "readme", "--from", "0.5", "--to", "2.5", "--mb", "1", "--area", "0,0 320x180", "--out", out]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(fs.readFileSync(path.join(out, "readme.gif")), fs.readFileSync(one.file));
  assert.match(r.stdout, /Made a GIF of twoShots\.mp4/);
});

test("the line for the README holds a wide GIF by its own size, and an upright one at the width of a phone's screen", () => {
  assert.match(made(fixture("twoShots"), { to: 1 }, "line").text(), /!\[Demo\]\(readme\.gif\)/);
  const tall = paintedVideo(path.join(dir, "tall.mp4"), { width: 720, height: 1280, rate: "10", n: 10, paint: (i, y) => y.fill(100 + i) });
  const up = made(tall);
  assert.deepEqual([up.files[0].width, up.files[0].height], [640, 1138]);
  assert.match(up.text(), /<img src="readme\.gif" alt="Demo" width="320">/);
});

// A film of ffmpeg's own pictures, made as `args` say.
const drawn = (name, source, args = [], pixels = "yuv420p") => {
  const file = path.join(dir, name);
  ffmpeg(["-f", "lavfi", "-i", source, "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", pixels, ...args, file]);
  return file;
};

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

test("one color for all of its time is one picture that stands so long, and a single frame is no recording", () => {
  const { files: [f], gif } = made(drawn("color.mp4", "color=c=0x336699:s=320x180:r=25:d=3"));
  assert.deepEqual([f.pictures, f.seconds, gif.changes, gif.stills], [1, 3, null, [{ from: 0, to: 3 }]]);
  assert.match(refused(drawn("one-frame.mp4", "testsrc=s=320x180:r=25:d=1", ["-frames:v", "1"])), /is a still picture or shorter than a fifth of a second/);
});

test("a video whose length nothing states, one whose sound goes on after its picture, and a GIF are taken as they play", () => {
  const plain = drawn("states.mp4", "testsrc=s=320x180:r=25:d=2");
  const piped = path.join(dir, "piped.webm");
  fs.writeFileSync(piped, spawnSync("ffmpeg", ["-v", "error", "-i", plain, "-c:v", "libvpx", "-b:v", "1M", "-f", "webm", "-"], { maxBuffer: 1 << 28 }).stdout);
  const measured = made(piped);
  assert.deepEqual([measured.files[0].seconds, measured.gif.lasts], [2.96, 2]);
  assert.match(measured.notes.join(" "), /The video does not state its length, so it was measured: 2\.00 s\./);
  const longer = path.join(dir, "sound-longer.mp4");
  ffmpeg(["-i", plain, "-f", "lavfi", "-i", "sine=d=5", "-c:v", "copy", "-c:a", "aac", longer]);
  assert.deepEqual([made(longer).files[0].seconds, made(longer, { plan: true }).gif.lasts], [2.96, 2]);
  // A GIF made elsewhere, to make it smaller.
  const gif = path.join(dir, "older.gif");
  ffmpeg(["-i", plain, "-vf", "fps=10", gif]);
  const again = made(gif, { mb: 0.5 });
  assert.deepEqual([again.files[0].fps, again.files[0].seconds], [10, 2.9]);
});

test("a dry run says what would be made, and makes nothing", () => {
  const film = fixture("twoShots");
  const out = outDir("gif-dry");
  const r = run(film, { "dry-run": true, out, from: 1, waits: 1, area: "0,0 320x180" });
  assert.equal(r.status, 0, r.stderr);
  const says = JSON.parse(r.stdout);
  assert.deepEqual([says.places.map((p) => p.name), says.mb, says.area, says.waits], [["readme"], 5, [0, 0, 320, 180], 1]);
  assert.equal(fs.existsSync(out), false);
  const text = runParams({ video: film, for: "readme", "dry-run": true, out });
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /^reframekit would make a GIF of .*twoShots\.mp4 in .*gif-dry \(readme\.gif, sheet\.png, look\.png, formats\.json and FORMATS\.md\):\n {2}its whole picture, at most 5 MB, cut to a minute\n/);
  assert.equal(fs.existsSync(out), false);
});
