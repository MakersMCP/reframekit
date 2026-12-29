"use strict";

// The App Store's previews: the exact size each kind of device takes, what App
// Store Connect refuses a file over, a rate of their own beside places that take
// 60 frames a second, and a silent sound track where the recording has none.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { ffmpeg, dir, runParams, outDir, probe, loudness, paintedVideo, numbered, numbersOf, ENCODE, SOUND } = require("./helpers");
const { PLACES, NAMES, SOCIAL, SHOPS, PREVIEWS, parsePlaces, placeFor, sized, shapeWords, safeAreaFor } = require("../skills/reframekit/scripts/lib/places");
const { checkFile, placesForShape } = require("../skills/reframekit/scripts/lib/check");
const { outputRate, rateFor, rateText, trimFor } = require("../skills/reframekit/scripts/lib/render");

const DEVICES = ["appstore-iphone", "appstore-ipad", "appstore-mac"];

const size = (name, width, height) => {
  const place = sized(placeFor(name), { width, height });
  return `${place.width}x${place.height}`;
};

// What probe() gives of a preview that is right in every way, as far as the
// check reads it, with `v`, `a` and the rest of it as a test wants them.
const preview = ({ v = {}, a = {}, ...more } = {}) => ({
  formatName: "mov,mp4,m4a,3gp,3g2,mj2", duration: 24, bytes: 30_000_000, bitRate: 1e7, audioTracks: 1,
  video: { codec: "h264", profile: "High", level: 40, pixFmt: "yuv420p", displayWidth: 886, displayHeight: 1920, sar: "1:1", rotation: 0, fps: 30, baseFps: 30, variable: false, bitRate: 1e7, fieldOrder: "progressive", ...v },
  audio: a && { codec: "aac", sampleRate: 48000, channels: 2, bitRate: 256000, ...a }, ...more,
});
const LAYOUT = { faststart: true, shiftingEdits: 0 };
const rowsOf = (name, info, layout = LAYOUT) => checkFile("x.mp4", placeFor(name), { info, layout });
const odd = (name, info, layout = LAYOUT) => rowsOf(name, info, layout).filter((row) => !/^(pass|info)$/.test(row.status)).map((row) => `${row.name}: ${row.status}, ${row.found} (${row.expected})`);

// The level an H.264 states, as ffprobe reads it: 40 is 4.0.
const levelOf = (file) => Number(spawnSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=level", "-of", "csv=p=0", file], { encoding: "utf8" }).stdout.trim());

// A recording of a phone's screen in the phone's shape: `seconds` at 60 frames a
// second with no sound, a new screen at each of `cuts`, and a box that moves.
function phone(file, { seconds, cuts = [], width = 292, height = 632, rate = 60, sound = false }) {
  const at = [0, ...cuts, seconds];
  const colors = ["0x203050", "0xe0e4ec", "0x30604a", "0xd8c8a0"];
  const inputs = at.slice(1).flatMap((end, i) => ["-f", "lavfi", "-i", `color=c=${colors[i % 4]}:s=${width}x${height}:r=${rate}:d=${end - at[i]}`]);
  const count = at.length - 1;
  const joined = `${Array.from({ length: count }, (_, i) => `[${i}]`).join("")}concat=n=${count}:v=1:a=0[g];color=c=0xff8000:s=40x40:r=${rate}:d=${seconds}[b];[g][b]overlay=x='20+${width - 80}*abs(mod(t,4)/2-1)':y=${height / 2}[v]`;
  ffmpeg([...inputs, ...(sound ? ["-f", "lavfi", "-i", `sine=f=330:r=48000:d=${seconds}`] : []), "-filter_complex", joined, "-map", "[v]", ...(sound ? ["-map", `${count}:a`, ...SOUND] : []), ...ENCODE, file]);
  return file;
}

test("the App Store's three are asked for by their names, and stand for none of the words that name several places", () => {
  assert.deepEqual(PREVIEWS, DEVICES);
  assert.deepEqual([...SOCIAL, "pinterest", ...SHOPS, ...PREVIEWS], NAMES);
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
  for (const duration of [14.98, 30.03]) assert.deepEqual(odd("appstore-iphone", preview({ duration })), [`length: fail, ${duration.toFixed(2)} s (15 to 30 s)`]);
  for (const duration of [15, 30]) assert.deepEqual(odd("appstore-iphone", preview({ duration })), []);
  assert.deepEqual(odd("appstore-iphone", preview({ v: { fps: 59.94 } })), ["frame rate: fail, 59.94 fps (30 fps at most)"]);
  assert.deepEqual(odd("appstore-iphone", preview({ bytes: 500_000_001 })), ["file size: fail, 500.0 MB (500 MB at most)"]);
  assert.deepEqual(odd("appstore-iphone", preview({ v: { codec: "hevc", profile: "Main", level: 123 } })), ["video codec: fail, hevc (H.264 or ProRes 422 HQ)"]);
  assert.deepEqual(odd("appstore-iphone", preview({ a: null, audioTracks: 0 })), ["sound: fail, no sound track (a sound track, which may be silent)"]);
  assert.deepEqual(odd("appstore-iphone", preview({ a: { channels: 1 } })), ["channels: fail, 1 (stereo)"]);
  assert.deepEqual(odd("appstore-iphone", preview({ a: { channels: 6 } })), ["channels: fail, 6 (stereo)"]);
  assert.deepEqual(odd("appstore-iphone", preview({ a: { sampleRate: 96000 } })), ["sample rate: fail, 96 kHz (44.1 or 48 kHz)"]);
  assert.deepEqual(odd("appstore-iphone", preview({ a: { codec: "opus" } })), ["audio codec: fail, opus (AAC)"]);
  // Left and right as two tracks of one channel each are stereo there too.
  assert.deepEqual(odd("appstore-iphone", preview({ a: { channels: 1 }, audioTracks: 2 })), []);
  // How it is encoded is a warning.
  assert.deepEqual(odd("appstore-iphone", preview({ v: { level: 51, bitRate: 24e6 } })), ["profile and level: warn, High 5.1 (High 4.0 at most)", "video bit rate: warn, 24.0 Mb/s (12 Mb/s at most)"]);
  assert.deepEqual(odd("appstore-iphone", preview({ v: { profile: "High 4:2:2", pixFmt: "yuv422p" } })), ["profile and level: warn, High 4:2:2 4.0 (High 4.0 at most)", "chroma: warn, yuv422p (4:2:0 (yuv420p))"]);
  // A file whose level ffprobe cannot tell is not said to be over it.
  assert.deepEqual(odd("appstore-iphone", preview({ v: { level: -99 } })), []);
});

test("an editor's ProRes 422 HQ is taken as Apple takes it, with PCM too, and no other ProRes", () => {
  const prores = (v = {}, a = {}) => preview({ v: { codec: "prores", profile: "HQ", level: -99, pixFmt: "yuv422p10le", bitRate: 2.2e8, ...v }, a, bytes: 4e8 });
  assert.deepEqual(odd("appstore-iphone", prores()), []);
  assert.deepEqual(odd("appstore-iphone", prores({}, { codec: "pcm_s16le" })), []);
  assert.deepEqual(odd("appstore-iphone", prores({}, { codec: "pcm_s24be", sampleRate: 44100 })), []);
  assert.deepEqual(odd("appstore-iphone", prores({ profile: "Standard" })), ["video codec: fail, prores Standard (H.264 or ProRes 422 HQ)"]);
  assert.deepEqual(odd("appstore-iphone", preview({ a: { codec: "pcm_s16le" } })), ["audio codec: fail, pcm_s16le (AAC)"]);
  // One bit rate is H.264's alone, and a place that takes no ProRes still warns of its colors.
  assert.ok(!rowsOf("appstore-iphone", prores()).some((row) => row.name === "video bit rate"));
  assert.ok(odd("x", preview({ v: { codec: "prores", profile: "HQ", pixFmt: "yuv422p10le" } })).some((row) => row.startsWith("chroma: warn")));
});

test("where the index stands and an edit list, which every file of an Apple editor has, are no matter to App Store Connect, which opens the file itself", () => {
  const editor = { faststart: false, shiftingEdits: 2, editLists: 2 };
  assert.deepEqual(odd("appstore-iphone", preview(), editor), []);
  assert.deepEqual(odd("x", preview({ v: { displayWidth: 1920, displayHeight: 1080 } }), editor).map((row) => row.split(":")[0]), ["index first", "edit lists"]);
});

test("a place that takes 30 frames a second gets every second frame of a faster video, and its own of any other", () => {
  const of = (fps, given) => rateText(rateFor(placeFor("appstore-iphone"), outputRate({ fps, baseFps: fps }, given)));
  assert.deepEqual([24, 25, 29.97, 30, 48, 50, 59.94, 60, 120].map((fps) => of(fps)), ["24", "25", "30000/1001", "30", "24", "25", "30000/1001", "30", "30"]);
  // A rate that has no half a person would want is held to the most.
  assert.deepEqual([45, 31, 60, 12].map((given) => of(60, given)), ["30", "30", "30", "12"]);
  for (const name of ["tiktok", "x", "shopify"]) assert.equal(rateText(rateFor(placeFor(name), outputRate({ fps: 60, baseFps: 60 }))), "60", name);
});

test("a file is not cut at a change that would leave it shorter than its place takes", () => {
  const at = { duration: 90, shots: [{ start: 0 }, { start: 13 }, { start: 24 }], trim: true, fps: 30 };
  assert.deepEqual(trimFor(placeFor("appstore-iphone"), { ...at }), { end: 24, atCut: true, why: "place", limit: 30 });
  assert.deepEqual(trimFor(placeFor("appstore-iphone"), { ...at, seconds: 18 }), { end: 18, atCut: false, why: "asked", limit: 18, least: 15 });
  // A place with no least length is cut there, as before, and one asked for less than its least is as long as asked.
  assert.equal(trimFor(placeFor("tiktok"), { ...at, seconds: 18 }).end, 13);
  assert.equal(trimFor(placeFor("appstore-iphone"), { ...at, seconds: 14 }).end, 13);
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
  // Half as many, evenly, from the frame on show at 0.5 s on.
  assert.equal(every.length, 20);
  assert.ok(every[0] === 25 || every[0] === 26, String(every[0]));
  for (let i = 1; i < every.length; i++) assert.equal(every[i] - every[i - 1], 2, every.join(" "));
});

test("a recording with sound keeps it, set to the loudness asked for, at the rate Apple names", () => {
  const film = phone(path.join(dir, "talks.mp4"), { seconds: 17, rate: 30, sound: true });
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
  assert.ok(fs.readFileSync(path.join(out, "FORMATS.md"), "utf8").includes("- appstore-iphone.mp4 is 6.00 s, outside what App Store (iPhone) takes (15 to 30 s)."));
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
  // A MacBook's screen, and an iPad mini's lying down, which has nearly its shape.
  assert.deepEqual(notesOf(604, 392, "appstore-mac"), []);
  assert.deepEqual(notesOf(604, 396, "appstore-ipad"), []);
});

test("a file that keeps the picture's shape has a preview's exact size where the recording is of that device", () => {
  const film = phone(path.join(dir, "fit.mp4"), { seconds: 2, rate: 30, width: 390, height: 844 });
  const made = runParams({ video: film, for: "appstore-iphone,1080x1920", mode: "fit", out: outDir("fit"), json: true });
  assert.equal(made.status, 0, made.stderr);
  const [file, other] = JSON.parse(made.stdout).files;
  assert.deepEqual([file.width, file.height, other.width, other.height], [886, 1920, 888, 1920]);
});
