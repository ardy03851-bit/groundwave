/**
 * WebGLPaperCircleController — Interactive Cut-Paper Circle Controller Button
 * Exported Format: Plain Text (.txt) — paste inside <script> or rename to .js
 * Palette: Groundwave paper + ink + signal red • Smooth 60 FPS • Zero grain • Zero dependencies
 *
 * Usage:
 *   const controller = new WebGLPaperCircleController(
 *     document.getElementById('circleControl'),
 *     {
 *       value: 0.64,
 *       active: true,
 *       onChange: ({ value, active }) => console.log(active, Math.round(value * 100) + '%')
 *     }
 *   );
 *   // Methods: setValue(v), setActive(bool), pulse(angle?), getValue(), isActive(), destroy()
 */

(function (global) {
  const VERTEX_SHADER_SOURCE = `attribute vec2 a_position;
            void main() {
                gl_Position = vec4(a_position, 0.0, 1.0);
            }`;

  const FRAGMENT_SHADER_SOURCE = `precision highp float;

            uniform vec2 u_resolution;
            uniform float u_time;
            uniform float u_value;      // Smoothed dial value [0.0 .. 1.0]
            uniform float u_lagValue;   // Slightly slower spring-lagged value for motion smear
            uniform float u_velocity;   // Signed normalized velocity for fake motion blur
            uniform float u_active;     // Smooth ON/OFF engagement [0.0 .. 1.0]
            uniform float u_press;      // Damped spring press depression
            uniform float u_hover;      // Smooth hover proximity [0.0 .. 1.0]
            uniform vec2  u_tilt;       // Pointer offset [-1..1] for gentle parallax tilt
            uniform vec3  u_p0;         // Pulse slot 0: (age [0..1], kind [1 / 0 / -1], angleCW)
            uniform vec3  u_p1;         // Pulse slot 1
            uniform vec3  u_p2;         // Pulse slot 2

            const float PI       = 3.14159265;
            const float TAU      = 6.28318531;
            const float ARC_HALF = 2.35619449; // 135° half-span -> 270° rotary sweep

            // Fixed Studio Coral flat-cut cardstock palette (zero grain)
            const vec3 COLOR_TRACK = vec3(0.055, 0.050, 0.042); // Ink well
            const vec3 COLOR_BODY  = vec3(0.110, 0.102, 0.086); // Ink housing / cap
            const vec3 COLOR_KNOB  = vec3(0.290, 0.271, 0.231); // Stepped upper disc / ticks
            const vec3 COLOR_OUTER = vec3(0.690, 0.263, 0.114); // Groundwave signal red
            const vec3 COLOR_MID   = vec3(0.788, 0.396, 0.180); // Warm ember
            const vec3 COLOR_INNER = vec3(0.847, 0.820, 0.745); // Warm stock
            const vec3 COLOR_CORE  = vec3(0.957, 0.945, 0.906); // Paper ivory

            // Exact rounded rectangle SDF (safe radius clamp)
            float sdRoundBox(vec2 p, vec2 b, float r) {
                float rr = min(r, min(b.x, b.y));
                vec2 q = abs(p) - (b - vec2(rr));
                return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - rr;
            }

            // Rotate 2D vector CCW by angle in radians
            vec2 rot2(vec2 p, float a) {
                float c = cos(a);
                float s = sin(a);
                return vec2(c * p.x - s * p.y, s * p.x + c * p.y);
            }

            // Exact rounded-cap circular arc SDF centered at CW angle from +Y (12 o'clock)
            float sdArc(vec2 p, float aCenterCW, float halfSpan, float radius, float halfThick) {
                vec2 q = rot2(p, aCenterCW);
                q.x = abs(q.x);
                vec2 sc = vec2(sin(halfSpan), cos(halfSpan));
                float k = (sc.y * q.x > sc.x * q.y) ? dot(q, sc) : length(q);
                return sqrt(max(0.0, dot(q, q) + radius * radius - 2.0 * radius * k)) - halfThick;
            }

            // Driver-safe anti-aliased SDF coverage helper
            float fillMask(float d, float aa) {
                return 1.0 - smoothstep(-aa, aa, d);
            }

            // Clean flat-cut cardstock shading (strictly zero grain)
            vec3 shadeFlat(vec3 baseCol, vec2 p, vec2 tilt) {
                float grad = smoothstep(-0.26, 0.26, p.y - p.x * 0.28 + dot(p, tilt) * 0.55);
                return clamp(baseCol * mix(0.93, 1.07, grad), 0.0, 1.0);
            }

            // Premultiplied Source-Over composite
            void overLayer(inout vec3 accCol, inout float accAlpha, vec3 layerCol, float cov) {
                float c = clamp(cov, 0.0, 1.0);
                accCol = layerCol * c + accCol * (1.0 - c);
                accAlpha = c + accAlpha * (1.0 - c);
            }

            // Tapered curved fake motion-blur speed arc in CW coordinates from +Y
            float taperedArcMaskCW(vec2 p, float rLen, float radius, float centerCW, float halfSpan, float maxThick, float dir, float aa) {
                if (maxThick < 0.0004 || halfSpan < 0.02 || rLen < 0.20) return 0.0;
                vec2 q = rot2(p, centerCW);
                float rel = atan(q.x, q.y) * dir;
                float u = (rel + halfSpan) / (2.0 * halfSpan);
                if (u <= 0.0 || u >= 1.0) return 0.0;

                float profile = u * u * (1.0 - smoothstep(0.82, 1.0, u));
                float thick = maxThick * profile;
                float radialDist = abs(rLen - radius);
                float aaArc = aa * (1.0 + (1.0 - u) * 2.3);
                return fillMask(radialDist - thick, aaArc) * smoothstep(0.0, 0.14, u);
            }

            // Outer shockwave rings + radial burst tabs + tick coupling per click pulse
            void evalPulseOuter(
                vec3 pulse, vec2 p, float rLen, float pCW, float aa,
                inout vec3 col, inout float alpha, inout float tickBoost
            ) {
                if (abs(pulse.y) < 0.5 || pulse.x >= 1.0) return;
                float t = clamp(pulse.x, 0.0, 1.0);
                float easeOut = 1.0 - pow(max(1.0 - t, 0.0), 3.0);
                float aDiff = atan(sin(pCW - pulse.z), cos(pCW - pulse.z));
                float dirBias = 0.74 + 0.26 * cos(aDiff);

                if (pulse.y > 0.0) {
                    // Primary expanding coral shockwave ring
                    float r1 = mix(0.246, 0.455, easeOut);
                    float w1 = mix(0.0150, 0.0020, easeOut) * dirBias;
                    float fade1 = (1.0 - smoothstep(0.32, 1.0, t)) * smoothstep(0.0, 0.05, t);
                    float m1 = fillMask(abs(rLen - r1) - w1, aa) * fade1 * 0.90;
                    overLayer(col, alpha, COLOR_OUTER, m1);

                    // Delayed secondary marigold echo ring
                    float t2 = clamp((t - 0.10) / 0.90, 0.0, 1.0);
                    if (t2 > 0.0) {
                        float e2 = 1.0 - pow(max(1.0 - t2, 0.0), 2.8);
                        float r2 = mix(0.232, 0.398, e2);
                        float w2 = mix(0.0102, 0.0018, e2);
                        float fade2 = (1.0 - smoothstep(0.28, 1.0, t2)) * smoothstep(0.0, 0.06, t2);
                        float m2 = fillMask(abs(rLen - r2) - w2, aa) * fade2 * 0.84;
                        overLayer(col, alpha, mix(COLOR_MID, COLOR_INNER, 0.55), m2);
                    }

                    // 8 minimal rounded cut-paper burst tabs shooting outward
                    float bFade = (1.0 - smoothstep(0.36, 0.90, t)) * smoothstep(0.0, 0.08, t);
                    if (bFade > 0.005) {
                        float rTab = mix(0.288, 0.432, easeOut);
                        float tabW = mix(0.0050, 0.0022, easeOut);
                        float tabHalfL = max(tabW, mix(0.018, 0.004, easeOut));
                        for (int i = 0; i < 8; i++) {
                            float ta = pulse.z + (float(i) / 8.0) * TAU + 0.15 * easeOut;
                            vec2 pt = rot2(p, ta) - vec2(0.0, rTab);
                            float dTab = sdRoundBox(pt, vec2(tabW, tabHalfL), tabW);
                            vec3 tabCol = (i == 0 || i == 4) ? COLOR_CORE : ((i == 2 || i == 6) ? COLOR_INNER : COLOR_MID);
                            overLayer(col, alpha, tabCol, fillMask(dTab, aa) * bFade * 0.92);
                        }
                    }

                    // Couple outer calibration ticks with passing wavefront
                    float waveDist = abs(r1 - 0.302);
                    tickBoost = max(tickBoost, (1.0 - smoothstep(0.0, 0.056, waveDist)) * fade1);
                } else {
                    // Deactivate: restrained inward contraction ring
                    float rIn = mix(0.352, 0.252, easeOut);
                    float wIn = mix(0.0082, 0.0020, easeOut);
                    float fadeIn = (1.0 - smoothstep(0.45, 1.0, t)) * smoothstep(0.0, 0.08, t);
                    float mIn = fillMask(abs(rLen - rIn) - wIn, aa) * fadeIn * 0.72;
                    overLayer(col, alpha, mix(COLOR_KNOB, COLOR_OUTER, 0.30), mIn);
                }
            }

            // Inner button surface ripple masked inside the upper cap disc
            void evalPulseInner(vec3 pulse, float capLen, float aa, float capMask, inout vec3 col, inout float alpha) {
                if (pulse.y <= 0.5 || pulse.x >= 1.0 || capMask < 0.002) return;
                float t = clamp(pulse.x, 0.0, 1.0);
                float easeOut = 1.0 - pow(max(1.0 - t, 0.0), 2.5);
                float rIn = mix(0.044, 0.165, easeOut);
                float wIn = mix(0.0110, 0.0022, easeOut);
                float fade = (1.0 - smoothstep(0.25, 0.92, t)) * smoothstep(0.0, 0.05, t);
                float ring = fillMask(abs(capLen - rIn) - wIn, aa) * fade * capMask * 0.55;
                overLayer(col, alpha, mix(COLOR_INNER, COLOR_CORE, 0.55), ring);
            }

            void main() {
                vec2 res = max(u_resolution, vec2(1.0));
                float minDim = min(res.x, res.y);
                vec2 p = (gl_FragCoord.xy - res * 0.5) / minDim;
                float rLen = length(p);

                // Early out outside outer shockwave sweep radius
                if (rLen > 0.49) {
                    gl_FragColor = vec4(0.0);
                    return;
                }

                float aa = 1.45 / minDim;
                float pCW = atan(p.x, p.y); // CW angle from 12 o'clock (+Y)

                float vClamped = clamp(u_value, 0.0, 1.0);
                float lagClamped = clamp(u_lagValue, 0.0, 1.0);
                float dialAngle = -ARC_HALF + vClamped * (2.0 * ARC_HALF);

                float speedAbs = abs(u_velocity);
                float speedAmt = smoothstep(0.08, 1.0, speedAbs);
                float velDir = (u_velocity >= 0.0) ? 1.0 : -1.0;

                vec3 col = vec3(0.0);
                float alpha = 0.0;
                float tickBoost = 0.0;

                // 1. Expanding outer click shockwaves & burst tabs
                evalPulseOuter(u_p0, p, rLen, pCW, aa, col, alpha, tickBoost);
                evalPulseOuter(u_p1, p, rLen, pCW, aa, col, alpha, tickBoost);
                evalPulseOuter(u_p2, p, rLen, pCW, aa, col, alpha, tickBoost);

                // 2. Velocity-driven tapered fake motion-blur arcs around perimeter
                if (speedAmt > 0.01) {
                    float m1 = taperedArcMaskCW(p, rLen, 0.330, dialAngle - 0.32 * velDir, mix(0.05, 0.58, speedAmt), 0.0085 * speedAmt, velDir, aa) * 0.90;
                    overLayer(col, alpha, mix(COLOR_INNER, COLOR_CORE, 0.50), m1);

                    float m2 = taperedArcMaskCW(p, rLen, 0.356, dialAngle + PI - 0.20 * velDir, mix(0.05, 0.72, speedAmt), 0.0098 * speedAmt, velDir, aa) * 0.80;
                    overLayer(col, alpha, mix(COLOR_OUTER, COLOR_MID, 0.45), m2);

                    float m3 = taperedArcMaskCW(p, rLen, 0.382, dialAngle + 1.90 * velDir, mix(0.04, 0.46, speedAmt), 0.0064 * speedAmt, velDir, aa) * 0.62;
                    overLayer(col, alpha, COLOR_KNOB, m3);
                }

                // 3. 13 crisp cut-paper calibration ticks flanking the 270° sweep
                for (int i = 0; i < 13; i++) {
                    float normT = float(i) / 12.0;
                    float ta = mix(-ARC_HALF, ARC_HALF, normT);
                    float lit = smoothstep(normT - 0.06, normT + 0.01, vClamped) * u_active;
                    float localKick = tickBoost * (0.45 + 0.55 * lit);

                    float rTick = 0.296 + 0.004 * u_hover + 0.011 * localKick;
                    float halfL = 0.010 + 0.004 * lit + 0.004 * localKick;
                    vec2 pt = rot2(p, ta) - vec2(0.0, rTick);
                    float dTick = sdRoundBox(pt, vec2(0.0046, halfL), 0.0046);
                    float mTick = fillMask(dTick, aa);

                    if (mTick > 0.001) {
                        vec3 activeTickCol = mix(COLOR_OUTER, COLOR_INNER, normT);
                        vec3 idleTickCol = mix(COLOR_KNOB, COLOR_TRACK, 0.25);
                        vec3 tickCol = mix(idleTickCol, activeTickCol, lit);
                        tickCol = mix(tickCol, COLOR_CORE, clamp(localKick * 0.65, 0.0, 0.72));
                        overLayer(col, alpha, tickCol, mTick * mix(0.68, 1.0, max(lit, localKick)));
                    }
                }

                // 4. Outer circular housing well + soft grounded drop shadow
                float dHousingSh = length(p - vec2(0.010, -0.014)) - 0.264;
                overLayer(col, alpha, vec3(0.012, 0.016, 0.022), fillMask(dHousingSh - 0.004, aa * 5.2) * 0.44);

                float dHousing = length(p) - 0.264;
                float mHousing = fillMask(dHousing, aa);
                if (mHousing > 0.001) {
                    vec3 bodyCol = shadeFlat(COLOR_BODY, p, u_tilt * 0.25);
                    // Subtle top-left hover rim highlight
                    float rimHi = fillMask(abs(dHousing + 0.003) - 0.0022, aa) * (0.14 + 0.22 * u_hover);
                    bodyCol = mix(bodyCol, mix(COLOR_KNOB, COLOR_CORE, 0.35), rimHi);
                    overLayer(col, alpha, bodyCol, mHousing);
                }

                // 5. Recessed 270° circular dial groove
                float dGroove = sdArc(p, 0.0, ARC_HALF, 0.228, 0.0215);
                float mGroove = fillMask(dGroove, aa);
                if (mGroove > 0.001) {
                    vec3 trackCol = COLOR_TRACK;

                    // Crisp inner cardstock rim shadow masked strictly inside groove
                    float dGrooveInSh = sdArc(p - vec2(0.003, -0.005), 0.0, ARC_HALF, 0.228, 0.0215);
                    trackCol *= mix(1.0, 0.65, smoothstep(-0.002, 0.008, dGrooveInSh));

                    // Fake motion-blur ribbon smear bridging lagValue -> value during rapid dialing
                    float loV = min(vClamped, lagClamped);
                    float hiV = max(vClamped, lagClamped);
                    float lagSpan = (hiV - loV) * (2.0 * ARC_HALF);
                    if (lagSpan > 0.01 && speedAmt > 0.02) {
                        float dSmear = sdArc(p, -ARC_HALF + (loV + hiV) * ARC_HALF, lagSpan * 0.5, 0.228, 0.0168);
                        vec3 smearCol = mix(mix(COLOR_KNOB, COLOR_CORE, 0.35), mix(COLOR_INNER, COLOR_CORE, 0.45), u_active);
                        trackCol = mix(trackCol, smearCol, fillMask(dSmear, aa * 2.8) * 0.52 * speedAmt);
                    }

                    // Layered flat-cut progress arc (coral outer -> tangerine inner core)
                    float valSpan = vClamped * (2.0 * ARC_HALF);
                    if (valSpan > 0.004) {
                        float dProg1 = sdArc(p, -ARC_HALF + valSpan * 0.5, valSpan * 0.5, 0.228, 0.0170);
                        vec3 colOuter = mix(mix(COLOR_KNOB, COLOR_TRACK, 0.14), COLOR_OUTER, u_active);
                        trackCol = mix(trackCol, shadeFlat(colOuter, p, u_tilt * 0.2), fillMask(dProg1, aa));

                        float midSpan = max(0.0, valSpan - 0.036);
                        if (midSpan > 0.004) {
                            float dProg2 = sdArc(p, -ARC_HALF + midSpan * 0.5, midSpan * 0.5, 0.228, 0.0108);
                            vec3 colMid = mix(mix(COLOR_KNOB, COLOR_BODY, 0.28), COLOR_MID, u_active);
                            trackCol = mix(trackCol, colMid, fillMask(dProg2, aa));
                        }
                    }

                    // Crisp leading tip dot inside groove
                    vec2 tipPos = vec2(sin(dialAngle), cos(dialAngle)) * 0.228;
                    float tipR = mix(0.0105, 0.0138, u_active) + 0.0020 * speedAmt;
                    vec3 tipCol = mix(mix(COLOR_KNOB, COLOR_CORE, 0.38), mix(COLOR_INNER, COLOR_CORE, 0.42), u_active);
                    trackCol = mix(trackCol, tipCol, fillMask(length(p - tipPos) - tipR, aa));

                    overLayer(col, alpha, trackCol, mGroove);
                }

                // 6. Central tactile pressable & magnetic circle button cap
                float pressAmt = clamp(u_press, -0.35, 1.25);
                float capScale = 1.0 - 0.068 * pressAmt + 0.018 * u_hover * (1.0 - clamp(pressAmt, 0.0, 1.0));
                vec2 capOffset = u_tilt * (0.0068 * u_hover) * (1.0 - 0.65 * clamp(pressAmt, 0.0, 1.0));
                vec2 pCap = (p - capOffset) / capScale;
                float capLen = length(pCap);
                float aaCap = aa / capScale;

                // Crisp directional shadow cast by the cap onto the housing well
                vec2 capShOff = mix(vec2(0.009, -0.012), vec2(0.003, -0.004), clamp(pressAmt, 0.0, 1.0));
                float dCapSh = length(p - capOffset - capShOff) - (0.186 * capScale);
                overLayer(col, alpha, vec3(0.010, 0.014, 0.020), fillMask(dCapSh, aa * 3.8) * mix(0.46, 0.28, clamp(pressAmt, 0.0, 1.0)));

                // Outer cap disc
                float dCap = capLen - 0.186;
                float mCap = fillMask(dCap, aaCap);
                if (mCap > 0.001) {
                    vec3 capCol = shadeFlat(COLOR_BODY, pCap, u_tilt * 0.45);
                    float bezel = fillMask(abs(capLen - 0.182) - 0.0024, aaCap);
                    capCol = mix(capCol, mix(COLOR_KNOB, COLOR_CORE, 0.32 * u_hover + 0.22 * u_active), bezel * (0.28 + 0.38 * u_hover));
                    overLayer(col, alpha, capCol, mCap);
                }

                // Stepped upper cardstock disc + subtle shadow
                vec2 innerShOff = vec2(0.005, -0.007);
                float dInnerSh = length(pCap - innerShOff) - 0.150;
                overLayer(col, alpha, vec3(0.012, 0.017, 0.024), fillMask(dInnerSh, aaCap * 2.4) * 0.34 * mCap);

                float dInner = capLen - 0.150;
                float mInner = fillMask(dInner, aaCap);
                if (mInner > 0.001) {
                    vec3 innerCol = shadeFlat(COLOR_KNOB, pCap, u_tilt * 0.55);
                    overLayer(col, alpha, innerCol, mInner);
                }

                // Tactile ripple rings radiating across upper cap on click
                evalPulseInner(u_p0, capLen, aaCap, mInner, col, alpha);
                evalPulseInner(u_p1, capLen, aaCap, mInner, col, alpha);
                evalPulseInner(u_p2, capLen, aaCap, mInner, col, alpha);

                // 7. Rotating indicator pill with velocity-adaptive smear ghosts
                if (speedAmt > 0.02) {
                    float pillLagMax = clamp(u_velocity * 0.24, -0.52, 0.52);
                    for (int i = 1; i <= 5; i++) {
                        float f = float(i) * 0.2;
                        float ga = dialAngle - pillLagMax * f;
                        vec2 pg = rot2(pCap, ga) - vec2(0.0, 0.118);
                        float dGhost = sdRoundBox(pg, vec2(0.0082, 0.019), 0.0082);
                        float gm = fillMask(dGhost, aaCap * (1.0 + f * 6.5 * speedAmt)) * exp(-2.4 * f) * 0.58 * speedAmt * mInner;
                        overLayer(col, alpha, mix(COLOR_INNER, COLOR_CORE, 0.45), gm);
                    }
                }

                vec2 pPillSh = rot2(pCap - vec2(0.003, -0.004), dialAngle) - vec2(0.0, 0.118);
                float dPillSh = sdRoundBox(pPillSh, vec2(0.0085, 0.020), 0.0085);
                overLayer(col, alpha, vec3(0.010, 0.014, 0.020), fillMask(dPillSh, aaCap * 1.8) * 0.36 * mInner);

                vec2 pPill = rot2(pCap, dialAngle) - vec2(0.0, 0.118);
                float dPill = sdRoundBox(pPill, vec2(0.0085, 0.020), 0.0085);
                vec3 pillCol = mix(mix(COLOR_BODY, COLOR_CORE, 0.38), COLOR_CORE, u_active);
                overLayer(col, alpha, pillCol, fillMask(dPill, aaCap) * mInner);

                // 8. Center concentric cut-paper active beacon
                float dCoreWell = capLen - 0.056;
                overLayer(col, alpha, COLOR_TRACK, fillMask(dCoreWell, aaCap));

                float breath = 1.0 + 0.048 * sin(u_time * 3.0) * u_active;
                float rOuterDot = mix(0.026, 0.043, u_active) * breath;
                vec3 outerDotCol = mix(mix(COLOR_KNOB, COLOR_TRACK, 0.24), COLOR_OUTER, u_active);
                overLayer(col, alpha, shadeFlat(outerDotCol, pCap, u_tilt * 0.3), fillMask(capLen - rOuterDot, aaCap));

                if (u_active > 0.02) {
                    float rMidDot = 0.029 * u_active * breath;
                    float dMidSh = length(pCap - vec2(0.0022, -0.0028)) - rMidDot;
                    overLayer(col, alpha, vec3(0.08, 0.02, 0.01), fillMask(dMidSh, aaCap * 1.6) * 0.26 * u_active);
                    overLayer(col, alpha, COLOR_INNER, fillMask(capLen - rMidDot, aaCap));
                }

                float rCenterDot = mix(0.0105, 0.0155, u_active) * breath;
                vec3 centerDotCol = mix(mix(COLOR_KNOB, COLOR_CORE, 0.35), COLOR_CORE, u_active);
                overLayer(col, alpha, centerDotCol, fillMask(capLen - rCenterDot, aaCap));

                // Clean premultiplied alpha output (strictly zero grain noise)
                col = min(max(col, vec3(0.0)), vec3(alpha));
                gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
            }`;

  class WebGLPaperCircleController {
            constructor(container, options = {}) {
                this.container = container || document.body;
                this.options = Object.assign({
                    value: 0.64,
                    active: true,
                    onChange: null,
                    onToggle: null
                }, options);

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

                // Interactive & physical spring state
                this.targetValue = Math.max(0, Math.min(1, this.options.value));
                this.curValue = this.targetValue;
                this.lagValue = this.targetValue;
                this.vel = 0;

                this.targetActive = Boolean(this.options.active);
                this.curActive = this.targetActive ? 1 : 0;

                this.targetPress = 0;
                this.curPress = 0;
                this.pressVel = 0;

                this.targetHover = 0;
                this.curHover = 0;
                this.targetTiltX = 0;
                this.targetTiltY = 0;
                this.curTiltX = 0;
                this.curTiltY = 0;

                this.pulses = [
                    { age: 1, kind: 0, angle: 0 },
                    { age: 1, kind: 0, angle: 0 },
                    { age: 1, kind: 0, angle: 0 }
                ];
                this.pulseCursor = 0;

                this.isPressed = false;
                this.isDragging = false;
                this.dragMode = 'vertical'; // 'angular' when grabbed near rim, 'vertical' on center
                this.startX = 0;
                this.startY = 0;
                this.lastX = 0;
                this.lastY = 0;
                this.pressAngleCW = 0;
                this.activeTouchId = null;
                this.ignoreMouseUntil = 0;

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
                this._syncAria();
                this._bindEvents();
                this.resize();
                this._startLoop();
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
                    value:      gl.getUniformLocation(this.program, 'u_value'),
                    lagValue:   gl.getUniformLocation(this.program, 'u_lagValue'),
                    velocity:   gl.getUniformLocation(this.program, 'u_velocity'),
                    active:     gl.getUniformLocation(this.program, 'u_active'),
                    press:      gl.getUniformLocation(this.program, 'u_press'),
                    hover:      gl.getUniformLocation(this.program, 'u_hover'),
                    tilt:       gl.getUniformLocation(this.program, 'u_tilt'),
                    p0:         gl.getUniformLocation(this.program, 'u_p0'),
                    p1:         gl.getUniformLocation(this.program, 'u_p1'),
                    p2:         gl.getUniformLocation(this.program, 'u_p2')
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

            _localCoords(clientX, clientY) {
                const rect = this.container.getBoundingClientRect();
                const minDim = Math.max(1, Math.min(rect.width, rect.height));
                const dx = clientX - (rect.left + rect.width * 0.5);
                const dy = clientY - (rect.top + rect.height * 0.5);
                const rNorm = Math.hypot(dx, dy) / minDim;
                const angleCW = Math.atan2(dx, -dy);
                return { dx, dy, minDim, rNorm, angleCW };
            }

            _emitPulse(kind, angleCW) {
                const slot = this.pulses[this.pulseCursor];
                this.pulseCursor = (this.pulseCursor + 1) % this.pulses.length;
                slot.age = 0;
                slot.kind = kind;
                slot.angle = angleCW;
            }

            _syncAria() {
                if (this.container !== document.body && this.container.setAttribute) {
                    this.container.setAttribute('aria-valuenow', String(Math.round(this.targetValue * 100)));
                    this.container.setAttribute('aria-pressed', String(this.targetActive));
                }
            }

            _notifyChange(toggled = false) {
                this._syncAria();
                const detail = { value: this.targetValue, active: this.targetActive };
                if (toggled && typeof this.options.onToggle === 'function') this.options.onToggle(detail);
                if (typeof this.options.onChange === 'function') this.options.onChange(detail);
            }

            _beginPointer(clientX, clientY) {
                const info = this._localCoords(clientX, clientY);
                if (info.rNorm > 0.36) return false;

                this.isPressed = true;
                this.isDragging = false;
                this.dragMode = (info.rNorm > 0.145) ? 'angular' : 'vertical';
                this.startX = clientX;
                this.startY = clientY;
                this.lastX = clientX;
                this.lastY = clientY;
                this.pressAngleCW = info.angleCW;
                this.targetPress = 1;
                this.targetHover = 1;
                return true;
            }

            _movePointer(clientX, clientY) {
                const info = this._localCoords(clientX, clientY);
                if (info.rNorm <= 0.35 || this.isPressed) {
                    this.targetHover = 1;
                    const invR = 1 / Math.max(0.001, info.minDim * 0.25);
                    this.targetTiltX = Math.max(-1, Math.min(1, info.dx * invR));
                    this.targetTiltY = Math.max(-1, Math.min(1, -info.dy * invR));
                } else {
                    this.targetHover = 0;
                    this.targetTiltX = 0;
                    this.targetTiltY = 0;
                }

                if (!this.isPressed) return;

                if (!this.isDragging && Math.hypot(clientX - this.startX, clientY - this.startY) >= 6) {
                    this.isDragging = true;
                    this.targetPress = 0.38; // Soft held detent while scrubbing
                }

                if (this.isDragging) {
                    const prev = this._localCoords(this.lastX, this.lastY);
                    let delta = 0;
                    const sweep = Math.PI * 1.5; // 270° full sweep

                    if (this.dragMode === 'angular' && Math.min(prev.rNorm, info.rNorm) > 0.085) {
                        const cross = prev.dx * info.dy - prev.dy * info.dx;
                        const dot = prev.dx * info.dx + prev.dy * info.dy;
                        delta = Math.atan2(cross, dot) / sweep;
                    } else {
                        delta = -(clientY - this.lastY) / (info.minDim * 0.62);
                    }

                    delta = Math.max(-0.18, Math.min(0.18, delta));
                    if (Math.abs(delta) > 0.0001) {
                        const next = Math.max(0, Math.min(1, this.targetValue + delta));
                        if (next !== this.targetValue) {
                            this.targetValue = next;
                            this._notifyChange(false);
                        }
                    }
                }

                this.lastX = clientX;
                this.lastY = clientY;
            }

            _endPointer() {
                if (!this.isPressed) return;
                const wasDrag = this.isDragging;
                this.isPressed = false;
                this.isDragging = false;
                this.targetPress = 0;

                if (!wasDrag) {
                    this.targetActive = !this.targetActive;
                    this._emitPulse(this.targetActive ? 1 : -1, this.pressAngleCW);
                    this._notifyChange(true);
                }
            }

            _bindEvents() {
                this._onResize = () => this.resize();
                window.addEventListener('resize', this._onResize);

                if (typeof ResizeObserver !== 'undefined' && this.container !== document.body) {
                    this._ro = new ResizeObserver(() => this.resize());
                    this._ro.observe(this.container);
                }

                this._onMouseDown = (e) => {
                    if (performance.now() < this.ignoreMouseUntil || e.button !== 0) return;
                    if (this._beginPointer(e.clientX, e.clientY)) {
                        window.addEventListener('mousemove', this._onMouseMove);
                        window.addEventListener('mouseup', this._onMouseUp);
                    }
                };
                this._onMouseHover = (e) => {
                    if (performance.now() < this.ignoreMouseUntil || this.isPressed) return;
                    this._movePointer(e.clientX, e.clientY);
                };
                this._onMouseLeave = () => {
                    if (this.isPressed) return;
                    this.targetHover = 0;
                    this.targetTiltX = 0;
                    this.targetTiltY = 0;
                };
                this._onMouseMove = (e) => this._movePointer(e.clientX, e.clientY);
                this._onMouseUp = () => {
                    this._endPointer();
                    window.removeEventListener('mousemove', this._onMouseMove);
                    window.removeEventListener('mouseup', this._onMouseUp);
                };

                this._onTouchStart = (e) => {
                    this.ignoreMouseUntil = performance.now() + 550;
                    if (this.activeTouchId !== null || e.changedTouches.length === 0) return;
                    const t = e.changedTouches[0];
                    if (this._beginPointer(t.clientX, t.clientY)) {
                        this.activeTouchId = t.identifier;
                        if (e.cancelable) e.preventDefault();
                    }
                };
                this._onTouchMove = (e) => {
                    if (this.activeTouchId === null) return;
                    for (let i = 0; i < e.changedTouches.length; i++) {
                        const t = e.changedTouches[i];
                        if (t.identifier === this.activeTouchId) {
                            this._movePointer(t.clientX, t.clientY);
                            if (e.cancelable) e.preventDefault();
                            break;
                        }
                    }
                };
                this._onTouchEnd = (e) => {
                    if (this.activeTouchId === null) return;
                    for (let i = 0; i < e.changedTouches.length; i++) {
                        if (e.changedTouches[i].identifier === this.activeTouchId) {
                            this.activeTouchId = null;
                            this._endPointer();
                            this.targetHover = 0;
                            this.targetTiltX = 0;
                            this.targetTiltY = 0;
                            break;
                        }
                    }
                };

                this._onWheel = (e) => {
                    const info = this._localCoords(e.clientX, e.clientY);
                    if (info.rNorm > 0.36) return;
                    e.preventDefault();
                    const step = Math.sign(-e.deltaY) * 0.04;
                    const next = Math.max(0, Math.min(1, this.targetValue + step));
                    if (next !== this.targetValue) {
                        this.targetValue = next;
                        this._notifyChange(false);
                    }
                };

                this._onKeyDown = (e) => {
                    if (e.key === ' ' || e.key === 'Enter') {
                        e.preventDefault();
                        this.targetPress = 0.85;
                        const dialAngle = -Math.PI * 0.75 + this.targetValue * Math.PI * 1.5;
                        this.targetActive = !this.targetActive;
                        this._emitPulse(this.targetActive ? 1 : -1, dialAngle);
                        this._notifyChange(true);
                        setTimeout(() => { if (!this.isPressed) this.targetPress = 0; }, 110);
                    } else if (e.key === 'ArrowUp' || e.key === 'ArrowRight') {
                        e.preventDefault();
                        this.setValue(this.targetValue + (e.shiftKey ? 0.1 : 0.04), true);
                    } else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') {
                        e.preventDefault();
                        this.setValue(this.targetValue - (e.shiftKey ? 0.1 : 0.04), true);
                    }
                };

                this.container.addEventListener('mousedown', this._onMouseDown);
                this.container.addEventListener('mousemove', this._onMouseHover);
                this.container.addEventListener('mouseleave', this._onMouseLeave);
                this.container.addEventListener('touchstart', this._onTouchStart, { passive: false });
                this.container.addEventListener('touchmove', this._onTouchMove, { passive: false });
                this.container.addEventListener('touchend', this._onTouchEnd);
                this.container.addEventListener('touchcancel', this._onTouchEnd);
                this.container.addEventListener('wheel', this._onWheel, { passive: false });
                this.container.addEventListener('keydown', this._onKeyDown);
            }

            setValue(value, emit = false) {
                const next = Math.max(0, Math.min(1, Number(value) || 0));
                this.targetValue = next;
                if (emit) this._notifyChange(false);
                else this._syncAria();
            }

            setActive(active, emit = false) {
                const flag = Boolean(active);
                if (flag !== this.targetActive) {
                    this.targetActive = flag;
                    const dialAngle = -Math.PI * 0.75 + this.targetValue * Math.PI * 1.5;
                    this._emitPulse(flag ? 1 : -1, dialAngle);
                }
                if (emit) this._notifyChange(true);
                else this._syncAria();
            }

            pulse(angleCW = null) {
                const a = (typeof angleCW === 'number')
                    ? angleCW
                    : (-Math.PI * 0.75 + this.targetValue * Math.PI * 1.5);
                this._emitPulse(1, a);
            }

            getValue() { return this.targetValue; }
            isActive() { return this.targetActive; }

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

                // Dial follow & velocity-driven fake motion-blur state
                const prevVal = this.curValue;
                this.curValue += (this.targetValue - this.curValue) * (1 - Math.exp(-dt * 18));
                this.lagValue += (this.curValue - this.lagValue) * (1 - Math.exp(-dt * 6.5));

                const rawVel = ((this.curValue - prevVal) / dt) * 0.85;
                this.vel += (rawVel - this.vel) * (1 - Math.exp(-dt * 14));
                if (Math.abs(this.vel) < 0.001 && Math.abs(this.targetValue - this.curValue) < 0.0005) {
                    this.vel = 0;
                    this.curValue = this.targetValue;
                }

                // Tactile spring compression & elastic rebound on press
                const acc = (this.targetPress - this.curPress) * 280 - this.pressVel * 18;
                this.pressVel += acc * dt;
                this.curPress = Math.max(-0.35, Math.min(1.25, this.curPress + this.pressVel * dt));

                // Smooth engagement, hover & magnetic tilt
                const uiLerp = 1 - Math.exp(-dt * 12);
                this.curActive += ((this.targetActive ? 1 : 0) - this.curActive) * uiLerp;
                this.curHover += (this.targetHover - this.curHover) * uiLerp;
                this.curTiltX += (this.targetTiltX - this.curTiltX) * uiLerp;
                this.curTiltY += (this.targetTiltY - this.curTiltY) * uiLerp;

                // Advance expanding shockwave pulses
                for (let i = 0; i < this.pulses.length; i++) {
                    const p = this.pulses[i];
                    if (p.kind !== 0) {
                        p.age += dt / 0.78;
                        if (p.age >= 1) {
                            p.age = 1;
                            p.kind = 0;
                        }
                    }
                }

                gl.clearColor(0, 0, 0, 0);
                gl.clear(gl.COLOR_BUFFER_BIT);

                gl.useProgram(this.program);
                gl.uniform2f(this.uniforms.resolution, this.canvas.width, this.canvas.height);
                gl.uniform1f(this.uniforms.time, elapsedSec);
                gl.uniform1f(this.uniforms.value, this.curValue);
                gl.uniform1f(this.uniforms.lagValue, this.lagValue);
                gl.uniform1f(this.uniforms.velocity, Math.max(-1.5, Math.min(1.5, this.vel)));
                gl.uniform1f(this.uniforms.active, this.curActive);
                gl.uniform1f(this.uniforms.press, this.curPress);
                gl.uniform1f(this.uniforms.hover, this.curHover);
                gl.uniform2f(this.uniforms.tilt, this.curTiltX, this.curTiltY);
                gl.uniform3f(this.uniforms.p0, this.pulses[0].age, this.pulses[0].kind, this.pulses[0].angle);
                gl.uniform3f(this.uniforms.p1, this.pulses[1].age, this.pulses[1].kind, this.pulses[1].angle);
                gl.uniform3f(this.uniforms.p2, this.pulses[2].age, this.pulses[2].kind, this.pulses[2].angle);
                gl.drawArrays(gl.TRIANGLES, 0, 6);
            }

            destroy() {
                this.isDestroyed = true;
                if (this.rafId) cancelAnimationFrame(this.rafId);
                if (this._ro) this._ro.disconnect();
                if (this._onResize) window.removeEventListener('resize', this._onResize);
                window.removeEventListener('mousemove', this._onMouseMove);
                window.removeEventListener('mouseup', this._onMouseUp);
                this.container.removeEventListener('mousedown', this._onMouseDown);
                this.container.removeEventListener('mousemove', this._onMouseHover);
                this.container.removeEventListener('mouseleave', this._onMouseLeave);
                this.container.removeEventListener('touchstart', this._onTouchStart);
                this.container.removeEventListener('touchmove', this._onTouchMove);
                this.container.removeEventListener('touchend', this._onTouchEnd);
                this.container.removeEventListener('touchcancel', this._onTouchEnd);
                this.container.removeEventListener('wheel', this._onWheel);
                this.container.removeEventListener('keydown', this._onKeyDown);
                if (this.canvas.parentNode) this.canvas.parentNode.removeChild(this.canvas);
            }
        }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = WebGLPaperCircleController;
  } else {
    global.WebGLPaperCircleController = WebGLPaperCircleController;
  }
})(typeof window !== 'undefined' ? window : this);
