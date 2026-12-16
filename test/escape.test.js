"use strict";

// The train's escape rule (ESCAPE-RULE, kit lessons 3.18): no control
// character of outside text reaches a terminal or a report raw. Every
// field reframekit prints or writes from outside, a name it is given, a
// crop.json edited by hand, an earlier run's formats.json, a checked
// folder's formats.json, a steps.json and an ASS caption, is fed CSI, OSC
// 52, OSC 0, the 8-bit C1 forms, DEL, NEL and U+202E, and none of them is
// found raw on stdout, on stderr or in any file the runs write. The flags
// alone are used, so the test runs on 0.1.5 as well.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { fixture, cli, outDir } = require("./helpers");

const FED = ["\u001b[31m", "\u001b[2J", "\u001b]52;c;aGVsbG8=\u0007", "\u001b]0;zqTITLE\u0007", "\u009b31m", "\u009dzq\u009c", "\u007f", "\u0085", "\u202e"].join("");
// Any of them raw: C0 but the line feed that ends a file's lines, DEL, C1
// and U+202E.
const RAW = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202e]/;
const hostile = (tag) => `zq${tag}${FED}`;

// The files the runs wrote in `folder`, but videos and pictures, each
// with its text.
function written(folder) {
  const out = [];
  for (const entry of fs.readdirSync(folder, { withFileTypes: true, recursive: true })) {
    const at = path.join(entry.parentPath || entry.path, entry.name);
    if (entry.isFile() && !/\.(mp4|jpg|png)$/i.test(entry.name)) out.push([at, fs.readFileSync(at, "utf8")]);
  }
  return out;
}
const clean = (what, text) => assert.doesNotMatch(String(text), RAW, what);
const ran = (r, what) => {
  clean(`${what}: stdout`, r.stdout);
  clean(`${what}: stderr`, r.stderr);
};

test("a crop.json edited by hand, its windows' reasons, a shot's cut and a shape's places fed every control character of the rule, rendered with --crop, and an earlier run's formats.json fed them in a kept file's name and place, reach no output raw: crop.json, formats.json and FORMATS.md as the run writes them, stdout, with --json too, and stderr", () => {
  const out = outDir("escape-crop");
  assert.equal(cli([fixture("twoShots"), "--for", "180x320,180x180", "--plan", "--out", out]).status, 0);
  const file = path.join(out, "crop.json");
  const crop = JSON.parse(fs.readFileSync(file, "utf8"));
  const shape = Object.keys(crop.shapes)[0];
  crop.shots[0].windows[shape].why = hostile("why");
  crop.shots[0].cut = hostile("cut");
  crop.shapes[shape].places.push(hostile("place"));
  fs.writeFileSync(file, JSON.stringify(crop, null, 2));
  for (const extra of [[], ["--json"]]) {
    const r = cli([fixture("twoShots"), "--crop", file, "--for", "180x320", "--out", out, ...extra]);
    assert.equal(r.status, 0, r.stderr);
    ran(r, `--crop ${extra.join(" ")}`);
    for (const [at, text] of written(out)) clean(at, text);
  }
  // An earlier run's formats.json, edited: a kept file of such a name, for
  // a place of such a name.
  const formats = path.join(out, "formats.json");
  const raw = JSON.parse(fs.readFileSync(formats, "utf8"));
  raw.files.push({ ...raw.files[0], file: `${hostile("file")}.mp4`, place: hostile("kept"), label: hostile("label") });
  fs.writeFileSync(formats, JSON.stringify(raw, null, 2));
  for (const extra of [["--plan"], []]) {
    // The files the run writes: those it makes or changes, not the
    // formats.json written above, which a plan leaves as it is.
    const before = new Map(written(out));
    const r = cli([fixture("twoShots"), "--crop", file, "--for", "180x320", "--out", out, ...extra]);
    ran(r, `again ${extra.join(" ")}`);
    for (const [at, text] of written(out)) if (before.get(at) !== text) clean(at, text);
  }
});

test("a checked folder's formats.json fed every control character of the rule in a file's name, its place and its label, and an ASS caption fed them in its text, reach no output raw: check.json and CHECK.md, stdout, with --json too, and stderr", () => {
  const out = outDir("escape-check");
  assert.equal(cli([fixture("twoShots"), "--for", "tiktok", "--out", out]).status, 0);
  const formats = path.join(out, "formats.json");
  const raw = JSON.parse(fs.readFileSync(formats, "utf8"));
  raw.files.push({ file: `${hostile("file")}.mp4`, place: hostile("place"), label: hostile("label") });
  fs.writeFileSync(formats, JSON.stringify(raw, null, 2));
  const captions = path.join(outDir("escape-captions"), "captions.ass");
  fs.mkdirSync(path.dirname(captions), { recursive: true });
  fs.writeFileSync(captions, `[Script Info]\nScriptType: v4.00+\nPlayResX: 1080\nPlayResY: 1920\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,Inter,64,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,3,0,2,80,80,120,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:00.50,0:00:02.00,Default,,0,0,0,,${hostile("caption")}\n`);
  for (const extra of [[], ["--json"]]) {
    const r = cli(["check", out, "--captions", captions, ...extra]);
    assert.ok([0, 1].includes(r.status), r.stderr);
    ran(r, `check ${extra.join(" ")}`);
    for (const name of ["check.json", "CHECK.md"]) clean(name, fs.readFileSync(path.join(out, name), "utf8"));
  }
});

test("a steps.json fed every control character of the rule in a press's label and action, beside the video, reaches no output raw: crop.json, FORMATS.md, stdout and stderr", () => {
  const folder = outDir("escape-steps");
  fs.mkdirSync(folder, { recursive: true });
  const video = path.join(folder, "demo.mp4");
  fs.copyFileSync(fixture("twoShots"), video);
  fs.writeFileSync(path.join(folder, "steps.json"), JSON.stringify({ kind: "demo", video: { file: "demo.mp4", width: 640, height: 360, duration: 4 }, pages: [{ start: 0 }, { start: 2 }], steps: [{ action: hostile("action"), label: hostile("label"), at: [500, 100], pressedAt: 1 }] }));
  const out = path.join(folder, "out");
  for (const extra of [[], ["--json"]]) {
    const r = cli([video, "--for", "180x320", "--plan", "--out", out, ...extra]);
    assert.equal(r.status, 0, r.stderr);
    ran(r, `steps ${extra.join(" ")}`);
    for (const [at, text] of written(out)) clean(at, text);
  }
});

test("names given fed every control character of the rule, the video, --out, --brand, --crop, --steps, --cuts, what a check measures and --captions, reach neither stdout, with --json too, nor stderr raw", () => {
  for (const args of [
    [`${hostile("video")}.mp4`],
    [fixture("twoShots"), "--out", hostile("out")],
    [fixture("twoShots"), "--brand", hostile("brand")],
    [fixture("twoShots"), "--crop", `${hostile("crop")}.json`],
    [fixture("twoShots"), "--steps", `${hostile("steps")}.json`],
    [fixture("twoShots"), "--cuts", `${hostile("cuts")}.json`],
    ["check", hostile("target")],
    ["check", fixture("twoShots"), "--captions", `${hostile("captions")}.ass`],
  ]) {
    for (const extra of [[], ["--json"], ["--dry-run"]]) {
      const r = cli([...args, ...extra]);
      assert.notEqual(r.status, 0, args.join(" "));
      ran(r, `${args.join(" ")} ${extra.join(" ")}`);
    }
  }
});
