"use strict";

// The check: a reframekit folder passes; a file in the wrong shape, too
// long, with its index last or an edit list fails where the place says
// so; captions burned outside a 9:16 place's safe area fail.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { spawnSync } = require("node:child_process");
const { fixture, ffmpeg, cli, outDir, dir, GIVEN, ENCODE, SOUND } = require("./helpers");
const { READS } = require("../skills/reframekit/scripts/lib/media");
const { layoutOf } = require("../skills/reframekit/scripts/lib/check");
const { readCaptions } = require("../skills/reframekit/scripts/lib/captions");

// What a run refused for a video cut short says to do, as a pattern: with
// the first frame of its picture whole in the file, with a byte of its
// media there but not that frame, and with none of its media.
const REMEDY = "\\. Copy or download it again, or, for a recording that stopped part way, make a whole file of the part that is there with ffmpeg -c copy, and reframe that\\.";
const FRAME = "\\. Not even the first frame of its picture is whole in the file: copy or download it again\\.";
const NONE = "\\. None of its media is in the file: copy or download it again\\.";

test("a reframekit folder passes its own check, and CHECK.md says so", () => {
  const out = outDir("checked");
  assert.equal(cli([fixture("twoShots"), "--for", "tiktok,square", "--out", out]).status, 0);
  const run = cli(["check", out]);
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(run.stdout, /^PASS: 2 files against 2 places/);
  const md = fs.readFileSync(path.join(out, "CHECK.md"), "utf8");
  assert.match(md, /^# PASS/);
  // check.json says reframekit wrote it, and the size of its CHECK.md.
  assert.equal(JSON.parse(fs.readFileSync(path.join(out, "check.json"), "utf8")).written["CHECK.md"], Buffer.byteLength(md));
  assert.equal(cli(["check", out]).status, 0, "a second check replaces the first");
  assert.match(md, /tiktok\.mp4 for TikTok: pass/);
  assert.match(md, /developers\.tiktok\.com/);
  const json = JSON.parse(fs.readFileSync(path.join(out, "check.json"), "utf8"));
  assert.equal(json.pass, true);
  const only = cli(["check", out, "--for", "square", "--json"]);
  assert.deepEqual(JSON.parse(only.stdout).results.map((r) => r.place), ["square"]);
  // --json prints check.json as the check wrote it, with what it checked
  // and the size and hash of its CHECK.md.
  const printed = cli(["check", out, "--json"]);
  assert.equal(printed.stdout, fs.readFileSync(path.join(out, "check.json"), "utf8"));
  assert.deepEqual(Object.keys(JSON.parse(printed.stdout)).slice(-3), ["checked", "written", "hashes"]);
});

test("a file cut short, as a copy that stopped part way leaves it, fails the check wherever the cut falls, in one reason, while the other files are measured", () => {
  const out = outDir("checked-cut");
  assert.equal(cli([fixture("twoShots"), "--for", "tiktok,square", "--out", out]).status, 0);
  const whole = fs.readFileSync(path.join(out, "tiktok.mp4"));
  // A copy of the folder whose tiktok.mp4 holds its first half: its index
  // comes first and is whole, so ffprobe reads it without a word.
  const copy = outDir("checked-cut-copy");
  fs.mkdirSync(copy);
  for (const name of fs.readdirSync(out)) fs.copyFileSync(path.join(out, name), path.join(copy, name));
  fs.writeFileSync(path.join(copy, "tiktok.mp4"), whole.subarray(0, Math.floor(whole.length / 2)));
  const half = cli(["check", copy, "--json"]);
  assert.equal(half.status, 1, half.stderr);
  const r = JSON.parse(half.stdout);
  assert.deepEqual(r.results.map((x) => [x.file, x.pass]), [["tiktok.mp4", false], ["square.mp4", true]]);
  const cut = r.results[0].checks.find((c) => c.name === "file");
  assert.equal(cut.status, "fail");
  assert.match(cut.found, /^cut short, its media \(the mdat box\) running \d+ KB past its end$/);
  assert.ok(r.results[0].checks.some((c) => c.name === "length"), "the other rows are measured too");
  assert.match(cli(["check", copy]).stdout, /^ {2}fail {2}tiktok\.mp4 for TikTok: file cut short, its media \(the mdat box\) running \d+ KB past its end \(asked for the whole file\)$/m);
  assert.equal(cli(["check", path.join(copy, "tiktok.mp4"), "--for", "tiktok", "--out", outDir("checked-cut-lone")]).status, 1);
  // Cut inside its index, at 1000 bytes or at 3000, it cannot be read, and
  // the reason is the same: ffprobe's own words differ, the end of the
  // file and data it does not know.
  for (const at of [1000, 3000]) {
    fs.writeFileSync(path.join(copy, "tiktok.mp4"), whole.subarray(0, at));
    const run = cli(["check", copy, "--json"]);
    assert.equal(run.status, 1, run.stderr);
    const checks = JSON.parse(run.stdout).results[0].checks;
    assert.equal(checks.length, 1);
    assert.match(checks[0].found, /^cannot be read: it is cut short, its index \(the moov box\) running \d+ KB past its end$/, `${at}: ${checks[0].found}`);
  }
  assert.match(fs.readFileSync(path.join(copy, "CHECK.md"), "utf8"), /^# FAIL \(tiktok\.mp4 for TikTok\)/);
  // One file alone is named once, with the same reason.
  const lone = cli(["check", "tiktok.mp4", "--for", "tiktok"], { cwd: copy });
  assert.equal(lone.status, 1);
  assert.match(lone.stderr, /^reframekit: Cannot read tiktok\.mp4: it is cut short, its index \(the moov box\) running \d+ KB past its end\n$/);
  // An MP4 whose index comes after its media, cut in half, loses its index:
  // a video given to reframe is refused in the same words.
  const late = path.join(dir, "index-last.mp4");
  ffmpeg(["-i", fixture("twoShots"), "-c", "copy", "-movflags", "0", late]);
  const bytes = fs.readFileSync(late);
  fs.writeFileSync(path.join(dir, "index-last-cut.mp4"), bytes.subarray(0, Math.floor(bytes.length / 2)));
  const refused = cli(["index-last-cut.mp4", "--for", "square", "--out", "index-last-cut"], { cwd: dir });
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /^reframekit: Cannot read index-last-cut\.mp4: it is cut short, its media \(the mdat box\) running \d+ KB past its end$/m);
  // Cut 4 bytes into the header of that index, it has none.
  let moov = 0;
  for (let at = 0; at + 8 <= bytes.length; at += bytes.readUInt32BE(at)) if (bytes.toString("latin1", at + 4, at + 8) === "moov") moov = at;
  fs.writeFileSync(path.join(dir, "index-last-header.mp4"), bytes.subarray(0, moov + 4));
  const headless = cli(["index-last-header.mp4", "--for", "square", "--out", "index-last-header"], { cwd: dir });
  assert.match(headless.stderr, /^reframekit: Cannot read index-last-header\.mp4: it has no index \(the moov box\), as an MP4 whose recording or copy stopped before its end$/m);
});

// Where the first frame of a file's picture ends, as ffprobe finds it.
const firstFrameEnd = (file) => {
  const [pos, size] = spawnSync("ffprobe", ["-v", "error", "-select_streams", "v", "-show_entries", "packet=pos,size", "-read_intervals", "%+#1", "-of", "csv=p=0", file], { encoding: "utf8" }).stdout.trim().split("\n")[0].split(",").map(Number);
  assert.ok(pos > 0 && size > 0, `${file}: ${pos}, ${size}`);
  return pos + size;
};

test("a video cut short whose index ffprobe still reads, or whose media is missing, is refused before any work in the check's words, for a plan too, told to copy the part that is there only when the first frame of its picture is, and else whether not even that frame or none of its media is there", () => {
  const whole = path.join(dir, "whole-fast.mp4");
  ffmpeg(["-i", fixture("twoShots"), "-c", "copy", "-movflags", "+faststart", whole]);
  const bytes = fs.readFileSync(whole);
  let mdat = 0;
  for (let at = 0; at + 8 <= bytes.length; at += bytes.readUInt32BE(at)) if (bytes.toString("latin1", at + 4, at + 8) === "mdat") mdat = at;
  fs.writeFileSync(path.join(dir, "half-fast.mp4"), bytes.subarray(0, Math.floor(bytes.length / 2)));
  fs.writeFileSync(path.join(dir, "no-media.mp4"), bytes.subarray(0, mdat));
  // Cut where the contents of its media box start: that box is there, and
  // none of the media. One byte further, or inside the first frame of its
  // picture, of which ffmpeg copies nothing, part of that frame is there;
  // just after it, that frame is whole.
  fs.writeFileSync(path.join(dir, "media-header.mp4"), bytes.subarray(0, mdat + 8));
  fs.writeFileSync(path.join(dir, "media-byte.mp4"), bytes.subarray(0, mdat + 9));
  const frame = firstFrameEnd(whole);
  fs.writeFileSync(path.join(dir, "in-first-frame.mp4"), bytes.subarray(0, frame - 1));
  fs.writeFileSync(path.join(dir, "first-frame.mp4"), bytes.subarray(0, frame));
  const cases = [
    ["half-fast.mp4", `it is cut short, its media \\(the mdat box\\) running \\d+ KB past its end${REMEDY}`],
    ["no-media.mp4", `it is cut short, its media \\(the mdat box\\) missing${NONE}`],
    ["media-header.mp4", `it is cut short, its media \\(the mdat box\\) running \\d+ KB past its end${NONE}`],
    ["media-byte.mp4", `it is cut short, its media \\(the mdat box\\) running \\d+ KB past its end${FRAME}`],
    ["in-first-frame.mp4", `it is cut short, its media \\(the mdat box\\) running \\d+ KB past its end${FRAME}`],
    ["first-frame.mp4", `it is cut short, its media \\(the mdat box\\) running \\d+ KB past its end${REMEDY}`],
  ];
  for (const [name, said] of cases) {
    for (const extra of [[], ["--plan"]]) {
      const out = `refused-${name}${extra.length ? "-plan" : ""}`;
      const r = cli([name, "--for", "180x320", ...extra, "--out", out], { cwd: dir });
      assert.equal(r.status, 1, `${name}: ${r.stdout}`);
      assert.match(r.stderr, new RegExp(`^reframekit: Cannot read ${name.replace(/\./g, "\\.")}: ${said}$`, "m"), name);
      assert.doesNotMatch(r.stderr, /Reading/, `${name} is refused before any work`);
      assert.ok(!fs.existsSync(path.join(dir, out)), `${out} is there`);
    }
  }
  // ffmpeg's copy of the part that is there is a whole file; of one that
  // holds none of its media, or not the whole of the first frame of its
  // picture, it holds nothing to reframe.
  ffmpeg(["-i", path.join(dir, "half-fast.mp4"), "-c", "copy", path.join(dir, "half-fast-whole.mp4")]);
  assert.equal(cli(["half-fast-whole.mp4", "--for", "180x320", "--plan", "--out", "half-fast-whole-plan"], { cwd: dir }).status, 0);
  for (const name of ["media-header", "in-first-frame"]) {
    ffmpeg(["-i", path.join(dir, `${name}.mp4`), "-c", "copy", path.join(dir, `${name}-whole.mp4`)]);
    assert.match(cli([`${name}-whole.mp4`, "--for", "180x320", "--plan", "--out", `${name}-whole-plan`], { cwd: dir }).stderr, /has no video stream|still picture/, name);
  }
  assert.equal(cli(["whole-fast.mp4", "--for", "180x320", "--plan", "--out", "whole-fast-plan"], { cwd: dir }).status, 0);
});

test("an MP4 that puts its sound before its picture, cut inside the first frame of its picture, holds whole samples of its sound, so the refusal says not even that frame is whole, not that none of its media is there", () => {
  // Fragments of half a second, each with the sound before the picture.
  const whole = path.join(dir, "sound-first.mp4");
  ffmpeg(["-i", fixture("twoShots"), "-map", "0:a", "-map", "0:v", "-c", "copy", "-movflags", "+frag_keyframe+empty_moov+default_base_moof", "-frag_duration", "500000", whole]);
  const at = firstFrameEnd(whole) - 1;
  fs.writeFileSync(path.join(dir, "sound-first-cut.mp4"), fs.readFileSync(whole).subarray(0, at));
  // Where each packet of its sound ends, as ffprobe lists them (where it
  // starts and its size): many end before the cut.
  const ends = spawnSync("ffprobe", ["-v", "error", "-select_streams", "a", "-show_entries", "packet=pos,size", "-of", "csv=p=0", whole], { encoding: "utf8" }).stdout.trim().split("\n").map((line) => line.split(",").reduce((sum, n) => sum + Number(n), 0));
  assert.ok(ends.filter((end) => end <= at).length > 10, `${at}: ${ends.slice(0, 3).join(" ")}`);
  const lay = layoutOf(path.join(dir, "sound-first-cut.mp4"));
  assert.deepEqual([lay.cut.lost, lay.someMedia, lay.mediaByte], [true, false, true]);
  for (const extra of [[], ["--plan"]]) {
    const r = cli(["sound-first-cut.mp4", "--for", "180x320", ...extra, "--out", `sound-first-cut${extra.length ? "-plan" : ""}`], { cwd: dir });
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stderr, new RegExp(`^reframekit: Cannot read sound-first-cut\\.mp4: it is cut short, its media \\(the mdat box\\) running \\d+ (?:bytes?|KB) past its end${FRAME}$`, "m"));
  }
  // ffmpeg's copy holds that sound and no frame to reframe.
  ffmpeg(["-i", path.join(dir, "sound-first-cut.mp4"), "-c", "copy", path.join(dir, "sound-first-copy.mkv")]);
  const copied = cli(["sound-first-copy.mkv", "--for", "180x320", "--plan", "--out", "sound-first-copy-plan"], { cwd: dir });
  assert.equal(copied.status, 1, copied.stdout);
  assert.match(copied.stderr, /has no frame ffmpeg could decode|s of picture under [\d.]+ s of sound|has no video stream|still picture/);
});

test("the copies SKILL.md says to make, of a recording cut short and of a video ffmpeg crashed on, are made as written and reframe, also of what ffmpeg copies into no MP4, as an editor's ProRes with PCM sound", () => {
  const mov = path.join(dir, "pro.mov");
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=3", "-f", "lavfi", "-i", "sine=f=330:r=48000:d=3", "-c:v", "prores_ks", "-profile:v", "0", "-c:a", "pcm_s24le", "-movflags", "+faststart", mov]);
  const bytes = fs.readFileSync(mov);
  fs.writeFileSync(path.join(dir, "pro-cut.mov"), bytes.subarray(0, Math.floor(bytes.length * 0.6)));
  const refused = cli(["pro-cut.mov", "--for", "180x320", "--plan", "--out", "pro-cut-plan"], { cwd: dir });
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, new RegExp(`^reframekit: Cannot read pro-cut\\.mov: it is cut short, its media \\(the mdat box\\) running \\d+ KB past its end${REMEDY}$`, "m"));
  const skill = fs.readFileSync(path.join(__dirname, "../skills/reframekit/SKILL.md"), "utf8");
  const commands = [/`(ffmpeg -i <video> -c copy (whole\.\w+))` makes; reframe (\S+)\./, /`(ffmpeg -i <video> -c copy (copy\.\w+))`\), and reframe (\S+)\./].map((pattern) => pattern.exec(skill));
  for (const [[, command, made, reframed], video] of [[commands[0], "pro-cut.mov"], [commands[1], "pro.mov"]]) {
    assert.equal(reframed, made, command);
    const words = command.split(" ").map((w) => (w === "<video>" ? video : w));
    const copy = spawnSync(words[0], ["-v", "error", "-y", ...words.slice(1)], { cwd: dir, encoding: "utf8" });
    assert.equal(copy.status, 0, `${command}: ${copy.stderr}`);
    const plan = cli([made, "--for", "180x320", "--plan", "--out", `${made}-plan`], { cwd: dir });
    assert.equal(plan.status, 0, `${command}: ${plan.stderr}`);
  }
});

test("a file cut where its index ends and before its media starts, or a fragmented one of more than a thousand boxes cut near its end, fails the check too", () => {
  const out = outDir("checked-moov-end");
  assert.equal(cli([fixture("twoShots"), "--for", "tiktok", "--out", out]).status, 0);
  const whole = fs.readFileSync(path.join(out, "tiktok.mp4"));
  // Its boxes: ftyp, moov, free, then mdat. A copy that stopped at the
  // end of moov, at the end of free, or 4 or 7 bytes into mdat's header
  // keeps the whole index, which ffprobe reads, and none of the media.
  const tops = [];
  for (let at = 0; at + 8 <= whole.length; at += whole.readUInt32BE(at)) tops.push([whole.toString("latin1", at + 4, at + 8), at]);
  const start = (type) => tops.find(([t]) => t === type)[1];
  assert.deepEqual(tops.map(([t]) => t), ["ftyp", "moov", "free", "mdat"]);
  const copy = outDir("checked-moov-end-copy");
  fs.mkdirSync(copy);
  for (const name of fs.readdirSync(out)) fs.copyFileSync(path.join(out, name), path.join(copy, name));
  for (const at of [start("free"), start("mdat"), start("mdat") + 4, start("mdat") + 7]) {
    fs.writeFileSync(path.join(copy, "tiktok.mp4"), whole.subarray(0, at));
    const run = cli(["check", copy, "--json"]);
    assert.equal(run.status, 1, `${at}: ${run.stdout}`);
    const cut = JSON.parse(run.stdout).results[0].checks.find((c) => c.name === "file");
    assert.ok(cut, `${at}: no file row`);
    assert.equal(cut.found, "cut short, its media (the mdat box) missing", `${at}: ${cut.found}`);
  }
  // A fragmented MP4 of a fragment for each frame, 2 boxes each, and the
  // index of its fragments (mfra) last, as ffmpeg writes one: cut inside
  // the media of its last fragment, inside that index, and after the
  // index of its last fragment, whose media is then gone.
  const frag = path.join(dir, "fragmented.mp4");
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=64x64:r=30:d=20", "-c:v", "libx264", "-preset", "ultrafast", "-g", "1", "-pix_fmt", "yuv420p", "-movflags", "+frag_keyframe+empty_moov", frag]);
  const bytes = fs.readFileSync(frag);
  const lay = layoutOf(frag);
  assert.equal(lay.cut, null);
  assert.ok(lay.count > 1000, `${lay.count} boxes`);
  const boxes = [];
  for (let at = 0; at + 8 <= bytes.length; at += bytes.readUInt32BE(at)) boxes.push([bytes.toString("latin1", at + 4, at + 8), at, at + bytes.readUInt32BE(at)]);
  const lastOf = (type) => boxes.filter(([t]) => t === type).pop();
  assert.equal(boxes[boxes.length - 1][0], "mfra");
  const checked = (name, cut) => {
    const file = path.join(dir, `${name}.mp4`);
    fs.writeFileSync(file, bytes.subarray(0, cut));
    const r = cli(["check", file, "--for", "square", "--out", outDir(`${name}-check`), "--json"]);
    assert.equal(r.status, 1, `${name}: ${r.stdout}`);
    const row = JSON.parse(r.stdout).results[0].checks.find((c) => c.name === "file");
    return row ? row.found : "no file row";
  };
  assert.match(checked("fragmented-media-cut", lastOf("mdat")[1] + 20), /^cut short, its media \(the mdat box\) running \d+ (KB|bytes) past its end$/);
  assert.match(checked("fragmented-index-cut", bytes.length - 20), /^cut short, the index of its fragments \(the mfra box\) running 20 bytes past its end$/);
  const noMedia = path.join(dir, "fragmented-no-media.mp4");
  fs.writeFileSync(noMedia, bytes.subarray(0, lastOf("moof")[2]));
  assert.deepEqual(layoutOf(noMedia).cut, { box: "mdat", missing: true, fragment: true, lost: true });
  const nm = cli(["check", noMedia, "--for", "square", "--out", outDir("fragmented-no-media-check")]);
  assert.match(nm.stdout, /^ {2}fail {2}fragmented-no-media\.mp4 for Square: file cut short, the media of its last fragment \(an mdat box\) missing \(asked for the whole file\)$/m);
  // A whole file is whole, a fragmented one too. One cut 4 bytes into the
  // header of the box after a fragment's index, its media, is cut short,
  // and that fragment's media lost; one cut 4 bytes into the header of the
  // box after a fragment's media, the index of its fragments, is cut short
  // with every fragment whole. Bytes after the index of its fragments,
  // where nothing comes, are bytes after its last box.
  assert.equal(layoutOf(path.join(out, "tiktok.mp4")).cut, null);
  const cutAt = (name, at) => {
    const file = path.join(dir, `${name}.mp4`);
    fs.writeFileSync(file, bytes.subarray(0, at));
    return layoutOf(file);
  };
  assert.deepEqual(cutAt("fragment-header-cut", lastOf("mdat")[1] + 4).cut, { box: null, header: true, lost: true });
  assert.deepEqual(cutAt("fragments-index-header-cut", lastOf("mfra")[1] + 4).cut, { box: null, header: true, lost: false });
  const tail = path.join(dir, "tail-cut.mp4");
  fs.writeFileSync(tail, Buffer.concat([bytes, Buffer.from([0, 0])]));
  assert.deepEqual([layoutOf(tail).cut, layoutOf(tail).stray], [null, 2]);
  // A file of more boxes than are read is said to be read only so far.
  const { checkFile } = require("../skills/reframekit/scripts/lib/check");
  const { placeFor } = require("../skills/reframekit/scripts/lib/places");
  const rows = checkFile(frag, placeFor("square"), { layout: { ...lay, partial: true } });
  assert.deepEqual(rows.find((c) => c.name === "MP4 layout"), { name: "MP4 layout", status: "warn", expected: "every box read", found: "read as far as its first 1,000,000 boxes, so a cut after them is not seen", source: null });
});

test("a whole MP4 followed by a few bytes that make no box, as the line break a broken upload leaves, is reframed, and its check passes with a warning", () => {
  // A plain MP4, a fragmented one that ends with the index of its
  // fragments (mfra), and one that ends with the media of its last
  // fragment, as a recorder that writes its fragments as it goes leaves
  // one.
  const bases = { plain: fixture("twoShots") };
  for (const [name, flags] of [["fragmented", "+frag_keyframe+empty_moov"], ["fragmented-open", "+frag_keyframe+empty_moov+skip_trailer"]]) {
    bases[name] = path.join(dir, `stray-base-${name}.mp4`);
    ffmpeg(["-i", fixture("twoShots"), "-c", "copy", "-movflags", flags, bases[name]]);
  }
  assert.equal(layoutOf(bases.fragmented).boxes.pop(), "mfra");
  assert.equal(layoutOf(bases["fragmented-open"]).boxes.pop(), "mdat");
  const extras = {
    crlf: Buffer.from("\r\n"),
    abc: Buffer.from("abc"),
    zeros: Buffer.alloc(8),
    "four-zeros": Buffer.alloc(4),
    text: Buffer.from("hello world\n"),
  };
  // Each of them followed by each of those is whole, with bytes after its
  // last box; a few are planned and checked.
  const runs = new Set(["plain-crlf", "plain-abc", "plain-zeros", "fragmented-open-crlf", "fragmented-open-text"]);
  for (const [base, file] of Object.entries(bases)) {
    const whole = fs.readFileSync(file);
    assert.deepEqual([layoutOf(file).cut, layoutOf(file).stray], [null, 0], base);
    for (const [kind, extra] of Object.entries(extras)) {
      const name = `${base}-${kind}`;
      const stray = path.join(dir, `stray-${name}.mp4`);
      fs.writeFileSync(stray, Buffer.concat([whole, extra]));
      const lay = layoutOf(stray);
      assert.deepEqual([lay.cut, lay.stray], [null, extra.length], name);
      if (!runs.has(name)) continue;
      const plan = cli([stray, "--for", "180x320", "--plan", "--out", outDir(`stray-${name}`)]);
      assert.equal(plan.status, 0, `${name}: ${plan.stderr}`);
      const r = cli(["check", stray, "--for", "youtube", "--out", outDir(`stray-${name}-check`), "--json"]);
      assert.equal(r.status, 0, `${name}: ${r.stdout}`);
      const row = JSON.parse(r.stdout).results[0].checks.find((c) => c.name === "file");
      assert.deepEqual(row, { name: "file", status: "warn", expected: "nothing after its last box", found: `${extra.length} bytes after its last box`, source: null }, name);
    }
  }
  // After the media of a fragment, bytes that can start the header of the
  // index of a next fragment, a size under 16 MB, are a cut there: one or
  // two zero bytes, a size of 16 and two letters of a type, a size in 64
  // bits. Its media is all there, so a run takes it.
  const open = fs.readFileSync(bases["fragmented-open"]);
  for (const [kind, extra] of [["one-zero", Buffer.alloc(1)], ["two-zeros", Buffer.alloc(2)], ["size", Buffer.from([0, 0, 0, 16, 0x6d, 0x6f])], ["wide-size", Buffer.from([0, 0, 0, 1, 0x6d, 0x6f, 0x6f, 0x66])]]) {
    const file = path.join(dir, `next-fragment-${kind}.mp4`);
    fs.writeFileSync(file, Buffer.concat([open, extra]));
    assert.deepEqual([layoutOf(file).cut, layoutOf(file).stray], [{ box: null, header: true, lost: false }, 0], kind);
  }
  const r = cli(["check", path.join(dir, "next-fragment-two-zeros.mp4"), "--for", "youtube", "--out", outDir("next-fragment-check")]);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stdout, /^ {2}fail {2}next-fragment-two-zeros\.mp4 for YouTube: file cut short in the header of its last box \(asked for the whole file\)$/m);
});

test("a fragmented MP4 cut only in the index of its fragments at its end, or where its next fragment starts, is reframed, as all its media is there; one cut inside a fragment is refused with how to keep the part that is there, and that part reframes", () => {
  // A fragment every half second, as a recording made to survive a crash
  // writes them, and the index of its fragments (mfra) last.
  const frag = path.join(dir, "fragmented-run.mp4");
  ffmpeg(["-i", fixture("twoShots"), "-c:v", "libx264", "-preset", "ultrafast", "-g", "15", "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+frag_keyframe+empty_moov", frag]);
  const bytes = fs.readFileSync(frag);
  const boxes = [];
  for (let at = 0; at + 8 <= bytes.length; at += bytes.readUInt32BE(at)) boxes.push([bytes.toString("latin1", at + 4, at + 8), at]);
  const lastOf = (type) => boxes.filter(([t]) => t === type).pop()[1];
  assert.ok(boxes.filter(([t]) => t === "moof").length > 4, boxes.map(([t]) => t).join(" "));
  const planned = (name, at) => {
    const file = path.join(dir, `${name}.mp4`);
    fs.writeFileSync(file, bytes.subarray(0, at));
    return cli([`${name}.mp4`, "--for", "180x320", "--plan", "--out", `${name}-plan`, "--json"], { cwd: dir });
  };
  for (const [name, at] of [["fragments-index-cut", bytes.length - 20], ["fragments-index-header", lastOf("mfra") + 4]]) {
    const r = planned(name, at);
    assert.equal(r.status, 0, `${name}: ${r.stderr}`);
    assert.ok(Math.abs(JSON.parse(r.stdout).duration - 4) < 0.1, `${name}: ${JSON.parse(r.stdout).duration} s`);
  }
  const cut = planned("fragment-cut", lastOf("mdat") + 200);
  assert.equal(cut.status, 1);
  assert.match(cut.stderr, new RegExp(`^reframekit: Cannot read fragment-cut\\.mp4: it is cut short, its media \\(the mdat box\\) running \\d+ KB past its end${REMEDY}$`, "m"));
  // Cut after the index of its first fragment, it holds none of its media,
  // and cut inside the first frame of that fragment's picture, not even
  // that frame whole.
  const firstMoof = boxes.find(([t]) => t === "moof")[1];
  const none = planned("first-fragment-cut", firstMoof + bytes.readUInt32BE(firstMoof));
  assert.equal(none.status, 1);
  assert.match(none.stderr, new RegExp(`^reframekit: Cannot read first-fragment-cut\\.mp4: it is cut short, the media of its last fragment \\(an mdat box\\) missing${NONE}$`, "m"));
  const inFrame = planned("first-fragment-frame-cut", firstFrameEnd(frag) - 1);
  assert.equal(inFrame.status, 1);
  assert.match(inFrame.stderr, new RegExp(`^reframekit: Cannot read first-fragment-frame-cut\\.mp4: it is cut short, its media \\(the mdat box\\) running \\d+ KB past its end${FRAME}$`, "m"));
  assert.ok(!fs.existsSync(path.join(dir, "fragment-cut-plan")));
  // ffmpeg's copy of the part that is there is a whole file.
  ffmpeg(["-i", path.join(dir, "fragment-cut.mp4"), "-c", "copy", path.join(dir, "fragment-cut-whole.mp4")]);
  assert.equal(cli(["fragment-cut-whole.mp4", "--for", "180x320", "--plan", "--out", "fragment-cut-whole-plan"], { cwd: dir }).status, 0);
});

test("a fragmented MP4 cut inside the index of a fragment (a moof box) is said to be cut short there, and a run says what to do only where ffprobe still reads it, as the check's paragraph and SKILL.md say: there it says to copy the part that is there, and that copy reframes; where ffprobe cannot read it, nor ffmpeg open it, the error gives no step", () => {
  const readme = fs.readFileSync(path.join(__dirname, "..", "README.md"), "utf8");
  const checked = readme.slice(readme.indexOf("## The check"), readme.indexOf("## How it works"));
  assert.match(checked, / does so in the same words, and, where ffprobe reads it and its index is whole, says what to do: copy or download it again, or, for a recording that stopped part way, make a whole file of the part that is there, as `ffmpeg -i rec\.mp4 -c copy whole\.mkv` does, and reframe that\. Where such a file holds none of its media, /);
  const skill = fs.readFileSync(path.join(__dirname, "../skills/reframekit/SKILL.md"), "utf8");
  assert.match(skill, / When the error says to make a whole file of the part that is there, a recording that cannot be had again, as one a crash stopped, keeps that part in the file the user's `ffmpeg -i <video> -c copy whole\.mkv` makes; reframe whole\.mkv\. A Matroska file takes what ffmpeg cannot copy into an MP4, as an editor's ProRes, a browser's VP8 or, on ffmpeg 4\.4, a camera's PCM sound\. A file the error says holds none of its media, or not even the first frame of its picture whole, keeps nothing a copy could reframe\. The check fails a finished file cut short in the same words\.$/m);
  // A fragment a second, each with its index (moof) before its media.
  const frag = path.join(dir, "fragments-of-a-second.mp4");
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=3", "-f", "lavfi", "-i", "sine=f=440:r=48000:d=3", ...ENCODE, "-g", "30", ...SOUND, "-movflags", "+frag_keyframe+empty_moov", frag]);
  const bytes = fs.readFileSync(frag);
  const moofs = [];
  for (let at = 0; at + 8 <= bytes.length; at += bytes.readUInt32BE(at)) if (bytes.toString("latin1", at + 4, at + 8) === "moof") moofs.push([at, bytes.readUInt32BE(at)]);
  assert.ok(moofs.length > 2, `${moofs.length} fragments`);
  const [second, size] = moofs[1];
  const probes = (name) => spawnSync("ffprobe", ["-v", "error", "-show_format", "-show_streams", "-of", "json", name], { cwd: dir, encoding: "utf8" }).status;
  const planned = (name, at) => {
    fs.writeFileSync(path.join(dir, name), bytes.subarray(0, at));
    const r = cli([name, "--for", "180x320", "--plan", "--out", `${name}-plan`], { cwd: dir });
    assert.equal(r.status, 1, `${name}: ${r.stdout}`);
    assert.ok(!fs.existsSync(path.join(dir, `${name}-plan`)), `${name}-plan is there`);
    return r.stderr;
  };
  // Cut 8 bytes into the index of the second fragment, which ffprobe 4.4,
  // 8 and 9 still read: told to copy the part that is there, and ffmpeg's
  // copy holds the first fragment and reframes.
  const early = planned("moof-early.mp4", second + 8);
  assert.equal(probes("moof-early.mp4"), 0);
  assert.match(early, new RegExp(`^reframekit: Cannot read moof-early\\.mp4: it is cut short, the index of a fragment \\(a moof box\\) running \\d+ (?:bytes|KB) past its end${REMEDY}$`, "m"));
  ffmpeg(["-i", path.join(dir, "moof-early.mp4"), "-c", "copy", path.join(dir, "moof-early-whole.mkv")]);
  assert.equal(cli(["moof-early-whole.mkv", "--for", "180x320", "--plan", "--out", "moof-early-whole-plan"], { cwd: dir }).status, 0);
  // Cut 1 byte short of that index's end, which ffprobe 4.4, 8 and 9 fail
  // to read and ffmpeg fails to open: the error gives no step.
  const late = planned("moof-late.mp4", second + size - 1);
  assert.notEqual(probes("moof-late.mp4"), 0);
  assert.match(late, /^reframekit: Cannot read moof-late\.mp4: it is cut short, the index of a fragment \(a moof box\) running 1 byte past its end$/m);
  const opened = spawnSync("ffmpeg", ["-hide_banner", "-v", "error", "-i", "moof-late.mp4", "-c", "copy", "-f", "null", "-"], { cwd: dir, encoding: "utf8" });
  assert.notEqual(opened.status, 0, opened.stderr);
});

test("an MP4 whose tables claim four billion samples a track is read in step with its size, so a check and a run of it end at once", () => {
  // As a 20 KB file a sweep of MP4s found: forty tracks of one chunk each,
  // whose tables claim 2^32 - 1 samples a track, of one size given once,
  // or of sizes given one each of which only one is there.
  const box = (type, ...parts) => {
    const body = Buffer.concat(parts);
    const head = Buffer.alloc(8);
    head.writeUInt32BE(8 + body.length);
    head.write(type, 4, "latin1");
    return Buffer.concat([head, body]);
  };
  const u32 = (...ns) => {
    const b = Buffer.alloc(4 * ns.length);
    ns.forEach((n, i) => b.writeUInt32BE(n >>> 0, 4 * i));
    return b;
  };
  const many = 0xffffffff;
  const trak = (stsz) => box("trak", box("mdia", box("minf", box("stbl", stsz, box("stsc", u32(0, 1, 1, many, 1)), box("stco", u32(0, 1, 0))))));
  // ffprobe reads the first, which lists media four billion bytes past its
  // end and no picture, and not the second, whose index the walk then reads
  // to say why.
  const cases = [
    ["claims-one-size", box("stsz", u32(0, 1, many)), [["container", "pass"], ["file", "fail"], ["picture", "fail"]], /square\.mp4 has no video stream$/m],
    ["claims-each-size", box("stsz", u32(0, 0, many, 1)), [["file", "fail"]], /Cannot read .*square\.mp4: ffmpeg cannot read its index \(the moov box\)$/m],
  ];
  for (const [name, stsz, rows, said] of cases) {
    const folder = outDir(name);
    fs.mkdirSync(folder);
    fs.writeFileSync(path.join(folder, "square.mp4"), Buffer.concat([box("ftyp", Buffer.from("isom"), u32(512), Buffer.from("isomiso2")), box("moov", ...Array.from({ length: 40 }, () => trak(stsz))), box("mdat", Buffer.alloc(16))]));
    fs.writeFileSync(path.join(folder, "formats.json"), JSON.stringify({ reframekit: "0.1.0", files: [{ file: "square.mp4", place: "square" }] }));
    for (const args of [["check", folder, "--json"], [path.join(folder, "square.mp4"), "--for", "square", "--plan", "--out", outDir(`${name}-plan`)]]) {
      const started = Date.now();
      // SIGKILL: a run in such a loop hears no SIGTERM.
      const r = cli(args, { timeout: 30_000, killSignal: "SIGKILL" });
      assert.equal(r.error, undefined, `${name} ${args[0]}: still reading after 30 s`);
      assert.ok(Date.now() - started < 10_000, `${name} ${args[0]}: ${Date.now() - started} ms`);
      assert.equal(r.status, 1, `${name} ${args[0]}: ${r.stdout}${r.stderr}`);
      if (args[0] === "check") assert.deepEqual(JSON.parse(r.stdout).results[0].checks.map((c) => [c.name, c.status]), rows, name);
      else assert.match(r.stderr, said, name);
    }
  }
});

test("an MP4 whose index ffprobe cannot read is told by ffprobe's words alone, not by the demuxer it names before them, on the lines of ffprobe 4.4, 8 and 9 and on ffmpeg 9's, which name the input there ([in#0 @ 0x...]), and a file that does not start as an MP4 is not taken for one", { skip: process.platform === "win32" }, () => {
  const { probe } = require("../skills/reframekit/scripts/lib/ffmpeg");
  const folder = outDir("damaged-index");
  fs.mkdirSync(folder);
  // An MP4 whose boxes are all whole, with the first entry of its sample
  // description (stsd) said to be 0 bytes long, as damage inside an index
  // leaves one. test/fixtures/stderr holds what ffprobe 4.4.2, 8.0.1 and
  // 9.0.2 and ffmpeg 9.0.2 printed for such a file named damaged.mp4.
  const damaged = path.join(folder, "damaged.mp4");
  ffmpeg(["-f", "lavfi", "-i", "color=c=0x305070:s=320x180:r=30:d=1", "-f", "lavfi", "-i", "sine=f=440:r=48000:d=1", ...ENCODE, ...SOUND, "-shortest", damaged]);
  const bytes = fs.readFileSync(damaged);
  let moov = 0;
  while (bytes.toString("latin1", moov + 4, moov + 8) !== "moov") moov += bytes.readUInt32BE(moov);
  bytes.writeUInt32BE(0, bytes.indexOf("stsd", moov, "latin1") + 12);
  fs.writeFileSync(damaged, bytes);
  assert.equal(layoutOf(damaged).cut, null);
  const unread = "ffmpeg cannot read its index (the moov box)";
  // This machine's ffprobe, also where the environment has it write what it
  // says in color.
  assert.throws(() => probe(damaged, "damaged.mp4"), { message: `Cannot read damaged.mp4: ${unread}` });
  const { AV_LOG_FORCE_COLOR: color } = process.env;
  process.env.AV_LOG_FORCE_COLOR = "1";
  try {
    assert.throws(() => probe(damaged, "damaged.mp4"), { message: `Cannot read damaged.mp4: ${unread}` });
  } finally {
    if (color === undefined) delete process.env.AV_LOG_FORCE_COLOR;
    else process.env.AV_LOG_FORCE_COLOR = color;
  }
  // Each version's lines, given back by a stand-in for ffprobe, for that
  // file and for one that does not start as an MP4, where the same words
  // could be another demuxer's. Lines that end in CR LF read the same.
  const notes = path.join(folder, "notes.mp4");
  ffmpeg(["-i", fixture("twoShots"), "-c", "copy", "-f", "matroska", notes]);
  const standIn = path.join(folder, "ffprobe");
  fs.writeFileSync(standIn, '#!/bin/sh\ncat "$(dirname "$0")/said.txt" >&2\nexit 1\n');
  fs.chmodSync(standIn, 0o755);
  const was = process.env.FFPROBE_PATH;
  process.env.FFPROBE_PATH = standIn;
  try {
    for (const name of ["ffprobe-4.4", "ffprobe-8.0", "ffprobe-9.0", "ffmpeg-9.0"]) {
      const lines = fs.readFileSync(path.join(__dirname, "fixtures", "stderr", `damaged-index-${name}.txt`), "utf8");
      for (const end of ["\n", "\r\n"]) {
        for (const [file, said] of [[damaged, unread], [notes, "it is cut short or damaged, or holds what ffmpeg does not read"]]) {
          fs.writeFileSync(path.join(folder, "said.txt"), lines.split("damaged.mp4").join(file).split("\n").join(end));
          assert.throws(() => probe(file, path.basename(file)), { message: `Cannot read ${path.basename(file)}: ${said}` }, `${name} ${JSON.stringify(end)} ${path.basename(file)}`);
        }
      }
    }
    // In the colors ffprobe is started with, a line that a line break in the
    // file's own words starts is none of ffprobe's.
    const [from, warning, error] = [207, 226, 196].map((n) => (text) => `\x1b[48;5;0m\x1b[38;5;${n}m${text}\x1b[0m`);
    const kind = from("[matroska,webm @ 0x1] ") + warning("Unknown EBML doctype 'x\nNo such file or directory\n'\n");
    const saidOf = (lines) => {
      fs.writeFileSync(standIn, '#!/bin/sh\n[ "$AV_LOG_FORCE_COLOR$AV_LOG_FORCE_256COLOR-$AV_LOG_FORCE_NOCOLOR$NO_COLOR" = 11- ] && cat "$(dirname "$0")/said.txt" >&2\nexit 1\n');
      fs.writeFileSync(path.join(folder, "said.txt"), lines);
      try {
        probe(notes, "notes.mp4");
      } catch (err) {
        return err.message;
      }
      return "no error";
    };
    assert.equal(saidOf(kind + error(`${notes}: Invalid data found when processing input\n`)), "Cannot read notes.mp4: it is cut short or damaged, or holds what ffmpeg does not read");
    assert.equal(saidOf(error(`${notes}: Not yet implemented\n`) + kind), "Cannot read notes.mp4: [matroska,webm @ 0x1] Unknown EBML doctype 'x");
  } finally {
    if (was === undefined) delete process.env.FFPROBE_PATH;
    else process.env.FFPROBE_PATH = was;
  }
});

test("an MP4 cut inside its index, before its media or after it, is said to be cut short there by a run, by the check of it alone and in its row of a folder's check, with nothing measured and no copy to make, whatever ffprobe makes of the part of the index that is there: ffprobe 4.4, 8 and 9 read a track of no picture, a picture of 0x0 or a whole picture out of such files", { skip: process.platform === "win32" }, () => {
  const { probe } = require("../skills/reframekit/scripts/lib/ffmpeg");
  const folder = outDir("cut-in-index");
  fs.mkdirSync(folder);
  // Two seconds of picture and sound with the index after the media, as
  // ffmpeg writes an MP4, and a copy of it with the index first.
  const last = path.join(folder, "last.mp4");
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=2", "-f", "lavfi", "-i", "sine=f=440:r=48000:d=2", ...ENCODE, ...SOUND, "-shortest", last]);
  const first = path.join(folder, "first.mp4");
  ffmpeg(["-i", last, "-c", "copy", "-movflags", "+faststart", first]);
  // Where a box starts: the first of its type inside the box named before
  // it, from the file's top level.
  const start = (bytes, ...types) => {
    let from = 0;
    let to = bytes.length;
    let at = 0;
    for (const type of types) {
      at = from;
      while (at + 8 <= to && bytes.toString("latin1", at + 4, at + 8) !== type) at += bytes.readUInt32BE(at);
      assert.ok(at + 8 <= to, `no ${types.join(" in ")}`);
      from = at + 8;
      to = at + bytes.readUInt32BE(at);
    }
    return at;
  };
  // Each file cut 4 bytes into the header of its first track (tkhd), and
  // 26 bytes into the box that tells what that track holds (hdlr); the one
  // with the index last also where the times of its picture's samples
  // (stts) start, its media all there. ffprobe 4.4.2, 8.0.1 and 9.0.2 exit
  // with 0 on such cuts, and give a track of data and no picture, a
  // picture of 0x0, and a picture of 320x180 at 15360 frames a second.
  const cuts = [];
  for (const [name, file] of [["last", last], ["first", first]]) {
    const bytes = fs.readFileSync(file);
    const at = { tkhd: start(bytes, "moov", "trak", "tkhd") + 4, hdlr: start(bytes, "moov", "trak", "mdia", "hdlr") + 26 };
    if (name === "last") at.stts = start(bytes, "moov", "trak", "mdia", "minf", "stbl", "stts");
    for (const [box, n] of Object.entries(at)) {
      fs.writeFileSync(path.join(folder, `${name}-${box}.mp4`), bytes.subarray(0, n));
      cuts.push(`${name}-${box}.mp4`);
    }
  }
  const cutShort = (name) => new RegExp(`^reframekit: Cannot read ${name.replace(/\./g, "\\.")}: it is cut short, its index \\(the moov box\\) running \\d+ (?:KB|bytes) past its end\\n$`);
  for (const cut of cuts) {
    assert.equal(layoutOf(path.join(folder, cut)).cut.box, "moov", cut);
    const plan = cli([cut, "--for", "square", "--plan", "--out", `${cut}-plan`], { cwd: folder });
    assert.equal(plan.status, 1, `${cut}: ${plan.stdout}`);
    assert.match(plan.stderr, cutShort(cut));
    assert.ok(!fs.existsSync(path.join(folder, `${cut}-plan`)), `${cut}-plan is there`);
    const lone = cli(["check", cut, "--for", "square", "--out", `${cut}-check`], { cwd: folder });
    assert.equal(lone.status, 1, `${cut}: ${lone.stdout}`);
    assert.match(lone.stderr, cutShort(cut));
    // As the square file of a folder, it fails its one row, and the check
    // measures nothing of it.
    const kept = path.join(folder, `${cut}-folder`);
    fs.mkdirSync(kept);
    fs.copyFileSync(path.join(folder, cut), path.join(kept, "square.mp4"));
    fs.writeFileSync(path.join(kept, "formats.json"), JSON.stringify({ reframekit: "0.1.0", files: [{ file: "square.mp4", place: "square" }] }));
    const row = cli(["check", kept, "--json"]);
    assert.equal(row.status, 1, `${cut}: ${row.stderr}`);
    const checks = JSON.parse(row.stdout).results[0].checks;
    assert.equal(checks.length, 1, `${cut}: ${JSON.stringify(checks)}`);
    assert.match(checks[0].found, /^cannot be read: it is cut short, its index \(the moov box\) running \d+ (?:KB|bytes) past its end$/, cut);
  }
  // What ffprobe 4.4.2, 8.0.1 and 9.0.2 printed for those cuts of a file
  // with the index last, exiting with 0, given back by a stand-in for
  // ffprobe: each cut is said to be cut short, and the same answer for the
  // whole file is taken as it is.
  const standIn = path.join(folder, "ffprobe");
  fs.writeFileSync(standIn, '#!/bin/sh\ncat "$(dirname "$0")/answer.json"\n');
  fs.chmodSync(standIn, 0o755);
  const was = process.env.FFPROBE_PATH;
  process.env.FFPROBE_PATH = standIn;
  try {
    for (const [box, picture] of [["tkhd", null], ["hdlr", [0, 0]], ["stts", [320, 180]]]) {
      for (const version of ["4.4", "8.0", "9.0"]) {
        fs.copyFileSync(path.join(__dirname, "fixtures", "stdout", `cut-in-index-${box}-ffprobe-${version}.json`), path.join(folder, "answer.json"));
        const cut = `last-${box}.mp4`;
        assert.throws(() => probe(path.join(folder, cut), cut), { message: new RegExp(`^Cannot read ${cut.replace(/\./g, "\\.")}: it is cut short, its index \\(the moov box\\) running \\d+ (?:KB|bytes) past its end$`) }, `${box} ${version}`);
        const whole = probe(last, "last.mp4").video;
        assert.deepEqual(whole && [whole.width, whole.height], picture, `${box} ${version}`);
      }
    }
  } finally {
    if (was === undefined) delete process.env.FFPROBE_PATH;
    else process.env.FFPROBE_PATH = was;
  }
});

test("a video cut short or damaged is said to be cut short only when it is an MP4 or a MOV whose boxes show it, and even then a run can refuse it first, as the README's Limits and its check paragraph say, while any such video can be refused in words that do not say so: ffprobe's or ffmpeg's own, Input/output error, End of file or, on ffmpeg 4.4, Error marking filters as finished, a kind of video reframekit does not read, a picture of 0x0, no video stream or a brief picture under the longer sound the whole video holds, which SKILL.md has the assistant ask about before any tpad; on the lines of ffprobe 4.4, 8 and 9 and of ffmpeg 4.4", { skip: process.platform === "win32" }, () => {
  const { probe, failure } = require("../skills/reframekit/scripts/lib/ffmpeg");
  const readme = fs.readFileSync(path.join(__dirname, "..", "README.md"), "utf8");
  const limits = readme.slice(readme.indexOf("## Limits"), readme.indexOf("## See also"));
  assert.match(limits, /^- A video cut short or damaged, as a copy or a download that stopped early, is said to be cut short only when it is an MP4 or a MOV whose boxes show it \(see \[The check\]\(#the-check\)\), and even then a run can refuse it first for what ffprobe reads of it\. Any such video can be refused, or read as far as it goes, in words that do not say for certain that it is cut short, such as End of file, a kind of video reframekit does not read, a picture of 0x0, no video stream, a brief picture under a longer sound or one where the file states more, and the refusal, the length and the streams ffprobe gives it and what the run says of its sound can be false of the file or of the video it was cut from: check that the file plays to its end before acting on such a message, and copy or download it again when it does not\.$/m);
  // The check's paragraph says which refusal of a run comes first.
  const checked = readme.slice(readme.indexOf("## The check"), readme.indexOf("## How it works"));
  assert.match(checked, / A run refuses before any work a video cut short so that media it lists is not there and, unless it refuses it first for what ffprobe reads of it \(see \[Limits\]\(#limits\)\), does so in the same words, and, where ffprobe reads it and its index is whole, says what to do: /);
  // SKILL.md has the assistant ask whether such a file plays to its end
  // before it holds the picture as long as the sound, which would make a
  // still video of a copy cut short.
  const skill = fs.readFileSync(path.join(__dirname, "../skills/reframekit/SKILL.md"), "utf8");
  assert.match(skill, /^- "under N s of sound", as in "holds one picture under N s of sound": the file is a picture with a sound, as a cover with a talk, or a video cut short, as a copy or a download that stopped early, which can hold less of the sound than N s\. So before any tpad, ask the user whether the file plays to its end, and when it stops early, or they cannot tell, ask for a whole copy or a new download, and reframe that\. "where it states N s" is said of such a file without sound, or with none of the sound it states: ask the same\. For a picture with a sound, give the user the command that holds its picture as long as the sound, `ffmpeg -i <video> -vf tpad=stop_mode=clone:stop_duration=N -c:v libx264 -pix_fmt yuv420p -c:a copy held\.mkv`, and reframe held\.mkv\. When the picture and the sound are files of their own, the user's `ffmpeg -loop 1 -i cover\.png -i talk\.m4a -t N -c:v libx264 -pix_fmt yuv420p -c:a aac -aac_coder twoloop talk\.mp4` makes the video\.$/m);
  const folder = outDir("cut-matroska");
  fs.mkdirSync(folder);
  const whole = path.join(folder, "whole.mkv");
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=2", "-f", "lavfi", "-i", "sine=f=440:r=48000:d=2", ...ENCODE, ...SOUND, "-shortest", whole]);
  const webm = path.join(folder, "whole.webm");
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=2", "-f", "lavfi", "-i", "sine=f=440:r=48000:d=2", "-c:v", "libvpx-vp9", "-deadline", "realtime", "-cpu-used", "8", "-c:a", "libopus", "-shortest", webm]);
  const flv = path.join(folder, "whole.flv");
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=2", "-f", "lavfi", "-i", "sine=f=440:r=48000:d=2", ...ENCODE, ...SOUND, "-shortest", flv]);
  const bytes = fs.readFileSync(whole);
  const plan = (name) => {
    const r = cli([name, "--for", "square", "--plan", "--out", `${name}-plan`], { cwd: folder });
    assert.equal(r.status, 1, `${name}: ${r.stdout}`);
    assert.doesNotMatch(r.stderr, /cut short(?! or damaged)/, name);
    assert.ok(!fs.existsSync(path.join(folder, `${name}-plan`)), `${name}-plan is there`);
    // The error is the last line, after what the run says it reads.
    return r.stderr.trim().split("\n").pop();
  };
  // Cut 20 bytes in, inside the header that names it a Matroska file; 40
  // bytes in, where that header ends; 100 bytes in, before it describes
  // its tracks; and 1000 bytes in, inside the first frame of its picture,
  // of which ffmpeg 8 and 9 decode nothing and which ffmpeg 4.4 fails to
  // read in those words.
  const none = `it is not a kind of video reframekit reads, or it is cut short or damaged. It reads ${READS}: turn any other into an MP4 first`;
  const damaged = "it is cut short or damaged, or holds what ffmpeg does not read";
  for (const [at, said] of [[20, `Cannot read cut-20\\.mkv: ${none}`], [40, "Cannot read cut-40\\.mkv: End of file"], [100, "Cannot read cut-100\\.mkv: Input/output error"], [1000, "cut-1000\\.mkv has no frame ffmpeg could decode|Reading the picture failed: Error marking filters as finished"]]) {
    const name = `cut-${at}.mkv`;
    fs.writeFileSync(path.join(folder, name), bytes.subarray(0, at));
    assert.match(plan(name), new RegExp(`^reframekit: (?:${said})$`), name);
  }
  fs.writeFileSync(path.join(folder, "cut-20.webm"), fs.readFileSync(webm).subarray(0, 20));
  assert.equal(plan("cut-20.webm"), `reframekit: Cannot read cut-20.webm: ${none}`);
  // Cut after the first frame of its picture, and after the fourth, where
  // the next packet starts, and an FLV the same way. What the file states
  // at its start still gives the length of the whole file, which the
  // refusal gives as the sound's, while the cut holds less of the sound,
  // or none.
  const read = (file, entries) => JSON.parse(spawnSync("ffprobe", ["-v", "error", "-show_entries", entries, "-of", "json", file], { encoding: "utf8" }).stdout);
  const sound = (file) => {
    const { streams, packets } = read(file, "stream=index,codec_type:packet=stream_index");
    const index = streams.find((s) => s.codec_type === "audio").index;
    return packets.filter((p) => p.stream_index === index).length;
  };
  for (const file of [whole, webm, flv]) {
    const { streams, packets } = read(file, "stream=index,codec_type:packet=stream_index,pos");
    const picture = streams.find((s) => s.codec_type === "video").index;
    const stated = Number(read(file, "format=duration").format.duration).toFixed(2).replace(".", "\\.");
    const frames = packets.filter((p) => p.stream_index === picture);
    for (const [kept, holds] of [[1, "one picture"], [4, "(?:one picture|0\\.\\d\\d s of picture)"]]) {
      const name = `frames-${kept}${path.extname(file)}`;
      const cut = path.join(folder, name);
      fs.writeFileSync(cut, fs.readFileSync(file).subarray(0, Number(packets[packets.indexOf(frames[kept - 1]) + 1].pos)));
      // Where the cut keeps nothing of the sound it states, no sound is named.
      const over = sound(cut) ? `under ${stated} s of sound, not a video to reframe: hold its picture as long as the sound first, as ffmpeg's tpad filter does` : `where it states ${stated} s, not a video to reframe`;
      assert.match(plan(name), new RegExp(`^reframekit: ${name.replace(".", "\\.")} holds ${holds} ${over}$`), name);
      assert.equal(Number(read(cut, "format=duration").format.duration).toFixed(2), Number(read(file, "format=duration").format.duration).toFixed(2), `${name} states the whole length`);
      assert.ok(sound(cut) < sound(file) / 4, `${name} holds ${sound(cut)} of the ${sound(file)} sound packets`);
    }
  }
  // One without sound, cut after its first frame, is told by the length it
  // states, while one whose only frame stands for that long is a video.
  const mute = path.join(folder, "mute.mkv");
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=2", ...ENCODE, mute]);
  fs.writeFileSync(path.join(folder, "mute-1.mkv"), fs.readFileSync(mute).subarray(0, Number(read(mute, "packet=pos").packets[1].pos)));
  assert.equal(plan("mute-1.mkv"), "reframekit: mute-1.mkv holds one picture where it states 2.00 s, not a video to reframe");
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=1/5:d=5", ...ENCODE, path.join(folder, "stands.mkv")]);
  const stands = cli(["stands.mkv", "--for", "square", "--plan", "--out", "stands-plan"], { cwd: folder });
  assert.equal(stands.status, 0, stands.stderr);
  // A cover with a talk, one picture under 4 s of sound as ffmpeg makes it
  // without -loop 1, in Matroska and in an MP4 with its index first, each
  // cut halfway into its sound. The cut is refused as the whole file is,
  // by the length of the whole file's sound, though it holds about half of
  // it. The MP4's boxes show the cut, and its check says it is cut short,
  // while a run refuses it first for what ffprobe reads of it.
  const cover = path.join(folder, "cover.png");
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=320x180", "-frames:v", "1", cover]);
  for (const ext of ["mkv", "mp4"]) {
    const talk = path.join(folder, `talk.${ext}`);
    ffmpeg(["-i", cover, "-f", "lavfi", "-i", "sine=f=330:r=48000:d=4", ...ENCODE, ...SOUND, ...(ext === "mp4" ? ["-movflags", "+faststart"] : []), talk]);
    const half = path.join(folder, `half.${ext}`);
    const all = fs.readFileSync(talk);
    fs.writeFileSync(half, all.subarray(0, Math.floor(all.length / 2)));
    const stated = Number(read(talk, "format=duration").format.duration).toFixed(2).replace(".", "\\.");
    for (const name of [`talk.${ext}`, `half.${ext}`]) assert.match(plan(name), new RegExp(`^reframekit: ${name.replace(".", "\\.")} holds (?:one picture|0\\.\\d\\d s of picture) under ${stated} s of sound, not a video to reframe: hold its picture as long as the sound first, as ffmpeg's tpad filter does$`), name);
    assert.ok(sound(half) < (sound(talk) * 3) / 4, `half.${ext} holds ${sound(half)} of the ${sound(talk)} sound packets`);
  }
  assert.equal(layoutOf(path.join(folder, "half.mp4")).cut.box, "mdat");
  const lone = cli(["check", "half.mp4", "--for", "square", "--out", "half-check"], { cwd: folder });
  assert.equal(lone.status, 1, lone.stderr);
  const rows = JSON.parse(fs.readFileSync(path.join(folder, "half-check", "check.json"), "utf8")).results[0].checks;
  assert.match(rows.find((c) => c.name === "file").found, /^cut short, its media \(the mdat box\) running \d+ KB past its end$/);
  // An AVI cut 2000 bytes in, inside the header of several KB that
  // ffmpeg's muxer writes before its first frame, is refused as one cut
  // short or damaged, as ffprobe finds nothing in it that it reads.
  const avi = path.join(folder, "whole.avi");
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=2", "-f", "lavfi", "-i", "sine=f=440:r=48000:d=2", "-c:v", "mpeg4", "-c:a", "pcm_s16le", "-shortest", avi]);
  fs.writeFileSync(path.join(folder, "cut-2000.avi"), fs.readFileSync(avi).subarray(0, 2000));
  assert.equal(plan("cut-2000.avi"), `reframekit: Cannot read cut-2000.avi: ${damaged}`);
  // An FLV cut halfway into its first frame, of which ffprobe gives a
  // picture of 0x0.
  const listed = read(flv, "stream=index,codec_type:packet=stream_index,pos,size");
  const first = listed.packets.find((p) => p.stream_index === listed.streams.find((s) => s.codec_type === "video").index);
  fs.writeFileSync(path.join(folder, "inside.flv"), fs.readFileSync(flv).subarray(0, Number(first.pos) + Math.floor(Number(first.size) / 2)));
  assert.equal(plan("inside.flv"), "reframekit: inside.flv is 0x0, too small to reframe");
  // An FLV cut 200 bytes in, inside the tag that comes before any of its
  // picture's: ffprobe 4.4 and 6.1 give no picture of it, where ffprobe 8
  // and 9 fail on it. An MPEG-TS cut 400 bytes in is told by too few of its
  // packets.
  const ts = path.join(folder, "whole.ts");
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=2", "-f", "lavfi", "-i", "sine=f=440:r=48000:d=2", ...ENCODE, ...SOUND, "-shortest", ts]);
  fs.writeFileSync(path.join(folder, "cut-200.flv"), fs.readFileSync(flv).subarray(0, 200));
  fs.writeFileSync(path.join(folder, "cut-400.ts"), fs.readFileSync(ts).subarray(0, 400));
  const [, release] = /^ffprobe version n?(\d+)\./.exec(spawnSync(process.env.FFPROBE_PATH || "ffprobe", ["-version"], { encoding: "utf8" }).stdout) || [];
  const [none200, damaged200] = ["reframekit: cut-200.flv has no video stream", `reframekit: Cannot read cut-200.flv: ${damaged}`];
  const by = { 4: [none200], 6: [none200], 8: [damaged200], 9: [damaged200] };
  const said = plan("cut-200.flv");
  assert.ok((by[release] || [none200, damaged200]).includes(said), `ffprobe ${release}: ${said}`);
  assert.equal(plan("cut-400.ts"), `reframekit: Cannot read cut-400.ts: ${none}`);
  // Each version's lines, given back by a stand-in for ffprobe, and what
  // ffmpeg 4.4 printed as it failed to read the picture of the cut 1000
  // bytes in.
  const standIn = path.join(folder, "ffprobe");
  fs.writeFileSync(standIn, '#!/bin/sh\ncat "$(dirname "$0")/said.txt" >&2\nexit 1\n');
  fs.chmodSync(standIn, 0o755);
  const was = process.env.FFPROBE_PATH;
  process.env.FFPROBE_PATH = standIn;
  try {
    for (const [at, said] of [[40, "End of file"], [100, "Input/output error"]]) {
      const file = path.join(folder, `cut-${at}.mkv`);
      for (const version of ["4.4", "8.0", "9.0"]) {
        const lines = fs.readFileSync(path.join(__dirname, "fixtures", "stderr", `cut-matroska-${at}-ffprobe-${version}.txt`), "utf8");
        fs.writeFileSync(path.join(folder, "said.txt"), lines.split("cut.mkv").join(file));
        assert.throws(() => probe(file, `cut-${at}.mkv`), { message: `Cannot read cut-${at}.mkv: ${said}` }, `${at} ${version}`);
      }
    }
  } finally {
    if (was === undefined) delete process.env.FFPROBE_PATH;
    else process.env.FFPROBE_PATH = was;
  }
  assert.equal(failure(fs.readFileSync(path.join(__dirname, "fixtures", "stderr", "cut-matroska-1000-ffmpeg-4.4.txt"), "utf8")), "Error marking filters as finished");
});

test("a file whose description from ffprobe runs over 64 MB, as one with a title that large, is refused by name, and fails its own row of a folder's check while the others are measured", () => {
  // A title of 11.3 million bytes of 0x01, each of which ffprobe's JSON
  // writes as six characters: 68 MB of description of an 11 MB file.
  const meta = path.join(dir, "large-title.txt");
  fs.writeFileSync(meta, Buffer.concat([Buffer.from(";FFMETADATA1\ntitle="), Buffer.alloc(11_300_000, 1), Buffer.from("\n")]));
  const large = path.join(dir, "large-title.mp4");
  ffmpeg(["-i", fixture("twoShots"), "-f", "ffmetadata", "-i", meta, "-map", "0", "-map_metadata", "1", "-c", "copy", large]);
  const said = "ffprobe's description of it runs over 64 MB, as for a file whose tags are that large";
  for (const args of [["large-title.mp4", "--for", "180x320", "--plan", "--out", "large-title-plan"], ["check", "large-title.mp4", "--for", "reels"]]) {
    const r = cli(args, { cwd: dir });
    assert.equal(r.status, 1, r.stdout);
    assert.equal(r.stderr, `reframekit: Cannot read large-title.mp4: ${said}\n`, args[0]);
  }
  assert.ok(!fs.existsSync(path.join(dir, "large-title-plan")));
  const out = outDir("large-title-folder");
  assert.equal(cli([fixture("twoShots"), "--for", "180x320,180x180", "--out", out]).status, 0);
  fs.copyFileSync(large, path.join(out, "180x180.mp4"));
  const check = cli(["check", out]);
  assert.equal(check.status, 1, check.stdout + check.stderr);
  const json = JSON.parse(fs.readFileSync(path.join(out, "check.json"), "utf8"));
  assert.deepEqual(json.results.map((x) => [x.file, x.pass, x.checks.length > 1]), [["180x320.mp4", true, true], ["180x180.mp4", false, false]]);
  assert.equal(json.results[1].checks[0].found, `cannot be read: ${said}`);
});

test("a check of a folder's formats.json kept in reframekit-check-formats inside it, as an agent's tool places it, goes when the files are made again", () => {
  const out = outDir("kit-check");
  assert.equal(cli([fixture("twoShots"), "--for", "360x640", "--out", out]).status, 0);
  const checks = path.join(out, "reframekit-check-formats");
  assert.equal(cli(["check", path.join(out, "formats.json"), "--out", checks]).status, 0);
  assert.equal(JSON.parse(fs.readFileSync(path.join(checks, "check.json"), "utf8")).checked, "../formats.json");
  // A plan leaves the rendered files, so their check still holds.
  assert.equal(cli([fixture("twoShots"), "--for", "360x640", "--plan", "--out", out]).status, 0);
  assert.ok(fs.existsSync(path.join(checks, "CHECK.md")));
  const again = cli([fixture("twoShots"), "--for", "360x640", "--out", out]);
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /Removed from the earlier run: look-2\.png, look\.png, reframekit-check-formats/);
  assert.ok(!fs.existsSync(checks));
  assert.match(fs.readFileSync(path.join(out, "FORMATS.md"), "utf8"), /Removed from the earlier run in this folder: look-2\.png, look\.png and reframekit-check-formats \(its check was of the files made before this run; run reframekit check again\)/);
  // With a file of someone's in it, the folder stays.
  assert.equal(cli(["check", path.join(out, "formats.json"), "--out", checks]).status, 0);
  fs.writeFileSync(path.join(checks, "notes.txt"), "mine");
  assert.equal(cli([fixture("twoShots"), "--for", "360x640", "--out", out]).status, 0);
  assert.equal(fs.readFileSync(path.join(checks, "notes.txt"), "utf8"), "mine");
});

test("the check of one file of a run, in reframekit-check-<name> inside its folder, goes when that file is made again and stays while it is kept", () => {
  const out = outDir("one-file-check");
  assert.equal(cli([fixture("twoShots"), "--for", "360x640,480x480", "--out", out]).status, 0);
  const tall = cli(["check", path.join(out, "360x640.mp4"), "--for", "360x640"]);
  assert.equal(tall.status, 0, tall.stderr);
  const checks = path.join(out, "reframekit-check-360x640");
  assert.equal(JSON.parse(fs.readFileSync(path.join(checks, "check.json"), "utf8")).checked, "../360x640.mp4");
  // A render of the other place keeps 360x640.mp4, so its check holds.
  assert.equal(cli([fixture("twoShots"), "--for", "480x480", "--out", out]).status, 0);
  assert.ok(fs.existsSync(path.join(checks, "CHECK.md")));
  const again = cli([fixture("twoShots"), "--for", "360x640", "--lufs", "-16", "--out", out]);
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /Removed from the earlier run: reframekit-check-360x640/);
  assert.ok(!fs.existsSync(checks));
  assert.match(fs.readFileSync(path.join(out, "FORMATS.md"), "utf8"), /reframekit-check-360x640 \(its check was of the files made before this run; run reframekit check again\)/);
});

test("a 16:9 file is not a Short, and a file of 141 s is too long for X", () => {
  const wide = fixture("twoShots");
  const shorts = cli(["check", wide, "--for", "shorts", "--out", outDir("check-shorts")]);
  assert.equal(shorts.status, 1);
  assert.match(shorts.stdout, /fail\s+twoShots\.mp4 for YouTube Shorts: shape 16:9 \(asked for square or vertical\)/);
  assert.ok(fs.existsSync(path.join(outDir("check-shorts"), "CHECK.md")));
  const long = path.join(dir, "long.mp4");
  ffmpeg(["-f", "lavfi", "-i", "color=c=gray:s=320x180:r=5:d=141", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-movflags", "+faststart", long]);
  const x = cli(["check", long, "--for", "x", "--json"]);
  assert.equal(x.status, 1);
  const r = JSON.parse(x.stdout).results[0];
  assert.equal(r.checks.find((c) => c.name === "length").status, "fail");
  // Without --for, a lone file is checked against the places of its shape.
  const all = JSON.parse(cli(["check", wide, "--json"]).stdout);
  assert.deepEqual(all.results.map((x) => x.place), ["youtube", "x", "linkedin"]);
});

test("the index at the end and an edit list fail for Reels and only warn for YouTube", () => {
  const plain = path.join(dir, "plain.mp4");
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=360x640:r=30:d=4", "-f", "lavfi", "-i", "sine=d=4", ...ENCODE, ...SOUND, "-shortest", plain]);
  const lay = layoutOf(plain);
  assert.equal(lay.faststart, false);
  assert.ok(lay.shiftingEdits >= 1, JSON.stringify(lay));
  const reels = JSON.parse(cli(["check", plain, "--for", "reels,shorts", "--json"]).stdout);
  const status = (place, name) => reels.results.find((r) => r.place === place).checks.find((c) => c.name === name).status;
  assert.equal(status("reels", "index first"), "fail");
  assert.equal(status("reels", "edit lists"), "fail");
  assert.equal(status("shorts", "index first"), "warn");
  assert.equal(status("shorts", "edit lists"), "warn");
});

test("an MP4 whose boxes nest forty thousand deep, or whose edit list is too short for its count, is checked like any other", () => {
  // A valid MP4 with a moov box of its own after it, which ffprobe passes
  // over and the layout reader reads.
  const crafted = (name, moov) => {
    const file = path.join(dir, name);
    const box = Buffer.alloc(8);
    box.writeUInt32BE(8 + moov.length, 0);
    box.write("moov", 4, "latin1");
    fs.writeFileSync(file, Buffer.concat([fs.readFileSync(fixture("twoShots")), box, moov]));
    return file;
  };
  const deep = Buffer.alloc(40_000 * 8);
  for (let i = 0; i < 40_000; i++) deep.write("trak", i * 8 + 4, "latin1");
  // moov > trak > edts > an elst box of its header alone.
  const short = Buffer.from("000000187472616b000000106564747300000008656c7374", "hex");
  for (const file of [crafted("nested.mp4", deep), crafted("short-elst.mp4", short)]) {
    const lay = layoutOf(file);
    assert.ok(lay && lay.boxes.includes("moov"), `${path.basename(file)}: ${JSON.stringify(lay)}`);
    const r = cli(["check", file, "--for", "reels", "--out", path.join(dir, `check-${path.basename(file)}`)]);
    assert.ok(r.status === 0 || r.status === 1, r.stderr);
    assert.doesNotMatch(r.stderr, /call stack|out of range/);
    assert.ok(fs.existsSync(path.join(dir, `check-${path.basename(file)}`, "CHECK.md")), r.stderr);
  }
  const lay = layoutOf(path.join(dir, "short-elst.mp4"));
  assert.deepEqual([lay.editLists, lay.shiftingEdits], [1, 0], "an edit list with no entries skips nothing");
});

test("captions burned near the bottom fail a 9:16 place's safe area; centered ones pass; an SRT cannot say", () => {
  const out = outDir("captioned");
  assert.equal(cli([fixture("twoShots"), "--for", "tiktok,reels", "--out", out]).status, 0);
  const ass = (lines) => `[Script Info]\nScriptType: v4.00+\nPlayResX: 1080\nPlayResY: 1920\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,Inter,64,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,3,0,2,80,80,120,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n${lines.join("\n")}\n`;
  const low = path.join(dir, "low.ass");
  fs.writeFileSync(low, ass(["Dialogue: 0,0:00:00.50,0:00:02.00,Default,,0,0,0,,Down by the buttons", "Dialogue: 0,0:00:02.00,0:00:03.50,Default,,0,0,0,,{\\an5\\pos(540,900)}In the middle"]));
  const bad = cli(["check", out, "--captions", low, "--json"]);
  assert.equal(bad.status, 1);
  const r = JSON.parse(bad.stdout);
  for (const x of r.results) {
    const c = x.checks.find((y) => y.name === "captions in the safe area");
    assert.equal(c.status, "fail");
    assert.equal(x.outside.length, 1);
    assert.deepEqual(x.outside[0].sides, ["bottom"]);
  }
  assert.match(r.results.find((x) => x.place === "tiktok").checks.find((c) => c.name === "captions in the safe area").expected, /^clear of the top 13%, bottom 34% and sides 11%$/);
  const good = path.join(dir, "good.ass");
  fs.writeFileSync(good, ass(["Dialogue: 0,0:00:00.50,0:00:02.00,Default,,0,0,0,,{\\an5\\pos(540,1000)}Clear of everything"]));
  assert.equal(cli(["check", out, "--captions", good]).status, 0);
  const srt = path.join(dir, "words.srt");
  fs.writeFileSync(srt, "1\n00:00:00,500 --> 00:00:02,000\nHello\n\n2\n00:00:02,000 --> 00:00:05,000\nPast the end\n");
  const s = JSON.parse(cli(["check", out, "--captions", srt, "--json"]).stdout);
  const checks = s.results[0].checks;
  assert.equal(checks.find((c) => c.name === "captions in the safe area").status, "info");
  assert.equal(checks.find((c) => c.name === "captions in time").status, "warn");
  // CHECK.md says what was measured of each kind: an ASS file's timing
  // and place, an SRT or WebVTT file's timing only.
  assert.equal(cli(["check", out, "--captions", good]).status, 0);
  assert.match(fs.readFileSync(path.join(out, "CHECK.md"), "utf8"), /pages named here state them, and good\.ass for its timing and, for each 9:16 place, against its safe area\./);
  const vtt = path.join(dir, "words.vtt");
  fs.writeFileSync(vtt, "WEBVTT\n\n00:00.500 --> 00:02.000\nHello\n");
  assert.equal(cli(["check", out, "--captions", vtt]).status, 0);
  const md = fs.readFileSync(path.join(out, "CHECK.md"), "utf8");
  assert.match(md, /pages named here state them, and the timing of words\.vtt\./);
  assert.match(md, /\| captions in the safe area \| info \| {2}\| a WebVTT file does not say where its text sits/);
  cli(["check", out, "--captions", srt]);
  assert.match(fs.readFileSync(path.join(out, "CHECK.md"), "utf8"), /\| an SRT file does not say where its text sits/);
});

test("a caption outside the safe area is written in CHECK.md as Markdown on one line, cut after 80 characters by code points, so no escape, bidi control, link, HTML comment, code or emphasis of a caption file reaches it raw, and no emoji is split", () => {
  const out = outDir("captioned-forged");
  assert.equal(cli([fixture("twoShots"), "--for", "tiktok", "--out", out]).status, 0);
  const ass = (lines) => `[Script Info]\nScriptType: v4.00+\nPlayResX: 1080\nPlayResY: 1920\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,Inter,64,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,3,0,2,80,80,120,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n${lines.join("\n")}\n`;
  const forged = "zq\u001b[2J\u202e [zq link](https://example.com/x) <!-- zq --> `zq code` *zq*";
  // 79 letters and an emoji, then more: the emoji is the 80th character.
  const long = `${"a".repeat(79)}\ud83d\ude00${"b".repeat(20)}`;
  const file = path.join(dir, "forged-captions.ass");
  fs.writeFileSync(file, ass([`Dialogue: 0,0:00:00.50,0:00:01.50,Default,,0,0,0,,${forged}`, `Dialogue: 0,0:00:01.50,0:00:03.00,Default,,0,0,0,,${long}`]));
  const r = cli(["check", out, "--captions", file]);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  const md = fs.readFileSync(path.join(out, "CHECK.md"), "utf8");
  const list = md.slice(md.indexOf("Captions outside the safe area:"));
  assert.doesNotMatch(md, /\u001b|\u202e|\[zq link\]\(|<!--|`zq code`|[^\\]\*zq/);
  assert.ok(list.includes(" margin: zq?\\[2J? \\[zq link\\](https://example.com/x) &lt;\\!-- zq --\\> \\`zq code\\` \\*zq\\*\n"), list);
  assert.ok(list.includes(` margin: ${"a".repeat(79)}\ud83d\ude00...\n`), list);
  assert.doesNotMatch(md, /\ud83d(?!\ude00)/);
});

test("caption boxes are read from ASS styles, override tags and line breaks", () => {
  const file = path.join(dir, "boxes.ass");
  fs.writeFileSync(file, "[Script Info]\nPlayResX: 1000\nPlayResY: 1000\n[V4+ Styles]\nFormat: Name, Fontsize, Outline, Shadow, Alignment, MarginL, MarginR, MarginV\nStyle: Default,50,0,0,8,100,100,50\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,ten chars!\\Nline two\nDialogue: 0,0:00:02.00,0:00:03.00,Default,,0,0,0,,{\\an1\\pos(10,990)\\fs20}x\nDialogue: 0,0:00:03.00,0:00:04.00,Default,,0,0,0,,{\\p1}m 0 0 l 100 0 100 100\nDialogue: 0,0:00:04.00,0:00:05.00,Default,,0,0,0,,{\\an5\\pos(500,500)}字幕です\n");
  const c = readCaptions(file);
  assert.equal(c.cues.length, 3);
  const [top, corner, wide] = c.cues;
  // Four characters of Japanese, each a whole size wide.
  assert.ok(Math.abs(wide.box.w - 0.2) < 0.001, JSON.stringify(wide.box));
  // Top center: 10 characters at 0.55 of 50 px, two lines of 1.25 x 50.
  assert.ok(Math.abs(top.box.w - 0.275) < 0.001 && Math.abs(top.box.h - 0.125) < 0.001, JSON.stringify(top.box));
  assert.ok(Math.abs(top.box.y - 0.05) < 0.001 && Math.abs(top.box.x - 0.3625) < 0.001, JSON.stringify(top.box));
  assert.ok(Math.abs(corner.box.x - 0.01) < 0.001 && Math.abs(corner.box.y + corner.box.h - 0.99) < 0.001, JSON.stringify(corner.box));
});

test("a line styled as what every object has, as constructor or toString, is measured in Default's style, as libass draws a style it does not know, and a style named __proto__ is one like any other", () => {
  // Styles by name, size, alignment and vertical margin; each line has
  // words of its own at the middle of a 1080x1920 frame.
  const ass = (name, styles, lines) => {
    const file = path.join(dir, name);
    const style = ([n, size, align, marginV]) => `Style: ${n},Arial,${size},&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,4,0,${align},40,40,${marginV},1`;
    const line = (s, i) => `Dialogue: 0,0:00:0${i}.00,0:00:0${i + 1}.00,${s},,0,0,0,,{\\pos(540,960)}Ship it to every feed today, ${i + 1}`;
    fs.writeFileSync(file, `[Script Info]\nPlayResX: 1080\nPlayResY: 1920\nWrapStyle: 2\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n${styles.map(style).join("\n")}\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n${lines.map(line).join("\n")}\n`);
    return file;
  };
  // Default is large, so its line runs past both sides of a 9:16 frame.
  const unknown = ["Missing", "constructor", "toString", "valueOf", "hasOwnProperty"];
  const named = ass("styles-named.ass", [["Default", 120, 5, 40]], unknown);
  assert.deepEqual(readCaptions(named).cues.map((c) => [c.size, c.align, c.marginV]), unknown.map(() => [120, 5, 40]));
  // A script whose one style is named __proto__ draws every line in it.
  const proto = ass("styles-proto.ass", [["__proto__", 30, 8, 400]], ["__proto__", "Missing"]);
  assert.deepEqual(readCaptions(proto).cues.map((c) => [c.size, c.align, c.marginV]), [[30, 8, 400], [30, 8, 400]]);
  // So the check fails a line styled constructor as it fails one styled
  // Missing.
  const tall = path.join(dir, "styles-tall.mp4");
  ffmpeg(["-f", "lavfi", "-i", "color=c=0x203040:s=180x320:r=30:d=5", ...ENCODE, tall]);
  for (const s of ["Missing", "constructor"]) {
    const file = ass(`styles-${s}.ass`, [["Default", 120, 5, 40]], [s]);
    const r = cli(["check", tall, "--for", "tiktok", "--captions", file, "--out", outDir(`styles-${s}-check`)]);
    assert.equal(r.status, 1, `${s}: ${r.stdout}`);
    assert.ok(r.stdout.split("\n").includes("  fail  styles-tall.mp4 for TikTok: captions in the safe area 1 of 1 reach into the left, right margin, by an estimate from the ASS styles (asked for clear of the top 13%, bottom 34% and sides 11%)"), `${s}: ${r.stdout}`);
  }
});

test("an ASS file whose [Events] Format line has no Text, Start or End is refused with what it lacks", () => {
  const ass = (format, dialogue) => {
    const file = path.join(dir, `format-${format.replace(/\W+/g, "-")}.ass`);
    fs.writeFileSync(file, `[Script Info]\nPlayResX: 384\nPlayResY: 288\n\n[Events]\nFormat: ${format}\nDialogue: ${dialogue}\n`);
    return file;
  };
  const notext = ass("Layer, Start, End, Style", "0,0:00:00.50,0:00:02.00,Default");
  assert.throws(() => readCaptions(notext), (err) => err.message === `${notext} has no Text in its [Events] Format line, so its captions cannot be read`);
  assert.throws(() => readCaptions(ass("Layer, Style, Text", "0,Default,Hello")), /has no Start and End in its \[Events\] Format line/);
  // Names in any letters, as libass reads them.
  assert.equal(readCaptions(ass("layer, start, end, style, text", "0,0:00:00.50,0:00:02.00,Default,Hello")).cues.length, 1);
  const r = cli(["check", fixture("twoShots"), "--for", "youtube", "--captions", notext, "--out", outDir("notext-check")]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /has no Text in its \[Events\] Format line, so its captions cannot be read\n$/);
  assert.doesNotMatch(r.stderr, /TypeError|Cannot read properties/);
});

test("a caption that wraps into two even rows inside the safe area passes, as libass draws it, and one too low fails at the bottom only", () => {
  const { checkCaptions } = require("../skills/reframekit/scripts/lib/check");
  const { placeFor } = require("../skills/reframekit/scripts/lib/places");
  // An SRT turned into ASS by ffmpeg: PlayRes 384x288, Arial 16, margins
  // of 10. On a 1080x1920 frame libass draws the long line in two rows.
  const srt = path.join(dir, "two-rows.srt");
  fs.writeFileSync(srt, "1\n00:00:00,500 --> 00:00:02,500\nThis line is a bit longer than most\n\n2\n00:00:02,600 --> 00:00:04,000\nShort one\n");
  const stock = path.join(dir, "two-rows.ass");
  ffmpeg(["-i", srt, stock]);
  const raised = path.join(dir, "two-rows-up.ass");
  fs.writeFileSync(raised, fs.readFileSync(stock, "utf8").replace(/^(Style: Default,.*),10,10,10,(\d+)$/m, "$1,10,10,110,$2"));
  assert.notEqual(fs.readFileSync(raised, "utf8"), fs.readFileSync(stock, "utf8"));
  const frame = { width: 1080, height: 1920 };
  const up = checkCaptions(readCaptions(raised), placeFor("reels"), 4, frame);
  assert.deepEqual(up.outside, []);
  assert.equal(up.rows.find((r) => r.name === "captions in the safe area").status, "pass");
  const low = checkCaptions(readCaptions(stock), placeFor("reels"), 4, frame);
  assert.deepEqual(low.outside.map((o) => o.sides), [["bottom"], ["bottom"]]);
  assert.match(low.rows.find((r) => r.name === "captions in the safe area").found, /^2 of 2 reach into the bottom margin, by an estimate from the ASS styles$/);
});

test("a caption whose words are lit one after the other counts once, from its first word to its last, and one that says the same again later counts anew", () => {
  const { checkCaptions } = require("../skills/reframekit/scripts/lib/check");
  const { placeFor } = require("../skills/reframekit/scripts/lib/places");
  const written = (name, lines) => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, `[Script Info]\nPlayResX: 1080\nPlayResY: 1920\nWrapStyle: 2\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, Outline, Shadow, Alignment, MarginL, MarginR, MarginV\nStyle: Caption,Arial,70,5,0,2,120,120,700\nStyle: Low,Arial,70,5,0,2,120,120,100\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n${lines.map(([start, end, text, style = "Caption", marginV = 0]) => `Dialogue: 0,0:00:0${start},0:00:0${end},${style},,0,0,${marginV},,${text}`).join("\n")}\n`);
    return readCaptions(file);
  };
  const cues = (captions) => captions.cues.map((c) => [c.text, c.start, c.end]);
  // As easycaptionkit writes a caption: a line for each word that is lit, each with all the words.
  const lit = (words, starts, end) => words.map((_, i) => [starts[i], starts[i + 1] || end, words.map((w, j) => (j === i ? `{\\1c&H3FD2FF&}${w}{\\1c&HFFFFFF&}` : w)).join(" ")]);
  const spoken = written("lit.ass", [...lit(["I", "mean", "that."], ["0.00", "0.46", "0.61"], "0.89"), ...lit(["Put", "it", "here."], ["0.89", "1.20", "1.31"], "1.90"), ...lit(["Put", "it", "here."], ["2.60", "2.80", "3.00"], "3.40")]);
  assert.deepEqual(cues(spoken), [["I mean that.", 0, 0.89], ["Put it here.", 0.89, 1.9], ["Put it here.", 2.6, 3.4]]);
  const { rows, outside } = checkCaptions(spoken, placeFor("reels"), 4, { width: 1080, height: 1920 });
  assert.deepEqual(rows.map((r) => `${r.status}: ${r.found}`), ["pass: 3 captions", "pass: all 3, by an estimate from the ASS styles"]);
  assert.deepEqual(outside, []);
  // One in a margin is told once, with the time it stands there.
  const low = written("lit-low.ass", lit(["Down", "by", "the", "buttons"], ["1.00", "1.30", "1.50", "1.70"], "2.10").map((line) => [...line, "Low"]));
  const told = checkCaptions(low, placeFor("reels"), 4, { width: 1080, height: 1920 });
  assert.deepEqual(told.outside.map((o) => [o.text, o.start, o.end, o.sides]), [["Down by the buttons", 1, 2.1, ["bottom"]]]);
  assert.match(told.rows[1].found, /^1 of 1 reach into the bottom margin/);
  // The same words in another place, or side by side in time, are captions of their own.
  assert.equal(written("moved.ass", [["0.50", "1.00", "Yes"], ["1.00", "1.50", "Yes", "Low"], ["1.50", "2.00", "Yes", "Caption", 900]]).cues.length, 3);
  assert.equal(written("twice.ass", [["0.50", "1.50", "Yes"], ["0.50", "1.50", "Yes", "Low"]]).cues.length, 2);
  // Two layers of one caption, as for a glow behind it, are seen as one.
  assert.deepEqual(cues(written("layers.ass", ["0.50", "1.00"].flatMap((at, i) => ["{\\blur8}Yes, you", "Yes, you"].map((text) => [at, ["1.00", "1.60"][i], text])))), [["Yes, you", 0.5, 1.6]]);
  // Lines out of the order of their times are held together all the same.
  assert.deepEqual(cues(written("order.ass", [["0.89", "1.20", "{\\b1}One{\\b0} two"], ["0.50", "0.89", "One {\\b1}two"]])), [["One two", 0.5, 1.2]]);
});

test("a lone MP4's check writes to a folder of its own, and never replaces a report reframekit did not write", () => {
  const user = path.join(dir, "userfolder");
  fs.mkdirSync(user, { recursive: true });
  fs.copyFileSync(fixture("twoShots"), path.join(user, "clip.mp4"));
  fs.writeFileSync(path.join(user, "CHECK.md"), "# My release checklist\n");
  fs.writeFileSync(path.join(user, "check.json"), '{"mine": true}\n');
  const run = cli(["check", path.join(user, "clip.mp4"), "--for", "youtube"]);
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(run.stdout, /reframekit-check-clip/);
  assert.ok(fs.existsSync(path.join(user, "reframekit-check-clip", "CHECK.md")));
  assert.equal(fs.readFileSync(path.join(user, "CHECK.md"), "utf8"), "# My release checklist\n");
  assert.equal(fs.readFileSync(path.join(user, "check.json"), "utf8"), '{"mine": true}\n');
  const into = cli(["check", path.join(user, "clip.mp4"), "--for", "youtube", "--out", user]);
  assert.equal(into.status, 1);
  assert.match(into.stderr, /(CHECK\.md|check\.json) is not a report reframekit wrote/);
  assert.equal(fs.readFileSync(path.join(user, "check.json"), "utf8"), '{"mine": true}\n');
  // A CHECK.md that is a link stops the check, and the file it points at
  // stays as it is.
  const own = path.join(user, "reframekit-check-clip");
  const outside = path.join(dir, "outside.txt");
  fs.writeFileSync(outside, "keep me\n");
  fs.rmSync(path.join(own, "CHECK.md"));
  fs.symlinkSync(outside, path.join(own, "CHECK.md"));
  const linked = cli(["check", path.join(user, "clip.mp4"), "--for", "youtube"]);
  assert.equal(linked.status, 1);
  assert.match(linked.stderr, /CHECK\.md is a link, which reframekit follows only for a file it is given, and the check would replace it\. Move it, or give --out another folder\./);
  assert.equal(fs.readFileSync(outside, "utf8"), "keep me\n");
});

test("a check through a link to a folder finds its reports again: they say where the file is from the folder they really went to, also when the check makes that folder", () => {
  const top = outDir("check-way");
  const [home, way] = [path.join(top, "home"), path.join(top, "way")];
  fs.mkdirSync(home, { recursive: true });
  fs.copyFileSync(fixture("twoShots"), path.join(home, "clip.mp4"));
  // As /tmp is a link on a Mac. Windows lets anybody make a junction.
  fs.symlinkSync(home, way, "junction");
  const checked = (...at) => JSON.parse(fs.readFileSync(path.join(home, ...at, "check.json"), "utf8")).checked;
  for (const time of ["the first check", "the second"]) {
    for (const out of [[], ["--out", path.join(way, "reports", "new")]]) {
      const r = cli(["check", path.join(way, "clip.mp4"), "--for", "youtube", ...out]);
      assert.equal(r.status, 0, `${time}: ${r.stdout}${r.stderr}`);
    }
    assert.deepEqual(fs.readdirSync(home).sort(), ["clip.mp4", "reframekit-check-clip", "reports"], time);
    assert.deepEqual([checked("reframekit-check-clip"), checked("reports", "new")], ["../clip.mp4", "../../clip.mp4"], time);
  }
});

test("a lone clip.mov checked after a clip.mp4 of the same folder gets a folder of its own for its reports", () => {
  const here = path.join(dir, "two-clips");
  fs.mkdirSync(here, { recursive: true });
  fs.copyFileSync(fixture("twoShots"), path.join(here, "clip.mp4"));
  ffmpeg(["-i", fixture("twoShots"), "-c", "copy", path.join(here, "clip.mov")]);
  assert.equal(cli(["check", "clip.mp4", "--for", "youtube"], { cwd: here }).status, 0);
  const mov = cli(["check", "clip.mov", "--for", "youtube"], { cwd: here });
  assert.equal(mov.status, 0, mov.stdout + mov.stderr);
  assert.match(mov.stdout, /reframekit-check-clip-2/);
  const report = (name) => JSON.parse(fs.readFileSync(path.join(here, name, "check.json"), "utf8"));
  assert.deepEqual([report("reframekit-check-clip").checked, report("reframekit-check-clip-2").checked], ["../clip.mp4", "../clip.mov"]);
  // Each finds its own folder again.
  assert.match(cli(["check", "clip.mp4", "--for", "youtube"], { cwd: here }).stdout, /reframekit-check-clip[\\/]CHECK\.md/);
  // With --out, as an agent's tool gives one folder by the name, the check
  // of clip.mov stops instead of replacing that of clip.mp4.
  assert.equal(cli(["check", "clip.mp4", "--for", "youtube", "--out", "checks"], { cwd: here }).status, 0);
  const before = fs.readFileSync(path.join(here, "checks", "CHECK.md"), "utf8");
  const refused = cli(["check", "clip.mov", "--for", "youtube", "--out", "checks"], { cwd: here });
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /^reframekit: checks holds the check of clip\.mp4, not of clip\.mov\. Give --out another folder\.$/m);
  assert.equal(fs.readFileSync(path.join(here, "checks", "CHECK.md"), "utf8"), before);
  assert.equal(report("checks").checked, "../clip.mp4");
  assert.equal(cli(["check", "clip.mp4", "--for", "youtube", "--out", "checks"], { cwd: here }).status, 0);
});

test("a check that cannot write its reports says so before measuring, and how to send them elsewhere", { skip: process.platform === "win32" || process.getuid() === 0 }, () => {
  const card = path.join(dir, "camera-card");
  fs.mkdirSync(card, { recursive: true });
  fs.copyFileSync(fixture("twoShots"), path.join(card, "clip.mp4"));
  fs.writeFileSync(path.join(card, "notes.mp4"), "not a video\n");
  fs.chmodSync(card, 0o555);
  try {
    const r = cli(["check", path.join(card, "clip.mp4"), "--for", "youtube"]);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /^reframekit: Cannot write the check to .*camera-card\/reframekit-check-clip: permission denied; give --out a folder that takes files$/m);
    // Said before the file is read: a file that is no video gets the same
    // answer, not what ffprobe makes of it.
    const early = cli(["check", path.join(card, "notes.mp4"), "--for", "youtube"]);
    assert.equal(early.status, 1);
    assert.match(early.stderr, /^reframekit: Cannot write the check to .*camera-card\/reframekit-check-notes: permission denied; give --out a folder that takes files$/m);
    const json = JSON.parse(cli(["check", path.join(card, "clip.mp4"), "--for", "youtube", "--json"]).stdout);
    assert.match(json.error, /^Cannot write the check to .*: permission denied; give --out a folder that takes files$/);
    assert.equal(cli(["check", path.join(card, "clip.mp4"), "--for", "youtube", "--out", path.join(dir, "card-check")]).status, 0);
  } finally {
    fs.chmodSync(card, 0o755);
  }
});

test("a formats.json names files in its own folder only", () => {
  const trav = path.join(dir, "trav");
  fs.mkdirSync(trav, { recursive: true });
  fs.writeFileSync(path.join(trav, "formats.json"), JSON.stringify({ files: [{ place: "tiktok", file: "../twoShots.mp4" }] }));
  const r = JSON.parse(cli(["check", trav, "--json"]).stdout);
  assert.deepEqual([r.results[0].file, r.results[0].checks[0].found], ["twoShots.mp4", "missing"]);
  // A place's name a formats.json gives is only a place when it is one.
  fs.copyFileSync(fixture("twoShots"), path.join(trav, "a.mp4"));
  fs.writeFileSync(path.join(trav, "formats.json"), JSON.stringify({ files: [{ place: "constructor", file: "a.mp4" }] }));
  const odd = JSON.parse(cli(["check", trav, "--json"]).stdout);
  assert.deepEqual([odd.results[0].place, odd.results[0].label], ["constructor", "constructor"]);
  fs.writeFileSync(path.join(trav, "formats.json"), JSON.stringify({ files: [{ place: "tiktok" }] }));
  const bad = cli(["check", trav]);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /file 1 has no file name/);
});

test("a checked folder's formats.json gives a file's size only by a place named as a size, read as --for reads it, and no width or height it gives is taken: what they hold reaches neither CHECK.md nor the summary nor check.json, and a place reframekit does not make is checked with no size asked for", () => {
  const out = outDir("listed-sizes");
  assert.equal(cli([fixture("twoShots"), "--for", "180x320", "--out", out]).status, 0);
  const formats = JSON.parse(fs.readFileSync(path.join(out, "formats.json"), "utf8"));
  const { file } = formats.files[0];
  assert.equal(formats.files[0].place, "180x320");
  // A width and a height that hold a line break, a Markdown heading and a
  // link, an escape, a BEL and a bidi control, beside the place named as
  // a size; and a copy of the file for a place reframekit does not make,
  // with such a width.
  const forged = "1\n# zq Heading [zq link](https://example.com/x) \x1b[2J\x07\u202e";
  formats.files[0].width = forged;
  formats.files[0].height = forged;
  fs.copyFileSync(path.join(out, file), path.join(out, "other.mp4"));
  formats.files.push({ file: "other.mp4", place: "zq", label: "zq", width: forged, height: 2 });
  fs.writeFileSync(path.join(out, "formats.json"), JSON.stringify(formats, null, 2));
  const raw = /zq Heading|zq link|\x1b|\x07|\u202e/;
  for (const extra of [[], ["--json"]]) {
    const r = cli(["check", out, ...extra]);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.doesNotMatch(r.stdout + r.stderr, raw, extra.join(" "));
  }
  const md = fs.readFileSync(path.join(out, "CHECK.md"), "utf8");
  assert.doesNotMatch(md, raw);
  // The size asked for is the one the place's name gives, and the file
  // has it; the place reframekit does not make asks for none.
  assert.ok(md.includes(`## ${file} for 180x320: pass`), md);
  assert.ok(md.includes("| size | pass | 180x320 | 180x320 |  |"), md);
  const results = JSON.parse(fs.readFileSync(path.join(out, "check.json"), "utf8")).results;
  assert.doesNotMatch(JSON.stringify(results), raw);
  const other = results.find((x) => x.file === "other.mp4");
  assert.deepEqual([other.place, other.label, other.pass], ["zq", "zq", true]);
  assert.deepEqual(other.checks.filter((c) => /size|shape/.test(c.name) && c.name !== "file size"), []);
});

test("a caption past a margin by one of the check's two estimates alone is a warning, and one past it by both fails", () => {
  const video = path.join(dir, "estimate.mp4");
  ffmpeg(["-f", "lavfi", "-i", "color=c=0x203040:s=1080x1920:r=30:d=5", ...ENCODE, video]);
  const lines = { fits: "Twelve words", near: "This one may fit or not", past: "This line is far too long to fit in there at all" };
  const checked = (name, ...keys) => {
    const file = path.join(dir, `${name}.ass`);
    fs.writeFileSync(file, `[Script Info]\nPlayResX: 1080\nPlayResY: 1920\nWrapStyle: 2\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, Outline, Shadow, Alignment, MarginL, MarginR, MarginV\nStyle: Default,Arial,70,5,0,2,120,120,700\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n${keys.map((key, i) => `Dialogue: 0,0:00:0${i}.50,0:00:0${i + 1}.40,Default,,0,0,0,,${lines[key]}`).join("\n")}\n`);
    const out = outDir(`${name}-check`);
    const r = cli(["check", video, "--for", "tiktok", "--captions", file, "--out", out, "--json"]);
    const [x] = JSON.parse(r.stdout).results;
    return { exit: r.status, ...x.checks.find((c) => c.name === "captions in the safe area"), outside: x.outside.map((o) => [o.text, o.sides.join(" "), o.sure]), md: fs.readFileSync(path.join(out, "CHECK.md"), "utf8") };
  };
  const near = checked("estimate-near", "fits", "near");
  assert.deepEqual([near.exit, near.status, near.found], [0, "warn", "1 of 2 may reach into the left, right margin, by an estimate from the ASS styles: a frame of the file shows whether"]);
  assert.deepEqual(near.outside, [[lines.near, "left right", false]]);
  assert.ok(near.md.includes(`, perhaps into the left and right margin: ${lines.near}\n`), near.md);
  const past = checked("estimate-past", "fits", "past", "near");
  assert.deepEqual([past.exit, past.status, past.found], [1, "fail", "1 of 3 reach into the left, right margin, by an estimate from the ASS styles, and 1 more may reach into the left, right margin"]);
  assert.deepEqual(past.outside, [[lines.past, "left right", true], [lines.near, "left right", false]]);
  assert.ok(past.md.includes(`, into the left and right margin: ${lines.past}\n`), past.md);
  // In an SRT burned as ffmpeg styles it, these words take two rows in most fonts and one, wider than the area, in a narrow one.
  const stock = path.join(dir, "estimate-rows.ass");
  const srt = path.join(dir, "estimate-rows.srt");
  fs.writeFileSync(srt, "1\n00:00:00,500 --> 00:00:02,500\nWords for a row or for two rows\n");
  ffmpeg(["-i", srt, stock]);
  fs.writeFileSync(stock, fs.readFileSync(stock, "utf8").replace(/^(Style: Default,.*),10,10,10,(\d+)$/m, "$1,10,10,110,$2"));
  const { checkCaptions } = require("../skills/reframekit/scripts/lib/check");
  const { placeFor } = require("../skills/reframekit/scripts/lib/places");
  assert.deepEqual(checkCaptions(readCaptions(stock), placeFor("reels"), 4, { width: 1080, height: 1920 }).outside.map((o) => [o.sides, o.sure]), [[["left", "right"], false]]);
  // Arabic's joined letters are narrower than others by half in most fonts, and as wide in a few.
  lines.arabic = "\u0627\u0644\u064A\u0648\u0645 \u0633\u0623\u0639\u0631\u0636 \u0639\u0644\u064A\u0643\u0645 \u0627\u0644\u0645\u064A\u0632\u0629 \u0627\u0644\u062C\u062F\u064A\u062F\u0629 \u0641\u064A \u0627\u0644\u062A\u0637\u0628\u064A\u0642";
  assert.equal(lines.arabic.length, 43);
  assert.deepEqual(checked("estimate-arabic", "arabic").outside.map((o) => o[2]), [false]);
  const fits = checked("estimate-fits", "fits");
  assert.deepEqual([fits.exit, fits.status, fits.found, fits.outside], [0, "pass", "all 1, by an estimate from the ASS styles", []]);
});

test("caption boxes follow libass when the script's PlayRes has another shape than the video, and emoji joined into one count once", () => {
  const { boxesFor, widthOf } = require("../skills/reframekit/scripts/lib/captions");
  // As ffmpeg writes an SRT out as ASS: 384x288, margins of 10.
  const file = path.join(dir, "from-srt.ass");
  fs.writeFileSync(file, "[Script Info]\nScriptType: v4.00+\nPlayResX: 384\nPlayResY: 288\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,Arial,16,&Hffffff,&Hffffff,&H0,&H0,0,0,0,0,100,100,0,0,1,1,0,2,10,10,10,0\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:00.50,0:00:02.00,Default,,0,0,0,,Y omega.\nDialogue: 0,0:00:02.00,0:00:04.00,Default,,0,0,0,,Pero por el menos de la diferencia\n");
  const captions = readCaptions(file);
  const [short4x3, long4x3] = boxesFor(captions, 1440, 1080);
  const [short, long] = boxesFor(captions, 1080, 1920);
  // On a 9:16 frame the text is drawn 2.37 times wider than its PlayResX
  // units say (1920 / 288 against 1080 / 384); on a 4:3 frame as they say.
  assert.ok(Math.abs(short.box.w / short4x3.box.w - 2.37) < 0.02, `${short.box.w} against ${short4x3.box.w}`);
  assert.ok(long4x3.box.x > 0.06, `on 4:3 the long line starts at ${long4x3.box.x}`);
  // The long line wraps at the script's margins, into the side margins
  // of a 9:16 place.
  assert.ok(long.box.x < 0.06 && long.box.h > 2 * long4x3.box.h - 0.01, JSON.stringify(long.box));
  const family = "\u{1F468}‍\u{1F469}‍\u{1F467}";
  assert.equal(widthOf(`Hi ${family}${family}${family}`), widthOf("Hi \u{1F600}\u{1F600}\u{1F600}"));
  assert.equal(widthOf("été"), widthOf("été"));
});

test("the check's summary names CHECK.md by the folder as it was given, after ./ where that is a path from the start folder, as a run's summary names FORMATS.md, and --help says only an ASS file's text is placed", () => {
  const here = path.join(dir, "named-check");
  fs.mkdirSync(path.join(here, "video"), { recursive: true });
  fs.copyFileSync(fixture("twoShots"), path.join(here, "video", "clip.mp4"));
  const run = cli(["video/clip.mp4", "--for", "360x640", "--out", "video/formats"], { cwd: here });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /Read \.[\\/]video[\\/]formats[\\/]FORMATS\.md and look at \.[\\/]video[\\/]formats[\\/]sheet\.png\./);
  assert.match(cli(["check", "video/formats"], { cwd: here }).stdout, /\nRead \.[\\/]video[\\/]formats[\\/]CHECK\.md\.\n$/);
  assert.match(cli(["check", "video/formats/formats.json"], { cwd: here }).stdout, /\nRead \.[\\/]video[\\/]formats[\\/]CHECK\.md\.\n$/);
  assert.match(cli(["check", "video/clip.mp4", "--for", "youtube"], { cwd: here }).stdout, /\nRead \.[\\/]video[\\/]reframekit-check-clip[\\/]CHECK\.md\.\n$/);
  // A folder whose name starts with a dash reads as a path, never an
  // option.
  assert.match(cli(["check", "video/formats", "--out", "-checked"], { cwd: here }).stdout, /\nRead \.[\\/]-checked[\\/]CHECK\.md\.\n$/);
  const out = path.join(here, "elsewhere");
  const given = cli(["check", "video/clip.mp4", "--for", "youtube", "--out", out], { cwd: here });
  assert.ok(given.stdout.endsWith(`\nRead ${path.join(out, "CHECK.md")}.\n`), given.stdout);
  const help = cli(["--help"]).stdout;
  assert.match(help, /--captions <file> {2}an ASS, SRT or WebVTT file burned into the video: its\n +timing is checked, and an ASS file's text against\n +each 9:16 place's safe area/);
});

test("a file's name, its place and its label as a formats.json gives them stand cut in CHECK.md, check.json and the summary, however long they are, a file with no place is said to be for none, and what ffprobe says of a file stands in CHECK.md as text", { skip: process.platform === "win32" ? "the stand-in is a shell script" : false }, () => {
  const folder = outDir("long-names");
  fs.mkdirSync(folder);
  const long = (letters) => letters.repeat(500_000);
  fs.copyFileSync(fixture("twoShots"), path.join(folder, "film.mp4"));
  fs.copyFileSync(fixture("twoShots"), path.join(folder, "odd.mp4"));
  fs.writeFileSync(path.join(folder, "formats.json"), JSON.stringify({
    reframekit: "0.2.0",
    files: [
      { file: `${long("na")}.mp4`, place: "tiktok" },
      { file: "film.mp4", place: long("pl") },
      { file: "film.mp4", place: "own", label: long("la") },
      { file: "film.mp4" },
      { file: "odd.mp4", place: "tiktok" },
    ],
  }));
  // ffprobe's words on odd.mp4: Markdown and HTML, and a title for the
  // terminal.
  const real = spawnSync("sh", ["-c", "command -v ffprobe"], { encoding: "utf8" }).stdout.trim();
  const stand = path.join(dir, "odd-ffprobe");
  fs.writeFileSync(stand, `#!/bin/sh\ncase "${GIVEN}" in *odd.mp4*) printf '%s: <img src=x> [go](e.vil) *em* \\033]0;zqTITLE\\007 end\\n' "$*" >&2; exit 1;; esac\nexec "${real}" "$@"\n`);
  fs.chmodSync(stand, 0o755);
  const r = cli(["check", folder], { env: { ...process.env, FFPROBE_PATH: stand } });
  assert.equal(r.status, 1, r.stderr.slice(0, 500));
  const report = fs.readFileSync(path.join(folder, "CHECK.md"), "utf8");
  const text = fs.readFileSync(path.join(folder, "check.json"), "utf8");
  for (const [what, said] of [["CHECK.md", report], ["check.json", text], ["the summary", r.stdout]]) assert.ok(said.length < 30_000, `${what}: ${said.length} characters`);
  const { results } = JSON.parse(text);
  assert.deepEqual(results.map((x) => [x.file.slice(0, 4), x.place.slice(0, 4), x.label.slice(0, 4)]), [["nana", "tikt", "TikT"], ["film", "plpl", "plpl"], ["film", "own", "lala"], ["film", "none", "no p"], ["odd.", "tikt", "TikT"]]);
  assert.match(report, /^## film\.mp4 for no place: /m);
  // The words of ffprobe, whole and escaped, in the one place CHECK.md has
  // them; as they are, but for the control characters, in check.json.
  assert.match(results[4].checks[0].found, /<img src=x> \[go\]\(e\.vil\) \*em\* \\x1b\]0;zqTITLE\\x07 end$/);
  assert.match(report, /&lt;img src=x\\> \\\[go\\\]\(e\.vil\) \\\*em\\\* \\\\x1b\\\]0;zqTITLE\\\\x07 end/);
  assert.doesNotMatch(report, /(^|[^\\])<img|(^|[^\\])\[go/);
});

test("a file given to a check that is written over while it is measured, or right before the reports go in, stops the check in words that say so, and none is written", async () => {
  const { checkFormats } = require("../skills/reframekit/scripts/lib/check");
  const home = outDir("given-check");
  fs.mkdirSync(home, { recursive: true });
  const file = path.join(home, "film.mp4");
  const { openSync } = fs;
  // The check opens such a file itself to know it again (lib/given.js), for its
  // first bytes and for its boxes, once to tell its shape and once for its row,
  // and its boxes a last time for that row. The change comes after one of these
  // looks, before the next step.
  for (const look of [3, 6]) {
    fs.copyFileSync(fixture("twoShots"), file);
    // Written a while ago: one written just now is opened once more at each
    // look, for what it holds.
    fs.utimesSync(file, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
    let looks = 0;
    fs.openSync = (at, ...rest) => {
      const fd = openSync(at, ...rest);
      if (String(at) === file && ++looks === look) process.nextTick(() => fs.appendFileSync(file, "\n"));
      return fd;
    };
    try {
      await assert.rejects(checkFormats(file, { version: "0" }), { message: `Cannot read ${file}: it changed while the run worked. Run it again once nothing writes to it` });
    } finally {
      fs.openSync = openSync;
    }
    assert.equal(looks, look);
    assert.deepEqual(fs.readdirSync(home), ["film.mp4"]);
  }
  // A check after them, in the same process, measures the file as it is now.
  assert.ok((await checkFormats(file, { version: "0" })).results.length > 0);
});

test("a named pipe that comes to a file's name once the check has looked at it holds neither the reading of its boxes nor that of a program's first line", { skip: process.platform === "win32" }, () => {
  const home = outDir("late-pipe");
  fs.mkdirSync(home, { recursive: true });
  const pipe = path.join(home, "film.mp4");
  assert.equal(spawnSync("mkfifo", [pipe]).status, 0);
  const lib = (name) => JSON.stringify(require.resolve(`../skills/reframekit/scripts/lib/${name}`));
  // In a process of its own, as an open of a pipe waits in the system, where
  // no signal but a kill reaches it.
  const node = (script) => spawnSync(process.execPath, ["-e", script], { encoding: "utf8", timeout: 10_000, killSignal: "SIGKILL" });
  const boxes = node(`process.stdout.write(String(require(${lib("mp4")}).layoutOf(${JSON.stringify(pipe)})));`);
  assert.deepEqual([boxes.signal, boxes.stdout], [null, "null"], boxes.stderr);
  // A program that is a file as the kit looks at it, and a pipe once the
  // system could not start it.
  const program = path.join(home, "ffmpeg");
  fs.writeFileSync(program, "#!/nowhere/sh\n", { mode: 0o755 });
  const started = node(`const fs = require("node:fs");
const cp = require("node:child_process");
cp.spawnSync = () => {
  fs.renameSync(${JSON.stringify(pipe)}, ${JSON.stringify(program)});
  return { error: Object.assign(new Error("spawnSync ENOENT"), { code: "ENOENT", syscall: "spawnSync" }), pid: 0, status: null, signal: null, stdout: "", stderr: "" };
};
process.env.FFMPEG_PATH = ${JSON.stringify(program)};
const { find, ffmpegSource } = require(${lib("tools")});
try {
  find(ffmpegSource());
} catch (err) {
  process.stdout.write(err.message);
}`);
  assert.equal(started.signal, null, started.stderr);
  assert.match(started.stdout, /did not run as ffmpeg: the system could not start it, as an interpreter or a loader it needs is not there\. /);
});

test("a check goes on in no other folder once the one it was started in is moved away and a link has its name, at whatever step of its reports that is: what is there stays as it is, no report is left half written, and it says so", { skip: process.platform === "win32" }, async () => {
  const { checkFormats } = require("../skills/reframekit/scripts/lib/check");
  const top = outDir("check-led");
  const film = fixture("twoShots");
  const [project, other, aside] = ["project", "other", "aside"].map((name) => path.join(top, name));
  const mine = { "CHECK.md": "# mine", "check.json": '{"mine":true}' };
  const start = process.cwd();
  const real = { mkdirSync: fs.mkdirSync, openSync: fs.openSync, renameSync: fs.renameSync };
  const byFolder = process.platform === "linux" && fs.existsSync("/proc/self/fd");
  // Each look at the film, and each step in or around the folder for the
  // reports or look a step goes by.
  const isStep = (name, at, flags) => at === film || ((name !== "openSync" || flags === "wx" || flags & fs.constants.O_DIRECTORY) && /reports|\.(CHECK\.md|check\.json)-/.test(String(at)));
  // Where the reports go into a folder that was there, one of its name is in
  // the other folder too, with files of the person's.
  for (const there of [true, false]) {
    for (let n = 1; ; n++) {
      const label = `${there ? "a folder that was there" : "one the check makes"}, at step ${n}`;
      fs.rmSync(top, { recursive: true, force: true });
      for (const at of [project, other]) fs.mkdirSync(there ? path.join(at, "reports") : at, { recursive: true });
      if (there) for (const [name, text] of Object.entries(mine)) fs.writeFileSync(path.join(other, "reports", name), text);
      let seen = 0;
      let made = false;
      for (const name of Object.keys(real)) {
        fs[name] = (at, ...rest) => {
          if (isStep(name, at, rest[0]) && ++seen === n) {
            real.renameSync(project, aside);
            fs.symlinkSync("other", project);
            made = name === "mkdirSync";
          }
          return real[name](at, ...rest);
        };
      }
      process.chdir(project);
      let said;
      try {
        said = await checkFormats(film, { out: "reports", version: "0" }).then(() => null, (err) => err.message);
      } finally {
        process.chdir(start);
        Object.assign(fs, real);
      }
      if (seen < n) {
        assert.equal(said, null, label);
        assert.deepEqual(fs.readdirSync(path.join(project, "reports")).sort(), ["CHECK.md", "check.json"], label);
        assert.ok(n > 5, `${label}: the check ended before anything took the name`);
        break;
      }
      // A folder the check was about to make as the name changed is made there,
      // and stays empty.
      // Only Linux opens a file in a folder whatever has its name by then:
      // elsewhere a name taken right between the look at the folder and the
      // opening gets that one file, new and under its passing name.
      const passing = (name) => !byFolder && /^\.(CHECK\.md|check\.json)-[0-9a-f]{8}$/.test(path.basename(name));
      const now = (at) => Object.fromEntries(fs.readdirSync(at, { recursive: true }).filter((name) => !passing(name) && fs.statSync(path.join(at, name)).isFile()).map((name) => [path.basename(name), fs.readFileSync(path.join(at, name), "utf8")]));
      assert.deepEqual([fs.readdirSync(other), now(other)], [there || made ? ["reports"] : [], there ? mine : {}], `${label}: ${said}`);
      const left = fs.existsSync(path.join(aside, "reports")) ? fs.readdirSync(path.join(aside, "reports")) : [];
      assert.deepEqual(left.filter((name) => name.startsWith(".") && !passing(name)), [], `${label}: ${said}`);
      if (said !== null) assert.equal(said, "Cannot write the check to reports: the folder reframekit runs in was moved or removed, or another came in its place, while the run worked", label);
      else assert.deepEqual(left.sort(), ["CHECK.md", "check.json"], label);
    }
  }
});

// The folder above can be one another run made for its own, failed in and took
// away again. A run makes it anew, and a check refused.
test("a check makes the folder above its reports anew where that went while it measured, and says so where something took the place of its own", async () => {
  const { checkFormats } = require("../skills/reframekit/scripts/lib/check");
  const top = outDir("check-above");
  const [above, out] = [path.join(top, "new"), path.join(top, "new", "reports")];
  fs.mkdirSync(above, { recursive: true });
  const checked = checkFormats(fixture("twoShots"), { out, version: "0" });
  fs.rmdirSync(above);
  await checked;
  assert.deepEqual(fs.readdirSync(out).sort(), ["CHECK.md", "check.json"]);
  // A folder that is back under its name by the time the refusal is written is
  // no reason the way there gives: of each look at the check's own folder, one
  // finds another there.
  const { lstatSync } = fs;
  const said = new Set();
  for (let n = 1; n < 40; n++) {
    let looks = 0;
    fs.lstatSync = (at, ...rest) => {
      const s = lstatSync(at, ...rest);
      return at === out && s && typeof s.ino === "bigint" && ++looks === n ? Object.assign(s, { ino: s.ino + 1n }) : s;
    };
    try {
      await checkFormats(fixture("twoShots"), { out, version: "0" });
    } catch (err) {
      said.add(err.message);
    } finally {
      fs.lstatSync = lstatSync;
    }
    if (looks < n) break;
  }
  assert.deepEqual([...said], [`Cannot write the check to ${out}: something else took the place of ${out}`]);
  // One the check made itself, moved away as it writes there: the way to it
  // is as it was, and the reports go nowhere. Windows moves no folder while a
  // file in it is open.
  if (process.platform === "win32") return;
  const own = path.join(top, "own");
  const { openSync } = fs;
  fs.openSync = (at, flags, ...rest) => {
    const fd = openSync(at, flags, ...rest);
    if (flags === "wx" && fs.existsSync(own)) fs.renameSync(own, `${own}-moved`);
    return fd;
  };
  try {
    await assert.rejects(checkFormats(fixture("twoShots"), { out: own, version: "0" }), { message: `Cannot write the check to ${own}: it was moved or removed while the run worked` });
  } finally {
    fs.openSync = openSync;
  }
  assert.equal(fs.existsSync(own), false);
  // Only Linux reaches a folder that has lost its name: elsewhere the hidden
  // file under way, still empty, stays in it.
  const under = process.platform === "linux" ? /^$/ : /^\.CHECK\.md-[0-9a-f]{8}$/;
  assert.deepEqual(fs.readdirSync(`${own}-moved`).filter((name) => !under.test(name)), []);
});

test("a check writes its reports into a folder that takes files and gives its user no look at what it holds, as one others drop files in", { skip: process.platform === "win32" || process.getuid() === 0 }, () => {
  const top = outDir("check-drop");
  const drop = path.join(top, "drop");
  fs.mkdirSync(drop, { recursive: true });
  fs.chmodSync(drop, 0o333);
  const r = cli(["check", fixture("twoShots"), "--out", drop]);
  fs.chmodSync(drop, 0o755);
  assert.doesNotMatch(r.stderr, /Cannot/);
  assert.deepEqual(fs.readdirSync(drop).sort(), ["CHECK.md", "check.json"]);
});

test("a report the system refuses to put in place is told by the folder's name, and what was written of it is gone", async () => {
  const { checkFormats } = require("../skills/reframekit/scripts/lib/check");
  const out = path.join(outDir("check-refused"), "reports");
  const { renameSync } = fs;
  fs.renameSync = (from, to) => {
    throw Object.assign(new Error(`EIO: i/o error, rename '${from}' -> '${to}'`), { code: "EIO" });
  };
  try {
    await assert.rejects(checkFormats(fixture("twoShots"), { out, version: "0" }), (err) => {
      assert.equal(err.message.replace(/-[0-9a-f]{8}'/, "-0'"), `EIO: i/o error, rename '${path.join(out, ".CHECK.md-0")}' -> '${path.join(out, "CHECK.md")}'`);
      return true;
    });
  } finally {
    fs.renameSync = renameSync;
  }
  assert.equal(fs.existsSync(path.dirname(out)), false);
});
