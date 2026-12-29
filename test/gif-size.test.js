"use strict";

// The search for the width and the rate of a GIF (gifsize.js), held to made-up
// recordings, each a rule for what it weighs at every step: what is drawn next,
// when it ends, and how a drawing is held to its size on the way.

const test = require("node:test");
const assert = require("node:assert/strict");
const { Search, Purse, stepsFor, weighs, byLoss } = require("../skills/reframekit/scripts/lib/gifsize");

// Numbers between two others, the same in every run.
const dice = (seed) => {
  let n = seed;
  return (a, b) => a + ((b - a) * ((n = (Math.imul(n, 1103515245) + 12345) >>> 0) >>> 8)) / 2 ** 24;
};
const SHAPES = [[2876, 1750], [1170, 2532], [1280, 720], [640, 360]];

// The search through one such recording: `whole(width, delay)` is what it weighs at
// the usual loss, `told` how far off the first guess is, `says(missed)` how far what
// a drawing tells of the whole is off.
function search({ shape, most, whole, told, says }) {
  const [width, height] = shape;
  const steps = stepsFor({ width, height });
  const s = new Search({ steps, most, room: 0.98 * most, unit: (told * whole(300, 8)) / weighs(300, 8) });
  const drawn = [];
  let best = 0;
  for (let step; (step = s.next()); ) {
    assert.ok(drawn.length < 9, "it goes on without end");
    const usual = whole(step.width, step.delay);
    // Held to its size as far as the loss goes.
    const [least, largest] = [usual * byLoss(24), usual * byLoss(5)];
    const missed = least > most && !step.lowest ? "over" : step.larger && largest < 0.8 * most ? "under" : null;
    const bytes = missed ? most / 3 : step.held ? least : Math.max(least, Math.min(largest, 0.97 * most));
    // The same step is drawn again only where it was given up, or with all the loss.
    const again = drawn.find((d) => d.width === step.width && d.delay === step.delay);
    assert.ok(!again || again.missed === "under" || step.held, `${step.width} at ${step.delay} twice`);
    // Noise takes far more at a low loss than a page does.
    if (drawn.some((d) => d.bytes > most || d.missed === "over")) assert.ok(step.lossy >= 12, `it begins at a loss of ${step.lossy}`);
    drawn.push({ ...step, missed, bytes });
    const fits = s.took({ bytes, whole: usual * says(missed), missed });
    assert.equal(fits, !missed && bytes <= most);
    if (fits) best = Math.max(best, bytes);
  }
  const lowest = steps[steps.length - 1];
  // The most it can come to, and whether it fits at all.
  const could = Math.min(0.97 * most, whole(steps[0].most, steps[0].delay) * byLoss(5));
  return { best, share: best / could, drawings: drawn.length, fits: whole(lowest.least, lowest.delay) * byLoss(24) <= most };
}

test("the search comes near the size asked for in three drawings at most where a recording weighs more the wider it is drawn", () => {
  const between = dice(3);
  for (let k = 0; k < 3000; k++) {
    const [at, byWidth, byRate] = [10 ** between(5, 8), between(1, 2.8), between(0.3, 0.9)];
    const most = 1e6 * between(0.5, 10);
    const whole = (width, delay) => at * (width / 1000) ** byWidth * (8 / delay) ** byRate;
    const r = search({ shape: SHAPES[k % 4], most, whole, told: between(0.6, 1.6), says: () => between(0.95, 1.05) });
    if (!r.fits) assert.equal(r.best, 0);
    else assert.ok(r.share > 0.9 && r.drawings <= 3, `${k}: ${r.share.toFixed(2)} of its size in ${r.drawings} drawings`);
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
  // One given up for the room it leaves is drawn to its end where all that is wider
  // is too large.
  const whole = (width, delay) => (width > 365 ? 9e6 : 3e6) * (width / 300) ** 1.5 * (8 / delay) ** 0.6;
  const { best, drawings } = search({ shape: SHAPES[0], most: 5e6, whole, told: 2, says: () => 1 });
  assert.ok(best > 2.8e6 && drawings <= 5, `${best} in ${drawings} drawings`);
  // And it ends where the widest that fits and the next that does not are near.
  const near = search({ shape: SHAPES[0], most: 5e6, whole: (width, delay) => (width > 1100 ? 1e6 : 5e5) * (width / 300) ** 1.5 * (8 / delay) ** 0.6, told: 1, says: () => 1 });
  assert.ok(near.best > 4e6 && near.drawings === 4, `${near.best} in ${near.drawings} drawings`);
  // One given up as too large is over its size, whatever it tells of the whole, so
  // the next is drawn well below it.
  const less = search({ shape: SHAPES[0], most: 3.8e6, whole: (width, delay) => 2.6e6 * (width / 1000) ** 2.6 * (8 / delay) ** 0.2 * (width > 842 ? 1 : 0.3), told: 4, says: (missed) => (missed ? 0.55 : 1) });
  assert.ok(less.best > 0.5 * 3.8e6, `${less.best} in ${less.drawings} drawings`);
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
