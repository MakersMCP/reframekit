"use strict";

// Videos drawn pixel by pixel, where the place and the size of every thing
// are known at every moment: a ground with a texture, things that move over
// it on given ways, things in front that hide them, and a camera that
// stands, pans or zooms. The tests of what follows a thing (track.js,
// things.js) hold what it says against that truth. Everything comes from
// seeds, so a video is the same each time it is drawn.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { probe, packetTimes, frameTimes } = require("../skills/reframekit/scripts/lib/ffmpeg");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "reframekit-drawn-"));
process.on("exit", () => fs.rmSync(dir, { recursive: true, force: true }));

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

// Numbers from 0 to 1 that a seed gives, always the same ones.
function dice(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A color as a video's brightness and two color differences (BT.601,
// 16 to 235), as ffmpeg takes raw yuv420p.
const yuv = ([r, g, b]) => [16 + (65.738 * r + 129.057 * g + 25.064 * b) / 256, 128 + (-37.945 * r - 74.494 * g + 112.439 * b) / 256, 128 + (112.439 * r - 94.154 * g - 18.285 * b) / 256];

// ─── shapes ────────────────────────────────────────────────────────────────

// How far a pixel is from a shape's edge, under 0 inside it. A shape is a
// disc, a limb (a line with round ends) or a box turned by `turn`.
function edgeOf(s, x, y) {
  if (s.kind === "disc") return Math.hypot(x - s.x, y - s.y) - s.r;
  if (s.kind === "limb") {
    const dx = s.x2 - s.x1;
    const dy = s.y2 - s.y1;
    const k = clamp(((x - s.x1) * dx + (y - s.y1) * dy) / (dx * dx + dy * dy || 1), 0, 1);
    return Math.hypot(x - s.x1 - k * dx, y - s.y1 - k * dy) - s.r;
  }
  const c = Math.cos(s.turn || 0);
  const n = Math.sin(s.turn || 0);
  const u = Math.abs((x - s.x) * c + (y - s.y) * n) - s.w / 2;
  const v = Math.abs((y - s.y) * c - (x - s.x) * n) - s.h / 2;
  return u > 0 && v > 0 ? Math.hypot(u, v) : Math.max(u, v);
}

// The box round a shape, [x1, y1, x2, y2].
function boundsOf(s) {
  if (s.kind === "disc") return [s.x - s.r, s.y - s.r, s.x + s.r, s.y + s.r];
  if (s.kind === "limb") return [Math.min(s.x1, s.x2) - s.r, Math.min(s.y1, s.y2) - s.r, Math.max(s.x1, s.x2) + s.r, Math.max(s.y1, s.y2) + s.r];
  const c = Math.abs(Math.cos(s.turn || 0));
  const n = Math.abs(Math.sin(s.turn || 0));
  const w = (s.w * c + s.h * n) / 2;
  const h = (s.w * n + s.h * c) / 2;
  return [s.x - w, s.y - h, s.x + w, s.y + h];
}
const around = (boxes) => boxes.reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);

// A shape at another size round a point, moved.
const placed = (s, k, dx, dy) => (s.kind === "limb" ? { ...s, x1: s.x1 * k + dx, y1: s.y1 * k + dy, x2: s.x2 * k + dx, y2: s.y2 * k + dy, r: s.r * k } : { ...s, x: s.x * k + dx, y: s.y * k + dy, ...(s.kind === "disc" ? { r: s.r * k } : { w: s.w * k, h: s.h * k }) });

// ─── things ────────────────────────────────────────────────────────────────

const SKIN = [222, 176, 140];
const LOOKS = {
  white: { shirt: [236, 234, 230], mark: [200, 40, 48], shorts: [226, 224, 222], hair: [44, 32, 28], shoe: [240, 240, 240] },
  blue: { shirt: [38, 74, 190], mark: [240, 214, 40], shorts: [30, 50, 150], hair: [30, 26, 24], shoe: [236, 200, 60] },
  red: { shirt: [196, 30, 38], mark: [250, 250, 250], shorts: [240, 240, 240], hair: [60, 40, 24], shoe: [30, 30, 30] },
  dark: { shirt: [40, 42, 48], mark: [90, 92, 100], shorts: [28, 28, 32], hair: [20, 18, 18], shoe: [235, 235, 235] },
};

// The parts of each kind of thing, round 0, 0. Their size is `size` high;
// `step` moves a walker's legs and arms, `turn` turns the rest. A part with
// `shade` makes what it falls on so much darker, and is none of the thing.
const PARTS = {
  walker({ size: h, step = 0, side = 1, look = "white", shadow = false }) {
    const c = typeof look === "string" ? LOOKS[look] : look;
    const s = Math.sin(step);
    const limb = (x1, y1, x2, y2, r, color) => ({ kind: "limb", x1: x1 * h, y1: y1 * h, x2: x2 * h, y2: y2 * h, r: r * h, color });
    const disc = (x, y, r, color) => ({ kind: "disc", x: x * h, y: y * h, r: r * h, color });
    return [
      ...(shadow ? [{ ...limb(0.02, 0.47, 0.4, 0.4, 0.045), shade: 0.6 }] : []),
      limb(-0.07, -0.27, -0.09 - 0.12 * s, -0.03, 0.028, SKIN),
      limb(0.02, 0.09, 0.03 - 0.16 * s, 0.43, 0.036, SKIN),
      disc(0.05 * side + 0.03 - 0.16 * s, 0.455, 0.042, c.shoe),
      limb(-0.02, 0.09, -0.03 + 0.16 * s, 0.43, 0.036, SKIN),
      disc(0.05 * side - 0.03 + 0.16 * s, 0.455, 0.042, c.shoe),
      limb(-0.03, 0.02, 0.03, 0.08, 0.085, c.shorts),
      limb(-0.02, -0.25, 0, -0.03, 0.1, c.shirt),
      { kind: "box", x: 0.01 * h * side, y: -0.15 * h, w: 0.05 * h, h: 0.12 * h, color: c.mark },
      limb(0.07, -0.27, 0.09 + 0.12 * s, -0.03, 0.028, SKIN),
      disc(0, -0.42, 0.068, SKIN),
      disc(-0.02 * side, -0.445, 0.06, c.hair),
    ];
  },
  ball({ size: d, turn = 0, color = [238, 238, 240], mark = [190, 30, 36] }) {
    const spots = [0, 2.1, 4.2].map((a) => ({ kind: "disc", x: 0.27 * d * Math.cos(turn + a), y: 0.27 * d * Math.sin(turn + a), r: 0.13 * d, color: mark }));
    return [{ kind: "disc", x: 0, y: 0, r: d / 2, color }, ...spots];
  },
  // A product: a box with a label on it.
  pack({ size: h, turn = 0, color = [214, 120, 30], mark = [30, 60, 120] }) {
    const at = (x, y) => ({ x: x * Math.cos(turn) - y * Math.sin(turn), y: x * Math.sin(turn) + y * Math.cos(turn) });
    return [
      { kind: "box", x: 0, y: 0, w: 0.7 * h, h, turn, color },
      { kind: "box", ...at(0, -0.18 * h), w: 0.52 * h, h: 0.3 * h, turn, color: mark },
      { kind: "box", ...at(-0.08 * h, 0.24 * h), w: 0.3 * h, h: 0.1 * h, turn, color: [250, 248, 240] },
    ];
  },
  // A pole or a wall that stands in front.
  post({ size: h, width = 0.1 * h, color = [92, 84, 76] }) {
    return [{ kind: "box", x: 0, y: 0, w: width, h, color }];
  },
};

// ─── the ground ────────────────────────────────────────────────────────────

// Soft noise from -1 to 1 whose spots are `cell` pixels wide.
function noise(w, h, cell, next) {
  const cw = Math.ceil(w / cell) + 2;
  const ch = Math.ceil(h / cell) + 2;
  const grid = Float32Array.from({ length: cw * ch }, () => next() * 2 - 1);
  const out = new Float32Array(w * h);
  const ease = (u) => u * u * (3 - 2 * u);
  for (let y = 0; y < h; y++) {
    const gy = Math.floor(y / cell);
    const v = ease(y / cell - gy);
    for (let x = 0; x < w; x++) {
      const gx = Math.floor(x / cell);
      const u = ease(x / cell - gx);
      const i = gy * cw + gx;
      out[y * w + x] = (grid[i] * (1 - u) + grid[i + 1] * u) * (1 - v) + (grid[i + cw] * (1 - u) + grid[i + cw + 1] * u) * v;
    }
  }
  return out;
}

// Grounds: grass in stripes, a street of slabs with a front of windows, a
// page of text, and an even one, as a painted wall or a lawn from afar, in
// the color `tone`. `lines` are drawn on it: [x1, y1, x2, y2, half width,
// color].
function groundOf({ kind = "grass", width: w, height: h, seed = 1, lines = [], tone = [205, 200, 190] }) {
  const next = dice(seed);
  const planes = [new Uint8Array(w * h), new Uint8Array(w * h), new Uint8Array(w * h)];
  const fine = noise(w, h, 2, next);
  const mid = noise(w, h, 9, next);
  const put = (i, color, light) => {
    const c = yuv(color);
    planes[0][i] = clamp(16 + (c[0] - 16) * light, 0, 255);
    planes[1][i] = 128 + (c[1] - 128) * light;
    planes[2][i] = 128 + (c[2] - 128) * light;
  };
  if (kind === "grass") {
    const turn = next() * 3;
    const band = 46 + next() * 30;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const on = Math.floor((x * Math.cos(turn) + y * Math.sin(turn)) / band) & 1;
        put(i, on ? [104, 164, 44] : [62, 112, 46], 1 + 0.13 * fine[i] + 0.1 * mid[i]);
      }
    }
  } else if (kind === "even") {
    for (let i = 0; i < w * h; i++) put(i, tone, 1 + 0.015 * fine[i] + 0.02 * mid[i]);
  } else if (kind === "street") {
    const slab = 38;
    const tones = Array.from({ length: 4096 }, () => 0.86 + 0.28 * next());
    const panes = Array.from({ length: 4096 }, () => [40 + 150 * next(), 60 + 140 * next(), 80 + 130 * next()]);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        if (y < h * 0.45) {
          const [u, v] = [x % 52, y % 44];
          const cell = (Math.floor(y / 44) * 97 + Math.floor(x / 52)) & 4095;
          put(i, u < 10 || v < 9 ? [150, 132, 112] : panes[cell], 1 + 0.05 * fine[i] + 0.05 * mid[i]);
        } else {
          const cell = (Math.floor(y / slab) * 89 + Math.floor(x / slab)) & 4095;
          put(i, x % slab < 2 || y % slab < 2 ? [84, 82, 80] : [156, 152, 146], tones[cell] * (1 + 0.07 * fine[i] + 0.06 * mid[i]));
        }
      }
    }
  } else {
    for (let y = 0; y < h; y++) {
      const row = Math.floor(y / 15);
      const on = y % 15 < 8 && row % 7 !== 6;
      let left = 0;
      let ink = false;
      for (let x = 0; x < w; x++) {
        if (left-- <= 0) {
          ink = !ink;
          left = ink ? 2 + Math.floor(3 * noiseAt(seed, row, x)) : 1 + Math.floor(3 * noiseAt(seed + 1, row, x));
        }
        put(y * w + x, on && ink && x > 30 && x < w - 30 ? [58, 60, 66] : [248, 248, 246], 1);
      }
    }
  }
  const out = { w, h, planes };
  for (const [x1, y1, x2, y2, r, color] of lines) paint({ w, h, planes, half: false }, { kind: "limb", x1, y1, x2, y2, r, color });
  return out;
}
function noiseAt(seed, a, b) {
  const s = Math.sin(seed * 127.1 + a * 311.7 + b * 74.7) * 43758.5453;
  return s - Math.floor(s);
}

// Draws a shape on a picture's planes, its edge softened over a pixel, and,
// where it moves by `smear` while the shutter is open, blurred along that
// way. The two color planes are at half size when `half` is set.
function paint({ w, h, planes, half = true }, shape, smear = null) {
  const c = shape.shade ? null : yuv(shape.color);
  const b = boundsOf(shape);
  const [sx, sy] = smear || [0, 0];
  const steps = Math.min(9, 1 + 2 * Math.ceil(Math.hypot(sx, sy) / 3));
  const cover = (x, y) => {
    let sum = 0;
    for (let k = 0; k < steps; k++) {
      const at = steps > 1 ? k / (steps - 1) - 0.5 : 0;
      sum += clamp(0.5 - edgeOf(shape, x - sx * at, y - sy * at), 0, 1);
    }
    return sum / steps;
  };
  const rows = [Math.floor(b[1] - Math.abs(sy) / 2 - 1), Math.ceil(b[3] + Math.abs(sy) / 2 + 1)];
  const cols = [Math.floor(b[0] - Math.abs(sx) / 2 - 1), Math.ceil(b[2] + Math.abs(sx) / 2 + 1)];
  for (let p = 0; p < 3; p++) {
    const f = p && half ? 2 : 1;
    const pw = w / f;
    const ph = h / f;
    const plane = planes[p];
    for (let y = Math.max(0, Math.floor(rows[0] / f)); y < Math.min(ph, Math.ceil(rows[1] / f)); y++) {
      for (let x = Math.max(0, Math.floor(cols[0] / f)); x < Math.min(pw, Math.ceil(cols[1] / f)); x++) {
        const a = cover((x + 0.5) * f, (y + 0.5) * f);
        if (!(a > 0)) continue;
        const was = plane[y * pw + x];
        const base = p ? 128 : 16;
        plane[y * pw + x] = Math.round(was * (1 - a) + (c ? c[p] : base + (was - base) * shape.shade) * a);
      }
    }
  }
}

// ─── ways ──────────────────────────────────────────────────────────────────

// A way from x, y by stretches [[until, vx, vy], ...], in pixels a second
// until that second, and still after the last one.
const way = (x0, y0, legs) => (t) => {
  let [x, y, from] = [x0, y0, 0];
  for (const [until, vx, vy = 0] of legs) {
    const long = Math.max(0, Math.min(t, until) - from);
    x += vx * long;
    y += vy * long;
    if (t <= until) return { x, y, vx, vy };
    from = until;
  }
  return { x, y, vx: 0, vy: 0 };
};

// A walker on a way, whose legs go as far as it does. `size` is a number or
// comes from the second, and `more` goes to its parts.
const walks = (where, size, look = "white", more = {}) => ({
  kind: "walker",
  at(t) {
    const { x, y, vx, vy } = where(t);
    return { x, y, size: typeof size === "function" ? size(t) : size, step: Math.hypot(vx, vy) > 1 ? (x + y) / 9 : 0.4, side: vx < 0 ? -1 : 1, look, ...more };
  },
});

// ─── the video ─────────────────────────────────────────────────────────────

// A scene is { width, height, fps, seconds, ground, things, camera, light,
// grain, shutter }: `ground` as groundOf takes it, as large as the picture
// when it says no size; `things` a list of { kind, at }, the first at the
// back, where at(t) gives its middle on the ground { x, y, size } with what
// its parts take, or null while it is not there; camera(t) gives { x, y,
// zoom }, the middle of what it sees; light(t) a brightness, 1 the
// ground's own; `grain` the noise of a camera; `shutter` the share of a
// frame's time it is open. Returns frame(i), the picture as yuv420p, and
// box(i, thing), where that thing is in it: { x, y } its middle and { w, h }
// its size in the picture's pixels, whole or not, with `size` as at() gave
// it by the camera's zoom, and `seen`, the share of the box in the picture.
function shoot(scene) {
  const { width: W, height: H, fps = 25, seconds = 4, things = [], camera = null, light = null, grain = 2, shutter = 0.4 } = scene;
  const ground = groundOf({ width: W, height: H, ...scene.ground });
  const count = Math.round(fps * seconds);
  const cam = camera || (() => ({ x: ground.w / 2, y: ground.h / 2, zoom: 1 }));
  const next = dice((scene.ground && scene.ground.seed ? scene.ground.seed : 1) * 7919);
  const speck = Float32Array.from({ length: 65536 }, () => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next()) * grain);
  const still = !camera;
  let kept = null;

  // The ground as the camera sees it at a moment.
  const seenBy = (c) => {
    if (still && kept) return kept.map((p) => Uint8Array.from(p));
    const planes = [new Uint8Array(W * H), new Uint8Array((W * H) / 4), new Uint8Array((W * H) / 4)];
    for (let p = 0; p < 3; p++) {
      const f = p ? 2 : 1;
      const src = ground.planes[p];
      for (let y = 0; y < H / f; y++) {
        const gy = clamp(c.y + ((y + 0.5) * f - H / 2) / c.zoom - 0.5, 0, ground.h - 1.001);
        const y0 = Math.floor(gy);
        const v = gy - y0;
        for (let x = 0; x < W / f; x++) {
          const gx = clamp(c.x + ((x + 0.5) * f - W / 2) / c.zoom - 0.5, 0, ground.w - 1.001);
          const x0 = Math.floor(gx);
          const u = gx - x0;
          const i = y0 * ground.w + x0;
          planes[p][(y * W) / f + x] = (src[i] * (1 - u) + src[i + 1] * u) * (1 - v) + (src[i + ground.w] * (1 - u) + src[i + ground.w + 1] * u) * v + 0.5;
        }
      }
    }
    if (still) kept = planes.map((p) => Uint8Array.from(p));
    return planes;
  };
  const partsAt = (thing, t) => {
    const a = thing.at(t);
    if (!a) return null;
    const c = cam(t);
    return PARTS[thing.kind](a).map((s) => placed(s, c.zoom, (a.x - c.x) * c.zoom + W / 2, (a.y - c.y) * c.zoom + H / 2));
  };
  const middleAt = (thing, t) => {
    const a = thing.at(t);
    const c = cam(t);
    return a ? [(a.x - c.x) * c.zoom + W / 2, (a.y - c.y) * c.zoom + H / 2] : null;
  };

  return {
    width: W,
    height: H,
    fps,
    count,
    frame(i) {
      const t = i / fps;
      const planes = seenBy(cam(t));
      for (const thing of things) {
        const parts = partsAt(thing, t);
        if (!parts) continue;
        const [a, b] = [middleAt(thing, t - 0.02), middleAt(thing, t + 0.02)];
        const smear = a && b && shutter ? [((b[0] - a[0]) / 0.04) * (shutter / fps), ((b[1] - a[1]) / 0.04) * (shutter / fps)] : null;
        for (const s of parts) paint({ w: W, h: H, planes }, s, smear && Math.hypot(...smear) > 1 ? smear : null);
      }
      const out = new Uint8Array(W * H * 1.5);
      const gain = light ? light(t) : 1;
      let at = Math.floor(noiseAt(3, i, 1) * 65536);
      let o = 0;
      for (let p = 0; p < 3; p++) {
        const base = p ? 128 : 16;
        const soft = p ? 0.4 : 1;
        for (const v of planes[p]) {
          at = (at * 5 + 12345) & 65535;
          out[o++] = clamp(base + (v - base) * gain + speck[at] * soft + 0.5, 0, 255);
        }
      }
      return out;
    },
    box(i, thing = 0) {
      const t = i / fps;
      const parts = partsAt(things[thing], t);
      if (!parts) return null;
      const [x1, y1, x2, y2] = around(parts.filter((s) => !s.shade).map(boundsOf));
      const w = Math.max(0, Math.min(W, x2) - Math.max(0, x1));
      const h = Math.max(0, Math.min(H, y2) - Math.max(0, y1));
      return { x: (x1 + x2) / 2, y: (y1 + y2) / 2, w: x2 - x1, h: y2 - y1, size: things[thing].at(t).size * cam(t).zoom, seen: (w * h) / ((x2 - x1) * (y2 - y1)) };
    },
  };
}

// Writes a scene as a video file with the ffmpeg on the machine, and gives
// back what shoot() gave. `how` holds options of ffmpeg's for the output,
// after the encoder's own.
async function film(file, scene, how = []) {
  const shot = shoot(scene);
  const args = ["-hide_banner", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "yuv420p", "-s", `${shot.width}x${shot.height}`, "-r", String(shot.fps), "-i", "pipe:0", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", ...how, file];
  const child = spawn("ffmpeg", args, { stdio: ["pipe", "ignore", "pipe"] });
  let said = "";
  child.stderr.on("data", (d) => (said += d));
  child.stdin.on("error", () => {});
  const over = new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg ${args.join(" ")}\n${said}`))));
  });
  for (let i = 0; i < shot.count; i++) {
    if (!child.stdin.write(shot.frame(i))) await Promise.race([new Promise((resolve) => child.stdin.once("drain", resolve)), over]);
  }
  child.stdin.end();
  await over;
  return shot;
}

// A video file as the camera half hands a shot of it to the eyes, all of it
// one shot. `more` is put over that.
async function sceneOf(file, more = {}) {
  const info = more.info || probe(file);
  const { displayWidth: w, displayHeight: h, fps } = info.video;
  const name = path.basename(file);
  const listed = await packetTimes(info, name);
  return { info, name, work: fs.mkdtempSync(path.join(dir, "work-")), shot: { n: 1, start: 0, end: info.duration }, picture: { x: 0, y: 0, w, h }, times: await frameTimes(info, name, listed), keyTimes: async () => listed.keys, rate: Math.min(30, fps), log: () => {}, ...more };
}

// ffmpeg's scaler for the ARM chips of a Mac turns a video's colors into RGB
// about 2 of 255 darker than its others do, so a pixel or two of a shadow
// counts for the one who casts it, and a scene that turns on a hair can turn
// a frame later. Tests of such scenes leave that much room there alone.
const ARM = process.arch === "arm64";

module.exports = { dir, shoot, film, dice, way, walks, sceneOf, ARM };
