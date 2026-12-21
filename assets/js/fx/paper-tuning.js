/**
 * WebGLPaperRadioEffect — Pure 2D WebGL Clean Cut-Paper Radio Search Effect
 * Exported Format: Plain Text (.txt) — paste in <script> or rename to .js
 * Palette: Groundwave paper + ink + signal red
 * Zero grain. Zero dependencies. Transparent overlay — no baked hardware or UI chrome.
 *
 * Usage:
 *   const radioFx = new WebGLPaperRadioEffect(document.querySelector('#radio-search-fx'));
 *   radioFx.setTuning(0.68);       // Optional: 0..1 frequency position, or null for auto-scan
 *   radioFx.triggerPing(0.68, 0.5);
 */

(function (global) {
  const VERTEX_SHADER = `attribute vec2 a_position;
            void main() {
                gl_Position = vec4(a_position, 0.0, 1.0);
            }`;

  const FRAGMENT_SHADER = `precision highp float;

            uniform vec2 u_resolution;
            uniform float u_time;
            uniform float u_stepFps;       // >0 for stop-motion stepping (e.g. 12.0), 0 for smooth 60fps
            uniform float u_speed;
            uniform float u_shadowDepth;   // Controls crisp layer drop shadows & edge lip (zero grain)
            uniform float u_waveHeight;    // Amplitude scale for ribbons & equalizer bars
            uniform float u_scanX;         // Active tuner horizontal position in local units (~ -0.52..0.52)
            uniform float u_lockPulse;     // Fast spring bounce intensity on click or search match (0..1.5)
            uniform vec4 u_pings[3];       // x, y = normalized click/ping pos (0..1), z = start time, w = active
            uniform vec3 u_colorBack;
            uniform vec3 u_colorOuter;
            uniform vec3 u_colorMid;
            uniform vec3 u_colorInner;
            uniform vec3 u_colorCore;

            const float PI = 3.14159265;

            // Deterministic scalar hash strictly for spark trajectory variety (never surface grain)
            float hash1(float n) {
                return fract(sin(n * 127.1 + 311.7) * 43758.5453123);
            }

            // 2D rotation helper
            vec2 rot2(vec2 p, float a) {
                float c = cos(a);
                float s = sin(a);
                return vec2(c * p.x - s * p.y, s * p.x + c * p.y);
            }

            // Exact rounded pill/box SDF for spectrum bars
            float sdRoundBox(vec2 p, vec2 b, float r) {
                vec2 q = abs(p) - b;
                return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
            }

            // Exact capsule segment SDF for the sweeping tuner needle
            float sdCapsule(vec2 p, vec2 a, vec2 b, float r) {
                vec2 pa = p - a;
                vec2 ba = b - a;
                float h = clamp(dot(pa, ba) / max(dot(ba, ba), 0.00001), 0.0, 1.0);
                return length(pa - ba * h) - r;
            }

            // Symmetric left/right circular radio broadcast arcs radiating along +/- X
            float sdArcLR(vec2 p, float halfAngle, float radius, float thickness) {
                vec2 q = vec2(abs(p.y), abs(p.x));
                vec2 sc = vec2(sin(halfAngle), cos(halfAngle));
                float dCenter = (sc.y * q.x > sc.x * q.y)
                    ? length(q - sc * radius)
                    : abs(length(q) - radius);
                return dCenter - thickness;
            }

            // Smooth rounded-end harmonic carrier wave centerline
            float waveCenterY(float x, float t, float freq, float amp, float spd, float spanX, float focusX, float boostAmp) {
                float env = smoothstep(spanX, spanX * 0.42, abs(x));
                float dx = x - focusX;
                float focus = exp(-dx * dx * 13.0);
                float s = sin(x * freq - t * spd) * 0.72 + sin(x * freq * 1.92 + t * spd * 1.38) * 0.28;
                return s * env * (amp + boostAmp * focus) * u_waveHeight;
            }

            // Slope-normalized constant-thickness rounded-end cut-paper wave ribbon SDF
            float sdWaveRibbon(
                vec2 p,
                float t,
                float freq,
                float amp,
                float spd,
                float spanX,
                float halfThick,
                float focusX,
                float boostAmp
            ) {
                float cx = clamp(p.x, -spanX, spanX);
                float y0 = waveCenterY(cx, t, freq, amp, spd, spanX, focusX, boostAmp);
                float y1 = waveCenterY(cx + 0.015, t, freq, amp, spd, spanX, focusX, boostAmp);
                float slope = (y1 - y0) / 0.015;
                float normFix = 1.0 / sqrt(1.0 + slope * slope);

                float endEnv = smoothstep(spanX, spanX * 0.56, abs(cx));
                float thick = halfThick * (0.46 + 0.54 * endEnv);

                float dx = p.x - cx;
                float dy = (p.y - y0) * normFix;
                return length(vec2(dx, dy)) - thick;
            }

            // Crisp flipping flat cut-paper diamond pip SDF
            float sdPaperDiamond(vec2 p, vec2 center, float size, float rotAngle, float flipPhase) {
                vec2 q = rot2(p - center, rotAngle);
                float flipX = abs(cos(flipPhase)) * 0.86 + 0.14;
                q.x /= flipX;
                return (abs(q.x) * 1.24 + abs(q.y) * 0.94 - size) * min(flipX, 1.0) * 0.72;
            }

            // Clean matte cardstock shader — strictly ZERO grain, ZERO speckles, ZERO fibers
            vec3 shadeCleanPaper(
                vec2 p,
                float d,
                float dLit,
                vec3 baseCol,
                float creaseX,
                float creaseAmt,
                float liftCoord,
                float shadowAmt
            ) {
                // Gentle smooth vertical warmth shift so crisp flat layers pop cleanly
                float verticalLift = smoothstep(-0.26, 0.30, liftCoord);
                vec3 col = baseCol * mix(0.95, 1.05, verticalLift);

                // Optional clean origami half-fold split (smooth geometric tone only, zero noise)
                if (creaseAmt > 0.001) {
                    float cDist = p.x - creaseX;
                    float sideShade = smoothstep(-0.008, 0.008, cDist);
                    col *= mix(1.0 + 0.036 * creaseAmt * shadowAmt, 1.0 - 0.044 * creaseAmt * shadowAmt, sideShade);
                    float ridge = exp(-cDist * cDist * 9000.0) * 0.035 * creaseAmt * shadowAmt;
                    col += vec3(ridge);
                }

                // Crisp directional cut-paper edge bevel catching upper-left studio light
                float edgeBand = smoothstep(0.0085, 0.001, abs(d));
                float slope = (dLit - d) * 135.0;
                float litLip = clamp(slope, 0.0, 1.0) * edgeBand * 0.28 * shadowAmt;
                float cutDark = clamp(-slope, 0.0, 1.0) * edgeBand * 0.16 * shadowAmt;
                col = mix(col, min(col * 1.22 + vec3(0.07), vec3(1.0)), litLip);
                col *= (1.0 - cutDark);

                return clamp(col, 0.0, 1.0);
            }

            // Exact Porter-Duff Source-Over with cast shadow masked strictly onto rear paper layers
            void compositePaper(
                inout vec3 accCol,
                inout float accAlpha,
                float d,
                float dShadow,
                float aa,
                vec3 layerCol,
                float shadowStrength,
                float shadowAmt
            ) {
                float shadMask = smoothstep(0.025, -0.005, dShadow) * shadowStrength * clamp(shadowAmt, 0.0, 1.5);
                accCol *= (1.0 - clamp(shadMask, 0.0, 0.70));

                float fill = smoothstep(aa, -aa, d);
                accCol = layerCol * fill + accCol * (1.0 - fill);
                accAlpha = fill + accAlpha * (1.0 - fill);
            }

            void main() {
                vec2 res = max(u_resolution, vec2(1.0));
                // Keep full panoramic wave band cleanly visible across both mobile and desktop viewports
                float scale = min(res.x / 1.85, res.y / 1.02);
                vec2 p = (gl_FragCoord.xy - 0.5 * res) / scale;
                float aa = 1.6 / scale;

                // Stepped stop-motion clock (12 FPS Craft by default) or smooth 60 FPS
                float tBase = u_time * u_speed;
                float t = (u_stepFps > 0.5) ? (floor(tBase * u_stepFps) / u_stepFps) : tBase;

                float sh = u_shadowDepth;
                // Upper-left key light casting crisp paper shadows toward lower-right
                vec2 shadOff = vec2(0.015, -0.017);
                vec2 litOff = vec2(-0.005, 0.006);

                float scanX = u_scanX;
                vec2 beaconCenter = vec2(scanX, 0.0);

                vec3 col = vec3(0.0);
                float alpha = 0.0;

                // ------------------------------------------------------------------
                // Layer 0: Back AM Carrier Wave Ribbon (Deep Paper Stock)
                // ------------------------------------------------------------------
                float backBoost = 0.055 + u_lockPulse * 0.032;
                float dBack = sdWaveRibbon(p, t, 4.6, 0.068, 1.35, 0.78, 0.064, scanX, backBoost);
                float dBackLit = sdWaveRibbon(p + litOff, t, 4.6, 0.068, 1.35, 0.78, 0.064, scanX, backBoost);
                vec3 backCol = shadeCleanPaper(p, dBack, dBackLit, u_colorBack, scanX, 0.0, p.y, sh);
                compositePaper(col, alpha, dBack, 10.0, aa, backCol, 0.0, sh);

                // ------------------------------------------------------------------
                // Layer 1: Expanding Symmetric Cut-Paper Broadcast Arcs
                // ------------------------------------------------------------------
                float dArcs = 10.0;
                float dArcsLit = 10.0;
                float dArcsShad = 10.0;
                float arcAnchorX = scanX * 0.72;
                vec2 arcOrigin = vec2(arcAnchorX, 0.0);

                for (int i = 0; i < 3; i++) {
                    float fi = float(i);
                    float life = fract(t * 0.48 + fi * 0.3333);
                    float env = sin(life * PI);
                    float rad = mix(0.11, 0.36 + u_lockPulse * 0.04, life);
                    float thick = 0.025 * (0.20 + 0.80 * env);
                    float halfAng = mix(0.68, 0.56, life);

                    dArcs = min(dArcs, sdArcLR(p - arcOrigin, halfAng, rad, thick));
                    dArcsLit = min(dArcsLit, sdArcLR(p + litOff - arcOrigin, halfAng, rad, thick));
                    dArcsShad = min(dArcsShad, sdArcLR(p - shadOff - arcOrigin, halfAng, rad, thick));
                }
                vec3 arcsCol = shadeCleanPaper(p, dArcs, dArcsLit, u_colorOuter, arcAnchorX, 0.0, p.y + 0.06, sh);
                compositePaper(col, alpha, dArcs, dArcsShad, aa, arcsCol, 0.34, sh);

                // ------------------------------------------------------------------
                // Layer 2: Mid Livelier FM Wave Ribbon
                // ------------------------------------------------------------------
                float midBoost = 0.085 + u_lockPulse * 0.045;
                float dMid = sdWaveRibbon(p, t, 8.8, 0.055, -2.15, 0.71, 0.032, scanX, midBoost);
                float dMidLit = sdWaveRibbon(p + litOff, t, 8.8, 0.055, -2.15, 0.71, 0.032, scanX, midBoost);
                float dMidShad = sdWaveRibbon(p - shadOff * 0.88, t, 8.8, 0.055, -2.15, 0.71, 0.032, scanX, midBoost);
                vec3 midCol = shadeCleanPaper(p, dMid, dMidLit, u_colorMid, scanX, 0.0, p.y + 0.04, sh);
                compositePaper(col, alpha, dMid, dMidShad, aa, midCol, 0.32, sh);

                // ------------------------------------------------------------------
                // Layer 3: 9 Reactive Cut-Paper Station Spectrum Pill Bars
                // Each bar swells & warms smoothly as the tuner sweeps past it
                // ------------------------------------------------------------------
                for (int i = 0; i < 9; i++) {
                    float fi = float(i);
                    float bx = mix(-0.56, 0.56, fi / 8.0);
                    float distToTune = abs(bx - scanX);
                    float tuneHeat = exp(-distToTune * distToTune * 24.0);

                    float waveMod = 0.65 + 0.35 * sin(t * 3.8 + fi * 0.92) * cos(t * 1.4 - fi * 0.45);
                    float baseH = mix(0.034, 0.145, waveMod) + tuneHeat * (0.092 + u_lockPulse * 0.038);
                    float halfH = baseH * u_waveHeight;
                    float halfW = mix(0.022, 0.030, tuneHeat);
                    vec2 bPos = vec2(bx, 0.0);

                    float dBar = sdRoundBox(p - bPos, vec2(0.001, max(halfH - halfW, 0.001)), halfW);
                    float dBarLit = sdRoundBox(p + litOff - bPos, vec2(0.001, max(halfH - halfW, 0.001)), halfW);
                    float dBarShad = sdRoundBox(p - shadOff * 0.80 - bPos, vec2(0.001, max(halfH - halfW, 0.001)), halfW);

                    vec3 barBase = mix(u_colorOuter, u_colorInner, smoothstep(0.08, 0.82, tuneHeat));
                    vec3 barCol = shadeCleanPaper(p, dBar, dBarLit, barBase, bx, 0.0, p.y * 1.3 + tuneHeat * 0.18, sh);
                    compositePaper(col, alpha, dBar, dBarShad, aa, barCol, 0.28, sh);
                }

                // ------------------------------------------------------------------
                // Layer 4: Sweeping Cut-Paper Tuner Needle + Folded Diamond Flag
                // ------------------------------------------------------------------
                float needleHalfH = 0.22 + u_lockPulse * 0.03;
                float dStem = sdCapsule(p, vec2(scanX, -needleHalfH * 0.86), vec2(scanX, needleHalfH), 0.0115);
                float dStemLit = sdCapsule(p + litOff, vec2(scanX, -needleHalfH * 0.86), vec2(scanX, needleHalfH), 0.0115);
                float dStemShad = sdCapsule(p - shadOff * 0.72, vec2(scanX, -needleHalfH * 0.86), vec2(scanX, needleHalfH), 0.0115);

                // Top folded diamond pointer cap nodding gently when scanning
                vec2 flagCenter = vec2(scanX, needleHalfH + 0.056 + sin(t * 4.5) * 0.006);
                float flagSize = 0.042 * (1.0 + u_lockPulse * 0.22);
                float dFlag = sdPaperDiamond(p, flagCenter, flagSize, 0.0, 0.0);
                float dFlagLit = sdPaperDiamond(p + litOff, flagCenter, flagSize, 0.0, 0.0);
                float dFlagShad = sdPaperDiamond(p - shadOff * 0.72, flagCenter, flagSize, 0.0, 0.0);

                float dTuner = min(dStem, dFlag);
                float dTunerLit = min(dStemLit, dFlagLit);
                float dTunerShad = min(dStemShad, dFlagShad);
                vec3 tunerCol = shadeCleanPaper(p, dTuner, dTunerLit, u_colorInner, scanX, 1.0, p.y * 1.4, sh);
                compositePaper(col, alpha, dTuner, dTunerShad, aa, tunerCol, 0.26, sh);

                // ------------------------------------------------------------------
                // Layer 4.5: Crisp Outer Beacon Halo Ring (Behind Core Heart)
                // ------------------------------------------------------------------
                float haloRad = (0.068 + sin(t * 3.6) * 0.004) * (1.0 + u_lockPulse * 0.24);
                float dHalo = length(p - beaconCenter) - haloRad;
                float dHaloLit = length(p + litOff - beaconCenter) - haloRad;
                float dHaloShad = length(p - shadOff * 0.65 - beaconCenter) - haloRad;
                vec3 haloCol = shadeCleanPaper(p, dHalo, dHaloLit, u_colorOuter, scanX, 0.45, p.y * 1.8, sh);
                compositePaper(col, alpha, dHalo, dHaloShad, aa, haloCol, 0.26, sh);

                // ------------------------------------------------------------------
                // Layer 5: Plump Core Transmitter Dot (Ivory Clean Folded Cutout)
                // ------------------------------------------------------------------
                float coreRad = (0.042 + sin(t * 3.6) * 0.0025) * (1.0 + u_lockPulse * 0.16);
                float dCore = length(p - beaconCenter) - coreRad;
                float dCoreLit = length(p + litOff - beaconCenter) - coreRad;
                float dCoreShad = length(p - shadOff * 0.55 - beaconCenter) - coreRad;
                vec3 coreCol = shadeCleanPaper(p, dCore, dCoreLit, u_colorCore, scanX, 0.70, p.y * 2.0 + 0.08, sh);
                compositePaper(col, alpha, dCore, dCoreShad, aa, coreCol, 0.22, sh);

                // ------------------------------------------------------------------
                // Ambient Rising & Flipping Cut-Paper Signal Diamond Pips
                // ------------------------------------------------------------------
                for (int i = 0; i < 6; i++) {
                    float fi = float(i);
                    float life = fract(t * 0.46 + fi * 0.1667);
                    float env = sin(life * PI);
                    float dirX = (hash1(fi * 3.7 + 1.2) - 0.5) * 0.52;
                    float sideSign = (mod(fi, 2.0) < 0.5) ? 1.0 : -1.0;

                    vec2 sCenter = vec2(
                        scanX * 0.85 + dirX * (0.45 + life * 0.75) + sin(life * 6.0 + fi * 2.1) * 0.045,
                        sideSign * (0.10 + life * 0.30)
                    );
                    float sSize = mix(0.025, 0.013, life) * (0.40 + 0.60 * env);
                    float sRot = fi * 0.8 + life * sideSign * 4.8;
                    float sFlip = life * 8.5 + fi * 1.9;

                    float dPip = sdPaperDiamond(p, sCenter, sSize, sRot, sFlip);
                    float dPipShad = sdPaperDiamond(p - shadOff * 0.45, sCenter, sSize, sRot, sFlip);
                    vec3 pipBase = (mod(fi, 3.0) < 1.0) ? u_colorCore :
                                   ((mod(fi, 3.0) < 2.0) ? u_colorInner : u_colorMid);
                    compositePaper(col, alpha, dPip, dPipShad, aa, pipBase, 0.18, sh);
                }

                // ------------------------------------------------------------------
                // Interactive Station-Lock Sonar Pings (up to 3 overlapping clicks/types)
                // ------------------------------------------------------------------
                for (int j = 0; j < 3; j++) {
                    vec4 pg = u_pings[j];
                    if (pg.w > 0.5) {
                        float rawAge = (u_time - pg.z) * max(u_speed, 0.35);
                        float age = (u_stepFps > 0.5) ? (floor(rawAge * u_stepFps) / u_stepFps) : rawAge;
                        if (age >= 0.0 && age < 1.15) {
                            float pNorm = age / 1.15;
                            float ease = 1.0 - exp(-age * 3.4);
                            vec2 origin = ((pg.xy * res) - 0.5 * res) / scale;

                            // Clean crisp expanding cut-paper sonar ring
                            float rRing = mix(0.035, 0.30, ease);
                            float rThick = 0.018 * (1.0 - pNorm) * smoothstep(0.0, 0.04, age);
                            if (rThick > 0.0005) {
                                float dRing = abs(length(p - origin) - rRing) - rThick;
                                float dRingShad = abs(length(p - shadOff * 0.5 - origin) - rRing) - rThick;
                                compositePaper(col, alpha, dRing, dRingShad, aa, u_colorCore, 0.20, sh);
                            }

                            // 4 fluttering flat-paper diamond pips bursting radially from the ping
                            for (int k = 0; k < 4; k++) {
                                float fk = float(k);
                                float ang = fk * (PI * 0.5) + 0.7854 + float(j) * 0.35;
                                float spd = 0.22 + fk * 0.03;
                                vec2 bPos = origin + vec2(cos(ang), sin(ang)) * spd * ease;
                                float bSize = 0.024 * (1.0 - pNorm * 0.88) * smoothstep(0.0, 0.05, age);
                                float bRot = ang + age * 5.2;
                                float bFlip = age * 10.5 + fk * 1.7 + float(j);
                                float dB = sdPaperDiamond(p, bPos, bSize, bRot, bFlip);
                                vec3 bCol = (mod(fk, 2.0) < 0.5) ? u_colorCore : u_colorInner;
                                compositePaper(col, alpha, dB, 10.0, aa, bCol, 0.0, sh);
                            }
                        }
                    }
                }

                // Pure clean premultiplied flat-paper output (strictly zero dither/grain noise)
                col = min(max(col, vec3(0.0)), vec3(alpha));
                gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
            }`;

  class WebGLPaperRadioEffect {
    constructor(targetElement, options = {}) {
      if (!targetElement) throw new Error('WebGLPaperRadioEffect requires a valid element.');

      this.element = targetElement;
      this.options = Object.assign({
        colorBack: [0.16, 0.24, 0.29],
        colorOuter: [0.84, 0.29, 0.23],
        colorMid: [0.95, 0.5, 0.24],
        colorInner: [0.98, 0.77, 0.28],
        colorCore: [1, 0.96, 0.88],
        speed: 1,
        shadowDepth: 1,
        waveHeight: 1,
        stopMotionFps: 0,
        onStateChange: null
      }, options);

      const style = window.getComputedStyle(this.element);
      if (style.position === 'static') this.element.style.position = 'relative';

      this.canvas = document.createElement('canvas');
      Object.assign(this.canvas.style, {
        position: 'absolute',
        inset: '0',
        width: '100%',
        height: '100%',
        pointerEvents: 'none',
        display: 'block'
      });
      this.element.insertBefore(this.canvas, this.element.firstChild);

      this.startTime = performance.now();
      this.lastFrameTime = this.startTime;
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.scanX = 0.0;
      this.manualTuneNorm = null;
      this.pointerTuneNorm = null;
      this.lockPulse = 0.0;
      this.lockVel = 0.0;
      this.maxPings = 3;
      this.pings = new Float32Array(this.maxPings * 4);
      this.pingIndex = 0;
      this.activeUntil = -1000;
      this.lastReportedState = '';
      this.isDestroyed = false;

      const glOpts = { alpha: true, premultipliedAlpha: true, antialias: true };
      this.gl = this.canvas.getContext('webgl', glOpts) ||
                this.canvas.getContext('experimental-webgl', glOpts);
      if (!this.gl) return;

      this.gl.disable(this.gl.BLEND);
      this._initShaders();
      this._initBuffers();
      this._bindEvents();
      this.resize();
      this._animate();
    }

    _compileShader(type, source) {
      const gl = this.gl;
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        console.error('WebGLPaperRadioEffect shader error:', gl.getShaderInfoLog(shader));
        gl.deleteShader(shader);
        return null;
      }
      return shader;
    }

    _initShaders() {
      const gl = this.gl;
      const vs = this._compileShader(gl.VERTEX_SHADER, VERTEX_SHADER);
      const fs = this._compileShader(gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
      if (!vs || !fs) return;

      this.program = gl.createProgram();
      gl.attachShader(this.program, vs);
      gl.attachShader(this.program, fs);
      gl.linkProgram(this.program);
      gl.useProgram(this.program);

      this.uniforms = {
        resolution: gl.getUniformLocation(this.program, 'u_resolution'),
        time: gl.getUniformLocation(this.program, 'u_time'),
        stepFps: gl.getUniformLocation(this.program, 'u_stepFps'),
        speed: gl.getUniformLocation(this.program, 'u_speed'),
        shadowDepth: gl.getUniformLocation(this.program, 'u_shadowDepth'),
        waveHeight: gl.getUniformLocation(this.program, 'u_waveHeight'),
        scanX: gl.getUniformLocation(this.program, 'u_scanX'),
        lockPulse: gl.getUniformLocation(this.program, 'u_lockPulse'),
        pings: gl.getUniformLocation(this.program, 'u_pings'),
        colorBack: gl.getUniformLocation(this.program, 'u_colorBack'),
        colorOuter: gl.getUniformLocation(this.program, 'u_colorOuter'),
        colorMid: gl.getUniformLocation(this.program, 'u_colorMid'),
        colorInner: gl.getUniformLocation(this.program, 'u_colorInner'),
        colorCore: gl.getUniformLocation(this.program, 'u_colorCore')
      };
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

    _getNormPos(clientX, clientY) {
      const rect = this.element.getBoundingClientRect();
      return {
        x: Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(rect.width, 1))),
        y: Math.max(0, Math.min(1, 1.0 - (clientY - rect.top) / Math.max(rect.height, 1)))
      };
    }

    setTuning(normX) {
      if (normX === null || typeof normX !== 'number' || Number.isNaN(normX)) {
        this.manualTuneNorm = null;
      } else {
        this.manualTuneNorm = Math.max(0, Math.min(1, normX));
      }
    }

    triggerPing(x = null, y = 0.5) {
      const nowMs = performance.now();
      const now = (nowMs - this.startTime) * 0.001;
      const normX = (typeof x === 'number') ? Math.max(0, Math.min(1, x)) : (this.scanX / 1.12 + 0.5);
      const i = this.pingIndex * 4;
      this.pings[i] = normX;
      this.pings[i + 1] = Math.max(0, Math.min(1, y));
      this.pings[i + 2] = now;
      this.pings[i + 3] = 1.0;
      this.pingIndex = (this.pingIndex + 1) % this.maxPings;
      this.lockVel += 8.2;
      this.activeUntil = nowMs + 950;
    }

    _bindEvents() {
      this._onMove = (e) => { this.pointerTuneNorm = this._getNormPos(e.clientX, e.clientY).x; };
      this._onLeave = () => { this.pointerTuneNorm = null; };
      this._onDown = (e) => {
        const p = this._getNormPos(e.clientX, e.clientY);
        this.pointerTuneNorm = p.x;
        this.triggerPing(p.x, p.y);
      };

      this.element.addEventListener('pointermove', this._onMove);
      this.element.addEventListener('pointerleave', this._onLeave);
      this.element.addEventListener('pointerdown', this._onDown);

      if (typeof ResizeObserver !== 'undefined') {
        this.resizeObserver = new ResizeObserver(() => this.resize());
        this.resizeObserver.observe(this.element);
      } else {
        this._onResize = () => this.resize();
        window.addEventListener('resize', this._onResize);
      }
    }

    resize() {
      if (!this.gl) return;
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.floor(this.element.clientWidth * this.dpr));
      const h = Math.max(1, Math.floor(this.element.clientHeight * this.dpr));
      if (this.canvas.width !== w || this.canvas.height !== h) {
        this.canvas.width = w;
        this.canvas.height = h;
        this.gl.viewport(0, 0, w, h);
      }
    }

    _animate() {
      if (this.isDestroyed || !this.gl || !this.program) return;
      if (this.paused) { this.rafId = null; return; }
      const gl = this.gl;
      const rawNow = performance.now();
      const dt = Math.min(Math.max((rawNow - this.lastFrameTime) * 0.001, 0), 0.05);
      this.lastFrameTime = rawNow;
      const now = (rawNow - this.startTime) * 0.001;

      let targetScanX;
      if (this.pointerTuneNorm !== null) {
        targetScanX = (this.pointerTuneNorm - 0.5) * 1.04;
      } else if (this.manualTuneNorm !== null) {
        targetScanX = (this.manualTuneNorm - 0.5) * 1.04;
      } else {
        const sweepT = now * this.options.speed;
        targetScanX = Math.sin(sweepT * 0.62) * 0.44 + Math.sin(sweepT * 1.29) * 0.06;
      }
      targetScanX = Math.max(-0.54, Math.min(0.54, targetScanX));
      this.scanX += (targetScanX - this.scanX) * Math.min(1, dt * 6.0);

      const drawScanX = (this.options.stopMotionFps > 0.5)
        ? Math.round(this.scanX * 44.0) / 44.0
        : this.scanX;

      const accel = -58.0 * this.lockPulse - 8.2 * this.lockVel;
      this.lockVel += accel * dt;
      this.lockPulse = Math.max(-0.20, Math.min(1.4, this.lockPulse + this.lockVel * dt));

      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);

      gl.useProgram(this.program);
      gl.uniform2f(this.uniforms.resolution, this.canvas.width, this.canvas.height);
      gl.uniform1f(this.uniforms.time, now);
      gl.uniform1f(this.uniforms.stepFps, this.options.stopMotionFps);
      gl.uniform1f(this.uniforms.speed, this.options.speed);
      gl.uniform1f(this.uniforms.shadowDepth, this.options.shadowDepth);
      gl.uniform1f(this.uniforms.waveHeight, this.options.waveHeight);
      gl.uniform1f(this.uniforms.scanX, drawScanX);
      gl.uniform1f(this.uniforms.lockPulse, Math.max(0.0, this.lockPulse));
      gl.uniform4fv(this.uniforms.pings, this.pings);
      gl.uniform3fv(this.uniforms.colorBack, this.options.colorBack);
      gl.uniform3fv(this.uniforms.colorOuter, this.options.colorOuter);
      gl.uniform3fv(this.uniforms.colorMid, this.options.colorMid);
      gl.uniform3fv(this.uniforms.colorInner, this.options.colorInner);
      gl.uniform3fv(this.uniforms.colorCore, this.options.colorCore);
      gl.drawArrays(gl.TRIANGLES, 0, 6);

      this.rafId = requestAnimationFrame(() => this._animate());
    }

    setPaused(paused) {
      const next = !!paused;
      if (next === this.paused || this.isDestroyed) return;
      this.paused = next;
      if (next) {
        if (this.rafId) cancelAnimationFrame(this.rafId);
        this.rafId = null;
      } else if (!this.rafId) {
        this.lastFrameTime = performance.now();
        this._animate();
      }
    }

    destroy() {
      this.isDestroyed = true;
      if (this.rafId) cancelAnimationFrame(this.rafId);
      this.element.removeEventListener('pointermove', this._onMove);
      this.element.removeEventListener('pointerleave', this._onLeave);
      this.element.removeEventListener('pointerdown', this._onDown);
      if (this.resizeObserver) this.resizeObserver.disconnect();
      if (this._onResize) window.removeEventListener('resize', this._onResize);
      if (this.canvas.parentNode) this.canvas.parentNode.removeChild(this.canvas);
    }
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = WebGLPaperRadioEffect;
  } else {
    global.WebGLPaperRadioEffect = WebGLPaperRadioEffect;
  }
})(typeof window !== 'undefined' ? window : this);
