"use strict";

// A video with more than one sound track, as a Mac's recorder writes the
// computer's own sound on one and the microphone on another: which of them the
// files have, alone or as one, and what the reports say of it. tracks.test.js
// holds the rule and the adding.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");
const { dir, ffmpeg, outDir, runParams, ENCODE } = require("./helpers");
const labels = require("./fixtures/chan");

// The computer's sound, quiet and in stereo, and a voice of one channel at another
// rate: [hertz, peak, channels, rate].
const SYSTEM = [300, 0.03, 2, 48000];
const VOICE = [1000, 0.25, 1, 44100];

// A video of 4 seconds with those two. `on` says which a player has on, `begins` and
// `lasts` when the voice is there, `late` when the picture and the other sound begin,
// `together` false makes one stand for the other, `system` and `voice` are other
// sounds for the two, and `jump` is how many seconds the voice's times jump at 2, or
// those of each.
function two(name, { system = SYSTEM, voice = VOICE, on = [true, true], begins = 0, lasts = 4, late = 0, together = true, jump = 0 } = {}) {
  const file = path.join(dir, name);
  const from = (at) => (at ? ["-itsoffset", String(at)] : []);
  const sound = ([hz, peak, channels, rate], d, at) => [...from(at), "-f", "lavfi", "-i", `aevalsrc=${Array.from({ length: channels }, () => `${peak}*sin(2*PI*${hz}*t)`).join("|")}:s=${rate}:d=${d}`];
  ffmpeg([
    ...from(late), "-f", "lavfi", "-i", "testsrc2=s=320x180:r=10:d=4", ...sound(system, 4, late), ...sound(voice, lasts, begins),
    "-map", "0:v", "-map", "1:a", "-map", "2:a", ...ENCODE, ...[jump].flat().flatMap((by, n, { length }) => (by ? [`-filter:a:${length > 1 ? n : 1}`, `asetpts='PTS+gte(T,2)*${by}/TB'`] : [])), "-c:a", "aac", "-b:a", "160k", "-disposition:a:0", on[0] ? "default" : "0", "-disposition:a:1", on[1] ? "default" : "0", file,
  ]);
  if (!together) {
    const bytes = fs.readFileSync(file);
    for (let at = bytes.indexOf("tkhd"); at >= 0; at = bytes.indexOf("tkhd", at + 4)) bytes.writeInt16BE(7, at + 38);
    fs.writeFileSync(file, bytes);
  }
  return file;
}

// How loud a tone is in a file between two of its seconds, on one side of it.
const samples = new Map();
function level(file, [hz], from = 0.3, to = 3.5, side = 0) {
  if (!samples.has(file)) {
    const r = spawnSync("ffmpeg", ["-nostdin", "-v", "error", "-i", file, "-map", "0:a:0", "-ac", "2", "-ar", "48000", "-f", "f32le", "-"], { maxBuffer: 1 << 28 });
    assert.equal(r.status, 0, String(r.stderr));
    samples.set(file, new Float32Array(new Uint8Array(r.stdout).buffer));
  }
  const x = samples.get(file);
  let [s, c] = [0, 0];
  for (let i = Math.round(from * 48000); i < Math.round(to * 48000); i++) {
    const w = (2 * Math.PI * hz * i) / 48000;
    s += (x[2 * i + side] || 0) * Math.sin(w);
    c += (x[2 * i + side] || 0) * Math.cos(w);
  }
  return (2 * Math.hypot(s, c)) / Math.round((to - from) * 48000);
}
const db = (x) => 20 * Math.log10(x);
// The voice is that much louder than the other in the videos.
const APART = db(VOICE[1] / SYSTEM[1]);

function run(video, more = {}, name = path.basename(video)) {
  const out = outDir(`sounds-${name}`);
  const r = runParams({ video, for: "180x180", out, json: true, ...more });
  assert.equal(r.status, 0, r.stderr);
  const report = JSON.parse(r.stdout);
  return { out, report, file: path.join(out, "180x180.mp4"), notes: report.notes.filter((note) => /sound track/i.test(note)) };
}
const both = (file, from, to) => {
  for (const side of [0, 1]) {
    const apart = db(level(file, VOICE, from, to, side) / level(file, SYSTEM, from, to, side));
    assert.ok(Math.abs(apart - APART) < 0.5, `the voice is ${apart.toFixed(2)} dB over the other, not ${APART.toFixed(2)}`);
  }
};
const alone = (file, one, other) => assert.ok(db(level(file, one) / level(file, other)) > 40, `the other tone is ${db(level(file, one) / level(file, other)).toFixed(1)} dB under it`);

test("two sound tracks a player plays together are both in the files, as loud beside each other as in the video", () => {
  const { report, file, notes, out } = run(two("both.mp4"));
  both(file);
  assert.deepEqual(report.source.sound, { codec: "aac", sampleRate: 48000, channels: 2, tracks: [1, 2], of: 2 });
  assert.equal(notes.length, 1);
  const said = /^The video has 2 sound tracks, and both play together: 1 \(stereo, (-\d+\.\d) LUFS\) and 2 \(mono, (-\d+\.\d) LUFS\)\. The files have them as one\. For one alone give its number, as --sound-tracks 2\.$/.exec(notes[0]);
  assert.ok(said, notes[0]);
  // The meter hears both tones on two sides, the higher one a little louder.
  assert.ok(Math.abs(Number(said[2]) - Number(said[1]) - APART) < 1.5, notes[0]);
  assert.ok(Math.abs(report.files[0].lufs + 14) < 0.6, String(report.files[0].lufs));
  assert.ok(fs.readFileSync(path.join(out, "FORMATS.md"), "utf8").includes("both play together"));
  // Nothing played on the computer while it recorded.
  const talk = run(two("talk.mp4", { system: [300, 0, 2, 48000] }));
  assert.ok(level(talk.file, VOICE) > 0.1);
  assert.match(talk.notes[0], /^The video has 2 sound tracks, and both play together: 1 \(stereo, silent\) and 2 \(mono, -\d+\.\d LUFS\)\. The files have them as one\. For one alone give its number, as --sound-tracks 2\.$/);
  // A microphone that heard nothing is not the one to take by itself.
  assert.match(run(two("mute.mp4", { voice: [1000, 0, 1, 44100] })).notes[0], /: 1 \(stereo, -\d+\.\d LUFS\) and 2 \(mono, silent\)\. The files have them as one\. For one alone give its number, as --sound-tracks 1\.$/);
});

// A video of 4 seconds with one sound track, of what its two sides are, in ffmpeg's words.
function sides(name, left, right) {
  const file = path.join(dir, name);
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=10:d=4", "-f", "lavfi", "-i", `aevalsrc=${left}|${right}:s=48000:d=4`, "-map", "0:v", "-map", "1:a", ...ENCODE, "-c:a", "aac", "-b:a", "128k", file]);
  return file;
}
// How loud a tone is where the two sides are added up, as on a phone's one speaker.
function added(file, [hz]) {
  level(file, [hz]);
  const x = samples.get(file);
  const mono = x.map((_, i) => (i % 2 ? 0 : (x[i] + x[i + 1]) / 2));
  samples.set(`${file} added`, mono);
  return level(`${file} added`, [hz]);
}

test("a voice on one side alone is on both in the files, and one whose sides take each other away is heard on one speaker too", () => {
  const voice = "0.25*sin(2*PI*1000*t)";
  const said = (report) => report.notes.filter((note) => /side/.test(note));
  // An open input hisses, 73 dB under full scale.
  for (const [name, left, right, wanted] of [
    ["left", voice, "0", "The sound is on the left side alone, as a microphone on one input of an audio interface is recorded. The files have it on both."],
    ["right", "0.0003*(2*random(0)-1)", voice, "The sound is on the right side alone, as a microphone on one input of an audio interface is recorded. The files have it on both."],
    ["against", voice, `-${voice}`, "The two sides of the sound take each other away, as a cable wired the other way round gives them: on a phone's one speaker little or nothing of it is heard. The files have it on both."],
  ]) {
    const { file, report } = run(sides(`${name}.mp4`, left, right), {}, name);
    assert.deepEqual(said(report), [wanted]);
    const heard = [level(file, VOICE, 0.3, 3.5, 0), level(file, VOICE, 0.3, 3.5, 1), added(file, VOICE)];
    assert.ok(heard.every((one) => Math.abs(db(one / heard[0])) < 0.5) && heard[0] > 0.1, `${name}: ${heard}`);
    assert.ok(Math.abs(report.files[0].lufs + 14) < 0.6, `${name}: ${report.files[0].lufs} LUFS`);
  }
  // A sound with a quieter side stays as it is, and so does one with another sound on each.
  for (const [name, left, right] of [["quieter", voice, `0.2*${voice}`], ["each", voice, "0.1*sin(2*PI*300*t)"]]) {
    const { file, report } = run(sides(`${name}.mp4`, left, right), {}, name);
    assert.deepEqual(said(report), []);
    assert.ok(Math.abs(db(level(file, VOICE, 0.3, 3.5, 0) / Math.max(1e-6, level(file, VOICE, 0.3, 3.5, 1)))) > 13, name);
  }
});

test("a bell on both sides beside a voice on one is as loud over it as it was, in a sound of whole numbers too", () => {
  const bell = "0.8*sin(2*PI*600*t)*gte(t\\,2)*lt(t\\,2.01)";
  const file = path.join(dir, "bell.mov");
  ffmpeg(["-i", sides("bell.mp4", "0", "0"), "-f", "lavfi", "-i", `aevalsrc=0.5*sin(2*PI*1000*t)+${bell}|${bell}:s=48000:d=4`, "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "pcm_s16le", file]);
  const { file: made, report } = run(file, {}, "bell");
  assert.equal(report.notes.filter((note) => /on the left side alone/.test(note)).length, 1);
  // Three of its six waves, and five of the voice's.
  for (const side of [0, 1]) {
    const over = db(level(made, [600], 2.0025, 2.0075, side) / level(made, VOICE, 0.3, 1.8, side));
    assert.ok(Math.abs(over - db(1.6 / 0.5)) < 1, `the bell is ${over.toFixed(1)} dB over the voice`);
  }
});

test("each length the files are cut to is looked at by itself for a sound on one side alone, and the note names the files it means", () => {
  // The voice on the left, and from the seventeenth second on another sound on both sides.
  const file = path.join(dir, "long.mp4");
  const later = "0.25*sin(2*PI*300*t)*gte(t\\,17)";
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=10:d=22", "-f", "lavfi", "-i", `aevalsrc=0.25*sin(2*PI*1000*t)+${later}|${later}:s=48000:d=22`, "-map", "0:v", "-map", "1:a", ...ENCODE, "-c:a", "aac", "-b:a", "128k", file]);
  const out = outDir("two-lengths");
  const r = runParams({ video: file, for: "320x180,etsy", mode: "center", out, json: true });
  assert.equal(r.status, 0, r.stderr);
  const report = JSON.parse(r.stdout);
  assert.deepEqual(report.notes.filter((note) => /side/.test(note)), ["The sound, as far as etsy.mp4 goes, is on the left side alone, as a microphone on one input of an audio interface is recorded. That file has it on both."]);
  const apart = (name) => db(level(path.join(out, name), VOICE, 1, 10, 0) / Math.max(1e-6, level(path.join(out, name), VOICE, 1, 10, 1)));
  assert.ok(Math.abs(apart("etsy.mp4")) < 0.2, `${apart("etsy.mp4")}`);
  assert.ok(apart("320x180.mp4") > 40, `${apart("320x180.mp4")}`);
});

test("a sound that lacks a few packets, or has a few too many, stays beside the picture, of a part too", () => {
  // A tone for a second, then a voice half a second into the next part, which begins some
  // hundredths of a second after the tone's end, or before it.
  const part = (name, sound) => {
    ffmpeg(["-f", "lavfi", "-i", `aevalsrc=${sound}`, "-c:a", "aac", "-b:a", "128k", path.join(dir, name)]);
    return `file '${path.join(dir, name)}'`;
  };
  const [a, b] = [part("hole-a.m4a", "0.2*sin(2*PI*300*t):s=48000:d=1"), part("hole-b.m4a", "0.25*sin(2*PI*1000*t)*gte(t\\,0.5):s=48000:d=2.5")];
  // The middle of the first hundredth of a second in which the voice is half as loud as later.
  const begin = (file, till) => {
    const later = level(file, VOICE, till - 0.8, till - 0.4);
    for (let t = 0.3; t < till; t += 0.001) if (level(file, VOICE, t, t + 0.01) > later / 2) return t + 0.005;
    return Infinity;
  };
  for (const begins of [1.08, 0.96]) {
    const list = path.join(dir, `hole-${begins}.txt`);
    fs.writeFileSync(list, [a, `duration ${begins}`, b].join("\n"));
    const film = path.join(dir, `hole-${begins}.mp4`);
    ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=10:d=4", "-f", "concat", "-safe", "0", "-i", list, "-map", "0:v", "-map", "1:a", ...ENCODE, "-c:a", "copy", film]);
    // Where the voice is by the times of its packets, and where ffmpeg has it that lets a
    // tenth of a second go.
    const [held, loose] = [":min_hard_comp=0.001", ""].map((most, n) => {
      const wav = path.join(dir, `hole-${begins}-${n}.wav`);
      ffmpeg(["-i", film, "-map", "0:a", "-af", `aresample=48000:async=1:first_pts=0${most}`, wav]);
      return begin(wav, 3.4);
    });
    assert.ok(Math.abs(held - loose) > 0.03, `${held}, ${loose}`);
    const whole = begin(run(film, {}, `hole-${begins}`).file, 3.4);
    assert.ok(Math.abs(whole - held) < 0.004, `the voice begins at ${whole} s, not at ${held}`);
    const from = begin(run(film, { from: "0.5" }, `hole-part-${begins}`).file, 2.9);
    assert.ok(Math.abs(from + 0.5 - held) < 0.004, `of the part at ${from} s, not at ${held - 0.5}`);
  }
});

test("a sound whose channels ffmpeg's converter has no place for is in the files, each channel on its side", () => {
  // Each channel has a tone of its own, 300 Hz and on, in PCM, and the names given it.
  const made = (name, tracks, names) => {
    const file = path.join(dir, name);
    let n = 0;
    const tones = (count) => Array.from({ length: count }, () => `0.1*sin(2*PI*${300 * ++n}*t)`).join("|");
    ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=10:d=4", ...tracks.flatMap(([count, said]) => ["-f", "lavfi", "-i", `aevalsrc=${tones(count)}:s=48000:d=4${said}`]), "-map", "0:v", ...tracks.flatMap((_, at) => ["-map", `${at + 1}:a`]), ...ENCODE, "-c:a", "pcm_s16le", "-disposition:a", "default", file]);
    if (names) labels(file, names);
    return file;
  };
  // On which sides each of `count` tones is.
  const where = (file, count) => Array.from({ length: count }, (_, n) => [0, 1].filter((side) => level(file, [300 * (n + 1)], 0.3, 3.5, side) > 0.03));
  // What iMovie makes of a MiniDV tape: a left and a right channel and two not in use, which
  // ffmpeg before 7 takes for four in use.
  const tape = made("tape.mov", [[4, ""]], [1, 2, 0, 0]);
  const { stdout: names } = spawnSync("ffprobe", ["-v", "error", "-select_streams", "a", "-show_entries", "stream=channel_layout", "-of", "csv=p=0", tape], { encoding: "utf8" });
  if (/UNSD/.test(names)) assert.deepEqual(where(run(tape).file, 4), [[0], [1], [], []]);
  // Two behind and nothing before them.
  assert.deepEqual(where(run(made("behind.mov", [[2, ":c=BL+BR"]])).file, 2), [[0], [1]]);
  // The left and the right channel as a track each, as an editing program writes them, one
  // alone too.
  const pair = made("pair.mov", [[1, ":c=FL"], [1, ":c=FR"]]);
  assert.deepEqual(where(run(pair).file, 2), [[0], [1]]);
  assert.deepEqual(where(run(pair, { "sound-tracks": "2" }, "pair-one").file, 2), [[], [0, 1]]);
  // One microphone on a recorder with two inputs: its voice on the left one, on the right next to nothing.
  const hiss = path.join(dir, "pair-hiss.mov");
  ffmpeg(["-i", pair, "-map", "0", "-c:v", "copy", "-c:a", "pcm_s16le", "-filter:a:1", "volume=-34dB", "-disposition:a", "default", hiss]);
  assert.deepEqual(where(run(hiss).file, 2), [[0, 1], []]);
});

test("where ffmpeg's loudnorm left its last step before the end of a sound nothing is filled, of a part that ends behind it neither", async () => {
  const { probe: probed, fillsOf } = require("../skills/reframekit/scripts/lib/ffmpeg");
  // Two sounds one after the other with 0.06 s between them, the second as long as that step
  // lasts or longer.
  const film = (lasts) => {
    const part = (n, seconds) => {
      const file = path.join(dir, `step-${lasts}-${n}.m4a`);
      ffmpeg(["-f", "lavfi", "-i", `sine=f=440:d=${seconds}`, "-ar", "48000", "-c:a", "aac", file]);
      return `file '${file}'`;
    };
    const list = path.join(dir, `step-${lasts}.txt`);
    fs.writeFileSync(list, [part(1, 5), "duration 5.08", part(2, lasts)].join("\n"));
    const file = path.join(dir, `step-${lasts}.mp4`);
    ffmpeg(["-f", "lavfi", "-i", `testsrc2=s=320x180:r=10:d=${5 + lasts}`, "-f", "concat", "-safe", "0", "-i", list, "-map", "0:v", "-map", "1:a", ...ENCODE, "-c:a", "copy", file]);
    return probed(file);
  };
  const fill = async (info, part) => [...(await fillsOf(part ? { ...info, part } : info)).values()][0];
  const [step, hole] = [film(2.88), film(4)];
  assert.deepEqual([await fill(step), await fill(step, { from: 1, to: 6 }), await fill(step, { from: 0, to: 7 })], [null, null, null]);
  for (const part of [null, { from: 1, to: 6 }, { from: 0, to: 7 }]) assert.ok((await fill(hole, part)) > 0, JSON.stringify(part));
});

test("of two sound tracks the one on one side alone is on both, beside the other as it is, and its loudness is told as the video has it", () => {
  const file = path.join(dir, "one-of-two.mp4");
  ffmpeg(["-i", two("two-first.mp4"), "-f", "lavfi", "-i", "aevalsrc=0|0.25*sin(2*PI*1000*t):s=48000:d=4", "-map", "0:v", "-map", "0:a:0", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "128k", "-disposition:a:1", "default", file]);
  const { file: made, notes, report } = run(file, { "sound-tracks": "1,2" }, "one-of-two");
  both(made);
  assert.match(notes[0], /^The files have the video's sound tracks 1 \(stereo, -\d+\.\d LUFS\) and 2 \(stereo, (-\d+\.\d) LUFS\) as one, as --sound-tracks says\.$/);
  // As loud as the video has it, a tone of 0.25 on one side: 3 LUFS less than on both.
  assert.ok(Math.abs(Number(/and 2 \(stereo, (\S+) LUFS/.exec(notes[0])[1]) + 15) < 1.2, notes[0]);
  assert.equal(notes[1], "Sound track 2 is on the right side alone, as a microphone on one input of an audio interface is recorded. The files have it on both.");
  assert.ok(Math.abs(report.files[0].lufs + 14) < 0.6);
});

test("a track whose times jump, as in a damaged file, is heard as far as the picture goes, and no silence of that length is written", () => {
  const long = (file) => samples.get(file).length / 96_000;
  const heardTo = (at) => `The times of sound track 2 of the video jump to long after the rest of it, as in a damaged file, so it is heard up to ${at} s.`;
  // By hours, by the minutes a computer slept, and with the tracks named.
  const short = two("jump-11.mp4", { jump: 660 });
  for (const [video, more, name] of [[two("jump.mp4", { jump: 7200 })], [short], [short, { "sound-tracks": "1,2" }, "jump-asked"]]) {
    const { file, notes } = run(video, more, name);
    assert.ok(level(file, SYSTEM, 2.3, 3.5) > 0.01);
    assert.ok(level(file, VOICE, 2.3, 3.5) < 0.001);
    both(file, 0.3, 1.7);
    assert.ok(Math.abs(long(file) - 4) < 0.1, `${long(file)} s of sound`);
    assert.equal(notes.length, 2, notes.join("\n"));
    assert.match(notes[0], more ? /as --sound-tracks says/ : /both play together/);
    assert.equal(notes[1], heardTo("4.0"));
  }
  // From a second on, with no end told: the file ends with the picture and the other track.
  const part = run(short, { from: "1" }, "jump-part");
  both(part.file, 0.2, 0.9);
  assert.ok(level(part.file, SYSTEM, 1.3, 2.7) > 0.01);
  assert.ok(Math.abs(long(part.file) - 3) < 0.15, `${long(part.file)} s of sound`);
  // Both of them.
  const each = run(two("jumps.mp4", { jump: [660, 660] }));
  both(each.file, 0.3, 1.7);
  assert.ok(Math.abs(long(each.file) - 4) < 0.1, `${long(each.file)} s of sound`);
  assert.equal(each.notes[1], "The times of sound tracks 1 and 2 of the video jump to long after the rest of it, as in a damaged file, so they are heard up to 4.0 s.");
});

test("two tracks of which the file states less than they hold are in the files to their end", () => {
  const video = two("short-header.mp4");
  const bytes = fs.readFileSync(video);
  // The lengths in the headers of the second and the third track, halved.
  let n = 0;
  for (let at = bytes.indexOf("mdhd"); at >= 0; at = bytes.indexOf("mdhd", at + 4)) if (n++) bytes.writeUInt32BE(bytes.readUInt32BE(at + 20) >>> 1, at + 20);
  fs.writeFileSync(video, bytes);
  const { file } = run(video);
  both(file, 2.3, 3.6);
});

test("a track that begins long after all the rest is not in the files, and the note says silent of it", () => {
  const { file, notes } = run(two("hours-late.mp4", { begins: 7200 }));
  assert.ok(level(file, SYSTEM) > 0.01);
  assert.ok(level(file, VOICE) < 0.001);
  assert.match(notes[0], /1 \(stereo, -\d+\.\d LUFS\) and 2 \(mono, silent\)\. The files have them as one\. For one alone give its number, as --sound-tracks 1\.$/);
  assert.match(notes[1], /^The times of sound track 2 of the video jump to long after the rest of it, .* heard up to 4\.0 s\.$/);
});

test("a sound shorter than the four tenths of a second a meter reads at a time is not called silent", () => {
  const { file, notes } = run(two("click.mp4", { begins: 1.5, lasts: 0.2 }));
  assert.ok(level(file, VOICE, 1.55, 1.65) > 0.1);
  assert.match(notes[0], /1 \(stereo, -\d+\.\d LUFS\) and 2 \(mono, -\d+\.\d LUFS\)/);
});

test("each of several tracks is read from an input of its own, and one track from one", () => {
  const { probe, openSound } = require("../skills/reframekit/scripts/lib/ffmpeg");
  const { audioGraph } = require("../skills/reframekit/scripts/lib/render");
  const read = (info) => [openSound(info).filter((word) => word === "-i").length, [...audioGraph({ trim: null }, { info, lufs: -14 }, null).matchAll(/\[(\d+:\d+)\]/g)].map((m) => m[1])];
  const video = two("inputs.mp4");
  assert.deepEqual(read(probe(video)), [2, ["0:1", "1:2"]]);
  assert.deepEqual(read(probe(video, video, null, false, [1])), [1, ["0:2"]]);
});

test("the files' sound is written by the coder ffmpeg took before 9.1, whose own can code one frame for ever where a voice begins after silence", () => {
  const r = runParams({ video: two("coder.mp4", { begins: 1 }), for: "180x180", out: outDir("sounds-coder") }, { env: { ...process.env, REFRAMEKIT_DEBUG: "1" } });
  assert.equal(r.status, 0, r.stderr);
  const written = r.stderr.split("\n").filter((line) => line.includes(" -c:a aac "));
  assert.ok(written.length > 0, r.stderr.slice(0, 2000));
  for (const line of written) assert.ok(line.includes(" -c:a aac -aac_coder twoloop -b:a "), line);
});

test("a meter that fails takes the loudness out of the note and stops no run", { skip: process.platform === "win32" ? "a shell script stands in for ffmpeg" : false }, () => {
  const real = String(spawnSync("sh", ["-c", "command -v ffmpeg"]).stdout).trim();
  const stand = path.join(dir, "no-meter.sh");
  fs.writeFileSync(stand, `#!/bin/sh\ncase "$*" in *pad_dur=0.1,ebur128=framelog*) echo "no meter" >&2; exit 1;; esac\nexec "${real}" "$@"\n`);
  fs.chmodSync(stand, 0o755);
  const out = outDir("sounds-no-meter");
  const r = runParams({ video: two("unmeasured.mp4"), for: "180x180", out, json: true }, { env: { ...process.env, FFMPEG_PATH: stand } });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(JSON.parse(r.stdout).notes.some((note) => note.includes("both play together: 1 (stereo) and 2 (mono).")), r.stdout.slice(0, 2000));
  both(path.join(out, "180x180.mp4"));
});

test("a track this ffmpeg does not read, as an iPhone's second one, is not counted, and is refused where it is asked for", () => {
  // One of a form ffmpeg has no name for, and one it names and has no decoder for,
  // which is MPEG-H here, as every ffmpeg names that.
  for (const [name, form, more] of [["phone.mov", "zqzq", { together: false }], ["named.mov", "mhm1", {}]]) {
    const video = two(name, more);
    const bytes = fs.readFileSync(video);
    const second = bytes.lastIndexOf("stsd");
    for (const [old, put] of [["mp4a", form], ["esds", "zqzq"]]) for (let at = bytes.indexOf(old, second); at >= 0; at = bytes.indexOf(old, at + 4)) bytes.write(put, at, "latin1");
    fs.writeFileSync(video, bytes);
    const { file, notes, report } = run(video);
    alone(file, SYSTEM, VOICE);
    assert.deepEqual(notes, []);
    assert.deepEqual(report.source.sound.tracks, [1]);
    const r = runParams({ video, for: "180x180", out: outDir(`sounds-${name}-2`), "sound-tracks": 2 });
    assert.equal(r.status, 1, r.stdout);
    assert.ok(r.stderr.includes(`--sound-tracks asks for 2, which this ffmpeg does not read in ${video}`), r.stderr);
  }
});

test("a track of a form ffmpeg reads is heard where its sound begins behind more of the picture than ffprobe looks at", () => {
  const video = path.join(outDir("sounds-late-dts"), "late.mp4");
  fs.mkdirSync(path.dirname(video), { recursive: true });
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=640x640:r=30:d=4,noise=alls=80:allf=t:all_seed=5", "-f", "lavfi", "-i", "sine=f=300:r=48000:d=4", "-itsoffset", "3", "-f", "lavfi", "-i", "sine=f=1000:r=48000:d=1", "-map", "0", "-map", "1", "-map", "2", "-c:v", "libx264", "-preset", "ultrafast", "-qp", "8", "-pix_fmt", "yuv420p", "-c:a:0", "aac", "-c:a:1", "dca", "-strict", "-2", "-disposition:a", "default", video]);
  const { sounds, heard } = require("../skills/reframekit/scripts/lib/ffmpeg").probe(video);
  assert.equal(sounds[1].samples, null, "ffprobe says how the samples of the late track come");
  assert.deepEqual([sounds.map(({ codec }) => codec), heard.map(({ track }) => track)], [["aac", "dts"], [1, 2]]);
  // ffmpeg 4.4 writes DTS into an MP4 as two channels, whatever it has.
  assert.match(run(video).notes[0], /both play together: 1 \(mono, -\d+\.\d LUFS\) and 2 \((?:mono|stereo), -\d+\.\d LUFS\)/);
});

test("a track that is off, or that stands for another one, is left out, and --sound-tracks takes any of them", () => {
  for (const [name, more] of [["off.mp4", { on: [true, false] }], ["instead.mov", { together: false }]]) {
    const video = two(name, more);
    const plain = run(video);
    alone(plain.file, SYSTEM, VOICE);
    assert.deepEqual(plain.notes, ["The video has 2 sound tracks, and the files have one of them, 1 (stereo). For another give its number, as --sound-tracks 2, or --sound-tracks 1,2 for two as one."]);
    const second = run(video, { "sound-tracks": 2 }, `${name}-2`);
    alone(second.file, VOICE, SYSTEM);
    assert.deepEqual(second.notes, ["The files have the video's sound track 2 (mono), as --sound-tracks says."]);
    assert.deepEqual(second.report.source.sound, { codec: "aac", sampleRate: 44100, channels: 1, tracks: [2], of: 2 });
    const asked = run(video, { "sound-tracks": [2, 1] }, `${name}-12`);
    both(asked.file);
    assert.match(asked.notes[0], /^The files have the video's sound tracks 1 \(stereo, -\d+\.\d LUFS\) and 2 \(mono, -\d+\.\d LUFS\) as one, as --sound-tracks says\.$/);
  }
  // The second alone is on.
  const video = two("second-on.mp4", { on: [false, true] });
  const { file, notes } = run(video);
  alone(file, VOICE, SYSTEM);
  assert.match(notes[0], /the files have one of them, 2 \(mono\)\. For another give its number, as --sound-tracks 1,/);
});

test("of a part each track is in its place, and one that begins later or goes on past the picture is heard there", () => {
  const { file } = run(two("later.mp4", { begins: 2, lasts: 4 }), { from: 1, to: 3.5 }, "part");
  assert.ok(db(level(file, SYSTEM, 0.2, 0.9) / level(file, VOICE, 0.2, 0.9)) > 30, "the voice is there before it begins");
  both(file, 1.2, 2.3);
  // The picture of this one ends at 4 s, and the voice at 6.
  const long = run(path.join(dir, "later.mp4"), {}, "later-whole");
  assert.ok(Math.abs(long.report.files[0].seconds - 6) < 0.1, String(long.report.files[0].seconds));
  assert.ok(long.report.notes.some((note) => /^The picture of later\.mp4 ends at 4\.0\d s and its sound at 6\.\d\d s/.test(note)), long.report.notes.join("\n"));
  assert.ok(level(long.file, VOICE, 4.3, 5.5) > 10 * level(long.file, SYSTEM, 4.3, 5.5));
  // A part of what the voice has to itself, over the picture's last frame.
  const after = run(path.join(dir, "later.mp4"), { from: 4.4, to: 5.6 }, "later-after");
  assert.ok(Math.abs(after.report.files[0].seconds - 1.2) < 0.1, String(after.report.files[0].seconds));
  assert.ok(level(after.file, VOICE, 0.2, 1) > 0.1, String(level(after.file, VOICE, 0.2, 1)));
  // And a voice that begins half a second before the picture and the other.
  const before = run(two("before.mp4", { late: 0.5 }));
  assert.ok(Math.abs(before.report.files[0].seconds - 4.5) < 0.1, String(before.report.files[0].seconds));
  assert.ok(db(level(before.file, VOICE, 0.05, 0.45) / level(before.file, SYSTEM, 0.05, 0.4)) > 30);
  both(before.file, 0.7, 3.3);
});

test("a file that says nothing of its tracks gives the first, and both where --sound-tracks asks, also one that is read from a copy", () => {
  const video = two("two.mkv");
  alone(run(video).file, SYSTEM, VOICE);
  both(run(video, { "sound-tracks": "1,2" }, "mkv-both").file);
  const stream = path.join(dir, "two.ts");
  ffmpeg(["-i", video, "-map", "0", "-c", "copy", stream]);
  alone(run(stream).file, SYSTEM, VOICE);
  const copied = run(stream, { "sound-tracks": "1, 2" }, "ts-both");
  both(copied.file);
  assert.deepEqual(copied.report.source.sound.tracks, [1, 2]);
  const other = run(stream, { "sound-tracks": "2" }, "ts-second");
  alone(other.file, VOICE, SYSTEM);
  assert.deepEqual(other.report.source.sound, { codec: "aac", sampleRate: 44100, channels: 1, tracks: [2], of: 2 });
  // One that states no length either, as a recording that broke off.
  const broken = path.join(dir, "live.mkv");
  ffmpeg(["-i", video, "-map", "0", "-c", "copy", "-live", "1", broken]);
  both(run(broken, { "sound-tracks": "1,2" }, "mkv-live").file);
});

test("a hole in one of two tracks heard together is no gap in the sound", () => {
  const stream = path.join(dir, "hole.ts");
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=10:d=4", "-f", "lavfi", "-i", "sine=f=300:r=48000:d=2.5,asetpts='PTS+gte(T,1)*1.5/TB'", "-f", "lavfi", "-i", "sine=f=1000:r=48000:d=4", "-map", "0:v", "-map", "1:a", "-map", "2:a", ...ENCODE, "-c:a", "aac", stream]);
  const gaps = (more, name) => run(stream, more, name).report.notes.filter((note) => /has no sound/.test(note));
  assert.equal(gaps({}, "hole-first").length, 1);
  assert.deepEqual(gaps({ "sound-tracks": "1,2" }, "hole-both"), []);
});

test("a track that holds nothing is said to, and the others are in the files", () => {
  const video = path.join(dir, "hollow.mkv");
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=10:d=4", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo,atrim=end_sample=0", "-f", "lavfi", "-i", "sine=f=1000:r=44100:d=4", "-map", "0:v", "-map", "1:a", "-map", "2:a", ...ENCODE, "-c:a", "aac", video]);
  const { file, notes, report } = run(video, { "sound-tracks": "1,2" });
  assert.ok(level(file, VOICE) > 0.1, String(level(file, VOICE)));
  assert.deepEqual(notes, ["Sound track 1 of the video holds nothing.", "The files have the video's sound track 2 (mono), as --sound-tracks says."]);
  assert.deepEqual(report.source.sound.tracks, [2]);
  // An MP4 as a recorder leaves it that opened both and got the voice alone.
  const recorded = path.join(dir, "hollow.mp4");
  ffmpeg(["-i", video, "-map", "0", "-c", "copy", "-disposition:a", "default", "-movflags", "+empty_moov+frag_keyframe", recorded]);
  const by = run(recorded, {}, "hollow-mp4");
  assert.ok(level(by.file, VOICE) > 0.1);
  assert.deepEqual(by.notes, ["Sound track 1 of the video holds nothing.", "The video has 2 sound tracks, and the files have one of them, 2 (mono)."]);
});

test("a plan says which tracks the files will have, and the parameters that render it name them", () => {
  const video = two("planned.mp4");
  const plan = runParams({ video, for: "180x180", plan: true, "sound-tracks": "2", out: outDir("sounds-plan") });
  assert.equal(plan.status, 0, plan.stderr);
  assert.match(plan.stdout, /The files have the video's sound track 2 \(mono\), as --sound-tracks says\./);
  assert.match(plan.stdout, /"sound-tracks": "2"/);
  const plain = runParams({ video, for: "180x180", plan: true, out: outDir("sounds-plan-both") });
  assert.match(plain.stdout, /both play together: 1 \(stereo\) and 2 \(mono\)\. /);
  assert.ok(!plain.stdout.includes('"sound-tracks"'));
});

test("--sound-tracks is refused where it names no track the video has, and for a GIF", () => {
  const video = two("few.mp4");
  const mute = path.join(dir, "mute.mp4");
  ffmpeg(["-i", video, "-map", "0:v", "-c", "copy", mute]);
  // A call that is wrong in itself ends with 2, and one that does not fit the video with 1.
  const refused = (params, words, status = 2) => {
    const r = runParams({ video, for: "180x180", out: outDir("sounds-refused"), ...params });
    assert.equal(r.status, status, r.stdout + r.stderr);
    assert.ok(r.stderr.includes(words), r.stderr);
  };
  const usage = "--sound-tracks takes the numbers of the video's sound tracks, counted from 1, such as 2 or 1,2";
  for (const given of ["mic", "0", 0, 1.5, "1-2", "1,,2", [], ["1", null], true, { a: 1 }, 100]) refused({ "sound-tracks": given }, usage);
  refused({ "sound-tracks": 3 }, `--sound-tracks asks for 3, and ${video} has 2 sound tracks`, 1);
  refused({ "sound-tracks": "1,3,4" }, "--sound-tracks asks for 3 and 4, and ", 1);
  refused({ "sound-tracks": 1, video: mute }, `--sound-tracks asks for 1, and ${mute} has no sound track`, 1);
  refused({ "sound-tracks": 1, for: "readme" }, "--sound-tracks is not for the GIF --for readme makes: it has no sound");
});

test("a check warns of a file with two tracks that play together", () => {
  const rows = (video) => {
    const r = runParams({ command: "check", target: video, for: "180x180", out: outDir(`sounds-check-${path.basename(video)}`), json: true });
    return JSON.parse(r.stdout).results[0].checks.filter((c) => c.name === "sound tracks").map((c) => `${c.status}: ${c.found}`);
  };
  assert.deepEqual(rows(two("sent.mp4")), ["warn: 2 that play together, of which a place may take the first alone"]);
  assert.deepEqual(rows(two("sent-off.mp4", { on: [true, false] })), []);
});
