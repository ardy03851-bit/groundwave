/**
 * WebGLPaperLoaderTransition — Thin Cut-Paper Loading Bay + Full-Screen Transition
 * Exported Format: Plain Text (.txt) — paste inside <script> or rename to .js
 * Groundwave adaptation: warm paper + ink + signal red • Smooth refresh-rate motion • Zero grain
 *
 * Usage:
 *   const loader = new WebGLPaperLoaderTransition({ autoPlay: true });
 *
 *   // Or control manually with real loading progress:
 *   const loader = new WebGLPaperLoaderTransition({ autoPlay: false });
 *   loader.setProgress(0.5);
 *   loader.complete();
 */

(function (global) {
  const VERTEX_SHADER = `attribute vec2 a_position;
            void main() {
                gl_Position = vec4(a_position, 0.0, 1.0);
            }`;

  const FRAGMENT_SHADER = `precision highp float;

            uniform vec2 u_resolution;
            uniform float u_time;        // Continuous seconds (60 FPS)
            uniform float u_progress;    // Loading bay fill (0.0 -> 1.0)
            uniform float u_transition;  // Whole-screen reveal progress (0.0 -> 1.0)

            const float PI = 3.14159265;

            // Fixed Studio Coral flat-cut cardstock palette (zero grain)
            const vec3 COLOR_CURTAIN = vec3(0.925, 0.902, 0.842); // Warm paper cover sheet
            const vec3 COLOR_TRACK   = vec3(0.824, 0.796, 0.713); // Recessed paper rule
            const vec3 COLOR_OUTER   = vec3(0.690, 0.263, 0.114); // Groundwave signal red
            const vec3 COLOR_MID     = vec3(0.824, 0.796, 0.713); // Warm stock
            const vec3 COLOR_INNER   = vec3(0.886, 0.863, 0.793); // Light stock
            const vec3 COLOR_CORE    = vec3(0.957, 0.945, 0.906); // Paper ivory

            // Exact rounded rectangle SDF
            float sdRoundBox(vec2 p, vec2 b, float r) {
                vec2 q = abs(p) - (b - vec2(r));
                return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
            }

            // Smooth easing helpers (avoids pow(0.0, ...) across GPUs)
            float easeOutCubic(float x) {
                float t = 1.0 - clamp(x, 0.0, 1.0);
                return 1.0 - t * t * t;
            }

            float easeInOutQuart(float x) {
                float t = clamp(x, 0.0, 1.0);
                if (t < 0.5) {
                    return 8.0 * t * t * t * t;
                }
                float u = -2.0 * t + 2.0;
                return 1.0 - (u * u * u * u) * 0.5;
            }

            // Clean matte cardstock lighting (strictly zero noise / zero grain)
            vec3 shadeCurtainSheet(vec3 baseCol, vec2 p, float d, float creaseAmt) {
                vec3 col = baseCol * mix(0.94, 1.06, smoothstep(-0.52, 0.52, p.y));

                // Subtle diagonal origami fold crease on the solid cover sheets
                if (creaseAmt > 0.001) {
                    float creaseDist = (p.y - p.x * 0.24);
                    float side = smoothstep(-0.014, 0.014, creaseDist);
                    col *= mix(1.0 + 0.032 * creaseAmt, 1.0 - 0.032 * creaseAmt, side);
                    col += vec3(exp(-creaseDist * creaseDist * 4500.0) * 0.018 * creaseAmt);
                }

                // Crisp die-cut bevel highlight along the parting edge
                float lip = smoothstep(0.009, 0.0005, abs(d));
                col = mix(col, min(col * 1.24 + vec3(0.055), vec3(1.0)), lip * 0.34);
                return clamp(col, 0.0, 1.0);
            }

            // Porter-Duff Source-Over with directional shadow cast strictly onto lower layers
            void compositeSheet(
                inout vec3 accCol,
                inout float accAlpha,
                float d,
                float dShadowUpper,
                float dShadowLower,
                float aa,
                vec3 layerCol,
                float shadowStrength
            ) {
                // Upper curtain edge casts clean downward drop shadow; lower edge casts faint lip shadow
                float shU = smoothstep(0.044, -0.003, dShadowUpper) * shadowStrength;
                float shL = smoothstep(0.020, -0.002, dShadowLower) * shadowStrength * 0.42;
                float shMask = clamp(max(shU, shL), 0.0, 0.65);

                // Darken existing accumulated pixels cleanly inside the shadow band
                accCol *= (1.0 - shMask);

                // Crisp anti-aliased paper edge
                float fill = smoothstep(aa, -aa, d);
                accCol = layerCol * fill + accCol * (1.0 - fill);
                accAlpha = fill + accAlpha * (1.0 - fill);
            }

            void main() {
                vec2 res = max(u_resolution, vec2(1.0));
                float aspect = res.x / res.y;
                vec2 p = (gl_FragCoord.xy - res * 0.5) / res.y;
                float aa = 1.4 / res.y;

                // Normalized viewport X (-1 left edge .. +1 right edge) for aspect-safe slant
                float nx = p.x / max(aspect * 0.5, 0.001);

                // Thin horizontal loading bay dimensions
                float bayHalfW = min(0.41 * aspect, 0.34);
                float bayHalfH = max(4.5 / res.y, 0.0062);

                float prog = clamp(u_progress, 0.0, 1.0);
                float tr = clamp(u_transition, 0.0, 1.0);

                // Gentle origami slant & bow that eases seamlessly from a straight horizontal cut
                float slantAmt = smoothstep(0.06, 0.44, tr);
                float bowAmt = sin(smoothstep(0.06, 0.74, tr) * PI);
                float seamY = nx * 0.064 * slantAmt + (1.0 - nx * nx) * 0.030 * bowAmt;

                // Staggered vertical opening distances for the 5 parting cardstock layers
                // 0.80 clears all four corners of any aspect ratio comfortably
                float open0 = easeInOutQuart(clamp((tr - 0.12) / 0.62, 0.0, 1.0)) * 0.80; // Dark curtain
                float open1 = easeInOutQuart(clamp((tr - 0.165) / 0.62, 0.0, 1.0)) * 0.80; // Coral
                float open2 = easeInOutQuart(clamp((tr - 0.21) / 0.62, 0.0, 1.0)) * 0.80; // Tangerine
                float open3 = easeInOutQuart(clamp((tr - 0.255) / 0.62, 0.0, 1.0)) * 0.80; // Marigold
                float open4 = easeInOutQuart(clamp((tr - 0.30) / 0.62, 0.0, 1.0)) * 0.80; // Cream

                // Distance to parting curtains: negative = solid sheet, positive = open gap
                float dy = p.y - seamY;
                float d0 = open0 - abs(dy);
                float d1 = open1 - abs(dy);
                float d2 = open2 - abs(dy);
                float d3 = open3 - abs(dy);
                float d4 = open4 - abs(dy);

                // Directional studio drop shadow offsets (upper-left key light)
                float offU = 0.019;
                float offL = 0.008;

                // Start completely transparent over the revealed app underneath
                vec3 col = vec3(0.0);
                float alpha = 0.0;

                // Soft floating shadow cast by the final cream paper edges onto the real app
                if (open4 > 0.002 && open4 < 0.78) {
                    float appShU = smoothstep(0.055, 0.0, (seamY + open4) - p.y) * smoothstep(0.0, 0.06, open4);
                    float appShL = smoothstep(0.032, 0.0, p.y - (seamY - open4)) * smoothstep(0.0, 0.06, open4);
                    float appShadow = clamp(max(appShU, appShL * 0.65), 0.0, 1.0) * 0.28 * (1.0 - smoothstep(0.55, 0.78, open4));
                    alpha = appShadow * (1.0 - smoothstep(aa, -aa, d4));
                }

                // LAYER 4 (Backmost, closest to app): Warm Cream Ivory
                vec3 c4 = shadeCurtainSheet(COLOR_CORE, p, d4, 0.0);
                compositeSheet(col, alpha, d4, d4 + 1.0, d4 + 1.0, aa, c4, 0.0);

                // LAYER 3: Marigold
                float d4ShU = (seamY + open4) - (p.y + offU * 0.85);
                float d4ShL = (p.y - offL * 0.85) - (seamY - open4);
                vec3 c3 = shadeCurtainSheet(COLOR_INNER, p, d3, 0.0);
                compositeSheet(col, alpha, d3, (open3 + offU * 0.85) - p.y, (p.y - offL * 0.85) - (seamY - open3), aa, c3, 0.24);

                // LAYER 2: Tangerine
                vec3 c2 = shadeCurtainSheet(COLOR_MID, p, d2, 0.0);
                compositeSheet(col, alpha, d2, (seamY + open2) - (p.y + offU), (p.y - offL) - (seamY - open2), aa, c2, 0.28);

                // LAYER 1: Coral Crimson
                vec3 c1 = shadeCurtainSheet(COLOR_OUTER, p, d1, 0.0);
                compositeSheet(col, alpha, d1, (seamY + open1) - (p.y + offU * 1.1), (p.y - offL * 1.1) - (seamY - open1), aa, c1, 0.34);

                // LAYER 0 (Frontmost): Deep Slate Cover Sheet with subtle origami crease
                vec3 c0 = shadeCurtainSheet(COLOR_CURTAIN, p, d0, 0.90);
                compositeSheet(col, alpha, d0, (seamY + open0) - (p.y + offU * 1.2), (p.y - offL * 1.2) - (seamY - open0), aa, c0, 0.42);

                // ==================================================================
                // THIN LOADING BAY + SEAMLESS EDGE-TO-EDGE SLICE FILAMENT
                // Drawn on top of the closed slate curtain before the doors part
                // ==================================================================
                if (tr < 0.20) {
                    float bayVis = 1.0 - smoothstep(0.11, 0.17, tr);
                    float stretchT = easeOutCubic(clamp(tr / 0.15, 0.0, 1.0));
                    float slitHalfW = mix(bayHalfW, aspect * 0.58, stretchT);
                    float slitHalfH = mix(bayHalfH, max(1.8 / res.y, 0.0024), smoothstep(0.02, 0.14, tr));

                    vec2 pBay = vec2(p.x, p.y - seamY);
                    float dBay = sdRoundBox(pBay, vec2(slitHalfW, slitHalfH), slitHalfH);
                    float bayMask = smoothstep(aa, -aa, dBay) * bayVis;

                    // Crisp recessed die-cut slot shadow & lower bevel lip
                    float trackEdge = smoothstep(0.0045, 0.0, abs(dBay)) * bayVis * (1.0 - smoothstep(0.0, 0.08, tr));
                    float bottomLip = trackEdge * smoothstep(-0.0005, -0.003, pBay.y);
                    float topLip    = trackEdge * smoothstep(0.0005, 0.003, pBay.y);
                    col = mix(col, COLOR_CORE, bottomLip * 0.11);
                    col *= (1.0 - topLip * 0.35);

                    if (bayMask > 0.001) {
                        // Empty recessed track interior with gentle upper inner shadow
                        float innerSh = smoothstep(-slitHalfH * 0.2, slitHalfH, pBay.y) * 0.38;
                        vec3 bayCol = COLOR_TRACK * (1.0 - innerSh);

                        // Horizontal fill coordinate inside the thin bay
                        float xLeft = -slitHalfW;
                        float xRight = slitHalfW;
                        float xFill = mix(xLeft, xRight, prog);
                        float fillSpan = max(xFill - xLeft, 0.0001);

                        // Slanted cut-paper front coordinate
                        float sx = pBay.x - pBay.y * 1.45;
                        float fillMask = smoothstep(aa * 1.2, -aa * 1.2, sx - xFill) * smoothstep(0.0, 0.008, prog);

                        // Subtle 60 FPS gliding layered cardstock ribbons inside the filled bar
                        float uFill = clamp((sx - xLeft) / fillSpan, 0.0, 1.0);
                        vec3 ribbonCol = COLOR_OUTER;

                        // Broad tangerine cardstock ribbon flowing forward smoothly
                        float sweepMid = fract(u_time * 0.62) * 1.55 - 0.30;
                        float midBand = smoothstep(0.32, 0.29, abs(uFill - sweepMid)) * smoothstep(0.02, 0.15, prog);
                        ribbonCol = mix(ribbonCol, COLOR_MID, midBand);

                        // Fast warm marigold highlight strip trailing behind the head
                        float sweepIn = fract(u_time * 0.62 - 0.14) * 1.55 - 0.30;
                        float inBand = smoothstep(0.14, 0.115, abs(uFill - sweepIn)) * smoothstep(0.04, 0.18, prog);
                        ribbonCol = mix(ribbonCol, COLOR_INNER, inBand);

                        // Crisp solid leading stack near the active progress front
                        float headDist = xFill - sx;
                        float midHead = smoothstep(0.085, 0.080, headDist) * smoothstep(-0.002, 0.002, headDist);
                        float inHead  = smoothstep(0.036, 0.032, headDist) * smoothstep(-0.002, 0.002, headDist);
                        float coreTip = smoothstep(0.011, 0.007, headDist) * smoothstep(-0.002, 0.002, headDist);

                        ribbonCol = mix(ribbonCol, COLOR_MID, midHead);
                        ribbonCol = mix(ribbonCol, COLOR_INNER, inHead);
                        ribbonCol = mix(ribbonCol, COLOR_CORE, coreTip);

                        // Subtle vertical bevel lift inside the thin paper ribbon
                        ribbonCol *= mix(0.92, 1.08, smoothstep(-slitHalfH, slitHalfH, pBay.y));

                        // Full-width cream ignition flash right as the bay hits 100% and slices open
                        float flashAmt = smoothstep(0.0, 0.05, tr) * (1.0 - smoothstep(0.09, 0.17, tr));
                        ribbonCol = mix(ribbonCol, COLOR_CORE, clamp(flashAmt * 1.1, 0.0, 1.0));

                        bayCol = mix(bayCol, ribbonCol, max(fillMask, flashAmt * 0.9));
                        col = mix(col, bayCol, bayMask);
                    }
                }

                // Clean premultiplied alpha output (strictly zero grain noise)
                col = min(max(col, vec3(0.0)), vec3(alpha));
                gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
            }`;

  class WebGLPaperLoaderTransition {
    constructor(options = {}) {
      this.options = Object.assign({
        autoPlay: false,
        loadDuration: 1.85,
        transitionDuration: 1.45,
        container: null,
        zIndex: 0,
        onStateChange: null,
        onComplete: null
      }, options);

      this.canvas = document.createElement('canvas');
      Object.assign(this.canvas.style, {
        position: 'absolute',
        inset: '0',
        width: '100%',
        height: '100%',
        display: 'block',
        pointerEvents: 'none',
        zIndex: String(this.options.zIndex)
      });
      this.container = this.options.container || document.body;
      this.container.appendChild(this.canvas);

      this.dpr = Math.min(window.devicePixelRatio || 1, 1.35);
      this.reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      this.completed = false;
      this.startTime = performance.now();
      this.phaseStart = this.startTime;
      this.phase = 'IDLE';
      this.progress = 0.0;
      this.targetProgress = 0.0;
      this.transition = 0.0;
      this.rafId = null;
      this.isDestroyed = false;

      const glOpts = { alpha: true, premultipliedAlpha: true, antialias: true };
      this.gl = this.canvas.getContext('webgl', glOpts) ||
                this.canvas.getContext('experimental-webgl', glOpts);
      if (!this.gl) {
        this.isUnavailable = true;
        this.canvas.remove();
        return;
      }

      this.gl.disable(this.gl.BLEND);
      if (!this._initShaders()) {
        this.isUnavailable = true;
        this.canvas.remove();
        this.gl = null;
        return;
      }
      this._initBuffers();
      this._onResize = () => this.resize();
      window.addEventListener('resize', this._onResize);
      this.resize();

      if (this.options.autoPlay) this.replay();
    }

    _compileShader(type, source) {
      const gl = this.gl;
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        console.error('WebGLPaperLoaderTransition shader error:', gl.getShaderInfoLog(shader));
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
        console.error('WebGLPaperLoaderTransition link error:', gl.getProgramInfoLog(this.program));
        gl.deleteProgram(this.program);
        this.program = null;
        return false;
      }
      gl.useProgram(this.program);

      this.uniforms = {
        resolution: gl.getUniformLocation(this.program, 'u_resolution'),
        time: gl.getUniformLocation(this.program, 'u_time'),
        progress: gl.getUniformLocation(this.program, 'u_progress'),
        transition: gl.getUniformLocation(this.program, 'u_transition')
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
      this.dpr = Math.min(window.devicePixelRatio || 1, 1.35);
      const rect = this.container.getBoundingClientRect();
      const w = Math.floor(Math.max(1, rect.width || window.innerWidth) * this.dpr);
      const h = Math.floor(Math.max(1, rect.height || window.innerHeight) * this.dpr);
      if (this.canvas.width !== w || this.canvas.height !== h) {
        this.canvas.width = w;
        this.canvas.height = h;
        this.gl.viewport(0, 0, w, h);
      }
    }

    _finishImmediately() {
      if (this.completed) return;
      this.completed = true;
      this.phase = 'IDLE';
      if (this.canvas) this.canvas.style.display = 'none';
      if (this.canvas) this.canvas.style.pointerEvents = 'none';
      if (typeof this.options.onStateChange === 'function') this.options.onStateChange('READY');
      if (typeof this.options.onComplete === 'function') this.options.onComplete();
    }

    _pacedLoadCurve(t) {
      if (t <= 0) return 0;
      if (t >= 1) return 1;
      if (t < 0.36) return 0.40 * (1 - Math.pow(1 - t / 0.36, 3));
      if (t < 0.68) {
        const u = (t - 0.36) / 0.32;
        return 0.40 + 0.24 * (u * u * (3 - 2 * u));
      }
      return 0.64 + 0.36 * (1 - Math.pow(1 - (t - 0.68) / 0.32, 2.5));
    }

    setProgress(value) {
      this.targetProgress = Math.max(0, Math.min(1, value));
      if (this.reducedMotion) this.progress = this.targetProgress;
      if (!this.gl || this.isUnavailable) return;
      if (this.phase === 'IDLE') {
        this.phase = 'LOADING';
        this.canvas.style.display = 'block';
        this.canvas.style.pointerEvents = 'auto';
        this._startLoop();
      }
    }

    pause() {
      if (this.rafId) cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    complete() {
      if (this.phase === 'TRANSITION' || this.isDestroyed || this.completed) return;
      this.progress = 1.0;
      if (!this.gl || this.isUnavailable || this.reducedMotion) {
        this._finishImmediately();
        return;
      }
      this.targetProgress = 1.0;
      this.transition = 0.0;
      this.phase = 'TRANSITION';
      this.phaseStart = performance.now();
      this.canvas.style.display = 'block';
      if (typeof this.options.onStateChange === 'function') this.options.onStateChange('TRANSITION');
      if (!this.rafId) this._startLoop();
    }

    replay() {
      if (!this.gl || this.isDestroyed) return;
      this.options.autoPlay = true;
      this.progress = 0.0;
      this.targetProgress = 0.0;
      this.transition = 0.0;
      this.phase = 'LOADING';
      this.phaseStart = performance.now();
      this.canvas.style.display = 'block';
      this.canvas.style.pointerEvents = 'auto';
      this.resize();
      if (typeof this.options.onStateChange === 'function') this.options.onStateChange('LOADING');
      if (!this.rafId) this._startLoop();
    }

    _startLoop() {
      if (this.rafId || this.isDestroyed) return;
      const tick = () => {
        if (this.isDestroyed) return;
        this._renderFrame();
        if (this.phase !== 'IDLE') this.rafId = requestAnimationFrame(tick);
        else this.rafId = null;
      };
      this.rafId = requestAnimationFrame(tick);
    }

    _renderFrame() {
      const gl = this.gl;
      const nowMs = performance.now();
      const nowSec = (nowMs - this.startTime) * 0.001;
      const phaseSec = (nowMs - this.phaseStart) * 0.001;

      if (this.phase === 'LOADING') {
        if (this.options.autoPlay) {
          const norm = Math.min(1, phaseSec / Math.max(this.options.loadDuration, 0.25));
          this.progress = this._pacedLoadCurve(norm);
          if (norm >= 1) {
            this.progress = 1.0;
            this.transition = 0.0;
            this.phase = 'TRANSITION';
            this.phaseStart = nowMs;
            if (typeof this.options.onStateChange === 'function') this.options.onStateChange('TRANSITION');
          }
        } else {
          this.progress += (this.targetProgress - this.progress) * 0.14;
          if (Math.abs(this.targetProgress - this.progress) < 0.001) this.progress = this.targetProgress;
        }
      } else if (this.phase === 'TRANSITION') {
        const norm = Math.min(1, phaseSec / Math.max(this.options.transitionDuration, 0.35));
        this.transition = norm;
        if (norm > 0.72) this.canvas.style.pointerEvents = 'none';
        if (norm >= 1) {
          gl.clearColor(0, 0, 0, 0);
          gl.clear(gl.COLOR_BUFFER_BIT);
          this._finishImmediately();
          return;
        }
      }

      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.useProgram(this.program);
      gl.uniform2f(this.uniforms.resolution, this.canvas.width, this.canvas.height);
      gl.uniform1f(this.uniforms.time, nowSec);
      gl.uniform1f(this.uniforms.progress, this.progress);
      gl.uniform1f(this.uniforms.transition, this.transition);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    }

    destroy() {
      this.isDestroyed = true;
      if (this.rafId) cancelAnimationFrame(this.rafId);
      if (this._onResize) window.removeEventListener('resize', this._onResize);
      if (this.gl && this.gl.getExtension('WEBGL_lose_context')) this.gl.getExtension('WEBGL_lose_context').loseContext();
      if (this.canvas && this.canvas.parentNode) this.canvas.parentNode.removeChild(this.canvas);
    }
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = WebGLPaperLoaderTransition;
  } else {
    global.WebGLPaperLoaderTransition = WebGLPaperLoaderTransition;
  }
})(typeof window !== 'undefined' ? window : this);
