/* Data layer: station index, country names, genre taxonomy, search */

export const GENRES = [
  { id: 'jazz', label: 'Jazz' },
  { id: 'classical', label: 'Classical' },
  { id: 'news', label: 'News' },
  { id: 'sport', label: 'Sport' },
  { id: 'talk', label: 'Talk' },
  { id: 'rock', label: 'Rock' },
  { id: 'pop', label: 'Pop' },
  { id: 'electronic', label: 'Electronic' },
  { id: 'hiphop', label: 'Hip-hop' },
  { id: 'soul', label: 'Soul' },
  { id: 'reggae', label: 'Reggae' },
  { id: 'latin', label: 'Latin' },
  { id: 'country', label: 'Country' },
  { id: 'folk', label: 'Folk' },
  { id: 'world', label: 'World' },
  { id: 'ambient', label: 'Ambient' },
  { id: 'oldies', label: 'Oldies' }
];

export const genreLabel = (id) => {
  const g = GENRES.find((x) => x.id === id);
  if (g) return g.label;
  if (id === 'other') return 'General';
  return id ? id.charAt(0).toUpperCase() + id.slice(1) : 'General';
};

export const stations = [];
export const countries = {};
let genreCounts = {};

export function genreCount(id) {
  return genreCounts[id] || 0;
}

/* Which streams might carry a picture.

   The directory is a radio directory, so almost nothing here is video. What it
   does contain is a small number of HLS manifests, DASH manifests, progressive
   MP4/WebM files, Nullsoft video (NSV) streams and `.m3u` playlists that may
   point at any of those. The extension is only a *hint*: the browser has to
   confirm an actual video track before the atlas offers to play one (see
   assets/js/video.js). Nothing is invented from a station's name or tags. */
/* Which streams in this radio directory might carry a picture.
   The list is deliberately short. `.nsv` is excluded even though it looks like
   a video extension: in Shoutcast and SAM Broadcaster a mount called
   `stream.nsv` is an ordinary audio mount, and twenty of them here would
   otherwise turn a promise of video into twenty apologies. Only a real
   `<video>` metadata probe is allowed to confirm a picture. */
const VIDEO_EXT = {
  m3u8: 'hls',
  mpd: 'dash',
  mp4: 'file',
  m4v: 'file',
  webm: 'file',
  ogv: 'file',
  m3u: 'playlist'
};

/* Rank what a probe is most likely to be able to draw: a progressive file is
   the surest bet, an HLS manifest the next, and a bare `.m3u` playlist has to
   be read before anything is known about it. */
const VIDEO_RANK = { file: 0, hls: 1, dash: 2, playlist: 3 };

export function videoKind(url) {
  const path = String(url || '').split('?')[0].split('#')[0];
  const tail = path.slice(path.lastIndexOf('/') + 1);
  const dot = tail.lastIndexOf('.');
  if (dot < 0) return null;
  return VIDEO_EXT[tail.slice(dot + 1).toLowerCase()] || null;
}

export function videoRank(kind) {
  return kind in VIDEO_RANK ? VIDEO_RANK[kind] : 9;
}

function normaliseName(s) {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

async function fetchJSON(path, timeoutMs = 20000, attempts = 2) {
  let lastError;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(path, { signal: controller.signal, cache: 'force-cache' });
      if (!response.ok) throw new Error(`${path} returned ${response.status}`);
      return await response.json();
    } catch (err) {
      lastError = err;
      if (attempt + 1 < attempts) await new Promise((resolve) => setTimeout(resolve, 350));
    } finally {
      clearTimeout(timeout);
    }
  }
  throw new Error(`Could not load ${path}: ${lastError && lastError.message ? lastError.message : 'network error'}`);
}

export async function loadData(onProgress = () => {}) {
  if (stations.length) return stations;
  onProgress(0.08, 'Contacting the station index');
  // Country labels are useful but not required for startup. Let the atlas open
  // with station codes if this small secondary index is temporarily unavailable.
  const [rawStations, rawCountries] = await Promise.all([
    fetchJSON('data/stations.json'),
    fetchJSON('data/countries.json', 5000, 1).catch(() => ({}))
  ]);
  onProgress(0.45, 'Reading the airwaves');
  onProgress(0.7, 'Plotting transmitters');

  Object.assign(countries, rawCountries);

  genreCounts = {};
  for (let i = 0; i < rawStations.length; i++) {
    const r = rawStations[i];
    if (!Array.isArray(r) || !r[0] || !r[1]) continue;

    /* Coordinates come from an open directory, so a handful of rows carry a
       swapped or out-of-range pair. A latitude past the poles cannot be
       projected, and one bad feature is enough to bend the whole map. */
    let lat = Number(r[3]);
    let lon = Number(r[4]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    if (Math.abs(lat) > 90 && Math.abs(lon) <= 90) {
      const swap = lat;
      lat = lon;
      lon = swap;
    }
    if (Math.abs(lat) > 85 || Math.abs(lon) > 180) continue;

    const country = countries[r[2]] ? countries[r[2]][0] : (r[2] || 'Unknown');
    const tags = r[7] ? String(r[7]).split(',').filter(Boolean) : [];
    const genre = r[8] || 'other';
    const name = String(r[0]);
    const url = 'https://' + String(r[1]).replace(/^https?:\/\//, '');
    const st = {
      id: stations.length,
      name,
      url,
      video: videoKind(url),
      cc: r[2],
      country,
      lat,
      lon,
      bitrate: Number(r[5]) || 0,
      votes: Number(r[6]) || 0,
      tags,
      genre,
      logo: r[9] || '',
      site: r[10] || '',
      search: normaliseName(name + ' ' + country + ' ' + genre + ' ' + tags.join(' '))
    };
    stations.push(st);
    genreCounts[genre] = (genreCounts[genre] || 0) + 1;
  }

  onProgress(0.9, 'Tuning the receiver');
  return stations;
}

export function countryCount() {
  return Object.keys(countries).length;
}

function stationFeature(station) {
  return {
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [station.lon, station.lat] },
    // Keep map payloads lean; station names and stream metadata stay in the
    // local station index and are only materialized in the UI when selected.
    properties: { id: station.id, g: station.genre, v: station.video ? 1 : 0 }
  };
}

export function toGeoJSON() {
  return { type: 'FeatureCollection', features: stations.map(stationFeature) };
}

// Build features in frame-sized batches so the loader can paint its last
// progress updates and iPads don't get a long main-thread freeze.
export async function toGeoJSONAsync(onProgress = () => {}, batchSize = 900) {
  const features = new Array(stations.length);
  const total = stations.length;
  for (let start = 0; start < total; start += batchSize) {
    const end = Math.min(total, start + batchSize);
    for (let i = start; i < end; i++) features[i] = stationFeature(stations[i]);
    onProgress(total ? end / total : 1);
    if (end < total) {
      await new Promise((resolve) => {
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => resolve());
        else setTimeout(resolve, 0);
      });
    }
  }
  return { type: 'FeatureCollection', features };
}

/* Stations the atlas will offer a picture for, most-listened first. */
export function videoStations() {
  return stations
    .filter((s) => s.video)
    .sort((a, b) => videoRank(a.video) - videoRank(b.video) || b.votes - a.votes);
}

export function searchStations(query, limit = 40) {
  const q = normaliseName(query);
  if (!q) return [];
  const tokens = q.split(' ').filter(Boolean);
  const out = [];
  for (let i = 0; i < stations.length; i++) {
    const s = stations[i];
    if (!tokens.every((t) => s.search.includes(t))) continue;
    let score = 0;
    const name = s.search;
    if (name.startsWith(q)) score += 120;
    else if (name.includes(' ' + q)) score += 80;
    else if (name.includes(q)) score += 55;
    if (normaliseName(s.country).startsWith(q)) score += 45;
    if (s.genre === q) score += 40;
    score += Math.min(30, Math.log10(s.votes + 10) * 7);
    out.push({ s, score });
  }
  out.sort((a, b) => b.score - a.score || b.s.votes - a.s.votes);
  return out.slice(0, limit).map((x) => x.s);
}

export function nearestStations(station, limit = 5) {
  const out = [];
  for (let i = 0; i < stations.length; i++) {
    const s = stations[i];
    if (s.id === station.id) continue;
    const dLat = (s.lat - station.lat) * 111;
    const dLon = (s.lon - station.lon) * 111 * Math.cos((station.lat * Math.PI) / 180);
    const d = Math.sqrt(dLat * dLat + dLon * dLon);
    if (d < 65) out.push({ s, d });
  }
  out.sort((a, b) => b.s.votes - a.s.votes || a.d - b.d);
  return out.slice(0, limit).map((x) => x.s);
}

export function stationsInBounds(bounds, limit = 80, genre = 'all') {
  const { west, south, east, north } = bounds;
  const wrap = east - west > 360 ? 0 : 360;
  const filterGenre = genre && genre !== 'all';
  const out = [];
  for (let i = 0; i < stations.length; i++) {
    const s = stations[i];
    if (s.lat < south || s.lat > north) continue;
    /* `video` is a lens, not a genre: the same bounds, filtered to the streams
       that can carry a picture. */
    if (genre === 'video') {
      if (!s.video) continue;
    } else if (filterGenre && s.genre !== genre) continue;
    if (wrap === 0) {
      out.push(s);
      continue;
    }
    let lon = s.lon;
    if (lon < west) lon += 360;
    if (lon >= west && lon <= east) out.push(s);
  }
  /* In the video lens the surest pictures come first: a progressive file, then
     a manifest, then a playlist that still has to be read. Elsewhere, ears
     decide, and popularity is the only ordering that means anything. */
  if (genre === 'video') {
    out.sort((a, b) => videoRank(a.video) - videoRank(b.video) || b.votes - a.votes);
  } else {
    out.sort((a, b) => b.votes - a.votes);
  }
  return { items: out.slice(0, limit), total: out.length };
}

export function randomStation() {
  // Weighted toward stations people actually listen to
  const pool = stations;
  for (let attempt = 0; attempt < 24; attempt++) {
    const s = pool[(Math.random() * pool.length) | 0];
    if (s && Math.random() < Math.min(0.92, 0.25 + Math.log10(s.votes + 10) / 6)) return s;
  }
  return pool[(Math.random() * pool.length) | 0];
}
