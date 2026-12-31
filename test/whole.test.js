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
const { dir, ffmpeg, cli, runParams, outDir, probe, loudness, frameAt, paintedVideo, numbered, numbersOf, fixture } = require("./helpers");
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
  return { status: r.status, says: r.stderr.trim().split("\n").filter((line) => /^reframekit: /.test(line)).join("\n"), left: fs.existsSync(out) ? fs.readdirSync(out) : [] };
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
  assert.match(notes, /^whole\.mp4 (came out at \d+\.\d MB, over the 1 MB asked for|was over the 1 MB asked for (within its first second|after its first \d\.\d s)), so it was encoded again in two passes at a lower bit rate, \d{3} kb\/s, with its sound at 128 kb\/s\.$/m);
  assert.match(report, /^# The whole of grain/);
  assert.match(report, new RegExp(`\\n## Size\\n\\nIt was to have at most 1 MB, 1,000,000 bytes, and has ${size.toLocaleString("en-US")}\\.\\n`));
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
  assert.match(own.report, /The sound has the loudness it has in the video, -\d+\.\d LUFS/);
  const set = made(film, { for: "whole", lufs: -16 });
  assert.ok(Math.abs(loudness(set.file).integrated + 16) < 0.6, `${loudness(set.file).integrated} LUFS`);
});

test("the sound takes a quarter of a small file's bits at most", () => {
  // 1.5 MB over 30 s are 380 kb/s, of which 96 is a quarter and 64 the next rate under it.
  const { file, files } = made(grainy(30, { size: "160x90" }), { mb: 1.5 });
  assert.equal(files[0].twoPass.sound, 64_000);
  assert.ok(soundRateOf(file) < 75_000, `${soundRateOf(file)} b/s`);
  assert.ok(fs.statSync(file).size <= 1.5e6);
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

// An ffmpeg that does something else with the second pass of an encode, by a line of sh.
const standIn = (name, line) => {
  const bin = outDir(name);
  fs.mkdirSync(bin, { recursive: true });
  const real = spawnSync("sh", ["-c", "command -v ffmpeg"], { encoding: "utf8" }).stdout.trim();
  fs.writeFileSync(path.join(bin, "ffmpeg"), `#!/bin/sh\ncase "$*" in *"-pass 3 "*) ${line};; esac\nexec "${real}" "$@"\n`);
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

test("a picture whose size leaves it too few bits is made of fewer pixels, in its shape, and one that has enough keeps its own", () => {
  // Ten seconds of grain, which half a megabyte leaves in blocks and eight megabytes do not.
  const film = fixture("starved", { name: "whole", make: (file) => ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=640x360:r=30:d=10,noise=all_seed=7:alls=60:allf=t+u,format=yuv420p,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "24", "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709", file]) });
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
  assert.equal(probe(made(counted(8, 24), { for: "whole" }).file).video.fps, 30);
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
  assert.ok(psnr > 38, `${psnr} dB`);
});

test("a size asked for holds each place's file, where its place takes no less", () => {
  const { files, notes } = made(grainy(8, { size: "320x320" }), { for: ["180x320", "320x320"], mb: 0.8, mode: "center" });
  assert.deepEqual(files.map((f) => [f.file, f.mb]), [["180x320.mp4", 0.8], ["320x320.mp4", 0.8]]);
  for (const f of files) assert.ok(f.bytes <= 0.8e6 && f.pass, `${f.file}: ${f.bytes} bytes`);
  assert.match(notes, /over the 0\.8 MB asked for/);
  // TikTok Shop takes 5 MB, and stays with them; LinkedIn's least size stays too.
  assert.equal(heldTo(placeFor("tiktok-shop"), 50).limits.bytes.max, 5e6);
  assert.equal(heldTo(placeFor("tiktok-shop"), 50).limits.bytes.source, "tiktokShop");
  assert.deepEqual(heldTo(placeFor("linkedin"), 50).limits.bytes, { min: 75_000, max: 50e6, hard: true, source: null, asked: 50 });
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
  assert.match(says({ for: "whole", plan: true }), /--plan is not for --for whole, the video itself: it has no windows to plan/);
  for (const [name, value] of Object.entries({ mode: "pad", pad: "black", brand: "x", crop: "crop.json", cuts: "1", steps: "steps.json", focus: "0 10,10", close: "near", steady: 1, look: 1 })) {
    assert.match(says({ for: "whole", [name]: value }), new RegExp(`^reframekit: ${name === "focus" ? "focus" : `--${name}`} is not for --for whole, the video itself: `, "m"), name);
  }
  assert.match(says({ mb: 10, mode: "pad" }), /--mode is not for the video itself, which --mb without --for asks for: it has all of the picture/);
  assert.match(says({ resolution: "720p", mode: "pad" }), /--mode is not for the video itself, which --resolution without --for asks for: it has all of the picture/);
  for (const resolution of [143, 4097, "1920x1080", "4k", "p", 720.5]) assert.match(says({ resolution }), /--resolution takes the most lines of the picture, counted on its shorter side, such as 1080p or 720p, 144 to 4096, not /, String(resolution));
  assert.match(says({ for: "tiktok", resolution: "720p" }), /--resolution is for the video itself, --for whole: a place's file has the size the place takes, and one of another size is a place of its own, such as --for 720x1280/);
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
