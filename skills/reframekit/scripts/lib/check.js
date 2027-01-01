"use strict";

// The check: a finished file measured against a place's limits, the ones
// in places.js with the page and the day each was read. Shape, size,
// frame rate, length, file size, codecs, and how the MP4 is laid out
// (whole, its index before its media, no edit lists). With an ASS caption
// file, whether its text stays inside the place's safe area. Loudness,
// black, still and silent stretches are launch-film's check_video's job.

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { probe, measureLength, soundThere, hearing, packetTimes, sameGiven, withGiven } = require("./ffmpeg");
const { names } = require("./focus");
const { partWords } = require("./part");
const { SOURCES, placeFor, parsePlaces, heldTo, askedMb, SOCIAL, PLACES, sized, sizeWords, shapeOf, safeAreaFor } = require("./places");
const { readCaptions, boxesFor, SLIMMEST } = require("./captions");
const { slug, readJson, readText, marked, pathFrom, fromHere, real, apart, unwritable, wayTo, reportWritten, makeMissing, removeMade, hold: holdFolder, letGo, into, through, reach, halfChanged, turn, WHY, LINK, LINKED, isLink } = require("./folder");
const { layoutOf, cutText, strayText, MOST } = require("./mp4");
const { gifInfo } = require("./gifsize");
const { hold } = require("./media");
const { parsed, whereItBreaks, toJson } = require("./json");
const { md } = require("./text");
const { cut } = require("./params");
const { PATH_MOST, REPORT_ROOM, pathSize } = require("./paths");

// ─── the checks ────────────────────────────────────────────────────────────

// A thousand bytes to a KB and a million to a MB, as the limits are read.
const size = (bytes) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`);
const secs = (t) => `${Number(t).toFixed(2)} s`;
const ratio = (w, h) => shapeOf(w, h);
// A codec as a place's page writes it, and a level as H.264 names it: ffprobe
// gives 4.0 as 40.
const CODECS = { h264: "H.264", hevc: "HEVC", prores: "ProRes 422 HQ" };
const levelText = (level) => (level / 10).toFixed(1);
// The most frames of a video that come within one second.
function fastestSecond(times) {
  let most = 0;
  for (let from = 0, i = 0; i < times.length; i++) {
    while (times[i] - times[from] >= 0.9995) from++;
    most = Math.max(most, i - from + 1);
  }
  return most;
}
// A name in a report: as long as any disk takes one, no longer, as a
// formats.json written by hand can give one of a megabyte.
const NAME_MOST = 255;

// A GIF for a README. What its place takes is its size in bytes; that it goes
// round without end, lasts a minute at most and has no picture a browser slows
// down is what a demo there needs. `gif` is what gifInfo() says of it.
const GIF_SECONDS = 61;
function gifRows(place, gif, info) {
  const rows = [];
  const add = (name, status, expected, found, source = null) => rows.push({ name, status, expected, found, source });
  if (!gif) {
    const name = (info && info.formatName) || "unknown";
    add("container", "fail", "GIF", /mp4|mov/.test(name) ? "MP4" : name);
    return rows;
  }
  add("container", "pass", "GIF", "GIF");
  if (gif.unclosed) add("file", "warn", "the whole file", `ends without its closing byte: the ${gif.images} ${gif.images === 1 ? "picture" : "pictures"} in it ${gif.images === 1 ? "is" : "are"} whole, and more may be missing`);
  else if (!gif.images && gif.whole) add("file", "fail", "a picture at least", "none in it");
  else if (!gif.whole) add("file", "fail", "the whole file", `ends inside of a picture, after ${gif.images} whole ${gif.images === 1 ? "one" : "ones"}`);
  add("size", "info", "", `${gif.width}x${gif.height}`);
  add("length", gif.seconds > GIF_SECONDS ? "warn" : "pass", "about a minute at most", secs(gif.seconds));
  add("repeats", gif.loops ? "warn" : "pass", "without end", gif.loops ? `it plays ${gif.loops === 1 ? "once" : `${gif.loops} times`} and stops` : "without end");
  if (gif.quick) add("pictures", "warn", "each on show for 0.02 s or longer", `${gif.quick} of ${gif.images} are shorter, and browsers show such a one for 0.1 s`);
  const { bytes } = place.limits;
  const own = info ? info.bytes : 0;
  add("file size", own <= bytes.max ? "pass" : "fail", `${bytes.max / 1e6} MB at most`, size(own), bytes.source);
  return rows;
}

// The row for a file whose size limit left its picture too few bits, by what its encode
// came to (`twoPass`, from formats.json), as nothing in the finished file tells it: what
// would do, in the size asked for or in a shorter part.
function bitsRows({ twoPass, width, height }) {
  const { would, bitrate, asked } = twoPass || {};
  if (!(would > 0 && Number.isFinite(would) && bitrate > 0 && Number.isFinite(bitrate))) return [];
  const mb = would / 1e6;
  return [{ name: "bits for the picture", status: "warn", expected: asked ? `about ${mb < 10 ? Math.ceil(mb * 10) / 10 : Math.ceil(mb)} MB, or a shorter part` : "a shorter part", found: `${Math.round(bitrate / 1000)} kb/s for ${width}x${height}, too few for it`, source: null }];
}

// One file against one place. Returns [{ name, status, expected, found,
// source }], status being pass, fail, warn or info.
function checkFile(file, place, { info = null, layout = null, gif } = {}) {
  const i = info || probe(file);
  if (place.gif) return gifRows(place, gif === undefined ? gifInfo(file) : gif, i);
  const lay = layout || layoutOf(file);
  const L = place.limits || {};
  const rows = [];
  const add = (name, status, expected, found, rule) => rows.push({ name, status, expected, found, source: rule && rule.source ? rule.source : null });
  // `hard: "max"`: only what goes over is refused.
  const level = (rule, over = true) => (rule && (rule.hard === true || (rule.hard === "max" && over)) ? "fail" : "warn");
  const v = i.video;
  // A place can go by the file's name, and take ProRes in a MOV alone. A file that
  // is right but for its name needs no more than another name, as one behind a link
  // that ends in none.
  if (L.container) {
    const { endings, prores } = L.container;
    const taken = v && v.codec === "prores" ? [prores] : endings;
    const ending = path.extname(file).toLowerCase();
    const known = /mp4|mov/.test(i.formatName);
    const kind = !known ? i.formatName || "unknown" : endings.includes(ending) ? ending.slice(1).toUpperCase() : ending ? `a file named ${ending}` : "a file with no ending to its name";
    const kinds = taken.map((one) => one.slice(1).toUpperCase());
    add("container", !known || (endings.includes(ending) && !taken.includes(ending)) ? level(L.container) : endings.includes(ending) ? "pass" : "warn", kinds.length > 1 ? `${kinds.slice(0, -1).join(", ")} or ${kinds[kinds.length - 1]}` : kinds[0], kind, L.container);
  } else if (!/mp4|mov/.test(i.formatName)) add("container", "fail", "MP4", i.formatName || "unknown");
  else add("container", "pass", "MP4", "MP4");
  // A copy or a recording that stopped part way: its index can still be
  // whole and read, while the media it lists runs past the end, or is not
  // there at all. One of more boxes than the walk reads (mp4.js MOST) is
  // said to be read only so far.
  if (lay && lay.cut) add("file", "fail", "the whole file", cutText(lay.cut), null);
  // Bytes after the last box of a whole file, as the line break an upload
  // can leave, which ffmpeg passes over.
  if (lay && lay.stray) add("file", "warn", "nothing after its last box", strayText(lay.stray), null);
  if (lay && lay.partial) add("MP4 layout", "warn", "every box read", `read as far as its first ${MOST.toLocaleString("en-US")} boxes, so a cut after them is not seen`, null);
  if (!v) {
    add("picture", "fail", "a video stream", "none");
    return rows;
  }
  const w = v.displayWidth;
  const h = v.displayHeight;
  const aspect = w / h;
  // One of a place that takes a video that is not wider than high in its own
  // shape is held to that shape, not to the wide one's, and of one that takes a
  // few sizes and no other to the nearest of them.
  if (place.upright || L.exact) place = sized(place, { width: w, height: h });

  // Shape and size.
  if (L.shape) {
    const ok = L.shape.shapes ? L.shape.shapes.includes(ratio(w, h)) : (L.shape.minAspect === undefined || aspect >= L.shape.minAspect - 0.005) && (L.shape.maxAspect === undefined || aspect <= L.shape.maxAspect + 0.005);
    add("shape", ok ? "pass" : level(L.shape), L.shape.what, ratio(w, h), L.shape);
  } else if (!place.custom && !place.width) add("shape", "info", "", ratio(w, h), null);
  else if (!place.custom && !L.exact) {
    const want = place.width / place.height;
    const ok = Math.abs(aspect - want) / want < 0.01;
    add("shape", ok ? "pass" : "warn", ratio(place.width, place.height), ratio(w, h), null);
  }
  if (L.side) {
    const ok = Math.min(w, h) >= L.side.min && Math.max(w, h) <= L.side.max;
    add("size", ok ? "pass" : level(L.side), `each side ${L.side.min} to ${L.side.max} px`, `${w}x${h}`, L.side);
  }
  if (L.size) {
    const ok = w >= L.size.minWidth && h >= L.size.minHeight && w <= L.size.maxWidth && h <= L.size.maxHeight;
    add("size", ok ? "pass" : level(L.size), `${L.size.minWidth}x${L.size.minHeight} to ${L.size.maxWidth}x${L.size.maxHeight}`, `${w}x${h}`, L.size);
  }
  if (L.pixels) {
    const [short, long] = [Math.min(w, h), Math.max(w, h)];
    const ok = short >= (L.pixels.shortMin || 0) && short <= (L.pixels.shortMax || Infinity) && long <= (L.pixels.longMax || Infinity);
    add("size", ok ? "pass" : level(L.pixels), L.pixels.what, `${w}x${h}`, L.pixels);
  }
  if (L.exact) {
    const right = w === place.width && h === place.height;
    const { sizes: older = [], of } = L.exact.older || {};
    const old = !right && older.some(([ow, oh]) => ow === w && oh === h);
    add("size", right ? "pass" : old ? "warn" : level(L.exact), sizeWords(L.exact.sizes), `${w}x${h}${old ? `, taken for ${of} alone` : ""}`, L.exact);
  }
  if (L.width) add("width", w <= L.width.max ? "pass" : level(L.width), `${L.width.max} px at most`, `${w} px`, L.width);
  if (place.custom) {
    if (place.width) add("size", w === place.width && h === place.height ? "pass" : "warn", `${place.width}x${place.height}`, `${w}x${h}`, null);
  } else if (place.whole) add("size", "info", "", `${w}x${h}`, null);
  else if (!L.side && !L.size && !L.width && !L.pixels && !L.exact) add("size", w >= place.width * 0.66 || h >= place.height * 0.66 ? "pass" : "warn", `about ${place.width}x${place.height}`, `${w}x${h}`, null);
  if (v.sar !== "1:1") add("square pixels", "warn", "1:1", v.sar, null);
  if (v.rotation) add("rotation", "warn", "none: the picture stored upright", `${v.rotation} degrees in the metadata`, null);

  // Frame rate.
  const fps = Math.round(v.fps * 1000) / 1000;
  if (L.fps) {
    const { min = 0, max } = L.fps;
    // One frame more than the most comes of how times are rounded.
    const bursts = L.fps.steady && v.fastest > max + 1;
    add("frame rate", !bursts && fps >= min - 0.01 && fps <= max + 0.01 ? "pass" : level(L.fps), min ? `${min} to ${max} fps` : `${max} fps at most`, bursts ? `${fps} fps${v.variable ? " on average," : ", but"} ${v.fastest} frames in its fastest second` : `${fps} fps`, L.fps);
  }
  else add("frame rate", fps <= 60.01 ? "pass" : "warn", "60 fps at most", `${fps} fps`, null);
  if (v.variable) add("steady frame rate", "warn", "one frame rate throughout", `${Math.round(v.baseFps * 100) / 100} at most, ${fps} on average`, null);

  // Length and file size.
  const d = i.duration;
  if (L.seconds) {
    const ok = (L.seconds.min === undefined || d >= L.seconds.min) && (L.seconds.max === undefined || d <= L.seconds.max);
    const want = L.seconds.min !== undefined && L.seconds.max !== undefined ? `${L.seconds.min} to ${L.seconds.max} s` : L.seconds.max !== undefined ? `${L.seconds.max} s at most` : `${L.seconds.min} s at least`;
    // One a thousandth off, or less, is not told as the very length it misses.
    const missed = !ok && [L.seconds.min, L.seconds.max].some((limit) => limit !== undefined && secs(limit) === secs(d));
    add("length", ok ? "pass" : level(L.seconds, L.seconds.max !== undefined && d > L.seconds.max), want, missed ? `${Number(d.toFixed(6))} s` : secs(d), L.seconds);
  } else add("length", "info", "", secs(d), null);
  if (L.bytes) {
    const ok = (L.bytes.min === undefined || i.bytes >= L.bytes.min) && (L.bytes.max === undefined || i.bytes <= L.bytes.max);
    const limit = (n) => (n >= 1e9 ? `${Math.round(n / 1e7) / 100} GB` : n >= 5e5 ? `${Math.round(n / 1e4) / 100} MB` : `${Math.round(n / 10) / 100} KB`);
    const want = L.bytes.min !== undefined ? `${limit(L.bytes.min)} to ${limit(L.bytes.max)}` : `${limit(L.bytes.max)} at most`;
    add("file size", ok ? "pass" : level(L.bytes), want, size(i.bytes), L.bytes);
  } else add("file size", "info", "", size(i.bytes), null);

  // Codecs and layout.
  // Of ProRes a place that takes it takes 422 HQ alone, which has colors, a bit
  // rate and a sound (PCM) of its own.
  const vc = L.videoCodec || { allowed: ["h264"] };
  const master = v.codec === "prores" && vc.allowed.includes("prores");
  add("video codec", vc.allowed.includes(v.codec) && (!master || v.profile === "HQ") ? "pass" : L.videoCodec ? level(vc) : "warn", vc.allowed.map((c) => CODECS[c] || c.toUpperCase()).join(" or "), `${v.codec || "unknown"}${master && v.profile !== "HQ" ? ` ${v.profile || "of another kind"}` : ""}`, L.videoCodec);
  // High is the most a place that names it takes: High 10 and High 4:2:2 are
  // over it, and refused, while a higher level is a warning. A level ffprobe
  // cannot tell is under 0.
  if (L.level && v.codec === "h264") add("profile and level", /^High ./.test(v.profile) ? "fail" : v.level <= L.level.max ? "pass" : level(L.level), `${L.level.highest} ${levelText(L.level.max)} at most`, [v.profile || "unknown", v.level > 0 ? levelText(v.level) : ""].filter(Boolean).join(" "), L.level);
  const pf = L.pixFmt || { allowed: ["yuv420p", "yuvj420p"] };
  if (!master) add("chroma", pf.allowed.includes(v.pixFmt) ? "pass" : L.pixFmt ? level(pf) : "warn", "4:2:0 (yuv420p)", v.pixFmt || "unknown", L.pixFmt);
  if (v.fieldOrder && !/^(progressive|unknown)$/.test(v.fieldOrder)) add("progressive", L.progressive ? level(L.progressive) : "warn", "progressive", `interlaced (${v.fieldOrder})`, L.progressive);
  if (L.videoBitrate && !master) {
    const bits = v.bitRate || Math.max(0, i.bitRate - (i.audio ? i.audio.bitRate : 0));
    add("video bit rate", bits <= L.videoBitrate.max ? "pass" : level(L.videoBitrate), `${L.videoBitrate.max / 1e6} Mb/s at most`, `${(bits / 1e6).toFixed(1)} Mb/s`, L.videoBitrate);
  }
  // An app store opens the file itself and shows a version of its own, so its page
  // asks for no order of the boxes and nothing of edit lists, which a file out of
  // an editor of Apple's has.
  const asIs = Boolean(place.preview);
  if (!lay) add("MP4 layout", "warn", "boxes that can be read", "could not be read, so the index and edit lists were not checked", null);
  if (lay && lay.faststart !== null && !asIs) add("index first", lay.faststart ? "pass" : L.faststart ? level(L.faststart) : "warn", "moov before mdat (fast start)", lay.faststart ? "moov first" : "mdat first", L.faststart);
  if (lay && !asIs) add("edit lists", lay.shiftingEdits ? (L.editList ? level(L.editList) : "warn") : "pass", "none that skip or delay", lay.shiftingEdits ? `${lay.shiftingEdits} track${lay.shiftingEdits > 1 ? "s" : ""} with one` : lay.editLists ? "only ones that play the whole track" : "none", L.editList);

  // Sound.
  const a = i.audio;
  if (!a || info.emptySound) add("sound", L.sound ? level(L.sound) : "info", L.sound ? "a sound track, which may be silent" : "", a ? "a sound track that holds nothing" : "no sound track", L.sound);
  else {
    const ac = L.audioCodec || { allowed: ["aac"] };
    // Of a place that says how many sound tracks it takes every one is held to its
    // rules, of any other the first, which a player plays.
    const tracks = L.channels && L.channels.equals ? i.sounds : [a];
    const right = (codec) => ac.allowed.includes(codec) || (master && /^pcm_[sf](16|24|32)/.test(codec));
    add("audio codec", tracks.every((t) => right(t.codec)) ? "pass" : L.audioCodec ? level(ac) : "warn", [...ac.allowed.map((c) => c.toUpperCase()), ...(master ? ["PCM of 16, 24 or 32 bits"] : [])].join(" or "), names([...new Set(tracks.map((t) => t.codec || "unknown"))]), L.audioCodec);
    if (L.sampleRate && L.sampleRate.allowed) add("sample rate", tracks.every((t) => L.sampleRate.allowed.includes(t.sampleRate)) ? "pass" : level(L.sampleRate), `${L.sampleRate.allowed.map((n) => n / 1000).join(" or ")} kHz`, `${names([...new Set(tracks.map((t) => t.sampleRate / 1000))])} kHz`, L.sampleRate);
    else if (L.sampleRate && L.sampleRate.max) add("sample rate", a.sampleRate <= L.sampleRate.max ? "pass" : level(L.sampleRate), `${L.sampleRate.max / 1000} kHz at most`, `${a.sampleRate / 1000} kHz`, L.sampleRate);
    else add("sample rate", a.sampleRate === 48000 ? "pass" : "warn", "48 kHz", `${a.sampleRate / 1000} kHz`, L.sampleRate || null);
    // Stereo is one track of two channels, or two of one each.
    if (L.channels && L.channels.equals) {
      const each = tracks.map((t) => t.channels);
      const stereo = (each.length === 1 && each[0] === 2) || (each.length === 2 && each.every((n) => n === 1));
      const one = each.length === 1;
      add("channels", stereo ? "pass" : level(L.channels), "1 track in stereo or 2 in mono", `${each.length} track${one ? "" : "s"}, of ${names(each)} channel${one && each[0] === 1 ? "" : "s"}`, L.channels);
      const off = tracks.flatMap((t, n) => (t.on === false ? [n + 1] : []));
      if (off.length) add("sound tracks on", "warn", "every one", `track${off.length > 1 ? "s" : ""} ${names(off)} ${off.length > 1 ? "are" : "is"} switched off`, L.channels);
    }
    else if (L.channels) add("channels", a.channels <= L.channels.max ? "pass" : level(L.channels), `${L.channels.max} at most`, `${a.channels}`, L.channels);
    // A player gives several tracks together. A place that says nothing of them may
    // take the first alone, and a voice on another is gone there.
    const together = hearing(i).length;
    if (together > 1 && !(L.channels && L.channels.equals)) add("sound tracks", "warn", "one", `${together} that play together, of which a place may take the first alone`, null);
  }
  return rows;
}

// The sides of a safe area a caption's box reaches past, both in shares of
// the frame.
function sidesPast(box, safe) {
  const sides = [];
  if (box.y < safe.top - 0.002) sides.push("top");
  if (box.y + box.h > 1 - safe.bottom + 0.002) sides.push("bottom");
  if (box.x < safe.left - 0.002) sides.push("left");
  if (box.x + box.w > 1 - safe.right + 0.002) sides.push("right");
  return sides;
}

// Captions against a place's safe area: each cue's box, from an ASS file,
// in shares of the frame, for a file `frame` = { width, height } in size.
function checkCaptions(captions, place, duration, frame = null) {
  const rows = [];
  const late = captions.cues.filter((c) => c.start >= duration - 0.01);
  const over = captions.cues.filter((c) => c.end > duration + 0.05 && c.start < duration);
  if (late.length || over.length) rows.push({ name: "captions in time", status: "warn", expected: `every caption inside the file's ${secs(duration)}`, found: `${late.length ? `${late.length} start after the end` : ""}${late.length && over.length ? ", " : ""}${over.length ? `${over.length} run past it` : ""}`, source: null });
  else rows.push({ name: "captions in time", status: "pass", expected: `every caption inside the file's ${secs(duration)}`, found: `${captions.cues.length} caption${captions.cues.length === 1 ? "" : "s"}`, source: null });
  const safe = safeAreaFor(place);
  if (!safe) return { rows, outside: [] };
  if (!captions.placed) {
    rows.push({ name: "captions in the safe area", status: "info", expected: "", found: `${captions.kind === "srt" ? "an SRT" : "a WebVTT"} file does not say where its text sits; give the ASS file to check it`, source: null });
    return { rows, outside: [] };
  }
  // A box as wide as a wide font makes it, and one as a narrow font does. A
  // caption both of whose boxes leave the area at a side is in that margin,
  // and one with one of them outside may be: a wide font's words can also
  // take two rows inside the area where a narrow font's stand in one past it.
  const boxes = (letters) => (frame ? boxesFor(captions, frame.width, frame.height, letters) : captions.cues);
  const narrow = boxes(SLIMMEST);
  const outside = [];
  boxes().forEach((c, i) => {
    if (c.start >= duration) return;
    const wide = sidesPast(c.box, safe);
    const slim = sidesPast(narrow[i].box, safe);
    const both = wide.filter((side) => slim.includes(side));
    const sides = both.length ? both : [...new Set([...wide, ...slim])];
    if (sides.length) outside.push({ start: c.start, end: c.end, text: c.text, sides, sure: both.length > 0 });
  });
  const share = (part) => `${Math.round(part * 100)}%`;
  const area = `clear of the top ${share(safe.top)}, bottom ${share(safe.bottom)}${safe.left === safe.right ? ` and sides ${share(safe.left)}` : `, left ${share(safe.left)} and right ${share(safe.right)}`}${safe.standIn ? ` (Meta's margins for Reels, standing in: ${place.label} publishes none)` : ""}`;
  const all = captions.cues.length;
  const [there, perhaps] = [true, false].map((sure) => outside.filter((o) => o.sure === sure));
  const margins = (list) => `the ${[...new Set(list.flatMap((o) => o.sides))].join(", ")} margin`;
  const found = there.length
    ? `${there.length} of ${all} reach into ${margins(there)}, by an estimate from the ASS styles${perhaps.length ? `, and ${perhaps.length} more may reach into ${margins(perhaps)}` : ""}`
    : perhaps.length
      ? `${perhaps.length} of ${all} may reach into ${margins(perhaps)}, by an estimate from the ASS styles: a frame of the file shows whether`
      : `all ${all}, by an estimate from the ASS styles`;
  rows.push({ name: "captions in the safe area", status: there.length ? "fail" : perhaps.length ? "warn" : "pass", expected: area, found, source: safe.source });
  return { rows, outside };
}

// The places a lone file is checked against when --for is not given: those
// of --for all whose shape it has. A shop's limits, as a listing's 5 to 15
// seconds, are asked for by its name.
function placesForShape(w, h) {
  return SOCIAL.filter((name) => {
    const p = PLACES[name];
    return Math.abs(w / h - p.width / p.height) / (p.width / p.height) < 0.01;
  }).map(placeFor);
}

// Where a check's reports go: `out` when given; for a reframekit folder
// or its formats.json, that folder; for one MP4, a folder of its own next
// to it, reframekit-check-<name>, so the reports never land among the
// files around it. When that folder holds the check of another file of
// the same name (clip.mov after clip.mp4), reframekit-check-<name>-2 and
// on.
function reportFolder(target, out) {
  if (out) return path.resolve(out);
  const folder = fs.statSync(target).isDirectory();
  if (folder) return path.resolve(target);
  if (/formats\.json$/i.test(target)) return path.resolve(path.dirname(target));
  const base = path.resolve(path.dirname(target), `reframekit-check-${slug(target)}`);
  for (let n = 1; n <= 50; n++) {
    const dir = n === 1 ? base : `${base}-${n}`;
    const before = readJson(path.join(dir, "check.json"));
    if (!marked(before) || checkOf(before, dir, target)) return dir;
  }
  throw new Error(`${base} and the 49 folders after it hold checks of other files named like ${cut(path.basename(target))}. Give --out a folder for this one.`);
}

// Why a check of `target` may not write in `dir`, when the check.json
// there is reframekit's and of another file; else null. `out` is the
// folder as given with --out.
function otherCheck(dir, target, out = null) {
  const earlier = readJson(path.join(dir, "check.json"));
  if (!marked(earlier) || checkOf(earlier, dir, target)) return null;
  const shown = (file) => path.relative(process.cwd(), file) || file;
  const known = typeof earlier.checked === "string";
  const at = known ? path.resolve(real(dir), earlier.checked) : String((Array.isArray(earlier.results) && earlier.results[0] && earlier.results[0].file) || "another file");
  const [was, now] = apart({ name: known ? fromHere(at) || at : at, at }, { name: shown(path.resolve(target)), at: real(target) });
  return `${out || shown(dir)} holds the check of ${was}, not of ${now}. Give --out another folder.`;
}

// Whether a check.json reframekit wrote in `dir` is of `target`: by where
// that file is from the folder, or for a check that left that out, by its
// name.
function checkOf(report, dir, target) {
  if (typeof report.checked === "string") return report.checked === pathFrom(dir, target);
  const files = Array.isArray(report.results) ? report.results.map((r) => r && r.file) : [];
  return files.every((f) => f === path.basename(target));
}

// The report in `dir` a check would replace that reframekit did not
// write, CHECK.md or check.json, as the refusal names it, or null: either
// is reframekit's only when check.json says so, and CHECK.md only as the
// check.json there says it was written. A check.json that is a link is not
// read, so it is the one named, not the CHECK.md beside it. `shown` names
// the folder as it was given, or as found next to the file given.
function theirReport(dir, shown = dir) {
  const at = (name) => path.join(dir, name);
  const stat = (name) => {
    try {
      return fs.lstatSync(at(name));
    } catch {
      return null;
    }
  };
  const before = stat("check.json") && stat("check.json").isFile() ? readJson(at("check.json")) : null;
  const ours = { "check.json": marked(before), "CHECK.md": marked(before) && Boolean(stat("CHECK.md")) && stat("CHECK.md").isFile() && reportWritten(dir, before) };
  const name = ["CHECK.md", "check.json"].find((n) => stat(n) && !ours[n]);
  if (!name) return null;
  const link = ["check.json", name].find((n) => isLink(at(n)));
  return `${path.join(shown, link || name)} is ${link ? LINK : "not a report reframekit wrote"}, and the check would replace it. Move it, or give --out another folder.`;
}

// Why a check may not write in the folder `shown` now, as a link could lead its
// reports elsewhere or it is no longer the folder it was, by the way there
// (`way`, folder.js wayTo()), or null. With `made` false the check has made
// nothing there yet, and a folder above it that is gone is made anew.
function wrongWay(shown, way, made = true) {
  const why = way.wrong({ made });
  return why && `Cannot write the check to ${shown}: ${why}`;
}

// Before anything is measured, reading only: where a check of `target`
// writes its reports (`dir`, and `shown`, the folder as given or as found
// next to the file given, as the summary names it), and why it may not,
// or null (`refused`), so that the check and its dry run stop on the same
// things. `way` is the way to that folder, held from here on. `out` is the
// folder given with --out.
function checkPlan(target, out = null) {
  const there = fs.existsSync(target);
  const folder = there && fs.statSync(target).isDirectory();
  const formats = folder ? path.join(target, "formats.json") : /formats\.json$/i.test(target) ? target : null;
  // A folder a killed run left with some of its own files among those of the
  // run before it, whose formats.json speaks for neither set, and whose files
  // the next run there puts back: one that holds the file to check, and one
  // the reports would go to.
  for (const at of [folder ? target : path.dirname(target), ...(out ? [out] : [])]) {
    const half = halfChanged(path.resolve(at));
    if (half) return { dir: null, formats, refused: half === "moving" ? `A reframekit run is moving its files into ${at}, or was killed as it did. Check it in a minute, once that run is over.` : `A reframekit run was killed while its files moved into ${at} and left it half changed. Run reframekit there again first: it puts the folder back as it was before that run.` };
  }
  if (!there) return { dir: null, formats: null, refused: `Cannot read ${target}: no such file` };
  // A folder whose formats.json no system opens, as its whole path passes
  // PATH_MOST, is said to be so, where 0.2.0 said it held none.
  const listing = folder ? pathSize(path.resolve(formats)) : 0;
  if (listing > PATH_MOST) return { dir: null, formats, refused: `Cannot read the formats.json in ${target}: it would be ${listing} bytes as a whole path, longer than the ${PATH_MOST} bytes a path may have. Move the folder to a shorter path.` };
  // One found in the folder is not read through a link (listedFiles()).
  if (folder && isLink(formats)) return { dir: null, formats, refused: `Cannot read ${formats}: ${LINKED}` };
  if (formats && !fs.existsSync(formats)) return { dir: null, formats, refused: `${target} holds no formats.json: give a reframekit folder or an MP4` };
  let dir;
  try {
    dir = reportFolder(target, out);
  } catch (err) {
    return { dir: null, formats, refused: err.message };
  }
  const shown = out || (folder ? target : formats ? path.dirname(target) : path.join(path.dirname(target), path.basename(dir)));
  // The reports, written under passing names first (writeReports()), whose
  // whole paths would pass PATH_MOST, where 0.2.0's dry run said the check
  // would write them and the check failed as it did.
  const reports = pathSize(dir) + REPORT_ROOM;
  if (reports > PATH_MOST) return { dir, shown, formats, refused: `Cannot write the check to ${shown}: its reports would be up to ${reports} bytes as whole paths, longer than the ${PATH_MOST} bytes a path may have; give --out a folder of a shorter path` };
  const way = wayTo(shown, [target]);
  // A camera card or a share that takes no files is told so.
  const why = unwritable(dir);
  if (why) return { dir, shown, formats, refused: `Cannot write the check to ${shown}: ${why}; give --out a folder that takes files` };
  const wrong = wrongWay(shown, way);
  if (wrong) return { dir, shown, formats, refused: wrong };
  // A folder that holds the check of another file is never written over,
  // as with --out a folder of another video's run is not: the check of
  // clip.mov stops instead of replacing that of clip.mp4.
  return { dir, shown, formats, way, refused: otherCheck(dir, formats || target, out) || theirReport(dir, shown) };
}

// Writes the reports in `dir`: check.json, which says reframekit wrote it,
// the file it checked (where it is from the folder) and the size and hash
// of the CHECK.md written with it, and CHECK.md. Either is replaced only
// when the one there is reframekit's; any other file of those names stops
// the check before it writes. Both reports are written under passing
// names first and only then renamed over the old ones, which replaces a
// link of that name rather than the file it points at: a disk that fills
// up while they are written leaves neither, nor the folders the check
// made for them, while they are empty. The folder is held open once it is
// there, each step is one in that very folder, and none is made where the way
// there leads elsewhere by then (`way`, folder.js wayTo()). Returns what
// check.json holds.
function writeReports(dir, report, md, target, shown, way) {
  const hash = crypto.createHash("sha256").update(md).digest("hex").slice(0, 16);
  const json = { ...report, checked: pathFrom(dir, target), written: { "CHECK.md": Buffer.byteLength(md) }, hashes: { "CHECK.md": hash } };
  // check.json through toJson(), as every JSON the kit writes: a place, a
  // file or a label a checked folder's formats.json gives, and a caption's
  // text, keep no character that acts on a terminal (ESCAPE-RULE).
  const reports = { "CHECK.md": md, "check.json": toJson(json, 2) + "\n" };
  // Looked at again before each step, as the files were measured since.
  const sure = (yet = true) => {
    const wrong = wrongWay(shown, way, yet);
    if (wrong) throw new Error(wrong);
  };
  let home = null;
  const inside = (name) => {
    sure();
    return path.join(into(home, dir, shown), name);
  };
  const made = [];
  const passing = [];
  try {
    sure(false);
    way = makeMissing(dir, way, made);
    home = holdFolder(dir, shown);
    const theirs = theirReport(inside(""), shown);
    if (theirs) throw new Error(theirs);
    for (const [name, text] of Object.entries(reports)) {
      const file = `.${name}-${crypto.randomBytes(4).toString("hex")}`;
      // Noted once it is made, before the write, which can fail after.
      const fd = fs.openSync(inside(file), "wx");
      passing.push([file, name]);
      try {
        fs.writeFileSync(fd, text);
      } finally {
        fs.closeSync(fd);
      }
    }
    for (const [file, name] of passing) fs.renameSync(inside(file), inside(name));
  } catch (err) {
    const wrong = wrongWay(shown, way);
    for (const [file] of passing) {
      try {
        fs.rmSync(path.join(through(home, dir, shown), file), { force: true });
      } catch {
        // It cannot go, or something else has the folder's name now: what
        // stopped the check is what it says.
      }
    }
    removeMade(made);
    // The way there where that leads elsewhere by now, else what the system
    // refused, by the folder's name.
    if (wrong) throw new Error(wrong);
    if (home) err.message = err.message.split(reach(home, dir) + path.sep).join(dir + path.sep);
    throw err;
  } finally {
    if (home) letGo(home);
  }
  return json;
}

// Whether a file of a part of a video is as long as the part, or shorter, as
// one cut to its place's length: a longer one was made of something else. The
// part's last frame is whole in it, and a block of its sound can end after it.
function partRow(part, info) {
  const lasts = part.to - part.from;
  const over = Math.max(0.05, 2 / (info.video.fps > 0 ? info.video.fps : 30));
  return { name: "length of the part", status: info.duration > lasts + over ? "fail" : "pass", expected: `${secs(lasts)} at most, ${partWords(part)}`, found: secs(info.duration), source: null };
}

// The place a checked folder's formats.json gives a file: one of PLACES,
// or a size as WxH, read as --for reads it (parsePlaces()), as a run reads
// the places of the files it keeps (reframe.js keptEntry()), with that
// size; any other is checked with no size asked for, by its name and its
// label as formats.json gives them, cut as a refusal cuts a value, which the
// reports write escaped, or as no place where it gives no name. No width or
// height formats.json gives is taken: they stood in CHECK.md's table as they
// were, line breaks and links and all.
function listedPlace(name, label) {
  if (typeof name === "string" && Object.hasOwn(PLACES, name)) return placeFor(name);
  if (typeof name === "string" && /^\d{2,5}x\d{2,5}$/.test(name)) {
    try {
      return parsePlaces(name)[0];
    } catch {
      // A size reframekit does not make, checked as any other name.
    }
  }
  const given = (text) => (typeof text === "string" && text ? cut(text) : null);
  return { name: given(name) || "none", label: given(label) || given(name) || "no place", width: null, height: null, limits: {}, custom: true };
}

// The files a formats.json lists, each with the place to check it for, and the
// part of the video they are of or null ([{ file, place, part }]), only those
// of `places` when given, or why they cannot be read. Reads no video, so the
// dry run stops where the check would. `given` is whether formats.json was given
// itself, whose link is followed, as the person's own; one found in the folder
// given is not.
function listedFiles(formats, places = null, given = false) {
  let raw;
  let text;
  try {
    // As a regular file, opened without waiting, so a named pipe put there
    // as formats.json holds no check.
    text = readText(formats, { follow: given });
  } catch (err) {
    throw new Error(`Cannot read ${formats}: ${err.code === "ENOENT" || err.code === "ENOTDIR" ? "no such file" : ["EISDIR", "ENOTFILE", "EFBIG", "ELINK"].includes(err.code) ? err.message : WHY[err.code] || err.message}`);
  }
  // Where it breaks, and none of what it holds (kit lessons 3.25).
  try {
    raw = parsed(text);
  } catch {
    throw new Error(`${formats} is not reframekit's formats.json: ${whereItBreaks(text)}`);
  }
  if (!raw || !Array.isArray(raw.files)) throw new Error(`${formats} is not reframekit's formats.json`);
  const base = path.dirname(formats);
  const files = [];
  // The part of a video the files are of, where they are of one (part.js).
  const { from, to } = raw;
  const part = Number.isFinite(from) && Number.isFinite(to) && from >= 0 && to > from ? { from, to } : null;
  for (const [i, f] of raw.files.entries()) {
    // A file's name only, so a formats.json names files in its own folder
    // and no other.
    if (!f || typeof f.file !== "string" || !f.file) throw new Error(`${formats}: file ${i + 1} has no file name`);
    if (places && !places.some((p) => p.name === f.place)) continue;
    const place = places ? places.find((p) => p.name === f.place) : listedPlace(f.place, f.label);
    // A file made under a size asked for is held to that size.
    files.push({ file: path.join(base, path.basename(f.file)), place: askedMb(f.mb) ? heldTo(place, f.mb) : place, part, twoPass: f.twoPass });
  }
  if (!files.length) throw new Error(`${formats} lists no file for ${places ? places.map((p) => p.name).join(", ") : "any place"}`);
  return files;
}

// A GIF for a README is read by gifInfo() and not measured besides: ffprobe 4.4
// finds no packet in one without a picture.
const lengthOf = async (info, name, places) => (info.formatName === "gif" && places.every((place) => place.gif) ? info : measureLength(info, name));

// The check command: a reframekit folder (or its formats.json), or one
// MP4. Writes CHECK.md and check.json. Returns what check.json holds, with
// the folder (`dir`, and `shown` as it was given). A file that does not
// state its length is measured (measureLength()). ffprobe reads each file
// in a run that spawnSync makes, so a signal that comes meanwhile is
// heard before the next file and before the reports are written (turn()),
// and the check then ends by it, having written nothing. An ffprobe that
// the same signal stopped, as when a whole process group is stopped,
// stops the check too: it says nothing of the file it read. One that
// crashed on a file, or that the system killed as it read one, as when
// memory runs out, fails that file's row (ffmpeg.js probe()).
const checkFormats = (target, options = {}) => withGiven(() => checked(target, options));
async function checked(target, { places = null, captions = null, out = null, version = "" }) {
  let files = [];
  let base;
  // Where the reports go, and that they can go there, before anything is
  // measured.
  const { dir, shown, formats, way, refused } = checkPlan(target, out);
  if (refused) throw new Error(refused);
  const cannot = (why) => new Error(`Cannot write the check to ${shown}: ${why}; give --out a folder that takes files`);
  // What a file is, with its length measured where it states none, for a place
  // that asks for a sound track whether each holds anything, and for one that
  // takes a steady rate the frames of the video's fastest second: a clip at 60
  // frames a second behind one at 30 has the base rate of the first.
  const read = async (info, name, asked) => {
    const measured = await lengthOf(info, name, asked);
    const limits = asked.map((place) => place.limits || {});
    if (limits.some((L) => L.sound)) for (const audio of measured.sounds) if (!(await soundThere({ ...measured, audio }, name))) measured.emptySound = true;
    if (measured.video && limits.some((L) => L.fps && L.fps.steady)) {
      const { times } = await packetTimes(measured, name);
      if (times) measured.video.fastest = fastestSecond(times);
    }
    return measured;
  };
  if (formats) {
    base = path.dirname(formats);
    files = listedFiles(formats, places, formats === target);
  } else {
    base = path.dirname(target);
    // An absolute path, so ffprobe never reads take:2.mp4 as a protocol.
    const info = await lengthOf(probe(path.resolve(target), target, null, true), target, places || []);
    if (!info.video) throw new Error(`${target} has no video stream`);
    const list = places || (info.formatName === "gif" ? [placeFor("readme")] : placesForShape(info.video.displayWidth, info.video.displayHeight));
    if (!list.length) files.push({ file: target, place: { name: "general", label: "General", width: info.video.displayWidth, height: info.video.displayHeight, limits: {}, custom: true } });
    for (const place of list) files.push({ file: target, place });
  }
  const cap = captions ? readCaptions(captions) : null;
  const results = [];
  const infos = new Map();
  // A file of the folder that is not there, or that ffprobe cannot read
  // (cut short by a copy that stopped, say), fails its row, and the other
  // files are measured all the same.
  const named = (file) => cut(path.relative(base, file) || path.basename(file), NAME_MOST);
  const unread = (file, place, found) => results.push({ file: named(file), place: place.name, label: place.label, pass: false, checks: [{ name: "file", status: "fail", expected: "the file", found, source: null }], outside: [] });
  // One a formats.json lists is read as the folder's own file, held open
  // from the first look to the last and not through a link (media.js
  // hold()): formats.json, which can come from someone else, only names it,
  // and a link of such a name had the size, the length, the sound and the
  // bytes of the file it led to, anywhere on the disk, in CHECK.md.
  for (const { file, place, part, twoPass = null } of files) {
    await turn();
    if (!infos.has(file)) {
      let held = null;
      try {
        held = formats ? hold(file) : null;
        const of = files.filter((f) => f.file === file).map((f) => f.place);
        const at = held ? held.fd : file;
        infos.set(file, { info: await read(probe(path.resolve(file), file, held, !formats), file, of), layout: layoutOf(at), gif: of.some((place) => place.gif) ? gifInfo(at) : undefined });
      } catch (err) {
        if (!err.why) throw err;
        infos.set(file, { why: err.why });
      } finally {
        if (held) held.close();
      }
    }
    const { info, layout, gif, why } = infos.get(file);
    if (why) {
      const size = pathSize(path.resolve(file));
      unread(file, place, size > PATH_MOST ? `not to be read, as its whole path is ${size} bytes, longer than the ${PATH_MOST} a path may have` : why === "no such file" ? "missing" : `cannot be read: ${why}`);
      continue;
    }
    const checks = checkFile(file, place, { info, layout, gif });
    if (info.video) checks.push(...bitsRows({ twoPass, width: info.video.displayWidth, height: info.video.displayHeight }));
    // A GIF's last picture stands on, and its still stretches can be shorter.
    if (part && info.video && !place.gif) checks.push(partRow(part, info));
    let outside = [];
    if (cap) {
      const c = checkCaptions(cap, place, info.duration, info.video ? { width: info.video.displayWidth, height: info.video.displayHeight } : null);
      checks.push(...c.rows);
      outside = c.outside;
    }
    results.push({ file: named(file), place: place.name, label: place.label, pass: !checks.some((c) => c.status === "fail"), checks, outside });
  }
  const pass = results.every((r) => r.pass);
  const used = [...new Set(results.flatMap((r) => r.checks.map((c) => c.source)).filter((k) => typeof k === "string" && Object.hasOwn(SOURCES, k)))];
  const report = { reframekit: version, pass, captions: captions ? path.basename(captions) : null, results, sources: Object.fromEntries(used.map((k) => [k, SOURCES[k]])) };
  await turn();
  // The one file given, which was read by its name each time.
  if (!formats) sameGiven(target);
  let written;
  try {
    written = writeReports(dir, report, checkMarkdown(report), formats || target, shown, way);
  } catch (err) {
    if (err.code === "TAKEN") throw new Error(`Cannot write the check to ${shown}: ${err.message}`);
    throw Object.hasOwn(WHY, err.code || "") ? cannot(WHY[err.code]) : err;
  }
  return { ...written, dir, shown };
}

function checkMarkdown(r) {
  const lines = [];
  const failed = r.results.filter((x) => !x.pass);
  // The video itself goes to no place whose limits or pages could be named.
  const entire = r.results.length > 0 && r.results.every((x) => x.place === "whole");
  const heading = (x) => (entire ? md(x.file) : `${md(x.file)} for ${md(x.label)}`);
  // The files and the places a folder's formats.json names, as Markdown on
  // one line (kit lessons 3.18).
  lines.push(`# ${r.pass ? "PASS" : `FAIL (${failed.map(heading).join(", ")})`}`, "");
  // Captions are measured against a safe area only where the place has
  // one and the file says where its text sits (an ASS file); else only
  // their timing is checked.
  const placed = r.results.some((x) => x.checks.some((c) => c.name === "captions in the safe area" && c.status !== "info"));
  // The captions file as it was given, which can hold Markdown, on one
  // line (kit lessons 3.18).
  const captions = !r.captions ? "" : placed ? `, and ${md(r.captions)} for its timing and, for each 9:16 place, against its safe area` : `, and the timing of ${md(r.captions)}`;
  const silent = r.results.length > 0 && r.results.every((x) => x.place === "readme");
  lines.push(`${entire ? `The file was measured as an MP4 that browsers, phones and computers play, under the size its run was asked for where there was one${captions}` : `Each file was measured against its place's limits, as the pages named here state them${captions}`}.${silent ? "" : " Loudness, black, still and silent stretches are not checked here: launch-film's check measures them."}`, "");
  for (const x of r.results) {
    const warned = x.checks.filter((c) => c.status === "warn").length;
    lines.push(`## ${heading(x)}: ${x.pass ? `pass${warned ? ` with ${warned} warning${warned > 1 ? "s" : ""}` : ""}` : "fail"}`, "");
    lines.push("| Check | Result | Asked for | Found | Source |", "| --- | --- | --- | --- | --- |");
    for (const c of x.checks) lines.push(`| ${c.name} | ${c.status} | ${c.expected || ""} | ${md(c.found)} | ${c.source && Object.hasOwn(SOURCES, c.source) ? `[${SOURCES[c.source].name}](${SOURCES[c.source].url})` : ""} |`);
    if (x.outside.length) {
      lines.push("", "Captions outside the safe area:", "");
      // A caption's text as Markdown on one line, cut after 80 characters
      // by code points, so it splits no emoji and adds no line, link,
      // comment or code of its own to CHECK.md (kit lessons 3.18).
      for (const o of x.outside.slice(0, 20)) lines.push(`- ${secs(o.start)} to ${secs(o.end)}, ${o.sure ? "" : "perhaps "}into the ${o.sides.join(" and ")} margin: ${md(cut(o.text, 80))}`);
      if (x.outside.length > 20) lines.push(`- and ${x.outside.length - 20} more`);
    }
    lines.push("");
  }
  const sources = Object.entries(r.sources);
  if (sources.length) {
    lines.push("## Sources", "");
    for (const [key, s] of sources) lines.push(`- ${key}: [${s.title}](${s.url}), read ${s.read}.`);
    lines.push("");
  }
  if (!entire) lines.push("A place can change its limits at any time; the date says when each page was read.");
  return lines.join("\n").replace(/\n+$/, "") + "\n";
}

module.exports = { layoutOf, checkFile, bitsRows, checkCaptions, checkFormats, checkPlan, listedFiles, placesForShape, reportFolder, otherCheck };
