"use strict";

// What the kit prints and writes of a value it did not choose: a path it
// was given, a name an earlier run's formats.json or crop.json gives, the
// words of a file a refusal names. Each stays on one line and acts on no
// terminal.

const { UNSHOWN, unneeded } = require("./unseen");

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

// Every character that acts on a terminal or hides in text, as the inside of
// a pattern's class: UNPRINTABLE's, and every other one that no screen shows
// (unseen.js UNSHOWN), which can hide words from a person who reads a report
// while an agent reads them (kit lessons 3.18). A path that holds one of these
// is taken, as names in some languages do; only UNPRINTABLE's are refused
// there. HIDES is all of them, for JSON, whose escapes read back the same.
const ACTS = String.raw`\p{Cc}\p{Cs}\u2028\u2029${UNSHOWN}`;
const HIDES = `[${ACTS}]`;
// Those that stand where no language and no emoji needs one, by the rule all
// the kits have. The zero width space is this kit's own besides: it stays
// between two characters of Thai, Lao, Khmer or Burmese, which write no space
// between words and break a line there.
const SPACELESS = String.raw`[\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]`;
const UNSEEN = unneeded(ACTS, String.raw`(?<=${SPACELESS})\u200b(?=${SPACELESS})`);

// A text as reframekit prints it, on the terminal, in --json and in a dry
// run: as it is, but for each character of UNSEEN, written as its escape,
// \x0a or \u2028 as a program's line is shown (tools.js quoted()), and
// \u{e0041} past U+FFFF, so neither a value typed nor a name a file gives
// can start a line of its own, act on the terminal or hide there.
const escaped = (text) =>
  String(text).replace(UNSEEN, (c) => {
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

// A name, or a line that holds one, for a Markdown report: a name read from
// a folder's own files, as an earlier run's formats.json or a checked
// folder's gives it, the video's, a note, and what a check found. It is as
// it is when it is plain, letters, digits, _, . and - but not first, as
// reframekit names its files; else on one line, each character that acts on
// a terminal or hides in text as ?, and each that Markdown reads as code,
// emphasis, a link, HTML, a heading or a table cell after a backslash, but a <
// as &lt; and the & of a character's name, as in &shy;, as &amp;: right after a
// web address GitHub takes a backslash for a part of the address, and the <
// then starts HTML. So it adds no line, heading or link of its own to
// FORMATS.md or CHECK.md, which agents read (kit lessons 3.18). The reports
// write every note and every finding through it, so none holds Markdown of its
// own: a note that named a file raw put the link, the image and the HTML of the
// file's name there.
const PLAIN = /^\w[\w.-]*$/;
const REFERENCES = { "<": "&lt;", "&": "&amp;" };
const md = (line) => {
  const text = String(line);
  return PLAIN.test(text) ? text : text.replace(UNSEEN, "?").replace(/[\\`*_[\]<>#|!~]|&(?=[a-z][a-z0-9]*;)/gi, (c) => REFERENCES[c] || `\\${c}`).replace(/^[-+]/, "\\$&");
};

module.exports = { UNPRINTABLE, HIDES, escaped, terminal, md };
