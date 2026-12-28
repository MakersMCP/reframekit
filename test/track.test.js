"use strict";

// track.js: what was pointed at, followed through drawn videos in which the
// place and the size of everything are known at every frame (drawn.js), and
// read with the ffmpeg on the machine as a run reads them. "Near" is within
// a quarter of the thing's size, or said not to be sure.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { probe, readableCopy } = require("../skills/reframekit/scripts/lib/ffmpeg");
const { looksFor, follow } = require("../skills/reframekit/scripts/lib/track");
const { dir, film, way, walks, sceneOf, ARM } = require("./drawn");
const { ffmpeg, knows } = require("./helpers");

const VFR = knows("-fps_mode") ? ["-fps_mode", "vfr"] : ["-vsync", "vfr"];
const grass = { width: 640, height: 360, seconds: 5, ground: { kind: "grass", seed: 2 } };
const street = { ...grass, ground: { kind: "street", seed: 3 } };
// A ground larger than the picture, for a camera that moves.
const wide = (kind, seed = 2) => ({ ...grass, ground: { kind, seed, width: 1500, height: 700 } });

const middle = ([x1, y1, x2, y2]) => [(x1 + x2) / 2, (y1 + y2) / 2];
const share = (list, those) => list.filter(those).length / list.length;

// The point that names a thing at a second, with its size as it was drawn or
// without one.
function pointAt(shot, at, { thing = 0, i = 1, sized = true } = {}) {
  const { x, y, w, h } = shot.box(Math.round(at * shot.fps), thing);
  return { i, at, x, y, w: sized ? w : null, h: sized ? h : null, hold: false };
}

// Follows points through a scene and holds what comes back to its promises:
// looks from the shot's first frame to its last, no two too far apart, every
// box in the picture, none said to be sure with nothing of it in there, and
// every state, join and doubt one there is.
async function followed(scene, points) {
  const r = await follow(scene, points);
  const { shot, picture: p, times, rate } = scene;
  const inside = times ? [...times].filter((t) => t > shot.start - 0.01 && t < shot.end - 0.01) : null;
  if (inside) {
    assert.ok(Math.abs(r.looks[0].t - inside[0]) < 0.002, `the first look is at ${r.looks[0].t}, the shot's first frame at ${inside[0]}`);
    assert.ok(Math.abs(r.looks[r.looks.length - 1].t - inside[inside.length - 1]) < 0.002);
  }
  r.looks.forEach(({ t, box: [x1, y1, x2, y2], point, state }, i) => {
    assert.ok(!i || (t > r.looks[i - 1].t && t - r.looks[i - 1].t <= 2 / rate + 1e-6), `looks at ${i && r.looks[i - 1].t} and ${t}`);
    assert.ok(x1 >= p.x - 1e-6 && y1 >= p.y - 1e-6 && x2 <= p.x + p.w + 1e-6 && y2 <= p.y + p.h + 1e-6 && x2 >= x1 && y2 >= y1, `a box ${[x1, y1, x2, y2]} outside of the picture`);
    assert.ok(points.some((q) => q.i === point) && ["sure", "unsure", "held"].includes(state));
    assert.ok(state !== "sure" || (x2 - x1 >= 1 && y2 - y1 >= 1), `sure at ${t} with a box of ${x2 - x1} by ${y2 - y1} pixels`);
  });
  assert.deepEqual(r.outlines.map((o) => o.point), points.map((q) => q.i));
  assert.deepEqual(r.joins.map((j) => j.point), points.slice(1).map((q) => q.i));
  for (const d of r.doubts) assert.ok(d.from >= shot.start - 1e-6 && d.to <= shot.end + 1e-6 && d.to > d.from && ["lost", "gone", "parted"].includes(d.why), JSON.stringify(d));
  return r;
}

// How far each look is from the thing as drawn, in sizes of it, with what it
// says. `frameOf` finds a look's frame where the rate is not constant.
function against(shot, r, thing = () => 0, frameOf = (t) => Math.round(t * shot.fps)) {
  return r.looks.map((look) => {
    const n = frameOf(look.t);
    const box = shot.box(n, thing(look));
    const [x, y] = middle(look.box);
    return { ...look, n, off: Math.hypot(x - box.x, y - box.y) / Math.sqrt(box.w * box.h), wide: (look.box[2] - look.box[0]) / box.w, high: (look.box[3] - look.box[1]) / box.h, seen: box.seen };
  });
}
// `most` looks may be off, none unless a test says so.
function near(looks, name, most = 0) {
  const far = looks.filter((q) => q.state === "sure" && q.seen > 0.6 && q.off > 0.25);
  assert.ok(far.length <= most, `${name}: ${far.length} looks of ${looks.length} say they are sure and are not near: ${far.slice(0, 4).map((q) => `${q.t.toFixed(2)} s, ${q.off.toFixed(2)} sizes off`).join("; ")}`);
}

// A film of a scene, followed from what is asked for of it. `how` is the
// encoder's: scenes that turn on a hair are kept as they were drawn (EXACT),
// so that they are the same with every version of it.
const EXACT = ["-qp", "0"];
async function filmed(name, scene, ask, more = {}, how = []) {
  const file = path.join(dir, `${name}.mp4`);
  const shot = await film(file, scene, how);
  const opened = await sceneOf(file, more);
  const points = ask(shot);
  return { shot, scene: opened, points, r: await followed(opened, points) };
}

test("a thing is looked for at every frame up to 30 a second, and in long videos less often, never under 10", () => {
  const table = [[17, 24, 24], [17, 60, 30], [200, 24, 24], [200, 60, 30], [600, 24, 10], [600, 60, 10], [400, 60, 15], [3600, 24, 10], [3600, 60, 10], [3600, 8, 8]];
  for (const [seconds, fps, looks] of table) assert.equal(looksFor(seconds, fps), looks, `${seconds} s at ${fps}`);
});

test("what walks, stops and turns back, sprints, or stands for long is near in every look, and not doubted for longer than 0.3 s", async () => {
  const scenes = {
    walk: { ...grass, things: [walks(way(100, 190, [[1.2, 90, 5], [2, 0], [3.6, 110, -8], [4.2, 0], [5, -60, 10]]), 115)] },
    sprint: { ...grass, things: [walks(way(70, 185, [[1.4, 300], [2.6, -330, 20], [4, 320, -20], [5, -200]]), 96)] },
    stop: { ...street, things: [walks(way(100, 230, [[1, 130], [4, 0], [5, 140]]), 120, "blue")] },
    line: { ...grass, ground: { ...grass.ground, lines: [[300, 0, 312, 360, 7, [236, 234, 230]], [420, 0, 380, 360, 16, [236, 234, 230]]] }, things: [walks(way(120, 190, [[5, 75]]), 120)] },
  };
  for (const [name, scene] of Object.entries(scenes)) {
    const { shot, r } = await filmed(name, scene, (s) => [pointAt(s, 0)]);
    const looks = against(shot, r);
    near(looks, name);
    assert.equal(r.still, true, name);
    assert.ok(looks.every((q) => q.off <= 0.25), `${name}: right all along, sure or not`);
    assert.ok(r.doubts.every((d) => d.to - d.from <= 0.3), `${name}: ${JSON.stringify(r.doubts)}`);
    assert.ok(share(looks, (q) => q.state === "sure") > 0.95, name);
  }
});

test("the size goes with a thing that comes nearer or goes away until it is three times or a third as large", async () => {
  const pack = (size) => ({ kind: "pack", at: (t) => ({ x: 150 + 60 * t, y: 170 + 5 * t, size: size(t) }) });
  const scenes = { nearer: { ...grass, things: [pack((t) => 55 * 3 ** (t / 5))] }, away: { ...street, things: [pack((t) => 165 * 3 ** (-t / 5))] } };
  for (const [name, scene] of Object.entries(scenes)) {
    const { shot, r } = await filmed(name, scene, (s) => [pointAt(s, 0)]);
    const looks = against(shot, r);
    near(looks, name);
    const off = looks.filter((q) => q.t > 0.5 && (Math.abs(q.wide - 1) > 0.25 || Math.abs(q.high - 1) > 0.25));
    assert.equal(off.length, 0, `${name}: ${off.length} looks, such as ${JSON.stringify(off[0])}`);
  }
});

test("two that look alike and cross, in front of the camera or behind, keep their own ways, whether it stands still or pans", async () => {
  const two = (a, b) => [walks(way(a, 187, [[5, a > 300 ? -95 : 90]]), 108), walks(way(b, 190, [[5, b > 300 ? -95 : 90]]), 110)];
  const panned = (list) => ({ ...wide("grass"), camera: (t) => ({ x: 400 + 100 * t, y: 350, zoom: 1 }), things: list });
  const [other, own] = [walks(way(860, 345, [[5, -40]]), 108), walks(way(330, 350, [[5, 130]]), 110)];
  const scenes = { front: [{ ...grass, things: two(520, 110) }, 1], behind: [{ ...grass, things: two(110, 520) }, 0], pannedFront: [panned([other, own]), 1], pannedBehind: [panned([own, other]), 0] };
  for (const [name, [scene, thing]] of Object.entries(scenes)) {
    const { shot, r } = await filmed(name, scene, (s) => [pointAt(s, 0, { thing })]);
    const looks = against(shot, r, () => thing);
    near(looks, name);
    assert.equal(r.still, !name.startsWith("panned"), name);
    assert.ok(looks[looks.length - 1].off < 0.25, `${name}: ends on the same one`);
    assert.ok(share(looks, (q) => q.state === "sure") > 0.9, `${name}: ${JSON.stringify(r.doubts)}`);
  }
});

test("what leaves the picture and comes back is told as gone for that time, and what a post hides for a moment as lost, with no jump on the way", async () => {
  const { shot, r } = await filmed("leaves", { ...grass, things: [walks(way(480, 190, [[2.2, 120], [3.4, 0], [5, -130]]), 115, "blue")] }, (s) => [pointAt(s, 0)]);
  near(against(shot, r), "leaves");
  assert.deepEqual(r.doubts.map((d) => d.why), ["gone"], JSON.stringify(r.doubts));
  // Half of it is out of the picture from then to then.
  const out = Array.from({ length: shot.count }, (_, n) => n).filter((n) => shot.box(n).seen < 0.5);
  const [from, to] = [out[0] / 25, (out[out.length - 1] + 1) / 25];
  assert.ok(Math.abs(r.doubts[0].from - from) <= 0.3 && Math.abs(r.doubts[0].to - to) <= 0.3, `gone from ${r.doubts[0].from} to ${r.doubts[0].to}, out of the picture from ${from} to ${to}`);

  // A ball that flies at the camera and out of the picture is not said to be
  // sure once next to nothing of its box is in there.
  const flown = await filmed("flies", { ...grass, ground: { kind: "street", seed: 2, width: 2200, height: 700 }, seconds: 2, camera: () => ({ x: 320, y: 180, zoom: 1 }), things: [{ kind: "ball", at: (t) => ({ x: 400 + 350 * t, y: 190, size: 60 * Math.exp(2.4 * t) }) }] }, (s) => [pointAt(s, 0)]);
  near(against(flown.shot, flown.r), "flies");
  assert.ok(flown.r.doubts.length && flown.r.doubts[0].from <= 1.2 && flown.r.doubts[flown.r.doubts.length - 1].to === 2, JSON.stringify(flown.r.doubts));

  const post = { kind: "post", at: () => ({ x: 330, y: 180, size: 380, width: 84 }) };
  const hidden = await filmed("hidden", { ...street, things: [walks(way(120, 230, [[5, 100]]), 120, "red"), post] }, (s) => [pointAt(s, 0)]);
  const looks = against(hidden.shot, hidden.r);
  near(looks, "hidden");
  assert.deepEqual(hidden.r.doubts.map((d) => d.why), ["lost"], JSON.stringify(hidden.r.doubts));
  assert.ok(hidden.r.doubts[0].to - hidden.r.doubts[0].from <= 1);
  looks.forEach((q, i) => {
    if (!i) return;
    const [[x, y], [u, v]] = [middle(q.box), middle(looks[i - 1].box)];
    const box = hidden.shot.box(q.n);
    assert.ok(Math.hypot(x - u, y - v) <= 0.5 * Math.sqrt(box.w * box.h), `a jump at ${q.t}`);
  });
  assert.ok(looks.every((q) => q.off <= 0.3), "the way between is where it went");
});

test("what leaves the picture for half a second or more and comes back in the same place is found again before even ground too, though it was seen for a second only before it left", async () => {
  const out = (back) => (t) => (t < 2.4 ? 380 + 130 * t : 692 - 115 * Math.max(0, t - back));
  const lawn = { ...grass, ground: { kind: "even", seed: 3, tone: [72, 124, 62] } };
  const scenes = {
    short: [lawn, "red", out(2.4), 1],
    shortSized: [lawn, "white", out(2.4), 1, true],
    longer: [{ ...lawn, ground: { kind: "even", seed: 3 } }, "blue", out(3.2), 1.4],
  };
  for (const [name, [ground, look, x, at, sized]] of Object.entries(scenes)) {
    const { shot, r } = await filmed(`edge-${name}`, { ...ground, things: [{ kind: "walker", at: (t) => ({ x: x(t), y: 190, size: 100, step: 8 * t, side: 1, look }) }] }, (s) => [pointAt(s, at, { sized: Boolean(sized) })]);
    const looks = against(shot, r);
    near(looks, name);
    assert.deepEqual(r.doubts.map((d) => d.why), ["gone"], `${name}: ${JSON.stringify(r.doubts)}`);
    const back = Array.from({ length: shot.count }, (_, n) => n).find((n) => n / 25 > 2.6 && shot.box(n).seen > 0.6) / 25;
    assert.ok(r.doubts[0].to <= back + 0.3, `${name}: gone until ${r.doubts[0].to}, back at ${back}`);
    assert.ok(looks.every((q) => q.t < r.doubts[0].to || (q.state === "sure" && q.off <= 0.25)), name);
  }
});

test("where one may have been taken for another the doubt names a second at which the two stand clear of each other, a point there puts it right, and what was lost after it is told too", async () => {
  // The one overtakes the other, and the point is on it as it does. It is out of the picture for the last 0.6 s.
  const [v, u, seconds] = [130, 60, 5.5];
  const scene = { ...grass, seconds, fps: 12, things: [walks(way(320 - 2.2 * v, 200, [[seconds, v]]), 112), walks(way(322 - 2.2 * u, 196, [[seconds, u]]), 109)] };
  const { shot, scene: s, points, r } = await filmed("overtaken", scene, (q) => [pointAt(q, 26 / 12)], {}, EXACT);
  const parted = r.doubts.filter((d) => d.why === "parted");
  assert.deepEqual([parted.length, parted[0].from, parted[1].to], [2, 0, seconds], JSON.stringify(r.doubts));
  const apart = (t) => Math.abs(shot.box(Math.round(t * 12), 0).x - shot.box(Math.round(t * 12), 1).x) / shot.box(Math.round(t * 12), 0).w;
  for (const d of parted) assert.ok(d.clear > d.from && d.clear < d.to && apart(d.clear) > 1.2, `${JSON.stringify(d)}: ${apart(d.clear)} widths apart`);
  assert.ok(apart(parted[0].clear) > apart(parted[0].to) && apart(parted[1].clear) > apart(parted[1].from), "it stands clearer there than where they part");
  const gone = r.doubts.find((d) => d.why === "gone");
  assert.ok(gone && gone.from >= parted[1].from && gone.to === seconds, `it walks out at the end: ${JSON.stringify(r.doubts)}`);
  const mended = await followed(s, [{ ...pointAt(shot, parted[0].clear), i: 1 }, { ...points[0], i: 2 }]);
  near(against(shot, mended), "with a point there");
  assert.ok(mended.joins[0].how === "met" && !mended.doubts.some((d) => d.why === "parted" && d.from < 2.1), JSON.stringify(mended));
});

test("what is hidden for good, or for a while, beside one that looks the same is told as lost, and the other one is never taken for it", async () => {
  const until = (thing, s) => ({ ...thing, at: (t) => (t < s ? thing.at(t) : null) });
  const pan = (t) => ({ x: 400 + 60 * t, y: 350, zoom: 1 });
  const scenes = {
    vanishes: { ...grass, things: [until(walks(way(120, 190, [[5, 60]]), 110), 2.5), walks(way(420, 185, [[5, 10]]), 108)] },
    pannedVanishes: { ...wide("grass"), camera: pan, things: [until(walks(way(330, 350, [[5, 60]]), 110), 2.5), walks(way(640, 345, [[5, 60]]), 108)] },
  };
  for (const [name, scene] of Object.entries(scenes)) {
    const { r } = await filmed(name, scene, (s) => [pointAt(s, 0)]);
    assert.deepEqual(r.doubts.map((d) => [d.why, d.to]), [["lost", 5]], `${name}: ${JSON.stringify(r.doubts)}`);
    assert.ok(Math.abs(r.doubts[0].from - 2.48) <= 0.1, `${name}: lost from ${r.doubts[0].from}`);
    assert.ok(r.looks.every((q) => (q.state === "sure") === q.t < r.doubts[0].from + 1e-6), `${name}: sure as long as it is there, and not after that`);
  }

  // Behind a post and out again on the same side, with another one near it.
  const back = { ...grass, things: [walks(way(180, 220, [[1.7, 90], [2.6, 0], [5, -80]]), 112), walks(way(500, 215, [[5, -20]]), 110), { kind: "post", at: () => ({ x: 330, y: 180, size: 400, width: 90 }) }] };
  const { shot, r } = await filmed("turnsBack", back, (s) => [pointAt(s, 0)]);
  const looks = against(shot, r);
  near(looks.filter((q) => q.t < r.doubts[0].from || q.t > r.doubts[0].to), "turns back behind a post");
  assert.deepEqual(r.doubts.map((d) => d.why), ["lost"], JSON.stringify(r.doubts));
  assert.ok(looks[looks.length - 1].off < 0.25 && looks[looks.length - 1].state === "sure", "found again, and not the other one");
});

test("one that overtakes another of its kind, and the one it overtakes, keep their own ways", async () => {
  const things = [walks(way(60, 200, [[5, 130]]), 112), walks(way(190, 196, [[5, 40]]), 109)];
  const panned = [walks(way(160, 370, [[5, 130]]), 112), walks(way(290, 366, [[5, 40]]), 109)];
  const scenes = { overtakes: { ...grass, seconds: 4, things }, pannedOvertakes: { ...wide("street"), seconds: 4, camera: (t) => ({ x: 330 + 70 * t, y: 350, zoom: 1 }), things: panned } };
  for (const [name, scene] of Object.entries(scenes)) {
    for (const thing of [0, 1]) {
      const { shot, r } = await filmed(name, scene, (s) => [pointAt(s, 0, { thing })]);
      const looks = against(shot, r, () => thing);
      near(looks, `${name}, ${thing}`);
      assert.ok(looks[looks.length - 1].off < 0.25 && share(looks, (q) => q.state === "sure") > 0.85, `${name}, ${thing}: ${JSON.stringify(r.doubts)}`);
    }
  }
});

test("in a group that comes together side by side the one in the middle stays the one that is followed", async () => {
  const things = [walks(way(554, 347, [[1.5, 100], [5, 0]]), 126, "dark"), walks(way(976, 348, [[1.8, -100], [5, 0]]), 128, "dark"), { kind: "walker", at: (t) => ({ x: 750 + 6 * Math.sin(2 * t), y: 350, size: 130, step: 0.6 * Math.sin(5 * t), side: 1, look: "dark" }) }];
  const { shot, r } = await filmed("group", { ...wide("street"), camera: (t) => ({ x: 650 + 40 * t, y: 350, zoom: 1 }), things }, (s) => [pointAt(s, 0, { thing: 2 })]);
  const looks = against(shot, r, () => 2);
  near(looks, "the one in the middle");
  assert.ok(looks.every((q) => q.off <= 0.25) && share(looks, (q) => q.state === "sure") > 0.95, JSON.stringify(r.doubts));
});

// Somebody whose clothes are in the colors of the grass behind him walks,
// stops from 2 to 2.6 s and walks on, while one in white goes past him.
function vestScene(speed, pass, front, seed) {
  const vest = { shirt: [96, 168, 40], mark: [60, 120, 30], shorts: [40, 70, 150], hair: [30, 26, 24], shoe: [230, 230, 230] };
  const own = walks(way(320 - speed * 2.5, 200, [[2, speed], [2.6, 0], [5, speed]]), 90, vest);
  const other = walks(way(320 - pass * 2.5, 196, [[5, pass]]), 92, "white");
  return { ...grass, ground: { kind: "grass", seed }, things: front ? [own, other] : [other, own] };
}

test("two who look nothing alike and pass each other are told apart by their looks, though one of them stops just then", async () => {
  for (const [front, seed] of [[false, 4], [true, 5]]) {
    const thing = front ? 0 : 1;
    const { shot, r } = await filmed(`vest${seed}`, vestScene(60, 90, front, seed), (s) => [pointAt(s, 0, { thing })], {}, EXACT);
    const looks = against(shot, r, () => thing);
    near(looks, `the one who stops, ${front ? "behind" : "in front"}`, ARM ? 1 : 0);
    assert.ok(looks.filter((q) => q.off > 0.25).length <= (ARM ? 1 : 0) && share(looks, (q) => q.state === "sure") > 0.95, JSON.stringify(r.doubts));
  }
});

test("where the box went along with somebody else after a meeting, that is told", async () => {
  // Here it does, from 1.4 s on, and the way back ends where it began.
  const { shot, r } = await filmed("mistaken", vestScene(25, 90, false, 2), (s) => [pointAt(s, 0, { thing: 1 })], {}, EXACT);
  near(against(shot, r, () => 1), "the one who stops");
});

test("who stands in one place for the whole shot and sways, or steps aside for a moment, is not called lost", async () => {
  const ease = (t, a, b) => {
    const k = Math.min(1, Math.max(0, (t - a) / (b - a)));
    return k * k * (3 - 2 * k);
  };
  const stands = (dx, look) => ({ kind: "walker", at: (t) => ({ x: 320 + dx(t), y: 190, size: 230, step: 0.4 + dx(t) / 40, side: 1, look }) });
  const scenes = { sways: stands((t) => 14 * Math.sin(1.7 * t), "blue"), aside: stands((t) => 30 * (ease(t, 1.5, 1.8) - ease(t, 2.6, 2.9)), "red") };
  for (const [name, thing] of Object.entries(scenes)) {
    const { shot, r } = await filmed(name, { ...street, things: [thing] }, (s) => [pointAt(s, 0)]);
    const looks = against(shot, r);
    near(looks, name);
    assert.deepEqual([r.still, r.doubts], [true, []], name);
  }
});

test("a thing is followed under a camera that pans, zooms or shakes, and such a camera is not taken for one that stands still", async () => {
  const jolt = (t, k) => Math.sin(97 * t * k + k) * 6;
  const scenes = {
    panned: { ...wide("street"), camera: (t) => ({ x: 380 + 150 * t, y: 350 + 10 * Math.sin(t), zoom: 1 }), things: [walks(way(300, 430, [[2, 200], [3, 60], [5, 180]]), 130, "red")] },
    zoomed: { ...wide("grass"), camera: (t) => ({ x: 420 + 60 * t, y: 350, zoom: 0.8 * 2.4 ** (t / 5) }), things: [walks(way(400, 350, [[5, 70]]), 90)] },
    shaken: { ...wide("street"), camera: (t) => ({ x: 500 + 40 * Math.sin(2 * t) + jolt(t, 1), y: 360 + jolt(t, 2), zoom: 1.1 }), things: [walks(way(350, 430, [[2, 90], [3, 0], [5, 90]]), 120, "blue")] },
  };
  for (const [name, scene] of Object.entries(scenes)) {
    const { shot, r } = await filmed(name, scene, (s) => [pointAt(s, 0)]);
    const looks = against(shot, r);
    assert.equal(r.still, false, name);
    near(looks, name);
    assert.ok(share(looks, (q) => q.state === "sure") > 0.95, `${name}: ${JSON.stringify(r.doubts)}`);
    assert.ok(looks.every((q) => q.t < 0.5 || Math.abs(q.high - 1) < 0.25), `${name}: the size goes with it`);
  }
});

test("a point in the middle of a shot is followed both ways, two on one thing meet, two on two things change over at the second given, and a held one stays", async () => {
  const { shot, scene, r } = await filmed("both", { ...grass, things: [walks(way(520, 187, [[5, -95]]), 108, "blue"), walks(way(110, 190, [[5, 90]]), 110)] }, (s) => [pointAt(s, 2.4, { thing: 1 })]);
  near(against(shot, r, () => 1), "from the middle");
  const sure = share(r.looks, (q) => q.state === "sure");
  // There the two who pass each other can look alike, and the run says so.
  assert.ok(sure > 0.9 || (ARM && r.doubts.some((d) => d.why === "parted")), `sure in ${sure} of the looks: ${JSON.stringify(r.doubts)}`);

  const same = await followed(scene, [pointAt(shot, 0.6, { thing: 1 }), pointAt(shot, 4, { thing: 1, i: 2 })]);
  near(against(shot, same, () => 1), "two on one thing");
  assert.equal(same.joins[0].how, "met");
  assert.ok(same.joins[0].at > 0.6 && same.joins[0].at <= 4);
  for (const { t, point } of same.looks) assert.equal(point, t < same.joins[0].at - 1e-6 ? 1 : 2, `at ${t}`);

  const other = await followed(scene, [pointAt(shot, 1, { thing: 1 }), pointAt(shot, 3, { thing: 0, i: 2 })]);
  assert.deepEqual(other.joins, [{ point: 2, how: "moved", at: 3 }]);
  near(against(shot, other, (look) => (look.point === 1 ? 1 : 0)), "two on two things");
  for (const { t, point } of other.looks) assert.equal(point, t < 3 - 1e-6 ? 1 : 2, `at ${t}`);

  const held = await followed(scene, [pointAt(shot, 0.5, { thing: 1 }), { i: 2, at: 2, x: 320, y: 100, w: null, h: null, hold: true }, pointAt(shot, 3.2, { thing: 1, i: 3 })]);
  assert.deepEqual(held.joins, [{ point: 2, how: "moved", at: 2 }, { point: 3, how: "moved", at: 3.2 }]);
  for (const q of held.looks.filter((l) => l.point === 2)) assert.deepEqual([q.state, q.box], ["held", [320, 100, 320, 100]]);
  near(against(shot, held, () => 1).filter((q) => q.point !== 2), "round a held one");
});

test("held points alone read nothing of the video", async () => {
  const info = { file: path.join(dir, "none.mp4"), duration: 4, startTime: 0, video: { index: 0, displayWidth: 640, displayHeight: 360, fps: 25 } };
  const picture = { x: 0, y: 30, w: 640, h: 300 };
  for (const times of [Float64Array.from({ length: 100 }, (_, i) => i / 25), null]) {
    const scene = { info, name: "none.mp4", work: dir, shot: { n: 1, start: 0, end: 4 }, picture, times, rate: 25, log: () => {} };
    const r = await followed(scene, [{ i: 1, at: 1, x: 200, y: 100, w: 80, h: 200, hold: true }, { i: 2, at: 3, x: 500, y: 180, w: null, h: null, hold: true }]);
    assert.equal(r.still, null);
    assert.equal(r.looks.length, 100);
    assert.deepEqual(r.outlines, [{ point: 1, box: [160, 30, 240, 200], how: "given" }, { point: 2, box: [500, 180, 500, 180], how: "given" }]);
    assert.deepEqual(r.joins, [{ point: 2, how: "moved", at: 3 }]);
    for (const q of r.looks) assert.deepEqual([q.state, q.box], ["held", q.point === 1 ? r.outlines[0].box : r.outlines[1].box]);
    assert.deepEqual(r.doubts, []);
  }
});

test("a video stored sideways, one with a varying rate, one whose times start late, a stream without an index, an AVI and an FLV whose frames are decoded in another order than they are shown, one within black bars and a shot in the middle are followed as well", async () => {
  const drawn = { ...grass, width: 480, height: 270, seconds: 4, things: [walks(way(80, 140, [[1.5, 80], [2.2, 0], [4, 70, 6]]), 90)] };
  const plain = path.join(dir, "plain.mp4");
  const shot = await film(plain, drawn);
  const look = async (name, scene, at = 1) => {
    const p = pointAt(shot, at);
    const frame = scene.times.findIndex((t) => t >= scene.times[0] + at - 1e-4);
    const { x, y, w, h } = shot.box(frame);
    const r = await followed(scene, [{ ...p, at: scene.times[frame], x, y, w, h }]);
    const looks = against(shot, r, () => 0, (t) => scene.times.reduce((best, q, n) => (Math.abs(q - t) < Math.abs(scene.times[best] - t) ? n : best), 0));
    near(looks, name);
    assert.ok(share(looks, (q) => q.state === "sure") > 0.95 && r.still === true, `${name}: ${JSON.stringify(r.doubts)}`);
    return r;
  };

  // The same picture, stored sideways with a note that says how to turn it.
  const side = path.join(dir, "side.mp4");
  const flat = path.join(dir, "flat.mp4");
  ffmpeg(["-i", plain, "-vf", "transpose=2", "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", flat]);
  ffmpeg(knows("-display_rotation") ? ["-display_rotation", "-90", "-i", flat, "-c", "copy", side] : ["-i", flat, "-c", "copy", "-metadata:s:v:0", "rotate=270", side]);
  const turned = await sceneOf(side);
  assert.deepEqual([turned.info.video.displayWidth, turned.info.video.displayHeight, turned.info.video.width], [480, 270, 270]);
  await look("sideways", turned);

  const varies = path.join(dir, "varies.mp4");
  ffmpeg(["-i", plain, "-vf", "setpts='(N+floor(N/7)*3+0.3*mod(N,3))/25/TB'", ...VFR, "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", varies]);
  const uneven = await sceneOf(varies);
  assert.equal(uneven.times.length, shot.count);
  await look("varying rate", uneven);

  const late = path.join(dir, "late.mkv");
  ffmpeg(["-i", plain, "-c", "copy", "-output_ts_offset", "7", late]);
  await look("late times", await sceneOf(late));

  const stream = path.join(dir, "stream.ts");
  ffmpeg(["-i", plain, "-c", "copy", "-output_ts_offset", "7", "-f", "mpegts", stream]);
  await look("a stream", await sceneOf(stream, { info: await readableCopy(probe(stream), fs.mkdtempSync(path.join(dir, "copy-"))) }));

  // Two of the kinds in which ffmpeg looks for a key frame before the second
  // it is given. The packets of the AVI state no time of their own.
  for (const name of ["order.avi", "order.flv"]) {
    const other = path.join(dir, name);
    ffmpeg(["-i", plain, "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-bf", "3", "-g", "25", "-sc_threshold", "0", other]);
    const ordered = await sceneOf(other);
    assert.equal(ordered.times.length, shot.count, name);
    await look(name, ordered);
  }

  // Black bars above and below: the picture is what lies between them.
  const barred = path.join(dir, "barred.mp4");
  ffmpeg(["-i", plain, "-vf", "crop=480:200:0:35,pad=480:270:0:35:black", "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", barred]);
  await look("black bars", await sceneOf(barred, { picture: { x: 0, y: 35, w: 480, h: 200 } }));

  // Only the frames of the shot are looked at.
  const scene = await sceneOf(plain);
  const part = await followed({ ...scene, shot: { n: 2, start: 1.2, end: 2.8 } }, [pointAt(shot, 2)]);
  assert.deepEqual([part.looks.length, Math.round(part.looks[0].t * 25), Math.round(part.looks[39].t * 25)], [40, 30, 69]);
  near(against(shot, part), "a shot in the middle");
  // Without a list of the times they are read from the video.
  const unlisted = await followed({ ...scene, times: null }, [pointAt(shot, 1)]);
  assert.equal(unlisted.looks.length, 100);
  near(against(shot, unlisted), "no list of times");
});

test("without a size what moves at the point gives it, and else the kit takes a square and says that it guessed", async () => {
  const still = { ...grass, seconds: 3, things: [
    { kind: "pack", at: () => ({ x: 560, y: 90, size: 80 }) },
    walks(way(120, 100, [[3, 60]]), 84, "blue", { shadow: true }),
    walks(way(500, 230, [[3, -70]]), 150, "red", { shadow: true }),
    { kind: "ball", at: (t) => ({ x: 40 + 40 * t, y: 320, size: 26 }) },
  ] };
  const { shot, scene } = await filmed("outlines", still, (s) => [pointAt(s, 1.5, { thing: 2 })]);
  const square = (x, y) => [x - 21.6, y - 21.6, x + 21.6, y + 21.6]; // 12 percent of 360
  for (const thing of [1, 2, 3]) {
    const p = pointAt(shot, 1.5, { thing, sized: false });
    const { outlines: [o] } = await followed(scene, [p]);
    const { w, h, x, y } = shot.box(Math.round(1.5 * 25), thing);
    assert.equal(o.how, "moves");
    // The colors of a video lie two pixels apart.
    assert.ok(Math.abs(o.box[2] - o.box[0] - w) <= (ARM ? 5 : 2) + 0.1 * w && Math.abs(o.box[3] - o.box[1] - h) <= 2 + 0.1 * h, `${o.box} where ${JSON.stringify({ x, y, w, h })} is`);
  }
  // What never moves, and a point on nothing.
  for (const [x, y] of [[560, 90], [300, 40]]) {
    const { outlines: [o] } = await followed(scene, [{ i: 1, at: 1.5, x, y, w: null, h: null, hold: false }]);
    assert.equal(o.how, "guess");
    o.box.forEach((v, i) => assert.ok(Math.abs(v - square(x, y)[i]) < 0.01));
  }
  const { outlines: [given] } = await followed(scene, [{ i: 1, at: 1.5, x: 20, y: 320, w: 60, h: 100, hold: false }]);
  assert.deepEqual(given, { point: 1, box: [0, 270, 50, 360], how: "given" });
  // Under a camera that moves nothing can be told from the ground.
  const moved = await filmed("unsized", { ...grass, ground: { kind: "street", seed: 2, width: 2200, height: 700 }, seconds: 2, camera: (t) => ({ x: 380 + 120 * t, y: 350, zoom: 1 }), things: [walks(way(330, 430, [[2, 130]]), 120, "red")] }, (s) => [pointAt(s, 0, { sized: false })]);
  assert.equal(moved.r.outlines[0].how, "guess");
});

test("a video that ends before its list of frames does is said to be cut short, and one that lists its times a little otherwise is followed all the same", async () => {
  const whole = path.join(dir, "whole.mp4");
  const shot = await film(whole, { ...grass, width: 480, height: 270, seconds: 4, things: [walks(way(80, 140, [[4, 80]]), 90)] }, ["-movflags", "+faststart", "-g", "25"]);
  const scene = await sceneOf(whole);
  const bytes = fs.readFileSync(whole);
  fs.writeFileSync(whole, bytes.subarray(0, Math.round(bytes.length * 0.45)));
  await assert.rejects(followed(scene, [pointAt(shot, 0)]), /whole\.mp4 .*(cut short|damaged)/);
  assert.deepEqual(fs.readdirSync(scene.work), [], "no notes are left in the run's folder");
  fs.writeFileSync(whole, bytes);
  // A frame that is listed and never comes, as after a damaged packet.
  const r = await follow({ ...scene, times: Float64Array.from([...scene.times.slice(0, 40), 1.61, ...scene.times.slice(40)]) }, [pointAt(shot, 0)]);
  assert.equal(r.looks.length, shot.count);
  near(against(shot, r), "listed otherwise");
});

test("the pictures kept on the way back through a shot stay under 200 MB", async () => {
  const file = path.join(dir, "large.mp4");
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=1280x720:r=30:d=6", "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", file]);
  const scene = await sceneOf(file);
  let most = 0;
  const count = setInterval(() => (most = Math.max(most, process.memoryUsage().arrayBuffers)), 5);
  // The clock in the corner of the picture, and the whole middle of it.
  for (const [w, h] of [[120, 60], [700, 500]]) await followed(scene, [{ i: 1, at: 5.9, x: 640, y: 360, w, h, hold: false }]);
  clearInterval(count);
  assert.ok(most > 20e6 && most < 200e6, `${Math.round(most / 1e6)} MB`);
});
