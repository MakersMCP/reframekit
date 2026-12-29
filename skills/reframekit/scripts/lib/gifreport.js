"use strict";

// The words of a GIF's run (readme.js): FORMATS.md and what the program prints,
// for a plan and for a finished GIF, both from what formats.json says, the lines
// of its pages, and the parameters that make it again.

const { canvas, png } = require("./draw");
const { md } = require("./text");
const { partWords } = require("./part");
const { names } = require("./focus");
const { sourcesOf, paramsLine, runWith, codeSpan, limitSize } = require("./report");

const GIF = "readme.gif";
const secs = (t) => `${Number(t).toFixed(2)} s`;
// To the hundredth, as a GIF is made to a size of a few MB.
const mbText = (bytes) => (bytes >= 1e4 ? `${(bytes / 1e6).toFixed(2)} MB` : `${Math.max(1, Math.round(bytes / 1e3))} KB`);

// A part of the picture as --area takes it.
const areaText = ([x, y, w, h]) => `${x},${y} ${w}x${h}`;

// What of the video a run is of, as `info` and its span say it.
const partText = (info, span) => (info.part ? `${partWords(span)} of its ${secs(info.duration)}` : secs(info.duration));

// About how wide a README shows a picture at most, and a phone's recording,
// which is higher than it is wide and would fill a screen at that width.
const README_WIDE = 850;
const README_TALL = 320;
const isTall = ({ width, height }) => height > 1.2 * width;
const wideInReadme = (f) => Math.min(f.width, isTall(f) ? README_TALL : README_WIDE);

// The line for the README. GitHub shrinks a picture wider than its column.
const pasted = (f) => (isTall(f) && f.width > README_TALL ? `<img src="${GIF}" alt="Demo" width="${README_TALL}">` : `![Demo](${GIF})`);

// What a page with a ruler says.
const lookWords = (area, box) => ["THE RULER COUNTS THE VIDEO'S PIXELS.", area ? "SOLID: THE AREA GIVEN." : "", box ? "DASHED: ROUND WHAT CHANGES." : ""].filter(Boolean).join(" ");

// A picture of the GIF as a page of its own.
function asShown(pixels, w, h) {
  const c = canvas(w, h, "#111114");
  if (pixels) c.blit(pixels, w, h, 0, 0);
  return png(c, { Software: "reframekit" });
}

// The parameters that make the GIF of a plan, or make it again. The folder is
// given where it was asked for alone, as the one by default is named for the part
// of the video.
function nextParams({ video, out = null, options }) {
  const next = { video, for: "readme", mb: options.mb };
  for (const key of ["from", "to", "waits", "seconds", "fps"]) if (options[key] !== undefined && options[key] !== null) next[key] = options[key];
  if (options.area) next.area = areaText([options.area.x, options.area.y, options.area.w, options.area.h]);
  if (options.skip) next.skip = options.skip.map((s) => `${s.from}-${s.to}`).join(",");
  if (options.trim === false) next["no-trim"] = true;
  if (out) next.out = out;
  return next;
}

// A wait is told from this many seconds on, and is long where it is over ONE,
// the seconds the words propose to leave of each.
const TOLD = 2;
const ONE = 1;
const WAITS = 12;
// The seconds a GIF can last at most.
const LONGEST = 180;
const sum = (list, of) => list.reduce((all, one) => all + of(one), 0);

// What --waits 1 would make of the GIF: shorter by so much, and where it is cut
// to a length, more of the video in it.
const CLEAR = 0.05;
function withoutWaits({ lasts, ends, withoutWaits: less }) {
  const shorter = lasts - less.lasts > CLEAR ? `${secs(lasts - less.lasts)} shorter` : "";
  if (ends && less.at > ends.at + CLEAR) return `, and the GIF then reaches ${secs(less.at)} of the video${shorter ? ` and is ${shorter}` : ""}`;
  return shorter && ` and makes the GIF ${shorter}`;
}

// Whether a README shows the part `box` of a picture clearly larger than it
// shows all of it, `wide` pixels of it: one it does not shrink is no larger for
// being alone. A phone's screen stays whole.
const LARGER = 1.25;
function viewIsLarger([, , w, h], [, , bw, bh], wide = w) {
  if (isTall({ width: w, height: h })) return false;
  const shown = Math.min(wide, README_WIDE) / w;
  return wideInReadme({ width: bw, height: bh }) / bw >= LARGER * shown;
}

// What a run found of the recording, one sentence to a line.
function facts(r) {
  const { gif } = r;
  const lines = [];
  const made = r.files.find((f) => !f.earlier);
  const [, , w, h] = gif.shows;
  const { width, height } = r.source;
  // How long it is, and where it was cut.
  if (gif.ends) {
    const why = gif.ends.why === "asked" ? `--seconds asks for ${gif.ends.limit} s at most` : "a GIF for a README lasts a minute at most";
    const at = gif.ends.atCut ? `, where another screen begins${typeof gif.ends.before === "number" ? ` at ${secs(gif.ends.before)}` : ""}` : "";
    lines.push(`${r.plan ? "It will end" : "It ends"} at ${secs(gif.ends.at)} of the video${at}: ${why}${at ? "" : ", no other screen begins shortly before"}, and all of it would be ${secs(gif.whole)}. Give the part to show with --from and --to.`);
  } else if (gif.lasts > LONGEST) lines.push(`That is longer than the ${LONGEST} s --no-trim keeps: give a shorter part with --from and --to.`);
  if (gif.skipped) lines.push(`${r.plan ? "It will leave out" : "It leaves out"} ${names(gif.skipped.map((s) => `${secs(s.from)} to ${secs(s.to)}`))} of the video, as --skip asks.`);
  const list = gif.stills.slice(0, WAITS).map((s) => `${secs(s.from)} to ${secs(s.to)}`);
  if (gif.stills.length > WAITS) list.push(`${gif.stills.length - WAITS} more`);
  const waits = list.length ? `The recording waits from ${names(list)}: nothing changes there, or no more than a caret, a spinner or a counter. ` : "";
  const left = sum(gif.passed, (p) => p.to - p.from);
  const out = r.plan ? "will be left out" : "are left out";
  if (gif.waits === null) {
    if (waits) lines.push(`${waits}--waits ${ONE} leaves ${ONE} s of every wait${withoutWaits(gif)}.`);
  } else if (left > 0) lines.push(`${waits}${secs(left)} ${waits ? "of that" : "in which the recording waits"} ${out}: each wait keeps ${gif.waits} s.`);
  else lines.push(`${waits}It has no wait longer than the ${gif.waits} s of --waits.`);
  if (gif.heavy) {
    const { from, to, share } = gif.heavy;
    const skip = [...(gif.skipped || []), { from: Math.floor(10 * from) / 10, to: Math.ceil(10 * to) / 10 }].map((s) => `${s.from}-${s.to}`).join(",");
    lines.push(`${Math.round(100 * share)}% of its size is in ${secs(from)} to ${secs(to)} of the video. Where that shows nothing that matters, as lines that scroll by, --skip ${skip} leaves it out, and the rest gets its size.`);
  }
  // Which part of the picture.
  const all = gif.changes && String(gif.changes) === String(r.source.picture);
  if (gif.changes && !r.asked && !all && viewIsLarger(gif.shows, gif.changes, made && made.width)) lines.push(`Nearly all that changes is in ${areaText(gif.changes)} of the video's ${width}x${height}. Give that, or what belongs to it, as --area for a larger view of it.`);
  if (r.plan && all) lines.push("What changes is spread over most of the picture, so look.png has no frame round it.");
  if (r.plan && w > 1.5 * README_WIDE && !isTall({ width: w, height: h })) lines.push(`A README shows it about ${README_WIDE} pixels wide, ${Math.round((100 * README_WIDE) / w)}% of its size in the video.`);
  return lines;
}

// The checks a file did not pass, one to a line.
const odd = (f) => f.checks.filter((c) => c.status === "fail" || c.status === "warn").map((c) => `${c.name}: ${c.status}, ${c.found}${c.expected ? ` (asked for: ${c.expected})` : ""}`);

const oneLine = (f, most) => `${f.width}x${f.height}, ${Math.round(10 * f.fps) / 10} frames a second, ${secs(f.seconds)}, ${mbText(f.bytes)} of the ${most} MB it may weigh`;

// FORMATS.md. `r` is formats.json, with `asked` whether --area was given.
function markdown(r, { next, program = "reframekit", removed = [] } = {}) {
  const lines = [];
  const s = r.source;
  const made = r.files.find((f) => !f.earlier);
  const earlier = r.files.find((f) => f.earlier);
  const of = `${s.width}x${s.height}, ${typeof r.from === "number" ? `${partWords(r)} of its ${secs(s.seconds)}` : secs(s.seconds)}`;
  const pages = (r.look || []).map((p) => p.page);
  if (r.plan) {
    lines.push(`# A GIF of ${md(r.video)} for a README: the plan`, "", `${of}. Nothing was made for this plan.`, "");
    lines.push(`- sheet.png shows ${r.gif.moments.length} moments of the video, each with its second there. Choose the part by it: --from and --to.`);
    lines.push(`- ${names(pages)} ${pages.length > 1 ? "show" : "shows"} the picture with a ruler in the video's pixels. Choose the part of it by that, if not all of it: --area "left,top WIDTHxHEIGHT".`);
    lines.push("", "## What it has", "", `- It will last ${secs(r.gif.lasts)} and stand on its last picture for a second.`);
  } else {
    lines.push(`# A GIF of ${md(r.video)} for a README`, "", `${GIF}: ${oneLine(made, r.gif.mb)}. From ${md(r.video)}, ${of}.`, "");
    lines.push("Put it beside README.md, and this line into README.md with what it shows in place of Demo:", "", "```markdown", pasted(made), "```", "");
    lines.push(`Look at sheet.png, which has pictures of the GIF itself, each with its second there and the video's${pages.length ? "" : `, and at look.png, the one at ${r.gif.fullest.toFixed(1)} s, the fullest of them, as large as a README has it on an ordinary screen: its letters have to be read there`}.`);
    lines.push("", "## What it has", "");
    if (r.asked) lines.push(`- The part ${areaText(r.gif.shows)} of the picture.`);
    lines.push("- It goes round without end, and its last picture stands a second before it begins again.");
  }
  for (const line of facts(r)) lines.push(`- ${line}`);
  if (earlier) lines.push(`- ${GIF} in this folder is of an earlier run, which this plan left as it is.`);
  if (removed.length) lines.push(`- Removed from the earlier run in this folder: ${names(removed.map(md))}.`);
  for (const f of made ? [made] : []) {
    const wrong = odd(f);
    const limit = r.limits.readme.bytes;
    const [source] = Object.values(r.sources);
    lines.push("", "## Checks", "", ...(wrong.length ? wrong.map((w) => `- ${md(w)}.`) : ["Every check passed."]), "", `GitHub takes a picture of up to ${limitSize(limit.max)} in an issue, a pull request or a comment: [${source.name}](${source.url}), read on ${source.read}. A page made of many MB opens slowly on a phone, so a GIF is the better the less it weighs.`);
  }
  if (r.notes.length) lines.push("", "## Notes", "", ...r.notes.map((n) => `- ${md(n)}`));
  lines.push("", r.plan ? "## Next" : "## Change it", "");
  if (!r.plan) lines.push('- Letters too small: a smaller part of the picture, "area". Too few frames a second: a shorter part, "from" and "to", or more "mb".' + (next.out ? ' A GIF of another part goes into a folder of its own, another "out".' : ""));
  lines.push(`- ${r.plan ? "Then make it" : "Then make it again"}, from the folder this ${r.plan ? "plan" : "run"} was started in: write the parameters below, with what you chose, to a new file and run ${codeSpan(runWith(program))}, which reads that file and removes it before it starts.`, "", "```json", paramsLine(next), "```");
  return lines.join("\n") + "\n";
}

// What the program prints. `readable` names a file of the folder.
function summaryLines({ formats, asked, dir, next, program, removed }, readable) {
  const r = { ...formats, asked };
  const lines = [];
  const s = r.source;
  const made = r.files.find((f) => !f.earlier);
  lines.push(`${r.plan ? "Planned a GIF" : "Made a GIF"} of ${r.video} (${s.width}x${s.height}, ${typeof r.from === "number" ? `${partWords(r)} of its ${secs(s.seconds)}` : secs(s.seconds)}) in ${dir}`);
  if (made) {
    lines.push(`  ${GIF}  ${oneLine(made, r.gif.mb)}`);
    for (const w of odd(made)) lines.push(`  ${w}`);
  } else lines.push(`  It will last ${secs(r.gif.lasts)}.`);
  for (const line of facts(r)) lines.push(`  ${line}`);
  for (const n of r.notes) lines.push(`  Note: ${n}`);
  if (r.plan && r.files.length) lines.push(`  Kept from an earlier run in the folder: ${GIF}`);
  if (removed.length) lines.push(`  Removed from the earlier run: ${removed.join(", ")}`);
  const pages = (r.look || []).map((p) => p.page);
  if (r.plan) lines.push("", `Look at ${names(["sheet.png", ...pages].map(readable))}, choose the part of the video (from, to) and of the picture (area), then make it, from the folder this plan was started in: write these parameters with them to a new file and run ${runWith(program)}.`, `  ${paramsLine(next)}`);
  else lines.push("", `Look at ${names(["sheet.png", ...(pages.length ? pages : ["look.png"])].map(readable))}. Then put ${readable(GIF)} beside README.md and this line into it, with what it shows in place of Demo:`, `  ${pasted(made)}`);
  return lines;
}

module.exports = { GIF, TOLD, ONE, LONGEST, secs, areaText, partText, wideInReadme, pasted, lookWords, asShown, nextParams, markdown, summaryLines, sources: sourcesOf };
