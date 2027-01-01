"use strict";

// Rendering: one ffmpeg run per distinct file. Places that would get the
// same file (TikTok, Reels and Shorts, all 9:16 and inside each other's
// limits) share one encode, and the copies are made from it.
//
// The window path reaches ffmpeg's crop filter as a sendcmd file, one line
// for each frame where the window moves, and a window that moves or changes
// its size takes a second crop after the scale (fineCrops()); a padded shot is
// drawn over the cropped stream for its own stretch of time. The sound is set
// to the loudness asked for with loudnorm in two passes.
//
// Every time in this file is on the files' clock, which begins at 0 where the
// files do: for a part of a video part.js onFilesClock() has turned all that
// comes in here to it, and the length of `info` is the part's.

const fs = require("node:fs");
const path = require("node:path");
const { run, mustRun, unfinished, SHORT_FILE, opening, pickEncoder, probe, failure, refusal, saidBy, endedBy, openPicture, openSound, hearing, soundTo, standing, lastTill, fromOrigin, shownPicture, wholePicture, colorOf, colorIn, STANDS } = require("./ffmpeg");
const { SIDES, sidesSaid, sideOf, onBoth, placed, wideOf, ownSide, lopsided, asOne, onTwoSides, HELD, filling, TO_METER } = require("./tracks");
const { wayIn, NEW } = require("./folder");
const { windowPath, windowOf, shotAt, slackAt } = require("./plan");
const { shapeOf, OWNERS } = require("./places");
const { toPlain, toBt709, tableOf, tableName } = require("./hdr");

const r3 = (x) => Math.round(x * 1000) / 1000;
const even = (n) => 2 * Math.round(n / 2);
// The samples ffmpeg's AAC encoder puts before the sound.
const PRIMING = 1024;
// The fade of the sound at an end that --from or --to set, in seconds.
const CUT_FADE = 0.01;

// The frame rates platforms take, for snapping a variable or odd rate.
const RATES = [
  [24000, 1001],
  [24, 1],
  [25, 1],
  [30000, 1001],
  [30, 1],
  [48, 1],
  [50, 1],
  [60000, 1001],
  [60, 1],
];

const gcd = (a, b) => (b ? gcd(b, a % b) : a);

// The rate a video runs at. One that varies, as a screen recording's does
// (60 fps while it scrolls, a few while it is idle), is taken at its fast
// rate, ffprobe's r_frame_rate, so the fast stretches keep every frame;
// when that is not a rate a camera or a screen has (a timebase such as 1000
// or 90000), at its average.
const ownRate = (video) => (video.variable && !(video.baseFps >= 1 && video.baseFps <= 120) ? video.fps : video.baseFps || video.fps);

// The output frame rate: the video's own when it is one of RATES, halved
// while above 60, raised to 30 below 23 (the floor TikTok and Instagram
// set), and the nearest of RATES otherwise. A rate given with --fps is one
// of RATES when it is near one, else its own, to the thousandth, as a
// fraction in its lowest terms: 15 is 15, 12.5 is 25/2.
function outputRate(video, given) {
  if (given) {
    const exact = RATES.find(([n, d]) => Math.abs(n / d - given) < 0.005);
    if (exact) return { num: exact[0], den: exact[1] };
    const num = Math.round(given * 1000);
    const g = gcd(num, 1000);
    return { num: num / g, den: 1000 / g };
  }
  let f = ownRate(video);
  if (!(f > 0)) f = 30;
  while (f > 60.5) f /= 2;
  if (f < 23) return { num: 30, den: 1 };
  let best = RATES[0];
  for (const r of RATES) if (Math.abs(r[0] / r[1] - f) < Math.abs(best[0] / best[1] - f)) best = r;
  return { num: best[0], den: best[1] };
}

const rateText = (r) => (r.den === 1 ? `${r.num}` : `${r.num}/${r.den}`);
const rateValue = (r) => r.num / r.den;

// The rate of a place's own file: the run's, or for a place that takes no more
// than a lower one half of it, so that a file at 30 frames a second has every
// second frame of a video at 60 and shows none twice. A rate whose half is under
// 23, or no even share of the rate the video runs at (`own`), as 24 is none of 40
// or of 60, is held to the most the place takes.
const whole = (x) => Math.round(x) > 0 && Math.abs(x / Math.round(x) - 1) < 0.005;
function rateFor(place, rate, own = 0) {
  const { max = Infinity } = (place.limits && place.limits.fps) || {};
  if (rateValue(rate) <= max + 0.01) return rate;
  const half = rate.num % 2 ? { num: rate.num, den: rate.den * 2 } : { num: rate.num / 2, den: rate.den };
  const shares = !(own > 0) || whole(own / rateValue(half)) || whole(rateValue(half) / own);
  return shares && rateValue(half) >= 23 && rateValue(half) <= max + 0.01 ? half : { num: max, den: 1 };
}

// The places by the rate of their files, [{ rate, places }], those at the run's
// own (outputRate()) first. Which frame of the video a file shows, and where a
// part of it begins, goes by that rate.
function byRate(places, video, given) {
  const rate = outputRate(video, given);
  const groups = new Map([[rateText(rate), { rate, places: [] }]]);
  for (const place of places) {
    const own = rateFor(place, rate, ownRate(video));
    if (!groups.has(rateText(own))) groups.set(rateText(own), { rate: own, places: [] });
    groups.get(rateText(own)).places.push(place);
  }
  return [...groups.values()].filter((group) => group.places.length);
}

// Where a place's file ends when the video is longer than the place takes
// or than --seconds: at the last shot change that keeps at least 70% of
// the time allowed, else at the limit itself with a short fade. A file
// ends a tenth of a second under a place's limit, so the sound's last
// block cannot carry it over; a shot change inside that tenth or on the
// limit itself, as cut points on round seconds land, ends it there, just
// before the change (`before`), so the next shot never shows and the shot
// before it loses that tenth alone. A shot change is on a frame of the
// video, which runs at `videoFps`: a cut on a round second falls on the
// first frame at or after it, at 140.007 s for 140 s in a video at 29.97
// fps, and counts as one on the limit. The shots' times are kept to the
// millisecond, so that frame is one less than a frame past the limit, or
// the frame of the rate's grid after it; the frame after that, as 140.04
// s at 25 fps, is past the limit. `fps` is the files' rate, which the end
// is on a frame of. A change that would leave the file shorter than its place
// takes, where there is room for one that long, is passed over, and the end
// then says so (`least`). A length asked for that is that least itself, or a part
// of a frame under it, ends with the frame the least falls in: 15 s are 449.55
// frames at 29.97 a second, and a file of 449 would be refused. A video that ends
// within that frame is not cut (toLeast()).
function trimFor(place, { duration, shots, seconds, trim, fps, videoFps = fps }) {
  const lim = place.limits && place.limits.seconds;
  let max = Infinity;
  let why = null;
  // `cut`: the length from which a file is cut to one its place only recommends,
  // a little over it, as a film of a minute at 29.97 fps lasts 60.06 s.
  if (trim && lim && lim.max && (lim.hard || duration > lim.cut)) {
    max = lim.max;
    why = "place";
  }
  if (seconds && seconds < max) {
    max = seconds;
    why = "asked";
  }
  if (!(duration > max + 0.0005)) return null;
  const room = why === "place" ? max - 0.1 : max;
  const frame = 1 / (videoFps > 0 ? videoFps : fps);
  const first = Math.ceil(max / frame - 1e-6) * frame;
  const onLimit = (t) => t <= max + 1e-6 || t < max + frame - 0.0005 || t <= first + 0.0005;
  const least = lim && lim.min - room < 1 / fps ? lim.min : 0;
  // The room on a frame of the files.
  let last = r3(Math.floor(room * fps + 1e-6) / fps);
  if (last < least) {
    last = r3(Math.ceil(least * fps - 1e-6) / fps);
    if (last > duration + 0.0005) return null;
  }
  const late = shots.slice(1).map((s) => s.start).filter((t) => onLimit(t) && t >= 0.7 * room);
  const cut = late.filter((t) => t >= least).pop();
  if (cut !== undefined && cut <= room + 1e-6) return { end: r3(cut), atCut: true, why, limit: max };
  if (cut !== undefined) return { end: last, atCut: true, before: r3(cut), why, limit: max };
  return { end: last, atCut: false, why, limit: max, ...(late.length ? { least } : {}) };
}

// The size of a place's file in fit mode: the picture's own shape, as
// large as fits the place's frame, or that frame itself where the place takes
// no other size and the picture has its shape but for a few rows, as a phone's
// recording of 1170x2532 has that of 886x1920.
function fitSize(picture, place) {
  const s = Math.min(place.width / picture.w, place.height / picture.h);
  if (place.limits && place.limits.exact && Math.abs((picture.w * place.height) / (picture.h * place.width) - 1) < 0.005) return { width: place.width, height: place.height };
  return { width: Math.max(2, even(picture.w * s)), height: Math.max(2, even(picture.h * s)) };
}

// The seconds the picture is moved by so that each of its frames, at `times`,
// comes clearly nearest to one place of the file: a quarter of a place at most,
// and 0 where they do already. A video whose picture starts about half a place
// after its sound has every frame on the border between two of them, as one at
// 24 frames in Matroska has, where the sound begins 21 ms before the picture.
// Its times are whole milliseconds, so one frame went to the place before it
// and the next one to the place after, and a third of the film was left out for
// frames shown twice. `per` is how many of the video's frames a place has, or
// how often its frames stand alike to the places. Uneven times stand to them
// in no way, and stay.
function nudgeOf(times, fps) {
  if (!times || !times.length) return 0;
  for (let per = 1; per <= 8; per++) {
    let [x, y] = [0, 0];
    // The angle is 0 on a border.
    for (const t of times) {
      const angle = 2 * Math.PI * per * (t * fps - 0.5);
      x += Math.cos(angle);
      y += Math.sin(angle);
    }
    if (Math.hypot(x, y) < 0.5 * times.length) continue;
    const off = Math.atan2(y, x) / (2 * Math.PI);
    // On the border itself a frame goes to the place after it, as fps has it.
    return Math.abs(off) < 0.25 ? ((off > -1e-4 ? 0.25 : -0.25) - off) / (per * fps) : 0;
  }
  return 0;
}

// The same for the files of a run. The frames of a part come to their places as
// they are (part.js zeroOf()).
const nudgeIn = ({ info, times, fps }) => (info.cut ? 0 : nudgeOf(times, rateValue(fps)));

// Where the place of the last frame ends in a file, `info.last` being that
// frame's second.
const lastPlaceEnds = (ctx) => (Math.round((ctx.info.last + nudgeIn(ctx)) * rateValue(ctx.fps) + 1e-6) + 1) / rateValue(ctx.fps);

// The same ctx with room for the video's last frame, where the video leaves
// open how long it is shown (ffmpeg.js packetTimes()): a recording without sound
// can end with the very frame that shows the finished page. That one gets its
// place, though the file is a part of a place longer for it, but not where that
// takes it over one of the lengths in `limits`. A part has its room already
// (part.js zeroOf()), but where the video runs faster than the files: they leave
// frames out all through, and with `always` never the last one.
function roomForLast(ctx, limits = [], always = false) {
  const { info } = ctx;
  if (info.last === undefined || (info.cut && !always)) return ctx;
  const needs = lastPlaceEnds(ctx);
  if (needs <= info.duration + 0.0005 || limits.some((most) => info.duration <= most + 0.0005 && needs > most + 0.0005)) return ctx;
  return { ...ctx, info: { ...info, duration: needs } };
}

// The moment of the video that frame k of a file shows, asked for one k after
// another. ffmpeg's fps filter puts each frame of the video at the nearest
// place in the file, round(t * fps) after nudgeOf() has moved them, and the last
// one put at a place or before it is shown there; before the first, the first
// is. `times` are the frames' own (ffmpeg.js frameTimes()). Without them, as for
// a video that states none, a frame of the file shows its own moment.
//
// Each comes back as { shown, at }: which shot a frame is of goes by the
// frame of the video it shows, `shown`, and where the window is by `at`. The
// two are one while the frames of the video follow each other, so that a
// window goes on with what it is on and does not tremble round it. Where a
// frame stands (ffmpeg.js STANDS), as in a recording of a screen, the window
// goes by the file's own time, to its `end`.
function shownTimes(times, fps, end, nudge = 0) {
  if (!times || !times.length) return (k) => ({ shown: k / fps, at: k / fps });
  const place = (t) => Math.round((t + nudge) * fps + 1e-6);
  let i = 0;
  return (k) => {
    if (place(times[i]) > k) i = 0;
    while (i + 1 < times.length && place(times[i + 1]) <= k) i++;
    const shown = times[i];
    // The first frame is on show before its own time as well.
    const lead = !i && k / fps < shown;
    const from = lead ? 0 : shown;
    const to = lead ? shown : i + 1 < times.length ? times[i + 1] : Math.max(shown, end);
    return { shown, at: to - from > STANDS ? Math.min(to, Math.max(from, k / fps)) : shown };
  };
}

// Whether a frame of shot `i` shows its shot padded, at `t`: from the middle
// of the fade that leads into it.
const paddedAt = (shots, key, i, t, slack) => {
  const shown = i > 0 && t + slack < shots[i].start + shots[i].fade / 2 ? i - 1 : i;
  return shots[shown].windows[key].mode === "pad";
};

// The lines of a sendcmd file that set a filter, `name`, frame by frame: one
// for each frame where a setting changes, with those that do, and it holds
// from there on. A command at (k - 0.5) / fps reaches frame k and none before
// it. Each line ends half a frame after k: for every frame ffmpeg goes over
// each line that has begun and not ended, so lines without an end cost it the
// square of the video's length.
function commandFile(name, fps) {
  const lines = [];
  let last = null;
  const file = {
    first: null,
    set(k, now) {
      if (!file.first) file.first = now;
      if (last && Object.keys(now).every((option) => now[option] === last[option])) return;
      // Both sides of a size together, before the place.
      const sized = !last || now.w !== last.w || now.h !== last.h;
      const parts = Object.keys(now).filter((option) => (option === "w" || option === "h" ? sized : !last || now[option] !== last[option]));
      lines.push(`${Math.max(0, (k - 0.5) / fps).toFixed(4)}-${((k + 0.5) / fps).toFixed(4)} ${parts.map((option) => `${name} ${option} ${now[option]}`).join(", ")};`);
      last = now;
    },
    text: () => `${lines.join("\n")}\n`,
  };
  return file;
}

// How a file's window reaches ffmpeg: the sendcmd files by name (`files`),
// what the crop starts with (`first`), and for a window that moves the size
// it is drawn at before a second crop and what that one starts with (`fine`).
//
// A window that holds still in every shot is one crop scaled to the file. One
// that moves or zooms needs two, as a crop of a yuv420p picture sits on even
// pixels: drawn two or four times as large, a slow move would go in steps the
// eye sees. So the first crop takes two pixels more than the smallest window,
// the scale draws every crop at one size, a little larger than the file, and
// the second crop takes the file out of that at the nearest pixel, half a one
// of the file at most from where the path has it. It is drawn with a color
// for every pixel (yuv444p) for that, as only there a crop can start on an
// odd one: on even ones a slow move still went in steps of two pixels.
function cropCommands(shots, key, { fps, end, times = null, nudge = 0, picture, width, height, file = "window.cmd", second = "window-b.cmd" }) {
  const where = windowPath(shots, key, { fps, picture });
  const slack = slackAt(fps);
  const moment = shownTimes(times, fps, end, nudge);
  const frames = Math.ceil(end * fps - 1e-6);
  const wins = [];
  const moves = [false, false, false];
  let covered = null;
  let last = null;
  for (let k = 0; k < frames; k++) {
    const { shown, at } = moment(k);
    const shot = shotAt(shots, shown, slack);
    const win = where(at, shot);
    if (!win) continue;
    // Under a padded shot no window shows, so it sets nothing there.
    if (paddedAt(shots, key, shot, at, slack)) {
      covered = covered || [k, ...win];
      continue;
    }
    if (last && last.shot === shot) for (const i of [0, 1, 2]) if (Math.abs(win[i] - last.win[i]) > 1e-6) moves[i] = true;
    wins.push([k, ...win]);
    last = { shot, win };
  }
  // A file cut off before its first window is all padding.
  if (!wins.length && covered) wins.push(covered);
  const lay = moves.includes(true) ? fineCrops(wins, { picture, width, height, moves }) : null;
  const one = commandFile("crop@win", fps);
  const two = commandFile("crop@out", fps);
  for (const [k, x, y, w, h] of wins) {
    if (!lay) {
      one.set(k, { w, h, x: even(x), y: even(y) });
      continue;
    }
    const at = lay.of(x, y, w, h);
    one.set(k, at.win);
    two.set(k, at.out);
  }
  return { files: { [file]: one.text(), ...(lay ? { [second]: two.text() } : {}) }, first: one.first, fine: lay ? { width: lay.width, height: lay.height, first: two.first } : null };
}

// The two crops of windows that move or zoom: the size every first crop is
// drawn at, and for a window its first crop and the second one's place.
// Measured from the window's middle, so that a crop of whole even pixels, up
// to one off the size asked for, keeps what the window is on where it is. A
// side along which no window moves or changes (`moves`: along x, along y, in
// size) needs the first crop alone. A window as high or as wide as the picture
// leaves no pixels round it for the first crop, so in a file that zooms it is
// drawn tighter by those two pixels of the smallest window.
function fineCrops(wins, { picture, width, height, moves }) {
  const least = [Infinity, Infinity];
  const most = [0, 0];
  for (const [, , , ...size] of wins) {
    size.forEach((n, i) => {
      least[i] = Math.min(least[i], n);
      most[i] = Math.max(most[i], n);
    });
  }
  const sizes = moves[2] || most.some((n, i) => n - least[i] > 1e-6);
  const from = [picture.x, picture.y];
  const room = [picture.w, picture.h];
  const file = [width, height];
  const fine = [sizes || moves[0], sizes || moves[1]];
  // The next even size up, so that the second crop has its two pixels.
  const drawn = file.map((n, i) => (fine[i] ? 2 * Math.ceil((n * (1 + 2 / least[i])) / 2 - 1e-9) : n));
  return {
    width: drawn[0],
    height: drawn[1],
    of(x, y, w, h) {
      const fits = Math.min(1, ...[w, h].map((n, i) => (fine[i] ? (room[i] * file[i]) / (n * drawn[i]) : 1)));
      const side = (i, at, size) => {
        if (!fine[i]) return { at: even(at), size, out: 0 };
        const taken = Math.min(2 * Math.floor(room[i] / 2), Math.max(2, even((size * fits * drawn[i]) / file[i])));
        const scale = drawn[i] / taken;
        const middle = at + size / 2;
        const lo = 2 * Math.ceil(from[i] / 2);
        const hi = Math.max(lo, 2 * Math.floor((from[i] + room[i] - taken) / 2));
        const first = Math.min(hi, Math.max(lo, 2 * Math.floor((middle - file[i] / 2 / scale) / 2)));
        return { at: first, size: taken, out: Math.min(drawn[i] - file[i], Math.max(0, Math.round((middle - first) * scale - file[i] / 2))) };
      };
      const [across, down] = [side(0, x, w), side(1, y, h)];
      return { win: { w: across.size, h: down.size, x: across.at, y: down.at }, out: { x: across.out, y: down.out } };
    },
  };
}

// Many terms added up, as an ffmpeg expression: in halves, each in
// parentheses, as in a plain row every + lies one deeper than the one before
// it, and ffmpeg 9 refuses an expression more than a hundred deep.
const sumOf = (terms) => (terms.length < 3 ? terms.join("+") : `(${sumOf(terms.slice(0, terms.length >> 1))}+${sumOf(terms.slice(terms.length >> 1))})`);

// The stretches of time, as an ffmpeg expression, when a shape's shots are
// padded, from half a frame before the first frame that shows one so to half
// a frame before the first that does not. A switch inside a cut's fade
// happens halfway through it.
function padExpression(shots, key, { fps, end, times = null, nudge = 0 }) {
  const slack = slackAt(fps);
  const moment = shownTimes(times, fps, end, nudge);
  const frames = Math.ceil(end * fps - 1e-6);
  const spans = [];
  let open = false;
  for (let k = 0; k < frames; k++) {
    const { shown, at: t } = moment(k);
    const padded = paddedAt(shots, key, shotAt(shots, shown, slack), t, slack);
    if (padded === open) continue;
    const at = k === 0 ? 0 : (k - 0.5) / fps;
    if (padded) spans.push([at, 1e9]);
    else spans[spans.length - 1][1] = at;
    open = padded;
  }
  // A file cut off before its first padded shot has none.
  return sumOf(spans.map(([a, b]) => `gte(t,${a.toFixed(4)})*lt(t,${b.toFixed(4)})`)) || "0";
}

// A color as the files store it: BT.709's brightness and two color
// differences in TV range, each rounded, as the film's own color is by what
// made it. ffmpeg's conversion cuts them off instead, so that a band of
// #eeeee9 came out as 238, 238, 231 beside a film's ground of 238, 238, 233.
function storedColor(hex) {
  const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255);
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return [16 + 219 * y, 128 + (224 * (b - y)) / 1.8556, 128 + (224 * (r - y)) / 1.5748].map(Math.round);
}

// The filters that keep the frames of a part (part.js onFilesClock()), from the
// one on show where it begins to the one before its end, where the reading of
// the video stops, on a clock of a microsecond, as an AVI's own ticks once a
// frame.
function partFrames(info) {
  const { read, still } = info.cut;
  if (still) return standing(info, { shown: read.from + 0.001, lasts: info.duration });
  const ends = [read.from === null ? "" : `start=${read.from.toFixed(4)}`, read.to === null ? "" : `end=${read.to.toFixed(4)}`].filter(Boolean);
  return [`setpts=PTS-${fromOrigin(info)}/TB`, "settb=AVTB", ...(ends.length ? [`trim=${ends.join(":")}`] : [])];
}

// The table of colors a video goes through (hdr.js), in the work folder,
// where ffmpeg runs, from the first graph that asks for it on.
function putTable(work, kind) {
  const file = path.join(wayIn(work), tableName(kind));
  if (!fs.existsSync(file)) fs.writeFileSync(file, tableOf(kind), NEW);
}

// The first filters of a run's graph: the frames of the video at the places a
// file has for them, from its beginning to its end.
function placedFrames(job, ctx) {
  const { info } = ctx;
  const v = info.video;
  const { trim, fps } = job;
  // Its times from the video's origin, as every run that reads it counts,
  // and every frame at the size it is shown, square pixels made of ones
  // that are not, and a frame of another size or format scaled to the
  // first's (ffmpeg.js); an interlaced picture field by field, and then
  // made whole.
  const nudge = nudgeIn(ctx);
  // Whether the last frame has to be told to stand to the end (ffmpeg.js
  // lastTill()), which moves the others to their places as well.
  const open = info.last !== undefined;
  const prep = info.cut ? partFrames(info) : open ? [`setpts=PTS-${fromOrigin(info)}/TB`, "settb=AVTB"] : [`setpts=PTS-${(Number(fromOrigin(info)) - nudge).toFixed(6)}/TB`];
  prep.push(v.interlaced ? wholePicture(info) : shownPicture(info, ":flags=lanczos"));
  if (open) prep.push(lastTill(info.last, Math.max(info.duration, lastPlaceEnds(ctx)), nudge));
  // A picture that starts after the sound starts on its first frame,
  // held, so the two stay together, and one that ends before the sound
  // holds its last frame to the end of the sound (job.hold seconds).
  prep.push(`fps=${rateText(fps)}:start_time=0`);
  // So does the last frame of a part, where it stands to the part's end.
  const hold = info.cut ? info.duration : open ? 0 : job.hold;
  if (hold > 0) prep.push(`tpad=stop_mode=clone:stop_duration=${hold.toFixed(4)}`);
  // An end on a shot change goes to its place with that shot's first frame.
  const end = trim ? trim.end + (trim.atCut && trim.before === undefined ? nudge : 0) : info.duration;
  if (trim || info.cut) prep.push(`trim=end=${end.toFixed(4)}`);
  return prep;
}

// The black bars round a picture, or what lies round a part of it, cut away.
const cutTo = (picture, v) => (picture.x || picture.y || picture.w !== v.displayWidth || picture.h !== v.displayHeight ? `crop=${picture.w}:${picture.h}:${picture.x}:${picture.y},` : "");

// The graph of a GIF's frames, ending in [v]: red, green and blue, a byte each,
// `width` by `height`, with the colors as the files have them (hdr.js for HDR and
// Display P3).
function frameGraph({ width, height, ...job }, ctx) {
  const { info, picture, work } = ctx;
  const stored = colorOf(info.video);
  if (stored.kind) putTable(work, stored.kind);
  return `[0:${info.video.index}]${placedFrames(job, ctx).join(",")},${cutTo(picture, info.video)}scale=${width}:${height}:flags=lanczos+accurate_rnd+full_chroma_int${colorIn(stored)}${stored.kind ? `,${toPlain(stored.kind)}` : ""},format=rgb24[v]`;
}

// The picture part of a run's filter graph, ending in [v].
function videoGraph(job, ctx) {
  const { info, picture, shots, pad, work } = ctx;
  const v = info.video;
  const { key, width: OW, height: OH, mode, trim, fps } = job;
  const parts = [];
  const prep = placedFrames(job, ctx);
  // The last scale also turns the colors into BT.709 in TV range, which
  // every output is tagged with, when the source stores them another way
  // (ffmpeg.js colorOf()). One that does so and does not say it is said to:
  // from version 7.1 on overlay gives its two pictures one matrix, and took
  // it for BT.601 beside the ground of a padded one. HDR is turned into
  // ordinary color right after that scale, at the size it gives (hdr.js), and
  // a second scale stores it; Display P3 and BT.2020 are, once it has stored them.
  const stored = colorOf(v);
  const asIs = !stored.rgb && !stored.kind && stored.matrix === "bt709" && !stored.full;
  if (stored.hdr) putTable(work, stored.kind);
  const plain = stored.hdr ? `,${toPlain(stored.kind)},scale=flags=accurate_rnd` : "";
  const wide = Boolean(stored.kind) && !stored.hdr;
  const color = asIs ? "" : `${colorIn(stored)}${plain}:out_color_matrix=bt709:out_range=tv${wide ? `,${toBt709(stored.kind)}` : ""}`;
  if (asIs && !stored.named) prep.push("setparams=colorspace=bt709:range=tv");
  const scaleTo = (w, h, how = "") => `scale=${w}:${h}${how}:flags=lanczos${color && `+accurate_rnd${color}`}`;
  // A size that follows from the picture's shape, in even numbers where the filter
  // that turns its colors takes no others.
  const byShape = (how) => `:force_original_aspect_ratio=${how}${wide ? ":force_divisible_by=2" : ""}`;
  const bars = cutTo(picture, v);
  // Every file is tagged BT.709 in the graph itself: ffmpeg 8 takes a
  // frame's own tags over -color_primaries and -color_trc, and writes
  // them as unknown when the graph leaves them so.
  const finish = ["setsar=1", "format=yuv420p", "setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv"];
  // What comes beside an HDR picture, on the screen and the room its colors are
  // made for: ffmpeg writes it into the file from 7.1 on, where it is no longer
  // so. All of it goes, captions a broadcast has there too, as the filter knows
  // each kind only from some version on (the room's, amve, not in 4.4).
  if (stored.hdr) finish.push("sidedata=mode=delete");
  if (trim && !trim.atCut) finish.push(`fade=t=out:st=${Math.max(0, trim.end - 0.5).toFixed(4)}:d=0.5`);

  // A padded picture: the whole of it, as large as fits, on a blurred and
  // darkened copy of itself or on a color. The color is given as the files
  // store it (storedColor()): ffmpeg 4.4's pad and color filters turn a color
  // into YUV by BT.601, which shows a brand's background darker and greener
  // than asked.
  const padChain = (input, output) => {
    if (pad.kind === "color") {
      const [y, u, v] = storedColor(pad.hex);
      return [
        `color=c=black:s=${OW}x${OH}:r=${rateText(fps)},format=yuv420p,lutyuv=y=${y}:u=${u}:v=${v},setparams=colorspace=bt709:range=tv[${output}c]`,
        `[${input}]${bars}${scaleTo(OW, OH, byShape("decrease"))}[${output}s]`,
        `[${output}c][${output}s]overlay=x=(W-w)/2:y=(H-h)/2:shortest=1[${output}]`,
      ];
    }
    // The blur runs on a small plane, and on one thread of its own: ffmpeg's
    // gblur, 4.4's and 8's, writes zeros into a plane that has fewer rows
    // than the threads it splits it among, which shows as green patches,
    // and ffmpeg gives a graph as many threads as the machine has.
    const bw = Math.max(16, even(OW / 8));
    const bh = Math.max(16, even(OH / 8));
    return [
      `[${input}]${bars}split=2[${output}f][${output}b]`,
      `[${output}b]scale=${bw}:${bh}${byShape("increase")}:flags=bilinear${color},crop=${bw}:${bh},gblur=sigma=5:threads=1,eq=brightness=-0.06:saturation=0.85,scale=${OW}:${OH}:flags=bicubic[${output}g]`,
      `[${output}f]${scaleTo(OW, OH, byShape("decrease"))}[${output}s]`,
      `[${output}g][${output}s]overlay=x=(W-w)/2:y=(H-h)/2[${output}]`,
    ];
  };

  if (mode === "fit") {
    parts.push(`[0:${v.index}]${prep.join(",")},${bars}${scaleTo(OW, OH)},${finish.join(",")}[v]`);
    return { graph: parts.join(";"), commands: null };
  }
  const modes = new Set(shots.map((s) => s.windows[key].mode));
  const following = modes.has("follow");
  // The whole picture in every shot. Beside a window that zooms, a full one
  // is a window of the whole picture.
  if (modes.has("full") && !following) {
    parts.push(`[0:${v.index}]${prep.join(",")},${bars}${scaleTo(OW, OH)},${finish.join(",")}[v]`);
    return { graph: parts.join(";"), commands: null };
  }
  const padded = modes.has("pad");
  const when = { fps: rateValue(fps), end: trim ? trim.end : info.duration, times: ctx.times || null, nudge: nudgeIn(ctx) };
  const crops = following ? cropCommands(shots, key, { ...when, picture, width: OW, height: OH, file: job.cmdFile, second: job.cmdFile.replace(/\.cmd$/, "-b.cmd") }) : null;
  // The window, which a smaller one in crop.json zooms into. When a
  // command gives it another size, ffmpeg 4.4's crop sets the size of the
  // link after it to the new one, so a scale right after it sees no change
  // and goes on reading the frames as the old size. A filter between the
  // two keeps that link as it was, and scale starts again on the new size.
  // Each crop has its commands right before it, in a file of its own: with one
  // file before both, a frame on its way to the second crop would get the
  // place of the frame after it.
  const windowChain = () => {
    const [one, two] = Object.keys(crops.files);
    const { w, h, x, y } = crops.first;
    const first = `sendcmd=f=${one},crop@win=w=${w}:h=${h}:x=${x}:y=${y},setsar=1`;
    if (!crops.fine) return `${first},${scaleTo(OW, OH)}`;
    const then = crops.fine.first;
    return `${first},${scaleTo(crops.fine.width, crops.fine.height)},format=yuv444p,sendcmd=f=${two},crop@out=w=${OW}:h=${OH}:x=${then.x}:y=${then.y}`;
  };
  if (following && !padded) {
    parts.push(`[0:${v.index}]${prep.join(",")},${windowChain()},${finish.join(",")}[v]`);
  } else if (padded && !following) {
    parts.push(`[0:${v.index}]${prep.join(",")}[p0]`, ...padChain("p0", "pd"), `[pd]${finish.join(",")}[v]`);
  } else {
    parts.push(`[0:${v.index}]${prep.join(",")},split=2[c0][p0]`);
    parts.push(`[c0]${windowChain()}[cf]`);
    parts.push(...padChain("p0", "pd"));
    parts.push(`[cf][pd]overlay=x=0:y=0:enable='${padExpression(shots, key, when)}',${finish.join(",")}[v]`);
  }
  return { graph: parts.join(";"), commands: crops && crops.files };
}

// The trims that keep the sound of a file that ends at `end`, 0 where it goes
// on to the end of the video. That of a part begins and ends where --from and
// --to say, to the sample, while its picture's first frame may start a moment
// before and its last one end a moment after.
function soundWithin(info, end) {
  const { from = null } = info.cut ? info.cut.sound : {};
  if (info.cut) return [`atrim=start=${Math.max(0, from ?? 0).toFixed(6)}:end=${soundTill(info, end).toFixed(6)}`];
  return end ? [`atrim=end=${end.toFixed(4)}`] : [];
}

// The last second of the sound such a file has.
function soundTill(info, end) {
  const { to = null } = info.cut ? info.cut.sound : {};
  return Math.min(end || info.duration, to ?? Infinity, soundTo(info).end);
}

// Where the graph of such a file's sound begins, its times from the video's origin,
// as every run that reads it counts: the one sound track heard, or several as one
// (tracks.js), which are `before` the chain, each from an input of its own, as
// openSound() gives them. Returns { before, input, chain }.
function soundFrom(info, end) {
  const heard = hearing(info);
  if (heard.length < 2) return { before: "", input: `[0:${info.audio.index}]`, chain: [placed(info.audio), `asetpts=PTS-${fromOrigin(info)}/TB`, ...soundWithin(info, end), info.audio.side ? onBoth(info.audio.side) : ""].filter(Boolean) };
  return { before: `${asOne(heard, { start: Number(fromOrigin(info)), seconds: soundTill(info, end), out: "heard", inputs: [...heard.keys()] })};`, input: "[heard]", chain: soundWithin(info, end) };
}

// The loudness of the sound over [0, end), measured by loudnorm's first
// pass. Returns its numbers, or null when there is no sound to measure.
async function measureLoudness(info, { end, lufs, work }) {
  if (!info.audio) return null;
  const { before, input, chain: begins } = soundFrom(info, end);
  const chain = [...begins, "aformat=channel_layouts=stereo", `loudnorm=I=${lufs}:TP=-1:LRA=11:print_format=json`].join(",");
  const graph = before ? ["-filter_complex", `${before}${input}${chain}[a]`, "-map", "[a]"] : ["-map", `0:${info.audio.index}`, "-af", chain];
  const r = await mustRun(["-nostats", "-loglevel", "info", ...openSound(info), "-vn", "-sn", "-dn", ...graph, "-f", "null", "-"], "Measuring the sound", { cwd: work });
  const m = /\{\s*"input_i"[\s\S]*?\}/.exec(saidBy("loudnorm", r.stderr));
  if (!m) throw new Error("Measuring the sound: loudnorm printed no measurement");
  const raw = JSON.parse(m[0]);
  const num = (k) => (/inf/.test(String(raw[k])) ? -Infinity : Number(raw[k]));
  return { i: num("input_i"), tp: num("input_tp"), lra: num("input_lra"), thresh: num("input_thresh"), offset: Number(raw.target_offset) };
}

// The `side` each sound track heard is on, where it is on one of its two alone or they take
// each other away (tracks.js sideOf()), and those of a left and a right one that belong on
// `both` (lopsided()), over [0, end): each by the track's index in the file. No reading
// that fails stops a run for it: such a track is heard as it is.
async function sidesOf(info, { end, work }) {
  const till = soundTo(info).late.length ? soundTill(info, end) : end;
  const heard = hearing(info);
  const told = await Promise.all(
    heard.map(async (audio) => {
      const own = ownSide(audio, heard);
      if (!own && wideOf(audio) !== 2) return [];
      const alone = { ...info, audio, heard: [audio] };
      const chain = [...soundFrom(alone, till).chain, ...(own ? [onTwoSides({ channels: 1 })] : []), SIDES].join(",");
      const r = await run(["-hide_banner", "-nostdin", "-nostats", "-loglevel", "info", ...openSound(alone), "-vn", "-sn", "-dn", "-map", `0:${audio.index}`, "-af", chain, "-f", "null", "-"], { cwd: work, held: info.held });
      const levels = r.code === 0 ? sidesSaid(r.stderr) : [];
      return levels.length === 4 ? levels : [];
    }),
  );
  const side = heard.flatMap((one, n) => (wideOf(one) === 2 && told[n].length && sideOf(told[n]) ? [[one.index, sideOf(told[n])]] : []));
  return { side: new Map(side), both: new Map(lopsided(heard, told.map(([level = NaN]) => level)).map(({ index }) => [index, true])) };
}

// How loud each of several sound tracks heard as one is in the video, over [0, end), in LUFS,
// or null for one in which nothing is heard: for the note on them. No meter that
// fails stops a run for it: the note goes without.
async function trackLevels(info, { end, work }) {
  // Each as far as the one sound goes, where the times of one jump past that.
  const till = soundTo(info).late.length ? soundTill(info, end) : end;
  const heard = hearing(info).map((one) => ({ ...one, side: null, both: false }));
  const levels = await Promise.all(
    heard.map(async (audio) => {
      const alone = { ...info, audio, heard: null };
      const chain = [...soundFrom(alone, till).chain, onTwoSides({ ...audio, own: ownSide(audio, heard) }), TO_METER, "ebur128=framelog=verbose"].join(",");
      const r = await run(["-hide_banner", "-nostdin", "-nostats", "-loglevel", "info", ...openSound(alone), "-vn", "-sn", "-dn", "-map", `0:${audio.index}`, "-af", chain, "-f", "null", "-"], { cwd: work, held: info.held });
      const said = saidBy("ebur128", r.stderr);
      const m = /I:\s*(-?inf|nan|-?[\d.]+)/.exec(said.slice(said.indexOf("Integrated loudness:")));
      if (r.code !== 0 || !m) return undefined;
      return Number(m[1]) > -70 ? Number(m[1]) : null;
    }),
  );
  return levels.includes(undefined) ? null : levels;
}

// EBU R128 loudness of a finished file, as ffmpeg's ebur128 meter reads
// it: integrated loudness (LUFS) and true peak (dBTP), the loudness null
// for silence. The meter logs a line for every tenth of a second at the
// level framelog names; verbose keeps them out of -loglevel info, in
// ffmpeg 4.4 as in 8 (4.4 has no quiet level for framelog). A meter that
// fails or prints no summary stops the run: sound it could not measure is
// not silent. `what` names the file for the error, and `info` is what
// probe() says of one an earlier run left; the run's own are MP4s.
async function loudnessOf(file, work, what = path.basename(file), info = { file, demuxer: "mov" }) {
  const r = await run(["-hide_banner", "-nostdin", "-nostats", "-loglevel", "info", ...opening(info), "-vn", "-sn", "-dn", "-af", "ebur128=peak=true:framelog=verbose", "-f", "null", "-"], { cwd: work, held: info.held });
  const summary = saidBy("ebur128", r.stderr);
  const at = summary.indexOf("Integrated loudness:");
  if (r.code !== 0 || at < 0) {
    const said = failure(r.stderr);
    throw new Error(`Measuring the sound of ${what}: ffmpeg ${r.signal ? endedBy(r.signal) : r.code !== 0 ? `failed${said ? `: ${said}` : ""}` : "printed no loudness"}`);
  }
  const tail = summary.slice(at);
  const read = (label) => {
    const m = new RegExp(`${label}:\\s*(-?inf|-?[\\d.]+)`).exec(tail);
    return m ? (/inf/.test(m[1]) ? -Infinity : Number(m[1])) : null;
  };
  const i = read("I");
  const tp = read("Peak");
  if (i === null) throw new Error(`Measuring the sound of ${what}: ffmpeg printed no loudness`);
  return { integrated: Number.isFinite(i) && i > -70 ? i : null, truePeak: Number.isFinite(tp) ? tp : null };
}

// What loudnorm's second pass is given for sound that measured
// `measured`, held under `ceiling` dBTP and asked for `aim` LUFS: the
// target (`target`, `ceiling`, `lra`, the range it keeps), and the
// measurement, `i`, `tp`, `thresh`, `range`, once the sound is raised by
// `gain` dB (turned down by one under 0). null for sound too quiet to set,
// under -70 LUFS.
//
// `why` is why loudnorm sets a sound dynamically rather than with one gain, as
// its own code decides, 4.4 and 9 alike: "peaks" when one gain would put the
// true peak over the ceiling, "wide" when the loudness range is wider than the
// most it keeps, which is 20 LU here, else null. Such a sound comes to loudnorm
// raised to its target already: what follows digital silence loudnorm leaves as
// loud as it comes, to raise it by half a dB a second from there, so a quiet
// talk that began 4 seconds into a recording came out 20 LU too quiet and was
// not up to its target 40 seconds on.
//
// For the rest loudnorm takes a loudness and a gate under 0 alone, so sound
// measured louder, as a square wave at full scale is, is turned down first to
// -1 LUFS; and it takes a range of 0 LU, as a hum's, a tone's or one short
// sound's is, for one nobody measured, so `range` is 0.1 LU at least.
function loudnormInput(measured, ceiling, aim) {
  if (!measured || !Number.isFinite(measured.i) || !(measured.i > -70)) return null;
  const hundredth = (x) => Math.round(x * 100) / 100;
  const target = Math.round(aim * 10) / 10;
  const top = Number(ceiling.toFixed(1));
  const lra = Math.min(20, Math.max(7, Math.ceil(measured.lra + 1)));
  const toTarget = target - measured.i;
  const why = Number.isFinite(measured.tp) && hundredth(measured.tp + toTarget) > top ? "peaks" : measured.lra > lra ? "wide" : null;
  const gain = hundredth(why ? toTarget : -Math.max(0, ...[measured.i, measured.thresh].map((x) => (x >= 0 ? x + 1 : 0))));
  return { why, gain, target, ceiling: top, lra, range: Math.max(0.1, measured.lra), i: hundredth(measured.i + gain), tp: Number.isFinite(measured.tp) ? hundredth(measured.tp + gain) : -99, thresh: hundredth(measured.thresh + gain) };
}

// The sound's filter graph, ending in [a], or null. `ceiling` is the true
// peak loudnorm holds the sound under, in dBTP, and `aim` the loudness it
// is asked for, the target unless an earlier try missed it.
const soundEnd = (end) => Math.max(1, Math.floor(end * 48000) - PRIMING);
function audioGraph(job, ctx, measured, ceiling = -2, aim = ctx.lufs) {
  const { info } = ctx;
  if (!info.audio) return null;
  const { before, input, chain } = soundFrom(info, job.trim ? job.trim.end : 0);
  // One channel goes to both sides at the level it has, as a player gives it: a plain
  // change of the layout takes 3 dB from it, which no loudness set here makes up for.
  if (ctx.lufs === null && !before && info.audio.channels === 1) chain.push(onTwoSides({ channels: 1 }));
  // Sound that starts after the picture starts with silence, so the two
  // stay together, and so does one that lacks a part of itself on the way.
  // More than two channels are mixed in floats where no loudness is set: in whole numbers
  // ffmpeg turns each of them down so that no sum can go over full scale, which took 6 to
  // 10 dB from a sound in PCM or FLAC and nothing from the same one in AAC. Then what is a
  // sum, of channels or of tracks, is held under full scale, as nothing behind it is.
  chain.push(`aresample=first_pts=0${before ? "" : filling(info.audio)}`, `aformat=${ctx.lufs === null ? "sample_fmts=fltp:" : ""}channel_layouts=stereo`);
  if (ctx.lufs === null && (before || info.audio.channels > 2)) chain.push(HELD);
  const n = loudnormInput(measured, ceiling, aim);
  if (n) {
    if (n.gain) chain.push(`volume=${n.gain.toFixed(2)}dB`);
    chain.push(`loudnorm=I=${n.target}:TP=${ceiling.toFixed(1)}:LRA=${n.lra}:measured_I=${n.i}:measured_TP=${n.tp}:measured_LRA=${n.range}:measured_thresh=${n.thresh}:offset=${Number.isFinite(measured.offset) ? measured.offset : 0}:linear=true:print_format=json`);
  }
  // The AAC encoder starts with 1024 samples of its own (priming), which
  // an edit list would hide; without one they play first. So the first
  // 1024 samples of the sound go, and the rest lands on its frame, the
  // file no longer than its picture.
  // The sound also ends where the picture does, the priming counted, and in a
  // file for a place that asks for a sound track it goes on till there, silent
  // where the video's own ends first. So do the video itself's, whose loudness is not
  // measured, and one in which nothing is heard: a sound that begins after the file
  // ends leaves no sample to encode. One that ends within the priming leaves none
  // either, so each has one at least.
  const end = job.trim ? job.trim.end : info.duration;
  const nothing = Boolean(measured) && measured.i === -Infinity && measured.tp === -Infinity;
  // Timestamps are counted again from the samples, since loudnorm's
  // frames can leave gaps that would lengthen the track.
  chain.push("aresample=48000", `atrim=start_sample=${PRIMING}`, "asetpts=N/SR/TB", `apad=whole_len=${job.needsSound || nothing || (job.places || []).some((place) => place.whole) ? soundEnd(end) : 1}`, `atrim=end_sample=${soundEnd(end)}`);
  if (job.trim) {
    const d = job.trim.atCut ? 0.15 : 0.5;
    chain.push(`afade=t=out:st=${Math.max(0, job.trim.end - d - PRIMING / 48000).toFixed(4)}:d=${d}`);
  }
  // Where --from and --to cut the sound it goes to silence over a hundredth of
  // a second, too short to be heard, so that no cut inside a wave clicks.
  const { from = null, to = null } = info.cut ? info.cut.sound : {};
  if (from !== null) chain.push(`afade=t=in:st=${Math.max(0, from - PRIMING / 48000).toFixed(6)}:d=${CUT_FADE}`);
  if (to !== null && !job.trim) chain.push(`afade=t=out:st=${Math.max(0, to - CUT_FADE - PRIMING / 48000).toFixed(6)}:d=${CUT_FADE}`);
  return `${before}${input}${chain.join(",")}[a]`;
}

// A track of silence as long as a file, for a place that refuses a video without
// a sound track. No input is read for it.
const silentGraph = (end) => `anullsrc=channel_layout=stereo:sample_rate=48000,atrim=end_sample=${soundEnd(end)}[a]`;

// The most bits a second a picture of that many pixels may take for a moment, where its
// place says nothing of it.
const mostBits = (pixels) => (pixels > 2_200_000 ? 40_000_000 : pixels > 1_000_000 ? 20_000_000 : 12_000_000);

// The encoder's settings: x264 by quality with a ceiling on the bit rate,
// two B-frames and a closed GOP of two seconds, as YouTube recommends; the
// others by bit rate, and x264 too where the place asks for one (`aim`), at no
// higher `level` than it takes. -use_editlist 0 with negative composition offsets
// keeps the file free of edit lists (Instagram refuses them, YouTube asks
// for none) without moving the first frame.
// `floor` asks for a steady bit rate, padded where the picture needs
// less, for a file that has to reach a least size.
// A file made to a size by its bit rate (`bitrate`) may take as many bits for a
// moment as one made by quality: the whole of it is held to the size, and no second
// of it, but for one that stayed over its size so (`held`). The video itself (`whole`)
// goes to no place that wants its key frames two seconds apart, and has them up to ten
// apart, as x264 does by itself: on a screen that mostly stands still they are most of
// what a file weighs. Both together held 4 to 7 dB (xpsnr) more of three screen
// recordings in the same megabyte. Nor does it go to one that asks for two B-frames:
// x264's own three held up to 0.8 dB more.
// Both the video itself and a file made to a size look farther for what moved (`far`):
// x264 looks 16 pixels round about by itself, and a page that scrolls moves by more from
// one frame to the next. Four recordings held 0.5, 0.6, 2.7 and 8.6 dB more so in the same
// two passes, the most where a phone's list scrolls, in 7 to 12 percent more time (on
// leaves in the wind in half as much again).
function videoArgs({ encoder, fps, maxrate, aim = 0, level = null, bitrate, crf = 0, held = false, floor = false, whole = false, pass, passlog, height, width }) {
  const gop = String(Math.max(1, Math.round(rateValue(fps) * (whole ? 10 : 2))));
  const far = whole || (bitrate && !floor);
  const pixels = width * height;
  const typical = pixels > 2_200_000 ? 16_000_000 : pixels > 1_000_000 ? 8_000_000 : 5_000_000;
  if (encoder.name === "libx264") {
    const args = ["-c:v", "libx264", "-preset", "medium", "-profile:v", "high", ...(whole ? [] : ["-bf", "2"]), ...(far ? ["-me_method", "umh", "-subq", "8", "-me_range", "64"] : []), "-g", gop, "-keyint_min", String(Math.max(1, Math.round(rateValue(fps) / 2)))];
    if (floor) args.push("-b:v", String(bitrate), "-minrate", String(bitrate), "-maxrate", String(bitrate), "-bufsize", String(bitrate), "-x264-params", "nal-hrd=cbr");
    else if (bitrate && held) args.push("-b:v", String(bitrate), "-maxrate", String(bitrate), "-bufsize", String(Math.ceil(bitrate / 2)));
    else if (bitrate) args.push(...(crf ? ["-crf", crf.toFixed(1)] : ["-b:v", String(bitrate)]), "-maxrate", String(Math.max(maxrate, bitrate)), "-bufsize", String(Math.max(maxrate, bitrate) * 2));
    else args.push(...(aim ? ["-b:v", String(aim)] : ["-crf", "20"]), "-maxrate", String(maxrate), "-bufsize", String(maxrate * 2));
    if (level) args.push("-level", level);
    if (pass) args.push("-pass", String(pass), "-passlogfile", passlog);
    return args;
  }
  const rate = String(bitrate || aim || Math.min(maxrate, typical * (rateValue(fps) > 40 ? 1.5 : 1)));
  // Cisco's encoder goes no coarser than 42 by itself, and past a low rate for it: three
  // recordings came out at 1.5 to 4.4 times the bits they were to take, and at 1.1 to 1.7
  // times with its rate mode and the whole range.
  const open = encoder.name === "libopenh264" && bitrate && !floor ? ["-rc_mode", "bitrate", "-qmin", "12", "-qmax", "51"] : [];
  return ["-c:v", encoder.name, "-b:v", rate, "-maxrate", rate, ...(floor ? ["-minrate", rate] : []), "-bf", encoder.name === "h264_videotoolbox" ? "2" : "0", "-g", gop, ...open];
}

// The mean quantizer of a first pass over which its picture has too many pixels for its
// bits, and the one a smaller picture is made for. x264's own scale ends at 51: over it
// whole blocks of a picture are left as they were, so what stood there before stays, and
// letters are mud. A first pass looks no farther than 16 pixels for what moved, and a page
// that scrolls had 53 there and 36 in the last pass, in the size that held the most of it.
// So it is heard only where it is far over, which spares a picture that is much too large
// its long last pass.
const STARVED = 60;
const FED = 55;
// The last pass tells it, by how much of its picture moves, the share of its blocks that are
// coded anew (`moves`): a hundredth to a twentieth of a recording of a screen, a quarter and
// more of a film from the hand. Letters that stand still keep their edges at a coarse
// quantizer, and a picture that moves as a whole is spoiled by one. Nineteen films were made
// in five to seven sizes at the same bits: the size that held the most (xpsnr) had a mean
// quantizer of 42 to 48 where a fiftieth or less moved, and of 35 to 39 where a quarter did.
// By this one a file holds 0.14 dB less than in its best size in the mean, by the same aim
// for all 0.34 less, and up to 2.
const fedBy = (moves) => Math.min(45, Math.max(36, 31 - 10 * Math.log10(Math.max(moves, 1e-3))));
// How far over it a picture of its own size is made smaller, and one that was made smaller
// already: of that more moves, so its aim runs on ahead of it, and each step takes a last
// pass. This many spare one step in four and lose nothing.
const OVER = { own: 3, smaller: 6 };
// A place takes its picture in one size, so a file for one that has too few bits for its
// pixels is made all the same, and says so. The mean quantizer of the last pass tells it,
// where the first pass's does not: of three recordings seen by eye, small letters were gone
// at 52, whole lines at 58, and all of it could be read at 49. Each doubling of the bits
// took nine off it at the least, so with those that bitsWanted() names it is 45 or less.
const POOR = 50;
const bitsWanted = (bits, quantizer) => bits * 2 ** ((quantizer - 45) / 9);
// One at this mean quantizer or less looks like the video it is made from.
const FINE = 26;
// The least shorter side a picture is made smaller to.
const SIDE_LEAST = 144;

// What the statistics x264 left of a pass say: the mean quantizer of its frames, 0 where
// there are none, the bits they took, the share of those that went to the tenth of the
// frames that took the most (`peaks`): of strong grain 0.11 to 0.49, of slides and of
// screens that mostly stand still 0.63 to 0.9; and the share of their blocks that were
// coded anew and not left as they stood (`moves`).
function passStatistics(file) {
  const frames = [];
  let sum = 0;
  let coded = 0;
  let blocks = 0;
  for (const [, q, tex, mv, misc, intra, inter, skipped] of fs.readFileSync(file, "latin1").matchAll(/ q:(\d+(?:\.\d+)?) .*? tex:(\d+) mv:(\d+) misc:(\d+) imb:(\d+) pmb:(\d+) smb:(\d+) /g)) {
    sum += Number(q);
    frames.push(Number(tex) + Number(mv) + Number(misc));
    coded += Number(intra) + Number(inter);
    blocks += Number(intra) + Number(inter) + Number(skipped);
  }
  const total = (some) => some.reduce((all, one) => all + one, 0);
  const bits = total(frames);
  const most = total(frames.sort((a, b) => b - a).slice(0, Math.ceil(frames.length / 10)));
  return { quantizer: frames.length ? sum / frames.length : 0, bits, peaks: bits ? most / bits : 0, moves: blocks ? coded / blocks : 0 };
}

// The quality (x264's crf) for a pass whose bits are to be halved `halves` times, or doubled
// where that is under 0: of ten recordings 6 to 10 more in it halved those of a first pass.
const HALF = 8;
const coarser = (crf, halves, half = HALF) => Math.min(51, Math.max(10, crf + half * halves));

// The size a picture is made smaller to by the mean quantizer of its first pass, or of its
// last one, which says how much of it `moves`; null where it has bits enough or is as small
// as it gets. Half as many pixels a side take about 17 off it.
function smallerSize(size, quantizer, moves = null, over = OVER.own) {
  const aim = moves === null ? FED : fedBy(moves);
  return quantizer > (moves === null ? STARVED : aim + over) ? smallerBy(size, 2 ** ((aim - quantizer) / 17)) : null;
}
// One that came out too small again: what its first pass foretells of the last one's mean
// quantizer lies under the one it was made smaller for, so it is made larger, and stays
// smaller than the size that had too few bits, `above`. Null where that is next to nothing.
function largerSize({ width, height }, foretold, above, moves) {
  const aim = fedBy(moves);
  const by = Math.min(2 ** ((aim - foretold) / 17), (above.width * 0.9) / width);
  return foretold < aim - 2 && by > 1.05 ? { width: even(width * by), height: even(height * by) } : null;
}
function smallerBy({ width, height }, scale) {
  const by = Math.max(Math.min(0.9, scale), Math.min(1, SIDE_LEAST / Math.min(width, height)));
  const size = { width: Math.max(2, even(width * by)), height: Math.max(2, even(height * by)) };
  return size.width < width && size.height < height ? size : null;
}

// A bit rate as a person reads it, in kb/s for a small one of a size asked for.
const rateWords = (rate, asked) => (asked && rate < 995_000 ? `${Math.round(rate / 1000)} kb/s` : `${(rate / 1e6).toFixed(2)} Mb/s`);

// How much of a file was made, for one that was over its size by then.
const soFar = (seconds) => (seconds < 1 ? "within its first second" : `after its first ${seconds.toFixed(1)} s`);
// Bytes as a person reads them: KB under a megabyte, MB, then GB, each a
// thousand times the one before, as the places' limits are read.
const bytesText = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(2)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
// A file's beside its limit: with a digit more where both would read the same.
const besideText = (n, limit) => (bytesText(n) === bytesText(limit) && n >= 1e6 && n < 1e9 ? `${(n / 1e6).toFixed(3)} MB` : bytesText(n));

const COMMON = ["-color_range", "tv", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709"];
// What every MP4 is written with: its index at the front, and nothing of the video's own tags.
const WRAPPED = ["-movflags", "+faststart+negative_cts_offsets", "-use_editlist", "0", "-map_metadata", "-1", "-map_chapters", "-1"];

// The sound on its own, as AAC in an MP4 of its own: set to the loudness
// asked for, measured, and set again when it missed, up to five times.
// Two misses happen. The AAC encoder rounds the waveform and its peaks
// come out up to 2 dB higher than loudnorm left them, more so at 128 kb/s:
// a true peak over -1 dBTP is set again under a lower ceiling. And sound
// whose sharp peaks stand far over its loudness (clicks in a quiet room,
// many a video model's clip) makes loudnorm work dynamically, where it
// falls short of its target: a file more than half a unit off, quieter
// or louder, is set again with the target moved by the miss. A sound that keeps
// its loudness (`lufs` null) is encoded once and only measured. The try that
// keeps its peaks under -1 dBTP and comes nearest the target is kept, and
// with it what the first try at the target measured, and whether a try
// nearer the target was set aside for its peaks.
//
// A video without sound has none in its files, but for a place that refuses
// such a video (`needsSound`), whose file gets a silent track.
//
// The coder of ffmpeg's AAC encoder is named. The one ffmpeg 9.1 takes by itself codes
// one frame for ever where a sound begins behind silence (its issue 25580), as a voice
// or a click does. ffmpeg 5 to 9.0 take this one by themselves.
async function encodeSound(job, ctx) {
  const { info, work, log, lufs } = ctx;
  const file = `sound-${job.id}.m4a`;
  const end = job.trim ? job.trim.end : info.duration;
  const encoded = ["-map", "[a]", "-c:a", "aac", "-aac_coder", "twoloop", "-b:a", String(job.audioBitrate), "-ar", "48000", "-ac", "2", "-movflags", "+faststart+negative_cts_offsets", "-use_editlist", "0", "-t", end.toFixed(4), "-y"];
  if (!info.audio) {
    if (!job.needsSound) return null;
    await mustRun(["-nostats", "-loglevel", "error", "-filter_complex", silentGraph(end), ...encoded, file], `Making the silent track of ${job.file}`, { cwd: work, wrote: path.join(work, file) });
    return { file, silentTrack: true };
  }
  const loud = job.measured && Number.isFinite(job.measured.i) && job.measured.i > -70;
  let ceiling = -2;
  let aim = lufs;
  let firstTry = null;
  const tries = [];
  const off = (t) => (t.loudness && t.loudness.integrated !== null ? Math.abs(t.loudness.integrated - lufs) : 99);
  const peak = (t) => (t.loudness && t.loudness.truePeak !== null ? t.loudness.truePeak : 0);
  for (let attempt = 1; attempt <= 5; attempt++) {
    const name = `sound-${job.id}-${attempt}.m4a`;
    const graph = audioGraph(job, ctx, job.measured, ceiling, aim);
    const r = await mustRun(["-nostats", "-loglevel", "info", ...openSound(info), "-filter_complex", graph, ...encoded, name], `Setting the sound of ${job.file}`, { cwd: work, wrote: path.join(work, name) });
    // loudnorm says how it went at the end of what it printed, in a pass
    // that has it: sound too quiet to set goes without it (audioGraph()).
    const n = loudnormInput(job.measured, ceiling, aim);
    const m = n && /"normalization_type"\s*:\s*"(\w+)"/.exec(saidBy("loudnorm", r.stderr));
    const normalization = m ? m[1] : null;
    const loudness = await loudnessOf(path.join(work, name), work, job.file);
    const t = { name, normalization, loudness, ceiling, aim, tries: attempt };
    tries.push(t);
    if (normalization === "dynamic") t.why = n.why;
    if (!loud || loudness.truePeak === null || loudness.integrated === null) break;
    if (loudness.truePeak > -1 && ceiling > -9) {
      const next = Math.max(-9, ceiling - (loudness.truePeak + 1) - 0.3);
      log(`  the sound's true peak came out at ${loudness.truePeak.toFixed(1)} dBTP: setting it again under ${next.toFixed(1)} dBTP`);
      ceiling = next;
      continue;
    }
    const miss = lufs - loudness.integrated;
    if (Math.abs(miss) <= 0.5) break;
    const next = Math.min(-5, Math.max(lufs - 6, Math.min(lufs + 9, aim + miss)));
    if (Math.abs(next - aim) < 0.05) break;
    log(`  the sound came out at ${loudness.integrated.toFixed(1)} LUFS: setting it again, asking for ${next.toFixed(1)}`);
    if (!firstTry) firstTry = { lufs: loudness.integrated, normalization, why: t.why || null };
    aim = next;
  }
  // Under the peak ceiling first, then nearest the target.
  const under = tries.filter((t) => peak(t) <= -1);
  const pick = under.length ? under.reduce((a, b) => (off(b) < off(a) - 0.05 ? b : a)) : tries.reduce((a, b) => (peak(b) < peak(a) ? b : a));
  const own = wayIn(work);
  fs.renameSync(path.join(own, pick.name), path.join(own, file));
  for (const t of tries) if (t !== pick) fs.rmSync(path.join(own, t.name), { force: true });
  const held = tries.some((t) => peak(t) > -1 && off(t) < off(pick) - 0.05);
  return { file, normalization: pick.normalization, why: pick.why || null, loudness: pick.loudness, ceiling: pick.ceiling, aim: pick.aim, tries: tries.length, firstTry, held };
}

// A picture of a finished file, which is BT.709 in TV range, as a JPEG stores
// one: BT.601 in full range. Without it the file's numbers went into the
// JPEG as they are, and its colors came out up to 18 of 255 off.
const JPEG_COLOR = "scale=in_color_matrix=bt709:in_range=tv:out_color_matrix=bt601:out_range=pc:flags=bicubic+accurate_rnd,format=yuvj420p";

// The most a place's file may be, and whose limit that is, as the notes name
// it, or that it is the size the run was asked for (`asked`, in megabytes); 0
// where there is none.
function sizeLimit(place) {
  const { max = 0, source = "", asked = 0 } = (place.limits && place.limits.bytes) || {};
  return { max, place: place.label, by: (Object.hasOwn(OWNERS, source || "") && OWNERS[source]) || place.label, ...(asked ? { asked } : {}) };
}

// What a file has to keep to a size by: the picture's bits a second and the sound's.
// Under a place's own limit of a few megabytes the sound has 128 kb/s, and under a size
// the run was asked for a quarter of the bits at most and no less than the last of
// SOUNDS, or what the picture leaves where that is more: `needs` is what it took in high
// quality, 0 where that is not known of all of it. The picture gets no less than
// LEAST_PICTURE for a place, and for a size asked for no less than LEAST_ASKED: an hour of
// slides somebody talks over takes little more than that, and where the encoder needs more
// it says so (tooLow()). One that took less in high quality, as a picture that stands
// still under a voice, needs no more than that.
const LEAST_PICTURE = 200_000;
const LEAST_ASKED = 30_000;
const SOUNDS = [256_000, 192_000, 128_000, 96_000, 64_000];
const bitsFor = (bytes, seconds) => (bytes * 0.95 * 8) / seconds;
function soundRate(max, seconds, now, asked, needs = 0) {
  if (!asked) return max < 10e6 ? Math.min(now, 128_000) : now;
  const quarter = SOUNDS.find((rate) => rate <= bitsFor(max, seconds) / 4) || SOUNDS[SOUNDS.length - 1];
  const rest = needs ? Math.floor((bitsFor(max, seconds) - needs * 1.05) / 1.06 / 16_000) * 16_000 : 0;
  return Math.min(now, Math.max(quarter, rest));
}

// The bits a second an MP4's own lists of its frames take, at the head of the file. Each
// frame of the picture has 12 bytes there. A sound's packets, of 1024 samples each, are
// listed in the file it is encoded to already, so bitsOf() has them; the two lie in turns in
// the video's file, and each turn of either has 4 bytes, and 12 more where it has not as many
// as the one before. Of half a megabyte for two and a half minutes that is a fifth, and a
// size named without it was refused as the one before was.
const SOUND_PACKETS = 48_000 / 1024;
function listBits(fps, sound) {
  const turns = Math.min(fps, SOUND_PACKETS);
  const uneven = (Math.max(fps, SOUND_PACKETS) / turns) % 1;
  return 8 * (12 * fps + (sound ? turns * (8 + 24 * Math.min(uneven, 1 - uneven)) : 0));
}

// The bits a second x264 says a picture takes at the least, where a second pass at
// fewer did not start: its frames' own headers alone are more than that rate holds.
function tooLow(stderr) {
  const m = /requested bitrate is too low\. estimated minimum is (\d+) kbps/.exec(stderr || "");
  return m ? Number(m[1]) * 1000 : 0;
}

// Why no file of this length keeps to the size asked for, with the size that would
// do and the length that fits in this one: by the smallest file that came out
// (`smallest`, in bytes, which an encoder without a second pass can go past by more),
// by what the encoder says the picture takes (`picture`, in bits a second, with those it
// has `left`), or by the least any picture is given. The picture of a place is of one
// size, `pixels`, and the least would show nothing on a large one: what its refusal
// names has room for LEAST_PICTURE at 1920x1080. `heard`: the bits a second of its
// sound. A part's can take more than the whole's mean, as one with talk in a video that
// is silent for long: the last of SOUNDS and what its container adds. `lists`: those of
// the file's own lists of its frames (listBits()).
// A shorter part has a first key frame as large as the whole's, so the length named by the
// smallest file is shorter by more than the size is larger.
function tooSmall(file, asked, seconds, { heard = 0, lists = 0, picture = 0, smallest = 0, left = 0, least: takes = LEAST_ASKED, pixels = 0, loose = false, alone = false } = {}) {
  const beside = (heard ? Math.max(heard, SOUNDS[SOUNDS.length - 1] * 1.06) : 0) + lists;
  // An encoder without a second pass keeps to so few bits only at two and a half times as many.
  const shown = (Math.max(takes * (loose ? 2.5 : 1), LEAST_PICTURE * Math.min(1, Math.sqrt(pixels / 2_073_600))) + beside) / 0.95 / 8;
  const known = smallest ? (smallest * (loose ? 1.08 : 1.03)) / seconds : picture ? (picture * 1.1 + beside) / 0.95 / 8 : 0;
  const least = pixels ? Math.max(known, shown) : known || shown;
  const mb = (seconds * least) / 1e6;
  const fits = Math.floor((asked * 1e6) / (least * (smallest ? 1.07 : 1)));
  const long = fits < 60 ? `${fits} s` : `${Math.floor(fits / 60)}:${String(fits % 60).padStart(2, "0")}`;
  const longest = fits < 1 ? "" : `, or a part of ${smallest || picture || pixels ? "about" : "at most"} ${long}, by --from and --to`;
  const sound = (heard * seconds) / 8;
  const why = alone ? `its sound ${sound > asked * 1e6 ? "alone " : ""}takes ${bytesText(sound)}${sound > asked * 1e6 ? "" : " of it"} at ${SOUNDS[SOUNDS.length - 1] / 1000} kb/s, the least it gets${sound > asked * 1e6 ? "" : ", which leaves the picture next to nothing"}` : smallest ? `the smallest it came out at is ${besideText(smallest, asked * 1e6)}` : picture ? `its picture takes ${Math.ceil(picture / 1000)} kb/s at the least, ${picture > left ? "more than" : "about all"} that leaves it over ${seconds.toFixed(2)} s` : `over its ${seconds.toFixed(2)} s that leaves the picture less than ${takes < LEAST_ASKED ? `the ${Math.ceil(takes / 1000)} kb/s it takes at the least` : `${LEAST_ASKED / 1000} kb/s, too little for any video`}`;
  return `${file} does not fit in ${asked} MB: ${why}. Give --mb ${mb < 10 ? Math.ceil(mb * 10) / 10 : Math.ceil(mb)}${longest}`;
}

// Encodes one job: the video, its sound, and the cover. Comes back with a list
// of the files it took. The places of a job share its first encode where that
// keeps to their file size limits; for those it is too large for, it is encoded
// again, once for each limit. A file made to the 5 MB of one place is no file
// for another that takes 5 GB.
async function encodeJob(job, ctx) {
  const { info, work, log, version } = ctx;
  const encoder = pickEncoder();
  // The picture as it is encoded, smaller than the job's own where a size leaves it too
  // few bits (smallerSize()).
  const drawn = { width: job.width, height: job.height };
  let vg = videoGraph(job, ctx);
  for (const [name, lines] of Object.entries(vg.commands || {})) fs.writeFileSync(path.join(wayIn(work), name), lines, NEW);
  const end = job.trim ? job.trim.end : info.duration;
  log(`Encoding ${job.file} (${job.width}x${job.height}${job.places.length > 1 ? `, also for ${job.places.slice(1).map((p) => p.name).join(", ")}` : ""})`);
  const sound = await encodeSound(job, ctx);
  // The bits a second a sound takes, by the size of its own file, which goes into the MP4
  // as it is: a silent track takes far less than the rate it was encoded at.
  const bitsOf = (heard) => (heard ? (fs.statSync(path.join(work, heard.file)).size * 8) / end : 0);
  const lists = listBits(rateValue(job.fps), Boolean(sound));
  // Where its sound alone is over a size asked for, at the least rate one gets, no encode
  // is needed to say so: an hour of talk takes 29 MB.
  for (const { max, asked } of sound ? job.places.map(sizeLimit) : []) {
    const alone = (bitsOf(sound) * SOUNDS[SOUNDS.length - 1]) / Math.max(job.audioBitrate, SOUNDS[SOUNDS.length - 1]);
    if (asked && bitsFor(max, end) < alone * 0.95 + lists) throw new Error(tooSmall(job.file, asked, end, { heard: alone, lists, alone: true, pixels: job.places.some((place) => place.whole) ? 0 : job.width * job.height, loose: encoder.name !== "libx264" }));
  }
  const maps = ["-map", "[v]", ...(sound ? ["-map", "1:a", "-c:a", "copy"] : ["-an"])];
  const wrapped = [...WRAPPED, "-metadata", `comment=Reframed with reframekit ${version}`];
  const tail = [...COMMON, ...wrapped, "-t", end.toFixed(4)];
  // Where every place of this file has a most size, the first encode is of use to none
  // once it is over the largest of them, and ends there: `passed` has, for each, how many
  // seconds of the file were made by then. Under a size asked for it goes on till its
  // picture alone is over that: its sound can be made smaller, and a picture that stands
  // still under a voice is not, so what it takes is known then.
  const mosts = new Set(job.places.map((place) => sizeLimit(place).max));
  const spoken = job.places.some((place) => sizeLimit(place).asked) ? (bitsOf(sound) * end) / 8 : 0;
  const largest = mosts.has(0) ? Infinity : Math.max(...mosts) + spoken;
  const passed = new Map();
  const progress = (what, measured) => {
    let shown = 0;
    let buffer = "";
    let bytes = 0;
    let at = 0;
    return (chunk) => {
      buffer += chunk.toString("utf8");
      const lines = buffer.split("\n");
      buffer = lines.pop();
      for (const line of lines) {
        const [, written] = /^total_size=(\d+)/.exec(line) || [];
        if (written) bytes = Number(written);
        // The last block has the size of the whole file beside a time that lags behind it.
        if (measured && /^progress=continue/.test(line)) {
          for (const max of mosts) if (max && bytes > max && !passed.has(max)) passed.set(max, at);
          if (bytes > largest) return false;
        }
        const m = /^out_time_us=(\d+)/.exec(line);
        if (!m) continue;
        at = Number(m[1]) / 1e6;
        const done = at / Math.max(0.001, end);
        const step = Math.floor(done * 4);
        if (step > shown && step < 4) {
          shown = step;
          log(`  ${what}: ${step * 25}%`);
        }
      }
      return true;
    };
  };
  // The size of the file it wrote, or null for one that ended once it was over them all (`measured`).
  const whole = job.places.some((place) => place.whole);
  const encode = async (file, what, { pass = 0, bitrate = 0, crf = 0, held = false, floor = false, heard = sound, measured = false } = {}) => {
    const out = path.join(work, file);
    // A first pass only reads the picture and writes nothing.
    const first = pass === 1;
    const io = first ? ["-filter_complex", vg.graph, "-map", "[v]", "-an"] : ["-filter_complex", vg.graph, ...maps];
    const after = first ? ["-t", end.toFixed(4), "-f", "null", "-"] : [...tail, "-y", file];
    const inputs = [...openPicture(info), ...(heard && !first ? ["-f", "mov", "-i", heard.file] : [])];
    // Its errors alone, without the tags of the video it reads.
    const args = ["-hide_banner", "-nostdin", "-nostats", "-loglevel", "error", "-progress", "pipe:1", ...inputs, ...io, ...videoArgs({ encoder, fps: job.fps, maxrate: Math.min(job.maxrate, mostBits(drawn.width * drawn.height)), aim: job.aim, level: job.level, bitrate, crf, held, floor, whole, pass, passlog: `pass-${job.id}`, ...drawn }), ...after];
    const r = await run(args, { cwd: work, onStdout: progress(what, measured) });
    if (r.enough) return null;
    // ffmpeg 4.4 ends well when the disk fills up as it writes the file's
    // index (unfinished()).
    const short = unfinished(r, first ? null : out);
    if (r.code !== 0 || short) {
      // Ended by a signal, ffmpeg's last line is only a stream it was
      // reading, not why it ended.
      if (r.signal) throw new Error(`Encoding ${file} failed: ffmpeg ${endedBy(r.signal)}`);
      const said = short && !refusal(r.stderr) ? SHORT_FILE : failure(r.stderr, { telling: true });
      throw Object.assign(new Error(`Encoding ${file} failed: ${said || `ffmpeg exited with ${r.code}`}`), { refused: refusal(r.stderr), least: tooLow(r.stderr) });
    }
    if (!first && !fs.existsSync(out)) throw new Error(`Encoding ${file} failed: ffmpeg ended without writing it`);
    return first ? 0 : fs.statSync(out).size;
  };
  // What the first encode came to, for the reports too.
  const firstBytes = await encode(job.file, job.file, { measured: true });
  // The places the first encode is good for, and those it is over the limit
  // of, or within 2% of it: one more file for each of their limits.
  const over = job.places.filter((place) => sizeLimit(place).max && (firstBytes === null || firstBytes > sizeLimit(place).max * 0.98));
  const keep = job.places.filter((place) => !over.includes(place));
  const files = [...new Set(over.map((place) => sizeLimit(place).max))].map((max) => ({ places: over.filter((place) => sizeLimit(place).max === max), max }));
  if (keep.length) files.unshift({ places: keep, size: firstBytes });
  for (const made of files) Object.assign(made, { file: `${made.places[0].name}.mp4`, cover: `${made.places[0].name}-cover.jpg`, twoPass: null, raised: null });
  // The first encode, where it was not ended: a place's file, or kept aside until the others are made.
  const firstFile = keep.length ? files[0].file : `first-${job.id}.mp4`;
  if (firstBytes !== null && firstFile !== job.file) fs.renameSync(path.join(wayIn(work), job.file), path.join(wayIn(work), firstFile));
  // The statistics an encoder's passes leave for one another.
  const clearPasses = () => {
    const own = wayIn(work);
    for (const name of fs.readdirSync(own)) if (name.startsWith(`pass-${job.id}`)) fs.rmSync(path.join(own, name), { force: true });
  };
  for (const made of files.filter((one) => one.max)) {
    // Over the place's file limit: two passes at the bit rate that fits,
    // with 5% to spare. An encoder can still go past the rate it was
    // asked for (x264 does where the bits are few), so a file still over
    // the limit is encoded again at a rate lowered by as much as it went
    // over, up to five rounds in all, and never under the least its picture gets.
    // Each round goes by the statistics of the same first pass. x264's third pass
    // writes its own over them, for the look at its quantizers, and by those the sizes
    // of a clip of a second went to and fro (190% of the size asked for, 22, 110, 38). A
    // size the run was asked for that holds no file of this video ends the run with the
    // size that would do.
    const { file, max } = made;
    const { place, by, asked } = sizeLimit(made.places[0]);
    // What the picture took in high quality, 0 where it was over the size by itself, and
    // what it took till then where it was.
    const took = firstBytes === null ? 0 : Math.max(1, (firstBytes * 8) / end - bitsOf(sound) - lists);
    const sofar = took || (passed.get(max) > 0 ? Math.max(1, (max * 8) / passed.get(max) - bitsOf(sound) - lists) : 0);
    const audioBitrate = soundRate(max, end, job.audioBitrate, asked, took && took + lists);
    const less = sound && audioBitrate < job.audioBitrate;
    const heard = less ? await encodeSound({ ...job, id: `${job.id}-less`, file, audioBitrate }, ctx) : sound;
    let size = firstBytes;
    const least = asked ? Math.min(LEAST_ASKED, Math.ceil(sofar / 2) || LEAST_ASKED) : LEAST_PICTURE;
    // The size named for the least has to hold the file: where the encoder goes past its
    // rate, a round gets less than that before the size is refused.
    const floor = asked ? Math.ceil(least * 0.6) : least;
    const left = Math.floor(bitsFor(max, end) - bitsOf(heard) - lists);
    const refuse = (known) => new Error(tooSmall(file, asked, end, { heard: bitsOf(heard), lists, least, pixels: whole ? 0 : drawn.width * drawn.height, loose: encoder.name !== "libx264", ...known }));
    if (took && took <= left) {
      // Its picture has room beside the smaller sound: it stays as it is, each packet of it.
      await mustRun(["-nostats", "-loglevel", "error", "-f", "mov", "-i", firstFile, "-f", "mov", "-i", heard.file, "-map", "0:v:0", "-map", "1:a", "-c", "copy", ...wrapped, "-y", file], `Putting the picture of ${file} beside its sound`, { cwd: work, wrote: path.join(work, file) });
      Object.assign(made, { size: fs.statSync(path.join(work, file)).size, heard, twoPass: { bitrate: Math.round(took), rounds: 0, passes: 0, firstBytes, limit: max, place, by, ...(asked ? { asked } : {}), sound: audioBitrate } });
      log(`  ${file} came out at ${besideText(firstBytes, max)}, ${firstBytes > max ? "over" : "within 2% of"} ${bytesText(max)}: with its sound at ${audioBitrate / 1000} kb/s it has ${besideText(made.size, max)}`);
      fs.rmSync(path.join(wayIn(work), heard.file), { force: true });
      continue;
    }
    if (asked && left < least) throw refuse();
    const statistics = (of) => path.join(wayIn(work), `pass-${job.id}-${of}.log`);
    let bitrate;
    // What the picture may take at the most, or was given in the round before, the least
    // that was too much for the size, and the file of the round before (`before`).
    let last;
    let tooMuch;
    let lowest;
    let before;
    const fromTheStart = () => {
      bitrate = Math.max(least, left);
      last = (max * 8) / end - bitsOf(heard) - lists;
      tooMuch = Infinity;
      lowest = false;
      before = 0;
    };
    fromTheStart();
    // What the picture's rate is to change by for a file that came out at this many bytes:
    // its sound and its lists are as large in the next round.
    const beside = ((bitsOf(heard) + lists) * end) / 8;
    const share = (bytes) => Math.max(0, max * 0.95 - beside) / Math.max(1, bytes - beside);
    let smallest = 0;
    // Strong grain takes x264 to two and three times the bits it was asked for, and a lower
    // rate brings next to nothing. One that got less than half as much smaller as it was to
    // (from `before`) is held to its rate second by second, from the most it may have again.
    // Nothing else is: slides, whose bits all fall on the moments they change, came out a
    // third as wide so, where their second round was a hair over the size too.
    let held = false;
    // The video itself may be of any size, so where its bits are too few for its
    // pixels it is made of fewer, four times at the most.
    let looks = 0;
    let above = null;
    const madeSmaller = (to, larger = false) => {
      if (!to || !whole || !asked || looks === 4) return false;
      looks += 1;
      log(larger ? `  ${file}: room for more than ${drawn.width}x${drawn.height}, so its picture is made ${to.width}x${to.height}` : `  ${file}: too few bits for ${drawn.width}x${drawn.height}, so its picture is made smaller, ${to.width}x${to.height}`);
      above = larger ? null : { ...drawn };
      Object.assign(drawn, to);
      vg = videoGraph({ ...job, ...drawn }, ctx);
      fromTheStart();
      return true;
    };
    // The first pass is made by quality, at the one whose bits come near the rate, guessed by
    // what the first encode took. At the rate itself x264 is led astray by a picture whose
    // bits all fall on a few moments: forty slides 6 % over their size were taken for far too
    // large, 354x200 in place of 1280x720. Of ten recordings at three sizes each it held
    // 0.7 dB (xpsnr) more in the mean, every one in its first round.
    let crf = sofar ? coarser(20, Math.log2(sofar / bitrate)) : 30;
    const firstPass = async () => {
      let earlier = null;
      for (let tries = 1; ; tries++) {
        await encode(file, `${file} pass 1`, { pass: 1, bitrate, crf });
        const { quantizer: mean, bits, moves } = passStatistics(statistics(0));
        const over = Math.log2(Math.max(1, bits / end) / bitrate);
        // Two tries tell what halves this picture's bits: of strong grain 3 or 4 in crf do. The
        // first step is a short one for that.
        const half = earlier && earlier.over !== over ? Math.min(16, Math.max(2, (crf - earlier.crf) / (earlier.over - over))) : HALF;
        const next = earlier ? coarser(crf, over, half) : Math.min(crf + 12, Math.max(crf - 12, coarser(crf, over)));
        if (tries < 4 && Math.abs(over) > 0.75 && next !== crf) {
          earlier = { crf, over };
          crf = next;
          continue;
        }
        // Where the coarsest is over the rate even so, by as much more as would hold it. One
        // made smaller than its bits needed it to be is made larger again, once each time.
        if (!madeSmaller(smallerSize(drawn, mean + Math.max(0, HALF * over))) && !(above && madeSmaller(largerSize(drawn, mean + half * over, above, moves), true))) break;
        earlier = null;
        tries = 0;
      }
      fs.copyFileSync(statistics(0), statistics("first"));
    };
    const secondPass = async () => {
      const second = () => {
        fs.copyFileSync(statistics("first"), statistics(0));
        return encode(file, `${file} pass 2`, { pass: 3, bitrate, held, heard });
      };
      // x264 starts no pass at fewer bits than its frames' own headers take, and says how
      // many those are: of a smaller picture they take less. One that gets no smaller has
      // that many once more, where that is less than was tried already.
      for (;;) {
        try {
          return await second();
        } catch (err) {
          if (!asked || !err.least) throw err;
          if (madeSmaller(smallerBy(drawn, 0.9 * Math.sqrt(bitrate / err.least)))) {
            // That size is its headers', whatever its quantizer: it is not made larger again.
            above = null;
            await firstPass();
            continue;
          }
          const none = refuse(smallest ? { smallest } : { picture: err.least, left: last });
          bitrate = Math.ceil(err.least * 1.05);
          lowest = true;
          if (bitrate > last * 0.98) throw none;
          return second().catch((again) => {
            throw again.least ? none : again;
          });
        }
      }
    };
    // The largest file so far that keeps to the size, put aside.
    const aside = `aside-${job.id}.mp4`;
    let best = null;
    // The last round for a picture of this size, and whether it has its first pass yet.
    let most = 5;
    let begun = false;
    for (let round = 1; ; round++) {
      log(`  ${file} ${size === null ? `is over ${bytesText(max)} ${soFar(passed.get(max))} of ${end.toFixed(1)}` : `came out at ${besideText(size, max)}, ${size > max ? `${round > 1 ? "still " : ""}over` : best ? "well under" : "within 2% of"} ${bytesText(max)}`}: encoding again at ${rateWords(bitrate, asked)}`);
      if (encoder.name !== "libx264") size = await encode(file, file, { bitrate, heard });
      else {
        if (!begun) await firstPass();
        begun = true;
        size = await secondPass();
        for (;;) {
          const { quantizer: mean, moves } = passStatistics(statistics(0));
          if (!madeSmaller(smallerSize(drawn, mean, moves, drawn.width < job.width ? OVER.smaller : OVER.own))) break;
          // From one that is still on x264's own scale the step is right the first time: slides
          // under a voice went from size to size four times, with a last pass each.
          if (mean <= 51) above = null;
          await firstPass();
          size = await secondPass();
        }
      }
      const mean = encoder.name === "libx264" ? passStatistics(statistics(0)).quantizer : 0;
      const tried = Boolean(best);
      const one = { size, mean, heard, twoPass: { bitrate, rounds: round, passes: encoder.name === "libx264" ? 2 : 1, ...(firstBytes === null ? { overAt: Math.round(passed.get(max) * 1000) / 1000 } : { firstBytes }), limit: max, place, by, ...(asked ? { asked } : {}), ...(less ? { sound: audioBitrate } : {}), ...(drawn.width < job.width ? { ownSize: { width: job.width, height: job.height } } : {}) } };
      smallest = Math.min(smallest || size, size);
      if (size > max) tooMuch = Math.min(tooMuch, bitrate);
      else if (!best || size > best.size) {
        best = one;
        fs.renameSync(path.join(wayIn(work), file), path.join(wayIn(work), aside));
      }
      Object.assign(made, best || one);
      // Each encode counts, also where the file kept is of an earlier one.
      made.twoPass = { ...made.twoPass, rounds: round, ...(tried ? { nearer: true } : {}) };
      const ended = round === most || lowest;
      if (best) {
        // Of a clip of a second one key frame is most, and its file came out at a third of
        // the size with its picture short of bits: once more at a higher rate. Of grain a
        // file grows far faster than its rate, so no step is to more than twice as much.
        if (ended || !asked || best.size > max * 0.8 || best.mean < FINE) break;
        bitrate = Math.floor(Math.min(best.twoPass.bitrate * Math.min(2, share(best.size)), Math.sqrt(best.twoPass.bitrate * tooMuch)));
        continue;
      }
      if (encoder.name !== "libx264") {
        // Any other encoder leaves no statistics. Its bits are too few for its pixels where
        // it is over the size by much, or still over it at a lower rate.
        if (ended) break;
        if ((round > 1 || size > max * 1.25) && madeSmaller(smallerBy(drawn, Math.sqrt(share(size))))) continue;
        if (bitrate <= floor) break;
      } else if (!ended && !held && before && before - size < (before - max * 0.95) / 2 && passStatistics(statistics("first")).peaks < 0.55) {
        held = true;
        fromTheStart();
        continue;
      } else if (ended || bitrate <= floor) {
        // One x264 brings no further down is made smaller before its size is refused, and has
        // three rounds more: from the third on, forty slides stood at 498 to 506 KB of 500.
        if (!madeSmaller(smallerBy(drawn, Math.sqrt(share(smallest))))) break;
        above = null;
        most = round + 3;
        begun = false;
        continue;
      }
      last = bitrate;
      before = size;
      bitrate = Math.max(floor, Math.floor(bitrate * share(size)));
    }
    if (best) fs.renameSync(path.join(wayIn(work), aside), path.join(wayIn(work), file));
    if (asked && made.size > max) throw refuse({ smallest });
    // One that takes less than any picture is given shows something only where it mostly
    // stands still.
    if (asked && left < LEAST_ASKED && made.mean > POOR) throw refuse({ least: LEAST_ASKED });
    if (!whole && made.mean > POOR) {
      const wanted = bitsWanted(((made.size - beside) * 8) / end, made.mean);
      made.twoPass.would = Math.ceil(((wanted * end) / 8 + beside) / 0.95);
    }
    clearPasses();
    if (less) fs.rmSync(path.join(wayIn(work), heard.file), { force: true });
  }
  if (!over.length && job.minBytes && firstBytes < job.minBytes) {
    // Under the place's least file size (LinkedIn takes 75 KB at least),
    // as a short still title card comes out: encoded again at a steady
    // bit rate that comes to about 1.2 times that with the sound. One that
    // still comes out under is encoded again at a rate raised by as much
    // as it fell short, up to three rounds in all.
    const [made] = files;
    let size = firstBytes;
    let bitrate = Math.min(job.maxrate, Math.max(100_000, Math.ceil((job.minBytes * 1.2 * 8) / end - bitsOf(sound))));
    for (let round = 1; ; round++) {
      log(`  ${job.file} came out at ${bytesText(size)}, ${round > 1 ? "still " : ""}under ${bytesText(job.minBytes)}: encoding again at ${(bitrate / 1e6).toFixed(2)} Mb/s`);
      size = await encode(job.file, job.file, { bitrate, floor: true });
      Object.assign(made, { size, raised: { bitrate, rounds: round, firstBytes, limit: job.minBytes, place: job.minFor, by: job.minBy } });
      if (size >= job.minBytes || round === 3 || bitrate >= job.maxrate) break;
      bitrate = Math.min(job.maxrate, Math.ceil((bitrate * job.minBytes * 1.2) / size));
    }
  }
  if (sound) fs.rmSync(path.join(wayIn(work), sound.file), { force: true });
  if (!keep.length) fs.rmSync(path.join(wayIn(work), firstFile), { force: true });
  const all = [];
  for (const { places, file, cover, size, twoPass, raised, heard = sound } of files) {
    const { loudness = null, normalization = null, why: dynamicWhy = null, ceiling = null, aim = null, firstTry = null, held = false, tries: soundTries = 0, silentTrack = false } = heard || {};
    all.push({ places, file, cover, size, twoPass, raised, silentTrack, loudness, normalization, dynamicWhy, ceiling, aim, firstTry, held, soundTries, ...(await finishFile({ file, cover, end, job, ctx })) });
  }
  return all;
}

// What a finished file of a job measures, and its cover.
async function finishFile({ file, cover, end, job, ctx }) {
  const { work } = ctx;
  // The file is the run's own: one ffprobe cannot read is named so, not
  // by the hidden folder it is in.
  let made;
  try {
    made = probe(path.join(work, file), file);
  } catch (err) {
    throw err.why ? new Error(`Encoding ${file}: ffmpeg ended well, but the file it wrote cannot be read: ${err.why}`) : err;
  }
  // The cover: the frame at the cover time, from the file itself, so it
  // shows the crop the file has. A file that ends before then has it from
  // before its end: from before the half second it fades out over when it
  // was cut where no shot changes, else from just before the shot change
  // or the end of the video it ends at. So does one whose fade the cover
  // time falls in, which would show the picture half dark. And none is
  // later than the file's last frame, as a picture can end before the
  // sound does: its last frame then.
  const fades = job.trim && !job.trim.atCut;
  const lastFrame = made.video && made.video.duration > 0 ? made.video.startTime + made.video.duration - 1.5 / rateValue(job.fps) : Infinity;
  const coverAt = Math.max(0, Math.min(job.poster ?? ctx.cover, end - (fades ? 0.6 : 0.1), lastFrame));
  const takeCover = async (quality) => {
    await mustRun(["-loglevel", "error", "-ss", coverAt.toFixed(3), "-f", "mov", "-i", file, "-frames:v", "1", "-vf", JPEG_COLOR, "-q:v", quality, "-y", cover], `Taking the cover of ${file}`, { cwd: work, wrote: path.join(work, cover) });
    // ffmpeg 4.4 writes nothing, and says nothing, when no frame comes.
    if (!fs.existsSync(path.join(work, cover))) throw new Error(`Taking the cover of ${file}: ffmpeg found no frame at ${coverAt.toFixed(2)} s`);
  };
  await takeCover("2");
  if (fs.statSync(path.join(work, cover)).size > 2_000_000) await takeCover("5");
  return { made, coverAt: r3(coverAt) };
}

// The length of a file for a place that takes no video as short as this one, where
// it is a part of one frame short of the least, as a recording cut to 15 s at 59.94
// frames a second is, which has 899 of them: the end of the frame the least falls
// in, the last one held till there. Null for any other video.
function toLeast(place, duration, fps) {
  const { min, hard } = (place.limits && place.limits.seconds) || {};
  if (hard !== true || !(min - duration < 1 / fps) || Math.floor(duration * fps + 1e-6) / fps >= min) return null;
  return r3(Math.ceil(min * fps - 1e-6) / fps);
}

// The jobs: one per picture and length, with the places it serves. `before` is
// how many jobs the run has already, for places whose files run at another rate:
// a job's number names the files it works with.
function jobsFor(places, ctx, before = 0) {
  const { info, picture, shots, mode, seconds, trim, lufs } = ctx;
  const fps = ctx.fps;
  const jobs = [];
  for (const place of places) {
    const key = shapeOf(place.width, place.height);
    const size = mode === "fit" ? fitSize(picture, place) : { width: place.width, height: place.height };
    const cut = trimFor(place, { duration: info.duration, shots, seconds, trim, fps: rateValue(fps), videoFps: info.video.fps });
    // The seconds a picture that ends before the sound (reframe.js
    // heldPicture()) holds its last frame for: to the end of the sound, or
    // of the file when it is cut before that.
    const holdTo = ctx.held ? Math.min(cut ? cut.end : info.duration, ctx.held.to) : 0;
    const limits = place.limits || {};
    const filled = cut ? null : toLeast(place, info.duration, rateValue(fps));
    const hold = filled ? r3(filled - Math.min(info.duration, ctx.held ? ctx.held.from : Infinity) + 1 / rateValue(fps)) : ctx.held && holdTo > ctx.held.from ? r3(holdTo - ctx.held.from) : 0;
    const { by } = sizeLimit(place);
    const minBytes = limits.bytes && limits.bytes.min ? limits.bytes.min : 0;
    const { max: placeRate = Infinity, aim = 0 } = limits.videoBitrate || {};
    const pixels = size.width * size.height;
    const maxrate = aim ? placeRate : Math.round(Math.min(placeRate * 0.9, mostBits(pixels)));
    const level = limits.level ? (limits.level.max / 10).toFixed(1) : null;
    // Instagram's API asks for 128 kb/s and the App Store for 256; the rest get
    // 192.
    const audioBitrate = limits.audioCodec && limits.audioCodec.source === "instagram" ? 128_000 : place.preview ? 256_000 : 192_000;
    const needsSound = Boolean(limits.sound);
    // The second of the file its place shows it by (places.js), where no other is
    // asked for.
    const poster = place.poster && !ctx.coverAsked ? place.poster : null;
    // Places that need the same picture share one encode, made to the
    // strictest of their bit rates: the same window's shape, size and
    // length, or in fit mode, which uses no window, the same size and
    // length whatever the place's shape. Their file size limits are held to
    // once it is made (encodeJob()). Why each of them is cut is kept by its
    // name in `cuts`: one place may take no more than 15 s, where --seconds
    // asked for 20 of another, and both end at one shot change. A place that asks
    // for a bit rate or a sound track of its own shares with none that does not.
    const same = jobs.find((j) => (mode === "fit" || j.key === key) && j.width === size.width && j.height === size.height && j.aim === aim && j.needsSound === needsSound && j.filled === filled && (j.trim ? j.trim.end : null) === (cut ? cut.end : null));
    if (same) {
      same.places.push(place);
      same.cuts[place.name] = cut;
      if (minBytes > same.minBytes) Object.assign(same, { minBytes, minFor: place.label, minBy: by });
      same.maxrate = Math.min(same.maxrate, maxrate);
      same.audioBitrate = Math.min(same.audioBitrate, audioBitrate);
      continue;
    }
    const id = before + jobs.length + 1;
    jobs.push({ id, key, width: size.width, height: size.height, mode, trim: cut, cuts: { [place.name]: cut }, hold, fps, maxrate, aim, level, audioBitrate, needsSound, poster, filled, ...(filled ? { ctx: { ...ctx, info: { ...info, duration: filled } } } : {}), minBytes, minFor: minBytes ? place.label : null, minBy: minBytes ? by : null, places: [place], file: `${place.name}.mp4`, cover: `${place.name}-cover.jpg`, cmdFile: `window-${id}.cmd`, lufs });
  }
  return jobs;
}

module.exports = { listBits, videoArgs, outputRate, rateText, rateValue, rateFor, byRate, trimFor, fitSize, nudgeOf, nudgeIn, roomForLast, shownTimes, cropCommands, fineCrops, padExpression, frameGraph, videoGraph, audioGraph, loudnormInput, measureLoudness, sidesOf, trackLevels, loudnessOf, encodeSound, sizeLimit, soundRate, passStatistics, smallerSize, largerSize, tooLow, tooSmall, encodeJob, jobsFor, windowOf, bytesText, rateWords, soFar };
