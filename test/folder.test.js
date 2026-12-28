"use strict";

// The output folder: a run replaces only files reframekit wrote there, at
// the size it wrote them; a crop.json copied elsewhere claims nothing; a
// crop.json edited by hand is never planned over, and rendering it for
// fewer places keeps the other shapes' windows; two videos of one name get
// two folders; a plan leaves rendered files where they are; a failed,
// stopped or killed run leaves nothing behind; the folder can sit where
// its parent takes no files; and the odd names: a colon, letters stored
// decomposed, a very long name.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { spawn, spawnSync } = require("node:child_process");
const { fixture, ffmpeg, keepsCase, cli, outDir, dir, CLI } = require("./helpers");
const { slug } = require("../skills/reframekit/scripts/lib/folder");

const hashes = (folder) => Object.fromEntries(fs.readdirSync(folder).sort().map((n) => [n, require("node:crypto").createHash("sha256").update(fs.readFileSync(path.join(folder, n))).digest("hex")]));
const hidden = (folder) => fs.readdirSync(folder).filter((n) => n.startsWith(".reframekit-"));

// A process that runs a script named reframekit.js, made in `folder`,
// until it is killed, and, given a hidden folder `stage`, holds it open as
// a run holds its own (folder.js openStage()). Resolves once the process
// holds it, with the child.
function runGoingOn(folder, stage = null) {
  fs.mkdirSync(folder, { recursive: true });
  const script = path.join(folder, "reframekit.js");
  fs.writeFileSync(script, `${stage ? `require("node:fs").openSync(${JSON.stringify(stage)}, "r");\n` : ""}process.stdout.write("held\\n");\nsetInterval(() => {}, 1000);\n`);
  const child = spawn(process.execPath, [script], { stdio: ["ignore", "pipe", "ignore"] });
  return new Promise((resolve, reject) => {
    child.stdout.once("data", () => resolve(child));
    child.once("error", reject);
  });
}

test("someone's files, with a crop.json copied in among them, are never taken for a run", () => {
  const plan = outDir("copied-plan");
  assert.equal(cli([fixture("twoShots"), "--for", "360x640", "--plan", "--out", plan]).status, 0);
  const proj = outDir("proj");
  fs.mkdirSync(proj, { recursive: true });
  fs.copyFileSync(fixture("twoShots"), path.join(proj, "film.mp4"));
  fs.copyFileSync(fixture("twoShots"), path.join(proj, "youtube.mp4"));
  fs.writeFileSync(path.join(proj, "CHECK.md"), "# My release checklist\n");
  fs.writeFileSync(path.join(proj, "sheet.png"), "my storyboard");
  fs.copyFileSync(path.join(plan, "crop.json"), path.join(proj, "crop.json"));
  const before = hashes(proj);
  const r = cli([path.join(proj, "film.mp4"), "--crop", path.join(proj, "crop.json"), "--for", "360x640", "--out", proj]);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /is not empty and holds no earlier reframekit run/);
  assert.deepEqual(hashes(proj), before);
  assert.deepEqual(hidden(proj), []);
});

test("a file of a run that someone changed is theirs, and a run that would replace it is refused", () => {
  const out = outDir("changed");
  assert.equal(cli([fixture("twoShots"), "--for", "360x640,480x480", "--out", out]).status, 0);
  fs.appendFileSync(path.join(out, "480x480.mp4"), "edited");
  const mine = fs.readFileSync(path.join(out, "480x480.mp4"));
  const r = cli([fixture("twoShots"), "--for", "480x480", "--out", out]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /480x480\.mp4 in .* is not a file reframekit wrote/);
  // The other place can be made again; the changed file stays as it is.
  const again = cli([fixture("twoShots"), "--for", "360x640", "--out", out, "--json"]);
  assert.equal(again.status, 0, again.stderr);
  assert.ok(fs.readFileSync(path.join(out, "480x480.mp4")).equals(mine));
  assert.deepEqual(JSON.parse(again.stdout).files.map((f) => f.file), ["360x640.mp4"]);
});

test("a crop.json edited by hand is rendered with --crop and never planned over; rendered for fewer places, it keeps the other shapes' windows", () => {
  const out = outDir("edited");
  assert.equal(cli([fixture("twoShots"), "--for", "360x640,480x480", "--plan", "--out", out]).status, 0);
  const file = path.join(out, "crop.json");
  const crop = JSON.parse(fs.readFileSync(file, "utf8"));
  crop.shots[0].windows["1:1"] = { mode: "follow", w: 360, h: 360, path: [[0, 0, 0]], why: "EDITED BY HAND" };
  crop.shots[1].windows["9:16"].path = [[2, 0, 0]];
  fs.writeFileSync(file, JSON.stringify(crop, null, 2));
  const replan = cli([fixture("twoShots"), "--for", "360x640", "--plan", "--out", out]);
  assert.equal(replan.status, 1);
  assert.match(replan.stderr, /crop\.json was edited by hand, and this run would plan over it.*--crop/);
  const run = cli([fixture("twoShots"), "--crop", file, "--for", "360x640", "--out", out]);
  assert.equal(run.status, 0, run.stderr);
  const after = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.deepEqual(Object.keys(after.shapes).sort(), ["1:1", "9:16"]);
  assert.equal(after.shots[0].windows["1:1"].why, "EDITED BY HAND");
  assert.deepEqual(after.shots[1].windows["9:16"].path, [[2, 0, 0]]);
  // Rendered as it is, the 1:1 windows render too.
  const both = cli([fixture("twoShots"), "--crop", file, "--for", "480x480", "--out", out, "--json"]);
  assert.equal(both.status, 0, both.stderr);
  assert.deepEqual(JSON.parse(both.stdout).files.map((f) => [f.file, Boolean(f.earlier)]), [["480x480.mp4", false], ["360x640.mp4", true]]);
});

test("a file named like one the run writes in other letters is someone's, and stops the run before any work", () => {
  const out = outDir("letters");
  assert.equal(cli([fixture("twoShots"), "--for", "360x640", "--plan", "--out", out]).status, 0);
  fs.writeFileSync(path.join(out, "formats.md"), "# My notes on the formats\n");
  const before = hashes(out);
  const r = cli([fixture("twoShots"), "--for", "360x640", "--plan", "--out", out]);
  assert.equal(r.status, 1, r.stdout);
  // A disk that ignores letter case has written over the run's own file.
  if (keepsCase) assert.match(r.stderr, /formats\.md in .* is not a file reframekit wrote, and a run there would replace it: it writes FORMATS\.md, which a disk that ignores letter case takes for formats\.md/);
  else assert.match(r.stderr, /FORMATS\.md in .* is not a file reframekit wrote, and a run there would replace it\. Move it/);
  assert.doesNotMatch(r.stderr, /Reading/);
  assert.deepEqual(hashes(out), before);
});

test("a file in other letters that turns up while the run goes on stops the move, and the folder stays as it was", { skip: keepsCase ? false : "this disk ignores letter case" }, () => {
  const { openStage, finishStage } = require("../skills/reframekit/scripts/lib/folder");
  const out = outDir("late-letters");
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, "square.mp4"), "earlier");
  const stage = openStage(out);
  fs.writeFileSync(path.join(stage.stage, "square.mp4"), "new");
  fs.writeFileSync(path.join(out, "Square.mp4"), "mine");
  assert.throws(() => finishStage(stage), /Square\.mp4 is there, which a disk that ignores letter case takes for square\.mp4\)\. The folder is as it was; the finished files are in /);
  assert.equal(fs.readFileSync(path.join(out, "square.mp4"), "utf8"), "earlier");
  assert.equal(fs.readFileSync(path.join(out, "Square.mp4"), "utf8"), "mine");
  assert.equal(fs.readFileSync(path.join(stage.stage, "square.mp4"), "utf8"), "new");
  fs.rmSync(stage.stage, { recursive: true, force: true });
});

// Whether this machine can mount a disk that ignores letter case for a
// test: a tmpfs with casefold (Linux 6.13 or newer) in a user namespace.
function casefoldDisk() {
  if (process.platform !== "linux") return false;
  const at = outDir("casefold-probe");
  fs.mkdirSync(at, { recursive: true });
  return spawnSync("unshare", ["-rm", "sh", "-c", 'mount -t tmpfs -o casefold none "$1" && mkdir "$1/p" && chattr +F "$1/p" && : > "$1/p/A" && test -e "$1/p/a"', "sh", at], { timeout: 20_000 }).status === 0;
}

test("on a disk that ignores letter case, the run never writes over someone's Square.mp4, and its dry run says it would stop there", (t) => {
  if (!casefoldDisk()) {
    t.skip("no disk that ignores letter case can be mounted here");
    return;
  }
  const mnt = outDir("casefold");
  fs.mkdirSync(mnt, { recursive: true });
  // In a namespace of its own: a run, then someone's Square.mp4 in its
  // folder, then a run for square. The disk goes with the namespace.
  const script = [
    'mount -t tmpfs -o casefold none "$1" && mkdir "$1/p" && chattr +F "$1/p" || exit 9',
    '"$2" "$3" "$4" --for 64x64 --out "$1/p/out" > /dev/null 2>&1 || exit 8',
    'printf mine > "$1/p/out/Square.mp4"',
    '"$2" "$3" "$4" --for square --out "$1/p/out" --dry-run > "$1/dry" 2>&1',
    '"$2" "$3" "$4" --for square --out "$1/p/out" > "$1/said" 2>&1',
    'echo "exit $?"',
    'ls "$1/p/out"',
    'cat "$1/p/out/Square.mp4"; echo',
    'cat "$1/said"',
    'cat "$1/dry"',
  ].join("\n");
  const r = spawnSync("unshare", ["-rm", "sh", "-c", script, "sh", mnt, process.execPath, CLI, fixture("twoShots")], { encoding: "utf8", timeout: 600_000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const lines = r.stdout.split("\n");
  assert.equal(lines[0], "exit 1", r.stdout);
  assert.ok(lines.includes("Square.mp4") && !lines.includes("square.mp4"), r.stdout);
  assert.ok(lines.includes("mine"), r.stdout);
  assert.match(r.stdout, /Square\.mp4 in .* is not a file reframekit wrote, and a run there would replace it: it writes square\.mp4/);
  assert.match(r.stdout, /The run would stop: Square\.mp4 in .* is not a file reframekit wrote, and a run there would replace it: it writes square\.mp4/);
});

test("windows edited by hand stay protected after a --crop render, and a run that would replace them with another crop.json says so", () => {
  const out = outDir("edited-render");
  assert.equal(cli([fixture("twoShots"), "--for", "360x640", "--plan", "--out", out]).status, 0);
  const file = path.join(out, "crop.json");
  const crop = JSON.parse(fs.readFileSync(file, "utf8"));
  crop.shots[0].windows["9:16"] = { mode: "follow", w: 202, h: 360, path: [[0, 0, 0]], why: "EDITED BY HAND" };
  fs.writeFileSync(file, JSON.stringify(crop, null, 2));
  const render = cli([fixture("twoShots"), "--crop", file, "--for", "360x640", "--out", out]);
  assert.equal(render.status, 0, render.stderr);
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).edited, true);
  // A later run without --crop, to change the loudness, would plan again.
  const again = cli([fixture("twoShots"), "--for", "360x640", "--lufs", "-16", "--out", out]);
  assert.equal(again.status, 1, again.stdout);
  assert.match(again.stderr, /crop\.json was edited by hand, and this run would plan over it\. Render it by giving it with --crop,/);
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).shots[0].windows["9:16"].why, "EDITED BY HAND");
  // Another folder's crop.json would replace the hand-set windows.
  const other = outDir("edited-other");
  assert.equal(cli([fixture("twoShots"), "--for", "360x640", "--plan", "--out", other]).status, 0);
  const replace = cli([fixture("twoShots"), "--crop", path.join(other, "crop.json"), "--for", "360x640", "--plan", "--out", out]);
  assert.equal(replace.status, 1);
  assert.match(replace.stderr, /crop\.json was edited by hand, and this run would replace it with the windows of .*edited-other[\\/]crop\.json\. Render it by giving it with --crop instead/);
  // An unedited crop.json rendered with --crop is not marked.
  assert.equal(cli([fixture("twoShots"), "--crop", path.join(other, "crop.json"), "--for", "360x640", "--plan", "--out", other]).status, 0);
  assert.equal(JSON.parse(fs.readFileSync(path.join(other, "crop.json"), "utf8")).edited, undefined);
});

test("the refusal of a run over a crop.json edited by hand names it as the folder was given, and says in words to render it by giving it with --crop, naming no path for a shell to read", { skip: process.platform === "win32" }, () => {
  const start = outDir("edited-from-start");
  fs.mkdirSync(start, { recursive: true });
  // The folder given whole, as makersmcp gives it, with a space in its
  // name.
  const out = path.join(start, "my out");
  assert.equal(cli([fixture("twoShots"), "--for", "360x640", "--plan", "--out", out], { cwd: start }).status, 0);
  const file = path.join(out, "crop.json");
  const crop = JSON.parse(fs.readFileSync(file, "utf8"));
  crop.shots[0].windows["9:16"].path = [[0, 0, 0]];
  fs.writeFileSync(file, JSON.stringify(crop, null, 2));
  const said = `${file} was edited by hand, and this run would plan over it. Render it by giving it with --crop, or move it out of ${out} to plan again.`;
  const replan = cli([fixture("twoShots"), "--for", "360x640", "--plan", "--out", out], { cwd: start });
  assert.equal(replan.status, 1);
  assert.equal(replan.stderr.trim().split("\n").pop(), `reframekit: ${said}`);
  // The dry run says the same, and so does a run given another crop.json.
  const dry = cli([fixture("twoShots"), "--for", "360x640", "--plan", "--out", out, "--dry-run", "--json"], { cwd: start });
  assert.equal(JSON.parse(dry.stdout).refused, said);
  const other = path.join(start, "other");
  assert.equal(cli([fixture("twoShots"), "--for", "360x640", "--plan", "--out", other], { cwd: start }).status, 0);
  const replace = cli([fixture("twoShots"), "--crop", path.join(other, "crop.json"), "--for", "360x640", "--plan", "--out", out], { cwd: start });
  assert.equal(replace.status, 1);
  assert.equal(replace.stderr.trim().split("\n").pop(), `reframekit: ${file} was edited by hand, and this run would replace it with the windows of ${path.join(other, "crop.json")}. Render it by giving it with --crop instead, or move it out of ${out} first.`);
  // Given as a path from that folder, it is named so.
  const plain = cli([fixture("twoShots"), "--for", "360x640", "--plan", "--out", "my out"], { cwd: start });
  assert.equal(plain.stderr.trim().split("\n").pop(), "reframekit: my out/crop.json was edited by hand, and this run would plan over it. Render it by giving it with --crop, or move it out of my out to plan again.");
});

test("a place of another shape added to an edited crop.json with --crop gets windows planned for its shots, and the hand-set ones stay", () => {
  const out = outDir("add-shape");
  assert.equal(cli([fixture("twoShots"), "--for", "360x640", "--plan", "--out", out]).status, 0);
  const file = path.join(out, "crop.json");
  const crop = JSON.parse(fs.readFileSync(file, "utf8"));
  crop.shots[1].windows["9:16"].path = [[2, 0, 0]];
  fs.writeFileSync(file, JSON.stringify(crop, null, 2));
  // A plan without --crop is refused, so the shape is added with it.
  assert.match(cli([fixture("twoShots"), "--for", "360x640,480x480", "--plan", "--out", out]).stderr, /was edited by hand/);
  const plan = cli([fixture("twoShots"), "--crop", file, "--for", "360x640,480x480", "--plan", "--out", out]);
  assert.equal(plan.status, 0, plan.stderr);
  assert.match(plan.stdout, /Note: crop\.json had no 1:1 windows, so this run planned them for its shots; look at them on the sheet before the files go out\./);
  const after = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.deepEqual(after.shots[1].windows["9:16"].path, [[2, 0, 0]]);
  assert.ok(after.shots.every((s) => s.windows["1:1"] && s.windows["1:1"].path), JSON.stringify(after.shots.map((s) => s.windows)));
  assert.equal(after.edited, true);
  // The same windows a plan of that shape alone makes for those shots.
  const fresh = outDir("add-shape-fresh");
  assert.equal(cli([fixture("twoShots"), "--for", "480x480", "--plan", "--out", fresh]).status, 0);
  const plain = JSON.parse(fs.readFileSync(path.join(fresh, "crop.json"), "utf8"));
  assert.deepEqual(after.shots.map((s) => s.windows["1:1"]), plain.shots.map((s) => s.windows["1:1"]));
  const render = cli([fixture("twoShots"), "--crop", file, "--for", "360x640,480x480", "--out", out, "--json"]);
  assert.equal(render.status, 0, render.stderr);
  assert.deepEqual(JSON.parse(render.stdout).files.map((f) => f.file), ["360x640.mp4", "480x480.mp4"]);
  // A shape that some shots have and others lack is still refused.
  const partial = JSON.parse(fs.readFileSync(file, "utf8"));
  delete partial.shots[1].windows["1:1"];
  fs.writeFileSync(file, JSON.stringify(partial, null, 2));
  const refused = cli([fixture("twoShots"), "--crop", file, "--for", "480x480", "--out", out]);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /crop\.json: shot 2 has no 1:1 window, though other shots have one; give it one/);
});

test("a crop.json rendered for fewer places keeps the other shapes' windows as someone left them, without a path or with one a render would refuse", () => {
  const out = outDir("kept-windows");
  assert.equal(cli([fixture("twoShots"), "--for", "360x640,480x480", "--plan", "--out", out]).status, 0);
  const file = path.join(out, "crop.json");
  const crop = JSON.parse(fs.readFileSync(file, "utf8"));
  for (const s of crop.shots) delete s.windows["1:1"].path;
  fs.writeFileSync(file, JSON.stringify(crop, null, 2));
  const plan = cli([fixture("twoShots"), "--crop", file, "--for", "360x640", "--plan", "--out", out]);
  assert.equal(plan.status, 0, plan.stderr);
  assert.match(plan.stdout, /1:1 +shots 1 to 2 still crop/);
  const again = JSON.parse(fs.readFileSync(file, "utf8"));
  again.shots[1].windows["1:1"].path = [["soon", 0, 0]];
  fs.writeFileSync(file, JSON.stringify(again, null, 2));
  const told = cli([fixture("twoShots"), "--crop", file, "--for", "360x640", "--plan", "--out", out]);
  assert.equal(told.status, 0, told.stderr);
  assert.match(told.stdout, /Note: crop\.json's 1:1 windows are kept as they are, though a run that renders them would refuse them: shot 2, 1:1: path point 1 is \[seconds, x, y\]\./);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")).shots[1].windows["1:1"].path, [["soon", 0, 0]]);
});

test("a crop.json given with a shape or a window named like what every object has, toString, constructor or __proto__, renders: such a key names no shape and is left out", () => {
  const out = outDir("odd-keys");
  assert.equal(cli([fixture("twoShots"), "--for", "360x640,480x480", "--plan", "--out", out]).status, 0);
  const text = JSON.stringify(JSON.parse(fs.readFileSync(path.join(out, "crop.json"), "utf8")));
  for (const key of ["toString", "constructor", "__proto__"]) {
    // Written into the JSON text, so that __proto__ is a key of its own.
    const odd = text.replace('"shapes":{', `"shapes":{"${key}":{"places":["myspace"],"width":100,"height":100},`).replace(/"windows":\{/g, `"windows":{"${key}":{"mode":"pad"},`);
    assert.ok(odd.includes(`"${key}":{"places"`) && odd.includes(`"${key}":{"mode"`));
    const file = path.join(dir, `crop-${key}.json`);
    fs.writeFileSync(file, odd);
    const r = cli([fixture("twoShots"), "--crop", file, "--for", "360x640", "--plan", "--out", outDir(`odd-keys-${key}`), "--json"]);
    assert.equal(r.status, 0, `${key}: ${r.stderr}`);
    const written = JSON.parse(r.stdout);
    assert.deepEqual(Object.keys(written.shapes).sort(), ["1:1", "9:16"], key);
    assert.ok(written.shots.every((s) => !Object.hasOwn(s.windows, key) && s.windows["1:1"]), key);
  }
});

test("two videos of one name get two folders; with --out, a folder of the other's run is refused", () => {
  const here = outDir("same-name");
  fs.mkdirSync(here, { recursive: true });
  fs.copyFileSync(fixture("twoShots"), path.join(here, "clip.mp4"));
  ffmpeg(["-i", fixture("twoShots"), "-c", "copy", path.join(here, "clip.mov")]);
  assert.equal(cli(["clip.mp4", "--for", "360x640", "--plan"], { cwd: here }).status, 0);
  const second = cli(["clip.mov", "--for", "360x640", "--plan"], { cwd: here });
  assert.equal(second.status, 0, second.stderr);
  assert.match(second.stdout, /in reframekit-clip-2/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(here, "reframekit-clip", "crop.json"), "utf8")).video, "clip.mp4");
  assert.equal(JSON.parse(fs.readFileSync(path.join(here, "reframekit-clip-2", "crop.json"), "utf8")).video, "clip.mov");
  const forced = cli(["clip.mov", "--for", "360x640", "--plan", "--out", "reframekit-clip"], { cwd: here });
  assert.equal(forced.status, 1);
  assert.match(forced.stderr, /holds a run for clip\.mp4, not for clip\.mov/);
});

test("two films of one name from two folders, as launch-film names every film, get two folders; with --out, the other's folder is refused", () => {
  const here = outDir("two-films");
  for (const sub of ["acme", "beta"]) fs.mkdirSync(path.join(here, sub), { recursive: true });
  fs.copyFileSync(fixture("twoShots"), path.join(here, "acme", "film.mp4"));
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=320x180:r=30:d=3", "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", path.join(here, "beta", "film.mp4")]);
  assert.equal(cli(["acme/film.mp4", "--for", "360x640", "--plan"], { cwd: here }).status, 0);
  const first = hashes(path.join(here, "reframekit-film"));
  const second = cli(["beta/film.mp4", "--for", "360x640", "--plan"], { cwd: here });
  assert.equal(second.status, 0, second.stderr);
  assert.match(second.stdout, /in reframekit-film-2/);
  assert.deepEqual(hashes(path.join(here, "reframekit-film")), first);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(here, "reframekit-film-2", "crop.json"), "utf8")).source.file, "../beta/film.mp4");
  // Each film finds its own folder again.
  assert.match(cli(["acme/film.mp4", "--for", "360x640", "--plan"], { cwd: here }).stdout, /in reframekit-film\n/);
  const forced = cli(["beta/film.mp4", "--for", "360x640", "--plan", "--out", "reframekit-film"], { cwd: here });
  assert.equal(forced.status, 1);
  assert.match(forced.stderr, /reframekit-film holds a run for acme[\\/]film\.mp4, not for beta[\\/]film\.mp4/);
});

test("a refusal names the other film from the start folder also where the system gives that folder by another name than its real one, as Windows does of one entered by a short name or through a link", { skip: process.platform === "win32" ? "making links takes rights there; the tests above run by a short name" : false }, () => {
  const here = outDir("start-real");
  for (const sub of ["acme", "beta"]) {
    fs.mkdirSync(path.join(here, sub), { recursive: true });
    fs.copyFileSync(fixture("twoShots"), path.join(here, sub, "film.mp4"));
  }
  assert.equal(cli(["acme/film.mp4", "--for", "360x640", "--plan"], { cwd: here }).status, 0);
  const by = outDir("start-by-link");
  fs.symlinkSync(here, by);
  const preload = outDir("start-by-link.js");
  fs.writeFileSync(preload, `process.cwd = () => ${JSON.stringify(by)};\n`);
  const byLink = (...args) => spawnSync(process.execPath, ["--require", preload, CLI, ...args], { cwd: here, encoding: "utf8" });
  const run = byLink("beta/film.mp4", "--for", "360x640", "--plan", "--out", "reframekit-film");
  assert.equal(run.status, 1, run.stdout);
  assert.match(run.stderr, /^reframekit: reframekit-film holds a run for acme\/film\.mp4, not for beta\/film\.mp4\. Pick another folder with --out\.$/m);
  assert.equal(cli(["check", "acme/film.mp4", "--for", "youtube", "--out", "checks"], { cwd: here }).status, 0);
  const check = byLink("check", "beta/film.mp4", "--for", "youtube", "--out", "checks");
  assert.equal(check.status, 1, check.stdout);
  assert.match(check.stderr, /^reframekit: checks holds the check of acme\/film\.mp4, not of beta\/film\.mp4\. Give --out another folder\.$/m);
});

test("the earlier run or check a folder holds is named in a refusal cut as a value of the parameters is cut, so a crop.json or a check.json written by hand that names a file of 100 KB gives a refusal of a few hundred bytes, on stderr and as JSON, where it gave one of 100 KB", () => {
  const here = outDir("long-names");
  fs.mkdirSync(here, { recursive: true });
  fs.copyFileSync(fixture("twoShots"), path.join(here, "film.mp4"));
  assert.equal(cli(["film.mp4", "--for", "360x640", "--plan", "--out", "plan"], { cwd: here }).status, 0);
  const crop = path.join(here, "plan", "crop.json");
  const raw = JSON.parse(fs.readFileSync(crop, "utf8"));
  raw.source.file = `${"x".repeat(100000)}.mp4`;
  fs.writeFileSync(crop, JSON.stringify(raw, null, 2));
  fs.mkdirSync(path.join(here, "checks"));
  fs.writeFileSync(path.join(here, "checks", "check.json"), JSON.stringify({ reframekit: "0.2.0", checked: `../${"y".repeat(100000)}.mp4` }));
  for (const [args, said] of [
    [["film.mp4", "--for", "360x640", "--plan", "--out", "plan"], `plan holds a run for ${path.join("plan", "x".repeat(95))}..., not for film.mp4. Pick another folder with --out.`],
    [["check", "film.mp4", "--for", "youtube", "--out", "checks"], `checks holds the check of ${"y".repeat(100)}..., not of film.mp4. Give --out another folder.`],
  ]) {
    for (const json of [[], ["--json"]]) {
      const r = cli([...args, ...json], { cwd: here });
      assert.equal(r.status, 1, r.stderr.slice(0, 300));
      assert.ok(r.stderr.endsWith(`reframekit: ${said}\n`), r.stderr.slice(-400));
      assert.ok(r.stderr.length < 1000, `${r.stderr.length} bytes`);
      assert.equal(r.stdout, json.length ? `${JSON.stringify({ ok: false, error: said })}\n` : "");
    }
  }
});

test("two videos that a refusal tells apart are named by their whole paths where their names read the same: a video moved, with a link left in its place, two in folders whose long names start alike, and one that an old check.json gives by its name alone", { skip: process.platform === "win32" ? "making a link takes more rights on Windows" : false }, () => {
  const here = fs.realpathSync(fs.mkdtempSync(path.join(dir, "same-names-")));
  const long = "x".repeat(110);
  for (const sub of ["kept", path.join(long, "a"), path.join(long, "b")]) fs.mkdirSync(path.join(here, sub), { recursive: true });
  for (const at of ["film.mp4", path.join(long, "a", "film.mp4"), path.join(long, "b", "film.mp4")]) fs.copyFileSync(fixture("twoShots"), path.join(here, at));
  const plan = (video, out) => cli([video, "--for", "360x640", "--plan", "--out", out], { cwd: here });
  const check = (video, out) => cli(["check", video, "--for", "youtube", "--out", out], { cwd: here });
  const refused = (r, said) => assert.deepEqual([r.status, r.stderr], [1, `reframekit: ${said}\n`]);
  for (const [run, video, out] of [[plan, "film.mp4", "plan"], [check, "film.mp4", "checks"], [plan, `${long}/a/film.mp4`, "long-plan"], [check, `${long}/a/film.mp4`, "long-checks"]]) {
    const r = run(video, out);
    assert.equal(r.status, 0, r.stderr);
  }
  fs.renameSync(path.join(here, "film.mp4"), path.join(here, "kept", "film.mp4"));
  fs.symlinkSync("kept/film.mp4", path.join(here, "film.mp4"));
  refused(plan("film.mp4", "plan"), `plan holds a run for ${here}/film.mp4, not for ${here}/kept/film.mp4. Pick another folder with --out.`);
  refused(check("film.mp4", "checks"), `checks holds the check of ${here}/film.mp4, not of ${here}/kept/film.mp4. Give --out another folder.`);
  refused(plan(`${long}/b/film.mp4`, "long-plan"), `long-plan holds a run for ${here}/${long}/a/film.mp4, not for ${here}/${long}/b/film.mp4. Pick another folder with --out.`);
  refused(check(`${long}/b/film.mp4`, "long-checks"), `long-checks holds the check of ${here}/${long}/a/film.mp4, not of ${here}/${long}/b/film.mp4. Give --out another folder.`);
  // Named as they are where the names tell them apart, a link or not.
  refused(plan("kept/film.mp4", "plan"), "plan holds a run for film.mp4, not for kept/film.mp4. Pick another folder with --out.");
  fs.mkdirSync(path.join(here, "old"));
  fs.writeFileSync(path.join(here, "old", "check.json"), JSON.stringify({ reframekit: "0.1.0", results: [{ file: "film.mp4" }, { file: "other.mp4" }] }));
  refused(check("film.mp4", "old"), `old holds the check of film.mp4, not of ${here}/kept/film.mp4. Give --out another folder.`);
});

test("a video made again in its place keeps its folder, and the files made before it changed are said to be so", () => {
  const here = outDir("remade");
  fs.mkdirSync(here, { recursive: true });
  fs.copyFileSync(fixture("twoShots"), path.join(here, "film.mp4"));
  assert.equal(cli(["film.mp4", "--for", "64x64,96x64"], { cwd: here }).status, 0);
  // The film made again: another cut, so another size.
  ffmpeg(["-i", fixture("twoShots"), "-t", "3", "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-y", path.join(here, "film.mp4")]);
  const again = cli(["film.mp4", "--for", "96x64"], { cwd: here });
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /into reframekit-film\n/);
  assert.match(again.stdout, /64x64\.mp4 +kept from an earlier run, made before film\.mp4 changed/);
  const md = fs.readFileSync(path.join(here, "reframekit-film", "FORMATS.md"), "utf8");
  assert.match(md, /64x64\.mp4 was made before film\.mp4 changed, so it shows the video as it was then/);
  // A plan says so too.
  const plan = cli(["film.mp4", "--for", "96x64", "--plan"], { cwd: here });
  assert.match(plan.stdout, /Kept from an earlier render in the folder: 64x64-cover\.jpg, 64x64\.mp4, 96x64-cover\.jpg, 96x64\.mp4\n  Made before film\.mp4 changed: 64x64-cover\.jpg, 64x64\.mp4\n/);
  assert.match(fs.readFileSync(path.join(here, "reframekit-film", "FORMATS.md"), "utf8"), /64x64-cover\.jpg and 64x64\.mp4 were made before film\.mp4 changed\./);
  // Made again for its place, it is this film's.
  const third = cli(["film.mp4", "--for", "64x64"], { cwd: here });
  assert.match(third.stdout, /96x64\.mp4 +kept from an earlier run\n/);
});

test("a plan into a folder of rendered files leaves them there and says so", () => {
  const out = outDir("plan-after");
  assert.equal(cli([fixture("twoShots"), "--for", "360x640", "--out", out]).status, 0);
  const mp4 = fs.readFileSync(path.join(out, "360x640.mp4"));
  const plan = cli([fixture("twoShots"), "--for", "360x640", "--plan", "--out", out, "--json"]);
  assert.equal(plan.status, 0, plan.stderr);
  assert.ok(fs.readFileSync(path.join(out, "360x640.mp4")).equals(mp4));
  assert.ok(fs.existsSync(path.join(out, "formats.json")));
  assert.ok("360x640.mp4" in JSON.parse(plan.stdout).written);
  assert.match(fs.readFileSync(path.join(out, "FORMATS.md"), "utf8"), /The files of an earlier render are still in this folder \(360x640-cover\.jpg and 360x640\.mp4\)/);
});

test("an output folder under a folder that takes no new files is written all the same", { skip: !process.getuid || process.getuid() === 0 }, () => {
  const parent = outDir("ro-parent");
  const out = path.join(parent, "out");
  fs.mkdirSync(out, { recursive: true });
  fs.chmodSync(parent, 0o555);
  try {
    const r = cli([fixture("twoShots"), "--for", "360x640", "--plan", "--out", out]);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(fs.readdirSync(out).sort(), ["FORMATS.md", "crop.json", "look-2.png", "look.png", "sheet.png"]);
    const refused = cli([fixture("twoShots"), "--for", "360x640", "--plan", "--out", path.join(parent, "new")]);
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /Cannot write to .*new: permission denied/);
  } finally {
    fs.chmodSync(parent, 0o755);
  }
});

test("a new output folder is made as mkdir makes any folder, so the umask and a default ACL decide who else may open it", { skip: process.platform === "win32" }, (t) => {
  const parent = outDir("modes");
  fs.mkdirSync(parent, { recursive: true });
  const run = (umask, out) => spawnSync("sh", ["-c", `umask ${umask} && exec "$0" "$@"`, process.execPath, CLI, fixture("twoShots"), "--for", "360x640", "--plan", "--out", out], { encoding: "utf8", timeout: 600_000 });
  const plain = path.join(parent, "plain");
  const r = run("022", plain);
  assert.equal(r.status, 0, r.stderr);
  assert.equal((fs.statSync(plain).mode & 0o777).toString(8), "755");
  // A default ACL that gives another user every folder made in it, as the
  // hosted service gives its worker the jobs' folders: under umask 077 the
  // ACL's mask, the group bits of the mode, still lets that user in.
  const shared = path.join(parent, "shared");
  fs.mkdirSync(shared);
  if (spawnSync("setfacl", ["-m", "d:u:nobody:rwx,d:o::---", shared]).status !== 0) {
    t.skip("this disk or machine has no ACLs");
    return;
  }
  const out = path.join(shared, "out");
  const acl = run("077", out);
  assert.equal(acl.status, 0, acl.stderr);
  assert.equal((fs.statSync(out).mode & 0o070).toString(8), "70");
});

test("an --out name too long for the disk is told before any work, a dry run too, and no folder above it is made", () => {
  const above = outDir("long-out");
  for (const extra of [[], ["--dry-run"]]) {
    const r = cli([fixture("twoShots"), "--for", "360x640", "--plan", ...extra, "--out", path.join(above, "x".repeat(300))]);
    assert.equal(r.status, 2, r.stderr);
    assert.equal(r.stderr.split("\n")[0], `reframekit: --out holds a name of 300 characters, longer than the 255 a disk takes in one name: ${"x".repeat(100)}.... Pick another folder with --out.`);
    assert.doesNotMatch(r.stderr, /Reading/);
    assert.ok(!fs.existsSync(above), `${above} is still there`);
  }
});

test("a run that fails half way leaves none of the folders it made, and a hidden folder a killed run left is removed", { skip: process.platform === "win32" ? "Windows runs no script in ffmpeg's place" : false }, () => {
  // A wrapper that fails the second picture encode.
  const bin = outDir("failing-bin");
  fs.mkdirSync(bin, { recursive: true });
  const count = path.join(bin, "count");
  const real = spawnSync("sh", ["-c", "command -v ffmpeg"], { encoding: "utf8" }).stdout.trim();
  fs.writeFileSync(path.join(bin, "ffmpeg"), `#!/bin/sh\ncase " $* " in *" -progress pipe:1 "*) n=$(cat "${count}" 2>/dev/null || echo 0); n=$((n+1)); echo $n > "${count}"; [ $n -ge 2 ] && exit 1;; esac\nexec "${real}" "$@"\n`);
  fs.chmodSync(path.join(bin, "ffmpeg"), 0o755);
  const deep = outDir("deep");
  const out = path.join(deep, "er", "out");
  const dead = spawnSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"], { encoding: "utf8" }).stdout;
  // The hidden folder a killed run left inside its output folder.
  const left = path.join(outDir("leftover"), ".reframekit-AbC123");
  fs.mkdirSync(left, { recursive: true });
  fs.writeFileSync(path.join(left, ".owner"), JSON.stringify({ pid: Number(dead), host: os.hostname(), dir: outDir("leftover") }));
  const env = { ...process.env, FFMPEG_PATH: path.join(bin, "ffmpeg"), FFPROBE_PATH: spawnSync("sh", ["-c", "command -v ffprobe"], { encoding: "utf8" }).stdout.trim() };
  const r = cli([fixture("twoShots"), "--for", "360x640,480x480", "--out", out], { env });
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /Encoding .* failed/);
  assert.ok(!fs.existsSync(deep), `${deep} is still there`);
  const next = cli([fixture("twoShots"), "--for", "360x640", "--plan", "--out", outDir("leftover")]);
  assert.equal(next.status, 0, next.stderr);
  assert.ok(!fs.existsSync(left), "the dead run's hidden folder is gone");
});

test("a run whose terminal closes stops and leaves nothing; one whose reader goes away finishes quietly", { skip: process.platform === "win32" ? "Windows ends a program without a signal it could hear" : false }, async () => {
  const out = outDir("hup");
  const child = spawn(process.execPath, [CLI, fixture("twoShots"), "--for", "1080x1920,1920x1080", "--out", out], { stdio: ["ignore", "ignore", "pipe"] });
  let said = "";
  const signal = await new Promise((resolve) => {
    child.stderr.on("data", (chunk) => {
      said += chunk;
      if (/Encoding/.test(said) && !child.killed) child.kill("SIGHUP");
    });
    child.on("close", (exit, ended) => resolve(ended));
  });
  assert.equal(signal, "SIGHUP", said);
  assert.ok(said.endsWith(`reframekit: stopped by SIGHUP, so ${out} is as it was\n`), said);
  assert.ok(!fs.existsSync(out));
  assert.deepEqual(hidden(dir), []);
  const quiet = outDir("epipe");
  const reader = spawn(process.execPath, [CLI, fixture("twoShots"), "--for", "360x640", "--out", quiet], { stdio: ["ignore", "pipe", "pipe"] });
  const exit = await new Promise((resolve) => {
    reader.stderr.once("data", () => {
      reader.stderr.destroy();
      reader.stdout.destroy();
    });
    reader.on("close", (c) => resolve(c));
  });
  assert.equal(exit, 0);
  assert.ok(fs.existsSync(path.join(quiet, "360x640.mp4")));
});

test("odd names: a colon reads as a file, letters stored decomposed keep their accents, a long name is cut", () => {
  const here = outDir("odd-names");
  fs.mkdirSync(here, { recursive: true });
  fs.copyFileSync(fixture("twoShots"), path.join(here, "take:2.mp4"));
  const r = cli(["take:2.mp4", "--for", "360x640", "--plan"], { cwd: here });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(path.join(here, "reframekit-take-2", "crop.json")));
  const c = cli(["check", "take:2.mp4", "--for", "youtube"], { cwd: here });
  assert.equal(c.status, 0, c.stdout + c.stderr);
  assert.ok(fs.existsSync(path.join(here, "reframekit-check-take-2", "CHECK.md")));
  assert.equal(slug("Ünlü çekim.mp4".normalize("NFD")), "ünlü-çekim");
  const long = slug(`${"映像".repeat(41)}.mp4`);
  assert.ok(Buffer.byteLength(long) <= 80 && long.startsWith("映像"), long);
});

test("a folder on a drive or share that is not there is told, not walked up forever", () => {
  const { checkWritable } = require("../skills/reframekit/scripts/lib/folder");
  // As on Windows, where Z:\\ is its own parent: nothing exists at all.
  const existsSync = fs.existsSync;
  const top = path.parse(process.cwd()).root;
  fs.existsSync = () => false;
  try {
    assert.throws(() => checkWritable(path.resolve("/nowhere/exports/out"), "/nowhere/exports/out"), (err) => err.message.includes(`Cannot write to /nowhere/exports/out: ${top} is not there`));
  } finally {
    fs.existsSync = existsSync;
  }
});

test("an --out that is a link to nothing, or a folder that cannot be listed, is told before any work", { skip: process.platform === "win32" }, () => {
  const base = outDir("odd-out");
  fs.mkdirSync(base, { recursive: true });
  const dangling = path.join(base, "dangling");
  fs.symlinkSync(path.join(base, "nowhere", "out"), dangling);
  const r = cli([fixture("twoShots"), "--for", "360x640", "--plan", "--out", dangling]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /^reframekit: Cannot write to .*dangling: it is a link to .*nowhere\/out, which is not there$/m);
  assert.ok(!fs.existsSync(path.join(base, "nowhere")));
  const check = cli(["check", fixture("twoShots"), "--for", "youtube", "--out", path.join(dangling, "checks")]);
  assert.equal(check.status, 1);
  assert.match(check.stderr, /Cannot write the check to .*checks: .*dangling is a link to .*nowhere\/out, which is not there; give --out a folder that takes files$/m);
  if (process.getuid && process.getuid() === 0) return;
  const unlisted = path.join(base, "unlisted");
  fs.mkdirSync(unlisted);
  fs.chmodSync(unlisted, 0o300);
  try {
    const u = cli([fixture("twoShots"), "--for", "360x640", "--plan", "--out", unlisted]);
    assert.equal(u.status, 1);
    assert.match(u.stderr, /^reframekit: Cannot read .*unlisted: permission denied; pick another folder with --out$/m);
  } finally {
    fs.chmodSync(unlisted, 0o755);
  }
});

test("two files whose ids differ only past 2^53, as NTFS ids do, are two files", () => {
  const { idOf } = require("../skills/reframekit/scripts/lib/folder");
  // NTFS keeps a sequence number in a file id's top 16 bits.
  const ids = { a: (1n << 60n) + 4n, b: (1n << 60n) + 5n };
  const statSync = fs.statSync;
  fs.statSync = (file, options) => {
    const ino = ids[path.basename(file)];
    if (ino === undefined) return statSync(file, options);
    return options && options.bigint ? { dev: 7n, ino } : { dev: 7, ino: Number(ino) };
  };
  try {
    assert.notEqual(idOf("/x/a"), idOf("/x/b"));
  } finally {
    fs.statSync = statSync;
  }
});

// So Node 22.12 to 22.16, 24.0 and 24.1 look at a file on Windows 11: by its own
// name it has no disk, by a link to it it has one.
test("a file reached by a link is the file it leads to on Windows where a look by its own name gives no disk, and another file is not", () => {
  const { idOf } = require("../skills/reframekit/scripts/lib/folder");
  const base = outDir("one-by-link");
  fs.mkdirSync(base, { recursive: true });
  const [own, other, link] = ["square.mp4", "other.mp4", "link.mp4"].map((name) => path.join(base, name));
  for (const file of [own, other]) fs.writeFileSync(file, "x");
  fs.symlinkSync(own, link);
  const { statSync } = fs;
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  fs.statSync = (at, ...rest) => {
    const s = statSync(at, ...rest);
    return s && typeof s.dev === "bigint" && !fs.lstatSync(at).isSymbolicLink() ? Object.assign(s, { dev: 0n }) : s;
  };
  Object.defineProperty(process, "platform", { ...platform, value: "win32" });
  try {
    assert.equal(idOf(link), idOf(own));
    assert.notEqual(idOf(link), idOf(other));
    assert.equal(idOf(path.join(base, "none.mp4")), null);
  } finally {
    fs.statSync = statSync;
    Object.defineProperty(process, "platform", platform);
  }
});

test("a stopped run names its folder and the hidden folder it left from ./ when they are relative, so a folder named like an option, as -x, reads as a path there, and one given from ../ or by its whole path as it was given", () => {
  const { stoppedText } = require("../skills/reframekit/scripts/reframekit");
  const base = outDir("stopped-names");
  const stage = (folder) => path.join(base, folder, ".reframekit-0123abcd");
  assert.deepEqual(stoppedText("SIGTERM", [{ shown: "-x", stage: stage("-x"), gone: true }, { shown: "--out=y", stage: stage("--out=y"), gone: false }, { shown: path.join("..", "-z"), stage: stage("-z"), gone: true }, { shown: path.join(base, "-w"), stage: stage("-w"), gone: true }]), [
    `stopped by SIGTERM, so .${path.sep}-x is as it was`,
    `stopped by SIGTERM, so .${path.sep}--out=y is as it was but for .${path.sep}${path.join("--out=y", ".reframekit-0123abcd")}, which could not be removed and which the next run there removes`,
    `stopped by SIGTERM, so ${path.join("..", "-z")} is as it was`,
    `stopped by SIGTERM, so ${path.join(base, "-w")} is as it was`,
  ]);
});

test("a run stopped by a signal ends by that signal, and leaves no stack trace, when part of its hidden folder cannot be removed, and the program that runs it is told so", { skip: process.platform === "win32" || (process.getuid && process.getuid() === 0) }, () => {
  const base = outDir("held");
  fs.mkdirSync(base, { recursive: true });
  // A folder inside the hidden one that takes no changes stands in for a
  // file another process holds open, as Windows keeps one a killed ffmpeg
  // had open.
  const script = path.join(base, "stopped.js");
  fs.writeFileSync(script, `const fs = require("node:fs");
const path = require("node:path");
const { openStage, guard } = require(${JSON.stringify(require.resolve("../skills/reframekit/scripts/lib/folder"))});
if (process.argv[2] === "told") guard(() => {}, (signal, stopped) => process.stderr.write(JSON.stringify({ signal, stopped })));
const rec = openStage(path.join(${JSON.stringify(base)}, "a", "b", "out"), { shown: "out" });
const held = path.join(rec.work, "held");
fs.mkdirSync(held);
fs.writeFileSync(path.join(held, "tiktok.mp4"), "x");
fs.chmodSync(held, 0o500);
process.stdout.write(held);
process.kill(process.pid, "SIGTERM");
setTimeout(() => {}, 10000);
`);
  const r = spawnSync(process.execPath, [script], { encoding: "utf8", timeout: 60_000 });
  const told = spawnSync(process.execPath, [script, "told"], { encoding: "utf8", timeout: 60_000 });
  try {
    assert.deepEqual([r.status, r.signal], [null, "SIGTERM"], r.stderr);
    assert.equal(r.stderr, "");
    // Told, the program says what stayed.
    assert.equal(told.signal, "SIGTERM", told.stderr);
    const { stopped } = JSON.parse(told.stderr);
    assert.deepEqual(stopped.map((s) => [s.shown, s.gone]), [["out", false]]);
    const { stoppedText } = require("../skills/reframekit/scripts/reframekit");
    assert.deepEqual(stoppedText("SIGTERM", stopped), [`stopped by SIGTERM, so .${path.sep}out is as it was but for .${path.sep}${path.join("out", path.basename(stopped[0].stage))}, which could not be removed and which the next run there removes`]);
    assert.deepEqual(stoppedText("SIGINT", []), ["stopped by SIGINT, so nothing was written"]);
    // What is left keeps its owner file, so the next run there removes it
    // once it can, and a run there meanwhile is not stopped by it.
    const stage = path.dirname(path.dirname(r.stdout));
    assert.ok(fs.existsSync(path.join(stage, ".owner")), fs.readdirSync(stage).join(", "));
    const next = cli([fixture("twoShots"), "--for", "360x640", "--plan", "--out", path.join(base, "a", "b", "out")]);
    assert.equal(next.status, 0, next.stderr);
    fs.chmodSync(r.stdout, 0o755);
    assert.equal(cli([fixture("twoShots"), "--for", "360x640", "--plan", "--out", path.join(base, "a", "b", "out")]).status, 0);
    assert.ok(!fs.existsSync(stage), "the next run removed it");
  } finally {
    for (const left of [r.stdout, told.stdout]) if (left && fs.existsSync(left)) fs.chmodSync(left, 0o755);
    fs.rmSync(path.join(base, "a"), { recursive: true, force: true });
  }
});

// Runs the CLI and calls `change` once it says it is encoding, as a person
// or an agent saving into the folder while a render goes on.
function whileEncoding(args, change, cwd = undefined) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...args], { stdio: ["ignore", "pipe", "pipe"], cwd });
    let said = "";
    let done = false;
    child.stderr.on("data", (chunk) => {
      said += chunk;
      if (!done && /Encoding/.test(said)) {
        done = true;
        change();
      }
    });
    child.stdout.resume();
    child.on("close", (code) => resolve({ code, stderr: said, changed: done }));
  });
}

test("the hidden folder a stopped move keeps is made as mkdir makes any folder, so those a default ACL lets into the output folder can take the finished files from it", { skip: process.platform === "win32" }, async (t) => {
  const parent = outDir("kept-modes");
  fs.mkdirSync(parent, { recursive: true });
  // A plan whose move stops: FORMATS.md saved into its folder while it
  // draws the sheet.
  const stopped = (umask, out) =>
    new Promise((resolve) => {
      const child = spawn("sh", ["-c", `umask ${umask} && exec "$0" "$@"`, process.execPath, CLI, fixture("twoShots"), "--for", "360x640", "--plan", "--out", out], { stdio: ["ignore", "ignore", "pipe"] });
      let said = "";
      let done = false;
      child.stderr.on("data", (chunk) => {
        said += chunk;
        if (!done && /Drawing/.test(said)) {
          done = true;
          fs.writeFileSync(path.join(out, "FORMATS.md"), "mine\n");
        }
      });
      child.on("close", (code) => resolve({ code, said }));
    });
  const keptMode = (out, bits) => {
    const kept = hidden(out);
    assert.equal(kept.length, 1, fs.readdirSync(out).join(", "));
    return (fs.statSync(path.join(out, kept[0])).mode & bits).toString(8);
  };
  const plain = path.join(parent, "plain");
  const r = await stopped("022", plain);
  assert.equal(r.code, 1, r.said);
  assert.match(r.said, /\(FORMATS\.md turned up while the run went on\)/);
  assert.equal(keptMode(plain, 0o777), "755");
  // Under umask 077, the mask of a default ACL that gives another user
  // every folder made in it, as the hosted service gives its worker the
  // jobs' folders, still lets that user in.
  const shared = path.join(parent, "shared");
  fs.mkdirSync(shared);
  if (spawnSync("setfacl", ["-m", "d:u:nobody:rwx,d:o::---", shared]).status !== 0) {
    t.skip("this disk or machine has no ACLs");
    return;
  }
  const out = path.join(shared, "out");
  const a = await stopped("077", out);
  assert.equal(a.code, 1, a.said);
  assert.equal(keptMode(out, 0o070), "70");
});

test("what is saved into the folder while a run renders is never replaced or removed: the move stops and names it, and the finished files wait in the hidden folder", async () => {
  const film = fixture("twoShots");
  // crop.json edited for the next pass while its render goes on.
  const out = outDir("meanwhile");
  assert.equal(cli([film, "--for", "1080x1920", "--plan", "--out", out]).status, 0);
  const file = path.join(out, "crop.json");
  const edit = (why) => {
    const crop = JSON.parse(fs.readFileSync(file, "utf8"));
    crop.shots[1].windows["9:16"] = { ...crop.shots[1].windows["9:16"], path: [[2, 0, 0]], why };
    fs.writeFileSync(file, JSON.stringify(crop, null, 2));
  };
  edit("EDITED BY HAND");
  const r = await whileEncoding([film, "--crop", file, "--for", "1080x1920", "--out", out], () => edit("MOVED BY HAND DURING THE RENDER"));
  assert.ok(r.changed, r.stderr);
  assert.equal(r.code, 1, r.stderr);
  assert.ok(r.stderr.includes(`Moving the finished files into ${out} failed (crop.json changed while the run went on). The folder is as it was; the finished files are in its hidden folder .reframekit-`), r.stderr);
  assert.match(r.stderr, / its hidden folder \.reframekit-\w+, which stays until you remove it\.\n/);
  assert.match(fs.readFileSync(file, "utf8"), /MOVED BY HAND DURING THE RENDER/);
  assert.ok(!fs.existsSync(path.join(out, "1080x1920.mp4")));
  // The hidden folder holds the finished files, and stays: the next run
  // there leaves it alone.
  const kept = hidden(out);
  assert.equal(kept.length, 1);
  assert.ok(fs.existsSync(path.join(out, kept[0], "1080x1920.mp4")));
  // Named as the folder was given, as every other error names it.
  const rel = cli([film, "--for", "1080x1920", "--plan", "--out", "meanwhile-rel"], { cwd: dir });
  assert.equal(rel.status, 0, rel.stderr);
  const r2 = await whileEncoding([film, "--for", "1080x1920", "--out", "meanwhile-rel"], () => fs.writeFileSync(path.join(dir, "meanwhile-rel", "1080x1920.mp4"), "my own cut"), dir);
  assert.equal(r2.code, 1, r2.stderr);
  assert.match(r2.stderr, /^reframekit: Moving the finished files into meanwhile-rel failed \(1080x1920\.mp4 turned up while the run went on\)\. The folder is as it was; the finished files are in its hidden folder \.reframekit-\w+, which stays until you remove it\.$/m);
  // A file of a name the run writes, saved meanwhile into a new folder or
  // over the earlier run's.
  const fresh = outDir("meanwhile-new");
  const n = await whileEncoding([film, "--for", "1080x1920", "--out", fresh], () => fs.writeFileSync(path.join(fresh, "1080x1920.mp4"), "my own cut"));
  assert.equal(n.code, 1, n.stderr);
  assert.match(n.stderr, /\(1080x1920\.mp4 turned up while the run went on\)/);
  assert.equal(fs.readFileSync(path.join(fresh, "1080x1920.mp4"), "utf8"), "my own cut");
  const again = outDir("meanwhile-again");
  assert.equal(cli([film, "--for", "1080x1920", "--out", again]).status, 0);
  const a = await whileEncoding([film, "--for", "1080x1920", "--out", again], () => fs.writeFileSync(path.join(again, "1080x1920-cover.jpg"), "my own cover"));
  assert.equal(a.code, 1, a.stderr);
  assert.match(a.stderr, /\(1080x1920-cover\.jpg changed while the run went on\)/);
  assert.equal(fs.readFileSync(path.join(again, "1080x1920-cover.jpg"), "utf8"), "my own cover");
  // A note saved into the folder of a check the run would remove.
  const checked = outDir("meanwhile-check");
  assert.equal(cli([film, "--for", "1080x1920", "--out", checked]).status, 0);
  assert.equal(cli(["check", path.join(checked, "1080x1920.mp4")]).status, 0);
  const c = await whileEncoding([film, "--for", "1080x1920", "--out", checked], () => fs.writeFileSync(path.join(checked, "reframekit-check-1080x1920", "notes.md"), "mine"));
  assert.equal(c.code, 1, c.stderr);
  assert.match(c.stderr, /\(reframekit-check-1080x1920 changed while the run went on\)/);
  assert.equal(fs.readFileSync(path.join(checked, "reframekit-check-1080x1920", "notes.md"), "utf8"), "mine");
});

test("a crop.json in the folder that is a link to one kept elsewhere renders with --crop: the run replaces the link, and the file it leads to stays as it was", { skip: process.platform === "win32" }, () => {
  const here = outDir("crop-link");
  fs.mkdirSync(path.join(here, "keep"), { recursive: true });
  const film = fixture("twoShots");
  assert.equal(cli([film, "--for", "180x320", "--plan", "--out", "P"], { cwd: here }).status, 0);
  fs.renameSync(path.join(here, "P", "crop.json"), path.join(here, "keep", "crop.json"));
  fs.symlinkSync(path.join("..", "keep", "crop.json"), path.join(here, "P", "crop.json"));
  const kept = fs.readFileSync(path.join(here, "keep", "crop.json"));
  const r = cli([film, "--crop", "P/crop.json", "--for", "180x320", "--out", "P"], { cwd: here });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(fs.lstatSync(path.join(here, "P", "crop.json")).isFile(), "crop.json in the folder is the run's own file");
  assert.ok(fs.existsSync(path.join(here, "P", "180x320.mp4")));
  assert.ok(fs.readFileSync(path.join(here, "keep", "crop.json")).equals(kept), "the crop.json kept elsewhere is as it was");
  assert.deepEqual(hidden(path.join(here, "P")), []);
});

test("a crop.json, a formats.json or a check.json in a folder that is a link is said to be one: a run and a check that would replace it stop in those words, a check of the folder too, and a run leaves a linked check.json with its CHECK.md and notes it", { skip: process.platform === "win32" }, () => {
  const here = outDir("linked-own");
  fs.mkdirSync(path.join(here, "away"), { recursive: true });
  const film = fixture("twoShots");
  assert.equal(cli([film, "--for", "180x320", "--out", "made"], { cwd: here }).status, 0);
  assert.ok([0, 1].includes(cli(["check", "made"], { cwd: here }).status));
  // A copy of the folder with `name` kept elsewhere and linked there.
  const linked = (name) => {
    const to = `L-${name}`;
    fs.cpSync(path.join(here, "made"), path.join(here, to), { recursive: true });
    fs.renameSync(path.join(here, to, name), path.join(here, "away", name));
    fs.symlinkSync(path.join("..", "away", name), path.join(here, to, name));
    return to;
  };
  const held = (folder) => fs.readdirSync(path.join(here, folder)).sort().map((n) => [n, fs.lstatSync(path.join(here, folder, n)).isSymbolicLink() || fs.readFileSync(path.join(here, folder, n), "hex")]);
  const link = "is a link, which reframekit follows only for a file it is given";
  // The run or the check stops in these words, and its dry run says it would.
  const stops = (args, words) => {
    const r = cli(args, { cwd: here });
    assert.deepEqual([r.status, r.stderr], [1, `reframekit: ${words}\n`]);
    const dry = cli([...args, "--dry-run"], { cwd: here });
    assert.equal(dry.status, 0, dry.stderr);
    assert.ok(dry.stdout.includes(` would stop: ${words}\n`), dry.stdout);
  };
  for (const name of ["crop.json", "formats.json"]) {
    const folder = linked(name);
    const before = held(folder);
    stops([film, "--for", "180x320", "--out", folder], `${name} in ${folder} ${link}, and a run there would replace it. Move it, or pick another folder with --out.`);
    assert.deepEqual(held(folder), before);
  }
  // The folder's earlier check was of this very formats.json, which a check
  // took for one of another file as its link led elsewhere.
  stops(["check", "L-formats.json"], `Cannot read ${path.join("L-formats.json", "formats.json")}: it ${link}`);
  const folder = linked("check.json");
  const check = held(folder).filter(([n]) => /^check/i.test(n));
  assert.equal(check.length, 2);
  stops(["check", folder], `${path.join(folder, "check.json")} ${link}, and the check would replace it. Move it, or give --out another folder.`);
  const again = cli([film, "--for", "180x320", "--out", folder], { cwd: here });
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, new RegExp(`^ +Note: check\\.json in the folder ${link}, so this run left it and any CHECK\\.md beside it as they are: they say nothing of its files\\.$`, "m"));
  assert.deepEqual(held(folder).filter(([n]) => /^check/i.test(n)), check);
});

test("a crop.json given and saved again after the run read it, while ffprobe still reads the video, stops the move: the later edit stays, and so does what it holds", { skip: process.platform === "win32" }, async () => {
  const film = fixture("twoShots");
  const out = outDir("saved-early");
  assert.equal(cli([film, "--for", "360x640", "--plan", "--out", out]).status, 0);
  const file = path.join(out, "crop.json");
  const edit = (x) => {
    const crop = JSON.parse(fs.readFileSync(file, "utf8"));
    crop.shots[0].windows["9:16"].path = [[0, x, 0]];
    fs.writeFileSync(file, JSON.stringify(crop, null, 2));
  };
  edit(0);
  // An ffprobe that waits on its first look at the video, which comes
  // after the run read crop.json and before it looks at the folder, as a
  // WebM that states no length takes a while to measure.
  const bin = outDir("slow-probe-bin");
  fs.mkdirSync(bin, { recursive: true });
  const probing = path.join(bin, "probing");
  const real = spawnSync("sh", ["-c", "command -v ffprobe"], { encoding: "utf8" }).stdout.trim();
  fs.writeFileSync(path.join(bin, "ffprobe"), `#!/bin/sh\ncase " $* " in *" -show_streams "*) if [ ! -e "${probing}" ]; then : > "${probing}"; sleep 3; fi;; esac\nexec "${real}" "$@"\n`);
  fs.chmodSync(path.join(bin, "ffprobe"), 0o755);
  const child = spawn(process.execPath, [CLI, film, "--crop", file, "--for", "360x640", "--out", out], { stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, FFPROBE_PATH: path.join(bin, "ffprobe") } });
  let said = "";
  child.stderr.on("data", (chunk) => (said += chunk));
  const ended = new Promise((resolve) => child.on("close", resolve));
  for (let i = 0; i < 200 && !fs.existsSync(probing); i++) await new Promise((resolve) => setTimeout(resolve, 25));
  assert.ok(fs.existsSync(probing), "ffprobe never started");
  edit(400);
  assert.equal(await ended, 1, said);
  assert.match(said, /Moving the finished files into .*saved-early failed \(crop\.json changed while the run went on\)/);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")).shots[0].windows["9:16"].path, [[0, 400, 0]]);
  for (const name of hidden(out)) fs.rmSync(path.join(out, name), { recursive: true, force: true });
  // What the run read is told by the same print as a file in the folder,
  // also past 16 MiB, where only the first and the last MiB count.
  const { printOf, printOfBytes } = require("../skills/reframekit/scripts/lib/folder");
  const big = Buffer.alloc(17 * 1024 * 1024, 7);
  big[big.length - 1] = 9;
  fs.writeFileSync(path.join(bin, "big"), big);
  assert.deepEqual(printOfBytes(big), printOf(path.join(bin, "big")));
  fs.writeFileSync(path.join(bin, "small"), "{}\n");
  assert.deepEqual(printOfBytes(Buffer.from("{}\n")), printOf(path.join(bin, "small")));
});

test("on a disk that keeps letter case, someone's check.md beside reframekit's CHECK.md is left alone, and the run that removes the check goes on", (t) => {
  const out = outDir("check-twins");
  assert.equal(cli([fixture("twoShots"), "--for", "360x640", "--out", out]).status, 0);
  assert.equal(cli(["check", out]).status, 0);
  fs.writeFileSync(path.join(out, "check.md"), "my notes\n");
  if (fs.existsSync(path.join(out, "CHECK.md")) && fs.readFileSync(path.join(out, "CHECK.md"), "utf8") === "my notes\n") {
    t.skip("this disk ignores letter case");
    return;
  }
  const r = cli([fixture("twoShots"), "--for", "360x640", "--lufs", "-16", "--out", out]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Removed from the earlier run: (CHECK\.md, check\.json|check\.json, CHECK\.md)/);
  assert.equal(fs.readFileSync(path.join(out, "check.md"), "utf8"), "my notes\n");
  assert.ok(!fs.existsSync(path.join(out, "CHECK.md")));
  assert.deepEqual(hidden(out), []);
});

test("the system's own files are passed over: Finder's .DS_Store in a check's folder, Windows' desktop.ini and Thumbs.db, macOS's ._ files", () => {
  const out = outDir("system-files");
  assert.equal(cli([fixture("twoShots"), "--for", "360x640", "--out", out]).status, 0);
  assert.equal(cli(["check", path.join(out, "360x640.mp4")]).status, 0);
  fs.writeFileSync(path.join(out, "reframekit-check-360x640", ".DS_Store"), "x");
  fs.writeFileSync(path.join(out, ".DS_Store"), "x");
  const r = cli([fixture("twoShots"), "--for", "360x640", "--lufs", "-16", "--out", out]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Removed from the earlier run: reframekit-check-360x640/);
  assert.ok(!fs.existsSync(path.join(out, "reframekit-check-360x640")));
  const win = outDir("system-files-new");
  fs.mkdirSync(win, { recursive: true });
  for (const name of ["desktop.ini", "Thumbs.db", "._360x640.mp4"]) fs.writeFileSync(path.join(win, name), "x");
  const w = cli([fixture("twoShots"), "--for", "360x640", "--plan", "--out", win]);
  assert.equal(w.status, 0, w.stderr);
  assert.deepEqual(fs.readdirSync(win).sort(), ["._360x640.mp4", "FORMATS.md", "Thumbs.db", "crop.json", "desktop.ini", "look-2.png", "look.png", "sheet.png"]);
});

test("a folder or a link named like a system's file counts as someone's: a check's folder that holds one is kept, with what is in it", () => {
  const out = outDir("system-named");
  assert.equal(cli([fixture("twoShots"), "--for", "360x640", "--out", out]).status, 0);
  assert.equal(cli(["check", path.join(out, "360x640.mp4")]).status, 0);
  const mine = path.join(out, "reframekit-check-360x640", "._mine");
  fs.mkdirSync(mine);
  fs.writeFileSync(path.join(mine, "notes.txt"), "my notes");
  const r = cli([fixture("twoShots"), "--for", "360x640", "--lufs", "-16", "--out", out]);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /Removed from the earlier run/);
  assert.equal(fs.readFileSync(path.join(mine, "notes.txt"), "utf8"), "my notes");
  // A new folder that holds a folder named Thumbs.db is someone's.
  const theirs = outDir("system-named-new");
  fs.mkdirSync(path.join(theirs, "Thumbs.db"), { recursive: true });
  const t = cli([fixture("twoShots"), "--for", "360x640", "--plan", "--out", theirs]);
  assert.equal(t.status, 1);
  assert.match(t.stderr, /is not empty and holds no earlier reframekit run/);
});

test("a link named like a hidden folder of a run is never followed: what it leads to stays, and so does the link", { skip: process.platform === "win32" }, () => {
  const out = outDir("stage-link");
  assert.equal(cli([fixture("twoShots"), "--for", "360x640", "--plan", "--out", out]).status, 0);
  // A folder outside, whose owner file names this machine and a process
  // that is not there, as a killed run's would, and a link to it.
  const victim = outDir("stage-link-victim");
  fs.mkdirSync(victim, { recursive: true });
  fs.writeFileSync(path.join(victim, "a.txt"), "precious");
  const dead = spawnSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"], { encoding: "utf8" }).stdout;
  fs.writeFileSync(path.join(victim, ".owner"), JSON.stringify({ pid: Number(dead), host: os.hostname(), dir: out }));
  fs.symlinkSync(victim, path.join(out, ".reframekit-evil"));
  const r = cli([fixture("twoShots"), "--for", "360x640", "--plan", "--out", out]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.readFileSync(path.join(victim, "a.txt"), "utf8"), "precious");
  assert.ok(fs.lstatSync(path.join(out, ".reframekit-evil")).isSymbolicLink());
  // One whose owner file names a process that is there is no run going
  // on either: neither the run nor its dry run is refused for it.
  fs.writeFileSync(path.join(victim, ".owner"), JSON.stringify({ pid: process.pid === 1 ? 2 : 1, host: os.hostname(), dir: path.resolve(out) }));
  assert.equal(cli([fixture("twoShots"), "--for", "360x640", "--plan", "--out", out]).status, 0);
  assert.equal(JSON.parse(cli([fixture("twoShots"), "--for", "360x640", "--plan", "--out", out, "--dry-run", "--json"]).stdout).refused, null);
  assert.equal(fs.readFileSync(path.join(victim, "a.txt"), "utf8"), "precious");
});

test("a hidden folder whose owner file names no run going on is removed: a killed run's whose process id another process took since, one that says no start, one that names another user's process, as process 1, with its true start or none, one of no process, as 0 or -1, and one that names a process of this user started when it says that holds no hidden folder, though its command line names reframekit.js; one whose process holds the hidden folder open, as a run holds its own, is named in the refusal", { skip: process.platform !== "linux" }, async () => {
  const { openStage, drop, startOf } = require("../skills/reframekit/scripts/lib/folder");
  const out = outDir("stale-owner");
  assert.equal(cli([fixture("twoShots"), "--for", "360x640", "--plan", "--out", out]).status, 0);
  const left = path.join(out, ".reframekit-Zz9Yy8");
  const removed = (owner, what) => {
    fs.mkdirSync(left);
    fs.writeFileSync(path.join(left, ".owner"), JSON.stringify({ ...owner, host: os.hostname(), dir: out }));
    const dry = JSON.parse(cli([fixture("twoShots"), "--for", "360x640", "--plan", "--out", out, "--dry-run", "--json"]).stdout);
    assert.equal(dry.refused, null, what);
    const r = cli([fixture("twoShots"), "--for", "360x640", "--plan", "--out", out]);
    assert.equal(r.status, 0, `${what}: ${r.stderr}`);
    assert.ok(!fs.existsSync(left), `${what}: the hidden folder is still there`);
  };
  // Process 1 is there, started before any run, and is another user's.
  for (const owner of [{ pid: 1, started: "another boot:12345" }, { pid: 1 }, { pid: 1, started: startOf(1) }, { pid: 0 }, { pid: -1 }]) removed(owner, JSON.stringify(owner));
  // A process of this user, started when the owner file says, whose
  // command line names reframekit.js, which holds no hidden folder.
  const idle = await runGoingOn(outDir("stale-owner-idle"));
  try {
    removed({ pid: idle.pid, started: startOf(idle.pid) }, "a process that holds nothing");
  } finally {
    idle.kill();
  }
  // A process that holds the hidden folder open, started when its owner
  // file says: the refusal tells the hidden folder in words, never by a
  // path for a shell, and the folder stays. Said to have started at
  // another time, the same process is not that run.
  fs.mkdirSync(left);
  const run = await runGoingOn(outDir("stale-owner-run"), left);
  try {
    fs.writeFileSync(path.join(left, ".owner"), JSON.stringify({ pid: run.pid, host: os.hostname(), dir: out, started: startOf(run.pid) }));
    const busy = cli([fixture("twoShots"), "--for", "360x640", "--plan", "--out", out]);
    assert.equal(busy.status, 1);
    assert.match(busy.stderr, new RegExp(`Another reframekit run \\(process ${run.pid}\\) is writing in .*stale-owner\\. Wait for it to end, or pick another folder with --out\\. If no reframekit run is going on, remove the hidden folder it left there, once any earlier files in its \\.earlier folder are back in their place: its name starts with \\.reframekit-, and the \\.owner file in it names process ${run.pid}\\.\\n`));
    assert.doesNotMatch(busy.stderr, /Zz9Yy8/);
    assert.ok(fs.existsSync(left));
    fs.writeFileSync(path.join(left, ".owner"), JSON.stringify({ pid: run.pid, host: os.hostname(), dir: out, started: "another boot:12345" }));
    assert.equal(cli([fixture("twoShots"), "--for", "360x640", "--plan", "--out", out]).status, 0);
    assert.ok(!fs.existsSync(left));
  } finally {
    run.kill();
  }
  // A run records when its process started, and holds its hidden folder
  // open until it is over.
  const { holds } = require("../skills/reframekit/scripts/lib/folder");
  const rec = openStage(outDir("owner-started"));
  try {
    assert.equal(JSON.parse(fs.readFileSync(path.join(rec.stage, ".owner"), "utf8")).started, startOf(process.pid));
    assert.match(startOf(process.pid), /^[\w-]+:\d+$/);
    assert.equal(holds(process.pid, rec.stage), true);
  } finally {
    drop(rec);
  }
  assert.equal(rec.hold, null);
});

test("a run going on is seen as one however it was started, by node with the script, by the command's #! line, by node with a link of another name and by a program that calls the library's reframe(): while it encodes, a run into its folder and the dry run of one are refused in words naming its process, and its hidden folder stays", { skip: process.platform !== "linux" }, async () => {
  const lib = path.join(__dirname, "..", "skills", "reframekit", "scripts", "lib", "reframe.js");
  const bin = outDir("ways-bin");
  fs.mkdirSync(bin, { recursive: true });
  const which = (tool) => spawnSync("sh", ["-c", `command -v ${tool}`], { encoding: "utf8" }).stdout.trim();
  // An ffmpeg that waits a minute where it would encode, and marks when.
  const mark = path.join(bin, "encoding");
  const ffmpeg = path.join(bin, "ffmpeg");
  fs.writeFileSync(ffmpeg, `#!/bin/sh\ncase "$*" in *libx264*) : > "${mark}"; exec sleep 60;; esac\nexec "${which("ffmpeg")}" "$@"\n`);
  fs.chmodSync(ffmpeg, 0o755);
  const link = path.join(bin, "rk");
  fs.symlinkSync(CLI, link);
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const env = { ...process.env, FFMPEG_PATH: ffmpeg, FFPROBE_PATH: which("ffprobe") };
  for (const [way, command] of [
    ["node with the script", (args) => [process.execPath, [CLI, ...args]]],
    ["the command by its #! line", (args) => [CLI, args]],
    ["node with a link named rk", (args) => [process.execPath, [link, ...args]]],
    ["a program calling reframe()", (args) => [process.execPath, ["-e", `const { parse } = require(${JSON.stringify(CLI)}); const { reframe } = require(${JSON.stringify(lib)}); const o = parse(${JSON.stringify(args)}); reframe(o.video, { ...o, log: () => {}, program: "reframekit" }).catch((err) => { process.stderr.write(err.message); process.exitCode = 1; });`]]],
  ]) {
    const out = outDir(`ways-${way.replace(/\W+/g, "-")}`);
    fs.rmSync(mark, { force: true });
    const [program, args] = command([fixture("twoShots"), "--for", "180x320", "--out", out]);
    const first = spawn(program, args, { cwd: dir, env, stdio: "ignore", detached: true });
    const ended = new Promise((resolve) => first.on("close", resolve));
    try {
      for (let i = 0; i < 3000 && !fs.existsSync(mark); i++) await sleep(10);
      assert.ok(fs.existsSync(mark), `${way}: it never encoded`);
      const stage = hidden(out);
      assert.equal(stage.length, 1, way);
      const said = `Another reframekit run (process ${first.pid}) is writing in ${out}.`;
      const second = cli([fixture("twoShots"), "--for", "180x320", "--plan", "--out", out]);
      assert.equal(second.status, 1, `${way}: ${second.stderr}`);
      assert.ok(second.stderr.includes(said), `${way}: ${second.stderr}`);
      const dry = JSON.parse(cli([fixture("twoShots"), "--for", "180x320", "--plan", "--out", out, "--dry-run", "--json"]).stdout);
      assert.ok(String(dry.refused).startsWith(said), `${way}: ${dry.refused}`);
      assert.deepEqual(hidden(out), stage, way);
    } finally {
      process.kill(-first.pid, "SIGTERM");
      await ended;
    }
  }
});

test("an owner file that is no regular file, a named pipe or a link to /dev/zero, holds no run and fills no memory, nor does a formats.json or a check.json that is a named pipe: each is passed over or refused in words, within a time bound and, for /dev/zero, a hard cap of 3 GB of address space", { skip: process.platform !== "linux" }, () => {
  const out = outDir("odd-owner");
  assert.equal(cli([fixture("twoShots"), "--for", "180x320", "--plan", "--out", out]).status, 0);
  const pipe = path.join(out, ".reframekit-pipe0001");
  fs.mkdirSync(pipe);
  assert.equal(spawnSync("mkfifo", [path.join(pipe, ".owner")]).status, 0);
  const zero = path.join(out, ".reframekit-zero0001");
  fs.mkdirSync(zero);
  fs.symlinkSync("/dev/zero", path.join(zero, ".owner"));
  // Under a cap of the address space, so a read of /dev/zero ends there
  // and never takes the machine's memory, and killed after a minute.
  const capped = (args) => spawnSync("sh", ["-c", 'ulimit -v 3000000; exec "$0" "$@"', process.execPath, CLI, ...args], { cwd: dir, encoding: "utf8", timeout: 60000, killSignal: "SIGKILL" });
  for (const args of [[fixture("twoShots"), "--for", "180x320", "--plan", "--out", out, "--dry-run", "--json"], [fixture("twoShots"), "--for", "180x320", "--plan", "--out", out]]) {
    const r = capped(args);
    assert.equal(r.signal, null, `${args.join(" ")}: held`);
    assert.equal(r.status, 0, `${args.join(" ")}: ${r.stderr}`);
  }
  // Neither is a run's: left for the person to take, as a hidden folder
  // without its owner file is.
  assert.ok(fs.lstatSync(path.join(pipe, ".owner")).isFIFO());
  assert.ok(fs.lstatSync(path.join(zero, ".owner")).isSymbolicLink());
  // A formats.json that is a named pipe in a folder a run or a check
  // goes to, and a check.json there.
  const fifoFolder = outDir("odd-formats");
  fs.mkdirSync(fifoFolder);
  assert.equal(spawnSync("mkfifo", [path.join(fifoFolder, "formats.json")]).status, 0);
  const run = capped([fixture("twoShots"), "--for", "180x320", "--plan", "--out", fifoFolder]);
  assert.equal(run.signal, null, "run: held");
  assert.equal(run.status, 1, run.stderr);
  assert.match(run.stderr, /is not empty and holds no earlier reframekit run|formats\.json in .* is not a file reframekit wrote/);
  const check = capped(["check", fifoFolder]);
  assert.equal(check.signal, null, "check: held");
  assert.equal(check.status, 1, check.stderr);
  assert.match(check.stderr, /^reframekit: Cannot read .*formats\.json: it is no regular file$/m);
  const checked = outDir("odd-check");
  fs.mkdirSync(checked);
  assert.equal(spawnSync("mkfifo", [path.join(checked, "check.json")]).status, 0);
  const report = capped(["check", fixture("twoShots"), "--for", "tiktok", "--out", checked]);
  assert.equal(report.signal, null, "check.json: held");
  assert.equal(report.status, 1, report.stderr);
});

test("a run going on in a folder stops a run there however the folder is named, through a link or as it was given", { skip: process.platform !== "linux" }, async () => {
  const real = path.join(outDir("busy-real"), "out");
  assert.equal(cli([fixture("twoShots"), "--for", "360x640", "--plan", "--out", real]).status, 0);
  const alias = path.join(outDir("busy-alias"), "out");
  fs.symlinkSync(path.dirname(real), path.dirname(alias));
  const before = hashes(real);
  // The hidden folder of a run going on there, given as the folder itself:
  // a process that runs reframekit, started when its owner file says.
  const { startOf } = require("../skills/reframekit/scripts/lib/folder");
  const stage = path.join(real, ".reframekit-Busy01");
  fs.mkdirSync(stage);
  const run = await runGoingOn(outDir("busy-run"), stage);
  fs.writeFileSync(path.join(stage, ".owner"), JSON.stringify({ pid: run.pid, host: os.hostname(), dir: path.resolve(real), started: startOf(run.pid) }));
  try {
    for (const out of [alias, real]) {
      const dry = JSON.parse(cli([fixture("twoShots"), "--for", "360x640", "--plan", "--out", out, "--dry-run", "--json"]).stdout);
      assert.match(String(dry.refused), new RegExp(`^Another reframekit run \\(process ${run.pid}\\) is writing in ${out}\\.`), out);
      const r = cli([fixture("twoShots"), "--for", "360x640", "--plan", "--out", out]);
      assert.equal(r.status, 1, r.stderr);
      assert.ok(r.stderr.includes(`is writing in ${out}. Wait for it to end, or pick another folder with --out. If no reframekit run is going on, remove the hidden folder it left there, once any earlier files in its .earlier folder are back in their place: its name starts with .reframekit-, and the .owner file in it names process ${run.pid}.`), r.stderr);
      assert.doesNotMatch(r.stderr, /Reading/);
    }
  } finally {
    run.kill();
  }
  assert.ok(fs.existsSync(path.join(stage, ".owner")));
  fs.rmSync(stage, { recursive: true, force: true });
  assert.deepEqual(hashes(real), before);
});

test("a file of a run edited without changing its size is someone's, as its hash tells, and a run that would replace it stops", () => {
  const out = outDir("same-size");
  assert.equal(cli([fixture("twoShots"), "--for", "360x640", "--plan", "--out", out]).status, 0);
  const md = path.join(out, "FORMATS.md");
  const text = fs.readFileSync(md, "utf8");
  const mine = text.replace("Nothing was rendered for this plan.", "MY NOTE: check the logo shot first.");
  assert.equal(Buffer.byteLength(mine), Buffer.byteLength(text));
  fs.writeFileSync(md, mine);
  const r = cli([fixture("twoShots"), "--for", "360x640", "--plan", "--out", out]);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /FORMATS\.md in .*same-size is not a file reframekit wrote, and a run there would replace it/);
  assert.equal(fs.readFileSync(md, "utf8"), mine);
  const crop = JSON.parse(fs.readFileSync(path.join(out, "crop.json"), "utf8"));
  assert.deepEqual(Object.keys(crop.hashes), Object.keys(crop.written));
});

test("a size of -1 that a formats.json or a check.json gives for a link or a folder has neither taken for the run's own: the link is not followed, and someone's folder stays with what is in it", { skip: process.platform === "win32" }, () => {
  const film = fixture("twoShots");
  const keep = (folder, name) => {
    fs.mkdirSync(path.join(folder, name));
    fs.writeFileSync(path.join(folder, name, "mine.txt"), "mine");
  };
  // Beside what a run made: a link as a file it says it made, a folder as a
  // page of its sheet, and a folder as the report of a check.
  const out = outDir("minus-one");
  assert.equal(cli([film, "--for", "180x320", "--out", out]).status, 0);
  const formats = JSON.parse(fs.readFileSync(path.join(out, "formats.json"), "utf8"));
  const away = path.join(dir, "minus-one-away.mp4");
  ffmpeg(["-i", film, "-vf", "scale=352:288", "-t", "1.6", "-c:v", "libx264", "-preset", "veryfast", "-c:a", "aac", away]);
  fs.symlinkSync(away, path.join(out, "square.mp4"));
  for (const name of ["sheet-7.png", "CHECK.md"]) keep(out, name);
  for (const name of ["square.mp4", "sheet-7.png"]) {
    formats.written[name] = -1;
    delete formats.hashes[name];
  }
  formats.files.push({ ...formats.files[0], place: "square", file: "square.mp4" });
  fs.writeFileSync(path.join(out, "formats.json"), JSON.stringify(formats));
  fs.writeFileSync(path.join(out, "check.json"), JSON.stringify({ reframekit: "0.2.0", checked: "formats.json", written: { "CHECK.md": -1 }, results: [] }));
  fs.rmSync(path.join(out, "crop.json"));
  // A page of a sheet that is not the run's own stops it, as any other file
  // of that name does.
  const before = fs.readdirSync(out);
  const stopped = cli([film, "--for", "180x320", "--out", out]);
  assert.deepEqual([stopped.status, stopped.stderr], [1, `reframekit: sheet-7.png in ${out} is not a file reframekit wrote, and a run there would replace it. Move it, or pick another folder with --out.\n`]);
  assert.deepEqual(fs.readdirSync(out), before);
  assert.equal(fs.readFileSync(path.join(out, "sheet-7.png", "mine.txt"), "utf8"), "mine");
  fs.rmSync(path.join(out, "sheet-7.png"), { recursive: true });
  const r = cli([film, "--for", "180x320", "--out", out]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.readFileSync(path.join(out, "CHECK.md", "mine.txt"), "utf8"), "mine");
  assert.ok(fs.lstatSync(path.join(out, "square.mp4")).isSymbolicLink());
  for (const name of ["formats.json", "FORMATS.md"]) assert.doesNotMatch(fs.readFileSync(path.join(out, name), "utf8"), /352|square\.mp4/, name);
  // A folder that holds only such a formats.json is someone's.
  const planted = outDir("minus-one-planted");
  fs.mkdirSync(planted);
  fs.symlinkSync(away, path.join(planted, "square.mp4"));
  fs.writeFileSync(path.join(planted, "formats.json"), JSON.stringify({ reframekit: "0.2.0", written: { "square.mp4": -1 }, files: [{ place: "square", file: "square.mp4" }] }));
  const refused = cli([film, "--for", "180x320", "--out", planted]);
  assert.deepEqual([refused.status, refused.stderr], [1, `reframekit: ${planted} is not empty and holds no earlier reframekit run. Pick another folder with --out.\n`]);
  assert.deepEqual(fs.readdirSync(planted).sort(), ["formats.json", "square.mp4"]);
});

test("where /proc is not mounted, as in a chroot or a sandbox, a plan, two renders and a check leave their own files in the folder and nothing of a run, and a killed run's hidden folder is removed", { skip: process.platform !== "linux" }, () => {
  // Loaded before the CLI: a file system in which nothing is found under
  // /proc, as Node.js finds it there.
  const none = path.join(dir, "no-proc.js");
  fs.writeFileSync(none, `const fs = require("node:fs");
const under = (at) => typeof at === "string" && /^\\/proc(\\/|$)/.test(at);
for (const name of ["accessSync", "lstatSync", "openSync", "opendirSync", "readFileSync", "readdirSync", "readlinkSync", "rmSync", "rmdirSync", "statSync", "unlinkSync"]) {
  const real = fs[name];
  fs[name] = (at, ...rest) => {
    if (!under(at)) return real(at, ...rest);
    if ((rest[0] || {}).throwIfNoEntry === false || (rest[0] || {}).force) return undefined;
    throw Object.assign(new Error("ENOENT: no such file or directory, " + name + " '" + at + "'"), { code: "ENOENT" });
  };
}
const there = fs.existsSync;
fs.existsSync = (at) => !under(at) && there(at);
`);
  const env = { ...process.env, NODE_OPTIONS: `--require=${none}` };
  const film = fixture("twoShots");
  const out = outDir("no-proc");
  assert.equal(cli([film, "--for", "180x320", "--plan", "--out", out], { env }).status, 0);
  assert.deepEqual(fs.readdirSync(out).sort(), ["FORMATS.md", "crop.json", "look-2.png", "look.png", "sheet.png"]);
  // What a run killed there left.
  const stage = path.join(out, ".reframekit-0123abcd");
  fs.mkdirSync(path.join(stage, ".work", "read"), { recursive: true });
  fs.writeFileSync(path.join(stage, ".work", "read", "one.txt"), "one");
  fs.writeFileSync(path.join(stage, ".owner"), JSON.stringify({ pid: 2 ** 22 + 1, host: os.hostname(), started: null }));
  for (let n = 0; n < 2; n++) {
    const r = cli([film, "--for", "180x320", "--out", out], { env });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(fs.readdirSync(out).sort(), ["180x320-cover.jpg", "180x320.mp4", "FORMATS.md", "crop.json", "formats.json", "sheet.png"]);
  }
  const check = cli(["check", out], { env });
  assert.ok([0, 1].includes(check.status), check.stderr);
  assert.doesNotMatch(check.stdout, /cannot be read|missing/);
});

test("a run whose own work cannot go at once from its hidden folder, as a file still held open there can keep it, puts its finished files in place and leaves nothing of its work among them", () => {
  // The first removal of the run's .work fails, as it does then.
  const busy = path.join(dir, "work-busy.js");
  fs.writeFileSync(busy, `
    const fs = require("node:fs");
    const { rmdirSync } = fs;
    let tried = false;
    fs.rmdirSync = function (p, ...rest) {
      if (!tried && require("node:path").basename(p) === ".work") {
        tried = true;
        process.on("exit", () => fs.writeSync(2, "tried\\n"));
        throw Object.assign(new Error("ENOTEMPTY: directory not empty, rmdir '" + p + "'"), { code: "ENOTEMPTY" });
      }
      return rmdirSync(p, ...rest);
    };
  `);
  const out = outDir("work-busy");
  const r = spawnSync(process.execPath, ["--require", busy, CLI, fixture("twoShots"), "--for", "180x320", "--out", out], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /^tried$/m);
  assert.deepEqual(fs.readdirSync(out).filter((name) => name.startsWith(".")), []);
  assert.ok(fs.existsSync(path.join(out, "180x320.mp4")));
});

test("a hidden folder whose removal the system refuses at first is removed again, also where the error has no code, as Node.js 24's for a folder in use, and one it refuses for another reason is left at once", () => {
  const { openStage, drop } = require("../skills/reframekit/scripts/lib/folder");
  const out = outDir("removed-again");
  fs.mkdirSync(out, { recursive: true });
  const { rmdirSync } = fs;
  const tries = (code, fails) => {
    const rec = openStage(out);
    const { stage } = rec;
    let n = 0;
    fs.rmdirSync = (at, ...rest) => {
      if (at === stage && ++n <= fails) throw Object.assign(new Error("the folder is in use"), { code });
      return rmdirSync(at, ...rest);
    };
    try {
      const { gone } = drop(rec);
      return { n, gone, there: fs.existsSync(stage) };
    } finally {
      fs.rmdirSync = rmdirSync;
    }
  };
  for (const code of ["", "EBUSY"]) assert.deepEqual(tries(code, 2), { n: 3, gone: true, there: false }, `code "${code}"`);
  assert.deepEqual(tries("EROFS", 1), { n: 1, gone: false, there: true });
  fs.rmSync(out, { recursive: true, force: true });
});

test("a run and a check write to no folder through a link that leads out of the folder they are started in, as a project from someone else can bring one: an --out that is a link or lies below one, the folder by default and the folder a check would write in are refused before any work, in a dry run too, and one put there while the check measured before its reports are written", { skip: process.platform === "win32" }, () => {
  const top = outDir("led");
  const [project, elsewhere] = ["project", "elsewhere"].map((name) => path.join(top, name));
  fs.mkdirSync(path.join(project, "here"), { recursive: true });
  fs.mkdirSync(path.join(elsewhere, "clips"), { recursive: true });
  for (const at of [path.join(project, "film.mp4"), path.join(elsewhere, "clips", "clip.mp4")]) fs.copyFileSync(fixture("twoShots"), at);
  for (const [name, to] of [["out", "../elsewhere"], ["reframekit-film", "../elsewhere"], ["inside", "here"]]) fs.symlinkSync(to, path.join(project, name));
  const own = "it is a link, and reframekit writes to no folder that is one: give the folder it leads to as --out";
  const leaves = "out, on its way, is a link that leads out of the folder reframekit runs in: give the folder by its real path as --out";
  const plan = ["film.mp4", "--for", "360x640", "--plan"];
  const there = fs.readdirSync(elsewhere, { recursive: true }).sort();
  for (const [args, message] of [
    [[...plan, "--out", "out"], `Cannot write to out: ${own}`],
    [[...plan, "--out", "out/run"], `Cannot write to out/run: ${leaves}`],
    [[...plan, "--out", "out/new/run"], `Cannot write to out/new/run: ${leaves}`],
    [plan, `Cannot write to reframekit-film: ${own}`],
    [["check", "out/clips/clip.mp4"], `Cannot write the check to out/clips/reframekit-check-clip: ${leaves}`],
    [["check", "film.mp4", "--out", "inside"], `Cannot write the check to inside: ${own}`],
  ]) {
    const r = cli(args, { cwd: project });
    assert.deepEqual([r.status, r.stderr], [1, `reframekit: ${message}\n`], args.join(" "));
    assert.equal(JSON.parse(cli([...args, "--dry-run", "--json"], { cwd: project }).stdout).refused, message, args.join(" "));
  }
  // Started elsewhere, as an MCP server starts a run: the folder of a file it
  // is given counts as the one it is started in does.
  const beside = (file) => `on its way, is a link that leads out of the folder ${file} is in: give the folder by its real path as --out`;
  for (const [cwd, args, message] of [
    [top, ["project/film.mp4", "--for", "360x640", "--plan", "--out", "project/out/run"], `Cannot write to project/out/run: project/out, ${beside("project/film.mp4")}`],
    [dir, [path.join(project, "film.mp4"), "--for", "360x640", "--plan", "--out", path.join(project, "out", "run")], `Cannot write to ${path.join(project, "out", "run")}: ${path.join(project, "out")}, ${beside(path.join(project, "film.mp4"))}`],
    [top, ["check", "project/film.mp4", "--out", "project/out/checked"], `Cannot write the check to project/out/checked: project/out, ${beside("project/film.mp4")}`],
  ]) {
    const r = cli(args, { cwd });
    assert.deepEqual([r.status, r.stderr], [1, `reframekit: ${message}\n`], args.join(" "));
    assert.equal(JSON.parse(cli([...args, "--dry-run", "--json"], { cwd }).stdout).refused, message, args.join(" "));
  }
  // A link that stays in the project, on the way, is gone through, and a
  // file reached through one is checked, its reports in the folder given.
  assert.equal(cli([...plan, "--out", "inside/run"], { cwd: project }).status, 0);
  assert.ok(fs.existsSync(path.join(project, "here", "run", "crop.json")));
  assert.doesNotMatch(cli(["check", "out/clips/clip.mp4", "--out", "checked"], { cwd: project }).stderr, /Cannot/);
  assert.ok(fs.existsSync(path.join(project, "checked", "CHECK.md")));
  // The link put there as the check's first look at the file starts.
  const late = path.join(dir, "late-link.js");
  fs.writeFileSync(late, `const cp = require("node:child_process");
const fs = require("node:fs");
for (const name of ["spawn", "spawnSync"]) {
  const real = cp[name];
  cp[name] = (file, args, ...rest) => {
    if (Array.isArray(args) && args.join(" ").includes("film.mp4") && !fs.existsSync("reframekit-check-film")) fs.symlinkSync("../elsewhere", "reframekit-check-film");
    return real(file, args, ...rest);
  };
}
`);
  const r = spawnSync(process.execPath, ["--require", late, CLI, "check", "film.mp4"], { cwd: project, encoding: "utf8" });
  assert.deepEqual([r.status, r.stderr], [1, `reframekit: Cannot write the check to reframekit-check-film: ${own}\n`]);
  assert.deepEqual(fs.readdirSync(elsewhere, { recursive: true }).sort(), there);
});

test("where a path leads is asked of the system alone: Node.js's own fs.realpathSync goes back over a link at a .. in another link's text, and can go on without end", () => {
  const scripts = path.join(__dirname, "..", "skills", "reframekit", "scripts");
  const files = fs.readdirSync(scripts, { recursive: true }).filter((name) => name.endsWith(".js"));
  assert.ok(files.length > 10, String(files.length));
  for (const name of files) assert.doesNotMatch(fs.readFileSync(path.join(scripts, name), "utf8"), /\bfs\.realpath(?:Sync)?\(/, name);
});

test("a run's finished files go through no link that took the place of its folder while it went on, and its hidden folder goes", { skip: process.platform === "win32" && "needs symbolic links" }, () => {
  const { openStage, finishStage, drop } = require("../skills/reframekit/scripts/lib/folder");
  const top = outDir("taken-place");
  const out = path.join(top, "out");
  fs.mkdirSync(out, { recursive: true });
  const rec = openStage(out, { shown: "out" });
  fs.writeFileSync(path.join(rec.stage, "crop.json"), "{}");
  fs.renameSync(out, path.join(top, "elsewhere"));
  fs.symlinkSync("elsewhere", out);
  const start = process.cwd();
  process.chdir(top);
  try {
    assert.throws(() => finishStage(rec), { message: "Cannot write to out: it is a link, and reframekit writes to no folder that is one: give the folder it leads to as --out" });
  } finally {
    process.chdir(start);
    drop(rec);
  }
  assert.deepEqual(fs.readdirSync(path.join(top, "elsewhere")), []);
});

// A run that wrote below the same new folder, and failed, takes that folder away
// again. One that has made nothing there yet makes it anew; one that has its
// hidden folder there has lost that.
test("a folder above the out folder that another run made and took away again is made anew, until the run has its hidden folder there", () => {
  const { openStage, finishStage, drop, wayTo } = require("../skills/reframekit/scripts/lib/folder");
  const top = outDir("made-by-another");
  const out = path.join(top, "new", "out");
  fs.mkdirSync(path.join(top, "new"), { recursive: true });
  const way = wayTo(out);
  assert.equal(way.wrong(), null);
  fs.rmdirSync(path.join(top, "new"));
  const rec = openStage(out, { way });
  fs.writeFileSync(path.join(rec.stage, "crop.json"), "{}");
  finishStage(rec);
  drop(rec);
  assert.deepEqual(fs.readdirSync(out), ["crop.json"]);
  const late = path.join(top, "late", "out");
  fs.mkdirSync(path.join(top, "late"));
  const lost = openStage(late);
  fs.renameSync(path.join(top, "late"), path.join(top, "was"));
  assert.throws(() => finishStage(lost), { message: `Cannot write to ${late}: ${path.join(top, "late")} was moved or removed while the run worked` });
  drop(lost);
  assert.deepEqual(fs.readdirSync(top).sort(), ["new", "was"]);
});

// The way to the folder is held from the nearest one that was there before the
// run, so of a folder the run made itself it knew nothing: the run failed with
// the system's own words for a file that is not there, or of a full disk.
test("a folder the run made itself that is moved, or has another in its place, while it works is told of in the words for one that was there before, also by a run that is stopped", { skip: process.platform === "win32" && "an open folder cannot be moved on Windows" }, () => {
  const { openStage, finishStage, drop } = require("../skills/reframekit/scripts/lib/folder");
  const GONE = "it was moved or removed while the run worked";
  for (const [name, theirs, says] of [["moved", false, GONE], ["another", true, "another folder came in its place while the run worked"]]) {
    const top = outDir(`own-made-${name}`);
    fs.mkdirSync(top, { recursive: true });
    const [out, was] = [path.join(top, "new", "out"), path.join(top, "was")];
    const rec = openStage(out);
    assert.equal(rec.way.wrong(), null);
    fs.writeFileSync(path.join(rec.stage, "crop.json"), "{}");
    fs.renameSync(out, was);
    if (theirs) {
      fs.mkdirSync(out);
      fs.writeFileSync(path.join(out, "mine.txt"), "mine");
    }
    assert.throws(() => finishStage(rec), { message: `Cannot write to ${out}: ${says}` });
    assert.equal(drop(rec).wrong, says);
    // The folder above, which the run made too, goes while it is empty.
    assert.deepEqual(fs.readdirSync(top, { recursive: true }).filter((at) => !at.startsWith(`was${path.sep}`)).sort(), theirs ? ["new", path.join("new", "out"), path.join("new", "out", "mine.txt"), "was"] : ["was"]);
  }
  // As a run of the command says it, by an ffmpeg that moves the folder as it
  // is to write there, and that stops the run then.
  const { ffmpegPath } = require("../skills/reframekit/scripts/lib/ffmpeg");
  for (const stopped of [false, true]) {
    const top = outDir(`own-made-run-${stopped}`);
    fs.mkdirSync(top, { recursive: true });
    const [out, was, fake] = ["out", "was", "ffmpeg"].map((name) => path.join(top, name));
    fs.writeFileSync(fake, `#!/bin/sh\ncase "$*" in *.reframekit-*) if [ -d '${out}' ]; then mv '${out}' '${was}'; ${stopped ? "kill -TERM $PPID; sleep 5;" : ""} fi;; esac\nexec '${ffmpegPath()}' "$@"\n`, { mode: 0o755 });
    const r = cli([fixture("twoShots"), "--for", "180x320", "--out", out], { env: { ...process.env, FFMPEG_PATH: fake } });
    assert.ok(r.stderr.includes(stopped ? `stopped by SIGTERM, and nothing more was written to ${out}: ${GONE}\n` : `reframekit: Cannot write to ${out}: ${GONE}\n`), r.stderr);
    assert.ok(fs.existsSync(was) && !fs.existsSync(out), r.stderr);
  }
});

// Linux says where an open folder is with each name as it was first looked up,
// on a disk that ignores letter case in whatever letters that was: the hidden
// folder of a run going on in out/ was taken for a killed one's by a run given
// OUT, which removed it.
test("a run going on is known by the folder it holds open, whatever letters Linux says that folder's path in", { skip: process.platform !== "linux" && "/proc is Linux's" }, () => {
  const { holds } = require("../skills/reframekit/scripts/lib/folder");
  const stage = path.join(outDir("letters"), ".reframekit-ab12cd34");
  fs.mkdirSync(stage, { recursive: true });
  const { readlinkSync } = fs;
  const fd = fs.openSync(stage, "r");
  fs.readlinkSync = (at, ...rest) => {
    const text = readlinkSync(at, ...rest);
    return String(at).startsWith("/proc/") ? text.toUpperCase() : text;
  };
  try {
    assert.equal(holds(process.pid, stage), true);
    fs.closeSync(fd);
    assert.equal(holds(process.pid, stage), false);
  } finally {
    fs.readlinkSync = readlinkSync;
  }
});

test("the removal of a killed run's hidden folder deletes nothing outside it when a folder in it turns into a link while it goes, and leaves one that another user made", { skip: process.platform === "win32" }, () => {
  const out = outDir("swapped");
  const plan = (env = {}, ...preload) => spawnSync(process.execPath, [...preload, CLI, fixture("twoShots"), "--for", "360x640", "--plan", "--out", out], { encoding: "utf8", env: { ...process.env, ...env } });
  assert.equal(plan().status, 0);
  const victim = outDir("swapped-victim");
  const held = ["a.txt", "folder/b.txt", "folder/deep/c.txt", "folder/deep/f.txt"];
  fs.mkdirSync(path.join(victim, "folder", "deep"), { recursive: true });
  for (const name of held) fs.writeFileSync(path.join(victim, name), "precious");
  const dead = Number(spawnSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"], { encoding: "utf8" }).stdout);
  const left = path.join(out, ".reframekit-Zz9Yy8");
  const plant = () => {
    fs.mkdirSync(path.join(left, "x", "folder", "deep"), { recursive: true });
    fs.writeFileSync(path.join(left, "x", "folder", "deep", "f.txt"), "planted");
    fs.writeFileSync(path.join(left, ".owner"), JSON.stringify({ pid: dead, host: os.hostname(), dir: out }));
  };
  // Puts a link to the victim in the place of `x`, at the moment after the
  // first look at it, after the first look into it, or right before a file
  // in it goes, which only a removal by descriptor stands.
  const swap = path.join(dir, "swapped.js");
  fs.writeFileSync(swap, `
    const fs = require("node:fs");
    const path = require("node:path");
    const at = path.join(process.env.SWAP_LEFT, "x");
    const real = { lstatSync: fs.lstatSync, readdirSync: fs.readdirSync, statSync: fs.statSync, renameSync: fs.renameSync, symlinkSync: fs.symlinkSync };
    let done = false;
    const swapped = () => {
      done = true;
      real.renameSync(at, process.env.SWAP_AWAY);
      real.symlinkSync(process.env.SWAP_VICTIM, at);
    };
    const { rmSync } = fs;
    fs.rmSync = function (p, ...rest) {
      if (process.env.SWAP_AFTER === "none" && !done && path.basename(p) === "f.txt") swapped();
      return rmSync(p, ...rest);
    };
    // Whether \`p\` is the folder x, a folder read by its descriptor too.
    const look = process.env.SWAP_AFTER === "lstatSync" ? real.lstatSync : real.statSync;
    const same = (p) => {
      try {
        const [a, b] = [look(p, { bigint: true }), real.lstatSync(at, { bigint: true })];
        return a.ino === b.ino && a.dev === b.dev;
      } catch {
        return false;
      }
    };
    if (process.env.SWAP_AFTER !== "none") fs[process.env.SWAP_AFTER] = function (p, ...rest) {
      const hit = !done && same(p);
      const got = real[process.env.SWAP_AFTER](p, ...rest);
      if (hit) swapped();
      return got;
    };
    process.on("exit", () => fs.writeSync(2, done ? "swapped\\n" : "never swapped\\n"));
  `);
  for (const after of ["lstatSync", "readdirSync", ...(process.platform === "linux" && fs.existsSync("/proc/self/fd") ? ["none"] : [])]) {
    plant();
    const r = plan({ SWAP_LEFT: left, SWAP_AFTER: after, SWAP_AWAY: outDir(`swapped-${after}`), SWAP_VICTIM: victim }, "--require", swap);
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /^swapped$/m, after);
    for (const name of held) assert.equal(fs.existsSync(path.join(victim, name)) && fs.readFileSync(path.join(victim, name), "utf8"), "precious", `${after}: ${name}`);
    // What is left of it is gone by the end of the next run at the latest.
    assert.equal(plan().status, 0);
    assert.ok(!fs.existsSync(left), after);
  }
  // One of another user: this process is told it is someone else.
  plant();
  const other = path.join(dir, "other-user.js");
  fs.writeFileSync(other, "const mine = process.getuid();\nprocess.getuid = () => mine + 1;\n");
  const r = plan({}, "--require", other);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.readFileSync(path.join(left, "x", "folder", "deep", "f.txt"), "utf8"), "planted");
  assert.equal(plan().status, 0);
  assert.ok(!fs.existsSync(left));
});
