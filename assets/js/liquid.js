/* Signal layer — a transmission marks itself on the atlas.

   One full-screen canvas above the map. When a station is tuned, a cut-paper
   flare leaves that point: a soft paper wash, three die-cut rings carrying an
   ink shadow and a paper highlight, a fan of survey ticks and a short core
   flash. The recurring "still on air" pulse is the quiet version: rings only,
   no ticks, no flash. Nothing is drawn while the flare dies out, so the paper
   map stays clean and the GPU goes idle. */

const VERT = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const FRAG = `
precision highp float;
varying vec2 v_uv;
uniform vec2 u_res;
uniform float u_time;
uniform vec4 u_rings[6];

const float PI = 3.14159265;
const float TAU = 6.28318531;

/* Groundwave inks: signal red, warm ember, paper ivory, cool rule shadow. */
const vec3 INK_ACCENT = vec3(0.690, 0.263, 0.114);
const vec3 INK_EMBER  = vec3(0.788, 0.396, 0.180);
const vec3 INK_PAPER  = vec3(0.957, 0.945, 0.906);
const vec3 INK_SHADOW = vec3(0.365, 0.318, 0.239);

void over(inout vec3 dst, inout float dstA, vec3 src, float srcA) {
  float a = clamp(srcA, 0.0, 1.0);
  dst = src * a + dst * (1.0 - a);
  dstA = a + dstA * (1.0 - a);
}

void main() {
  vec2 px = v_uv * u_res;
  float unit = u_res.y;
  float aa = 1.15 / unit;

  vec3 col = vec3(0.0);
  float alpha = 0.0;

  for (int i = 0; i < 6; i++) {
    vec4 rb = u_rings[i];
    if (abs(rb.w) <= 0.001) continue;

    float life = (u_time - rb.z) / 2.5;
    if (life < 0.0 || life > 1.0) continue;

    /* Sign of w carries the variant: negative = quiet "still on air" pulse. */
    float strength = abs(rb.w);
    float loud = step(0.0, rb.w);
    float age = clamp(life, 0.0, 1.0);
    float fade = pow(1.0 - age, 1.9);

    vec2 anchor = rb.xy * u_res;
    vec2 p = px - anchor;
    float d = length(p);

    /* The wavefront spends itself as it travels: fast out, slow settle. */
    float reach = 1.0 - pow(1.0 - age, 2.7);
    float radius = reach * unit * mix(0.20, 0.34, strength) + unit * 0.012;

    /* 1 — soft paper wash under the whole flare, gone by mid-life. */
    float washR = radius * 1.06;
    float wash = (1.0 - smoothstep(washR * 0.35, washR, d)) * fade * 0.085 * mix(0.45, 1.0, loud);
    over(col, alpha, INK_SHADOW, wash);

    /* 2 — die-cut ring: ink shadow first, paper body, warm leading edge. */
    float halfW = mix(0.0022, 0.00075, age) * unit * mix(0.75, 1.25, strength);
    float x = abs(d - radius);

    float shadowRing = 1.0 - smoothstep(halfW * 0.85, halfW * 2.1, abs(length(p - vec2(unit * 0.0035, -unit * 0.0035)) - radius));
    over(col, alpha, INK_SHADOW, shadowRing * fade * 0.32);

    float body = 1.0 - smoothstep(halfW - aa * 2.0, halfW + aa * 2.0, x);
    float heat = clamp(0.25 + 0.75 * (1.0 - age), 0.0, 1.0);
    over(col, alpha, mix(INK_EMBER, INK_ACCENT, heat), body * fade * mix(0.55, 0.95, loud));

    /* 3 — crisp ivory cut edge just outside the ring. */
    float lipW = max(aa * 1.4, unit * 0.0011);
    float lip = 1.0 - smoothstep(lipW, lipW + aa * 2.4, abs(d - radius - halfW * 0.95));
    over(col, alpha, INK_PAPER, lip * fade * 0.5 * mix(0.4, 1.0, loud));

    /* 4 — survey ticks fanning ahead of the front (select flare only). */
    if (loud > 0.5 && age < 0.5) {
      float ang = atan(p.y, p.x) / TAU + 0.5;
      float spin = ang * 16.0;
      float lane = fract(spin);
      float tickMask = 1.0 - smoothstep(0.055, 0.16, abs(lane - 0.5));
      float r0 = radius * 0.78;
      float r1 = radius * 1.05;
      float band = smoothstep(r0, r0 + unit * 0.004, d) * (1.0 - smoothstep(r1 - unit * 0.004, r1, d));
      float tickFade = (1.0 - smoothstep(0.12, 0.5, age));
      float ticks = tickMask * band * tickFade * strength;
      over(col, alpha, mix(INK_ACCENT, INK_EMBER, fract(spin * 0.37)), ticks * 0.72);
    }

    /* 5 — short core flash right on the transmitter. */
    if (loud > 0.5 && age < 0.42) {
      float coreR = unit * (0.010 + 0.020 * reach);
      float core = exp(-pow(d / max(coreR, 0.0001), 2.0)) * (1.0 - smoothstep(0.05, 0.42, age));
      over(col, alpha, INK_PAPER, core * 0.85);
      over(col, alpha, INK_ACCENT, core * 0.35);
    }
  }

  if (alpha < 0.004) discard;
  gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
}`;

function compile(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    console.warn('Signal shader error', gl.getShaderInfoLog(s));
    gl.deleteShader(s);
    return null;
  }
  return s;
}

const SLOTS = 6;
const LIFE = 2.5;

export class LiquidLayer {
  constructor(canvas) {
    this.canvas = canvas;
    this.reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.time = 0;
    this.raf = null;
    this.slot = 0;
    this.rings = [];
    for (let i = 0; i < SLOTS; i++) this.rings.push({ x: -1, y: -1, t: -99, s: 0 });

    const gl = canvas.getContext('webgl', {
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false
    });
    if (!gl) return;
    this.gl = gl;

    const vs = compile(gl, gl.VERTEX_SHADER, VERT);
    const fs = compile(gl, gl.FRAGMENT_SHADER, FRAG);
    if (!vs || !fs) { this.gl = null; return; }
    const p = gl.createProgram();
    gl.attachShader(p, vs);
    gl.attachShader(p, fs);
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      console.warn('Signal link error', gl.getProgramInfoLog(p));
      this.gl = null;
      return;
    }
    this.program = p;
    gl.useProgram(p);
    this.loc = {
      res: gl.getUniformLocation(p, 'u_res'),
      time: gl.getUniformLocation(p, 'u_time'),
      rings: gl.getUniformLocation(p, 'u_rings[0]')
    };
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
    const pos = gl.getAttribLocation(p, 'a_pos');
    gl.enableVertexAttribArray(pos);
    gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 0, 0);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);
    this.resize();
  }

  resize() {
    if (!this.gl) return;
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 1.6);
    const w = Math.max(2, Math.round(rect.width * dpr));
    const h = Math.max(2, Math.round(rect.height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.dpr = dpr;
  }

  /* where a lon/lat currently sits on the canvas, in normalised y-up space.
     Rings are anchored to the map, so they ride along when the camera moves. */
  setProjector(fn) {
    this.project = fn;
  }

  _at(lon, lat) {
    if (!this.project) return null;
    const p = this.project(lon, lat);
    if (!p) return null;
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return { x: (p.x - rect.left) / rect.width, y: 1 - (p.y - rect.top) / rect.height };
  }

  /* A tuned station lets out a cut-paper flare: a loud burst on selection,
     a quiet pair of rings for the "still on air" beat. */
  pulse(lon, lat, strength = 1, kind = 'select') {
    if (!this.gl || this.reduced) return;
    const n = this._at(lon, lat);
    if (!n) return;
    if (n.x < -0.15 || n.x > 1.15 || n.y < -0.15 || n.y > 1.15) return;

    const loud = kind === 'select';
    const spread = loud ? [0, 0.16, 0.32] : [0, 0.22];
    for (let i = 0; i < spread.length; i++) {
      const r = this.rings[this.slot];
      r.lon = lon;
      r.lat = lat;
      r.x = n.x;
      r.y = n.y;
      r.t = this.time + spread[i];
      /* Sign is the variant flag: negative means the quiet on-air ring. */
      r.s = (loud ? 1 : -1) * strength * (loud ? (0.98 - i * 0.2) : (0.62 - i * 0.16));
      this.slot = (this.slot + 1) % SLOTS;
    }
    this.kick();
  }

  kick() {
    if (this.raf || !this.gl || this.reduced) return;
    let last = performance.now();
    const loop = (now) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
      last = now;
      this.time += dt;
      this.draw();
      const alive = this.rings.some((r) => this.time - r.t < LIFE);
      if (!alive) {
        this.raf = null;
        this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null);
        this.gl.clearColor(0, 0, 0, 0);
        this.gl.clear(this.gl.COLOR_BUFFER_BIT);
        return;
      }
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  draw() {
    const gl = this.gl;
    if (!gl) return;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.program);
    gl.uniform2f(this.loc.res, this.canvas.width, this.canvas.height);
    gl.uniform1f(this.loc.time, this.time);

    const data = new Float32Array(SLOTS * 4);
    for (let i = 0; i < SLOTS; i++) {
      const r = this.rings[i];
      const live = this.time >= r.t && this.time - r.t < LIFE;
      if (live && r.lon != null) {
        const q = this._at(r.lon, r.lat);
        if (q) { r.x = q.x; r.y = q.y; }
      }
      data[i * 4] = r.x;
      data[i * 4 + 1] = r.y;
      data[i * 4 + 2] = r.t;
      data[i * 4 + 3] = live ? r.s : 0;
    }
    gl.uniform4fv(this.loc.rings, data);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  destroy() {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = null;
    this.gl = null;
  }
}
