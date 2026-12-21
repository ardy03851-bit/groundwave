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

function normaliseName(s) {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export async function loadData(onProgress = () => {}) {
  onProgress(0.08, 'Contacting the station index');
  const [stationRes, countryRes] = await Promise.all([
    fetch('data/stations.json'),
    fetch('data/countries.json')
  ]);
  if (!stationRes.ok) throw new Error('Station index unavailable');
  if (!countryRes.ok) throw new Error('Country index unavailable');
  onProgress(0.45, 'Reading the airwaves');
  const rawStations = await stationRes.json();
  const rawCountries = await countryRes.json();
  onProgress(0.7, 'Plotting transmitters');

  Object.assign(countries, rawCountries);

  genreCounts = {};
  for (let i = 0; i < rawStations.length; i++) {
    const r = rawStations[i];
    const country = countries[r[2]] ? countries[r[2]][0] : r[2];
    const tags = r[7] ? r[7].split(',').filter(Boolean) : [];
    const genre = r[8] || 'other';
    const name = r[0];
    const st = {
      id: i,
      name,
      url: 'https://' + r[1],
      cc: r[2],
      country,
      lat: r[3],
      lon: r[4],
      bitrate: r[5],
      votes: r[6],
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

export function toGeoJSON() {
  const features = new Array(stations.length);
  for (let i = 0; i < stations.length; i++) {
    const s = stations[i];
    features[i] = {
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [s.lon, s.lat] },
      properties: { id: s.id, g: s.genre, nm: s.name, cc: s.cc, v: s.votes }
    };
  }
  return { type: 'FeatureCollection', features };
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
    if (filterGenre && s.genre !== genre) continue;
    if (wrap === 0) {
      out.push(s);
      continue;
    }
    let lon = s.lon;
    if (lon < west) lon += 360;
    if (lon >= west && lon <= east) out.push(s);
  }
  out.sort((a, b) => b.votes - a.votes);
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
