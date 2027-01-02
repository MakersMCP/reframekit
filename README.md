<img src=".github/assets/icon.svg" alt="" width="72" height="72">

# reframekit

Turn one finished video into the version each place takes: 9:16 for TikTok, Reels and Shorts, 4:5 for the feeds, 1:1, 16:9 for YouTube, X and LinkedIn, what Etsy, Shopify, eBay, Google Shopping, Amazon, Trendyol and TikTok Shop take on a product's page, the App Store's app previews, a [GIF for a README](#a-gif-for-a-readme), and [the video itself under a size in MB](#the-video-itself-under-a-size). Give it all of the video or [a part of it](#use-a-part-of-it). In each shot the crop follows what moves, or the one thing you point at; a shot whose action or words are wider than the crop is shown whole on a blurred copy of itself instead. Each place's file is cut at a shot change to the place's length, kept under its file size limit and set to -14 LUFS, and gets a cover.

```json
{"video": "film.mp4"}
```

```bash
npx reframekit@latest --params-once job.json
```

The parameters go as one JSON object in a file, here job.json, which `--params-once` reads and, once reframekit takes the parameters, removes before any other work (a file it refuses, as a video given there by mistake, stays as it was, and the refusal says so), so the names of your files and folders stay off every command line, where other users of the machine can read them and a shell would act on them; the run is the same in bash, PowerShell and cmd.exe, as the file's name is yours. The absolute paths of your files and of the output folder can still stand on the command lines of the ffprobe and ffmpeg it runs, which take files by their paths. An assistant writes that file with its own file tool and never types a value from you, a page or a file into a shell. Each option is the member named by its flag without the two dashes, as `for` for `--for` or `"no-trim": true` for `--no-trim`; `video` is the video, and `command` is `check` for the check, with what it measures as `target`. People typing their own file names can give the same as flags, as Use it from the command line shows.

![One launch film in 16:9, 9:16, 4:5 and 1:1: the title shot padded, the logo shot cropped](.github/assets/formats.jpg)

A video is made in one shape and every place wants another. A crop from the middle cuts off whatever is not in the middle, a 16:9 film on TikTok shrinks to a band across the screen, a three minute cut is too long for X, a shop may take 15 seconds or 5 MB, and each app has its own limits for length, size and frame rate. reframekit reads the video once, finds its shots and where things move in each one, and plans a window for every shot and shape. It draws them all on `sheet.png` and writes them to `crop.json`, so you or your agent can look before anything renders and move a window that misses. Then it renders each place's file and checks it against the limits the place publishes.

By itself the crop follows motion, not faces. Nothing in it recognizes people or objects, so look at `sheet.png` before the files go out. When the picture should stay on one player, on the ball or on whoever speaks, [point at it](#follow-one-thing).

The clip can come from any video model, and [Wiro](https://wiro.ai/explore/image-to-video) has several.

## Use it with nothing to install

reframekit is one of the kits of [MakersMCP](https://github.com/MakersMCP/makersmcp), one MCP server that brings them all to your agent. MakersMCP is also hosted at `https://mcp.makersmcp.com/v1`, where reframekit's tools, `reframe_video`, `plan_reframe` and `check_place_limits`, run on makersmcp.com with nothing to install. Add that address to your AI app as a remote MCP server, which some apps call a custom connector. The first time, the app opens the MakersMCP sign-in in your browser: sign in with Google, GitHub or a code by email and allow the app, and if you are new, the same steps make your free account. There the tools take no paths on your computer: give them a file at a public https address or one an earlier job made, and they hand back links to the files they make, which anyone with the link can download for a limited time after the job ends, so save what you need right away. On makersmcp.com it runs on Ubuntu 24.04 with ffmpeg 9.0.2. The hosted MakersMCP has a Free plan and Pro, a paid plan with higher limits, and [makersmcp.com/setup](https://makersmcp.com/setup/) says which apps can sign in and what a free account gives. On your own machine reframekit stays free and open source, with no account and no key, as below.

## Requirements

- Node.js 22 or newer.
- ffmpeg and ffprobe 4.4 or newer, Ubuntu 22.04's 4.4.2 included. ffmpeg has to be a build made with `--enable-gpl`, as Ubuntu's is: cropdetect and eq, two of the filters it uses, come only in such a build, as libx264 does. To render the files, ffmpeg needs an H.264 encoder: libx264, the one every test has used, or VideoToolbox, OpenH264 or Media Foundation, which no test has run with; a plan and a check need none. The other filters it uses are ffmpeg's own, and so is the AAC encoder. `brew install ffmpeg` and `winget install ffmpeg` give a new enough one, and so does `sudo apt install ffmpeg` on Ubuntu 22.04, Debian 12 or newer. Set `FFMPEG_PATH` to use another build, as a whole path or a name on your PATH; given as a whole path, it also picks the ffprobe next to that ffmpeg. Set `FFPROBE_PATH` for an ffprobe other than that one or the `ffprobe` on your PATH. `LAUNCH_FILM_FFMPEG` and `LAUNCH_FILM_FFPROBE`, as launch-film reads them, work too. A relative path in the one a run reads, as `bin/ffmpeg`, is refused before any work, as the folder a program starts in would read it. A name, ffmpeg's and ffprobe's own or one a variable gives, is looked for only in the folders of PATH written as whole paths, and the program found is started by its whole path: an empty entry of PATH, `.` and any other relative entry are passed over, and so is the folder reframekit runs in, which Windows would look in first, so a program of that name in the folder you run it from, as among downloads, never runs. With no PATH set at all it is looked for in `/usr/bin` and `/bin`. So are `ps` and `lsof`, which reframekit asks elsewhere than on Linux and Windows whether a run is going on in a folder. Each program reframekit starts is given a PATH of those whole folders alone, so a program it starts in turn by its name, as a wrapper script does, is never one in the folder it starts in either. Before any work, a run checks that ffmpeg and ffprobe start and answer as ffmpeg and ffprobe; one that does not stops the run with what the system or the program said, and how to get one. One that gives no answer in two minutes, as even a working one can on a machine too busy or short of memory, stops the run too, and the message says to run it again. When the system is short of open files, processes or memory to start one, the run says so and what to do. The run then checks that ffmpeg has the filters it uses, and a render that it has an H.264 and an AAC encoder, and says what is missing. It does not check the version number ffmpeg gives, so an ffmpeg older than 4.4 that has them goes ahead, though no test has run on one.
- Linux, where it is tested with Node.js 22 and 24: on Ubuntu 22.04 with its ffmpeg 4.4.2, on Ubuntu 24.04 with its ffmpeg 6.1 and on GitHub's ubuntu-latest runner, on every push and before every release. This release has also run on Ubuntu 26.04 with ffmpeg 8.0 and 9.0. It is written for macOS and Windows as well: 0.2.4, as npm gives it, ran once on macOS 26 (arm64) and once on Windows Server 2025, on 2026-12-23, and the code of 0.3.1 with its `focus` once on macOS 15 (arm64) and once on Windows Server 2025 the same day.
- Room on the disk for the files of a run and those of the run before it, as the earlier files stay until the new ones are in place. Until a run ends, it also keeps a copy of an MPEG-TS or MPEG-PS (.ts, .mts, .m2ts, .mpg, .vob), or of Motion JPEG video in a file of its own, about as large as the video, in its hidden folder in the out folder. A file encoded again in two passes, as one over its place's size limit is, also takes x264's notes on the first pass until it is done, about 26 MB a minute of a 1080x1920 file at 30 fps, and twice that where that pass is made again.
- Memory for ffmpeg, more for a video of more pixels, for a 10-bit one, as a phone's HDR video is, and on a machine with more cores. For the places' files, from a 1920x1080 video, ffmpeg took about 0.6 GB on 2 cores and 1.5 GB on 24 to render a 1080x1920 file, the largest of them, as much for a minute of video as for six seconds, and from a 10-bit one about 0.65 GB and 1.6 GB. From a 3840x2160 video it took about 0.8 GB on 2 cores and 1.9 GB on 24, and from a 10-bit one 1 GB and 2.4 GB. A plan takes less: about 0.35 GB on 2 cores and 0.7 GB on 24 from that video, and 0.6 GB and 1.2 GB from the 10-bit one. A larger size given with `--for` takes more: a 3840x2160 file from that video took about 2 GB on 2 cores and 5.1 GB on 24, and from a 10-bit one 2.3 GB and 5.5 GB. These are ffmpeg 8.0's figures. It counts the cores it may run on, not a CPU quota: held to 2 CPUs by a quota, as `docker run --cpus=2` or a Kubernetes CPU limit sets one, on a machine with 24 cores, it took as much as on all 24, while held to 2 cores, as `taskset -c 0,1` holds it or `docker run --cpuset-cpus=0,1` holds a container, it took the 2 core figure. Ubuntu 22.04's ffmpeg 4.4.2 counts every core of the machine for its own decoding, whatever it is held to, and only x264 follows taskset and cpuset there. Held to 2 cores in a container on that machine, it took more than ffmpeg 8.0 on 2 cores for the places' files and for a plan of a 3840x2160 video. For the places' files it took about 0.65 GB from the 1920x1080 video and 0.75 GB from the 10-bit one, and 1 GB from the 3840x2160 video and 1.4 GB from the 10-bit one, a quarter to a third more. A plan of each of the last two took 0.55 GB and 0.95 GB, more than with ffmpeg 8.0, and still less than a render. A larger size given with `--for` was not measured there. Node's part grows with the length of the video: planning a one hour video took about 250 MB (see [Limits](#limits)).
- A run needs no network access, no browser and no API key: reframekit reads files on your disk, and nothing leaves your machine. Installing it needs the network, and `npx reframekit@latest` asks npm for the newest version each time it runs. There are no npm dependencies: ffmpeg reads and writes the video, and the rest is plain JavaScript.

## What you get

```
reframekit-film/
  tiktok.mp4         1080x1920, H.264 and AAC at -14 LUFS
  reels.mp4          the same picture; a copy of tiktok.mp4 when it fits both
  shorts.mp4         1080x1920
  youtube.mp4        1920x1080
  x.mp4              1920x1080, cut to 140 s when longer
  linkedin.mp4       1920x1080
  feed.mp4           1080x1350
  square.mp4         1080x1080
  tiktok-cover.jpg   a frame of each file, for its cover (one per file)
  crop.json          the window for every shot and shape, to edit
  sheet.png          every shot's frames with each shape's window drawn on them
  sheet-2.png        and on: twelve shots to a page, for a video of many shots
  look.png           a frame with a ruler and a number on each thing that moves
  look-2.png         and on: a page a shot, eight at most, from a plan
  followed.png       what the windows followed, where focus pointed at it
  formats.json       every file's size, length, loudness, cut and checks
  FORMATS.md         the same for people and agents, with each limit's source
```

- Shots come from the picture: hard cuts from ffmpeg's scene change scores on a small RGB copy, and dissolves where the picture before and after a moment differ far more than either side changes, once a change of light is taken out, so light that comes up over a picture as a camera's exposure settles splits no shot. A flash, where the picture turns and comes back within a quarter second (white frames, a camera flash fading back), is not taken for a cut, and neither is the start of a fade or of a slow camera move; one that starts all at once, as a whip pan, can be. launch-film's `film.timeline.json` next to a film gives its clips exactly, and they are its shots, as launch-film's own check takes them: a title that comes in inside a clip is no cut. easyscreenshotkit's `steps.json` next to a demo gives its pages, its page box and where the pointer pressed. `--cuts` gives them by hand, in place of all of these.
- In a shot the window holds still while what moves stays inside it, and glides with an eased start and stop when it does not. It keeps what moves whole first and centered second. In a shot where nothing moves it holds on the part with the most detail. In a demo it goes to each press and stays on the page, off the backdrop.
- A shot is padded when a crop would cut what matters: what moves spreads wider than the window while the camera holds still (two people far apart, a title flying in), or the detail does (the words of a slide or a page). The whole picture then sits on a blurred, darkened copy of itself, or on a color with `--pad`, or on the page background of an easybrandkit folder with `--brand`. A camera that pans is followed, not padded.
- The video is read as what it holds, told by its own first bytes and never by its name: MP4, MOV, 3GP, Matroska, WebM, AVI, WMV, FLV, MPEG-TS, MPEG-PS, MXF, DV, Ogg, GIF, APNG, animated WebP, IVF, Y4M, NUT, RealMedia, SWF, WTV, and MPEG-1, MPEG-2, MPEG-4, AV1 or Motion JPEG video in a file of its own. An animated WebP takes ffmpeg 9 or newer. A file of any other kind is refused with that list, and so are a still picture, a list of other files, such as an HLS playlist, a DASH manifest or an ffconcat list, whatever it is called, a named pipe and a device. A named pipe or a device given as `--crop`, `--cuts`, `--steps` or a check's `--captions` is refused too, but for what a shell hands over by `<(...)`. A video of another kind than an MP4 or a MOV is read behind an ID3v2 tag too, and an MP4 or a MOV behind one is refused, as ffmpeg can read it from the wrong place. ffprobe and ffmpeg are told which kind they open, so they open that one file and no other.
- Black bars around the picture are found and left out, though not of the video itself, a phone video stored sideways is turned upright and one in HDR or in Display P3 into ordinary color (see [Limits](#limits)), pixels that are not square are made square, and a frame rate that varies becomes a steady one at its fast rate, as a screen recording's scrolls need. A picture that ends more than half a second before its sound holds its last frame until the sound ends, in each file that runs that far, and `FORMATS.md` says which files and from when. A video whose container leaves out its length (a browser's recordings often do) is measured, from where its picture and sound start. An MPEG-TS or MPEG-PS (.ts, .mts, .m2ts, .mpg, .vob), or Motion JPEG video in a file of its own, is read from a copy in an MP4, made in the run's hidden folder as ffmpeg copies such a file, since it has no index to find a frame by: the sheet then shows each moment's own frame, and where its times jump back, or ahead by more than ten seconds, as where two recordings were joined, the parts come back to back. The copy takes as much room as the video until the run ends.
- Places that need the same picture share one encode, and one whose file size limit it is over gets a file of its own: TikTok, Reels and Shorts get one file when the video fits all three, and with `--mode fit`, so do places of any shape whose frames fit the picture at the same size, as the 9:16, 4:5 and 1:1 frames fit a 16:9 picture.
- A file too long for its place ends at the last shot change that keeps at least 70% of the time allowed, or at the limit with a half second fade when no shot change is near, and at no shot change that would leave it shorter than its place takes. It ends a tenth of a second under its place's limit at the latest, so a shot change on the limit, as one on a round second can be, or on the frame just after it, where a cut on a round second falls in a video at 29.97 fps, ends it just before that change. A file over its place's size limit keeps its picture where that has room beside a smaller sound, and is encoded again in two passes at the bit rate that fits where it has not, up to five times. One under its least size (LinkedIn takes 75 KB at least, more than a short still title card comes to) is encoded again at a steady bit rate that reaches it with what its sound takes, up to three times; `FORMATS.md` says what it came to.
- The sound of each place's file is set to -14 LUFS (`--lufs`) with ffmpeg's loudnorm in two passes, true peaks under -1 dBTP, as stereo AAC at 48 kHz, and it lands on its frame, also where the picture and the sound start at different moments in the file, as in an MPEG-TS from a camera. Each file's sound is measured again and set again when it missed: a peak over -1 dBTP, or a loudness more than half a unit off, as sound with sharp clicks in a quiet room comes out. `FORMATS.md` gives what each file measured. Sound raised by more than 30 dB to reach the target, as a recording of little but room tone is, gets a note with what it measured, since its hiss is raised as much; sound under -70 LUFS is taken for silence and left as it is. A sound track that holds nothing, as some recorders leave one, counts as none.
- A sound on one side alone, as a microphone on one input of an audio interface is recorded, is on both in the files, and so is one whose two sides take each other away on a phone's one speaker, as a cable wired the other way round gives them. A side counts as empty where it is 20 dB or more under the other, and a note says so.
- A video with more than one sound track gives every file all of them that a player plays together, each as loud beside the others as in the video, one that was on one side alone then on both. A Mac's recorder can write the computer's sound on one track and the microphone on another, and a place that takes the first alone loses the voice. The run says which tracks the files have, and of several how loud each is; `--sound-tracks 2`, or `1,2`, takes the ones you name.
- Every MP4 has its index before its media and no edit lists, as Instagram's API asks and YouTube recommends.

## The places

| Place | File | Length | File size | From |
| --- | --- | --- | --- | --- |
| TikTok | 1080x1920 | 3 min (TikTok gives some accounts 5 or 10) | 4 GB | [TikTok's media requirements](https://developers.tiktok.com/doc/content-posting-api-media-requirements) |
| Instagram Reels | 1080x1920 | 3 s to 15 min (over 3 min not recommended to people who do not follow the account) | 300 MB, 25 Mb/s | [Instagram's Graph API reference](https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media) |
| YouTube Shorts | 1080x1920 | 3 min, square or vertical (over 1 min blocked while a Content ID claim on it is active) | 256 GB | [YouTube Help on Shorts](https://support.google.com/youtube/answer/15424877) |
| YouTube | 1920x1080 | 15 min (12 hours once the account is verified) | 256 GB | [YouTube Help on long uploads](https://support.google.com/youtube/answer/71673) |
| X | 1920x1080, or the video's shape, 1:2.39 at most, where it is not wider than high | 2 min 20 s without a subscription | 512 MB | [X Help Center](https://help.x.com/en/using-x/x-videos) |
| LinkedIn | 1920x1080, or the video's shape, 1:2.4 at most, where it is not wider than high | 3 s to 15 min | 75 KB to 5 GB | [LinkedIn Help](https://www.linkedin.com/help/linkedin/answer/a548372) |
| Feeds (4:5) | 1080x1350 | as Reels | as Reels | Instagram's limits, the strictest of the feeds |
| Square | 1080x1080 | | | general checks only |
| Pinterest | 1080x1920 | 4 s to 5 min | | [Pinterest Help on Pin specs](https://help.pinterest.com/en/article/review-pin-specs) |

And the shops, each for the video on a product's page. Where a shop's page names no shape, the file keeps the video's, 1080 px on its short side and at most 1920 px on its long one, as an upright or a square video does on X and LinkedIn. For a wide file of such a video, padded or cropped, give the size, `1920x1080`, in `--for`. YouTube's stays wide: up to three minutes an upright video there is a Short, a place of its own.

| Shop | File | Length | File size | From |
| --- | --- | --- | --- | --- |
| Etsy | the video's shape, 1:2 to 2:1 | 5 to 15 s | 100 MB | [Etsy Help on listing videos](https://help.etsy.com/hc/en-us/articles/360053206073) and [on making a listing](https://help.etsy.com/hc/en-us/articles/115015628707) |
| Shopify | the video's shape | 10 min | 1 GB | [Shopify Help on product media](https://help.shopify.com/en/manual/products/product-media/product-media-types) |
| eBay | the video's shape | about 1 min, which it recommends | 150 MB | [eBay Help on listing videos](https://www.ebay.com/help/selling/listings/creating-managing-listings/adding-video-listing?id=5272) |
| Google Shopping (Merchant Center) | the nearest of 9:16, 16:9 and 1:1 | 6 s to 4 min | 500 MB | [Google's product data specification for videos](https://support.google.com/merchants/answer/15216925) |
| Amazon | the video's shape | 1 to 12 min | 5 GB | [Amazon on product videos](https://sell.amazon.com/blog/amazon-product-video) |
| Trendyol | 1080x1920 | 8 to 60 s | 500 MB | [Trendyol's page for sellers on videos](https://akademi.trendyol.com/satici-bilgi-merkezi/detay/video-merkezi) and [its page for developers](https://developers.trendyol.com/v2.0/docs/video) |
| TikTok Shop | 1080x1080 | 20 to 60 s, which it recommends | 5 MB | [TikTok Shop's page on listings](https://seller-us.tiktok.com/university/essay?knowledge_id=7073362639816491) and [its API](https://partner.tiktokshop.com/docv2/page/6502fc8da57708028b42b18a) |

A video is not cut to the minute eBay only recommends: its file keeps its length, and the check says so. TikTok Shop's 60 seconds are a recommendation too, but a video over 66 seconds is cut to them, as more would look poor in 5 MB. A file made again for so small a limit has its sound at 128 kb/s. A video under a minute is only warned about for Amazon, whose page also says that most videos that do well last 30 to 90 seconds. `all`, which a run without `for`, `mb` or `resolution` makes, stands for the first eight; `shops` stands for the seven shops; Pinterest, the App Store's three, `readme`, the [GIF for a README](#a-gif-for-a-readme), and `whole`, [the video itself](#the-video-itself-under-a-size), are asked for by their names.

And the App Store's app previews, the videos before the screenshots on an app's page, each asked for by its name:

| App preview | File | Length | File size | From |
| --- | --- | --- | --- | --- |
| `appstore-iphone` | 886x1920 or 1920x886 | 15 to 30 s | 500 MB | [Apple's specifications](https://developer.apple.com/help/app-store-connect/reference/app-information/app-preview-specifications/) |
| `appstore-ipad` | 1200x1600 or 1600x1200 | 15 to 30 s | 500 MB | the same page |
| `appstore-mac` | 1920x1080 | 15 to 30 s | 500 MB | the same page |

App Store Connect refuses a preview over any of these, and a recording as it comes off a device mostly breaks several: a phone's has up to 60 frames a second and a size of its own, and one of a simulator has no sound track. So each file has exactly the size above, upright or lying as the recording is, 30 frames a second at most (every second frame of a video at 60, while the other files of the run keep all of them), H.264 at the level Apple asks for and at most its 12 Mb/s (a screen that stands still takes far less), and stereo sound to its end, a silent track where the recording has no sound. A longer recording is cut at a shot change that leaves 15 seconds or more; to choose the seconds yourself give [`--from` and `--to`](#use-a-part-of-it). Apple asks for a recording of the app on the device the preview is for, so make each from its own: a phone's loses much of its picture in an iPad's preview or gets wide borders, and the run says so. A Mac's screen, an 11-inch iPad's and that of an iPhone with a Home button have another shape than their own preview, so a crop leaves out some of the app's edges: the run says how much, and `--mode pad` shows all of it. The cover is the frame at 5 seconds, which App Store Connect shows until you choose another there. `reframekit check preview.mov --for appstore-iphone` says of any file which of the rules it breaks, one an editor saved as ProRes 422 HQ too. It counts the frames of a file's fastest second too, as App Store Connect [refuses](https://sarunw.com/posts/how-to-fix-the-frame-rate-of-your-app-video-preview-is-too-high/) one that goes over 30 for a while though its average is under it.

Each page was read on 2026-11-07, 2026-12-23, 2026-12-27, 2026-12-28 or 2026-12-29, `FORMATS.md` gives the days of those a run used, and only a place's own pages count for these limits: guides on the web disagree. One rule is from elsewhere: Apple's page does not say that a preview has to have a sound track, and [sarunw.com](https://sarunw.com/posts/how-to-fix-app-preview-contains-unsupported-or-corrupted-audio/) explains the error App Store Connect gives over one without. Where two of a place's pages disagree the stricter one is kept, as for X, whose API page gives 20 minutes, and for Etsy, one of whose pages takes 3 seconds. A MB is read as a million bytes and a GB as a billion, the stricter reading too. Frame rates, sizes, codecs and the MP4's layout are checked as well; `FORMATS.md` lists every limit with its page.

## Use it with your agent

reframekit ships as an [Agent Skill](https://agentskills.io). Install it once and your agent runs it by itself when a video has to go somewhere in another shape:

```bash
npx skills add MakersMCP/reframekit
```

That covers Claude Code, Codex, Cursor and the other agents the [`skills`](https://github.com/vercel-labs/skills) CLI supports. In Claude Code you can add it as a plugin instead:

```
/plugin marketplace add MakersMCP/reframekit
/plugin install reframekit@reframekit
```

or from a shell:

```bash
claude plugin marketplace add MakersMCP/reframekit
claude plugin install reframekit@reframekit
```

In Codex it is a plugin as well, in two steps:

```bash
codex plugin marketplace add MakersMCP/reframekit
codex plugin add reframekit@reframekit
```

In GitHub Copilot CLI it takes the same two steps:

```bash
copilot plugin marketplace add MakersMCP/reframekit
copilot plugin install reframekit@reframekit
```

In Pi it is one package:

```bash
pi install npm:reframekit
```

In DeepSeek Harness it is a plugin of a profile, here of `web`:

```bash
dsh plugin --profile web add reframekit
```

Then ask as usual:

> Make the TikTok, Reels and square versions of launch.mp4

or

> Make a vertical video of match.mp4 that stays on the goalkeeper

or

> Make a Reel of talk.mp4 from 12:30 to 13:15

or

> Make the App Store preview for the iPhone from recording.mov, the 25 seconds from 0:12

or

> Make a GIF for my README from recording.mov, 0:55 to 1:20, under 3 MB

or

> Make recording.mov small enough for an issue on GitHub, under 10 MB

For the goalkeeper your agent has a plan show it what moves where, points at the goalkeeper and looks at what was followed. It asks you only when several things fit what you said.

The skill carries its own script, so it installs nothing else and needs no API key, and has your agent run it with `--params-once`, as above.

## Use it from the command line

```
npx reframekit@latest <video> [options]
npx reframekit@latest <video> --plan [options]
npx reframekit@latest check <folder|formats.json|file.mp4|file.gif> [options]
npx reframekit@latest --params - | --params-once <file> | --params <file>

Options:
  --for <places>     any of tiktok, reels, shorts, youtube, x, linkedin,
                     feed, square, or all of these (the default without
                     --mb and --resolution); the shops
                     etsy, shopify, ebay, google-shopping, amazon, trendyol,
                     tiktok-shop, or all of them with shops; pinterest; the
                     App Store's app previews appstore-iphone,
                     appstore-ipad and appstore-mac; or a size such as
                     1080x1350, comma separated, 12 at most. etsy, shopify,
                     ebay and amazon keep the video's shape, and so do x and
                     linkedin where it is not wider than high: give
                     1920x1080 for a wide file of such a video. readme,
                     alone, makes a GIF, and whole, alone, the video itself
  --mode <mode>      follow (default), center, pad (the whole picture on a
                     blurred copy or a color) or fit (keep the picture's
                     shape, only fit each place's limits)
  --pad <what>       behind a padded picture: blur (default), black, white,
                     a color like '#0f172a' (quoted, or the shell drops it)
                     or 0f172a, or brand (needs --brand)
  --brand <path>     an easybrandkit folder, its brand.json or _brand.yml:
                     padded pictures sit on the page's background color
  --crop <file>      render the windows of an edited crop.json; those of a
                     shape it has none of are planned for its shots
  --cuts <list|file> the shot changes, as seconds (3.2,7.5) or a JSON file:
                     seconds, { "fps", "cuts" }, a launch-film timeline or
                     easyscreenshotkit's steps.json; they replace the cuts
                     found, so give them all (default: found)
  --steps <file>     easyscreenshotkit's steps.json, for a demo whose
                     steps.json is not next to it
  --close <size>     how large the window is where focus points: medium
                     (default), near, wide (the largest window of the
                     shape) or its height in lines of the video, e.g. 480
  --steady <time>    how calm it moves there: 0.2 to 3 seconds of smoothing
                     (default: 0.6)
  --look <times>     the moments look.png shows, up to 8, e.g. 3,12.5
                     (default: one of each shot)
  --from <time>      the part of the video to use: where it begins and where
  --to <time>        it ends, as a player shows them, e.g. 12:30 and 13:15.
                     One alone goes to the video's end, or from its start.
                     Every other time, given or written, counts from the
                     video's own beginning too
  --seconds <time>   keep at most this long in every file, cut at a shot
                     change, e.g. 30 or 1:30
  --no-trim          never cut a file to a place's length; say it is over.
                     A GIF is cut to a minute without it, and may have 3
  --lufs <n>         loudness target, -40 to -5 (default: -14, and for the
                     video itself the level it has)
  --sound-tracks <n> which of the video's sound tracks to use, such as 2, or
                     1,2 for two as one (default: those a player plays
                     together)
  --fps <n>          frame rate of the files, 10 to 60 (default: the
                     video's, kept between 23 and 60, and for the video
                     itself its own, 60 at most); an app preview's is 30 at
                     most. Of a GIF: the most frames a second it has,
                     5 to 50 (default: 25), as its size allows
  --cover <time>     the moment the covers show (default: picked, and
                     5 seconds into an app preview)
  --mb <n>           the most megabytes each file may weigh, 0.5 to 10000,
                     where its place does not take less; without --for the
                     video itself is made, as with --for whole. Of a GIF:
                     0.5 to 10 (default: 5)
  --resolution <n>   of the video itself, which it makes alone too: the most
                     lines its picture may have, counted on its shorter
                     side, such as 1080p or 720p, 144 to 4096 (default: its
                     own)
  --area <place>     of a GIF: the part of the picture it shows, in the
                     video's pixels, its left and top edge and then its
                     size, such as '700,60 2080x1580' (default: all of it)
  --waits <time>     of a GIF: the most seconds a wait in the recording
                     stays, where nothing changes but a caret, a spinner or
                     a counter, 0.3 to 30 (default: all of them)
  --skip <times>     of a GIF: stretches of the video to leave out, such as
                     19-22.5 or 1:05-1:20,1:31-1:34
  --out <dir>        where to save (default: ./reframekit-<video name>, or
                     ./reframekit-gif-<video name> for a GIF and
                     ./reframekit-whole-<video name> for the video itself,
                     with the part's times, as -12m30s-13m15s). A folder of an
                     earlier run of the same video is used again: the files
                     this run makes are replaced, the other places' files
                     kept, and a crop.json edited by hand is only rendered
                     with --crop, never planned over
  --plan             only plan: crop.json, sheet.png, look.png and
                     FORMATS.md, no MP4. Of a GIF: sheet.png with moments
                     of the video, to choose --from and --to by, and
                     look.png with a ruler, to choose --area by
  --json             print formats.json (or crop.json, or check.json)
  --dry-run          check the arguments and the folder, and say what would
                     be made or why the run would stop, without reading
                     the video or starting ffmpeg
  -h, --help         show this help
  -v, --version      show the version

Check options:
  --for <places>     the places to check a lone MP4 against (default: the
                     places of its shape; a GIF's is readme); with a folder,
                     only these
  --captions <file>  an ASS, SRT or WebVTT file burned into the video: its
                     timing is checked, and an ASS file's text against
                     each 9:16 place's safe area
  --out <dir>        where CHECK.md and check.json go (default: the folder
                     checked, or reframekit-check-<name> next to an MP4)
  --json, --dry-run  as for a run: print check.json, or say where CHECK.md
                     would go, or why the check would stop, measuring nothing
  It exits with 1 when a file fails a place's limits.
```

The options can come as one JSON object instead, alone on the command line: `--params -` reads it from stdin, `--params-once <file>` from a file it removes once it takes the parameters, before any other work, and leaves as it was when it refuses them, as the refusal then says wherever a file was there to leave, and `--params <file>` from a file it keeps, as a job file of your own. Its members are `command` (`reframe`, the default, or `check`), `video`, `target` (what a check measures), `plan` and each option by its flag's name without the two dashes, a value as text, `for` as text or a list of places, `from`, `to`, `seconds`, `cover`, `lufs`, `fps`, `close`, `steady`, `look`, `sound-tracks`, `mb`, `resolution` and `waits` as text or a number (a time as that many seconds), `look` and `sound-tracks` as a list too, and a switch as true or false, so `{"video": "film.mp4", "for": ["tiktok", "square"], "lufs": -16, "plan": true}` is `film.mp4 --for tiktok,square --lufs -16 --plan` and `{"command": "check", "target": "reframekit-film", "captions": "captions.ass"}` is `check reframekit-film --captions captions.ass`. `focus`, the points of [Follow one thing](#follow-one-thing), is a member only and no flag. A member no option has, `help`, `version` and a value of another kind are refused with exit code 2, in the words the flag's own refusal uses, on one line with no usage after it, as are, before the text is parsed, a text that is not UTF-8, a list at its top, an object nested more than 8 levels deep, one of more than 64 members and one of more than 65,536 values in all, which no parameters reach, and, right after it is parsed, a text, a number, true, false or null at its top; asked for JSON (`"json": true`, or `--json` before any `--`), a refusal goes to stdout as JSON too, after flags as well since 0.2.0, but a refusal of the file of parameters or of its text, made before the object is read, goes to stderr only, as its `json` is not read then. stdin is read to its end within 120 s and 64 MiB, and never from a terminal; a file only as a regular file of 64 MiB at most, not a link, owned by the user who runs reframekit (on Windows the owner is not checked); a `--params-once` file is not taken either where the way to it goes through a link that leads out of the folder reframekit runs in, that another user of the computer made in a folder that is not theirs, or that cannot be followed to its end, nor by a name with a `..` after a link, which leads to another file than it reads as, as the run would remove a file wherever that link leads: give it by its real path, or keep it with `--params`, which removes nothing and goes through any link, and where the link cannot be followed give a file that is not below it; and a `--params-once` file that has a second name (a hard link), that is replaced or written anew while it is read, or that cannot be removed refuses the run, and is left as it was, or, where its name was taken again meanwhile, or on a disk without hard links (FAT, exFAT), where it cannot be linked back, beside it under the private name the refusal gives. A file named `.<name>.params-` and 32 hex digits beside a file of parameters, `<name>` its name or the start of a long one, that no refusal named holds the parameters of a run killed in the instant of their removal, and is safe to remove; one that a refusal named can hold another file, put at that name in the instant of the removal, so look at it first; "has another name too" means the file has a second name, a hard link elsewhere or, on NTFS, the short DOS name Windows gives a long name: write the parameters to a new file, or keep this one with `--params`. A value from the parameters is never read as an option, so a video named `-h` or `--out=x` is that video. Before any other check, a path of more than 4095 bytes, which names no file, as Linux's PATH_MAX of 4096 counts the NUL that ends a path, `--for` of more than 4096 bytes and `--cuts` given as seconds of more than 1 MiB are refused, a flag's value as the parameters', where a word of a command line could hold 128 KiB and the parameters hold 64 MiB. The paths are held closer still before any work, as the next part of [Limits](#limits) says. `--` ends the options on the command line: the word after it is the video, or what a check measures, so a name that starts with a dash, or a video named `check`, can follow it, where 0.1.5 refused `--` and took `-h`, `--help`, `-v` and `--version` for the help and the version wherever they stood. Before it they still are, and any other name that starts with a dash is refused as an option reframekit does not know, but a lone `-`, which is a video of that name.

Quote a color that starts with `#`, as `--pad '#0f172a'`: a shell takes an unquoted `#` for the start of a comment and drops the rest. In the parameters it is text like any other, as `"pad": "#0f172a"`.

Some runs, typed with the names of your own files:

```bash
npx reframekit@latest film.mp4 --for tiktok,reels,square
npx reframekit@latest demo.mp4 --plan
npx reframekit@latest demo.mp4 --crop reframekit-demo/crop.json --out reframekit-demo
npx reframekit@latest clip.mp4 --for shorts --seconds 59
npx reframekit@latest talk.mp4 --from 12:30 --to 13:15 --for reels
npx reframekit@latest recording.mov --from 0:12 --to 0:37 --for appstore-iphone
npx reframekit@latest recording.mov --from 0:55 --to 1:20 --for readme --mb 3
npx reframekit@latest recording.mov --mb 10
npx reframekit@latest talk.mp4 --for feed --mode pad --brand easybrandkit-acme.com
npx reframekit@latest check reframekit-film --captions captions.ass
```

Installed globally (`npm install -g reframekit`), the command is `reframekit`. npx keeps the copy an earlier run fetched, so `npx reframekit@latest` is how you get a newer version. What a run needs is under [Requirements](#requirements).

Set `REFRAMEKIT_DEBUG=1` to see each ffmpeg and ffprobe command as it starts and the numbers behind every window.

## Use a part of it

`--from` and `--to` take a part of the video, such as the goal out of a match or a clip out of a talk: `{"video": "talk.mp4", "from": "12:30", "to": "13:15", "for": "reels"}`. Each is a number of seconds or a time as a player shows it, and one alone goes to the video's end, or from its start. A part lasts half a second at least. Each file begins with the frame a player shows at `from` and ends with the one before `to`, where the picture does not fade and the sound does over a hundredth of a second, so it does not click. Where the shot changes within 0.4 s of either end, the files open or close with a flash of another shot, and a note gives the second that leaves it out. A place's length and `--seconds` hold for the part.

- Every other time counts from the video's own beginning: those you give, as in `focus`, `look`, `cover` and `cuts`, and those reframekit writes, on its pages, in `crop.json` and in `FORMATS.md`. So a second read off a page goes back in as it stands. Only the files made begin at 0.
- reframekit reads the part alone, so half a minute out of an hour takes about as long as a video of half a minute. One thing has it read more: a point of `focus` given for a moment before the part, which counts while its shot goes on, is followed from its own second.
- For several clips out of one video, run it once for each with its own times. Or plan all of the video once, look at the windows and move those that miss, then render each clip with that plan and its own times, as `--crop reframekit-talk/crop.json --from 12:30 --to 13:15`. The windows are those of the plan: where one still misses, move it there and render the clip again, which replaces the clip, unless the `crop.json` in the clip's own folder was changed by hand. A part that reaches out of what a `crop.json` was planned for is refused.
- Without `--out` the folder is named for the part, as `reframekit-talk-12m30s-13m15s`, and a folder that holds another part, or the whole video, is not written over.

## Follow one thing

Where several things move, the crop goes where most of it happens. `focus` has it stay on the one you mean, as a player, the ball or whoever speaks, and as close as you like. It takes a second of the video and a place in its picture, so first have a plan show you both.

1. Plan, with `"plan": true`. `look.png` shows a frame of the video with a ruler in the video's pixels along its edges and, where the camera stands still, a number on each thing that moves in that shot, up to 12 a page; where more move, the run says how many smaller ones have none. A video of more shots gets a page for each, `look-2.png` and on, eight at most, and the numbers run on from page to page. The run and `FORMATS.md` give each number's point, its second and its place as `focus` takes them, and its size.
2. Plan again with `focus`, the point the page gives for that thing. An agent takes it by itself when one thing fits what you asked for, and shows you the page and asks for the number when several do:

   ```json
   {"video": "match.mp4", "for": "tiktok", "plan": true, "focus": ["3 670,511"]}
   ```

3. Look at `followed.png`: small squares of the picture around what was followed, each with its second and a box. A dashed box with a question mark is where reframekit was not sure, and the run and `FORMATS.md` name those seconds. Where a square shows something else, plan again with one more point: a second at which the right thing stands clear of others, and where it is then. The run names one where it can. `"look": "7.3"` draws the page of the second you need, up to 8 of them.
4. Render the plan with the parameters it printed, as after any plan. They need no `focus`, as `crop.json` holds the windows.

A point says what to look at from its second on, within its shot. The first one of a shot counts from the shot's start, so take a moment where the thing stands clear of others. A later point on something else has the window glide there and arrive at its second. The glide takes up to 1.3 seconds, more the farther it goes, and the run says when it starts, so to hold a place until 10 s give the point after it at 11.3. A later point on the same thing keeps it from being taken for another. `focus` takes a list of them, up to 40:

```json
"focus": [{"at": 3, "x": 670, "y": 511}, {"at": 7.3, "x": 1420, "y": 560, "w": 90, "h": 210}, {"at": 12, "x": 960, "y": 300, "hold": true, "close": "wide"}]
```

- `at` is the second, and `x` and `y` are the middle of the thing in the video's pixels as it is shown, as the ruler counts them.
- `w` and `h` are its size. Without them reframekit finds the outline by itself only where the camera stands still and the thing moves in the shot. Elsewhere it follows a square around the point, 12% of the picture's shorter side, says so, and asks for them. Give them too where a box on the page holds more than the thing, as two players one behind the other: without its size the wrong one can be followed there, and nothing says so.
- `hold` keeps the window on that place, whatever moves there. To zoom in from a second on, hold the picture's middle first with `close` at `wide`, and give the place 1.3 seconds after the zoom should start. In a 1280x720 video `[{"at": 0, "x": 640, "y": 360, "hold": true, "close": "wide"}, {"at": 3.3, "x": 0, "y": 719, "hold": true, "close": "near"}]` shows the largest window until about 2 s and is on the picture's bottom left corner at 3.3 s; a corner can be given as `x` and `y`. The largest window is the whole picture only where the place has the video's shape, as `youtube` has here. In 9:16 it is the middle of the picture at its full height, 406 of the 1280 pixels across.
- `close` sets how large the window is for that point, and as an option of its own for all of them: `medium` (the default) lets the thing fill about a third of the window, `near` about 60%, `wide` takes the largest window of the shape, and a number is the window's height in lines of the video, 16 at least, such as 480. A place held without a size has nothing to fill the window, so there `medium` is 60% as wide as the largest window and `near` 35%. The window holds the whole thing with some room around it wherever a window of the shape can, and is not made smaller than what is drawn 4 times as large as filmed. In a small video the largest window can be drawn larger than that already, and then it is the one taken. The run says where that changed what you asked for.
- `steady` says how calmly the window moves: the seconds it smooths over, 0.2 to 3 (default 0.6).

A point can also be one text, as a plan prints it: its second and its place, then its size, `hold` and `close` where it has them. `"focus": ["3 670,511", "7.3 1420,560 90x210", "12 960,300 hold wide"]` is the list above.

A shot without a point is planned as without `focus`, and nothing is looked for again after a cut, so give a point for each shot the thing is in.

## Move a window

`crop.json` holds every shot and, for each shape, its window: its mode and its path, each point the second and the x and y of the window's top left corner in the video's own pixels, and, where the window changes its size, its width there, 16 pixels at least.

```json
{
  "n": 3,
  "start": 8.4,
  "end": 12,
  "windows": {
    "9:16": { "mode": "follow", "w": 608, "h": 1080, "path": [[8.4, 656, 0], [9.6, 656, 0], [10.4, 980, 0], [12, 980, 0]], "keeps": 0.96 },
    "1:1": { "mode": "pad" }
  }
}
```

One point holds a window still and more points glide through them. Set `mode` to `pad` to show a shot whole or to `follow` to crop it, and make `w` and `h` smaller in the same shape to zoom in. To zoom within a shot, give a point a fourth number, the window's width at that moment, `w` at most: `[10.4, 980, 200, 304]` is a window half as wide as the one above by 10.4 s, and a later point without it goes back to `w`. The height follows from the shape. To crop part of a shot and pad the rest, split it into two shots, each at least 0.4 s long with its own windows. `keeps` is the share of what moves that stays inside the window.

Then render it again with the parameters the run printed, which `FORMATS.md` gives too: write them to a new file and run them with `--params-once`, from the folder the run was started in. They give the video, crop.json, the folder and the brand kit by their paths from that folder, each after `./`, or `../` where it leads out of that folder (`.\` and `..\` on Windows, where a file on another drive keeps its whole path), so they name none of the folders above that one and no name reads as an option, and carry the part of the video the run was of and the options of that run that crop.json does not hold (`pad`, `brand`, `seconds`, `no-trim`, `lufs`, `sound-tracks`, `fps` and `mb`), so the files come out as before with the new windows, such as `{"video": "./film.mp4", "crop": "./reframekit-film/crop.json", "for": "tiktok,square", "out": "./reframekit-film", "lufs": -16}`. The run and FORMATS.md also say which program to give them to, the way you ran it: npx with the version that ran, node with the script's path, or `reframekit` when installed globally, as `reframekit --params-once job.json`. A name stands in no command a shell reads that way, whatever it holds, so a file named with a `$`, a backtick, a `%` or an `&` runs nothing in bash, PowerShell or cmd. Rendered for fewer places than it was planned for, crop.json keeps the windows of the other shapes as they were. Given a place of a shape it has no windows of, a `--crop` run plans that shape's windows for crop.json's shots and keeps the rest; add `--plan` to look at them before anything renders.

## The video itself, under a size

An issue, a chat or a mail takes no file over so many MB. Give `mb` alone, and the video itself is made to fit:

```json
{"video": "recording.mov", "mb": 10}
```

`whole.mp4` is all of the video, nothing cropped or padded and its sound at the level it has, unless `lufs` sets another, in H.264 and AAC, under 10 MB. It is made in high quality first. Where that weighs more and its picture has room beside a smaller sound, the sound alone is made again, and else the file, in two passes at the bit rate that fits, up to five times. The picture keeps its own size in pixels while the megabytes hold it. Where they would leave it in blocks, or the file is over them five times, it is made smaller, in its shape, and the run says to what: a minute of a code editor recorded at 2876x1750 is about 1440x880 in 1 MB, and its lines can be read. It keeps its frame rate, 60 at most, and gets a steady one where it varies. The sound takes a quarter of the bits at most, more where the picture leaves it some, and never less than 64 kb/s. A subtitle track is not in the file, and a note says so.

- [GitHub takes a video of up to 10 MB](https://docs.github.com/en/get-started/writing-on-github/working-with-advanced-formatting/attaching-files) in an issue, a pull request or a comment of a repository on a free plan, and up to 100 MB on a paid one. A MB is a million bytes here, so the file also passes where a page counts 1,048,576 to one.
- A video that fits by itself and is H.264 with AAC in an MP4 or a MOV already needs no new file: the run says in a note that it can go as it is, as it holds more than a file made anew from it, or that it says where it was filmed, or has a camera's own data that can, which no file of this kit has.
- A long video in a few MB looks poor. `from` and `to` take [the part that matters](#use-a-part-of-it), which keeps more of its quality in the same megabytes, and `"fps": 30` leaves more for each picture of a recording at 60. Where a size cannot hold a video of that length at all, the run stops and gives the size that would do and the length that fits.
- `"resolution": "1080p"` gives the picture 1080 lines at most, counted on its shorter side, so an upright video of 2160x3840 becomes 1080x1920. It goes with `mb` or alone, and spares most of the time a 4K video takes. A smaller picture stays as it is. An older phone may play no picture of more than 1080 lines, or of 1080 at 60 frames a second: `resolution` and `"fps": 30` are for one too.
- `"for": "whole"` without `mb` makes the same file with no most size: an MP4 that browsers, phones and computers play, out of a WebM, an MKV, a ProRes or HEVC recording, or a phone's HDR video, which gets ordinary colors. It can weigh more than an HEVC or a WebM video did.
- `mb` beside places holds each of their files to that size, where the place does not take less by itself: `{"video": "film.mp4", "for": "tiktok,square", "mb": 25}`. A place's picture keeps the size the place takes, so a few megabytes can leave it in blocks: a note says so then, with the megabytes that would do.

The whole video is made in a run and a folder of its own, `reframekit-whole-recording`, which holds `whole.mp4`, `whole-cover.jpg`, a frame of it that shows what the size left of the picture, and the reports. `"cover": 12.5` takes the frame at that second. No window moves in it, so options for windows are refused with it, and so is `plan`. A side of an odd number of pixels loses its last row or column, as H.264 takes even ones, and a picture over 4096 pixels a side is made smaller to that, with a note.

## A GIF for a README

`readme` makes a GIF of a screen recording, for the README of a repository, an issue or a pull request, in a run of its own:

```json
{"video": "recording.mov", "for": "readme", "from": "0:55", "to": "1:20", "mb": 3}
```

```
reframekit-gif-recording-55s-1m20s/
  readme.gif         as wide, as sharp and as smooth as 3 MB allow
  sheet.png          pictures of the GIF, each with its second there and the video's
  look.png           the fullest of them, as large as a README has it
  formats.json       its size, frames a second, length, waits and checks
  FORMATS.md         the same, with the line to paste into README.md
```

You say what it may weigh, and reframekit finds the width and the frames a second that fit. It draws the part small first, since nothing but drawing it tells what a recording weighs as a GIF: a second of typing takes about a hundredth of what a second of a changing page does. Then it draws the GIF and holds it to its size while it does. It goes round without end and stands on its last picture for a second. A window of a desktop comes out up to 1700 pixels wide, twice what a README shows, so its letters are sharp on a fine screen, and a phone's screen up to 640, for a line in the README that shows it 320 wide.

- `mb` is the most megabytes it may weigh, 0.5 to 10, and 5 unless given. [GitHub takes a picture of up to 10 MB](https://docs.github.com/en/get-started/writing-on-github/working-with-advanced-formatting/attaching-files) in an issue, a pull request or a comment. A page made of many MB opens slowly on a phone, so less is better.
- `area` is the part of the picture it shows, in the video's pixels: its left and top edge, then its size, as in `"area": "700,60 2080x1580"`. A README is about 850 pixels wide, so a whole desktop window ends up with small letters there, and the part the demo happens in reads better.
- `waits` is the most seconds a wait in the recording stays: a stretch where nothing changes, or no more than a caret, a spinner or a number that counts by itself, as a clock does. `"waits": 1` leaves one second of each and all the rest at its own speed: a shorter GIF, and no sharper, as a wait weighs next to nothing. What was not on the screen before ends a wait, and so does a number someone presses up. The recording's last picture stays. The run names those of two seconds and more, with it or without.
- `skip` leaves out stretches of the video by their seconds there, as in `"skip": "19-22.5"` or `"skip": "1:05-1:20,1:31-1:34"`. Lines that scroll by are no wait, and a few seconds of them can weigh more than all the rest: where a short stretch takes most of the size, the run that makes the GIF names it.
- `from` and `to` take a part of the video, as [for any file](#use-a-part-of-it). The video can be a GIF too, though the recording it was made from gives a better one. A GIF ends at about a minute, at a change of screen where one is near. With `no-trim` it lasts as long as the part, which may be up to three. `fps` is the most frames a second it may have, 5 to 50, and 25 unless given.

With `plan` no GIF is made yet: `sheet.png` has up to 24 moments of the part, each with its second, to choose `from` and `to` by, and `look.png` has the picture with a ruler, and a dashed frame round what changes where that is a part of it, to choose `area` by. `look` draws that page at the seconds you name.

A GIF has a folder of its own, apart from the files of the other places. It has no sound and no cover, and no window that moves, so options for those are refused with it.

## Run again

A run into a folder that holds an earlier run of the same video replaces the files it makes again and keeps the rest: the files of places it was not asked for (`FORMATS.md` marks them as from an earlier run), and, for `--plan`, every rendered file. It removes the sheet pages of the earlier run that it does not draw again, the look pages and `followed.png` of an earlier plan (a render with `--crop` keeps `followed.png`, and the look pages unless `look` is given), and a check of the earlier files, which no longer holds once files are made again: `CHECK.md` and `check.json` in the folder, or a `reframekit-check-<name>` folder in it that holds only a check of its `formats.json` or of a file the run makes again, such as `reframekit-check-tiktok` for tiktok.mp4. It never replaces a file reframekit did not write, or one changed since, as the size and the hash it records for each file tell: the run stops before any work and names the file. formats.json is the one exception: a render writes it anew whatever reframekit's own formats.json says, and measures again the files it keeps; a plan leaves it as it is, but for a GIF's, which has no crop.json to write and leaves `readme.gif` alone, and a formats.json that is not reframekit's stops the run like any other file it did not write. A kept file that cannot be measured, as one ffprobe crashes on, stays listed as before, failing, with a note that says why, until a run measures it; an ffprobe the system cannot start then, or one that gives no answer in time, stops the run instead, as it says nothing of the file. It looks again at the end, before the finished files move in, so a file it would replace or remove that is changed while it renders, or one of those names saved into the folder meanwhile, stops the move; other files saved there meanwhile are left alone. The folder then stays as it was, and the error names the hidden folder that holds the finished files, made from what the folder held when the run started. That folder stays until you remove it: take what you need from it, run again, then remove it. A run that fails or is refused leaves the folder as it was too, and so does one stopped with Ctrl-C or a signal, which says so (with `--json` on stdout as well, as `{"ok":false,"error":"stopped by SIGTERM, so ./reframekit-film is as it was"}`) and ends by that signal. Right before each step in its hidden folder a run looks whether that folder is still the one it made. When something else has its name, the run moves and removes nothing there, and it fails and says so, unless its files are in place already. A run killed outright (`kill -9`, or the system when memory runs out) cannot tidy up: its hidden folder, `.reframekit-` and an id, stays in the folder with what it had made, which for an MPEG-TS, an MPEG-PS or raw Motion JPEG can be a copy as large as the video, and the next run there by the same user removes it once the killed run's process is gone. One killed while its finished files moved in leaves files of two runs in the folder. The next run there by the same user first puts the folder back as it was before the killed run, by the record that run kept of its moves, where 0.2.2 removed the earlier files with the hidden folder. So does a run that writes elsewhere, when the crop.json it is given with `--crop` is one the killed run had set aside there. The run says so at once, or with `--json` in its error when it fails or is stopped, and in its summary, in `FORMATS.md` and in the `notes` of crop.json and formats.json; a dry run says what the run would put back. When the killed run was in another container, or on another computer that shares the disk, a run there is refused until that record is a minute old, as it cannot see whether the other still goes on. An earlier file whose name another file has by then, as one you saved there since, is kept in `.earlier` in the hidden folder, which then stays, and the run names both. A check of such a folder, of a file in it, or with it as `--out`, is refused until a run has put it back. The files a system leaves in a folder (.DS_Store and ._ files on a Mac, Thumbs.db and desktop.ini on Windows) are passed over; a folder or a link of such a name counts as someone's. A file named like one it writes in other letters, such as Square.mp4 for square.mp4, counts as someone's too, since a disk that ignores letter case (as on a Mac or Windows) takes the two names for one file. Without `--crop` a run plans again, so it stops too when crop.json was edited by hand, also after a `--crop` render has written it again: render that one with `--crop`, or move it away. A folder holds the run of one video, told apart from others of its name by where it is: without `--out`, another video of the same name (clip.mov after clip.mp4, or the film.mp4 of another folder, as launch-film names every film) gets reframekit-clip-2, and with `--out` a folder of another video's run is refused. A video made again in its place keeps its folder, and `FORMATS.md` says which kept files were made before it changed.

A project or an archive can bring links, and none in the folder reframekit runs in, or in the folder of a file you give it, leads its files out of there. An `--out` that is a link is refused before any work, and so is one whose way goes through a link that leads out of one of these folders, that another user of the computer made in a folder that is not theirs, or that cannot be followed to its end. The same holds for the folder a run makes without `--out` and for the one a check writes its reports in: beside the file it checks, so a check of a video behind such a link needs `--out`. reframekit cannot tell your own links from a project's. So yours count in these folders too: with the video in your home folder, `--out ~/data/clips` is refused where `~/data` leads to another disk. Give the folder by its real path, such as `/mnt/disk/data/clips`; where a link cannot be followed to its end, only another folder helps. And a link anywhere else is gone through, one that a project brought there too.

A run or a check goes on only in the folder it looked at first. Where that folder is moved or removed while the work goes on, or a link or another folder comes to its name, it stops before the next step that would make, move or remove something there, and so it does where that happens to the folder reframekit runs in, or to the folder of a file it was given, and `--out` lies in that one. The refusal says which folder it was, and what has the name by then stays as it is.

## The check

`reframekit check` measures finished files against a place's limits without changing them: shape, size, frame rate, length, file size, codecs, and whether the MP4 is whole, with its index first and no edit lists (which App Store Connect does not ask of a preview). A file that a copy or a recording cut short fails wherever the cut falls, as its boxes tell: one whose media runs past its end, or is missing after its index, though ffprobe reads the index; one cut inside its index, with nothing else measured, whatever ffprobe reads of the part that is there; and a fragmented one cut inside a fragment, or inside the index of its fragments that some writers put at its end. A fragmented MP4 cut exactly between two of its fragments is a whole file, only shorter, and passes. A run refuses before any work a video cut short so that media it lists is not there and, unless it refuses it first for what ffprobe reads of it (see [Limits](#limits)), does so in the same words, and, where ffprobe reads it and its index is whole, says what to do: copy or download it again, or, for a recording that stopped part way, make a whole file of the part that is there, as `ffmpeg -i rec.mp4 -c copy whole.mkv` does, and reframe that. Where such a file holds none of its media, as a copy that stopped where its index ends, or not even the first frame of its picture whole, though some of its sound may be there, it says which, and only to copy or download it again: ffmpeg's copy of such a file would hold nothing to reframe. A fragmented MP4 cut only inside the index of its fragments, or in the header of the box after its last whole fragment, still has all its media: the check fails it, and a run takes it. A whole MP4 followed by bytes that make no box, as the line break or the text a broken upload can leave, passes the check with a warning, and a run takes it. That holds for a fragmented MP4 that ends with the media of its last fragment as well, unless those bytes could start the header of a next fragment, as one or two zero bytes could: they then count as a cut in that header. Given a folder reframekit made, it checks each file for its place, and a file of it that is missing, that is a link, or that ffprobe cannot read or crashes on, fails its own row while the others are measured; given one MP4, the places of its shape or `--for`. With `--captions` and an ASS file it also checks that the burned in text stays inside a 9:16 place's safe area, each line's box estimated from its style and scaled to the video as libass draws it (no font is opened). It writes `CHECK.md` and `check.json` into the folder it checks, or for one MP4 into a folder of its own next to it, `reframekit-check-<name>` (`reframekit-check-<name>-2` when that one holds the check of another file of the name), and exits with 1 when a file fails. It never replaces a `CHECK.md` or `check.json` it did not write. A check stopped with Ctrl-C or a signal has written nothing yet, and says so.

A GIF is checked for what a README needs: that it is whole and goes round without end, its size in pixels, its length, its weight under GitHub's 10 MB, and that no picture stands for less than 0.02 seconds, which browsers show for a tenth of a second instead.

A video with two sound tracks that play together passes with a warning: a place may take the first alone.

Loudness, black, still and silent stretches are what [launch-film](https://github.com/MakersMCP/launch-film)'s `check` measures, for any video.

## How it works

1. One ffmpeg pass reads the picture: scene change scores on a small RGB copy, black bars with cropdetect, and ten small frames a second (five past twenty minutes, two and a half past an hour), 128 cells on the long side and 256 for a GIF, piped to Node as raw bytes.
2. For every cell Node measures what changed since the frame before, above a noise floor, and how much edge there is, and sums both along each column and each row. A frame whose change is mostly explained by shifting the whole picture is a camera move.
3. Each window can slide along one axis: across a picture wider than its shape, down one that is taller. A dynamic program picks one place for it in each frame of the shot, paying for what moves and falls outside it, for having it off center, and for every move, so the window holds until holding costs more than moving. Each move becomes an eased glide.
4. The window's share of what moves and of the detail, and how wide each spreads, decide whether a shot is cropped or padded.
5. With `focus`, the thing pointed at is followed through its shot from the point on and back to the shot's start, by how it looks and what is round it, and the window's size comes from its size. The way of the window is the thing's, smoothed over `--steady`, and bent early where that would cut it.
6. ffmpeg renders each file: the window's path reaches its crop filter as a sendcmd file, one line for every frame the window moves, for where it is at the time of the frame of the video that is shown there, and by the file's own time where that frame is held for longer than a quarter of a second, as a screen recording holds one, so the window glides on over it, but stays where the thing is that `focus` follows; a window that moves or zooms is cut once before and once after the picture is scaled, so it does not jump from pixel to pixel; a padded shot is drawn over the crop for its stretch of time. x264 encodes it with two B-frames and closed GOPs, as YouTube recommends, and the video itself with the three B-frames and the key frames up to ten seconds apart that x264 takes by itself.
7. loudnorm measures the sound of a place's file, then sets it, and the AAC file is measured again: the encoder lifts sharp peaks, by up to 2 dB at 128 kb/s, so when a true peak comes out over -1 dBTP the sound is set again under a lower ceiling. The first 1024 samples are dropped, since the AAC encoder puts as many of its own before the sound and no edit list hides them, so the sound stays on its frame.
8. Each file is probed, its MP4 boxes are read, and the result is checked against its place, and against the size asked for.
9. For a GIF ffmpeg only reads the video and reframekit draws the GIF itself. A video coder leaves noise of a level or two on ground that is one color, and a GIF that kept it would pay for it in every picture and show it as streaks. So flat ground is told from letters and lines and evened, its colors are counted first, by the frame, so that a fade of three frames has its own, and those of letters are counted at the size they are drawn at. A pixel is drawn again only where the video changed, all that changed in one box a picture, and small changes far from the rest wait up to half a second for it. Letters may be a little off at their edges where that makes the file smaller, more or less as its size asks for, flat ground may not.

## Limits

- The crop follows motion, not faces or objects. A person who sits still while something behind them moves can lose the window to it. Look at `sheet.png`, and point at the person with `focus` or move the window in `crop.json`.
- `focus` follows how a thing looks and never tells who somebody is. Two that look alike and cross are mostly kept apart, but one can be taken for the other. What leaves the picture or goes behind something for about a second is mostly picked up again when it comes back; what is hidden for longer can be found late or not at all. A camera that jumps closer while somebody turns round can lose them. The run names each time over a second in which it was not sure, and `crop.json` the shorter ones too, but it can be wrong where it says nothing: look at `followed.png`, and give one more point where it went wrong, at a second where the thing stands clear of others.
- Where the camera moves nothing is numbered on the look pages: read the place and the size of a thing off the ruler there. In front of a plain wall or an even lawn there is little to tell that by, and a camera that pans or zooms in slowly, or is held by hand, can be taken for one that stands still. Then what hangs or stands there has a number too, and a point without `w` and `h` can take a speaker and the board behind as one thing, and nothing says so: give the size there.
- It pads by the numbers: a talking head next to a busy bookshelf can come out padded because the shelf's detail spreads wide. Set the shot to `follow` in `crop.json`.
- A shot is cropped or padded as a whole. To switch inside a shot, split it in two in crop.json and render with `--crop`. A shot shows from the first frame of the video in it on: while a screen recording holds one frame for seconds, a shot that starts there waits for the next one, and one that starts and ends there never shows.
- In a video of fewer than four frames a second, what a window goes along with can move back and forth in it, as the window glides on between two frames. Point at the thing with `focus`: then the window goes on with each frame.
- A camera move that starts all at once, as a whip pan, can be taken for a cut: the shot is split there and the window starts again in the middle of the move. Join the two shots in crop.json, or give every cut with `--cuts`.
- A dissolve between two similar pictures can go unseen, and so can one that lasts longer than about two seconds or one between two pictures that differ only in their light; the window then glides across it. Split the shot in crop.json, or give every cut with `--cuts` (it replaces the cuts found); launch-film's timeline sets a film's shots exactly.
- Light that changes all at once, as a lamp switched on, can be taken for a cut, and the shot is split there. Join the two shots in crop.json, or give every cut with `--cuts`.
- Without `focus` it does not zoom in by itself; a smaller window in `crop.json` does.
- It does not yet cut the stretches where the picture stands still and nothing is said.
- A long video takes memory in step with its length, for what is kept of its small frames: planning a one hour video took about 250 MB here, and a three hour one about 360 MB. Most of the time goes to ffmpeg decoding the picture, once to read it and once more for each file it renders. A video with very few key frames, as a browser's recorder writes it, takes longer, since ffmpeg decodes from the key frame before it for each picture of the sheet: a plan of ten minutes at 640x360 took about half a minute here with a key frame every few seconds and about two with one in all.
- The files are in ordinary color (SDR). An HDR video (HLG or PQ), as phones film it, is turned into it about as macOS 26 shows such a video on an ordinary screen, so what shines on the phone's own screen is only bright in the files. What Dolby Vision and HDR10+ say of each scene is not read, and closed captions that a broadcast keeps in such a picture are left out. For another look, turn the video into SDR yourself first.
- The files' colors are BT.709's, which every place takes. A video in the wider Display P3 or BT.2020, as the iOS Simulator records its screen and an iPhone its Live Photos, is turned into them and looks the same, but for a color stronger than any BT.709 has: it comes out as about the strongest there is, and the purest red of a P3 screen a little darker than that in an MP4. One in BT.2020 that does not say how its values are stored, as a camera's log picture, keeps them as they are.
- A video that does not say which matrix its colors are stored by is taken for BT.709 from 720 lines up and for BT.601 below, as players do. One that is stored the other way comes out with its colors off, in the files and in the pictures of the plan.
- Where one shot fades into another and only one of the two is padded, the switch falls in the middle of the fade, so what fades there jumps in size. The run names each such place: give both shots the same mode in crop.json where it shows.
- A video joined from two recordings whose times jump comes out with its parts back to back, as ffmpeg copies it, and the sound of the later part can land a few hundredths of a second after its picture. Times that jump ahead by ten seconds or less are a gap ffmpeg keeps: the picture holds and the sound is silent until the later part starts, and `FORMATS.md` says where.
- A picture that changes its size part way, as two recordings of different sizes joined or a browser's WebM of a window that was resized, is read and rendered at the size of its first frames, and a later part of another shape is stretched to it.
- A video cut short or damaged, as a copy or a download that stopped early, is said to be cut short only when it is an MP4 or a MOV whose boxes show it (see [The check](#the-check)), and even then a run can refuse it first for what ffprobe reads of it. Any such video can be refused, or read as far as it goes, in words that do not say for certain that it is cut short, such as End of file, a kind of video reframekit does not read, a picture of 0x0, no video stream, a brief picture under a longer sound or one where the file states more, and the refusal, the length and the streams ffprobe gives it and what the run says of its sound can be false of the file or of the video it was cut from: check that the file plays to its end before acting on such a message, and copy or download it again when it does not.
- A video that something writes to while a run reads it, as an export that is still going on or one made again under the same name, stops the run, and so does another file that takes its name: the refusal says that it changed, or that another file came in its place, while the run worked, and the folder is as it was. A check of one file does the same and writes no report. Run it again once nothing writes to the file. A `crop.json` and the other files given are read once, at the start, so a run goes by what they held then.
- A video whose picture lasts less than a quarter of a second is refused, as a still picture is.
- A whole MPEG-TS or MPEG-PS can be refused as a picture of 0x0, too small to reframe, when ffprobe finds no frame of its picture in the part of the file it reads first, as for a cover with a talk longer than about 7 s, one picture under the whole sound, or for an MPEG-TS whose picture starts 8 s after its sound. For such a cover, take its picture and its sound out, as `ffmpeg -i <video> -map 0:v:0 -frames:v 1 cover.png` and `ffmpeg -i <video> -map 0:a:0 -c copy talk.mka` do, and make the video of them, as `ffmpeg -loop 1 -i cover.png -i talk.mka -t N -c:v libx264 -pix_fmt yuv420p -c:a aac -aac_coder twoloop talk.mp4` does for a sound of N seconds.
- A video whose picture starts several seconds after its sound, as 6 s in a Matroska or WebM file, can be refused in ffmpeg's words as the frames for `sheet.png` are taken, such as Nothing was written into output file, because at least one of its streams received no packets, or, on ffmpeg 4.4, Error marking filters as finished.
- A GIF has 256 colors in all. A recording of a screen does well with them; a film or a camera's picture shows bands in skies and shadows, and weighs many times what a screen does. Its `area` holds for all of it and follows nothing. A single digit or tick of about 12 pixels that changes in a large window can be too small to end a wait, and a number someone presses up once a second, as evenly as a clock, can pass for one, so `waits` can leave them out. Beside a number that runs fast, as a percentage does, it finds only parts of a wait: `skip` leaves such a stretch out.
- Which sound tracks play together an MP4 or a MOV says itself: those that are on, but of several that stand for one another, as OBS writes them, the first alone. Another kind of file is not asked, so of an MKV or an MPEG-TS the files have the first track, also where the file marks another one as the one to play. `FORMATS.md` names the tracks they have, and `--sound-tracks` takes others. Tracks are added as they are: a voice too quiet beside the computer's sound stays too quiet.
- A sound shorter than about 0.4 s is too short for the loudness meter, so its level is left as it is, whatever the run and `FORMATS.md` say of it: they can call it silent, or give the level the finished file measures as if loudnorm had set it.
- The caption check takes the margins of TikTok, Reels and Shorts from what each gives its advertisers, TikTok's from [its file for in-feed ads as Socialync reads it](https://www.socialync.io/tools/safe-zones/tiktok), and Pinterest's from its own page. X and LinkedIn publish none, so Meta's margins for Reels stand in for an upright video there. Only an ASS file says where its text sits.
- The caption check estimates each line's box from its style without opening the font. It fails a caption that would reach into a margin in a wide font and in a narrow one, and warns of one that would in one of them alone: look at a frame of the file before moving that one.
- The limits are what each place's pages said on 2026-11-07, 2026-12-23, 2026-12-27, 2026-12-28 or 2026-12-29. An app preview is held to Apple's page and to that one error of App Store Connect's; none was uploaded there to try these files. The run checks none of what only happens after posting, as that Instagram does not recommend a Reel over 3 minutes to people who do not follow the account or that YouTube blocks a Short over 1 minute with an active Content ID claim: `FORMATS.md` names these. A place can change them, and a longer limit for some accounts (TikTok's 10 minutes, a verified YouTube account) needs `--no-trim`.
- reframekit prints the paths it is given as they are, so it refuses before any work, in a dry run too, a path that holds a control character, a line or paragraph separator, a bidi control, a tag character or a lone half of a surrogate pair, the characters MakersMCP refuses in a path, whether it is the video, `--out`, `--brand`, `--crop`, `--steps`, a `--cuts` file, the file or folder to check or the check's `--out` or `--captions`, or the video, `--out` or `--brand` as the run to render again would name it from the folder the run was started in, and it writes each such character in the refusal as its escape, as `\x0a` for a line feed: rename the file or the folder that holds it, or give another folder.
- reframekit follows a link only for a file or a folder it is given to read. One it finds by its name, a `film.timeline.json` or a `steps.json` next to the video, a brand.json or a _brand.yml in the folder `--brand` names, a formats.json, a crop.json or a check.json in a folder, or a file a formats.json names, is not read through a link, so a folder from someone else hands a run no file of another folder: it is left out or refused, and the run says so where that changes what it does. Give the file itself, as `--steps`, `--brand` or the file to check does.
- A file that a folder's formats.json names is held open from the first look at it to the last on Linux, so nothing put in its place meanwhile is read for it. macOS and Windows give ffmpeg no such way to read a file, so there each of its reads opens the file by its name again.
- A path reframekit takes is held, before any work, in a dry run too, to what the system takes: a name in it, between two slashes, to 255 characters and to what its own disk takes, which is asked, as ext4 takes 255 bytes, é two of them and an emoji four, and NTFS 255 characters, and the whole path, a relative one counted with the folder reframekit runs in put before it, to 4095 bytes for a file it reads (the video, `--crop`, `--steps`, a `--cuts` file, `--brand`, `--captions`, the file or folder to check), to 3553 bytes for `--out` and for the folder it writes in by default with the -2 to -50 a run adds to its name, as a run makes paths up to 542 bytes deeper there, its hidden folder and the files of the folder it sets aside in it, and to 4074 bytes for a check's `--out`, as a check writes its reports under passing names of 20 bytes first. So on Linux no path a run then makes passes what the system takes. A system that takes shorter paths, as macOS takes none of 1024 bytes, is asked as the run starts, with the room a run's own files need in `--out`, 53 bytes, counted. A folder `--brand` names is held to 4084 bytes, for its brand.json and _brand.yml, a folder to check to 4082 bytes, for its formats.json, and to 4074 when the check writes its reports in it, and a check of one file stops where the folder it would write in next to it passes 4074; reframekit tells which it is once it has looked, still before any work. A file of parameters is held to 4095 bytes, and a `--params-once` file to a folder in which the private name it is set aside under fits within them. Each is refused in reframekit's words, which name the bound, where 0.2.0 said there was no such file, gave Node's own words, or stopped part way where its dry run said the run would work, and an out folder of 4049 to 4067 bytes left the hidden folder behind.
- It does not check whether you may post the video.

## See also

- [launch-film](https://github.com/MakersMCP/launch-film) turns a site into a short launch film, rendered on your machine, and checks any video.
- [easyscreenshotkit](https://github.com/MakersMCP/easyscreenshotkit) saves clean screenshots of a website and records a demo video of it.
- [easysfxkit](https://github.com/MakersMCP/easysfxkit) lays the sounds of clicks, keys and transitions on the moments of a finished demo video.
- [musicfit](https://github.com/MakersMCP/musicfit) fits a music track to a video cut.
- [easybrandkit](https://github.com/MakersMCP/easybrandkit) saves a site's real logo files, colors and fonts as a brand kit.

## License

MIT
