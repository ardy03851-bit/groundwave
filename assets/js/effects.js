/* Atlas effects — where the cut-paper WebGL set meets the interface.

   Every effect lives in assets/js/fx/ as a stand-alone classic script that
   exposes a `window.WebGLPaper*` class. This module is the only place that
   knows which surface gets which effect, so the controller stays about the
   atlas and not about shaders.

   Placement map
     presses        every pressable control (transport, chips, panel rows…)
     tuning         the search field          — scans while you search
     checkmark      the save button           — the badge *is* the button
     knob           the volume dial           — circular paper controller
     connection     the player's signal mark  — offline → peak
     highlight      panel title + station name — tape sweeps in on change
     ember          loader failure            — a small fire that says "lost"
     cutscene       the entry                 — one burn, once a session
     deck           the player transport      — cut-paper back/play/forward
     beacon         the on-air dot            — one dot, harmonic rings
     fields         every text field          — keystroke fire, one canvas

   Every mount is defensive: a missing global, a lost context or a throw while
   constructing leaves the plain DOM control exactly as it was. */

import { ConnectionMonitor } from './connection.js';

const PAPER = {
  colorBack: [0.886, 0.863, 0.796],
  colorOuter: [0.690, 0.263, 0.114],
  colorMid: [0.788, 0.396, 0.180],
  colorInner: [0.847, 0.820, 0.745],
  colorCore: [0.957, 0.945, 0.906]
};

const SIGNAL_LABEL = {
  offline: 'Offline',
  weak: 'Weak signal',
  fair: 'Fair signal',
  strong: 'Strong signal',
  peak: 'Peak signal'
};

/* Which press animation each kind of control gets. One canvas serves them all,
   so the mode just changes between presses — never two animating at once.

   The pages are mostly quiet: a press only happens where a control is a real
   commitment (a station, a filter, a sheet closing). Small icon buttons get
   nothing — they are used constantly, and a ring under every zoom click turns
   the map into a toy. `null` means "no paper, just the button". */
const PRESS_MODE = {
  station: 'stamp',
  chip: 'fold',
  sheet: 'ripple',
  control: 'ripple',
  shuffle: 'confetti',
  transport: 'stamp'
};

const MODE_NAMES = new Set(['ripple', 'stamp', 'fold', 'confetti']);

function has(global, name) {
  return typeof global[name] === 'function';
}

function guard(label, fn) {
  try {
    return fn();
  } catch (err) {
    console.warn(`Paper effect "${label}" unavailable`, err);
    return null;
  }
}

export class AtlasEffects {
  constructor() {
    this.reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.presses = null;
    this.tuning = null;
    this.tuningHost = null;
    this.save = null;
    this.knob = null;
    this.signal = null;
    this.signalHost = null;
    this.ember = null;
    this.emberHost = null;
    this.deck = null;
    this.deckHost = null;
    this.beacon = null;
    this.beaconHost = null;
    this.intro = null;
    this.introHost = null;
    this.highlights = new Map();
    this.connection = null;
    this.fireEnabled = true;
    this._pressUnavailable = false;
  }

  /* ---------------- press ripples ---------------- */

  press(el, event, kind = 'control') {
    if (!el || this.reduced || this._pressUnavailable) return false;
    const mode = PRESS_MODE[kind];
    /* `kind` may also be a raw preset name; anything unmapped stays silent. */
    const preset = mode || (typeof kind === 'string' && MODE_NAMES.has(kind) ? kind : null);
    if (!preset) return false;
    if (!this.presses) {
      if (!has(window, 'WebGLPaperPressLayer')) {
        this._pressUnavailable = true;
        return false;
      }
      this.presses = guard('press layer', () => new window.WebGLPaperPressLayer({ ...PAPER }));
      if (!this.presses || !this.presses.ready) {
        this._pressUnavailable = true;
        this.presses = null;
        return false;
      }
    }
    /* The ripple hugs the control: no bleed past the bar it sits in. */
    if (this.presses.options) {
      this.presses.options.mode = preset;
      this.presses.options.overflowPad = Math.min(14, Math.max(6, el.offsetHeight * 0.22));
    }
    const x = event && typeof event.clientX === 'number' ? event.clientX : undefined;
    const y = event && typeof event.clientY === 'number' ? event.clientY : undefined;
    return this.presses.press(el, x, y) === true;
  }

  /* ---------------- search tuning ---------------- */

  mountTuning(host) {
    if (!host || this.reduced) return;
    this.tuningHost = host;
    this.tuning = guard('search tuner', () => new window.WebGLPaperRadioEffect(host, {
      ...PAPER,
      speed: 0.7,
      shadowDepth: 0.7,
      waveHeight: 0.62
    }));
    if (!this.tuning || !this.tuning.gl) {
      this.tuning = null;
      return;
    }
    if (this.tuning.setPaused) this.tuning.setPaused(true);
  }

  /* The tuner only burns frames while the field is in use. */
  setTuningActive(active) {
    if (!this.tuning) return;
    const wrap = this.tuningHost
      ? (this.tuningHost.closest('.search') || this.tuningHost)
      : null;
    if (wrap) wrap.classList.toggle('is-tuned', !!active);
    if (this.tuning.setPaused) this.tuning.setPaused(!active);
  }

  /* Slide the scan head to the match the searcher is hovering. */
  tuneTo(norm) {
    if (!this.tuning || typeof this.tuning.setTuning !== 'function') return;
    this.tuning.setTuning(Math.max(0, Math.min(1, norm)));
  }

  pingSearch() {
    if (this.tuning && typeof this.tuning.triggerPing === 'function') {
      this.tuning.triggerPing(0.5, 0.5);
    }
  }

  /* ---------------- text fields ---------------- */

  /* One canvas for every text field on the page: it follows whichever field
     has focus. Nothing is drawn while the page is idle, and calm mode draws a
     single still instead of a loop. */
  mountFields(root) {
    if (this.fields || !has(window, 'WebGLPaperFieldFire')) {
      if (this.fields) this.fields.setPaused(this.reduced);
      return this.fields || null;
    }
    this.fields = guard('field fire', () => new window.WebGLPaperFieldFire({
      root: root || document.body,
      ignoreReduced: false
    }));
    if (!this.fields || !this.fields.ready) {
      if (this.fields && this.fields.destroy) this.fields.destroy();
      this.fields = null;
      return null;
    }
    this.fields.setPaused(this.reduced);
    return this.fields;
  }

  /* ---------------- save badge ---------------- */

  mountSave(button, { checked, onChange } = {}) {
    if (!button) return;
    this.save = guard('save badge', () => new window.WebGLPaperCheckmarkEffect(button, {
      checked: !!checked,
      hitTarget: button,
      onChange: (next) => {
        button.setAttribute('aria-pressed', String(!!next));
        button.setAttribute('aria-label', next ? 'Remove from saved' : 'Save station');
        if (typeof onChange === 'function') onChange(!!next);
      }
    }));
    if (this.save) button.classList.add('has-fx-badge');
  }

  setSaved(checked) {
    if (this.save && typeof this.save.setChecked === 'function') this.save.setChecked(!!checked);
  }

  /* ---------------- volume dial ---------------- */

  mountKnob(host, { value = 0.8, onChange } = {}) {
    if (!host) return;
    this.knob = guard('volume dial', () => new window.WebGLPaperCircleController(host, {
      value,
      active: true,
      onChange: (detail) => {
        if (typeof onChange === 'function' && detail && typeof detail.value === 'number') {
          onChange(detail.value);
        }
      }
    }));
    if (!this.knob || !this.knob.gl) {
      /* No shader means no dial, and a dial you cannot drag is worse than the
         plain slider: hand the volume straight back to the range input. */
      this.knob = null;
      host.classList.add('is-unavailable');
      const wrap = host.closest('.volume');
      if (wrap) wrap.classList.add('no-knob');
      return;
    }
    host.classList.add('has-fx-knob');
  }

  setKnobValue(value) {
    if (this.knob && typeof this.knob.setValue === 'function') this.knob.setValue(value);
  }

  /* ---------------- connection fire ---------------- */

  mountSignal(host, { mode = 'fair' } = {}) {
    if (!host) return;
    this.signalHost = host;
    this.labelSignal(SIGNAL_LABEL[mode] || 'Signal');
    /* A stored "no fire" choice is not a failure: the printed bars are the
       intended look, so they get the same quiet treatment. */
    if (this.fireEnabled === false) {
      host.classList.add('is-static');
      return;
    }
    this.signal = guard('connection fire', () => new window.WebGLPaperConnectionFire(host, { mode }));
    if (!this.signal || !this.signal.gl || !this.signal.getMode) {
      this.signal = null;
      /* No shader: the bar keeps a plain printed signal mark instead of a hole. */
      host.classList.add('is-static');
    }
    this.labelSignal(SIGNAL_LABEL[mode] || 'Signal');
  }

  labelSignal(text) {
    const host = this.signalHost;
    if (!host) return;
    host.setAttribute('role', 'img');
    host.setAttribute('aria-label', `Connection: ${text}`);
    host.title = `Connection: ${text}`;
  }

  setSignal(mode) {
    if (this.signal && typeof this.signal.setMode === 'function') this.signal.setMode(mode);
    if (this.signalHost) this.signalHost.dataset.level = String(Math.max(0, ['offline', 'weak', 'fair', 'strong', 'peak'].indexOf(mode)));
    this.labelSignal(SIGNAL_LABEL[mode] || mode);
  }

  pauseSignal(paused) {
    if (this.signal && typeof this.signal.setPaused === 'function') this.signal.setPaused(!!paused);
  }

  /* One monitor for the whole app; app.js passes the player status through. */
  watchConnection(onMode) {
    if (this.connection) return this.connection;
    this.connection = new ConnectionMonitor({ onChange: (mode) => onMode(mode) });
    return this.connection;
  }

  sampleConnection(bytes, ms) {
    if (this.connection) this.connection.sampleLoad(bytes, ms);
  }

  noteStreamStatus(status) {
    if (this.connection) this.connection.noteStream(status);
  }

  /* ---------------- text highlight ---------------- */

  mountHighlight(key, el, { active = false } = {}) {
    if (!el) return null;
    const existing = this.highlights.get(key);
    if (existing) return existing;
    const fx = guard(`highlight:${key}`, () => new window.WebGLPaperTextHighlightEffect(el, {
      active,
      interactive: false
    }));
    if (fx) this.highlights.set(key, fx);
    return fx;
  }

  replayHighlight(key) {
    const fx = this.highlights.get(key);
    if (!fx) return;
    /* Text width changes with every station, so re-measure before the sweep. */
    if (typeof fx.resize === 'function') fx.resize();
    if (typeof fx.replay === 'function') fx.replay();
  }

  setHighlight(key, active) {
    const fx = this.highlights.get(key);
    if (fx && typeof fx.setActive === 'function') fx.setActive(!!active);
  }

  /* ---------------- loader failure ember ---------------- */

  /* The fire used to be lit under the station dot on the atlas. It now has one
     job: when the atlas cannot load at all, a small fire is a better sentence
     than an errata line. Silent otherwise. */
  mountEmber(host) {
    if (!host || this.reduced || this.ember) return;
    this.emberHost = host;
    this.ember = guard('failure ember', () => new window.WebGLPaperFireEffect(host, {
      colorSmoke: [0.415, 0.373, 0.290],
      colorOuter: [0.690, 0.263, 0.114],
      colorMid: [0.800, 0.365, 0.140],
      colorInner: [0.937, 0.663, 0.318],
      colorCore: [0.973, 0.949, 0.886],
      stopMotionFps: 12
    }));
    if (!this.ember || !this.ember.gl) {
      this.ember = null;
      return;
    }
    if (this.ember.setPaused) this.ember.setPaused(true);
  }

  lightEmber() {
    if (!this.ember || !this.emberHost) return;
    this.emberHost.classList.add('is-lit');
    if (this.ember.setPaused) this.ember.setPaused(false);
    if (typeof this.ember.triggerGust === 'function') this.ember.triggerGust(0.5, 0.3);
  }

  /* ---------------- entry cutscene ---------------- */

  mountIntro(host, { duration = 2600, onDone } = {}) {
    if (!host || this.reduced || this.intro) return null;
    this.introHost = host;
    this.intro = guard('entry cutscene', () => new window.WebGLGlassOrbFireCutscene(host, {
      duration,
      autoPlay: true,
      /* Full-bleed glass and flame at 2x is the most expensive frame in the
         atlas; at 1.25 the fire is soft anyway and a tablet keeps its frames. */
      maxDpr: 1.25,
      onComplete: () => {
        if (this.introHost) this.introHost.classList.add('is-spent');
        this._introDone = null;
        if (typeof onDone === 'function') onDone();
        /* Let the cross-fade finish, then drop the context entirely. */
        window.setTimeout(() => this.destroyIntro(), 620);
      }
    }));
    /* The entry burn is the most expensive frame in the atlas: without a GPU it
       is a full-screen 2D fire over a loader that is already working, so the
       loader composition is the entry instead. */
    if (this.intro && !this.intro._gl) {
      try { this.intro.destroy(); } catch (err) { /* nothing to keep */ }
      this.intro = null;
      this.introHost = null;
      host.innerHTML = '';
      return null;
    }
    if (this.intro) {
      host.classList.add('is-live');
      this._introDone = typeof onDone === 'function' ? onDone : null;
    }
    return this.intro;
  }

  /* Touch or key: jump to the last frame and let it fade, rather than cutting
     a shader mid-burn. */
  skipIntro() {
    if (!this.intro) return;
    const intro = this.intro;
    if (typeof intro.setProgress === 'function') intro.setProgress(1);
    if (this.introHost) this.introHost.classList.add('is-spent');
    if (this._introDone) {
      const done = this._introDone;
      this._introDone = null;
      done();
    }
    window.setTimeout(() => this.destroyIntro(), 420);
  }

  destroyIntro() {
    if (this.intro && typeof this.intro.destroy === 'function') {
      try { this.intro.destroy(); } catch (err) { /* the loader is going anyway */ }
    }
    if (this.introHost) {
      this.introHost.classList.remove('is-live', 'is-spent');
      this.introHost.innerHTML = '';
    }
    this.intro = null;
    this.introHost = null;
    this._introDone = null;
  }

  /* ---------------- transport deck ---------------- */

  mountDeck(host, { playing = false, onToggle, onBack, onForward } = {}) {
    if (!host || this.reduced || this.deck) return null;
    this.deckHost = host;
    /* The host only has a box once its wrapper is showing. Mounting a canvas
       into a `display: none` parent gives it a 0×0 (or clamped) bitmap, and the
       deck then renders its art at the wrong resolution until something else
       happens to resize it — which is exactly the "the animation sometimes
       doesn't draw" symptom. Show it first, then build. */
    const wrap = host.closest('.transport');
    if (wrap) {
      wrap.classList.remove('no-deck');
      wrap.classList.add('has-deck');
    }
    this.deck = guard('transport deck', () => new window.WebGLPaperMediaDeck(host, {
      playing,
      maxDpr: 2,
      onToggle: (next) => { if (typeof onToggle === 'function') onToggle(next); },
      onBack: () => { if (typeof onBack === 'function') onBack(); },
      onForward: () => { if (typeof onForward === 'function') onForward(); }
    }));
    if (!this.deck || !this.deck.gl) {
      /* No shader: the real buttons stay on screen and in charge. */
      if (this.deck && typeof this.deck.destroy === 'function') {
        try { this.deck.destroy(); } catch (err) { /* nothing to keep */ }
      }
      this.deck = null;
      if (host) host.classList.add('is-unavailable');
      if (wrap) {
        wrap.classList.remove('has-deck');
        wrap.classList.add('no-deck');
      }
      return null;
    }
    host.classList.add('has-deck');
    return this.deck;
  }

  /* Everything in the player bar that draws into a canvas needs a nudge after
     the bar goes from hidden to shown: a host with no layout yet produces a
     canvas with no pixels, and nothing tells the shader to try again. */
  resizePlayer() {
    const each = (fx) => {
      if (!fx || typeof fx.resize !== 'function') return;
      try { fx.resize(); } catch (err) { /* a lost context is not an error here */ }
    };
    each(this.deck);
    each(this.signal);
    each(this.knob);
    each(this.beacon);
    each(this.save);
    /* The tape under the station name is measured from the text, and the text
       changes size at every breakpoint. */
    this.highlights.forEach(each);
  }

  /* Sync from the player without re-triggering its own callback. */
  setDeckPlaying(playing) {
    const deck = this.deck;
    if (!deck || typeof deck.setPlaying !== 'function') return;
    const cb = deck.onToggle;
    deck.onToggle = null;
    deck.setPlaying(!!playing);
    deck.onToggle = cb;
  }

  showDeck(visible) {
    if (!this.deck) return;
    if (visible) this.deck.resume();
    else this.deck.pause();
  }

  /* ---------------- on-air beacon ---------------- */

  mountBeacon(host) {
    if (!host || this.reduced || this.beacon) return null;
    this.beaconHost = host;
    this.beacon = guard('on-air beacon', () => new window.WebGLPaperBeaconRings(host, {
      speed: 0.72,
      interactive: false,
      maxDpr: 2
    }));
    if (!this.beacon || (!this.beacon.gl && !this.beacon.ctx2d)) {
      if (this.beacon && typeof this.beacon.destroy === 'function') {
        try { this.beacon.destroy(); } catch (err) { /* nothing to keep */ }
      }
      this.beacon = null;
      return null;
    }
    /* Idle until the station is actually on air. */
    if (this.beacon.pause) this.beacon.pause();
    if (host) host.classList.add('has-beacon');
    return this.beacon;
  }

  setBeaconLive(live) {
    if (!this.beacon) return;
    if (live) {
      if (this.beacon.resume) this.beacon.resume();
      if (typeof this.beacon.emitSurge === 'function') this.beacon.emitSurge();
    } else if (this.beacon.pause) {
      this.beacon.pause();
    }
  }

  /* ---------------- lifecycle ---------------- */

  destroy() {
    const kill = (fx) => { if (fx && typeof fx.destroy === 'function') { try { fx.destroy(); } catch (err) { /* ignore */ } } };
    kill(this.presses);
    kill(this.tuning);
    kill(this.save);
    kill(this.knob);
    kill(this.signal);
    kill(this.ember);
    kill(this.deck);
    kill(this.beacon);
    kill(this.intro);
    kill(this.fields);
    this.highlights.forEach(kill);
    this.highlights.clear();
    if (this.connection) this.connection.destroy();
    this.presses = null;
    this.tuning = null;
    this.save = null;
    this.knob = null;
    this.signal = null;
    this.ember = null;
    this.deck = null;
    this.beacon = null;
    this.intro = null;
    this.fields = null;
    this.connection = null;
    this.emberHost = null;
    this.deckHost = null;
    this.beaconHost = null;
    this.introHost = null;
    this.tuningHost = null;
    this.signalHost = null;
  }
}
