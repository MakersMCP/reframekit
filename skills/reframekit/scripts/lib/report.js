"use strict";

// formats.json for tools and FORMATS.md for people and coding agents:
// every file with its size, length and loudness, what was cut and why,
// the limits each file was checked against with the page and the day
// they were read, the parameters that render again, and last the shots and
// what each window does.

const { SOURCES, sizeWords } = require("./places");
const { windowLabel } = require("./sheet");
const { moves } = require("./plan");
const { partWords } = require("./part");
const { focusWords, pageWords, howWords, names } = require("./focus");
// A name an earlier run's formats.json or the folder gives, a note and what
// a check found, as Markdown on one line (kit lessons 3.18).
const { soFar, rateWords } = require("./render");
const { md, escaped, HIDES } = require("./text");

const r2 = (x) => Math.round(x * 100) / 100;
const r3 = (x) => Math.round(x * 1000) / 1000;
const secs = (t) => `${Number(t).toFixed(2)} s`;
// Sizes as the places' limits are read: a thousand bytes to a KB, a
// million to a MB.
const size = (bytes) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(2)} GB` : bytes >= 1e6 ? `${(bytes / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`);
// A limit as its page gives it, 300 MB, 4 GB, 75 KB, or as a run asks for it, 0.5 MB.
const limitSize = (bytes) => {
  const [unit, n] = bytes >= 1e9 ? ["GB", bytes / 1e9] : bytes >= 5e5 ? ["MB", bytes / 1e6] : ["KB", bytes / 1e3];
  return `${Math.round(n * 100) / 100} ${unit}`;
};
// At most this many shots in the table at the end of FORMATS.md.
const TABLE_ROWS = 200;

function shotsSummary(shots) {
  return shots.map((s) => ({
    n: s.n,
    start: s.start,
    end: s.end,
    cut: s.cut,
    windows: Object.fromEntries(Object.entries(s.windows).map(([key, w]) => [key, { mode: w.mode, keeps: w.keeps ?? null, moves: moves(w) }])),
  }));
}

function limitsOf(places) {
  return Object.fromEntries(places.map((p) => [p.name, p.limits || {}]));
}

function sourcesOf(places, extra = []) {
  const keys = new Set(extra);
  for (const p of places) for (const rule of Object.values(p.limits || {})) for (const one of [rule, rule && rule.own]) if (one && one.source) keys.add(one.source);
  return Object.fromEntries([...keys].filter((k) => Object.hasOwn(SOURCES, k)).map((k) => [k, SOURCES[k]]));
}

function formatsJson({ version, video, sourceFile = null, sourceBytes = null, info, picture, mode, pad, files, shots, cover, places, notes, fps, trim = true, seconds = null, lufs = -14, focus = null, look = [], written = {}, hashes = {} }) {
  return {
    reframekit: version,
    video,
    // The part of the video the files are of, where they are not of the whole.
    // Every second here is the video's own but the files' lengths.
    ...(info.part ? { from: r3(info.part.from), to: r3(info.part.to) } : {}),
    source: {
      // Where the video is from this folder, and its size.
      file: sourceFile,
      bytes: sourceBytes,
      width: info.video.displayWidth,
      height: info.video.displayHeight,
      fps: r2(info.video.fps),
      seconds: r2(info.duration),
      rotation: info.video.rotation,
      // Its sound, and of several tracks which of them the files have.
      sound: info.audio ? { codec: info.audio.codec, sampleRate: info.audio.sampleRate, channels: info.audio.channels, ...(info.audioTracks > 1 ? { tracks: info.heard.map(({ track }) => track), of: info.audioTracks } : {}) } : null,
      ...(info.emptyTracks ? { emptyTracks: info.emptyTracks } : {}),
      picture: [picture.x, picture.y, picture.w, picture.h],
    },
    mode,
    pad: pad.kind === "color" ? pad.hex : "blur",
    fps,
    lufs,
    trim,
    seconds,
    cover,
    // What focus came to, and what the look pages show, as in crop.json.
    ...(focus ? { focus } : {}),
    ...(look.length ? { look } : {}),
    files,
    shots: shotsSummary(shots),
    limits: limitsOf(places),
    sources: sourcesOf(places),
    notes,
    written,
    hashes,
  };
}

// Whether a file of the folder was made from the video before it changed:
// the size it was made from is not the size the video has now.
const madeBefore = (f, r) => typeof f.videoBytes === "number" && typeof r.source.bytes === "number" && f.videoBytes !== r.source.bytes;

// A word for the shell a command is run in: as it is, or quoted, for the
// program a run suggests starts with (reframekit.js program()), a path the
// person or the runner chose, which no input names. A POSIX shell takes
// single quotes. On Windows the command is run by cmd,
// by PowerShell (Codex and Cursor), or by Git Bash (Claude Code), and a
// word goes as it is only when it holds none of the signs any of them
// reads: a # starts a comment in PowerShell, a comma splits a word in cmd,
// a backslash escapes the next letter in Git Bash. Otherwise it goes in
// double quotes, which all three take, unless one of them would still
// read something inside them: a $ or a backtick, which PowerShell and Git
// Bash expand there, a %, as cmd replaces the name of one of its
// variables between two of them there with its value, as %USERNAME%, a
// double quote, straight or curly, which ends such a string, and a double
// or a last backslash, which Git Bash takes for an escape. Such a word
// goes in single quotes, which PowerShell and Git Bash take as they are,
// each single quote in it doubled as PowerShell reads it. Git Bash reads a
// doubled quote otherwise, so a name that also holds one does not reach it
// whole, but nothing in it runs. cmd takes no single quotes: there such a
// name is typed in double quotes, as README says, which keep it as it is
// unless it holds one of cmd's variables between two % signs.
const quote = (word, platform = process.platform) => {
  const text = String(word);
  if (platform === "win32") {
    if (/^[\w.:/-]+$/.test(text)) return text;
    if (/[$`%"\u201c\u201d\u201e]|\\\\|\\$/.test(text)) return `'${text.replace(/['\u2018\u2019\u201a\u201b]/g, "$&$&")}'`;
    return `"${text}"`;
  }
  return /^[\w@%+=:,./-]+$/.test(text) ? text : `'${text.replace(/'/g, "'\\''")}'`;
};

// Text as Markdown code: in a run of backticks one longer than the longest
// run in it, as CommonMark reads a code span, with a space inside when it
// starts or ends with a backtick, so a command whose names hold backticks
// shows whole and copies as it is. A line break, which would end the span
// and start a line of its own, stands as its escape, as in the path of a
// kit installed under a folder of such a name.
const codeSpan = (text) => {
  const value = escaped(text);
  const fence = "`".repeat(Math.max(0, ...(value.match(/`+/g) || []).map((run) => run.length)) + 1);
  const pad = /^`|`$/.test(value) ? " " : "";
  return `${fence}${pad}${value}${pad}${fence}`;
};

// The parameters that render the folder's crop.json again, as the JSON
// object --params-once reads: the video, the crop.json in the folder, the
// places, the folder and the brand kit by their paths from the folder the
// run was started in (reframe.js gives them so, folder.js fromStart()),
// the part of the video the run was of, though crop.json holds that too, and
// the options of this run that it does not hold, so the files
// come out as this run made them: what goes behind a padded picture, the
// length in seconds, the loudness and the frame rate. crop.json's path is
// the folder's and its name, after the separator of the system the run is
// for, with the separators that end the folder's path taken off first: /
// on POSIX, where a backslash is a letter of a name, as in a folder named
// x\, and \ or / on Windows. A plan made with --mode fit needs no mode,
// since its crop.json says fit. As parameters, no name stands in a command
// a shell reads: the command that runs them is the program and
// --params-once with a file of the reader's own (runWith()), which
// reframekit 0.1.5 gave as a command line holding every name, quoted for
// a shell, where cmd on Windows takes no single quotes, so the & of a
// video named a$&calc&.mp4 would have started calc there.
function nextParams({ video, dir, places, windows = true, pad = null, brand = null, from = null, to = null, seconds = null, trim = true, lufs = null, tracks = null, fps = null, mb = null, lines = null, cover = null, platform = process.platform }) {
  const crop = platform === "win32" ? `${dir.replace(/[\\/]+$/, "")}\\crop.json` : `${dir.replace(/\/+$/, "")}/crop.json`;
  const next = { video, ...(windows ? { crop } : {}), for: places.join(","), out: dir };
  if (mb) next.mb = mb;
  if (lines) next.resolution = `${lines}p`;
  if (from !== null) next.from = from;
  if (to !== null) next.to = to;
  if (brand) next.brand = brand;
  if (pad) next.pad = pad;
  if (seconds !== null && seconds !== undefined) next.seconds = seconds;
  if (trim === false) next["no-trim"] = true;
  if (lufs !== null && lufs !== undefined) next.lufs = lufs;
  if (tracks) next["sound-tracks"] = tracks.map((n) => n + 1).join(",");
  if (fps) next.fps = String(fps);
  if (!windows && cover !== null) next.cover = cover;
  return next;
}

// Such parameters on one line, as JSON writes them with a space after each
// colon and comma, and with every character that acts on a terminal or
// hides in text, and a backtick, as its \u escape, which JSON reads as that
// character, so a name keeps whatever it holds and the line can be copied
// whole from a terminal and from FORMATS.md.
const ESCAPED = new RegExp(`\`|${HIDES}`, "gu");
const paramsLine = (object) =>
  `{${Object.entries(object)
    .map(([key, value]) => `${JSON.stringify(key)}: ${JSON.stringify(value)}`)
    .join(", ")}}`.replace(ESCAPED, (ch) => [...Array(ch.length).keys()].map((k) => `\\u${ch.charCodeAt(k).toString(16).padStart(4, "0")}`).join(""));

// How a reader renders with such parameters: written to a file of its own
// and given to the program the way this run was started (reframekit.js
// program()) with --params-once, which reads that file and removes it.
const runWith = (program) => `${program} --params-once <that file>`;

// Why loudnorm worked dynamically on a sound, as the run found it
// (render.js loudnormInput()), in the words that follow "as it does on".
const DYNAMIC = {
  peaks: "sound whose sharp peaks stand far over its loudness",
  wide: "a sound whose loudness range measures more than 20 LU",
};

// The words for a file whose sound was set again asking for another
// loudness: what the first try measured, and so which way it was moved.
// Where loudnorm worked dynamically on a try that came out short, why, as
// the run found it (`why`), when it found one.
function setAgain(f, target, why = null) {
  const first = f.firstTry;
  if (!first || typeof first.lufs !== "number") return `${f.file}'s sound was set again asking for ${f.aimed.toFixed(1)} LUFS, to measure nearer ${target} LUFS.`;
  if (first.lufs < target && first.normalization === "dynamic") return `${f.file} came out at ${first.lufs.toFixed(1)} LUFS, short of ${target} LUFS: loudnorm worked dynamically on it${Object.hasOwn(DYNAMIC, why || "") ? `, as it does on ${DYNAMIC[why]}` : ""}. So its sound was set again asking for ${f.aimed.toFixed(1)} LUFS.`;
  return `${f.file} came out at ${first.lufs.toFixed(1)} LUFS, ${first.lufs > target ? "louder" : "quieter"} than ${target} LUFS, so its sound was set again asking for ${f.aimed.toFixed(1)} LUFS.`;
}

// The words for the files whose sound loudnorm set dynamically, each by
// why, as the run found it (`loudnorm`, from reframe.js, by file): one gain
// would have put the peaks over the ceiling, the loudness range measured
// wider than 20 LU, or no reason found.
function dynamicText(dyn, loudnorm = {}) {
  const of = (f) => (loudnorm && Object.hasOwn(loudnorm, f.file) ? loudnorm[f.file] : {});
  const by = (why) => dyn.filter((f) => (Object.hasOwn(DYNAMIC, of(f).why || "") ? of(f).why : null) === why);
  const said = [];
  const peaks = by("peaks");
  if (peaks.length) said.push(`For ${names(peaks.map((f) => f.file))} one gain change would have pushed the peaks over the ceiling, so loudnorm worked dynamically there, which narrows the range between quiet and loud a little.`);
  const wide = by("wide");
  if (wide.length) {
    const ranges = wide.map((f) => of(f).lra).filter((x) => typeof x === "number");
    const range = !ranges.length ? null : Math.min(...ranges) === Math.max(...ranges) ? `${Math.min(...ranges).toFixed(1)} LU` : `${Math.min(...ranges).toFixed(1)} to ${Math.max(...ranges).toFixed(1)} LU`;
    said.push(`For ${names(wide.map((f) => f.file))} the sound's loudness range ${range ? `measured ${range}, more than` : "is more than"} the 20 LU reframekit lets loudnorm keep, so loudnorm worked dynamically there, which narrows the range between quiet and loud.`);
  }
  const other = by(null);
  if (other.length) said.push(`For ${names(other.map((f) => f.file))} loudnorm worked dynamically, which narrows the range between quiet and loud a little.`);
  return said.join(" ");
}

// The words for a video that needs no run to be sent, as it is by itself what
// whole.mp4 is (reframe.js sendable()), under the size asked for where one was: each
// encode takes something of a picture, so it is the better file of the two.
function sendableText({ name, bytes, mb, sound, saysPlace, ownData }) {
  return `The video itself ${mb ? `weighs ${size(bytes)}, within the ${mb} MB asked for, and ` : ""}is H.264${sound ? " with AAC" : ""} in ${/\.mov$/i.test(name) ? "a MOV" : "an MP4"} already, which browsers, phones and computers play. ${saysPlace ? "It could go as it is, but it says where it was filmed, which whole.mp4 does not." : ownData ? "It could go as it is, but it has a track of its camera's own data, which can say where it was filmed and which whole.mp4 does not have." : "It can go as it is: whole.mp4 is made anew from it and holds no more."}`;
}

// A size that would do, rounded up.
const wouldText = (bytes) => `${bytes < 1e7 ? Math.ceil(bytes / 1e5) / 10 : Math.ceil(bytes / 1e6)} MB`;

// A file's size beside its limit: with a digit more where both would read the same.
const sizeBeside = (bytes, limit) => (size(bytes) === size(limit) && bytes >= 1e6 && bytes < 1e9 ? `${(bytes / 1e6).toFixed(3)} MB` : size(bytes));

// The words for files that end before the length planned, or whose picture does under a
// sound that goes on.
function shortText(files) {
  const [{ short }] = files;
  if (files.every((f) => typeof f.pictureEnds === "number")) return `${files.length > 1 ? "The pictures of" : "The picture of"} ${files.map((f) => f.file).join(", ")} ${files.length > 1 ? "end" : "ends"} at ${files[0].pictureEnds.toFixed(2)} s, before the ${short.toFixed(2)} s planned: the video's ends before the length its index states.`;
  return `${files.map((f) => `${f.file} is ${f.seconds.toFixed(2)} s`).join(", ")}, shorter than the ${short.toFixed(2)} s planned: the video's picture or sound ends before the length its index states, so the files end there too.`;
}

// The words for a file encoded again to meet its place's file size limit:
// at a lower bit rate for one that came out over the most it takes, in
// two passes with x264, up to five times, and at a steady bit rate for one under
// the least, as LinkedIn takes 75 KB at least, up to three times; and what it came
// to when the last time still missed. One no place could take ended
// as it went over the most, and `overAt` says how many of its seconds were made.
function resizedText(f) {
  const rate = (x) => rateWords(x.bitrate, x.asked);
  const known = (x) => typeof x.firstBytes === "number" && typeof x.limit === "number";
  const ended = (x) => typeof x.overAt === "number" && typeof x.limit === "number";
  // Whose limit: the place's owner, as "the 300 MB Instagram takes", or the run's own.
  const whose = (x) => (x.asked ? "asked for" : `${(typeof x.by === "string" && x.by) || (typeof x.place === "string" && x.place) || "its place"} takes`);
  const times = (x) => (x.rounds === 2 ? "twice" : x.rounds === 3 ? "three times" : `${x.rounds} times`);
  const missed = (x, over) => (typeof f.bytes === "number" && typeof x.limit === "number" && (over ? f.bytes > x.limit : f.bytes < x.limit) ? ` It still came out at ${sizeBeside(f.bytes, x.limit)}.` : "");
  const t = f.twoPass;
  if (t && typeof t.bitrate === "number") {
    // A file within 2% of the limit is encoded again too, for room.
    const over = ended(t) || (known(t) && t.firstBytes > t.limit);
    const came = ended(t) ? `was over the ${limitSize(t.limit)} ${whose(t)} ${soFar(t.overAt)}` : known(t) ? `came out at ${sizeBeside(t.firstBytes, t.limit)}, ${over ? "over" : "within 2% of"} the ${limitSize(t.limit)} ${whose(t)}` : "came out over its place's file size limit, or near it";
    // Its picture had room beside a smaller sound.
    if (t.passes === 0) return `${f.file} ${came}, so its sound was made smaller, ${Math.round(t.sound / 1000)} kb/s, and its picture stayed as it was.`;
    const how = `encoded again${t.passes === 1 ? "" : " in two passes"} at a lower bit rate`;
    const sound = typeof t.sound === "number" ? `, with its sound at ${Math.round(t.sound / 1000)} kb/s` : "";
    // Fewer pixels, where the bits were too few for the picture's own size.
    const fewer = t.ownSize && typeof f.width === "number" && typeof f.height === "number" ? ` Its picture was made smaller for that, ${f.width}x${f.height} in place of ${t.ownSize.width}x${t.ownSize.height}, as so few bits show one of its own size in blocks.` : "";
    // Or a place's own picture, which takes no fewer pixels, with as few bits.
    const poor = typeof t.would === "number" ? ` So few bits show a picture of ${f.width}x${f.height} in blocks, or hardly at all: look at its cover. ${typeof t.asked === "number" ? `About ${wouldText(t.would)} would do, or a shorter part.` : "A shorter part gets more of them."}` : "";
    return `${f.file} ${came}, so it was ${t.nearer ? `${how}, ${times(t)} in all to use the room there is, the largest that fits at ${rate(t)}` : t.rounds > 1 ? `${how}, ${times(t)} in all as it ${over ? "still" : "then"} came out over, the last at ${rate(t)}` : `${how}, ${rate(t)}`}${sound}.${fewer}${poor}${missed(t, true)}`;
  }
  const r = f.raised;
  const came = known(r) ? `came out at ${size(r.firstBytes)}, under the ${limitSize(r.limit)} ${whose(r)} at least` : "came out under the least file size its place takes";
  const how = r.rounds > 1 ? `encoded again at a steady bit rate, padded where the picture needs less, ${times(r)} in all as it still came out under, the last at ${rate(r)}` : `encoded again at a steady ${rate(r)}, padded where the picture needs less`;
  return `${f.file} ${came}, so it was ${how}.${missed(r, false)}`;
}

// The words for how a file was cut to length: at a shot change, just
// before one that falls on its place's limit, on the frame of the video
// after it or in its last tenth of a second (render.js trimFor()), or at
// the limit with a fade. `limits` are its place's, and `part` says the files
// are of a part, whose times are the video's and not the file's.
function trimText(f, { seconds = {}, bytes = {} } = {}, part = false) {
  const t = f.trimmed;
  const where = t.atCut ? (typeof t.before === "number" ? `at ${secs(t.end)}, just before the shot change at ${secs(t.before)}` : `at the shot change at ${secs(t.end)}`) : `at ${secs(t.end)}, with a half second fade, since ${typeof t.least === "number" ? `a shot change before ${t.least} s would leave it shorter than ${f.label} takes` : "no shot change fell in the last 30% of the time allowed"}`;
  const why = t.why === "asked" ? `--seconds asked for ${t.limit} s at most` : seconds.cut ? `${f.label} recommends ${t.limit} s at most, and a longer video would look poor in the ${limitSize((bytes.own || bytes).max)} it takes` : `${f.label} takes ${t.limit} s at most`;
  return `${f.file} ends ${where}${part ? ", in the video's own time" : ""}: ${why}.`;
}

// What the windows go by, in the words before "so look at" or "so check".
// Those of a crop.json given (`given`, their shapes) may have been planned by
// what moves, by focus or by hand, which that file does not say for sure.
function goBy(focus, count, given = [], shapes = 0) {
  if (given.length) return given.length < shapes ? `The ${names(given)} windows are those of crop.json, and the others follow what moves in each shot, not faces or objects` : "The windows are those of crop.json";
  if (!focus) return "The windows follow what moves in each shot, not faces or objects";
  const on = focus.shots.map((s) => String(s.shot));
  if (on.length === count) return `The windows go by the points given${count > 1 ? " in every shot" : ""}`;
  return `In shot${on.length > 1 ? "s" : ""} ${names(on)} the windows go by the points given, in ${count - on.length > 1 ? "the others" : "the other"} by what moves, not faces or objects`;
}

// The sections on focus and on the look pages, as both reports have them.
function focusSection(focus) {
  if (!focus) return [];
  return ["## Focus", "", ...focusWords(focus).map((w) => `- ${md(w)}`), "", "followed.png shows what was followed, each square with its second and a box round it; a dashed box with a ? is where the kit was not sure. Where a square shows something else, plan again with one more point: that second, and where the right thing is then.", ""];
}
function lookSection(look, shots, picture, focus, rest = 0) {
  if (!look.length) return [];
  const more = rest ? ` ${rest} more ${rest === 1 ? "shot has" : "shots have"} no page: give their seconds, up to 8, in look to see them.` : "";
  return ["## Look", "", `${names(look.map((p) => p.page))} ${look.length > 1 ? "show" : "shows"} ${look.length > 1 ? "a frame each" : "a frame"} with a ruler in the video's pixels, to point at what the windows should follow.${more}`, "", ...look.map((p) => `- ${pageWords(p, shots)}`), "", howWords(look, picture, focus), ""];
}

// The picture inside the video's black bars, as formats.json holds it.
const pictureOf = ({ source: { picture: [x, y, w, h] } }) => ({ x, y, w, h });

// The shots, a row each, at most 200 rows.
function shotTable(shots, keys) {
  const lines = [`| Shot | From | To | ${keys.join(" | ")} |`, `| --- | --- | --- | ${keys.map(() => "---").join(" | ")} |`];
  for (const s of shots.slice(0, TABLE_ROWS)) lines.push(`| ${s.n} | ${secs(s.start)} | ${secs(s.end)} | ${keys.map((k) => windowLabel(s.windows[k]).toLowerCase() || "").join(" | ")} |`);
  if (shots.length > TABLE_ROWS) lines.push("", `And ${shots.length - TABLE_ROWS} more shots, which crop.json holds.`);
  return [...lines, ""];
}

// Why each window does what it does (only the padded ones with
// `padsOnly`), at most 200 lines. `given` lists the shapes whose windows
// come from a crop.json given, whose modes may have been set by hand, so
// their pads are given as crop.json's.
function reasons(shots, keys, { given = [], padsOnly = false } = {}) {
  const why = [];
  for (const s of shots) {
    for (const k of keys) {
      const w = s.windows[k];
      if (given.includes(k)) {
        if (w.mode === "pad") why.push(`- Shot ${s.n}, ${k}: padded, as crop.json says.`);
      } else if (w.why && (!padsOnly || w.mode === "pad")) why.push(`- Shot ${s.n}, ${k}: ${w.mode === "pad" && padsOnly ? "padded, " : ""}${w.why}.`);
    }
  }
  if (why.length > TABLE_ROWS) why.splice(TABLE_ROWS, why.length - TABLE_ROWS, `- And ${why.length - TABLE_ROWS} more.`);
  return why.length ? [...why, ""] : [];
}

const LEGEND = "moves: the crop goes with what moves. still: it stays put for the shot. A share is how much of what moves stays inside the crop. padded: the whole picture, smaller, on a blurred copy of itself or a color. whole: the picture already has that shape.";

// How long a video is, and which part of it the run is of (part.js), where it
// is not the whole: its times are those a player shows for the video, and every
// time in the reports is on the same clock.
const lengthText = (part, seconds) => (typeof part.from === "number" && typeof part.to === "number" ? `${partWords(part)} of its ${secs(seconds)}` : secs(seconds));

// What is said in place of the loudness of a file that has none. A file can be
// without a sound track though the video has one, as one of a part that has no
// sound, or have one of silence though it has none (render.js encodeSound()).
const mute = (f) => (f.checks || []).some((c) => c.name === "sound" && /^no sound/.test(c.found));
const quietWords = (f, sound) => (f.silentTrack ? "silent track" : sound && !mute(f) ? "silent" : "no sound");

// options: { modeNotes, next (nextParams()), program, removed, given,
// sheets, followed (whether followed.png is of these windows) }
function formatsMarkdown(r, { modeNotes = [], next = null, program = "reframekit", removed = [], given = [], sheets = ["sheet.png"], followed = Boolean(r.focus) } = {}) {
  const lines = [];
  const made = r.files.filter((f) => !f.earlier);
  const kept = r.files.filter((f) => f.earlier);
  // A run for the video itself, which has one file, no windows and no place's
  // limits, in a folder of its own (places.js).
  const entire = made.length === 1 && made[0].place === "whole";
  const part = typeof r.from === "number" && typeof r.to === "number";
  // The video's name, which is the user's and can hold Markdown, written
  // as the names a folder's files give are (kit lessons 3.18).
  // A file that `seconds` ends before the video does is a part of it too.
  lines.push(entire ? `# ${part || made[0].trimmed ? "A part" : "The whole"} of ${md(r.video)}` : `# ${md(r.video)} for ${made.length} ${made.length === 1 ? "place" : "places"}`, "");
  const s = r.source;
  lines.push(`From ${md(r.video)}: ${entire && s.bytes ? `${size(s.bytes)}, ` : ""}${s.width}x${s.height} at ${s.fps} fps, ${lengthText(r, s.seconds)}${entire ? "" : `, ${r.shots.length} ${r.shots.length === 1 ? "shot" : "shots"}`}${s.sound ? "" : ", no sound"}. ${entire ? "whole.mp4 has all of its picture, in H.264 with 8 bits in 4:2:0, which browsers, phones and computers play." : r.mode === "fit" ? "Each file keeps the picture's own shape (--mode fit), as large as the place's frame allows." : `${goBy(r.focus, r.shots.length, given, Object.keys(r.shots[0].windows).length)}, so look at ${names([...sheets, ...(followed ? ["followed.png"] : [])])} before the files go out.`}`, "");
  lines.push("| File | For | Size | Length | File size | Loudness | Limits |", "| --- | --- | --- | --- | --- | --- | --- |");
  for (const f of r.files) {
    const loud = f.lufs === null || f.lufs === undefined ? quietWords(f, s.sound) : `${f.lufs.toFixed(1)} LUFS, ${f.truePeak.toFixed(1)} dBTP`;
    const fits = f.pass ? (f.checks.some((c) => c.status === "warn") ? "pass, with warnings" : "pass") : `fail: ${f.checks.filter((c) => c.status === "fail").map((c) => c.name).join(", ")}`;
    const also = [f.sameAs ? `a copy of ${md(f.sameAs)}` : "", f.earlier ? "from an earlier run" : ""].filter(Boolean).join(", ");
    // A kept file that could not be measured has what formats.json gave of
    // it, which can lack its size or length.
    const known = (x) => typeof x === "number" && Number.isFinite(x);
    lines.push(`| ${md(f.file)} | ${entire && (part || f.trimmed) ? "A part of the video" : f.label} | ${known(f.width) && known(f.height) ? `${f.width}x${f.height}` : "unknown"} | ${known(f.seconds) ? secs(f.seconds) : "unknown"} | ${size(f.bytes)} | ${loud} | ${fits}${also ? ` (${also})` : ""} |`);
  }
  // A file whose cover is from another moment than the cover time is named
  // with that moment and why: from before the half second fade a file cut
  // where no shot changes ends with, from just before the shot change one
  // is cut at or just before, else from near the end of its picture, for
  // one that is not cut and ends before or at the cover time, or whose
  // picture ends before its sound (render.js).
  const plain = made.filter((f) => !f.poster);
  const early = plain.filter((f) => typeof f.coverAt === "number" && Math.abs(f.coverAt - r.cover) > 0.0005);
  // Those of a place that takes no picture and shows one of the file's frames.
  const posters = made.filter((f) => f.poster);
  const posterWords = () => (posters.length > 1 ? `their frames at ${posters[0].poster} seconds, which App Store Connect shows until you choose others` : `its frame at ${posters[0].poster} seconds, which App Store Connect shows until you choose another`);
  const coverWhy = (f) => {
    const t = f.trimmed;
    if (t && typeof t.end === "number" && Math.abs(f.coverAt - Math.max(0, t.end - (t.atCut ? 0.1 : 0.6))) < 0.0015) return !t.atCut ? "before its half second fade" : typeof t.before === "number" ? `just before it ends, ahead of the shot change at ${secs(t.before)}` : "just before the shot change it ends at";
    return "near the end of its picture";
  };
  // The second of the video, and for a part that of the file too, as a place
  // that takes no picture, such as the App Store, asks for that one.
  const into = (t) => (part ? `, ${secs(t - r.from)} into the file` : "");
  if (plain.length) lines.push("", [`${entire ? `It has a cover next to it, ${plain[0].cover}` : `Each file has a cover next to it, like ${plain[0].cover}`}: the frame at ${secs(r.cover)} of ${part ? "the video" : "that file"}${into(r.cover)}.`, ...early.map((f) => `${f.file}'s cover is from ${secs(f.coverAt)}${into(f.coverAt)}, ${coverWhy(f)}.`), ...(posters.length ? [`${posters.length > 1 ? `The covers of ${names(posters.map((f) => f.file))} are` : `${posters[0].file}'s cover is`} ${posterWords()}.`] : [])].join(" "));
  else if (made.length) lines.push("", `Each file has a cover next to it, like ${made[0].cover}: ${posterWords()}.`);
  if (kept.length) lines.push("", `${names(kept.map((f) => md(f.file)))} ${kept.length === 1 ? "was" : "were"} not made again: ${kept.length === 1 ? "it is" : "they are"} from an earlier run in this folder, for ${kept.length === 1 ? "a place" : "places"} this run was not asked for, and may come from other windows than these. Give ${kept.length === 1 ? "its place" : "their places"} in --for to make ${kept.length === 1 ? "it" : "them"} again.`);
  const before = kept.filter((f) => madeBefore(f, r));
  if (before.length) lines.push("", `${names(before.map((f) => md(f.file)))} ${before.length === 1 ? "was" : "were"} made before ${md(r.video)} changed, so ${before.length === 1 ? "it shows" : "they show"} the video as it was then.`);
  if (removed.length) lines.push("", `Removed from the earlier run in this folder: ${names(removed.map(md))}${removed.some((n) => /^check\.json$|^CHECK\.md$|^reframekit-check-/.test(n)) ? " (its check was of the files made before this run; run reframekit check again)" : ""}.`);
  lines.push("");
  lines.push(...focusSection(r.focus), ...(r.look && r.look.length ? lookSection(r.look, r.shots, pictureOf(r), r.focus) : []));

  lines.push("## Length", "");
  const cut = made.filter((f) => f.trimmed && !f.sameAs);
  const outside = made.filter((f) => f.checks.some((c) => c.name === "length" && /^(fail|warn)$/.test(c.status)));
  for (const f of cut) lines.push(`- ${trimText(f, r.limits[f.place], part)}`);
  for (const f of outside) {
    const c = f.checks.find((x) => x.name === "length");
    const { max, hard, cut: cuts } = (r.limits[f.place] || {}).seconds || {};
    const over = max !== undefined && f.seconds > max;
    // A length its place only recommends is not cut to, and none is filled up.
    const why = !over ? "" : r.trim === false && (hard || f.seconds > cuts) ? ", and --no-trim kept it whole" : c.status === "warn" ? `. ${cuts ? `A file is cut there from ${cuts} s on` : "A file is not cut to a length its place only recommends"}; --seconds keeps it shorter` : "";
    lines.push(`- ${f.file} is ${c.found}, ${c.status === "fail" ? `outside what ${f.label} takes` : `${over ? "longer" : "shorter"} than ${f.label} asks for`} (${c.expected})${why}.`);
  }
  for (const f of made.filter((x) => x.short && !x.sameAs)) lines.push(typeof f.pictureEnds === "number" ? `- The picture of ${f.file} ends at ${secs(f.pictureEnds)}, before the ${secs(f.short)} planned: the video's ends before its stated length.` : `- ${f.file} is ${secs(f.seconds)}, shorter than the ${secs(f.short)} planned: the video's picture or sound ends before its stated length.`);
  if (entire) lines.push(...(cut.length || made.some((x) => x.short) ? [] : [`- The file is as long as the ${part ? "part" : "video"}.`]));
  else if (!cut.length && !outside.length) lines.push(r.trim === false ? "- No file was cut to its place's length (--no-trim), and every file is within it." : `- No file was cut: the ${part ? "part" : "video"} fits every place's length.`);
  else if (!cut.length && r.trim === false) lines.push("- No file was cut to its place's length (--no-trim).");
  lines.push("");

  lines.push("## Sound", "");
  // Files for a place that refuses a video without a sound track (render.js).
  const silent = r.files.filter((f) => f.silentTrack);
  const theirs = silent.length ? `${names(silent.map((f) => f.file))}: App Store Connect refuses a preview without a sound track, so ${silent.length > 1 ? "each has a silent one" : "it has a silent one"}` : "";
  if (!s.sound || (made.length && made.every((f) => f.silentTrack || mute(f)))) {
    const none = s.emptyTracks ? `The video's sound track${s.emptyTracks.length > 1 ? "s" : ""} ${names(s.emptyTracks)} ${s.emptyTracks.length > 1 ? "hold" : "holds"} no sound` : `The video has no sound${s.sound ? " in this part" : ""}`;
    // Where every file has such a track there are no others to speak of.
    lines.push(silent.length && silent.length === r.files.length ? `${none}. App Store Connect refuses a preview without a sound track, so ${silent.length > 1 ? `${names(silent.map((f) => f.file))} each have` : `${silent[0].file} has`} a silent one.` : `${none}, so neither ${entire ? (s.emptyTracks ? "does the file" : "has the file") : `${s.emptyTracks ? "do" : "have"} the files`}${theirs ? `, but for ${theirs}` : ""}.`);
  }
  else {
    const own = made.filter((f) => !f.sameAs && f.lufs !== null);
    // Every file was cut, and no more is known than that nothing is heard till there.
    const before = made.length > 0 && made.every((f) => f.trimmed);
    if (!own.length) lines.push(`${before ? `Nothing is heard in the ${part ? "part" : "video"} before the files end, so they are silent.` : "The sound is silent, so its level was left as it is."} The files carry it as AAC at 48 kHz.`);
    else {
      const dyn = own.filter((f) => f.normalization === "dynamic");
      const over = own.filter((f) => r.lufs !== null && f.truePeak !== null && f.truePeak > -1);
      const lowered = own.filter((f) => f.ceiling !== null && f.ceiling < -2);
      const missed = own.filter((f) => r.lufs !== null && Math.abs(f.lufs - r.lufs) > 0.5);
      const low = Math.min(...own.map((f) => f.lufs));
      const high = Math.max(...own.map((f) => f.lufs));
      const range = low === high ? `${low.toFixed(1)} LUFS` : `${low.toFixed(1)} to ${high.toFixed(1)} LUFS`;
      const hushed = made.filter((f) => f.lufs === null && !f.silentTrack && !mute(f));
      if (r.lufs === null) lines.push(`The sound is at the level it has in the video, with no loudness set, as stereo AAC at 48 kHz: ${own[0].file} measures ${range}. --lufs sets one.`);
      else lines.push(`${hushed.length ? `The sound of each file but ${names(hushed.map((f) => f.file))}, which ${hushed.length > 1 ? "are" : "is"} silent,` : "Each file's sound"} was set to ${r.lufs} LUFS with ffmpeg's loudnorm and encoded as stereo AAC at 48 kHz, then measured again: ${range}, ${over.length ? `with true peaks under -1 dBTP except in ${over.map((f) => `${f.file} (${f.truePeak.toFixed(1)} dBTP)`).join(", ")}` : "every true peak under -1 dBTP"}.`);
      const aimed = own.filter((f) => f.aimed !== null && f.aimed !== undefined);
      if (aimed.length) lines.push("", aimed.map((f) => setAgain(f, r.lufs, r.loudnorm && Object.hasOwn(r.loudnorm, f.file) ? r.loudnorm[f.file].first : null)).join(" "));
      if (missed.length) lines.push("", missed.map((f) => `${f.file} still measures ${f.lufs.toFixed(1)} LUFS after the last try, more than half a unit from ${r.lufs} LUFS${f.heldByPeak ? ": a try nearer it put the true peak over -1 dBTP and was set aside" : ""}.`).join(" "));
      if (lowered.length) lines.push("", `The AAC encoder rounds the waveform and lifts its peaks, so for ${names(lowered.map((f) => f.file))} loudnorm held them under a lower ceiling (${lowered.map((f) => `${f.ceiling.toFixed(1)} dBTP`).join(", ")}) until the encoded file stayed under -1 dBTP.`);
      if (r.lufs !== null) lines.push("", dyn.length ? dynamicText(dyn, r.loudnorm) : "One gain change did it, so the mix is unchanged.");
    }
  }
  lines.push("");

  // Every file of the table, copies and kept files too: a copy is checked
  // against its own place, and can fail where the file it copies passes
  // (Reels takes 3 s at least, TikTok any length). A copy's rows that are
  // those of the file it copies are given once, under that file.
  const odd = (c) => c.status === "warn" || c.status === "fail";
  const same = (c, d) => c.name === d.name && c.status === d.status && c.found === d.found && (c.expected || "") === (d.expected || "");
  const rows = [];
  let shared = false;
  for (const f of r.files) {
    const source = f.sameAs ? r.files.find((g) => g.file === f.sameAs) : null;
    for (const c of f.checks.filter(odd)) {
      if (source && source.checks.some((d) => same(c, d))) shared = true;
      else rows.push(`- ${md(f.file)}, ${c.name}: ${c.status}, ${md(c.found)}${c.expected ? ` (asked for: ${c.expected})` : ""}.`);
    }
  }
  lines.push("## Checks", "");
  // A preview's page asks for no shape but by its size, and for nothing on where
  // the index stands.
  const has = (name) => r.files.some((f) => f.checks.some((c) => c.name === name));
  const what = [has("shape") && "shape", "size", "frame rate", "length", "file size", "codecs", has("index first") && "how the MP4 is laid out"].filter(Boolean);
  lines.push(`${entire ? "The file was measured" : "Every file was measured against its place's limits"}: ${what.slice(0, -1).join(", ")} and ${what[what.length - 1]}. Loudness, black, still and silent stretches are launch-film's check's job.`, "");
  if (!r.files.some((f) => f.checks.some(odd))) lines.push("Every check passed.");
  lines.push(...rows);
  if (shared) lines.push("", "A copy's warnings and failures that are those of the file it copies are given once, under that file.");
  lines.push("");

  if (r.notes.length || modeNotes.length) {
    lines.push("## Notes", "");
    for (const n of [...modeNotes, ...r.notes]) lines.push(`- ${md(n)}`);
    lines.push("");
  }

  // What the video itself was held to is the size asked for, not a place's limits.
  const asked = entire && r.limits.whole && r.limits.whole.bytes ? r.limits.whole.bytes.max : 0;
  if (asked) lines.push("## File size", "", `It was to have at most ${limitSize(asked)}, ${asked.toLocaleString("en-US")} bytes, and has ${made[0].bytes.toLocaleString("en-US")}.`, "");
  if (!entire) lines.push(...limitsSection(r));

  lines.push("## Change it", "");
  if (entire) lines.push(`- Its file size: ${codeSpan('"mb": 10')} in the parameters below keeps it under 10 MB. A shorter part of the video, by from and to, keeps more of its quality in the same megabytes${made[0].fps > 30.5 ? ", and so do fewer frames a second, by fps" : ""}.`, `- Its picture: ${codeSpan('"resolution": "720p"')} gives it 720 lines at most, counted on its shorter side.`);
  else if (r.mode === "fit") lines.push("- These files keep the picture's shape, as crop.json's top mode, fit, says. To crop or pad each shot to each place's shape instead, set that mode to windows and render again with the parameters below: crop.json holds the windows planned for each shot.");
  else {
    lines.push("- Move a window: edit its path in crop.json (seconds, then x and y of the window's top left corner in the video's pixels, and its width there as a fourth number to zoom).");
    lines.push("- Show a shot whole: set its window's mode to pad. Crop it instead: set mode to follow.");
    lines.push("- Switch between crop and pad inside a shot: split it in crop.json into two shots, each with its own windows.");
  }
  lines.push(`- The cover: add the moment it shows, in seconds, to the parameters below, as ${codeSpan('"cover": 4.5')}.`);
  if (next) lines.push(`- Then render again, from the folder this run was started in: write the parameters below to a new file and run ${codeSpan(runWith(program))}, which reads that file and removes it before it starts. They have the options this run had.${entire ? "" : " Without crop a run plans afresh, which it does not do over a crop.json edited by hand."}`, "", "```json", paramsLine(next), "```");
  lines.push("");

  if (entire) return lines.join("\n").replace(/\n+$/, "") + "\n";
  lines.push("## Shots", "");
  const keys = Object.keys(r.shots[0].windows);
  if (keys.length && r.mode !== "fit") lines.push(...shotTable(r.shotsFull, keys), LEGEND, "", ...reasons(r.shotsFull, keys, { given, padsOnly: true }));
  else lines.push(`${r.shots.length} ${r.shots.length === 1 ? "shot" : "shots"}, starting at ${r.shots.slice(0, TABLE_ROWS).map((x) => secs(x.start)).join(", ")}${r.shots.length > TABLE_ROWS ? " and more" : ""}.`, "");
  return lines.join("\n").replace(/\n+$/, "") + "\n";
}

// Each place's limits, with the page each comes from.
function limitsSection(r) {
  const lines = ["## Limits", ""];
  lines.push("| Place | Length | File size | Frame rate | Other | Source |", "| --- | --- | --- | --- | --- | --- |");
  for (const f of r.files) {
    const L = r.limits[f.place] || {};
    const len = L.seconds ? [L.seconds.min !== undefined ? `${L.seconds.min} s` : "", L.seconds.max !== undefined ? `${L.seconds.max} s` : ""].filter(Boolean).join(" to ") : "";
    // The place's own, and beside it what the run asked for where that is less.
    const { min: least = 0, asked = 0, own: most = asked ? null : L.bytes, max = 0 } = L.bytes || {};
    const own = most ? `${least ? `${limitSize(least)} to ` : ""}${limitSize(most.max)}` : least ? `${limitSize(least)} at least` : "";
    const bytes = asked ? `${own || "none given"}; ${limitSize(max)} asked for` : own;
    const fps = L.fps ? (L.fps.min === undefined ? `${L.fps.max} at most` : `${L.fps.min} to ${L.fps.max}`) : "";
    const other = [L.exact ? sizeWords(L.exact.sizes) : "", L.sound ? "a sound track" : "", L.shape ? L.shape.what : "", L.videoBitrate ? `${L.videoBitrate.max / 1e6} Mb/s` : "", L.width ? `${L.width.max} px wide` : "", L.side ? `sides ${L.side.min} to ${L.side.max} px` : "", L.pixels ? L.pixels.what : ""].filter(Boolean).join(", ");
    const sources = [...new Set(Object.values(L).flatMap((x) => (x ? [x.source, x.own && x.own.source] : [])).filter((k) => typeof k === "string" && Object.hasOwn(SOURCES, k)))];
    lines.push(`| ${f.label} | ${len || "none given"} | ${bytes || "none given"} | ${fps || "none given"} | ${other} | ${sources.map((k) => `[${SOURCES[k].name}](${SOURCES[k].url})`).join(", ") || "general checks only"} |`);
  }
  const read = [...new Set(Object.values(r.sources).map((source) => source.read))].sort();
  lines.push("");
  lines.push(`A KB here is a thousand bytes and a MB a million, so a file under "300 MB" is under 300,000,000 bytes, the stricter reading of each place's limit.${read.length ? ` Each page was read on ${[read.slice(0, -1).join(", "), ...read.slice(-1)].filter(Boolean).join(" or ")}. A place can change its limits at any time.` : ""}`, "");
  const extra = limitNotes(r);
  if (extra.length) lines.push(...extra.map((n) => `- ${n}`), "");
  return lines;
}

function limitNotes(r) {
  const seen = new Set();
  const out = [];
  for (const f of r.files) {
    const L = r.limits[f.place] || {};
    for (const rule of Object.values(L)) {
      if (rule && rule.note && !seen.has(rule.note)) {
        seen.add(rule.note);
        out.push(`${f.label}: ${rule.note[0].toLowerCase()}${rule.note.slice(1)}`);
      }
    }
  }
  return out;
}

// options: { video, info, shots, shapes, cover, notes, mode, sheets, next
// (nextParams()), program, rendered, before (those of them made before the
// video changed), given, posters (the places whose cover is a frame at a second of
// the file, places.js), covered (whether a place has the picked one) }
function planMarkdown({ video, info, picture = null, shots, shapes, cover, notes, mode, sheets, next, program = "reframekit", rendered = [], before = [], given = [], focus = null, look = [], rest = 0, followed = false, posters = [], covered = true }) {
  const lines = [];
  const files = sheets.pages.map((s) => s.file);
  lines.push(`# The plan for ${md(video)}`, "");
  lines.push(`${info.video.displayWidth}x${info.video.displayHeight}, ${lengthText(info.part || {}, info.duration)}, ${shots.length} ${shots.length === 1 ? "shot" : "shots"}. Nothing was rendered for this plan.`, "");
  const frames = sheets.many ? "one of its frames" : shots.some((s) => s.end - s.start < 1.2) ? "one to three of its frames (one for a shot under 1.2 s)" : "three of its frames";
  lines.push(`Look at ${names(files)}: ${sheets.note ? `${sheets.drawn} of the shots` : "every shot"}, with each shape's window drawn on ${frames}. ${goBy(focus, shots.length, given, Object.keys(shapes).length)}, so check that each one holds what matters.${followed && !focus ? " followed.png shows what focus followed for them." : ""}${sheets.note ? ` ${sheets.note}` : ""}`, "");
  if (mode === "fit") lines.push("With --mode fit the windows are not used: every file keeps the picture's shape, as large as each place's frame allows. crop.json says so with its top mode, and renders that way with --crop; set that mode to windows to render the windows instead.", "");
  const poster = posters.length ? [`The ${posters.length > 1 ? "covers" : "cover"} of ${names(posters.map((place) => `${place.name}.mp4`))} will be the frame at ${posters[0].poster} seconds of the file, which App Store Connect shows until you choose another.`] : [];
  lines.push([...(covered || !poster.length ? [`The covers will be the frame at ${secs(cover)}.`] : []), ...poster].join(" "), "");
  lines.push(...focusSection(focus), ...lookSection(look, shots, picture, focus, rest));
  if (rendered.length) lines.push(`The files of an earlier render are still in this folder (${names(rendered.map(md))}). They were made before this plan; rendering it replaces those of the places it renders.${before.length ? ` ${names(before.map(md))} ${before.length === 1 ? "was" : "were"} made before ${md(video)} changed.` : ""}`, "");
  if (notes.length) {
    lines.push("## Notes", "");
    for (const n of notes) lines.push(`- ${md(n)}`);
    lines.push("");
  }
  lines.push("## Next", "");
  if (mode !== "fit") {
    lines.push("- To move a window, edit its path in crop.json: [seconds, x, y], the window's top left corner in the video's pixels. One point holds it still; more points glide through them. A fourth number is the window's width there.");
    lines.push("- To show a shot whole, set its window's mode to pad; to crop it, set mode to follow. To switch inside a shot, split it into two shots in crop.json.");
  }
  lines.push(`- Then render, from the folder this plan was started in: write the parameters below to a new file and run ${codeSpan(runWith(program))}, which reads that file and removes it before it starts.`, "", "```json", paramsLine(next), "```", "");
  const keys = Object.keys(shapes);
  lines.push("## Shots", "");
  lines.push(...shotTable(shots, keys), LEGEND, "", ...reasons(shots, keys, { given }));
  return lines.join("\n").replace(/\n+$/, "") + "\n";
}

module.exports = { lengthText, quietWords, formatsJson, formatsMarkdown, planMarkdown, sourcesOf, nextParams, paramsLine, runWith, madeBefore, quote, codeSpan, size, limitSize, resizedText, sendableText, shortText };
