/**
 * WebGLPaperRadioFireLogo — Spinning Cut-Paper Radio & Fire Logo (Fake Motion Blur)
 * Exported Format: Plain Text (.txt) — paste inside <script> or rename to .js
 * Groundwave adaptation: warm paper + ink + signal red • Smooth refresh-rate motion • Zero grain
 *
 * Usage:
 *   const logo = new WebGLPaperRadioFireLogo(document.getElementById('appLogo'));
 *   // Optional cleanup: logo.destroy();
 */

(function (global) {
  const VERTEX_SHADER = `attribute vec2 a_position;
            void main() {
                gl_Position = vec4(a_position, 0.0, 1.0);
            }`;

  const FRAGMENT_SHADER = `precision highp float;

            uniform vec2 u_resolution;
            uniform float u_loop; // Seamless normalized loop phase [0.0 .. 1.0)

            const float PI  = 3.14159265;
            const float TAU = 6.28318531;

            // Fixed Studio Coral flat-cut cardstock palette (zero grain)
            const vec3 COLOR_TRACK = vec3(0.105, 0.098, 0.083); // Ink dial track
            const vec3 COLOR_BODY  = vec3(0.105, 0.098, 0.083); // Ink chassis
            const vec3 COLOR_KNOB  = vec3(0.824, 0.796, 0.713); // Paper controls
            const vec3 COLOR_OUTER = vec3(0.690, 0.263, 0.114); // Groundwave signal red
            const vec3 COLOR_MID   = vec3(0.886, 0.863, 0.793); // Light paper
            const vec3 COLOR_INNER = vec3(0.925, 0.902, 0.842); // Warm paper
            const vec3 COLOR_CORE  = vec3(0.957, 0.945, 0.906); // Paper ivory

            // Exact rounded rectangle SDF
            float sdRoundBox(vec2 p, vec2 b, float r) {
                vec2 q = abs(p) - (b - vec2(r));
                return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
            }

            // Exact uneven tapered capsule SDF
            float sdUnevenCapsule(vec2 p, vec2 pa, vec2 pb, float ra, float rb) {
                p  -= pa;
                pb -= pa;
                float h = max(dot(pb, pb), 0.00001);
                vec2 q = vec2(dot(p, vec2(pb.y, -pb.x)), dot(p, pb)) / h;
                q.x = abs(q.x);
                float b = ra - rb;
                float cX = sqrt(max(0.0, h - b * b));
                vec2 c = vec2(cX, b);
                float k = c.x * q.y - c.y * q.x;
                float m = dot(c, q);
                float n = dot(q, q);
                if (k < 0.0) return sqrt(max(0.0, h * n)) - ra;
                if (k > c.x) return sqrt(max(0.0, h * (n + 1.0 - 2.0 * q.y))) - rb;
                return m - ra;
            }

            // Smooth polynomial union
            float smin(float a, float b, float k) {
                float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
                return mix(b, a, h) - k * h * (1.0 - h);
            }

            // Rotate 2D vector CCW by angle in radians
            vec2 rot2(vec2 p, float a) {
                float c = cos(a);
                float s = sin(a);
                return vec2(c * p.x - s * p.y, s * p.x + c * p.y);
            }

            // Driver-safe anti-aliased SDF coverage helper
            float fillMask(float d, float aa) {
                return 1.0 - smoothstep(-aa, aa, d);
            }

            // Clean flat-cut cardstock shading (strictly zero grain)
            vec3 shadeFlat(vec3 baseCol, vec2 p) {
                return clamp(baseCol * mix(0.94, 1.06, smoothstep(-0.20, 0.20, p.y - p.x * 0.25)), 0.0, 1.0);
            }

            // Premultiplied Source-Over composite
            void overLayer(inout vec3 accCol, inout float accAlpha, vec3 layerCol, float cov) {
                accCol = layerCol * cov + accCol * (1.0 - cov);
                accAlpha = cov + accAlpha * (1.0 - cov);
            }

            // Simplified bold cut-paper flame SDF driven by loop harmonics
            float sdSimpleFlame(vec2 q, float w, float h, float theta, float lag, float hasLick) {
                float ph = theta - lag;
                float hh = h * (1.0 + 0.06 * sin(2.0 * ph + 0.3));
                float swayM = sin(ph) * w * 0.17;
                float swayT = sin(ph - 0.55) * w * 0.30;

                float dBase = sdUnevenCapsule(q, vec2(0.0, 0.0), vec2(swayM, hh * 0.55), w * 0.90, w * 0.50);
                float dTip  = sdUnevenCapsule(q, vec2(swayM, hh * 0.52), vec2(swayT, hh), w * 0.48, w * 0.09);
                float dMain = smin(dBase, dTip, w * 0.24);

                if (hasLick > 0.5) {
                    float dSide = sdUnevenCapsule(
                        q,
                        vec2(w * 0.42, hh * 0.12),
                        vec2(w * 0.68 + sin(2.0 * ph) * w * 0.14, hh * 0.55),
                        w * 0.30,
                        w * 0.07
                    );
                    dMain = smin(dMain, dSide, w * 0.20);
                }
                return dMain;
            }

            // Seamless whip-spin curve with subtle wind-up anticipation and elastic settle
            float spinAngle(float t) {
                float u = clamp((t - 0.14) / 0.64, 0.0, 1.0);
                float u3 = u * u * u;
                float o3 = (1.0 - u) * (1.0 - u) * (1.0 - u);
                float mainSpin = TAU * (u3 / (u3 + o3));

                float antX = clamp((t - 0.04) / 0.24, 0.0, 1.0);
                float sAnt = sin(antX * PI);
                float ant = -0.22 * sAnt * sAnt;

                float ovX = clamp((t - 0.68) / 0.24, 0.0, 1.0);
                float sOv = sin(ovX * PI);
                float ov = 0.15 * sOv * sOv;

                return mainSpin + ant + ov;
            }

            // Tapered curved fake motion-blur speed arc orbiting the logo
            float taperedArcMask(vec2 p, float rLen, float radius, float centerAngle, float halfSpan, float maxThick, float dir, float aa) {
                if (maxThick < 0.0004 || halfSpan < 0.02 || rLen < 0.18) return 0.0;
                vec2 q = rot2(p, -(centerAngle - PI * 0.5));
                float rel = atan(-q.x, q.y) * dir;
                float u = (rel + halfSpan) / (2.0 * halfSpan);
                if (u <= 0.0 || u >= 1.0) return 0.0;

                float profile = u * u * (1.0 - smoothstep(0.84, 1.0, u));
                float thick = maxThick * profile;
                float radialDist = abs(rLen - radius);
                float aaArc = aa * (1.0 + (1.0 - u) * 2.5);
                return fillMask(radialDist - thick, aaArc) * smoothstep(0.0, 0.14, u);
            }

            // Simplified iconic radio + fire emblem (premultiplied RGBA)
            void evalLogo(vec2 p, float aa, float theta, out vec3 col, out float alpha) {
                col = vec3(0.0);
                alpha = 0.0;

                float breath = sin(theta);

                // 1. Minimal angled antenna + solid coral bead
                vec2 antA = vec2(-0.064, 0.072);
                vec2 antB = vec2( 0.062, 0.144);
                float dAnt = sdUnevenCapsule(p, antA, antB, 0.0115, 0.0080);
                overLayer(col, alpha, shadeFlat(COLOR_KNOB, p - antB), fillMask(dAnt, aa));

                float dBead = length(p - antB) - 0.0185;
                overLayer(col, alpha, shadeFlat(COLOR_OUTER, p - antB), fillMask(dBead, aa));

                // 2. Single clean rounded chassis body (no feet, crease, or face plate)
                vec2 bodyCenter = vec2(0.0, -0.022);
                vec2 pBody = p - bodyCenter;
                float dBody = sdRoundBox(pBody, vec2(0.180, 0.112), 0.052);
                overLayer(col, alpha, shadeFlat(COLOR_BODY, pBody), fillMask(dBody, aa));

                // 3. Bold circular speaker hearth + simple 3-layer flame
                vec2 hearthCenter = vec2(-0.068, -0.022);
                vec2 pH = p - hearthCenter;
                float dHearth = length(pH) - 0.078;
                float hMask = fillMask(dHearth, aa);

                if (hMask > 0.001) {
                    vec3 cavCol = COLOR_TRACK;
                    vec2 qF = p - vec2(hearthCenter.x, hearthCenter.y - 0.046);
                    vec2 shOff = vec2(0.005, -0.006);

                    // Outer coral layer
                    float dF1 = sdSimpleFlame(qF, 0.050, 0.106, theta, 0.0, 1.0);
                    cavCol = mix(cavCol, shadeFlat(COLOR_OUTER, qF), fillMask(dF1, aa));

                    // Middle marigold layer with crisp shadow on coral
                    float dF2 = sdSimpleFlame(qF, 0.034, 0.076, theta, 0.65, 0.0);
                    float dF2Sh = sdSimpleFlame(qF - shOff, 0.034, 0.076, theta, 0.65, 0.0);
                    cavCol *= (1.0 - (1.0 - smoothstep(-0.002, 0.014, dF2Sh)) * 0.24);
                    cavCol = mix(cavCol, shadeFlat(COLOR_INNER, qF), fillMask(dF2, aa));

                    // Cream heart layer
                    float dF3 = sdSimpleFlame(qF + vec2(0.0, 0.003), 0.019, 0.045, theta, 1.25, 0.0);
                    cavCol = mix(cavCol, COLOR_CORE, fillMask(dF3, aa));

                    overLayer(col, alpha, cavCol, hMask);
                }

                // 4. Single minimal tuner pill slot with sliding cream dot
                vec2 slotCenter = vec2(0.094, 0.034);
                vec2 pSlot = p - slotCenter;
                float dSlot = sdRoundBox(pSlot, vec2(0.044, 0.011), 0.011);
                overLayer(col, alpha, COLOR_TRACK, fillMask(dSlot, aa));

                float dotX = breath * 0.025;
                float dPill = sdRoundBox(pSlot - vec2(dotX, 0.0), vec2(0.009, 0.0065), 0.0065);
                overLayer(col, alpha, COLOR_CORE, fillMask(dPill, aa));

                // 5. Minimal rotary knob with rotating cream indicator dot
                vec2 knobCenter = vec2(0.094, -0.040);
                vec2 pK = p - knobCenter;
                float dCollar = length(pK) - 0.045;
                overLayer(col, alpha, COLOR_TRACK, fillMask(dCollar, aa));

                float dKnob = length(pK) - 0.036;
                overLayer(col, alpha, shadeFlat(COLOR_KNOB, pK), fillMask(dKnob, aa));

                vec2 pDot = rot2(pK, breath * 0.95) - vec2(0.0, 0.0185);
                float dDot = length(pDot) - 0.0068;
                overLayer(col, alpha, COLOR_CORE, fillMask(dDot, aa));
            }

            void main() {
                vec2 res = max(u_resolution, vec2(1.0));
                float minDim = min(res.x, res.y);
                vec2 p = (gl_FragCoord.xy - res * 0.5) / minDim;
                float rLen = length(p);

                // Early out outside emblem + motion-blur arc sweep radius
                if (rLen > 0.40) {
                    gl_FragColor = vec4(0.0);
                    return;
                }

                float aa = 1.45 / minDim;
                float theta = u_loop * TAU;

                // Instantaneous spin angle and angular velocity (rad / loop)
                float dt = 0.008;
                float angle = spinAngle(u_loop);
                float omega = (angle - spinAngle(u_loop - dt)) / dt;
                float dir = (omega >= 0.0) ? 1.0 : -1.0;

                // Normalized fake motion-blur intensity driven directly by spin speed
                float blurAmt = smoothstep(2.0, 22.0, abs(omega));
                float lagMax = clamp(omega * 0.030, -0.88, 0.88);
                /* A wider emblem on a wider throw: the base scale draws the mark
                   larger inside its box, and the spin pushes it out further at
                   peak velocity so the whip reads as a big gesture on paper. */
                float spinScale = 0.90 + 0.150 * blurAmt;

                // Velocity-adaptive angular smear trail behind the spinning emblem
                vec3 trailCol = vec3(0.0);
                float trailAlpha = 0.0;
                float wSum = 0.0;

                if (blurAmt > 0.005) {
                    for (int i = 1; i <= 6; i++) {
                        float f = float(i) / 6.0;
                        float sampAngle = angle - lagMax * f;
                        vec2 pSamp = rot2(p, -sampAngle) / spinScale;
                        // Kept deliberately tight: a short, crisp trail instead of a
                        // soft smudge, so the emblem stays readable while it whips.
                        float aaSamp = aa * (1.0 + f * 6.0 * blurAmt);

                        vec3 sCol;
                        float sAlpha;
                        evalLogo(pSamp, aaSamp, theta - f * 0.04 * dir, sCol, sAlpha);

                        float w = exp(-2.1 * f);
                        trailCol += sCol * w;
                        trailAlpha += sAlpha * w;
                        wSum += w;
                    }

                    if (wSum > 0.0001) {
                        float normScale = (0.46 * blurAmt) / wSum;
                        trailCol *= normScale;
                        trailAlpha = clamp(trailAlpha * normScale, 0.0, 0.82);
                    }
                }

                // Primary hero layer (slightly softened only during peak whip velocity)
                vec2 pHero = rot2(p, -angle) / spinScale;
                float aaHero = aa * (1.0 + 0.8 * blurAmt);
                vec3 heroCol;
                float heroAlpha;
                evalLogo(pHero, aaHero, theta, heroCol, heroAlpha);

                /* The hero never dims: the trail behind it does the motion work. */
                float heroOpacity = 1.0;
                heroCol *= heroOpacity;
                heroAlpha *= heroOpacity;

                // Composite hero cleanly over its curved rotational smear trail
                vec3 col = heroCol + trailCol * (1.0 - heroAlpha);
                float alpha = heroAlpha + trailAlpha * (1.0 - heroAlpha);

                // Stylized animated fake motion-blur speed arcs around perimeter
                if (blurAmt > 0.01) {
                    float m1 = taperedArcMask(p, rLen, 0.258, angle + 0.90 * dir, mix(0.05, 0.56, blurAmt), 0.0062 * blurAmt, dir, aa) * 0.80;
                    overLayer(col, alpha, mix(COLOR_INNER, COLOR_CORE, 0.52), m1);

                    float m2 = taperedArcMask(p, rLen, 0.296, angle + PI + 0.40 * dir, mix(0.05, 0.72, blurAmt), 0.0074 * blurAmt, dir, aa) * 0.74;
                    overLayer(col, alpha, mix(COLOR_OUTER, COLOR_MID, 0.45), m2);

                    float m3 = taperedArcMask(p, rLen, 0.336, angle + 2.15 * dir, mix(0.04, 0.48, blurAmt), 0.0052 * blurAmt, dir, aa) * 0.58;
                    overLayer(col, alpha, COLOR_KNOB, m3);
                }

                // Clean premultiplied alpha output (strictly zero grain noise)
                col = min(max(col, vec3(0.0)), vec3(alpha));
                gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
            }`;

  class WebGLPaperRadioFireLogo {
    constructor(container, options = {}) {
      this.container = container || document.body;
      this.options = Object.assign({ loopDuration: 2.4 }, options);
      this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      this.canvas = document.createElement('canvas');
      Object.assign(this.canvas.style, {
        width: '100%',
        height: '100%',
        display: 'block',
        pointerEvents: 'none'
      });

      if (this.container !== document.body) {
        if (getComputedStyle(this.container).position === 'static') {
          this.container.style.position = 'relative';
        }
        this.canvas.style.position = 'absolute';
        this.canvas.style.inset = '0';
      }
      this.container.appendChild(this.canvas);

      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.startTime = performance.now();
      this.rafId = null;
      this.isDestroyed = false;

      const glOpts = { alpha: true, premultipliedAlpha: true, antialias: true };
      this.gl = this.canvas.getContext('webgl', glOpts) ||
                this.canvas.getContext('experimental-webgl', glOpts);
      if (!this.gl) { this.canvas.remove(); return; }

      this.gl.disable(this.gl.BLEND);
      if (!this._initShaders()) { this.canvas.remove(); this.gl = null; return; }
      this.container.classList.add('has-webgl-logo');
      this._initBuffers();
      this._onResize = () => this.resize();
      window.addEventListener('resize', this._onResize);
      if (typeof ResizeObserver !== 'undefined' && this.container !== document.body) {
        this._ro = new ResizeObserver(() => this.resize());
        this._ro.observe(this.container);
      }
      this.resize();
      /* Paint the first frame straight away: the mark replaces the static SVG
         fallback the moment the canvas exists, so there is no empty box. */
      this._drawFrame(0);
      this._onContextLost = (event) => {
        event.preventDefault();
        this.isDestroyed = true;
        if (this.rafId) cancelAnimationFrame(this.rafId);
        this.rafId = null;
        this.container.classList.remove('has-webgl-logo');
        this.canvas.remove();
        this.gl = null;
      };
      this.canvas.addEventListener('webglcontextlost', this._onContextLost, false);
      if (!this.reducedMotion) this._startLoop();
    }

    _compileShader(type, source) {
      const gl = this.gl;
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        console.error('WebGLPaperRadioFireLogo shader error:', gl.getShaderInfoLog(shader));
        gl.deleteShader(shader);
        return null;
      }
      return shader;
    }

    _initShaders() {
      const gl = this.gl;
      const vs = this._compileShader(gl.VERTEX_SHADER, VERTEX_SHADER);
      const fs = this._compileShader(gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
      if (!vs || !fs) return false;

      this.program = gl.createProgram();
      gl.attachShader(this.program, vs);
      gl.attachShader(this.program, fs);
      gl.linkProgram(this.program);
      if (!gl.getProgramParameter(this.program, gl.LINK_STATUS)) {
        console.error('WebGLPaperRadioFireLogo link error:', gl.getProgramInfoLog(this.program));
        gl.deleteProgram(this.program);
        this.program = null;
        return false;
      }
      gl.useProgram(this.program);

      this.uniforms = {
        resolution: gl.getUniformLocation(this.program, 'u_resolution'),
        loop: gl.getUniformLocation(this.program, 'u_loop')
      };
      return true;
    }

    _initBuffers() {
      const gl = this.gl;
      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 1,-1, -1,1, -1,1, 1,-1, 1,1]), gl.STATIC_DRAW);
      const loc = gl.getAttribLocation(this.program, 'a_position');
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    }

    resize() {
      if (!this.gl || this.isDestroyed) return;
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = this.container.getBoundingClientRect();
      const w = Math.floor(Math.max(1, rect.width || window.innerWidth) * this.dpr);
      const h = Math.floor(Math.max(1, rect.height || window.innerHeight) * this.dpr);
      if (this.canvas.width !== w || this.canvas.height !== h) {
        this.canvas.width = w;
        this.canvas.height = h;
        this.gl.viewport(0, 0, w, h);
      }
    }

    _drawFrame(loopPhase) {
      if (!this.gl || !this.program || this.isDestroyed) return;
      const gl = this.gl;
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(this.program);
      gl.uniform2f(this.uniforms.resolution, this.canvas.width, this.canvas.height);
      gl.uniform1f(this.uniforms.loop, loopPhase);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }

    _startLoop() {
      if (this.rafId || this.isDestroyed) return;
      const tick = () => {
        if (this.isDestroyed) return;
        const elapsedSec = (performance.now() - this.startTime) * 0.001;
        const dur = Math.max(this.options.loopDuration, 0.5);
        this._drawFrame((elapsedSec % dur) / dur);
        this.rafId = requestAnimationFrame(tick);
      };
      this.rafId = requestAnimationFrame(tick);
    }

    destroy() {
      this.isDestroyed = true;
      if (this.rafId) cancelAnimationFrame(this.rafId);
      if (this._ro) this._ro.disconnect();
      if (this._onResize) window.removeEventListener('resize', this._onResize);
      if (this._onContextLost) this.canvas.removeEventListener('webglcontextlost', this._onContextLost, false);
      if (this.gl && this.gl.getExtension('WEBGL_lose_context')) this.gl.getExtension('WEBGL_lose_context').loseContext();
      if (this.canvas.parentNode) this.canvas.parentNode.removeChild(this.canvas);
      if (this.container && this.container.classList) this.container.classList.remove('has-webgl-logo');
    }
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = WebGLPaperRadioFireLogo;
  } else {
    global.WebGLPaperRadioFireLogo = WebGLPaperRadioFireLogo;
  }
})(typeof window !== 'undefined' ? window : this);
