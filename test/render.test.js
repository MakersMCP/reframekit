"use strict";

// Whole runs on made videos: the files have the size, length, frame rate
// and sound asked for, the window shows the moving box, the sound stays on
// its frame, places that need the same file share one encode, long videos
// are cut at a shot change, padded pictures sit on their color, fit keeps
// the shape, an edited crop.json is rendered as written, and a file limit
// is met with two passes.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { spawnSync } = require("node:child_process");
const { fixture, ffmpeg, probe, inFile, loudness, frameAt, cli, outDir, dir, CLI, ENCODE, SOUND, TWO_SHOTS, paintedVideo, recording, goesOn, numbered, numbersOf, fieldByField, windowFrames, knows } = require("./helpers");
const { layoutOf } = require("../skills/reframekit/scripts/lib/check");
const { encodeJob, jobsFor, outputRate, sizeLimit } = require("../skills/reframekit/scripts/lib/render");
const { probe: kitProbe, framesPast } = require("../skills/reframekit/scripts/lib/ffmpeg");
const { asNine } = require("./fixtures/nine");
const { parsePlaces } = require("../skills/reframekit/scripts/lib/places");

const white = (r, g, b) => r > 200 && g > 200 && b > 200;
const yellow = (r, g, b) => r > 200 && g > 160 && b < 90;

test("two shots in 9:16, 4:5 and 1:1: sizes, length, sound at -14 LUFS, and the box in the window", () => {
  const file = fixture("twoShots");
  const out = outDir("two");
  const run = cli([file, "--for", "360x640,432x540,480x480", "--out", out, "--json"]);
  assert.equal(run.status, 0, run.stderr);
  const formats = JSON.parse(run.stdout);
  assert.deepEqual(formats.files.map((f) => f.file), ["360x640.mp4", "432x540.mp4", "480x480.mp4"]);
  for (const f of formats.files) {
    const info = probe(path.join(out, f.file));
    assert.equal(`${info.video.width}x${info.video.height}`, f.place);
    assert.ok(Math.abs(info.duration - 4) < 0.01, `${f.file} is ${info.duration} s`);
    assert.equal(info.video.fps, 30);
    assert.equal(info.video.codec, "h264");
    assert.equal(info.video.pixFmt, "yuv420p");
    assert.equal(info.video.color, "tv bt709 bt709 bt709", `${f.file}: range, matrix, transfer and primaries`);
    assert.deepEqual([info.audio.codec, info.audio.sampleRate, info.audio.channels], ["aac", 48000, 2]);
    const l = loudness(path.join(out, f.file));
    assert.ok(Math.abs(l.integrated + 14) <= 0.5, `${f.file}: ${l.integrated} LUFS`);
    assert.ok(l.truePeak <= -1, `${f.file}: true peak ${l.truePeak}`);
    const lay = layoutOf(path.join(out, f.file));
    assert.equal(lay.faststart, true);
    assert.equal(lay.shiftingEdits, 0);
    assert.ok(fs.existsSync(path.join(out, f.cover)));
    // The box: whole in the window at every second of the first shot,
    // the second shot's box too.
    for (const t of [0.5, 1, 1.5, 3]) {
      const frame = frameAt(path.join(out, f.file), t);
      const box = TWO_SHOTS.box(t);
      const scale = frame.height / 360;
      const seen = frame.count(t < 2 ? white : yellow);
      const whole = box.w * box.h * scale * scale;
      assert.ok(seen > whole * 0.8, `${f.file} at ${t} s shows ${seen} of the box's ${Math.round(whole)} pixels`);
    }
  }
  for (const name of ["crop.json", "sheet.png", "formats.json", "FORMATS.md"]) assert.ok(fs.existsSync(path.join(out, name)), name);
  const md = fs.readFileSync(path.join(out, "FORMATS.md"), "utf8");
  assert.match(md, /not faces or objects/);
  assert.doesNotMatch(md, /\u2014|\u2013/);
});

test("TikTok, Reels and Shorts share one encode, and the sound lands on its frame", () => {
  const file = fixture("fourShots");
  const out = outDir("vertical");
  const run = cli([file, "--for", "tiktok,reels,shorts", "--mode", "center", "--out", out, "--json"]);
  assert.equal(run.status, 0, run.stderr);
  const formats = JSON.parse(run.stdout);
  assert.deepEqual(formats.files.map((f) => [f.file, f.sameAs]), [["tiktok.mp4", null], ["reels.mp4", "tiktok.mp4"], ["shorts.mp4", "tiktok.mp4"]]);
  const a = fs.readFileSync(path.join(out, "tiktok.mp4"));
  assert.ok(a.equals(fs.readFileSync(path.join(out, "reels.mp4"))));
  const info = probe(path.join(out, "tiktok.mp4"));
  assert.equal(`${info.video.width}x${info.video.height}`, "1080x1920");
  assert.ok(Math.abs(info.duration - 12) < 0.01, `${info.duration} s`);
  assert.ok(formats.files.every((f) => f.pass), JSON.stringify(formats.files.map((f) => f.checks.filter((c) => c.status === "fail"))));
  // A click near full scale, raised to -14 LUFS and encoded at Instagram's
  // 128 kb/s, still peaks under -1 dBTP.
  const l = loudness(path.join(out, "tiktok.mp4"));
  assert.ok(Math.abs(l.integrated + 14) <= 0.5, `${l.integrated} LUFS`);
  assert.ok(l.truePeak <= -1, `true peak ${l.truePeak}`);
  // The click at 1 s and the flash on the frame at 1 s stay together.
  const pcm = spawnSync("ffmpeg", ["-v", "error", "-i", path.join(out, "tiktok.mp4"), "-map", "0:a", "-ac", "1", "-f", "f32le", "-"], { maxBuffer: 64 * 1024 * 1024 }).stdout;
  let peak = 0;
  let at = 0;
  for (let i = 0; i < 48000 * 3; i++) {
    const v = Math.abs(pcm.readFloatLE(4 * i));
    if (v > peak) {
      peak = v;
      at = i;
    }
  }
  assert.ok(Math.abs(at / 48000 - 1) < 0.004, `the click is at ${at / 48000} s`);
  const flash = frameAt(path.join(out, "tiktok.mp4"), 1.0);
  assert.ok(flash.count(white) > flash.width * flash.height * 0.5, "the flash is on the frame at 1 s");
});

test("a video longer than asked is cut at a shot change, or at the limit with a fade when none is near", () => {
  const file = fixture("fourShots");
  const atCut = cli([file, "--for", "320x180", "--seconds", "7", "--out", outDir("cut-7"), "--json"]);
  assert.equal(atCut.status, 0, atCut.stderr);
  const f7 = JSON.parse(atCut.stdout).files[0];
  assert.deepEqual([f7.trimmed.end, f7.trimmed.atCut], [6, true]);
  assert.ok(Math.abs(probe(path.join(outDir("cut-7"), "320x180.mp4")).duration - 6) < 0.01);
  const atLimit = cli([file, "--for", "320x180", "--seconds", "5", "--out", outDir("cut-5"), "--json"]);
  assert.equal(atLimit.status, 0, atLimit.stderr);
  const f5 = JSON.parse(atLimit.stdout).files[0];
  assert.deepEqual([f5.trimmed.end, f5.trimmed.atCut], [5, false]);
  const last = frameAt(path.join(outDir("cut-5"), "320x180.mp4"), 4.95);
  assert.ok(last.count((r, g, b) => r + g + b < 30) > last.width * last.height * 0.9, "it fades to black");
  const md = fs.readFileSync(path.join(outDir("cut-5"), "FORMATS.md"), "utf8");
  assert.match(md, /ends at 5\.00 s, with a half second fade/);
});

test("a file too long for its place ends just before a shot change on the place's limit or in its last tenth of a second, not at the shot change before it, and FORMATS.md says so", () => {
  const { trimFor } = require("../skills/reframekit/scripts/lib/render");
  const { formatsMarkdown } = require("../skills/reframekit/scripts/lib/report");
  const { placeFor } = require("../skills/reframekit/scripts/lib/places");
  // 200 s with a shot change every 20 s, as an edit on round seconds has:
  // X takes 140 s, TikTok 180 s, and each file ends a tenth of a second
  // under, on a frame at 25 fps.
  const shots = (...starts) => starts.map((start, i) => ({ n: i + 1, start }));
  const every20 = shots(0, 20, 40, 60, 80, 100, 120, 140, 160, 180);
  const at = (name, list, extra = {}) => trimFor(placeFor(name), { duration: 200, shots: list, trim: true, fps: 25, ...extra });
  assert.deepEqual(at("x", every20), { end: 139.88, atCut: true, before: 140, why: "place", limit: 140 });
  assert.deepEqual(at("tiktok", every20), { end: 179.88, atCut: true, before: 180, why: "place", limit: 180 });
  // A shot change inside that tenth, with none in the 30% before it.
  assert.deepEqual(at("x", shots(0, 70, 139.95)), { end: 139.88, atCut: true, before: 139.95, why: "place", limit: 140 });
  // One that leaves that tenth ends the file at it, as before; past the
  // limit, it is no shot change of the file.
  assert.deepEqual(at("x", shots(0, 100, 139.9)), { end: 139.9, atCut: true, why: "place", limit: 140 });
  assert.deepEqual(at("x", shots(0, 120, 140.04)), { end: 120, atCut: true, why: "place", limit: 140 });
  // At 29.97 fps no frame starts on a round second: a cut on 140 s falls
  // on the frame 4196, at 140.007 s, which counts as on the limit. The
  // frame after it does not, nor a frame past the limit at 23.976 fps.
  const rate = (r) => ({ fps: r, videoFps: r });
  const ntsc = shots(0, 40.007, 80.013, 120.02, 140.007);
  assert.deepEqual(at("x", ntsc, { duration: 149.983, ...rate(30000 / 1001) }), { end: 139.873, atCut: true, before: 140.007, why: "place", limit: 140 });
  assert.deepEqual(at("x", shots(0, 120.02, 140.04), rate(30000 / 1001)), { end: 120.02, atCut: true, why: "place", limit: 140 });
  assert.deepEqual(at("x", shots(0, 120.012, 140.014), rate(24000 / 1001)), { end: 139.89, atCut: true, before: 140.014, why: "place", limit: 140 });
  assert.deepEqual(at("x", shots(0, 120.012, 140.056), rate(24000 / 1001)), { end: 120.012, atCut: true, why: "place", limit: 140 });
  assert.deepEqual(at("x", shots(0, 120.003, 140.007), rate(60000 / 1001)), { end: 139.89, atCut: true, before: 140.007, why: "place", limit: 140 });
  // At 29.97 fps the first frame after 33 s is at 33.033 s, nearly a frame
  // past, kept to the millisecond as no more than a frame is: it counts,
  // and the one after it, at 33.066 s, does not.
  const asked = { duration: 40, seconds: 33, ...rate(30000 / 1001) };
  assert.deepEqual(at("youtube", shots(0, 30.03, 33.033), asked), { end: 33, atCut: true, before: 33.033, why: "asked", limit: 33 });
  assert.deepEqual(at("youtube", shots(0, 30.03, 33.066), asked), { end: 30.03, atCut: true, why: "asked", limit: 33 });
  // A frame of the video, not of the files: a video at 19.98 fps, whose
  // files run at 30, has its cut on 140 s at 140.04 s, more than a frame
  // of the files past the limit.
  assert.deepEqual(at("x", shots(0, 120.02, 140.04), { fps: 30, videoFps: 20000 / 1001 }), { end: 139.9, atCut: true, before: 140.04, why: "place", limit: 140 });
  // --seconds keeps no tenth: a shot change on it ends the file there.
  assert.deepEqual(at("youtube", every20, { seconds: 60 }), { end: 60, atCut: true, why: "asked", limit: 60 });
  const file = { place: "x", label: "X", file: "x.mp4", cover: "x-cover.jpg", width: 1920, height: 1080, seconds: 139.88, bytes: 9e6, lufs: -14, truePeak: -2, normalization: "linear", pass: true, checks: [], trimmed: at("x", every20), coverAt: 139.78, sameAs: null };
  const md = formatsMarkdown({ video: "talk.mp4", source: { width: 1920, height: 1080, fps: 25, seconds: 200, sound: { codec: "aac" }, bytes: 1000 }, mode: "follow", lufs: -14, trim: true, cover: 150, limits: { x: { seconds: { max: 140 } } }, sources: {}, notes: [], shots: every20.map((s) => ({ ...s, end: s.start + 20, windows: {} })), shotsFull: [], files: [file] });
  assert.match(md, /^- x\.mp4 ends at 139\.88 s, just before the shot change at 140\.00 s: X takes 140 s at most\.$/m);
  assert.match(md, /x\.mp4's cover is from 139\.78 s, just before it ends, ahead of the shot change at 140\.00 s\./);
});

test("a video at 29.97 fps whose shot change falls on the first frame after the length asked for ends just before that change, not at the shot change before it", () => {
  // Shots of 90, 30 and 60 frames at 30000/1001 fps, red, green and blue:
  // they start at 0, 3.003 and 4.004 s, the frame 120 being the first
  // after 4 s, as a cut on a round second falls at this rate.
  const file = path.join(dir, "ntsc-cuts.mp4");
  const shots = [["0x802020", 90], ["0x20a040", 30], ["0x2040c0", 60]];
  ffmpeg([
    ...shots.flatMap(([c]) => ["-f", "lavfi", "-i", `color=c=${c}:s=320x180:r=30000/1001`]),
    "-f", "lavfi", "-i", "sine=f=330:r=48000:d=6.006,volume=0.2",
    "-filter_complex", `${shots.map(([, n], i) => `[${i}]trim=end_frame=${n},setpts=PTS-STARTPTS[s${i}]`).join(";")};[s0][s1][s2]concat=n=3:v=1:a=0,format=yuv420p[v];[3]aformat=channel_layouts=stereo[a]`,
    "-map", "[v]", "-map", "[a]", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-c:a", "aac", "-b:a", "128k", file,
  ]);
  const out = outDir("ntsc-4");
  const run = cli([file, "--for", "320x180", "--seconds", "4", "--out", out, "--json"]);
  assert.equal(run.status, 0, run.stderr);
  const f = JSON.parse(run.stdout);
  assert.deepEqual(f.shots.map((s) => s.start), [0, 3.003, 4.004]);
  assert.deepEqual(f.files[0].trimmed, { end: 3.971, atCut: true, before: 4.004, why: "asked", limit: 4 });
  const made = path.join(out, "320x180.mp4");
  assert.ok(Math.abs(probe(made).duration - 3.971) < 0.04, `${probe(made).duration} s`);
  // Its last frame is the green shot's, whole: no blue, and no fade.
  const last = frameAt(made, 3.92);
  const [r, g, b] = last.at(160, 90);
  assert.ok(g > 120 && r < 70 && b < 100, `the last frame is ${r},${g},${b}`);
  assert.match(fs.readFileSync(path.join(out, "FORMATS.md"), "utf8"), /^- 320x180\.mp4 ends at 3\.97 s, just before the shot change at 4\.00 s: --seconds asked for 4 s at most\.$/m);
});

test("FORMATS.md says what a place does after posting that no limit of a file holds, X's 512 MB, and each day its pages were read on, and the README's table names the same pages and days", () => {
  const { formatsMarkdown } = require("../skills/reframekit/scripts/lib/report");
  const { PLACES, SOURCES } = require("../skills/reframekit/scripts/lib/places");
  const keys = ["reels", "shorts", "tiktok", "x"];
  const used = [...new Set(keys.flatMap((key) => Object.values(PLACES[key].limits).map((rule) => rule.source)))];
  const md = formatsMarkdown({
    video: "film.mp4",
    source: { width: 1080, height: 1920, fps: 30, seconds: 4, sound: null, bytes: 1000 },
    mode: "follow",
    lufs: -14,
    trim: true,
    cover: 1,
    limits: Object.fromEntries(keys.map((key) => [key, PLACES[key].limits])),
    sources: Object.fromEntries(used.map((key) => [key, SOURCES[key]])),
    notes: [],
    shots: [{ n: 1, start: 0, end: 4, windows: {} }],
    shotsFull: [],
    files: keys.map((key) => ({ place: key, label: PLACES[key].label, file: `${key}.mp4`, width: 1080, height: 1920, seconds: 4, fps: 30, bytes: 1000, bitRate: 2000, sound: null, pass: true, checks: [], notes: [] })),
  });
  for (const words of [
    "Instagram Reels: over 3 minutes it is not recommended to people who do not follow the account, as Instagram's page for creators says.",
    "YouTube Shorts: longer than 3 minutes, or wider than square, it is a regular video, not a Short. Over 1 minute it is blocked while a Content ID claim on it is active.",
    "X's API page gives 20 minutes and 512 MB for the same accounts; the stricter help page is kept.",
    "Each page was read on 2026-11-07 or 2026-12-23.",
    "(https://developers.tiktok.com/doc/content-posting-api-media-requirements)",
  ]) assert.ok(md.includes(words), `${words}\n\n${md}`);
  const readme = fs.readFileSync(path.join(__dirname, "..", "README.md"), "utf8");
  for (const [key, name] of [["tiktok", "TikTok"], ["instagram", "Instagram Reels"], ["shorts", "YouTube Shorts"], ["youtubeLength", "YouTube"], ["x", "X"], ["linkedin", "LinkedIn"]]) {
    const row = readme.split("\n").find((line) => line.startsWith(`| ${name} |`));
    assert.ok(row.endsWith(`[${SOURCES[key].name}](${SOURCES[key].url}) |`), `${name}: ${row}`);
  }
  const read = [...new Set(Object.values(SOURCES).map((source) => source.read))].sort();
  const days = `${read.slice(0, -1).join(", ")} or ${read.at(-1)}`;
  assert.equal(readme.split(` on ${days}`).length, 3, `the README says twice that the pages were read on ${days}`);
});

test("a file that ends before the cover time has its cover from before its fade, as bright as the frames before it, and FORMATS.md and the summary say only what that file holds", () => {
  const out = outDir("cover-cut");
  const run = cli([fixture("twoShots"), "--for", "180x180", "--seconds", "3", "--cover", "3.5", "--out", out, "--json"]);
  assert.equal(run.status, 0, run.stderr);
  const f = JSON.parse(run.stdout);
  // Cut at 3 s where no shot changes, it fades out from 2.5 s.
  assert.deepEqual([f.cover, f.files[0].trimmed.end, f.files[0].trimmed.atCut, f.files[0].coverAt], [3.5, 3, false, 2.4]);
  const light = (file, t) => {
    const fr = frameAt(file, t);
    let sum = 0;
    for (let y = 0; y < fr.height; y++) for (let x = 0; x < fr.width; x++) sum += fr.at(x, y).reduce((a, b) => a + b, 0);
    return sum / (3 * fr.width * fr.height);
  };
  const before = light(path.join(out, "180x180.mp4"), 2.2);
  const cover = light(path.join(out, "180x180-cover.jpg"), 0);
  assert.ok(Math.abs(cover - before) < 0.1 * before, `the cover's light is ${cover}, the frames' before the fade ${before}`);
  assert.match(fs.readFileSync(path.join(out, "FORMATS.md"), "utf8"), /like 180x180-cover\.jpg: the frame at 3\.50 s of that file\. 180x180\.mp4's cover is from 2\.40 s, before its half second fade\./);
  // Cut at the shot change at 2 s, it has no fade: the frame just before.
  const atCut = cli([fixture("twoShots"), "--for", "180x180", "--seconds", "2.5", "--cover", "3.5", "--out", outDir("cover-at-cut"), "--json"]);
  assert.equal(atCut.status, 0, atCut.stderr);
  const c = JSON.parse(atCut.stdout).files[0];
  assert.deepEqual([c.trimmed.end, c.trimmed.atCut, c.coverAt], [2, true, 1.9]);
  assert.match(fs.readFileSync(path.join(outDir("cover-at-cut"), "FORMATS.md"), "utf8"), /the frame at 3\.50 s of that file\. 180x180\.mp4's cover is from 1\.90 s, just before the shot change it ends at\./);
  // Not cut, with a --cover past the end of the 4 s video: from near its
  // end, as a note says, with no fade nor shot change named.
  const late = cli([fixture("twoShots"), "--for", "180x180", "--cover", "999", "--out", outDir("cover-late"), "--json"]);
  assert.equal(late.status, 0, late.stderr);
  const l = JSON.parse(late.stdout);
  assert.deepEqual([l.cover, l.files[0].trimmed, l.files[0].coverAt], [4, null, 3.9]);
  assert.ok(l.notes.includes("--cover asked for 999 s, at or past the end of the 4.00 s video, so the covers are from near its end."), l.notes.join("\n"));
  assert.match(fs.readFileSync(path.join(outDir("cover-late"), "FORMATS.md"), "utf8"), /the frame at 4\.00 s of that file\. 180x180\.mp4's cover is from 3\.90 s, near the end of its picture\./);
  // The summary's padded shots are those the files hold: a shot after
  // the cut is in no file.
  const { summary } = require("../skills/reframekit/scripts/reframekit");
  const shot = (n, start, end, mode) => ({ n, start, end, windows: { "1:1": { mode } } });
  const file = { place: "square", label: "Square", file: "square.mp4", width: 1080, height: 1080, seconds: 4, bytes: 9e5, lufs: -14, pass: true, checks: [], trimmed: { end: 4, atCut: true }, sameAs: null };
  const said = summary({ dir: "out", next: { video: "./film.mp4" }, removed: [], formats: { video: "film.mp4", source: { width: 1920, height: 1080, seconds: 9, sound: {} }, mode: "follow", notes: [], files: [file], shots: [shot(1, 0, 2, "pad"), shot(2, 2, 4, "follow"), shot(3, 4, 6, "pad"), shot(4, 6, 9, "pad")] } });
  assert.match(said, /Padded {2}1:1 shot 1: a crop would cut/);
});

test("a picture that ends before its sound has its cover from its last frame, which the file holds, with --cover past it, or from before when no frame is bright enough", () => {
  // Three seconds of picture under eight of sound: a test card, and a
  // dark one whose frames are all too dark to pick a cover from.
  const short = path.join(dir, "picture-short.mp4");
  require("./helpers").ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=3", "-f", "lavfi", "-i", "sine=f=330:r=48000:d=8", "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-c:a", "aac", short]);
  const dark = path.join(dir, "dark-short.mp4");
  require("./helpers").ffmpeg(["-f", "lavfi", "-i", "color=c=0x101010:s=320x180:r=30:d=3,drawbox=x=100:y=60:w=120:h=60:color=0x202020:t=fill", "-f", "lavfi", "-i", "sine=f=330:r=48000:d=9", "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-c:a", "aac", dark]);
  for (const [file, extra, name] of [[short, ["--cover", "6"], "cover-past-picture"], [dark, [], "cover-dark"]]) {
    const r = cli([file, "--for", "180x180", ...extra, "--out", outDir(name), "--json"]);
    assert.equal(r.status, 0, r.stderr);
    const f = JSON.parse(r.stdout).files[0];
    assert.ok(f.coverAt <= (extra.length ? 6 : 3), `${name}: the cover is from ${f.coverAt} s`);
    assert.ok(fs.statSync(path.join(outDir(name), "180x180-cover.jpg")).size > 0, name);
  }
  // The cover is from 6 s, where the file holds the picture's last frame.
  const held = frameAt(path.join(outDir("cover-past-picture"), "180x180.mp4"), 6);
  const last = frameAt(path.join(outDir("cover-past-picture"), "180x180.mp4"), 2.99);
  let off = 0;
  for (let y = 0; y < 180; y += 6) for (let x = 0; x < 180; x += 6) off += Math.abs(held.at(x, y)[1] - last.at(x, y)[1]);
  assert.ok(off / 900 < 3, `the frame at 6 s is not the last one: ${off / 900} apart on average`);
});

test("the blurred copy behind a padded picture has no green patches, however many threads ffmpeg gives the graph", { skip: process.platform === "win32" }, () => {
  // An ffmpeg that gives every graph 64 threads, more than the rows of the
  // small plane the blur runs on, as a machine of that many CPUs does.
  const bin = outDir("threads-bin");
  fs.mkdirSync(bin, { recursive: true });
  const real = spawnSync("sh", ["-c", "command -v ffmpeg"], { encoding: "utf8" }).stdout.trim();
  fs.writeFileSync(path.join(bin, "ffmpeg"), `#!/bin/sh\nexec "${real}" -filter_complex_threads 64 "$@"\n`);
  fs.chmodSync(path.join(bin, "ffmpeg"), 0o755);
  const out = outDir("pad-threads");
  const r = cli([fixture("twoShots"), "--for", "360x360", "--mode", "pad", "--out", out], { env: { ...process.env, FFMPEG_PATH: path.join(bin, "ffmpeg"), FFPROBE_PATH: spawnSync("sh", ["-c", "command -v ffprobe"], { encoding: "utf8" }).stdout.trim() } });
  assert.equal(r.status, 0, r.stderr);
  // The band over the picture, 79 rows of the 360, in its two color
  // planes: a zero there is the green of the patches.
  for (const t of [0.5, 1.5, 3]) {
    const yuv = spawnSync("ffmpeg", ["-v", "error", "-ss", String(t), "-i", path.join(out, "360x360.mp4"), "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "yuv420p", "-"], { maxBuffer: 1 << 20 }).stdout;
    const plane = 180 * 180;
    let low = 255;
    for (const from of [360 * 360, 360 * 360 + plane]) for (let i = 0; i < 180 * 36; i++) low = Math.min(low, yuv[from + i]);
    assert.ok(low > 40, `at ${t} s a color sample of the band is ${low}`);
  }
});

test("pad puts the whole picture on the color asked for, or on the brand's background", () => {
  const file = fixture("twoShots");
  const run = cli([file, "--for", "360x640", "--mode", "pad", "--pad", "#ff00ff", "--out", outDir("pad")]);
  assert.equal(run.status, 0, run.stderr);
  const frame = frameAt(path.join(outDir("pad"), "360x640.mp4"), 1);
  const [r, g, b] = frame.at(10, 10);
  assert.ok(r > 230 && g < 30 && b > 230, `the top corner is ${r},${g},${b}`);
  // The whole 640 px picture, 360 px wide, sits in the middle.
  assert.ok(frame.count(white) > 0, "the box shows");
  const brand = path.join(dir, "brand");
  fs.mkdirSync(brand, { recursive: true });
  fs.writeFileSync(path.join(brand, "brand.json"), JSON.stringify({ version: 1, colors: [{ hex: "#1a6b45", role: "logo" }, { hex: "#f6f5f1", role: "surface" }] }));
  const branded = cli([file, "--for", "360x640", "--mode", "pad", "--brand", brand, "--out", outDir("pad-brand"), "--json"]);
  assert.equal(branded.status, 0, branded.stderr);
  assert.match(JSON.parse(branded.stdout).notes.join(" "), /#f6f5f1, from brand\.json/);
  const [br, bg, bb] = frameAt(path.join(outDir("pad-brand"), "360x640.mp4"), 1).at(10, 10);
  assert.ok(Math.abs(br - 246) < 8 && Math.abs(bg - 245) < 8 && Math.abs(bb - 241) < 8, `the top corner is ${br},${bg},${bb}`);
  assert.equal(probe(path.join(outDir("pad-brand"), "360x640.mp4")).video.color, "tv bt709 bt709 bt709");
});

test("fit keeps the picture's shape inside each place's frame", () => {
  const file = fixture("twoShots");
  const run = cli([file, "--for", "360x640,480x480", "--mode", "fit", "--out", outDir("fit"), "--json"]);
  assert.equal(run.status, 0, run.stderr);
  const sizes = JSON.parse(run.stdout).files.map((f) => `${f.width}x${f.height}`);
  assert.deepEqual(sizes, ["360x202", "480x270"]);
});

test("in fit mode places of other shapes that get the same picture share one encode", () => {
  // A 16:9 picture fits 9:16, 4:5 and 1:1 frames 360 wide at the same
  // 360x202.
  const out = outDir("fit-shared");
  const run = cli([fixture("twoShots"), "--for", "360x640,360x450,360x360", "--mode", "fit", "--out", out]);
  assert.equal(run.status, 0, run.stderr);
  assert.equal((run.stderr.match(/^Encoding /gm) || []).length, 1, run.stderr);
  assert.match(run.stderr, /Encoding 360x640\.mp4 \(360x202, also for 360x450, 360x360\)/);
  const files = JSON.parse(fs.readFileSync(path.join(out, "formats.json"), "utf8")).files;
  assert.deepEqual(files.map((f) => [f.file, `${f.width}x${f.height}`, f.sameAs]), [["360x640.mp4", "360x202", null], ["360x450.mp4", "360x202", "360x640.mp4"], ["360x360.mp4", "360x202", "360x640.mp4"]]);
  const bytes = (name) => fs.readFileSync(path.join(out, name));
  assert.ok(bytes("360x450.mp4").equals(bytes("360x640.mp4")));
});

test("an edited crop.json is rendered as written", () => {
  const file = fixture("twoShots");
  const out = outDir("edit");
  const plan = cli([file, "--for", "360x640", "--plan", "--out", out]);
  assert.equal(plan.status, 0, plan.stderr);
  assert.ok(!fs.existsSync(path.join(out, "360x640.mp4")));
  const crop = JSON.parse(fs.readFileSync(path.join(out, "crop.json"), "utf8"));
  // The second shot's window moved to the far left, away from its box.
  crop.shots[1].windows["9:16"].path = [[2, 0, 0]];
  fs.writeFileSync(path.join(out, "crop.json"), JSON.stringify(crop));
  const run = cli([file, "--crop", path.join(out, "crop.json"), "--for", "360x640", "--out", out]);
  assert.equal(run.status, 0, run.stderr);
  const frame = frameAt(path.join(out, "360x640.mp4"), 3);
  assert.equal(frame.count(yellow), 0, "the yellow box is out of the window");
  const again = JSON.parse(fs.readFileSync(path.join(out, "crop.json"), "utf8"));
  assert.deepEqual(again.shots[1].windows["9:16"].path, [[2, 0, 0]]);
  // A smaller window of the same shape zooms in: half the size, twice the
  // box.
  again.shots[1].windows["9:16"] = { mode: "follow", w: 102, h: 180, path: [[2, 470, 40]] };
  fs.writeFileSync(path.join(out, "crop.json"), JSON.stringify(again));
  assert.equal(cli([file, "--crop", path.join(out, "crop.json"), "--for", "360x640", "--out", out]).status, 0);
  const zoomed = frameAt(path.join(out, "360x640.mp4"), 3).count(yellow);
  const box = (50 * 360) / 102;
  assert.ok(Math.abs(zoomed - box * box) < box * box * 0.15, `${zoomed} yellow pixels, about ${Math.round(box * box)} expected`);
});

test("a file over a place's size limit is encoded again in two passes to fit it", async () => {
  const file = fixture("noisy");
  const info = kitProbe(file);
  const work = fs.mkdtempSync(path.join(dir, "limit-"));
  const place = { ...parsePlaces("360x640")[0], limits: { bytes: { max: 300 * 1024, hard: true } } };
  const shots = [{ n: 1, start: 0, end: 3, cut: "start", fade: 0, windows: { "9:16": { mode: "follow", w: 202, h: 360, path: [[0, 219, 0]] } } }];
  const ctx = { info, picture: { x: 0, y: 0, w: 640, h: 360 }, shots, mode: "follow", pad: { kind: "blur" }, trim: true, lufs: -14, fps: outputRate(info.video), cover: 1, work, log: () => {}, version: "test" };
  const [job] = jobsFor([place], ctx);
  job.measured = null;
  const [made, ...more] = await encodeJob(job, ctx);
  assert.deepEqual(more, []);
  assert.ok(made.twoPass, "it took two passes");
  assert.ok(made.size <= 300 * 1024, `${made.size} bytes`);
  assert.ok(made.size > 200 * 1024, `${made.size} bytes is far under the limit`);
  // What the reports say of it: what the first encode came to, the limit
  // and whose it is, and the rate it was encoded again at.
  const { firstBytes, overAt, limit, place: whose, passes } = made.twoPass;
  // An encode that is over while it goes on is ended there.
  assert.ok(firstBytes === undefined ? overAt >= 0 && overAt <= 3 : firstBytes > 0.98 * 300 * 1024, `${firstBytes} bytes at first, or over at ${overAt} s`);
  assert.deepEqual([limit, whose, passes], [300 * 1024, "360x640", 2]);
  const { resizedText } = require("../skills/reframekit/scripts/lib/report");
  assert.match(resizedText({ file: "360x640.mp4", twoPass: made.twoPass }), /^360x640\.mp4 (came out at [\d.]+ [KM]B, (over|within 2% of) the 307\.2 KB 360x640 takes|was over the 307\.2 KB 360x640 takes (within its first second|after its first [\d.]+ s)), so it was encoded again in two passes at a lower bit rate, ((twice|three times) in all as it (still|then) came out over, the last at )?\d\.\d\d Mb\/s\.$/);
  // Whose limit it is, by the place's owner, and how many times it was
  // encoded again, in words.
  assert.equal(resizedText({ file: "x.mp4", twoPass: { bitrate: 8.7e6, rounds: 2, passes: 2, firstBytes: 6e8, limit: 5.12e8, place: "X", by: "X" } }), "x.mp4 came out at 600.0 MB, over the 512 MB X takes, so it was encoded again in two passes at a lower bit rate, twice in all as it still came out over, the last at 8.70 Mb/s.");
  assert.equal(resizedText({ file: "feed.mp4", twoPass: { bitrate: 20e6, rounds: 1, passes: 2, firstBytes: 3.2e8, limit: 3e8, place: "Feeds (4:5)", by: "Instagram" } }), "feed.mp4 came out at 320.0 MB, over the 300 MB Instagram takes, so it was encoded again in two passes at a lower bit rate, 20.00 Mb/s.");
  assert.equal(resizedText({ file: "tiktok.mp4", twoPass: { bitrate: 20e6, rounds: 3, passes: 2, firstBytes: 2.97e8, limit: 3e8, place: "Instagram Reels", by: "Instagram" } }), "tiktok.mp4 came out at 297.0 MB, within 2% of the 300 MB Instagram takes, so it was encoded again in two passes at a lower bit rate, three times in all as it then came out over, the last at 20.00 Mb/s.");
  assert.deepEqual(sizeLimit(parsePlaces("feed")[0]), { max: 300_000_000, place: "Feeds (4:5)", by: "Instagram" });
  assert.deepEqual(sizeLimit(parsePlaces("360x640")[0]), { max: 0, place: "360x640", by: "360x640" });
});

test("places that share an encode keep it where it is within their file size limits, and each smaller limit gets a file of its own, so one place's limit makes no other's file poor", async () => {
  // Noise in the picture and in the sound, which AAC gives all the bits it is asked for.
  const file = path.join(dir, "noisy-both.mp4");
  ffmpeg(["-i", fixture("noisy"), "-f", "lavfi", "-i", "anoisesrc=r=48000:d=3:a=0.3:seed=7", "-f", "lavfi", "-i", "anoisesrc=r=48000:d=3:a=0.3:seed=8", "-filter_complex", "[1:a][2:a]amerge=inputs=2[a]", "-map", "0:v", "-map", "[a]", "-c:v", "copy", "-c:a", "aac", "-b:a", "256k", file]);
  const info = kitProbe(file);
  const shots = [{ n: 1, start: 0, end: 3, cut: "start", fade: 0, windows: { "9:16": { mode: "follow", w: 202, h: 360, path: [[0, 219, 0]] } } }];
  const place = (name, max) => ({ ...parsePlaces("360x640")[0], name, label: name, limits: max ? { bytes: { max, hard: true } } : {} });
  const encode = async (...places) => {
    const work = fs.mkdtempSync(path.join(dir, "limits-"));
    const said = [];
    const ctx = { info, picture: { x: 0, y: 0, w: 640, h: 360 }, shots, mode: "follow", pad: { kind: "blur" }, trim: true, lufs: -14, fps: outputRate(info.video), cover: 1, work, log: (line) => said.push(line), version: "test" };
    const [job, ...jobs] = jobsFor(places, ctx);
    assert.deepEqual(jobs, [], "one job");
    job.measured = null;
    const made = await encodeJob(job, ctx);
    const there = fs.readdirSync(work).filter((name) => /\.(mp4|jpg)$/.test(name)).sort();
    assert.deepEqual(there, made.flatMap((one) => [one.file, one.cover]).sort());
    for (const one of made) assert.equal(one.size, fs.statSync(path.join(work, one.file)).size);
    return { made, said: said.join("\n"), work };
  };
  // The place with the small limit is asked for first, as the one the first
  // encode is named after.
  const { made, said, work } = await encode(place("small", 200 * 1024), place("open"), place("large", 5e9), place("middle", 300 * 1024), place("small-too", 200 * 1024));
  assert.deepEqual(made.map((one) => [one.file, one.places.map((p) => p.name).join(" "), Boolean(one.twoPass)]), [["open.mp4", "open large", false], ["small.mp4", "small small-too", true], ["middle.mp4", "middle", true]]);
  const [open, small, middle] = made;
  assert.ok(open.size > 300 * 1024 && small.size <= 200 * 1024 && middle.size <= 300 * 1024 && middle.size > 200 * 1024, made.map((one) => one.size).join(" "));
  assert.deepEqual([small.twoPass.firstBytes, small.twoPass.limit, middle.twoPass.limit, middle.twoPass.by], [open.size, 200 * 1024, 300 * 1024, "middle"]);
  assert.match(said, /small\.mp4 came out at .* over 205 KB: encoding again/);
  // Their sound is made smaller with them, and the others keep theirs.
  const rate = (one) => Number(spawnSync("ffprobe", ["-v", "error", "-select_streams", "a", "-show_entries", "stream=bit_rate", "-of", "csv=p=0", path.join(work, one.file)], { encoding: "utf8" }).stdout);
  assert.deepEqual(made.map((one) => (rate(one) > 165_000 ? 192 : 128)), [192, 128, 128], made.map(rate).join(" "));
  assert.deepEqual(made.map((one) => (one.twoPass ? one.twoPass.sound : null)), [null, 128_000, 128_000]);
  // One place alone, and places whose limits the encode keeps to: one file.
  assert.deepEqual((await encode(place("open"), place("large", 5e9))).made.map((one) => [one.file, one.places.length, one.twoPass]), [["open.mp4", 2, null]]);
  if (process.platform === "win32") return;
  // A sound that fails is named with the file it is for.
  const bin = fs.mkdtempSync(path.join(dir, "no-less-"));
  const real = spawnSync("sh", ["-c", "command -v ffmpeg"], { encoding: "utf8" }).stdout.trim();
  fs.writeFileSync(path.join(bin, "ffmpeg"), `#!/bin/sh\ncase " $* " in *" -b:a 128000 "*) echo "no" >&2; exit 1;; esac\nexec "${real}" "$@"\n`, { mode: 0o755 });
  const was = process.env.FFMPEG_PATH;
  process.env.FFMPEG_PATH = path.join(bin, "ffmpeg");
  try {
    await assert.rejects(encode(place("open"), place("small", 200 * 1024)), /Setting the sound of small\.mp4/);
  } finally {
    if (was === undefined) delete process.env.FFMPEG_PATH;
    else process.env.FFMPEG_PATH = was;
  }
});

test("a file two passes leave over its place's size limit, as x264 of ffmpeg 4.4 leaves one, is encoded again at a lower rate", { skip: process.platform === "win32" }, async () => {
  // An ffmpeg whose first second pass asks x264 for 15% more than it was
  // given: an encoder that goes past the rate asked.
  const bin = fs.mkdtempSync(path.join(dir, "overshoot-"));
  const real = spawnSync("sh", ["-c", "command -v ffmpeg"], { encoding: "utf8" }).stdout.trim();
  fs.writeFileSync(path.join(bin, "ffmpeg"), `#!/bin/sh
case " $* " in *" -pass 3 "*) [ -e "${bin}/went-over" ] || { : > "${bin}/went-over"; more=1; };; esac
if [ -n "$more" ]; then
  next=
  for a do
    shift
    if [ -n "$next" ]; then a=$((a * 115 / 100)); next=; fi
    [ "$a" = "-b:v" ] && next=1
    set -- "$@" "$a"
  done
fi
exec "${real}" "$@"
`);
  fs.chmodSync(path.join(bin, "ffmpeg"), 0o755);
  const file = fixture("noisy");
  const info = kitProbe(file);
  const work = fs.mkdtempSync(path.join(dir, "limit-again-"));
  const place = { ...parsePlaces("360x640")[0], limits: { bytes: { max: 300 * 1024, hard: true } } };
  const shots = [{ n: 1, start: 0, end: 3, cut: "start", fade: 0, windows: { "9:16": { mode: "follow", w: 202, h: 360, path: [[0, 219, 0]] } } }];
  const said = [];
  const ctx = { info, picture: { x: 0, y: 0, w: 640, h: 360 }, shots, mode: "follow", pad: { kind: "blur" }, trim: true, lufs: -14, fps: outputRate(info.video), cover: 1, work, log: (line) => said.push(line), version: "test" };
  const [job] = jobsFor([place], ctx);
  job.measured = null;
  const was = process.env.FFMPEG_PATH;
  process.env.FFMPEG_PATH = path.join(bin, "ffmpeg");
  let made;
  try {
    [made] = await encodeJob(job, ctx);
  } finally {
    if (was === undefined) delete process.env.FFMPEG_PATH;
    else process.env.FFMPEG_PATH = was;
  }
  assert.ok(fs.existsSync(path.join(bin, "went-over")), "the first second pass went over");
  // On three seconds of noise a second pass can also go over by itself.
  assert.ok(made.twoPass.rounds >= 2 && made.twoPass.rounds <= 5, said.join("\n"));
  assert.ok(made.size <= 300 * 1024, `${made.size} bytes`);
  assert.match(said.join("\n"), /still over 307 KB: encoding again at/);
});

test("sound raised by more than 30 dB to reach the target, as room tone alone is, gets a note with what it measured and the gain; sound raised less gets none", () => {
  // Pink noise at -55 LUFS, as the hiss of a quiet room, and at -40.
  const make = (name, amplitude) => {
    const file = path.join(dir, `${name}.mp4`);
    require("./helpers").ffmpeg(["-f", "lavfi", "-i", "color=c=0x303030:s=320x180:r=30:d=3", "-f", "lavfi", "-i", `anoisesrc=d=3:c=pink:r=48000:a=${amplitude}:seed=7`, "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-shortest", file]);
    return file;
  };
  const tone = make("room-tone", 0.01);
  const run = cli([tone, "--for", "180x180", "--out", outDir("room-tone"), "--json"]);
  assert.equal(run.status, 0, run.stderr);
  const f = JSON.parse(run.stdout);
  const note = f.notes.find((n) => n.startsWith("The sound measured"));
  assert.match(note || "", /^The sound measured -5\d\.\d LUFS, so it was raised by about 4\d dB to reach -14 LUFS, and any hiss or room tone in it was raised as much\. A lower --lufs, down to -40, raises it less\.$/, f.notes.join("\n"));
  assert.ok(fs.readFileSync(path.join(outDir("room-tone"), "FORMATS.md"), "utf8").includes(`- ${note}`));
  const louder = cli([make("quiet-hiss", 0.18), "--for", "180x180", "--out", outDir("quiet-hiss"), "--json"]);
  assert.equal(louder.status, 0, louder.stderr);
  assert.ok(!JSON.parse(louder.stdout).notes.some((n) => n.startsWith("The sound measured")), JSON.parse(louder.stdout).notes.join("\n"));
});

test("quiet sound with sharp clicks still reaches -14 LUFS, its peaks under -1 dBTP", () => {
  // Pink noise near -25 LUFS and a 3 ms click at 0.9 every 2 s: loudnorm
  // alone works dynamically on it and falls short.
  const file = path.join(dir, "quiet-clicks.mp4");
  require("./helpers").ffmpeg(["-f", "lavfi", "-i", "color=c=0x303030:s=320x180:r=30:d=6", "-f", "lavfi", "-i", "anoisesrc=d=6:c=pink:r=48000:a=0.05:seed=1", "-f", "lavfi", "-i", "aevalsrc='if(lt(mod(t,2),0.003),0.9,0)':s=48000:d=6", "-filter_complex", "[1][2]amix=inputs=2:normalize=0,aformat=channel_layouts=stereo[a]", "-map", "0:v", "-map", "[a]", "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-shortest", file]);
  const run = cli([file, "--for", "180x320", "--out", outDir("quiet-clicks"), "--json"]);
  assert.equal(run.status, 0, run.stderr);
  const l = loudness(path.join(outDir("quiet-clicks"), "180x320.mp4"));
  assert.ok(Math.abs(l.integrated + 14) <= 0.5, `${l.integrated} LUFS`);
  assert.ok(l.truePeak <= -1, `true peak ${l.truePeak}`);
  // FORMATS.md gives the peaks as why loudnorm worked dynamically.
  assert.equal(JSON.parse(run.stdout).files[0].normalization, "dynamic");
  assert.match(fs.readFileSync(path.join(outDir("quiet-clicks"), "FORMATS.md"), "utf8"), /For 180x320\.mp4 one gain change would have pushed the peaks over the ceiling, so loudnorm worked dynamically there/);
});

// loudnorm takes a loudness range of 0 LU, as a tone's, a hum's or one short
// sound's is, for one nobody measured, and then set such a sound dynamically: a
// tone in the last third of a recording came out at -22 LUFS.
test("a sound whose loudness range measures 0 LU is set by one gain change like any other: a steady tone, and one that begins 4 seconds into a recording and is all its sound", () => {
  const late = path.join(dir, "late-tone.mkv");
  const film = ["-f", "lavfi", "-i", "testsrc2=s=320x180:r=25:d=6", "-itsoffset", "4", "-f", "lavfi", "-i", "sine=f=440:r=48000:d=2"];
  ffmpeg([...film, "-map", "0:v", "-map", "1:a", ...ENCODE, ...SOUND, late]);
  for (const [name, video] of [["steady-tone", fixture("twoShots")], ["late-tone", late]]) {
    const out = outDir(name);
    const run = cli([video, "--for", "180x320", "--out", out, "--json"]);
    assert.equal(run.status, 0, run.stderr);
    const f = JSON.parse(run.stdout).files[0];
    assert.equal(f.normalization, "linear", name);
    assert.ok(Math.abs(f.lufs + 14) <= 0.5, `${name}: ${f.lufs} LUFS`);
    assert.ok(f.truePeak < -5, `${name}: true peak ${f.truePeak}`);
    assert.match(fs.readFileSync(path.join(out, "FORMATS.md"), "utf8"), /One gain change did it, so the mix is unchanged\./);
  }
});

// Where loudnorm works dynamically it leaves what follows digital silence as
// loud as it comes and raises it by half a dB a second from there: a quiet talk
// that began 4 seconds into a recording came out 10 LU too quiet.
test("quiet sound with sharp peaks that begins 4 seconds into a recording comes out at -14 LUFS too, as loud in its first seconds as in its last", () => {
  const file = path.join(dir, "late-clicks.mkv");
  const film = ["-f", "lavfi", "-i", "testsrc2=s=320x180:r=25:d=16"];
  const hiss = ["-itsoffset", "4", "-f", "lavfi", "-i", "anoisesrc=d=12:c=pink:r=48000:a=0.03:seed=1", "-itsoffset", "4", "-f", "lavfi", "-i", "aevalsrc='if(lt(mod(t,2),0.003),0.35,0)':s=48000:d=12"];
  ffmpeg([...film, ...hiss, "-filter_complex", "[1][2]amix=inputs=2:normalize=0,aformat=channel_layouts=stereo[a]", "-map", "0:v", "-map", "[a]", ...ENCODE, ...SOUND, file]);
  const out = outDir("late-clicks");
  const run = cli([file, "--for", "180x320", "--out", out, "--json"]);
  assert.equal(run.status, 0, run.stderr);
  const f = JSON.parse(run.stdout).files[0];
  assert.equal(f.normalization, "dynamic");
  assert.ok(Math.abs(f.lufs + 14) <= 0.5, `${f.lufs} LUFS`);
  assert.ok(f.truePeak <= -1, `true peak ${f.truePeak}`);
  const part = (from, to) => {
    const cut = path.join(dir, `late-clicks-${from}.wav`);
    ffmpeg(["-i", path.join(out, "180x320.mp4"), "-vn", "-af", `atrim=${from}:${to}`, "-c:a", "pcm_s16le", cut]);
    return loudness(cut).integrated;
  };
  const [first, last] = [part(4.5, 7.5), part(12.5, 15.5)];
  // loudnorm goes on raising it until its meter's 3 seconds are full.
  assert.ok(Math.abs(first - last) <= 2.5, `${first} LUFS in its first seconds, ${last} in its last`);
});

test("sound that measures louder than 0 LUFS, as a square wave at full scale does, is set to -14 LUFS like any other", () => {
  const file = path.join(dir, "square-wave.mov");
  const wave = "if(lt(mod(t*440\\,1)\\,0.5)\\,0.99\\,-0.99)";
  require("./helpers").ffmpeg(["-f", "lavfi", "-i", "color=c=0x203050:s=320x180:r=30:d=3", "-f", "lavfi", "-i", `aevalsrc='${wave}|${wave}':s=48000:d=3`, "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-c:a", "pcm_s16le", file]);
  assert.ok(loudness(file).integrated > 0, `the test sound measures ${loudness(file).integrated} LUFS`);
  const run = cli([file, "--for", "180x180", "--out", outDir("square-wave"), "--json"]);
  assert.equal(run.status, 0, run.stderr);
  const l = loudness(path.join(outDir("square-wave"), "180x180.mp4"));
  assert.ok(Math.abs(l.integrated + 14) <= 0.5, `${l.integrated} LUFS`);
  assert.ok(l.truePeak <= -1, `true peak ${l.truePeak}`);
});

test("each file's sound is measured with what ffmpeg 4.4 takes too, and a meter that fails stops the run instead of calling the sound silent", { skip: process.platform === "win32" }, async () => {
  // An ffmpeg that refuses the quiet level for framelog, as Ubuntu 22.04's
  // 4.4 does; the option is put together here, so no file of the kit holds
  // it whole, as a search for its uses finds none.
  const bin = outDir("old-meter");
  fs.mkdirSync(bin, { recursive: true });
  const real = spawnSync("sh", ["-c", "command -v ffmpeg"], { encoding: "utf8" }).stdout.trim();
  const fake = path.join(bin, "ffmpeg");
  const quiet = ["framelog", "quiet"].join("=");
  fs.writeFileSync(fake, `#!/bin/sh\ncase "$*" in *${quiet}*) echo "Error setting option framelog to value quiet." >&2; exit 1;; esac\nexec "${real}" "$@"\n`);
  fs.chmodSync(fake, 0o755);
  const env = { ...process.env, FFMPEG_PATH: fake };
  const run = cli([fixture("twoShots"), "--for", "180x320", "--out", outDir("old-meter-out"), "--json"], { env });
  assert.equal(run.status, 0, run.stderr);
  const f = JSON.parse(run.stdout).files[0];
  assert.ok(typeof f.lufs === "number" && Math.abs(f.lufs + 14) <= 0.5, `${f.lufs} LUFS`);
  assert.ok(typeof f.truePeak === "number" && f.truePeak <= -1, `true peak ${f.truePeak}`);
  // A file the meter cannot read is an error, not silence.
  const { loudnessOf } = require("../skills/reframekit/scripts/lib/render");
  await assert.rejects(loudnessOf(fixture("twoSubjects"), dir, "tiktok.mp4"), /^Error: Measuring the sound of tiktok\.mp4: ffmpeg failed/);
});

test("FORMATS.md says which way a file's sound was set again, and names sharp peaks only where loudnorm worked dynamically and fell short", () => {
  const { formatsMarkdown } = require("../skills/reframekit/scripts/lib/report");
  const file = (name, extra) => ({ place: name, label: name, file: `${name}.mp4`, cover: `${name}-cover.jpg`, width: 1080, height: 1080, seconds: 4, bytes: 120000, lufs: -14, truePeak: -2, normalization: "linear", ceiling: -2, aimed: null, firstTry: null, heldByPeak: false, pass: true, checks: [], ...extra });
  const r = {
    video: "film.mp4",
    source: { width: 640, height: 360, fps: 30, seconds: 4, sound: { codec: "aac" }, bytes: 1000 },
    mode: "follow",
    lufs: -14,
    trim: true,
    cover: 1,
    limits: {},
    sources: {},
    notes: [],
    shots: [{ n: 1, start: 0, end: 4, windows: {} }],
    shotsFull: [],
    files: [
      file("square", { lufs: -14.1, aimed: -14.9, firstTry: { lufs: -13.1, normalization: "linear" } }),
      file("clicks", { lufs: -14.2, normalization: "dynamic", aimed: -11.6, firstTry: { lufs: -16.5, normalization: "dynamic" } }),
      file("quiet", { lufs: -15.3, heldByPeak: true }),
      file("stubborn", { lufs: -12.9 }),
      file("film", { lufs: -14.1, normalization: "dynamic", aimed: -12.3, firstTry: { lufs: -15.4, normalization: "dynamic" } }),
      file("odd", { normalization: "dynamic" }),
    ],
    // Why loudnorm worked dynamically, as the run found it.
    loudnorm: { "clicks.mp4": { why: "peaks", first: "peaks" }, "film.mp4": { why: "wide", first: "wide", lra: 23.4 }, "odd.mp4": { why: null } },
  };
  const md = formatsMarkdown(r);
  assert.match(md, /square\.mp4 came out at -13\.1 LUFS, louder than -14 LUFS, so its sound was set again asking for -14\.9 LUFS\./);
  assert.match(md, /clicks\.mp4 came out at -16\.5 LUFS, short of -14 LUFS: loudnorm worked dynamically on it, as it does on sound whose sharp peaks stand far over its loudness\. So its sound was set again asking for -11\.6 LUFS\./);
  assert.match(md, /quiet\.mp4 still measures -15\.3 LUFS after the last try, more than half a unit from -14 LUFS: a try nearer it put the true peak over -1 dBTP and was set aside\./);
  assert.match(md, /stubborn\.mp4 still measures -12\.9 LUFS after the last try, more than half a unit from -14 LUFS\./);
  assert.doesNotMatch(md, /asked again for more|more loudness would have pushed/);
  // Each file loudnorm set dynamically is said to be with its own reason,
  // or with none where the run found none.
  assert.match(md, /film\.mp4 came out at -15\.4 LUFS, short of -14 LUFS: loudnorm worked dynamically on it, as it does on a sound whose loudness range measures more than 20 LU\. So its sound was set again asking for -12\.3 LUFS\./);
  assert.match(md, /For clicks\.mp4 one gain change would have pushed the peaks over the ceiling, so loudnorm worked dynamically there, which narrows the range between quiet and loud a little\. For film\.mp4 the sound's loudness range measured 23\.4 LU, more than the 20 LU reframekit lets loudnorm keep, so loudnorm worked dynamically there, which narrows the range between quiet and loud\. For odd\.mp4 loudnorm worked dynamically, which narrows the range between quiet and loud a little\./);
  // Without what the run found, no reason is given.
  const bare = formatsMarkdown({ ...r, loudnorm: undefined });
  assert.match(bare, /clicks\.mp4 came out at -16\.5 LUFS, short of -14 LUFS: loudnorm worked dynamically on it\. So its sound/);
  assert.match(bare, /For clicks\.mp4, film\.mp4 and odd\.mp4 loudnorm worked dynamically, which narrows the range between quiet and loud a little\./);
});

test("the table of shots names each window in words its legend explains, in a plan and in a render, and the sheet has the same words", () => {
  const { formatsMarkdown, planMarkdown } = require("../skills/reframekit/scripts/lib/report");
  const { windowLabel } = require("../skills/reframekit/scripts/lib/sheet");
  const still = { mode: "follow", w: 270, h: 480, path: [[0, 10, 0]], keeps: 1 };
  const windows = { "9:16": still, "4:5": { ...still, path: [[0, 10, 0], [2, 200, 0]], keeps: 0.86 }, "1:1": { mode: "pad", w: 480, h: 480, path: [[0, 0, 0]] }, "16:9": { mode: "full" } };
  const shots = [{ n: 1, start: 0, end: 2.8, windows }];
  assert.deepEqual(Object.values(windows).map(windowLabel), ["STILL 100%", "MOVES 86%", "PADDED", "WHOLE"]);
  const shapes = Object.fromEntries(Object.keys(windows).map((key) => [key, { places: [] }]));
  const plan = planMarkdown({ video: "demo.mp4", info: { duration: 2.8, video: { displayWidth: 854, displayHeight: 480 } }, shots, shapes, cover: 1, notes: [], mode: "follow", sheets: { pages: [{ file: "sheet.png" }] }, next: { video: "./demo.mp4" } });
  const render = formatsMarkdown({ video: "demo.mp4", source: { width: 854, height: 480, fps: 30, seconds: 2.8, sound: null, bytes: 1000 }, mode: "follow", lufs: -14, trim: true, cover: 1, limits: {}, sources: {}, notes: [], shots, shotsFull: shots, files: [] });
  for (const md of [plan, render]) {
    assert.match(md, /\n\| 1 \| 0\.00 s \| 2\.80 s \| still 100% \| moves 86% \| padded \| whole \|\n/);
    const [legend] = md.match(/^moves: .*$/m);
    for (const word of ["moves", "still", "padded", "whole"]) assert.match(legend, new RegExp(`(?:^|\\. )${word}: `), word);
  }
});

test("FORMATS.md's checks list a copy that fails its own place where the file it copies passes, and say every check passed only when none failed or warned", () => {
  const { formatsMarkdown } = require("../skills/reframekit/scripts/lib/report");
  const row = (name, status, found, expected) => ({ name, status, found, expected, source: null });
  const file = (name, label, extra) => ({ place: name, label, file: `${name}.mp4`, cover: `${name}-cover.jpg`, width: 1080, height: 1920, seconds: 2.8, bytes: 157000, lufs: null, truePeak: null, pass: true, sameAs: null, ...extra });
  const r = (files) => ({ video: "demo.mp4", source: { width: 1920, height: 1080, fps: 30, seconds: 2.8, sound: null, bytes: 1000 }, mode: "follow", lufs: -14, trim: true, cover: 1, limits: {}, sources: {}, notes: [], shots: [{ n: 1, start: 0, end: 2.8, windows: {} }], shotsFull: [], files });
  const steady = row("steady frame rate", "warn", "30 at most, 29.5 on average", "one frame rate throughout");
  const md = formatsMarkdown(r([
    file("tiktok", "TikTok", { checks: [row("length", "pass", "2.80 s", "180 s at most"), steady] }),
    file("reels", "Instagram Reels", { sameAs: "tiktok.mp4", pass: false, checks: [row("length", "fail", "2.80 s", "3 to 900 s"), steady] }),
  ]));
  const checks = md.slice(md.indexOf("## Checks"), md.indexOf("## Limits"));
  assert.match(checks, /- reels\.mp4, length: fail, 2\.80 s \(asked for: 3 to 900 s\)\./);
  assert.match(checks, /- tiktok\.mp4, steady frame rate: warn/);
  assert.doesNotMatch(checks, /reels\.mp4, steady frame rate/);
  assert.match(checks, /A copy's warnings and failures that are those of the file it copies are given once, under that file\./);
  assert.doesNotMatch(checks, /Every check passed/);
  const clean = formatsMarkdown(r([file("tiktok", "TikTok", { checks: [row("length", "pass", "2.80 s", "180 s at most")] })]));
  assert.match(clean, /## Checks\n\n.*\n\nEvery check passed\./);
});

test("a still title card too small for LinkedIn, with or without a silent track, is encoded again to reach 75 KB, and sizes under a megabyte read in KB", () => {
  const file = path.join(dir, "card.mp4");
  require("./helpers").ffmpeg(["-f", "lavfi", "-i", "color=c=0x101418:s=640x360:r=30:d=4,drawbox=x=200:y=150:w=240:h=60:color=white:t=fill", "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", file]);
  const run = cli([file, "--for", "linkedin", "--out", outDir("card")]);
  assert.equal(run.status, 0, run.stderr);
  const bytes = fs.statSync(path.join(outDir("card"), "linkedin.mp4")).size;
  assert.ok(bytes >= 75_000 && bytes < 150_000, `${bytes} bytes`);
  assert.match(run.stdout, /linkedin\.mp4 +1920x1080 +4\.00 s +\d+ KB +no sound\n/);
  const formats = JSON.parse(fs.readFileSync(path.join(outDir("card"), "formats.json"), "utf8"));
  assert.ok(formats.files[0].raised && formats.files[0].pass, JSON.stringify(formats.files[0].checks.filter((c) => c.status !== "pass")));
  // The summary and FORMATS.md say it was encoded again, and why.
  const said = /linkedin\.mp4 came out at \d+ KB, under the 75 KB LinkedIn takes at least, so it was encoded again at a steady \d\.\d\d Mb\/s, padded where the picture needs less\./;
  assert.match(run.stdout, new RegExp(`Note: ${said.source}`));
  assert.match(fs.readFileSync(path.join(outDir("card"), "FORMATS.md"), "utf8"), said);
  // A card of 3.5 s with a silent track, which takes a few kb/s, not the
  // 192 it was encoded at: the rate is raised with what the sound takes.
  const silent = path.join(dir, "card-silent.mp4");
  require("./helpers").ffmpeg(["-f", "lavfi", "-i", "color=c=0x1a6b45:s=640x360:r=30:d=3.5,drawbox=x=200:y=150:w=240:h=60:color=white:t=fill", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=3.5", "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", silent]);
  const quiet = cli([silent, "--for", "linkedin", "--out", outDir("card-silent"), "--json"]);
  assert.equal(quiet.status, 0, quiet.stderr);
  const q = JSON.parse(quiet.stdout).files[0];
  assert.ok(q.raised && q.pass, `${q.bytes} bytes: ${JSON.stringify(q.checks.filter((c) => c.status !== "pass"))}`);
  assert.ok(fs.statSync(path.join(outDir("card-silent"), "linkedin.mp4")).size >= 75_000);
  // A file encoded again up to three times says what it came to when the
  // last time still missed.
  const { resizedText } = require("../skills/reframekit/scripts/lib/report");
  assert.equal(resizedText({ file: "linkedin.mp4", bytes: 70_000, raised: { bitrate: 3e5, rounds: 3, firstBytes: 2e4, limit: 75_000, place: "LinkedIn", by: "LinkedIn" } }), "linkedin.mp4 came out at 20 KB, under the 75 KB LinkedIn takes at least, so it was encoded again at a steady bit rate, padded where the picture needs less, three times in all as it still came out under, the last at 0.30 Mb/s. It still came out at 70 KB.");
  assert.equal(resizedText({ file: "linkedin.mp4", bytes: 90_000, raised: { bitrate: 2e5, rounds: 2, firstBytes: 2e4, limit: 75_000, place: "LinkedIn", by: "LinkedIn" } }), "linkedin.mp4 came out at 20 KB, under the 75 KB LinkedIn takes at least, so it was encoded again at a steady bit rate, padded where the picture needs less, twice in all as it still came out under, the last at 0.20 Mb/s.");
});

test("a plan made with --mode fit renders in fit mode with --crop", () => {
  const out = outDir("fit-plan");
  const plan = cli([fixture("twoShots"), "--for", "360x640", "--plan", "--mode", "fit", "--out", out]);
  assert.equal(plan.status, 0, plan.stderr);
  // Its crop.json says fit, so the parameters to render it need no mode.
  const next = JSON.parse(plan.stdout.trim().split("\n").pop());
  assert.deepEqual(Object.keys(next), ["video", "crop", "for", "out"]);
  assert.match(next.crop, /crop\.json$/);
  assert.equal(next.for, "360x640");
  assert.equal(JSON.parse(fs.readFileSync(path.join(out, "crop.json"), "utf8")).mode, "fit");
  const run = cli([fixture("twoShots"), "--crop", path.join(out, "crop.json"), "--for", "360x640", "--out", out, "--json"]);
  assert.equal(run.status, 0, run.stderr);
  const f = JSON.parse(run.stdout);
  assert.deepEqual([f.mode, f.files[0].width, f.files[0].height], ["fit", 360, 202]);
});

// The parameters to render again that FORMATS.md gives in its JSON block.
const blockOf = (md) => JSON.parse(/\n```json\n(.*)\n```\n/.exec(md)[1]);

// A run made as FORMATS.md and the summary give it: the parameters written
// to a file of their own and given to the kit with --params-once, from the
// folder `at`.
function madeFrom(at, next) {
  const file = path.join(fs.mkdtempSync(path.join(dir, "made-")), "job.json");
  fs.writeFileSync(file, JSON.stringify(next));
  const r = cli(["--params-once", file], { cwd: at });
  assert.ok(!fs.existsSync(file), "--params-once removed its file");
  return r;
}

test("files made with --mode fit are cropped or padded once crop.json's top mode is set to windows, as their FORMATS.md says", () => {
  const out = outDir("fit-advice");
  const run = cli([fixture("twoShots"), "--for", "360x640", "--mode", "fit", "--out", out]);
  assert.equal(run.status, 0, run.stderr);
  const md = fs.readFileSync(path.join(out, "FORMATS.md"), "utf8");
  // The parameters to render again have no mode, and leaving mode out
  // still renders fit, as crop.json's top mode says: that mode is what
  // FORMATS.md says to change.
  assert.match(md, /These files keep the picture's shape, as crop\.json's top mode, fit, says\. To crop or pad each shot to each place's shape instead, set that mode to windows and render again with the parameters below/);
  assert.doesNotMatch(md, /Run without --mode/);
  const next = blockOf(md);
  assert.ok(!("mode" in next), JSON.stringify(next));
  const file = path.join(out, "crop.json");
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf8")), mode: "windows" }, null, 2));
  const again = madeFrom(process.cwd(), next);
  assert.equal(again.status, 0, again.stderr);
  const f = JSON.parse(fs.readFileSync(path.join(out, "formats.json"), "utf8"));
  assert.deepEqual([f.mode, f.files[0].width, f.files[0].height], ["follow", 360, 640]);
});

test("the parameters a render gives to render again have the run's other options, and following them makes the files the same way", () => {
  const here = outDir("again-command");
  fs.mkdirSync(here, { recursive: true });
  fs.copyFileSync(fixture("twoShots"), path.join(here, "film.mp4"));
  const first = cli(["film.mp4", "--for", "180x180", "--pad", "#0f172a", "--seconds", "3", "--lufs", "-16", "--fps", "25", "--no-trim", "--out", "n1"], { cwd: here });
  assert.equal(first.status, 0, first.stderr);
  const line = first.stdout.trim().split("\n").pop().trim();
  const next = JSON.parse(line);
  const at = (...parts) => [".", ...parts].join(path.sep);
  assert.deepEqual(next, { video: at("film.mp4"), crop: at("n1", "crop.json"), for: "180x180", out: at("n1"), pad: "#0f172a", seconds: 3, "no-trim": true, lufs: -16, fps: "25" });
  assert.ok(fs.readFileSync(path.join(here, "n1", "FORMATS.md"), "utf8").includes(`\n\`\`\`json\n${line}\n\`\`\`\n`));
  const settings = () => {
    const f = JSON.parse(fs.readFileSync(path.join(here, "n1", "formats.json"), "utf8"));
    return [f.pad, f.lufs, f.seconds, f.fps, f.trim, f.files[0].seconds, f.files[0].fps];
  };
  const before = settings();
  const again = madeFrom(here, next);
  assert.equal(again.status, 0, again.stderr);
  assert.deepEqual(settings(), before);
});

test("the parameters a plan and a render give in FORMATS.md and the summary name the video, crop.json, the folder and the brand kit from the folder it was started in, after ./ or ../, for files given by whole paths under that folder, outside it and through a link to it as makersmcp gives them; they name no whole path of that folder, and given from there they render crop.json again into the same folder", { skip: process.platform === "win32" }, () => {
  const top = outDir("from-start");
  const start = path.join(top, "start");
  const elsewhere = path.join(top, "elsewhere");
  // makersmcp's base folder as it names it, a link to the folder the run
  // is started in, which the system gives the run as its real one.
  const link = path.join(top, "a", "b", "link");
  for (const folder of [path.join(start, "in"), elsewhere, path.dirname(link)]) fs.mkdirSync(folder, { recursive: true });
  fs.symlinkSync(start, link);
  for (const at of [path.join(start, "in"), elsewhere]) {
    fs.copyFileSync(fixture("twoShots"), path.join(at, "film.mp4"));
    fs.mkdirSync(path.join(at, "brand"));
    fs.writeFileSync(path.join(at, "brand", "brand.json"), JSON.stringify({ version: 1, colors: [{ hex: "#f6f5f1", role: "surface" }] }));
  }
  const whole = [top, fs.realpathSync(top)];
  const lastLine = (r) => r.stdout.trim().split("\n").pop().trim();
  const { paramsLine } = require("../skills/reframekit/scripts/lib/report");
  for (const [key, at, base, lead] of [
    ["under", path.join(start, "in"), start, "./in/"],
    ["outside", elsewhere, start, "../elsewhere/"],
    ["link", path.join(link, "in"), link, "./in/"],
  ]) {
    // Every path given whole, the run started in `base`: the folder, or the
    // link to it.
    const video = path.join(at, "film.mp4");
    const brand = path.join(at, "brand");
    const out = path.join(at, `reframekit-${key}`);
    const want = { video: `${lead}film.mp4`, crop: `${lead}reframekit-${key}/crop.json`, for: "180x180", out: `${lead}reframekit-${key}`, brand: `${lead}brand` };
    const plan = cli([video, "--for", "180x180", "--plan", "--out", out, "--brand", brand], { cwd: base });
    assert.equal(plan.status, 0, plan.stderr);
    const line = lastLine(plan);
    assert.deepEqual(JSON.parse(line), want, `${key}: ${line}`);
    assert.ok(plan.stdout.includes(`, then render it, from the folder this plan was started in: write these parameters to a new file and run node ${CLI} --params-once <that file>.\n  ${line}\n`), plan.stdout);
    // Read from the folder as the run was given it, as makersmcp reads a
    // path from its base folder, each leads to the file given.
    for (const [word, file] of [[want.video, video], [want.crop, path.join(out, "crop.json")], [want.out, out], [want.brand, brand]]) assert.equal(path.resolve(base, word), file, `${key}: ${word}`);
    const planned = fs.readFileSync(path.join(out, "FORMATS.md"), "utf8");
    assert.ok(planned.includes(`- Then render, from the folder this plan was started in: write the parameters below to a new file and run \`node ${CLI} --params-once <that file>\`, which reads that file and removes it before it starts.\n\n\`\`\`json\n${line}\n\`\`\`\n`), planned);
    const cropPlanned = fs.readFileSync(path.join(out, "crop.json"), "utf8");
    for (const text of [line, planned, cropPlanned]) for (const p of whole) assert.ok(!text.includes(p), `${key}: ${text}`);
    // Given from that folder in a file of their own, the parameters render
    // the plan's crop.json into the plan's folder, and give themselves
    // again.
    const made = madeFrom(base, JSON.parse(line));
    assert.equal(made.status, 0, `${key}: ${line}\n${made.stderr}`);
    assert.equal(lastLine(made), line);
    const rendered = JSON.parse(fs.readFileSync(path.join(out, "formats.json"), "utf8"));
    assert.deepEqual(rendered.files.map((f) => f.file), ["180x180.mp4"]);
    assert.equal(rendered.pad, "#f6f5f1");
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out, "crop.json"), "utf8")).shots, JSON.parse(cropPlanned).shots);
    assert.deepEqual(fs.readdirSync(out).sort(), ["180x180-cover.jpg", "180x180.mp4", "FORMATS.md", "crop.json", "formats.json", "look-2.png", "look.png", "sheet.png"]);
    // A render given every path whole gives the same parameters, in its
    // summary and in FORMATS.md, and names no whole path of that folder
    // there nor in crop.json and formats.json.
    const render = cli([video, "--crop", path.join(out, "crop.json"), "--for", "180x180", "--out", out, "--brand", brand], { cwd: base });
    assert.equal(render.status, 0, render.stderr);
    assert.equal(lastLine(render), line);
    assert.ok(render.stdout.includes(`, render it again, from the folder this run was started in: write these parameters to a new file and run node ${CLI} --params-once <that file>.\n  ${line}\n`), render.stdout);
    const md = fs.readFileSync(path.join(out, "FORMATS.md"), "utf8");
    assert.ok(md.includes(`- Then render again, from the folder this run was started in: write the parameters below to a new file and run \`node ${CLI} --params-once <that file>\`, which reads that file and removes it before it starts. They have the options this run had.`), md);
    assert.ok(md.includes(`\n\`\`\`json\n${paramsLine(want)}\n\`\`\`\n`), md);
    for (const text of [md, fs.readFileSync(path.join(out, "crop.json"), "utf8"), fs.readFileSync(path.join(out, "formats.json"), "utf8")]) for (const p of whole) assert.ok(!text.includes(p), `${key}: ${text}`);
  }
});

test("the parameters FORMATS.md and the summary give keep a name with a space, a quote or a leading dash whole, after ./, which reads as a path and never as an option, and given from the folder the plan was started in they render crop.json into the plan's folder", { skip: process.platform === "win32" }, () => {
  const start = outDir("from-start-names");
  const films = path.join(start, "-it's my film");
  fs.mkdirSync(films, { recursive: true });
  const video = path.join(films, "--for=x 'a b'.mp4");
  fs.copyFileSync(fixture("twoShots"), video);
  const brand = path.join(start, "-h brand");
  fs.mkdirSync(brand);
  fs.writeFileSync(path.join(brand, "brand.json"), JSON.stringify({ version: 1, colors: [{ hex: "#f6f5f1", role: "surface" }] }));
  const out = path.join(start, "--out=it's");
  const plan = cli([video, "--for", "180x180", "--plan", "--out", out, "--brand", brand], { cwd: start });
  assert.equal(plan.status, 0, plan.stderr);
  const line = plan.stdout.trim().split("\n").pop().trim();
  assert.deepEqual(JSON.parse(line), { video: "./-it's my film/--for=x 'a b'.mp4", crop: "./--out=it's/crop.json", for: "180x180", out: "./--out=it's", brand: "./-h brand" });
  assert.ok(fs.readFileSync(path.join(out, "FORMATS.md"), "utf8").includes(`\n\`\`\`json\n${line}\n\`\`\`\n`));
  const made = madeFrom(start, JSON.parse(line));
  assert.equal(made.status, 0, `${line}\n${made.stderr}`);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out, "formats.json"), "utf8")).files.map((f) => f.file), ["180x180.mp4"]);
  assert.deepEqual(fs.readdirSync(start).sort(), ["--out=it's", "-h brand", "-it's my film"]);
});

test("on POSIX a folder whose name ends in a backslash keeps it in the parameters FORMATS.md gives, and given from the folder the plan was started in, they render crop.json into it", { skip: process.platform === "win32" }, () => {
  const start = outDir("from-start-backslash");
  fs.mkdirSync(start, { recursive: true });
  fs.copyFileSync(fixture("twoShots"), path.join(start, "film.mp4"));
  const plan = cli(["film.mp4", "--for", "180x180", "--plan", "--out", "x\\"], { cwd: start });
  assert.equal(plan.status, 0, plan.stderr);
  const line = plan.stdout.trim().split("\n").pop().trim();
  assert.deepEqual(JSON.parse(line), { video: "./film.mp4", crop: "./x\\/crop.json", for: "180x180", out: "./x\\" });
  assert.ok(fs.readFileSync(path.join(start, "x\\", "FORMATS.md"), "utf8").includes(`\n\`\`\`json\n${line}\n\`\`\`\n`));
  const made = madeFrom(start, JSON.parse(line));
  assert.equal(made.status, 0, `${line}\n${made.stderr}`);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(start, "x\\", "formats.json"), "utf8")).files.map((f) => f.file), ["180x180.mp4"]);
  assert.deepEqual(fs.readdirSync(start).sort(), ["film.mp4", "x\\"]);
});

test("README and SKILL.md say the parameters a plan or a render prints are run from the folder it was started in, with their paths from there, and show them as a plan prints them", { skip: process.platform === "win32" }, () => {
  const readme = fs.readFileSync(path.join(__dirname, "..", "README.md"), "utf8").replace(/\s+/g, " ");
  const skill = fs.readFileSync(path.join(__dirname, "..", "skills", "reframekit", "SKILL.md"), "utf8").replace(/\s+/g, " ");
  assert.ok(readme.includes("Then render it again with the parameters the run printed, which `FORMATS.md` gives too: write them to a new file and run them with `--params-once`, from the folder the run was started in."), "README");
  assert.ok(readme.includes("They give the video, crop.json, the folder and the brand kit by their paths from that folder, each after `./`, or `../` where it leads out of that folder (`.\\` and `..\\` on Windows, where a file on another drive keeps its whole path), so they name none of the folders above that one and no name reads as an option,"), "README");
  assert.ok(skill.includes("4. Render with the edited plan, using the parameters the plan printed (FORMATS.md gives them too), written to a new file with your own file tool, from the folder the plan was started in. They give the video, crop.json, the folder and any brand by their paths from that folder, each after `./`, or `../` where it leads out of it,"), "SKILL.md");
  // The parameters they show are those a plan of film.mp4 prints, started
  // in the folder that holds it.
  const here = outDir("docs-runs");
  fs.mkdirSync(here, { recursive: true });
  fs.copyFileSync(fixture("twoShots"), path.join(here, "film.mp4"));
  const printed = (args) => {
    const r = cli(["film.mp4", ...args, "--plan"], { cwd: here });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim().split("\n").pop().trim();
  };
  assert.ok(readme.includes(`\`${printed(["--for", "tiktok,square", "--lufs", "-16"])}\``), "README's parameters");
  assert.ok(skill.includes(`\`${printed(["--for", "tiktok,reels,square", "--out", "video/formats"])}\``), "SKILL.md's parameters");
});

test("a file too short for its place is said to be so, not cut; a video cut short is refused, and one whose index states a length its picture and sound do not reach gets a note", () => {
  const out = outDir("short-reels");
  const short = path.join(dir, "short2.mp4");
  require("./helpers").ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=2", "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", short]);
  const run = cli([short, "--for", "reels", "--out", out]);
  assert.equal(run.status, 0, run.stderr);
  const md = fs.readFileSync(path.join(out, "FORMATS.md"), "utf8");
  assert.match(md, /reels\.mp4 is 2\.00 s, outside what Instagram Reels takes \(3 to 900 s\)/);
  assert.doesNotMatch(md, /No file was cut/);
  // Its index first, then half its data cut away, as a copy that stopped
  // leaves it: refused before any work, as the check fails it.
  const cut = path.join(dir, "cut-short.mp4");
  require("./helpers").ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=8", "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-movflags", "+faststart", cut]);
  fs.truncateSync(cut, Math.round(fs.statSync(cut).size * 0.55));
  const r = cli([cut, "--for", "180x320", "--out", outDir("cut-short"), "--json"]);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /^reframekit: Cannot read .*cut-short\.mp4: it is cut short, its media \(the mdat box\) running \d+ KB past its end\. Copy or download it again, or, for a recording that stopped part way, make a whole file of the part that is there with ffmpeg -c copy, and reframe that\.$/m);
  // A whole video of 4 s with a caption track of 8 s: ffmpeg 4.4 gives it
  // the caption's length, so its files come out shorter than planned and
  // a note says why; ffmpeg 8 gives it the length of its picture and sound.
  const srt = path.join(dir, "long-caption.srt");
  fs.writeFileSync(srt, "1\n00:00:00,000 --> 00:00:08,000\nA caption that runs on\n");
  const texted = path.join(dir, "texted.mp4");
  require("./helpers").ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=4", "-i", srt, "-map", "0", "-map", "1", "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-c:s", "mov_text", texted]);
  const t = cli([texted, "--for", "180x320", "--out", outDir("texted"), "--json"]);
  assert.equal(t.status, 0, t.stderr);
  const f = JSON.parse(t.stdout);
  assert.ok(Math.abs(f.files[0].seconds - 4) < 0.1, `${f.files[0].seconds} s`);
  if (f.source.seconds > 5) assert.match(f.notes.join(" "), /180x320\.mp4 is 4\.0\d s, shorter than the 8\.00 s planned: the video's picture or sound ends before the length its index states, so the files end there too\./);
  else assert.doesNotMatch(f.notes.join(" "), /shorter than/);
});

test("how a sound was set to the loudness asked for is read from ffmpeg's own word on it, so a sound left as it was, too quiet to set, has none, whatever the video's title says", () => {
  const silent = path.join(dir, "silent with a title.mp4");
  ffmpeg(["-i", fixture("twoShots"), "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=4", "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-shortest", "-metadata", 'title={"normalization_type" : "zqcanary"}', silent]);
  const out = outDir("silent-title");
  const r = cli([silent, "--for", "180x320", "--out", out, "--json"]);
  assert.equal(r.status, 0, r.stderr);
  const [file] = JSON.parse(fs.readFileSync(path.join(out, "formats.json"), "utf8")).files;
  assert.deepEqual([file.lufs, file.normalization], [null, null]);
  assert.doesNotMatch(r.stdout, /zqcanary/);
});

test("what a sound measures is what ffmpeg's loudnorm and its ebur128 meter say of it, not the same words in a tag of the video, which ffmpeg lists as lines of their own", async () => {
  const { loudnessOf } = require("../skills/reframekit/scripts/lib/render");
  const words = 'm\n[Parsed_loudnorm_0 @ 0x55d0] \n{ "input_i" : "-5.00", "input_tp" : "9.00", "input_lra" : "3.00", "input_thresh" : "-15.00", "normalization_type" : "zqcanary", "target_offset" : "0.10" }\n[Parsed_ebur128_0 @ 0x55d0] Summary:\n\n  Integrated loudness:\n    I:  -5.0 LUFS\n  True peak:\n    Peak:  9.0 dBFS\nn';
  const heard = [];
  for (const name of ["plain", "worded"]) {
    const video = path.join(dir, `${name} sound.mp4`);
    ffmpeg(["-i", fixture("twoShots"), "-c", "copy", "-movflags", "use_metadata_tags", "-metadata", `${name === "plain" ? "m" : words}=v`, video]);
    const out = outDir(`${name}-sound`);
    const r = cli([video, "--for", "180x320", "--out", out, "--json"]);
    assert.equal(r.status, 0, r.stderr);
    const [file] = JSON.parse(r.stdout).files;
    const own = await loudnessOf(video, dir);
    assert.ok([file.lufs, own.integrated, own.truePeak].every(Number.isFinite), JSON.stringify([file, own]));
    heard.push([file.lufs, file.truePeak, file.normalization, own]);
  }
  assert.deepEqual(heard[1], heard[0]);
});

// ─── the window, frame by frame ────────────────────────────────────────────

// Videos of 320x180 whose every frame tells where it is cut from: the light
// is a ramp from left to right, Y = 40 + x / 2, and the color says which
// shot it is, U = 30 + 20 for each shot. `cuts` are the first frames of the
// shots after the first.
const RAMP = { at: (x) => 40 + x / 2, shot: (u) => Math.round((u - 30) / 20) };
function ramps(name, { rate, n, cuts, input, output }) {
  const row = Buffer.from(Uint8Array.from({ length: 320 }, (_, x) => RAMP.at(x)));
  return paintedVideo(path.join(dir, `${name}.mp4`), {
    rate,
    n,
    input,
    output,
    paint: (i, y, u) => {
      for (let r = 0; r < 180; r++) row.copy(y, r * 320);
      u.fill(30 + 20 * cuts.filter((c) => c <= i).length);
    },
  });
}
// The shots between those cuts, each cut at the time its first frame has in
// the video, rounded as the plan rounds it.
async function shotsAt(file, cuts, windowOf) {
  const { shotsOf } = require("../skills/reframekit/scripts/lib/plan");
  const r = spawnSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "packet=pts_time", "-of", "csv=p=0", file], { encoding: "utf8" });
  const times = r.stdout.split("\n").map((l) => parseFloat(l)).filter(Number.isFinite).sort((a, b) => a - b);
  const info = kitProbe(file);
  const shots = shotsOf(info.duration, cuts.map((c) => ({ at: times[c] - info.origin, span: 0, from: "picture" })));
  assert.equal(shots.length, cuts.length + 1, "every cut is a shot's start");
  shots.forEach((s, i) => (s.windows = { "9:16": windowOf(s, i) }));
  return shots;
}
const PASS = () => (knows("-fps_mode") ? ["-fps_mode", "passthrough"] : ["-vsync", "0"]);

test("the first frame of a shot has that shot's window, and its padding, at 24, 25, 29.97, 30 and 60 fps, at 20 fps in a file of 30, at uneven times and where the picture starts after the sound", async () => {
  const uneven = () => ["-vf", "settb=1/90000,setpts='(N+0.35*sin(1.7*N))/30/TB'", "-enc_time_base", "1:90000", ...PASS()];
  // An ffmpeg before 7 puts the pictures of an MP4 on a steady rate from 0 on, and one more before them here.
  const late = { input: ["-f", "lavfi", "-i", "sine=f=330:r=48000:d=4", "-itsoffset", "0.018"], output: ["-map", "1:v", "-map", "0:a", "-c:a", "aac", ...PASS()] };
  for (const [name, rate, extra] of [["24", "24"], ["25", "25"], ["29.97", "30000/1001"], ["30", "30"], ["60", "60"], ["20 to 30", "20"], ["uneven", "30", { output: uneven() }], ["late", "30", late]]) {
    const fps = rate.split("/").reduce((a, b) => a / b);
    // Shots of about half a second, cut on a frame whose time rounds up to
    // the millisecond where there is one, as 1.66667 s does to 1.667.
    const cuts = [];
    for (let i = 1; i <= 7; i++) {
      const from = Math.ceil(i * 0.53 * fps);
      const near = Array.from({ length: 4 }, (_, j) => from + j);
      cuts.push(near.find((f) => Math.round((f / fps) * 1000) / 1000 > f / fps + 1e-9) ?? from);
    }
    const file = ramps(`first-frame-${name.replace(/ /g, "-")}`, { rate, n: Math.round(4.3 * fps), cuts, ...extra });
    // A window at the left, one at the right, a padded shot, and again.
    const shots = await shotsAt(file, cuts, (s, i) => ({ mode: i % 3 === 2 ? "pad" : "follow", w: 102, h: 180, path: [[s.start, i % 3 === 1 ? 218 : 0, 0]] }));
    const seen = await windowFrames(file, { shots });
    const wrong = [];
    const shown = new Set();
    for (let k = 0; k < seen.count; k++) {
      const shot = RAMP.shot(seen.at(k, 90, 160)[1]);
      shown.add(shot);
      const padded = seen.at(k, 90, 10)[2] > 200;
      const want = shot % 3 === 2 ? "padded" : `at ${shot % 3 === 1 ? 218 : 0}`;
      const is = padded ? "padded" : `at ${Math.round((seen.at(k, 90, 160)[0] - 40) * 2 - 51)}`;
      if (want === "padded" ? !padded : padded || Math.abs(Number(is.slice(3)) - Number(want.slice(3))) > 6) wrong.push(`frame ${k}, of shot ${shot + 1}: ${is}, not ${want}`);
    }
    assert.equal(shown.size, 8, `${name}: every shot is in the file`);
    assert.deepEqual(wrong, [], `${name} fps, ${seen.count} frames`);
  }
});

test("in a recording that holds a picture only where something changed the window glides on by the file's own time, and no shot's window or padding comes before its picture", async () => {
  // Pictures at 0, 1.5, 3 and 4.5 s, each on for a second and a half; the
  // third is a new shot, and so is the fourth, which a fade leads into.
  const file = ramps("stands", { rate: "2/3", n: 4, cuts: [2, 3] });
  const window = (path) => ({ "9:16": { mode: "follow", w: 102, h: 180, path } });
  const glide = [[0, 0, 0], [0.4, 0, 0], [1.2, 200, 0], [1.9, 200, 0], [2.7, 20, 0], [3, 20, 0]];
  const shots = [
    { n: 1, start: 0, end: 3, cut: "start", fade: 0, windows: window(glide) },
    { n: 2, start: 3, end: 4.5, cut: "picture", fade: 0, windows: { "9:16": { mode: "pad" } } },
    { n: 3, start: 4.5, end: 6, cut: "timeline", fade: 0.4, windows: window([[4.5, 218, 0], [5, 218, 0], [5.6, 60, 0], [6, 60, 0]]) },
  ];
  const seen = await windowFrames(file, { shots });
  const { windowPath } = require("../skills/reframekit/scripts/lib/plan");
  const where = windowPath(shots, "9:16");
  const [wrong, places] = [[], new Set()];
  for (let k = 0; k < seen.count; k++) {
    const t = k / seen.rate;
    const shot = RAMP.shot(seen.at(k, 90, 160)[1]);
    const is = seen.at(k, 90, 10)[2] > 200 ? "padded" : `${Math.round((seen.at(k, 90, 160)[0] - 40) * 2 - 51)}`;
    // Padded until the middle of the fade out of the padded shot.
    const want = t < 3 - 1e-6 || t > 4.7 - 1e-6 ? `${Math.round(where(t)[0])}` : "padded";
    if (shot !== (t < 3 - 1e-6 ? 0 : t < 4.5 - 1e-6 ? 1 : 2)) wrong.push(`at ${t.toFixed(2)} s the picture of shot ${shot + 1}`);
    if (is === "padded" || want === "padded" ? is !== want : Math.abs(is - want) > 6) wrong.push(`at ${t.toFixed(2)} s ${is}, not ${want}`);
    places.add(is);
  }
  assert.deepEqual(wrong, [], `${seen.count} frames`);
  assert.ok(places.size > 50, `the window stands in ${places.size} places`);
});

test("a file cut off at a shot change ends on the last frame of the shot before it, at every frame rate", async () => {
  // The picture some milliseconds after the sound, less or more than half a frame.
  const late = (ms) => ({ input: ["-f", "lavfi", "-i", "sine=f=330:r=48000:d=4", "-itsoffset", `0.0${ms}`], output: ["-map", "1:v", "-map", "0:a", "-c:a", "aac", ...PASS()] });
  for (const [name, rate, extra] of [["24", "24"], ["25", "25"], ["29.97", "30000/1001"], ["30", "30"], ["60", "60"], ["20 to 30", "20"], ["24, 21 ms late", "24", late(21)], ["24, 20.7 ms late", "24", late(207)], ["30, 10 ms late", "30", late(10)], ["60, 21 ms late", "60", late(21)]]) {
    const fps = rate.split("/").reduce((a, b) => a / b);
    const cuts = [];
    for (let i = 1; i <= 5; i++) cuts.push(Math.ceil(i * 0.55 * fps) + (i % 3));
    const file = ramps(`cut-off-${name.replace(/[ ,.]+/g, "-")}`, { rate, n: Math.round(3.4 * fps), cuts, ...extra });
    const shots = await shotsAt(file, cuts, (s) => ({ mode: "follow", w: 102, h: 180, path: [[s.start, 0, 0]] }));
    for (let c = 2; c < cuts.length; c++) {
      const seen = await windowFrames(file, { shots, seconds: shots[c + 1].start + 0.2 });
      assert.deepEqual([seen.job.trim.atCut, seen.job.trim.end], [true, shots[c + 1].start]);
      assert.equal(RAMP.shot(seen.at(seen.count - 1, 90, 160)[1]), c, `${name} fps, cut off at ${shots[c + 1].start} s: the last of ${seen.count} frames`);
    }
  }
});

test("every frame of a video is in the file once where its picture starts half a frame after its sound, however the file rounds its times", async () => {
  const tone = ["-f", "lavfi", "-i", "sine=f=330:r=48000:d=6"];
  // Without B-frames, as ffmpeg 4.4 writes the first two of them 21 ms too early.
  const both = ["-map", "1:v", "-map", "0:a", "-c:a", "aac", "-bf", "0"];
  // On a clock of a millisecond, `late` of them after the sound and each off by up to `off` more.
  const rounded = (fps, late, off) => [...both, "-vf", `settb=1/1000,setpts='N*1000/${fps}+${late}+${off}*sin(1.7*N)'`, "-enc_time_base", "1:1000", ...PASS()];
  for (const [name, rate, per, input, output] of [
    // Matroska puts AAC's lead in, 21 ms, before the picture.
    ["24", "24", 1, tone, [...both, ...PASS()]],
    ["23.976", "24000/1001", 1, tone, [...both, ...PASS()]],
    ["60, off by 2 ms", "60", 1, tone, rounded(60, 7, 1.9)],
    ["30, off by 2 ms", "30", 1, tone, rounded(30, 17, 1.9)],
    // Two frames of the video for each of the file.
    ["120", "120", 2, tone, rounded(120, 0, 0.4)],
  ]) {
    const n = 5 * Math.round(rate.split("/").reduce((a, b) => a / b));
    const file = paintedVideo(path.join(dir, `numbers-${name.replace(/[^0-9]+/g, "-")}.mkv`), { rate, n, paint: numbered, input, output });
    const shots = [{ n: 1, start: 0, end: 6, cut: "start", fade: 0, windows: { "16:9": { mode: "full" } } }];
    const seen = await windowFrames(file, { shots, key: "16:9", place: "320x180" });
    const numbers = Array.from({ length: seen.count }, (_, k) => Array.from({ length: 16 }, (_, b) => (seen.at(k, b * 20 + 10, 90)[0] > 120 ? 2 ** b : 0)).reduce((a, b) => a + b));
    const shown = numbers.slice(numbers.lastIndexOf(numbers[0]), numbers.indexOf(numbers[numbers.length - 1]) + 1);
    const steps = shown.slice(1).map((v, i) => v - shown[i]);
    assert.ok(numbers[0] < per && shown[shown.length - 1] >= n - per, `${name}: from frame ${numbers[0]} to ${shown[shown.length - 1]} of ${n}`);
    assert.deepEqual(steps.filter((v) => v !== per), [], `${name} fps: frames left out or shown again among ${numbers.length}`);
  }
});

// The seconds, in milliseconds, of 46 frames of which 45 come thirty to the
// second, and the last one where a test puts it.
const thirty = (last) => [...Array.from({ length: 45 }, (_, i) => Math.round((i * 1000) / 30)), last];
// The number of the frame each place of a file of `count` frames shows: the last
// one that has come to it.
const placed = (at, rate, count) => Array.from({ length: count }, (_, k) => at.findLastIndex((ms) => Math.round((ms * rate) / 1000) <= k));

test("the last frame of a recording that never says how long a frame is shown is in the file, and stands to the end: 4 ms after the one before it, at its own place, before it and two seconds after, with a sound and without", () => {
  for (const [name, last] of [["4 ms after", 1471], ["at its place", 1500], ["before its place", 1488], ["two seconds after", 3467]]) {
    const at = thirty(last);
    for (const [ext, sound, stated] of [["mkv", 5, false], ["mkv", 0, false], ["webm", 5, false], ["mkv", 0, true]]) {
      const what = `${name}, ${ext}, ${sound ? "with sound" : "without"}${stated ? ", that says it" : ""}`;
      const file = recording(path.join(dir, `last-${what.replace(/[^0-9a-z]+/g, "-")}.${ext}`), { at, sound, stated });
      const out = outDir(path.basename(file, `.${ext}`));
      const run = cli([file, "--for", "320x180", "--out", out]);
      assert.equal(run.status, 0, `${what}: ${run.stderr}`);
      const numbers = numbersOf(path.join(out, "320x180.mp4"));
      // At 30 fps, or at 29.97 or 60, by what ffprobe makes of two frames this
      // close. Without a sound the file ends a thirtieth of a second after its last
      // frame has come, or where the video says it ends.
      const rate = probe(path.join(out, "320x180.mp4")).video.baseFps;
      const wanted = placed(at, rate, Math.round((sound || Math.max(last / 1000 + 1 / 30, probe(file).duration || 0)) * rate));
      // Opus begins 7 ms before the picture and ends up to a frame late, so there
      // a frame can come a place later, and the file have one more.
      if (ext === "webm") {
        const from = wanted.indexOf(45);
        assert.ok(numbers[from - 2] < 45 && numbers.slice(from + 1).every((n) => n === 45) && [0, 1].includes(numbers.length - wanted.length), `${what}: ${numbers.join(" ")}`);
      } else assert.deepEqual(numbers, wanted, what);
    }
  }
});

test("a video whose frames go on past the length its file states for them is in the files to the last of them, and what an editor cut off without coding it again is not", async () => {
  const filed = (file, lasts, more = [], never = /The picture of \S+ ends|shorter than/, env = process.env) => {
    const out = outDir(path.basename(file, ".mp4") + more.join("") + (env === process.env ? "" : "-nine"));
    const run = cli([file, "--for", "320x180", "--out", out, ...more], { env });
    assert.equal(run.status, 0, run.stderr);
    assert.doesNotMatch(run.stdout, never);
    const { source, files } = JSON.parse(fs.readFileSync(path.join(out, "formats.json"), "utf8"));
    const seconds = [source.seconds, files[0].seconds];
    if (typeof lasts === "function") assert.ok(lasts(seconds), `${path.basename(file)}: ${seconds}`);
    else assert.deepEqual(seconds, lasts);
    return numbersOf(path.join(out, "320x180.mp4"));
  };
  for (const sound of [0, 5]) {
    const film = goesOn(path.join(dir, `past-${sound}.mp4`), sound);
    assert.equal(inFile(film).find((s) => s.kind === "video").seconds, 2.08, "the film states less for its picture than that lasts");
    const wanted = [...Array(50).keys(), ...Array(50).fill(49), ...Array(75).fill(100), 175];
    assert.deepEqual(filed(film, [7.04, 7.04]), wanted, `a sound of ${sound} s`);
    assert.deepEqual(filed(film, [7.04, 6.04], ["--from", "1"]), wanted.slice(25), `a sound of ${sound} s, from 1 s on`);
  }
  // The last of a few frames, seconds apart, stands for no longer than one of the source's: the
  // file has that beside it, or, where a frame shown before it is stored after it, the
  // seconds until that one is decoded, 2.8 of them. ffmpeg 4.4 takes 0.4 s for any of them.
  // ffmpeg 9.1 has 7.16 s beside the one stored last, the time until the next is shown.
  for (const [name, at, end, order] of [["past-few", [0, 50, 110, 150, 220, 260, 330, 375], 15.04, ["-bf", "3"]], ["past-late", [0, 20, 50, 120, 299], 12, ["-bf", "1", "-x264-params", "b-adapt=0"]]]) {
    const few = paintedVideo(path.join(dir, `${name}.mp4`), { rate: "25", n: at.at(-1) + 1, paint: numbered, output: [...order, "-vf", `select='${at.map((n) => `eq(n,${n})`).join("+")}'`, ...(knows("-fps_mode") ? ["-fps_mode", "vfr"] : ["-vsync", "vfr"])] });
    assert.ok(inFile(few).find((s) => s.kind === "video").seconds < end - 0.05);
    const stored = spawnSync("ffprobe", ["-v", "error", "-select_streams", "v", "-show_entries", "packet=pts_time", "-of", "csv=p=0", few], { encoding: "utf8" }).stdout.trim().split("\n").map(parseFloat);
    assert.equal(stored.at(-1) < Math.max(...stored), name === "past-late", `${name}: ${stored}`);
    for (const env of [process.env, asNine(dir)]) {
      const shown = filed(few, (seconds) => seconds.every((s) => s > end - 0.02 && s < end + 0.38), [], undefined, env);
      assert.deepEqual([...new Set(shown)], at);
    }
  }
  // As a phone cuts a recording of its screen: the frames go on in the file, and its
  // edit list ends it at 2.4 s, whatever ffprobe says of its length (4.4 gives the 4 s).
  const cut = paintedVideo(path.join(dir, "cut-by-edits.mp4"), { rate: "25", n: 100, paint: numbered, output: ["-bf", "2", "-g", "100"] });
  const bytes = fs.readFileSync(cut);
  bytes.writeUInt32BE(2.4 * bytes.readUInt32BE(bytes.indexOf("mvhd") + 16), bytes.indexOf("elst") + 12);
  fs.writeFileSync(cut, bytes);
  assert.deepEqual(filed(cut, [probe(cut).duration, 2.4], [], /The picture of \S+ ends/), [...Array(60).keys()]);
  // A time gone wrong is no moment of the video.
  const far = paintedVideo(path.join(dir, "far.mp4"), { rate: "25", n: 51, paint: numbered, output: ["-bf", "3", "-vf", "setpts='if(eq(N,50),4000/TB,PTS)'", ...PASS()] });
  const stated = kitProbe(far, far);
  assert.ok(numbersOf(far).length === 51 && stated.video.duration < 3 && (await framesPast(stated)) === stated, String(stated.video.duration));
});

test("a recording that never says how long a frame is shown is as long as its picture and its first sound, whatever length it states, and one without a sound stands to that length unless the file breaks off", () => {
  const later = (ms) => thirty(1500).map((t) => t + ms);
  const place = 1.5 + 1 / 30;
  for (const [name, given, seconds, stated] of [
    ["late", { at: later(7000), length: true }, place, "8.5"],
    ["late with a sound", { at: later(7000), sound: 2.5, length: true }, 2.5, "9.5"],
    ["with a second sound", { at: later(0), sound: 2, second: 6, length: true }, 2, "6.0"],
    ["states more than its sound", { at: later(0), sound: 2, length: 6 }, 2, "6.0"],
    ["states less", { at: later(0), length: 0.5 }, place],
    ["stands", { at: later(0), length: 4 }, 4],
    ["stands and is late", { at: later(7000), length: 11 }, 4, "11.0"],
    ["breaks off", { at: later(0), length: 6 }, null, "6.0"],
  ]) {
    const file = recording(path.join(dir, `ends-${name.replace(/ /g, "-")}.mkv`), given);
    if (seconds === null) fs.truncateSync(file, Math.floor(fs.statSync(file).size / 2));
    const last = numbersOf(file).pop();
    const wanted = seconds === null ? (last + 1) / 30 : seconds;
    assert.ok(seconds === null ? last > 5 && last < 40 : last === 45, `${name}: ${last}`);
    const out = outDir(path.basename(file, ".mkv"));
    const run = cli([file, "--for", "320x180", "--out", out]);
    assert.equal(run.status, 0, `${name}: ${run.stderr}`);
    const numbers = numbersOf(path.join(out, "320x180.mp4"));
    const rate = probe(path.join(out, "320x180.mp4")).video.baseFps;
    assert.equal(numbers[numbers.length - 1], last, `${name}: ${numbers.join(" ")}`);
    assert.ok(Math.abs(numbers.length / rate - wanted) < 1.01 / rate, `${name}: ${numbers.length} frames at ${rate}, and ${wanted} s`);
    const said = /ends-\S+ gives its length as (\d+\.\d)\d s, but its picture( and its sound end| ends) after (\d+\.\d\d) s, so the files end there too\./.exec(run.stdout);
    assert.deepEqual(said && [said[1], said[2] === " ends"], stated ? [stated, !given.sound] : null, `${name}: ${run.stdout}`);
    if (stated) assert.ok(Math.abs(Number(said[3]) - wanted) < 0.02, `${name}: ${said[3]}`);
  }
});

test("a length ffmpeg wrote before it knew how long the clip came out, as into a pipe, is not the clip's, and that of a recording whose bytes go wrong part way is not how long its last frame stood", () => {
  // Twenty-one frames of a video of 46, copied into a pipe: the file states the
  // length of the video they came from, whose tag goes along.
  const films = [["rated", { at: thirty(1500), stated: true }], ["unrated", { at: thirty(1500), length: true }], ["heard", { at: thirty(1500), sound: 1.5, length: true }]];
  for (const [name, given] of films) {
    const film = recording(path.join(dir, `piped-${name}.mkv`), given);
    const { stdout } = spawnSync("ffmpeg", ["-v", "error", "-i", film, "-map", "0", "-c", "copy", ...(given.sound ? ["-t", "0.7"] : ["-frames:v", "21"]), "-f", "matroska", "-"], { maxBuffer: 1 << 26 });
    const clip = path.join(dir, `piped-${name}-clip.mkv`);
    fs.writeFileSync(clip, stdout);
    const says = Number(spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", clip], { encoding: "utf8" }).stdout) || 0;
    const out = outDir(`piped-${name}`);
    const run = cli([clip, "--for", "320x180", "--out", out, "--json"]);
    assert.equal(run.status, 0, `${name}: ${run.stderr}`);
    const { files, notes } = JSON.parse(run.stdout);
    assert.ok(Math.abs(files[0].seconds - 0.7) < 0.06, `${name}, which states ${says} s: ${files[0].seconds} s`);
    // Told where it is another than the clip's own.
    const told = notes.some((note) => /^The video states a length that ffmpeg wrote before the video was done, so it was measured: 0\.7\d s, not \d\.\d\d s\.$/.test(note));
    assert.equal(told, says > 1, `${name}, which states ${says} s: ${notes.join("\n")}`);
    if (name === "rated") assert.ok(says > 1.4, `the clip states ${says} s`);
  }
  // A whole film through a pipe states its right length, which is measured with no
  // word of it. One that MKVToolNix made of a film of ffmpeg's keeps the tag that
  // names ffmpeg, and its length is its own, though it comes from no pipe.
  const film = recording(path.join(dir, "whole.mkv"), { at: thirty(1500), sound: 1.5, stated: true });
  const { stdout } = spawnSync("ffmpeg", ["-v", "error", "-i", film, "-map", "0", "-c", "copy", "-f", "matroska", "-"], { maxBuffer: 1 << 26 });
  const whole = path.join(dir, "whole-piped.mkv");
  fs.writeFileSync(whole, stdout);
  const other = path.join(dir, "whole-other.mkv");
  const name = stdout.indexOf("Lavf");
  stdout.write("libebml v1.4".padEnd(stdout.indexOf(Buffer.from([0x57, 0x41])) - name).slice(0, stdout.indexOf(Buffer.from([0x57, 0x41])) - name), name, "latin1");
  fs.writeFileSync(other, stdout);
  const lengths = [whole, other].map((file) => kitProbe(file)).map((info) => [info.unstated, info.statedAs > 1.4, info.duration > 1.4]);
  assert.deepEqual(lengths, [[true, true, false], [false, false, true]]);
  for (const file of [whole, other]) {
    const run = cli([file, "--for", "320x180", "--plan", "--out", outDir(path.basename(file, ".mkv")), "--json"]);
    assert.equal(run.status, 0, run.stderr);
    assert.ok(!JSON.parse(run.stdout).notes.some((note) => /length|measured/.test(note)), run.stdout);
  }
  // A fifth of its bytes, past the middle, is noise: ffprobe goes on behind it, and
  // says so.
  const noise = recording(path.join(dir, "noise.mkv"), { at: thirty(1500), length: 6 });
  const bytes = fs.readFileSync(noise);
  for (let i = Math.floor(bytes.length * 0.6); i < Math.floor(bytes.length * 0.8); i++) bytes[i] = (i * 7919 + 13) % 256;
  fs.writeFileSync(noise, bytes);
  const out = outDir("noise");
  const run = cli([noise, "--for", "320x180", "--out", out, "--json"]);
  assert.equal(run.status, 0, run.stderr);
  const [file] = JSON.parse(run.stdout).files;
  assert.ok(file.seconds < 1.7, `${file.seconds} s`);
});

// The light of all the frames of a file, which the filters `lay` turn before.
const light = (file, lay = "null") => spawnSync("ffmpeg", ["-v", "error", "-i", file, "-map", "0:v:0", "-vf", `${lay},format=gray`, ...PASS(), "-f", "rawvideo", "-"], { maxBuffer: 1 << 28 }).stdout;

// How many pixels of a row differ from the row above it, in all the frames of a
// file `w` wide and `h` high.
const comb = (file, w = 320, h = 180) => {
  const stdout = light(file);
  let off = 0;
  for (let k = 0; k < stdout.length; k++) if (k % (w * h) >= w && Math.abs(stdout[k] - stdout[k - w]) > 60) off++;
  return off / (stdout.length / w);
};

test("a video of 50 fields a second comes out as whole frames, with no comb where it moves, from an MP4, a MOV, a Matroska and an MPEG-TS, also where ffprobe names no field order", (t) => {
  // A bar that goes sixteen pixels a field, so the rows of the two fields of a
  // frame stand beside each other.
  const bar = (i, y) => {
    y.fill(60);
    for (let r = 0; r < 180; r++) y.fill(220, r * 320 + 16 * (i % 16) + 20, r * 320 + 16 * (i % 16) + 60);
  };
  // An ffprobe that says nothing of the fields of a stream, as that of ffmpeg 4.4
  // does of an H.264 in an MP4 or a MOV.
  const silent = path.join(dir, "no-field-order.sh");
  fs.writeFileSync(silent, `#!/bin/sh\n'${process.env.FFPROBE_PATH || "ffprobe"}' "$@" > '${silent}.said'\ncode=$?\ngrep -v '"field_order"' '${silent}.said'\nexit $code\n`, { mode: 0o755 });
  const ways = [["as it is", process.env]];
  if (process.platform === "win32") t.diagnostic("no stand-in for ffprobe on Windows");
  else ways.push(["named no order", { ...process.env, FFPROBE_PATH: silent }]);
  for (const ext of ["mp4", "mov", "mkv", "ts"]) {
    const file = paintedVideo(path.join(dir, `fields.${ext}`), { rate: "50", n: 100, paint: bar, output: ["-vf", "interlace=scan=tff:lowpass=0", "-flags", "+ildct+ilme"] });
    assert.ok(comb(file) > 10, `the ${ext} has a comb: ${comb(file)}`);
    for (const [way, env] of ways) {
      const out = outDir(`fields-${ext}-${way.replace(/ /g, "-")}`);
      const run = cli([file, "--for", "320x180", "--out", out], { env });
      assert.equal(run.status, 0, `${ext}, ${way}: ${run.stderr}`);
      const left = comb(path.join(out, "320x180.mp4"));
      assert.ok(left < 1, `${ext}, ${way}: ${left} pixels a row differ from the row above`);
      if (ext === "ts" || ext === "mkv") continue;
      const checked = cli(["check", file, "--json"], { env });
      assert.match(checked.stdout, /"progressive"[^}]*"interlaced \(tt\)"/, `${ext}, ${way}: the check says so`);
    }
  }
});

test("a video whose two fields are pictures of their own has no comb either, and the check says it is interlaced, also in an MP4 or a MOV it was put into as it is, where no ffprobe names its fields", () => {
  const ts = path.join(dir, "by-field.ts");
  ffmpeg(["-framerate", "25", "-i", fieldByField("by-field.h264", 50), "-c", "copy", ts]);
  assert.ok(comb(ts, 160, 96) > 4, `the video has a comb: ${comb(ts, 160, 96)}`);
  for (const ext of ["ts", "mp4", "mov"]) {
    const file = path.join(dir, `by-field-as.${ext}`);
    ffmpeg(["-i", ts, "-c", "copy", file]);
    const out = outDir(`by-field-${ext}`);
    const run = cli([file, "--for", "160x96", "--out", out]);
    assert.equal(run.status, 0, `${ext}: ${run.stderr}`);
    const left = comb(path.join(out, "160x96.mp4"), 160, 96);
    assert.ok(left < 0.1, `${ext}: ${left} pixels a row differ from the row above`);
    assert.match(cli(["check", file, "--json"]).stdout, /"progressive"[^}]*"interlaced \((tt|bb|tb|bt)\)"/, `${ext}: the check says so`);
  }
});

test("whole pictures a file writes as interlaced stay as they are, a tape's fields are found by its frames, and those of a video its file turns as they lie in it", () => {
  const made = (file, size, more = []) => {
    const out = outDir(`lines-${path.basename(file)}`);
    const run = cli([file, "--for", size, ...more, "--out", out]);
    assert.equal(run.status, 0, run.stderr);
    return path.join(out, `${size}.mp4`);
  };
  const said = (file) => /"progressive"[^}]*"interlaced \((\w+)\)"/.exec(cli(["check", file, "--json"]).stdout)?.[1];
  const CODED = ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-qp", "4", "-flags", "+ildct+ilme", "-x264-params", "tff=1"];
  // Fine lines all over that move: how far each row is from the two beside it. Made whole
  // once more, the picture would lose them.
  const LINES = "mandelbrot=s=320x180:r=25:start_scale=1.5:end_scale=0.3:end_pts=100";
  const whole = path.join(dir, "whole-as-fields.mp4");
  ffmpeg(["-f", "lavfi", "-i", LINES, "-t", "2", ...CODED, whole]);
  const fine = (file, from = 0) => {
    const y = light(file).subarray(from * 57_600);
    let off = 0;
    for (let k = 0; k < y.length; k++) if (k % 57_600 >= 320 && k % 57_600 < 57_280) off += Math.abs(2 * y[k] - y[k - 320] - y[k + 320]);
    return off / y.length;
  };
  // ffmpeg 4.4 has the other field first there.
  assert.match(said(whole) || "", /^(?:tt|bb)$/);
  const [was, is] = [whole, made(whole, "320x180")].map(fine);
  assert.ok(Math.abs(is - was) < 0.1 * was, `${was}, then ${is}`);

  // A MiniDV tape as an AVI: no ffprobe names its fields. A bar as high as it goes across.
  const crossing = (name, size, filter, coded) => {
    const file = path.join(dir, name);
    ffmpeg(["-f", "lavfi", "-i", `color=c=0x303030:s=${size}:r=50:d=2`, "-f", "lavfi", "-i", `color=c=white:s=40x${size.split("x")[1]}:r=50:d=2`, "-filter_complex", `[0][1]overlay=x=20+t*100,format=yuv420p,${filter}`, "-r", "25", ...coded, file]);
    return file;
  };
  const tape = crossing("tape.avi", "720x576", "interlace=scan=bff:lowpass=0,setsar=16/15", ["-c:v", "dvvideo"]);
  assert.equal(said(tape), "bb");
  assert.ok(comb(tape, 720, 576) > 2, `the tape has a comb: ${comb(tape, 720, 576)}`);
  const left = comb(made(tape, "768x576"), 768, 576);
  assert.ok(left < 0.1, `${left} pixels a row differ from the row above`);

  // A film that says of each frame by itself what it holds: two seconds of a bar in fields,
  // then two of such lines, which stay as they are.
  const both = path.join(dir, "both.mkv");
  ffmpeg(["-f", "lavfi", "-i", "color=c=0x303030:s=320x180:r=50:d=2", "-f", "lavfi", "-i", "color=c=white:s=40x180:r=50:d=2", "-f", "lavfi", "-i", `${LINES},trim=duration=2`, "-filter_complex", "[0][1]overlay=x=20+t*100,format=yuv420p,interlace=scan=tff:lowpass=0[a];[2]format=yuv420p,setfield=prog[b];[a][b]concat=n=2:v=1", "-r", "25", "-c:v", "ffv1", "-level", "3", "-flags", "+ildct+ilme", both]);
  const [first, then] = [both, made(both, "320x180")].map((file) => fine(file, 50));
  assert.ok(Math.abs(then - first) < 0.1 * first, `${first} behind the fields, then ${then}`);

  // A HuffYUV, whose decoder says nothing of its frames, by what the file names.
  const huff = crossing("huff.mkv", "320x180", "interlace=scan=tff:lowpass=0", ["-c:v", "huffyuv", "-pix_fmt", "yuv422p", "-flags", "+ildct+ilme"]);
  assert.ok(comb(huff) > 2, `the HuffYUV has a comb: ${comb(huff)}`);
  assert.ok(comb(made(huff, "320x180")) < 0.1, `${comb(made(huff, "320x180"))} pixels a row differ from the row above`);

  // Turned a quarter either way and upside down it comes out as it does upright, here with
  // pixels that are not square.
  const fields = crossing("lies.mp4", "240x180", "interlace=scan=tff:lowpass=0,setsar=4/3", CODED);
  const upright = light(made(fields, "320x180"));
  for (const [turn, size, back] of [[90, "180x320", "transpose=clock"], [180, "320x180", "hflip,vflip"], [270, "180x320", "transpose=cclock"]]) {
    const file = path.join(dir, `lies-${turn}.mp4`);
    ffmpeg(knows("-display_rotation") ? ["-display_rotation", String(turn), "-i", fields, "-c", "copy", file] : ["-i", fields, "-c", "copy", "-metadata:s:v:0", `rotate=${turn}`, file]);
    const y = light(made(file, size), back);
    assert.equal(y.length, upright.length);
    const most = y.reduce((far, one, k) => Math.max(far, Math.abs(one - upright[k])), 0);
    assert.ok(most < 40, `turned by ${turn} a point is off by ${most}`);
  }
  // Mirrored too, where ffmpeg knows how: 4.4 does not.
  for (const [flip, back] of knows("-display_hflip") ? [["-display_hflip", "hflip"], ["-display_vflip", "vflip"]] : []) {
    const file = path.join(dir, `lies${flip}.mp4`);
    ffmpeg([flip, "-i", fields, "-c", "copy", file]);
    const y = light(made(file, "320x180"), back);
    const most = y.reduce((far, one, k) => Math.max(far, Math.abs(one - upright[k])), 0);
    assert.ok(most < 40, `with ${flip} a point is off by ${most}`);
  }
});

test("a part of a film whose first minute is whole pictures has no comb where the film has fields by then", () => {
  // Written as interlaced from end to end: 62 seconds of 25 whole pictures each, then two of
  // 50 fields, over which a bar goes four pixels a field.
  const film = path.join(dir, "later.mp4");
  ffmpeg([
    "-f", "lavfi", "-i", "color=c=0x303030:s=160x96:r=50:d=64", "-f", "lavfi", "-i", "color=c=white:s=20x96:r=50:d=64",
    "-filter_complex", "[0][1]overlay=x='mod(n*4,140)',format=yuv420p,split[a][b];[a]trim=end=62,select='not(mod(n,2))',setpts=N/25/TB,setfield=tff[x];[b]trim=start=62,setpts=N/50/TB,interlace=scan=tff:lowpass=0,setfield=tff[y];[x][y]concat=n=2:v=1",
    "-r", "25", "-c:v", "libx264", "-preset", "ultrafast", "-qp", "4", "-flags", "+ildct+ilme", "-x264-params", "tff=1", film,
  ]);
  const out = outDir("later");
  const run = cli([film, "--for", "160x96", "--from", "62", "--to", "64", "--out", out]);
  assert.equal(run.status, 0, run.stderr);
  // All but the first frames, by which it is told.
  const rows = (file) => {
    const y = light(file, "trim=start_frame=4,setpts=PTS-STARTPTS");
    let off = 0;
    for (let k = 0; k < y.length; k++) if (k % 15_360 >= 160 && Math.abs(y[k] - y[k - 160]) > 60) off++;
    return off / (y.length / 160);
  };
  const part = path.join(dir, "later-part.mp4");
  ffmpeg(["-ss", "62", "-i", film, "-c:v", "libx264", "-qp", "4", part]);
  assert.ok(rows(part) > 4, `the part has a comb: ${rows(part)}`);
  const left = rows(path.join(out, "160x96.mp4"));
  assert.ok(left < 0.1, `${left} pixels a row differ from the row above`);
});

test("a window that moves shows what it follows where the path has it, within a pixel of the file, with no tremble in a video of 20 fps and no steps", async () => {
  const { pchip } = require("../skills/reframekit/scripts/lib/plan");
  // A bar 60 wide on a dark ground, `move(i)` its left edge in frame i.
  const bars = (name, rate, n, move) =>
    paintedVideo(path.join(dir, `${name}.mp4`), {
      width: 640,
      height: 360,
      rate,
      n,
      paint: (i, y) => {
        y.fill(48);
        for (let r = 60; r < 300; r++) y.fill(220, r * 640 + move(i), r * 640 + move(i) + 60);
      },
    });
  const [w, h] = [102, 180];
  const f = 360 / w;
  for (const [name, rate, move, way] of [
    ["8 pixels a frame at 20 fps", 20, (i) => 100 + 8 * i, (t) => 100 + 160 * t],
    ["1 pixel a frame at 30 fps", 30, (i) => 100 + i, (t) => 100 + 30 * t],
    ["still, the window going over it", 20, () => 290, null],
  ]) {
    const n = Math.round(2.4 * rate);
    const file = bars(`bar-${rate}-${move(1) - move(0)}`, String(rate), n, move);
    const keys = way ? Array.from({ length: n }, (_, i) => [i / rate, way(i / rate) + 30 - w / 2, 90]) : [[0, 250, 80.4], [2.2, 288, 100.8]];
    const where = pchip(keys);
    const shots = [{ n: 1, start: 0, end: n / rate, cut: "start", fade: 0, windows: { "9:16": { mode: "follow", w, h, path: keys } } }];
    const seen = await windowFrames(file, { shots, place: "360x640" });
    const off = [];
    for (let k = 0; k < seen.count; k++) {
      // The video's frame that output frame k shows, as the fps filter picks
      // it, and where the bar's middle belongs in the file then.
      let i = Math.floor((k * rate) / 30) + 1;
      while (i > 0 && (i > n - 1 || Math.round((i * 30) / rate + 1e-9) > k)) i--;
      let sum = 0;
      let moment = 0;
      for (let x = 0; x < 360; x++) {
        const v = Math.max(0, seen.at(k, x, 320)[0] - 60);
        sum += v;
        moment += v * (x + 0.5);
      }
      off.push(moment / sum - (move(i) + 30 - where(i / rate)) * f);
    }
    const most = Math.max(...off.map(Math.abs));
    const step = Math.max(...off.slice(1).map((v, i) => Math.abs(v - off[i])));
    assert.ok(most <= 0.8 && step <= 1.2, `${name}: up to ${most.toFixed(1)} pixels off and ${step.toFixed(1)} from one frame to the next: ${off.slice(0, 12).map((v) => v.toFixed(1)).join(" ")}`);
  }
});

test("a video that goes from padded to cropped shots and back 300 times is padded where it should be, by an expression ffmpeg 9 does not find too deep", () => {
  const { padExpression } = require("../skills/reframekit/scripts/lib/render");
  // Shots of two frames each, at 30 a second.
  const shots = Array.from({ length: 600 }, (_, i) => ({ n: i + 1, start: i / 15, end: (i + 1) / 15, fade: 0, windows: { k: { mode: i % 2 ? "crop" : "pad" } } }));
  const when = padExpression(shots, "k", { fps: 30, end: 40 });
  // In a plain row each + lies one deeper than the one before it, and ffmpeg
  // 9 stops at a hundred, so the longest row is what counts on any version.
  const row = [0];
  let [level, most] = [0, 0];
  for (const c of when) {
    if (c === "(") row[++level] = 0;
    else if (c === ")") level--;
    else if (c === "+") most = Math.max(most, ++row[level]);
  }
  assert.ok(most <= 3, `${most} in a row`);
  const color = (name) => ["-f", "lavfi", "-i", `color=c=${name}:s=16x16:r=30:d=40`];
  const r = spawnSync("ffmpeg", ["-v", "error", ...color("black"), ...color("white"), "-filter_complex", `[0:v][1:v]overlay=enable='${when}'[v]`, "-map", "[v]", "-f", "rawvideo", "-pix_fmt", "gray", "pipe:1"], { maxBuffer: 2 ** 24 });
  assert.equal(r.status, 0, String(r.stderr));
  const padded = Array.from({ length: r.stdout.length / 256 }, (_, k) => r.stdout[k * 256] > 128);
  assert.equal(padded.length, 1200);
  assert.deepEqual(padded.flatMap((shown, k) => (shown === (Math.floor(k / 2) % 2 === 0) ? [] : [k])), []);
});

test("frames whose packets state no time, as in an AVI or an MPEG-PS with B-frames, have the times ffmpeg shows them at, so a window that moves does not tremble there either", async () => {
  const { probe: kitProbe, frameTimes } = require("../skills/reframekit/scripts/lib/ffmpeg");
  // A bar that goes 8 pixels a frame, and the times of its frames as the
  // filter graph has them.
  const move = (i) => 100 + 8 * i;
  for (const [name, rate, output] of [["bar.avi", 20, []], ["bar.mpg", 25, ["-c:v", "mpeg2video", "-q:v", "2", "-bf", "2"]]]) {
    const n = 40;
    const file = paintedVideo(path.join(dir, name), {
      width: 640,
      height: 360,
      rate: String(rate),
      n,
      paint: (i, y) => {
        y.fill(48);
        for (let r = 60; r < 300; r++) y.fill(220, r * 640 + move(i), r * 640 + move(i) + 60);
      },
      output,
    });
    const listed = spawnSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "packet=pts", "-of", "csv=p=0", file], { encoding: "utf8" }).stdout;
    assert.match(listed, /N\/A/, `${name} states a time for each of its packets, so it tests nothing`);
    const info = kitProbe(file);
    const times = await frameTimes(info);
    assert.equal(times.length, n, name);
    for (let i = 1; i < n; i++) assert.ok(Math.abs(times[i] - times[0] - i / rate) < 1e-5, `${name}: frame ${i} at ${times[i]}`);
    const [w, h] = [102, 180];
    const keys = Array.from(times, (t, i) => [t, move(i) + 30 - w / 2, 90]);
    const seen = await windowFrames(file, { shots: [{ n: 1, start: 0, end: times[n - 1] + 1 / rate, cut: "start", fade: 0, windows: { "9:16": { mode: "follow", w, h, path: keys } } }], place: "360x640" });
    // The bar stays in the middle of the file, on every frame of the length
    // the video states.
    for (let k = 0; k < Math.round(info.duration * seen.rate); k++) {
      let [sum, moment] = [0, 0];
      for (let x = 0; x < 360; x++) {
        const v = Math.max(0, seen.at(k, x, 320)[0] - 60);
        sum += v;
        moment += v * (x + 0.5);
      }
      assert.ok(Math.abs(moment / sum - 180) <= 2, `${name}: at frame ${k} the bar is at ${(moment / sum).toFixed(1)}`);
    }
  }
});

test("each line that moves a window has an end, without which ffmpeg goes over every line before it again for each frame", () => {
  const { cropCommands } = require("../skills/reframekit/scripts/lib/render");
  const seconds = 200;
  const keys = Array.from({ length: seconds + 1 }, (_, i) => [i, 100 * (i % 2), 40 * (i % 3)]);
  const shots = [{ n: 1, start: 0, end: seconds, cut: "start", fade: 0, windows: { "9:16": { mode: "follow", w: 102, h: 180, path: keys } } }];
  const { files } = cropCommands(shots, "9:16", { fps: 30, end: seconds, picture: { x: 0, y: 0, w: 320, h: 180 }, width: 180, height: 320 });
  assert.deepEqual(Object.keys(files), ["window.cmd", "window-b.cmd"]);
  for (const text of Object.values(files)) {
    const lines = text.split("\n").filter(Boolean);
    assert.ok(lines.length > seconds * 10, `${lines.length} lines`);
    for (const line of lines) {
      const m = /^(\d+\.\d{4})-(\d+\.\d{4}) crop@(win|out) /.exec(line);
      assert.ok(m && Number(m[2]) > Number(m[1]) && Number(m[2]) - Number(m[1]) < 0.034, line);
    }
  }
  // Processor seconds of ffmpeg alone, from its own -benchmark.
  const own = fs.mkdtempSync(path.join(dir, "lines-"));
  const cost = (text) => {
    fs.writeFileSync(path.join(own, "window.cmd"), text);
    const r = spawnSync("ffmpeg", ["-hide_banner", "-nostdin", "-benchmark", "-filter_complex_threads", "1", "-filter_complex", `color=s=320x180:r=30:d=${seconds},format=yuv420p,sendcmd=f=window.cmd,crop@win=w=102:h=180:x=0:y=0,crop=16:16[v]`, "-map", "[v]", "-f", "null", "-"], { cwd: own, encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    const m = /bench: utime=([\d.]+)s stime=([\d.]+)s/.exec(r.stderr);
    return Number(m[1]) + Number(m[2]);
  };
  const ended = cost(files["window.cmd"]);
  const open = cost(files["window.cmd"].replace(/^([\d.]+)-[\d.]+/gm, "$1"));
  assert.ok(ended * 2 < open, `${seconds * 30} frames took ${ended} s of the processor, and ${open} s with lines that have no end`);
});

// Videos of 640x360 with one light square, 40 pixels wide, `at(i)` its left
// and top edge in frame i; spot() is where it is in a frame of a file and how
// wide, from its light.
const square = (name, { rate = 30, n, at }) =>
  paintedVideo(path.join(dir, `${name}.mp4`), {
    width: 640,
    height: 360,
    rate: String(rate),
    n,
    paint: (i, y) => {
      y.fill(48);
      const [left, top] = at(i);
      for (let r = top; r < top + 40; r++) y.fill(220, r * 640 + left, r * 640 + left + 40);
    },
  });
function spot(seen, k) {
  const light = seen.luma(k);
  let sum = 0;
  let across = 0;
  let down = 0;
  for (let i = 0; i < light.length; i++) {
    const v = light[i] - 60;
    if (v <= 0) continue;
    sum += v;
    across += v * ((i % seen.width) + 0.5);
    down += v * (Math.floor(i / seen.width) + 0.5);
  }
  return { x: across / sum, y: down / sum, side: Math.sqrt(sum / 160) };
}
const oneShot = (key, window, end = 2) => [{ n: 1, start: 0, end, cut: "start", fade: 0, windows: { [key]: { mode: "follow", ...window } } }];

test("a window that zooms keeps what it is on where the path has it, at the picture's edge and while it follows too, and draws it at the size asked for", async () => {
  const { windowPath } = require("../skills/reframekit/scripts/lib/plan");
  const high = (w) => (w * 16) / 9;
  const mid = (t, x, y, w) => [t, x - w / 2, y - high(w) / 2, w];
  const still = square("zoom-still", { n: 60, at: () => [300, 160] });
  const edge = square("zoom-edge", { n: 60, at: () => [596, 300] });
  const moving = square("zoom-moving", { rate: 20, n: 40, at: (i) => [100 + 8 * i, 160] });
  for (const [name, file, path, where] of [
    ["round the middle", still, [mid(0, 300, 190, 180), mid(0.4, 300, 190, 180), mid(1.4, 330, 170, 90), mid(2, 330, 170, 90)], () => [320, 180]],
    ["at the picture's edge", edge, [[0, 460, 40, 180], [0.4, 460, 40, 180], [1.4, 538, 360 - high(102), 102], [2, 538, 360 - high(102), 102]], () => [616, 320]],
    ["while it follows, at 20 fps", moving, Array.from({ length: 40 }, (_, i) => mid(i / 20, 120 + 8 * i, 180, 180 - 78 * Math.min(1, i / 30))), (i) => [120 + 8 * i, 180]],
  ]) {
    const shots = oneShot("9:16", { w: 180, h: 320, path });
    const seen = await windowFrames(file, { shots, place: "360x640" });
    const at = windowPath(shots, "9:16");
    for (let k = 0; k < seen.count; k++) {
      let i = seen.times.length - 1;
      while (i > 0 && Math.round(seen.times[i] * 30 + 1e-6) > k) i--;
      const [x, y, w] = at(seen.times[i]);
      const scale = 360 / w;
      const [mx, my] = where(i);
      const s = spot(seen, k);
      const off = [s.x - (mx - x) * scale, s.y - (my - y) * scale];
      assert.ok(Math.max(...off.map(Math.abs)) <= 1.8, `${name}, frame ${k}: ${off.map((v) => v.toFixed(2)).join(" and ")} pixels off`);
      assert.ok(Math.abs(s.side / (40 * scale) - 1) < 0.012, `${name}, frame ${k}: ${s.side.toFixed(1)} pixels wide, not ${(40 * scale).toFixed(1)}`);
    }
  }
});

test("a picture that has the place's shape already can be zoomed into, in one shot beside one that shows it whole, and through a fade from the one to the other", async () => {
  const file = square("zoom-same-shape", { n: 120, at: () => [300, 160] });
  const shots = (fade) => [
    { n: 1, start: 0, end: 2, cut: "start", fade: 0, windows: { "16:9": { mode: "full" } } },
    { n: 2, start: 2, end: 4, cut: "given", fade, windows: { "16:9": { mode: "follow", w: 320, h: 180, path: [[2, 160, 90]] } } },
  ];
  const cut = await windowFrames(file, { shots: shots(0), key: "16:9", place: "640x360" });
  for (const [k, side] of [[0, 40], [59, 40], [60, 80], [119, 80]]) assert.ok(Math.abs(spot(cut, k).side - side) < 0.6, `frame ${k}: the square is ${spot(cut, k).side.toFixed(1)} wide, not ${side}`);
  // Nothing moves within a shot, so each window is one crop, whole.
  assert.deepEqual(Object.keys(cut.commands), ["window-1.cmd"]);
  const faded = await windowFrames(file, { shots: shots(0.5), key: "16:9", place: "640x360" });
  const sides = Array.from({ length: faded.count }, (_, k) => spot(faded, k).side);
  assert.ok(Math.abs(sides[59] - 40) < 1 && Math.abs(sides[76] - 80) < 1.2, sides.slice(56, 80).map((v) => v.toFixed(1)).join(" "));
  for (let k = 1; k < sides.length; k++) assert.ok(sides[k] >= sides[k - 1] * 0.99 && sides[k] <= sides[k - 1] * 1.12, `from frame ${k - 1} to ${k} it goes from ${sides[k - 1].toFixed(1)} to ${sides[k].toFixed(1)}`);
});

test("windows that hold still, of one size or of two, keep the one crop they had, word for word", async () => {
  const file = square("holds-still", { n: 120, at: () => [300, 160] });
  const two = [
    { n: 1, start: 0, end: 2, cut: "start", fade: 0, windows: { "9:16": { mode: "follow", w: 202, h: 360, path: [[0, 219, 0]] } } },
    { n: 2, start: 2, end: 4, cut: "given", fade: 0, windows: { "9:16": { mode: "follow", w: 102, h: 180, path: [[2, 270, 90], [4, 270, 90]] } } },
  ];
  const seen = await windowFrames(file, { shots: two });
  assert.match(seen.graph, /,sendcmd=f=window-1\.cmd,crop@win=w=202:h=360:x=220:y=0,setsar=1,scale=180:320:flags=lanczos,setsar=1,format=yuv420p,/);
  assert.deepEqual(seen.commands, { "window-1.cmd": "0.0000-0.0167 crop@win w 202, crop@win h 360, crop@win x 220, crop@win y 0;\n1.9833-2.0167 crop@win w 102, crop@win h 180, crop@win x 270, crop@win y 90;\n" });
  assert.ok(Math.abs(spot(seen, 59).side - (40 * 180) / 202) < 0.6 && Math.abs(spot(seen, 60).side - (40 * 180) / 102) < 0.8);
});
