"use strict";

// focus: what a person gives and the refusals, how large the window is, the
// calm way it takes with the thing whole inside it, the glide from one point
// to the next, crop.json's path with the window's width, the words, the look
// pages and followed.png, and whole runs. What follows and finds things
// (track.js, things.js) has tests of its own: here eyes that know where
// everything is stand in for it, but for the last test, which uses the
// kit's own.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { spawnSync } = require("node:child_process");
const { focusShots, fitFocus, pagesFor, lookAt, pageWords, howWords, apartWords, focusWords, pagesAsJson, widthFor } = require("../skills/reframekit/scripts/lib/focus");
const { cropJson, readCrop, windowPath, moves } = require("../skills/reframekit/scripts/lib/plan");
const { drawLooks, drawFollowed, momentsOf, rulerStep } = require("../skills/reframekit/scripts/lib/sheet");
const { parse, readObject, build, summary, dryRunPlan } = require("../skills/reframekit/scripts/reframekit");
const { parsePlaces } = require("../skills/reframekit/scripts/lib/places");
const { reframe } = require("../skills/reframekit/scripts/lib/reframe");
const { dir, ffmpeg, fixture, paintedVideo, probe, runParams, cli, knows, outDir } = require("./helpers");

const SHAPES = { "9:16": { width: 1080, height: 1920, places: ["tiktok"] }, "1:1": { width: 1080, height: 1080, places: ["square"] }, "16:9": { width: 1920, height: 1080, places: ["youtube"] } };
const PLACES = parsePlaces("tiktok,square,youtube");
const shapesOf = (...keys) => Object.fromEntries(keys.map((key) => [key, SHAPES[key]]));
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const around = ({ x, y, w, h }) => [x - w / 2, y - h / 2, x + w / 2, y + h / 2];

// Eyes that know: `things` are { name: (t) => ({ x, y, w, h }) }, each where
// it is at a second. A point is on the thing it lies in, or on nothing, which
// is a guess of a square. Two points on one thing meet half way between
// them. `doubts` are given back as they are, and the looks in them are not
// sure.
function eyesOn(things, { rate = 30, still = true, doubts = [] } = {}) {
  const asked = { rates: [], follows: [], things: [] };
  return {
    asked,
    looksFor: (seconds, fps) => {
      asked.rates.push([seconds, fps]);
      return rate;
    },
    async follow(scene, points) {
      asked.follows.push({ scene, points });
      const on = points.map((p) => (p.hold ? null : Object.keys(things).find((name) => {
        const b = around(things[name](p.at));
        return p.x >= b[0] && p.x <= b[2] && p.y >= b[1] && p.y <= b[3];
      })));
      const outlines = points.map((p, k) => ({ point: p.i, box: on[k] ? around(things[on[k]](p.at)) : around({ x: p.x, y: p.y, w: p.hold ? p.w || 0 : 86, h: p.hold ? p.h || 0 : 86 }), how: p.w ? "given" : on[k] ? "moves" : "guess" }));
      const joins = points.slice(1).map((p, k) => (on[k + 1] && on[k + 1] === on[k] ? { point: p.i, how: "met", at: (points[k].at + p.at) / 2 } : { point: p.i, how: "moved", at: p.at }));
      const looks = [];
      for (let i = Math.ceil(scene.shot.start * rate - 1e-6); i / rate < scene.shot.end - 1e-6; i++) {
        const t = i / rate;
        const k = joins.filter((j) => t >= j.at - 1e-9).length;
        const box = on[k] ? around(things[on[k]](t)) : outlines[k].box;
        looks.push({ t, point: points[k].i, state: points[k].hold ? "held" : doubts.some((d) => t >= d.from && t < d.to) ? "unsure" : "sure", box });
      }
      return { still, outlines, looks, joins, doubts };
    },
    async thingsAt(scene, at) {
      asked.things.push([scene.shot.n, at]);
      return { still, things: still ? Object.values(things).map((where) => where(at)).map(({ x, y, w, h }) => ({ x: Math.round(x), y: Math.round(y), w, h })).sort((a, b) => b.w * b.h - a.w * a.h) : [] };
    },
  };
}

const INFO = { video: { displayWidth: 1920, displayHeight: 1080, fps: 30, rotation: 0 }, duration: 12 };
const WHOLE = { x: 0, y: 0, w: 1920, h: 1080 };
const pad = (start) => ({ mode: "pad", w: 608, h: 1080, path: [[start, 0, 0]], keeps: 0.4, spread: 0.8, why: "far apart", apart: true });
const shotsAt = (...starts) => starts.map((start, i) => ({ n: i + 1, start, end: starts[i + 1] ?? 12, cut: i ? "picture" : "start", fade: 0, windows: { "9:16": pad(start) } }));
const points = (focus) => build(readObject({ video: "film.mp4", focus })).focus;

// focusShots() for points on things, one 12 s shot of 1920x1080 at 30 fps
// for the shape 9:16 when nothing else is said.
const focusOn = (focus, things, { eyes = eyesOn(things), shots = shotsAt(0), shapes = shapesOf("9:16"), info = INFO, picture = WHOLE, places = PLACES, ...rest } = {}) =>
  focusShots({ points: points(focus), info, name: "film.mp4", work: dir, picture, shots, shapes, places, times: Float64Array.from({ length: Math.round(info.duration * 30) }, (_, i) => i / 30), eyes, ...rest });

// How far the box sticks out of the window [x, y, w, h], in pixels.
const outside = (box, [x, y, w, h]) => Math.max(x - box[0], box[2] - x - w, y - box[1], box[3] - y - h);

// ─── what a person gives ───────────────────────────────────────────────────

const P = { at: 2, x: 1400, y: 620 };

test("focus takes a point or a list of up to 40, and each refusal says what to give, in the parameters and before any work", () => {
  assert.deepEqual(points(P), [{ i: 1, name: "focus", ...P, w: null, h: null, hold: false, close: null }]);
  assert.deepEqual(points([{ at: "1:05", x: "14.25", y: 6, w: 30, h: 40, hold: true, close: "NEAR" }, { at: 2, x: 0, y: 0, w: null, h: null, close: 480 }]).map(({ i, name, at, x, y, w, h, hold, close }) => [i, name, at, x, y, w, h, hold, close]), [[1, "focus 1", 65, 14.3, 6, 30, 40, true, "near"], [2, "focus 2", 2, 0, 0, null, null, false, 480]]);
  assert.equal(points(Array.from({ length: 40 }, (_, i) => ({ ...P, at: i }))).length, 40);
  const other = (more) => [P, { ...P, at: 3, ...more }];
  const without = (member) => [P, Object.fromEntries(Object.entries({ ...P, at: 3 }).filter(([name]) => name !== member))];
  for (const [focus, said] of [
    [7, 'focus takes a point such as {"at": 2, "x": 1400, "y": 620}, or a list of them, not 7'],
    [null, 'focus takes a point such as {"at": 2, "x": 1400, "y": 620}, or a list of them, not null'],
    [[7], 'focus 1 takes a point such as {"at": 2, "x": 1400, "y": 620}, not 7'],
    [[], "focus is an empty list; give at least one point"],
    [Array(41).fill(P), "focus takes at most 40 points, and was given 41"],
    [without("at"), 'focus 2 has no "at": the second of the video to look at'],
    [without("x"), 'focus 2 has no "x": the pixels from the left edge'],
    [without("y"), 'focus 2 has no "y": the pixels from the top'],
    [other({ x: "left" }), "focus 2's x takes a number, not \"left\""],
    [other({ at: "soon" }), "focus 2's at takes a time such as 30, 30.5s or 1:05, not soon"],
    [other({ at: [3] }), "focus 2's at takes a second of the video, such as 12.5, not [3]"],
    [other({ zoom: 2 }), 'focus 2 has "zoom", which it does not take; it takes at, x, y, w, h, hold and close'],
    [other({ w: 90 }), "focus 2 has w and no h; give both, the thing's size in pixels, or neither"],
    [other({ h: 90 }), "focus 2 has h and no w; give both, the thing's size in pixels, or neither"],
    [other({ w: 90, h: 3 }), "focus 2's w and h are at least 4 pixels"],
    [other({ hold: "yes" }), 'focus 2\'s hold takes true or false, not "yes"'],
    [other({ close: "closer" }), "focus 2's close takes wide, medium, near or the window's height in lines, 16 at least, such as 480, not \"closer\""],
    [[{ ...P, at: 4.2 }, P, { ...P, at: 4.2 }], "focus 1 and focus 3 are both at 4.2 s; give one for each second"],
    [[{ ...P, at: 4.2 }, { ...P, at: 4.23 }], "focus 1 and focus 2 are at 4.2 and 4.23 s, on the same frame or the next one; give one of them"],
    // Below zero is outside of any picture, so no video is needed to say so.
    [other({ x: -5, y: 40 }), "focus 2 is at -5, 40, outside the picture: x counts its pixels from the left edge and y from the top, from 0 on"],
    [other({ y: "-0.01" }), "focus 2 is at 1400, -0.01, outside the picture: x counts its pixels from the left edge and y from the top, from 0 on"],
    [["2 1400,620", "3 1400,-620"], "focus 2 is at 1400, -620, outside the picture: x counts its pixels from the left edge and y from the top, from 0 on"],
    [[{ at: 2, x: 0.5, y: 0.4 }], "focus 1 is at 0.5, 0.4, which looks like shares of the picture; give pixels, as look.png's ruler shows them"],
  ]) assert.throws(() => points(focus), { message: said }, said);
  // A value the refusal shows is cut, and its line breaks do not act.
  assert.throws(() => points([{ ...P, x: `\n${"9".repeat(500)}` }]), (err) => err.message.length < 200 && !/\n/.test(err.message));
  for (const [more, said] of [
    [{ focus: P, crop: "crop.json" }, "focus plans the windows and --crop gives them; leave one of them out"],
    ...["center", "pad", "fit"].map((mode) => [{ focus: P, mode }, `focus moves a window, and --mode ${mode} moves none; leave out --mode`]),
    [{ close: "near" }, "--close and --steady go with focus, so give focus too"],
    [{ steady: 1 }, "--close and --steady go with focus, so give focus too"],
    ...["close", 2, 0].map((close) => [{ focus: P, close }, `--close takes wide, medium, near or the window's height in lines, 16 at least, such as 480, not ${JSON.stringify(close)}`]),
    ...["slow", 0.1, 3.5].map((steady) => [{ focus: P, steady }, `--steady takes 0.2 to 3 seconds, not ${JSON.stringify(steady)}`]),
    ...["3,,5", "soon", [1, 2, 3, 4, 5, 6, 7, 8, 9]].map((look) => [{ look }, `--look takes up to 8 moments in seconds, such as 3,12.5, not ${JSON.stringify(look)}`]),
    [{ command: "check", video: undefined, target: "x", focus: P }, "--focus is not a check option"],
  ]) assert.throws(() => build(readObject(Object.fromEntries(Object.entries({ video: "film.mp4", ...more }).filter(([, v]) => v !== undefined)))), { message: said }, said);
  // A long text is refused as fast as a short one.
  const long = "1".repeat(100000);
  const before = process.cpuUsage().user;
  assert.throws(() => build(readObject({ video: "film.mp4", focus: P, steady: `${long}x` })), (err) => /^--steady takes 0\.2 to 3 seconds, not /.test(err.message) && err.message.length < 200);
  assert.ok(process.cpuUsage().user - before < 1e6, `${(process.cpuUsage().user - before) / 1e6} s for a long text`);
  assert.deepEqual([".5", "0.5", " 2 s ", "1.25S", 3].map((steady) => build(readObject({ video: "film.mp4", focus: P, steady })).steady), [0.5, 0.5, 2, 1.25, 3]);
  const taken = build(readObject({ video: "film.mp4", focus: P, close: "480", steady: "0.8s", look: ["1:05", 3] }));
  assert.deepEqual([taken.close, taken.steady, taken.look], [480, 0.8, [3, 65]]);
});

test("a point can be one text, as a tool gives it that takes no objects: its second and place, then its size, hold and close, or the JSON a run prints", () => {
  const same = (text, object) => assert.deepEqual(points([text, { at: 11, x: 9, y: 9 }]), points([object, { at: 11, x: 9, y: 9 }]), JSON.stringify(text));
  same("2 1400,620", P);
  same("  2s 1400 , 620 ", P);
  same("1:05.5 14.25,6", { at: 65.5, x: 14.3, y: 6 });
  same("7.3 1420,560 90x210", { at: 7.3, x: 1420, y: 560, w: 90, h: 210 });
  same("0 640,360 hold wide", { at: 0, x: 640, y: 360, hold: true, close: "wide" });
  same("10.7 689,314 54x104 HOLD Near", { at: 10.7, x: 689, y: 314, w: 54, h: 104, hold: true, close: "near" });
  same("3 670,511 480", { at: 3, x: 670, y: 511, close: 480 });
  same('{"at": 3, "x": 670, "y": 511, "hold": true}', { at: 3, x: 670, y: 511, hold: true });
  assert.deepEqual(points("2 1400,620"), points(P), "alone as in a list");
  // The README's list in both ways.
  assert.deepEqual(points(["3 670,511", "7.3 1420,560 90x210", "12 960,300 hold wide"]), points([{ at: 3, x: 670, y: 511 }, { at: 7.3, x: 1420, y: 560, w: 90, h: 210 }, { at: 12, x: 960, y: 300, hold: true, close: "wide" }]));
  const how = 'takes a second and a place, such as "2 1400,620", then the thing\'s size, hold and close where it has them, as in "10.7 689,314 54x104 near" or "0 640,360 hold wide", not ';
  for (const text of ["ball", "", "3", "3 670 511", "3,670,511", "3 670,511 10x", "3 670,511 near hold", "3 670,511 hold hold", "3 670,511 follow", "{", '{"at": 3', "3 670,511\0"]) {
    assert.throws(() => points([P, text]), { message: `focus 2 ${how}${JSON.stringify(text)}` }, text);
  }
  // What the text holds is judged as the same point given as an object is.
  for (const [text, said] of [
    ["3 0.5,0.4", "focus is at 0.5, 0.4, which looks like shares of the picture; give pixels, as look.png's ruler shows them"],
    ["3 1..2,4", 'focus\'s x takes a number, not "1..2"'],
    ["1:2:3:4 5,6", "focus's at takes a time such as 30, 30.5s or 1:05, not 1:2:3:4"],
    ["3 670,511 90x3", "focus's w and h are at least 4 pixels"],
    ["3 670,511 8", "focus's close takes wide, medium, near or the window's height in lines, 16 at least, such as 480, not \"8\""],
    ['{"at": 3, "x": 670}', 'focus has no "y": the pixels from the top'],
    ['{"at": 3, "x": 670, "y": 5, "zoom": 2}', 'focus has "zoom", which it does not take; it takes at, x, y, w, h, hold and close'],
  ]) assert.throws(() => points(text), { message: said }, text);
  // At most 200 bytes, counted as makersmcp counts them before it starts the kit.
  same(`2${" ".repeat(191)}1400,620`, P);
  for (const over of [`2${" ".repeat(192)}1400,620`, `2${"\u00a0".repeat(96)}1400,620`]) assert.throws(() => points([over]), /^Error: focus 1 takes a second and a place/);
  // A long one is refused at once, cut, and never read as JSON.
  for (const long of [`3 670,511${" ".repeat(1e6)}x`, `{"at": 3, "x": ${"9".repeat(1e6)}}`, `${"1".repeat(1e6)} 5,6`]) {
    const before = process.cpuUsage().user;
    assert.throws(() => points([long]), (err) => /^focus 1 takes a second and a place/.test(err.message) && err.message.length < 400);
    assert.ok(process.cpuUsage().user - before < 1e6, "a long text takes no time");
  }
});

test("the command line takes --look, and says of --focus that points go in the parameters", () => {
  assert.deepEqual(parse(["film.mp4", "--plan", "--look", "12.5,3"]).look, [3, 12.5]);
  for (const args of [["film.mp4", "--focus", "3"], ["film.mp4", "--focus={}"]]) assert.throws(() => parse(args), { message: "focus holds points, so it is given in the parameters (--params), not on the command line" });
  assert.throws(() => parse(["film.mp4", "--close", "near"]), /--close and --steady go with focus/);
});

test("a point past the video's end or outside its picture, and a moment to look at past the end, are refused with the video's own numbers", () => {
  const at = (more, info = INFO) => () => fitFocus({ points: points([P, { ...P, at: 3, ...more }]) }, info);
  assert.doesNotThrow(at({ at: 12.04, x: 1920, y: 0 }));
  assert.throws(at({ at: 31 }), { message: "focus 2 is at 31 s, and the video lasts 12.00 s" });
  assert.throws(at({ x: 2600, y: 300 }), { message: "focus 2 is at 2600, 300, outside the picture, which is 1920x1080 as shown" });
  assert.throws(at({ x: 5, y: 1081 }), { message: "focus 2 is at 5, 1081, outside the picture, which is 1920x1080 as shown" });
  assert.throws(at({ w: 40, h: 1200 }), { message: "focus 2 is 40 by 1200 pixels, larger than the picture, which is 1920x1080 as shown" });
  const turned = { video: { displayWidth: 1080, displayHeight: 1920, rotation: 90 }, duration: 12 };
  assert.throws(() => fitFocus({ points: points(P) }, turned), { message: "focus is at 1400, 620, outside the picture, which is 1080x1920 as shown: the video is stored turned by 90 degrees, and its pixels are counted upright" });
  assert.throws(() => fitFocus({ look: [3, 31] }, INFO), { message: "--look asks for 31 s, and the video lasts 12.00 s" });
});

test("a point in the black bars is refused with where the picture is", async () => {
  await assert.rejects(focusOn([{ ...P, x: 960, y: 500 }, { at: 3, x: 20, y: 500 }], {}, { picture: { x: 240, y: 0, w: 1440, h: 1080 } }), { message: "focus 2 is at 20, 500, in the black bars; the picture goes from 240, 0 to 1680, 1080" });
});

// ─── how large the window is ───────────────────────────────────────────────

test("near lets the thing fill 60 percent of the window, medium 35, a number gives its lines and wide the largest window, by the size the thing has in all but its largest looks", async () => {
  // 200 by 300 pixels, for a tenth of a second twice as large.
  const still = { it: (t) => ({ x: 900, y: 500, w: t > 5 && t < 5.1 ? 400 : 200, h: t > 5 && t < 5.1 ? 600 : 300 }) };
  const at = { at: 2, x: 900, y: 500 };
  for (const [close, w, h] of [["near", 334, 594], [undefined, 572, 1016], ["medium", 572, 1016], [900, 506, 900], [640, 360, 640], ["wide", 608, 1080]]) {
    const { shots } = await focusOn(at, still, { close });
    const win = shots[0].windows["9:16"];
    assert.deepEqual([win.mode, win.w, win.h, win.path.length], ["follow", w, h, 1], `close ${close}`);
    assert.ok(Math.abs(win.path[0][1] + w / 2 - 900) <= 1, `close ${close}: ${win.path}`);
  }
  // A point's own goes before the run's.
  assert.equal((await focusOn({ ...at, close: "near" }, still, { close: "wide" })).shots[0].windows["9:16"].w, 334);
  // A held place has no size: a share of the largest window.
  for (const [close, w] of [["near", 214], ["medium", 366], ["wide", 608]]) assert.equal((await focusOn({ ...at, hold: true }, {}, { close, places: parsePlaces("360x640") })).shots[0].windows["9:16"].w, w, `held, close ${close}`);
  // A picture of the place's own shape: whole with wide, else a window of it.
  const same = await focusOn(at, still, { close: "wide", shapes: shapesOf("16:9") });
  assert.deepEqual(same.shots[0].windows["16:9"], { mode: "full" });
  const zoomed = (await focusOn(at, still, { shapes: shapesOf("16:9") })).shots[0].windows["16:9"];
  assert.deepEqual([zoomed.mode, zoomed.w, zoomed.h], ["follow", 1524, 858]);
});

test("a window is never smaller than the thing with room round it, nor drawn over 4 times as large as filmed, nor larger than fits, and the words say what a bound changed", async () => {
  const of = (w, h) => ({ it: () => ({ x: 900, y: 500, w, h }) });
  const at = { at: 2, x: 900, y: 500 };
  const run = async (thing, more) => {
    const { shots, focus } = await focusOn(at, thing, more);
    return [shots[0].windows["9:16"].w, focus.shots[0].words.join(" "), focus.shots[0].larger];
  };
  const small = { places: parsePlaces("360x640") };
  assert.deepEqual(await run(of(25, 25), { close: "near" }), [270, "Focus 1 (at 2 s, 900, 500): followed from 0.00 to 12.00 s, 25 by 25 pixels. A closer window would be drawn more than 4 times as large as filmed, so in 9:16 it is 480 lines high.", { "9:16": 4 }]);
  assert.deepEqual(await run(of(25, 25), { close: "near", ...small }), [90, "Focus 1 (at 2 s, 900, 500): followed from 0.00 to 12.00 s, 25 by 25 pixels. A closer window would be drawn more than 4 times as large as filmed, so in 9:16 it is 160 lines high.", { "9:16": 4 }]);
  assert.deepEqual(await run(of(200, 300), { close: 320, ...small }), [228, "Focus 1 (at 2 s, 900, 500): followed from 0.00 to 12.00 s, 200 by 300 pixels. A window of 320 lines would cut it, so in 9:16 it is 406 lines high. Drawn at most 1.6 times as large as filmed.", { "9:16": 1.58 }]);
  assert.deepEqual(await run(of(500, 700), {}), [608, "Focus 1 (at 2 s, 900, 500): followed from 0.00 to 12.00 s, 500 by 700 pixels. It is so large that it takes the largest window in 9:16.", { "9:16": 1.78 }]);
  assert.deepEqual(await run(of(200, 300), { close: 1200 }), [608, "Focus 1 (at 2 s, 900, 500): followed from 0.00 to 12.00 s, 200 by 300 pixels. The picture has no room for a window of 1200 lines, so 9:16 has the largest one.", { "9:16": 1.78 }]);
  // Where the largest window is drawn larger than that already, it is that.
  assert.deepEqual(await run(of(500, 700), { close: "near", places: parsePlaces("2250x4000") }), [608, "Focus 1 (at 2 s, 900, 500): followed from 0.00 to 12.00 s, 500 by 700 pixels. It is so large that it takes the largest window in 9:16.", { "9:16": 3.7 }]);
  const little = { info: { ...INFO, video: { ...INFO.video, displayWidth: 640, displayHeight: 360 } }, picture: { x: 0, y: 0, w: 640, h: 360 } };
  const { shots, focus } = await focusOn({ at: 2, x: 300, y: 180 }, { it: () => ({ x: 300, y: 180, w: 40, h: 60 }) }, { close: "near", ...little });
  assert.ok(shots[0].windows["9:16"].h >= 358, `${JSON.stringify(shots[0].windows["9:16"])}`);
  assert.equal(focus.shots[0].words.join(" "), "Focus 1 (at 2 s, 300, 180): followed from 0.00 to 12.00 s, 40 by 60 pixels. In 9:16 the largest window is drawn 5.3 times as large as filmed already, so it is not made smaller.");
  assert.match((await run(of(800, 300), {}))[1], /It is too wide for a 9:16 window: 608 of its 800 pixels show\. Its middle is kept; to keep another part of it, as the head, point at that part and give its w and h\.$/);
});

// ─── the way of a window ───────────────────────────────────────────────────

// A thing that goes from place to place at up to `speed` pixels a second and
// stops here and there, up to `arms` pixels wider and narrower as it goes,
// each look a pixel or two off, seeded: its box at each of `fps` frames a
// second for 12 s.
function walk(seed, { speed, fps, size = [70, 170], arms: longest = 50 }) {
  let s = seed * 7919;
  const random = () => (s = (s * 48271) % 2147483647) / 2147483647;
  const way = (from, to, most) => {
    let x = from + random() * (to - from);
    let [v, goal, wait] = [0, x, 0];
    return () => {
      if (wait <= 0 && Math.abs(goal - x) < 10) [wait, goal] = [random() * 1.5, from + random() * (to - from)];
      wait -= 1 / fps;
      const want = wait > 0 ? 0 : clamp((goal - x) * 3, -most, most);
      v += clamp(want - v, -2500 / fps, 2500 / fps);
      return (x += v / fps) + (random() - 0.5) * 3;
    };
  };
  const [x, y, arms] = [way(60, 1860, speed), way(120, 960, speed / 3), way(0, longest, 120)];
  return Array.from({ length: 12 * fps }, () => {
    const box = around({ x: x(), y: y(), w: size[0] + arms(), h: size[1] });
    return [clamp(box[0], 0, 1920), clamp(box[1], 0, 1080), clamp(box[2], 0, 1920), clamp(box[3], 0, 1080)];
  });
}

// Eyes that saw the box of each frame in `boxes`.
const eyesFor = (boxes, fps) => ({ looksFor: () => fps, follow: async (scene, [p]) => ({ still: true, outlines: [{ point: p.i, box: boxes[0], how: "given" }], looks: boxes.map((box, i) => ({ t: i / fps, box, point: p.i, state: "sure" })), joins: [], doubts: [] }) });

test("over walks and sprints the thing is whole in every frame, the window never leaves the picture, and it goes calmly on few points", async () => {
  for (const [speed, close, steady, calm] of [[250, "medium", 0.6, 30], [250, 540, 0.6, 30], [700, 540, 0.6, 140], [700, "wide", 0.6, 60], [700, 540, 3, 140], [700, 540, 0.2, 180]]) {
    const changes = [];
    for (let seed = 1; seed <= 12; seed++) {
      const fps = [20, 25, 30, 60][seed % 4];
      const boxes = walk(seed, { speed, fps });
      const times = Float64Array.from(boxes, (_, i) => i / fps);
      const { shots } = await focusShots({ points: points({ at: 2, x: 900, y: 500 }), close, steady, info: INFO, name: "film.mp4", work: dir, picture: WHOLE, shots: shotsAt(0), shapes: shapesOf("9:16"), places: PLACES, times, eyes: eyesFor(boxes, fps) });
      const where = windowPath(shots, "9:16");
      const own = `seed ${seed}, ${speed} px a second, close ${close}, steady ${steady}`;
      const at = boxes.map((box, i) => {
        const win = where(times[i]);
        assert.ok(outside(box, win) <= 0.1, `${own}: at ${times[i].toFixed(2)} s the thing sticks out by ${outside(box, win).toFixed(2)} pixels`);
        assert.ok(win[0] >= -0.06 && win[1] >= -0.06 && win[0] + win[2] <= 1920.06 && win[1] + win[3] <= 1080.06, `${own}: at ${times[i].toFixed(2)} s the window is at ${win}`);
        return win[0];
      });
      for (let i = 1; i + 1 < at.length; i++) changes.push(Math.abs(at[i + 1] - 2 * at[i] + at[i - 1]) * fps);
      const path = shots[0].windows["9:16"].path;
      assert.ok(path.length <= 12 * 12, `${own}: ${path.length} points in 12 s`);
      assert.ok(path.every((k, i) => !i || k[0] - path[i - 1][0] >= 0.0395), `${own}: two points are closer than 0.04 s`);
    }
    // The change of the window's speed from one frame to the next, in all
    // but one of a hundred, in pixels a second.
    const high = changes.sort((a, b) => a - b)[Math.floor(0.99 * changes.length)];
    assert.ok(high <= calm, `${speed} px a second, close ${close}, steady ${steady}: the speed changes by ${high.toFixed(1)}`);
  }
});

test("a window the thing nearly fills goes as calmly as a larger one, not with each pixel the thing's box is off by, and one it fills cuts a hundredth of the window at most", async () => {
  const fps = 30;
  // The size asked for would cut the thing, so its window is the thing with
  // its room; then things that fill 94, 98 and 100 percent of the largest
  // window, 608 pixels wide, and one a little larger than that. A hundredth
  // of it is 6 pixels, and the points are off by half a pixel.
  for (const [size, close, cut] of [[[200, 300], 200, 0.1], [[571, 400], "wide", 0.1], [[594, 400], "wide", 6.7], [[606, 400], "wide", 6.7], [[620, 400], "wide", 6.7]]) {
    const changes = [];
    for (let seed = 1; seed <= 6; seed++) {
      const boxes = walk(seed, { speed: 250, fps, size, arms: 0 });
      const times = Float64Array.from(boxes, (_, i) => i / fps);
      const { shots } = await focusShots({ points: points({ at: 2, x: 900, y: 500 }), close, info: INFO, name: "film.mp4", work: dir, picture: WHOLE, shots: shotsAt(0), shapes: shapesOf("9:16"), places: parsePlaces("360x640"), times, eyes: eyesFor(boxes, fps) });
      const where = windowPath(shots, "9:16");
      const own = `${size} close ${close}, seed ${seed}`;
      const at = boxes.map((box, i) => {
        const win = where(times[i]);
        if (box[2] - box[0] <= win[2]) assert.ok(outside(box, win) <= cut, `${own}: at ${times[i].toFixed(2)} s the thing sticks out by ${outside(box, win).toFixed(2)} pixels`);
        return win[0];
      });
      for (let i = 1; i + 1 < at.length; i++) changes.push(Math.abs(at[i + 1] - 2 * at[i] + at[i - 1]) * fps);
      assert.ok(shots[0].windows["9:16"].path.length <= 12 * 12, `${own}: ${shots[0].windows["9:16"].path.length} points in 12 s`);
    }
    const high = changes.sort((a, b) => a - b)[Math.floor(0.99 * changes.length)];
    assert.ok(high <= 45, `${size} close ${close}: the speed changes by ${high.toFixed(1)}`);
  }
});

test("for a thing that comes into the picture and leaves it the window stands still at the edge until it is there, starts gently, and stands still again where it left", async () => {
  const [w, fps] = [120, 30];
  for (const [speed, close, steady, calm] of [[350, "medium", 0.6, 60], [350, "near", 0.6, 90], [700, "medium", 0.6, 150], [500, "near", 3, 90]]) {
    // In from the left at 2 s and out on the right, seen while most of it is
    // in the picture.
    const comes = 2 + (0.15 * w) / speed;
    const leaves = 2 + (1920 + 0.85 * w) / speed;
    const boxAt = (t) => {
      const x = (Math.min(leaves, Math.max(comes, t)) - 2) * speed - w;
      return [Math.max(0, x), 400, Math.min(1920, x + w), 660];
    };
    const times = Float64Array.from({ length: 12 * fps }, (_, i) => i / fps);
    const looks = Array.from(times, (t) => ({ t, point: 1, state: t >= comes && t <= leaves ? "sure" : "unsure", box: boxAt(t) }));
    const [x1, y1, x2, y2] = boxAt(4);
    const eyes = { looksFor: () => fps, follow: async () => ({ still: true, outlines: [{ point: 1, box: boxAt(4), how: "moves" }], looks, joins: [], doubts: [] }) };
    const { shots } = await focusShots({ points: points({ at: 4, x: (x1 + x2) / 2, y: (y1 + y2) / 2 }), close, steady, info: INFO, name: "film.mp4", work: dir, picture: WHOLE, shots: shotsAt(0), shapes: shapesOf("9:16"), places: PLACES, times, eyes });
    const where = windowPath(shots, "9:16");
    const own = `${speed} px a second, close ${close}, steady ${steady}`;
    const x = Array.from(times, (t) => where(t)[0]);
    const sways = (list) => Math.max(...list) - Math.min(...list);
    assert.ok(sways(x.filter((_, i) => times[i] < comes)) <= 0.2 && sways(x.filter((_, i) => times[i] > leaves)) <= 0.2, `${own}: it sways by ${sways(x.filter((_, i) => times[i] < comes))} before and ${sways(x.filter((_, i) => times[i] > leaves))} after`);
    for (const t of times) if (t >= comes && t <= leaves) assert.ok(outside(boxAt(t), where(t)) <= 0.1, `${own}: at ${t.toFixed(2)} s the thing sticks out by ${outside(boxAt(t), where(t)).toFixed(2)} pixels`);
    const changes = x.slice(1, -1).map((v, i) => Math.abs(x[i + 2] - 2 * v + x[i]) * fps);
    assert.ok(Math.max(...changes) <= calm, `${own}: the speed changes by ${Math.max(...changes).toFixed(1)}`);
  }
});

// Two things for the glides: one that walks to and fro on the left, one that
// stands on the right.
const PAIR = { walker: (t) => ({ x: 500 + 200 * Math.sin(t), y: 500 + 60 * Math.sin(t / 2), w: 90, h: 200 }), post: () => ({ x: 1500, y: 700, w: 120, h: 160 }) };
const onIt = (name, at, more = {}) => ({ at, x: PAIR[name](at).x, y: PAIR[name](at).y, ...more });

test("a thing that rushes by is whole from the first look that is sure of it to the last", async () => {
  // Over 2,000 pixels a second as it is first seen and slower from there on,
  // in 24 frames a second, which fall between the moments a path is made of.
  // Before the first and after the last it stays where it was seen.
  const boxAt = (t) => {
    const s = clamp(t, 1 / 24, 46 / 24);
    return around({ x: 900 + 300 * Math.exp(-8 * (s - 1 / 24)), y: 500, w: 90, h: 90 });
  };
  const times = Float64Array.from({ length: 49 }, (_, i) => i / 24);
  const looks = Array.from(times, (t, i) => ({ t, point: 1, state: i > 0 && i < 47 ? "sure" : "unsure", box: boxAt(t) }));
  const eyes = { looksFor: () => 24, follow: async () => ({ still: true, outlines: [{ point: 1, box: boxAt(1), how: "given" }], looks, joins: [], doubts: [] }) };
  const { shots } = await focusOn({ at: 1, x: 900, y: 500 }, {}, { eyes, times, info: { video: { ...INFO.video, fps: 24 }, duration: 49 / 24 }, shots: [{ ...shotsAt(0)[0], end: 49 / 24 }] });
  const where = windowPath(shots, "9:16", { fps: 24 });
  for (const { t, state, box } of looks) if (state === "sure") assert.ok(outside(box, where(t)) <= 0.5, `at ${t.toFixed(3)} s it sticks out by ${outside(box, where(t)).toFixed(2)} pixels`);
});

test("the window glides to a point that is something else and is there at that point's second, with the thing before whole until the glide starts, at one pace with no jump", async () => {
  const { shots, focus } = await focusOn([onIt("walker", 1), onIt("post", 6, { close: "near" })], PAIR);
  const win = shots[0].windows["9:16"];
  const where = windowPath(shots, "9:16");
  assert.deepEqual([win.w, win.h], [322, 572], "as wide as its widest moment");
  let last = null;
  let first = null;
  for (let i = 0; i < 360; i++) {
    const t = i / 30;
    const at = where(t);
    if (t >= 6) {
      assert.ok(outside(around(PAIR.post(t)), at) <= 0.5, `the post is cut at ${t}`);
      assert.ok(Math.abs(at[2] - 270) <= 0.1, `at ${t} the window is ${at[2]} wide`);
    }
    if (outside(around(PAIR.walker(t)), at) > 0.5 && first === null) first = t;
    if (last) assert.ok(Math.hypot(at[0] - last[0], at[1] - last[1]) < 110 && Math.abs(at[2] - last[2]) < 25, `a jump at ${t}: ${last} to ${at}`);
    last = at;
  }
  assert.ok(first >= 6 - 1.3 && first < 6, `the walker is cut first at ${first}`);
  assert.deepEqual(focus.shots[0].joins, [{ point: 2, how: "moved", at: 6 }]);
  assert.match(focus.shots[0].words[1], /^Focus 2 \(at 6 s, 1500, 700\): followed from 6\.00 to 12\.00 s, 120 by 160 pixels\. The window glides to it from [45]\.\d\d s on and is there at 6\.00 s\. /);

  // To a held place, which takes no eyes, and back: each at its second.
  const held = await focusOn([onIt("walker", 1), { at: 5, x: 1500, y: 300, hold: true }, onIt("walker", 8)], PAIR);
  const path = windowPath(held.shots, "9:16");
  for (const t of [5, 6, 6.6]) {
    const [x, y, w, h] = path(t);
    assert.ok(Math.abs(x + w / 2 - 1500) <= 1 && Math.abs(y + h / 2 - Math.max(300, h / 2)) <= 1, `held at ${t}: ${[x, y, w, h]}`);
  }
  // The words say from when to when it is held, which ends where the glide
  // to the next point starts.
  const until = Number(/^Focus 2 \(at 5 s, 1500, 300\): held from 5\.00 to (\d\.\d\d) s\. /.exec(held.focus.shots[0].words[1])[1]);
  assert.ok(until > 6.6 && until < 7.2, `held until ${until}`);
  assert.ok(held.focus.shots[0].words[2].includes(`The window glides to it from ${until.toFixed(2)} s on and is there at 8.00 s.`), held.focus.shots[0].words[2]);
  assert.ok(Math.abs(path(until - 0.02)[0] - path(5)[0]) <= 1 && Math.abs(path(until + 0.2)[0] - path(5)[0]) > 5, "it leaves then");
  for (const t of [0, 2, 3.6, 8, 9, 11.9]) assert.ok(outside(around(PAIR.walker(t)), path(t)) <= 0.5, `the walker is cut at ${t}`);
});

test("a glide takes the longer the more of the window it goes by, however large the picture is: never over two windows a second for one to a place near by", async () => {
  const small = { it: () => ({ x: 900, y: 500, w: 60, h: 200 }) };
  const { shots } = await focusOn([{ at: 1, x: 900, y: 500 }, { at: 6, x: 680, y: 500, hold: true, close: 600 }], small);
  const where = windowPath(shots, "9:16");
  let fastest = 0;
  for (let t = 4; t < 6; t += 0.02) fastest = Math.max(fastest, Math.abs(where(t + 0.02)[0] + where(t + 0.02)[2] / 2 - where(t)[0] - where(t)[2] / 2) / 0.02 / where(t)[2]);
  assert.ok(fastest > 1 && fastest < 1.8, `${fastest.toFixed(2)} windows a second`);
});

test("points on one thing whose ways meet give one way with no glide between them, and a window that only changes its size does so by the later point's second", async () => {
  const one = await focusOn(onIt("walker", 1), PAIR);
  const two = await focusOn([onIt("walker", 1), onIt("walker", 7)], PAIR);
  assert.deepEqual(two.shots[0].windows["9:16"].path, one.shots[0].windows["9:16"].path);
  assert.match(two.focus.shots[0].words[1], /^Focus 2 \(.*\): followed from 4\.00 to 12\.00 s, 90 by 200 pixels\. The way back from it met the way of focus 1 at 4\.00 s, and the window changes over there\./);
  const nearer = await focusOn([onIt("walker", 1, { close: "wide" }), onIt("walker", 7, { close: "near" })], PAIR);
  const where = windowPath(nearer.shots, "9:16");
  assert.deepEqual([where(5.4)[2], where(7)[2], where(11)[2]], [608, 270, 270]);
  for (let t = 0; t < 12; t += 1 / 30) assert.ok(outside(around(PAIR.walker(t)), where(t)) <= 0.5, `the walker is cut at ${t}`);
});

test("a thing that stands still, or trembles by a pixel or two, leaves the window where it is", async () => {
  let s = 5;
  const random = () => (s = (s * 48271) % 2147483647) / 2147483647 - 0.5;
  const boxes = Array.from({ length: 360 }, () => around({ x: 900 + 3 * random(), y: 500 + 3 * random(), w: 200 + 3 * random(), h: 300 + 3 * random() }));
  const { shots } = await focusOn({ at: 2, x: 900, y: 500 }, {}, { eyes: eyesFor(boxes, 30) });
  assert.equal(shots[0].windows["9:16"].path.length, 1);
  assert.equal(moves(shots[0].windows["9:16"]), false);
});

test("where a thing is lost or fits no window nothing jumps: the window goes along the way the eyes give, and the middle of a thing too wide stays in the middle", async () => {
  const doubts = [{ from: 4, to: 6.5, point: 1, why: "lost" }];
  const lost = await focusOn(onIt("walker", 1), PAIR, { eyes: eyesOn(PAIR, { doubts }) });
  assert.deepEqual(lost.focus.shots[0].doubts, doubts);
  assert.equal(lost.focus.shots[0].words[1], "Focus 1 was lost from 4.00 to 6.50 s; the window went on along the way between. Look at followed.png, and give one more point at 6.5 s if it holds something else there.");
  const wide = { it: (t) => ({ x: 900 + 40 * t, y: 500, w: 900, h: 300 }) };
  const { shots } = await focusOn({ at: 2, x: 980, y: 500 }, wide);
  const where = windowPath(shots, "9:16");
  for (let t = 1; t < 11; t += 0.5) assert.ok(Math.abs(where(t)[0] + 304 - wide.it(t).x) < 14, `at ${t} the window's middle is at ${where(t)[0] + 304}`);
});

// ─── shots ─────────────────────────────────────────────────────────────────

test("each shot is followed by its own points and the others keep their windows: one shot after another, from the end of its fade, a point read just before a cut for the shot after it", async () => {
  const shots = shotsAt(0, 4, 8);
  shots[1].fade = 0.5;
  const eyes = eyesOn(PAIR);
  const { shots: out, focus } = await focusOn([onIt("walker", 9), onIt("walker", 4.2), onIt("walker", 7.96, { hold: true, w: 90, h: 200 })], PAIR, { shots, eyes });
  assert.deepEqual(eyes.asked.rates, [[8, 30]], "the eyes are asked once, for the shots with points");
  assert.deepEqual(eyes.asked.follows.map(({ scene, points: own }) => [scene.shot, own.map((p) => [p.i, p.at, p.hold])]), [
    [{ n: 2, start: 4.5, end: 8 }, [[2, 4.5, false]]],
    [{ n: 3, start: 8, end: 12 }, [[3, 8, true], [1, 9, false]]],
  ]);
  const [{ scene }] = eyes.asked.follows;
  assert.deepEqual([scene.name, scene.work, scene.picture, scene.rate, scene.times.length, typeof scene.log], ["film.mp4", dir, WHOLE, 30, 360, "function"]);
  assert.deepEqual(out[0], shots[0]);
  assert.deepEqual(out.map((s) => [s.n, s.start, s.end, s.cut, s.fade]), shots.map((s) => [s.n, s.start, s.end, s.cut, s.fade]));
  assert.deepEqual(out.slice(1).map((s) => s.windows["9:16"].path[0][0]), [4, 8], "a window's way starts with its shot");
  assert.deepEqual(focus.words, ["Shot 1 (0.00 to 4.00 s) has no point, so its windows were planned as without focus. Give it a point too where the thing is in its picture."]);
  assert.deepEqual(focus.shots.map((s) => s.shot), [2, 3]);
  assert.deepEqual(focus.points, [onIt("walker", 9), onIt("walker", 4.2), onIt("walker", 7.96, { w: 90, h: 200, hold: true })].map((p) => ({ ...p, x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 })), "the points as they were given");
});

test("of two points that come to one frame, as in a fade or past the picture's last frame, the later one counts, and the words name both", async () => {
  const shots = shotsAt(0, 4);
  shots[1].fade = 0.5;
  const eyes = eyesOn(PAIR);
  const { focus } = await focusOn([onIt("walker", 4.1), onIt("post", 4.4), onIt("walker", 11.97), onIt("post", 12.03)], PAIR, { shots, eyes });
  assert.deepEqual(eyes.asked.follows.map(({ points: own }) => own.map((p) => [p.i, p.at])), [[[2, 4.5], [4, 11.967]]]);
  assert.deepEqual(focus.shots[0].words.slice(0, 2), [
    `Focus 1 (at 4.1 s, ${points(onIt("walker", 4.1))[0].x}, ${points(onIt("walker", 4.1))[0].y}) was left out: focus 2 comes to the same frame of shot 2.`,
    `Focus 3 (at 11.97 s, ${points(onIt("walker", 11.97))[0].x}, ${points(onIt("walker", 11.97))[0].y}) was left out: focus 4 comes to the same frame of shot 2.`,
  ]);
});

test("the words name each doubt with its second and what to do, a square that is a guess, and the shots without a point", async () => {
  const say = async (doubts, focus = onIt("walker", 1), more = {}) => (await focusOn(focus, PAIR, { eyes: eyesOn(PAIR, { doubts }), ...more })).focus;
  const doubt = async (from, to, why) => (await say([{ from, to, point: 1, why }])).shots[0].words.slice(1);
  assert.deepEqual(await doubt(4, 5.02, "gone"), ["Focus 1 left the picture at 4.00 s and is followed again from 5.02 s. Look at followed.png, and give one more point at 5.1 s if it holds something else there."]);
  assert.deepEqual(await doubt(4, 12, "gone"), ["Focus 1 left the picture at 4.00 s and was not found again in shot 1, so the window stays where it left. Look at followed.png, and give one more point where it is seen again, if it comes back, or for what to look at from there on."]);
  assert.deepEqual(await doubt(4, 12, "lost"), ["Focus 1 was lost at 4.00 s and not found again in shot 1, so the window stays where it was last seen. Look at followed.png, and give one more point where it is seen again."]);
  assert.deepEqual(await doubt(4, 4.9, "lost"), [], "a gap under a second is not spoken of");
  assert.deepEqual(await doubt(7.31, 12, "parted"), ["From 7.31 to 12.00 s focus 1 may be something else that looks like it. Look at followed.png, and give one more point at 8.4 s if it holds something else there."]);
  // Where the eyes know a second at which it stands clear of the other one,
  // it is that; and what was lost after they met is told with it.
  const met = async (doubts, focus) => (await say(doubts.map(([from, to, why, clear]) => ({ from, to, point: 1, why, ...(why === "parted" ? { clear } : {}) })), focus)).shots[0].words.slice(1);
  const clear = "Look at followed.png, and give one more point at 8.8 s, where it stands clear of the other one, if it holds something else there.";
  assert.deepEqual(await met([[7.31, 12, "parted", 8.72]]), [`From 7.31 to 12.00 s focus 1 may be something else that looks like it. ${clear}`]);
  assert.deepEqual(await met([[7.31, 12, "parted", 8.72], [9, 9.4, "lost"], [10, 12, "gone"]]), [`From 7.31 to 12.00 s focus 1 may be something else that looks like it. Nothing was seen of that from 10.00 to 12.00 s. ${clear}`]);
  assert.match((await met([[2, 12, "parted", null], [3, 4, "lost"], [5, 6, "lost"], [7, 8, "lost"], [9, 10, "lost"], [11, 12, "gone"]]))[0], /Nothing was seen of that from 3\.00 to 4\.00 s, from 5\.00 to 6\.00 s, from 7\.00 to 8\.00 s and 2 more times\. /);
  // Before the shot's first point: what comes into the picture only later, is
  // not seen earlier, or may be something else until then.
  const early = async (...doubts) => (await say(doubts.map(([from, to, why]) => ({ from, to, point: 1, why })), onIt("walker", 6))).shots[0].words.slice(1);
  assert.deepEqual(await early([0, 3, "gone"]), ["Focus 1 comes into the picture at 3.00 s, so until then the window waits where it comes in. Give one more point for what to look at before."]);
  assert.deepEqual(await early([0, 3, "lost"]), ["Focus 1 was not found before 3.00 s, so until then the window stays where it was first seen. Look at followed.png, and give one more point where it is seen before that."]);
  assert.deepEqual(await early([0, 3, "parted"]), ["From 0.00 to 3.00 s focus 1 may be something else that looks like it. Look at followed.png, and give one more point at 2 s if it holds something else there."]);
  // Lost, and then found as what may be something else: asked for once.
  assert.deepEqual(await early([7, 9, "lost"], [9, 12, "parted"]), ["Focus 1 was lost from 7.00 to 9.00 s; the window went on along the way between.", "From 9.00 to 12.00 s focus 1 may be something else that looks like it. Look at followed.png, and give one more point at 10 s if it holds something else there."]);
  assert.deepEqual(await early([0, 2, "parted"], [2, 4, "gone"]), ["From 0.00 to 2.00 s focus 1 may be something else that looks like it. Look at followed.png, and give one more point at 1 s if it holds something else there.", "Focus 1 left the picture at 2.00 s and is followed again from 4.00 s."]);
  // Not found again before the next point.
  const until = async (why) => (await say([{ from: 4, to: 7, point: 1, why }], [onIt("walker", 1), onIt("post", 7)])).shots[0].words[2];
  assert.equal(await until("lost"), "Focus 1 was lost at 4.00 s and not found again before focus 2 takes over at 7.00 s, so the window stays where it was last seen. Look at followed.png, and give one more point where it is seen again.");
  assert.equal(await until("gone"), "Focus 1 left the picture at 4.00 s and was not found again before focus 2 takes over at 7.00 s, so the window stays where it left.");
  // The line of the point itself says when it was followed: not while it was
  // out of sight at either end.
  const stretch = async (doubts, focus = onIt("walker", 6)) => (await say(doubts.map(([from, to, why]) => ({ from, to, point: 1, why })), focus)).shots[0].words.map((w) => (w.match(/: followed from (\S+) to (\S+) s,/) || []).slice(1).map(Number)).filter((w) => w.length);
  assert.deepEqual(await stretch([]), [[0, 12]]);
  assert.deepEqual(await stretch([[0, 3, "gone"], [9.5, 12, "lost"]]), [[3, 9.5]]);
  assert.deepEqual(await stretch([[7, 9, "lost"], [11, 12, "parted"]]), [[0, 12]], "a gap on the way, or what may be something else, is no end");
  assert.deepEqual(await stretch([[4, 7, "lost"]], [onIt("walker", 1), onIt("post", 7)]), [[0, 4], [7, 12]]);
  const guess = await say([], { at: 3, x: 1000, y: 100 });
  assert.equal(guess.shots[0].words[0], "Focus 1 (at 3 s, 1000, 100): followed from 0.00 to 12.00 s. The kit could not tell the outline of what is there, so it followed a square of 86 pixels. Give w and h, read from the ruler of its look page, for a window that fits it. A closer window would be drawn more than 4 times as large as filmed, so in 9:16 it is 480 lines high.");
  const many = await say([], onIt("walker", 1), { shots: Array.from({ length: 15 }, (_, i) => ({ ...shotsAt(0)[0], n: i + 1, start: i * 0.8, end: (i + 1) * 0.8 })) });
  assert.match(many.words[0], /^Shots 1 \(0\.00 to 0\.80 s\), 3 \(1\.60 to 2\.40 s\), .*, 13 \(9\.60 to 10\.40 s\) and 2 more have no point, so their windows were planned as without focus\. Give each of them a point too where the thing is in its picture\.$/);
});

// ─── crop.json ─────────────────────────────────────────────────────────────

const written = (shots, shapes, more = {}) => JSON.parse(JSON.stringify(cropJson({ version: "test", video: "film.mp4", info: INFO, data: { width: 1920, height: 1080, picture: WHOLE }, shots, shapes, cover: 2, ...more })));
const readBack = (raw, shapes) => readCrop(raw, { width: 1920, height: 1080, duration: 12, shapes });

test("crop.json holds a path whose fourth number is the window's width, and reads back to the same windows; what it says of focus and look is read by no run", async () => {
  const shapes = shapesOf("9:16", "1:1", "16:9");
  const { shots, focus } = await focusOn([onIt("walker", 1, { close: "wide" }), onIt("post", 6, { close: "near" })], PAIR, { shapes });
  const raw = written(shots, shapes, { focus, look: [{ page: "look.png", shot: 1, at: 6, still: true, things: [] }] });
  assert.deepEqual(Object.keys(raw).slice(7, 10), ["mode", "focus", "look"]);
  assert.deepEqual(raw.focus.points, [onIt("walker", 1, { close: "wide" }), { at: 6, x: 1500, y: 700, close: "near" }].map((p) => ({ ...p, x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 })));
  for (const key of Object.keys(shapes)) assert.ok(raw.shots[0].windows[key].path.every((k) => k.length === 4), `${key}: every point has its width`);
  assert.equal(raw.shots[0].windows["16:9"].mode, "follow", "a window of the picture's own shape that zooms is a window");
  const back = readBack(raw, shapes);
  assert.deepEqual(back.shots.map((s) => s.windows), raw.shots.map((s) => s.windows));
  for (const key of Object.keys(shapes)) {
    const [a, b] = [windowPath(shots, key), windowPath(back.shots, key)];
    for (let t = 0; t < 12; t += 0.1) assert.deepEqual(a(t), b(t), `${key} at ${t}`);
  }
  for (const more of [{ focus: { points: "none", shots: 7 }, look: "a cat" }, { focus: null, look: null }]) assert.deepEqual(readBack({ ...raw, ...more }, shapes).shots, back.shots);
});

test("a width typed into one point of a path is followed there, bounds it, and a point with three numbers has the window's own", () => {
  const shapes = shapesOf("9:16", "16:9");
  const raw = (windows) => ({ reframekit: "test", width: 1920, height: 1080, cover: 1, shots: [{ start: 0, end: 12, windows }] });
  const read = (path, wide = [[0, 0, 0]]) => readBack(raw({ "9:16": { mode: "follow", path }, "16:9": { path: wide } }), shapes).shots[0].windows;
  const zoom = read([[0, 600, 0], [4, 700, 200, 304], [8, 700, 200, 304], [12, 600, 0, null]]);
  assert.deepEqual(zoom["9:16"].path, [[0, 600, 0], [4, 700, 200, 304], [8, 700, 200, 304], [12, 600, 0]]);
  const where = windowPath([{ n: 1, start: 0, end: 12, fade: 0, windows: zoom }], "9:16");
  assert.deepEqual([where(0), where(6)], [[600, 0, 608, 1080], [700, 200, 304, 540]]);
  assert.ok(where(2)[2] < 608 && where(2)[2] > 304 && Math.abs(where(2)[3] - (where(2)[2] * 1080) / 608) < 1e-6);
  // One that would leave the picture is moved into it, wider than the
  // window is as wide as it.
  assert.deepEqual(read([[0, 1900, 900, 304], [5, 0, 0, 5000]])["9:16"].path, [[0, 1616, 540, 304], [5, 0, 0, 608]]);
  assert.deepEqual(zoom["16:9"], { mode: "full" });
  assert.deepEqual(read([[0, 0, 0]], [[0, 0, 0], [6, 480, 270, 960]])["16:9"].path, [[0, 0, 0], [6, 480, 270, 960]]);
  assert.throws(() => read([[0, 0, 0], [3, 0, 0, "wide"]]), { message: "crop.json: shot 1, 9:16: path point 2's fourth number is the window's width at that moment" });
  // Next to no width is a typing error, or a value that is no number, in a
  // window of the picture's own shape too.
  for (const width of [0, -300, "", true, false, 15.9]) {
    assert.throws(() => read([[0, 0, 0], [3, 0, 0, width]]), { message: "crop.json: shot 1, 9:16: path point 2's fourth number, the window's width at that moment, is at least 16" }, JSON.stringify(width));
    assert.throws(() => read([[0, 0, 0]], [[0, 0, 0, width]]), { message: "crop.json: shot 1, 16:9: path point 1's fourth number, the window's width at that moment, is at least 16" }, JSON.stringify(width));
  }
  assert.deepEqual(read([[0, 0, 0, 16]])["9:16"].path, [[0, 0, 0, 16]]);
});

test("the zoom from a second on that README and SKILL.md show holds the largest window, the whole picture in its own shape and the middle of it in 9:16, and is on the corner at its last second", async () => {
  const texts = ["README.md", "skills/reframekit/SKILL.md"].map((file) => fs.readFileSync(path.join(__dirname, "..", file), "utf8"));
  const [a, b] = texts.map((text) => text.match(/`(\[\{"at": 0, .*?\}\])`/)[1]);
  assert.equal(a, b);
  const info = { ...INFO, video: { ...INFO.video, displayWidth: 1280, displayHeight: 720 } };
  const { shots } = await focusOn(JSON.parse(a), {}, { info, picture: { x: 0, y: 0, w: 1280, h: 720 }, shapes: shapesOf("16:9", "9:16"), eyes: { looksFor: () => 30, follow: async (scene, given) => ({ still: true, outlines: given.map((p) => ({ point: p.i, box: [p.x, p.y, p.x, p.y], how: "guess" })), joins: [{ point: 2, how: "moved", at: 3.3 }], doubts: [], looks: Array.from({ length: 360 }, (_, i) => ({ t: i / 30, point: i / 30 < 3.3 ? 1 : 2, state: "held", box: i / 30 < 3.3 ? [640, 360, 640, 360] : [0, 719, 0, 719] })) }) } });
  const where = windowPath(shots, "16:9");
  for (let t = 0; t <= 2; t += 0.1) assert.deepEqual(where(t).map(Math.round), [0, 0, 1280, 720], `${t} s`);
  for (const t of [3.3, 5, 11]) {
    const [x, y, w, h] = where(t);
    assert.ok(x < 0.5 && w < 700 && Math.abs(y + h - 720) < 1, `${t} s: ${where(t)}`);
  }
  assert.ok(where(2.7)[2] < 1270 && where(2.7)[2] > where(3.3)[2] + 10, `${where(2.7)}`);
  const upright = windowPath(shots, "9:16");
  for (let t = 0; t <= 2; t += 0.1) {
    const [x, y, w, h] = upright(t);
    assert.ok(Math.abs(x + w / 2 - 640) <= 1 && Math.round(y) === 0 && Math.round(w) === 406 && Math.round(h) === 720, `9:16 at ${t} s: ${upright(t)}`);
  }
  for (const text of texts) {
    assert.match(text, /shows the largest window until about 2 s and is on the picture's bottom left corner at 3\.3 s/);
    assert.match(text, /In 9:16,? .*?it is the middle of the picture at its full height, 406 of the 1280 pixels across/);
  }
});

test("README and SKILL.md say that before a plain wall a moving camera can be taken for a still one, and to give the size there", () => {
  for (const file of ["README.md", "skills/reframekit/SKILL.md"]) {
    const text = fs.readFileSync(path.join(__dirname, "..", file), "utf8");
    const [said] = text.match(/In front of a plain wall or an even lawn[^\n]*/) || [""];
    assert.match(said, /can be taken for one that stands still.*has a number too.*without `w` and `h`.*give the size there/, file);
  }
});

test("README and SKILL.md give the window of a place held without a size as it comes out: medium 60% as wide as the largest one, near 35%", () => {
  const wide = { w: 1280, h: 720 };
  assert.deepEqual(["medium", "near", "wide"].map((close) => widthFor(close, null, wide, 0).w / wide.w), [0.6, 0.35, 1]);
  // On a small thing the bound of 4 times as large as filmed gives both the
  // same window.
  assert.deepEqual(["medium", "near"].map((close) => widthFor(close, { w: 46, h: 96 }, { w: 406, h: 720 }, 270)), Array(2).fill({ w: 270, bound: "least", over: false }));
  for (const file of ["README.md", "skills/reframekit/SKILL.md"]) assert.match(fs.readFileSync(path.join(__dirname, "..", file), "utf8"), /held without a size [^.]*`medium` is 60% as wide as the largest window and `near` 35%\./, file);
});

// ─── look.png and followed.png ─────────────────────────────────────────────

const apart = (n, start, end, more = {}) => ({ n, start, end, fade: 0, windows: { "9:16": pad(start), "1:1": { mode: "follow" } }, ...more });
const cropped = (n, start, end, more = {}) => ({ n, start, end, fade: 0, windows: { "9:16": { mode: "follow" }, "1:1": { mode: "follow" } }, ...more });

test("a plan has a look page of each shot, up to eight, the padded ones first and then the longest; a render has those of the shots padded because what moves is far apart; look names its own", () => {
  const shots = [cropped(1, 0, 3), apart(2, 3, 5), cropped(3, 5, 12, { fade: 1 })];
  const of = (options) => {
    const { pages, rest } = pagesFor(options);
    return [pages.map((p) => [p.file, p.shot.n, p.at]), rest];
  };
  assert.deepEqual(of({ shots, plan: true }), [[["look.png", 1, 1.5], ["look-2.png", 2, 4], ["look-3.png", 3, 9]], 0]);
  assert.deepEqual(of({ shots }), [[["look.png", 2, 4]], 0]);
  assert.deepEqual(of({ shots: [shots[0]] }), [[], 0]);
  assert.deepEqual(of({ shots, look: [3, 4.999, 11] }), [[["look.png", 2, 3], ["look-2.png", 3, 5], ["look-3.png", 3, 11]], 0]);
  // One asked for past a shot's last frame is that frame, not the first of
  // the next shot, and at the video's end not a page without a picture.
  assert.deepEqual(of({ shots, look: [2.99, 4.99, 12.04], fps: 25 }), [[["look.png", 1, 2.94], ["look-2.png", 2, 4.94], ["look-3.png", 3, 11.94]], 0]);
  assert.deepEqual(of({ shots, look: [9, 12], held: { from: 8 }, fps: 120 }), [[["look.png", 3, 7.98]], 0]);
  // Twelve shots, of them the fourth padded and the last the longest.
  const many = Array.from({ length: 12 }, (_, i) => (i === 3 ? apart : cropped)(i + 1, i, i === 11 ? 15 : i + 1));
  assert.deepEqual(of({ shots: many, plan: true }), [[1, 2, 3, 4, 5, 6, 7, 12].map((n, i) => [i ? `look-${i + 1}.png` : "look.png", n, n === 12 ? 13 : n - 0.5]), 4]);
  // A picture that ends before the sound: its last frame.
  assert.deepEqual(of({ shots: [cropped(1, 0, 12)], plan: true, held: { from: 4 }, fps: 30 }), [[["look.png", 1, 3.95]], 0]);
  // With focus: the second to give one more point at, and where a size is
  // asked for, then the shots without a point, then those with.
  const sure = (...at) => at.map((t) => ({ t, point: 1, state: "sure" }));
  const seen = [{ shot: shots[2], points: [], looks: sure(6, 8, 9.13, 10, 10.4), still: true, guessed: [{ from: 6.2 }], doubts: [{ from: 8, to: 9.13, point: 1, why: "lost" }, { from: 10, to: 10.4, point: 1, why: "gone" }, { from: 11.51, to: 12, point: 1, why: "parted" }] }];
  assert.deepEqual(of({ shots, seen }), [[["look.png", 2, 4], ["look-2.png", 3, 6.2], ["look-3.png", 3, 9.2], ["look-4.png", 3, 11.8]], 0]);
  // One not there before a second: its shot's start, to point at something
  // else there. One that left for good: where it left; one that was lost for
  // good: a second after that, or halfway to where its turn ends, as a point
  // at the end of it would hold for no more than its last frame.
  const round = (doubt, ...at) => of({ shots, seen: [{ ...seen[0], guessed: [], looks: sure(...at), doubts: [{ point: 1, ...doubt }] }] })[0].slice(1).map(([, , t]) => t);
  assert.deepEqual([round({ from: 6, to: 8, why: "gone" }, 8, 11), round({ from: 8.04, to: 12, why: "gone" }, 6, 8), round({ from: 8.04, to: 12, why: "lost" }, 6, 8), round({ from: 8.04, to: 9.24, why: "lost" }, 6, 8)], [[6], [8.1], [9.1], [8.7]]);
  // One that may be another thing: not where the two are over each other,
  // but where they stand clear, else about a second after or before; what
  // was lost within that has no page of its own.
  assert.deepEqual([round({ from: 8, to: 12, why: "parted", clear: 9.34 }, 6, 7), round({ from: 8, to: 12, why: "parted", clear: null }, 6, 7), round({ from: 6, to: 9, why: "parted", clear: null }, 10, 11), round({ from: 6, to: 9, why: "parted", clear: 6.51 }, 10, 11)], [[9.4], [9], [8], [6.6]]);
  assert.deepEqual(of({ shots, seen: [{ ...seen[0], guessed: [], looks: sure(6, 7), doubts: [{ from: 8, to: 12, point: 1, why: "parted", clear: 9.3 }, { from: 10, to: 12, point: 1, why: "gone" }] }] })[0].slice(1), [["look-2.png", 3, 9.3]]);
  assert.deepEqual(of({ shots, seen: [{ ...seen[0], guessed: [], doubts: [] }], plan: true }), [[["look.png", 1, 1.5], ["look-2.png", 2, 4], ["look-3.png", 3, 9]], 0]);
});

test("the things of all pages are numbered from left to right and on from page to page, none where the camera moves, and the words give each its point, ready for focus, and its size, and say where each of several shots starts and ends", async () => {
  const shots = [cropped(1, 0, 4), cropped(2, 4, 8, { fade: 0.4 }), cropped(3, 8, 12)];
  const { pages } = pagesFor({ shots, plan: true });
  // In the third shot the camera moves.
  const eyes = eyesOn(PAIR);
  const { thingsAt } = eyes;
  eyes.thingsAt = async (scene, at) => (scene.shot.n === 3 ? { still: false, things: [] } : thingsAt(scene, at));
  const looks = await lookAt(pages, { info: INFO, name: "film.mp4", work: dir, picture: WHOLE, eyes });
  assert.deepEqual(eyes.asked.things, [[1, 2], [2, 6.2]]);
  assert.deepEqual(looks.map((p) => [p.file, p.still, p.things.map((t) => [t.n, t.x, t.y])]), [["look.png", true, [[1, 682, 550], [2, 1500, 700]]], ["look-2.png", true, [[3, 483, 502], [4, 1500, 700]]], ["look-3.png", false, []]]);
  const json = looks.map((p) => ({ page: p.file, shot: p.shot.n, at: p.at, still: p.still, things: p.things }));
  assert.deepEqual(json.map((p) => pageWords(p, shots)), [
    'look.png: shot 1 (0.00 to 4.00 s) at 2.00 s. What moves there, each with its point: 1 "2 682,550" (90 by 200 pixels); 2 "2 1500,700" (120 by 160 pixels).',
    'look-2.png: shot 2 (4.00 to 8.00 s) at 6.20 s. What moves there, each with its point: 3 "6.2 483,502" (90 by 200 pixels); 4 "6.2 1500,700" (120 by 160 pixels).',
    "look-3.png: shot 3 (8.00 to 12.00 s) at 10.00 s. The camera moves there, so nothing is numbered.",
  ]);
  // The one shot of a video is the whole of it, so its span says nothing.
  assert.match(pageWords(json[0], shots.slice(0, 1)), /^look\.png: shot 1 at 2\.00 s\. /);
  // How many smaller ones have no number is said, in crop.json too.
  const full = await lookAt(pages.slice(0, 1), { info: INFO, name: "film.mp4", work: dir, picture: WHOLE, eyes: { ...eyes, thingsAt: async (scene, at) => ({ ...(await thingsAt(scene, at)), more: 3 }) } });
  assert.deepEqual(pagesAsJson(full).concat(pagesAsJson(looks)).map((p) => p.more), [3, undefined, undefined, undefined]);
  assert.match(pageWords(pagesAsJson(full)[0]), /\(120 by 160 pixels\)\. 3 smaller things that move have no number: read the place and the size of one from the ruler\.$/);
  assert.match(pageWords({ ...json[0], more: 1 }), / 1 smaller thing that moves has no number: /);
  const how = (which) => `To have the windows follow one thing, find its number on ${which} and plan again with its point as focus.`;
  const each = " Give a point for each shot the thing is in.";
  const ruler = ` On a page without numbers read the thing's place and its size from the ruler, for a point such as "10 960,540 90x210".`;
  const ask = " Where several things fit what the user asked for, show the page and ask for the number; where one does, take it.";
  assert.equal(howWords(json, WHOLE), `${how("look.png")} Number 1 is "focus": ["2 682,550"].${each}${ruler}${ask}`);
  assert.equal(howWords([{ ...json[0], things: json[0].things.slice(0, 1) }], WHOLE, null, (page) => `out/${page}`), `${how("out/look.png")} Number 1 is "focus": ["2 682,550"].`);
  assert.equal(howWords(json.slice(2), WHOLE), `To have the windows follow one thing, plan again with its point as focus: its second and its place, in the video's pixels, read from look-3.png's ruler, and after it the thing's size, like 90x210. The middle of its picture is "focus": ["10 960,540"].`);
  assert.equal(howWords(json.slice(0, 1), WHOLE, { points: [] }), 'Where followed.png shows something else, plan again with one more point in focus: that second, and the place of the right thing then, in the video\'s pixels, read from look.png. Number 1 is "2 682,550"; look draws other seconds. Where one number is on two things, give the size of the right one too, after its place, like 90x210, read from the ruler.');
  assert.deepEqual([howWords([], WHOLE), pageWords({ ...json[2], still: true })], ["", "look-3.png: shot 3 at 10.00 s. Nothing was seen moving there."]);
  // Each point the words give is one focus takes, on that very thing.
  assert.deepEqual(points(JSON.parse(howWords(json, WHOLE).match(/"focus": (\[.*?\])/)[1])).map((p) => [p.at, p.x, p.y]), [[2, 682, 550]]);
  const given = json.flatMap((p) => [...pageWords(p, shots).matchAll(/\d+ ("[^"]+") \(/g)].map((m) => JSON.parse(m[1])));
  assert.deepEqual(given.flatMap((one) => points(one)).map((p) => [p.at, p.x, p.y]), json.flatMap((p) => p.things.map((t) => [p.at, t.x, t.y])));
  assert.deepEqual(points([howWords(json, WHOLE).match(/such as "([^"]+)"/)[1]]).map((p) => [p.at, p.x, p.y, p.w, p.h]), [[10, 960, 540, 90, 210]]);
  const two = [apart(1, 0, 4), apart(2, 4, 8)];
  assert.deepEqual(apartWords(two, looks), ["Shots 1 and 2 are padded, as what moves in them is far apart. To crop one, take the thing the user named there or ask which one: look.png and look-2.png show them with numbers; give focus its point."]);
  assert.deepEqual(apartWords(two, looks, [1]), ["Shot 2 is padded, as what moves in it is far apart. To crop it, take the thing the user named there or ask which one: look-2.png shows it with numbers; give focus its point."]);
  assert.deepEqual([apartWords(two, looks, [1, 2]), apartWords(shots, looks)], [[], []]);
});

test("what finds the things of a page is asked once more when the system killed it, as when memory runs out, and any other failure or a second kill stops the run", async () => {
  const { pages } = pagesFor({ shots: shotsAt(0), plan: true });
  const failing = (signal, times) => {
    const eyes = eyesOn(PAIR);
    const { thingsAt } = eyes;
    let left = times;
    return { ...eyes, thingsAt: async (...asked) => (left-- > 0 ? Promise.reject(Object.assign(new Error("ffmpeg was stopped"), { signal })) : thingsAt(...asked)) };
  };
  const look = (eyes) => lookAt(pages, { info: INFO, name: "film.mp4", work: dir, picture: WHOLE, eyes });
  assert.equal((await look(failing("SIGKILL", 1)))[0].things.length, 2);
  await assert.rejects(look(failing("SIGKILL", 2)), /ffmpeg was stopped/);
  await assert.rejects(look(failing("SIGSEGV", 1)), /ffmpeg was stopped/);
});

// A PNG as RGB: { width, height, at(x, y) }.
function pictureOf(png) {
  const file = path.join(dir, `read-${pictureOf.n = (pictureOf.n || 0) + 1}.png`);
  fs.writeFileSync(file, png);
  const { width, height } = probe(file).video;
  const px = spawnSync("ffmpeg", ["-v", "error", "-i", file, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { maxBuffer: width * height * 3 + 1024 }).stdout;
  return { width, height, at: (x, y) => [...px.subarray((y * width + x) * 3, (y * width + x) * 3 + 3)] };
}
const near = (a, b, by = 40) => a.every((v, i) => Math.abs(v - b[i]) <= by);
const [TEXT, ORANGE, GREEN] = [[244, 241, 234], [255, 106, 61], [46, 196, 182]];

// Three seconds of 640x360 with a dark ground: a blue box that stands and a
// red one that goes to the right.
const RED = (t) => ({ x: 100 + 120 * t, y: 140, w: 40, h: 60 });
const BLUE = () => ({ x: 480, y: 260, w: 60, h: 60 });
const paint = (i, y, u, v) => {
  y.fill(60);
  for (const [{ x, y: at, w, h }, [Y, U, V]] of [[RED(i / 30), [90, 90, 220]], [BLUE(), [80, 210, 100]]]) {
    for (let r = at - h / 2; r < at + h / 2; r++) y.fill(Y, r * 640 + x - w / 2, r * 640 + x + w / 2);
    for (let r = (at - h / 2) / 2; r < (at + h / 2) / 2; r++) for (const [plane, value] of [[u, U], [v, V]]) plane.fill(value, r * 320 + (x - w / 2) / 2, r * 320 + (x + w / 2) / 2);
  }
};
const red = (c) => c[0] > 110 && c[0] > c[1] + 60 && c[0] > c[2] + 40;
const blue = (c) => c[2] > 110 && c[2] > c[0] + 60;
const boxes = () => fixture("boxes", { name: "sound", make: (file) => paintedVideo(file, { width: 640, height: 360, n: 90, paint, input: ["-f", "lavfi", "-i", "sine=f=440:r=48000:d=3"], output: ["-c:a", "aac", "-b:a", "96k"] }) });
const OF_BOXES = () => require("../skills/reframekit/scripts/lib/ffmpeg").probe(boxes());

test("a look page is at most 1400 pixels long, shows the frame of its second, and its ruler and its numbers' frames stand where the things are in the video's pixels, and no number covers another thing", async () => {
  const info = OF_BOXES();
  const shot = { n: 1, start: 0, end: 3 };
  const things = [{ n: 1, ...RED(1) }, { n: 2, ...BLUE() }];
  const [page] = await drawLooks({ info, pages: [{ file: "look.png", shot, at: 1, still: true, things }], work: dir });
  const p = pictureOf(page.png);
  assert.ok(p.width <= 1400 && p.width > 1280 && p.height < 1000, `${p.width}x${p.height}`);
  // The long ticks above the picture, one pixel wide each, which no part of
  // a number is, stand at 0, 50, 100 and on.
  const row = 112 - 7;
  const lone = (at) => (i) => near(at(i), TEXT, 4) && !near(at(i - 1), TEXT, 4) && !near(at(i + 1), TEXT, 4);
  const ticks = Array.from({ length: p.width - 2 }, (_, x) => x + 1).filter(lone((x) => p.at(x, row)));
  assert.equal(ticks.length, 13, `ticks at ${ticks}`);
  const x = (video) => ticks[0] + ((ticks[1] - ticks[0]) * video) / 50;
  assert.ok(ticks.every((at, i) => Math.abs(at - x(50 * i)) <= 1));
  const column = ticks[0] - 7;
  const down = Array.from({ length: p.height - 113 }, (_, y) => y + 112).filter(lone((y) => p.at(column, y)));
  assert.equal(down.length, 8, `ticks at ${down}`);
  const y = (video) => down[0] + ((down[1] - down[0]) * video) / 50;
  // The boxes are where the ruler says, each in a frame of its color.
  for (const [{ x: cx, y: cy, w, h }, is, color] of [[RED(1), red, ORANGE], [BLUE(), blue, GREEN]]) {
    const middle = Math.round(y(cy));
    const across = Array.from({ length: p.width }, (_, at) => at).filter((at) => is(p.at(at, middle)) && !near(p.at(at, middle), color));
    assert.ok(Math.abs(across[0] - x(cx - w / 2)) <= 2 && Math.abs(across[across.length - 1] + 1 - x(cx + w / 2)) <= 2, `from ${across[0]} to ${across[across.length - 1]}, by the ruler ${x(cx - w / 2)} to ${x(cx + w / 2)}`);
    for (const at of [[Math.round(x(cx - w / 2)) - 2, middle], [Math.round(x(cx + w / 2)) + 1, middle], [Math.round(x(cx)), Math.round(y(cy - h / 2)) - 2], [Math.round(x(cx)), Math.round(y(cy + h / 2)) + 1]]) assert.ok(near(p.at(...at), color, 4), `no frame at ${at}: ${p.at(...at)}`);
  }
  // A number stands above its thing, or below it where another one is above.
  const pair = [{ n: 1, x: 300, y: 100, w: 40, h: 40 }, { n: 2, x: 305, y: 150, w: 40, h: 40 }];
  const q = pictureOf((await drawLooks({ info, pages: [{ file: "look.png", shot, at: 1, still: true, things: pair }], work: dir }))[0].png);
  for (const [at, color] of [[[286, 60.5], ORANGE], [[291, 189], GREEN]]) assert.ok(near(q.at(Math.round(x(at[0])), Math.round(y(at[1]))), color, 4), `no number at ${at}`);
  assert.ok(![ORANGE, GREEN].some((color) => near(q.at(Math.round(x(300)), Math.round(y(110))), color, 20)), "the upper one shows whole");
  // The numbers of the ruler are never closer than they are wide.
  for (const long of [160, 640, 1280, 1920, 2404, 3840, 7680]) {
    const k = Math.min(2, 1400 / long);
    const { step, tick } = rulerStep(k);
    assert.ok(step * k >= 60 && Number.isInteger(step / tick) && String(Math.floor(long / step) * step).length * 12 <= step * k - 8, `${long}: every ${step}`);
  }
});

test("followed.png shows twelve moments of what was followed, one more for a doubt or a point they leave out, each with its second and a box, dashed where it is not sure, and a cross on a held place", async () => {
  const info = OF_BOXES();
  const shot = { n: 1, start: 0, end: 3 };
  const looks = Array.from({ length: 90 }, (_, i) => ({ t: i / 30, box: around(RED(i / 30)), point: 1, state: i >= 45 && i < 60 ? "unsure" : "sure" }));
  const seen = [{ shot, looks, doubts: [{ from: 1.7, to: 1.8, point: 1, why: "lost" }], still: true, points: [], guessed: [] }];
  const at = momentsOf(seen).map((m) => Math.round(m.look.t * 100) / 100);
  assert.equal(at.length, 13);
  assert.ok(at.includes(1.73) || at.includes(1.77), `the middle of the doubt: ${at}`);
  // A longer one is shown by those.
  assert.equal(momentsOf([{ ...seen[0], doubts: [{ from: 0, to: 1.44, point: 1, why: "gone" }] }]).length, 12);
  // One moment at least of a shot far shorter than another.
  const two = [{ ...seen[0], doubts: [], looks: [...looks, { ...looks[0], t: 70 }], shot: { n: 1, start: 0, end: 100 } }, { ...seen[0], doubts: [], looks: [{ ...looks[0], t: 100.2 }], shot: { n: 2, start: 100, end: 100.5 } }];
  assert.equal(momentsOf(two).filter((m) => m.shot.n === 2).length, 1);
  // And of a point that holds for the shot's last two frames only.
  const late = looks.map((l, i) => ({ ...l, point: i < 88 ? 1 : 2 }));
  assert.deepEqual(momentsOf([{ ...seen[0], doubts: [], looks: late }]).map((m) => m.look.point), [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 2]);
  const { file, png } = await drawFollowed({ info, picture: { x: 0, y: 0, w: 640, h: 360 }, seen, work: dir, title: "boxes.mp4" });
  assert.equal(file, "followed.png");
  const p = pictureOf(png);
  assert.deepEqual([p.width, p.height], [24 * 2 + 6 * 240 + 5 * 12, 84 + 3 * 266 + 12]);
  // Each square: the red box in the middle, in a frame that is whole where
  // it is sure. A thing 60 high fills 1 of 2.2 parts of the square.
  at.forEach((t, i) => {
    const [x, y] = [24 + (i % 6) * 252, 84 + Math.floor(i / 6) * 266];
    assert.ok(red(p.at(x + 120, y + 120)), `${t} s: ${p.at(x + 120, y + 120)}`);
    const half = Math.round((60 * 240) / 132 / 2);
    const frame = Array.from({ length: 60 }, (_, k) => p.at(x + 90 + k, y + 120 + half)).filter((c) => near(c, ORANGE, 6)).length;
    assert.ok(t >= 1.5 && t < 2 ? frame > 15 && frame < 45 : frame === 60, `${t} s: ${frame} of 60 pixels of the frame`);
  });
  // Of a thing nearly as high as the picture is all there is in it, in a
  // frame that is whole, and nothing over and under that.
  const tall = await drawFollowed({ info, picture: { x: 0, y: 0, w: 640, h: 360 }, seen: [{ shot, looks: looks.map((l) => ({ ...l, state: "sure", box: [170, 10, 470, 350] })), doubts: [], still: true, points: [], guessed: [] }], work: dir, title: "boxes.mp4" });
  const s = pictureOf(tall.png);
  const panel = s.at(24 + 120, 84 + 20);
  assert.deepEqual(s.at(24 + 120, 84 + 220), panel);
  for (const x of [100, 120, 140]) for (const y of [55, 184]) assert.ok(near(s.at(24 + x, 84 + y), ORANGE, 6), `the frame at ${x}, ${y}: ${s.at(24 + x, 84 + y)}`);
  const held = await drawFollowed({ info, picture: { x: 0, y: 0, w: 640, h: 360 }, seen: [{ shot, looks: looks.map((l) => ({ ...l, state: "held", box: [480, 260, 480, 260] })), doubts: [], still: true, points: [], guessed: [] }], work: dir, title: "boxes.mp4" });
  const q = pictureOf(held.png);
  assert.ok(near(q.at(24 + 130, 84 + 120), ORANGE, 6) && blue(q.at(24 + 100, 84 + 100)), "a cross on the blue box");
  // On a place at the picture's edge or in its corner the cross is whole too,
  // and inside its square.
  for (const [x1, y1] of [[0, 359], [639, 0], [639, 359], [0, 180], [320, 359]]) {
    const out = await drawFollowed({ info, picture: { x: 0, y: 0, w: 640, h: 360 }, seen: [{ shot, looks: looks.map((l) => ({ ...l, state: "held", box: [x1, y1, x1, y1] })), doubts: [], still: true, points: [], guessed: [] }], work: dir, title: "boxes.mp4" });
    const u = pictureOf(out.png);
    const spots = [];
    for (let y = 342; y < 610; y++) for (let x = 13; x < 275; x++) if (near(u.at(x, y), ORANGE, 6) && !(x >= 24 && x < 36 && y >= 595 && y < 607)) spots.push([x, y]);
    assert.ok(spots.length && spots.every(([x, y]) => x >= 24 && x < 264 && y >= 350 && y < 590), `${x1}, ${y1}: over the square's edge`);
    const [xs, ys] = [0, 1].map((k) => spots.map((p) => p[k]));
    assert.deepEqual([Math.max(...xs) - Math.min(...xs) + 1, Math.max(...ys) - Math.min(...ys) + 1], [28, 28], `${x1}, ${y1}`);
  }
  // One that ended at the picture's edge has next to no size left: it is a
  // small dashed box inside its square, no cross, as nobody asked for a held
  // place there.
  for (const box of [[640, 200, 640, 200], [0, 0, 0, 0], [320, 360, 360, 360]]) {
    const out = await drawFollowed({ info, picture: { x: 0, y: 0, w: 640, h: 360 }, seen: [{ shot, looks: looks.map((l) => ({ ...l, state: "unsure", box })), doubts: [], still: true, points: [], guessed: [] }], work: dir, title: "boxes.mp4" });
    const u = pictureOf(out.png);
    const inside = [];
    const beside = [];
    // The first square of the second row, with the gap round it, but for the
    // words above and below.
    for (let y = 347; y < 593; y++) for (let x = 14; x < 274; x++) if (near(u.at(x, y), ORANGE, 6)) (x >= 24 && x < 264 && y >= 350 && y < 590 ? inside : beside).push([x, y]);
    assert.deepEqual(beside, [], `${box}`);
    const [xs, ys] = [0, 1].map((k) => inside.map((p) => p[k]));
    assert.ok(Math.max(...xs) - Math.min(...xs) >= 18 && Math.max(...ys) - Math.min(...ys) >= 18, `${box}: ${inside.length} pixels`);
    const lines = 2 * 3 * (Math.max(...xs) - Math.min(...xs) + Math.max(...ys) - Math.min(...ys) + 2);
    assert.ok(inside.length > 0.2 * lines && inside.length < 0.85 * lines, `${box}: ${inside.length} of ${lines} pixels of the frame`);
  }
});

test("followed.png shows the thing where it is in a video whose pixels are not square, as a disc's 720x576 shown 1024 wide", async () => {
  const { probe: kitProbe } = require("../skills/reframekit/scripts/lib/ffmpeg");
  // A red box stored from x 540 to 580, 768 to 825 as shown: past the 720
  // pixels a line is stored in.
  const file = paintedVideo(path.join(dir, "disc.mp4"), {
    width: 720,
    height: 576,
    rate: "25",
    n: 10,
    paint: (i, y, u, v) => {
      y.fill(60);
      for (let r = 300; r < 360; r++) y.fill(90, r * 720 + 540, r * 720 + 580);
      for (let r = 150; r < 180; r++) for (const [plane, value] of [[u, 90], [v, 220]]) plane.fill(value, r * 360 + 270, r * 360 + 290);
    },
    output: ["-vf", "setsar=64/45"],
  });
  const info = kitProbe(file);
  assert.deepEqual([info.video.displayWidth, info.video.displayHeight], [1024, 576]);
  const box = [768, 300, 825, 360];
  const { png } = await drawFollowed({ info, picture: { x: 0, y: 0, w: 1024, h: 576 }, seen: [{ shot: { n: 1, start: 0, end: 0.4 }, looks: Array.from({ length: 10 }, (_, i) => ({ t: i / 25, box, point: 1, state: "sure" })), doubts: [], still: true, points: [], guessed: [] }], work: dir, title: "disc.mp4" });
  const p = pictureOf(png);
  // The part is 2.2 times as high as the box, which fills all of its frame.
  const k = 240 / 132;
  for (const [dx, dy] of [[0, 0], [-24, -26], [24, 26]]) assert.ok(red(p.at(Math.round(24 + 120 + dx * k), Math.round(84 + 120 + dy * k))), `${dx}, ${dy} from its middle: ${p.at(Math.round(24 + 120 + dx * k), Math.round(84 + 120 + dy * k))}`);
  for (const dx of [-36, 36]) assert.ok(!red(p.at(Math.round(24 + 120 + dx * k), 84 + 120)), `${dx} from its middle`);
});

test("a window that follows a thing goes on with it from frame to frame of the video, and holds it where a frame stands, in a video of few frames, at uneven times and in a recording that holds them", async () => {
  const { shownTimes } = require("../skills/reframekit/scripts/lib/render");
  const steady = (n, fps) => Array.from({ length: n }, (_, i) => i / fps);
  const recorded = [...steady(1, 1), ...steady(60, 60).map((t) => t + 2.0134), ...steady(30, 60).map((t) => t + 5.5), 8.1267, 9.4];
  const along = (t) => ({ x: 300 + 90 * t, y: 500, w: 160, h: 200 });
  // Still, then somewhere else at once.
  const jumps = (t) => ({ x: t < 4 ? 300 : t < 8 ? 1000 : 1500, y: 500, w: 160, h: 200 });
  for (const [name, times, thing, most] of [
    ["3 fps", steady(36, 3), along, 10],
    ["8 fps", steady(96, 8), along, 6],
    ["uneven", steady(50, 4.3).flatMap((t) => [t, t + 0.1]), along, 6],
    ["recorded", recorded, along, 30],
    ["jumps", [0, 2.0134, 4.0567, 6.3, 8.1267], jumps, Infinity],
  ]) {
    const eyes = eyesOn({ thing });
    const { follow } = eyes;
    // Its looks are at the video's own frames.
    eyes.follow = async (...asked) => ({ ...(await follow(...asked)), looks: times.map((t) => ({ t, point: 1, state: "sure", box: around(thing(t)) })) });
    const { shots } = await focusOn({ at: 0, x: 300, y: 500, w: 160, h: 200 }, { thing }, { eyes, times: Float64Array.from(times) });
    // Again as crop.json holds it.
    const where = windowPath(JSON.parse(JSON.stringify(shots)), "9:16");
    const moment = shownTimes(times, 30, 12);
    const places = Array.from({ length: 360 }, (_, k) => {
      const { shown, at } = moment(k);
      const win = where(at);
      assert.ok(outside(around(thing(shown)), win) <= 1, `${name}: at ${(k / 30).toFixed(2)} s the thing of the frame at ${shown.toFixed(3)} s is not in ${win}`);
      return thing(shown).x - win[0];
    });
    const step = Math.max(...places.slice(1).map((x, i) => Math.abs(x - places[i])));
    assert.ok(step <= most, `${name}: the thing goes ${step.toFixed(1)} pixels in the window from one frame to the next`);
  }
});

test("between two places held the window glides on over a frame that stands", async () => {
  const { shownTimes } = require("../skills/reframekit/scripts/lib/render");
  const times = Float64Array.from([0, 2.5, 9]);
  const { shots } = await focusOn([{ at: 0, x: 400, y: 500, hold: true }, { at: 6, x: 1500, y: 500, hold: true }], {}, { times });
  const [where, moment] = [windowPath(shots, "9:16"), shownTimes(times, 30, 12)];
  const lefts = Array.from({ length: 360 }, (_, k) => where(moment(k).at)[0]);
  assert.ok(lefts[179] > lefts[0] + 1000 && new Set(lefts.map(Math.round)).size > 20, `${new Set(lefts.map(Math.round)).size} places`);
  assert.ok(Math.max(...lefts.slice(1).map((x, i) => Math.abs(x - lefts[i]))) < 120);
});

// ─── whole runs ────────────────────────────────────────────────────────────

// A run of the kit as its command makes it, with eyes that know the things.
async function run(object, eyes) {
  const { video, ...options } = build(readObject(object));
  const result = await reframe(video, { ...options, eyes });
  return { ...result, said: summary(result), files: fs.readdirSync(result.dir).sort(), md: fs.readFileSync(path.join(result.dir, "FORMATS.md"), "utf8") };
}
const SHOTS = { white: (t) => (t < 2 ? { x: 70 + 240 * t, y: 180, w: 60, h: 60 } : { x: -400, y: -400, w: 2, h: 2 }), yellow: (t) => (t < 2 ? { x: -400, y: -400, w: 2, h: 2 } : { x: 525, y: 85 + 60 * (t - 2), w: 50, h: 50 }) };

test("the way through: a plan shows what moves with numbers, one with focus follows the point given and shows what it followed, its crop.json renders those windows, and the pages of an earlier plan go with the next one", async () => {
  const video = fixture("twoShots");
  const out = outDir("pointed");
  const seenThings = (scene, at) => ({ still: true, things: Object.values(SHOTS).map((where) => where(at)).filter((b) => b.x > 0).map(({ x, y, w, h }) => ({ x: Math.round(x), y: Math.round(y), w, h })) });
  const eyes = { ...eyesOn(SHOTS), thingsAt: async (scene, at) => seenThings(scene, at) };

  // Look first.
  const first = await run({ video, for: "180x320", plan: true, out }, eyes);
  assert.deepEqual(first.files, ["FORMATS.md", "crop.json", "look-2.png", "look.png", "sheet.png"]);
  assert.deepEqual([first.crop.focus, first.crop.look], [undefined, [{ page: "look.png", shot: 1, at: 1, still: true, things: [{ n: 1, x: 310, y: 180, w: 60, h: 60 }] }, { page: "look-2.png", shot: 2, at: 3, still: true, things: [{ n: 2, x: 525, y: 145, w: 50, h: 50 }] }]]);
  assert.equal(eyes.asked.follows.length, 0);
  for (const text of [first.said, first.md]) {
    assert.match(text, /look\.png: shot 1 \(0\.00 to \d\.\d\d s\) at 1\.00 s\. What moves there, each with its point: 1 "1 310,180" \(60 by 60 pixels\)\./);
    assert.match(text, /look-2\.png: shot 2 \(\d\.\d\d to \d\.\d\d s\) at 3\.00 s\. What moves there, each with its point: 2 "3 525,145" \(50 by 50 pixels\)\./);
    assert.match(text, /To have the windows follow one thing, find its number on \S*look\.png and plan again with its point as focus\. Number 1 is "focus": \["1 310,180"\]\. Give a point for each shot the thing is in\.$/m);
  }
  assert.doesNotMatch(first.md, /## Focus/);

  // Point.
  const second = await run({ video, for: "180x320", plan: true, out, close: "near", focus: { at: 1, x: 310, y: 180 } }, eyes);
  assert.deepEqual(second.files, ["FORMATS.md", "crop.json", "followed.png", "look-2.png", "look.png", "sheet.png"]);
  const words = "Focus 1 (at 1 s, 310, 180): followed from 0.00 to 2.00 s, 60 by 60 pixels. Drawn at most 1.8 times as large as filmed.";
  const rest = "Shot 2 (2.00 to 4.00 s) has no point, so its windows were planned as without focus. Give it a point too where the thing is in its picture.";
  assert.deepEqual([second.crop.focus.shots[0].words, second.crop.focus.words, second.crop.focus.points, second.crop.focus.close, second.crop.focus.steady], [[words], [rest], [{ at: 1, x: 310, y: 180 }], "near", 0.6]);
  for (const text of [words, rest, "followed.png"]) assert.ok(second.said.includes(text), `${text}\n${second.said}`);
  assert.ok(second.md.includes("## Focus") && second.md.includes(words.replaceAll("(", "(")) && /In shot 1 the windows go by the points given, in the other by what moves/.test(second.md), second.md);
  assert.deepEqual(Object.keys(second.next).sort(), ["crop", "for", "out", "video"], "what renders the plan needs no focus");
  assert.deepEqual(second.crop.shots[1], first.crop.shots[1], "the shot without a point has the windows it had");
  const win = second.crop.shots[0].windows["9:16"];
  assert.deepEqual([win.mode, win.w, win.why], ["follow", 100, "it follows focus 1"]);

  // Render it: the same windows, and the pictures stay.
  const third = await run({ video, for: "180x320", out, crop: path.join(out, "crop.json"), seconds: 3 }, eyes);
  assert.deepEqual(third.files, ["180x320-cover.jpg", "180x320.mp4", "FORMATS.md", "crop.json", "followed.png", "formats.json", "look-2.png", "look.png", "sheet.png"]);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out, "crop.json"), "utf8")).shots, second.crop.shots);
  assert.deepEqual(Object.keys(third.formats.written).filter((n) => /look|followed/.test(n)).sort(), ["followed.png", "look-2.png", "look.png"], "they stay the run's own");
  // It did not plan these windows, so it does not say what they go by, and
  // names the picture of the plan that did.
  assert.match(third.md, / 2 shots\. The windows are those of crop\.json, so look at sheet\.png and followed\.png before the files go out\.$/m);
  assert.match(third.said, /ook at \S*sheet\.png and \S*followed\.png/);
  const elsewhere = await run({ video, for: "180x320", out: outDir("pointed-elsewhere"), crop: path.join(out, "crop.json"), seconds: 3 }, eyes);
  assert.match(elsewhere.md, / 2 shots\. The windows are those of crop\.json, so look at sheet\.png before the files go out\.$/m);
  assert.doesNotMatch(`${elsewhere.said}\n${elsewhere.md}`, /followed\.png/);
  const more = await run({ video, for: "180x320,180x180", plan: true, out: outDir("pointed-more"), crop: path.join(out, "crop.json") }, eyes);
  assert.match(more.md, /The 9:16 windows are those of crop\.json, and the others follow what moves in each shot, not faces or objects, so check/);
  assert.equal(eyes.asked.follows.length, 1);

  // Look closer, without focus: one page of the second asked for.
  const fourth = await run({ video, for: "180x320", plan: true, out, look: 2.5 }, eyes);
  assert.deepEqual(fourth.files.filter((n) => /png/.test(n)), ["look.png", "sheet.png"]);
  assert.deepEqual(fourth.crop.look.map((p) => [p.page, p.shot, p.at]), [["look.png", 2, 2.5]]);
  assert.match(fourth.said, /Removed from the earlier run: .*followed\.png/);
});

test("someone's own look.png or followed.png in the folder of a run stops one that would write such a page before any work, as its dry run says, and not one that writes none", async () => {
  const video = fixture("twoShots");
  const out = outDir("theirs");
  const object = { video, for: "180x320", plan: true, out };
  await run({ ...object, mode: "center" }, eyesOn(SHOTS));
  const listed = fs.readdirSync(out).sort();
  assert.deepEqual(listed, ["FORMATS.md", "crop.json", "sheet.png"], "windows in the middle need no point");
  for (const [name, more, stops] of [["look.png", {}, true], ["look-3.png", {}, true], ["look-8.png", {}, true], ["look-9.png", {}, false], ["look-2024.png", {}, false], ["followed.png", {}, false], ["followed.png", { focus: { at: 1, x: 310, y: 180 } }, true], ["look.png", { mode: "center", look: 1 }, true], ["look.png", { mode: "center" }, false], ["followed.png", { mode: "pad" }, false]]) {
    const theirs = path.join(out, name);
    fs.writeFileSync(theirs, "mine");
    const dry = runParams({ ...object, ...more, "dry-run": true });
    assert.equal(dry.status, 0, dry.stderr);
    assert.equal(/The run would stop: .*(look|followed)/.test(dry.stdout), stops, `${name}: ${dry.stdout}`);
    if (stops) await assert.rejects(run({ ...object, ...more }, eyesOn(SHOTS)), (err) => err.message.includes(name) && /is not a file reframekit wrote/.test(err.message));
    else await run({ ...object, ...more }, eyesOn(SHOTS));
    assert.equal(fs.readFileSync(theirs, "utf8"), "mine");
    fs.rmSync(theirs);
    // One that planned its own look pages: the next plan takes them away.
    if (!stops && !more.mode) await run({ ...object, mode: "center" }, eyesOn(SHOTS));
    assert.deepEqual(fs.readdirSync(out).sort(), listed);
  }
});

test("a plan of a shot padded as what moves in it is far apart shows it with numbers and says to point at one; with the picture's own shape kept no window counts, so it says nothing of one", async () => {
  const video = fixture("twoSubjects");
  const eyes = () => eyesOn({ one: () => ({ x: 100, y: 180, w: 60, h: 60 }), two: () => ({ x: 540, y: 180, w: 60, h: 60 }) });
  const said = /Note: Shot 1 is padded, as what moves in it is far apart\. To crop it, take the thing the user named there or ask which one: look\.png shows it with numbers; give focus its point\./;
  const crops = await run({ video, for: "180x320", plan: true, out: outDir("apart") }, eyes());
  assert.match(crops.said, said);
  assert.ok(crops.files.includes("look.png"));
  const fits = await run({ video, for: "180x320", plan: true, mode: "fit", out: outDir("apart-fit") }, eyes());
  assert.deepEqual(fits.files, ["FORMATS.md", "crop.json", "sheet.png"]);
  assert.doesNotMatch(`${fits.said}\n${fits.md}`, /padded, as what moves|focus/);
});

test("a dry run says what focus points at and which pictures there will be, and a point outside the video stops a run before it makes a folder", () => {
  const video = fixture("twoShots");
  const out = outDir("not-made");
  const r = runParams({ video, for: "180x320", plan: true, out, focus: [{ at: 1, x: 310, y: 180, close: "near" }, { at: 3, x: 525, y: 145, hold: true }], steady: 1, "dry-run": true });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /followed\.png/);
  assert.match(r.stdout, /focus on/);
  const bad = runParams({ video, for: "180x320", plan: true, out, focus: { at: 9, x: 310, y: 180 } });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /focus is at 9 s, and the video lasts 4\.0\d s/);
  assert.equal(fs.existsSync(out), false);
});

// The first and last column and row of the frames of a file where its V
// plane is red, one [x1, y1, x2, y2] a frame in the file's pixels.
function redIn(file) {
  const { width, height } = probe(file).video;
  const all = spawnSync("ffmpeg", ["-v", "error", "-i", file, "-f", "rawvideo", "-pix_fmt", "yuv420p", "-"], { maxBuffer: 1 << 30 }).stdout;
  const [w, h, size] = [width / 2, height / 2, (width * height * 3) / 2];
  return Array.from({ length: all.length / size }, (_, k) => {
    const v = all.subarray(k * size + (width * height * 5) / 4, (k + 1) * size);
    const box = [w, h, 0, 0];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (v[y * w + x] > 175) [box[0], box[1], box[2], box[3]] = [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x + 1), Math.max(box[3], y + 1)];
    return box.map((n) => 2 * n);
  });
}

// The red box of the file, whole and as large as its window draws it, in
// every frame.
function holdsRed(file, crop) {
  const boxes = redIn(file);
  assert.equal(boxes.length, 90);
  const larger = 180 / crop.shots[0].windows["9:16"].w;
  boxes.forEach(([x1, y1, x2, y2], k) => {
    assert.ok(Math.abs(x2 - x1 - 40 * larger) <= 6 && Math.abs(y2 - y1 - 60 * larger) <= 6, `frame ${k}: ${x2 - x1} by ${y2 - y1} pixels of red, drawn ${larger} times as large`);
    assert.ok(x1 >= 4 && y1 >= 4 && x2 <= 176 && y2 <= 316, `frame ${k}: from ${x1}, ${y1} to ${x2}, ${y2}`);
  });
}

test("a file made with focus holds the thing whole in every frame, at the size asked for, with its sound as long as without focus", async () => {
  const eyes = eyesOn({ red: RED, blue: BLUE });
  const plain = await run({ video: boxes(), for: "180x320", out: outDir("boxes-plain") }, eyes);
  const focused = await run({ video: boxes(), for: "180x320", out: outDir("boxes-focus"), close: "near", focus: { at: 1, x: 220, y: 140 } }, eyes);
  assert.deepEqual(focused.files, ["180x320-cover.jpg", "180x320.mp4", "FORMATS.md", "crop.json", "followed.png", "formats.json", "sheet.png"]);
  holdsRed(path.join(focused.dir, "180x320.mp4"), focused.crop || JSON.parse(fs.readFileSync(path.join(focused.dir, "crop.json"), "utf8")));
  const [a, b] = [plain, focused].map((r) => r.formats.files[0]);
  assert.deepEqual([a.seconds, a.lufs], [b.seconds, b.lufs]);
  const heard = [plain, focused].map((r) => spawnSync("ffmpeg", ["-v", "error", "-i", path.join(r.dir, "180x320.mp4"), "-vn", "-f", "md5", "-"], { encoding: "utf8" }).stdout);
  assert.ok(/^MD5=/.test(heard[0]) && heard[0] === heard[1], `${heard}`);
  assert.match(focused.md, /The windows go by the points given, so look at sheet\.png and followed\.png before the files go out\./);
  assert.match(focused.said, /look at .*sheet\.png and .*followed\.png/);
});

test("with the kit's own eyes the look page numbers the box that moves, and the point it gives has it followed and whole in every frame", async () => {
  const planned = await run({ video: boxes(), for: "180x320", plan: true, out: outDir("own-eyes-plan") });
  const [{ at, still, things }] = planned.crop.look;
  assert.deepEqual([at, still, things.map((t) => t.n)], [1.5, true, [1]], `${JSON.stringify(things)}: the blue box never moves`);
  assert.ok(Math.abs(things[0].x - RED(at).x) <= 6 && Math.abs(things[0].y - RED(at).y) <= 6, JSON.stringify(things));
  const made = await run({ video: boxes(), for: "180x320", out: outDir("own-eyes"), close: "near", focus: { at, x: things[0].x, y: things[0].y } });
  assert.deepEqual(made.formats.focus.shots[0].doubts, []);
  assert.match(made.formats.focus.shots[0].words[0], /^Focus 1 \(at 1\.5 s, \d+, \d+\): followed from 0\.00 to 3\.0\d s, \d+ by \d+ pixels\./);
  holdsRed(path.join(made.dir, "180x320.mp4"), JSON.parse(fs.readFileSync(path.join(made.dir, "crop.json"), "utf8")));
});
