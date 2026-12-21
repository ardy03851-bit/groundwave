/* Station logos: resolve the broadcaster's mark, degrade to a monogram. */

import { stations } from './data.js';

const cache = new Map();

export function initials(name) {
  const words = String(name).replace(/[^\p{L}\p{N} ]/gu, ' ').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return '··';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

/**
 * Ordered candidate list for a station's mark:
 * the directory's own favicon, then the site icon service, then nothing.
 */
export function logoSources(station) {
  if (!station) return [];
  let list = cache.get(station.id);
  if (list) return list;
  list = [];
  if (station.logo) list.push(station.logo);
  if (station.site) {
    list.push('https://icons.duckduckgo.com/ip3/' + station.site + '.ico');
  }
  cache.set(station.id, list);
  return list;
}

const escAttr = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

/** Markup for a logo tile. Falls back to initials if every source fails.
 *  The image carries its address in `data-logo-src` and is only given a real
 *  `src` when its tile is actually on screen — a panel of eighty rows would
 *  otherwise fire a hundred and sixty favicon requests at once. */
export function logoTile(station, extraClass = '') {
  if (!station) return '<span class="logo"><span class="logo__mono">··</span></span>';
  const src = logoSources(station)[0];
  const img = src
    ? `<img alt="" decoding="async" referrerpolicy="no-referrer" data-logo data-logo-src="${escAttr(src)}">`
    : '';
  return `<span class="logo ${extraClass}" data-logo-host="${escAttr(String(station.id))}">` +
    `<span class="logo__mono">${escAttr(initials(station.name))}</span>${img}</span>`;
}

let observer = null;

function startObserver() {
  if (observer || typeof IntersectionObserver === 'undefined') return;
  observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const img = entry.target;
      observer.unobserve(img);
      const src = img.getAttribute('data-logo-src');
      if (src && !img.getAttribute('src')) img.setAttribute('src', src);
    }
  }, { rootMargin: '240px 0px' });
}

/** Ask for the marks of the tiles that just landed in the document. */
export function hydrateLogos(root = document) {
  const tiles = root.querySelectorAll('img[data-logo][data-logo-src]');
  if (!tiles.length) return;
  startObserver();
  for (const img of tiles) {
    if (img.getAttribute('src')) continue;
    if (observer) observer.observe(img);
    else img.setAttribute('src', img.getAttribute('data-logo-src'));
  }
}

/** Replace a failed image with the next candidate, or reveal the monogram. */
function onLogoError(event) {
  const img = event.target;
  if (!img || img.tagName !== 'IMG' || !img.hasAttribute('data-logo')) return;
  const tile = img.closest('[data-logo-host]');
  const station = tile ? stations[Number(tile.dataset.logoHost)] : null;
  if (!station) { img.remove(); return; }
  const list = logoSources(station);
  const current = img.getAttribute('src') || '';
  const index = list.findIndex((u) => u === current);
  const next = index >= 0 ? list[index + 1] : undefined;
  if (next) {
    img.setAttribute('src', next);
  } else {
    img.remove();
  }
}

let installed = false;
export function installLogoFallback() {
  if (installed) return;
  installed = true;
  document.addEventListener('error', onLogoError, true);
  // Icons are lazy; anything already decoded but blank stays as the monogram.
  document.addEventListener('load', (e) => {
    const img = e.target;
    if (img && img.tagName === 'IMG' && img.hasAttribute('data-logo')) {
      img.parentElement?.classList.add('logo--loaded');
    }
  }, true);
}
