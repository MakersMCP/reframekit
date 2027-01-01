"use strict";

// The places a video goes to, the size reframekit makes for each, and the
// limits each place states on its own pages, with the page and the day it
// was read. Guides on the web disagree (60 s or 3 min for Shorts, 140 s
// or 20 min for X), so only a place's own pages count here, and where two
// of them disagree the stricter one is kept and both are named.
//
// A limit with `hard` is one the place refuses a file over; the others are
// what it recommends, and a file that misses them is warned about, not
// failed. `hard: "max"` is hard at its upper end alone. A file is cut to a
// length that is hard, and to one with `cut`, which the place only
// recommends but whose file size holds no more.
//
// A place that takes more than one shape has no size of its own: its file
// keeps the video's shape as far as the place takes it (`own`), or gets
// the nearest of the shapes it takes (`shapes`) or of the sizes it takes and
// no other (the limit `exact`), once the video is read (sized()). One with
// `gif` gets a GIF in the video's shape, as large as its size in bytes lets it
// be, in a run of its own (readme.js). One with `whole` is no place but the
// video itself: all of its picture, in its own size while a size asked for holds that
// (render.js smallerSize()), in a run of its own too.

const { cut } = require("./params");

const READ = "2026-11-07";
const AGAIN = "2026-12-23";
const SHOPS_READ = "2026-12-27";
const EDGES_READ = "2026-12-28";
const PREVIEWS_READ = "2026-12-29";

const SOURCES = {
  github: {
    name: "GitHub Docs on attaching files",
    title: "GitHub Docs, attaching files",
    url: "https://docs.github.com/en/get-started/writing-on-github/working-with-advanced-formatting/attaching-files",
    read: PREVIEWS_READ,
  },
  tiktok: {
    name: "TikTok's media requirements",
    title: "TikTok for Developers, Content Posting API, media requirements",
    url: "https://developers.tiktok.com/doc/content-posting-api-media-requirements",
    read: AGAIN,
  },
  instagram: {
    name: "Instagram's Graph API reference",
    title: "Instagram Platform, Graph API reference, IG User Media (reels)",
    url: "https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media",
    read: AGAIN,
  },
  metaReels: {
    name: "Meta's ads guide for Reels",
    title: "Meta Ads Guide, video ads on Instagram Reels",
    url: "https://www.facebook.com/business/ads-guide/update/video/instagram-reels",
    read: READ,
  },
  tiktokEdges: {
    name: "TikTok's safe zones, as Socialync reads them",
    title: "TikTok's safe zone file for In-Feed ads, as Socialync reads it",
    url: "https://www.socialync.io/tools/safe-zones/tiktok",
    read: EDGES_READ,
  },
  shortsEdges: {
    name: "Google's safe zones for ads on YouTube",
    title: "Google, Universal Video Ad Safe Zones for YouTube, vertical",
    url: "https://services.google.com/fh/files/misc/universalsafezones-youtube.pdf",
    read: READ,
  },
  shorts: {
    name: "YouTube Help on Shorts",
    title: "YouTube Help, three-minute YouTube Shorts",
    url: "https://support.google.com/youtube/answer/15424877",
    read: AGAIN,
  },
  youtube: {
    name: "YouTube Help on encoding",
    title: "YouTube Help, recommended upload encoding settings",
    url: "https://support.google.com/youtube/answer/1722171",
    read: READ,
  },
  youtubeLength: {
    name: "YouTube Help on long uploads",
    title: "YouTube Help, upload videos longer than 15 minutes",
    url: "https://support.google.com/youtube/answer/71673",
    read: READ,
  },
  x: {
    name: "X Help Center",
    title: "X Help Center, how to share and watch videos on X (the page refuses direct reads, so it was read through a search engine)",
    url: "https://help.x.com/en/using-x/x-videos",
    read: READ,
  },
  xApi: {
    name: "X API docs",
    title: "X API, media upload best practices",
    url: "https://docs.x.com/x-api/media/quickstart/best-practices",
    read: AGAIN,
  },
  linkedin: {
    name: "LinkedIn Help",
    title: "LinkedIn Help, video sharing troubleshooting",
    url: "https://www.linkedin.com/help/linkedin/answer/a548372",
    read: AGAIN,
  },
  etsy: {
    name: "Etsy Help on listing videos",
    title: "Etsy Help, how to add a video to your listing",
    url: "https://help.etsy.com/hc/en-us/articles/360053206073",
    read: SHOPS_READ,
  },
  etsyListing: {
    name: "Etsy Help on making a listing",
    title: "Etsy Help, how to create a listing",
    url: "https://help.etsy.com/hc/en-us/articles/115015628707",
    read: SHOPS_READ,
  },
  shopify: {
    name: "Shopify Help on product media",
    title: "Shopify Help Center, product media types",
    url: "https://help.shopify.com/en/manual/products/product-media/product-media-types",
    read: SHOPS_READ,
  },
  ebay: {
    name: "eBay Help on listing videos",
    title: "eBay Help, adding a video to your listing",
    url: "https://www.ebay.com/help/selling/listings/creating-managing-listings/adding-video-listing?id=5272",
    read: SHOPS_READ,
  },
  google: {
    name: "Google's product data specification for videos",
    title: "Google Merchant Center Help, video link",
    url: "https://support.google.com/merchants/answer/15216925",
    read: SHOPS_READ,
  },
  amazon: {
    name: "Amazon on product videos",
    title: "Sell on Amazon, how to add a product video to a listing",
    url: "https://sell.amazon.com/blog/amazon-product-video",
    read: SHOPS_READ,
  },
  trendyol: {
    name: "Trendyol's page for sellers on videos",
    title: "Trendyol Akademi, video merkezi (the page needs a browser to be read)",
    url: "https://akademi.trendyol.com/satici-bilgi-merkezi/detay/video-merkezi",
    read: SHOPS_READ,
  },
  trendyolApi: {
    name: "Trendyol's developers' page on videos",
    title: "Trendyol Developers, video service",
    url: "https://developers.trendyol.com/v2.0/docs/video",
    read: SHOPS_READ,
  },
  tiktokShop: {
    name: "TikTok Shop's page on listings",
    title: "TikTok Shop Seller University, product listing",
    url: "https://seller-us.tiktok.com/university/essay?knowledge_id=7073362639816491",
    read: SHOPS_READ,
  },
  tiktokShopApi: {
    name: "TikTok Shop's API on a listing's video",
    title: "TikTok Shop Partner Center, create product (the page needs a browser to be read)",
    url: "https://partner.tiktokshop.com/docv2/page/6502fc8da57708028b42b18a",
    read: SHOPS_READ,
  },
  pinterest: {
    name: "Pinterest Help on Pin specs",
    title: "Pinterest Help, review Pin specs",
    url: "https://help.pinterest.com/en/article/review-pin-specs",
    read: SHOPS_READ,
  },
  appStore: {
    name: "Apple's app preview specifications",
    title: "App Store Connect Help, app preview specifications",
    url: "https://developer.apple.com/help/app-store-connect/reference/app-information/app-preview-specifications/",
    read: PREVIEWS_READ,
  },
  appStoreAdvice: {
    name: "Apple's advice on app previews",
    title: "Apple Developer, App Store, app previews",
    url: "https://developer.apple.com/app-store/app-previews/",
    read: PREVIEWS_READ,
  },
  appStoreSound: {
    name: "App Store Connect's error on the sound, as sarunw.com explains it",
    title: "sarunw.com, how to fix \"Your app preview contains unsupported or corrupted audio\" (Apple's page does not say that a sound track has to be there)",
    url: "https://sarunw.com/posts/how-to-fix-app-preview-contains-unsupported-or-corrupted-audio/",
    read: PREVIEWS_READ,
  },
};

// Whose limit each page gives, as the notes name it: "the 300 MB
// Instagram takes".
const OWNERS = {
  github: "GitHub",
  tiktok: "TikTok",
  instagram: "Instagram",
  metaReels: "Instagram",
  tiktokEdges: "TikTok",
  shortsEdges: "YouTube",
  shorts: "YouTube",
  youtube: "YouTube",
  youtubeLength: "YouTube",
  x: "X",
  xApi: "X",
  linkedin: "LinkedIn",
  etsy: "Etsy",
  etsyListing: "Etsy",
  shopify: "Shopify",
  ebay: "eBay",
  google: "Google",
  amazon: "Amazon",
  trendyol: "Trendyol",
  trendyolApi: "Trendyol",
  tiktokShop: "TikTok Shop",
  tiktokShopApi: "TikTok Shop",
  pinterest: "Pinterest",
  appStore: "the App Store",
  appStoreAdvice: "the App Store",
  appStoreSound: "the App Store",
};

// A place's "300 MB" or "4 GB" is read as millions and billions of bytes,
// the stricter reading, so a file that passes here passes either way.
const GB = 1e9;
const MB = 1e6;
const KB = 1e3;

// What Instagram's API asks of a reel, for reels and the 4:5 feed version.
const INSTAGRAM = {
  seconds: { min: 3, max: 900, hard: true, source: "instagram", note: "Over 3 minutes it is not recommended to people who do not follow the account, as Instagram's page for creators says." },
  bytes: { max: 300 * MB, hard: true, source: "instagram" },
  fps: { min: 23, max: 60, hard: true, source: "instagram" },
  width: { max: 1920, hard: true, source: "instagram" },
  videoBitrate: { max: 25_000_000, hard: true, source: "instagram" },
  videoCodec: { allowed: ["h264", "hevc"], hard: true, source: "instagram" },
  audioCodec: { allowed: ["aac"], hard: true, source: "instagram" },
  sampleRate: { max: 48000, hard: true, source: "instagram" },
  channels: { max: 2, hard: true, source: "instagram" },
  pixFmt: { allowed: ["yuv420p", "yuvj420p"], hard: true, source: "instagram" },
  progressive: { hard: true, source: "instagram" },
  faststart: { hard: true, source: "instagram" },
  editList: { hard: true, source: "instagram" },
};

// What YouTube recommends for any upload. Recommendations, so a miss is a
// warning.
const YOUTUBE = {
  videoCodec: { allowed: ["h264"], source: "youtube" },
  audioCodec: { allowed: ["aac", "opus"], source: "youtube" },
  sampleRate: { equals: 48000, source: "youtube" },
  pixFmt: { allowed: ["yuv420p", "yuvj420p"], source: "youtube" },
  progressive: { source: "youtube" },
  faststart: { source: "youtube" },
  editList: { source: "youtube" },
  bytes: { max: 256 * GB, hard: true, source: "youtubeLength" },
};

// What App Store Connect takes for an app preview of `device`, whose sizes are
// `sizes` and no other. It refuses a file for its size, its length, its rate or a
// missing sound as it is uploaded, or leaves it processing without a word; how
// the picture is encoded is what Apple asks for. A file is made at `aim` bits a
// second, as Apple encodes it again for each device. `older` are the sizes its page
// has for devices that are no longer made alone. A rate that is over the most in
// one second (`steady`) is refused as one that is over it all through. The frame at
// `poster` seconds is what the App Store shows of it before it plays.
const preview = (device, sizes, older = null) => ({
  label: `App Store (${device})`,
  preview: device,
  poster: 5,
  ...(sizes.length === 1 ? { width: sizes[0][0], height: sizes[0][1] } : {}),
  limits: {
    container: { endings: [".mp4", ".m4v", ".mov"], prores: ".mov", hard: true, source: "appStore" },
    exact: { sizes, ...(older ? { older } : {}), hard: true, source: "appStore" },
    seconds: { min: 15, max: 30, hard: true, source: "appStore" },
    bytes: { max: 500 * MB, hard: true, source: "appStore" },
    fps: { max: 30, steady: true, hard: true, source: "appStore" },
    videoCodec: { allowed: ["h264", "prores"], hard: true, source: "appStore" },
    level: { max: 40, highest: "High", source: "appStore" },
    videoBitrate: { max: 12_000_000, aim: 11_000_000, source: "appStore" },
    progressive: { hard: true, source: "appStore" },
    sound: { hard: true, source: "appStoreSound" },
    audioCodec: { allowed: ["aac"], hard: true, source: "appStore" },
    sampleRate: { allowed: [44100, 48000], hard: true, source: "appStore" },
    channels: { equals: 2, hard: true, source: "appStore" },
    about: { source: "appStore", note: "No cover file is taken there: App Store Connect shows the frame at 5 seconds until you choose another. A preview shows only what is in the app, no hands or device, though text and touch marks may lie over it. It plays without its sound at first, and takes up to 24 hours to process." },
    advice: { source: "appStoreAdvice" },
  },
});

const PLACES = {
  tiktok: {
    label: "TikTok",
    width: 1080,
    height: 1920,
    limits: {
      // Every creator can post 3 minutes; some accounts 5 or 10.
      seconds: { max: 180, hard: true, source: "tiktok", note: "Every creator can post 3 minutes; TikTok lets some accounts post 5 or 10." },
      bytes: { max: 4 * GB, hard: true, source: "tiktok" },
      fps: { min: 23, max: 60, hard: true, source: "tiktok" },
      side: { min: 360, max: 4096, hard: true, source: "tiktok" },
      videoCodec: { allowed: ["h264", "hevc", "vp8", "vp9"], hard: true, source: "tiktok" },
    },
    safe: "tiktok",
  },
  reels: {
    label: "Instagram Reels",
    width: 1080,
    height: 1920,
    limits: INSTAGRAM,
    safe: "metaReels",
  },
  shorts: {
    label: "YouTube Shorts",
    width: 1080,
    height: 1920,
    limits: {
      ...YOUTUBE,
      seconds: { max: 180, hard: true, source: "shorts", note: "Longer than 3 minutes, or wider than square, it is a regular video, not a Short. Over 1 minute it is blocked while a Content ID claim on it is active." },
      shape: { maxAspect: 1, hard: true, source: "shorts", what: "square or vertical" },
    },
    safe: "shorts",
  },
  youtube: {
    label: "YouTube",
    width: 1920,
    height: 1080,
    limits: {
      ...YOUTUBE,
      seconds: { max: 900, hard: true, source: "youtubeLength", note: "15 minutes is the default; an account can verify itself to upload up to 12 hours." },
    },
  },
  x: {
    label: "X",
    width: 1920,
    height: 1080,
    // Its help page takes 1:2.39 to 2.39:1, its API page 1:3 to 3:1.
    upright: { min: 1 / 2.39 },
    limits: {
      seconds: { max: 140, hard: true, source: "x", note: "Without a subscription. X's API page gives 20 minutes and 512 MB for the same accounts; the stricter help page is kept." },
      bytes: { max: 512 * MB, hard: true, source: "x" },
    },
  },
  linkedin: {
    label: "LinkedIn",
    width: 1920,
    height: 1080,
    upright: { min: 1 / 2.4 },
    limits: {
      seconds: { min: 3, max: 900, hard: true, source: "linkedin", note: "From a computer; LinkedIn's app takes videos from 2 seconds." },
      bytes: { min: 75 * KB, max: 5 * GB, hard: true, source: "linkedin" },
      fps: { min: 10, max: 60, hard: true, source: "linkedin" },
      size: { minWidth: 256, minHeight: 144, maxWidth: 4096, maxHeight: 2304, hard: true, source: "linkedin" },
      shape: { minAspect: 1 / 2.4, maxAspect: 2.4, hard: true, source: "linkedin", what: "1:2.4 to 2.4:1" },
    },
  },
  feed: {
    label: "Feeds (4:5)",
    width: 1080,
    height: 1350,
    limits: INSTAGRAM,
    note: "The 4:5 cut for the Instagram, Facebook and LinkedIn feeds, checked against Instagram's limits, the strictest of them.",
  },
  square: {
    label: "Square",
    width: 1080,
    height: 1080,
    limits: {},
    note: "The 1:1 cut for any feed. No place's limits apply; it gets the general checks.",
  },
  pinterest: {
    label: "Pinterest",
    width: 1080,
    height: 1920,
    limits: {
      seconds: { min: 4, max: 300, hard: true, source: "pinterest" },
      videoCodec: { allowed: ["h264", "hevc"], hard: true, source: "pinterest" },
    },
    safe: "pinterest",
  },
  // The shops: the video on a product's page. Where a shop names no shape,
  // the file keeps the video's.
  etsy: {
    label: "Etsy",
    own: { min: 1 / 2, max: 2 },
    limits: {
      seconds: { min: 5, max: 15, hard: true, source: "etsyListing", note: "One of Etsy's pages says 3 to 15 seconds and the other 5 to 15; the stricter one is kept." },
      bytes: { max: 100 * MB, hard: true, source: "etsy" },
      shape: { minAspect: 1 / 2, maxAspect: 2, hard: true, source: "etsy", what: "1:2 to 2:1", note: "Its page names the shapes 2:1 and 1:2, and that a camera's video most likely has one it takes, so those between the two are taken for good." },
      pixels: { shortMin: 500, hard: true, source: "etsy", what: "500 px at least on its short side" },
      about: { source: "etsy", note: "The sound is taken out there, and a listing takes two videos." },
    },
    shop: true,
  },
  shopify: {
    label: "Shopify",
    own: {},
    limits: {
      seconds: { max: 600, hard: true, source: "shopify" },
      bytes: { max: 1 * GB, hard: true, source: "shopify" },
      pixels: { shortMax: 2160, longMax: 4096, hard: true, source: "shopify", what: "4096x2160 at most" },
    },
    shop: true,
  },
  ebay: {
    label: "eBay",
    own: {},
    limits: {
      seconds: { max: 60, source: "ebay", note: "One minute or less is what its page calls ideal; it names no length it refuses." },
      bytes: { max: 150 * MB, hard: true, source: "ebay" },
      pixels: { shortMax: 1080, longMax: 1920, hard: true, source: "ebay", what: "1080p at most" },
      videoCodec: { allowed: ["h264"], hard: true, source: "ebay" },
      about: { source: "ebay", note: "A listing takes one video, and none when it has variations." },
    },
    shop: true,
  },
  "google-shopping": {
    label: "Google Shopping",
    shapes: ["9:16", "16:9", "1:1"],
    limits: {
      seconds: { min: 6, max: 240, hard: true, source: "google" },
      bytes: { max: 500 * MB, hard: true, source: "google" },
      shape: { shapes: ["9:16", "16:9", "1:1"], hard: true, source: "google", what: "9:16, 16:9 or 1:1" },
      pixels: { shortMin: 720, hard: true, source: "google", what: "720p at least" },
      about: { source: "google", note: "No black bars may stand beside the picture. A shot shown whole here sits on a blurred copy of itself, unless --pad gives a color." },
    },
    shop: true,
  },
  amazon: {
    label: "Amazon",
    own: {},
    limits: {
      seconds: { min: 60, max: 720, hard: "max", source: "amazon", note: "The page asks for 1 to 12 minutes, and says that most videos that do well last 30 to 90 seconds, so one under a minute is only warned about." },
      bytes: { max: 5 * GB, hard: true, source: "amazon" },
      pixels: { shortMax: 1080, longMax: 1920, hard: true, source: "amazon", what: "1080p at most" },
    },
    shop: true,
  },
  trendyol: {
    label: "Trendyol",
    width: 1080,
    height: 1920,
    limits: {
      seconds: { min: 8, max: 60, hard: true, source: "trendyol", note: "Its page for developers says up to 120 seconds; the stricter page for sellers is kept." },
      bytes: { max: 500 * MB, hard: true, source: "trendyolApi" },
      about: { source: "trendyol", note: "Its page says that an upright video shows better in the app; a product takes one." },
    },
    shop: true,
  },
  "tiktok-shop": {
    label: "TikTok Shop",
    width: 1080,
    height: 1080,
    limits: {
      seconds: { min: 20, max: 60, cut: 66, source: "tiktokShopApi", note: "The 20 to 60 seconds and the square shape are what it recommends." },
      bytes: { max: 5 * MB, hard: true, source: "tiktokShop" },
      pixels: { shortMin: 720, source: "tiktokShopApi", what: "720p at least" },
      about: { source: "tiktokShop", note: "A listing takes one video." },
    },
    shop: true,
  },
  // The GIF at the top of a repository's README.
  readme: {
    label: "GitHub README (GIF)",
    gif: true,
    limits: { bytes: { max: 10 * MB, hard: true, source: "github" } },
  },
  // The video itself, as an MP4 every player takes, under the size asked for.
  whole: {
    label: "The whole video",
    whole: true,
    limits: {},
  },
  // Every iPhone with Face ID or a Dynamic Island, and the iPhone Duo; every iPad
  // but the oldest; a Mac, whose 1920x1080 an Apple TV takes too.
  "appstore-iphone": preview("iPhone", [[886, 1920], [1920, 886]], { sizes: [[1080, 1920], [1920, 1080], [750, 1334], [1334, 750]], of: "iPhones with a Home button" }),
  "appstore-ipad": preview("iPad", [[1200, 1600], [1600, 1200]], { sizes: [[900, 1200], [1200, 900]], of: "12.9-inch and 9.7-inch iPads" }),
  "appstore-mac": preview("Mac", [[1920, 1080]]),
};

const NAMES = Object.keys(PLACES);
// What `shops` asks for, and `all`, which is what a run makes that names no
// place: the places a person posts to, as it was before the shops came in.
const SHOPS = NAMES.filter((name) => PLACES[name].shop);
const PREVIEWS = NAMES.filter((name) => PLACES[name].preview);
const SOCIAL = NAMES.slice(0, NAMES.indexOf("square") + 1);

// Shapes near one of these are named as it.
const SHAPES = [["9:16", 9 / 16], ["16:9", 16 / 9], ["4:5", 4 / 5], ["1:1", 1], ["4:3", 4 / 3], ["3:4", 3 / 4], ["2:3", 2 / 3], ["3:2", 3 / 2], ["21:9", 64 / 27]];
const NEAR = 0.005;

// A shape as its smallest ratio: 1080x1920 is 9:16.
function shapeOf(width, height) {
  const gcd = (a, b) => (b ? gcd(b, a % b) : a);
  const g = gcd(width, height);
  const w = width / g;
  const h = height / g;
  // Near shapes are named as the shape they are close to.
  for (const [name, ratio] of SHAPES) {
    if (Math.abs(width / height - ratio) / ratio < NEAR) return name;
  }
  return w <= 64 && h <= 64 ? `${w}:${h}` : `${(width / height).toFixed(3)}:1`;
}

// How far a picture is from a shape or a size: 0 for the same one, and as far
// from one twice as wide as from one half as wide.
const farFrom = ({ width, height }, ratio) => Math.abs(Math.log((ratio * height) / width));
// The nearest of a preview's sizes to a picture.
const nearestSize = (sizes, picture) => sizes.reduce((best, one) => (farFrom(picture, one[0] / one[1]) < farFrom(picture, best[0] / best[1]) - 1e-9 ? one : best));

// The size of a file for a place that has none of its own, or that shows a video
// that is not wider than high in the video's own shape too (`upright`, with the
// narrowest one it takes), from the size the video is shown at: the nearest of
// the sizes the place takes, where it takes those alone; else 1080 px on its
// short side and at most 1920 on its long one, in the video's shape held to what
// the place takes, or in the nearest of the place's shapes. A video near a shape
// that has a name gets that shape, as two files of one shape are one encode.
const SHORT = 1080;
const LONG = 1920;
// The whole video has the size it is shown at, less the last row or column where
// that is odd, which H.264 in 4:2:0 does not hold, and no side over the most a
// player's H.264 decoder takes. Given the most lines its picture may have (`lines`),
// counted on its shorter side as 1080p and 720p are, it is made smaller to them, and
// never larger.
const WHOLE_MOST = 4096;
const LINES_LEAST = 144;
const askedLines = (lines) => Number.isInteger(lines) && lines >= LINES_LEAST && lines <= WHOLE_MOST;
function wholeSize({ width, height }, lines = 0) {
  const by = Math.min(1, WHOLE_MOST / Math.max(width, height), lines ? (lines - (lines % 2)) / Math.min(width, height) : 1);
  const side = (n) => 2 * (by < 1 ? Math.max(1, Math.round((n * by) / 2)) : Math.floor(n / 2));
  return { width: side(width), height: side(height) };
}
function sized(place, { width, height }) {
  if (place.whole) return { ...place, ...wholeSize({ width, height }, place.lines) };
  const { exact } = place.limits;
  if (exact) {
    const [w, h] = nearestSize(exact.sizes, { width, height });
    return { ...place, width: w, height: h };
  }
  const own = place.upright && height >= width ? { ...place.upright, max: 1 } : place.own;
  if (!own && (place.width || !place.shapes)) return place;
  const is = width / height;
  const far = (ratio) => farFrom({ width, height }, ratio);
  let ratio;
  if (!own) ratio = SHAPES.filter(([name]) => place.shapes.includes(name)).map(([, r]) => r).reduce((best, r) => (far(r) < far(best) - 1e-9 ? r : best));
  else {
    const near = SHAPES.find(([, r]) => Math.abs(is - r) / r < NEAR);
    ratio = Math.min(own.max || 4, Math.max(own.min || 1 / 4, near ? near[1] : is));
  }
  const short = Math.min(SHORT, ratio > 1 ? LONG / ratio : LONG * ratio);
  const even = (n) => 2 * Math.round(n / 2);
  return { ...place, width: even(ratio > 1 ? short * ratio : short), height: even(ratio > 1 ? short : short / ratio) };
}

// What the shape of a picture says of the previews of `places` it is far from, once
// they have their sizes: [{ place, kind, near, size }]. `near`: it has nearly the
// shape of another device's preview, as a phone's recording has that is asked for
// as an iPad's. `far`: that of none. An iPhone Duo's screens (2034x1398 and
// 2853x2007) have the shape of an iPad's of 11 inches (`duo`), and an iPhone's with
// a Home button that lies down has that of a Mac's preview (`home`), while a preview
// for either has an iPhone's size, so what it was recorded on stays open. Upright
// the second one is an iPhone's and no other device's, and nothing is said of it.
const OFF_SHAPE = 0.17;
const NEAR_SHAPE = 0.12;
const DUO = [1.415, 1.46];
function othersPreview(places, picture) {
  const upright = picture.height > picture.width;
  const long = Math.max(picture.width / picture.height, picture.height / picture.width);
  const home = Math.abs(long / (16 / 9) - 1) < 0.02;
  return places.filter((place) => place.preview && farFrom(picture, place.width / place.height) > OFF_SHAPE).flatMap((place) => {
    if (place.preview === "iPhone" && home) return upright ? [] : [{ place, kind: "home" }];
    if (place.preview === "iPhone" && long >= DUO[0] && long <= DUO[1]) return [{ place, kind: "duo" }];
    const near = PREVIEWS.filter((name) => name !== place.name).map((name) => ({ near: PLACES[name].preview, size: nearestSize(PLACES[name].limits.exact.sizes, picture) }));
    const best = near.reduce((a, b) => (farFrom(picture, b.size[0] / b.size[1]) < farFrom(picture, a.size[0] / a.size[1]) ? b : a));
    const off = farFrom(picture, best.size[0] / best.size[1]);
    return [off < NEAR_SHAPE || (home && upright) ? { place, kind: "near", ...best } : { place, kind: "far" }];
  });
}

const sizeWords = (sizes) => sizes.map(([w, h]) => `${w}x${h}`).join(" or ");
// What a place without a size of its own says of it before the video is read.
const shapeWords = (place) => (place.whole ? `the video's own size${place.lines ? `, ${place.lines}p at most` : ""}` : place.width ? `${place.width}x${place.height}` : place.limits.exact ? sizeWords(place.limits.exact.sizes) : place.shapes ? `the nearest of ${place.shapes.join(", ")}` : "the video's shape");

// At most this many places in one run: each is an encode of its own.
const MAX_PLACES = 12;

// --for: place names and WxH sizes, comma separated, in the order given,
// without repeats, or a list of them, as the parameters may give it, each
// item one place. Read in one pass, each place named once looked up by its
// name, so a list of thousands of sizes takes no longer than to read it,
// where looking each up among those before it took 2.6 s for 32,000 sizes.
function parsePlaces(text) {
  const items = (Array.isArray(text) ? text.map(String) : String(text).split(","))
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (!items.length) throw new Error(`--for takes places such as tiktok,reels or a size such as 1080x1350`);
  const out = [];
  const named = new Set();
  const add = (place) => {
    if (named.has(place.name)) return;
    named.add(place.name);
    out.push(place);
  };
  for (const item of items) {
    let place;
    if (item === "gif" || item === "github") throw new Error(`--for does not know ${item}: readme makes a GIF for a README on GitHub, and --mb 10 without --for makes the video itself fit an issue there`);
    if (item === "all" || item === "shops") {
      for (const name of item === "all" ? SOCIAL : SHOPS) add(placeFor(name));
      continue;
    }
    // Only the places' own names: constructor or __proto__ is no place.
    if (Object.hasOwn(PLACES, item)) place = placeFor(item);
    else {
      const m = /^(\d{2,5})x(\d{2,5})$/.exec(item);
      if (!m) throw new Error(`--for does not know ${cut(item)}. It takes ${NAMES.join(", ")}, all, shops, or a size such as 1080x1350`);
      const width = Number(m[1]);
      const height = Number(m[2]);
      if (width % 2 || height % 2) throw new Error(`--for ${item}: width and height must be even, as H.264 in 4:2:0 needs`);
      if (width < 64 || height < 64 || width > 4096 || height > 4096) throw new Error(`--for ${item}: each side takes 64 to 4096 pixels`);
      if (width > 4 * height || height > 4 * width) throw new Error(`--for ${item}: a size takes a shape from 1:4 to 4:1`);
      place = { name: item, label: item, width, height, limits: {}, custom: true };
    }
    add(place);
  }
  if (out.length > MAX_PLACES) throw new Error(`--for takes at most ${MAX_PLACES} places in one run, not ${out.length}`);
  return out;
}

function placeFor(name) {
  const p = PLACES[name];
  return {
    name,
    label: p.label,
    width: p.width || null,
    height: p.height || null,
    ...(p.own ? { own: p.own } : p.shapes ? { shapes: p.shapes } : {}),
    ...(p.upright ? { upright: p.upright } : {}),
    limits: p.limits,
    safe: p.safe || null,
    shop: Boolean(p.shop),
    preview: p.preview || null,
    poster: p.poster || null,
    gif: Boolean(p.gif),
    whole: Boolean(p.whole),
    note: p.note || null,
    custom: false,
  };
}

// The megabytes, of a million bytes, a run can be asked to keep its files under.
const MB_LEAST = 0.5;
const MB_MOST = 10_000;
const askedMb = (mb) => typeof mb === "number" && mb >= MB_LEAST && mb <= MB_MOST;

// A place whose files are held to that many, where it does not take less by itself. The
// limit of its own stays beside that one (`own`), as a report names the place's page for it.
function heldTo(place, mb) {
  const { bytes = {} } = place.limits;
  const max = Math.round(mb * MB);
  if (bytes.max && bytes.max <= max) return place;
  const own = bytes.max ? { own: { max: bytes.max, source: bytes.source || null } } : {};
  return { ...place, limits: { ...place.limits, bytes: { ...bytes, max, hard: true, source: null, asked: mb, ...own } } };
}

// The safe area for text, as shares of the frame, where a place publishes
// one: Meta's guide for Reels ads, Google's sheet for ads on YouTube, the
// file TikTok gives its advertisers, whose 720 by 1280 are scaled here, and
// Pinterest's page. The pixels are those of a frame 1080 by 1920. An upright
// video on X or LinkedIn has Meta's margins, as neither publishes any, and
// the check says so. A shop's page lays nothing over a listing's video that
// it writes about.
const SAFE = {
  tiktok: { top: 240 / 1920, bottom: 660 / 1920, left: 120 / 1080, right: 120 / 1080, source: "tiktokEdges" },
  shorts: { top: 288 / 1920, bottom: 672 / 1920, left: 48 / 1080, right: 192 / 1080, source: "shortsEdges" },
  metaReels: { top: 0.14, bottom: 0.35, left: 0.06, right: 0.06, source: "metaReels" },
  pinterest: { top: 270 / 1920, bottom: 790 / 1920, left: 65 / 1080, right: 195 / 1080, source: "pinterest" },
};

function safeAreaFor(place) {
  if (place.safe && Object.hasOwn(SAFE, place.safe)) return { ...SAFE[place.safe], standIn: false };
  if (!place.custom && !place.shop && !place.preview && place.width && place.width * 16 === place.height * 9) return { ...SAFE.metaReels, standIn: true };
  return null;
}

module.exports = { PLACES, NAMES, SOCIAL, SHOPS, PREVIEWS, SOURCES, OWNERS, SAFE, READ, MAX_PLACES, parsePlaces, placeFor, heldTo, askedMb, MB_LEAST, MB_MOST, askedLines, LINES_LEAST, WHOLE_MOST, sized, wholeSize, othersPreview, sizeWords, shapeWords, shapeOf, safeAreaFor };
