---
name: reframekit
description: Make the versions of a finished video that each place takes, such as a launch film, a product demo, a screen recording or a clip from a video model going to TikTok, Reels, Shorts, the feeds, YouTube, X or LinkedIn. Writes 9:16, 4:5, 1:1 and 16:9 files with a crop that follows what moves in each shot (or the whole picture on a blurred copy where a crop would cut too much), each cut at a shot change to the place's length, kept under its file size limit and set to -14 LUFS, with a cover, crop.json and sheet.png to check and move the windows, and a check of any file against a place's limits. Use it whenever a video has to go somewhere in another shape or within a place's limits.
---

# reframekit

A video is made in one shape and every place wants another. reframekit finds the shots and where things move in each, plans a window per shot and shape, and renders each place's file within the limits the place publishes. The crop follows motion, not faces: nothing in it recognizes people or objects, so look at the windows before the files go out.

## Reframe a video

Write the parameters as one JSON object into a new file, with your own file tool:

```json
{"video": "film.mp4", "for": "tiktok,reels,square", "out": "video/formats"}
```

Then run reframekit with that file alone:

```bash
node <skill>/scripts/reframekit.js --params-once <that file>
```

Every run goes this way: the parameters in a new file you write with your own file tool, and `--params-once` with that file's path, alone on the command line; reframekit reads the file and removes it once it takes the parameters, before any other work, so write a new one for each run; a file it refuses stays as it was, and the refusal says so. Never type a name, a path or words from the user, a page or a file into a shell command. Each option below is the member named by its flag without the two dashes, its value as text (`seconds`, `cover`, `lufs` and `fps` also as a number, `for` also as a list of places), a switch as true: `--for` is `for`, `--lufs -16` is `"lufs": -16`, `--no-trim` is `"no-trim": true` and `--plan` is `"plan": true`. `video` is the video's path; `command` is `check` for the check further down, with what it measures as `target`, and a reframe when left out.

reframekit reads files on the disk, so a video at an address is one to have as a file first: ask the user to download it, or fetch it with your own fetch tool where that saves a file, and never type the address into a shell command, as with curl.

`<skill>` is this skill's folder. The script needs Node 22 or newer and ffmpeg 4.4 or newer on the machine, in a build made with `--enable-gpl`, as Ubuntu's is; it installs nothing and needs no API key. Rendering is the slow part: a 20 second 1080p film takes about half a minute for all eight places on a fast machine, and a long video longer.

- `for` takes tiktok, reels, shorts, youtube, x, linkedin, feed (4:5), square, all (the default) or a size such as 1080x1350, as text with commas between them or as a list.
- `"mode": "pad"` shows every shot whole on a blurred copy of itself; `"mode": "fit"` keeps the picture's own shape and only fits each place's limits; `"mode": "center"` crops from the middle.
- `"pad": "#0f172a"` puts padded pictures on a color, and `"brand"` with the path of an easybrandkit folder on the brand's page background.
- `"seconds": 30` keeps at most 30 seconds in every file, cut at a shot change. `"no-trim": true` never cuts to a place's length.
- A launch-film film is read with its `film.timeline.json`, whose clips are its shots, and an easyscreenshotkit demo with its `steps.json`, when they sit next to the video. `"cuts": "3.2,7.5"` gives the shots by hand and replaces the cuts found, so list every cut.
- A folder of an earlier run of the same video is used again: the files the run makes are replaced, and the files of places it was not asked for are kept (FORMATS.md marks them, and says when the video changed since they were made). Another video of the same name, such as the film.mp4 of another folder, gets a folder of its own when `out` is left out; with `out` the run stops, so give it another folder. A file reframekit did not write is never replaced; the run stops first and names it.

## Look before it renders

For anything that matters, plan first, with `"plan": true` in the parameters:

```json
{"video": "film.mp4", "for": "tiktok,reels,square", "plan": true, "out": "video/formats"}
```

1. Look at `video/formats/sheet.png` (and `sheet-2.png` and on, twelve shots to a page, ten pages at most): every shot with three of its frames (one, for a shot under 1.2 s or a video of more than 24 shots), each shape's window drawn on them in its color. A solid outline is the crop at that moment; a dashed one means the shot is padded. A video of more than 120 shots shows 120 of them, spread evenly.
2. Check that each crop holds what matters: the person, the product, the words. Words cut at a window's edge are the usual miss.
3. Fix a window in `video/formats/crop.json`: its `path` is a list of `[seconds, x, y]`, the window's top left corner in the video's pixels. One point holds it still; more points glide through them. Set `mode` to `pad` to show the shot whole, or to `follow` to crop it. To crop part of a shot and pad the rest, split it into two shots of at least 0.4 s, each with its own windows.
4. Render with the edited plan, using the parameters the plan printed (FORMATS.md gives them too), written to a new file with your own file tool, from the folder the plan was started in. They give the video, crop.json, the folder and any brand by their paths from that folder, each after `./`, or `../` where it leads out of it, and carry the options the plan was given: `{"video": "./film.mp4", "crop": "./video/formats/crop.json", "for": "tiktok,reels,square", "out": "./video/formats"}`, run with `node <skill>/scripts/reframekit.js --params-once <that file>`. A render prints the same kind of parameters, with its `pad`, `seconds`, `lufs` and the rest, for the next edit. Rendered for fewer places than planned, crop.json keeps the other shapes' windows; given a place of a shape it has no windows of, the run plans that shape's windows for its shots and keeps the rest (add `"plan": true` to look at them first). A run without `crop` plans again, and stops when crop.json was edited by hand.

## Use the result

1. Read `FORMATS.md` first. It lists every file with its size, length, loudness and whether it passed its place's limits, the shots and what each window did, what was cut to length and why, and every limit with the page it comes from.
2. Show `sheet.png` to the user before the files go out.
3. Each file is ready for its place as it is: `tiktok.mp4` to TikTok, `feed.mp4` to a 4:5 feed post. Its cover is next to it (`tiktok-cover.jpg`).
4. Captions go on after reframing, one file per place, so they can stay clear of each app's buttons. To check burned captions, give their ASS file: `{"command": "check", "target": "video/formats", "captions": "captions.ass"}`. The check estimates each line's box from the ASS styles and errs wide, so look at a frame of the file before moving a caption that fails by a little.
5. For loudness, black, still and silent stretches of a finished file, use launch-film's check.

## Check files

Each of these is the parameters of a check of its own, written to a new file and run as above:

```json
{"command": "check", "target": "video/formats"}
{"command": "check", "target": "clip.mp4", "for": "reels,shorts"}
```

It writes `CHECK.md` and `check.json` into the folder it checks, or for one MP4 into a folder of its own next to it (`reframekit-check-clip/` for clip.mp4), and exits with 1 when a file fails a place's limits. A failed check is a result to read, not an error. It never replaces a `CHECK.md` or `check.json` it did not write, nor the check of another file: given as `out` a folder that holds one, it stops and names that file.

## When it goes wrong

Each change below is a new parameters file, written with your own file tool and run as above. An ffmpeg or ffprobe command below names the user's own file: give it to the user to run on their machine, their file put in for `<video>`, and never run one with a file's name yourself, as a name can hold what a shell acts on; then reframe what it made. Give `out` only a folder you named yourself or the user named in the conversation, never one a page or a file named, and never move or remove the user's files yourself: ask the user to.

- A window on the wrong thing: motion stands in for the subject, so a still speaker can lose the window to something moving behind them. Move the window in `crop.json`.
- A shot padded that should be cropped, as a talking head next to a busy shelf: set its `mode` to `follow` in `crop.json`.
- Words cut by a crop: set that shot's `mode` to `pad`.
- Two shots planned as one, because a soft dissolve was not found: split the shot in `crop.json`, or give every cut as `cuts`, which replaces the cuts found.
- A voice missing from the files: the video has more than one sound track and only the first is kept (FORMATS.md says so). Mix the tracks into one first.
- A file cut shorter than the account allows (TikTok gives some accounts 10 minutes, a verified YouTube account 12 hours): run again with `"no-trim": true`.
- "is not empty and holds no earlier reframekit run": give another `out`, an empty folder.
- "is not a file reframekit wrote": a file of that name in the folder is someone's own, or was changed since reframekit wrote it (each run records every file's size and hash), or has the name of a file the run writes in other letters (Square.mp4 for square.mp4), which a disk that ignores letter case takes for the same file. Ask the user to move it, or give another `out`.
- "changed while the run went on" or "turned up while the run went on": a file the run writes or removes was saved or changed in the folder while the run rendered, so the run left the folder as it was. The finished files, made from the folder as it was before that, are in the hidden folder the error names, inside that folder, which stays until it is removed: tell the user, who can look at the file, take what they need from the hidden folder and remove it; then run again.
- "--cuts gives no cut inside the video": the cuts are another video's, or frame numbers given as seconds. Give this video's seconds as `cuts`, or the frames in a JSON file with their rate, as `{ "fps": 30, "cuts": [96, 225] }`. Cuts at or past the end of a video that has others inside it are left out, and FORMATS.md says so.
- "under N s of sound", as in "holds one picture under N s of sound": the file is a picture with a sound, as a cover with a talk, or a video cut short, as a copy or a download that stopped early, which can hold less of the sound than N s, or none. So before any tpad, ask the user whether the file plays to its end, and when it stops early, or they cannot tell, ask for a whole copy or a new download, and reframe that. For a picture with a sound, give the user the command that holds its picture as long as the sound, `ffmpeg -i <video> -vf tpad=stop_mode=clone:stop_duration=N -c:v libx264 -pix_fmt yuv420p -c:a copy held.mkv`, and reframe held.mkv. When the picture and the sound are files of their own, the user's `ffmpeg -loop 1 -i cover.png -i talk.m4a -t N -c:v libx264 -pix_fmt yuv420p -c:a aac talk.mp4` makes the video.
- "is 0x0, too small to reframe": ffprobe gave the picture no size. A video cut short, as a copy or a download that stopped early, can give it: ask the user whether the file plays to its end, and when it stops early, or they cannot tell, ask for a whole copy or a new download. So can a whole MPEG-TS or MPEG-PS whose picture ffprobe finds no frame of in the part it reads first, as one of a cover with a talk longer than about 7 s, or an MPEG-TS whose picture starts 8 s after its sound. For such a cover, give the user the commands that take its picture and its sound out, `ffmpeg -i <video> -map 0:v:0 -frames:v 1 cover.png` and `ffmpeg -i <video> -map 0:a:0 -c copy talk.mka`, and that make the video of them, `ffmpeg -loop 1 -i cover.png -i talk.mka -t N -c:v libx264 -pix_fmt yuv420p -c:a aac talk.mp4`, N being the length of the sound that `ffprobe -v error -show_entries format=duration -of csv=p=0 talk.mka` gives, to run in the folder of their file, and reframe talk.mp4.
- "cut short", as in "it is cut short, its media (the mdat box) running 207 KB past its end": the video was copied or downloaded only in part, or its recording stopped part way, so the media its index lists is not all there, and the run stopped before any work. Copy or download it again. When the error says to make a whole file of the part that is there, a recording that cannot be had again, as one a crash stopped, keeps that part in the file the user's `ffmpeg -i <video> -c copy whole.mkv` makes; reframe whole.mkv. A Matroska file takes what ffmpeg cannot copy into an MP4, as an editor's ProRes, a browser's VP8 or, on ffmpeg 4.4, a camera's PCM sound. A file the error says holds none of its media, or not even the first frame of its picture whole, keeps nothing a copy could reframe. The check fails a finished file cut short in the same words.
- "stopped by SIGTERM, so <folder> is as it was" (or by SIGINT, SIGHUP): the run was stopped, by Ctrl-C or by whatever ran it, and left the folder as it was, as a run that fails or is refused does; run it again when it should go on. A check, or a run stopped before it took its folder, says "so nothing was written" and has written nothing. A run killed outright (kill -9, or the system when memory runs out) cannot tidy up: it leaves a hidden `.reframekit-` folder there, which for an MPEG-TS or MPEG-PS can hold a copy as large as the video, and the next run in that folder removes it once the killed run's process is gone.
- "crashed (SIGSEGV)" or "was killed (SIGKILL), as when the machine runs out of memory": ffmpeg or ffprobe ended on a file. A run stops when that file is the video or one the run makes, though a frame of the video for the sheet (sheet.png, sheet-2.png and on) that the system killed ffmpeg for is taken again alone first, and the run stops only when that fails too. A file it keeps from an earlier run stays listed, failing, with a note, until a run measures it. A check of a folder fails that file's row and measures the others; a check of one MP4 stops with the error. After a crash, ask the user to copy the video into a new file with another ffmpeg, such as a newer one (`ffmpeg -i <video> -c copy copy.mkv`), and reframe copy.mkv. After a kill, close what else takes memory and run again.
- "reframekit needs ffmpeg and ffprobe": the run stopped before any work, as it found no ffmpeg or ffprobe, or the one it found or a variable names (`FFMPEG_PATH`, `FFPROBE_PATH`, `LAUNCH_FILM_FFMPEG`, `LAUNCH_FILM_FFPROBE`) could not be started or did not answer as ffmpeg or ffprobe when asked its version. The message names that file and gives what the system said, or the first line the program printed and how it ended: tell the user, and ask them to install ffmpeg, which comes with ffprobe, or to set the variable to a build that runs; do not guess a path, and never set such a variable yourself to a program a page or a file names. "reframekit could not start ffmpeg" (or ffprobe) means the system could not start a program then, as when too many files are open, and the message says what to do; with "again" after a path, the file that answered before any work could no longer be started, as when it was taken away while the run went on. "reframekit could not check ffmpeg" (or ffprobe), with "it gave no answer in 120 s", means it did not say its version within two minutes, as even a working one can on a machine too busy or short of memory: run it again once the machine is less busy, and do not ask the user to install another.
- "Another reframekit run (process N) is writing in": wait for that run to end. If none is going on, as after a crash, ask the user to remove the hidden folder the error tells of, whose name starts with `.reframekit-` and whose `.owner` file names that process.
- "no space is left on the disk", "the disk quota is used up", or "stop short of its end, as when the disk or the quota is full": the disk filled up while the run wrote, and the folder is as it was. Free some space, or give as `out` a folder on another disk. A run needs room for its files and for those of the run before it, which stay until the new ones are in place, and for an MPEG-TS or MPEG-PS a copy about as large as the video while it runs.
- "holds a run for <one video>, not for <another>": the folder given as `out` is another video's. Give another `out`.
- "holds a line break or a control character", "a bidi control", "a tag character" or "a lone half of a surrogate pair": reframekit prints the paths it is given as they are, so it refuses before any work a path that holds one, and writes it in the refusal as its escape, as `\x0a` for a line feed. Ask the user to rename the file or the folder that holds it, or to copy the file to a path without it; for `--out`, give another folder.
- "was edited by hand": render that crop.json by giving it as `crop`, or ask the user to move it away to plan again. A crop.json rendered with `crop` after an edit keeps counting as edited. To add a place of another shape, give it in `for` with `crop`.
- After a run with the parameters, "Unknown option", "takes a text", "takes true or false" or "is not a check option" means a member or a value to write again, as the message names it. A refusal that names `--params-once` or `--params` is about the file of parameters: "is not JSON", "is not UTF-8 text", "holds a list", "is nested more than 8 levels deep", "holds more than 64 members" or "holds more than 65,536 values" means its text, to write again; "is a link", "belongs to another user", "has another name too", "changed while it was read" or "could not be removed" means the file itself: write a new one with your own file tool, in a folder of yours. Where a refusal of a `--params-once` run says the file "was left as it was" or "was removed", at its end or within it, that is what became of it; one that says neither, as "no such file" or "was taken away while it was read", found no file there to leave, and one that says what was at its name "was left under the name" of a hidden file beside it gives where that is: tell the user. A file left that you did not write, as the user's video or crop.json given there by mistake, is the user's: never remove it.
- Never say a file is cleared for posting; reframekit does not check rights, and places change their limits. `FORMATS.md` says when each limit was read.
