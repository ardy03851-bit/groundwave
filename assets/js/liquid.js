/* Signal layer — a transmission marks itself on the atlas.

   One full-screen canvas above the map. When a station is tuned, a set of
   concentric rings leaves that point and dies out; nothing else is drawn,
   so the paper map stays clean. The rings are thin ink hairlines carrying a
   faint chromatic fringe, closer to a survey instrument than a glow effect. */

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

/* The house accent stays within the atlas's burnt-red ink palette. */
vec3 fringe(float t) {
  float variation = 0.5 + 0.5 * cos(6.28318 * t);
  return mix(vec3(0.69, 0.263, 0.114), vec3(0.78, 0.34, 0.18), variation * 0.12);
}

void main() {
  vec2 px = v_uv * u_res;
  vec3 acc = vec3(0.0);
  float a = 0.0;

  for (int i = 0; i < 6; i++) {
    vec4 rb = u_rings[i];
    if (rb.w <= 0.001) continue;

    float age = (u_time - rb.z) / 2.4;
    if (age < 0.0 || age > 1.0) continue;

    vec2 p = (px - rb.xy * u_res);
    float d = length(p);

    /* a wavefront slows as it spends itself */
    float reach = pow(age, 0.62);
    float radius = reach * u_res.y * 0.27;
    float width = 1.05 + age * 2.0;

    float core = exp(-pow((d - radius) / width, 2.0));
    float halo = exp(-pow((d - radius) / (width * 3.8), 2.0)) * 0.035;

    float t = atan(p.y, p.x) * 0.159 + age * 0.22 + float(i) * 0.11;
    vec3 col = fringe(t);

    float fade = pow(1.0 - age, 2.1) * rb.w;
    float amt = clamp((core * 1.15 + halo) * fade, 0.0, 1.0);

    acc = col * amt + acc * (1.0 - amt);
    a = amt + a * (1.0 - amt);
  }

  if (a < 0.004) discard;
  gl_FragColor = vec4(acc / max(a, 0.0001), a);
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

  /* a tuned station lets out a short cluster of rings */
  pulse(lon, lat, strength = 1) {
    if (!this.gl || this.reduced) return;
    const n = this._at(lon, lat);
    if (!n) return;
    if (n.x < -0.15 || n.x > 1.15 || n.y < -0.15 || n.y > 1.15) return;

    const spread = [0, 0.17, 0.34];
    for (let i = 0; i < spread.length; i++) {
      const r = this.rings[this.slot];
      r.lon = lon;
      r.lat = lat;
      r.x = n.x;
      r.y = n.y;
      r.t = this.time + spread[i];
      r.s = strength * (0.92 - i * 0.22);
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
