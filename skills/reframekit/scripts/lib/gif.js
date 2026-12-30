"use strict";

// The pictures of a GIF out of the frames of a recording, with nothing drawn
// that did not change. A video coder leaves noise of a level or two on ground
// that is one color, and a GIF that keeps it pays for it in every frame and
// shows it as streaks, once 256 colors stand for it. So flat ground is told
// from the rest by the box round each pixel and drawn by the box's mean, the
// colors of the table are counted on it first, and a pixel is drawn again only
// where the recording changed.

// ─── what the eye sees ─────────────────────────────────────────────────────

// How far two colors lie apart at an edge or in a letter, green weighing most.
const WR = 0.6;
const WG = 1.2;
const WB = 0.4;
const apart = (r1, g1, b1, r2, g2, b2) => WR * (r1 - r2) ** 2 + WG * (g1 - g2) ** 2 + WB * (b1 - b2) ** 2;

// The same on flat ground, where a tint is seen that no letter shows: in Oklab,
// in steps of which one is about the least that shows.
const LINEAR = Float64Array.from({ length: 256 }, (_, i) => (i / 255 <= 0.04045 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4));
function labOf(r, g, b, into, at) {
  const [x, y, z] = [LINEAR[r], LINEAR[g], LINEAR[b]];
  const l = Math.cbrt(0.4122214708 * x + 0.5363325363 * y + 0.0514459929 * z);
  const m = Math.cbrt(0.2119034982 * x + 0.6806995451 * y + 0.1073969566 * z);
  const s = Math.cbrt(0.0883024619 * x + 0.2817188376 * y + 0.6299787005 * z);
  into[at] = 100 * (0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s);
  into[at + 1] = TINT * 100 * (1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s);
  into[at + 2] = TINT * 100 * (0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s);
}
const TINT = 1.5;

// ─── signals ───────────────────────────────────────────────────────────────

// The colors of a busy recording take a second or more to choose, and one large
// picture full of detail about as long to draw. A program that is told to stop has to
// hear it meanwhile, or it is killed before it has cleaned up. So the long loops let a
// signal in every 20 ms: each asks due() before a color or a pixel, or before `many` of
// them, and awaits now() where it says so.
const breathe = {
  asked: 0,
  since: 0,
  due(many = 1) {
    this.asked += many;
    if (this.asked < 128) return false;
    this.asked = 0;
    return performance.now() - this.since >= 20;
  },
  async now() {
    await new Promise((resolve) => setImmediate(resolve));
    this.since = performance.now();
  },
};

// ─── flat ground ───────────────────────────────────────────────────────────

// The box reaches BOX pixels to each side. Ground is flat where green varies
// by no more than VARIANCE in it, and a pixel of it is noise, not a line, where
// it lies within NOISE levels of the mean.
const BOX = 4;
const NOISE = 3;
const VARIANCE = 5;
// What a pixel that is not flat is evened with: those REACH pixels round it
// within LIKE levels of its own color.
const REACH = 2;
const LIKE = 4;

// The frame on show, `t` its colors with flat ground at the box's mean and
// `flat` where that is so. next() takes a frame and says where it differs from
// the one before: of each row the pixels `from` to `to`, none where from >= to.
class Ground {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.raw = null;
    this.t = new Uint8Array(3 * width * height);
    this.flat = new Uint8Array(width * height);
    this.from = new Int32Array(height);
    this.to = new Int32Array(height);
    this.sum = new Int32Array(3 * width);
    this.square = new Int32Array(width);
  }

  async next(frame) {
    const { width: W, height: H, from, to } = this;
    const row = 3 * W;
    const before = this.raw;
    this.raw = frame;
    const changed = new Int32Array(2 * H);
    for (let y = 0; y < H; y++) {
      changed[2 * y] = W;
      changed[2 * y + 1] = 0;
      if (!before) {
        changed[2 * y] = 0;
        changed[2 * y + 1] = W;
        continue;
      }
      const at = y * row;
      if (frame.compare(before, at, at + row, at, at + row) === 0) continue;
      let a = at;
      let z = at + row - 1;
      while (frame[a] === before[a]) a++;
      while (frame[z] === before[z]) z--;
      changed[2 * y] = Math.floor((a - at) / 3);
      changed[2 * y + 1] = Math.floor((z - at) / 3) + 1;
    }
    // A pixel's box reaches into the rows round it.
    for (let y = 0; y < H; y++) {
      let a = W;
      let z = 0;
      for (let k = Math.max(0, y - BOX); k <= Math.min(H - 1, y + BOX); k++) {
        if (changed[2 * k] < a) a = changed[2 * k];
        if (changed[2 * k + 1] > z) z = changed[2 * k + 1];
      }
      from[y] = z ? Math.max(0, a - BOX) : 0;
      to[y] = z ? Math.min(W, z + BOX) : 0;
    }
    for (let y = 0; y < H; ) {
      if (from[y] >= to[y]) {
        y++;
        continue;
      }
      let end = y;
      let a = W;
      let z = 0;
      for (; end < H && from[end] < to[end]; end++) {
        a = Math.min(a, from[end]);
        z = Math.max(z, to[end]);
      }
      await this.settle(y, end, Math.max(0, a - BOX), Math.min(W, z + BOX));
      y = end;
    }
    return this;
  }

  // A pixel beside an edge or on a line by the mean of those near it that are
  // all but its own color, so that a coder's noise round a letter goes and a
  // line keeps one color along its length.
  even(x, y, i) {
    const { width: W, height: H, raw: f, t } = this;
    const r0 = f[i];
    const g0 = f[i + 1];
    const b0 = f[i + 2];
    let r = 0;
    let g = 0;
    let b = 0;
    let n = 0;
    const y1 = Math.min(H - 1, y + REACH);
    const x0 = Math.max(0, x - REACH);
    const x1 = Math.min(W - 1, x + REACH);
    for (let v = Math.max(0, y - REACH); v <= y1; v++) {
      for (let j = 3 * (v * W + x0), z = 3 * (v * W + x1); j <= z; j += 3) {
        const dg = f[j + 1] - g0;
        if (dg > LIKE || dg < -LIKE) continue;
        const dr = f[j] - r0;
        if (dr > LIKE || dr < -LIKE) continue;
        const db = f[j + 2] - b0;
        if (db > LIKE + 1 || db < -LIKE - 1) continue;
        r += dr;
        g += dg;
        b += db;
        n++;
      }
    }
    t[i] = r0 + Math.round(r / n);
    t[i + 1] = g0 + Math.round(g / n);
    t[i + 2] = b0 + Math.round(b / n);
  }

  // The rows `top` to `end`, whose boxes lie within the columns `left` to `right`.
  async settle(top, end, left, right) {
    const { height: H, from, to, sum, square } = this;
    sum.fill(0, 3 * left, 3 * right);
    square.fill(0, left, right);
    let a = Math.max(0, top - BOX);
    let z = a - 1;
    for (let y = top; y < end; y++) {
      if (breathe.due(to[y] - from[y])) await breathe.now();
      const high = Math.min(H - 1, y + BOX);
      while (z < high) this.count(++z, 1, left, right);
      const low = Math.max(0, y - BOX);
      while (a < low) this.count(a++, -1, left, right);
      this.row(y, z - a + 1);
    }
  }

  // Takes a row into the sums of the columns, or out of them.
  count(y, sign, left, right) {
    const { width: W, raw: f, sum, square } = this;
    const base = 3 * W * y;
    for (let x = left, i = base + 3 * left, k = 3 * left; x < right; x++, i += 3, k += 3) {
      const g = f[i + 1];
      sum[k] += sign * f[i];
      sum[k + 1] += sign * g;
      sum[k + 2] += sign * f[i + 2];
      square[x] += sign * g * g;
    }
  }

  // One row, by the sums of the `tall` rows round it.
  row(y, tall) {
    const { width: W, raw: f, t, flat, from, to, sum, square } = this;
    const [x0, x1] = [from[y], to[y]];
    let r = 0;
    let g = 0;
    let b = 0;
    let e = 0;
    let wide = 0;
    for (let x = Math.max(0, x0 - BOX); x < Math.min(W, x0 + BOX); x++) {
      r += sum[3 * x];
      g += sum[3 * x + 1];
      b += sum[3 * x + 2];
      e += square[x];
      wide++;
    }
    for (let x = x0, p = W * y + x0, i = 3 * p; x < x1; x++, p++, i += 3) {
      const into = x + BOX;
      const out = x - BOX - 1;
      if (into < W) {
        r += sum[3 * into];
        g += sum[3 * into + 1];
        b += sum[3 * into + 2];
        e += square[into];
        wide++;
      }
      if (out >= 0 && x > x0) {
        r -= sum[3 * out];
        g -= sum[3 * out + 1];
        b -= sum[3 * out + 2];
        e -= square[out];
        wide--;
      }
      const n = wide * tall;
      const near = NOISE * n;
      const dr = f[i] * n - r;
      const dg = f[i + 1] * n - g;
      const db = f[i + 2] * n - b;
      if (dg <= near && dg >= -near && dr <= near && dr >= -near && db <= near + n && db >= -near - n && e * n - g * g <= VARIANCE * n * n) {
        t[i] = (r / n + 0.5) | 0;
        t[i + 1] = (g / n + 0.5) | 0;
        t[i + 2] = (b / n + 0.5) | 0;
        flat[p] = 1;
      } else {
        this.even(x, y, i);
        flat[p] = 0;
      }
    }
  }
}

// ─── the table of colors ───────────────────────────────────────────────────

// Every frame of the recording at a small size: which colors it shows and for
// how long, and how much changes from each frame to the next. A fade lasts two
// or three frames, and a table that never saw it draws it in blue and tan.
const EVERY = 7;
class Survey {
  constructor(width, height) {
    this.ground = new Ground(width, height);
    this.flat = new Uint32Array(1 << 24);
    this.edge = new Uint32Array(1 << 24);
    this.seen = [];
    this.pixels = 0;
    this.frames = 0;
  }

  async next(frame) {
    const { ground, flat: onFlat, edge: onEdge, seen } = this;
    await ground.next(frame);
    const { t, flat, width: W, height: H } = ground;
    for (let p = (3 * this.frames++) % EVERY; p < W * H; p += EVERY) {
      const c = (t[3 * p] << 16) | (t[3 * p + 1] << 8) | t[3 * p + 2];
      if (onFlat[c] === 0 && onEdge[c] === 0) seen.push(c);
      if (flat[p]) onFlat[c]++;
      else onEdge[c]++;
      this.pixels++;
    }
  }

  // The table, at most `most` colors and index 0, which stands for "as it was".
  // First the shades of flat ground, each next one where the most is still
  // furthest off, up to 3 fifths of the table; the letters and edges share the
  // rest, by median cut and then by k-means.
  async table(most, flats = this) {
    const { flat: onFlat, edge: onEdge, seen } = this;
    const { pixels } = flats;
    const shades = flats.seen.filter((c) => flats.flat[c] >= pixels * GROUND_LEAST).map((c) => ({ c, n: flats.flat[c] })).sort((a, b) => b.n - a.n).slice(0, 6000);
    const lab = new Float64Array(3 * shades.length);
    shades.forEach(({ c }, k) => labOf(c >> 16, (c >> 8) & 255, c & 255, lab, 3 * k));
    const weight = Float64Array.from(shades, ({ n }) => (n / pixels) ** GROUND_POWER);
    const far = new Float64Array(shades.length).fill(1e4);
    const fixed = [];
    const room = Math.floor(most * GROUND_SHARE);
    while (fixed.length < room && fixed.length < shades.length) {
      let best = -1;
      let gain = 0;
      for (let k = 0; k < shades.length; k++) if (weight[k] * far[k] > gain) [gain, best] = [weight[k] * far[k], k];
      if (gain < GROUND_GAIN) break;
      const { c } = shades[best];
      fixed.push([c >> 16, (c >> 8) & 255, c & 255]);
      for (let k = 0; k < shades.length; k++) {
        const d = (lab[3 * k] - lab[3 * best]) ** 2 + (lab[3 * k + 1] - lab[3 * best + 1]) ** 2 + (lab[3 * k + 2] - lab[3 * best + 2]) ** 2;
        if (d < far[k]) far[k] = d;
      }
      // One nearer than what shows is no gain.
      for (let k = 0; k < shades.length; k++) if (far[k] < GROUND_NEAR) far[k] = 0;
    }
    // The rest by 6 bits a channel, each cell with the mean of its colors.
    const cells = new Map();
    for (const c of seen) {
      if (breathe.due()) await breathe.now();
      const n = onEdge[c] + onFlat[c];
      const [r, g, b] = [c >> 16, (c >> 8) & 255, c & 255];
      const k = ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2);
      let e = cells.get(k);
      if (!e) cells.set(k, (e = { n: 0, r: 0, g: 0, b: 0 }));
      e.n += n;
      e.r += n * r;
      e.g += n * g;
      e.b += n * b;
    }
    const loose = [];
    for (const e of cells.values()) {
      if (breathe.due()) await breathe.now();
      const [r, g, b] = [e.r / e.n, e.g / e.n, e.b / e.n];
      let near = Infinity;
      for (const o of fixed) near = Math.min(near, apart(r, g, b, o[0], o[1], o[2]));
      if (near > 9) loose.push({ w: Math.sqrt(e.n) * Math.min(1, near / 100), r, g, b });
    }
    const others = await spread(loose, most - fixed.length);
    const table = [...fixed, ...others.map((q) => q.map((v) => Math.max(0, Math.min(255, Math.round(v)))))];
    // Those used most stand first: a picture of few colors takes shorter codes.
    const used = new Float64Array(table.length);
    for (const c of seen) {
      if (breathe.due()) await breathe.now();
      const n = onEdge[c] + onFlat[c];
      if (n < 3) continue;
      const [r, g, b] = [c >> 16, (c >> 8) & 255, c & 255];
      let best = 0;
      let least = Infinity;
      for (let k = 0; k < table.length; k++) {
        const d = apart(r, g, b, table[k][0], table[k][1], table[k][2]);
        if (d < least) [least, best] = [d, k];
      }
      used[best] += n;
    }
    return [[0, 0, 0], ...table.map((q, k) => ({ q, n: used[k] })).sort((a, b) => b.n - a.n).map(({ q }) => q)];
  }
}
const GROUND_SHARE = 0.62;
const GROUND_LEAST = 0.000005;
const GROUND_POWER = 0.75;
const GROUND_NEAR = 0.25;
const GROUND_GAIN = 0.002;

// `room` colors for the cells of `list`, each { w, r, g, b }.
async function spread(list, room) {
  const box = (cells) => {
    let [w, r, g, b] = [0, 0, 0, 0];
    for (const c of cells) {
      w += c.w;
      r += c.w * c.r;
      g += c.w * c.g;
      b += c.w * c.b;
    }
    [r, g, b] = [r / w, g / w, b / w];
    let [vr, vg, vb] = [0, 0, 0];
    for (const c of cells) {
      vr += c.w * (c.r - r) ** 2;
      vg += c.w * (c.g - g) ** 2;
      vb += c.w * (c.b - b) ** 2;
    }
    [vr, vg, vb] = [WR * vr, WG * vg, WB * vb];
    return { cells, r, g, b, axis: vg >= vr && vg >= vb ? "g" : vr >= vb ? "r" : "b", spread: vr + vg + vb };
  };
  const boxes = list.length && room > 0 ? [box(list)] : [];
  while (boxes.length && boxes.length < room) {
    let k = 0;
    for (let i = 1; i < boxes.length; i++) if (boxes[i].spread > boxes[k].spread) k = i;
    const top = boxes[k];
    if (!(top.spread > 0) || top.cells.length < 2) break;
    if (breathe.due(top.cells.length)) await breathe.now();
    const mean = top[top.axis];
    const low = top.cells.filter((c) => c[top.axis] <= mean);
    const high = top.cells.filter((c) => c[top.axis] > mean);
    if (!low.length || !high.length) {
      top.spread = 0;
      continue;
    }
    boxes[k] = box(low);
    boxes.push(box(high));
  }
  let colors = boxes.map((x) => [x.r, x.g, x.b]);
  for (let round = 0; round < 5; round++) {
    const sums = colors.map(() => [0, 0, 0, 0]);
    for (const c of list) {
      if (breathe.due()) await breathe.now();
      let best = 0;
      let least = Infinity;
      for (let k = 0; k < colors.length; k++) {
        const d = apart(c.r, c.g, c.b, colors[k][0], colors[k][1], colors[k][2]);
        if (d < least) [least, best] = [d, k];
      }
      const m = sums[best];
      m[0] += c.w * c.r;
      m[1] += c.w * c.g;
      m[2] += c.w * c.b;
      m[3] += c.w;
    }
    colors = colors.map((q, k) => (sums[k][3] ? [sums[k][0] / sums[k][3], sums[k][1] / sums[k][3], sums[k][2] / sums[k][3]] : q));
  }
  return colors;
}

// ─── the pictures ──────────────────────────────────────────────────────────

const CLEAR = 0;
// An edge may be EDGE levels off, or a third of its step up to `lossy`; one
// that changes again in the next frame by more than MOVES may be further off.
const EDGE = 3;
const MOVES = 12;
// What a pixel of an edge may move by and still be left as it is.
const KEEP = 5;
// How much further off than the nearest color flat ground may stay, or take
// its neighbor's, in the eye's steps.
const STAYS = 0.25;
const JOINS = 0.3;
const JOINS_NOW = 0.8;
// The room a run has on flat ground.
const FLAT_ROOM = 2.5;
// What a pixel's color is to the one it was last drawn for: LOOSE near enough
// while things move, RIGHT, MIXED out of two colors, or RESTED, LOOSE and seen
// again with nothing new, which the next such look makes right. In a recording
// whose coder never rests no tile ever does.
const LOOSE = 0;
const RIGHT = 1;
const MIXED = 2;
const RESTED = 3;
// What ground with a faint pattern may be off by then, more than the nearest color.
const FAINT = 8;
const FAINT_OFF = 2.5;
// A tile of a row that rested for RESTS frames is made right.
const TILE = 64;
// What a block of 64 by 64 pixels has to show, in squares of what its pixels are off, not to wait.
const SHOWS = 20000;
const RESTS = 2;
const BAYER = Uint8Array.of(0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);

// Draws one frame after another, add() giving what of it goes into the GIF:
// { x, y, width, height, bits, data }, or null where nothing changed. `table` as
// of tableOf(), `lossy` the levels an edge may be off at most, and `soft` mixes
// the shades between two colors of the table on ground at rest.
class Coder {
  constructor({ width, height, table, lossy, soft = false, wait = 0 }) {
    const N = width * height;
    Object.assign(this, { width, height, table, lossy, soft, wait });
    // What is still to be drawn, by blocks: how much it shows, and its bounds.
    this.cols = Math.ceil(width / TILE);
    this.blocks = this.cols * Math.ceil(height / TILE);
    this.shows = new Float64Array(this.blocks);
    this.bounds = new Int32Array(4 * this.blocks);
    for (let b = 0; b < this.blocks; b++) this.bounds.set([width, height, -1, -1], 4 * b);
    this.since = -1;
    this.shown = new Uint8Array(N);
    this.held = new Uint8Array(3 * N);
    this.last = new Uint8Array(N);
    this.good = new Uint8Array(N);
    this.want = new Uint8Array(N);
    this.room = new Float32Array(N);
    this.tiles = Math.ceil(width / TILE);
    this.moved = new Int32Array(this.tiles * height).fill(-1);
    this.due = Array.from({ length: RESTS }, () => []);
    this.frame = 0;
    this.R = new Float64Array(256);
    this.G = new Float64Array(256);
    this.B = new Float64Array(256);
    this.lab = new Float64Array(3 * 256);
    table.forEach(([r, g, b], k) => {
      this.R[k] = r;
      this.G[k] = g;
      this.B[k] = b;
      labOf(r, g, b, this.lab, 3 * k);
    });
    // How far the table's colors lie from each other, as a root.
    this.between = new Float32Array(1 << 16);
    for (let a = 1; a < table.length; a++) for (let b = 1; b < table.length; b++) this.between[(a << 8) | b] = Math.sqrt(apart(...table[a], ...table[b]));
    // The other colors by how near they are to each.
    this.nearBy = new Uint8Array(1 << 16);
    this.nearCount = new Int32Array(256).fill(Math.max(0, table.length - 2));
    for (let a = 1; a < table.length; a++) {
      const others = Array.from({ length: table.length - 1 }, (_, k) => k + 1).filter((k) => k !== a);
      others.sort((p, q) => this.between[(a << 8) | p] - this.between[(a << 8) | q]);
      this.nearBy.set(others, a << 8);
    }
    this.edgeOf = new Int16Array(1 << 21).fill(-1);
    this.groundOf = new Int16Array(1 << 24).fill(-1);
    this.labKey = new Int32Array(1 << 14).fill(-1);
    this.labs = new Float64Array(3 << 14);
    this.loss(lossy);
    this.box = { want: new Uint8Array(N), shown: new Uint8Array(N), room: new Float32Array(N), reach: new Float32Array(N), t: new Uint8Array(3 * N), took: new Uint8Array(N) };
    this.words = new Words(N);
  }

  // How far a pixel of a letter or an edge may be off: `lossy` where it stands
  // beside a very other color, less where the step to its neighbors is small.
  loss(lossy) {
    const loose = Math.max(0, Math.min(1, (lossy - 10) / 4));
    this.lossy = lossy;
    this.loose = 3 + 2 * loose;
    this.allow = Float32Array.from({ length: 256 }, (_, c) => Math.max(EDGE, Math.min(lossy, c / (3 - loose))) ** 2);
  }

  nearest(r, g, b) {
    const key = ((r >> 1) << 14) | ((g >> 1) << 7) | (b >> 1);
    const known = this.edgeOf[key];
    if (known >= 0) return known;
    const { R, G, B } = this;
    let best = 1;
    let least = Infinity;
    for (let k = 1; k < this.table.length; k++) {
      const d = apart(r, g, b, R[k], G[k], B[k]);
      if (d < least) [least, best] = [d, k];
    }
    this.edgeOf[key] = best;
    return best;
  }

  // Where the color stands in `labs`.
  labAt(r, g, b) {
    const c = (r << 16) | (g << 8) | b;
    const slot = Math.imul(c, 0x9e3779b1) >>> 18;
    if (this.labKey[slot] !== c) {
      this.labKey[slot] = c;
      labOf(r, g, b, this.labs, 3 * slot);
    }
    return 3 * slot;
  }

  // How far the color at `at` of `labs` lies from color `k` of the table, squared.
  off(at, k) {
    const { labs, lab } = this;
    return (labs[at] - lab[3 * k]) ** 2 + (labs[at + 1] - lab[3 * k + 1]) ** 2 + (labs[at + 2] - lab[3 * k + 2]) ** 2;
  }

  ground(r, g, b) {
    const c = (r << 16) | (g << 8) | b;
    const known = this.groundOf[c];
    if (known >= 0) return known;
    const at = this.labAt(r, g, b);
    let best = 1;
    let least = Infinity;
    for (let k = 1; k < this.table.length; k++) {
      const d = this.off(at, k);
      if (d < least) [least, best] = [d, k];
    }
    this.groundOf[c] = best;
    return best;
  }

  // The color of flat ground at p: its neighbor's where that is all but as near,
  // so that one ground has one color.
  joined(flat, x, y, p, r, g, b, more = JOINS) {
    const k = this.ground(r, g, b);
    const { last, width: W } = this;
    const up = y > 0 && flat[p - W] ? last[p - W] : 0;
    const left = x > 0 && flat[p - 1] ? last[p - 1] : 0;
    if ((!up || up === k) && (!left || left === k)) return k;
    const at = this.labAt(r, g, b);
    const bound = (Math.sqrt(this.off(at, k)) + more) ** 2;
    if (up && up !== k && this.off(at, up) <= bound) return up;
    if (left && left !== k && this.off(at, left) <= bound) return left;
    return k;
  }

  // The shade of flat ground at rest between two colors of the table: the
  // second one, and its share in sixteenths.
  mixed(r, g, b) {
    const c = (r << 16) | (g << 8) | b;
    if (!this.mixes) this.mixes = new Map();
    let mix = this.mixes.get(c);
    if (mix) return mix;
    const one = this.ground(r, g, b);
    const at = this.labAt(r, g, b);
    const own = this.off(at, one);
    const { labs, lab } = this;
    mix = { second: 0, share: 0 };
    if (own > SOFT_FROM) {
      let best = own * 0.8;
      for (let k = 1; k < this.table.length; k++) {
        if (k === one) continue;
        const d = [0, 1, 2].map((i) => lab[3 * k + i] - lab[3 * one + i]);
        const far = d[0] ** 2 + d[1] ** 2 + d[2] ** 2;
        if (far > SOFT_APART || far === 0) continue;
        const e = [0, 1, 2].map((i) => labs[at + i] - lab[3 * one + i]);
        const f = Math.min(0.5, (d[0] * e[0] + d[1] * e[1] + d[2] * e[2]) / far);
        if (f <= 0) continue;
        const left = (e[0] - f * d[0]) ** 2 + (e[1] - f * d[1]) ** 2 + (e[2] - f * d[2]) ** 2 + far * SOFT_DOTS;
        if (left < best) {
          best = left;
          mix = { second: k, share: Math.round(16 * f) };
        }
      }
    }
    this.mixes.set(c, mix);
    return mix;
  }

  // `ground` holds the frame, and `then` is the frame after it, or null.
  async add(ground, then = null) {
    const { width: W, height: H, shown, held, last, good, want, room, allow, loose, R, G, B } = this;
    const { t, flat, from, to } = ground;
    const n = this.frame++;
    const { cols, shows, bounds } = this;
    const mark = (x, y, by) => {
      const b = (y >> 6) * cols + (x >> 6);
      shows[b] += by;
      const q = 4 * b;
      if (x < bounds[q]) bounds[q] = x;
      if (x > bounds[q + 2]) bounds[q + 2] = x;
      if (y < bounds[q + 1]) bounds[q + 1] = y;
      if (y > bounds[q + 3]) bounds[q + 3] = y;
    };
    const due = this.due[n % RESTS];
    this.due[n % RESTS] = [];
    for (let y = 0; y < H; y++) {
      const [a, z] = [from[y], to[y]];
      if (a >= z) continue;
      if (breathe.due(z - a)) await breathe.now();
      for (let tile = Math.floor(a / TILE); tile * TILE < z; tile++) {
        const k = y * this.tiles + tile;
        if (this.moved[k] !== n) this.due[n % RESTS].push(k);
        this.moved[k] = n;
      }
      for (let x = a, p = W * y + a, i = 3 * p; x < z; x++, p++, i += 3) {
        const r = t[i];
        const g = t[i + 1];
        const b = t[i + 2];
        const s = shown[p];
        if (want[p]) {
          // It waits to be drawn, and did not change.
          if (held[i] === r && held[i + 1] === g && held[i + 2] === b) continue;
          want[p] = 0;
          good[p] = LOOSE;
        }
        let shows = 0;
        const moved = n ? Math.max(Math.abs(r - held[i]), Math.abs(g - held[i + 1]), Math.abs(b - held[i + 2])) : 0;
        if (flat[p]) {
          // Ground that did not change and was drawn right.
          if (n && !moved && (good[p] === RIGHT || good[p] === MIXED)) continue;
          const near = this.ground(r, g, b);
          let more = n ? JOINS_NOW : JOINS;
          if (n) {
            if (good[p] === MIXED && moved <= 2) {
              last[p] = s;
              continue;
            }
            const at = this.labAt(r, g, b);
            const off = s === near ? 0 : this.off(at, s);
            const least = s === near ? 0 : Math.sqrt(this.off(at, near));
            if (s === near || off <= (least + STAYS) ** 2) {
              if (good[p] !== RIGHT) {
                good[p] = RIGHT;
                held[i] = r;
                held[i + 1] = g;
                held[i + 2] = b;
              }
              last[p] = s;
              continue;
            }
            shows = 13 * off;
            if (moved <= 1 && (good[p] === LOOSE || good[p] === RESTED) && off <= (least + JOINS_NOW) ** 2) {
              if (good[p] === LOOSE) {
                good[p] = RESTED;
                continue;
              }
              more = JOINS;
              shows = 0;
            }
          }
          const k = this.joined(flat, x, y, p, r, g, b, more);
          // Where the table has no such shade, one that is as wrong another way
          // would stand beside it in stripes.
          room[p] = apart(r, g, b, R[k], G[k], B[k]) < FLAT_ROOM ? FLAT_ROOM : -1;
          good[p] = k === near || more === JOINS ? RIGHT : LOOSE;
          last[p] = k;
          held[i] = r;
          held[i + 1] = g;
          held[i + 2] = b;
          // Its neighbor's color is the one it has.
          if (n && k === s) continue;
          want[p] = k;
        } else {
          const k = this.nearest(r, g, b);
          const own = apart(r, g, b, R[k], G[k], B[k]);
          let c = 0;
          if (x > 0) c = Math.max(Math.abs(g - t[i - 2]), Math.abs(r - t[i - 3]));
          if (x < W - 1) c = Math.max(c, Math.abs(g - t[i + 4]), Math.abs(r - t[i + 3]));
          if (y > 0) c = Math.max(c, Math.abs(g - t[i + 1 - 3 * W]));
          if (y < H - 1) c = Math.max(c, Math.abs(g - t[i + 1 + 3 * W]));
          let most = Math.max(allow[c], own + 0.5);
          // It is there for this frame alone.
          if (then && (Math.abs(then[i] - r) > MOVES || Math.abs(then[i + 1] - g) > MOVES || Math.abs(then[i + 2] - b) > MOVES)) most *= loose;
          const is = n ? apart(r, g, b, R[s], G[s], B[s]) : 0;
          if (n && moved <= KEEP && is <= most) {
            if (c > FAINT || is <= own + FAINT_OFF || good[p] === RIGHT) continue;
            if (moved > 1) {
              good[p] = LOOSE;
              held[i] = r;
              held[i + 1] = g;
              held[i + 2] = b;
              continue;
            }
            if (good[p] !== RESTED) {
              good[p] = RESTED;
              continue;
            }
            room[p] = own + 0.5;
            good[p] = RIGHT;
          } else {
            shows = is;
            room[p] = most;
            good[p] = LOOSE;
          }
          want[p] = k;
          last[p] = k;
        }
        held[i] = r;
        held[i + 1] = g;
        held[i + 2] = b;
        mark(x, y, shows);
      }
    }
    // What a move left behind on ground that rests is made right.
    for (const k of due) {
      if (this.moved[k] !== n - RESTS) continue;
      if (breathe.due(TILE)) await breathe.now();
      const y = Math.floor(k / this.tiles);
      const a = (k % this.tiles) * TILE;
      for (let x = a, p = W * y + a, i = 3 * p; x < Math.min(W, a + TILE); x++, p++, i += 3) {
        const [r, g, b] = [t[i], t[i + 1], t[i + 2]];
        let c = 0;
        let how = RIGHT;
        if (flat[p]) {
          const mix = this.soft ? this.mixed(r, g, b) : null;
          if (mix && mix.share > BAYER[((y & 3) << 2) | (x & 3)]) [c, how] = [mix.second, MIXED];
          else c = this.joined(flat, x, y, p, r, g, b);
        } else if (this.soft && apart(r, g, b, R[shown[p]], G[shown[p]], B[shown[p]]) > 50) c = this.nearest(r, g, b);
        if (!c) continue;
        good[p] = how;
        if (c === shown[p]) continue;
        want[p] = c;
        room[p] = -1;
        if (how === RIGHT) last[p] = c;
        held[i] = r;
        held[i + 1] = g;
        held[i + 2] = b;
        mark(x, y, 0);
      }
    }
    const box = this.now(n, n === 0 || then === null);
    return box && this.picture(ground, box);
  }

  // The part drawn now: what shows, and with it what lies in the same box. Small
  // changes far from it wait, each for `wait` frames at most, as a box round them
  // all costs more than they do.
  now(n, all) {
    const { width: W, height: H, blocks, shows, bounds, want } = this;
    const round = (which) => {
      const box = [W, H, -1, -1];
      for (let b = 0; b < blocks; b++) {
        const q = 4 * b;
        if (bounds[q + 2] < 0 || !which(b)) continue;
        if (bounds[q] < box[0]) box[0] = bounds[q];
        if (bounds[q + 1] < box[1]) box[1] = bounds[q + 1];
        if (bounds[q + 2] > box[2]) box[2] = bounds[q + 2];
        if (bounds[q + 3] > box[3]) box[3] = bounds[q + 3];
      }
      return box;
    };
    const size = ([x0, y0, x1, y1]) => (x1 < 0 ? 0 : (x1 - x0 + 1) * (y1 - y0 + 1));
    const whole = round(() => true);
    if (whole[2] < 0) return null;
    if (this.since < 0) this.since = n;
    let box = whole;
    if (!all && n - this.since < this.wait) {
      const some = round((b) => shows[b] > SHOWS);
      if (!size(some)) return null;
      if (size(some) * 2 < size(whole)) box = some;
    }
    // What lies outside goes on waiting.
    let left = false;
    for (let b = 0; b < blocks; b++) {
      const q = 4 * b;
      const [x0, y0, x1, y1] = [bounds[q], bounds[q + 1], bounds[q + 2], bounds[q + 3]];
      if (x1 < 0) continue;
      const over = !(x0 > box[2] || x1 < box[0] || y0 > box[3] || y1 < box[1]);
      if (!over) {
        left = true;
        continue;
      }
      shows[b] = 0;
      bounds.set([W, H, -1, -1], q);
      if (x0 >= box[0] && x1 <= box[2] && y0 >= box[1] && y1 <= box[3]) continue;
      for (let y = y0; y <= y1; y++) {
        for (let x = x0, p = W * y + x0; x <= x1; x++, p++) {
          if (!want[p] || (x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3])) continue;
          left = true;
          if (x < bounds[q]) bounds[q] = x;
          if (x > bounds[q + 2]) bounds[q + 2] = x;
          if (y < bounds[q + 1]) bounds[q + 1] = y;
          if (y > bounds[q + 3]) bounds[q + 3] = y;
        }
      }
    }
    if (!left) this.since = -1;
    return box;
  }

  // The part of the frame that changed, as GIF has it.
  async picture({ t }, [x0, y0, x1, y1]) {
    const { width: W, box } = this;
    const [w, h] = [x1 - x0 + 1, y1 - y0 + 1];
    let top = 0;
    for (let y = 0; y < h; y++) top = Math.max(top, this.takeRow(t, W * (y0 + y) + x0, w * y, w));
    const bits = Math.max(2, 32 - Math.clz32(top));
    const data = await this.words.of(w * h, bits, box, this);
    for (let y = 0; y < h; y++) this.showRow(W * (y0 + y) + x0, w * y, w);
    return { x: x0, y: y0, width: w, height: h, bits, data };
  }

  // Hands `w` pixels from `p` on to the box the words are made of, at `q` there, and
  // answers the highest color among them.
  takeRow(t, p, q, w) {
    const { shown, want, room, R, G, B, box } = this;
    box.want.set(want.subarray(p, p + w), q);
    box.shown.set(shown.subarray(p, p + w), q);
    box.t.set(t.subarray(3 * p, 3 * (p + w)), 3 * q);
    let top = 0;
    for (let x = 0; x < w; x++, q++) {
      const k = want[p + x];
      if (!k) continue;
      if (k > top) top = k;
      const most = room[p + x];
      box.room[q] = most;
      const i = 3 * q;
      box.reach[q] = most < 0 ? -1 : Math.sqrt(most) + Math.sqrt(apart(box.t[i], box.t[i + 1], box.t[i + 2], R[k], G[k], B[k])) + 1e-3;
    }
    want.fill(0, p, p + w);
    return top;
  }

  // What the words drew of those.
  showRow(p, q, w) {
    const { shown, box } = this;
    for (let x = 0; x < w; x++, p++, q++) if (box.took[q] !== CLEAR) shown[p] = box.took[q];
  }
}
// A shade is mixed where the nearest color is this far off, squared, and out of
// two that lie no further apart than SOFT_APART. Dots of a far color show, and
// SOFT_DOTS is what each step between the two counts against it.
const SOFT_FROM = 0.09;
const SOFT_APART = 60;
const SOFT_DOTS = 0.04;

// ─── GIF's LZW ─────────────────────────────────────────────────────────────

// Codes for runs of colors, where a pixel may take any color its room allows, if
// that keeps the run going. Of the runs the table holds from a pixel on, the one
// is taken after which the next one reaches furthest.
const TRIES = 200;
const NEXT_TRIES = 60;
const NEXT_BACK = 6;
// A run of this many pixels is taken as it is.
const SHORT = 32;
// With more ways on than this the near colors are asked one by one instead.
const MANY = 6;
class Words {
  constructor(most) {
    // The code that goes on from a code by a color, 0 for none, and the ways on
    // from each code as a list.
    this.child = new Uint16Array(1 << 20);
    this.first = new Int32Array(4096);
    this.next = new Int32Array(4096);
    this.ways = new Int32Array(4096);
    this.value = new Uint8Array(4096);
    this.parent = new Int32Array(4096);
    this.wayNode = new Int32Array(most + 2);
    this.wayOf = new Int32Array(most + 2);
    this.stamp = 0;
    this.nodes = new Int32Array(TRIES + 8);
    this.places = new Int32Array(TRIES + 8);
    this.out = Buffer.allocUnsafe(1 << 16);
  }

  async of(count, bits, { want, shown, room, reach, t, took }, { R, G, B, between, nearBy, nearCount }) {
    const { child, first, next, ways, value, parent, wayNode, wayOf, nodes, places } = this;
    const clear = 1 << bits;
    const end = clear + 1;
    let { out, stamp } = this;
    let length = 0;
    let acc = 0;
    let have = 0;
    const put = (code, size) => {
      acc |= code << have;
      have += size;
      while (have >= 8) {
        if (length === out.length) out = Buffer.concat([out], 2 * out.length);
        out[length++] = acc & 255;
        acc >>>= 8;
        have -= 8;
      }
    };
    let codes = end + 1;
    let size = bits + 1;
    const forget = () => {
      for (let c = end + 1; c < codes; c++) child[(parent[c] << 8) | value[c]] = 0;
      first.fill(-1);
      ways.fill(0);
      codes = end + 1;
      size = bits + 1;
    };
    first.fill(-1);
    ways.fill(0);
    put(clear, size);
    // The longest run the table holds from `at`: its length, its last code in
    // `node`. Every length on the way is noted when `note` is set.
    let node = 0;
    const longest = (at, tries, note) => {
      let best = want[at];
      let far = 1;
      if (note) {
        stamp++;
        wayOf[1] = stamp;
        wayNode[1] = best;
      }
      let depth = 1;
      nodes[0] = best;
      places[0] = at + 1;
      while (depth) {
        depth--;
        let here = nodes[depth];
        let p = places[depth];
        for (;;) {
          const long = p - at;
          if (long > far) {
            far = long;
            best = here;
          }
          if (note && wayOf[long] !== stamp) {
            wayOf[long] = stamp;
            wayNode[long] = here;
          }
          if (p >= count || first[here] === -1) break;
          const w = want[p];
          if (tries > 0) {
            if (w === CLEAR) {
              // What stays as it is may be drawn in the very color it shows.
              const c = child[(here << 8) | shown[p]];
              if (c && shown[p] !== CLEAR) {
                tries--;
                nodes[depth] = c;
                places[depth++] = p + 1;
              }
            } else if (room[p] >= 0) {
              const most = room[p];
              const i = 3 * p;
              const r = t[i];
              const g = t[i + 1];
              const b = t[i + 2];
              const s = shown[p];
              if (ways[here] > MANY) {
                const c = child[here << 8];
                if (c && s && WR * (r - R[s]) ** 2 + WG * (g - G[s]) ** 2 + WB * (b - B[s]) ** 2 <= most) {
                  tries--;
                  nodes[depth] = c;
                  places[depth++] = p + 1;
                }
                for (let q = w << 8, z = q + nearCount[w], far = reach[p]; q < z && tries > 0; q++) {
                  const k = nearBy[q];
                  if (between[(w << 8) | k] > far) break;
                  const c = child[(here << 8) | k];
                  if (!c || WR * (r - R[k]) ** 2 + WG * (g - G[k]) ** 2 + WB * (b - B[k]) ** 2 > most) continue;
                  tries--;
                  nodes[depth] = c;
                  places[depth++] = p + 1;
                }
              } else {
                for (let c = first[here]; c !== -1 && tries > 0; c = next[c]) {
                  const v = value[c];
                  if (v === w) continue;
                  const k = v === CLEAR ? s : v;
                  if (k === 0 || WR * (r - R[k]) ** 2 + WG * (g - G[k]) ** 2 + WB * (b - B[k]) ** 2 > most) continue;
                  tries--;
                  nodes[depth] = c;
                  places[depth++] = p + 1;
                }
              }
            }
          }
          const same = child[(here << 8) | w];
          if (!same) break;
          here = same;
          p++;
        }
      }
      node = best;
      return far;
    };
    for (let at = 0; at < count; ) {
      if (breathe.due()) await breathe.now();
      let long = longest(at, TRIES, true);
      let code = node;
      if (long > 1 && long < SHORT && at + long < count) {
        let reaches = long + longest(at + long, NEXT_TRIES, false);
        for (let l = long - 1; l >= Math.max(1, long - NEXT_BACK); l--) {
          if (wayOf[l] !== stamp) continue;
          const far = l + longest(at + l, NEXT_TRIES, false);
          if (far > reaches) {
            reaches = far;
            code = wayNode[l];
            long = l;
          }
        }
      }
      put(code, size);
      for (let p = at + long - 1, c = code; p >= at; p--) {
        took[p] = c < clear ? c : value[c];
        c = parent[c];
      }
      at += long;
      if (at >= count) {
        // A reader counts one more for this one too, and reads the end by it.
        if (codes === 1 << size && size < 12) size++;
        break;
      }
      const c = codes++;
      value[c] = want[at];
      parent[c] = code;
      // A run cut short of its longest can be followed by a color that has a
      // code already: that one keeps the runs that go on from it.
      if (!child[(code << 8) | want[at]]) {
        child[(code << 8) | want[at]] = c;
        next[c] = first[code];
        first[code] = c;
        ways[code]++;
      }
      if (c === 1 << size && size < 12) size++;
      if (codes === 4096) {
        put(clear, 12);
        forget();
      }
    }
    put(end, size);
    if (have > 0) put(0, 8 - have);
    forget();
    this.out = out;
    this.stamp = stamp;
    return Buffer.from(out.subarray(0, length));
  }
}

module.exports = { Ground, Survey, Coder, labOf, apart, WR, WG, WB };
