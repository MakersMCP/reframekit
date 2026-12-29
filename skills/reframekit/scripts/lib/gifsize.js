"use strict";

// The file of a GIF, written and read, and how large it is drawn.
//
// A GIF as wide and as smooth as its size in bytes takes. What a recording
// weighs as a GIF is told by nothing but drawing it: a second of typing takes a
// hundredth of what a second of a changing page does. So it is drawn small
// first, with all its frames, and that drawing gives the step to begin with and
// what each moment weighs. The GIF itself is held to its size while it is drawn,
// by how far the edges of its letters may be off, and is drawn again only where
// that is not enough.

const fs = require("node:fs");
const { Ground, Survey, Coder } = require("./gif");

// ─── how wide and how smooth ───────────────────────────────────────────────

// How long a frame stands, in hundredths of a second, as GIF counts, and the
// widths it is drawn at from the widest down. A README shows a picture at up to
// about 850 pixels, a screen of fine pixels has twice as many, and a phone's
// recording is shown some 320 wide. So a GIF loses the frames nobody misses
// first, then the pixels only a fine screen has, then both in turn. The steps
// over 25 frames a second are for a run that asks for them.
const WIDE = [[2, 1700, 1700], [3, 1700, 1700], [4, 1700, 1700], [5, 1700, 1700], [6, 1700, 1500], [7, 1500, 1250], [8, 1250, 1000], [9, 1000, 900], [10, 900, 700], [12, 700, 480], [16, 480, 360], [20, 360, 240]];
const TALL = [[2, 640, 640], [3, 640, 640], [4, 640, 600], [5, 600, 580], [6, 580, 520], [7, 520, 460], [8, 460, 420], [9, 420, 400], [10, 400, 320], [12, 320, 280], [16, 280, 240], [20, 240, 200]];
const HIGHEST = 1386;
const even = (x) => 2 * Math.round(x / 2);
// The width drawn for one of a step, which ends at the picture's own: an even
// number, but for that one.
const widthOf = (width, own) => (width > own - 1 ? Math.round(own) : even(width));

// The steps for a picture of this shape: [{ delay, most, least }], widths no
// larger than its own, `fastest` the shortest a frame may stand.
const FASTEST = 4;
const SLOWEST = 20;
function stepsFor({ width, height, fastest = FASTEST }) {
  const tall = height > 1.2 * width;
  const own = Math.min(width, (HIGHEST * width) / height, tall ? 640 : 1700);
  const steps = (tall ? TALL : WIDE).filter(([delay]) => delay >= fastest).map(([delay, most, least]) => ({ delay, most: Math.min(own, most), least: Math.min(own, least) }));
  steps[0].most = own;
  return steps;
}

// ─── what it weighs ────────────────────────────────────────────────────────

// Twice the width takes about 2.8 times the bytes and twice the frames 1.5
// times, measured on five recordings: 1.40 to 1.62 and 0.43 to 0.82.
const BY_WIDTH = 1.5;
const BY_RATE = 0.6;
const weighs = (width, delay) => width ** BY_WIDTH * (100 / delay) ** BY_RATE;

// Frames a second, as GIF's hundredths give them.
const rateText = (delay) => String(Math.round(1000 / delay) / 10);

// What a GIF comes to at each loss, against the one at USUAL.
const USUAL = 14;
const LEAST_LOSS = 5;
const MOST_LOSS = 24;
const BY_LOSS = [[5, 1.258], [8, 1.14], [11, 1.075], [14, 1], [18, 0.935], [24, 0.871]];
function byLoss(lossy) {
  const k = Math.max(1, BY_LOSS.findIndex(([l]) => l >= lossy));
  const [[a, x], [b, y]] = [BY_LOSS[k - 1], BY_LOSS[k]];
  return x + ((y - x) * (lossy - a)) / (b - a);
}
function lossFor(share) {
  if (share >= BY_LOSS[0][1]) return LEAST_LOSS;
  for (let k = 1; k < BY_LOSS.length; k++) {
    const [[a, x], [b, y]] = [BY_LOSS[k - 1], BY_LOSS[k]];
    if (share >= y) return a + ((b - a) * (x - share)) / (x - y);
  }
  return MOST_LOSS;
}

// The widest and smoothest step whose GIF comes to `room` bytes, `unit` what
// weighs() has to be taken times for this recording.
function stepAt(steps, unit, room) {
  const own = steps[0].most;
  for (const { delay, most, least } of steps) {
    if (unit * weighs(most, delay) <= room) return { delay, width: widthOf(most, own) };
    const width = (room / (unit * (100 / delay) ** BY_RATE)) ** (1 / BY_WIDTH);
    if (width >= least) return { delay, width: widthOf(width, own) };
  }
  const last = steps[steps.length - 1];
  return { delay: last.delay, width: widthOf(last.least, own), lowest: true };
}

// ─── held to its size ──────────────────────────────────────────────────────

// What is left of the size against what is left to draw. `share(t)` is the part
// of all bytes that falls before the second t, by an earlier drawing, and
// `guess` what the whole would come to at the usual loss.
const TRUST = 0.12;
// The loss moves by SLOW a second at most, and not at all while the whole would
// come within SPARE of the size, as near its end a little more or less of it is
// much of what is left; `held` keeps it where it begins.
const SLOW = 3;
const SPARE = 0.01;
// How far back "lately" goes, as a part of all: noise a lower loss lets in shows
// there first, and costs far more than byLoss() says.
const LATELY = 0.1;
class Purse {
  constructor({ room, guess, share, lossy, delay, held = false }) {
    Object.assign(this, { room, guess, share, lossy });
    this.slow = held ? 0 : (SLOW * delay) / 100;
    this.spent = 0;
    // The bytes so far as they would be at the usual loss, and the part of all
    // that they are; the same of what came lately.
    this.usual = 0;
    this.done = 0;
    this.late = { usual: guess * TRUST, done: TRUST };
  }

  // What the whole comes to at the usual loss, by now.
  get whole() {
    return (this.guess * TRUST + this.usual) / (TRUST + this.done);
  }

  // The same by what was drawn alone, for a drawing that begins from it: a guess
  // that was wrong has no say in the next one.
  get seen() {
    return this.done > 0.15 ? this.usual / this.done : this.whole;
  }

  // What it comes to if the rest is drawn at `lossy`.
  ends(lossy) {
    return this.spent + this.whole * Math.max(0, 1 - this.done) * byLoss(lossy);
  }

  took(bytes, until) {
    this.spent += bytes;
    const usual = bytes / byLoss(this.lossy);
    this.usual += usual;
    const done = Math.min(1, this.share(until));
    const fades = Math.exp((this.done - done) / LATELY);
    this.late = { usual: this.late.usual * fades + usual, done: this.late.done * fades + done - this.done };
    this.done = done;
    const left = this.whole * (1 - done);
    if (left > 0 && Math.abs(this.ends(this.lossy) - this.room) > SPARE * this.room) {
      const by = (whole) => lossFor((this.room - this.spent) / (whole * (1 - done))) - this.lossy;
      let wanted = by(this.whole);
      if (wanted < 0) wanted = Math.min(0, Math.max(wanted, by(this.late.usual / this.late.done)));
      this.lossy += Math.max(-this.slow, Math.min(this.slow, wanted));
    }
    return this.lossy;
  }
}

// ─── one drawing ───────────────────────────────────────────────────────────

// What GIF writes round the bytes of a picture: its place, how long it stands,
// and a byte before each 255.
const around = (bytes) => 19 + Math.ceil(bytes / 255) + bytes;
const HEAD = 13 + 768 + 19 + 1;

// The part drawn once at a width and a rate: { images, bytes, lossy, whole,
// list }, `list` the bytes by the second they fall in at, as [t, bytes at the
// usual loss]; or { over } or { under } as soon as its size is sure to be missed.
async function draw({ frames, width, height, delay, table, lossy, purse = null, most = Infinity, larger = false, lowest = false, log = () => {} }) {
  const coder = new Coder({ width, height, table, lossy, soft: true, wait: Math.round(50 / delay) });
  const ground = new Ground(width, height);
  const images = [];
  const list = [];
  let bytes = HEAD;
  let n = 0;
  let missed = null;
  let last = null;
  let told = 1;
  const one = (frame, then) => {
    ground.next(frame);
    const image = coder.add(ground, then);
    let took = 0;
    if (image) {
      images.push({ from: n, until: n + 1, ...image });
      took = around(image.data.length);
    } else images[images.length - 1].until = n + 1;
    bytes += took;
    list.push([(n * delay) / 100, took / byLoss(coder.lossy), coder.lossy]);
    n++;
    if (!purse) return true;
    coder.loss(purse.took(took, (n * delay) / 100));
    if (purse.done >= told / 4 && told < 4) log(`  ${25 * told++}%`);
    if (bytes > most || (!lowest && purse.done > 0.25 && purse.ends(MOST_LOSS) + HEAD > most)) missed = "over";
    else if (larger && purse.done > 0.3 && purse.done < 0.7 && purse.ends(LEAST_LOSS) < 0.8 * most) missed = "under";
    return !missed;
  };
  await frames({ width, height, delay }, (frame) => {
    const go = last ? one(last, frame) : true;
    last = frame;
    return go;
  });
  if (!missed) one(last, null);
  return { width, height, delay, images, bytes, list, frames: n, whole: purse ? purse.whole : 0, seen: purse ? purse.seen : 0, lossy: coder.lossy, ...(missed ? { missed } : {}) };
}

// The share of a drawing's bytes that falls before each second.
function sharesOf(list) {
  const all = list.reduce((sum, [, b]) => sum + b, 0) || 1;
  const times = Float64Array.from(list, ([t]) => t);
  const before = new Float64Array(list.length + 1);
  list.forEach(([, b], k) => (before[k + 1] = before[k] + b / all));
  return (t) => {
    let [a, z] = [0, times.length];
    while (a < z) {
      const m = (a + z) >> 1;
      if (times[m] < t - 1e-6) a = m + 1;
      else z = m;
    }
    return before[a];
  };
}

// ─── the search ────────────────────────────────────────────────────────────

const TRIES = 6;
// The part of the size a drawing is begun for: a small drawing tells a little
// less than a large one weighs, and one that missed by a little would miss again.
const AIM = 0.95;
const AGAIN = 0.96;
// A GIF that fits is good from GOOD of the size on. Below that one between it and
// the smallest that was too large is drawn, unless those two are NEARBY.
const GOOD = 0.9;
const NEARBY = 1.15;
// How much more a GIF weighs where weighs() says twice as much, as a power of
// two: 1 on most recordings, else what two drawings of this one showed. One that
// left room is no word on a step more than GROWS times as large.
const POWER = [0.5, 3];
const GROWS = 3;
// Where the loss begins once a drawing was too large, at least: noise takes far
// more at a low one than byLoss() says.
const CAREFUL = 12;

// Which step is drawn next, by what the ones before it came to. `steps` are those
// of stepsFor(), `most` the bytes a GIF may have, `room` what is left of them for
// its pictures, and `unit` what weighs() has to be taken times to begin with.
class Search {
  constructor({ steps, most, room, unit }) {
    // The largest that fitted and the smallest that did not, as { load, whole },
    // `load` what weighs() has for its step, and the last one. `law` tells what
    // another load comes to, by one of them.
    Object.assign(this, { steps, most, room, load: (room * AIM) / unit, law: { load: 1, whole: unit, power: 1 }, tries: [], fits: null, over: null, last: null, spared: null, best: 0 });
  }

  // The step to draw, with the loss to begin with and what it should come to, or
  // null where none is left to try.
  next() {
    const { steps, tries, spared } = this;
    if (this.ended) return null;
    const drawn = (one) => tries.some((t) => t.width === one.width && t.delay === one.delay);
    const step = tries.length < TRIES ? stepAt(steps, 1, this.load) : null;
    if (step && !drawn(step)) return this.begin(step);
    if (this.best) return null;
    // Nothing fits yet, and nothing is refused for a size nobody tried: the one
    // given up for the room it left is drawn to its end, else the lowest there is,
    // at last with all the loss there is.
    this.spared = null;
    if (spared) return this.begin(spared);
    const lowest = stepAt(steps, 1, 0);
    if (!drawn(lowest)) return this.begin(lowest);
    return this.now.held ? null : (this.now = { ...this.begin(lowest), lossy: MOST_LOSS, held: true });
  }

  begin({ width, delay, lowest = false }) {
    const { steps, law, tries } = this;
    const guess = law.whole * (weighs(width, delay) / law.load) ** law.power;
    const top = width === widthOf(steps[0].most, steps[0].most) && delay === steps[0].delay;
    this.now = { width, delay, lowest, top, guess, lossy: Math.max(this.over ? CAREFUL : 0, lossFor(this.room / guess)), larger: !top && tries.length < 2 && !this.fits };
    return this.now;
  }

  // What it came to: `bytes`, `whole` what all of it comes to at the usual loss,
  // and `missed` where it was given up. Answers whether it fits.
  took({ bytes, whole, missed = null }) {
    const { now, room, most, tries } = this;
    const large = missed === "over" || bytes > most;
    tries.push({ width: now.width, delay: now.delay, guess: Math.round(now.guess), bytes, whole: Math.round(whole), missed, over: large, from: now.lossy });
    const fit = !large && !missed;
    if (fit) this.best = Math.max(this.best, bytes);
    if (missed === "under") this.spared = now;
    // One given up as too large is over its size with all the loss there is.
    const here = { load: weighs(now.width, now.delay), whole: missed === "over" ? Math.max(whole, most / byLoss(MOST_LOSS)) : whole };
    if (large) this.over = here;
    else this.fits = here;
    const { fits, over, last } = this;
    this.ended = this.best > 0 && (now.top || this.best > GOOD * most || tries.length >= TRIES || Boolean(over && over.load < NEARBY * fits.load));
    // The next one by the two that say the most: those round the size, or the last.
    const other = fits && over ? (large ? fits : over) : last;
    const apart = other ? Math.log(here.load / other.load) : 0;
    const power = Math.abs(apart) > 0.05 ? Math.max(POWER[0], Math.min(POWER[1], Math.log(here.whole / other.whole) / apart)) : 1;
    this.last = here;
    this.law = { ...here, power };
    this.load = here.load * Math.min(GROWS, ((AGAIN * room) / here.whole) ** (1 / power));
    if (over) this.load = Math.min(this.load, over.load / 1.03);
    if (fits && over) this.load = Math.max(Math.min(this.load, over.load ** 0.75 * fits.load ** 0.25), over.load ** 0.25 * fits.load ** 0.75);
    return fit;
  }
}

const NEAR = 1360;
const NEAR_FRAMES = 60;
const SMALL = 640;
const SMALL_TALL = 360;
const COLORS = 255;

// `frames({ width, height, delay }, each)` reads the part at that size, a frame
// for every `delay` hundredths of a second, and gives each frame's red, green and
// blue in a buffer of its own that stays as it is until two more have come; it
// stops where `each` answers false.
async function fitGif({ width, height, seconds, most, fastest = FASTEST, frames, log = () => {} }) {
  const steps = stepsFor({ width, height, fastest });
  const own = steps[0].most;
  const tall = height > 1.2 * width;
  const highOf = (w) => (w === width ? height : Math.max(2, even((w * height) / width)));
  const room = most * 0.98 - HEAD;

  // The colors of letters, from some of the frames at about the GIF's own size.
  log("Looking for its colors");
  const near = widthOf(tall ? own : Math.min(own, NEAR), own);
  let nearer = new Survey(near, highOf(near));
  await frames({ width: near, height: highOf(near), delay: Math.max(20, Math.ceil((100 * seconds) / NEAR_FRAMES)) }, (frame) => {
    nearer.next(frame);
    return true;
  });
  const first = nearer.table(COLORS);

  // The whole part small: the shades of its ground out of every frame, and what
  // each moment weighs out of every second one.
  log("Drawing it small, for what each moment weighs");
  const small = widthOf(Math.min(own, tall ? SMALL_TALL : SMALL), own);
  let all = new Survey(small, highOf(small));
  const each = fastest < FASTEST ? 6 - fastest : fastest <= 6 ? 2 : 1;
  const slow = fastest * each;
  let count = 0;
  const tried = await draw({
    frames: (size, take) =>
      frames({ ...size, delay: fastest }, (frame) => {
        all.next(frame);
        return count++ % each ? true : take(Buffer.from(frame));
      }),
    width: small,
    height: highOf(small),
    delay: slow,
    table: first,
    lossy: USUAL,
  });
  const table = nearer.table(COLORS, all);
  // A hundred megabytes each, which the drawings need no more.
  nearer = null;
  all = null;
  let list = tried.list;
  const search = new Search({ steps, most, room, unit: list.reduce((sum, [, b]) => sum + b, 0) / weighs(small, slow) });

  let best = null;
  for (let step; (step = search.next()); ) {
    const { width: wide, delay, lossy, guess, larger, lowest, held } = step;
    const was = search.tries[search.tries.length - 1];
    log(`Drawing the GIF at ${wide}x${highOf(wide)}, ${rateText(delay)} frames a second${was ? `, as the one before ${was.over ? "came out too large" : "left room"}` : ""}`);
    const purse = new Purse({ room, guess, share: sharesOf(list), lossy, delay, held });
    const made = await draw({ frames, width: wide, height: highOf(wide), delay, table, lossy, purse, most, larger, lowest, log });
    if (search.took({ bytes: made.bytes, whole: made.seen, missed: made.missed }) && (!best || made.bytes > best.bytes)) best = made;
    // What this drawing showed: all it weighs, and where, the rest of one that
    // was given up as the drawing before it had it.
    const until = (made.frames * delay) / 100;
    const rest = made.missed ? list.filter(([t]) => t >= until) : [];
    const left = rest.reduce((sum, [, b]) => sum + b, 0);
    const scale = left > 0 ? (made.seen * Math.max(0, 1 - purse.done)) / left : 0;
    list = [...made.list, ...rest.map(([t, b]) => [t, b * scale])];
  }
  const { tries } = search;
  const { width: least, delay } = tries[tries.length - 1];
  return best ? { ...best, table, tries, tried: { width: small, delay: slow, bytes: tried.bytes } } : { missed: true, tries, lowest: { width: least, height: highOf(least), delay } };
}

// ─── the file ──────────────────────────────────────────────────────────────

// How long the last picture stands at least before the GIF begins again, in
// hundredths of a second.
const REST = 100;

// The bytes of a GIF that goes round without end.
function gifFile({ images, width, height, delay, table }) {
  const two = (n) => [n & 255, n >> 8];
  const colors = Buffer.alloc(768);
  table.forEach((c, k) => c.forEach((v, i) => (colors[3 * k + i] = v)));
  const parts = [Buffer.from("GIF89a"), Buffer.from([...two(width), ...two(height), 0xf7, 0, 0]), colors, Buffer.from([0x21, 0xff, 11]), Buffer.from("NETSCAPE2.0"), Buffer.from([3, 1, 0, 0, 0])];
  images.forEach((m, k) => {
    const stands = (m.until - m.from) * delay;
    parts.push(Buffer.from([0x21, 0xf9, 4, (1 << 2) | 1, ...two(Math.min(65535, k === images.length - 1 ? Math.max(REST, stands) : stands)), 0, 0]));
    parts.push(Buffer.from([0x2c, ...two(m.x), ...two(m.y), ...two(m.width), ...two(m.height), 0, m.bits]));
    for (let i = 0; i < m.data.length; i += 255) {
      const piece = m.data.subarray(i, i + 255);
      parts.push(Buffer.from([piece.length]), piece);
    }
    parts.push(Buffer.from([0]));
  });
  parts.push(Buffer.from([0x3b]));
  return Buffer.concat(parts);
}

// What a GIF says of itself, read from its blocks without a look at a picture:
// { width, height, images, seconds, loops, quick, whole }, or null for a file
// that is none. `loops` is how often it plays, 0 without end; `quick` how many
// pictures stand under two hundredths of a second, which browsers show for ten;
// `seconds` as they show it; `whole` whether it goes to its last byte. `at` is a
// path or a file held open.
function gifInfo(at) {
  const fd = typeof at === "number" ? at : fs.openSync(at, "r");
  try {
    const held = Buffer.alloc(1 << 20);
    let have = 0;
    let p = 0;
    let read = 0;
    // The next n bytes, or null where the file ends before.
    const take = (n) => {
      if (p + n > have) {
        held.copy(held, 0, p, have);
        have -= p;
        p = 0;
        for (let got; have < n && (got = fs.readSync(fd, held, have, held.length - have, read)) > 0; read += got) have += got;
        if (have < n) return null;
      }
      p += n;
      return held.subarray(p - n, p);
    };
    const blocks = (each = () => {}) => {
      for (;;) {
        const size = take(1);
        if (!size) return false;
        if (!size[0]) return true;
        const block = take(size[0]);
        if (!block) return false;
        each(block);
      }
    };
    const colors = (packed) => !(packed & 0x80) || Boolean(take(3 << ((packed & 7) + 1)));
    const head = take(13);
    if (!head || !/^GIF8[79]a$/.test(head.toString("latin1", 0, 6))) return null;
    const out = { width: head.readUInt16LE(6), height: head.readUInt16LE(8), images: 0, seconds: 0, loops: 1, quick: 0, whole: false };
    if (!colors(head[10])) return out;
    let stands = 0;
    for (;;) {
      const mark = take(1);
      if (!mark) return out.images ? { ...out, unclosed: true } : out;
      if (mark[0] === 0x3b) return { ...out, seconds: Math.round(out.seconds * 100) / 100, whole: true };
      if (mark[0] === 0x21) {
        const kind = take(1);
        if (!kind) return out;
        let name = null;
        if (!blocks((block) => {
          if (kind[0] === 0xf9 && block.length === 4) stands = block.readUInt16LE(1);
          if (kind[0] !== 0xff) return;
          if (name === null) name = block.toString("latin1");
          else if (/^(NETSCAPE2\.0|ANIMEXTS1\.0)$/.test(name) && block.length === 3 && block[0] === 1) out.loops = block.readUInt16LE(1) ? block.readUInt16LE(1) + 1 : 0;
        })) return out;
      } else if (mark[0] === 0x2c) {
        const place = take(9);
        if (!place || !colors(place[8]) || !take(1) || !blocks()) return out;
        out.images++;
        out.seconds += (stands < 2 ? 10 : stands) / 100;
        if (stands < 2) out.quick++;
        stands = 0;
      } else return out;
    }
  } finally {
    if (typeof at !== "number") fs.closeSync(fd);
  }
}

module.exports = { fitGif, gifFile, gifInfo, stepsFor, stepAt, weighs, byLoss, lossFor, Purse, Search, sharesOf, draw, rateText, FASTEST, SLOWEST, REST };
