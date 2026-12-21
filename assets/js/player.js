/* Audio player: one <audio> element, polite state reporting, stream failover */

const ERROR_TEXT = {
  1: 'Playback was interrupted',
  2: 'Network error — stream may be down',
  3: 'This stream could not be decoded',
  4: 'This stream format is not supported'
};

export class RadioPlayer {
  constructor({ onChange }) {
    this.onChange = onChange;
    this.station = null;
    this.status = 'idle';
    this.token = 0;
    this.timer = null;
    this.muted = false;
    this.attempt = 0;
    this._volume = 0.8;

    const audio = new Audio();
    audio.preload = 'none';
    audio.setAttribute('playsinline', '');
    this.audio = audio;

    audio.addEventListener('playing', () => {
      if (this._stale()) return;
      this._clearTimer();
      this._set('playing');
    });
    audio.addEventListener('waiting', () => {
      if (this._stale() || this.status !== 'playing') return;
      this._set('loading');
    });
    audio.addEventListener('pause', () => {
      if (this._stale()) return;
      if (this.status === 'playing' || this.status === 'loading') this._set('paused');
    });
    audio.addEventListener('error', () => {
      if (this._stale()) return;
      const code = this.audio.error ? this.audio.error.code : 0;
      this._fail(ERROR_TEXT[code] || 'Signal lost — the stream did not respond');
    });
    audio.addEventListener('stalled', () => {
      if (this._stale() || this.status !== 'loading') return;
      this._fail('Signal lost — the stream timed out');
    });

    this._syncMediaSession();
  }

  _stale() {
    return false;
  }

  _set(status, detail) {
    this.status = status;
    if (this.onChange) this.onChange({ status, station: this.station, detail });
  }

  _fail(message) {
    this._clearTimer();
    /* a good number of streams drop the first handshake and answer on the
       second, so try once more before calling the signal lost */
    if (this.attempt < 1 && this.station) {
      this.attempt++;
      const token = this.token;
      const retry = () => {
        if (token !== this.token) return;
        try {
          this.audio.load();
        } catch (err) { /* ignore */ }
        this._set('loading');
        this._start();
        this._startTimer();
      };
      setTimeout(retry, 900);
      return;
    }
    this._set('error', message);
  }

  _clearTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  _startTimer() {
    this._clearTimer();
    const token = this.token;
    this.timer = setTimeout(() => {
      if (token !== this.token) return;
      if (this.status === 'loading') {
        this._fail('No response from this stream — try another station');
      }
    }, this.attempt > 0 ? 9000 : 11000);
  }

  get volume() {
    return this._volume;
  }

  setVolume(v) {
    this._volume = Math.max(0, Math.min(1, v));
    this.audio.volume = this._volume;
    if (this._volume > 0 && this.muted) this.muted = false;
    this.audio.muted = this.muted;
  }

  setMuted(muted) {
    this.muted = muted;
    this.audio.muted = muted;
  }

  load(station, autoplay = true) {
    if (!station) return;
    this.token++;
    this.attempt = 0;
    this._clearTimer();
    this.station = station;
    this.audio.pause();
    this.audio.src = station.url;
    this._syncMediaSession();
    if (autoplay) {
      this.audio.load();
      this._set('loading');
      this._start();
      this._startTimer();
    } else {
      /* selected from a deep link or a paused browse: stay quiet, and do not
         run the failover clock against a stream nobody asked to hear yet */
      this._set('paused');
    }
  }

  _start() {
    const p = this.audio.play();
    if (p && typeof p.catch === 'function') {
      p.catch((err) => {
        if (this._stale()) return;
        if (err && err.name === 'NotAllowedError') {
          this._clearTimer();
          this._set('paused', 'Tap play to start listening');
        } else if (err && err.name === 'AbortError') {
          /* superseded by a newer load */
        } else {
          this._fail('This stream could not be started');
        }
      });
    }
  }

  resume() {
    if (!this.station) return;
    if (this.status === 'error') {
      this.attempt = 0;
      this.load(this.station, true);
      return;
    }
    this._set('loading');
    this._start();
    this._startTimer();
  }

  pause() {
    this.audio.pause();
    this._clearTimer();
    this._set('paused');
  }

  toggle() {
    if (!this.station) return;
    if (this.status === 'playing' || this.status === 'loading') this.pause();
    else this.resume();
  }

  stop() {
    this.token++;
    this._clearTimer();
    this.audio.pause();
    this.audio.removeAttribute('src');
    this.station = null;
    this._set('idle');
  }

  get isPlaying() {
    return this.status === 'playing' || this.status === 'loading';
  }

  _syncMediaSession() {
    if (!('mediaSession' in navigator)) return;
    try {
      const st = this.station;
      navigator.mediaSession.metadata = st
        ? new MediaMetadata({
            title: st.name,
            artist: st.country,
            album: 'Groundwave — Live Radio Atlas',
            artwork: []
          })
        : null;
      navigator.mediaSession.setActionHandler('play', () => this.resume());
      navigator.mediaSession.setActionHandler('pause', () => this.pause());
    } catch (err) {
      /* media session unsupported */
    }
  }
}
