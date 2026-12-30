"use strict";

// sheet.png: every shot on a row, three frames of it (one for a short
// shot, and for every shot of a video with more than 24), with each
// shape's window drawn where it is at that moment. An agent looks at it
// before anything renders and moves a window in crop.json when it misses
// what matters. A long video gets more than one page: sheet.png,
// sheet-2.png and so on, twelve shots to a page, ten pages at most; a
// video of more shots than that shows 120 of them, spread evenly.
//
// look.png is for pointing: one frame of a shot, large, with a ruler in the
// video's pixels and a number on each thing that moves, and followed.png
// shows what focus followed, square by square (focus.js). For a GIF (readme.js)
// the sheet is a page of moments, of the video for its plan and of the finished
// file for a render.

const { mustRun, openVideo, fromOrigin, seekTo, shownPicture, colorOf, colorIn, onShow } = require("./ffmpeg");
const { canvas, png, bare, drawnName } = require("./draw");
const { moves, windowPath } = require("./plan");
const { lightOf, shownLight } = require("./hdr");

const SHOTS_PER_PAGE = 12;
const MAX_PAGES = 10;
const COLORS = ["#ff6a3d", "#2ec4b6", "#ffbe0b", "#9b8cff", "#f15bb5", "#4cc9f0", "#9ef01a"];
const INK = { ground: "#111114", text: "#f4f1ea", dim: "#8b8a93", panel: "#1c1c22" };

// The pixels of a picture in HDR or in Display P3, red, green and blue in 8 bits as
// the video stores them, turned into ordinary color where they lie, as the files
// have it (hdr.js): its light, as sRGB stores that.
const stored = (v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
function plainPixels(pixels, kind) {
  const light = Float64Array.from({ length: 256 }, (_, i) => lightOf(kind)(i / 255));
  const STEPS = 8192;
  const bytes = Uint8Array.from({ length: STEPS + 1 }, (_, i) => Math.round(255 * stored(i / STEPS)));
  for (let o = 0; o + 2 < pixels.length; o += 3) {
    const shown = shownLight(kind, light[pixels[o]], light[pixels[o + 1]], light[pixels[o + 2]]);
    for (let k = 0; k < 3; k++) pixels[o + k] = bytes[Math.round(STEPS * Math.min(1, Math.max(0, shown[k])))];
  }
  return pixels;
}

// One frame of the video at t, as RGB at w x h, t counted from the
// video's origin as every run that reads it counts (ffmpeg.js). ffmpeg
// starts at the key frame before t (ffmpeg.js seekTo()), and the graph
// keeps the first frame from t on: null when ffmpeg ends
// well with no frame there, as the picture has none of its own, or none
// ffmpeg can decode from that key frame on, as in a damaged end of the
// file. By itself ffmpeg fails a run when more than two thirds of the
// frames it decoded failed (exit code 69), as a grab there can, though
// the video as a whole reads well enough; -max_error_rate 1 keeps it
// from failing for that alone. It decodes with two threads: by itself
// ffmpeg takes one more than the cores it counts, up to 16, each with
// frames of its own, and ffmpeg 4.4.2 counts every core of the machine,
// so a grab of a 10-bit 3840x2160 video took 0.9 GB there, and 0.3 GB
// with two threads. A grab that fails otherwise, or that a signal ends,
// as when the system kills it as memory runs out, fails with how ffmpeg
// ended (ffmpeg.js mustRun()), never taken for a moment with no picture,
// and is said to be for `page`, the sheet the frame is drawn on. With
// `part`, { x, y, w, h } in even pixels of the picture as shown, only that
// part of it: cut out of the picture once its pixels are square, as a part of
// 1024x576 is not in the 720x576 it can be stored in. Its colors are read as
// they are stored (ffmpeg.js colorOf()), each value rounded, and HDR and Display
// P3 are turned into ordinary color as the files have it (hdr.js).
async function frameAt(info, t, w, h, work, page, part = null) {
  const at = Math.max(0, t);
  const color = colorOf(info.video);
  const r = await mustRun(["-v", "error", "-max_error_rate", "1", "-threads", "2", ...seekTo(info, at), ...openVideo(info), "-map", `0:${info.video.index}`, "-frames:v", "1", "-vf", `setpts=PTS-${fromOrigin(info)}/TB,settb=AVTB,trim=start=${at.toFixed(4)},${part ? `${shownPicture(info)},crop=${part.w}:${part.h}:${part.x}:${part.y},` : ""}scale=${w}:${h}:flags=area+accurate_rnd+full_chroma_int${colorIn(color)},format=rgb24`, "-f", "rawvideo", "pipe:1"], `Taking the frame at ${at.toFixed(2)} s for ${page}`, { cwd: work, collect: true });
  if (!r.stdout || r.stdout.length < w * h * 3) return null;
  const pixels = r.stdout.subarray(0, w * h * 3);
  return color.kind ? plainPixels(pixels, color.kind) : pixels;
}

// The second to read the picture's last frame at, where it ends at `held` before
// the sound does: that frame's own, where the run knows it, else a frame and a
// half before that end. A video that leaves open how long its last frame is
// shown (`info.last`) ends with that frame's second, and a frame and a half
// before is the frame before it. Any other can list a frame at its end that it
// hides, as an MP4 copied from an MPEG-TS does behind its edit list.
const lastShown = (info, held) => {
  const last = info.last ?? (info.video.rateUnsaid ? info.part?.last : undefined);
  return Math.max(0, last !== undefined ? last - 0.0005 : held - 1.5 / (info.video.fps > 0 ? info.video.fps : 30));
};

// fn() for each item, `jobs` at a time, the results in the items' order.
// Once one fails no other starts, and the first failure is thrown when
// those under way have ended, so none is left running in the work
// folder the run then takes away.
async function pool(items, jobs, fn) {
  const out = new Array(items.length);
  let next = 0;
  let failed = null;
  const worker = async () => {
    while (next < items.length && !failed) {
      const i = next++;
      try {
        out[i] = await fn(items[i], i);
      } catch (err) {
        failed = failed || { err };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(jobs, items.length) }, worker));
  if (failed) throw failed.err;
  return out;
}

// How many frames of the sheet are taken at once: four, or two for a video
// whose frames are over 8 megapixels, as 3840x2160 is. Held to 2 cores,
// four frames of a 10-bit 3840x2160 video took about 1.1 GB at once, more
// than reading the whole video took: 0.5 GB with ffmpeg 8.0, and 0.94 GB
// with Ubuntu 22.04's 4.4.2, which counts every core of the machine.
const BIG_FRAME = 8_000_000;
const grabsAtOnce = (video) => (video.width * video.height > BIG_FRAME ? 2 : 4);

// The frames of `wanted`, `jobs` at once. A grab the system killed
// (SIGKILL), as it does when memory runs out, is taken again alone once
// the others are done, so a run near the memory it may take still draws
// every frame; a second kill, or any other failure, stops the run.
const KILLED = Symbol("killed");
async function grabAll(wanted, grab, jobs) {
  const got = await pool(wanted, jobs, (item) =>
    grab(item).catch((err) => {
      if (err.signal === "SIGKILL") return KILLED;
      throw err;
    }),
  );
  for (const [k, frame] of got.entries()) if (frame === KILLED) got[k] = await grab(wanted[k]);
  return got;
}

const pct = (x) => `${Math.round(x * 100)}%`;

// What a row says about one shape's window in one shot, in the words a plan
// uses for it (shotRuns in reframekit.js), short enough for three shots a row.
function windowLabel(win) {
  if (!win) return "";
  if (win.mode === "full") return "WHOLE";
  if (win.mode === "pad") return "PADDED";
  const keeps = win.keeps === null || win.keeps === undefined ? "" : ` ${pct(win.keeps)}`;
  return `${moves(win) ? "MOVES" : "STILL"}${keeps}`;
}

// The titles of the pages, with the video's name as far as the small letters
// can draw it (draw.js drawnName()). A sheet of a video whose name they
// cannot draw at all goes without it, and followed.png has the kit's there.
// Where a sheet's title is longer than `room` pixels, its name loses its end,
// "SPRING COLL...", and the size, the length and the shots stay, or what a sheet
// has in their place.
function sheetTitle(name, video, duration, shots, room = Infinity) {
  const size = `${video.displayWidth}X${video.displayHeight}`;
  const titled = (called) => ["REFRAMEKIT", called, size, `${duration.toFixed(2)} S`, typeof shots === "string" ? shots : `${shots} SHOT${shots === 1 ? "" : "S"}`].filter(Boolean).join("  ");
  const whole = drawnName(name);
  const over = titled(whole).length - lettersIn(room);
  if (over <= 0) return titled(whole);
  const start = whole.slice(0, Math.max(0, whole.length - over - 3)).trimEnd();
  return titled(start && `${start}...`);
}

const followedTitle = (name) => drawnName(name) || "REFRAMEKIT";

// How many letters of a title `room` pixels hold, 18 pixels each, and as much
// of one as they do, counted in the letters that are drawn, as an Æ is two.
const TITLE_SCALE = 3;
const lettersIn = (room) => Math.floor(room / (6 * TITLE_SCALE));
const cutTitle = (title, room) => Array.from(bare(title)).slice(0, lettersIn(room)).join("");

// The legend's lines: `items` has a list of words for each shape, its name
// first, and `room` is what a line holds in pixels, 12 a letter. A shape that
// does not fit behind the one before begins a line, and one longer than a line
// goes on in the next, without its color.
const LEGEND_LINE = 22;
function legendLines(items, room) {
  const wide = (text) => 26 + 12 * text.length;
  const lines = [[]];
  let x = 0;
  for (const [shape, words] of items.entries()) {
    if (x && x + wide(words.join(" ")) > room) {
      lines.push([]);
      x = 0;
    }
    let text = "";
    let first = true;
    for (const word of words) {
      const more = text ? `${text} ${word}` : word;
      if (text && x + wide(more) > room) {
        lines[lines.length - 1].push({ x, text, shape: first ? shape : null });
        lines.push([]);
        [x, text, first] = [0, word, false];
      } else text = more;
    }
    lines[lines.length - 1].push({ x, text, shape: first ? shape : null });
    x += wide(text) + 28;
  }
  return lines;
}

// Draws the sheets, one page at a time, fetching only that page's frames.
// `held` is the moment the picture ends at, when it ends before the sound
// and a file that runs that far holds its last frame from there
// (reframe.js): a moment past it shows that frame, marked HELD. `times` are
// when the video's frames are shown, where some may stand (ffmpeg.js
// onShow()). `title` gives the title for a page with so many pixels for it
// (sheetTitle()). Returns { pages: [{ file, png,
// shots: [first, last] }], drawn, note }: the shots drawn, and what the
// sheets leave out, if anything.
async function drawSheets({ info, picture, shots: all, shapes, work, title, held = null, times = null }) {
  const video = info.video;
  const isHeld = (t) => held !== null && t >= held - 1e-6;
  const lastAt = held !== null ? lastShown(info, held) : 0;
  // At most ten pages: past 120 shots, 120 of them, the first and the last
  // among them, spread evenly.
  const room = SHOTS_PER_PAGE * MAX_PAGES;
  const shots = all.length <= room ? all : Array.from({ length: room }, (_, i) => all[Math.round((i * (all.length - 1)) / (room - 1))]);
  const note = all.length > room ? `The video has ${all.length} shots; the sheets show ${room} of them, spread evenly, and crop.json holds them all.` : null;
  const W = video.displayWidth;
  const H = video.displayHeight;
  // Thumbnails: 320 wide for a wide picture, 240 tall for a tall one.
  const tw = W >= H ? 320 : Math.max(64, 2 * Math.round((240 * W) / H / 2));
  const th = W >= H ? Math.max(64, 2 * Math.round((320 * H) / W / 2)) : 240;
  const k = tw / W;
  const keys = Object.keys(shapes);
  const paths = Object.fromEntries(keys.map((key) => [key, windowPath(all, key)]));
  // Three frames of a shot, or its middle one for a short shot and for a
  // video of many shots, which would take long to draw.
  const many = shots.length > 24;
  const moments = shots.map((s) => {
    const len = s.end - s.start;
    return len >= 1.2 && !many ? [s.start + 0.15 * len, s.start + 0.5 * len, s.end - 0.15 * len] : [s.start + 0.5 * len];
  });
  // The frames of the page being drawn, by shot and moment.
  let frames = new Map();
  // One frame with each shape's window drawn on it.
  const drawFrame = (c, s, i, t, fx, fy) => {
    const pixels = frames.get(`${i} ${t}`);
    if (pixels) c.blit(pixels, tw, th, fx, fy);
    else c.rect(fx, fy, tw, th, INK.panel);
    for (const [j, key] of keys.entries()) {
      const win = s.windows[key];
      const color = COLORS[j % COLORS.length];
      if (!win || win.mode === "full") continue;
      // Each shape's outline sits a little inside the one before, so
      // edges that meet stay apart.
      const inset = 3 * j;
      if (win.mode === "pad") {
        c.frame(fx + picture.x * k + inset, fy + picture.y * k + inset, picture.w * k - 2 * inset, picture.h * k - 2 * inset, color, { thick: 2, dash: 6 });
        continue;
      }
      const p = paths[key](t);
      if (!p) continue;
      c.frame(fx + p[0] * k + inset, fy + p[1] * k + inset, p[2] * k - 2 * inset, p[3] * k - 2 * inset, color, { thick: 2 });
    }
    // Its moment, on a patch of the ground drawn over the frame and the
    // outlines, so it reads on a light picture too, and what the frame is
    // when the picture has none of its own there.
    const label = `${t.toFixed(2)} S${isHeld(t) ? " HELD" : pixels ? "" : " NO PICTURE"}`;
    c.rect(fx + 2, fy + th - 14, c.textWidth(label, 1) + 5, 11, INK.ground);
    c.text(fx + 4, fy + th - 12, label, INK.text, 1);
  };
  // What each shape's window does, in its color, from x on.
  const drawLabels = (c, s, x, y, scale) => {
    for (const [j, key] of keys.entries()) {
      const text = windowLabel(s.windows[key]);
      if (!text) continue;
      c.rect(x, y + scale, 5 * scale, 5 * scale, COLORS[j % COLORS.length]);
      x = c.text(x + 8 * scale, y, text, INK.text, scale) + 11 * scale;
    }
  };
  const pages = [];
  const pad = 24;
  const head = 92;
  const gap = 14;
  const width = Math.max(pad * 2 + 3 * tw + 2 * gap, 960);
  // The legend, one color per shape, in as many lines as its names need: the
  // places of one shape can be more than a line holds.
  const legend = legendLines(keys.map((key) => [key, ...shapes[key].places.map((name) => name.toUpperCase())]), width - 2 * pad);
  const top = head + (legend.length - 1) * LEGEND_LINE;
  for (let first = 0; first < shots.length; first += SHOTS_PER_PAGE) {
    const rows = shots.slice(first, first + SHOTS_PER_PAGE);
    const name = first === 0 ? "sheet.png" : `sheet-${first / SHOTS_PER_PAGE + 1}.png`;
    const wanted = rows.flatMap((s, r) => (many ? [moments[first + r][0]] : moments[first + r]).map((t) => ({ i: first + r, t })));
    const got = await grabAll(wanted, ({ t }) => frameAt(info, isHeld(t) ? lastAt : onShow(times, t), tw, th, work, name), grabsAtOnce(video));
    frames = new Map(wanted.map((w, k) => [`${w.i} ${w.t}`, got[k]]));
    // A row per shot, or, for a video of many shots, three shots to a row.
    const perRow = many ? 3 : 1;
    const cellH = many ? 26 + th + 22 : 30 + th + 22;
    const height = top + Math.ceil(rows.length / perRow) * cellH + 40;
    const c = canvas(width, height, INK.ground);
    c.text(pad, 22, cutTitle(title(width - 2 * pad), width - 2 * pad), INK.text, TITLE_SCALE);
    for (const [l, line] of legend.entries()) for (const { x, text, shape } of line) {
      if (shape !== null) c.rect(pad + x, 62 + l * LEGEND_LINE, 18, 10, COLORS[shape % COLORS.length]);
      c.text(pad + x + 26, 60 + l * LEGEND_LINE, text, INK.text, 2);
    }
    rows.forEach((s, r) => {
      const i = first + r;
      if (many) {
        const fx = pad + (r % perRow) * (tw + gap);
        const y0 = top + Math.floor(r / perRow) * cellH;
        const x = c.text(fx, y0 + 4, `${s.n}`, INK.text, 2) + 12;
        c.text(x, y0 + 4, `${s.start.toFixed(1)}-${s.end.toFixed(1)} S`, INK.dim, 2);
        drawFrame(c, s, i, moments[i][0], fx, y0 + 26);
        drawLabels(c, s, fx, y0 + 26 + th + 6, 1);
        return;
      }
      const y0 = top + r * cellH;
      let x = c.text(pad, y0 + 6, `${s.n}`, INK.text, 2) + 16;
      x = c.text(x, y0 + 6, `${s.start.toFixed(2)}-${s.end.toFixed(2)} S`, INK.dim, 2) + 24;
      drawLabels(c, s, x, y0 + 6, 2);
      moments[i].forEach((t, m) => drawFrame(c, s, i, t, pad + m * (tw + gap), y0 + 30));
    });
    c.text(pad, height - 26, "SOLID: THE WINDOW AT THAT MOMENT. DASHED: THE SHOT IS PADDED, THE WHOLE PICTURE SHOWS.", INK.dim, 1);
    if (wanted.some(({ t }) => isHeld(t))) c.text(pad, height - 14, "HELD: THE PICTURE HAS ENDED BY THEN, AND A FILE THAT RUNS THAT FAR HOLDS ITS LAST FRAME.", INK.dim, 1);
    pages.push({ file: name, png: png(c, { Software: "reframekit" }), shots: [rows[0].n, rows[rows.length - 1].n] });
  }
  frames = null;
  return { pages, drawn: shots.length, note, many };
}

// ─── the sheet of a GIF ────────────────────────────────────────────────────

// A page of moments, as large as fits a page that nothing has to shrink:
// momentsLayout() says how large each picture of `n` is drawn, where a picture is
// W by H, and drawMoments() draws them, `moments` being [{ label, pixels }] in
// that size.
const PAGE_LONG = 1540;
const PAGE_HEAD = 84;
const PAGE_EDGE = 20;
const MOMENT_GAP = 12;
const MOMENT_LABEL = 24;
function momentsLayout(n, W, H) {
  let best = null;
  for (let across = 1; across <= n; across++) {
    const down = Math.ceil(n / across);
    const room = [(PAGE_LONG - 2 * PAGE_EDGE - (across - 1) * MOMENT_GAP) / across, (PAGE_LONG - PAGE_HEAD - PAGE_EDGE) / down - MOMENT_GAP - MOMENT_LABEL];
    const k = Math.min(1, room[0] / W, room[1] / H);
    if (k > 0 && (!best || k > best.k + 1e-9)) best = { across, down, k, w: Math.max(2, 2 * Math.floor((W * k) / 2)), h: Math.max(2, 2 * Math.floor((H * k) / 2)) };
  }
  return best;
}

function drawMoments({ file, title, words, moments, layout }) {
  const { across, down, w, h } = layout;
  // A cell is as wide as its label, where the picture is narrower.
  const cell = Math.max(w, 12 * Math.max(...moments.map((m) => m.label.length)));
  const width = Math.max(2 * PAGE_EDGE + across * cell + (across - 1) * MOMENT_GAP, 12 * words.length + 2 * PAGE_EDGE, 640);
  const c = canvas(width, PAGE_HEAD + down * (h + MOMENT_LABEL + MOMENT_GAP) + PAGE_EDGE - MOMENT_GAP, INK.ground);
  c.text(PAGE_EDGE, 16, cutTitle(title(width - 2 * PAGE_EDGE), width - 2 * PAGE_EDGE), INK.text, TITLE_SCALE);
  c.text(PAGE_EDGE, 52, words, INK.dim, 2);
  for (const [i, { label, pixels }] of moments.entries()) {
    const x = PAGE_EDGE + (i % across) * (cell + MOMENT_GAP);
    const y = PAGE_HEAD + Math.floor(i / across) * (h + MOMENT_LABEL + MOMENT_GAP);
    if (pixels) c.blit(pixels, w, h, x, y);
    else c.rect(x, y, w, h, INK.panel);
    c.text(x, y + h + 5, pixels ? label : `${label} NO PICTURE`, INK.text, 2);
  }
  return { file, png: png(c, { Software: "reframekit" }) };
}

// The frames of a video at `times` for such a page, `part` the part of the
// picture they show.
async function framesAt({ info, times, shown = null, w, h, work, page, part }) {
  return grabAll(times, (t) => frameAt(info, onShow(shown, t), w, h, work, page, part), grabsAtOnce(info.video));
}

// ─── look.png ──────────────────────────────────────────────────────────────

// A look page's picture is at most this long, as a page that is longer is
// shrunk by what shows it to an assistant until its ruler cannot be read,
// and a small picture is enlarged at most twice.
const LOOK_LONG = 1400;
const LOOK_LARGER = 2;
// The numbers of a ruler are at least this many pixels of the page apart.
const RULER_APART = 60;

// Where a ruler's numbers go for a picture drawn `k` times its size: every
// 50, 100, 200 or 500 pixels of the video and on, and the ticks between.
function rulerStep(k) {
  for (let ten = 10; ; ten *= 10) for (const n of [5, 10, 20]) if (n * ten * k >= RULER_APART) return { step: n * ten, tick: (n * ten) / (n === 20 ? 4 : 5) };
}

// The look pages: `pages` is a list of { file, shot, at, from, things, more },
// with `from` the second its picture is read from where that is not `at`,
// things { n, x, y, w, h } in the video's pixels, x and y the middle, and how
// many smaller ones have no number. Each
// comes back with its PNG. `held` as for the sheets. `parts` are parts of the
// picture to draw a frame round, { x, y, w, h, dash }, and `words` what the page
// says of them in place of the numbers.
async function drawLooks({ info, pages, work, held = null, parts = [], words = null }) {
  const video = info.video;
  const W = video.displayWidth;
  const H = video.displayHeight;
  const k = Math.min(LOOK_LARGER, LOOK_LONG / Math.max(W, H));
  const [w, h] = [Math.max(2, Math.round(W * k)), Math.max(2, Math.round(H * k))];
  const { step, tick } = rulerStep(k);
  const shownAt = ({ at, from = at }) => (held !== null && at >= held - 1e-6 ? lastShown(info, held) : from);
  const got = await grabAll(pages, (page) => frameAt(info, shownAt(page), w, h, work, page.file), grabsAtOnce(video));
  // The bands: the title and what the page is for, the ruler above the
  // picture and the one on its left, as wide as its longest number.
  const digits = String(Math.floor(H / step) * step).length;
  const left = 12 * digits + 18;
  const top = 84;
  const band = 28;
  return pages.map((page, i) => {
    const numbered = page.more ? `NUMBERED: THE ${page.things.length} LARGEST THAT MOVE. ${page.more} SMALLER ${page.more > 1 ? "ONES HAVE" : "ONE HAS"} NONE.` : "A NUMBER IS ON EACH THING THAT MOVES.";
    const says = words || (page.things.length ? "THE RULER COUNTS THE VIDEO'S PIXELS." : "THE RULER COUNTS THE VIDEO'S PIXELS. NOTHING IS NUMBERED HERE.");
    const c = canvas(Math.max(left + w + 12, 640, page.more ? 12 * numbered.length + 24 : 0, words ? 12 * words.length + 24 : 0), top + band + h + 12, INK.ground);
    c.text(12, 14, `SHOT ${page.shot.n} AT ${page.at.toFixed(2)} S (${page.shot.start.toFixed(2)} TO ${page.shot.end.toFixed(2)} S)`, INK.text, 3);
    c.text(12, 48, says, INK.dim, 2);
    if (page.things.length) c.text(12, 66, numbered, INK.dim, 2);
    const [px, py] = [left, top + band];
    if (got[i]) c.blit(got[i], w, h, px, py);
    else {
      c.rect(px, py, w, h, INK.panel);
      c.text(px + 12, py + 12, "NO PICTURE", INK.text, 3);
    }
    // The ruler: ticks and numbers beside the picture, and at each number a
    // line over it, half dark and half light, so it is seen on both.
    for (let at = 0; at <= W; at += tick) {
      const x = px + at * k;
      const long = at % step === 0;
      c.rect(x, py - (long ? 8 : 4), 1, long ? 8 : 4, long ? INK.text : INK.dim);
      if (!long) continue;
      const label = String(at);
      c.text(Math.min(x - c.textWidth(label, 2) / 2 + 1, c.width - c.textWidth(label, 2) - 2), py - 25, label, INK.text, 2);
      if (at > 0 && at < W) for (const [dx, ink] of [[0, "#000000"], [1, "#ffffff"]]) c.rect(x + dx, py, 1, h, ink, 0.25);
    }
    for (let at = 0; at <= H; at += tick) {
      const y = py + at * k;
      const long = at % step === 0;
      c.rect(px - (long ? 8 : 4), y, long ? 8 : 4, 1, long ? INK.text : INK.dim);
      if (!long) continue;
      const label = String(at);
      c.text(px - 12 - c.textWidth(label, 2), Math.min(y - 7, py + h - 15), label, INK.text, 2);
      if (at > 0 && at < H) for (const [dy, ink] of [[0, "#000000"], [1, "#ffffff"]]) c.rect(px, y + dy, w, 1, ink, 0.25);
    }
    for (const [j, part] of parts.entries()) c.frame(px + part.x * k, py + part.y * k, part.w * k, part.h * k, COLORS[j % COLORS.length], { thick: 3, dash: part.dash ? 14 : 0 });
    // The things: a frame round each, and its number on a patch of the
    // frame's color beside it, where it covers the least of the other numbers
    // and of the things.
    const boxes = page.things.map((thing) => [px + (thing.x - thing.w / 2) * k, py + (thing.y - thing.h / 2) * k, thing.w * k, thing.h * k]);
    const shared = (a, b) => Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]));
    const patches = [];
    for (const [j, thing] of page.things.entries()) {
      const color = COLORS[j % COLORS.length];
      const [x1, y1] = [boxes[j][0] - 3, boxes[j][1] - 3];
      const [x2, y2] = [x1 + boxes[j][2] + 6, y1 + boxes[j][3] + 6];
      c.frame(x1, y1, x2 - x1, y2 - y1, color, { thick: 3 });
      const label = String(thing.n);
      const size = [c.textWidth(label, 4) + 12, 38];
      const inside = ([x, y]) => [Math.min(px + w - size[0], Math.max(px, x)), Math.min(py + h - size[1], Math.max(py, y))];
      const covers = (at) => patches.reduce((sum, p) => sum + 4 * shared([...at, ...size], p), 0) + boxes.reduce((sum, box) => sum + shared([...at, ...size], box), 0);
      const best = [[x1, y1 - size[1]], [x2 - size[0], y1 - size[1]], [x1, y2], [x2 - size[0], y2], [x2, y1], [x1 - size[0], y1]].map(inside).map((at) => ({ at, covers: covers(at) })).reduce((a, b) => (b.covers < a.covers - 1 ? b : a));
      patches.push([...best.at, ...size]);
      c.rect(...best.at, ...size, color);
      c.text(best.at[0] + 6, best.at[1] + 5, label, INK.ground, 4);
    }
    return { ...page, png: png(c, { Software: "reframekit" }) };
  });
}

// ─── followed.png ──────────────────────────────────────────────────────────

const SQUARE = 240;
const SQUARES = 12;
const SQUARES_ACROSS = 6;
// How many times as large as the thing the part of the picture round it is.
const ROUND = 2.2;
// The least a side of the box is drawn, in the square's pixels.
const BOX_LEAST = 24;

// Which moments followed.png shows: twelve spread over the shots with points,
// one at least of what each point holds for, and the middle of each doubt
// none of them comes near to, up to six more.
function momentsOf(seen) {
  const total = seen.reduce((sum, s) => sum + s.shot.end - s.shot.start, 0);
  const near = (looks, t) => looks.reduce((best, l) => (Math.abs(l.t - t) < Math.abs(best.t - t) ? l : best));
  const moments = [];
  for (const s of seen.filter((one) => one.looks.length)) {
    const firsts = s.looks.filter((l, i) => !i || l.point !== s.looks[i - 1].point);
    for (const [k, first] of firsts.entries()) {
      const [from, to] = [k ? first.t : s.shot.start, k + 1 < firsts.length ? firsts[k + 1].t : s.shot.end];
      const own = s.looks.filter((l) => l.point === first.point);
      const n = Math.max(1, Math.floor((SQUARES * (to - from)) / total));
      for (let i = 0; i < n; i++) moments.push({ shot: s.shot, look: near(own, from + ((i + 0.5) * (to - from)) / n) });
    }
  }
  const doubts = seen.flatMap((s) => (s.looks.length ? s.doubts.map((d) => ({ long: d.to - d.from, shot: s.shot, look: near(s.looks, (d.from + d.to) / 2) })) : []));
  const shown = (d) => moments.some((m) => m.shot === d.shot && Math.abs(m.look.t - d.look.t) <= d.long / 4);
  for (const { shot, look } of doubts.filter((d) => !shown(d)).sort((a, b) => b.long - a.long).slice(0, 6)) moments.push({ shot, look });
  return moments.sort((a, b) => a.look.t - b.look.t).filter((m, i, all) => !i || m.look.t - all[i - 1].look.t > 1e-6);
}

// followed.png from what focusShots() saw of each shot with points: small
// squares of the picture round what was followed, with its box and second.
async function drawFollowed({ info, picture, seen, work, title }) {
  const file = "followed.png";
  const moments = momentsOf(seen).map(({ look }) => {
    const [bw, bh] = [look.box[2] - look.box[0], look.box[3] - look.box[1]];
    // A held place without a size has none: the picture round it.
    const side = Math.max(48, bw || bh ? ROUND * Math.max(bw, bh) : 0.4 * Math.min(picture.w, picture.h));
    // Of a thing larger than the picture's shorter side the part is no
    // square: all the picture has that way, so none of the thing is cut off.
    const [w, h] = [picture.w, picture.h].map((length) => 2 * Math.floor(Math.min(length, side) / 2));
    const at = (middle, from, length, size) => 2 * Math.round(Math.min(from + length - size, Math.max(from, middle - size / 2)) / 2);
    const k = SQUARE / Math.max(w, h);
    const [tw, th] = [w, h].map((size) => Math.max(2, Math.min(SQUARE, 2 * Math.round((size * k) / 2))));
    return { look, k, tw, th, part: { x: at((look.box[0] + look.box[2]) / 2, picture.x, picture.w, w), y: at((look.box[1] + look.box[3]) / 2, picture.y, picture.h, h), w, h } };
  });
  const frame = info.video.fps > 0 ? 1 / info.video.fps : 1 / 30;
  const got = await grabAll(moments, ({ look, tw, th, part }) => frameAt(info, look.t - Math.min(0.004, 0.2 * frame), tw, th, work, file, part), grabsAtOnce(info.video));
  const [pad, head, gap] = [24, 84, 12];
  const across = Math.min(SQUARES_ACROSS, Math.max(4, moments.length));
  const width = 2 * pad + across * SQUARE + (across - 1) * gap;
  const c = canvas(width, head + Math.ceil(moments.length / across) * (SQUARE + 26) + 12, INK.ground);
  c.text(pad, 18, cutTitle(title, width - 2 * pad), INK.text, TITLE_SCALE);
  c.text(pad, 52, "WHAT FOCUS FOLLOWED. DASHED WITH ?: NOT SURE.", INK.dim, 2);
  for (const [i, { look, part, k, tw, th }] of moments.entries()) {
    const left = pad + (i % across) * (SQUARE + gap);
    const top = head + Math.floor(i / across) * (SQUARE + 26);
    const [x, y] = [left + (SQUARE - tw) / 2, top + (SQUARE - th) / 2];
    if (!got[i] || tw < SQUARE || th < SQUARE) c.rect(left, top, SQUARE, SQUARE, INK.panel);
    if (got[i]) c.blit(got[i], tw, th, x, y);
    const color = COLORS[(look.point - 1) % COLORS.length];
    const unsure = look.state === "unsure";
    const box = [x + (look.box[0] - part.x) * k, y + (look.box[1] - part.y) * k, (look.box[2] - look.box[0]) * k, (look.box[3] - look.box[1]) * k];
    if (look.state !== "held" || (box[2] > 0 && box[3] > 0)) {
      // One that ended at the picture's edge can have next to no size left:
      // it is drawn large enough to be seen, and inside of the square.
      const side = (from, size, first, length) => {
        const [a, b] = [Math.max(first, from - 2), Math.min(first + length, from + size + 2)];
        const least = Math.min(length, BOX_LEAST);
        return b - a >= least ? [a, b - a] : [Math.max(first, Math.min(first + length - least, (a + b - least) / 2)), least];
      };
      const [[x1, bw], [y1, bh]] = [side(box[0], box[2], x, tw), side(box[1], box[3], y, th)];
      c.frame(x1, y1, bw, bh, color, { thick: 3, dash: unsure ? 9 : 0 });
    } else {
      // A place at the picture's edge has the whole cross inside the square
      // too, its middle as near to the place as that lets it.
      const arm = Math.min(14, tw / 2, th / 2);
      const inside = (at, first, length) => Math.min(first + length - arm, Math.max(first + arm, at));
      const [mx, my] = [inside(box[0], x, tw), inside(box[1], y, th)];
      c.rect(mx - arm, my - 1, 2 * arm, 3, color);
      c.rect(mx - 1, my - arm, 3, 2 * arm, color);
    }
    c.rect(left, top + SQUARE + 5, 12, 12, color);
    c.text(left + 18, top + SQUARE + 4, `${look.point}: ${look.t.toFixed(2)} S${unsure ? " ?" : ""}`, INK.text, 2);
  }
  return { file, png: png(c, { Software: "reframekit" }) };
}

module.exports = { drawSheets, drawLooks, drawFollowed, momentsLayout, drawMoments, framesAt, sheetTitle, followedTitle, cutTitle, legendLines, momentsOf, rulerStep, windowLabel, COLORS };
