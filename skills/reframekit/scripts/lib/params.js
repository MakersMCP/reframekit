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
// The deepest lists and objects nest in the parameters, and the most
// members their object holds: no kit's go past two levels (an object that
// holds a list) or past 64 members. JSON.parse of 60 MB of brackets took
// 15 s and 3.2 GB before the refusal, and of 64 MiB of 5.2 million
// members 27 s and 1.56 GB (musicfit's verify).
const DEEPEST = 8;
const MEMBERS = 64;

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
    input.on("error", (err) => end(new ArgumentError(`--params - could not read stdin (${err.code || err.message})`)));
  });
}

// What the system said of a file it would not give, in words.
const why = (err) => (err.code === "ENOENT" || err.code === "ENOTDIR" ? "no such file" : err.code === "ENAMETOOLONG" ? "its name is too long" : err.code === "EACCES" || err.code === "EPERM" ? "permission denied" : err.code === "ELOOP" ? "it is a link" : err.code || err.message);

// A refusal of a file the system would not give: one that is not there,
// as a name no file can have, is `missing`, which no word of what became
// of it fits.
const missing = (err) => Object.assign(new ArgumentError(`Cannot read ${err.file}: ${why(err)}`), { missing: ["ENOENT", "ENOTDIR", "ENAMETOOLONG"].includes(err.code) });

// A file of parameters, read as a regular file of the user who runs the
// kit, without following a link and without waiting (kit lessons 3.2): a
// link, a folder, a named pipe, a socket, a device, a file another user owns
// and one past `bytes` are refused before any read. On Windows a file has no
// owner the kit can tell, and that check is left out. Returns { text, stat }.
function readFile(flag, file, limits = LIMITS) {
  const named = `${flag} ${cut(file)}`;
  let before;
  try {
    before = fs.lstatSync(file);
  } catch (err) {
    throw missing(Object.assign(err, { file: cut(file) }));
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
    throw missing(Object.assign(err, { file: cut(file) }));
  }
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
    return { text: Buffer.concat(chunks).toString("utf8"), stat };
  } finally {
    fs.closeSync(fd);
  }
}

// --params-once's file, removed once the kit has taken its parameters:
// right before the removal the name is looked at again, and the file goes
// only while the name still gives the file that was read; another put in
// its place, or a file that cannot be removed, refuses the run and is left
// as it is, and the refusal says so (`told`, as takeParams adds nothing).
// A file taken away meanwhile refuses the run too, which leaves nothing.
function removeFile(flag, file, stat) {
  const named = `${flag} ${cut(file)}`;
  let now = null;
  try {
    now = fs.lstatSync(file);
  } catch {
    now = null;
  }
  if (!now) throw Object.assign(new ArgumentError(`${named} was taken away while it was read, so the run is refused`), { told: true });
  if (now.dev !== stat.dev || now.ino !== stat.ino) throw Object.assign(new ArgumentError(`${named} changed while it was read, so the run is refused, and ${cut(file)} was left as it was`), { told: true });
  try {
    fs.unlinkSync(file);
  } catch (err) {
    throw Object.assign(new ArgumentError(`${named} could not be removed (${why(err)}), so the run is refused, and ${cut(file)} was left as it was: --params-once removes its file once it takes the parameters, so give one in a folder you may write to, or keep the file with --params`), { told: true });
  }
}

// What one pass over a text tells before JSON.parse meets it: "nested"
// when it nests its lists and objects more than `deepest` levels, "members"
// when the object it is holds more than `most` members, told by the colons
// on its first level, else null. A bracket or a colon inside a string
// counts for nothing, and an escaped quote or backslash ends no string: a
// string is passed over to its closing quote by indexOf, and the next quote
// ends it when no backslash stands before it, or an even run of them, which
// escape each other. Each character is looked at once, or twice for a
// backslash before a quote, so a string of 60 MB takes milliseconds.
function outOfBounds(text, deepest = DEEPEST, most = MEMBERS) {
  let depth = 0;
  let members = 0;
  let object = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x22) {
      for (;;) {
        const quote = text.indexOf('"', i + 1);
        // A string with no end, which JSON.parse refuses.
        if (quote < 0) return null;
        let run = 0;
        while (text.charCodeAt(quote - 1 - run) === 0x5c) run++;
        i = quote;
        if (run % 2 === 0) break;
      }
    } else if (c === 0x5b || c === 0x7b) {
      if (depth === 0 && c === 0x7b) object = true;
      if (++depth > deepest) return "nested";
    } else if (c === 0x5d || c === 0x7d) depth--;
    else if (c === 0x3a && depth === 1 && object && ++members > most) return "members";
  }
  return null;
}

// The text read, as one JSON object: refused when it nests deeper than any
// parameters go or holds more members than any have, before JSON.parse, or
// is no JSON, or is no object. Only a text that starts as a list or an
// object can nest; any other, as a video given by mistake, JSON.parse
// refuses at its first character.
function parsed(text, source) {
  const body = text.replace(/^\ufeff/, "");
  const over = /^\s*[[{]/.test(body) ? outOfBounds(body) : null;
  if (over === "nested") throw new ArgumentError(`${source} is nested more than ${DEEPEST} levels deep, deeper than any parameters go`);
  if (over === "members") throw new ArgumentError(`${source} holds more than ${MEMBERS} members, more than any parameters have`);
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
  try {
    let text;
    let stat = null;
    let source;
    if (form.flag === "--params" && form.value === "-") {
      text = await readInput(limits);
      if (!text.trim()) throw new ArgumentError(`--params - read ${text ? "nothing but white space" : "nothing"} on stdin: ${HOW}`);
      source = "What --params - read on stdin";
    } else {
      ({ text, stat } = readFile(form.flag, form.value, limits));
      source = `${form.flag} ${cut(form.value)}`;
    }
    const taken = take(parsed(text, source));
    if (once) removeFile(form.flag, form.value, stat);
    return taken;
  } catch (err) {
    if (once && !err.told && !err.missing) err.message = leftWords(err.message, form.value);
    throw err;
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

module.exports = { spellingAt, paramsForm, takeParams, removedWords, writeAll, readInput, readFile, removeFile, parsed, outOfBounds, cut, cutJson, LIMITS, DEEPEST, MEMBERS };
