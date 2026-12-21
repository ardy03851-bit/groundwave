/* Map: MapLibre GL + custom WebGL aura for the live station. */

import { GENRES } from './data.js';

const AMBER = '#e8a54a';
const AMBER_RGB = [0.91, 0.647, 0.29];

const AURA_VERT = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const AURA_FRAG = `
precision mediump float;
varying vec2 v_uv;
uniform float u_time;
uniform float u_intensity;
uniform vec3 u_color;

void main() {
  vec2 p = v_uv * 2.0 - 1.0;
  float d = length(p);
  float a = 0.0;

  // tight core glow
  float core = 1.0 - smoothstep(0.0, 0.18, d);
  a += core * core * 0.10;

  // breathing rings
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float ph = fract(u_time * 0.24 + fi * 0.3333);
    float r = 0.10 + ph * 0.44;
    float w = 0.006 + ph * 0.018;
    float ring = 1.0 - smoothstep(0.0, w, abs(d - r));
    a += ring * (1.0 - ph) * 0.30;
  }

  a *= u_intensity;
  a *= 1.0 - smoothstep(0.60, 0.96, d);
  if (a < 0.004) discard;
  gl_FragColor = vec4(u_color, a);
}`;

function compileShader(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    console.warn('Aura shader failed', gl.getShaderInfoLog(sh));
    gl.deleteShader(sh);
    return null;
  }
  return sh;
}

export class StationMap {
  constructor({ container, onSelect, onViewChange, onClusterZoom }) {
    this.onSelect = onSelect;
    this.onViewChange = onViewChange;
    this.onClusterZoom = onClusterZoom;
    this.selected = null;
    this.aura = { lngLat: null, playing: false, intensity: 0 };
    this.reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.rafId = null;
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
  }

  _onLoad() {
    const map = this.map;

    map.addSource('stations', {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
      cluster: true,
      clusterRadius: 42,
      clusterMaxZoom: 12,
      clusterProperties: Object.fromEntries(
        GENRES.map((g) => ['g_' + g.id, ['+', ['case', ['==', ['get', 'g'], g.id], 1, 0]]])
      )
    });

    map.addLayer({
      id: 'stations-glow',
      type: 'circle',
      source: 'stations',
      filter: ['!', ['has', 'point_count']],
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 2, 9, 6, 13, 12, 20],
        'circle-color': AMBER,
        'circle-blur': 1,
        'circle-opacity': 0.22
      }
    });

    map.addLayer({
      id: 'stations-dot',
      type: 'circle',
      source: 'stations',
      filter: ['!', ['has', 'point_count']],
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 2, 1.4, 5, 2.2, 9, 3.6, 13, 5.5],
        'circle-color': '#f4bba0',
        'circle-opacity': 0.9,
        'circle-stroke-width': 0.6,
        'circle-stroke-color': 'rgba(6,13,16,0.85)'
      }
    });

    map.addLayer({
      id: 'stations-hit',
      type: 'circle',
      source: 'stations',
      filter: ['!', ['has', 'point_count']],
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 2, 11, 6, 12, 10, 14, 13, 16],
        'circle-color': '#000',
        'circle-opacity': 0.01
      }
    });

    map.addLayer({
      id: 'clusters-glow',
      type: 'circle',
      source: 'stations',
      filter: ['has', 'point_count'],
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['get', 'point_count'], 1, 18, 60, 26, 400, 34, 2000, 44],
        'circle-color': AMBER,
        'circle-blur': 1,
        'circle-opacity': 0.18
      }
    });

    map.addLayer({
      id: 'clusters-circle',
      type: 'circle',
      source: 'stations',
      filter: ['has', 'point_count'],
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['get', 'point_count'], 1, 13, 60, 17, 400, 22, 2000, 27],
        'circle-color': 'rgba(232,165,74,0.10)',
        'circle-stroke-color': 'rgba(232,165,74,0.55)',
        'circle-stroke-width': 1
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
        'text-size': ['interpolate', ['linear'], ['get', 'point_count'], 1, 10, 400, 11, 2000, 12],
        'text-allow-overlap': true
      },
      paint: { 'text-color': '#f0c185', 'text-halo-color': 'rgba(0,0,0,0)', 'text-halo-width': 0 }
    });

    map.addSource('selected', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({
      id: 'selected-ring',
      type: 'circle',
      source: 'selected',
      paint: {
        'circle-radius': 13,
        'circle-color': 'rgba(232,165,74,0)',
        'circle-stroke-color': 'rgba(246,198,132,0.9)',
        'circle-stroke-width': 1.2
      }
    });
    map.addLayer({
      id: 'selected-core',
      type: 'circle',
      source: 'selected',
      paint: { 'circle-radius': 4.5, 'circle-color': '#f8cf9a', 'circle-stroke-color': 'rgba(6,13,16,0.9)', 'circle-stroke-width': 1 }
    });

    this._addAura();

    map.on('click', (e) => this._handleClick(e));
    map.on('mousemove', (e) => this._handleHover(e));
    map.on('mouseout', () => {
      if (window.matchMedia('(hover: hover)').matches) this.map.getCanvas().style.cursor = '';
    });

    this.fitWorld(false);
    if (this.onViewChange) this.onViewChange();
    if (this._resolveReady) this._resolveReady();
  }

  _addAura() {
    const layer = {
      id: 'station-aura',
      type: 'custom',
      onAdd: (map, gl) => {
        const vs = compileShader(gl, gl.VERTEX_SHADER, AURA_VERT);
        const fs = compileShader(gl, gl.FRAGMENT_SHADER, AURA_FRAG);
        if (!vs || !fs) return;
        const program = gl.createProgram();
        gl.attachShader(program, vs);
        gl.attachShader(program, fs);
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
          console.warn('Aura program failed', gl.getProgramInfoLog(program));
          return;
        }
        layer.program = program;
        layer.loc = {
          time: gl.getUniformLocation(program, 'u_time'),
          intensity: gl.getUniformLocation(program, 'u_intensity'),
          color: gl.getUniformLocation(program, 'u_color')
        };
        layer.buffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, layer.buffer);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(12), gl.DYNAMIC_DRAW);
        layer.attr = gl.getAttribLocation(program, 'a_pos');
      },
      render: (gl) => {
        const map = this.map;
        const state = this.aura;
        if (!layer.program || !state.lngLat || state.intensity <= 0.01) return;
        const canvas = map.getCanvas();
        const w = gl.drawingBufferWidth;
        const h = gl.drawingBufferHeight;
        const dpr = w / Math.max(1, canvas.clientWidth);
        const pt = map.project(state.lngLat);
        const x = pt.x * dpr;
        const y = pt.y * dpr;
        const R = 210 * dpr;

        const cx = (2 * x) / w - 1;
        const cy = 1 - (2 * y) / h;
        const dx = (2 * R) / w;
        const dy = (2 * R) / h;

        const verts = new Float32Array([
          cx - dx, cy - dy, cx + dx, cy - dy, cx - dx, cy + dy,
          cx - dx, cy + dy, cx + dx, cy - dy, cx + dx, cy + dy
        ]);

        gl.useProgram(layer.program);
        gl.bindBuffer(gl.ARRAY_BUFFER, layer.buffer);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, verts);
        gl.enableVertexAttribArray(layer.attr);
        gl.vertexAttribPointer(layer.attr, 2, gl.FLOAT, false, 0, 0);
        gl.uniform1f(layer.loc.time, performance.now() / 1000);
        gl.uniform1f(layer.loc.intensity, state.intensity);
        gl.uniform3f(layer.loc.color, AMBER_RGB[0], AMBER_RGB[1], AMBER_RGB[2]);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      }
    };

    const beforeId = this.map.getLayer('water_name') ? 'water_name' : undefined;
    this.map.addLayer(layer, beforeId);
    this.auraLayer = layer;
  }

  _pulse() {
    if (this.reduced) {
      this.map.triggerRepaint();
      return;
    }
    if (this.rafId) return;
    const loop = () => {
      this.map.triggerRepaint();
      if (this.aura.lngLat && this.aura.intensity > 0.01) this.rafId = requestAnimationFrame(loop);
      else this.rafId = null;
    };
    this.rafId = requestAnimationFrame(loop);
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

    for (const id of ['stations-glow', 'stations-dot', 'stations-hit']) {
      map.setFilter(id, dotFilter);
    }
    for (const id of ['clusters-glow', 'clusters-circle', 'clusters-label']) {
      map.setFilter(id, clusterFilter);
    }

    map.setPaintProperty('clusters-glow', 'circle-radius', [
      'interpolate', ['linear'], countExpr, 1, 16, 60, 24, 400, 32, 2000, 44
    ]);
    map.setPaintProperty('clusters-circle', 'circle-radius', [
      'interpolate', ['linear'], countExpr, 1, 13, 60, 17, 400, 22, 2000, 27
    ]);
    map.setLayoutProperty(
      'clusters-label',
      'text-field',
      isAll ? ['get', 'point_count_abbreviated'] : ['to-string', ['get', 'g_' + genre]]
    );
    map.setLayoutProperty('clusters-label', 'text-size', [
      'interpolate', ['linear'], countExpr, 1, 10, 400, 11, 2000, 12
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
    if (station) {
      this.aura.lngLat = [station.lon, station.lat];
      this.aura.intensity = 1;
      this._pulse();
    } else {
      this.aura.lngLat = null;
      this.aura.intensity = 0;
    }
  }

  setPlaying(playing) {
    this.aura.playing = playing;
    if (this.aura.lngLat) {
      this.aura.intensity = playing ? 1 : 0.42;
      this._pulse();
    }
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
