"use strict";

// The search for the width and the rate of a GIF (gifsize.js), held to made-up
// recordings, each a rule for what it weighs at every step and moment: what is
// drawn next, when it ends, and how a drawing is held to its size on the way. The
// test is the same in every kit that has that file, as the file is and gif.js
// beside it: a change to one is a change to all.

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const LIB = path.join(__dirname, "..", "skills", require("../package.json").name, "scripts", "lib");

// Nothing is drawn here: the coder of gif.js gives way to one that only says what
// a frame weighs, `film(t, before, width, lossy)` at the second t, `before` the
// one of the frame before it.
let film = null;
// What each of them does with a frame is done at once, or, while `slow`, a turn
// later, and nothing else may begin before it is done.
let slow = false;
let open = 0;
const does = (work) => {
  if (!slow) return work();
  assert.equal(open, 0, "something began while the one before it was still at work");
  open++;
  return new Promise((resolve) => setImmediate(() => {
    open--;
    resolve(work());
  }));
};
class Ground {
  next(frame) {
    return does(() => {
      this.t = frame.readDoubleLE(0);
    });
  }
}
class Survey {
  next() {
    return does(() => {});
  }
  table() {
    return [];
  }
}
class Coder {
  constructor({ width, lossy }) {
    Object.assign(this, { width, lossy, before: null });
  }
  loss(lossy) {
    this.lossy = lossy;
  }
  add(ground) {
    return does(() => {
      const length = Math.round(film(ground.t, this.before, this.width, this.lossy));
      this.before = ground.t;
      return length ? { data: { length } } : null;
    });
  }
}
const GIF = path.join(LIB, "gif.js");
const real = require(GIF);
require.cache[GIF] = { id: GIF, filename: GIF, loaded: true, children: [], paths: [], exports: { Ground, Survey, Coder } };
const { fitGif, gifFile, Search, Purse, stepsFor, stepAt, weighs, byLoss } = require(path.join(LIB, "gifsize.js"));

// Numbers between two others, the same in every run.
const dice = (seed) => {
  let n = seed;
  return (a, b) => a + ((b - a) * ((n = (Math.imul(n, 1103515245) + 12345) >>> 0) >>> 8)) / 2 ** 24;
};
const SHAPES = [[2876, 1750], [1170, 2532], [1280, 720], [640, 360]];

// The search alone through a recording of one law: `whole(width, delay)` is what it
// weighs at the usual loss, `told` how far off the first guess is, `says(missed)`
// how far what a drawing tells of the whole is off.
function search({ shape, most, whole, told, says }) {
  const [width, height] = shape;
  const steps = stepsFor({ width, height });
  const s = new Search({ steps, most, room: 0.98 * most, unit: (told * whole(300, 8)) / weighs(300, 8) });
  const drawn = [];
  let best = 0;
  for (let step; (step = s.next()); ) {
    assert.ok(drawn.length < 8, "it goes on without end");
    const usual = whole(step.width, step.delay);
    // Held to its size as far as the loss goes.
    const [least, largest] = [usual * byLoss(24), usual * byLoss(5)];
    const missed = least > most && !step.lowest;
    const bytes = missed ? most / 3 : step.held ? least : Math.max(least, Math.min(largest, 0.97 * most));
    // The same step is drawn again only with all the loss.
    assert.ok(step.held || !drawn.some((d) => d.width === step.width && d.delay === step.delay), `${step.width} at ${step.delay} twice`);
    drawn.push(step);
    const fits = s.took({ bytes, whole: usual * says(missed), missed });
    assert.equal(fits, !missed && bytes <= most);
    if (fits) best = bytes;
  }
  const lowest = steps[steps.length - 1];
  // The most it can come to, and whether it fits at all.
  const could = Math.min(0.97 * most, whole(steps[0].most, steps[0].delay) * byLoss(5));
  return { best, share: best / could, drawings: drawn.length, fits: whole(lowest.least, lowest.delay) * byLoss(24) <= most };
}

test("the search comes near the size asked for in four drawings at most where a recording weighs more the wider it is drawn", () => {
  const between = dice(3);
  for (let k = 0; k < 3000; k++) {
    const [at, byWidth, byRate] = [10 ** between(5, 8), between(1, 2.8), between(0.3, 0.9)];
    const most = 1e6 * between(0.5, 10);
    const whole = (width, delay) => at * (width / 1000) ** byWidth * (8 / delay) ** byRate;
    const r = search({ shape: SHAPES[k % 4], most, whole, told: between(0.6, 1.6), says: () => between(0.95, 1.05) });
    if (!r.fits) assert.equal(r.best, 0);
    else assert.ok(r.share > 0.9 && r.drawings <= 4, `${k}: ${r.share.toFixed(2)} of its size in ${r.drawings} drawings`);
  }
});

test("nothing is refused that fits at the smallest step, and no more than eight are drawn, whatever a drawing tells of the whole", () => {
  const between = dice(5);
  let far = 0;
  for (let k = 0; k < 3000; k++) {
    const [at, byWidth, byRate] = [10 ** between(5, 8), between(1, 2.8), between(0.3, 0.9)];
    // Noise that is gone once the picture is small.
    const [edge, by] = k % 3 ? [0, 1] : [between(300, 1400), between(1.5, 4)];
    const most = 1e6 * between(0.5, 10);
    const whole = (width, delay) => (at * (width / 1000) ** byWidth * (8 / delay) ** byRate) / (width > edge ? 1 : by);
    // One that was given up tells it from its first seconds.
    const r = search({ shape: SHAPES[k % 4], most, whole, told: between(0.6, 1.6), says: (missed) => (missed ? between(0.5, 2) : between(0.95, 1.05)) });
    assert.equal(r.best > 0, r.fits, `${k}: ${r.best} of ${most}`);
    if (r.fits && r.share < 0.85) far++;
  }
  // Where the noise goes away between two widths, nothing between them helps.
  assert.ok(far < 100, `${far} of 3000 came out under 85% of what fits`);
  // It ends where the widest that fits and the next that does not are near.
  const near = search({ shape: SHAPES[0], most: 5e6, whole: (width, delay) => (width > 1100 ? 1e6 : 5e5) * (width / 300) ** 1.5 * (8 / delay) ** 0.6, told: 1, says: () => 1 });
  assert.ok(near.best > 4e6 && near.drawings <= 5, `${near.best} in ${near.drawings} drawings`);
});

// A recording of some stretches, each till a second of its own: `at` bytes a second
// where it is drawn 1000 wide at 12.5 frames a second, by powers of its own of the
// width, the time a frame stands and what the loss takes away. Grain takes `grain`
// times as much, but goes away where the picture is drawn less than `edge` wide. The
// first picture weighs `first` more.
const STEP = 0.08;
const madeOf = (stretches) => (t, before, width, lossy) => {
  const one = stretches.find(({ till }) => t < till) || stretches[stretches.length - 1];
  const stands = before === null ? STEP / 2 : t - before;
  const { at, byWidth = 1.5, byRate = 0.6, byLosses = 1, grain = 1, edge = 0 } = one;
  const { first = 1e4 } = stretches[0];
  const grains = 1 + (grain - 1) / (1 + Math.exp((edge - width) / 40));
  // No two frames weigh the same.
  const own = Math.sin(t * 9301.7 + 49.3) * 43758.5;
  return at * stands * (width / 1000) ** byWidth * (STEP / stands) ** byRate * byLoss(lossy) ** byLosses * grains * (0.5 + own - Math.floor(own)) + (before === null ? first * (width / 1000) ** 1.5 : 0);
};

// What the film comes to at a step, drawn with one loss throughout, with what each
// picture has round it in the file.
function weight({ width, delay }, seconds, lossy) {
  let sum = 0;
  for (let i = 0; i * delay < 100 * seconds - 1e-7; i++) sum += 20 + 1.004 * film((i * delay) / 100, i ? ((i - 1) * delay) / 100 : null, width, lossy);
  return sum;
}

// Its frames as fitGif() asks for them.
const framesFor = (seconds) => async ({ delay }, take) => {
  for (let i = 0; i * delay < 100 * seconds - 1e-7; i++) {
    const frame = Buffer.alloc(8);
    frame.writeDoubleLE((i * delay) / 100);
    const more = await take(frame);
    assert.equal(open, 0, "something was still at work on a frame that had been answered for");
    if (more === false) return;
  }
};

// It through the whole of fitGif(), and the part of its size it came to: in bytes
// or, where it is held to it by more loss, in what weighs() has for its step
// against the largest one that fits with a loss of 20.
async function fitted({ shape, seconds, most, stretches }) {
  const [width, height] = shape;
  film = madeOf(stretches);
  const steps = stepsFor({ width, height });
  const lowest = stepAt(steps, 1, 0);
  let [a, z] = [0, weighs(steps[0].most, steps[0].delay)];
  const holds = (load) => weight(stepAt(steps, 1, load), seconds, 20) < 0.98 * most;
  if (holds(z)) a = z;
  for (let i = 0; i < 12; i++) if (holds((a + z) / 2)) a = (a + z) / 2; else z = (a + z) / 2;
  const got = await fitGif({ width, height, seconds, most, frames: framesFor(seconds) });
  assert.ok(got.missed || got.bytes <= most, `${got.bytes} of ${most}`);
  assert.ok(got.tries.length <= 8, `${got.tries.length} drawings`);
  const share = got.missed ? 0 : Math.max(got.bytes / most, a ? Math.min(1, weighs(got.width, got.delay) / a) : 0);
  return { ...got, share, fits: weight(lowest, seconds, 23.5) < 0.98 * most };
}

// How near all of them came, and with how many drawings. The bounds lie close to
// what the search does now: taking out one of its rules passes one of them.
function near(shares, drawings, bounds) {
  const under = (share) => (100 * shares.filter((one) => one < share).length) / shares.length;
  const now = { least: Math.min(...shares), under80: under(0.8), under90: under(0.9), drawings };
  assert.ok(now.least > bounds.least && now.under80 < bounds.under80 && now.under90 < bounds.under90 && drawings < bounds.drawings, JSON.stringify(now));
}

test("a recording whose end is far heavier than what came before it comes near its size too", async () => {
  const between = dice(11);
  const shares = [];
  let drawings = 0;
  for (let k = 0; k < 600; k++) {
    const seconds = between(4, 40);
    const quiet = { first: 10 ** between(3.5, 5.7), at: 10 ** between(3.5, 5), byWidth: between(1.2, 2), byRate: between(0.4, 0.9), byLosses: between(0.8, 1.6), till: seconds * between(0.4, 0.9) };
    const grain = { at: 10 ** between(3.5, 5), byWidth: between(1.2, 2), byRate: between(0.6, 1), byLosses: between(1, 3), grain: 10 ** between(0.7, 2), edge: between(500, 1500), till: seconds };
    const { share, fits, tries } = await fitted({ shape: SHAPES[k % 4], seconds, most: 1e6 * between(0.5, 8), stretches: [quiet, grain] });
    if (fits) shares.push(share);
    drawings += tries.length;
  }
  near(shares, drawings, { least: 0.65, under80: 0.3, under90: 4, drawings: 1450 });
});

test("a recording of quiet and heavy stretches comes near its size, and none is refused that fits", async () => {
  const between = dice(12);
  const shares = [];
  let drawings = 0;
  for (let k = 0; k < 600; k++) {
    const seconds = between(4, 40);
    const n = 1 + Math.floor(between(0, 5));
    const stretches = Array.from({ length: n }, () => {
      const heavy = between(0, 1) < 0.35;
      const grain = between(0, 1) < (heavy ? 0.7 : 0.15) ? { grain: between(1.5, 12), edge: between(400, 1300) } : {};
      return { at: 10 ** (heavy ? between(4.6, 6.2) : between(3, 5.2)), byWidth: between(1, 2.2), byRate: between(0.3, 1), byLosses: between(0.8, 2.6), first: 10 ** between(3.5, 5.7), ...grain, till: between(0.05, 0.95) * seconds };
    }).sort((a, b) => a.till - b.till);
    const { share, fits, tries } = await fitted({ shape: SHAPES[k % 4], seconds, most: 1e6 * between(0.5, 8), stretches });
    if (fits) shares.push(share);
    drawings += tries.length;
  }
  near(shares, drawings, { least: 0.7, under80: 0.6, under90: 2.4, drawings: 1145 });
});

test("the smallest step is drawn to its end and at last with all the loss there is before a size is refused, and in eight drawings at most", async () => {
  const between = dice(13);
  for (let k = 0; k < 200; k++) {
    const seconds = between(4, 40);
    const [width, height] = SHAPES[k % 4];
    const least = stepAt(stepsFor({ width, height }), 1, 0);
    // Light to begin with and heavy at its end.
    const stretches = [{ at: 10 ** between(5.5, 7), till: seconds * between(0.3, 0.9) }, { at: 10 ** between(7, 8.5), till: seconds }];
    // What it weighs there with all the loss, against the size.
    const part = k % 2 ? between(0.96, 0.99) : between(1.01, 1.1);
    film = madeOf(stretches);
    const { missed, tries } = await fitted({ shape: [width, height], seconds, most: weight(least, seconds, 24) / part, stretches });
    assert.equal(Boolean(missed), part > 1, `${k}: ${part.toFixed(3)} of its size in ${tries.length} drawings`);
  }
  // Too large by a little at every step but the smallest.
  const slow = search({ shape: SHAPES[0], most: 1e6, whole: (width) => (width > 240 ? 1.2e6 : 5e5), told: 0.05, says: () => 1 });
  assert.ok(slow.best > 0 && slow.drawings === 8, `${slow.best} in ${slow.drawings}`);
});

test("no step is slower than the slowest a kit names, and where nothing fits the smallest one is drawn whole for a kit that asks for it", async () => {
  const [width, height] = [1920, 1080];
  assert.deepEqual(stepsFor({ width, height, slowest: 12 }).at(-1), { delay: 12, most: 700, least: 480 });
  assert.deepEqual(stepsFor({ width, height }).at(-1).delay, 20);
  const seconds = 10;
  const made = (most, more) => fitGif({ width, height, seconds, most, frames: framesFor(seconds), ...more });
  for (const [light, heavy] of [[1e6, 1e6], [1e5, 4e6]]) {
    film = madeOf([{ at: light, till: 7 }, { at: heavy, till: seconds }]);
    const least = weight({ width: 480, delay: 12 }, seconds, 24);
    assert.equal((await made(least / 3, { slowest: 12 })).missed, true);
    // As small as it can be: with all the loss there is from the first frame on.
    const got = await made(least / 3, { slowest: 12, whole: true });
    assert.deepEqual([got.over, got.missed, got.width, got.height, got.delay, got.frames], [true, false, 480, 270, 12, Math.ceil((100 * seconds) / 12)]);
    assert.ok(Math.abs(got.bytes / least - 1) < 0.01, `${got.bytes} for ${least}`);
    const fits = await made(3 * least, { slowest: 12, whole: true });
    assert.ok(!fits.over && fits.bytes <= 3 * least && fits.width > 480, `${fits.bytes} of ${3 * least}`);
    // The drawings on the way there are given up as early as for any kit.
    let early = 0;
    for (const times of [1.2, 1.5, 2, 3, 5, 8]) {
      const [any, asked] = [await made(times * least, { slowest: 12 }), await made(times * least, { slowest: 12, whole: true })];
      assert.deepEqual(asked.tries, any.tries);
      early += any.tries.filter((one) => one.missed).length;
    }
    if (heavy > light) assert.ok(early > 0, "none was too large");
    // One that fits by a little is found as before.
    const just = await made(least / 0.97, { slowest: 12, whole: true });
    assert.ok(!just.over && just.bytes <= least / 0.97 && just.width === 480, `${just.bytes} of ${least / 0.97}`);
  }
});

test("a drawing that is sure to be too large ends after a quarter of it, and one with room to spare begins with the least loss", async () => {
  // Grain the small drawing had not shown: three times too large.
  const { tries: [first] } = await fitted({ shape: SHAPES[0], seconds: 20, most: 6e6, stretches: [{ at: 1.5e5, grain: 3, edge: 1000, till: 20 }] });
  assert.ok(first.missed && first.bytes < 0.8 * 6e6, JSON.stringify(first));
  const { tries: [light] } = await fitted({ shape: SHAPES[3], seconds: 20, most: 6e6, stretches: [{ at: 1e5, till: 20 }] });
  assert.ok(light.from === 5 && light.width === 640 && light.delay === 4, JSON.stringify(light));
});

// A drawing of `n` frames held to `room`: `usual(i)` what frame i weighs at the usual
// loss and `at(loss)` how much of that it comes to at another, `guess` what the purse
// is told the whole weighs.
function drawing({ n = 250, delay = 8, room, guess, usual = () => 1, at = byLoss, lossy = 14, share = (t) => (t * 100) / delay / n }) {
  const purse = new Purse({ room, guess, share, lossy, delay });
  const losses = [];
  let spent = 0;
  for (let i = 0; i < n; i++) {
    const bytes = usual(i) * at(purse.lossy);
    spent += bytes;
    losses.push(purse.took(bytes, ((i + 1) * delay) / 100));
  }
  return { spent, losses, purse };
}

test("a drawing is held to its size by the loss, slowly, whatever it was told to weigh", () => {
  // The room is 98% of the size.
  const held = ({ room, least = 0.97, ...more }, what) => {
    const { spent, losses } = drawing({ room, ...more });
    assert.ok(spent <= room / 0.98 && spent > least * room, `${what}: ${spent.toFixed(1)} of ${room}`);
    for (const [i, loss] of losses.entries()) assert.ok(i === 0 || Math.abs(loss - losses[i - 1]) <= 0.24 + 1e-9, "it moves by 3 a second at most");
  };
  for (const [guess, room] of [[250, 250], [250, 270], [400, 240], [170, 240], [250, 300]]) held({ guess, room }, `${guess} told`);
  // A camera's noise takes more and more the lower the loss is. What came lately
  // shows it before the size is gone.
  for (const [guess, room, steep] of [[100, 150, 0.16], [50, 300, 0.35], [100, 250, 0.35]]) held({ n: 100, lossy: 20, guess, room, at: (loss) => Math.exp(steep * (14 - loss)), least: 0.9 }, `noise, ${guess} told`);
  // Half of all in its last tenth, as the drawing before it had it.
  const usual = (i) => (i < 225 ? 0.56 : 5);
  const share = (t) => { const i = (t * 100) / 8; return (Math.min(i, 225) * 0.56 + Math.max(0, i - 225) * 5) / 251; };
  held({ guess: 251, room: 251, usual, share }, "a burst at its end");
});

test("what a drawing tells of the whole is what it drew, whatever it was told, and it draws on at the loss it began with where it is held there", () => {
  const { purse } = drawing({ guess: 1000, room: 1000, n: 50, share: (t) => (t * 100) / 8 / 250 });
  assert.ok(Math.abs(purse.seen - 250) < 1, String(purse.seen));
  assert.ok(purse.whole > 400);
  const still = new Purse({ room: 100, guess: 10, share: (t) => t / 20, lossy: 24, delay: 8, held: true });
  for (let i = 1; i <= 100; i++) assert.equal(still.took(0.01, 0.08 * i), 24);
});

test("what a GIF is counted to weigh is what its file comes to, to the byte", async () => {
  // Pictures that end at, before and after the 255 bytes a block holds, and none.
  const sizes = [700, 254, 255, 256, 0, 1, 510, 0, 0, 511];
  film = (t) => sizes[Math.round(t * 25) % sizes.length];
  const made = await fitGif({ width: 640, height: 360, seconds: 4, most: 5e6, frames: framesFor(4) });
  assert.equal(made.images.length, 70);
  const images = made.images.map((image) => ({ ...image, x: 0, y: 0, width: 1, height: 1, bits: 8, data: Buffer.alloc(image.data.length) }));
  assert.equal(gifFile({ ...made, images }).length, made.bytes);
});

test("a GIF is the same where each of its pictures takes its time", async () => {
  film = madeOf([{ at: 1.2e6, till: 3 }, { at: 2.5e6, till: 6 }]);
  const all = () => fitGif({ width: 1280, height: 720, seconds: 6, most: 2e6, frames: framesFor(6) });
  const quick = await all();
  slow = true;
  try {
    assert.deepEqual(await all(), quick);
  } finally {
    slow = false;
  }
  assert.ok(quick.tries.length > 1 && quick.frames > 30, `${quick.tries.length} drawings`);
});

// The longest a program heard nothing while it did its work, and how long that took:
// by what this thread does, as a busy computer lets everything wait.
const cpu = () => Object.values((process.threadCpuUsage || process.cpuUsage)()).reduce((sum, us) => sum + us / 1000, 0);
async function held(work) {
  const start = cpu();
  let [last, longest, over] = [start, 0, false];
  const turn = () => {
    const now = cpu();
    longest = Math.max(longest, now - last);
    last = now;
    if (!over) setImmediate(turn);
  };
  setImmediate(turn);
  await work();
  await new Promise((resolve) => setImmediate(resolve));
  over = true;
  return [longest, last - start];
}
// No part of the work that ready() gives may take more at a time than `share` of the
// whole. A virtual machine that stands still for a moment counts that too, but not
// three times.
async function hears(what, share, ready) {
  const tries = [];
  do tries.push(await held(await ready())); while (tries.length < 3 && tries.every(([longest, whole]) => longest >= share * whole));
  assert.ok(tries.some(([longest, whole]) => longest < share * whole), `${what}: it heard nothing for ${tries.map((one) => one.map(Math.round).join(" of ")).join(", ")} ms`);
}

test("a program that chooses the colors of a GIF goes on hearing signals", async () => {
  const [w, h] = [640, 360];
  const any = dice(9);
  // Another color every eight pixels, each often enough to have a say, under `rows`
  // of even patches.
  const busy = async (frames, rows) => {
    const survey = new real.Survey(w, h);
    const fill = (frame, x, y, wide, color) => { for (let k = 3 * (y * w + x), end = k + 3 * wide; k < end; k++) frame[k] = color[k % 3]; };
    const color = () => [any(0, 256), any(0, 256), any(0, 256)];
    for (let k = 0; k < frames; k++) {
      const frame = Buffer.alloc(3 * w * h);
      for (let y = 40 * rows; y < h; y++) for (let x = 0; x < w; x += 8) fill(frame, x, y, 8, color());
      for (let patch = 0; patch < 16 * rows; patch++) for (let r = 0, one = color(); r < 40; r++) fill(frame, 40 * (patch % 16), 40 * Math.floor(patch / 16) + r, 40, one);
      for (let i = 0; i < 7; i++) await survey.next(frame);
    }
    return survey;
  };
  for (const [what, share, survey] of [["half a million colors", 0.04, await busy(20, 0)], ["even ground among them", 0.1, await busy(5, 4)]]) {
    await hears(what, share, () => async () => assert.equal((await survey.table(255)).length, 256));
  }
});

test("a program that draws a large picture of a GIF goes on hearing signals", async () => {
  const any = dice(11);
  // Six steps of each channel.
  const table = [[0, 0, 0], ...Array.from({ length: 216 }, (_, k) => [51 * (k % 6), 51 * (Math.floor(k / 6) % 6), 51 * Math.floor(k / 36)])];
  const painted = (w, h, color) => {
    const frame = Buffer.alloc(3 * w * h);
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 3) frame.set(color(x, y), i);
    return { w, h, frame };
  };
  // Its coder once it has had `n` frames, each the same, and the next one's ground.
  const after = async (n, { w, h, frame }) => {
    const [ground, coder] = [new real.Ground(w, h), new real.Coder({ width: w, height: h, table, lossy: 14, soft: true, wait: 1 })];
    for (let k = 0; k <= n; k++) {
      await ground.next(Buffer.from(frame));
      if (k < n) await coder.add(ground, frame);
    }
    return () => coder.add(ground, frame);
  };
  const noise = painted(1280, 720, () => [any(0, 256), any(0, 256), any(0, 256)]);
  await hears("the ground of a noise", 0.5, () => () => new real.Ground(noise.w, noise.h).next(noise.frame));
  await hears("the colors of a noise", 0.2, () => after(0, noise));
  const grain = painted(1280, 720, () => Array(3).fill(40 * Math.floor(any(0, 6))));
  await hears("the words of a grain", 0.3, () => after(0, grain));
  // Each pixel a shade of its own, which are mixed once they rest.
  const shades = painted(640, 360, (x, y) => [(255 * x) / 640, (255 * y) / 360, (255 * (x + y)) / 1000]);
  await hears("shades at rest", 0.2, () => after(2, shades));
});
