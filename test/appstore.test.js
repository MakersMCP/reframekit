"use strict";

// The App Store's previews: the exact size each kind of device takes, what App
// Store Connect refuses a file over, a rate of their own beside places that take
// 60 frames a second, and a silent sound track where the recording has none, or
// where the sound track it states holds nothing.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { ffmpeg, dir, runParams, outDir, phone, inFile, probe, loudness, paintedVideo, numbered, numbersOf, ENCODE, SOUND } = require("./helpers");
const { PLACES, NAMES, SOCIAL, SHOPS, PREVIEWS, parsePlaces, placeFor, sized, shapeWords, safeAreaFor } = require("../skills/reframekit/scripts/lib/places");
const { checkFile, placesForShape } = require("../skills/reframekit/scripts/lib/check");
const { outputRate, rateFor, rateText, trimFor } = require("../skills/reframekit/scripts/lib/render");

const DEVICES = ["appstore-iphone", "appstore-ipad", "appstore-mac"];

const size = (name, width, height) => {
  const place = sized(placeFor(name), { width, height });
  return `${place.width}x${place.height}`;
};

// What probe() gives of a preview that is right in every way, as far as the
// check reads it, with `v`, `a`, the sound tracks after the first (`second`) and
// the rest of it as a test wants them.
const sound = (a) => ({ codec: "aac", profile: "LC", sampleRate: 48000, channels: 2, bitRate: 256000, on: true, ...a });
const preview = ({ v = {}, a = {}, second = [], ...more } = {}) => ({
  formatName: "mov,mp4,m4a,3gp,3g2,mj2", duration: 24, bytes: 30_000_000, bitRate: 1e7,
  video: { codec: "h264", profile: "High", level: 40, pixFmt: "yuv420p", displayWidth: 886, displayHeight: 1920, sar: "1:1", rotation: 0, fps: 30, baseFps: 30, variable: false, bitRate: 1e7, fieldOrder: "progressive", ...v },
  audio: a && sound(a), sounds: a ? [sound(a), ...second.map(sound)] : [], ...more,
});
const LAYOUT = { faststart: true, shiftingEdits: 0 };
const rowsOf = (name, info, layout = LAYOUT, file = "x.mp4") => checkFile(file, placeFor(name), { info, layout });
const odd = (name, info, layout = LAYOUT, file = "x.mp4") => rowsOf(name, info, layout, file).filter((row) => !/^(pass|info)$/.test(row.status)).map((row) => `${row.name}: ${row.status}, ${row.found} (${row.expected})`);

// The level an H.264 states, as ffprobe reads it: 40 is 4.0.
const levelOf = (file) => Number(spawnSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=level", "-of", "csv=p=0", file], { encoding: "utf8" }).stdout.trim());

test("the App Store's three are asked for by their names, and stand for none of the words that name several places", () => {
  assert.deepEqual(PREVIEWS, DEVICES);
  assert.deepEqual([...SOCIAL, "pinterest", ...SHOPS, "readme", ...PREVIEWS], NAMES);
  for (const word of ["all", "shops"]) assert.ok(!parsePlaces(word).some((place) => DEVICES.includes(place.name)), word);
  assert.deepEqual(parsePlaces("appstore-iphone, appstore-ipad,APPSTORE-MAC").map((place) => place.name), DEVICES);
  assert.throws(() => parsePlaces("appstore"), /^Error: --for does not know appstore\. It takes tiktok, .*appstore-iphone, appstore-ipad, appstore-mac, all, shops, or a size/);
  // A lone file is held to a preview's rules only where it is asked for by name.
  for (const [w, h] of [[1920, 1080], [886, 1920], [1200, 1600]]) assert.ok(!placesForShape(w, h).some((place) => DEVICES.includes(place.name)));
  for (const name of DEVICES) assert.equal(safeAreaFor(sized(placeFor(name), { width: 1080, height: 1920 })), null);
});

test("a recording of any device gets the one size App Store Connect takes for it, upright or lying as it was recorded", () => {
  // The screens of iPhones without a home button, from Apple's page.
  for (const [w, h] of [[1260, 2736], [1290, 2796], [1320, 2868], [1284, 2778], [1242, 2688], [828, 1792], [1179, 2556], [1206, 2622], [1170, 2532], [1125, 2436], [1080, 2340]]) {
    assert.equal(size("appstore-iphone", w, h), "886x1920", `${w}x${h}`);
    assert.equal(size("appstore-iphone", h, w), "1920x886", `${h}x${w}`);
  }
  for (const [w, h] of [[2064, 2752], [2048, 2732], [1668, 2420], [1668, 2388], [1640, 2360], [1620, 2160], [1488, 2266]]) {
    assert.equal(size("appstore-ipad", w, h), "1200x1600", `${w}x${h}`);
    assert.equal(size("appstore-ipad", h, w), "1600x1200", `${h}x${w}`);
  }
  for (const [w, h] of [[2880, 1800], [3024, 1964], [3456, 2234], [2560, 1664], [1920, 1080], [5120, 2880], [900, 1600]]) assert.equal(size("appstore-mac", w, h), "1920x1080", `${w}x${h}`);
  assert.deepEqual(DEVICES.map((name) => shapeWords(placeFor(name))), ["886x1920 or 1920x886", "1200x1600 or 1600x1200", "1920x1080"]);
});

// What Apple's page says, written out a second time by hand as it was read on 2026-12-29.
test("the App Store's limits are those of its page, and all but the encoding's are ones a file is refused over", () => {
  for (const name of DEVICES) {
    const { limits } = PLACES[name];
    assert.deepEqual({ min: limits.seconds.min, max: limits.seconds.max, hard: limits.seconds.hard }, { min: 15, max: 30, hard: true });
    assert.equal(limits.bytes.max, 500e6);
    assert.deepEqual({ min: limits.fps.min, max: limits.fps.max }, { min: undefined, max: 30 });
    assert.deepEqual(limits.sampleRate.allowed, [44100, 48000]);
    assert.equal(limits.channels.equals, 2);
    assert.equal(limits.level.max, 40);
    assert.equal(limits.videoBitrate.max, 12e6);
    for (const key of ["exact", "seconds", "bytes", "fps", "videoCodec", "sound", "audioCodec", "sampleRate", "channels", "progressive"]) assert.equal(limits[key].hard, true, `${name}.${key}`);
    for (const key of ["level", "videoBitrate"]) assert.ok(!limits[key].hard, `${name}.${key}`);
  }
  assert.deepEqual(DEVICES.map((name) => PLACES[name].limits.exact.sizes), [[[886, 1920], [1920, 886]], [[1200, 1600], [1600, 1200]], [[1920, 1080]]]);
});

test("a preview is held to each of them: the exact size, 15 to 30 seconds, 30 frames, H.264, and a sound track in stereo", () => {
  assert.deepEqual(odd("appstore-iphone", preview()), []);
  assert.deepEqual(odd("appstore-iphone", preview({ v: { displayWidth: 1920, displayHeight: 886 }, a: { sampleRate: 44100 } })), []);
  assert.deepEqual(odd("appstore-ipad", preview({ v: { displayWidth: 1600, displayHeight: 1200, fps: 25 } })), []);
  assert.deepEqual(odd("appstore-mac", preview({ v: { displayWidth: 1920, displayHeight: 1080, fps: 29.97, profile: "Main", level: 31 } })), []);
  // Two rows short of the size, as a recording scaled to its width comes out.
  assert.deepEqual(odd("appstore-iphone", preview({ v: { displayHeight: 1918 } })), ["size: fail, 886x1918 (886x1920 or 1920x886)"]);
  assert.deepEqual(odd("appstore-iphone", preview({ v: { displayWidth: 1170, displayHeight: 2532 } })), ["size: fail, 1170x2532 (886x1920 or 1920x886)"]);
  assert.deepEqual(odd("appstore-mac", preview({ v: { displayWidth: 1080, displayHeight: 1920 } })), ["size: fail, 1080x1920 (1920x1080)"]);
  // The sizes Apple's page has for older devices alone are taken for those.
  const older = (name, [displayWidth, displayHeight]) => odd(name, preview({ v: { displayWidth, displayHeight } }));
  for (const one of [[1080, 1920], [1920, 1080], [750, 1334], [1334, 750]]) assert.deepEqual(older("appstore-iphone", one), [`size: warn, ${one.join("x")}, taken for iPhones with a Home button alone (886x1920 or 1920x886)`]);
  for (const one of [[900, 1200], [1200, 900]]) assert.deepEqual(older("appstore-ipad", one), [`size: warn, ${one.join("x")}, taken for 12.9-inch and 9.7-inch iPads alone (1200x1600 or 1600x1200)`]);
  for (const duration of [14.98, 30.03]) assert.deepEqual(odd("appstore-iphone", preview({ duration })), [`length: fail, ${duration.toFixed(2)} s (15 to 30 s)`]);
  // A hair short, or long, is told to the millisecond, as 15.00 s would be right.
  for (const duration of [14.998, 14.999792, 30.000208, 30.004]) assert.deepEqual(odd("appstore-iphone", preview({ duration })), [`length: fail, ${duration} s (15 to 30 s)`]);
  for (const duration of [15, 30]) assert.deepEqual(odd("appstore-iphone", preview({ duration })), []);
  assert.deepEqual(odd("appstore-iphone", preview({ v: { fps: 59.94 } })), ["frame rate: fail, 59.94 fps (30 fps at most)"]);
  assert.deepEqual(odd("appstore-iphone", preview({ bytes: 500_000_001 })), ["file size: fail, 500.0 MB (500 MB at most)"]);
  assert.deepEqual(odd("appstore-iphone", preview({ v: { codec: "hevc", profile: "Main", level: 123 } })), ["video codec: fail, hevc (H.264 or ProRes 422 HQ)"]);
  assert.deepEqual(odd("appstore-iphone", preview({ a: null })), ["sound: fail, no sound track (a sound track, which may be silent)"]);
  const stereo = "1 track in stereo or 2 in mono";
  assert.deepEqual(odd("appstore-iphone", preview({ a: { channels: 1 } })), [`channels: fail, 1 track, of 1 channel (${stereo})`]);
  assert.deepEqual(odd("appstore-iphone", preview({ a: { channels: 6 } })), [`channels: fail, 1 track, of 6 channels (${stereo})`]);
  assert.deepEqual(odd("appstore-iphone", preview({ a: { sampleRate: 96000 } })), ["sample rate: fail, 96 kHz (44.1 or 48 kHz)"]);
  assert.deepEqual(odd("appstore-iphone", preview({ a: { codec: "opus" } })), ["audio codec: fail, opus (AAC)"]);
  // Left and right as two tracks of one channel each are stereo there too.
  const mono = { channels: 1 };
  assert.deepEqual(odd("appstore-iphone", preview({ a: mono, second: [mono] })), []);
  // Any other second track is not, whatever the first one is.
  for (const [first, ...second] of [[1, 6], [1, 2], [2, 2], [2, 6]]) assert.deepEqual(odd("appstore-iphone", preview({ a: { channels: first }, second: second.map((channels) => ({ channels })) })), [`channels: fail, 2 tracks, of ${first} and ${second[0]} channels (${stereo})`]);
  assert.deepEqual(odd("appstore-iphone", preview({ a: mono, second: [mono, mono] })), [`channels: fail, 3 tracks, of 1, 1 and 1 channels (${stereo})`]);
  // Each is held to the codec and the rate, and one that is switched off is said to be.
  assert.deepEqual(odd("appstore-iphone", preview({ a: mono, second: [{ ...mono, codec: "mp3", sampleRate: 32000 }] })), ["audio codec: fail, aac and mp3 (AAC)", "sample rate: fail, 48 and 32 kHz (44.1 or 48 kHz)"]);
  assert.deepEqual(odd("appstore-iphone", preview({ a: mono, second: [{ ...mono, on: false }] })), ["sound tracks on: warn, track 2 is switched off (every one)"]);
  assert.deepEqual(odd("appstore-iphone", preview({ a: { on: false } })), ["sound tracks on: warn, track 1 is switched off (every one)"]);
  // A place that says nothing of a second track is asked nothing about one.
  assert.deepEqual(odd("x", preview({ v: { displayWidth: 1920, displayHeight: 1080 }, second: [{ channels: 6, on: false }] })), []);
  // One that varies is held to it in its fastest second too, with one frame more for how times are rounded.
  const varied = (fastest) => odd("appstore-iphone", preview({ v: { fps: 24.5, baseFps: 60, variable: true, fastest } }));
  const uneven = "steady frame rate: warn, 60 at most, 24.5 on average (one frame rate throughout)";
  assert.deepEqual(varied(43), ["frame rate: fail, 24.5 fps on average, 43 frames in its fastest second (30 fps at most)", uneven]);
  assert.deepEqual(varied(31), [uneven]);
  // How it is encoded is a warning.
  assert.deepEqual(odd("appstore-iphone", preview({ v: { level: 51, bitRate: 24e6 } })), ["profile and level: warn, High 5.1 (High 4.0 at most)", "video bit rate: warn, 24.0 Mb/s (12 Mb/s at most)"]);
  // A profile over High is none it takes.
  for (const profile of ["High 4:2:2", "High 10", "High 4:4:4 Predictive"]) assert.deepEqual(odd("appstore-iphone", preview({ v: { profile } })), [`profile and level: fail, ${profile} 4.0 (High 4.0 at most)`]);
  // A file whose level ffprobe cannot tell is not said to be over it.
  assert.deepEqual(odd("appstore-iphone", preview({ v: { level: -99 } })), []);
});

test("an editor's ProRes 422 HQ is taken as Apple takes it, with PCM too, and no other ProRes", () => {
  const prores = (v = {}, a = {}) => preview({ v: { codec: "prores", profile: "HQ", level: -99, pixFmt: "yuv422p10le", bitRate: 2.2e8, ...v }, a, bytes: 4e8 });
  const master = (info, file = "x.mov") => odd("appstore-iphone", info, LAYOUT, file);
  assert.deepEqual(master(prores()), []);
  assert.deepEqual(master(prores(), "/takes/Final.MOV"), []);
  assert.deepEqual(master(prores({}, { codec: "pcm_s16le" })), []);
  assert.deepEqual(master(prores({}, { codec: "pcm_s24be", sampleRate: 44100 })), []);
  assert.deepEqual(master(prores({}, { codec: "pcm_f32le" })), []);
  assert.deepEqual(master(prores({}, { codec: "pcm_u8" })), ["audio codec: fail, pcm_u8 (AAC or PCM of 16, 24 or 32 bits)"]);
  assert.deepEqual(master(prores({ profile: "Standard" })), ["video codec: fail, prores Standard (H.264 or ProRes 422 HQ)"]);
  // In a MOV alone.
  assert.deepEqual(master(prores(), "x.mp4"), ["container: fail, MP4 (MOV)"]);
  assert.deepEqual(master({ ...prores(), formatName: "matroska,webm" }, "x.mkv"), ["container: fail, matroska,webm (MOV)"]);
  assert.deepEqual(odd("appstore-iphone", preview({ a: { codec: "pcm_s16le" } })), ["audio codec: fail, pcm_s16le (AAC)"]);
  // One bit rate is H.264's alone, and a place that takes no ProRes still warns of its colors.
  assert.ok(!rowsOf("appstore-iphone", prores()).some((row) => row.name === "video bit rate"));
  assert.ok(odd("x", preview({ v: { codec: "prores", profile: "HQ", pixFmt: "yuv422p10le" } })).some((row) => row.startsWith("chroma: warn")));
});

test("App Store Connect takes a preview named .mp4, .m4v or .mov, and the check says which kind it is", () => {
  const container = (file, info = preview()) => rowsOf("appstore-iphone", info, LAYOUT, file).filter((row) => row.name === "container").map((row) => `${row.status}: ${row.found} (${row.expected}), ${row.source}`);
  assert.deepEqual(["a.mp4", "a.m4v", "a.mov", "b.MOV"].map((file) => container(file)[0]), ["MP4", "M4V", "MOV", "MOV"].map((kind) => `pass: ${kind} (MP4, M4V or MOV), appStore`));
  // Another name puts these right.
  assert.deepEqual(container("a.qt"), ["warn: a file named .qt (MP4, M4V or MOV), appStore"]);
  assert.deepEqual(container("preview"), ["warn: a file with no ending to its name (MP4, M4V or MOV), appStore"]);
  assert.deepEqual(container("a.webm", { ...preview(), formatName: "matroska,webm" }), ["fail: matroska,webm (MP4, M4V or MOV), appStore"]);
  // The other places' row stays as it was.
  assert.deepEqual(checkFile("a.mov", placeFor("x"), { info: preview(), layout: LAYOUT }).filter((row) => row.name === "container").map((row) => `${row.status}: ${row.found} (${row.expected})`), ["pass: MP4 (MP4)"]);
});

test("where the index stands and an edit list, which every file of an Apple editor has, are no matter to App Store Connect, which opens the file itself", () => {
  const editor = { faststart: false, shiftingEdits: 2, editLists: 2 };
  assert.deepEqual(odd("appstore-iphone", preview(), editor), []);
  assert.deepEqual(odd("x", preview({ v: { displayWidth: 1920, displayHeight: 1080 } }), editor).map((row) => row.split(":")[0]), ["index first", "edit lists"]);
});

test("a place that takes 30 frames a second gets every second frame of a faster video, and its own of any other", () => {
  const of = (fps, given) => rateText(rateFor(placeFor("appstore-iphone"), outputRate({ fps, baseFps: fps }, given), fps));
  assert.deepEqual([24, 25, 29.97, 30, 48, 50, 59.94, 60, 100, 120].map((fps) => of(fps)), ["24", "25", "30000/1001", "30", "24", "25", "30000/1001", "30", "25", "30"]);
  // A rate that has no half a person would want is held to the most, and so is
  // one whose half shows no even share of the video's frames, as 24 does of 40
  // or, asked for as 48, of 60.
  assert.deepEqual([45, 31, 60, 48, 12].map((given) => of(60, given)), ["30", "30", "30", "30", "12"]);
  assert.deepEqual([40, 45, 55].map((fps) => of(fps)), ["30", "30", "30"]);
  assert.equal(of(25, 50), "25");
  for (const name of ["tiktok", "x", "shopify"]) assert.equal(rateText(rateFor(placeFor(name), outputRate({ fps: 60, baseFps: 60 }), 60)), "60", name);
});

test("a file is not cut at a change that would leave it shorter than its place takes", () => {
  const at = { duration: 90, shots: [{ start: 0 }, { start: 13 }, { start: 24 }], trim: true, fps: 30 };
  assert.deepEqual(trimFor(placeFor("appstore-iphone"), { ...at }), { end: 24, atCut: true, why: "place", limit: 30 });
  assert.deepEqual(trimFor(placeFor("appstore-iphone"), { ...at, seconds: 18 }), { end: 18, atCut: false, why: "asked", limit: 18, least: 15 });
  // A place with no least length is cut there, as before, and one asked for less than its least is as long as asked.
  assert.equal(trimFor(placeFor("tiktok"), { ...at, seconds: 18 }).end, 13);
  assert.equal(trimFor(placeFor("appstore-iphone"), { ...at, seconds: 14 }).end, 13);
  // The least itself is reached with the frame it falls in: 15 s are 449.55 frames
  // of 29.97 a second and 359.64 of 23.976, where the video has them.
  const least = (num, more = {}) => trimFor(placeFor("appstore-iphone"), { ...at, fps: num / 1001, seconds: 15, shots: [{ start: 0 }], ...more }).end;
  assert.deepEqual([least(30000), least(24000), least(30000, { seconds: 14.99 }), least(30000, { seconds: 15.02 })], [15.015, 15.015, 15.015, 15.015]);
  assert.equal(least(30000, { seconds: 14.9 }), 14.882);
  // A video that ends within that frame is whole, and its last frame held to its end.
  assert.equal(trimFor(placeFor("appstore-iphone"), { ...at, duration: 15.005, fps: 30000 / 1001, seconds: 15, shots: [{ start: 0 }] }), null);
  assert.equal(trimFor(placeFor("tiktok"), { ...at, fps: 30000 / 1001, seconds: 15, shots: [{ start: 0 }] }).end, 14.982);
});

test("a silent phone recording at 60 frames a second becomes a preview App Store Connect takes, beside a file for TikTok that keeps its rate and its length", () => {
  const film = phone(path.join(dir, "phone.mp4"), { seconds: 34, cuts: [12, 26] });
  const out = outDir("phone");
  const made = runParams({ video: film, for: "appstore-iphone,360x640", out, json: true, cover: 3 });
  assert.equal(made.status, 0, made.stderr);
  const formats = JSON.parse(made.stdout);
  const [preview, other] = formats.files;
  assert.deepEqual([preview.file, preview.width, preview.height, preview.fps, preview.seconds, preview.pass], ["appstore-iphone.mp4", 886, 1920, 30, 26, true]);
  assert.deepEqual(preview.checks.filter((row) => row.status !== "pass"), []);
  assert.deepEqual([other.fps, other.seconds], [60, 34]);
  // The file itself, as ffprobe reads it.
  const file = path.join(out, "appstore-iphone.mp4");
  const read = probe(file);
  assert.deepEqual([read.video.width, read.video.height, read.video.fps, read.video.baseFps, read.video.codec], [886, 1920, 30, 30, "h264"]);
  assert.deepEqual(read.audio, { codec: "aac", sampleRate: 48000, channels: 2 });
  assert.ok(read.duration <= 30 && Math.abs(read.duration - 26) < 0.05, String(read.duration));
  assert.ok(levelOf(file) > 0 && levelOf(file) <= 40, String(levelOf(file)));
  assert.equal(loudness(file).integrated === null || loudness(file).integrated <= -70, true);
  assert.equal(probe(path.join(out, "360x640.mp4")).audio, undefined);
  assert.equal(preview.lufs, null);
  // What the reports say of it.
  const text = fs.readFileSync(path.join(out, "FORMATS.md"), "utf8");
  for (const words of [
    "| appstore-iphone.mp4 | App Store (iPhone) | 886x1920 | 26.00 s |",
    "| silent track | pass |",
    "The video has no sound, so neither have the files, but for appstore-iphone.mp4: App Store Connect refuses a preview without a sound track, so it has a silent one.",
    "appstore-iphone.mp4 runs at 30 fps, as the App Store takes 30 fps at most: every second frame of the other files' 60.",
    "App Store (iPhone): no cover file is taken there: App Store Connect shows the frame at 5 seconds until you choose another.",
    "| App Store (iPhone) | 15 s to 30 s | 500 MB | 30 at most | 886x1920 or 1920x886, a sound track, 12 Mb/s |",
  ]) assert.ok(text.includes(words), `${words}\n\n${text}`);
  // The check of the folder, and of the file by itself, agree.
  const checked = runParams({ command: "check", target: out, json: true });
  assert.equal(checked.status, 0, checked.stderr);
  const alone = runParams({ command: "check", target: file, for: "appstore-iphone", json: true, out: outDir("phone-check") });
  assert.equal(alone.status, 0, alone.stderr);
  // The recording as it came is refused, each reason by its name.
  const raw = runParams({ command: "check", target: film, for: "appstore-iphone", json: true });
  assert.equal(raw.status, 1);
  assert.deepEqual(JSON.parse(raw.stdout).results[0].checks.filter((row) => row.status === "fail").map((row) => row.name), ["size", "frame rate", "length", "sound"]);
});

test("a part of a recording keeps its own times in a file at half the rate, to the frame it begins and ends with", () => {
  // Fifty frames a second, each with its number, two seconds of them.
  const film = paintedVideo(path.join(dir, "numbers.mp4"), { rate: "50", n: 100, paint: numbered });
  const out = outDir("numbers");
  const made = runParams({ video: film, for: "320x180,appstore-mac", from: 0.5, to: 1.3, out, json: true, mode: "pad" });
  assert.equal(made.status, 0, made.stderr);
  const [own, half] = JSON.parse(made.stdout).files;
  assert.deepEqual([own.fps, half.fps], [50, 25]);
  const all = numbersOf(path.join(out, "320x180.mp4"));
  const every = numbersOf(path.join(out, "appstore-mac.mp4"));
  assert.deepEqual([all[0], all[all.length - 1], all.length], [25, 64, 40]);
  // Half as many, evenly, from the frame on show at 0.5 s on, and no place more
  // for the last of them, which the file leaves out as it does every other one.
  assert.deepEqual(every, Array.from({ length: 20 }, (_, i) => 25 + 2 * i));
  // So it is with a rate that is given.
  const given = outDir("numbers-given");
  const slower = runParams({ video: film, for: "320x180", from: 0.5, to: 1.3, out: given, fps: 25 });
  assert.equal(slower.status, 0, slower.stderr);
  assert.deepEqual(numbersOf(path.join(given, "320x180.mp4")), every);
});

test("a rate asked for that the App Store does not take is held to what it takes there alone, and a preview that is not to be cut is whole and fails its length", () => {
  const film = phone(path.join(dir, "slow.mp4"), { seconds: 31, rate: 10 });
  const out = outDir("slow");
  const made = runParams({ video: film, for: "appstore-iphone,180x390", fps: 60, "no-trim": true, out, json: true });
  assert.equal(made.status, 0, made.stderr);
  const formats = JSON.parse(made.stdout);
  const [preview, other] = formats.files;
  assert.deepEqual([preview.fps, preview.seconds, other.fps, other.seconds], [30, 31, 60, 31]);
  assert.deepEqual(preview.checks.filter((row) => row.status === "fail").map((row) => row.name), ["length"]);
  assert.ok(formats.notes.includes("appstore-iphone.mp4 runs at 30 fps, as the App Store takes 30 fps at most: every second frame of the other files' 60."), formats.notes.join("\n"));
  const alone = runParams({ video: film, for: "appstore-iphone", fps: 60, plan: true, out: outDir("slow-plan"), json: true });
  assert.equal(alone.status, 0, alone.stderr);
  assert.ok(JSON.parse(alone.stdout).notes.includes("The files run at 30 fps and not at the 60 asked for, as the App Store takes 30 fps at most."), alone.stdout);
});

test("a part of a video that has no sound there has a silent track in a preview and none in the other files, a later run keeps the file, and the reports say so", () => {
  // Two seconds of sound under 20 s of picture.
  const film = path.join(dir, "quiet.mp4");
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=292x632:r=10:d=20", "-f", "lavfi", "-i", "sine=f=330:r=48000:d=2", "-map", "0:v", "-map", "1:a", ...ENCODE, ...SOUND, film]);
  const out = outDir("quiet");
  const call = { video: film, from: 4, to: 19.5, out };
  const made = runParams({ ...call, for: "appstore-iphone,180x390" });
  assert.equal(made.status, 0, made.stderr);
  assert.match(made.stdout, /^ {2}appstore-iphone\.mp4 .* silent track$/m);
  assert.match(made.stdout, /^ {2}180x390\.mp4 .* no sound$/m);
  assert.ok(made.stdout.includes("Note: quiet.mp4 has no sound in the part from 4.00 s to 19.50 s, so the files have none, but for the silent track of appstore-iphone.mp4."), made.stdout);
  const [picture, sound] = inFile(path.join(out, "appstore-iphone.mp4"));
  assert.equal(sound.kind, "audio");
  assert.ok(Math.abs(sound.seconds - picture.seconds) < 0.05, `${sound.seconds} s of sound under ${picture.seconds} s`);
  assert.deepEqual(inFile(path.join(out, "180x390.mp4")).map((s) => s.kind), ["video"]);
  const words = "The video has no sound in this part, so neither have the files, but for appstore-iphone.mp4: App Store Connect refuses a preview without a sound track, so it has a silent one.";
  const text = () => fs.readFileSync(path.join(out, "FORMATS.md"), "utf8");
  assert.ok(text().includes(words), text());
  assert.match(text(), /^\| 180x390\.mp4 .* no sound \| pass \|$/m);
  // The next run makes another file and keeps this one, whose track is still said to be silent.
  const next = runParams({ ...call, for: "90x196", json: true });
  assert.equal(next.status, 0, next.stderr);
  const kept = JSON.parse(next.stdout).files.find((file) => file.place === "appstore-iphone");
  assert.deepEqual([kept.earlier, kept.silentTrack, kept.pass], [true, true, true]);
  assert.ok(text().includes(words), text());
  assert.match(text(), /^\| appstore-iphone\.mp4 .* silent track \|/m);
});

test("the sound of a preview goes on to the end of its picture, silent where the recording's own ends first", () => {
  const film = path.join(dir, "ends.mp4");
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=292x632:r=10:d=16", "-f", "lavfi", "-i", "sine=f=330:r=48000:d=5", "-map", "0:v", "-map", "1:a", ...ENCODE, ...SOUND, film]);
  const out = outDir("ends");
  const made = runParams({ video: film, for: "appstore-iphone,180x390", out, json: true });
  assert.equal(made.status, 0, made.stderr);
  const [file] = JSON.parse(made.stdout).files;
  assert.deepEqual([file.pass, file.silentTrack], [true, undefined]);
  assert.ok(Math.abs(file.lufs + 14) <= 0.5, String(file.lufs));
  const [picture, sound] = inFile(path.join(out, "appstore-iphone.mp4"));
  assert.ok(Math.abs(sound.seconds - picture.seconds) < 0.05, `${sound.seconds} s of sound under ${picture.seconds} s`);
  // Another place's file has the sound as long as it is.
  assert.ok(inFile(path.join(out, "180x390.mp4"))[1].seconds < 5.1);
});

test("a recording that states a sound track and has nothing in it is one without sound: a run makes its files, and a check for the App Store fails its sound", () => {
  // As a recorder leaves it that opened a track and got no sound for it.
  const films = [["empty.mp4", ["-movflags", "+empty_moov+frag_keyframe"]], ["empty.mkv", []], ["empty.ts", []]].map(([name, how]) => {
    const film = path.join(dir, name);
    ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=292x632:r=10:d=2", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo,atrim=end_sample=0", "-map", "0:v", "-map", "1:a", ...ENCODE, "-c:a", "aac", ...how, film]);
    assert.deepEqual(inFile(film).map((s) => `${s.kind} ${s.packets}`), ["video 20", "audio 0"], name);
    return film;
  });
  for (const film of films) {
    const out = outDir(`empty-${path.extname(film).slice(1)}`);
    const made = runParams({ video: film, for: "appstore-iphone,180x390", out, json: true });
    assert.equal(made.status, 0, made.stderr);
    const formats = JSON.parse(made.stdout);
    assert.deepEqual([formats.source.sound, formats.source.firstSoundEmpty], [null, undefined], film);
    assert.deepEqual(formats.files.map((file) => Boolean(file.silentTrack)), [true, false]);
    assert.deepEqual(inFile(path.join(out, "180x390.mp4")).map((s) => s.kind), ["video"]);
  }
  const sound = (target, place) => {
    const checked = runParams({ command: "check", target, for: place, json: true });
    return JSON.parse(checked.stdout).results[0].checks.filter((row) => row.name === "sound").map((row) => `${row.status}: ${row.found}`);
  };
  assert.deepEqual(sound(films[0], "appstore-iphone"), ["fail: a sound track that holds nothing"]);
  // The words of a place that asks for no sound track stay as they were.
  assert.deepEqual(sound(films[0], "180x390"), []);
});

test("a transport stream whose sound comes so late that ffmpeg finds no rate for it keeps its sound", () => {
  // Past the first 5 MB, which ffmpeg looks through as it opens a file, the track
  // looks as an empty one does.
  const film = path.join(dir, "late.ts");
  ffmpeg(["-f", "lavfi", "-i", "nullsrc=s=640x360:r=30:d=6,geq=random(1)*255:128:128", "-itsoffset", "4", "-f", "lavfi", "-i", "sine=f=330:r=48000:d=2", "-map", "0:v", "-map", "1:a", "-c:v", "libx264", "-preset", "ultrafast", "-qp", "14", "-pix_fmt", "yuv420p", "-c:a", "aac", film]);
  assert.equal(probe(film).audio.sampleRate, 0, "the film is the one meant");
  const made = runParams({ video: film, for: "180x320", out: outDir("late-ts"), json: true });
  assert.equal(made.status, 0, made.stderr);
  const { files, source, notes } = JSON.parse(made.stdout);
  assert.ok(source.sound && files[0].lufs !== null && files[0].lufs > -30, notes.join("\n"));
});

test("the first of several sound tracks that holds nothing is said to, as the files have no other's sound", () => {
  const film = path.join(dir, "second.mkv");
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=292x632:r=10:d=2", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo,atrim=end_sample=0", "-f", "lavfi", "-i", "sine=f=330:r=48000:d=2", "-map", "0:v", "-map", "1:a", "-map", "2:a", ...ENCODE, "-c:a", "aac", film]);
  const made = runParams({ video: film, for: "180x390", out: outDir("second"), json: true });
  assert.equal(made.status, 0, made.stderr);
  const { notes, source } = JSON.parse(made.stdout);
  assert.deepEqual([source.sound, source.firstSoundEmpty], [null, true]);
  const said = ["The first of the video's 2 sound tracks, the one the files would have, holds no sound, so the files have none. To keep the sound of another, mix the tracks into one first."];
  assert.deepEqual(notes.filter((note) => /sound track/.test(note)), said);
  // The same in an MPEG-TS, which is read from a copy that leaves such a track out.
  const stream = path.join(dir, "second.ts");
  ffmpeg(["-i", film, "-map", "0", "-c", "copy", stream]);
  const read = runParams({ video: stream, for: "180x390", out: outDir("second-ts"), json: true });
  assert.equal(read.status, 0, read.stderr);
  assert.deepEqual([JSON.parse(read.stdout).source.sound, JSON.parse(read.stdout).source.firstSoundEmpty], [null, true]);
  assert.deepEqual(JSON.parse(read.stdout).notes.filter((note) => /sound track/.test(note)), said);
  // A preview of it has its silent track, and no report says that the video has no sound.
  const out = outDir("second-preview");
  const both = runParams({ video: film, for: "appstore-iphone,180x390", out, json: true });
  assert.equal(both.status, 0, both.stderr);
  assert.ok(JSON.parse(both.stdout).notes.some((note) => note.includes("holds no sound, so the files have none, but for the silent track of appstore-iphone.mp4. To keep")), both.stdout);
  const text = fs.readFileSync(path.join(out, "FORMATS.md"), "utf8");
  assert.ok(text.includes("The video's first sound track holds no sound, so neither do the files, but for appstore-iphone.mp4: App Store Connect refuses a preview without a sound track, so it has a silent one."), text);
});

test("a recording with sound keeps it, set to the loudness asked for, at the rate Apple names", () => {
  // Noise, another on each side, as the encoder of ffmpeg 4.4 gives a lone
  // tone fewer bits than it is asked for.
  const film = phone(path.join(dir, "talks.mp4"), { seconds: 17, rate: 30, sound: "aevalsrc=0.6*random(0)-0.3|0.6*random(1)-0.3:s=48000" });
  const out = outDir("talks");
  const made = runParams({ video: film, for: "appstore-iphone", out, json: true });
  assert.equal(made.status, 0, made.stderr);
  const [file] = JSON.parse(made.stdout).files;
  assert.deepEqual([file.pass, file.fps, file.seconds > 16.9], [true, 30, true]);
  assert.ok(Math.abs(file.lufs + 14) <= 0.5, String(file.lufs));
  const bits = Number(spawnSync("ffprobe", ["-v", "error", "-select_streams", "a:0", "-show_entries", "stream=bit_rate", "-of", "csv=p=0", path.join(out, file.file)], { encoding: "utf8" }).stdout);
  assert.ok(bits > 200_000 && bits < 300_000, String(bits));
  assert.ok(!fs.readFileSync(path.join(out, "FORMATS.md"), "utf8").includes("silent track"));
});

test("a video shorter than a preview may be is made and fails its length alone, in words that say what is asked for", () => {
  const film = phone(path.join(dir, "brief.mp4"), { seconds: 6, rate: 30 });
  const out = outDir("brief");
  const made = runParams({ video: film, for: "appstore-iphone", out, json: true });
  assert.equal(made.status, 0, made.stderr);
  const [file] = JSON.parse(made.stdout).files;
  assert.deepEqual([file.pass, file.checks.filter((row) => row.status === "fail").map((row) => row.name)], [false, ["length"]]);
  const text = fs.readFileSync(path.join(out, "FORMATS.md"), "utf8");
  assert.ok(text.includes("- appstore-iphone.mp4 is 6.00 s, outside what App Store (iPhone) takes (15 to 30 s)."), text);
  // It is the only file, and has a sound track, though a silent one.
  assert.ok(text.includes("\nThe video has no sound. App Store Connect refuses a preview without a sound track, so appstore-iphone.mp4 has a silent one.\n"), text);
  // What it was measured for, and no more: its page asks for no shape apart from
  // the size, and for nothing on where the index stands.
  assert.ok(text.includes("\nEvery file was measured against its place's limits: size, frame rate, length, file size and codecs. "), text);
  const checked = runParams({ command: "check", target: path.join(out, "appstore-iphone.mp4"), for: "appstore-iphone", out: outDir("brief-check") });
  assert.equal(checked.status, 1, checked.stderr);
  assert.ok(fs.readFileSync(path.join(outDir("brief-check"), "CHECK.md"), "utf8").includes("\nEach file was measured against its place's limits, as the pages named here state them. "));
});

test("a recording of another device than the one asked for is said to be, once, and one of the device is not", () => {
  const notesOf = (width, height, places) => {
    const film = phone(path.join(dir, `d${width}x${height}.mp4`), { seconds: 1, rate: 30, width, height });
    const made = runParams({ video: film, for: places, plan: true, json: true, out: outDir(`d${width}x${height}-${places.replace(/,/g, "-")}`) });
    assert.equal(made.status, 0, made.stderr);
    return JSON.parse(made.stdout).notes.filter((note) => /preview/.test(note));
  };
  assert.deepEqual(notesOf(292, 632, "appstore-iphone,appstore-ipad"), ["The picture is nearer the shape of an iPhone's preview (886x1920) than of an iPad's (1200x1600), so appstore-ipad.mp4 crops or pads much of it. Apple asks for a recording of the app on the device the preview is for."]);
  assert.deepEqual(notesOf(480, 640, "appstore-iphone"), ["The picture is nearer the shape of an iPad's preview (1200x1600) than of an iPhone's (886x1920), so appstore-iphone.mp4 crops or pads much of it. Apple asks for a recording of the app on the device the preview is for."]);
  assert.deepEqual(notesOf(640, 480, "appstore-mac"), ["The picture is nearer the shape of an iPad's preview (1600x1200) than of a Mac's (1920x1080), so appstore-mac.mp4 crops or pads much of it. Apple asks for a recording of the app on the device the preview is for."]);
  // An iPhone Duo's screen has the shape of an 11-inch iPad's, and no size of its
  // own in the App Store, so which of the two it is stays open.
  const duo = (size) => [`The picture has the shape of an iPhone Duo's screen, and of an 11-inch iPad's. App Store Connect takes a preview for the Duo in ${size} too, so appstore-iphone.mp4 crops or pads much of it. A recording of an iPad belongs in appstore-ipad.`];
  assert.deepEqual(notesOf(508, 350, "appstore-iphone"), duo("1920x886"));
  assert.deepEqual(notesOf(350, 498, "appstore-iphone"), duo("886x1920"));
  assert.deepEqual(notesOf(508, 350, "appstore-ipad"), []);
  // A MacBook's screen, and an iPad mini's lying down, which has nearly its shape.
  assert.deepEqual(notesOf(604, 392, "appstore-mac"), []);
  assert.deepEqual(notesOf(604, 396, "appstore-ipad"), []);
});

test("a file that keeps the picture's shape has a preview's exact size where the recording is of that device", () => {
  const film = phone(path.join(dir, "fit.mp4"), { seconds: 2, rate: 30, width: 390, height: 844 });
  const made = runParams({ video: film, for: "appstore-iphone,1080x1920", mode: "fit", out: outDir("fit"), json: true });
  assert.equal(made.status, 0, made.stderr);
  const { files: [file, other], notes } = JSON.parse(made.stdout);
  assert.deepEqual([file.width, file.height, other.width, other.height], [886, 1920, 888, 1920]);
  assert.ok(!notes.some((note) => /exact size/.test(note)), notes.join("\n"));
  // One of another shape has not, and the run says why its file fails.
  const wide = phone(path.join(dir, "wide.mp4"), { seconds: 2, rate: 30, width: 640, height: 400 });
  const call = { video: wide, for: "appstore-mac,appstore-ipad,square", mode: "fit", json: true };
  const kept = runParams({ ...call, out: outDir("fit-wide") });
  assert.equal(kept.status, 0, kept.stderr);
  const second = JSON.parse(kept.stdout);
  assert.deepEqual(second.files.map((one) => `${one.width}x${one.height}`), ["1728x1080", "1600x1000", "1080x676"]);
  const said = (will) => `App Store Connect takes a preview in its exact size alone, and --mode fit keeps the picture's shape, so appstore-mac.mp4 ${will} 1728x1080 where it takes 1920x1080, and appstore-ipad.mp4 1600x1000 where it takes 1600x1200. Use --mode pad to show the whole picture in the size it takes.`;
  assert.ok(second.notes.includes(said("is")), second.notes.join("\n"));
  const planned = runParams({ ...call, plan: true, out: outDir("fit-wide-plan") });
  assert.equal(planned.status, 0, planned.stderr);
  assert.ok(JSON.parse(planned.stdout).notes.includes(said("will be")), planned.stdout);
});
