/**
 * WebGLPaperFireEffect — Pure 2D WebGL Cartoony Paper Fire Effect
 * Exported Format: Plain Text (.txt) — paste in <script> or rename to .js
 * Paper stock: Groundwave ivory
 * Zero dependencies. Transparent overlay — no baked logs, props, or UI models.
 *
 * Usage:
 *   const fireFx = new WebGLPaperFireEffect(document.querySelector('#fire-box'));
 *   fireFx.triggerGust(0.5, 0.35);
 */

(function (global) {
  const VERTEX_SHADER = `attribute vec2 a_position;
            void main() {
                gl_Position = vec4(a_position, 0.0, 1.0);
            }`;

  const FRAGMENT_SHADER = `precision highp float;

            uniform vec2 u_resolution;
            uniform float u_time;
            uniform float u_stepFps;      // >0 for stop-motion stepping (e.g. 12.0), 0 for smooth 60fps
            uniform float u_speed;
            uniform float u_paperGrain;   // Controls fiber grain, crease depth, drop shadow & deckle
            uniform float u_sway;         // Combined breeze + interactive cursor sway (-1..1.4)
            uniform float u_flare;        // Fast spring flare intensity from click gusts (0..1.5)
            uniform vec4 u_puffs[3];      // x, y = normalized click pos (0..1), z = start time, w = active
            uniform vec3 u_colorSmoke;
            uniform vec3 u_colorOuter;
            uniform vec3 u_colorMid;
            uniform vec3 u_colorInner;
            uniform vec3 u_colorCore;

            const float PI = 3.14159265;

            // Deterministic 2D hash for paper specks and subtle anti-banding dither
            float hash(vec2 p) {
                p = fract(p * vec2(127.1, 311.7));
                p += dot(p, p + 34.23);
                return fract(p.x * p.y);
            }

            // Smooth 2D value noise for mottled cardstock pulp texture
            float vnoise(vec2 p) {
                vec2 i = floor(p);
                vec2 f = fract(p);
                f = f * f * (3.0 - 2.0 * f);
                float a = hash(i);
                float b = hash(i + vec2(1.0, 0.0));
                float c = hash(i + vec2(0.0, 1.0));
                float d = hash(i + vec2(1.0, 1.0));
                return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
            }

            // 2D rotation helper
            vec2 rot2(vec2 p, float a) {
                float c = cos(a);
                float s = sin(a);
                return vec2(c * p.x - s * p.y, s * p.x + c * p.y);
            }

            // Polynomial smooth minimum for rounded organic cartoon joins
            float smin(float a, float b, float k) {
                float h = clamp(0.5 + 0.5 * (b - a) / max(k, 0.0001), 0.0, 1.0);
                return mix(b, a, h) - k * h * (1.0 - h);
            }

            // Smooth subtraction helper for carved curling flame notches
            float smax(float a, float b, float k) {
                return -smin(-a, -b, k);
            }

            // Single chunky cartoony flame teardrop pointing upward from (0, 0) to (0, h)
            float sdTeardrop(vec2 q, float w, float h, float t, float phase, float bendScale) {
                float vH = clamp(q.y / max(h, 0.001), 0.0, 1.2);
                // S-curve whip traveling up the spine while keeping the base planted
                float whip = sin(vH * 4.5 - t * 4.2 + phase) * 0.064 * vH * vH
                           + sin(vH * 8.4 - t * 6.5 + phase * 1.37) * 0.018 * vH * vH;
                q.x -= whip + u_sway * vH * vH * bendScale;

                // Plump rounded bottom cup circle sitting cleanly at y = 0
                float rCup = w * 0.90;
                float dCup = length(q - vec2(0.0, rCup)) - rCup;

                // Tapered slightly concave upper flame silhouette
                float coneStart = w * 0.54;
                float v = clamp((q.y - coneStart) / max(h - coneStart, 0.001), 0.0, 1.0);
                float halfW = w * 0.96 * pow(max(1.0 - v, 0.0001), 1.22);

                float dCone;
                if (q.y >= h) {
                    dCone = length(vec2(q.x, q.y - h));
                } else if (q.y >= coneStart) {
                    // Scaled slightly by 0.85 so SDF slope stays uniform near the taper
                    dCone = (abs(q.x) - halfW) * 0.85;
                } else {
                    dCone = length(vec2(max(abs(q.x) - w * 0.96, 0.0), coneStart - q.y));
                }

                return smin(dCup, dCone, w * 0.34);
            }

            // Full layered cartoon flame silhouette with lively side licks & carved notches
            float sdPaperFlameLayer(
                vec2 p,
                float width,
                float height,
                float t,
                float phase,
                float lickAmp,
                float notchAmp,
                float grainScale
            ) {
                float hBoost = height * (1.0 + u_flare * 0.16);
                float d = sdTeardrop(p, width, hBoost, t, phase, 0.23);

                // Left shoulder curling flame tongue
                float breathL = 0.88 + 0.16 * sin(t * 3.8 + phase);
                vec2 pL = p - vec2(-width * 0.34, hBoost * 0.11);
                pL = rot2(pL, 0.44 + 0.11 * sin(t * 3.1 + phase + 0.6) - u_sway * 0.16);
                float dL = sdTeardrop(pL, width * 0.44 * lickAmp, hBoost * 0.44 * breathL, t * 1.12, phase + 1.9, 0.12);
                d = smin(d, dL, width * 0.12);

                // Right shoulder curling flame tongue (offset phase for playful alternation)
                float breathR = 0.88 + 0.16 * sin(t * 3.4 + phase + 2.3);
                vec2 pR = p - vec2(width * 0.36, hBoost * 0.09);
                pR = rot2(pR, -0.46 + 0.11 * cos(t * 2.8 + phase + 1.4) - u_sway * 0.16);
                float dR = sdTeardrop(pR, width * 0.46 * lickAmp, hBoost * 0.48 * breathR, t * 1.08, phase + 3.4, 0.12);
                d = smin(d, dR, width * 0.12);

                // Alternating rising secondary licks that swell and taper seamlessly
                if (lickAmp > 0.6) {
                    float cycL = fract(t * 0.54 + phase * 0.21);
                    float envL = sin(cycL * PI);
                    if (envL > 0.12) {
                        vec2 qL = p - vec2(-width * (0.46 - cycL * 0.28) + u_sway * cycL * 0.08, hBoost * mix(0.24, 0.72, cycL));
                        qL = rot2(qL, 0.36 - cycL * 0.22 - u_sway * 0.12);
                        float dUpL = sdTeardrop(qL, width * 0.23 * envL, hBoost * 0.24 * envL, t, phase + 4.1, 0.08);
                        d = smin(d, dUpL, width * 0.09);
                    }

                    float cycR = fract(cycL + 0.5);
                    float envR = sin(cycR * PI);
                    if (envR > 0.12) {
                        vec2 qR = p - vec2(width * (0.48 - cycR * 0.30) + u_sway * cycR * 0.08, hBoost * mix(0.22, 0.70, cycR));
                        qR = rot2(qR, -0.38 + cycR * 0.24 - u_sway * 0.12);
                        float dUpR = sdTeardrop(qR, width * 0.24 * envR, hBoost * 0.25 * envR, t, phase + 5.7, 0.08);
                        d = smin(d, dUpR, width * 0.09);
                    }
                }

                // Carved cartoon crescent notches traveling up alternating shoulders
                if (notchAmp > 0.01) {
                    float nL = fract(t * 0.62 + phase * 0.31);
                    float nLR = width * 0.26 * sin(nL * PI) * notchAmp;
                    vec2 nLP = vec2(
                        -width * mix(0.95, 0.34, nL) + u_sway * nL * nL * 0.14,
                        hBoost * mix(0.26, 0.80, nL)
                    );
                    float dNotchL = length(p - nLP) - nLR;

                    float nR = fract(nL + 0.5);
                    float nRR = width * 0.26 * sin(nR * PI) * notchAmp;
                    vec2 nRP = vec2(
                        width * mix(0.96, 0.35, nR) + u_sway * nR * nR * 0.14,
                        hBoost * mix(0.24, 0.78, nR)
                    );
                    float dNotchR = length(p - nRP) - nRR;

                    d = smax(d, -dNotchL, 0.012);
                    d = smax(d, -dNotchR, 0.012);
                }

                // Subtle scissor-cut deckle roughness along cardstock edge
                if (grainScale > 0.01) {
                    float wobble = sin(p.y * 28.0 + phase * 4.3 + t * 0.4) * 0.0020
                                 + (vnoise(p * 34.0 + vec2(phase * 3.7, phase * 1.9)) - 0.5) * 0.0056;
                    d += wobble * grainScale;
                }

                return d;
            }

            // Backmost rising cutout paper smoke cloud column
            float sdPaperSmoke(vec2 p, float t, float grainScale) {
                float d = 10.0;
                for (int i = 0; i < 4; i++) {
                    float fi = float(i);
                    float life = fract(t * 0.30 + fi * 0.25);
                    float env = sin(life * PI);
                    // Slight lazy curl rising above the flame silhouette
                    vec2 center = vec2(
                        sin(life * 5.2 + fi * 1.9) * 0.095 + u_sway * life * life * 0.34,
                        0.42 + life * 0.48 + u_flare * 0.06
                    );
                    float r = mix(0.055, 0.135, smoothstep(0.0, 0.42, life)) * (0.35 + 0.65 * env) * (1.0 - life * 0.18);
                    vec2 q = rot2(p - center, fi * 1.1 + life * 1.4);
                    // Slightly scalloped paper cloud puff
                    float scallop = 1.0 + 0.09 * sin(atan(q.y, q.x) * 5.0 + fi * 2.1);
                    float dPuff = length(q) - r * scallop;
                    d = smin(d, dPuff, 0.036);
                }
                if (grainScale > 0.01) {
                    d += (vnoise(p * 30.0 + vec2(11.3, 4.7)) - 0.5) * 0.0048 * grainScale;
                }
                return d;
            }

            // Flipping paper cutout spark diamond SDF
            float sdPaperSpark(vec2 p, vec2 center, float size, float rotAngle, float flipPhase) {
                vec2 q = rot2(p - center, rotAngle);
                // Squish X smoothly by cos(flipPhase) to emulate a 2D paper chip flipping in 3D
                float flipX = abs(cos(flipPhase)) * 0.86 + 0.14;
                q.x /= flipX;
                return (abs(q.x) * 1.48 + abs(q.y) * 0.92 - size) * min(flipX, 1.0) * 0.72;
            }

            // Shade a flat paper layer with pulp fibers, diagonal speckles, crease fold & die-cut bevel
            vec3 shadePaperLayer(
                vec2 p,
                float d,
                float dLit,
                vec3 baseCol,
                float layerSeed,
                float creaseOffset,
                float heightNorm,
                float grainAmt
            ) {
                // Soft vertical warmth shift so flame tips pop crisply above the base
                float tipLift = smoothstep(-0.04, 0.62, heightNorm);
                vec3 col = baseCol * mix(0.92, 1.08, tipLift);

                // 1. Folded-paper vertical center crease catching studio light from left
                float creaseDist = p.x - creaseOffset - u_sway * max(heightNorm, 0.0) * 0.09;
                float sideShade = smoothstep(-0.012, 0.012, creaseDist);
                col *= mix(1.0 + 0.055 * grainAmt, 1.0 - 0.068 * grainAmt, sideShade);
                float creaseRidge = exp(-creaseDist * creaseDist * 6500.0) * 0.055 * grainAmt;
                col += vec3(creaseRidge);

                // 2. Heavy construction-paper grain, subtle fibers & specks
                vec2 texCoord = p * 42.0 + vec2(layerSeed * 7.3, layerSeed * 13.1);
                float tooth = vnoise(texCoord) - 0.5;
                float fine = hash(floor(p * 180.0 + layerSeed * 17.0)) - 0.5;
                float fibers = sin((p.x * 1.35 + p.y) * 145.0 + tooth * 5.2) * 0.5 + 0.5;
                float fiberMask = smoothstep(0.76, 0.98, fibers) * 0.032;
                float speck = smoothstep(0.955, 0.995, hash(floor(p * 140.0 + layerSeed * 9.0))) * 0.055;
                col *= 1.0 + (tooth * 0.085 + fine * 0.042 + fiberMask - speck) * grainAmt;

                // 3. Die-cut exposed cardstock edge rim (lit upper-left lip / darker cut underside)
                float edgeBand = smoothstep(0.011, 0.001, abs(d));
                float slope = (dLit - d) * 120.0;
                float litLip = clamp(slope, 0.0, 1.0) * edgeBand * 0.34 * grainAmt;
                float cutDark = clamp(-slope, 0.0, 1.0) * edgeBand * 0.22 * grainAmt;
                col = mix(col, min(col * 1.28 + vec3(0.08), vec3(1.0)), litLip);
                col *= (1.0 - cutDark);

                return clamp(col, 0.0, 1.0);
            }

            // Exact Porter-Duff Source-Over compositing with cast shadow masked onto rear paper only
            void compositePaper(
                inout vec3 accCol,
                inout float accAlpha,
                float d,
                float dShadow,
                float aa,
                vec3 layerCol,
                float shadowStrength,
                float grainAmt
            ) {
                // Shadow strictly darkens already-drawn layers (zero floating grey halo on empty background)
                float shadMask = smoothstep(0.028, -0.006, dShadow) * shadowStrength * clamp(grainAmt, 0.2, 1.6);
                accCol *= (1.0 - shadMask);

                float fill = smoothstep(aa, -aa, d);
                accCol = layerCol * fill + accCol * (1.0 - fill);
                accAlpha = fill + accAlpha * (1.0 - fill);
            }

            void main() {
                vec2 res = max(u_resolution, vec2(1.0));
                float minDim = min(res.x, res.y);
                float scale = minDim * 0.88;
                // Anchor flame comfortably near bottom center leaving clean headspace for smoke & sparks
                vec2 p = vec2(
                    (gl_FragCoord.x - 0.5 * res.x) / scale,
                    (gl_FragCoord.y - 0.14 * res.y) / scale
                );
                float aa = 1.65 / scale;

                // Stop-motion stepped clock ("on twos" at 12 FPS by default, or silky smooth if 0)
                float tBase = u_time * u_speed;
                float t = (u_stepFps > 0.5) ? (floor(tBase * u_stepFps) / u_stepFps) : tBase;

                float g = u_paperGrain;
                // Upper-left studio key light casting subtle cardstock shadows toward lower-right
                vec2 shadOff = vec2(0.017, -0.019);
                vec2 litOff = vec2(-0.006, 0.007);

                vec3 col = vec3(0.0);
                float alpha = 0.0;

                // ------------------------------------------------------------------
                // Layer 0: Backmost Rising Paper Smoke Puffs
                // ------------------------------------------------------------------
                float dSmoke = sdPaperSmoke(p, t, g);
                float dSmokeLit = sdPaperSmoke(p + litOff, t, g);
                vec3 smokeCol = shadePaperLayer(p, dSmoke, dSmokeLit, u_colorSmoke, 1.0, 0.01, p.y - 0.25, g);
                compositePaper(col, alpha, dSmoke, 10.0, aa, smokeCol, 0.0, g);

                // ------------------------------------------------------------------
                // Layer 1: Outer Bold Flame Cutout (Crimson / Deep Stock)
                // ------------------------------------------------------------------
                float d1 = sdPaperFlameLayer(p, 0.275, 0.65, t * 1.02, 0.4, 1.0, 1.0, g);
                float d1Lit = sdPaperFlameLayer(p + litOff, 0.275, 0.65, t * 1.02, 0.4, 1.0, 1.0, g);
                float d1Shad = sdPaperFlameLayer(p - shadOff, 0.275, 0.65, t * 1.02, 0.4, 1.0, 1.0, g);
                vec3 col1 = shadePaperLayer(p, d1, d1Lit, u_colorOuter, 2.0, -0.012, p.y, g);
                compositePaper(col, alpha, d1, d1Shad, aa, col1, 0.36, g);

                // ------------------------------------------------------------------
                // Layer 2: Mid Vibrant Flame Cutout (Tangerine Stock)
                // ------------------------------------------------------------------
                vec2 p2 = p - vec2(0.0, 0.015);
                float d2 = sdPaperFlameLayer(p2, 0.212, 0.51, t * 1.16, 2.1, 0.96, 0.85, g);
                float d2Lit = sdPaperFlameLayer(p2 + litOff, 0.212, 0.51, t * 1.16, 2.1, 0.96, 0.85, g);
                float d2Shad = sdPaperFlameLayer(p2 - shadOff * 0.92, 0.212, 0.51, t * 1.16, 2.1, 0.96, 0.85, g);
                vec3 col2 = shadePaperLayer(p2, d2, d2Lit, u_colorMid, 3.0, 0.008, p2.y, g);
                compositePaper(col, alpha, d2, d2Shad, aa, col2, 0.34, g);

                // ------------------------------------------------------------------
                // Layer 3: Inner Warm Flame Cutout (Marigold / Amber Stock)
                // ------------------------------------------------------------------
                vec2 p3 = p - vec2(0.0, 0.030);
                float d3 = sdPaperFlameLayer(p3, 0.148, 0.37, t * 1.28, 4.2, 0.78, 0.45, g);
                float d3Lit = sdPaperFlameLayer(p3 + litOff, 0.148, 0.37, t * 1.28, 4.2, 0.78, 0.45, g);
                float d3Shad = sdPaperFlameLayer(p3 - shadOff * 0.82, 0.148, 0.37, t * 1.28, 4.2, 0.78, 0.45, g);
                vec3 col3 = shadePaperLayer(p3, d3, d3Lit, u_colorInner, 4.0, -0.005, p3.y, g);
                compositePaper(col, alpha, d3, d3Shad, aa, col3, 0.28, g);

                // ------------------------------------------------------------------
                // Layer 4: Plump Core Heart Cutout (Warm Cream Ivory Stock)
                // ------------------------------------------------------------------
                vec2 p4 = p - vec2(0.0, 0.044);
                float d4 = sdTeardrop(p4, 0.088, 0.21 * (1.0 + u_flare * 0.12), t * 1.4, 5.5, 0.11);
                float d4Lit = sdTeardrop(p4 + litOff, 0.088, 0.21 * (1.0 + u_flare * 0.12), t * 1.4, 5.5, 0.11);
                float d4Shad = sdTeardrop(p4 - shadOff * 0.72, 0.088, 0.21 * (1.0 + u_flare * 0.12), t * 1.4, 5.5, 0.11);
                vec3 col4 = shadePaperLayer(p4, d4, d4Lit, u_colorCore, 5.0, 0.0, p4.y * 1.5, g * 0.7);
                compositePaper(col, alpha, d4, d4Shad, aa, col4, 0.22, g);

                // ------------------------------------------------------------------
                // Ambient Rising & Flipping Paper Spark Chips
                // ------------------------------------------------------------------
                for (int i = 0; i < 6; i++) {
                    float fi = float(i);
                    float life = fract(t * 0.50 + fi * 0.1667);
                    float env = sin(life * PI);
                    float spread = (hash(vec2(fi * 3.1, 1.7)) - 0.5) * 0.42;
                    vec2 sCenter = vec2(
                        spread * (0.35 + life * 0.95) + sin(life * 7.5 + fi * 2.4) * 0.06 + u_sway * life * life * 0.36,
                        0.18 + life * 0.72
                    );
                    float sSize = mix(0.032, 0.016, life) * (0.55 + 0.45 * env);
                    float sRot = fi * 0.9 + life * (mod(fi, 2.0) < 0.5 ? 5.2 : -5.6);
                    float sFlip = life * 9.5 + fi * 1.7;

                    float dSp = sdPaperSpark(p, sCenter, sSize, sRot, sFlip);
                    float dSpShad = sdPaperSpark(p - shadOff * 0.55, sCenter, sSize, sRot, sFlip);
                    vec3 sparkBase = (mod(fi, 3.0) < 1.0) ? u_colorCore :
                                     ((mod(fi, 3.0) < 2.0) ? u_colorInner : u_colorMid);
                    vec3 sparkCol = mix(sparkBase, vec3(1.0), 0.10 * smoothstep(0.01, 0.0, abs(dSp)));
                    compositePaper(col, alpha, dSp, dSpShad, aa, sparkCol, 0.20, g);
                }

                // ------------------------------------------------------------------
                // Interactive Click Gust Burst Sparks (up to 3 overlapping gusts)
                // ------------------------------------------------------------------
                for (int j = 0; j < 3; j++) {
                    vec4 pf = u_puffs[j];
                    if (pf.w > 0.5) {
                        float rawAge = (u_time - pf.z) * max(u_speed, 0.4);
                        float age = (u_stepFps > 0.5) ? (floor(rawAge * u_stepFps) / u_stepFps) : rawAge;
                        if (age >= 0.0 && age < 1.35) {
                            float pNorm = age / 1.35;
                            vec2 origin = vec2(
                                (pf.x * res.x - 0.5 * res.x) / scale,
                                (pf.y * res.y - 0.14 * res.y) / scale
                            );
                            for (int k = 0; k < 4; k++) {
                                float fk = float(k);
                                float ang = mix(-1.1, 1.1, (fk + 0.5) / 4.0) + (float(j) - 1.0) * 0.18;
                                float spd = 0.28 + fk * 0.07;
                                float ease = 1.0 - exp(-age * 3.1);
                                vec2 burstPos = origin + vec2(
                                    sin(ang) * spd * ease + u_sway * age * 0.24,
                                    cos(ang) * spd * ease * 1.15 + age * 0.18
                                );
                                float bSize = 0.030 * (1.0 - pNorm * 0.85) * smoothstep(0.0, 0.06, age);
                                float bRot = ang + age * (mod(fk, 2.0) < 0.5 ? 6.5 : -6.2);
                                float bFlip = age * 11.0 + fk * 2.1 + float(j);
                                float dB = sdPaperSpark(p, burstPos, bSize, bRot, bFlip);
                                vec3 bCol = (mod(fk, 2.0) < 0.5) ? u_colorCore : u_colorInner;
                                compositePaper(col, alpha, dB, 10.0, aa, bCol, 0.0, g);
                            }
                        }
                    }
                }

                // Subtle anti-banding dither strictly inside painted paper regions
                float dither = (hash(floor(gl_FragCoord.xy)) - 0.5) * 0.004;
                col = max(col + dither * smoothstep(0.0, 0.04, alpha), vec3(0.0));
                col = min(col, vec3(alpha));

                gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
            }`;

  class WebGLPaperFireEffect {
    constructor(targetElement, options = {}) {
      if (!targetElement) throw new Error('WebGLPaperFireEffect requires a valid element.');

      this.element = targetElement;
      this.options = Object.assign({
        colorSmoke: [0.22, 0.19, 0.2],
        colorOuter: [0.85, 0.22, 0.16],
        colorMid: [0.95, 0.45, 0.14],
        colorInner: [0.98, 0.72, 0.17],
        colorCore: [1, 0.95, 0.82],
        speed: 1.05,
        paperGrain: 0,
        sway: -0.1,
        stopMotionFps: 12,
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
      this.cursorSway = 0.0;
      this.targetCursorSway = 0.0;
      this.flare = 0.0;
      this.flareVel = 0.0;
      this.maxPuffs = 3;
      this.puffs = new Float32Array(this.maxPuffs * 4);
      this.puffIndex = 0;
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
        console.error('WebGLPaperFireEffect shader error:', gl.getShaderInfoLog(shader));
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
        paperGrain: gl.getUniformLocation(this.program, 'u_paperGrain'),
        sway: gl.getUniformLocation(this.program, 'u_sway'),
        flare: gl.getUniformLocation(this.program, 'u_flare'),
        puffs: gl.getUniformLocation(this.program, 'u_puffs'),
        colorSmoke: gl.getUniformLocation(this.program, 'u_colorSmoke'),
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

    triggerGust(x = 0.5, y = 0.35) {
      const nowMs = performance.now();
      const now = (nowMs - this.startTime) * 0.001;
      const i = this.puffIndex * 4;
      this.puffs[i] = Math.max(0, Math.min(1, x));
      this.puffs[i + 1] = Math.max(0, Math.min(1, y));
      this.puffs[i + 2] = now;
      this.puffs[i + 3] = 1.0;
      this.puffIndex = (this.puffIndex + 1) % this.maxPuffs;
      this.flareVel += 7.5;
      this.activeUntil = nowMs + 1100;
    }

    _bindEvents() {
      this._onMove = (e) => {
        const p = this._getNormPos(e.clientX, e.clientY);
        this.targetCursorSway = (p.x - 0.5) * 1.15;
      };
      this._onLeave = () => { this.targetCursorSway = 0.0; };
      this._onDown = (e) => {
        const p = this._getNormPos(e.clientX, e.clientY);
        this.targetCursorSway = (p.x - 0.5) * 1.15;
        this.triggerGust(p.x, p.y);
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

      this.cursorSway += (this.targetCursorSway - this.cursorSway) * Math.min(1, dt * 6.5);
      const combinedSway = Math.max(-1.4, Math.min(1.4, this.options.sway + this.cursorSway));
      const accel = -52.0 * this.flare - 7.8 * this.flareVel;
      this.flareVel += accel * dt;
      this.flare = Math.max(-0.25, Math.min(1.4, this.flare + this.flareVel * dt));

      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);

      gl.useProgram(this.program);
      gl.uniform2f(this.uniforms.resolution, this.canvas.width, this.canvas.height);
      gl.uniform1f(this.uniforms.time, now);
      gl.uniform1f(this.uniforms.stepFps, this.options.stopMotionFps);
      gl.uniform1f(this.uniforms.speed, this.options.speed);
      gl.uniform1f(this.uniforms.paperGrain, this.options.paperGrain);
      gl.uniform1f(this.uniforms.sway, combinedSway);
      gl.uniform1f(this.uniforms.flare, Math.max(0.0, this.flare));
      gl.uniform4fv(this.uniforms.puffs, this.puffs);
      gl.uniform3fv(this.uniforms.colorSmoke, this.options.colorSmoke);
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
    module.exports = WebGLPaperFireEffect;
  } else {
    global.WebGLPaperFireEffect = WebGLPaperFireEffect;
  }
})(typeof window !== 'undefined' ? window : this);
