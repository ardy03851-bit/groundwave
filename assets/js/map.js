/* Map: MapLibre GL with a printed-atlas treatment for the station network. */

import { GENRES } from './data.js';

const INK = '#1e1c18';
const PAPER = '#f3efe4';
const ACCENT = '#b0431d';
/* The one cool colour in the atlas. A station whose stream carries a picture
   is a different species of dot, and it has to be findable at world zoom among
   twenty thousand ink dots — so it is drawn larger, above them, in signal blue. */
const VIDEO = '#2c5b7d';

const EMPTY = { type: 'FeatureCollection', features: [] };

/* If the cartographic style cannot arrive (offline, blocked tile host), the
   atlas still opens: plain paper, hairline coastlines are lost but every
   transmitter, cluster and hit target is drawn by the layers below. */
const FALLBACK_STYLE = {
  version: 8,
  name: 'Groundwave paper',
  sources: {},
  glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#e7e1d2' } }]
};

export class StationMap {
  constructor({ container, onSelect, onViewChange, onClusterZoom }) {
    this.onSelect = onSelect;
    this.onViewChange = onViewChange;
    this.onClusterZoom = onClusterZoom;
    this.selected = null;
    this.pendingData = EMPTY;
    this.genre = 'all';
    this.loaded = false;
    this.reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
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
      logoPosition: 'bottom-left'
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

    /* A style that never parses never fires 'load'. Give it a fair chance,
       then swap in the paper fallback so the stations are still reachable. */
    this._styleGuard = setTimeout(() => this._useFallbackStyle(), 12000);
  }

  _useFallbackStyle() {
    if (this._started || this._fellBack) return;
    this._fellBack = true;
    console.warn('Map style did not load; using the paper fallback');
    try {
      this.map.once('style.load', () => this._onLoad());
      this.map.setStyle(FALLBACK_STYLE);
    } catch (err) {
      /* the map is beyond saving here; the UI still works */
    }
  }

  _onLoad() {
    if (this._started) return;
    this._started = true;
    this.loaded = true;
    clearTimeout(this._styleGuard);

    const map = this.map;

    map.addSource('stations', {
      type: 'geojson',
      data: EMPTY,
      cluster: true,
      clusterRadius: 40,
      clusterMaxZoom: 12,
      clusterProperties: {
        /* How many video-capable stations a cluster holds, so the blue species
           survives clustering. */
        v_count: ['+', ['get', 'v']],
        ...Object.fromEntries(
          GENRES.map((g) => ['g_' + g.id, ['+', ['case', ['==', ['get', 'g'], g.id], 1, 0]]])
        )
      }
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

    /* Video-capable transmitters sit above the ink dots: a blue beacon with a
       wider paper halo, so the eye can find them without a legend. */
    map.addLayer({
      id: 'stations-video',
      type: 'circle',
      source: 'stations',
      filter: ['all', ['!', ['has', 'point_count']], ['==', ['get', 'v'], 1]],
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 2, 3.4, 6, 4.6, 10, 6, 13, 7.4],
        'circle-color': VIDEO,
        'circle-opacity': 0.95,
        'circle-stroke-width': 1.6,
        'circle-stroke-color': 'rgba(243,239,228,0.92)'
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

    const stationsSource = map.getSource('stations');
    if (stationsSource && this.pendingData) stationsSource.setData(this.pendingData);
    this.setGenre(this.genre);
    if (this.selected) this.setSelected(this.selected);

    map.on('click', (e) => this._handleClick(e));
    map.on('mousemove', (e) => this._handleHover(e));
    map.on('mouseout', () => {
      if (window.matchMedia('(hover: hover)').matches) this.map.getCanvas().style.cursor = '';
    });

    this.fitWorld(false);
    if (this.onViewChange) this.onViewChange();
    /* A chosen paper tint survives the style arriving after the boot. */
    if (this._paper) this.applyPaper(this._paper);
    if (this._resolveReady) this._resolveReady();
  }

  /* Paper tint chosen on the customise sheet. Both layers are optional: a
     stripped style may not carry `water`, and a tile style that failed leaves
     only the fallback background. */
  applyPaper({ background, water } = {}) {
    const map = this.map;
    if (!map) return;
    const set = (layer, prop, value) => {
      if (!value) return;
      try {
        if (map.getLayer && map.getLayer(layer)) map.setPaintProperty(layer, prop, value);
      } catch (err) { /* style still loading, or the layer is gone */ }
    };
    set('background', 'background-color', background);
    set('water', 'fill-color', water);
    this._paper = { background, water };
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
          duration: this.reduced ? 0 : 640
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
    this.pendingData = geojson;
    const src = this.map.getSource('stations');
    /* if the style is still arriving, _onLoad applies pendingData itself */
    if (src) src.setData(geojson);
  }

  setGenre(genre) {
    this.genre = genre || 'all';
    const map = this.map;
    if (!map.getLayer('stations-dot')) return;
    const isAll = !genre || genre === 'all';
    const isVideo = genre === 'video';
    const dotFilter = isAll
      ? ['!', ['has', 'point_count']]
      : ['all', ['!', ['has', 'point_count']], ['==', ['get', isVideo ? 'v' : 'g'], isVideo ? 1 : genre]];
    const countExpr = isAll ? ['get', 'point_count'] : ['get', isVideo ? 'v_count' : 'g_' + genre];
    const clusterFilter = isAll
      ? ['has', 'point_count']
      : ['all', ['has', 'point_count'], ['>', ['get', isVideo ? 'v_count' : 'g_' + genre], 0]];

    for (const id of ['stations-dot', 'stations-hit']) map.setFilter(id, dotFilter);
    for (const id of ['clusters-circle', 'clusters-label']) map.setFilter(id, clusterFilter);

    map.setPaintProperty('clusters-circle', 'circle-radius', [
      'interpolate', ['linear'], countExpr, 1, 12, 60, 16, 400, 21, 2000, 26
    ]);
    map.setLayoutProperty(
      'clusters-label',
      'text-field',
      isAll ? ['get', 'point_count_abbreviated'] : ['to-string', ['get', isVideo ? 'v_count' : 'g_' + genre]]
    );
    map.setLayoutProperty('clusters-label', 'text-size', [
      'interpolate', ['linear'], countExpr, 1, 9.5, 400, 10.5, 2000, 11.5
    ]);
    /* The blue layer only exists for the video lens and for "all". */
    if (map.getLayer('stations-video')) {
      map.setFilter('stations-video', isVideo || isAll
        ? ['all', ['!', ['has', 'point_count']], ['==', ['get', 'v'], 1]]
        : ['all', ['!', ['has', 'point_count']], ['==', ['get', 'v'], 1], ['==', ['get', 'g'], genre]]);
    }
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
      duration: this.reduced ? 0 : (opts.duration ?? 900),
      padding: opts.padding || { top: 0, bottom: 0, left: 0, right: 0 }
    });
  }

  fitWorld(animate = true) {
    this.map.fitBounds(
      [[-168, -54], [178, 71]],
      {
        padding: { top: 104, bottom: 118, left: 32, right: 32 },
        duration: animate && !this.reduced ? 900 : 0,
        maxZoom: 2.2
      }
    );
  }

  zoomIn() { this.map.zoomIn({ duration: this.reduced ? 0 : 320 }); }
  zoomOut() { this.map.zoomOut({ duration: this.reduced ? 0 : 320 }); }

  getBoundsStations(fn) {
    if (!this.map || !this.loaded) {
      return fn({ west: -180, south: -85, east: 180, north: 85 });
    }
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
            duration: this.reduced ? 0 : 1100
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
