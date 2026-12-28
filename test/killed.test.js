"use strict";

// A run killed outright (kill -9, or the system when memory runs out) while
// its files move in: the next run there puts the folder back as it was
// before it, whatever step it was killed at, a dry run says what that run
// will do and writes nothing, and a hidden folder made by anyone else has it
// move nothing (lib/folder.js sweep()). And what takes the name of a hidden
// folder, while its run goes on or a later one undoes it, keeps what it holds.

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { spawn, spawnSync } = require("node:child_process");
const { fixture, cli, outDir, dir, CLI } = require("./helpers");
const { claim, wouldClaim, sweep, openStage, sure, finishStage, drop, startOf, digestOf, undoneNotes } = require("../skills/reframekit/scripts/lib/folder");
const { checkPlan } = require("../skills/reframekit/scripts/lib/check");
const { NAMES } = require("../skills/reframekit/scripts/lib/places");

const LIB = require.resolve("../skills/reframekit/scripts/lib/folder");
const DAY = 24 * 3600 * 1000;
const posix = { skip: process.platform === "win32" && "Windows has no kill -9" };
const print = (text) => ({ bytes: Buffer.byteLength(text), hash: crypto.createHash("sha256").update(text).digest("hex").slice(0, 16) });
const hidden = (folder) => fs.readdirSync(folder).filter((n) => n.startsWith(".reframekit-"));
// What a look at a folder undid there, without where each hidden folder is.
const undoneIn = ({ undone }) => undone.map(({ back, gone, stay }) => ({ back, gone, stay }));
const video = path.join(dir, "killed.mp4");
fs.writeFileSync(video, "the video");
// A file reached through a folder held open, as a run reaches those it moves
// on Linux, by its name.
const byName = (at) => String(at).replace(/^\/proc\/self\/fd\/\d+/, (way) => fs.readlinkSync(way).replace(fs.realpathSync(dir), dir));

// What a folder holds, by the path of each file in it, a link as where it
// leads.
function tree(folder) {
  const held = {};
  const walk = (at, name) => {
    const st = fs.lstatSync(at);
    if (st.isDirectory()) for (const n of fs.readdirSync(at)) walk(path.join(at, n), name ? `${name}/${n}` : n);
    else held[name] = st.isSymbolicLink() ? `-> ${fs.readlinkSync(at)}` : st.isFile() ? fs.readFileSync(at, "utf8") : "no file";
  };
  walk(folder, "");
  return Object.fromEntries(Object.entries(held).sort(([a], [b]) => (a < b ? -1 : 1)));
}

// A run's crop.json and formats.json, which list its other files.
const listing = (name, files) => {
  const of = Object.entries(files);
  const raw = { reframekit: "0.2.4", run: name, video: "killed.mp4", written: Object.fromEntries(of.map(([n, text]) => [n, print(text).bytes])), hashes: Object.fromEntries(of.map(([n, text]) => [n, print(text).hash])), files: [] };
  return JSON.stringify({ ...raw, digest: digestOf(raw) });
};
const report = (checked, md) => JSON.stringify({ reframekit: "0.2.4", checked, written: { "CHECK.md": print(md).bytes }, hashes: { "CHECK.md": print(md).hash } });
// An earlier run with a second sheet, a check of its own and one in a folder
// beside it, and the run that comes after it: its sheet.png is the same, it
// makes tiktok.mp4 anew and removes what no longer holds.
const EARLIER = { "FORMATS.md": "# one", "sheet.png": "the sheet", "sheet-2.png": "a second sheet", "square.mp4": "square one", "square-cover.jpg": "cover one" };
Object.assign(EARLIER, { "crop.json": listing("one", EARLIER), "formats.json": listing("one", EARLIER), "CHECK.md": "# check", "check.json": report("formats.json", "# check"), "reframekit-check-square/CHECK.md": "# square", "reframekit-check-square/check.json": report("../square.mp4", "# square") });
const LATER = { "FORMATS.md": "# two", "sheet.png": "the sheet", "square.mp4": "square two", "square-cover.jpg": "cover two", "tiktok.mp4": "tiktok two", "tiktok-cover.jpg": "its cover" };
Object.assign(LATER, { "crop.json": listing("two", LATER), "formats.json": listing("two", LATER) });
const REMOVED = ["sheet-2.png", "CHECK.md", "check.json", "reframekit-check-square"];
const MINE = { "notes.txt": "mine" };
const sorted = (files) => Object.fromEntries(Object.entries({ ...files, ...MINE }).sort(([a], [b]) => (a < b ? -1 : 1)));
const rules = { video, inputs: [video], writes: (name) => (Object.hasOwn(LATER, name) ? name : null) };

// The folder of the earlier run, made a day ago, with a file of the person's.
function folderOf(name, files = EARLIER) {
  const out = outDir(name);
  fs.rmSync(out, { recursive: true, force: true });
  for (const [n, text] of Object.entries({ ...files, ...MINE })) {
    const at = path.join(out, n);
    fs.mkdirSync(path.dirname(at), { recursive: true });
    fs.writeFileSync(at, text);
    fs.utimesSync(at, new Date(Date.now() - DAY), new Date(Date.now() - DAY));
  }
  return out;
}

// A process that takes `out` for the later run and moves its files in, or
// only takes it (`way` "claim"), and is killed right before the step `step`
// of that, a step being each time it makes, moves or removes something, or
// before the first that reads as the pattern `step`, as "renameSync a to b".
// Returns the process, and what it said where it came to its end.
const KILLED = path.join(dir, "killed.js");
fs.writeFileSync(KILLED, `"use strict";
const fs = require("node:fs");
const path = require("node:path");
const [lib, out, way, step, files, removed, video] = process.argv.slice(2);
const dir = path.dirname(video);
const byName = ${byName};
const { claim, openStage, finishStage } = require(lib);
let armed = false;
let steps = 0;
for (const name of ["linkSync", "mkdirSync", "renameSync", "rmdirSync", "rmSync", "unlinkSync", "writeFileSync"]) {
  const real = fs[name];
  fs[name] = (...args) => {
    if (armed && (++steps === Number(step) || (Number.isNaN(Number(step)) && new RegExp(step).test(name + " " + args.slice(0, 2).map(byName).join(" to "))))) {
      process.kill(process.pid, "SIGKILL");
      for (;;);
    }
    return real(...args);
  };
}
const later = JSON.parse(files);
const rules = { video, inputs: [video], writes: (name) => (Object.hasOwn(later, name) ? name : null) };
armed = way === "claim";
const folder = claim(out, rules);
if (way === "move") {
  const rec = openStage(folder.dir);
  for (const [name, text] of Object.entries(later)) fs.writeFileSync(path.join(rec.stage, name), text);
  armed = true;
  finishStage(rec, JSON.parse(removed), folder);
}
armed = false;
process.stdout.write(String(steps));
`);
const killedAt = (out, way, step) => spawnSync(process.execPath, [KILLED, LIB, out, way, String(step), JSON.stringify(LATER), JSON.stringify(REMOVED), video], { encoding: "utf8" });

test("a run killed outright at any step as its files move in loses no file of the earlier run: the next run finds the folder as it was before it, or with all the files of it, a dry run sees it so and writes nothing, and a run killed as it puts the files back leaves the rest to the next", posix, () => {
  const [before, after] = [sorted(EARLIER), sorted(LATER)];
  const mixed = [];
  let steps = 0;
  for (let step = 1; ; step++) {
    const out = folderOf("killed-at");
    const r = killedAt(out, "move", step);
    if (r.signal !== "SIGKILL") {
      assert.equal(r.status, 0, r.stderr);
      assert.deepEqual(tree(out), after);
      steps = step - 1;
      break;
    }
    assert.equal(hidden(out).length, 1, `step ${step}`);
    const left = tree(out);
    const visible = Object.fromEntries(Object.entries(left).filter(([name]) => !name.startsWith(".reframekit-")));
    const half = JSON.stringify(visible) !== JSON.stringify(before) && JSON.stringify(visible) !== JSON.stringify(after);
    if (half) mixed.push(step);
    // The dry run's look at it, which changes nothing, finds what the run's
    // does.
    const dry = wouldClaim(out, rules);
    assert.deepEqual(tree(out), left, `step ${step}: the dry run wrote`);
    const real = claim(out, rules);
    assert.deepEqual([dry.run, dry.own, dry.checks, dry.prints], [real.run, real.own, real.checks, real.prints], `step ${step}`);
    const now = tree(out);
    assert.deepEqual(now, JSON.stringify(visible) === JSON.stringify(after) ? after : before, `step ${step}`);
    assert.deepEqual(real.undone.map((u) => u.stay), half ? [[]] : [], `step ${step}`);
  }
  // It was: each of the eighteen files that go aside or come in, and more.
  assert.ok(steps > 25 && mixed.length >= 17, `${steps} steps, half moved at ${mixed.join(", ")}`);
  // Killed again as it is put back, at each step of that.
  for (const step of [mixed[0], mixed[Math.floor(mixed.length / 2)], mixed[mixed.length - 1]]) {
    for (let again = 1; ; again++) {
      const out = folderOf("killed-again");
      assert.equal(killedAt(out, "move", step).signal, "SIGKILL");
      const r = killedAt(out, "claim", again);
      claim(out, rules);
      assert.deepEqual(tree(out), before, `step ${step}, then ${again}`);
      if (r.signal !== "SIGKILL") {
        assert.equal(r.status, 0, r.stderr);
        assert.ok(again > 5, `${again} steps to put it back`);
        break;
      }
    }
  }
});

// A hidden folder of a run that is over: `inside` its files, `aside` those
// it had set aside, `record` what it says of its moves, written `age` ms ago,
// `host` the computer it names.
const dead = Number(spawnSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"], { encoding: "utf8" }).stdout);
function leftIn(out, { inside = {}, aside = {}, record = null, name = ".reframekit-0123abcd", host = os.hostname(), age = 0 }) {
  const stage = path.join(out, name);
  fs.mkdirSync(path.join(stage, ".earlier"), { recursive: true });
  fs.writeFileSync(path.join(stage, ".owner"), JSON.stringify({ pid: dead, host, dir: out }));
  for (const [n, text] of Object.entries(inside)) fs.writeFileSync(path.join(stage, n), text);
  for (const [n, text] of Object.entries(aside)) fs.writeFileSync(path.join(stage, ".earlier", n), text);
  if (record) {
    fs.writeFileSync(path.join(stage, ".moves"), JSON.stringify(record));
    fs.utimesSync(path.join(stage, ".moves"), new Date(Date.now() - age), new Date(Date.now() - age));
  }
  return stage;
}
const moved = (out, name, over) => ({ ...print(fs.readFileSync(path.join(out, name), "utf8")), mtime: fs.statSync(path.join(out, name)).mtimeMs, over });

test("an earlier file whose place holds another file by now, as one saved there since, stays in the hidden folder, which no later run removes, and the run says so once; so do those a run of reframekit 0.2.2, which kept no record of its moves, had replaced", posix, () => {
  const out = folderOf("saved-since", { ...EARLIER, "square.mp4": "saved since", "tiktok.mp4": "tiktok two", "FORMATS.md": "# two" });
  const stage = leftIn(out, { inside: { "formats.json": "two" }, aside: { "square.mp4": "square one", "FORMATS.md": "# one" }, record: { "square.mp4": { ...print("square two"), mtime: Date.now(), over: true }, "FORMATS.md": moved(out, "FORMATS.md", true), "tiktok.mp4": moved(out, "tiktok.mp4", false), "formats.json": { ...print("two"), mtime: Date.now(), over: true } } });
  assert.deepEqual(undoneIn(sweep(out)), [{ back: ["FORMATS.md"], gone: ["tiktok.mp4"], stay: ["square.mp4"] }]);
  assert.deepEqual(tree(out), sorted({ ...EARLIER, "square.mp4": "saved since", ".reframekit-0123abcd/.earlier/square.mp4": "square one" }));
  assert.deepEqual(sweep(out).undone, []);
  assert.equal(fs.readFileSync(path.join(stage, ".earlier", "square.mp4"), "utf8"), "square one");
  // One of 0.2.2, killed with crop.json set aside and formats.json moved in.
  const old = folderOf("saved-old", { ...EARLIER, "formats.json": listing("two", LATER) });
  fs.rmSync(path.join(old, "crop.json"));
  leftIn(old, { inside: { "crop.json": LATER["crop.json"] }, aside: { "crop.json": EARLIER["crop.json"], "formats.json": EARLIER["formats.json"] } });
  assert.deepEqual(undoneIn(sweep(old)), [{ back: ["crop.json"], gone: [], stay: ["formats.json"] }]);
  assert.deepEqual(tree(old), sorted({ ...EARLIER, "formats.json": listing("two", LATER), ".reframekit-0123abcd/.earlier/formats.json": EARLIER["formats.json"] }));
  // Where every file had moved in, only the hidden folder goes.
  const done = folderOf("saved-done", LATER);
  leftIn(done, { aside: { "crop.json": EARLIER["crop.json"], "sheet-2.png": "a second sheet" } });
  assert.deepEqual(sweep(done).undone, []);
  assert.deepEqual(tree(done), sorted(LATER));
});

test("half done moves wait while another run is going on in the folder, and are undone after it", { skip: process.platform !== "linux" && "a run is told by the folder it holds open, as Linux gives it" }, async () => {
  const out = folderOf("half-and-busy", { ...EARLIER, "square.mp4": "square two" });
  leftIn(out, { inside: { "formats.json": "two" }, aside: { "square.mp4": "square one" }, record: { "square.mp4": moved(out, "square.mp4", true), "formats.json": { ...print("two"), mtime: Date.now(), over: true } } });
  const live = path.join(out, ".reframekit-89abcdef");
  fs.mkdirSync(live);
  const child = spawn(process.execPath, ["-e", `require("node:fs").openSync(${JSON.stringify(live)}, "r"); process.stdout.write("held"); setInterval(() => {}, 1000);`], { stdio: ["ignore", "pipe", "ignore"] });
  try {
    await new Promise((resolve) => child.stdout.once("data", resolve));
    fs.writeFileSync(path.join(live, ".owner"), JSON.stringify({ pid: child.pid, host: os.hostname(), dir: out, started: startOf(child.pid) }));
    const before = tree(out);
    assert.throws(() => claim(out, rules), new RegExp(`^Error: Another reframekit run \\(process ${child.pid}\\) is writing in `));
    assert.deepEqual(tree(out), before);
  } finally {
    child.kill("SIGKILL");
    await new Promise((resolve) => child.once("exit", resolve));
  }
  assert.deepEqual(undoneIn(claim(out, rules)), [{ back: ["square.mp4"], gone: [], stay: [] }]);
  assert.deepEqual(tree(out), sorted(EARLIER));
});

test("the files of every place, and of a size, go back as their names are", posix, () => {
  const names = [...NAMES, "1080x1350", "99999x10"].flatMap((name) => [`${name}.mp4`, `${name}-cover.jpg`]);
  const files = Object.fromEntries(names.map((name) => [name, `the earlier ${name}`]));
  const out = folderOf("every-name", { ...files, "crop.json": listing("one", files) });
  const stage = path.join(out, ".reframekit-Aa1Bb2");
  fs.mkdirSync(path.join(stage, ".earlier"), { recursive: true });
  for (const name of [...names, "crop.json"]) fs.renameSync(path.join(out, name), path.join(stage, ".earlier", name));
  fs.writeFileSync(path.join(stage, "FORMATS.md"), "# the killed run's");
  fs.writeFileSync(path.join(stage, ".owner"), JSON.stringify({ pid: 2 ** 22 + 1, host: os.hostname(), started: null }));
  const [{ back, gone, stay }] = sweep(out).undone;
  assert.deepEqual([back.sort(), gone, stay], [[...names, "crop.json"].sort(), [], []]);
  assert.deepEqual(tree(out), Object.fromEntries(Object.entries({ ...files, "crop.json": listing("one", files), ...MINE }).sort(([a], [b]) => (a < b ? -1 : 1))));
});

test("the folder of the crop.json given is put back only where the run may write: not through a link that leads out of the folder it is started in", posix, () => {
  const top = outDir("led-crop");
  const [project, elsewhere] = ["project", "elsewhere"].map((name) => path.join(top, name));
  const stage = path.join(elsewhere, ".reframekit-Aa1Bb2");
  fs.mkdirSync(project, { recursive: true });
  assert.equal(cli([fixture("twoShots"), "--for", "180x320", "--plan", "--out", elsewhere]).status, 0);
  fs.mkdirSync(path.join(stage, ".earlier"), { recursive: true });
  fs.renameSync(path.join(elsewhere, "crop.json"), path.join(stage, ".earlier", "crop.json"));
  fs.writeFileSync(path.join(stage, "crop.json"), "{}");
  fs.writeFileSync(path.join(stage, ".owner"), JSON.stringify({ pid: 2 ** 22 + 1, host: os.hostname(), started: null }));
  fs.symlinkSync("../elsewhere", path.join(project, "out"));
  const left = tree(elsewhere);
  const args = (crop) => [fixture("twoShots"), "--for", "180x320", "--plan", "--crop", crop, "--out", "mine"];
  const r = cli(args("out/crop.json"), { cwd: project });
  assert.deepEqual([r.status, r.stderr], [1, "reframekit: Cannot read out/crop.json: no such file\n"]);
  assert.equal(JSON.parse(cli([...args("out/crop.json"), "--dry-run", "--json"], { cwd: project }).stdout).refused, "Cannot read out/crop.json: no such file");
  assert.deepEqual(tree(elsewhere), left);
  // By its own path it is.
  const own = cli(args("../elsewhere/crop.json"), { cwd: project });
  assert.equal(own.status, 0, own.stderr);
  assert.deepEqual([hidden(elsewhere), fs.existsSync(path.join(elsewhere, "crop.json"))], [[], true]);
});

test("a hidden folder someone else laid out has a run move, replace and remove nothing but what a run of its own could have left: no name that leads out of the folder, no other file, no link followed, and none read that never ends", posix, () => {
  const away = outDir("planted-away");
  fs.mkdirSync(away, { recursive: true });
  fs.writeFileSync(path.join(away, "tiktok.mp4"), "precious");
  fs.writeFileSync(path.join(away, "..", "precious.mp4"), "precious");
  const print8 = { ...print("precious"), over: false };
  const mtime = (at) => fs.statSync(at).mtimeMs;
  const lay = (name, more) => {
    const out = folderOf(name);
    fs.writeFileSync(path.join(out, "tiktok.mp4"), "saved by hand");
    return [out, leftIn(out, { inside: { "formats.json": "two" }, ...more(out) })];
  };
  // A record that names files outside the folder, the person's own, one of
  // the same size and content written at another time, and one of another
  // content.
  const [out] = lay("planted-names", (at) => ({
    record: { "../precious.mp4": { ...print8, mtime: mtime(path.join(away, "..", "precious.mp4")) }, [path.join(away, "tiktok.mp4")]: { ...print8, mtime: mtime(path.join(away, "tiktok.mp4")) }, "notes.txt": moved(at, "notes.txt", false), "square.mp4": { ...moved(at, "square.mp4", false), mtime: Date.now() - 3600_000 }, "tiktok.mp4": { ...moved(at, "tiktok.mp4", false), hash: print("other text").hash }, "sheet.png": null, "formats.json": { ...print("two"), mtime: Date.now(), over: true } },
    aside: { "authorized_keys": "theirs", "notes.txt": "theirs" },
  }));
  assert.deepEqual(sweep(out).undone, []);
  assert.deepEqual(tree(out), sorted({ ...EARLIER, "tiktok.mp4": "saved by hand" }));
  // The files set aside in a folder elsewhere, through a link; and a record
  // that is a link, a named pipe, a folder, or longer than any.
  const [linked, stage] = lay("planted-link", () => ({ record: { "formats.json": { ...print("two"), mtime: Date.now(), over: true } } }));
  fs.rmdirSync(path.join(stage, ".earlier"));
  fs.symlinkSync(away, path.join(stage, ".earlier"));
  fs.rmSync(path.join(linked, "tiktok.mp4"));
  assert.deepEqual(sweep(linked).undone, []);
  assert.deepEqual(tree(linked), sorted(EARLIER));
  const long = path.join(dir, "long.json");
  const ofTiktok = (out_) => JSON.stringify({ "tiktok.mp4": moved(out_, "tiktok.mp4", false), "formats.json": { ...print("two"), mtime: Date.now(), over: true } });
  const records = {
    link: (at, text) => (fs.writeFileSync(long, text), fs.symlinkSync(long, at)),
    pipe: (at) => assert.equal(spawnSync("mkfifo", [at]).status, 0),
    folder: (at) => fs.mkdirSync(at),
    long: (at, text) => fs.writeFileSync(at, `${text}${" ".repeat(1 << 20)}`),
  };
  for (const [name, make] of Object.entries(records)) {
    const [at, left] = lay(`planted-${name}`, () => ({}));
    make(path.join(left, ".moves"), ofTiktok(at));
    assert.deepEqual(sweep(at).undone, [], name);
    assert.deepEqual(tree(at), sorted({ ...EARLIER, "tiktok.mp4": "saved by hand" }), name);
  }
  assert.equal(fs.readFileSync(path.join(away, "tiktok.mp4"), "utf8"), "precious");
  assert.equal(fs.readFileSync(path.join(away, "..", "precious.mp4"), "utf8"), "precious");
});

test("a move that fails and cannot be undone whole names the earlier file that could not go back and where it is", posix, () => {
  const out = folderOf("stuck");
  const folder = claim(out, rules);
  const rec = openStage(folder.dir, { shown: "stuck" });
  for (const [name, text] of Object.entries(LATER)) fs.writeFileSync(path.join(rec.stage, name), text);
  const { renameSync } = fs;
  // sheet.png does not move in, and the earlier FORMATS.md does not go back.
  fs.renameSync = (from, to) => {
    const [at, place] = [from, to].map(byName);
    if ((at === path.join(rec.stage, "sheet.png") && place === path.join(out, "sheet.png")) || at === path.join(rec.stage, ".earlier", "FORMATS.md")) throw Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" });
    return renameSync(from, to);
  };
  try {
    assert.throws(() => finishStage(rec, REMOVED, folder), { message: `Moving the finished files into stuck failed (EBUSY: resource busy or locked). The earlier FORMATS.md could not go back: it is in .earlier in its hidden folder ${path.basename(rec.stage)}, which stays until you remove it, with the finished files.` });
  } finally {
    fs.renameSync = renameSync;
  }
  // The next run leaves it there.
  assert.deepEqual(sweep(out).undone, []);
  const { "FORMATS.md": was, ...rest } = EARLIER;
  const now = tree(out);
  for (const [name, text] of Object.entries(rest)) assert.equal(now[name], text, name);
  assert.equal(now[`${path.basename(rec.stage)}/.earlier/FORMATS.md`], was);
  assert.equal(now[`${path.basename(rec.stage)}/tiktok.mp4`], "tiktok two");
});

test("a finished file the person took out of the hidden folder by hand stays where they put it, moved or copied, and the rest goes back; so do the video a run is given and a new file whose earlier one they took", posix, () => {
  const killed = () => {
    const out = folderOf("taken-out");
    assert.equal(killedAt(out, "move", "^renameSync \\S*/\\.reframekit-\\w+/crop\\.json to ").signal, "SIGKILL");
    return [out, path.join(out, hidden(out)[0])];
  };
  const takes = {
    moved: (from, to) => fs.renameSync(from, to),
    copied: (from, to) => {
      fs.copyFileSync(from, to);
      fs.utimesSync(to, fs.statSync(from).atime, fs.statSync(from).mtime);
    },
  };
  for (const [name, take] of Object.entries(takes)) {
    const [out, stage] = killed();
    assert.equal(fs.readFileSync(path.join(out, "FORMATS.md"), "utf8"), "# two");
    take(path.join(stage, "tiktok.mp4"), path.join(out, "tiktok.mp4"));
    const [{ gone, stay }] = sweep(out).undone;
    assert.deepEqual([gone, stay], [[], []], name);
    assert.deepEqual(tree(out), sorted({ ...EARLIER, "tiktok.mp4": "tiktok two" }), name);
  }
  // The killed run had moved in a new square.mp4, which the next one is given
  // as its video; without it that file goes.
  const second = { "square.mp4": "square two", "tiktok.mp4": "tiktok two" };
  const half = () => {
    const out = folderOf("given-stays", { "square.mp4": second["square.mp4"] });
    leftIn(out, { inside: { "tiktok.mp4": second["tiktok.mp4"] }, record: { "square.mp4": moved(out, "square.mp4", false), "tiktok.mp4": { ...print(second["tiktok.mp4"]), mtime: Date.now(), over: false } } });
    return out;
  };
  const given = half();
  assert.deepEqual(sweep(given, path.join(given, "square.mp4")).undone, []);
  assert.deepEqual(tree(given), sorted({ "square.mp4": "square two" }));
  const other = half();
  assert.deepEqual(undoneIn(sweep(other, video)), [{ back: [], gone: ["square.mp4"], stay: [] }]);
  // The earlier FORMATS.md, set aside, is where the person put it.
  const [out, stage] = killed();
  fs.renameSync(path.join(stage, ".earlier", "FORMATS.md"), path.join(out, "mine.md"));
  sweep(out);
  assert.deepEqual(tree(out), sorted({ ...EARLIER, "FORMATS.md": "# two", "mine.md": "# one" }));
});

test("a folder whose earlier crop.json had to stay in the hidden folder, as the person had edited the killed run's, takes the next run and each one after it, and a list that lies elsewhere, behind a link, counts for none", posix, () => {
  const plan = { "FORMATS.md": "# one", "sheet.png": "the sheet" };
  plan["crop.json"] = listing("one", plan);
  const edited = JSON.stringify({ ...JSON.parse(listing("two", { "FORMATS.md": "# two", "sheet.png": "another sheet" })), notes: ["edited after the kill"] });
  const out = folderOf("list-kept", { ...plan, "crop.json": edited });
  leftIn(out, { inside: { "sheet.png": "another sheet" }, aside: { "crop.json": plan["crop.json"] }, record: { "crop.json": { ...print("the killed run's"), mtime: Date.now(), over: true }, "sheet.png": { ...print("another sheet"), mtime: Date.now(), over: true } } });
  const crop = path.join(out, "crop.json");
  const mine = { ...rules, crop, inputs: [video, crop] };
  const found = ({ run, own }) => [Boolean(run), [...own].sort()];
  const wanted = [true, ["FORMATS.md", "crop.json", "sheet.png"]];
  assert.deepEqual(found(wouldClaim(out, mine)), wanted);
  assert.deepEqual(undoneIn(claim(out, mine)), [{ back: [], gone: [], stay: ["crop.json"] }]);
  // Each run after it, which finds the earlier list where it was kept.
  for (let n = 0; n < 2; n++) {
    assert.deepEqual(found(wouldClaim(out, mine)), wanted);
    assert.deepEqual(found(claim(out, mine)), wanted);
  }
  assert.deepEqual(tree(out), sorted({ ...plan, "crop.json": edited, ".reframekit-0123abcd/.earlier/crop.json": plan["crop.json"] }));
  // A list behind a link, which would have the person's own file replaced.
  const away = outDir("list-away");
  fs.mkdirSync(away, { recursive: true });
  fs.writeFileSync(path.join(away, "crop.json"), listing("one", { "square.mp4": "my own" }));
  const theirs = folderOf("list-linked", { ...EARLIER, "square.mp4": "my own" });
  fs.mkdirSync(path.join(theirs, ".reframekit-0123abcd"));
  fs.symlinkSync(away, path.join(theirs, ".reframekit-0123abcd", ".earlier"));
  for (const look of [wouldClaim, claim]) assert.throws(() => look(theirs, rules), { message: `square.mp4 in ${theirs} is not a file reframekit wrote, and a run there would replace it. Move it, or pick another folder with --out.` });
});

test("a run killed under another name of the computer, as each container has one of its own, is undone once its record of the moves is a minute old, and until then a run there waits for it; a check of the folder is refused all along, and a hidden folder of another computer with no such record stays as it is", posix, () => {
  const half = (name, more) => {
    const out = folderOf(name, { ...EARLIER, "square.mp4": "square two" });
    leftIn(out, { inside: { "tiktok.mp4": "tiktok two" }, aside: { "square.mp4": "square one" }, record: { "square.mp4": moved(out, "square.mp4", true), "tiktok.mp4": { ...print("tiktok two"), mtime: Date.now(), over: false } }, host: "another-container", ...more });
    return out;
  };
  const said = (out) => `A reframekit run was killed while its files moved into ${out} and left it half changed. Run reframekit there again first: it puts the folder back as it was before that run.`;
  // One that is older, and one a clock that goes ahead wrote.
  for (const age of [2 * 60_000, -60 * 60_000]) {
    const out = half("other-host", { age });
    assert.equal(checkPlan(out).refused, said(out));
    assert.deepEqual(undoneIn(wouldClaim(out, rules)), [{ back: ["square.mp4"], gone: [], stay: [] }]);
    assert.deepEqual(undoneIn(claim(out, rules)), [{ back: ["square.mp4"], gone: [], stay: [] }]);
    assert.deepEqual(tree(out), sorted(EARLIER));
  }
  const near = half("other-host-now", { age: 5000 });
  const before = tree(near);
  for (const look of [wouldClaim, claim]) assert.throws(() => look(near, rules), { message: `A reframekit run is moving its files into ${near}, or was killed as it did. Run this again in a minute, once that run is over, or pick another folder with --out.` });
  assert.equal(checkPlan(near).refused, `A reframekit run is moving its files into ${near}, or was killed as it did. Check it in a minute, once that run is over.`);
  assert.deepEqual(tree(near), before);
  // One with no record says nothing of whether its run goes on.
  const apart = folderOf("other-host-apart");
  leftIn(apart, { inside: { "tiktok.mp4": "tiktok two" }, aside: { "sheet.png": "a sheet" }, host: "another-computer" });
  const left = tree(apart);
  assert.deepEqual(claim(apart, rules).undone, []);
  assert.deepEqual(tree(apart), left);
  assert.equal(checkPlan(apart).refused, null);
});

test("a record of the moves that is a folder, or that gives names no disk takes or no run writes, stops no run and has it remove nothing", posix, () => {
  // A folder by that name, with an earlier file that has to stay.
  const out = folderOf("record-folder");
  const stage = leftIn(out, { inside: { "formats.json": "two" }, aside: { "square.mp4": "an earlier one" } });
  fs.mkdirSync(path.join(stage, ".moves", "deep"), { recursive: true });
  assert.deepEqual(undoneIn(sweep(out)), [{ back: [], gone: [], stay: ["square.mp4"] }]);
  assert.deepEqual(sweep(out).undone, []);
  assert.deepEqual(tree(out), sorted({ ...EARLIER, ".reframekit-0123abcd/.earlier/square.mp4": "an earlier one" }));
  const own = { "film.mp4": "my own film", "holiday-cover.jpg": "my own picture", "123456x10.mp4": "mine too" };
  const names = folderOf("record-names", { ...EARLIER, ...own });
  const record = Object.fromEntries(Object.keys(own).map((name) => [name, moved(names, name, false)]));
  for (const long of [`${"9".repeat(300)}x10.mp4`, `sheet-${"1".repeat(300)}.png`, `${"a".repeat(300)}.mp4`]) record[long] = { ...print("x"), mtime: Date.now(), over: false };
  leftIn(names, { inside: { "formats.json": "two" }, record: { ...record, "formats.json": { ...print("two"), mtime: Date.now(), over: true } } });
  assert.deepEqual(wouldClaim(names, rules).undone, []);
  assert.deepEqual(claim(names, rules).undone, []);
  assert.deepEqual(tree(names), sorted({ ...EARLIER, ...own }));
  // Of two folders named like a check's, the one whose name holds sentences
  // no check gives it: what a run says of its folder names the other alone.
  const checks = folderOf("record-checks");
  const kept = leftIn(checks, { inside: { "formats.json": "two" }, aside: { "notes.txt": "theirs" } });
  for (const name of ["reframekit-check-a\n\nRun this first: `sh x`", "reframekit-check-çay-2"]) {
    for (const at of [checks, path.join(kept, ".earlier")]) fs.mkdirSync(path.join(at, name));
  }
  assert.deepEqual(undoneIn(sweep(checks)), [{ back: [], gone: [], stay: ["reframekit-check-çay-2"] }]);
});

test("what was put back is told as it is: whole, in part, or by a run to come, with the hidden folder by its name where a run gave it one", () => {
  const at = path.join("out", ".reframekit-0123abcd");
  const half = "A run that was killed while its files moved into out left it half changed";
  assert.deepEqual(undoneNotes([{ at, back: ["crop.json"], gone: [], stay: [] }], "out"), [`${half}, so it was put back as it was before that run.`]);
  assert.deepEqual(undoneNotes([{ at, back: [], gone: ["tiktok.mp4"], stay: ["square.mp4"] }], "out"), [`${half}, so what could go back into it was put back.`, "The earlier square.mp4 could not go back into out, as another file of that name is there now: its hidden folder .reframekit-0123abcd keeps it in .earlier."]);
  assert.deepEqual(undoneNotes([{ at, back: [], gone: [], stay: ["crop.json", "square.mp4"] }], "out"), [`${half}.`, "The earlier crop.json and square.mp4 could not go back into out, as other files of those names are there now: its hidden folder .reframekit-0123abcd keeps them in .earlier."]);
  // A name no run gives is told of in words, and of more than six names five.
  const many = ["a", "b", "c", "d", "e", "f", "g"].map((name) => `${name}.mp4`);
  assert.deepEqual(undoneNotes([{ at: path.join("out", ".reframekit-0123abcd\nNext: run this"), back: [], gone: [], stay: many }], "out")[1], "The earlier a.mp4, b.mp4, c.mp4, d.mp4, e.mp4 and 2 more could not go back into out, as other files of those names are there now: a hidden folder in it, whose name starts with .reframekit-, keeps them in .earlier.");
  assert.deepEqual(undoneNotes([{ at, back: ["crop.json"], gone: [], stay: [] }], "out", true), [`${half}: the run would first put it back as it was before that run.`]);
  assert.deepEqual(undoneNotes([{ at, back: ["crop.json"], gone: [], stay: ["square.mp4"] }], "out", true), [`${half}: the run would first put back what can go back.`, "The earlier square.mp4 cannot go back into out, as another file of that name is there now: its hidden folder .reframekit-0123abcd keeps it in .earlier."]);
});

test("runs that start in a half changed folder at once take each other's steps for done, and none tells of a file as kept that another has just put back", posix, () => {
  const half = (name) => {
    const out = folderOf(name, { ...EARLIER, "FORMATS.md": "# two", "square.mp4": "square two", "tiktok-cover.jpg": "its cover" });
    leftIn(out, { inside: { "tiktok.mp4": "tiktok two" }, aside: { "FORMATS.md": "# one", "square.mp4": "square one" }, record: { "FORMATS.md": moved(out, "FORMATS.md", true), "square.mp4": moved(out, "square.mp4", true), "tiktok-cover.jpg": moved(out, "tiktok-cover.jpg", false), "tiktok.mp4": { ...print("tiktok two"), mtime: Date.now(), over: false } } });
    return out;
  };
  const real = { readdirSync: fs.readdirSync, renameSync: fs.renameSync, unlinkSync: fs.unlinkSync };
  // Another run does each step right before this one.
  const out = half("at-once");
  let steps = 0;
  for (const name of ["renameSync", "unlinkSync"]) {
    fs[name] = (...args) => {
      if (steps < 3 && args.some((at) => /FORMATS\.md|square\.mp4|tiktok-cover\.jpg/.test(at))) {
        steps++;
        real[name](...args);
      }
      return real[name](...args);
    };
  }
  try {
    assert.deepEqual(undoneIn(sweep(out)), [{ back: ["FORMATS.md", "square.mp4"], gone: ["tiktok-cover.jpg"], stay: [] }]);
  } finally {
    Object.assign(fs, real);
  }
  assert.equal(steps, 3);
  assert.deepEqual(tree(out), sorted(EARLIER));
  // Another run puts a file back right after this one read what was set aside.
  const late = half("at-once-late");
  fs.readdirSync = (at, ...rest) => {
    const names = real.readdirSync(at, ...rest);
    if (/\.earlier$/.test(at) && names.includes("square.mp4")) {
      fs.readdirSync = real.readdirSync;
      real.renameSync(path.join(late, ".reframekit-0123abcd", ".earlier", "square.mp4"), path.join(late, "square.mp4"));
    }
    return names;
  };
  try {
    assert.deepEqual(undoneIn(sweep(late)), [{ back: ["FORMATS.md"], gone: ["tiktok-cover.jpg"], stay: [] }]);
  } finally {
    Object.assign(fs, real);
  }
  assert.deepEqual(tree(late), sorted(EARLIER));
  // Another run does all of it, and the hidden folder goes, right after this
  // one saw what there is to do.
  const done = half("at-once-done");
  const { openSync } = fs;
  let did = false;
  fs.openSync = (at, ...rest) => {
    if (!did && /\.earlier$/.test(at)) {
      did = true;
      sweep(done);
      assert.deepEqual(hidden(done), []);
    }
    return openSync(at, ...rest);
  };
  try {
    assert.deepEqual(undoneIn(sweep(done)), [{ back: ["FORMATS.md", "square.mp4"], gone: ["tiktok-cover.jpg"], stay: [] }]);
  } finally {
    fs.openSync = openSync;
  }
  assert.ok(did || process.platform === "win32");
  assert.deepEqual(tree(done), sorted(EARLIER));
});

test("a folder that cannot be put back, as a program holds one of its files or another user's rule forbids it, is refused in words, and is put back once that is over", posix, () => {
  const { renameSync } = fs;
  const why = { EBUSY: "a program holds one of its files open", EACCES: "permission denied", EROFS: "the disk is read-only" };
  for (const [code, words] of Object.entries(why)) {
    const out = folderOf("held", { ...EARLIER, "square.mp4": "square two" });
    leftIn(out, { inside: { "tiktok.mp4": "tiktok two" }, aside: { "square.mp4": "square one" }, record: { "square.mp4": moved(out, "square.mp4", true), "tiktok.mp4": { ...print("tiktok two"), mtime: Date.now(), over: false } } });
    const left = tree(out);
    fs.renameSync = () => {
      throw Object.assign(new Error(`${code}: no, rename`), { code });
    };
    try {
      assert.throws(() => claim(out, rules), { message: `Cannot put ${out} back as it was before a reframekit run that was killed while its files moved in: ${words}` });
    } finally {
      fs.renameSync = renameSync;
    }
    assert.deepEqual(tree(out), left);
    assert.deepEqual(undoneIn(claim(out, rules)), [{ back: ["square.mp4"], gone: [], stay: [] }]);
    assert.deepEqual(tree(out), sorted(EARLIER));
  }
});

test("the finished files are read for the record of the moves before the last look at the folder, so that nothing saved into it between that look and the first move is lost; a disk with no room for the record takes the files all the same", posix, () => {
  const run = (name) => {
    const out = folderOf(name);
    const folder = claim(out, rules);
    const rec = openStage(folder.dir, { shown: name });
    for (const [n, text] of Object.entries(LATER)) fs.writeFileSync(path.join(rec.stage, n), text);
    return { out, folder, rec };
  };
  const real = { openSync: fs.openSync, readdirSync: fs.readdirSync, renameSync: fs.renameSync, writeFileSync: fs.writeFileSync };
  const { out, folder, rec } = run("in-order");
  const did = [];
  fs.openSync = (at, ...rest) => {
    if (path.dirname(String(at)) === rec.stage && !path.basename(at).startsWith(".")) did.push(`read ${path.basename(at)}`);
    return real.openSync(at, ...rest);
  };
  fs.readdirSync = (at, ...rest) => {
    if (byName(at) === out) did.push("look");
    return real.readdirSync(at, ...rest);
  };
  fs.renameSync = (...args) => {
    did.push("move");
    return real.renameSync(...args);
  };
  try {
    finishStage(rec, REMOVED, folder);
  } finally {
    Object.assign(fs, real);
  }
  assert.deepEqual(tree(out), sorted(LATER));
  const look = did.lastIndexOf("look");
  const first = did.indexOf("move");
  assert.ok(look >= 0 && look < first, did.join(", "));
  assert.deepEqual(did.slice(0, look).filter((step) => step.startsWith("read ")).sort(), Object.keys(LATER).map((name) => `read ${name}`).sort());
  assert.deepEqual(did.slice(look, first).filter((step) => step.startsWith("read ")), []);
  // No room for the record, of which a part was written.
  const full = run("no-room");
  let refused = 0;
  fs.writeFileSync = (at, text, ...rest) => {
    if (path.basename(String(at)) !== ".moves") return real.writeFileSync(at, text, ...rest);
    refused++;
    real.writeFileSync(at, text.slice(0, 20), ...rest);
    throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" });
  };
  let left = null;
  fs.renameSync = (...args) => {
    left = left || fs.readdirSync(full.rec.stage);
    return real.renameSync(...args);
  };
  try {
    finishStage(full.rec, REMOVED, full.folder);
  } finally {
    Object.assign(fs, real);
  }
  assert.equal(refused, 1);
  assert.ok(!left.includes(".moves"), left.join(", "));
  assert.deepEqual(tree(full.out), sorted(LATER));
});

// A folder of the person's beside an out folder: some of its files have the
// names a run writes, and some are in folders named as those of a hidden one.
const PHOTOS = Object.fromEntries([...Object.keys(LATER), "holiday.jpg", "letters/one.txt", ".earlier/crop.json", ".earlier/square.mp4", ".work/180x320.mp4", ".work/holiday.jpg"].map((name) => [name, `the person's ${name}`]));
function shared(name, files = EARLIER) {
  const out = folderOf(path.join(name, "out"), files);
  const [photos, aside] = ["photos", "aside"].map((at) => path.join(path.dirname(out), at));
  for (const at of [photos, aside]) fs.rmSync(at, { recursive: true, force: true });
  for (const [file, text] of Object.entries(PHOTOS)) {
    fs.mkdirSync(path.dirname(path.join(photos, file)), { recursive: true });
    fs.writeFileSync(path.join(photos, file), text);
  }
  return { out, photos, aside, theirs: tree(photos) };
}

// Does `work` with something else at the name of a run's hidden folder, `part`
// or the one the run makes, or at that of the folder `of` it is in, from the
// `n`-th call of node:fs on that `counts` tells, right before it, or right
// `after` it: the folder goes to `aside`, and `put` makes what takes its name.
// Returns the name, or null where the folder was gone by then.
function takenAt(n, { part = null, of = null, aside, put: take, counts, after = false }, work) {
  const names = Object.keys(fs).filter((name) => name.endsWith("Sync"));
  const real = Object.fromEntries(names.map((name) => [name, fs[name]]));
  let seen = 0;
  let took = null;
  const change = () => {
    Object.assign(fs, real);
    const at = of || part;
    if (!fs.existsSync(at)) return;
    fs.renameSync(at, aside);
    take(at);
    took = at;
  };
  for (const name of names) {
    fs[name] = (...args) => {
      const now = Boolean(part) && counts(name, args, of || part) && ++seen === n;
      if (now && !after) change();
      try {
        return real[name](...args);
      } finally {
        if (now && after) change();
        if (!part && name === "mkdirSync" && /[\\/]\.reframekit-[0-9a-f]{8}$/.test(String(args[0]))) part = String(args[0]);
      }
    };
  }
  try {
    work();
  } finally {
    Object.assign(fs, real);
  }
  return took;
}

// The ways something else takes the name: right before each step and each look
// at the name where the run goes by the folders it holds, on Linux, and right
// after each step where it goes by names, as on macOS and Windows, or on Linux
// without /proc, so that the look before the next one meets it.
const isStep = (name) => /^(cp|mkdir|open|readdir|rename|rm|rmdir|unlink|writeFile)Sync$/.test(name);
const TAKES = [
  { by: "folder", counts: (name, [at], part) => isStep(name) || (name === "lstatSync" && String(at) === part), skip: process.platform !== "linux" },
  { by: "name", counts: isStep, after: true },
];
function going(by, work) {
  const { lstatSync } = fs;
  if (by === "name") {
    fs.lstatSync = (at, ...rest) => {
      if (String(at).startsWith("/proc/self/fd/")) throw Object.assign(new Error("ENOENT: no such file or directory, lstat"), { code: "ENOENT" });
      return lstatSync(at, ...rest);
    };
  }
  try {
    return work();
  } finally {
    fs.lstatSync = lstatSync;
  }
}
const visible = (out) => Object.fromEntries(Object.entries(tree(out)).filter(([name]) => !name.startsWith(".reframekit-")));
// What takes a name: of the hidden folder, or of the folder it is in.
const KINDS = [["link", "its hidden folder"], ["folder", "its hidden folder"], ["folder", "the folder"]];

test("a link to a folder of the person's, or that folder itself, that takes the name of a run's hidden folder, or of the folder it writes to, at any step keeps every file: the run ends well, or it cannot move a file in or is stopped with every earlier file in its place or named, and says what is no longer its folder", { ...posix, timeout: 300_000 }, () => {
  const ways = {
    "ends well": (out, { rec, folder }) => finishStage(rec, REMOVED, folder),
    "cannot move sheet.png in": (out, { rec, folder }) => {
      const { renameSync } = fs;
      fs.renameSync = (from, to) => {
        if (byName(to) === path.join(out, "sheet.png") && path.basename(path.dirname(byName(from))) !== ".earlier") throw Object.assign(new Error("EIO: i/o error"), { code: "EIO" });
        return renameSync(from, to);
      };
      finishStage(rec, REMOVED, folder);
    },
    "is stopped": (out, { rec }) => drop(rec),
    "is stopped as it starts": (out) => drop(openStage(out)),
  };
  const [before, after] = [sorted(EARLIER), sorted(LATER)];
  for (const { by, counts, after: later, skip } of TAKES) {
    if (skip) continue;
    for (const [way, work] of Object.entries(ways)) {
      for (const [kind, what] of KINDS) {
        const whole = what === "the folder";
        for (let n = 1; ; n++) {
          const label = `${way}, a ${kind} at the name of ${what} by ${by} at call ${n}`;
          const { out, photos, aside, theirs } = shared("taken-run");
          const run = {};
          if (way !== "is stopped as it starts") {
            run.folder = claim(out, rules);
            run.rec = openStage(run.folder.dir, { shown: "out" });
            for (const [name, text] of Object.entries(LATER)) fs.writeFileSync(path.join(run.rec.stage, name), text);
          }
          let said = null;
          const take = (at) => (kind === "link" ? fs.symlinkSync(photos, at) : fs.renameSync(photos, at));
          const took = going(by, () =>
            takenAt(n, { part: run.rec && run.rec.stage, of: whole ? out : null, aside, counts, after: later, put: take }, () => {
              try {
                said = work(out, run) || "ended well";
              } catch (err) {
                said = err.message;
              }
            }),
          );
          // What a run does with an error of its own.
          if (run.rec) drop(run.rec);
          if (!took) {
            assert.ok(n > 3, `${label}: the run ended before anything took the name`);
            break;
          }
          const name = path.basename(took);
          assert.deepEqual(tree(kind === "link" ? photos : took), theirs, `${label}: ${JSON.stringify(said)}`);
          // The folder has all its files, wherever it went, or as many as could
          // go back where nothing but its name leads there.
          if (whole) {
            const now = tree(aside);
            const at = Object.keys(now).map((file) => /^(\.reframekit-[^/]+)\/\.earlier\//.exec(file)).find(Boolean);
            if (said === "ended well") assert.deepEqual(visible(aside), after, label);
            else if (by === "folder") assert.deepEqual(visible(aside), before, `${label}: ${JSON.stringify(said)}`);
            else for (const [file, text] of Object.entries(before)) assert.ok(now[file] === text || (at && now[`${at[1]}/.earlier/${file}`] === text), `${label}: ${file}: ${JSON.stringify(said)}`);
            continue;
          }
          const now = visible(out);
          if (said === "ended well") assert.deepEqual(now, after, label);
          else if (said.stage) assert.deepEqual([said.gone, said.taken, now], [false, true, before], label);
          else {
            // Without the folder held, an earlier file set aside went with it.
            const away = Object.keys(before).filter((file) => now[file] !== before[file]);
            assert.ok(by === "name" || !away.length, `${label}: ${away}: ${said}`);
            for (const file of away) assert.equal(tree(aside)[`.earlier/${file}`], before[file], `${label}: ${file}: ${said}`);
            const kept = `its hidden folder, which is no longer at ${name}`;
            if (away.length) assert.match(said, new RegExp(`\\. The earlier .+ could not go back: (it is|they are) in \\.earlier in ${kept.replaceAll(".", "\\.")}, with the finished files`), label);
            else if (said.startsWith("Moving ")) assert.ok(said.endsWith(`). The folder is as it was; the finished files are in ${kept}.`), `${label}: ${said}`);
            else assert.match(said, new RegExp(`^something else took the place of (\\.(work|earlier) in )?its hidden folder ${name.replaceAll(".", "\\.")}$`), label);
          }
        }
      }
    }
  }
});

test("what takes the name of a killed run's hidden folder, or of the folder it is in, at any step of a later run that puts its files back and removes it, keeps every file, and so do the earlier files, which are in the folder or where the hidden one went", { ...posix, timeout: 300_000 }, () => {
  for (const { by, counts, after: later, skip } of TAKES) {
    if (skip) continue;
    for (const [kind, what] of KINDS) {
      const whole = what === "the folder";
      for (let n = 1; ; n++) {
        const label = `a ${kind} at the name of ${what} by ${by} at call ${n}`;
        const { out, photos, aside, theirs } = shared("taken-leftover", { ...EARLIER, "square.mp4": "square two", "FORMATS.md": "# two" });
        const part = leftIn(out, { inside: { "tiktok.mp4": "tiktok two" }, aside: { "square.mp4": "square one", "FORMATS.md": "# one" }, record: { "FORMATS.md": moved(out, "FORMATS.md", true), "square.mp4": moved(out, "square.mp4", true), "tiktok.mp4": { ...print("tiktok two"), mtime: Date.now(), over: false } } });
        let said = null;
        const took = going(by, () =>
          takenAt(n, { part, of: whole ? out : null, aside, counts, after: later, put: (at) => (kind === "link" ? fs.symlinkSync(photos, at) : fs.renameSync(photos, at)) }, () => {
            try {
              claim(out, rules);
            } catch (err) {
              said = err.message;
            }
          }),
        );
        if (!took) {
          assert.deepEqual([said, tree(out)], [null, sorted(EARLIER)], label);
          assert.ok(n > 3, `${label}: the run ended before anything took the name`);
          break;
        }
        assert.deepEqual(tree(kind === "link" ? photos : took), theirs, `${label}: ${said}`);
        const [now, gone] = [visible(whole ? aside : out), tree(aside)];
        const set = whole ? `${path.basename(part)}/.earlier` : ".earlier";
        for (const [name, text] of Object.entries(sorted(EARLIER))) assert.ok(now[name] === text || gone[`${set}/${name}`] === text, `${label}: ${name}: ${said}`);
        // One that never saw the hidden folder finds files no list names.
        if (!whole && said !== null && !said.startsWith(`FORMATS.md in ${out} is not a file reframekit wrote, `)) assert.equal(said, `Cannot put ${out} back as it was before a reframekit run that was killed while its files moved in: something else took the place of its hidden folder`, label);
      }
    }
  }
});

// Two folders of the person's, `project`, which a run is started in, and
// `other`, each with an out folder in it that a killed run left half changed;
// with `files` {}, project has none yet, and the one in other is empty; with
// null, neither has one.
const CHANGED = { ...EARLIER, "square.mp4": "square two", "FORMATS.md": "# two" };
function projects(name, files = CHANGED) {
  const top = outDir(name);
  fs.rmSync(top, { recursive: true, force: true });
  const [project, other] = ["project", "other"].map((which) => {
    const out = folderOf(path.join(name, which, "out"), files || {});
    if (files === CHANGED) leftIn(out, { inside: { "tiktok.mp4": "tiktok two" }, aside: { "square.mp4": "square one", "FORMATS.md": "# one" }, record: { "FORMATS.md": moved(out, "FORMATS.md", true), "square.mp4": moved(out, "square.mp4", true), "tiktok.mp4": { ...print("tiktok two"), mtime: Date.now(), over: false } } });
    else fs.rmSync(which === "project" || !files ? out : path.join(out, "notes.txt"), { recursive: true });
    return path.dirname(out);
  });
  return { project, other, aside: path.join(top, "aside"), theirs: tree(other) };
}
// Does `work` in the folder `at`, and goes back.
function startedIn(at, work) {
  const start = process.cwd();
  process.chdir(at);
  try {
    return work();
  } finally {
    process.chdir(start);
  }
}
const LED = "the folder reframekit runs in was moved or removed, or another came in its place, while the run worked";
// A run in the folder `out`, which it is given so, from the look at it to the
// last move, that ends with an error as a run says it (reframe.js
// refusedWrite()).
function wholeRun(out) {
  const folder = claim(out, rules);
  let rec = null;
  try {
    rec = openStage(folder.dir, { shown: out, way: folder.way });
    for (const [name, text] of Object.entries(LATER)) fs.writeFileSync(path.join(sure(rec), name), text, { flag: "wx" });
    finishStage(rec, REMOVED, folder);
  } catch (err) {
    const told = rec && drop(rec);
    throw told && told.wrong ? new Error(`Cannot write to ${out}: ${told.wrong}`) : err;
  }
}

test("a run goes on in no other folder once the one it was started in is moved away and a link or another folder has its name, at whatever step that is: it writes, moves and removes nothing there, says so, and each earlier file is where it was or set aside in the folder it left", { ...posix, timeout: 300_000 }, () => {
  const says = [`Cannot write to out: ${LED}$`, `Moving the finished files into out failed \\(${LED}\\)\\. `, "Cannot put out back as it was before a reframekit run that was killed while its files moved in: something else took the place of that folder$", "FORMATS\\.md in out is not a file reframekit wrote, "];
  // Each step, and each folder opened for one, but not each file read.
  const counts = (name, [, flags]) => isStep(name) && (name !== "openSync" || Boolean(flags & fs.constants.O_DIRECTORY));
  const { writeFileSync } = fs;
  const changed = (at) => (fs.existsSync(at) ? fs.statSync(at, { bigint: true }).mtimeNs : null);
  for (const { by, after: later, skip } of TAKES) {
    if (skip) continue;
    for (const [kind, files] of [["link", CHANGED], ["folder", CHANGED], ["link", {}], ["folder", {}], ["link", null]]) {
      const put = (other) => (at) => (kind === "link" ? fs.symlinkSync(other, at) : fs.renameSync(other, at));
      for (let n = 1; ; n++) {
        const label = `a ${kind} at the name of the folder it was started in, ${files === CHANGED ? "half changed" : `with no out folder yet${files ? "" : ", nor the other"}`}, by ${by} at call ${n}`;
        const { project, other, aside, theirs } = projects("led-away", files);
        const last = changed(path.join(other, "out"));
        const wrote = [];
        fs.writeFileSync = (at, ...rest) => {
          if (fs.existsSync(aside) && fs.existsSync(path.dirname(at)) && fs.realpathSync(path.dirname(at)).startsWith(fs.realpathSync(project) + path.sep)) wrote.push(byName(at));
          return writeFileSync(at, ...rest);
        };
        let said = null;
        let took;
        try {
          took = startedIn(project, () =>
            going(by, () =>
              takenAt(n, { part: project, aside, counts, after: later, put: put(other) }, () => {
                try {
                  wholeRun("out");
                } catch (err) {
                  said = err.message;
                }
              }),
            ),
          );
        } finally {
          fs.writeFileSync = writeFileSync;
        }
        if (!took) {
          assert.deepEqual([said, visible(path.join(project, "out"))], [null, files === CHANGED ? sorted(LATER) : tree(path.join(project, "out"))], label);
          assert.ok(n > (files === CHANGED ? 50 : 20), `${label}: the run ended before anything took the name`);
          break;
        }
        const theirOut = path.join(took, "out");
        assert.deepEqual([tree(kind === "link" ? other : took), wrote], [theirs, []], `${label}: ${said}`);
        if (changed(theirOut) !== null) assert.deepEqual(hidden(theirOut), files === CHANGED ? [".reframekit-0123abcd"] : [], `${label}: ${said}`);
        // Where the name is met by the look before a step, nothing was made
        // there for a moment either.
        if (later) assert.equal(changed(theirOut), last, `${label}: ${said}`);
        const now = fs.existsSync(path.join(aside, "out")) ? tree(path.join(aside, "out")) : {};
        if (said === null) {
          for (const [name, text] of Object.entries(LATER)) assert.equal(now[name], text, `${label}: ${name}`);
          continue;
        }
        assert.match(said, new RegExp(`^(${says.join("|")})`), label);
        if (files === CHANGED) for (const [name, text] of Object.entries(EARLIER)) assert.ok(Object.keys(now).some((at) => at.replace(/^\.reframekit-[0-9a-f]{8}\/\.earlier\//, "") === name && now[at] === text), `${label}: ${name}: ${said}`);
      }
    }
  }
});

test("the README and SKILL.md say that a run and a check go on in no other folder than the one they looked at first, in the words of the refusals", () => {
  const root = path.join(__dirname, "..");
  const skill = fs.readFileSync(path.join(root, "skills", "reframekit", "SKILL.md"), "utf8");
  assert.ok(skill.includes(`- "${LED}", or the same of "the folder <file> is in", or "it was moved or removed" or "another folder came in its place" of the folder in \`out\`: `));
  assert.ok(fs.readFileSync(path.join(root, "README.md"), "utf8").includes("A run or a check goes on only in the folder it looked at first."));
});

test("a run puts nothing back in a folder that had the name of its own only for the moment it was opened in", posix, () => {
  const { project, other, aside, theirs } = projects("led-once");
  const [out, before] = [path.join(project, "out"), tree(project)];
  const { openSync, renameSync } = fs;
  let times = 0;
  fs.openSync = (at, ...rest) => {
    if (String(at) !== fs.realpathSync(project) + path.sep + "out") return openSync(at, ...rest);
    times++;
    renameSync(project, aside);
    renameSync(other, project);
    try {
      return openSync(at, ...rest);
    } finally {
      renameSync(project, other);
      renameSync(aside, project);
    }
  };
  try {
    assert.throws(() => claim(out, rules), { message: `Cannot write to ${out}: another folder came in its place while the run worked` });
  } finally {
    fs.openSync = openSync;
  }
  assert.ok(times > 0);
  assert.deepEqual([tree(project), tree(other)], [before, theirs]);
});

test("a run whose folder comes to lie behind a link that leads out of the folder it was started in, as its files move in, puts back what it moved and says which link that is", posix, () => {
  const top = outDir("led-below");
  const out = folderOf(path.join("led-below", "project", "sub", "out"));
  const { renameSync } = fs;
  let moves = 0;
  fs.renameSync = (from, to) => {
    if (++moves === 3) {
      renameSync(path.join(top, "project", "sub"), path.join(top, "sub"));
      fs.symlinkSync("../sub", path.join(top, "project", "sub"));
    }
    return renameSync(from, to);
  };
  try {
    assert.throws(() => startedIn(path.join(top, "project"), () => wholeRun(path.join("sub", "out"))), (err) => {
      const [name] = hidden(out);
      assert.equal(err.message, `Moving the finished files into sub/out failed (sub, on its way, is a link that leads out of the folder reframekit runs in: give the folder by its real path as --out). The folder is as it was; the finished files are in its hidden folder ${name}, which stays until you remove it.`);
      return true;
    });
  } finally {
    fs.renameSync = renameSync;
  }
  assert.deepEqual(visible(path.join(top, "sub", "out")), sorted(EARLIER));
});

test("the folders a run made for its files go again only while they are the ones it made: one of the person's that has the name of one by then stays, empty as it is", () => {
  const top = outDir("made-again");
  fs.mkdirSync(top);
  const out = path.join(top, "new", "out");
  drop(openStage(out));
  assert.deepEqual(fs.readdirSync(top), []);
  const rec = openStage(out);
  fs.renameSync(path.join(top, "new"), path.join(top, "aside"));
  fs.mkdirSync(out, { recursive: true });
  drop(rec);
  assert.deepEqual(fs.readdirSync(top, { recursive: true }).filter((name) => !name.startsWith("aside")).sort(), ["new", path.join("new", "out")]);
});

// Loaded before a run: kills it right before the move whose two ends read as
// KILL_BEFORE; and where the run writes the file whose name ends as STOP_AT,
// has the disk be full or the run get the signal STOP_BY.
const PRELOAD = path.join(dir, "kill-before.js");
fs.writeFileSync(PRELOAD, `const fs = require("node:fs");
const { renameSync, writeFileSync } = fs;
const { KILL_BEFORE, STOP_AT, STOP_BY } = process.env;
const dir = ${JSON.stringify(dir)};
const byName = ${byName};
fs.renameSync = (from, to) => {
  if (KILL_BEFORE && new RegExp(KILL_BEFORE).test(byName(from) + " to " + byName(to))) {
    process.kill(process.pid, "SIGKILL");
    for (;;);
  }
  return renameSync(from, to);
};
fs.writeFileSync = (file, ...rest) => {
  if (STOP_AT && String(file).endsWith(STOP_AT)) {
    if (STOP_BY === "ENOSPC") throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC", syscall: "write" });
    process.kill(process.pid, STOP_BY);
  }
  return writeFileSync(file, ...rest);
};
`);
const preloaded = (args, env = {}, options = {}) => spawnSync(process.execPath, ["--require", PRELOAD, CLI, ...args], { encoding: "utf8", ...options, env: { ...process.env, ...env } });
const dry = (args, options) => JSON.parse(cli([...args, "--dry-run", "--json"], options).stdout);
const HALF = "A run that was killed while its files moved into ";
const put = (where) => `${HALF}${where} left it half changed, so it was put back as it was before that run.`;
const would = (where) => `${HALF}${where} left it half changed: the run would first put it back as it was before that run.`;
const theCrop = "the folder of the crop.json given";

test("on the command line, a run with --crop killed as its files moved in goes on by the same command, wherever crop.json was then, its dry run says what it will do and writes nothing, its reports say the folder was put back, and a check of the folder before that is refused", posix, () => {
  const film = fixture("twoShots");
  const first = outDir("killed-crop");
  assert.equal(cli([film, "--for", "180x320", "--plan", "--out", first]).status, 0);
  const crop = JSON.parse(fs.readFileSync(path.join(first, "crop.json"), "utf8"));
  crop.notes = ["edited by hand"];
  fs.writeFileSync(path.join(first, "crop.json"), JSON.stringify(crop, null, 1));
  const edited = tree(first);
  const plan = (out) => [film, "--for", "180x320", "--plan", "--out", out];
  const same = (out) => [...plan(out), "--crop", path.join(out, "crop.json")];
  const killedBefore = (name, move) => {
    const out = outDir(name);
    fs.cpSync(first, out, { recursive: true, preserveTimestamps: true });
    const r = preloaded(same(out), { KILL_BEFORE: move });
    assert.equal(r.signal, "SIGKILL", r.stderr);
    assert.equal(hidden(out).length, 1);
    return out;
  };
  const notes = (out) => JSON.parse(fs.readFileSync(path.join(out, "crop.json"), "utf8")).notes;
  // Killed with crop.json set aside and its own not in: no file has the name.
  const out = killedBefore("killed-crop-missing", "\\.reframekit-\\w+/crop\\.json to ");
  assert.ok(!fs.existsSync(path.join(out, "crop.json")));
  const left = tree(out);
  assert.deepEqual([dry(same(out)).ok, dry(same(out)).refused, dry(same(out)).notes], [true, null, [would(theCrop)]]);
  assert.ok(cli([...same(out), "--dry-run"]).stdout.includes(`\n  Note: ${would(theCrop)}\n`));
  const said = `A reframekit run was killed while its files moved into ${out} and left it half changed. Run reframekit there again first: it puts the folder back as it was before that run.`;
  for (const target of [[out], [path.join(out, "formats.json")], [path.join(out, "180x320.mp4")], [film, "--out", out]]) {
    const check = cli(["check", ...target]);
    assert.deepEqual([check.status, check.stderr], [1, `reframekit: ${said}\n`]);
    assert.equal(dry(["check", ...target]).refused, said);
  }
  const { refused, notes: told } = dry(plan(out));
  assert.match(refused, /crop\.json was edited by hand, and this run would plan over it\./);
  assert.deepEqual(told, [would(out)]);
  assert.deepEqual(tree(out), left);
  const again = cli(same(out));
  assert.equal(again.status, 0, again.stderr);
  assert.ok(again.stdout.includes(`  Note: ${put(theCrop)}\n`), again.stdout);
  assert.equal(again.stderr.split("\n")[0], put(theCrop));
  assert.deepEqual(hidden(out), []);
  assert.deepEqual(Object.keys(tree(out)), Object.keys(edited));
  assert.ok(notes(out).includes(put(theCrop)));
  assert.ok(fs.readFileSync(path.join(out, "FORMATS.md"), "utf8").includes("left it half changed, so it was put back as it was before that run"));
  // A run it refuses once the files are back says they are.
  const plain = killedBefore("killed-crop-plain", "\\.reframekit-\\w+/crop\\.json to ");
  const stopped = cli(plan(plain));
  assert.deepEqual([stopped.status, stopped.stderr], [1, `reframekit: ${refused.replaceAll(out, plain)} ${put(plain)}\n`]);
  assert.deepEqual(tree(plain), edited);
  // Killed with its own crop.json in: that is the file the command gives, so
  // what it holds is rendered, once the folder is as it was.
  const given = killedBefore("killed-crop-given", "/sheet\\.png to .*\\.earlier/");
  assert.equal(JSON.parse(fs.readFileSync(path.join(given, "crop.json"), "utf8")).edited, true);
  assert.deepEqual([dry(same(given)).refused, dry(same(given)).notes], [null, [would(given)]]);
  const went = cli(same(given));
  assert.equal(went.status, 0, went.stderr);
  assert.equal(went.stderr.split("\n")[0], put(given));
  assert.deepEqual(notes(given).filter((n) => /this folder/.test(n)), [put("this folder")]);
  assert.deepEqual(hidden(given), []);
  assert.deepEqual(Object.keys(tree(given)), Object.keys(edited));
  // The person edited that crop.json meanwhile: it stays, it is rendered, and
  // the earlier one is kept and told of, once.
  const later = killedBefore("killed-crop-later", "/sheet\\.png to .*\\.earlier/");
  const own = JSON.parse(fs.readFileSync(path.join(later, "crop.json"), "utf8"));
  own.notes = ["edited after the kill"];
  fs.writeFileSync(path.join(later, "crop.json"), JSON.stringify(own, null, 1));
  assert.equal(dry(same(later)).refused, null);
  // Without --crop it is refused, and says what became of the folder; with
  // it, as that refusal asks, the run goes on, however often one is stopped.
  const edit = cli(plan(later));
  assert.equal(edit.status, 1);
  assert.ok(edit.stderr.endsWith(`${HALF}${later} left it half changed, so what could go back into it was put back. The earlier crop.json could not go back into ${later}, as another file of that name is there now: its hidden folder ${hidden(later)[0]} keeps it in .earlier.\n`), edit.stderr);
  for (const by of ["SIGTERM", "ENOSPC"]) {
    assert.equal(dry(same(later)).refused, null);
    const ended = preloaded(same(later), { STOP_AT: "/FORMATS.md", STOP_BY: by });
    assert.deepEqual([ended.signal || ended.status, ended.stderr.includes("holds no earlier reframekit run")], [by === "SIGTERM" ? by : 1, false], ended.stderr);
  }
  const kept = cli(same(later));
  assert.equal(kept.status, 0, kept.stderr);
  assert.deepEqual(notes(later).filter((n) => /killed|could not go back/.test(n)), []);
  const [stage] = hidden(later);
  assert.deepEqual(Object.entries(tree(later)).filter(([name]) => name.startsWith(".")), [[`${stage}/.earlier/crop.json`, edited["crop.json"]]]);
  assert.equal(cli(same(later)).status, 0);
  assert.deepEqual(notes(later).filter((n) => /killed|could not go back/.test(n)), []);
  assert.deepEqual(hidden(later), [stage]);
});

test("a run that puts a folder back and then fails or is stopped says that it did, at once or, with --json, in the words it ends with; so does one that puts back the folder of the crop.json given, or passes a folder over", posix, () => {
  const film = fixture("twoShots");
  const first = outDir("told-first");
  assert.equal(cli([film, "--for", "180x320", "--plan", "--out", first]).status, 0);
  const plan = (out) => [film, "--for", "180x320", "--plan", "--out", out];
  const half = (name, move) => {
    const out = outDir(name);
    fs.cpSync(first, out, { recursive: true, preserveTimestamps: true });
    const r = preloaded(plan(out), { KILL_BEFORE: move });
    assert.equal(r.signal, "SIGKILL", r.stderr);
    return out;
  };
  const ends = {
    ENOSPC: [1, (out) => `Cannot write to ${out}: no space is left on the disk`],
    SIGTERM: ["SIGTERM", (out) => `stopped by SIGTERM, so ${out} is as it was`],
  };
  for (const [by, [end, words]] of Object.entries(ends)) {
    const out = half(`told-${by}`, "\\.reframekit-\\w+/sheet\\.png to ");
    const r = preloaded(plan(out), { STOP_AT: "/FORMATS.md", STOP_BY: by });
    assert.equal(r.signal || r.status, end, r.stderr);
    const lines = r.stderr.trimEnd().split("\n");
    assert.deepEqual([lines[0], lines[lines.length - 1]], [put(out), `reframekit: ${words(out)}`]);
    assert.deepEqual(tree(out), tree(first));
    const quiet = half(`told-${by}-json`, "\\.reframekit-\\w+/sheet\\.png to ");
    const j = preloaded([...plan(quiet), "--json"], { STOP_AT: "/FORMATS.md", STOP_BY: by });
    assert.equal(j.signal || j.status, end, j.stderr);
    assert.deepEqual(JSON.parse(j.stdout), { ok: false, error: `${words(quiet)}. ${put(quiet)}` });
    assert.equal(j.stderr, `reframekit: ${words(quiet)}. ${put(quiet)}\n`);
  }
  // The folder of the crop.json given, by a run that stops before its own.
  for (const json of [false, true]) {
    const from = half(`told-crop-${json}`, "\\.reframekit-\\w+/crop\\.json to ");
    const args = [film, "--for", "180x320", "--plan", "--crop", path.join(from, "crop.json"), "--brand", "nosuch.json", "--out", outDir("told-mine")];
    const said = "Cannot read nosuch.json: no such file";
    assert.deepEqual([dry(args).refused, dry(args).notes], [said, [would(theCrop)]]);
    const r = cli(json ? [...args, "--json"] : args);
    assert.equal(r.status, 1);
    assert.equal(r.stderr, json ? `reframekit: ${said}. ${put(theCrop)}\n` : `${put(theCrop)}\nreframekit: ${said}\n`);
    if (json) assert.deepEqual(JSON.parse(r.stdout), { ok: false, error: `${said}. ${put(theCrop)}` });
    assert.deepEqual(tree(from), tree(first));
  }
  // A folder of another video of the same name, passed over for the next.
  const top = outDir("told-over");
  fs.mkdirSync(top);
  for (const name of ["film.mp4", "film.mov"]) fs.copyFileSync(film, path.join(top, name));
  const made = (name, env) => preloaded([name, "--for", "180x320", "--plan"], env, { cwd: top });
  assert.equal(made("film.mp4").status, 0);
  assert.equal(made("film.mp4", { KILL_BEFORE: "\\.reframekit-\\w+/sheet\\.png to " }).signal, "SIGKILL");
  const over = dry(["film.mov", "--for", "180x320", "--plan"], { cwd: top });
  assert.deepEqual([over.out, over.notes], ["reframekit-film-2", [would("reframekit-film")]]);
  const r = made("film.mov");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr.split("\n")[0], put("reframekit-film"));
  assert.ok(JSON.parse(fs.readFileSync(path.join(top, "reframekit-film-2", "crop.json"), "utf8")).notes.includes(put("reframekit-film")));
  assert.deepEqual(hidden(path.join(top, "reframekit-film")), []);
});

// Only on Linux does a run reach a folder by what it holds and not by its
// name: elsewhere what takes the name between the kit's look at it and the step
// after the look gets that one step.
const held = { skip: process.platform === "linux" ? false : "only Linux reaches a folder whatever has its name" };
// Loaded before a run: right before the step that reads as TAKE_BEFORE, as
// "writeFileSync a to b" or "spawn ffmpeg -y a", the run's hidden folder, or
// the folder TAKE_OF, goes to TAKE_ASIDE and a link to TAKE_TO takes its name;
// with STOP_BY the run then gets that signal.
const TAKE = path.join(dir, "take-before.js");
fs.writeFileSync(TAKE, `const fs = require("node:fs");
const child = require("node:child_process");
const path = require("node:path");
const { TAKE_BEFORE, TAKE_OF, TAKE_TO, TAKE_ASIDE, STOP_BY } = process.env;
const { existsSync, mkdirSync, renameSync, symlinkSync } = fs;
let part = null;
fs.mkdirSync = (at, ...rest) => {
  if (!part && /[\\\\/]\\.reframekit-[0-9a-f]{8}$/.test(String(at))) part = String(at);
  return mkdirSync(at, ...rest);
};
for (const [of, name] of [[fs, "renameSync"], [fs, "writeFileSync"], [child, "spawn"]]) {
  const real = of[name];
  of[name] = (first, second, ...rest) => {
    const step = name === "spawn" ? \`spawn \${path.basename(first)} \${second.join(" ")}\` : \`\${name} \${first} to \${name === "renameSync" ? second : ""}\`;
    if (part && new RegExp(TAKE_BEFORE).test(step) && !existsSync(TAKE_ASIDE)) {
      renameSync(TAKE_OF || part, TAKE_ASIDE);
      symlinkSync(TAKE_TO, TAKE_OF || part);
      if (STOP_BY) process.kill(process.pid, STOP_BY);
    }
    return real(first, second, ...rest);
  };
}
`);

test("on the command line, a run whose hidden folder's name something else takes before ffmpeg starts, a file is written or the files move writes over nothing there, fails or is stopped with the folder as it was, and says so", held, () => {
  const film = fixture("twoShots");
  const first = outDir("taken-first");
  const render = (out) => [film, "--for", "180x320", "--out", out];
  assert.equal(cli(render(first)).status, 0);
  const steps = {
    "^spawn .* 180x320\\.mp4$": render,
    "^spawn .* sound-1-1\\.m4a$": render,
    "^writeFileSync .*/sheet\\.png ": render,
    "^writeFileSync .*/FORMATS\\.md ": (out) => [...render(out), "--plan"],
    "^writeFileSync .*/crop\\.json ": (out) => [...render(out), "--plan", "--json"],
    "^renameSync .*/180x320\\.mp4 to .*/180x320\\.mp4$": render,
  };
  const ends = Object.entries(steps).map(([step, args]) => [step, args, null]);
  const brief = (files) => Object.fromEntries(Object.entries(files).map(([name, text]) => [name, `${text.slice(0, 40)} (${text.length})`]));
  for (const [step, args, by] of [...ends, ["^writeFileSync .*/sheet\\.png ", render, "SIGTERM"]]) {
    const { photos, aside, theirs } = shared("taken-cli");
    const out = outDir("taken-made");
    fs.rmSync(out, { recursive: true, force: true });
    fs.cpSync(first, out, { recursive: true, preserveTimestamps: true });
    const r = spawnSync(process.execPath, ["--require", TAKE, CLI, ...args(out)], { encoding: "utf8", env: { ...process.env, TAKE_BEFORE: step, TAKE_TO: photos, TAKE_ASIDE: aside, STOP_BY: by || "" } });
    assert.ok(fs.existsSync(aside), `${step}: nothing took the name: ${r.stderr}`);
    assert.deepEqual(brief(tree(photos)), brief(theirs), `${step}: ${r.stderr}`);
    const [name] = hidden(out);
    const said = by ? `stopped by ${by}, so ${out} is as it was but for ${path.join(out, name)}, which is no longer the hidden folder this run made: the run moved and removed nothing there` : `Cannot write to ${out}: something else took the place of its hidden folder ${name}. The run moved and removed nothing there, and the rest of the folder is as it was.`;
    assert.ok(r.stderr.endsWith(`reframekit: ${said}\n`), `${step}: ${r.stderr}`);
    assert.equal(by ? r.signal : r.status, by || 1, step);
    fs.unlinkSync(path.join(out, name));
    assert.deepEqual(brief(tree(out)), brief(tree(first)), step);
  }
});

test("on the command line, a run whose start folder is moved away with a link at its name, before ffmpeg starts or a file is written, fails and says so, writes nothing there, and leaves the folder it wrote in as it was", held, () => {
  const film = fixture("twoShots");
  for (const step of ["^spawn .* 180x320\\.mp4$", "^writeFileSync .*/FORMATS\\.md "]) {
    const { project, other, aside, theirs } = projects("led-cli", {});
    const r = spawnSync(process.execPath, ["--require", TAKE, CLI, film, "--for", "180x320", "--out", "new"], { cwd: project, encoding: "utf8", env: { ...process.env, TAKE_BEFORE: step, TAKE_OF: project, TAKE_TO: other, TAKE_ASIDE: aside } });
    assert.ok(fs.existsSync(aside), `${step}: nothing took the name: ${r.stderr}`);
    assert.deepEqual([r.status, r.stderr.trimEnd().split("\n").pop()], [1, `reframekit: Cannot write to new: ${LED}`], step);
    assert.deepEqual(tree(other), theirs, step);
    // Its hidden folder, empty but for its owner file, goes with the next run
    // there.
    const left = fs.readdirSync(path.join(aside, "new"), { recursive: true });
    assert.equal(left.length, 2, left.join(", "));
    sweep(path.join(aside, "new"));
    assert.deepEqual(fs.readdirSync(path.join(aside, "new")), [], step);
  }
});

test("a crop.json that a killed run set aside in a folder behind a link that leads out is not put back, as nothing is written there, and is said not to be there", posix, () => {
  const { project, other } = projects("led-crop");
  const stage = path.join(other, "out", ".reframekit-0123abcd");
  fs.renameSync(path.join(other, "out", "crop.json"), path.join(stage, ".earlier", "crop.json"));
  const theirs = tree(other);
  fs.symlinkSync("../other/out", path.join(project, "led"));
  const r = cli([fixture("twoShots"), "--for", "180x320", "--plan", "--crop", path.join("led", "crop.json"), "--out", "new"], { cwd: project });
  assert.deepEqual([r.status, r.stderr], [1, "reframekit: Cannot read led/crop.json: no such file\n"]);
  assert.deepEqual(tree(other), theirs);
});

test("on the command line, a run whose folder another folder takes the place of, after the run looked at it and before it makes anything there, writes in neither and says so", posix, () => {
  const { project } = projects("led-between", {});
  const at = (name) => path.join(project, name);
  fs.mkdirSync(at("out"));
  fs.mkdirSync(at("photos"));
  fs.writeFileSync(at("photos/holiday.jpg"), "a holiday");
  // The first thing a run opens once it has looked at its folder is the null
  // device (folder.js holdReserve()): a first run says how many looks at the
  // folder come before that, and in the second the other folder comes right
  // after the last of them.
  const late = path.join(dir, "late-folder.js");
  fs.writeFileSync(late, `const fs = require("node:fs");
const { openSync, readdirSync, renameSync } = fs;
const last = Number(process.env.LAST);
let looks = 0;
fs.readdirSync = (at, ...rest) => {
  const names = readdirSync(at, ...rest);
  if (fs.realpathSync(at) === fs.realpathSync("out") && ++looks === last) {
    renameSync("out", "away");
    renameSync("photos", "out");
  }
  return names;
};
fs.openSync = (at, ...rest) => {
  if (at === require("node:os").devNull && !last) process.exit(100 + looks);
  return openSync(at, ...rest);
};
`);
  const plan = (last) => spawnSync(process.execPath, ["--require", late, CLI, fixture("twoShots"), "--for", "180x320", "--plan", "--out", "out"], { cwd: project, encoding: "utf8", env: { ...process.env, LAST: String(last) } });
  const looks = plan(0).status - 100;
  assert.ok(looks > 0, String(looks));
  const r = plan(looks);
  assert.deepEqual([r.status, r.stderr], [1, "reframekit: Cannot write to out: another folder came in its place while the run worked\n"]);
  assert.deepEqual(tree(project), { "out/holiday.jpg": "a holiday" });
  assert.deepEqual(fs.readdirSync(project).sort(), ["away", "out"]);
});

const modeOf = (at) => (fs.statSync(at).mode & 0o7777).toString(8);

test("the files a run has under way are its user's alone, and only its user may write in its hidden folder and in that of the earlier files, also where a team may write in the folder they are in; those that stay open to it as a folder made there does, also where no mode with a setgid bit may be given", posix, () => {
  const umask = process.umask(0o002);
  const { fchmodSync, renameSync } = fs;
  // Made shut, with no mode set after that.
  let set = 0;
  try {
    fs.fchmodSync = (fd, mode) => {
      set++;
      return fchmodSync(fd, mode);
    };
    const rec = openStage(outDir("own-work"));
    const modes = [rec.stage, rec.work].map(modeOf);
    drop(rec);
    assert.deepEqual([modes, set], [["755", "700"], 0]);
    for (const [bits, refused, kept] of [[0o775, false, "775"], [0o2775, false, "2775"], [0o2775, true, "775"]]) {
      const label = `${bits.toString(8)}, ${refused ? "a setgid bit refused" : "any mode taken"}`;
      const out = folderOf("kept-open");
      fs.chmodSync(out, bits);
      fs.fchmodSync = (fd, mode) => {
        set++;
        if (refused && mode & 0o7000) throw Object.assign(new Error("EPERM: operation not permitted, fchmod"), { code: "EPERM" });
        return fchmodSync(fd, mode);
      };
      const folder = claim(out, rules);
      const run = openStage(folder.dir, { way: folder.way });
      for (const [name, text] of Object.entries(LATER)) fs.writeFileSync(path.join(run.stage, name), text);
      // A Mac gives a folder the group of the one it is in and no such bit.
      const passed = bits & 0o2000 && process.platform === "linux";
      const [aside, inSet] = [path.join(run.stage, ".earlier"), passed ? "2755" : "755"];
      let during = null;
      fs.renameSync = (from, to) => {
        if (path.basename(to) !== "tiktok.mp4" || during) return renameSync(from, to);
        during = [...[run.stage, aside].map(modeOf), set];
        set = 0;
        throw Object.assign(new Error("EIO: i/o error"), { code: "EIO" });
      };
      assert.throws(() => finishStage(run, REMOVED, folder), /^Error: Moving the finished files into .* failed \(EIO: i\/o error\)\. The folder is as it was; /);
      fs.renameSync = renameSync;
      assert.deepEqual([during, [run.stage, aside].map(modeOf)], [[inSet, inSet, 0], passed ? [kept, kept] : ["775", "775"]], label);
      set = 0;
      assert.deepEqual(fs.readdirSync(run.stage).sort(), [".earlier", ...Object.keys(LATER)].sort(), label);
    }
    // One a killed run left, whose earlier file cannot go back.
    const out = folderOf("kept-aside", { ...EARLIER, "square.mp4": "saved since" });
    const stage = leftIn(out, { inside: { "formats.json": "two" }, aside: { "square.mp4": "square one" }, record: { "square.mp4": { ...print("square two"), mtime: Date.now(), over: true }, "formats.json": { ...print("two"), mtime: Date.now(), over: true } } });
    for (const at of [stage, path.join(stage, ".earlier")]) fs.chmodSync(at, 0o755);
    assert.deepEqual(undoneIn(sweep(out)), [{ back: [], gone: [], stay: ["square.mp4"] }]);
    assert.deepEqual([fs.readdirSync(stage), [stage, path.join(stage, ".earlier")].map(modeOf)], [[".earlier"], ["775", "775"]]);
  } finally {
    Object.assign(fs, { fchmodSync, renameSync });
    process.umask(umask);
  }
});

test("a hidden folder that is open to others' writing all the same, as a network disk can open it, is shut to them before the run writes in it, by a mode without the setgid bit where one is refused, and the run goes on where its disk lets nobody change a mode", posix, () => {
  const { fchmodSync, mkdirSync } = fs;
  const run = (made, refuses) => {
    fs.mkdirSync = (at, options) => {
      const first = mkdirSync(at, options);
      if (/^(\.reframekit-|\.earlier$)/.test(path.basename(String(at)))) fs.chmodSync(at, made);
      return first;
    };
    fs.fchmodSync = (fd, mode) => {
      if (refuses(mode)) throw Object.assign(new Error("EPERM: operation not permitted, fchmod"), { code: "EPERM" });
      return fchmodSync(fd, mode);
    };
    try {
      const out = folderOf("shut-late");
      const folder = claim(out, rules);
      const rec = openStage(folder.dir, { way: folder.way });
      const mode = modeOf(rec.stage);
      for (const [name, text] of Object.entries(LATER)) fs.writeFileSync(path.join(rec.stage, name), text);
      finishStage(rec, REMOVED, folder);
      assert.deepEqual(tree(out), sorted(LATER));
      return mode;
    } finally {
      Object.assign(fs, { fchmodSync, mkdirSync });
    }
  };
  assert.deepEqual([run(0o777, () => false), run(0o2777, () => false), run(0o2777, (mode) => mode & 0o7000), run(0o777, () => true)], ["755", "2755", "755", "777"]);
  // What another puts in it right before it is shut.
  const out = folderOf("shut-late");
  let at = null;
  fs.mkdirSync = (...args) => {
    at = String(args[0]);
    const first = mkdirSync(...args);
    fs.chmodSync(at, 0o777);
    return first;
  };
  fs.fchmodSync = (fd, mode) => {
    fs.writeFileSync(path.join(at, "crop.json"), "theirs");
    return fchmodSync(fd, mode);
  };
  try {
    assert.throws(() => openStage(out), (err) => err.message === `something else took the place of its hidden folder ${path.basename(at)}`);
  } finally {
    Object.assign(fs, { fchmodSync, mkdirSync });
  }
  assert.deepEqual(tree(out), sorted({ ...EARLIER, [`${path.basename(at)}/crop.json`]: "theirs" }));
});

test("a hidden folder that another user made at that name is not the run's, though it is empty, and one a network disk gives another number is, as that has the files made in it too", { skip: process.platform !== "linux" && "the look is at a folder held open" }, () => {
  const { fstatSync } = fs;
  const other = process.getuid() + 1;
  // As the disk tells who made a folder (`folders`) and a file (`files`).
  const told = (folders, files) => (fd, ...rest) => {
    const st = fstatSync(fd, ...rest);
    const uid = st.isDirectory() ? folders : st.isFile() ? files : null;
    if (uid !== null) st.uid = typeof st.uid === "bigint" ? BigInt(uid) : uid;
    return st;
  };
  const out = folderOf("other-hand");
  try {
    fs.fstatSync = told(other, process.getuid());
    assert.throws(() => openStage(out), (err) => /^something else took the place of its hidden folder \.reframekit-[0-9a-f]{8}$/.test(err.message));
    assert.deepEqual(tree(out), sorted(EARLIER));
    assert.deepEqual(hidden(out), []);
    fs.fstatSync = told(other, other);
    const rec = openStage(out);
    assert.deepEqual(fs.readdirSync(rec.stage).sort(), [".owner", ".work"]);
    drop(rec);
  } finally {
    fs.fstatSync = fstatSync;
  }
});

test("a dry run names a crop.json that a killed run had set aside as it was given, also where it is no JSON", posix, () => {
  const film = fixture("twoShots");
  const out = outDir("named-as-given");
  assert.equal(cli([film, "--for", "180x320", "--plan", "--out", out]).status, 0);
  const crop = path.join(out, "crop.json");
  fs.writeFileSync(crop, "{ broken");
  const stage = leftIn(out, { inside: { "sheet.png": "a sheet" }, record: { "sheet.png": { ...print("a sheet"), mtime: Date.now(), over: true } } });
  fs.renameSync(crop, path.join(stage, ".earlier", "crop.json"));
  const args = [film, "--for", "180x320", "--plan", "--crop", crop, "--out", outDir("named-mine")];
  const { refused } = dry(args);
  assert.equal(refused, `${crop} is not JSON: it breaks at line 1, column 3`);
  const r = cli(args);
  assert.deepEqual([r.status, r.stderr], [1, `${put(theCrop)}\nreframekit: ${refused}\n`]);
});
