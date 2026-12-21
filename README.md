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

## The WebGL work

The interface is drawn as cut paper: flat matte fills, crisp die-cut edges, directional
shadows, and no grain anywhere. Seven small shaders in `assets/js/fx/` carry that language
across the atlas, mounted from a single place (`assets/js/effects.js`) so the controller
never talks to a shader directly.

1. **Vector map** — MapLibre GL draws OpenFreeMap's planet tiles through a custom paper
   cartographic style: pale sea, cream land, hairline coastlines, letterspaced place
   labels, and station geometry rendered as native GL layers rather than DOM markers.
2. **Signal layer** — a full-screen canvas above the map, drawn only while a transmission
   is marking itself. Choosing a station sends a cut-paper flare outward from its
   transmitter: a soft paper wash, three die-cut rings each carrying an ink shadow and an
   ivory cut edge, a fan of survey ticks and a short core flash, with a gouache flame
   rising from the point. While the station stays on air a quiet pair of rings returns
   every few seconds. Nothing is drawn when the map is idle, and the whole layer is one
   shader pass.
3. **Connection fire** — the player bar carries a paper flame instead of a level meter.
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
- **Map** — a short paper flare burns at the transmitter you just tuned.

All of them respect `prefers-reduced-motion`, none respond to a finger dragged across the
map, and none keep a render loop alive while idle.

At startup, a small radio-and-fire mark and a layered paper curtain frame the loader. The
mark spins above the title while a cut-paper bay underneath fills with the real
station-index progress. The bay is not a decoration: it is measured from the live DOM
progress rule, so it sits exactly where the readable meter sits and can never be drawn
across the lettering — and the same line becomes the seam the sheets part along, so the
progress rule reads as the incision that opens the atlas. The curtain opens across five
staggered cut-paper sheets with a slant, a bow and a clean edge shadow. Both temporary
WebGL canvases are released after the reveal; a paper progress bar and static SVG mark
remain as graceful fallbacks, and the reveal always completes — a watchdog hands control
back to the app even if the GPU drops a frame or loses its context.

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
