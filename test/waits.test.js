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

test("a wait in the recording is told, and with --waits all but its first seconds are left out, while every frame round it stays in its order", () => {
  const film = waiting(path.join(dir, "waits.mp4"), {});
  const plain = made(film);
  assert.equal(plain.gif.stills.length, 1);
  const [still] = plain.gif.stills;
  assert.ok(Math.abs(still.from - 2) < 0.11 && still.to > 6.5 && still.to < 7, JSON.stringify(still));
  assert.match(plain.text(), /The recording waits from 2\.\d\d s to 6\.\d\d s: nothing changes there, or no more than a caret, a spinner or a counter\. --waits 1 leaves 1 s of every wait and makes the GIF 3\.\d\d s shorter\./);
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
  assert.match(short.text(), new RegExp(`The recording waits from 2\\.\\d\\d s to 6\\.\\d\\d s: nothing changes there, or no more than a caret, a spinner or a counter\\. ${gone.toFixed(2)} s of that are left out: each wait keeps 1 s\\.`));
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
  assert.deepEqual(stills(caret), [{ from: 0, to: 8 }]);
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
const digit = (y, x, top, n, ink) => {
  [[1, 0, 3, 1], [0, 1, 1, 3], [4, 1, 1, 3], [1, 4, 3, 1], [0, 5, 1, 3], [4, 5, 1, 3], [1, 8, 3, 1]].forEach(([dx, dy, w, h], bit) => {
    if (DIGITS[n] & (1 << bit)) rect(y, x + dx, top + dy, w, h, ink);
  });
};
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
  near(stillsOf(typed), [[0, 2.4], [4, 7.2], [8, 11]], "the command");
  // Two letters, thin ones, and nothing printed.
  const two = screen("typed-two", 9, (t, y) => {
    y.fill(30);
    const n = t < 4 ? 0 : t < 4.3 ? 1 : 2;
    if (n > 0) rect(y, 20, 20, 1, 7, 200);
    if (n > 1) rect(y, 23, 23, 2, 4, 200);
    if (Math.floor(t / 0.5) % 2 === 0) rect(y, 20 + 5 * n, 20, 4, 8, 210);
  });
  near(stillsOf(two), [[0, 3.2], [4.3, 9]], "the two letters");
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
    // Between 2 and 10 s, and up to a second less at either end, where the first
    // and the last of what goes round could be something that comes or goes.
    const stills = stillsOf(film);
    assert.equal(stills.length, 1, `${name}: ${JSON.stringify(stills)}`);
    const [[from, to]] = stills;
    assert.ok(from >= 1.9 && from <= 3.1 && to >= 8.6 && to <= 10, `${name}: ${from} to ${to}`);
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

test("what is small and what goes round, by copies of a picture drawn by hand", () => {
  const [gw, gh] = [64, 36];
  // The waits in copies of so many seconds, ten a second: `cells(t)` gives what
  // stands in some of them as [x, y, brightness], `color(t)` that of one place.
  const waits = (seconds, cells, color = () => 128) => {
    const seen = new Changes();
    const times = range(0, 10 * seconds).map((k) => k / 10);
    for (const t of times) {
      const copy = new Uint8Array((gw * gh * 3) / 2).fill(128, gw * gh).fill(60, 0, gw * gh);
      for (const [x, y, value] of cells(t)) copy[y * gw + x] = value;
      copy.fill(color(t), gw * gh);
      seen.take(copy, gw, gh);
    }
    const span = { from: 0, to: seconds };
    return waitsIn(seen.within(times, span), span, { gw, gh, fps: 10 }).map((w) => [Number(w.from.toFixed(1)), Number(w.to.toFixed(1))]);
  };
  // A figure of a clock, whose cell hardly changes from one second to one next to it.
  const figure = [60, 100, 140, 145, 100, 60, 65, 100, 140];
  assert.deepEqual(waits(11, (t) => [[30, 10, t < 1 ? 60 : figure[Math.floor(t) % 9]]]), [[0, 11]], "a clock");
  // What comes within three tenths of a second is no wheel, in a part however short.
  assert.deepEqual(waits(2.6, (t) => range(20, 26).map((x) => [x, 9, Math.round(60 + 140 * Math.max(0, Math.min(1, (t - 1.1) / 0.3)))])), [[1.4, 2.6]], "a tick in a short part");
  // A cell a camera's noise lifts for a moment is nothing, three that stay are.
  assert.deepEqual(waits(8, (t) => [[12, 20, t >= 4 && t < 4.1 ? 69 : 60]]), [[0, 8]], "a cell of noise");
  assert.deepEqual(waits(8, (t) => range(12, 15).map((x) => [x, 20, t >= 4 ? 70 : 60])), [[0, 3.7], [4, 8]], "three pale cells");
  // Thin letters, a third of a second each, are something together.
  assert.deepEqual(waits(8, (t) => range(0, 4).map((k) => [10 + 6 * k, 20, t >= 4 + 0.3 * k ? 70 : 60])), [[0, 3.7], [4.9, 8]], "thin letters");
  // A coder draws a color anew by a few levels where it begins a new group.
  assert.deepEqual(waits(8, () => [], (t) => (t >= 4 ? 132 : 128)), [[0, 8]], "a color drawn anew");
  assert.deepEqual(waits(8, () => [], (t) => (t >= 4 ? 140 : 128)), [[0, 3.7], [4, 8]], "another color");
});

// ─── what is left out ──────────────────────────────────────────────────────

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
  assert.match(made(film, { mb: 0.5, skip: "0-1" }).text(), /--skip 0-1,[45]\.\d-[67](\.\d)? leaves it out/);
  // Three quarters of it, with something to see all the time.
  const { heavy } = made(screen("heavy-more", 12, busy(5, 7, 9)), { mb: 0.5 }).gif;
  assert.ok(heavy && heavy.share > 0.6 && heavy.share < 0.95 && heavy.to - heavy.from <= 3, JSON.stringify(heavy));
  assert.equal(made(screen("spread", 6, busy(0, 6)), { mb: 0.5 }).gif.heavy, undefined);
  assert.equal(made(screen("roomy", 12, (t, y) => busy(20, 21)(t, y)), { mb: 5 }).gif.heavy, undefined);
});
