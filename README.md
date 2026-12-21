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

Three layers of GPU rendering:

1. **Vector map** — MapLibre GL draws OpenFreeMap's planet tiles through a custom paper
   cartographic style: pale sea, cream land, hairline coastlines, letterspaced place
   labels, and station geometry rendered as native GL layers rather than DOM markers.
2. **Signal layer** — a full-screen canvas above the map, drawn only while a transmission
   is marking itself. Choosing a station sends a short cluster of hairline rings outward
   from its transmitter; each ring slows as it spends itself and dies out. The rings use
   a restrained burnt-red ink tone and fine edges, so they read as a survey instrument
   rather than a glow. They return softly every few seconds while the station is on air.
   Nothing is drawn when the map is idle, and the whole layer is one shader pass.
3. **On-air mark** — the player bar carries a small, matte radio seal: cream broadcast
   arcs on an ink disc with the station accent at its core. Its restrained cadence is
   smooth at the display refresh rate and only animates while connecting or playing;
   there is no grain, shimmer, or idle render loop.

All three respect `prefers-reduced-motion`, and none of them respond to a finger dragged
across the map.

At startup, a small radio-and-fire mark and a layered paper curtain frame the loader.
The mark spins above the title while a paper meter underneath carries the real
station-index progress — there is only ever one progress readout on screen, and the
shader curtain stays a plain sheet so nothing is drawn across the lettering. Once map
data and controls are ready the curtain parts from the centre: five staggered cut-paper
sheets with a slant, a bow and a clean edge shadow. Both temporary WebGL canvases are
released after the reveal; a paper progress bar and static SVG mark remain as graceful
fallbacks, and the reveal always completes — a watchdog hands control back to the app
even if the GPU drops a frame or loses its context.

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
