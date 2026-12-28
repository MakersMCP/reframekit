"use strict";

// The programs reframekit starts, ffmpeg and ffprobe and, elsewhere than
// on Linux and Windows, ps and lsof, are found in PATH's absolute folders
// only and started by the whole path found (lib/program.js): a program of
// that name put in the folder a run starts in, which an empty entry of
// PATH, "." and every other relative entry stand for, never runs. A
// variable that names ffmpeg or ffprobe is a whole path, or a bare name
// looked for the same way; a relative path in it is refused before any
// work. Windows, which looks in the folder a program starts in before
// PATH, is test/program.test.js's and cli.test.js's, the platform stubbed.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { spawnSync } = require("node:child_process");
const { fixture, cli, outDir, CLI } = require("./helpers");

const posix = process.platform === "win32" ? "the programs here are shell scripts" : false;
const which = (tool) => spawnSync("sh", ["-c", `command -v ${tool}`], { encoding: "utf8" }).stdout.trim();
// The environment without any variable that names a tool, and the folders
// of this machine's ffmpeg and ffprobe, which a PATH below ends with.
const { FFMPEG_PATH, FFPROBE_PATH, LAUNCH_FILM_FFMPEG, LAUNCH_FILM_FFPROBE, PATH, ...rest } = process.env;
const real = { ffmpeg: which("ffmpeg"), ffprobe: which("ffprobe") };
const tools = [...new Set([path.dirname(real.ffmpeg), path.dirname(real.ffprobe)])].join(":");

// A program `name` in `dir` that notes in `log` that it ran, as `who`,
// and then runs `then`, a real tool, or prints `says`.
function program(dir, name, log, who, { then = null, says = "" } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  const end = then ? `exec "${then}" "$@"` : `printf '%s' '${says}'`;
  fs.writeFileSync(file, `#!/bin/sh\necho "${who} ${name}" >> "${log}"\n${end}\n`, { mode: 0o755 });
  return file;
}
const ran = (log) => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").filter(Boolean) : []);

// A folder a run starts in, with a working ffmpeg and ffprobe planted in
// it and in its folder sub, which note that they ran and then do the
// tool's work, as a program downloaded there could; and the same in a
// folder of its own, `abs`, as the ones meant to run.
function plantedTools(name) {
  const top = outDir(name);
  const start = path.join(top, "start");
  const abs = path.join(top, "abs");
  const log = path.join(top, "ran.log");
  for (const tool of ["ffmpeg", "ffprobe"]) {
    program(start, tool, log, "planted", { then: real[tool] });
    program(path.join(start, "sub"), tool, log, "planted-sub", { then: real[tool] });
    program(abs, tool, log, "abs", { then: real[tool] });
  }
  fs.copyFileSync(fixture("twoShots"), path.join(start, "film.mp4"));
  return { top, start, abs, log };
}

test("an ffmpeg or an ffprobe put in the folder a run starts in, or in a folder a relative entry of PATH names, never runs: under PATH .:, :, an empty entry between two, sub: and ./sub:, a plan, a render and a check run the ones of PATH's absolute folders, for their checks before any work and in the work folder", { skip: posix }, () => {
  const { start, abs, log } = plantedTools("planted-tools");
  const empty = outDir("planted-tools-empty");
  fs.mkdirSync(empty, { recursive: true });
  const runs = [
    [".", ["film.mp4", "--for", "180x320", "--plan", "--out", "out-dot"]],
    ["", ["film.mp4", "--for", "180x320", "--plan", "--out", "out-empty"]],
    [`${empty}:`, ["film.mp4", "--for", "180x320", "--out", "out-between"]],
    ["sub", ["film.mp4", "--for", "180x320", "--plan", "--out", "out-sub"]],
    ["./sub", ["check", "film.mp4", "--out", "out-checked"]],
  ];
  for (const [first, args] of runs) {
    fs.rmSync(log, { force: true });
    const PATH = `${first}:${abs}:${tools}`;
    const r = cli(args, { cwd: start, env: { ...rest, PATH } });
    assert.ok(r.status === 0 || (args[0] === "check" && r.status === 1), `${PATH}: ${r.stderr}`);
    const calls = ran(log);
    assert.deepEqual(calls.filter((c) => !c.startsWith("abs ")), [], PATH);
    assert.ok(calls.includes("abs ffprobe") && (args[0] === "check" || calls.filter((c) => c === "abs ffmpeg").length > 2), `${PATH}: ${calls.join(", ")}`);
  }
  // With no absolute folder of PATH holding them, none is found, though
  // the folder the run starts in holds both.
  const none = cli(["film.mp4", "--for", "180x320", "--plan", "--out", "none"], { cwd: start, env: { ...rest, PATH: ".::sub" } });
  assert.equal(none.status, 1, none.stderr);
  assert.equal(none.stderr, "reframekit: reframekit needs ffmpeg and ffprobe. Install ffmpeg (brew install ffmpeg, sudo apt install ffmpeg or winget install ffmpeg), or set FFMPEG_PATH and FFPROBE_PATH to them.\n");
  assert.ok(!fs.existsSync(path.join(start, "none")));
  assert.deepEqual(ran(log).filter((c) => !c.startsWith("abs ")), []);
});

test("a bare name in FFMPEG_PATH or FFPROBE_PATH is looked for in PATH's absolute folders only, past a program of that name put in the folder the run starts in", { skip: posix }, () => {
  const top = outDir("named-planted");
  const start = path.join(top, "start");
  const abs = path.join(top, "abs");
  const log = path.join(top, "ran.log");
  for (const tool of ["ffmpeg", "ffprobe"]) {
    program(start, `${tool}-named`, log, "planted", { then: real[tool] });
    program(abs, `${tool}-named`, log, "abs", { then: real[tool] });
  }
  fs.copyFileSync(fixture("twoShots"), path.join(start, "film.mp4"));
  for (const first of [".", "", "sub"]) {
    fs.rmSync(log, { force: true });
    const env = { ...rest, PATH: `${first}:${abs}:${tools}`, FFMPEG_PATH: "ffmpeg-named", FFPROBE_PATH: "ffprobe-named" };
    const r = cli(["film.mp4", "--for", "180x320", "--plan", "--out", `planned-${first.length}`], { cwd: start, env });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual([...new Set(ran(log))].sort(), ["abs ffmpeg-named", "abs ffprobe-named"], env.PATH);
  }
});

test("a relative path in FFMPEG_PATH, LAUNCH_FILM_FFMPEG, FFPROBE_PATH or LAUNCH_FILM_FFPROBE is refused before any work, with exit 1 and no usage, in a dry run and a check too, by flags, as JSON and by --params-once, whose file is left, and nothing at that path runs", { skip: posix }, () => {
  const { start, log } = plantedTools("relative-settings");
  for (const tool of ["ffmpeg", "ffprobe"]) program(path.join(start, "bin"), tool, log, "planted-bin", { then: real[tool] });
  const said = (variable, value) => `reframekit needs ffmpeg and ffprobe, and ${variable} is ${value}, a path from no folder in particular, as the folder a program starts in would read it: give the whole path of an ${variable.includes("PROBE") ? "ffprobe" : "ffmpeg"}, or a name on your PATH.`;
  const env = (variable, value) => ({ ...rest, PATH: tools, [variable]: value });
  const cases = [
    ["FFMPEG_PATH", "bin/ffmpeg", ["film.mp4", "--for", "180x320", "--plan", "--out", "a"]],
    ["FFMPEG_PATH", "./ffmpeg", ["film.mp4", "--for", "180x320", "--out", "b"]],
    ["FFMPEG_PATH", "../start/bin/ffmpeg", ["film.mp4", "--plan", "--dry-run", "--out", "c"]],
    ["LAUNCH_FILM_FFMPEG", "sub/ffmpeg", ["check", "film.mp4", "--out", "d"]],
    ["FFPROBE_PATH", "./ffprobe", ["film.mp4", "--for", "180x320", "--plan", "--out", "e"]],
    ["LAUNCH_FILM_FFPROBE", "bin/ffprobe", ["film.mp4", "--plan", "--dry-run", "--out", "f"]],
  ];
  for (const [variable, value, args] of cases) {
    const r = cli(args, { cwd: start, env: env(variable, value) });
    assert.equal(r.status, 1, `${variable}=${value}: ${r.stderr}`);
    assert.equal(r.stderr, `reframekit: ${said(variable, value)}\n`, `${variable}=${value}`);
    assert.equal(r.stdout, "");
    assert.ok(!fs.existsSync(path.join(start, args[args.length - 1])), `${variable}=${value}: a folder was made`);
  }
  // Asked for JSON, on stdout too.
  const json = cli(["film.mp4", "--plan", "--json", "--out", "g"], { cwd: start, env: env("FFMPEG_PATH", "bin/ffmpeg") });
  assert.equal(json.status, 1, json.stderr);
  assert.deepEqual(JSON.parse(json.stdout), { ok: false, error: said("FFMPEG_PATH", "bin/ffmpeg") });
  // By --params-once, its file left as it was.
  const job = path.join(start, "job.json");
  const text = JSON.stringify({ video: "film.mp4", for: "180x320", plan: true, out: "h" });
  fs.writeFileSync(job, text);
  const once = cli(["--params-once", "job.json"], { cwd: start, env: env("FFPROBE_PATH", "bin/ffprobe") });
  assert.equal(once.status, 1, once.stderr);
  assert.equal(once.stderr, `reframekit: ${said("FFPROBE_PATH", "bin/ffprobe").slice(0, -1)}, and job.json was left as it was.\n`);
  assert.equal(fs.readFileSync(job, "utf8"), text);
  assert.ok(!fs.existsSync(path.join(start, "h")));
  // A whole path in the same variable runs, and none of these ran.
  assert.deepEqual(ran(log), []);
  const whole = cli(["film.mp4", "--for", "180x320", "--plan", "--out", "i"], { cwd: start, env: env("FFMPEG_PATH", path.join(start, "bin", "ffmpeg")) });
  assert.equal(whole.status, 0, whole.stderr);
  assert.ok(ran(log).includes("planted-bin ffmpeg"));
});

test("a whole path in FFMPEG_PATH written with //, /./, /../ through a folder that is not there or a slash at its end is the ffmpeg it leads to, as 0.2.0 read it, with the ffprobe beside it or else PATH's, and never the ffmpeg itself taken for its ffprobe", { skip: posix }, () => {
  const { top, start, abs, log } = plantedTools("written-otherwise");
  // An ffmpeg of another name, which has no ffprobe beside it.
  const eight = path.join(top, "eight", "bin");
  program(eight, "ff8", log, "eight", { then: real.ffmpeg });
  const cases = [
    [`${top}//eight/bin/ff8`, "eight ff8"],
    [`${top}/./eight/bin/ff8`, "eight ff8"],
    [`${top}/eight/bin/../bin/ff8`, "eight ff8"],
    [`${top}/eight//bin//ff8/`, "eight ff8"],
    [`${top}/gone/../abs/ffmpeg`, "abs ffmpeg", "abs ffprobe"],
    [`${abs}//ffmpeg/.`, "abs ffmpeg", "abs ffprobe"],
  ];
  for (const [i, [given, ffmpeg, ffprobe]] of cases.entries()) {
    fs.rmSync(log, { force: true });
    const r = cli(["film.mp4", "--for", "180x320", "--plan", "--out", `out-${i}`], { cwd: start, env: { ...rest, PATH: `.:${tools}`, FFMPEG_PATH: given } });
    assert.equal(r.status, 0, `${given}: ${r.stderr}`);
    assert.deepEqual([...new Set(ran(log))].sort(), ffprobe ? [ffmpeg, ffprobe] : [ffmpeg], given);
  }
});

test("with no PATH set at all the programs are looked for in /usr/bin and /bin: a run finds ffmpeg and ffprobe there, and on macOS and the BSDs ps and lsof, so a run going on in a folder is told as one and its hidden folder is left", { skip: posix }, (t) => {
  const there = (name) => ["/usr/bin", "/bin"].some((dir) => fs.existsSync(path.join(dir, name)));
  const { start, log } = plantedTools("no-path-at-all");
  const none = { ...rest };
  assert.ok(!("PATH" in none));
  if (there("ffmpeg") && there("ffprobe")) {
    const r = cli(["film.mp4", "--for", "180x320", "--plan", "--out", "planned"], { cwd: start, env: none });
    assert.equal(r.status, 0, r.stderr);
  } else t.diagnostic("no ffmpeg and ffprobe in /usr/bin or /bin here");
  // An empty PATH names no folder, so nothing is found by it.
  const empty = cli(["film.mp4", "--for", "180x320", "--plan", "--out", "none"], { cwd: start, env: { ...rest, PATH: "" } });
  assert.equal(empty.status, 1, empty.stderr);
  assert.match(empty.stderr, /^reframekit: reframekit needs ffmpeg and ffprobe\. Install ffmpeg /);
  assert.deepEqual(ran(log), []);
  if (!there("ps")) return t.skip("no ps in /usr/bin or /bin here");
  // folder.js as it runs on macOS, in a node of its own with no PATH, asked
  // of this process, which holds the hidden folder open as a run does.
  const stage = path.join(start, ".reframekit-0a1b2c3d");
  fs.mkdirSync(stage);
  const held = fs.openSync(stage, "r");
  const script = path.join(start, "as-macos.js");
  fs.writeFileSync(script, `"use strict";
Object.defineProperty(process, "platform", { value: "darwin" });
const folder = require(process.argv[2]);
const pid = Number(process.argv[3]);
const started = folder.startOf(pid);
console.log(JSON.stringify({ started, going: folder.going({ host: require("node:os").hostname(), pid, started }, process.argv[4]) }));
`);
  const lib = path.join(path.dirname(CLI), "lib", "folder.js");
  const asked = (env) => {
    const r = spawnSync(process.execPath, [script, lib, String(process.pid), stage], { cwd: start, encoding: "utf8", env });
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout);
  };
  try {
    const told = asked({ ...rest, PATH: "/usr/bin:/bin" });
    assert.match(told.started, /\d{4}$/);
    assert.equal(told.going, true);
    assert.deepEqual(asked(none), told);
  } finally {
    fs.closeSync(held);
  }
});

test("ps and lsof, which tell elsewhere than on Linux and Windows when a process started and whether it holds a run's hidden folder, are started by their whole paths from PATH's absolute folders, never ones put in the folder the run starts in", { skip: posix }, () => {
  const top = outDir("planted-ps");
  const start = path.join(top, "start");
  const abs = path.join(top, "abs");
  const log = path.join(top, "ran.log");
  const stage = path.join(top, "stage");
  fs.mkdirSync(stage, { recursive: true });
  const uid = typeof process.getuid === "function" ? process.getuid() : 0;
  const ps = `case "$2" in lstart=) echo "Thu Dec 17 08:00:00 2026";; uid=) echo ${uid};; esac`;
  const lsof = `echo p1; echo "n${fs.realpathSync(stage)}"`;
  for (const [dir, who] of [[start, "planted"], [path.join(start, "sub"), "planted-sub"], [abs, "abs"]]) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "ps"), `#!/bin/sh\necho "${who} ps" >> "${log}"\n${who === "abs" ? ps : 'echo "Mon Jan  1 00:00:00 2001"; echo 0'}\n`, { mode: 0o755 });
    fs.writeFileSync(path.join(dir, "lsof"), `#!/bin/sh\necho "${who} lsof" >> "${log}"\n${who === "abs" ? lsof : "echo p1; echo n/elsewhere"}\n`, { mode: 0o755 });
  }
  // folder.js as it runs on macOS, in a node of its own.
  const script = path.join(top, "as-macos.js");
  fs.writeFileSync(script, `"use strict";
Object.defineProperty(process, "platform", { value: "darwin" });
const folder = require(process.argv[2]);
console.log(JSON.stringify({ started: folder.startOf(Number(process.argv[3])), holds: folder.holds(Number(process.argv[3]), process.argv[4]) }));
`);
  const lib = path.join(path.dirname(CLI), "lib", "folder.js");
  for (const first of [".", "", "sub", "./sub"]) {
    fs.rmSync(log, { force: true });
    const r = spawnSync(process.execPath, [script, lib, String(process.pid), stage], { cwd: start, encoding: "utf8", env: { ...rest, PATH: `${first}:${abs}` } });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout), { started: "Thu Dec 17 08:00:00 2026", holds: true }, first);
    assert.deepEqual(ran(log), ["abs ps", "abs ps", "abs lsof"], first);
  }
  // Where PATH's absolute folders hold neither, neither is told, and none
  // of the planted ones runs.
  fs.rmSync(log, { force: true });
  const none = spawnSync(process.execPath, [script, lib, String(process.pid), stage], { cwd: start, encoding: "utf8", env: { ...rest, PATH: ".::sub" } });
  assert.equal(none.status, 0, none.stderr);
  assert.deepEqual(JSON.parse(none.stdout), { started: null, holds: null });
  assert.deepEqual(ran(log), []);
});

test("ffmpeg.js's functions used before checkTools() has found the tools, as a program that takes the library's may use them, start ffprobe and ffmpeg by the whole path found in PATH's absolute folders, never by a bare name the system would look up in the folder they start in", { skip: posix }, () => {
  const { top, start, abs, log } = plantedTools("library-tools");
  const script = path.join(top, "library.js");
  fs.writeFileSync(script, `"use strict";
const { probe, run } = require(process.argv[2]);
const info = probe("film.mp4");
run(["-hide_banner", "-version"]).then((r) => console.log(JSON.stringify({ width: info.video.width, code: r.code })));
`);
  for (const first of [".", "", "sub"]) {
    fs.rmSync(log, { force: true });
    const r = spawnSync(process.execPath, [script, path.join(path.dirname(CLI), "lib", "ffmpeg.js")], { cwd: start, encoding: "utf8", env: { ...rest, PATH: `${first}:${abs}:${tools}` } });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout), { width: 640, code: 0 });
    // ffmpeg a second time where ffprobe has no word on the fields, as 4.4 on an MP4.
    assert.deepEqual([...new Set(ran(log))], ["abs ffprobe", "abs ffmpeg"], first);
  }
});

test("every program reframekit starts, ffmpeg and ffprobe and, elsewhere than on Linux and Windows, ps and lsof, is given a PATH of PATH's absolute folders alone, in their order, so one that starts another by its bare name, as a wrapper script does, never runs one put in the folder it starts in", { skip: posix }, () => {
  const top = outDir("whole-path");
  const start = path.join(top, "start");
  const abs = path.join(top, "abs");
  const log = path.join(top, "ran.log");
  // An ffmpeg and an ffprobe that note the PATH they are given and start
  // helper by its bare name before they do the tool's work; a helper in
  // their folder, and one planted in the folder the run starts in.
  fs.mkdirSync(abs, { recursive: true });
  for (const tool of ["ffmpeg", "ffprobe"]) fs.writeFileSync(path.join(abs, tool), `#!/bin/sh\necho "PATH $PATH" >> "${log}"\nhelper\nexec "${real[tool]}" "$@"\n`, { mode: 0o755 });
  program(abs, "helper", log, "abs");
  program(start, "helper", log, "planted");
  fs.copyFileSync(fixture("twoShots"), path.join(start, "film.mp4"));
  const PATH = `.::sub:${abs}:${tools}`;
  for (const args of [["film.mp4", "--for", "180x320", "--plan", "--out", "planned"], ["check", "film.mp4", "--out", "checked"]]) {
    fs.rmSync(log, { force: true });
    const r = cli(args, { cwd: start, env: { ...rest, PATH } });
    assert.ok(r.status === 0 || (args[0] === "check" && r.status === 1), r.stderr);
    const calls = ran(log);
    assert.deepEqual([...new Set(calls.filter((c) => c.startsWith("PATH ")))], [`PATH ${abs}:${tools}`], args[0]);
    assert.ok(calls.includes("abs helper"), calls.join(", "));
    assert.deepEqual(calls.filter((c) => c.startsWith("planted")), [], args[0]);
  }
  // ps and lsof, folder.js as it runs on macOS.
  const stage = path.join(top, "stage");
  fs.mkdirSync(stage);
  const uid = typeof process.getuid === "function" ? process.getuid() : 0;
  fs.writeFileSync(path.join(abs, "ps"), `#!/bin/sh\necho "PATH $PATH" >> "${log}"\nhelper\ncase "$2" in lstart=) echo "Thu Dec 17 08:00:00 2026";; uid=) echo ${uid};; esac\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(abs, "lsof"), `#!/bin/sh\necho "PATH $PATH" >> "${log}"\nhelper\necho p1; echo "n${fs.realpathSync(stage)}"\n`, { mode: 0o755 });
  const script = path.join(top, "as-macos.js");
  fs.writeFileSync(script, `"use strict";
Object.defineProperty(process, "platform", { value: "darwin" });
const folder = require(process.argv[2]);
console.log(JSON.stringify({ started: folder.startOf(Number(process.argv[3])), holds: folder.holds(Number(process.argv[3]), process.argv[4]) }));
`);
  fs.rmSync(log, { force: true });
  const r = spawnSync(process.execPath, [script, path.join(path.dirname(CLI), "lib", "folder.js"), String(process.pid), stage], { cwd: start, encoding: "utf8", env: { ...rest, PATH: `.::${abs}` } });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), { started: "Thu Dec 17 08:00:00 2026", holds: true });
  assert.deepEqual(ran(log), [`PATH ${abs}`, "abs helper", `PATH ${abs}`, "abs helper", `PATH ${abs}`, "abs helper"]);
});

test("every program reframekit starts is started by its whole path, never by a bare name, which the system would look up itself, on Windows in the folder the program starts in first: ffmpeg and ffprobe in a render and a check, ffmpeg.js's functions before checkTools() has found the tools, and ps and lsof on macOS", { skip: posix }, () => {
  const { top, start, abs } = plantedTools("whole-starts");
  const uid = typeof process.getuid === "function" ? process.getuid() : 0;
  const stage = path.join(top, "stage");
  fs.mkdirSync(stage);
  fs.writeFileSync(path.join(abs, "ps"), `#!/bin/sh\ncase "$2" in lstart=) echo "Thu Dec 17 08:00:00 2026";; uid=) echo ${uid};; esac\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(abs, "lsof"), `#!/bin/sh\necho p1; echo "n${fs.realpathSync(stage)}"\n`, { mode: 0o755 });
  const library = path.join(top, "library.js");
  fs.writeFileSync(library, `"use strict";
const { probe, run } = require(process.argv[2]);
probe("film.mp4");
run(["-hide_banner", "-version"]).then((r) => process.exit(r.code));
`);
  const macos = path.join(top, "as-macos.js");
  fs.writeFileSync(macos, `"use strict";
Object.defineProperty(process, "platform", { value: "darwin" });
const folder = require(process.argv[2]);
process.exit(folder.startOf(process.pid) && folder.holds(process.pid, process.argv[3]) === true ? 0 : 3);
`);
  const starts = path.join(top, "starts.log");
  const preload = path.join(__dirname, "fixtures", "starts.js");
  const env = { ...rest, PATH: `.:${abs}:${tools}`, STARTS_LOG: starts };
  const lib = path.join(path.dirname(CLI), "lib");
  for (const args of [[CLI, "film.mp4", "--for", "180x320", "--out", "rendered"], [CLI, "check", "film.mp4", "--out", "checked"], [library, path.join(lib, "ffmpeg.js")], [macos, path.join(lib, "folder.js"), stage]]) {
    const r = spawnSync(process.execPath, ["--require", preload, ...args], { cwd: start, encoding: "utf8", env });
    assert.ok(r.status === 0 || (args[1] === "check" && r.status === 1), `${path.basename(args[0])}: ${r.stderr}`);
  }
  const programs = fs.readFileSync(starts, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line.slice(line.indexOf(" ") + 1)));
  assert.deepEqual([...new Set(programs)].sort(), ["ffmpeg", "ffprobe", "lsof", "ps"].map((name) => path.join(abs, name)));
  assert.ok(programs.length > 10, `${programs.length} starts`);
});

test("README and SKILL.md say where reframekit looks for ffmpeg and ffprobe, and that a relative path in a variable that names one is refused", () => {
  const readme = fs.readFileSync(path.join(__dirname, "..", "README.md"), "utf8").replace(/\s+/g, " ");
  const skill = fs.readFileSync(path.join(__dirname, "..", "skills", "reframekit", "SKILL.md"), "utf8").replace(/\s+/g, " ");
  assert.ok(readme.includes("Set `FFMPEG_PATH` to use another build, as a whole path or a name on your PATH; given as a whole path, it also picks the ffprobe next to that ffmpeg."));
  assert.ok(readme.includes("A relative path in the one a run reads, as `bin/ffmpeg`, is refused before any work, as the folder a program starts in would read it."));
  assert.ok(readme.includes("is looked for only in the folders of PATH written as whole paths, and the program found is started by its whole path: an empty entry of PATH, `.` and any other relative entry are passed over"));
  assert.ok(readme.includes("Each program reframekit starts is given a PATH of those whole folders alone, so a program it starts in turn by its name, as a wrapper script does, is never one in the folder it starts in either."));
  assert.ok(skill.includes('With "a path from no folder in particular", the variable holds a relative path, as `bin/ffmpeg`, which reframekit refuses'));
});
