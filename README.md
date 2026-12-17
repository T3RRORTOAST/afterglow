<div align="center">

<img src="docs/media/banner.jpg" width="100%" alt="Afterglow – Your music, in colour.">

A calm full-screen *Now Playing* for BMW iDrive 7. The colours of the album cover drift as a soft glow across the
whole display – and flow into the next song's colours when the track changes. **New:** if you like, the car's own
ambient lighting takes on the cover's colours too.

![iDrive 7](https://img.shields.io/badge/iDrive_7-MGU-1c69d4?style=flat-square)
![Display](https://img.shields.io/badge/display-1920%C3%97720-444?style=flat-square)
![Version](https://img.shields.io/badge/version-0.10.0-ff3d8b?style=flat-square)
![Languages](https://img.shields.io/badge/languages-EN_%7C_DE-2bb3c0?style=flat-square)
![License](https://img.shields.io/badge/license-MIT-f5a524?style=flat-square)

<a href="docs/media/afterglow-classic.mp4"><img src="docs/media/afterglow-hero.webp" width="100%" alt="Afterglow: the lively glow changes colour with three songs – pink, blue, orange"></a>

<sub>▶ <a href="docs/media/afterglow-classic.mp4">Watch in full quality</a> (MP4, 1920×720) · rendered with the app's own
drawing code · the songs and covers are made up</sub>

</div>

## ✨ What it does

- 🌈 **A glow made from your cover.** Soft clouds in the album's colours drift slowly behind the cover and across the
  screen. *Calm* or *Lively* – or off, if you just want the cover.
- 💡 **New: the whole cabin in the cover's colours.** Switch it on and the car's ambient lighting – dash lines, door
  lines, footwells – glows in the colours of the song you are hearing and fades along with every track change.
  [More below](#-the-cabin-joins-in).
- 🎵 **Every song brings its own light.** When the track changes, the cover cross-fades and every cloud flows from the
  old colour to the new one. Nothing jumps, nothing flashes.
- 🌙 **Made for night drives.** After a few seconds without input everything but the cover fades away and the screen
  dims. The *Night* design is pure black with a faint halo.
- 🎨 **Eight designs.** Classic, Stage, Cinema, Ring, Vinyl, Wave, Night and Colour field – each one lit by the glow.
- 🫧 **Nothing in the way.** Just play/pause, skip and a timeline you can drag. Settings and diagnosis hide behind
  invisible corners.
- 🎛️ **Touch or iDrive controller**, in English or German – following the car's language.

## 🎨 One cover, one mood

The glow takes its colours from the cover itself, so every album fills the car with its own light:

| | | |
|:---:|:---:|:---:|
| ![Pink glow from a synthwave cover](docs/media/world-pink.jpg) | ![Blue glow from an ocean cover](docs/media/world-blue.jpg) | ![Orange glow from a fire cover](docs/media/world-orange.jpg) |
| **Neon** – violet and pink | **Blue hour** – navy and cyan | **Ember** – red and gold |

## 💡 The cabin joins in

The big one in 0.9: Afterglow can light the **car's own ambient lighting** in the cover's colours. Not just the screen –
the dash lines, the door lines and the footwells take on the album's colour and glide to the next one when the song
changes.

- **One switch:** *Settings › Ambient light › Cover colours on the ambient light*. It is off by default; switched on, it
  starts with *one colour everywhere* and a *medium* (6 s) fade – the calmest look in the car.
- **Always a light colour:** LEDs cannot show dark tones, so navy becomes blue and brown becomes orange. Black-and-white
  covers turn the cabin white.
- **One colour or two zones:** lines and footwells in one colour, or the lines in the main colour and below in the
  second – like BMW's own colour pairs.
- **Nothing coded, nothing kept:** the colour is lent to the car for a few minutes at a time. Switch it off, park, or
  stop the music, and BMW's own colour comes back.
- **Checked in a G23** (M440i, 12 light modules). It needs a body controller that answers as `BDC_G05` – other cars may
  differ. All details: [Ambient light by the cover](#ambient-light-by-the-cover).

## 🎬 Cinema

The cover fills the right side of the screen and melts into the dark, the glow breathing around it:

<a href="docs/media/afterglow-cinema.mp4"><img src="docs/media/afterglow-cinema.webp" width="100%" alt="Cinema design with the lively glow and three song changes"></a>

## 🖼️ Eight designs

![All eight designs with the lively glow](docs/media/designs-glow.jpg)

## 🌙 Idle mode

When you leave it alone, only the cover stays – centred, softly lit, with a hairline for the time. Any touch or turn
of the controller brings everything back.

![Idle mode: only the cover](docs/screenshots/player-idle.jpg)

## 🚗 What you need

- A BMW with **iDrive 7** (MGU) and the central display (1920×720), e.g. a G-series car before its facelift.
- The community **Store** on the head unit, with this repo as a source (see [Installation](#installation)).
- The renderer `idrive7-renderd` (2.1.11 or newer) and `mgu-inputgate` – the Store installs them.

Open **Afterglow** from the app menu. Tap the top-left corner (or push the controller up) for the settings.

---

<details>
<summary><b>📖 How it behaves in detail</b> (for the curious)</summary>

- **Full screen for night drives:** the cover on the left; title, artist, album, timeline and buttons on the right, over
  a blurred cover background. After 8 s without input (adjustable, can be switched off) the **idle mode** follows:
  everything but the cover fades out, the background gets darker and the timeline becomes a hairline. Any input (tap,
  turn, press) wakes the screen; the first input in idle mode only wakes it.
- **Glow (optional):** soft clouds in the cover's colours drift slowly behind the cover. *Calm* (the default) or
  *Lively* (stronger, more saturated and faster), or off.
- **Soft song changes:** a new cover fades in over 1.5 s (eased in and out); the glow's colours fade with it, each
  cloud from its old colour to its new one, while the clouds keep their paths. One fade per song (0.6.1): while the new
  cover is decoded the old one stays (0.6.0 faded to the empty glass and back), and a picture that comes again keeps
  its id - the next song of the same album, or the G23's cover file, which for a new song first still holds the old
  picture and is rewritten ~2 s later (0.6.0 faded from the old cover to itself). The old cover is kept up to 6 s
  after a song change while the new one is on its way. Since 0.6.2 the glow no longer stops before the fade: the new
  cover is decoded and its pictures are built in slices of a few milliseconds, the page drawing on between them
  (0.6.1 in the car: the decode held the page 210–580 ms in one piece, then four ~250 ms pieces). One short pause
  is left: the garbage collection right before the fade (~50 ms in the car), which keeps the memory down.
  In the fade the cover's shadow no longer doubles (0.6.3): each glow front is split into its opaque core (the
  cover, the record) and its see-through rest (the shadow); the cores lie over each other as the scenes do, the rests
  fade from the old to the new (0.6.2 laid both shadows over each other until the old cover went).
- **No home-screen tile** (since 0.6.0): drawing it and handing it to the HMI as a PNG every second cost the page
  60–140 ms each time in the car, also while the full screen showed. The app is opened from the app menu.
- **Controls in the full screen** (GPU renderer): tap ⏮ ⏯ ⏭, or turn the controller (a ring moves over the three
  buttons) and press. A long press (1 s) opens the diagnosis; pushing left goes back. Every press lights up briefly.
  **Seeking:** put a finger on the timeline and drag. The knob follows, the time shows the target, and on release the
  song jumps there.
- **English and German**, following the car's display language (see [Language](#language)).

</details>

## The designs in detail

The full screen comes in eight designs (setting **Design**). Idle mode is the same in all of them: only the cover in
the middle (on black in "Night").

![The eight designs](docs/media/designs-glow.jpg)

| # | Design | Layout | Timeline |
|---|---|---|---|
| 1 | Classic | Cover on the left; title, artist, album and buttons on the right (can be mirrored) | Line with a knob |
| 2 | Stage | Cover in the middle, title right-aligned to its left, buttons on the right | Thin, under the cover, time left |
| 3 | Cinema | Large cover at the right edge, fading into the dark; large title | Full width along the bottom edge |
| 4 | Ring | Round cover, buttons on a glass bar | Ring round the cover (a finger on the ring seeks) |
| 5 | Vinyl | A record peeks out of its sleeve | Row of dots |
| 6 | Wave | Small cover and title at the top, buttons top right | Bars like an audio track (decoration: the app does not hear the music) |
| 7 | Night | Black (OLED), thin warm type, large time, amber | Hairline |
| 8 | Colour field with dock | A field in the cover's colour, cover at the right edge, buttons and time in a glass dock | Thick bar in the dock |

Everything is drawn with the same means (scene from `cover.js`, overlay from `designs.js`). Apart from the time, only
the glow moves.

## Glow

![Glow "Lively" behind the Classic design](docs/screenshots/player-glow.jpg)

The glow takes a few colours from the cover (`glow.js` `palette`) and lets five soft clouds of them drift around the
cover (in "Night" by default one faint halo). In idle mode it stays, round the cover in the middle.

| Mode | What it looks like |
|---|---|
| **Calm** (default) | Clouds clearly visible but slow; colours close to the cover |
| **Lively** | About 2.5× as fast, larger reach, stronger and more saturated colours; still under the text |
| Off | No glow, no extra work per frame |

How it is drawn, so it stays cheap:

- No pictures per frame. The clouds are triangles with a colour per corner (op `TRIS`, about 1,300 triangles, one
  draw call), which the GPU renderer shades. Building them takes about 0.03 ms of JavaScript on a Mac.
- The cover, its shadow and the record are a second, pre-computed image with per-pixel alpha (pixmap format 1,
  premultiplied), laid over the clouds. That is how the clouds pass *behind* the cover. It is made once per cover and
  layout, like the scene.
- **Frame rate:** 60 fps (smooth) or 30 fps (saves power). 30 fps uses the renderer's own frame cap (message 12); 60 fps
  sets no cap. With the glow off the app sets no cap either.
- **In "Night":** by default only a faint halo round the cover, so the black stays black. *Full glow* or *Off* can be
  chosen (setting **Glow in Night**).
- Needs the GPU renderer with pixmaps. Without it (PNG into the HMI's picture area) there is no glow.
- **No jumps after a stall:** the clouds run on their own clock, which moves at most 50 ms from one frame to the next
  (`glow.js` `clock`). If a frame comes late, the clouds carry on from where they stood instead of jumping ahead.
- **No new memory per frame:** a glowing frame is about 48 KB of draw words, 30–60 times a second. The kit's frame path
  used to copy it into four new buffers each time, which Node 8 frees late and in bursts. Now it reuses its buffers
  (`kit/PATCHES-np.md`; in a 20 s test on the Mac: 112 instead of 168 MB of memory).
- **Stutter meter:** while the glow moves, the app times the renderer's frame requests (TICK) and its own answers and
  watches Node's garbage collection (`hitch.js`). Every gap longer than 2.5 frame times counts as a stutter, with its
  cause: *App* (the app answered late), *GC* (the same, with a garbage collection in that time) or *Renderer* (the app
  answered in time; the renderer or the HMI's compositor took the frame late). The counts, the last stutter and the GC
  times are on the diagnosis page "System"; each stutter is in the log (`stutter: …`). A stutter is judged one
  frame later, because Node 8 reports a garbage collection only after the late frame request has arrived.
- **No forced garbage collection while the page shows:** the kit's tile loop forced a full garbage collection
  (`global.gc()`, which the car's Node allows) every third second, even while the glowing page showed. On the car each
  one stopped the app for 20–150 ms (0.5.1: 294 in 13 minutes). Fixed in 0.5.2 (`kit/PATCHES-np.md`); since 0.6.0
  the app has no tile at all.
- **Memory at a song change (0.6.0):** the app keeps two sets of picture ids and uses them in turn, so the old cover
  stays where it is for the cross-fade instead of being uploaded a second time, and lets its pixels go once the fade
  is over. The renderer gets the pixel rows straight from the picture (no copies of up to 4 MB), the cover's background
  is built once for the scene and the glow front, the cache holds only the shown cover's four pictures, and a full
  garbage collection runs right after the new pictures are built (in the pause that the build makes anyway). The four
  pictures are built one per step, the page going on between them. Node 8 on the Mac, 130 s, a new cover every 25 s:
  external memory at most 48 instead of 107 MB, RSS at most 109 instead of 155 MB.
- **Song change in slices (0.6.2):** the JPEG decoder (`jpeg_decoder.js`) runs as steps that yield every few MCUs,
  block rows and pixel rows, its loops still in plain functions (Node 8 optimises those, not loops in generators);
  the scenes and fronts are built in bands of 16 rows, the pictures pasted in are scaled in bands too, and every
  in-place operation of `img.js` takes a row range. `slice.js` runs such work ~6 ms at a time and gives the event loop
  a turn after each slice, so the renderer's frame requests are answered in between. Every band gives the same bytes
  as the whole picture (tests compare all eight designs). On the Mac with Node 8 the longest step is ~0.5 ms
  (decode) and ~1–3 ms (scenes), the total time the same as before.
- **Node 8 kept every garbage collection** the stutter meter watches in its performance timeline, for good, and from
  the 150th on printed a warning with a stack at each one. Fixed in 0.6.0 (`performance.clearGC()`, `hitch.js`).

## Night mode

![By day, gentle and strong at night: a light cover](docs/screenshots/night-mode.jpg)

At night a light cover (white, a shrill green) dazzles on the full-bright screen. The night mode (`night.js`) bends only
the bright tones down and leaves the dark ones as they are, so a dark cover looks the same as by day:

- brightness = (luma + the brightest channel) / 2, so a pure green counts as bright as it looks;
- below a knee nothing changes, above it a soft shoulder that never passes a maximum (Gentle: 115 → at most 180,
  Strong: 90 → at most 145, of 255);
- the three channels are scaled together (the hue stays); the brighter a saturated colour, the more it is drawn towards
  its grey, since a neon colour dazzles most;
- at night "Elements: Automatic" keeps the dark background under a light cover (no light plane), the text is drawn at
  85 % (Gentle) or 70 % (Strong), and the glow's colours go through the same curve.

It is applied once, when a cover's pictures are built (`cover.js`), so it costs nothing per frame. "Automatic" follows
the car's own day/night verdict (SOME/IP `Vehicle.statusDayNightChangeOver`, read only: the same switch that turns the
HMI dark); the diagnosis (Quelle › Tag/Nacht) shows what the car reports. Without the signal the page stays as by day.

## Language

- **Automatic** (the default): the app reads the car's display language over SOME/IP
  (`de.bmw.infotainment.hmi.hmicontext.HMIContext`, instance `HMI_CID`, field `currentDisplayLanguage`; the Store app
  robertn_store reads the same field). German (`DEUTSCH`) gives German, every other language English. The value is
  kept for the next start, so the first frame is already in the right language. The log shows
  `HMI language: <value> -> de|en`.
- **Setting Language:** Automatic / Deutsch / English.
- The page and the settings list are drawn in the chosen language (`lang.js`). Texts the HMI itself shows
  (the app's settings screen without the renderer, the "Diagnosis" button) come from the HMI's language tables:
  English in all of them, German in `de_DE` (`"hmiTexts"` in `app.json`).
- The diagnosis stays German: it is a tool for reading the car's log.

## Settings

There is no visible button for them on the page, so nothing gets in the way. There are two invisible areas:

- **Tap the top-left corner** or **push the controller up**: settings. The list lies over the player in calm
  colours on black (as the HMI's back-arrow column that lies over it on the left), in four sections, in a centred column; turn and press the controller or tap. **Customise player** opens a
  page of its own (colour, what is shown, layout). A value list or that page goes back with
  "Back", the settings back to the player with "Done" (top right, below the HMI's header strip). The controller
  pushed left and the HMI's back arrow on the left do the same while the list is open.
- **Tap the top-right corner** or **hold the controller pressed for 1 s**: diagnosis.

Both corners reach 240 x 180 px into the page (since 0.6.9; 200 x 140 before): the HMI's header strip lies over
their top ~100 px, its home button in the very corner, so a finger finds them just below it. The HMI's column at the
far left (x 0..84: home at the top, the back arrow below) always stays the HMI's: the car's renderer never gives an app
a tap there (`touch_area` 84,0,1836,720 on iDrive 7), so a finger on home still leaves the app (tried in 0.7.0).

**Quick tour** (since 0.6.9): on the first start a dark see-through layer over the player marks each of the two
corners as a quarter circle out of the screen's corner (inside the corner's 240 x 180 px), its icon in the middle of
the part a finger can use - on the left right of the HMI's column, so it does not point at home - and says, in the app's
language (German or English, as the HMI), what they open. "Got it", a tap anywhere or
the controller closes it for good (hidden setting `tourSeen`); a tap on a mark, or the controller pushed up, opens
that page straight away. Only on the renderer's full screen. "Show quick tour again" in the settings (General) shows it once more.

| Section | Setting | Values (default in bold) |
|---|---|---|
| Display | Design | **Classic** / Stage / Cinema / Ring / Vinyl / Wave / Night (black) / Colour field with dock |
| | Customise player › | a page of its own, see below |
| Glow | Moving cover colours | Off / **Calm** / Lively |
| | Frame rate | **60 fps (smooth)** / 30 fps (saves power) (only with the glow on) |
| | In the Night design | **Faint halo round the cover** / Full glow / Off (only in Night, with the glow on) |
| Night | Dim bright colours at night | **Automatic (when the car switches to night)** / Off |
| | Strength | **Gentle** / Strong (only with Automatic) |
| Idle mode | Cover only when unused | **on** / off: the controls always stay visible |
| | After | 5 / **8** / 15 / 30 / 60 s (only with idle mode on) |
| General | Language | **Automatic (as the car)** / Deutsch / English |
| | Demo data | **Auto** / Always / Never |
| | Show quick tour again | not a setting, an entry: forgets that the quick tour was seen, closes the settings and shows it over the player (since 0.7.2) |

**Customise player** (since 0.6.7):

| Section | Setting | Values (default in bold) |
|---|---|---|
| Colour | Elements | **Automatic (by the cover)** / Light (white) / Dark (black) (not in Night) |
| Show | Title, Artist, Album, Time line, Buttons | each **on** / off (Album only where a design shows it) |
| Layout | Button side | **Right of the cover** / Left of the cover (the page mirrored; only in Classic) |

- **Dark:** text, symbols and the time line in black, a little see-through; the play button a dark disc with a light
  symbol; glass panels light. The scene under them is lightened (the blurred cover towards white, no vignette; Cinema
  and Colour field: a light plane of the cover's own colour), so black stays readable on a dark cover too.
- **Automatic** (the default; cars that saved another value get it once, `"reset": 1`): dark on a light cover (mean luma at least 150 of 255), light on a dark one. A new cover's scenes
  are built in its own ink; the overlay changes with the cross-fade.
- **Show:** a line left out leaves no gap, the lines under it move up (Classic: the lines over it move down, the text
  stays on the time line). Time line off: no times and no seeking. Buttons off: no buttons to tap and no controller
  ring; a press on the controller plays or pauses. Everything off: the cover alone.

The app version stands under the list. With the renderer the settings always open as this list over the player
(0.6.3): 0.6.2 opened the HMI's own settings screen over it once, with the app name and that screen's title over each
other and a back arrow to the app list. A press on the player shows it is in front, so an HMI report that says
otherwise (covered by a popup, its settings screen shown) is set right; a renderer not ready yet is tried again for
1.5 s; why the list could not open is logged (`settings: ...`). The HMI's own header strip (home, app name, status
icons) lies over the full-screen surface: 0.6.3 drew the list's head under it, so "Done" could not be seen and the
HMI's back arrow left the app. Since 0.6.4 the head starts below that strip, the back arrow column is the app's while
the list is open (a tap there: back), and the player screen has no HMI title of its own (`"title": ""`), which the HMI
drew in orange behind the app name. Only without the GPU renderer does the app open the
HMI's settings list, without a title of its own (`"settingsTitle": ""`).

## Sources and control

- **First `MediaPlayer` per source** (`players.js`: Bluetooth A/B, CarPlay, Android Auto, USB; fields
  `currentItemMetadata`, `currentItemTime`, `playerState`). The source that is playing is shown; a paused source stays
  as long as the HMI shows the same song. The cover comes as a file (metadata `COVER_FILE`), which the app reads (at
  most 2 MB).
- **Otherwise `HmiMediaState`** (instance `HMI_CID`, fields `playerMetadata`, `trackProgress`, `coverArt`): whatever the
  HMI shows as media, radio for example. This source is display only.
- **Control** only for a `MediaPlayer` source: ⏮ ⏭ send `ITEM_PREV` / `ITEM_NEXT` (press and release via
  `sendButtonEvent`), the timeline `setTime`.
- **⏯ Pause and resume** mute and unmute the main speaker, exactly like a press on the car's volume knob (GENIVI audio
  manager `org.genivi.am.commandinterface.CommandControl`, `setSinkMuteState`, speaker 1). The car then pauses the phone
  itself and resumes it on unmute. Why: in the G23 (2026-12-05, Spotify over Bluetooth) the car answered
  `sendButtonEvent` `PAUSE`, `PLAY` and `STOP` with "OK", but the music kept playing. Muting paused it after 1.4 s,
  unmuting started it again. If the song was paused on the phone (not muted), the app also presses `PLAY`. Without the
  audio manager it uses the `PAUSE` / `PLAY` buttons.
- These are the only methods the app calls (`"_methods"` in `app.json`); it writes no fields. The log shows
  `control: next -> ITEM_NEXT OK`, `control: play -> MUTE OK` or the source's error, never titles. Without a
  controllable source: `control: <action> (keine steuerbare Quelle: HmiMediaState)`.
- Why this way: in the G23 (2026-12-05, Bluetooth) the cover chunks of `HmiMediaState` never arrived complete, while
  `MediaPlayer[ExternalDeviceBtA]` delivered title, time in ms, state and a JPEG cover as a file.
- On top of that the rotary encoder (`FrontCCU.statusRotaryEncoderState`, read only) wakes the full screen, and
  `HMIContext.currentDisplayLanguage` (read only) sets the language.

## Limits

- CarPlay and USB go through the same `MediaPlayer` interface but have not been checked in the car yet.
- No internet, no Spotify API, no instrument cluster, no HUD.
- Idle mode and the glow need the GPU renderer (`idrive7-renderd`) and the controller gate. Without them the app draws a
  PNG into the HMI's picture area, then without idle mode, glow or controls.
- Touch in the full screen needs the mgu-render/1 dialect with pixmaps (`"pixmaps": true` in `app.json`; kit changes in
  `kit/PATCHES-np.md`). If the renderer offers no pixmaps, the app falls back to the upstream dialect: pictures and the
  controller work, touch and the glow do not.
- Pause is mute: while paused the car is muted, as after a press on the volume knob. Turning the knob up starts the
  music as well.
- **Checked in the car (G23, Bluetooth):** cover file readable, ⏮ ⏭ and seeking work, pause/resume via mute tested
  live. CarPlay is still open. **0.5.0 in the car:** glow (30 and 60 fps) and language detection (HMI says `DEUTSCH`)
  work; a short stutter every 10–15 s. 0.5.1 reuses the frame buffers and measures the stutters (see Glow).
  **0.5.1 in the car:** 364 stutters in 13 minutes (GC 219, App 144, Renderer 1) and 294 full garbage collections,
  the longest 145 ms: the kit's forced collection every third second (fixed in 0.5.2). The app also stopped three
  times in 1.5 hours. **0.5.2 in the car:** the stops are the app manager's: `shutdown requested by MainApp` at an RSS
  of 230 MB, a `SIGTERM` at 180 MB. The memory rose only while the full screen showed and songs changed (75 → 208 MB;
  the JavaScript heap stayed at ~22 MB, the rest were pictures). Still ~1 stutter a second of 85–140 ms: the home-screen
  tile, drawn and sent as a PNG every second even behind the full screen. A song change stopped the page for ~1 s (the
  four pictures built in one go). 0.6.0 addresses all three (see Glow); not yet checked in the car.
  **0.9 in the car (2026-12-17):** ambient light by the cover on all 12 modules, ~190 ms a write, one colour everywhere
  in one write per bus (NAD 0), handing back on switch-off; the car's grey stand-in cover is dropped at song changes.
- A tile placed on the home screen with an older version may stay as an empty tile after the update to 0.6.0; it can
  be removed in the HMI's home-screen editing.
- Seeking right to the start goes to 0:01: in the G23 `setTime(0)` was not taken, every other time was.

## Ambient light by the cover

New in 0.9, off by default.

Setting **Ambient light › Cover colours on the ambient light**. On, the song's cover colours go onto the car's own
ambient lighting and change with the song - also while another screen shows. Off (the default), the app does not even
open the link to the car.

- **The way:** UDS through the head unit's TASU to the body controller (BDC 0x40), the same way as our own ambient app
  (`T3RRORTOAST/ambient-colorwheel`, `gs_ambient`): the BDC must answer as `BDC_G05` (0F2680); it lists its RGB modules
  (`22 DA5F` / `22 E3D1`) and takes a colour per module for up to 254 s (`2E DA5E` / `2E E3D1`), written again every
  2 minutes. Nothing is coded; when the app ends, the car takes over by itself after at most 254 s.
- **Only light colours:** an LED cannot show a dark colour, so every colour is taken at full value - navy becomes blue,
  brown becomes orange (`ambient_color.js`). Afterglow's night mode does **not** apply here: at night the light keeps
  the same colours. The brightness is its own setting (40-100 %).
- **Two zones**, as BMW's own two-colour pairs: the *lines* (dash and door lines) and *below* (footwells, door pockets,
  trays). *One colour everywhere* (default); *Two colours*: lines the cover's main colour, below its second (white
  when the cover has only one hue); or *Lines in the cover colour, footwell white*. The roof light cannot be reached this way
  (it follows the car's own colour; KB `signals/AMBIENT_SIGNALS.md`).
- **Black-and-white covers:** *White* (default), *Keep the last colour* or *The car's own colour* - never dark, never off.
- **The car's stand-in cover** (an 11800-byte JPEG, recognised by its sha1: a grey square with a picture sign, written into the cover file for
  1-3 s at a song change until the new cover has come) is dropped where covers come in (`media.js`): the page and the
  light keep the old cover until the new one is there (car test 2026-12-17).
- **The change at a new song.** A write takes ~200 ms on the MGU and the modules do not fade by themselves; the G23 has
  12 modules, so one round over all is ~2.4 s. *Fast*: with two colours a wave - each module once, straight to its new
  colour, the dash from the middle out, the doors, then the footwell; with one colour a real 2.5 s fade with one write
  per bus (NAD 0) a step. *Medium* (6 s, default) and *Gentle* (12 s) fade in steps, each module getting the colour of the moment
  its own write goes out, so neighbouring segments never drift apart.
- **When it hands back:** setting off, the car parked or locked (`VehicleCondition`), or 30 s without any song.
- **Only one app may drive the ambient light:** not together with `gs_ambient`'s "BDC-Licht", IterioDev's comfort tool
  or `ambient_config`.
- **Log for the car test:** `afterglow_ambient.log` in the app's data folder (1 MB, then `.1`), one JSON line per event:
  every UDS request to the BDC with its bytes, the module, how long it took and the answer or refusal (NRC); the BDC's
  identity and module list; every round, fade, renewal and hand-back; every decision (cover id, palette, colours picked,
  settings, why it waits) and the car's condition. No titles or artists. `setup/4-nowplaying-diagnose-holen.sh` fetches
  it with the report and the app log.
- Diagnosis page **Ambiente**: state, the two colours, modules, write and round times, whether NAD 0 is taken. Without
  a car (PC, emulator) or with demo data a simulated BDC takes the writes. `node tools/ambient_preview.js` writes
  `preview/ambient.html`: sample covers with the colours each zone setting gives, and the wave's timing.

## Structure

```
apps/afterglow/
  main.js     ties everything together: sources, control, covers, full screen, glow, language, diagnosis, controller
  players.js  MediaPlayer per source: title, time, state, cover file; buttons and seeking
  media.js    model: MediaPlayer first, else HmiMediaState (meta.js: reading fields, chunks.js: cover chunks)
  demo.js     demo songs for the PC and the emulator
  decode.js   PNG (own decoder) and JPEG (jpeg_decoder.js = jpeg-js, as steps)
  img.js      scaling, blurring, tone, rounded pasting, shadows (in-place ones also for a band of rows)
  cover.js    cover cache, finished opaque scenes at target size, and the cover "front" with alpha for the glow,
              built band by band
  slice.js    runs long work in slices of a few ms, the page drawing on between them
  glow.js     the glow: colours from the cover, cloud paths per mode, triangles per frame, its own clock
  night.js    the night mode: bright tones darker (a soft shoulder), the car's day/night signal
  ambient.js  ambient light by the cover: when to write, when to hand back (ambient_color.js picks the colours,
              ambient_bdc.js writes them to the BDC, ambient_sim.js is a BDC for the PC and the tests)
  hitch.js    stutter meter: renderer ticks, the app's answers, Node's garbage collections
  lang.js     English and German words, the HMI language, the settings' labels
  tour.js     the quick tour on the first start (where the settings and the diagnosis are)
  player.js   full screen, idle mode, cross-fades, the glow layer
  designs.js  the eight designs' overlays (text, timeline, buttons)
  diag.js     draws the diagnosis in the full screen (page, paging, closing)
  NOTICE      origin and licence texts, goes into the package
  report.js   diagnosis in five pages and as a file (diagnose.txt / diagnose.json)
  fmt.js      times, shortening, easing
  icon.png    app icon, 140×140 (tools/make_np_icon.js)
kit/          copy of cauliflowermossgrape/idrive7-apps (runtime, renderer 2.1.11, tools)
              plus own font atlases kit/runtime/fonts/np_*.json (with umlauts)
test/         node test/run.js
tools/        bake_np_fonts.py bakes the fonts; make_np_icon.js draws the icon
```

The renderer scales pictures by nearest pixel, so `cover.js` puts together one finished picture per cover and layout
and sends it to the renderer only when it changes. Text, timeline and buttons are drawn live over it. With the glow on
there is one more picture per cover and layout: the cover "front", with per-pixel alpha, over the clouds.

## Diagnosis

To open it: in the full screen hold the controller pressed for 1 s, tap the top-right corner, or choose the HMI button
"Diagnosis". It appears on the same screen as the player (a separate HMI screen was treated by the HMI as a popup and
flickered with the player). Paging: tap ‹ and ›, or turn the controller (a ring moves over ‹ › ✕) and press. Closing:
✕, push the controller left, hold it for 1 s, or "Diagnosis" again. Dots for the pages are at the bottom; version, page
and time on the right, so a photo speaks for itself. The diagnosis is in German.

| Page | Contents |
|---|---|
| Quelle (source) | source shown, whether controllable, last command and answer, MediaPlayer sources, display mode (glow, renderer fps and ms, language), renderer |
| Cover | chunks, format (JPEG/PNG), size, decode time, errors; cover files read, error code and folder |
| Schnittstellen (interfaces) | all media sources side by side (MediaPlayer per source, HmiMediaState, CarPlay, catalogue) |

The catalogue (the unit's SOME/IP interface list, 4.9 MB on the G23) is read one interface at a time and only a
summary of ~9 KB is kept, also in `catalog-summary.json` in the data folder, so later starts do not read the
catalogue at all until the unit's software changes it. Parsed whole (up to 0.6.1) it grew the heap by ~30 MB for
good each run the diagnosis was opened (0.6.1 in the car: RSS ~200 MB, close to where the app manager stops an
app); now ~13 MB the first time and nothing after that.
| System | uptime, Node and its start options (whether a GC can be forced, heap limit), memory with the highest RSS, stutters (count by cause, the last one, garbage collection), state of the report file |

The app writes the same values as `diagnose.txt` and `diagnose.json` into its data folder: 90 s after start, every
10 min, and every 10 s while the diagnosis is open. No titles, artists or pictures. To fetch them
over ENET, read only: `setup/4-nowplaying-diagnose-holen.sh` puts the files and the app's log under
`setup/state/nowplaying/`.

## Testing without a car

```bash
node test/run.js
```

All unit tests. Preview pictures go to `preview/`.

```bash
node test/make_fixtures.js
```

Makes the test covers again (needs `sips` on macOS).

```bash
node kit/tools/emu.js afterglow
```

Emulator at http://localhost:8077, with demo songs.

```bash
python3 kit/tools/build.py afterglow --preview-only
```

Offline preview of the package, without the SDK.

In the car the app runs on Node 8.16. `test/syntax.test.js` checks that no newer syntax is used.

## Installation

This repo is a Store source (`mgu-repo.json` in the root, channel "Branch"). The Store builds the app on the head unit
and only downloads the app folder, `kit/tools/build.py` and the paths under `"shared"` (about 3 MB) for that; tests,
emulator, renderer sources and previews stay on GitHub. The installed package only carries what the app loads
(`"package"` in `app.json`, about 1.4 MB). `node test/run.js store_build` replays this.

Until 0.6.4 the app was called *Now Playing* (id `gs_nowplaying`). Since 0.6.6 its id and folder are `afterglow`: the
Store offers it as a new app. Install Afterglow once and remove the old copy; the settings start from their defaults.

No BMW SDK in the repo: `oap-sdk/` is ignored; the head unit puts its donor app's SDK there.

The source requires `idrive7-renderd` 2.1.11 and `mgu-inputgate` 1.0.0. The Store ties tools to their first source: if
you already have them from cauliflowermossgrape/idrive7-apps, update them there (the current version there is newer
than 2.1.11).

## Origin and licences

- Kit: © cauliflowermossgrape et al., MIT (`LICENSE`).
- `apps/afterglow/jpeg_decoder.js`: jpeg-js 0.4.4, BSD-3-Clause, with one line changed for Node 8. It sits at the
  top of the app folder because `build.py` packs subfolders into `.pack` files (a `require` into one would miss in the
  car).
- Fonts `np_*`: baked from the Ubuntu font family (Ubuntu Font Licence 1.0, https://ubuntu.com/legal/font-licence).
- `probe.js` takes parts of arefahmad/idrive7-apps (MIT). Origin and all licence texts are in
  `apps/afterglow/NOTICE`; the file goes into the package.
- How the cover chunks are put together is written independently. The field names of `HmiMediaState` come from the
  public app "Cockpit Plus" (GPL-3.0), whose code was not taken.
- The way the HMI language is read (`HMIContext.currentDisplayLanguage`) follows robertn_store; no code was taken.
