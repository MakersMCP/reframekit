"use strict";

// Test videos made by ffmpeg from its own sources (lavfi): colored
// grounds, boxes that move on known paths, tones and clicks. Each is made
// once per test file into a temporary folder, small so the tests run in
// seconds, with its truth (where the boxes are) beside it.

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");
const { spawnSync } = require("node:child_process");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "reframekit-test-"));
process.on("exit", () => fs.rmSync(dir, { recursive: true, force: true }));

const CLI = path.resolve(__dirname, "../skills/reframekit/scripts/reframekit.js");

function ffmpeg(args) {
  const r = spawnSync("ffmpeg", ["-hide_banner", "-v", "error", "-y", ...args], { encoding: "utf8", timeout: 120_000 });
  if (r.status !== 0) throw new Error(`ffmpeg ${args.join(" ")}\n${r.stderr}`);
}

// A box that moves over a ground of one color, as a source of ffmpeg's own.
// drawbox takes a place that goes by the time too, which ffmpeg 9.1 refuses.
const movingBox = ({ on, box, x, y }) => `color=c=${on}[on];color=c=${box}:r=10[box];[on][box]overlay=x='${x}':y='${y}':shortest=1`;

// Whether the disk the tests write to tells capitals from small letters in a
// name: a Mac's and Windows' own does not.
const keepsCase = (() => {
  const at = path.join(dir, "letters");
  fs.writeFileSync(at, "");
  const kept = !fs.existsSync(path.join(dir, "LETTERS"));
  fs.unlinkSync(at);
  return kept;
})();

const ENCODE = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p"];
const SOUND = ["-c:a", "aac", "-b:a", "128k"];

// Two shots of 2 s each, 640x360 at 30 fps. In the first a 60 px white box
// crosses from x 40 to x 520 (240 px a second); in the second a 50 px
// yellow box at x 500 moves down. A 440 Hz tone at about -20 dBFS.
const TWO_SHOTS = {
  box: (t) => (t < 2 ? { x: 40 + 240 * t, y: 150, w: 60, h: 60 } : { x: 500, y: 60 + 60 * (t - 2), w: 50, h: 50 }),
  cut: 2,
};

const MAKERS = {
  twoShots(file) {
    ffmpeg([
      "-f", "lavfi", "-i", "color=c=0x202830:s=640x360:r=30:d=2",
      "-f", "lavfi", "-i", "color=c=white:s=60x60:r=30:d=2",
      "-f", "lavfi", "-i", "color=c=0x305070:s=640x360:r=30:d=2",
      "-f", "lavfi", "-i", "color=c=0xffcc00:s=50x50:r=30:d=2",
      "-f", "lavfi", "-i", "sine=f=440:r=48000:d=4,volume=0.14",
      "-filter_complex", "[0][1]overlay=x='40+240*t':y=150[s1];[2][3]overlay=x=500:y='60+60*t'[s2];[s1][s2]concat=n=2:v=1:a=0[v];[4]aformat=channel_layouts=stereo[a]",
      "-map", "[v]", "-map", "[a]", ...ENCODE, ...SOUND, "-shortest", file,
    ]);
  },
  // A still slide: eight boxes across 70% of the width, nothing moving.
  wideStill(file) {
    const boxes = Array.from({ length: 8 }, (_, i) => `drawbox=x=${100 + i * 56}:y=150:w=40:h=60:color=white:t=fill`).join(",");
    ffmpeg(["-f", "lavfi", "-i", `color=c=0x202830:s=640x360:r=30:d=2,${boxes}`, "-f", "lavfi", "-i", "sine=f=330:r=48000:d=2", ...ENCODE, ...SOUND, "-shortest", file]);
  },
  // Two boxes bobbing at the far left and the far right.
  twoSubjects(file) {
    ffmpeg([
      "-f", "lavfi", "-i", "color=c=0x202830:s=640x360:r=30:d=3",
      "-f", "lavfi", "-i", "color=c=white:s=50x50:r=30:d=3",
      "-f", "lavfi", "-i", "color=c=white:s=50x50:r=30:d=3",
      "-filter_complex", "[0][1]overlay=x=40:y='150+80*sin(2*PI*t)'[a];[a][2]overlay=x=550:y='150-80*sin(2*PI*t)'[v]",
      "-map", "[v]", ...ENCODE, file,
    ]);
  },
  // A camera that pans across a busy picture.
  pan(file) {
    ffmpeg(["-f", "lavfi", "-i", "color=c=gray:s=1600x360:r=30:d=3,format=gray,geq=lum='128+60*sin(X/9)*cos(Y/7)+50*sin((X+2*Y)/23)',format=yuv420p", "-vf", "crop=640:360:'t*300':0", ...ENCODE, file]);
  },
  // Grain that changes every frame: costly to encode, for file limits.
  noisy(file) {
    ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=640x360:r=30:d=3,noise=alls=40:allf=t+u", ...ENCODE, file]);
  },
  // Twelve seconds in four shots, cut at 3, 6 and 9 s, with a click at 1 s
  // and a white flash on the frame at 1 s, for trims and sync.
  fourShots(file) {
    const colors = ["0x802020", "0x20a040", "0x2040c0", "0xc0c020"];
    const inputs = colors.flatMap((c) => ["-f", "lavfi", "-i", `color=c=${c}:s=320x180:r=30:d=3`]);
    ffmpeg([
      ...inputs,
      "-f", "lavfi", "-i", "aevalsrc='0.1*sin(2*PI*330*t)+if(between(t,1.0,1.002),0.8,0)':s=48000:d=12",
      "-filter_complex", "[0][1][2][3]concat=n=4:v=1:a=0,format=yuv420p,geq=lum='if(between(T,0.99,1.02),235,lum(X,Y))':cb='cb(X,Y)':cr='cr(X,Y)'[v];[4]aformat=channel_layouts=stereo[a]",
      "-map", "[v]", "-map", "[a]", ...ENCODE, ...SOUND, file,
    ]);
  },
};

const made = new Map();

// Makes the named video (once) and returns its path.
function fixture(name, extra = null) {
  const key = extra ? `${name}-${extra.name}` : name;
  if (made.has(key)) return made.get(key);
  const file = path.join(dir, `${key}.${extra && extra.ext ? extra.ext : "mp4"}`);
  if (extra && extra.make) extra.make(file);
  else MAKERS[name](file);
  made.set(key, file);
  return file;
}

function probe(file) {
  const r = spawnSync("ffprobe", ["-v", "error", "-show_format", "-show_streams", "-of", "json", file], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr);
  const info = JSON.parse(r.stdout);
  const v = info.streams.find((s) => s.codec_type === "video");
  const a = info.streams.find((s) => s.codec_type === "audio");
  const rate = (t) => {
    const [x, y] = String(t).split("/").map(Number);
    return y ? x / y : x;
  };
  return {
    duration: Number(info.format.duration),
    video: v && { width: v.width, height: v.height, fps: rate(v.avg_frame_rate), baseFps: rate(v.r_frame_rate), codec: v.codec_name, pixFmt: v.pix_fmt, sideData: v.side_data_list || [], color: [v.color_range, v.color_space, v.color_transfer, v.color_primaries].join(" ") },
    audio: a && { codec: a.codec_name, sampleRate: Number(a.sample_rate), channels: a.channels },
  };
}

// Integrated loudness and true peak, from ffmpeg's ebur128 meter, its
// frame lines at the verbose level (ffmpeg 4.4 has no quiet level for
// framelog).
function loudness(file) {
  const r = spawnSync("ffmpeg", ["-hide_banner", "-nostats", "-loglevel", "info", "-i", file, "-vn", "-af", "ebur128=peak=true:framelog=verbose", "-f", "null", "-"], { encoding: "utf8" });
  const tail = r.stderr.slice(r.stderr.lastIndexOf("Integrated loudness:"));
  const read = (label) => {
    const m = new RegExp(`${label}:\\s*(-?inf|-?[\\d.]+)`).exec(tail);
    return m ? (/inf/.test(m[1]) ? -Infinity : Number(m[1])) : null;
  };
  return { integrated: read("I"), truePeak: read("Peak") };
}

// A frame at t as RGB: { width, height, at(x, y) => [r, g, b] }.
function frameAt(file, t) {
  const info = probe(file);
  const { width, height } = info.video;
  const r = spawnSync("ffmpeg", ["-v", "error", "-ss", String(t), "-i", file, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { maxBuffer: width * height * 3 + 1024 });
  const px = r.stdout;
  return { width, height, at: (x, y) => [px[(y * width + x) * 3], px[(y * width + x) * 3 + 1], px[(y * width + x) * 3 + 2]], count: (test) => {
    let n = 0;
    for (let i = 0; i < width * height; i++) if (test(px[i * 3], px[i * 3 + 1], px[i * 3 + 2])) n++;
    return n;
  } };
}

// Puts a box into the description of an MP4's picture, one a phone writes and this
// ffmpeg does not. The index stands last, so no place in it moves.
function describePicture(file, box) {
  const bytes = fs.readFileSync(file);
  const inside = [];
  let [from, to] = [0, bytes.length];
  for (const name of ["moov", "trak", "mdia", "minf", "stbl", "stsd", "avc1"]) {
    let at = from;
    while (at < to && bytes.toString("latin1", at + 4, at + 8) !== name) at += bytes.readUInt32BE(at);
    if (at >= to) throw new Error(`${name} is not in ${file}`);
    inside.push(at);
    [from, to] = [at + (name === "stsd" ? 16 : 8), at + bytes.readUInt32BE(at)];
  }
  for (const at of inside) bytes.writeUInt32BE(bytes.readUInt32BE(at) + box.length, at);
  fs.writeFileSync(file, Buffer.concat([bytes.subarray(0, to), box, bytes.subarray(to)]));
}

// Whether this ffmpeg takes an option, such as -fps_mode, which ffmpeg
// 4.4 does not have.
const known = new Map();
function knows(option) {
  if (!known.has(option)) {
    const r = spawnSync("ffmpeg", ["-hide_banner", "-h", "full"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    known.set(option, new RegExp(`^\\s*${option}\\b`, "m").test(r.stdout || ""));
  }
  return known.get(option);
}

function cli(args, options = {}) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8", timeout: 600_000, ...options });
}

// The options that take the word after them, and the switches, as the
// kit's table has them.
const VALUED = new Set(["--for", "--mode", "--pad", "--brand", "--crop", "--cuts", "--steps", "--close", "--steady", "--look", "--from", "--to", "--seconds", "--lufs", "--fps", "--cover", "--out", "--captions", "--mb", "--resolution", "--area", "--waits", "--skip"]);
const SWITCHES = new Set(["--plan", "--json", "--dry-run", "--no-trim"]);

// The parameters a command line gives, as the one JSON object --params
// takes: check as the command where it is the first word that is no
// option, the video or what check measures, each option by its flag's name
// without the dashes, a switch as true, and an option with no value as "",
// which the kit refuses in the same words.
function paramsOf(args) {
  const p = {};
  const rest = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    const eq = a.indexOf("=");
    if (a === "--") {
      rest.push(...args.slice(i + 1));
      break;
    } else if (a === "-h" || a === "--help") p.help = true;
    else if (a === "-v" || a === "--version") p.version = true;
    else if (SWITCHES.has(a)) p[a.slice(2)] = true;
    else if (a.startsWith("--") && eq > 0) p[a.slice(2, eq)] = a.slice(eq + 1);
    else if (VALUED.has(a)) p[a.slice(2)] = args[++i] === undefined ? "" : args[i];
    else if (a.startsWith("--")) p[a.slice(2)] = true;
    else rest.push(a);
  }
  if (rest[0] === "check") {
    p.command = "check";
    if (rest.length > 1) p.target = rest[1];
  } else if (rest.length) p.video = rest[0];
  return p;
}

// A run made with the parameters on stdin, as makersmcp starts the kit.
function runParams(params, options = {}) {
  return spawnSync(process.execPath, [CLI, "--params", "-"], { encoding: "utf8", timeout: 600_000, ...options, input: typeof params === "string" ? params : JSON.stringify(params) });
}

function outDir(name) {
  return path.join(dir, name);
}

// A video whose pictures carry words of their own: `n` pictures of a light
// square on a gradient, 25 a second, the square moving unless `still`, and
// the words `texts` gives for a picture's number, in the tEXt chunk of a
// PNG or, with `jpeg`, in the EXIF description of a JPEG. With `sound`, a
// tone of so many seconds under them.
function wordedVideo(file, { n, texts = {}, still = false, jpeg = false, sound = 0 }) {
  const [w, h] = [320, 180];
  const chunk = (kind, data) => {
    const body = Buffer.concat([Buffer.from(kind, "latin1"), data]);
    const ends = Buffer.alloc(8);
    ends.writeUInt32BE(data.length, 0);
    ends.writeUInt32BE(zlib.crc32(body) >>> 0, 4);
    return Buffer.concat([ends.subarray(0, 4), body, ends.subarray(4)]);
  };
  const head = Buffer.from([0, 0, w >> 8, w & 255, 0, 0, h >> 8, h & 255, 8, 2, 0, 0, 0]);
  const picture = (i) => {
    const raw = Buffer.alloc((w * 3 + 1) * h);
    const left = 20 + ((still ? 0 : i) * 3) % (w - 60);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const on = x >= left && x < left + 40 && y >= 60 && y < 100;
        raw.set(on ? [240, 230, 210] : [40 + Math.floor((x * 150) / w), 60 + Math.floor((y * 120) / h), 120], y * (w * 3 + 1) + 1 + x * 3);
      }
    }
    return chunk("IDAT", zlib.deflateSync(raw));
  };
  const first = still ? picture(0) : null;
  const pngs = Array.from({ length: n }, (_, i) => Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head),
    ...(texts[i] && !jpeg ? [chunk("tEXt", Buffer.from(`Description\0${texts[i]}`, "latin1"))] : []),
    first || picture(i), chunk("IEND", Buffer.alloc(0)),
  ]));
  let pictures = `${file}.pictures`;
  fs.writeFileSync(pictures, Buffer.concat(pngs));
  if (jpeg) {
    ffmpeg(["-f", "image2pipe", "-framerate", "25", "-c:v", "png", "-i", pictures, "-c:v", "mjpeg", "-pix_fmt", "yuvj420p", "-q:v", "4", "-f", "mjpeg", `${file}.plain`]);
    const plain = fs.readFileSync(`${file}.plain`);
    const starts = [];
    const start = Buffer.from([0xff, 0xd8, 0xff]);
    for (let at = plain.indexOf(start); at >= 0; at = plain.indexOf(start, at + 3)) starts.push(at);
    const described = (text) => {
      const words = Buffer.from(`${text}\0`, "latin1");
      const entry = Buffer.from([0x49, 0x49, 42, 0, 8, 0, 0, 0, 1, 0, 0x0e, 1, 2, 0, 0, 0, 0, 0, 26, 0, 0, 0, 0, 0, 0, 0]);
      entry.writeUInt32LE(words.length, 14);
      const body = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), entry, words]);
      return Buffer.concat([Buffer.from([0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 255]), body]);
    };
    fs.writeFileSync(pictures, Buffer.concat(starts.map((from, i) => {
      const one = plain.subarray(from, starts[i + 1] ?? plain.length);
      return texts[i] ? Buffer.concat([one.subarray(0, 2), described(texts[i]), one.subarray(2)]) : one;
    })));
  }
  const tone = sound ? ["-f", "lavfi", "-i", `sine=f=330:r=48000:d=${sound}`, "-map", "0:v", "-map", "1:a", "-c:a", "aac"] : [];
  ffmpeg(["-f", "image2pipe", "-framerate", "25", "-c:v", jpeg ? "mjpeg" : "png", "-i", pictures, ...tone, "-c:v", "copy", file]);
  return file;
}

// A video of `n` pictures painted here: `paint(i, y, u, v)` fills picture i's
// three planes (yuv420p, the colors at half the size both ways), which come
// in gray. `rate` is the pictures a second as ffmpeg takes it ("30000/1001"),
// `input` and `output` are more of its options, before the pictures and
// after them. Near lossless, so that a value painted is the value read.
function paintedVideo(file, { width = 320, height = 180, rate = "30", n, paint, input = [], output = [] }) {
  const size = width * height;
  const all = Buffer.alloc(((size * 3) / 2) * n, 128);
  for (let i = 0; i < n; i++) {
    const at = i * ((size * 3) / 2);
    paint(i, all.subarray(at, at + size), all.subarray(at + size, at + (size * 5) / 4), all.subarray(at + (size * 5) / 4, at + (size * 3) / 2));
  }
  // Said to be BT.709, so that the files hold the values painted here.
  const said = output.includes("-c:v") ? [] : ["-x264-params", "colorprim=bt709:transfer=bt709:colormatrix=bt709"];
  const args = ["-hide_banner", "-v", "error", "-y", ...input, "-f", "rawvideo", "-pix_fmt", "yuv420p", "-s", `${width}x${height}`, "-framerate", rate, "-i", "pipe:0", "-c:v", "libx264", "-preset", "veryfast", "-qp", "2", "-g", "30", "-pix_fmt", "yuv420p", ...said, ...output, file];
  const r = spawnSync("ffmpeg", args, { input: all, timeout: 120_000, maxBuffer: 1 << 26 });
  if (r.status !== 0) throw new Error(`ffmpeg ${args.join(" ")}\n${r.stderr}`);
  return file;
}

// A recording ffmpeg left the repeated frames out of: frame i of 25 a second for i
// up to 49, then those of 4 and 7 s, stored out of their order, so that the file
// states 2.08 s for its picture. `sound` is the length of a sound beside it.
const goesOn = (file, sound = 0) =>
  paintedVideo(file, {
    rate: "25",
    n: 176,
    paint: numbered,
    input: sound ? ["-f", "lavfi", "-i", `sine=f=330:r=48000:d=${sound}`] : [],
    output: [...(sound ? ["-map", "1:v", "-map", "0:a", "-c:a", "aac"] : []), "-bf", "3", "-vf", "select='lt(n,50)+eq(n,100)+eq(n,175)'", ...(knows("-fps_mode") ? ["-fps_mode", "vfr"] : ["-vsync", "vfr"])],
  });

// A video as a browser records a screen, a frame for each millisecond in `at`:
// nothing in the file says how long one is shown, neither its last nor any
// other (Matroska's DefaultDuration, made an element that says nothing), nor
// how long the video is (-live), unless both are `stated`. With `length` it
// says how long it is alone: as many seconds, as a browser or a web app writes
// them, whose files do not name ffmpeg, or with true what ffmpeg writes, the
// second its longest track ends at, counted from 0. `sound` is the length
// of its sound in seconds, 0 for none, which begins with the first frame, and
// `second` that of another sound track. The number of each frame is in the
// picture unless `paint` paints another one.
function recording(file, { at, sound = 0, second = 0, stated = false, length = 0, paint = numbered, width = 320, height = 180 }) {
  const webm = file.endsWith(".webm");
  const coded = webm ? ["-c:v", "libvpx", "-deadline", "realtime", "-cpu-used", "8", "-b:v", "2M", "-c:a", "libopus"] : ["-bf", "0", "-c:a", "pcm_s16le"];
  const times = at.map((ms, i) => `eq(N,${i})*${ms}`);
  // The filter takes a hundred numbers in a sum, and not many more.
  const sums = Array.from({ length: Math.ceil(times.length / 20) }, (_, i) => `(${times.slice(i * 20, i * 20 + 20).join("+")})`);
  const sounds = [sound, second].filter(Boolean);
  const maps = [`${sounds.length}:v`, ...sounds.map((_, i) => `${i}:a`)].flatMap((map) => ["-map", map]);
  paintedVideo(file, {
    width,
    height,
    n: at.length,
    paint: (i, y, u, v) => paint(i, y, u, v),
    input: sounds.flatMap((d) => ["-f", "lavfi", "-i", `sine=f=330:r=48000:d=${d}`]),
    output: [...(sounds.length ? maps : []), ...coded, "-vf", `settb=1/1000,setpts='${sums.join("+")}'`, ...(at[0] ? ["-af", `asetpts=PTS+${at[0] / 1000}/TB`] : []), "-enc_time_base:v", "1:1000", ...(knows("-fps_mode") ? ["-fps_mode", "passthrough"] : ["-vsync", "0"]), ...(stated || length ? [] : ["-live", "1"])],
  });
  if (stated) return file;
  const bytes = fs.readFileSync(file);
  const lasts = bytes.indexOf(Buffer.from([0x23, 0xe3, 0x83]));
  if (!(lasts > 0 && lasts < 4000)) throw new Error(`${file} does not say how long a frame is shown`);
  const wide = bytes[lasts + 3] & 0x7f;
  bytes.fill(0, lasts, lasts + 4 + wide);
  bytes.writeUInt16BE(0xec80 | (wide + 2), lasts);
  if (length > 0 && length !== true) {
    const long = bytes.indexOf(Buffer.from([0x44, 0x89, 0x88]));
    if (!(long > 0 && long < lasts)) throw new Error(`${file} does not say how long it is`);
    bytes.writeDoubleBE(length * 1000, long + 3);
    for (const word of ["DURATION", "Lavf"]) for (let i = bytes.indexOf(word); i >= 0; i = bytes.indexOf(word)) bytes.write("X", i);
  }
  fs.writeFileSync(file, bytes);
  return file;
}

// A frame's number as sixteen bars, light or dark, and the numbers of all the
// frames of a file that shows the whole of a picture of 320x180.
const numbered = (i, y) => {
  for (let r = 0; r < 180; r++) for (let b = 0; b < 16; b++) y.fill((i >> b) & 1 ? 200 : 40, r * 320 + b * 20, r * 320 + b * 20 + 20);
};
function numbersOf(file) {
  const r = spawnSync("ffmpeg", ["-v", "error", "-i", file, "-map", "0:v:0", "-vf", "scale=320:180:flags=area,format=gray", knows("-fps_mode") ? "-fps_mode" : "-vsync", "passthrough", "-f", "rawvideo", "-"], { maxBuffer: 1 << 28 });
  if (r.status !== 0) throw new Error(String(r.stderr));
  const size = 320 * 180;
  return Array.from({ length: r.stdout.length / size }, (_, k) => Array.from({ length: 16 }, (_, b) => (r.stdout[k * size + 90 * 320 + b * 20 + 10] > 120 ? 2 ** b : 0)).reduce((x, y) => x + y));
}

// An H.264 of `n` frames whose two fields are pictures of their own, as some
// camcorders and broadcasts have them and no encoder of ffmpeg's writes: a bar
// that goes four pixels a field, its samples stored as they are.
function fieldByField(name, n) {
  const [width, height] = [160, 96];
  const bits = () => {
    const bytes = [];
    let last = 0;
    let k = 0;
    const u = (v, l) => {
      for (let i = l - 1; i >= 0; i--) {
        last = (last << 1) | ((v >> i) & 1);
        if (++k < 8) continue;
        bytes.push(last);
        last = k = 0;
      }
    };
    const ue = (v) => u(v + 1, 2 * (32 - Math.clz32(v + 1)) - 1);
    const align = () => {
      while (k) u(0, 1);
    };
    const end = () => {
      u(1, 1);
      align();
      return bytes;
    };
    return { bytes, u, ue, align, end };
  };
  const unit = (head, bytes) => {
    const out = [0, 0, 0, 1, head];
    let zeros = 0;
    for (const x of bytes) {
      if (zeros >= 2 && x <= 3) {
        out.push(3);
        zeros = 0;
      }
      out.push(x);
      zeros = x ? 0 : zeros + 1;
    }
    return Buffer.from(out);
  };
  const set = (...fields) => {
    const b = bits();
    for (const [v, l] of fields) {
      if (l) b.u(v, l);
      else b.ue(v);
    }
    return b.end();
  };
  // The stream's own values, then the picture's: main profile, frames that may
  // be two fields, one slice a field.
  const sps = unit(0x67, set([77, 8], [0, 8], [30, 8], [0], [0], [0], [4], [1], [0, 1], [width / 16 - 1], [height / 32 - 1], [0, 1], [0, 1], [1, 1], [0, 1], [0, 1]));
  const pps = unit(0x68, set([0], [0], [0, 1], [0, 1], [0], [0], [0], [0, 1], [0, 2], [0], [0], [0], [1, 1], [0, 1], [0, 1]));
  const out = [];
  for (let i = 0; i < 2 * n; i++) {
    const [frame, field] = [i >> 1, i % 2];
    const first = i % 50 === 0;
    if (first) out.push(sps, pps);
    const b = bits();
    b.ue(0);
    b.ue(7);
    b.ue(0);
    b.u((frame % 25) % 16, 4);
    b.u(1, 1);
    b.u(field, 1);
    if (first) b.ue((i / 50) % 2);
    b.u((i % 50) & 255, 8);
    b.u(0, first ? 2 : 1);
    b.ue(0);
    b.ue(1);
    const bar = 4 * (i % 25) + 20;
    for (let m = 0; m < (width * height) / 512; m++) {
      b.ue(25);
      b.align();
      const left = (m % (width / 16)) * 16 - bar;
      for (let y = 0; y < 16; y++) for (let x = left; x < left + 16; x++) b.bytes.push(x >= 0 && x < 20 ? 220 : 60);
      for (let c = 0; c < 128; c++) b.bytes.push(128);
    }
    out.push(unit(first ? 0x65 : 0x61, b.end()));
  }
  const file = path.join(dir, name);
  fs.writeFileSync(file, Buffer.concat(out));
  return file;
}

// Every frame of one file's picture as the kit's own filter graph makes it,
// not encoded: the windows of `shots` for the shape `key`, cut from the
// video for `place`. at(k, x, y) is frame k's [Y, U, V] there, and luma(k)
// its whole Y plane.
async function windowFrames(file, { shots, key = "9:16", place = "180x320", pad = { kind: "color", hex: "#ff00ff" }, seconds = null, picture = null, mode = "follow" }) {
  const lib = path.join(__dirname, "../skills/reframekit/scripts/lib");
  const { probe: kitProbe, openVideo, frameTimes } = require(path.join(lib, "ffmpeg"));
  const { jobsFor, outputRate, rateValue, videoGraph } = require(path.join(lib, "render"));
  const { parsePlaces } = require(path.join(lib, "places"));
  const info = kitProbe(file);
  const work = fs.mkdtempSync(path.join(dir, "graph-"));
  const { displayWidth: w, displayHeight: h } = info.video;
  const ctx = { info, picture: picture || { x: 0, y: 0, w, h }, shots, mode, pad, seconds, trim: true, lufs: -14, fps: outputRate(info.video), cover: 1, work, log: () => {}, version: "test", times: await frameTimes(info) };
  const [job] = jobsFor([parsePlaces(place)[0]], ctx);
  const { graph, commands } = videoGraph(job, ctx);
  for (const [name, text] of Object.entries(commands || {})) fs.writeFileSync(path.join(work, name), text);
  const r = spawnSync("ffmpeg", ["-hide_banner", "-v", "error", "-nostdin", ...openVideo(info), "-filter_complex", graph, "-map", "[v]", "-f", "rawvideo", "-pix_fmt", "yuv420p", "pipe:1"], { cwd: work, maxBuffer: 1 << 30 });
  if (r.status !== 0) throw new Error(`${graph}\n${r.stderr}`);
  const [W, H] = [job.width, job.height];
  const size = (W * H * 3) / 2;
  const luma = (k) => r.stdout.subarray(k * size, k * size + W * H);
  const at = (k, x, y) => {
    const own = r.stdout.subarray(k * size, (k + 1) * size);
    const c = (y >> 1) * (W >> 1) + (x >> 1);
    return [own[y * W + x], own[W * H + c], own[(W * H * 5) / 4 + c]];
  };
  return { info, job, graph, commands, rate: rateValue(ctx.fps), times: ctx.times, count: r.stdout.length / size, width: W, height: H, at, luma };
}

// What a shell script that stands in for ffprobe or ffmpeg was started
// with, for it to match: its arguments, and the file the run passes it as
// its descriptor 3, as it passes one that a folder's formats.json names
// (lib/media.js hold()), where the system tells which that is.
const GIVEN = "$* $(readlink /proc/$$/fd/3 2>/dev/null)";

// A recording of a phone's screen in the phone's shape: `seconds` at 60 frames a
// second with no sound, a new screen at each of `cuts`, and a box that moves.
function phone(file, { seconds, cuts = [], width = 292, height = 632, rate = 60, sound = "" }) {
  const at = [0, ...cuts, seconds];
  const colors = ["0x203050", "0xe0e4ec", "0x30604a", "0xd8c8a0"];
  const inputs = at.slice(1).flatMap((end, i) => ["-f", "lavfi", "-i", `color=c=${colors[i % 4]}:s=${width}x${height}:r=${rate}:d=${end - at[i]}`]);
  const count = at.length - 1;
  const joined = `${Array.from({ length: count }, (_, i) => `[${i}]`).join("")}concat=n=${count}:v=1:a=0[g];color=c=0xff8000:s=40x40:r=${rate}:d=${seconds}[b];[g][b]overlay=x='20+${width - 80}*abs(mod(t,4)/2-1)':y=${height / 2}[v]`;
  ffmpeg([...inputs, ...(sound ? ["-f", "lavfi", "-i", `${sound}:d=${seconds}`] : []), "-filter_complex", joined, "-map", "[v]", ...(sound ? ["-map", `${count}:a`, ...SOUND] : []), ...ENCODE, file]);
  return file;
}

// What is in a file: each stream's kind, its packets and how long it lasts.
const inFile = (file) => JSON.parse(spawnSync("ffprobe", ["-v", "error", "-count_packets", "-show_entries", "stream=codec_type,nb_read_packets,duration", "-of", "json", file], { encoding: "utf8" }).stdout).streams.map((s) => ({ kind: s.codec_type, packets: Number(s.nb_read_packets) || 0, seconds: Number(s.duration) || 0 }));

module.exports = { dir, CLI, ffmpeg, knows, phone, inFile, movingBox, keepsCase, fixture, wordedVideo, paintedVideo, recording, goesOn, numbered, numbersOf, fieldByField, windowFrames, probe, loudness, describePicture, frameAt, cli, outDir, GIVEN, knows, paramsOf, runParams, TWO_SHOTS, ENCODE, SOUND };
