"use strict";

// Where a text that JSON.parse refused stops being JSON, said without any
// of what it holds, as voiceoverfit says it (its lib/json.js). JSON.parse's
// own message quotes the text around the fault, its control characters and
// line breaks with it, so a crop.json, a formats.json, a file of cuts, a
// steps.json or a brand.json that is no JSON had its first bytes printed
// in reframekit 0.1.5's refusal, as a file steered to /etc/passwd would
// have printed "root:x:0:0" (kit lessons 3.25).

const { HIDES } = require("./text");

const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const HEX = /^[0-9a-fA-F]$/;

// The place a text first breaks JSON's grammar: { at } with the index of
// the character there, { end: true } where it ends before its JSON does,
// or null where it is JSON. Read with a stack of its own, so a deep nest
// holds no call stack.
function jsonBreak(text) {
  const n = text.length;
  let i = 0;
  const space = () => {
    while (i < n && (text[i] === " " || text[i] === "\t" || text[i] === "\n" || text[i] === "\r")) i++;
  };
  // A string from its opening quote, i left after its closing one: null,
  // or the fault.
  const string = () => {
    i++;
    while (i < n) {
      const c = text.charCodeAt(i);
      if (c === 0x22) {
        i++;
        return null;
      }
      if (c < 0x20) return { at: i };
      if (c !== 0x5c) {
        i++;
        continue;
      }
      const e = text[i + 1];
      if (e === undefined) return { end: true };
      if (e === "u") {
        for (let k = 2; k < 6; k++) {
          if (i + k >= n) return { end: true };
          if (!HEX.test(text[i + k])) return { at: i + k };
        }
        i += 6;
      } else if ('"\\/bfnrt'.includes(e)) i += 2;
      else return { at: i + 1 };
    }
    return { end: true };
  };
  // A value that is no list and no object: null, or the fault.
  const scalar = () => {
    if (text[i] === '"') return string();
    for (const word of ["true", "false", "null"]) {
      if (text[i] !== word[0]) continue;
      let k = 1;
      while (k < word.length && text[i + k] === word[k]) k++;
      if (k === word.length) {
        i += k;
        return null;
      }
      return i + k >= n ? { end: true } : { at: i + k };
    }
    NUMBER.lastIndex = i;
    const m = NUMBER.exec(text);
    if (m) {
      i += m[0].length;
      return null;
    }
    if (text[i] === "-") return i + 1 >= n ? { end: true } : { at: i + 1 };
    return { at: i };
  };
  const stack = [];
  let want = "value";
  for (;;) {
    space();
    if (want === "value") {
      if (i >= n) return { end: true };
      const open = text[i];
      if (open === "[" || open === "{") {
        const close = open === "[" ? "]" : "}";
        stack.push(close);
        i++;
        space();
        if (text[i] === close) {
          stack.pop();
          i++;
          want = "after";
        } else want = open === "[" ? "value" : "key";
        continue;
      }
      const fault = scalar();
      if (fault) return fault;
      want = "after";
    } else if (want === "key") {
      if (i >= n) return { end: true };
      if (text[i] !== '"') return { at: i };
      const fault = string();
      if (fault) return fault;
      space();
      if (i >= n) return { end: true };
      if (text[i] !== ":") return { at: i };
      i++;
      want = "value";
    } else {
      if (!stack.length) return i >= n ? null : { at: i };
      if (i >= n) return { end: true };
      const close = stack[stack.length - 1];
      if (text[i] === close) {
        stack.pop();
        i++;
      } else if (text[i] === ",") {
        i++;
        want = close === "]" ? "value" : "key";
      } else return { at: i };
    }
  }
}

// The files the kit reads nest their lists and objects a few deep. One nested
// thousands deep, as a file someone else made can be, is JSON all the same, and
// String(), Number() and JSON.stringify of a value in it end in "Maximum call
// stack size exceeded", so it is refused as a text that is no JSON is.
const DEEPEST = 64;
function nestsDeep(text) {
  let depth = 0;
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (quoted) {
      if (c === 0x5c) i++;
      else if (c === 0x22) quoted = false;
    } else if (c === 0x22) quoted = true;
    else if (c === 0x5b || c === 0x7b) {
      if (++depth > DEEPEST) return true;
    } else if (c === 0x5d || c === 0x7d) depth--;
  }
  return false;
}

// What the text of a file holds, as JSON.parse gives it.
function parsed(text) {
  if (nestsDeep(text)) throw new SyntaxError("nested too deep");
  return JSON.parse(text);
}

// Where a text parsed() refused breaks, in words: "it is empty", "it
// ends before its JSON does" or "it breaks at line 2, column 3", lines
// and columns counted from 1 as an editor counts them, "it nests lists and
// objects more than 64 deep", and "it is not JSON" where no such place is
// found.
function whereItBreaks(text) {
  const s = String(text);
  if (!s.trim()) return "it is empty";
  const fault = jsonBreak(s);
  if (!fault) return nestsDeep(s) ? `it nests lists and objects more than ${DEEPEST} deep` : "it is not JSON";
  if (fault.end) return "it ends before its JSON does";
  let line = 1;
  let start = 0;
  for (let k = s.indexOf("\n"); k !== -1 && k < fault.at; k = s.indexOf("\n", k + 1)) {
    line++;
    start = k + 1;
  }
  return `it breaks at line ${line}, column ${fault.at - start + 1}`;
}

// JSON as stdout gets it: every character that acts on a terminal or hides
// in text (text.js HIDES), which JSON.stringify writes as it is past C0,
// written as a \u escape, as JSON's own rules allow, so the value reads back
// the same and a name in it, as one an earlier run's formats.json gives,
// turns no text around, sets no title and hides nothing (kit lessons 3.18).
// Every line on stdout is written so, a stopped run's too. The line breaks
// JSON.stringify writes for its own indent stay.
const UNSEEN = new RegExp(`(?!\\n)${HIDES}`, "gu");
const toJson = (value, space) => JSON.stringify(value, null, space).replace(UNSEEN, (c) => Array.from({ length: c.length }, (_, i) => `\\u${c.charCodeAt(i).toString(16).padStart(4, "0")}`).join(""));

module.exports = { jsonBreak, parsed, whereItBreaks, toJson };
