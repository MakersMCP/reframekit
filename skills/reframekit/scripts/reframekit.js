#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const version = require("./lib/version");
const { PLACES, NAMES, parsePlaces, heldTo, askedMb, MB_LEAST, MB_MOST, askedLines, LINES_LEAST, WHOLE_MOST, shapeOf, shapeWords } = require("./lib/places");
const { SECONDS_LIST, normHex } = require("./lib/hints");
const { askedPart, partWords, timeWords } = require("./lib/part");

const USAGE = `Usage: reframekit <video> [options]
       reframekit <video> --plan [options]
       reframekit check <folder|formats.json|file.mp4|file.gif> [options]
       reframekit --params - | --params-once <file> | --params <file>

Turns one finished video into the version each place takes: 9:16 for
TikTok, Reels and Shorts, 4:5 for the feeds, 1:1, and 16:9 for YouTube, X
and LinkedIn, of the whole video or of a part of it. The crop follows what
moves in each shot (not faces), and a shot whose action is too wide for the
crop is padded instead. Each file is cut at a shot change to the place's
length, kept under its file size limit and set to -14 LUFS. Writes one MP4
and a cover per place, crop.json (a window per shot and shape, to edit),
sheet.png (every window on its frames), formats.json and FORMATS.md. With
focus the windows follow the thing pointed at instead: a ball, a person, a
product, a corner.

With --for readme it makes a GIF instead, for the README of a repository: as
wide and as smooth as the megabytes asked for allow, letters kept sharp.

With --for whole, or with --mb or --resolution and no --for, it makes the
video itself as an MP4 that browsers, phones and computers play, under the
megabytes asked for, as a chat, a mail or an issue takes it: all of its
picture, black bars too, in its own size, or in a smaller one where so few
megabytes would leave that in blocks, its sound at the level it has.

Options:
  --for <places>     any of tiktok, reels, shorts, youtube, x, linkedin,
                     feed, square, or all of these (the default without
                     --mb and --resolution); the shops
                     etsy, shopify, ebay, google-shopping, amazon, trendyol,
                     tiktok-shop, or all of them with shops; pinterest; the
                     App Store's app previews appstore-iphone,
                     appstore-ipad and appstore-mac; or a size such as
                     1080x1350, comma separated, 12 at most. etsy, shopify,
                     ebay and amazon keep the video's shape, and so do x and
                     linkedin where it is not wider than high: give
                     1920x1080 for a wide file of such a video. readme,
                     alone, makes a GIF, and whole, alone, the video itself
  --mode <mode>      follow (default), center, pad (the whole picture on a
                     blurred copy or a color) or fit (keep the picture's
                     shape, only fit each place's limits)
  --pad <what>       behind a padded picture: blur (default), black, white,
                     a color like '#0f172a' (quoted, or the shell drops it)
                     or 0f172a, or brand (needs --brand)
  --brand <path>     an easybrandkit folder, its brand.json or _brand.yml:
                     padded pictures sit on the page's background color
  --crop <file>      render the windows of an edited crop.json; those of a
                     shape it has none of are planned for its shots
  --cuts <list|file> the shot changes, as seconds (3.2,7.5) or a JSON file:
                     seconds, { "fps", "cuts" }, a launch-film timeline or
                     easyscreenshotkit's steps.json; they replace the cuts
                     found, so give them all (default: found)
  --steps <file>     easyscreenshotkit's steps.json, for a demo whose
                     steps.json is not next to it
  --close <size>     how large the window is where focus points: medium
                     (default), near, wide (the largest window of the
                     shape) or its height in lines of the video, e.g. 480
  --steady <time>    how calm it moves there: 0.2 to 3 seconds of smoothing
                     (default: 0.6)
  --look <times>     the moments look.png shows, up to 8, e.g. 3,12.5
                     (default: one of each shot)
  --from <time>      the part of the video to use: where it begins and where
  --to <time>        it ends, as a player shows them, e.g. 12:30 and 13:15.
                     One alone goes to the video's end, or from its start.
                     Every other time, given or written, counts from the
                     video's own beginning too
  --seconds <time>   keep at most this long in every file, cut at a shot
                     change, e.g. 30 or 1:30
  --no-trim          never cut a file to a place's length; say it is over.
                     A GIF is cut to a minute without it, and may have 3
  --lufs <n>         loudness target, -40 to -5 (default: -14, and for the
                     video itself the level it has)
  --sound-tracks <n> which of the video's sound tracks to use, such as 2, or
                     1,2 for two as one (default: those a player plays
                     together)
  --fps <n>          frame rate of the files, 10 to 60 (default: the
                     video's, kept between 23 and 60, and for the video
                     itself its own, 60 at most); an app preview's is 30 at
                     most. Of a GIF: the most frames a second it has,
                     5 to 50 (default: 25), as its size allows
  --cover <time>     the moment the covers show (default: picked, and
                     5 seconds into an app preview)
  --mb <n>           the most megabytes each file may weigh, 0.5 to 10000,
                     where its place does not take less; without --for the
                     video itself is made, as with --for whole. Of a GIF:
                     0.5 to 10 (default: 5)
  --resolution <n>   of the video itself, which it makes alone too: the most
                     lines its picture may have, counted on its shorter
                     side, such as 1080p or 720p, 144 to 4096 (default: its
                     own)
  --area <place>     of a GIF: the part of the picture it shows, in the
                     video's pixels, its left and top edge and then its
                     size, such as '700,60 2080x1580' (default: all of it)
  --waits <time>     of a GIF: the most seconds a wait in the recording
                     stays, where nothing changes but a caret, a spinner or
                     a counter, 0.3 to 30 (default: all of them)
  --skip <times>     of a GIF: stretches of the video to leave out, such as
                     19-22.5 or 1:05-1:20,1:31-1:34
  --out <dir>        where to save (default: ./reframekit-<video name>, or
                     ./reframekit-gif-<video name> for a GIF and
                     ./reframekit-whole-<video name> for the video itself,
                     with the part's times, as -12m30s-13m15s). A folder of an
                     earlier run of the same video is used again: the files
                     this run makes are replaced, the other places' files
                     kept, and a crop.json edited by hand is only rendered
                     with --crop, never planned over
  --plan             only plan: crop.json, sheet.png, look.png and
                     FORMATS.md, no MP4. Of a GIF: sheet.png with moments
                     of the video, to choose --from and --to by, and
                     look.png with a ruler, to choose --area by
  --json             print formats.json (or crop.json, or check.json)
  --dry-run          check the arguments and the folder, and say what would
                     be made or why the run would stop, without reading
                     the video or starting ffmpeg
  -h, --help         show this help
  -v, --version      show the version

Check options:
  --for <places>     the places to check a lone MP4 against (default: the
                     places of its shape; a GIF's is readme); with a folder,
                     only these
  --captions <file>  an ASS, SRT or WebVTT file burned into the video: its
                     timing is checked, and an ASS file's text against
                     each 9:16 place's safe area
  --out <dir>        where CHECK.md and check.json go (default: the folder
                     checked, or reframekit-check-<name> next to an MP4)
  --json, --dry-run  as for a run: print check.json, or say where CHECK.md
                     would go, or why the check would stop, measuring nothing
  It exits with 1 when a file fails a place's limits.

The options can come as one JSON object instead, alone on the command
line: --params - reads it from stdin, --params-once <file> reads it from
a file and removes the file once it takes them, before any other work,
leaving a file it refuses as it was, and --params <file> reads it and
keeps the file. Such a file is read only as a regular file, not a link,
owned by the user who runs reframekit, which is not checked on Windows.
Its members are command (reframe, the default, or check), video, target
(what check measures), plan (true or false) and each option by its
flag's name without the two dashes, as {"video": "film.mp4", "for":
"tiktok,square", "lufs": -16}: for takes a text or a list of places,
from, to, seconds, cover, lufs, fps, close, steady, mb, resolution and
waits a text or a number, look and sound-tracks those or a list, and a
switch true or false. On the command line -- ends the options: the word
after it is the video, or what check measures, also one whose name starts
with a dash.

focus is a member of the parameters only: a point, or a list of up to 40,
each {"at": 2, "x": 1400, "y": 620}, a second of the video and a place in
its picture, in pixels as look.png's ruler counts them. What is there is
followed from that second on, back to the start of its shot too, to the
shot's end or the next point. "w" and "h" give its size, x and y its
middle; "hold": true stays on the place; "close" is that point's own.
A point can be one text too, "2 1400,620", with its size, hold and close
after it where it has them: "7.3 1420,560 90x210 near", "0 640,360 hold".
followed.png shows what was followed: where it went wrong, give one more
point there and look again.

Needs Node 22 or newer and ffmpeg 4.4 or newer in a build made with
--enable-gpl, as Ubuntu's is; set FFMPEG_PATH and FFPROBE_PATH to pick them.`;

// Each option by its flag's name without the two dashes, as the parameters
// of --params name it too (see lib/params.js).
const VALUED_NAMES = ["for", "mode", "pad", "brand", "crop", "cuts", "steps", "close", "steady", "look", "from", "to", "seconds", "lufs", "sound-tracks", "fps", "cover", "mb", "resolution", "area", "waits", "skip", "out", "captions"];
const SWITCH_NAMES = ["plan", "json", "dry-run", "no-trim"];
const VALUED = new Set(VALUED_NAMES.map((n) => `--${n}`));
const SWITCHES = new Set(SWITCH_NAMES.map((n) => `--${n}`));
// The options whose value the parameters may give as a JSON number too: a
// time as seconds, the loudness, the frame rate, the window's or the picture's
// lines and the megabytes as that number.
const NUMBERS = new Set(["from", "to", "seconds", "cover", "lufs", "fps", "close", "steady", "mb", "resolution", "waits"]);
const MODES = ["follow", "center", "pad", "fit"];
const COMMANDS = ["reframe", "check"];
// The longest path a value may give: no file's path is longer, as Linux's
// PATH_MAX of 4096 bytes counts the NUL that ends it, so a value past it
// names no file (lib/paths.js).
const { PATH_MOST, RUN_ROOM, OUT_ROOM, OUT_MOST, REPORT_ROOM, longName, nameRefused, diskRefused, asWritten, pathRefused, pathSize } = require("./lib/paths");
// The longest --for: a text of places, or a list of them with a comma
// between each two, at most 12 places, which fit many times over.
const FOR_MOST = 4096;
// The longest --cuts given as seconds, past which they go in a JSON file.
const CUTS_TEXT_MOST = 1048576;
const { cut, cutJson } = require("./lib/params");
const { tracksAsked, inWords } = require("./lib/tracks");

// Seconds from "32", "32.5s", "1:05.5" or "1:02:03", to the millisecond,
// so 1:59.99 is 119.99 and not the sum's 119.99000000000001. The seconds
// after a colon, and the minutes between two, are under 60: 1:99 is a
// time mistyped, not 2:39. A number, as the parameters can give one, is
// that many seconds, and one under 0 is refused in the same words.
function parseTime(name, value) {
  let t = NaN;
  if (typeof value === "number") t = value >= 0 ? value : NaN;
  else {
    const text = String(value).trim();
    let m;
    const under60 = (field) => (Number(field) < 60 ? Number(field) : NaN);
    if ((m = /^(\d+(?:\.\d+)?)s?$/i.exec(text))) t = Number(m[1]);
    else if ((m = /^(\d+):(\d{1,2}(?:\.\d+)?)$/.exec(text))) t = Number(m[1]) * 60 + under60(m[2]);
    else if ((m = /^(\d+):(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/.exec(text))) t = Number(m[1]) * 3600 + under60(m[2]) * 60 + under60(m[3]);
  }
  if (!Number.isFinite(t)) throw new Error(`${name} takes a time such as 30, 30.5s or 1:05, not ${cut(value)}`);
  return Math.round(t * 1000) / 1000;
}

// The characters makersmcp refuses in a path, and how reframekit writes
// each, and the one writer of every line it prints (lib/text.js); JSON on
// stdout with the characters that act on a terminal as escapes
// (lib/json.js).
const { UNPRINTABLE, escaped, terminal } = require("./lib/text");
const { toJson } = require("./lib/json");
const { readFocus, readClose, readSteady, readLook, asGiven, focusWords, pageWords, howWords, names } = require("./lib/focus");
const { refuseForGif, gifOptions } = require("./lib/readme");

// What a character of UNPRINTABLE is, in the words makersmcp says it in.
const kindOf = (c) => (/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(c) ? "a bidi control" : /[\u{e0000}-\u{e007f}]/u.test(c) ? "a tag character" : /\p{Cs}/u.test(c) ? "a lone half of a surrogate pair" : "a line break or a control character");

// The paths a run or a check is given, with what each is and how to mend
// one that holds a character reframekit refuses: `run` marks the video,
// --out and --brand, which the run to render again names from the folder
// the run was started in. --cuts given as seconds is no path.
function givenPaths(options) {
  const file = "rename it, or the folder on its path that holds it, or copy it to a path without it";
  const folder = "give another folder";
  const cuts = options.cuts !== undefined && !SECONDS_LIST.test(options.cuts) ? options.cuts : undefined;
  return options.command === "check"
    ? [["The folder or file to check", options.target, file], ["--out", options.out, folder], ["--captions", options.captions, file]]
    : [["The video", options.video, file, true], ["--out", options.out, folder, true], ["--brand", options.brand, file, true], ["--crop", options.crop, file], ["--steps", options.steps, file], ["--cuts", cuts, file]];
}

// The refusal of a path whose form `p` holds a character of UNPRINTABLE,
// which names the option, writes the path with those characters as
// escapes, and says to rename what holds one or to give another folder.
function unprintable(what, given, p, fix) {
  const [c] = UNPRINTABLE.exec(p) || [];
  if (c === undefined) return null;
  const code = `U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}`;
  const named = p === given ? `${what}, ${escaped(given)},` : `${what}, ${escaped(given)}, named from the folder the run was started in as ${escaped(p)},`;
  return new Error(`${named} holds ${kindOf(c)} (${code}), which reframekit prints as it is: ${fix}.`);
}

// Before any work, the dry run's too: refuses a path given that holds a
// character of UNPRINTABLE, as it was given. A check of the value's form
// alone, which looks at nothing on the disk, so build() makes it, before a
// --params-once file is removed.
function printable(options) {
  for (const [what, given, fix] of givenPaths(options)) {
    if (typeof given !== "string") continue;
    const err = unprintable(what, given, given, fix);
    if (err) throw err;
  }
}

// The same for the video, --out and --brand as the run reframekit
// suggests names them, from the folder the run was started in, where a
// folder outside that one is named by its real name (folder.js
// fromStart()), which a link on the way can give a character the given
// path does not hold. A check of the world: it reads the real names of
// the start folder and of the folders on the way, so main makes it once
// the parameters are taken and a --params-once file is gone.
function printableFromStart(options) {
  const { fromStart } = require("./lib/folder");
  for (const [what, given, fix, run] of givenPaths(options)) {
    if (typeof given !== "string" || !run) continue;
    const err = unprintable(what, given, fromStart(given), fix);
    if (err) throw err;
  }
}

// The paths a run or a check is given, each with what it is, the room
// reframekit takes in it past its whole path (lib/paths.js): the out
// folder's, a run's or a check's, and of it the room of its own files (own);
// none for a file it reads, as the longest path it makes in a folder --brand
// or the folder to check names is held once it is read whether it is a
// folder; whether it is one the run writes in (folder), whose names are a
// disk's even where it reads as a web address; and what to do with one past
// its bound, or with a name past what any disk takes, or its own.
function boundedPaths(options) {
  const file = { fix: "Move it to a folder of a shorter path.", nameFix: "No file can have such a name: give the path of one that is there." };
  const [room, own] = options.command === "check" ? [REPORT_ROOM, REPORT_ROOM] : [OUT_ROOM, RUN_ROOM];
  const out = { room, own, folder: true, fix: "Pick a folder of a shorter path with --out.", nameFix: "Pick another folder with --out." };
  const cuts = options.cuts !== undefined && !SECONDS_LIST.test(options.cuts) ? options.cuts : undefined;
  const each = options.command === "check"
    ? [["The path of the folder or file to check", options.target, file], ["--out", options.out, out], ["The path --captions gives", options.captions, file]]
    : [["The video's path", options.video, file], ["--out", options.out, out], ["The path --brand gives", options.brand, file], ["The path --crop gives", options.crop, file], ["The path --steps gives", options.steps, file], ["The path --cuts gives", cuts, file]];
  return each.filter(([, given]) => typeof given === "string").map(([what, given, o]) => ({ what, given, room: o.room || 0, own: o.own || 0, folder: o.folder || false, fix: o.fix, nameFix: o.nameFix }));
}

// Before any work, from the values alone, as build() reads them: a path
// given with a name longer than any disk takes, and a whole path given that
// leaves less room than reframekit takes in it, each as it is written. A
// relative path is held once the folder reframekit runs in is put before
// it (takeChecks()).
function fitsAsGiven(options) {
  for (const { what, given, room, folder, fix, nameFix } of boundedPaths(options)) {
    const named = nameRefused(what, given, nameFix, { folder });
    if (named) throw named;
    if (!path.isAbsolute(given)) continue;
    const long = pathRefused(what, given, asWritten(given), { room, fix });
    if (long) throw long;
  }
}

// A file of parameters named by a path longer than any path may be, its
// names each one a disk takes, which the system refuses as a name too long
// all the same, is refused before it is read in words that say so; no file
// can be there to leave. One with a name past what a disk takes is told
// so by lib/params.js, "its path or a name in it is too long".
function paramsFileFits(form) {
  if (form.value === "-" || longName(form.value)) return;
  const size = pathSize(form.value);
  if (size > PATH_MOST) throw new Error(`Cannot read ${cut(form.value)}: its path is ${size} bytes, longer than the ${PATH_MOST} bytes a path may have`);
}

// A --params-once file is moved aside before it is removed, to a name of
// its own in its folder, `.<name>.params-` and 32 hex digits, <name> its
// name cut to 32 bytes (lib/params.js removeFile()). Where that name's
// path passes PATH_MOST, which a file of a short name can make, the system
// would refuse the move, as for a name too long: the run is refused as
// the parameters are taken, the file left as it was, in words that say
// why.
function asideFits(form) {
  if (form.flag !== "--params-once") return;
  let base = "";
  for (const c of path.basename(form.value)) {
    if (Buffer.byteLength(base + c) > 32) break;
    base += c;
  }
  const size = pathSize(path.join(path.dirname(form.value), `.${base}.params-${"0".repeat(32)}`));
  if (size > PATH_MOST) throw new Error(`--params-once ${cut(form.value)} is set aside under a name of its own in its folder before it is removed, a path of ${size} bytes, longer than the ${PATH_MOST} bytes a path may have: give the parameters in a file of a shorter path, or keep this one with --params`);
}

// What is refused as the parameters are taken, past build(), which reads
// the values alone: each path given that, once the folder reframekit runs
// in is put before it, leaves less room than reframekit takes in it, the
// folder a run writes in by default too (lib/paths.js), and a relative
// path in a variable that names ffmpeg or ffprobe, which the folder a
// program starts in would read (lib/tools.js). It reads the folder the
// process runs in and the variables, and nothing on the disk, so a
// --params-once file stays where it refuses them, and a dry run is refused
// as the run is.
function takeChecks(options) {
  if (options.help || options.version) return options;
  // The folder the run was started in, which a relative path is read from
  // and the words name paths from, can have been removed since, as by
  // another shell, can have a path longer than the system gives, past 4095
  // bytes, or can be one the system does not name to this run, as macOS one
  // the terminal has no permission for (EPERM): Node's own words for it,
  // "uv_cwd", reached the user.
  try {
    process.cwd();
  } catch (err) {
    const why =
      err.code === "ENOENT"
        ? "The folder reframekit was started in is not there any more: run it from one that is there"
        : ["ENOBUFS", "ERANGE", "ENAMETOOLONG"].includes(err.code)
          ? "The folder reframekit was started in has a path longer than the system takes: run it from a folder nearer the root"
          : `The system does not give the path of the folder reframekit was started in (${err.code}): run it from another folder`;
    throw Object.assign(new Error(why), { unstarted: true });
  }
  for (const { what, given, room, fix } of boundedPaths(options)) {
    const long = pathRefused(what, given, path.resolve(given), { room, fix, relative: !path.isAbsolute(given) });
    if (long) throw long;
  }
  if (options.command !== "check" && options.out === undefined) {
    // reframekit-<name> in the folder it runs in, or reframekit-<name>-2
    // to -50 where that holds another video's run (lib/reframe.js
    // pickFolder()).
    const name = require("./lib/folder").defaultOut(options.video, askedPart(options), options.places.some((p) => p.gif) ? "gif" : options.places.some((p) => p.whole) ? "whole" : "");
    const size = pathSize(path.resolve(name)) + "-50".length;
    if (size > OUT_MOST) throw new Error(`The folder by default, ${cut(name)}, would be up to ${size} bytes as a whole path in the folder reframekit runs in, past the ${OUT_MOST} bytes reframekit takes for the folder it writes in, so that what it makes in it, up to ${OUT_ROOM} bytes more, stays within the ${PATH_MOST} bytes a path may have. Give a folder with --out.`);
  }
  const refused = require("./lib/tools").settingsRefused();
  if (refused) throw refused;
  return options;
}

// Before any work, once the parameters are taken, in a dry run too: a path
// given with a name its own disk does not take is refused in words that
// say so (lib/paths.js diskRefused()), where a file with one was said not
// to be there and a folder with one failed as the run made it.
function fitsItsDisk(options) {
  for (const { what, given, own, folder, fix, nameFix } of boundedPaths(options)) {
    const refused = diskRefused(what, given, { own, folder, fix, nameFix });
    if (refused) throw refused;
  }
}

// The two readers of options, the command line's words (readArgv) and the
// parameters' JSON object (readObject), fill one record: the command, the
// raw values by option name, the switches given and the video or what a
// check measures. build() checks that record and makes the options from
// it, so each value meets the same checks and the same words, and none goes
// back through a reader of words.
const record = (from) => ({ from, command: "reframe", raw: new Map(), switches: new Set(), inputs: [], help: false, version: false });

function readArgv(argv) {
  const r = record("argv");
  const before = [];
  let after = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    // Every word after -- is the video, or check's folder or file, also a
    // name that starts with a dash or reads like an option.
    if (arg === "--") {
      after = argv.slice(i + 1);
      break;
    }
    const eq = arg.indexOf("=");
    const name = arg.startsWith("--") && eq > 0 ? arg.slice(0, eq) : arg;
    if (arg === "-h" || arg === "--help") r.help = true;
    else if (arg === "-v" || arg === "--version") r.version = true;
    else if (name === "--focus") throw new Error("focus holds points, so it is given in the parameters (--params), not on the command line");
    else if (SWITCHES.has(arg)) r.switches.add(arg.slice(2));
    else if (VALUED.has(name)) {
      const value = name !== arg ? arg.slice(eq + 1) : argv[++i];
      if (value === undefined || value === "" || (name === arg && /^--[a-z]/.test(value))) throw new Error(`${name} needs a value`);
      if (r.raw.has(name.slice(2))) throw new Error(`${name} is given twice`);
      r.raw.set(name.slice(2), value);
    } else if (arg.startsWith("-") && arg.length > 1) throw new Error(`Unknown option: ${cut(eq > 0 ? arg.slice(0, eq) : arg)}`);
    else before.push(arg);
  }
  // check is the command as the first word before -- that is no option or
  // value of one; after -- a word named check is a video.
  if (before[0] === "check") {
    r.command = "check";
    before.shift();
  }
  r.inputs = [...before, ...after];
  return r;
}

// What each member of the parameters takes: the command, the video, what a
// check measures, an option's value or a switch. A Map, so __proto__,
// constructor and toString are no members (kit lessons 3.5).
const MEMBERS = new Map([["command", "command"], ["video", "input"], ["target", "input"], ["focus", "given"], ["look", "given"], ["sound-tracks", "given"], ...VALUED_NAMES.filter((n) => n !== "look" && n !== "sound-tracks").map((n) => [n, n === "for" ? "list" : NUMBERS.has(n) ? "number" : "text"]), ...SWITCH_NAMES.map((n) => [n, "switch"])]);

// A value of the parameters as a message shows it: as JSON writes it, a
// number as JavaScript writes it, cut.
const shown = (value) => (typeof value === "number" ? cut(String(value), 60) : cutJson(value, 60));

// --for past FOR_MOST, as text or as a list, refused before it is split
// or walked.
const longFor = () => new Error(`--for takes at most 12 places in one run, as a text of at most ${FOR_MOST} bytes, and was given a longer one`);

function readObject(object) {
  const r = record("params");
  let video;
  let target;
  for (const [name, value] of Object.entries(object)) {
    if (name === "help" || name === "version") throw new Error(`--${name} is not an option of the parameters; see reframekit --${name}`);
    const kind = MEMBERS.get(name);
    if (!kind) throw new Error(/^-/.test(name) ? `Unknown option: ${cut(name)}; the parameters name each option by its flag without the two dashes` : `Unknown option: --${cut(name)}`);
    const label = kind === "command" || kind === "input" ? name : `--${name}`;
    if (kind === "list" && Array.isArray(value) && value.length > FOR_MOST) throw longFor();
    // A NUL ends a name for the system and is in no option's value.
    const strings = typeof value === "string" ? [value] : kind === "list" && Array.isArray(value) ? value.filter((v) => typeof v === "string") : [];
    if (strings.some((s) => s.includes("\0"))) throw new Error(`${label} holds a NUL character, which no file's name and no option's value holds`);
    if (kind === "command") {
      if (typeof value !== "string" || !COMMANDS.includes(value)) throw new Error(`command takes reframe or check, not ${shown(value)}`);
      r.command = value;
    } else if (kind === "input") {
      if (typeof value !== "string") throw new Error(`${name} takes ${name === "video" ? "the video's path" : "the path of the folder, the formats.json or the file to check"}, not ${shown(value)}`);
      if (value === "") throw new Error(`${name} needs a value`);
      if (name === "video") video = value;
      else target = value;
    } else if (kind === "switch") {
      if (typeof value !== "boolean") throw new Error(`${label} takes true or false, not ${shown(value)}`);
      if (value) r.switches.add(name);
    } else if (kind === "given") {
      // The points of focus and the moments of look, as they are: build()
      // reads them (lib/focus.js).
      r.raw.set(name, value);
    } else {
      // --for takes a text of places or a list of them, --seconds, --cover,
      // --lufs and --fps a text or a finite number, every other option a
      // text.
      const list = kind === "list" && Array.isArray(value) && value.every((v) => typeof v === "string");
      if (value === "") throw new Error(`${label} needs a value`);
      if (!list && !(typeof value === "string" || (kind === "number" && typeof value === "number" && Number.isFinite(value)))) throw new Error(`${label} takes ${kind === "list" ? "a text or a list of texts" : kind === "number" ? "a text or a finite number" : "a text"}, not ${shown(value)}`);
      r.raw.set(name, list ? [...value] : value);
    }
  }
  // The video a run reframes, or what a check measures, each by its own
  // member.
  const checked = '{"command": "check", "target": "reframekit-film"}';
  if (r.command === "check") {
    if (video !== undefined) throw new Error(`video is not a check option: give the folder, the formats.json or the file to check as target, for example: ${checked}`);
    if (target !== undefined) r.inputs = [target];
  } else {
    if (target !== undefined) throw new Error(`target is a check option, for example: ${checked}; give the video to reframe as video`);
    if (video !== undefined) r.inputs = [video];
  }
  return r;
}

// Before any other check, the values the command line holds to its own
// bounds and the parameters do not: a path past PATH_MOST names no file,
// --for past FOR_MOST is refused before it is split, and --cuts as seconds
// past CUTS_TEXT_MOST before any pattern meets it.
function bounded(command, raw, inputs) {
  const bytes = (value) => Buffer.byteLength(String(value));
  const far = (value) => `${bytes(value)} bytes, longer than any file's path can be: ${cut(value)}`;
  for (const input of inputs) if (bytes(input) > PATH_MOST) throw new Error(`${command === "check" ? "The path of the folder or file to check" : "The video's path"} is ${far(input)}`);
  for (const key of ["brand", "crop", "steps", "out", "captions"]) if (raw[key] !== undefined && bytes(raw[key]) > PATH_MOST) throw new Error(`--${key} takes a path, and was given ${far(raw[key])}`);
  if (raw.for !== undefined && (Array.isArray(raw.for) ? raw.for.reduce((n, item) => n + bytes(item) + 1, -1) : bytes(raw.for)) > FOR_MOST) throw longFor();
  if (raw.cuts !== undefined) {
    if (bytes(raw.cuts) > CUTS_TEXT_MOST) throw new Error(`--cuts is ${Math.ceil(bytes(raw.cuts) / 1024)} KB of text, more than the ${CUTS_TEXT_MOST / 1024} KB cuts given as seconds may hold; give them in a JSON file`);
    if (bytes(raw.cuts) > PATH_MOST && !SECONDS_LIST.test(raw.cuts)) throw new Error(`--cuts takes seconds or a path, and was given ${far(raw.cuts)}`);
  }
}

// What the video itself, --for whole, has no use for, as all of its picture is in it
// and no window moves over it.
const NOT_WHOLE = {
  mode: "it has all of the picture, neither cropped nor padded",
  pad: "nothing in it is padded",
  brand: "nothing in it is padded",
  crop: "it has no windows",
  cuts: "it has no windows",
  steps: "it has no windows",
  focus: "it has no windows",
  close: "it has no windows",
  steady: "it has no windows",
  look: "it has no windows",
};
function refuseForWhole(places, raw, plan) {
  if (!places.some((p) => p.whole)) return;
  const asked = raw.for === undefined ? `the video itself, which --${raw.mb === undefined ? "resolution" : "mb"} without --for asks for: ` : "the video itself, which --for whole makes: ";
  if (places.length > 1) throw new Error("--for whole makes the video itself in a run of its own: give the other places a run of theirs");
  if (plan) throw new Error(`--plan is not for ${asked}it has no windows to plan`);
  for (const [key, why] of Object.entries(NOT_WHOLE)) if (raw[key] !== undefined) throw new Error(`${key === "focus" ? "focus" : `--${key}`} is not for ${asked}${why}`);
}

function readMb(value) {
  const m = /^(\d+(?:\.\d+)?)\s*(?:mb)?$/i.exec(String(value).trim());
  const mb = m ? Number(m[1]) : NaN;
  if (!askedMb(mb)) throw new Error(`--mb takes the most megabytes a file may weigh, ${MB_LEAST} to ${MB_MOST}, not ${cut(String(value))}`);
  return mb;
}

// The most lines of the video itself, as 1080p, 1080 or the number.
function readLines(value) {
  const m = /^(\d+)\s*p?$/i.exec(String(value).trim());
  const lines = m ? Number(m[1]) : NaN;
  if (!askedLines(lines)) throw new Error(`--resolution takes the most lines of the picture, counted on its shorter side, such as 1080p or 720p, ${LINES_LEAST} to ${WHOLE_MOST}, not ${cut(String(value))}`);
  return lines;
}

function build(r) {
  const { command } = r;
  const flags = { help: r.help, version: r.version, plan: r.switches.has("plan"), json: r.switches.has("json"), dryRun: r.switches.has("dry-run"), trim: !r.switches.has("no-trim") };
  if (flags.help || flags.version) return { ...flags };
  const raw = Object.assign(Object.create(null), Object.fromEntries(r.raw));
  const rest = r.inputs;
  // An example run as the run itself came: a command line after flags, the
  // parameters' object after the parameters, which a reader writes to a file.
  const example = (argv, object) => (r.from === "params" ? object : argv);
  bounded(command, raw, rest);
  if (command === "check") {
    if (rest.length !== 1) throw new Error(`Give one folder or file to check, for example: ${example("reframekit check reframekit-film", '{"command": "check", "target": "reframekit-film"}')}`);
    for (const key of Object.keys(raw)) if (!["for", "captions", "out"].includes(key)) throw new Error(`--${key} is not a check option`);
    if (flags.plan || !flags.trim) throw new Error(`${flags.plan ? "--plan" : "--no-trim"} is not a check option`);
    const options = { ...flags, command: "check", target: rest[0] };
    if (raw.for !== undefined) options.places = parsePlaces(raw.for);
    if (raw.captions !== undefined) options.captions = raw.captions;
    if (raw.out !== undefined) options.out = raw.out;
    printable(options);
    fitsAsGiven(options);
    return options;
  }
  if (rest.length !== 1) throw new Error(`Give one video, for example: ${example("reframekit film.mp4 --for tiktok,square", '{"video": "film.mp4", "for": "tiktok,square"}')}`);
  if ("captions" in raw) throw new Error(`--captions is a check option, for example: ${example("reframekit check reframekit-film --captions captions.ass", '{"command": "check", "target": "reframekit-film", "captions": "captions.ass"}')}`);
  // A size in megabytes or in lines alone asks for the video itself under it.
  const options = { ...flags, command: "reframe", video: rest[0], places: parsePlaces(raw.for !== undefined ? raw.for : raw.mb !== undefined || raw.resolution !== undefined ? "whole" : "all"), mode: "follow" };
  refuseForGif(options.places, raw);
  refuseForWhole(options.places, raw, flags.plan);
  if (raw.mode !== undefined) {
    options.mode = raw.mode.toLowerCase();
    if (!MODES.includes(options.mode)) throw new Error(`--mode takes ${MODES.join(", ")}`);
  }
  if (raw.pad !== undefined) {
    const p = raw.pad.trim().toLowerCase();
    if (["blur", "black", "white", "brand"].includes(p)) options.pad = p;
    else if (normHex(p) && (/^#/.test(p) || /^[0-9a-f]{6}$/.test(p))) options.pad = normHex(p);
    else throw new Error(`--pad takes blur, black, white, brand or a color like '#0f172a' or 0f172a, not ${cut(raw.pad)}`);
    if (options.pad === "brand" && raw.brand === undefined) throw new Error("--pad brand needs --brand, an easybrandkit folder");
  }
  for (const key of ["brand", "crop", "steps", "out"]) if (raw[key] !== undefined) options[key] = raw[key];
  if (raw.cuts !== undefined) {
    if (!SECONDS_LIST.test(raw.cuts) && !/\.json$/i.test(raw.cuts)) throw new Error(`--cuts takes seconds such as 3.2,7.5 or a JSON file, not ${cut(raw.cuts)}`);
    options.cuts = raw.cuts;
  }
  if (options.crop && raw.mode !== undefined && options.mode !== "fit") throw new Error("--crop already says each window's mode; leave out --mode, or give --mode fit to keep the picture's shape");
  if (options.crop && (options.cuts || options.steps)) throw new Error("--crop already holds the shots; leave out --cuts and --steps");
  if (raw.focus !== undefined) {
    options.focus = readFocus(raw.focus, parseTime);
    if (options.crop) throw new Error("focus plans the windows and --crop gives them; leave one of them out");
    if (options.mode !== "follow") throw new Error(`focus moves a window, and --mode ${options.mode} moves none; leave out --mode`);
  } else if (raw.close !== undefined || raw.steady !== undefined) throw new Error("--close and --steady go with focus, so give focus too");
  if (raw.close !== undefined) options.close = readClose(raw.close);
  if (raw.steady !== undefined) options.steady = readSteady(raw.steady);
  if (raw.look !== undefined) options.look = readLook(raw.look, parseTime);
  for (const side of ["from", "to"]) if (raw[side] !== undefined) options[side] = parseTime(`--${side}`, raw[side]);
  askedPart(options);
  if (raw.seconds !== undefined) {
    options.seconds = parseTime("--seconds", raw.seconds);
    if (!(options.seconds >= 1 && options.seconds <= 43200)) throw new Error("--seconds takes 1 second to 12 hours");
  }
  if (raw.lufs !== undefined) {
    options.lufs = Number(raw.lufs);
    if (!(options.lufs >= -40 && options.lufs <= -5)) throw new Error("--lufs takes -40 to -5, for example -14 or -16");
  }
  if (raw["sound-tracks"] !== undefined) {
    options.soundTracks = tracksAsked(raw["sound-tracks"]);
    if (!options.soundTracks) throw new Error("--sound-tracks takes the numbers of the video's sound tracks, counted from 1, such as 2 or 1,2");
  }
  if (raw.fps !== undefined) {
    const m = typeof raw.fps === "number" ? null : /^(\d+(?:\.\d+)?)(?:\/(\d+(?:\.\d+)?))?$/.exec(raw.fps.trim());
    options.fps = typeof raw.fps === "number" ? raw.fps : m ? Number(m[1]) / (m[2] ? Number(m[2]) : 1) : NaN;
    if (!options.places.some((p) => p.gif) && !(options.fps >= 10 && options.fps <= 60)) throw new Error("--fps takes 10 to 60, such as 30, 29.97 or 30000/1001");
  }
  if (raw.cover !== undefined) {
    options.cover = parseTime("--cover", raw.cover);
    if (options.cover > 43200) throw new Error("--cover takes a moment of the video, in seconds");
  }
  gifOptions(options, raw, parseTime);
  if (raw.mb !== undefined && !options.places.some((p) => p.gif)) {
    options.mb = readMb(raw.mb);
    options.places = options.places.map((place) => heldTo(place, options.mb));
  }
  if (raw.resolution !== undefined) {
    if (!options.places.some((p) => p.whole)) throw new Error("--resolution is for the video itself, which --for whole makes: a place's file has the size the place takes, and one of another size is a place of its own, such as --for 720x1280");
    options.lines = readLines(raw.resolution);
    options.places = options.places.map((place) => ({ ...place, lines: options.lines }));
  }
  if (options.places.some((p) => p.whole)) options.mode = "fit";
  printable(options);
  fitsAsGiven(options);
  return options;
}

// The options a command line gives.
const parse = (argv) => build(readArgv(argv));

const { size: bytes, limitSize, lengthText, quietWords, madeBefore, quote, paramsLine, runWith } = require("./lib/report");
const { moves } = require("./lib/plan");
const sec = (t) => `${Number(t).toFixed(2)} s`;
// A path the summary says to read, as it names it: after ./ when it is
// relative and starts with no ./ or ../, so no folder's name reads as an
// option, as a folder named -x; a whole path as it is.
const readable = (p) => (path.isAbsolute(p) || /^\.\.?[\\/]/.test(p) ? p : `.${path.sep}${p}`);

// What a run would make and where, from the arguments and the output
// folder, reading no video and starting no ffmpeg. The files the
// arguments name are read as the run reads them first (the video there,
// crop.json, steps.json, the brand kit, the cuts; for a check its
// formats.json and the captions), and the folder is picked as the run
// picks it and looked at as the run looks at it before any work, writing
// nothing: past one that holds another video's run or another file's
// check. `refused` is the first reason the run would stop for: a file
// given that is not there or not what it should be, someone's files in
// the folder, a crop.json edited by hand, a file named like one it
// writes, a folder that takes no files, a run going on there, each
// character of UNPRINTABLE in it written as its escape (escaped()).
function dryRunPlan(options) {
  const { slug, wouldClaim, placeOf, undoneNotes, real } = require("./lib/folder");
  if (options.command === "check") {
    const t = options.target;
    let out = options.out || (fs.existsSync(t) && fs.statSync(t).isDirectory() ? t : /formats\.json$/i.test(t) ? path.dirname(t) : path.join(path.dirname(t), `reframekit-check-${slug(t)}`));
    const { checkPlan, listedFiles } = require("./lib/check");
    const plan = checkPlan(t, options.out || null);
    let refused = plan.refused;
    if (!options.out && plan.shown) out = plan.shown;
    try {
      if (!refused && plan.formats) listedFiles(plan.formats, options.places || null, plan.formats === options.target);
      if (!refused && options.captions) require("./lib/captions").readCaptions(options.captions);
    } catch (err) {
      refused = err.message;
    }
    return { ok: !refused, dryRun: true, command: "check", target: options.target, exists: fs.existsSync(options.target), places: options.places ? options.places.map((p) => p.name) : null, captions: options.captions || null, out, refused: refused && escaped(refused) };
  }
  const { pickFolder, readArguments } = require("./lib/reframe");
  let out;
  let refused = null;
  let args = null;
  // What the run would put back of a killed one first, each folder once.
  const notes = [];
  const told = new Set();
  const undid = (list, where) => {
    notes.push(...undoneNotes(list.filter(({ at }) => !told.has(real(at))), where, true));
    for (const { at } of list) told.add(real(at));
  };
  // A crop.json a killed run had set aside, which the run puts back before
  // it reads it, is read where it is, and named as it was given.
  const { file: crop, undone } = placeOf(options.crop, options.video);
  undid(undone, "the folder of the crop.json given");
  const from = crop === options.crop ? options : { ...options, crop };
  try {
    args = readArguments(options.video, from);
  } catch (err) {
    refused = err.message;
  }
  // The run comes to its folder only where it could read what it was given.
  const comes = refused ? () => {} : undid;
  try {
    const picked = pickFolder(options.video, from, options.places, wouldClaim, args, comes);
    out = picked.dir;
    comes(picked.folder.undone, out);
  } catch (err) {
    out = err.dir || options.out;
    comes(err.undone || [], out);
    refused = refused || err.message;
  }
  if (refused && from !== options) refused = refused.split(crop).join(options.crop);
  const gif = options.places.some((p) => p.gif);
  const whole = options.places.some((p) => p.whole);
  const range = args && args.part ? { from: args.part.from, to: args.part.to } : {};
  if (gif) {
    return {
      ok: !refused,
      dryRun: true,
      command: options.plan ? "plan" : "reframe",
      video: options.video,
      exists: fs.existsSync(options.video),
      out,
      refused: refused && escaped(refused),
      notes: notes.map(escaped),
      places: [{ name: "readme", gif: true, bytes: options.mb * 1e6 }],
      mb: options.mb,
      area: options.area ? [options.area.x, options.area.y, options.area.w, options.area.h] : null,
      waits: options.waits ?? null,
      skip: options.skip || null,
      ...range,
      seconds: options.seconds ?? null,
      trim: options.trim,
      fps: options.fps ?? null,
      ...(options.look ? { look: options.look } : {}),
    };
  }
  return {
    ok: !refused,
    dryRun: true,
    command: options.plan ? "plan" : "reframe",
    video: options.video,
    exists: fs.existsSync(options.video),
    out,
    refused: refused && escaped(refused),
    notes: notes.map(escaped),
    mode: options.mode,
    pad: options.pad || (options.brand ? "brand" : "blur"),
    places: options.places.map((p) => ({ name: p.name, width: p.width, height: p.height, ...(p.width ? {} : { shape: shapeWords(p) }), ...(p.upright ? { upright: "the video's shape" } : {}), ...lengthOf(p), bytes: p.limits && p.limits.bytes ? p.limits.bytes.max || null : null })),
    // The part of the video, null for the end that is the video's own.
    ...range,
    seconds: options.seconds ?? null,
    trim: options.trim,
    lufs: options.lufs ?? (whole ? null : -14),
    ...(options.mb ? { mb: options.mb } : {}),
    ...(options.lines ? { resolution: options.lines } : {}),
    ...(options.soundTracks ? { soundTracks: options.soundTracks.map((n) => n + 1) } : {}),
    fps: options.fps ?? null,
    cover: options.cover ?? null,
    crop: options.crop || null,
    cuts: options.cuts || null,
    steps: options.steps || null,
    brand: options.brand || null,
    ...(options.focus ? { focus: options.focus.map(asGiven), close: options.close ?? "medium", steady: options.steady ?? 0.6 } : {}),
    ...(options.look ? { look: options.look } : {}),
  };
}

// The seconds a place's file is cut to, from `over` on where its place only
// recommends them, and those its place recommends that it is not cut to.
function lengthOf({ limits }) {
  const { max = null, hard, cut: over } = (limits && limits.seconds) || {};
  if (over) return { seconds: max, over };
  return hard || !max ? { seconds: max } : { seconds: null, recommended: max };
}

function dryRunText(d) {
  const lines = [];
  if (d.command === "check") {
    lines.push(`reframekit would check ${d.target}${d.places ? ` against ${d.places.join(", ")}` : ""}${d.captions ? `, with ${d.captions}` : ""}, and write CHECK.md to ${d.out}.`);
  } else if (d.places[0].gif) {
    const { areaText } = require("./lib/gifreport");
    lines.push(`reframekit would ${d.command === "plan" ? "plan a GIF" : "make a GIF"} of ${d.video} in ${d.out} (${d.command === "plan" ? "" : "readme.gif, "}sheet.png, look.png, formats.json and FORMATS.md):`);
    lines.push(`  ${d.area ? `${areaText(d.area)} of its picture` : "its whole picture"}, at most ${d.mb} MB${d.fps ? ` and ${d.fps} frames a second` : ""}, ${d.seconds && (d.seconds < 60 || !d.trim) ? `at most ${d.seconds} s` : d.trim ? "cut to a minute" : "up to 3 minutes"}${d.waits ? `, waits longer than ${d.waits} s cut to that` : ""}${d.skip ? `, without ${d.skip.map((s) => `${s.from} s to ${s.to} s`).join(" and ")}` : ""}`);
    if (d.from !== undefined) lines.push(`  ${d.to === null ? `the part from ${timeWords(d.from)} on` : partWords(d)}`);
  } else {
    const looks = d.look || (d.mode === "follow" && !d.crop) ? ", look.png" : "";
    lines.push(`reframekit would ${d.command === "plan" ? "plan" : d.places[0].name === "whole" ? "encode" : "reframe"} ${d.video} in ${d.out}${d.command === "plan" ? ` (crop.json, sheet.png${looks}${d.focus ? ", followed.png" : ""} and FORMATS.md)` : ""}:`);
    const wide = Math.max(10, ...d.places.map((p) => p.name.length));
    for (const p of d.places) {
      const limits = [p.seconds && !p.over ? `${p.seconds} s` : "", p.bytes ? limitSize(p.bytes) : ""].filter(Boolean).join(" and ");
      lines.push(`  ${p.name.padEnd(wide)} ${p.shape || `${p.width}x${p.height}`}${p.upright ? `, or ${p.upright} where it is not wider than high` : ""}${limits ? `, at most ${limits}` : ""}${p.over ? `, cut to ${p.seconds} s when over ${p.over} s` : ""}${p.recommended ? `, ${p.recommended} s recommended` : ""}`);
    }
    const behind = d.pad === "blur" ? "a blurred copy" : d.pad === "brand" ? "the brand's background" : d.pad;
    const whole = d.places[0].name === "whole";
    lines.push(`  ${whole ? "all of the picture" : `mode ${d.mode}, padded shots on ${behind}`}, ${d.lufs === null ? "the sound as loud as it is" : `loudness ${d.lufs} LUFS`}${d.soundTracks ? `, sound track${d.soundTracks.length > 1 ? "s" : ""} ${inWords(d.soundTracks)}` : ""}${d.seconds ? `, at most ${d.seconds} s` : ""}${d.trim || whole ? "" : ", no cutting to length"}`);
    if (d.from !== undefined) lines.push(`  ${d.to === null ? `the part from ${timeWords(d.from)} on` : partWords(d)}`);
    if (d.focus) lines.push(`  focus on ${d.focus.map((p) => `${p.x}, ${p.y} from ${p.at} s`).join("; ")}, ${typeof d.close === "number" ? `${d.close} lines high` : d.close}, ${d.steady} s steady`);
  }
  for (const n of d.notes || []) lines.push(`  Note: ${n}`);
  if (d.refused) lines.push(`  The ${d.command === "check" ? "check" : "run"} would stop: ${d.refused}`);
  lines.push(`${d.command === "check" ? "No file was measured" : "The video was not read"} and nothing was written (--dry-run).`);
  return terminal(lines);
}

// Shot numbers by what one shape's window does in them, in runs:
// "1 to 3 moving crop, 4 still crop, 5 to 900 padded", at most 24 runs.
// The windows may be a crop.json's own for shapes the run did not render,
// as someone left them: a window without a path stands still, as a run that
// renders it takes it.
function shotRuns(shots, key) {
  const word = (s) => {
    const w = s.windows && s.windows[key];
    if (!w || typeof w !== "object") return "";
    // One of the three modes, or no word of the file's own.
    const mode = String(w.mode || "follow");
    if (mode !== "follow") return mode === "pad" ? "padded" : mode === "full" ? "whole picture" : "in a mode reframekit does not know";
    return moves({ path: Array.isArray(w.path) ? w.path.filter(Array.isArray) : [] }) ? "moving crop" : "still crop";
  };
  const runs = [];
  for (const s of shots) {
    const w = word(s);
    const last = runs[runs.length - 1];
    if (last && last.word === w) last.to = s.n;
    else runs.push({ from: s.n, to: s.n, word: w });
  }
  const text = runs.slice(0, 24).map((r) => `${r.from === r.to ? r.from : `${r.from} to ${r.to}`} ${r.word}`);
  if (runs.length > 24) text.push(`and ${shots.length - runs[23].to} more shots (FORMATS.md)`);
  return `${runs[0].from === runs[0].to ? "shot" : "shots"} ${text.join(", ")}`;
}

function summary(result) {
  if (result.gif) return terminal(require("./lib/gifreport").summaryLines(result, (name) => readable(path.join(result.dir, name))));
  const lines = [];
  if (result.plan) {
    const c = result.crop;
    lines.push(`Planned ${c.video} (${c.width}x${c.height}, ${lengthText(c, c.duration)}, ${c.shots.length} ${c.shots.length === 1 ? "shot" : "shots"}) in ${result.dir}`);
    for (const key of Object.keys(c.shapes)) if (c.shots.every((s) => s.windows[key])) lines.push(`  ${key.padEnd(5)} ${shotRuns(c.shots, key)}`);
    if (c.mode === "fit") lines.push("  With --mode fit the windows are not used: every file keeps the picture's shape.");
    if (c.focus) for (const w of focusWords(c.focus)) lines.push(`  ${w}`);
    for (const p of result.look) lines.push(`  ${pageWords(p, c.shots)}`);
    if (result.unlooked) lines.push(`  ${result.unlooked} more ${result.unlooked === 1 ? "shot has" : "shots have"} no look page: give their seconds, up to 8, in look to see them.`);
    for (const n of c.notes) lines.push(`  Note: ${n}`);
    if (result.sheetNote) lines.push(`  Note: ${result.sheetNote}`);
    if (result.kept.length) lines.push(`  Kept from an earlier render in the folder: ${result.kept.join(", ")}`);
    if (result.keptBefore.length) lines.push(`  Made before ${c.video} changed: ${result.keptBefore.join(", ")}`);
    if (result.removed.length) lines.push(`  Removed from the earlier run: ${result.removed.join(", ")}`);
    if (result.look.length) lines.push("", howWords(result.look, { x: c.picture[0], y: c.picture[1], w: c.picture[2], h: c.picture[3] }, c.focus, (page) => readable(path.join(result.dir, page))));
    lines.push("", `Look at ${names([...result.sheets, ...(result.followed ? ["followed.png"] : [])].map((s) => readable(path.join(result.dir, s))))}, then render it, from the folder this plan was started in: write these parameters to a new file and run ${runWith(result.program || "reframekit")}.`, `  ${paramsLine(result.next)}`);
    return terminal(lines);
  }
  const f = result.formats;
  const made = f.files.filter((x) => !x.earlier);
  const entire = made.some((x) => x.place === "whole");
  lines.push(`${entire ? "Encoded" : "Reframed"} ${f.video} (${f.source.width}x${f.source.height}, ${lengthText(f, f.source.seconds)}, ${entire ? bytes(f.source.bytes) : `${f.shots.length} ${f.shots.length === 1 ? "shot" : "shots"}`}) into ${result.dir}`);
  const width = Math.max(...f.files.map((x) => x.file.length)) + 2;
  for (const x of f.files) {
    const fails = x.pass ? "" : `, fails ${x.checks.filter((c) => c.status === "fail").map((c) => c.name).join(", ")}`;
    if (x.earlier) {
      lines.push(`  ${x.file.padEnd(width)}kept from an earlier run${madeBefore(x, f) ? `, made before ${f.video} changed` : ""}${fails}`);
      continue;
    }
    if (x.sameAs) {
      lines.push(`  ${x.file.padEnd(width)}a copy of ${x.sameAs}${fails}`);
      continue;
    }
    const loud = x.lufs === null ? quietWords(x, f.source.sound) : `${x.lufs.toFixed(1)} LUFS`;
    lines.push(`  ${x.file.padEnd(width)}${`${x.width}x${x.height}`.padEnd(11)}${sec(x.seconds).padStart(9)} ${bytes(x.bytes).padStart(9)}  ${loud}${x.trimmed ? `, cut at ${sec(x.trimmed.end)}` : ""}${fails}`);
  }
  // The padded shots of each shape that its files hold: those that start
  // before the end of the longest file of that shape.
  const ends = {};
  for (const x of made) {
    const key = shapeOf(x.width, x.height);
    ends[key] = Math.max(ends[key] ?? -Infinity, x.trimmed ? x.trimmed.end : Infinity);
  }
  // Those of crop.json's windows padded as it says, the others where a
  // crop would cut what matters.
  const padded = { crop: [], found: [] };
  for (const key of Object.keys(f.shots[0].windows)) {
    const shots = f.shots.filter((s) => s.windows[key].mode === "pad" && s.start < (ends[key] ?? Infinity) - 1e-6).map((s) => s.n);
    if (shots.length && f.mode !== "pad") padded[(result.fromCrop || []).includes(key) ? "crop" : "found"].push(`${key} shot${shots.length > 1 ? "s" : ""} ${shots.length > 12 ? `${shots.slice(0, 12).join(", ")} and ${shots.length - 12} more` : shots.join(", ")}`);
  }
  if (padded.crop.length && f.mode !== "fit") lines.push(`  Padded  ${padded.crop.join("; ")}, as crop.json says`);
  if (padded.found.length && f.mode !== "fit") lines.push(`  Padded  ${padded.found.join("; ")}: a crop would cut off part of what matters there`);
  if (f.focus) for (const w of focusWords(f.focus)) lines.push(`  ${w}`);
  for (const p of f.look || []) lines.push(`  ${pageWords(p, f.shots)}`);
  for (const n of f.notes) lines.push(`  Note: ${n}`);
  if (result.removed.length) lines.push(`  Removed from the earlier run: ${result.removed.join(", ")}`);
  if (!made.length) lines.push("  Nothing was made.");
  if (entire) lines.push("", `Read ${readable(path.join(result.dir, "FORMATS.md"))}.`);
  else lines.push("", `Read ${readable(path.join(result.dir, "FORMATS.md"))} and look at ${names(["sheet.png", ...(result.followed ? ["followed.png"] : [])].map((s) => readable(path.join(result.dir, s))))}. After editing ${readable(path.join(result.dir, "crop.json"))}, render it again, from the folder this run was started in: write these parameters to a new file and run ${runWith(result.program || "reframekit")}.`, `  ${paramsLine(result.next)}`);
  return terminal(lines);
}

// The program the way this run was started, which the parameters that
// render a crop.json again are given to: reframekit for a copy npm
// installed globally, npx with this version for one it put in another
// node_modules folder (npx's own, or a project's), node with this script
// for a skill folder or a checkout. A global copy runs from npm's global
// node_modules: on Windows, through npm's reframekit.cmd, from
// %APPDATA%\npm or the folder of node.exe; elsewhere through a link in
// PATH, or from lib/node_modules under node's prefix.
function program({ script = process.argv[1] || "", platform = process.platform, env = process.env, execPath = process.execPath } = {}) {
  const p = platform === "win32" ? path.win32 : path.posix;
  const globals = platform === "win32" ? [env.APPDATA ? p.join(env.APPDATA, "npm") : "", p.dirname(execPath), env.npm_config_prefix || ""].filter(Boolean).map((prefix) => p.join(prefix, "node_modules")) : [p.dirname(p.dirname(execPath)), env.npm_config_prefix || ""].filter(Boolean).map((prefix) => p.join(prefix, "lib", "node_modules"));
  const same = (a) => (platform === "win32" ? a.toLowerCase() : a);
  if (globals.some((g) => same(script).startsWith(same(p.join(g, "reframekit") + p.sep)))) return "reframekit";
  if (/[\\/]node_modules[\\/]/.test(script)) return `npx reframekit@${version}`;
  if (/\.js$/i.test(script)) return `node ${quote(script, platform)}`;
  return "reframekit";
}

function checkSummary(r) {
  const lines = [];
  const files = new Set(r.results.map((x) => x.file)).size;
  const warns = r.results.reduce((n, x) => n + x.checks.filter((c) => c.status === "warn").length, 0);
  lines.push(`${r.pass ? "PASS" : "FAIL"}: ${files} ${files === 1 ? "file" : "files"}${r.results.every((x) => x.place === "whole") ? "" : ` against ${r.results.length} ${r.results.length === 1 ? "place" : "places"}`}${warns ? `, ${warns} ${warns === 1 ? "warning" : "warnings"}` : ""}`);
  for (const x of r.results) {
    for (const c of x.checks.filter((c) => c.status === "fail" || c.status === "warn")) lines.push(`  ${c.status.padEnd(5)} ${x.place === "whole" ? x.file : `${x.file} for ${x.label}`}: ${c.name} ${c.found}${c.expected ? ` (asked for ${c.expected})` : ""}`);
  }
  lines.push("", `Read ${readable(path.join(r.shown || r.dir, "CHECK.md"))}.`);
  return terminal(lines);
}

// What a run or a check stopped by a signal says, a line for each run it
// stopped (folder.js drop()), or that nothing was written when none had
// begun writing, as a check, which writes only once it has measured. The
// folder and its hidden folder are named from ./ when they are relative,
// as the summaries name a path, so a folder named like an option, as -x,
// reads as a path there.
function stoppedText(signal, stopped) {
  if (!stopped.length) return [`stopped by ${signal}, so nothing was written`];
  return stopped.map(({ shown, stage, gone, taken, wrong }) => (wrong ? `stopped by ${signal}, and nothing more was written to ${readable(shown)}: ${wrong}` : gone ? `stopped by ${signal}, so ${readable(shown)} is as it was` : `stopped by ${signal}, so ${readable(shown)} is as it was but for ${readable(path.join(shown, path.basename(stage)))}, which ${taken ? "is no longer the hidden folder this run made: the run moved and removed nothing there" : "could not be removed and which the next run there removes"}`));
}

// Written whole at once, as a signal ends the process next: a pipe a
// reader reads slowly refuses a write when it is full, and writeAll writes
// on until all of it went (lib/params.js). An error but EAGAIN, as when
// nobody reads any more, ends the writing.
function say(fd, text) {
  try {
    require("./lib/params").writeAll(fd, text);
  } catch {
    // Nobody is reading.
  }
}

async function main() {
  // First, before any write: when a write to stdout or stderr fails, as
  // when whatever reads it went away (EPIPE: a pipe into head or true), a
  // terminal was closed (EIO) or the disk is full (ENOSPC, /dev/full), the
  // run goes on quietly to its end, and ends with its own exit code,
  // instead of failing half way in Node's trace of an unhandled error.
  // Touching both streams also makes a pipe's descriptor not wait, as
  // writeAll() needs to give up on a reader that never reads
  // (lib/params.js).
  let quiet = false;
  for (const stream of [process.stdout, process.stderr]) {
    stream.on("error", () => {
      quiet = true;
    });
  }
  const argv = process.argv.slice(2);
  const { spellingAt, paramsForm, takeParams, removedWords } = require("./lib/params");
  let options;
  let form = null;
  // Asked for JSON by --json before any --, or by json in the parameters.
  let json = (argv.includes("--") ? argv.slice(0, argv.indexOf("--")) : argv).includes("--json");
  // A run made with one of the parameters' spellings, which a program or an
  // assistant writes: its refusals come without the usage of the flags.
  const params = spellingAt(argv, VALUED) >= 0;
  // Whether the parameters were taken, and a --params-once file is gone.
  let taken = false;
  try {
    // The parameters as one JSON object, read and taken before any other
    // work: a --params-once file goes once they are taken, before the
    // folder is looked at and before any program starts, and stays where
    // the kit refuses them (lib/params.js takeParams()).
    form = paramsForm(argv, VALUED);
    if (form) {
      paramsFileFits(form);
      options = await takeParams(form, (object) => {
        json = object.json === true;
        asideFits(form);
        return takeChecks(build(readObject(object)));
      });
      taken = true;
    } else options = takeChecks(parse(argv));
    // The checks of the world come once the parameters are taken: no name
    // on the disk but the file of parameters is looked at before a
    // --params-once file is gone.
    if (!options.help && !options.version) {
      fitsItsDisk(options);
      printableFromStart(options);
    }
  } catch (err) {
    // Asked for JSON, a caller reading stdout gets a wrong argument as JSON
    // too, as it gets any other failure. The usage of the flags follows on
    // stderr after a run made with flags, for the person who typed them,
    // and not after one made with the parameters.
    // The process ends once both are written, as a reader that reads
    // slowly gets all of a refusal (an exit here cut stdout at 64 KiB).
    // Refused once a --params-once file was removed: the words say so.
    // A variable that names ffmpeg or ffprobe by a relative path is no
    // argument's fault: it ends as a run that finds no such tool ends, with
    // 1 and no usage after it (lib/tools.js).
    const message = taken ? removedWords(err.message, form) : err.message;
    if (json) process.stdout.write(toJson({ ok: false, error: escaped(message) }) + "\n");
    process.stderr.write(params || err.unstarted ? `${terminal(`reframekit: ${message}`)}\n` : `${terminal(`reframekit: ${message}`)}\n\n${USAGE}\n`);
    process.exitCode = err.unstarted ? 1 : 2;
    return;
  }
  if (options.help) return void process.stdout.write(`${USAGE}\n`);
  if (options.version) return void process.stdout.write(`${version}\n`);
  if (options.dryRun) {
    const d = dryRunPlan(options);
    process.stdout.write(options.json ? toJson(d, 2) + "\n" : dryRunText(d) + "\n");
    return;
  }
  // A signal stops the run or the check, with its ffmpeg and ffprobe, and
  // takes away what the run was putting together (folder.js guard()); it
  // says so, on stdout too with --json, and ends by that signal. Once the
  // work is done and said, it ends by the signal without a word.
  let done = false;
  const { guard, turn, withNotes } = require("./lib/folder");
  const { stopAll, stoppedLately } = require("./lib/ffmpeg");
  // What the run put back of a killed one, which it says as soon as it did.
  // With --json, where it says nothing before its end, the words it fails or
  // is stopped with hold it.
  const putBack = [];
  const withPutBack = (message) => (options.json ? withNotes(message, putBack) : message);
  guard(stopAll, (signal, stopped) => {
    if (done) return;
    for (const message of stoppedText(signal, stopped).map(withPutBack)) {
      if (options.json) say(1, toJson({ ok: false, error: escaped(message) }) + "\n");
      say(2, `${terminal(`reframekit: ${message}`)}\n`);
    }
  });
  // With --json, no progress lines: stdout's JSON is what a program reads.
  if (options.json) quiet = true;
  const log = (line) => {
    if (!quiet) process.stderr.write(`${terminal(line)}\n`);
  };
  try {
    if (options.command === "check") {
      const { checkFormats } = require("./lib/check");
      const { checkTools } = require("./lib/ffmpeg");
      checkTools();
      const r = await checkFormats(options.target, { places: options.places || null, captions: options.captions || null, out: options.out || null, version });
      done = true;
      process.stdout.write(options.json ? toJson({ ...r, dir: undefined, shown: undefined }, 2) + "\n" : checkSummary(r) + "\n");
      if (!r.pass) process.exitCode = 1;
      return;
    }
    const { reframe } = require("./lib/reframe");
    const told = (note) => {
      putBack.push(note);
      log(note);
    };
    const result = await reframe(options.video, { ...options, log, putBack: told, program: program(), mode: options.crop && options.mode !== "fit" ? undefined : options.mode });
    done = true;
    process.stdout.write(options.json ? toJson(result.plan && !result.gif ? result.crop : result.formats, 2) + "\n" : summary(result) + "\n");
  } catch (err) {
    // A signal that came while ffmpeg or ffprobe ran, a run spawnSync
    // made too, is heard first (turn()), and one that may have stopped
    // ffmpeg or ffprobe a moment before this process heard its own, as when
    // the whole process group is stopped, gets a second to come: the run
    // then says it was stopped and ends by that signal.
    await turn();
    if (stoppedLately()) await new Promise((resolve) => setTimeout(resolve, 1000));
    // A --params-once file was removed once its parameters were taken,
    // and the message says so. The process ends once the words are
    // written, as a reader that reads slowly gets all of them (an exit
    // here cut stdout at 64 KiB); no ffmpeg or ffprobe the run started is
    // still going then, as the run fails only once those under way ended.
    const message = removedWords(withPutBack(err.message), form);
    if (options.json) process.stdout.write(toJson({ ok: false, error: escaped(message) }) + "\n");
    process.stderr.write(`${terminal(`reframekit: ${message}`)}\n`);
    process.exitCode = 1;
  }
}

// The process ends once main's last words are written, or 10 s after the
// reader last took any of them (lib/params.js endInTime()).
if (require.main === module) main().finally(() => require("./lib/params").endInTime());

module.exports = { parse, readArgv, readObject, build, parseTime, summary, dryRunPlan, program, stoppedText, USAGE, PLACES };
