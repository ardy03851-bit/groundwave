# Groundwave — a live radio atlas

A world map of live radio. 21,248 stations from 206 countries, plotted at their real
transmitter coordinates. Zoom anywhere, tap a signal, listen.

Built for iPad first: touch panning, pinch zoom, large hit targets, no hover-only
affordances.

## The design

The interface is set like a printed atlas: warm paper, hairline rules, small monospaced
annotations, and a single burnt-red accent reserved for the station you are listening to.
No glass, no glow, no gradients — the map is the picture and everything else is
lettering around it.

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
2. **Liquid layer** — a full-screen canvas above the map that draws a bead of dark liquid
   under your finger as you drag the atlas. The bead has a domed body, a specular crest,
   a cast shadow and a thin iridescent meniscus; it stretches along its direction of travel
   and settles back into a circle when you stop. Choosing a station sends prismatic rings
   outward from its transmitter, and they keep arriving softly while it is on air.
   Nothing is drawn while the map is idle, and the whole layer is one shader pass.
3. **Signal droplet** — the player bar holds a second liquid volume. It breathes, ripples
   with the playback level, and carries the same prismatic rim at 54px.

All three respect `prefers-reduced-motion`; the liquid layer draws nothing at all when
motion is reduced.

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

- [MapLibre GL JS](https://maplibre.org/) for the map
- [OpenFreeMap](https://openfreemap.org/) for vector tiles and fonts
- [radio-browser.info](https://www.radio-browser.info/) for the station directory
- [Satoshi](https://www.fontshare.com/fonts/satoshi) via Fontshare, IBM Plex Mono via Google Fonts
- [Lucide](https://lucide.dev/) icons

## Data

`data/stations.json` is a snapshot of stations with coordinates, generated from the
radio-browser API (`has_geo_info=true`, `hidebroken=true`, ordered by votes). Each entry
is `[name, url, countryCode, lat, lon, bitrate, votes, tags, genre, favicon, site]`.

Streams are hosted by the broadcasters. Availability varies; a station that fails to
connect shows a "signal lost" state rather than breaking playback.

## Attribution

Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, tiles by
[OpenFreeMap](https://openfreemap.org/). Station directory © [radio-browser.info](https://www.radio-browser.info/).
