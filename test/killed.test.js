"use strict";

// A run killed outright (kill -9, or the system when memory runs out) while
// its files move in: the next run there puts the folder back as it was
// before it, whatever step it was killed at, a dry run says what that run
// will do and writes nothing, and a hidden folder made by anyone else has it
// move nothing (lib/folder.js sweep()).

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { spawn, spawnSync } = require("node:child_process");
const { fixture, cli, outDir, dir, CLI } = require("./helpers");
const { claim, wouldClaim, sweep, openStage, finishStage, startOf, digestOf } = require("../skills/reframekit/scripts/lib/folder");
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
  const raw = { reframekit: "0.2.3", run: name, video: "killed.mp4", written: Object.fromEntries(of.map(([n, text]) => [n, print(text).bytes])), hashes: Object.fromEntries(of.map(([n, text]) => [n, print(text).hash])), files: [] };
  return JSON.stringify({ ...raw, digest: digestOf(raw) });
};
const report = (checked, md) => JSON.stringify({ reframekit: "0.2.3", checked, written: { "CHECK.md": print(md).bytes }, hashes: { "CHECK.md": print(md).hash } });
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
// of that, a step being each time it makes, moves or removes something.
// Returns the process, and what it said where it came to its end.
const KILLED = path.join(dir, "killed.js");
fs.writeFileSync(KILLED, `"use strict";
const fs = require("node:fs");
const path = require("node:path");
const [lib, out, way, step, files, removed, video] = process.argv.slice(2);
const { claim, openStage, finishStage } = require(lib);
let armed = false;
let steps = 0;
for (const name of ["linkSync", "mkdirSync", "renameSync", "rmdirSync", "rmSync", "unlinkSync", "writeFileSync"]) {
  const real = fs[name];
  fs[name] = (...args) => {
    if (armed && ++steps === Number(step)) {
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
// it had set aside, `record` what it says of its moves.
const dead = Number(spawnSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"], { encoding: "utf8" }).stdout);
function leftIn(out, { inside = {}, aside = {}, record = null, name = ".reframekit-0123abcd" }) {
  const stage = path.join(out, name);
  fs.mkdirSync(path.join(stage, ".earlier"), { recursive: true });
  fs.writeFileSync(path.join(stage, ".owner"), JSON.stringify({ pid: dead, host: os.hostname(), dir: out }));
  for (const [n, text] of Object.entries(inside)) fs.writeFileSync(path.join(stage, n), text);
  for (const [n, text] of Object.entries(aside)) fs.writeFileSync(path.join(stage, ".earlier", n), text);
  if (record) fs.writeFileSync(path.join(stage, ".moves"), JSON.stringify(record));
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
    if ((from === path.join(rec.stage, "sheet.png") && to === path.join(out, "sheet.png")) || from === path.join(rec.stage, ".earlier", "FORMATS.md")) throw Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" });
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

test("on the command line, a run with --crop killed as its files moved in goes on by the same command, wherever crop.json was then, its dry run says what it will do and writes nothing, its reports say the folder was put back, and a check of the folder before that is refused", posix, () => {
  // Kills the run right before the move whose two ends read as KILL_BEFORE.
  const preload = path.join(dir, "kill-before.js");
  fs.writeFileSync(preload, `const fs = require("node:fs");
const { renameSync } = fs;
fs.renameSync = (from, to) => {
  if (new RegExp(process.env.KILL_BEFORE).test(from + " to " + to)) {
    process.kill(process.pid, "SIGKILL");
    for (;;);
  }
  return renameSync(from, to);
};
`);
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
    const r = spawnSync(process.execPath, ["--require", preload, CLI, ...same(out)], { encoding: "utf8", env: { ...process.env, KILL_BEFORE: move } });
    assert.equal(r.signal, "SIGKILL", r.stderr);
    assert.equal(hidden(out).length, 1);
    return out;
  };
  const dry = (args) => JSON.parse(cli([...args, "--dry-run", "--json"]).stdout);
  const put = (where) => `A run that was killed while its files moved into ${where} left it half changed, so it was put back as it was before that run.`;
  const notes = (out) => JSON.parse(fs.readFileSync(path.join(out, "crop.json"), "utf8")).notes;
  // Killed with crop.json set aside and its own not in: no file has the name.
  const out = killedBefore("killed-crop-missing", "\\.reframekit-\\w+/crop\\.json to ");
  assert.ok(!fs.existsSync(path.join(out, "crop.json")));
  const left = tree(out);
  assert.deepEqual([dry(same(out)).ok, dry(same(out)).refused], [true, null]);
  const said = `A reframekit run was killed while its files moved into ${out}, so it holds files of two runs. Run reframekit there again first: it puts the earlier files back before any work.`;
  for (const target of [out, path.join(out, "formats.json")]) {
    const check = cli(["check", target]);
    assert.deepEqual([check.status, check.stderr], [1, `reframekit: ${said}\n`]);
    assert.equal(dry(["check", target]).refused, said);
  }
  const { refused } = dry(plan(out));
  assert.match(refused, /crop\.json was edited by hand, and this run would plan over it\./);
  assert.deepEqual(tree(out), left);
  const again = cli(same(out));
  assert.equal(again.status, 0, again.stderr);
  assert.ok(again.stdout.includes(`  Note: ${put("the folder of the crop.json given")}\n`), again.stdout);
  assert.deepEqual(hidden(out), []);
  assert.deepEqual(Object.keys(tree(out)), Object.keys(edited));
  assert.ok(notes(out).includes(put("the folder of the crop.json given")));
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
  assert.equal(dry(same(given)).refused, null);
  const went = cli(same(given));
  assert.equal(went.status, 0, went.stderr);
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
  const kept = cli(same(later));
  assert.equal(kept.status, 0, kept.stderr);
  assert.deepEqual(notes(later).filter((n) => /this folder/.test(n)), [put("this folder"), "The earlier crop.json could not go back into this folder, as another file of that name is there now: a hidden folder in it, whose name starts with .reframekit-, keeps it in .earlier."]);
  const [stage] = hidden(later);
  assert.deepEqual(Object.entries(tree(later)).filter(([name]) => name.startsWith(".")), [[`${stage}/.earlier/crop.json`, edited["crop.json"]]]);
  assert.equal(cli(same(later)).status, 0);
  assert.deepEqual(notes(later).filter((n) => /killed|could not go back/.test(n)), []);
  assert.deepEqual(hidden(later), [stage]);
});
