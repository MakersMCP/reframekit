"use strict";

// The places: which ones a word stands for, the size of a file for a shop that takes more than
// one shape, and what a shop's page asks of a file, in a run and in a check.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { ffmpeg, dir, runParams, outDir, ENCODE, SOUND } = require("./helpers");
const { PLACES, NAMES, SOCIAL, SHOPS, PREVIEWS, SOURCES, OWNERS, parsePlaces, placeFor, sized, shapeWords, safeAreaFor } = require("../skills/reframekit/scripts/lib/places");
const { checkFile, checkCaptions } = require("../skills/reframekit/scripts/lib/check");

const names = (text) => parsePlaces(text).map((place) => place.name);
const size = (name, width, height) => {
  const place = sized(placeFor(name), { width, height });
  return `${place.width}x${place.height}`;
};

// What probe() gives of a file, as far as the check reads it.
const video = (width, height, duration, more = {}) => ({
  formatName: "mov,mp4,m4a,3gp,3g2,mj2", duration, bytes: 4_000_000, bitRate: 1e6,
  video: { codec: "h264", pixFmt: "yuv420p", displayWidth: width, displayHeight: height, sar: "1:1", rotation: 0, fps: 30, baseFps: 30, variable: false, bitRate: 1e6, fieldOrder: "progressive" },
  audio: { codec: "aac", sampleRate: 48000, channels: 2, bitRate: 128000 }, ...more,
});
const LAYOUT = { faststart: true, shiftingEdits: 0 };
const failing = (name, info) => checkFile("x.mp4", placeFor(name), { info, layout: LAYOUT }).filter((row) => row.status === "fail").map((row) => row.name);

test("all stands for the eight places it stood for before the shops came in, shops for the seven of them, and each is asked for by its name too", () => {
  assert.deepEqual(names("all"), ["tiktok", "reels", "shorts", "youtube", "x", "linkedin", "feed", "square"]);
  assert.deepEqual(names("shops"), ["etsy", "shopify", "ebay", "google-shopping", "amazon", "trendyol", "tiktok-shop"]);
  assert.deepEqual(names("etsy,shops"), ["etsy", "shopify", "ebay", "google-shopping", "amazon", "trendyol", "tiktok-shop"]);
  assert.deepEqual([...SOCIAL, "pinterest", ...SHOPS, "readme", "whole", ...PREVIEWS], NAMES);
  for (const name of NAMES) assert.equal(names(name)[0], name);
  assert.throws(() => parsePlaces("etzy"), /It takes tiktok, .*etsy, .*tiktok-shop, .*appstore-mac, all, shops, or a size/);
  assert.throws(() => parsePlaces("all,shops"), /at most 12 places in one run, not 15/);
});

test("a shop that names no shape gets the video's own, 1080 px on its short side and 1920 at most on its long one, and Etsy's file stays between 1:2 and 2:1", () => {
  for (const name of ["etsy", "shopify", "ebay", "amazon"]) {
    assert.equal(size(name, 3840, 2160), "1920x1080", name);
    assert.equal(size(name, 720, 1280), "1080x1920", name);
    assert.equal(size(name, 640, 480), "1440x1080", name);
    assert.equal(size(name, 1080, 1350), "1080x1350", name);
    // Two points off 16:9 is 16:9, so the file shares YouTube's encode.
    assert.equal(size(name, 1918, 1080), "1920x1080", name);
    assert.equal(size(name, 1998, 1080), "1920x1038", name);
  }
  assert.equal(size("etsy", 2560, 1080), "1920x960");
  assert.equal(size("shopify", 2560, 1080), "1920x810");
  assert.equal(size("etsy", 600, 2000), "960x1920");
});

test("Google gets the nearest of the three shapes it takes, and a place with a size of its own keeps it", () => {
  assert.equal(size("google-shopping", 1920, 1080), "1920x1080");
  assert.equal(size("google-shopping", 1080, 1350), "1080x1080");
  assert.equal(size("google-shopping", 1080, 1620), "1080x1920");
  assert.equal(size("google-shopping", 2560, 1080), "1920x1080");
  assert.equal(size("trendyol", 1920, 1080), "1080x1920");
  assert.equal(size("tiktok-shop", 1920, 1080), "1080x1080");
  assert.equal(shapeWords(placeFor("etsy")), "the video's shape");
  assert.equal(shapeWords(placeFor("google-shopping")), "the nearest of 9:16, 16:9, 1:1");
  assert.equal(shapeWords(placeFor("trendyol")), "1080x1920");
});

test("every limit of every place names a page that is there, with its day and whose it is", () => {
  for (const name of NAMES) {
    for (const [key, rule] of Object.entries(PLACES[name].limits)) {
      assert.ok(Object.hasOwn(SOURCES, rule.source), `${name}.${key}: ${rule.source}`);
      assert.ok(Object.hasOwn(OWNERS, rule.source), `${name}.${key}: ${rule.source} has no owner`);
      if (key === "about") assert.ok(rule.note, name);
    }
    if (PLACES[name].shop) assert.ok(PLACES[name].limits.seconds && PLACES[name].limits.bytes, name);
  }
  for (const [key, source] of Object.entries(SOURCES)) assert.match(`${source.url} ${source.read}`, /^https:\/\/\S+ 20\d\d-\d\d-\d\d$/, key);
});

// What each page says, written out a second time by hand as it was read on 2026-12-27, so a
// number that slips in the table is found.
test("the shops' and Pinterest's limits are those of their pages", () => {
  const told = (name) => {
    const { seconds: s, bytes: b, pixels: p, shape, videoCodec: codec } = PLACES[name].limits;
    const hard = (rule) => (rule.hard === true ? "" : rule.hard === "max" ? " (the least a wish)" : " (a wish)") + (rule.cut ? `, cut to from ${rule.cut} s on` : "");
    return [
      `${s.min || 0} to ${s.max} s${hard(s)}`,
      b ? `${b.max / 1e6} MB${hard(b)}` : "no size",
      p ? `${p.shortMin || 0} to ${p.shortMax || "any"} px, ${p.longMax || "any"} long${hard(p)}` : "no pixels",
      shape ? (shape.shapes ? shape.shapes.join(" ") : `${shape.minAspect} to ${shape.maxAspect}`) : "no shape",
      codec ? codec.allowed.join(" ") : "no codec",
    ].join("; ");
  };
  assert.deepEqual(Object.fromEntries([...SHOPS, "pinterest"].map((name) => [name, told(name)])), {
    etsy: "5 to 15 s; 100 MB; 500 to any px, any long; 0.5 to 2; no codec",
    shopify: "0 to 600 s; 1000 MB; 0 to 2160 px, 4096 long; no shape; no codec",
    ebay: "0 to 60 s (a wish); 150 MB; 0 to 1080 px, 1920 long; no shape; h264",
    "google-shopping": "6 to 240 s; 500 MB; 720 to any px, any long; 9:16 16:9 1:1; no codec",
    amazon: "60 to 720 s (the least a wish); 5000 MB; 0 to 1080 px, 1920 long; no shape; no codec",
    trendyol: "8 to 60 s; 500 MB; no pixels; no shape; no codec",
    "tiktok-shop": "20 to 60 s (a wish), cut to from 66 s on; 5 MB; 720 to any px, any long (a wish); no shape; no codec",
    pinterest: "4 to 300 s; no size; no pixels; no shape; h264 hevc",
  });
});

test("a file is held to what each shop's page says: length, size, shape and pixels", () => {
  assert.deepEqual(failing("etsy", video(1080, 1350, 12)), []);
  assert.deepEqual(failing("etsy", video(1080, 1350, 16)), ["length"]);
  assert.deepEqual(failing("etsy", video(1080, 1350, 4)), ["length"]);
  assert.deepEqual(failing("etsy", video(2560, 1080, 12)), ["shape"]);
  assert.deepEqual(failing("etsy", video(480, 480, 12)), ["size"]);
  assert.deepEqual(failing("etsy", video(1080, 1350, 12, { bytes: 100_000_001 })), ["file size"]);
  assert.deepEqual(failing("shopify", video(2160, 3840, 599)), []);
  assert.deepEqual(failing("shopify", video(2560, 2560, 601)), ["size", "length"]);
  assert.deepEqual(failing("ebay", video(1920, 1440, 30)), ["size"]);
  assert.deepEqual(failing("google-shopping", video(1080, 1350, 30)), ["shape"]);
  assert.deepEqual(failing("google-shopping", video(1080, 1080, 30)), []);
  assert.deepEqual(failing("google-shopping", video(640, 360, 5)), ["size", "length"]);
  assert.deepEqual(failing("trendyol", video(1080, 1920, 61)), ["length"]);
  assert.deepEqual(failing("tiktok-shop", video(1080, 1080, 30, { bytes: 5_000_001 })), ["file size"]);
  assert.deepEqual(failing("pinterest", video(1080, 1920, 3)), ["length"]);
  // What a page recommends is a warning: a listing's video on Amazon of half a minute.
  const amazon = checkFile("x.mp4", placeFor("amazon"), { info: video(1920, 1080, 30), layout: LAYOUT }).filter((row) => row.status !== "pass");
  assert.deepEqual(amazon.map((row) => `${row.name} ${row.status}`), ["shape info", "length warn"]);
  // The most Amazon takes is no wish.
  assert.deepEqual(failing("amazon", video(1920, 1080, 720)), []);
  assert.deepEqual(failing("amazon", video(1920, 1080, 721)), ["length"]);
});

test("TikTok, Reels and Shorts have the margins each gives its advertisers, and an upright video on X or LinkedIn, which give none, has those of Reels", () => {
  const edges = (place) => {
    const free = safeAreaFor(place);
    return [...["top", "bottom"].map((side) => Math.round(free[side] * 1920)), ...["left", "right"].map((side) => Math.round(free[side] * 1080)), free.standIn];
  };
  assert.deepEqual(edges(placeFor("tiktok")), [240, 660, 120, 120, false]);
  assert.deepEqual(edges(placeFor("reels")), [269, 672, 65, 65, false]);
  assert.deepEqual(edges(placeFor("shorts")), [288, 672, 48, 192, false]);
  const captions = { placed: true, kind: "ass", cues: [{ start: 1, end: 2, text: "Hello", box: { x: 0.1, y: 0.3, w: 0.8, h: 0.05 } }] };
  for (const name of ["x", "linkedin"]) {
    const place = sized(placeFor(name), { width: 1080, height: 1920 });
    assert.deepEqual(edges(place), [269, 672, 65, 65, true], name);
    const [, row] = checkCaptions(captions, place, 10).rows;
    assert.equal(`${row.status}: ${row.expected}`, `pass: clear of the top 14%, bottom 35% and sides 6% (Meta's margins for Reels, standing in: ${place.label} publishes none)`);
  }
  // 10% from each side is clear of the buttons on Instagram, and not on TikTok and Shorts.
  assert.deepEqual(["reels", "tiktok", "shorts"].map((name) => checkCaptions(captions, placeFor(name), 10).outside.map((o) => o.sides)), [[], [["left", "right"]], [["right"]]]);
});

test("Pinterest's free edges are its own, and a shop's page has none", () => {
  const free = safeAreaFor(placeFor("pinterest"));
  assert.equal(free.standIn, false);
  assert.deepEqual([free.top, free.bottom].map((share) => Math.round(share * 1920)), [270, 790]);
  assert.deepEqual([free.left, free.right].map((share) => Math.round(share * 1080)), [65, 195]);
  for (const name of SHOPS) assert.equal(safeAreaFor(sized(placeFor(name), { width: 1080, height: 1920 })), null, name);
  // A caption 9% from the right edge is told which margin it has to keep there, not the left one's.
  const captions = { placed: true, kind: "ass", cues: [{ start: 1, end: 2, text: "Hello", box: { x: 0.31, y: 0.3, w: 0.6, h: 0.05 } }] };
  const [, row] = checkCaptions(captions, placeFor("pinterest"), 10).rows;
  assert.equal(`${row.status}: ${row.expected}`, "fail: clear of the top 14%, bottom 41%, left 6% and right 18%");
  assert.match(row.found, /^1 of 1 reach into the right margin/);
  assert.equal(checkCaptions(captions, placeFor("reels"), 10).rows[1].expected, "clear of the top 14%, bottom 35% and sides 6%");
});

test("one run makes the shops' files out of a 4:3 video: the shape kept, Etsy's cut under 15 s, one encode for those that take the same, and a check of the folder agrees", () => {
  const film = path.join(dir, "mug.mp4");
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=320x240:r=24:d=18", "-f", "lavfi", "-i", "sine=f=330:r=48000:d=18", ...ENCODE, ...SOUND, "-shortest", film]);
  const out = outDir("shops");
  const made = runParams({ video: film, for: "etsy,shopify,ebay,google-shopping", out, json: true, fps: 24 });
  assert.equal(made.status, 0, made.stderr);
  const formats = JSON.parse(made.stdout);
  const of = Object.fromEntries(formats.files.map((file) => [file.place, file]));
  assert.deepEqual(["etsy", "shopify", "ebay", "google-shopping"].map((name) => `${of[name].width}x${of[name].height}`), ["1440x1080", "1440x1080", "1440x1080", "1920x1080"]);
  assert.ok(of.etsy.seconds <= 15 && of.etsy.seconds >= 14.8, String(of.etsy.seconds));
  assert.ok(of.shopify.seconds > 17.9);
  assert.equal(of.ebay.sameAs, "shopify.mp4");
  assert.ok(formats.files.every((file) => file.pass));
  const read = fs.readFileSync(path.join(out, "FORMATS.md"), "utf8");
  for (const words of ["- Etsy: the sound is taken out there, and a listing takes two videos.", "- eBay: a listing takes one video, and none when it has variations.", "Each page was read on 2026-12-27."]) assert.ok(read.includes(words), words);
  const checked = runParams({ command: "check", target: out, json: true });
  assert.equal(checked.status, 0, checked.stderr);
  assert.deepEqual(JSON.parse(checked.stdout).results.map((row) => `${row.place} ${row.pass}`), ["etsy true", "shopify true", "ebay true", "google-shopping true"]);
});

test("a video stored with black bars gives a shop the shape of the picture inside them, planned, rendered from its crop.json, and kept beside a later run's files", () => {
  const film = path.join(dir, "barred.mp4");
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=480x360:r=24:d=6,pad=640:360:80:0:black", ...ENCODE, film]);
  const out = outDir("barred");
  const plan = runParams({ video: film, for: "etsy,youtube", plan: true, out, fps: 24 });
  assert.equal(plan.status, 0, plan.stderr);
  const crop = JSON.parse(fs.readFileSync(path.join(out, "crop.json"), "utf8"));
  assert.deepEqual(crop.picture.slice(2), [480, 360]);
  assert.deepEqual(Object.keys(crop.shapes).sort(), ["16:9", "4:3"]);
  assert.deepEqual(crop.shots.map((shot) => shot.windows["4:3"].mode), ["full"]);
  const made = runParams({ video: film, for: "etsy,youtube", crop: path.join(out, "crop.json"), out, json: true, fps: 24 });
  assert.equal(made.status, 0, made.stderr);
  const [etsy, youtube] = JSON.parse(made.stdout).files;
  assert.deepEqual([etsy.width, etsy.height, youtube.width, youtube.height], [1440, 1080, 1920, 1080]);
  // The next run for another place keeps Etsy's file in its report, measured again.
  const next = runParams({ video: film, for: "square", out, json: true, fps: 24 });
  assert.equal(next.status, 0, next.stderr);
  const kept = JSON.parse(next.stdout).files.find((file) => file.place === "etsy");
  assert.deepEqual([kept.width, kept.height, kept.pass], [1440, 1080, true]);
});

test("a length a shop's page only recommends is not cut to, but for TikTok Shop's, whose 5 MB hold no more: the file keeps its length, and the check and FORMATS.md say so", () => {
  const { trimFor } = require("../skills/reframekit/scripts/lib/render");
  const at = { duration: 90, shots: [{ start: 0 }, { start: 55 }], seconds: null, trim: true, fps: 30 };
  for (const name of ["ebay", "amazon", "shopify"]) assert.equal(trimFor(placeFor(name), at), null, name);
  for (const name of ["trendyol", "tiktok-shop"]) assert.deepEqual(trimFor(placeFor(name), at), { end: 55, atCut: true, why: "place", limit: 60 }, name);
  assert.equal(trimFor(placeFor("tiktok-shop"), { ...at, trim: false }), null);
  // A film of a minute, which lasts 60.06 s at 29.97 fps, keeps its end; where a place takes no more it does not.
  for (const duration of [60.06, 66]) assert.equal(trimFor(placeFor("tiktok-shop"), { ...at, duration }), null, String(duration));
  assert.equal(trimFor(placeFor("tiktok-shop"), { ...at, duration: 66.1 }).end, 55);
  assert.equal(trimFor(placeFor("tiktok-shop"), { ...at, duration: 62, seconds: 30, shots: [{ start: 0 }] }).end, 30);
  assert.equal(trimFor(placeFor("trendyol"), { ...at, duration: 60.06 }).end, 55);
  assert.equal(trimFor(placeFor("amazon"), { ...at, duration: 800 }).limit, 720);
  assert.equal(trimFor(placeFor("etsy"), { ...at, shots: [{ start: 0 }] }).end, 14.9);
  assert.equal(trimFor(placeFor("ebay"), { ...at, seconds: 30, shots: [{ start: 0 }] }).end, 30);
  const row = checkFile("x.mp4", placeFor("ebay"), { info: video(1920, 1080, 90), layout: LAYOUT }).find((one) => one.name === "length");
  assert.deepEqual([row.status, row.source], ["warn", "ebay"]);
  // What FORMATS.md says of files of 90 s, and of 12, in its part on length.
  const { formatsMarkdown } = require("../skills/reframekit/scripts/lib/report");
  const said = (seconds, names, more = {}) => {
    const files = names.map((name) => {
      const cut = trimFor(placeFor(name), { ...at, duration: seconds, trim: more.trim !== false });
      const checks = checkFile("x.mp4", placeFor(name), { info: video(1920, 1080, cut ? cut.end : seconds), layout: LAYOUT });
      return { file: `${name}.mp4`, place: name, label: PLACES[name].label, cover: `${name}-cover.jpg`, width: 1920, height: 1080, seconds: cut ? cut.end : seconds, bytes: 4e6, lufs: null, coverAt: 1, trimmed: cut, checks, pass: true };
    });
    const read = formatsMarkdown({ video: "mug.mp4", source: { width: 1920, height: 1080, fps: 30, seconds, sound: false }, shots: [{ n: 1, start: 0, end: seconds, windows: {} }], shotsFull: [{ n: 1, start: 0, end: seconds, windows: {} }], shapes: {}, files, limits: Object.fromEntries(names.map((name) => [name, PLACES[name].limits])), sources: {}, notes: [], mode: "fit", cover: 1, lufs: -14, trim: true, ...more });
    return read.split("## Length\n\n")[1].split("\n\n")[0].split("\n");
  };
  assert.deepEqual(said(90, ["ebay", "shopify", "tiktok-shop"]), [
    "- tiktok-shop.mp4 ends at the shot change at 55.00 s: TikTok Shop recommends 60 s at most, and a longer video would look poor in the 5 MB it takes.",
    "- ebay.mp4 is 90.00 s, longer than eBay asks for (60 s at most). A file is not cut to a length its place only recommends; --seconds keeps it shorter.",
  ]);
  assert.deepEqual(said(12, ["etsy", "amazon", "tiktok-shop"]), ["- amazon.mp4 is 12.00 s, shorter than Amazon asks for (60 to 720 s).", "- tiktok-shop.mp4 is 12.00 s, shorter than TikTok Shop asks for (20 to 60 s)."]);
  assert.deepEqual(said(90, ["tiktok-shop"], { trim: false }), ["- tiktok-shop.mp4 is 90.00 s, longer than TikTok Shop asks for (20 to 60 s), and --no-trim kept it whole.", "- No file was cut to its place's length (--no-trim)."]);
  assert.deepEqual(said(12, ["etsy", "shopify"]), ["- No file was cut: the video fits every place's length."]);
  for (const trim of [true, false]) assert.equal(said(63, ["tiktok-shop"], { trim })[0], "- tiktok-shop.mp4 is 63.00 s, longer than TikTok Shop asks for (20 to 60 s). A file is cut there from 66 s on; --seconds keeps it shorter.");
});

test("each file is reported with its own place's reason for its length, where one encode serves them all, and a place with a small limit gets a file of its own beside the others' and their copies", () => {
  // Etsy takes 15 s, and 16 were asked for: both end at the one shot change.
  const film = path.join(dir, "two-reasons.mp4");
  ffmpeg(["-f", "lavfi", "-i", "color=0x204080:s=360x360:r=24:d=14.5", "-f", "lavfi", "-i", "color=0xe0c040:s=360x360:r=24:d=4", "-filter_complex", "[0:v][1:v]concat=n=2:v=1[v]", "-map", "[v]", ...ENCODE, film]);
  const out = outDir("reasons");
  const made = runParams({ video: film, for: "etsy,square,tiktok-shop", seconds: 16, out, json: true, fps: 24 });
  assert.equal(made.status, 0, made.stderr);
  const { files } = JSON.parse(made.stdout);
  assert.deepEqual(files.map((file) => [file.place, file.sameAs, file.trimmed]), [
    ["etsy", null, { end: 14.5, atCut: true, why: "place", limit: 15 }],
    ["square", "etsy.mp4", { end: 14.5, atCut: true, why: "asked", limit: 16 }],
    ["tiktok-shop", "etsy.mp4", { end: 14.5, atCut: true, why: "asked", limit: 16 }],
  ]);
  // Noise, which comes to 20 Mb/s: over TikTok Shop's 5 MB, and under the others'.
  const noisy = path.join(dir, "noisy-shop.mp4");
  ffmpeg(["-f", "lavfi", "-i", "nullsrc=s=1080x1080:r=24:d=2.8,geq=lum='random(1)*255':cb=128:cr=128", "-f", "lavfi", "-i", "anoisesrc=r=48000:d=2.8:a=0.3:seed=7", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "20", "-pix_fmt", "yuv420p", ...SOUND, noisy]);
  const two = outDir("two-files");
  const run = runParams({ video: noisy, for: "tiktok-shop,square,shopify", out: two, json: true, fps: 24 });
  assert.equal(run.status, 0, run.stderr);
  const formats = JSON.parse(run.stdout);
  const [shop, square, shopify] = formats.files;
  assert.deepEqual([shop, square, shopify].map((file) => [file.file, file.sameAs, file.pass]), [["tiktok-shop.mp4", null, true], ["square.mp4", null, true], ["shopify.mp4", "square.mp4", true]]);
  assert.ok(shop.bytes <= 5_000_000 && square.bytes > 5_000_000, `${shop.bytes} ${square.bytes}`);
  assert.deepEqual([shop.twoPass.limit, shop.twoPass.sound, square.twoPass, shopify.twoPass], [5_000_000, 128_000, null, null]);
  for (const file of formats.files) for (const name of [file.file, file.cover]) assert.ok(fs.statSync(path.join(two, name)).size > 0, name);
  assert.deepEqual(fs.readFileSync(path.join(two, "shopify.mp4")).compare(fs.readFileSync(path.join(two, "square.mp4"))), 0);
  const read = fs.readFileSync(path.join(two, "FORMATS.md"), "utf8");
  assert.match(read, /tiktok-shop\.mp4 (came out at [\d.]+ MB, over the 5 MB TikTok Shop takes|was over the 5 MB TikTok Shop takes (within its first second|after its first [\d.]+ s)), so it was encoded again in two passes at a lower bit rate, [^.]*[\d.]+ Mb\/s, with its sound at 128 kb\/s\./);
  // The next run for another place keeps what is said of it.
  const next = runParams({ video: noisy, for: "240x240", out: two, json: true, fps: 24, seconds: 1 });
  assert.equal(next.status, 0, next.stderr);
  assert.equal(JSON.parse(next.stdout).files.find((file) => file.place === "tiktok-shop").twoPass.sound, 128_000);
});

test("the sheet's legend goes on in another line where the places of its shapes are more than one holds, and no name is cut", () => {
  const { legendLines } = require("../skills/reframekit/scripts/lib/sheet");
  const items = [["9:16", "TIKTOK", "REELS", "SHORTS", "PINTEREST", "TRENDYOL"], ["16:9", "YOUTUBE", "X", "LINKEDIN", "GOOGLE-SHOPPING"], ["4:3", "ETSY", "SHOPIFY", "EBAY", "AMAZON"], ["4:5", "FEED"], ["1:1", "SQUARE", "TIKTOK-SHOP"]];
  for (const room of [912, 960, 1400, 5000]) {
    const lines = legendLines(items, room);
    for (const line of lines) for (const [i, { x, text }] of line.entries()) {
      assert.ok(x + 26 + 12 * text.length <= room, `${room}: ${text}`);
      if (i) assert.ok(x >= line[i - 1].x + 26 + 12 * line[i - 1].text.length + 20, `${room}: ${text} on ${line[i - 1].text}`);
    }
    assert.equal(lines.flat().map((part) => part.text).join(" "), items.flat().join(" "));
    // Each of these fits in a line, so none is taken apart.
    assert.deepEqual(lines.flat().map((part) => part.shape), [0, 1, 2, 3, 4], String(room));
  }
  assert.equal(legendLines(items, 5000).length, 1);
  assert.equal(legendLines([["9:16", "TIKTOK"]], 912).length, 1);
  // A shape whose places are longer than a line goes on without its color.
  assert.deepEqual(legendLines([["1:1", "SQUARE", "TIKTOK-SHOP"]], 200), [[{ x: 0, text: "1:1 SQUARE", shape: 0 }], [{ x: 0, text: "TIKTOK-SHOP", shape: null }]]);
});

test("a dry run, which reads no video, says the shape of a place that has no size of its own", () => {
  const film = path.join(dir, "small.mp4");
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=320x240:r=24:d=1", ...ENCODE, film]);
  const said = runParams({ video: film, for: "etsy,google-shopping,trendyol,ebay,amazon,tiktok-shop", out: outDir("dry"), "dry-run": true });
  assert.equal(said.status, 0, said.stderr);
  // What a shop only recommends is not said as what the file is cut to.
  for (const line of ["  ebay            the video's shape, at most 150 MB, 60 s recommended", "  amazon          the video's shape, at most 720 s and 5 GB", "  tiktok-shop     1080x1080, at most 5 MB, cut to 60 s when over 66 s"]) assert.ok(said.stdout.split("\n").includes(line), said.stdout);
  const json = JSON.parse(runParams({ video: film, for: "ebay,trendyol", out: outDir("dry"), "dry-run": true, json: true }).stdout);
  assert.deepEqual(json.places.map(({ name, seconds, recommended }) => [name, seconds, recommended]), [["ebay", null, 60], ["trendyol", 60, undefined]]);
  for (const line of ["  etsy            the video's shape, at most 15 s and 100 MB", "  google-shopping the nearest of 9:16, 16:9, 1:1, at most 240 s and 500 MB", "  trendyol        1080x1920, at most 60 s and 500 MB"]) assert.ok(said.stdout.split("\n").includes(line), said.stdout);
});

test("LinkedIn and X give a video that is not wider than high its own shape, no narrower than their pages take, and a wide one 1920x1080 as before, while YouTube stays wide", () => {
  assert.deepEqual(["x", "linkedin", "youtube"].map((name) => size(name, 640, 360)), ["1920x1080", "1920x1080", "1920x1080"]);
  assert.deepEqual(["x", "linkedin", "youtube"].map((name) => size(name, 1000, 998)), ["1920x1080", "1920x1080", "1920x1080"]);
  for (const name of ["x", "linkedin"]) {
    assert.equal(size(name, 360, 640), "1080x1920");
    assert.equal(size(name, 720, 720), "1080x1080");
    assert.equal(size(name, 1080, 1350), "1080x1350");
    // Narrower than the place takes: the narrowest it does.
    const [w, h] = size(name, 300, 1200).split("x").map(Number);
    assert.ok(w / h >= PLACES[name].upright.min - 0.0001 && w / h < 0.43 && h <= 1920, `${name}: ${w}x${h}`);
  }
  assert.equal(size("youtube", 360, 640), "1920x1080");
  // A check of a file holds it to the shape it may have.
  assert.deepEqual([failing("linkedin", video(1080, 1920, 30)), failing("linkedin", video(1920, 1080, 30))], [[], []]);
  // X has no rule of its own for either, so its rows name the shape of that file.
  const rows = (w, h) => checkFile("test.mp4", placeFor("x"), { info: video(w, h, 30) }).filter((row) => /^(shape|size)$/.test(row.name)).map((row) => `${row.name} ${row.status} ${row.expected}`);
  assert.deepEqual(rows(1080, 1920), ["shape pass 9:16", "size pass about 1080x1920"]);
  assert.deepEqual(rows(360, 640), ["shape pass 9:16", "size warn about 1080x1920"]);
  assert.deepEqual(rows(640, 360), ["shape pass 16:9", "size warn about 1920x1080"]);
});

test("an upright video goes to TikTok, X and LinkedIn as one encode, the report says why it is upright, and its size asked for by hand still gives the wide file; a dry run says both shapes", () => {
  const film = path.join(dir, "upright.mp4");
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=180x320:r=30:d=3.2", "-f", "lavfi", "-i", "sine=f=440:r=48000:d=3.2", ...ENCODE, ...SOUND, film]);
  const out = outDir("upright-places");
  const made = runParams({ video: film, for: "tiktok,x,linkedin,youtube,1920x1080", out, json: true });
  assert.equal(made.status, 0, made.stderr);
  const said = JSON.parse(made.stdout);
  const of = Object.fromEntries(said.files.map((file) => [file.place, file]));
  assert.deepEqual(["tiktok", "x", "linkedin", "youtube", "1920x1080"].map((name) => `${of[name].width}x${of[name].height}`), ["1080x1920", "1080x1920", "1080x1920", "1920x1080", "1920x1080"]);
  // One encode for each of the two shapes.
  assert.equal(said.files.filter((file) => !file.sameAs).length, 2);
  assert.ok(said.files.every((file) => file.pass));
  assert.match(fs.readFileSync(path.join(out, "FORMATS.md"), "utf8"), /x\.mp4 and linkedin\.mp4 have the video's own shape, 1080x1920, as it is not wider than high\. For a wide file give its size, 1920x1080, in --for\./);
  const checked = runParams({ command: "check", target: out, json: true });
  assert.equal(checked.status, 0, checked.stdout);
  const dry = runParams({ video: film, for: "x,youtube", "dry-run": true }).stdout;
  assert.match(dry, /^ *x +1920x1080, or the video's shape where it is not wider than high/m);
  assert.doesNotMatch(dry, /^ *youtube.*not wider than high/m);
});
