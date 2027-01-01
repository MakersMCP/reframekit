"use strict";

// --for whole, the video itself: all of its picture in its own size and at its own
// rate, its sound as loud as it is. And --mb, the most megabytes a file may weigh, for
// it and for a place's file: what is made fits, what cannot fit is refused with what
// would, and a later check holds the file to the size it was made under.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { dir, ffmpeg, cli, runParams, outDir, probe, loudness, frameAt, paintedVideo, recording, numbered, numbersOf, fixture } = require("./helpers");
const { heldTo, placeFor, parsePlaces, sized } = require("../skills/reframekit/scripts/lib/places");

// Grain that changes with every frame, which no encoder makes small, under a tone.
const grainy = (seconds, { size = "320x180", sound = true } = {}) =>
  fixture(`grain-${seconds}-${size}-${sound}`, {
    name: "whole",
    make: (file) => ffmpeg(["-f", "lavfi", "-i", `testsrc2=s=${size}:r=30:d=${seconds},noise=all_seed=7:alls=45:allf=t+u`, ...(sound ? ["-f", "lavfi", "-i", `sine=f=440:r=48000:d=${seconds},volume=0.3`] : []), "-c:v", "libx264", "-preset", "ultrafast", "-crf", "18", "-pix_fmt", "yuv420p", ...(sound ? ["-c:a", "aac", "-b:a", "192k"] : []), file]),
  });

let runs = 0;
function made(video, params) {
  const out = outDir(`whole-${(runs += 1)}`);
  const r = runParams({ video, out, json: true, ...params });
  assert.equal(r.status, 0, r.stderr);
  const formats = JSON.parse(r.stdout);
  return { out, formats, notes: formats.notes.join("\n"), files: formats.files, file: path.join(out, "whole.mp4"), report: fs.readFileSync(path.join(out, "FORMATS.md"), "utf8") };
}
const refused = (video, params) => {
  const out = outDir(`whole-${(runs += 1)}`);
  const r = runParams({ video, out, ...params });
  assert.notEqual(r.status, 0, r.stdout);
  return { status: r.status, said: r.stderr, says: r.stderr.trim().split("\n").filter((line) => /^reframekit: /.test(line)).join("\n"), left: fs.existsSync(out) ? fs.readdirSync(out) : [] };
};
const soundRateOf = (file) => Number(spawnSync("ffprobe", ["-v", "error", "-select_streams", "a:0", "-show_entries", "stream=bit_rate", "-of", "csv=p=0", file], { encoding: "utf8" }).stdout.trim());

test("a size alone makes the video itself under it, in its own size, and uses the room", () => {
  const { files, file, notes, report, out } = made(grainy(8), { mb: 1 });
  assert.deepEqual(files.map((f) => f.file), ["whole.mp4"]);
  const { size } = fs.statSync(file);
  assert.ok(size <= 1e6 && size > 0.85e6, `${size} bytes`);
  assert.equal(files[0].bytes, size);
  const info = probe(file);
  assert.deepEqual([info.video.width, info.video.height, info.video.fps, info.video.codec, info.video.pixFmt, info.audio.codec], [320, 180, 30, "h264", "yuv420p", "aac"]);
  assert.ok(Math.abs(info.duration - 8) < 0.05, `${info.duration} s`);
  assert.deepEqual([files[0].mb, files[0].twoPass.asked, files[0].twoPass.limit, files[0].pass], [1, 1, 1e6, true]);
  assert.match(notes, /^whole\.mp4 (came out at \d+\.\d MB, over the 1 MB asked for|was over the 1 MB asked for (within its first second|after its first \d\.\d s)), so it was encoded again in two passes at a lower bit rate, \d{3} kb\/s\.$/m);
  assert.match(report, /^# The whole of grain/);
  assert.match(report, new RegExp(`\\n## File size\\n\\nIt was to have at most 1 MB, 1,000,000 bytes, and has ${size.toLocaleString("en-US")}\\.\\n`));
  assert.doesNotMatch(report, /window|crop\.json|sheet|## Limits|## Shots|undefined|null|NaN/);
  // No plan and no sheet, as it has no windows.
  assert.deepEqual(fs.readdirSync(out).sort(), ["FORMATS.md", "formats.json", "whole-cover.jpg", "whole.mp4"]);
  // The check of the folder goes by the size the file was made under.
  const check = () => runParams({ command: "check", target: out, json: true });
  const row = (r) => JSON.parse(r.stdout).results[0].checks.find((c) => c.name === "file size");
  const right = check();
  assert.equal(right.status, 0, right.stderr);
  assert.deepEqual([row(right).status, row(right).expected], ["pass", "1 MB at most"]);
  fs.appendFileSync(file, Buffer.alloc(1e6 - size + 1));
  const over = check();
  assert.equal(over.status, 1);
  assert.equal(row(over).status, "fail");
});

test("an encode is ended where it is over the size asked for, and goes on where a place takes any size", () => {
  // Its first second alone weighs more than 1 MB.
  const film = grainy(12, { size: "1280x720", sound: false });
  const run = (params) => {
    const out = outDir(`whole-${(runs += 1)}`);
    const r = runParams({ video: film, out, ...params });
    assert.equal(r.status, 0, r.stderr);
    return { said: r.stderr, made: JSON.parse(fs.readFileSync(path.join(out, "formats.json"), "utf8")) };
  };
  const { said, made } = run({ mb: 1.5 });
  const { overAt, firstBytes, limit } = made.files[0].twoPass;
  assert.ok(overAt >= 0 && overAt < 9, `${overAt} s`);
  assert.deepEqual([firstBytes, limit], [undefined, 1.5e6]);
  assert.match(said, /whole\.mp4 is over 1\.5 MB (within its first second|after its first \d\.\d s) of 12\.0: encoding again at \d{3} kb\/s/);
  assert.doesNotMatch(said, /whole\.mp4: 75%/);
  assert.match(made.notes.join("\n"), /^whole\.mp4 was over the 1\.5 MB asked for (within its first second|after its first \d\.\d s), so it was encoded again in two passes/m);
  // Where a place of the same encode takes a file of any weight, as a size does, all of it is made.
  const shared = run({ for: "1280x720,google-shopping", mode: "fit" });
  assert.deepEqual(shared.made.files.map((f) => f.twoPass || null), shared.made.files.map(() => null));
});

test("a video that is under the size already is encoded once", () => {
  const { files, notes } = made(fixture("twoShots"), { mb: 25 });
  assert.equal(files[0].twoPass, null);
  assert.equal(files[0].mb, 25);
  assert.doesNotMatch(notes, /encoded again/);
});

test("a video that fits by itself and is what every player takes is said to be ready to go as it is, and no other", () => {
  const clip = (name, ext, ...how) => fixture(name, { name: "whole", ext, make: (file) => ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=2", "-f", "lavfi", "-i", "sine=f=440:r=48000:d=2,volume=0.3", ...how, file]) });
  const h264 = ["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p"];
  const plain = clip("plain", "mp4", ...h264, "-c:a", "aac");
  const said = (video, params) => made(video, params).formats.notes.filter((note) => /as it is/.test(note));
  const weighs = `${Math.round(fs.statSync(plain).size / 1e3)} KB`;
  const END = "already, which browsers, phones and computers play. It can go as it is: whole.mp4 is made anew from it and holds no more.";
  assert.deepEqual(said(plain, { mb: 1 }), [`The video itself weighs ${weighs}, within the 1 MB asked for, and is H.264 with AAC in an MP4 ${END}`]);
  assert.deepEqual(said(plain, { for: "whole" }), [`The video itself is H.264 with AAC in an MP4 ${END}`]);
  assert.deepEqual(said(plain, { resolution: "720p" }), [`The video itself is H.264 with AAC in an MP4 ${END}`]);
  assert.deepEqual(said(clip("mute", "mov", ...h264, "-an"), { mb: 1 }).map((note) => note.replace(/ weighs \d+ KB, within the 1 MB asked for, and/, "")), [`The video itself is H.264 in a MOV ${END}`]);
  // A phone's film can name the place it was filmed at, which no file of this kit holds.
  assert.deepEqual(said(clip("placed", "mp4", ...h264, "-c:a", "aac", "-metadata", "location=+41.0082+028.9784/"), { for: "whole" }), ["The video itself is H.264 with AAC in an MP4 already, which browsers, phones and computers play. It could go as it is, but it says where it was filmed, which whole.mp4 does not."]);
  // Not where the run changes something of it: a part, its rate, its loudness, its lines.
  for (const params of [{ mb: 1, to: 1 }, { mb: 1, fps: 25 }, { mb: 1, lufs: -14 }, { mb: 1, resolution: "144p" }]) assert.deepEqual(said(plain, params), [], JSON.stringify(params));
  // Nor where it weighs more, or some player shows no picture of it or plays it silent.
  const large = grainy(8);
  assert.ok(fs.statSync(large).size > 1e6);
  assert.deepEqual(said(large, { mb: 1 }), []);
  for (const [name, ext, ...how] of [["full", "mp4", ...h264.slice(0, 4), "-pix_fmt", "yuv444p", "-c:a", "aac"], ["mp3", "mp4", ...h264, "-c:a", "libmp3lame"], ["box", "mkv", ...h264, "-c:a", "aac"], ["fields", "mp4", ...h264, "-flags", "+ilme+ildct", "-x264-params", "tff=1", "-c:a", "aac"], ["left", "mp4", "-af", "pan=stereo|c0=c0|c1=0*c0", ...h264, "-c:a", "aac"]]) assert.deepEqual(said(clip(name, ext, ...how), { mb: 1 }), [], name);
  // One in HDR gets ordinary colors, and its note names what there is: no plan and no pictures of one.
  const { notes } = made(clip("hlg", "mp4", "-vf", "setparams=color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc", ...h264, "-color_primaries", "bt2020", "-color_trc", "arib-std-b67", "-colorspace", "bt2020nc", "-c:a", "aac"), { mb: 1 });
  assert.match(notes, /^The video is in HDR\. whole\.mp4 has it in ordinary color \(SDR\), /m);
  assert.doesNotMatch(notes, /as it is/);
});

test("the whole video's sound is as loud as it was, unless a loudness is asked for", () => {
  const film = fixture("twoShots");
  const was = loudness(film).integrated;
  assert.ok(was < -18, `${was} LUFS`);
  const own = made(film, { for: "whole" });
  assert.ok(Math.abs(loudness(own.file).integrated - was) < 0.3, `${loudness(own.file).integrated} LUFS, and the video's ${was}`);
  assert.equal(own.formats.lufs, null);
  assert.equal(own.files[0].normalization, null);
  assert.match(own.report, /The sound is at the level it has in the video, with no loudness set, as stereo AAC at 48 kHz: whole\.mp4 measures -\d+\.\d LUFS\. --lufs sets one\./);
  const set = made(film, { for: "whole", lufs: -16 });
  assert.ok(Math.abs(loudness(set.file).integrated + 16) < 0.6, `${loudness(set.file).integrated} LUFS`);
});

test("one channel of sound goes to both sides of the whole video at the level it has, as a player gives it", () => {
  const film = fixture("one-channel", { name: "whole", make: (file) => ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=160x90:r=30:d=3", "-f", "lavfi", "-i", "sine=f=440:r=48000:d=3", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-ac", "1", file]) });
  const mean = (file) => Number(/mean_volume: (-?[\d.]+) dB/.exec(spawnSync("ffmpeg", ["-hide_banner", "-nostats", "-i", file, "-af", "volumedetect", "-f", "null", "-"], { encoding: "utf8" }).stderr)[1]);
  const { file } = made(film, { for: "whole" });
  assert.equal(probe(film).audio.channels, 1);
  assert.equal(probe(file).audio.channels, 2);
  assert.ok(Math.abs(mean(file) - mean(film)) < 0.3, `${mean(file)} dB, and the video's ${mean(film)}`);
  // One set to a loudness comes to that all the same.
  assert.ok(Math.abs(loudness(made(film, { for: "whole", lufs: -16 }).file).integrated + 16) < 0.6);
});

test("the sound takes a quarter of a small file's bits at most", () => {
  // 1.5 MB over 30 s are 380 kb/s, of which 96 is a quarter and 64 the next rate under it.
  const { file, files } = made(grainy(30, { size: "160x90" }), { mb: 1.5 });
  assert.equal(files[0].twoPass.sound, 64_000);
  assert.ok(soundRateOf(file) < 75_000, `${soundRateOf(file)} b/s`);
  assert.ok(fs.statSync(file).size <= 1.5e6);
  // A place's own limit leaves it 128 however long the file is, as its files always had,
  // and an app preview keeps the 256 it is made with while its size has room.
  const { soundRate } = require("../skills/reframekit/scripts/lib/render");
  assert.deepEqual([[5e6, 105, 192_000], [5e6, 105, 192_000, 5], [512e6, 60, 192_000], [12e6, 20, 256_000, 12], [6e6, 20, 256_000, 6], [2.5e6, 20, 256_000, 2.5]].map((asked) => soundRate(...asked)), [128_000, 64_000, 192_000, 256_000, 256_000, 192_000]);
});

test("a video whose sound begins after the part made of it ends has a silent track as long as its picture", () => {
  const film = fixture("late-sound", { name: "whole", make: (file) => ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=160x90:r=30:d=6", "-itsoffset", "3", "-f", "lavfi", "-i", "sine=f=440:r=48000:d=3", "-map", "0:v", "-map", "1:a", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", file]) });
  const { file } = made(film, { for: "whole", seconds: 2 });
  const packets = Number(spawnSync("ffprobe", ["-v", "error", "-select_streams", "a:0", "-count_packets", "-show_entries", "stream=nb_read_packets", "-of", "csv=p=0", file], { encoding: "utf8" }).stdout.trim().replace(/,$/, ""));
  assert.ok(packets > 90 && packets < 97, `${packets} packets of 1024 samples beside 2 s of picture`);
});

test("a size that leaves the picture nearly nothing is refused before the work, and what the refusal gives fits", () => {
  // A picture that moves a little and whose sound begins late, so the whole's sound takes fewer bits a second than a part's.
  const film = fixture("late-tone", { name: "whole", make: (file) => ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=160x90:r=10:d=60", "-f", "lavfi", "-i", "aevalsrc=if(gt(t\\,20)\\,0.3*sin(2763*t)+0.2*(random(0)-0.5)\\,0):s=48000:d=60", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "1", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", file]) });
  const no = refused(film, { mb: 0.5 });
  assert.equal(no.status, 1);
  const m = /^reframekit: whole\.mp4 does not fit in 0\.5 MB: over its 60\.00 s that leaves the picture less than 30 kb\/s, too little for any video\. Give --mb (\d(?:\.\d)?), or a part of at most (\d+) s, by --from and --to$/.exec(no.says);
  assert.ok(m, no.says);
  assert.deepEqual(no.left, []);
  const [mb, seconds] = [Number(m[1]), Number(m[2])];
  assert.ok(mb > 0.7 && mb < 0.9 && seconds > 35 && seconds < 42, `${mb} MB, ${seconds} s`);
  for (const params of [{ mb }, { mb: 0.5, from: 60 - seconds, to: 60 }]) {
    const { file } = made(film, params);
    assert.ok(fs.statSync(file).size <= params.mb * 1e6, `${fs.statSync(file).size} bytes for ${params.mb} MB`);
  }
});

test("what a refusal names has room for the file's own lists of its frames", () => {
  const { tooSmall, listBits } = require("../skills/reframekit/scripts/lib/render");
  // Measured in files of a minute, in bytes a second: of 60, 30 and 10 frames, and the same beside a sound.
  const told = (fps, sound) => Math.round(listBits(fps, sound) / 8);
  for (const [fps, silent, both] of [[60, 720, 1410], [30, 357, 912], [10, 116, 272]]) {
    assert.ok(Math.abs(told(fps, false) / silent - 1) < 0.06, `${fps} fps: ${told(fps, false)}`);
    assert.ok(Math.abs(told(fps, true) / both - 1) < 0.06, `${fps} fps beside a sound: ${told(fps, true)}`);
  }
  const named = (lists) => / Give --mb (\d(?:\.\d)?), or a part of at most (\d+):(\d\d), /.exec(tooSmall("whole.mp4", 0.5, 145.62, { lists }));
  assert.deepEqual([named(0).slice(1), named(listBits(60, false)).slice(1)], [["0.6", "2", "06"], ["0.7", "1", "46"]]);
  // And such a film, once more with what it was told.
  const film = fixture("many-frames", { name: "whole", make: (file) => ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=160x90:r=60:d=150", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "10", "-pix_fmt", "yuv420p", file]) });
  const m = /does not fit in 0\.5 MB: over its 150\.00 s that leaves the picture less than 30 kb\/s, too little for any video\. Give --mb (\d(?:\.\d)?), or a part of at most (\d+):(\d\d), by --from and --to$/.exec(refused(film, { mb: 0.5 }).says);
  assert.ok(m);
  for (const params of [{ mb: Number(m[1]) }, { mb: 0.5, from: 0, to: Number(m[2]) * 60 + Number(m[3]) }]) {
    const { file } = made(film, params);
    assert.ok(fs.statSync(file).size <= params.mb * 1e6, `${fs.statSync(file).size} bytes for ${params.mb} MB`);
  }
});

// An ffmpeg that does something else with the second pass of an encode, by a line of sh, or
// with every call, by the lines of `all`, which may name the program itself as $real.
const standIn = (name, line, all = `case "$*" in *"-pass 3 "*) ${line};; esac`) => {
  const bin = outDir(name);
  fs.mkdirSync(bin, { recursive: true });
  const real = spawnSync("sh", ["-c", "command -v ffmpeg"], { encoding: "utf8" }).stdout.trim();
  fs.writeFileSync(path.join(bin, "ffmpeg"), `#!/bin/sh\nreal="${real}"\n${all}\nexec "$real" "$@"\n`);
  fs.chmodSync(path.join(bin, "ffmpeg"), 0o755);
  return { env: { ...process.env, FFMPEG_PATH: path.join(bin, "ffmpeg") } };
};

test("a size the encoder cannot reach ends the run with the one that would do, by the encoder's own words or by what it made", { skip: process.platform === "win32" }, () => {
  // x264 starts no second pass at a rate its frames' own headers do not fit in, and says what they take.
  const { tooLow } = require("../skills/reframekit/scripts/lib/render");
  const at = path.join(dir, "too-low");
  const pass = (n, ...out) => spawnSync("ffmpeg", ["-nostdin", "-hide_banner", "-nostats", "-loglevel", "error", "-f", "lavfi", "-i", "testsrc2=s=1280x720:r=60:d=2", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-preset", "veryfast", "-b:v", "3k", "-pass", String(n), "-passlogfile", at, "-an", ...out], { encoding: "utf8" });
  assert.equal(pass(1, "-f", "null", "-").status, 0);
  const second = pass(2, "-y", `${at}.mp4`);
  assert.notEqual(second.status, 0);
  assert.ok(tooLow(second.stderr) > 3000 && tooLow(second.stderr) < 100_000, second.stderr);
  assert.equal(tooLow("Conversion failed!"), 0);
  const film = grainy(8);
  const no = (says) => {
    const out = outDir(`whole-${(runs += 1)}`);
    const r = runParams({ video: film, out, mb: 0.5 }, standIn(`second-${runs}`, says));
    assert.equal(r.status, 1, r.stdout);
    assert.equal(fs.existsSync(out), false);
    return r.stderr.trim().split("\n").pop();
  };
  assert.equal(
    no('echo "[libx264 @ 0x55fe4a9aeb80] requested bitrate is too low. estimated minimum is 900 kbps" >&2; echo "Conversion failed!" >&2; exit 187'),
    "reframekit: whole.mp4 does not fit in 0.5 MB: its picture takes 900 kb/s at the least, more than that leaves it over 8.00 s. Give --mb 1.2, or a part of about 3 s, by --from and --to",
  );
  // One that goes past every rate it is asked for.
  assert.match(
    no('last=; for a do shift; case "$last" in -b:v|-maxrate) a=1500k;; -bufsize) a=3000k;; esac; set -- "$@" "$a"; last=$a; done'),
    /^reframekit: whole\.mp4 does not fit in 0\.5 MB: the smallest it came out at is 1\.[4-7] MB\. Give --mb 1\.[5-8], or a part of about 2 s, by --from and --to$/,
  );
  // The picture has some 390 kb/s: x264's least a hair under that is no more than it has.
  assert.match(no('echo "[libx264 @ 0x55fe4a9aeb80] requested bitrate is too low. estimated minimum is 385 kbps" >&2; exit 187'), /: its picture takes 385 kb\/s at the least, about all that leaves it over 8\.00 s\. Give --mb 0\.\d, or a part of about \d s, by --from and --to$/);
});

test("a rate x264 takes for too low is raised to the least it names, and a file still over the size is made up to five times", { skip: process.platform === "win32" }, () => {
  const film = grainy(8);
  const run = (line) => {
    const out = outDir(`whole-${(runs += 1)}`);
    const r = runParams({ video: film, out, mb: 0.5, json: true }, standIn(`second-${runs}`, line));
    assert.equal(r.status, 0, r.stderr);
    assert.ok(fs.statSync(path.join(out, "whole.mp4")).size <= 0.5e6);
    return JSON.parse(r.stdout).files[0].twoPass;
  };
  const raised = run('case "$*" in *"-b:v 315000 "*) ;; *) echo "[libx264 @ 0x55fe4a9aeb80] requested bitrate is too low. estimated minimum is 300 kbps" >&2; exit 187;; esac');
  assert.deepEqual([raised.bitrate, raised.rounds], [315_000, 1]);
  // Four times it comes out at one rate, whatever it was asked for.
  const fifth = run('echo again >> "$0.count"; if [ $(wc -l < "$0.count") -lt 5 ]; then last=; for a do shift; case "$last" in -b:v|-maxrate) a=540k;; -bufsize) a=1080k;; esac; set -- "$@" "$a"; last=$a; done; fi');
  assert.equal(fifth.rounds, 5);
  assert.ok(fifth.bitrate < 250_000, `${fifth.bitrate} b/s`);
});

test("a picture x264 brings under the size in none of its rounds is made smaller before the size is refused", { skip: process.platform === "win32" }, () => {
  // Five times it comes out at one rate, whatever it was asked for.
  const line = 'echo again >> "$0.count"; if [ $(wc -l < "$0.count") -lt 6 ]; then last=; for a do shift; case "$last" in -b:v|-maxrate) a=540k;; -bufsize) a=1080k;; esac; set -- "$@" "$a"; last=$a; done; fi';
  const out = outDir(`whole-${(runs += 1)}`);
  const r = runParams({ video: grainy(8), out, mb: 0.5, json: true }, standIn(`second-${runs}`, line));
  assert.equal(r.status, 0, r.stderr);
  const [{ width, height, twoPass }] = JSON.parse(r.stdout).files;
  assert.equal(twoPass.rounds, 6);
  assert.ok(width < 300 && width > 160 && Math.abs(width / height / (320 / 180) - 1) < 0.02, `${width}x${height} of 320x180`);
  assert.ok(fs.statSync(path.join(out, "whole.mp4")).size <= 0.5e6);
});

test("a picture made smaller as x264 takes its rate for too low stays so, however fine it is then", { skip: process.platform === "win32" }, () => {
  const out = outDir(`whole-${(runs += 1)}`);
  const line = 'echo again >> "$0.count"; if [ $(wc -l < "$0.count") -eq 1 ]; then echo "[libx264 @ 0x55fe4a9aeb80] requested bitrate is too low. estimated minimum is 4000 kbps" >&2; exit 187; fi';
  const r = runParams({ video: starved(), out, mb: 3 }, standIn(`headers-${runs}`, line));
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /too few bits for 640x360, so its picture is made smaller, 4\d\dx2\d\d\n/);
  assert.doesNotMatch(r.stderr, /room for more/);
});

test("an encoder without x264's statistics makes the picture smaller where its files stay over the size", { skip: process.platform === "win32" }, () => {
  // x264 under the name of Cisco's encoder, which goes no coarser than it likes, and so past its rate.
  const env = standIn(`cisco-${(runs += 1)}`, "", `case "$*" in *" -encoders") "$real" "$@" | sed -e '/libx264rgb/d' -e '/h264_videotoolbox/d' -e 's/ libx264 / libopenh264 /'; exit;; esac
skip=; for a do shift; [ -z "$skip" ] || { skip=; continue; }; case "$a" in libopenh264) set -- "$@" libx264 -preset veryfast -qmax 40;; -rc_mode|-qmin|-qmax) skip=1;; *) set -- "$@" "$a";; esac; done`);
  const film = starved();
  const out = outDir(`whole-${(runs += 1)}`);
  const r = runParams({ video: film, out, mb: 0.6, json: true }, env);
  assert.equal(r.status, 0, r.stderr);
  const [file] = JSON.parse(r.stdout).files;
  const { video } = probe(path.join(out, "whole.mp4"));
  assert.ok(fs.statSync(path.join(out, "whole.mp4")).size <= 0.6e6);
  assert.deepEqual([file.twoPass.passes, file.twoPass.ownSize, file.width], [1, { width: 640, height: 360 }, video.width]);
  assert.ok(video.width < 580 && Math.abs(video.width / video.height - 16 / 9) < 0.03, `${video.width}x${video.height}`);
});

test("Cisco's encoder is given its rate mode and the whole range of quantizers for a file made to a size, and nothing of them for another", () => {
  const { videoArgs } = require("../skills/reframekit/scripts/lib/render");
  const args = (more) => videoArgs({ encoder: { name: "libopenh264" }, fps: { num: 30, den: 1 }, maxrate: 12_000_000, width: 1280, height: 720, ...more }).join(" ");
  assert.match(args({ bitrate: 90_000, whole: true }), /^-c:v libopenh264 -b:v 90000 -maxrate 90000 -bf 0 -g 300 -rc_mode bitrate -qmin 12 -qmax 51$/);
  for (const other of [args({}), args({ bitrate: 90_000, floor: true }), args({ bitrate: 90_000, encoder: { name: "h264_mf" } })]) assert.doesNotMatch(other, /rc_mode|-qm/);
});

test("a place whose picture so few megabytes would leave next to nothing is refused with a size that shows something", () => {
  // 30 kb/s over 45 s, which a still picture of any size can do with, and nothing else of 1920x1080.
  const { tooSmall } = require("../skills/reframekit/scripts/lib/render");
  const at = (pixels, more = {}) => Number(/ Give --mb (\d+(?:\.\d)?), /.exec(tooSmall("tiktok.mp4", 0.5, 45.84, { heard: 68_000, pixels, ...more }))[1]);
  assert.deepEqual([at(0), at(1080 * 1920), at(540 * 960), at(180 * 320)], [0.6, 1.7, 1.1, 0.7]);
  // Cisco's encoder keeps to so few bits only at two and a half times as many.
  assert.equal(at(0, { loose: true }), 0.9);
  // By what x264 says, or by what came out, where that is more.
  assert.deepEqual([at(1080 * 1920, { picture: 60_000 }), at(1080 * 1920, { picture: 400_000, left: 20_000 }), at(1080 * 1920, { smallest: 0.6e6 }), at(1080 * 1920, { smallest: 2.5e6 }), at(1080 * 1920, { smallest: 2.5e6, loose: true })], [1.7, 3.1, 1.7, 2.6, 2.7]);
  assert.match(tooSmall("tiktok.mp4", 0.5, 45.84, { heard: 68_000, pixels: 1080 * 1920 }), /, or a part of about 14 s, by --from and --to$/);
});

test("the video itself is made with x264's own order of frames and a wide search for what moved, a place's file with the two B-frames places ask for and that search where it is made to a size", () => {
  const { videoArgs, outputRate } = require("../skills/reframekit/scripts/lib/render");
  const args = (more) => videoArgs({ encoder: { name: "libx264" }, fps: outputRate({ fps: 30 }), maxrate: 12e6, width: 1920, height: 1080, ...more }).join(" ");
  assert.match(args({ whole: true }), /-preset medium -profile:v high -me_method umh -subq 8 -me_range 64 -g 300 .* -crf 20 /);
  assert.match(args({ whole: true, bitrate: 1e6 }), /-preset medium -profile:v high -me_method umh -subq 8 -me_range 64 -g 300 .* -b:v 1000000 /);
  assert.match(args({ bitrate: 1e6 }), /-preset medium -profile:v high -bf 2 -me_method umh -subq 8 -me_range 64 -g 60 .* -b:v 1000000 /);
  // One made in quality, and one padded to a least size, are made as they were.
  assert.match(args({}), /-preset medium -profile:v high -bf 2 -g 60 .* -crf 20 /);
  assert.match(args({ bitrate: 1e6, floor: true }), /-preset medium -profile:v high -bf 2 -g 60 .* -minrate 1000000 /);
});

test("a size is spent where the picture needs it, and the video itself has its key frames up to ten seconds apart", () => {
  // Twenty seconds that stand still but for one and a half of grain, which nearly all of the size can go to.
  const film = fixture("one-loud-moment", { name: "whole", make: (file) => ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=0.04,loop=-1:1,trim=duration=20,setpts=N/30/TB,noise=all_seed=7:alls=60:allf=t+u:enable='between(t,8,9.5)'", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "8", "-r", "30", "-pix_fmt", "yuv420p", file]) });
  const { file, files } = made(film, { mb: 0.5 });
  assert.ok(files[0].twoPass, JSON.stringify(files[0]));
  const { size } = fs.statSync(file);
  assert.ok(size <= 0.5e6 && size > 0.4e6, `${size} bytes`);
  const keys = (video) => spawnSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "packet=pts_time,flags", "-of", "csv=p=0", video], { encoding: "utf8" }).stdout.split("\n").filter((line) => /,K/.test(line)).map((line) => Number(line.split(",")[0]));
  const apart = (list) => Math.max(...list.slice(1).map((at, i) => at - list[i]));
  const own = keys(file);
  assert.ok(own.length < 6 && apart(own) > 7 && apart(own) < 10.1, own.join(" "));
  const place = made(film, { for: "320x180", mode: "fit" });
  assert.ok(apart(keys(path.join(place.out, "320x180.mp4"))) < 2.1);
});

// Ten seconds of grain, which half a megabyte leaves in blocks and eight megabytes do not.
const starved = () => fixture("starved", { name: "whole", make: (file) => ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=640x360:r=30:d=10,noise=all_seed=7:alls=60:allf=t+u,format=yuv420p,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "24", "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709", file]) });

test("a place's file whose size leaves its picture too few bits says so, with the megabytes that do, also once it is kept or checked", () => {
  const film = starved();
  const { files, notes, report, out } = made(film, { for: "960x540", mb: 0.5 });
  const { would } = files[0].twoPass;
  const mb = Math.ceil(would / 1e5) / 10;
  assert.ok(mb > 0.6 && mb < 2, `${would} bytes`);
  assert.match(notes, new RegExp(`So few bits show a picture of 960x540 in blocks, or hardly at all: look at its cover\\. About ${mb} MB would do, or a shorter part\\.`));
  const row = (checks) => checks.find((c) => c.name === "bits for the picture");
  assert.deepEqual([row(files[0].checks).status, row(files[0].checks).expected, files[0].pass], ["warn", `about ${mb} MB, or a shorter part`, true]);
  assert.match(row(files[0].checks).found, /^\d+ kb\/s for 960x540, too few for it$/);
  assert.match(report, /^\| 960x540\.mp4 \| .* \| pass, with warnings \|$/m);
  // The place takes one size, whatever its bits.
  const { video } = probe(path.join(out, "960x540.mp4"));
  assert.deepEqual([video.width, video.height, files[0].twoPass.ownSize], [960, 540, undefined]);
  // The size it names is enough.
  const fed = made(film, { for: "960x540", mb });
  assert.deepEqual([fed.files[0].twoPass?.would, row(fed.files[0].checks)], [undefined, undefined]);
  const next = runParams({ video: film, out, for: "180x320", mode: "center", json: true });
  assert.equal(next.status, 0, next.stderr);
  assert.deepEqual(row(JSON.parse(next.stdout).files.find((f) => f.earlier).checks), row(files[0].checks));
  const checked = runParams({ command: "check", target: out, for: "960x540", json: true });
  assert.equal(checked.status, 0, checked.stderr);
  assert.deepEqual(row(JSON.parse(checked.stdout).results[0].checks), row(files[0].checks));
});

test("a picture whose size leaves it too few bits is made of fewer pixels, in its shape, and one that has enough keeps its own", () => {
  const film = starved();
  const { file, files, notes, out } = made(film, { mb: 0.5 });
  const { video } = probe(file);
  assert.ok(video.width <= 580 && video.height >= 144 && video.width % 2 === 0 && video.height % 2 === 0, `${video.width}x${video.height}`);
  assert.ok(Math.abs(video.width / video.height - 16 / 9) < 0.02, `${video.width}x${video.height}`);
  assert.deepEqual([files[0].width, files[0].height, files[0].twoPass.ownSize], [video.width, video.height, { width: 640, height: 360 }]);
  assert.ok(fs.statSync(file).size <= 0.5e6 && files[0].pass, String(fs.statSync(file).size));
  assert.match(notes, new RegExp(`Its picture was made smaller for that, ${video.width}x${video.height} in place of 640x360, as so few bits show one of its own size in blocks\\.$`, "m"));
  assert.match(fs.readFileSync(path.join(out, "FORMATS.md"), "utf8"), /in place of 640x360/);
  const enough = made(film, { mb: 8 });
  assert.ok(enough.files[0].twoPass && !enough.files[0].twoPass.ownSize, JSON.stringify(enough.files[0].twoPass));
  assert.deepEqual([probe(enough.file).video.width, probe(enough.file).video.height], [640, 360]);
});

test("the whole video runs at its own rate, each of its frames once", () => {
  const counted = (rate, n) => paintedVideo(path.join(dir, `whole-${rate}.mp4`), { rate: String(rate), n, paint: numbered });
  const slow = made(counted(20, 60), { for: "whole" });
  assert.equal(probe(slow.file).video.fps, 20);
  assert.deepEqual(numbersOf(slow.file), Array.from({ length: 60 }, (_, i) => i));
  assert.equal(slow.formats.fps, "20");
  const fast = made(counted(120, 240), { for: "whole" });
  assert.deepEqual(numbersOf(fast.file), Array.from({ length: 120 }, (_, i) => 2 * i));
  assert.match(fast.notes, /^The video runs at 120 fps, and whole\.mp4 at 60, as many players show no more than 60\.$/m);
  // One slower than a file here gets keeps its frames too, each of them as often as that takes.
  const slower = made(counted(8, 24), { for: "whole" });
  assert.equal(probe(slower.file).video.fps, 16);
  assert.deepEqual(numbersOf(slower.file), Array.from({ length: 48 }, (_, i) => Math.floor(i / 2)));
  assert.match(slower.notes, /^The video runs at 8 fps, and whole\.mp4 at 16, with each of its frames twice, as 10 is the least a file here has\.$/m);
  const slowest = made(counted(1, 6), { for: "whole" });
  assert.deepEqual(numbersOf(slowest.file), Array.from({ length: 60 }, (_, i) => Math.floor(i / 10)));
  assert.match(slowest.notes, /^The video runs at 1 fps, and whole\.mp4 at 10, with each of its frames 10 times, /m);
  assert.equal(probe(made(counted(20, 60), { for: "whole", fps: 30 }).file).video.fps, 30);
});

test("the whole video keeps its black bars, and of an odd side the last row and column alone go", () => {
  const barred = path.join(dir, "whole-bars.mp4");
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=320x120:r=30:d=2", "-vf", "pad=320:180:0:30:black", "-c:v", "libx264", "-qp", "4", "-pix_fmt", "yuv420p", barred]);
  const { file, notes, formats } = made(barred, { for: "whole" });
  const { video } = probe(file);
  assert.deepEqual([video.width, video.height], [320, 180]);
  assert.deepEqual(formats.source.picture, [0, 0, 320, 180]);
  assert.doesNotMatch(notes, /Black bars/);
  const frame = frameAt(file, 1);
  assert.ok(frame.at(160, 10).every((c) => c < 12) && frame.at(160, 90).some((c) => c > 40));
  // The same video for a place of the same shape loses them.
  const cropped = runParams({ video: barred, out: outDir("whole-cropped"), for: "320x120", json: true });
  assert.match(JSON.parse(cropped.stdout).notes.join("\n"), /Black bars were found/);

  const odd = path.join(dir, "whole-odd.mkv");
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=322x182:r=30:d=1,format=gbrp,crop=321:181:0:0:exact=1", "-c:v", "ffv1", odd]);
  assert.deepEqual([probe(odd).video.width, probe(odd).video.height], [321, 181]);
  const even = made(odd, { for: "whole" });
  const small = probe(even.file).video;
  assert.deepEqual([small.width, small.height], [320, 180]);
  // Its pixels stand where they stood: a picture squeezed by one would be softer.
  const r = spawnSync("ffmpeg", ["-hide_banner", "-nostats", "-i", odd, "-i", even.file, "-lavfi", "[0:v]crop=320:180:0:0,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,settb=1/30,setpts=N[a];[1:v]settb=1/30,setpts=N[b];[a][b]psnr", "-f", "null", "-"], { encoding: "utf8" });
  const psnr = Number(/PSNR .*\baverage:(\d+(?:\.\d+)?|inf)/.exec(r.stderr)[1]);
  // 43 dB on ffmpeg 8.0 and 37 on 9.1; one squeezed by a pixel has 28.
  assert.ok(psnr > 34, `${psnr} dB`);
});

test("a size asked for holds each place's file, where its place takes no less", () => {
  const { files, notes } = made(grainy(8, { size: "320x320" }), { for: ["180x320", "320x320"], mb: 0.8, mode: "center" });
  assert.deepEqual(files.map((f) => [f.file, f.mb]), [["180x320.mp4", 0.8], ["320x320.mp4", 0.8]]);
  for (const f of files) assert.ok(f.bytes <= 0.8e6 && f.pass, `${f.file}: ${f.bytes} bytes`);
  assert.match(notes, /over the 0\.8 MB asked for/);
  // TikTok Shop takes 5 MB, and stays with them; LinkedIn's least size stays too.
  assert.equal(heldTo(placeFor("tiktok-shop"), 50).limits.bytes.max, 5e6);
  assert.equal(heldTo(placeFor("tiktok-shop"), 50).limits.bytes.source, "tiktokShop");
  const { max, source } = placeFor("linkedin").limits.bytes;
  assert.deepEqual(heldTo(placeFor("linkedin"), 50).limits.bytes, { min: 75_000, max: 50e6, hard: true, source: null, asked: 50, own: { max, source } });
});

test("the report of a run under a size gives each place's own limit with its page, and the size asked for beside it", () => {
  const film = grainy(8);
  const { out, report } = made(film, { for: ["linkedin", "320x180"], mb: 1 });
  const row = (text, label) => text.split("\n").filter((line) => line.startsWith(`| ${label} |`) && line.split("|").length > 6).pop().split("|").map((cell) => cell.trim());
  assert.equal(row(report, "LinkedIn")[3], "75 KB to 5 GB; 1 MB asked for");
  assert.match(row(report, "LinkedIn")[6], /\]\(https:\/\/www\.linkedin\.com\//);
  assert.equal(row(report, "320x180")[3], "none given; 1 MB asked for");
  // One kept for a run that asks for no size has its own beside the place's too.
  const next = runParams({ video: film, out, for: "square", mode: "center" });
  assert.equal(next.status, 0, next.stderr);
  const later = fs.readFileSync(path.join(out, "FORMATS.md"), "utf8");
  assert.equal(row(later, "LinkedIn")[3], "75 KB to 5 GB; 1 MB asked for");
  assert.doesNotMatch(row(later, "Square")[3], /asked for/);
});

test("what is said of the video itself is said of one file, of its part where it is one, and of no place", () => {
  // Pixels wider than high, and two sound tracks a player plays together.
  const film = fixture("two-tracks-wide-pixels", { name: "whole", make: (file) => ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=160x120:r=60:d=4,setsar=4/3", "-f", "lavfi", "-i", "sine=f=440:r=48000:d=4", "-f", "lavfi", "-i", "sine=f=660:r=48000:d=4", "-map", "0:v", "-map", "1:a", "-map", "2:a", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-disposition:a", "default", file]) });
  const { out, notes, report } = made(film, { for: "whole", from: 1, to: 3, cover: 2 });
  assert.match(notes, /whole\.mp4 has square ones\./);
  assert.match(notes, /whole\.mp4 has them as one\./);
  assert.doesNotMatch(notes, /\bfiles\b/i);
  assert.match(report, /^# A part of two-tracks-wide-pixels/);
  assert.match(report, /^\| whole\.mp4 \| A part of the video \| /m);
  // Its cover's moment is in no crop.json, so the parameters to render it again have it.
  assert.match(report, /^\{"video": .*"for": "whole", .*"from": 1, "to": 3, "cover": 2\}$/m);
  // Fewer frames a second would help this one of 60, and not one of 30.
  assert.match(report, /, and so do fewer frames a second, by fps\./);
  assert.doesNotMatch(made(grainy(8), { mb: 1 }).report, /fewer frames/);
  const checked = runParams({ command: "check", target: out });
  assert.equal(checked.status, 0, checked.stderr);
  assert.match(checked.stdout, /^PASS: 1 file$/m);
  const page = fs.readFileSync(path.join(out, "CHECK.md"), "utf8");
  assert.match(page, /^## whole\.mp4: pass$/m);
  assert.doesNotMatch(page, /\bplaces?\b|\bpages?\b/);
});

test("a picture made smaller for its size takes no more bits for a moment than one of its size does, so an older player plays it", () => {
  const film = fixture("over-1080-lines", { name: "whole", make: (file) => ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=2400x1350:r=30:d=5,noise=all_seed=7:alls=50:allf=t+u", "-c:v", "libx264", "-preset", "ultrafast", "-qp", "24", "-pix_fmt", "yuv420p", file]) });
  const { file, files } = made(film, { mb: 0.5 });
  assert.ok(files[0].twoPass.ownSize && files[0].width * files[0].height < 2_000_000, `${files[0].width}x${files[0].height}`);
  const level = Number(spawnSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=level", "-of", "csv=p=0", file], { encoding: "utf8" }).stdout.trim().split(",")[0]);
  assert.ok(level <= 42, `level ${level}`);
});

test("the parameters a report gives to make the video itself again make it so again", () => {
  const film = grainy(8);
  const first = made(film, { mb: 1, cover: 3.5, fps: 24, lufs: -20, seconds: 6 });
  const block = /```json\n(\{"video": .*\})\n```/.exec(first.report);
  assert.ok(block, first.report);
  const { video: _video, out: _out, ...next } = JSON.parse(block[1]);
  const again = made(film, next);
  const of = ({ formats, files }) => [formats.cover, files[0].coverAt, files[0].mb, files[0].fps, files[0].seconds, files[0].twoPass.asked, formats.lufs];
  assert.deepEqual(of(again), of(first));
  assert.deepEqual([first.files[0].coverAt, first.files[0].mb], [3.5, 1]);
});

test("a file that goes over its size at its very end is said to have come out over it, with no second of it", () => {
  const film = grainy(6);
  const { size } = fs.statSync(made(film, { for: "whole" }).file);
  assert.ok(size > 0.6e6, `${size} bytes`);
  const { notes, files } = made(film, { mb: Math.floor((size / 1e6) * 0.998 * 1e4) / 1e4 });
  assert.match(notes, /^whole\.mp4 came out at \d/m);
  assert.deepEqual([files[0].twoPass.firstBytes > 0, files[0].twoPass.overAt], [true, undefined]);
});

test("the video itself has no windows and no shots, so the files that plan those are not read for it, and its length is told once", () => {
  const folder = outDir("beside");
  fs.mkdirSync(folder, { recursive: true });
  const film = path.join(folder, "demo.mp4");
  fs.copyFileSync(grainy(6), film);
  fs.writeFileSync(path.join(folder, "steps.json"), JSON.stringify({ kind: "demo", video: { file: "demo.mp4", width: 320, height: 180, duration: 6 }, pages: [{ start: 0 }, { start: 3 }], steps: [{ action: "click", label: "Send", at: [50, 60], pressedAt: 4 }] }));
  fs.writeFileSync(path.join(folder, "demo.timeline.json"), JSON.stringify({ seconds: 6, clips: [{ start: 0 }, { start: 3 }] }));
  const { notes, report } = made(film, { for: "whole" });
  assert.doesNotMatch(`${notes}\n${report}`, /steps\.json|timeline\.json|windows?\b|\bshots?\b|\bpress/);
  assert.match(report, /^- The file is as long as the video\.$/m);
  // A recording cut short in its copying: 6 s by its index, some 3 of them there.
  const mkv = path.join(folder, "short.mkv");
  ffmpeg(["-i", film, "-c", "copy", mkv]);
  fs.truncateSync(mkv, Math.round(fs.statSync(mkv).size * 0.55));
  const short = made(mkv, { for: "whole" });
  assert.match(short.report, /^- The picture of whole\.mp4 ends at [23]\.\d\d s, before the 6\.\d\d s planned: the video's ends before its stated length\.$/m);
  assert.match(short.notes, /^The picture of whole\.mp4 ends at [23]\.\d\d s, before the 6\.\d\d s planned: /m);
  assert.doesNotMatch(short.report, /as long as the video/);
});

test("a file that `seconds` ends early is a part of the video in its report", () => {
  const { report, files } = made(grainy(8), { for: "whole", seconds: 3 });
  assert.ok(files[0].seconds < 3.1, `${files[0].seconds} s`);
  assert.match(report, /^# A part of grain/);
  assert.match(report, /^\| whole\.mp4 \| A part of the video \|/m);
  const all = made(grainy(8), { for: "whole", seconds: 30 }).report;
  assert.match(all, /^# The whole of grain/);
  assert.match(all, /^\| whole\.mp4 \| The whole video \|/m);
});

test("a file a hair over the size asked for is not said to weigh that size", () => {
  const { resizedText } = require("../skills/reframekit/scripts/lib/report");
  const text = (firstBytes) => resizedText({ file: "whole.mp4", bytes: 1.4e6, twoPass: { bitrate: 1e6, rounds: 1, passes: 2, firstBytes, limit: 1.5e6, asked: 1.5, place: "The whole video", by: "The whole video" } });
  assert.match(text(1_520_000), /^whole\.mp4 came out at 1\.520 MB, over the 1\.5 MB asked for/);
  assert.match(text(1_620_000), /^whole\.mp4 came out at 1\.6 MB, over the 1\.5 MB asked for/);
});

test("a run for another place keeps a file made under a size, and holds it to that", () => {
  const film = grainy(8, { size: "320x320" });
  const { out } = made(film, { for: "320x320", mb: 1 });
  const r = runParams({ video: film, out, for: "180x320", mode: "center", json: true });
  assert.equal(r.status, 0, r.stderr);
  const kept = JSON.parse(r.stdout).files.find((f) => f.file === "320x320.mp4");
  assert.deepEqual([kept.earlier, kept.mb, kept.pass], [true, 1, true]);
  assert.equal(kept.checks.find((c) => c.name === "file size").expected, "1 MB at most");
  assert.equal(JSON.parse(r.stdout).files.find((f) => f.file === "180x320.mp4").mb, undefined);
});

test("the video itself, a GIF and the files for places have a folder each", () => {
  const film = fixture("twoShots");
  const cwd = outDir("whole-folders");
  fs.mkdirSync(cwd);
  const go = (more) => runParams({ video: film, json: true, ...more }, { cwd });
  const said = (more) => JSON.parse(go(more).stdout).error;
  for (const more of [{ mb: 10 }, { for: "whole", from: 1, to: 2 }, { for: "320x180" }, { for: "readme" }]) assert.equal(go(more).status, 0, JSON.stringify(more));
  assert.deepEqual(fs.readdirSync(cwd).sort(), ["reframekit-gif-twoshots", "reframekit-twoshots", "reframekit-whole-twoshots", "reframekit-whole-twoshots-1s-2s"]);
  assert.equal(said({ mb: 10, out: "reframekit-twoshots" }), "reframekit-twoshots holds the video files of an earlier run, and the whole video has a folder of its own. Pick another folder with --out, or leave it out for one named so.");
  assert.equal(said({ for: "320x180", out: "reframekit-whole-twoshots" }), "reframekit-whole-twoshots holds the whole video of an earlier run, and the files for places have a folder of their own. Pick another folder with --out, or leave it out for one named so.");
  assert.match(said({ for: "readme", out: "reframekit-whole-twoshots" }), /^reframekit-whole-twoshots holds the whole video of an earlier run, and a GIF for a README has a folder of its own\. /);
  assert.match(said({ for: "whole", out: "reframekit-gif-twoshots" }), /^reframekit-gif-twoshots holds the GIF for a README of an earlier run, and the whole video has a folder of its own\. /);
  assert.match(said({ for: "whole", from: 0, to: 2, out: "reframekit-whole-twoshots-1s-2s" }), /holds a run for the part from 1\.00 s to 2\.00 s, not for the part from 0\.00 s to 2\.00 s\. Pick another folder with --out/);
  // The same call again replaces its own, and a file of someone's under one of its names stops it.
  const again = go({ mb: 5 });
  assert.equal(again.status, 0, again.stderr);
  assert.equal(JSON.parse(again.stdout).files[0].mb, 5);
  fs.appendFileSync(path.join(cwd, "reframekit-whole-twoshots", "whole.mp4"), "x");
  assert.match(said({ mb: 10 }), /^whole\.mp4 in reframekit-whole-twoshots is not a file reframekit wrote, and a run there would replace it\./);
});

test("no side of the whole video is over 4096 px, and its shape stays", () => {
  const [whole] = parsePlaces("whole");
  const size = (width, height) => {
    const { width: w, height: h } = sized(whole, { width, height });
    return [w, h];
  };
  assert.deepEqual(size(3840, 2160), [3840, 2160]);
  assert.deepEqual(size(7680, 4320), [4096, 2304]);
  assert.deepEqual(size(4320, 7680), [2304, 4096]);
  assert.deepEqual(size(1171, 2533), [1170, 2532]);
  // The most lines asked for are counted on the shorter side, and a smaller picture stays.
  const lines = (n, width, height) => {
    const { width: w, height: h } = sized({ ...whole, lines: n }, { width, height });
    return [w, h];
  };
  assert.deepEqual(lines(1080, 3840, 2160), [1920, 1080]);
  assert.deepEqual(lines(1080, 2160, 3840), [1080, 1920]);
  assert.deepEqual(lines(720, 2876, 1750), [1184, 720]);
  assert.deepEqual(lines(721, 2160, 2160), [720, 720]);
  assert.deepEqual(lines(1080, 1920, 1080), [1920, 1080]);
  assert.deepEqual(lines(1080, 641, 361), [640, 360]);
  assert.deepEqual(lines(2160, 7680, 1080), [4096, 576]);
  const wide = fixture("too-wide", { name: "whole", make: (file) => ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=5120x200:r=10:d=1", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", file]) });
  const { files, notes } = made(wide, { for: "whole" });
  assert.deepEqual([files[0].width, files[0].height], [4096, 160]);
  assert.match(notes, /^The video's picture is 5120x200, and whole\.mp4 has it at 4096x160, as most phones and computers play no H\.264 over 4096 pixels a side\.$/m);
  assert.doesNotMatch(made(wide, { resolution: "144p" }).notes, /4096/);
});

test("the most lines asked for make the picture of the whole video smaller, with a size in MB or alone, and never larger", () => {
  const film = fixture("twoShots");
  const small = made(film, { resolution: "180p" });
  const own = probe(film).video;
  const shape = own.width / own.height;
  const at = probe(small.file).video;
  assert.deepEqual([small.files[0].width, small.files[0].height, at.height], [at.width, at.height, 180]);
  assert.ok(own.height > 180 && Math.abs(at.width / 180 - shape) < 0.012, `${own.width}x${own.height} to ${at.width}x${at.height}`);
  assert.doesNotMatch(small.notes, /asked for/);
  // What the run says of a next one has it, and so the same call makes the same file.
  assert.match(small.report, /\n\{.*"for": "whole", .*"resolution": "180p".*\}\n/);
  assert.match(small.report, /- Its picture: `"resolution": "720p"` gives it 720 lines at most, counted on its shorter side\.\n/);
  // Under a size, and as a number.
  const both = made(grainy(8), { mb: 0.5, resolution: 144 });
  assert.deepEqual([both.files[0].width, both.files[0].height, both.files[0].bytes <= 5e5], [256, 144, true]);
  // One of fewer lines keeps its own, and the run says so.
  const larger = made(film, { resolution: "1080p" });
  assert.deepEqual([larger.files[0].width, larger.files[0].height], [own.width, own.height]);
  assert.ok(larger.formats.notes.includes(`The video's picture is ${own.width}x${own.height}, smaller than the 1080p asked for: whole.mp4 has it in its own size, as a larger one would show no more.`), larger.notes);
});

test("what the whole video has no use for is refused in words, before the video is read", () => {
  const film = fixture("twoShots");
  const says = (params) => refused(film, params).says;
  assert.match(says({ for: "whole,tiktok" }), /--for whole makes the video itself in a run of its own: give the other places a run of theirs/);
  assert.match(says({ for: "whole", plan: true }), /--plan is not for the video itself, which --for whole makes: it has no windows to plan/);
  for (const [name, value] of Object.entries({ mode: "pad", pad: "black", brand: "x", crop: "crop.json", cuts: "1", steps: "steps.json", focus: "0 10,10", close: "near", steady: 1, look: 1 })) {
    assert.match(says({ for: "whole", [name]: value }), new RegExp(`^reframekit: ${name === "focus" ? "focus" : `--${name}`} is not for the video itself, which --for whole makes: `, "m"), name);
  }
  assert.match(says({ mb: 10, mode: "pad" }), /--mode is not for the video itself, which --mb without --for asks for: it has all of the picture/);
  assert.match(says({ resolution: "720p", mode: "pad" }), /--mode is not for the video itself, which --resolution without --for asks for: it has all of the picture/);
  for (const resolution of [143, 4097, "1920x1080", "4k", "p", 720.5]) assert.match(says({ resolution }), /--resolution takes the most lines of the picture, counted on its shorter side, such as 1080p or 720p, 144 to 4096, not /, String(resolution));
  assert.match(says({ for: "tiktok", resolution: "720p" }), /--resolution is for the video itself, which --for whole makes: a place's file has the size the place takes, and one of another size is a place of its own, such as --for 720x1280/);
  assert.match(says({ for: "readme", resolution: "720p" }), /--resolution is not for the GIF --for readme makes: it is as wide as its megabytes allow/);
  for (const mb of [0, 0.4, 10_001, "ten", "-3"]) assert.match(says({ mb }), /--mb takes the most megabytes a file may weigh, 0\.5 to 10000, not /, String(mb));
  // A GIF's bounds stay its own.
  assert.match(says({ for: "readme", mb: 11 }), /--mb takes the most megabytes the GIF may weigh, 0\.5 to 10, not 11/);
  assert.match(says({ mb: 10, area: "0,0 100x100" }), /--area is for a GIF, which --for readme makes/);
});

test("the dry run says what would be made, on a command line too", () => {
  const film = fixture("twoShots");
  const from = { cwd: fs.mkdtempSync(path.join(dir, "whole-dry-")) };
  const dry = JSON.parse(cli([film, "--mb", "10", "--dry-run", "--json"], from).stdout);
  assert.deepEqual([dry.ok, dry.mb, dry.lufs, dry.mode], [true, 10, null, "fit"]);
  assert.deepEqual(dry.places.map((p) => [p.name, p.shape, p.bytes]), [["whole", "the video's own size", 10e6]]);
  assert.match(cli([film, "--mb=10", "--dry-run"], from).stdout, /whole {6}the video's own size, at most 10 MB\n {2}all of the picture, the sound as loud as it is\n/);
  // MB may stand behind the number, as with a GIF's.
  assert.equal(JSON.parse(cli([film, "--mb", "2.5 MB", "--dry-run", "--json"], from).stdout).mb, 2.5);
  assert.match(cli([film, "--for", "tiktok", "--mb", "20", "--dry-run"], from).stdout, /tiktok {5}1080x1920, at most 180 s and 20 MB\n/);
  assert.match(cli([film, "--resolution", "720p", "--dry-run"], from).stdout, /whole {6}the video's own size, 720p at most\n/);
  assert.equal(JSON.parse(cli([film, "--resolution=720", "--mb", "10", "--dry-run", "--json"], from).stdout).resolution, 720);
});

test("which size a picture gets goes by its last pass and how much of it moves, and by its first pass only where that is far over", () => {
  const { smallerSize, passStatistics } = require("../skills/reframekit/scripts/lib/render");
  const own = { width: 1920, height: 1080 };
  // Of a phone's film from the hand at 0.74 Mb/s 1382x778 held 1.7 dB more than its own size, and of the same film at 1.3 Mb/s 0.8.
  for (const [quantizer, moves] of [[44.2, 0.283], [40.9, 0.33]]) {
    const camera = smallerSize(own, quantizer, moves);
    assert.ok(camera.width > 1300 && camera.width <= 1728 && Math.abs(camera.width / camera.height - 16 / 9) < 0.02, JSON.stringify(camera));
  }
  // Of recordings of screens at the same quantizers, or coarser ones, their own size held 0.3 to 2.1 dB more than the next smaller.
  for (const [quantizer, moves] of [[45.6, 0.016], [47.6, 0.015], [47.9, 0.023], [41.6, 0.011]]) assert.equal(smallerSize(own, quantizer, moves), null);
  // One made smaller already gets another last pass only for more than a little.
  assert.deepEqual([smallerSize({ width: 1350, height: 760 }, 40.6, 0.34, 6), smallerSize({ width: 1350, height: 760 }, 40.6, 0.34).width < 1200], [null, true]);
  // And of one whose letters are mud, a smaller one.
  const mud = smallerSize(own, 56, 0.015);
  assert.ok(mud.width > 1150 && mud.width < 1400, JSON.stringify(mud));
  // A first pass sees less of what moved: 52.6 there was 36.4 in the last one, and the page's own size held four dB more.
  assert.deepEqual([smallerSize(own, 52.6), smallerSize(own, 36.4, 0.03)], [null, null]);
  // One that is much too large is not given a last pass first.
  assert.ok(smallerSize({ width: 2876, height: 1750 }, 67).width < 2000);
  // None is made smaller than 144 lines.
  assert.deepEqual([smallerSize({ width: 256, height: 144 }, 69, 0.02), smallerSize({ width: 320, height: 180 }, 69, 0.02)], [null, { width: 256, height: 144 }]);
  // What x264 notes of a frame: its quantizer, its bits, and its blocks that were coded whole, by what moved, or not at all.
  const notes = path.join(dir, "notes.log");
  const frame = (q, took, blocks) => `in:0 out:0 type:P dur:2 cpbdur:2 q:${q} aq:${q} tex:${took[0]} mv:${took[1]} misc:${took[2]} imb:${blocks[0]} pmb:${blocks[1]} smb:${blocks[2]} d:- ref:1 ;\n`;
  fs.writeFileSync(notes, `#options: 640x360 fps=30/1\n${frame("20.00", [900, 60, 40], [920, 0, 0])}${frame("40.00", [100, 60, 40], [20, 72, 828])}`);
  assert.deepEqual(passStatistics(notes), { quantizer: 30, bits: 1200, peaks: 1000 / 1200, moves: 1012 / 1840 });
});

test("a picture made smaller than its bits need it to be is made larger again, by what its next first pass foretells", { skip: process.platform === "win32" }, () => {
  const { largerSize } = require("../skills/reframekit/scripts/lib/render");
  const own = { width: 1920, height: 1080 };
  // A recording of pages of text went from its own size to 630x354 by a last pass at 67, and held 2.4 dB more in 810x456.
  const page = largerSize({ width: 630, height: 354 }, 37.1, own, 0.05);
  assert.ok(page.width > 780 && page.width < 940 && Math.abs(page.width / page.height - 16 / 9) < 0.02, JSON.stringify(page));
  // Not by a little, and never back to what had too few bits.
  assert.deepEqual([largerSize({ width: 630, height: 354 }, 43.5, own, 0.05), largerSize({ width: 630, height: 354 }, 37.1, own, 0.3), largerSize({ width: 1700, height: 956 }, 30, own, 0.05)], [null, null, null]);
  assert.equal(largerSize({ width: 1000, height: 562 }, 10, own, 0.05).width, 1728);
  // The run does it: a stand-in writes 67 for every frame of the first last pass.
  const told = (quantizer, mb) => {
    const out = outDir(`whole-${(runs += 1)}`);
    const env = standIn(`larger-${runs}`, `echo again >> "$0.count"; if [ $(wc -l < "$0.count") -eq 1 ]; then log=; last=; for a do [ "$last" = -passlogfile ] && log=$a; last=$a; done; "$real" "$@" || exit; sed 's/ q:[0-9.]* / q:${quantizer}.00 /' "$log-0.log" > "$log-0.new" && mv "$log-0.new" "$log-0.log"; exit; fi`);
    const r = runParams({ video: starved(), out, mb }, env);
    assert.equal(r.status, 0, r.stderr);
    return { out, r };
  };
  const { out, r } = told(67, 0.5);
  const [, tooSmall, larger] = /its picture is made smaller, (\d+)x\d+\n[^]*?: room for more than \1x\d+, so its picture is made (\d+)x\d+\n/.exec(r.stderr) || [];
  const { video } = probe(path.join(out, "whole.mp4"));
  assert.ok(larger > tooSmall * 1.1 && video.width === Number(larger) && video.width < 576, r.stderr);
  // From one that is still on x264's scale the step is right the first time: slides under a voice
  // went from size to size four times, each with a last pass of its own.
  const once = told(48, 3).r.stderr;
  assert.match(once, /its picture is made smaller, [34]\d\dx\d+\n/);
  assert.doesNotMatch(once, /room for more/);
});

test("a page that scrolls by more than a first pass sees keeps its own size", () => {
  const film = fixture("scrolls", { name: "whole", make: (file) => ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=640x3200:r=30:d=10,select='eq(n,0)',noise=all_seed=7:alls=60:allf=u,loop=loop=-1:size=1:start=0,setpts=N/30/TB,crop=640:360:0:'abs(mod(n*28\\,5600)-2800)'", "-t", "10", "-c:v", "libx264", "-preset", "ultrafast", "-qp", "20", "-pix_fmt", "yuv420p", file]) });
  const { files } = made(film, { mb: 0.5 });
  assert.deepEqual([files[0].width, files[0].height, files[0].twoPass.ownSize], [640, 360, undefined]);
});

test("a page that stands still most of the time keeps its own size where it is a little over its megabytes", () => {
  const { videoArgs } = require("../skills/reframekit/scripts/lib/render");
  const args = (more) => videoArgs({ encoder: { name: "libx264" }, fps: { num: 30, den: 1 }, maxrate: 12_000_000, bitrate: 59_000, whole: true, passlog: "p", width: 1280, height: 720, ...more }).join(" ");
  // The first pass goes by quality, the last one by the rate, and both under the same most of a moment.
  assert.match(args({ pass: 1, crf: 21.44 }), / -crf 21\.4 -maxrate 12000000 -bufsize 24000000 -pass 1 /);
  assert.match(args({ pass: 3 }), / -b:v 59000 -maxrate 12000000 -bufsize 24000000 -pass 3 /);
  // Forty slides, which a first pass at their rate took for far more than it holds: they came out at 354x200.
  const film = fixture("slides", { name: "whole", make: (file) => ffmpeg(["-f", "lavfi", "-i", "cellauto=s=320x180:seed=7:r=36,trim=end_frame=3600,select='not(mod(n,90))',setpts=N*2.5/TB,format=rgb24,scale=1280:720:flags=neighbor,fps=30", "-t", "100", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "12", "-pix_fmt", "yuv420p", file]) });
  const { file, files } = made(film, { mb: 0.5 });
  const { ownSize, rounds, firstBytes, overAt } = files[0].twoPass;
  // Over it at its end alone, or ended there.
  assert.ok(firstBytes === undefined ? overAt > 80 : firstBytes > 0.5e6 && firstBytes < 0.6e6, `${firstBytes} bytes, ${overAt} s`);
  assert.deepEqual([files[0].width, files[0].height, ownSize], [1280, 720, undefined]);
  assert.ok(fs.statSync(file).size <= 0.5e6 && rounds <= 3, `${fs.statSync(file).size} bytes in ${rounds} rounds`);
  // One whose second round came out a hair over the size again was taken for grain, and ended at 254x144.
  if (process.platform === "win32") return;
  const line = 'echo again >> "$0.count"; if [ $(wc -l < "$0.count") -lt 3 ]; then last=; for a do shift; if [ "$last" = -b:v ]; then a=38k; fi; set -- "$@" "$a"; last=$a; done; fi';
  const r = runParams({ video: film, out: outDir(`whole-${(runs += 1)}`), mb: 0.5, json: true }, standIn(`again-${runs}`, line));
  assert.equal(r.status, 0, r.stderr);
  const [again] = JSON.parse(r.stdout).files;
  assert.deepEqual([again.width, again.height, again.twoPass.rounds], [1280, 720, 3]);
});

test("the sound gets what a picture that takes little leaves, and such a picture is not refused the little it takes", () => {
  const { soundRate } = require("../skills/reframekit/scripts/lib/render");
  // 22 MB for 20 minutes of a picture that took 8.5 kb/s in high quality.
  assert.deepEqual([soundRate(22e6, 1200, 192_000, 22), soundRate(22e6, 1200, 192_000, 22, 8_500)], [64_000, 112_000]);
  // Of one that takes more than there is, a quarter as before.
  assert.equal(soundRate(10e6, 60, 192_000, 10, 4_000_000), soundRate(10e6, 60, 192_000, 10));
  const film = fixture("still-with-a-voice", { name: "whole", make: (file) => ffmpeg(["-f", "lavfi", "-i", "color=0x336699:s=320x180:r=10:d=60,drawbox=x=40:y=40:w=100:h=60:c=white:t=fill", "-f", "lavfi", "-i", "anoisesrc=seed=5:a=0.3:r=48000:d=60,pan=stereo|c0=c0|c1=c0", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", file]) });
  const { file, files } = made(film, { mb: 0.6 });
  assert.ok(fs.statSync(file).size <= 0.6e6 && files[0].seconds > 59.9, `${fs.statSync(file).size} bytes, ${files[0].seconds} s`);
  assert.deepEqual([files[0].width, files[0].twoPass.sound], [320, 64_000]);
  // So it is in a place's file.
  const placed = made(film, { for: "320x320", mb: 0.8 });
  const { rounds: none, sound: smaller } = placed.files[0].twoPass;
  assert.deepEqual([none, smaller < 192_000, placed.files[0].bytes <= 0.8e6], [0, true, true]);
  // A talk over one picture: the picture of the first encode has room beside a smaller sound, and stays as it is.
  const talk = fixture("long-still-with-a-voice", { name: "whole", make: (to) => ffmpeg(["-f", "lavfi", "-i", "color=0x336699:s=1280x720:r=25:d=180,drawbox=x=40:y=40:w=100:h=60:c=white:t=fill", "-f", "lavfi", "-i", "anoisesrc=seed=5:a=0.3:r=48000:d=180,pan=stereo|c0=c0|c1=c0", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "20", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", to]) });
  const long = made(talk, { mb: 3.6 });
  const { passes, rounds, firstBytes, sound } = long.files[0].twoPass;
  const { size } = fs.statSync(long.file);
  assert.deepEqual([passes, rounds, firstBytes > 3.6e6], [0, 0, true]);
  assert.ok(sound >= 112_000 && size <= 3.6e6 && size > 2.7e6, `${size} bytes, sound ${sound}`);
  assert.ok(Math.abs(soundRateOf(long.file) / sound - 1) < 0.15, `${soundRateOf(long.file)} b/s`);
  assert.match(long.notes, new RegExp(`^whole\\.mp4 came out at 4\\.\\d MB, over the 3\\.6 MB asked for, so its sound was made smaller, ${sound / 1000} kb/s, and its picture stayed as it was\\.$`, "m"));
  const large = made(talk, { for: "whole" });
  const told = (file, what) => spawnSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", what, "-of", "csv=p=0", file], { encoding: "utf8" }).stdout;
  const packets = "packet=pts_time,dts_time,size";
  assert.ok(told(large.file, packets).length > 10_000);
  assert.equal(told(long.file, packets), told(large.file, packets));
  const picture = "stream=codec_name,width,height,pix_fmt,color_range,color_space,color_transfer,color_primaries,avg_frame_rate,start_time";
  assert.equal(told(long.file, picture), told(large.file, picture));
  // Nothing of the sounds and the first encode is left.
  assert.deepEqual(fs.readdirSync(path.dirname(long.file)).sort(), ["FORMATS.md", "formats.json", "whole-cover.jpg", "whole.mp4"]);
  // A sound that nearly fills the size is said to leave the picture too little, and not to be over the size itself.
  const { tooSmall } = require("../skills/reframekit/scripts/lib/render");
  const near = (asked) => tooSmall("whole.mp4", asked, 110, { heard: 64_400, lists: 7_300, alone: true }).split(". Give ")[0];
  assert.equal(near(0.9), "whole.mp4 does not fit in 0.9 MB: its sound takes 886 KB of it at 64 kb/s, the least it gets, which leaves the picture next to nothing");
  assert.equal(near(0.8), "whole.mp4 does not fit in 0.8 MB: its sound alone takes 886 KB at 64 kb/s, the least it gets");
  // The sound alone is over this size at the least rate it gets, which is said before any encode, with a size that holds both.
  const no = refused(talk, { mb: 1 });
  const m = /^reframekit: whole\.mp4 does not fit in 1 MB: its sound alone takes 1\.\d MB at 64 kb\/s, the least it gets\. Give --mb (\d\.\d), or a part of at most (\d+):(\d\d), by --from and --to$/.exec(no.says);
  assert.ok(m, no.says);
  assert.deepEqual([no.left, /\d%/.test(no.said)], [[], false]);
  for (const params of [{ mb: Number(m[1]) }, { mb: 1, from: 0, to: Number(m[2]) * 60 + Number(m[3]) }]) assert.ok(fs.statSync(made(talk, params).file).size <= params.mb * 1e6);
});

test("silent slides whose picture alone is over the size are made by what they take, and not refused as less than any video takes", () => {
  // 35 of them in 140 s: about 34 kb/s in high quality, of which half a megabyte leaves 27.
  // With 40, x264 held them to the size on most machines and missed it by 4 KB on one.
  const film = fixture("slow-slides", { name: "whole", make: (file) => ffmpeg(["-f", "lavfi", "-i", "cellauto=s=320x180:seed=7:r=36,trim=end_frame=3600,select='not(mod(n,90))',setpts=N*4/TB,format=rgb24,scale=1280:720:flags=neighbor,fps=10", "-t", "140", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "12", "-pix_fmt", "yuv420p", file]) });
  const { file, files } = made(film, { mb: 0.5 });
  const { bitrate, firstBytes, overAt } = files[0].twoPass;
  // It goes over the size in its last seconds: ended there, or whole where ffmpeg was done before it said so.
  assert.ok((firstBytes === undefined ? overAt > 100 : firstBytes > 0.5e6) && bitrate < 30_000, JSON.stringify(files[0].twoPass));
  const { size } = fs.statSync(file);
  assert.ok(size <= 0.5e6 && size > 0.35e6, `${size} bytes`);
  assert.deepEqual([files[0].width, files[0].height], [1280, 720]);
});

test("a clip of a second uses the size it is given", () => {
  const film = grainy(1, { size: "1280x720", sound: false });
  const { file, files } = made(film, { mb: 0.5 });
  const { size } = fs.statSync(file);
  assert.ok(size <= 0.5e6 && size > 0.3e6, `${size} bytes, ${JSON.stringify(files[0].twoPass)}`);
  // Nothing of the tries is left.
  assert.deepEqual(fs.readdirSync(path.dirname(file)).sort(), ["FORMATS.md", "formats.json", "whole-cover.jpg", "whole.mp4"]);
});

test("a clip of under half a second keeps to a size it is a little over", () => {
  for (const sound of [false, true]) {
    const film = grainy(0.4, { size: "960x540", sound });
    const own = fs.statSync(made(film, { for: "whole" }).file).size;
    const mb = Number((own / 1.1e6).toFixed(3));
    const { file, files } = made(film, { mb });
    const { size } = fs.statSync(file);
    assert.ok(size <= mb * 1e6 && size > mb * 0.6e6, `${size} bytes of ${mb} MB, ${own} in high quality${sound ? ", with a sound" : ""}`);
    assert.deepEqual([files[0].pass, files[0].twoPass.passes], [true, 2]);
  }
});

test("each encode is counted where the largest file that fits is not the last one", { skip: process.platform === "win32" }, () => {
  // The first round comes out at under half of the size, and every one after it over it.
  const out = outDir(`whole-${(runs += 1)}`);
  const line = 'echo again >> "$0.count"; if [ $(wc -l < "$0.count") -eq 1 ]; then b=1500k; else b=9000k; fi; last=; for a do shift; case "$last" in -b:v|-maxrate|-bufsize) a=$b;; esac; set -- "$@" "$a"; last=$a; done';
  const film = fixture("mild-grain", { name: "whole", make: (to) => ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=1280x720:r=30:d=1,noise=all_seed=7:alls=12:allf=t+u", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "10", "-pix_fmt", "yuv420p", to]) });
  const r = runParams({ video: film, out, mb: 0.5 }, standIn(`second-${runs}`, line));
  assert.equal(r.status, 0, r.stderr);
  const { files, notes } = JSON.parse(fs.readFileSync(path.join(out, "formats.json"), "utf8"));
  const { rounds, nearer, bitrate } = files[0].twoPass;
  assert.deepEqual([rounds, nearer, r.stderr.match(/encoding again at/g).length], [5, true, 5]);
  assert.ok(fs.statSync(path.join(out, "whole.mp4")).size < 0.4e6);
  assert.match(notes.join("\n"), new RegExp(`, so it was encoded again in two passes at a lower bit rate, 5 times in all to use the room there is, the largest that fits at ${(bitrate / 1e6).toFixed(2)} Mb/s\\.`));
});

test("a film of strong grain is held to its size second by second where x264 went past it", () => {
  const { videoArgs } = require("../skills/reframekit/scripts/lib/render");
  const args = (more) => videoArgs({ encoder: { name: "libx264" }, fps: { num: 30, den: 1 }, maxrate: 12_000_000, bitrate: 800_000, whole: true, pass: 3, passlog: "p", width: 1280, height: 720, ...more }).join(" ");
  assert.match(args({}), /-b:v 800000 -maxrate 12000000 -bufsize 24000000 /);
  assert.match(args({ held: true }), /-b:v 800000 -maxrate 800000 -bufsize 400000 /);
  // x264 gave two seconds of it 1.1 to 1.2 MB at every rate it was asked for.
  const film = fixture("strong-grain", { name: "whole", make: (to) => ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=1280x720:r=30:d=2,noise=all_seed=7:alls=60:allf=t+u", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "18", "-pix_fmt", "yuv420p", to]) });
  const { size } = fs.statSync(made(film, { mb: 0.9 }).file);
  // On four cores it makes 0.34 or 2.4 MB of it at rates next to one another, and
  // the largest that fits of five files is kept: now and then the small one.
  assert.ok(size <= 0.9e6 && size > 0.25e6, `${size} bytes`);
});

test("the length a refusal names has room for the part's own first key frame", () => {
  const { tooSmall } = require("../skills/reframekit/scripts/lib/render");
  // 126 s of grain came to 540 KB at the least: 1:53 of it to 504 KB, and 1:48 to 480.
  const [, minutes, seconds] = /or a part of about (\d+):(\d\d), by --from and --to$/.exec(tooSmall("whole.mp4", 0.5, 126, { smallest: 540_000 }));
  const lasts = Number(minutes) * 60 + Number(seconds);
  assert.ok(lasts <= 108 && lasts > 98, String(lasts));
});

test("more than two channels come out as loud in PCM as in AAC, and a sum is held under full scale", () => {
  const sides = "aevalsrc='0.3*sin(2*PI*300*t)|0.3*sin(2*PI*400*t)|0.4*sin(2*PI*500*t)|0|0.3*sin(2*PI*600*t)|0.3*sin(2*PI*700*t)':c=5.1:s=48000:d=5";
  const film = (name, sound) => fixture(name, { name: "whole", ext: "mov", make: (file) => ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=25:d=5", ...sound, "-c:v", "libx264", "-pix_fmt", "yuv420p", file]) });
  const pcm = made(film("five-pcm", ["-f", "lavfi", "-i", sides, "-c:a", "pcm_s16le"]), { for: "whole" });
  const aac = made(film("five-aac", ["-f", "lavfi", "-i", sides, "-c:a", "aac", "-b:a", "384k"]), { for: "whole" });
  assert.ok(Math.abs(pcm.files[0].lufs - aac.files[0].lufs) < 0.7, `${pcm.files[0].lufs} and ${aac.files[0].lufs} LUFS`);
  const loud = (f) => ["-f", "lavfi", "-i", `aevalsrc='0.8*sin(2*PI*${f}*t)|0.8*sin(2*PI*${f}*t)':s=48000:d=5`];
  const two = made(film("two-loud", [...loud(300), ...loud(311), "-map", "0", "-map", "1", "-map", "2", "-c:a", "pcm_s16le"]), { for: "whole", "sound-tracks": "1,2" });
  assert.ok(two.files[0].truePeak < 0.3, `${two.files[0].truePeak} dBTP`);
});

test("a video over 60 frames a second has every second, third or fourth of them", () => {
  for (const [rate, now] of [[144, 48], [120, 60]]) {
    const film = fixture(`fps-${rate}`, { name: "whole", make: (file) => ffmpeg(["-f", "lavfi", "-i", `testsrc2=s=320x180:r=${rate}:d=1`, "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", file]) });
    const { files, notes } = made(film, { for: "whole" });
    assert.equal(files[0].fps, now);
    assert.match(notes, new RegExp(`^The video runs at ${rate} fps, and whole\\.mp4 at ${now}, as many players show no more than 60\\.$`, "m"));
  }
});

test("the rate of a recording that states none is told by when its frames come", () => {
  const { ratesBy } = require("../skills/reframekit/scripts/lib/ffmpeg");
  // A time for each frame, in whole thousandths of a second as a browser writes them.
  const steady = (fps, seconds, from = 0) => Array.from({ length: Math.round(fps * seconds) }, (_, i) => from + Math.round((i * 1000) / fps) / 1000);
  const told = (times, guess) => {
    const { baseFps, variable } = ratesBy(times, guess);
    return [Math.round(baseFps * 1000) / 1000, variable];
  };
  assert.deepEqual([told(steady(30, 2), 1000), told(steady(25, 3), 1000), told(steady(30000 / 1001, 60), 1000), told(steady(15, 4), 1000)], [[30, false], [25, false], [29.97, false], [15, false]]);
  const typed = [...steady(10, 3), ...steady(60, 2, 3)];
  assert.deepEqual([told(typed, 11), told(typed, 1000), told(typed, 60)], [[60, true], [60, true], [60, true]]);
  assert.deepEqual(told([...steady(4, 3), ...steady(30, 2, 3)], 15), [30, true]);
  // A scroll that lasts a third of a second has no more than 30 frames in any second.
  const scrolls = [...steady(1, 2), ...steady(60, 0.35, 2), ...steady(1, 2, 3), ...steady(60, 0.35, 5), ...steady(1, 3, 6)];
  assert.deepEqual([told(scrolls, 30), told(scrolls, 1000), told(scrolls, 9)], [[60, true], [60, true], [60, true]]);
  assert.equal(ratesBy(scrolls, 30).fastest, 60);
  // A screen's clock of 120 is no rate of a page that has no more than 12 of them, or 60.
  assert.deepEqual([told(typed, 120), told([...steady(11, 3), ...steady(1, 5, 3)], 120), told(steady(120, 2), 120)], [[60, true], [30, true], [120, false]]);
  assert.equal(ratesBy([...steady(11, 3), ...steady(1, 5, 3)], 120).fastest, 11);
  // Frames that share their times, as two recordings joined have them, come no faster for it.
  const joined = [...steady(30, 3), ...steady(30, 3, 2.8)].sort((a, b) => a - b);
  assert.deepEqual(told(joined, 30), [30, false]);
  // A stream that names twice the rate its frames come at, and one that names its own.
  assert.deepEqual([told(steady(30, 4), 60), told(steady(25, 4), 50), told(steady(60000 / 1001, 4), 60000 / 1001), told(steady(9, 4), 30)], [[30, false], [25, false], [59.94, false], [9, false]]);
  // A film that plays in a page at 30 while the page is scrolled for a moment.
  assert.deepEqual(told([...steady(30, 20), ...steady(60, 0.4, 20), ...steady(30, 20, 20.4)], 30), [60, true]);
  assert.equal(ratesBy([0, 0.1], 1000), null);
  assert.equal(ratesBy(null, 1000), null);
});

test("a browser's recording that begins slowly runs at the rate of its fastest second", () => {
  // Typed for three seconds, then scrolled for two, a frame for each change.
  const at = [...Array.from({ length: 30 }, (_, i) => i * 100), ...Array.from({ length: 120 }, (_, i) => 3000 + Math.round((i * 1000) / 60))];
  const film = fixture("typed-then-scrolled", { name: "whole", ext: "mkv", make: (file) => recording(file, { at, sound: 5.2 }) });
  const { file, files, notes } = made(film, { for: "whole" });
  assert.equal(files[0].fps, 60);
  assert.match(notes, /^The video's frames do not come at one steady rate \(\d+(\.\d+)? fps on average, 60 at its fastest\); whole\.mp4 runs at a steady 60 fps\.$/m);
  const shown = new Set(numbersOf(file));
  assert.ok(Array.from({ length: 150 }, (_, i) => i).filter((i) => !shown.has(i)).length <= 2, `${shown.size} of 150 frames shown`);
  // As an MP4, whose average rate ffprobe does count, typed on at nine a second, scrolled for
  // one and then read for eight: the rate its first frames come at, and no more.
  const read = fixture("typed-scrolled-read", { name: "whole", ext: "mp4", make: (to) => {
    const mkv = `${to}.mkv`;
    recording(mkv, { at: [...Array.from({ length: 27 }, (_, i) => Math.round((i * 1000) / 9)), ...Array.from({ length: 60 }, (_, i) => 3000 + Math.round((i * 1000) / 60)), ...Array.from({ length: 8 }, (_, i) => 4000 + i * 1000)], sound: 12 });
    ffmpeg(["-i", mkv, "-c:v", "copy", "-c:a", "aac", to]);
  } });
  assert.ok(probe(read).video.fps < 30, `${probe(read).video.fps} fps to ffprobe`);
  const all = made(read, { for: "whole" });
  assert.equal(all.files[0].fps, 60);
  assert.match(all.notes, / fps on average, 60 at its fastest\); whole\.mp4 runs at a steady 60 fps\.$/m);
  const seen = new Set(numbersOf(all.file));
  assert.ok(Array.from({ length: 95 }, (_, i) => i).filter((i) => !seen.has(i)).length <= 2, `${seen.size} of 95 frames shown`);
});

test("what whole.mp4 leaves out of a video is said: its subtitles, and a camera's own data, which can say where it was filmed", () => {
  const folder = outDir("leaves-out");
  fs.mkdirSync(folder, { recursive: true });
  const words = path.join(folder, "words.srt");
  fs.writeFileSync(words, "1\n00:00:00,500 --> 00:00:02,000\nHello\n");
  const told = path.join(folder, "told.mp4");
  ffmpeg(["-i", grainy(6), "-i", words, "-map", "0", "-map", "1", "-c", "copy", "-c:s", "mov_text", told]);
  assert.match(made(told, { for: "whole" }).notes, /^whole\.mp4 has the video's picture and its sound, and not its subtitle track\.$/m);
  // The same track as an action camera's, by its name and its kind.
  const camera = path.join(folder, "camera.mp4");
  fs.writeFileSync(camera, Buffer.from(fs.readFileSync(told).toString("latin1").replace("tx3g", "gpmd").replace("sbtl", "meta"), "latin1"));
  const { notes } = made(camera, { for: "whole" });
  assert.match(notes, /It could go as it is, but it has a track of its camera's own data, which can say where it was filmed and which whole\.mp4 does not have\.$/m);
  assert.doesNotMatch(notes, /subtitle/);
});

test("a video under a quarter of a second is refused in the kit's own words", () => {
  const film = path.join(outDir("brief"), "brief.mp4");
  fs.mkdirSync(path.dirname(film), { recursive: true });
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=30", "-frames:v", "7", "-c:v", "libx264", "-pix_fmt", "yuv420p", film]);
  for (const where of ["whole", "square"]) assert.match(refused(film, { for: where }).says, /is a still picture or shorter than a quarter of a second, not a video to reframe$/);
});

test("a sound that goes on a little past its picture is no fault of the video, in its own file and in a place's", () => {
  const film = fixture("sound-goes-on", { name: "whole", make: (file) => ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=25:d=3", "-f", "lavfi", "-i", "sine=f=300:r=48000:d=3.3", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", file]) });
  for (const where of ["whole", "square"]) {
    const { files, notes } = made(film, { for: where });
    assert.deepEqual([files[0].short, files[0].pictureEnds], [null, undefined], where);
    assert.doesNotMatch(notes, /planned/);
  }
});
