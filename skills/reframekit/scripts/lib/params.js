"use strict";

// The options as one JSON object, so that a program or an assistant starts
// the kit with no value from outside on its command line, where every user
// of the machine can read it in /proc and an assistant's shell would expand
// it (the owner's rule of 2026-11-23). Three spellings, each alone on the
// command line:
//
//   --params -             reads the object from stdin, to its end
//   --params-once <file>   reads it from a file, and removes the file once
//                          the kit has taken its parameters, before any work
//   --params <file>        reads it from a file, and keeps the file
//
// The object's members are the kit's options, each by its flag's name
// without the two dashes, and what its command line gives without a flag.
// The kit's main reads them into the record its command line's words fill,
// and one check builds the options from that record, so a value here never
// goes back through a reader of words: it hands takeParams() that check.
//
// This file is the same in every kit of MakersMCP but for KIT and HOW
// below.

const fs = require("node:fs");
const { ArgumentError, notFile } = require("./errors");

// The kit, as the messages name it, and an example of its parameters.
const KIT = "reframekit";
const HOW = 'give the parameters as one JSON object, like {"video": "film.mp4", "for": "tiktok,square"}';

// The bounds of a read: 64 MiB, and for stdin 120 s to its end, as the kit
// never waits for input without end (kit lessons 7.27). A test sets them
// lower through a preload.
const LIMITS = { bytes: 64 * 1048576, wait: 120000 };
const LONGEST_TIMER = 2 ** 31 - 1;
const SPELLINGS = new Set(["--params", "--params-once"]);
// The deepest lists and objects nest in the parameters, the most members
// their object holds and the most values in all, each string, number,
// true, false, null, list and object one: no kit's go past two levels (an
// object that holds a list), past 64 members or near 65,536 values.
// JSON.parse of 60 MB of brackets took 15 s and 3.2 GB before the
// refusal, of 64 MiB of 5.2 million members 27 s and 1.56 GB (musicfit's
// verify), and of a list of 20 million empty objects 22 s and 1.9 GB.
const DEEPEST = 8;
const MEMBERS = 64;
const VALUES = 65536;

// A value as a message shows it: on one line, cut at a code point after
// `most` characters, so a value of a megabyte prints no megabyte. Only the
// head of a long value is split into code points: twice `most` code units
// and two hold more than `most` code points, whole but for the last, so a
// value of 60 MB is never spread whole to show a hundred characters.
function cut(value, most = 100) {
  const text = String(value);
  const chars = Array.from(text.length > 2 * most + 2 ? text.slice(0, 2 * most + 2) : text);
  return chars.length > most ? `${chars.slice(0, most).join("")}...` : chars.join("");
}

// A value JSON.parse gave, as JSON.stringify writes it and cut as above.
// Only the head is written: each text and each name to the code units cut
// takes in, and no further member once the writing is past them, so a list
// or an object of 60 MB is never written whole to be cut.
function cutJson(value, most = 100) {
  const room = 2 * most + 2;
  const quoted = (text) => JSON.stringify(text.length > room ? text.slice(0, room) : text);
  let out = "";
  const write = (v) => {
    if (typeof v === "string") out += quoted(v);
    else if (Array.isArray(v)) {
      out += "[";
      for (let i = 0; i < v.length && out.length <= room; i++) {
        if (i) out += ",";
        write(v[i]);
      }
      out += "]";
    } else if (v !== null && typeof v === "object") {
      out += "{";
      let first = true;
      for (const name in v) {
        if (out.length > room) break;
        if (!Object.hasOwn(v, name)) continue;
        out += `${first ? "" : ","}${quoted(name)}:`;
        first = false;
        write(v[name]);
      }
      out += "}";
    } else out += JSON.stringify(v);
  };
  write(value);
  return cut(out, most);
}

// What else stood on the command line, each word quoted as JSON writes it,
// so its spaces and its control characters show.
function others(words) {
  const shown = words.slice(0, 6).map((w) => JSON.stringify(cut(w, 60)));
  const more = words.length - shown.length;
  const all = more > 0 ? [...shown, `${more} more`] : shown;
  return all.length <= 1 ? all.join("") : `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}`;
}

// Where the command line holds one of the three spellings, before any "--"
// and not as the value of an option before it (`valued` holds the options
// that take the next word as their value): its index, else -1.
function spellingAt(argv, valued) {
  for (let i = 0; i < argv.length; i++) {
    const word = argv[i];
    if (word === "--") break;
    const eq = word.indexOf("=");
    if (SPELLINGS.has(word.startsWith("--") && eq > 0 ? word.slice(0, eq) : word)) return i;
    if (valued.has(word)) i++;
  }
  return -1;
}

// The spelling the command line holds, as spellingAt finds it: { flag,
// value }, else null. With one of them nothing else may stand on the
// command line.
function paramsForm(argv, valued) {
  const at = spellingAt(argv, valued);
  if (at < 0) return null;
  const word = argv[at];
  const eq = word.indexOf("=");
  const flag = eq > 0 ? word.slice(0, eq) : word;
  const value = eq > 0 ? word.slice(eq + 1) : argv[at + 1];
  // A separate value that reads as an option is none, as for every option.
  if (value === undefined || value === "" || (eq < 0 && /^--[a-z]/.test(value))) throw new ArgumentError(`${flag} needs a value: ${flag === "--params" ? "the file that holds the parameters, or \"-\" to read them from stdin" : "a file that holds the parameters"}`);
  const rest = [...argv.slice(0, at), ...argv.slice(at + (eq > 0 ? 1 : 2))];
  if (rest.length) {
    const refusal = `${flag} takes nothing else on the command line, and ${others(rest)} ${rest.length === 1 ? "was" : "were"} given with it: put every option in the parameters`;
    // A --params-once file there is left as it was, and the refusal says so.
    throw new ArgumentError(flag === "--params-once" && there(value) ? leftWords(refusal, value) : refusal);
  }
  if (flag === "--params-once" && value === "-") throw new ArgumentError("--params-once takes a file, which it removes once it takes the parameters; --params - reads the parameters from stdin");
  return { flag, value };
}

// A refusal with what became of a --params-once file said at its end, in
// the words that follow ", and": where it ends a sentence, before its
// period.
const andSaid = (message, words) => (message.endsWith(".") ? `${message.slice(0, -1)}, and ${words}.` : `${message}, and ${words}`);
const leftWords = (message, file) => andSaid(message, `${cut(file)} was left as it was`);

// Whether a name gives a file, of any kind, that the kit could leave or
// remove.
function there(file) {
  try {
    return Boolean(fs.lstatSync(file, { throwIfNoEntry: false }));
  } catch {
    return false;
  }
}

const mib = (bytes) => `${Math.round(bytes / 1048576)} MiB`;
const seconds = (ms) => `${Math.round(ms / 100) / 10} s`;

// stdin to its end, as text: refused when it is a terminal, which no
// program writes the parameters to, past `bytes`, and when it has not ended
// within `wait`.
function readInput(limits = LIMITS) {
  if (require("node:tty").isatty(0)) return Promise.reject(new ArgumentError("--params - reads the parameters from stdin, and stdin is a terminal here: pipe them in, or give them in a file with --params-once or --params"));
  return new Promise((resolve, reject) => {
    const input = process.stdin;
    const chunks = [];
    let got = 0;
    let done = false;
    const end = (err, text) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      input.removeAllListeners("data");
      input.destroy();
      if (err) reject(err);
      else resolve(text);
    };
    const timer = setTimeout(() => end(new ArgumentError(`--params - read no end of stdin in ${seconds(limits.wait)}, and ${KIT} waits for no input without end: write the parameters and close stdin`)), Math.min(limits.wait, LONGEST_TIMER));
    input.on("data", (chunk) => {
      got += chunk.length;
      if (got > limits.bytes) return end(new ArgumentError(`--params - read more than ${mib(limits.bytes)} on stdin, more than any parameters may hold`));
      chunks.push(chunk);
    });
    input.on("end", () => end(null, Buffer.concat(chunks).toString("utf8")));
    input.on("error", (err) => end(new ArgumentError(`--params - could not read stdin (${why(err)})`)));
  });
}

// What the system said of a file it would not give or take away, in words,
// never a bare code. A loop of links met on the way to a name, as a look
// at the name itself (lstat) meets it, is told from a link at the name, as
// opening it without following one is refused.
const WORDS = {
  ENOENT: "no such file",
  ENOTDIR: "no such file",
  ENAMETOOLONG: "its name is too long",
  EACCES: "permission denied",
  EPERM: "permission denied",
  EISDIR: "it is a folder",
  EROFS: "the disk is read-only",
  EBUSY: "it is in use",
  ETXTBSY: "it is in use",
  EIO: "the disk gave an error reading it",
  EMFILE: "too many files are open",
  ENFILE: "too many files are open",
  ENOSPC: "no space is left on the disk",
  EDQUOT: "the disk quota is used up",
};
const why = (err, onPath = false) => (err.code === "ELOOP" ? (onPath ? "its path goes round through links" : "it is a link") : WORDS[err.code] || (err.code ? `the system refused it (${err.code})` : String(err.message)));

// A refusal of a file the system would not give. Where no file was found
// at the name, as when the first look at it fails, it is `missing`, and the
// refusal claims nothing of what became of a file there.
const cannotRead = (err, file, { onPath = false } = {}) => Object.assign(new ArgumentError(`Cannot read ${cut(file)}: ${why(err, onPath)}`), { missing: onPath || err.code === "ENOENT" || err.code === "ENOTDIR" });

// A file of parameters, read as a regular file of the user who runs the
// kit, without following a link and without waiting (kit lessons 3.2): a
// link, a folder, a named pipe, a socket, a device, a file another user owns
// and one past `bytes` are refused before any read. On Windows a file has no
// owner the kit can tell, and that check is left out. Returns { text, fd }:
// with `keep`, as for --params-once, the descriptor stays open for
// removeFile() and the caller closes it; else it is closed and fd is null.
function readFile(flag, file, limits = LIMITS, keep = false) {
  const named = `${flag} ${cut(file)}`;
  let before;
  try {
    before = fs.lstatSync(file);
  } catch (err) {
    throw cannotRead(err, file, { onPath: true });
  }
  if (before.isSymbolicLink()) throw new ArgumentError(`${named} is a link: give the file itself, which a link could lead away from`);
  if (before.isDirectory()) throw new ArgumentError(`${named} is a folder, not a file`);
  const kind = notFile(before);
  if (kind) throw new ArgumentError(`${named} is ${kind}, not a file`);
  const uid = typeof process.getuid === "function" ? process.getuid() : null;
  if (uid !== null && before.uid !== uid) throw new ArgumentError(`${named} belongs to another user: ${KIT} reads parameters only from a file of the user it runs as`);
  if (before.size > limits.bytes) throw new ArgumentError(`${named} holds ${before.size} bytes, more than the ${mib(limits.bytes)} any parameters may hold`);
  const { O_RDONLY, O_NOFOLLOW = 0, O_NONBLOCK = 0 } = fs.constants;
  let fd;
  try {
    fd = fs.openSync(file, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  } catch (err) {
    throw cannotRead(err, file);
  }
  let kept = false;
  try {
    // The file opened is the one looked at, or another put in its place.
    const stat = fs.fstatSync(fd);
    if (stat.dev !== before.dev || stat.ino !== before.ino) throw new ArgumentError(`${named} changed while it was opened, so it is not read`);
    // Read to its end, one byte past the bound at most: a file that grew
    // past it since it was looked at is refused as one that was past it.
    const chunks = [];
    let got = 0;
    for (;;) {
      const buf = Buffer.alloc(Math.min(65536, limits.bytes + 1 - got));
      if (!buf.length) break;
      const n = fs.readSync(fd, buf, 0, buf.length, null);
      if (!n) break;
      chunks.push(buf.subarray(0, n));
      got += n;
    }
    if (got > limits.bytes) throw new ArgumentError(`${named} holds more than the ${mib(limits.bytes)} any parameters may hold`);
    kept = keep;
    return { text: Buffer.concat(chunks).toString("utf8"), fd: keep ? fd : null };
  } finally {
    if (!kept) fs.closeSync(fd);
  }
}

// --params-once's file, removed once the kit has taken its parameters. The
// descriptor read from is held from the read to the end of the removal,
// which keeps the file's inode taken, so no file made meanwhile can have
// its number, as ext4 gives a freed one again at once. Right before the
// removal the name is looked at again: the file goes only while the name
// gives that same file (its dev and ino) as its one name, as a second name
// (a hard link) would keep the parameters after this one went; anything
// else refuses the run and is left as it is, and the refusal says so
// (`told`, as takeParams adds nothing). Whatever takes the name in the
// instant between that look and the removal is out of reach of any look,
// and is what the removal takes away: the count of the file's names after
// it tells. Where the name removed was the file's, the file read has no
// name left (nlink 0); where it still has one, the name removed was
// another file's, and the run is refused, saying so. Windows keeps a file
// removed while it is open, and its name, until it is closed, so the count
// is not read there.
function removeFile(flag, file, fd) {
  const named = `${flag} ${cut(file)}`;
  const refuse = (words) => Object.assign(new ArgumentError(`${named} ${words}`), { told: true });
  const held = fs.fstatSync(fd);
  let now;
  try {
    now = fs.lstatSync(file);
  } catch (err) {
    // No file found at the name: nothing is said of what became of one.
    throw refuse(err.code === "ENOENT" || err.code === "ENOTDIR" ? "was taken away while it was read, so the run is refused" : `could not be looked at again (${why(err, true)}), so the run is refused`);
  }
  // The same dev and ino as the file held: that very file, as no other
  // can have its number while it is held, a link or a folder none.
  if (now.dev !== held.dev || now.ino !== held.ino) throw refuse(`changed while it was read, so the run is refused, and ${cut(file)} was left as it was`);
  if (held.nlink !== 1) throw refuse(`has another name too, a hard link that would keep the parameters once this name went, so the run is refused, and ${cut(file)} was left as it was`);
  try {
    fs.unlinkSync(file);
  } catch (err) {
    if (err.code === "ENOENT") throw refuse("was taken away while it was read, so the run is refused");
    throw refuse(`could not be removed (${why(err)}), so the run is refused, and ${cut(file)} was left as it was: --params-once removes its file once it takes the parameters, so give one in a folder you may write to, or keep the file with --params`);
  }
  if (process.platform !== "win32" && fs.fstatSync(fd).nlink !== 0) throw refuse("was replaced by another file in the instant before its removal, and that file was removed in its place, so the run is refused: the file of parameters read was left as it was, under the other name it has");
}

// What one pass over a text that starts as an object tells before
// JSON.parse meets it: "nested" when it nests its lists and objects more
// than `deepest` levels, "members" when the object holds more than `most`
// members, told by the colons on its first level, "values" when it holds
// more than `values` values in all, each string, number, true, false,
// null, list and object one, else null. A list or an object counts the
// values in it by its commas and by its first value, so the count is the
// values JSON.parse would make of the text. A bracket, a comma or a colon
// inside a string counts for nothing, and an escaped quote or backslash
// ends no string: a string is passed over to its next quote by indexOf,
// while no backslash stands before that quote, and from its first
// backslash on character by character, each escape two characters at a
// time. The next backslash, once found, is kept until the pass is beyond
// it, so each character is looked at once or twice, and a string of 60 MB
// takes tens of milliseconds, of escaped quotes about a hundred.
function outOfBounds(text, deepest = DEEPEST, most = MEMBERS, values = VALUES) {
  const n = text.length;
  let depth = 0;
  let members = 0;
  let count = 1;
  let fresh = false;
  let slash = -2;
  // The closing quote of the string that opens at `i`, or -1 where it has
  // none, which JSON.parse refuses.
  const close = (i) => {
    const quote = text.indexOf('"', i + 1);
    if (quote < 0) return -1;
    if (slash !== -1 && slash <= i) slash = text.indexOf("\\", i + 1);
    if (slash === -1 || slash > quote) return quote;
    for (let k = slash; k < n; k++) {
      const c = text.charCodeAt(k);
      if (c === 0x5c) k++;
      else if (c === 0x22) return k;
    }
    return -1;
  };
  for (let i = 0; i < n; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09) continue;
    if (c === 0x5d || c === 0x7d) {
      depth--;
      fresh = false;
      continue;
    }
    // The first value in a list or an object just opened.
    if (fresh) {
      fresh = false;
      if (++count > values) return "values";
    }
    if (c === 0x22) {
      i = close(i);
      if (i < 0) return null;
    } else if (c === 0x5b || c === 0x7b) {
      if (++depth > deepest) return "nested";
      fresh = true;
    } else if (c === 0x2c) {
      if (++count > values) return "values";
    } else if (c === 0x3a && depth === 1 && ++members > most) return "members";
  }
  return null;
}

// The text read, as one JSON object: anything but an object at its top is
// refused at once, a list without a parse, as no parameters are a list or
// a single value, and an object that nests deeper than any parameters go,
// or holds more members or values than any have, before JSON.parse, so
// JSON.parse never makes more than VALUES values of the parameters; a text
// that is no JSON is refused by JSON.parse, in words that quote none of it.
function parsed(text, source) {
  const body = text.replace(/^\ufeff/, "");
  const first = /\S/.exec(body);
  if (first && first[0] === "[") throw new ArgumentError(`${source} holds a list, not one JSON object: ${HOW}`);
  if (first && first[0] === "{") {
    const over = outOfBounds(body);
    if (over === "nested") throw new ArgumentError(`${source} is nested more than ${DEEPEST} levels deep, deeper than any parameters go`);
    if (over === "members") throw new ArgumentError(`${source} holds more than ${MEMBERS} members, more than any parameters have`);
    if (over === "values") throw new ArgumentError(`${source} holds more than ${VALUES.toLocaleString("en-US")} values, more than any parameters have`);
  }
  let value;
  try {
    value = JSON.parse(body);
  } catch {
    // Its own words quote the text, which is the user's: they are left out.
    throw new ArgumentError(`${source} is not JSON: ${HOW}`);
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new ArgumentError(`${source} holds ${value === null ? "null" : Array.isArray(value) ? "a list" : `a ${typeof value}`}, not one JSON object: ${HOW}`);
  return value;
}

// The parameters one of the three spellings gives, read as one object and
// handed to `take`, the kit's own check of them (its readObject and build),
// whose result this returns. --params-once removes its file only once
// `take` has taken the parameters, with no work between, so a file that
// holds none the kit takes, as a video or a JSON file the kit wrote and the
// user edited, given there by mistake, is left as it was, and every
// refusal of such a run up to the removal says so: "..., and <file> was
// left as it was". stdin that held nothing, or nothing but white space, is
// said to, as a program that wrote no parameters needs to hear (a closed
// stdin reads as an empty one, as Node gives it /dev/null).
async function takeParams(form, take, limits = LIMITS) {
  const once = form.flag === "--params-once";
  let held = null;
  try {
    let text;
    let source;
    if (form.flag === "--params" && form.value === "-") {
      text = await readInput(limits);
      if (!text.trim()) throw new ArgumentError(`--params - read ${text ? "nothing but white space" : "nothing"} on stdin: ${HOW}`);
      source = "What --params - read on stdin";
    } else {
      ({ text, fd: held } = readFile(form.flag, form.value, limits, once));
      source = `${form.flag} ${cut(form.value)}`;
    }
    const taken = take(parsed(text, source));
    if (once) removeFile(form.flag, form.value, held);
    return taken;
  } catch (err) {
    if (once && !err.told && !err.missing) err.message = leftWords(err.message, form.value);
    throw err;
  } finally {
    if (held !== null) fs.closeSync(held);
  }
}

// A refusal or a failure after the parameters were taken, with what it
// says of a --params-once file, which is gone then: "..., and <file> was
// removed". Any other run's message is as it was.
const removedWords = (message, form) => (form && form.flag === "--params-once" ? andSaid(message, `${cut(form.value)} was removed`) : message);

// All of `text` written to `fd` where the process ends right after, as
// where a signal stops the run: a pipe that is full, as a reader that reads
// slowly leaves it, refuses a write with EAGAIN, and the rest was lost. It
// waits a little and writes on until all of it went, giving up only once
// the reader has taken nothing for `wait` ms, as one that never reads would
// hold the process without end. Gives whether all of it went.
function writeAll(fd, text, wait = 10000) {
  const buf = Buffer.from(String(text));
  const pause = new Int32Array(new SharedArrayBuffer(4));
  let until = Date.now() + wait;
  for (let at = 0; at < buf.length; ) {
    try {
      at += fs.writeSync(fd, buf, at, buf.length - at);
      until = Date.now() + wait;
    } catch (err) {
      if (err.code !== "EAGAIN" || Date.now() > until) return false;
      Atomics.wait(pause, 0, 0, 5);
    }
  }
  return true;
}

module.exports = { spellingAt, paramsForm, takeParams, removedWords, writeAll, readInput, readFile, removeFile, parsed, outOfBounds, why, cut, cutJson, LIMITS, DEEPEST, MEMBERS, VALUES };
