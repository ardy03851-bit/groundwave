# Groundwave — a live radio atlas

A world map of live radio. 21,248 stations from 206 countries, plotted at their real
transmitter coordinates. Zoom anywhere, tap a signal, listen.

Built for iPad first: touch panning, pinch zoom, large hit targets, no hover-only
affordances.

## The design

The interface is set like a printed atlas: warm paper, hairline rules, small monospaced
annotations, and a single burnt-red accent reserved for the station you are listening to.
The map is the picture and everything else is lettering around it. Small, clean press
ripples make controls feel tactile without adding grain, glow, or heavyweight effects.

Station marks are ink dots with a paper hairline; clusters are ink discs carrying a
numeral. Selecting a station drops a red core with a thin paper ring.

## What it does

- **Full world map** with clustered station markers that split apart as you zoom in
- **21,248 live streams** from the [radio-browser.info](https://www.radio-browser.info/) open directory
- **Search** across station names, countries and genres, with keyboard support (`/` to focus, `Enter` to play)
- **Genre filters** — jazz, classical, news, sport, talk, rock, pop, electronic, hip-hop, soul, reggae, latin, country, folk, world, ambient, oldies
- **Saved stations** kept in local storage, plus volume persistence
- **Deep links** — every station has a URL (`#s=<id>`) you can share
- **Live "nearby signals"** — four closest transmitters to whatever you are listening to
- **Stream failover** — a dropped handshake is retried once before the signal is called lost
- **When a station is off air**, the panel names it and offers stations on the same band
  nearby, ranked by signal and audience, so there is always something else to try
- **Shuffle** — vote-weighted random pick from anywhere on the planet
- **Live video, where a stream really has a picture** — see below

## Live video

The directory is a radio directory, so video is offered only where a stream might honestly
carry a picture. `videoKind()` in `assets/js/data.js` looks at the stream itself — a `.m3u8`
or `.mpd` manifest, a progressive `.mp4`/`.webm`/`.m4v`/`.ogv`, or a `.m3u` playlist — and
nothing else: no names, no tags, no video-platform homepages. That is **seven** stations in
this index out of 21,248, which is why they are worth marking.

- They are drawn in signal blue (`#2c5b7d`) above the ink dots, carry the same blue dot in
  the index list, and have a **Live video** chip that filters the map to them.
- Selecting one offers a preview in the detail panel. Pressing it pauses the radio, resolves
  a `.m3u` playlist to the stream inside it, attaches that stream to a real `<video>` and
  waits for metadata. **Only `videoWidth > 0` is allowed to claim a picture.** Anything else
  is reported in the panel and the radio comes straight back: sound only, HLS that this
  browser cannot decode (everything but Safari and iOS, since no third-party demuxer is
  shipped), a refusal, or no answer within nine seconds.
- The preview lives in a floating stage above the player bar rather than inside the panel,
  so re-rendering the panel — every save, every play state — cannot kill it. Closing it puts
  the radio back exactly where it was; a dropped connection drops the picture and says so.

There is no pretending in this feature. A blue dot is a *candidate*, and the stream decides.

## The WebGL work

The interface is drawn as cut paper: flat matte fills, crisp die-cut edges, directional
shadows, and no grain anywhere. Twelve small shaders in `assets/js/fx/` carry that
language across the atlas, mounted from a single place (`assets/js/effects.js`) so the
controller never talks to a shader directly. Every one is a stand-alone classic script that
registers itself on `window` and keeps its own Canvas 2D fallback.

1. **Vector map** — MapLibre GL draws OpenFreeMap's planet tiles through a custom paper
   cartographic style: pale sea, cream land, hairline coastlines, letterspaced place
   labels, and station geometry rendered as native GL layers rather than DOM markers.
2. **Signal layer** — a full-screen canvas above the map, drawn only while a transmission
   is marking itself. Choosing a station sends a cut-paper mark outward from its
   transmitter: a soft paper wash, three die-cut rings each carrying an ink shadow and an
   ivory cut edge, a fan of survey ticks and a short core flash. While the station stays on
   air a quiet pair of rings returns every few seconds. Rings only — the fire that used to
   rise here has moved to the entry. Nothing is drawn when the map is idle, and the whole
   layer is one shader pass.
3. **Field fire** — every text field carries the prompt-bar's keystroke flame, cut down to
   the frame of the field: a cut-paper tongue lifting out of the bottom edge as each letter
   lands, two faceted embers off its tip, a lip ripple along the hairline, a warm wash behind
   the writing and a filament that travels the rim while the field is in use. It is one
   canvas for the whole page rather than one per field, it follows whichever field has
   focus, it draws nothing while the page is idle, and calm draws a single still. The site
   already had the search tuner inside that field; the two are deliberately different
   scales, so the bar reads as tuned *and* as written in.
4. **Connection fire** — the player bar carries a paper flame instead of a level meter.
   Its size and steadiness follow the measured link: offline (no flame), weak (a sputtering
   ember), fair, strong, peak (a tall, still flame). The reading comes from
   `navigator.connection` where it exists, from the real cost of the station-index download,
   and from how the stream itself is buffering; a state change throws a short ignition
   surge. The same state is written to `aria-label` and `title`, and without WebGL four
   printed bars stand in.

### Across the interface

- **Presses** — one shared canvas, one GL context, re-parented into whichever control was
  pressed: a paper ripple for controls, a stamp for the transport and genre chips. The
  fallback is the old CSS ripple.
- **Search** — the field wakes a paper tuner while it is in use; the scan head slides to
  whatever result is highlighted, and locks with a ping when one is chosen.
- **Save** — the bookmark button *is* a cut-paper badge: an ink disc that fills with the
  signal red and stamps a cream tick when a station is saved.
- **Volume** — a circular paper dial (drag anywhere on it) with the native range input kept
  behind it for keyboard and assistive technology.
- **Labels** — the panel title and the station name get a scissor-cut tape that sweeps in
  when the panel or the station changes.
- **Transport** — back, play/pause and forward are one cut-paper deck: a coral medallion
  that morphs between play and pause, two machined wing keys, and a recessed rail whose
  filament runs while a station is live. The three DOM buttons stay in the document and in
  the tab order underneath it, so keyboard and screen-reader users keep the transport they
  already had; without WebGL the deck stands down and the plain keys are visible again.
- **On-air beacon** — the player's status dot is a printed dot that emits harmonic paper
  rings while a station is playing, and holds still when it is not.

Press animations are assigned by what a control *does*, not to every control that exists:
a stamp on a station, a fold on a genre filter, a confetti burst on Shuffle (a surprise
should feel like one), a quiet ripple on a panel sheet. Map zoom, close crosses, the clear
button and the mute toggle get nothing — they are used dozens of times a minute, and a ring
under each of those stops reading as weight and starts reading as noise.

All of them respect `prefers-reduced-motion` (and the customise sheet's **Calm** setting,
which throws the same switch), none respond to a finger dragged across the map, and none
keep a render loop alive while idle.

At startup, a cut-paper entry burn comes first: a glass orb engulfed in paper flame, once
per session, over the loader — smoking ivory through ember, amber and crimson, then
cross-fading to the loader composition underneath. Any touch or key cuts it short and the
loader takes over; a device without WebGL never sees it at all.

Below that, a small radio-and-fire mark and a layered paper curtain frame the loader. The
mark spins above the title while a cut-paper bay underneath fills with the real
station-index progress. The bay is not a decoration: it is measured from the live DOM
progress rule, so it sits exactly where the readable meter sits and can never be drawn
across the lettering — and the same line becomes the seam the sheets part along, so the
progress rule reads as the incision that opens the atlas. The curtain opens across five
staggered cut-paper sheets with a slant, a bow and a clean edge shadow. Both temporary
WebGL canvases are released after the reveal; a paper progress bar and static SVG mark
remain as graceful fallbacks, and the reveal always completes — a watchdog hands control
back to the app even if the GPU drops a frame or loses its context.

### Nothing is drawn into a box that does not exist yet

A shader canvas inherits its bitmap size from the element it is mounted into, so a
control that is still `display: none` — the transport before the first station, the volume
dial on a phone, the deck inside a wrapper that has not been shown — gives the canvas no
pixels, and the art is then drawn at the wrong scale until something happens to resize it.
That is what "the animation sometimes doesn't run" looked like. Three rules keep it from
happening:

- **Show, then build.** The deck's wrapper is made visible before the deck is constructed,
  and put back if the shader cannot start.
- **Measure after layout.** Every canvas in the player bar is re-measured on the frame after
  the bar is revealed and again after a breakpoint, through one `resizePlayer()` call that
  reaches the deck, signal fire, dial, beacon, save badge and the tape under the station
  name. The deck and the beacon gained the public `resize()` they were missing, and the deck
  retries its own measurement for a few frames if its host still has no box.
- **Read the player, not the label.** The deck shows its pause face while a stream is
  *loading*, because that is what the button now does; reading `status === 'playing'` made
  the morph snap back to a play triangle for the whole handshake.

Press ripples survive their own control: a ring that lands on a list row which is then
re-rendered is moved to a fixed-positioned canvas where the row stood and finishes there,
instead of disappearing with the node it was attached to.

## Customising

`customise.html` is a second page in the same paper: one column of cards over a slow,
non-interactive paper wash (no pointer listeners at all — it cannot be stirred). It holds
three stored decisions and nothing else:

- **Paper** — Ivory, Chalk or Dusk. The tokens move on `<html>`, and because MapLibre paints
  its own canvas the same choice is pushed into the style as paint properties, so the sea
  and the page are always the same stock.
- **Motion** — Full or Calm. Calm throws the same switch as `prefers-reduced-motion`: the
  entry burn, press layer, search tuner, deck, beacon and field fire stand down (the field
  effect keeps a single still frame rather than a loop); the controls, including the volume
  dial, keep working.
- **Signal fire** — off leaves the player's printed signal bars instead of the flame.

The choice is written to `localStorage` and re-applied by an inline script in `<head>` of
both pages before the first paint, so a tinted atlas never flashes ivory, and the atlas
picks up a change made in the other tab through its `storage` listener. The page's transport
deck is the real deck: play runs the wash, back and forward step the paper.

## Station logos

`assets/js/logo.js` resolves a mark for every station through a chain: the broadcaster's
declared favicon, then the site's icon by hostname, then a monogram set in type. Tiles are
small paper stamps so mixed sources still read as one system. Failures advance down the
chain instead of showing a broken frame.

## Running locally

Static site, no build step:

```bash
python3 -m http.server 8080
# open http://localhost:8080
```

## Stack

Vanilla ES modules. No framework, no bundler, no build.

- [MapLibre GL JS](https://maplibre.org/) and [Lucide](https://lucide.dev/) are served locally from `assets/vendor` so a CDN delay cannot block startup
- [OpenFreeMap](https://openfreemap.org/) for vector tiles and fonts
- [radio-browser.info](https://www.radio-browser.info/) for the station directory
- [Satoshi](https://www.fontshare.com/fonts/satoshi) via Fontshare, IBM Plex Mono via Google Fonts (loaded non-blocking; system fallbacks are used until available)
- Vendor license notices are in `assets/vendor/`

## Data

`data/stations.json` is a snapshot of stations with coordinates, generated from the
radio-browser API (`has_geo_info=true`, `hidebroken=true`, ordered by votes). Each entry
is `[name, url, countryCode, lat, lon, bitrate, votes, tags, genre, favicon, site]`.

Streams are hosted by the broadcasters. Availability varies; a station that fails to
connect shows a "signal lost" state rather than breaking playback.

## Attribution

Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, tiles by
[OpenFreeMap](https://openfreemap.org/). Station directory © [radio-browser.info](https://www.radio-browser.info/).
