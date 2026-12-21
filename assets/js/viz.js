/* Signal trace: a thin ink waveform drawn with a fragment shader.
   Deliberately quiet — a pen line on paper, not a neon ribbon. */

const VERT = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = a_pos * 0.5 + 0.5;
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

const FRAG = `
precision mediump float;
varying vec2 v_uv;
uniform float u_time;
uniform float u_level;
uniform float u_active;
uniform vec3 u_color;

float wave(float x, float t, float lvl) {
  return sin(x * 6.2 + t * 1.15) * 0.085 * lvl
       + sin(x * 15.0 - t * 1.7) * 0.045 * lvl
       + sin(x * 33.0 + t * 2.2) * 0.014 * lvl;
}

void main() {
  float x = v_uv.x;
  float y = v_uv.y;
  float lvl = mix(0.10, 1.0, u_level);
  float w = 0.5 + wave(x, u_time, lvl);

  float d = abs(y - w);
  float line = 1.0 - smoothstep(0.006, 0.030, d);

  float baseline = (1.0 - smoothstep(0.002, 0.010, abs(y - 0.5))) * 0.28;

  float a = line * (0.35 + 0.55 * u_active);
  a = max(a, baseline * 0.5);

  // taper the ends so the trace does not touch the card edges
  a *= smoothstep(0.0, 0.06, x) * smoothstep(1.0, 0.94, x);

  if (a < 0.004) discard;
  gl_FragColor = vec4(u_color, a);
}`;

function compile(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    console.warn('Signal trace shader error', gl.getShaderInfoLog(s));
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
      console.warn('Signal trace link error', gl.getProgramInfoLog(p));
      this.gl = null;
      return;
    }
    this.program = p;
    gl.useProgram(p);
    this.loc = {
      time: gl.getUniformLocation(p, 'u_time'),
      level: gl.getUniformLocation(p, 'u_level'),
      active: gl.getUniformLocation(p, 'u_active'),
      color: gl.getUniformLocation(p, 'u_color')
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
    this.draw();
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
  }

  setActive(active) {
    this.active = active;
    if (active && !this.reduced) this.start();
    else if (!active) this.stop();
    this.draw();
  }

  setLevel(level) {
    this.target = Math.max(0, Math.min(1, level));
  }

  start() {
    if (this.raf || !this.gl) return;
    const tick = () => {
      this.time += 0.016;
      this.level += (this.target - this.level) * 0.08;
      this.draw();
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  stop() {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = null;
    this.time = 0;
    this.level = 0;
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
    gl.uniform1f(this.loc.active, this.active ? 1 : 0.18);
    gl.uniform3f(this.loc.color, 0.118, 0.110, 0.094);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  destroy() {
    this.stop();
    this.gl = null;
  }
}
