/* Settings — three small decisions, stored on the device.

   The atlas is one fixed piece of design, so customisation is deliberately
   narrow: the paper it is printed on, how much the shaders move, and whether
   the player's signal mark burns. Anything more and the page stops looking
   like itself.

   Everything is read through `readSettings()` (so a corrupt or half-written
   record can never break boot) and written through `writeSettings()` (so a
   blocked localStorage in private mode is a no-op rather than a crash). The
   values land on `<html data-paper data-motion data-fire>`; CSS does the rest. */

export const SETTINGS_KEY = 'groundwave.settings';

export const DEFAULTS = {
  paper: 'ivory',
  motion: 'full',
  fire: true
};

export const PAPER_OPTIONS = [
  { id: 'ivory', label: 'Ivory', hint: 'The original — warm, quietly yellow', swatch: '#ece7da' },
  { id: 'chalk', label: 'Chalk', hint: 'Cooler stock, greyer ink', swatch: '#eef0ef' },
  { id: 'dusk', label: 'Dusk', hint: 'Deeper, later in the evening', swatch: '#e3ddcf' }
];

export const MOTION_OPTIONS = [
  { id: 'full', label: 'Full', hint: 'Paper moves as you use it' },
  { id: 'calm', label: 'Calm', hint: 'No ambient shader motion; controls unchanged' }
];

/* The map is painted by MapLibre, not CSS, so the paper tint has to reach it
   as paint properties. Keep both lists here or they will drift apart. */
export const PAPER_PAINT = {
  ivory: { background: '#e7e1d2', water: '#dcd5c3' },
  chalk: { background: '#e9eceb', water: '#dfe4e2' },
  dusk: { background: '#ddd6c6', water: '#d1c8b4' }
};

const PAPER_IDS = new Set(PAPER_OPTIONS.map((o) => o.id));
const MOTION_IDS = new Set(MOTION_OPTIONS.map((o) => o.id));

function normalise(raw) {
  const out = { ...DEFAULTS };
  if (!raw || typeof raw !== 'object') return out;
  if (PAPER_IDS.has(raw.paper)) out.paper = raw.paper;
  if (MOTION_IDS.has(raw.motion)) out.motion = raw.motion;
  if (typeof raw.fire === 'boolean') out.fire = raw.fire;
  return out;
}

export function readSettings() {
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    /* An empty record must not read as "everything off". */
    if (!raw) return { ...DEFAULTS };
    return normalise(JSON.parse(raw));
  } catch (err) {
    return { ...DEFAULTS };
  }
}

export function writeSettings(patch) {
  const next = normalise({ ...readSettings(), ...(patch || {}) });
  try {
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
  } catch (err) {
    /* Private mode, or a full quota. The session still honours the choice. */
  }
  return next;
}

export function applySettings(settings) {
  const s = settings || readSettings();
  const root = document.documentElement;
  root.dataset.paper = s.paper;
  root.dataset.motion = s.motion;
  root.dataset.fire = s.fire ? 'on' : 'off';
  return s;
}

/* Calm is the same switch a reduced-motion system setting already throws: the
   ambient layer (entry burn, presses, search tuner, deck, beacon) stands down.
   Input controls keep working — a dial you cannot turn is not calm, it is
   broken. */
export function motionIsCalm(settings) {
  const s = settings || readSettings();
  if (s.motion === 'calm') return true;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function paperPaint(settings) {
  const s = settings || readSettings();
  return PAPER_PAINT[s.paper] || PAPER_PAINT.ivory;
}
