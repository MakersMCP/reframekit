"use strict";

// A part of a video, by --from and --to: its two clocks, the frames and the
// sound each file begins and ends with in the kinds of file a video comes in,
// what of the video is read for it, the crop.json of a whole video rendered as
// several clips, the folders, and points of focus given before it.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");
const { askedPart, partWanted, partIn, partName, partWords, clockTime, onFilesClock, cropOfPart } = require("../skills/reframekit/scripts/lib/part");
const { windowPath } = require("../skills/reframekit/scripts/lib/plan");
const { defaultOut } = require("../skills/reframekit/scripts/lib/folder");
const { fixture, paintedVideo, recording, numbered, numbersOf, ffmpeg, probe, cli, outDir, runParams, knows, dir } = require("./helpers");

// Twenty four seconds at 30 frames a second in four shots, cut at 6, 12 and
// 18 s. Each frame has its number along the top, in ten cells of two shades,
// and one a second long tone and a white square in the corner fall together at
// 5, 10, 15 and 20 s, over a low tone all through. A disc goes to and fro.
const FPS = 30;
const LENGTH = 24;
const CELL = 24;
const disc = (t) => ({ x: 160 + 100 * Math.sin(t / 2), y: 110, r: 14 });
function paint(i, y, u, v) {
  const t = i / FPS;
  const shot = Math.floor(t / 6);
  y.fill([70, 110, 50, 90][shot]);
  u.fill([110, 150, 128, 100][shot]);
  v.fill([128, 110, 150, 140][shot]);
  const box = (left, top, w, h, value) => {
    for (let row = top; row < top + h; row++) y.fill(value, row * 320 + left, row * 320 + left + w);
  };
  for (let bit = 0; bit < 10; bit++) box(bit * CELL, 0, CELL, 24, (i >> bit) & 1 ? 235 : 16);
  if (i && i % 150 === 0) box(280, 0, 40, 40, 235);
  const { x, y: middle, r } = disc(t);
  for (let row = -r; row <= r; row++) {
    const half = Math.round(Math.sqrt(r * r - row * row));
    box(Math.round(x) - half, middle + row, 2 * half, 1, 220);
  }
}
const TONES = ["-f", "lavfi", "-i", `aevalsrc='0.1*sin(2*PI*200*t)+0.6*sin(2*PI*1000*t)*gt(t,1)*lt(mod(t,5),0.03)':s=48000:d=${LENGTH}`];
const talk = () => fixture("talk", { name: "part", make: (file) => paintedVideo(file, { n: LENGTH * FPS, paint, input: TONES, output: ["-c:a", "aac", "-b:a", "128k"] }) });
const other = (name, ext, args, source = talk) => fixture(name, { name: "part", ext, make: (file) => ffmpeg([...args(source()), file]) });

// The number, and whether the white square is there, of every frame of a file
// that shows the whole picture.
function framesOf(file) {
  const r = spawnSync("ffmpeg", ["-v", "error", "-i", file, "-map", "0:v:0", "-vf", "scale=320:180:flags=area,format=gray", knows("-fps_mode") ? "-fps_mode" : "-vsync", "passthrough", "-f", "rawvideo", "-"], { maxBuffer: 1 << 28 });
  assert.equal(r.status, 0, String(r.stderr));
  const size = 320 * 180;
  return Array.from({ length: r.stdout.length / size }, (_, i) => {
    const at = (x, y) => r.stdout[i * size + y * 320 + x];
    let number = 0;
    for (let bit = 0; bit < 10; bit++) if (at(bit * CELL + CELL / 2, 12) > 126) number |= 1 << bit;
    return { number, flash: at(300, 32) > 180, light: at(10, 170) };
  });
}
// When each frame of a video is shown, from its beginning. Asked for as JSON:
// ffprobe 4.4's plain lines have an empty one after a frame that carries the
// encoder's note.
function shownAt(file) {
  const said = (what) => JSON.parse(spawnSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", what, "-of", "json", file], { encoding: "utf8", maxBuffer: 1 << 28 }).stdout);
  const start = Number(said("format=start_time").format.start_time);
  return said("frame=best_effort_timestamp_time").frames.map((f) => Number(f.best_effort_timestamp_time) - start);
}
const samplesOf = (file) => {
  const { stdout } = spawnSync("ffmpeg", ["-v", "error", "-i", file, "-map", "0:a:0", "-ac", "1", "-ar", "48000", "-f", "f32le", "-"], { maxBuffer: 1 << 28 });
  return new Float32Array(stdout.buffer.slice(stdout.byteOffset, stdout.byteOffset + stdout.length));
};
// The seconds the loud tones of a file begin at.
function tonesIn(file) {
  const loud = [];
  let last = -Infinity;
  samplesOf(file).forEach((s, i) => {
    if (Math.abs(s) <= 0.35) return;
    if (i - last > 24_000) loud.push(i / 48_000);
    last = i;
  });
  return loud;
}
const said = (r) => assert.equal(r.status, 0, r.stderr) || r.stdout;
const words = (r) => (r.stderr || r.stdout).split("\n")[0];
const read = (folder, name) => JSON.parse(fs.readFileSync(path.join(folder, name), "utf8"));

// ─── before any work ───────────────────────────────────────────────────────

test("--from and --to take seconds and times as a player shows them, each alone too, and a part that ends before it begins or lasts under half a second is refused before the video is read, in words that name both times", () => {
  const none = path.join(dir, "not-read.mp4");
  fs.writeFileSync(none, "no video");
  const dry = (...args) => JSON.parse(cli([none, "--dry-run", "--json", ...args]).stdout);
  const part = (d) => [d.from, d.to];
  assert.deepEqual(part(dry("--from", "20", "--to", "1:02:05.5")), [20, 3725.5]);
  assert.deepEqual(part(dry("--from", "0:20")), [20, null]);
  assert.deepEqual(part(dry("--to", "20.5")), [0, 20.5]);
  assert.ok(!("from" in dry()));
  assert.deepEqual(part(JSON.parse(runParams({ video: none, from: 20, to: "0:21", "dry-run": true, json: true }).stdout)), [20, 21]);
  const refused = (...args) => words(cli([none, ...args]));
  assert.match(refused("--from", "25", "--to", "20"), /--to is 20\.00 s and --from 25\.00 s/);
  assert.match(refused("--from", "1:15", "--to", "75"), /--to is 75\.00 s \(1:15\) and --from 75\.00 s \(1:15\)/);
  assert.match(refused("--from", "25", "--to", "25.4"), /the part from 25\.00 s to 25\.40 s lasts 0\.4 s, and a part lasts 0\.5 s at least/);
  assert.match(refused("--to", "0"), /--to is 0\.00 s, where the video begins/);
  assert.match(refused("--from", "soon"), /--from takes a time such as 30, 30\.5s or 1:05, not soon/);
  assert.match(words(cli(["check", none, "--from", "3"])), /--from is not a check option/);
  assert.deepEqual(askedPart({ from: 1, to: 1.5 }), { from: 1, to: 1.5 });
});

test("a time is written as a player shows it, and the folder's name holds the part in letters every system takes", () => {
  assert.deepEqual([0, 20, 65.5, 750, 3725.5].map(clockTime), ["0:00", "0:20", "1:05.5", "12:30", "1:02:05.5"]);
  assert.equal(partWords({ from: 20, to: 795 }), "the part from 20.00 s to 795.00 s (13:15)");
  assert.equal(defaultOut("talks/talk.mp4", { from: 750, to: 795 }), "reframekit-talk-12m30s-13m15s");
  assert.deepEqual([{ from: 0, to: 20.5 }, { from: 60, to: null }, { from: null, to: 7205 }].map(partName), ["0s-20.5s", "1m-end", "0s-2h5s"]);
  assert.equal(defaultOut("talk.mp4"), "reframekit-talk");
});

test("a part that begins at or past the video's end is refused with its length, one that ends past it ends with it and a note says so, and one that comes to the whole video is no part", () => {
  assert.throws(() => partIn({ from: 24, to: null }, 24), /--from is 24\.00 s, at or past the end of the video, which is 24\.00 s long/);
  assert.throws(() => partIn({ from: 23.8, to: null }, 24), /lasts 0\.2 s/);
  const past = partIn({ from: 20, to: 90 }, 24);
  assert.deepEqual(past.part, { from: 20, to: 24 });
  assert.match(past.notes[0], /--to is 90\.00 s \(1:30\), past the end of the video, so the part ends with the video, at 24\.00 s/);
  assert.equal(partIn({ from: 0, to: 24 }, 24).part, null);
  const r = cli([talk(), "--from", "0:24", "--plan", "--out", outDir("late")]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /at or past the end of the video, which is 24\.0\d s long/);
  assert.ok(!fs.existsSync(outDir("late")));
});

// ─── the frames and the sound of the files ─────────────────────────────────

const KINDS = {
  "an MP4": talk,
  "an MP4 cut out of another without encoding, so with an edit list": () => other("cut", "mp4", (file) => ["-ss", "3.4", "-i", file, "-c", "copy"]),
  "a Matroska file that starts at 7 s": () => other("late", "mkv", (file) => ["-itsoffset", "7", "-i", file, "-c", "copy", "-copyts"]),
  "a WebM": () => other("web", "webm", (file) => ["-i", file, "-c:v", "libvpx", "-deadline", "realtime", "-cpu-used", "8", "-b:v", "2M", "-c:a", "libopus"]),
  "an MPEG-TS": () => other("stream", "ts", (file) => ["-i", file, "-c", "copy"]),
  "an MP4 with one key frame": () => other("onekey", "mp4", (file) => ["-i", file, "-c:v", "libx264", "-preset", "veryfast", "-g", "9999", "-keyint_min", "9999", "-sc_threshold", "0", "-c:a", "copy"]),
  "a phone's, whose frames come at uneven times": () => other("uneven", "mp4", (file) => ["-i", file, "-vf", "select='not(eq(mod(n,17),5))',setpts='(PTS*TB+0.004*sin(N*1.7))/TB'", ...(knows("-fps_mode") ? ["-fps_mode", "vfr"] : ["-vsync", "vfr"]), "-video_track_timescale", "90000", "-c:v", "libx264", "-preset", "veryfast", "-g", "60", "-c:a", "copy"]),
};

for (const [kind, make] of Object.entries(KINDS)) {
  test(`the file of a part of ${kind} begins with the frame a player shows at --from, ends with the one before --to, and its tones fall on their flashes`, () => {
    const file = make();
    const [from, to] = [8.34, 16.71];
    const out = outDir(`edges-${path.basename(file)}`);
    said(cli([file, "--from", String(from), "--to", String(to), "--mode", "fit", "--for", "square", "--out", out]));
    const made = path.join(out, "square.mp4");
    const own = framesOf(file);
    const at = shownAt(file);
    assert.equal(own.length, at.length);
    const frames = framesOf(made);
    assert.equal(frames[0].number, own[at.findLastIndex((t) => t <= from + 0.006)].number, "the first frame");
    assert.equal(frames[frames.length - 1].number, own[at.findLastIndex((t) => t < to - 0.006)].number, "the last frame");
    assert.ok(Math.abs(probe(made).duration - (to - from)) < 2 / FPS, `it lasts ${probe(made).duration} s`);
    // As far apart as they are in the video itself, to a frame.
    const flashes = (list) => list.map((f, i) => (f.flash && !(i && list[i - 1].flash) ? i : -1)).filter((i) => i >= 0);
    const there = flashes(frames).map((i) => i / FPS);
    const tones = tonesIn(made);
    assert.ok(there.length >= 1 && tones.length === there.length, `${there.length} flashes, ${tones.length} tones`);
    there.forEach((t, i) => assert.ok(Math.abs(t - tones[i]) < 1.3 / FPS, `a flash at ${t.toFixed(3)} s, its tone at ${tones[i].toFixed(3)} s`));
  });
}

test("where the sound begins later than the picture a part has it where the video has it", () => {
  const file = other("soundlate", "mp4", (source) => ["-i", source, "-itsoffset", "1.3", "-i", source, "-map", "0:v", "-map", "1:a", "-c", "copy", "-t", "24"]);
  const out = outDir("soundlate");
  said(cli([file, "--from", "8", "--to", "13", "--mode", "fit", "--for", "square", "--out", out]));
  const [tone] = tonesIn(path.join(out, "square.mp4"));
  assert.ok(Math.abs(tone - 3.3) < 0.03, `the tone of 10 s, 1.3 s late, is at ${tone}`);
});

// Such a part ended with "has no frame ffmpeg could decode", as a broken file does.
test("a part that ends before the picture begins, in a video whose sound comes first, is refused with the second the picture begins at", () => {
  for (const ext of ["mp4", "mkv"]) {
    const file = other("late-picture", ext, (source) => ["-itsoffset", "3", "-i", source, "-i", source, "-map", "0:v", "-map", "1:a", "-t", "12", "-c", "copy"]);
    for (const [part, words] of [[["--to", "2"], "0.00 s to 2.00 s"], [["--from", "1", "--to", "2.9"], "1.00 s to 2.90 s"]]) {
      const out = outDir(`late-picture-${ext}`);
      const r = cli([file, ...part, "--plan", "--for", "square", "--out", out]);
      assert.equal(r.status, 1, r.stdout);
      assert.match(r.stderr, new RegExp(`the part from ${words} has no picture: the video's begins at 3\\.0\\d s, with sound alone before it\\. Give a part that reaches past that\n`), r.stderr);
      assert.ok(!fs.existsSync(out));
    }
    // One that reaches past it begins with the frame the picture begins with.
    const out = outDir(`late-reached-${ext}`);
    said(cli([file, "--from", "2", "--to", "4", "--mode", "fit", "--for", "square", "--out", out]));
    const frames = framesOf(path.join(out, "square.mp4"));
    assert.equal(frames[0].number, 0);
    assert.equal(frames.at(-1).number, 29);
  }
});

test("a part has its sound in a Matroska file that holds the sound seconds ahead of its picture", () => {
  // Written with the picture three seconds late, then told to show it three
  // seconds earlier: its track's name becomes its CodecDelay (0x56aa), of as
  // many bytes, and the times of the index at its end go with it.
  const file = fixture("ahead", { name: "part", ext: "mkv", make: (made) => {
    ffmpeg(["-itsoffset", "3", "-i", talk(), "-i", talk(), "-map", "0:v", "-map", "1:a", "-c", "copy", "-metadata:s:v", "title=SHIFTING", made]);
    const bytes = fs.readFileSync(made);
    const name = bytes.indexOf("SHIFTING");
    assert.equal(bytes.toString("hex", name - 3, name), "536e88");
    bytes.writeUInt16BE(0x56aa, name - 3);
    bytes.writeBigUInt64BE(3_000_000_000n, name);
    for (let i = bytes.lastIndexOf(Buffer.from("1c53bb6b", "hex")); i < bytes.length - 6; i++) {
      if (bytes[i] !== 0xbb || bytes[i + 2] !== 0xb3) continue;
      const size = bytes[i + 3] & 0x7f;
      bytes.writeUIntBE(Math.max(0, bytes.readUIntBE(i + 4, size) - 3000), i + 4, size);
    }
    fs.writeFileSync(made, bytes);
  } });
  const out = outDir("ahead");
  said(cli([file, "--from", "14", "--to", "17", "--mode", "fit", "--for", "square", "--out", out]));
  const tones = tonesIn(path.join(out, "square.mp4"));
  assert.ok(tones.length === 1 && Math.abs(tones[0] - 1) < 0.03, `the tone of 15 s is at ${tones}`);
});

test("--to cuts the picture without a fade and the sound over a hundredth of a second, at both ends, and an end that is the video's own is left as it is", () => {
  const level = (samples, from, to) => Math.max(...samples.subarray(Math.round(from * 48_000), Math.round(to * 48_000)).map(Math.abs));
  const out = outDir("ends");
  said(cli([talk(), "--from", "7", "--to", "9", "--mode", "fit", "--for", "square", "--out", out]));
  const made = path.join(out, "square.mp4");
  const frames = framesOf(made);
  assert.ok(Math.abs(frames[frames.length - 1].light - frames[0].light) < 4, "the last frame is darker");
  const samples = samplesOf(made);
  const mid = level(samples, 0.9, 1.1);
  assert.ok(mid > 0.05);
  // The AAC encoder's own block of 1024 samples comes first (render.js).
  const begins = 1024 / 48_000;
  assert.ok(level(samples, 0, begins + 0.0005) < 0.2 * mid, "the sound begins inside a wave");
  assert.ok(level(samples, begins + 0.012, begins + 0.025) > 0.8 * mid, "the sound comes in over more than a hundredth of a second");
  assert.ok(level(samples, 1.975, 1.988) > 0.8 * mid, "the sound goes out over more than a hundredth of a second");
  assert.ok(level(samples, 1.9995, 2) < 0.25 * mid, "the sound ends inside a wave");
  const whole = outDir("ends-own");
  said(cli([talk(), "--to", "2", "--mode", "fit", "--for", "square", "--out", whole]));
  assert.equal(framesOf(path.join(whole, "square.mp4"))[0].number, 0);
});

test("one frame that stands through all of a part, as in a recording of a screen, is there for the length of it, and a part without sound in a video that has some makes files without, and says so", () => {
  const still = other("still", "mp4", (source) => ["-i", source, "-vf", "select='lt(t,4)+gt(t,20)'", ...(knows("-fps_mode") ? ["-fps_mode", "vfr"] : ["-vsync", "vfr"]), "-c:v", "libx264", "-preset", "veryfast", "-c:a", "copy"]);
  const out = outDir("still");
  said(cli([still, "--from", "9", "--to", "12", "--mode", "fit", "--for", "square", "--out", out]));
  const frames = framesOf(path.join(out, "square.mp4"));
  assert.equal(frames.length, 90);
  assert.deepEqual([...new Set(frames.map((f) => f.number))], [119]);
  // And up to the next frame, which comes at its own second.
  said(cli([still, "--from", "19", "--to", "21", "--mode", "fit", "--for", "square", "--out", outDir("still-end")]));
  const last = framesOf(path.join(outDir("still-end"), "square.mp4"));
  assert.deepEqual([last[0].number, last[29].number, last[last.length - 1].number], [119, 119, 629]);

  const short = other("short", "mp4", (source) => ["-i", source, "-t", "8", "-i", source, "-map", "0:v", "-map", "1:a", "-c", "copy"]);
  said(cli([short, "--from", "10", "--to", "12", "--for", "square", "--out", outDir("short")]));
  assert.equal(probe(path.join(outDir("short"), "square.mp4")).audio, undefined);
  assert.match(read(outDir("short"), "formats.json").notes.join(" "), /has no sound in the part from 10\.00 s to 12\.00 s, so the files have none/);
});

// The picture for its first eight seconds, the sound for all.
const eight = () => other("eight", "mp4", (source) => ["-t", "8", "-i", source, "-i", source, "-map", "0:v", "-map", "1:a", "-c", "copy"]);

test("a part that begins a moment before the picture's last frame, or after it, has that frame for as long as the sound goes on", () => {
  const file = eight();
  const last = framesOf(file).length - 1;
  const at = shownAt(file)[last];
  for (const [name, args, seconds] of [["to the end", [], LENGTH - at + 0.1], ["to a second", ["--to", String(at + 2)], 2.1]]) {
    const out = outDir(`before-last-${name.replaceAll(" ", "-")}`);
    said(cli([file, "--from", String(at - 0.1), ...args, "--mode", "fit", "--for", "square", "--out", out]));
    const frames = framesOf(path.join(out, "square.mp4"));
    assert.ok(Math.abs(frames.length - seconds * FPS) < 2, `${name}: ${frames.length} frames`);
    assert.deepEqual([...new Set(frames.map((f) => f.number))], [last - 3, last - 2, last - 1, last], name);
  }
  const out = outDir("after-last");
  said(cli([file, "--from", "12", "--mode", "fit", "--for", "square", "--out", out]));
  const frames = framesOf(path.join(out, "square.mp4"));
  assert.ok(Math.abs(frames.length - 12 * FPS) < 2, `${frames.length} frames`);
  assert.deepEqual([...new Set(frames.map((f) => f.number))], [last]);
});

test("a part has the last frame of a recording that never says how long a frame is shown, to the part's end, also a part that begins after it: 1 ms after the one before it, 4 ms, at its own place and two seconds after", () => {
  for (const [name, last] of [["1 ms after", 1468], ["4 ms after", 1471], ["at its place", 1500], ["two seconds after", 3467]]) {
    const at = [...Array.from({ length: 45 }, (_, i) => Math.round((i * 1000) / 30)), last];
    const file = recording(path.join(dir, `part-last-${last}.mkv`), { at, sound: 6 });
    for (const [from, to] of [[0.4, 5], [0.41, last / 1000 + 0.6], [last / 1000 + 0.3, last / 1000 + 1.4]]) {
      const what = `${name}, ${from} to ${to}`;
      const out = outDir(`part-last-${last}-${from}`);
      const run = cli([file, "--for", "320x180", "--from", String(from), "--to", String(to), "--out", out]);
      assert.equal(run.status, 0, `${what}: ${run.stderr}`);
      const numbers = numbersOf(path.join(out, "320x180.mp4"));
      const rate = probe(path.join(out, "320x180.mp4")).video.baseFps;
      const stands = numbers.filter((n) => n === 45).length;
      assert.equal(numbers[numbers.length - 1], 45, `${what}: ${numbers.join(" ")}`);
      assert.ok(Math.abs(stands / rate - (to - Math.max(from, last / 1000))) < 1.5 / rate, `${what}: ${stands} places`);
    }
  }
});

test("a part to the end of a recording without a sound that never says how long a frame is shown has its last frame as the whole video has it, for one place, or to the length the video states", () => {
  const steady = (n, rate, last) => [...Array.from({ length: n }, (_, i) => Math.round((i * 1000) / rate)), last];
  const uneven = Array.from({ length: 50 }, (_, i) => Math.round((i * 1000) / 15 + (i && i < 49 ? 9 * Math.sin(1.7 * i) : 0)));
  for (const [name, given, last] of [
    ["no length", { at: steady(80, 30, 3300) }, 80],
    ["a length of 5 s", { at: steady(80, 30, 3300), length: 5 }, 80],
    ["uneven frames", { at: [...uneven.slice(0, 49), 3300] }, 49],
  ]) {
    const file = recording(path.join(dir, `part-silent-${name.replace(/[^a-z0-9]+/g, "-")}.mkv`), given);
    const stands = [[], ["--from", "0.31"], ["--from", "0.5"], ["--from", "1.234"]].map((args) => {
      const out = outDir(`${path.basename(file, ".mkv")}-${args[1] || "whole"}`);
      const run = cli([file, "--for", "320x180", ...args, "--out", out]);
      assert.equal(run.status, 0, `${name}, ${args.join(" ")}: ${run.stderr}`);
      const numbers = numbersOf(path.join(out, "320x180.mp4"));
      assert.equal(numbers[numbers.length - 1], last, `${name}, ${args.join(" ")}: ${numbers.join(" ")}`);
      return numbers.filter((n) => n === last).length;
    });
    assert.ok(stands.slice(1).every((n) => Math.abs(n - stands[0]) <= 1), `${name}: ${stands.join(", ")}`);
  }
});

test("where the sound goes on for less than half a second after the picture, a part to the video's end holds the last frame till there", () => {
  const file = other("moment", "mp4", (source) => ["-t", "8", "-i", source, "-t", "8.4", "-i", source, "-map", "0:v", "-map", "1:a", "-c", "copy"]);
  const out = outDir("moment");
  said(cli([file, "--from", "6", "--mode", "fit", "--for", "square", "--out", out]));
  const frames = framesOf(path.join(out, "square.mp4"));
  assert.ok(Math.abs(frames.length - 2.4 * FPS) < 2, `${frames.length} frames`);
  assert.equal(frames[frames.length - 1].number, framesOf(file).at(-1).number);
});

test("where a video's index states more seconds than its picture and its sound have, a part to its end ends where they do and says so, and one that begins past them is refused", () => {
  const file = KINDS["a Matroska file that starts at 7 s"]();
  assert.ok(probe(file).duration > LENGTH + 6);
  for (const args of [["--from", "20"], ["--from", "20", "--to", "28"]]) {
    const out = outDir(`stated-${args.length}`);
    const text = said(cli([file, ...args, "--mode", "fit", "--for", "square", "--out", out]));
    const frames = framesOf(path.join(out, "square.mp4"));
    assert.ok(Math.abs(frames.length - 4 * FPS) <= 2 && frames[frames.length - 1].number === LENGTH * FPS - 1, `${frames.length} frames, the last ${frames[frames.length - 1].number}`);
    assert.ok(read(out, "formats.json").cover < LENGTH, `the cover is from ${read(out, "formats.json").cover} s`);
    assert.match(text, /Note: square\.mp4 is 4\.\d\d s, shorter than the \d+\.\d\d s planned: the video's picture or sound ends before the length its index states/);
  }
  for (const args of [["--from", "25"], ["--from", "24.5", "--to", "29"], ["--from", "25", "--plan"]]) {
    const out = outDir("past-media");
    const r = cli([file, ...args, "--for", "square", "--out", out]);
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stderr, /--from is 2[45]\.\d0 s, at or past the end of the video, which is 24\.0\d s long/);
    assert.ok(!fs.existsSync(out));
  }
});

test("a place's length and --seconds hold for the part: one of exactly a place's length is whole, and a longer one ends at a shot change that is said in the video's own time", () => {
  const out = outDir("fifteen");
  said(cli([talk(), "--from", "4", "--to", "19", "--for", "etsy", "--out", out]));
  const [etsy] = read(out, "formats.json").files;
  assert.equal(etsy.trimmed, null);
  assert.ok(etsy.seconds <= 15.0005 && etsy.pass, `${etsy.seconds} s`);
  // At 29.97 frames a second that is 449 frames and a half: the frame begun last
  // does not take it over the place's length.
  const ntsc = other("ntsc", "mp4", (source) => ["-i", source, "-vf", "fps=30000/1001", "-c:v", "libx264", "-preset", "veryfast", "-c:a", "copy"]);
  const whole = outDir("fifteen-ntsc");
  const from = (120 * 1001) / 30000;
  said(cli([ntsc, "--from", String(from), "--to", String(from + 15), "--for", "etsy", "--out", whole]));
  assert.equal(read(whole, "formats.json").files[0].trimmed, null);
  const cut = outDir("fifteen-cut");
  said(cli([talk(), "--from", "4", "--to", "23", "--seconds", "9", "--for", "square", "--out", cut]));
  const { files, cover } = read(cut, "formats.json");
  assert.deepEqual([files[0].trimmed.end, files[0].trimmed.atCut], [12, true]);
  assert.ok(Math.abs(files[0].seconds - 8) < 0.05);
  assert.ok(cover >= 4 && files[0].coverAt >= 4 && files[0].coverAt < 12);
  const report = fs.readFileSync(path.join(cut, "FORMATS.md"), "utf8");
  assert.match(report, /square\.mp4 ends at the shot change at 12\.00 s, in the video's own time/);
  // The cover's second in the file too, which is what a place asks for that
  // takes no picture.
  assert.ok(report.includes(`the frame at ${cover.toFixed(2)} s of the video, ${(cover - 4).toFixed(2)} s into the file.`), report);
});

// ─── one clock ─────────────────────────────────────────────────────────────

test("a plan of a part gives every second in the video's own time, and what it gives goes back in as it stands", () => {
  const out = outDir("clock");
  const text = said(cli([talk(), "--plan", "--from", "8", "--to", "0:20", "--for", "tiktok", "--out", out]));
  const crop = read(out, "crop.json");
  assert.deepEqual([crop.from, crop.to, crop.duration > 23.9], [8, 20, true]);
  assert.deepEqual(crop.shots.map((s) => [s.start, s.end]), [[8, 12], [12, 18], [18, 20]]);
  for (const s of crop.shots) for (const [t] of s.windows["9:16"].path || []) assert.ok(t >= s.start && t <= s.end);
  assert.ok(crop.cover > 8 && crop.cover < 20);
  assert.deepEqual(crop.look.map((p) => p.at), [10, 15, 19]);
  // Its pages have the frame of that second: the disc is where it is then.
  const thing = crop.look[0].things.find((one) => Math.abs(one.y - 110) < 6);
  assert.ok(Math.abs(thing.x - disc(10).x) < 5, `the disc is at ${thing.x}`);
  assert.match(text, /the part from 8\.00 s to 20\.00 s of its 24\.0\d s, 3 shots/);
  const plan = fs.readFileSync(path.join(out, "FORMATS.md"), "utf8").split("\n").slice(0, 4).join("\n");
  assert.match(plan, /the part from 8\.00 s to 20\.00 s of its/);

  // The point, the cuts, the cover and the moments, given as they were read.
  const again = said(runParams({ video: talk(), plan: true, from: 8, to: 20, for: "tiktok", out, focus: [`${crop.look[0].at} ${thing.x},${thing.y}`], cuts: crop.shots.slice(1).map((s) => s.start).join(","), cover: crop.cover, look: [crop.look[1].at] }));
  const second = read(out, "crop.json");
  assert.deepEqual(second.shots.map((s) => [s.start, s.end]), [[8, 12], [12, 18], [18, 20]]);
  assert.deepEqual([second.cover, second.look[0].at], [crop.cover, 15]);
  assert.match(again, /followed from 8\.00 to 12\.00 s/);
  const at = windowPath(second.shots, "9:16");
  for (const t of [8, 9, 10, 11, 11.9]) assert.ok(Math.abs(at(t)[0] + second.shots[0].windows["9:16"].w / 2 - disc(t).x) < 12, `at ${t} s the window is at ${at(t)[0]}`);
  // Rendered with the parameters the plan printed, the disc is in its middle.
  const next = JSON.parse(again.trim().split("\n").pop());
  assert.deepEqual([next.from, next.to], [8, 20]);
  said(runParams({ video: talk(), crop: path.join(out, "crop.json"), for: next.for, from: next.from, to: next.to, out }));
  const made = path.join(out, "tiktok.mp4");
  const px = spawnSync("ffmpeg", ["-v", "error", "-ss", "2", "-i", made, "-frames:v", "1", "-vf", "scale=108:192:flags=area,format=gray", "-f", "rawvideo", "-"]).stdout;
  const bright = Array.from({ length: 108 }, (_, x) => x).filter((x) => px[117 * 108 + x] > 170);
  assert.ok(bright.length > 5 && Math.abs(bright.reduce((a, b) => a + b, 0) / bright.length - 54) < 12, `the disc of 10 s is at ${bright[0]} to ${bright[bright.length - 1]} of 108`);
});

test("look and cover outside the part are left out or moved to its end, and a note says that their seconds are the video's", () => {
  const out = outDir("outside");
  said(cli([talk(), "--plan", "--from", "8", "--to", "16", "--for", "tiktok", "--look", "2,9", "--cover", "3", "--out", out]));
  const crop = read(out, "crop.json");
  assert.deepEqual(crop.look.map((p) => p.at), [9]);
  assert.equal(crop.cover, 8);
  assert.match(crop.notes.join(" "), /look asks for a moment outside of the part from 8\.00 s to 16\.00 s/);
  assert.match(crop.notes.join(" "), /--cover asked for 3 s, outside of the part/);
});

test("nothing of the video is read but the part and what a jump to it needs: every ffmpeg run on it starts near the part and is told where to end", () => {
  const out = outDir("read");
  const r = cli([talk(), "--from", "16", "--to", "19", "--for", "tiktok", "--out", out], { env: { ...process.env, REFRAMEKIT_DEBUG: "1" } });
  said(r);
  const runs = r.stderr.split("\n").filter((line) => line.includes(path.basename(talk())) && /-itsoffset/.test(line));
  assert.ok(runs.length >= 5, `${runs.length} runs`);
  for (const line of runs) {
    const seek = /-ss (\d+(?:\.\d+)?)/.exec(line);
    // Six seconds in for the sound, which can lie ahead of its picture.
    assert.ok(seek && Number(seek[1]) >= (/0:v|:0\]|0:0/.test(line) ? 15.9 : 5.9), line);
    assert.ok(/end=|-frames:v 1| -to /.test(line) || /-filter_complex_script|-\/filter_complex|-filter_script/.test(line), line);
  }
});

// ─── crop.json ─────────────────────────────────────────────────────────────

test("one plan of a whole video gives several clips: a part of it is rendered with the plan's own windows, and one that reaches out of a plan is refused", () => {
  const whole = outDir("whole");
  said(cli([talk(), "--plan", "--for", "tiktok,square", "--mode", "follow", "--out", whole]));
  const plan = read(whole, "crop.json");
  assert.ok(!("from" in plan) && !("to" in plan));
  // A clip of a plan nobody changed does not count as changed by hand.
  const plain = outDir("plain-clip");
  said(cli([talk(), "--crop", path.join(whole, "crop.json"), "--from", "8.5", "--to", "14", "--plan", "--for", "tiktok", "--out", plain]));
  assert.ok(!("edited" in read(plain, "crop.json")) && !("plan" in read(plain, "crop.json")));
  // As one of 0.4.0, which held no part, moved by hand.
  plan.reframekit = "0.4.0";
  plan.shots[1].windows["9:16"] = { mode: "follow", w: 102, h: 180, path: [[6, 0, 0], [8, 20, 0], [10, 200, 0], [12, 90, 0]] };
  fs.writeFileSync(path.join(whole, "crop.json"), JSON.stringify(plan));
  const clip = outDir("clip");
  said(cli([talk(), "--crop", path.join(whole, "crop.json"), "--from", "8.5", "--to", "14", "--for", "tiktok", "--out", clip]));
  const own = read(clip, "crop.json");
  assert.deepEqual([own.from, own.to, own.edited], [8.5, 14, true]);
  assert.deepEqual(own.shots.map((s) => [s.n, s.start, s.end]), [[1, 8.5, 12], [2, 12, 14]]);
  const [before, after] = [windowPath(plan.shots, "9:16"), windowPath(own.shots, "9:16")];
  for (let t = 8.5; t < 14; t += 1 / FPS) for (const n of [0, 1, 2]) assert.ok(Math.abs(before(t)[n] - after(t)[n]) < 0.2, `at ${t.toFixed(2)} s the window is at ${after(t)}, the plan's at ${before(t)}`);
  // The windows of the shape this run did not render are the part's too.
  assert.ok(own.shots.every((s) => s.windows["1:1"]));
  // That clip's crop.json renders by itself, as its own part, and no more.
  const [again, wide] = ["again", "wide"].map(outDir);
  const parts = said(cli([talk(), "--crop", path.join(clip, "crop.json"), "--for", "tiktok", "--out", again]));
  assert.match(parts, /the part from 8\.50 s to 14\.00 s/);
  const r = cli([talk(), "--crop", path.join(clip, "crop.json"), "--from", "8", "--to", "12", "--for", "tiktok", "--out", wide]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /--crop is a plan of the video from 8\.50 s to 14\.00 s, and the part asked for, from 8\.00 s to 12\.00 s, reaches out of it\. Plan that part by itself/);
  assert.ok(!fs.existsSync(wide));
  // It is known without reading the video.
  assert.match(JSON.parse(cli([talk(), "--crop", path.join(clip, "crop.json"), "--to", "20", "--dry-run", "--json", "--out", wide]).stdout).refused, /reaches out of it/);
});

test("a window moved in the plan once more is in the clip rendered again, as often as it is moved, and what a hand changed in the clip's own crop.json is not written over", () => {
  const [plan, clip] = ["moved-plan", "moved-clip"].map(outDir);
  said(cli([talk(), "--plan", "--for", "square", "--mode", "follow", "--out", plan]));
  const move = (folder, x) => {
    const crop = read(folder, "crop.json");
    for (const shot of crop.shots) shot.windows["1:1"] = { mode: "follow", w: 180, h: 180, path: [[shot.start, x, 0]] };
    fs.writeFileSync(path.join(folder, "crop.json"), JSON.stringify(crop));
  };
  const again = (...args) => cli([talk(), "--crop", path.join(plan, "crop.json"), "--from", "7", "--to", "8", "--for", "square", "--out", clip, ...args]);
  const windowIn = (folder) => read(folder, "crop.json").shots[0].windows["1:1"].path[0][1];
  for (const x of [10, 100, 40]) {
    move(plan, x);
    said(again());
    assert.equal(windowIn(clip), x);
  }
  assert.equal(read(clip, "crop.json").plan, "../moved-plan/crop.json");
  // Rendered by its own crop.json it is the plan's still.
  said(cli([talk(), "--crop", path.join(clip, "crop.json"), "--plan", "--for", "square", "--out", clip]));
  said(again("--plan"));
  // Neither another plan nor a run without one writes over it.
  const third = outDir("moved-third");
  fs.mkdirSync(third);
  fs.copyFileSync(path.join(plan, "crop.json"), path.join(third, "crop.json"));
  for (const r of [cli([talk(), "--crop", path.join(third, "crop.json"), "--from", "7", "--to", "8", "--for", "square", "--out", clip]), cli([talk(), "--from", "7", "--to", "8", "--for", "square", "--out", clip])]) {
    assert.equal(r.status, 1);
    assert.match(r.stderr, /moved-clip[\\/]crop\.json was edited by hand/);
  }
  // Moved in the clip itself, the plan's do not replace it, nor once it was
  // rendered with that.
  move(clip, 77);
  assert.match(again().stderr, /moved-clip[\\/]crop\.json was edited by hand, and this run would replace it with the windows of .*moved-plan[\\/]crop\.json/);
  said(cli([talk(), "--crop", path.join(clip, "crop.json"), "--plan", "--for", "square", "--out", clip]));
  assert.equal(again().status, 1);
  assert.equal(windowIn(clip), 77);
});

// Met on a real film: a clip whose last five frames were the next scene's, which neither the sheet nor a note told.
test("a part that begins or ends a few frames off a shot change gets a note with the second that leaves the other shot out, and that second does", () => {
  const notes = (r) => [...said(r).matchAll(/Note: (The shot changes at .*)/g)].map((m) => m[1]);
  const opens = (after, t = "6.00 s", at = 6) => `The shot changes at ${t}, ${after} s after the part begins, so the files open with a flash of the shot before: --from ${at} leaves it out.`;
  const closes = (before) => `The shot changes at 12.00 s, ${before} s before the part ends, so the files close with a flash of the next shot: --to 12 leaves it out.`;
  const plan = (name, ...args) => cli([talk(), ...args, "--plan", "--for", "square", "--out", outDir(name)]);
  assert.deepEqual(notes(plan("flash", "--from", "5.8", "--to", "12.2")), [opens("0.20"), closes("0.20")]);
  assert.match(fs.readFileSync(path.join(outDir("flash"), "FORMATS.md"), "utf8"), /- The shot changes at 6\.00 s, 0\.20 s after the part begins/);
  // One frame of another shot at either end.
  assert.deepEqual(notes(plan("flash-one", "--from", "5.97", "--to", "12.03")), [opens("0.03"), closes("0.03")]);
  // The seconds the notes give, a shot long enough to be on the sheet, and the video's own two ends are nothing to say.
  for (const [i, args] of [["--from", "6", "--to", "12"], ["--from", "5.5", "--to", "12.5"], ["--from", "18"], ["--to", "6"], []].entries()) assert.deepEqual(notes(plan(`flash-none-${i}`, ...args)), [], args.join(" "));
  // A file that --seconds or its place ends before that has no such end.
  assert.deepEqual(notes(plan("flash-cut", "--from", "5.8", "--to", "12.2", "--seconds", "3")), [opens("0.20")]);
  // From a plan of the whole video too, whose shots are the changes.
  said(plan("flash-whole"));
  const crop = path.join(outDir("flash-whole"), "crop.json");
  assert.deepEqual(notes(cli([talk(), "--crop", crop, "--from", "5.97", "--to", "12.2", "--for", "square", "--out", outDir("flash-clip")])), [opens("0.03"), closes("0.20")]);
  assert.deepEqual(notes(cli([talk(), "--from", "6", "--to", "12", "--mode", "fit", "--for", "square", "--out", outDir("flash-clean")])), []);
  const frames = framesOf(path.join(outDir("flash-clean"), "square.mp4")).map((f) => f.number);
  assert.deepEqual([frames[0], frames.at(-1)], [180, 359], "the second shot and nothing else");
});

test("a part that begins in the fade into a shot goes on with the glide from the shot before", () => {
  const shots = [
    { n: 1, start: 0, end: 5, cut: "start", fade: 0, windows: { "9:16": { mode: "follow", w: 100, h: 180, path: [[0, 0, 0]] } } },
    { n: 2, start: 5, end: 10, cut: "dissolve", fade: 0.8, windows: { "9:16": { mode: "follow", w: 100, h: 180, path: [[5, 200, 0]] } } },
  ];
  const raw = { duration: 10, cover: 2, shots };
  const cut = cropOfPart(raw, { from: 5.4, to: 9 }, 10, () => shots);
  assert.equal(cut.shots[0].fade, 0);
  const [before, after] = [windowPath(shots, "9:16"), windowPath(cut.shots, "9:16")];
  for (let t = 5.4; t < 9; t += 0.03) assert.ok(Math.abs(before(t)[0] - after(t)[0]) < 0.3, `at ${t.toFixed(2)} s ${after(t)[0]}, not ${before(t)[0]}`);
  assert.equal(cut.cover, 7.2);
});

// ─── the folder ────────────────────────────────────────────────────────────

test("without --out each part has a folder of its own, a folder that holds another part or the whole video is not written over, and the reports and the check hold the files to the part", () => {
  const cwd = fs.mkdtempSync(path.join(dir, "cwd-"));
  fs.copyFileSync(talk(), path.join(cwd, "talk.mp4"));
  const run = (...args) => cli(["talk.mp4", "--for", "square", ...args], { cwd });
  said(run("--from", "2", "--to", "4.5"));
  said(run("--from", "2", "--to", "4.5"));
  said(run("--plan", "--to", "0:05"));
  assert.deepEqual(fs.readdirSync(cwd).sort(), ["reframekit-talk-0s-5s", "reframekit-talk-2s-4.5s", "talk.mp4"]);
  const out = path.join(cwd, "reframekit-talk-2s-4.5s");
  const formats = read(out, "formats.json");
  assert.deepEqual([formats.from, formats.to], [2, 4.5]);
  assert.match(fs.readFileSync(path.join(out, "FORMATS.md"), "utf8").split("\n").slice(0, 3).join("\n"), /the part from 2\.00 s to 4\.50 s of its/);
  for (const args of [["--from", "3", "--to", "4.5"], []]) {
    const r = run(...args, "--out", "reframekit-talk-2s-4.5s");
    assert.equal(r.status, 1);
    assert.match(r.stderr, /holds a run for the part from 2\.00 s to 4\.50 s, not for (the part from 3\.00 s to 4\.50 s|the whole video)\. Pick another folder with --out/);
  }
  assert.match(said(run("--dry-run", "--from", "3", "--to", "4.5", "--out", "reframekit-talk-2s-4.5s")), /The run would stop: .*holds a run for the part from 2\.00 s/);
  // The check: as long as the part, and not longer.
  said(cli(["check", out]));
  ffmpeg(["-i", path.join(out, "square.mp4"), "-vf", "tpad=stop_mode=clone:stop_duration=2", "-c:v", "libx264", "-preset", "veryfast", "-movflags", "+faststart", path.join(cwd, "long.mp4")]);
  fs.copyFileSync(path.join(cwd, "long.mp4"), path.join(out, "square.mp4"));
  const r = cli(["check", out]);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /length of the part 4\.5\d s \(asked for 2\.50 s at most, the part from 2\.00 s to 4\.50 s\)/);
});

// ─── focus before the part ─────────────────────────────────────────────────

test("a point of focus given for a moment before the part counts where its shot is still on at --from, and one of another shot is left out and said", () => {
  const at = (t) => `${t} ${Math.round(disc(t).x)},${disc(t).y}`;
  const plan = (name, focus, extra = {}) => {
    const out = outDir(name);
    const r = runParams({ video: talk(), plan: true, for: "tiktok", from: 9, to: 14, focus, out, ...extra });
    said(r);
    return read(out, "crop.json");
  };
  // At 6.5 s in the shot from 6 to 12 s: followed from there, so the window is
  // on the disc at 9 s, which is elsewhere by then.
  const held = plan("held", [at(6.5)]);
  assert.ok(Math.abs(disc(9).x - disc(6.5).x) > 60);
  const way = windowPath(held.shots, "9:16");
  for (const t of [9, 10, 11.5]) assert.ok(Math.abs(way(t)[0] + held.shots[0].windows["9:16"].w / 2 - disc(t).x) < 14, `at ${t} s`);
  assert.deepEqual([held.shots[0].start, held.focus.points[0].at], [9, 6.5]);
  assert.match(held.focus.shots[0].words.join(" "), /followed from 9\.00 to 12\.00 s/);
  // At 3 s in the shot before: left out, whether the cut is found or given.
  for (const [name, extra] of [["other", {}], ["given", { cuts: "6,12,18" }]]) {
    const left = plan(name, [at(3), at(13)], extra);
    assert.deepEqual(left.focus.points.map((p) => p.at), [13]);
    assert.match(left.notes.join(" "), /Focus 1 \(at 3 s\) was left out: it holds nowhere in the part from 9\.00 s to 14\.00 s/);
  }
  const none = plan("none", [at(3)]);
  assert.ok(!none.focus);
  assert.match(none.notes.join(" "), /No point of focus is in the part/);
});

// ─── the one place where the clocks meet ───────────────────────────────────

// Whether the files of a part leave frames out, or show some twice, as evenly as
// their rate allows: in every stretch of so many frames as many steps, but for one.
const isEven = (steps) => Array.from({ length: 12 }, (_, i) => i + 1).every((wide) => {
  const sums = Array.from({ length: steps.length - wide + 1 }, (_, i) => steps.slice(i, i + wide).reduce((a, b) => a + b, 0));
  return Math.max(...sums) - Math.min(...sums) <= 1;
});

test("a part's files go through its frames in even steps at any rate, from the frame on show where it begins, and to its last one where they run at the video's rate or a little under it", () => {
  // 75 frames a second, as a screen of 75 Hz is recorded, come out at 30.
  for (const [rate, n, part, fps, ends] of [["75", 180, { to: 2 }], ["75", 180, { from: 0.71, to: 2.2 }], ["60", 150, { to: 2 }, 24], ["24", 72, { from: 0.5, to: 2.4 }, 30, 57], ["30", 90, { from: 1.001, to: 2.6 }, 24, 77], ["25", 60, { to: 1.52 }, 24, 37]]) {
    const film = paintedVideo(path.join(dir, `steps-${rate}.mp4`), { rate, n, paint: numbered });
    const out = outDir(`steps-${rate}-${Object.values(part).join("-")}-${fps || "own"}`);
    said(runParams({ video: film, for: "320x180", mode: "pad", out, ...part, ...(fps ? { fps } : {}) }));
    const shown = numbersOf(path.join(out, "320x180.mp4"));
    const what = `${rate} frames a second, ${JSON.stringify(part)}, ${fps || "own"}: ${shown.join(" ")}`;
    assert.equal(shown[0], Math.floor(((part.from || 0) + 0.001) * rate), what);
    // The last place can hold its frame a little longer.
    assert.ok(isEven(shown.slice(1, -1).map((number, i) => number - shown[i])), what);
    if (ends) assert.equal(shown[shown.length - 1], ends, what);
  }
});

test("no frame of a part comes near the border between two places of a file, wherever the part begins, and one that begins with a frame at the files' own rate is taken as it is", () => {
  const rates = [24, 25, 30, 48, 50, 60, 75, 100, 120];
  for (const rate of rates) {
    const times = Float64Array.from({ length: 5 * rate }, (_, i) => i / rate);
    for (const fps of rates.filter((one) => one <= 60)) {
      for (let k = 0; k < 60; k++) {
        const from = Math.round(1000 * (1 + k / 90)) / 1000;
        const ctx = { info: { origin: 0, duration: 5, video: { fps: rate }, part: { from, to: from + 2 } }, shots: [{ n: 1, start: from, end: from + 2, windows: {} }], cover: from, times, fps: { num: fps, den: 1 } };
        const zero = onFilesClock(ctx).info.origin;
        const what = `${rate} to ${fps}, from ${from}: ${zero}`;
        assert.ok(zero <= from + 1e-9 && zero >= from - 0.75 / fps - 1e-9, what);
        // Places after the border, of every frame that comes after the first.
        const near = Math.min(...Array.from(times).filter((t) => t > from + 0.0015 && t < from + 2).map((t) => Math.abs(((t - zero) * fps) % 1 - 0.5)));
        assert.ok(near > 0.01, `${what}, ${near} of a place`);
        if (rate === fps && k % 90 === 0) assert.ok(Math.abs(zero - from) < 1e-9, what);
      }
    }
  }
});

test("the files' clock: every time rendering is given counts from where the files begin, and a run of a whole video is given what it was", () => {
  const shots = [{ n: 1, start: 10, end: 14, fade: 0, windows: { "9:16": { mode: "follow", w: 100, h: 180, path: [[10, 1, 0], [12, 5, 0]] } } }, { n: 2, start: 14, end: 15, fade: 0.4, windows: { "9:16": { mode: "pad" } } }];
  const info = { origin: 1.5, duration: 60, video: { fps: 30 } };
  const times = Float64Array.from({ length: 200 }, (_, i) => 9 + i / 30);
  const ctx = { info, shots, cover: 13, held: { from: 14.5, to: 15 }, times, fps: { num: 30, den: 1 } };
  assert.equal(onFilesClock(ctx), ctx);
  const files = onFilesClock({ ...ctx, info: { ...info, part: { from: 10, to: 15 } } });
  assert.deepEqual([files.info.origin, files.info.duration, files.cover, files.held], [11.5, 5, 3, { from: 4.5, to: 5 }]);
  assert.deepEqual(files.shots.map((s) => [s.start, s.end]), [[0, 4], [4, 5]]);
  assert.deepEqual(files.shots[0].windows["9:16"].path, [[0, 1, 0], [2, 5, 0]]);
  assert.deepEqual(partWanted({ from: 3, to: null }, { duration: 60, from: 2, to: 9, shots: [] }), { from: 3, to: 9 });
});
