/**
 * WebGLPaperConnectionFire — Multi-Mode Cut-Paper Connection Strength Fire
 * Exported Format: Plain Text (.txt) — paste inside <script> or rename to .js
 * Palette: Groundwave paper + ink + signal red • Smooth 60 FPS • Zero grain • Zero dependencies
 *
 * Modes: 'offline' | 'weak' | 'fair' | 'strong' | 'peak'
 *
 * Usage:
 *   const signalFire = new WebGLPaperConnectionFire(
 *     document.getElementById('connectionFire'),
 *     { mode: 'strong' }
 *   );
 *   signalFire.setMode('peak');        // Switch mode smoothly
 *   signalFire.setStrength(0.65);      // Or drive continuously from 0..1
 *   signalFire.startShowcase(2800);    // Auto-cycle through all 5 modes
 *   signalFire.destroy();              // Cleanup
 */

(function (global) {
  const VERTEX_SHADER_SOURCE = `attribute vec2 a_position;
            void main() {
                gl_Position = vec4(a_position, 0.0, 1.0);
            }`;

  const FRAGMENT_SHADER_SOURCE = `precision highp float;

            uniform vec2  u_resolution;
            uniform float u_time;
            uniform float u_strength;  // Smoothed connection strength [0.0 .. 1.0]
            uniform float u_sputter;   // Mode-driven instability (highest in 'weak')
            uniform float u_surge;     // Mode-change ignition pulse [0.0 .. 1.0]

            const float PI  = 3.14159265;
            const float TAU = 6.28318531;

            // Fixed Studio Coral flat-cut cardstock palette (strictly zero grain)
            const vec3 COLOR_SMOKE_DARK  = vec3(0.486, 0.459, 0.396);
            const vec3 COLOR_SMOKE_LIGHT = vec3(0.729, 0.694, 0.612);
            const vec3 COLOR_OUTER = vec3(0.690, 0.263, 0.114); // Groundwave signal red
            const vec3 COLOR_MID   = vec3(0.788, 0.396, 0.180); // Warm ember
            const vec3 COLOR_INNER = vec3(0.937, 0.663, 0.318); // Light amber
            const vec3 COLOR_CORE  = vec3(0.957, 0.945, 0.906); // Paper ivory

            // Rotate 2D vector CCW by radians
            vec2 rot2(vec2 p, float a) {
                float c = cos(a);
                float s = sin(a);
                return vec2(c * p.x - s * p.y, s * p.x + c * p.y);
            }

            // Smooth polynomial union for sculpted scissor-cut paper silhouettes
            float smin(float a, float b, float k) {
                float h = clamp(0.5 + 0.5 * (b - a) / max(k, 0.0001), 0.0, 1.0);
                return mix(b, a, h) - k * h * (1.0 - h);
            }

            // Smooth polynomial subtraction for crisp carved flame edge curls
            float smax(float a, float b, float k) {
                return -smin(-a, -b, k);
            }

            // Exact rounded box SDF (used for tumbling cut-paper sparks & updraft streaks)
            float sdRoundBox(vec2 p, vec2 b, float r) {
                float rr = min(r, min(b.x, b.y));
                vec2 q = abs(p) - (b - vec2(rr));
                return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - rr;
            }

            // Driver-safe anti-aliased SDF coverage
            float fillMask(float d, float aa) {
                return 1.0 - smoothstep(-aa, aa, d);
            }

            // Clean flat-cut cardstock shading (zero grain)
            vec3 shadeFlat(vec3 baseCol, vec2 p) {
                float grad = smoothstep(-0.34, 0.36, p.y - p.x * 0.24);
                return clamp(baseCol * mix(0.92, 1.08, grad), 0.0, 1.0);
            }

            // Premultiplied Source-Over composite
            void overLayer(inout vec3 accCol, inout float accAlpha, vec3 layerCol, float cov) {
                float c = clamp(cov, 0.0, 1.0);
                accCol = layerCol * c + accCol * (1.0 - c);
                accAlpha = c + accAlpha * (1.0 - c);
            }

            // Sculpted teardrop flame tongue with a lush round belly & hooked S-curve tip
            float sdTeardropTongue(vec2 q, float height, float halfWidth, float swayAmp, float freq, float phase, float curlBias, float time) {
                if (height < 0.004 || halfWidth < 0.004) return 1.0;

                // Plump circular belly at base
                float rBelly = min(halfWidth * 0.94, height * 0.34);
                float dBelly = length(q - vec2(0.0, rBelly)) - rBelly;

                // Normalized height along the sculpted tongue
                float t = clamp(q.y / height, 0.0, 1.0);

                // Fluid S-wave centerline + gentle icon-like tip hook
                float w1 = sin(t * 3.85 - time * freq + phase);
                float w2 = sin(t * 7.20 - time * freq * 1.44 + phase * 1.61);
                float cx = (w1 * 0.72 + w2 * 0.28) * swayAmp * pow(t, 1.30) + curlBias * pow(t, 1.85);

                // Classic teardrop width profile: full belly peaking at t~0.30, crisp tapered point at t=1.0
                float env = pow(max(t, 0.0001), 0.44) * pow(max(1.0 - t, 0.0), 0.94) * 2.18;
                float w = halfWidth * env;

                float yMid = height * 0.5;
                vec2 dVec = vec2(abs(q.x - cx) - w, max(0.0, abs(q.y - yMid) - height * 0.5));
                float dBody = (length(max(dVec, 0.0)) + min(max(dVec.x, dVec.y), 0.0)) * 0.78;

                return smin(dBelly, dBody, rBelly * 0.42);
            }

            // Iconic multi-plume paper flame silhouette (central spire + curving side licks + carved curls)
            float sdFlameComposite(vec2 p, vec2 basePos, float scale, float s, float sputterMul, float time, float phase) {
                vec2 q = p - basePos;
                float fireVis = smoothstep(0.02, 0.14, s);
                if (fireVis < 0.001) return 1.0;

                // Generous icon-filling proportions across Weak -> Fair -> Strong -> Peak
                float hMain = mix(0.24, 0.68, pow(s, 0.80)) * scale * fireVis * sputterMul;
                float wMain = mix(0.11, 0.245, pow(s, 0.68)) * scale * fireVis * (0.86 + 0.14 * sputterMul);
                float freq  = mix(4.2, 8.8, s);
                float sway  = mix(0.045, 0.072, s) * scale + u_sputter * 0.042 * sin(time * 13.5 + phase);

                // Subtle nervous lateral twitch in Weak mode
                float twitchX = u_sputter * 0.032 * sin(time * 9.8 + sin(time * 4.4)) * clamp(q.y / max(hMain, 0.05), 0.0, 1.0);
                vec2 qMain = vec2(q.x - twitchX, q.y);

                // Slight playful curl on the main tip
                float mainCurl = sin(time * (freq * 0.45) + phase) * 0.028 * scale * smoothstep(0.15, 0.9, s);
                float d = sdTeardropTongue(qMain, hMain, wMain, sway, freq, phase, mainCurl, time);

                // Curving asymmetric side licks blossom gracefully from Fair -> Strong -> Peak
                float wingAmt = smoothstep(0.28, 0.92, s);
                if (wingAmt > 0.005) {
                    float wHL = hMain * mix(0.46, 0.66, smoothstep(0.40, 1.0, s)) * wingAmt;
                    float wHR = hMain * mix(0.40, 0.58, smoothstep(0.40, 1.0, s)) * wingAmt;
                    float wW  = wMain * mix(0.44, 0.54, smoothstep(0.40, 1.0, s)) * wingAmt;
                    float spread = wMain * mix(0.42, 0.56, wingAmt);

                    // Left lick flares out then curls subtly back inward
                    vec2 qL = rot2(q - vec2(-spread, hMain * 0.08), -mix(0.30, 0.42, wingAmt));
                    float dL = sdTeardropTongue(qL, wHL, wW, sway * 0.72, freq * 1.12, phase + 2.0, 0.038 * scale, time);

                    // Right lick sits slightly lower for handcrafted asymmetry
                    vec2 qR = rot2(q - vec2(spread * 0.96, hMain * 0.05), mix(0.28, 0.40, wingAmt));
                    float dR = sdTeardropTongue(qR, wHR, wW * 0.94, sway * 0.72, freq * 1.05, phase + 4.2, -0.034 * scale, time);

                    d = smin(d, min(dL, dR), 0.048 * scale);
                }

                // Crisp scissor-cut rising edge curls along the upper flanks (Fair -> Peak)
                float notchAmt = smoothstep(0.34, 0.86, s) * step(0.58, scale);
                if (notchAmt > 0.01) {
                    for (int i = 0; i < 2; i++) {
                        float fi = float(i);
                        float side = (i == 0) ? 1.0 : -1.0;
                        float cyc = fract(time * mix(0.55, 1.15, s) + fi * 0.5 + phase * 0.17);
                        float ny = mix(hMain * 0.26, hMain * 0.92, cyc);
                        float nx = side * wMain * mix(1.06, 0.50, cyc);
                        float nr = wMain * mix(0.28, 0.13, cyc) * notchAmt;
                        vec2 pn = (q - vec2(nx, ny)) * vec2(1.0, 0.72);
                        float dNotch = length(pn) - nr;
                        d = smax(d, -dNotch, 0.024 * scale);
                    }
                }

                return d;
            }

            void main() {
                vec2 res = max(u_resolution, vec2(1.0));
                float minDim = min(res.x, res.y);
                vec2 p = (gl_FragCoord.xy - res * 0.5) / minDim;

                if (length(p) > 0.54) {
                    gl_FragColor = vec4(0.0);
                    return;
                }

                float aa = 1.45 / minDim;
                float s = clamp(u_strength, 0.0, 1.0);
                float t = u_time;

                // Mode-sensitive flicker modulation (nervous sputter in Weak, buoyant roar in Peak)
                float sputterWave = 0.5 + 0.5 * sin(t * 14.5) * cos(t * 8.7 + 1.1);
                float sputterDip = 1.0 - u_sputter * (0.28 * pow(sputterWave, 2.2) + 0.10 * sin(t * 21.0));
                float roarPulse = 1.0 + 0.036 * sin(t * mix(4.2, 10.6, s)) * smoothstep(0.2, 0.9, s);
                float flameScaleMul = clamp(sputterDip * roarPulse, 0.58, 1.12);

                // Vertically centered icon anchor that lifts slightly when small
                vec2 basePos = vec2(0.0, mix(-0.18, -0.35, smoothstep(0.05, 0.95, s)));
                vec2 shOff   = vec2(0.015, -0.018);

                vec3 col = vec3(0.0);
                float alpha = 0.0;

                // ----------------------------------------------------------------
                // 1. FLAT CUT-PAPER RADIANT HALO & MODE-UPGRADE BURST RING
                // ----------------------------------------------------------------
                float haloVis = smoothstep(0.22, 1.0, s);
                if (haloVis > 0.005) {
                    vec2 haloCenter = vec2(0.0, mix(-0.04, -0.01, s));
                    float rHalo1 = mix(0.20, 0.42, haloVis) * (1.0 + 0.035 * sin(t * 5.0));
                    float dHalo1 = length(p - haloCenter) - rHalo1;
                    overLayer(col, alpha, COLOR_OUTER, fillMask(dHalo1, aa * 2.2) * 0.14 * haloVis);

                    float rHalo2 = mix(0.13, 0.29, haloVis) * (1.0 + 0.04 * cos(t * 6.2));
                    float dHalo2 = length(p - (haloCenter + vec2(0.0, -0.03))) - rHalo2;
                    overLayer(col, alpha, COLOR_MID, fillMask(dHalo2, aa * 2.0) * 0.15 * smoothstep(0.48, 1.0, s));
                }

                // Subtle expanding paper ring when upgrading modes or pulsing at Peak
                float burstVis = max(u_surge, smoothstep(0.88, 1.0, s) * 0.65);
                if (burstVis > 0.01) {
                    float bPhase = (u_surge > 0.04) ? (1.0 - u_surge) : fract(t * 0.68);
                    float easeB = 1.0 - pow(max(1.0 - bPhase, 0.0), 2.3);
                    float rRing = mix(0.24, 0.47, easeB);
                    float wRing = mix(0.016, 0.003, easeB);
                    float fadeB = (1.0 - smoothstep(0.35, 1.0, bPhase)) * smoothstep(0.0, 0.08, bPhase) * burstVis;
                    float dRing = abs(length(p - vec2(0.0, -0.02)) - rRing) - wRing;
                    overLayer(col, alpha, mix(COLOR_INNER, COLOR_CORE, 0.55), fillMask(dRing, aa) * fadeB * 0.72);
                }

                // Crisp vertical updraft streaks in Strong & Peak modes
                float streakVis = smoothstep(0.68, 1.0, s);
                if (streakVis > 0.01) {
                    for (int i = 0; i < 4; i++) {
                        float fi = float(i);
                        float side = (mod(fi, 2.0) < 0.5) ? -1.0 : 1.0;
                        float lane = floor(fi * 0.5);
                        float cyc = fract(t * (0.95 + lane * 0.25) + fi * 0.23);
                        float sx = side * (0.24 + lane * 0.08 + 0.018 * sin(fi * 2.4 + t * 3.0));
                        float sy = mix(-0.26, 0.40, cyc);
                        float halfL = mix(0.025, 0.072, streakVis) * sin(cyc * PI);
                        float halfW = 0.0055 + 0.002 * streakVis;
                        float fade = sin(cyc * PI) * streakVis * 0.62;
                        float dStr = sdRoundBox(p - vec2(sx, sy), vec2(halfW, max(halfW, halfL)), halfW);
                        vec3 strCol = (lane < 0.5) ? COLOR_CORE : COLOR_INNER;
                        overLayer(col, alpha, strCol, fillMask(dStr, aa * 1.4) * fade);
                    }
                }

                // ----------------------------------------------------------------
                // 2. CURLING CUT-PAPER SMOKE PUFFS & COOLING EMBER (OFFLINE & WEAK)
                // ----------------------------------------------------------------
                float smokeVis = 1.0 - smoothstep(0.16, 0.42, s);
                if (smokeVis > 0.005) {
                    for (int i = 0; i < 4; i++) {
                        float fi = float(i);
                        float cyc = fract(t * 0.28 + fi * 0.25);
                        float sy = mix(-0.14, 0.36, cyc);
                        float sx = sin(cyc * 5.0 + fi * 1.9) * mix(0.020, 0.105, cyc);
                        float rad = mix(0.036, 0.088, sin(cyc * PI)) * mix(1.0, 0.72, s);
                        float puffFade = smoothstep(0.0, 0.16, cyc) * (1.0 - smoothstep(0.58, 1.0, cyc)) * smokeVis;

                        float dPuff = min(
                            length(p - vec2(sx, sy)) - rad,
                            length(p - vec2(sx + rad * 0.52, sy - rad * 0.20)) - rad * 0.72
                        );
                        float dPuffSh = min(
                            length(p - shOff * 0.7 - vec2(sx, sy)) - rad,
                            length(p - shOff * 0.7 - vec2(sx + rad * 0.52, sy - rad * 0.20)) - rad * 0.72
                        );
                        overLayer(col, alpha, vec3(0.012, 0.016, 0.022), fillMask(dPuffSh, aa * 2.2) * puffFade * 0.28);
                        vec3 puffCol = shadeFlat(mix(COLOR_SMOKE_DARK, COLOR_SMOKE_LIGHT, 0.58 - cyc * 0.35), p);
                        overLayer(col, alpha, puffCol, fillMask(dPuff, aa) * puffFade * 0.88);
                    }
                }

                // Cooling ember droplet in Offline mode (fades out cleanly as Weak ignites)
                float offlineAmt = 1.0 - smoothstep(0.02, 0.18, s);
                if (offlineAmt > 0.005) {
                    float emberPulse = 0.5 + 0.5 * sin(t * 2.4);
                    vec2 ep = p - vec2(0.0, -0.18);
                    float dEmbSh = sdTeardropTongue(ep - shOff * 0.75, 0.21, 0.095, 0.010, 2.0, 0.0, 0.0, t);
                    overLayer(col, alpha, vec3(0.010, 0.014, 0.020), fillMask(dEmbSh, aa * 2.4) * 0.40 * offlineAmt);

                    float dEmb = sdTeardropTongue(ep, 0.21, 0.095, 0.010, 2.0, 0.0, 0.0, t);
                    float mEmb = fillMask(dEmb, aa);
                    if (mEmb > 0.001) {
                        vec3 embCol = shadeFlat(mix(COLOR_SMOKE_DARK, COLOR_OUTER, 0.22 + 0.22 * emberPulse), p);
                        overLayer(col, alpha, embCol, mEmb * offlineAmt);
                    }

                    // Tiny inner warm coal heart
                    float dCoal = length(ep - vec2(0.0, 0.068)) - 0.036;
                    overLayer(col, alpha, mix(COLOR_OUTER, COLOR_MID, emberPulse * 0.5), fillMask(dCoal, aa) * (0.45 + 0.35 * emberPulse) * offlineAmt);
                }

                // ----------------------------------------------------------------
                // 3. FOUR LAYERED SCISSOR-CUT PAPER FLAMES WITH DIRECTIONAL SHADOWS
                // ----------------------------------------------------------------
                float fireActive = smoothstep(0.02, 0.14, s);
                if (fireActive > 0.002) {
                    // Layer A: Outer Coral Crimson Silhouette
                    float dF1 = sdFlameComposite(p, basePos, 1.0, s, flameScaleMul, t, 0.0);
                    float dF1Sh = sdFlameComposite(p - shOff, basePos, 1.0, s, flameScaleMul, t, 0.0);
                    float mF1 = fillMask(dF1, aa);
                    overLayer(col, alpha, vec3(0.010, 0.014, 0.020), fillMask(dF1Sh, aa * 2.8) * 0.44);
                    if (mF1 > 0.001) {
                        vec3 f1Col = shadeFlat(COLOR_OUTER, p);
                        // Crisp die-cut bevel highlight along upper-left contour
                        float rim1 = fillMask(abs(dF1 + 0.006) - 0.004, aa) * smoothstep(-0.10, 0.20, -p.x + p.y * 0.45);
                        f1Col = mix(f1Col, COLOR_MID, rim1 * 0.48);
                        overLayer(col, alpha, f1Col, mF1);
                    }

                    // Layer B: Mid Tangerine Flame
                    float midVis = smoothstep(0.08, 0.34, s);
                    if (midVis > 0.005) {
                        float scale2 = mix(0.64, 0.78, smoothstep(0.15, 1.0, s)) * midVis;
                        vec2 base2 = basePos + vec2(0.0, 0.016);
                        float dF2 = sdFlameComposite(p, base2, scale2, s, flameScaleMul, t * 1.06, 1.4);
                        float dF2Sh = sdFlameComposite(p - shOff * 0.72, base2, scale2, s, flameScaleMul, t * 1.06, 1.4);
                        float mF2 = fillMask(dF2, aa);
                        overLayer(col, alpha, vec3(0.24, 0.05, 0.03), fillMask(dF2Sh, aa * 2.2) * 0.34 * mF1);
                        if (mF2 > 0.001) {
                            overLayer(col, alpha, shadeFlat(COLOR_MID, p), mF2);
                        }

                        // Layer C: Inner Marigold Flame (with subtle origami center-fold crease)
                        float innerVis = smoothstep(0.30, 0.60, s);
                        if (innerVis > 0.005) {
                            float scale3 = mix(0.44, 0.56, smoothstep(0.35, 1.0, s)) * innerVis;
                            vec2 base3 = basePos + vec2(0.0, 0.028);
                            float dF3 = sdFlameComposite(p, base3, scale3, s, flameScaleMul, t * 1.14, 2.9);
                            float dF3Sh = sdFlameComposite(p - shOff * 0.55, base3, scale3, s, flameScaleMul, t * 1.14, 2.9);
                            float mF3 = fillMask(dF3, aa);
                            overLayer(col, alpha, vec3(0.36, 0.12, 0.03), fillMask(dF3Sh, aa * 1.8) * 0.28 * mF2);
                            if (mF3 > 0.001) {
                                float fold = smoothstep(-aa * 2.0, aa * 2.0, p.x);
                                vec3 f3Col = shadeFlat(COLOR_INNER, p) * mix(1.03, 0.96, fold);
                                overLayer(col, alpha, f3Col, mF3);
                            }

                            // Layer D: Incandescent Cream Ivory Heart (Strong & Peak)
                            float coreVis = smoothstep(0.56, 0.88, s);
                            if (coreVis > 0.005) {
                                float scale4 = mix(0.26, 0.36, smoothstep(0.60, 1.0, s)) * coreVis;
                                vec2 base4 = basePos + vec2(0.0, 0.038);
                                float dF4 = sdFlameComposite(p, base4, scale4, s * 0.82, flameScaleMul, t * 1.24, 4.4);
                                float dF4Sh = sdFlameComposite(p - shOff * 0.42, base4, scale4, s * 0.82, flameScaleMul, t * 1.24, 4.4);
                                float mF4 = fillMask(dF4, aa);
                                overLayer(col, alpha, vec3(0.45, 0.25, 0.04), fillMask(dF4Sh, aa * 1.5) * 0.22 * mF3);
                                if (mF4 > 0.001) {
                                    overLayer(col, alpha, COLOR_CORE, mF4);
                                }
                            }
                        }
                    }
                }

                // ----------------------------------------------------------------
                // 4. TUMBLING CUT-PAPER EMBER SPARKS (FAIR -> PEAK)
                // ----------------------------------------------------------------
                float sparkAmt = smoothstep(0.32, 1.0, s);
                if (sparkAmt > 0.01) {
                    for (int i = 0; i < 6; i++) {
                        float fi = float(i);
                        float activeChip = smoothstep(fi / 6.0 * 0.72, fi / 6.0 * 0.72 + 0.18, sparkAmt);
                        if (activeChip < 0.01) continue;

                        float speed = mix(0.48, 1.05, s) + mod(fi * 0.19, 0.28);
                        float cyc = fract(t * speed + fi * 0.167);
                        float sy = mix(-0.18, mix(0.28, 0.46, s), cyc);
                        float driftX = sin(fi * 3.7 + cyc * 4.8) * mix(0.08, 0.22, cyc) * (0.7 + 0.3 * s);
                        float sx = driftX + cos(fi * 2.1) * 0.048;

                        float spin = t * (4.2 + fi * 0.7) + fi * 1.5;
                        float flip = 0.35 + 0.65 * abs(cos(spin * 0.75));
                        vec2 ps = rot2(p - vec2(sx, sy), spin);
                        ps.x /= max(0.32, flip);

                        float chipSize = mix(0.016, 0.024, s) * sin(cyc * PI) * activeChip;
                        float dChip = sdRoundBox(ps, vec2(chipSize * 0.65, chipSize), chipSize * 0.38);
                        float mChip = fillMask(dChip, aa);

                        if (mChip > 0.001) {
                            vec3 chipCol = (mod(fi, 3.0) < 0.5) ? COLOR_CORE :
                                           ((mod(fi, 3.0) < 1.5) ? COLOR_INNER : COLOR_MID);
                            overLayer(col, alpha, chipCol, mChip * activeChip);
                        }
                    }
                }

                // Clean premultiplied alpha output (strictly zero grain)
                col = min(max(col, vec3(0.0)), vec3(alpha));
                gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
            }`;

  class WebGLPaperConnectionFire {
            constructor(container, options = {}) {
                this.container = container || document.body;
                this.options = Object.assign({
                    mode: 'offline',
                    onModeChange: null
                }, options);

                this.MODES = [
                    { id: 'offline', label: 'OFFLINE', bars: 0, strength: 0.00, sputter: 0.00 },
                    { id: 'weak',    label: 'WEAK',    bars: 1, strength: 0.25, sputter: 1.00 },
                    { id: 'fair',    label: 'FAIR',    bars: 2, strength: 0.50, sputter: 0.14 },
                    { id: 'strong',  label: 'STRONG',  bars: 3, strength: 0.78, sputter: 0.00 },
                    { id: 'peak',    label: 'PEAK',    bars: 4, strength: 1.00, sputter: 0.00 }
                ];

                this.canvas = document.createElement('canvas');
                Object.assign(this.canvas.style, {
                    width: '100%',
                    height: '100%',
                    display: 'block',
                    pointerEvents: 'none'
                });

                if (this.container !== document.body) {
                    const pos = getComputedStyle(this.container).position;
                    if (pos === 'static') this.container.style.position = 'relative';
                    this.canvas.style.position = 'absolute';
                    this.canvas.style.inset = '0';
                }
                this.container.appendChild(this.canvas);

                const initial = this._resolveMode(this.options.mode);
                this.modeIndex = initial.index;
                this.targetStrength = initial.mode.strength;
                this.curStrength = initial.mode.strength;
                this.targetSputter = initial.mode.sputter;
                this.curSputter = initial.mode.sputter;
                this.surge = 0;

                this.showcaseTimer = null;
                this.dpr = Math.min(window.devicePixelRatio || 1, 2);
                this.startTime = performance.now();
                this.lastTime = this.startTime;
                this.rafId = null;
                this.isDestroyed = false;

                const glOpts = { alpha: true, premultipliedAlpha: true, antialias: true };
                this.gl = this.canvas.getContext('webgl', glOpts) ||
                          this.canvas.getContext('experimental-webgl', glOpts);

                if (!this.gl) {
                    console.warn('WebGL not supported in this browser.');
                    return;
                }

                this.gl.disable(this.gl.BLEND);
                this._initShaders();
                this._initBuffers();
                this._bindEvents();
                this.resize();
                this._startLoop();
            }

            _resolveMode(modeOrIndex) {
                if (typeof modeOrIndex === 'number') {
                    const idx = Math.max(0, Math.min(this.MODES.length - 1, Math.round(modeOrIndex)));
                    return { index: idx, mode: this.MODES[idx] };
                }
                const key = String(modeOrIndex || '').toLowerCase();
                const idx = this.MODES.findIndex(m => m.id === key);
                const safeIdx = idx >= 0 ? idx : 0;
                return { index: safeIdx, mode: this.MODES[safeIdx] };
            }

            _compileShader(type, source) {
                const gl = this.gl;
                const shader = gl.createShader(type);
                gl.shaderSource(shader, source);
                gl.compileShader(shader);
                if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
                    console.error('Shader compile error:', gl.getShaderInfoLog(shader));
                    gl.deleteShader(shader);
                    return null;
                }
                return shader;
            }

            _initShaders() {
                const gl = this.gl;
                const vs = this._compileShader(gl.VERTEX_SHADER, VERTEX_SHADER_SOURCE);
                const fs = this._compileShader(gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SOURCE);
                if (!vs || !fs) return;

                this.program = gl.createProgram();
                gl.attachShader(this.program, vs);
                gl.attachShader(this.program, fs);
                gl.linkProgram(this.program);

                if (!gl.getProgramParameter(this.program, gl.LINK_STATUS)) {
                    console.error('Program link error:', gl.getProgramInfoLog(this.program));
                    return;
                }

                gl.useProgram(this.program);
                this.uniforms = {
                    resolution: gl.getUniformLocation(this.program, 'u_resolution'),
                    time:       gl.getUniformLocation(this.program, 'u_time'),
                    strength:   gl.getUniformLocation(this.program, 'u_strength'),
                    sputter:    gl.getUniformLocation(this.program, 'u_sputter'),
                    surge:      gl.getUniformLocation(this.program, 'u_surge')
                };
            }

            _initBuffers() {
                const gl = this.gl;
                const buffer = gl.createBuffer();
                gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
                gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
                    -1, -1,  1, -1, -1,  1,
                    -1,  1,  1, -1,  1,  1
                ]), gl.STATIC_DRAW);

                const posLoc = gl.getAttribLocation(this.program, 'a_position');
                gl.enableVertexAttribArray(posLoc);
                gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);
            }

            _bindEvents() {
                this._onResize = () => this.resize();
                window.addEventListener('resize', this._onResize);

                if (typeof ResizeObserver !== 'undefined' && this.container !== document.body) {
                    this._ro = new ResizeObserver(() => this.resize());
                    this._ro.observe(this.container);
                }
            }

            /** Switch to one of the 5 named modes ('offline' | 'weak' | 'fair' | 'strong' | 'peak') or index 0..4 */
            setMode(modeOrIndex) {
                const { index, mode } = this._resolveMode(modeOrIndex);
                const upgraded = mode.strength > this.targetStrength + 0.08;
                this.modeIndex = index;
                this.targetStrength = mode.strength;
                this.targetSputter = mode.sputter;
                if (upgraded && mode.strength >= 0.45) {
                    this.surge = 1.0;
                }
                if (typeof this.options.onModeChange === 'function') {
                    this.options.onModeChange(mode, index);
                }
            }

            /** Continuously drive the fire from any normalized 0..1 connection metric */
            setStrength(value) {
                const s = Math.max(0, Math.min(1, Number(value) || 0));
                if (s > this.targetStrength + 0.14 && s >= 0.45) this.surge = 1.0;
                this.targetStrength = s;
                // Peak instability right around Weak (~0.22..0.30)
                const weakBell = Math.exp(-Math.pow((s - 0.24) / 0.13, 2));
                this.targetSputter = s < 0.06 ? 0 : weakBell;
            }

            getMode() {
                return this.MODES[this.modeIndex];
            }

            /** Cycle smoothly through every connection fire mode to demonstrate each one */
            startShowcase(intervalMs = 2800) {
                this.stopShowcase();
                this.showcaseTimer = setInterval(() => {
                    if (this.isDestroyed) return;
                    const nextIdx = (this.modeIndex + 1) % this.MODES.length;
                    this.setMode(nextIdx);
                }, Math.max(900, intervalMs));
            }

            stopShowcase() {
                if (this.showcaseTimer) {
                    clearInterval(this.showcaseTimer);
                    this.showcaseTimer = null;
                }
            }

            resize() {
                if (!this.gl || this.isDestroyed) return;
                this.dpr = Math.min(window.devicePixelRatio || 1, 2);
                const rect = this.container.getBoundingClientRect();
                const cssW = Math.max(1, rect.width || window.innerWidth);
                const cssH = Math.max(1, rect.height || window.innerHeight);
                const w = Math.floor(cssW * this.dpr);
                const h = Math.floor(cssH * this.dpr);

                if (this.canvas.width !== w || this.canvas.height !== h) {
                    this.canvas.width = w;
                    this.canvas.height = h;
                    this.gl.viewport(0, 0, w, h);
                }
            }

            _startLoop() {
                if (this.rafId || this.isDestroyed || this.paused || !this.gl) return;
                const tick = () => {
                    if (this.isDestroyed) return;
                    if (this.paused) { this.rafId = null; return; }
                    this._renderFrame();
                    this.rafId = requestAnimationFrame(tick);
                };
                this.rafId = requestAnimationFrame(tick);
            }

            /** Stop the render loop entirely (player hidden, tab away, etc.) */
            setPaused(paused) {
                const next = !!paused;
                if (next === this.paused || this.isDestroyed) return;
                this.paused = next;
                if (next) {
                    if (this.rafId) cancelAnimationFrame(this.rafId);
                    this.rafId = null;
                } else if (!this.rafId) {
                    this._startLoop();
                }
            }

            _renderFrame() {
                const gl = this.gl;
                if (!gl) return;
                const now = performance.now();
                const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) * 0.001));
                this.lastTime = now;
                const elapsedSec = (now - this.startTime) * 0.001;

                // Smooth physical morphing between fire modes
                const morphRate = 1 - Math.exp(-dt * 5.2);
                this.curStrength += (this.targetStrength - this.curStrength) * morphRate;
                this.curSputter += (this.targetSputter - this.curSputter) * morphRate;

                if (this.surge > 0) {
                    this.surge = Math.max(0, this.surge - dt * 1.35);
                }

                gl.clearColor(0, 0, 0, 0);
                gl.clear(gl.COLOR_BUFFER_BIT);

                gl.useProgram(this.program);
                gl.uniform2f(this.uniforms.resolution, this.canvas.width, this.canvas.height);
                gl.uniform1f(this.uniforms.time, elapsedSec);
                gl.uniform1f(this.uniforms.strength, this.curStrength);
                gl.uniform1f(this.uniforms.sputter, this.curSputter);
                gl.uniform1f(this.uniforms.surge, this.surge);
                gl.drawArrays(gl.TRIANGLES, 0, 6);
            }

            destroy() {
                this.isDestroyed = true;
                this.stopShowcase();
                if (this.rafId) cancelAnimationFrame(this.rafId);
                if (this._ro) this._ro.disconnect();
                if (this._onResize) window.removeEventListener('resize', this._onResize);
                if (this.canvas.parentNode) this.canvas.parentNode.removeChild(this.canvas);
            }
        }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = WebGLPaperConnectionFire;
  } else {
    global.WebGLPaperConnectionFire = WebGLPaperConnectionFire;
  }
})(typeof window !== 'undefined' ? window : this);
