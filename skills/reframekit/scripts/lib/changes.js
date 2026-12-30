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
// What a small change is, the seconds before it and after it tell: a look its place
// had within ROUND before is nothing new, and a place that keeps one for RESTS has
// come to it.
const ROUND = 2.5;
const RESTS = 1.5;
// A number that goes on by itself is a box of so many cells of a copy 256 wide or
// high, no wider than FLAT times its height. What is next to it, up to NEAR away,
// belongs to it, and a field that takes another color, by more than HUE, is no
// number. Two boxes are in one place where they share SAME of their room.
const WIDE = 20;
const HIGH = 12;
const FLAT = 2.5;
const NEAR = 2;
const SAME = 0.5;
const HUE = 30;
// It runs, as a percentage does, with a change there within SOON before and after
// each, sooner than a person presses the next time, or it has a step a second, as a
// clock does: in the SPAN seconds before one and after it at least BEATS whole
// seconds, and HITS of them with a step. What comes in its place is there within
// COMES. SOON is no longer than a figure rests between two presses when each has it
// jump up or fade in.
const SOON = 0.2;
const SPAN = 5;
const BEATS = 4;
const HITS = 0.85;
const COMES = 0.5;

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
// The share of the narrower one's columns the other has too: a number that goes
// from 9 to 10 is wider from then on.
const alongside = (a, b) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]) + 1) / (Math.min(a[2] - a[0], b[2] - b[0]) + 1);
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
// rests: a wheel that stops, or gives way to a tick. A number that goes on by itself
// is let through (goesOn()). So whatever else is left out of a wait was on show before.
class Changes {
  constructor(area = null) {
    Object.assign(this, { area, steps: [] });
  }

  begin(copy, gw, gh, fps) {
    const cells = gw * gh;
    const round = Math.round(ROUND * fps);
    const span = Math.round(SPAN * fps);
    const soon = Math.floor(SOON * fps + 1e-6);
    const rests = Math.round(RESTS * fps);
    // The copies of the seconds before one and after it, each with what changed in
    // it, by how much in every cell, and with what is new of that.
    const ring = Array.from({ length: 2 * span + 2 }, () => ({ copy: new Uint8Array(copy.length), by: new Uint8Array(cells), found: [], many: false, news: null }));
    Object.assign(this, { fps, gw, gh, cells, round, span, soon, rests, ring, firm: Uint8Array.from(copy), last: new Int32Array(copy.length), most: Math.max(MOST_CELLS, MOST * cells), inside: this.insideOf(gw, gh) });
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
    const { cells, round, span, rests, firm, last, inside } = this;
    const k = this.steps.length;
    const here = this.at(k);
    here.copy.set(copy);
    here.by.fill(0);
    Object.assign(here, { found: [], news: null });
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
        for (const c of this.cellsOf(i)) here.by[c] = Math.max(here.by[c], by);
        // How far it is from every look it had in the seconds before.
        let far = by;
        for (let q = Math.max(0, k - round); q <= last[i]; q++) far = Math.min(far, Math.abs(copy[i] - this.at(q).copy[i]));
        here.found.push({ i, by, far });
      }
      firm[i] = copy[i];
      last[i] = k;
    }
    this.steps.push({ energy, cols, rows, news: 0 });
    if (k >= rests) this.settle(k - rests, false);
    if (k >= span) this.steps[k - span].news = this.newsOf(k - span, Infinity);
  }

  // What the copy brings that is new in each cell, over what counts as a change.
  // `late` has the recording end within the seconds after it.
  settle(k, late) {
    const here = this.at(k);
    if (here.many || here.news) return;
    const { cells } = this;
    const at = new Map();
    for (const { i, by, far } of here.found) {
      const least = i < cells ? CHANGED : COLOR;
      const news = Math.max(0, (late || this.moves(k, i, least / 2) ? far : by) - least);
      for (const c of this.cellsOf(i)) {
        const one = at.get(c) || at.set(c, { by: 0, color: 0, news: 0 }).get(c);
        one.by = Math.max(one.by, by);
        one.news = Math.max(one.news, news);
        if (i >= cells) one.color = Math.max(one.color, by);
      }
    }
    here.news = at;
  }

  // Whether a value goes on changing within RESTS after the copy, if only by more than
  // `least`: at the rim of a wheel it can go back by a little less than a change.
  moves(k, i, least) {
    const value = this.at(k).copy[i];
    for (let q = k + 1; q <= k + this.rests; q++) if (Math.abs(this.at(q).copy[i] - value) > least) return true;
    return false;
  }

  // How much of it is no number that goes on. The recording ends before copy `end`.
  newsOf(k, end) {
    if (this.at(k).many) return Infinity;
    this.settle(k, true);
    const at = this.at(k).news;
    return touching(at.keys(), this.gw).reduce((sum, group) => this.leftOf(k, group, at, end).reduce((all, c) => all + at.get(c).news, sum), 0);
  }

  // Whether the cell changed in one of these copies, or a color over it.
  changedIn(c, from, to) {
    for (let q = from; q <= to; q++) if (this.at(q).by[c]) return true;
    return false;
  }

  // The cells of a group with something new that are of no number that goes on by
  // itself. What a person does again and again in one place, as with a button that
  // counts, comes slower than one that runs, and is not as even as a clock.
  leftOf(k, group, at, end) {
    const fresh = group.filter((c) => at.get(c).news);
    if (!fresh.length || group.some((c) => at.get(c).color > HUE)) return fresh;
    // As far as the screen is the same.
    let [from, to] = [Math.max(0, k - this.span - 1), Math.min(end, k + this.span + 1)];
    for (let q = k - 1; q > from; q--) if (this.at(q).many) from = q;
    for (let q = k + 1; q < to; q++) if (this.at(q).many) to = q;
    if (this.ticks(k, group, at, from, to)) return [];
    // One that runs does so in each part of it that is new: a wheel can turn right
    // round a number, and a figure that jumps up comes to rest for a moment.
    return touching(fresh, this.gw).filter((part) => !this.runs(k, part, at, from, to)).flat();
  }

  // The copies between `from` and `to` are those looked at.
  runs(k, group, at, from, to) {
    const { soon } = this;
    const [first, last] = [Math.max(from + 1, k - this.round), Math.min(to - 1, k + this.round)];
    const near = this.placeOf(group, (c) => this.changedIn(c, first, k - 1) || this.changedIn(c, k + 1, last));
    // Its own cells, as a wheel may turn beside it.
    if (!near || !group.some((c) => this.changedIn(c, Math.max(first, k - soon), k - 1))) return false;
    if (last - k > soon && !group.some((c) => this.changedIn(c, k + 1, k + soon))) return false;
    return this.stays(k, group, at, near, first, last, shared, 1 / 2);
  }

  // With fewer copies a second no beat can be told. A clock's steps come up in one of
  // two copies next to each other, the same two of every second.
  ticks(k, group, at, from, to) {
    return this.fps >= 5 && [-1, 0].some((first) => this.onBeat(first, k, group, at, from, to));
  }

  // `first` is how far the earlier of the two is from the step's own copy.
  onBeat(first, k, group, at, from, to) {
    const { fps } = this;
    const comes = Math.round(COMES * fps);
    const off = (q) => (((q - k - first) % fps) + fps) % fps > 1;
    // A key frame's little change is no step.
    const all = group.reduce((sum, c) => sum + at.get(c).by, 0);
    const step = (q) => group.reduce((sum, c) => sum + this.at(q).by[c], 0) > all / 4;
    // Something else that comes in its place ends it. Where that goes on, it is
    // someone who presses at a pace of their own.
    for (let q = k - 1; q > from; q--) {
      if (!off(q) || !step(q)) continue;
      for (let p = q - comes - 1; p > from; p--) if (step(p)) return false;
      from = q;
    }
    for (let q = k + 1; q < to; q++) {
      if (!off(q) || !step(q)) continue;
      for (let p = q + comes + 1; p < to; p++) if (step(p)) return false;
      to = q;
    }
    // A wheel beside it changes off the beat, and what comes on show there once.
    const near = this.placeOf(group, (c) => {
      let steps = 0;
      for (let q = from + 1; q < to; q++) {
        if (!this.at(q).by[c]) continue;
        if (off(q)) return false;
        steps++;
      }
      return steps > 1;
    });
    if (!near) return false;
    let [beats, hits] = [0, 0];
    for (let q = k - SPAN * fps; q <= k + SPAN * fps; q += fps) {
      if (q === k || q + first <= from || q + first + 1 >= to) continue;
      beats++;
      if (near.some((c) => this.changedIn(c, q + first, q + first + 1))) hits++;
    }
    // A digit that goes on once in ten steps is there with the one beside it.
    return beats >= BEATS && hits >= HITS * beats && this.stays(k, group, at, near, from + 1, to - 1, alongside, 1 / 4);
  }

  // Whether what changes near a group's cells before and after is in one place, and
  // so large a part of the group's change is of cells that changed before too. A
  // letter typed where a caret blinked is neither.
  stays(k, group, at, near, first, last, share, part) {
    const { gw } = this;
    const before = near.filter((c) => this.changedIn(c, first, k - 1));
    const after = near.filter((c) => this.changedIn(c, k + 1, last));
    if (before.length && after.length && share(boxRound(before, gw), boxRound(after, gw)) < SAME) return false;
    const again = new Set(before);
    const by = (cells) => cells.reduce((sum, c) => sum + at.get(c).by, 0);
    return by(group.filter((c) => again.has(c))) >= part * by(group);
  }

  // The cells beside a group that are of its kind, and beside those: null where they
  // are too many for a number.
  placeOf(group, kind) {
    const { gw, gh } = this;
    const side = Math.max(gw, gh) / 256;
    let box = boxRound(group, gw);
    let near = [];
    for (let room = 0; room !== roomOf(box); ) {
      room = roomOf(box);
      const [x0, y0, x1, y1] = box;
      if (x1 - x0 + 1 > WIDE * side || y1 - y0 + 1 > HIGH * side) return null;
      near = [];
      for (let y = Math.max(0, y0 - 1); y <= Math.min(gh - 1, y1 + 1); y++) for (let x = Math.max(0, x0 - NEAR); x <= Math.min(gw - 1, x1 + NEAR); x++) if (kind(y * gw + x)) near.push(y * gw + x);
      box = boxRound([...group, ...near], gw);
    }
    return box[2] - box[0] + 1 > FLAT * (box[3] - box[1] + 1) + 2 ? null : near;
  }

  // The steps of a part, each with its time.
  within(times, { from, to }) {
    const { steps, span } = this;
    for (let k = Math.max(0, steps.length - span); k < steps.length; k++) steps[k].news = this.newsOf(k, steps.length);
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
