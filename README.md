# Groundwave — a live radio atlas

A world map of live radio. 21,248 stations from 206 countries, plotted at their real
transmitter coordinates. Zoom anywhere, tap a signal, listen.

Built for iPad first: touch panning, pinch zoom, large hit targets, no hover-only affordances.

## What it does

- **Full world map** with clustered station markers that expand as you zoom in
- **21,248 live streams** pulled from the [radio-browser.info](https://www.radio-browser.info/) open directory
- **Search** across station names, countries and genres, with keyboard support (`/` to focus, `Enter` to play)
- **Genre filters** — jazz, classical, news, sport, talk, rock, pop, electronic, hip-hop, soul, reggae, latin, country, folk, world, ambient, oldies
- **Saved stations** kept in local storage, plus volume persistence
- **Deep links** — every station has a URL (`#s=<id>`) you can share
- **Live "nearby signals"** — four closest transmitters to whatever you are listening to
- **Surprise me** — vote-weighted random pick from anywhere on the planet

## The WebGL work

Three layers of GPU rendering:

1. **Vector map** — MapLibre GL renders OpenFreeMap's planet tiles with a custom dark
   cartographic style: ink-black water, desaturated land, letterspaced country labels.
2. **Signal aura** — a custom WebGL layer with a hand-written fragment shader draws
   breathing radar rings and a core bloom around the station you are listening to.
3. **Oscilloscope** — the player card runs a fragment-shader waveform ribbon driven by
   the audio element's playback state.

All three respect `prefers-reduced-motion`.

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
- [Zodiak](https://www.fontshare.com/fonts/zodiak) and [Satoshi](https://www.fontshare.com/fonts/satoshi) via Fontshare, IBM Plex Mono via Google Fonts
- [Lucide](https://lucide.dev/) icons

## Data

`data/stations.json` is a snapshot of stations with coordinates, generated from the
radio-browser API (`has_geo_info=true`, `hidebroken=true`, ordered by votes). Each entry
is `[name, url, countryCode, lat, lon, bitrate, votes, tags, genre]`.

Streams are hosted by the broadcasters. Availability varies; a station that fails to
connect shows a "signal lost" state rather than breaking playback.

## Attribution

Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, tiles by
[OpenFreeMap](https://openfreemap.org/). Station directory © [radio-browser.info](https://www.radio-browser.info/).
