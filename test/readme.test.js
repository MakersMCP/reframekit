"use strict";

// --for readme: a GIF of the video for a README. Its frames read back by ffmpeg
// and held to the video's, the part of the picture, what a plan shows and leaves,
// how long it is, what the program says, and what it refuses. Its waits are in
// waits.test.js, its size and colors in gif-picture.test.js.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { dir, ffmpeg, knows, cli, runParams, outDir, probe, paintedVideo, goesOn, numbered, fixture } = require("./helpers");
const { run, made, refused, shownBy, numbersShown, range, lead, drawn } = require("./gifs");
const { gifInfo } = require("../skills/reframekit/scripts/lib/gifsize");
const { clockOf } = require("../skills/reframekit/scripts/lib/readme");

// Each packet of the picture as [its second, the byte it begins at].
const packetTimes = (file) => spawnSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "packet=pts_time,pos", "-of", "csv=p=0", file], { encoding: "utf8" }).stdout.trim().split("\n").map((line) => line.split(",").map(Number));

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
  // By the matrix, or by the tag an ffmpeg before 6 takes.
  ffmpeg(knows("-display_rotation") ? ["-display_rotation", "-90", "-i", lying, "-c", "copy", turned] : ["-i", lying, "-c", "copy", "-metadata:s:v:0", "rotate=270", turned]);
  const up = made(turned);
  assert.deepEqual([up.files[0].width, up.files[0].height], [180, 320]);
  // Turned by a quarter to the right: the lower left corner is the upper left one.
  corners(up.file, 180, 320).forEach((got, k) => assert.ok(Math.abs(got - [179, 86, 226, 133][k]) <= 3, `${k}: ${got}`));
  assert.deepEqual(made(turned, { area: "20,40 100x200", plan: true }).gif.shows, [20, 40, 100, 200]);
});

test("the part in which things change is counted in the video's pixels, within its picture, and named where a view of it is larger", () => {
  // A square that goes round in the middle of 320x180, and one in a corner of a
  // picture with bars over and under it.
  const box = (x, y, w, h, W, H, bars = 0) => (i, luma) => {
    luma.fill(16);
    luma.fill(90, bars * W, (H - bars) * W);
    const at = [x + (i * 37) % (w - 10), y + (i * 23) % (h - 10)];
    for (let r = at[1]; r < at[1] + 10; r++) luma.fill(230, r * W + at[0], r * W + at[0] + 10);
  };
  const film = (name, W, H, paint) => paintedVideo(path.join(dir, name), { width: W, height: H, rate: "10", n: 30, paint });
  const said = (r) => /Nearly all that changes is in [^.]*\.[^.]*\./.exec(r.text());
  // A README shows a small recording as large as it is: a part of it is no larger.
  const small = made(film("box-small.mp4", 640, 360, box(200, 120, 160, 100, 640, 360)));
  const [x, y, w, h] = small.gif.changes;
  assert.ok(x > 150 && x <= 200 && y > 80 && y <= 120 && x + w >= 352 && y + h >= 210 && w < 260 && h < 200, String(small.gif.changes));
  assert.equal(said(small), null, small.text());
  // One of 1920 pixels is shrunk there, and the part is not.
  const large = made(film("box-large.mp4", 1920, 1080, box(600, 300, 500, 400, 1920, 1080)), { plan: true });
  assert.match(String(said(large)), /^Nearly all that changes is in \d+,\d+ \d+x\d+ of the video's 1920x1080\. Give that, or what belongs to it, as --area for a larger view of it\.$/);
  // Within the bars.
  const barred = made(film("box-bars.mp4", 640, 480, box(20, 110, 600, 250, 640, 480, 106)), { plan: true });
  assert.deepEqual(barred.gif.shows, [0, 106, 640, 268]);
  assert.deepEqual(barred.gif.changes, barred.gif.shows, "all of the picture, and none of the bars");
  assert.match(barred.text(), /- What changes is spread over most of the picture, so look\.png has no frame round it\./);
  // A phone's screen stays whole.
  const phone = made(film("box-phone.mp4", 720, 1440, box(100, 200, 500, 900, 720, 1440)), { plan: true });
  assert.ok(phone.gif.changes[2] < 700, String(phone.gif.changes));
  assert.equal(said(phone), null);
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
    [{ for: "gif" }, "--for does not know gif: readme makes a GIF for a README on GitHub, and --mb 10 without --for makes the video itself fit an issue there"],
    [{ for: "github" }, "--for does not know github: readme makes a GIF for a README on GitHub, and --mb 10 without --for makes the video itself fit an issue there"],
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
    [{ close: 0.5 }, "--close is not for the GIF --for readme makes: it has no windows that move: --area gives the part of the picture it shows"],
    [{ steady: 2 }, "--steady is not for the GIF --for readme makes: it has no windows that move: --area gives the part of the picture it shows"],
    [{ pad: "brand" }, "--pad is not for the GIF --for readme makes: it keeps the picture's own shape, or that of the part --area gives"],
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
  // One that lacks its last byte alone shows all of its pictures.
  const open = check(other("open.gif", (b) => b.subarray(0, b.length - 1)));
  assert.deepEqual([open.status, open.rows], [0, [["readme", true, ["warn file: ends without its closing byte: the 20 pictures in it are whole, and more may be missing"]]]]);
  // And one with nothing between its head and its end shows none.
  const first = bytes.indexOf(Buffer.from([0x21, 0xf9, 4]));
  const empty = check(other("empty.gif", (b) => Buffer.concat([b.subarray(0, first), Buffer.from([0x3b])])));
  assert.deepEqual([empty.status, empty.rows], [1, [["readme", false, ["fail file: none in it"]]]]);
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
  assert.match(cut.text(), /- It ends at 52\.00 s of the video, where another screen begins: a GIF for a README lasts a minute at most, and all of it would be 80\.00 s\./);
  // The part of it that is asked for by its seconds, and all of it.
  assert.equal(made(long, { seconds: 20 }).gif.lasts, 20);
  const whole = made(long, { "no-trim": true });
  assert.deepEqual([whole.gif.lasts, whole.gif.ends], [80, null]);
  const longer = paintedVideo(path.join(dir, "longer.mp4"), { rate: "5", n: 950, paint });
  assert.equal(refused(longer, { "no-trim": true }), "The GIF would last 190.00 s, and --no-trim keeps one of up to 180 s: give a shorter part with --from and --to");
  // A plan of it goes on, as it is there to choose the part by.
  const plan = made(longer, { "no-trim": true, plan: true });
  assert.deepEqual([plan.gif.lasts, plan.gif.ends], [190, null]);
  assert.match(plan.text(), /- That is longer than the 180 s --no-trim keeps: give a shorter part with --from and --to\./);
  assert.equal(made(longer, { "no-trim": true, seconds: 100, plan: true }).gif.lasts, 100);
  assert.equal(refused(longer, { "no-trim": true, seconds: 190 }), "--seconds takes at most 180 for a GIF");
  // Nothing changes at once in one that ends in the middle of what goes on.
  const goes = made(longer, { from: 60, plan: true });
  assert.match(goes.text(), /- It will end at 118\.\d\d s of the video: a GIF for a README lasts a minute at most, no other screen begins shortly before, and all of it would be 130\.00 s\. Give the part to show with --from and --to\./);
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

test("look.png is the fullest of the GIF's pictures, not an empty screen that stands longest, and FORMATS.md says its second", () => {
  // Two seconds of nothing, a page of thin lines, and nothing again.
  const film = paintedVideo(path.join(dir, "fullest.mp4"), { rate: "10", n: 60, paint: (i, y) => {
    y.fill(40);
    if (i >= 25 && i < 40) for (let r = 20; r < 160; r += 6) for (let x = 20; x < 300; x += 8) y.fill(220, r * 320 + x, r * 320 + x + 4);
    else y.fill(200, 90 * 320 + 40 + i, 90 * 320 + 44 + i);
  } });
  const { out, gif, text } = made(film);
  assert.ok(gif.fullest >= 2.4 && gif.fullest <= 4, String(gif.fullest));
  assert.match(text(), new RegExp(`at look\\.png, the one at ${gif.fullest.toFixed(1)} s, the fullest of them, as large as a README has it on an ordinary screen: its letters have to be read there\\.`));
  const px = spawnSync("ffmpeg", ["-v", "error", "-i", path.join(out, "look.png"), "-vf", "format=gray", "-f", "rawvideo", "-"], { maxBuffer: 1 << 26 }).stdout;
  assert.equal(px.length, 320 * 180);
  assert.ok(px.filter((v) => v > 150).length > 2500, "the page of lines");
});

test("one color for all of its time is one picture that stands so long, and a single frame is no recording", () => {
  const { files: [f], gif } = made(drawn("color.mp4", "color=c=0x336699:s=320x180:r=25:d=3"));
  assert.deepEqual([f.pictures, f.seconds, gif.changes, gif.stills], [1, 3, null, [{ from: 0, to: 3 }]]);
  assert.match(refused(drawn("one-frame.mp4", "testsrc=s=320x180:r=25:d=1", ["-frames:v", "1"])), /is a still picture or shorter than a quarter of a second/);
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
  // From a second of its picture on, and up to one its sound alone reaches.
  assert.deepEqual([made(longer, { from: 0.5 }).files[0].seconds, made(longer, { from: 0.5, plan: true }).gif.lasts], [2.48, 1.5]);
  const reaching = made(longer, { from: 1, to: 4, plan: true });
  assert.deepEqual([made(longer, { from: 1, to: 4 }).files[0].seconds, reaching.gif.lasts], [1.96, 1]);
  // That the picture ends before the file does is told, of a part that reaches past it too.
  for (const { notes } of [made(longer, { plan: true }), reaching]) assert.match(notes.join(" "), /The last frame of sound-longer\.mp4 is at 1\.96 s, though the file states 5\.\d\d s: there is no picture after it\./);
  assert.doesNotMatch(made(piped, { from: 0.5, plan: true }).notes.join(" "), /The last frame of/);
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
  // Its seconds are the most it may have only where a minute is more.
  const length = (more) => runParams({ video: film, for: "readme", "dry-run": true, out, ...more }).stdout.split("\n")[1];
  assert.match(length({ seconds: 20 }), /at most 20 s$/);
  assert.match(length({ seconds: 90 }), /cut to a minute$/);
  assert.match(length({ seconds: 90, "no-trim": true }), /at most 90 s$/);
  assert.match(length({ "no-trim": true }), /up to 3 minutes$/);
  assert.match(text.stdout, /^reframekit would make a GIF of .*twoShots\.mp4 in .*gif-dry \(readme\.gif, sheet\.png, look\.png, formats\.json and FORMATS\.md\):\n {2}its whole picture, at most 5 MB, cut to a minute\n/);
  assert.equal(fs.existsSync(out), false);
});

test("a film of a minute is a GIF of all of it, though its frames make it a little longer", () => {
  // 1800 frames of 29.97 a second take 60.06 s.
  const { gif } = made(drawn("minute.mp4", "testsrc2=s=320x180:r=30000/1001", ["-frames:v", "1800"]), { plan: true });
  assert.ok(gif.ends === null && Math.abs(gif.lasts - 60.06) < 0.01, JSON.stringify([gif.lasts, gif.ends]));
  // A second more is cut.
  const { gif: longer } = made(drawn("minute-more.mp4", "testsrc2=s=320x180:r=10", ["-t", "61.2"]), { plan: true });
  assert.ok(longer.lasts <= 59 && longer.whole === 61.2, JSON.stringify([longer.lasts, longer.whole]));
});

test("a recording that holds less than it states is told of by what it holds, and its waits end there", () => {
  // Cut off in the middle: it moves for two seconds and stands from then on.
  const whole = path.join(dir, "whole.mkv");
  ffmpeg(["-i", paintedVideo(path.join(dir, "whole.mp4"), { rate: "10", n: 100, paint: (i, y) => {
    y.fill(60);
    const at = 10 * Math.min(i, 20);
    for (let r = 60; r < 90; r++) y.fill(230, r * 320 + at, r * 320 + at + 30);
  } }), "-c", "copy", whole]);
  const times = packetTimes(whole);
  const cut = path.join(dir, "cut.mkv");
  fs.writeFileSync(cut, fs.readFileSync(whole).subarray(0, times.find(([t]) => t >= 6)[1]));
  const { gif, notes, files: [f], text } = made(cut);
  assert.ok(gif.whole > 5.5 && gif.whole < 6.3, String(gif.whole));
  assert.ok(Math.abs(f.seconds - gif.lasts) <= 1, `${f.seconds} and ${gif.lasts}`);
  assert.ok(gif.stills.length === 1 && Math.abs(gif.stills[0].to - gif.whole) < 0.01, JSON.stringify(gif.stills));
  assert.match(notes.join(" "), /The last frame of cut\.mkv is at \d\.\d\d s, though the file states 10\.\d\d s: there is no picture after it\./);
  assert.match(text(), /The last frame of cut\.mkv/);
  // So is a part of it that reaches past that, and none that ends before.
  const says = /The last frame of cut\.mkv is at \d\.\d\d s, though the file states 10\.\d\d s: there is no picture after it\./;
  for (const [more, found] of [[{ from: 1 }, true], [{ from: 1, to: 9 }, true], [{ from: 1, to: 4 }, false]]) assert.equal(says.test(made(cut, { ...more, plan: true }).notes.join(" ")), found, JSON.stringify(more));
  // The whole one says nothing of the kind.
  assert.deepEqual(made(whole, { plan: true }).notes, []);
});

test("a video whose frames go on past the length its file states for them is planned and made to the last of them", () => {
  const film = goesOn(path.join(dir, "goes-on.mp4"), 9);
  for (const [from, more] of [[0, {}], [1, { from: 1 }], [1, { from: 1, to: 8 }]]) {
    const { gif, notes } = made(film, { ...more, plan: true });
    assert.ok(Math.abs(gif.whole - (7.04 - from)) < 0.011, JSON.stringify([more, gif.whole]));
    assert.match(notes.join(" "), /The last frame of goes-on\.mp4 is at 7\.00 s, though the file states 9\.\d\d s: there is no picture after it\./);
    assert.ok(gif.stills.length === 1 && Math.abs(gif.stills[0].from - 4) < 0.06 && gif.stills[0].to > 6.6, JSON.stringify(gif.stills));
  }
  // Which leaves out a second of one that stands.
  const { gif, file, files: [f] } = made(film, { skip: "2.5-3.5" });
  assert.ok(Math.abs(gif.lasts - 6.04) < 0.011 && Math.abs(f.seconds - (made(film).files[0].seconds - 1)) < 0.051, JSON.stringify([gif.lasts, f.seconds]));
  assert.deepEqual([...new Set(numbersShown(file, 4))], [...range(0, 50), 100, 175]);
  // The file is no longer than the picture it states, or than a sound that ends before the last frames.
  for (const sound of [0, 5]) {
    const film = goesOn(path.join(dir, `goes-on-${sound}.mp4`), sound);
    const { gif, notes } = made(film, { plan: true });
    assert.ok(Math.abs(gif.whole - 7.04) < 0.011 && gif.stills.length === 1 && gif.stills[0].to > 6.6, JSON.stringify([sound, gif.whole, gif.stills]));
    assert.doesNotMatch(notes.join(" "), /there is no picture after it/);
    const part = made(film, { from: 1, skip: "5-5.5" });
    assert.ok(Math.abs(part.gif.lasts - 5.54) < 0.011, String(part.gif.lasts));
    assert.equal(numbersShown(part.file, 4).at(-1), 175);
  }
});

test("a GIF ends where its video does though a frame's time lies past that, as one that went wrong", { skip: process.platform === "win32" && "a script is no program there" }, () => {
  // To this ffmpeg the packets of a file are not to be listed, so the video is as long
  // as it states.
  const film = goesOn(path.join(dir, "goes-wrong.mp4"));
  const program = path.join(dir, "lists-nothing");
  fs.writeFileSync(program, `#!/bin/sh\ncase "$*" in *framecrc*) exit 1 ;; esac\nexec "${process.env.FFMPEG_PATH || "ffmpeg"}" "$@"\n`, { mode: 0o755 });
  const out = outDir("gif-goes-wrong");
  const r = runParams({ video: film, for: "readme", json: true, out }, { env: { ...process.env, FFMPEG_PATH: program } });
  assert.equal(r.status, 0, r.stderr);
  const { gif, files } = JSON.parse(r.stdout);
  assert.deepEqual([gif.lasts, gif.moments.at(-1)], [2.08, 2.04]);
  assert.ok(files[0].seconds < 3.05, String(files[0].seconds));
  assert.deepEqual([...new Set(numbersShown(path.join(out, "readme.gif"), 4))], range(0, 50));
});

test("--skip leaves out every frame of its stretch and no other, wherever the GIF's places fall", () => {
  for (const rate of [24, 30]) {
    const film = paintedVideo(path.join(dir, `skipped-${rate}.mp4`), { rate: String(rate), n: 5 * rate, paint: numbered });
    // From one frame's own second to another's, as formats.json gives those of the shots, and to the end.
    const at = (i) => Math.round((1000 * i) / rate) / 1000;
    for (const [first, next] of [[41, 57], [53, 5 * rate], [62, 5 * rate], [71, 80]]) for (const more of [{}, { from: 0.4 }, { fps: 10 }]) {
      const { file, files: [f] } = made(film, { skip: `${at(first)}-${next === 5 * rate ? 9 : at(next)}`, ...more });
      const seen = numbersShown(file, Math.round(100 / f.fps));
      assert.deepEqual(seen.filter((i) => i >= first && i < next), [], JSON.stringify([rate, first, next, more]));
      // The frames beside it are there, but for those a slower GIF has no place for.
      const near = Math.ceil(rate / f.fps);
      assert.ok(seen.some((i) => i < first && i >= first - near) && (next === 5 * rate || seen.some((i) => i >= next && i < next + near)), JSON.stringify([rate, first, next, more, seen]));
    }
  }
});

test("the last picture of a recording is the GIF's, however short it stands and however few frames a second the GIF has", () => {
  const film = paintedVideo(path.join(dir, "at-last.mp4"), { rate: "30", n: 183, paint: numbered });
  for (const fps of [5, 8, 10, 25]) for (const more of [{}, { from: 1 }, { waits: 1 }, { from: 0.5, to: 5 }]) {
    const last = more.to ? 30 * more.to - 1 : 182;
    const { file, gif, files: [f] } = made(film, { ...more, fps });
    assert.equal(numbersShown(file, 1).at(-1), last, JSON.stringify([fps, more, f.fps]));
    assert.ok(gif.moments.every((t) => t !== null && t < (more.to ?? 6.1)), JSON.stringify(gif.moments));
  }
  // At the video's own rate a part can take a place more than it lasts for it.
  const part = made(paintedVideo(path.join(dir, "at-last-25.mp4"), { rate: "25", n: 150, paint: numbered }), { from: 0.5, to: 5.01 });
  assert.deepEqual([numbersShown(part.file, 4).at(-1), part.gif.moments.at(-1)], [125, 5]);
  // But not one that --skip leaves out, nor one behind the seconds asked for.
  assert.equal(numbersShown(made(film, { fps: 8, skip: "6-6.1" }).file, 1).at(-1), 179);
  assert.ok(numbersShown(made(film, { fps: 8, seconds: 4 }).file, 1).at(-1) < 121);
  assert.equal(numbersShown(made(film, { fps: 8, seconds: 6.1 }).file, 1).at(-1), 182);
  // A part that lasts as long as a GIF is cut to is not cut.
  const minute = paintedVideo(path.join(dir, "at-last-60s.mp4"), { width: 160, height: 90, rate: "10", n: 600, paint: (i, y) => y.fill(i < 599 ? 40 + (i % 50) : 235) });
  const { file, gif } = made(minute, { from: 1, to: 60, fps: 5 });
  assert.deepEqual([gif.lasts, gif.ends], [59, null]);
  assert.ok(shownBy(file, { delay: 20, width: 16, height: 9 }).at(-1).every((x) => x > 225), "the last picture is not the last frame");
});

test("the GIF's clock and the video's agree on both sides of what is left out", () => {
  const { on, back } = clockOf([{ from: 3, to: 5 }, { from: 6, to: 6.5 }], 1);
  assert.deepEqual([1, 2.96, 3, 4, 5, 5.5, 6, 6.5, 8].map((t) => Math.round(100 * on(t)) / 100), [0, 1.96, 2, 2, 2, 2.5, 3, 3, 4.5]);
  // The picture that stands at 2 s is the first one behind the gap, as the one at 3 s of the video is left out.
  assert.deepEqual([0, 1.96, 2, 2.5, 3, 4.5].map((s) => Math.round(100 * back(s)) / 100), [1, 2.96, 5, 5.5, 6.5, 8]);
});

test("the seconds sheet.png gives are those of the video's frames its pictures show, behind thirty stretches left out at five frames a second too", () => {
  const film = paintedVideo(path.join(dir, "many.mp4"), { rate: "10", n: 400, paint: numbered });
  const skip = range(0, 30).map((k) => `${(1 + 1.2 * k).toFixed(2)}-${(1.37 + 1.2 * k).toFixed(2)}`).join(",");
  const { gif, file } = made(film, { fps: 5, skip }, "thirty");
  const shown = new Set(numbersShown(file, 20));
  assert.ok(gif.moments.length > 15 && gif.moments.every((t) => Math.abs(10 * t - Math.round(10 * t)) < 0.02 && shown.has(Math.round(10 * t))), `${gif.moments} of ${[...shown]}`);
});

test("sheet.png and look.png of a finished GIF show its own pictures, in their colors", () => {
  // Three grounds, two seconds each.
  const grounds = [[60, 128, 128], [150, 90, 170], [210, 160, 100]];
  const film = paintedVideo(path.join(dir, "grounds.mp4"), { rate: "10", n: 60, paint: (i, y, u, v) => {
    const [a, b, c] = grounds[Math.floor(i / 20)];
    y.fill(a);
    u.fill(b);
    v.fill(c);
    for (let r = 40; r < 60; r++) y.fill(16, r * 320 + (i % 60), r * 320 + (i % 60) + 20);
  } });
  const { out, file } = made(film);
  const read = (name) => spawnSync("ffmpeg", ["-v", "error", "-i", path.join(out, name), "-vf", "format=rgb24", "-f", "rawvideo", "-"], { maxBuffer: 1 << 28 }).stdout;
  const own = shownBy(file, { delay: 10, width: 320, height: 180 });
  const wanted = [10, 30, 50].map((k) => [...own[k].subarray(3 * (150 * 320 + 200), 3 * (150 * 320 + 200) + 3)]);
  // How much of a page is one of the three, to two levels.
  const share = (px, color) => {
    let n = 0;
    for (let i = 0; i < px.length; i += 3) if (color.every((v, c) => Math.abs(v - px[i + c]) <= 2)) n++;
    return n / (px.length / 3);
  };
  const [sheet, look] = [read("sheet.png"), read("look.png")];
  for (const color of wanted) assert.ok(share(sheet, color) > 0.05, `${color}: ${share(sheet, color)} of sheet.png`);
  assert.ok(Math.max(...wanted.map((color) => share(look, color))) > 0.8, String(wanted.map((color) => share(look, color))));
});

test("FORMATS.md says how to change the GIF, and that another part goes into a folder of its own where one was named", () => {
  const film = fixture("twoShots");
  const cwd = outDir("gif-change");
  fs.mkdirSync(cwd);
  const text = (more, folder) => {
    const r = runParams({ video: film, for: "readme", json: true, from: 0, to: 1, ...more }, { cwd });
    assert.equal(r.status, 0, r.stderr);
    return fs.readFileSync(path.join(cwd, folder, "FORMATS.md"), "utf8");
  };
  assert.match(text({ out: "mine" }, "mine"), /A GIF of another part goes into a folder of its own, another "out"\./);
  assert.doesNotMatch(text({}, "reframekit-gif-twoshots-0s-1s"), /another "out"/);
});

test("a GIF that ends where another screen begins shows none of it and names what is in it alone, by the video's own seconds", () => {
  const fill = (y, x, r, w, h, v) => { for (let q = r; q < r + h; q++) y.fill(v, q * 320 + x, q * 320 + x + w); };
  // The first ends at 67.7 s, a minute in all once the wait from 20 to 30 s is a
  // second long: a box that goes on to the right at its top left. On the second,
  // which waits too, one goes on at its bottom right.
  const film = paintedVideo(path.join(dir, "two-screens.mp4"), { rate: "10", n: 850, paint: (i, y) => {
    const s = Math.floor(i / 10);
    y.fill(i < 677 ? 60 : 180);
    if (i < 677) fill(y, 10 + 2 * (s < 20 ? s : s < 30 ? 20 : s - 9), 20, 24, 24, 200);
    else if (s >= 79 || s < 71) fill(y, 200 + 6 * (s % 10), 100, 24, 24, 40);
  } });
  const waits = ({ gif }) => gif.stills.map((w) => [Math.round(w.from), Math.round(w.to)]);
  const plan = made(film, { waits: 1, plan: true });
  assert.deepEqual(waits(plan), [[20, 30], [71, 79]]);
  const minute = made(film, { waits: 1 });
  assert.deepEqual(waits(minute), [[20, 30]]);
  assert.deepEqual([minute.gif.ends.at, minute.gif.ends.before], [67.6, 67.7]);
  assert.match(minute.text(), /It ends at 67\.60 s of the video, where another screen begins at 67\.70 s:/);
  assert.deepEqual(minute.gif.changes, [8, 18, 144, 28]);
  // At 20 frames a second a place stands before the frame it shows.
  const short = paintedVideo(path.join(dir, "ends-between.mp4"), { rate: "25", n: 350, paint: (i, y) => {
    y.fill(i < 228 ? 60 : 180);
    fill(y, 10 + 4 * Math.floor(i / 10), 20, 24, 24, 120);
  } });
  const ten = made(short, { seconds: 10, fps: 20 });
  assert.equal(ten.gif.ends.at, 9.12);
  const shown = shownBy(ten.file, { delay: 5, width: 320, height: 180 }).map((px) => px[3 * (170 * 320 + 5)]);
  assert.ok(shown.length > 180 && Math.max(...shown) < 70, `${shown.length} pictures, up to ${Math.max(...shown)}`);
  assert.ok(ten.gif.changes[3] < 60, `the box of what changes in it: ${ten.gif.changes}`);
});

test("the pictures of sheet.png are of what the GIF shows, whatever happens in a stretch that --skip leaves out", () => {
  // A box goes on each half second. From 10 to 30 s the whole screen changes with it.
  const film = paintedVideo(path.join(dir, "busy-middle.mp4"), { rate: "10", n: 400, paint: (i, y) => {
    const s = Math.floor(i / 5);
    const busy = i >= 100 && i < 300;
    y.fill(busy ? 60 + 60 * (s % 3) : 60);
    for (let r = 20; r < 44; r++) y.fill(230, r * 320 + 10 + 3 * s, r * 320 + 34 + 3 * s);
  } });
  const { gif } = made(film, { skip: "10-30" });
  assert.ok(gif.moments.length > 15, JSON.stringify(gif.moments));
});
