/* Connection quality — feeds the paper connection fire in the player bar.

   The fire has five states (offline / weak / fair / strong / peak). This keeps
   them honest: it reads what the browser actually knows about the link, what
   the station index really cost to download, and how the stream is behaving
   right now, then smooths the result so the flame does not flicker between
   states on every buffer blip.

   Nothing here renders anything. app.js reads `level()` and hands it to
   WebGLPaperConnectionFire. */

const MODES = ['offline', 'weak', 'fair', 'strong', 'peak'];
const MODE_LABEL = {
  offline: 'Offline',
  weak: 'Weak signal',
  fair: 'Fair signal',
  strong: 'Strong signal',
  peak: 'Peak signal'
};

/* Effective type → baseline level. Values are deliberately conservative:
   "4G" says nothing about throughput, so it only buys "strong" once the link
   has actually proved itself with a download or a clean stream. */
const EFFECTIVE_TYPE_LEVEL = {
  'slow-2g': 1,
  '2g': 1,
  '3g': 2,
  '4g': 3
};

const STALL_WINDOW = 24000;

export class ConnectionMonitor {
  constructor({ onChange } = {}) {
    this.onChange = typeof onChange === 'function' ? onChange : null;
    this.net = navigator.connection || navigator.mozConnection || navigator.webkitConnection || null;

    this.online = navigator.onLine !== false;
    this.effectiveType = (this.net && this.net.effectiveType) || '';
    this.downlink = this.net && typeof this.net.downlink === 'number' ? this.net.downlink : null;
    this.rtt = this.net && typeof this.net.rtt === 'number' ? this.net.rtt : null;

    /* Median of the observed download speeds, in KB/s. */
    this.samples = [];
    this.throughput = null;

    this.stream = 'idle';
    this.streamSince = 0;
    this.lastStallAt = 0;
    this.stalls = 0;

    this.level = 3;
    this.mode = 'strong';

    this._onOnline = () => { this.online = true; this.publish(true); };
    this._onOffline = () => { this.online = false; this.publish(true); };
    this._onNetChange = () => {
      this.effectiveType = (this.net && this.net.effectiveType) || '';
      this.downlink = this.net && typeof this.net.downlink === 'number' ? this.net.downlink : null;
      this.rtt = this.net && typeof this.net.rtt === 'number' ? this.net.rtt : null;
      this.publish(true);
    };

    window.addEventListener('online', this._onOnline);
    window.addEventListener('offline', this._onOffline);
    if (this.net && this.net.addEventListener) this.net.addEventListener('change', this._onNetChange);

    /* Stalls only matter for a while: let them age out even when nothing else
       is happening, so the fire recovers on its own. */
    this._decay = setInterval(() => this.publish(false), 8000);

    this.publish(true);
  }

  /* The station index download is the one real measurement we get for free. */
  sampleLoad(bytes, ms) {
    if (!bytes || !ms || ms < 20) return;
    const kbPerSecond = (bytes / 1024) / (ms / 1000);
    if (!Number.isFinite(kbPerSecond) || kbPerSecond <= 0) return;
    this.samples.push(kbPerSecond);
    if (this.samples.length > 5) this.samples.shift();
    const sorted = this.samples.slice().sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    this.throughput = sorted.length % 2
      ? sorted[mid]
      : (sorted[mid - 1] + sorted[mid]) / 2;
    this.publish(true);
  }

  /* Player status changes: buffering counts as a stall once it lingers. */
  noteStream(status) {
    this.stream = status || 'idle';
    this.streamSince = performance.now();
    if (status === 'loading') {
      this._loadingAt = performance.now();
    } else if (status === 'playing') {
      const waited = this._loadingAt ? performance.now() - this._loadingAt : 0;
      if (waited > 3200) {
        this.stalls += 1;
        this.lastStallAt = performance.now();
      }
      this._loadingAt = 0;
    }
    this.publish(true);
  }

  _computeLevel() {
    if (!this.online) return 0;
    if (this.stream === 'error') return 0;

    let level;
    if (this.throughput != null) {
      const kb = this.throughput;
      if (kb >= 1400) level = 4;
      else if (kb >= 420) level = 3;
      else if (kb >= 120) level = 2;
      else level = 1;
    } else if (this.effectiveType && EFFECTIVE_TYPE_LEVEL[this.effectiveType] != null) {
      level = EFFECTIVE_TYPE_LEVEL[this.effectiveType];
    } else if (this.downlink != null) {
      if (this.downlink >= 8) level = 3;
      else if (this.downlink >= 2) level = 2;
      else level = 1;
    } else {
      level = 3;
    }

    /* A high round-trip time costs a bar: the flame should look hesitant on a
       link that is wide but laggy. */
    if (this.rtt != null && this.rtt > 400 && level > 1) level -= 1;

    /* Recent buffering is the most honest local signal we have. */
    if (this.lastStallAt && performance.now() - this.lastStallAt < STALL_WINDOW) {
      level = Math.max(1, level - 1);
    }
    return Math.max(0, Math.min(4, level));
  }

  publish(force = false) {
    if (this.lastStallAt && performance.now() - this.lastStallAt > STALL_WINDOW) this.lastStallAt = 0;
    const next = this._computeLevel();
    if (!force && next === this.level) return;
    this.level = next;
    this.mode = MODES[next];
    if (this.onChange) this.onChange(this.mode, next, MODE_LABEL[this.mode]);
  }

  get label() { return MODE_LABEL[this.mode]; }

  destroy() {
    window.removeEventListener('online', this._onOnline);
    window.removeEventListener('offline', this._onOffline);
    if (this.net && this.net.removeEventListener) this.net.removeEventListener('change', this._onNetChange);
    clearInterval(this._decay);
    this.onChange = null;
  }
}
