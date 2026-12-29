"use strict";

// What changes in a recording and where, and where it waits, from the small
// copies of its picture analyze.js reads, ten a second or fewer: for a GIF of it
// (readme.js), whose plan shows the moments by it.

// What changed from each small copy of the picture to the next (analyze.js), ten
// a second or fewer: how much, and the cells it is in.
function changesOf(frames, { from, to }) {
  const ends = (list) => {
    let [a, z] = [0, list.length - 1];
    while (a <= z && !(list[a] > 0)) a++;
    while (z >= a && !(list[z] > 0)) z--;
    return [a, z];
  };
  return frames
    .filter((f) => f.motionCols && f.t > from + 1e-6 && f.t < to + 1e-6)
    .map((f) => {
      if (!(f.energy > 0)) return { t: f.t, energy: 0 };
      const [x0, x1] = ends(f.motionCols);
      const [y0, y1] = ends(f.motionRows);
      return { t: f.t, energy: f.energy, cells: f.moving, x0, x1, y0, y1 };
    });
}

// The stretches in which the recording waits: nothing changes, or no more than
// two small things that stay in their places, as a caret that blinks, a clock or
// a wheel that turns. What is typed goes on from place to place and is none.
// A caret in a terminal of 24 rows is up to five cells high.
const SMALL = 4;
const SMALL_HIGH = 6;
const SMALL_CELLS = 16;
const PLACES = 2;
const NEAR = 1.5;
// A place that is no older than this when the picture goes on belongs to what
// goes on, as the first letters typed do, and a wait ends a little before it.
const YOUNG = 1.5;
const BEFORE = 0.3;
const WAIT_LEAST = 1;
function waitsIn(changes, { from, to }) {
  const out = [];
  let begin = from;
  let places = [];
  const small = (s) => s.x1 - s.x0 < SMALL && s.y1 - s.y0 < SMALL_HIGH && s.cells <= SMALL_CELLS;
  const middle = (s) => [(s.x0 + s.x1) / 2, (s.y0 + s.y1) / 2];
  const ended = (at) => {
    if (at - begin >= WAIT_LEAST) out.push({ from: begin, to: at });
  };
  for (const s of changes) {
    if (!s.energy) continue;
    if (small(s)) {
      const [x, y] = middle(s);
      if (places.some((p) => Math.abs(p.x - x) <= NEAR && Math.abs(p.y - y) <= NEAR)) continue;
      if (places.length < PLACES) {
        places.push({ x, y, since: s.t });
        continue;
      }
    }
    const young = places.filter((p) => s.t - p.since < YOUNG).map((p) => p.since);
    ended(Math.min(s.t, ...young) - BEFORE);
    begin = s.t;
    places = [];
  }
  ended(to);
  return out;
}

// The part of the picture nearly all that changes lies in, in the video's even
// pixels, or null where that is most of it. What changes little in all, as a
// clock in a corner does, is left out.
const FEW = 0.004;
const MOST_OF = 0.8;
function boxOf(frames, { from, to }, { displayWidth: W, displayHeight: H }) {
  const sums = [null, null];
  for (const f of frames) {
    if (!f.motionCols || f.t <= from || f.t > to || !(f.energy > 0)) continue;
    for (const [k, list] of [f.motionCols, f.motionRows].entries()) {
      sums[k] = sums[k] || new Float64Array(list.length);
      for (let i = 0; i < list.length; i++) sums[k][i] += list[i];
    }
  }
  if (!sums[0]) return null;
  const [[x0, x1], [y0, y1]] = sums.map((sum, k) => {
    const all = sum.reduce((a, b) => a + b, 0);
    const side = k ? H : W;
    const cell = side / sum.length;
    let [a, z] = [0, sum.length - 1];
    for (let left = all * FEW; a < z && sum[a] <= left; a++) left -= sum[a];
    for (let left = all * FEW; z > a && sum[z] <= left; z--) left -= sum[z];
    return [2 * Math.floor((Math.max(0, a - 0.5) * cell) / 2), 2 * Math.ceil(Math.min(side, (z + 1.5) * cell) / 2)];
  });
  const [w, h] = [Math.min(W, x1) - x0, Math.min(H, y1) - y0];
  return w * h > MOST_OF * W * H ? null : { x: x0, y: y0, w, h };
}

// The moments a page shows: the first and the last, and between them about one a
// second, `MOMENTS` at most, half of them by the clock and half by how much
// changes, each at the calmest copy near it.
const MOMENTS = 24;
const CALM = 0.4;
const APART = 0.2;
function momentsOf(changes, { from, to }) {
  const lasts = to - from;
  const last = changes.length ? Math.max(from, changes[changes.length - 1].t) : from;
  const n = Math.min(MOMENTS - 2, Math.max(2, Math.round(lasts) - 1));
  const levels = changes.map((s) => Math.sqrt(s.energy)).sort((a, b) => a - b);
  const top = levels[Math.floor(levels.length * 0.95)] || 1;
  const weights = changes.map((s) => Math.min(1, Math.sqrt(s.energy) / top));
  const all = weights.reduce((a, b) => a + b, 0);
  const out = [from];
  let sum = 0;
  let k = 0;
  for (const [i, s] of changes.entries()) {
    sum += weights[i];
    const clock = (s.t - from) / lasts;
    const passed = 0.5 * clock + 0.5 * (all > 0 ? sum / all : clock);
    if (passed < (k + 0.5) / n) continue;
    while (k < n && passed >= (k + 0.5) / n) k++;
    const near = changes.filter((c) => Math.abs(c.t - s.t) <= CALM);
    const calmest = near.reduce((a, b) => (b.energy < a.energy || (b.energy === a.energy && Math.abs(b.t - s.t) < Math.abs(a.t - s.t)) ? b : a)).t;
    if (calmest > out[out.length - 1] + APART && calmest < last - APART) out.push(calmest);
  }
  return last > from + APART ? [...out, last] : out;
}

module.exports = { changesOf, waitsIn, boxOf, momentsOf };
