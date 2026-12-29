"use strict";

// The part of a video that --from and --to ask for, and its two clocks.
//
// The video's clock counts from the video's own beginning. Every time a call
// gives and every time the kit prints, draws or writes is on it: the shots, the
// windows' paths, focus, look, cover, the cuts, a launch-film timeline, the
// pages, crop.json and the notes. So a time read off a page can be given back.
//
// The files' clock begins at 0 where the part begins. Only the files made and
// what ffmpeg is told to make them are on it. onFilesClock() is the one place
// that goes from the one to the other, right before rendering, and backAt()
// brings what the rendering found back.
//
// A run of a whole video has no part, and its two clocks are one.

const { windowPath, pchip, slackAt } = require("./plan");

const r1 = (x) => Math.round(x * 10) / 10;
const r3 = (x) => Math.round(x * 1000) / 1000;

// A part lasts at least this long.
const PART_LEAST = 0.5;
// Two times this close are one: times are kept to the millisecond.
const SAME = 0.0015;

// A time as a player shows it: 0:20, 12:30, 1:02:05.5.
function clockTime(t) {
  const [hours, minutes] = [Math.floor(t / 3600), Math.floor((t % 3600) / 60)];
  const seconds = String(r3(t % 60));
  const [whole, rest] = seconds.split(".");
  const two = (n) => String(n).padStart(2, "0");
  return `${hours ? `${hours}:${two(minutes)}` : minutes}:${two(whole)}${rest ? `.${rest}` : ""}`;
}

// A time in the words of a report: its seconds, and from a minute on what a
// player shows too.
const timeWords = (t) => `${Number(t).toFixed(2)} s${t >= 60 ? ` (${clockTime(r3(t))})` : ""}`;
const partWords = ({ from, to }) => `the part from ${timeWords(from)} to ${timeWords(to)}`;

// A time as a folder's name holds it: 20s, 20.5s, 12m30s, 1h2m5s.
function nameTime(t) {
  const [hours, minutes, seconds] = [Math.floor(t / 3600), Math.floor((t % 3600) / 60), r3(t % 60)];
  return `${hours ? `${hours}h` : ""}${minutes ? `${minutes}m` : ""}${seconds || !(hours || minutes) ? `${seconds}s` : ""}`;
}
const partName = ({ from, to }) => `${nameTime(from ?? 0)}-${to === null ? "end" : nameTime(to)}`;

// What --from and --to say by themselves, before any work: null where neither
// is given, else { from, to } with null for the one that is not.
function askedPart({ from = null, to = null }) {
  if (from === null && to === null) return null;
  const begins = from ?? 0;
  if (to !== null && to <= begins) {
    if (from === null) throw new Error(`--to is ${timeWords(to)}, where the video begins, so there is nothing before it`);
    throw new Error(`--to is ${timeWords(to)} and --from ${timeWords(from)}, so there is no part between them. Both count from the video's own beginning: --to is the moment the part ends at, not how long it lasts`);
  }
  if (to !== null) longEnough({ from: begins, to });
  return { from, to };
}

function longEnough(part) {
  if (part.to - part.from < PART_LEAST - 1e-9) throw new Error(`${partWords(part)} lasts ${r3(part.to - part.from)} s, and a part lasts ${PART_LEAST} s at least`);
}

// The stretch of the video a crop.json was planned for: its from and to, or
// the whole video, as every crop.json before 0.5.0 is. `to` is null where the
// plan goes on to the video's end.
function plannedPart(raw) {
  const time = (name) => {
    if (raw[name] === undefined || raw[name] === null) return null;
    const t = typeof raw[name] === "number" ? raw[name] : NaN;
    if (!Number.isFinite(t) || t < 0) throw new Error(`crop.json: ${name}, the second its part ${name === "from" ? "begins" : "ends"} at, is no number of seconds`);
    return r3(t);
  };
  const [from, to] = [time("from") ?? 0, time("to")];
  if (to !== null && to - from < SAME) throw new Error(`crop.json: its part ends at ${to} s and begins at ${from} s`);
  return { from, to: to !== null && to >= Number(raw.duration) - SAME ? null : to };
}

// The part a run is of, null for the whole video: what --from and --to ask
// (askedPart()), and for a side they do not give that of the crop.json given,
// where there is one. A part that reaches out of the plan is refused, as no
// window was planned there. `to` is null where the video's end is meant.
function partWanted(asked, raw = null) {
  const planned = raw ? plannedPart(raw) : { from: 0, to: null };
  const { from, to } = { from: asked?.from ?? planned.from, to: asked?.to ?? planned.to };
  if (raw && (from < planned.from - SAME || (to ?? Infinity) > (planned.to ?? Infinity) + SAME)) {
    const own = planned.to === null ? `from ${timeWords(planned.from)} on` : `from ${timeWords(planned.from)} to ${timeWords(planned.to)}`;
    const want = to === null ? `from ${timeWords(from)} on` : `from ${timeWords(from)} to ${timeWords(to)}`;
    throw new Error(`--crop is a plan of the video ${own}, and the part asked for, ${want}, reaches out of it. Plan that part by itself, with --plan and the same --from and --to and without --crop, or give a part that lies inside the plan's`);
  }
  if (raw && to !== null && to <= from) throw new Error(`--from is ${timeWords(from)}, and the plan of --crop ends at ${timeWords(to)}. Give a part that lies inside the plan's, or plan this one by itself, without --crop`);
  if (to !== null) longEnough({ from, to });
  return from === 0 && to === null ? null : { from, to };
}

// The same part against the video's length, once that is known: { from, to }
// in seconds, or null for the whole video, and what a note says.
function partIn(part, duration) {
  if (!part) return { part: null, notes: [] };
  if (part.from >= duration - SAME) throw new Error(`--from is ${timeWords(part.from)}, at or past the end of the video, which is ${timeWords(duration)} long`);
  const past = part.to !== null && part.to > duration + SAME;
  const to = part.to === null || part.to > duration - SAME ? duration : part.to;
  const found = { from: part.from, to };
  longEnough(found);
  const notes = past ? [`--to is ${timeWords(part.to)}, past the end of the video, so the part ends with the video, at ${timeWords(duration)}.`] : [];
  return { part: found.from === 0 && to === duration ? null : found, notes };
}

// Whether the part a run is asked for (partWanted()) is another than the one an
// earlier run was of: `ran` is what that run's crop.json or formats.json says,
// its part and how long the video was. A run before 0.5.0 was of the whole.
function otherPart(ran, part) {
  const end = (to) => Math.min(to ?? Infinity, ran.duration > 0 ? ran.duration : Infinity);
  const [was, now] = [{ from: ran.from ?? 0, to: end(ran.to) }, { from: part?.from ?? 0, to: end(part?.to) }];
  // formats.json gives the length to the hundredth.
  if (Math.abs(was.from - now.from) < SAME && (was.to === now.to || Math.abs(was.to - now.to) < 0.011)) return null;
  const words = ({ from, to }, given) => (from === 0 && (given.to ?? null) === null ? "the whole video" : (given.to ?? null) === null ? `the part from ${timeWords(from)} on` : partWords({ from, to: given.to }));
  return { was: words(was, ran), now: words(now, part || {}) };
}

// A shot change this close inside an end of a part makes no shot of its own
// (plan.js shotsOf()), so no page shows it, and the files open or close with a
// few frames of another shot.
const FLASH = 0.4;

// What a note says of such an end, with the second that leaves those frames
// out. `changes` are the seconds the picture changes at from one frame to the
// next, rising; `whole` says whether a file goes on to the part's end.
function flashNotes({ from, to }, changes, { fps, whole }) {
  const slack = slackAt(fps);
  const opens = from > 0 ? changes.filter((t) => t > from + slack && t < from + FLASH).pop() : undefined;
  const closes = whole ? changes.find((t) => t > to - FLASH && t < to - slack) : undefined;
  if ((closes ?? to) - (opens ?? from) < PART_LEAST) return [];
  const notes = [];
  if (opens !== undefined) notes.push(`The shot changes at ${timeWords(opens)}, ${(opens - from).toFixed(2)} s after the part begins, so the files open with a flash of the shot before: --from ${r3(opens)} leaves it out.`);
  if (closes !== undefined) notes.push(`The shot changes at ${timeWords(closes)}, ${(to - closes).toFixed(2)} s before the part ends, so the files close with a flash of the next shot: --to ${r3(closes)} leaves it out.`);
  return notes;
}

// ─── the video's clock ─────────────────────────────────────────────────────

// What a run reads of the video, in seconds of it: the part (`info.part`), or
// the whole.
const spanOf = (info) => info.part || { from: 0, to: info.duration };

// The windows of a crop.json for a smaller part of what it was planned for: as
// they stand, for the shots that part has, so a plan of a whole talk gives
// several clips. `raw` is the crop.json's contents, `read` gives its shots with
// the windows of one shape as a run reads them (plan.js readCrop()), or null
// for a shape it does not take, whose windows stay as they were written.
function cropOfPart(raw, part, duration, read) {
  const { from, to } = part;
  const shots = raw.shots.map((shot, i) => ({ shot, i })).filter(({ shot }) => Number(shot.end) > from + SAME && Number(shot.start) < to - SAME);
  const keys = [...new Set(shots.flatMap(({ shot }) => Object.keys(shot.windows || {})))];
  const planned = new Map(keys.map((key) => [key, read(key)]));
  const cut = shots.map(({ shot, i }, k) => {
    const [start, end] = [k ? Number(shot.start) : from, k + 1 < shots.length ? Number(shot.end) : to];
    const windows = Object.fromEntries(Object.entries(shot.windows || {}).map(([key, win]) => [key, planned.get(key) ? windowWithin(planned.get(key), key, i, start, end, win) : win]));
    return { ...shot, n: k + 1, start: r3(start), end: r3(end), ...(k ? {} : { cut: "start", fade: 0 }), windows };
  });
  // The covers' moment is the plan's where the part has it, else the middle of
  // the part's longest shot.
  const long = cut.reduce((a, b) => (b.end - b.start > a.end - a.start ? b : a));
  const cover = Number(raw.cover) >= from && Number(raw.cover) < to ? Number(raw.cover) : r3((long.start + long.end) / 2);
  const { from: _from, to: _to, ...rest } = raw;
  return { ...rest, ...(from === 0 && to === duration ? {} : { from: r3(from), to: r3(to) }), shots: cut, cover };
}

// How far a window cut to a part may be from the whole one's way, in pixels of
// the video, and how close together the moments lie that it is held to.
const OFF = 0.06;
const EACH = 0.04;

// The window of shot `i` between `start` and `end`, which lie inside of it: its
// own points there, and as many more as redraw its way, since a path is at rest
// at its first and its last point. A part that begins inside the fade into the
// shot takes the rest of the glide from the shot before along.
function windowWithin(shots, key, i, start, end, win) {
  const own = shots[i].windows[key];
  if (!own.path) return win;
  const settled = shots[i].start + (shots[i].fade || 0);
  const before = i > 0 && start > shots[i].start && start < settled ? shots[i - 1].windows[key] : null;
  const glides = Boolean(before && before.path && before.mode !== "pad" && own.mode !== "pad");
  // A window that stands still goes on standing where it does.
  if (!glides && own.path.length === 1) return { ...win, path: [[r3(start), ...own.path[0].slice(1)]] };
  const at = windowPath(shots, key);
  const wide = glides && before.w > own.w ? before : own;
  const sized = own.path.some((k) => k.length > 3) || (glides && (before.w !== own.w || before.path.some((k) => k.length > 3)));
  const inner = own.path.map((k) => k[0]).filter((t) => t > start + 0.001 && t < end - 0.001 && !(glides && t < settled));
  // Closer together at the two ends, where a path starts and stops at rest.
  const moments = [];
  for (let t = start; t < end - 0.004; t += Math.min(t - start, end - t) < 2 * EACH - 0.001 ? EACH / 5 : EACH) moments.push(t);
  let keys = [...new Set([start, ...(glides && settled < end ? [settled] : []), ...inner, end])].sort((a, b) => a - b);
  const most = Math.max(2, Math.ceil(30 * (end - start)));
  while (keys.length < most) {
    const ways = [0, 1, 2].map((n) => pchip(keys.map((t) => [t, at(t, i)[n]])));
    const worst = new Map();
    let k = 0;
    for (const t of moments) {
      while (k + 1 < keys.length - 1 && keys[k + 1] <= t) k++;
      const off = Math.max(...ways.map((way, n) => Math.abs(way(t) - at(t, i)[n])));
      if (off > (worst.get(k)?.off ?? OFF)) worst.set(k, { off, t });
    }
    if (!worst.size) break;
    keys = [...keys, ...[...worst.values()].map(({ t }) => t)].sort((a, b) => a - b).slice(0, most);
  }
  const path = keys.map((t) => {
    const [x, y, w] = at(t, i);
    return [r3(t), r1(x), r1(y), ...(sized ? [r1(w)] : [])];
  });
  const still = path.every((k) => k.slice(1).every((n, j) => n === path[0][j + 1]));
  return { ...win, w: wide.w, h: wide.h, path: still ? [path[0]] : path };
}

// ─── the files' clock ──────────────────────────────────────────────────────

// What of the video's frames, `times` in seconds (ffmpeg.js frameTimes()), the
// files of a part begin and end with: `first`, the one on show at `from`, as a
// player shows it, and `second`, the one after it; `last`, the one before `to`,
// `prior`, the one before that, and `next`, the one after it. A frame that comes a few milliseconds after a
// second belongs to it (plan.js slackAt()): the times a run prints are rounded,
// and some files round their own.
function edgesOf(times, { from, to }, fps) {
  const slack = slackAt(fps);
  const upTo = (t) => {
    let [lo, hi] = [0, times.length];
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (times[mid] < t) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const [a, b] = [upTo(from + slack), upTo(to - slack)];
  const at = (i) => (i >= 0 && i < times.length ? times[i] : null);
  return { first: at(a - 1), second: at(a), prior: at(b - 2), last: at(b - 1), next: at(b) };
}

// The part as its readings take it: with the frame on show where it begins
// (`shown`), which can stand since long before, and the last one before its end
// (`last`), which can stand till long after. The two can be one.
function partShown(part, times, fps) {
  const { first = null, last = null } = times ? edgesOf(times, part, fps) : {};
  return { ...part, ...(last === null ? {} : { last }), ...(first === null ? {} : { shown: first }) };
}

// How many places of a file at `fps` the first frame of a part takes, not always a
// whole number: as many as last the `till` seconds it is on show for, and more where
// the next one, or any after it, would come to the border between two places. A
// frame on a border goes to the one side or the other as ffmpeg's times are
// rounded, and a file at half the video's rate then showed its frames 0, 2, 5, 6
// and 8. `gap` is the time from the first frame to the next.
function firstPlaces(till, gap, sourceFps, fps) {
  // Frames at a steady rate come to so many spots within a place, evenly: to one
  // where the file has the video's rate, two at half of it, twelve for 25 of 60.
  const share = fps / sourceFps;
  const spots = Math.abs(gap * sourceFps - 1) < 0.1 ? Array.from({ length: 48 }, (_, i) => i + 1).find((n) => Math.abs(share * n - Math.round(share * n)) < 0.01) || 0 : 0;
  const apart = spots ? 1 / spots : gap * fps;
  const places = Math.max(till * fps, 0.5 + Math.min(0.25, apart / 2));
  if (!spots) return places;
  // A tenth of a place from every frame, or midway where they are nearer together.
  const off = Math.min(0.1, apart / 2);
  const past = (places - 0.5) % apart;
  return places + (past < off - 1e-6 ? off - past : past > apart - off + 1e-6 ? apart + off - past : 0);
}

// The second of the video the files' clock is 0 at, and the files' length.
//
// ffmpeg's fps filter puts each frame at the nearest place in the file, so a
// frame that comes in the first half of a place after `from` would take the
// place of the one on show there. Then the clock starts up to three quarters of
// a place before `from`, for the picture and the sound alike, and the sound is
// silent until `from`. In the same way the last frame before `to` gets its
// place, though the file is a part of a place longer for it, but not where that
// takes it over one of the lengths in `limits`, nor where the video runs faster
// than the files, which leave frames out all through.
function zeroOf(times, part, { sourceFps, fps, limits = [] }) {
  const { from, to } = part;
  const lasts = to - from;
  if (!times || !times.length) return { zero: from, seconds: lasts };
  const { first, second, prior, last } = edgesOf(times, part, sourceFps);
  const zero = first === null || second === null ? from : second - firstPlaces(second - from, second - first, sourceFps, fps) / fps;
  const faster = prior !== null && last - prior < 0.75 / fps;
  const needs = last === null || faster ? 0 : (Math.round((last - zero) * fps) + 1) / fps;
  const seconds = needs > lasts + 0.0005 && !limits.some((most) => lasts <= most + 0.0005 && needs > most + 0.0005) ? needs : lasts;
  return { zero, seconds };
}

// What rendering is given (render.js), from what the run holds on the video's
// clock: the same ctx, and for a part each time in it counted from where the
// files begin. `info.origin` moves with them, from which every ffmpeg run
// counts, and `info.cut` tells render.js where the reading starts and ends.
// The one place where the one clock becomes the other.
function onFilesClock(ctx, limits = []) {
  const { info, times } = ctx;
  if (!info.part) return ctx;
  const { from, to } = info.part;
  const fps = ctx.fps.num / ctx.fps.den;
  const { zero, seconds: asked } = zeroOf(times, info.part, { sourceFps: info.video.fps, fps, limits });
  // Shorter where the video's media ends before the part (ffmpeg.js mediaEnd()).
  const seconds = Math.min(asked, (info.part.ends ?? Infinity) - zero);
  const at = (t) => r6(t - zero);
  const { first, last, next } = times ? edgesOf(times, info.part, info.video.fps) : { first: null, last: null, next: null };
  const cut = {
    zero,
    asked,
    still: first !== null && first === last,
    // The frames read: from the one on show at `from` to the one before `to`.
    read: { from: first === null ? null : at(first) - 0.001, to: to < info.duration ? at(Math.min(next ?? to, to)) - 0.001 : null },
    // Where the sound begins and ends, null at the video's own.
    sound: { from: from > 0 ? at(from) : null, to: to < info.duration ? at(to) : null },
  };
  const window = (win) => (win && win.path ? { ...win, path: win.path.map(([t, ...rest]) => [at(t), ...rest]) } : win);
  const shots = ctx.shots.map((s) => ({ ...s, start: at(s.start), end: at(s.end), windows: Object.fromEntries(Object.entries(s.windows).map(([key, win]) => [key, window(win)])) }));
  shots[0].start = 0;
  return {
    ...ctx,
    // `last` where no frame comes after the part's last one, or the files run at
    // another rate, where the fps filter can end a place before it: that one has to
    // be told to stand to the end (ffmpeg.js lastTill()).
    info: { ...info, origin: (Number.isFinite(info.origin) ? info.origin : 0) + zero, duration: seconds, cut, last: last !== null && (next === null || Math.abs(info.video.fps - fps) > 0.01) && !cut.still ? at(last) : undefined },
    shots,
    cover: Math.max(0, at(ctx.cover)),
    held: ctx.held && { from: at(ctx.held.from), to: Math.min(seconds, at(ctx.held.to)) },
    times: times && Float64Array.from(times, (t) => t - zero).filter((t) => first === null || t >= at(first) - 1e-4),
  };
}
const r6 = (x) => Math.round(x * 1e6) / 1e6;

// A second of the files' clock on the video's, from the info rendering had.
const backAt = (info, t) => (info.cut ? r3(t + info.cut.zero) : t);

module.exports = { askedPart, plannedPart, partWanted, partIn, otherPart, partName, partWords, timeWords, clockTime, spanOf, cropOfPart, windowWithin, partShown, flashNotes, onFilesClock, backAt };
