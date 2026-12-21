/* Map: MapLibre GL with a printed-atlas treatment for the station network. */

import { GENRES } from './data.js';

const INK = '#1e1c18';
const PAPER = '#f3efe4';
const ACCENT = '#b0431d';

const EMPTY = { type: 'FeatureCollection', features: [] };

/** Rough circle polygon around a lng/lat — good enough at city scale. */
function circlePolygon(lon, lat, km, steps = 72) {
  const ring = [];
  const dLat = km / 111.32;
  const cos = Math.max(0.12, Math.cos((lat * Math.PI) / 180));
  const dLon = km / (111.32 * cos);
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    ring.push([lon + Math.cos(a) * dLon, lat + Math.sin(a) * dLat]);
  }
  return {
    type: 'Feature',
    geometry: { type: 'Polygon', coordinates: [ring] },
    properties: {}
  };
}

export class StationMap {
  constructor({ container, onSelect, onViewChange, onClusterZoom }) {
    this.onSelect = onSelect;
    this.onViewChange = onViewChange;
    this.onClusterZoom = onClusterZoom;
    this.selected = null;
    this.reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.pingRaf = null;
    this.ready = new Promise((resolve) => { this._resolveReady = resolve; });

    this.map = new maplibregl.Map({
      container,
      style: 'style/map-style.json',
      center: [6, 26],
      zoom: 1.4,
      minZoom: 0.4,
      maxZoom: 13.5,
      maxPitch: 0,
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      attributionControl: false,
      renderWorldCopies: true,
      fadeDuration: 180,
      logoPosition: 'bottom-left',
      // keep the drawing buffer so overlays never expose a blank canvas
      preserveDrawingBuffer: true
    });
    this.map.touchZoomRotate.disableRotation();
    this.map.keyboard.disableRotation();

    this.map.on('load', () => this._onLoad());
    this.map.on('moveend', () => {
      if (this.onViewChange) this.onViewChange();
    });
    this.map.on('error', (e) => {
      if (e && e.error && /style/i.test(String(e.error.message))) {
        console.warn('Map error', e.error.message);
      }
    });
  }

  _onLoad() {
    const map = this.map;

    map.addSource('stations', {
      type: 'geojson',
      data: EMPTY,
      cluster: true,
      clusterRadius: 40,
      clusterMaxZoom: 12,
      clusterProperties: Object.fromEntries(
        GENRES.map((g) => ['g_' + g.id, ['+', ['case', ['==', ['get', 'g'], g.id], 1, 0]]])
      )
    });

    // individual transmitters: small ink dots with a paper halo
    map.addLayer({
      id: 'stations-dot',
      type: 'circle',
      source: 'stations',
      filter: ['!', ['has', 'point_count']],
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 2, 1.7, 6, 2.4, 10, 3.4, 13, 4.6],
        'circle-color': INK,
        'circle-opacity': 0.82,
        'circle-stroke-width': 1,
        'circle-stroke-color': 'rgba(243,239,228,0.85)'
      }
    });

    map.addLayer({
      id: 'stations-hit',
      type: 'circle',
      source: 'stations',
      filter: ['!', ['has', 'point_count']],
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 2, 10, 6, 12, 10, 14, 13, 16],
        'circle-color': '#000',
        'circle-opacity': 0.01
      }
    });

    // clusters: solid ink discs with a paper rule, numerals in paper
    map.addLayer({
      id: 'clusters-circle',
      type: 'circle',
      source: 'stations',
      filter: ['has', 'point_count'],
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['get', 'point_count'], 1, 12, 60, 16, 400, 21, 2000, 26],
        'circle-color': 'rgba(30,28,24,0.92)',
        'circle-stroke-color': PAPER,
        'circle-stroke-width': 1.6
      }
    });

    map.addLayer({
      id: 'clusters-label',
      type: 'symbol',
      source: 'stations',
      filter: ['has', 'point_count'],
      layout: {
        'text-field': ['get', 'point_count_abbreviated'],
        'text-font': ['Noto Sans Regular'],
        'text-size': ['interpolate', ['linear'], ['get', 'point_count'], 1, 9.5, 400, 10.5, 2000, 11.5],
        'text-allow-overlap': true
      },
      paint: { 'text-color': PAPER, 'text-halo-color': 'rgba(0,0,0,0)', 'text-halo-width': 0 }
    });

    // one slowly expanding rule around the station being listened to
    map.addSource('ping', { type: 'geojson', data: EMPTY });
    map.addLayer({
      id: 'ping-line',
      type: 'line',
      source: 'ping',
      paint: {
        'line-color': ACCENT,
        'line-width': 1.1,
        'line-opacity': 0
      }
    });

    map.addSource('selected', { type: 'geojson', data: EMPTY });
    map.addLayer({
      id: 'selected-halo',
      type: 'circle',
      source: 'selected',
      paint: {
        'circle-radius': 7,
        'circle-color': 'rgba(243,239,228,0.0)',
        'circle-stroke-color': 'rgba(243,239,228,0.9)',
        'circle-stroke-width': 1.2
      }
    });
    map.addLayer({
      id: 'selected-core',
      type: 'circle',
      source: 'selected',
      paint: {
        'circle-radius': 4.4,
        'circle-color': ACCENT,
        'circle-stroke-color': PAPER,
        'circle-stroke-width': 2
      }
    });

    map.on('click', (e) => this._handleClick(e));
    map.on('mousemove', (e) => this._handleHover(e));
    map.on('mouseout', () => {
      if (window.matchMedia('(hover: hover)').matches) this.map.getCanvas().style.cursor = '';
    });

    this.fitWorld(false);
    if (this.onViewChange) this.onViewChange();
    if (this._resolveReady) this._resolveReady();
  }

  /** Loops one hairline circle outward from the live transmitter. */
  _ping(station) {
    if (!station || this.reduced) return;
    const src = this.map.getSource('ping');
    if (!src) return;
    if (this.pingRaf) cancelAnimationFrame(this.pingRaf);
    const duration = 1600;
    const start = performance.now();
    const step = () => {
      const t = (performance.now() - start) / duration;
      if (t >= 1) {
        src.setData(EMPTY);
        this.map.setPaintProperty('ping-line', 'line-opacity', 0);
        this.pingRaf = null;
        return;
      }
      const eased = 1 - Math.pow(1 - t, 2);
      src.setData({
        type: 'FeatureCollection',
        features: [circlePolygon(station.lon, station.lat, 4 + eased * 46)]
      });
      this.map.setPaintProperty('ping-line', 'line-opacity', (1 - t) * 0.5);
      this.pingRaf = requestAnimationFrame(step);
    };
    this.pingRaf = requestAnimationFrame(step);
  }

  _handleClick(e) {
    const map = this.map;
    const layers = ['clusters-circle', 'clusters-label', 'stations-hit', 'stations-dot'];
    const feats = map.queryRenderedFeatures(e.point, {
      layers: layers.filter((l) => map.getLayer(l))
    });
    if (!feats.length) return;
    const feature = feats[0];
    const props = feature.properties;
    if (props.point_count !== undefined) {
      const clusterId = props.cluster_id;
      const src = map.getSource('stations');
      const expand = (zoom) => {
        map.easeTo({
          center: feature.geometry.coordinates,
          zoom: Math.min(Number(zoom) + 0.25, 12.5),
          duration: 640
        });
      };
      try {
        const res = src.getClusterExpansionZoom(clusterId, (err, zoom) => {
          if (!err && zoom !== undefined) expand(zoom);
        });
        if (res && typeof res.then === 'function') res.then(expand).catch(() => {});
      } catch (err) {
        /* cluster already expanded */
      }
      if (this.onClusterZoom) this.onClusterZoom(feature.geometry.coordinates);
      return;
    }
    if (props.id !== undefined && this.onSelect) this.onSelect(Number(props.id));
  }

  _handleHover(e) {
    if (!window.matchMedia('(hover: hover)').matches) return;
    const layers = ['clusters-circle', 'stations-hit'];
    const feats = this.map.queryRenderedFeatures(e.point, {
      layers: layers.filter((l) => this.map.getLayer(l))
    });
    this.map.getCanvas().style.cursor = feats.length ? 'pointer' : '';
  }

  setData(geojson) {
    const src = this.map.getSource('stations');
    if (src) src.setData(geojson);
  }

  setGenre(genre) {
    const map = this.map;
    if (!map.getLayer('stations-dot')) return;
    const isAll = !genre || genre === 'all';
    const dotFilter = isAll
      ? ['!', ['has', 'point_count']]
      : ['all', ['!', ['has', 'point_count']], ['==', ['get', 'g'], genre]];
    const countExpr = isAll ? ['get', 'point_count'] : ['get', 'g_' + genre];
    const clusterFilter = isAll
      ? ['has', 'point_count']
      : ['all', ['has', 'point_count'], ['>', ['get', 'g_' + genre], 0]];

    for (const id of ['stations-dot', 'stations-hit']) map.setFilter(id, dotFilter);
    for (const id of ['clusters-circle', 'clusters-label']) map.setFilter(id, clusterFilter);

    map.setPaintProperty('clusters-circle', 'circle-radius', [
      'interpolate', ['linear'], countExpr, 1, 12, 60, 16, 400, 21, 2000, 26
    ]);
    map.setLayoutProperty(
      'clusters-label',
      'text-field',
      isAll ? ['get', 'point_count_abbreviated'] : ['to-string', ['get', 'g_' + genre]]
    );
    map.setLayoutProperty('clusters-label', 'text-size', [
      'interpolate', ['linear'], countExpr, 1, 9.5, 400, 10.5, 2000, 11.5
    ]);
  }

  setSelected(station) {
    this.selected = station;
    const src = this.map.getSource('selected');
    if (!src) return;
    src.setData({
      type: 'FeatureCollection',
      features: station
        ? [{ type: 'Feature', geometry: { type: 'Point', coordinates: [station.lon, station.lat] }, properties: {} }]
        : []
    });
    /* the liquid layer draws the ring for a chosen signal */
  }

  setPlaying(playing) {
    this.playing = playing;
  }

  flyToStation(station, opts = {}) {
    const zoom = Math.max(this.map.getZoom(), opts.zoom || 7.4);
    this.map.easeTo({
      center: [station.lon, station.lat],
      zoom,
      duration: opts.duration ?? 900,
      padding: opts.padding || { top: 0, bottom: 0, left: 0, right: 0 }
    });
  }

  fitWorld(animate = true) {
    this.map.fitBounds(
      [[-168, -54], [178, 71]],
      {
        padding: { top: 104, bottom: 118, left: 32, right: 32 },
        duration: animate ? 900 : 0,
        maxZoom: 2.2
      }
    );
  }

  zoomIn() { this.map.zoomIn({ duration: 320 }); }
  zoomOut() { this.map.zoomOut({ duration: 320 }); }

  getBoundsStations(fn) {
    const b = this.map.getBounds();
    return fn({ west: b.getWest(), south: b.getSouth(), east: b.getEast(), north: b.getNorth() });
  }

  locate() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) return reject(new Error('unsupported'));
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          this.map.easeTo({
            center: [pos.coords.longitude, pos.coords.latitude],
            zoom: Math.max(6, this.map.getZoom()),
            duration: 1100
          });
          resolve(pos);
        },
        (err) => reject(err),
        { enableHighAccuracy: false, timeout: 9000, maximumAge: 600000 }
      );
    });
  }

  resize() { if (this.map) this.map.resize(); }
}
