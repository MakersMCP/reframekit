"use strict";

// What is there to follow in a shot. Where the camera stands still, the
// middle value of each pixel over 15 frames is the picture with nothing in
// it that moved, and what differs from that empty picture at one second are
// the things: their places and sizes come from there, for the numbers on
// look.png and for a point that gives no size. Where the camera moves there
// is no such picture, and nothing is said.
//
// The frames for that, and those track.js follows the thing through, are
// read here. They come through a pipe as yuv420p, made smaller by ffmpeg
// already where the thing is large.

const fs = require("node:fs");
const path = require("node:path");
const { mustRun, openVideo, fromOrigin, lastTill, seekTo, together, shownPicture } = require("./ffmpeg");
const { wayIn, turn } = require("./folder");

const clamp = (x, lo, hi) => (x < lo ? lo : x > hi ? hi : x);

// ─── pictures ──────────────────────────────────────────────────────────────

// A picture is { y, u, v, w, h, left, top, fx, fy }: the three planes of a
// yuv420p frame, how many pixels wide and high its brightness is, where its
// first pixel lies in the video's picture and how many of the video's pixels
// one of its own is wide and high. track.js keeps two more things on it: the
// same picture at half the size (`half`), and how light it is (`light`).
function pictureOf(bytes, w, h, { left = 0, top = 0, fx = 1, fy = 1 } = {}) {
  const n = w * h;
  return { y: bytes.subarray(0, n), u: bytes.subarray(n, n * 1.25), v: bytes.subarray(n * 1.25, n * 1.5), w, h, left, top, fx, fy, half: null, light: null };
}

// How far a pixel is from the empty picture's, 0 to 1: brightness and both
// colors together, from 14 steps of 255 on and whole at 34, so the grain of
// a video is nothing. One that is darker in the same color is a shadow, and
// a shadow is none of the thing.
const LEAST = 14;
const MOST = 34;
function differs(y, u, v, ey, eu, ev) {
  const d = Math.abs(y - ey) + 1.6 * (Math.abs(u - eu) + Math.abs(v - ev));
  if (d <= LEAST) return 0;
  if (y < ey) {
    const r = y / ey;
    if (r > 0.35 && Math.abs(u - 128 - r * (eu - 128)) + Math.abs(v - 128 - r * (ev - 128)) < 9) return 0;
  }
  return d >= MOST ? 1 : (d - LEAST) / (MOST - LEAST);
}

// How many times as light a picture is as the empty one, from points all
// over it, and what share of those points is something else even so.
function lightOf(picture, empty) {
  const ratios = [];
  const all = [];
  for (let j = 0; j < 24; j++) {
    const y = (((j + 0.5) * picture.h) / 24) | 0;
    const ey = clamp(((picture.top + (y + 0.5) * picture.fy - empty.top) / empty.fy) | 0, 0, empty.h - 1);
    for (let i = 0; i < 40; i++) {
      const x = (((i + 0.5) * picture.w) / 40) | 0;
      const ex = clamp(((picture.left + (x + 0.5) * picture.fx - empty.left) / empty.fx) | 0, 0, empty.w - 1);
      const a = picture.y[y * picture.w + x];
      const b = empty.y[ey * empty.w + ex];
      all.push(a, b);
      if (b > 24 && b < 245) ratios.push(a / b);
    }
  }
  let gain = 1;
  if (ratios.length >= 60) {
    ratios.sort((a, b) => a - b);
    const middle = ratios[ratios.length >> 1];
    if (Math.abs(middle - 1) >= 0.02) gain = middle;
  }
  let other = 0;
  for (let i = 0; i < all.length; i += 2) if (Math.abs(all[i] - all[i + 1] * gain) > MOST) other++;
  return { gain, other: other / (all.length / 2) };
}

// ─── reading frames ────────────────────────────────────────────────────────

const even = (x) => Math.max(2, 2 * Math.round(x / 2));

// A part of the picture as shown is { x, y, w, h } in even pixels. It is read
// at one pixel for k, so at `sizeAt` pixels.
const wholeOf = (info) => ({ x: 0, y: 0, w: info.video.displayWidth, h: info.video.displayHeight });
const sizeAt = (part, k) => ({ w: even(part.w / k), h: even(part.h / k) });
const placed = (bytes, part, { w, h }) => pictureOf(bytes, w, h, { left: part.x, top: part.y, fx: part.w / w, fy: part.h / h });

// A frame shown a few milliseconds before a second belongs to it: cuts are
// kept to the millisecond, and some files round their times.
const fpsOf = (info) => (info.video.fps > 0 ? info.video.fps : 30);
const early = (info) => Math.min(0.006, 0.3 / fpsOf(info));

// The first and the last of a shot's frames, by their places in `times`.
function framesOf({ times, shot, info }) {
  let first = 0;
  while (first < times.length && times[first] < shot.start - early(info)) first++;
  let end = first;
  while (end < times.length && times[end] < shot.end - early(info)) end++;
  return { first, last: end - 1 };
}

// The start of every reading: from the key frame before `at`. The filters
// that follow count seconds from the video's own origin, and on a clock of a
// microsecond: trim rounds a second to a tick of the clock it is given, and
// an AVI's ticks once a frame, so half way between two frames was either one.
const reading = (info, at) => ["-v", "error", "-max_error_rate", "1", ...seekTo(info, at), ...openVideo(info), "-map", `0:${info.video.index}`, "-vf"];
const counted = (info) => `setpts=PTS-${fromOrigin(info)}/TB,settb=AVTB`;
const within = (from, to) => `trim=start=${Math.max(0, from).toFixed(6)}:end=${Math.max(0, to).toFixed(6)}`;
function shrunk(info, part, size) {
  const whole = part.w === info.video.displayWidth && part.h === info.video.displayHeight;
  return `${whole ? "" : `${shownPicture(info)},crop=${part.w}:${part.h}:${part.x}:${part.y},`}scale=${size.w}:${size.h}:flags=area:out_range=full,format=yuv420p`;
}

// Runs ffmpeg and gives each frame it writes to the pipe to take(bytes, n)
// as it comes, n from 0. The buffer is used again for the next frame, or for
// the one after the next that take() answers with true. Returns how many
// came.
async function piped(args, size, take, what, work) {
  let frame = new Uint8Array(size.w * size.h * 1.5);
  let kept = null;
  let have = 0;
  let n = 0;
  let failed = null;
  const onStdout = (chunk) => {
    for (let o = 0; o < chunk.length && !failed; ) {
      const some = Math.min(frame.length - have, chunk.length - o);
      frame.set(chunk.subarray(o, o + some), have);
      have += some;
      o += some;
      if (have < frame.length) return;
      have = 0;
      // An error thrown in the pipe's own event would end the process.
      try {
        if (take(frame, n++) === true) [frame, kept] = [kept || new Uint8Array(frame.length), frame];
      } catch (err) {
        failed = err;
      }
    }
  };
  await mustRun(["-nostats", ...args, "-f", "rawvideo", "pipe:1"], what, { cwd: work, onStdout });
  if (failed) throw failed;
  if (have) throw new Error(`${what} failed: its last frame is not whole, as when the disk or the quota is full`);
  return n;
}

// The end of a graph that writes down when each frame that came through it is
// shown, `noted`, and what it wrote once ffmpeg has ended, `seconds()`, which
// takes the file away: in microseconds, as the graph counts (counted()), since
// the seconds beside them have six digits in some versions, so not a frame's
// length past the ten thousandth.
let readings = 0;
function notes(work) {
  const note = `looks-${++readings}.txt`;
  const seconds = () => {
    const file = path.join(wayIn(work), note);
    const list = fs.existsSync(file) ? [...fs.readFileSync(file, "latin1").matchAll(/^frame:\d+ +pts:(-?\d+)/gm)].map((m) => Number(m[1])) : [];
    fs.rmSync(file, { force: true });
    return list;
  };
  return { noted: `metadata=mode=delete,metadata=mode=add:key=rk:value=1,metadata=mode=print:file=${note}`, seconds };
}

// The frames of one stretch, shown at or after `from` and before `to`, each
// given to take(bytes, n), of one part of the picture at one pixel for k.
// Returns the seconds they are shown at, as ffmpeg noted them. Without `take`
// only the seconds are read. The last filter numbers the frames, for a pipe
// that would else be given some of a varying rate twice and others not at
// all: a thousand seconds apart, so that none is on for longer than its turn,
// which has it given twice as well.
async function readFrames({ info, work, name }, { from, to, part = wholeOf(info), k = 1 }, take = null) {
  const { noted, seconds } = notes(work);
  const what = `Reading ${name} from ${Math.max(0, from).toFixed(2)} to ${to.toFixed(2)} s`;
  const size = sizeAt(part, k);
  let n = 0;
  if (take) n = await piped([...reading(info, from), `${counted(info)},${within(from, to)},${shrunk(info, part, size)},${noted},setpts=1000*N/TB`, "-r", "1/1000"], size, take, what, work);
  else await mustRun(["-nostats", ...reading(info, from), `${counted(info)},${within(from, to)},${noted}`, "-f", "null", "-"], what, { cwd: work });
  const at = seconds();
  if (take && at.length !== n) throw new Error(`${what} failed: it gave ${n} frames and noted ${at.length}, as when the disk or the quota is full`);
  return Float64Array.from(at, (n) => n / 1e6);
}

// One frame, the first at or after `at`, or null when there is none.
async function readFrame({ info, work, name }, at, { part = wholeOf(info), k = 1 } = {}) {
  const size = sizeAt(part, k);
  let picture = null;
  const take = (bytes) => (picture = picture || placed(Uint8Array.from(bytes), part, size));
  await piped(["-threads", "2", ...reading(info, at), `${counted(info)},trim=start=${Math.max(0, at).toFixed(6)},${shrunk(info, part, size)}`, "-frames:v", "1"], size, take, `Taking the frame at ${at.toFixed(2)} s of ${name}`, work);
  return picture;
}

// The first frame at or after each of the seconds `ats`, rising, [{ t, picture
// }] without those there is none for: in one reading, from the key frame before
// the first of them (ffmpeg.js together()). A frame comes through where one of
// them has come and no frame from it on has yet, and past the last of them each
// does, as one that is on for long can be the first for several: so many frames
// as there are seconds have then come soon after it, and the reading ends.
async function readFirsts({ info, work, name }, ats, { k }) {
  const whole = wholeOf(info);
  const size = sizeAt(whole, k);
  const starts = ats.map((at) => Number(Math.max(0, at).toFixed(6).replace(".", "")));
  const last = starts.length - 1;
  const turns = starts.map((from, i) => `gte(pts,${from})${i < last ? `*not(gte(prev_selected_pts,${from}))` : ""}`).join("+");
  const { noted, seconds } = notes(work);
  const what = `Taking the frames from ${ats[0].toFixed(2)} to ${ats[last].toFixed(2)} s of ${name}`;
  const pictures = [];
  const take = (bytes) => void pictures.push(placed(Uint8Array.from(bytes), whole, size));
  await piped(["-threads", "2", ...reading(info, ats[0]), `${counted(info)},select='${turns}',${shrunk(info, whole, size)},${noted},setpts=1000*N/TB`, "-r", "1/1000", "-frames:v", String(ats.length)], size, take, what, work);
  const shown = seconds();
  if (shown.length < pictures.length) throw new Error(`${what} failed: it gave ${pictures.length} frames and noted ${shown.length}, as when the disk or the quota is full`);
  return ats.map((t, i) => ({ t, picture: pictures[shown.findIndex((at) => at >= starts[i])] })).filter((s) => s.picture);
}

// ─── the empty picture ─────────────────────────────────────────────────────

const SAMPLES = 15;
// They are held at once: at full size where that is no more than this, at
// half or a quarter of it for a larger picture.
const SAMPLE_BYTES = 64e6;

// Frames spread evenly over the shot, [{ t, picture }]. One reading of a shot
// of up to 20 s. Of a longer one, one short one for each frame, or for those in
// a row with no key frame between them (ffmpeg.js together()), four at once, or
// two where a frame is over 8 megapixels.
async function sampled(scene) {
  const { info, shot, name, work } = scene;
  const whole = wholeOf(info);
  let k = 1;
  while (sizeAt(whole, k).w * sizeAt(whole, k).h * 1.5 * SAMPLES > SAMPLE_BYTES) k *= 2;
  const long = shot.end - shot.start;
  const at = Array.from({ length: SAMPLES }, (_, i) => shot.start + ((i + 0.5) * long) / SAMPLES);
  // The last frame of the video, or of the part, stands to the shot's end where
  // the video leaves open how long a frame is shown (ffmpeg.js packetTimes()).
  const last = info.last ?? (info.video.rateUnsaid && info.part ? info.part.last : undefined);
  const list = [];
  if (long > 20) {
    // Each reading takes the first frame from its second on, so none past that
    // frame's own.
    const from = last === undefined ? at : at.map((t) => Math.min(t, last - 0.0005));
    const rest = together(from, scene.keyTimes ? await scene.keyTimes() : null);
    let failed = null;
    const grab = async () => {
      while (rest.length) {
        const ats = rest.shift();
        if (ats.length > 1) list.push(...(await readFirsts(scene, ats, { k })));
        else {
          const picture = await readFrame(scene, ats[0], { k });
          if (picture) list.push({ t: ats[0], picture });
        }
      }
    };
    // Once one fails no other starts, and it is thrown when all have ended.
    const fail = (err) => {
      rest.length = 0;
      failed = failed || err;
    };
    await Promise.all(Array.from({ length: whole.w * whole.h > 8e6 ? 2 : 4 }, () => grab().catch(fail)));
    if (failed) throw failed;
    return { k, list: list.sort((a, b) => a.t - b.t) };
  }
  // Frame n of a constant rate is the last one before the middle of its turn.
  const size = sizeAt(whole, k);
  const stands = last !== undefined && last < shot.end ? `${lastTill(last, shot.end)},` : "";
  const rate = `${stands}fps=${SAMPLES}000/${Math.max(1, Math.round(long * 1000))}:start_time=${shot.start.toFixed(6)}`;
  const take = (bytes, n) => n < SAMPLES && list.push({ t: at[n], picture: placed(Uint8Array.from(bytes), whole, size) });
  await piped([...reading(info, shot.start), `${counted(info)},${within(shot.start, shot.end)},${rate},${shrunk(info, whole, size)}`], size, take, `Reading shot ${shot.n} of ${name}`, work);
  return { k, list };
}

// The middle value of every byte over a list of pictures.
function middleOf(list) {
  const n = list.length;
  const { w, h, left, top, fx, fy } = list[0];
  const out = pictureOf(new Uint8Array(w * h * 1.5), w, h, { left, top, fx, fy });
  const v = new Uint8Array(n);
  for (const plane of ["y", "u", "v"]) {
    const planes = list.map((p) => p[plane]);
    const into = out[plane];
    for (let i = 0; i < into.length; i++) {
      for (let k = 0; k < n; k++) {
        const q = planes[k][i];
        let j = k;
        while (j && v[j - 1] > q) {
          v[j] = v[j - 1];
          j--;
        }
        v[j] = q;
      }
      into[i] = v[n >> 1];
    }
  }
  return out;
}

// Goes through the parts of a map of W pixels a row whose pixels are joined
// side by side or one above the other: visit(list, n) for each, with the n
// places of its pixels at the front of the list, which is `wait`. A pixel is
// in a part while its value is 1, and is 2 once it was visited.
function eachPart(map, W, visit, wait = new Int32Array(map.length)) {
  for (let s = 0; s < map.length; s++) {
    if (map[s] !== 1) continue;
    let tail = 1;
    wait[0] = s;
    map[s] = 2;
    for (let head = 0; head < tail; head++) {
      const i = wait[head];
      const x = i % W;
      if (x && map[i - 1] === 1) map[(wait[tail++] = i - 1)] = 2;
      if (x < W - 1 && map[i + 1] === 1) map[(wait[tail++] = i + 1)] = 2;
      if (i >= W && map[i - W] === 1) map[(wait[tail++] = i - W)] = 2;
      if (i + W < map.length && map[i + W] === 1) map[(wait[tail++] = i + W)] = 2;
    }
    visit(wait, tail);
  }
}

// What stood in one place for more than half of the shot is in the middle
// picture too, and leaves a ghost there while it is somewhere else. Where
// some of the samples show something else, each pixel takes what goes on
// into the picture round it, from the outside in. A part changed so is kept
// when its edge has become fainter by it, which it does not where a post
// was covered for a while. Where the picture is `plain` for the most part
// half of it has to be seen so at once in FREE samples too: the arms and legs
// of somebody who walks slowly past a board are fainter than the board
// there, and cover it piece by piece. In place, all at the size of the
// colors.
const OTHER = 24;
const FREE = 2;
// A picture with its brightness at the size of its colors, and how far a
// pixel of one is from a pixel of another.
function small(p) {
  const [W, H] = [p.w >> 1, p.h >> 1];
  const y = new Uint8Array(W * H);
  for (let j = 0, c = 0; j < H; j++) for (let i = 2 * j * p.w, end = i + 2 * W; i < end; i += 2) y[c++] = (p.y[i] + p.y[i + 1] + p.y[i + p.w] + p.y[i + p.w + 1] + 2) >> 2;
  return { y, u: p.u, v: p.v };
}
const off = (a, i, b, j) => Math.abs(a.y[i] - b.y[j]) + 1.6 * (Math.abs(a.u[i] - b.u[j]) + Math.abs(a.v[i] - b.v[j]));
function mended(empty, samples, plain) {
  const W = empty.w >> 1;
  const H = empty.h >> 1;
  const list = samples.map(small);
  const own = small(empty);
  const now = { y: Uint8Array.from(own.y), u: Uint8Array.from(own.u), v: Uint8Array.from(own.v) };
  // 1 is a pixel with more than one picture to choose from, 2 one whose turn
  // has come.
  const open = new Uint8Array(W * H);
  for (let c = 0; c < W * H; c++) {
    for (const s of list) {
      if (off(s, c, own, c) <= OTHER) continue;
      open[c] = 1;
      break;
    }
  }
  const beside = (c) => [c % W ? c - 1 : -1, (c + 1) % W ? c + 1 : -1, c - W, c + W].filter((i) => i >= 0 && i < W * H);
  let front = [];
  for (let c = 0; c < W * H; c++) if (open[c] && beside(c).some((i) => !open[i])) front.push(c);
  const taken = new Int8Array(W * H).fill(-1);
  const round = { y: [0], u: [0], v: [0] };
  while (front.length) {
    for (const c of front) open[c] = 2;
    for (const c of front) {
      const x = c % W;
      const y = (c - x) / W;
      let [a, b, d, n] = [0, 0, 0, 0];
      for (let v = Math.max(0, y - 2); v <= Math.min(H - 1, y + 2); v++) {
        for (let i = v * W + Math.max(0, x - 2), end = v * W + Math.min(W - 1, x + 2); i <= end; i++) {
          if (open[i]) continue;
          a += now.y[i];
          b += now.u[i];
          d += now.v[i];
          n++;
        }
      }
      round.y[0] = a / n;
      round.u[0] = b / n;
      round.v[0] = d / n;
      let least = 0.6 * off(own, c, round, 0);
      if (least < 0.6 * OTHER) continue;
      for (let i = 0; i < list.length; i++) {
        const far = off(list[i], c, round, 0);
        if (far >= least) continue;
        least = far;
        taken[c] = i;
      }
    }
    for (const c of front) {
      open[c] = 0;
      if (taken[c] < 0) continue;
      const s = list[taken[c]];
      now.y[c] = s.y[c];
      now.u[c] = s.u[c];
      now.v[c] = s.v[c];
    }
    const after = new Set();
    for (const c of front) for (const i of beside(c)) if (open[i]) after.add(i);
    front = [...after];
  }
  const changed = Uint8Array.from(taken, (i) => (i < 0 ? 0 : 1));
  eachPart(changed, W, (part, n) => {
    // Over the part's edge, from a pixel within to one two pixels out.
    let [was, is] = [0, 0];
    for (let k = 0; k < n; k++) {
      const c = part[k];
      const x = c % W;
      for (const [step, room] of [[1, x < W - 2], [-1, x > 1], [W, c + 2 * W < W * H], [-W, c >= 2 * W]]) {
        if (!room || changed[c + step] || changed[c + 2 * step]) continue;
        const inside = changed[c - step] ? c - step : c;
        was += off(own, inside, now, c + 2 * step);
        is += off(now, inside, now, c + 2 * step);
      }
    }
    if (!was || is > 0.7 * was) return;
    if (plain) {
      const whole = list.filter((s) => {
        let alike = 0;
        for (let k = 0; k < n; k++) if (off(s, part[k], now, part[k]) <= OTHER) alike++;
        return alike >= n / 2;
      });
      if (whole.length < FREE) return;
    }
    for (let k = 0; k < n; k++) {
      const c = part[k];
      const x = c % W;
      const those = samples.filter((_, i) => off(list[i], c, now, c) <= OTHER);
      const middle = (plane, i) => those.map((p) => p[plane][i]).sort((p, q) => p - q)[those.length >> 1];
      empty.u[c] = middle("u", c);
      empty.v[c] = middle("v", c);
      const i = 2 * ((c - x) / W) * empty.w + 2 * x;
      for (const o of [i, i + 1, i + empty.w, i + empty.w + 1]) empty.y[o] = middle("y", o);
    }
  });
}

// Who sways in one place for the whole shot, as a speaker before a wall,
// covers most of that place in every sample, so the middle picture holds all
// of them but the edges. Where the ground is plain it can be told all the
// same: in each row it goes on from the picture's sides to what stands
// there. What is not that ground there, in one part that left the ground
// free along a good share of its outline in FREE samples or more, is taken
// out, and the ground put in its place. A board on the wall stays, and so
// does who stands there without moving: somebody who passes in front covers
// their outline for a while, and never shows the ground there. In place;
// `area` is the picture within its black bars.
const SWAYS = 0.3;
function cleared(empty, samples, area) {
  const W = empty.w >> 1;
  const H = empty.h >> 1;
  const own = small(empty);
  const list = samples.map(small);
  const first = clamp(Math.ceil((area.x - empty.left) / empty.fx / 2) + 1, 0, W - 1);
  const last = clamp(Math.floor((area.x + area.w - empty.left) / empty.fx / 2) - 2, 0, W - 1);
  const ground = { y: new Float32Array(W * H), u: new Float32Array(W * H), v: new Float32Array(W * H) };
  const moved = new Uint8Array(W * H);
  for (let c = 0; c < W * H; c++) if (list.some((s) => off(s, c, own, c) > OTHER)) moved[c] = 1;
  const other = new Uint8Array(W * H);
  // The pixels of `other` where the ground was seen in FREE samples or more.
  const free = new Uint8Array(W * H);
  // How far the ground goes on from a side of a row, and what it is there.
  const along = (y, from, step) => {
    const at = { y: [0], u: [0], v: [0] };
    let n = 0;
    for (let x = from; x >= first && x <= last; x += step, n++) {
      const c = y * W + x;
      if (moved[c] || (n > 3 && off(own, c, at, 0) > OTHER / 2)) break;
      const k = Math.max(0.1, 1 / (n + 1));
      for (const plane of ["y", "u", "v"]) at[plane][0] += k * (own[plane][c] - at[plane][0]);
    }
    return { n, at };
  };
  for (let y = 0; y < H; y++) {
    const [a, b] = [along(y, first, 1), along(y, last, -1)];
    const long = last - first + 1;
    if (a.n < 4 || b.n < 4 || a.n >= long || off(a.at, 0, b.at, 0) > OTHER) continue;
    for (let x = first + a.n; x <= last - b.n; x++) {
      const c = y * W + x;
      const u = (x - first - a.n) / Math.max(1, last - b.n - first - a.n);
      for (const plane of ["y", "u", "v"]) ground[plane][c] = a.at[plane][0] + (b.at[plane][0] - a.at[plane][0]) * u;
      if (off(own, c, ground, c) <= OTHER / 2) continue;
      other[c] = 1;
      if (moved[c] && list.filter((s) => off(s, c, own, c) > OTHER && off(s, c, ground, c) <= OTHER / 2).length >= FREE) free[c] = 1;
    }
  }
  eachPart(other, W, (part, n) => {
    let [edge, left] = [0, 0];
    for (let k = 0; k < n; k++) {
      const c = part[k];
      const x = c % W;
      if (x < 2 || x > W - 3 || c < 2 * W || c >= W * (H - 2) || (other[c - 1] && other[c + 1] && other[c - W] && other[c + W])) continue;
      edge++;
      if ([c, c - 1, c + 1, c - 2, c + 2, c - W, c + W, c - 2 * W, c + 2 * W].some((i) => free[i])) left++;
    }
    if (left < SWAYS * edge || !edge) return;
    for (let k = 0; k < n; k++) {
      const c = part[k];
      empty.u[c] = ground.u[c] + 0.5;
      empty.v[c] = ground.v[c] + 0.5;
      const i = 2 * Math.floor(c / W) * empty.w + 2 * (c % W);
      for (const o of [i, i + 1, i + empty.w, i + empty.w + 1]) empty.y[o] = ground.y[c] + 0.5;
    }
  });
}

// What share of the picture stood still: of the blocks of 16 x 16 pixels
// that hold something to tell a move by, where there are enough, those that look in two thirds of
// the samples as they do in the middle of all of them. Under a camera that
// moves the middle picture is a blur of all it passed; what moves in front
// of a still one covers some of the blocks, some of the time. Gives that
// `share`, and whether the picture is `plain` for the most part.
const BLOCK = 16;
function stillShare(samples, empty) {
  const lights = samples.map((p) => lightOf(p, empty).gain);
  const most = Math.ceil(samples.length * (2 / 3));
  let told = 0;
  let same = 0;
  let flat = 0;
  let plain = 0;
  for (let top = 0; top + BLOCK <= empty.h; top += BLOCK) {
    for (let left = 0; left + BLOCK <= empty.w; left += BLOCK) {
      let rough = 0;
      let alike = 0;
      let near = 0;
      samples.forEach((p, n) => {
        let sum = 0;
        for (let y = top; y < top + BLOCK; y++) for (let i = y * empty.w + left, end = i + BLOCK; i < end; i++) sum += p.y[i];
        const middle = sum / BLOCK ** 2;
        let own = 0;
        let off = 0;
        for (let y = top; y < top + BLOCK; y++) {
          for (let i = y * empty.w + left, end = i + BLOCK; i < end; i++) {
            own += Math.abs(p.y[i] - middle);
            off += Math.abs(p.y[i] - empty.y[i] * lights[n]);
          }
        }
        own /= BLOCK ** 2;
        off /= BLOCK ** 2;
        if (own > 5) rough++;
        if (off < Math.max(2.5, 0.35 * own)) alike++;
        if (off < 6) near++;
      });
      if (rough >= most) {
        told++;
        if (alike >= most) same++;
      } else {
        flat++;
        if (near >= most) plain++;
      }
    }
  }
  const all = Math.max(1, told + flat);
  // In front of a plain wall or an even lawn next to nothing holds something
  // to tell a move by but what moves there, a speaker or two players. Then
  // all of the picture counts, and so it does where nearly all of it stayed.
  const share = (same + plain) / all;
  return { share: told < 0.05 * all || share >= 0.85 ? share : same / told, plain: told < 0.2 * all };
}

// The empty picture of a shot: { still, picture, k, times }, the picture null
// where the camera moves, one pixel of it for k of the video's, and the
// seconds of the frames it was made of. Only the last shot's is kept, for
// the pages that show what follow() followed.
let last = null;
async function emptyPicture(scene) {
  const { info, shot } = scene;
  if (last && last.info === info && last.start === shot.start && last.end === shot.end) return last.empty;
  last = null;
  const { k, list } = await sampled(scene);
  const empty = { still: false, picture: null, k, times: list.map((s) => s.t) };
  if (list.length >= 5) {
    const samples = list.map((s) => s.picture);
    await turn();
    const picture = middleOf(samples);
    await turn();
    const { share, plain } = stillShare(samples, picture);
    if (share >= 0.6) {
      await turn();
      mended(picture, samples, plain);
      if (plain) {
        await turn();
        cleared(picture, samples, scene.picture);
      }
      empty.still = true;
      empty.picture = picture;
    }
    if (scene.log) scene.log(`Shot ${shot.n}: the camera ${empty.still ? "stands still" : "moves"}, ${Math.round(100 * share)}% of the picture stayed as it was`);
  }
  last = { info, start: shot.start, end: shot.end, empty };
  return empty;
}

// ─── the things ────────────────────────────────────────────────────────────

// The parts of a picture that differ from the empty one, [{ box, n }] with n
// its pixels, largest first, each of `least` pixels of the video or more.
// Only what lies in `inside` counts, the picture within its black bars. What
// lies as far apart as a shirt and legs in the ground's own color, about
// half a percent of the picture's height up and down, is one part. So is
// what has something much darker between it, up to a tenth of that height,
// as a head and shoes with dark clothes in front of a gray street, which
// would pass for a shadow by themselves.
const DARK = 0.7;
function partsOf(picture, empty, inside, least) {
  const { w, h, left, top, fx, fy } = picture;
  const { gain } = lightOf(picture, empty);
  const x0 = clamp(Math.ceil((inside.x - left) / fx), 0, w);
  const y0 = clamp(Math.ceil((inside.y - top) / fy), 0, h);
  const x1 = clamp(Math.floor((inside.x + inside.w - left) / fx), 0, w);
  const y1 = clamp(Math.floor((inside.y + inside.h - top) / fy), 0, h);
  const raw = new Uint8Array(w * h);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = y * w + x;
      const c = (y >> 1) * (w >> 1) + (x >> 1);
      raw[i] = 9 * differs(picture.y[i], picture.u[c], picture.v[c], empty.y[i] * gain, 128 + (empty.u[c] - 128) * gain, 128 + (empty.v[c] - 128) * gain);
    }
  }
  // A pixel counts when it and those round it mostly do, which grain does
  // not.
  const own = new Uint8Array(w * h);
  for (let y = y0 + 1; y < y1 - 1; y++) {
    for (let x = x0 + 1; x < x1 - 1; x++) {
      const i = y * w + x;
      if (raw[i - w - 1] + raw[i - w] + raw[i - w + 1] + raw[i - 1] + raw[i] + raw[i + 1] + raw[i + w - 1] + raw[i + w] + raw[i + w + 1] > 40) own[i] = 1;
    }
  }
  const gap = Math.max(1, Math.round((h * 0.0055) / 2));
  const joined = new Uint8Array(w * h);
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      if (!own[y * w + x]) continue;
      for (let v = Math.max(0, y - gap); v <= Math.min(h - 1, y + gap); v++) for (let u = Math.max(0, x - 1); u <= Math.min(w - 1, x + 1); u++) joined[v * w + u] = 1;
    }
  }
  for (let x = x0; x < x1; x++) {
    let above = -1;
    for (let y = y0; y < y1; y++) {
      const i = y * w + x;
      const light = empty.y[i] * gain;
      if (joined[i]) {
        if (above >= 0 && y - above <= h / 10) for (let v = above + 1; v < y; v++) joined[v * w + x] = 1;
        above = y;
      } else if (raw[i] || picture.y[i] > DARK * light || light - picture.y[i] < LEAST) above = -1;
    }
  }
  const parts = [];
  eachPart(joined, w, (list, length) => {
    const box = [w, h, 0, 0];
    let n = 0;
    for (let k = 0; k < length; k++) {
      if (!own[list[k]]) continue;
      const x = list[k] % w;
      const y = (list[k] - x) / w;
      n++;
      box[0] = Math.min(box[0], x);
      box[1] = Math.min(box[1], y);
      box[2] = Math.max(box[2], x + 1);
      box[3] = Math.max(box[3], y + 1);
    }
    if (n * fx * fy >= least) parts.push({ box: [left + box[0] * fx, top + box[1] * fy, left + box[2] * fx, top + box[3] * fy], n });
  });
  return parts.sort((a, b) => b.n - a.n);
}

// What stands out of the shot's empty picture at one second, as partsOf()
// gives it: the frame shown then, or the shot's last one. `share` is the
// least a part may be of the picture.
async function partsAt(scene, at, empty, share) {
  const { shot, info, picture, times } = scene;
  const { first, last: end } = times ? framesOf(scene) : { first: 0, last: -1 };
  const final = end >= first ? times[end] : shot.end - 1.5 / fpsOf(info);
  const shown = await readFrame(scene, clamp(at, shot.start, Math.max(shot.start, final)) - early(info), { k: empty.k });
  return shown ? partsOf(shown, empty.picture, picture, share * picture.w * picture.h) : [];
}

const areaOf = (b) => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
const common = (a, b) => areaOf([Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])]);

// So many things are listed at most.
const LISTED = 12;

// What moves in the shot, as it stands at one second: { still, things: [{ x,
// y, w, h }], more }, x and y the middle, the largest first, twelve at most
// and none under 0.02 percent of the picture, and how many `more` there are,
// smaller ones. Two that lie over each other by more than half of the
// smaller are one.
async function thingsAt(scene, at) {
  const empty = await emptyPicture(scene);
  if (!empty.still) return { still: false, things: [], more: 0 };
  const things = [];
  for (const { box, n } of await partsAt(scene, at, empty, 0.0002)) {
    const over = things.find((q) => common(q.box, box) > 0.5 * Math.min(areaOf(q.box), areaOf(box)));
    if (over) {
      over.box = [Math.min(over.box[0], box[0]), Math.min(over.box[1], box[1]), Math.max(over.box[2], box[2]), Math.max(over.box[3], box[3])];
      over.n += n;
    } else things.push({ box, n });
  }
  things.sort((a, b) => b.n - a.n);
  return { still: true, more: Math.max(0, things.length - LISTED), things: things.slice(0, LISTED).map(({ box: [x1, y1, x2, y2] }) => ({ x: Math.round((x1 + x2) / 2), y: Math.round((y1 + y2) / 2), w: Math.round(x2 - x1), h: Math.round(y2 - y1) })) };
}

module.exports = { clamp, pictureOf, differs, lightOf, wholeOf, sizeAt, placed, fpsOf, early, framesOf, readFrames, readFrame, eachPart, sampled, emptyPicture, partsAt, thingsAt };
