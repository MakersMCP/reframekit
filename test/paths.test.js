"use strict";

// The paths reframekit takes are held, before any work, to what the system
// takes: no path of more than 4095 bytes, as Linux's PATH_MAX of 4096
// counts the NUL that ends it, no name of more than 255 characters, and room
// left in a folder for the longest path reframekit makes in it
// (lib/paths.js). A path or a name past them is refused in
// reframekit's words, by build() as it is given and, once the folder
// reframekit runs in is put before a relative one, as the parameters are
// taken, so a --params-once file stays as it was and a dry run is refused
// as the run is; a name its own disk does not take, as ext4 takes 255 bytes
// and NTFS 255 characters, is refused once they are taken, before any work,
// in a dry run too. Never in Node's words, never as a file that is not
// there, and never with a hidden folder left behind. Each bound is held at
// its edge, with é (two bytes) and an emoji (four) in the names, by flags
// and by --params-once.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { spawnSync } = require("node:child_process");
const { fixture, cli, outDir, CLI } = require("./helpers");
const { cut } = require("../skills/reframekit/scripts/lib/params");
const { PATH_MOST, NAME_MOST, RUN_ROOM, STAGE_ROOM, OUT_ROOM, OUT_MOST, REPORT_ROOM, REPORT_MOST } = require("../skills/reframekit/scripts/lib/paths");

// Whether the disk of `folder` takes `name`, asked as the kit asks it.
function takes(folder, name) {
  try {
    fs.lstatSync(path.join(folder, name));
  } catch (err) {
    return err.code === "ENOENT";
  }
  return true;
}

const posix = process.platform === "win32" ? "Windows counts the characters of a path" : false;
const linux = process.platform === "linux" ? false : "only Linux takes paths of 4,095 bytes, a Mac 1,023";
const bytes = (s) => Buffer.byteLength(s);

// A name of exactly `size` bytes, ending in `end`: é, an emoji and a
// letter in turn, then letters to the size.
const PATTERN = ["é", "😀", "d"];
function nameOf(size, end = "") {
  let s = "";
  for (let i = 0; bytes(s + PATTERN[i % 3] + end) <= size - 4; i++) s += PATTERN[i % 3];
  while (bytes(s + end) < size) s += "a";
  return s + end;
}

// A whole path of exactly `size` bytes in `root`, its names of é, emoji
// and letters, the last ending in `end`; the folders above the last made.
function pathOf(root, size, end = "") {
  let p = root;
  while (size - bytes(p) - 1 > NAME_MOST) p = path.join(p, nameOf(Math.min(250, size - bytes(p) - 1 - 1 - 100)));
  const whole = path.join(p, nameOf(size - bytes(p) - 1, end));
  assert.equal(bytes(whole), size);
  fs.mkdirSync(path.dirname(whole), { recursive: true });
  return whole;
}

// The first line reframekit printed on stderr.
const first = (text) => String(text).split("\n")[0];
// What a run left in `dir`: its hidden folders, and the passing names of a
// check's reports.
const hidden = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.startsWith(".reframekit-") || /^\.(check\.json|CHECK\.md)-/.test(n)) : []);

// A run by --params-once of `params`, from `cwd`, of a file job.json in
// `dir`, named from `cwd` where it is that folder: the file is left where
// the run is refused. `named` is the file as given.
function once(params, cwd, dir = cwd) {
  const file = path.join(dir, "job.json");
  fs.writeFileSync(file, JSON.stringify(params));
  const named = dir === cwd ? "job.json" : file;
  const r = cli(["--params-once", named], { cwd });
  return { ...r, left: fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null, file, named };
}

test("the bounds are counted from the code: a path takes 4095 bytes, a name 255, the out folder leaves 542 bytes for what a run makes in it and a check's folder 21", () => {
  assert.deepEqual([PATH_MOST, NAME_MOST, OUT_ROOM, OUT_MOST, REPORT_ROOM, REPORT_MOST], [4095, 255, 542, 3553, 21, 4074]);
  // The hidden folder's name, as folder.js makes it, and the passing names
  // of a check's reports, as check.js writes them.
  const { STAGE } = require("../skills/reframekit/scripts/lib/folder");
  assert.equal(STAGE, ".reframekit-");
  const folder = fs.readFileSync(path.join(path.dirname(CLI), "lib", "folder.js"), "utf8");
  assert.match(folder, /STAGE \+ crypto\.randomBytes\(4\)\.toString\("hex"\)/);
  // The two names a run gives for a moment, to learn from the disk whose a file
  // is there and what a folder is open to, take less than its own longest one.
  for (const [name, at] of [["/.earlier/.tmp", 'path.join(into(held, at, name), ".tmp")'], ["/.open", 'path.join(way, ".open")']]) {
    assert.ok(folder.includes(at), at);
    assert.ok(STAGE_ROOM + name.length < RUN_ROOM, name);
  }
  assert.match(fs.readFileSync(path.join(path.dirname(CLI), "lib", "check.js"), "utf8"), /const file = `\.\$\{name\}-\$\{crypto\.randomBytes\(4\)\.toString\("hex"\)\}`;/);
  assert.match(fs.readFileSync(path.join(path.dirname(CLI), "lib", "render.js"), "utf8"), /passlog: `pass-\$\{job\.id\}`/);
});

test("--out at its bound, 3553 bytes as a whole path with é and emoji in its names, plans and renders, and a render that sets aside a check's folder of a 255 byte name holding a file of 255 bytes more leaves nothing behind; at 3554 bytes, and at 4049 and 4067 as 0.2.0 failed at, it is refused before any work, a dry run too, by flags and by --params-once, whose file is left, as given or once the folder reframekit runs in is put before it", { skip: linux }, () => {
  const video = fixture("twoShots");
  const root = outDir("out-edge");
  const out = pathOf(path.join(root, "a"), OUT_MOST);
  const plan = cli([video, "--for", "180x320", "--plan", "--out", out]);
  assert.equal(plan.status, 0, plan.stderr);
  assert.ok(fs.existsSync(path.join(out, "crop.json")));
  const render = cli([video, "--for", "180x320", "--out", out]);
  assert.equal(render.status, 0, render.stderr);
  assert.ok(fs.existsSync(path.join(out, "180x320.mp4")));
  // The check of the file the render made, in a folder of its own whose
  // name takes 255 bytes in letters alone, as a run knows a check's folder
  // by (folder.js CHECKS), here 59 of four bytes each and an é, and which
  // holds a file macOS's own of 255 more: the next render sets that folder
  // aside in its hidden folder, at the longest path a run makes, 4095 bytes,
  // and removes it.
  const check = path.join(out, `reframekit-check-${"\u{20bb7}".repeat(59)}é`);
  assert.equal(bytes(path.basename(check)), NAME_MOST);
  fs.mkdirSync(check);
  fs.writeFileSync(path.join(check, "check.json"), JSON.stringify({ reframekit: "0.2.0", checked: "../180x320.mp4" }));
  fs.writeFileSync(path.join(check, `._${nameOf(NAME_MOST - 2)}`), "");
  assert.equal(bytes(path.join(out, ".reframekit-00000000", ".earlier", path.basename(check), `._${nameOf(NAME_MOST - 2)}`)), PATH_MOST);
  const again = cli([video, "--for", "180x320", "--out", out]);
  assert.equal(again.status, 0, again.stderr);
  assert.ok(!fs.existsSync(check), "the check's folder was set aside and removed");
  assert.deepEqual(hidden(out), []);
  // One byte past it, and the out folders of 4049 and 4067 bytes, where
  // 0.2.0 failed as a disk full and left its hidden folder.
  const words = (given, size, relative = false) => `--out takes a folder of at most ${OUT_MOST} bytes as a whole path, so that what reframekit makes in it, up to ${OUT_ROOM} bytes more, stays within the ${PATH_MOST} bytes a path may have, and ${cut(given)} is ${size} bytes${relative ? " once the folder reframekit runs in is put before it" : ""}. Pick a folder of a shorter path with --out.`;
  for (const size of [OUT_MOST + 1, 4049, 4067]) {
    const over = pathOf(path.join(root, `b${size}`), size);
    for (const args of [[video, "--for", "180x320", "--plan", "--out", over], [video, "--for", "180x320", "--dry-run", "--out", over]]) {
      const r = cli(args);
      assert.equal(r.status, 2, r.stderr);
      assert.equal(first(r.stderr), `reframekit: ${words(over, size)}`);
    }
    const p = once({ video, for: "180x320", plan: true, out: over }, path.dirname(over));
    assert.equal(p.status, 2, p.stderr);
    assert.equal(p.stderr, `reframekit: ${words(over, size).slice(0, -1)}, and job.json was left as it was.\n`);
    assert.ok(p.left);
    assert.ok(!fs.existsSync(over));
    assert.deepEqual(hidden(path.dirname(over)), []);
  }
  // Relative, from a folder of 3551 bytes: "o" is 3553 bytes from there,
  // "oo" 3554.
  const here = pathOf(path.join(root, "c"), OUT_MOST - 2);
  fs.mkdirSync(here);
  const near = cli([video, "--for", "180x320", "--plan", "--out", "o"], { cwd: here });
  assert.equal(near.status, 0, near.stderr);
  assert.deepEqual(hidden(path.join(here, "o")), []);
  for (const args of [[video, "--for", "180x320", "--plan", "--out", "oo"], [video, "--dry-run", "--out", "oo"]]) {
    const far = cli(args, { cwd: here });
    assert.equal(far.status, 2, far.stderr);
    assert.equal(first(far.stderr), `reframekit: ${words("oo", OUT_MOST + 1, true)}`);
  }
  const p = once({ video, for: "180x320", plan: true, out: "oo" }, here);
  assert.equal(p.stderr, `reframekit: ${words("oo", OUT_MOST + 1, true).slice(0, -1)}, and job.json was left as it was.\n`);
  assert.ok(!fs.existsSync(path.join(here, "oo")));
});

test("a name in a path a run or a check takes is held to what its own disk takes, here 255 bytes, é two and an emoji four, and to 255 characters: one of 255 bytes is taken, one of 256 told by the disk before any work, a dry run too, once the parameters are taken, and one of 256 characters refused as they are read, whose file is left, for the video, --out, --brand, --crop, --steps, --cuts, the folder or file to check, the check's --out and --captions, by flags and by --params-once", { skip: posix }, (t) => {
  if (takes(os.tmpdir(), "é".repeat(128))) return t.skip("the disk of the temp folder takes a name of 256 bytes");
  const video = fixture("twoShots");
  const root = outDir("names");
  fs.mkdirSync(root, { recursive: true });
  // A crop.json of the video, from a plan.
  const planned = path.join(root, "planned");
  const plan = cli([video, "--for", "180x320", "--plan", "--out", planned]);
  assert.equal(plan.status, 0, plan.stderr);
  const contents = {
    video: fs.readFileSync(video),
    crop: fs.readFileSync(path.join(planned, "crop.json")),
    steps: JSON.stringify({ kind: "demo", video: { file: "film.mp4", width: 640, height: 360, duration: 4 }, pages: [], steps: [] }),
    cuts: "[1.5]",
    brand: JSON.stringify({ colors: [{ hex: "#112233", role: "surface" }] }),
    captions: "1\n00:00:00,000 --> 00:00:01,000\nhi\n",
  };
  const ends = { video: ".mp4", crop: ".json", steps: ".json", cuts: ".json", brand: ".json", captions: ".srt", target: ".mp4" };
  const labels = { video: "The video's path", target: "The path of the folder or file to check", out: "--out" };
  const file = "No file can have such a name: give the path of one that is there.";
  // Of 255 bytes, of 256, and of 256 characters, which are more bytes still.
  for (const size of [NAME_MOST, NAME_MOST + 1, "characters"]) {
    const at = path.join(root, String(size));
    fs.mkdirSync(at, { recursive: true });
    const named = (key) => {
      const end = ends[key] || "";
      if (size !== "characters") return path.join(at, `${key}-${nameOf(size - bytes(key) - 1, end)}`);
      const name = `${key}-${"é".repeat(NAME_MOST + 1 - key.length - 1 - end.length)}${end}`;
      assert.equal(name.length, NAME_MOST + 1);
      return path.join(at, name);
    };
    const cases = {
      video: { video: named("video") },
      out: { video, out: named("out") },
      brand: { video, brand: named("brand") },
      crop: { video, crop: named("crop") },
      steps: { video, steps: named("steps") },
      cuts: { video, cuts: named("cuts") },
      target: { command: "check", target: named("target") },
      "check out": { command: "check", target: video, out: named("out") },
      captions: { command: "check", target: video, captions: named("captions") },
    };
    if (size === NAME_MOST) {
      for (const key of ["video", "crop", "steps", "cuts", "brand", "captions"]) fs.writeFileSync(named(key), contents[key]);
      fs.copyFileSync(video, named("target"));
    }
    for (const [key, params] of Object.entries(cases)) {
      const option = key === "check out" ? "out" : key;
      const what = labels[option] || `The path --${option} gives`;
      const held = size === "characters" ? `${NAME_MOST + 1} characters, longer than the ${NAME_MOST} a disk takes in one name` : `${size} bytes, longer than its disk takes`;
      const words = `${what} holds a name of ${held}: ${cut(path.basename(params[option]))}. ${option === "out" ? "Pick another folder with --out." : file}`;
      const args = params.command === "check" ? ["check", ...(params.out ? ["--out", params.out] : []), ...(params.captions ? ["--captions", params.captions] : []), "--dry-run", "--json", "--", params.target] : ["--for", "180x320", ...["out", "brand", "crop", "steps", "cuts"].flatMap((k) => (params[k] ? [`--${k}`, params[k]] : [])), "--dry-run", "--json", "--", params.video];
      const r = cli(args, { cwd: root });
      const p = once({ ...params, "dry-run": true, json: true, ...(params.command ? {} : { for: "180x320" }) }, root);
      if (size === NAME_MOST) {
        // Taken: the dry run reads every file given, and finds nothing to
        // stop on.
        for (const [how, run] of [["flags", r], ["params", p]]) {
          assert.equal(run.status, 0, `${key} ${how}: ${run.stderr}`);
          assert.equal(JSON.parse(run.stdout).ok, true, `${key} ${how}: ${run.stdout}`);
        }
        assert.equal(p.left, null, key);
      } else {
        assert.equal(r.status, 2, `${key}: ${r.stderr}`);
        assert.deepEqual(JSON.parse(r.stdout), { ok: false, error: words }, key);
        assert.equal(p.status, 2, `${key}: ${p.stderr}`);
        assert.deepEqual(JSON.parse(p.stdout), { ok: false, error: `${words.slice(0, -1)}, and job.json was ${size === "characters" ? "left as it was" : "removed"}.` }, key);
        assert.equal(p.left !== null, size === "characters", key);
      }
    }
  }
});

// Windows says of such a name only that nothing is there, and mkdir refused it
// (EINVAL) once the run's work was done.
test("on Windows an --out with a name that holds one of < > : \" | ? * or a control character, which Windows takes in none, is refused, itself or a folder on the way not made yet, and one that ends in a dot or a blank, NUL and a file to read are not", () => {
  const { diskRefused } = require("../skills/reframekit/scripts/lib/paths");
  const root = outDir("odd-names");
  fs.mkdirSync(root, { recursive: true });
  const said = (given, folder = true) => diskRefused(folder ? "--out" : "The video", given, { folder, fix: "Shorter.", nameFix: "Pick another folder with --out." })?.message;
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  try {
    Object.defineProperty(process, "platform", { ...platform, value: "win32" });
    for (const [sign, words] of [...[...'<>:"|?*'].map((each) => [each, `a ${each}`]), ["\n", "a control character"], ["\x1f", "a control character"]]) {
      for (const out of [path.join(root, `take ${sign} one`), path.join(root, "made", `take ${sign}`, "cut")]) assert.equal(said(out), `--out holds a name with ${words} in it, which Windows takes in no name. Pick another folder with --out.`);
    }
    for (const name of ["cut", path.join("ends. ", "NUL"), "aux.txt", "a&b (1)%;'", "\u7f16\u66f2"]) assert.equal(said(path.join(root, name)), undefined, name);
    assert.equal(said(path.join(root, "take: one.mp4"), false), undefined);
  } finally {
    Object.defineProperty(process, "platform", platform);
  }
  if (process.platform !== "win32") assert.equal(said(path.join(root, "take: one?")), undefined);
});

test("a name its own disk does not take is told right under the nearest folder that is there, for an --out still to be made as well, whose folders are not made, and a whole path the system takes none of is told as one", { skip: posix }, (t) => {
  if (takes(os.tmpdir(), "日".repeat(99))) return t.skip("the disk of the temp folder takes a name of 297 bytes");
  const video = fixture("twoShots");
  const root = outDir("far-names");
  fs.mkdirSync(root, { recursive: true });
  const over = "日".repeat(99);
  for (const out of [over, path.join("new", over, "out"), path.join(root, "new", "of it", over)]) {
    for (const extra of [[], ["--dry-run"]]) {
      const r = cli([video, "--for", "180x320", ...extra, "--out", out], { cwd: root });
      assert.equal(r.status, 2, r.stderr);
      assert.equal(first(r.stderr), `reframekit: --out holds a name of 297 bytes, longer than its disk takes: ${cut(over)}. Pick another folder with --out.`);
    }
  }
  assert.deepEqual(fs.readdirSync(root), [], "no folder made");
  // A disk that takes the names and a system that takes no path so long, as
  // macOS takes none of 1024 bytes: asked in a node whose lstat says so. A
  // name the disk takes, of 250 bytes, was told as longer than its disk
  // takes where the folder it goes in is so deep that the whole path is past
  // that bound.
  const script = path.join(root, "whole.js");
  fs.writeFileSync(script, `"use strict";
const fs = require("node:fs");
const real = fs.lstatSync;
fs.lstatSync = (p, ...rest) => {
  if (Buffer.byteLength(String(p)) > 1023) throw Object.assign(new Error("ENAMETOOLONG: name too long"), { code: "ENAMETOOLONG" });
  return real(p, ...rest);
};
const { diskRefused } = require(process.argv[2]);
const long = "/" + Array(8).fill("p".repeat(140)).join("/");
const told = (given) => {
  const refused = diskRefused("--out", given, { own: 53, fix: "Pick a folder of a shorter path with --out.", nameFix: "Pick another folder with --out." });
  return refused && refused.message;
};
const [deep] = process.argv.slice(3);
console.log(JSON.stringify([long, long.slice(0, 970), long.slice(0, 971), deep + "/" + "n".repeat(222), deep + "/" + "n".repeat(169), deep + "/" + "n".repeat(170)].map(told)));
`);
  const deep = pathOf(root, 800);
  fs.mkdirSync(deep);
  const r = spawnSync(process.execPath, [script, path.join(path.dirname(CLI), "lib", "paths.js"), deep], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  const past = (bytes, given) => `--out is ${bytes} bytes as a whole path, ${bytes + 53} with what reframekit makes in it, longer than the system takes: ${cut(given)}. Pick a folder of a shorter path with --out.`;
  assert.deepEqual(JSON.parse(r.stdout), [past(1128, `/${"p".repeat(140)}`), null, past(971, `/${"p".repeat(140)}`), past(1023, deep), null, past(971, deep)]);
});

test("a file to read under a folder that is not there is said not to be there, whatever its name, as that folder can be a disk's that is not mounted, which may take the name, while each folder an --out is still to make is held to the disk it would be on", { skip: posix }, (t) => {
  if (takes(os.tmpdir(), "é".repeat(140))) return t.skip("the disk of the temp folder takes a name of 280 bytes");
  const video = fixture("twoShots");
  const root = outDir("not-mounted");
  fs.mkdirSync(root, { recursive: true });
  const far = (end) => path.join("disk", `${"é".repeat(140)}${end}`);
  const plan = ["--for", "180x320", "--plan"];
  for (const [args, name] of [
    [[...plan, "--", far(".mp4")], far(".mp4")],
    ...["steps", "cuts", "crop", "brand"].map((option) => [[...plan, `--${option}`, far(".json"), "--", video], far(".json")]),
    [["check", "--", far(".mp4")], far(".mp4")],
    [["check", "--captions", far(".srt"), "--", video], far(".srt")],
  ]) {
    const r = cli(args, { cwd: root });
    assert.equal(first(r.stderr), `reframekit: Cannot read ${name}: no such file`, args.join(" "));
    assert.notEqual(r.status, 0);
    const dry = cli([...args.slice(0, args.indexOf("--")), "--dry-run", "--json", ...args.slice(args.indexOf("--"))], { cwd: root });
    const { refused, error } = JSON.parse(dry.stdout);
    assert.equal(refused || error, `Cannot read ${name}: no such file`, args.join(" "));
  }
  const r = cli([...plan, "--out", far(""), "--", video], { cwd: root });
  assert.equal(first(r.stderr), `reframekit: --out holds a name of 280 bytes, longer than its disk takes: ${cut("é".repeat(140))}. Pick another folder with --out.`);
  assert.deepEqual(fs.readdirSync(root), []);
});

test("on an NTFS disk, which takes 255 characters in a name on Linux too, a video in a folder named in 99 Japanese letters is planned into a folder of 255 letters of two bytes, as with 0.2.0", { skip: ["mkntfs", "ntfs-3g", "fusermount"].some((tool) => spawnSync("sh", ["-c", `command -v ${tool}`]).status !== 0) && "mkntfs, ntfs-3g or fusermount is not on this system" }, (t) => {
  const root = outDir("ntfs-names");
  const image = path.join(root, "names.img");
  const mount = path.join(root, "disk");
  fs.mkdirSync(mount, { recursive: true });
  fs.closeSync(fs.openSync(image, "w"));
  fs.truncateSync(image, 24 * 1048576);
  const formatted = spawnSync("mkntfs", ["-F", "-f", "-Q", image], { encoding: "utf8" });
  assert.equal(formatted.status, 0, formatted.stderr);
  const mounted = spawnSync("ntfs-3g", ["-o", `uid=${process.getuid()},gid=${process.getgid()}`, image, mount], { encoding: "utf8" });
  if (mounted.status !== 0) return t.skip(`ntfs-3g could not mount the image here: ${mounted.stderr.trim()}`);
  try {
    const start = path.join(mount, "日".repeat(99));
    fs.mkdirSync(start);
    fs.copyFileSync(fixture("twoShots"), path.join(start, "a.mp4"));
    for (const out of ["é".repeat(255), path.join(mount, "\u{1f600}".repeat(127), "日".repeat(255))]) {
      const r = cli(["a.mp4", "--for", "180x320", "--plan", "--out", out], { cwd: start });
      assert.equal(r.status, 0, r.stderr);
      assert.ok(fs.existsSync(path.join(path.resolve(start, out), "crop.json")), out);
    }
    const over = cli(["a.mp4", "--for", "180x320", "--plan", "--out", "é".repeat(256)], { cwd: start });
    assert.equal(over.status, 2, over.stderr);
    assert.equal(first(over.stderr), `reframekit: --out holds a name of 256 characters, longer than the 255 a disk takes in one name: ${cut("é".repeat(256))}. Pick another folder with --out.`);
  } finally {
    spawnSync("fusermount", ["-u", "-z", mount]);
  }
});

test("a web address given for a file is said to be no file, however long a part of it, as a signed one's query is, and is never told as a name a disk does not take; given as --out it is a folder's path, whose names are held as any folder's", () => {
  const root = outDir("addresses");
  fs.mkdirSync(root, { recursive: true });
  for (const address of [`https://cdn.example/v/clip.mp4?sig=${"a".repeat(300)}`, `https://cdn.example/${"é".repeat(300)}.mp4`]) {
    const r = cli([address, "--for", "180x320"], { cwd: root });
    assert.equal(r.status, 1, r.stderr);
    assert.match(first(r.stderr), /^reframekit: Cannot read https:\/\/cdn\.example\/.*: no such file/);
  }
  // Given as the folder to write in, it is a folder's path in the one the
  // run starts in, whose names are a disk's.
  const video = fixture("twoShots");
  const long = `https://cdn.example/${"a".repeat(NAME_MOST + 1)}`;
  for (const args of [[video, "--for", "180x320", "--out", long], [video, "--for", "180x320", "--dry-run", "--out", long], ["check", video, "--out", long]]) {
    const r = cli(args, { cwd: root });
    assert.equal(r.status, 2, r.stderr);
    assert.equal(first(r.stderr), `reframekit: --out holds a name of 256 characters, longer than the 255 a disk takes in one name: ${cut("a".repeat(NAME_MOST + 1))}. Pick another folder with --out.`);
  }
  if (!takes(os.tmpdir(), "日".repeat(99))) {
    const r = cli([video, "--for", "180x320", "--out", `https://cdn.example/${"日".repeat(99)}`], { cwd: root });
    assert.equal(r.status, 2, r.stderr);
    assert.equal(first(r.stderr), `reframekit: --out holds a name of 297 bytes, longer than its disk takes: ${cut("日".repeat(99))}. Pick another folder with --out.`);
  }
  assert.deepEqual(fs.readdirSync(root), [], "no folder made");
});

test("a file a run or a check reads, the video, --crop, --steps, --cuts, --brand, --captions and the file to check, is read at 4095 bytes as a whole path, and at 4096 refused before any work, a dry run too, as given or once the folder reframekit runs in is put before a relative path, by flags and by --params-once, whose file is left", { skip: linux }, () => {
  const video = fixture("twoShots");
  const root = outDir("files-edge");
  const planned = path.join(outDir("files-edge-plan"));
  const plan = cli([video, "--for", "180x320", "--plan", "--out", planned]);
  assert.equal(plan.status, 0, plan.stderr);
  const contents = {
    video: fs.readFileSync(video),
    crop: fs.readFileSync(path.join(planned, "crop.json")),
    steps: JSON.stringify({ kind: "demo", video: { file: "film.mp4", width: 640, height: 360, duration: 4 }, pages: [], steps: [] }),
    cuts: "[1.5]",
    brand: JSON.stringify({ colors: [{ hex: "#112233", role: "surface" }] }),
    captions: "1\n00:00:00,000 --> 00:00:01,000\nhi\n",
    target: fs.readFileSync(video),
  };
  const ends = { video: ".mp4", crop: ".json", steps: ".json", cuts: ".json", brand: ".json", captions: ".srt", target: ".mp4" };
  const out = path.join(root, "out");
  const argsOf = (key, value) =>
    key === "target" ? ["check", "--out", out, "--dry-run", "--json", "--", value] : key === "captions" ? ["check", "--out", out, "--captions", value, "--dry-run", "--json", "--", video] : key === "video" ? ["--for", "180x320", "--out", out, "--dry-run", "--json", "--", value] : ["--for", "180x320", "--out", out, `--${key}`, value, "--dry-run", "--json", "--", video];
  const paramsOf = (key, value) => ({ ...(key === "target" ? { command: "check", target: value } : key === "captions" ? { command: "check", target: video, captions: value } : { video: key === "video" ? value : video, for: "180x320", ...(key === "video" ? {} : { [key]: value }) }), out, "dry-run": true, json: true });
  for (const key of Object.keys(contents)) {
    // At 4095 bytes as a whole path, read; the check of a file there writes
    // its reports in --out.
    const at = pathOf(path.join(root, `${key}-a`), PATH_MOST, ends[key]);
    fs.writeFileSync(at, contents[key]);
    const taken = cli(argsOf(key, at));
    assert.equal(taken.status, 0, `${key}: ${taken.stderr}`);
    assert.equal(JSON.parse(taken.stdout).ok, true, `${key}: ${taken.stdout}`);
    // At 4096, as given: no file's path can be that long.
    const over = pathOf(path.join(root, `${key}-b`), PATH_MOST + 1, ends[key]);
    const given = key === "video" ? "The video's path is" : key === "target" ? "The path of the folder or file to check is" : `--${key} takes ${key === "cuts" ? "seconds or a path" : "a path"}, and was given`;
    const words = `${given} ${PATH_MOST + 1} bytes, longer than any file's path can be: ${cut(over)}`;
    const r = cli(argsOf(key, over));
    assert.equal(r.status, 2, `${key}: ${r.stderr}`);
    assert.deepEqual(JSON.parse(r.stdout), { ok: false, error: words }, key);
    // Relative, from a folder whose whole path takes 4092 bytes: x.ext is
    // 4095 bytes from there and xx.ext 4096, the first read, the second
    // refused once the folder is put before it.
    const here = pathOf(path.join(root, `${key}-c`), PATH_MOST - 1 - bytes(`x${ends[key]}`));
    fs.mkdirSync(here);
    fs.writeFileSync(path.join(here, `x${ends[key]}`), contents[key]);
    const near = cli(argsOf(key, `x${ends[key]}`), { cwd: here });
    assert.equal(near.status, 0, `${key}: ${near.stderr}`);
    assert.equal(JSON.parse(near.stdout).ok, true, `${key}: ${near.stdout}`);
    const what = key === "video" ? "The video's path" : key === "target" ? "The path of the folder or file to check" : `The path --${key} gives`;
    const far = `${what} is ${PATH_MOST + 1} bytes once the folder reframekit runs in is put before it, longer than the ${PATH_MOST} bytes a path may have: xx${ends[key]}. Move it to a folder of a shorter path.`;
    const f = cli(argsOf(key, `xx${ends[key]}`), { cwd: here });
    assert.equal(f.status, 2, `${key}: ${f.stderr}`);
    assert.deepEqual(JSON.parse(f.stdout), { ok: false, error: far }, key);
    const p = once(paramsOf(key, `xx${ends[key]}`), here, root);
    assert.equal(p.status, 2, `${key}: ${p.stderr}`);
    assert.deepEqual(JSON.parse(p.stdout), { ok: false, error: `${far.slice(0, -1)}, and ${cut(p.named)} was left as it was.` }, key);
    assert.ok(p.left, key);
  }
  // A plan of the video at 4095 bytes, which ffprobe and ffmpeg read.
  const run = cli([pathOf(path.join(root, "video-a"), PATH_MOST, ".mp4"), "--for", "180x320", "--plan", "--out", path.join(root, "planned")]);
  assert.equal(run.status, 0, run.stderr);
});

test("a folder --brand names, a folder to check and the folder a check of a file writes in are held once reframekit reads which they are: brand.json and _brand.yml, formats.json and the check's reports at 4095 bytes are read and written, and past it the run and its dry run stop before any work, saying why", { skip: linux }, () => {
  const video = fixture("twoShots");
  const root = outDir("folders-edge");
  const brand = JSON.stringify({ colors: [{ hex: "#112233", role: "surface" }] });
  // A brand kit's folder of 4084 bytes: its brand.json takes 4095.
  const kit = pathOf(path.join(root, "kit-a"), PATH_MOST - "/brand.json".length);
  fs.mkdirSync(kit);
  fs.writeFileSync(path.join(kit, "brand.json"), brand);
  const taken = cli([video, "--for", "180x320", "--brand", kit, "--out", path.join(root, "o1"), "--dry-run", "--json"]);
  assert.equal(taken.status, 0, taken.stderr);
  assert.equal(JSON.parse(taken.stdout).ok, true, taken.stdout);
  const deeper = pathOf(path.join(root, "kit-b"), PATH_MOST - "/brand.json".length + 1);
  fs.mkdirSync(deeper);
  const brandWords = `Cannot read the brand kit in ${deeper}: its brand.json or _brand.yml would be ${PATH_MOST + 1} bytes as a whole path, longer than the ${PATH_MOST} bytes a path may have. Move the brand kit to a folder of a shorter path.`;
  const dry = cli([video, "--for", "180x320", "--brand", deeper, "--out", path.join(root, "o2"), "--dry-run", "--json"]);
  assert.equal(dry.status, 0, dry.stderr);
  assert.equal(JSON.parse(dry.stdout).refused, brandWords);
  const run = cli([video, "--for", "180x320", "--brand", deeper, "--plan", "--out", path.join(root, "o2")]);
  assert.equal(run.status, 1, run.stderr);
  assert.equal(run.stderr, `reframekit: ${brandWords}\n`);
  assert.ok(!fs.existsSync(path.join(root, "o2")));
  // A reframekit folder of 4074 bytes, made by a render elsewhere and moved
  // there: its check writes its reports at 4095 bytes; at 4075 it stops.
  // Moved on deeper, its files' paths pass 4095 bytes, which no removal
  // takes, so it is moved back at the end, however the test ends.
  const made = path.join(root, "made");
  const render = cli([video, "--for", "180x320", "--out", made]);
  assert.equal(render.status, 0, render.stderr);
  let deep = made;
  const moveTo = (to) => {
    fs.renameSync(deep, to);
    deep = to;
  };
  try {
    const checked = pathOf(path.join(root, "checked-a"), REPORT_MOST);
    moveTo(checked);
    const check = cli(["check", checked]);
    assert.ok(check.status === 0 || check.status === 1, check.stderr);
    assert.ok(fs.existsSync(path.join(checked, "CHECK.md")));
    assert.deepEqual(hidden(checked), []);
    const past = pathOf(path.join(root, "checked-b"), REPORT_MOST + 1);
    moveTo(past);
    const reportWords = `Cannot write the check to ${past}: its reports would be up to ${PATH_MOST + 1} bytes as whole paths, longer than the ${PATH_MOST} bytes a path may have; give --out a folder of a shorter path`;
    const pastDry = cli(["check", past, "--dry-run", "--json"]);
    assert.equal(JSON.parse(pastDry.stdout).refused, reportWords);
    const pastRun = cli(["check", past]);
    assert.equal(pastRun.status, 1, pastRun.stderr);
    assert.equal(pastRun.stderr, `reframekit: ${reportWords}\n`);
    // Its formats.json, with the reports in --out: read at 4095 bytes, and
    // past it the check stops.
    const listed = pathOf(path.join(root, "checked-c"), PATH_MOST - "/formats.json".length);
    moveTo(listed);
    const read = cli(["check", listed, "--out", path.join(root, "reports")]);
    assert.ok(read.status === 0 || read.status === 1, read.stderr);
    // A file it lists whose whole path passes 4095 bytes there, which no
    // program opens, is said to be so, not to be missing.
    fs.writeFileSync(path.join(listed, "formats.json"), JSON.stringify({ files: [{ place: "tiktok", file: "a-longer-name.mp4" }] }));
    const deepFile = cli(["check", listed, "--out", path.join(root, "reports"), "--json"]);
    assert.equal(deepFile.status, 1, deepFile.stderr);
    assert.deepEqual(JSON.parse(deepFile.stdout).results.map((row) => row.checks[0].found), [`not to be read, as its whole path is ${PATH_MOST - "/formats.json".length + "/a-longer-name.mp4".length} bytes, longer than the ${PATH_MOST} a path may have`]);
    const unlisted = pathOf(path.join(root, "checked-d"), PATH_MOST - "/formats.json".length + 1);
    moveTo(unlisted);
    const listWords = `Cannot read the formats.json in ${unlisted}: it would be ${PATH_MOST + 1} bytes as a whole path, longer than the ${PATH_MOST} bytes a path may have. Move the folder to a shorter path.`;
    assert.equal(JSON.parse(cli(["check", unlisted, "--out", path.join(root, "reports"), "--dry-run", "--json"]).stdout).refused, listWords);
    assert.equal(cli(["check", unlisted, "--out", path.join(root, "reports")]).stderr, `reframekit: ${listWords}\n`);
  } finally {
    if (deep !== made) fs.renameSync(deep, path.join(root, "back"));
  }
  // A file whose check would go beside it, in reframekit-check-<name>, in a
  // folder of 4060 bytes: the reports would pass 4095, and the dry run
  // and the check say so; given --out, it is checked.
  const lone = path.join(pathOf(path.join(root, "lone"), 4060), "f.mp4");
  fs.mkdirSync(path.dirname(lone), { recursive: true });
  fs.copyFileSync(video, lone);
  const beside = path.join(path.dirname(lone), "reframekit-check-f");
  const loneWords = `Cannot write the check to ${beside}: its reports would be up to ${bytes(beside) + REPORT_ROOM} bytes as whole paths, longer than the ${PATH_MOST} bytes a path may have; give --out a folder of a shorter path`;
  assert.equal(JSON.parse(cli(["check", lone, "--dry-run", "--json"]).stdout).refused, loneWords);
  assert.equal(cli(["check", lone]).stderr, `reframekit: ${loneWords}\n`);
  const away = cli(["check", lone, "--out", path.join(root, "reports-2")]);
  assert.ok(away.status === 0 || away.status === 1, away.stderr);
  // The check's --out itself: 4074 bytes are taken, 4075 refused before any
  // work, as given.
  const reports = pathOf(path.join(root, "reports-a"), REPORT_MOST);
  const ok = cli(["check", video, "--out", reports]);
  assert.ok(ok.status === 0 || ok.status === 1, ok.stderr);
  assert.ok(fs.existsSync(path.join(reports, "check.json")));
  const over = pathOf(path.join(root, "reports-b"), REPORT_MOST + 1);
  const refused = cli(["check", video, "--out", over, "--dry-run"]);
  assert.equal(refused.status, 2, refused.stderr);
  assert.equal(first(refused.stderr), `reframekit: --out takes a folder of at most ${REPORT_MOST} bytes as a whole path, so that what reframekit makes in it, up to ${REPORT_ROOM} bytes more, stays within the ${PATH_MOST} bytes a path may have, and ${cut(over)} is ${REPORT_MOST + 1} bytes. Pick a folder of a shorter path with --out.`);
});

test("the folder a run writes in by default, reframekit-<name> in the folder it runs in, is held as --out is, with room for the -2 to -50 a run adds to its name", { skip: linux }, () => {
  const video = fixture("twoShots");
  const root = outDir("default-edge");
  // reframekit-twoshots and -50 take 23 bytes and the slash before them.
  const name = "reframekit-twoshots";
  const near = pathOf(path.join(root, "a"), OUT_MOST - 1 - bytes(name) - 3);
  fs.mkdirSync(near);
  const r = cli([video, "--for", "180x320", "--plan"], { cwd: near });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(fs.existsSync(path.join(near, name, "crop.json")));
  const far = pathOf(path.join(root, "b"), OUT_MOST - 1 - bytes(name) - 3 + 1);
  fs.mkdirSync(far);
  const words = `The folder by default, ${name}, would be up to ${OUT_MOST + 1} bytes as a whole path in the folder reframekit runs in, past the ${OUT_MOST} bytes reframekit takes for the folder it writes in, so that what it makes in it, up to ${OUT_ROOM} bytes more, stays within the ${PATH_MOST} bytes a path may have. Give a folder with --out.`;
  for (const args of [[video, "--for", "180x320", "--plan"], [video, "--dry-run"]]) {
    const refused = cli(args, { cwd: far });
    assert.equal(refused.status, 2, refused.stderr);
    assert.equal(first(refused.stderr), `reframekit: ${words}`);
  }
  const p = once({ video, for: "180x320", plan: true }, far);
  assert.equal(p.stderr, `reframekit: ${words.slice(0, -1)}, and job.json was left as it was.\n`);
  assert.ok(!fs.existsSync(path.join(far, name)));
});

test("a file of parameters whose path takes more than 4095 bytes is refused in words that say so, and a --params-once file whose name beside it, where it is set aside to be removed, would pass 4095 bytes is refused before that and left as it was; one byte short of each, it is read, and a --params-once file removed", { skip: linux }, () => {
  const video = fixture("twoShots");
  const root = outDir("params-edge");
  const params = JSON.stringify({ video, for: "180x320", "dry-run": true });
  // --params at 4095 and 4096 bytes.
  const at = pathOf(path.join(root, "a"), PATH_MOST, ".json");
  fs.writeFileSync(at, params);
  assert.equal(cli(["--params", at]).status, 0);
  const over = pathOf(path.join(root, "b"), PATH_MOST + 1, ".json");
  const r = cli(["--params", over]);
  assert.equal(r.status, 2, r.stderr);
  assert.equal(r.stderr, `reframekit: Cannot read ${cut(over)}: its path is ${PATH_MOST + 1} bytes, longer than the ${PATH_MOST} bytes a path may have\n`);
  // --params-once j.json, set aside as .j.json.params- and 32 hex digits,
  // 47 bytes: in a folder of 4047 bytes that name takes 4095, in one of
  // 4048, 4096.
  const aside = ".j.json.params-".length + 32;
  const fits = pathOf(path.join(root, "c"), PATH_MOST - 1 - aside);
  fs.mkdirSync(fits);
  fs.writeFileSync(path.join(fits, "j.json"), params);
  const taken = cli(["--params-once", path.join(fits, "j.json")]);
  assert.equal(taken.status, 0, taken.stderr);
  assert.ok(!fs.existsSync(path.join(fits, "j.json")));
  assert.deepEqual(fs.readdirSync(fits), []);
  const tight = pathOf(path.join(root, "d"), PATH_MOST - aside);
  fs.mkdirSync(tight);
  const file = path.join(tight, "j.json");
  fs.writeFileSync(file, params);
  const refused = cli(["--params-once", file]);
  assert.equal(refused.status, 2, refused.stderr);
  assert.equal(refused.stderr, `reframekit: --params-once ${cut(file)} is set aside under a name of its own in its folder before it is removed, a path of ${PATH_MOST + 1} bytes, longer than the ${PATH_MOST} bytes a path may have: give the parameters in a file of a shorter path, or keep this one with --params, and ${cut(file)} was left as it was\n`);
  assert.equal(fs.readFileSync(file, "utf8"), params);
  assert.deepEqual(fs.readdirSync(tight), ["j.json"]);
});

test("a --steps, --cuts or --captions file the system will not read is refused in reframekit's words, never Node's: one whose link leads to a name longer than a disk takes, a folder, and one this user may not read", { skip: posix }, () => {
  const video = fixture("twoShots");
  const root = outDir("unread");
  fs.mkdirSync(root, { recursive: true });
  const cases = [
    ["steps", "steps.json", JSON.stringify({ kind: "demo", video: { file: "film.mp4" }, pages: [], steps: [] })],
    ["cuts", "cuts.json", "[1.5]"],
    ["captions", "captions.srt", "1\n00:00:00,000 --> 00:00:01,000\nhi\n"],
  ];
  const root0 = typeof process.getuid === "function" && process.getuid() === 0;
  for (const [key, name, text] of cases) {
    const link = path.join(root, `long-${name}`);
    fs.symlinkSync(path.join(root, `${"l".repeat(NAME_MOST + 1)}.json`), link);
    const shut = path.join(root, `shut-${name}`);
    fs.writeFileSync(shut, text, { mode: 0o200 });
    const folder = path.join(root, `folder-${name}`);
    fs.mkdirSync(folder);
    for (const [file, why] of [[link, "the name is too long for this disk"], [folder, "it is a folder"], ...(root0 ? [] : [[shut, "permission denied"]])]) {
      const args = key === "captions" ? ["check", "--captions", file, "--out", path.join(root, "out")] : ["--for", "180x320", `--${key}`, file, "--out", path.join(root, "out")];
      const dry = cli([...args, "--dry-run", "--json", "--", video]);
      assert.equal(JSON.parse(dry.stdout).refused, `Cannot read ${file}: ${why}`, `${key} ${why}`);
      const run = cli([...(key === "captions" ? args : [...args, "--plan"]), "--", video]);
      assert.equal(run.status, 1, run.stderr);
      assert.equal(run.stderr, `reframekit: Cannot read ${file}: ${why}\n`, `${key} ${why}`);
    }
  }
  assert.ok(!fs.existsSync(path.join(root, "out")));
});

test("a run, a dry run or a check started in a folder that is not there any more, as one another shell removed, says so before any work, whole paths or not, and a --params-once file is left as it was", { skip: posix }, () => {
  const video = fixture("twoShots");
  const root = outDir("start-gone");
  fs.mkdirSync(root, { recursive: true });
  const said = "The folder reframekit was started in is not there any more: run it from one that is there";
  const gone = path.join(root, "gone");
  const from = (args) => {
    fs.mkdirSync(gone);
    return spawnSync("sh", ["-c", 'cd "$1" && rmdir "$1" && shift && exec "$@"', "sh", gone, process.execPath, CLI, ...args], { encoding: "utf8" });
  };
  for (const args of [[video, "--for", "180x320", "--plan", "--out", path.join(root, "out")], [video, "--for", "180x320", "--dry-run"], ["check", video, "--out", path.join(root, "out")]]) {
    const r = from(args);
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.stderr, `reframekit: ${said}\n`);
  }
  const job = path.join(root, "job.json");
  const text = JSON.stringify({ video, for: "180x320", plan: true, out: path.join(root, "out"), json: true });
  fs.writeFileSync(job, text);
  const r = from(["--params-once", job]);
  assert.equal(r.status, 1, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), { ok: false, error: `${said}, and ${cut(job)} was left as it was` });
  assert.equal(fs.readFileSync(job, "utf8"), text);
  assert.deepEqual(fs.readdirSync(root), ["job.json"]);
});

test("a run, a dry run or a check started in a folder whose path is past what the system gives, 4095 bytes, or that the system does not name to it, as macOS one the terminal has no permission for, says so in reframekit's words before any work, whole paths or not, and a --params-once file is left as it was", { skip: posix }, () => {
  const video = fixture("twoShots");
  const root = outDir("start-unnamed");
  fs.mkdirSync(root, { recursive: true });
  const job = path.join(root, "job.json");
  const text = JSON.stringify({ video, for: "180x320", plan: true, out: path.join(root, "out"), json: true });
  fs.writeFileSync(job, text);
  const refusedThere = (said, before = []) => {
    const kit = (args) => spawnSync(process.execPath, [...before, CLI, ...args], { encoding: "utf8" });
    for (const args of [[video, "--for", "180x320", "--plan", "--out", path.join(root, "out")], ["film.mp4", "--for", "180x320", "--dry-run"], ["check", video, "--out", path.join(root, "out")]]) {
      const r = kit(args);
      assert.equal(r.stderr, `reframekit: ${said}\n`);
      assert.equal(r.status, 1);
    }
    const r = kit(["--params-once", job]);
    assert.equal(r.status, 1, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout), { ok: false, error: `${said}, and ${cut(job)} was left as it was` });
    assert.equal(fs.readFileSync(job, "utf8"), text);
  };
  // Made and entered one folder at a time, as no path names the last one,
  // and removed by rm, which walks down the same way: the first of 4096
  // bytes, of which the system says ENOBUFS, and one past it.
  const here = process.cwd();
  const deep = path.join(root, "deep");
  fs.mkdirSync(deep);
  const into = (letters) => {
    fs.mkdirSync("d".repeat(letters));
    process.chdir("d".repeat(letters));
  };
  try {
    process.chdir(deep);
    for (let rest = 4096 - bytes(process.cwd()); rest; ) {
      const letters = rest <= 251 ? rest - 1 : rest < 260 ? 200 : 250;
      into(letters);
      rest -= letters + 1;
    }
    const said = "The folder reframekit was started in has a path longer than the system takes: run it from a folder nearer the root";
    refusedThere(said);
    into(250);
    refusedThere(said);
  } finally {
    process.chdir(here);
    spawnSync("rm", ["-rf", deep]);
  }
  // A system that keeps the folder's name from the run, stood in for here.
  const kept = path.join(root, "kept.js");
  fs.writeFileSync(kept, `process.cwd = () => {
  throw Object.assign(new Error("EPERM: operation not permitted, uv_cwd"), { code: "EPERM", syscall: "uv_cwd" });
};
`);
  refusedThere("The system does not give the path of the folder reframekit was started in (EPERM): run it from another folder", ["--require", kept]);
  assert.deepEqual(fs.readdirSync(root).sort(), ["job.json", "kept.js"]);
});

test("build() alone, as makersmcp and MakersMCP-Api judge a call with it before any job, refuses a name past 255 characters and a whole path past its bound as it is written, in the run's words, and leaves a relative path to the run, which puts the folder it runs in before it, and a name of more bytes to its disk", () => {
  const { readObject, build } = require("../skills/reframekit/scripts/reframekit");
  const judge = (object) => {
    try {
      build(readObject(object));
      return null;
    } catch (err) {
      return err.message;
    }
  };
  // A whole path of `size` bytes, as written: names of 200 bytes and one
  // to make up the rest. No folder of it is read.
  const written = (size) => {
    let p = "";
    while (size - bytes(p) - 1 > NAME_MOST) p += `/${"s".repeat(200)}`;
    return `${p}/${"t".repeat(size - bytes(p) - 1)}`;
  };
  const outWords = (given, size) => `--out takes a folder of at most ${OUT_MOST} bytes as a whole path, so that what reframekit makes in it, up to ${OUT_ROOM} bytes more, stays within the ${PATH_MOST} bytes a path may have, and ${cut(given)} is ${size} bytes. Pick a folder of a shorter path with --out.`;
  const reportWords = (given, size) => `--out takes a folder of at most ${REPORT_MOST} bytes as a whole path, so that what reframekit makes in it, up to ${REPORT_ROOM} bytes more, stays within the ${PATH_MOST} bytes a path may have, and ${cut(given)} is ${size} bytes. Pick a folder of a shorter path with --out.`;
  assert.equal(judge({ video: "a.mp4", out: written(OUT_MOST) }), null);
  assert.equal(judge({ video: "a.mp4", out: written(OUT_MOST + 1) }), outWords(written(OUT_MOST + 1), OUT_MOST + 1));
  // As the system reads it: a separator at its end, and a folder taken
  // back by .., count for nothing.
  assert.equal(judge({ video: "a.mp4", out: `${written(OUT_MOST)}/` }), null);
  assert.equal(judge({ video: "a.mp4", out: `/up/..${written(OUT_MOST)}` }), null);
  assert.equal(judge({ video: "a.mp4", out: `${written(OUT_MOST + 1)}//` }), outWords(`${written(OUT_MOST + 1)}//`, OUT_MOST + 1));
  assert.equal(judge({ command: "check", target: "a.mp4", out: written(REPORT_MOST) }), null);
  assert.equal(judge({ command: "check", target: "a.mp4", out: written(REPORT_MOST + 1) }), reportWords(written(REPORT_MOST + 1), REPORT_MOST + 1));
  // A relative path is left to the run, which counts it from the folder it
  // runs in (the tests above).
  assert.equal(judge({ video: "a.mp4", out: written(OUT_MOST + 1).slice(1) }), null);
  // Names of 255 characters of UTF-16, an emoji two of them, are taken, as
  // NTFS takes them; of 256 refused.
  const file = "No file can have such a name: give the path of one that is there.";
  for (const [key, label] of [["video", "The video's path"], ["brand", "The path --brand gives"], ["crop", "The path --crop gives"], ["steps", "The path --steps gives"], ["cuts", "The path --cuts gives"], ["out", "--out"]]) {
    for (const [name, size] of [[`${"é".repeat(250)}.json`, 255], [`${"é".repeat(251)}.json`, 256], [`${"😀".repeat(125)}.json`, 255], [`${"😀".repeat(125)}a.json`, 256], [`${"a".repeat(251)}.json`, 256]]) {
      assert.equal(name.length, size, name);
      const object = key === "video" ? { video: `/v/${name}` } : { video: "a.mp4", [key]: `/v/${name}` };
      const said = judge(object);
      if (size <= NAME_MOST) assert.equal(said, null, `${key} ${size}`);
      else assert.equal(said, `${label} holds a name of ${size} characters, longer than the ${NAME_MOST} a disk takes in one name: ${cut(name)}. ${key === "out" ? "Pick another folder with --out." : file}`, `${key} ${size}`);
    }
  }
  for (const [object, label] of [[{ command: "check", target: `/v/${"é".repeat(252)}.mp4` }, "The path of the folder or file to check"], [{ command: "check", target: "a.mp4", captions: `/v/${"é".repeat(252)}.srt` }, "The path --captions gives"]]) {
    const name = path.basename(object.captions || object.target);
    assert.equal(judge(object), `${label} holds a name of ${name.length} characters, longer than the ${NAME_MOST} a disk takes in one name: ${cut(name)}. ${file}`);
  }
});

test("on Windows a backslash divides the names of a path, each held to 255 characters of UTF-16", () => {
  // lib/paths.js as it counts on Windows, in a node of its own.
  const script = path.join(outDir("as-windows-names"), "names.js");
  fs.mkdirSync(path.dirname(script), { recursive: true });
  fs.writeFileSync(script, `"use strict";
Object.defineProperty(process, "platform", { value: "win32" });
const { longName, nameRefused } = require(process.argv[2]);
const at = (name) => "C:\\\\films\\\\" + name + "\\\\x.mp4";
console.log(JSON.stringify([longName(at("é".repeat(255))), longName(at("😀".repeat(127) + "a")), longName(at("é".repeat(256))), nameRefused("--out", at("é".repeat(256)), "Pick another folder with --out.").message]));
`);
  const r = spawnSync(process.execPath, [script, path.join(path.dirname(CLI), "lib", "paths.js")], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), [null, null, { name: "é".repeat(256), size: 256 }, `--out holds a name of 256 characters, longer than the 255 a disk takes in one name: ${cut("é".repeat(256))}. Pick another folder with --out.`]);
});
