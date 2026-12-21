/* Groundwave — application controller */

import {
  loadData, stations, searchStations, nearestStations, stationsInBounds,
  randomStation, GENRES, genreLabel, genreCount, countryCount, toGeoJSONAsync
} from './data.js';
import { StationMap } from './map.js';
import { RadioPlayer } from './player.js';
import { LiquidLayer } from './liquid.js';
import { AtlasEffects } from './effects.js';
import { logoTile, installLogoFallback, hydrateLogos } from './logo.js';
import {
  readSettings, applySettings, motionIsCalm, paperPaint
} from './settings.js';
import { LiveVideo, canPlayHls } from './video.js';

const $ = (id) => document.getElementById(id);

const store = {
  get(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (err) { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (err) { /* private mode */ }
  }
};

/* Some labels carry a paper effect canvas as a child. Assigning textContent
   would throw that canvas away, so swap only the text nodes. */
function setLabel(el, value) {
  if (!el) return;
  const text = String(value == null ? '' : value);
  const nodes = Array.from(el.childNodes);
  const textNode = nodes.find((n) => n.nodeType === 3);
  if (textNode) {
    nodes.forEach((n) => { if (n !== textNode && n.nodeType === 3) n.remove(); });
    textNode.nodeValue = text;
    return;
  }
  el.insertBefore(document.createTextNode(text), el.firstChild);
}

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));
const fmt = (n) => Number(n).toLocaleString('en-US');

const STATUS_TEXT = { idle: 'Idle', loading: 'Connecting', playing: 'Live', paused: 'Paused', error: 'Signal lost' };

function debounce(fn, ms) {
  let t = null;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

const state = {
  genre: 'all',
  panel: 'closed',
  lastPanel: 'closed',
  selectedId: null,
  saved: new Set(store.get('groundwave.saved', [])),
  volume: typeof store.get('groundwave.volume', 0.8) === 'number' ? store.get('groundwave.volume', 0.8) : 0.8,
  viewTotal: 0,
  list: [],
  searchIndex: -1,
  searchResults: []
};

let map = null;
let player = null;
let liquid = null;
/* Stored choices (paper, motion, fire) are applied before the first shader is
   built: a calm page must never start a loop it is about to stop. */
const settings = applySettings(readSettings());
const fx = new AtlasEffects();
fx.reduced = motionIsCalm(settings);
fx.fireEnabled = settings.fire !== false;
let paperLoader = null;
let radioLogo = null;
let pendingMapData = null;
let loaderFinishTimer = null;
let revealWatchdog = null;
/* Long enough to read the cut-paper bay fill and the status line, short
   enough that a warm cache still feels instant. */
const MIN_LOAD_MS = 2400;
const LOADER_HOLD_MS = 480;
const bootStartedAt = performance.now();

let pulseTimer = null;
let toastTimer = null;
let booted = false;
let introDone = true;
let bootReady = false;

/* The entry is a once-a-session moment: a glass orb burning out of paper, over
   the loader, before the atlas itself. Fresh arrivals get it; a reload while
   browsing gets straight to the map. */
const INTRO_KEY = 'groundwave.intro';
const INTRO_MS = 2200;

/* ---------------- boot ---------------- */

let bootErrorGuard = null;

async function boot() {
  /* If anything throws on the way in, say so on the loader instead of leaving
     a frozen curtain on screen with no explanation. */
  bootErrorGuard = (event) => {
    if (booted) return;
    const reason = event && (event.reason || event.error) || null;
    console.warn('Groundwave failed during start-up', reason || event);
    showLoadError(reason, 'ui');
  };
  window.addEventListener('error', bootErrorGuard);
  window.addEventListener('unhandledrejection', bootErrorGuard);

  installLogoFallback();
  if (window.lucide && window.lucide.createIcons) window.lucide.createIcons();
  startIntro();

  const loaderBar = $('loaderBar');
  const loaderStatus = $('loaderStatus');
  const loaderPercent = $('loaderPercent');
  const loaderProgress = $('loaderProgress');
  const setProgress = (p, text) => {
    const value = Math.max(0, Math.min(1, Number(p) || 0));
    const percent = Math.round(value * 100);
    if (loaderBar) loaderBar.style.width = percent + '%';
    if (loaderStatus && text) loaderStatus.textContent = text;
    if (loaderPercent) loaderPercent.textContent = percent + '%';
    if (loaderProgress) loaderProgress.setAttribute('aria-valuenow', String(percent));
    if (paperLoader) paperLoader.setProgress(value);
  };

  try {
    if (window.WebGLPaperLoaderTransition) {
      paperLoader = new window.WebGLPaperLoaderTransition({
        autoPlay: false,
        container: $('loader'),
        zIndex: 0,
        onStateChange: (phase) => {
          const loader = $('loader');
          if (loader) loader.classList.toggle('is-revealing', phase === 'TRANSITION');
        },
        onComplete: finishLoaderTransition
      });
      /* Only hand the loader's own paper background to the shader curtain when
         there is a curtain to hand it to; otherwise the reveal flashes. */
      if (!paperLoader.isUnavailable && $('loader')) {
        $('loader').classList.add('has-curtain');
        /* The bay is anchored to the real progress rule under the loader copy,
           so the shader can never paint across the title or the status line. */
        if (typeof paperLoader.setBayElement === 'function') {
          paperLoader.setBayElement($('loaderProgress'));
        }
      }
    }
  } catch (err) {
    paperLoader = null;
    console.warn('Paper loading transition unavailable', err);
  }
  try {
    if (window.WebGLPaperRadioFireLogo) {
      radioLogo = new window.WebGLPaperRadioFireLogo($('loaderBrand'), { loopDuration: 2.6 });
    }
  } catch (err) { console.warn('Paper radio logo unavailable', err); }

  try {
    if (!window.maplibregl) throw new Error('The map engine did not load');

    liquid = new LiquidLayer($('liquid'));
    map = new StationMap({
      container: 'map',
      onSelect: (id) => selectStation(id, { source: 'map' }),
      onViewChange: debounce(() => {
        if (state.panel === 'index') renderPanel();
      }, 180)
    });
    liquid.setProjector((lon, lat) => map.map.project([lon, lat]));
  } catch (err) {
    showLoadError(err, 'map');
    return;
  }

  observeConnection();

  try {
    let startupTimer;
    const indexStartedAt = performance.now();
    try {
      await Promise.race([
        loadData(setProgress),
        new Promise((resolve, reject) => {
          startupTimer = setTimeout(() => reject(new Error('The atlas is taking longer than expected to load')), 45000);
        })
      ]);
    } finally {
      clearTimeout(startupTimer);
    }
    /* The station index is the biggest single download of the session: its
       cost is the best throughput sample we can take for free. */
    if (stations.length) {
      fx.sampleConnection(stations.length * 190, performance.now() - indexStartedAt);
    }
  } catch (err) {
    showLoadError(err, 'data');
    return;
  }

  if (!stations.length) {
    showLoadError(new Error('No stations available'), 'data');
    return;
  }

  try {
    pendingMapData = await toGeoJSONAsync((fraction) => {
      setProgress(0.91 + fraction * 0.08, 'Drawing the atlas');
    });
  } catch (err) {
    showLoadError(err, 'data');
    return;
  }

  try {
    map.setGenre('all');

    buildChips();
    updateSavedCount();

    player = new RadioPlayer({ onChange: onPlayerChange });
    player.setVolume(state.volume);
    syncVolumeUI();

    bindUI();
    mountEffects();
    applyPaperToMap();
    syncMapPadding();

    /* A setting changed in another tab (the customise sheet) lands here. */
    window.addEventListener('storage', (event) => {
      if (event.key !== 'groundwave.settings') return;
      const next = applySettings(readSettings());
      fx.reduced = motionIsCalm(next);
      fx.fireEnabled = next.fire !== false;
      if (fx.fields && fx.fields.setPaused) fx.fields.setPaused(fx.reduced);
      applyPaperToMap();
    });

    const deep = readHash();
    if (deep != null && stations[deep]) {
      selectStation(deep, { play: false, fly: true, source: 'link' });
    } else if (window.innerWidth > 700) {
      openPanel('index');
    }
  } catch (err) {
    showLoadError(err, 'ui');
    return;
  }

  booted = true;
  bootReady = true;
  setProgress(1, 'On air');
  /* A minimum on-screen time for the loader: fast caches used to flash the
     whole thing past in half a second, which made the paper bay unreadable. */
  const waited = performance.now() - bootStartedAt;
  setTimeout(() => {
    /* The entry cutscene holds the stage; it calls back when it is spent. */
    if (introDone) beginLoaderExit();
  }, Math.max(0, MIN_LOAD_MS - waited));
}

function beginLoaderExit() {
  const loader = $('loader');
  if (!loader || loader.classList.contains('is-completing')) return;
  loader.classList.remove('is-error');
  loader.classList.add('is-completing');
  clearTimeout(loaderFinishTimer);
  // Hold the completed bay for a beat, let the mark spin out, then part the
  // layered paper curtain.
  loaderFinishTimer = setTimeout(() => {
    if (radioLogo) {
      radioLogo.destroy();
      radioLogo = null;
    }
    if (paperLoader) paperLoader.complete();
    else finishLoaderTransition();
    // Belt and braces: whatever happens in the GPU layer, the loader is gone
    // within a couple of seconds so the atlas is never stuck behind a curtain.
    clearTimeout(revealWatchdog);
    revealWatchdog = setTimeout(finishLoaderTransition, 3000);
  }, LOADER_HOLD_MS);
}

let loaderFinished = false;
function finishLoaderTransition() {
  if (loaderFinished) return;
  const loaderEl = $('loader');
  if (loaderEl && loaderEl.classList.contains('is-error')) return;
  loaderFinished = true;
  clearTimeout(loaderFinishTimer);
  clearTimeout(revealWatchdog);
  if (bootErrorGuard) {
    window.removeEventListener('error', bootErrorGuard);
    window.removeEventListener('unhandledrejection', bootErrorGuard);
    bootErrorGuard = null;
  }
  const loader = $('loader');
  if (loader) {
    loader.classList.remove('is-revealing');
    loader.classList.add('is-done');
    loader.setAttribute('aria-hidden', 'true');
  }
  if (radioLogo) {
    radioLogo.destroy();
    radioLogo = null;
  }
  if (paperLoader) {
    const effect = paperLoader;
    paperLoader = null;
    effect.destroy();
  }
  scheduleMapData();
}

function scheduleMapData() {
  if (!map || !pendingMapData) return;
  const geojson = pendingMapData;
  pendingMapData = null;
  const apply = () => {
    try {
      map.setData(geojson);
      map.setGenre(state.genre);
    } catch (err) {
      console.warn('Station markers could not be drawn yet', err);
    }
  };
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(apply, { timeout: 700 });
  } else {
    setTimeout(apply, 80);
  }
}

const LOAD_ERROR_TEXT = {
  data: 'The station index did not arrive. Check the connection, then try again.',
  map: 'The map engine could not start on this device. Try a different browser, then reload.',
  ui: 'The atlas hit a problem while setting itself up. Reloading usually clears it.',
  generic: 'The atlas could not finish loading. Check the connection, then try again.'
};

function introSeen() {
  try { return window.sessionStorage.getItem(INTRO_KEY) === '1'; } catch (err) { return false; }
}

function markIntroSeen() {
  try { window.sessionStorage.setItem(INTRO_KEY, '1'); } catch (err) { /* private mode */ }
}

function startIntro() {
  if (introSeen() || fx.reduced) return;
  const host = $('loaderIntro');
  if (!host) return;
  introDone = false;
  const cut = fx.mountIntro(host, {
    duration: INTRO_MS,
    onDone: () => {
      introDone = true;
      markIntroSeen();
      if (bootReady) beginLoaderExit();
    }
  });
  if (!cut) {
    /* No shader, no wait — the loader is the entry. */
    introDone = true;
    return;
  }
  /* Impatient visitors can cut it short by touching anything. */
  const skip = () => {
    window.removeEventListener('pointerdown', skip, true);
    window.removeEventListener('keydown', skip, true);
    if (introDone) return;
    fx.skipIntro();
  };
  window.addEventListener('pointerdown', skip, true);
  window.addEventListener('keydown', skip, true);
}

function showLoadError(err, kind = 'generic') {
  fx.destroyIntro();
  introDone = true;
  const loader = $('loader');
  if (loader) {
    loader.classList.remove('is-completing');
    loader.classList.add('is-error');
  }
  clearTimeout(loaderFinishTimer);
  clearTimeout(revealWatchdog);
  if (paperLoader) {
    const effect = paperLoader;
    paperLoader = null;
    effect.destroy();
  }
  if (radioLogo) {
    radioLogo.destroy();
    radioLogo = null;
  }
  /* The curtain is gone, so the readable DOM progress rule takes over again. */
  if (loader) loader.classList.remove('has-curtain');
  const status = $('loaderStatus');
  if (status) status.textContent = LOAD_ERROR_TEXT[kind] || LOAD_ERROR_TEXT.generic;
  const percent = $('loaderPercent');
  if (percent) percent.textContent = '—';
  const bar = $('loaderBar');
  if (bar) bar.style.background = 'var(--accent)';
  const inner = document.querySelector('.loader__inner');
  if (inner && !document.getElementById('loaderRetry')) {
    const btn = document.createElement('button');
    btn.id = 'loaderRetry';
    btn.className = 'loader__retry';
    btn.type = 'button';
    btn.textContent = 'Try again';
    btn.addEventListener('click', () => window.location.reload());
    inner.appendChild(btn);
  }
  /* A fire is a better "lost the signal" than a line of small print. */
  const emberHost = $('loaderEmber');
  if (emberHost && !emberHost.firstChild) {
    fx.mountEmber(emberHost);
    fx.lightEmber();
  }
  console.warn('Load failed', err);
}

/* ---------------- panel ---------------- */

function openPanel(mode) {
  state.panel = mode;
  $('btnBrowse').setAttribute('aria-pressed', String(mode === 'index'));
  $('btnSaved').setAttribute('aria-pressed', String(mode === 'saved'));
  $('btnInfo').setAttribute('aria-pressed', String(mode === 'info'));
  renderPanel();
  syncMapPadding();
}

function closePanel() {
  state.panel = 'closed';
  $('btnBrowse').setAttribute('aria-pressed', 'false');
  $('btnSaved').setAttribute('aria-pressed', 'false');
  $('btnInfo').setAttribute('aria-pressed', 'false');
  $('panel').hidden = true;
  document.getElementById('app').classList.remove('panel-open');
  syncMapPadding();
}

function renderPanel() {
  const panel = $('panel');
  if (state.panel === 'closed') {
    panel.hidden = true;
    document.getElementById('app').classList.remove('panel-open');
    state.lastPanel = 'closed';
    return;
  }
  panel.hidden = false;
  panel.classList.toggle('panel--detail', state.panel === 'detail');
  document.getElementById('app').classList.add('panel-open');
  const body = $('panelBody');
  if (state.lastPanel !== state.panel) {
    body.scrollTop = 0;
    state.lastPanel = state.panel;
    fx.replayHighlight('panelTitle');
  }
  if (state.panel === 'index') return renderIndex(body);
  if (state.panel === 'detail') return renderDetail(body);
  if (state.panel === 'saved') return renderSaved(body);
  if (state.panel === 'info') return renderInfo(body);
}

function setPanelHead(eyebrow, title, station) {
  $('panelEyebrow').textContent = eyebrow;
  setLabel($('panelTitle'), title);
  const head = document.querySelector('.panel__head');
  let mark = head.querySelector('.panel__mark');
  if (station) {
    if (!mark) {
      mark = document.createElement('div');
      mark.className = 'panel__mark';
      head.insertBefore(mark, head.firstChild);
    }
    if (mark.dataset.logoHost !== String(station.id)) {
      mark.innerHTML = logoTile(station, 'logo--head');
      mark.dataset.logoHost = String(station.id);
    }
    hydrateLogos(mark);
  } else if (mark) {
    mark.remove();
  }
}

function rowHtml(s) {
  const playing = state.selectedId === s.id;
  const bits = [esc(s.country), genreLabel(s.genre)];
  if (s.bitrate) bits.push(s.bitrate + 'k');
  /* A row for a stream that can carry a picture says so, in the same blue as
     its dot on the map — the list is where most people meet these stations. */
  return `
    <button class="row${s.video ? ' row--video' : ''}" type="button" data-station="${s.id}" data-video="${s.video || ''}" aria-current="${playing}">
      ${logoTile(s, 'logo--row')}
      <span class="row__text">
        <span class="row__name">${esc(s.name)}</span>
        <span class="row__meta">${bits.join(' · ')}${s.video ? '<span class="row__vdot" aria-label="live video"></span>' : ''}</span>
      </span>
      <span class="row__end" aria-hidden="true"><span class="row__dot"></span></span>
    </button>`;
}

function renderIndex(body) {
  const { items, total } = map.getBoundsStations((b) => stationsInBounds(b, 80, state.genre));
  state.list = items;
  state.viewTotal = total;
  setPanelHead(total ? `Index · ${fmt(total)} in view` : 'Index', 'Stations in view');

  if (!items.length) {
    body.innerHTML = `
      <div class="empty">
        <i data-lucide="waves" aria-hidden="true"></i>
        <p class="empty__title">Open water</p>
        <p class="empty__text">No transmitters in this frame. Drag toward land or zoom out to see the world again.</p>
      </div>`;
  } else {
    const more = total > items.length
      ? `<div class="section-label">Showing the ${items.length} most listened</div>`
      : '';
    body.innerHTML = `<div class="rows">${items.map(rowHtml).join('')}</div>${more}`;
  }
  hydrateLogos(body);
  if (window.lucide) window.lucide.createIcons();
}

function altStations(s, n = 3) {
  const out = [];
  for (let i = 0; i < stations.length; i++) {
    const o = stations[i];
    if (o.id === s.id || o.genre !== s.genre) continue;
    const dLat = o.lat - s.lat;
    const dLon = o.lon - s.lon;
    const d = dLat * dLat + dLon * dLon;
    if (d > 900) continue;
    out.push({ o, score: o.votes / (1 + d * 0.9) });
  }
  out.sort((a, b) => b.score - a.score);
  return out.slice(0, n).map((x) => x.o);
}

/* ---------------- live video ---------------- */

/* Watching is: pause the radio (the picture carries its own sound), probe the
   stream, and report back. Closing it puts the radio back exactly where it was. */
async function toggleVideo() {
  if (videoStateName === 'video' || videoStateName === 'buffering' || videoStateName === 'probing') {
    closeVideo({ resume: true });
    return;
  }
  const s = stations[state.selectedId];
  if (!s || !s.video) return;
  if (!videoStrongEnough()) {
    toast('Video needs a stronger connection');
    return;
  }
  const stage = $('videoStage');
  const el = $('videoEl');
  if (!stage || !el) return;
  $('videoName').textContent = s.name;
  $('videoMeta').textContent = 'Connecting…';
  stage.hidden = false;
  stage.classList.add('is-waiting');

  if (player && player.isPlaying) {
    videoRadioWasPlaying = true;
    player.pause();
  } else {
    videoRadioWasPlaying = false;
  }
  videoStationId = s.id;
  setVideoUI('probing');

  const probed = await liveVideo.start(s, el);
  if (probed === 'video') {
    setVideoUI('video');
    const started = await liveVideo.play();
    if (!started) setVideoUI('blocked');
    /* On a phone the detail sheet covers the stage: put the picture where the
       station was being read, or the press appears to do nothing. */
    if (window.innerWidth <= 700 && state.panel !== 'closed') closePanel();
    toast('Live from ' + s.name);
    return;
  }
  /* Sound only, unsupported, blocked or dead: the radio comes straight back. */
  setVideoUI(probed);
  closeVideo({ resume: videoRadioWasPlaying });
  if (probed === 'unsupported') toast('This browser cannot decode that video');
  else if (probed === 'audio') toast('That stream carries sound only');
  else if (probed === 'error') toast('The video did not answer');
  else if (probed === 'blocked') toast('The video was refused');
}

function closeVideo({ resume = false } = {}) {
  liveVideo.stop();
  videoStateName = 'idle';
  videoStationId = null;
  const stage = $('videoStage');
  if (stage) {
    stage.hidden = true;
    stage.classList.remove('is-live', 'is-waiting');
  }
  document.body.classList.remove('has-video');
  const block = document.querySelector('.video');
  if (block) {
    block.classList.remove('is-live', 'is-waiting', 'is-failed');
    const btn = block.querySelector('[data-action="watch-video"]');
    if (btn && !btn.disabled) btn.textContent = 'Watch live';
    const hint = block.querySelector('.video__hint');
    if (hint) hint.textContent = videoStrongEnough() ? 'Live video available' : 'Needs a stronger connection';
  }
  if (resume && videoRadioWasPlaying && player && player.station) {
    player.resume();
  }
  videoRadioWasPlaying = false;
}

function setVideoUI(name) {
  videoStateName = name;
  const stage = $('videoStage');
  if (stage) {
    document.body.classList.add('has-video');
    stage.classList.toggle('is-live', name === 'video');
    stage.classList.toggle('is-waiting', name === 'probing' || name === 'buffering');
    const meta = $('videoMeta');
    if (meta) meta.textContent = (name === 'video' && liveVideo.message) || VIDEO_LABEL[name] || '';
  }
  const block = document.querySelector('.video');
  if (!block) return;
  block.classList.toggle('is-live', name === 'video');
  block.classList.toggle('is-waiting', name === 'probing' || name === 'buffering');
  block.classList.toggle('is-failed', name === 'error' || name === 'audio' || name === 'unsupported' || name === 'blocked');
  const btn = block.querySelector('[data-action="watch-video"]');
  if (btn) btn.textContent = name === 'video' || name === 'probing' || name === 'buffering' ? 'Stop' : 'Watch live';
  const hint = block.querySelector('.video__hint');
  if (hint) {
    hint.removeAttribute('data-idle');
    hint.textContent = (name === 'video' && liveVideo.message) || VIDEO_LABEL[name] || 'Live video available';
  }
}

function onVideoState({ state, message }) {
  const wasLive = videoStateName === 'video' || videoStateName === 'buffering';
  videoStateName = state;
  const meta = $('videoMeta');
  if (meta && message) meta.textContent = message;
  const block = document.querySelector('.video');
  if (!block) return;
  const hint = block.querySelector('.video__hint');
  if (hint && message && (state === 'video' || state === 'probing')) hint.textContent = message;
  if (state === 'video') {
    block.classList.add('is-live');
    block.classList.remove('is-waiting');
  }
  /* The stage shows the same weather as the panel. */
  const stage = $('videoStage');
  if (stage) {
    if (state === 'video') {
      stage.classList.add('is-live');
      stage.classList.remove('is-waiting');
    } else if (state === 'buffering') {
      stage.classList.add('is-waiting');
      stage.classList.remove('is-live');
    }
  }
  if (state === 'buffering') block.classList.add('is-waiting');
  if (state === 'error' || state === 'audio' || state === 'unsupported') {
    block.classList.add('is-failed');
    block.classList.remove('is-waiting');
  }
  /* A picture that dies mid-sentence: put the radio back rather than leaving a
     frozen frame on the page. */
  if (state === 'error' && wasLive) {
    closeVideo({ resume: true });
    toast('The picture stopped — back to audio');
  }
}

/* A weak link is not the moment for video: drop to the radio and say so. */
function guardVideoOnConnection() {
  if (videoStateName !== 'idle') {
    if (!videoStrongEnough()) {
      closeVideo({ resume: true });
      toast('Connection dropped — back to audio');
      return;
    }
    return;
  }
  /* Nothing playing, but an open panel still has to say whether the button
     would work. */
  const block = document.querySelector('.video');
  if (!block) return;
  const btn = block.querySelector('[data-action="watch-video"]');
  const hint = block.querySelector('.video__hint');
  const ready = videoStrongEnough();
  if (btn) btn.disabled = !ready;
  if (hint && hint.dataset.idle === '1') hint.textContent = ready ? 'Live video available' : 'Needs a stronger connection';
}

/* The live-video block only exists for streams that might carry a picture. The
   button states the truth up front ("watch live"), and everything after the
   click is reported by the prober rather than guessed here. */
function videoBlock(s) {
  if (!s.video) return '';
  const ready = videoStrongEnough();
  const live = videoStateName === 'video' && videoStationId === s.id;
  const status = live
    ? (liveVideo.message || 'Live')
    : (ready ? 'Live video available' : 'Needs a stronger connection');
  const hlsNote = s.video === 'hls' && !canPlayHls() ? ' · HLS not supported here' : '';
  return `
    <div class="video ${live ? 'is-live' : ''}" data-video-kind="${esc(s.video)}">
      <div class="video__stage">
        <div class="video__cover" data-video-cover>
          <span class="video__tag"><span class="video__tagdot" aria-hidden="true"></span>Live video</span>
          <span class="video__hint" data-idle="1">${esc(status)}${esc(hlsNote)}</span>
          <button class="video__play" type="button" data-action="watch-video" ${ready ? '' : 'disabled'}>
            ${live ? 'Stop' : 'Watch live'}
          </button>
        </div>
      </div>
    </div>`;
}

function renderDetail(body) {
  const s = stations[state.selectedId];
  if (!s) { openPanel('index'); return; }
  const playing = player && player.station && player.station.id === s.id && player.isPlaying;
  const failed = player && player.station && player.station.id === s.id && player.status === 'error';
  const alts = failed ? altStations(s) : [];
  const saved = state.saved.has(s.id);
  const altsIds = new Set(alts.map((a) => a.id));
  const nearby = nearestStations(s, 4).filter((n) => !altsIds.has(n.id));
  const host = s.url.replace(/^https?:\/\//, '').split('/')[0];

  setPanelHead('Station', s.name, s);

  body.innerHTML = `
    <div class="detail">
      <button class="detail__back" type="button" data-action="back">
        <i data-lucide="chevron-left" aria-hidden="true"></i><span>All stations</span>
      </button>
      <p class="detail__where">${esc(s.country)} · ${s.lat.toFixed(1)}°, ${s.lon.toFixed(1)}°</p>
      <div class="detail__tags">
        <span class="tag tag--genre">${esc(genreLabel(s.genre))}</span>
        ${s.tags.slice(0, 4).map((t) => `<span class="tag">${esc(t)}</span>`).join('')}
      </div>
      ${videoBlock(s)}
      <div class="detail__actions">
        <button class="detail__play ${playing ? 'is-playing' : ''}" type="button" data-action="toggle-play">
          <i data-lucide="play" class="i-play" aria-hidden="true"></i>
          <i data-lucide="pause" class="i-pause" aria-hidden="true"></i>
          <span>${failed ? 'Try again' : playing ? 'Pause' : 'Listen live'}</span>
        </button>
        <button class="detail__save" type="button" data-action="save" aria-pressed="${saved}" aria-label="${saved ? 'Remove from saved' : 'Save station'}">
          <i data-lucide="bookmark" aria-hidden="true"></i>
        </button>
      </div>
      <div class="facts">
        <div class="fact"><span class="fact__k">Country</span><span class="fact__v">${esc(s.country)}</span></div>
        <div class="fact"><span class="fact__k">Bitrate</span><span class="fact__v">${s.bitrate ? s.bitrate + ' kbps' : 'Unknown'}</span></div>
        <div class="fact"><span class="fact__k">Popularity</span><span class="fact__v">${fmt(s.votes)} votes</span></div>
        <div class="fact"><span class="fact__k">Stream</span><span class="fact__v"><a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(host)}</a></span></div>
      </div>
      ${failed ? `<div class="signalnote">
        <p class="signalnote__title">This signal is not answering</p>
        <p class="signalnote__text">The stream is off air or blocking playback. ${alts.length ? 'These stations share its band and are worth a try.' : 'Try another station from the map.'}</p>
        ${alts.length ? `<div class="rows">${alts.map(rowHtml).join('')}</div>` : ''}
      </div>` : ''}
      ${nearby.length ? `<div class="section-label">Nearby signals</div>
      <div class="rows">${nearby.map(rowHtml).join('')}</div>` : ''}
      <p class="detail__note">Streams come straight from the broadcaster. If a station has gone quiet, the signal may be off air — try another nearby.</p>
    </div>`;
  hydrateLogos(body);
  if (window.lucide) window.lucide.createIcons();
}

function renderSaved(body) {
  const items = stations.filter((s) => state.saved.has(s.id)).sort((a, b) => a.name.localeCompare(b.name));
  state.list = items;
  setPanelHead(`Saved · ${fmt(items.length)}`, items.length ? 'Your stations' : 'Nothing saved yet');
  if (!items.length) {
    body.innerHTML = `
      <div class="empty">
        <i data-lucide="bookmark" aria-hidden="true"></i>
        <p class="empty__title">No saved stations</p>
        <p class="empty__text">Tap the bookmark on any station and it will wait for you here, on any visit.</p>
        <button class="detail__play" type="button" data-action="shuffle" style="max-width:200px;margin-top:8px">Surprise me</button>
      </div>`;
  } else {
    body.innerHTML = `<div class="rows">${items.map(rowHtml).join('')}</div>`;
  }
  hydrateLogos(body);
  if (window.lucide) window.lucide.createIcons();
}

function renderInfo(body) {
  setPanelHead('About', 'Groundwave');
  body.innerHTML = `
    <div class="info">
      <p><strong>A living atlas of the world's radio.</strong> Every dot on this map is a station broadcasting from that spot. Zoom in to split the clusters apart, tap a signal, and listen.</p>
      <p>${fmt(stations.length)} stations across ${fmt(countryCount())} countries, sorted by how much they are listened to. Nothing is curated by hand — the map is the index.</p>
      <div class="section-label">Shortcuts</div>
      <div class="info__kbd">
        <div class="info__kbdrow"><span>Focus search</span><kbd>/</kbd></div>
        <div class="info__kbdrow"><span>Play or pause</span><kbd>space</kbd></div>
        <div class="info__kbdrow"><span>Previous / next</span><kbd>←</kbd><kbd>→</kbd></div>
        <div class="info__kbdrow"><span>Save this station</span><kbd>s</kbd></div>
        <div class="info__kbdrow"><span>Close panel</span><kbd>esc</kbd></div>
      </div>
      <div class="section-label">The blue dots</div>
      <div class="info__credits">
        <p>A handful of stations carry a picture inside their stream — HLS, DASH or a plain MP4. Those transmitters are drawn in signal blue and above the ink dots, and the <em>Live video</em> chip finds them. Pick one and the panel offers a real preview: the atlas checks the stream for a video track before it promises anything, and puts the radio back if there is none.</p>
      </div>
      <a class="info__link" href="customise.html">
        <span>Customise the atlas</span>
        <span class="info__link-arrow" aria-hidden="true">→</span>
      </a>
      <div class="section-label">Credits</div>
      <div class="info__credits">
        <p>Map data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors, vector tiles by <a href="https://openfreemap.org" target="_blank" rel="noopener noreferrer">OpenFreeMap</a>.</p>
        <p>Station directory from <a href="https://www.radio-browser.info" target="_blank" rel="noopener noreferrer">radio-browser.info</a>, a community database. Streams belong to their broadcasters.</p>
      </div>
      <p style="color:var(--faint);font-size:var(--text-xs)">Built as a quiet homage to shortwave — the original world wide web.</p>
    </div>`;
}

/* ---------------- selection & transport ---------------- */

function selectStation(id, opts = {}) {
  const s = stations[id];
  if (!s) return;
  /* A picture belongs to the station it came from. */
  if (videoStateName !== 'idle' && videoStationId !== s.id) closeVideo({ resume: true });
  const play = opts.play !== false;
  state.selectedId = id;
  map.setSelected(s);
  player.load(s, play);
  if (opts.source !== 'map') closeSearch();
  openPanel('detail');
  map.flyToStation(s);
  writeHash(id);
  syncTransport();
  window.setTimeout(() => pulseAtStation(1, 'select'), 900);
}

/* ---------------- liquid layer ---------------- */

function pulseAtStation(strength = 1, kind = 'select') {
  if (!liquid || !map || !map.map || state.selectedId == null) return;
  const s = stations[state.selectedId];
  if (!s) return;
  liquid.pulse(s.lon, s.lat, strength, kind);
}

function syncSignalPulse() {
  const live = player && player.station && player.status === 'playing';
  if (live && !pulseTimer) {
    pulseTimer = setInterval(() => pulseAtStation(0.75, 'live'), 5200);
  } else if (!live && pulseTimer) {
    clearInterval(pulseTimer);
    pulseTimer = null;
  }
}

function togglePlay() {
  if (!player || !player.station) return;
  if (player.isPlaying) player.pause();
  else player.resume();
}

function step(delta) {
  const list = state.list.length ? state.list : null;
  let idx = list ? list.findIndex((s) => s.id === state.selectedId) : -1;
  let next = null;

  if (idx !== -1) {
    next = list[(idx + delta + list.length) % list.length];
  } else {
    /* the station on air is not part of the list being browsed, so step
       through the full index from wherever it sits */
    const n = stations.length;
    const base = Number.isInteger(state.selectedId) ? state.selectedId : 0;
    next = stations[((base + delta) % n + n) % n];
  }

  if (next) selectStation(next.id, { source: 'step' });
}

function onPlayerChange({ status, station, detail }) {
  if (status === 'error' && detail) toast(detail);
  if (map) map.setPlaying(status === 'playing');
  syncSignalPulse();
  /* Buffering is the most honest local read on the link, so the fire reacts
     to the stream as well as to what the browser knows about the network. */
  fx.noteStreamStatus(status);
  syncTransport();
  updatePlayerUI();
  if (state.panel === 'detail') {
    updateDetailPlay();
    if (status === 'error') renderPanel();
  }
}

function syncTransport() {
  const playing = player && player.station && player.isPlaying;
  document.querySelectorAll('[data-station]').forEach((el) => {
    el.setAttribute('aria-current', String(Number(el.dataset.station) === state.selectedId));
  });
  updateDetailPlay();
  return playing;
}

function updateDetailPlay() {
  const btn = document.querySelector('.detail__play[data-action="toggle-play"]');
  if (!btn) return;
  const s = player && player.station;
  const isCurrent = s && s.id === state.selectedId;
  const playing = isCurrent && player.isPlaying;
  btn.classList.toggle('is-playing', playing);
  const label = btn.querySelector('span');
  if (label) label.textContent = playing ? 'Pause' : 'Listen live';
}

/* ---------------- player UI ---------------- */

function updatePlayerUI() {
  const el = $('player');
  if (!player || !player.station) {
    el.hidden = true;
    $('app').classList.remove('has-player');
    fx.pauseSignal(true);
    fx.showDeck(false);
    fx.setBeaconLive(false);
    syncMapPadding();
    return;
  }
  const s = player.station;
  const status = player.status;
  el.hidden = false;
  $('app').classList.add('has-player');
  el.classList.toggle('is-playing', status === 'playing');
  el.classList.toggle('is-loading', status === 'loading');
  el.classList.toggle('is-error', status === 'error');

  $('playerStatus').textContent = STATUS_TEXT[status] || 'Idle';
  setLabel($('playerName'), s.name);
  $('playerSub').textContent = s.country || 'Unknown';
  const genreEl = $('playerGenre');
  if (genreEl) genreEl.textContent = genreLabel(s.genre) || '';
  const badge = $('playerBadge');
  if (badge && badge.dataset.logoHost !== String(s.id)) {
    const holder = document.createElement('div');
    holder.innerHTML = logoTile(s, 'logo--player');
    const fresh = holder.firstElementChild;
    if (fresh) {
      fresh.id = 'playerBadge';
      badge.replaceWith(fresh);
      hydrateLogos(fresh);
    }
  }
  $('playBtn').setAttribute('aria-label', status === 'playing' ? 'Pause station' : 'Play station');

  /* One source of truth: the player status drives both shader states. The deck
     shows the pause face while a stream is still loading, because that is what
     the button does — pressing it again cancels. Reading `status === 'playing'`
     here made the morph fall back to the play face for the whole handshake, so
     the animation looked like it had not run. */
  fx.showDeck(true);
  fx.setDeckPlaying(player.isPlaying);
  fx.setBeaconLive(status === 'playing');

  const saved = state.saved.has(s.id);
  $('playerSave').setAttribute('aria-pressed', String(saved));
  $('playerSave').setAttribute('aria-label', saved ? 'Remove from saved' : 'Save station');

  ensurePlayerEffects(s, saved);
  syncMapPadding();
  /* The bar has just become visible. One frame later it has a real box, and
     every canvas in it can be sized for the bar it actually sits in. */
  if (!playerBarSized) {
    playerBarSized = true;
    const measure = () => { if (fx.resizePlayer) fx.resizePlayer(); };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => requestAnimationFrame(measure));
    else setTimeout(measure, 32);
  }
}

/* The transport keys are one cut-paper deck — back, play/pause, forward — that
   grew out of the three DOM buttons. The buttons stay in the document (and in
   the tab order) so a keyboard or a screen reader never loses the transport;
   the deck is what a thumb and a mouse get. Without WebGL the deck bows out and
   the buttons are simply visible again. */
function mountTransport() {
  const deckHost = $('playerDeck');
  const wrap = deckHost && deckHost.closest('.transport');
  const playing = !!(player && player.isPlaying);
  const deck = fx.mountDeck(deckHost, {
    playing,
    onToggle: () => togglePlay(),
    onBack: () => step(-1),
    onForward: () => step(1)
  });
  if (deck) {
    if (wrap) wrap.classList.add('has-deck');
  } else if (wrap) {
    wrap.classList.add('no-deck');
  }
  /* The on-air dot: one printed dot with harmonic rings, lit only while the
     station is actually playing. */
  const beacon = fx.mountBeacon($('playerDot'));
  if (!beacon && deckHost) {
    const dot = $('playerDot');
    if (dot) dot.classList.add('is-plain');
  }
}

/* The player bar is where most of the paper set lives: the connection fire, the
   transport deck, the save badge, the volume dial and the tape under the
   station name. They are mounted once, on first use, so a session that never
   tunes anything pays for none of them. */
function ensurePlayerEffects(station, saved) {
  const el = $('player');
  if (!el) return;
  /* Mounted once, and mounted is a fact about this function — not about
     whether a shader survived. Keying this off `fx.signal` meant a player
     without a flame (no WebGL, or the stored fire setting) rebuilt the badge
     and the dial on every render. */
  if (!playerFxMounted) {
    playerFxMounted = true;
    mountTransport();
    fx.mountSignal($('playerSignal'), { mode: connectionMode });
    fx.mountSave($('playerSave'), {
      checked: saved,
      onChange: (next) => {
        if (!player || !player.station) return;
        if (next !== state.saved.has(player.station.id)) toggleSave(player.station.id);
      }
    });
    fx.mountKnob($('volumeKnob'), {
      value: state.volume,
      onChange: (value) => setVolume(value)
    });
    fx.mountHighlight('playerName', $('playerName'), { active: true });
    lastStationFxId = String(station.id);
  } else {
    fx.setSignal(connectionMode);
    if (fx.signal && typeof fx.signal.resize === 'function') fx.signal.resize();
    fx.setSaved(saved);
    if (lastStationFxId !== String(station.id)) {
      lastStationFxId = String(station.id);
      fx.replayHighlight('playerName');
    }
  }
  fx.pauseSignal(false);
}

let connectionMode = 'fair';
let lastStationFxId = '';
let playerFxMounted = false;
let playerBarSized = false;

/* One video element, one prober: a station is either a picture or a sound, and
   the atlas never plays both at once. */
const liveVideo = new LiveVideo({ onState: onVideoState });
const VIDEO_LABEL = {
  idle: '',
  probing: 'Looking for a picture…',
  video: 'Live',
  audio: 'Sound only',
  buffering: 'Buffering…',
  blocked: 'Tap to start',
  unsupported: 'This browser cannot decode it',
  error: 'The stream did not answer',
  unavailable: 'Sound only'
};
let videoStateName = 'idle';
let videoRadioWasPlaying = false;
let videoStationId = null;

function videoStrongEnough() {
  return connectionMode === 'strong' || connectionMode === 'peak' || connectionMode === 'fair';
}

/* Everything that is not tied to the player bar: search tuner, map flare and
   the editorial tape under the panel title. */
/* The map is painted by MapLibre, so the paper tint has to be pushed into the
   style as paint properties, not inherited from CSS. */
function applyPaperToMap() {
  if (!map || typeof map.applyPaper !== 'function') return;
  map.applyPaper(paperPaint(settings));
}

function mountEffects() {
  fx.mountTuning($('searchFx'));
  fx.mountFields();
  fx.mountHighlight('panelTitle', $('panelTitle'), { active: state.panel !== 'closed' });
}

function observeConnection() {
  fx.watchConnection((mode) => {
    connectionMode = mode;
    guardVideoOnConnection();
    if (fx.signal) fx.setSignal(mode);
  });
}

/* ---------------- search ---------------- */

function closeSearch() {
  const results = $('searchResults');
  if (!results) return;
  results.hidden = true;
  $('search').setAttribute('aria-expanded', 'false');
  state.searchIndex = -1;
  state.searchResults = [];
  if (!document.activeElement || document.activeElement.id !== 'search') fx.setTuningActive(false);
}

function runSearch() {
  const q = $('search').value.trim();
  const results = $('searchResults');
  $('searchClear').hidden = !q;
  if (q.length < 2) { closeSearch(); return; }
  const found = searchStations(q, 8);
  state.searchResults = found;
  state.searchIndex = -1;
  if (!found.length) {
    results.innerHTML = `<div class="empty">
      <p class="empty__title">Nothing on that frequency</p>
      <p class="empty__text">Try a country, a city, or a genre like jazz.</p></div>`;
  } else {
    results.innerHTML = found.map((s, i) => `
      <button class="result" type="button" role="option" aria-selected="false" data-result="${i}" data-station="${s.id}">
        ${logoTile(s, 'logo--row')}
        <span class="row__text">
          <span class="row__name">${esc(s.name)}</span>
          <span class="row__meta">${esc(s.country)} · ${esc(genreLabel(s.genre))}</span>
        </span>
      </button>`).join('');
  }
  results.hidden = false;
  $('search').setAttribute('aria-expanded', 'true');
  hydrateLogos(results);
}

function moveSearch(delta) {
  const buttons = Array.from(document.querySelectorAll('[data-result]'));
  if (!buttons.length) return;
  state.searchIndex = (state.searchIndex + delta + buttons.length) % buttons.length;
  buttons.forEach((b, i) => b.setAttribute('aria-selected', String(i === state.searchIndex)));
  /* The paper tuner's scan head follows the highlighted result. */
  if (buttons.length > 1) fx.tuneTo(state.searchIndex / (buttons.length - 1));
  else fx.tuneTo(0.5);
  const active = buttons[state.searchIndex];
  if (active) {
    active.scrollIntoView({ block: 'nearest' });
    $('search').setAttribute('aria-activedescendant', active.id || '');
  }
}

/* ---------------- chips / saved / misc ---------------- */

function buildChips() {
  const wrap = $('genreChips');
  const all = `<button class="chip" type="button" data-genre="all" aria-pressed="true">All<span class="chip__n">${fmt(stations.length)}</span></button>`;
  const rest = GENRES
    .filter((g) => genreCount(g.id) >= 40)
    .sort((a, b) => genreCount(b.id) - genreCount(a.id))
    .map((g) => `<button class="chip" type="button" data-genre="${g.id}" aria-pressed="false">${esc(g.label)}<span class="chip__n">${fmt(genreCount(g.id))}</span></button>`)
    .join('');
  const videoCount = stations.reduce((n, s) => n + (s.video ? 1 : 0), 0);
  /* The one cool colour in the atlas gets a chip of its own: without a way to
     ask for them, two dozen blue dots among twenty thousand would never be
     found. */
  const video = videoCount
    ? `<button class="chip chip--video" type="button" data-genre="video" aria-pressed="false"><span class="chip__dot" aria-hidden="true"></span>Live video<span class="chip__n">${fmt(videoCount)}</span></button>`
    : '';
  wrap.innerHTML = all + video + rest;
}

function setGenre(genre) {
  state.genre = genre;
  map.setGenre(genre);
  document.querySelectorAll('.chip').forEach((c) => {
    c.setAttribute('aria-pressed', String(c.dataset.genre === genre));
  });
  if (state.panel === 'index') renderPanel();
}

function updateSavedCount() {
  const count = state.saved.size;
  const el = $('savedCount');
  el.textContent = String(count);
  el.hidden = count === 0;
}

function toggleSave(id) {
  if (state.saved.has(id)) state.saved.delete(id);
  else state.saved.add(id);
  store.set('groundwave.saved', Array.from(state.saved));
  updateSavedCount();
  if (player && player.station) {
    const saved = state.saved.has(player.station.id);
    $('playerSave').setAttribute('aria-pressed', String(saved));
    $('playerSave').setAttribute('aria-label', saved ? 'Remove from saved' : 'Save station');
    if (player.station.id === id) fx.setSaved(saved);
  }
  if (state.panel === 'detail') {
    const btn = document.querySelector('.detail__save');
    if (btn) {
      const saved = state.saved.has(id);
      btn.setAttribute('aria-pressed', String(saved));
      btn.setAttribute('aria-label', saved ? 'Remove from saved' : 'Save station');
    }
  }
  if (state.panel === 'saved') renderPanel();
  toast(state.saved.has(id) ? 'Saved to your stations' : 'Removed from saved');
}

function setVolume(value) {
  state.volume = Math.max(0, Math.min(1, Number(value) || 0));
  if (player) {
    player.setVolume(state.volume);
    if (state.volume > 0) player.setMuted(false);
  }
  store.set('groundwave.volume', state.volume);
  syncVolumeUI();
}

function syncVolumeUI() {
  const slider = $('volume');
  const pct = Math.round(state.volume * 100);
  if (slider) slider.value = String(pct);
  fx.setKnobValue(state.volume);
  const muted = state.volume === 0 || (player && player.muted);
  const muteBtn = $('muteBtn');
  muteBtn.classList.toggle('is-muted', muted);
  muteBtn.setAttribute('aria-label', muted ? 'Unmute' : 'Mute');
  muteBtn.setAttribute('aria-pressed', String(muted));
}

let toastHideTimer = null;
function toast(message) {
  const el = $('toast');
  el.textContent = message;
  el.hidden = false;
  requestAnimationFrame(() => el.classList.add('is-visible'));
  clearTimeout(toastTimer);
  clearTimeout(toastHideTimer);
  toastTimer = setTimeout(() => {
    el.classList.remove('is-visible');
    toastHideTimer = setTimeout(() => { el.hidden = true; }, 240);
  }, 3800);
}

let lastPadding = '';
/* The bar is measured, not assumed: it is 88px on a phone and 148px on a desk
   monitor, and a station hidden underneath it cannot be tapped. */
function barHeight() {
  try {
    const raw = window.getComputedStyle(document.documentElement).getPropertyValue('--bar-h');
    const n = parseFloat(raw);
    if (Number.isFinite(n) && n > 0) return n;
  } catch (err) { /* no computed style: fall through */ }
  return 88;
}

function syncMapPadding() {
  if (!map || !map.map) return;
  const wide = window.innerWidth > 700;
  const panelOpen = state.panel !== 'closed';
  const playerVisible = !!(player && player.station);
  const right = panelOpen && wide ? 368 : 0;
  const bottom = playerVisible ? barHeight() + 4 : 24;
  const top = 72;
  const left = 0;
  const key = [top, right, bottom, left].join(',');
  if (key === lastPadding) return;
  lastPadding = key;
  try {
    map.map.setPadding({ top, right, bottom, left });
  } catch (err) { /* map not ready */ }
}

function readHash() {
  const m = /(?:^|[#&])s=(\d+)/.exec(window.location.hash || '');
  return m ? Number(m[1]) : null;
}

function writeHash(id) {
  try {
    history.replaceState(null, '', '#s=' + id);
  } catch (err) { /* opaque origin */ }
}

/* ---------------- events ---------------- */

function bindPaperPresses() {
  /* Deliberately not everything. The zoom buttons, the close cross, the clear
     cross and the mute toggle are used dozens of times a minute; a paper ring
     under each of those stops reading as weight and starts reading as noise.
     What is left is the set of presses that mean something: pick a station, set
     a filter, shuffle, open a sheet, play. */
  const selector = '.chip, .row, .result, .detail__play, .detail__save, .detail__back, .pbtn, .tbtn, #btnShuffle';
  const kindFor = (el) => {
    if (!el) return null;
    if (el.classList.contains('chip')) return 'chip';
    if (el.classList.contains('row') || el.classList.contains('result')) return 'station';
    if (el.id === 'btnShuffle') return 'shuffle';
    if (el.dataset && el.dataset.action === 'shuffle') return 'shuffle';
    if (el.classList.contains('pbtn')) return 'transport';
    if (el.classList.contains('tbtn')) return 'control';
    /* panel sheets (play / save / back) get the quiet ripple */
    return 'sheet';
  };
  /* Press ripples are one shared WebGL canvas that hops into the control that
     was pressed. `pointerdown` gives the ripple the finger position while it is
     still under the thumb; keyboard activation (detail === 0) lands dead
     centre. */
  document.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const control = event.target.closest(selector);
    if (!control || control.disabled) return;
    if (control.closest('.transport')) return;
    const kind = kindFor(control);
    if (!kind) return;
    fx.press(control, event, kind);
  }, true);
  /* Fallback: the DOM ripple only runs when the WebGL layer could not take the
     press (no WebGL, reduced motion, or a failed context). */
  document.addEventListener('click', (event) => {
    if (event.detail === 0 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (fx.presses) return;
    const control = event.target.closest(selector);
    if (!control || control.disabled || !kindFor(control)) return;
    if (control.closest('.transport')) return;

    const rect = control.getBoundingClientRect();
    const diameter = Math.ceil(Math.hypot(rect.width, rect.height) * 1.25);
    const ripple = document.createElement('span');
    ripple.className = 'paper-ripple';
    ripple.style.width = ripple.style.height = `${diameter}px`;
    ripple.style.left = `${event.clientX - rect.left - diameter / 2}px`;
    ripple.style.top = `${event.clientY - rect.top - diameter / 2}px`;
    control.querySelector('.paper-ripple')?.remove();
    control.classList.add('has-paper-ripple');
    control.appendChild(ripple);
    ripple.addEventListener('animationend', () => {
      ripple.remove();
      if (!control.querySelector('.paper-ripple')) control.classList.remove('has-paper-ripple');
    }, { once: true });
  }, true);
}

function bindUI() {
  bindPaperPresses();
  $('genreChips').addEventListener('click', (e) => {
    const chip = e.target.closest('.chip');
    if (chip) setGenre(chip.dataset.genre);
  });

  $('panelBody').addEventListener('click', (e) => {
    const row = e.target.closest('[data-station]');
    if (row) {
      selectStation(Number(row.dataset.station), { source: 'panel' });
      return;
    }
    const action = e.target.closest('[data-action]');
    if (!action) return;
    const kind = action.dataset.action;
    if (kind === 'back') openPanel('index');
    if (kind === 'toggle-play') togglePlay();
    if (kind === 'save' && state.selectedId != null) toggleSave(state.selectedId);
    if (kind === 'shuffle') surprise();
    if (kind === 'watch-video') toggleVideo();
  });

  $('panelClose').addEventListener('click', closePanel);
  const stageClose = $('videoClose');
  if (stageClose) stageClose.addEventListener('click', () => closeVideo({ resume: true }));

  $('btnBrowse').addEventListener('click', () => {
    if (state.panel === 'index') closePanel();
    else openPanel('index');
  });
  $('btnSaved').addEventListener('click', () => {
    if (state.panel === 'saved') closePanel();
    else openPanel('saved');
  });
  $('btnInfo').addEventListener('click', () => {
    if (state.panel === 'info') closePanel();
    else openPanel('info');
  });
  $('btnShuffle').addEventListener('click', surprise);

  $('playBtn').addEventListener('click', togglePlay);
  $('prevBtn').addEventListener('click', () => step(-1));
  $('nextBtn').addEventListener('click', () => step(1));
  /* #playerSave has no click handler on purpose: the paper checkmark badge
     binds its own pointer events and reports through fx.save's onChange. */

  $('volume').addEventListener('input', (e) => {
    setVolume(Number(e.target.value) / 100);
  });
  $('muteBtn').addEventListener('click', () => {
    const willMute = !(player.muted || state.volume === 0);
    if (willMute) {
      player.setMuted(true);
      syncVolumeUI();
    } else {
      player.setMuted(false);
      if (state.volume === 0) {
        state.volume = 0.8;
        player.setVolume(state.volume);
        store.set('groundwave.volume', state.volume);
      }
      syncVolumeUI();
    }
  });

  $('zoomIn').addEventListener('click', () => map.zoomIn());
  $('zoomOut').addEventListener('click', () => map.zoomOut());
  $('recenter').addEventListener('click', () => map.fitWorld(true));
  $('locate').addEventListener('click', () => {
    map.locate()
      .then(() => toast('Centred on your location'))
      .catch(() => toast('Location unavailable — check browser permissions'));
  });

  const input = $('search');
  const wakeTuner = () => fx.setTuningActive(true);
  input.addEventListener('input', debounce(runSearch, 130));
  input.addEventListener('input', wakeTuner);
  input.addEventListener('focus', () => {
    fx.setTuningActive(true);
    if (input.value.trim().length > 1) runSearch();
  });
  input.addEventListener('blur', () => {
    if ($('searchResults').hidden) fx.setTuningActive(false);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); moveSearch(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); moveSearch(-1); }
    else if (e.key === 'Enter') {
      const btns = document.querySelectorAll('[data-result]');
      const target = btns[state.searchIndex >= 0 ? state.searchIndex : 0];
      if (target) {
        e.preventDefault();
        selectStation(Number(target.dataset.station), { source: 'search' });
        input.value = '';
        $('searchClear').hidden = true;
      }
    } else if (e.key === 'Escape') {
      closeSearch();
      input.blur();
    }
  });
  $('searchClear').addEventListener('click', () => {
    input.value = '';
    $('searchClear').hidden = true;
    closeSearch();
    input.focus();
  });

  $('searchResults').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-station]');
    if (!btn) return;
    fx.pingSearch();
    selectStation(Number(btn.dataset.station), { source: 'search' });
    input.value = '';
    $('searchClear').hidden = true;
  });

  document.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('#searchWrap')) closeSearch();
  });

  document.addEventListener('keydown', (e) => {
    const typing = /^(INPUT|TEXTAREA)$/.test(document.activeElement && document.activeElement.tagName);
    if (e.key === 'Escape') {
      if (!$('searchResults').hidden) { closeSearch(); return; }
      /* A picture closes first: it is the newest thing on screen. */
      if (videoStateName !== 'idle') { closeVideo({ resume: true }); return; }
      if (state.panel !== 'closed') { closePanel(); return; }
    }
    if (typing) return;
    if (e.key === '/') {
      e.preventDefault();
      $('search').focus();
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      /* Only when nothing focusable owns the arrows (the deck, a list, a tab). */
      if (e.target instanceof HTMLElement && e.target.closest('button, a, input, [role="button"], .transport')) return;
      if (!player || !player.station) return;
      e.preventDefault();
      step(e.key === 'ArrowRight' ? 1 : -1);
    } else if (e.key === 's' || e.key === 'S') {
      if (!player || !player.station) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      e.preventDefault();
      toggleSave(player.station.id);
    } else if (e.code === 'Space') {
      /* let a focused button or link keep the space bar for itself */
      if (e.target instanceof HTMLElement && e.target.closest('button, a, input, [role="button"]')) return;
      e.preventDefault();
      togglePlay();
    }
  });

  let resizeTimer = null;
  window.addEventListener('resize', () => {
    map.resize();
    syncMapPadding();
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (liquid) liquid.resize();
      if (fx.resizePlayer) fx.resizePlayer();
    }, 180);
  });
  window.addEventListener('orientationchange', () => {
    setTimeout(() => {
      map.resize();
      syncMapPadding();
      if (liquid) liquid.resize();
    }, 320);
  });
}

function surprise() {
  let s = randomStation();
  let guard = 0;
  while (s && s.id === state.selectedId && guard++ < 6) s = randomStation();
  if (s) selectStation(s.id, { source: 'shuffle' });
}

/* ---------------- go ---------------- */

boot();

if (window.location.search.includes('debug')) {
  window.__gw = {
    get map() { return map; },
    get player() { return player; },
    get liquid() { return liquid; },
    get fx() { return fx; },
    state
  };
}

window.addEventListener('beforeunload', () => {
  fx.destroy();
  if (liquid) liquid.destroy();
});
