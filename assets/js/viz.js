/* Signal droplet: a bead of dark liquid sitting in the player bar.
   Glossy body, prismatic meniscus at the rim, concentric ripples that
   respond to the audio level. Rendered with a fragment shader. */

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

vec3 spectral(float t) {
  vec3 c = 0.5 + 0.5 * cos(6.28318 * (t + vec3(0.0, 0.33, 0.67)));
  return mix(vec3(0.90, 0.88, 0.82), c, 0.55);
}

void main() {
  vec2 p = (v_uv - 0.5) * 2.0;
  p.x *= u_aspect;

  float lvl = u_level;
  float t = u_time;
  float ang = atan(p.y, p.x);
  float r = length(p);

  /* the bead breathes and, while playing, trembles with the signal */
  float wob = sin(ang * 3.0 + t * 0.85) * 0.016
            + sin(ang * 5.0 - t * 1.25) * 0.010
            + sin(ang * 8.0 + t * 2.10) * 0.006 * (0.3 + lvl);
  float R = 0.60 + wob * (0.5 + lvl * 1.4) + lvl * 0.012;

  float d = r - R;

  /* soft cast shadow, so the bead sits on the paper */
  float shadow = smoothstep(R + 0.34, R - 0.02, r) * 0.10;

  /* body: a dome lit from the upper left */
  float inside = 1.0 - smoothstep(-0.012, 0.012, d);
  vec2 q = p / max(R, 0.001);
  float nz = sqrt(max(0.0, 1.0 - min(1.0, dot(q, q))));
  vec3 nrm = vec3(q, nz);
  vec3 light = normalize(vec3(-0.45, 0.62, 0.72));

  float diff = clamp(dot(nrm, light), 0.0, 1.0);
  float spec = pow(clamp(dot(reflect(-light, nrm), vec3(0.0, 0.0, 1.0)), 0.0, 1.0), 26.0);

  vec3 core = vec3(0.062, 0.056, 0.047);
  vec3 body = core + vec3(0.195, 0.19, 0.175) * pow(diff, 1.9);
  body = mix(body, vec3(0.055, 0.052, 0.046), smoothstep(0.35, 1.0, nz * 0.9 + 0.1) * 0.35);

  /* internal ripple, like a disturbance passing through the liquid */
  float ring = sin(r * 21.0 - t * 3.2 + sin(ang * 2.0) * 0.8);
  body += vec3(0.075, 0.072, 0.062) * ring * 0.30 * lvl * inside * smoothstep(0.0, 0.3, r);

  /* transmitted colour gathering near the meniscus */
  body = mix(body, spectral(ang * 0.16 + t * 0.03) * 0.42, smoothstep(0.55, 0.98, r / R) * 0.5 * (0.35 + lvl * 0.5));

  body += vec3(0.85, 0.83, 0.76) * spec * (0.55 + lvl * 0.35);

  /* prismatic meniscus: the thin iridescent edge of the liquid */
  float rimPos = abs(d);
  float rim = exp(-pow(rimPos / 0.042, 2.0));
  vec3 rimCol = spectral(ang * 0.159 + t * 0.05);
  float rimAmt = rim * (0.54 + lvl * 0.40);

  vec3 col = body * inside + rimCol * rimAmt;
  float alpha = inside * 0.96 + rimAmt * 0.75 + shadow * (1.0 - inside);

  col += vec3(0.10, 0.095, 0.085) * shadow;
  alpha *= u_active > 0.5 ? 1.0 : 0.86;

  if (alpha < 0.004) discard;
  gl_FragColor = vec4(col / max(alpha, 0.001), alpha);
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
    this.start();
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
    if (!active) this.target = Math.min(this.target, 0.06);
    if (!this.reduced && !this.raf) this.start();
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
