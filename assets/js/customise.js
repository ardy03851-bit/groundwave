/* Customise — the page controller.

   Three stored settings, one slow wash, one transport deck. Everything here is
   defensive: no WebGL still leaves a working page, and a blocked localStorage
   still leaves a working page. */

import {
  readSettings,
  writeSettings,
  applySettings,
  motionIsCalm,
  PAPER_OPTIONS,
  MOTION_OPTIONS
} from './settings.js';

const $ = (id) => document.getElementById(id);

const state = {
  settings: readSettings(),
  wash: null,
  deck: null,
  fields: null,
  washPlaying: true,
  savedTimer: null
};

/* ---------------- chosen setting → the page ---------------- */

function announce(text) {
  const el = $('csState');
  if (!el) return;
  el.textContent = text;
  el.classList.add('is-on');
  clearTimeout(state.savedTimer);
  state.savedTimer = setTimeout(() => {
    el.classList.remove('is-on');
    /* Empty it after the fade so a screen reader does not re-read it. */
    setTimeout(() => { if (!el.classList.contains('is-on')) el.textContent = ''; }, 260);
  }, 1600);
}

function commit(patch, message = 'Saved') {
  state.settings = writeSettings(patch);
  applySettings(state.settings);
  paintSelection();
  announce(message);
}

/* ---------------- paper ---------------- */

function buildPapers() {
  const host = $('csPapers');
  if (!host) return;
  host.innerHTML = PAPER_OPTIONS.map((opt) => `
    <button class="cs__paper" type="button" role="radio" aria-checked="false"
            data-paper="${opt.id}" aria-label="${opt.label} — ${opt.hint}">
      <span class="cs__chip" style="background:${opt.swatch}" aria-hidden="true"></span>
      <span class="cs__papername">${opt.label}</span>
      <span class="cs__paperhint">${opt.hint}</span>
    </button>`).join('');
  host.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-paper]');
    if (!btn || btn.getAttribute('aria-checked') === 'true') return;
    commit({ paper: btn.dataset.paper }, `${btn.dataset.paper === 'ivory' ? 'Ivory' : btn.dataset.paper === 'chalk' ? 'Chalk' : 'Dusk'} paper`);
    /* The wash picks up the new stock straight away. */
    if (state.wash && typeof state.wash.pulseAt === 'function') state.wash.pulseAt(0.5, 0.5, 0.9);
  });
}

/* ---------------- motion ---------------- */

function buildMotion() {
  const host = $('csMotionGroup');
  if (!host) return;
  host.innerHTML = MOTION_OPTIONS.map((opt) => `
    <button class="cs__segbtn" type="button" role="radio" aria-checked="false"
            data-motion="${opt.id}" title="${opt.hint}">${opt.label}</button>`).join('');
  host.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-motion]');
    if (!btn || btn.getAttribute('aria-checked') === 'true') return;
    commit({ motion: btn.dataset.motion }, btn.dataset.motion === 'calm' ? 'Calm' : 'Full motion');
    /* Calm really does stop the moving parts, not just the CSS. */
    if (motionIsCalm(state.settings) && state.wash) state.wash.pause();
  });
}

/* ---------------- signal fire ---------------- */

function wireFire() {
  const btn = $('csFire');
  if (!btn) return;
  btn.addEventListener('click', () => {
    const next = !state.settings.fire;
    commit({ fire: next }, next ? 'Fire on' : 'Printed bars');
  });
}

function paintSelection() {
  const s = state.settings;
  /* Scoped on purpose: `<html>` carries `data-paper` too, and it must never be
     handed aria-checked or a tab stop. */
  document.querySelectorAll('.cs__paper[data-paper]').forEach((btn) => {
    btn.setAttribute('aria-checked', String(btn.dataset.paper === s.paper));
  });
  document.querySelectorAll('.cs__segbtn[data-motion]').forEach((btn) => {
    btn.setAttribute('aria-checked', String(btn.dataset.motion === s.motion));
  });
  const fire = $('csFire');
  if (fire) {
    fire.setAttribute('aria-checked', String(s.fire));
    const label = $('csFireLabel');
    if (label) label.textContent = s.fire ? 'On' : 'Off';
  }
  document.querySelectorAll('.cs__paper').forEach((btn) => {
    btn.tabIndex = btn.getAttribute('aria-checked') === 'true' ? 0 : -1;
  });
  document.querySelectorAll('.cs__segbtn').forEach((btn) => {
    btn.tabIndex = btn.getAttribute('aria-checked') === 'true' ? 0 : -1;
  });
}

/* Arrow keys walk a radiogroup, as a radiogroup should. */
function wireGroups() {
  [['csPapers', 'data-paper'], ['csMotionGroup', 'data-motion']].forEach(([id, attr]) => {
    const host = $(id);
    if (!host) return;
    host.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
      const items = Array.from(host.querySelectorAll(`.cs__paper[${attr}], .cs__segbtn[${attr}]`));
      const index = items.findIndex((el) => el.getAttribute('aria-checked') === 'true');
      if (index < 0) return;
      event.preventDefault();
      const next = (index + (event.key === 'ArrowRight' ? 1 : items.length - 1)) % items.length;
      items[next].focus();
      items[next].click();
    });
  });
}

/* ---------------- the wash ---------------- */

function mountWash() {
  const host = $('csWash');
  if (!host || motionIsCalm(state.settings)) return;
  if (typeof window.WebGLPaperLiquidPhysics !== 'function') return;
  try {
    state.wash = new window.WebGLPaperLiquidPhysics(host, {
      /* Deliberately the cheapest legal configuration: this is a tint under a
         page, not an installation. No pointer listeners, native-res off. */
      simResolution: 64,
      dyeResolution: 128,
      pressureIterations: 6,
      curl: 5.5,
      maxDpr: 1,
      interactive: false,
      autoPlay: true
    });
  } catch (err) {
    state.wash = null;
    return;
  }
  /* A wash is atmosphere, not content: if it is not running on the GPU it is
     not worth the frames, so the page stays flat instead. */
  if (!state.wash) return;
  const mode = typeof state.wash.getRendererMode === 'function' ? String(state.wash.getRendererMode()) : 'none';
  if (mode.indexOf('webgl') !== 0) {
    if (typeof state.wash.destroy === 'function') state.wash.destroy();
    state.wash = null;
    return;
  }
  host.classList.add('is-live');
}

/* ---------------- the deck ---------------- */

function mountDeck() {
  const host = $('csDeck');
  if (!host) return;
  if (motionIsCalm(state.settings) || typeof window.WebGLPaperMediaDeck !== 'function') {
    host.classList.add('is-unavailable');
    const note = $('csDeckFallback');
    if (note) {
      note.hidden = false;
      note.textContent = motionIsCalm(state.settings)
        ? 'Motion is set to calm, so the deck stays still. Every key still works in the player.'
        : 'This device cannot draw the deck, so the player keeps its plain keys.';
    }
    return;
  }
  try {
    state.deck = new window.WebGLPaperMediaDeck(host, {
      playing: state.washPlaying,
      maxDpr: 2,
      onToggle: (next) => {
        state.washPlaying = next;
        if (!state.wash) return;
        if (next) state.wash.play();
        else state.wash.pause();
        announce(next ? 'Wash running' : 'Wash held');
      },
      onBack: () => stepPaper(-1),
      onForward: () => stepPaper(1)
    });
  } catch (err) {
    state.deck = null;
  }
  if (!state.deck || !state.deck.gl) {
    if (state.deck && state.deck.destroy) state.deck.destroy();
    state.deck = null;
    host.classList.add('is-unavailable');
    const note = $('csDeckFallback');
    if (note) {
      note.hidden = false;
      note.textContent = 'This device cannot draw the deck, so the player keeps its plain keys.';
    }
    return;
  }
  host.classList.add('has-deck');
}

function stepPaper(delta) {
  const ids = PAPER_OPTIONS.map((o) => o.id);
  const at = Math.max(0, ids.indexOf(state.settings.paper));
  const next = ids[(at + delta + ids.length) % ids.length];
  commit({ paper: next }, `Paper: ${next}`);
  if (state.wash && typeof state.wash.pulseAt === 'function') {
    state.wash.pulseAt(delta > 0 ? 0.62 : 0.38, 0.5, 0.8);
  }
}

/* ---------------- persistence across tabs ---------------- */

function wireStorage() {
  window.addEventListener('storage', (event) => {
    if (event.key !== 'groundwave.settings') return;
    state.settings = readSettings();
    applySettings(state.settings);
    paintSelection();
  });
}

/* Every text field on the sheet — the name fields, the pair box — gets the
   same keystroke flame the atlas search does. Calm stores a still, not a loop. */
function mountFields() {
  const Ctor = window.WebGLPaperFieldFire;
  if (!Ctor) return;
  try {
    state.fields = new Ctor({ root: document.body });
    if (state.fields && state.fields.setPaused) state.fields.setPaused(motionIsCalm(state.settings));
  } catch (err) {
    state.fields = null;
  }
}

/* ---------------- boot ---------------- */

function boot() {
  applySettings(state.settings);
  buildPapers();
  buildMotion();
  paintSelection();
  wireFire();
  wireGroups();
  mountWash();
  mountDeck();
  mountFields();
  wireStorage();
  /* Deck state and wash state start together. */
  if (state.deck && state.deck.setPlaying) state.deck.setPlaying(state.washPlaying);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}
