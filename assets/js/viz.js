/* On-air mark: a clean, matte ink-and-paper radio stamp rendered in WebGL.
   Its restrained signal cadence only animates while the receiver is active. */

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
uniform float u_time;
uniform float u_level;
uniform float u_active;
uniform float u_aspect;

void main() {
  vec2 p = (v_uv - 0.5) * 2.0;
  p.x *= u_aspect;
  float r = length(p);
  float inside = 1.0 - smoothstep(0.88, 0.91, r);
  float edge = 1.0 - smoothstep(0.02, 0.055, abs(r - 0.85));

  // A small ink-and-paper radio stamp: clean geometry, no grain or glow.
  vec3 ink = vec3(0.105, 0.098, 0.083);
  vec3 paper = vec3(0.925, 0.902, 0.842);
  vec3 signal = vec3(0.690, 0.263, 0.114);
  vec3 col = ink * inside + paper * edge * 0.78;

  vec2 origin = vec2(0.0, -0.20);
  float d = length(p - origin);
  float upper = smoothstep(-0.025, 0.025, p.y - origin.y);
  float arcs = 0.0;
  arcs = max(arcs, (1.0 - smoothstep(0.026, 0.052, abs(d - 0.24))) * upper);
  arcs = max(arcs, (1.0 - smoothstep(0.026, 0.052, abs(d - 0.43))) * upper);
  arcs = max(arcs, (1.0 - smoothstep(0.026, 0.052, abs(d - 0.62))) * upper);
  float cadence = mix(0.86, 0.98, 0.5 + 0.5 * sin(u_time * 2.1)) * (0.92 + u_level * 0.08);
  cadence = mix(1.0, cadence, u_active);
  col = mix(col, paper, arcs * cadence * inside);

  float core = 1.0 - smoothstep(0.055, 0.078, d);
  col = mix(col, signal, core * inside);

  float alpha = inside;
  if (alpha < 0.004) discard;
  gl_FragColor = vec4(col, alpha);
}`;

function compile(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    console.warn('Droplet shader error', gl.getShaderInfoLog(s));
    gl.deleteShader(s);
    return null;
  }
  return s;
}

export class SignalViz {
  constructor(canvas) {
    this.canvas = canvas;
    this.level = 0;
    this.target = 0;
    this.active = false;
    this.time = 0;
    this.raf = null;
    this.reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.gl = canvas.getContext('webgl', { alpha: true, antialias: false, premultipliedAlpha: false });
    if (!this.gl) return;
    const gl = this.gl;
    const vs = compile(gl, gl.VERTEX_SHADER, VERT);
    const fs = compile(gl, gl.FRAGMENT_SHADER, FRAG);
    if (!vs || !fs) { this.gl = null; return; }
    const p = gl.createProgram();
    gl.attachShader(p, vs);
    gl.attachShader(p, fs);
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      console.warn('Droplet link error', gl.getProgramInfoLog(p));
      this.gl = null;
      return;
    }
    this.program = p;
    gl.useProgram(p);
    this.loc = {
      time: gl.getUniformLocation(p, 'u_time'),
      level: gl.getUniformLocation(p, 'u_level'),
      active: gl.getUniformLocation(p, 'u_active'),
      aspect: gl.getUniformLocation(p, 'u_aspect')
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
    this.aspect = 1;
    this.resize();
    this.draw();
    if (this.reduced) return;
  }

  resize() {
    if (!this.gl) return;
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.aspect = w / h;
  }

  setActive(active) {
    this.active = active;
    if (!active) this.target = 0;
    if (!this.reduced && (active || this.level > 0.01) && !this.raf) this.start();
    if (!active && this.level <= 0.01) this.stop();
    this.draw();
  }

  setLevel(level) {
    this.target = Math.max(0, Math.min(1, level));
  }

  start() {
    if (this.raf || !this.gl || this.reduced) return;
    let last = performance.now();
    const tick = (now) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
      last = now;
      this.time += dt;
      /* the level is breathed rather than read, because cross-origin
         streams cannot be analysed; keep it organic */
      const wobble = 0.75 + 0.25 * Math.sin(this.time * 1.9) * Math.sin(this.time * 0.7);
      const goal = this.target * wobble;
      this.level += (goal - this.level) * Math.min(1, dt * 5);
      if (!this.active && this.level < 0.005) {
        this.level = 0;
        this.draw();
        this.raf = null;
        return;
      }
      this.draw();
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  stop() {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = null;
  }

  draw() {
    const gl = this.gl;
    if (!gl) return;
    this.resize();
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(this.program);
    gl.uniform1f(this.loc.time, this.time);
    gl.uniform1f(this.loc.level, this.level);
    gl.uniform1f(this.loc.active, this.active ? 1 : 0);
    gl.uniform1f(this.loc.aspect, this.aspect);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  destroy() {
    this.stop();
    this.gl = null;
  }
}
