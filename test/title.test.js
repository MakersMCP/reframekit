"use strict";

// The words on sheet.png and followed.png are drawn with the kit's own small
// letters, and a video's file name can hold any letter there is: what of a
// name is drawn, what is left out, and how the title reads without it.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { canvas, bare, drawnName } = require("../skills/reframekit/scripts/lib/draw");
const { cutTitle, sheetTitle, followedTitle } = require("../skills/reframekit/scripts/lib/sheet");
const { fixture, runParams, outDir, dir } = require("./helpers");

const PLAIN = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 .:-+/()%,=><'?_&!#@~|";

// The pixels of a text on a canvas of its own.
function drawn(text) {
  const c = canvas(900, 20, "#000000");
  const end = c.text(2, 2, text, "#ffffff", 2);
  return { px: c.px, end, width: c.textWidth(text, 2) };
}

test("every letter with an accent and every dash and quote is drawn as the plain one, and the width is of what is drawn", () => {
  for (const [text, plain] of [
    ["İnci doğuş tanıtım çöşğü", "INCI DOGUS TANITIM COSGU"],
    ["źródło Łódź ćśżęąń", "ZRODLO LODZ CSZEAN"],
    ["Færøerne Ærø smørrebrød Å", "FAEROERNE AERO SMORREBROD A"],
    ["Đường phố Hà Nội ưới", "DUONG PHO HA NOI UOI"],
    ["Příběh řemesla žluťoučký", "PRIBEH REMESLA ZLUTOUCKY"],
    ["Þórður Œuvre Straße ẞ Ħ Ŧ Ŋ Ŀ \u0132", "THORDUR OEUVRE STRASSE SS H T N L IJ"],
    ["Gəncə Ɓala Ɗan Ƙasa Ƴar", "GENCE BALA DAN KASA YAR"],
    ["Ɔkyerɛma Ɛdɔ Ɲɛgɛ Ɖeka Ƒe Ɣe Ʋu", "OKYEREMA EDO NEGE DEKA FE GE VU"],
    ["ǝƎ ɨƗ ʉɄ ƶƵ", "EE II UU ZZ"],
    // A fraction keeps its worth: neither 11/2 nor 1.
    ["1½ kg ¾ ⅓l 1 ¼ 2 1\u20442 １½ -⅞", "1 1/2 KG 3/4 1/3L 1 1/4 2 1/2 1 1/2 -7/8"],
    ["a‐b‑c‒d–e—f―g−h", "A-B-C-D-E-F-G-H"],
    ["l’été ‘un’ “deux” „trois‟ \"quatre\" ′ ″ ʼ ʻ", "L'ETE 'UN' 'DEUX' 'TROIS' 'QUATRE' ' ' ' '"],
    ["«un» ‹deux› 1920×1080 a·b• c… [d] {e} ⧸", "<UN> <DEUX> 1920X1080 A.B. C... (D) (E) /"],
    // Wide forms, as Japanese keyboards and downloads have them, and blanks
    // of other widths.
    ["ＣＭ２０２６：Ａ＂Ｂ＂　Ｃ\u00a0d\u2009e １ª", "CM2026:A'B' C D E 1A"],
  ]) {
    assert.equal(bare(text), plain);
    assert.equal(bare(text.normalize("NFD")), plain, `${plain}, its accents apart as macOS has them`);
    const [with_, without] = [drawn(text), drawn(plain)];
    assert.ok(with_.px.equals(without.px), plain);
    assert.deepEqual([with_.end, with_.width], [without.end, without.width], plain);
    assert.equal(with_.width, plain.length * 12 - 2, plain);
  }
  // A letter with none of its own is one question mark, a pair of code units
  // too, and what no screen shows is nothing.
  assert.ok(drawn("a金🎉b").px.equals(drawn("A??B").px));
  assert.equal(drawn("a金🎉b").width, drawn("A??B").width);
  assert.ok(drawn("so\u00adft\u200d \u202ename\ufe0f").px.equals(drawn("SOFT NAME").px));
});

test("a name of plain letters and signs is drawn as it is", () => {
  assert.equal(bare(PLAIN), PLAIN);
  assert.equal(bare(PLAIN.toLowerCase()), PLAIN);
  for (const name of ["launch film_v2 (final).mp4", "  two  blanks .mov", "--- .mp4", ".mp4", "_", "a - (b) 100%.mp4", "what?.webm", "Rock & Roll #2.mp4", "wow! ~ @acme | final.mp4", "1.2.3", "'(<", "()  <> ().mp4"]) assert.equal(drawnName(name), name.toUpperCase());
});

test("letters of a name that cannot be drawn are left out, with the blanks and signs round them made one", () => {
  for (const [name, plain] of [
    ["źródło-金色-مخبز.mp4", "ZRODLO.MP4"],
    ["金色-źródło.mp4", "ZRODLO.MP4"],
    ["tanıtım 金色 filmi.mp4", "TANITIM FILMI.MP4"],
    ["tanıtım - 金色 - filmi.mp4", "TANITIM - FILMI.MP4"],
    ["tanıtım_金色_filmi.mp4", "TANITIM_FILMI.MP4"],
    ["tanıtım, 金色 filmi.mp4", "TANITIM, FILMI.MP4"],
    ["CM金色Tokyo.mov", "CM TOKYO.MOV"],
    ["Party 🎉🎊 time!.mp4", "PARTY TIME!.MP4"],
    ["tour | 金色 | teaser.mp4", "TOUR | TEASER.MP4"],
    ["金色 & Roll！.mp4", "ROLL!.MP4"],
    ["金色！新品 demo #金色 @金色 2.mp4", "DEMO 2.MP4"],
    ["金色～木 @acme #2.mp4", "@ACME #2.MP4"],
    // A "!" ends what was said: the next word keeps its blank, also where the
    // name was written without one, as Chinese and Japanese are.
    ["Sale！夏物2027.mp4", "SALE! 2027.MP4"],
    ["Wow!金色 teaser.mp4", "WOW! TEASER.MP4"],
    ["CM金色!Tokyo.mov", "CM! TOKYO.MOV"],
    ["demo! 金色! end.mp4", "DEMO! END.MP4"],
    ["teaser (金色).mp4", "TEASER.MP4"],
    ["teaser (金色 & 木) 2.mp4", "TEASER 2.MP4"],
    ["teaser 「金色」 2.mp4", "TEASER 2.MP4"],
    ["teaser «金色» “木” 2.mp4", "TEASER 2.MP4"],
    ["teaser (金色, 2026).mp4", "TEASER (2026).MP4"],
    ["teaser (2026 金色) b.mp4", "TEASER (2026) B.MP4"],
    ["(final) 金色.mp4", "(FINAL).MP4"],
    ["100% 金色.mp4", "100%.MP4"],
    ["हिन्दी film ไทย.mp4", "FILM.MP4"],
    ["서울 2026-12-26.mp4", "2026-12-26.MP4"],
    ["Ω demo.金", "DEMO"],
    ["film.金.mp4", "FILM.MP4"],
    ["line\nbreak.mp4", "LINE BREAK.MP4"],
  ]) {
    assert.equal(drawnName(name), plain, name);
    assert.equal(drawnName(name.normalize("NFD")), plain, `${name}, apart`);
  }
  for (const name of ["金色の夜明け.mp4", "“金色”.mp4", "李’s.mp4", "“(金)”.mp4", "مخبز الورد.mp4", "Αθήνα.mp4", "Москва - (весна).mov", "ไทย.mp4", "서울.webm", "🎉.mp4", "金 & 木!.mp4", "#金.mp4", "金"]) assert.equal(drawnName(name), "", name);
});

test("quotes and apostrophes beside letters that are left out read right", () => {
  for (const [name, plain] of [
    // What an apostrophe ties to a word goes with that word.
    ["李's Noodles promo.mp4", "NOODLES PROMO.MP4"],
    ["Résumé 金色’s.mov", "RESUME.MOV"],
    ["李’s Kids’ Club.mp4", "KIDS' CLUB.MP4"],
    ["上海'da çekim.mp4", "CEKIM.MP4"],
    ["Москва'ndaki 太陽’s ev.mp4", "EV.MP4"],
    ["film l’金色 2.mp4", "FILM 2.MP4"],
    ["l’été 金色 d’Émile.mp4", "L'ETE D'EMILE.MP4"],
    // A quote is kept close to the words inside of it, as a bracket is.
    ["“太陽 Bakery” tour.mp4", "'BAKERY' TOUR.MP4"],
    ["Bakery “Sunny 太陽” tour.mp4", "BAKERY 'SUNNY' TOUR.MP4"],
    ["Bakery ‘太陽 Sunny’ tour.mp4", "BAKERY 'SUNNY' TOUR.MP4"],
    ["Bakery 'Sunny 太陽' tour.mp4", "BAKERY 'SUNNY' TOUR.MP4"],
    ["„Sunny 太陽“ tour.mp4", "'SUNNY' TOUR.MP4"],
    ["CM“太陽 Bakery”tour.mp4", "CM'BAKERY'TOUR.MP4"],
    ["“李’s Noodles” promo.mp4", "'NOODLES' PROMO.MP4"],
    ["奔驰“S Class”广告.mp4", "'S CLASS'.MP4"],
    ["太陽‘Sunny Day’广告 2.mp4", "'SUNNY DAY' 2.MP4"],
    ["“Sunny” 太陽 “Bakery”.mp4", "'SUNNY' 'BAKERY'.MP4"],
    // Nothing is left between them.
    ["“太陽”Sunny “Bakery”.mp4", "SUNNY 'BAKERY'.MP4"],
    ["‘太陽’Sunny.mp4", "SUNNY.MP4"],
    ["tour “(太陽)” 2.mp4", "TOUR 2.MP4"],
    ["tour (“太陽”) 2.mp4", "TOUR 2.MP4"],
    // A quote without another, as in a name cut short, and inches.
    ["太陽“Sunny Day.mp4", "'SUNNY DAY.MP4"],
    ["太陽’Bakery Day.mp4", "'BAKERY DAY.MP4"],
    ["55\" 太陽 vs 65\" OLED.mp4", "55' VS 65' OLED.MP4"],
    ["rock ’n’ roll 太陽 ’90s.mp4", "ROCK 'N' ROLL '90S.MP4"],
  ]) assert.equal(drawnName(name), plain, name);
});

test("a title is cut by the letters that are drawn, and long names cost no time", () => {
  // Room for 30 letters of 18 pixels.
  assert.equal(cutTitle("Æ".repeat(40), 30 * 18 + 17), "AE".repeat(15));
  assert.equal(cutTitle("a\u0301".repeat(40), 30 * 18), "A".repeat(30));
  assert.equal(cutTitle("a".repeat(40), 30 * 18), "A".repeat(30));
  assert.equal(cutTitle("Launch film.mp4", 960), "LAUNCH FILM.MP4");
  const started = process.hrtime.bigint();
  for (const part of ["- ", "(", "金-", "(金", "'", "-", "金'", "'金", "\"金", "a'a", "金'a", "' ", "“(", "& ", "!", "#金", "# "]) drawnName(part.repeat(4000));
  assert.ok(Number(process.hrtime.bigint() - started) / 1e6 < 2000);
});

// A plan of the video under a name that follows its white box, the bytes of
// its two pages and what the files say.
function planned(name) {
  const file = path.join(dir, name);
  fs.copyFileSync(fixture("twoShots"), file);
  const out = outDir(`title-${Buffer.from(name).toString("hex").slice(0, 60)}`);
  const run = runParams({ video: file, for: "180x320", focus: [{ at: 1, x: 310, y: 180 }], plan: true, out });
  assert.equal(run.status, 0, run.stderr);
  const [sheet, followed, crop, formats] = ["sheet.png", "followed.png", "crop.json", "FORMATS.md"].map((one) => fs.readFileSync(path.join(out, one)));
  return { sheet, followed, crop: JSON.parse(crop), formats: String(formats) };
}

test("the pages of a video whose name has accents are those of its plain name, those of one in another script stand without a name, and the reports keep the name as it is", () => {
  const [plain, accents] = ["Dogus-tanitim.mp4", "Doğuş-tanıtım.mp4"].map(planned);
  const [chinese, arabic, none] = ["金色.mp4", "مخبز.mp4", "reframekit.mp4"].map(planned);
  for (const page of ["sheet", "followed"]) {
    assert.ok(accents[page].equals(plain[page]), page);
    assert.ok(chinese[page].equals(arabic[page]), `${page}: no letter of either is drawn`);
    assert.ok(!chinese[page].equals(plain[page]), page);
    assert.ok(!chinese[page].equals(none[page]), page);
  }
  assert.equal(accents.crop.video, "Doğuş-tanıtım.mp4");
  assert.ok(accents.formats.includes("Doğuş-tanıtım.mp4"));
  assert.equal(chinese.crop.video, "金色.mp4");
  assert.ok(chinese.formats.includes("金色.mp4"));
});

test("a title names the video, or stands well without its name", () => {
  const video = { displayWidth: 1920, displayHeight: 1080 };
  assert.equal(sheetTitle("Doğuş 金色.mp4", video, 12.5, 3), "REFRAMEKIT  DOGUS.MP4  1920X1080  12.50 S  3 SHOTS");
  assert.equal(sheetTitle("launch.mp4", video, 4, 1), "REFRAMEKIT  LAUNCH.MP4  1920X1080  4.00 S  1 SHOT");
  assert.equal(sheetTitle("金色.mp4", video, 4, 1), "REFRAMEKIT  1920X1080  4.00 S  1 SHOT");
  // Of a name with no room the end goes, and never the title's own end, up to
  // where no letter of it is left.
  const long = "Spring collection launch film for the shop windows.mp4";
  const letters = (n) => sheetTitle(long, video, 12.5, 3, n * 18 + 17);
  const whole = `REFRAMEKIT  ${long.toUpperCase()}  1920X1080  12.50 S  3 SHOTS`;
  assert.equal(letters(whole.length), whole);
  assert.equal(letters(whole.length - 1), "REFRAMEKIT  SPRING COLLECTION LAUNCH FILM FOR THE SHOP WINDOWS...  1920X1080  12.50 S  3 SHOTS");
  assert.equal(letters(50), "REFRAMEKIT  SPRING...  1920X1080  12.50 S  3 SHOTS");
  assert.equal(letters(45), "REFRAMEKIT  S...  1920X1080  12.50 S  3 SHOTS");
  assert.equal(letters(44), "REFRAMEKIT  1920X1080  12.50 S  3 SHOTS");
  assert.equal(followedTitle("Doğuş.mp4"), "DOGUS.MP4");
  assert.equal(followedTitle("金色.mp4"), "REFRAMEKIT");
});
