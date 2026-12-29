"use strict";
// How a run of ffmpeg is started and ended on Windows (lib/ffmpeg.js), played
// here: what process.platform says is changed, and shell scripts stand for the
// programs.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { outDir } = require("./helpers");
const { run, stopAll } = require("../skills/reframekit/scripts/lib/ffmpeg");

const LIB = path.join(__dirname, "..", "skills", "reframekit", "scripts", "lib", "ffmpeg");
const posix = process.platform === "win32" && "the programs here are shell scripts";

// The ffmpeg.exe Chocolatey puts on PATH starts the real one, which went on
// writing where the first alone was ended. Here both are the shell's, the second
// writing a file, and a script plays taskkill, by which a program ends with an
// exit code of 1 and no signal.
test("on Windows an ffmpeg that only starts another is ended together with that one, as a run is stopped and once its time is up, and itself where no taskkill is on PATH or it fails", { skip: posix }, async () => {
  const folder = outDir("starts-another");
  const asked = path.join(folder, "bin", "asked");
  const failing = path.join(folder, "failing");
  for (const at of [path.dirname(asked), failing]) fs.mkdirSync(at, { recursive: true });
  const tool = path.join(folder, "ffmpeg.exe");
  fs.writeFileSync(tool, '#!/bin/sh\ntrap "exit 1" TERM\nwhile :; do echo; sleep 0.05; done >> "$0.wrote" &\necho "$$ $!" > "$0.pids"\nwait\n', { mode: 0o755 });
  fs.writeFileSync(path.join(folder, "bin", "taskkill.exe"), `#!/bin/sh\necho "$*" >> "${asked}"\ncat "${tool}.pids" | grep "^$2 " | while read -r first second; do kill $first; kill -9 $second; done\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(failing, "taskkill.exe"), "#!/bin/sh\nexit 128\n", { mode: 0o755 });
  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const size = (file) => fs.statSync(file, { throwIfNoEntry: false })?.size || 0;
  const pids = () => fs.readFileSync(`${tool}.pids`, "utf8").trim().split(" ").map(Number);
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  const { PATH } = process.env;
  const goesOn = () => new Promise((resolve) => setTimeout(resolve, 30000, "it goes on").unref());
  const gone = (pid) => {
    try {
      process.kill(pid, 0);
      return false;
    } catch (err) {
      return err.code === "ESRCH";
    }
  };
  // Where the first alone is ended, the second holds the run's pipe open and is
  // ended here (`alone`).
  const ended = async (folders, options, { stop = false, alone = false } = {}) => {
    for (const end of ["wrote", "pids"]) fs.rmSync(`${tool}.${end}`, { force: true });
    process.env.PATH = [...folders, PATH].join(path.delimiter);
    const call = run([], { tool, ...options });
    for (let n = 0; n < 1500 && !(size(`${tool}.wrote`) && size(`${tool}.pids`)); n++) await wait(20);
    if (stop) stopAll();
    if (alone) {
      const [first, second] = pids();
      for (let n = 0; n < 1500 && !gone(first); n++) await wait(20);
      assert.deepEqual([gone(first), gone(second)], [true, false]);
      process.kill(second, "SIGKILL");
    }
    const r = await Promise.race([call, goesOn()]);
    assert.deepEqual([r.code, r.signal], [-1, "SIGKILL"], JSON.stringify(r));
  };
  const stands = async () => {
    await wait(300);
    const was = size(`${tool}.wrote`);
    await wait(500);
    assert.deepEqual([was > 0, size(`${tool}.wrote`)], [true, was]);
  };
  const expected = [];
  try {
    Object.defineProperty(process, "platform", { ...platform, value: "win32" });
    for (const folders of [[], [failing]]) await ended(folders, {}, { stop: true, alone: true });
    for (const [options, how] of [[{}, { stop: true }], [{ timeout: 2000 }, {}]]) {
      await ended([path.dirname(asked)], options, how);
      await stands();
      expected.push(`/pid ${pids()[0]} /T /F\n`);
    }
    assert.equal(fs.readFileSync(asked, "utf8"), expected.join(""));
  } finally {
    Object.defineProperty(process, "platform", platform);
    if (PATH === undefined) delete process.env.PATH;
    else process.env.PATH = PATH;
    for (const pid of fs.existsSync(`${tool}.pids`) ? pids() : []) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // Ended, as it should.
      }
    }
  }
});

// Of a program it cannot start Windows says that something is not there, and
// Node.js then has an error of each pipe too: nobody listened to those, and they
// ended the run in Node.js's words. Off Windows a stand-in answers so.
test("on Windows a run in a folder whose whole path is longer than any it starts a program in says so, and how much shorter an --out has to be, and an ffmpeg it cannot start at all ends the run in the kit's words too", () => {
  const folder = outDir("start-folder");
  const deep = path.join(folder, ...[..."123456"].map((n) => n.repeat(50)));
  fs.mkdirSync(deep, { recursive: true });
  const windows = path.join(folder, "windows.js");
  fs.writeFileSync(windows, `const child_process = require("node:child_process");
const { PassThrough } = require("node:stream");
const { spawn } = child_process;
Object.defineProperty(process, "platform", { ...Object.getOwnPropertyDescriptor(process, "platform"), value: "win32" });
const failed = (code, syscall) => Object.assign(new Error(syscall + " " + code), { code, syscall });
child_process.spawn = (file, args, options) => {
  if (!process.env.NEVER && (options.cwd || "").length < 259) return spawn(file, args, options);
  const child = Object.assign(new (require("node:events"))(), { stdin: null, stdout: new PassThrough(), stderr: new PassThrough(), exitCode: null, signalCode: null, kill: () => false });
  process.nextTick(() => {
    child.emit("error", failed("ENOENT", "spawn " + file));
    for (const pipe of [child.stdout, child.stderr]) pipe.destroy(failed("ENOTCONN", "read"));
  });
  return child;
};
`);
  const said = (args, cwd, more = {}) => {
    const script = `require(${JSON.stringify(LIB)}).run(["-version"], { cwd: ${JSON.stringify(cwd)}, tool: ${JSON.stringify(process.execPath)} }).then(() => console.log("ran"), (err) => console.log(err.message));`;
    const r = spawnSync(process.execPath, [...args, "-e", script], { encoding: "utf8", env: { ...process.env, ...more } });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  const name = path.basename(process.execPath);
  assert.equal(said(posix ? [] : ["--require", windows], deep), `Cannot start ${name} in ${deep}, the folder this run works in: Windows starts no program in a folder whose whole path has more than 258 characters, and this one has ${deep.length}. Pass a folder with --out whose path is ${deep.length - 258} characters shorter\n`);
  assert.match(said(["--require", windows], folder, { NEVER: "1" }), /^(?!ran|Cannot start).+\n$/);
});
