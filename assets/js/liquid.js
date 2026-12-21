/* Liquid layer — glossy beads of ink that follow a finger across the atlas,
   and prismatic rings that mark a chosen signal.

   Drawn on one full-screen canvas above the map: a small train of liquid
   volumes with a thin iridescent meniscus, plus up to three expanding rings.
   Nothing is drawn when nothing is happening, so the paper map stays clean. */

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
uniform float u_presence;
uniform vec4 u_bead;
uniform vec2 u_vel;
uniform vec4 u_ripples[3];

vec3 spectral(float t) {
  vec3 c = 0.5 + 0.5 * cos(6.28318 * (t + vec3(0.0, 0.33, 0.67)));
  return mix(vec3(0.94, 0.93, 0.89), c, 0.46);
}

/* the ring reads as refraction, so it carries more colour than the bead */
vec3 iridescent(float t) {
  vec3 c = 0.5 + 0.5 * cos(6.28318 * (t + vec3(0.0, 0.33, 0.67)));
  return mix(vec3(0.86, 0.85, 0.80), c, 0.85);
}

/* one liquid volume: dome shading, glossy crest, iridescent meniscus */
void bead(vec2 px, vec4 b, float seed, inout vec3 acc, inout float a) {
  if (b.w <= 0.002) return;
  vec2 c = b.xy * u_res;
  vec2 p = px - c;
  float R = b.z;

  /* drag stretches the drop along its direction of travel, then it
     settles back into a circle when the finger stops */
  float drag = length(u_vel);
  float stretch = 1.0 + clamp(drag * 22.0, 0.0, 0.40);
  float dir = atan(u_vel.y, u_vel.x);
  float cs = cos(-dir);
  float sn = sin(-dir);
  vec2 pr = vec2(p.x * cs - p.y * sn, p.x * sn + p.y * cs);
  pr.x /= stretch;
  pr.y *= sqrt(stretch);
  p = pr;

  float r = length(p);
  float ang = atan(p.y, p.x);

  /* the body never sits still: a slow surface tension wobble */
  float wob = sin(ang * 3.0 + u_time * 1.1 + seed) * 0.030
            + sin(ang * 5.0 - u_time * 1.6 + seed * 2.0) * 0.018
            + sin(ang * 2.0 + u_time * 0.7 + seed * 3.0) * 0.022;
  float Rr = R * (1.0 + wob);

  float d = r - Rr;

  /* cast shadow: a hint of weight on the paper */
  vec2 sp = p - vec2(0.0, R * 0.16);
  float sh = 1.0 - smoothstep(Rr * 0.55, Rr * 1.55, length(sp));
  float shadowA = sh * 0.10 * b.w;

  float inside = 1.0 - smoothstep(-1.2, 1.2, d);
  if (inside <= 0.001 && shadowA <= 0.001) return;

  /* dome normal, giving the volume its curvature */
  vec2 q = clamp(p / max(Rr, 1.0), -1.0, 1.0);
  float nz = sqrt(max(0.0, 1.0 - dot(q, q)));
  vec3 nrm = vec3(q, nz);
  vec3 light = normalize(vec3(-0.42, 0.66, 0.62));

  float diff = clamp(dot(nrm, light), 0.0, 1.0);
  float spec = pow(clamp(dot(reflect(-light, nrm), vec3(0.0, 0.0, 1.0)), 0.0, 1.0), 20.0);

  /* deep ink body, cooling towards the rim like oil on water */
  vec3 dark = vec3(0.043, 0.041, 0.038);
  vec3 body = dark + vec3(0.115, 0.118, 0.115) * pow(diff, 3.2);
  body *= mix(1.0, 0.62, smoothstep(0.55, 1.0, r / Rr));
  float rimMix = smoothstep(0.55, 1.0, r / Rr);
  body = mix(body, spectral(ang * 0.12 + u_time * 0.04 + seed) * 0.5, rimMix * 0.30);

  /* transmitted light gathering at the lower edge */
  float caustic = smoothstep(0.35, 1.0, nz) * (1.0 - smoothstep(-0.9, 0.1, q.y)) * 0.10;
  body += vec3(0.9, 0.92, 0.95) * caustic;

  body += vec3(1.0, 0.99, 0.96) * spec * 1.35;

  /* broad sheen down the lit side, the way a thick liquid catches a room */
  float sheen = pow(clamp(dot(nrm, normalize(vec3(-0.55, 0.30, 0.55))), 0.0, 1.0), 3.0);
  body += vec3(0.13, 0.135, 0.14) * sheen;

  /* meniscus: narrow, saturated, follows the surface wave */
  float men = exp(-pow(d / (R * 0.020 + 0.9), 2.0));
  vec3 menCol = spectral(ang * 0.159 + u_time * 0.05 + seed * 0.5);
  float menA = men * 0.62 * b.w;

  vec3 cCol = body * inside * b.w + menCol * menA;
  float cA = inside * 0.73 * b.w + menA;
  cCol += vec3(0.16, 0.15, 0.14) * shadowA;
  cA += shadowA;

  /* over-composite onto the running result */
  float outA = cA + a * (1.0 - cA);
  acc = cCol * cA + acc * a * (1.0 - cA);
  a = outA;
}

void main() {
  vec2 px = v_uv * u_res;
  vec3 acc = vec3(0.0);
  float a = 0.0;

  bead(px, u_bead, 0.0, acc, a);

  /* prismatic rings, marking where a signal was picked */
  for (int i = 0; i < 3; i++) {
    vec4 rb = u_ripples[i];
    if (rb.w <= 0.001) continue;
    float age = (u_time - rb.z) / 1.8;
    if (age < 0.0 || age > 1.0) continue;
    vec2 p = (v_uv - rb.xy) * u_res;
    float d = length(p);
    float radius = age * u_res.y * 0.30;
    float width = 1.6 + age * 9.0;
    float band = exp(-pow((d - radius) / width, 2.0));
    float inner = 0.0;
    float t = atan(p.y, p.x) * 0.159 + age * 0.30 + float(i) * 0.19;
    vec3 ring = iridescent(t);
    float fade = pow(1.0 - age, 1.6) * rb.w;
    float amt = clamp(band * fade, 0.0, 0.92);
    acc = ring * amt + acc * (1.0 - amt);
    a = amt + a * (1.0 - amt);
  }

  if (a < 0.003) discard;
  gl_FragColor = vec4(acc / max(a, 0.0001), a);
}`;

function compile(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    console.warn('Liquid shader error', gl.getShaderInfoLog(s));
    gl.deleteShader(s);
    return null;
  }
  return s;
}

export class LiquidLayer {
  constructor(canvas) {
    this.canvas = canvas;
    this.reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.time = 0;
    this.raf = null;
    this.presence = 0;
    this.held = false;
    this.target = { x: 0.5, y: 0.5 };
    this.bead = { x: 0.5, y: 0.5, r: 46, a: 0, vx: 0, vy: 0 };
    this.ripples = [
      { x: -1, y: -1, t: -9, s: 0 },
      { x: -1, y: -1, t: -9, s: 0 },
      { x: -1, y: -1, t: -9, s: 0 }
    ];
    this.slot = 0;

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
      console.warn('Liquid link error', gl.getProgramInfoLog(p));
      this.gl = null;
      return;
    }
    this.program = p;
    gl.useProgram(p);
    this.loc = {
      res: gl.getUniformLocation(p, 'u_res'),
      time: gl.getUniformLocation(p, 'u_time'),
      presence: gl.getUniformLocation(p, 'u_presence'),
      bead: gl.getUniformLocation(p, 'u_bead'),
      vel: gl.getUniformLocation(p, 'u_vel'),
      ripples: gl.getUniformLocation(p, 'u_ripples[0]')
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
    this.pxScale = h / Math.max(rect.height, 1);
  }

  /* client coordinates → normalised, y up */
  _norm(x, y) {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return { x: (x - rect.left) / rect.width, y: 1 - (y - rect.top) / rect.height };
  }

  move(x, y) {
    if (!this.gl || this.reduced) return;
    const n = this._norm(x, y);
    if (!n) return;
    if (!this.held) {
      /* start the beads on the finger instead of sliding in from nowhere */
      this.bead.x = n.x;
      this.bead.y = n.y;
    }
    this.target.x = n.x;
    this.target.y = n.y;
    this.held = true;
    this.kick();
  }

  pulse(x, y, strength = 1) {
    if (!this.gl || this.reduced) return;
    const n = this._norm(x, y);
    if (!n) return;
    if (n.x < -0.1 || n.x > 1.1 || n.y < -0.1 || n.y > 1.1) return;
    const slot = this.ripples[this.slot];
    slot.x = n.x;
    slot.y = n.y;
    slot.t = this.time;
    slot.s = strength;
    this.slot = (this.slot + 1) % 3;
    this.presence = Math.max(this.presence, 0.55);
    this.kick();
  }

  kick() {
    if (this.raf || !this.gl) return;
    let last = performance.now();
    const loop = (now) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
      last = now;
      this.time += dt;
      this.step(dt);
      this.draw();
      const ringAlive = this.ripples.some((r) => this.time - r.t < 1.9);
      if (!this.held && !ringAlive && this.presence < 0.01) {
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

  step(dt) {
    const want = this.held ? 1 : 0;
    this.presence += (want - this.presence) * Math.min(1, dt * (this.held ? 9 : 4));

    const k = Math.min(1, dt * 26);
    const main = this.bead;
    const px = (this.target.x - main.x) * k;
    const py = (this.target.y - main.y) * k;
    main.x += px;
    main.y += py;

    /* smoothed travel, used to stretch the drop */
    const aspect = this.canvas.width / Math.max(this.canvas.height, 1);
    const vTargetX = px * aspect;
    const vTargetY = py;
    main.vx += (vTargetX - main.vx) * Math.min(1, dt * 14);
    main.vy += (vTargetY - main.vy) * Math.min(1, dt * 14);

    main.r = 46 * (this.pxScale || 1);
    main.a = this.presence;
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
    gl.uniform1f(this.loc.presence, Math.max(this.presence, 0.0001));

    const b = this.bead;
    gl.uniform4f(this.loc.bead, b.x, b.y, b.r * (this.dpr || 1), b.a);
    gl.uniform2f(this.loc.vel, b.vx, b.vy);

    const rings = new Float32Array(12);
    for (let i = 0; i < 3; i++) {
      const r = this.ripples[i];
      rings[i * 4] = r.x;
      rings[i * 4 + 1] = r.y;
      rings[i * 4 + 2] = r.t;
      rings[i * 4 + 3] = this.time - r.t < 1.9 ? r.s : 0;
    }
    gl.uniform4fv(this.loc.ripples, rings);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  release() {
    this.held = false;
    this.kick();
  }

  destroy() {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = null;
    this.gl = null;
  }
}
