/* Live video — a real preview, or an honest refusal.

   The station directory is a *radio* directory: of twenty thousand streams a
   couple of dozen even look like they might carry a picture (HLS manifests,
   DASH manifests, progressive MP4/WebM, NSV, and .m3u playlists that may point
   at any of them). So this module never trusts a file extension:

     1. it resolves a playlist to the stream inside it,
     2. attaches that stream to a real <video> element,
     3. waits for metadata and checks `videoWidth > 0`,
     4. only then reports `state: 'video'`.

   If the browser cannot decode the container (HLS outside Safari), or the
   stream turns out to be audio-only, it says exactly that and the atlas keeps
   playing the radio. Nothing is invented from a station's name or tags.

   The audio side is owned by RadioPlayer; this module only asks for the switch. */

const PROBE_TIMEOUT = 9000;
/* A picture that stops arriving: first called a stall, then called a loss. */
const STALL_AFTER = 7000;
const STALL_GRACE = 6000;
const HLS_TYPES = ['application/vnd.apple.mpegurl', 'application/x-mpegURL', 'audio/mpegurl'];
const HLS_EXT = ['hls', 'playlist'];

export function videoSupported() {
  if (typeof document === 'undefined') return false;
  const probe = document.createElement('video');
  return typeof probe.canPlayType === 'function';
}

/* Can this browser play an HLS manifest natively? Safari and iOS: yes. Chrome
   and Firefox: no (they would need a JS demuxer we deliberately do not ship). */
export function canPlayHls() {
  const probe = document.createElement('video');
  return HLS_TYPES.some((type) => probe.canPlayType(type) !== '');
}

function absolute(url) {
  try {
    return new URL(url, window.location.href).href;
  } catch (err) {
    return url;
  }
}

/* A `.m3u` is a text playlist: the first non-comment line is the stream. Some
   are HLS (they start with #EXT-X), some are a bare URL. Cross-origin hosts
   without CORS headers simply fail, and that is reported, not worked around. */
async function resolvePlaylist(url) {
  const response = await fetch(url, { mode: 'cors', credentials: 'omit', cache: 'no-store' });
  if (!response.ok) throw new Error(`playlist ${response.status}`);
  const text = await response.text();
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const isHls = lines.some((line) => line.startsWith('#EXT-X'));
  const entry = lines.find((line) => !line.startsWith('#'));
  if (!entry) throw new Error('empty playlist');
  return { url: absolute(entry), hls: isHls || /\.m3u8(\?|$)/i.test(entry) };
}

export class LiveVideo {
  constructor({ onState } = {}) {
    this.video = null;
    this.station = null;
    this.state = 'idle';
    this.message = '';
    this.onState = typeof onState === 'function' ? onState : null;
    this._timer = null;
    this._stall = null;
    this._listeners = [];
  }

  /* What the picture actually is: size, and the stream's own timing hint when
     the browser exposes one. Never a promise about quality. */
  _pictureLabel(el) {
    const size = el.videoWidth > 0 ? `${el.videoWidth}×${el.videoHeight}` : 'Live';
    const height = el.videoHeight > 0 ? `${el.videoHeight}p` : '';
    return height && el.videoHeight >= 720 ? `${size} · ${height} live` : `${size} live`;
  }

  _set(state, message = '') {
    this.state = state;
    this.message = message;
    if (this.onState) this.onState({ state, message, station: this.station });
  }

  _on(el, type, fn) {
    el.addEventListener(type, fn);
    this._listeners.push([el, type, fn]);
  }

  _off() {
    for (const [el, type, fn] of this._listeners) {
      try { el.removeEventListener(type, fn); } catch (err) { /* detached */ }
    }
    this._listeners = [];
  }

  /* Attach a station and a <video> element. Resolves to the final state. */
  async start(station, videoEl) {
    this.stop();
    if (!station || !videoEl) {
      this._set('unavailable', 'No picture for this station.');
      return this.state;
    }
    this.station = station;
    this.video = videoEl;

    const kind = station.video;
    if (!kind) {
      this._set('unavailable', 'This station broadcasts sound only.');
      return this.state;
    }

    const el = videoEl;
    el.playsInline = true;
    el.setAttribute('playsinline', '');
    el.setAttribute('webkit-playsinline', '');
    el.preload = 'metadata';
    el.controls = false;
    el.muted = false;

    this._set('probing', 'Looking for a picture…');

    let source = station.url;
    let hls = kind === 'hls';

    try {
      if (kind === 'playlist') {
        const resolved = await resolvePlaylist(station.url);
        source = resolved.url;
        hls = resolved.hls;
        if (this.station !== station) return this.state;
      }
    } catch (err) {
      this._set('blocked', 'The playlist would not open.');
      return this.state;
    }

    if (hls && !canPlayHls()) {
      this._set('unsupported', 'This browser cannot decode HLS video.');
      return this.state;
    }

    return new Promise((resolve) => {
      /* Once there is a picture, the stream has to keep arriving. A stall is
         called a stall; a stall that never ends is called a loss. */
      const armWatchdog = () => {
        clearTimeout(this._stall);
        this._stall = setTimeout(() => {
          if (this.state !== 'video') return;
          this._set('buffering', 'Buffering…');
          this._stall = setTimeout(() => {
            if (this.state === 'buffering') this._set('error', 'The picture stopped.');
          }, STALL_GRACE);
        }, STALL_AFTER);
      };
      this._armWatchdog = armWatchdog;

      const done = (state, message) => {
        clearTimeout(this._timer);
        this._timer = null;
        this._set(state, message);
        if (state === 'video') armWatchdog();
        resolve(state);
      };

      this._on(el, 'loadedmetadata', () => {
        /* The only proof that matters. */
        if (el.videoWidth > 0 && el.videoHeight > 0) {
          done('video', this._pictureLabel(el));
        } else {
          done('audio', 'Sound only — no picture in this stream.');
        }
      });
      this._on(el, 'error', () => {
        done('error', 'The stream would not start.');
      });
      this._on(el, 'stalled', () => {
        if (this.state === 'video') {
          this._set('buffering', 'Buffering…');
          armWatchdog();
        }
      });
      this._on(el, 'waiting', () => {
        if (this.state === 'video' || this.state === 'buffering') this._set('buffering', 'Buffering…');
      });
      this._on(el, 'timeupdate', () => {
        if (this.state === 'video') armWatchdog();
      });
      this._on(el, 'playing', () => {
        if (this.state === 'buffering') this._set('video', this._pictureLabel(el));
        armWatchdog();
      });

      this._timer = setTimeout(() => {
        if (this.state === 'probing') done('error', 'No answer from the stream.');
      }, PROBE_TIMEOUT);

      el.src = source;
      try { el.load(); } catch (err) { /* jsdom and old browsers */ }
    });
  }

  /* Playback is separate from probing so a blocked autoplay can be retried by
     another click without re-probing the stream. */
  async play() {
    if (!this.video) return false;
    try {
      await this.video.play();
      return true;
    } catch (err) {
      this._set('blocked', 'Press play again to start the picture.');
      return false;
    }
  }

  pause() {
    if (this.video) {
      try { this.video.pause(); } catch (err) { /* already stopped */ }
    }
  }

  stop() {
    clearTimeout(this._timer);
    this._timer = null;
    clearTimeout(this._stall);
    this._stall = null;
    this._off();
    const el = this.video;
    if (el) {
      try {
        el.pause();
        el.removeAttribute('src');
        el.load();
      } catch (err) { /* nothing to release */ }
    }
    this.video = null;
    this.station = null;
    this.state = 'idle';
    this.message = '';
  }

  destroy() {
    this.stop();
    this.onState = null;
  }
}
