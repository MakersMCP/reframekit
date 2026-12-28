"use strict";

// things.js: whether the camera stands still, the empty picture of a shot,
// and what stands out of it at one second, against drawn videos in which the
// place and the size of everything are known (drawn.js).

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { spawn, spawnSync } = require("node:child_process");
const { probe, readableCopy } = require("../skills/reframekit/scripts/lib/ffmpeg");
const { emptyPicture, thingsAt, sampled, readFrames, readFrame, placed, sizeAt } = require("../skills/reframekit/scripts/lib/things");
const { follow } = require("../skills/reframekit/scripts/lib/track");
const { dir, film, way, walks, sceneOf, ARM } = require("./drawn");
const { CLI, ffmpeg, knows, cli, runParams, outDir } = require("./helpers");

const grass = { kind: "grass", seed: 4 };
const wide = { kind: "street", seed: 6, width: 1100, height: 520 };
const VFR = knows("-fps_mode") ? ["-fps_mode", "vfr"] : ["-vsync", "vfr"];

// How far a thing found is from the truth, in pixels of its middle and as a
// share of its width and its height.
const against = (found, box) => ({ middle: Math.hypot(found.x - box.x, found.y - box.y), width: found.w / box.w, height: found.h / box.h });

test("what moves in front of a still camera is found where it is at that second, the largest first and without its shadow; what never moves is not", async () => {
  const file = path.join(dir, "three.mp4");
  const shot = await film(file, {
    width: 640, height: 360, seconds: 4, ground: grass,
    things: [
      { kind: "pack", at: () => ({ x: 560, y: 90, size: 80 }) },
      walks(way(90, 100, [[4, 60]]), 84, "blue", { shadow: true }),
      walks(way(520, 230, [[4, -70]]), 150, "red", { shadow: true }),
      { kind: "ball", at: (t) => ({ x: 330 + 50 * t, y: 300, size: 26 }) },
    ],
  });
  const scene = await sceneOf(file);
  const { still, things } = await thingsAt(scene, 3);
  assert.equal(still, true);
  assert.equal(things.length, 3, JSON.stringify(things));
  for (const [k, thing] of [[0, 2], [1, 1], [2, 3]]) {
    const { middle, width, height } = against(things[k], shot.box(75, thing));
    assert.ok(middle <= 4 && Math.abs(width - 1) <= (ARM ? 0.15 : 0.1) && Math.abs(height - 1) <= 0.1, `${JSON.stringify(things[k])} where ${JSON.stringify(shot.box(75, thing))} is`);
    assert.ok(Object.values(things[k]).every(Number.isInteger));
  }
  // Nothing outside of the picture within black bars counts, and a second
  // past the last frame is that frame's.
  // A Mac's own chip leaves a speck of the shadow standing.
  const { things: all } = await thingsAt({ ...scene, picture: { x: 0, y: 180, w: 640, h: 180 } }, 60);
  const inside = all.filter((q) => !ARM || Math.max(q.w, q.h) > 10);
  assert.equal(inside.length, 2, JSON.stringify(inside));
  assert.ok(inside.every((q) => q.y - q.h / 2 >= 179));
  assert.ok(against(inside[1], shot.box(99, 3)).middle <= 3);
  assert.deepEqual(fs.readdirSync(scene.work), [], "no notes are left in the run's folder");
});

test("what stood in one place for most of the shot leaves no ghost there once it has gone, and is itself found where it stood", async () => {
  const file = path.join(dir, "stood.mp4");
  const shot = await film(file, { width: 640, height: 360, seconds: 5, ground: grass, things: [walks(way(300, 180, [[3.3, 0], [5, 150]]), 130), walks(way(80, 300, [[5, 30]]), 60, "blue")] });
  const scene = await sceneOf(file);
  const gone = (await thingsAt(scene, 4.8)).things;
  assert.equal(gone.length, 2, JSON.stringify(gone));
  assert.ok(against(gone[0], shot.box(120)).middle <= 5);
  const stood = (await thingsAt(scene, 1)).things;
  assert.equal(stood.length, 2, JSON.stringify(stood));
  const { middle, width, height } = against(stood[0], shot.box(25));
  assert.ok(middle <= 5 && Math.abs(width - 1) <= 0.15 && Math.abs(height - 1) <= 0.1, JSON.stringify(stood[0]));
});

test("someone in dark clothes in front of a gray street is found whole, though a shadow is darker in the same color too", async () => {
  const file = path.join(dir, "dark.mp4");
  const shot = await film(file, { width: 640, height: 360, seconds: 4, ground: { kind: "street", seed: 2 }, things: [walks(way(120, 220, [[4, 85]]), 130, "dark", { shadow: true })] });
  const scene = await sceneOf(file);
  for (const at of [0.4, 1.6, 2.8]) {
    const { things } = await thingsAt(scene, at);
    assert.equal(things.length, 1, JSON.stringify(things));
    const { middle, width, height } = against(things[0], shot.box(Math.round(at * 25)));
    assert.ok(middle <= 5 && Math.abs(width - 1) <= 0.2 && Math.abs(height - 1) <= 0.1, `at ${at}: ${JSON.stringify({ middle, width, height })}`);
  }
});

test("a camera is told to stand still in front of a crowd and under light that changes, and to move in a slow pan, a slow zoom and a hand's shake, where there is nothing to list", async () => {
  const crowd = Array.from({ length: 9 }, (_, i) => walks(way(40 + 62 * i, 100 + 26 * (i % 5), [[3, (i % 2 ? -1 : 1) * (30 + 9 * i)]]), 120, ["blue", "red", "dark", "white"][i % 4]));
  const drawn = [
    ["crowd", true, { ground: grass, things: crowd }],
    ["light", true, { ground: wide, light: (t) => 1 + 0.3 * Math.sin(2 * t), things: [walks(way(80, 200, [[3, 90]]), 110)] }],
    ["pan", false, { ground: wide, camera: (t) => ({ x: 400 + 14 * t, y: 260, zoom: 1 }) }],
    ["zoom", false, { ground: wide, camera: (t) => ({ x: 500, y: 260, zoom: 1.1 + 0.05 * t }) }],
    ["hand", false, { ground: wide, camera: (t) => ({ x: 500 + 5 * Math.sin(9 * t), y: 260 + 4 * Math.sin(13 * t + 1), zoom: 1 }), things: [walks(way(450, 280, [[3, 40]]), 110)] }],
  ];
  for (const [name, still, scene] of drawn) {
    const file = path.join(dir, `${name}.mp4`);
    await film(file, { width: 640, height: 360, fps: 15, seconds: 3, ...scene });
    const said = [];
    const found = await thingsAt(await sceneOf(file, { log: (text) => said.push(text) }), 1.5);
    assert.equal(found.still, still, `${name}: ${said}`);
    if (!still) assert.deepEqual(found.things, [], name);
    assert.match(said[0], still ? /^Shot 1: the camera stands still, \d+% / : /^Shot 1: the camera moves, \d+% /);
  }
});

// A speaker: somebody who sways in one place for the whole shot, with a
// pattern on the shirt when it is said to have one.
const speaker = (x, dx, look, pattern = false) => {
  const at = (t) => x + 13 * Math.sin(1.6 * t + dx);
  const dot = (u, v) => ({ kind: "ball", at: (t) => ({ x: at(t) + u, y: 170 + v, size: 9, turn: 1 }) });
  return [{ kind: "walker", at: (t) => ({ x: at(t), y: 200, size: 270, step: 0.4 * Math.sin(3 * t + dx), side: 1, look }) }, ...(pattern ? [-14, 0, 14].flatMap((u) => [-26, -8, 10].map((v) => dot(u, v))) : [])];
};
const wall = { kind: "even", seed: 3 };

test("in front of a plain wall or an even lawn the camera stands still, and who sways there for the whole shot, stops or walks by is one thing with one outline", async () => {
  const board = { kind: "pack", at: () => ({ x: 560, y: 120, size: 130 }) };
  const scenes = {
    speaker: [{ ground: wall, things: speaker(300, 0, "red") }, [0]],
    pattern: [{ ground: wall, things: speaker(300, 0, "blue", true) }, [0]],
    two: [{ ground: wall, things: [...speaker(170, 0, "red"), ...speaker(470, 1, "blue")] }, [0, 1]],
    board: [{ ground: wall, things: [board, ...speaker(260, 0, "red")] }, [1]],
    lawn: [{ ground: { ...wall, tone: [72, 124, 62] }, things: [walks(way(120, 150, [[1, 130], [4, 0]]), 95, "red"), walks(way(560, 250, [[4, -80]]), 100, "white")] }, [1, 0]],
  };
  for (const [name, [scene, wanted]] of Object.entries(scenes)) {
    const file = path.join(dir, `${name}.mp4`);
    const shot = await film(file, { width: 640, height: 360, seconds: 4, ...scene });
    const { still, things } = await thingsAt(await sceneOf(file), 1.6);
    assert.equal(still, true, name);
    assert.equal(things.length, wanted.length, `${name}: ${JSON.stringify(things)}`);
    for (const thing of wanted) {
      const box = shot.box(40, thing);
      const { middle, width, height } = things.map((found) => against(found, box)).sort((a, b) => a.middle - b.middle)[0];
      assert.ok(middle <= 6 && Math.abs(width - 1) <= 0.12 && Math.abs(height - 1) <= 0.1, `${name}: ${JSON.stringify(things)} where ${JSON.stringify(box)} is`);
    }
  }
});

test("on plain ground a board, a post or somebody who stands there has no number when others walk past in front, fast, slowly or with a stop, one after the other, and a point on it says that its outline was guessed", async () => {
  const lawn = { ...wall, tone: [72, 124, 62] };
  const board = { kind: "pack", at: () => ({ x: 330, y: 200, size: 90 }) };
  const post = { kind: "post", at: () => ({ x: 330, y: 200, size: 120, width: 16, color: [240, 240, 240] }) };
  const stands = { kind: "walker", at: () => ({ x: 330, y: 180, size: 110, step: 0.4, side: 1, look: "blue" }) };
  const past = walks(way(60, 200, [[5, 115]]), 190, "red");
  const scenes = {
    boardpassed: [wall, [board, past], 1],
    postpassed: [lawn, [post, past], 1],
    standpassed: [lawn, [stands, past], 1],
    slowly: [wall, [board, walks(way(230, 200, [[5, 40]]), 190, "red")], 1],
    stops: [wall, [board, walks(way(120, 200, [[1.5, 130], [3.2, 0], [5, 130]]), 190, "white")], 1],
    // Who sways beside it is taken out of the empty picture all the same.
    beside: [wall, [board, ...speaker(500, 0, "blue"), past], 2],
  };
  for (const [name, [ground, things, moving]] of Object.entries(scenes)) {
    const file = path.join(dir, `${name}.mp4`);
    const shot = await film(file, { width: 640, height: 360, seconds: 5, ground, things });
    const scene = await sceneOf(file);
    for (const at of [0.8, 4.6]) {
      const found = (await thingsAt(scene, at)).things;
      assert.equal(found.length, moving, `${name} at ${at}: ${JSON.stringify(found)}`);
      for (let k = 1; k <= moving; k++) {
        const box = shot.box(Math.round(at * 25), k);
        assert.ok(found.some((q) => against(q, box).middle <= 6 && Math.abs(q.h / box.h - 1) <= 0.1), `${name} at ${at}: ${JSON.stringify(found)} where ${JSON.stringify(box)} is`);
      }
    }
    if (name.endsWith("passed")) {
      const { outlines } = await follow(scene, [{ i: 1, at: 1, x: 330, y: 200, w: null, h: null, hold: false }]);
      assert.equal(outlines[0].how, "guess", `${name}: ${JSON.stringify(outlines)}`);
    }
  }
});

test("twelve things are listed at most, and how many smaller ones are not", async () => {
  const file = path.join(dir, "many.mp4");
  await film(file, { width: 640, height: 360, seconds: 3, fps: 12, ground: grass, things: Array.from({ length: 15 }, (_, i) => ({ kind: "ball", at: (t) => ({ x: 50 + 130 * (i % 5) + 20 * t, y: 70 + 110 * Math.floor(i / 5) + 14 * t, size: 24 + 2 * i }) })) });
  const { things, more } = await thingsAt(await sceneOf(file), 1.5);
  assert.deepEqual([things.length, more], [12, 3]);
  things.reduce((a, b) => (assert.ok(a.w * a.h >= b.w * b.h * 0.9), b));
});

test("frames come each once, with the second they are shown at, from a video whose rate varies, one whose times start late, one of 12 frames a second, one of one a second and two AVIs of 30, whose clock ticks once a frame, in part or whole, full size or smaller", async () => {
  const scene = { width: 320, height: 180, seconds: 3, ground: grass, things: [{ kind: "ball", at: (t) => ({ x: 30 + 80 * t, y: 90, size: 40 }) }] };
  const files = [["ticks.avi", [], 30], ["old.avi", ["-c:v", "mpeg4", "-q:v", "3"], 30], ["varies.mp4", ["-vf", "setpts='(N+floor(N/7)*4+0.3*mod(N,3))/25/TB'", ...VFR]], ["late.mkv", ["-output_ts_offset", "7"]], ["late.ts", ["-output_ts_offset", "7", "-f", "mpegts"]], ["twelve.mp4", ["-vf", "setpts=25/12*PTS", "-r", "12"]], ["slides.mp4", ["-vf", "setpts=25*PTS", "-r", "1"]]];
  for (const [name, how, fps = 25] of files) {
    const file = path.join(dir, name);
    const shot = await film(file, { ...scene, fps }, how);
    // A run reads an MPEG-TS from a copy with an index.
    const s = await sceneOf(file, name.endsWith(".ts") ? { info: await readableCopy(probe(file), fs.mkdtempSync(path.join(dir, "copy-"))) } : {});
    assert.equal(s.times.length, shot.count, name);
    // The ball's middle comes from where the picture is not the ground's green.
    const ball = ({ v, w, h, left, fx }) => {
      let [sum, n] = [0, 0];
      for (let y = 0; y < h / 2; y++) for (let x = 0; x < w / 2; x++) if (v[(y * w) / 2 + x] > 150) [sum, n] = [sum + x, n + 1];
      return left + (((sum / n) * 2 + 1) * fx);
    };
    for (const [part, k] of [[{ x: 0, y: 0, w: 320, h: 180 }, 1], [{ x: 0, y: 0, w: 320, h: 180 }, 2], [{ x: 0, y: 40, w: 300, h: 100 }, 1]]) {
      const [from, to] = [(s.times[9] + s.times[10]) / 2, (s.times[39] + s.times[40]) / 2];
      const seen = [];
      const seconds = await readFrames(s, { from, to, part, k }, (bytes, i) => seen.push([i, ball(placed(bytes, part, sizeAt(part, k)))]));
      assert.equal(seen.length, 30, name);
      seconds.forEach((t, i) => assert.ok(Math.abs(t - s.times[10 + i]) < 0.002, `${name}: frame ${10 + i} at ${t}, listed at ${s.times[10 + i]}`));
      seen.forEach(([i, x]) => assert.ok(Math.abs(x - shot.box(10 + i).x) < 6, `${name}: frame ${10 + i} shows the ball at ${x}, not ${shot.box(10 + i).x}`));
    }
    const one = await readFrame(s, s.times[50] - 0.002);
    assert.ok(Math.abs(ball(one) - shot.box(50).x) < 6);
    assert.equal(await readFrame(s, s.times[shot.count - 1] + 1), null);
  }
});

test("a second past 10,000 is as exact as the first, though ffmpeg before 7.0 prints six digits of one, also where the packets of a file state none", async () => {
  for (const [name, how] of [["hours.mp4", ["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p"]], ["hours.avi", ["-c:v", "mpeg4", "-bf", "2"]]]) {
    const file = path.join(dir, name);
    ffmpeg(["-f", "lavfi", "-i", "color=c=green:s=64x36:r=4/4001:d=12003", ...how, file]);
    const s = await sceneOf(file);
    const near = (list, from) => list.forEach((t, i) => assert.ok(Math.abs(t - (from + i) * 1000.25) < 0.001, `${name}: ${t} where ${(from + i) * 1000.25} is`));
    assert.ok(s.times.length >= 11, name);
    near([...s.times], Math.round(s.times[0] / 1000.25));
    const seconds = [...(await readFrames(s, { from: 9500, to: 11500 }))];
    assert.equal(seconds.length, 2, name);
    near(seconds, 10);
  }
});

test("the empty picture of a shot is made once for the pages and the follower, and again for the next shot", async () => {
  const file = path.join(dir, "stood.mp4");
  const scene = await sceneOf(file, { shot: { n: 1, start: 0, end: 2 } });
  const first = await emptyPicture(scene);
  assert.equal(await emptyPicture(scene), first);
  const next = await emptyPicture({ ...scene, shot: { n: 2, start: 2, end: 4 } });
  assert.notEqual(next, first);
  assert.equal(first.times.length, 15);
  assert.ok(first.times.every((t, i) => t > (first.times[i - 1] || 0) && t < 2));
  assert.ok(next.times.every((t) => t > 2 && t < 4));
});

// ─── the readings of a long shot ───────────────────────────────────────────

// A video of 60 s, 10 frames a second, with a square that moves and some
// grain, and key frames where `how` puts them.
const ONE_KEY = ["-g", "100000", "-keyint_min", "100000", "-sc_threshold", "0"];
const X264 = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p"];
function long(name, how, { size = "160x90", rate = 10, seconds = 60, shown = "null" } = {}) {
  const file = path.join(dir, name);
  if (!fs.existsSync(file)) ffmpeg(["-f", "lavfi", "-i", `color=c=0x406080:s=${size}:r=${rate}:d=${seconds}`, "-f", "lavfi", "-i", `color=c=white:s=20x30:r=${rate}:d=${seconds}`, "-filter_complex", `[0]noise=alls=4:allf=t:all_seed=5[g];[g][1]overlay=x='60+50*sin(t/3)':y='30+20*cos(t/2)',${shown}[v]`, "-map", "[v]", ...how, file]);
  return file;
}
const one = () => long("one-key.mp4", [...X264, ...ONE_KEY]);
const each = () => long("key-a-second.mp4", [...X264, "-bf", "0", "-g", "10", "-keyint_min", "10", "-sc_threshold", "0"]);

// The seconds of the 15 samples of a shot.
const samplesOf = ({ start, end }) => Array.from({ length: 15 }, (_, i) => start + ((i + 0.5) * (end - start)) / 15);

// The system's ffmpeg and ffprobe, but each start is written down first: the
// arguments, one line a run, in `log`. `act` is shell put before the start.
function standIns(name, { ffmpeg: act = "", ffprobe: look = "" } = {}) {
  const bin = path.join(dir, `bin-${name}`);
  fs.mkdirSync(bin);
  const log = path.join(bin, "log");
  fs.writeFileSync(log, "");
  for (const [tool, own] of [["ffmpeg", act], ["ffprobe", look]]) {
    const real = spawnSync("sh", ["-c", `command -v "\${${tool.toUpperCase()}_PATH:-${tool}}"`], { encoding: "utf8" }).stdout.trim();
    fs.writeFileSync(path.join(bin, tool), `#!/bin/sh\nLOG="${log}"\nREAL="${real}"\nprintf '%s\\n' "${tool} $*" >> "$LOG"\n${own}\nexec "$REAL" "$@"\n`, { mode: 0o755 });
  }
  const runs = () => fs.readFileSync(log, "utf8").trim().split("\n");
  return {
    env: { FFMPEG_PATH: path.join(bin, "ffmpeg"), FFPROBE_PATH: path.join(bin, "ffprobe") },
    runs,
    // The readings of pictures things.js starts, by the second each starts
    // at; 0 is the video's start.
    readings: () => runs().filter((line) => /^ffmpeg .* -threads 2 .*format=yuv420p.* pipe:1$/.test(line)).map((line) => Number((/ -ss ([\d.]+) /.exec(line) || [0, 0])[1])).sort((a, b) => a - b),
    listings: () => runs().filter((line) => /^ffprobe .*packet=pts/.test(line)).length,
  };
}
// Does `work` in this process with those in the place of the system's.
async function through(tools, work) {
  const before = Object.fromEntries(Object.keys(tools.env).map((key) => [key, process.env[key]]));
  Object.assign(process.env, tools.env);
  try {
    return await work();
  } finally {
    for (const [key, was] of Object.entries(before)) if (was === undefined) delete process.env[key]; else process.env[key] = was;
  }
}
const posix = { skip: process.platform === "win32" };
const planOf = (file, name, tools, more = []) => cli([file, "--for", "180x320", "--plan", ...more, "--out", outDir(name)], { env: { ...process.env, ...tools.env } });
const near = (list, wanted, what) => assert.ok(list.length === wanted.length && list.every((t, i) => Math.abs(t - wanted[i]) < 0.02), `${what}: ${list} where ${wanted} are`);

test("a plan reads the samples of a long shot in one go where no key frame lies between them, and starts again only at a sample with one before it", posix, () => {
  // The shot is all of the video, so its samples are at 2 s and every 4 s
  // on. Its look page takes one more frame, that of 30 s.
  const at = samplesOf({ start: 0, end: 60 });
  const some = long("some-keys.mp4", [...X264, "-g", "100000", "-sc_threshold", "0", "-force_key_frames", "20,40.5"]);
  for (const [name, file, wanted] of [["one", one(), [at[0]]], ["each", each(), at], ["some", some, [at[0], at[5], at[10]]]]) {
    const tools = standIns(`plan-${name}`);
    const r = planOf(file, `plan-${name}`, tools);
    assert.equal(r.status, 0, r.stderr);
    near(tools.readings(), [...wanted, 30].sort((a, b) => a - b), name);
    assert.equal(tools.listings(), 1, name);
  }
});

test("the packets of a video are listed once at most: not at all for a plan whose shots are 20 s and shorter, and once where focus, the samples and the look pages all need them", posix, () => {
  const short = standIns("list-short");
  assert.equal(planOf(one(), "list-short", short, ["--cuts", "20,40"]).status, 0);
  assert.equal(short.listings(), 0);
  const focus = standIns("list-focus");
  const params = { video: one(), for: "180x320", plan: true, cuts: "30", focus: { at: 40, x: 96, y: 53, w: 20, h: 30 }, out: outDir("list-focus") };
  const r = runParams(params, { env: { ...process.env, ...focus.env } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(focus.listings(), 1);
});

test("the samples read in one go are byte for byte the frames each had by itself, and so are their seconds: with one key frame, one a second, B-frames and open groups, a start that is not 0, frames that last longer than two samples are apart, a picture that ends before its shot, one cut out of a longer video without encoding it again, an AVI, and a copy of an MPEG-TS", async () => {
  // Its one key frame lies before the cut, so 6.5 s before the first frame
  // that is shown.
  const cut = path.join(dir, "cut.mp4");
  ffmpeg(["-ss", "6.5", "-i", one(), "-c", "copy", cut]);
  const files = [
    ["one", one(), 1],
    ["each", each(), 15],
    ["bframes", long("bframes.mp4", [...X264, "-bf", "3", "-b_strategy", "0", "-g", "130", "-sc_threshold", "0", "-x264-params", "open-gop=1"]), 5],
    ["late", long("late-key.mkv", [...X264, ...ONE_KEY, "-output_ts_offset", "7"]), 1, { shot: { n: 1, start: 0, end: 60 } }],
    ["slow", long("slow.mp4", [...X264, ...ONE_KEY], { shown: "fps=1/9" }), 1],
    ["ends", one(), 1, { shot: { n: 1, start: 10, end: 90 } }],
    ["middle", one(), 1, { shot: { n: 2, start: 31.23, end: 55.71 } }],
    ["cut", cut, 1],
    // Its packets state no time, so its key frames are not known.
    ["avi", long("b.avi", ["-c:v", "mpeg4", "-q:v", "3", "-bf", "2", "-g", "300"]), 15],
    ["ts", long("one.ts", [...X264, ...ONE_KEY, "-output_ts_offset", "7", "-f", "mpegts"]), 1],
  ];
  for (const [name, file, count, more = {}] of files) {
    if (name === "ts") more.info = await readableCopy(probe(file), fs.mkdtempSync(path.join(dir, "copy-")));
    const scene = await sceneOf(file, more);
    const tools = standIns(`bytes-${name}`);
    const { k, list } = process.platform === "win32" ? await sampled(scene) : await through(tools, () => sampled(scene));
    if (process.platform !== "win32") assert.equal(tools.readings().length, count, `${name}: ${tools.readings()}`);
    const own = [];
    for (const t of samplesOf(scene.shot)) {
      const picture = await readFrame(scene, t, { k });
      if (picture) own.push({ t, picture });
    }
    // The last frame of a slow one is shown at 54 s.
    assert.equal(own.length, { ends: 9, slow: 13 }[name] || 15, name);
    assert.deepEqual(list.map((s) => s.t), own.map((s) => s.t), name);
    for (const [i, { t, picture }] of own.entries()) for (const plane of ["y", "u", "v"]) assert.ok(Buffer.compare(list[i].picture[plane], picture[plane]) === 0, `${name}: ${plane} at ${t} s`);
    assert.deepEqual(fs.readdirSync(scene.work), [], "no notes are left in the run's folder");
  }
});

test("a picture that changes its size and its format between two samples of one reading gives each the frame it had by itself", async () => {
  const parts = [["320x180", "yuv420p"], ["240x136", "yuv444p"]].map(([size, format], i) => long(`part-${i}.mkv`, [...X264, "-pix_fmt", format, ...ONE_KEY], { size, seconds: 30 }));
  const list = path.join(dir, "parts.txt");
  fs.writeFileSync(list, parts.map((file) => `file '${file}'\n`).join(""));
  const file = path.join(dir, "sizes.mkv");
  ffmpeg(["-f", "concat", "-safe", "0", "-i", list, "-c", "copy", file]);
  // As if only the first key frame were known, so that one reading goes over
  // the change.
  const scene = await sceneOf(file, { keyTimes: async () => Float64Array.of(0) });
  const { k, list: got } = await sampled(scene);
  assert.equal(got.length, 15);
  for (const { t, picture } of got) {
    const own = await readFrame(scene, t, { k });
    for (const plane of ["y", "u", "v"]) assert.ok(Buffer.compare(picture[plane], own[plane]) === 0, `${plane} at ${t} s`);
  }
});

test("where the key frames cannot be told each sample is read by itself: no list, an empty one, and a list ffprobe crashes on", posix, async () => {
  for (const [name, keys] of [["none", null], ["unknown", async () => null], ["empty", async () => new Float64Array(0)]]) {
    const tools = standIns(`keys-${name}`);
    const scene = await sceneOf(one(), { keyTimes: keys });
    assert.equal((await through(tools, () => sampled(scene))).list.length, 15);
    assert.equal(tools.readings().length, 15, name);
  }
  const crash = standIns("keys-crash", { ffprobe: 'case "$*" in *packet=pts*) kill -SEGV $$;; esac' });
  const r = planOf(one(), "keys-crash", crash);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(crash.readings().length, 16);
  assert.equal(crash.listings(), 1);
});

test("four readings of samples go on at once at most, two of a picture over 8 megapixels, and once one fails no other starts and its failure is the one that is thrown", posix, async () => {
  const busy = 'D="$LOG.d"; mkdir -p "$D"; : > "$D/$$"; sleep 0.3; ls "$D" | wc -l >> "$LOG.n"; "$REAL" "$@"; s=$?; rm -f "$D/$$"; exit $s';
  const uhd = long("uhd.mp4", [...X264, "-preset", "ultrafast", "-g", "1"], { size: "3840x2160", rate: 1, seconds: 30 });
  for (const [name, file, most] of [["small", each(), 4], ["uhd", uhd, 2]]) {
    const scene = await sceneOf(file);
    const tools = standIns(`busy-${name}`, { ffmpeg: busy });
    await through(tools, () => sampled(scene));
    const counts = fs.readFileSync(path.join(dir, `bin-busy-${name}`, "log.n"), "utf8").trim().split("\n").map(Number);
    assert.equal(counts.length, 15, name);
    assert.equal(Math.max(...counts), most, `${name}: ${counts}`);
  }
  // Key frames at 20 and 40.5 s make three readings; the second one fails.
  const some = await sceneOf(long("some-keys.mp4", []));
  const fails = standIns("fails", { ffmpeg: 'case "$*" in *"-ss 22"*) echo "Cannot allocate memory" >&2; exit 1;; *"-ss 42"*|*"-ss 2."*) sleep 1;; esac' });
  await assert.rejects(through(fails, () => sampled(some)), /^Error: Taking the frames from 22\.00 to 38\.00 s of some-keys\.mp4: ffmpeg failed: Cannot allocate memory$/);
  const first = standIns("fails-first", { ffmpeg: "echo 'Cannot allocate memory' >&2; exit 1" });
  await assert.rejects(through(first, async () => sampled(await sceneOf(each()))), /^Error: Taking the frame at \d+\.00 s of key-a-second\.mp4: ffmpeg failed: Cannot allocate memory$/);
  assert.equal(first.readings().length, 4);
});

test("a run stopped by a signal in the one reading of a shot's samples ends at once with its ffmpeg, and leaves nothing", posix, async () => {
  const tools = standIns("stopped", { ffmpeg: 'case "$*" in *prev_selected_pts*) echo $$ > "$LOG.pid"; exec sleep 60;; esac' });
  const out = outDir("stopped");
  const child = spawn(process.execPath, [CLI, one(), "--for", "180x320", "--plan", "--out", out], { env: { ...process.env, ...tools.env }, stdio: "ignore" });
  const ended = new Promise((resolve) => child.on("close", (code, signal) => resolve(signal || code)));
  const pid = path.join(dir, "bin-stopped", "log.pid");
  for (let i = 0; i < 600 && !(fs.existsSync(pid) && fs.readFileSync(pid, "utf8").trim()); i++) await new Promise((resolve) => setTimeout(resolve, 50));
  assert.ok(fs.existsSync(pid), "the samples are read in one go");
  child.kill("SIGTERM");
  assert.equal(await ended, "SIGTERM");
  // It has gone once the system has taken in its end, a moment later.
  const there = () => {
    try {
      return process.kill(Number(fs.readFileSync(pid, "utf8")), 0);
    } catch {
      return false;
    }
  };
  for (let i = 0; i < 100 && there(); i++) await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(there(), false);
  assert.ok(!fs.existsSync(out));
});
