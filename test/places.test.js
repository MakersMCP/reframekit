"use strict";

// The places: which ones a word stands for, the size of a file for a shop that takes more than
// one shape, and what a shop's page asks of a file, in a run and in a check.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { ffmpeg, dir, runParams, outDir, ENCODE, SOUND } = require("./helpers");
const { PLACES, NAMES, SOCIAL, SHOPS, SOURCES, OWNERS, parsePlaces, placeFor, sized, shapeWords, safeAreaFor } = require("../skills/reframekit/scripts/lib/places");
const { checkFile } = require("../skills/reframekit/scripts/lib/check");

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
  assert.deepEqual([...SOCIAL, "pinterest", ...SHOPS], NAMES);
  for (const name of NAMES) assert.equal(names(name)[0], name);
  assert.throws(() => parsePlaces("etzy"), /It takes tiktok, .*etsy, .*tiktok-shop, all, shops, or a size/);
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
});

test("Pinterest's free edges are its own, and a shop's page has none", () => {
  const free = safeAreaFor(placeFor("pinterest"));
  assert.equal(free.standIn, false);
  assert.deepEqual([free.top, free.bottom].map((share) => Math.round(share * 1920)), [270, 790]);
  assert.deepEqual([free.left, free.right].map((share) => Math.round(share * 1080)), [65, 195]);
  for (const name of SHOPS) assert.equal(safeAreaFor(sized(placeFor(name), { width: 1080, height: 1920 })), null, name);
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

test("a length a shop's page only recommends is not cut to: the file keeps its length and the check says so", () => {
  const { trimFor } = require("../skills/reframekit/scripts/lib/render");
  const at = { duration: 90, shots: [{ start: 0 }, { start: 55 }], seconds: null, trim: true, fps: 30 };
  for (const name of ["ebay", "amazon", "tiktok-shop", "shopify"]) assert.equal(trimFor(placeFor(name), at), null, name);
  assert.deepEqual(trimFor(placeFor("trendyol"), at), { end: 55, atCut: true, why: "place", limit: 60 });
  assert.equal(trimFor(placeFor("etsy"), { ...at, shots: [{ start: 0 }] }).end, 14.9);
  assert.equal(trimFor(placeFor("ebay"), { ...at, seconds: 30, shots: [{ start: 0 }] }).end, 30);
  const row = checkFile("x.mp4", placeFor("ebay"), { info: video(1920, 1080, 90), layout: LAYOUT }).find((one) => one.name === "length");
  assert.deepEqual([row.status, row.source], ["warn", "ebay"]);
});

test("a dry run, which reads no video, says the shape of a place that has no size of its own", () => {
  const film = path.join(dir, "small.mp4");
  ffmpeg(["-f", "lavfi", "-i", "testsrc2=s=320x240:r=24:d=1", ...ENCODE, film]);
  const said = runParams({ video: film, for: "etsy,google-shopping,trendyol", out: outDir("dry"), "dry-run": true });
  assert.equal(said.status, 0, said.stderr);
  for (const line of ["  etsy            the video's shape, at most 15 s and 100 MB", "  google-shopping the nearest of 9:16, 16:9, 1:1, at most 240 s and 500 MB", "  trendyol        1080x1920, at most 60 s and 500 MB"]) assert.ok(said.stdout.split("\n").includes(line), said.stdout);
});
