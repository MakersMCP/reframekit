"use strict";

// ffmpeg and ffprobe, the ones already on the machine. Arguments always go
// as a list, never through a shell, and the helper files a filter graph
// reads or writes are named relative to a work folder that is the run's
// cwd, so no path ever has to be written inside a filter graph.

const fs = require("node:fs");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const { WHY, SIGNALS, wayIn } = require("./folder");
const { layoutOf, cutText } = require("./mp4");
const { rateUnsaid, writerOf } = require("./matroska");
const { tell } = require("./media");
const { keepGiven, forgetGiven } = require("./given");
const { cut } = require("./params");
const { escaped, terminal } = require("./text");
const { findProgram } = require("./program");
const { chunksOf } = require("./chunks");
const { statedSound, statedEnd, lastStands, heardOf, soundEnd, unsure, noDecoder, Clock } = require("./tracks");
const { fieldsNamed, fieldsFound, linesTurned, madeWhole } = require("./fields");
const { kindOf, isHdr } = require("./hdr");
// Which ffmpeg and ffprobe a run starts (FFMPEG_PATH, FFPROBE_PATH, the
// LAUNCH_FILM_ names, PATH), found and asked their versions before any
// work, and what a run says of one it cannot start. ASK is the longest a
// run of either may take that only says what it is or what it has
// (-version, -filters, -encoders).
const { MISSING, ASK, SHORT, ffmpegSource, ffprobeSource, find, locate, again, startEnv, inColor } = require("./tools");

// What checkTools() found, for the variables, the PATH and the folder the
// run was started in that it found it with: every later run of ffmpeg and
// ffprobe starts the very files that answered, by their whole paths.
let checked = null;

const VARIABLES = ["FFMPEG_PATH", "LAUNCH_FILM_FFMPEG", "FFPROBE_PATH", "LAUNCH_FILM_FFPROBE"];
function toolsKey() {
  let here = "";
  try {
    here = process.cwd();
  } catch {
    // A folder taken away since: on Windows a path from the root of a
    // drive left unnamed is made whole on its drive.
  }
  const pathKey = Object.keys(process.env).find((k) => (process.platform === "win32" ? k.toUpperCase() === "PATH" : k === "PATH"));
  return JSON.stringify([...VARIABLES.map((name) => process.env[name]), pathKey ? process.env[pathKey] : null, here]);
}
const found = () => (checked && checked.key === toolsKey() ? checked : null);

// The ffmpeg and the ffprobe every run starts, each by its whole path: the
// files checkTools() found, or, before it has, the file the variables or
// PATH's absolute folders give (tools.js locate()), never a bare name,
// which the system would look up again in the folder the program starts
// in, as the run's work folder.
const ffmpegPath = () => (found() ? checked.ffmpeg : locate(ffmpegSource()));
const ffprobePath = () => (found() ? checked.ffprobe : locate(ffprobeSource()));

// Which of the two a program the run starts is: every run of ffprobe
// starts ffprobePath(). One that cannot be found now was not ffprobe's.
const toolOf = (program) => {
  try {
    return program === ffprobePath() ? "ffprobe" : "ffmpeg";
  } catch {
    return "ffmpeg";
  }
};

// The error for a program the system could not start (`err`): one that
// answered before any work, as every run's has, in the words of tools.js
// again(); one not asked yet, as when this module is used on its own, as
// checkTools() would tell of it, or else in those words.
function startFailed(program, err) {
  const tool = toolOf(program);
  if (!found() && !Object.hasOwn(SHORT, err.code)) {
    try {
      find(tool === "ffprobe" ? ffprobeSource() : ffmpegSource());
    } catch (told) {
      return told;
    }
  }
  return again(tool, program, err, Boolean(found()));
}

// With REFRAMEKIT_DEBUG set, every ffmpeg and ffprobe run is shown on
// stderr as it starts, on one line through the kit's one writer, as a
// path it is given can hold a name an earlier run's formats.json gave. A
// file it is passed as its descriptor 3 (`held`, media.js hold()) is shown
// as a shell passes it one.
function debug(tool, args, held = null) {
  if (!process.env.REFRAMEKIT_DEBUG) return;
  const word = (a) => (/^[\w@%+=:,./-]+$/.test(a) ? a : `'${String(a).replace(/'/g, "'\\''")}'`);
  const shown = [...[tool, ...args].map(word), ...(held && held.fds.length ? [`3< ${word(held.file)}`] : [])].join(" ");
  try {
    process.stderr.write(`${terminal(shown)}\n`);
  } catch {
    // stderr is gone.
  }
}

// The filters a run needs: every one its graphs use, those only some runs
// use as well (idet and bwdif for an interlaced picture, channelmap for a
// sound whose channels have odd names, fade for a file cut where
// no shot changes), and those ffmpeg adds itself to turn a picture stored
// sideways or upside down upright, as a phone stores its videos, which
// openVideo() leaves it to do (transpose for a quarter turn, hflip and
// vflip for a half turn or a mirror, rotate for any other angle), so a
// build that lacks one stops before any work, not part way. All are built
// into ffmpeg (no external library), Homebrew's default build included,
// but cropdetect and eq only into a build made with --enable-gpl, as
// Ubuntu's is: FFmpeg's configure gives each of them gpl as what it
// depends on. scdet came in ffmpeg 4.3, every other one before it, so an
// older ffmpeg stops here; the version itself is not checked. 4.4 is
// Ubuntu 22.04's, and the oldest the kit is tested on.
const FILTERS = ["scdet", "cropdetect", "metadata", "sendcmd", "crop", "scale", "color", "lutyuv", "overlay", "gblur", "eq", "fps", "tpad", "trim", "fade", "split", "setsar", "setparams", "setpts", "settb", "format", "lut3d", "lutrgb", "sidedata", "idet", "bwdif", "transpose", "hflip", "vflip", "rotate", "loudnorm", "ebur128", "channelmap", "aresample", "aformat", "afade", "atrim", "asetpts", "volume"];
const GPL_ONLY = new Set(["cropdetect", "eq"]);

const lastLine = (text) => String(text || "").trim().split("\n").filter(Boolean).pop() || "";

// Whether a signal, by its name or its number, is one that stops a run
// (folder.js SIGNALS), as Ctrl-C and whatever runs the kit send. SIGXCPU is
// none here: the limit on processor time is each process's own, so an ffmpeg
// that it ends has failed, and the run goes on to say so.
const { SIGXCPU, ...STOPS } = SIGNALS;
const stops = (signal) => (typeof signal === "number" ? Object.values(STOPS).includes(signal) : Object.hasOwn(STOPS, String(signal || "")));

// When a run of ffmpeg or ffprobe last ended as a signal that stops a run
// can end it: by that signal, or by one it caught, after which ffmpeg ends
// with 255, but, where it came as ffmpeg opened its files, with any other
// code and the words of a file it cannot read, or, ffmpeg 8 and 9, with 0
// and nothing written (unfinished()). It names the signal in words as well
// ("Exiting normally, received signal 15."), but not where it gives its
// errors alone, and a tag of the video can hold the same words, so any end
// but a good one counts. When a whole process group is stopped, as
// makersmcp stops a job and Ctrl-C a terminal's, ffmpeg or ffprobe can end
// before this process hears its own signal, and the run fails over it:
// reframekit.js then gives that signal a moment to come (stoppedLately()).
// A run of spawnSync's that such a signal ended counts too: while it runs,
// Node hears no signal at all. Any other signal, as a crash or the system's
// kill when memory runs out, stops nothing else, and nothing waits for it.
let signaled = 0;
const stoppedLately = () => Date.now() - signaled < 5000;

// The signals a program raises on itself when it fails, as ffprobe can on
// a file it cannot read.
const CRASHES = new Set(["SIGSEGV", "SIGBUS", "SIGABRT", "SIGFPE", "SIGILL", "SIGSYS", "SIGTRAP"]);

// How a run of ffmpeg or ffprobe that `signal` ended ended, as said after
// the tool's name, with `when` after the signal: stopped, by a signal that
// stops a run; crashed; or killed, as the system kills a process when
// memory runs out (SIGKILL) or at a limit it sets.
const endedBy = (signal, when = "") => {
  if (stops(signal)) return `was stopped (${signal})${when}`;
  if (CRASHES.has(signal)) return `crashed (${signal})${when}`;
  return `was killed (${signal})${when}${signal === "SIGKILL" ? ", as when the machine runs out of memory" : ""}`;
};

// Why a run of ffmpeg or ffprobe (`tool`) that spawnSync made (`r`) did
// not answer, as an error: the system could not start it again (tools.js
// again()), it did not answer within `limit` ms, as on a machine too busy,
// it said more than is taken in, or what else stopped it. `doing` says
// when, as "when asked to list its filters" or "while it read film.mp4".
// One that a signal that stops a run ended carries it (`stopped`), and is
// never a reason of the file it read: a check stops on it rather than
// failing that file's row. One that crashed, or that the system killed,
// carries none.
function unanswered(tool, r, limit, doing = "") {
  const code = r.error && r.error.code;
  const when = doing ? ` ${doing}` : "";
  if (code === "ETIMEDOUT") return new Error(`${tool} did not answer within ${Math.round(limit / 1000)} s${when}: the machine may be too busy. Run reframekit again when the machine is less busy.`);
  if (code === "ENOBUFS") return new Error(`${tool} said more than reframekit takes in${when}`);
  if (r.error) return startFailed(tool, r.error);
  if (r.signal) {
    const err = new Error(`${tool} ${endedBy(r.signal, when)}`);
    if (!stops(r.signal)) return err;
    signaled = Date.now();
    return Object.assign(err, { stopped: r.signal });
  }
  const said = lastLine(r.stderr);
  return new Error(`${tool} failed${when}${said ? `: ${said}` : `, ending with ${r.status}`}`);
}

// A run of ffmpeg or ffprobe that has to answer before any work: its
// output, or the error unanswered() gives.
function ask(tool, args, doing) {
  debug(tool, args);
  const r = spawnSync(tool, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: ASK, maxBuffer: 8 * 1024 * 1024, env: startEnv() });
  if (r.error || r.status !== 0) throw unanswered(tool, r, ASK, doing);
  return String(r.stdout || "");
}

// Both tools start, answer as ffmpeg and ffprobe do and ffmpeg has the
// filters, or the run stops before any work with what is missing, or with
// the tool's path and what the system or the tool said (tools.js find()).
// A tool that a signal that stops a run ended as it was asked, as when the
// whole process group is stopped, gives that signal a moment to come
// (stoppedLately()).
function checkTools() {
  if (found()) return checked;
  const key = toolsKey();
  const tools = [];
  for (const source of [ffmpegSource(), ffprobeSource()]) {
    try {
      tools.push(find(source, debug));
    } catch (err) {
      if (stops(err.signal)) {
        signaled = Date.now();
        err.stopped = err.signal;
      }
      throw err;
    }
  }
  const [ffmpeg, ffprobe] = tools;
  // What ffmpeg says of its version, "ffmpeg version 8.0.1 ...", as
  // -version says it after -hide_banner too.
  const said = ffmpeg.said;
  const listed = new Set(ask(ffmpeg.file, ["-hide_banner", "-filters"], "when asked to list its filters").split("\n").map((line) => (/^\s*[A-Z.|]{2,3}\s+(\S+)\s/.exec(line) || [])[1]).filter(Boolean));
  const absent = FILTERS.filter((name) => !listed.has(name));
  if (absent.length) {
    const lacks = `This ffmpeg lacks the ${absent.join(", ")} filter${absent.length > 1 ? "s" : ""}`;
    // A build made without --enable-gpl, which a newer one of the same
    // kind would not mend.
    if (absent.every((name) => GPL_ONLY.has(name))) throw new Error(`${lacks}, which ${absent.length > 1 ? "come" : "comes"} only in a build made with --enable-gpl, as Ubuntu's is. Install such a build of ffmpeg (4.4 or later) or point FFMPEG_PATH at one.`);
    const gpl = absent.some((name) => GPL_ONLY.has(name));
    // A build without scdet is older than 4.3. One that has scdet but not
    // another filter, all of them older, was made with that filter left
    // out: a full build has it, a newer one need not.
    const kind = absent.includes("scdet") ? "newer" : "full";
    throw new Error(`${lacks}. Install a ${kind} build of ffmpeg (4.4 or later)${gpl ? ", made with --enable-gpl," : ""} or point FFMPEG_PATH at one.`);
  }
  const version = /ffmpeg version (\S+)/.exec(said);
  checked = { key, ffmpeg: ffmpeg.file, ffprobe: ffprobe.file, version: version ? version[1] : "unknown" };
  return checked;
}

// The reasons the system gives for a write or a read it refused, as a
// full disk or a quota, which ffmpeg names before its closing words in
// the system's own words, with the code Node gives each. A Mac words a
// quota used up as "Disc quota exceeded", Linux as "Disk quota exceeded".
const REFUSALS = [
  [/No space left on device/i, "ENOSPC"],
  [/Dis[ck] quota exceeded/i, "EDQUOT"],
  [/Permission denied/i, "EACCES"],
  [/Input\/output error/i, "EIO"],
  [/Read-only file system/i, "EROFS"],
  [/File too large/i, "EFBIG"],
  [/Cannot allocate memory/i, "ENOMEM"],
];
const REASONS = REFUSALS.map(([words]) => words.source).join("|");
// Such a reason where ffmpeg puts one: at the end of its line, after a
// colon ("Error writing trailer of square.mp4: No space left on device")
// or in brackets ("Task finished with error code: -28 (No space left on
// device)"), or as the whole line.
const REFUSED = new RegExp(`(?:^|: )(${REASONS})$|\\((${REASONS})\\)$`, "i");
// ffmpeg's own closing words and its progress lines, which say nothing of
// why it failed.
const CLOSING = /^(Conversion failed!|Exiting normally|(frame|size|video|audio)[=:]|Press \[q\])|Task finished with error code|Terminating thread with return code/;

// The colors of what ffmpeg and ffprobe say, which each that reads a file
// is started with (tools.js inColor()): a warning or an error starts with
// two codes, for what is behind its letters and for the letters, and the
// [name @ 0x...] before a message has two of its own. No word of the file
// can start a line so, as they print the escape character of a code as a ?
// in a message, and give the file's streams and tags no color. The codes
// tell a line of theirs from one that a line break in the file's words
// starts, as in the key of a tag, the language of a track or the kind a
// Matroska file gives for itself.
const COLOR = /\x1b\[[\d;]*m/g;
const CODES = String.raw`\x1b\[48;5;\d+m\x1b\[38;5;\d+m`;
const COLORED = new RegExp(String.raw`^(?:\x1b\[0m)?${CODES}`, "m");
const OWN = new RegExp(String.raw`^(?:\x1b\[0m)?${CODES}(?:\[[^\x1b\]]*\] \x1b\[0m|(?!\[))`);
const plain = (text) => String(text || "").replace(COLOR, "");

// The lines of a run's stderr that are ffmpeg's own words, without their
// colors. Where nothing in it has one, as from a script in ffmpeg's place
// that hands none on, they are the lines at the left edge, but for the
// Input # and Output # lines, which name a file: the lines indented under
// them give its streams and its metadata (a title, a line of a title that
// has several, a comment, a chapter's name). So the words of a file's name
// or of its tags, as a video titled "File too large? Here is how to fit any
// video", are never taken for what ffmpeg says.
function ownWords(stderr) {
  const said = String(stderr || "");
  const own = COLORED.test(said) ? (line) => OWN.test(line) : (line) => !/^\s/.test(line) && !/^(Input|Output) #\d+, /.test(line);
  return said
    .split(/\r?\n|\r/)
    .filter(own)
    .map((line) => plain(line).trim())
    .filter(Boolean);
}
// Each of them without the [muxer @ 0x...] it can start with, whose address
// has no 0x on Windows.
const ownLines = (stderr) =>
  ownWords(stderr)
    .map((line) => line.replace(/^(\[[^\]]* @ (?:0x)?[0-9a-f]+\]\s*)+/i, ""))
    .filter(Boolean);

// What a filter of a run, such as loudnorm, said last on its stderr, after
// the [Parsed_loudnorm_0 @ 0x...] it starts with; "" when it said nothing,
// as of sound that has no block. The tags of the video, which ffmpeg lists
// there too, can hold the same words.
function saidBy(filter, stderr) {
  const said = String(stderr || "");
  const [on, off] = COLORED.test(said) ? [String.raw`(?:\x1b\[0m)?${CODES}`, String.raw`\x1b\[0m`] : ["", ""];
  const last = [...said.matchAll(new RegExp(String.raw`^${on}\[Parsed_${filter}_\d+ @ [^\]\r\n]+\] ${off}`, "gm"))].pop();
  return last ? plain(said.slice(last.index + last[0].length)) : "";
}

// A run's stderr without what ffmpeg said there: the lines of -progress.
const SAID = new RegExp(String.raw`${CODES}[\s\S]*?\x1b\[0m`, "g");
const unsaid = (stderr) => String(stderr || "").replace(SAID, "");

// What the system refused, as ffmpeg's line gives it ("No space left on
// device"), and its code (ENOSPC); null when the line gives no such
// reason.
function refusedIn(line) {
  const m = REFUSED.exec(line);
  if (!m) return null;
  const words = m[1] || m[2];
  return { words, code: REFUSALS.find(([w]) => w.test(words))[1] };
}

// The code of what the system refused a failed ffmpeg run, as ENOSPC for a
// full disk, from ffmpeg's own lines on stderr; null when they name none.
function refusal(stderr) {
  const refused = ownLines(stderr).map(refusedIn).find(Boolean);
  return refused ? refused.code : null;
}

// Why a failed ffmpeg run failed, from its own lines on stderr: what the
// system refused, when they name that, in the words the kit gives Node's
// own refusals (folder.js), so a full disk reads the same whichever wrote
// to it; else the last line that says what went wrong (with `telling`),
// or its last line; never its closing words.
function failure(stderr, { telling = false } = {}) {
  const lines = ownLines(stderr);
  const refused = lines.map(refusedIn).find(Boolean);
  if (refused) return WHY[refused.code] || refused.words;
  const said = lines.filter((line) => !CLOSING.test(line));
  return (telling && said.filter((l) => /error|invalid|failed|cannot|no such|not/i.test(l)).pop()) || said.pop() || "";
}

// Whether a run of ffmpeg can start in a folder.
function enterable(folder) {
  try {
    fs.accessSync(folder, fs.constants.X_OK);
    return fs.statSync(folder).isDirectory();
  } catch {
    return false;
  }
}

// The ffmpeg runs going on, so a run that is stopped can stop them too.
const running = new Set();

function stopAll() {
  for (const child of running) kill(child);
  running.clear();
}

// Ends a run of ffmpeg, and on Windows all it started with it: the ffmpeg.exe
// that Chocolatey puts on PATH starts the real one, which went on writing
// without it. taskkill finds those by the one that started them, so it comes
// first. It leaves no signal to tell by, so `ended` has the runs ended here.
const ended = new WeakSet();
function kill(child) {
  ended.add(child);
  try {
    const taskkill = process.platform === "win32" && child.pid && child.exitCode === null && child.signalCode === null && findProgram("taskkill");
    if (!taskkill || spawnSync(taskkill, ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true, timeout: 5000, env: startEnv() }).status !== 0) child.kill("SIGKILL");
  } catch {
    // Gone already.
  }
}

// Windows starts no program in a folder whose whole path has more characters
// than this, and says of it only that something is not there.
const START_MOST = 258;

// Runs ffmpeg to its end and resolves { code, stdout, stderr }: stdout as
// one Buffer (only when `collect`), stderr's last `keep` characters as
// text. `onLine` gets every stderr line; `onStdout` gets stdout as it
// comes, for a stream of raw frames, and answers false once it needs no more,
// which ends the run at once and well (`enough`): nobody reads that pipe any
// longer, and ffmpeg would wait on it. `onChunk` is the same for one that takes
// its time: what it answers is waited for, and ffmpeg waits with it, so that a
// signal is heard meanwhile. `held` is a file held open that it reads (media.js
// hold()). A run that is not done after `timeout` milliseconds is killed. In a
// run's hidden folder ffmpeg starts in the very folder the run made, or not at
// all (folder.js wayIn()), as it writes over what has the names it is given.
function run(args, { cwd, timeout = 0, onLine, onStdout, onChunk, collect = false, keep = 200_000, tool = ffmpegPath(), held = null } = {}) {
  return new Promise((resolve, reject) => {
    let child;
    let timer = null;
    debug(tool, args, held);
    // A tool that cannot be started now fails in the words tools.js gives
    // it, whether Node throws the error, as for a script whose #! line
    // leads back to itself, or gives it a moment later. A start that fails
    // for want of the folder it was to run in is that folder's, not the
    // tool's.
    const failed = (err) => {
      if (!/^spawn/.test(err.syscall || "")) return reject(err);
      if (cwd && !enterable(cwd)) return reject(new Error(`Cannot start ${path.basename(tool)} in ${cwd}: the folder is gone or may not be entered`));
      const long = process.platform === "win32" && cwd ? path.resolve(cwd).length : 0;
      if (long > START_MOST) return reject(new Error(`Cannot start ${path.basename(tool)} in ${cwd}, the folder this run works in: Windows starts no program in a folder whose whole path has more than ${START_MOST} characters, and this one has ${long}. Pass a folder with --out whose path is ${long - START_MOST} characters shorter`));
      reject(startFailed(tool, err));
    };
    try {
      child = spawn(tool, args, { cwd: cwd && wayIn(cwd), stdio: ["ignore", "pipe", "pipe", ...(held ? held.fds : [])], env: inColor() });
    } catch (err) {
      failed(err);
      return;
    }
    running.add(child);
    child.on("error", (err) => {
      running.delete(child);
      if (timer) clearTimeout(timer);
      failed(err);
    });
    // With no file descriptor left Node makes no pipes, and gives the
    // error a moment later.
    if (!child.stdout || !child.stderr) return;
    // Of a program Windows does not start Node has an error for each pipe too,
    // which ends the kit where nobody listens. The one above says why.
    for (const pipe of [child.stdout, child.stderr]) pipe.on("error", () => {});
    const out = [];
    let stderr = "";
    let partial = "";
    let enough = false;
    const stop = () => {
      enough = true;
      kill(child);
    };
    const take = async () => {
      for await (const chunk of chunksOf(child.stdout)) if ((await onChunk(chunk)) === false) return stop();
    };
    // The pipe's own error says no more than the run's end does.
    const taken = onChunk && take().catch(() => {});
    if (!onChunk) child.stdout.on("data", (chunk) => {
      if (enough) return;
      if (onStdout && onStdout(chunk) === false) stop();
      if (collect) out.push(chunk);
    });
    child.stderr.on("data", (chunk) => {
      const text = chunk.toString("utf8");
      stderr = (stderr + text).slice(-keep);
      if (!onLine) return;
      const lines = (partial + text).split(/\r?\n|\r/);
      partial = lines.pop();
      for (const line of lines) onLine(line);
    });
    if (timeout) {
      timer = setTimeout(() => kill(child), timeout);
      timer.unref();
    }
    child.on("close", (code, by) => {
      const signal = by || (code !== 0 && ended.has(child) ? "SIGKILL" : null);
      running.delete(child);
      if (timer) clearTimeout(timer);
      if (onLine && partial) onLine(partial);
      const over = () => {
        if (enough) return resolve({ code: 0, signal: null, enough, stdout: collect ? Buffer.concat(out) : null, stderr });
        if (signal ? stops(signal) : code !== 0) signaled = Date.now();
        resolve({ code: signal ? -1 : code, signal, stdout: collect ? Buffer.concat(out) : null, stderr });
      };
      // The last chunks can still be with onChunk.
      if (taken) taken.then(over);
      else over();
    });
  });
}

// Whether a run that ended well (0) still failed to write its file, the
// `wrote` it was to write, whole. ffmpeg 4.4 ends well when a write fails as
// it writes a file's trailer, where an MP4 has its index, as a disk or a
// quota that fills up then makes it, and when one fails as it writes a
// picture, of which it says nothing at all; ffmpeg 8 ends with an error.
// The file itself says it, read back: an MP4's boxes, or a JPEG's end. No
// line of ffmpeg's does: a run's stderr gives the tags of the files it
// reads as well, and a line break in a tag's key or in a track's language
// puts words of the video's own there as a line of ffmpeg's, so a video
// with "No space left on device" in one had its finished file thrown away.
// One that is not there is for the caller to tell, and may be a signal's
// doing (`signaled`).
function whole(file) {
  if (/\.jpg$/.test(file)) {
    const bytes = fs.readFileSync(file);
    return bytes.length > 4 && bytes.readUInt16BE(0) === 0xffd8 && bytes.readUInt16BE(bytes.length - 2) === 0xffd9;
  }
  const lay = layoutOf(file);
  return Boolean(lay && lay.mp4 && !lay.cut && lay.boxes.includes("moov"));
}
function unfinished(r, wrote) {
  if (r.code !== 0 || !wrote) return false;
  if (fs.existsSync(wrote)) return !whole(wrote);
  signaled = Date.now();
  return false;
}
const SHORT_FILE = "the file it wrote stops short of its end, as when the disk or the quota is full";

// run(), failing with what ffmpeg said when it does not end well, or ends
// well with a file it did not write whole (`wrote`, unfinished()). The
// error carries the code of what the system refused (`refused`), so the
// run names a full disk with its folder (reframe.js), or the signal that
// ended ffmpeg (`signal`), whose last line is then only a stream it was
// reading (endedBy()).
async function mustRun(args, what, { wrote = null, ...options } = {}) {
  const r = await run(["-hide_banner", "-nostdin", ...args], options);
  const short = unfinished(r, wrote);
  if (r.code !== 0 || short) {
    const said = short && !refusal(r.stderr) ? SHORT_FILE : failure(r.stderr);
    throw Object.assign(new Error(`${what}: ffmpeg ${r.signal ? endedBy(r.signal) : `failed${said ? `: ${said}` : ""}`}`), { stderr: plain(r.stderr), refused: r.signal ? null : refusal(r.stderr), signal: r.signal || null });
  }
  return r;
}

const rational = (text) => {
  const [a, b] = String(text || "").split("/").map(Number);
  return a > 0 && b > 0 ? a / b : Number(a) > 0 && b === undefined ? Number(a) : 0;
};

// A picture's rates from its average rate and its base rate, ffprobe's
// avg_frame_rate and r_frame_rate: { fps, baseFps, variable }. Its frames
// do not come at one steady rate when the average is more than 1% under
// the base. An average over the base comes of frames that share a time,
// as where ffmpeg's copy of an MPEG-TS joined from two recordings puts
// frames of the second at the times of the first's last ones, not of
// uneven frames: its rate is then the base.
function ratesOf(avg, base) {
  if (avg > 0 && base > 0 && avg > base * 1.01) return { fps: base, baseFps: base, variable: false };
  return { fps: avg || base, baseFps: base || avg, variable: Boolean(avg && base && (base - avg) / base > 0.01) };
}

// The same by when its frames come, `times` in seconds, for a video whose rate ffprobe
// guessed (`rateGuessed`), or null where there are too few. A browser that records a page
// states no rate and writes a frame where something changed: one that was typed on for
// three seconds before it scrolled was given 11 frames a second, and another 1000. Where
// they come evenly it is the rate they come at, the `guess` where that is about the same,
// else the whole or common one that their thousandths of a second hide: a stream can name
// twice its rate. Where not, the guess holds where no second has more frames, and for one
// over 60, a screen's clock most often, where a second has about as many. Else it is that of
// the second that has the most of them, as the frames of a screen, or of half of one, come:
// 60 or 30. A page's turn or a short scroll lasts a third of a second, in which no second
// has more than 30: ten frames in a row tell it (`pace`), which is the `fastest` the notes
// name. Frames that share a time, as those of two recordings joined can, count as one.
const COMMON = [24000 / 1001, 24, 25, 30000 / 1001, 30, 48, 50, 60000 / 1001, 60];
function ratesBy(all, guess) {
  const times = (all || []).filter((t, i) => i === 0 || t - all[i - 1] > 0.005);
  const lasts = times.length > 2 ? times[times.length - 1] - times[0] : 0;
  if (!(lasts > 0)) return null;
  const within = Math.min(1, lasts);
  let most = 0;
  for (let a = 0, b = 0; b < times.length; b++) {
    while (times[b] - times[a] > within - 0.002) a++;
    most = Math.max(most, (b - a + 1) / within);
  }
  const steps = Array.from(times.slice(1), (t, i) => t - times[i]).sort((x, y) => x - y);
  const middle = steps[steps.length >> 1];
  const mean = steps.length / lasts;
  let pace = mean;
  for (let i = 9; i < times.length; i++) pace = Math.max(pace, 9 / (times[i] - times[i - 9]));
  const quick = pace > 47;
  const holds = guess <= 120 && most <= guess * 1.1 + 1 && (guess <= 60.5 || most > guess * 0.6) && !(quick && guess < 45);
  const alike = steps.filter((step) => Math.abs(step / middle - 1) < 0.1);
  const rate = alike.length / alike.reduce((a, b) => a + b, 0);
  const even = alike.length > steps.length * 0.9 && Math.abs(mean * middle - 1) < 0.03 && !(quick && rate < 45);
  const near = [...COMMON, Math.round(rate)].reduce((a, b) => (Math.abs(b - rate) < Math.abs(a - rate) ? b : a));
  const evenly = () => (Math.abs(rate / guess - 1) < 0.01 ? guess : Math.abs(near / rate - 1) < 0.005 ? near : rate);
  const baseFps = even ? evenly() : holds ? guess : most > 66 ? most : most > 32 || quick ? 60 : 30;
  return { fps: mean, baseFps, variable: (baseFps - mean) / baseFps > 0.01, fastest: pace > baseFps * 0.92 && pace < baseFps * 1.15 ? baseFps : Math.round(pace) };
}

// A stream's tag, by its name in any letters, or with a language after it
// (DURATION-eng); undefined when it has none.
const tagOf = (stream, key) => {
  const tags = (stream && stream.tags) || {};
  const name = Object.keys(tags).find((n) => n.toUpperCase() === key || n.toUpperCase().startsWith(`${key}-`));
  return name === undefined ? undefined : tags[name];
};

// Seconds from a time such as 00:00:09.000000000, NaN from anything else.
const clock = (text) => {
  const m = /^(\d+):(\d{2}):(\d{2}(?:\.\d+)?)$/.exec(String(text ?? "").trim());
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : NaN;
};

// Asked before each time the kit, ffprobe or ffmpeg opens the video a run was
// given, or the one file a check was, and once more before the run's files or
// the reports go in: whether it is still the file the run first looked at
// (given.js), else the run stops. One written over meanwhile, as by a program
// that renders to the same name again, gave files of one video cut by the
// windows of another, with exit code 0 (kit lessons 2.10).
function sameGiven(name) {
  const why = keepGiven(name);
  if (why) throw new Error(`Cannot read ${name}: ${why}`);
}
// Does the work of a run or a check, `work`, and forgets the files it was given
// once no other goes on in this process: a program that uses the library can do
// several at once, or one after another on a file it has made anew.
let going = 0;
async function withGiven(work) {
  going++;
  try {
    return await work();
  } finally {
    going--;
    if (!going) forgetGiven();
  }
}

// How ffprobe and ffmpeg are given a file: its demuxer named, as its own
// first bytes tell it (media.js), so that neither the file's name nor what
// is in it has them open another, with the bytes of its ID3v2 tags passed
// (`info.skip`), and its whole path, so that a name like
// take:2.mp4 is never read as a protocol, or, for a file held open
// (`info.held`, media.js hold()), where they find it once it is passed them.
// Asked for right before each start, so that the file the run was given
// (`info.given`, its name as given) is looked at again there.
const opening = (info, file = info.file) => {
  if (info.given) sameGiven(info.given);
  return [...(info.skip ? ["-skip_initial_bytes", String(info.skip)] : []), "-f", info.demuxer, "-i", info.held ? info.held.at : path.resolve(file)];
};

// What a program wrote on the file it opened as `at`, without that name,
// wherever it stands.
const unnamed = (stderr, at) => String(stderr || "").split(at).join("");

// The last line of its own there, for a reason that names the file itself:
// without the colon after that name, cut, as a line can hold what the file
// says, and with its control characters written out (text.js), as it goes
// into the JSON files and the notes too.
const reasonIn = (stderr, at) => escaped(cut((ownWords(unnamed(stderr, at)).pop() || "").replace(/^\s*:\s*/, ""), 300));

// What ffprobe says of an MP4 whose index it cannot read, on a line of its
// own after what logged it, in brackets: ffprobe 4.4, 8 and 9 give the
// demuxer there, [mov,mp4,m4a,3gp,3g2,mj2 @ 0x...], where ffmpeg 9 gives
// the input it opens, [in#0 @ 0x...]. So the words alone are read, never
// the name before them, and since they then do not tell which demuxer
// said them, they count only for a file that starts as an MP4 (probe()).
const INDEX_UNREAD = /^\[[^\]\r\n]+\] error reading header$/m;

// What reframekit needs to know about a file, from ffprobe. Sizes are the
// picture as it is shown: square pixels, turned by its rotation. A file
// whose container does not state its length (a WebM a browser recorded,
// anything ffmpeg wrote to a pipe) is `unstated`, its duration 0 until
// measureLength() measures it. `name` is the file as the errors name it,
// as it was given. An error about the file carries why apart (`why`), as
// a check's row gives it, an ffprobe that crashed on it or that the
// system killed as it read it too, and a description of it too long to
// take in; one about ffprobe has none, as an ffprobe stopped by a signal
// that stops a run, which says nothing of the file. Its kind is told before
// ffprobe opens it (`demuxer`, media.js), and one of none is refused; a file
// held open already (`held`, media.js hold()) is read as it is held. `given`
// says that it is the file the run was given (sameGiven()). `asked` are the sound
// tracks to hear, counted from 0, in place of those a player plays (tracks.js).
function probe(file, name = file, held = null, given = false, asked = null) {
  const cannot = (why) => Object.assign(new Error(`Cannot read ${name}: ${why}`), { why });
  if (given) sameGiven(name);
  let kind;
  try {
    kind = held || tell(file);
  } catch (err) {
    throw err.why ? cannot(err.why) : err;
  }
  const { format: demuxer, skip } = kind;
  const opened = { file, demuxer, skip, held, given: given ? name : null };
  const args = ["-v", "error", "-show_format", "-show_streams", "-of", "json", ...opening(opened)];
  const program = ffprobePath();
  debug(program, args, held);
  const r = spawnSync(program, args, { encoding: "utf8", stdio: ["pipe", "pipe", "pipe", ...(held ? held.fds : [])], timeout: 120_000, maxBuffer: 64 * 1024 * 1024, env: inColor() });
  // A description longer than the 64 MB taken in, which Node stops
  // ffprobe at: the file's own reason, as a title or a comment of many MB
  // gives it, not a run of ffprobe that failed.
  if (r.error && r.error.code === "ENOBUFS") throw cannot("ffprobe's description of it runs over 64 MB, as for a file whose tags are that large");
  if (r.error || stops(r.signal)) throw unanswered(program, r, 120_000, `while it read ${name}`);
  // An MP4 cut inside its index (the moov box), as a copy or a recording
  // that stopped there leaves it, is said to be cut short there whatever
  // ffprobe makes of it. Where ffprobe still reads the part of the index
  // that is there, the tracks it gives are only as far as the cut, as one
  // of no picture or a picture of 0x0, and nothing measured of them holds.
  if (given) sameGiven(name);
  const lay = layoutOf(held ? held.fd : file);
  if (lay && lay.cut && lay.cut.box === "moov") throw cannot(`it is ${cutText(lay.cut)}`);
  if (r.status !== 0) {
    // ffprobe's own words, without the path it names the file by, so a name
    // such as "No such file here.mp4" is never read as what it says.
    const at = held ? held.at : path.resolve(file);
    const said = ownWords(unnamed(r.stderr, at)).join("\n");
    if (/No such file/i.test(said)) throw cannot("no such file");
    // An ffprobe that has no such demuxer, as none before ffmpeg 9 has the
    // one of an animated WebP.
    if (/Unknown input format/i.test(said)) throw cannot(`this ffmpeg cannot read a file of its kind: it has no ${demuxer} demuxer${demuxer === "webp_anim" ? ", as ffmpeg 9 has" : ""}`);
    // An MP4 a copy or a recording left cut short, which ffprobe calls a
    // file it cannot read in other words wherever the cut falls: the end
    // of the file when cut in its index, data it does not know when cut
    // further in, no index when the index was to come after the media.
    // Its words about the index count only for a file that starts as an
    // MP4 does. One cut inside the header of its index, when the index comes last,
    // is said to have none, which tells more than where the cut is.
    if (lay && lay.cut && !lay.cut.header) throw cannot(`it is ${cutText(lay.cut)}`);
    if (lay && lay.mp4 && /moov atom not found/i.test(said)) throw cannot("it has no index (the moov box), as an MP4 whose recording or copy stopped before its end");
    if (lay && lay.mp4 && INDEX_UNREAD.test(said)) throw cannot("ffmpeg cannot read its index (the moov box)");
    if (lay && lay.cut) throw cannot(`it is ${cutText(lay.cut)}`);
    // An ffprobe that crashed on the file, or that the system killed as it
    // read it, as when memory runs out: said so, not by a line it wrote
    // before.
    if (r.signal) throw cannot(`ffprobe ${endedBy(r.signal)}`);
    if (/Invalid data found|could not find codec/i.test(said)) throw cannot("it is cut short or damaged, or holds what ffmpeg does not read");
    if (/Permission denied/i.test(said)) throw cannot("permission denied");
    throw cannot(reasonIn(r.stderr, at) || "ffprobe failed");
  }
  let info;
  try {
    info = JSON.parse(r.stdout);
  } catch {
    throw cannot("ffprobe gave no answer");
  }
  const format = info.format || {};
  const streams = info.streams || [];
  const v = streams.find((s) => s.codec_type === "video" && !(s.disposition && s.disposition.attached_pic));
  const spoken = streams.filter((s) => s.codec_type === "audio");
  // A stream's own length. A Matroska file or a WebM gives a stream no
  // length, or the whole file's: there it is in the DURATION tag ffmpeg
  // writes on each stream, the moment the stream ends (mkvmerge writes it
  // as DURATION-eng, and the frames as NUMBER_OF_FRAMES-eng). 0 when it
  // is not known.
  const matroska = /matroska|webm/.test(format.format_name || "");
  // It does so as the video is done, going back in the file: not into a pipe,
  // nor where it was stopped before. There the file keeps the length it was begun
  // with, the one asked for or that of the film it was cut from, whose tag
  // DURATION-eng the stream keeps as well. None of these is the file's own, so it
  // is one that states no length.
  const early = matroska && !Object.keys((v && v.tags) || {}).some((key) => /^duration$/i.test(key)) && /^Lavf/.test(writerOf(held ? held.fd : file, skip));
  const ownLength = (s) => {
    if (early) return 0;
    const start = Number(s.start_time) || 0;
    if (!matroska) return Number(s.duration) || 0;
    const end = clock(tagOf(s, "DURATION"));
    return end > start ? end - start : end > 0 ? end : 0;
  };
  let video = null;
  if (v) {
    // The order it states, or the one its first frame does (fields.js).
    const unordered = fieldsNamed({ codec: v.codec_name || "", fieldOrder: v.field_order }) === null;
    const fieldOrder = (unordered && fieldsOf(opened, v.index)) || v.field_order || "";
    const sides = v.side_data_list || [];
    const sideRotation = sides.map((d) => Number(d.rotation)).find((n) => Number.isFinite(n));
    const rotation = Number.isFinite(sideRotation) ? sideRotation : Number((v.tags || {}).rotate) || 0;
    const [sn, sd] = String(v.sample_aspect_ratio || "1:1").split(":").map(Number);
    const sar = sn > 0 && sd > 0 ? sn / sd : 1;
    // Without the edges the file hides, as an iPhone's Live Photo does: ffmpeg cuts them
    // off by itself from 7.1 on, and its ffprobe names them from then on.
    const { crop_left: left = 0, crop_right: right = 0, crop_top: top = 0, crop_bottom: bottom = 0 } = sides.find((side) => side.side_data_type === "Frame Cropping") || {};
    const width = Math.max(0, (Number(v.width) || 0) - left - right);
    const height = Math.max(0, (Number(v.height) || 0) - top - bottom);
    // Square pixels first, then the turn.
    let w = Math.round(width * sar);
    let h = height;
    const turned = Math.abs(Math.round(rotation / 90)) % 2 === 1;
    if (turned) [w, h] = [h, w];
    const [avg, base] = [rational(v.avg_frame_rate), rational(v.r_frame_rate)];
    const rates = ratesOf(avg, base);
    const leftOpen = matroska && rateUnsaid(held ? held.fd : file, v.index, skip);
    video = {
      index: v.index,
      codec: v.codec_name || "",
      profile: v.profile || "",
      // As ffprobe gives it, 40 for H.264's 4.0, and under 0 where it cannot tell.
      level: Number.isFinite(v.level) ? v.level : -99,
      width,
      height,
      // The lines it is stored with, those it hides too, by which a player tells the
      // matrix of one that does not name it (see colorOf()).
      lines: Number(v.height) || 0,
      displayWidth: w,
      displayHeight: h,
      rotation: ((Math.round(rotation) % 360) + 360) % 360,
      // How far with the clock ffmpeg turns its lines, which the older tag counts so.
      clockwise: linesTurned(sides, Number.isFinite(sideRotation) ? -sideRotation : rotation),
      // Whether the file says how its picture is turned or mirrored (see openVideo()).
      placed: Boolean(Number((v.tags || {}).rotate)) || sides.some((side) => side.rotation !== undefined || side.side_data_type === "Display Matrix"),
      sar: Math.abs(sar - 1) < 0.001 ? "1:1" : `${sn}:${sd}`,
      sarValue: sar,
      // Its rates, and whether its frames do not come at one steady rate.
      ...rates,
      // Whether the file leaves open how long a frame of it is shown.
      rateUnsaid: leftOpen,
      // Whether that rate is a guess of ffprobe's from the first frames, or a clock's
      // (ratesBy()), as that of every video is whose frames come unevenly.
      rateGuessed: leftOpen || base > 60.5 || avg > base * 1.01 || rates.variable,
      frames: Number(v.nb_frames) || (matroska && Number(tagOf(v, "NUMBER_OF_FRAMES"))) || 0,
      pixFmt: v.pix_fmt || "",
      fieldOrder,
      colorTransfer: v.color_transfer || "",
      colorSpace: v.color_space || "",
      colorPrimaries: v.color_primaries || "",
      colorRange: v.color_range || "",
      startTime: Number(v.start_time) || 0,
      duration: ownLength(v),
      bitRate: Number(v.bit_rate) || 0,
    };
  }
  const soundOf = (s) => ({
    index: s.index,
    codec: s.codec_name || "",
    profile: s.profile || "",
    sampleRate: Number(s.sample_rate) || 0,
    channels: Number(s.channels) || 0,
    layout: s.channel_layout || "",
    samples: /^(|unknown)$/.test(s.sample_fmt || "") ? null : s.sample_fmt,
    startTime: Number(s.start_time) || 0,
    duration: ownLength(s),
    bitRate: Number(s.bit_rate) || 0,
  });
  // Every sound track, counted from 1, and whether a player has it on by itself,
  // which an MP4 or a MOV says of each and no other file: check.js holds a file to
  // them where its place names how many.
  const indexed = /mp4|mov/.test(format.format_name);
  const sounds = spoken.map((s, n) => ({ ...soundOf(s), track: n + 1, on: !(indexed && s.disposition && s.disposition.default === 0) }));
  if (sounds.length > 1) for (const one of sounds) if (unsure(one)) one.undecoded = undecodedIn(opened, one.index);
  // Those the files have, as one.
  const says = indexed && sounds.length > 1 ? indexSays(statedSound, file, held) : null;
  if (says && says.length === sounds.length) for (const [n, { pause }] of says.entries()) sounds[n].pause = pause;
  const hears = asked ? asked.filter((n) => n < sounds.length) : heardOf(sounds, says);
  const heard = hears.map((n) => sounds[n]);
  let bytes = Number(format.size) || 0;
  if (!bytes) {
    try {
      bytes = fs.statSync(file).size;
    } catch {
      // Left at 0.
    }
  }
  // Where the video's time starts: at the earliest of its picture and its
  // sound (the tracks the files carry), as the file states their starts, else at
  // the file's start.
  const startOf = (s) => (s && s.start_time !== undefined && Number.isFinite(Number(s.start_time)) ? Number(s.start_time) : null);
  const starts = [v, ...hears.map((n) => spoken[n])].map(startOf).filter((n) => n !== null);
  const origin = starts.length ? Math.min(...starts) : Number.isFinite(Number(format.start_time)) ? Number(format.start_time) : 0;
  const stated = Number(format.duration) || 0;
  const duration = early ? 0 : stated || (video && video.duration) || 0;
  return {
    file,
    demuxer,
    skip,
    held,
    given: opened.given,
    bytes,
    duration,
    unstated: !(duration > 0) && Boolean(video),
    // The length such a file states all the same, or 0.
    statedAs: early ? stated : 0,
    measured: false,
    origin,
    // Whether a stream states where it starts, so that the origin is not
    // measured.
    startsGiven: starts.length > 0,
    // Whether nothing else in it lasts, no sound either, so that the length it
    // states is the picture's.
    alone: streams.every((s) => s === v || s.codec_type === "attachment" || Boolean(s.disposition && s.disposition.attached_pic)),
    // How many sound tracks the file has, each of them, and the ones heard, the
    // first of which is `audio`: a run with no sound to set has null there.
    audioTracks: sounds.length,
    sounds,
    heard,
    formatName: format.format_name || "",
    // Whether it says where it was filmed, as an iPhone's and an Android phone's do, or can:
    // an action camera writes where it was into a track of its own data. A timecode,
    // chapters and what an iPhone tells of the faces in its pictures (mebx) are none.
    saysPlace: Object.keys(format.tags || {}).some((key) => /\blocation\b/i.test(key)),
    ownData: streams.some((s) => s.codec_type === "data" && !/^(tmcd|text|fdsc|mebx)$/.test(s.codec_tag_string || "")),
    subtitles: streams.filter((s) => s.codec_type === "subtitle").length,
    bitRate: Number(format.bit_rate) || 0,
    startTime: Number(format.start_time) || 0,
    video,
    audio: heard[0] || null,
  };
}

// What the index of an MP4 or a MOV says of its tracks, as one of the readers of
// tracks.js takes it from there, or null.
function indexSays(reader, file, held) {
  let fd = null;
  try {
    fd = held ? held.fd : fs.openSync(file, "r");
    return reader(fd);
  } catch {
    return null;
  } finally {
    if (fd !== null && !held) fs.closeSync(fd);
  }
}

// The sound tracks a run hears of a video, none where its sound is left out.
const hearing = (info) => (info.audio ? info.heard || [info.audio] : []);

// Where the one sound of several of them ends, from the video's origin, where the times
// of one jump, and which do (soundEnd() in tracks.js). Infinity where none do: the sound
// goes as far as the video then, as a file can state less of a track than it holds. A
// picture that is one frame, as a cover, says nothing of where the sound ends.
function soundTo(info) {
  const heard = hearing(info);
  if (heard.length < 2 || !heard.every(({ duration }) => duration > 0)) return { end: Infinity, late: [] };
  const from = ({ startTime }) => startTime - (Number.isFinite(info.origin) ? info.origin : 0);
  const { video: v } = info;
  const { end, late } = soundEnd(heard.map((s) => ({ begin: from(s), end: from(s) + s.duration, pause: s.pause })), v && v.duration > 0 && v.frames !== 1 ? from(v) + v.duration : null);
  return { end: late.length ? end : Infinity, late };
}

// Whether ffmpeg has no decoder for a sound track that ffprobe leaves open (unsure() in
// tracks.js). It ends at once where it has none, and at the track's first sound else.
// One it could not be asked of is taken as described.
function undecodedIn(opened, index) {
  const args = ["-hide_banner", "-nostdin", "-v", "error", ...opening(opened), "-map", `0:${index}`, "-frames:a", "1", "-f", "null", "-"];
  debug(ffmpegPath(), args, opened.held);
  const r = spawnSync(ffmpegPath(), args, { encoding: "utf8", stdio: ["pipe", "pipe", "pipe", ...(opened.held ? opened.held.fds : [])], timeout: 120_000, env: inColor() });
  return noDecoder(ownWords(r.stderr || "").join("\n"));
}

// How the first frame of a stream lies, as ffmpeg decodes it: "tt" or "bb" for
// two fields, of which the upper or the lower comes first, and null for a whole
// picture. For a stream whose description does not say it. ffprobe would be
// asked for the first packet, which holds one field alone where the two are
// pictures of their own. A look that fails tells nothing, and the video is
// taken as it was described.
function fieldsOf(opened, index) {
  const first = (is) => {
    const args = ["-hide_banner", "-nostdin", "-v", "error", ...opening(opened), "-map", `0:${index}`, "-vf", `trim=end_frame=1,select='${is}'`, "-f", "framecrc", "-"];
    debug(ffmpegPath(), args, opened.held);
    const r = spawnSync(ffmpegPath(), args, { encoding: "utf8", stdio: ["pipe", "pipe", "pipe", ...(opened.held ? opened.held.fds : [])], timeout: 120_000, env: inColor() });
    return /^0,/m.test(r.stdout || "");
  };
  if (!first("not(eq(interlace_type,PROGRESSIVE))")) return null;
  return first("eq(interlace_type,BOTTOMFIRST)") ? "bb" : "tt";
}

// The video, and what its frames need to be whole pictures (`interlaced`), as those of two
// fields each do, or null: by what it says of them, then by the pictures themselves
// (fields.js). A look that fails tells nothing, and they are as it says.
async function fieldsIn(info) {
  const { fieldOrder, index } = info.video;
  const look = async (how, level) => {
    const { stdout, stderr } = await run(["-hide_banner", "-nostdin", "-nostats", "-loglevel", level, "-noautorotate", ...opening(info), "-map", `0:${index}`, ...how], { held: info.held, collect: true });
    return `${stdout}\n${stderr}`;
  };
  // Where it names no order the first frame has been asked (fieldsOf()).
  const interlaced = fieldsNamed({ codec: "", fieldOrder }) ? await fieldsFound({ codec: "", fieldOrder }, look) : null;
  return { ...info, video: { ...info.video, interlaced } };
}

// The length of a video whose container does not state it (probe()'s
// `unstated`), from the packets of its picture and of the sound tracks
// heard: from the origin to where the last of them ends, so a file whose
// times start late, as a recording cut from a stream, is as long as its
// picture and sound; its picture's frames; and where its picture and its
// sound each start and end. ffprobe lists the packets through run(), each
// line read as it comes, so a signal stops it with the run, the list of a
// long video is never held whole, and no time limit cuts it off on a slow
// disk. A list that fails, or that has no packet, stops the run with what
// happened. Returns the info, measured. `name` is the video as it was
// given.
//
// With `last`, for a run that makes files of it, a video that leaves open how
// long its last frame is shown (`rateUnsaid`) is measured though it states a
// length: that is the second its longest track ends at, whichever that is, and
// counts from 0, also where the first frame comes late. The last frame shows for
// a thirtieth of a second at least, and to where the sound ends. A recording
// without a sound has its stated length, as the screen can have stood till then:
// a web app writes that in when the recording is over. It has not where ffprobe's
// reader of the file says anything of it, as of one that breaks off, or whose
// bytes go wrong part way: that length counts what is lost. Nor has it where
// that is more than an hour after the last frame. A list that fails leaves such
// a video as it is stated.
const SHOWN_LEAST = 1 / 30;
const STANDS_MOST = 3600;
const AMISS = /^\[(?:in#\d+\/)?matroska,webm @ /;
const UNSTATED = (info) => (info.statedAs ? "states a length that ffmpeg wrote before the video was done" : "does not state its length");
async function measureLength(info, name = info.file, { last = false } = {}) {
  const open = last && info.video.rateUnsaid;
  if (!info.unstated && !open) return info;
  const picture = String(info.video.index);
  const num = (x) => (x === undefined || x === "" || x === "N/A" ? NaN : Number(x));
  let first = Infinity;
  let end = -Infinity;
  const frames = { count: 0, first: Infinity, last: -Infinity, end: -Infinity };
  const blocks = Object.fromEntries(hearing(info).map(({ index }) => [index, { first: Infinity, last: -Infinity, end: -Infinity }]));
  const take = (line) => {
    const [index, pts, dts, dur] = line.trim().split(",");
    const own = index === picture ? frames : Object.hasOwn(blocks, index) ? blocks[index] : null;
    if (!own) return;
    const at = Number.isFinite(num(pts)) ? num(pts) : num(dts);
    if (!Number.isFinite(at)) return;
    const ends = at + (num(dur) > 0 ? num(dur) : 0);
    first = Math.min(first, at);
    end = Math.max(end, ends);
    if (own === frames) frames.count++;
    own.first = Math.min(own.first, at);
    own.last = Math.max(own.last, at);
    own.end = Math.max(own.end, ends);
  };
  let rest = "";
  const r = await run(["-v", "error", "-show_entries", "packet=stream_index,pts_time,dts_time,duration_time", "-of", "csv=p=0", ...opening(info)], {
    tool: ffprobePath(),
    held: info.held,
    onStdout: (chunk) => {
      const lines = (rest + chunk.toString("latin1")).split("\n");
      rest = lines.pop();
      for (const line of lines) take(line);
    },
  });
  if (rest) take(rest);
  const cannot = (why) => Object.assign(new Error(`${name} ${why}`), { why: `it ${why}` });
  const lacks = info.unstated ? UNSTATED(info) : "does not say how long its last frame is shown";
  // A signal that stops a run says nothing of the file: a check stops on
  // it. A crash, or a kill as when memory runs out, is the file's reason.
  if (stops(r.signal)) throw Object.assign(new Error(`${name} ${lacks}, and ffprobe ${endedBy(r.signal, " while it measured it")}`), { stopped: r.signal });
  if (!info.unstated && (r.signal || r.code !== 0 || !frames.count)) return info;
  if (r.signal) throw cannot(`${lacks}, and ffprobe ${endedBy(r.signal, " while it measured it")}`);
  if (r.code !== 0) {
    const last = reasonIn(r.stderr, info.held ? info.held.at : path.resolve(info.file));
    throw cannot(`${lacks}, and ffprobe could not measure it: ${last || `ffprobe exited with ${r.code}`}`);
  }
  if (!Number.isFinite(first)) throw cannot(`${lacks}, and ffprobe found no packet of its picture or its sound to measure it by`);
  const origin = info.startsGiven ? info.origin : first;
  if (open) end = Math.max(end, frames.last + SHOWN_LEAST);
  if (!info.unstated) {
    const stated = info.duration + Math.min(0, origin);
    if (info.alone && stated <= end + STANDS_MOST && !ownWords(r.stderr).some((line) => AMISS.test(line))) end = Math.max(end, stated);
    return { ...info, origin, duration: Math.max(0, end - origin) };
  }
  const video = { ...info.video, frames: info.video.frames || frames.count };
  if (!(video.duration > 0) && frames.count) Object.assign(video, { startTime: frames.first, duration: Math.max(0, frames.end - frames.first) });
  const heard = hearing(info).map((one) => {
    const { first: from, end: to } = blocks[one.index];
    return one.duration > 0 || !Number.isFinite(from) ? one : { ...one, startTime: from, duration: Math.max(0, to - from) };
  });
  return { ...info, origin, duration: Math.max(0, end - origin), unstated: false, measured: true, video, heard, audio: heard[0] || null };
}

// The last picture of a video, out of its packets in the file's order: take() gets each
// one's second, how long it lasts and whether the file keeps it from being shown, `at` is
// the second the last one shown comes at, and end() the one it goes at, `step` after it
// where the file does not say: what stands beside it is that in an MP4 or a MOV (`info`)
// only where tracks.js lastStands() finds it so.
function lastPicture(info) {
  const gaps = /\bmov\b/.test(info.demuxer);
  let at = -Infinity;
  let own = 0;
  let tail = 0;
  let before = false;
  return {
    take(t, lasts, hidden = false) {
      before = !hidden && t < at;
      if (hidden) return;
      tail = lasts;
      if (t > at) [at, own] = [t, lasts];
    },
    get at() {
      return at;
    },
    end(step) {
      if (!gaps) return at + (own > 0 ? own : step);
      const clock = Number.isFinite(info.origin) ? info.origin : 0;
      return at + (lastStands({ at: at + clock, own, tail, before }, indexSays(statedEnd, info.file, info.held)) || step);
    },
  };
}

// The same of an MP4 or a MOV whose frames go on past the length it states for its
// picture. That is how long they take to decode, which is less than they are shown
// for where they stand for uneven times and are stored out of their order, as
// ffmpeg writes a recording it left the repeated frames out of. A player shows them
// all. Those the file itself keeps from being shown, as an editor leaves them that
// only marks where a recording ends, do not count. A list that fails leaves the
// video as it is stated, and so does a last frame more than an hour past that. `to`
// is the second the part asked for ends at, where it has one: before that length it
// has none of them, and the video's end is not read.
async function framesPast(info, name = info.file, to = null) {
  const { video: v } = info;
  if (!/\bmov\b/.test(info.demuxer) || !(v.duration > 0)) return info;
  const starts = v.startTime - (Number.isFinite(info.origin) ? info.origin : 0);
  const stated = starts + v.duration;
  if (to !== null && to <= stated) return info;
  const last = lastPicture(info);
  try {
    await packetsFrom(info, [v.index], { begin: stated - 1, what: `Looking for the last frame of ${name}` }, (_, at, lasts, hidden) => last.take(at, lasts, hidden));
  } catch (err) {
    if (err.stopped) throw err;
    return info;
  }
  if (!(last.at > stated - 0.0005) || last.at > stated + STANDS_MOST) return info;
  const ends = last.end(1 / (v.fps > 0 ? v.fps : 30));
  return { ...info, duration: Math.max(info.duration, ends), video: { ...v, duration: ends - starts } };
}

// The video as a run that reads it opens it, and the seconds its filter
// graph takes off every time, so that every run counts from the video's
// origin. ffmpeg counts a run's time from the start of the streams the
// run reads when the file is an MPEG-TS or MPEG-PS (.ts, .mts, .m2ts,
// .mpg): a run of the sound alone and one of the picture alone would each
// start at 0, and the gap between the two starts would be lost. -copyts
// keeps the file's own times instead. The second added with -itsoffset
// keeps ffmpeg 4.4 from moving them all the same, which it does to a file
// that starts at 0 when its input offset is 0 too; the graph takes that
// second off with the origin.
//
// A picture that changes its size, its pixel format or its range part
// way, as two recordings joined or a browser's WebM of a window that was
// resized, makes ffmpeg build the filter graph again from that frame on:
// each notes file of the reading is opened again and emptied, and a
// window's crop can fail. -reinit_filter 0 keeps the graph, and every
// graph that reads the picture starts with shownPicture(), which turns
// each frame to the size and the format of the first.
//
// A turn that the picture's frames name and the file does not, a message in an
// H.264 stream or the Exif of a motion JPEG, players leave out, and ffmpeg from
// 6.1 on follows: a damaged one in a recording of a TV channel turns the
// picture by any angle. It is left out here too, and shownPicture() takes it
// off the frames, or a file made of them would name it. ffmpeg 6.1 builds the
// graph again, whatever -reinit_filter says, at each frame that begins or ceases
// to name a turn: with one of 0 given for the whole picture, every frame names that.
const SHIFT = 1;
const noTurn = () => ["-noautorotate", ...(/^n?6\.1\b/.test(found() ? checked.version : "") ? ["-display_rotation", "0"] : [])];
const openVideo = (info, file = info.file) => ["-copyts", "-itsoffset", String(SHIFT), "-reinit_filter:v", "0", ...(info.video && !info.video.placed ? noTurn() : []), ...opening(info, file)];
const fromOrigin = (info) => ((Number.isFinite(info.origin) ? info.origin : 0) + SHIFT).toFixed(6);

// The options, before openVideo()'s, that have a reading of the frames from
// `at` on, in seconds from the origin, start at the key frame before it. None
// for the video's first half second: where frames are decoded in another
// order than they are shown, ffmpeg asks an AVI or an FLV for a key frame
// 3/23 s before the second it was given, and where that is before the file's
// start the seek fails and the first key frames are passed over. What it read
// then began up to seconds later, and nothing said so.
const SEEK_LEAST = 0.5;
function seekTo(info, at) {
  const seek = Math.floor((at + (Number.isFinite(info.origin) ? info.origin : 0) - (info.startTime || 0)) * 1000) / 1000;
  return seek < SEEK_LEAST ? [] : ["-noaccurate_seek", "-ss", seek.toFixed(3)];
}

// The video as rendering opens it for a part of it (part.js onFilesClock()),
// so that nothing before the part is decoded but what its first frame needs:
// for the picture from the key frame before that one, and for the sound from
// well before the part, since a jump goes by the picture, and a Matroska file
// can hold its sound seconds ahead of the picture it belongs to, before the
// place such a jump comes to. The graph drops what comes before the part and
// ends the reading where it ends. A whole video is opened as ever. For the sound it is
// opened once for each of several tracks heard (tracks.js asOne()'s `inputs`).
const SOUND_AHEAD = 10;
const openPicture = (info) => [...(info.cut && info.cut.read.from !== null ? seekTo(info, info.cut.read.from) : []), ...openVideo(info)];
const openSound = (info) => (hearing(info).length > 1 ? hearing(info) : [0]).flatMap(() => [...(info.cut ? seekTo(info, -SOUND_AHEAD) : []), ...openVideo(info)]);

// Which of the seconds `list`, rising, one reading takes: [[at, ...], ...].
// Those in a row with no key frame between them go together, as each would
// start at the same key frame and decode all that the one before did. A video
// with one key frame, as a browser records it, was decoded from its start for
// each of them. By itself goes each where the key frames are not known: no
// `keys` (packetTimes()), or none in it.
function together(list, keys) {
  if (!keys || !keys.length) return list.map((at) => [at]);
  const out = [];
  let k = 0;
  for (const at of list) {
    const before = k;
    while (k < keys.length && keys[k] <= at) k++;
    if (out.length && k === before) out[out.length - 1].push(at);
    else out.push([at]);
  }
  return out;
}

// The picture at the size it is shown, in square pixels, a frame of
// another size scaled to it; `how` adds scale's own options.
const unturned = (info) => (info.video.placed ? "" : "sidedata=mode=delete:type=DISPLAYMATRIX,");
const shownPicture = (info, how = "") => `${unturned(info)}scale=${info.video.displayWidth}:${info.video.displayHeight}${how},setsar=1`;

// The same of an interlaced one (fieldsIn()), each of its frames made a whole picture.
const wholePicture = (info) => {
  const { displayWidth: w, displayHeight: h, clockwise, interlaced } = info.video;
  return `${unturned(info)}${madeWhole(clockwise, { ...interlaced, scaled: (onSide) => `scale=${onSide ? `${h}:${w}` : `${w}:${h}`}:flags=lanczos:interl=-1,setsar=1,` })}`;
};

// The pixel formats that store a picture as red, green and blue, or gray.
const RGB_FORMATS = /^(rgb|bgr|argb|abgr|rgba|bgra|gbr|0rgb|0bgr|rgb0|bgr0|pal8|ya8|gray)/;

// How the picture's colors are stored: { rgb, matrix, named, full, kind, hdr }, as
// red, green and blue, or by the matrix `matrix`, bt601, bt709 or bt2020, in
// full range or not, of what `kind` where they have to go through a table of
// colors (hdr.js kindOf()), and whether that is HDR. One that does not
// name its matrix has the one players take for it: BT.2020 for HDR or
// BT.2020's colors, else BT.709 from 720 stored lines up and BT.601 below,
// where ffmpeg takes BT.601 at every size. A matrix of another name counts as
// BT.709.
function colorOf(v) {
  const rgb = RGB_FORMATS.test(v.pixFmt);
  const kind = kindOf({ primaries: v.colorPrimaries, transfer: v.colorTransfer });
  const hdr = isHdr(kind);
  const named = !/^(|unknown|reserved.*)$/.test(v.colorSpace || "");
  const size = hdr || /bt2020/.test(v.colorPrimaries) ? "bt2020" : v.lines >= 720 ? "bt709" : "bt601";
  const matrix = rgb || !named ? size : /bt2020/.test(v.colorSpace) ? "bt2020" : /^(bt470bg|smpte170m|bt601)/.test(v.colorSpace) ? "bt601" : "bt709";
  return { rgb, matrix, named, full: v.colorRange === "pc" || /^yuvj/.test(v.pixFmt), kind, hdr };
}

// The options that have a scale read a picture so stored, `color` from
// colorOf(): none for RGB, which has no matrix.
const colorIn = (color) => (color.rgb ? "" : `:in_color_matrix=${color.matrix}:in_range=${color.full ? "pc" : "tv"}`);

// An MPEG-TS or an MPEG-PS (.ts, .mts, .m2ts, .mpg, .vob) has no index:
// a seek there lands on a packet, not on a key frame, so a frame of the
// sheet would be the next key frame's. Its times can also jump, as where
// two recordings were joined, which ffmpeg closes when it copies such a
// file but not with -copyts: a jump back, or one ahead of more than ten
// seconds (a shorter one ahead it keeps, as a gap). So a run reads such
// a video from a copy in its work folder, an MP4 of its picture and the
// sound tracks heard as they are, a track that holds nothing left out,
// made once as ffmpeg copies a file: the gap between the starts of the
// picture and the sound is kept, a jump is closed, and the MP4's index
// finds every frame. Sound an MP4 cannot hold as it is, such as a
// Blu-ray's PCM, is turned into ALAC, which loses nothing. JPEGs one
// after another in a file of their own, with or without the head of a
// multipart answer before each, are read so too: ffmpeg cannot seek in
// them at all, so the sheet had no frame of them.
const UNINDEXED = new Set(["mpegts", "mpeg", "jpeg_pipe", "mpjpeg"]);
const unindexed = (info) => String(info.formatName || "").split(",").some((name) => UNINDEXED.has(name));

// Makes that copy in a folder of its own in `work`, apart from the files
// a run makes there, and returns what probe() says of it, its sound tracks as
// the video has them: it can be in the copy as ALAC, as a DVD's PCM is. `name` is
// the video as it was given, for the errors.
async function readableCopy(info, work, name = info.file) {
  fs.mkdirSync(path.join(wayIn(work), "read"), { recursive: true });
  const copy = path.join("read", "video.mp4");
  const sounds = await soundsThere(info, name);
  const maps = [info.video, ...sounds].flatMap(({ index }) => ["-map", `0:${index}`]);
  const args = (sound) => ["-v", "error", "-fflags", "+genpts", ...opening(info), ...maps, "-c:v", "copy", "-c:a", sound, "-max_muxing_queue_size", "65536", "-f", "mp4", "-y", copy];
  const what = `Copying ${name} to read it`;
  try {
    await mustRun(args("copy"), what, { cwd: work, wrote: path.join(work, copy) });
  } catch (err) {
    if (!sounds.length || err.signal || err.refused) throw err;
    await mustRun(args("alac"), what, { cwd: work, wrote: path.join(work, copy) });
  }
  // The copy is the run's own file: one ffprobe cannot read is named so,
  // not as the video given.
  try {
    const made = probe(path.join(work, copy), name, null, false, sounds.map((_, n) => n));
    const heard = made.heard.map((one, n) => ({ ...one, codec: sounds[n].codec, profile: sounds[n].profile, track: sounds[n].track }));
    return { ...made, audioTracks: info.audioTracks, sounds: info.sounds, heard, audio: heard[0] || null };
  } catch (err) {
    throw err.why ? new Error(`${what}: the copy ffmpeg made cannot be read: ${err.why}`) : err;
  }
}

// Where that copy has no picture, or no sound, for more than a second: a
// jump ahead in the times of the MPEG-TS or MPEG-PS of ten seconds or
// less, which ffmpeg keeps as a gap when it copies such a file, as where
// two recordings were joined. Its picture holds there in the files, and
// its sound is silent. A frame or a block of sound spans such a gap in the
// copy, so a gap is where two in a row start more than a second apart
// (and four times as far as two frames do most often). ffprobe's rates
// count the gap, as frames that come slowly or at odd times, so the
// picture's rate is taken from its frames outside the gaps. Times are
// from the video's origin. Returns { picture: [[from, to]], sound:
// [[from, to]], fps: { avg, base } or null when the picture has no gap }.
// ffprobe lists the copy's packets through run(), each line read as it
// comes, so a signal stops it with the run, as it stops ffmpeg, and the
// list of a long copy is never held whole. A list that fails, or that a
// signal ends, as when the system kills ffprobe as memory runs out, says
// nothing of the gaps: the run stops with how ffprobe ended, never going
// on as if the copy had none. `name` is the video as it was given.
async function gapsOf(info, name = info.file) {
  const none = { picture: [], sound: [], fps: null };
  if (!info.video) return none;
  const starts = Object.fromEntries([info.video, ...hearing(info)].map(({ index }) => [index, []]));
  const take = (line) => {
    const [index, pts] = line.split(",");
    const at = Number(pts);
    if (Object.hasOwn(starts, index) && pts !== "" && Number.isFinite(at)) starts[index].push(at);
  };
  let rest = "";
  const r = await run(["-v", "error", "-show_entries", "packet=stream_index,pts_time", "-of", "csv=p=0", ...opening(info)], {
    tool: ffprobePath(),
    onStdout: (chunk) => {
      const lines = (rest + chunk.toString("latin1")).split("\n");
      rest = lines.pop();
      for (const line of lines) take(line);
    },
  });
  if (rest) take(rest);
  if (r.code !== 0) {
    const what = `Looking for gaps in the copy of ${name}: ffprobe`;
    if (stops(r.signal)) throw Object.assign(new Error(`${what} ${endedBy(r.signal)}`), { stopped: r.signal });
    const said = ownWords(r.stderr.split(info.file).join("the copy")).pop();
    throw new Error(`${what} ${r.signal ? endedBy(r.signal) : `failed${said ? `: ${said}` : ""}`}`);
  }
  const origin = Number.isFinite(info.origin) ? info.origin : 0;
  // The stretches between two starts in a row too far apart, and the
  // spacing of most.
  const holes = (list) => {
    list.sort((x, y) => x - y);
    const steps = list.slice(1).map((t, i) => t - list[i]);
    const most = steps.length ? [...steps].sort((x, y) => x - y)[Math.floor(steps.length / 2)] : 0;
    const far = Math.max(1, 4 * most);
    const found = [];
    steps.forEach((step, i) => {
      if (step > far) found.push([list[i] + most - origin, list[i + 1] - origin]);
    });
    return { found, steps, far, most };
  };
  const picture = holes(starts[info.video.index]);
  // Of several tracks, where none of them has any.
  const both = (one, two) => one.flatMap(([a, b]) => two.map(([c, d]) => [Math.max(a, c), Math.min(b, d)])).filter(([from, to]) => to > from);
  const silent = hearing(info).map(({ index }) => holes(starts[index]).found);
  const sound = silent.length ? silent.reduce(both) : [];
  if (!picture.found.length) return { ...none, sound };
  const kept = picture.steps.filter((step) => step <= picture.far);
  const total = kept.reduce((sum, step) => sum + step, 0);
  return { picture: picture.found, sound, fps: total > 0 && picture.most > 0 ? { avg: kept.length / total, base: 1 / picture.most } : null };
}

// What ffprobe's list of the picture's packets says, in seconds from the
// video's origin, rising: `times`, when each frame is shown, and `keys`, when
// each key frame is, those before the origin too: in a part cut out of a
// longer video without encoding it again the first one lies there, often the
// only one. The times are those the filter graph counts by:
// setpts takes the origin off and drops what is left under a tick of the
// file's own clock, so they are counted in ticks here too, not in the six
// digits ffprobe prints, which put every second frame one place off in a
// video whose start is no whole number of microseconds. Both are null where a
// packet states no time, as in an AVI or an MPEG-PS with B-frames, or where
// there is none. `last` is the second of the last frame where the file leaves
// open how long that one is shown, else null: a browser that records a screen
// writes a frame when something changes, and never how long one is on
// (matroska.js), so the finished page at the end of a demo is a frame like any
// other. ffprobe lists the packets through run(), as in gapsOf(), and a list
// that fails stops the run with how ffprobe ended; the error of one that no
// signal stopped is `unlisted`, for who can do without the list.
async function packetTimes(info, name = info.file) {
  if (info.part) return partTimes(info, name);
  const ticks = [];
  const keyTicks = [];
  let timeless = 0;
  let clockRate = null;
  const take = (line) => {
    const text = line.trim();
    const rate = /^(\d+)\/(\d+)/.exec(text);
    if (rate) clockRate = Number(rate[1]) / Number(rate[2]);
    else if (/^-?\d+/.test(text)) {
      ticks.push(Number.parseInt(text, 10));
      if (text.includes(",K")) keyTicks.push(ticks[ticks.length - 1]);
    } else if (text) timeless++;
  };
  let rest = "";
  const r = await run(["-v", "error", "-select_streams", String(info.video.index), "-show_entries", "packet=pts,flags:stream=time_base", "-of", "csv=p=0", ...opening(info)], {
    tool: ffprobePath(),
    held: info.held,
    onStdout: (chunk) => {
      const lines = (rest + chunk.toString("latin1")).split("\n");
      rest = lines.pop();
      for (const line of lines) take(line);
    },
  });
  if (rest) take(rest);
  if (r.code !== 0) {
    const what = `Reading when the frames of ${name} are shown: ffprobe`;
    if (stops(r.signal)) throw Object.assign(new Error(`${what} ${endedBy(r.signal)}`), { stopped: r.signal });
    const said = r.signal ? "" : reasonIn(r.stderr, [info.held ? info.held.at : path.resolve(info.file), info.file]);
    throw Object.assign(new Error(`${what} ${r.signal ? endedBy(r.signal) : `failed${said ? `: ${said}` : ""}`}`), { unlisted: true });
  }
  if (timeless || !ticks.length || !(clockRate > 0)) return { times: null, keys: null, last: null };
  const off = Math.round(SHIFT / clockRate) - Number(fromOrigin(info)) / clockRate;
  const seconds = (list) => Float64Array.from(list, (n) => Math.trunc(n + off) * clockRate);
  const times = rising(seconds(ticks));
  return { times, keys: seconds(keyTicks).sort(), last: info.video.rateUnsaid ? times[times.length - 1] : null };
}

// The filters that have the last frame of a video, shown at `last`, stand to
// the second `to`: a copy of it, put there. They go right before an fps filter,
// which gives a frame out only once it knows of a later place in the file that
// the picture reaches. Behind the last frame it goes by the picture's end, and
// where the file leaves that open ffmpeg 4.4 takes the last frame's own time
// for it, and later versions as much again as lies between the last two frames:
// so that frame was left out, and the screen before it stood to the end. The
// copy's own time is the last frame's or one frame later, as the version of
// ffmpeg has it. They count on a clock of a microsecond (settb), and every
// other frame is moved by `nudge` seconds (render.js nudgeOf()).
function lastTill(last, to, nudge = 0) {
  const own = nudge ? `PTS+${nudge.toFixed(6)}/TB` : "PTS";
  return `tpad=stop_mode=clone:stop=1,setpts='if(gt(T,${(last - 0.0005).toFixed(4)})*eq(PTS,PREV_INPTS)+gt(T,${(last + 0.0005).toFixed(4)}),${to.toFixed(4)}/TB,${own})'`;
}

// The same for the part of a video a run is of (part.js), from the key frame
// before it to a little past it, so that a part of a video of hours is listed
// at once. ffmpeg lists them, as it copies those packets and names each: asked
// for a stretch, ffprobe takes one that holds a % sign, which a guard round it
// can refuse. Its notes give a packet as its stream, its decoding time, its
// own time, its length and its size, its sum, and F=0x0 where it is no key
// frame, on the clock its first lines name.
const LISTED_PAST = 2;
async function partTimes(info, name) {
  const { from, to } = info.part;
  const list = async (begin) => {
    const ticks = [];
    const keyTicks = [];
    let timeless = 0;
    let clockRate = null;
    const take = (line) => {
      const rate = /^#tb 0: (\d+)\/(\d+)/.exec(line);
      if (rate) clockRate = Number(rate[1]) / Number(rate[2]);
      const note = /^0,\s*(-?\d+|NOPTS),\s*(-?\d+|NOPTS),(.*)$/.exec(line);
      if (!note) return;
      const tick = Number(note[2]);
      if (!Number.isFinite(tick) || tick < -(2 ** 62)) return void timeless++;
      ticks.push(tick);
      if (!/\bF=0x/.test(note[3])) keyTicks.push(tick);
    };
    let rest = "";
    await mustRun(["-v", "error", "-nostats", ...seekTo(info, begin), ...openVideo(info), "-map", `0:${info.video.index}`, "-c", "copy", "-copypriorss", "1", "-to", (Number(fromOrigin(info)) + to + LISTED_PAST).toFixed(3), "-f", "framecrc", "-"], `Reading when the frames of ${name} are shown`, {
      onStdout: (chunk) => {
        const lines = (rest + chunk.toString("latin1")).split("\n");
        rest = lines.pop();
        for (const line of lines) take(line);
      },
    });
    if (rest) take(rest);
    if (timeless || !ticks.length || !(clockRate > 0)) return { times: null, keys: null };
    const off = Number(fromOrigin(info)) / clockRate;
    const seconds = (all) => Float64Array.from(all, (n) => Math.trunc(n - off) * clockRate);
    // Frames decoded later than they are shown can be missing among the last.
    return { times: rising(seconds(ticks)).filter((t) => t <= to + LISTED_PAST / 2), keys: seconds(keyTicks).sort() };
  };
  // A file whose index goes by the time a frame is decoded can lead to the key
  // frame after `from`: then once more, from further ahead.
  for (const ahead of [0, 5, 60]) {
    const found = await list(from - ahead);
    if (!found.times || from - ahead < SEEK_LEAST || found.times[0] <= from + 0.001) return found;
  }
  return list(0);
}

// A stream copy passes over every packet until the first one marked as a key one.
// Every packet of sound is one, and some files mark none of them.
const ANY_SOUND = ["-copyinkf:a"];
// What ffmpeg calls discarded, in the flags of a packet.
const HIDDEN = 4;

// The packets of some of the video's streams, `maps` by their numbers, from
// `begin` on or a little before it, to `end` where one is given, else to the
// file's end: `take` gets each one's place in `maps`, its second and how long
// it lasts, NaN where the file does not say, and whether the file keeps it from
// being shown. They are copied to nothing, and ffmpeg names each, as in
// partTimes(), with its flags (F=0x5) but for a plain key frame's.
async function packetsFrom(info, maps, { begin, end = null, what }, take) {
  // The seconds of each stream's tick, which the first lines give.
  const ticks = [];
  let rest = "";
  const read = (line) => {
    const rate = /^#tb (\d+): (\d+)\/(\d+)/.exec(line);
    if (rate) ticks[Number(rate[1])] = Number(rate[2]) / Number(rate[3]);
    const [stream, , pts, lasts] = line.split(",").map((s) => s.trim());
    const [, flags = 0] = /, F=(0x[\dA-F]+)/.exec(line) || [];
    const tick = /^\d+$/.test(stream) ? ticks[Number(stream)] : 0;
    if (tick > 0) take(Number(stream), Number(pts) * tick - Number(fromOrigin(info)), Number(lasts) * tick, Boolean(Number(flags) & HIDDEN));
  };
  await mustRun(["-v", "error", "-nostats", ...seekTo(info, begin), ...openVideo(info), ...maps.flatMap((n) => ["-map", `0:${n}`]), "-c", "copy", ...ANY_SOUND, "-copypriorss", "1", ...(end === null ? [] : ["-to", (Number(fromOrigin(info)) + end).toFixed(3)]), "-f", "framecrc", "-"], what, {
    onStdout: (chunk) => {
      const lines = (rest + chunk.toString("latin1")).split("\n");
      rest = lines.pop();
      for (const line of lines) read(line);
    },
  });
  if (rest) read(rest);
}

// Whether a sound track of the video, `info.audio`, holds anything. A recorder can state one
// and write nothing into it, as where no sound came to it while it ran, and what
// reads such a track has nothing to put out, which ffmpeg ends as a failure. It
// is asked for the first packet. One of an MPEG-TS that names no rate is empty, or
// its sound comes later than where ffmpeg looks for the rate as it opens a file: no
// packet of it can be copied out, so ffprobe counts them. A look that fails tells
// nothing, and the video is taken as it states.
async function soundThere(info, name = info.file) {
  const { index, sampleRate } = info.audio;
  const [tool, args, any] = sampleRate > 0
    ? ["ffmpeg", ["-hide_banner", "-nostdin", "-v", "error", "-nostats", ...opening(info), "-map", `0:${index}`, "-c", "copy", ...ANY_SOUND, "-frames:a", "1", "-f", "framecrc", "-"], /^0,/m]
    : ["ffprobe", ["-v", "error", "-select_streams", String(index), "-count_packets", "-show_entries", "stream=nb_read_packets", "-of", "csv=p=0", ...opening(info)], /[1-9]/];
  let said = "";
  const r = await run(args, {
    ...(tool === "ffprobe" ? { tool: ffprobePath() } : {}),
    held: info.held,
    onStdout: (chunk) => {
      said += chunk.toString("latin1");
    },
  });
  if (stops(r.signal)) throw Object.assign(new Error(`${tool} ${endedBy(r.signal, ` while it looked for the sound of ${name}`)}`), { stopped: r.signal });
  return Boolean(r.signal) || r.code !== 0 || any.test(said);
}

// The tracks of those a run hears that hold anything.
async function soundsThere(info, name = info.file) {
  const there = [];
  for (const audio of hearing(info)) if (await soundThere({ ...info, audio }, name)) there.push(audio);
  return there;
}

// Whether the video's sound has anything in the part a run is of: the sound of
// a video can end long before its picture does.
async function soundInPart(info, name) {
  const { from, to } = info.part;
  let any = false;
  await packetsFrom(info, hearing(info).map(({ index }) => index), { begin: from - SOUND_AHEAD, end: to, what: `Looking for sound in the part of ${name}` }, (_, at, lasts) => {
    if (!Number.isFinite(at) || (at < to && at + lasts > from + 0.001)) any = true;
  });
  return any;
}

// From how far off its own clock on each sound track heard is put right (Clock in
// tracks.js), by its index, as a sound can lack packets. A look that fails tells nothing.
// Behind a part it goes on for the 3 seconds that tell the last step of ffmpeg's loudnorm,
// which it leaves before the end of a sound, from one where packets are missing.
async function fillsOf(info, name = info.file) {
  const heard = hearing(info);
  const clocks = heard.map(({ codec, sampleRate }) => new Clock({ codec, rate: sampleRate }));
  const { from = null, to = null } = info.part || {};
  try {
    await packetsFrom(info, heard.map(({ index }) => index), { begin: (from ?? 0) - SOUND_AHEAD, end: to === null ? null : to + 3, what: `Reading when the sound of ${name} comes` }, (n, at, lasts) => clocks[n].take(at, lasts));
  } catch (err) {
    if (err.stopped) throw err;
    return new Map();
  }
  return new Map(heard.map(({ index }, n) => [index, clocks[n].fill()]));
}

// The second the later of the picture and the sound ends at, where that is
// before the end of the part a run is of, else null: the index of a file can
// state more than the file holds, as that of a Matroska file whose times start
// late. `times` are the frames' (frameTimes()). Where they do not reach the
// part's end the rest of the file is listed, as a frame can stand till one that
// comes long after, and the sound can go on without a picture.
async function mediaEnd(info, name, times) {
  const { from, to, last = from } = info.part;
  const frame = info.video.fps > 0 ? 1 / info.video.fps : 0.04;
  // The end to a frame and a half, as a file's own length is held to.
  const near = 1.5 * Math.min(frame, 0.04);
  if (times && times[times.length - 1] + near >= to) return null;
  const picture = lastPicture(info);
  const till = soundTo(info).end;
  let heard = -Infinity;
  let timeless = false;
  const maps = [info.video, ...hearing(info)].map(({ index }) => index);
  await packetsFrom(info, maps, { begin: last - SOUND_AHEAD, what: `Looking for where the picture and the sound of ${name} end` }, (stream, at, lasts) => {
    if (!Number.isFinite(at)) timeless = true;
    else if (stream) heard = Math.max(heard, Math.min(at + (lasts > 0 ? lasts : 0), till));
    else picture.take(at, lasts);
  });
  const ends = Math.max(heard, picture.end(frame));
  return timeless || ends === -Infinity || ends + near >= to ? null : ends;
}

// The filters a part's picture goes through first where one frame stands all
// through it (part.js onFilesClock()): that frame alone, at 0, and a copy of it
// `lasts` seconds later, as the filters that fill the time between two frames
// give none for one. Half a thousandth on either side of it, as Matroska can
// have the frame before it a thousandth earlier.
function standing(info, { shown, lasts }) {
  const at = shown + Number(fromOrigin(info));
  return [`trim=start=${(at - 0.0005).toFixed(4)}:end=${(at + 0.0005).toFixed(4)}`, "tpad=stop_mode=clone:stop=1", "settb=AVTB", `setpts=N*${lasts.toFixed(6)}/TB`];
}

// A list of seconds in order, each once, from the video's origin on.
function rising(list) {
  const times = list.sort();
  let kept = 0;
  for (const t of times) if (t >= 0 && (kept === 0 || t > times[kept - 1])) times[kept++] = t;
  return times.slice(0, kept);
}

// When each frame of the picture is shown, in seconds from the video's
// origin, rising: what a window that moves is asked for by, since a file at
// 30 frames a second made of a video at 20 shows most frames at another
// moment than their own. They come from the list of its packets, `listed`
// where the run has it already (packetTimes()). Where that states none the
// frames are read instead (notedTimes()). null when none has a time there
// either.
async function frameTimes(info, name = info.file, listed = null) {
  const { times } = listed || (await packetTimes(info, name));
  const own = times || rising(Float64Array.from(await notedTimes(info, name)));
  return own.length ? own : null;
}

// The same from the frames themselves, each read once, as ffmpeg's metadata
// filter prints them, on a clock of a microsecond: the seconds it prints
// beside that some versions round to six digits.
async function notedTimes(info, name) {
  const times = [];
  let rest = "";
  const take = (line) => {
    const note = /^frame:\d+\s+pts:(-?\d+)/.exec(line);
    if (note) times.push(Number(note[1]) / 1e6);
  };
  const { from, to } = info.part || { from: 0, to: 0 };
  await mustRun(["-v", "error", "-nostats", "-max_error_rate", "1", ...(info.part ? seekTo(info, from) : []), ...openVideo(info), "-map", `0:${info.video.index}`, "-vf", `setpts=PTS-${fromOrigin(info)}/TB,settb=AVTB,${info.part ? `trim=end=${(to + LISTED_PAST).toFixed(3)},` : ""}metadata=mode=add:key=rk:value=1,metadata=mode=print:file=-`, "-f", "null", "-"], `Reading when the frames of ${name} are shown`, {
    onStdout: (chunk) => {
      const lines = (rest + chunk.toString("latin1")).split("\n");
      rest = lines.pop();
      for (const line of lines) take(line);
    },
  });
  take(rest);
  return times;
}

// A frame on show for longer than this stands still, as in a recording of a
// screen, which holds a frame only where something changed: from four frames a
// second on they follow each other, as a film's do.
const STANDS = 0.255;

// The second to read the picture at for what is on show at `t`: `t`, or where
// a frame stands then, by `times` (frameTimes()), that frame's own, a
// thousandth before it. Read from `t` on, the next frame came, seconds later.
// The last frame stands to the end.
function onShow(times, t) {
  if (!times || !times.length) return t;
  let [lo, hi] = [0, times.length];
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t + 0.001) lo = mid + 1;
    else hi = mid;
  }
  if (!lo) return t;
  const until = lo < times.length ? times[lo] : Infinity;
  return until - times[lo - 1] > STANDS ? Math.min(t, Math.max(0, times[lo - 1] - 0.001)) : t;
}

// The H.264 encoder this ffmpeg has, best first: x264 where it is built in
// (Homebrew, most Linux packages), then the Mac's own, Cisco's and
// Windows' own, which take a bit rate instead of a quality.
let encoder = null;
function pickEncoder() {
  if (encoder) return encoder;
  const listed = ask(ffmpegPath(), ["-hide_banner", "-encoders"], "when asked to list its encoders");
  const has = (name) => new RegExp(`^\\s*V\\S*\\s+${name}\\s`, "m").test(listed);
  if (has("libx264")) encoder = { name: "libx264", quality: true };
  else if (has("h264_videotoolbox")) encoder = { name: "h264_videotoolbox", quality: false };
  else if (has("libopenh264")) encoder = { name: "libopenh264", quality: false };
  else if (has("h264_mf")) encoder = { name: "h264_mf", quality: false };
  else throw new Error("This ffmpeg has no H.264 encoder (x264, VideoToolbox, OpenH264 or Media Foundation). Install a full build of ffmpeg.");
  const aac = /^\s*A\S*\s+aac\s/m.test(listed);
  if (!aac) throw new Error("This ffmpeg has no AAC encoder. Install a full build of ffmpeg.");
  return encoder;
}

module.exports = { MISSING, ffmpegPath, ffprobePath, checkTools, unanswered, run, mustRun, unfinished, SHORT_FILE, sameGiven, withGiven, opening, probe, measureLength, framesPast, UNSTATED, pickEncoder, rational, ratesOf, ratesBy, lastLine, ownLines, saidBy, unsaid, failure, refusal, endedBy, stops, stopAll, stoppedLately, openVideo, openPicture, openSound, soundThere, soundsThere, hearing, soundTo, fillsOf, soundInPart, mediaEnd, standing, lastTill, fromOrigin, seekTo, shownPicture, wholePicture, fieldsIn, colorOf, colorIn, SHIFT, unindexed, readableCopy, gapsOf, packetTimes, together, frameTimes, STANDS, onShow };
