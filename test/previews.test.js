"use strict";

// The App Store's previews out of recordings that do not fit them as they come:
// frames left out evenly wherever a part begins, a length a frame short of the
// least, sound that begins late or whose packets say they are no key ones, a
// phone's screen between black bars or another device's altogether, and what a
// run says of each.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { ffmpeg, knows, dir, runParams, outDir, phone, inFile, probe, paintedVideo, numbered, numbersOf, ENCODE, SOUND } = require("./helpers");
const { placeFor, sized, othersPreview } = require("../skills/reframekit/scripts/lib/places");

const planned = (video, places, more = {}) => {
  const made = runParams({ video, for: places, plan: true, json: true, out: outDir(`${path.basename(video).replace(/\W/g, "-")}-${places.replace(/\W/g, "-")}-${Object.keys(more).join("-") || "plan"}`), ...more });
  assert.equal(made.status, 0, made.stderr);
  return JSON.parse(made.stdout);
};
const rendered = (video, places, more = {}) => {
  const out = outDir(`${path.basename(video).replace(/\W/g, "-")}-${places.replace(/\W/g, "-")}-${Object.keys(more).join("-") || "all"}-files`);
  const made = runParams({ video, for: places, json: true, out, ...more });
  assert.equal(made.status, 0, made.stderr);
  return { out, text: () => fs.readFileSync(path.join(out, "FORMATS.md"), "utf8"), ...JSON.parse(made.stdout) };
};

test("a preview has every second frame of a recording at twice its rate, and every fourth of one at four times, wherever a part of it begins", () => {
  for (const [rate, fps, n, per] of [["60", 60, 150, 2], ["60000/1001", 59.94, 150, 2], ["48", 48, 120, 2], ["120", 120, 250, 4]]) {
    const film = paintedVideo(path.join(dir, `every-${fps}.mp4`), { rate, n, paint: numbered });
    for (const part of [{ to: 2 }, { from: 0.5, to: 1.9 }, { from: 0.5 }]) {
      const { out } = rendered(film, "appstore-mac", { mode: "pad", ...part });
      const shown = numbersOf(path.join(out, "appstore-mac.mp4"));
      const what = `${rate} fps, ${JSON.stringify(part)}: ${shown.slice(0, 12).join(" ")}`;
      assert.deepEqual(shown, shown.map((_, i) => shown[0] + per * i), what);
      // It begins with the frame on show there, one that comes within a millisecond
      // of it included.
      assert.equal(shown[0], Math.floor(((part.from || 0) + 0.001) * fps), what);
    }
  }
});

test("a preview asked for or recorded a frame short of 15 seconds has them, and one that is shorter fails its length, with what it needs", () => {
  // 15 s are 449.55 frames of 29.97 a second: the file has 450 of them.
  const film = phone(path.join(dir, "ntsc.mp4"), { seconds: 17, rate: "60000/1001" });
  const [asked] = rendered(film, "appstore-iphone", { seconds: 15 }).files;
  assert.deepEqual([asked.pass, asked.seconds, asked.trimmed.end], [true, 15.015, 15.015]);
  // An editor's cut to 15 s at 59.94 frames a second is 899 of them, 14.998 s.
  const cut = paintedVideo(path.join(dir, "hair.mp4"), { rate: "60000/1001", n: 899, paint: numbered });
  const { out, files, notes } = rendered(cut, "appstore-mac,320x180", { mode: "pad" });
  assert.deepEqual(files.map((file) => [file.pass, file.seconds]), [[true, 15.015], [true, 14.998]]);
  const shown = numbersOf(path.join(out, "appstore-mac.mp4"));
  assert.deepEqual([shown.length, shown[0], shown[448], shown[449]], [450, 0, 896, 898]);
  assert.ok(!notes.some((note) => /at least/.test(note)), notes.join("\n"));
  // A second short is a second short.
  const brief = phone(path.join(dir, "fourteen.mp4"), { seconds: 14, rate: 10 });
  const said = "The video lasts 14.00 s and App Store (iPhone) takes 15 s at least, so appstore-iphone.mp4 fails its length: it needs a longer video.";
  assert.ok(planned(brief, "appstore-iphone").notes.includes(said));
  const short = rendered(brief, "appstore-iphone");
  assert.ok(short.notes.includes(said), short.notes.join("\n"));
  assert.equal(short.files[0].pass, false);
  // Of a longer video the part can be longer, and --seconds is what was asked.
  const { notes: ofPart } = planned(film, "appstore-iphone,appstore-ipad,etsy", { from: 2, to: 8 });
  assert.ok(ofPart.includes("The part lasts 6.00 s and App Store (iPhone) and App Store (iPad) take 15 s at least, so appstore-iphone.mp4 and appstore-ipad.mp4 fail their length: give a longer part."), ofPart.join("\n"));
  const { notes: ofSeconds } = planned(film, "appstore-iphone", { seconds: 12 });
  assert.ok(ofSeconds.includes("--seconds asked for 12 s and App Store (iPhone) takes 15 s at least, so appstore-iphone.mp4 fails its length: ask for more."), ofSeconds.join("\n"));
});

test("a file that ends before the video's sound begins is silent and says so, beside others that have the sound", () => {
  // The sound comes 3.5 s after the picture, as a take whose microphone was
  // opened late has it, and a file of 3 s holds none of it.
  for (const name of ["late.mp4", "late.mkv"]) {
    const film = path.join(dir, name);
    ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=292x632:r=10:d=6", "-itsoffset", "3.5", "-f", "lavfi", "-i", "sine=f=330:r=48000:d=2.5", "-map", "0:v", "-map", "1:a", ...ENCODE, ...SOUND, film]);
    const { out, files, notes, text } = rendered(film, "180x390", { seconds: 3 });
    assert.deepEqual([files[0].lufs, files[0].pass], [null, true], name);
    assert.ok(text().includes("\nNothing is heard in the video before the files end, so they are silent. The files carry it as AAC at 48 kHz.\n"), text());
    const [picture, sound] = inFile(path.join(out, "180x390.mp4"));
    assert.ok(sound.kind === "audio" && Math.abs(sound.seconds - picture.seconds) < 0.05, name);
    assert.ok(notes.includes("Nothing is heard in the video before 180x390.mp4 ends, at 3.00 s, so it is silent. If sound comes later, --from and --to take a part that has it."), notes.join("\n"));
  }
  const film = path.join(dir, "late-long.mp4");
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=292x632:r=10:d=34", "-itsoffset", "31", "-f", "lavfi", "-i", "sine=f=330:r=48000:d=3", "-map", "0:v", "-map", "1:a", ...ENCODE, ...SOUND, film]);
  const { files, notes, text } = rendered(film, "appstore-iphone,180x390");
  assert.deepEqual(files.map((file) => file.lufs === null), [true, false]);
  assert.ok(notes.includes("Nothing is heard in the video before appstore-iphone.mp4 ends, at 29.90 s, so it is silent. If sound comes later, --from and --to take a part that has it."), notes.join("\n"));
  assert.ok(text().includes("The sound of each file but appstore-iphone.mp4, which is silent, was set to -14 LUFS"), text());
});

// Takes the mark of a key frame from every packet of the sound in a Matroska
// file, as a muxer that sets it for pictures alone leaves them. Sound has none
// that is not one.
function unmarked(file, out) {
  const bytes = fs.readFileSync(file);
  let marks = 0;
  const vint = (at, keep) => {
    const long = Math.clz32(bytes[at]) - 23;
    let value = keep ? bytes[at] : bytes[at] & (0xff >> long);
    for (let i = 1; i < long; i++) value = value * 256 + bytes[at + i];
    return { value, next: at + long };
  };
  const walk = (at, end) => {
    while (at < end) {
      const id = vint(at, true);
      const size = vint(id.next, false);
      const to = Math.min(end, size.next + size.value);
      // The segment, its clusters, and in them the simple blocks of track 2.
      if (id.value === 0x18538067 || id.value === 0x1f43b675) walk(size.next, to);
      else if (id.value === 0xa3 && bytes[size.next] === 0x82) {
        bytes[size.next + 3] &= 0x7f;
        marks++;
      }
      at = to;
    }
  };
  walk(0, bytes.length);
  fs.writeFileSync(out, bytes);
  return marks;
}

test("sound whose packets are not marked as key ones is there all the same, in the files, in a part and in a check", () => {
  const film = path.join(dir, "marked.mkv");
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=292x632:r=10:d=4", "-f", "lavfi", "-i", "sine=f=330:r=48000:d=4", "-map", "0:v", "-map", "1:a", ...ENCODE, ...SOUND, film]);
  const plain = path.join(dir, "unmarked.mkv");
  assert.ok(unmarked(film, plain) > 100);
  for (const more of [{}, { from: 1, to: 3 }]) {
    const { files, notes } = rendered(plain, "180x390", more);
    assert.ok(files[0].lufs !== null && Math.abs(files[0].lufs + 14) <= 0.5, `${files[0].lufs}, ${notes.join(" ")}`);
  }
  const checked = runParams({ command: "check", target: plain, for: "appstore-iphone", json: true });
  assert.deepEqual(JSON.parse(checked.stdout).results[0].checks.filter((row) => row.name === "sound"), []);
});

test("a phone's screen between black bars is the picture, upright in a wide film or lying in an upright one, and what else stands small on black is not", () => {
  const inside = (name, [w, h], [width, height]) => {
    const film = path.join(dir, `${name}.mp4`);
    ffmpeg(["-f", "lavfi", "-i", `testsrc2=s=${w}x${h}:r=10:d=2`, "-vf", `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:black`, ...ENCODE, film]);
    return planned(film, "appstore-iphone");
  };
  const upright = inside("bars-upright", [332, 720], [1280, 720]);
  assert.deepEqual(upright.picture, [474, 0, 332, 720]);
  assert.ok(upright.notes.some((note) => note.startsWith("Black bars were found around the picture")));
  assert.ok(!upright.notes.some((note) => /Mac/.test(note)), upright.notes.join("\n"));
  assert.deepEqual(inside("bars-lying", [720, 332], [720, 1280]).picture, [0, 474, 720, 332]);
  // A title that stands in the middle of a dark film is no phone's screen.
  assert.deepEqual(inside("title", [720, 160], [1280, 720]).picture, [0, 0, 1280, 720]);
  assert.deepEqual(inside("strip", [1280, 160], [1280, 720]).picture, [0, 0, 1280, 720]);
});

test("the cover of a preview is the frame App Store Connect shows, at 5 seconds of the file, unless another is asked for", () => {
  const film = phone(path.join(dir, "poster.mp4"), { seconds: 18, rate: 30 });
  const { files, text } = rendered(film, "appstore-iphone,180x390", { from: 1, to: 17 });
  assert.equal(files[0].coverAt, 6);
  assert.notEqual(files[1].coverAt, 6);
  assert.ok(text().includes("appstore-iphone.mp4's cover is its frame at 5 seconds, which App Store Connect shows until you choose another."), text());
  const asked = rendered(film, "appstore-iphone", { from: 1, to: 17, cover: 9 });
  assert.equal(asked.files[0].coverAt, 9);
  assert.ok(!asked.text().includes("its frame at 5 seconds"), asked.text());
});

test("a preview that would leave out the edges of the picture says how much, as an app has its bars there, and one that shows all of it does not", () => {
  const edges = (width, height, places, more) => {
    const film = phone(path.join(dir, `e${width}x${height}.mp4`), { seconds: 1, rate: 10, width, height });
    return planned(film, places, more).notes.filter((note) => /leaves out/.test(note));
  };
  // A MacBook's screen, 16:10, and an iPhone's with a Home button.
  assert.deepEqual(edges(640, 400, "appstore-mac,square"), ["appstore-mac.mp4 leaves out 10% of the picture's height at its edges, where an app has its bars and buttons: look there on the sheet. --mode pad shows the whole picture."]);
  assert.deepEqual(edges(376, 668, "appstore-iphone"), ["appstore-iphone.mp4 leaves out 18% of the picture's width at its edges, where an app has its bars and buttons: look there on the sheet. --mode pad shows the whole picture."]);
  assert.deepEqual(edges(640, 400, "appstore-mac", { mode: "pad" }), []);
  assert.deepEqual(edges(292, 632, "appstore-iphone"), []);
  // The other places cut as ever and say nothing of it.
  assert.deepEqual(edges(640, 400, "youtube,tiktok"), []);
});

test("which device a recording is of is said where its shape tells it, and left open where it does not", () => {
  const said = (width, height, name) => othersPreview([sized(placeFor(name), { width, height })], { width, height }).map(({ kind, near }) => (near ? `${kind}: ${near}` : kind));
  // An iPhone's with a Home button, upright: an iPhone's own, and no Mac's or iPad's.
  assert.deepEqual(["appstore-iphone", "appstore-ipad", "appstore-mac"].map((name) => said(750, 1334, name)), [[], ["near: iPhone"], ["near: iPhone"]]);
  // Lying it has the shape of a Mac's preview.
  assert.deepEqual(["appstore-iphone", "appstore-ipad", "appstore-mac"].map((name) => said(1334, 750, name)), [["home"], ["near: Mac"], []]);
  // A MacBook Air's is as far from the one as from the other.
  assert.deepEqual(["appstore-iphone", "appstore-ipad", "appstore-mac"].map((name) => said(1470, 956, name)), [["far"], [], []]);
  assert.deepEqual(said(2034, 1398, "appstore-iphone"), ["duo"]);
  const notes = (width, height, places) => planned(phone(path.join(dir, `n${width}x${height}.mp4`), { seconds: 1, rate: 10, width, height }), places).notes.filter((note) => /shape|upright/.test(note));
  assert.deepEqual(notes(668, 376, "appstore-iphone"), ["The picture has the shape of a Mac's preview (1920x1080), and of the screen of an iPhone with a Home button. A preview for iPhone is 1920x886, so appstore-iphone.mp4 crops or pads much of it. A recording of a Mac belongs in appstore-mac."]);
  assert.deepEqual(notes(588, 382, "appstore-iphone"), ["The picture (588x382) is far from the shape of an iPhone's preview (1920x886), so appstore-iphone.mp4 crops or pads much of it. Apple asks for a recording of the app on the device the preview is for."]);
});

test("a check reads every sound track, and how many frames come in the fastest second of a video whose rate varies", () => {
  const film = path.join(dir, "tracks.mp4");
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=886x1920:r=30:d=16", "-f", "lavfi", "-i", "sine=f=330:r=48000:d=16", "-f", "lavfi", "-i", "anullsrc=r=96000:cl=5.1:d=16", "-map", "0:v", "-map", "1:a", "-map", "2:a", ...ENCODE, "-c:a", "aac", "-ac:a:0", "1", film]);
  const failing = (target) => {
    const checked = runParams({ command: "check", target, for: "appstore-iphone", json: true });
    return { status: checked.status, rows: JSON.parse(checked.stdout).results[0].checks.filter((row) => row.status !== "pass" && row.status !== "info").map((row) => `${row.name}: ${row.status}, ${row.found}`) };
  };
  const tracks = failing(film);
  assert.equal(tracks.status, 1);
  assert.ok(tracks.rows.includes("channels: fail, 2 tracks, of 1 and 6 channels"), tracks.rows.join("\n"));
  // Two seconds at 60 frames a second and the rest at 10, 16 on average, as a
  // recording of a screen that seldom changes comes out of an editor.
  const varied = (name, keep) => {
    const file = path.join(dir, name);
    ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=886x1920:r=60:d=16", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo:d=16", "-vf", `select='${keep}'`, knows("-fps_mode") ? "-fps_mode" : "-vsync", "vfr", ...ENCODE, ...SOUND, file]);
    return file;
  };
  const fast = failing(varied("fast.mp4", "lt(t,2)+not(mod(n,6))"));
  assert.equal(fast.status, 1);
  assert.ok(fast.rows.some((row) => /^frame rate: fail, 16\.\d+ fps on average, 60 frames in its fastest second$/.test(row)), fast.rows.join("\n"));
  // At 30 in its fastest second it varies, and is within the limit.
  const calm = failing(varied("calm.mp4", "lt(t,2)*not(mod(n,2))+gte(t,2)*not(mod(n,6))"));
  assert.equal(calm.status, 0, calm.rows.join("\n"));
  assert.ok(calm.rows.some((row) => row.startsWith("steady frame rate: warn")), calm.rows.join("\n"));
});
