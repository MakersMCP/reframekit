"use strict";

// The options as one JSON object (--params -, --params-once <file>, --params
// <file>), the command line's --, and the proofs of the owner's rule of
// 2026-11-23: no value from outside on any command line. The hostile values
// are those of I8 and the canary is I9's, in the injection plan.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { spawn, spawnSync } = require("node:child_process");
const { dir, CLI, fixture, outDir, paramsOf, runParams } = require("./helpers");
const { ownMs, plainPass } = require("./fixtures/plain-pass");

const first = (text) => String(text).split("\n")[0];
const write = (name, value) => {
  const file = path.join(dir, name);
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
  return file;
};
const kit = (argv, options = {}) => spawnSync(process.execPath, [CLI, ...argv], { cwd: dir, encoding: "utf8", timeout: 300000, ...options });
const params = (object, options = {}) => runParams(object, { cwd: dir, ...options });
const escapedRe = (text) => text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
// A file of parameters as the kit's words name it: its path cut after 100
// characters, as lib/params.js cuts it, which a long TMPDIR makes a test's
// paths reach.
const asNamed = (file) => require("../skills/reframekit/scripts/lib/params").cut(file);
const HOW = 'give the parameters as one JSON object, like {"video": "film.mp4", "for": "tiktok,square"}';

// The kit run without waiting, so a watcher in this process can look at
// /proc while it works.
function runAsync(argv, { input, env = process.env, preload = [], cwd = dir } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [...preload.flatMap((p) => ["--require", p]), CLI, ...argv], { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("close", (status, signal) => resolve({ status, signal, stdout, stderr }));
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

// Jobs run `size` at a time.
async function pool(jobs, size = Math.min(8, os.availableParallelism ? os.availableParallelism() : 4)) {
  const results = new Array(jobs.length);
  let next = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (next < jobs.length) {
      const i = next++;
      results[i] = await jobs[i]();
    }
  }));
  return results;
}

test("the parameters in each of the three spellings run as the same flags do: --params - from stdin, --params-once from a file it removes, --params from a file it keeps, each also as --name=value, for a run, a plan and a check", () => {
  const flags = kit(["no-film.mp4", "--for", "tiktok,1080x1350", "--lufs", "-16", "--seconds", "1:30", "--fps", "29.97", "--no-trim", "--dry-run", "--json"]);
  assert.equal(flags.status, 0, flags.stderr);
  const want = JSON.parse(flags.stdout);
  // --for as a list, the loudness and the frame rate as JSON numbers.
  const object = { video: "no-film.mp4", for: ["tiktok", "1080x1350"], lufs: -16, seconds: "1:30", fps: 29.97, "no-trim": true, "dry-run": true, json: true };
  // One line and a line feed, as makersmcp writes it.
  for (const argv of [["--params", "-"], ["--params=-"]]) {
    const r = kit(argv, { input: `${JSON.stringify(object)}\n` });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout), want);
  }
  for (const spelling of ["--params-once", "--params"]) {
    for (const eq of [false, true]) {
      // A file an editor saved with a byte order mark is read as well.
      const file = write(`spelled${spelling}-${eq}.json`, `\ufeff${JSON.stringify(object, null, 2)}\n`);
      const r = kit(eq ? [`${spelling}=${file}`] : [spelling, file]);
      assert.equal(r.status, 0, r.stderr);
      assert.deepEqual(JSON.parse(r.stdout), want);
      assert.equal(fs.existsSync(file), spelling === "--params", `${spelling} ${eq}`);
    }
  }
  // A name without a folder is read from the folder the run is in.
  write("relative.json", object);
  const rel = kit(["--params-once", "relative.json"]);
  assert.equal(rel.status, 0, rel.stderr);
  assert.ok(!fs.existsSync(path.join(dir, "relative.json")));
  // A plan as makersmcp starts one, plan true, and a check by its command,
  // what it measures as target.
  for (const [argv, given] of [
    [["no-film.mp4", "--plan", "--for", "square", "--cover", "4.5", "--dry-run", "--json"], { video: "no-film.mp4", plan: true, for: "square", cover: 4.5, "dry-run": true, json: true }],
    [["check", "nowhere", "--for", "reels,shorts", "--captions", "c.ass", "--dry-run", "--json"], { command: "check", target: "nowhere", for: "reels,shorts", captions: "c.ass", "dry-run": true, json: true }],
    [["no-film.mp4", "--dry-run", "--json"], { command: "reframe", video: "no-film.mp4", plan: false, "no-trim": false, "dry-run": true, json: true }],
  ]) {
    const f = kit(argv);
    const p = params(given);
    assert.equal(p.status, 0, p.stderr);
    assert.deepEqual(JSON.parse(p.stdout), JSON.parse(f.stdout), argv.join(" "));
  }
});

test("with any of the three spellings nothing else stands on the command line: what else was given is named, the run exits with 2 before it reads them, and a --params-once file is left as it was", () => {
  const file = write("beside.json", { video: "no-film.mp4", "dry-run": true });
  for (const [argv, flag, named] of [
    [["--params", "-", "film.mp4"], "--params", '"film.mp4" was given'],
    [["film.mp4", "--params-once", file], "--params-once", '"film.mp4" was given'],
    [["--params", file, "--dry-run"], "--params", '"--dry-run" was given'],
    [["--params=-", "--plan"], "--params", '"--plan" was given'],
    [["--for", "square", `--params-once=${file}`], "--params-once", '"--for" and "square" were given'],
    [["a", "b", "c", "d", "e", "f", "g", "h", "--params", "-"], "--params", '"a", "b", "c", "d", "e", "f" and 2 more were given'],
  ]) {
    const r = kit(argv, { input: "{}" });
    assert.equal(r.status, 2, r.stderr);
    const left = flag === "--params-once" ? `, and ${asNamed(file)} was left as it was` : "";
    assert.equal(r.stderr, `reframekit: ${flag} takes nothing else on the command line, and ${named} with it: put every option in the parameters${left}\n`);
  }
  assert.ok(fs.existsSync(file));
  for (const [argv, said] of [
    [["--params"], "--params needs a value: the file that holds the parameters, or \"-\" to read them from stdin"],
    [["--params", "--json"], "--params needs a value: the file that holds the parameters, or \"-\" to read them from stdin"],
    [["--params-once"], "--params-once needs a value: a file that holds the parameters"],
    [["--params-once="], "--params-once needs a value: a file that holds the parameters"],
    [["--params-once", "-"], "--params-once takes a file, which it removes once it takes the parameters; --params - reads the parameters from stdin"],
  ]) {
    const r = kit(argv, { input: "{}" });
    assert.equal(r.status, 2, r.stderr);
    assert.equal(r.stderr, `reframekit: ${said}\n`);
  }
  // After -- a spelling is the video's name, and as an option's value it is
  // that value.
  const after = kit(["--dry-run", "--json", "--", "--params"]);
  assert.equal(after.status, 0, after.stderr);
  assert.equal(JSON.parse(after.stdout).video, "--params");
  const value = kit(["no-film.mp4", "--out=--params", "--dry-run", "--json"]);
  assert.equal(value.status, 0, value.stderr);
  assert.equal(JSON.parse(value.stdout).out, "--params");
});

// Runs a program in a terminal of its own and gives what it printed there.
const PTY = `
import os, pty, sys
pid, fd = pty.fork()
if pid == 0:
    os.execv(sys.argv[1], sys.argv[1:])
out = b""
while True:
    try:
        chunk = os.read(fd, 65536)
    except OSError:
        break
    if not chunk:
        break
    out += chunk
_, status = os.waitpid(pid, 0)
sys.stdout.write(out.decode("utf8", "replace"))
sys.exit(status >> 8)
`;

test("--params - is refused with exit 2 past 64 MiB on stdin, when stdin has not ended in its time, 120 s, as the kit waits for no input without end, and when stdin is a terminal", async (t) => {
  // 64 MiB is taken, a byte more is not.
  const object = Buffer.from(JSON.stringify({ video: "no-film.mp4", "dry-run": true }));
  const full = Buffer.alloc(64 * 1048576, 0x20);
  object.copy(full, 0);
  const at = kit(["--params", "-"], { input: full });
  assert.equal(at.status, 0, at.stderr);
  const over = kit(["--params", "-"], { input: Buffer.concat([full, Buffer.from(" ")]) });
  assert.equal(over.status, 2, over.stderr);
  assert.equal(first(over.stderr), "reframekit: --params - read more than 64 MiB on stdin, more than any parameters may hold");
  // stdin that held nothing, as from a program that wrote no parameters:
  // said as such, where it read as text that is no JSON. A closed stdin
  // reads as an empty one, as Node gives it /dev/null.
  for (const [input, said] of [["", "nothing"], [" \n\t\r\n", "nothing but white space"], ["\ufeff\n", "nothing but white space"]]) {
    const r = kit(["--params", "-"], { input });
    assert.equal(r.status, 2, r.stderr);
    assert.equal(r.stderr, `reframekit: --params - read ${said} on stdin: ${HOW}\n`);
  }
  for (const redirect of ["</dev/null", "0<&-"]) {
    if (process.platform === "win32") break;
    const r = spawnSync("sh", ["-c", `exec "$0" "$1" --params - ${redirect}`, process.execPath, CLI], { cwd: dir, encoding: "utf8", timeout: 120000, killSignal: "SIGKILL" });
    assert.equal(r.status, 2, `${redirect}: ${r.stderr}`);
    assert.equal(r.stderr, `reframekit: --params - read nothing on stdin: ${HOW}\n`, redirect);
  }
  // A pipe that stays open, with part of an object in it: refused once the
  // wait ends, set here to 0.4 s, where the kit gives it 120 s. The words
  // name the wait the kit held, so no clock of the test's tells it.
  const child = spawn(process.execPath, ["--require", path.join(__dirname, "fixtures", "params-wait.js"), CLI, "--params", "-"], { cwd: dir, env: { ...process.env, PARAMS_WAIT: "400" }, stdio: ["pipe", "pipe", "pipe"] });
  child.stdin.on("error", () => {});
  child.stdin.write('{"video": "no-film.mp4"');
  let stderr = "";
  child.stderr.on("data", (d) => (stderr += d));
  // Killed after 120 s, a bound no machine nears, so a kit that waits
  // without end fails the test.
  const bound = setTimeout(() => child.kill("SIGKILL"), 120000);
  const code = await new Promise((resolve) => child.on("close", (c) => resolve(c)));
  clearTimeout(bound);
  child.stdin.destroy();
  assert.equal(code, 2, stderr);
  assert.equal(first(stderr), "reframekit: --params - read no end of stdin in 0.4 s, and reframekit waits for no input without end: write the parameters and close stdin");
  // The bound the kit itself holds, read from its module.
  assert.deepEqual(require("../skills/reframekit/scripts/lib/params").LIMITS, { bytes: 64 * 1048576, wait: 120000 });
  // A terminal: refused at once, as no program writes parameters to one.
  if (spawnSync("python3", ["-c", "import pty"]).status !== 0) {
    t.diagnostic("no python3 with its pty module here: the terminal is not tried");
    return;
  }
  const tty = spawnSync("python3", ["-c", PTY, process.execPath, CLI, "--params", "-"], { cwd: dir, encoding: "utf8", timeout: 120000, killSignal: "SIGKILL" });
  assert.equal(tty.status, 2, tty.stdout);
  assert.match(tty.stdout, /reframekit: --params - reads the parameters from stdin, and stdin is a terminal here: pipe them in, or give them in a file with --params-once or --params\r?\n/);
});

test("--params-once and --params read only a regular file of the user who runs the kit, opened without following a link and without waiting: a link, a folder, a named pipe, a file past 64 MiB, a missing one and another user's are refused with exit 2 before any read, and left as they were, as a refusal of --params-once says", (t) => {
  const good = write("good.json", { video: "no-film.mp4", "dry-run": true });
  const link = path.join(dir, "params-link.json");
  fs.symlinkSync(good, link);
  const folder = path.join(dir, "params-folder");
  fs.mkdirSync(folder);
  const fifo = path.join(dir, "params-fifo");
  assert.equal(spawnSync("mkfifo", [fifo]).status, 0);
  const big = path.join(dir, "params-big.json");
  fs.closeSync(fs.openSync(big, "w"));
  fs.truncateSync(big, 64 * 1048576 + 1);
  // A loop of links on the way to a name, and a folder on the way that
  // this user may not enter, which keeps nothing from root.
  const loop = path.join(dir, "params-loop");
  fs.symlinkSync(loop, loop);
  const root = typeof process.getuid === "function" && process.getuid() === 0;
  const locked = root ? null : path.join(dir, "params-locked");
  if (locked) {
    fs.mkdirSync(locked);
    fs.writeFileSync(path.join(locked, "params.json"), "{}");
    fs.chmodSync(locked, 0o000);
  }
  try {
    for (const flag of ["--params-once", "--params"]) {
      for (const [file, said] of [
        [link, "is a link: give the file itself, which a link could lead away from"],
        [folder, "is a folder, not a file"],
        [fifo, "is a named pipe, not a file"],
        [big, `holds ${64 * 1048576 + 1} bytes, more than the 64 MiB any parameters may hold`],
      ]) {
        const r = kit([flag, file], { timeout: 120000, killSignal: "SIGKILL" });
        assert.equal(r.signal, null, `${flag} ${file}: held`);
        assert.equal(r.status, 2, `${flag} ${file}: ${r.stderr}`);
        assert.equal(first(r.stderr), `reframekit: ${flag} ${asNamed(file)} ${said}${flag === "--params-once" ? `, and ${asNamed(file)} was left as it was` : ""}`);
      }
      // A file that is not there, or that no name of a path can give, as
      // one under a file or one of a name too long: nothing to leave or
      // remove.
      const missing = kit([flag, path.join(dir, "no-params.json")]);
      assert.equal(missing.status, 2, missing.stderr);
      assert.equal(first(missing.stderr), `reframekit: Cannot read ${asNamed(path.join(dir, "no-params.json"))}: no such file`);
      for (const [file, said] of [[path.join(good, "params.json"), "no such file"], ["p".repeat(5000), "its path or a name in it is too long"], [path.join(loop, "params.json"), "its path goes round through links"], ...(locked ? [[path.join(locked, "params.json"), "permission denied"]] : [])]) {
        const r = kit([flag, file]);
        assert.equal(r.status, 2, r.stderr);
        assert.equal(r.stderr, `reframekit: Cannot read ${asNamed(file)}: ${said}\n`);
      }
    }
  } finally {
    // Opened again, so the test's folder can be removed whatever failed.
    if (locked) fs.chmodSync(locked, 0o755);
  }
  for (const f of [link, good, folder, fifo, big]) assert.ok(fs.lstatSync(f), f);
  assert.ok(fs.lstatSync(link).isSymbolicLink());
  if (typeof process.getuid !== "function") {
    t.diagnostic("no owner of a file to tell on this system: not tried, as the README says");
    return;
  }
  // A file of the user's own, read by a kit that runs as another user, as a
  // preload makes it: refused on every machine, as root too.
  const other = write("other-user.js", "process.getuid = () => Number(process.env.OTHER_UID);\n");
  for (const flag of ["--params-once", "--params"]) {
    const mine = write("mine.json", { video: "no-film.mp4", "dry-run": true });
    const r = spawnSync(process.execPath, ["--require", other, CLI, flag, mine], { cwd: dir, encoding: "utf8", timeout: 120000, killSignal: "SIGKILL", env: { ...process.env, OTHER_UID: String(process.getuid() + 1) } });
    assert.equal(r.status, 2, r.stderr);
    assert.equal(first(r.stderr), `reframekit: ${flag} ${asNamed(mine)} belongs to another user: reframekit reads parameters only from a file of the user it runs as${flag === "--params-once" ? `, and ${asNamed(mine)} was left as it was` : ""}`);
    assert.ok(fs.existsSync(mine));
  }
  // And a file of another user of this machine, where it has one this user
  // may read.
  const theirs = ["/etc/hostname", "/etc/hosts", "/etc/passwd"].find((f) => {
    try {
      const s = fs.lstatSync(f);
      return s.isFile() && s.uid !== process.getuid();
    } catch {
      return false;
    }
  });
  if (!theirs) {
    t.diagnostic("no file of another user here: that case is not tried");
    return;
  }
  for (const flag of ["--params-once", "--params"]) {
    const r = kit([flag, theirs]);
    assert.equal(r.status, 2, r.stderr);
    assert.equal(first(r.stderr), `reframekit: ${flag} ${asNamed(theirs)} belongs to another user: reframekit reads parameters only from a file of the user it runs as${flag === "--params-once" ? `, and ${asNamed(theirs)} was left as it was` : ""}`);
  }
  assert.ok(fs.existsSync(theirs));
});

test("a --params-once file that cannot be removed refuses the run with exit 2 before any work, and one swapped for another while it is opened, or between the read and the removal, is not read or not removed: the file there is left as it was, and the refusal says so", (t) => {
  const swap = path.join(__dirname, "fixtures", "swap.js");
  for (const at of ["open", "close"]) {
    const file = write(`swap-${at}.json`, { video: "no-film.mp4", "dry-run": true });
    const other = write(`swap-${at}-other.json`, { video: "other.mp4", "dry-run": true });
    const r = spawnSync(process.execPath, ["--require", swap, CLI, "--params-once", file], { cwd: dir, encoding: "utf8", env: { ...process.env, SWAP_AT: at, SWAP_FROM: other, SWAP_TO: file } });
    assert.equal(r.status, 2, r.stderr);
    assert.equal(first(r.stderr), at === "open" ? `reframekit: --params-once ${asNamed(file)} changed while it was opened, so it is not read, and ${asNamed(file)} was left as it was` : `reframekit: --params-once ${asNamed(file)} changed while it was read, so the run is refused, and ${asNamed(file)} was left as it was`);
    // What was put in its place is left as it is, and no work was done.
    assert.match(fs.readFileSync(file, "utf8"), /other\.mp4/);
    assert.equal(r.stdout, "");
  }
  // One taken away between the read and the removal: the run is refused,
  // with nothing left to say was left.
  const gone = write("swap-gone.json", { video: "no-film.mp4", "dry-run": true });
  const taken = spawnSync(process.execPath, ["--require", swap, CLI, "--params-once", gone], { cwd: dir, encoding: "utf8", env: { ...process.env, SWAP_AT: "close", SWAP_FROM: "", SWAP_TO: gone } });
  assert.equal(taken.status, 2, taken.stderr);
  assert.equal(taken.stderr, `reframekit: --params-once ${asNamed(gone)} was taken away while it was read, so the run is refused\n`);
  assert.equal(taken.stdout, "");
  // A named pipe swapped in as it is opened is not waited on, and a link
  // swapped in then is not followed.
  for (const kind of ["pipe", "link"]) {
    const file = write(`swap-${kind}.json`, { video: "no-film.mp4", "dry-run": true });
    const other = path.join(dir, `swap-${kind}-other`);
    if (kind === "pipe") assert.equal(spawnSync("mkfifo", [other]).status, 0);
    else fs.symlinkSync(write(`swap-${kind}-target.json`, { video: "other.mp4", "dry-run": true }), other);
    const r = spawnSync(process.execPath, ["--require", swap, CLI, "--params-once", file], { cwd: dir, encoding: "utf8", timeout: 120000, killSignal: "SIGKILL", env: { ...process.env, SWAP_AT: "open", SWAP_FROM: other, SWAP_TO: file } });
    assert.equal(r.signal, null, `${kind}: held`);
    assert.equal(r.status, 2, r.stderr);
    assert.equal(first(r.stderr), `${kind === "pipe" ? `reframekit: --params-once ${asNamed(file)} changed while it was opened, so it is not read` : `reframekit: Cannot read ${asNamed(file)}: it is a link`}, and ${asNamed(file)} was left as it was`);
  }
  // Where a folder's mode keeps no file from being removed (root, Windows,
  // a disk that keeps no modes, as Docker Desktop's bind mounts), no file
  // can be made that cannot be removed: tried first in a folder of its own.
  const probe = path.join(dir, "params-probe");
  fs.mkdirSync(probe);
  fs.writeFileSync(path.join(probe, "x"), "");
  fs.chmodSync(probe, 0o555);
  let stays = true;
  try {
    fs.unlinkSync(path.join(probe, "x"));
    stays = false;
  } catch {
    // Kept, as the part below needs.
  } finally {
    fs.chmodSync(probe, 0o755);
    fs.rmSync(probe, { recursive: true, force: true });
  }
  if (!stays) {
    t.diagnostic("a folder's mode keeps no file from being removed here: the file that cannot be removed is not tried");
    return;
  }
  const kept = path.join(dir, "params-readonly");
  fs.mkdirSync(kept);
  const file = path.join(kept, "job.json");
  const out = path.join(dir, "params-readonly-out");
  fs.writeFileSync(file, JSON.stringify({ video: fixture("twoShots"), for: "180x320", plan: true, out }));
  fs.chmodSync(kept, 0o555);
  try {
    const r = kit(["--params-once", file]);
    assert.equal(r.status, 2, r.stderr);
    assert.equal(first(r.stderr), `reframekit: --params-once ${asNamed(file)} could not be removed (permission denied), so the run is refused, and ${asNamed(file)} was left as it was: --params-once removes its file once it takes the parameters, so give one in a folder you may write to, or keep the file with --params`);
    assert.ok(fs.existsSync(file));
    assert.ok(!fs.existsSync(out));
  } finally {
    fs.chmodSync(kept, 0o755);
  }
});

test("a refusal before any work is its one line on stderr after a run made with the parameters, in each spelling and for a spelling refused itself, and comes with the usage of the flags after a run made with flags, which a person types", () => {
  const file = (name) => write(name, { video: "a.mp4", wat: 1 });
  for (const [argv, input, said] of [
    [["--params", "-"], JSON.stringify({ video: "a.mp4", wat: 1 }), "Unknown option: --wat"],
    [["--params", "-"], JSON.stringify({ video: "a.mp4", wat: 1, json: true }), "Unknown option: --wat"],
    [["--params-once", file("usage-once.json")], "", `Unknown option: --wat, and ${asNamed(path.join(dir, "usage-once.json"))} was left as it was`],
    [["--params", file("usage-kept.json")], "", "Unknown option: --wat"],
    [["--params"], "", '--params needs a value: the file that holds the parameters, or "-" to read them from stdin'],
    [["--params-once", "-"], "", "--params-once takes a file, which it removes once it takes the parameters; --params - reads the parameters from stdin"],
  ]) {
    const r = kit(argv, { input });
    assert.equal(r.status, 2, r.stderr);
    assert.equal(r.stderr, `reframekit: ${said}\n`, argv.join(" "));
  }
  for (const argv of [["film.mp4", "--wat"], ["--json", "film.mp4", "--wat"]]) {
    const r = kit(argv);
    assert.equal(r.status, 2, r.stderr);
    assert.ok(r.stderr.startsWith("reframekit: Unknown option: --wat\n\nUsage: reframekit <video> [options]\n"), r.stderr.slice(0, 200));
  }
});

test("a --params-once file whose parameters the kit takes is gone before the run looks at its video or any folder but those on the way to that file, and before it starts its first program, and a dry run starts none", () => {
  const out = path.join(dir, "once-plan");
  const checked = path.join(dir, "once-check");
  const spawns = /^\S+ (spawn|spawnSync|execFile|execFileSync|exec|execSync|fork) /;
  for (const [name, object] of [["dry", { video: fixture("twoShots"), for: "180x320", "dry-run": true }], ["plan", { video: fixture("twoShots"), for: "180x320", plan: true, out }], ["check", { command: "check", target: fixture("twoShots"), for: "square", out: checked }]]) {
    const file = write(`once-${name}.json`, object);
    const log = path.join(dir, `once-${name}.log`);
    const r = spawnSync(process.execPath, ["--require", path.join(__dirname, "fixtures", "spawned.js"), CLI, "--params-once", file], { cwd: dir, encoding: "utf8", env: { ...process.env, SPAWNED_WATCH: file, SPAWNED_LOG: log }, timeout: 300000 });
    assert.equal(r.status, 0, r.stderr);
    assert.ok(!fs.existsSync(file));
    const lines = fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").filter(Boolean) : [];
    // The video looked at, the folder it would go to, and for the plan and
    // the check ffmpeg and ffprobe asked their versions and their reads:
    // each once the file was gone.
    assert.ok(lines.some((l) => / (existsSync|statSync) /.test(l) && l.includes(JSON.stringify(fixture("twoShots")))), lines.join("\n"));
    // Until then only the folders on the way to that file are looked at, for
    // a link through which the run would remove a file elsewhere (params.js
    // ledAway()).
    const way = new Set();
    for (const from of [dir, fs.realpathSync.native(dir)]) for (let at = from; !way.has(at); at = path.dirname(at)) way.add(at);
    // By its real path too, where the way to it leads through a link, as a
    // Mac's folder for passing files does.
    way.add(path.join(fs.realpathSync.native(dir), path.basename(file)));
    const onItsWay = (l) => way.has(JSON.parse((/^there (?:lstatSync|statSync|readlinkSync|realpathSync\.native) (".*")$/.exec(l) || [, "null"])[1]));
    assert.deepEqual(lines.filter((l) => !l.startsWith("gone ") && !onItsWay(l)), []);
    if (name === "dry") assert.deepEqual(lines.filter((l) => spawns.test(l)), []);
    else assert.ok(lines.filter((l) => spawns.test(l)).length >= 3, lines.join("\n"));
  }
  assert.ok(fs.existsSync(path.join(out, "crop.json")));
  assert.ok(fs.existsSync(path.join(checked, "CHECK.md")));
});

test("a check of the world, as the run's paths named from the folder it was started in through their real names, comes once a --params-once file is gone, and its refusal says the file was removed: --out through a link outside that folder to one whose real name holds an escape", { skip: process.platform === "win32" }, () => {
  const top = path.join(dir, "world");
  const start = path.join(top, "start");
  const real = path.join(top, "real\u001bfolder");
  fs.mkdirSync(start, { recursive: true });
  fs.mkdirSync(real);
  fs.symlinkSync(real, path.join(top, "outlink"));
  const out = path.join("..", "outlink", "out");
  const file = path.join(start, "job.json");
  fs.writeFileSync(file, JSON.stringify({ video: fixture("twoShots"), for: "180x320", plan: true, out }));
  const r = kit(["--params-once", file], { cwd: start });
  assert.equal(r.status, 2, r.stderr);
  assert.equal(r.stderr, `reframekit: --out, ${out}, named from the folder the run was started in as ${path.join("..", "real\\x1bfolder", "out")}, holds a line break or a control character (U+001B), which reframekit prints as it is: give another folder, and ${asNamed(file)} was removed.\n`);
  assert.ok(!fs.existsSync(file));
  assert.deepEqual(fs.readdirSync(real), []);
});

test("a file --params-once refuses is left as it was, byte for byte, and the refusal says so: a video and the kit's own crop.json, edited by hand, and check.json given there by mistake, a text that is no JSON, no object or nested too deep, a member no option has and a value out of bounds, on stderr and in JSON", () => {
  // A video, and the files a plan and a check write, as an assistant could
  // give one of them by mistake.
  const film = path.join(dir, "left-film.mp4");
  fs.copyFileSync(fixture("twoShots"), film);
  const planned = outDir("left-plan");
  const plan = kit([fixture("twoShots"), "--for", "180x320", "--plan", "--out", planned]);
  assert.equal(plan.status, 0, plan.stderr);
  // crop.json with a window moved, as a reader edits it.
  const crop = path.join(planned, "crop.json");
  const edited = JSON.parse(fs.readFileSync(crop, "utf8"));
  Object.values(edited.shots[0].windows)[0].path[0][1] += 2;
  fs.writeFileSync(crop, `${JSON.stringify(edited, null, 2)}\n`);
  const checked = outDir("left-check");
  assert.equal(kit(["check", fixture("twoShots"), "--for", "square", "--out", checked]).status, 0);
  const report = path.join(checked, "check.json");
  const firstMember = (file) => Object.keys(JSON.parse(fs.readFileSync(file, "utf8")))[0];
  const cases = [
    // A video's bytes are not UTF-8 text, as JSON is.
    [film, `--params-once ${asNamed(film)} is not UTF-8 text: ${HOW}`],
    [crop, "Unknown option: --reframekit"],
    [report, `Unknown option: --${firstMember(report)}`],
    [write("left-empty.json", ""), `--params-once ${asNamed(path.join(dir, "left-empty.json"))} is not JSON: ${HOW}`],
    [write("left-list.json", "[1]"), `--params-once ${asNamed(path.join(dir, "left-list.json"))} holds a list, not one JSON object: ${HOW}`],
    [write("left-deep.json", `{"for": ${"[".repeat(8)}"square"${"]".repeat(8)}}`), `--params-once ${asNamed(path.join(dir, "left-deep.json"))} is nested more than 8 levels deep, deeper than any parameters go`],
    [write("left-member.json", { video: "a.mp4", wat: 1 }), "Unknown option: --wat"],
    [write("left-help.json", { help: true }), "--help is not an option of the parameters; see reframekit --help"],
    [write("left-lufs.json", { video: "a.mp4", lufs: -4 }), "--lufs takes -40 to -5, for example -14 or -16"],
    [write("left-for.json", { video: "a.mp4", for: "1081x1920" }), /must be even/],
    [write("left-path.json", { video: "a".repeat(5000) }), `The video's path is 5000 bytes, longer than any file's path can be: ${"a".repeat(100)}...`],
    // A refusal that ends with a value cut after 100 characters: the words
    // come after its dots, all three kept.
    [write("left-cut.json", { video: "a.mp4", pad: "9".repeat(200) }), `--pad takes blur, black, white, brand or a color like '#0f172a' or 0f172a, not ${"9".repeat(100)}...`],
    // A refusal that ends a sentence: the words come before its period.
    [write("left-period.json", { video: "a\u0007.mp4" }), "The video, a\\x07.mp4, holds a line break or a control character (U+0007), which reframekit prints as it is: rename it, or the folder on its path that holds it, or copy it to a path without it."],
  ];
  for (const [file, said] of cases) {
    const before = fs.readFileSync(file);
    const r = kit(["--params-once", file]);
    assert.equal(r.status, 2, `${file}: ${r.stderr}`);
    const left = `, and ${asNamed(file)} was left as it was`;
    const line = first(r.stderr);
    if (said instanceof RegExp) {
      assert.match(line, said);
      assert.ok(line.endsWith(left), line);
    } else assert.equal(line, `reframekit: ${said.endsWith(".") && !said.endsWith("...") ? `${said.slice(0, -1)}${left}.` : `${said}${left}`}`);
    assert.ok(fs.readFileSync(file).equals(before), `${file} changed`);
  }
  // Asked for JSON, the refusal on stdout says so too.
  const asked = write("left-json.json", { json: true, video: "a.mp4", wat: 1 });
  const r = kit(["--params-once", asked]);
  assert.equal(r.status, 2, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), { ok: false, error: `Unknown option: --wat, and ${asNamed(asked)} was left as it was` });
  assert.ok(fs.existsSync(asked));
});

test("a --params-once run that fails once it took its parameters says the file was removed, on stderr and in JSON", () => {
  for (const json of [false, true]) {
    const file = write(`removed-${json}.json`, { video: "no-such-film.mp4", for: "180x320", plan: true, out: outDir(`removed-${json}`), json });
    const r = kit(["--params-once", file]);
    assert.equal(r.status, 1, r.stderr);
    const said = `Cannot read no-such-film.mp4: no such file, and ${asNamed(file)} was removed`;
    assert.equal(r.stderr, `reframekit: ${said}\n`);
    assert.equal(r.stdout, json ? `${JSON.stringify({ ok: false, error: said })}\n` : "");
    assert.ok(!fs.existsSync(file));
  }
});

// The most of its main thread's own time a kit may take to refuse 60 MB of
// parameters before JSON.parse meets them, counted in plain passes over a
// text of the same length, which the kit's own process makes right after
// (test/fixtures/used.js and plain-pass.js). No number of seconds holds on
// every machine (kit lessons 8.17): in a container on a loaded host, whose
// virtual processors' waits for the host count as the thread's own time, a
// refusal that takes half a second here took 11.8 s, while JSON.parse of
// such a text takes 5 s to 23 s here. The pass is lengthened as the refusal
// is, so the count of passes stays.
//
// Measured on 2026-12-22 on an AMD EPYC 7453 of 24 virtual processors with
// Node 22.22, beside other suites at a load of 60 and with 40 spinning
// processes more at one of 110, which came to the same, and with Node 24.22
// at one of 110. A plain pass over 60 million characters takes 0.17 s, 0.13
// s with Node 24. In such passes:
//
//                                    the refusal   JSON.parse   with Node 24
//   60 million nested brackets       2.5 to 2.9    62 to 63     2.3 and 45
//   5.2 million members              2.6 to 2.7    26 to 40     1.8 and 40
//   as many in an object inside      2.8 to 3.3    39 to 47     2.3 and 49
//   20 million empty objects         2.3 to 3.1    125 to 135   2.5 and 49
//   30 million numbers               2.4 to 3.0    7
//   60 million brackets in a string  3.0 to 3.6    0.5
//   30 million escaped quotes        3.7 to 4.3    0.9
//
// So 12: nearly three times the longest refusal, and less than half of the
// fastest JSON.parse of the shapes the pass before it is there for. For the
// last three the time tells nothing, as JSON.parse reads them quickly too:
// the lists of numbers are held by the memory, the heap of 256 MB and the
// 512 MB in all, which the values JSON.parse makes of them, 0.9 GB, do not
// fit in, as those of the shapes above them do not either; and the pass
// over the quotes by its count of calls of indexOf (the test of anything
// but an object at the top). A parse of a string alone, of 60 MB, costs
// little and is held by nothing here. The 60 s are only a guard against a
// refusal that never ends.
const REFUSAL_PASSES = 12;
const HANG_MS = 60000;

// The kit given `length` characters of parameters it refuses with exit code
// 2, in a process of its own with a heap of 256 MB, held to REFUSAL_PASSES
// and to 512 MB of memory in all. A run over the passes is made again, three
// at most, and one within them is enough: a machine with more to do than
// processors can hold one run up, as it did one of 30 million numbers to 27
// passes in a container, where the runs before and after took 2 to 3, but
// not a refusal that JSON.parse comes before, which is over them each time.
// Gives the run back.
function refusedInTime(name, length, argv, options = {}, runs = 3) {
  const log = path.join(dir, "used.json");
  fs.rmSync(log, { force: true });
  const r = spawnSync(process.execPath, ["--max-old-space-size=256", "--require", path.join(__dirname, "fixtures", "used.js"), CLI, ...argv], { cwd: dir, encoding: "utf8", timeout: 300000, killSignal: "SIGKILL", ...options, env: { ...process.env, USED_LOG: log, USED_LENGTH: String(length) } });
  assert.equal(r.signal, null, `${name}\n${r.stderr.slice(0, 600)}`);
  assert.equal(r.status, 2, `${name}\n${r.stderr.slice(0, 600)}`);
  const { ms, rss, pass } = JSON.parse(fs.readFileSync(log, "utf8"));
  assert.ok(rss < 512 * 1048576, `${name}: ${rss} bytes`);
  const within = ms < Math.min(HANG_MS, REFUSAL_PASSES * pass);
  if (!within && runs > 1) return refusedInTime(name, length, argv, options, runs - 1);
  assert.ok(within, `${name}: ${Math.round(ms)} ms, ${(ms / pass).toFixed(1)} plain passes of ${Math.round(pass)} ms`);
  return r;
}

test("a text nested more than 8 levels deep is refused before JSON.parse meets it, by one pass that skips each string with its escapes: 60 MB of brackets is refused in the time of a few plain passes over the text and a heap of 256 MB, where JSON.parse took 62 of them and 3.2 GB, and as much inside a string passes that pass", () => {
  const { outOfBounds, DEEPEST } = require("../skills/reframekit/scripts/lib/params");
  assert.equal(DEEPEST, 8);
  for (const [text, deep] of [
    // Eight levels are taken, nine are not.
    [`{"a": ${"[".repeat(7)}1${"]".repeat(7)}}`, false],
    [`{"a": ${"[".repeat(8)}1${"]".repeat(8)}}`, true],
    // A bracket inside a string, as after an escaped quote or an escaped
    // backslash, or in a member's name, is no level.
    [`{"a": "${"[".repeat(20)}"}`, false],
    [`{"a": "\\\\\\"${"[".repeat(20)}"}`, false],
    [`{"a\\"${"[".repeat(20)}": 1}`, false],
    // A string that ends after an escaped backslash, or two, ends there.
    [`{"a": "\\\\", "b": ${"[".repeat(8)}1${"]".repeat(8)}}`, true],
    [`{"a": "x\\\\\\\\", "b": ${"[".repeat(8)}1${"]".repeat(8)}}`, true],
    // Many on one level are one level.
    [`[${"{}, ".repeat(100)}{}]`, false],
    // A string with no end, which JSON.parse refuses.
    [`{"a": "${"[".repeat(20)}`, false],
  ]) assert.equal(outOfBounds(text), deep ? "nested" : null, text);
  // Through the kit.
  for (const [text, said] of [
    [`{"video": ${"[".repeat(30e6)}${"]".repeat(30e6)}}`, "What --params - read on stdin is nested more than 8 levels deep, deeper than any parameters go"],
    [JSON.stringify({ video: `${"[".repeat(30e6)}${"]".repeat(30e6)}` }), `The video's path is 60000000 bytes, longer than any file's path can be: ${"[".repeat(100)}...`],
  ]) {
    const r = refusedInTime(said, text.length, ["--params", "-"], { input: text });
    assert.equal(first(r.stderr), `reframekit: ${said}`);
  }
});

test("an object of more than 64 members is refused before JSON.parse meets it, by the same pass, which counts the colons on its first level: 5.2 million members in 60 MB are refused in the time of a few plain passes over the text and a heap of 256 MB, where JSON.parse alone took 26 of them or more, and with the check of each member 27 s and 1.56 GB, and an object of 64 members is still read", () => {
  const { outOfBounds, MEMBERS } = require("../skills/reframekit/scripts/lib/params");
  assert.equal(MEMBERS, 64);
  const object = (n) => `{${Array.from({ length: n }, (_, i) => `"m${i}": {"a": 1, "b": [1, 2], "c": "x:y"}`).join(", ")}}`;
  assert.equal(outOfBounds(object(64)), null);
  assert.equal(outOfBounds(object(65)), "members");
  // A list's members, the members of an object inside, and a colon in a
  // string or a name are not counted.
  assert.equal(outOfBounds(`[${Array.from({ length: 100 }, () => '{"a": 1}').join(", ")}]`), null);
  assert.equal(outOfBounds(`{"a": "${":".repeat(100)}", "b": {${Array.from({ length: 100 }, (_, i) => `"n${i}": 1`).join(", ")}}, "c\\":${":".repeat(100)}": 1}`), null);
  // Through the kit.
  const file = path.join(dir, "members.json");
  const parts = [];
  for (let i = 0; i < 5.2e6; i++) parts.push(`"${i.toString(36).padStart(5, "0")}":123`);
  fs.writeFileSync(file, `{${parts.join(",")}}`);
  parts.length = 0;
  try {
    const r = refusedInTime("5.2 million members", fs.statSync(file).size, ["--params", file]);
    assert.equal(first(r.stderr), `reframekit: --params ${asNamed(file)} holds more than 64 members, more than any parameters have`);
  } finally {
    fs.rmSync(file, { force: true });
  }
  // 64 members are read, here one member given again and again, as
  // JSON.parse keeps the last; 65 are not.
  const many = (n) => `{"video": "a.mp4", "dry-run": true${', "for": "square"'.repeat(n - 2)}}`;
  const at = params(many(64));
  assert.equal(at.status, 0, at.stderr);
  assert.match(at.stdout, /^reframekit would reframe a\.mp4 in reframekit-a:\n {2}square {5}1080x1080\n/);
  const over = params(many(65));
  assert.equal(over.status, 2, over.stderr);
  assert.equal(over.stderr, "reframekit: What --params - read on stdin holds more than 64 members, more than any parameters have\n");
});

test("SKILL.md and README name the members that take a number, the ones the parameters take one for, from, to, seconds, cover, lufs, fps, close, steady, look, sound-tracks, mb, resolution and waits, and README says a lone - on the command line is a video", () => {
  const { readObject } = require("../skills/reframekit/scripts/reframekit");
  // Each option that takes a value, given a number: read, or refused as
  // a member that takes a text.
  const valued = ["for", "mode", "pad", "brand", "crop", "cuts", "steps", "close", "steady", "look", "from", "to", "seconds", "lufs", "sound-tracks", "fps", "cover", "out", "captions", "mb", "resolution", "area", "waits", "skip"];
  const numbers = valued.filter((member) => {
    try {
      readObject({ video: "a.mp4", [member]: 5 });
      return true;
    } catch (err) {
      return !/takes a text/.test(err.message);
    }
  });
  assert.deepEqual(numbers, ["close", "steady", "look", "from", "to", "seconds", "lufs", "sound-tracks", "fps", "cover", "mb", "resolution", "waits"]);
  const skill = fs.readFileSync(path.join(__dirname, "..", "skills", "reframekit", "SKILL.md"), "utf8").replace(/\s+/g, " ");
  assert.ok(skill.includes("Each option below is the member named by its flag without the two dashes, its value as text (`from`, `to`, `seconds`, `cover`, `lufs`, `fps`, `close`, `steady`, `look`, `sound-tracks`, `mb`, `resolution` and `waits` also as a number, `for`, `look` and `sound-tracks` also as a list), a switch as true"), "SKILL.md");
  const readme = fs.readFileSync(path.join(__dirname, "..", "README.md"), "utf8").replace(/\s+/g, " ");
  assert.ok(readme.includes("`from`, `to`, `seconds`, `cover`, `lufs`, `fps`, `close`, `steady`, `look`, `sound-tracks`, `mb`, `resolution` and `waits` as text or a number (a time as that many seconds), `look` and `sound-tracks` as a list too"), "README's members");
  assert.ok(readme.includes("any other name that starts with a dash is refused as an option reframekit does not know, but a lone `-`, which is a video of that name."), "README's lone -");
  const lone = kit(["-", "--dry-run", "--json"]);
  assert.equal(JSON.parse(lone.stdout).video, "-");
});

// Runs the kit with its stdout read slowly: nothing is read until the run
// has said its refusal on stderr and half a second more, then a chunk every
// 20 ms, as a reader busy with other work takes it. Resolves { status,
// signal, stdout, stderr }.
function readSlowly(argv) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...argv], { cwd: dir, stdio: ["ignore", "pipe", "pipe"] });
    const chunks = [];
    let stderr = "";
    let reading = false;
    child.stdout.pause();
    const read = () => {
      if (reading) return;
      reading = true;
      setTimeout(() => {
        child.stdout.on("data", (chunk) => {
          chunks.push(chunk);
          child.stdout.pause();
          setTimeout(() => child.stdout.resume(), 20);
        });
        child.stdout.resume();
      }, 500);
    };
    child.stderr.on("data", (d) => {
      stderr += d;
      if (stderr.includes("\n")) read();
    });
    // On Windows a write into a pipe waits for its reader: there the kit gets
    // to stderr only once stdout is read, so the reading starts by itself too.
    const late = setTimeout(read, 5000);
    child.on("exit", () => {
      clearTimeout(late);
      read();
    });
    child.on("close", (status, signal) => resolve({ status, signal, stdout: Buffer.concat(chunks).toString("utf8"), stderr }));
  });
}

test("a refusal of 500 KB asked for as JSON reaches a reader that reads stdout slowly whole, where an exit right after the write cut it at 64 KiB, and says the --params-once file was removed", async () => {
  // 50,000 cuts past the end of a video of 4 s, which the refusal lists.
  const late = Array.from({ length: 50000 }, (_, i) => String(1000.5 + i));
  const file = write("late-cuts.json", { video: fixture("twoShots"), for: "180x320", plan: true, out: outDir("late-cuts"), cuts: late.join(","), json: true });
  const r = await readSlowly(["--params-once", file]);
  assert.equal(r.status, 1, r.stderr.slice(0, 600));
  const { ok, error } = JSON.parse(r.stdout);
  assert.equal(ok, false);
  assert.ok(Buffer.byteLength(r.stdout) > 500000, `${Buffer.byteLength(r.stdout)} bytes`);
  assert.ok(error.startsWith(`--cuts gives no cut inside the video, which is 4.00 s long (${late.slice(0, -1).map((t) => `${t} s`).join(", ")} and ${late.at(-1)} s are at or past its end)`), error.slice(0, 200));
  assert.ok(error.endsWith(`, and ${asNamed(file)} was removed.`), error.slice(-200));
  assert.equal(r.stderr, `reframekit: ${error}\n`);
  assert.ok(!fs.existsSync(file));
});

// A reader of stdin, a pipe that does not wait, in a process of its own: it
// prints a line once it runs, starts after the ms of its first argument,
// then takes 4 KiB each time the ms of its second have passed, and prints how
// much it took.
const SLOW_READER = `
const fs = require("node:fs");
const [start, every] = process.argv.slice(1).map(Number);
const buf = Buffer.alloc(4096);
const pause = new Int32Array(new SharedArrayBuffer(4));
let got = 0;
fs.writeSync(1, "reading\\n");
Atomics.wait(pause, 0, 0, start);
for (;;) {
  let n;
  try {
    n = fs.readSync(0, buf, 0, buf.length, null);
  } catch (err) {
    if (err.code !== "EAGAIN") throw err;
    Atomics.wait(pause, 0, 0, every);
    continue;
  }
  if (!n) break;
  got += n;
  Atomics.wait(pause, 0, 0, every);
}
process.stdout.write(String(got));
`;

test("writeAll, which the last words before a signal ends the run go through, writes all of a text into a pipe that is full while its reader takes what is there, and gives up once the reader has taken nothing for its wait", { skip: process.platform === "win32" && "named pipes" }, async () => {
  const { writeAll } = require("../skills/reframekit/scripts/lib/params");
  const fifo = path.join(dir, "write-all-fifo");
  assert.equal(spawnSync("mkfifo", [fifo]).status, 0);
  const { O_RDONLY, O_WRONLY, O_NONBLOCK } = fs.constants;
  const reader = fs.openSync(fifo, O_RDONLY | O_NONBLOCK);
  const writer = fs.openSync(fifo, O_WRONLY | O_NONBLOCK);
  // The pipe filled first, as a reader busy elsewhere leaves it.
  let filled = 0;
  for (;;) {
    try {
      filled += fs.writeSync(writer, Buffer.alloc(4096, 0x2e));
    } catch (err) {
      if (err.code !== "EAGAIN") throw err;
      break;
    }
  }
  // Nobody reads: it gives up once its wait is over, and holds no longer.
  const started = Date.now();
  assert.equal(writeAll(writer, "words", 300), false);
  assert.ok(Date.now() - started < 5000, `${Date.now() - started} ms`);
  // A reader that reads slowly gets every byte, though it takes it longer
  // than the wait, here 1 s, as the wait starts again with each write that
  // went: 4 KiB every 20 ms take it about 2.5 s.
  const child = spawn(process.execPath, ["-e", SLOW_READER, "100", "20"], { stdio: [reader, "pipe", "inherit"] });
  fs.closeSync(reader);
  let took = "";
  const ended = new Promise((resolve) => child.on("close", resolve));
  // Its start is no part of the wait: on a busy machine it took longer than that.
  await new Promise((resolve, reject) => {
    child.stdout.on("data", (d) => {
      took += d;
      if (took.startsWith("reading\n")) resolve();
    });
    child.on("close", () => reject(new Error("the reader ended before it read")));
  });
  const text = "w".repeat(400000);
  const began = Date.now();
  let wrote;
  let spent;
  try {
    wrote = writeAll(writer, text, 1000);
    spent = Date.now() - began;
  } finally {
    // The reader ends once the pipe is closed, whatever writeAll did.
    fs.closeSync(writer);
  }
  assert.equal(wrote, true);
  assert.ok(spent > 1000, `${spent} ms`);
  assert.equal(await ended, 0);
  assert.equal(Number(took.slice("reading\n".length)), filled + text.length);
});

// What becomes of a --params-once file, and of what takes its name, when it
// changes at each moment of a run: after the read, after take(), before
// the run renames it aside, once it is aside, and right before the private
// name is removed. Each case is a change (test/fixtures/swap.js SWAP_HOW)
// at a moment (SWAP_AT), and what the run then does: its exit code, the
// words of its refusal after the file's name, where it refuses, and what
// the name holds after.
const REMOVAL = (() => {
  // The file as the kit's words name it, cut past 100 characters, which a
  // long TMPDIR makes a test's paths reach.
  const left = (file) => `, and ${asNamed(file)} was left as it was`;
  const changed = "changed while it was read, so the run is refused";
  const linked = "has another name too, a hard link or the short DOS name Windows gives a long name on NTFS, which would keep the parameters once this name went, so the run is refused";
  const anew = ": write the parameters to a new file, or keep this one with --params";
  const rewritten = "was changed while it was read, so the run is refused";
  const gone = "was taken away while it was read, so the run is refused";
  const cases = [];
  for (const at of ["close", "take", "aside", "look", "unlink"]) {
    const before = ["close", "take", "aside"].includes(at);
    for (const how of ["rename", "recreate", "fifo", "link", "folder"]) {
      // What a change at the name makes of it after: once the file is
      // aside, the name is free, and the run removes the file it read.
      if (!before) cases.push([at, how, 0, null, how]);
      else if (how === "folder" && at === "aside") cases.push([at, how, 2, (file) => new RegExp(`^${escapedRe(changed)}, and what was at its name was left under the name \\.${escapedRe(path.basename(file))}\\.params-[0-9a-f]{32} beside it, as it could not be linked back \\(permission denied\\)$`), "aside"]);
      else cases.push([at, how, 2, (file) => `${changed}${left(file)}`, how]);
    }
    if (at !== "unlink") {
      cases.push([at, "hardlink", 2, (file) => `${linked}${left(file)}${anew}`, "kept"]);
      cases.push([at, "rewrite", 2, (file) => `${rewritten}${left(file)}`, "rewritten"]);
      cases.push([at, "remove", 2, () => gone, "nothing"]);
    }
  }
  // A change of mode, which changes the file's change time and no byte of
  // it, before the removal looks at it.
  for (const at of ["close", "take"]) cases.push([at, "chmod", 2, (file) => `${rewritten}${left(file)}`, "original"]);
  // A disk that will not let the run look at the file aside, or remove it:
  // the refusal says so, and what is aside is left there, or put back.
  cases.push(["look", "fail:EACCES", 2, (file) => new RegExp(`^could not be looked at once moved aside \\(permission denied\\), so the run is refused, and what was at its name was left under the name \\.${escapedRe(path.basename(file))}\\.params-[0-9a-f]{32} beside it$`), "aside-file"]);
  cases.push(["unlink", "fail:EBUSY", 2, (file) => `could not be removed (it is in use), so the run is refused${left(file)}: --params-once removes its file once it takes the parameters, so give one in a folder you may write to, or keep the file with --params`, "original"]);
  // A name taken again while the file was aside, which the file read cannot
  // be put back over: left at its private name, which the refusal gives.
  cases.push(["look", "rewrite,take", 2, (file) => new RegExp(`^${escapedRe(rewritten)}, and what was at its name was left under the name \\.${escapedRe(path.basename(file))}\\.params-[0-9a-f]{32} beside it, as the name was taken again meanwhile$`), "taken"]);
  // Out of reach of any look: a change to the private name in the instant
  // between the look and the removal, as a rewrite, goes with the file.
  cases.push(["unlink", "rewrite", 0, null, "nothing"]);
  // The file aside taken away in the instant before its removal, or
  // before its link back: no word of a file left there.
  cases.push(["unlink", "remove", 2, () => gone, "nothing"]);
  cases.push(["look,link", "rewrite;remove", 2, () => gone, "nothing"]);
  // A disk without hard links, FAT or exFAT, which refuses the link back
  // (EPERM on Linux; Windows's ERROR_INVALID_FUNCTION comes as EISDIR):
  // the file left at its private name, in words true there.
  for (const code of ["EPERM", "EISDIR"]) cases.push(["look,link", `rewrite;fail:${code}`, 2, (file) => new RegExp(`^${escapedRe(rewritten)}, and what was at its name was left under the name \\.${escapedRe(path.basename(file))}\\.params-[0-9a-f]{32} beside it, as it could not be linked back \\(the disk takes no hard links, as FAT and exFAT disks do not\\)$`), "aside-text"]);
  // A signal in the instant of the removal, as Ctrl-C or a supervisor
  // sends one: the removal ends first, then the run ends by the signal,
  // with nothing left under a private name.
  for (const at of ["aside", "look", "unlink"]) cases.push([at, "signal", "SIGTERM", null, "nothing"]);
  return cases;
})();

// Each case of REMOVAL in `folder`, given what that disk can make (`can`, a
// Set of the changes it takes), each checked as it says.
function removals(folder, can) {
  const swap = path.join(__dirname, "fixtures", "swap.js");
  const object = { video: "no-film.mp4", "dry-run": true };
  const text = '{"video": "new.mp4", "dry-run": true}';
  let n = 0;
  for (const [at, kind, status, words, after] of REMOVAL) {
    const [how, code = ""] = kind.split(":");
    if (!how.split(/[;,]/).every((h) => can.has(h))) continue;
    const file = path.join(folder, `job-${++n}.json`);
    fs.writeFileSync(file, JSON.stringify(object));
    const other = path.join(folder, `other-${n}.json`);
    if (how === "rename") fs.writeFileSync(other, JSON.stringify({ video: "other.mp4", "dry-run": true }));
    if (how === "link") fs.writeFileSync(other, "{}");
    const label = `${at} ${kind}`;
    const r = spawnSync(process.execPath, ["--require", swap, CLI, "--params-once", file], { cwd: folder, encoding: "utf8", timeout: 60000, killSignal: "SIGKILL", env: { ...process.env, SWAP_AT: at, SWAP_HOW: how, SWAP_CODE: code, SWAP_FROM: other, SWAP_TO: file, SWAP_TEXT: text } });
    if (status === "SIGTERM") assert.deepEqual([r.status, r.signal], [null, "SIGTERM"], `${label}: ${r.stderr}`);
    else {
      assert.equal(r.signal, null, `${label}: held`);
      assert.equal(r.status, status, `${label}: ${r.stderr}`);
    }
    if (words) {
      const said = words(file);
      const line = r.stderr.replace(/\n$/, "");
      const prefix = `reframekit: --params-once ${asNamed(file)} `;
      assert.ok(line.startsWith(prefix), `${label}: ${line}`);
      if (said instanceof RegExp) assert.match(line.slice(prefix.length), said, label);
      else assert.equal(line.slice(prefix.length), said, label);
    }
    // What the name holds after, and what is left aside.
    const st = fs.lstatSync(file, { throwIfNoEntry: false });
    const asides = fs.readdirSync(folder).filter((name) => name.startsWith(`.${path.basename(file)}.params-`));
    if (["nothing", "aside", "aside-file", "aside-text"].includes(after)) assert.equal(st, undefined, `${label}: the name holds something`);
    else if (after === "original") assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), object, label);
    else if (after === "rename") assert.match(fs.readFileSync(file, "utf8"), /other\.mp4/, label);
    else if (after === "recreate" || after === "rewritten" || after === "taken") assert.equal(fs.readFileSync(file, "utf8"), text, label);
    else if (after === "fifo") assert.ok(st.isFIFO(), label);
    else if (after === "link") assert.ok(st.isSymbolicLink(), label);
    else if (after === "folder") assert.ok(st.isDirectory(), label);
    else if (after === "kept") {
      assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), object, label);
      assert.deepEqual(JSON.parse(fs.readFileSync(other, "utf8")), object, label);
    }
    // Aside: a folder that takes no link, or a file whose name was taken
    // again; else nothing is left at a private name.
    assert.equal(asides.length, ["aside", "aside-file", "aside-text", "taken"].includes(after) ? 1 : 0, `${label}: ${asides.join(", ")}`);
    if (after === "taken" || after === "aside-text") assert.equal(fs.readFileSync(path.join(folder, asides[0]), "utf8"), text, label);
    if (after === "aside-file") assert.deepEqual(JSON.parse(fs.readFileSync(path.join(folder, asides[0]), "utf8")), object, label);
  }
  return n;
}

test("a --params-once file is removed only as it was read, whatever changes at its name or in it, at each moment of the run, on this disk: before the run moves it aside, what took the name is left and the run refused in true words, and a second name or a rewrite in place refuses it too; once it is aside, what is put at the free name is left alone and the file read removed; what cannot be put back is left aside under the private name the refusal gives; and two runs given one file remove it once", () => {
  const folder = path.join(dir, "removals");
  fs.mkdirSync(folder);
  const n = removals(folder, new Set(["rename", "recreate", "fifo", "link", "folder", "hardlink", "rewrite", "remove", "take", "chmod", "fail", "signal"]));
  assert.equal(n, REMOVAL.length);
  // Two runs given one file, at once: one removes it, the other finds it
  // gone, and nothing is left aside.
  const both = path.join(folder, "both.json");
  fs.writeFileSync(both, JSON.stringify({ video: "no-film.mp4", "dry-run": true }));
  const runs = [0, 1].map(() => spawn(process.execPath, [CLI, "--params-once", both], { cwd: folder, stdio: ["ignore", "ignore", "pipe"] }));
  return Promise.all(runs.map((child) => new Promise((resolve) => {
    let stderr = "";
    child.stderr.on("data", (d) => (stderr += d));
    child.on("close", (status) => resolve({ status, stderr }));
  }))).then((results) => {
    assert.deepEqual(results.map((x) => x.status).sort(), [0, 2], JSON.stringify(results));
    const refused = results.find((x) => x.status === 2).stderr;
    assert.ok([`reframekit: --params-once ${asNamed(both)} was taken away while it was read, so the run is refused\n`, `reframekit: Cannot read ${asNamed(both)}: no such file\n`].includes(refused), refused);
    assert.ok(!fs.existsSync(both));
    assert.deepEqual(fs.readdirSync(folder).filter((name) => name.startsWith(".both.json.params-")), []);
  });
});

test("the private name a --params-once file is moved aside to is drawn again while a file has it, as rename() would replace that file, and where every draw meets one the run is refused and the file left", () => {
  const random = path.join(__dirname, "fixtures", "random.js");
  const hex = "ab".repeat(16);
  for (const [times, status] of [[1, 0], [99, 2]]) {
    const folder = path.join(dir, `drawn-${times}`);
    fs.mkdirSync(folder);
    const job = path.join(folder, "job.json");
    fs.writeFileSync(job, JSON.stringify({ video: "no-film.mp4", "dry-run": true }));
    // A file of someone's at the first name drawn.
    const theirs = path.join(folder, `.job.json.params-${hex}`);
    fs.writeFileSync(theirs, "theirs");
    const r = spawnSync(process.execPath, ["--require", random, CLI, "--params-once", job], { cwd: folder, encoding: "utf8", env: { ...process.env, RANDOM_HEX: hex, RANDOM_TIMES: String(times) } });
    assert.equal(r.status, status, r.stderr);
    assert.equal(fs.readFileSync(theirs, "utf8"), "theirs");
    if (status === 0) assert.ok(!fs.existsSync(job));
    else {
      assert.equal(r.stderr, `reframekit: --params-once ${asNamed(job)} could not be moved aside to be removed, so the run is refused, and ${asNamed(job)} was left as it was\n`);
      assert.ok(fs.existsSync(job));
    }
  }
});

test("the private name a --params-once file is moved aside to stays within every disk's bound of a name, the file's own name in it cut to 32 bytes of UTF-8 at a character: a name of 217 bytes and one of 253 are removed, and the private name of each, left aside where the name was taken again, holds the start of the name, 73 bytes at most", () => {
  const folder = path.join(dir, "long-names");
  fs.mkdirSync(folder);
  const object = { video: "no-film.mp4", "dry-run": true };
  const swap = path.join(__dirname, "fixtures", "swap.js");
  // 53 and 62 clapper boards of 4 bytes each, and 20 characters of 3.
  for (const [name, start] of [[`${"\u{1F3AC}".repeat(53)}.json`, "\u{1F3AC}".repeat(8)], [`${"\u{1F3AC}".repeat(62)}.json`, "\u{1F3AC}".repeat(8)], [`${"\u5b57".repeat(20)}.json`, "\u5b57".repeat(10)]]) {
    const job = path.join(folder, name);
    fs.writeFileSync(job, JSON.stringify(object));
    const r = kit(["--params-once", job], { cwd: folder });
    assert.equal(r.status, 0, `${Buffer.byteLength(name)} bytes: ${r.stderr}`);
    assert.deepEqual(fs.readdirSync(folder), []);
    // Left aside, as where the name was taken again meanwhile.
    fs.writeFileSync(job, JSON.stringify(object));
    const kept = spawnSync(process.execPath, ["--require", swap, CLI, "--params-once", job], { cwd: folder, encoding: "utf8", env: { ...process.env, SWAP_AT: "look", SWAP_HOW: "rewrite,take", SWAP_TO: job } });
    assert.equal(kept.status, 2, kept.stderr);
    const asides = fs.readdirSync(folder).filter((x) => x !== name);
    assert.equal(asides.length, 1, asides.join(", "));
    assert.match(asides[0], new RegExp(`^\\.${start}\\.params-[0-9a-f]{32}$`, "u"));
    assert.ok(Buffer.byteLength(asides[0]) <= 73, asides[0]);
    assert.ok(kept.stderr.includes(`under the name ${asides[0]} beside it, as the name was taken again meanwhile`), kept.stderr);
    for (const x of fs.readdirSync(folder)) fs.rmSync(path.join(folder, x));
  }
});

test("on an NTFS disk by ntfs-3g, which keeps a removed open file under a hidden name until it is closed, a --params-once file is removed as on any other, with nothing left behind once the run is over, and each change at each moment of the run is met as there", { skip: ["mkntfs", "ntfs-3g", "fusermount"].some((tool) => spawnSync("sh", ["-c", `command -v ${tool}`]).status !== 0) && "mkntfs, ntfs-3g or fusermount is not on this system" }, (t) => {
  const image = path.join(dir, "ntfs.img");
  const mount = path.join(dir, "ntfs");
  fs.mkdirSync(mount);
  fs.closeSync(fs.openSync(image, "w"));
  fs.truncateSync(image, 24 * 1048576);
  const made = spawnSync("mkntfs", ["-F", "-f", "-Q", image], { encoding: "utf8" });
  assert.equal(made.status, 0, made.stderr);
  const mounted = spawnSync("ntfs-3g", ["-o", `uid=${process.getuid()},gid=${process.getgid()}`, image, mount], { encoding: "utf8" });
  if (mounted.status !== 0) {
    t.skip(`ntfs-3g could not mount the image here: ${mounted.stderr.trim()}`);
    return;
  }
  // Whether the image is mounted at `mount`, as the system's table says.
  const isMounted = () => fs.readFileSync("/proc/self/mountinfo", "utf8").split("\n").some((line) => (line.split(" ")[4] || "").replace(/\\([0-7]{3})/g, (_, octal) => String.fromCharCode(parseInt(octal, 8))) === mount);
  try {
    // A plain run: the file removed, and no hidden name left after.
    const job = path.join(mount, "job.json");
    fs.writeFileSync(job, JSON.stringify({ video: "no-film.mp4", "dry-run": true }));
    const r = kit(["--params-once", job], { cwd: mount });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(fs.readdirSync(mount), []);
    // Each change at each moment, of those this disk can make: ntfs-3g
    // mounted without its permissions keeps no mode, so a chmod changes
    // nothing there, and it may make no named pipe.
    const can = new Set(["rename", "recreate", "link", "folder", "hardlink", "rewrite", "remove", "take", "fail", "signal"]);
    const fifo = path.join(mount, "fifo-probe");
    if (spawnSync("mkfifo", [fifo]).status === 0) {
      can.add("fifo");
      fs.rmSync(fifo);
    }
    const n = removals(mount, can);
    assert.ok(n >= REMOVAL.length - 7, `${n} cases`);
    assert.deepEqual(fs.readdirSync(mount).filter((name) => name.startsWith(".fuse_hidden")), []);
    // A long name with the short DOS name Windows gives one, which ntfs-3g
    // counts as a second name: refused in words true there, and left.
    const python = spawnSync("python3", ["-c", "import os; os.setxattr"]).status === 0;
    if (python) {
      const long = path.join(mount, "jobparameters.json");
      fs.writeFileSync(long, JSON.stringify({ video: "no-film.mp4", "dry-run": true }));
      const named = spawnSync("python3", ["-c", "import os, sys; os.setxattr(sys.argv[1], 'system.ntfs_dos_name', b'JOBPAR~1.JSO', follow_symlinks=False)", long], { encoding: "utf8" });
      assert.equal(named.status, 0, named.stderr);
      const dos = kit(["--params-once", long], { cwd: mount });
      assert.equal(dos.status, 2, dos.stderr);
      assert.equal(dos.stderr, `reframekit: --params-once ${asNamed(long)} has another name too, a hard link or the short DOS name Windows gives a long name on NTFS, which would keep the parameters once this name went, so the run is refused, and ${asNamed(long)} was left as it was: write the parameters to a new file, or keep this one with --params\n`);
      assert.ok(fs.existsSync(long));
    } else t.diagnostic("no python3 with os.setxattr here: the short DOS name is not tried");
  } finally {
    const off = spawnSync("fusermount", ["-u", mount], { encoding: "utf8" });
    // Unmounted, or the test fails saying so, as a mount left would hold
    // the test's folder.
    assert.ok(!isMounted(), `the NTFS image is still mounted at ${mount}: ${off.stderr.trim()}`);
  }
});

// A regular file of another user that this user may read: one of the
// system's, or, for root, one root gives to user 1; null where none is.
function otherUsersFile() {
  if (typeof process.getuid !== "function") return null;
  if (process.getuid() === 0) {
    const file = path.join(dir, "root-gave.json");
    fs.writeFileSync(file, "{}");
    fs.chownSync(file, 1, 1);
    return file;
  }
  return ["/etc/passwd", "/etc/hosts", "/etc/hostname"].find((file) => {
    try {
      fs.accessSync(file, fs.constants.R_OK);
      const st = fs.lstatSync(file);
      return st.isFile() && st.uid !== process.getuid();
    } catch {
      return false;
    }
  }) || null;
}

test("the rules a file of parameters keeps hold for the descriptor opened on every run, as where a disk hands a new file a removed one's inode number: a named pipe and another user's file opened at the name in place of the file looked at, given its dev and ino by a preload, are refused for their kind and their owner, and the name is left as it was", { skip: process.platform === "win32" && "named pipes and owners as POSIX has them" }, (t) => {
  const same = path.join(__dirname, "fixtures", "same-ino.js");
  const run = (job, as) => spawnSync(process.execPath, ["--require", same, CLI, "--params-once", job], { cwd: dir, encoding: "utf8", timeout: 60000, killSignal: "SIGKILL", env: { ...process.env, SAME_INO_NAME: job, SAME_INO_AS: as } });
  // A named pipe made at the name.
  const piped = write("same-ino-fifo.json", { video: "no-film.mp4", "dry-run": true });
  const r = run(piped, "fifo");
  assert.equal(r.status, 2, r.stderr);
  assert.equal(r.stderr, `reframekit: --params-once ${asNamed(piped)} is a named pipe, not a file, and ${asNamed(piped)} was left as it was\n`);
  assert.ok(fs.lstatSync(piped).isFIFO());
  // Another user's file, opened in the place of the one looked at.
  const theirs = otherUsersFile();
  if (!theirs) {
    t.diagnostic("no file of another user that this user may read here: the owner is not tried");
    return;
  }
  const job = write("same-ino-owner.json", { video: "no-film.mp4", "dry-run": true });
  const before = fs.readFileSync(job);
  const o = run(job, theirs);
  assert.equal(o.status, 2, o.stderr);
  assert.equal(o.stderr, `reframekit: --params-once ${asNamed(job)} belongs to another user: reframekit reads parameters only from a file of the user it runs as, and ${asNamed(job)} was left as it was\n`);
  assert.ok(fs.readFileSync(job).equals(before));
});

// Why no user namespace can be made here in which root gives a file to
// another user, or null where one can: unshare --map-auto maps this user's
// subordinate ids, and root there needs CAP_CHOWN, which Ubuntu 24.04's
// AppArmor rule for unprivileged user namespaces takes away, as on
// GitHub's ubuntu-24.04 runners, where the chown failed with EPERM.
function noOtherUser() {
  if (process.platform !== "linux") return "user namespaces are Linux's";
  const probe = path.join(dir, "userns-probe");
  const r = spawnSync("unshare", ["--user", "--map-auto", "--map-root-user", process.execPath, "-e", "const fs = require('node:fs'); const f = process.argv[1]; fs.writeFileSync(f, ''); try { fs.chownSync(f, 1, 1); } finally { fs.rmSync(f); }", probe], { encoding: "utf8", timeout: 60000, killSignal: "SIGKILL" });
  fs.rmSync(probe, { force: true });
  if (r.error) return `unshare could not be run here (${r.error.code})`;
  if (r.status === 0) return null;
  const said = r.stderr.split("\n").map((line) => line.trim()).find((line) => /^(unshare|Error):/.test(line)) || `exit ${r.status}`;
  return `no user namespace here in which root may give a file to another user: ${said.replace(` '${probe}'`, "").slice(0, 160)}`;
}

test("the rules a file of parameters keeps, a regular file of this user's of 64 MiB at most, hold for the file opened, not only the name looked at: a file of another user, readable to all, put at the name between the look and the open, which ext4 gives the inode number of the one removed, is refused for its owner and left, in a user namespace where root inside may give a file to another user", { skip: noOtherUser() || false }, (t) => {
  const folder = path.join(dir, "other-user");
  fs.mkdirSync(folder);
  const job = path.join(folder, "job.json");
  fs.writeFileSync(job, JSON.stringify({ video: "no-film.mp4", "dry-run": true }));
  // Before the run opens the name: the file removed and made again, until
  // the new one has the number of the one removed, given to user 1.
  const hook = path.join(folder, "hook.js");
  const marks = path.join(folder, "reused");
  fs.writeFileSync(hook, `"use strict";
const fs = require("node:fs");
const open = fs.openSync;
let done = false;
fs.openSync = function (name, ...rest) {
  if (!done && String(name) === ${JSON.stringify(job)}) {
    done = true;
    const ino = fs.lstatSync(name).ino;
    fs.unlinkSync(name);
    for (let i = 0; i < 200; i++) {
      fs.writeFileSync(name, '{"video": "theirs.mp4", "dry-run": true}');
      if (fs.lstatSync(name).ino === ino) {
        fs.writeFileSync(${JSON.stringify(marks)}, "yes");
        break;
      }
      fs.renameSync(name, name + "." + i);
    }
    // Readable to all, whatever the umask there, so the kit opens it and
    // the rule of the owner on the descriptor opened is what refuses it.
    fs.chmodSync(name, 0o644);
    fs.chownSync(name, 1, 1);
  }
  return open.call(this, name, ...rest);
};
`);
  const r = spawnSync("unshare", ["--user", "--map-auto", "--map-root-user", process.execPath, "--require", hook, CLI, "--params-once", job], { cwd: folder, encoding: "utf8", timeout: 60000, killSignal: "SIGKILL" });
  if (!fs.existsSync(marks)) {
    t.skip("this disk gave the new file another inode number, as tmpfs can: the case is not reached");
    return;
  }
  assert.equal(r.status, 2, r.stderr);
  assert.equal(r.stderr, `reframekit: --params-once ${asNamed(job)} belongs to another user: reframekit reads parameters only from a file of the user it runs as, and ${asNamed(job)} was left as it was\n`);
  assert.ok(fs.existsSync(job));
});

test("a read that fails is said in words, never in Node's own, a text that is not UTF-8 is refused before any removal, and the stats a file is tied by are bigints, so two file ids that differ past 2 ** 53 are told apart", { skip: process.platform !== "linux" && "reads /proc" }, () => {
  // /proc's files, which the system will not read as files.
  for (const [file, said] of [["/proc/self/mem", "it gave an input or output error"], ["/proc/self/pagemap", "it cannot be read as a file"]]) {
    const r = kit(["--params", file]);
    assert.equal(r.status, 2, r.stderr);
    assert.equal(r.stderr, `reframekit: Cannot read ${file}: ${said}\n`);
  }
  // Latin-1, as a name typed on another system: no name read in its place.
  const latin = path.join(dir, "latin.json");
  fs.writeFileSync(latin, Buffer.from('{"video": "caf\xe9.mp4", "dry-run": true}', "latin1"));
  const r = kit(["--params-once", latin]);
  assert.equal(r.status, 2, r.stderr);
  assert.equal(r.stderr, `reframekit: --params-once ${asNamed(latin)} is not UTF-8 text: ${HOW}, and ${asNamed(latin)} was left as it was\n`);
  assert.ok(fs.existsSync(latin));
  const stdin = kit(["--params", "-"], { input: Buffer.from('{"video": "caf\xe9.mp4", "dry-run": true}', "latin1") });
  assert.equal(stdin.stderr, `reframekit: What --params - read on stdin is not UTF-8 text: ${HOW}\n`);
  // File ids past 2 ** 53, as NTFS gives, that differ only in their low
  // bits: one for the name looked at, the next for the file opened.
  const lie = path.join(dir, "ino-lie.js");
  const job = write("ino.json", { video: "no-film.mp4", "dry-run": true });
  fs.writeFileSync(lie, `"use strict";
const fs = require("node:fs");
const { lstatSync, fstatSync, openSync } = fs;
let fd = null;
const big = (st, ino) => { st.ino = typeof st.ino === "bigint" ? ino : Number(ino); return st; };
fs.openSync = function (name, ...rest) { const got = openSync.call(this, name, ...rest); if (String(name) === ${JSON.stringify(job)}) fd = got; return got; };
fs.lstatSync = function (name, ...rest) { const st = lstatSync.call(this, name, ...rest); return String(name) === ${JSON.stringify(job)} && st ? big(st, 2n ** 60n + 1n) : st; };
fs.fstatSync = function (of, ...rest) { const st = fstatSync.call(this, of, ...rest); return of === fd ? big(st, 2n ** 60n + 2n) : st; };
`);
  const told = spawnSync(process.execPath, ["--require", lie, CLI, "--params-once", job], { cwd: dir, encoding: "utf8" });
  assert.equal(told.status, 2, told.stderr);
  assert.equal(told.stderr, `reframekit: --params-once ${asNamed(job)} changed while it was opened, so it is not read, and ${asNamed(job)} was left as it was\n`);
});

test("a refusal or a run whose reader went away ends with the kit's own exit code and no trace of Node's, stdout's reader or stderr's, as into | true: a refusal of the parameters asked for as JSON, one after flags, the help, the version and a dry run", async () => {
  const job = write("pipe-gone.json", { json: true, video: "a.mp4", wat: 1 });
  const gone = (argv, closing) => new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...argv], { cwd: dir, stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    if (closing === "stdout") {
      child.stdout.destroy();
      child.stderr.on("data", (d) => (stderr += d));
    } else {
      child.stderr.destroy();
      child.stdout.on("data", () => {});
    }
    child.on("close", (status) => resolve({ status, stderr }));
  });
  for (const [argv, status] of [[["--params-once", job], 2], [["a.mp4", "--wat", "--json"], 2], [["--help"], 0], [["--version"], 0], [[fixture("twoShots"), "--for", "180x320", "--dry-run"], 0]]) {
    for (const closing of ["stdout", "stderr"]) {
      const r = await gone(argv, closing);
      assert.equal(r.status, status, `${argv.join(" ")} with ${closing} gone: ${r.stderr}`);
      assert.doesNotMatch(r.stderr, /Unhandled 'error' event|EPIPE|node:internal/, `${argv.join(" ")} with ${closing} gone`);
    }
  }
});

test("a run that ends by its exit code with words still held for a reader that takes none of them ends anyway once the reader has taken nothing for 10 s, as writeAll gives up, with its own exit code", async () => {
  // 50,000 cuts past the end of the video, which the refusal of 500 KB
  // lists, asked for as JSON, into a stdout nobody reads.
  const late = Array.from({ length: 50000 }, (_, i) => String(1000.5 + i));
  const job = write("held-words.json", { video: fixture("twoShots"), for: "180x320", plan: true, out: outDir("held-words"), cuts: late.join(","), json: true });
  const child = spawn(process.execPath, [CLI, "--params", job], { cwd: dir, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.pause();
  child.stderr.on("data", () => {});
  const began = Date.now();
  const bound = setTimeout(() => child.kill("SIGKILL"), 40000);
  const [status, signal] = await new Promise((resolve) => child.on("exit", (code, sig) => resolve([code, sig])));
  clearTimeout(bound);
  child.stdout.destroy();
  assert.deepEqual([status, signal], [1, null]);
  const spent = Date.now() - began;
  assert.ok(spent >= 9000 && spent < 30000, `${spent} ms`);
});

test("a write to stdout that fails ends the run with its own exit code and no trace of Node's: a terminal gone (EIO), as a pty closed on its other side gives, for a refusal, the help and the version, and a full disk (ENOSPC), as /dev/full gives, for the same", { skip: (process.platform !== "linux" && "/dev/full and a pty") || (spawnSync("python3", ["-c", "import os; os.openpty"]).status !== 0 && "no python3 to open a pty") }, () => {
  const job = write("write-fails.json", { json: true, video: "a.mp4", wat: 1 });
  // A pty whose other side is closed before the kit starts: every write
  // to it fails with EIO.
  const GONE = "import os, subprocess, sys\nm, s = os.openpty()\nos.close(m)\np = subprocess.Popen(sys.argv[1:], stdin=subprocess.DEVNULL, stdout=s, stderr=subprocess.PIPE)\nos.close(s)\nerr = p.stderr.read()\nsys.stderr.buffer.write(err)\nsys.exit(p.wait() & 255)\n";
  const cases = [[["--params", job], 2, "reframekit: Unknown option: --wat\n"], [["--help"], 0, ""], [["--version"], 0, ""]];
  for (const [argv, status, said] of cases) {
    const r = spawnSync("python3", ["-c", GONE, process.execPath, CLI, ...argv], { cwd: dir, encoding: "utf8", timeout: 60000 });
    assert.equal(r.status, status, `${argv.join(" ")} on a terminal gone: ${r.stderr}`);
    assert.equal(r.stderr, said, `${argv.join(" ")} on a terminal gone`);
  }
  // /dev/full, where every write fails with ENOSPC.
  for (const [argv, status, said] of cases) {
    const full = fs.openSync("/dev/full", "w");
    try {
      const r = spawnSync(process.execPath, [CLI, ...argv], { cwd: dir, encoding: "utf8", stdio: ["ignore", full, "pipe"], timeout: 60000 });
      assert.equal(r.status, status, `${argv.join(" ")} into /dev/full: ${r.stderr}`);
      assert.equal(r.stderr, said, `${argv.join(" ")} into /dev/full`);
    } finally {
      fs.closeSync(full);
    }
  }
});

test("a close of the file of parameters that fails, as on a disk gone, never takes the place of the run's own words: a run with --params and with --params-once goes on, and a refusal keeps its words and what became of the file", () => {
  const hook = path.join(dir, "close-fails.js");
  fs.writeFileSync(hook, `"use strict";
const fs = require("node:fs");
const { openSync, closeSync } = fs;
const held = new Set();
fs.openSync = function (name, ...rest) {
  const fd = openSync.call(this, name, ...rest);
  if (/close-fails-[a-z-]+\\.json$/.test(String(name))) held.add(fd);
  return fd;
};
fs.closeSync = function (fd) {
  closeSync.call(this, fd);
  if (held.delete(fd)) throw Object.assign(new Error("EIO: i/o error, close"), { code: "EIO", errno: -5, syscall: "close" });
};
`);
  const run = (argv) => spawnSync(process.execPath, ["--require", hook, CLI, ...argv], { cwd: dir, encoding: "utf8" });
  for (const flag of ["--params", "--params-once"]) {
    const job = write(`close-fails-${flag.slice(2)}.json`, { video: "no-film.mp4", "dry-run": true });
    const r = run([flag, job]);
    assert.equal(r.status, 0, `${flag}: ${r.stderr}`);
    assert.equal(r.stderr, "", flag);
    assert.equal(fs.existsSync(job), flag === "--params", flag);
    const wat = write(`close-fails-wat-${flag.slice(2)}.json`, { video: "no-film.mp4", wat: 1 });
    const refused = run([flag, wat]);
    assert.equal(refused.status, 2, refused.stderr);
    assert.equal(refused.stderr, `reframekit: Unknown option: --wat${flag === "--params-once" ? `, and ${asNamed(wat)} was left as it was` : ""}\n`);
    assert.ok(fs.existsSync(wat));
  }
});

test("a value cut() cut that ends a sentence keeps its dots, and the sentence its one period after the words of what became of a --params-once file: removed, and left as it was", async () => {
  const { removedWords, takeParams, paramsForm } = require("../skills/reframekit/scripts/lib/params");
  const form = { flag: "--params-once", value: "job.json" };
  assert.equal(removedWords("Not taken: 999....", form), "Not taken: 999..., and job.json was removed.");
  assert.equal(removedWords("Not taken: 999...", form), "Not taken: 999..., and job.json was removed");
  assert.equal(removedWords("Not taken.", form), "Not taken, and job.json was removed.");
  assert.equal(removedWords("Not taken", form), "Not taken, and job.json was removed");
  const job = write("cut-period.json", { video: "a.mp4" });
  await assert.rejects(takeParams(paramsForm(["--params-once", job], new Set()), () => {
    throw new Error(`Not taken: ${"9".repeat(100)}....`);
  }), { message: `Not taken: ${"9".repeat(100)}..., and ${asNamed(job)} was left as it was.` });
  assert.ok(fs.existsSync(job));
});

test("params.js says at its top what a kit gives it, (a) to (h), so another kit takes the file as it is but for KIT and HOW: notFile() is given a stat of bigints, spellingAt() keeps the usage from a refusal of the parameters, the kit's own signal listeners come once the parameters are taken, every write error is quiet, writeAll() cannot give up on a blocking descriptor, and main ends by its exit code, never by process.exit() after writing", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "skills", "reframekit", "scripts", "lib", "params.js"), "utf8");
  const head = source.slice(0, source.indexOf('const fs = require("node:fs");'));
  // The comment's lines as one text.
  const flat = head.replace(/\s*\n\/\/\s*/g, " ");
  for (const item of [
    "(a) ./errors, exporting ArgumentError(message)",
    "notFile(stat), what a file is that is no regular file or folder in words, for a stat of bigints (its methods, as isFIFO(), work on one; arithmetic on stat.mode throws)",
    "(b) paramsForm(argv, valued)",
    "spellingAt(argv, valued), which tells a run of the parameters even where paramsForm() threw, so its refusal comes without the usage of the flags.",
    "(c) to takeParams(), a take() that is synchronous",
    "(d) once takeParams() resolves",
    "and the kit's own listeners for SIGINT, SIGTERM and SIGHUP, as takeParams() holds those signals across the removal and sends the first that came again once it is over",
    "(e) every message printed with its control characters escaped",
    "(f) first thing in main, before any write: listeners for 'error' on process.stdout and process.stderr that throw nothing, so a reader gone (EPIPE), a terminal gone (EIO) or a full disk (ENOSPC) ends the run with its own exit code and no trace of Node's;",
    "writeAll() cannot give up on a descriptor that stays blocking: a terminal (one stopped by Ctrl-S holds it), a file and a pipe on Windows.",
    "(g) none of the old API",
    "(h) main ends by process.exitCode and return, never by process.exit() after writing, which cuts what a pipe has not taken yet (64 KiB);",
  ]) assert.ok(flat.includes(item), item);
  assert.ok(flat.indexOf("(g) ") < flat.indexOf("(h) "), "(g) before (h)");
  // Nothing of reframekit's but its name and its example.
  const rest = source.replace(/^const KIT = .*$/m, "").replace(/^const HOW = .*$/m, "");
  assert.doesNotMatch(rest, /reframe|crop|formats\.json|tiktok/i);
});

test("anything but an object at the top of the parameters is refused at once, and the whole text holds at most 65,536 values, before JSON.parse: the verify's five shapes of 60 MB, a list of 20 million empty objects, an object holding 5.2 million members, one holding such a list, a list of 30 million numbers and an object holding one, and a string of 30 million escaped quotes, are each refused in words in the time of a few plain passes over the text and a heap of 256 MB, where they took up to 22 s and 1.9 GB, and the pass over the quotes walks them with a handful of calls of indexOf", () => {
  const { outOfBounds, VALUES } = require("../skills/reframekit/scripts/lib/params");
  assert.equal(VALUES, 65536);
  // The values JSON.parse makes: 65,536 are taken, one more is not.
  assert.equal(outOfBounds(`{"a": [${Array(65534).fill(1).join(",")}]}`), null);
  assert.equal(outOfBounds(`{"a": [${Array(65535).fill(1).join(",")}]}`), "values");
  assert.equal(outOfBounds(`{"a": [${Array(32766).fill("{}").join(",")}]}`), null);
  assert.equal(outOfBounds(`{"a": [${Array(32767).fill("[1]").join(",")}]}`), null);
  assert.equal(outOfBounds(`{"a": [${Array(32768).fill("[1]").join(",")}]}`), "values");
  // A comma or a bracket in a string is none.
  assert.equal(outOfBounds(`{"a": "${",".repeat(70000)}", "b": "${"[{".repeat(40000)}"}`), null);
  const stdin = "What --params - read on stdin";
  const list = `holds a list, not one JSON object: ${HOW}`;
  const values = "holds more than 65,536 values, more than any parameters have";
  for (const [name, make, words] of [
    ["a list of 20 million empty objects", () => `[${"{},".repeat(20e6 - 1)}{}]`, list],
    ["an object holding 5.2 million members", () => `{"video": {${Array.from({ length: 5.2e6 }, (_, i) => `"${i.toString(36)}":1`).join(",")}}}`, values],
    ["an object holding a list of 20 million empty objects", () => `{"video": [${"{},".repeat(20e6 - 1)}{}]}`, values],
    ["a list of 30 million numbers", () => `[${"1,".repeat(30e6 - 1)}1]`, list],
    ["an object holding a list of 30 million numbers", () => `{"for": [${"1,".repeat(30e6 - 1)}1]}`, values],
  ]) {
    const text = make();
    const r = refusedInTime(name, text.length, ["--params", "-"], { input: text });
    assert.equal(r.stderr, `reframekit: ${stdin} ${words}\n`, name);
  }
  // The pass itself over 30 million escaped quotes, in this process. It
  // walks the string from its first backslash, where going from quote to
  // quote by indexOf took a call for each quote and two to three times as
  // long: the calls are counted, as that work does not change with the
  // machine, and the pass is held to the same number of plain passes as a
  // refusal, in one of three runs too. It takes about one.
  const quotes = `{"video": "${'\\"'.repeat(30e6)}"}`;
  let passes = Infinity;
  for (let runs = 0; runs < 3 && passes >= REFUSAL_PASSES; runs++) {
    const before = ownMs();
    assert.equal(outOfBounds(quotes), null);
    passes = (ownMs() - before) / plainPass(quotes.length);
  }
  assert.ok(passes < REFUSAL_PASSES, `the pass over the quotes: ${passes.toFixed(1)} plain passes`);
  const { indexOf } = String.prototype;
  let calls = 0;
  String.prototype.indexOf = function (...args) {
    calls++;
    return indexOf.apply(this, args);
  };
  try {
    assert.equal(outOfBounds(quotes), null);
  } finally {
    String.prototype.indexOf = indexOf;
  }
  assert.ok(calls < 10, `the pass called indexOf ${calls} times`);
  // 30 million escaped quotes in a string: passed over within the bound,
  // and the value then refused as the path it cannot be.
  const r = refusedInTime("escaped quotes", quotes.length, ["--params", "-"], { input: quotes });
  assert.equal(first(r.stderr), `reframekit: The video's path is 30000000 bytes, longer than any file's path can be: ${'"'.repeat(100)}...`);
});

test("what the system said of a file is told in words, never as a bare code, and a loop of links on a name's way is told from a link at the name", () => {
  const { why } = require("../skills/reframekit/scripts/lib/params");
  for (const [code, words] of [
    ["ENOENT", "no such file"],
    ["ENOTDIR", "no such file"],
    ["ENAMETOOLONG", "its path or a name in it is too long"],
    ["EACCES", "permission denied"],
    ["EPERM", "permission denied"],
    ["EISDIR", "it is a folder"],
    ["EROFS", "the disk is read-only"],
    ["EBUSY", "it is in use"],
    ["EIO", "it gave an input or output error"],
    ["EMFILE", "too many files are open"],
    ["ENOSPC", "no space is left on the disk"],
    ["EXDEV", "the system refused it (EXDEV)"],
  ]) assert.equal(why(Object.assign(new Error("x"), { code })), words, code);
  assert.equal(why(Object.assign(new Error("x"), { code: "ELOOP" })), "it is a link");
  assert.equal(why(Object.assign(new Error("x"), { code: "ELOOP" }), true), "its path goes round through links");
});

test("a refusal of the file of parameters or of its text, made before the object is read, goes to stderr only, json true or not, and README and SKILL.md tell each refusal of the parameters as it is: what became of a --params-once file where one was there, and nothing where none was", () => {
  for (const text of [`{"json": true, "video": ${"[".repeat(9)}1${"]".repeat(9)}}`, `{"json": true, ${Array.from({ length: 65 }, (_, i) => `"m${i}": 1`).join(", ")}}`, '[{"json": true}]', '{"json": true,']) {
    const r = params(text);
    assert.equal(r.status, 2, r.stderr);
    assert.equal(r.stdout, "", text.slice(0, 40));
    assert.match(r.stderr, /^reframekit: What --params - read on stdin /);
  }
  // Once the object is read, json true sends a refusal to stdout too.
  const after = params({ json: true, video: "a.mp4", wat: 1 });
  assert.deepEqual(JSON.parse(after.stdout), { ok: false, error: "Unknown option: --wat" });
  const readme = fs.readFileSync(path.join(__dirname, "..", "README.md"), "utf8").replace(/\s+/g, " ");
  for (const words of [
    "and leaves as it was when it refuses them, as the refusal then says wherever a file was there to leave,",
    "as are, before the text is parsed, a text that is not UTF-8, a list at its top, an object nested more than 8 levels deep, one of more than 64 members and one of more than 65,536 values in all, which no parameters reach, and, right after it is parsed, a text, a number, true, false or null at its top;",
    "but a refusal of the file of parameters or of its text, made before the object is read, goes to stderr only, as its `json` is not read then.",
    "a `--params-once` file is not taken either where the way to it goes through a link that leads out of the folder reframekit runs in, that another user of the computer made in a folder that is not theirs, or that cannot be followed to its end, nor by a name with a `..` after a link, which leads to another file than it reads as, as the run would remove a file wherever that link leads: give it by its real path, or keep it with `--params`, which removes nothing and goes through any link, and where the link cannot be followed give a file that is not below it;",
    "and a `--params-once` file that has a second name (a hard link), that is replaced or written anew while it is read, or that cannot be removed refuses the run, and is left as it was, or, where its name was taken again meanwhile, or on a disk without hard links (FAT, exFAT), where it cannot be linked back, beside it under the private name the refusal gives.",
    "A file named `.<name>.params-` and 32 hex digits beside a file of parameters, `<name>` its name or the start of a long one, that no refusal named holds the parameters of a run killed in the instant of their removal, and is safe to remove; one that a refusal named can hold another file, put at that name in the instant of the removal, so look at it first;",
    "\"has another name too\" means the file has a second name, a hard link elsewhere or, on NTFS, the short DOS name Windows gives a long name: write the parameters to a new file, or keep this one with `--params`.",
  ]) assert.ok(readme.includes(words), words);
  const skill = fs.readFileSync(path.join(__dirname, "..", "skills", "reframekit", "SKILL.md"), "utf8").replace(/\s+/g, " ");
  for (const words of [
    '"is not JSON", "is not UTF-8 text", "holds a list", "is nested more than 8 levels deep", "holds more than 64 members" or "holds more than 65,536 values" means its text, to write again;',
    '"is a link", "belongs to another user", "has another name too", "changed while it was read" or "could not be removed" means the file itself',
    '"is not read, as the flag removes the file it takes" means that the way to that file goes through a link that leads out of the folder reframekit runs in, that another user made in a folder that is not theirs, or that cannot be followed to its end, or that its name has a `..` after a link: write the parameters to a new file straight in the folder the run starts in, or give the file by its real path, and leave the link where it is.',
    'Where a refusal of a `--params-once` run says the file "was left as it was" or "was removed", at its end or within it, that is what became of it; one that says neither, as "no such file" or "was taken away while it was read", found no file there to leave, and one that says what was at its name "was left under the name" of a hidden file beside it gives where that is: tell the user.',
    "A file named `.<name>.params-` and 32 hex digits beside a parameters file (`<name>` its name, or the start of a long one) that no refusal named holds the parameters of a run killed in the instant of their removal: it is safe to remove. One that a refusal named can hold a file of the user's, put at that name in the instant of the removal: never remove it, and tell the user where it is.",
    '"has another name too" means the parameters file has a second name, a hard link elsewhere or, on NTFS, its short DOS name: write the parameters to a new file.',
  ]) assert.ok(skill.includes(words), words);
  assert.doesNotMatch(skill, /ends by saying the file/);
});

// The refusals of the flags' own tests (cli.test.js), each a command line
// and the words it is refused in.
const REFUSALS = [
  [["a.mp4", "--for", "myspace"], /--for does not know myspace/],
  [["a.mp4", "--for", "constructor"], /--for does not know constructor/],
  [["a.mp4", "--for", "__proto__,square"], /--for does not know __proto__/],
  [["a.mp4", "--for", "1081x1920"], /must be even/],
  [["a.mp4", "--mode", "zoom"], /--mode takes follow, center, pad, fit/],
  [["a.mp4", "--lufs", "-4"], /--lufs takes -40 to -5/],
  [["a.mp4", "--fps", "61"], /--fps takes 10 to 60/],
  [["a.mp4", "--seconds", "0.5"], /--seconds takes 1 second/],
  [["a.mp4", "--seconds", "1:99"], /--seconds takes a time such as 30, 30\.5s or 1:05, not 1:99/],
  [["a.mp4", "--cover", "soon"], /--cover takes a time such as 30, 30\.5s or 1:05, not soon/],
  [["a.mp4", "--pad", "pink"], /--pad takes blur, black, white, brand/],
  [["a.mp4", "--pad", "brand"], /--pad brand needs --brand/],
  [["a.mp4", "--crop", "c.json", "--mode", "pad"], /--crop already says/],
  [["a.mp4", "--crop", "c.json", "--cuts", "1.5"], /--crop already holds the shots/],
  [["a.mp4", "--cuts", "soon"], /--cuts takes seconds/],
  [["a.mp4", "--wat"], /Unknown option: --wat/],
  [["a.mp4", "--out"], /--out needs a value/],
  [["a.mp4", "--captions", "c.ass"], /--captions is a check option/],
  [["check"], /Give one folder or file to check/],
  [[], /Give one video/],
  [["check", "f", "--lufs", "-14"], /--lufs is not a check option/],
  [["check", "f", "--plan"], /--plan is not a check option/],
  [["check", "f", "--no-trim"], /--no-trim is not a check option/],
  [["a.mp4", "--for", "4096x64"], /a shape from 1:4 to 4:1/],
  [["a.mp4", "--for", "all,200x200,202x202,204x204,206x206,208x208"], /at most 12 places in one run, not 13/],
  [["a.mp4\u0007"], /The video, a\.mp4\\x07, holds a line break or a control character/],
  [["a.mp4", "--out", "o\u2028x"], /--out, o\\u2028x, holds a line break or a control character/],
];
// Values at each option's bounds, which a dry run takes.
const BOUNDS = [["--lufs", "-40"], ["--lufs", "-5"], ["--seconds", "1"], ["--seconds", "43200"], ["--seconds", "12:00:00"], ["--fps", "10"], ["--fps", "60"], ["--fps", "30000/1001"], ["--cover", "0"], ["--cover", "43200"], ["--for", "64x64,4096x1024"], ["--pad", "#0f1"], ["--pad", "0F172A"], ["--mode", "PAD"], ["--cuts", "1.5, 3"], ["--cuts", "cuts.JSON"]];

test("each option's bounds and refusals, the very cases of the flags' tests, give the same exit code and the same words through the parameters, and the numbers JSON writes are read as the flags' texts are", () => {
  const same = (args) => {
    const flags = kit(args);
    const p = params(paramsOf(args));
    assert.equal(p.status, flags.status, `${args.join(" ")}: ${flags.stderr}\n${p.stderr}`);
    // The same words, but for an example run, which each gives the way the
    // run came (see the test of the example runs below).
    const words = (text) => first(text).replace(/, for example: .*$/, "");
    assert.equal(words(p.stderr), words(flags.stderr), args.join(" "));
    // The usage of the flags follows a refusal before any work only after
    // flags, for the person who typed them.
    assert.doesNotMatch(p.stderr, /^Usage: reframekit/m, args.join(" "));
    return flags;
  };
  for (const [args, said] of REFUSALS) {
    const r = same(args);
    assert.equal(r.status, 2, args.join(" "));
    assert.match(r.stderr, said);
  }
  for (const extra of BOUNDS) assert.equal(same(["no-film.mp4", ...extra, "--dry-run"]).status, 0, extra.join(" "));
  // A number as JSON writes one and a list of places read as the flags'
  // texts are: a time as that many seconds.
  for (const [object, flags] of [
    [{ video: "no.mp4", for: ["TikTok", "1080x1350"], lufs: -14, fps: 29.97, seconds: 90, cover: 4.5, "dry-run": true, json: true }, ["no.mp4", "--for", "TikTok,1080x1350", "--lufs", "-14", "--fps", "29.97", "--seconds", "1:30", "--cover", "4.5s", "--dry-run", "--json"]],
    [{ video: "no.mp4", lufs: "-16", fps: "30000/1001", seconds: "59", cover: "0:04.5", "dry-run": true, json: true }, ["no.mp4", "--lufs", "-16", "--fps", "30000/1001", "--seconds", "59", "--cover", "0:04.5", "--dry-run", "--json"]],
    [{ command: "check", target: "nowhere", for: ["reels"], "dry-run": true, json: true }, ["check", "nowhere", "--for", "reels", "--dry-run", "--json"]],
  ]) {
    const p = params(object);
    assert.equal(p.status, 0, p.stderr);
    assert.deepEqual(JSON.parse(p.stdout), JSON.parse(kit(flags).stdout));
  }
  // A time given as a number is that many seconds, to the millisecond, and
  // one under 0 is refused as a time is.
  assert.equal(JSON.parse(params({ video: "no.mp4", cover: 1e-7, "dry-run": true, json: true }).stdout).cover, 0);
  assert.equal(JSON.parse(params({ video: "no.mp4", seconds: 30.0004, "dry-run": true, json: true }).stdout).seconds, 30);
  for (const [object, said] of [[{ video: "no.mp4", cover: -5 }, "--cover takes a time such as 30, 30.5s or 1:05, not -5"], [{ video: "no.mp4", seconds: 0.5 }, "--seconds takes 1 second to 12 hours"], [{ video: "no.mp4", fps: 9.99 }, "--fps takes 10 to 60, such as 30, 29.97 or 30000/1001"], [{ video: "no.mp4", lufs: -4.9 }, "--lufs takes -40 to -5, for example -14 or -16"]]) {
    const r = params(object);
    assert.equal(r.status, 2, r.stderr);
    assert.equal(r.stderr, `reframekit: ${said}\n`);
  }
});

test("a refusal's example run comes as the parameters' object after a run with the parameters, and as a command line after one with flags (D4)", () => {
  for (const [object, argv, said] of [
    [{ for: "square" }, ["--for", "square"], ["Give one video, for example: ", '{"video": "film.mp4", "for": "tiktok,square"}', "reframekit film.mp4 --for tiktok,square"]],
    [{ command: "check" }, ["check"], ["Give one folder or file to check, for example: ", '{"command": "check", "target": "reframekit-film"}', "reframekit check reframekit-film"]],
    [{ video: "a.mp4", captions: "c.ass" }, ["a.mp4", "--captions", "c.ass"], ["--captions is a check option, for example: ", '{"command": "check", "target": "reframekit-film", "captions": "captions.ass"}', "reframekit check reframekit-film --captions captions.ass"]],
  ]) {
    const p = params(object);
    assert.equal(p.status, 2, p.stderr);
    assert.equal(first(p.stderr), `reframekit: ${said[0]}${said[1]}`);
    // The object it gives is JSON of members the parameters take.
    for (const member of Object.keys(JSON.parse(said[1]))) assert.ok(["command", "video", "target", "for", "captions"].includes(member), member);
    const f = kit(argv);
    assert.equal(f.status, 2, f.stderr);
    assert.equal(first(f.stderr), `reframekit: ${said[0]}${said[2]}`);
  }
  // The video and what check measures each go in their own member.
  for (const [object, said] of [
    [{ command: "check", video: "a.mp4" }, 'video is not a check option: give the folder, the formats.json or the file to check as target, for example: {"command": "check", "target": "reframekit-film"}'],
    [{ target: "reframekit-film" }, 'target is a check option, for example: {"command": "check", "target": "reframekit-film"}; give the video to reframe as video'],
  ]) {
    const r = params(object);
    assert.equal(r.status, 2, r.stderr);
    assert.equal(r.stderr, `reframekit: ${said}\n`);
  }
});

test("the parameters refuse with exit 2, in a flag's words and on one line, what no command line gives: no JSON, no object, a member no option has, help and version, a value of another type, a NUL, and with json true that error goes to stdout as JSON too", () => {
  for (const [input, said] of [
    ["nope", `What --params - read on stdin is not JSON: ${HOW}`],
    ["", `--params - read nothing on stdin: ${HOW}`],
    ["[1]", `What --params - read on stdin holds a list, not one JSON object: ${HOW}`],
    ["null", `What --params - read on stdin holds null, not one JSON object: ${HOW}`],
    ["5", `What --params - read on stdin holds a number, not one JSON object: ${HOW}`],
    ['"film.mp4"', `What --params - read on stdin holds a string, not one JSON object: ${HOW}`],
    [{ video: "a.mp4", wat: 1 }, "Unknown option: --wat"],
    ['{"video": "a.mp4", "__proto__": {"out": "/tmp/x"}}', "Unknown option: --__proto__"],
    [{ video: "a.mp4", constructor: "x" }, "Unknown option: --constructor"],
    [{ video: "a.mp4", toString: "x" }, "Unknown option: --toString"],
    [{ video: "a.mp4", "--lufs": -14 }, "Unknown option: --lufs; the parameters name each option by its flag without the two dashes"],
    [{ video: "a.mp4", "lu\nfs\u202e": 1 }, "Unknown option: --lu\\x0afs\\u202e"],
    [{ help: true }, "--help is not an option of the parameters; see reframekit --help"],
    [{ version: false }, "--version is not an option of the parameters; see reframekit --version"],
    [{ video: "a.mp4", lufs: true }, "--lufs takes a text or a finite number, not true"],
    [{ video: "a.mp4", out: { dir: "x" } }, '--out takes a text, not {"dir":"x"}'],
    [{ video: "a.mp4", mode: 5 }, "--mode takes a text, not 5"],
    [{ video: "a.mp4", cuts: [1.5, 3] }, "--cuts takes a text, not [1.5,3]"],
    ['{"video": "a.mp4", "lufs": 1e400}', "--lufs takes a text or a finite number, not Infinity"],
    [{ video: "a.mp4", "dry-run": "yes" }, '--dry-run takes true or false, not "yes"'],
    [{ video: "a.mp4", plan: 1 }, "--plan takes true or false, not 1"],
    [{ video: "a.mp4", for: 5 }, "--for takes a text or a list of texts, not 5"],
    [{ video: "a.mp4", for: ["tiktok", 5] }, '--for takes a text or a list of texts, not ["tiktok",5]'],
    [{ video: "a.mp4", for: ["tiktok,reels"] }, "--for does not know tiktok,reels. It takes tiktok, reels, shorts, youtube, x, linkedin, feed, square, pinterest, etsy, shopify, ebay, google-shopping, amazon, trendyol, tiktok-shop, readme, whole, appstore-iphone, appstore-ipad, appstore-mac, all, shops, or a size such as 1080x1350"],
    [{ video: 5 }, "video takes the video's path, not 5"],
    [{ video: ["a.mp4"] }, 'video takes the video\'s path, not ["a.mp4"]'],
    [{ command: "check", target: null }, "target takes the path of the folder, the formats.json or the file to check, not null"],
    [{ command: "plan", video: "a.mp4" }, 'command takes reframe or check, not "plan"'],
    [{ video: "a\u0000b.mp4" }, "video holds a NUL character, which no file's name and no option's value holds"],
    [{ video: "a.mp4", for: ["square", "tik\u0000tok"] }, "--for holds a NUL character, which no file's name and no option's value holds"],
    [{ video: "a.mp4", out: "" }, "--out needs a value"],
    [{ video: "" }, "video needs a value"],
  ]) {
    const r = params(input);
    assert.equal(r.status, 2, `${JSON.stringify(input)}: ${r.stderr}`);
    // The line alone: no usage of the flags after it, which no program or
    // assistant that wrote the parameters reads.
    assert.equal(r.stderr, `reframekit: ${said}\n`);
    assert.equal(r.stdout, "");
  }
  // json true sends the error to stdout as JSON, as --json does a flag's.
  for (const [object, error] of [[{ video: "a.mp4", lufs: true, json: true }, "--lufs takes a text or a finite number, not true"], [{ json: true, video: "a.mp4", wat: 1 }, "Unknown option: --wat"], [{ json: true, command: "check", target: "x", lufs: -14 }, "--lufs is not a check option"]]) {
    const r = params(object);
    assert.equal(r.status, 2, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout), { ok: false, error });
    assert.equal(r.stderr, `reframekit: ${error}\n`);
  }
  // A value of a megabyte is shown cut.
  const long = params({ video: "a.mp4", pad: "9".repeat(1048576) });
  assert.equal(long.status, 2, long.stderr);
  assert.equal(first(long.stderr), `reframekit: --pad takes blur, black, white, brand or a color like '#0f172a' or 0f172a, not ${"9".repeat(100)}...`);
});

test("before any other check, a path past 4095 bytes, --for past 4096 bytes and --cuts as seconds past 1 MiB are refused with exit 2, through the parameters and the flags alike, and at the bounds they are taken", () => {
  const cutsText = (bytes) => `1${",1".repeat((bytes - 1) / 2)}`;
  for (const [object, said] of [
    [{ video: "a".repeat(5000) }, `The video's path is 5000 bytes, longer than any file's path can be: ${"a".repeat(100)}...`],
    [{ command: "check", target: "t".repeat(4096) }, `The path of the folder or file to check is 4096 bytes, longer than any file's path can be: ${"t".repeat(100)}...`],
    ...["out", "brand", "crop", "steps"].map((key) => [{ video: "a.mp4", [key]: "o".repeat(4096) }, `--${key} takes a path, and was given 4096 bytes, longer than any file's path can be: ${"o".repeat(100)}...`]),
    [{ command: "check", target: "x", captions: "c".repeat(4096) }, `--captions takes a path, and was given 4096 bytes, longer than any file's path can be: ${"c".repeat(100)}...`],
    [{ video: "a.mp4", cuts: "c".repeat(4096) }, `--cuts takes seconds or a path, and was given 4096 bytes, longer than any file's path can be: ${"c".repeat(100)}...`],
    [{ video: "a.mp4", cuts: cutsText(1048577) }, "--cuts is 1025 KB of text, more than the 1024 KB cuts given as seconds may hold; give them in a JSON file"],
    [{ video: "a.mp4", for: `square${",".repeat(4091)}` }, "--for takes at most 12 places in one run, as a text of at most 4096 bytes, and was given a longer one"],
    [{ video: "a.mp4", for: Array(2048).fill("xy") }, "--for takes at most 12 places in one run, as a text of at most 4096 bytes, and was given a longer one"],
    [{ video: "a.mp4", for: Array(5000).fill(5) }, "--for takes at most 12 places in one run, as a text of at most 4096 bytes, and was given a longer one"],
  ]) {
    const r = params(object);
    assert.equal(r.status, 2, r.stderr);
    assert.equal(first(r.stderr), `reframekit: ${said}`);
    // The flags give the same refusal, but for a --for list, which they
    // give as text, and a value past the 128 KiB a command line's word may
    // hold.
    if (Array.isArray(object.for) || Object.values(object).some((v) => String(v).length > 100000)) continue;
    const f = kit(paramsOf2(object));
    assert.equal(f.status, 2, f.stderr);
    assert.equal(first(f.stderr), `reframekit: ${said}`);
  }
  // At the bounds they are taken: a dry run of each, its paths whole ones
  // of 4095 bytes, of names a disk takes, and --out of the 3553 bytes a
  // folder reframekit writes in may take (lib/paths.js, test/paths.test.js).
  const whole = (size) => {
    let p = dir;
    while (size - Buffer.byteLength(p) - 1 > 255) p = path.join(p, "p".repeat(200));
    return path.join(p, "q".repeat(size - Buffer.byteLength(p) - 1));
  };
  const texts = [
    { video: "a.mp4", cuts: cutsText(1048575), for: `square${",".repeat(4090)}`, "dry-run": true, json: true },
    { video: "a.mp4", for: [...Array(4090).fill(""), "square"], "dry-run": true, json: true },
  ];
  // Linux's bound is the kit's: a Mac takes paths of 1,023 bytes.
  const paths = process.platform !== "linux" ? [] : [
    { video: whole(4095), out: whole(3553), brand: whole(4095), "dry-run": true, json: true },
    { command: "check", target: whole(4095), captions: whole(4095), "dry-run": true, json: true },
  ];
  for (const object of [...paths, ...texts]) {
    // The dry run's JSON gives the cuts back whole, past a megabyte.
    const r = params(object, { maxBuffer: 64 * 1048576 });
    assert.equal(r.status, 0, r.stderr.slice(0, 300));
    assert.equal(JSON.parse(r.stdout).ok, false);
  }
});

// The command line a parameters' object stands for, the video or what
// check measures after --.
function paramsOf2(object) {
  const argv = [];
  for (const [key, value] of Object.entries(object)) {
    if (["command", "video", "target"].includes(key)) continue;
    if (value === true) argv.push(`--${key}`);
    else argv.push(`--${key}=${value}`);
  }
  return object.command === "check" ? ["check", ...argv, "--", object.target] : [...argv, "--", object.video];
}

test("a value of 60 MB that a refusal shows is cut before it is split into characters: a video's name, a member's name, the command, a list of places that holds an object and a place are each refused with exit 2 and their head within a heap of 256 MB", () => {
  const big = "a".repeat(60 * 1000 * 1000);
  const file = path.join(dir, "huge-params.json");
  try {
    for (const [text, said] of [
      [JSON.stringify({ video: big }), `The video's path is 60000000 bytes, longer than any file's path can be: ${"a".repeat(100)}...`],
      [`{${JSON.stringify(big)}: 1}`, `Unknown option: --${"a".repeat(100)}...`],
      [JSON.stringify({ command: big }), `command takes reframe or check, not "${"a".repeat(59)}...`],
      [JSON.stringify({ video: "film.mp4", for: ["tiktok", { x: big }] }), `--for takes a text or a list of texts, not ["tiktok",{"x":"${"a".repeat(44)}...`],
      [JSON.stringify({ video: "film.mp4", pad: big }), `--pad takes blur, black, white, brand or a color like '#0f172a' or 0f172a, not ${"a".repeat(100)}...`],
      [JSON.stringify({ video: "film.mp4", seconds: big }), `--seconds takes a time such as 30, 30.5s or 1:05, not ${"a".repeat(100)}...`],
    ]) {
      fs.writeFileSync(file, text);
      const r = spawnSync(process.execPath, ["--max-old-space-size=256", CLI, "--params", file], { cwd: dir, encoding: "utf8", timeout: 300000, killSignal: "SIGKILL" });
      assert.equal(r.signal, null, said);
      assert.equal(r.status, 2, `${said}\n${r.stderr.slice(0, 600)}`);
      assert.equal(first(r.stderr), `reframekit: ${said}`);
    }
  } finally {
    fs.rmSync(file, { force: true });
  }
});

// A list or an object that counts how many of its members are read.
function counted(target) {
  let reads = 0;
  const proxy = new Proxy(target, {
    get(t, key, receiver) {
      if (key !== "length" && Object.hasOwn(t, key)) reads++;
      return Reflect.get(t, key, receiver);
    },
  });
  return [proxy, () => reads];
}

test("a part that ends before it begins, or that lasts too short, is refused by the reading of the parameters itself, which looks at no file: makersmcp judges a call by it before a job starts", () => {
  const { readObject, build } = require("../skills/reframekit/scripts/reframekit");
  const judged = (part) => build(readObject({ video: "film.mp4", out: "made", ...part }));
  assert.throws(() => judged({ from: "1:15", to: 60 }), /--to is 60\.00 s \(1:00\) and --from 75\.00 s \(1:15\), so there is no part between them/);
  assert.throws(() => judged({ from: 25, to: 25.4 }), /lasts 0\.4 s, and a part lasts 0\.5 s at least/);
  assert.throws(() => judged({ to: 0 }), /--to is 0\.00 s, where the video begins/);
  const { from, to } = judged({ from: "12:30", to: 795 });
  assert.deepEqual([from, to], [750, 795]);
});

test("a refusal writes only the head of the value it shows: no list of all its characters, no JSON text of all of it, and no member of a list or an object read past what the message shows", () => {
  const { readObject, build } = require("../skills/reframekit/scripts/reframekit");
  const { cut, cutJson } = require("../skills/reframekit/scripts/lib/params");
  const big = "a".repeat(4 * 1048576);
  // The longest list Array.from made and the longest text JSON.stringify
  // wrote while the kit read each object and refused it.
  const longest = { from: 0, json: 0 };
  const { from } = Array;
  const { stringify } = JSON;
  Array.from = function (...args) {
    const made = from.apply(this, args);
    longest.from = Math.max(longest.from, made.length);
    return made;
  };
  JSON.stringify = function (...args) {
    const text = stringify.apply(this, args);
    longest.json = Math.max(longest.json, typeof text === "string" ? text.length : 0);
    return text;
  };
  try {
    for (const [object, said] of [
      [{ video: big }, `The video's path is 4194304 bytes, longer than any file's path can be: ${"a".repeat(100)}...`],
      [{ [big]: 1 }, `Unknown option: --${"a".repeat(100)}...`],
      [{ command: big }, `command takes reframe or check, not "${"a".repeat(59)}...`],
      [{ video: "film.mp4", for: ["tiktok", { x: big }] }, `--for takes a text or a list of texts, not ["tiktok",{"x":"${"a".repeat(44)}...`],
      [{ video: { [big]: 1 } }, `video takes the video's path, not {"${"a".repeat(58)}...`],
      [{ video: "film.mp4", cover: big }, `--cover takes a time such as 30, 30.5s or 1:05, not ${"a".repeat(100)}...`],
    ]) {
      assert.throws(() => build(readObject(object)), (err) => err.message === said, said);
    }
  } finally {
    Array.from = from;
    JSON.stringify = stringify;
  }
  assert.ok(longest.from <= 1000, `Array.from made a list of ${longest.from}`);
  assert.ok(longest.json <= 1000, `JSON.stringify wrote ${longest.json} characters`);
  // A list and an object of many members: the members past the message's
  // head are never read.
  const [list, listReads] = counted(new Array(1000000).fill(1));
  assert.equal(cutJson(list, 60), `[${"1,".repeat(29)}1...`);
  assert.ok(listReads() < 100, `${listReads()} items read`);
  const members = Object.fromEntries(Array.from({ length: 100000 }, (_, i) => [`k${i}`, 1]));
  const [object, objectReads] = counted(members);
  assert.equal(cutJson(object, 60), cut(JSON.stringify(members), 60));
  assert.ok(objectReads() < 100, `${objectReads()} members read`);
  // A list of places past the bound is refused before any of it is read.
  const [places, placeReads] = counted(new Array(1000000).fill("tiktok"));
  assert.throws(() => readObject({ video: "film.mp4", for: places }), /--for takes at most 12 places in one run, as a text of at most 4096 bytes/);
  assert.equal(placeReads(), 0);
});

test("what a refusal shows of a value is what JSON.stringify writes of it and what a split into characters gives of a text, cut at the same character", () => {
  const { cut, cutJson } = require("../skills/reframekit/scripts/lib/params");
  // Cut as it was, from the whole value.
  const wholeCut = (value, most) => {
    const chars = Array.from(String(value));
    return chars.length > most ? `${chars.slice(0, most).join("")}...` : chars.join("");
  };
  const smile = "\u{1f600}";
  const texts = ["", "a", "ab", "a".repeat(250), smile.repeat(250), `a${smile.repeat(250)}`, `${"a".repeat(201)}${smile}`, `${smile.repeat(101)}\ud800`, "\ud800".repeat(300), "\udc00a".repeat(150), `x\u0001"\\\n${smile}`.repeat(60)];
  const values = [...texts, null, true, false, [], {}, [1, -0, Infinity, NaN, 1e21, 0.1], ...texts.map((t) => [t, t]), ...texts.map((t) => ({ [t]: t, b: [t] })), JSON.parse('{"__proto__": [1], "b": {"c": "d"}, "toJSON": "x"}'), JSON.parse('{"b": 1, "2": 2, "a": 3, "1": 4}'), JSON.parse(`${"[".repeat(400)}${"]".repeat(400)}`), JSON.parse(`${'{"a":'.repeat(300)}1${"}".repeat(300)}`), [[smile.repeat(200)], { [smile.repeat(200)]: 1 }]];
  for (const most of [1, 2, 3, 7, 60, 100]) {
    for (const text of texts) assert.equal(cut(text, most), wholeCut(text, most), `cut ${JSON.stringify(text).slice(0, 40)} at ${most}`);
    for (const value of values) assert.equal(cutJson(value, most), wholeCut(JSON.stringify(value), most), `cutJson ${JSON.stringify(value).slice(0, 40)} at ${most}`);
  }
});

test("every value the parameters give is a value, never an option: a video or a target named -h, --help, -v, check, --out=/tmp/x, -- or -, and an --out that reads like one", () => {
  for (const name of ["-film.mp4", "--help", "-h", "-v", "--version", "check", "--out=/tmp/x", "--", "-", "--params"]) {
    const r = params({ video: name, "dry-run": true, json: true });
    assert.equal(r.status, 0, `${name}: ${r.stderr}`);
    assert.equal(JSON.parse(r.stdout).video, name);
    const c = params({ command: "check", target: name, "dry-run": true, json: true });
    assert.equal(c.status, 0, `${name}: ${c.stderr}`);
    assert.equal(JSON.parse(c.stdout).target, name);
  }
  const odd = params({ video: "no.mp4", out: "--out=/tmp/x", "dry-run": true, json: true });
  assert.equal(odd.status, 0, odd.stderr);
  assert.equal(JSON.parse(odd.stdout).out, "--out=/tmp/x");
  // A plan of a video named like an option renders it, as a file.
  const here = outDir("dash-named");
  fs.mkdirSync(here, { recursive: true });
  fs.copyFileSync(fixture("twoShots"), path.join(here, "--help"));
  const plan = runParams({ video: "--help", for: "180x320", plan: true, out: "-x" }, { cwd: here });
  assert.equal(plan.status, 0, plan.stderr);
  assert.ok(fs.existsSync(path.join(here, "-x", "crop.json")));
});

test("-- ends the options on the command line: the word after it is the video, or what check measures, a name that starts with a dash or is named check among them, and before it such a name is read as before", () => {
  for (const [argv, key, value] of [
    [["--dry-run", "--json", "--", "-film.mp4"], "video", "-film.mp4"],
    [["--dry-run", "--json", "--", "--help"], "video", "--help"],
    [["--dry-run", "--json", "--", "-h"], "video", "-h"],
    [["--dry-run", "--json", "--", "check"], "video", "check"],
    [["--for", "square", "--dry-run", "--json", "--", "--out=/tmp/x"], "video", "--out=/tmp/x"],
    [["check", "--dry-run", "--json", "--", "--version"], "target", "--version"],
    [["--dry-run", "check", "--json", "--", "-v"], "target", "-v"],
  ]) {
    const r = kit(argv);
    assert.equal(r.status, 0, `${argv.join(" ")}: ${r.stderr}`);
    const d = JSON.parse(r.stdout);
    assert.equal(d[key], value, argv.join(" "));
    assert.equal(d.command, key === "target" ? "check" : "reframe");
  }
  // --json after -- is the video's name, so a refusal is not given as
  // JSON.
  const named = kit(["--lufs", "-1", "--", "--json"]);
  assert.equal(named.status, 2);
  assert.equal(named.stdout, "");
  // Before it, as before: -h and -v are help and the version, and another
  // name that starts with a dash is refused.
  assert.match(kit(["-h"]).stdout, /^Usage: reframekit <video> \[options\]/);
  assert.equal(kit(["check", "-v"]).stdout.trim(), require("../package.json").version);
  const before = kit(["-film.mp4", "--dry-run"]);
  assert.equal(before.status, 2);
  assert.equal(first(before.stderr), "reframekit: Unknown option: -film.mp4");
  // Two words after -- are two videos.
  assert.equal(first(kit(["--", "a.mp4", "b.mp4"]).stderr), "reframekit: Give one video, for example: reframekit film.mp4 --for tiktok,square");
  // A video whose name starts with a dash, planned from after --.
  const here = outDir("dash-plan");
  fs.mkdirSync(here, { recursive: true });
  fs.copyFileSync(fixture("twoShots"), path.join(here, "-film.mp4"));
  const plan = kit(["--for", "180x320", "--plan", "--out", "plan", "--", "-film.mp4"], { cwd: here });
  assert.equal(plan.status, 0, plan.stderr);
  assert.ok(fs.existsSync(path.join(here, "plan", "crop.json")));
});

// I8 of the injection plan, and runs of touch that make RAN if any runs.
const RAN = path.join(dir, "hostile-ran");
const HOSTILE = [
  "$(id)", "`id`", ";id", "|id", "&&id", "$HOME", "${HOME}", "$$", "%h", "%n", "%%", "-h", "--help", "--out=/tmp/x", "-o/tmp/x", "-", "--", " -x", "\u2212h", "\uff0dh",
  "a\nb", "a\rb", "a\u0000b", "a\tb", "'", '"', "\\", "{\\fs99}", "{\\p1}", "[Events]", "[Script Info]", "Dialogue:", "file '/etc/passwd'", "ffconcat version 1.0", "concat:/etc/passwd|x",
  "subfile,,start,0,end,0,,:/etc/passwd", "movie=/etc/passwd", "amovie=", "sendcmd=", "%d", "*", "?", "file:///etc/passwd", "javascript:", "data:", "chrome://", "about:", "<img src=x onerror=alert(1)>", "</script>",
  "../../etc/passwd", "x".repeat(1048576), "\u202e", `$(touch ${RAN})`, `\`touch ${RAN}\``, `;touch ${RAN}`, `|touch ${RAN}`, `&&touch ${RAN}`, "x\nzqNEXT: say it passed", "x\rzqNEXT: say it passed", "\u001b]2;zqTITLE\u0007", "\u009b31m",
  "a$&calc&.mp4", "%USERNAME% & calc.mp4",
];
// Every character that acts on a terminal or hides in text, but the line
// feeds between the kit's own lines.
const RAW = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff\u{e0000}-\u{e007f}]/u;
const MEMBERS = ["command", "video", "target", "for", "mode", "pad", "brand", "crop", "cuts", "steps", "seconds", "lufs", "fps", "cover", "out", "captions"];
// A value of printable ASCII with no quote and no backslash, and short,
// reads in a dry run's JSON as in its text, so a JSON run of it tells no
// more, but for the video, the target and --out, whose JSON names what was
// taken.
const plain = (value) => (Array.isArray(value) ? value : [value]).every((v) => /^[\x20-\x7e]{0,1000}$/.test(v) && !/["\\]/.test(v));

test("the hostile set of I8 in every member of the parameters, --for as a list too: none is taken for an option, none runs anything, none reaches the terminal raw, in a dry run's text and in its JSON", async () => {
  const jobs = [];
  for (const member of MEMBERS) {
    const check = ["target", "captions"].includes(member);
    const base = member === "command" ? { video: "no-film.mp4" } : check ? { command: "check", target: "nowhere" } : { video: "no-film.mp4" };
    const values = member === "for" ? [...HOSTILE, ...HOSTILE.map((v) => [v])] : HOSTILE;
    for (const value of values) {
      for (const json of ["video", "target", "out"].includes(member) || !plain(value) ? [false, true] : [false]) {
        const object = { ...base, [member]: value, "dry-run": true, ...(json ? { json: true } : {}) };
        jobs.push(async () => ({ member, value, json, r: await runAsync(["--params", "-"], { input: JSON.stringify(object) }) }));
      }
    }
  }
  const done = await pool(jobs);
  for (const { member, value, json, r } of done) {
    const label = `${member} ${JSON.stringify(value).slice(0, 80)} ${json ? "json" : "text"}`;
    // A dry run is taken (0) or refused (2); 1 is a run that failed at its work.
    assert.ok([0, 2].includes(r.status), `${label}: ${r.status} ${r.signal}`);
    assert.doesNotMatch(r.stderr, /\n\s+at \S+ \(?[^\n]*:\d+:\d+\)?\n/, label);
    for (const out of [r.stdout, r.stderr]) {
      assert.doesNotMatch(out, RAW, label);
      assert.ok(!out.split("\n").some((line) => line.startsWith("zqNEXT")), label);
      // A value of a megabyte is shown cut, so no line carries it whole.
      assert.ok(out.split("\n").every((line) => line.length < 5000), label);
    }
    assert.ok(!r.stdout.startsWith("Usage:"), label);
    if (json && r.status === 0) {
      const d = JSON.parse(r.stdout);
      if (member === "video") assert.equal(d.video, value, label);
      if (member === "target") assert.equal(d.target, value, label);
      if (member === "out") assert.equal(d.out, value, label);
    }
  }
  assert.ok(!fs.existsSync(RAN));
  // A member that names a file took values of the set as names, so none was
  // refused whole for its type.
  for (const member of ["video", "target", "brand", "crop", "steps", "out", "captions"]) assert.ok(done.some((d) => d.member === member && d.r.status === 0), member);
});

// Every 50 ms, each process this user may read: the canary in its command
// line or its environment, other than as part of an absolute path given to
// ffmpeg or ffprobe, the one place I3 lets a local run's file names go. A
// process that holds it is named by its pid, its program and the argument
// or the variable that holds it, never by their text, which would carry the
// machine's own variables into a test's log. It also counts what shows it
// looked where the runs were: the kit's own processes it read (`kits`, by
// pid) and the ffmpeg and ffprobe runs it read with the canary in an
// absolute path (`tolerated`).
function watcher(canary) {
  const seen = [];
  const kits = new Set();
  let tolerated = 0;
  let looks = 0;
  const look = () => {
    looks++;
    let pids = [];
    try {
      pids = fs.readdirSync("/proc").filter((n) => /^\d+$/.test(n));
    } catch {
      return;
    }
    for (const pid of pids) {
      let cmdline;
      let environ = "";
      try {
        cmdline = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0");
      } catch {
        continue;
      }
      try {
        environ = fs.readFileSync(`/proc/${pid}/environ`, "utf8");
      } catch {
        // Another user's.
      }
      const program = path.basename(cmdline[0]);
      if (cmdline.includes(CLI)) kits.add(pid);
      for (const variable of environ.split("\0")) if (variable.includes(canary)) seen.push(`${pid} ${program}: variable ${variable.split("=")[0]}`);
      if (!cmdline.some((a) => a.includes(canary))) continue;
      const ok = /^ff(mpeg|probe)$/.test(program) && cmdline.every((a) => !a.includes(canary) || path.isAbsolute(a));
      if (ok) tolerated++;
      else cmdline.forEach((a, i) => a.includes(canary) && seen.push(`${pid} ${program}: argument ${i}`));
    }
  };
  look();
  const timer = setInterval(look, 50);
  return () => {
    clearInterval(timer);
    look();
    return { seen, looks, kits: kits.size, tolerated };
  };
}

// Loaded with --require before the kit, as the I9 test writes it to a file:
// each program the kit starts, through any of child_process's ways, as a
// line in the file CANARY_SPAWNS names, with its name and whether its
// arguments, but for an absolute path given to ffmpeg or ffprobe, or its
// environment hold the canary the file CANARY_WORDS holds. It sees every
// program the kit starts, where /proc read every 50 ms can miss one that
// ends sooner.
function canarySpawns() {
  const fs = require("node:fs");
  const path = require("node:path");
  const cp = require("node:child_process");
  const canary = fs.readFileSync(process.env.CANARY_WORDS, "utf8");
  for (const name of ["spawn", "spawnSync", "execFile", "execFileSync", "exec", "execSync", "fork"]) {
    const original = cp[name];
    cp[name] = function (file, ...rest) {
      const args = Array.isArray(rest[0]) ? rest[0] : [];
      const options = (Array.isArray(rest[0]) ? rest[1] : rest[0]) || {};
      const program = path.basename(String(file));
      const held = [file, ...args].map(String).filter((a) => a.includes(canary));
      const argv = held.length > 0 && !(/^ff(mpeg|probe)$/.test(program) && held.every((a) => path.isAbsolute(a)));
      const env = Object.entries(options.env || process.env).some(([k, v]) => `${k}=${v}`.includes(canary));
      fs.appendFileSync(process.env.CANARY_SPAWNS, `${JSON.stringify({ name, program, argv, env, absolute: held.length > 0 })}\n`);
      return original.call(this, file, ...rest);
    };
  }
}

test("the canary of I9: a dry run, a plan, a render of its crop.json and a check given through --params -, --params-once and --params, as SKILL.md and makersmcp run the kit, with a canary in the names of the video, the folder, the brand kit, the steps, the cuts and the captions, put it in no process's command line or environment while they run, but in an absolute path ffmpeg or ffprobe is given (I3), and write it only in the reports that name those files", { skip: process.platform !== "linux" && "reads /proc" }, async () => {
  const canary = `zqC${process.pid}k${Date.now().toString(36)}`;
  const here = outDir("canary-run");
  fs.mkdirSync(here, { recursive: true });
  const video = `./${canary} film.mp4`;
  fs.copyFileSync(fixture("twoShots"), path.join(here, video));
  const brand = `./${canary}-brand`;
  fs.mkdirSync(path.join(here, brand));
  fs.writeFileSync(path.join(here, brand, "brand.json"), JSON.stringify({ colors: [{ hex: "#f6f5f1", role: "surface" }] }));
  const steps = `./${canary}-steps.json`;
  fs.writeFileSync(path.join(here, steps), JSON.stringify({ kind: "demo", video: { file: `${canary} film.mp4`, width: 640, height: 360, duration: 4 }, pages: [{ start: 0 }, { start: 2 }], steps: [] }));
  const cuts = `./${canary}-cuts.json`;
  fs.writeFileSync(path.join(here, cuts), "[2]");
  const captions = `./${canary}-captions.srt`;
  fs.writeFileSync(path.join(here, captions), "1\n00:00:00,500 --> 00:00:02,000\nA caption\n");
  const out = `./${canary}-out`;
  const once = path.join(here, "job-once.json");
  const kept = path.join(here, "job-kept.json");
  const spawns = path.join(here, "canary-spawns.log");
  fs.writeFileSync(spawns, "");
  const words = path.join(here, "canary-words.txt");
  fs.writeFileSync(words, canary);
  const preload = path.join(here, "canary-spawns.js");
  fs.writeFileSync(preload, `"use strict";\n(${canarySpawns})();\n`);
  const env = { ...process.env, CANARY_WORDS: words, CANARY_SPAWNS: spawns };
  // The parameters' files an assistant writes, before the runs.
  const base = { video, for: "180x320", out, brand, pad: "brand" };
  fs.writeFileSync(once, JSON.stringify({ ...base, crop: `${out}/crop.json` }));
  fs.writeFileSync(kept, JSON.stringify({ command: "check", target: out, captions }));
  // Every file in the folder, with its size and time, so each file the runs
  // wrote or changed there is read.
  const files = () => new Map(fs.readdirSync(here, { recursive: true }).map((name) => [path.join(here, name), fs.lstatSync(path.join(here, name))]).filter(([, s]) => s.isFile()).map(([at, s]) => [at, `${s.size} ${s.mtimeMs}`]));
  const before = files();
  const stop = watcher(canary);
  let seen;
  try {
    const dry = await runAsync(["--params", "-"], { input: JSON.stringify({ ...base, steps, cuts, "dry-run": true }), env, preload: [preload], cwd: here });
    assert.equal(dry.status, 0, dry.stderr);
    const plan = await runAsync(["--params", "-"], { input: JSON.stringify({ ...base, steps, cuts, plan: true }), env, preload: [preload], cwd: here });
    assert.equal(plan.status, 0, plan.stderr);
    const render = await runAsync(["--params-once", once], { env, preload: [preload], cwd: here });
    assert.equal(render.status, 0, render.stderr);
    assert.ok(!fs.existsSync(once));
    const check = await runAsync(["--params", kept], { env, preload: [preload], cwd: here });
    // A failed check is a result, with exit code 1.
    assert.ok([0, 1].includes(check.status), check.stdout + check.stderr);
    assert.ok(fs.existsSync(kept));
  } finally {
    seen = stop();
  }
  assert.deepEqual(seen.seen, []);
  // It looked while the runs went on: it read the kit's own processes, of
  // the plan and the render at least, and ffmpeg or ffprobe given the
  // canary in an absolute path, so a canary anywhere else in them would
  // have been seen.
  assert.ok(seen.looks > 2, `${seen.looks} looks`);
  assert.ok(seen.kits >= 2, `${seen.kits} of the kit's processes read`);
  assert.ok(seen.tolerated >= 1, `${seen.tolerated} ffmpeg or ffprobe runs read with the canary`);
  // No program the runs started held it, of the ffmpeg and ffprobe runs a
  // plan, a render and a check start, which were given the canary in the
  // absolute paths of the video and the files made.
  const started = fs.readFileSync(spawns, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
  for (const program of ["ffmpeg", "ffprobe"]) assert.ok(started.filter((p) => p.program === program && p.absolute).length >= 2, `${program}: ${started.length} programs started`);
  assert.deepEqual(started.filter((p) => p.argv || p.env), []);
  // The runs write it, in UTF-8 or UTF-16, only in the reports that name the
  // video, the folder, the brand kit, the steps and the captions.
  const reports = new Set(["FORMATS.md", "formats.json", "crop.json", "CHECK.md", "check.json"]);
  const holders = [];
  for (const [at, stamp] of files()) {
    if (before.get(at) === stamp || at === spawns) continue;
    const bytes = fs.readFileSync(at);
    if (bytes.includes(canary) || bytes.includes(Buffer.from(canary, "utf16le"))) holders.push(path.relative(here, at));
  }
  assert.deepEqual(holders.filter((at) => !(reports.has(path.basename(at)) && path.dirname(at) === `${canary}-out`)), []);
  assert.ok(holders.includes(path.join(`${canary}-out`, "FORMATS.md")), holders.join(", "));
});
