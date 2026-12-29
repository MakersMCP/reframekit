"use strict";

// What changes in a recording and where, and where it waits, from the small
// copies of its picture analyze.js reads, ten a second or fewer: for a GIF of it
// (readme.js), whose plan shows the moments by it.

// A cell of a copy has changed once its brightness is further than CHANGED from
// what it was when it last did, which is over a coder's noise but for a cell now
// and then: a slow fade adds up to that, and so do thin letters in a large picture.
// A color is the mean of four cells and changes from COLOR on, as a coder draws it
// anew at a key frame.
const CHANGED = 7;
const COLOR = 10;
// A copy in which more of its cells change than this shows another screen.
const MOST = 0.01;
const MOST_CELLS = 40;
// What a small change is, the seconds before it and after it tell.
const ROUND = 2.5;
// A number that counts, a clock's or a percentage, is a box of so many cells of a
// copy 256 wide or high, no wider than FLAT times its height, in one place: what
// changes there before and after lies in boxes that share SAME of their room. What
// is next to it, up to NEAR away, belongs to it, and a field that takes another
// color, by more than HUE, is no number.
const WIDE = 20;
const HIGH = 12;
const FLAT = 2.5;
const NEAR = 2;
const SAME = 0.5;
const HUE = 30;

// The box round some cells, as its first and last columns and rows.
const boxRound = (cells, gw) => {
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const c of cells) {
    const [x, y] = [c % gw, Math.floor(c / gw)];
    [box[0], box[1], box[2], box[3]] = [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)];
  }
  return box;
};
const roomOf = ([x0, y0, x1, y1]) => Math.max(0, x1 - x0 + 1) * Math.max(0, y1 - y0 + 1);
// The share two boxes have in common of the room they take together.
const shared = (a, b) => {
  const both = roomOf([Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])]);
  return both / (roomOf(a) + roomOf(b) - both);
};
// Cells in groups that touch.
function touching(cells, gw) {
  const left = new Set(cells);
  const groups = [];
  for (const first of left) {
    left.delete(first);
    const group = [first];
    for (const c of group) {
      for (const dy of [-gw, 0, gw]) for (const dx of [-1, 0, 1]) if ((c % gw) + dx >= 0 && (c % gw) + dx < gw && left.delete(c + dy + dx)) group.push(c + dy + dx);
    }
    groups.push(group);
  }
  return groups;
}

// The changes from each copy to the next. analyze.js hands every copy to take()
// as ffmpeg gives it, its brightness by cells and then its two colors at half
// that size. A step's energy and news are those of `area` alone, a part of the
// picture in shares of its sides, where one is given; its sums along the columns
// and the rows are of all that changed.
//
// The news of a copy is what it brings that was not there before. A caret that
// blinks and a wheel that turns bring looks their places had in the seconds before,
// and are none. What was never there is, and so is a change after which the place
// rests: a wheel that stops, or gives way to a tick. A number that counts is let
// through (counts()). So whatever else is left out of a wait was on show before.
class Changes {
  constructor(area = null) {
    Object.assign(this, { area, steps: [] });
  }

  begin(copy, gw, gh, fps) {
    const cells = gw * gh;
    const round = Math.round(ROUND * fps);
    // The copies of the seconds before one and after it, each with what changed in
    // it and by how much.
    const ring = Array.from({ length: 2 * round + 2 }, () => ({ copy: new Uint8Array(copy.length), by: new Uint8Array(copy.length), found: [], many: false }));
    Object.assign(this, { gw, gh, cells, round, ring, firm: Uint8Array.from(copy), last: new Int32Array(copy.length), most: Math.max(MOST_CELLS, MOST * cells), inside: this.insideOf(gw, gh) });
  }

  insideOf(gw, gh) {
    if (!this.area) return null;
    const { x, y, w, h } = this.area;
    const out = new Uint8Array(gw * gh);
    for (let r = 0; r < gh; r++) for (let c = 0; c < gw; c++) if ((c + 0.5) / gw >= x && (c + 0.5) / gw <= x + w && (r + 0.5) / gh >= y && (r + 0.5) / gh <= y + h) out[r * gw + c] = 1;
    return out;
  }

  at(k) {
    return this.ring[k % this.ring.length];
  }

  // The cells one value of a copy is of: its own, or the four of a color.
  cellsOf(i) {
    const { gw, cells } = this;
    if (i < cells) return [i];
    const color = (i - cells) % (cells / 4);
    const first = 2 * Math.floor(color / (gw / 2)) * gw + 2 * (color % (gw / 2));
    return [first, first + 1, first + gw, first + gw + 1];
  }

  take(copy, gw, gh, fps) {
    if (!this.steps.length) this.begin(copy, gw, gh, fps);
    const { cells, round, firm, last, inside } = this;
    const k = this.steps.length;
    const here = this.at(k);
    here.copy.set(copy);
    for (const { i } of here.found) here.by[i] = 0;
    here.found = [];
    const cols = new Float32Array(gw);
    const rows = new Float32Array(gh);
    const changed = [];
    let energy = 0;
    let count = 0;
    for (let i = 0; i < copy.length; i++) {
      const by = Math.abs(copy[i] - firm[i]);
      if (by <= (i < cells ? CHANGED : COLOR)) continue;
      const of = this.cellsOf(i);
      for (const c of of) {
        cols[c % gw] += by;
        rows[Math.floor(c / gw)] += by;
      }
      if (inside && !of.some((c) => inside[c])) continue;
      changed.push(i);
      energy += by * of.length;
      count += of.length;
    }
    here.many = count > this.most;
    for (const i of changed) {
      if (!here.many) {
        const by = Math.abs(copy[i] - firm[i]);
        here.by[i] = by;
        // How far it is from every look it had in the seconds before.
        let far = by;
        for (let q = Math.max(0, k - round); q <= last[i]; q++) far = Math.min(far, Math.abs(copy[i] - this.at(q).copy[i]));
        here.found.push({ i, by, far });
      }
      firm[i] = copy[i];
      last[i] = k;
    }
    this.steps.push({ energy, cols, rows, news: 0 });
    if (k >= round) this.steps[k - round].news = this.newsOf(k - round, false);
  }

  // How much the copy brings that is new, over what counts as a change. `late` has
  // the recording end within the seconds after it.
  newsOf(k, late) {
    const { found, many } = this.at(k);
    if (many) return Infinity;
    const { cells, last } = this;
    const at = new Map();
    for (const { i, by, far } of found) {
      const news = Math.max(0, (!late && last[i] === k ? by : far) - CHANGED);
      for (const c of this.cellsOf(i)) {
        const one = at.get(c) || at.set(c, { by: 0, color: 0, news: 0 }).get(c);
        one.by = Math.max(one.by, by);
        one.news = Math.max(one.news, news);
        if (i >= cells) one.color = Math.max(one.color, by);
      }
    }
    return touching(at.keys(), this.gw).reduce((sum, group) => {
      const news = group.reduce((all, c) => all + at.get(c).news, 0);
      return news && !this.counts(k, group, at, late) ? sum + news : sum;
    }, 0);
  }

  // Whether the cell changed in one of these copies, or a color over it.
  changedIn(c, from, to) {
    const { gw, cells } = this;
    const color = cells + (gw / 2) * Math.floor(c / gw / 2) + Math.floor((c % gw) / 2);
    for (let q = from; q <= to; q++) {
      const { by } = this.at(q);
      if (by[c] || by[color] || by[color + cells / 4]) return true;
    }
    return false;
  }

  // Whether the cells of a group are of a number that counts: most of them changed
  // in the seconds before too, and what changes there then and in those after, as
  // far as the screen is the same, lies in one place. A letter typed where a caret
  // blinked does not.
  counts(k, group, at, late) {
    if (group.some((c) => at.get(c).color > HUE)) return false;
    const { gw, gh, round, steps } = this;
    const side = Math.max(gw, gh) / 256;
    const from = Math.max(1, k - round);
    let to = Math.min(steps.length - 1, k + round);
    for (let q = k + 1; q <= to; q++) if (this.at(q).many) [to, late] = [q - 1, true];
    let box = boxRound(group, gw);
    let before = [];
    let after = [];
    for (let room = 0; room !== roomOf(box); ) {
      room = roomOf(box);
      const [x0, y0, x1, y1] = box;
      if (x1 - x0 + 1 > WIDE * side || y1 - y0 + 1 > HIGH * side) return false;
      const near = [];
      for (let y = Math.max(0, y0 - 1); y <= Math.min(gh - 1, y1 + 1); y++) for (let x = Math.max(0, x0 - NEAR); x <= Math.min(gw - 1, x1 + NEAR); x++) near.push(y * gw + x);
      before = near.filter((c) => this.changedIn(c, from, k - 1));
      after = near.filter((c) => this.changedIn(c, k + 1, to));
      box = boxRound([...group, ...before, ...after], gw);
    }
    if (!before.length || !(after.length || late)) return false;
    if (box[2] - box[0] + 1 > FLAT * (box[3] - box[1] + 1) + 2) return false;
    if (after.length && shared(boxRound(before, gw), boxRound(after, gw)) < SAME) return false;
    const again = new Set(before);
    const by = (cells) => cells.reduce((sum, c) => sum + at.get(c).by, 0);
    return by(group.filter((c) => again.has(c))) >= by(group) / 2;
  }

  // The steps of a part, each with its time.
  within(times, { from, to }) {
    const { steps, round } = this;
    for (let k = Math.max(0, steps.length - round); k < steps.length; k++) steps[k].news = this.newsOf(k, true);
    return steps.map((s, i) => ({ ...s, t: times[i] })).filter((s, i) => i && s.t > from + 1e-6 && s.t < to + 1e-6);
  }
}

// The stretches in which the recording waits: no copy brings anything new. A cell or
// two of noise come up now and then in a phone's recording, so what comes within
// a second has to be ENOUGH in all. A picture that stands for less than a copy's
// time is in none of them: `flashes` has the seconds of those that fill the screen.
const LATELY = 1;
const ENOUGH = 10;
// A wait ends a little before the copy that shows what ends it, which can have
// begun right after the copy before.
const BEFORE = 0.2;
const WAIT_LEAST = 1;
function waitsIn(steps, { from, to }, { fps, flashes = [] }) {
  const out = [];
  const before = 1 / fps + BEFORE;
  let begin = from;
  let lately = [];
  const ended = (t) => {
    if (t - begin >= WAIT_LEAST) out.push({ from: begin, to: t });
  };
  const news = [...steps.filter((s) => s.news), ...flashes.filter((t) => t > from && t < to).map((t) => ({ t, news: Infinity }))].sort((a, b) => a.t - b.t);
  for (const s of news) {
    lately = [...lately.filter((one) => s.t - one.t <= LATELY), s];
    if (lately.reduce((sum, one) => sum + one.news, 0) < ENOUGH) continue;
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
