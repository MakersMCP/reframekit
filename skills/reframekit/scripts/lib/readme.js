"use strict";

// A GIF of the video for the README of a repository: `--for readme`, a run of
// its own. A plan shows what the recording holds, moment by moment, where its
// picture changes and where it waits, to choose the part of it and of its
// picture by; a render draws the GIF (gif.js) as wide and as smooth as the size
// asked for takes (gifsize.js) and shows the pictures of the finished file.
//
// Its folder is its own (folder.js), with formats.json as its record: it has no
// windows, so no crop.json.

const fs = require("node:fs");
const path = require("node:path");
const { mustRun, openPicture, probe, onShow, mediaEnd, STANDS } = require("./ffmpeg");
const { trimFor, frameGraph, roomForLast, shownTimes, nudgeIn } = require("./render");
const { spanOf, onFilesClock, backAt } = require("./part");
const { fitGif, gifFile, gifInfo, rateText, FASTEST, SLOWEST } = require("./gifsize");
const { Changes, waitsIn, boxOf, momentsOf } = require("./changes");
const { momentsLayout, drawMoments, framesAt, drawLooks, sheetTitle } = require("./sheet");
const { pagesFor, pagesAsJson } = require("./focus");
const { wayIn, sure, NEW, finishStage, turn, printOf } = require("./folder");
const { checkFile } = require("./check");
const { toJson } = require("./json");
const { cut } = require("./params");
const words = require("./gifreport");

const GIF = words.GIF;
const r3 = (x) => Math.round(x * 1000) / 1000;
const r6 = (x) => Math.round(x * 1e6) / 1e6;

// ─── what a run is asked for ───────────────────────────────────────────────

// The most a GIF weighs where nobody says, and what can be asked for, in MB of
// a million bytes.
const MB = 5;
const MB_LEAST = 0.5;
const MB_MOST = 10;
// The seconds a GIF is cut to where it would be longer than a minute, as its last
// picture stands for one more, a little over it, as a film of a minute can last
// 60.06 s; and the most one can have.
const LENGTH = { max: 59, cut: 61 };
const { LONGEST } = words;
const FPS_LEAST = 5;
const FPS_MOST = 50;

// A part of the picture as "700,60 2080x1580", in the video's pixels as the
// ruler of look.png counts them: its left and top edge, then its size.
const AREA_LEAST = 32;
function readArea(value) {
  const m = /^(\d{1,5})\s*,\s*(\d{1,5})\s+(\d{1,5})\s*x\s*(\d{1,5})$/i.exec(value.trim());
  if (!m) throw new Error(`--area takes a part of the picture in the video's pixels, its left and top edge and then its size, such as '700,60 2080x1580', not ${cut(value)}`);
  const [x, y, w, h] = m.slice(1).map(Number);
  if (w < AREA_LEAST || h < AREA_LEAST) throw new Error(`--area takes at least ${AREA_LEAST}x${AREA_LEAST} pixels, not ${w}x${h}`);
  return { x, y, w, h };
}

// The area in the picture as shown, its edges on even pixels and never outside
// of what was asked for. One read a little past an edge ends there.
const OVER = 0.02;
function areaIn(area, { displayWidth: W, displayHeight: H }) {
  if (!area) return null;
  const { x, y, w, h } = area;
  if (x >= W || y >= H || x + w > W * (1 + OVER) || y + h > H * (1 + OVER)) throw new Error(`--area ${words.areaText([x, y, w, h])} reaches past the picture, which is ${W}x${H}`);
  const [left, top] = [2 * Math.ceil(x / 2), 2 * Math.ceil(y / 2)];
  const [right, bottom] = [2 * Math.floor(Math.min(W, x + w) / 2), 2 * Math.floor(Math.min(H, y + h) / 2)];
  if (right - left < AREA_LEAST - 2 || bottom - top < AREA_LEAST - 2) throw new Error(`--area ${words.areaText([x, y, w, h])} holds almost none of the picture, which is ${W}x${H}`);
  return { x: left, y: top, w: right - left, h: bottom - top };
}

function readMb(value) {
  const m = /^(\d+(?:\.\d+)?)\s*(?:mb)?$/i.exec(String(value).trim());
  const mb = m ? Number(m[1]) : NaN;
  if (!(mb >= MB_LEAST && mb <= MB_MOST)) throw new Error(`--mb takes the most megabytes the GIF may weigh, ${MB_LEAST} to ${MB_MOST}, not ${cut(String(value))}`);
  return mb;
}

const WAITS_LEAST = 0.3;
const WAITS_MOST = 30;

// The stretches of the video to leave out, "19-22.5,1:05-1:20", in their order and
// those that touch as one.
const SKIPS = 40;
function readSkip(value, parseTime) {
  const list = value.split(",").map((one) => {
    const m = /^([^-]+)-([^-]+)$/.exec(one.trim());
    if (!m) throw new Error(`--skip takes stretches of the video to leave out, each from a second to another, such as 19-22.5 or 1:05-1:20,1:31-1:34, not ${cut(one.trim() || value)}`);
    const [from, to] = [parseTime("--skip", m[1].trim()), parseTime("--skip", m[2].trim())];
    if (!(to > from)) throw new Error(`--skip takes a stretch from a second to a later one, not ${cut(one.trim())}`);
    return { from, to };
  });
  if (list.length > SKIPS) throw new Error(`--skip takes up to ${SKIPS} stretches, not ${list.length}`);
  return joined(list);
}
const joined = (list) => {
  const out = [];
  for (const one of [...list].sort((a, b) => a.from - b.from)) {
    const last = out[out.length - 1];
    if (last && one.from <= last.to + 1e-6) last.to = Math.max(last.to, one.to);
    else out.push({ from: one.from, to: one.to });
  }
  return out;
};

// Reads the options of a GIF's run from the raw values, those of --for readme
// alone but `mb`, which other files take too (reframekit.js). `parseTime` is
// reframekit.js's.
const OWN = ["area", "waits", "skip"];
const NONE = {
  mode: "it keeps the picture's own shape, or that of the part --area gives",
  pad: "it keeps the picture's own shape, or that of the part --area gives",
  brand: "nothing in it is padded",
  crop: "it has no windows: --area gives the part of the picture it shows",
  cuts: "--from and --to give the part of the video it shows",
  steps: "it has no windows: --area gives the part of the picture it shows",
  focus: "it has no windows that move: --area gives the part of the picture it shows",
  close: "it has no windows that move: --area gives the part of the picture it shows",
  steady: "it has no windows that move: --area gives the part of the picture it shows",
  resolution: "it is as wide as its megabytes allow, up to what the recording shows",
  lufs: "it has no sound",
  "sound-tracks": "it has no sound",
  cover: "it has no cover: a page shows its first picture until it plays",
};
// What a GIF has no use for is refused before any of it is read.
function refuseForGif(places, raw) {
  if (!places.some((p) => p.gif)) return;
  if (places.length > 1) throw new Error("--for readme makes a GIF in a run of its own: give the other places a run of theirs");
  for (const [key, why] of Object.entries(NONE)) if (raw[key] !== undefined) throw new Error(`${key === "focus" ? "focus" : `--${key}`} is not for the GIF --for readme makes: ${why}`);
}
function gifOptions(options, raw, parseTime) {
  const gif = options.places.some((p) => p.gif);
  const given = (key) => raw[key] !== undefined;
  const own = OWN.filter(given);
  if (!gif) {
    if (own.length) throw new Error(`--${own[0]} is for a GIF, which --for readme makes`);
    return;
  }
  if (options.fps !== undefined && !(options.fps >= FPS_LEAST && options.fps <= FPS_MOST)) throw new Error(`--fps takes ${FPS_LEAST} to ${FPS_MOST} for a GIF, the most frames a second it may have`);
  if (options.seconds > LONGEST) throw new Error(`--seconds takes at most ${LONGEST} for a GIF`);
  options.mb = given("mb") ? readMb(raw.mb) : MB;
  if (given("area")) options.area = readArea(raw.area);
  if (given("skip")) options.skip = readSkip(raw.skip, parseTime);
  if (given("waits")) {
    options.waits = parseTime("--waits", raw.waits);
    if (!(options.waits >= WAITS_LEAST && options.waits <= WAITS_MOST)) throw new Error(`--waits takes the seconds a still stretch may last, ${WAITS_LEAST} to ${WAITS_MOST}, not ${cut(String(raw.waits))}`);
  }
}

// ─── how long it is ────────────────────────────────────────────────────────

// What of a stretch is outside of those in `gaps`, which are in their order.
function outside({ from, to }, gaps) {
  const out = [];
  let at = from;
  for (const g of gaps) {
    if (g.to <= at || g.from >= to) continue;
    if (g.from > at) out.push({ from: at, to: g.from });
    at = g.to;
  }
  if (at < to) out.push({ from: at, to });
  return out;
}

// The stretches a GIF leaves out where the recording waits longer than `most`:
// all of a wait but its first seconds, of what is not skipped anyway. One that
// reaches the end, `till`, keeps its last moment too, a place of the slowest GIF at
// least, so that the last picture of the recording is the GIF's.
const LAST = 0.3;
function passedOf(waits, most, skipped = [], till = Infinity) {
  if (most === undefined) return [];
  const end = outside({ from: -Infinity, to: till }, skipped).reduce((_, one) => one.to, till);
  return waits.flatMap((w) => {
    let stays = most;
    return outside(w, skipped).flatMap(({ from, to }) => {
      const at = from + stays;
      const until = to > end - LAST ? end - LAST : to;
      stays = Math.max(0, at - to);
      return until - at > 0.05 ? [{ from: r3(at), to: r3(until) }] : [];
    });
  });
}

// The GIF's own clock, which stands still where the recording is passed over:
// on() gives the GIF's second for one of the video, back() the video's.
function clockOf(passed, from) {
  const on = (t) => passed.reduce((left, p) => left - Math.max(0, Math.min(t, p.to) - p.from), t) - from;
  const back = (s) => passed.reduce((t, p) => (t >= p.from - 1e-6 ? t + p.to - p.from : t), s + from);
  return { on, back };
}

// Where the picture ends, which a longer sound can follow.
function pictureTill(info, data, span) {
  const v = info.video;
  if (info.part && Number.isFinite(info.part.ends) && info.part.ends > span.from && info.part.ends < span.to - 0.05) return info.part.ends;
  if (info.part || info.last !== undefined) return span.to;
  const own = v.duration > 0 ? v.startTime + v.duration - (Number.isFinite(info.origin) ? info.origin : 0) : data.lastFrameTime + 1 / (v.fps > 0 ? v.fps : 30);
  return own < span.to - 0.05 ? own : span.to;
}

// Where the last frame ends, well before `till`, or null: a file can state more
// than it holds, as one cut off in its download does.
const SHORT = 0.5;
async function framesEnd(info, data, span, till, name) {
  const last = data.lastFrameTime;
  if (info.part || info.last !== undefined || !(till - last > SHORT)) return null;
  const ends = await mediaEnd({ ...info, audio: null, part: { from: span.from, to: till, last } }, name, null);
  return ends !== null && ends < till - SHORT && ends > span.from ? ends : null;
}

// How long a frame stands at least, in hundredths of a second: as the rate asked
// for has it, or the video's own where that is lower.
function fastestOf(v, fps) {
  const asked = fps ? Math.ceil(100 / fps - 1e-6) : FASTEST;
  return Math.min(SLOWEST, Math.max(asked, v.variable || !(v.fps > 0) ? 0 : Math.floor(100 / v.fps + 1e-6)));
}

// ─── the frames ────────────────────────────────────────────────────────────

// Hands raw frames of `size` bytes from a program's output on, one after
// another: take(frame) gets a buffer of `held` that go round, and answers false
// once it needs no more. What it answers is waited for, as one frame can take long
// to draw. `failed` is what it threw, which the run it reads from does not tell.
function framed(size, held, take) {
  const ring = Array.from({ length: held }, () => Buffer.allocUnsafe(size));
  const got = { have: 0, failed: null, onChunk: null };
  let at = 0;
  got.onChunk = async (chunk) => {
    for (let o = 0; o < chunk.length; ) {
      const some = Math.min(size - got.have, chunk.length - o);
      chunk.copy(ring[at], got.have, o, o + some);
      got.have += some;
      o += some;
      if (got.have < size) return true;
      got.have = 0;
      try {
        const said = await take(ring[at]);
        // One nobody keeps gives its buffer to the next.
        if (said !== null) at = (at + 1) % held;
        if (said === false) return false;
      } catch (err) {
        got.failed = err;
        return false;
      }
    }
    return true;
  };
  return got;
}
const done = (got, what) => {
  if (got.failed) throw got.failed;
  if (got.have) throw new Error(`${what} failed: the last one is not whole, as when the disk or the quota is full`);
};

// Reads the part's frames for the coder: frames({ width, height, delay }, each)
// (gifsize.js fitGif()), a frame for every `delay` hundredths of a second, as
// `picture` cuts and scales it. A frame at a second `passed` over (of the
// video's clock) is left out. `ends` is where the GIF ends on that clock,
// { end, atCut, before } as trimFor() gives it, or null, and `till` where the
// picture does: the last frame before it gets a place of its own, however short
// it stands. `seconds` takes by its `delay` the video's second of each frame that
// is kept. A place shows a frame that comes up to half a place after its own second,
// so it goes by that frame's (render.js shownTimes()).
function framesOf({ info, name, picture, times, work, ends, till, passed, seconds = {} }) {
  return async ({ width, height, delay }, each) => {
    const fps = { num: 100, den: delay };
    const ctx = roomForLast(onFilesClock({ info, picture, work, times, fps, cover: 0, shots: [{ start: 0, end: 0, windows: {} }] }), [], true);
    let trim = null;
    // One frame at least.
    if (ends) trim = { ...ends, end: r6(Math.max(delay / 200, ends.end - (ctx.info.cut ? ctx.info.cut.zero : 0))) };
    const moment = shownTimes(ctx.times, 100 / delay, ctx.info.duration, nudgeIn(ctx));
    const { last } = info.part || info;
    const own = (seconds[delay] = seconds[delay] || []);
    let n = 0;
    let kept = 0;
    const got = framed(3 * width * height, 3, async (frame) => {
      const at = backAt(ctx.info, moment(n++).at);
      // To the thousandth, as the stretches passed over are given.
      const t = r3(at < till - 1e-6 ? at : last);
      if (passed.some((p) => t >= p.from - 1e-6 && t < p.to - 1e-6)) return null;
      own[kept++] = t;
      return (await each(frame)) !== false;
    });
    const what = `Reading the frames of ${name}`;
    await mustRun(["-v", "error", ...openPicture(ctx.info), "-an", "-sn", "-dn", "-filter_complex", frameGraph({ width, height, trim, fps, hold: 0 }, ctx), "-map", "[v]", "-f", "rawvideo", "pipe:1"], what, { cwd: work, onChunk: got.onChunk });
    done(got, what);
    if (!kept) throw new Error(`${what} failed: there is no picture in the part`);
  };
}

// The pictures of the finished GIF at `places`, counted in its own frames, each
// `w` by `h`.
async function picturesOf(places, { w, h, delay, work }) {
  const wanted = new Set(places);
  const last = Math.max(...places);
  const out = new Map();
  let n = 0;
  const got = framed(3 * w * h, 1, (frame) => {
    if (wanted.has(n)) out.set(n, Buffer.from(frame));
    return n++ < last;
  });
  const what = `Reading ${GIF} back`;
  await mustRun(["-v", "error", "-i", GIF, "-vf", `fps=100/${delay}:start_time=0,scale=${w}:${h}:flags=area+accurate_rnd+full_chroma_int,format=rgb24`, "-f", "rawvideo", "pipe:1"], what, { cwd: work, onChunk: got.onChunk });
  done(got, what);
  return out;
}

// How much there is to see in a small picture: its edges, a strong one counting
// for no more than a line of letters does, and the noise of a flat ground for
// nothing.
const EDGE_LEAST = 6;
const EDGE_MOST = 48;
function fullness(px, w, h) {
  let sum = 0;
  let above = new Float32Array(w);
  for (let y = 0; y < h; y++) {
    const row = new Float32Array(w);
    for (let x = 0; x < w; x++) {
      const i = 3 * (y * w + x);
      row[x] = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
      for (const d of [x ? Math.abs(row[x] - row[x - 1]) : 0, y ? Math.abs(row[x] - above[x]) : 0]) if (d >= EDGE_LEAST) sum += Math.min(EDGE_MOST, d);
    }
    above = row;
  }
  return sum;
}

// Where most of a GIF's bytes go, when that is a small part of its time: the
// shortest stretch that holds HEAVY of them, in places, or null. Its first picture
// is a whole one whatever moves. A GIF was held to its size from HELD of it on.
const HELD = 0.85;
const HEAVY = 0.6;
const BRIEF = 0.25;
function heavyOf(images) {
  const sizes = images.map((m, k) => (k ? m.data.length : 0));
  const all = images.reduce((sum, m) => sum + m.data.length, 0);
  let [held, a, best] = [0, 1, null];
  for (let z = 1; z < images.length; z++) {
    held += sizes[z];
    while (held - sizes[a] >= HEAVY * all) held -= sizes[a++];
    const [from, to] = [images[a].from, images[z].from + 1];
    if (held >= HEAVY * all && (!best || to - from < best.to - best.from)) best = { from, to, share: held / all };
  }
  return best && best.to - best.from <= BRIEF * images[images.length - 1].until ? best : null;
}

// ─── the run ───────────────────────────────────────────────────────────────

// A plan or a render, from where reframe.js has read what the video is, picked
// the folder and opened a hidden one in it. `read` reads the picture, `shotsIn`
// finds the shots in what it read, `ifListed` lists the video's packets, `kept`
// is what the run does with the files an earlier one left, `from` the paths of
// the video and the folder from the one the run was started in.
async function makeGif({ video, options, info, stage, folder, dir, source, notes, look, tools, log, read, shotsIn, times, ifListed, kept, program, from, version }) {
  const name = path.basename(video);
  const v = info.video;
  const span = spanOf(info);
  const { work } = stage;
  const place = options.places[0];
  const next = words.nextParams({ ...from, options });
  const most = options.mb * 1e6;
  log(`Reading ${name} (${v.displayWidth}x${v.displayHeight}, ${words.partText(info, span)})`);
  const area = areaIn(options.area, v);
  const seen = new Changes(area && { x: area.x / v.displayWidth, y: area.y / v.displayHeight, w: area.w / v.displayWidth, h: area.h / v.displayHeight });
  const data = await read(info, work, dir, (copy, gw, gh, fps) => seen.take(copy, gw, gh, fps));
  if (data.picture && !area) notes.push(`Black bars were found around the picture, so the GIF shows the ${data.picture.w}x${data.picture.h} inside them.`);
  const picture = area || data.picture || { x: 0, y: 0, w: v.displayWidth, h: v.displayHeight };
  // A render leaves frames out by their own times. A plan's pages ask for them where
  // a frame can stand long.
  if (!times && (!options.plan || v.variable || v.fps < 1 / STANDS || info.last !== undefined)) times = await ifListed("times");

  // What it shows, and for how long.
  const stated = pictureTill(info, data, span);
  const till = (await framesEnd(info, data, span, stated, name)) ?? stated;
  // A file cut short in its download, or one whose sound goes on.
  if (till < span.to - SHORT) notes.push(`The last frame of ${name} is at ${words.secs(data.lastFrameTime)}, though the file states ${words.secs(info.duration)}: there is no picture after it.`);
  const shown = { from: span.from, to: till };
  const changes = seen.within(data.frames.map((f) => f.t), shown);
  const waits = waitsIn(changes, shown, data);
  const skipped = (options.skip || []).map((s) => ({ from: Math.max(s.from, span.from), to: Math.min(s.to, till) }));
  const past = skipped.findIndex((s) => !(s.to > s.from));
  if (past >= 0) throw new Error(`--skip leaves out ${words.secs(options.skip[past].from)} to ${words.secs(options.skip[past].to)}, which is not in ${info.part ? "the part" : "the video"}: that goes from ${words.secs(span.from)} to ${words.secs(till)}`);
  const delay = fastestOf(v, options.fps);
  // It has no windows, which the look pages ask of a shot.
  const shots = shotsIn(data).map((s) => ({ ...s, windows: {} }));
  // How long the GIF is with waits of `most` seconds at most, and where in the
  // video it ends.
  const lengthWith = (most) => {
    const passed = passedOf(waits, most, skipped, till);
    const gone = joined([...passed, ...skipped]);
    const clock = clockOf(gone, span.from);
    const whole = clock.on(till);
    const trim = trimFor({ limits: { seconds: LENGTH } }, { duration: whole, shots: shots.map((s) => ({ start: clock.on(s.start) })), seconds: options.seconds, trim: options.trim !== false, fps: 100 / delay, videoFps: v.fps });
    return { passed, gone, clock, whole, trim, lasts: trim ? trim.end : whole, at: r3(trim ? clock.back(trim.end) : till) };
  };
  const { passed, gone, clock, whole, trim, lasts, at } = lengthWith(options.waits);
  if (!(whole >= 0.2)) throw new Error(`--skip leaves nothing of ${info.part ? "the part" : "the video"}, which goes from ${words.secs(span.from)} to ${words.secs(till)}`);
  if (!options.plan && lasts > LONGEST) throw new Error(`The GIF would last ${whole.toFixed(2)} s, and --no-trim keeps one of up to ${LONGEST} s: give a shorter part with --from and --to`);
  const ends = trim && { ...trim, end: at, ...(trim.before === undefined ? {} : { before: r3(clock.back(trim.before)) }) };
  // A plan names every wait of the part, which is chosen by them.
  const until = ends && !options.plan ? ends.end : till;
  const stills = waits.flatMap((w) => outside(w, skipped)).map((w) => ({ from: r3(w.from), to: r3(Math.min(w.to, until)) })).filter((w) => w.to - w.from >= words.TOLD);
  const less = options.waits === undefined && stills.length ? lengthWith(words.ONE) : null;
  const all = data.picture || { x: 0, y: 0, w: v.displayWidth, h: v.displayHeight };
  // Without the change it ends before, which the copy up to half a step earlier shows.
  const inIt = { from: span.from, to: ends ? ends.end - 0.5 / data.fps - 1e-6 : till };
  const changed = boxOf(changes, inIt, v, all);
  const box = changed && changed.w * changed.h < all.w * all.h ? changed : null;
  const list = (p) => [p.x, p.y, p.w, p.h];
  const gif = {
    mb: options.mb,
    shows: list(picture),
    // The part of the picture nearly all that changes lies in: all of it where
    // that is most of it, and null where nothing changes.
    changes: changed && list(changed),
    waits: options.waits ?? null,
    stills,
    // What it would be with waits of a second at most.
    ...(less ? { withoutWaits: { lasts: r3(less.lasts), at: less.at } } : {}),
    passed: passed.filter((p) => !ends || p.from < ends.end),
    ...(skipped.length ? { skipped: skipped.map((s) => ({ from: r3(s.from), to: r3(s.to) })) } : {}),
    // Of the plan's part, before a cut to the length a GIF has at most.
    whole: r3(whole),
    lasts: r3(lasts),
    ends: ends && { at: ends.end, atCut: ends.atCut, ...(ends.before === undefined ? {} : { before: ends.before }), why: ends.why, limit: ends.limit },
  };

  const put = (file, bytes) => fs.writeFileSync(path.join(sure(stage), file), bytes, NEW);
  const title = (size, seconds, of) => (room) => sheetTitle(name, { displayWidth: size[0], displayHeight: size[1] }, seconds, of, room);
  const files = [];
  let looks = [];
  if (options.plan || look) {
    const three = [...shots].sort((a, b) => b.end - b.start - (a.end - a.start)).slice(0, 3).sort((a, b) => a.start - b.start);
    const { pages } = pagesFor({ shots: look ? shots : three, look, plan: true, fps: v.fps, times, shown: info.part ? info.part.shown ?? null : null });
    log(`Drawing ${pages.map((p) => p.file).join(", ")}`);
    const parts = [...(area ? [{ ...area }] : []), ...(box ? [{ ...box, dash: true }] : [])];
    looks = await drawLooks({ info, pages: pages.map((p) => ({ ...p, things: [], more: 0 })), work, parts, words: words.lookWords(area, box) });
    for (const page of looks) put(page.file, page.png);
  }

  if (options.plan) {
    // The moments of all of the part, as the plan is there to choose from it.
    const moments = momentsOf(changes, shown);
    log("Drawing sheet.png");
    const layout = momentsLayout(moments.length, picture.w, picture.h);
    const frames = await framesAt({ info, times: moments, shown: times, w: layout.w, h: layout.h, work, page: "sheet.png", part: picture });
    const page = drawMoments({ file: "sheet.png", title: title([picture.w, picture.h], till - span.from, `${moments.length} MOMENTS`), words: "MOMENTS OF THE VIDEO, EACH WITH ITS SECOND THERE.", moments: moments.map((t, i) => ({ label: `${t.toFixed(1)} S`, pixels: frames[i] })), layout });
    put(page.file, page.png);
    gif.moments = moments.map(r3);
    files.push(...earlierGif(place, folder, kept));
  } else {
    const seconds = {};
    const told = info.part || info.last !== undefined ? info : { ...info, duration: till, last: data.lastFrameTime };
    // A frame past the end is one whose time went wrong.
    const until = ends || (data.lastFrameTime > till ? { end: till } : null);
    const frames = framesOf({ info: told, name, picture, times, work, ends: until, till, passed: gone, seconds });
    const made = await fitGif({ width: picture.w, height: picture.h, seconds: lasts, most, fastest: delay, frames, log });
    if (made.missed) throw new Error(`${name} makes no GIF of ${options.mb} MB: ${words.secs(lasts)} of it weigh more even at ${made.lowest.width}x${made.lowest.height} and ${rateText(made.lowest.delay)} frames a second. Give a shorter part with --from and --to, a smaller part of its picture with --area, or a larger --mb`);
    fs.writeFileSync(path.join(wayIn(work), GIF), gifFile(made), NEW);
    const at = path.join(work, GIF);
    const back = probe(at, GIF);
    const says = gifInfo(at);
    const checks = checkFile(at, place, { info: back, gif: says });
    log("Drawing sheet.png and look.png");
    const last = made.frames - 1;
    // By the video's seconds of its frames, as each stretch that is left out ends
    // at a whole place.
    const own = seconds[made.delay].slice(0, made.frames);
    const on = (t) => own.reduce((best, s, k) => (Math.abs(s - t) < Math.abs(own[best] - t) ? k : best), 0);
    const inside = changes.filter((s) => !gone.some((p) => s.t >= p.from && s.t < p.to) && s.t <= inIt.to);
    const places = [...new Set([...momentsOf(inside, inIt).map(on), last])].sort((a, b) => a - b);
    const layout = momentsLayout(places.length, made.width, made.height);
    const small = await picturesOf(places, { w: layout.w, h: layout.h, delay: made.delay, work });
    const ofVideo = (k) => (k < own.length ? own[k] : own[last] + ((k - last) * made.delay) / 100);
    gif.moments = places.map((k) => r3(ofVideo(k)));
    const heavy = back.bytes > HELD * most && heavyOf(made.images);
    if (heavy) gif.heavy = { from: r3(ofVideo(heavy.from)), to: r3(ofVideo(heavy.to)), share: Math.round(100 * heavy.share) / 100 };
    const page = drawMoments({ file: "sheet.png", title: title([made.width, made.height], says.seconds, "GIF"), words: "PICTURES OF THE GIF, EACH WITH ITS SECOND THERE AND THE VIDEO'S.", moments: places.map((k) => ({ label: `${((k * made.delay) / 100).toFixed(1)} S (${ofVideo(k).toFixed(1)})`, pixels: small.get(k) || null })), layout });
    put(page.file, page.png);
    // The fullest of them, as large as a README has it: letters are read there.
    if (!looks.length) {
      const full = places.map((k) => (small.has(k) ? fullness(small.get(k), layout.w, layout.h) : -1));
      const fullest = places[full.lastIndexOf(Math.max(...full))];
      const wide = words.wideInReadme(made);
      const high = Math.max(1, Math.round((wide * made.height) / made.width));
      const one = await picturesOf([fullest], { w: wide, h: high, delay: made.delay, work });
      put("look.png", words.asShown(one.get(fullest), wide, high));
      gif.fullest = r3((fullest * made.delay) / 100);
    }
    fs.renameSync(path.join(wayIn(work), GIF), path.join(wayIn(stage.stage), GIF));
    files.push({
      place: place.name,
      label: place.label,
      file: GIF,
      width: made.width,
      height: made.height,
      fps: Math.round(1e5 / made.delay) / 1000,
      seconds: says.seconds,
      bytes: back.bytes,
      pictures: says.images,
      trimmed: ends,
      videoBytes: source.bytes,
      pass: !checks.some((c) => c.status === "fail"),
      checks,
    });
  }

  // The record and the words.
  const staged = [...kept.staged(), "formats.json", "FORMATS.md"];
  const removed = kept.removeFor(staged);
  const formats = {
    reframekit: version,
    video: name,
    ...(options.plan ? { plan: true } : {}),
    ...(info.part ? { from: r3(info.part.from), to: r3(info.part.to) } : {}),
    source: { file: source.file, bytes: source.bytes, width: v.displayWidth, height: v.displayHeight, fps: Math.round(v.fps * 100) / 100, seconds: Math.round(info.duration * 100) / 100, rotation: v.rotation, picture: list(data.picture || { x: 0, y: 0, w: v.displayWidth, h: v.displayHeight }) },
    gif,
    ...(looks.length ? { look: pagesAsJson(looks) } : {}),
    files,
    shots: shots.map((s) => ({ n: s.n, start: s.start, end: s.end, cut: s.cut })),
    limits: { [place.name]: place.limits },
    sources: words.sources([place]),
    notes,
    ffmpeg: tools.version,
  };
  put("FORMATS.md", words.markdown({ ...formats, asked: Boolean(area) }, { next, program, removed }));
  Object.assign(formats, kept.writtenOf(kept.keptFor(staged, removed)));
  put("formats.json", toJson(formats, 2) + "\n");
  // A signal that came meanwhile is heard before the files move in.
  await turn();
  source.same();
  finishStage(stage, removed, folder);
  return { dir, gif: true, plan: Boolean(options.plan), formats, asked: Boolean(area), next, program, removed };
}

// The GIF an earlier render left, which a plan leaves where it is, as the file
// itself says.
function earlierGif(place, folder, kept) {
  if (!kept.keptFor([], []).includes(GIF)) return [];
  const at = path.join(folder.dir, GIF);
  const says = gifInfo(at);
  const { bytes } = printOf(at);
  const checks = checkFile(at, place, { info: { bytes, formatName: "gif" }, gif: says });
  return [{ place: place.name, label: place.label, file: GIF, ...(says ? { width: says.width, height: says.height, seconds: says.seconds } : {}), bytes, pass: !checks.some((c) => c.status === "fail"), checks, earlier: true }];
}

module.exports = { refuseForGif, gifOptions, readSkip, heavyOf, readArea, areaIn, readMb, passedOf, clockOf, fastestOf, framesOf, makeGif, GIF, LONGEST };
