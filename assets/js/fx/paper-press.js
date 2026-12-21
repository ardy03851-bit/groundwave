/**
 * WebGLPaperPressLayer — cut-paper press ripples for the whole atlas
 * Palette: Groundwave paper + ink + signal red
 * Zero grain. Zero idle GPU usage. Zero dependencies.
 *
 * One shared canvas + one shared WebGL context, re-parented into whichever
 * control was pressed (see the class comment). Presses are delegated from the
 * controller, so nothing here binds pointer listeners of its own.
 *
 * Usage:
 *   const presses = new WebGLPaperPressLayer({ mode: 'ripple' });
 *   presses.press(buttonEl, event.clientX, event.clientY);
 */

(function (global) {
  const VERTEX_SHADER = `attribute vec2 a_position;
            void main() {
                gl_Position = vec4(a_position, 0.0, 1.0);
            }`;

  const FRAGMENT_SHADER = `precision highp float;

            uniform vec2 u_resolution;
            uniform vec2 u_btnCenter;      // Exact button center in GL pixel space
            uniform vec2 u_btnHalfSize;    // Exact button half-size (px)
            uniform float u_btnRadius;     // Exact button border-radius (px)
            uniform float u_time;
            uniform float u_stepFps;       // >0 for stop-motion stepping (e.g. 12.0), 0 for smooth 60fps
            uniform float u_mode;          // 0=ripple, 1=stamp, 2=fold, 3=confetti
            uniform float u_speed;
            uniform float u_shadowDepth;   // Directional drop shadow & bevel lip strength (zero grain)
            uniform float u_spread;        // Travel/size multiplier
            uniform vec4 u_clicks[4];      // x,y = normalized click inside btn (0..1), z = startTime, w = active
            uniform vec3 u_colorBack;
            uniform vec3 u_colorOuter;
            uniform vec3 u_colorMid;
            uniform vec3 u_colorInner;
            uniform vec3 u_colorCore;

            const float PI = 3.14159265;

            // Deterministic scalar hash strictly for confetti/ray angle variation (never surface grain)
            float hash1(float n) {
                return fract(sin(n * 127.1 + 311.7) * 43758.5453123);
            }

            // 2D rotation helper
            vec2 rot2(vec2 p, float a) {
                float c = cos(a);
                float s = sin(a);
                return vec2(c * p.x - s * p.y, s * p.x + c * p.y);
            }

            // Exact rounded rectangle SDF
            float sdRoundBox(vec2 p, vec2 b, float r) {
                vec2 q = abs(p) - (b - vec2(r));
                return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
            }

            // Exact capsule SDF
            float sdCapsule(vec2 p, vec2 a, vec2 b, float r) {
                vec2 pa = p - a;
                vec2 ba = b - a;
                float h = clamp(dot(pa, ba) / max(dot(ba, ba), 0.00001), 0.0, 1.0);
                return length(pa - ba * h) - r;
            }

            // Exact equilateral triangle SDF (centered)
            float sdEquiTriangle(vec2 p, float r) {
                const float k = 1.7320508;
                p.x = abs(p.x) - r;
                p.y = p.y + r / k;
                if (p.x + k * p.y > 0.0) {
                    p = vec2(p.x - k * p.y, -k * p.x - p.y) * 0.5;
                }
                p.x -= clamp(p.x, -2.0 * r, 0.0);
                return -length(p) * sign(p.y);
            }

            // Flipping flat cut-paper diamond pip SDF
            float sdPaperDiamond(vec2 p, vec2 center, float size, float rotAngle, float flipPhase) {
                vec2 q = rot2(p - center, rotAngle);
                float flipX = abs(cos(flipPhase)) * 0.84 + 0.16;
                q.x /= flipX;
                return (abs(q.x) * 1.24 + abs(q.y) * 0.94 - size) * flipX * 0.72;
            }

            // Clean matte cardstock shader — strictly ZERO grain, ZERO speckles, ZERO fibers
            vec3 shadeCleanPaper(
                float d,
                float dLit,
                vec3 baseCol,
                float creaseDist,
                float creaseAmt,
                float liftY,
                float shadowAmt
            ) {
                // Subtle clean studio gradient across the layer height
                vec3 col = baseCol * mix(0.95, 1.05, smoothstep(-0.55, 0.55, liftY));

                // Optional smooth geometric origami crease split (zero noise)
                if (creaseAmt > 0.001) {
                    float sideShade = smoothstep(-0.015, 0.015, creaseDist);
                    col *= mix(1.0 + 0.042 * creaseAmt * shadowAmt, 1.0 - 0.05 * creaseAmt * shadowAmt, sideShade);
                    float ridge = exp(-creaseDist * creaseDist * 2600.0) * 0.036 * creaseAmt * shadowAmt;
                    col += vec3(ridge);
                }

                // Crisp die-cut bevel highlight catching upper-left light
                float edgeBand = smoothstep(0.022, 0.002, abs(d));
                float slope = (dLit - d) * 60.0;
                float litLip = clamp(slope, 0.0, 1.0) * edgeBand * 0.30 * shadowAmt;
                float cutDark = clamp(-slope, 0.0, 1.0) * edgeBand * 0.17 * shadowAmt;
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
                float shadMask = smoothstep(0.065, -0.012, dShadow) * shadowStrength * clamp(shadowAmt, 0.0, 1.5);
                accCol *= (1.0 - clamp(shadMask, 0.0, 0.72));

                float fill = smoothstep(aa, -aa, d);
                accCol = layerCol * fill + accCol * (1.0 - fill);
                accAlpha = fill + accAlpha * (1.0 - fill);
            }

            // Out-cubic easing
            float easeOutCubic(float x) {
                float t = 1.0 - clamp(x, 0.0, 1.0);
                return 1.0 - t * t * t;
            }

            // Out-back spring pop easing
            float easeOutBack(float x) {
                float t = clamp(x, 0.0, 1.0) - 1.0;
                const float c1 = 1.55;
                const float c3 = c1 + 1.0;
                return 1.0 + c3 * t * t * t + c1 * t * t;
            }

            void main() {
                vec2 res = max(u_resolution, vec2(1.0));
                float scale = max(u_btnHalfSize.y * 2.0, 24.0);
                // Express all SDFs in button-height units (button height == 1.0)
                vec2 p = (gl_FragCoord.xy - u_btnCenter) / scale;
                vec2 bHalf = u_btnHalfSize / scale;
                float bRad = u_btnRadius / scale;
                float aa = 1.6 / scale;

                // Exact button rounded-box SDF for razor-sharp inside/outside masking
                float dBtn = sdRoundBox(p, bHalf, bRad);

                // Upper-left studio key light casting crisp paper shadows lower-right
                vec2 shadOff = vec2(0.062, -0.070);
                vec2 litOff = vec2(-0.024, 0.026);
                float sh = u_shadowDepth;

                vec3 col = vec3(0.0);
                float alpha = 0.0;

                for (int j = 0; j < 4; j++) {
                    vec4 clk = u_clicks[j];
                    if (clk.w < 0.5) continue;

                    float rawAge = (u_time - clk.z) * max(u_speed, 0.35);
                    if (rawAge < 0.0 || rawAge > 1.16) continue;

                    // Authentic stepped stop-motion cadence (12 FPS Craft) or smooth 60 FPS
                    float age = (u_stepFps > 0.5) ? (floor(rawAge * u_stepFps) / u_stepFps) : rawAge;
                    vec2 orig = (clk.xy - 0.5) * (bHalf * 2.0);
                    float fj = float(j);

                    // ==============================================================
                    // MODE 0: PAPER RIPPLE — Layered concentric discs strictly inside
                    // ==============================================================
                    if (u_mode < 0.5) {
                        if (age <= 0.98) {
                            float maxR = (length(bHalf * 2.0) * 0.92 + 0.32) * u_spread;
                            float rDist = length(p - orig);
                            float rDistLit = length(p + litOff - orig);
                            float rDistShad = length(p - shadOff - orig);

                            // Layer 0: Broad deep cardstock disc + lagging cut-out aperture
                            float rOut0 = easeOutCubic(age / 0.66) * maxR;
                            float rIn0 = smoothstep(0.24, 0.92, age) * (maxR + 0.14);
                            float d0 = max(max(rDist - rOut0, rIn0 - rDist), dBtn);
                            float d0Lit = max(max(rDistLit - rOut0, rIn0 - rDistLit), dBtn);
                            vec3 c0 = shadeCleanPaper(d0, d0Lit, u_colorBack, p.x - orig.x, 0.0, p.y, sh);
                            compositePaper(col, alpha, d0, 10.0, aa, c0, 0.0, sh);

                            // Layer 1: Secondary rich coral/accent disc
                            float rOut1 = easeOutCubic((age - 0.06) / 0.64) * maxR;
                            float rIn1 = smoothstep(0.28, 0.90, age) * (maxR + 0.14);
                            float d1 = max(max(rDist - rOut1, rIn1 - rDist), dBtn);
                            float d1Lit = max(max(rDistLit - rOut1, rIn1 - rDistLit), dBtn);
                            float d1Shad = max(max(rDistShad - rOut1, rIn1 - rDistShad), dBtn);
                            if (age > 0.05) {
                                vec3 c1 = shadeCleanPaper(d1, d1Lit, u_colorOuter, p.x - orig.x, 0.0, p.y, sh);
                                compositePaper(col, alpha, d1, d1Shad, aa, c1, 0.36, sh);
                            }

                            // Layer 2: Mid vivid cardstock ring disc
                            float rOut2 = easeOutCubic((age - 0.12) / 0.60) * maxR;
                            float rIn2 = smoothstep(0.30, 0.86, age) * (maxR + 0.14);
                            float d2 = max(max(rDist - rOut2, rIn2 - rDist), dBtn);
                            float d2Lit = max(max(rDistLit - rOut2, rIn2 - rDistLit), dBtn);
                            float d2Shad = max(max(rDistShad - rOut2, rIn2 - rDistShad), dBtn);
                            if (age > 0.11) {
                                vec3 c2 = shadeCleanPaper(d2, d2Lit, u_colorMid, p.x - orig.x, 0.0, p.y, sh);
                                compositePaper(col, alpha, d2, d2Shad, aa, c2, 0.30, sh);
                            }

                            // Layer 3: Crisp thin golden inner leading ring
                            float ringR = easeOutCubic(age / 0.56) * maxR * 0.92;
                            float ringThick = 0.075 * (1.0 - smoothstep(0.20, 0.72, age)) * smoothstep(0.0, 0.05, age);
                            if (ringThick > 0.002) {
                                float dRing = max(abs(rDist - ringR) - ringThick, dBtn);
                                float dRingLit = max(abs(rDistLit - ringR) - ringThick, dBtn);
                                float dRingShad = max(abs(rDistShad - ringR) - ringThick, dBtn);
                                vec3 cRing = shadeCleanPaper(dRing, dRingLit, u_colorInner, p.x - orig.x, 0.0, p.y, sh);
                                compositePaper(col, alpha, dRing, dRingShad, aa, cRing, 0.25, sh);
                            }

                            // Inner button perimeter flash rim catching the hit wave
                            float rimAmt = sin(clamp((age - 0.08) / 0.48, 0.0, 1.0) * PI);
                            float rimThick = 0.068 * rimAmt;
                            if (rimThick > 0.002) {
                                float dRim = max(dBtn, -dBtn - rimThick);
                                compositePaper(col, alpha, dRim, 10.0, aa, u_colorCore, 0.0, sh);
                            }

                            // Tactile folded diamond click dot popping cleanly at exact origin
                            float dotEnv = smoothstep(0.0, 0.05, age) * (1.0 - smoothstep(0.16, 0.44, age));
                            if (dotEnv > 0.01) {
                                float dDot = max(sdPaperDiamond(p, orig, 0.145 * dotEnv, age * 2.5, 0.0), dBtn);
                                vec3 cDot = shadeCleanPaper(dDot, dDot + 0.01, u_colorCore, p.x - orig.x, 0.85, p.y, sh);
                                compositePaper(col, alpha, dDot, 10.0, aa, cDot, 0.0, sh);
                            }
                        }
                    }

                    // ==============================================================
                    // MODE 1: STAMP BURST — Perimeter sunburst tabs + scallop ring
                    // ==============================================================
                    else if (u_mode < 1.5) {
                        if (age <= 0.94) {
                            // 10 die-cut rounded paper rays erupting cleanly outward from the button border
                            for (int k = 0; k < 10; k++) {
                                float fk = float(k);
                                vec2 anchor;
                                float baseAng;
                                // 3 top, 3 bottom, 2 left, 2 right
                                if (k < 3) {
                                    float u = (fk - 1.0) * 0.62;
                                    anchor = vec2(u * bHalf.x, bHalf.y);
                                    baseAng = PI * 0.5 - u * 0.36;
                                } else if (k < 6) {
                                    float u = (fk - 4.0) * 0.62;
                                    anchor = vec2(u * bHalf.x, -bHalf.y);
                                    baseAng = -PI * 0.5 + u * 0.36;
                                } else if (k < 8) {
                                    float u = (fk - 6.5) * 0.62;
                                    anchor = vec2(-bHalf.x, u * bHalf.y);
                                    baseAng = PI - u * 0.34;
                                } else {
                                    float u = (fk - 8.5) * 0.62;
                                    anchor = vec2(bHalf.x, u * bHalf.y);
                                    baseAng = u * 0.34;
                                }

                                // Slight wave ripple delay fanning out from the exact click point
                                float delay = length(anchor - orig) * 0.042;
                                float aRay = age - delay;
                                if (aRay > 0.0 && aRay < 0.78) {
                                    vec2 dir = vec2(cos(baseAng), sin(baseAng));
                                    float reach = (0.72 + hash1(fk * 5.3 + fj * 2.1) * 0.30) * u_spread;
                                    float tip = easeOutBack(aRay / 0.36) * reach;
                                    float tail = smoothstep(0.14, 0.74, aRay) * (reach + 0.14);
                                    if (tip > tail + 0.02) {
                                        float rad = mix(0.088, 0.042, clamp(aRay / 0.78, 0.0, 1.0)) *
                                                    (0.55 + 0.45 * smoothstep(0.0, 0.07, aRay));
                                        vec2 pA = anchor + dir * (tail - 0.10);
                                        vec2 pB = anchor + dir * tip;
                                        float dRay = max(sdCapsule(p, pA, pB, rad), -dBtn + 0.002);
                                        float dRayLit = max(sdCapsule(p + litOff, pA, pB, rad), -dBtn + 0.002);
                                        float dRayShad = max(sdCapsule(p - shadOff * 0.75, pA, pB, rad), -dBtn + 0.002);

                                        vec3 rayColBase = (mod(fk, 3.0) < 1.0) ? u_colorOuter :
                                                          ((mod(fk, 3.0) < 2.0) ? u_colorMid : u_colorInner);
                                        vec3 rayCol = shadeCleanPaper(dRay, dRayLit, rayColBase, 0.0, 0.0, p.y, sh);
                                        compositePaper(col, alpha, dRay, dRayShad, aa, rayCol, 0.24, sh);
                                    }
                                }
                            }

                            // Crisp expanding scalloped die-cut burst halo right outside the button box
                            float scT = clamp(age / 0.68, 0.0, 1.0);
                            float scEase = easeOutCubic(scT);
                            float scDist = mix(0.02, 0.56 * u_spread, scEase);
                            float scAngle = atan(p.y, p.x);
                            float scallop = cos(scAngle * 14.0 + fj * 1.4) * 0.048 * (1.0 - scT);
                            float scThick = 0.068 * (1.0 - scT) * smoothstep(0.0, 0.05, age);
                            if (scThick > 0.002) {
                                float dSc = max(abs(dBtn - scDist - scallop) - scThick, -dBtn);
                                float dScLit = max(abs(sdRoundBox(p + litOff, bHalf, bRad) - scDist - scallop) - scThick, -dBtn);
                                vec3 scCol = shadeCleanPaper(dSc, dScLit, u_colorCore, 0.0, 0.0, p.y, sh);
                                compositePaper(col, alpha, dSc, 10.0, aa, scCol, 0.0, sh);
                            }

                            // Inside-button tactile stamp frame (leaves center text crisp & readable)
                            float inT = clamp(age / 0.44, 0.0, 1.0);
                            float frameThick = mix(0.24, 0.03, easeOutCubic(inT)) * (1.0 - smoothstep(0.50, 1.0, inT));
                            if (frameThick > 0.003) {
                                float dFrameOuter = max(dBtn, -dBtn - frameThick);
                                float dFrameOuterLit = max(dBtn, -sdRoundBox(p + litOff, bHalf, bRad) - frameThick);
                                vec3 fCol = shadeCleanPaper(dFrameOuter, dFrameOuterLit, u_colorOuter, 0.0, 0.0, p.y, sh);
                                compositePaper(col, alpha, dFrameOuter, 10.0, aa, fCol, 0.0, sh);
                            }

                            // 6 flipping corner diamond pips springing off the perimeter
                            for (int m = 0; m < 6; m++) {
                                float fm = float(m);
                                float ang = fm * (PI * 2.0 / 6.0) + 0.52 + fj * 0.45;
                                vec2 perim = vec2(cos(ang) * bHalf.x * 0.88, sin(ang) * bHalf.y * 0.92);
                                float pAge = age - 0.05;
                                if (pAge > 0.0 && pAge < 0.72) {
                                    float pNorm = pAge / 0.72;
                                    float push = (0.48 + 0.25 * hash1(fm * 3.1 + fj)) * u_spread * easeOutCubic(pNorm);
                                    vec2 pos = perim + vec2(cos(ang), sin(ang)) * push;
                                    float sz = 0.105 * (1.0 - pNorm * pNorm) * smoothstep(0.0, 0.05, pAge);
                                    float dPip = max(sdPaperDiamond(p, pos, sz, ang + pAge * 5.0, pAge * 10.0 + fm), -dBtn);
                                    vec3 pCol = (mod(fm, 2.0) < 0.5) ? u_colorCore : u_colorInner;
                                    compositePaper(col, alpha, dPip, 10.0, aa, pCol, 0.0, sh);
                                }
                            }
                        }
                    }

                    // ==============================================================
                    // MODE 2: FOLD SWEEP — Slanted origami ribbons sliding across
                    // ==============================================================
                    else if (u_mode < 2.5) {
                        if (age <= 0.96) {
                            float slant = 0.34;
                            float sx = p.x - p.y * slant;
                            float sxLit = (p.x + litOff.x) - (p.y + litOff.y) * slant;
                            float sxShad = (p.x - shadOff.x) - (p.y - shadOff.y) * slant;

                            // Sweep direction responds naturally to which side of the button you clicked
                            float dirX = (orig.x > 0.25) ? -1.0 : 1.0;
                            float travel = (bHalf.x * 2.0 + 1.55) * max(u_spread, 0.85);
                            float startX = -dirX * (bHalf.x + 0.78);

                            // Layer 0: Wide deep cardstock base sheet
                            float c0 = startX + dirX * easeOutCubic((age) / 0.72) * travel;
                            float w0 = 0.98 * u_spread * sin(clamp(age / 0.88, 0.0, 1.0) * PI);
                            float d0 = max(abs(sx - c0) - w0, dBtn);
                            float d0Lit = max(abs(sxLit - c0) - w0, dBtn);
                            if (w0 > 0.005) {
                                vec3 col0 = shadeCleanPaper(d0, d0Lit, u_colorBack, p.y, 0.85, p.y, sh);
                                compositePaper(col, alpha, d0, 10.0, aa, col0, 0.0, sh);
                            }

                            // Layer 1: Rich accent slanted band with cast shadow
                            float c1 = startX + dirX * easeOutCubic((age - 0.06) / 0.68) * travel;
                            float w1 = 0.68 * u_spread * sin(clamp((age - 0.04) / 0.84, 0.0, 1.0) * PI);
                            float d1 = max(abs(sx - c1) - w1, dBtn);
                            float d1Lit = max(abs(sxLit - c1) - w1, dBtn);
                            float d1Shad = max(abs(sxShad - c1) - w1, dBtn);
                            if (w1 > 0.005) {
                                vec3 col1 = shadeCleanPaper(d1, d1Lit, u_colorOuter, p.y, 0.95, p.y, sh);
                                compositePaper(col, alpha, d1, d1Shad, aa, col1, 0.36, sh);
                            }

                            // Layer 2: Mid vivid origami fold ribbon
                            float c2 = startX + dirX * easeOutCubic((age - 0.12) / 0.66) * travel;
                            float w2 = 0.38 * u_spread * sin(clamp((age - 0.08) / 0.78, 0.0, 1.0) * PI);
                            float d2 = max(abs(sx - c2) - w2, dBtn);
                            float d2Lit = max(abs(sxLit - c2) - w2, dBtn);
                            float d2Shad = max(abs(sxShad - c2) - w2, dBtn);
                            if (w2 > 0.005) {
                                vec3 col2 = shadeCleanPaper(d2, d2Lit, u_colorMid, p.y, 1.0, p.y, sh);
                                compositePaper(col, alpha, d2, d2Shad, aa, col2, 0.32, sh);
                            }

                            // Layer 3: Crisp marigold bookmark strip
                            float c3 = startX + dirX * easeOutCubic((age - 0.16) / 0.62) * travel;
                            float w3 = 0.16 * u_spread * sin(clamp((age - 0.12) / 0.72, 0.0, 1.0) * PI);
                            float d3 = max(abs(sx - c3) - w3, dBtn);
                            float d3Lit = max(abs(sxLit - c3) - w3, dBtn);
                            float d3Shad = max(abs(sxShad - c3) - w3, dBtn);
                            if (w3 > 0.005) {
                                vec3 col3 = shadeCleanPaper(d3, d3Lit, u_colorInner, p.y, 0.6, p.y, sh);
                                compositePaper(col, alpha, d3, d3Shad, aa, col3, 0.25, sh);
                            }

                            // Layer 4: Razor-thin ivory leading fold edge
                            float c4 = startX + dirX * easeOutCubic((age - 0.04) / 0.62) * travel;
                            float w4 = 0.048 * sin(clamp((age - 0.02) / 0.70, 0.0, 1.0) * PI);
                            float d4 = max(abs(sx - c4) - w4, dBtn);
                            if (w4 > 0.004) {
                                compositePaper(col, alpha, d4, 10.0, aa, u_colorCore, 0.0, sh);
                            }

                            // Playful folded paper corner tab popping on the destination top corner
                            float tabAge = age - 0.24;
                            if (tabAge > 0.0 && tabAge < 0.56) {
                                float tabEnv = sin((tabAge / 0.56) * PI);
                                vec2 tabCorner = vec2(dirX * (bHalf.x + 0.04), bHalf.y + 0.04);
                                vec2 tabPos = tabCorner + vec2(dirX * 0.18, 0.20) * easeOutBack(tabAge / 0.28) * u_spread;
                                float dTab = max(sdPaperDiamond(p, tabPos, 0.14 * tabEnv, dirX * tabAge * 4.2, tabAge * 5.0), -dBtn);
                                float dTabShad = max(sdPaperDiamond(p - shadOff * 0.6, tabPos, 0.14 * tabEnv, dirX * tabAge * 4.2, tabAge * 5.0), -dBtn);
                                vec3 tabCol = shadeCleanPaper(dTab, dTab + 0.01, u_colorInner, p.x - tabPos.x, 0.9, p.y, sh);
                                compositePaper(col, alpha, dTab, dTabShad, aa, tabCol, 0.22, sh);
                            }
                        }
                    }

                    // ==============================================================
                    // MODE 3: CONFETTI POP — Tactile snap + tumbling paper cutouts
                    // ==============================================================
                    else {
                        if (age <= 1.08) {
                            // Subtle quick inner button border punch for immediate tactile feedback
                            float punchT = clamp(age / 0.38, 0.0, 1.0);
                            float pThick = mix(0.16, 0.01, easeOutCubic(punchT)) * (1.0 - punchT);
                            if (pThick > 0.003) {
                                float dPunch = max(dBtn, -dBtn - pThick);
                                compositePaper(col, alpha, dPunch, 10.0, aa, u_colorOuter, 0.0, sh);
                            }

                            // Crisp micro folded-diamond snap at exact click point
                            float snapEnv = smoothstep(0.0, 0.04, age) * (1.0 - smoothstep(0.12, 0.34, age));
                            if (snapEnv > 0.01) {
                                float dSnap = max(sdPaperDiamond(p, orig, 0.13 * snapEnv, age * 3.0, 0.0), dBtn);
                                compositePaper(col, alpha, dSnap, 10.0, aa, u_colorCore, 0.0, sh);
                            }

                            // 14 deterministic cut-paper confetti shapes bursting outward from perimeter
                            for (int k = 0; k < 14; k++) {
                                float fk = float(k);
                                float seedA = hash1(fk * 7.3 + fj * 3.7 + 1.1);
                                float seedB = hash1(fk * 13.1 + fj * 5.9 + 2.4);
                                float seedC = hash1(fk * 19.7 + fj * 2.3 + 4.8);

                                // Distribute launch anchors evenly around the rounded rectangle perimeter
                                float ang = fk * (PI * 2.0 / 14.0) + (seedA - 0.5) * 0.28 + fj * 0.25;
                                vec2 dir = vec2(cos(ang), sin(ang));
                                vec2 launchPt = vec2(
                                    clamp(dir.x * bHalf.x * 1.12, -bHalf.x * 0.96, bHalf.x * 0.96),
                                    clamp(dir.y * bHalf.y * 1.25, -bHalf.y * 0.92, bHalf.y * 0.92)
                                );
                                // Bias slightly toward click X so every tap feels uniquely anchored
                                launchPt.x = mix(launchPt.x, clamp(orig.x, -bHalf.x * 0.9, bHalf.x * 0.9), 0.18);

                                float pLife = 0.72 + seedB * 0.32;
                                float pAge = age - seedC * 0.05;
                                if (pAge > 0.0 && pAge < pLife) {
                                    float pn = pAge / pLife;
                                    // Heavy paper air drag + gentle upward loft & flutter + gravity droop
                                    float drag = 1.0 - exp(-pAge * 4.4);
                                    float reach = (0.58 + seedB * 0.62) * u_spread;
                                    vec2 velOffset = dir * (reach * drag)
                                        + vec2(sin(pAge * (8.0 + seedA * 4.0) + fk * 2.1) * 0.095 * pn,
                                               0.22 * drag - 0.48 * pAge * pAge);
                                    vec2 pos = launchPt + velOffset;

                                    float szBase = 0.095 + seedA * 0.036;
                                    float sz = szBase * smoothstep(0.0, 0.04, pAge) * (1.0 - smoothstep(0.58, 1.0, pn));
                                    float rotAng = fk * 1.3 + (seedC > 0.5 ? 1.0 : -1.0) * pAge * (4.0 + seedB * 3.8);
                                    float flipPh = pAge * (7.5 + seedA * 5.0) + fk * 2.2;

                                    float dShape;
                                    float dShapeShad;
                                    float kind = mod(fk, 4.0);
                                    vec2 q = rot2(p - pos, rotAng);
                                    vec2 qS = rot2(p - shadOff * 0.55 - pos, rotAng);
                                    float fx = abs(cos(flipPh)) * 0.84 + 0.16;
                                    q.x /= fx;
                                    qS.x /= fx;

                                    if (kind < 1.0) {
                                        // Flipped diamond pip
                                        dShape = (abs(q.x) * 1.24 + abs(q.y) * 0.94 - sz) * fx * 0.72;
                                        dShapeShad = (abs(qS.x) * 1.24 + abs(qS.y) * 0.94 - sz) * fx * 0.72;
                                    } else if (kind < 2.0) {
                                        // Confetti capsule ribbon strip
                                        dShape = sdCapsule(q, vec2(-sz * 0.78, 0.0), vec2(sz * 0.78, 0.0), sz * 0.36) * fx;
                                        dShapeShad = sdCapsule(qS, vec2(-sz * 0.78, 0.0), vec2(sz * 0.78, 0.0), sz * 0.36) * fx;
                                    } else if (kind < 3.0) {
                                        // Origami triangle chip
                                        dShape = sdEquiTriangle(q, sz * 1.02) * fx;
                                        dShapeShad = sdEquiTriangle(qS, sz * 1.02) * fx;
                                    } else {
                                        // Crisp mini paper disc
                                        dShape = (length(q) - sz * 0.78) * fx;
                                        dShapeShad = (length(qS) - sz * 0.78) * fx;
                                    }

                                    // Keep confetti popping outward from behind the button border so text stays crisp
                                    dShape = max(dShape, -dBtn);
                                    dShapeShad = max(dShapeShad, -dBtn);

                                    vec3 pBase = (mod(fk, 4.0) < 1.0) ? u_colorOuter :
                                                 ((mod(fk, 4.0) < 2.0) ? u_colorMid :
                                                 ((mod(fk, 4.0) < 3.0) ? u_colorInner : u_colorCore));
                                    vec3 pCol = shadeCleanPaper(dShape, dShape + 0.01, pBase, q.x, 0.35, p.y, sh * 0.85);
                                    compositePaper(col, alpha, dShape, dShapeShad, aa, pCol, 0.22, sh);
                                }
                            }
                        }
                    }
                }

                // Pure clean premultiplied flat-paper output (strictly zero grain noise)
                col = min(max(col, vec3(0.0)), vec3(alpha));
                gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
            }`;

  const MODE_MAP = { ripple: 0.0, stamp: 1.0, fold: 2.0, confetti: 3.0 };

  /**
   * One canvas, many buttons.
   *
   * The original effect owns a single element and one WebGL context each. The
   * atlas has ~14 pressable controls, which would mean 14 live GL contexts on
   * top of the map, the liquid layer and the player effects. Instead this layer
   * keeps ONE canvas and ONE context and simply re-parents the canvas into
   * whichever control was pressed: the context belongs to the canvas, so moving
   * it in the DOM costs nothing. The canvas sits at z-index -1 inside the
   * control (above its paper background, below its label) exactly like the
   * stand-alone version.
   */
  class WebGLPaperPressLayer {
    constructor(options = {}) {
      this.options = Object.assign({
        mode: 'ripple',
        colorBack: [0.886, 0.863, 0.796],
        colorOuter: [0.690, 0.263, 0.114],
        colorMid: [0.788, 0.396, 0.180],
        colorInner: [0.847, 0.820, 0.745],
        colorCore: [0.957, 0.945, 0.906],
        speed: 1.15,
        shadowDepth: 0.9,
        spread: 0.92,
        stopMotionFps: 0,
        overflowPad: 10
      }, options);

      this.canvas = document.createElement('canvas');
      Object.assign(this.canvas.style, {
        position: 'absolute',
        pointerEvents: 'none',
        zIndex: '-1',
        display: 'block'
      });
      this.canvas.className = 'fx-press-canvas';

      this.element = null;
      this.startTime = performance.now();
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.btnCenter = [1, 1];
      this.btnHalfSize = [1, 1];
      this.btnRadius = 0;
      this.maxClicks = 4;
      this.clicks = new Float32Array(this.maxClicks * 4);
      this.clickIndex = 0;
      this.rafId = null;
      this.isDestroyed = false;

      const glOpts = { alpha: true, premultipliedAlpha: true, antialias: true };
      this.gl = this.canvas.getContext('webgl', glOpts) ||
                this.canvas.getContext('experimental-webgl', glOpts);
      if (!this.gl) return;

      this.gl.disable(this.gl.BLEND);
      if (!this._initShaders()) {
        this.gl = null;
        return;
      }
      this._initBuffers();
    }

    get ready() { return !!this.gl; }

    /* Attach the shared canvas to a control and fire one press. */
    press(el, clientX, clientY) {
      if (!this.gl || this.isDestroyed || !el) return false;
      if (this.element !== el) {
        this.element = el;
        /* A new target means new geometry: retire any ring still running. */
        this.clicks.fill(0);
        this.clickIndex = 0;
        el.classList.add('has-fx-press');
        /* The canvas may have been pinned to the document by an interrupted
           press; put it back where a control expects it. */
        Object.assign(this.canvas.style, { position: 'absolute', zIndex: '-1', inset: 'auto' });
        el.appendChild(this.canvas);
      }
      this.resize();
      const rect = el.getBoundingClientRect();
      /* Where the control stood at the moment it was pressed. If the list or
         the sheet re-renders underneath the ring, this is where the ring
         finishes instead of being thrown away with the old node. */
      this.pressRect = { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
      const width = Math.max(rect.width, 1);
      const height = Math.max(rect.height, 1);
      const hasPoint = typeof clientX === 'number' && typeof clientY === 'number';
      const nx = hasPoint ? Math.max(0, Math.min(1, (clientX - rect.left) / width)) : 0.5;
      const ny = hasPoint ? Math.max(0, Math.min(1, 1 - (clientY - rect.top) / height)) : 0.5;
      this.triggerClick(nx, ny);
      return true;
    }

    /* The control was re-rendered under the ring. Pin the canvas to the
       viewport where the control stood and let the sweep finish: the press
       happened, so the paper should show it happening. */
    _pinDetached() {
      const rect = this.pressRect;
      this.element = null;
      if (!rect || !this.canvas) return;
      const pad = this.options.overflowPad;
      if (this.canvas.parentNode !== document.body) document.body.appendChild(this.canvas);
      Object.assign(this.canvas.style, {
        position: 'fixed',
        left: (rect.left - pad) + 'px',
        top: (rect.top - pad) + 'px',
        width: (rect.width + pad * 2) + 'px',
        height: (rect.height + pad * 2) + 'px',
        zIndex: '45',
        pointerEvents: 'none'
      });
    }

    /* Park the canvas out of the document once nothing is animating. */
    detach() {
      if (this.canvas.parentNode) this.canvas.parentNode.removeChild(this.canvas);
      this.element = null;
      this.pressRect = null;
      Object.assign(this.canvas.style, { position: 'absolute', zIndex: '-1', inset: 'auto', left: '', top: '', width: '', height: '' });
      this.clicks.fill(0);
    }

    _compileShader(type, source) {
      const gl = this.gl;
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        console.error('WebGLPaperPressLayer shader error:', gl.getShaderInfoLog(shader));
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
      gl.useProgram(this.program);

      this.uniforms = {
        resolution: gl.getUniformLocation(this.program, 'u_resolution'),
        btnCenter: gl.getUniformLocation(this.program, 'u_btnCenter'),
        btnHalfSize: gl.getUniformLocation(this.program, 'u_btnHalfSize'),
        btnRadius: gl.getUniformLocation(this.program, 'u_btnRadius'),
        time: gl.getUniformLocation(this.program, 'u_time'),
        stepFps: gl.getUniformLocation(this.program, 'u_stepFps'),
        mode: gl.getUniformLocation(this.program, 'u_mode'),
        speed: gl.getUniformLocation(this.program, 'u_speed'),
        shadowDepth: gl.getUniformLocation(this.program, 'u_shadowDepth'),
        spread: gl.getUniformLocation(this.program, 'u_spread'),
        clicks: gl.getUniformLocation(this.program, 'u_clicks'),
        colorBack: gl.getUniformLocation(this.program, 'u_colorBack'),
        colorOuter: gl.getUniformLocation(this.program, 'u_colorOuter'),
        colorMid: gl.getUniformLocation(this.program, 'u_colorMid'),
        colorInner: gl.getUniformLocation(this.program, 'u_colorInner'),
        colorCore: gl.getUniformLocation(this.program, 'u_colorCore')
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

    _clearFrame() {
      if (!this.gl) return;
      this.gl.clearColor(0, 0, 0, 0);
      this.gl.clear(this.gl.COLOR_BUFFER_BIT);
    }

    _getNormPos(clientX, clientY) {
      if (!this.element) return { x: 0.5, y: 0.5 };
      const rect = this.element.getBoundingClientRect();
      return {
        x: Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(rect.width, 1))),
        y: Math.max(0, Math.min(1, 1.0 - (clientY - rect.top) / Math.max(rect.height, 1)))
      };
    }

    triggerClick(normX = 0.5, normY = 0.5) {
      if (!this.gl || this.isDestroyed) return;
      const now = (performance.now() - this.startTime) * 0.001;
      const i = this.clickIndex * 4;
      this.clicks[i] = Math.max(0, Math.min(1, normX));
      this.clicks[i + 1] = Math.max(0, Math.min(1, normY));
      this.clicks[i + 2] = now;
      this.clicks[i + 3] = 1.0;
      this.clickIndex = (this.clickIndex + 1) % this.maxClicks;
      this.resize();
      if (!this.rafId) this._animate();
    }

    resize() {
      if (!this.gl || !this.element) return;
      const pad = this.options.overflowPad;
      const cs = window.getComputedStyle(this.element);
      const bl = parseFloat(cs.borderLeftWidth) || 0;
      const bt = parseFloat(cs.borderTopWidth) || 0;
      const borderRad = parseFloat(cs.borderTopLeftRadius) || 0;
      const boxW = Math.max(1, this.element.offsetWidth);
      const boxH = Math.max(1, this.element.offsetHeight);
      const cssW = boxW + pad * 2;
      const cssH = boxH + pad * 2;

      this.canvas.style.left = (-pad - bl) + 'px';
      this.canvas.style.top = (-pad - bt) + 'px';
      this.canvas.style.width = cssW + 'px';
      this.canvas.style.height = cssH + 'px';

      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.floor(cssW * this.dpr));
      const h = Math.max(1, Math.floor(cssH * this.dpr));
      if (this.canvas.width !== w || this.canvas.height !== h) {
        this.canvas.width = w;
        this.canvas.height = h;
        this.gl.viewport(0, 0, w, h);
      }

      this.btnCenter = [w * 0.5, h * 0.5];
      this.btnHalfSize = [boxW * 0.5 * this.dpr, boxH * 0.5 * this.dpr];
      this.btnRadius = Math.min(borderRad * this.dpr, Math.min(this.btnHalfSize[0], this.btnHalfSize[1]));
    }

    _animate() {
      if (this.isDestroyed || !this.gl || !this.program) return;
      /* A press that started inside a list which has since re-rendered keeps
         its ring: it is moved out and finishes where the control was. */
      if (this.element && !this.element.isConnected) this._pinDetached();
      if (!this.element && !this.canvas.parentNode) return;
      const gl = this.gl;
      const now = (performance.now() - this.startTime) * 0.001;
      const spd = Math.max(this.options.speed, 0.35);
      const maxRawAge = (this.options.mode === 'confetti' ? 1.12 : 1.02) + 0.06;

      let hasActive = false;
      for (let i = 0; i < this.maxClicks; i++) {
        const idx = i * 4;
        if (this.clicks[idx + 3] > 0.5) {
          if ((now - this.clicks[idx + 2]) * spd > maxRawAge) this.clicks[idx + 3] = 0.0;
          else hasActive = true;
        }
      }

      if (!hasActive) {
        this._clearFrame();
        this.rafId = null;
        /* Nothing left to draw: leave the control's DOM exactly as we found it. */
        this.detach();
        return;
      }

      this._clearFrame();
      gl.useProgram(this.program);
      gl.uniform2f(this.uniforms.resolution, this.canvas.width, this.canvas.height);
      gl.uniform2f(this.uniforms.btnCenter, this.btnCenter[0], this.btnCenter[1]);
      gl.uniform2f(this.uniforms.btnHalfSize, this.btnHalfSize[0], this.btnHalfSize[1]);
      gl.uniform1f(this.uniforms.btnRadius, this.btnRadius);
      gl.uniform1f(this.uniforms.time, now);
      gl.uniform1f(this.uniforms.stepFps, this.options.stopMotionFps);
      gl.uniform1f(this.uniforms.mode, MODE_MAP[this.options.mode] || 0.0);
      gl.uniform1f(this.uniforms.speed, this.options.speed);
      gl.uniform1f(this.uniforms.shadowDepth, this.options.shadowDepth);
      gl.uniform1f(this.uniforms.spread, this.options.spread);
      gl.uniform4fv(this.uniforms.clicks, this.clicks);
      gl.uniform3fv(this.uniforms.colorBack, this.options.colorBack);
      gl.uniform3fv(this.uniforms.colorOuter, this.options.colorOuter);
      gl.uniform3fv(this.uniforms.colorMid, this.options.colorMid);
      gl.uniform3fv(this.uniforms.colorInner, this.options.colorInner);
      gl.uniform3fv(this.uniforms.colorCore, this.options.colorCore);
      gl.drawArrays(gl.TRIANGLES, 0, 6);

      this.rafId = requestAnimationFrame(() => this._animate());
    }

    destroy() {
      this.isDestroyed = true;
      if (this.rafId) cancelAnimationFrame(this.rafId);
      if (this.gl && this.gl.getExtension('WEBGL_lose_context')) this.gl.getExtension('WEBGL_lose_context').loseContext();
      this.detach();
    }
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = WebGLPaperPressLayer;
  } else {
    global.WebGLPaperPressLayer = WebGLPaperPressLayer;
  }
})(typeof window !== 'undefined' ? window : this);
