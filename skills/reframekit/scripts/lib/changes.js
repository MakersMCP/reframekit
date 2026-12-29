"use strict";

// What changes in a recording and where, and where it waits, from the small
// copies of its picture analyze.js reads, ten a second or fewer: for a GIF of it
// (readme.js), whose plan shows the moments by it.

// A cell of a copy is touched once its brightness is further than TOUCHED from
// what it was when it was last touched, which is over a coder's noise but for a
// cell now and then, and has changed once it is further than CHANGED from what it
// was when it last changed: a slow fade adds up to that, and so do thin letters in
// a large picture. A color is the mean of four cells and changes from COLOR on,
// as a coder draws it anew at a key frame.
const TOUCHED = 3;
const CHANGED = 7;
const COLOR = 5;

// The changes from each copy to the next. analyze.js hands every copy to take()
// as ffmpeg gives it, its brightness by cells and then its two colors at half
// that size. The cells kept of a step, and its energy, are those of `area` alone,
// a part of the picture in shares of its sides, where one is given; its sums along
// the columns and the rows are of all that changed.
class Changes {
  constructor(area = null) {
    Object.assign(this, { area, steps: [], held: null });
  }

  take(frame, gw, gh) {
    if (!this.held) {
      Object.assign(this, { gw, gh, held: Uint8Array.from(frame), firm: Uint8Array.from(frame), inside: this.cellsOf(gw, gh), far: new Uint8Array(gw * gh) });
      this.steps.push({ energy: 0, count: 0, cells: null });
      return;
    }
    const { held, firm, inside, far } = this;
    const size = gw * gh;
    const half = gw >> 1;
    const [u, v] = [size, size + half * (gh >> 1)];
    far.fill(0);
    for (let y = 0, i = 0; y < gh >> 1; y++) {
      for (let x = 0; x < half; x++, i++) {
        const by = Math.max(Math.abs(frame[u + i] - held[u + i]), Math.abs(frame[v + i] - held[v + i]));
        if (by <= COLOR) continue;
        held[u + i] = frame[u + i];
        held[v + i] = frame[v + i];
        for (const at of [2 * y * gw + 2 * x, (2 * y + 1) * gw + 2 * x]) far[at] = far[at + 1] = Math.min(255, CHANGED + by - COLOR);
      }
    }
    const cols = new Float32Array(gw);
    const rows = new Float32Array(gh);
    let energy = 0;
    let count = 0;
    let touched = 0;
    for (let y = 0, i = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++, i++) {
        const now = Math.abs(frame[i] - held[i]);
        const since = Math.abs(frame[i] - firm[i]);
        if (now > TOUCHED) held[i] = frame[i];
        if (since > CHANGED) firm[i] = frame[i];
        const by = Math.max(far[i], since > CHANGED ? since : now > TOUCHED ? Math.min(CHANGED, now) : 0);
        far[i] = by;
        if (!by) continue;
        if (by > CHANGED) {
          cols[x] += by - TOUCHED;
          rows[y] += by - TOUCHED;
        }
        if (inside && !inside[i]) {
          far[i] = 0;
          continue;
        }
        energy += by;
        touched++;
        if (by > CHANGED) count++;
      }
    }
    // The cells touched and by how much, or where they are many those that changed,
    // or where these are many too, as in a scene that moves, none of them.
    const few = size / 16;
    const least = touched <= few ? 1 : count <= few ? CHANGED + 1 : 256;
    const cells = new Uint16Array(least === 1 ? touched : least === 256 ? 0 : count);
    for (let i = 0, k = 0; k < cells.length; i++) if (far[i] >= least) cells[k++] = i;
    this.steps.push({ energy, count, cells, by: Uint8Array.from(cells, (i) => far[i]), cols, rows });
  }

  cellsOf(gw, gh) {
    if (!this.area) return null;
    const { x, y, w, h } = this.area;
    const out = new Uint8Array(gw * gh);
    for (let r = 0; r < gh; r++) for (let c = 0; c < gw; c++) if ((c + 0.5) / gw >= x && (c + 0.5) / gw <= x + w && (r + 0.5) / gh >= y && (r + 0.5) / gh <= y + h) out[r * gw + c] = 1;
    return out;
  }

  // The steps of a part, each with its time.
  within(times, { from, to }) {
    return this.steps.map((s, i) => ({ ...s, t: times[i] })).filter((s, i) => i && s.t > from + 1e-6 && s.t < to + 1e-6);
  }
}

// The stretches in which the recording waits: nothing changes, or no more than
// small things that go round in their places, as a caret that blinks, a wheel
// that turns, a clock or a counter. A cell goes round while it is touched again
// and again, no two times further apart than AGAIN, for LONG in all. The first of
// its changes there brought the thing and the last one is what it leaves, so those
// two are no wait, and neither is one that changes once and stays, as what is
// typed or ticked does.
const AGAIN = 1.5;
const LONG = 1.5;
// The most of a picture's cells that change at once in a wait.
const SMALL = 0.01;
const SMALL_CELLS = 40;
// A counter carries over to the cells beside it, up to BESIDE away, and goes on
// where it was, for SETTLED before and after; a caret goes along with what is typed.
const BESIDE = 3;
const SETTLED = 1;
// A cell or two of noise come up now and then in a phone's recording: what
// happens within a second has to be this much in all.
const LATELY = 1;
const ENOUGH = 6;
// A wait ends a little before the copy that shows what ends it, which can have
// begun right after the copy before.
const BEFORE = 0.2;
const WAIT_LEAST = 1;
function waitsIn(steps, { from, to }, { gw, gh, fps }) {
  // How each cell was touched, in rows of one touch after another: the steps a
  // row goes from and to, and the first and last that changed the cell.
  const rows = new Map();
  for (const [k, s] of steps.entries()) {
    for (const [n, i] of s.cells.entries()) {
      const list = rows.get(i) || rows.set(i, []).get(i);
      let row = list[list.length - 1];
      if (!row || s.t - steps[row.to].t > AGAIN) list.push((row = { from: k, to: k, first: -1, last: -1 }));
      row.to = k;
      if (s.by[n] <= CHANGED) continue;
      if (row.first < 0) row.first = k;
      row.last = k;
    }
  }
  const seen = new Map();
  const rowAt = (i, k) => {
    const list = rows.get(i);
    let n = seen.get(i) || 0;
    while (list[n].to < k) n++;
    seen.set(i, n);
    return list[n];
  };
  const most = Math.max(SMALL_CELLS, SMALL * gw * gh);
  // How much a step brings, takes away or moves, over what counts as a change.
  const happens = (s, k) => {
    if (s.count > most) return Infinity;
    const alone = [];
    const round = [];
    for (const [n, i] of s.cells.entries()) {
      const row = rowAt(i, k);
      const goes = steps[row.to].t - steps[row.from].t >= LONG;
      const ends = (k === row.first && s.t - from > AGAIN) || (k === row.last && to - s.t > AGAIN);
      if (!goes || ends) {
        if (s.by[n] > CHANGED) alone.push([i, s.by[n]]);
      } else if (s.t - steps[row.from].t >= SETTLED && steps[row.to].t - s.t >= SETTLED) round.push(i);
    }
    const beside = (a, b) => Math.abs((a % gw) - (b % gw)) <= BESIDE && Math.abs(Math.floor(a / gw) - Math.floor(b / gw)) <= BESIDE;
    return alone.reduce((sum, [i, by]) => (round.some((other) => beside(i, other)) ? sum : sum + by - CHANGED), 0);
  };
  const out = [];
  let begin = from;
  const before = 1 / fps + BEFORE;
  const ended = (t) => {
    if (t - begin >= WAIT_LEAST) out.push({ from: begin, to: t });
  };
  let lately = [];
  for (const [k, s] of steps.entries()) {
    const much = s.count ? happens(s, k) : 0;
    if (!much) continue;
    lately = [...lately.filter((one) => s.t - one.t <= LATELY), { t: s.t, much }];
    if (lately.reduce((sum, one) => sum + one.much, 0) < ENOUGH) continue;
    ended(lately[0].t - before);
    begin = s.t;
    lately = [];
  }
  ended(to);
  return out;
}

// The part of `picture`, that of the video within its bars, nearly all that
// changes lies in, in the video's even pixels: `picture` itself where it is most
// of it, and null where nothing changes. What changes little in all, as a clock
// in a corner does, is left out.
const FEW = 0.004;
const MOST_OF = 0.8;
function boxOf(steps, { from, to }, { displayWidth: W, displayHeight: H }, picture) {
  const sums = [null, null];
  for (const s of steps) {
    if (s.t <= from || s.t > to) continue;
    for (const [k, list] of [s.cols, s.rows].entries()) {
      sums[k] = sums[k] || new Float64Array(list.length);
      for (let i = 0; i < list.length; i++) sums[k][i] += list[i];
    }
  }
  if (!sums[0] || !sums[0].some((n) => n > 0)) return null;
  const [[x0, x1], [y0, y1]] = sums.map((sum, k) => {
    const all = sum.reduce((a, b) => a + b, 0);
    const side = k ? H : W;
    const cell = side / sum.length;
    let [a, z] = [0, sum.length - 1];
    for (let left = all * FEW; a < z && sum[a] <= left; a++) left -= sum[a];
    for (let left = all * FEW; z > a && sum[z] <= left; z--) left -= sum[z];
    return [2 * Math.floor((Math.max(0, a - 0.5) * cell) / 2), 2 * Math.ceil(Math.min(side, (z + 1.5) * cell) / 2)];
  });
  const [left, top] = [Math.max(x0, picture.x), Math.max(y0, picture.y)];
  const [w, h] = [Math.min(x1, picture.x + picture.w) - left, Math.min(y1, picture.y + picture.h) - top];
  return !(w > 0 && h > 0) || w * h > MOST_OF * picture.w * picture.h ? { ...picture } : { x: left, y: top, w, h };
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

module.exports = { Changes, waitsIn, boxOf, momentsOf };
