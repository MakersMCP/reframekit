"use strict";

// The whole run: read the video, find its shots and where things move,
// plan a window per shot and shape, draw the sheet, render each place's
// file with its cover, check them, and write the reports.
//
// Everything is put together in a hidden folder and moved into the output
// folder only when the run succeeds (folder.js), so a failed run leaves
// the folder as it was.

const fs = require("node:fs");
const path = require("node:path");
const { checkTools, probe, fieldsIn, measureLength, framesPast, UNSTATED, pickEncoder, stopAll, sameGiven, withGiven, unindexed, readableCopy, gapsOf, packetTimes, ratesBy, frameTimes, soundsThere, hearing, soundTo, fillsOf, soundInPart, mediaEnd, STANDS, ratesOf } = require("./ffmpeg");
const { sideWords, tracksWords, inWords, lateWords, readable } = require("./tracks");
const { analyze, BRIEF } = require("./analyze");
const { shotsOf, planWindows, coverTime, cropJson, readCrop, changes, shapesFor } = require("./plan");
const { parseCuts, timelineFor, stepsFor, readSteps, brandColor, normHex } = require("./hints");
const { outputRate, rateText, rateValue, byRate, trimFor, roomForLast, jobsFor, fitSize, encodeJob, measureLoudness, sidesOf, trackLevels, loudnessOf } = require("./render");
const { drawSheets, drawLooks, drawFollowed, sheetTitle, followedTitle } = require("./sheet");
const { fitFocus, focusShots, pagesFor, lookAt, apartWords, pagesAsJson, names } = require("./focus");
const { checkFile, bitsRows, layoutOf } = require("./check");
const { cutText } = require("./mp4");
const { hold } = require("./media");
const { formatsJson, formatsMarkdown, planMarkdown, nextParams, madeBefore, resizedText, sendableText, shortText } = require("./report");
const { parsePlaces, placeFor, heldTo, askedMb, sized, wholeSize, WHOLE_MOST, othersPreview, shapeOf, PLACES, OWNERS } = require("./places");
const { askedPart, plannedPart, partWanted, partIn, partWords, timeWords, spanOf, cropOfPart, partShown, flashNotes, onFilesClock, backAt } = require("./part");
const { slug, defaultOut, digestOf, handMade, planBehind, claim, wayTo, sweep, undoneNotes, openStage, wayIn, sure, NEW, finishStage, drop, turn, printOf, printOfBytes, readGiven, sizeOf, folded, pathFrom, fromStart, SHEET, LOOKS, WHY, LINK } = require("./folder");
const version = require("./version");
const { parsed, whereItBreaks, toJson } = require("./json");
const { escaped } = require("./text");

const r3 = (x) => Math.round(x * 1000) / 1000;
const MEDIA = /\.mp4$|-cover\.jpg$/;
// Whether a run makes a GIF, which it does alone (readme.js).
const isGif = (places) => Boolean(places) && places.length === 1 && places[0].gif;
const isWhole = (places) => Boolean(places) && places.length === 1 && places[0].whole;
// What a run makes, where that has a folder of its own (folder.js defaultOut()).
const kindOf = (places) => (isGif(places) ? "gif" : isWhole(places) ? "whole" : "");

// The windows of focus for a run (focus.js focusShots()), and the frames'
// times they went by. For a part of the video its first shot is read from the
// frame on show as it begins, or from the point of focus given before that
// (`lead`, heldFrom()).
async function focused(ask, lead) {
  const { info, name } = ask;
  const { part } = info;
  if (!part) return { ...(await focusShots(ask)), times: ask.times };
  const first = Math.min(lead ?? part.from, part.shown ?? part.from);
  const begins = first < part.from - 0.0005 ? first : null;
  if (lead === null) return { ...(await focusShots({ ...ask, begins })), times: ask.times };
  const longer = { ...info, part: { ...part, from: lead } };
  const listed = await packetTimes(longer, name);
  const times = await frameTimes(longer, name, listed);
  return { ...(await focusShots({ ...ask, info: longer, times, keyTimes: async () => listed.keys, begins })), times };
}

// The cuts to plan with: --cuts alone when given (they replace the rest);
// else launch-film's timeline, whose clips are a film's shots, as
// launch-film's own check takes them: a title that comes in or a light
// that changes inside a clip is no cut. Else easyscreenshotkit's page
// starts and the cuts found in the picture, together.
function cutsFrom({ given, timeline, steps, found, dissolves = [] }) {
  if (given) return given;
  const out = [...((timeline && timeline.cuts) || []), ...((steps && steps.cuts) || [])];
  if (timeline) return out;
  for (const c of found) if (!out.some((o) => Math.abs(o.at - c.at) < 0.3)) out.push({ at: c.at, span: 0, from: "picture" });
  // A dissolve's middle, found in the picture: the window glides through
  // it from one shot's place to the next.
  for (const c of dissolves) if (!out.some((o) => Math.abs(o.at + (o.span || 0) / 2 - c.at) < 0.6)) out.push({ at: Math.max(0, c.at - 0.2), span: 0.4, from: "dissolve" });
  return out;
}

// The cuts given with --cuts that a video of `duration` seconds takes:
// those inside it, and a note on those at or past its end, which make no
// shot. A cut at its very start is its start. None inside while some fall
// past the end are cuts of another video, or frames given as seconds, and
// the run stops before any work.
function givenCuts(cuts, duration) {
  const inside = cuts.filter((c) => c.at > 0.05 && c.at < duration - 0.05);
  const late = cuts.filter((c) => c.at >= duration - 0.05);
  if (!late.length) return { cuts: inside, note: null };
  const times = late.map((c) => `${Number(c.at.toFixed(3))} s`);
  const listed = times.length > 1 ? `${times.slice(0, -1).join(", ")} and ${times[times.length - 1]}` : times[0];
  const length = `${duration.toFixed(2)} s`;
  if (!inside.length && late.some((c) => c.at > duration)) throw new Error(`--cuts gives no cut inside the video, which is ${length} long (${listed} ${late.length === 1 ? "is" : "are"} at or past its end). Give the seconds of this video's shot changes, or frames in a JSON file with their rate, as { "fps": 30, "cuts": [96, 225] }.`);
  return { cuts: inside, note: `--cuts gave ${listed}, at or past the end of the ${length} video; ${late.length === 1 ? "it was" : "they were"} left out.` };
}

// The shapes no shot of a crop.json has a window of.
const lackedBy = (raw, shapes) => {
  const shots = raw && Array.isArray(raw.shots) ? raw.shots : [];
  return Object.fromEntries(Object.entries(shapes).filter(([key]) => !shots.some((s) => s && s.windows && typeof s.windows === "object" && s.windows[key])));
};

// The crop.json given with --crop, read once: JSON that reframekit wrote,
// and the print of the bytes read (folder.js), which the run's folder
// keeps for it, so a crop.json saved again after this read stops the move
// at the end rather than being replaced by windows it no longer holds.
// Returns { raw, print }.
function cropFile(file) {
  let bytes;
  try {
    bytes = readGiven(file);
  } catch (err) {
    throw new Error(`Cannot read ${file}: ${err.code === "ENOENT" ? "no such file" : err.code === "EISDIR" ? "it is a folder" : WHY[err.code] || err.message}`);
  }
  let raw;
  // Where it breaks, and none of what it holds (kit lessons 3.25).
  const text = bytes.toString("utf8");
  try {
    raw = parsed(text);
  } catch {
    throw new Error(`${file} is not JSON: ${whereItBreaks(text)}`);
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || !("reframekit" in raw)) throw new Error(`${file} is not a crop.json reframekit wrote`);
  return { raw, print: printOfBytes(bytes) };
}

// What goes behind a padded picture: a blurred copy, or a color, the
// brand's background read from --brand when the run uses it.
function padFor(options) {
  if (options.pad && options.pad !== "blur") {
    if (options.pad === "brand") {
      if (!options.brand) throw new Error("--pad brand needs --brand, an easybrandkit folder");
      const b = brandColor(options.brand);
      return { kind: "color", hex: b.hex, from: b.from };
    }
    if (options.pad === "black") return { kind: "color", hex: "#000000" };
    if (options.pad === "white") return { kind: "color", hex: "#ffffff" };
    return { kind: "color", hex: normHex(options.pad) };
  }
  if (options.brand && !options.pad) {
    const b = brandColor(options.brand);
    return { kind: "color", hex: b.hex, from: b.from };
  }
  return { kind: "blur" };
}

// The files the arguments name, read before the video, so the dry run,
// which reads no video, stops on each of them with the run's own words:
// the video itself, crop.json, steps.json, the brand kit and the cuts. So does
// a part (part.js) that ends before it begins, or that reaches out of the
// crop.json's.
// Each is read once, and what it held kept, so one given through a pipe,
// as <(...) gives it, which a second read finds empty, is what the run
// uses. Returns { crop (crop.json's contents), cropPrint (what it held),
// steps (steps.json's contents), pad, cuts, part }.
function readArguments(video, options) {
  const asked = askedPart(options);
  if (!fs.existsSync(video)) throw new Error(`Cannot read ${video}: no such file`);
  if (fs.statSync(video).isDirectory()) throw new Error(`${video} is a folder; give a video file`);
  const read = options.crop ? cropFile(options.crop) : null;
  const steps = options.steps ? readSteps(options.steps) : null;
  const pad = padFor(options);
  const cuts = options.cuts ? parseCuts(options.cuts) : null;
  return { crop: read && read.raw, cropPrint: read && read.print, steps, pad, cuts, part: partWanted(asked, read && read.raw) };
}

// A crop.json given with --crop, checked against the video before
// anything is made. A shape asked for that no shot of it has a window of
// is left to plan (`lacking`), as for a place of another shape added to
// an edited plan. For a part of what it was planned for, `raw` holds the
// windows of that part alone (part.js cropOfPart()), and `whole` what the file
// does.
function givenCrop(file, raw, info, shapes, part) {
  const within = (planned) => ({ width: info.video.displayWidth, height: info.video.displayHeight, duration: info.duration, part: planned });
  const own = plannedPart(raw);
  const planned = own.from === 0 && own.to === null ? null : { from: own.from, to: own.to ?? info.duration };
  const read = (crop, stretch) => {
    const lacking = lackedBy(crop, shapes);
    const has = Object.fromEntries(Object.entries(shapes).filter(([key]) => !Object.hasOwn(lacking, key)));
    return { file: path.resolve(file), raw: crop, whole: raw, lacking, ...readCrop(crop, { ...within(stretch), shapes: has }) };
  };
  const found = read(raw, planned);
  const { from, to } = part || { from: 0, to: info.duration };
  const all = planned || { from: 0, to: info.duration };
  if (Math.abs(from - all.from) < 0.002 && Math.abs(to - all.to) < 0.002) return found;
  // The windows of a shape this run does not take, where the file's own words
  // for the shape are those of one, else null: they stay as they were written.
  const pathsOf = (key) => {
    const s = shapes[key] || (raw.shapes && Object.hasOwn(raw.shapes, key) ? raw.shapes[key] : null);
    if (!s || !(Number(s.width) > 0 && Number(s.height) > 0)) return null;
    try {
      return readCrop(raw, { ...within(planned), shapes: { [key]: { width: Number(s.width), height: Number(s.height), places: [] } } }).shots;
    } catch {
      return null;
    }
  };
  return read(cropOfPart(raw, { from, to }, info.duration, pathsOf), part);
}

// The points of focus a part keeps (part.js), and what a note says of those it
// does not. Of the points before the part the last one can still hold where it
// begins, so that one is kept, `before` it, till its shot is known (heldFrom()).
function pointsWithin(points, part) {
  if (!points || !part) return { points, before: null, left: [] };
  const early = points.filter((p) => p.at < part.from - 0.05).sort((a, b) => a.at - b.at);
  const inside = points.filter((p) => p.at >= part.from - 0.05 && p.at < part.to);
  // One given for the frame the part begins with takes over from any before.
  const taken = inside.some((p) => p.at <= part.from + 0.05);
  const before = !taken && early.length ? early[early.length - 1] : null;
  return { points: inside, before, left: points.filter((p) => p !== before && !inside.includes(p)) };
}

// The note for the points of focus a part leaves out.
function leftOut(left, part) {
  if (!left.length) return [];
  const named = [...left].sort((a, b) => a.i - b.i).map((p) => `focus ${p.i} (at ${p.at} s)`);
  const listed = named.length > 1 ? `${named.slice(0, -1).join(", ")} and ${named[named.length - 1]}` : named[0];
  return [`${listed[0].toUpperCase()}${listed.slice(1)} ${left.length > 1 ? "were" : "was"} left out: ${left.length > 1 ? "they hold" : "it holds"} nowhere in ${partWords(part)}, whose seconds, like all of them, count from the video's own beginning.`];
}

// What the arguments come to against the video's size and length: the
// points of focus and the moments of look, the crop.json given and the cuts
// given, checked, and what a note says of them, for the part of the video the
// run is of. Returns { given, cuts, cutsNote, notes, part, focus: { points,
// before }, look }.
function fitArguments(args, info, shapes, options) {
  const v = info.video;
  fitFocus({ points: options.focus, look: options.look }, info);
  const { part, notes: partNotes } = partIn(args.part, info.duration);
  const { left, ...focus } = pointsWithin(options.focus, part);
  const look = options.look && part ? options.look.filter((t) => t >= part.from - 0.05 && t < part.to).map((t) => Math.max(t, part.from)) : options.look;
  const unseen = (options.look || []).length - (look || []).length;
  const given = args.crop ? givenCrop(options.crop, args.crop, info, shapes, part) : null;
  const { cuts, note: cutsNote } = args.cuts ? givenCuts(args.cuts, info.duration) : { cuts: null, note: null };
  // The windows of a crop.json given for shapes this run does not render
  // are kept as they are; when a run that renders them would refuse them,
  // it is said now. A shape it has no window of at all a run would plan.
  const notes = [...partNotes, ...leftOut(left, part)];
  if (unseen) notes.push(`look asks for ${unseen === 1 ? "a moment" : `${unseen} moments`} outside of ${partWords(part)}, which ${unseen === 1 ? "has" : "have"} no page. Its seconds count from the video's own beginning.`);
  if (given) {
    const other = {};
    for (const [key, s] of shapeEntries(given.raw.shapes)) {
      if (!Object.hasOwn(shapes, key) && s && Number(s.width) > 0 && Number(s.height) > 0) other[key] = { width: Number(s.width), height: Number(s.height), places: [] };
    }
    for (const key of Object.keys(lackedBy(given.raw, other))) delete other[key];
    try {
      if (Object.keys(other).length) readCrop(given.raw, { width: v.displayWidth, height: v.displayHeight, duration: info.duration, part, shapes: other });
    } catch (err) {
      notes.push(`crop.json's ${Object.keys(other).join(" and ")} windows are kept as they are, though a run that renders them would refuse them: ${err.message.replace(/^crop\.json: /, "").split(". ")[0]}.`);
    }
  }
  return { given, cuts, cutsNote, notes, part, focus, look: look && look.length ? look : null };
}

// Where the point of focus given for a moment before the part (`before`) holds
// as the part begins: the second from which the windows' reading has to begin
// for it, or null where another shot begins in between. The cuts given say so,
// or launch-film's timeline; else the picture is read back from the part,
// twice as far each time, till a cut is found or the point is reached. This is
// the one thing of a part that reads what lies before it.
async function heldFrom(before, { info, only, known, read }) {
  const { from } = info.part;
  const parted = (cuts) => cuts.some((c) => c.at > before.at + 0.05 && c.at <= from + 0.05);
  if (parted(known)) return null;
  if (only) return before.at;
  for (let end = Math.min(info.duration, from + 1), far = 20; ; far *= 2) {
    const start = Math.max(0, before.at - 1, end - far);
    const part = { from: start, to: end };
    const { cuts, dissolves } = await read({ ...info, part: partShown(part, await frameTimes({ ...info, part }), info.video.fps) });
    if (parted([...cuts, ...dissolves])) return null;
    if (start <= Math.max(0, before.at - 1)) return before.at;
    end = start + 2;
  }
}

// The rate the files run at, when it is not the video's own and --fps did
// not ask for it: a note that says why. `out` is that of most of them, or of
// every one: under the one asked for where no place of the run takes that.
const hundredth = (x) => `${Math.round(x * 100) / 100}`;
const mostTaken = (group) => {
  const { max, source } = group.places[0].limits.fps;
  return `as ${OWNERS[source]} takes ${max} fps at most`;
};
function rateNote(v, given, groups = null) {
  const own = v.baseFps || v.fps;
  const asked = rateValue(outputRate(v, given));
  const out = groups ? rateValue(groups[0].rate) : asked;
  if (Math.abs(out - asked) > 0.001 && given) return `The files run at ${hundredth(out)} fps and not at the ${hundredth(asked)} asked for, ${mostTaken(groups[0])}.`;
  if (given || v.variable || !(own > 0)) return null;
  if (Math.abs(out - own) < 0.01) return null;
  const why = Math.abs(out - asked) > 0.001 ? mostTaken(groups[0]) : own < 23 ? "as TikTok and Instagram take 23 fps at least" : own > 60.5 ? "as TikTok and Instagram take 60 fps at most" : "the common rate nearest to it";
  return `The video runs at ${hundredth(own)} fps; the files run at ${hundredth(out)}, ${why}.`;
}

// The rate the whole video's file runs at where none is asked for: the video's own,
// as no place holds it to a common one, over 60 fps every second, third or fourth frame of
// it, and of one with fewer than 10 frames a second as many times that as make 10. One whose
// frames come unevenly gets that of any other file.
function steadyRate(v) {
  const all = v.variable ? 0 : v.baseFps || v.fps;
  const own = all / Math.max(1, Math.ceil(all / 60.5));
  return own > 0 ? own * Math.max(1, Math.ceil(10 / own - 1e-6)) : undefined;
}

// Why it is not the video's own, or null where it is.
function steadyNote(own, rate) {
  if (Math.abs(own - rate) < 0.01) return null;
  const words = `The video runs at ${hundredth(own)} fps, and whole.mp4 at ${hundredth(rate)}`;
  return own > rate ? `${words}, as many players show no more than 60.` : `${words}, with each of its frames ${Math.round(rate / own) === 2 ? "twice" : `${Math.round(rate / own)} times`}, as 10 is the least a file here has.`;
}

// Whether a video is by itself what whole.mp4 is: H.264 in 4:2:0 with 8 bits and whole
// frames, AAC or no sound beside it, in an MP4 or a MOV by its name too, no larger, at
// a rate no higher and in ordinary color.
function sendable({ video: v, sounds, demuxer }, name, lines) {
  const { width, height } = wholeSize({ width: v.displayWidth, height: v.displayHeight }, lines);
  return /\bmov\b/.test(demuxer) && /\.(mp4|mov)$/i.test(name) && v.codec === "h264" && /^yuvj?420p$/.test(v.pixFmt) && !v.interlaced && !/smpte2084|arib-std-b67/.test(v.colorTransfer)
    && width > v.displayWidth - 2 && height > v.displayHeight - 2 && !((v.baseFps || v.fps) > 60.5) && sounds.length < 2 && sounds.every((s) => s.codec === "aac");
}

// A note on "the files" as one on whole.mp4, the one file of a run for the video itself.
const ONE_DOES = { run: "runs", hold: "holds", have: "has", are: "is", end: "ends" };
const ofOne = (note) =>
  note
    .replace(/\b[Tt]he files (run|hold|have|are|end)\b/g, (_, does) => `whole.mp4 ${ONE_DOES[does]}`)
    .replace(/\b[Tt]he files would\b/g, "whole.mp4 would")
    .replace("whole.mp4 holds the picture there and are silent", "whole.mp4 holds the picture there and is silent");

// The notes for the files that run slower than the others of a run, as their
// place takes no more (render.js byRate()).
function slowerNotes([run, ...slower]) {
  return slower.map((group) => {
    const [own, all] = [rateValue(group.rate), rateValue(run.rate)];
    const files = group.places.map((place) => `${place.name}.mp4`);
    const listed = files.length > 1 ? `${files.slice(0, -1).join(", ")} and ${files[files.length - 1]} run` : `${files[0]} runs`;
    return `${listed} at ${hundredth(own)} fps, ${mostTaken(group)}: ${Math.abs(all / own - 2) < 0.001 ? `every second frame of the other files' ${hundredth(all)}` : `the other files run at ${hundredth(all)}`}.`;
  });
}

// What a run says of a preview whose shape the picture is far from (places.js
// othersPreview()), `picture` being its size.
function deviceNote({ place, kind, near, size }, picture) {
  const of = (device) => `${device === "Mac" ? "a" : "an"} ${device}'s`;
  const crops = `${place.name}.mp4 crops or pads much of it`;
  const asks = "Apple asks for a recording of the app on the device the preview is for.";
  if (kind === "duo") return `The picture has the shape of an iPhone Duo's screen, and of an 11-inch iPad's. App Store Connect takes a preview for the Duo in ${place.width}x${place.height} too, so ${crops}. A recording of an iPad belongs in appstore-ipad.`;
  if (kind === "home") return `The picture has the shape of a Mac's preview (${PLACES["appstore-mac"].width}x${PLACES["appstore-mac"].height}), and of the screen of an iPhone with a Home button. A preview for iPhone is ${place.width}x${place.height}, so ${crops}. A recording of a Mac belongs in appstore-mac.`;
  if (kind === "far") return `The picture (${picture.w}x${picture.h}) is far from the shape of ${of(place.preview)} preview (${place.width}x${place.height}), so ${crops}. ${asks}`;
  return `The picture is nearer the shape of ${of(near)} preview (${size.join("x")}) than of ${of(place.preview)} (${place.width}x${place.height}), so ${crops}. ${asks}`;
}

// The previews whose windows leave out some of the picture, in one note. A window
// goes by what moves, and an app's bars and buttons stand still at the edges. `ends`
// gives the second a place's file ends at, past which no shot of it shows, and
// `byHand` says that the windows are set in crop.json, where a run takes no --mode.
function edgeNotes(places, shots, picture, { ends, byHand }) {
  const out = places.flatMap((place) => {
    const wins = shots.filter((s) => s.start < ends(place) - 0.0005).map((s) => s.windows[shapeOf(place.width, place.height)]).filter((win) => win && win.mode !== "pad");
    const sides = [["w", "width"], ["h", "height"]].map(([side, name]) => [name, Math.round(100 * Math.max(0, ...wins.map((win) => 1 - win[side] / picture[side])))]).filter(([, share]) => share > 0);
    return sides.length ? [`${place.name}.mp4 leaves out ${sides.map(([name, share], i) => `${share}% of ${i ? "its" : "the picture's"} ${name}`).join(" and ")}`] : [];
  });
  return out.length ? [`${names(out)} at its edges, where an app has its bars and buttons: look there on the sheet. ${byHand ? "A window whose mode is pad in crop.json" : "--mode pad"} shows the whole picture.`] : [];
}

// The places that refuse a video as short as this one, by the least they take. One
// that is a part of a frame short gets it (render.js toLeast()). `filed` gives the
// seconds of a file at a rate, a little more than the part's where the last frame
// gets its whole place (part.js zeroOf()).
function shortNotes(groups, { part, duration, filed, seconds = Infinity }) {
  const own = part ? part.to - part.from : duration;
  const by = new Map();
  for (const { places, rate } of groups) {
    const lasts = Math.min(filed(rate), seconds);
    for (const place of places) {
      const { min, hard } = (place.limits && place.limits.seconds) || {};
      if (hard === true && min - lasts >= 1 / rateValue(rate)) by.set(min, [...(by.get(min) || []), place]);
    }
  }
  return [...by].map(([min, places]) => {
    const many = places.length > 1;
    const lead = seconds < own ? `--seconds asked for ${hundredth(seconds)} s` : `The ${part ? "part" : "video"} lasts ${own.toFixed(2)} s`;
    const next = seconds < own && own >= min ? "ask for more" : part && duration >= min ? "give a longer part" : `${many ? "they need" : "it needs"} a longer video`;
    return `${lead} and ${names(places.map((place) => place.label))} ${many ? "take" : "takes"} ${min} s at least, so ${names(places.map((place) => `${place.name}.mp4`))} ${many ? "fail their" : "fails its"} length: ${next}.`;
  });
}

// The files in which nothing is heard, each of them cut before the sound of the
// video, or of the part of it, begins, as a note says it.
function hushedNote(hushed, part) {
  const many = hushed.length > 1;
  const ends = [...new Set(hushed.map((f) => `${f.trimmed.end.toFixed(2)} s`))];
  return `Nothing is heard in the ${part ? "part" : "video"} before ${names(hushed.map((f) => f.file))} ${many ? "end" : "ends"}${ends.length === 1 ? `, at ${ends[0]}` : ""}, so ${many ? "they are" : "it is"} silent. If sound comes later, --from and --to take a part that has it.`;
}

// The files that get a silent track (render.js encodeSound()), as a note says it.
function silentWords(places) {
  const files = places.filter((place) => place.limits && place.limits.sound).map((place) => `${place.name}.mp4`);
  if (!files.length) return "so the files have none";
  const listed = files.length > 1 ? `${files.slice(0, -1).join(", ")} and ${files[files.length - 1]}` : files[0];
  return files.length === places.length ? `so ${listed} ${files.length > 1 ? "have" : "has"} a silent track` : `so the files have none, but for the silent track of ${listed}`;
}

// The note for a video whose frames do not come at one steady rate: its
// average rate, and its fastest where the files' rate comes from that one
// (outputRate()), which a rate over 120 fps is not: ffprobe gives such a
// rate for frames at odd times, as a timebase's.
function variableNote(v, given, groups = null) {
  const n = (x) => Math.round(x * 100) / 100;
  const asked = rateValue(outputRate(v, given));
  const out = groups ? rateValue(groups[0].rate) : asked;
  const files = `the files run at a steady ${Math.round(out * 1000) / 1000} fps${!given && Math.abs(out - asked) > 0.001 ? `, ${mostTaken(groups[0])}` : ""}`;
  if (v.baseFps >= 1 && v.baseFps <= 120) return `The video's frames do not come at one steady rate (${n(v.fps)} fps on average, ${n(v.fastest || v.baseFps)} at its fastest); ${files}.`;
  return `The video's frames come at uneven times (${n(v.fps)} fps on average); ${files}.`;
}

// The notes for the stretches where the video has no picture or no sound
// (gapsOf()), up to five of each kind named.
function gapNotes({ picture, sound }, name) {
  const meets = (x, y) => x[0] < y[1] && y[0] < x[1];
  const spans = (list) => {
    const said = list.slice(0, 5).map(([a, b]) => `from ${a.toFixed(2)} s to ${b.toFixed(2)} s`);
    if (list.length > 5) said.push(`${list.length - 5} more times`);
    return said.length > 1 ? `${said.slice(0, -1).join(", ")} and ${said[said.length - 1]}` : said[0];
  };
  // A stretch of both, from where the first of them starts to where the
  // last ends.
  const both = picture.filter((p) => sound.some((x) => meets(p, x))).map((p) => {
    const met = sound.filter((x) => meets(p, x));
    return [Math.min(p[0], ...met.map((x) => x[0])), Math.max(p[1], ...met.map((x) => x[1]))];
  });
  const pictureOnly = picture.filter((p) => !sound.some((x) => meets(p, x)));
  const soundOnly = sound.filter((x) => !picture.some((p) => meets(p, x)));
  const notes = [];
  if (both.length) notes.push(`${name} has no picture or sound ${spans(both)}, as where two recordings were joined: the files hold the picture there and are silent.`);
  if (pictureOnly.length) notes.push(`${name} has no picture ${spans(pictureOnly)}: the files hold the picture there.`);
  if (soundOnly.length) notes.push(`${name} has no sound ${spans(soundOnly)}: the files are silent there.`);
  return notes;
}

// Where the picture ends, when it ends more than half a second before the
// sound: { from, to }, in seconds from the origin, `to` where the sound
// ends or the video does, the earlier; else null. Of a part `to` is no later
// than its end, and `sound` says where the sound does end. The picture's end and
// the sound's are as the file states the length of each (probe(),
// measureLength()), the picture's else where the reading found its last
// frame; one neither tells is not taken to end early.
function heldPicture(info, data = null) {
  const origin = Number.isFinite(info.origin) ? info.origin : 0;
  const v = info.video;
  const tracks = hearing(info);
  let picture = v.duration > 0 ? v.startTime + v.duration - origin : null;
  // The reading of a part ends with the part.
  if (picture === null && !info.part && data && data.scores > 0 && Number.isFinite(data.lastFrameTime)) picture = data.lastFrameTime + (v.fps > 0 ? 1 / v.fps : 0);
  const sound = tracks.length && tracks.every((a) => a.duration > 0) ? Math.min(Math.max(...tracks.map((a) => a.startTime + a.duration)) - origin, soundTo(info).end) : null;
  if (picture === null || sound === null) return null;
  const to = Math.min(sound, spanOf(info).to);
  return picture < to - 0.5 ? { from: r3(picture), to: r3(to), ...(info.part ? { sound: r3(Math.min(sound, info.duration)) } : {}) } : null;
}

// The note for the fades from a padded shot to a cropped one, or back: the
// switch falls in the middle of the fade (render.js padExpression()), where
// the pictures of both shots show, so they jump in size. At most eight places
// are named, and only those a file runs to: `endOf` gives the second the
// longest one of a shape ends at.
function jumpNote(shots, endOf = () => Infinity) {
  const jumps = [];
  for (const [i, s] of shots.entries()) {
    if (!i || !(s.fade > 0)) continue;
    const [from, to] = [shots[i - 1].windows, s.windows];
    const keys = Object.keys(to).filter((key) => from[key] && [from[key].mode, to[key].mode].sort().join() === "follow,pad" && s.start + s.fade / 2 < endOf(key));
    if (keys.length) jumps.push(`at ${(s.start + s.fade / 2).toFixed(2)} s in ${keys.join(" and ")} (shots ${i} and ${i + 1})`);
  }
  if (!jumps.length) return [];
  const rest = jumps.length > 8 ? `, and at ${jumps.length - 8} more` : "";
  return [`In the middle of a fade the picture goes from padded to cropped or back, so what shows then jumps in size: ${jumps.slice(0, 8).join(", ")}${rest}. Where that is seen, give the two shots the same mode in crop.json.`];
}

// The note for a picture that ends before its sound (`held`, from
// heldPicture()) of the video `name`. A plan says what a file that runs
// that far does. A render names the files that hold the picture's last
// frame, those of each job (render.js jobsFor()) whose hold is more than
// 0, every file when all of them do, and gives no note when every file
// ends before the picture does, as with --seconds or a place's length.
function heldNote(name, held, jobs = null) {
  const at = `${held.from.toFixed(2)} s`;
  const said = `The picture of ${name} ends at ${at} and its sound at ${(held.sound ?? held.to).toFixed(2)} s`;
  if (!jobs) return `${said}: a file that runs past ${at} holds the picture's last frame from there.`;
  const files = jobs.filter((j) => j.hold > 0).flatMap((j) => j.places.map((p) => `${p.name}.mp4`));
  if (!files.length) return null;
  const listed = files.length > 1 ? `${files.slice(0, -1).join(", ")} and ${files[files.length - 1]}` : files[0];
  const who = files.length > 1 && jobs.every((j) => j.hold > 0) ? "every file holds" : `${listed} ${files.length > 1 ? "hold" : "holds"}`;
  return `${said}: from ${at} on, ${who} the picture's last frame.`;
}

// The note on the sound of a video with more than one track of it: which of them the
// files have, whether as the run was `asked` or as a player plays it, and how loud
// each of several is (`levels`), where the run measured it. `empty` are the numbers of
// those that hold nothing, which nobody is sent to. One this ffmpeg does not read is
// not counted, as an iPhone writes a video's sound a second time in a form of its own.
function tracksNote(info, { asked, empty = [], levels = null }) {
  const heard = hearing(info);
  const can = info.sounds.filter(readable).map(({ track }) => track);
  const all = can.length;
  if (!heard.length || (all < 2 && !asked)) return null;
  const which = tracksWords(heard, levels);
  if (asked) return heard.length > 1 ? `The files have the video's sound tracks ${which} as one, as --sound-tracks says.` : `The files have the video's sound track ${which}, as --sound-tracks says.`;
  // The second of them, which is the microphone's of a Mac's recorder, unless nothing is heard in it.
  const one = [...heard.slice(1), heard[0]].find((track) => !levels || levels[heard.indexOf(track)] !== null) || heard[0];
  if (heard.length > 1) return `The video has ${all} sound tracks, and ${heard.length < all ? `${heard.length} of them` : heard.length > 2 ? "they all" : "both"} play together: ${which}. The files have them as one. For one alone give its number, as --sound-tracks ${one.track}.`;
  const more = can.filter((track) => track !== heard[0].track && !empty.includes(track));
  const two = [heard[0].track, more[0]].sort((a, b) => a - b).join(",");
  return `The video has ${all} sound tracks, and the files have one of them, ${which}.${more.length ? ` For another give its number, as --sound-tracks ${more[0]}, or --sound-tracks ${two} for two as one.` : ""}`;
}

// The keys of a crop.json's shapes and windows, named as places.js names
// a shape ("9:16", "1.778:1"); any other key, such as toString or
// __proto__, names no shape and is left out.
const SHAPE_KEY = /^\d+(?:\.\d+)?:\d+$/;
const shapeEntries = (o) => (o && typeof o === "object" && !Array.isArray(o) ? Object.entries(o).filter(([key]) => SHAPE_KEY.test(key)) : []);

// The crop.json a run writes: its own shapes, and the shapes and windows
// of a crop.json given that this run did not render, as they were.
function mergeGiven(crop, given) {
  if (!given) return crop;
  const shapes = { ...crop.shapes };
  for (const [key, s] of shapeEntries(given.raw.shapes)) {
    if (!Object.hasOwn(shapes, key)) shapes[key] = s;
    else if (s && Array.isArray(s.places)) shapes[key] = { ...shapes[key], places: [...new Set([...s.places, ...shapes[key].places])] };
  }
  const shots = crop.shots.map((shot, i) => {
    const before = given.raw.shots[i] && given.raw.shots[i].windows;
    const windows = { ...shot.windows };
    for (const [key, win] of shapeEntries(before)) if (!Object.hasOwn(windows, key)) windows[key] = win;
    return { ...shot, windows };
  });
  return { ...crop, shapes, shots };
}

// A file of the earlier run that this run keeps, as its formats.json
// lists it. The file is in the folder, so it is measured again against
// its place, and its other fields are taken only when they have the type
// a run writes them with; its loudness and true peak, when they are not
// both numbers or both null, are measured again too. So a formats.json
// edited by hand can neither say a file passed nor stop the run once its
// own files are made. One that cannot be measured, as one ffprobe cannot
// read, crashes on or is killed on, or one with no picture, stays listed
// with what formats.json gave of it, failing, the check's row for it
// saying why, so a check fails it and the next run measures it again. One
// for no place reframekit makes is left out of formats.json, though not
// out of the folder. A note says either (`note`). An ffprobe that says
// nothing of the file stops the run, as it stops a check (check.js): one
// stopped by Ctrl-C or another signal that stops a run, one the system
// could not start, as when it starts no more processes for now, and one
// that gave no answer in time. `shown` is the folder as it was given,
// which the errors name the file in. Returns { file, place, note }, the
// file and its place null for one left out, which is named (`name`).
async function keptEntry(f, dir, work, shown = dir) {
  const file = path.basename(f.file);
  const name = typeof f.place === "string" ? f.place : "";
  let place = null;
  if (Object.hasOwn(PLACES, name)) place = placeFor(name);
  else if (/^\d{2,5}x\d{2,5}$/.test(name)) {
    try {
      place = parsePlaces(name)[0];
    } catch {
      place = null;
    }
  }
  if (place && askedMb(f.mb)) place = heldTo(place, f.mb);
  // The file named on one line, as the summary writes it (text.js), and the
  // place formats.json gives it not quoted, as anything can stand there (kit
  // lessons 3.18 and 3.25).
  if (!place) return { file: null, place: null, name: file, note: `${escaped(file)}, kept from an earlier run, is left out of this report: formats.json gives it ${name ? "a place reframekit does not make" : "no place"}.` };
  // Held open for the whole of it, and not through a link (media.js hold()):
  // formats.json, which can come from someone else, only names it.
  const full = path.join(dir, file);
  let held = null;
  let info = null;
  let why = null;
  try {
    held = hold(full);
    info = probe(full, path.join(shown, file), held);
  } catch (err) {
    if (!err.why) throw err;
    why = String(err.why).replace(/\.$/, "");
  }
  try {
    return await measuredEntry(f, { file, place, full, work, info, why, held });
  } finally {
    if (held) held.close();
  }
}

// The entry of such a file, from what probe() says of it (`info`), or why
// it says nothing (`why`).
async function measuredEntry(f, { file, place, full, work, info, why, held }) {
  const num = (x) => (typeof x === "number" && Number.isFinite(x) ? x : null);
  const text = (x) => (typeof x === "string" ? x : null);
  const measured = Boolean(info && info.video);
  const checks = info ? checkFile(full, place, { info, layout: layoutOf(held.fd) }) : [{ name: "file", status: "fail", expected: "the file", found: `cannot be read: ${why}`, source: null }];
  if (measured) checks.push(...bitsRows({ twoPass: f.twoPass, width: info.video.displayWidth, height: info.video.displayHeight }));
  let lufs = num(f.lufs);
  let truePeak = num(f.truePeak);
  if (!(f.lufs === null && f.truePeak === null) && (lufs === null || truePeak === null)) {
    const l = measured && info.audio ? await loudnessOf(full, work, file, info) : { integrated: null };
    lufs = l.integrated !== null ? Math.round(l.integrated * 10) / 10 : null;
    truePeak = l.integrated !== null && l.truePeak !== null ? Math.round(l.truePeak * 10) / 10 : null;
  }
  const loud = lufs !== null && truePeak !== null;
  const t = f.trimmed;
  const trimmed = t && typeof t === "object" && num(t.end) !== null && num(t.limit) !== null && (t.why === "place" || t.why === "asked") ? { end: t.end, atCut: t.atCut === true, ...(num(t.before) !== null ? { before: t.before } : {}), why: t.why, limit: t.limit, ...(num(t.least) !== null ? { least: t.least } : {}) } : null;
  const rate = (x) => (x && typeof x === "object" && num(x.bitrate) !== null ? { bitrate: x.bitrate, ...Object.fromEntries(["rounds", "passes", "firstBytes", "overAt", "limit", "asked", "would", "sound"].filter((k) => num(x[k]) !== null).map((k) => [k, x[k]])), ...Object.fromEntries(["place", "by"].filter((k) => text(x[k]) !== null).map((k) => [k, x[k]])), ...(x.nearer === true ? { nearer: true } : {}), ...(x.ownSize && num(x.ownSize.width) !== null && num(x.ownSize.height) !== null ? { ownSize: { width: x.ownSize.width, height: x.ownSize.height } } : {}) } : null);
  // A file that cannot be measured as a video is said to be so, and given
  // as formats.json gave it.
  const note = measured ? null : `${escaped(file)}, kept from an earlier run, could not be measured: ${why || "it has no video stream"}. It is listed as before and fails until a run measures it; give ${place.name} in --for to make it again.`;
  return {
    place,
    note,
    file: {
      place: place.name,
      label: place.label,
      file,
      cover: typeof f.cover === "string" ? path.basename(f.cover) : null,
      width: measured ? info.video.displayWidth : num(f.width),
      height: measured ? info.video.displayHeight : num(f.height),
      fps: measured ? Math.round(info.video.fps * 1000) / 1000 : num(f.fps),
      seconds: measured ? r3(info.duration) : num(f.seconds),
      bytes: info ? info.bytes : sizeOf(full) || 0,
      ...(f.silentTrack === true ? { silentTrack: true } : {}),
      lufs: loud ? lufs : null,
      truePeak: loud ? truePeak : null,
      normalization: text(f.normalization),
      ceiling: num(f.ceiling),
      aimed: num(f.aimed),
      firstTry: f.firstTry && typeof f.firstTry === "object" && num(f.firstTry.lufs) !== null ? { lufs: f.firstTry.lufs, normalization: text(f.firstTry.normalization) } : null,
      heldByPeak: f.heldByPeak === true,
      twoPass: rate(f.twoPass),
      raised: rate(f.raised),
      trimmed,
      coverAt: num(f.coverAt),
      ...(num(f.poster) === null ? {} : { poster: f.poster }),
      short: num(f.short),
      ...(num(f.pictureEnds) === null ? {} : { pictureEnds: num(f.pictureEnds) }),
      sameAs: typeof f.sameAs === "string" ? path.basename(f.sameAs) : null,
      videoBytes: num(f.videoBytes),
      ...(askedMb(f.mb) ? { mb: f.mb } : {}),
      pass: measured && !checks.some((c) => c.status === "fail"),
      checks,
      earlier: true,
    },
  };
}

// crop.json with the folder's files, their sizes and hashes, and its
// digest, written through toJson(), as every JSON the kit writes is: each
// character that acts on a terminal or hides in text, past the C0 controls
// JSON.stringify escapes, as its \u escape, which JSON reads back as that
// character, so a mode, a reason, a cut or a place a crop.json edited by
// hand gives reaches no one who reads the file raw (ESCAPE-RULE, kit
// lessons 3.18). The digest is of what JSON.parse reads back, the same.
function sealed(crop, { written, hashes }) {
  const out = { ...crop, written, hashes };
  out.digest = digestOf(out);
  return toJson(out, 2) + "\n";
}

// What a run asks of its folder (folder.js claim()): the names it writes,
// as a disk that ignores letter case compares them (a file there in other
// letters is the same file), every file given, and the crop.json given
// with what it held when readArguments() read it (`args`). It writes look
// pages where it plans windows that follow, and where look asks for them,
// and followed.png with focus only. The video itself has no windows, so its run
// writes no crop.json and no sheet.
function folderRules(video, options, places, args = null) {
  const inputs = [video, options.crop, options.steps, options.brand, options.cuts && fs.existsSync(options.cuts) ? options.cuts : null].filter(Boolean);
  const kind = kindOf(places);
  const files = () => places.flatMap((p) => [`${p.name}.mp4`, `${p.name}-cover.jpg`]);
  const ran = kind === "gif" ? ["formats.json", ...(options.plan ? [] : ["readme.gif"])] : kind === "whole" ? ["formats.json", ...files()] : ["crop.json", ...(options.plan ? [] : ["formats.json", ...files()])];
  const runNames = new Map([...ran, "FORMATS.md"].map((n) => [folded(n), n]));
  const looks = Boolean(options.look) || (!options.crop && (options.mode || "follow") === "follow");
  const writes = (name) => runNames.get(folded(name)) || (kind !== "whole" && (SHEET.test(folded(name)) || (looks && LOOKS.test(folded(name)) && (options.focus || folded(name) !== "followed.png"))) ? folded(name) : null);
  return { video, writes, crop: options.crop || null, cropPrint: (args && args.cropPrint) || null, inputs, part: (args && args.part) || null, kind };
}

// A write the disk refused in the run's folder, named with the folder as
// it was given: Node's own words name no file and no folder, and ffmpeg's
// none either. Every ffmpeg run of the kit writes in the run's hidden
// folder, so a full disk or quota an ffmpeg run met (`refused`, from
// ffmpeg.js) is that folder's too. So is something else at the name of that
// hidden folder, met by the run (TAKEN) or as it was dropped (`told`, what
// folder.js drop() says), and a way to the folder that leads elsewhere by then
// (`told.wrong`), either of which any step of the run can have failed for. Any
// other error as it is.
const WRITES = ["ENAMETOOLONG", "ENOSPC", "EDQUOT"];
const refusedWrite = (err, dir, told = null) => {
  if (told && told.wrong) return new Error(`Cannot write to ${dir}: ${told.wrong}`);
  if (told && told.taken) return new Error(`Cannot write to ${dir}: something else took the place of its hidden folder ${path.basename(told.stage)}. The run moved and removed nothing there, and the rest of the folder is as it was.`);
  if (err && err.code === "TAKEN") return new Error(`Cannot write to ${dir}: ${err.message}`);
  const code = err ? (err.syscall ? err.code : err.refused) : null;
  return WRITES.includes(code) ? new Error(`Cannot write to ${dir}: ${WHY[code]}${code === "ENAMETOOLONG" ? "; pass a shorter folder with --out" : ""}`) : err;
};

// The folder a run takes, with what `take` (claim(), or wouldClaim() for a
// dry run) found in it: --out, or reframekit-<name>, with the part's times
// for a part of the video, where a folder that holds a run for another video
// of the same name (clip.mov after clip.mp4, or the film.mp4 of another
// folder), or of another part, is left alone and the next
// free name taken, once `undid` was told what was undone in it and its name.
// What `take` throws is thrown with the folder (`dir`).
function pickFolder(video, options, places, take, args = null, undid = () => {}) {
  const rules = folderRules(video, options, places, args);
  const own = defaultOut(video, rules.part, rules.kind);
  let dir = options.out || own;
  for (let n = 2; ; n++) {
    try {
      return { dir, folder: take(dir, rules) };
    } catch (err) {
      if (err.code !== "OTHER_VIDEO" || options.out || n > 50) throw Object.assign(err, { dir });
      undid(err.undone || [], dir);
      dir = `${own}-${n}`;
    }
  }
}

// What a run does with the files an earlier one left in its folder: the names
// it has put together so far (staged()), those it takes away, given the names it
// makes (removeFor()), and those that stay (keptFor()). `stalePage` says which
// look pages this run leaves nothing of.
function leftBehind({ folder, stage, plan, stalePage }) {
  const own = folder.own;
  const staged = () => fs.readdirSync(sure(stage)).filter((n) => n !== ".work" && n !== ".owner");
  const outdated = (n, made) => n === "CHECK.md" || n === "check.json" || (Object.hasOwn(folder.checks, n) && (folder.checks[n] === "formats.json" || made.includes(folder.checks[n])));
  const removeFor = (made) => [...own].filter((n) => !made.includes(n) && fs.existsSync(path.join(folder.dir, n)) && (SHEET.test(n) || stalePage(n) || (!plan && outdated(n, made))));
  const keptFor = (made, removed) => [...own].filter((n) => !made.includes(n) && !removed.includes(n) && fs.existsSync(path.join(folder.dir, n))).sort();
  // The folder's files after the run, with their sizes and hashes: this
  // run's, and those kept as claim() found them, so that one changed
  // meanwhile is someone's to every later run; crop.json and
  // formats.json left out (they speak for themselves).
  const writtenOf = (kept) => {
    const all = [...kept.map((n) => [n, folder.prints[n]]), ...staged().map((n) => [n, printOf(path.join(stage.stage, n))])].filter(([n, p]) => n !== "crop.json" && n !== "formats.json" && p && typeof p.bytes === "number");
    all.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return { written: Object.fromEntries(all.map(([n, p]) => [n, p.bytes])), hashes: Object.fromEntries(all.map(([n, p]) => [n, p.hash])) };
  };
  return { staged, removeFor, keptFor, writtenOf };
}

// options: { places, mode, pad, brand, crop, cuts, steps, focus, close,
// steady, look, from, to (the part of the video, in seconds), seconds, trim,
// mb, area and waits (of a GIF, readme.js),
// lufs, fps, cover, out, plan, log, eyes (what follows and finds things in a
// test, focus.js), program (the command it was started with, which FORMATS.md
// says to give the parameters that render again),
// putBack (given each note on a folder that was put back after a killed run,
// as soon as it was; log gets them without it) }
const reframe = (video, options = {}) => withGiven(() => reframed(video, options));
async function reframed(video, options) {
  const log = options.log || (() => {});
  const tools = checkTools();
  const gif = isGif(options.places);
  // The video itself, all of its picture (places.js).
  const entire = isWhole(options.places);
  if (!options.plan && !gif) pickEncoder();
  const notes = [];
  // What was undone of a killed run in a folder, `where` its name, said at
  // once, as a run that fails or is stopped after it writes no report, and
  // noted for the reports, which name the folder as `there`.
  const undid = (list, where, there = where) => {
    for (const note of undoneNotes(list, where)) (options.putBack || log)(note);
    notes.push(...undoneNotes(list, there));
  };
  // A crop.json given that a killed run had set aside, in the moment before
  // its own took the name, is put back before it is read.
  if (options.crop && !fs.existsSync(options.crop)) {
    const at = path.dirname(options.crop);
    const way = wayTo(at, [video]);
    if (!way.wrong()) undid(sweep(path.resolve(at), video, at, way).undone, "the folder of the crop.json given");
  }
  const args = readArguments(video, options);
  // An absolute path, so ffprobe never reads a name like take:2.mp4 as a
  // protocol.
  const source = path.resolve(video);
  const wanted = options.soundTracks || null;
  let found = probe(source, video, null, true, wanted);
  if (wanted) {
    const most = found.audioTracks;
    const past = wanted.filter((n) => n >= most).map((n) => n + 1);
    if (past.length) throw new Error(`--sound-tracks asks for ${inWords(past)}, and ${video} has ${most > 1 ? `${most} sound tracks` : most ? "one sound track" : "no sound track"}`);
    const unread = hearing(found).filter((one) => !readable(one)).map(({ track }) => track);
    if (unread.length) throw new Error(`--sound-tracks asks for ${inWords(unread)}, which this ffmpeg does not read in ${video}`);
  }
  // A picture's own file, whose demuxer states no length of it, is measured
  // now, so that a still one is refused before any work.
  if (/_pipe$/.test(found.demuxer)) found = await measureLength(found, video);
  const usable = (info) => {
    if (!info.video) throw new Error(`${video} has no video stream`);
    // A video that does not state its length is measured once the run has
    // its folder, and looked at again then.
    if (info.unstated) return;
    if (!(info.duration >= BRIEF) || (info.video.frames === 1 && /png|mjpeg|bmp|webp|tiff|gif/.test(info.video.codec))) throw new Error(`${video} is a still picture or shorter than a quarter of a second, not a video to reframe`);
    const v = info.video;
    // A picture of one frame, or of less than a quarter of a second, under a
    // longer sound, as ffmpeg makes of a picture and a sound without -loop
    // 1: the reading would get no frame of it. A container that states no
    // length of the picture's own, as a WebM, leaves it to the reading
    // (analyze.js briefPicture()), which says so as this does.
    const brief = v.duration > 0 ? v.duration < BRIEF : v.frames === 1;
    if (info.audio && brief) throw briefRefusal(v.frames, v.duration, info);
    if (v.displayWidth < 32 || v.displayHeight < 32) throw new Error(`${video} is ${v.displayWidth}x${v.displayHeight}, too small to reframe`);
  };
  // What to do with such a file: hold its picture for the length of the
  // sound, as ffmpeg's tpad filter does with the file as it is (-loop 1
  // takes only a picture's own file, SKILL.md). One with no sound, or none of
  // the sound it states, has nothing to hold it for.
  const briefRefusal = (frames, seconds, info) => {
    const holds = `${video} holds ${frames === 1 ? "one picture" : `${seconds.toFixed(2)} s of picture`}`;
    if (!info.audio) return new Error(`${holds} where it states ${info.duration.toFixed(2)} s, not a video to reframe`);
    return new Error(`${holds} under ${info.duration.toFixed(2)} s of sound, not a video to reframe: hold its picture as long as the sound first, as ffmpeg's tpad filter does`);
  };
  // The reading of the picture, with a brief one refused in those words.
  const read = (info, work, dir, onCopy) =>
    analyze(info.file, info, { work, log, name: path.basename(video), shown: dir, onCopy }).catch((err) => {
      throw err.brief ? briefRefusal(err.brief.frames, err.brief.seconds, info) : err;
    });
  usable(found);
  // A video cut short, as a copy or a download that stopped part way, or a
  // recording that did, whose index ffprobe still reads while media it
  // lists runs past its end or is missing, is refused before any work, in
  // the check's words: its files would end where its media does, after a
  // shot that holds over seconds with nothing in them. One whose media is
  // all there goes on, as a fragmented MP4 cut only in the index of its
  // fragments at its end. ffmpeg's copy of the part that is there is a
  // whole file (SKILL.md), when the first frame of its picture is there
  // (mp4.js someMedia). Of one that stopped inside that frame, though
  // whole samples of its sound may come before it, or of one that holds
  // none of its media (mediaByte), as a copy that stopped where its index
  // ends, the copy holds nothing to reframe, and the refusal says which.
  sameGiven(video);
  const lay = layoutOf(source);
  if (lay && lay.cut && lay.cut.lost) {
    const what = lay.someMedia ? "Copy or download it again, or, for a recording that stopped part way, make a whole file of the part that is there with ffmpeg -c copy, and reframe that." : lay.mediaByte ? "Not even the first frame of its picture is whole in the file: copy or download it again." : "None of its media is in the file: copy or download it again.";
    throw new Error(`Cannot read ${video}: it is ${cutText(lay.cut)}. ${what}`);
  }

  // A place that takes more than one shape gets its size from the picture's,
  // without the black bars a video may be stored with: crop.json gives the
  // picture, or the reading does (settle() below).
  const asked = options.places || parsePlaces("all");
  let places;
  let shapes;
  const settle = (width, height) => {
    places = asked.map((p) => sized(p, { width, height }));
    shapes = gif ? {} : shapesFor(places);
  };
  const [, , wide, high] = args.crop && Array.isArray(args.crop.picture) ? args.crop.picture.map(Number) : [];
  if (wide > 0 && high > 0) settle(wide, high);
  else settle(found.video.displayWidth, found.video.displayHeight);
  // A video with no index is read from a copy (ffmpeg.js), and a video
  // that does not state its length, or how long its last frame is shown, is
  // measured, a run that a signal stops with the rest: the crop.json and the
  // cuts given are checked against the length that comes to, once the run has
  // its folder. Any other video is checked now, before any work.
  const copied = unindexed(found);
  const open = found.unstated || found.video.rateUnsaid;
  if (!copied && !open) found = await framesPast(found, video, args.part ? args.part.to : null);
  let fitted = copied || open ? null : fitArguments(args, found, shapes, options);

  if (gif) require("./readme").areaIn(options.area, found.video);

  const pad = args.pad;
  if (pad.from) notes.push(`Padded pictures sit on ${pad.hex}, from ${pad.from}.`);
  if (fitted) notes.push(...fitted.notes);

  // The folder, before any work.
  const { dir, folder } = pickFolder(video, options, places, claim, args, undid);
  undid(folder.undone, dir, "this folder");
  if (folder.unread && !options.plan) notes.push(`check.json in the folder is ${LINK}, so this run left it and any CHECK.md beside it as they are: they say nothing of its files.`);

  let stage;
  try {
    stage = openStage(folder.dir, { stop: stopAll, shown: dir, way: folder.way });
  } catch (err) {
    throw refusedWrite(err, dir);
  }
  const work = stage.work;
  // The video as the folder's files record it: where it is from the folder,
  // and its size, which tells when it changed since a file was made.
  const sourceFile = pathFrom(folder.dir, source);
  const sourceBytes = fs.statSync(source).size;
  try {
    let info = found;
    if (copied) {
      log(`Copying ${path.basename(video)} into an MP4 to read it, as a video of its kind has no index to seek in`);
      const copy = await readableCopy(found, work, video);
      info = copy;
      usable(info);
      // A jump ahead of ten seconds or less, which the copy keeps as a gap:
      // said where it is, and the picture's rate taken from its frames
      // outside it.
      const gaps = await gapsOf(info, video);
      if (gaps.fps) info.video = { ...info.video, ...ratesOf(gaps.fps.avg, gaps.fps.base), rateGuessed: false };
      notes.push(...gapNotes(gaps, path.basename(video)));
      fitted = fitArguments(args, info, shapes, options);
      notes.push(...fitted.notes);
      if (!found.unstated && Math.abs(found.duration - info.duration) > 1) notes.push(`${path.basename(video)} gives its length as ${found.duration.toFixed(2)} s, but its picture and sound last ${info.duration.toFixed(2)} s: its times jump, as where two recordings were joined, so the files hold its parts back to back.`);
    } else if (open) {
      if (found.unstated) log(`Measuring ${path.basename(video)}, which ${UNSTATED(found)}`);
      info = await measureLength(found, video, { last: true });
      usable(info);
      fitted = fitArguments(args, info, shapes, options);
      notes.push(...fitted.notes);
      if (!found.unstated && found.duration - info.duration > 1) notes.push(`${path.basename(video)} gives its length as ${found.duration.toFixed(2)} s, but its picture${info.audio ? " and its sound end" : " ends"} after ${info.duration.toFixed(2)} s, so the files end there too.`);
    }
    const { given, cuts, cutsNote, part } = fitted;
    if (gif || !options.plan) info = await fieldsIn(info);
    // A GIF has no sound, and ends where the picture does.
    if (gif) info = { ...info, audio: null, audioTracks: 0 };
    // A sound track with nothing in it is no sound. The copy has none of such a one.
    const there = copied ? hearing(info) : await soundsThere(info, video);
    const empty = gif ? [] : hearing(found).filter(({ track }) => !there.some((one) => one.track === track)).map(({ track }) => track);
    if (empty.length) {
      const many = empty.length > 1;
      const next = found.sounds.filter(readable).map(({ track }) => track).find((track) => !empty.includes(track));
      if (there.length) notes.push(`Sound track${many ? "s" : ""} ${inWords(empty)} of the video ${many ? "hold" : "holds"} nothing.`);
      else if (found.audioTracks > 1) notes.push(`Sound track${many ? "s" : ""} ${inWords(empty)} of the video's ${found.audioTracks}, the one${many ? "s" : ""} the files would have, ${many ? "hold" : "holds"} no sound, ${silentWords(places)}.${next ? ` For another give its number, as --sound-tracks ${next}.` : ""}`);
      info = there.length ? { ...info, heard: there, audio: there[0] } : { ...info, audio: null, audioTracks: 0, ...(found.audioTracks > 1 ? { emptyTracks: empty } : {}) };
    }
    // The part of the video, which every reading of it keeps to (part.js).
    let times = null;
    if (part) {
      info = { ...info, part };
      times = await frameTimes(info, video);
      info.part = partShown(part, times, info.video.fps);
      // The sound can begin before the picture, and a part that ends by then
      // has nothing to show.
      const begins = times ? times[0] : info.startsGiven ? info.video.startTime - info.origin : 0;
      if (info.part.last === undefined && begins > part.to - 0.1) throw new Error(`${partWords(part)} has no picture: the video's begins at ${timeWords(begins)}, with sound alone before it. Give a part that reaches past that`);
      // The index can state more than the picture and the sound have. A part
      // that begins past both, or right before their end, is refused as one at
      // the video's end is, and the files of any other end where the media does.
      // One that leaves open how long its last frame is shown was measured.
      const ends = info.video.rateUnsaid ? null : await mediaEnd(info, video, times);
      if (ends !== null) {
        partIn(part, r3(ends));
        info.part.ends = ends;
      }
    }
    const span = spanOf(info);
    // The list of the picture's packets, made once, where something first asks
    // for it. The key frames in it spare a long shot readings (things.js
    // sampled()). Where the run can do without, a list that fails leaves only
    // what it was asked for unknown.
    let listed = null;
    const packets = () => (listed = listed || packetTimes(info, video));
    const ifListed = async (what) => {
      try {
        return (await packets())[what];
      } catch (err) {
        if (!err.unlisted) throw err;
        return null;
      }
    };
    const keyTimes = () => ifListed("keys");
    if (info.video.rateGuessed) info = { ...info, video: { ...info.video, ...ratesBy(times || (await ifListed("times")), info.video.baseFps) } };
    const v = info.video;
    // The last frame of a video that leaves open how long it is shown
    // (packetTimes() in ffmpeg.js): the readings, the pages and the files have it
    // stand to the end. A part knows its last frame by itself (part.js).
    const last = v.rateUnsaid && !part ? await ifListed("last") : null;
    if (last !== null) info.last = last;
    const hdr = (files) => `The video is in HDR. ${files} in ordinary color (SDR), about as a Mac shows it on an ordinary screen. For another look, turn it into SDR yourself first.`;
    const isHdr = /smpte2084|arib-std-b67/.test(v.colorTransfer);
    // One that turned out right is no matter to anybody.
    const measuredNote = info.measured && !(Math.abs(info.statedAs - info.duration) < 0.1) ? `The video ${UNSTATED(info)}, so it was measured: ${info.duration.toFixed(2)} s${info.statedAs ? `, not ${info.statedAs.toFixed(2)} s` : ""}.` : null;
    if (gif) {
      if (measuredNote) notes.push(measuredNote);
      if (isHdr) notes.push(hdr("The GIF is"));
      const { makeGif } = require("./readme");
      return await makeGif({
        video,
        options,
        info,
        stage,
        folder,
        dir,
        source: { file: sourceFile, bytes: sourceBytes, same: () => sameGiven(video) },
        notes,
        look: fitted.look,
        tools,
        log,
        read,
        shotsIn: (data) => shotsOf(span.to, cutsFrom({ given: null, timeline: null, steps: null, found: data.cuts, dissolves: data.dissolves }), span.from),
        times,
        ifListed,
        kept: leftBehind({ folder, stage, plan: options.plan, stalePage: (n) => LOOKS.test(n) }),
        program: options.program || "reframekit",
        from: { video: fromStart(video), out: options.out ? fromStart(dir) : null },
        version,
      });
    }
    // A plan made with --mode fit is rendered in fit mode with --crop too.
    const mode = entire || options.mode === "fit" || (given && given.mode === "fit") ? "fit" : given ? "follow" : options.mode || "follow";
    // The places by the rate their files run at, most often one for all.
    const fps = options.fps || (entire ? steadyRate(v) : undefined);
    const rates = () => byRate(places, v, fps);
    if (v.variable) notes.push(variableNote(v, fps, rates()));
    const rate = entire && fps && !options.fps ? steadyNote(v.baseFps || v.fps, fps) : rateNote(v, fps, rates());
    if (rate) notes.push(rate);
    notes.push(...slowerNotes(rates()));
    if (v.rotation) notes.push(`The video is stored turned by ${v.rotation} degrees and shown upright; the files are stored upright.`);
    if (v.sar !== "1:1") notes.push(`The video's pixels are not square (${v.sar}); the files have square ones.`);
    if (measuredNote) notes.push(measuredNote);
    // Where it is among the notes: a run that makes files measures the tracks, and
    // says it anew with that.
    const said = tracksNote(info, { asked: wanted, empty });
    const saidAt = said ? notes.push(said) - 1 : null;
    const jump = soundTo(info);
    if (jump.late.length) notes.push(`${lateWords(jump.late.map((n) => hearing(info)[n].track), jump.end, "the video")}.`);
    if (isHdr) notes.push(hdr(entire ? "whole.mp4 has it" : "The files and the pictures of the plan have it"));
    const timeline = given || entire ? null : timelineFor(source, info.duration);
    if (timeline && timeline.ignored) notes.push(`${path.basename(timeline.file)} was left out: ${timeline.ignored}.`);
    const steps = given || entire ? null : stepsFor(source, { given: options.steps || "", read: args.steps, duration: info.duration, width: v.displayWidth, height: v.displayHeight });
    if (steps && steps.ignored) notes.push(`${steps.name} was left out: ${steps.ignored}.`);
    if (steps && steps.notes) notes.push(...steps.notes);
    const pageStarts = (steps && steps.cuts) || [];
    if (steps && !steps.ignored && part) {
      const inside = (at) => at > part.from + 0.05 && at < part.to - 0.05;
      steps.cuts = steps.cuts.filter((c) => inside(c.at));
      steps.presses = steps.presses.filter((p) => inside(p.at));
    }

    let picture;
    let shots;
    let cover;
    // The seconds the picture changes at from one frame to the next.
    let turns = [];
    // The reading of the picture, when this run reads it.
    let data = null;
    // What focus came to, what it saw, and when each frame is shown.
    let focus = null;
    let seen = [];
    if (given) {
      ({ picture, shots, cover } = given);
      if (options.cover !== undefined) cover = r3(Math.max(span.from, Math.min(span.to, options.cover)));
      log(`Using ${path.basename(given.file)}: ${shots.length} ${shots.length === 1 ? "shot" : "shots"}`);
      turns = shots.slice(1).filter((s) => !s.fade).map((s) => s.start);
      // The windows of a shape crop.json has none of, planned for its
      // shots as a plan plans them; the windows it has are kept.
      const lacking = Object.keys(given.lacking);
      if (lacking.length) {
        log(`Reading ${path.basename(video)} to plan the ${lacking.join(" and ")} windows`);
        data = await read(info, work, dir);
        data.picture = picture;
        const planned = planWindows(data, shots, given.lacking, { mode: "follow" });
        shots = shots.map((s, i) => ({ ...s, windows: { ...s.windows, ...planned[i].windows } }));
        notes.push(`crop.json had no ${lacking.join(" or ")} windows, so this run planned them for its shots; look at them on the sheet before the files go out.`);
      }
    } else {
      log(`Reading ${path.basename(video)} (${v.displayWidth}x${v.displayHeight}, ${info.duration.toFixed(2)} s)${part ? `, ${partWords(part)}` : ""}`);
      data = await read(info, work, dir);
      // The whole video keeps its black bars. Of an odd side the last row or column
      // goes, as squeezing the picture by one would soften all of it.
      const odd = entire && v.sar === "1:1" ? 1 : 0;
      picture = (!entire && data.picture) || { x: 0, y: 0, w: v.displayWidth - (v.displayWidth & odd), h: v.displayHeight - (v.displayHeight & odd) };
      const drawn = entire ? wholeSize({ width: picture.w, height: picture.h }, options.lines) : null;
      if (drawn && Math.max(picture.w, picture.h) > WHOLE_MOST && Math.max(drawn.width, drawn.height) > WHOLE_MOST - 2) notes.push(`The video's picture is ${picture.w}x${picture.h}, and whole.mp4 has it at ${drawn.width}x${drawn.height}, as most phones and computers play no H.264 over ${WHOLE_MOST} pixels a side.`);
      if (options.lines && Math.min(picture.w, picture.h) < options.lines) notes.push(`The video's picture is ${picture.w}x${picture.h}, smaller than the ${options.lines}p asked for: whole.mp4 has it in its own size, as a larger one would show no more.`);
      if (data.picture && !entire) {
        notes.push(`Black bars were found around the picture; it is the ${picture.w}x${picture.h} inside them (crop.json's picture) that gets reframed.`);
        settle(picture.w, picture.h);
      }
      data.picture = picture;
      const clips = timeline && !timeline.ignored ? timeline : null;
      const starts = cutsFrom({ given: cuts, timeline: clips, steps: steps && !steps.ignored ? steps : null, found: data.cuts, dissolves: data.dissolves });
      shots = shotsOf(span.to, starts, span.from);
      turns = [...starts.filter((c) => !c.span && c.from !== "picture").map((c) => c.at), ...(cuts || clips ? [] : data.changes)].sort((a, b) => a - b);
      if (cuts) notes.push("The shots start where --cuts says, and only there: the cuts found in the picture were not used.");
      if (cutsNote) notes.push(cutsNote);
      if (timeline && !timeline.ignored) notes.push(`The shots start where launch-film's ${path.basename(timeline.file)} says its clips do, and only there: a change inside a clip, as a title that comes in, is no cut.`);
      if (steps && !steps.ignored) notes.push(`${steps.name} gave ${steps.cuts.length + 1} ${steps.cuts.length ? "pages" : "page"} and ${steps.presses.length} ${steps.presses.length === 1 ? "press" : "presses"} for the windows to go to${steps.box ? ", and the page's box, which the windows stay inside" : ""}.`);
      if (data.flashes.length && !entire && !cuts && !(timeline && !timeline.ignored)) notes.push(`${data.flashes.length === 1 ? "A flash" : `${data.flashes.length} flashes`} (at ${data.flashes.map((t) => `${t.toFixed(2)} s`).join(", ")}), where the picture turns and comes back within a quarter second, ${data.flashes.length === 1 ? "was" : "were"} not taken for a cut.`);
      if (!entire) log(`${shots.length} ${shots.length === 1 ? "shot" : "shots"}`);
      shots = planWindows(data, shots, shapes, { mode: mode === "fit" ? "follow" : mode, presses: steps && !steps.ignored ? steps.presses : [], box: steps && !steps.ignored ? steps.box : null });
      let { points, before } = fitted.focus;
      let lead = null;
      if (before) {
        log(`Reading back from ${part.from.toFixed(2)} s for the shot of focus ${before.i}`);
        const sure = cuts || (timeline && !timeline.ignored ? timeline.cuts : null);
        lead = await heldFrom(before, { info, only: Boolean(sure), known: sure || (steps && !steps.ignored ? pageStarts : []), read: (stretch) => read(stretch, work, dir) });
        if (lead === null) notes.push(...leftOut([before], part));
        else points = [before, ...points];
      }
      if (points && points.length) {
        if (!part) times = await frameTimes(info, video, await packets());
        ({ shots, focus, seen, times } = await focused({ points, close: options.close, steady: options.steady, info, name: video, work, picture, shots, shapes, places, times, keyTimes, log, eyes: options.eyes }, lead));
      } else if (options.focus) notes.push(`No point of focus is in ${partWords(part)}, so its windows were planned as without focus.`);
      cover = options.cover !== undefined ? r3(Math.max(span.from, Math.min(span.to, options.cover))) : coverTime(data, shots, Math.min(span.to, info.part?.ends ?? span.to), span.from);
    }
    // A video that is not wider than high keeps its shape on some of the places
    // that get a wide one of every other (places.js sized()).
    const upright = places.filter((p) => p.upright && p.height >= p.width);
    if (upright.length) notes.push(`${upright.map((p) => `${p.name}.mp4`).join(" and ")} ${options.plan ? "will have" : upright.length > 1 ? "have" : "has"} the video's own shape, ${upright[0].width}x${upright[0].height}, as it is not wider than high. For a wide file give its size, 1920x1080, in --for.`);
    // A preview for one device out of a recording of another (places.js).
    if (mode === "fit") {
      const off = places.filter((p) => p.preview).map((p) => ({ p, size: fitSize(picture, p) })).filter(({ p, size }) => size.width !== p.width || size.height !== p.height);
      const each = off.map(({ p, size }, i) => `${p.name}.mp4 ${i ? "" : options.plan ? "will be " : "is "}${size.width}x${size.height} where it takes ${p.width}x${p.height}`);
      if (off.length) notes.push(`App Store Connect takes a preview in its exact size alone, and --mode fit keeps the picture's shape, so ${each.length > 1 ? `${each.slice(0, -1).join(", ")}, and ${each[each.length - 1]}` : each[0]}. Use --mode pad to show the whole picture in the size it takes.`);
    } else {
      const strange = othersPreview(places, { width: picture.w, height: picture.h });
      const from = part ? part.from : 0;
      const ends = (place) => {
        const { rate } = rates().find((group) => group.places.includes(place));
        const cut = trimFor(place, { duration: (part ? part.to : info.duration) - from, shots: shots.map((s) => ({ start: s.start - from })), seconds: options.seconds, trim: options.trim !== false, fps: rateValue(rate), videoFps: v.fps });
        return cut ? from + cut.end : Infinity;
      };
      notes.push(...strange.map((one) => deviceNote(one, picture)), ...edgeNotes(places.filter((p) => p.preview && !strange.some(({ place }) => place === p)), shots, picture, { ends, byHand: Boolean(given || options.focus) }));
    }
    const lengths = [options.seconds].filter((s) => s > 0);
    const filed = (rate) => roomForLast(onFilesClock({ info, shots, cover, times, fps: rate }, lengths), lengths).info.duration;
    notes.push(...shortNotes(rates(), { part, duration: info.duration, filed, seconds: options.seconds }));
    if (part) {
      const whole = part.to < info.duration - 0.001 && places.some((p) => !trimFor(p, { duration: part.to - part.from, shots: [], seconds: options.seconds, trim: options.trim !== false, fps: v.fps }));
      notes.push(...flashNotes(part, turns, { fps: v.fps, whole }));
    }
    if (mode !== "fit" && options.plan) notes.push(...jumpNote(shots));
    // A picture that ends before the sound does: a file that runs that far
    // holds its last frame from there to the end of the sound (render.js),
    // as the files hold its first frame where the sound starts before it,
    // so each file has a picture all through. A plan says so now, a render
    // once it knows which files run that far (heldNote()).
    const held = heldPicture(info, data);
    if (held && options.plan) notes.push(heldNote(path.basename(video), held));
    // A --cover at or past the end, as frames given as seconds, is said.
    if (options.cover !== undefined && part && (options.cover < part.from || options.cover >= part.to)) notes.push(`--cover asked for ${options.cover} s, outside of ${partWords(part)}, so the covers are from near its ${options.cover < part.from ? "beginning" : "end"}. Its second counts from the video's own beginning.`);
    else if (options.cover !== undefined && options.cover >= info.duration) notes.push(`--cover asked for ${options.cover} s, at or past the end of the ${info.duration.toFixed(2)} s video, so the covers are from near its end.`);

    // When each frame is shown, where some may stand for longer than others:
    // the pages show the one on show at their second, not the next (ffmpeg.js
    // onShow()). A list that fails leaves them the next.
    if (!times && (v.variable || v.fps < 1 / STANDS || info.last !== undefined)) times = await ifListed("times");
    if (!entire) log("Drawing sheet.png");
    const title = (room) => sheetTitle(path.basename(video), v, span.to - span.from, shots.length, room);
    const sheets = entire ? { pages: [] } : await drawSheets({ info, picture, shots, shapes, work, title, held: held ? held.from : null, times });
    for (const s of sheets.pages) fs.writeFileSync(path.join(sure(stage), s.file), s.png, NEW);
    const sheetFiles = sheets.pages.map((s) => s.file);

    // The look pages: which frames, and what moves in them. A plan has one
    // of each shot, a render of those it could not crop for things far
    // apart, or where focus needs one more point, and each those look asks
    // for.
    let looks = [];
    const looking = fitted.look || (!given && mode === "follow") ? pagesFor({ shots, look: fitted.look, plan: Boolean(options.plan), seen, held, fps: v.fps, times, shown: part ? info.part.shown ?? null : null }) : { pages: [], rest: 0 };
    if (looking.pages.length) {
      log(`Drawing ${looking.pages.map((p) => p.file).join(", ")}`);
      looks = await lookAt(looking.pages, { info, name: video, work, picture, times, keyTimes, log, eyes: options.eyes });
      for (const page of await drawLooks({ info, pages: looks, work, held: held ? held.from : null })) fs.writeFileSync(path.join(sure(stage), page.file), page.png, NEW);
    }
    if (!given && mode === "follow") notes.push(...apartWords(shots, looks, focus ? focus.shots.map((s) => s.shot) : []));
    const look = pagesAsJson(looks);

    // The shapes whose windows come from crop.json, as the reports say.
    const fromCrop = given ? Object.keys(shapes).filter((key) => !Object.hasOwn(given.lacking, key)) : [];
    const crop = mergeGiven(cropJson({ version, video: path.basename(video), source: { file: sourceFile, bytes: sourceBytes }, info, data: { width: v.displayWidth, height: v.displayHeight, picture }, shots, shapes, cover, mode, notes, focus, look }), given);
    // Windows set by hand stay marked as such in the crop.json this run
    // writes, so no later run without --crop plans over them.
    if (given && handMade(given.whole)) {
      crop.edited = true;
      const plan = part && planBehind(folder.dir, { given: given.file, whole: given.whole, ownCrop: folder.ownCrop });
      if (plan) {
        crop.plan = plan;
        crop.help += " plan is the crop.json the windows were cut from, by its path from this folder: a run of this part with that one again replaces this file, unless it was edited.";
      }
    }
    if (focus) {
      log("Drawing followed.png");
      const followed = await drawFollowed({ info, picture, seen, work, title: followedTitle(path.basename(video)) });
      fs.writeFileSync(path.join(sure(stage), followed.file), followed.png, NEW);
    }
    // The parameters that render crop.json again, the video, the folder and
    // the brand kit given from the folder this run was started in, and the
    // program they are given to, the way this run was started.
    const next = nextParams({ video: fromStart(video), dir: fromStart(dir), places: places.map((p) => p.name), windows: !entire, pad: options.pad || null, brand: options.brand ? fromStart(options.brand) : null, from: part && r3(part.from), to: part && r3(part.to), seconds: options.seconds ?? null, trim: options.trim !== false, lufs: options.lufs ?? null, tracks: wanted, fps: options.fps ? rateText(outputRate(v, options.fps)) : null, mb: options.mb ?? null, lines: options.lines ?? null, cover: options.cover ?? null });
    const program = options.program || "reframekit";

    // What the earlier run in the folder leaves: the files this run makes
    // again are replaced; its other sheet pages go, its look pages too when
    // this run plans afresh or made some, with followed.png when it plans
    // afresh (a render of the plan's crop.json keeps both), and so does a
    // check of its files when they are made again: the folder's CHECK.md, and
    // a reframekit-check-<name> folder in it of formats.json, which every
    // render writes anew, or of a file this run makes again. The rest stays
    // (a plan leaves the rendered files where they are, a render the files
    // of places it was not asked for).
    const own = folder.own;
    const { staged, removeFor, keptFor, writtenOf } = leftBehind({ folder, stage, plan: options.plan, stalePage: (n) => LOOKS.test(n) && (!given || (looks.length > 0 && n !== "followed.png")) });

    // Whether followed.png is of the windows this run has: it drew it, or
    // the plan whose crop.json it renders did.
    const followed = Boolean(focus) || (Boolean(given) && folder.ownCrop && [...own].includes("followed.png"));

    // The files of the earlier run as formats.json lists them, each with
    // the size of the video it was made from.
    const earlierFiles = ((folder.run && folder.run.formats && folder.run.formats.files) || [])
      .filter((f) => f && typeof f.file === "string")
      .map((f) => ({ ...f, videoBytes: typeof f.videoBytes === "number" ? f.videoBytes : !f.earlier && folder.run.formats.source && typeof folder.run.formats.source.bytes === "number" ? folder.run.formats.source.bytes : null }));

    if (options.plan) {
      const made = [...staged(), "crop.json", "FORMATS.md"];
      const removed = removeFor(made);
      const kept = keptFor(made, removed);
      const rendered = kept.filter((n) => MEDIA.test(n));
      // Those of them made before the video changed, with their covers.
      const stale = new Set(earlierFiles.filter((f) => madeBefore(f, { source: { bytes: sourceBytes } })).flatMap((f) => [path.basename(f.file), ...(typeof f.cover === "string" ? [path.basename(f.cover)] : [])]));
      const before = rendered.filter((n) => stale.has(n));
      fs.writeFileSync(path.join(sure(stage), "FORMATS.md"), planMarkdown({ video: path.basename(video), info, picture, shots, shapes, cover, notes, mode, sheets, next, program, rendered, before, given: fromCrop, focus, look, rest: looking.rest, followed, posters: options.cover === undefined ? places.filter((p) => p.poster) : [], covered: places.some((p) => !p.poster) }), NEW);
      const cropText = sealed(crop, writtenOf(kept));
      fs.writeFileSync(path.join(sure(stage), "crop.json"), cropText, NEW);
      // A signal that came while the end's own work held the event loop is
      // heard before the files move in (folder.js turn()), and a video that
      // changed since the run's last look at it is said to have.
      await turn();
      sameGiven(video);
      finishStage(stage, removed, folder);
      return { dir, plan: true, crop: JSON.parse(cropText), sheets: sheetFiles, sheetNote: sheets.note, look, unlooked: looking.rest, next, program, kept: rendered, keptBefore: before, removed, followed, given: Boolean(given) };
    }

    // The whole video's sound keeps its loudness where no other is asked for.
    const lufs = options.lufs === undefined ? (entire ? null : -14) : options.lufs;
    // Whether a sound of it is not the video's own on both sides.
    let sided = false;
    // When each frame of the video is shown, for the files' places and for a
    // window that moves, which has to know it also where only reading the
    // frames themselves tells (ffmpeg.js frameTimes()).
    if (!times && mode !== "fit" && Object.keys(shapes).some((key) => changes(shots, key))) times = await frameTimes(info, video, await packets());
    if (!times) times = await ifListed("times");
    // From here to the files' entries the times are those of the files, which
    // begin at 0 where a part begins (part.js): onVideo() gives the video's again.
    // Files of another rate have a clock of their own, which each job keeps.
    const silent = part && info.audio && !(await soundInPart(info, video));
    if (silent) notes.push(`${path.basename(video)} has no sound in ${partWords(part)}, ${silentWords(places)}.`);
    const groups = rates();
    const jobs = [];
    for (const group of groups) {
      const limits = [options.seconds, ...(options.trim !== false ? group.places.map((p) => p.limits && p.limits.seconds && p.limits.seconds.max) : [])].filter((s) => s > 0);
      const ctx = roomForLast(onFilesClock({ info, picture, shots, mode, pad, seconds: options.seconds, trim: options.trim !== false, lufs, fps: group.rate, cover, coverAsked: options.cover !== undefined, work, log, version, held, times }, limits), limits);
      if (silent) ctx.info.audio = null;
      for (const job of jobsFor(group.places, ctx, jobs.length)) jobs.push({ ctx, ...job });
    }
    const lasts = (job) => (job.trim ? job.trim.end : job.ctx.info.duration);
    const holding = held ? heldNote(path.basename(video), held, jobs) : null;
    if (holding) notes.push(holding);
    if (mode !== "fit") notes.push(...jumpNote(shots, (key) => Math.max(...jobs.filter((job) => job.key === key).map((job) => backAt(job.ctx.info, lasts(job))))));
    const longest = jobs.reduce((most, job) => (lasts(job) > lasts(most) ? job : most));
    const whole = { end: longest.trim ? longest.trim.end : 0, work };
    // What is measured of the sound is measured once for each length the files are cut to.
    const endOf = (job) => (job.trim ? job.trim.end : 0);
    const once = async (measure) => {
      const had = new Map();
      const of = (job) => `${rateText(job.fps)} ${endOf(job)}`;
      for (const job of jobs) if (!had.has(of(job))) had.set(of(job), await measure(job.ctx.info, { end: endOf(job), lufs, work }));
      return jobs.map((job) => had.get(of(job)));
    };
    if (info.audio && !silent) {
      // Each sound track with more that is said of it, by its index in the file.
      const known = (job, name, of) => {
        const more = (one) => ({ ...one, [name]: of.get(one.index) ?? null });
        const { info: its } = job.ctx;
        job.ctx = { ...job.ctx, info: { ...its, audio: more(its.audio), ...(its.heard ? { heard: its.heard.map(more) } : {}) } };
      };
      const fills = await fillsOf(info, video);
      for (const job of jobs) known(job, "fill", fills);
      // One on one side alone, or whose sides take each other away, goes to both, and so do
      // a left and a right one of which one holds next to nothing.
      const sides = await once(sidesOf);
      sided = sides.some(({ side }) => side.size);
      jobs.forEach((job, n) => ["side", "both"].forEach((name) => known(job, name, sides[n][name])));
      for (const one of hearing(info)) for (const side of ["left", "right", "against"]) {
        const those = jobs.filter((_, n) => sides[n].side.get(one.index) === side);
        if (!those.length) continue;
        const files = those.flatMap((job) => job.places.map((p) => `${p.name}.mp4`));
        const [go, have] = files.length > 1 ? ["go", "Those files have"] : ["goes", "That file has"];
        const all = those.length === jobs.length;
        notes.push(sideWords(side, `${info.audioTracks > 1 ? `sound track ${one.track}` : "the sound"}${all ? "" : `, as far as ${inWords(files)} ${go},`}`, `${all ? "The files have" : have} it on both.`));
      }
    }
    const measured = await once(lufs === null ? () => null : measureLoudness);
    jobs.forEach((job, n) => Object.assign(job, { measured: measured[n] }));
    // Which of several tracks holds the voice, and whether it is heard beside the
    // others, their loudness tells, over the longest of the files.
    if (saidAt !== null && hearing(info).length > 1 && !silent) {
      notes[saidAt] = tracksNote(info, { asked: wanted, empty, levels: await trackLevels(longest.ctx.info, whole) });
    }
    const files = [];
    // Why loudnorm set each file's sound dynamically, when it did, and its
    // first try, from what the run measured (render.js loudnormInput()), for
    // FORMATS.md, with the loudness range measured: kept out of
    // formats.json.
    const loudnorm = {};
    for (const job of jobs) for (const made of await encodeJob(job, job.ctx)) {
      // The copies for the other places this file serves.
      for (const [i, place] of made.places.entries()) {
        const file = `${place.name}.mp4`;
        const coverFile = `${place.name}-cover.jpg`;
        if (i > 0) {
          const own = wayIn(work);
          fs.copyFileSync(path.join(own, made.file), path.join(own, file));
          fs.copyFileSync(path.join(own, made.cover), path.join(own, coverFile));
        }
        const checks = checkFile(path.join(work, file), place, { info: { ...made.made, file: path.join(work, file) }, layout: layoutOf(path.join(work, file)) });
        checks.push(...bitsRows({ twoPass: made.twoPass, width: made.made.video.displayWidth, height: made.made.video.displayHeight }));
        loudnorm[file] = { why: made.dynamicWhy || null, first: (made.firstTry && made.firstTry.why) || null, lra: job.measured && Number.isFinite(job.measured.lra) ? job.measured.lra : null };
        const onVideo = (t) => backAt(job.ctx.info, t);
        const planned = part && !job.trim ? job.ctx.info.cut.asked : lasts(job);
        // A picture whose track ends over half a second before the sound is held to the
        // file's end (heldPicture()), so one that ends that early in a file, under a sound
        // that is silent to the end, had fewer frames than its track says.
        const shows = made.made.video.duration || Infinity;
        const early = shows < Math.min(planned, made.made.duration) - 0.5 - 1.5 / rateValue(job.fps);
        const { asked = 0 } = (place.limits && place.limits.bytes) || {};
        const cut = job.cuts[place.name];
        const aimed = lufs !== null && made.aim !== null && Math.abs(made.aim - lufs) > 0.05 ? Math.round(made.aim * 10) / 10 : null;
        files.push({
          place: place.name,
          label: place.label,
          file,
          cover: coverFile,
          width: made.made.video.displayWidth,
          height: made.made.video.displayHeight,
          fps: Math.round(made.made.video.fps * 1000) / 1000,
          seconds: r3(made.made.duration),
          bytes: made.size,
          ...(made.silentTrack ? { silentTrack: true } : {}),
          lufs: made.loudness && made.loudness.integrated !== null ? Math.round(made.loudness.integrated * 10) / 10 : null,
          truePeak: made.loudness && made.loudness.truePeak !== null ? Math.round(made.loudness.truePeak * 10) / 10 : null,
          normalization: made.normalization,
          ceiling: made.ceiling,
          aimed,
          // What the first try at the target measured, when the sound was
          // set again asking for another loudness.
          firstTry: aimed !== null && made.firstTry ? { lufs: Math.round(made.firstTry.lufs * 10) / 10, normalization: made.firstTry.normalization } : null,
          // A try nearer the target was set aside: its true peak went over
          // -1 dBTP.
          heldByPeak: made.held,
          twoPass: made.twoPass,
          raised: made.raised,
          trimmed: cut && { ...cut, end: onVideo(cut.end), ...(cut.before === undefined ? {} : { before: onVideo(cut.before) }) },
          // When the cover was taken: the cover time, or near the file's
          // end for a file that ends before it.
          coverAt: onVideo(made.coverAt),
          // The frame its place shows until another is chosen there.
          ...(job.poster && Math.abs(made.coverAt - job.poster) < 0.0005 ? { poster: job.poster } : {}),
          short: early || made.made.duration < planned - 1.5 / rateValue(job.fps) ? r3(planned) : null,
          ...(early ? { pictureEnds: r3(shows) } : {}),
          sameAs: i > 0 ? made.file : null,
          videoBytes: sourceBytes,
          // The size in MB the run was asked to keep it under, for a later check.
          ...(asked ? { mb: asked } : {}),
          pass: !checks.some((c) => c.status === "fail"),
          checks,
        });
      }
    }
    // The files in the order the places were asked for.
    files.sort((a, b) => places.findIndex((p) => p.name === a.place) - places.findIndex((p) => p.name === b.place));
    for (const name of fs.readdirSync(wayIn(work))) if (/\.(mp4|jpg)$/.test(name)) fs.renameSync(path.join(wayIn(work), name), path.join(wayIn(stage.stage), name));
    const levels = [...measured.values()];
    if (levels.some(Boolean)) {
      const hushed = files.filter((f) => f.trimmed && f.lufs === null);
      if (levels.every((m) => m && !(m.i > -70)) && hushed.length < files.length) notes.push("The sound is silent, so its level was left as it is.");
      else if (hushed.length) notes.push(hushedNote(hushed, part));
    }
    // Sound raised by more than 30 dB to reach the target, as a recording
    // of little but room tone is, quieter than -44 LUFS for -14: what it
    // measured and the gain, since its hiss is raised as much. The
    // quietest of the lengths the files are cut to gives the most gain.
    // Sound that quiet is over -70 LUFS only for a target over -40, so a
    // lower one can always be given.
    const quiet = [...measured.values()].filter((m) => m && m.i > -70).reduce((q, m) => (q && q.i <= m.i ? q : m), null);
    if (quiet && lufs - quiet.i > 30) notes.push(`The sound measured ${quiet.i.toFixed(1)} LUFS, so it was raised by about ${Math.round(lufs - quiet.i)} dB to reach ${lufs} LUFS, and any hiss or room tone in it was raised as much. A lower --lufs, down to -40, raises it less.`);
    const short = files.filter((f) => f.short && !f.sameAs);
    if (short.length) notes.push(shortText(short));
    // A file encoded again for its place's file size limit: a lower bit
    // rate over the most it takes, a steady one under the least.
    for (const f of files) if (!f.sameAs && (f.twoPass || f.raised)) notes.push(resizedText(f));
    // Where the run changes nothing of the video and that is what every player takes, it goes as it is.
    const { bytes: most = {} } = places[0].limits;
    const edited = part || options.seconds || options.fps || options.lufs !== undefined || options.soundTracks || sided;
    if (entire && !edited && sourceBytes <= (most.max || Infinity) && sendable(info, video, options.lines)) notes.push(sendableText({ name: video, bytes: sourceBytes, mb: most.asked, sound: Boolean(info.audio), saysPlace: info.saysPlace, ownData: info.ownData }));
    if (entire && info.subtitles) notes.push(`whole.mp4 has the video's picture and its sound, and not its ${info.subtitles > 1 ? `${info.subtitles} subtitle tracks` : "subtitle track"}.`);
    const misses = files.filter((f) => lufs !== null && !f.sameAs && f.lufs !== null && Math.abs(f.lufs - lufs) > 0.5);
    if (misses.length) notes.push(`${misses.map((f) => `${f.file} came out at ${f.lufs.toFixed(1)} LUFS`).join(", ")}, more than half a unit from ${lufs} LUFS after every try to set it.`);

    // The files of places not asked this time, kept from the earlier run.
    const made = [...staged(), "formats.json", "FORMATS.md", ...(entire ? [] : ["crop.json"])];
    const removed = removeFor(made);
    const kept = keptFor(made, removed);
    const keptFiles = [];
    const keptPlaces = [];
    const left = [];
    for (const f of earlierFiles) {
      const file = path.basename(f.file);
      if (!kept.includes(file) || places.some((p) => p.name === f.place) || keptPlaces.some((p) => p.name === f.place)) continue;
      const entry = await keptEntry(f, folder.dir, work, dir);
      if (!entry.file) {
        left.push(entry);
        continue;
      }
      if (entry.note) notes.push(entry.note);
      keptFiles.push(entry.file);
      keptPlaces.push(entry.place);
    }
    // A file left out is said to be, once, unless formats.json lists it for
    // a place too.
    for (const entry of left) if (!keptFiles.some((g) => g.file === entry.name) && !notes.includes(entry.note)) notes.push(entry.note);
    for (const f of keptFiles) if (f.sameAs && !keptFiles.some((g) => g.file === f.sameAs)) f.sameAs = null;
    if (entire) notes.splice(0, notes.length, ...notes.map(ofOne));
    const formats = formatsJson({ version, video: path.basename(video), sourceFile, sourceBytes, info, picture, mode, pad, files: [...files, ...keptFiles], shots, cover, places: [...places, ...keptPlaces], notes, fps: rateText(groups[0].rate), trim: options.trim !== false, seconds: options.seconds ?? null, lufs, focus, look });
    formats.ffmpeg = tools.version;
    fs.writeFileSync(path.join(sure(stage), "FORMATS.md"), formatsMarkdown({ ...formats, shotsFull: shots, loudnorm }, { modeNotes: mode === "pad" ? ["Every shot is padded (--mode pad)."] : mode === "center" ? ["Every window sits in the middle (--mode center)."] : [], next, program, removed, given: fromCrop, sheets: sheetFiles, followed }), NEW);
    const written = writtenOf(kept);
    Object.assign(formats, written);
    fs.writeFileSync(path.join(sure(stage), "formats.json"), toJson(formats, 2) + "\n", NEW);
    if (!entire) fs.writeFileSync(path.join(sure(stage), "crop.json"), sealed(crop, written), NEW);
    // A signal that came while ffprobe read the files kept, or while the
    // end's own work held the event loop, is heard before the files move
    // in (folder.js turn()), and a video that changed since the run's last
    // look at it is said to have.
    await turn();
    sameGiven(video);
    finishStage(stage, removed, folder);
    return { dir, plan: false, formats, crop, sheets: sheetFiles, fps: rateValue(groups[0].rate), next, program, removed, followed, given: Boolean(given), fromCrop };
  } catch (err) {
    throw refusedWrite(err, dir, drop(stage));
  }
}

module.exports = { reframe, slug, defaultOut, cutsFrom, givenCuts, pickFolder, readArguments, variableNote, gapNotes, heldPicture, heldNote, jumpNote };
