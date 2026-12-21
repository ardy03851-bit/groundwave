/* Groundwave — field fire — the prompt bar's letter-emergence flame,
   retinted to the atlas palette and wrapped around every real text field.

   The original module owns its own typography: it draws a dark card, a caret,
   a send button and the glyphs themselves. A text field on this site already
   has its own paper, its own ink and its own browser caret, and repainting any
   of that would be worse, not better. So this takes the vocabulary that made
   the effect — a flame tongue lifting out of the bottom edge as each letter
   lands, faceted embers drifting off it, a travelling filament along the rim,
   a lip ripple on the keystroke — and keeps it to the frame of the field.

   One canvas serves every field on the page: it follows the focused input, so
   there is a single GL context, no per-field cost, and dynamic fields (the
   customise page builds its own) are covered without re-mounting. Frames are
   only drawn while a field is in use; calm mode draws one still.

   Usage:
     const fields = new WebGLPaperFieldFire();
     fields.setPaused(true);   // calm
     fields.destroy();
*/

(function () {
const VERTEX_SHADER_SOURCE = 'attribute vec2 a_pos;\nvoid main() { gl_Position = vec4(a_pos, 0.0, 1.0); }\n';

const FRAGMENT_SHADER_SOURCE = `#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

uniform vec2  u_res;      // Drawing buffer in px
uniform vec4  u_field;    // Field rect in px: x, y (from top), w, h
uniform float u_time;     // Seconds
uniform float u_focus;    // 0..1 damped focus
uniform float u_energy;   // 0..1 keystroke heat, decays
uniform float u_caret;    // Caret x in px, page space
uniform float u_hasText;  // 0..1
uniform float u_radius;   // Corner radius in px

// Per-keystroke slots: (x px page space, age 0..1, seed, direction)
uniform vec4 u_s0;
uniform vec4 u_s1;
uniform vec4 u_s2;
uniform vec4 u_s3;
uniform vec4 u_s4;
uniform vec4 u_s5;

// Groundwave paper palette, in GLSL space
const vec3 COL_INK      = vec3(0.110, 0.102, 0.086);
const vec3 COL_CORAL_DP = vec3(0.400, 0.140, 0.060);
const vec3 COL_CORAL    = vec3(0.690, 0.263, 0.114);
const vec3 COL_TANG     = vec3(0.788, 0.396, 0.180);
const vec3 COL_SAND     = vec3(0.847, 0.706, 0.537);
const vec3 COL_CREAM    = vec3(0.957, 0.945, 0.906);

float aa(float d, float px) { return 1.0 - smoothstep(-px * 0.9, px * 0.9, d); }

vec4 over(vec4 dst, vec3 rgb, float a) {
    float ca = clamp(a, 0.0, 1.0);
    return vec4(dst.rgb * (1.0 - ca) + rgb * ca, dst.a * (1.0 - ca) + ca);
}

float sdRoundBox(vec2 p, vec2 b, float r) {
    vec2 q = abs(p) - b + vec2(r);
    return length(max(q, vec2(0.0))) + min(max(q.x, q.y), 0.0) - r;
}

// Cut-paper flame tongue, exactly as the prompt bar sculpts it: a leaning
// blade with a rounded belly that tapers to a thread.
float sdFlame(vec2 p, float h, float w, float lean, float phase) {
    float t = clamp(p.y / max(h, 0.001), 0.0, 1.0);
    float spine = sin(t * 4.71239 + phase) * lean * t * t + lean * 0.35 * t;
    float dx = p.x - spine;
    float env = pow(max(sin(t * 3.14159265), 0.0001), 0.72) * mix(1.08, 0.16, t);
    float belly = env * w;
    if (p.y < 0.0) return length(vec2(dx, p.y * 1.45)) - w * 0.28;
    if (p.y > h) return length(vec2(dx, p.y - h));
    return abs(dx) - belly;
}

float sdDiamond(vec2 p, float r, float stretch) {
    vec2 q = vec2(p.x, p.y / max(stretch, 0.4));
    return (abs(q.x) + abs(q.y)) * 0.7071 - r;
}

float rectPerimT(vec2 p, vec2 b) {
    float W = 2.0 * b.x;
    float H = 2.0 * b.y;
    float P = max(2.0 * (W + H), 0.001);
    vec2 n = p / max(b, vec2(0.001));
    float dist;
    if (abs(n.y) >= abs(n.x)) dist = n.y >= 0.0 ? (p.x + b.x) : (W + H + (b.x - p.x));
    else dist = n.x >= 0.0 ? (W + (b.y - p.y)) : (2.0 * W + H + (p.y + b.y));
    return dist / P;
}

float circDist(float a, float b) { return abs(fract(a - b + 0.5) - 0.5); }

// One keystroke: a flame lifting out of the floor, embers off its tip, and a
// ripple travelling along the bottom hairline.
void evalSlot(vec4 slot, vec2 lp, float halfH, float px, inout vec4 col) {
    if (slot.w == 0.0) return;
    float age = slot.z;
    if (age >= 1.0) return;

    float sx = (slot.x - u_field.x) / halfH - (u_field.z / halfH) * 0.5;
    float life = 1.0 - age;
    float sway = sin(age * 9.0 + slot.y * 6.283) * 0.05;

    // Rise from a little under the floor so the blade grows out of the edge.
    float baseY = -0.86;
    float h = mix(0.16, 0.92, pow(min(age / 0.42, 1.0), 0.7)) * (1.0 - smoothstep(0.55, 1.0, age));
    if (h > 0.01) {
        float w = (0.085 + 0.055 * life) * life + 0.012;
        vec2 fp = vec2(lp.x - sx - sway, lp.y - baseY);
        float dB = sdFlame(fp, h, w * 1.15, 0.10 * slot.w, age * 7.0 + slot.y * 11.0);
        float dM = sdFlame(fp - vec2(0.006 * slot.w, 0.02), h * 0.82, w * 0.72, -0.06 * slot.w, age * 8.5 + 2.1);
        float dC = sdFlame(fp - vec2(0.0, 0.035), h * 0.5, w * 0.4, 0.03 * slot.w, age * 10.0 + 4.2);
        col = over(col, COL_CORAL_DP, aa(dB, px * 1.4) * 0.30 * life);
        col = over(col, mix(COL_CORAL, COL_TANG, smoothstep(baseY, baseY + h, lp.y)), aa(dM, px) * 0.46 * life);
        col = over(col, mix(COL_SAND, COL_CREAM, 0.35), aa(dC, px) * 0.40 * life);
    }

    // Two faceted embers tumbling off the tip.
    for (int k = 0; k < 2; k++) {
        float fk = float(k);
        float lift = mix(0.1, 1.25, age) + fk * 0.22;
        float drift = sin(age * 5.0 + fk * 2.4 + slot.y * 9.0) * 0.10;
        vec2 ep = lp - vec2(sx + drift + fk * 0.05 * slot.w, baseY + lift);
        if (dot(ep, ep) < 0.045) {
            float dE = sdDiamond(ep, 0.028 * (0.4 + 0.6 * life), 1.6);
            col = over(col, mix(COL_SAND, COL_CREAM, 0.45), aa(dE, px * 1.2) * life * (1.0 - fk * 0.25));
        }
    }

    // The floor itself warms and rebounds under the stroke.
    float band = exp(-pow(lp.y / 0.16, 2.0)) * exp(-pow((lp.x - sx) / 0.42, 2.0));
    col = over(col, mix(COL_CORAL, COL_TANG, 0.4), band * 0.22 * life);
}

void main() {
    vec2 resSafe = max(u_res, vec2(1.0));
    // The field's half-height is the unit: shader space is 1.0 per half-height,
    // so the same flame fits an 18px chip field and a 40px search bar.
    float halfH = max(u_field.w * 0.5, 1.0);

    vec2 frag = vec2(gl_FragCoord.x, resSafe.y - gl_FragCoord.y); // top-left origin
    vec2 local = (frag - (u_field.xy + 0.5 * u_field.zw)) / halfH;
    float aspect = u_field.z / max(u_field.w, 1.0);
    float px = 1.0 / halfH;
    float rad = clamp(u_radius / halfH, 0.0, 0.9);

    // Generous cull: flames and embers live above the field, so allow a band.
    if (abs(local.x) > aspect + 0.6 || local.y < -1.35 || local.y > 1.9) {
        gl_FragColor = vec4(0.0);
        return;
    }

    vec4 col = vec4(0.0);
    float dBox = sdRoundBox(local, vec2(aspect, 1.0), rad);

    // ---- 1. Warm wash behind the writing, only while in use ----
    float wash = exp(-pow((local.y + 0.35) / 0.75, 2.0)) * u_focus;
    col = over(col, mix(COL_SAND, COL_CORAL, 0.35), wash * 0.10 * (0.5 + 0.5 * u_energy));

    // ---- 2. Keystroke flames (clipped to the field, licks above the rim) ----
    vec4 inner = vec4(0.0);
    evalSlot(u_s0, local, halfH, px, inner);
    evalSlot(u_s1, local, halfH, px, inner);
    evalSlot(u_s2, local, halfH, px, inner);
    evalSlot(u_s3, local, halfH, px, inner);
    evalSlot(u_s4, local, halfH, px, inner);
    evalSlot(u_s5, local, halfH, px, inner);
    // Keep the blades inside the paper, but let their tips break the top edge.
    float clipField = 1.0 - smoothstep(0.0, 0.28, dBox);
    col = over(col, inner.rgb, inner.a * clipField);

    // ---- 3. Travelling filament along the rim ----
    float dRim = abs(dBox + 0.022) - 0.022;
    float rimMask = aa(dRim, px * 1.3);
    float perim = rectPerimT(local, vec2(aspect, 1.0));
    float head = fract(u_time * 0.16);
    float travel = exp(-pow(circDist(perim, head) / 0.075, 2.0));
    float active = clamp(u_focus + u_energy * 0.8, 0.0, 1.0);
    vec3 rimCol = mix(mix(COL_INK, COL_SAND, 0.35), mix(COL_CORAL, COL_SAND, travel * 0.7), active * (0.35 + 0.65 * travel));
    col = over(col, rimCol, rimMask * mix(0.10, 0.72, active));

    // ---- 4. Caret ember: a warm point at the insertion mark ----
    if (u_focus > 0.02) {
        float cx = (u_caret - u_field.x) / halfH - aspect;
        float cxD = clamp(cx, -aspect + 0.05, aspect - 0.05);
        float glow = exp(-pow(length((local - vec2(cxD, -0.05)) / vec2(0.30, 0.55)), 2.0));
        col = over(col, mix(COL_CORAL, COL_SAND, 0.5), glow * 0.16 * u_focus * (1.0 - u_hasText * 0.35));
    }

    // Multiply blending is applied by the page; a clean premultiplied result is
    // what the composite expects.
    gl_FragColor = vec4(col.rgb, clamp(col.a, 0.0, 0.85));
}
`;

const FIELDS = 'input:not([type="range"]):not([type="checkbox"]):not([type="radio"]):not([type="color"]):not([type="file"]):not([type="submit"]):not([type="button"]),textarea';
const SLOTS = 6;

function shader(gl, type, source) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, source);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    gl.deleteShader(sh);
    return null;
  }
  return sh;
}

class FieldFire {
  constructor(options = {}) {
    this.options = options;
    this.enabled = true;
    this.paused = false;
    this.root = options.root || document.body;
    this.canvas = null;
    this.gl = null;
    this.ctx2d = null;
    this.fields = [];
    this.state = { focus: 0, energy: 0, caret: 0, hasText: 0, time: 0 };
    this.slots = [];
    for (let i = 0; i < SLOTS; i++) this.slots.push([0, 0, 0, 0]);
    this.slotCursor = 0;
    this.t0 = performance.now();
    this.frame = 0;
    this.destroyed = false;
    this._loop = this._loop.bind(this);
    this._onFocusIn = this._onFocusIn.bind(this);
    this._onFocusOut = this._onFocusOut.bind(this);
    this._onInput = this._onInput.bind(this);
    this._onMove = this._onMove.bind(this);

    if (typeof document === 'undefined' || !document.createElement) return;
    if (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches && options.ignoreReduced !== true) {
      this.paused = true;
    }
    if (!this._mount()) return;

    document.addEventListener('focusin', this._onFocusIn, true);
    document.addEventListener('focusout', this._onFocusOut, true);
    document.addEventListener('input', this._onInput, true);
    window.addEventListener('scroll', this._onMove, { passive: true, capture: true });
    window.addEventListener('resize', this._onMove, { passive: true });
  }

  get ready() {
    return !!(this.canvas && (this.gl || this.ctx2d));
  }

  _mount() {
    if (!document.body) return false;
    const canvas = document.createElement('canvas');
    canvas.className = 'fieldfire';
    canvas.setAttribute('aria-hidden', 'true');
    Object.assign(canvas.style, {
      position: 'fixed',
      left: '0',
      top: '0',
      width: '100%',
      height: '100%',
      pointerEvents: 'none',
      zIndex: '44',
      mixBlendMode: 'multiply',
      opacity: '0',
      transition: 'opacity 180ms ease',
      contain: 'strict'
    });
    this.canvas = canvas;
    this.root.appendChild(canvas);

    const attrs = { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false };
    const gl = canvas.getContext('webgl', attrs) || canvas.getContext('experimental-webgl', attrs);
    if (gl) {
      const vs = shader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SOURCE);
      const fs = vs ? shader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SOURCE) : null;
      if (vs && fs) {
        const program = gl.createProgram();
        gl.attachShader(program, vs);
        gl.attachShader(program, fs);
        gl.linkProgram(program);
        if (gl.getProgramParameter(program, gl.LINK_STATUS)) {
          const buffer = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
          gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
          gl.useProgram(program);
          const loc = gl.getAttribLocation(program, 'a_pos');
          gl.enableVertexAttribArray(loc);
          gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
          gl.enable(gl.BLEND);
          gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
          gl.clearColor(0, 0, 0, 0);
          this.gl = gl;
          this.program = program;
          this.uniforms = {};
          ['u_res', 'u_field', 'u_time', 'u_focus', 'u_energy', 'u_caret', 'u_hasText', 'u_radius',
            'u_s0', 'u_s1', 'u_s2', 'u_s3', 'u_s4', 'u_s5'].forEach((name) => {
            this.uniforms[name] = gl.getUniformLocation(program, name);
          });
        }
      }
    }
    if (!this.gl) {
      this.ctx2d = canvas.getContext('2d');
      if (!this.ctx2d) {
        canvas.remove();
        this.canvas = null;
        return false;
      }
    }
    this._resize();
    return true;
  }

  _resize() {
    if (!this.canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.dpr = dpr;
    this.w = window.innerWidth || 1;
    this.h = window.innerHeight || 1;
    this.canvas.width = Math.max(1, Math.round(this.w * dpr));
    this.canvas.height = Math.max(1, Math.round(this.h * dpr));
    if (this.gl) this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    if (this.ctx2d) this.ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
    this._measure();
    this._draw();
  }

  _isField(el) {
    if (!el || !el.matches) return false;
    if (!el.matches(FIELDS)) return false;
    if (el.disabled || el.readOnly) return false;
    const hidden = el.type === 'hidden';
    return !hidden;
  }

  _onFocusIn(event) {
    if (!this.enabled || !this._isField(event.target)) return;
    this.field = event.target;
    this.state.focus = Math.min(1, this.state.focus + 0.001);
    this._measure();
    this._wake();
    if (this.canvas) this.canvas.style.opacity = '1';
  }

  _onFocusOut(event) {
    if (!this.enabled || event.target !== this.field) return;
    /* Focus may have moved to another field in the same tick. */
    window.setTimeout(() => {
      if (this.destroyed) return;
      const active = document.activeElement;
      if (this._isField(active)) {
        this.field = active;
        this._measure();
        this._wake();
        return;
      }
      this._measure();
      this._wake();
    }, 0);
  }

  _onInput(event) {
    if (!this.enabled || !this._isField(event.target)) return;
    this.field = event.target;
    this._measure();
    this._spark(event.target);
    this.state.energy = 1;
    this._wake();
  }

  _onMove() {
    if (!this.field) return;
    this._measure();
    if (this.paused) this._draw();
  }

  _measure() {
    const field = this.field;
    if (!field || !field.isConnected) {
      if (this.canvas) this.canvas.style.opacity = this.state.focus > 0.02 ? '1' : '0';
      return;
    }
    const r = field.getBoundingClientRect();
    this.rect = { x: r.left, y: r.top, w: r.width, h: r.height };
    const cs = window.getComputedStyle ? window.getComputedStyle(field) : null;
    this.radius = cs ? parseFloat(cs.borderTopLeftRadius) || 0 : 0;
    this.state.caret = this._caretX(field, r, cs);
  }

  /* Where the browser would draw the caret: measured with the field's own font
     in a mirror span, so it matches real text rather than an estimate. */
  _caretX(field, rect, cs) {
    if (!rect) return 0;
    try {
      const index = typeof field.selectionStart === 'number' ? field.selectionStart : (field.value || '').length;
      const text = (field.value || '').slice(0, index);
      const span = this._mirror || (this._mirror = document.createElement('span'));
      if (!span.isConnected) {
        Object.assign(span.style, { position: 'absolute', visibility: 'hidden', whiteSpace: 'pre', left: '-9999px', top: '0' });
        document.body.appendChild(span);
      }
      const font = cs ? `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}` : '';
      if (font) span.style.font = font;
      span.textContent = text || '';
      const padLeft = cs ? parseFloat(cs.paddingLeft) || 0 : 0;
      const scroll = field.scrollLeft || 0;
      const x = rect.left + padLeft + span.getBoundingClientRect().width - scroll;
      return Math.max(rect.left + 2, Math.min(rect.right - 2, x));
    } catch (err) {
      return rect.left;
    }
  }

  _spark(field) {
    const rect = this.rect;
    if (!rect) return;
    const slot = this.slots[this.slotCursor % SLOTS];
    this.slotCursor += 1;
    slot[0] = this.state.caret;
    slot[1] = Math.random() * 6.283;
    slot[2] = 0;
    slot[3] = Math.random() < 0.5 ? -1 : 1;
  }

  _wake() {
    if (this.paused) {
      this._draw(1);
      return;
    }
    if (this.frame) return;
    this.frame = window.requestAnimationFrame(this._loop);
  }

  _active() {
    const focused = this.field && document.activeElement === this.field;
    return focused || this.state.focus > 0.01 || this.state.energy > 0.01 || this.slots.some((s) => s[3] !== 0 && s[2] < 1);
  }

  _loop(now) {
    this.frame = 0;
    if (this.destroyed) return;
    const dt = Math.min(64, now - this.lastT || 16) / 1000;
    this.lastT = now;
    this.state.time += dt;

    const focused = !!(this.field && document.activeElement === this.field);
    const target = focused ? 1 : 0;
    this.state.focus += (target - this.state.focus) * Math.min(1, dt * 7);
    this.state.energy = Math.max(0, this.state.energy - dt * 1.5);
    for (const slot of this.slots) {
      if (slot[3] !== 0 && slot[2] < 1) slot[2] = Math.min(1, slot[2] + dt / 0.85);
    }
    this.state.hasText = this.field && (this.field.value || '').length ? 1 : 0;
    if (focused) this._measure();

    this._draw();

    if (this._active()) {
      this.frame = window.requestAnimationFrame(this._loop);
    } else {
      for (const slot of this.slots) { slot[2] = 0; slot[3] = 0; }
      if (this.canvas) this.canvas.style.opacity = '0';
      if (this.ctx2d) this.ctx2d.clearRect(0, 0, this.w, this.h);
      if (this.gl) this.gl.clear(this.gl.COLOR_BUFFER_BIT);
    }
  }

  _draw(forced) {
    if (!this.canvas || !this.rect) return;
    if (this.state.focus < 0.01 && this.state.energy < 0.01 && !this.slots.some((s) => s[3] !== 0 && s[2] < 1)) {
      return;
    }
    if (this.canvas.style.opacity === '0') this.canvas.style.opacity = '1';
    if (this.gl) this._drawGL(forced);
    else if (this.ctx2d) this._draw2D();
  }

  _drawGL() {
    const gl = this.gl;
    const u = this.uniforms;
    const r = this.rect;
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform2f(u.u_res, this.canvas.width, this.canvas.height);
    gl.uniform4f(u.u_field, r.x * this.dpr, r.y * this.dpr, r.w * this.dpr, r.h * this.dpr);
    gl.uniform1f(u.u_time, this.state.time);
    gl.uniform1f(u.u_focus, this.state.focus);
    gl.uniform1f(u.u_energy, this.state.energy);
    gl.uniform1f(u.u_caret, this.state.caret * this.dpr);
    gl.uniform1f(u.u_hasText, this.state.hasText);
    gl.uniform1f(u.u_radius, (this.radius || 0) * this.dpr);
    for (let i = 0; i < SLOTS; i++) {
      const s = this.slots[i];
      const loc = u['u_s' + i];
      if (!loc) continue;
      gl.uniform4f(loc, s[0] * this.dpr, s[1], s[3] === 0 ? 1 : s[2], s[3]);
    }
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  /* Canvas 2D fallback: the same three marks, drawn as paths. */
  _draw2D() {
    const ctx = this.ctx2d;
    const r = this.rect;
    const t = this.state.time || 0;
    const focus = this.state.focus;
    const energy = this.state.energy;
    ctx.clearRect(0, 0, this.w, this.h);
    if (!r || r.w <= 1) return;
    ctx.save();
    ctx.beginPath();
    const rad = Math.min(this.radius || 0, r.h * 0.5);
    if (ctx.roundRect) ctx.roundRect(r.x, r.y, r.w, r.h, rad);
    else ctx.rect(r.x, r.y, r.w, r.h);
    ctx.clip();
    ctx.globalCompositeOperation = 'source-over';

    // wash
    const wash = ctx.createLinearGradient(0, r.y, 0, r.y + r.h);
    wash.addColorStop(0, `rgba(216, 180, 137, 0)`);
    wash.addColorStop(0.55, `rgba(201, 101, 58, ${0.10 * focus})`);
    wash.addColorStop(1, `rgba(176, 67, 29, ${0.16 * focus})`);
    ctx.fillStyle = wash;
    ctx.fillRect(r.x, r.y, r.w, r.h);

    // keystroke flames
    for (const s of this.slots) {
      if (s[3] === 0 || s[2] >= 1) continue;
      const age = s[2];
      const life = 1 - age;
      const x = s[0];
      const base = r.y + r.h - 2;
      const h = r.h * 0.85 * Math.min(1, (age / 0.42) ** 0.7) * (1 - Math.max(0, (age - 0.55) / 0.45));
      if (h <= 0.5) continue;
      const sway = Math.sin(age * 9 + s[1]) * r.h * 0.05;
      ctx.beginPath();
      ctx.moveTo(x - r.h * 0.16, base);
      ctx.quadraticCurveTo(x - r.h * 0.11 + sway, base - h * 0.6, x + sway * 1.6, base - h);
      ctx.quadraticCurveTo(x + r.h * 0.11 + sway, base - h * 0.6, x + r.h * 0.16, base);
      ctx.closePath();
      const g = ctx.createLinearGradient(0, base, 0, base - h);
      g.addColorStop(0, `rgba(176, 67, 29, ${0.42 * life})`);
      g.addColorStop(0.6, `rgba(201, 101, 58, ${0.34 * life})`);
      g.addColorStop(1, `rgba(216, 180, 137, ${0.10 * life})`);
      ctx.fillStyle = g;
      ctx.fill();
    }
    ctx.restore();
  }

  setEnabled(on) {
    this.enabled = !!on;
    if (!this.enabled && this.canvas) {
      this.canvas.style.opacity = '0';
      if (this.frame) window.cancelAnimationFrame(this.frame);
      this.frame = 0;
    }
  }

  setPaused(paused) {
    this.paused = !!paused;
    if (this.paused) {
      if (this.frame) window.cancelAnimationFrame(this.frame);
      this.frame = 0;
      this._draw(1);
    }
  }

  destroy() {
    this.destroyed = true;
    if (this.frame) window.cancelAnimationFrame(this.frame);
    this.frame = 0;
    document.removeEventListener('focusin', this._onFocusIn, true);
    document.removeEventListener('focusout', this._onFocusOut, true);
    document.removeEventListener('input', this._onInput, true);
    window.removeEventListener('scroll', this._onMove, { capture: true });
    window.removeEventListener('resize', this._onMove);
    if (this._mirror && this._mirror.parentNode) this._mirror.parentNode.removeChild(this._mirror);
    if (this.canvas && this.canvas.parentNode) this.canvas.parentNode.removeChild(this.canvas);
    this.canvas = null;
    this.gl = null;
    this.ctx2d = null;
    this.field = null;
  }
}

if (typeof window !== 'undefined') window.WebGLPaperFieldFire = FieldFire;
})();
