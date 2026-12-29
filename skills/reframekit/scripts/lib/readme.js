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
const { mustRun, openPicture, probe, onShow, STANDS } = require("./ffmpeg");
const { trimFor, frameGraph, roomForLast } = require("./render");
const { spanOf, onFilesClock, backAt } = require("./part");
const { fitGif, gifFile, gifInfo, rateText, FASTEST, SLOWEST } = require("./gifsize");
const { changesOf, waitsIn, boxOf, momentsOf } = require("./changes");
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
// The seconds a GIF is cut to, from a minute on, as its last picture stands for
// one more; and the most one can have.
const LENGTH = { max: 59, cut: 60 };
const LONGEST = 180;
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

// Reads the options of a GIF's run from the raw values, those of --for readme
// alone, and refuses what a GIF has no use for. `parseTime` is reframekit.js's.
const OWN = ["mb", "area", "waits"];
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
  lufs: "it has no sound",
  cover: "it has no cover: a page shows its first picture until it plays",
};
function gifOptions(options, raw, parseTime) {
  const gif = options.places.some((p) => p.gif);
  const given = (key) => raw[key] !== undefined;
  const own = OWN.filter(given);
  if (!gif) {
    if (own.length) throw new Error(`--${own[0]} is for a GIF, which --for readme makes`);
    return;
  }
  if (options.places.length > 1) throw new Error("--for readme makes a GIF in a run of its own: give the other places a run of theirs");
  for (const [key, why] of Object.entries(NONE)) if (given(key)) throw new Error(`${key === "focus" ? "focus" : `--${key}`} is not for the GIF --for readme makes: ${why}`);
  if (options.fps !== undefined && !(options.fps >= FPS_LEAST && options.fps <= FPS_MOST)) throw new Error(`--fps takes ${FPS_LEAST} to ${FPS_MOST} for a GIF, the most frames a second it may have`);
  options.mb = given("mb") ? readMb(raw.mb) : MB;
  if (given("area")) options.area = readArea(raw.area);
  if (given("waits")) {
    options.waits = parseTime("--waits", raw.waits);
    if (!(options.waits >= WAITS_LEAST && options.waits <= WAITS_MOST)) throw new Error(`--waits takes the seconds a still stretch may last, ${WAITS_LEAST} to ${WAITS_MOST}, not ${cut(String(raw.waits))}`);
  }
}

// ─── how long it is ────────────────────────────────────────────────────────

// The stretches a GIF leaves out where the recording waits longer than `most`:
// all of a wait but its first seconds.
const passedOf = (waits, most) => (most === undefined ? [] : waits.filter((w) => w.to - w.from > most + 0.05).map((w) => ({ from: r3(w.from + most), to: r3(w.to) })));

// The GIF's own clock, which stands still where the recording is passed over:
// on() gives the GIF's second for one of the video, back() the video's.
function clockOf(passed, from) {
  const on = (t) => passed.reduce((left, p) => left - Math.max(0, Math.min(t, p.to) - p.from), t) - from;
  const back = (s) => passed.reduce((t, p) => (t > p.from + 1e-6 ? t + p.to - p.from : t), s + from);
  return { on, back };
}

// Where the picture ends, which a longer sound can follow.
function pictureTill(info, data, span) {
  const v = info.video;
  if (info.last !== undefined || (info.part && info.part.last !== undefined)) return span.to;
  const origin = Number.isFinite(info.origin) ? info.origin : 0;
  const own = v.duration > 0 ? v.startTime + v.duration - origin : !info.part && Number.isFinite(data.lastFrameTime) ? data.lastFrameTime + 1 / (v.fps > 0 ? v.fps : 30) : Infinity;
  const till = Math.min(own, (info.part && info.part.ends) ?? Infinity);
  return till < span.to - 0.05 ? till : span.to;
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
// once it needs no more. `failed` is what it threw, as an error thrown in the
// pipe's own event would end the process.
function framed(size, held, take) {
  const ring = Array.from({ length: held }, () => Buffer.allocUnsafe(size));
  const got = { have: 0, failed: null, onStdout: null };
  let at = 0;
  got.onStdout = (chunk) => {
    for (let o = 0; o < chunk.length; ) {
      const some = Math.min(size - got.have, chunk.length - o);
      chunk.copy(ring[at], got.have, o, o + some);
      got.have += some;
      o += some;
      if (got.have < size) return true;
      got.have = 0;
      try {
        const said = take(ring[at]);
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
// { end, atCut, before } as trimFor() gives it, or null.
function framesOf({ info, name, picture, times, work, ends, passed, limits }) {
  return async ({ width, height, delay }, each) => {
    const fps = { num: 100, den: delay };
    const ctx = roomForLast(onFilesClock({ info, picture, work, times, fps, cover: 0, shots: [{ start: 0, end: 0, windows: {} }] }, limits), limits);
    let trim = null;
    if (ends) {
      const zero = ctx.info.cut ? ctx.info.cut.zero : 0;
      // A place shows a frame of up to half a place later, and none of the shot
      // after the one it ends with.
      const cutAt = ends.atCut ? (ends.before ?? ends.end) - delay / 200 : Infinity;
      trim = { end: r6(Math.max(delay / 200, Math.min(ends.end, cutAt) - zero)), atCut: false };
    }
    let n = 0;
    let kept = 0;
    const got = framed(3 * width * height, 3, (frame) => {
      const t = backAt(ctx.info, (n++ * delay) / 100);
      if (passed.some((p) => t >= p.from - 1e-6 && t < p.to - 1e-6)) return null;
      kept++;
      return each(frame) !== false;
    });
    const what = `Reading the frames of ${name}`;
    await mustRun(["-v", "error", ...openPicture(ctx.info), "-an", "-sn", "-dn", "-filter_complex", frameGraph({ width, height, trim, fps, hold: 0 }, ctx), "-map", "[v]", "-f", "rawvideo", "pipe:1"], what, { cwd: work, onStdout: got.onStdout });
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
  await mustRun(["-v", "error", "-i", GIF, "-vf", `fps=100/${delay}:start_time=0,scale=${w}:${h}:flags=area+accurate_rnd+full_chroma_int,format=rgb24`, "-f", "rawvideo", "pipe:1"], what, { cwd: work, onStdout: got.onStdout });
  done(got, what);
  return out;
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
  const data = await read(info, work, dir);
  const area = areaIn(options.area, v);
  if (data.picture && !area) notes.push(`Black bars were found around the picture, so the GIF shows the ${data.picture.w}x${data.picture.h} inside them.`);
  const picture = area || data.picture || { x: 0, y: 0, w: v.displayWidth, h: v.displayHeight };
  if (!times && (v.variable || v.fps < 1 / STANDS || info.last !== undefined)) times = await ifListed("times");

  // What it shows, and for how long.
  const till = pictureTill(info, data, span);
  const shown = { from: span.from, to: till };
  const changes = changesOf(data.frames, shown);
  const waits = waitsIn(changes, shown);
  const passed = passedOf(waits, options.waits);
  const clock = clockOf(passed, span.from);
  const delay = fastestOf(v, options.fps);
  // It has no windows, which the look pages ask of a shot.
  const shots = shotsIn(data).map((s) => ({ ...s, windows: {} }));
  const whole = clock.on(till);
  const trim = trimFor({ limits: { seconds: LENGTH } }, { duration: whole, shots: shots.map((s) => ({ start: clock.on(s.start) })), seconds: options.seconds, trim: options.trim !== false, fps: 100 / delay, videoFps: v.fps });
  if (!trim && whole > LONGEST) throw new Error(`The GIF would last ${whole.toFixed(2)} s, and --no-trim keeps one of up to ${LONGEST} s: give a shorter part with --from and --to`);
  const lasts = trim ? trim.end : whole;
  const ends = trim && { ...trim, end: r3(clock.back(trim.end)), ...(trim.before === undefined ? {} : { before: r3(clock.back(trim.before)) }) };
  const stills = waits.map((w) => ({ from: r3(w.from), to: r3(Math.min(w.to, ends ? ends.end : w.to)) })).filter((w) => w.to - w.from >= words.TOLD);
  const box = boxOf(data.frames, { from: span.from, to: ends ? ends.end : till }, v);
  const list = (p) => [p.x, p.y, p.w, p.h];
  const gif = {
    mb: options.mb,
    shows: list(picture),
    changes: box && list(box),
    waits: options.waits ?? null,
    stills,
    passed: passed.map((p) => ({ from: p.from, to: p.to })).filter((p) => !ends || p.from < ends.end),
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
    const limits = [options.seconds, ...(options.trim !== false ? [LENGTH.max] : [])].filter((s) => s > 0);
    const frames = framesOf({ info, name, picture, times, work, ends, passed, limits });
    const made = await fitGif({ width: picture.w, height: picture.h, seconds: lasts, most, fastest: delay, frames, log });
    if (made.missed) throw new Error(`${name} makes no GIF of ${options.mb} MB: ${words.secs(lasts)} of it weigh more even at ${made.lowest.width}x${made.lowest.height} and ${rateText(made.lowest.delay)} frames a second. Give a shorter part with --from and --to, a smaller part of its picture with --area, or a larger --mb`);
    fs.writeFileSync(path.join(wayIn(work), GIF), gifFile(made), NEW);
    const at = path.join(work, GIF);
    const back = probe(at, GIF);
    const says = gifInfo(at);
    const checks = checkFile(at, place, { info: back, gif: says });
    log("Drawing sheet.png and look.png");
    const last = made.frames - 1;
    const on = (t) => Math.max(0, Math.min(last, Math.round((clock.on(t) * 100) / made.delay)));
    const inside = changes.filter((s) => !passed.some((p) => s.t >= p.from && s.t < p.to) && (!ends || s.t < ends.end));
    const places = [...new Set([...momentsOf(inside, { from: span.from, to: ends ? ends.end : till }).map(on), last])].sort((a, b) => a - b);
    const layout = momentsLayout(places.length, made.width, made.height);
    const small = await picturesOf(places, { w: layout.w, h: layout.h, delay: made.delay, work });
    const ofVideo = (k) => clock.back((k * made.delay) / 100);
    const page = drawMoments({ file: "sheet.png", title: title([made.width, made.height], says.seconds, "GIF"), words: "PICTURES OF THE GIF, EACH WITH ITS SECOND THERE AND THE VIDEO'S.", moments: places.map((k) => ({ label: `${((k * made.delay) / 100).toFixed(1)} S (${ofVideo(k).toFixed(1)})`, pixels: small.get(k) || null })), layout });
    put(page.file, page.png);
    // The one that stands longest, as large as a README has it.
    const longest = made.images.reduce((a, b) => (b.until - b.from > a.until - a.from ? b : a));
    const wide = words.wideInReadme(made);
    const high = Math.max(1, Math.round((wide * made.height) / made.width));
    const one = await picturesOf([longest.from], { w: wide, h: high, delay: made.delay, work });
    if (!looks.length) put("look.png", words.asShown(one.get(longest.from), wide, high));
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

module.exports = { gifOptions, readArea, areaIn, readMb, passedOf, clockOf, fastestOf, framesOf, makeGif, GIF, LONGEST };
