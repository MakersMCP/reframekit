"use strict";

// things.js: whether the camera stands still, the empty picture of a shot,
// and what stands out of it at one second, against drawn videos in which the
// place and the size of everything are known (drawn.js).

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { probe, readableCopy } = require("../skills/reframekit/scripts/lib/ffmpeg");
const { emptyPicture, thingsAt, readFrames, readFrame, placed, sizeAt } = require("../skills/reframekit/scripts/lib/things");
const { follow } = require("../skills/reframekit/scripts/lib/track");
const { dir, film, way, walks, sceneOf } = require("./drawn");
const { ffmpeg, knows } = require("./helpers");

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
    assert.ok(middle <= 4 && Math.abs(width - 1) <= 0.1 && Math.abs(height - 1) <= 0.1, `${JSON.stringify(things[k])} where ${JSON.stringify(shot.box(75, thing))} is`);
    assert.ok(Object.values(things[k]).every(Number.isInteger));
  }
  // Nothing outside of the picture within black bars counts, and a second
  // past the last frame is that frame's.
  const { things: inside } = await thingsAt({ ...scene, picture: { x: 0, y: 180, w: 640, h: 180 } }, 60);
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
