"use strict";

// The eyes of focus: follows what was pointed at through one shot, whatever
// it is, and says where it is not sure of it. Nothing here knows people,
// balls or cars: it knows how the thing looked and what is round it.
//
// The thing is looked for in a square round the place it should be at,
// always made 128 pixels wide, so that a large thing costs no more than a
// small one. A correlation filter learns the edges, the brightness and the
// colors of that square, and a table of colors learns which are the
// thing's and which its surroundings' (the published ideas are MOSSE, KCF,
// DSST and Staple; the code is this kit's own). Where the camera stands
// still there is a second look at the same square, without the empty
// picture behind the thing (things.js): a white player on a white line is
// still seen there.
//
// Being sure is worth as much as being right. Every few seconds a second
// follower, which has seen nothing yet, starts where the first one stands
// and goes back over the same pictures. When it does not come back to where
// the first one came from, one of the two changed to something else on the
// way, and the time from there on is named as not sure.

const { clamp, pictureOf, differs, lightOf, wholeOf, sizeAt, placed, fpsOf, early, framesOf, readFrames, eachPart, emptyPicture, partsAt } = require("./things");
const { turn } = require("./folder");

// ─── a Fourier transform of 32 x 32 values ─────────────────────────────────

const N = 32;
const CELLS = N * N;
const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
const middleValue = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];

const TURNED = Uint8Array.from({ length: N }, (_, i) => [0, 1, 2, 3, 4].reduce((r, b) => (i & (1 << b) ? r | (1 << (4 - b)) : r), 0));
const STAGES = Array.from({ length: 5 }, (_, s) => {
  const half = 1 << s;
  return { half, cos: Float64Array.from({ length: half }, (_, k) => Math.cos((Math.PI * k) / half)), sin: Float64Array.from({ length: half }, (_, k) => Math.sin((Math.PI * k) / half)) };
});

// The transform down every column at once, whole rows at a time, which
// takes half the time of column after column.
function down(re, im, dir) {
  for (let i = 0; i < N; i++) {
    const j = TURNED[i];
    if (j <= i) continue;
    for (let a = i * N, b = j * N, end = a + N; a < end; a++, b++) {
      let t = re[a];
      re[a] = re[b];
      re[b] = t;
      t = im[a];
      im[a] = im[b];
      im[b] = t;
    }
  }
  for (const { half, cos, sin } of STAGES) {
    for (let k = 0; k < half; k++) {
      const wr = cos[k];
      const wi = dir * sin[k];
      for (let i = k; i < N; i += 2 * half) {
        for (let a = i * N, b = (i + half) * N, end = a + N; a < end; a++, b++) {
          const xr = k ? re[b] * wr - im[b] * wi : re[b];
          const xi = k ? re[b] * wi + im[b] * wr : im[b];
          const ar = re[a];
          const ai = im[a];
          re[b] = ar - xr;
          im[b] = ai - xi;
          re[a] = ar + xr;
          im[a] = ai + xi;
        }
      }
    }
  }
}

function flipped(m) {
  for (let y = 1; y < N; y++) {
    for (let x = 0; x < y; x++) {
      const t = m[y * N + x];
      m[y * N + x] = m[x * N + y];
      m[x * N + y] = t;
    }
  }
}

// In place. The spectrum comes out turned over (rows for columns), which
// every spectrum here is, so it is never turned back.
function fourier(re, im, inverse = false) {
  const dir = inverse ? 1 : -1;
  down(re, im, dir);
  flipped(re);
  flipped(im);
  down(re, im, dir);
  if (!inverse) return;
  for (let i = 0; i < CELLS; i++) {
    re[i] /= CELLS;
    im[i] /= CELLS;
  }
}

// ─── a square of a picture ─────────────────────────────────────────────────

const P = 128; // the square, in its own pixels
const CELL = P / N;
const HALF = P / 2; // the same square in the two colors, which a yuv420p frame holds at half size
const TURNS = 9; // the directions an edge can have
const MAPS = TURNS + 4; // and the brightness, the two colors and how much of each place has the thing's colors

const seen = () => ({ Y: new Float32Array(P * P), U: new Float32Array(HALF * HALF), V: new Float32Array(HALF * HALF) });
const COLUMN = new Int32Array(P);
const SHARE = new Float32Array(P);

// n x n values of one plane from left, top on, each a step from the next,
// between the pixels round it. Past the picture's edge its last pixels go on.
function sampled(src, w, h, left, top, stepX, stepY, n, out) {
  const maxX = w - 1.001;
  const maxY = h - 1.001;
  for (let i = 0; i < n; i++) {
    const x = clamp(left + (i + 0.5) * stepX - 0.5, 0, maxX);
    COLUMN[i] = x | 0;
    SHARE[i] = x - COLUMN[i];
  }
  for (let j = 0, o = 0; j < n; j++) {
    const y = clamp(top + (j + 0.5) * stepY - 0.5, 0, maxY);
    const row = (y | 0) * w;
    const fy = y - (y | 0);
    for (let i = 0; i < n; i++, o++) {
      const a = row + COLUMN[i];
      const b = a + w;
      const fx = SHARE[i];
      const t = src[a] + (src[a + 1] - src[a]) * fx;
      const u = src[b] + (src[b + 1] - src[b]) * fx;
      out[o] = t + (u - t) * fy;
    }
  }
}

function halvedPlane(src, w, x0, y0, W, H, out) {
  for (let y = 0, o = 0; y < H; y++) {
    let a = (y0 + 2 * y) * w + x0;
    for (let x = 0; x < W; x++, a += 2) out[o++] = (src[a] + src[a + 1] + src[a + w] + src[a + w + 1] + 2) >> 2;
  }
}

// The part of a picture round a square at half its size, for a square whose
// steps would jump over pixels. The buffers are used again: what comes back
// is good until the next square, but for a picture that keeps its half (the
// empty one).
const HALVES = [];
function halved(p, x, y, side, level) {
  if (p.half) return p.half;
  const whole = !Number.isFinite(side);
  const from = (middle, first, f, n) => (whole ? 0 : clamp(Math.floor((middle - side / 2 - first) / f) - 4, 0, n) & ~3);
  const to = (middle, first, f, n) => (whole ? n & ~3 : clamp(Math.ceil((middle + side / 2 - first) / f) + 7, 0, n) & ~3);
  const x0 = from(x, p.left, p.fx, p.w);
  const y0 = from(y, p.top, p.fy, p.h);
  const w = (to(x, p.left, p.fx, p.w) - x0) >> 1;
  const h = (to(y, p.top, p.fy, p.h) - y0) >> 1;
  if (w < 8 || h < 8) return null;
  if (whole || !HALVES[level] || HALVES[level].length < w * h * 1.5) HALVES[level] = new Uint8Array(w * h * 1.5);
  const out = pictureOf(HALVES[level].subarray(0, w * h * 1.5), w, h, { left: p.left + x0 * p.fx, top: p.top + y0 * p.fy, fx: p.fx * 2, fy: p.fy * 2 });
  if (whole) HALVES[level] = null;
  halvedPlane(p.y, p.w, x0, y0, w, h, out.y);
  halvedPlane(p.u, p.w >> 1, x0 >> 1, y0 >> 1, w >> 1, h >> 1, out.u);
  halvedPlane(p.v, p.w >> 1, x0 >> 1, y0 >> 1, w >> 1, h >> 1, out.v);
  return out;
}

// The square of `side` pixels of the video round x, y.
function square(picture, x, y, side, into) {
  let p = picture;
  for (let level = 0; side / P > 1.5 * p.fx; level++) {
    const smaller = halved(p, x, y, side, level);
    if (!smaller) break;
    p = smaller;
  }
  const left = (x - side / 2 - p.left) / p.fx;
  const top = (y - side / 2 - p.top) / p.fy;
  const stepX = side / P / p.fx;
  const stepY = side / P / p.fy;
  sampled(p.y, p.w, p.h, left, top, stepX, stepY, P, into.Y);
  sampled(p.u, p.w >> 1, p.h >> 1, left / 2, top / 2, stepX, stepY, HALF, into.U);
  sampled(p.v, p.w >> 1, p.h >> 1, left / 2, top / 2, stepX, stepY, HALF, into.V);
  return into;
}

// ─── what stands out of the empty picture ──────────────────────────────────

const SOFT = new Float32Array(P * P);
function softened(m) {
  for (let y = 0; y < P; y++) {
    const o = y * P;
    SOFT[o] = (2 * m[o] + m[o + 1]) / 3;
    for (let x = 1; x < P - 1; x++) SOFT[o + x] = (m[o + x - 1] + m[o + x] + m[o + x + 1]) / 3;
    SOFT[o + P - 1] = (m[o + P - 2] + 2 * m[o + P - 1]) / 3;
  }
  for (let y = 0; y < P; y++) {
    const o = y * P;
    const up = y ? o - P : o;
    const dn = y < P - 1 ? o + P : o;
    for (let x = 0; x < P; x++) m[o + x] = (SOFT[up + x] + SOFT[o + x] + SOFT[dn + x]) / 3;
  }
}

// How much of each pixel of the square stands out of the same square of the
// empty picture. `gain` is how much lighter the picture is than the empty
// one by now.
function standsOut(now, empty, gain, mask) {
  for (let y = 0; y < P; y++) {
    for (let x = 0; x < P; x++) {
      const i = y * P + x;
      const j = (y >> 1) * HALF + (x >> 1);
      mask[i] = differs(now.Y[i], now.U[j], now.V[j], empty.Y[i] * gain, 128 + (empty.U[j] - 128) * gain, 128 + (empty.V[j] - 128) * gain);
    }
  }
  softened(mask);
}

// The square with everything but what the mask holds made gray.
function grayed(now, mask, into) {
  for (let i = 0; i < P * P; i++) into.Y[i] = 110 + (now.Y[i] - 110) * mask[i];
  for (let y = 0; y < HALF; y++) {
    for (let x = 0; x < HALF; x++) {
      const j = y * HALF + x;
      const m = quarter(mask, x, y);
      into.U[j] = 128 + (now.U[j] - 128) * m;
      into.V[j] = 128 + (now.V[j] - 128) * m;
    }
  }
}
// The mask of the thing's own box of w x h: what stands out beyond it is
// something else.
function framed(mask, w, h, out) {
  for (let y = 0; y < P; y++) {
    const dy = Math.abs(y + 0.5 - P / 2) / (h / 2);
    for (let x = 0; x < P; x++) out[y * P + x] = mask[y * P + x] * clamp((1.5 - Math.max(dy, Math.abs(x + 0.5 - P / 2) / (w / 2))) / 0.4, 0, 1);
  }
}

// The mean of the four pixels of the square under one of its colors.
const quarter = (m, x, y) => {
  const i = 2 * y * P + 2 * x;
  return (m[i] + m[i + 1] + m[i + P] + m[i + P + 1]) / 4;
};

// The box of w x h in the middle of the square, [x0, y0, x1, y1].
const boxOf = (w, h) => [Math.max(0, Math.round((P - w) / 2)), Math.max(0, Math.round((P - h) / 2)), Math.min(P, Math.round((P + w) / 2)), Math.min(P, Math.round((P + h) / 2))];

// How much of that box stands out.
function filled(mask, w, h) {
  const [x0, y0, x1, y1] = boxOf(w, h);
  let sum = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) sum += mask[y * P + x];
  return sum / Math.max(1, (x1 - x0) * (y1 - y0));
}

// The part of the square that holds most of what stands out in that box: its
// bounds { x1, y1, x2, y2 } in the square's pixels, and how many of its
// pixels there are, `all` of them and those `inside` of the box. Gaps of six
// pixels up and down and two sideways belong to it, as between a shirt and
// legs in the grass's own color. null when nothing stands out there.
const JOINED = new Uint8Array(P * P);
const WAIT = new Int32Array(P * P);
function partIn(mask, w, h) {
  JOINED.fill(0);
  for (let y = 0; y < P; y++) {
    for (let x = 0; x < P; x++) {
      if (mask[y * P + x] <= 0.5) continue;
      for (let v = Math.max(0, y - 3); v <= Math.min(P - 1, y + 3); v++) {
        JOINED[v * P + x] = 1;
        if (x) JOINED[v * P + x - 1] = 1;
        if (x < P - 1) JOINED[v * P + x + 1] = 1;
      }
    }
  }
  const [x0, y0, x1, y1] = boxOf(w, h);
  let best = null;
  const visit = (list, n) => {
    const part = { x1: P, y1: P, x2: 0, y2: 0, inside: 0, all: 0 };
    for (let k = 0; k < n; k++) {
      if (mask[list[k]] <= 0.5) continue;
      const x = list[k] % P;
      const y = (list[k] - x) / P;
      part.x1 = Math.min(part.x1, x);
      part.x2 = Math.max(part.x2, x + 1);
      part.y1 = Math.min(part.y1, y);
      part.y2 = Math.max(part.y2, y + 1);
      part.all++;
      if (x >= x0 && x < x1 && y >= y0 && y < y1) part.inside++;
    }
    if (part.inside > 12 && (!best || part.inside > best.inside)) best = part;
  };
  eachPart(JOINED, P, visit, WAIT);
  return best;
}

// ─── the thing's colors ───────────────────────────────────────────────────

// 16 steps of brightness and 32 of each color, finer near gray, where most
// of a picture is.
const STEPS = 32;
const COLORS = 16 * STEPS * STEPS;
const STEP_OF = Uint8Array.from({ length: 256 }, (_, i) => {
  const d = i - 128;
  if (Math.abs(d) < 32) return 16 + Math.floor(d / 4);
  return d < 0 ? Math.max(0, 8 + Math.floor((d + 32) / 12)) : Math.min(STEPS - 1, 24 + Math.floor((d - 32) / 12));
});
const colorOf = (y, u, v) => ((y >> 4) << 10) | (STEP_OF[u | 0] << 5) | STEP_OF[v | 0];

const BIN = new Uint16Array(HALF * HALF);
function binned(s) {
  for (let y = 0; y < HALF; y++) for (let x = 0; x < HALF; x++) BIN[y * HALF + x] = colorOf(quarter(s.Y, x, y), s.U[y * HALF + x], s.V[y * HALF + x]);
}

// A color seen neither on the thing nor round it counts little for it.
const UNSEEN = 0.25;
const RARE = 3e-4;
const newColors = () => ({ thing: new Float32Array(COLORS), round: new Float32Array(COLORS), chance: new Float32Array(COLORS).fill(UNSEEN), new: true });

const ON = new Float32Array(COLORS);
const OFF = new Float32Array(COLORS);
function learnColors(table, s, w, h, rate, mask) {
  binned(s);
  ON.fill(0);
  OFF.fill(0);
  let on = 0;
  let off = 0;
  // Without the empty picture the box's edges hold more ground than thing.
  const inW = (w / 4) * (mask ? 1 : 0.8);
  const inH = (h / 4) * (mask ? 1 : 0.84);
  for (let y = 0; y < HALF; y++) {
    for (let x = 0; x < HALF; x++) {
      const dx = Math.abs(x + 0.5 - HALF / 2);
      const dy = Math.abs(y + 0.5 - HALF / 2);
      const m = mask ? quarter(mask, x, y) : 1;
      if (dx < inW && dy < inH) {
        ON[BIN[y * HALF + x]] += m;
        on += m;
      } else if (dx > w * 0.3 || dy > h * 0.3) {
        OFF[BIN[y * HALF + x]] += m;
        off += m;
      }
    }
  }
  const k = table.new ? 1 : rate;
  table.new = false;
  const kOn = k / (on || 1);
  const kOff = k / (off || 1);
  for (let i = 0; i < COLORS; i++) {
    const a = (table.thing[i] = table.thing[i] * (1 - k) + ON[i] * kOn);
    const b = (table.round[i] = table.round[i] * (1 - k) + OFF[i] * kOff);
    table.chance[i] = (a + UNSEEN * RARE) / (a + b + RARE);
  }
}

// Where the empty picture is not known, what has the thing's colors stands
// for what stands out, but only where these are its own: much of the box
// has them, and next to nothing round it.
function colored(s, table, w, h, mask) {
  binned(s);
  let inside = 0;
  let round = 0;
  let ins = 0;
  let rounds = 0;
  for (let y = 0; y < HALF; y++) {
    for (let x = 0; x < HALF; x++) {
      const p = table.chance[BIN[y * HALF + x]];
      const i = 2 * y * P + 2 * x;
      mask[i] = mask[i + 1] = mask[i + P] = mask[i + P + 1] = p;
      const d = Math.max(Math.abs(x + 0.5 - HALF / 2) / (w / 4), Math.abs(y + 0.5 - HALF / 2) / (h / 4));
      if (d < 1) {
        inside += p > 0.5 ? 1 : 0;
        ins++;
      } else if (d > 1.3 && d < 1.9) {
        round += p > 0.5 ? 1 : 0;
        rounds++;
      }
    }
  }
  return inside / Math.max(1, ins) > 0.4 && round / Math.max(1, rounds) < 0.04;
}

// ─── what the filter sees ──────────────────────────────────────────────────

const ROOT = new Float32Array(P * P); // the square's brightness as its root, which evens out light and dark
const ENERGY = new Float64Array(CELLS);
const TURN = TURNS / Math.PI;
// How much of a pixel belongs to its cell and to the next one, by its place
// in the cell.
const NEAR = [0.375, 0.125, 0.875, 0.625];
const BEFORE = [-1, -1, 0, 0];

// The direction of an edge as 0 up to TURNS, from its two differences.
function direction(dx, dy) {
  const ax = dx < 0 ? -dx : dx;
  const ay = dy < 0 ? -dy : dy;
  const q = ax > ay ? ay / ax : ax / ay;
  const z = q * q;
  let a = ((-0.0464964749 * z + 0.15931422) * z - 0.327622764) * z * q + q;
  if (ay > ax) a = Math.PI / 2 - a;
  if (dx * dy < 0) a = Math.PI - a;
  const t = a * TURN;
  return t >= TURNS ? t - TURNS : t;
}

// The square as 13 maps of 32 x 32 cells in `out`, and in `like` how much
// each of its colors is the thing's.
function mapped(s, table, mask, out, like) {
  for (let i = 0; i < P * P; i++) ROOT[i] = Math.sqrt(s.Y[i] / 255);
  out.fill(0);
  for (let y = 0; y < P; y++) {
    const up = y ? -P : 0;
    const dn = y < P - 1 ? P : 0;
    const r0 = (y >> 2) + BEFORE[y & 3];
    const v0 = NEAR[y & 3];
    for (let x = 0; x < P; x++) {
      const i = y * P + x;
      const dx = ROOT[x < P - 1 ? i + 1 : i] - ROOT[x ? i - 1 : i];
      const dy = ROOT[i + dn] - ROOT[i + up];
      const size = Math.sqrt(dx * dx + dy * dy);
      if (size < 1e-4) continue;
      const t = direction(dx, dy);
      const b0 = t | 0;
      const p0 = b0 * CELLS;
      const p1 = b0 + 1 === TURNS ? 0 : p0 + CELLS;
      const m1 = size * (t - b0);
      const m0 = size - m1;
      const c0 = (x >> 2) + BEFORE[x & 3];
      const u0 = NEAR[x & 3];
      for (let v = 0; v < 2; v++) {
        const r = r0 + v;
        if (r < 0 || r >= N) continue;
        const a = v ? 1 - v0 : v0;
        if (c0 >= 0) {
          out[p0 + r * N + c0] += m0 * a * u0;
          out[p1 + r * N + c0] += m1 * a * u0;
        }
        if (c0 + 1 < N) {
          out[p0 + r * N + c0 + 1] += m0 * a * (1 - u0);
          out[p1 + r * N + c0 + 1] += m1 * a * (1 - u0);
        }
      }
    }
  }
  // Each cell's edges against how strong they are round it.
  ENERGY.fill(0);
  for (let o = 0; o < TURNS * CELLS; o++) ENERGY[o % CELLS] += out[o] * out[o];
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      let sum = 0;
      for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) sum += ENERGY[clamp(y + v, 0, N - 1) * N + clamp(x + u, 0, N - 1)];
      const k = 1 / (Math.sqrt(sum / 9) * 2 + 0.12);
      for (let o = y * N + x; o < TURNS * CELLS; o += CELLS) out[o] = Math.min(0.4, out[o] * k);
    }
  }
  const light = TURNS * CELLS;
  for (let y = 0; y < P; y++) for (let x = 0; x < P; x++) out[light + (y >> 2) * N + (x >> 2)] += (ROOT[y * P + x] - 0.5) / 16;
  binned(s);
  for (let y = 0; y < HALF; y++) {
    for (let x = 0; x < HALF; x++) {
      const j = y * HALF + x;
      const c = (y >> 1) * N + (x >> 1);
      const p = table.chance[BIN[j]] * (mask ? quarter(mask, x, y) : 1);
      like[j] = p;
      out[light + CELLS + c] += (s.U[j] - 128) / 640;
      out[light + 2 * CELLS + c] += (s.V[j] - 128) / 640;
      out[light + 3 * CELLS + c] += (p - 0.5) / 4;
    }
  }
}

// Falls off to the square's edges, so that they do not look like edges.
const WINDOW = Float64Array.from({ length: CELLS }, (_, i) => {
  const wave = (k) => 0.5 * (1 - Math.cos((2 * Math.PI * (k + 0.5)) / N));
  return wave(i % N) * wave(Math.floor(i / N));
});
const OPPOSITE = Uint16Array.from({ length: CELLS }, (_, i) => ((N - Math.floor(i / N)) % N) * N + ((N - (i % N)) % N));
const TWO_RE = new Float64Array(CELLS);
const TWO_IM = new Float64Array(CELLS);

// The spectra of the 13 maps, two of them in one transform.
function spectra(maps, re, im) {
  for (let c = 0; c < MAPS; c += 2) {
    const a = c * CELLS;
    const b = c + 1 < MAPS ? a + CELLS : -1;
    for (let i = 0; i < CELLS; i++) {
      TWO_RE[i] = maps[a + i] * WINDOW[i];
      TWO_IM[i] = b < 0 ? 0 : maps[b + i] * WINDOW[i];
    }
    fourier(TWO_RE, TWO_IM);
    if (b < 0) {
      re.set(TWO_RE, a);
      im.set(TWO_IM, a);
      break;
    }
    for (let i = 0; i < CELLS; i++) {
      const j = OPPOSITE[i];
      re[a + i] = (TWO_RE[i] + TWO_RE[j]) / 2;
      im[a + i] = (TWO_IM[i] - TWO_IM[j]) / 2;
      re[b + i] = (TWO_IM[i] + TWO_IM[j]) / 2;
      im[b + i] = (TWO_RE[j] - TWO_RE[i]) / 2;
    }
  }
}

// ─── the size ──────────────────────────────────────────────────────────────

// How much larger or smaller the thing is than a moment ago: a filter of
// its own over 17 sizes, 3 percent from one to the next, all taken from the
// one square. Each size is seen as 8 x 8 cells of 4 x 4 pixels.
const SIZES = Float64Array.from({ length: 17 }, (_, i) => 1.03 ** (i - 8));
const COUNT = SIZES.length;
const WAVES = 9;
const SIDE = 8;
const GRID = SIDE * SIDE;
const TRAITS = GRID * (TURNS + 3);
const FADE = Float64Array.from({ length: COUNT }, (_, i) => 0.5 * (1 - Math.cos((2 * Math.PI * (i + 1)) / (COUNT + 1))));
const COS = Float64Array.from({ length: WAVES * COUNT }, (_, i) => Math.cos((2 * Math.PI * Math.floor(i / COUNT) * (i % COUNT)) / COUNT));
const SIN = Float64Array.from({ length: WAVES * COUNT }, (_, i) => -Math.sin((2 * Math.PI * Math.floor(i / COUNT) * (i % COUNT)) / COUNT));
const WANTED = { re: new Float64Array(WAVES), im: new Float64Array(WAVES) };
for (let k = 0; k < WAVES; k++) {
  for (let i = 0; i < COUNT; i++) {
    const v = Math.exp(-((i - 8) ** 2) / (2 * 1.4 ** 2));
    WANTED.re[k] += v * COS[k * COUNT + i];
    WANTED.im[k] += v * SIN[k * COUNT + i];
  }
}
const TRAIT = new Float32Array(COUNT * TRAITS);
const SMALL = new Float32Array(4 * SIDE * (4 * SIDE));
const WAVE_RE = new Float32Array(WAVES * TRAITS);
const WAVE_IM = new Float32Array(WAVES * TRAITS);

// The thing at every size, from the square it is in the middle of, w x h
// there, as waves over the sizes.
function sizes(s, w, h) {
  const n = 4 * SIDE;
  for (let q = 0; q < COUNT; q++) {
    const o = q * TRAITS;
    const W = w * SIZES[q];
    const H = h * SIZES[q];
    for (let j = 0, k = 0; j < n; j++) {
      const y = clamp(P / 2 - H / 2 + ((j + 0.5) * H) / n - 0.5, 0, P - 1.001);
      const row = (y | 0) * P;
      const fy = y - (y | 0);
      for (let i = 0; i < n; i++, k++) {
        const x = clamp(P / 2 - W / 2 + ((i + 0.5) * W) / n - 0.5, 0, P - 1.001);
        const a = row + (x | 0);
        const fx = x - (x | 0);
        const t = ROOT[a] + (ROOT[a + 1] - ROOT[a]) * fx;
        const u = ROOT[a + P] + (ROOT[a + P + 1] - ROOT[a + P]) * fx;
        SMALL[k] = t + (u - t) * fy;
      }
    }
    TRAIT.fill(0, o, o + TRAITS);
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        const i = y * n + x;
        const c = o + (y >> 2) * SIDE + (x >> 2);
        const dx = SMALL[x < n - 1 ? i + 1 : i] - SMALL[x ? i - 1 : i];
        const dy = SMALL[y < n - 1 ? i + n : i] - SMALL[y ? i - n : i];
        const size = Math.sqrt(dx * dx + dy * dy);
        if (size > 1e-4) {
          const t = direction(dx, dy);
          const b = t | 0;
          TRAIT[c + b * GRID] += size * (1 - t + b);
          TRAIT[c + (b + 1 === TURNS ? 0 : b + 1) * GRID] += size * (t - b);
        }
        TRAIT[c + TURNS * GRID] += (SMALL[i] - 0.5) / 16;
      }
    }
    for (let y = 0; y < SIDE; y++) {
      for (let x = 0; x < SIDE; x++) {
        const c = o + y * SIDE + x;
        let sum = 0;
        for (let b = 0; b < TURNS; b++) sum += TRAIT[c + b * GRID] ** 2;
        const k = 1 / (Math.sqrt(sum) + 0.25);
        for (let b = 0; b < TURNS; b++) TRAIT[c + b * GRID] *= k;
        const X = clamp(P / 2 - W / 2 + ((x + 0.5) * W) / SIDE, 0, P - 1) >> 1;
        const Y = clamp(P / 2 - H / 2 + ((y + 0.5) * H) / SIDE, 0, P - 1) >> 1;
        TRAIT[c + (TURNS + 1) * GRID] = (s.U[Y * HALF + X] - 128) / 160;
        TRAIT[c + (TURNS + 2) * GRID] = (s.V[Y * HALF + X] - 128) / 160;
      }
    }
    for (let i = o; i < o + TRAITS; i++) TRAIT[i] *= FADE[q];
  }
  WAVE_RE.fill(0);
  WAVE_IM.fill(0);
  for (let k = 0; k < WAVES; k++) {
    for (let q = 0; q < COUNT; q++) {
      const c = COS[k * COUNT + q];
      const n1 = SIN[k * COUNT + q];
      for (let i = q * TRAITS, d = k * TRAITS, end = i + TRAITS; i < end; i++, d++) {
        WAVE_RE[d] += TRAIT[i] * c;
        WAVE_IM[d] += TRAIT[i] * n1;
      }
    }
  }
}

class Sizer {
  constructor() {
    this.re = new Float32Array(WAVES * TRAITS);
    this.im = new Float32Array(WAVES * TRAITS);
    this.sum = new Float64Array(WAVES);
    this.new = true;
  }
  learn(s, w, h, rate) {
    sizes(s, w, h);
    const k = this.new ? 1 : rate;
    this.new = false;
    for (let f = 0; f < WAVES; f++) {
      const g = WANTED.re[f];
      const n = WANTED.im[f];
      let sum = 0;
      for (let i = f * TRAITS; i < (f + 1) * TRAITS; i++) {
        const a = WAVE_RE[i];
        const b = WAVE_IM[i];
        sum += a * a + b * b;
        this.re[i] += k * (g * a + n * b - this.re[i]);
        this.im[i] += k * (n * a - g * b - this.im[i]);
      }
      this.sum[f] += k * (sum - this.sum[f]);
    }
  }
  // How many times the size it was.
  change(s, w, h) {
    sizes(s, w, h);
    const re = new Float64Array(WAVES);
    const im = new Float64Array(WAVES);
    for (let f = 0; f < WAVES; f++) {
      for (let i = f * TRAITS; i < (f + 1) * TRAITS; i++) {
        re[f] += this.re[i] * WAVE_RE[i] - this.im[i] * WAVE_IM[i];
        im[f] += this.re[i] * WAVE_IM[i] + this.im[i] * WAVE_RE[i];
      }
      const d = this.sum[f] + TRAITS * 1e-4;
      re[f] /= d;
      im[f] /= d;
    }
    const at = (q) => {
      let v = re[0];
      for (let f = 1; f < WAVES; f++) v += 2 * (re[f] * COS[f * COUNT + q] + im[f] * SIN[f * COUNT + q]);
      return v;
    };
    const list = Array.from({ length: COUNT }, (_, q) => at(q));
    const top = list.indexOf(Math.max(...list));
    return 1.03 ** (top - 8 + (top && top < COUNT - 1 ? between(list[top - 1], list[top], list[top + 1]) : 0));
  }
}

// Where between three neighbors the top of the hill is, -0.5 to 0.5.
function between(a, b, c) {
  const d = a - 2 * b + c;
  return d < -1e-12 ? clamp((0.5 * (a - c)) / d, -0.5, 0.5) : 0;
}

// ─── one way of seeing it ──────────────────────────────────────────────────

const MAP = new Float64Array(MAPS * CELLS);
const LIKE = new Float32Array(HALF * HALF);
const SPECTRUM_RE = new Float64Array(MAPS * CELLS);
const SPECTRUM_IM = new Float64Array(MAPS * CELLS);
const ANSWER_RE = new Float64Array(CELLS);
const ANSWER_IM = new Float64Array(CELLS);

const OWN = seen();
const OWN_MASK = new Float32Array(P * P);

// The filter and the colors of the thing, as learned so far. `goal` is the
// spectrum of the answer the filter should give: a hill where the thing is.
class Eye {
  constructor(goal) {
    this.goal = goal;
    this.colors = newColors();
    this.first = null;
    this.now = null;
  }

  // The thing is w x h in the middle of the square. A little of the first
  // look is kept in every one after it, so that what is learned does not
  // wander off step by step.
  learn(s, mask, w, h, rate) {
    learnColors(this.colors, s, w, h, Math.min(1, 2 * rate), mask);
    if (mask) {
      framed(mask, w, h, OWN_MASK);
      grayed(s, OWN_MASK, OWN);
      mapped(OWN, this.colors, OWN_MASK, MAP, LIKE);
    } else mapped(s, this.colors, null, MAP, LIKE);
    spectra(MAP, SPECTRUM_RE, SPECTRUM_IM);
    const { now, first, goal } = this;
    const next = first ? now : { re: new Float64Array(MAPS * CELLS), im: new Float64Array(MAPS * CELLS), sum: new Float64Array(CELLS) };
    const kept = first ? 1 - rate * 1.12 : 0;
    const taken = first ? rate : 1;
    const held = first ? rate * 0.12 : 0;
    ANSWER_RE.fill(0);
    for (let o = 0; o < MAPS * CELLS; o++) {
      const i = o % CELLS;
      const re = SPECTRUM_RE[o];
      const im = SPECTRUM_IM[o];
      ANSWER_RE[i] += re * re + im * im;
      next.re[o] = next.re[o] * kept + goal[i] * re * taken + (first ? first.re[o] * held : 0);
      next.im[o] = next.im[o] * kept - goal[i] * im * taken + (first ? first.im[o] * held : 0);
    }
    for (let i = 0; i < CELLS; i++) next.sum[i] = next.sum[i] * kept + ANSWER_RE[i] * taken + (first ? first.sum[i] * held : 0);
    this.now = next;
    if (!first) this.first = { re: Float64Array.from(next.re), im: Float64Array.from(next.im), sum: Float64Array.from(next.sum) };
  }

  // How much each cell of the square looks like the middle of the thing:
  // ANSWER_RE, counted from the square's middle round, and LIKE.
  look(s, mask) {
    mapped(s, this.colors, mask, MAP, LIKE);
    spectra(MAP, SPECTRUM_RE, SPECTRUM_IM);
    const { re, im, sum } = this.now;
    ANSWER_RE.fill(0);
    ANSWER_IM.fill(0);
    for (let o = 0; o < MAPS * CELLS; o++) {
      ANSWER_RE[o % CELLS] += re[o] * SPECTRUM_RE[o] - im[o] * SPECTRUM_IM[o];
      ANSWER_IM[o % CELLS] += re[o] * SPECTRUM_IM[o] + im[o] * SPECTRUM_RE[o];
    }
    for (let i = 0; i < CELLS; i++) {
      ANSWER_RE[i] /= sum[i] + 0.012;
      ANSWER_IM[i] /= sum[i] + 0.012;
    }
    fourier(ANSWER_RE, ANSWER_IM, true);
  }
}

// Sums over boxes of a map of HALF x HALF values in one step each.
const summed = () => new Float64Array((HALF + 1) * (HALF + 1));
function sumUp(value, out) {
  for (let y = 0; y < HALF; y++) {
    let row = 0;
    for (let x = 0; x < HALF; x++) {
      row += value(x, y);
      out[(y + 1) * (HALF + 1) + x + 1] = out[y * (HALF + 1) + x + 1] + row;
    }
  }
}
function meanAt(sums, x, y, halfW, halfH) {
  const x0 = Math.max(0, x - halfW);
  const x1 = Math.min(HALF, x + halfW);
  const y0 = Math.max(0, y - halfH);
  const y1 = Math.min(HALF, y + halfH);
  if (x1 <= x0 || y1 <= y0) return 0;
  return (sums[y1 * (HALF + 1) + x1] - sums[y0 * (HALF + 1) + x1] - sums[y1 * (HALF + 1) + x0] + sums[y0 * (HALF + 1) + x0]) / (4 * halfW * halfH);
}

// ─── the follower ──────────────────────────────────────────────────────────

const NOW = seen();
const EMPTY = seen();
const APART = seen();
const MASK = new Float32Array(P * P);
const LIKES = summed();
const STANDS = summed();
const FIT = new Float64Array(CELLS);

// A look at or above SURE counts as the thing itself; below WEAK it is not
// where it was looked for. Something else at or above ALIKE could be taken
// for it.
const SURE = 0.7;
const ALIKE = 0.6;
const WEAK = 0.5;
// Not seen for longer than this many seconds is lost, not a bad look.
const GONE = 0.2;
// So many times as much as usual is the thing and another one.
const ANOTHER = 1.4;

function clipped([x1, y1, x2, y2], { x, y, w, h }) {
  return [clamp(x1, x, x + w), clamp(y1, y, y + h), clamp(x2, x, x + w), clamp(y2, y, y + h)];
}

// How much of a box is in the picture, and the least of one that was seen.
const IN_LEAST = 0.1;
function shareIn(box, picture) {
  const area = ([x1, y1, x2, y2]) => Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  return area(clipped(box, picture)) / Math.max(1e-6, area(box));
}

const sideOf = (w, h) => Math.max(w, h) + (w + h) * 0.65;

// Follows one thing from picture to picture, in either direction of time.
// `empty` is { picture, times, spots }: the first two from emptyPicture() of
// things.js, and in spots, by the same order, the box the thing had at those
// seconds as far as they were looked at. null where the camera moves. `area`
// is the video's picture, { x, y, w, h }, of which `picture` can be a part.
class Follower {
  constructor(picture, box, t, empty = null, area = null) {
    this.empty = empty;
    this.area = area;
    this.t = t;
    this.clock = 0;
    this.x = (box[0] + box[2]) / 2;
    this.y = (box[1] + box[3]) / 2;
    this.w = box[2] - box[0];
    this.h = box[3] - box[1];
    this.vx = 0; // pixels a second
    this.vy = 0;
    this.gain = 1;
    this.lost = 0; // seconds since it was last seen
    this.hint = null; // what may be the thing again, found somewhere else
    this.last = { picture, x: this.x, y: this.y, t: 0, kept: false }; // the last picture it was surely seen in, and where
    this.wait = 0; // looks to wait before learning goes on, after it was found again
    this.others = []; // what looks like it, near it, and how much at `most`
    this.pass = null; // one of those passing it
    this.unclear = []; // passes after which it is not clear which is which: { from, to }
    this.way = [{ t: 0, x: this.x, y: this.y }]; // where it was lately, by the clock
    this.peaks = []; // how well it fitted in the last looks that were sure, by either eye
    this.likes = []; // how much of its box had its colors
    this.outs = []; // how much of its box stood out of the empty picture
    this.tints = []; // how much of its box had the colors of what stood out
    this.boxes = []; // the areas of its box in the last second
    this.shares = []; // what stood out where it is, against those
    this.joined = -1; // when that was last more than itself, by the clock
    this.first = 0; // what stood out inside of the first box, against its area
    const spread = Math.max(0.8, ((Math.sqrt(this.w * this.h) / this.side()) * N) / 9);
    const goal = Float64Array.from({ length: CELLS }, (_, i) => {
      const dx = ((i % N) + N / 2) % N;
      const dy = (Math.floor(i / N) + N / 2) % N;
      return Math.exp(-((dx - N / 2) ** 2 + (dy - N / 2) ** 2) / (2 * spread * spread));
    });
    fourier(goal, new Float64Array(CELLS));
    this.plain = new Eye(goal);
    this.apart = empty ? new Eye(goal) : null;
    this.sizer = new Sizer();
    this.light(picture);
    this.learn(picture, 1);
  }

  size() {
    return Math.sqrt(this.w * this.h);
  }
  // The side of the square it is looked for in.
  side() {
    return sideOf(this.w, this.h);
  }
  box() {
    return [this.x - this.w / 2, this.y - this.h / 2, this.x + this.w / 2, this.y + this.h / 2];
  }
  // How much of the thing at a, 0 to 1, a thing of its size at b would cover.
  cover(a, b) {
    return Math.max(0, 1 - Math.abs(a.x - b.x) / this.w) * Math.max(0, 1 - Math.abs(a.y - b.y) / this.h);
  }
  far(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y) / this.size();
  }

  // How a place compares to what is usual, 1 being as usual: how well it
  // fits, held down when its colors are not the thing's.
  judge(place) {
    if (!this.peaks.length) return 1;
    return Math.min(place.peak / mean(this.peaks), 0.35 + (0.65 * place.like) / Math.max(0.02, mean(this.likes)));
  }
  remember(place) {
    for (const [list, value] of [[this.peaks, place.peak], [this.likes, place.like]]) {
      list.push(value);
      if (list.length > 40) list.shift();
    }
  }

  see(picture, x, y, side) {
    square(picture, x, y, side, NOW);
    if (!this.apart) return;
    square(this.empty.picture, x, y, side, EMPTY);
    standsOut(NOW, EMPTY, this.gain, MASK);
    grayed(NOW, MASK, APART);
  }

  // How much lighter the picture is than the empty one, and whether it is
  // that picture at all: a camera that stood still can be pushed.
  light(picture) {
    this.same = false;
    if (!this.empty) return;
    if (!picture.light) picture.light = lightOf(picture, this.empty.picture);
    const { gain, other } = picture.light;
    this.gain = gain;
    this.same = other < 0.25;
  }

  learn(picture, rate) {
    const side = this.side();
    const w = (this.w * P) / side;
    const h = (this.h * P) / side;
    this.see(picture, this.x, this.y, side);
    this.plain.learn(NOW, null, w, h, rate);
    this.sizer.learn(NOW, w, h, Math.max(rate, 0.025));
    if (!this.apart || !this.same) return;
    const out = filled(MASK, w, h);
    if (out < 0.12) return; // it stands in the empty picture too, and there is nothing to learn from the difference
    this.outs.push(out);
    if (this.outs.length > 40) this.outs.shift();
    this.apart.learn(APART, MASK, w, h, this.apart.first ? rate : 1);
    this.tints.push(this.tint(w, h));
    if (this.tints.length > 40) this.tints.shift();
  }

  // How much of a box of w x h in the middle of the square just seen has the
  // colors of what stood out so far, whether it stands out there or not.
  tint(w, h) {
    binned(NOW);
    const [x0, y0, x1, y1] = boxOf(w, h).map((v) => v >> 1);
    let sum = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) sum += this.apart.colors.chance[BIN[y * HALF + x]];
    return sum / Math.max(1, (x1 - x0) * (y1 - y0));
  }

  // The places near px, py that look like the thing, best first, at most
  // four, seen by one eye in the square round x, y.
  places(picture, eye, x, y, px = x, py = y) {
    const side = this.side();
    const cell = side / N;
    const apart = eye === this.apart;
    this.see(picture, x, y, side);
    eye.look(apart ? APART : NOW, apart ? MASK : null);
    sumUp((i, j) => LIKE[j * HALF + i], LIKES);
    if (apart) sumUp((i, j) => quarter(MASK, i, j), STANDS);
    const halfW = Math.max(1, Math.round((this.w * HALF) / side / 2));
    const halfH = Math.max(1, Math.round((this.h * HALF) / side / 2));
    const size = this.size();
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const like = meanAt(LIKES, 2 * i, 2 * j, halfW, halfH);
        const middle = Math.exp(-((i - N / 2) ** 2 + (j - N / 2) ** 2) / (2 * (N / 4.5) ** 2));
        const peak = 0.65 * ANSWER_RE[((j + N / 2) % N) * N + ((i + N / 2) % N)] + 0.35 * like * (0.35 + 0.65 * middle);
        // Where it should be by its speed counts for a little more.
        const dx = (x + (i - N / 2) * cell - px) / size;
        const dy = (y + (j - N / 2) * cell - py) / size;
        MAP[j * N + i] = peak;
        FIT[j * N + i] = peak * (0.6 + 0.4 * Math.exp(-4 * (dx * dx + dy * dy)));
      }
    }
    const tops = [];
    for (let j = 1; j < N - 1; j++) {
      for (let i = 1; i < N - 1; i++) {
        const c = j * N + i;
        const v = FIT[c];
        if (v > 0 && v >= FIT[c - 1] && v > FIT[c + 1] && v >= FIT[c - N] && v > FIT[c + N] && v >= FIT[c - N - 1] && v >= FIT[c - N + 1] && v > FIT[c + N - 1] && v > FIT[c + N + 1]) tops.push(c);
      }
    }
    tops.sort((a, b) => FIT[b] - FIT[a]);
    if (!tops.length) tops.push((N / 2) * N + N / 2);
    const list = [];
    for (const c of tops) {
      const i = c % N;
      const j = (c - i) / N;
      const place = {
        x: x + (i - N / 2 + between(FIT[c - 1], FIT[c], FIT[c + 1])) * cell,
        y: y + (j - N / 2 + between(FIT[c - N], FIT[c], FIT[c + N])) * cell,
        peak: MAP[c],
        fit: FIT[c],
        like: meanAt(LIKES, 2 * i, 2 * j, halfW, halfH),
        out: apart ? meanAt(STANDS, 2 * i, 2 * j, halfW, halfH) : null,
        eye,
      };
      if (list.some((q) => Math.abs(q.x - place.x) < this.w * 0.35 && Math.abs(q.y - place.y) < this.h * 0.3)) continue;
      // Past the picture's edge its last pixels go on, which is even ground
      // and can look like the thing's own. Nothing was seen there, and a
      // follower that thinks so leaves with it, and takes the thing for
      // another one when it comes back.
      place.sure = !this.area || shareIn([place.x - this.w / 2, place.y - this.h / 2, place.x + this.w / 2, place.y + this.h / 2], this.area) >= IN_LEAST ? this.judge(place) : 0;
      list.push(place);
      if (list.length === 4) break;
    }
    return list;
  }

  // The plain eye can take a post or a line for the thing that has just gone
  // behind it, or the grass beside it. With an empty picture that shows:
  // where the thing is, the picture is not the empty one. But a thing that
  // stood in one place for the whole shot is in the empty picture itself, so
  // this is said only of a place without its colors, or that it was away from
  // in at least one of the frames that picture was made of, or while what
  // stands out `beside` it may be the thing.
  standing(picture, place, beside = null) {
    if (!this.apart || !this.same || !this.outs.length || place.eye === this.apart) return;
    const usual = mean(this.outs);
    if (usual < 0.15) return;
    const side = this.side();
    this.see(picture, place.x, place.y, side);
    const [w, h] = [(this.w * P) / side, (this.h * P) / side];
    const share = filled(MASK, w, h) / usual;
    if (share >= 0.5) return;
    const away = (b) => b && (b[2] < place.x - this.w || b[0] > place.x + this.w || b[3] < place.y - this.h || b[1] > place.y + this.h);
    const other = beside && beside.sure > 0.42 && beside.out > 0.6 * usual;
    if (other || this.tint(w, h) < 0.6 * mean(this.tints) || this.empty.spots.some(away)) place.sure *= 2 * share;
  }

  // Whether nothing that looks like it is in sight within a box's width of
  // its own box.
  alone() {
    const t = this.clock;
    const beside = (q) => Math.abs(q.x - this.x) < 2 * this.w && Math.abs(q.y - this.y) < this.h + this.w;
    return !this.pass && !this.others.some((q) => q.looks > 2 && t - q.t <= 0.3 && beside(ahead(q, t)));
  }

  // One more picture, at t. Gives { box, sure, seen, alone }: sure is 1 when
  // it looks as usual, seen is whether the box is held to be the thing's,
  // and alone whether it stands clear of what looks like it.
  look(picture, t) {
    const dt = Math.max(1e-3, Math.abs(t - this.t));
    this.t = t;
    this.clock += dt;
    this.light(picture);
    let px = this.x + this.vx * dt;
    let py = this.y + this.vy * dt;
    if (this.pass) ({ x: px, y: py } = ahead(this.pass.own, this.clock));
    let list = this.apart && this.apart.now && this.same ? this.places(picture, this.apart, px, py) : [];
    if (!list.length || list[0].sure < 0.6) {
      const plain = this.places(picture, this.plain, px, py);
      this.standing(picture, plain[0], list[0]);
      if (!list.length || plain[0].sure > list[0].sure * 1.15) list = plain;
    }
    let found = this.pass ? this.passing(list, px, py) : this.picked(list, picture, px, py);
    let seen = !found.hidden && found.sure > WEAK;
    if (!this.pass && !found.hidden && (found.sure < 0.6 || this.lost > GONE)) {
      const other = found.sure < 0.6 ? this.sought(picture, px, py, this.lost + dt) : null;
      const better = other && other.sure > found.sure * 1.15;
      if (better || this.lost > GONE) {
        const place = better ? other : found;
        if (this.again(place)) {
          found = place;
          seen = true;
          this.x = place.x;
          this.y = place.y;
          this.vx = this.hint.vx;
          this.vy = this.hint.vy;
          this.wait = 3;
        } else if (this.lost > GONE) seen = false;
      } else this.hint = null;
    } else this.hint = null;
    if (found.hidden) {
      this.x = found.x;
      this.y = found.y;
    } else if (seen) {
      if (!this.hint) {
        const k = Math.min(1, dt / 0.1);
        this.vx += ((found.x - this.x) / dt - this.vx) * k;
        this.vy += ((found.y - this.y) / dt - this.vy) * k;
      }
      this.x = found.x;
      this.y = found.y;
      this.hint = null;
      if (!this.pass && found.sure > 0.6) this.resize(picture, dt);
    } else {
      const k = 0.5 ** (dt / 0.35);
      this.vx *= k;
      this.vy *= k;
      this.x += this.vx * dt;
      this.y += this.vy * dt;
    }
    this.lost = seen ? 0 : this.lost + dt;
    this.eye = found.eye;
    if (seen && found.sure > SURE) this.last = { picture, x: this.x, y: this.y, t: this.clock, kept: false };
    else if (!this.last.kept) this.last = { ...this.last, picture: copied(this.last.picture), kept: true };
    if (seen && found.sure > SURE && !(this.pass && this.pass.over > 0.1)) {
      this.remember(found);
      if (this.wait) this.wait--;
      else if (this.joined !== this.clock) this.learn(picture, 1 - Math.exp(-0.45 * dt));
    }
    if (seen && this.empty) {
      const { times, spots } = this.empty;
      for (let i = 0; i < times.length; i++) if (!spots[i] && Math.abs(times[i] - t) <= dt) spots[i] = this.box();
    }
    this.way.push({ t: this.clock, x: this.x, y: this.y });
    if (this.way.length > 60) this.way.shift();
    return { box: this.box(), sure: found.hidden ? 0 : found.sure, seen, alone: this.alone() };
  }

  // How much what is at a place looks like the thing, held against what was
  // last found as the thing, each seen from the middle of the square.
  likeness(picture, place) {
    const [own] = this.places(picture, this.eye, this.x, this.y);
    const there = this.places(picture, this.eye, place.x, place.y).find((q) => this.far(q, place) < HOME);
    return there ? there.sure / Math.max(0.1, own.sure) : 0;
  }

  // Whether what was found is the thing again. At once when it looks as
  // usual, and more is asked of a place far from where it was lost. When it
  // does not, after three looks in a row on one way with the thing's colors,
  // near that place, or fast: a ball in flight is a blur, but it is there,
  // and goes on, six sizes a second and more.
  again(place) {
    const t = this.clock;
    const last = this.hint;
    const colors = place.like > 0.7 * mean(this.likes.length ? this.likes : [place.like]) && (place.out === null || !this.outs.length || place.out > 0.6 * mean(this.outs));
    // How much farther off it is than the thing goes in a moment.
    const off = Math.max(0, this.far(this, place) - 1.5 - (GONE * Math.hypot(this.vx, this.vy)) / this.size());
    const usual = SURE + 0.05 * Math.min(off, 3);
    if (place.sure < (place.eye === this.apart ? 0.42 : usual) || !colors) {
      this.hint = null;
      return false;
    }
    const here = { t, x: place.x, y: place.y };
    this.hint = { ...here, vx: 0, vy: 0, looks: 1, first: here };
    if (last && (last.looks === 1 || this.far(ahead(last, t), place) < 0.7)) Object.assign(this.hint, { looks: last.looks + 1, first: last.first, vx: (place.x - last.x) / (t - last.t), vy: (place.y - last.y) / (t - last.t) });
    // Over all its looks: from one to the next it is mostly their error.
    const fast = () => this.far(this.hint.first, place) > 6 * (t - this.hint.first.t);
    return place.sure > usual || (this.hint.looks > 2 && (!off || fast()));
  }

  // Its size now: from the filter over sizes, and with a still camera from
  // the bounds of what stands out. A side that lies more than a quarter of
  // the size off the box's is another thing's, or a leg the ground hides,
  // and does not count.
  resize(picture, dt) {
    const side = this.side();
    const u = side / P;
    this.see(picture, this.x, this.y, side);
    for (let i = 0; i < P * P; i++) ROOT[i] = Math.sqrt(NOW.Y[i] / 255);
    const change = this.sizer.change(NOW, this.w / u, this.h / u);
    this.w *= change;
    this.h *= change;
    const w = this.w / u;
    const h = this.h / u;
    const apart = this.apart && this.same;
    if (!apart && !colored(NOW, this.plain.colors, w, h, MASK)) return;
    const part = partIn(MASK, w, h);
    // What stands out of a thing that is in the empty picture itself, as a
    // shadow that falls on it, is not its bounds.
    if (!part || (apart && (!this.outs.length || part.inside < 0.5 * mean(this.outs) * w * h))) return;
    if (apart && this.withAnother(part.all * u * u, part.inside * u * u)) return;
    const box = this.box();
    const at = [this.x + (part.x1 - P / 2) * u, this.y + (part.y1 - P / 2) * u, this.x + (part.x2 - P / 2) * u, this.y + (part.y2 - P / 2) * u];
    const k = 1 - 0.5 ** (dt / 0.2);
    const limit = this.size() / 4;
    for (let i = 0; i < 4; i++) if (Math.abs(at[i] - box[i]) < limit) box[i] += (at[i] - box[i]) * k;
    this.x = (box[0] + box[2]) / 2;
    this.y = (box[1] + box[3]) / 2;
    this.w = box[2] - box[0];
    this.h = box[3] - box[1];
  }

  // Whether what stands out where it is has become more than the thing all of
  // a sudden: somebody else is in front of it or behind it, and neither the
  // bounds nor the looks are its own for now. `area` is in the video's
  // pixels, and is held against the box of the last second. At the start, as
  // long as nothing is known of it, the thing is what stands out inside of
  // the box it was given, `inside`, and that for a second and a half at most.
  withAnother(area, inside) {
    const t = this.clock;
    this.boxes = this.boxes.filter((q) => t - q.t < 1);
    this.boxes.push({ t, area: this.w * this.h });
    const size = mean(this.boxes.map((q) => q.area));
    if (!this.first) this.first = inside / size;
    const share = area / size;
    const usual = this.shares.length > 5 ? middleValue(this.shares) : t < 1.5 ? this.first : share;
    if (share > ANOTHER * usual) {
      this.boxes.pop();
      this.joined = t;
      return true;
    }
    this.shares.push(share);
    if (this.shares.length > 60) this.shares.shift();
    return false;
  }

  // The thing among the places, when nothing passes it. What else looks
  // like it is kept in sight with its own speed, because of two that meet
  // only their ways so far tell which is which. Where one of those is, and
  // the thing should not be by its speed, is never the thing's place.
  picked(list, picture, px, py) {
    const t = this.clock;
    const strong = list.filter((q) => q.sure > 0.42 && q.like > 0);
    const free = strong.filter((q) => this.far(q, { x: px, y: py }) < 0.5 || !this.another(q));
    const own = free.length ? free.reduce((a, b) => (b.fit > a.fit ? b : a)) : null;
    const rest = strong.filter((q) => q !== own);
    const others = [];
    // What was never seen clear of the thing may be a leg of its own.
    const clear = (q) => this.cover(q, own || { x: px, y: py }) < 0.25;
    for (const other of this.others) {
      const at = ahead(other, t);
      const near = rest.filter((q) => !q.taken && this.far(q, at) < 0.45).sort((a, b) => this.far(a, at) - this.far(b, at))[0];
      if (near) {
        near.taken = true;
        const way = [...other.way.slice(-20), { t, x: near.x, y: near.y }];
        others.push({ ...other, t, x: near.x, y: near.y, ...speed(way, t), way, most: Math.max(other.most, near.sure), looks: other.looks + 1, clear: other.clear || clear(near) });
      } else if (t - other.t < (this.lost ? 3 : 0.3)) others.push(other);
      else if (other.open && other.clear && !other.known) this.unclear.push({ from: other.open, to: this.t });
    }
    for (const q of rest) if (!q.taken) others.push({ t, x: q.x, y: q.y, vx: 0, vy: 0, way: [{ t, x: q.x, y: q.y }], most: q.sure, looks: 1, known: false, open: null, clear: clear(q) });
    this.others = others;
    if (!own) return { ...list[0], sure: strong.length ? 0 : list[0].sure };
    for (const q of others) {
      if (q.t !== t || q.looks < 3 || q.known) continue;
      const answer = this.mixedUp(own, q);
      if (answer === "own") q.open = null;
      if (answer === "open") q.open = q.open || this.t;
      q.known = q.clear && q.looks > (q.open ? 8 : 5);
      if (answer !== "other" && !(q.known && q.open)) continue;
      // Seen from the square's middle, as the one followed was. Where more
      // stands out than of the thing itself, that is the ground it stood on
      // for most of the shot.
      const [place] = this.places(picture, own.eye, q.x, q.y);
      if (place.sure <= 0.8 * own.sure || (place.out !== null && place.out > 1.5 * mean(this.outs))) continue;
      if (answer === "other") return this.changedOver(own, q, place);
      this.unclear.push({ from: q.open, to: this.t });
    }
    const now = { t, x: own.x, y: own.y, ...speed(this.way, t) };
    for (const other of others) {
      if (other.looks < 3 || !other.clear || other.t !== t || this.cover(ahead(now, t + 0.1), ahead(other, t + 0.1)) <= 0.12) continue;
      const [dx, dy] = [other.x - now.x, other.y - now.y];
      const away = Math.max(1, Math.hypot(dx, dy));
      const closing = -(dx * (other.vx - now.vx) + dy * (other.vy - now.vy)) / away;
      if (closing < 0.2 * this.size()) continue; // they go apart, or stay side by side
      // `due` is when the two should be over each other, `met` whether they
      // were.
      this.pass = { from: t, last: t, began: this.t, due: t + Math.min(1, away / closing) + 0.2, own: now, other: { ...other }, over: 1, met: false, clear: 0, near: 0, past: 0 };
      break;
    }
    return own;
  }

  // What else that looks like the thing should be at a place by now, seen in
  // three looks or more. Out of sight it can be farther from there by the
  // moment, by two sizes a second.
  another(place) {
    const t = this.clock;
    return this.others.find((q) => q.looks > 2 && this.far(ahead(q, Math.min(t, q.t + 0.3)), place) < 0.45 + 2 * Math.max(0, t - q.t - 0.1));
  }
  // Whether something that looks as much like the thing was near a place
  // already when the thing itself was last surely seen, clear of it: where
  // that was.
  before(place) {
    const { picture, x, y } = this.last;
    return this.places(picture, place.eye, place.x, place.y).find((q) => q.sure > Math.max(ALIKE, 0.8 * place.sure) && this.cover(q, { x, y }) < 0.1);
  }

  // Something that looks like the thing has not been there before: `other`.
  // Where it has come out from behind the thing, it may be the thing. When
  // the two were together comes from how they move now, and where the thing
  // should be by now from how it went before that. Says which of the two is
  // there, "own" or "other", or "open" when it is neither clearly, and null
  // while they move too much alike to tell.
  mixedUp(own, other) {
    const t = this.clock;
    const now = speed([...this.way, { t, x: own.x, y: own.y }].slice(-5), t);
    const [dx, dy, vx, vy] = [other.x - own.x, other.y - own.y, other.vx - now.vx, other.vy - now.vy];
    const fast = Math.hypot(vx, vy) / this.size();
    if (fast <= 0.3) return null;
    const since = (dx * vx + dy * vy) / (vx * vx + vy * vy);
    if (since <= 0 || Math.hypot(dx - vx * since, dy - vy * since) > 0.6 * this.size()) return "own";
    const before = t - since - 0.8 / fast; // they were not over each other yet
    const way = this.way.filter((q) => q.t <= before);
    if (way.length < 5 && this.way[0].t === 0) return this.cover(this.way[0], ahead(other, 0)) > 0.45 ? "open" : "own"; // they were, at the point itself
    if (way.length < 5 || since > 1 || before < t - 1.5) return "own";
    const last = way[way.length - 1];
    const there = ahead({ ...last, ...speed(way, last.t) }, t);
    const [here, away] = [this.far(there, own), this.far(there, other)];
    if (away > here) return "own";
    return away < 0.6 * here ? "other" : "open";
  }
  changedOver(own, taken, place) {
    const t = this.clock;
    this.others = [{ t, x: own.x, y: own.y, ...speed(this.way, t), way: [{ t, x: own.x, y: own.y }], most: own.sure, looks: 6, known: true, clear: true }];
    this.vx = taken.vx;
    this.vy = taken.vy;
    this.way = taken.way.slice(0, -1);
    return place;
  }

  // While another one passes, both go on as they went, and each place that
  // is seen goes to the one it fits better: by where it is, and rather not to
  // the other where it looks more like the thing than that one ever did. When
  // they are apart again, the way each went on is held against the other way
  // round.
  passing(list, px, py) {
    const pass = this.pass;
    const t = this.clock;
    const own = { x: px, y: py };
    const other = ahead(pass.other, t);
    const spread = (0.22 + 0.25 * (t - pass.from)) ** 2;
    const options = [...list.filter((q) => q.sure > 0.42), null];
    const more = (q) => Math.max(0, (q.sure - other.most) / 0.1 - 1) ** 2;
    let best = null;
    for (const a of options) {
      for (const b of options) {
        if (a && a === b) continue;
        // One that is not seen is behind the other, or it costs more.
        const cost = (a ? this.far(a, own) ** 2 / spread : b && this.far(own, b) < 0.8 ? 1 : 4) + (b ? this.far(b, other) ** 2 / spread + more(b) : a && this.far(other, a) < 0.8 ? 1 : 1.6);
        if (!best || cost < best.cost) best = { a, b, cost };
      }
    }
    const dt = Math.max(0.02, t - pass.last);
    pass.last = t;
    // One alone may be either of them, and two places on top of each other
    // tell no more: both go on as they went until they are seen side by side.
    const both = best.a && best.b && this.cover(best.a, best.b) < 0.5;
    pass.own = steered(pass.own, own, both ? best.a : null, t, dt);
    pass.other = steered(pass.other, other, both ? best.b : null, t, dt);
    pass.over = this.cover(pass.own, pass.other);
    pass.met = pass.met || pass.over > 0.6;
    pass.clear = pass.over < 0.02 ? pass.clear + dt : 0;
    // The one seen alone, held against where each of the two should be.
    const alone = best.a && best.b ? null : best.a || best.b;
    if (alone) {
      pass.near += this.far(alone, own) ** 2;
      pass.past += this.far(alone, other) ** 2;
    }
    const beside = best.a && !pass.met && t > pass.due; // it only came up to the thing
    const long = t - pass.from > 3;
    if (beside || pass.clear > (best.b ? dt : 0.25) || long) {
      if (!beside) {
        const a = best.a || own;
        const b = best.b || other;
        const kept = this.far(a, own) ** 2 + this.far(b, other) ** 2;
        const swapped = this.far(a, other) ** 2 + this.far(b, own) ** 2;
        if (!best.a || (swapped <= 4 * kept + 0.15 && !(long && pass.past > 4 * pass.near + 0.15))) this.unclear.push({ from: pass.began, to: this.t });
        this.vx = pass.own.vx;
        this.vy = pass.own.vy;
      }
      this.others = best.b ? [{ ...pass.other, t, way: [{ t, x: best.b.x, y: best.b.y }], looks: 5, known: true, clear: true }] : [];
      this.pass = null;
    }
    return best.a || { x: px, y: py, sure: 0, hidden: true };
  }

  // Looks all over the picture for what is not where it should be: first
  // where the thing's colors are, then with the filter at the best five of
  // those places. What was there while the thing was still seen somewhere
  // else is another one, and from then on kept in sight as such.
  sought(picture, px, py, since) {
    const eye = this.apart && this.apart.now && this.same ? this.apart : this.plain;
    const table = this.plain.colors;
    const step = Math.max(2 * picture.fx, Math.min(this.w, this.h) / 5);
    const wide = picture.w * picture.fx;
    const high = picture.h * picture.fy;
    const nx = Math.min(480, Math.floor(wide / step));
    const ny = Math.min(480, Math.floor(high / step));
    if (nx < 3 || ny < 3) return null;
    const e = this.empty ? this.empty.picture : null;
    const sums = new Float32Array((nx + 1) * (ny + 1));
    for (let j = 0; j < ny; j++) {
      const y = Math.min(picture.h - 1, (((j + 0.5) * step) / picture.fy) | 0);
      let row = 0;
      for (let i = 0; i < nx; i++) {
        const x = Math.min(picture.w - 1, (((i + 0.5) * step) / picture.fx) | 0);
        const c = (y >> 1) * (picture.w >> 1) + (x >> 1);
        const [Y, U, V] = [picture.y[y * picture.w + x], picture.u[c], picture.v[c]];
        const k = colorOf(Y, U, V);
        let p = table.thing[k] / (table.thing[k] + table.round[k] + 0.0015);
        if (eye === this.apart && p > 0.05) {
          const ex = clamp(((picture.left + (x + 0.5) * picture.fx - e.left) / e.fx) | 0, 0, e.w - 1);
          const ey = clamp(((picture.top + (y + 0.5) * picture.fy - e.top) / e.fy) | 0, 0, e.h - 1);
          const ec = (ey >> 1) * (e.w >> 1) + (ex >> 1);
          p *= differs(Y, U, V, e.y[ey * e.w + ex] * this.gain, 128 + (e.u[ec] - 128) * this.gain, 128 + (e.v[ec] - 128) * this.gain);
        }
        row += p;
        sums[(j + 1) * (nx + 1) + i + 1] = sums[j * (nx + 1) + i + 1] + row;
      }
    }
    const sum = (x0, y0, x1, y1) => sums[y1 * (nx + 1) + x1] - sums[y0 * (nx + 1) + x1] - sums[y1 * (nx + 1) + x0] + sums[y0 * (nx + 1) + x0];
    const halfW = Math.max(1, Math.round(this.w / step / 2));
    const halfH = Math.max(1, Math.round(this.h / step / 2));
    // No farther than it can have come: eight sizes a second, or a picture
    // and a fifth.
    const reach = 1.5 * this.size() + since * Math.max(8 * this.size(), 1.2 * wide);
    const score = new Float32Array(nx * ny);
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const away = Math.hypot(picture.left + (i + 1) * step - px, picture.top + (j + 1) * step - py);
        if (away > reach) continue;
        const [x0, x1, y0, y1] = [Math.max(0, i - halfW + 1), Math.min(nx, i + halfW + 1), Math.max(0, j - halfH + 1), Math.min(ny, j + halfH + 1)];
        const [X0, X1, Y0, Y1] = [Math.max(0, x0 - halfW), Math.min(nx, x1 + halfW), Math.max(0, y0 - (halfH >> 1)), Math.min(ny, y1 + (halfH >> 1))];
        const inside = sum(x0, y0, x1, y1);
        const ring = (sum(X0, Y0, X1, Y1) - inside) / Math.max(1, (X1 - X0) * (Y1 - Y0) - (x1 - x0) * (y1 - y0));
        score[j * nx + i] = (inside / (4 * halfW * halfH) - 0.5 * ring) * (1 - (0.3 * away) / reach);
      }
    }
    let best = null;
    for (let n = 0; n < 5; n++) {
      let top = 0.08;
      let at = -1;
      for (let i = 0; i < score.length; i++) if (score[i] > top) top = score[(at = i)];
      if (at < 0) break;
      const i = at % nx;
      const j = (at - i) / nx;
      for (let y = Math.max(0, j - 2 * halfH + 1); y < Math.min(ny, j + 2 * halfH); y++) score.fill(0, y * nx + Math.max(0, i - 2 * halfW + 1), y * nx + Math.min(nx, i + 2 * halfW));
      const [place] = this.places(picture, eye, picture.left + (i + 1) * step, picture.top + (j + 1) * step);
      const t = this.clock;
      const here = { t, x: place.x, y: place.y };
      const other = this.another(place);
      if (other) {
        other.way = [...other.way.slice(-20), here];
        Object.assign(other, here, speed(other.way, t));
        continue;
      }
      this.standing(picture, place);
      const was = place.sure > ALIKE && t - this.last.t < 0.5 && this.before(place);
      if (was) {
        this.others.push({ ...here, vx: 0, vy: 0, way: [{ t: this.last.t, x: was.x, y: was.y }, here], most: place.sure, looks: 5, known: true, clear: true });
        continue;
      }
      if (!best || place.sure > best.sure) best = place;
    }
    return best;
  }
}

// The same picture in a buffer of its own.
const copied = ({ y, w, h, left, top, fx, fy }) => pictureOf(new Uint8Array(y.buffer, y.byteOffset, w * h * 1.5).slice(), w, h, { left, top, fx, fy });

// Where something is at t when it goes on as it went.
const ahead = (q, t) => ({ ...q, t, x: q.x + q.vx * (t - q.t), y: q.y + q.vy * (t - q.t) });

// Its speed over the last 0.4 s of its way. One from a few looks close
// together is mostly the error of those looks, and counts for less: an error
// of a twentieth of the size is held against speeds of a size a second.
const FEW = 0.05 ** 2;
function speed(way, t) {
  const last = way.filter((q) => q.t > t - 0.4);
  if (last.length < 3) return { vx: 0, vy: 0 };
  const [mt, mx, my] = [mean(last.map((q) => q.t)), mean(last.map((q) => q.x)), mean(last.map((q) => q.y))];
  const sum = last.reduce((a, q) => a + (q.t - mt) ** 2, FEW);
  return { vx: last.reduce((a, q) => a + (q.t - mt) * (q.x - mx), 0) / sum, vy: last.reduce((a, q) => a + (q.t - mt) * (q.y - my), 0) / sum };
}

// Goes on to where it should be, half the way over to where it was seen.
function steered(q, at, place, t, dt) {
  if (!place) return { ...q, t, x: at.x, y: at.y };
  const [dx, dy] = [place.x - at.x, place.y - at.y];
  return { ...q, t, x: at.x + dx / 2, y: at.y + dy / 2, vx: q.vx + (0.12 * dx) / dt, vy: q.vy + (0.12 * dy) / dt };
}

// ─── a way through the shot ────────────────────────────────────────────────

// What a second look at the thing needs of a picture, by itself: a square a
// little wider than the one it is looked for in, no finer than that takes.
function cutOf(picture, x, y, side) {
  let p = picture;
  for (let level = 0; side / P > 1.5 * p.fx; level++) {
    const smaller = halved(p, x, y, 1.6 * side, level);
    if (!smaller) break;
    p = smaller;
  }
  const from = (middle, first, f, n) => clamp(2 * Math.floor((middle - 0.8 * side - first) / f / 2), 0, n - 8);
  const to = (middle, first, f, n, least) => clamp(2 * Math.ceil((middle + 0.8 * side - first) / f / 2), least + 8, n);
  const x0 = from(x, p.left, p.fx, p.w);
  const y0 = from(y, p.top, p.fy, p.h);
  const w = to(x, p.left, p.fx, p.w, x0) - x0;
  const h = to(y, p.top, p.fy, p.h, y0) - y0;
  const out = pictureOf(new Uint8Array(w * h * 1.5), w, h, { left: p.left + x0 * p.fx, top: p.top + y0 * p.fy, fx: p.fx, fy: p.fy });
  for (let j = 0; j < h; j++) out.y.set(p.y.subarray((y0 + j) * p.w + x0, (y0 + j) * p.w + x0 + w), j * w);
  for (const plane of ["u", "v"]) for (let j = 0; j < h / 2; j++) out[plane].set(p[plane].subarray(((y0 / 2 + j) * p.w) / 2 + x0 / 2, ((y0 / 2 + j) * p.w) / 2 + x0 / 2 + w / 2), (j * w) / 2);
  out.light = picture.light;
  return out;
}

// How far apart the middles of two boxes are, in sizes of the first.
const apartBy = (a, b) => Math.hypot(a[0] + a[2] - b[0] - b[2], a[1] + a[3] - b[1] - b[3]) / 2 / Math.max(1, Math.sqrt((a[2] - a[0]) * (a[3] - a[1])));

// The second follower goes back over at most and at least so many seconds at
// once: a short piece is easier, and tells less. It has come home when it
// ends within so many sizes of the thing from where the first one was, over
// the piece's first quarter of a second.
const PIECE = 5;
const SHORT = 1.25;
const HOME = 0.25;
const DOOR = 0.25;
// Two are together up to so many sizes, and clear of each other from more on.
// What looks less than half as much like the thing as the thing itself does
// is another one.
const TOGETHER = 0.35;
const CLEAR = 0.6;
const UNLIKE = 0.5;

// One thing's way from the look it was pointed at in, forwards or back in
// time. `steps` are its looks in the order they are gone through: { n, t,
// box, sure, seen, alone, picture }, n the look's number in the shot; the
// picture is kept until the second follower has been over it. From step `parted` on
// it is not sure that this is still the thing. `whole` is the video's picture
// as wholeOf() gives it, and `area` what of it is within its black bars.
class Way {
  constructor(box, empty, whole, area) {
    this.start = box;
    this.whole = whole;
    this.area = area;
    this.empty = empty && { picture: empty.picture, times: empty.times, spots: [] };
    this.follower = null;
    this.steps = [];
    this.from = 0; // where the next piece starts
    this.past = 0; // the look it has to come from beyond
    this.reach = PIECE; // how many seconds it may have
    this.fresh = false; // whether that is just after the thing was found again
    this.parted = -1;
  }
  since(i, k) {
    return Math.abs(this.steps[i].t - this.steps[k].t);
  }
  // Where it is now, and the side of the square it is looked for in.
  box() {
    return this.follower ? this.follower.box() : this.start;
  }
  side() {
    const [x1, y1, x2, y2] = this.box();
    return sideOf(x2 - x1, y2 - y1);
  }

  look(picture, n, t) {
    let r = { box: this.start, sure: 1, seen: true, alone: true };
    if (this.follower) r = this.follower.look(picture, t);
    else this.follower = new Follower(picture, this.start, t, this.empty, this.area);
    const { x, y, lost } = this.follower;
    this.steps.push({ n, t, ...r, picture: this.parted < 0 && lost <= GONE ? cutOf(picture, x, y, this.follower.side()) : null });
  }

  // Sends the second follower from step q back to step p, and tells where it
  // was at each, null where it saw nothing, how far that is from the first,
  // how much what the first one has there looks like what this one has, over
  // the first looks they are clear of each other in, whether it came home,
  // and whether it was sure of what it saw at the end, there or somewhere
  // else.
  async back(p, q) {
    const { steps } = this;
    const second = new Follower(steps[q].picture, steps[q].box, steps[q].t, this.empty, this.area);
    const off = new Array(q - p + 1).fill(0);
    const sure = new Array(q - p + 1).fill(1);
    const boxes = new Array(q - p + 1).fill(null);
    boxes[q - p] = steps[q].box;
    const alike = []; // how much what the first one has there looks like it
    for (let i = q - 1; i >= p; i--) {
      // It is on something else, and that is out of sight here.
      if (steps[i].seen && sure[i + 1 - p] > SURE && this.pastCut(steps[i].picture, second)) return { q, off: off.fill(Infinity, 0, i - p + 1), boxes, alike, home: false, firm: true };
      const r = second.look(steps[i].picture, steps[i].t);
      off[i - p] = apartBy(steps[i].box, r.box);
      sure[i - p] = r.seen ? r.sure : 0;
      if (r.seen) boxes[i - p] = r.box;
      if (r.seen && steps[i].seen && off[i - p] > CLEAR && alike.length < 5) {
        const [x1, y1, x2, y2] = steps[i].box;
        alike.push(second.likeness(steps[i].picture, { x: (x1 + x2) / 2, y: (y1 + y2) / 2 }));
      }
      if ((q - i) % 8 === 0) await turn();
    }
    const door = (list) => middleValue(list.filter((_, k) => this.since(p, p + k) <= DOOR));
    return { q, off, boxes, alike, home: door(off) <= HOME, firm: door(sure) > SURE };
  }

  // Whether where a follower was last is past the edge of a cut-out, and the
  // video's picture goes on there.
  pastCut({ left, top, w, h, fx, fy }, { x, y }) {
    return (left > 0 && x < left) || (top > 0 && y < top) || (left + w * fx < this.whole.w - 1 && x > left + w * fx) || (top + h * fy < this.whole.h - 1 && y > top + h * fy);
  }

  // Judges what was gone through since the last time, a piece at a time, and
  // leaves the last piece for the next time while more of it may come: `done`
  // says that the way ends here.
  async judge(done) {
    const { steps } = this;
    while (this.parted < 0) {
      let p = this.from;
      for (; p < steps.length && !steps[p].seen; p++) this.fresh = true;
      if (p === steps.length) break;
      // As far as it was seen, but for a moment missed.
      let end = p;
      let next = p + 1;
      for (; next < steps.length && (steps[next].seen || this.since(next, end) <= GONE); next++) if (steps[next].seen) end = next;
      const last = next === steps.length;
      if (last && !done && this.since(p, end) < this.reach) break;
      if (this.fresh && this.since(p, end) < DOOR && !(last && !done)) {
        // Found for a moment only.
        for (let i = p; i <= end; i++) steps[i].seen = false;
        this.from = end + 1;
        continue;
      }
      const { q, home, off, boxes, firm, seam } = await this.piece(p, end);
      this.past = 0;
      if (home) {
        this.differ(p, off, boxes);
        this.fresh = false;
        this.from = q === end && !(last && !done) ? end + 1 : this.before(q, p);
        if (seam >= p && seam < this.from) {
          this.from = seam;
          this.past = q;
          this.reach = Math.max(this.reach, this.since(seam, q) + SHORT);
        }
      } else {
        // From the end on back, as long as the two still agreed.
        let k = off.length - 1;
        while (k && (off[k - 1] <= HOME || !steps[p + k - 1].seen)) k--;
        if (this.fresh) {
          // Something else was found first, if this is the thing at all.
          while (k < off.length - 1 && this.since(p, p + k) <= DOOR) k++;
          this.from = p + Math.max(1, k);
          for (let i = p; i < this.from; i++) steps[i].seen = false;
        } else if (q === end && !last) {
          // It was about to be lost.
          for (let i = p + k; i <= end; i++) steps[i].seen = false;
          this.from = end + 1;
        } else if (firm) this.parted = p + k;
        else {
          // The second follower lost sight of it, which says nothing of the
          // first.
          for (let i = p + 1; i <= q; i++) steps[i].weak = true;
          this.from = q === end ? end + 1 : q;
        }
      }
      // The pictures up to where the next piece starts are needed no more.
      for (let k = p; k < Math.min(this.from, steps.length); k++) steps[k].picture = null;
    }
    // After two alike passed each other and it was not clear which was which.
    const pass = this.follower && this.follower.unclear[0];
    if (pass) {
      const k = steps.findIndex((q) => Math.abs(q.t - steps[0].t) >= Math.abs(pass.from - steps[0].t) - 1e-6);
      if (this.parted < 0 || k < this.parted) this.parted = k;
    }
    if (this.parted >= 0) for (const q of steps) q.picture = null;
  }

  // The piece that starts at step p of a stretch that goes on to `end`: what
  // back() says of it, q its last step. That is the stretch's end, or the
  // look it was surest at in the second half of what it may have, and the
  // piece is made shorter until the second follower comes home from there.
  // Where it never does, `firm` says whether it was sure of something else
  // in any of those tries; where it does, `seam` is what seam() says.
  async piece(p, end) {
    const { steps, past } = this;
    const tries = [];
    let to = end;
    for (let reach = this.reach; ; reach /= 2) {
      while (to > p + 1 && this.since(p, to) > reach) to--;
      if (tries.length && past && this.since(p, to) < this.since(p, past) + DOOR) break;
      let q = to;
      for (let k = to; k > Math.max(p, past) && this.since(k, to) < 0.5 * this.since(p, to); k--) if (steps[k].seen && (!steps[q].seen || steps[k].sure > steps[q].sure)) q = k;
      tries.push(await this.back(p, to === end ? end : q));
      if (!tries[tries.length - 1].home && to === end && this.since(p, q) > DOOR && q !== end) {
        const other = await this.back(p, q);
        if (other.home) tries.push(other);
      }
      const { home } = tries[tries.length - 1];
      this.reach = Math.min(PIECE, home ? 2 * reach : Math.max(SHORT, reach / 2));
      if (home || reach <= SHORT || this.since(p, to) <= SHORT) break;
    }
    const gone = tries.pop();
    return { ...gone, firm: gone.firm || tries.some((q) => q.firm), seam: gone.home ? this.seam(p, gone, tries) : -1 };
  }

  // Where the two followers were clear of each other on the way of a piece
  // from step p on that came home, one of them was wrong, from where they
  // parted to where they met again. When the second one saw nothing for most
  // of that, it had only lost sight of the thing.
  differ(p, off, boxes) {
    let together = 0;
    for (let i = 1; i < off.length; i++) {
      if (!boxes[i] || off[i] > TOGETHER) continue;
      const apart = off.slice(together + 1, i).filter((_, k) => boxes[together + 1 + k]);
      if (2 * apart.length > i - together - 1 && Math.max(...apart) > CLEAR) for (let k = together + 1; k < i; k++) this.steps[p + k].weak = true;
      together = i;
    }
  }

  // Where the next piece has to start after one that came home when longer
  // tries had not. Such a try left the way for something else, or had been on
  // that all along: when it looks another one than what the first follower
  // has there, that says something. Where it was only a moment before the
  // piece ended, the two may have been over each other at that end, and the
  // piece tells nothing of who went on from there. Then the next one starts
  // where they were clear of each other yet, for a quarter of a second, and
  // has to come from beyond that end. -1 when it need not.
  seam(p, { q, off, boxes }, tries) {
    let from = -1;
    for (const other of tries) {
      if (!other.alike.length || mean(other.alike) > UNLIKE) continue;
      const apart = (i) => (boxes[i] && other.boxes[i] ? apartBy(boxes[i], other.boxes[i]) : null);
      let together = q - p;
      let i = together;
      for (; i > 0 && !(apart(i) > CLEAR); i--) if (apart(i) !== null && apart(i) <= HOME) together = i;
      if (this.since(p + together, q) > 2 * this.since(p + i, p + together) + DOOR) continue;
      let clear = i;
      for (; i > 0; i--) {
        if (!(apart(i) > CLEAR && off[i] <= HOME && this.steps[p + i].seen)) clear = i - 1;
        else if (this.since(p + i, p + clear) >= DOOR) break;
      }
      if (from < 0 || p + i < from) from = p + i;
    }
    return from;
  }

  // Where the piece after one that ended at step k starts: a moment earlier,
  // so that nothing can change over between the two.
  before(k, p) {
    let from = k;
    for (let i = k - 1; i > p && this.since(i, k) <= DOOR; i--) if (this.steps[i].seen) from = i;
    return from;
  }
}

// ─── one shot ──────────────────────────────────────────────────────────────

// How often a second the thing is looked for, for so many seconds of shots
// with points in them: at every frame up to 30, fewer from 200 seconds on, so
// that a long video takes no more than about 6,000 looks each way, and never
// fewer than 10.
const looksFor = (seconds, fps) => Math.min(fps, 30, Math.max(10, 6000 / seconds));

// One reading forwards is of this many seconds, and one back in time of as
// many as the pictures kept for it may take.
const READING = 10;
const HELD_BYTES = 96 * 2 ** 20;

// One pixel is read for so many of the video's, by the square the thing is
// looked for in, which is to stay about as fine as it is seen.
const scaleFor = (side) => [4, 2].find((k) => side / k >= 0.94 * P) || 1;

// The looks of a shot: { t, frame }, frame counted in the video's times. One
// is the first frame after its turn has come, and there is one at the
// shot's first and last frame and at each second of `also`.
function looksOf(times, first, last, rate, fps, also) {
  const slack = 0.4 / fps;
  const must = new Set([first, last, ...also.map((at) => frameAt(times, first, last, at))]);
  const looks = [];
  let due = times[first];
  for (let frame = first; frame <= last; frame++) {
    const t = times[frame];
    if (t + slack < due && !must.has(frame)) continue;
    looks.push({ t, frame });
    while (due <= t + slack) due += 1 / rate;
  }
  return looks;
}

// The first frame at or after a second, or the last there is.
function frameAt(times, first, last, at) {
  let frame = first;
  while (frame < last && times[frame] < at - 1e-4) frame++;
  return frame;
}

// Reads the pictures of looks a to b, a the earlier, and gives each to
// take(picture, n, bytes); the bytes are used again for the one after the
// next. The frames have to be those that were listed.
async function read(scene, looks, a, b, { part, k }, take) {
  const { times, shot, info } = scene;
  const size = sizeAt(part, k);
  const [first, last] = [looks[a].frame, looks[b].frame];
  // Half way between one frame and the one before it.
  const before = (i) => (i <= 0 ? Math.max(times[0] - 0.01, shot.start - early(info)) : i >= times.length ? Math.min(times[times.length - 1] + 1, shot.end - early(info)) : (times[i - 1] + times[i]) / 2);
  let n = a;
  const seconds = await readFrames(scene, { from: before(first), to: before(last + 1), part, k }, (bytes, i) => {
    if (n > b || first + i !== looks[n].frame) return false;
    take(placed(bytes, part, size), n++, bytes);
    return true;
  });
  if (seconds.length !== last - first + 1 || seconds.some((t, i) => Math.abs(t - times[first + i]) > 0.01)) throw Object.assign(new Error(`${scene.name} does not give the frames it lists from ${looks[a].t.toFixed(2)} to ${looks[b].t.toFixed(2)} s: it is cut short or damaged there, or was changed during the run`), { uneven: true });
}

// Follows from look a on to look b, a reading at a time.
async function forwards(scene, looks, way, a, b, point) {
  for (let n = a; n <= b; ) {
    let to = n;
    while (to < b && looks[to + 1].t - looks[n].t <= READING) to++;
    await read(scene, looks, n, to, { part: wholeOf(scene.info), k: scaleFor(way.side()) }, (picture, i) => way.look(picture, i, looks[i].t));
    await way.judge(to === b);
    if (scene.log && n > a) scene.log(`Shot ${scene.shot.n}: focus ${point} is followed up to ${looks[to].t.toFixed(1)} s`);
    n = to + 1;
  }
  return way;
}

// The part of a large picture that is read to go back in time, round where
// the thing is: 1,024 pixels each way at the scale it is read at.
function partRound({ video: { displayWidth: W, displayHeight: H } }, [x1, y1, x2, y2], k) {
  const along = (middle, whole) => {
    const long = Math.min(1024 * k, whole);
    return [2 * Math.round(clamp(middle - long / 2, 0, whole - long) / 2), long];
  };
  const [x, w] = along((x1 + x2) / 2, W);
  const [y, h] = along((y1 + y2) / 2, H);
  return { x, y, w, h };
}
// Whether what it is looked for in goes past that part, and not past the
// picture as well.
function pastPart(way, part, { video }) {
  const [x1, y1, x2, y2] = way.box();
  const [x, y, half] = [(x1 + x2) / 2, (y1 + y2) / 2, way.side() * 0.6];
  return (part.x > 0 && x - half < part.x) || (part.y > 0 && y - half < part.y) || (part.x + part.w < video.displayWidth && x + half > part.x + part.w) || (part.y + part.h < video.displayHeight && y + half > part.y + part.h);
}

// Follows from look a back to look b, the earlier. Pictures come only
// forwards, so those of a stretch are kept and gone through from the last
// one on. The first stretch is short when the way may meet another one:
// `met` is asked after each, and ends it.
async function backwards(scene, looks, way, a, b, met = null) {
  let span = met ? 1 : 4;
  for (let n = a; n >= b; span *= 2) {
    const k = scaleFor(way.side());
    const part = partRound(scene.info, way.box(), k);
    const size = sizeAt(part, k);
    const most = Math.max(2, Math.floor(HELD_BYTES / (size.w * size.h * 1.5)));
    let from = n;
    while (from > b && n - from + 1 < most && looks[n].t - looks[from - 1].t <= span) from--;
    const held = [];
    await read(scene, looks, from, n, { part, k }, (picture, i, bytes) => held.push(placed(Uint8Array.from(bytes), part, size)));
    while (n >= from) {
      way.look(held.pop(), n, looks[n].t);
      if (n % 8 === 0) await turn();
      n--;
      if (pastPart(way, part, scene.info)) break;
    }
    if (met && (await met())) return way;
    await way.judge(n < b);
    if (met && way.parted >= 0) return way;
  }
  return way;
}

// Where the way back from a later point met the way of the one before it, on
// looks both were sure of: the steps of the way back from the last one they
// were together at to the one half a second before that. null when they have
// not met, or not for that long.
function meeting(back, there) {
  let from = -1;
  for (let i = 0; i < back.steps.length; i++) {
    const { n, box, seen } = back.steps[i];
    const q = n - there.steps[0].n;
    if (q < 0) break;
    const other = there.steps[q];
    if (!seen || !other.seen || (there.parted >= 0 && q >= there.parted) || apartBy(other.box, box) > TOGETHER) {
      from = -1;
      continue;
    }
    if (from < 0) from = i;
    if (q === 0 || back.since(from, i) >= 0.5) return { from, to: i };
  }
  return null;
}

// Where the thing is at a point that gives no size: the part of the picture
// that stands out there, where the camera stands still and the thing moves
// in the shot, or else a square. The point is the middle of the thing, so a
// part that goes on more than twice as far to one side of it as to the
// other holds something else there, and only as much of it counts as lies
// evenly round the point.
const GUESS = 0.12;
function evenly(a, b, middle) {
  const half = Math.min(middle - a, b - middle);
  return half < (b - a) / 3 && half > (b - a) / 10 ? [middle - half, middle + half] : [a, b];
}
async function outlineOf(scene, p, empty) {
  const { picture } = scene;
  const short = Math.min(picture.w, picture.h);
  if (p.w !== null && p.h !== null) return { point: p.i, box: clipped([p.x - p.w / 2, p.y - p.h / 2, p.x + p.w / 2, p.y + p.h / 2], picture), how: "given" };
  if (empty && empty.still) {
    // How far the point is outside of a part's bounds.
    const past = ([x1, y1, x2, y2]) => Math.hypot(Math.max(0, x1 - p.x, p.x - x2), Math.max(0, y1 - p.y, p.y - y2));
    const near = (await partsAt(scene, p.at, empty, 0.00005)).filter(({ box }) => past(box) <= 0.02 * short);
    if (near.length) {
      const [x1, y1, x2, y2] = near.sort((a, b) => past(a.box) - past(b.box) || a.n - b.n)[0].box;
      const [across, down] = [evenly(x1, x2, p.x), evenly(y1, y2, p.y)];
      return { point: p.i, box: [across[0], down[0], across[1], down[1]], how: "moves" };
    }
  }
  const half = (GUESS * short) / 2;
  return { point: p.i, box: clipped([p.x - half, p.y - half, p.x + half, p.y + half], picture), how: "guess" };
}

// A box at each look of a way: { n, box, sure }. Between two looks it was
// seen at, the way from the one to the other; after the last, where that was.
function laid({ steps, parted }) {
  const out = [];
  for (let i = 0, a = 0; i < steps.length; i++) {
    if (steps[i].seen) {
      a = i;
      out.push({ n: steps[i].n, box: steps[i].box, sure: !steps[i].weak && (parted < 0 || i < parted) });
      continue;
    }
    let b = i;
    while (b < steps.length && !steps[b].seen) b++;
    for (; i < b; i++) {
      const share = b < steps.length ? (steps[i].t - steps[a].t) / (steps[b].t - steps[a].t) : 0;
      out.push({ n: steps[i].n, box: steps[a].box.map((v, j) => v + (share ? share * (steps[b].box[j] - v) : 0)), sure: false });
    }
    i--;
  }
  return out;
}

// What the way cannot vouch for: { from, to, why } in seconds, to null when
// that is for the rest of the way. After it parted what it followed since can
// be lost as well, which is told beside that.
function doubtsOf({ steps, parted }, picture) {
  const doubts = [];
  const atEdge = ([x1, y1, x2, y2]) => x1 < picture.x + 0.05 * (x2 - x1) || y1 < picture.y + 0.05 * (y2 - y1) || x2 > picture.x + picture.w - 0.05 * (x2 - x1) || y2 > picture.y + picture.h - 0.05 * (y2 - y1);
  const gaps = (from, end) => {
    for (let i = from + 1, a = from; i <= end; i++) {
      const sure = i < end && steps[i].seen && !steps[i].weak;
      if (i < end && !sure) continue;
      const to = i < steps.length ? steps[i].t : null;
      if (i > a + 1 && Math.abs(steps[Math.min(i, steps.length - 1)].t - steps[a].t) > GONE) doubts.push({ from: steps[a].t, to, why: atEdge(steps[a].box) ? "gone" : "lost" });
      a = i;
    }
  };
  if (parted < 0) gaps(0, steps.length);
  else {
    gaps(0, parted);
    doubts.push({ from: steps[parted].t, to: null, why: "parted", clear: clearOf(steps, parted, picture) });
    gaps(parted, steps.length);
  }
  return doubts;
}

// The second at which the thing stands clear again of the one it was beside
// when the way parted, all of it in the picture: where a point tells one
// from the other. null when that one was not seen there, or not left behind.
const MEETS = 1;
function clearOf(steps, parted, picture) {
  const from = steps[parted].t;
  const beside = steps.findIndex((q, i) => i >= parted && !q.alone);
  if (beside < 0 || Math.abs(steps[beside].t - from) > MEETS) return null;
  const clear = steps.find((q, i) => i > beside && q.alone && q.seen && shareIn(q.box, picture) > 0.98);
  return clear ? clear.t : null;
}

// Follows the points of one shot, by second, where the times of its frames
// are known.
async function followed(scene, points) {
  const { info, shot, picture, times, rate } = scene;
  const { first, last } = framesOf(scene);
  if (last < first) throw new Error(`No frame of ${scene.name} is shown between ${shot.start.toFixed(2)} and ${shot.end.toFixed(2)} s`);
  const looks = looksOf(times, first, last, rate, fpsOf(info), points.map((p) => p.at));
  const own = points.map((p) => {
    const frame = frameAt(times, first, last, p.at);
    return looks.findIndex((look) => look.frame === frame);
  });
  const any = points.some((p) => !p.hold);
  const empty = any ? await emptyPicture(scene) : null;
  const outlines = [];
  for (const p of points) outlines.push(p.hold ? { point: p.i, box: clipped([p.x - (p.w || 0) / 2, p.y - (p.h || 0) / 2, p.x + (p.w || 0) / 2, p.y + (p.h || 0) / 2], picture), how: "given" } : await outlineOf(scene, p, empty));

  // On from each point to the next, and back from it: from the first one to
  // the shot's start, from the others until they meet the one before.
  const still = empty && empty.still ? empty : null;
  const ways = [];
  for (const [k, p] of points.entries()) ways.push(p.hold ? null : await forwards(scene, looks, new Way(outlines[k].box, still, wholeOf(info), picture), own[k], k + 1 < points.length ? own[k + 1] : looks.length - 1, p.i));
  const backs = [];
  const joins = [];
  const starts = [0]; // the look each point takes over at
  for (const [k, p] of points.entries()) {
    const before = k && ways[k - 1];
    if (k) {
      joins.push({ point: p.i, how: "moved", at: p.at });
      starts.push(own[k]);
    }
    backs.push(null);
    if (p.hold || (k && !before)) continue;
    const way = new Way(outlines[k].box, still, wholeOf(info), picture);
    if (!k) {
      if (own[0]) backs[0] = await backwards(scene, looks, way, own[0], 0);
      continue;
    }
    let where = null;
    const met = async () => {
      where = meeting(way, before);
      if (!where) return false;
      way.steps.length = where.to + 1;
      await way.judge(true);
      return true;
    };
    await backwards(scene, looks, way, own[k], own[k - 1], met);
    if (!where || way.parted >= 0) continue;
    backs[k] = way;
    joins[k - 1] = { point: p.i, how: "met", at: way.steps[where.from].t };
    starts[k] = way.steps[where.from].n;
    // Over the half second they were together the one goes over into the
    // other.
    const [a, b] = [way.steps[where.to].t, way.steps[where.from].t];
    for (let i = where.from + 1; i <= where.to; i++) {
      const { n, t, box } = way.steps[i];
      const there = before.steps[n - before.steps[0].n];
      const share = b > a ? (t - a) / (b - a) : 1;
      there.box = there.box.map((v, j) => v + share * (box[j] - v));
    }
  }

  // Where next to nothing of the box is in the picture, nothing was seen
  // there, though what was near the edge still went along as it should.
  for (const way of [...ways, ...backs]) if (way) for (const step of way.steps) if (shareIn(step.box, picture) < IN_LEAST) step.weak = true;

  const out = [];
  const doubts = [];
  for (const [k, p] of points.entries()) {
    const [from, to] = [starts[k], k + 1 < points.length ? starts[k + 1] - 1 : looks.length - 1];
    if (p.hold) {
      for (let n = from; n <= to; n++) out.push({ t: looks[n].t, box: outlines[k].box, point: p.i, state: "held" });
      continue;
    }
    const at = new Map([...(backs[k] ? laid(backs[k]) : []), ...laid(ways[k])].map((q) => [q.n, q]));
    for (let n = from; n <= to; n++) out.push({ t: looks[n].t, box: clipped(at.get(n).box, picture), point: p.i, state: at.get(n).sure ? "sure" : "unsure" });
    const [since, until] = [k ? joins[k - 1].at : shot.start, k + 1 < points.length ? joins[k].at : shot.end];
    const told = [...(backs[k] ? doubtsOf(backs[k], picture).map((d) => ({ ...d, from: d.to === null ? since : d.to, to: d.from })) : []), ...doubtsOf(ways[k], picture).map((d) => ({ ...d, to: d.to === null ? until : d.to }))];
    for (const { from: a, to: b, why, clear } of told) {
      const [from, to] = [Math.max(a, since), Math.min(b, until)];
      if (to > from) doubts.push({ from, to, point: p.i, why, ...(why === "parted" ? { clear: clear > from && clear < to ? clear : null } : {}) });
    }
  }
  return { still: empty && empty.still, outlines, looks: spaced(out, rate), joins, doubts: doubts.sort((a, b) => a.from - b.from) };
}

// Follows the points of one shot. What goes in and what comes out is at the
// head of focus.js. Where nobody could list the times of the frames, or the
// video gives other frames than were listed, they are read from the video
// itself first; one that ends more than a second before its list does was
// cut short, and that is said. Points that are held need no frame.
async function follow(scene, points) {
  const { info, shot } = scene;
  const list = [...points].sort((a, b) => a.at - b.at);
  const own = () => readFrames(scene, { from: shot.start - early(info), to: shot.end - early(info) });
  if (!scene.times) {
    const fps = fpsOf(info);
    const held = list.every((p) => p.hold);
    return followed({ ...scene, times: held ? Float64Array.from({ length: Math.max(1, Math.ceil((shot.end - shot.start) * fps)) }, (_, i) => shot.start + i / fps) : await own() }, list);
  }
  try {
    return await followed(scene, list);
  } catch (err) {
    if (!err.uneven) throw err;
    const times = await own();
    if (!times.length || times[times.length - 1] < scene.times[framesOf(scene).last] - 1) throw err;
    return followed({ ...scene, times }, list);
  }
}

// The same look again where the video shows one frame for long, so that no
// two are more than two turns of the rate apart.
function spaced(looks, rate) {
  const out = [];
  for (const look of looks) {
    const before = out[out.length - 1];
    if (before && look.t - before.t > 2 / rate) for (let t = before.t + 1 / rate; t < look.t - 0.5 / rate; t += 1 / rate) out.push({ ...before, t });
    out.push(look);
  }
  return out;
}

module.exports = { looksFor, follow };
