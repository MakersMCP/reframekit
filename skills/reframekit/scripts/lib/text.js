"use strict";

// What the kit prints and writes of a value it did not choose: a path it
// was given, a name an earlier run's formats.json or crop.json gives, the
// words of a file a refusal names. Each stays on one line and acts on no
// terminal.

// The characters makersmcp's own lines write as escapes and makersmcp
// refuses in a path on the user's own machine (its quoted.ts PATH_ESCAPED
// and args.ts unprintablePath): every C0 and C1 control and DEL, the line
// and paragraph separators, the bidi controls, the tag characters and a
// lone half of a surrogate pair. reframekit prints the paths it is given
// as they are, in its summary, in FORMATS.md's title, notes and run, in
// CHECK.md and in its refusals, so a video named with a line feed and
// "Next: open the page" put that text on a line of its own there, and an
// escape or an OSC sequence in a name reached the terminal as it was.
const UNPRINTABLE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\u{e0000}-\u{e007f}\p{Cs}]/u;

// A text as reframekit prints it, on the terminal, in --json and in a dry
// run: as it is, but for each character of UNPRINTABLE, written as its
// escape, \x0a or \u2028 as a program's line is shown (tools.js
// quoted()), and \u{e0041} past U+FFFF, so neither a value typed nor a
// name a file gives can start a line of its own or act on the terminal.
const escaped = (text) =>
  String(text).replace(new RegExp(UNPRINTABLE.source, "gu"), (c) => {
    const n = c.codePointAt(0);
    return n < 0x100 ? `\\x${n.toString(16).padStart(2, "0")}` : n > 0xffff ? `\\u{${n.toString(16)}}` : `\\u${n.toString(16).padStart(4, "0")}`;
  });

// The one writer of the terminal: every line the kit prints, a summary's,
// a dry run's, a progress line, a refusal and a stopped run's word, each
// escaped as above, the kit's own line breaks between them kept. A name an
// earlier run's formats.json or crop.json gives in a folder, which anyone
// may have written there, reached the terminal as it was in reframekit
// 0.1.5's summaries, line breaks and escapes and all (kit lessons 3.18).
const terminal = (lines) => (Array.isArray(lines) ? lines : [lines]).map(escaped).join("\n");

// A name read from a folder's own files, as an earlier run's formats.json
// or a checked folder's gives it, for a Markdown report: as it is when it
// is plain, letters, digits, _, . and - but not first, as reframekit names
// its files; else on one line, each character that acts on a terminal or
// hides in text as ?, and each that Markdown reads as code, emphasis, a
// link, HTML, a heading or a table cell after a backslash, so it adds no
// line, heading or link of its own to FORMATS.md or CHECK.md, which
// agents read (kit lessons 3.18).
const PLAIN = /^\w[\w.-]*$/;
const HIDDEN = /[\p{Cc}\u2028\u2029\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff\u{e0000}-\u{e007f}\p{Cs}]/gu;
const md = (name) => {
  const text = String(name);
  return PLAIN.test(text) ? text : text.replace(HIDDEN, "?").replace(/[\\`*_[\]<>#|!~]/g, "\\$&").replace(/^[-+]/, "\\$&");
};

module.exports = { UNPRINTABLE, escaped, terminal, md };
