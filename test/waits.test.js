"use strict";

// --for readme: where the recording waits and what changes in it, by films whose
// every change is known, the waits --waits shortens and the stretches --skip leaves
// out.

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { dir, runParams, paintedVideo, numbered } = require("./helpers");
const { run, made, refused, shownBy, numbersShown, range, waiting } = require("./gifs");
const { Changes, waitsIn } = require("../skills/reframekit/scripts/lib/changes");
const { passedOf } = require("../skills/reframekit/scripts/lib/readme");

test("a wait in the recording is told, and with --waits all but its first seconds are left out, while every frame round it stays in its order", () => {
  const film = waiting(path.join(dir, "waits.mp4"), {});
  const plain = made(film);
  assert.equal(plain.gif.stills.length, 1);
  const [still] = plain.gif.stills;
  assert.ok(Math.abs(still.from - 2) < 0.11 && still.to > 6.5 && still.to < 7, JSON.stringify(still));
  assert.match(plain.text(), /The recording waits from 2\.\d\d s to 6\.\d\d s: nothing changes there, or no more than a caret, a spinner, a counter or one tiny sign\. --waits 1 leaves 1 s of every wait and makes the GIF 3\.\d\d s shorter\./);
  assert.deepEqual(plain.gif.passed, []);
  const short = made(film, { waits: 1 });
  const [passed] = short.gif.passed;
  assert.equal(short.gif.passed.length, 1);
  assert.ok(Math.abs(passed.from - still.from - 1) < 0.01 && passed.to === still.to, JSON.stringify([passed, still]));
  const gone = passed.to - passed.from;
  assert.ok(Math.abs(short.gif.lasts - (10 - gone)) < 0.01, JSON.stringify(short.gif));
  assert.ok(Math.abs(short.files[0].seconds - (plain.files[0].seconds - gone)) < 0.05);
  // Every number once, in its order, and the one that waits about a second long.
  const shown = numbersShown(short.file, 4);
  assert.deepEqual([...new Set(shown)], range(0, 126));
  const stands = shown.filter((n) => n === 50).length;
  assert.ok(stands >= 28 && stands <= 40, String(stands));
  for (const n of [...range(0, 50), ...range(51, 125)]) assert.equal(shown.filter((x) => x === n).length, 1, String(n));
  assert.match(short.text(), new RegExp(`The recording waits from 2\\.\\d\\d s to 6\\.\\d\\d s: nothing changes there, or no more than a caret, a spinner, a counter or one tiny sign\\. Of the waits in the GIF, short ones too, ${gone.toFixed(2)} s are left out: each keeps 1 s\\.`));
  // One that waits for no longer than that has nothing left out.
  const none = made(film, { waits: 6 });
  assert.deepEqual([none.gif.passed, none.gif.lasts], [[], 10]);
  assert.match(none.text(), /It has no wait longer than the 6 s of --waits\./);
});

// `paint` for a film of 5 frames a second whose square jumps every other frame,
// but where it rests: in the seconds of `rests`.
const resting = (rests, base = () => 60) => (i, y) => {
  y.fill(base(i));
  let at = 0;
  for (let k = 0; k <= i; k++) if (!rests.some(([a, z]) => k >= 5 * a && k < 5 * z)) at = Math.floor(k / 2);
  for (let r = 60; r < 90; r++) y.fill(230, r * 320 + 20 * (at % 13), r * 320 + 20 * (at % 13) + 30);
};

test("what --waits 1 would bring is what it brings: waits under two seconds count too, and a GIF cut at a minute reaches further into the video", () => {
  // Rests of 1.6, 3 and 1.6 s.
  const short = paintedVideo(path.join(dir, "rests.mp4"), { rate: "5", n: 100, paint: resting([[2, 3.6], [6, 9], [14, 15.6]]) });
  const one = made(short);
  assert.equal(one.gif.stills.length, 1);
  const said = Number(/--waits 1 leaves 1 s of every wait and makes the GIF ([\d.]+) s shorter\./.exec(one.text())[1]);
  const less = made(short, { waits: 1 });
  assert.equal(less.gif.passed.length, 3);
  assert.ok(Math.abs(said - (one.gif.lasts - less.gif.lasts)) < 0.011, `${said}: ${one.gif.lasts} to ${less.gif.lasts}`);
  // 90 s, of which a GIF shows a minute.
  const long = paintedVideo(path.join(dir, "rests-long.mp4"), { rate: "5", n: 450, paint: resting([[10, 20], [40, 48], [70, 80]]) });
  const plan = made(long, { plan: true });
  assert.deepEqual([plan.gif.whole, plan.gif.stills.length], [90, 3]);
  const reaches = Number(/--waits 1 leaves 1 s of every wait, and the GIF then reaches ([\d.]+) s of the video\./.exec(plan.text())[1]);
  const further = made(long, { waits: 1, plan: true });
  assert.equal(further.gif.ends.at, reaches);
  assert.ok(reaches > plan.gif.ends.at + 10, `${plan.gif.ends.at} to ${reaches}`);
  // The plan names each wait of the part, as the part is chosen by it.
  assert.equal(further.gif.stills.length, 3);
});

test("a caret that blinks in one place is a wait, and letters typed are none", () => {
  const cell = (y, x, row, on) => { for (let r = row; r < row + 10; r++) y.fill(on ? 220 : 40, r * 320 + x, r * 320 + x + 4); };
  const caret = paintedVideo(path.join(dir, "caret.mp4"), { rate: "25", n: 200, paint: (i, y) => { y.fill(40); cell(y, 100, 80, Math.floor(i / 12) % 2); } });
  const typed = paintedVideo(path.join(dir, "typed.mp4"), { rate: "25", n: 200, paint: (i, y) => { y.fill(40); for (let k = 0; k <= i / 8; k++) cell(y, 20 + 8 * k, 80, true); } });
  const stills = (film) => JSON.parse(run(film, { plan: true }).stdout).gif.stills;
  // From its first blink on.
  const [still, ...more] = stills(caret);
  assert.ok(!more.length && still.from <= 0.6 && still.to === 8, JSON.stringify([still, more]));
  assert.deepEqual(stills(typed), []);
});

// ─── screens drawn, and what happens on them ───────────────────────────────

const W = 320;
const H = 180;
const rect = (y, x, top, w, h, value) => {
  for (let r = top; r < top + h; r++) y.fill(value, r * W + x, r * W + x + w);
};
// The same of a color, in a picture's two planes of half its size.
const tint = (plane, x, top, w, h, value) => {
  for (let r = top / 2; r < (top + h) / 2; r++) plane.fill(value, (r * W) / 2 + x / 2, (r * W) / 2 + (x + w) / 2);
};
// Lines of short words.
const page = (y, ground = 230, ink = 70, lines = 17) => {
  y.fill(ground);
  for (let k = 0; k < lines; k++) for (let x = 14; x < 240 + ((k * 31) % 50); x += 9) rect(y, x, 14 + 9 * k, 6, 4, ink);
};
// A number of one digit, five pixels wide and nine high.
const DIGITS = [0x77, 0x24, 0x5d, 0x6d, 0x2e, 0x6b, 0x7b, 0x25, 0x7f, 0x6f];
const BARS = [[1, 0, 3, 1], [0, 1, 1, 3], [4, 1, 1, 3], [1, 4, 3, 1], [0, 5, 1, 3], [4, 5, 1, 3], [1, 8, 3, 1]];
const digit = (y, x, top, n, ink) => BARS.forEach(([dx, dy, w, h], bit) => { if (DIGITS[n] & (1 << bit)) rect(y, x + dx, top + dy, w, h, ink); });
const screen = (name, seconds, paint) => paintedVideo(path.join(dir, `${name}.mp4`), { rate: "10", n: 10 * seconds, paint: (i, y, u, v) => paint(i / 10, y, u, v) });
const stillsOf = (film, more = {}, name) => made(film, { plan: true, ...more }, name).gif.stills.map((s) => [s.from, s.to]);
const near = (stills, wanted, what) => {
  const right = stills.length === wanted.length && stills.every((s, k) => s.every((t, side) => Math.abs(t - wanted[k][side]) <= 0.36));
  assert.ok(right, `${what}: ${JSON.stringify(stills)}, not ${JSON.stringify(wanted)}`);
};

test("a dialog over a page that goes dim, a theme that turns dark and slides that fill the screen each end a wait, and --waits leaves them on show", () => {
  const dialog = screen("dialog", 9, (t, y) => {
    const open = t >= 3 && t < 6;
    page(y, open ? 105 : 230, open ? 40 : 70);
    if (open) rect(y, 100, 50, 120, 80, 235);
  });
  near(stillsOf(dialog), [[0, 2.7], [3, 5.7], [6, 9]], "the dialog");
  const theme = screen("theme", 8, (t, y) => (t < 4 ? page(y) : page(y, 30, 190)));
  near(stillsOf(theme), [[0, 3.7], [4, 8]], "the theme");
  const slides = screen("slides", 9, (t, y) => {
    y.fill([200, 90, 160][Math.floor(t / 3)]);
    rect(y, 60 + 40 * Math.floor(t / 3), 60, 60, 40, 30);
  });
  near(stillsOf(slides), [[0, 2.7], [3, 5.7], [6, 9]], "the slides");
  // A second of each: the page, the page behind its dialog, and the page again.
  const short = made(dialog, { waits: 1 });
  assert.ok(short.gif.lasts > 2.9 && short.gif.lasts < 4, String(short.gif.lasts));
  const at = shownBy(short.file, { delay: 10, width: W, height: H }).map((px) => (px[3 * (4 * W + 160) + 1] < 150 ? 1 : 0));
  assert.match(at.join(""), /^0{8,}1{8,}0{8,}$/);
});

test("small things that change once and stay are no wait: a box ticked, a dot that turns green, a button a little darker, a short command typed and what it prints", () => {
  const ticks = screen("ticks", 9, (t, y) => {
    page(y, 235, 80, 12);
    for (const [k, at] of [3, 6].entries()) {
      rect(y, 260, 30 + 30 * k, 12, 12, 120);
      rect(y, 262, 32 + 30 * k, 8, 8, 235);
      if (t >= at) rect(y, 264, 34 + 30 * k, 4, 4, 40);
    }
  });
  near(stillsOf(ticks), [[0, 2.7], [3, 5.7], [6, 9]], "the boxes");
  // Its brightness stays, its color does not.
  const dot = screen("dot", 8, (t, y, u, v) => {
    page(y, 235, 80, 12);
    rect(y, 280, 20, 8, 8, 150);
    if (t >= 4) for (const [plane, value] of [[u, 90], [v, 80]]) tint(plane, 280, 20, 8, 8, value);
  });
  near(stillsOf(dot), [[0, 3.7], [4, 8]], "the dot");
  // Under a pointer, which is not in the recording.
  const button = screen("button", 8, (t, y) => {
    page(y, 235, 80, 12);
    rect(y, 260, 20, 30, 12, t < 4 ? 200 : 185);
  });
  near(stillsOf(button), [[0, 3.7], [4, 8]], "the button");
  // One that fades in as the recording begins.
  const early = screen("early", 8, (t, y) => {
    page(y, 235, 80, 12);
    rect(y, 264, 34, 6, 6, Math.round(235 - 195 * Math.max(0, Math.min(1, (t - 0.8) / 0.4))));
  });
  near(stillsOf(early), [[1.2, 8]], "the tick that fades in");
  // Five letters in half a second, with a caret that goes along and blinks.
  const typed = screen("typed-short", 11, (t, y) => {
    y.fill(30);
    const n = Math.max(0, Math.min(5, Math.floor(10 * (t - 3)) + 1));
    for (let k = 0; k < n; k++) rect(y, 20 + 5 * k, 20, 3, 7, 200);
    const printed = t >= 7.5;
    if (printed) for (let k = 0; k < 3; k++) rect(y, 20, 34 + 12 * k, 90, 6, 180);
    if (Math.floor(t / 0.5) % 2 === 0) rect(y, printed ? 20 : 20 + 5 * n, printed ? 72 : 20, 4, 8, 210);
  });
  near(stillsOf(typed), [[4, 7.2], [8, 11]], "the command");
  // Two letters, thin ones, and nothing printed.
  const two = screen("typed-two", 9, (t, y) => {
    y.fill(30);
    const n = t < 4 ? 0 : t < 4.3 ? 1 : 2;
    if (n > 0) rect(y, 20, 20, 1, 7, 200);
    if (n > 1) rect(y, 23, 23, 2, 4, 200);
    if (Math.floor(t / 0.5) % 2 === 0) rect(y, 20 + 5 * n, 20, 4, 8, 210);
  });
  near(stillsOf(two), [[0.5, 3.2], [4.3, 9]], "the two letters");
});

test("a wheel that turns beside a counter, dots that pulse, a number that counts and a clock are waits", () => {
  const wheel = (y, t) => {
    const a = 2 * Math.PI * t;
    rect(y, Math.round(150 + 7 * Math.cos(a)), Math.round(80 + 7 * Math.sin(a)), 4, 4, 200);
  };
  const counter = (y, t) => {
    digit(y, 170, 78, Math.floor(t / 10) % 10, 200);
    digit(y, 177, 78, Math.floor(t) % 10, 200);
  };
  for (const [name, paint] of [
    ["wheel", (t, y) => (wheel(y, t), counter(y, t))],
    ["dots", (t, y) => [0, 1, 2].forEach((k) => rect(y, 150 + 9 * k, 80, 5, 5, Math.round(120 + 80 * Math.sin(2 * Math.PI * (t / 1.2 - k / 6)))))],
    ["percent", (t, y) => {
      digit(y, 150, 78, Math.floor(t) % 10, 200);
      digit(y, 157, 78, Math.floor(10 * t) % 10, 200);
    }],
    // One a second, in small gray figures.
    ["clock", (t, y) => {
      digit(y, 150, 78, 0, 110);
      digit(y, 157, 78, Math.floor(t) % 10, 110);
    }],
  ]) {
    const film = screen(name, 12, (t, y) => {
      y.fill(30);
      for (let k = 0; k < 5; k++) rect(y, 20, 12 + 10 * k, 100 + 13 * k, 5, 170);
      // What comes before and after the wait.
      if (t < 2) rect(y, 20 + Math.round(40 * t), 150, 30, 12, 220);
      else if (t < 10) paint(t, y);
      else rect(y, 20 + Math.round(40 * (t - 10)), 100, 60, 40, 220);
    });
    // Between 2 and 10 s. What goes round is known by its second round, and a
    // number that counts by its second step.
    const stills = stillsOf(film);
    const all = stills.reduce((sum, [from, to]) => sum + to - from, 0);
    assert.ok(stills.every(([from, to]) => from >= 1.9 && to <= 10) && all >= 2.5, `${name}: ${JSON.stringify(stills)}`);
  }
});

test("with --area the waits are those of the part it shows", () => {
  const film = screen("beside", 8, (t, y) => {
    page(y, 230, 70, t < 4 ? 8 : 9);
    rect(y, 0, 0, 60, H, 60);
    rect(y, 10, Math.round(10 + (70 * t) % 150), 40, 12, 220);
  });
  near(stillsOf(film), [], "the whole picture");
  near(stillsOf(film, { area: "64,0 256x180" }), [[0, 3.7], [4, 8]], "the part beside what moves");
});

// ─── copies of a screen drawn by hand ──────────────────────────────────────

const [GW, GH] = [256, 144];
// The waits in the copies of so many seconds, as [from, to]. `paint` draws one:
// cell(x, y, w, h, value) its brightness and color(x, y, w, h, u, v) its color, in
// cells of the first.
const waitsOf = (seconds, paint, fps = 10) => {
  const seen = new Changes();
  const times = range(0, fps * seconds).map((k) => k / fps);
  for (const t of times) {
    const copy = new Uint8Array((GW * GH * 3) / 2).fill(60, 0, GW * GH).fill(128, GW * GH);
    const cell = (x, y, w, h, value) => { for (let r = y; r < y + h; r++) copy.fill(value, r * GW + x, r * GW + x + w); };
    const color = (x, y, w, h, u, v) => [u, v].forEach((value, plane) => { for (let r = y / 2; r < (y + h) / 2; r++) { const row = GW * GH + (plane * GW * GH) / 4 + (r * GW) / 2; copy.fill(value, row + x / 2, row + (x + w) / 2); } });
    paint(t, cell, color);
    seen.take(copy, GW, GH, fps);
  }
  const span = { from: 0, to: seconds };
  return waitsIn(seen.within(times, span), span, { fps }).map((w) => [Number(w.from.toFixed(1)), Number(w.to.toFixed(1))]);
};
// A dot that goes round a circle in eight steps of a tenth of a second, at `x`, `y`.
const ROUND = [[2, 0], [4, 1], [5, 3], [4, 5], [2, 6], [0, 5], [-1, 3], [0, 1]];
const wheel = (t, cell, x, y) => { const [dx, dy] = ROUND[Math.round(10 * t) % 8]; cell(x + 1 + dx, y + dy, 2, 2, 200); };
const LETTERS = "#.##.#..###.#.#...##.####..#.#..##.#...#.###..#.##..#...#.##.#.####.##..#..#.#.";
const caret = (t, cell, x, y) => { if (Math.floor(2 * t + 1e-6) % 2 === 0) cell(x, y, 2, 6, 210); };
const count = (cell, x, y, n) => BARS.forEach(([dx, dy, w, h], bit) => { if (DIGITS[n] & (1 << bit)) cell(x + dx, y + dy, w, h, 190); });
// The same with its middle at `x`, `y` and its lines `line` cells wide, each cell by
// how much of it they cover, as a page draws it.
const drawn = (cell, x, y, n, line) => {
  const covered = (from, to, at) => Math.max(0, Math.min(to, at + 1) - Math.max(from, at));
  const bars = BARS.filter((_, bit) => DIGITS[n] & (1 << bit)).map(([dx, dy, w, h]) => [x + (dx - 2.5) * line, y + (dy - 4.5) * line, w * line, h * line]);
  for (let r = Math.floor(y - 4.5 * line); r <= y + 4.5 * line; r++) for (let c = Math.floor(x - 2.5 * line); c <= x + 2.5 * line; c++) {
    const share = bars.reduce((sum, [left, top, w, h]) => sum + covered(left, left + w, c) * covered(top, top + h, r), 0);
    if (share) cell(c, r, 1, 1, Math.round(60 + 130 * share));
  }
};
// The same in figures so small that a cell is the mean of a part of one.
const small = (cell, x, y, n) => [...String(n)].forEach((one, k) => [53, 29, 71, 37, 17, 83].forEach((by, i) => cell(x + 2 * k + (i % 2), y + Math.floor(i / 2), 1, 1, 80 + ((one * by) % 110))));
// A ring that turns round it once in 0.8 s, two cells of its rim brighter at a time.
const RIM = [[-2, -2], [0, -2], [2, -2], [3, 0], [3, 2], [2, 4], [0, 4], [-2, 4], [-2, 2], [-2, 0]];
const ring = (t, cell, x, y) => RIM.forEach(([dx, dy], k) => cell(x + dx, y + dy, dx % 3 ? 2 : 1, dy % 3 ? 2 : 1, (k + Math.round(12.5 * t)) % 10 < 3 ? 190 : 110));
// How many of these seconds have come.
const come = (times, t) => times.filter((at) => t >= at - 1e-6).length;
// So many seconds after 2, each so long after the one before.
const after = (...gaps) => gaps.reduce((times, gap) => [...times, times.at(-1) + gap], [2]);
// The value at a second on the way from each of these to the next, [second, value].
const along = (stops, t) => {
  const i = stops.findIndex(([at]) => t < at);
  if (i < 1) return stops.at(i ? -1 : 0)[1];
  const [[a, x], [b, y]] = [stops[i - 1], stops[i]];
  return x + ((y - x) * (t - a)) / (b - a);
};
// What `state` tells of the seconds and --waits 1 shows none of, and what it leaves out.
const unseen = (seconds, state, paint, fps) => {
  const gone = passedOf(waitsOf(seconds, paint, fps).map(([from, to]) => ({ from, to })), 1, [], seconds);
  const at = range(0, 10 * seconds).map((k) => k / 10);
  const shown = new Set(at.filter((t) => !gone.some((p) => t >= p.from && t < p.to)).map(state));
  return { lost: [...new Set(at.map(state))].filter((s) => !shown.has(s)), gone };
};

test("what comes on the screen and stays, or takes another place, is on show with --waits 1, however small it is and whatever goes round beside it", () => {
  const scenes = {
    // Four things that load, each with its wheel until it is done.
    "wheels that give way to ticks": [12, (t) => [3, 5, 7, 9].filter((at) => t >= at).length, (t, cell) => [3, 5, 7, 9].forEach((at, k) => {
      const [x, y] = [20, 20 + 14 * k];
      cell(x + 12, y + 2, 60, 3, 150);
      if (t < at) return wheel(t, cell, x, y);
      cell(x, y + 3, 2, 2, 200);
      cell(x + 2, y + 5, 2, 2, 200);
      cell(x + 4, y + 1, 2, 3, 200);
      return null;
    })],
    "a wheel that is gone": [9, (t) => t < 5, (t, cell) => { if (t < 5) wheel(t, cell, 60, 60); }],
    // The y typed at a prompt.
    "a letter where a caret blinked": [10, (t) => t >= 5, (t, cell) => {
      cell(20, 40, 70, 5, 170);
      if (t >= 5) [[96, 41, 1, 3], [98, 41, 1, 5], [96, 43, 2, 1]].forEach((at) => cell(...at, 200));
      caret(t, cell, t >= 5 ? 101 : 96, 40);
    }],
    // Whose caret is as thin as a cell and moves by one.
    "a letter typed where a thin caret blinked, and taken back": [12, (t) => t >= 5 && t < 8.5, (t, cell) => {
      const n = t >= 5 && t < 8.5 ? 1 : 0;
      cell(20, 40, 70, 4, 170);
      if (n) cell(96, 41, 1, 2, 90);
      if (Math.floor(2 * t + 1e-6) % 2) return;
      if (n) cell(96, 40, 1, 1, 80);
      cell(96 + n, 40, 1, 4, 105);
    }],
    // Seven letters in a second and a half, each where the caret stood.
    "a short word typed fast": [8, (t) => come(after(0.25, 0.25, 0.25, 0.25, 0.25, 0.25), t), (t, cell) => {
      const n = come(after(0.25, 0.25, 0.25, 0.25, 0.25, 0.25), t);
      for (let k = 0; k < n; k++) cell(20 + 2 * k, 41 + (k % 2), 1, 5 - (k % 3), 150 + 15 * (k % 4));
      cell(20 + 2 * n, 40, 1, 6, 210);
    }],
    "a letter a second": [10, (t) => Math.max(0, Math.min(6, Math.floor(t - 2 + 1e-6))), (t, cell) => {
      const n = Math.max(0, Math.min(6, Math.floor(t - 2 + 1e-6)));
      for (let k = 0; k < n; k++) cell(20 + 5 * k, 40, 3, 6, 200);
      caret(t, cell, 20 + 5 * n, 40);
    }],
    // Small ones, and a caret that stands.
    "a small letter a second": [12, (t) => come([2, 3, 4, 5, 6, 7, 8], t), (t, cell) => {
      const n = come([2, 3, 4, 5, 6, 7, 8], t);
      for (let k = 0; k < n; k++) cell(20 + k, 40, 1, 3, 150 + 20 * (k % 3));
      cell(20 + n, 39, 1, 5, 210);
    }],
    "a soft knob that slides slowly": [10, (t) => Math.floor(1.7 * Math.max(0, Math.min(6, t - 2))), (t, cell) => {
      const at = 40.5 + 1.7 * Math.max(0, Math.min(6, t - 2));
      for (let x = 40; x < 62; x++) cell(x, 69, 1, 8, Math.round(60 + 160 * Math.max(0, Math.min(1, (x - at) / 3, (at + 8 - x) / 3))));
    }],
    "a knob that moves a cell at a time": [10, (t) => Math.round(2 * Math.max(0, Math.min(6, t - 2))), (t, cell) => {
      cell(30, 72, 100, 2, 110);
      cell(40 + Math.round(2 * Math.max(0, Math.min(6, t - 2))), 69, 4, 8, 220);
    }],
    // What a button counts up, one press after the other.
    ...Object.fromEntries([[0.3, 9], [0.35, 9], [0.5, 9], [0.8, 7], [1.3, 5], [2.1, 5], [2.8, 4]].map(([gap, n]) => {
      const times = after(...Array(n).fill(gap));
      return [`a number pressed up each ${gap} s`, [Math.ceil(4 + times.at(-1)), (t) => come(times, t), (t, cell) => small(cell, 60, 60, come(times, t)), gap > 2 || gap === 0.35 ? [10, 5, 2.5] : [10, 5]]];
    })),
    ...Object.fromEntries([[2.1, 2.1, 2.1, 2.1], [2, 2, 2, 2], [2.2, 0.3]].map((gaps) => [`a number pressed up beside a wheel, after ${gaps.join(" and ")} s`, [16, (t) => come(after(...gaps), t), (t, cell) => {
      wheel(t, cell, 52, 60);
      count(cell, 60, 60, come(after(...gaps), t));
    }, [10]]])),
    "files dropped into a ring that turns round their number": [18, (t) => come(after(1.9, 1.7, 1.8, 2, 1.7, 1.9), t), (t, cell) => {
      ring(t, cell, 60, 60);
      small(cell, 60, 60, come(after(1.9, 1.7, 1.8, 2, 1.7, 1.9), t));
    }, [10]],
    "four presses a second apart between two screens": [13, (t) => come([3.4, 4, 5, 6, 7, 7.7], t), (t, cell) => {
      if (t < 3.4 || t >= 7.7) cell(100, 20, 100, 60, 150);
      small(cell, 60, 60, come([4, 5, 6, 7], t));
    }],
    // A clock goes on for longer than that.
    "eight presses a second apart, and nothing for five seconds before and after": [18, (t) => come(range(5, 13), t), (t, cell) => small(cell, 60, 60, come(range(5, 13), t))],
    // Past 64 and back to it, whose figures were all there right before, and on.
    "a number that goes with a slider, let stand for a moment on the way": [10, (t) => come([2, 3.4, 5.1, 6], t), (t, cell) => small(cell, 60, 60, Math.round(along([[2, 60], [3, 68], [3.4, 64], [5.1, 64], [6, 72]], t)))],
    "a wheel that gives way to a tick for two seconds": [12, (t) => come([4, 6.1], t), (t, cell) => {
      if (t < 4) return wheel(t, cell, 60, 60);
      if (t < 6.1) [[60, 63], [62, 65], [64, 62], [66, 60]].forEach(([x, y]) => cell(x, y, 2, 2, 200));
      return null;
    }],
    "a line that says something else each second": [10, (t) => Math.floor(t + 1e-6), (t, cell) => {
      const n = Math.floor(t + 1e-6);
      for (let k = 0; k < 42; k++) if (LETTERS[(5 * n + k) % LETTERS.length] === "#") cell(20 + k, 60, 1, 5, 180);
    }],
    "a small field that takes another color each second": [10, (t) => Math.floor(t + 1e-6), (t, cell, color) => {
      const [u, v] = [[90, 90], [170, 100], [100, 180], [190, 130], [128, 70], [70, 150], [150, 190], [110, 60], [200, 90], [60, 110]][Math.floor(t + 1e-6)];
      color(100, 60, 8, 8, u, v);
    }],
  };
  // As often as once a second, but at times of their own, or as even as a person is.
  for (const [k, [times, ...rates]] of [
    [after(0.8, 1.3, 1.1, 0.7, 1.2, 0.9, 1.3, 0.8), [10]],
    [[2.41, 3.38, 4.46, 5.55, 6.56, 7.56, 8.64, 9.65, 10.72, 11.74]],
    [[2.92, 3.97, 4.98, 6.03, 6.96, 7.93, 8.85, 9.93, 10.97, 12.03], [10]],
  ].entries()) scenes[`a number pressed up about once a second, ${k + 1}`] = [16, (t) => come(times, t), (t, cell) => small(cell, 60, 60, come(times, t)), ...rates];
  for (const [name, [seconds, state, paint, rates = [10, 5]]] of Object.entries(scenes)) for (const fps of rates) {
    const { lost, gone } = unseen(seconds, state, paint, fps);
    assert.deepEqual(lost, [], `${name}, ${fps} copies a second: ${JSON.stringify(gone)}`);
  }
});

test("a number someone presses up ends the waits at every pace, but for a press here and there where they are as even as a clock", () => {
  let seed = 11;
  const chance = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  // Ten presses, each so long after the one before, to a share of that: how many of
  // twelve such series are not seen.
  const lost = (pace, off) => range(0, 12).reduce((sum) => {
    const times = [2 + chance()];
    while (times.length < 10) times.push(times.at(-1) + pace * (1 + off * (2 * chance() - 1)));
    return sum + unseen(Math.ceil(times.at(-1)) + 4, (t) => come(times, t), (t, cell) => small(cell, 60, 60, come(times, t)), 10).lost.length;
  }, 0);
  for (const pace of [0.35, 0.5, 0.75, 0.9, 1.1, 1.5]) assert.equal(lost(pace, 0.1), 0, `each ${pace} s`);
  const even = [0.1, 0.15, 0.25].map((off) => lost(1, off));
  assert.ok(even[0] <= 9 && even[1] <= 4 && even[2] === 0, `of 120 about once a second: ${even}`);
});

test("a number whose figure jumps up with each press ends the waits, though it hardly comes to rest between two of them", () => {
  let lost = 0;
  for (const gap of [0.5, 0.45]) for (const line of [0.6, 0.7]) for (const lasts of [0.3, 0.4]) for (const up of [0.2, 0.35]) for (const off of [0.1, 0.45]) {
    const times = range(0, 9).map((k) => 2 + gap * k + 0.04 * (((7 * k) % 3) - 1));
    lost += unseen(10, (t) => come(times, t), (t, cell) => {
      const n = come(times, t);
      drawn(cell, 60 + off, 60.4, n, line * (1 + up * Math.max(0, 1 - (n ? t - times[n - 1] : 1) / lasts)));
    }, 10).lost.length;
  }
  assert.ok(lost <= 4, `${lost} of 288 presses`);
});

test("what goes round and a number that counts end no wait, but for the first round and the first step of theirs", () => {
  for (const [name, paint, begins] of [
    ["nothing", () => {}, 0],
    ["a caret", (t, cell) => caret(t, cell, 40, 40), 0.5],
    ["a wheel", (t, cell) => wheel(t, cell, 60, 60), 0.8],
    ["three dots that pulse", (t, cell) => [0, 1, 2].forEach((k) => cell(60 + 6 * k, 60, 3, 3, Math.round(120 + 70 * Math.sin(2 * Math.PI * (t / 1.2 - k / 6))))), 1.5],
    ["a clock", (t, cell) => { count(cell, 60, 60, 0); count(cell, 67, 60, Math.floor(t + 1e-6) % 10); }, 2],
    ["a clock in blue", (t, cell, color) => { count(cell, 60, 60, 0); count(cell, 67, 60, Math.floor(t + 1e-6) % 10); color(68, 62, 4, 6, 148 + 20 * (Math.floor(t + 1e-6) % 2), 110); }, 2],
  ]) {
    const waits = waitsOf(9, paint);
    const all = waits.reduce((sum, [from, to]) => sum + to - from, 0);
    assert.ok(waits.length && waits[0][0] <= begins + 0.11 && waits.at(-1)[1] === 9 && all >= 9 - begins - 1.2, `${name}: ${JSON.stringify(waits)}`);
  }
  for (const [name, seconds, paint, wanted, rates = [10, 5]] of [
    // Wider from ten on, and with another ten from twenty on. What stands behind the
    // number moves by as much as one figure is wider than another.
    ["seconds and their s", 24, (t, cell) => {
      const n = Math.floor(t + 1e-6);
      small(cell, 60, 60, n);
      cell(60 + 2 * String(n).length, 60, 2, 3, 150 + 20 * (n % 2));
    }, [[1, 24]]],
    ["seconds from 290 on, whose three figures change at 300", 20, (t, cell) => small(cell, 60, 60, 290 + Math.floor(t + 1e-6)), [[1, 20]]],
    // Of which the step at 10 cannot be seen.
    ["seconds two of which look alike", 20, (t, cell) => small(cell, 60, 60, 20 + (Math.floor(t + 1e-6) === 10 ? 9 : Math.floor(t + 1e-6))), [[1, 20]]],
    ["seconds that come a copy late every other time", 12, (t, cell) => small(cell, 60, 60, 10 + come(range(1, 12).map((n) => n + (n % 2) / 10), t)), [[1.1, 12]], [10]],
    ["seconds on two pages, one after the other", 14, (t, cell) => {
      if (t > 6.35) cell(100, 20, 100, 60, 150);
      small(cell, t > 6.35 ? 30 : 60, 60, 10 + Math.floor(t + 1e-6));
    }, [[1, 6.1], [7, 14]]],
    ["seconds and a word that comes beside them right on a step", 12, (t, cell) => {
      small(cell, 60, 60, 10 + Math.floor(t + 1e-6));
      if (t > 5.95) cell(65, 60, 40, 3, 150);
    }, [[1, 5.7], [6, 12]]],
    // Under two lines that come at 5.4 and 13.2 s and move it down.
    ["seconds beside a wheel under lines that come", 20, (t, cell) => {
      const lines = come([5.4, 13.2], t);
      for (let k = 0; k < lines; k++) cell(20, 20 + 8 * k, 60, 3, 150);
      wheel(t, cell, 20, 20 + 8 * lines);
      small(cell, 32, 20 + 8 * lines, 20 + Math.floor(t + 1e-6));
    }, [[1, 4.4], [6.1, 12.2], [14, 20]], [10]],
    // Two cells of which a coder draws anew by a few levels right before a step.
    ["seconds drawn anew", 10, (t, cell) => {
      const n = Math.floor(t + 1e-6);
      count(cell, 60, 60, n);
      if (t > 6.75) cell(60, 61, 1, 2, DIGITS[n] & 2 ? 199 : 69);
    }, [[1, 10]]],
    // Whose first step after the seconds it stood is on show, and that of its tens.
    ["a number that runs, stands and runs on", 12, (t, cell) => small(cell, 60, 60, Math.floor(along([[2, 10], [3, 20], [5, 21], [8, 51]], t) + 1e-6)), [[0, 1.8], [3, 4.8], [8, 12]], [10]],
    // Which goes back by a little less than counts as a change, or by a little more.
    ["the pale rim of a wheel", 12, (t, cell) => cell(60, 60, 4, 4, [100, 108, 101, 107][Math.floor(t / 0.6 + 1e-6) % 4]), [[0.6, 12]]],
    // By nearly as much as counts as a change, and once by that.
    ["the rim of a wheel whose color goes to and fro", 12, (t, cell, color) => {
      const k = Math.round(10 * t);
      color(60, 60, 2, 2, k === 0 ? 128 : k === 61 ? 139 : k % 8 < 4 ? 129 : 138, 128);
    }, [[0, 12]], [10]],
    ["a sign that comes right beside a wheel", 12, (t, cell) => {
      wheel(t, cell, 60, 60);
      if (t > 4.95) cell(68, 59, 5, 9, 170);
    }, [[0.6, 4.7], [5, 12]], [10]],
    // Which is no number that runs from its first quick step on.
    ["a number pressed up at 2, 4.2 and 4.5 s", 8, (t, cell) => small(cell, 60, 60, come([2, 4.2, 4.5], t)), [[0, 1.7], [2, 3.9], [4.5, 8]]],
    // What comes in its place comes up in three copies, and goes so.
    ["seconds whose place fades to a word", 14, (t, cell) => {
      small(cell, 60, 60, 10 + Math.floor(t + 1e-6));
      if (t > 8.35) cell(59, 59, 6, 5, Math.round(60 + 130 * Math.min(1, (t - 8.35) / 0.3)));
    }, [[1, 8.1], [8.6, 14]], [10]],
    ["seconds in the place of a word that faded", 14, (t, cell) => {
      if (t < 4.75) return cell(59, 59, 6, 5, Math.round(190 - 130 * Math.max(0, Math.min(1, (t - 4.35) / 0.3))));
      return small(cell, 60, 60, 10 + Math.floor(t + 1e-6));
    }, [[0, 4.1], [5, 14]], [10]],
  ]) for (const fps of rates) near(waitsOf(seconds, paint, fps), wanted, `${name}, ${fps} copies a second`);
  // What comes up a little way off is not of the number, whose next steps are.
  const step = (t, cell, w, h, rate) => cell(20, 30, w, h, 60 + 8 * (Math.floor(rate * t + 1e-6) % 17));
  for (const rate of [1, 5]) {
    const first = Math.ceil(10 / rate) / 10;
    const beside = waitsOf(9, (t, cell) => {
      step(t, cell, 8, 10, rate);
      if (t > 3.35) cell(32, 32, 9, 5, 190);
    });
    assert.deepEqual(beside, [[first, 3.1], [3.4, 9]]);
    // What is wider or higher than a number, or no more than a line, can be anything.
    const box = (w, h) => waitsOf(8.5, (t, cell) => step(t, cell, w, h, rate));
    assert.deepEqual([box(20, 12), box(24, 10), box(14, 14), box(18, 2)], [[[first, 8.5]], [], [], []]);
  }
});

test("a cell or two of noise and a color drawn anew end no wait, pale signs and thin letters do", () => {
  // What fades in within three tenths of a second, in a part however short.
  assert.deepEqual(waitsOf(2.6, (t, cell) => cell(20, 9, 6, 1, Math.round(60 + 140 * Math.max(0, Math.min(1, (t - 1.1) / 0.3))))), [[1.4, 2.6]], "a tick in a short part");
  assert.deepEqual(waitsOf(8, (t, cell) => cell(12, 20, 1, 1, t >= 4 && t < 4.1 ? 69 : 60)), [[0, 8]], "a cell of noise");
  assert.deepEqual(waitsOf(8, (t, cell) => cell(12, 20, 4, 1, t >= 4 ? 70 : 60)), [[0, 3.7], [4, 8]], "four pale cells");
  // Thin letters, a third of a second each, are something together.
  assert.deepEqual(waitsOf(8, (t, cell) => range(0, 4).forEach((k) => cell(10 + 6 * k, 20, 1, 1, t >= 4 + 0.3 * k - 1e-6 ? 70 : 60))), [[0, 3.7], [4.9, 8]], "thin letters");
  // A coder draws a color anew by a few levels where it begins a new group.
  const all = (color, value) => color(0, 0, GW, GH, value, 128);
  assert.deepEqual(waitsOf(8, (t, cell, color) => all(color, t >= 4 ? 134 : 128)), [[0, 8]], "a color drawn anew");
  assert.deepEqual(waitsOf(8, (t, cell, color) => all(color, t >= 4 ? 140 : 128)), [[0, 3.7], [4, 8]], "another color");
});

test("a page on show for two frames, between two of the copies, is no part of a wait", () => {
  const film = paintedVideo(path.join(dir, "two-frames.mp4"), { rate: "30", n: 240, paint: (i, y) => (i === 122 || i === 123 ? page(y, 40, 200) : page(y)) });
  const { gif, file } = made(film, { waits: 1 });
  const dark = shownBy(file, { delay: 4, width: 32, height: 18 }).filter((px) => px.reduce((a, b) => a + b) / px.length < 120).length;
  assert.ok(dark >= 1 && gif.lasts < 5, JSON.stringify([dark, gif]));
});

// ─── what is left out ──────────────────────────────────────────────────────

test("a wait that reaches the end keeps the recording's last moment too, or that before what --skip leaves out there", () => {
  const wait = [{ from: 2, to: 10 }];
  assert.deepEqual(passedOf(wait, 1, [], 12), [{ from: 3, to: 10 }]);
  assert.deepEqual(passedOf(wait, 1, [], 10), [{ from: 3, to: 9.7 }]);
  assert.deepEqual(passedOf(wait, 1, [{ from: 8, to: 10 }], 10), [{ from: 3, to: 7.7 }]);
  assert.deepEqual(passedOf(wait, 1, [{ from: 5, to: 6 }], 10), [{ from: 3, to: 5 }, { from: 6, to: 9.7 }]);
  // Too small a change for the copies, six levels of brightness, is the GIF's last picture.
  const film = paintedVideo(path.join(dir, "pale.mp4"), { rate: "10", n: 80, paint: (i, y) => {
    page(y);
    rect(y, 100, 60, 80, 60, i < 50 ? 100 : 106);
  } });
  const { gif, file } = made(film, { waits: 1 });
  assert.deepEqual([gif.stills, gif.lasts], [[{ from: 0, to: 8 }], 1.3]);
  const px = shownBy(file, { delay: 10, width: 320, height: 180 }).map((one) => one[3 * (90 * 320 + 140) + 1]);
  assert.ok(px[px.length - 1] >= px[0] + 4, String(px));
});

test("--seconds counts the GIF's own seconds behind a wait that is left out", () => {
  const { gif, files: [f], file } = made(waiting(path.join(dir, "waits-cut.mp4"), {}), { waits: 1, seconds: 4 });
  // It ends at a change of the picture where one is near.
  assert.ok(gif.lasts > 3 && gif.lasts <= 4 && gif.ends.why === "asked", JSON.stringify(gif.ends));
  assert.ok(Math.abs(f.seconds - gif.lasts - 0.96) < 0.05, String(f.seconds));
  assert.ok(Math.abs(gif.ends.at - (gif.passed[0].to - gif.passed[0].from) - gif.lasts) < 0.01, JSON.stringify(gif));
  // Two seconds that move, one that waits, and what moves behind it.
  const shown = numbersShown(file, 4).slice(0, Math.floor(25 * gif.lasts));
  const moves = shown.filter((n) => n !== 50);
  assert.ok(moves.length > 52 && shown.length - moves.length >= 25 && shown.length - moves.length <= 40, `${moves.length} of ${shown.length}`);
  assert.deepEqual(moves, [...range(0, 50), ...range(51, moves.length + 1)]);
});

test("--skip leaves out the stretches of the video it names, and nothing else", () => {
  const film = paintedVideo(path.join(dir, "skipped.mp4"), { rate: "25", n: 200, paint: numbered });
  const { gif, files: [f], file, text } = made(film, { skip: "5-0:06.5, 2-3" });
  assert.deepEqual(gif.skipped, [{ from: 2, to: 3 }, { from: 5, to: 6.5 }]);
  assert.deepEqual([gif.whole, gif.lasts, gif.passed, f.seconds], [5.5, 5.5, [], 6.44]);
  assert.deepEqual([...new Set(numbersShown(file, 4))], [...range(0, 50), ...range(75, 125), ...range(163, 200)]);
  assert.match(text(), /- It leaves out 2\.00 s to 3\.00 s and 5\.00 s to 6\.50 s of the video, as --skip asks\./);
  assert.match(text(), /"skip": ?"2-3,5-6\.5"/);
  const plan = made(film, { skip: "2-3,2.5-4", plan: true });
  assert.deepEqual([plan.gif.skipped, plan.gif.lasts], [[{ from: 2, to: 4 }], 6]);
  assert.match(plan.text(), /- It will leave out 2\.00 s to 4\.00 s of the video, as --skip asks\./);
  // In a part, by the video's own seconds.
  const part = made(film, { from: 1, to: 4, skip: "0-1.5,3-3.5" });
  assert.deepEqual([part.gif.skipped, part.gif.lasts], [[{ from: 1, to: 1.5 }, { from: 3, to: 3.5 }], 2]);
  assert.deepEqual([...new Set(numbersShown(part.file, 4))], [...range(38, 75), ...range(88, 100)]);
  const dry = runParams({ video: film, for: "readme", "dry-run": true, skip: "2-3,5-6.5" });
  assert.match(dry.stdout, /cut to a minute, without 2 s to 3 s and 5 s to 6\.5 s\n/);
  for (const [more, said] of [
    [{ skip: "3" }, "--skip takes stretches of the video to leave out, each from a second to another, such as 19-22.5 or 1:05-1:20,1:31-1:34, not 3"],
    [{ skip: "2-3,," }, "--skip takes stretches of the video to leave out, each from a second to another, such as 19-22.5 or 1:05-1:20,1:31-1:34, not 2-3,,"],
    [{ skip: "5-3" }, "--skip takes a stretch from a second to a later one, not 5-3"],
    [{ skip: "2-3", for: "square" }, "--skip is for a GIF, which --for readme makes"],
    [{ skip: "9-10" }, "--skip leaves out 9.00 s to 10.00 s, which is not in the video: that goes from 0.00 s to 8.00 s"],
    [{ skip: "5-6", from: 2, to: 4 }, "--skip leaves out 5.00 s to 6.00 s, which is not in the part: that goes from 2.00 s to 4.00 s"],
    [{ skip: "0-8" }, "--skip leaves nothing of the video, which goes from 0.00 s to 8.00 s"],
  ]) assert.equal(refused(film, more, "skip-none"), said);
});

test("a wait keeps its seconds once where --skip takes a stretch out of it", () => {
  const film = waiting(path.join(dir, "waits-skip.mp4"), {});
  const { gif: { lasts } } = made(film, { waits: 1, plan: true });
  for (const skip of ["3.5-4.5", "2.2-2.6"]) {
    const { gif } = made(film, { waits: 1, skip, plan: true });
    assert.ok(Math.abs(gif.lasts - lasts) < 0.01, `${skip}: ${gif.lasts}, not ${lasts}`);
  }
  // Told of what is still there alone.
  const { gif: { stills } } = made(film, { skip: "2-4", plan: true });
  assert.deepEqual([stills.length, stills[0].from], [1, 4]);
});

test("a short stretch that takes most of the size is named, with the --skip that leaves it out, and none where the size is spread or there is room left", () => {
  let seed = 7;
  const noise = () => 60 + (((seed = Math.imul(seed, 1103515245) + 12345) >>> 16) & 127);
  // Noise over all of the picture for a while, and over `rows` of it all the time.
  const busy = (from, to, rows = 0) => (t, y) => {
    page(y);
    rect(y, 270, Math.round(10 + (30 * t) % 140), 20, 12, 40);
    for (let k = 0; k < (t >= from && t < to ? y.length : rows * W); k++) y[k] = noise();
  };
  const film = screen("heavy", 12, busy(5, 7));
  const { gif, text } = made(film, { mb: 0.5 });
  assert.ok(gif.heavy.from >= 4.8 && gif.heavy.from <= 5.6 && gif.heavy.to >= 6.4 && gif.heavy.to <= 7.2 && gif.heavy.share >= 0.6, JSON.stringify(gif.heavy));
  const said = /- (\d+)% of its size is in (\d\.\d\d) s to (\d\.\d\d) s of the video\. Where that shows nothing that matters, as lines that scroll by, --skip ([\d.]+)-([\d.]+) leaves it out, and the rest gets its size\./.exec(text());
  assert.ok(said, text());
  assert.ok(Number(said[4]) <= gif.heavy.from && Number(said[5]) >= gif.heavy.to, said[0]);
  const less = made(film, { mb: 0.5, skip: `${said[4]}-${said[5]}` });
  assert.ok(less.files[0].width * less.files[0].fps > 1.2 * 320 * 5 && less.gif.heavy === undefined, JSON.stringify([less.files[0].width, less.files[0].fps, less.gif.heavy]));
  // Behind what is left out already.
  assert.match(made(film, { mb: 0.5, skip: "0-1" }).text(), /--skip 0-1,[45](\.\d)?-[67](\.\d)? leaves it out/);
  // Three quarters of it, with something to see all the time.
  const { heavy } = made(screen("heavy-more", 12, busy(5, 7, 9)), { mb: 0.5 }).gif;
  assert.ok(heavy && heavy.share > 0.6 && heavy.share < 0.95 && heavy.to - heavy.from <= 3, JSON.stringify(heavy));
  assert.equal(made(screen("spread", 6, busy(0, 6)), { mb: 0.5 }).gif.heavy, undefined);
  assert.equal(made(screen("roomy", 12, (t, y) => busy(20, 21)(t, y)), { mb: 5 }).gif.heavy, undefined);
});
