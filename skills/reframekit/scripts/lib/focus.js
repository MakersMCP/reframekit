"use strict";

// focus: windows that look where they are told to. A point names a second of
// the video and a place in its picture. What is there is followed through its
// shot (track.js), or the place itself is held. From where that is over time
// come each shape's window: how large it is, the calm way it takes with the
// thing whole inside it, and the glide from one point to the next. The words
// say what was followed from when to when, where it is not sure, and what to
// do about it.
//
// What this file asks of the eyes, and gets:
//
//   track.js   looksFor(seconds, fps): how many looks a second for so many
//              seconds of shots with points
//              await follow(scene, points): { still, outlines, looks, joins,
//              doubts }, one shot at a time
//   things.js  await thingsAt(scene, at): { still, things, more }, what
//              moves in the shot, as it stands at that second: { x, y, w, h }
//              each, x and y its middle, none where the camera moves (still:
//              false), and how many smaller ones were left out
//
//   scene      one shot: { info, name, work, shot: { n, start, end },
//              picture, times, keyTimes, rate, log }. The shot starts where
//              the fade into it is over, `picture` is what is inside black
//              bars, `times` holds every frame's second, or is null where
//              no frame has one, await keyTimes() gives those of the key
//              frames, or null where they are not known, and `rate` comes
//              from looksFor().
//   points     [{ i, at, x, y, w, h, hold }] of that shot by second, i as
//              given from 1, w and h both null where none were given
//   still      whether the camera stood still, null where no frame was read
//   outlines   [{ point, box, how }] at each point's second: "given", found
//              as what "moves" there, or a "guess", a square round the point
//   looks      [{ t, box, point, state }] from the shot's first frame to its
//              last with no hole, `state` "sure", "unsure" or "held"
//   joins      [{ point, how, at }] of each point but the first, and when it
//              takes over: "met", where the way back from it met the way of
//              the one before, or "moved"
//   doubts     [{ from, to, point, why }]: "lost", "gone" at the picture's
//              edge, or "parted", may be something else from there on. That
//              one has `clear` too, a second at which it stands clear of the
//              one it can have been taken for, or null, and what was lost
//              after it has a doubt of its own within it
//
// Seconds count from the video's origin. A box is [x1, y1, x2, y2] in the
// pixels of the picture as it is shown, black bars included. What fails is
// thrown as an Error whose words can be shown; a thing that is lost is none.

const { windowOf, pchip, WIDTH_LEAST } = require("./plan");
const { shapeOf } = require("./places");
const { onShow, STANDS } = require("./ffmpeg");
const { windowWithin } = require("./part");
const { cut, cutJson } = require("./params");

const even = (n) => 2 * Math.round(n / 2);
const r1 = (x) => Math.round(x * 10) / 10;
const r3 = (x) => Math.round(x * 1000) / 1000;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const names = (list) => (list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}` : list[0] || "");

// ─── what a person gives ───────────────────────────────────────────────────

const POINTS_MOST = 40;
const LOOKS_MOST = 8;
const MEMBERS = ["at", "x", "y", "w", "h", "hold", "close"];
const EXAMPLE = '{"at": 2, "x": 1400, "y": 620}';
// The same point as a text: its second and its place, then its size, hold
// and close, those it has.
const AS_TEXT = "2 1400,620";
const TEXT = /^([\d.:]+s?)\s+(-?[\d.]+)\s?,\s?(-?[\d.]+)(?:\s+([\d.]+)x([\d.]+))?(\s+hold)?(?:\s+(wide|medium|near|[\d.]+))?$/i;
const TEXT_MOST = 200;
const NEEDED = { at: "the second of the video to look at", x: "the pixels from the left edge", y: "the pixels from the top" };
// Two points closer than this are on one frame, or as good as.
const APART = 0.04;
// A window under this many lines is no window: a 2 given for close means
// twice as close to whoever gives it, which medium and near are for.
const LINES_LEAST = 16;

// A value as a refusal shows it: as JSON writes it, a number as JavaScript
// writes it, cut.
const shown = (value) => (typeof value === "number" ? cut(String(value), 60) : cutJson(value, 60));

// How large the window is, of the whole run (`--close`) or of one point.
function readClose(value, name = "--close") {
  const text = typeof value === "string" ? value.trim().toLowerCase() : value;
  if (["wide", "medium", "near"].includes(text)) return text;
  const lines = typeof text === "string" && /^\d+(\.\d+)?$/.test(text) ? Number(text) : text;
  if (typeof lines === "number" && lines >= LINES_LEAST && lines <= 100000) return lines;
  throw new Error(`${name} takes wide, medium, near or the window's height in lines, ${LINES_LEAST} at least, such as 480, not ${shown(value)}`);
}

function readSteady(value) {
  // Each part of the pattern can take what is there in one way only, as a
  // long text would else be tried in as many as it has pairs of letters.
  const text = String(value).trim();
  const s = typeof value === "number" ? value : /^(?:\d+(?:\.\d+)?|\.\d+)\s*s?$/i.test(text) ? parseFloat(text) : NaN;
  if (!(s >= 0.2 && s <= 3)) throw new Error(`--steady takes 0.2 to 3 seconds, not ${shown(value)}`);
  return s;
}

// The moments to look at, by time: a text such as "3,12.5", a number or a
// list of numbers and texts. `time(name, value)` reads one.
function readLook(value, time) {
  const fail = () => new Error(`--look takes up to ${LOOKS_MOST} moments in seconds, such as 3,12.5, not ${shown(value)}`);
  if (typeof value === "string" && value.length > 200) throw fail();
  const list = Array.isArray(value) ? value : typeof value === "string" ? value.split(",") : [value];
  if (!list.length || list.length > LOOKS_MOST) throw fail();
  const read = list.map((v) => {
    if (typeof v !== "number" && !(typeof v === "string" && v.trim())) throw fail();
    try {
      return time("--look", v);
    } catch {
      throw fail();
    }
  });
  return [...new Set(read)].sort((a, b) => a - b);
}

// A point given as a text, as the object it stands for: a tool that takes
// texts and lists of them alone, as makersmcp's do, gives its points so. The
// text can also be the JSON of a point, which is what a run prints.
function pointOf(text, name) {
  const fail = () => new Error(`${name} takes a second and a place, such as "${AS_TEXT}", then the thing's size, hold and close where it has them, as in "10.7 689,314 54x104 near" or "0 640,360 hold wide", not ${shown(text)}`);
  if (Buffer.byteLength(text) > TEXT_MOST) throw fail();
  if (/^\s*\{/.test(text)) {
    try {
      return JSON.parse(text);
    } catch {
      throw fail();
    }
  }
  const read = TEXT.exec(text.trim());
  if (!read) throw fail();
  const [, at, x, y, w, h, hold, close] = read;
  return { at, x, y, ...(w === undefined ? {} : { w, h }), ...(hold ? { hold: true } : {}), ...(close === undefined ? {} : { close }) };
}

function readPoint(raw, i, name, time) {
  if (typeof raw === "string") return readPoint(pointOf(raw, name), i, name, time);
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw new Error(`${name} takes a point such as ${EXAMPLE}, not ${shown(raw)}`);
  for (const member of Object.keys(raw)) if (!MEMBERS.includes(member)) throw new Error(`${name} has ${cutJson(member, 60)}, which it does not take; it takes ${names(MEMBERS)}`);
  // A member given as null is one left out.
  const given = (member) => raw[member] !== undefined && raw[member] !== null;
  for (const member of Object.keys(NEEDED)) if (!given(member)) throw new Error(`${name} has no "${member}": ${NEEDED[member]}`);
  const number = (member) => {
    const value = raw[member];
    const n = typeof value === "string" && /^\s*-?\d+(\.\d+)?\s*$/.test(value) ? Number(value) : value;
    if (typeof n !== "number" || !Number.isFinite(n)) throw new Error(`${name}'s ${member} takes a number, not ${shown(value)}`);
    return r1(n);
  };
  if (typeof raw.at !== "number" && typeof raw.at !== "string") throw new Error(`${name}'s at takes a second of the video, such as 12.5, not ${shown(raw.at)}`);
  const at = time(`${name}'s at`, raw.at);
  const [x, y] = [number("x"), number("y")];
  if (Number(raw.x) < 0 || Number(raw.y) < 0) throw new Error(`${name} is at ${Number(raw.x)}, ${Number(raw.y)}, outside the picture: x counts its pixels from the left edge and y from the top, from 0 on`);
  if (raw.x < 1 && raw.y < 1 && Number(raw.x) + Number(raw.y) > 0) throw new Error(`${name} is at ${raw.x}, ${raw.y}, which looks like shares of the picture; give pixels, as look.png's ruler shows them`);
  if (given("w") !== given("h")) throw new Error(`${name} has ${given("w") ? "w and no h" : "h and no w"}; give both, the thing's size in pixels, or neither`);
  const [w, h] = given("w") ? [number("w"), number("h")] : [null, null];
  if (w !== null && (w < 4 || h < 4)) throw new Error(`${name}'s w and h are at least 4 pixels`);
  if (given("hold") && typeof raw.hold !== "boolean") throw new Error(`${name}'s hold takes true or false, not ${shown(raw.hold)}`);
  return { i, name, at, x, y, w, h, hold: raw.hold === true, close: given("close") ? readClose(raw.close, `${name}'s close`) : null };
}

// The points, as given: one object or text, or a list of up to 40. Each keeps its
// place in the list from 1 (`i`), which the words and the refusals name it
// by.
function readFocus(raw, time) {
  if (typeof raw !== "string" && !Array.isArray(raw) && (raw === null || typeof raw !== "object")) throw new Error(`focus takes a point such as ${EXAMPLE}, or a list of them, not ${shown(raw)}`);
  const list = Array.isArray(raw) ? raw : [raw];
  if (!list.length) throw new Error("focus is an empty list; give at least one point");
  if (list.length > POINTS_MOST) throw new Error(`focus takes at most ${POINTS_MOST} points, and was given ${list.length}`);
  const points = list.map((item, i) => readPoint(item, i + 1, Array.isArray(raw) ? `focus ${i + 1}` : "focus", time));
  const sorted = [...points].sort((a, b) => a.at - b.at || a.i - b.i);
  for (let k = 1; k < sorted.length; k++) {
    const [a, b] = [sorted[k - 1], sorted[k]].sort((p, q) => p.i - q.i);
    if (a.at === b.at) throw new Error(`${a.name} and ${b.name} are both at ${a.at} s; give one for each second`);
    if (Math.abs(a.at - b.at) < APART - 1e-9) throw new Error(`${a.name} and ${b.name} are at ${a.at} and ${b.at} s, on the same frame or the next one; give one of them`);
  }
  return points;
}

// The points and the moments against the video's length and its picture as
// it is shown, before any work.
function fitFocus({ points = null, look = null }, info) {
  const { displayWidth: W, displayHeight: H, rotation } = info.video;
  const lasts = `the video lasts ${info.duration.toFixed(2)} s`;
  const picture = `the picture, which is ${W}x${H} as shown${rotation ? `: the video is stored turned by ${rotation} degrees, and its pixels are counted upright` : ""}`;
  for (const t of look || []) if (t > info.duration + 0.05) throw new Error(`--look asks for ${t} s, and ${lasts}`);
  for (const p of points || []) {
    if (p.at > info.duration + 0.05) throw new Error(`${p.name} is at ${p.at} s, and ${lasts}`);
    if (p.x < 0 || p.y < 0 || p.x > W || p.y > H) throw new Error(`${p.name} is at ${p.x}, ${p.y}, outside ${picture}`);
    if (p.w !== null && (p.w > W || p.h > H)) throw new Error(`${p.name} is ${p.w} by ${p.h} pixels, larger than ${picture}`);
  }
}

// ─── how large the window is ───────────────────────────────────────────────

// The share of the window a thing fills: near, or medium. A held place has
// no size, so there the window is a share of the largest one instead.
const FILLS = { near: 0.6, medium: 0.35 };
const HELD = { near: 0.35, medium: 0.6 };
// The room left on each side of the thing: 6 percent of the window's side,
// at least 4 pixels.
const ROOM = 0.06;
const ROOM_LEAST = 4;
const roomIn = (side) => Math.max(ROOM_LEAST, ROOM * side);
const sideFor = (size) => Math.max(size + 2 * ROOM_LEAST, size / (1 - 2 * ROOM));
// Never drawn more than this many times as large as filmed.
const LARGER_MOST = 4;

// The window's width for one point in one shape. `wide` is the largest
// window of the shape, `thing` the size of what is followed or null for a
// held place without one, `least` the width drawn 4 times as large as filmed
// at the largest place of the shape, `aspect` the shape's own, as the even
// sides of `wide` are a little off it. Which bound changed what was asked
// for is told with it.
function widthFor(ask, thing, wide, least, aspect = wide.w / wide.h) {
  let w = wide.w;
  let bound = null;
  if (typeof ask === "number") w = ask * aspect;
  else if (ask !== "wide") w = thing ? Math.max(thing.w, thing.h * aspect) / FILLS[ask] : wide.w * HELD[ask];
  const need = thing ? Math.max(sideFor(thing.w), sideFor(thing.h) * aspect) : 0;
  if (w < need) [w, bound] = [need, "thing"];
  if (w < Math.max(least, WIDTH_LEAST)) [w, bound] = [Math.max(least, WIDTH_LEAST), "least"];
  if (w > wide.w) [w, bound] = [wide.w, bound === "least" ? "least" : "wide"];
  // The next even width up, so the thing keeps its room; lines asked for by
  // number come as near as an even width can.
  const near = typeof ask === "number" && bound === null ? even(w) : 2 * Math.ceil(w / 2 - 1e-9);
  return { w: Math.min(wide.w, near), bound: ask === "wide" ? null : bound, over: need > wide.w && thing !== null && (thing.w > wide.w || thing.h > wide.h) };
}

// The size a followed thing has in all but the largest twentieth of its
// looks, so one look that took in too much does not set the window's size.
function sizeOf(looks, outline) {
  const sure = looks.filter((l) => l.state === "sure");
  const boxes = sure.length ? sure.map((l) => l.box) : [outline];
  const at = (sides) => sides.sort((a, b) => a - b)[Math.floor(0.95 * (sides.length - 1))];
  return { w: at(boxes.map((b) => b[2] - b[0])), h: at(boxes.map((b) => b[3] - b[1])) };
}

// ─── the way of a window ───────────────────────────────────────────────────

// The path is made on moments this far apart, in middles of the window.
const STEP = 0.02;
// A thing that stays within this share of the window's side of where the
// window last went to moves nothing.
const BAND = 0.02;

// How far off the thing's middle the window may be, along one side of it.
// Where there is space for it the thing keeps its room. Where it fills most
// of the window it keeps half of what is left, as a box is off by a pixel or
// two in each look, and a window held right on its middle would repeat every
// one of them. One that fills all of it may be cut by a hundredth of the
// window, and one that is larger binds the less the larger it is.
function freeOf(size, side) {
  const spare = (side - size) / 2;
  return Math.max(spare - roomIn(side), spare / 2, 0.01 * side - 4 * Math.min(0, spare));
}

// The mean of each value and up to `k` on each side, as many on the one side
// as on the other, so a steady move is not held back near an end.
function mean(y, k) {
  const n = y.length;
  const sum = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) sum[i + 1] = sum[i] + (y[i] - y[0]);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const m = Math.min(k, i, n - 1 - i);
    out[i] = y[0] + (sum[i + m + 1] - sum[i - m]) / (2 * m + 1);
  }
  return out;
}

// Three such means of `k` samples, the ends mirrored through their own
// value, so the way starts and ends where the thing is.
function smooth(y, k) {
  const n = y.length;
  const pad = Math.min(n - 1, 3 * k);
  let all = new Float64Array(n + 2 * pad);
  for (let i = 0; i < pad; i++) {
    all[i] = 2 * y[0] - y[pad - i];
    all[pad + n + i] = 2 * y[n - 1] - y[n - 2 - i];
  }
  all.set(y, pad);
  for (let round = 0; round < 3; round++) all = mean(all, k);
  return all.slice(pad, pad + n);
}

// The largest value within `k` samples of each.
function most(y, k) {
  const n = y.length;
  const out = new Float64Array(n);
  const line = new Int32Array(n);
  let head = 0;
  let tail = 0;
  let next = 0;
  for (let i = 0; i < n; i++) {
    for (; next < n && next <= i + k; next++) {
      while (tail > head && y[line[tail - 1]] <= y[next]) tail--;
      line[tail++] = next;
    }
    while (line[head] < i - k) head++;
    out[i] = y[line[head]];
  }
  return out;
}

// A path moved into its bounds: where it misses them, a bell as high as the
// largest miss near by is added, `k` samples to each side, so the way bends
// early and evenly instead of running into the bound. Where a bell leads out
// of the picture (`area`, the least and the largest at each moment) the path
// stays at its edge, and the corner that makes is rounded: so the window
// stands still there until what it waits for comes in, and starts gently.
// What a round undoes of its own, the next one, half as wide, puts right.
// The ends are held on past the shot, so a bell there is as wide as
// elsewhere.
function inside(path, lo, hi, k, area) {
  const n = path.length;
  let p = Float64Array.from(path);
  const bell = (miss, half) => {
    const pad = 4 * half + 1;
    const all = new Float64Array(n + 2 * pad);
    all.fill(miss[0], 0, pad);
    all.set(miss, pad);
    all.fill(miss[n - 1], pad + n);
    return mean(mean(most(all, 2 * half), half), half).subarray(pad, pad + n);
  };
  for (let half = Math.max(1, Math.round(k / 2)); ; half = Math.round(half / 2)) {
    let any = false;
    const under = p.map((v, i) => (v < lo[i] - 1e-6 ? ((any = true), lo[i] - v) : 0));
    const over = p.map((v, i) => (v > hi[i] + 1e-6 ? ((any = true), v - hi[i]) : 0));
    if (!any) break;
    const up = bell(under, half);
    const down = bell(over, half);
    const round = Math.max(1, Math.round(half / 2));
    p = mean(mean(p.map((v, i) => clamp(v + up[i] - down[i], area[0][i], area[1][i])), round), round);
    if (half <= 1) break;
  }
  return p.map((v, i) => clamp(v, lo[i], hi[i]));
}

// The window's middle along one axis: `from` and `to` are the box's edges at
// each moment, `sure` whether they bind, `side` the window's length there,
// `area` the picture's [from, to].
function middles({ from, to, sure, side, area, steady }) {
  const n = from.length;
  const lo = new Float64Array(n);
  const hi = new Float64Array(n);
  const want = new Float64Array(n);
  const edges = [new Float64Array(n), new Float64Array(n)];
  let last = null;
  for (let i = 0; i < n; i++) {
    const half = side[i] / 2;
    const [least, largest] = [area[0] + half, area[1] - half];
    edges[0][i] = least;
    edges[1][i] = largest;
    const middle = (from[i] + to[i]) / 2;
    const band = BAND * side[i];
    last = last === null ? middle : clamp(last, middle - band, middle + band);
    want[i] = clamp(last, least, largest);
    // A box that is not sure binds nothing.
    const free = sure[i] ? freeOf(to[i] - from[i], side[i]) : Infinity;
    lo[i] = clamp(middle - free, least, largest);
    hi[i] = clamp(middle + free, least, largest);
  }
  return inside(smooth(want, Math.round(steady / STEP)), lo, hi, Math.round((2 * steady) / STEP), edges);
}

// ─── the path's points ─────────────────────────────────────────────────────

// How far the points of crop.json may leave the path, in pixels of the
// video, and how close together they come.
const OFF = 0.5;
const EACH = 0.04;
// How long before a frame the window leaves the one that stood before it.
const LEAVES = 0.002;

// The few points of a path that redraw it: x, y and the width share their
// moments. Each round adds, between every two points, the moment furthest
// off. `way` holds the window's corner and width each STEP from `start`,
// `read` gives them between, and `steps` are the seconds it jumps at.
function pointsOn(way, start, read, steps) {
  const { x, y, w } = way;
  const n = x.length;
  const every = Math.round(EACH / STEP);
  const time = (i) => start + i * STEP;
  const grid = [];
  for (let i = 0; i < n - every / 2; i += every) grid.push(time(i));
  if (grid[grid.length - 1] !== time(n - 1)) grid.push(time(n - 1));
  // Both sides of a step are points from the start, in place of a moment
  // right beside them.
  const sides = new Set(steps.flatMap((t) => [t - LEAVES, t]));
  let next = 0;
  const at = [...sides, ...grid.filter((t) => {
    while (next < steps.length && steps[next] <= t - LEAVES) next++;
    return !(next < steps.length && steps[next] < t + 2 * LEAVES);
  })].sort((a, b) => a - b);
  let keys = at.map((t, k) => (!k || k === at.length - 1 || sides.has(t) ? k : -1)).filter((k) => k >= 0);
  for (let round = 0; round < 60; round++) {
    const lines = [x, y, w].map((v) => [v, pchip(keys.map((k) => [at[k], read(v, at[k])]))]);
    const added = [];
    for (let k = 0; k + 1 < keys.length; k++) {
      let worst = OFF;
      let best = -1;
      for (let j = keys[k] + 1; j < keys[k + 1]; j++) {
        const t = at[j];
        for (const [v, line] of lines) {
          const off = Math.abs(line(t) - read(v, t));
          if (off > worst) [worst, best] = [off, j];
        }
      }
      if (best >= 0) added.push(best);
    }
    if (!added.length) break;
    keys = [...keys, ...added].sort((a, b) => a - b);
  }
  return keys.map((k) => at[k]);
}

// A path of crop.json from the window's way: [seconds, x, y], with the
// width where it varies, to a tenth of a pixel. One point when it stands
// still. At the end every frame of the shot is looked at, and where the
// points would cut the thing by a pixel more than the way does one is added.
// The window goes over at once at each of `steps`, where a new frame comes
// after one that stood (standsOf()).
function pathOf(way, { start, end, geo, picture, varies, boxes, times, steps }) {
  const last = way.x.length - 1;
  // The step between each value and the next.
  const between = new Map(steps.map((t) => [Math.ceil((t - start - 1e-6) / STEP) - 1, t]));
  const read = (v, t) => {
    const at = clamp((t - start) / STEP, 0, last);
    const i = Math.min(last - 1, Math.floor(at));
    const step = between.get(i);
    if (step !== undefined) return t < step ? v[i] : v[i + 1];
    return v[i] + (v[i + 1] - v[i]) * (at - i);
  };
  const point = (t) => {
    const w = varies ? r1(read(way.w, t)) : geo.w;
    const h = (w * geo.h) / geo.w;
    const at = [r3(clamp(t, start, end)), r1(clamp(read(way.x, t), picture.x, picture.x + picture.w - w)), r1(clamp(read(way.y, t), picture.y, picture.y + picture.h - h))];
    return varies ? [...at, w] : at;
  };
  const spans = (v) => v.reduce((m, n) => Math.max(m, n), -Infinity) - v.reduce((m, n) => Math.min(m, n), Infinity);
  if (!varies && spans(way.x) <= OFF && spans(way.y) <= OFF) return [point(start)];
  let path = pointsOn(way, start, read, steps).map(point);
  const frames = times ? times.filter((t) => t >= start && t < end) : Float64Array.from({ length: last + 1 }, (_, i) => start + i * STEP);
  for (let round = 0; round < 4; round++) {
    const [x, y] = [1, 2].map((j) => pchip(path.map((k) => [k[0], k[j]])));
    const w = varies ? pchip(path.map((k) => [k[0], k[3]])) : () => geo.w;
    const more = [];
    let near = 0;
    for (const t of frames) {
      const box = boxes(t);
      if (!box) continue;
      const cuts = (a, b, from, side) => (b - a > side ? 0 : Math.max(0, from - a, b - from - side));
      const cutBy = (left, top, width) => Math.max(cuts(box[0], box[2], left, width), cuts(box[1], box[3], top, (width * geo.h) / geo.w));
      if (cutBy(x(t), y(t), w(t)) <= 1 + cutBy(read(way.x, t), read(way.y, t), read(way.w, t))) continue;
      while (near < path.length && path[near][0] < t) near++;
      const beside = [near > 0 ? path[near - 1][0] : -Infinity, near < path.length ? path[near][0] : Infinity, more.length ? more[more.length - 1][0] : -Infinity];
      if (beside.every((s) => Math.abs(s - t) >= EACH)) more.push(point(t));
    }
    if (!more.length) break;
    path = [...path, ...more].sort((a, b) => a[0] - b[0]);
  }
  return path;
}

// ─── the windows of one shot ───────────────────────────────────────────────

const smoothstep = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));
// How long a glide from one place or size to another takes: longer the more
// of the window's own sides it goes, as that is how far the picture runs by.
const glideFor = (sides, sizes) => clamp(0.35 + 0.45 * sides + 0.5 * Math.abs(Math.log(sizes)), 0.35, 1.3);

// The box at each moment of a stretch, from the looks on both sides of it,
// and whether both are sure, or one that is less than a step away is. Before
// the first look and after the last one it stays.
function boxesOver(looks, count, start) {
  const edges = [0, 1, 2, 3].map(() => new Float64Array(count));
  const sure = new Uint8Array(count);
  let j = 0;
  for (let i = 0; i < count; i++) {
    const t = start + i * STEP;
    while (j + 1 < looks.length && looks[j + 1].t <= t) j++;
    const a = looks[j];
    const b = looks[Math.min(j + 1, looks.length - 1)];
    const u = b.t > a.t ? clamp((t - a.t) / (b.t - a.t), 0, 1) : 0;
    for (let e = 0; e < 4; e++) edges[e][i] = a.box[e] + (b.box[e] - a.box[e]) * u;
    const at = (look) => look.state === "sure" && Math.abs(look.t - t) < STEP;
    sure[i] = (a.state === "sure" && b.state === "sure") || at(a) || at(b) ? 1 : 0;
  }
  return { edges, sure };
}

// The frames of a shot that stand (ffmpeg.js STANDS), as [from, to], each to
// the millisecond before it. The window goes by the file's own time there
// (render.js shownTimes()), and a thing it follows stands with the frame.
function standsOf(times, { start, end }) {
  if (!times) return [];
  const floor = (t) => Math.floor(t * 1000 + 1e-6) / 1000;
  return Array.from(times, (t, i) => [t, i + 1 < times.length ? times[i + 1] : Math.max(t, end)]).filter(([a, b]) => b - a > STANDS && a < end && b > start + 2 * LEAVES).map((span) => span.map(floor));
}

// A way along one axis, a value each STEP from `start`, held over each frame
// that stands where the thing is in that frame.
function holdOver(way, start, stands) {
  const own = Float64Array.from(way);
  for (const [a, b] of stands) {
    const from = Math.max(0, (a - start) / STEP);
    const first = Math.max(0, Math.ceil(from - 1e-6));
    if (first >= way.length) continue;
    const u = first - from;
    const value = own[first] + (first ? (own[first - 1] - own[first]) * u : 0);
    for (let i = first; i < way.length && start + i * STEP < b - 1e-6; i++) way[i] = value;
  }
  return way;
}

// One shape's window over a shot. Between two points that met it goes on on
// one way, and only its size glides, when they ask for another one; to one
// that is something else it glides over, to be there at that point's second.
function windowOver({ shot, turns, widths, geo, picture, steady, times }) {
  const count = Math.max(2, Math.round((shot.end - shot.start) / STEP) + 1);
  const stands = standsOf(times, shot);
  const ratio = geo.h / geo.w;
  // The width at each moment, within one stretch and over the whole shot.
  const over = (from, to) => {
    const w = new Float64Array(count).fill(widths[from]);
    for (let k = from + 1; k <= to; k++) {
      const { at, before } = turns[k];
      if (widths[k] === widths[k - 1]) continue;
      const d = Math.min(turns[k].glide, at - before);
      for (let i = 0; i < count; i++) {
        const u = d > 0 ? smoothstep((shot.start + i * STEP - at) / d + 1) : shot.start + i * STEP >= at ? 1 : 0;
        w[i] *= (widths[k] / widths[k - 1]) ** u;
      }
    }
    return w;
  };
  for (let k = 1; k < turns.length; k++) turns[k].glide = glideFor(0, widths[k] / widths[k - 1]);

  // The stretches between the points that are something else, each on its
  // own way.
  let done = null;
  for (let first = 0; first < turns.length; ) {
    let last = first;
    while (last + 1 < turns.length && turns[last + 1].met) last++;
    const from = first ? Math.max(0, Math.ceil((turns[first].at - shot.start) / STEP - 1e-6)) : 0;
    const to = last + 1 < turns.length ? Math.min(count - 1, Math.ceil((turns[last + 1].at - shot.start) / STEP - 1e-6)) : count - 1;
    const n = Math.max(1, to - from + 1);
    const looks = turns.slice(first, last + 1).flatMap((p) => p.looks);
    const { edges, sure } = boxesOver(looks, n, shot.start + from * STEP);
    const w = over(first, last).subarray(from, from + n);
    const [x, y] = [
      [edges[0], edges[2], w, [picture.x, picture.x + picture.w]],
      [edges[1], edges[3], w.map((v) => v * ratio), [picture.y, picture.y + picture.h]],
    ].map(([a, b, side, area]) => holdOver(middles({ from: a, to: b, sure, side, area, steady }), shot.start + from * STEP, stands));
    if (!done) done = { x: new Float64Array(count), y: new Float64Array(count) };
    if (!first) {
      done.x.set(x);
      done.y.set(y);
    } else {
      // The way of the thing before goes on under the glide, and the new
      // one's is led back from its start at the speed it starts with, so
      // the window is there at the point's second and already goes along.
      const turn = turns[first];
      const before = [done.x[from], done.y[from]];
      const side = Math.sqrt(widths[first] * widths[first - 1]);
      turn.glide = glideFor(Math.hypot((x[0] - before[0]) / side, (y[0] - before[1]) / (side * ratio)), widths[first] / widths[first - 1]);
      const d = Math.min(turn.glide, turn.at - turn.before);
      turn.leaves = Math.min(turn.leaves, turn.at - d);
      for (const [axis, way] of [["x", x], ["y", y]]) {
        const speed = way.length > 1 && !stands.some(([a, b]) => a <= turn.at && turn.at < b) ? (way[1] - way[0]) / STEP : 0;
        const area = axis === "x" ? [picture.x, picture.x + picture.w] : [picture.y, picture.y + picture.h];
        const half = (widths[first] * (axis === "x" ? 1 : ratio)) / 2;
        for (let i = 0; i < from; i++) {
          const t = shot.start + i * STEP;
          const u = d > 0 ? smoothstep((t - turn.at) / d + 1) : 0;
          if (u > 0) done[axis][i] += (clamp(way[0] + speed * (i - from) * STEP, area[0] + half, area[1] - half) - done[axis][i]) * u;
        }
        done[axis].set(way, from);
      }
    }
    first = last + 1;
  }
  const w = over(0, turns.length - 1);
  const way = { x: done.x.map((m, i) => m - w[i] / 2), y: done.y.map((m, i) => m - (w[i] * ratio) / 2), w };
  const varies = widths.some((v) => v !== widths[0]);

  // The box a frame has to hold: where the looks are sure, but for the
  // glides, which are on their way from one thing to another.
  const looks = turns.flatMap((p) => p.looks);
  const glides = turns.filter((p, k) => k && !p.met).map((p) => [p.at - Math.min(p.glide, p.at - p.before), p.at]);
  let near = 0;
  const boxes = (t) => {
    if (glides.some(([a, b]) => t > a && t < b)) return null;
    if (near >= looks.length || looks[near].t > t) near = 0;
    while (near + 1 < looks.length && looks[near + 1].t <= t) near++;
    const a = looks[near];
    const b = looks[Math.min(near + 1, looks.length - 1)];
    if (a.t > t || a.state !== "sure" || b.state !== "sure") return null;
    const u = b.t > a.t ? clamp((t - a.t) / (b.t - a.t), 0, 1) : 0;
    return a.box.map((v, e) => v + (b.box[e] - v) * u);
  };
  return pathOf(way, { start: shot.start, end: shot.end, geo, picture, varies, boxes, times, steps: stands.map(([, b]) => b).filter((b) => b < shot.end) });
}

// ─── the shots ─────────────────────────────────────────────────────────────

// What the eyes get of a shot: it starts once the fade from the shot before
// is over.
function sceneOf(shot, { info, name, work, picture, times = null, keyTimes = null, rate = null, log = () => {} }) {
  const fade = Math.min(shot.fade || 0, Math.max(0, shot.end - shot.start - 0.2));
  return { info, name, work, shot: { n: shot.n, start: r3(shot.start + fade), end: shot.end }, picture, times, keyTimes, rate, log };
}

// The shot a point is in: the last one that starts by its second. One read
// off a frame just before a cut, to a twentieth of a second, is meant for
// the shot it starts.
const shotOf = (shots, at) => shots.findLastIndex((s, i) => !i || s.start <= at + 0.05);

// The points of a shot by second, each on a frame of it: one in the fade
// before it counts from the first frame after it, one past the last frame of
// the picture on that frame. Of two that come to one frame so, the later one
// counts.
function onFrames(points, scene, times) {
  const { start, end } = scene.shot;
  const last = times ? times.findLast((t) => t < end) : undefined;
  const until = last !== undefined && last > start ? last : end;
  const placed = [...points].sort((a, b) => a.at - b.at).map((p) => ({ ...p, from: r3(clamp(p.at, start, until)) }));
  const kept = placed.filter((p, k) => !(k + 1 < placed.length && placed[k + 1].from === p.from));
  return { kept, left: placed.filter((p) => !kept.includes(p)).map((p) => ({ ...p, by: kept.find((q) => q.from === p.from) })) };
}

// Every shot that holds a point gets windows on what its points name; the
// others keep those they have. `eyes` is what follows and finds things, the
// kit's own two modules but in a test. For a part of a video (part.js) `begins`
// is the second the reading of its first shot starts at, where that is before
// the part: at a point given for a moment before it, or at the frame on show as
// it begins. What comes back is of the part alone all the same.
async function focusShots({ points, close = "medium", steady = 0.6, info, name, work, picture, shots, shapes, places, times = null, keyTimes = null, log = () => {}, eyes = null, begins = null }) {
  for (const p of points) {
    if (p.x < picture.x || p.y < picture.y || p.x > picture.x + picture.w || p.y > picture.y + picture.h) throw new Error(`${p.name} is at ${p.x}, ${p.y}, in the black bars; the picture goes from ${picture.x}, ${picture.y} to ${picture.x + picture.w}, ${picture.y + picture.h}`);
  }
  const { looksFor, follow } = eyes || require("./track");
  const own = shots.map(() => []);
  for (const p of points) own[shotOf(shots, p.at)].push(p);
  const readOf = (s, i) => (i || begins === null ? s : { ...s, start: begins });
  const seconds = shots.reduce((sum, s, i) => sum + (own[i].length ? s.end - readOf(s, i).start : 0), 0);
  const rate = looksFor(seconds, info.video.fps > 0 ? info.video.fps : 30);
  const keys = Object.keys(shapes);
  const widest = Object.fromEntries(keys.map((key) => [key, Math.max(...places.filter((p) => shapeOf(p.width, p.height) === key).map((p) => p.width))]));

  const out = [];
  const told = [];
  const seen = [];
  for (const [n, whole] of shots.entries()) {
    if (!own[n].length) {
      out.push(whole);
      continue;
    }
    const shot = readOf(whole, n);
    const scene = sceneOf(shot, { info, name, work, picture, times, keyTimes, rate, log });
    const { kept, left } = onFrames(own[n], scene, times);
    const followed = kept.filter((p) => !p.hold);
    if (followed.length) log(`Following focus ${names(followed.map((p) => p.i))} in shot ${shot.n} (${whole.start.toFixed(2)} to ${shot.end.toFixed(2)} s)`);
    const all = await follow(scene, kept.map(({ i, from, x, y, w, h, hold }) => ({ i, at: from, x, y, w, h, hold })));
    const found = shot === whole ? all : foundWithin(all, whole.start);

    // Each point's turn: from when it counts, how it took over, what it
    // looks at, and the size of that.
    const turns = kept.map((p, k) => {
      const join = all.joins.find((j) => j.point === p.i);
      const outline = found.outlines.find((o) => o.point === p.i) || { box: [p.x - (p.w || 0) / 2, p.y - (p.h || 0) / 2, p.x + (p.w || 0) / 2, p.y + (p.h || 0) / 2], how: "given" };
      const looks = all.looks.filter((l) => l.point === p.i);
      return {
        p,
        outline,
        met: k > 0 && Boolean(join) && join.how === "met",
        // The second its size and place are there by, and the one it takes
        // over at, which for two that met is where they did.
        at: !k ? shot.start : join && join.how === "met" ? p.from : join ? join.at : p.from,
        joined: k ? (join ? join.at : p.from) : shot.start,
        // When the first of the shapes starts its glide there.
        leaves: k ? (join ? join.at : p.from) : shot.start,
        before: k ? kept[k - 1].from : shot.start,
        looks: looks.length ? looks : [{ t: p.from, box: outline.box, point: p.i, state: p.hold ? "held" : "unsure" }],
        thing: p.hold && p.w === null ? null : sizeOf(looks, outline.box),
      };
    });

    const windows = {};
    const larger = {};
    const sizes = turns.map(() => []);
    for (const key of keys) {
      const wide = windowOf(picture, shapes[key].width, shapes[key].height);
      const made = turns.map(({ p, thing }) => widthFor(p.close === null ? close : p.close, thing, wide, widest[key] / LARGER_MOST, shapes[key].width / shapes[key].height));
      // One size for as long as a point holds, and for points on one thing
      // that ask for the same: the larger of theirs.
      for (let first = 0; first < turns.length; ) {
        let last = first;
        while (last + 1 < turns.length && turns[last + 1].met && turns[last + 1].p.close === turns[first].p.close) last++;
        const w = Math.max(...made.slice(first, last + 1).map((m) => m.w));
        for (let k = first; k <= last; k++) made[k] = { ...made[k], w };
        first = last + 1;
      }
      const widths = made.map((m) => m.w);
      const w = Math.max(...widths);
      const geo = w === wide.w ? { w: wide.w, h: wide.h } : { w, h: Math.min(wide.h, even((w * shapes[key].height) / shapes[key].width)) };
      made.forEach((m, k) => sizes[k].push({ key, wide, ...m, h: Math.round((m.w * geo.h) / geo.w), larger: widest[key] / m.w }));
      larger[key] = Math.round((widest[key] / Math.min(...widths)) * 100) / 100;
      if (!wide.axis && widths.every((v) => v === wide.w)) windows[key] = { mode: "full" };
      else windows[key] = { mode: "follow", ...geo, path: windowOver({ shot, turns, widths, geo, picture, steady, times }), keeps: null, spread: null, why: `it ${kept.map((p) => `${p.hold ? "holds on" : "follows"} focus ${p.i}`).join(", then ")}` };
    }
    if (shot !== whole) for (const [key, win] of Object.entries(windows)) if (win.path) windows[key] = windowWithin([{ ...shot, windows }], key, 0, whole.start, whole.end, win);
    out.push({ ...whole, windows });
    const ends = turns.map((turn, k) => (k + 1 < turns.length ? turns[k + 1].leaves : shot.end));
    told.push({
      shot: shot.n,
      words: [...left.map((p) => `${titleOf(p)} was left out: focus ${p.by.i} comes to the same frame of shot ${shot.n}.`), ...turns.flatMap((turn, k) => (ends[k] <= whole.start ? [] : wordsOf(turn, { from: turn.joined, seen: stretchOf(turn.p.i, Math.max(turn.joined, whole.start), ends[k], found.doubts), sizes: sizes[k], earlier: k && turn.joined > whole.start ? turns[k - 1].p.i : null, close }))), ...doubtsOf(found, whole)],
      joins: found.joins.map((j) => ({ ...j, at: r3(j.at) })),
      doubts: found.doubts.map(({ from, to, point, why }) => ({ from: r3(from), to: r3(to), point, why })),
      larger,
    });
    seen.push({ shot: whole, points: kept, looks: found.looks, doubts: found.doubts, still: found.still, guessed: turns.filter((turn) => !turn.p.hold && turn.outline.how === "guess").map((turn) => turn.p) });
  }
  return { shots: out, focus: { points: points.map(asGiven), close, steady, words: restWords(shots, own), shots: told }, seen };
}

// What was seen of a shot from `start` on, where its reading began before
// that.
function foundWithin(found, start) {
  const looks = found.looks.filter((l) => l.t >= start - 1e-6);
  return {
    ...found,
    looks: looks.length ? looks : found.looks.slice(-1),
    joins: found.joins.filter((j) => j.at >= start),
    doubts: found.doubts.filter((d) => d.to > start).map((d) => ({ ...d, from: Math.max(d.from, start) })),
  };
}

// A point as it was given, without what it did not say.
const asGiven = ({ at, x, y, w, h, hold, close }) => ({ at, x, y, ...(w === null ? {} : { w, h }), ...(hold ? { hold } : {}), ...(close === null ? {} : { close }) });

// ─── the words ─────────────────────────────────────────────────────────────

const secs = (t) => `${Number(t).toFixed(2)} s`;
const pixels = (w, h) => `${Math.round(w)} by ${Math.round(h)} pixels`;
const titleOf = (p) => `Focus ${p.i} (at ${p.at} s, ${p.x}, ${p.y})`;
// The moment to give one more point at: the first tenth of a second from
// there on.
const tenth = (t) => Math.ceil(t * 10 - 1e-6) / 10;
// A gap no longer than this is not spoken of.
const GAP = 1;

// From when to when a point's thing was followed: its turn, without what it
// was out of sight for at either end and without the glide to the next one.
function stretchOf(point, from, to, doubts) {
  const out = doubts.filter((d) => d.point === point && d.why !== "parted");
  const [first, last] = [out.find((d) => d.from < from + APART), out.find((d) => d.to > to - APART)];
  const [a, b] = [first ? first.to : from, last ? Math.min(to, last.from) : to];
  return a < b ? [a, b] : [from, to];
}

// What one point's window does: from when to when, how it took over, and how
// large what it looks at is drawn.
function wordsOf({ p, outline, thing, met, leaves }, { from, seen, sizes, earlier, close }) {
  const ask = p.close === null ? close : p.close;
  const guess = !p.hold && outline.how === "guess";
  const [ow, oh] = [outline.box[2] - outline.box[0], outline.box[3] - outline.box[1]];
  const said = [`${titleOf(p)}: ${p.hold ? "held" : "followed"} from ${seen[0].toFixed(2)} to ${secs(seen[1])}${p.hold || guess ? "" : `, ${pixels(ow, oh)}`}.`];
  if (guess) said.push(`The kit could not tell the outline of what is there, so it followed a square of ${Math.round(ow)} pixels. Give w and h, read from the ruler of its look page, for a window that fits it.`);
  if (earlier !== null) said.push(met ? `The way back from it met the way of focus ${earlier} at ${secs(from)}, and the window changes over there.` : `The window glides to it from ${leaves.toFixed(2)} s on and is there at ${secs(from)}.`);
  // What a bound made of the size asked for, each shape once.
  const of = (kind) => sizes.filter((s) => (kind === "over" ? s.over : !s.over && s.bound === kind));
  const keys = (list) => names(list.map((s) => s.key));
  for (const s of of("over")) {
    const wide = thing.w - s.wide.w > 0;
    said.push(`It is too ${wide ? "wide" : "tall"} for a ${s.key} window: ${Math.round(wide ? s.wide.w : s.wide.h)} of its ${Math.round(wide ? thing.w : thing.h)} pixels show.`);
  }
  if (of("over").length) said.push("Its middle is kept; to keep another part of it, as the head, point at that part and give its w and h.");
  // The largest window of the shape can be drawn larger than that already.
  const [small, least] = [of("least").filter((s) => s.w >= s.wide.w), of("least").filter((s) => s.w < s.wide.w)];
  if (small.length) said.push(`In ${keys(small)} the largest window is drawn ${names(small.map((s) => s.larger.toFixed(1)))} times as large as filmed already, so it is not made smaller.`);
  if (least.length) said.push(`A closer window would be drawn more than ${LARGER_MOST} times as large as filmed, so in ${keys(least)} it is ${names(least.map((s) => s.h))} lines high.`);
  const tight = of("thing");
  if (tight.length) said.push(`A window of ${Math.round(ask)} lines would cut it, so in ${keys(tight)} it is ${names(tight.map((s) => s.h))} lines high.`);
  const wide = of("wide");
  if (wide.length) said.push(typeof ask === "number" ? `The picture has no room for a window of ${Math.round(ask)} lines, so ${keys(wide)} ${wide.length > 1 ? "have" : "has"} the largest one.` : `It is so large that it takes the largest window in ${keys(wide)}.`);
  const larger = Math.max(...sizes.filter((s) => s.w < s.wide.w).map((s) => s.larger), 0);
  if (larger > 1.05 && !least.length) said.push(`Drawn at most ${larger.toFixed(1)} times as large as filmed.`);
  return [said.join(" ")];
}

// What is round a doubt: whether the thing was seen for sure before it and
// after it, whether there it went on as what may be something else (`other`,
// said by a doubt of its own), and the second one more point helps most at.
// The way back from a shot's first point can end before the shot's start.
// For one lost for good that is a second after it was, or halfway to where
// its turn ends: a point there holds for most of what is left. For one that
// may be another it is where the two stand clear of each other again, never
// where they parted, as there the one is over the other.
function roundOf(d, { doubts, looks }) {
  const sure = (l) => l.point === d.point && l.state === "sure";
  const beside = (at) => doubts.some((o) => o !== d && o.why === "parted" && o.point === d.point && Math.abs(at(o)) < APART);
  const [earlier, later] = [beside((o) => o.to - d.from), beside((o) => o.from - d.to)];
  const before = earlier || looks.some((l) => l.t <= d.from + 1e-6 && sure(l));
  const after = later || looks.some((l) => l.t >= d.to - 1e-6 && sure(l));
  const half = (d.from + d.to) / 2;
  const [onward, back] = [Math.min(d.from + 1, half), Math.max(d.to - 1, half)];
  const at = d.why === "parted" ? d.clear ?? (before ? onward : back) : !before || (d.why === "gone" && !after) ? d.from : after ? d.to : onward;
  return { before, after, other: earlier || later, at };
}
// Whether a doubt lies within one that says it may be something else: it is
// said with that one.
const inParted = (d, doubts) => doubts.some((o) => o !== d && o.why === "parted" && o.point === d.point && d.from >= o.from - 1e-6 && d.to <= o.to + 1e-6);

// Where it is not sure, each with what to do.
function doubtsOf(found, shot) {
  const words = [];
  for (const d of found.doubts) {
    if (inParted(d, found.doubts)) continue;
    const { before, after, other, at } = roundOf(d, found);
    const again = ` Look at followed.png, and give one more point at ${tenth(at)} s${typeof d.clear === "number" ? ", where it stands clear of the other one," : ""} if it holds something else there.`;
    if (d.why === "parted") {
      const unseen = found.doubts.filter((o) => o !== d && o.point === d.point && o.why !== "parted" && inParted(o, [d]) && o.to - o.from >= GAP).map((o) => `from ${o.from.toFixed(2)} to ${secs(o.to)}`);
      const nothing = unseen.length ? ` Nothing was seen of that ${names([...unseen.slice(0, 3), ...(unseen.length > 3 ? [`${unseen.length - 3} more times`] : [])])}.` : "";
      words.push(`From ${d.to - d.from > APART ? `${d.from.toFixed(2)} to ${secs(d.to)}` : `${secs(d.from)} on`} focus ${d.point} may be something else that looks like it.${nothing}${again}`);
      continue;
    }
    if (d.to - d.from < GAP) continue;
    const gone = d.why === "gone";
    const next = d.to < shot.end - 0.01 && found.joins.find((j) => Math.abs(j.at - d.to) < APART);
    const not = next ? `not found again before focus ${next.point} takes over at ${secs(d.to)}` : `not found again in shot ${shot.n}`;
    if (!before && gone) words.push(`Focus ${d.point} comes into the picture at ${secs(d.to)}, so until then the window waits where it comes in. Give one more point for what to look at before.`);
    else if (!before) words.push(`Focus ${d.point} was not found before ${secs(d.to)}, so until then the window stays where it was first seen. Look at followed.png, and give one more point where it is seen before that.`);
    else if (after && gone) words.push(`Focus ${d.point} left the picture at ${secs(d.from)} and is followed again from ${secs(d.to)}.${other ? "" : again}`);
    else if (after) words.push(`Focus ${d.point} was lost from ${d.from.toFixed(2)} to ${secs(d.to)}; the window went on along the way between.${other ? "" : again}`);
    else if (gone) words.push(`Focus ${d.point} left the picture at ${secs(d.from)} and was ${not}, so the window stays where it left.${next ? "" : " Look at followed.png, and give one more point where it is seen again, if it comes back, or for what to look at from there on."}`);
    else words.push(`Focus ${d.point} was lost at ${secs(d.from)} and ${not}, so the window stays where it was last seen. Look at followed.png, and give one more point where it is seen again.`);
  }
  return words;
}

// The shots without a point.
function restWords(shots, own) {
  const rest = shots.filter((s, i) => !own[i].length);
  if (!rest.length) return [];
  const list = rest.slice(0, 12).map((s) => `${s.n} (${s.start.toFixed(2)} to ${secs(s.end)})`);
  if (rest.length > 12) list.push(`${rest.length - 12} more`);
  return [`Shot${rest.length > 1 ? "s" : ""} ${names(list)} ${rest.length > 1 ? "have" : "has"} no point, so ${rest.length > 1 ? "their" : "its"} windows were planned as without focus. Give ${rest.length > 1 ? "each of them" : "it"} a point too where the thing is in its picture.`];
}

// ─── the look pages ────────────────────────────────────────────────────────

// Which frames the look pages show, at most eight. The seconds asked for, or
// else first where the words ask for one more point or for a size, then a
// frame of each shot that is padded because what moves in it is far apart,
// and in a plan one of every other shot, those without a point first and the
// longest first. `rest` is how many shots of a plan have none.
function pagesFor({ shots, look = null, plan = false, seen = [], held = null, fps = 30, times = null, shown = null }) {
  const wanted = [];
  const put = (shot, at, from) => {
    if (wanted.length < LOOKS_MOST && !wanted.some((p) => p.shot === shot && Math.abs(p.at - at) < 0.05)) wanted.push({ shot, at, ...from });
  };
  const add = (shot, at) => {
    // Where a frame stands then its own second, from which on what moves is
    // read (things.js), so that it is read in the frame the page shows. The
    // page is drawn from that second too (`from`), as to the hundredth it can
    // lie before the frame, where the one before is on show.
    const own = onShow(times, at);
    // The first shot of a part can begin inside of a frame, the one `shown`.
    if (own < shot.start && shot === shots[0] && shown !== null) return put(shot, Math.round(Math.max(at, shot.start) * 100) / 100, { from: own });
    if (own < at && own >= shot.start - 0.003) put(shot, Math.floor((own + 0.001) * 100 + 1e-6) / 100, { from: own });
    else put(shot, own < at ? shot.start : Math.round(at * 100) / 100, {});
  };
  // A frame is taken from its second on, so one asked for past a shot's last
  // frame would be the next shot's, or none, as where the picture ends
  // before the sound does: the last frame it is there, by `times` where they
  // are known, as a frame that stands can come long before the end.
  const late = 1.5 / (fps > 0 ? fps : 30);
  const lastOf = (s) => {
    const end = Math.min(s.end, held ? held.from : s.end);
    return Math.max(end - late, (times && times.findLast((t) => t < end - 0.003)) || 0);
  };
  const within = (s, t) => {
    const last = lastOf(s);
    const cap = Math.floor(last * 100 + 1e-6) / 100;
    return Math.max(s.start, t <= cap ? t : onShow(times, last) < last ? last : cap);
  };
  if (look) {
    for (const t of look) {
      const shot = shots.findLast((s, i) => !i || s.start <= t + 0.005);
      add(shot, within(shot, t));
    }
    return { pages: numbered(wanted), rest: 0 };
  }
  for (const s of seen) {
    const shot = shots.find((one) => one.n === s.shot.n);
    for (const p of s.guessed) add(shot, within(shot, p.from));
    for (const d of s.doubts) if (d.why === "parted" || (d.to - d.from >= GAP && !inParted(d, s.doubts))) add(shot, within(shot, tenth(roundOf(d, s).at)));
  }
  const pointed = new Set(seen.map((s) => s.shot.n));
  const longest = (list) => [...list].sort((a, b) => b.end - b.start - (a.end - a.start) || a.n - b.n);
  const open = longest(shots.filter((s) => !pointed.has(s.n)));
  const rest = plan ? [...open.filter((s) => !isApart(s)), ...longest(shots.filter((s) => pointed.has(s.n)))] : [];
  for (const s of [...open.filter(isApart), ...rest]) if (!wanted.some((p) => p.shot === s)) add(s, within(s, (s.start + (s.fade || 0) + s.end) / 2));
  return { pages: numbered(wanted), rest: plan ? shots.filter((s) => !wanted.some((p) => p.shot === s)).length : 0 };
}
const numbered = (pages) => pages.sort((a, b) => a.at - b.at).map((p, i) => ({ file: i ? `look-${i + 1}.png` : "look.png", ...p }));
// A shot padded in a shape because what moves in it is wider than the window.
const isApart = (shot) => Object.values(shot.windows).some((w) => w && w.apart);

// The pages with the things that move in each, numbered from left to right
// and on from page to page. Whether the camera stands still there is for the
// eyes to say: the reading's own flag for a camera that moves (analyze.js) is
// set in a flat picture that one thing crosses, and not in a slow pan.
async function lookAt(pages, { info, name, work, picture, times = null, keyTimes = null, log = () => {}, eyes = null }) {
  const { thingsAt } = eyes || require("./things");
  let n = 0;
  const out = [];
  for (const page of pages) {
    const inside = page.from !== undefined && page.from < page.shot.start - 0.003;
    const scene = sceneOf(inside ? { ...page.shot, start: page.from } : page.shot, { info, name, work, picture, times, keyTimes, log });
    const find = () => thingsAt(scene, inside ? page.from : page.at);
    // What the system killed, as when memory runs out, is done once more, as
    // a frame of the sheet is (sheet.js grabAll()).
    const { still, things, more = 0 } = await find().catch((err) => {
      if (err.signal === "SIGKILL") return find();
      throw err;
    });
    out.push({ ...page, still, things: [...things].sort((a, b) => a.x - b.x || a.y - b.y).map((thing) => ({ n: ++n, ...thing })), more });
  }
  return out;
}

// A point as focus takes it in one text: its second and its place.
const pointText = (at, x, y) => `"${at} ${x},${y}"`;

// What one page shows, in words, so a thing can be asked for by its number
// without the picture: each number with its point, ready to give, and how many
// smaller things have none. Of several shots, where this one starts and ends
// is said too, as a point counts from its shot's start.
function pageWords({ page, shot, at, still, things, more = 0 }, shots = []) {
  const span = shots.length > 1 ? shots.find((s) => s.n === shot) : null;
  const what = things.length ? `What moves there, each with its point: ${things.map((t) => `${t.n} ${pointText(at, t.x, t.y)} (${pixels(t.w, t.h)})`).join("; ")}.${more ? ` ${more} smaller ${more > 1 ? "things that move have" : "thing that moves has"} no number: read the place and the size of one from the ruler.` : ""}` : still ? "Nothing was seen moving there." : "The camera moves there, so nothing is numbered.";
  return `${page}: shot ${shot}${span ? ` (${Number(span.start).toFixed(2)} to ${secs(span.end)})` : ""} at ${secs(at)}. ${what}`;
}

// The shots that are padded because what moves is far apart, and what to do
// about it: what the user named is taken, and only else they are asked.
function apartWords(shots, pages, pointed = []) {
  const apart = shots.filter((s) => isApart(s) && !pointed.includes(s.n));
  if (!apart.length) return [];
  const one = apart.length === 1;
  const list = apart.slice(0, 12).map((s) => s.n);
  if (apart.length > 12) list.push(`${apart.length - 12} more`);
  const on = pages.filter((p) => apart.some((s) => s.n === p.shot.n));
  const shows = on.length ? `${names(on.map((p) => p.file))} ${on.length > 1 ? "show" : "shows"} ${one ? "it" : "them"} with ${on.some((p) => p.things.length) ? "numbers" : "a ruler"}; ` : "";
  return [`Shot${one ? "" : "s"} ${names(list.map(String))} ${one ? "is" : "are"} padded, as what moves in ${one ? "it" : "them"} is far apart. To crop ${one ? "it" : "one"}, take the thing the user named there or ask which one: ${shows}give focus its point.`];
}

// How to have the windows follow one thing, or, where focus was given, how
// to give one more point, with the first thing numbered on the pages as the
// example, or else the middle of the first page's picture. `where` is how
// a page is named: by its path, where the reader has none. The example is the
// text of a point in a list, which --params and makersmcp's tools both take.
function howWords(pages, picture, focus = null, where = (page) => page) {
  if (!pages.length) return "";
  const page = pages.find((p) => p.things.length) || pages[0];
  const thing = page.things[0];
  const [x, y] = thing ? [thing.x, thing.y] : [Math.round(picture.x + picture.w / 2), Math.round(picture.y + picture.h / 2)];
  const point = pointText(page.at, x, y);
  const read = `in the video's pixels, read from ${where(page.page)}${thing ? "" : "'s ruler, and after it the thing's size, like 90x210"}`;
  const said = focus
    ? [`Where followed.png shows something else, plan again with one more point in focus: that second, and the place of the right thing then, ${read}. ${thing ? `Number ${thing.n}` : "The middle of its picture"} is ${point}; look draws other seconds.`]
    : thing
      ? [`To have the windows follow one thing, find its number on ${where(page.page)} and plan again with its point as focus. Number ${thing.n} is "focus": [${point}].`]
      : [`To have the windows follow one thing, plan again with its point as focus: its second and its place, ${read}. The middle of its picture is "focus": [${point}].`];
  if (!focus && new Set(pages.map((p) => p.shot)).size > 1) said.push("Give a point for each shot the thing is in.");
  if (thing && focus) said.push("Where one number is on two things, give the size of the right one too, after its place, like 90x210, read from the ruler.");
  const bare = thing && pages.find((p) => !p.things.length);
  if (bare) said.push(`On a page without numbers read the thing's place and its size from the ruler, for a point such as "${bare.at} ${Math.round(picture.x + picture.w / 2)},${Math.round(picture.y + picture.h / 2)} 90x210".`);
  if (!focus && pages.reduce((n, p) => Math.max(n, p.things.length), 0) > 1) said.push("Where several things fit what the user asked for, show the page and ask for the number; where one does, take it.");
  return said.join(" ");
}

// All a run says of its focus: shot by shot, then of the shots without a
// point.
const focusWords = (focus) => [...focus.shots.flatMap((s) => s.words), ...focus.words];

// The members of crop.json and formats.json for the pages.
const pagesAsJson = (pages) => pages.map(({ file, shot, at, still, things, more }) => ({ page: file, shot: shot.n, at, still, things, ...(more ? { more } : {}) }));

module.exports = { readFocus, readClose, readSteady, readLook, asGiven, fitFocus, focusShots, pagesFor, lookAt, pageWords, howWords, apartWords, focusWords, pagesAsJson, sceneOf, shotOf, widthFor, middles, smooth, inside, tenth, names, isApart, STEP, GAP, LOOKS_MOST, LARGER_MOST };
