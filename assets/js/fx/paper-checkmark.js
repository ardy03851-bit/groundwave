(function () {
/*
 * WebGLPaperCheckmarkEffect — Standalone 2D WebGL Effect
 * Style: Studio Coral Flat-Cut Cardstock · Grain-Free · 60 FPS
 *
 * Usage:
 *   const container = document.getElementById("myCheckmark");
 *   const hitBtn = document.getElementById("myCheckmarkBtn"); // optional
 *   const fx = new WebGLPaperCheckmarkEffect(container, {
 *       checked: false,
 *       hitTarget: hitBtn,
 *       onChange: (checked, state) => console.log(checked, state)
 *   });
 *
 *   fx.toggle();
 *   fx.setChecked(true);
 *   fx.replay();
 *   fx.destroy();
 *
 * Container should be a square element with position: relative.
 * Canvas occupies 100% of container; the badge fills ~34% radius
 * so expanding burst rings and radial ticks never clip.
 */
const VERTEX_SHADER_SOURCE = "attribute vec2 a_position;\nvoid main() {\n    gl_Position = vec4(a_position, 0.0, 1.0);\n}";

const FRAGMENT_SHADER_SOURCE = "#ifdef GL_FRAGMENT_PRECISION_HIGH\nprecision highp float;\n#else\nprecision mediump float;\n#endif\n\nuniform vec2  u_resolution;\nuniform float u_hover;\nuniform float u_badgeScale;\nuniform float u_ringProgress;\nuniform float u_fillMarigold;\nuniform float u_fillTangerine;\nuniform float u_fillCoral;\nuniform float u_checkProgress;\nuniform float u_checkTrail;\nuniform float u_checkScale;\nuniform float u_checkTilt;\nuniform float u_burstTime;\nuniform float u_sheenProgress;\nuniform float u_uncheckTime;\n\nconst float PI = 3.14159265359;\nconst float TWO_PI = 6.28318530718;\nconst float R_BADGE = 0.34;\n\n// Studio Coral matte flat-cut paper palette (zero grain)\nconst vec3 COL_SHADOW     = vec3(0.086, 0.078, 0.063);\nconst vec3 COL_SLATE_BASE = vec3(0.110, 0.102, 0.086);\nconst vec3 COL_SLATE_RIM  = vec3(0.486, 0.459, 0.396);\nconst vec3 COL_CORAL_DARK = vec3(0.545, 0.196, 0.086);\nconst vec3 COL_CORAL      = vec3(0.690, 0.263, 0.114);\nconst vec3 COL_TANGERINE  = vec3(0.796, 0.451, 0.235);\nconst vec3 COL_MARIGOLD   = vec3(0.847, 0.820, 0.745);\nconst vec3 COL_CREAM      = vec3(0.957, 0.945, 0.906);\n\n// Exact premultiplied source-over compositing helper\nvoid over(inout vec3 pCol, inout float pA, vec3 srcCol, float srcA) {\n    float a = clamp(srcA, 0.0, 1.0);\n    pCol = srcCol * a + pCol * (1.0 - a);\n    pA = a + pA * (1.0 - a);\n}\n\n// 2D rotation helper\nvec2 rot2(vec2 p, float ang) {\n    float c = cos(ang);\n    float s = sin(ang);\n    return vec2(p.x * c - p.y * s, p.x * s + p.y * c);\n}\n\n// Convert signed distance to crisp anti-aliased coverage mask\nfloat fillMask(float d, float aa) {\n    return 1.0 - smoothstep(-aa, aa, d);\n}\n\n// Exact line segment SDF\nfloat sdSegment(vec2 p, vec2 a, vec2 b) {\n    vec2 pa = p - a;\n    vec2 ba = b - a;\n    float denom = max(dot(ba, ba), 0.000001);\n    float h = clamp(dot(pa, ba) / denom, 0.0, 1.0);\n    return length(pa - ba * h);\n}\n\n// Exact rounded-cap circular arc starting at angle startAng clockwise from 12 o clock\nfloat sdArcClockwise(vec2 p, float startAng, float sweepAng, float ra, float rb) {\n    if (sweepAng <= 0.0005) return 10.0;\n    if (sweepAng >= TWO_PI - 0.001) return abs(length(p) - ra) - rb;\n    float mid = startAng + 0.5 * sweepAng;\n    vec2 q = rot2(p, mid);\n    q.x = abs(q.x);\n    float halfA = 0.5 * sweepAng;\n    vec2 sc = vec2(sin(halfA), cos(halfA));\n    float k = (sc.y * q.x > sc.x * q.y) ? dot(q, sc) : length(q);\n    return sqrt(max(0.0, dot(q, q) + ra * ra - 2.0 * ra * k)) - rb;\n}\n\n// Exact rhombus SDF for crisp die-cut diamond confetti tabs\nfloat ndot(vec2 a, vec2 b) {\n    return a.x * b.x - a.y * b.y;\n}\n\nfloat sdRhombus(vec2 p, vec2 b) {\n    p = abs(p);\n    float h = clamp(ndot(b - 2.0 * p, b) / max(dot(b, b), 0.000001), -1.0, 1.0);\n    float d = length(p - 0.5 * b * vec2(1.0 - h, 1.0 + h));\n    return d * sign(p.x * b.y + p.y * b.x - b.x * b.y);\n}\n\n// Exact partial checkmark stroke SDF with constant arc-length parameterization\nfloat sdCheckPartial(vec2 p, float progress, float radius) {\n    if (progress <= 0.001) return 10.0;\n    vec2 A = vec2(-0.150,  0.006);\n    vec2 B = vec2(-0.042, -0.104);\n    vec2 C = vec2( 0.160,  0.112);\n    float lenAB = max(length(B - A), 0.000001);\n    float lenBC = max(length(C - B), 0.000001);\n    float totalLen = lenAB + lenBC;\n    float s = clamp(progress, 0.0, 1.0) * totalLen;\n\n    float d = 10.0;\n    float s1 = min(s, lenAB);\n    vec2 end1 = mix(A, B, s1 / lenAB);\n    d = min(d, sdSegment(p, A, end1));\n\n    if (s > lenAB) {\n        float s2 = s - lenAB;\n        vec2 end2 = mix(B, C, clamp(s2 / lenBC, 0.0, 1.0));\n        d = min(d, sdSegment(p, B, end2));\n    }\n    return d - radius;\n}\n\nvoid main() {\n    float minRes = max(min(u_resolution.x, u_resolution.y), 1.0);\n    // Normalized centered coordinates in [-1, 1] across shorter axis\n    vec2 p = (gl_FragCoord.xy - 0.5 * u_resolution) / (0.5 * minRes);\n    float aa = 2.5 / minRes;\n\n    vec3 pCol = vec3(0.0);\n    float pA = 0.0;\n\n    // =================================================================\n    // 1. Celebratory burst layers erupting strictly BEHIND the badge\n    // =================================================================\n    if (u_burstTime >= 0.0 && u_burstTime < 1.15) {\n        float bt = u_burstTime;\n\n        // Primary expanding Studio Coral shockwave ring\n        float tRing1 = clamp(bt / 0.56, 0.0, 1.0);\n        float invR1 = 1.0 - tRing1;\n        float easeRing1 = 1.0 - invR1 * invR1 * invR1;\n        float r1 = mix(R_BADGE * 0.94, 0.87, easeRing1);\n        float w1 = mix(0.046, 0.003, tRing1) * (1.0 - smoothstep(0.65, 1.0, tRing1));\n        if (w1 > 0.0005) {\n            float dRing1 = abs(length(p) - r1) - w1;\n            float aRing1 = fillMask(dRing1, aa) * (1.0 - smoothstep(0.35, 1.0, tRing1)) * 0.88;\n            over(pCol, pA, COL_CORAL, aRing1);\n        }\n\n        // Secondary delayed Marigold echo ring\n        if (bt > 0.065) {\n            float tRing2 = clamp((bt - 0.065) / 0.50, 0.0, 1.0);\n            float invR2 = 1.0 - tRing2;\n            float easeRing2 = 1.0 - invR2 * invR2 * invR2;\n            float r2 = mix(R_BADGE * 0.92, 0.70, easeRing2);\n            float w2 = mix(0.022, 0.002, tRing2) * (1.0 - smoothstep(0.6, 1.0, tRing2));\n            if (w2 > 0.0005) {\n                float dRing2 = abs(length(p) - r2) - w2;\n                float aRing2 = fillMask(dRing2, aa) * (1.0 - smoothstep(0.32, 1.0, tRing2)) * 0.72;\n                over(pCol, pA, COL_MARIGOLD, aRing2);\n            }\n        }\n\n        // 8 precision radial cut-paper ticks with velocity-driven elongation\n        for (int i = 0; i < 8; i++) {\n            float fi = float(i);\n            float ang = fi * (TWO_PI / 8.0) + 0.392699;\n            float delay = mod(fi, 2.0) * 0.024;\n            float tt = clamp((bt - delay) / 0.48, 0.0, 1.0);\n            if (tt > 0.001 && tt < 0.999) {\n                float easeOut = 1.0 - pow(max(1.0 - tt, 0.0), 3.4);\n                // Bell curve length stretches smoothly while fast, contracts to zero\n                float stretch = sin(tt * PI);\n                float tickLen = mix(0.015, 0.145, stretch * (1.0 - 0.25 * tt));\n                float innerR = mix(R_BADGE * 1.04, 0.79, easeOut);\n                float outerR = innerR + tickLen;\n                float tickW = mix(0.024, 0.005, tt) * smoothstep(0.0, 0.08, tt) * (1.0 - smoothstep(0.75, 1.0, tt));\n                vec2 dir = vec2(cos(ang), sin(ang));\n                float dTick = sdSegment(p, dir * innerR, dir * outerR) - tickW;\n                float aTick = fillMask(dTick, aa);\n                vec3 tickCol = (mod(fi, 2.0) < 0.5) ? COL_CORAL : COL_TANGERINE;\n                if (abs(mod(fi, 4.0) - 2.0) < 0.5) tickCol = COL_MARIGOLD;\n                // Crisp micro shadow beneath floating cut-paper tick\n                float dTickS = sdSegment(p - vec2(0.009, -0.013), dir * innerR, dir * outerR) - tickW;\n                over(pCol, pA, COL_SHADOW, fillMask(dTickS, aa * 1.4) * 0.26 * (1.0 - tt));\n                over(pCol, pA, tickCol, aTick);\n            }\n        }\n\n        // 6 subtle tumbling flat-cut diamond & capsule paper tabs\n        for (int j = 0; j < 6; j++) {\n            float fj = float(j);\n            float baseAng = fj * 1.047198 + 0.18 + sin(fj * 2.13) * 0.16;\n            float delay = 0.035 + mod(fj, 3.0) * 0.025;\n            float tp = clamp((bt - delay) / 0.72, 0.0, 1.0);\n            if (tp > 0.001 && tp < 0.999) {\n                float ease = 1.0 - pow(max(1.0 - tp, 0.0), 3.2);\n                float dist = mix(R_BADGE * 0.88, 0.64 + 0.22 * fract(fj * 0.37 + 0.21), ease);\n                float liftY = sin(tp * PI) * 0.045;\n                vec2 pos = vec2(cos(baseAng), sin(baseAng)) * dist + vec2(0.0, liftY - tp * tp * 0.055);\n                float popScale = smoothstep(0.0, 0.10, tp) * (1.0 - smoothstep(0.55, 1.0, tp));\n                float spin = baseAng + tp * ((mod(fj, 2.0) < 0.5) ? 2.6 : -2.3);\n                vec2 q = rot2(p - pos, spin);\n                vec2 qs = rot2(p - (pos + vec2(0.010, -0.014)), spin);\n                float dTab;\n                float dTabS;\n                if (mod(fj, 2.0) < 0.5) {\n                    vec2 rb = vec2(0.028, 0.040) * popScale;\n                    dTab = sdRhombus(q, max(rb, vec2(0.0001))) - 0.005 * popScale;\n                    dTabS = sdRhombus(qs, max(rb, vec2(0.0001))) - 0.005 * popScale;\n                } else {\n                    float capHalf = 0.024 * popScale;\n                    float capR = 0.016 * popScale;\n                    dTab = sdSegment(q, vec2(-capHalf, 0.0), vec2(capHalf, 0.0)) - capR;\n                    dTabS = sdSegment(qs, vec2(-capHalf, 0.0), vec2(capHalf, 0.0)) - capR;\n                }\n                vec3 tabCol = COL_MARIGOLD;\n                if (j == 1 || j == 4) tabCol = COL_CREAM;\n                if (j == 2 || j == 5) tabCol = COL_CORAL;\n                over(pCol, pA, COL_SHADOW, fillMask(dTabS, aa * 1.4) * 0.28 * popScale);\n                over(pCol, pA, tabCol, fillMask(dTab, aa));\n            }\n        }\n    }\n\n    // Quiet retract ripple wave when toggling back to unchecked\n    if (u_uncheckTime >= 0.0 && u_uncheckTime < 0.44) {\n        float ut = clamp(u_uncheckTime / 0.44, 0.0, 1.0);\n        float invU = 1.0 - ut;\n        float uEase = 1.0 - invU * invU * invU;\n        float uR = mix(R_BADGE * 0.96, 0.56, uEase);\n        float uW = mix(0.020, 0.002, ut);\n        float dU = abs(length(p) - uR) - uW;\n        over(pCol, pA, COL_SLATE_RIM, fillMask(dU, aa) * (1.0 - ut) * 0.45);\n    }\n\n    // Soft hover halo peeking around the badge edge\n    if (u_hover > 0.002) {\n        float hoverR = R_BADGE * u_badgeScale + mix(0.015, 0.062, u_hover);\n        float dHalo = abs(length(p) - hoverR) - 0.014;\n        vec3 haloCol = mix(COL_SLATE_RIM, COL_CORAL, smoothstep(0.1, 0.7, u_fillCoral));\n        over(pCol, pA, haloCol, fillMask(dHalo, aa * 1.2) * u_hover * 0.28);\n    }\n\n    // =================================================================\n    // 2. Main circular matte cardstock badge body & directional shadow\n    // =================================================================\n    float sc = max(u_badgeScale, 0.5);\n    vec2 bp = p / sc;\n    float aaB = aa / sc;\n    float dBadge = length(bp) - R_BADGE;\n    float badgeMask = fillMask(dBadge, aaB);\n\n    // Grounded soft directional drop shadow cast beneath the badge\n    float shadowOff = mix(0.020, 0.028, u_hover);\n    float dBadgeShadow = length(bp - vec2(shadowOff * 0.55, -shadowOff)) - R_BADGE;\n    float shadowSoft = fillMask(dBadgeShadow, aaB * 5.2 + 0.026);\n    over(pCol, pA, COL_SHADOW, shadowSoft * mix(0.46, 0.56, u_hover));\n\n    // Subtle recessed unchecked slate base disc\n    vec3 badgeCol = COL_SLATE_BASE;\n    float badgeA = badgeMask;\n\n    // Inner neutral border ring when unchecked (gently warms on hover)\n    float rimThickness = 0.028;\n    float dRim = abs(length(bp) - (R_BADGE - 0.5 * rimThickness)) - (0.5 * rimThickness);\n    vec3 rimCol = mix(COL_SLATE_RIM, mix(COL_SLATE_RIM, COL_CORAL, 0.55), u_hover);\n    float rimMask = fillMask(dRim, aaB) * badgeMask;\n    badgeCol = mix(badgeCol, rimCol, rimMask * 0.92);\n\n    // Subtle crisp inset shadow along top-left inside edge of unchecked well\n    float dInnerWell = length(bp - vec2(0.012, -0.014)) - (R_BADGE - rimThickness);\n    float wellShade = (1.0 - fillMask(dInnerWell, aaB * 2.5)) * fillMask(length(bp) - (R_BADGE - rimThickness), aaB);\n    badgeCol = mix(badgeCol, COL_SHADOW, wellShade * 0.35 * (1.0 - u_fillCoral));\n\n    // =================================================================\n    // 3. Sweeping perimeter arc + staggered layered iris cardstock fill\n    // =================================================================\n    if (u_ringProgress > 0.001) {\n        float sweep = clamp(u_ringProgress, 0.0, 1.0) * TWO_PI;\n        float arcRa = R_BADGE - 0.5 * rimThickness;\n        float dArc = sdArcClockwise(bp, 0.0, sweep, arcRa, 0.5 * rimThickness);\n        float arcMask = fillMask(dArc, aaB) * badgeMask;\n        badgeCol = mix(badgeCol, COL_CORAL, arcMask);\n    }\n\n    // Offset iris origin toward checkmark elbow B for natural momentum\n    vec2 irisOrigin = vec2(-0.042, -0.088);\n    float maxIrisR = R_BADGE + 0.14;\n\n    // Layer A: Marigold cardstock bloom\n    if (u_fillMarigold > 0.001) {\n        float rm = maxIrisR * u_fillMarigold;\n        float dm = length(bp - irisOrigin) - rm;\n        float am = fillMask(dm, aaB) * badgeMask;\n        badgeCol = mix(badgeCol, COL_MARIGOLD, am);\n    }\n\n    // Layer B: Tangerine cardstock bloom with subtle lip shadow over Marigold\n    if (u_fillTangerine > 0.001) {\n        float rt = maxIrisR * u_fillTangerine;\n        float dt = length(bp - irisOrigin) - rt;\n        float dtS = length((bp - vec2(0.012, -0.014)) - irisOrigin) - rt;\n        float sh = fillMask(dtS, aaB * 2.0) * badgeMask * (1.0 - smoothstep(0.88, 1.0, u_fillTangerine));\n        badgeCol = mix(badgeCol, COL_CORAL_DARK, sh * 0.35);\n        badgeCol = mix(badgeCol, COL_TANGERINE, fillMask(dt, aaB) * badgeMask);\n    }\n\n    // Layer C: Hero Studio Coral matte top cardstock disc\n    if (u_fillCoral > 0.001) {\n        float rc = maxIrisR * u_fillCoral;\n        float dc = length(bp - irisOrigin) - rc;\n        float dcS = length((bp - vec2(0.012, -0.014)) - irisOrigin) - rc;\n        float shc = fillMask(dcS, aaB * 2.0) * badgeMask * (1.0 - smoothstep(0.88, 1.0, u_fillCoral));\n        badgeCol = mix(badgeCol, COL_CORAL_DARK, shc * 0.42);\n        float coralMask = fillMask(dc, aaB) * badgeMask;\n        badgeCol = mix(badgeCol, COL_CORAL, coralMask);\n\n        // Subtle die-cut lower-right thickness crescent for physical cardstock depth\n        float dBackCut = length(bp - vec2(-0.018, 0.022)) - R_BADGE;\n        float crescent = (1.0 - fillMask(dBackCut, aaB * 1.4)) * coralMask;\n        badgeCol = mix(badgeCol, COL_CORAL_DARK, crescent * 0.38);\n\n        // Crisp top-left paper bevel edge highlight\n        float dBevel = length(bp - vec2(0.010, -0.012)) - (R_BADGE - 0.008);\n        float bevel = (1.0 - fillMask(dBevel, aaB * 1.2)) * coralMask;\n        badgeCol = mix(badgeCol, COL_CREAM, bevel * 0.24);\n    }\n\n    // =================================================================\n    // 4. Sweeping diagonal matte studio sheen ribbon (strictly masked)\n    // =================================================================\n    if (u_sheenProgress > 0.001 && u_sheenProgress < 0.999) {\n        vec2 sp = rot2(bp, -0.58);\n        float center = mix(-0.62, 0.62, u_sheenProgress);\n        float bandWide = 1.0 - smoothstep(0.015, 0.11, abs(sp.x - center));\n        float bandThin = 1.0 - smoothstep(0.006, 0.032, abs(sp.x - (center + 0.11)));\n        float sheenFade = sin(u_sheenProgress * PI) * u_fillCoral;\n        badgeCol = mix(badgeCol, COL_CREAM, (bandWide * 0.20 + bandThin * 0.14) * sheenFade * badgeMask);\n    }\n\n    // =================================================================\n    // 5. Layered cut-paper Checkmark stroke draw with spring pop & tilt\n    // =================================================================\n    if (u_checkTrail > 0.002 || u_checkProgress > 0.002) {\n        float ckScale = max(u_checkScale, 0.25);\n        // Pivot smoothly around checkmark elbow optical center\n        vec2 pivot = vec2(0.0, 0.0);\n        vec2 cp = rot2((bp - pivot) / ckScale, u_checkTilt) + pivot;\n        float aaC = aaB / ckScale;\n\n        // Smoothly taper thickness in from zero so there is never an idle dot\n        float rTrail = 0.052 * smoothstep(0.0, 0.08, u_checkTrail);\n        float rCheck = 0.051 * smoothstep(0.0, 0.07, u_checkProgress);\n\n        // Grounded internal drop shadow under the cream paper checkmark\n        if (u_checkProgress > 0.002) {\n            vec2 cpShadow = rot2(((bp - vec2(0.013, -0.019)) - pivot) / ckScale, u_checkTilt) + pivot;\n            float dCS = sdCheckPartial(cpShadow, u_checkProgress, rCheck);\n            float aCS = fillMask(dCS, aaC * 1.65) * badgeMask * smoothstep(0.0, 0.15, u_checkProgress);\n            badgeCol = mix(badgeCol, COL_CORAL_DARK, aCS * 0.62);\n        }\n\n        // Marigold leading paper ribbon tracing slightly ahead of the cream stroke\n        if (u_checkTrail > u_checkProgress + 0.002) {\n            float dTrail = sdCheckPartial(cp, u_checkTrail, rTrail);\n            float aTrail = fillMask(dTrail, aaC) * badgeMask;\n            badgeCol = mix(badgeCol, COL_MARIGOLD, aTrail);\n        }\n\n        // Hero Cream Ivory cardstock checkmark on top\n        if (u_checkProgress > 0.002) {\n            float dCheck = sdCheckPartial(cp, u_checkProgress, rCheck);\n            float aCheck = fillMask(dCheck, aaC) * badgeMask;\n            badgeCol = mix(badgeCol, COL_CREAM, aCheck);\n        }\n    }\n\n    // Composite finished badge onto premultiplied canvas output\n    over(pCol, pA, badgeCol, badgeA);\n    gl_FragColor = vec4(pCol, pA);\n}";
function clamp01(v) {
            return v < 0 ? 0 : (v > 1 ? 1 : v);
        }

function easeOutCubic(t) {
            const u = 1 - clamp01(t);
            return 1 - u * u * u;
        }

function easeInCubic(t) {
            const x = clamp01(t);
            return x * x * x;
        }

function easeInOutCubic(t) {
            const x = clamp01(t);
            return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
        }

function easeOutQuint(t) {
            const u = 1 - clamp01(t);
            return 1 - Math.pow(u, 5);
        }

function easeOutBack(t, overshoot = 1.65) {
            const x = clamp01(t);
            const c3 = overshoot + 1;
            return 1 + c3 * Math.pow(x - 1, 3) + overshoot * Math.pow(x - 1, 2);
        }

class WebGLPaperCheckmarkEffect {
            static _acquireSharedGL() {
                let shared = WebGLPaperCheckmarkEffect._sharedGL;
                if (shared) {
                    return shared;
                }

                const canvas = document.createElement('canvas');
                shared = {
                    canvas,
                    gl: null,
                    program: null,
                    vertexBuffer: null,
                    uniforms: {},
                    ready: false,
                    failed: false,
                    lost: false,
                    warned: false,
                    instances: new Set(),
                    onLost: null,
                    onRestored: null
                };

                shared.onLost = (e) => {
                    e.preventDefault();
                    shared.lost = true;
                    shared.ready = false;
                    // Immediately repaint active instances using the Canvas 2D fallback
                    shared.instances.forEach((inst) => {
                        if (!inst._destroyed) inst._render();
                    });
                };

                shared.onRestored = () => {
                    shared.lost = false;
                    shared.failed = false;
                    WebGLPaperCheckmarkEffect._initSharedGL(shared, true);
                    shared.instances.forEach((inst) => {
                        if (!inst._destroyed) inst._render();
                    });
                };

                canvas.addEventListener('webglcontextlost', shared.onLost, false);
                canvas.addEventListener('webglcontextrestored', shared.onRestored, false);

                WebGLPaperCheckmarkEffect._sharedGL = shared;
                WebGLPaperCheckmarkEffect._initSharedGL(shared, false);
                return shared;
            }

            static _compileShader(gl, type, source) {
                const label = type === gl.VERTEX_SHADER ? 'VERTEX_SHADER' : 'FRAGMENT_SHADER';
                if (typeof gl.isContextLost === 'function' && gl.isContextLost()) {
                    throw new Error(label + ' aborted: WebGL context is lost');
                }
                const shader = gl.createShader(type);
                if (!shader) {
                    throw new Error(label + ' createShader returned null (glError=' + gl.getError() + ')');
                }
                gl.shaderSource(shader, source);
                gl.compileShader(shader);
                if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
                    const rawLog = gl.getShaderInfoLog(shader);
                    const info = rawLog && rawLog.trim() ? rawLog.trim() : 'empty info log';
                    const lost = typeof gl.isContextLost === 'function' ? gl.isContextLost() : false;
                    const errCode = gl.getError();
                    gl.deleteShader(shader);
                    throw new Error(label + ' compile failed: ' + info + ' (contextLost=' + lost + ', glError=' + errCode + ')');
                }
                return shader;
            }

            static _setupGLProgram(shared, gl) {
                const vs = WebGLPaperCheckmarkEffect._compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SOURCE);
                const fs = WebGLPaperCheckmarkEffect._compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SOURCE);

                const program = gl.createProgram();
                if (!program) {
                    gl.deleteShader(vs);
                    gl.deleteShader(fs);
                    throw new Error('createProgram returned null');
                }
                gl.attachShader(program, vs);
                gl.attachShader(program, fs);
                gl.linkProgram(program);

                if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
                    const info = gl.getProgramInfoLog(program) || 'Program link failed.';
                    gl.deleteProgram(program);
                    gl.deleteShader(vs);
                    gl.deleteShader(fs);
                    throw new Error(info);
                }

                gl.deleteShader(vs);
                gl.deleteShader(fs);
                gl.useProgram(program);

                // Single oversized triangle covers full NDC clip space cleanly
                const buffer = gl.createBuffer();
                gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
                gl.bufferData(
                    gl.ARRAY_BUFFER,
                    new Float32Array([-1, -1, 3, -1, -1, 3]),
                    gl.STATIC_DRAW
                );

                const posLoc = gl.getAttribLocation(program, 'a_position');
                gl.enableVertexAttribArray(posLoc);
                gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

                // Pure premultiplied SDF shader needs no blending, depth, or culling
                gl.disable(gl.BLEND);
                gl.disable(gl.DEPTH_TEST);
                gl.disable(gl.CULL_FACE);

                const names = [
                    'u_resolution',
                    'u_hover',
                    'u_badgeScale',
                    'u_ringProgress',
                    'u_fillMarigold',
                    'u_fillTangerine',
                    'u_fillCoral',
                    'u_checkProgress',
                    'u_checkTrail',
                    'u_checkScale',
                    'u_checkTilt',
                    'u_burstTime',
                    'u_sheenProgress',
                    'u_uncheckTime'
                ];
                const uniforms = {};
                for (let i = 0; i < names.length; i++) {
                    uniforms[names[i]] = gl.getUniformLocation(program, names[i]);
                }

                shared.gl = gl;
                shared.program = program;
                shared.vertexBuffer = buffer;
                shared.uniforms = uniforms;
                shared.ready = true;
                shared.failed = false;
            }

            static _initSharedGL(shared, isRestore) {
                let lastReason = 'WebGL context unavailable';

                if (isRestore && shared.gl) {
                    try {
                        WebGLPaperCheckmarkEffect._setupGLProgram(shared, shared.gl);
                        return;
                    } catch (err) {
                        lastReason = err && err.message ? err.message : String(err);
                    }
                } else {
                    // Prefer low-overhead non-MSAA context (analytical SDF already anti-aliases edges)
                    const attempts = [
                        ['webgl', { alpha: true, antialias: false, premultipliedAlpha: true, depth: false, stencil: false, powerPreference: 'default' }],
                        ['webgl2', { alpha: true, antialias: false, premultipliedAlpha: true, depth: false, stencil: false }],
                        ['experimental-webgl', { alpha: true, antialias: false, premultipliedAlpha: true }],
                        ['webgl', null]
                    ];

                    for (let i = 0; i < attempts.length; i++) {
                        const [name, attrs] = attempts[i];
                        try {
                            const gl = attrs ? shared.canvas.getContext(name, attrs) : shared.canvas.getContext(name);
                            if (!gl) continue;
                            if (typeof gl.isContextLost === 'function' && gl.isContextLost()) {
                                lastReason = name + ' context lost immediately after creation';
                                continue;
                            }
                            WebGLPaperCheckmarkEffect._setupGLProgram(shared, gl);
                            return;
                        } catch (err) {
                            lastReason = err && err.message ? err.message : String(err);
                        }
                    }
                }

                shared.ready = false;
                shared.failed = true;
                if (!shared.warned) {
                    shared.warned = true;
                    console.warn('WebGLPaperCheckmarkEffect: ' + lastReason + ' — using Canvas 2D fallback.');
                }
            }

            static _releaseSharedGL(inst) {
                const shared = WebGLPaperCheckmarkEffect._sharedGL;
                if (!shared) return;
                shared.instances.delete(inst);
                if (shared.instances.size === 0) {
                    shared.canvas.removeEventListener('webglcontextlost', shared.onLost);
                    shared.canvas.removeEventListener('webglcontextrestored', shared.onRestored);
                    if (shared.gl && !(typeof shared.gl.isContextLost === 'function' && shared.gl.isContextLost())) {
                        if (shared.vertexBuffer) shared.gl.deleteBuffer(shared.vertexBuffer);
                        if (shared.program) shared.gl.deleteProgram(shared.program);
                    }
                    WebGLPaperCheckmarkEffect._sharedGL = null;
                }
            }

            /**
             * @param {HTMLElement} container Square wrapper holding the effect canvas.
             * @param {Object} [options]
             * @param {boolean} [options.checked=false] Initial checked state.
             * @param {HTMLElement|null} [options.hitTarget=null] Optional interactive trigger button inside container.
             * @param {Function|null} [options.onChange=null] Callback receiving (checked, stateName).
             */
            constructor(container, options = {}) {
                this.container = container;
                this.hitTarget = options.hitTarget || null;
                this.onChange = typeof options.onChange === 'function' ? options.onChange : null;

                this.checked = Boolean(options.checked);
                this._state = this.checked ? 'checked' : 'unchecked';
                this._elapsed = 0;
                this._lastTs = 0;
                this._rafId = null;
                this._destroyed = false;

                // Animated scalar uniforms
                this._hover = 0;
                this._hoverTarget = 0;
                this._pressed = false;
                this._badgeScale = 1;
                this._badgeVel = 0;
                this._badgeScaleTarget = 1;

                this._ringProgress = this.checked ? 1 : 0;
                this._fillMarigold = this.checked ? 1 : 0;
                this._fillTangerine = this.checked ? 1 : 0;
                this._fillCoral = this.checked ? 1 : 0;
                this._checkProgress = this.checked ? 1 : 0;
                this._checkTrail = this.checked ? 1 : 0;
                this._checkScale = 1;
                this._checkTilt = 0;
                this._burstTime = -1;
                this._sheenProgress = 0;
                this._uncheckTime = -1;

                // Transition snapshots prevent snapping when toggled rapidly mid-animation
                this._snapRing = this._ringProgress;
                this._snapFillM = this._fillMarigold;
                this._snapFillT = this._fillTangerine;
                this._snapFillC = this._fillCoral;
                this._snapCheck = this._checkProgress;
                this._snapTrail = this._checkTrail;

                // Create display canvas (receives shared WebGL blit or Canvas 2D fallback)
                this.canvas = document.createElement('canvas');
                this.canvas.setAttribute('aria-hidden', 'true');
                this.canvas.style.position = 'absolute';
                this.canvas.style.inset = '0';
                this.canvas.style.width = '100%';
                this.canvas.style.height = '100%';
                this.canvas.style.pointerEvents = 'none';
                this.canvas.style.display = 'block';
                this.container.insertBefore(this.canvas, this.container.firstChild);

                this.ctx2d = this.canvas.getContext('2d', { alpha: true });
                this._sharedGL = WebGLPaperCheckmarkEffect._acquireSharedGL();
                this._sharedGL.instances.add(this);

                this._boundLoop = this._loop.bind(this);
                this._boundResize = this.resize.bind(this);

                // Pointer interaction bindings
                this._pointerEl = this.hitTarget || this.container;
                this._boundPointerEnter = () => {
                    this._hoverTarget = 1;
                    this._ensureLoop();
                };
                this._boundPointerLeave = () => {
                    this._hoverTarget = 0;
                    this._pressed = false;
                    this._badgeScaleTarget = 1;
                    this._ensureLoop();
                };
                this._boundPointerDown = () => {
                    this._pressed = true;
                    this._badgeScaleTarget = 0.91;
                    this._ensureLoop();
                };
                this._boundPointerUp = () => {
                    this._pressed = false;
                    this._badgeScaleTarget = this._hoverTarget > 0.5 ? 1.04 : 1;
                    this._ensureLoop();
                };
                this._boundClick = () => {
                    this.toggle();
                };

                this._bindEvents();
                this._syncAria();
                this.resize();
                this._render();
            }

            _bindEvents() {
                this._pointerEl.addEventListener('pointerenter', this._boundPointerEnter);
                this._pointerEl.addEventListener('pointerleave', this._boundPointerLeave);
                this._pointerEl.addEventListener('pointerdown', this._boundPointerDown);
                this._pointerEl.addEventListener('pointerup', this._boundPointerUp);
                this._pointerEl.addEventListener('pointercancel', this._boundPointerLeave);
                this._pointerEl.addEventListener('click', this._boundClick);
                window.addEventListener('resize', this._boundResize);

                if (typeof ResizeObserver !== 'undefined') {
                    this._ro = new ResizeObserver(() => this.resize());
                    this._ro.observe(this.container);
                }
            }

            _syncAria() {
                /* The atlas uses a plain toggle button, so the state belongs on
                   aria-pressed (set by the caller); aria-checked would be
                   invalid ARIA on a button without a checkbox role. */
                if (this.hitTarget && this.hitTarget.getAttribute('role') === 'checkbox') {
                    this.hitTarget.setAttribute('aria-checked', String(this.checked));
                }
            }

            isChecked() {
                return this.checked;
            }

            toggle() {
                this.setChecked(!this.checked, { animate: true });
            }

            setChecked(nextChecked, opts = {}) {
                const target = Boolean(nextChecked);
                const animate = opts.animate !== false;
                this.checked = target;
                this._syncAria();

                // Capture current visual progress so rapid clicks blend seamlessly
                this._snapRing = this._ringProgress;
                this._snapFillM = this._fillMarigold;
                this._snapFillT = this._fillTangerine;
                this._snapFillC = this._fillCoral;
                this._snapCheck = this._checkProgress;
                this._snapTrail = this._checkTrail;
                this._elapsed = 0;

                if (!animate) {
                    this._state = target ? 'checked' : 'unchecked';
                    const v = target ? 1 : 0;
                    this._ringProgress = v;
                    this._fillMarigold = v;
                    this._fillTangerine = v;
                    this._fillCoral = v;
                    this._checkProgress = v;
                    this._checkTrail = v;
                    this._checkScale = 1;
                    this._checkTilt = 0;
                    this._burstTime = -1;
                    this._sheenProgress = 0;
                    this._uncheckTime = -1;
                    this._render();
                } else if (target) {
                    this._state = 'checking';
                    this._uncheckTime = -1;
                    this._badgeVel = 1.65;
                    this._badgeScaleTarget = this._hoverTarget > 0.5 ? 1.04 : 1;
                    this._ensureLoop();
                } else {
                    this._state = 'unchecking';
                    this._burstTime = -1;
                    this._sheenProgress = 0;
                    this._uncheckTime = 0;
                    this._badgeVel = -0.85;
                    this._badgeScaleTarget = this._hoverTarget > 0.5 ? 1.04 : 1;
                    this._ensureLoop();
                }

                if (this.onChange) {
                    this.onChange(this.checked, this._state);
                }
            }

            replay() {
                this.checked = true;
                this._syncAria();
                this._ringProgress = 0;
                this._fillMarigold = 0;
                this._fillTangerine = 0;
                this._fillCoral = 0;
                this._checkProgress = 0;
                this._checkTrail = 0;
                this._snapRing = 0;
                this._snapFillM = 0;
                this._snapFillT = 0;
                this._snapFillC = 0;
                this._snapCheck = 0;
                this._snapTrail = 0;
                this._checkScale = 1;
                this._checkTilt = 0;
                this._burstTime = -1;
                this._sheenProgress = 0;
                this._uncheckTime = -1;
                this._badgeScale = 0.90;
                this._badgeVel = 2.0;
                this._badgeScaleTarget = this._hoverTarget > 0.5 ? 1.04 : 1;
                this._elapsed = 0;
                this._state = 'checking';

                if (this.onChange) {
                    this.onChange(this.checked, this._state);
                }
                this._ensureLoop();
            }

            resize() {
                if (this._destroyed) return;
                const rect = this.container.getBoundingClientRect();
                const dpr = Math.min(window.devicePixelRatio || 1, 2);
                const w = Math.max(1, Math.round(rect.width * dpr));
                const h = Math.max(1, Math.round(rect.height * dpr));

                if (this.canvas.width !== w || this.canvas.height !== h) {
                    this.canvas.width = w;
                    this.canvas.height = h;
                }
                this._render();
            }

            _ensureLoop() {
                if (this._destroyed || this._rafId !== null) return;
                this._lastTs = performance.now();
                this._rafId = requestAnimationFrame(this._boundLoop);
            }

            _step(dt) {
                const hoverRate = 1 - Math.exp(-14 * dt);
                this._hover += (this._hoverTarget - this._hover) * hoverRate;
                if (Math.abs(this._hoverTarget - this._hover) < 0.001) {
                    this._hover = this._hoverTarget;
                }

                if (!this._pressed) {
                    this._badgeScaleTarget = this._hoverTarget > 0.5 ? 1.042 : 1.0;
                }

                const stiffness = 280;
                const damping = 18;
                const force = (this._badgeScaleTarget - this._badgeScale) * stiffness;
                this._badgeVel += (force - this._badgeVel * damping) * dt;
                this._badgeScale += this._badgeVel * dt;

                if (this._state === 'checking') {
                    this._elapsed += dt;
                    const t = this._elapsed;

                    const pRing = easeOutCubic(t / 0.27);
                    this._ringProgress = this._snapRing + (1 - this._snapRing) * pRing;

                    const pM = easeOutQuint((t - 0.04) / 0.25);
                    const pT = easeOutQuint((t - 0.085) / 0.27);
                    const pC = easeOutQuint((t - 0.13) / 0.29);
                    this._fillMarigold = this._snapFillM + (1 - this._snapFillM) * pM;
                    this._fillTangerine = this._snapFillT + (1 - this._snapFillT) * pT;
                    this._fillCoral = this._snapFillC + (1 - this._snapFillC) * pC;

                    const pTrail = easeOutCubic((t - 0.17) / 0.31);
                    const pCheck = easeInOutCubic((t - 0.215) / 0.34);
                    this._checkTrail = this._snapTrail + (1 - this._snapTrail) * pTrail;
                    this._checkProgress = this._snapCheck + (1 - this._snapCheck) * pCheck;

                    const popT = clamp01((t - 0.24) / 0.44);
                    this._checkScale = t < 0.24 ? 0.90 : (0.90 + 0.10 * easeOutBack(popT, 2.2));
                    const tiltEnv = clamp01((t - 0.20) / 0.56);
                    this._checkTilt = -0.10 * Math.pow(1 - tiltEnv, 2.4) * Math.cos(tiltEnv * 7.2);

                    this._burstTime = t >= 0.29 ? (t - 0.29) : -1;

                    if (t >= 0.38 && t <= 0.90) {
                        this._sheenProgress = easeInOutCubic((t - 0.38) / 0.52);
                    } else {
                        this._sheenProgress = 0;
                    }

                    if (t >= 1.44) {
                        this._state = 'checked';
                        this._ringProgress = 1;
                        this._fillMarigold = 1;
                        this._fillTangerine = 1;
                        this._fillCoral = 1;
                        this._checkProgress = 1;
                        this._checkTrail = 1;
                        this._checkScale = 1;
                        this._checkTilt = 0;
                        this._burstTime = -1;
                        this._sheenProgress = 0;
                        if (this.onChange) this.onChange(true, 'checked');
                    }
                } else if (this._state === 'unchecking') {
                    this._elapsed += dt;
                    const t = this._elapsed;

                    const pCheckBack = easeInCubic(t / 0.19);
                    const pFillBack = easeInOutCubic((t - 0.06) / 0.27);
                    const pRingBack = easeInOutCubic((t - 0.04) / 0.29);

                    this._checkProgress = this._snapCheck * (1 - pCheckBack);
                    this._checkTrail = this._snapTrail * (1 - pCheckBack);
                    this._checkScale = 1 - 0.12 * pCheckBack;
                    this._checkTilt = 0;
                    this._fillCoral = this._snapFillC * (1 - pFillBack);
                    this._fillTangerine = this._snapFillT * (1 - pFillBack);
                    this._fillMarigold = this._snapFillM * (1 - pFillBack);
                    this._ringProgress = this._snapRing * (1 - pRingBack);
                    this._uncheckTime = t;

                    if (t >= 0.45) {
                        this._state = 'unchecked';
                        this._ringProgress = 0;
                        this._fillMarigold = 0;
                        this._fillTangerine = 0;
                        this._fillCoral = 0;
                        this._checkProgress = 0;
                        this._checkTrail = 0;
                        this._checkScale = 1;
                        this._uncheckTime = -1;
                        if (this.onChange) this.onChange(false, 'unchecked');
                    }
                }

                const springActive = Math.abs(this._badgeScale - this._badgeScaleTarget) > 0.0008
                    || Math.abs(this._badgeVel) > 0.005;
                const hoverActive = Math.abs(this._hover - this._hoverTarget) > 0.001;
                const timelineActive = this._state === 'checking' || this._state === 'unchecking';
                return springActive || hoverActive || timelineActive;
            }

            _render() {
                const ctx = this.ctx2d;
                if (!ctx) return;

                const w = this.canvas.width;
                const h = this.canvas.height;
                if (w < 1 || h < 1) return;

                const shared = this._sharedGL;
                if (shared && shared.ready && !shared.lost && shared.gl && shared.program) {
                    const gl = shared.gl;
                    try {
                        if (typeof gl.isContextLost === 'function' && gl.isContextLost()) {
                            shared.lost = true;
                            shared.ready = false;
                        } else {
                            // Grow offscreen buffer lazily to avoid per-frame reallocation
                            if (shared.canvas.width < w) shared.canvas.width = w;
                            if (shared.canvas.height < h) shared.canvas.height = h;

                            gl.enable(gl.SCISSOR_TEST);
                            gl.scissor(0, 0, w, h);
                            gl.viewport(0, 0, w, h);
                            gl.clearColor(0, 0, 0, 0);
                            gl.clear(gl.COLOR_BUFFER_BIT);
                            gl.useProgram(shared.program);

                            const u = shared.uniforms;
                            gl.uniform2f(u.u_resolution, w, h);
                            gl.uniform1f(u.u_hover, this._hover);
                            gl.uniform1f(u.u_badgeScale, this._badgeScale);
                            gl.uniform1f(u.u_ringProgress, this._ringProgress);
                            gl.uniform1f(u.u_fillMarigold, this._fillMarigold);
                            gl.uniform1f(u.u_fillTangerine, this._fillTangerine);
                            gl.uniform1f(u.u_fillCoral, this._fillCoral);
                            gl.uniform1f(u.u_checkProgress, this._checkProgress);
                            gl.uniform1f(u.u_checkTrail, this._checkTrail);
                            gl.uniform1f(u.u_checkScale, this._checkScale);
                            gl.uniform1f(u.u_checkTilt, this._checkTilt);
                            gl.uniform1f(u.u_burstTime, this._burstTime);
                            gl.uniform1f(u.u_sheenProgress, this._sheenProgress);
                            gl.uniform1f(u.u_uncheckTime, this._uncheckTime);

                            gl.drawArrays(gl.TRIANGLES, 0, 3);
                            gl.disable(gl.SCISSOR_TEST);

                            ctx.setTransform(1, 0, 0, 1, 0, 0);
                            ctx.globalAlpha = 1;
                            ctx.clearRect(0, 0, w, h);
                            // WebGL (0,0) is bottom-left, so read bottom-most w x h strip
                            ctx.drawImage(shared.canvas, 0, shared.canvas.height - h, w, h, 0, 0, w, h);
                            return;
                        }
                    } catch (err) {
                        shared.ready = false;
                        shared.failed = true;
                        if (!shared.warned) {
                            shared.warned = true;
                            console.warn('WebGLPaperCheckmarkEffect: runtime WebGL fallback activated.', err);
                        }
                    }
                }

                this._renderCanvas2D(ctx, w, h);
            }

            // Pixel-matched Canvas 2D fallback using identical Y-up coordinates & palette
            _renderCanvas2D(ctx, w, h) {
                const smooth = (e0, e1, x) => {
                    const t = clamp01((x - e0) / (e1 - e0));
                    return t * t * (3 - 2 * t);
                };
                const strokeCheck = (progress, radius, color) => {
                    if (progress <= 0.001 || radius <= 0.0005) return;
                    const Ax = -0.150, Ay = 0.006;
                    const Bx = -0.042, By = -0.104;
                    const Cx = 0.160, Cy = 0.112;
                    const lenAB = Math.hypot(Bx - Ax, By - Ay);
                    const lenBC = Math.hypot(Cx - Bx, Cy - By);
                    const s = clamp01(progress) * (lenAB + lenBC);
                    ctx.beginPath();
                    ctx.moveTo(Ax, Ay);
                    if (s <= lenAB) {
                        const k = s / lenAB;
                        ctx.lineTo(Ax + (Bx - Ax) * k, Ay + (By - Ay) * k);
                    } else {
                        ctx.lineTo(Bx, By);
                        const k = clamp01((s - lenAB) / lenBC);
                        ctx.lineTo(Bx + (Cx - Bx) * k, By + (Cy - By) * k);
                    }
                    ctx.strokeStyle = color;
                    ctx.lineWidth = radius * 2;
                    ctx.lineCap = 'round';
                    ctx.lineJoin = 'round';
                    ctx.stroke();
                };

                const PI = Math.PI;
                const TWO_PI = PI * 2;
                const R_BADGE = 0.34;
                const rimThickness = 0.028;
                const halfMin = 0.5 * Math.min(w, h);

                const COL_SLATE_BASE = '#1e222b';
                const COL_SLATE_RIM = [82, 91, 108];
                const COL_CORAL_DARK = 'rgb(190, 50, 42)';
                const COL_CORAL = [239, 83, 67];
                const COL_CORAL_CSS = '#ef5343';
                const COL_TANGERINE = '#f78145';
                const COL_MARIGOLD = '#fbb84f';
                const COL_CREAM = '#fff3e2';

                ctx.setTransform(1, 0, 0, 1, 0, 0);
                ctx.globalAlpha = 1;
                ctx.clearRect(0, 0, w, h);
                ctx.save();
                // Match GLSL normalized Y-up space centered in the shorter axis
                ctx.translate(w * 0.5, h * 0.5);
                ctx.scale(halfMin, -halfMin);

                // 1. Celebratory burst layers behind the badge
                const bt = this._burstTime;
                if (bt >= 0 && bt < 1.15) {
                    const tRing1 = clamp01(bt / 0.56);
                    const invR1 = 1 - tRing1;
                    const r1 = R_BADGE * 0.94 + (0.87 - R_BADGE * 0.94) * (1 - invR1 * invR1 * invR1);
                    const w1 = (0.046 + (0.003 - 0.046) * tRing1) * (1 - smooth(0.65, 1.0, tRing1));
                    if (w1 > 0.0005 && r1 > 0) {
                        ctx.save();
                        ctx.globalAlpha = (1 - smooth(0.35, 1.0, tRing1)) * 0.88;
                        ctx.beginPath();
                        ctx.arc(0, 0, r1, 0, TWO_PI);
                        ctx.strokeStyle = COL_CORAL_CSS;
                        ctx.lineWidth = w1 * 2;
                        ctx.stroke();
                        ctx.restore();
                    }

                    if (bt > 0.065) {
                        const tRing2 = clamp01((bt - 0.065) / 0.50);
                        const invR2 = 1 - tRing2;
                        const r2 = R_BADGE * 0.92 + (0.70 - R_BADGE * 0.92) * (1 - invR2 * invR2 * invR2);
                        const w2 = (0.022 + (0.002 - 0.022) * tRing2) * (1 - smooth(0.6, 1.0, tRing2));
                        if (w2 > 0.0005 && r2 > 0) {
                            ctx.save();
                            ctx.globalAlpha = (1 - smooth(0.32, 1.0, tRing2)) * 0.72;
                            ctx.beginPath();
                            ctx.arc(0, 0, r2, 0, TWO_PI);
                            ctx.strokeStyle = COL_MARIGOLD;
                            ctx.lineWidth = w2 * 2;
                            ctx.stroke();
                            ctx.restore();
                        }
                    }

                    // 8 radial cut-paper ticks
                    for (let i = 0; i < 8; i++) {
                        const ang = i * (TWO_PI / 8) + 0.392699;
                        const delay = (i % 2) * 0.024;
                        const tt = clamp01((bt - delay) / 0.48);
                        if (tt > 0.001 && tt < 0.999) {
                            const easeOut = 1 - Math.pow(1 - tt, 3.4);
                            const stretch = Math.sin(tt * PI);
                            const tickLen = 0.015 + (0.145 - 0.015) * (stretch * (1 - 0.25 * tt));
                            const innerR = R_BADGE * 1.04 + (0.79 - R_BADGE * 1.04) * easeOut;
                            const outerR = innerR + tickLen;
                            const tickW = (0.024 + (0.005 - 0.024) * tt) * smooth(0, 0.08, tt) * (1 - smooth(0.75, 1, tt));
                            if (tickW > 0.0005) {
                                const dx = Math.cos(ang);
                                const dy = Math.sin(ang);
                                ctx.lineCap = 'round';
                                ctx.lineWidth = tickW * 2;
                                ctx.save();
                                ctx.globalAlpha = 0.26 * (1 - tt);
                                ctx.beginPath();
                                ctx.moveTo(dx * innerR + 0.009, dy * innerR - 0.013);
                                ctx.lineTo(dx * outerR + 0.009, dy * outerR - 0.013);
                                ctx.strokeStyle = 'rgb(6, 6, 8)';
                                ctx.stroke();
                                ctx.restore();

                                let col = (i % 2 === 0) ? COL_CORAL_CSS : COL_TANGERINE;
                                if (i % 4 === 2) col = COL_MARIGOLD;
                                ctx.beginPath();
                                ctx.moveTo(dx * innerR, dy * innerR);
                                ctx.lineTo(dx * outerR, dy * outerR);
                                ctx.strokeStyle = col;
                                ctx.stroke();
                            }
                        }
                    }

                    // 6 tumbling cut-paper diamond & capsule tabs
                    for (let j = 0; j < 6; j++) {
                        const baseAng = j * 1.047198 + 0.18 + Math.sin(j * 2.13) * 0.16;
                        const delay = 0.035 + (j % 3) * 0.025;
                        const tp = clamp01((bt - delay) / 0.72);
                        if (tp > 0.001 && tp < 0.999) {
                            const ease = 1 - Math.pow(1 - tp, 3.2);
                            const frac = (j * 0.37 + 0.21) % 1;
                            const dist = R_BADGE * 0.88 + (0.64 + 0.22 * frac - R_BADGE * 0.88) * ease;
                            const liftY = Math.sin(tp * PI) * 0.045;
                            const px = Math.cos(baseAng) * dist;
                            const py = Math.sin(baseAng) * dist + liftY - tp * tp * 0.055;
                            const popScale = smooth(0, 0.10, tp) * (1 - smooth(0.55, 1, tp));
                            if (popScale > 0.01) {
                                const spin = baseAng + tp * ((j % 2 === 0) ? 2.6 : -2.3);
                                let tabCol = COL_MARIGOLD;
                                if (j === 1 || j === 4) tabCol = COL_CREAM;
                                if (j === 2 || j === 5) tabCol = COL_CORAL_CSS;

                                const drawTab = (ox, oy, fill, alpha) => {
                                    ctx.save();
                                    ctx.globalAlpha = alpha;
                                    ctx.translate(px + ox, py + oy);
                                    ctx.rotate(-spin);
                                    if (j % 2 === 0) {
                                        const rx = 0.028 * popScale;
                                        const ry = 0.040 * popScale;
                                        ctx.beginPath();
                                        ctx.moveTo(0, ry);
                                        ctx.lineTo(rx, 0);
                                        ctx.lineTo(0, -ry);
                                        ctx.lineTo(-rx, 0);
                                        ctx.closePath();
                                        ctx.fillStyle = fill;
                                        ctx.fill();
                                        ctx.lineJoin = 'round';
                                        ctx.lineWidth = 0.010 * popScale;
                                        ctx.strokeStyle = fill;
                                        ctx.stroke();
                                    } else {
                                        const ch = 0.024 * popScale;
                                        ctx.beginPath();
                                        ctx.moveTo(-ch, 0);
                                        ctx.lineTo(ch, 0);
                                        ctx.lineCap = 'round';
                                        ctx.lineWidth = 0.032 * popScale;
                                        ctx.strokeStyle = fill;
                                        ctx.stroke();
                                    }
                                    ctx.restore();
                                };
                                drawTab(0.010, -0.014, 'rgb(6, 6, 8)', 0.28 * popScale);
                                drawTab(0, 0, tabCol, 1);
                            }
                        }
                    }
                }

                // Quiet retract wave on uncheck
                if (this._uncheckTime >= 0 && this._uncheckTime < 0.44) {
                    const ut = clamp01(this._uncheckTime / 0.44);
                    const invU = 1 - ut;
                    const uR = R_BADGE * 0.96 + (0.56 - R_BADGE * 0.96) * (1 - invU * invU * invU);
                    const uW = 0.020 + (0.002 - 0.020) * ut;
                    ctx.save();
                    ctx.globalAlpha = (1 - ut) * 0.45;
                    ctx.beginPath();
                    ctx.arc(0, 0, uR, 0, TWO_PI);
                    ctx.strokeStyle = 'rgb(82, 91, 108)';
                    ctx.lineWidth = uW * 2;
                    ctx.stroke();
                    ctx.restore();
                }

                // Soft hover halo peeking outside badge
                if (this._hover > 0.002) {
                    const hoverR = R_BADGE * this._badgeScale + 0.015 + (0.062 - 0.015) * this._hover;
                    const mixC = smooth(0.1, 0.7, this._fillCoral);
                    const hr = Math.round(COL_SLATE_RIM[0] + (COL_CORAL[0] - COL_SLATE_RIM[0]) * mixC);
                    const hg = Math.round(COL_SLATE_RIM[1] + (COL_CORAL[1] - COL_SLATE_RIM[1]) * mixC);
                    const hb = Math.round(COL_SLATE_RIM[2] + (COL_CORAL[2] - COL_SLATE_RIM[2]) * mixC);
                    ctx.save();
                    ctx.globalAlpha = this._hover * 0.28;
                    ctx.beginPath();
                    ctx.arc(0, 0, hoverR, 0, TWO_PI);
                    ctx.strokeStyle = 'rgb(' + hr + ',' + hg + ',' + hb + ')';
                    ctx.lineWidth = 0.028;
                    ctx.stroke();
                    ctx.restore();
                }

                // 2. Main circular badge body & drop shadow
                const sc = Math.max(this._badgeScale, 0.5);
                ctx.save();
                ctx.scale(sc, sc);

                const shadowOff = 0.020 + (0.028 - 0.020) * this._hover;
                ctx.save();
                ctx.shadowColor = 'rgba(6, 6, 8, ' + (0.46 + 0.10 * this._hover).toFixed(3) + ')';
                ctx.shadowBlur = halfMin * sc * 0.095;
                ctx.shadowOffsetX = shadowOff * 0.55 * halfMin * sc;
                ctx.shadowOffsetY = shadowOff * halfMin * sc;
                ctx.beginPath();
                ctx.arc(0, 0, R_BADGE, 0, TWO_PI);
                ctx.fillStyle = COL_SLATE_BASE;
                ctx.fill();
                ctx.restore();

                // Clip interior cardstock layers strictly to the badge circle
                ctx.save();
                ctx.beginPath();
                ctx.arc(0, 0, R_BADGE, 0, TWO_PI);
                ctx.clip();

                // Unchecked neutral rim (warms subtly on hover)
                const rimMix = 0.55 * this._hover;
                const rr = Math.round(COL_SLATE_RIM[0] + (COL_CORAL[0] - COL_SLATE_RIM[0]) * rimMix);
                const rg = Math.round(COL_SLATE_RIM[1] + (COL_CORAL[1] - COL_SLATE_RIM[1]) * rimMix);
                const rb = Math.round(COL_SLATE_RIM[2] + (COL_CORAL[2] - COL_SLATE_RIM[2]) * rimMix);
                ctx.beginPath();
                ctx.arc(0, 0, R_BADGE - 0.5 * rimThickness, 0, TWO_PI);
                ctx.strokeStyle = 'rgba(' + rr + ',' + rg + ',' + rb + ',0.92)';
                ctx.lineWidth = rimThickness;
                ctx.stroke();

                // Clockwise sweeping perimeter coral arc from 12 o'clock
                if (this._ringProgress > 0.001) {
                    const sweep = clamp01(this._ringProgress) * TWO_PI;
                    const arcRa = R_BADGE - 0.5 * rimThickness;
                    ctx.beginPath();
                    if (sweep >= TWO_PI - 0.001) {
                        ctx.arc(0, 0, arcRa, 0, TWO_PI);
                    } else {
                        ctx.arc(0, 0, arcRa, PI * 0.5, PI * 0.5 - sweep, true);
                    }
                    ctx.strokeStyle = COL_CORAL_CSS;
                    ctx.lineWidth = rimThickness;
                    ctx.lineCap = 'round';
                    ctx.stroke();
                }

                // 3. Staggered layered cardstock iris discs blooming from elbow B
                const ox = -0.042, oy = -0.088;
                const maxIrisR = R_BADGE + 0.14;
                if (this._fillMarigold > 0.001) {
                    ctx.beginPath();
                    ctx.arc(ox, oy, maxIrisR * this._fillMarigold, 0, TWO_PI);
                    ctx.fillStyle = COL_MARIGOLD;
                    ctx.fill();
                }
                if (this._fillTangerine > 0.001) {
                    const rt = maxIrisR * this._fillTangerine;
                    const lipAlpha = 0.35 * (1 - smooth(0.88, 1, this._fillTangerine));
                    if (lipAlpha > 0.005) {
                        ctx.save();
                        ctx.globalAlpha = lipAlpha;
                        ctx.beginPath();
                        ctx.arc(ox + 0.012, oy - 0.014, rt, 0, TWO_PI);
                        ctx.fillStyle = COL_CORAL_DARK;
                        ctx.fill();
                        ctx.restore();
                    }
                    ctx.beginPath();
                    ctx.arc(ox, oy, rt, 0, TWO_PI);
                    ctx.fillStyle = COL_TANGERINE;
                    ctx.fill();
                }
                if (this._fillCoral > 0.001) {
                    const rc = maxIrisR * this._fillCoral;
                    const lipAlpha = 0.42 * (1 - smooth(0.88, 1, this._fillCoral));
                    if (lipAlpha > 0.005) {
                        ctx.save();
                        ctx.globalAlpha = lipAlpha;
                        ctx.beginPath();
                        ctx.arc(ox + 0.012, oy - 0.014, rc, 0, TWO_PI);
                        ctx.fillStyle = COL_CORAL_DARK;
                        ctx.fill();
                        ctx.restore();
                    }
                    ctx.save();
                    ctx.beginPath();
                    ctx.arc(ox, oy, rc, 0, TWO_PI);
                    ctx.fillStyle = COL_CORAL_CSS;
                    ctx.fill();
                    ctx.clip();

                    // Die-cut lower-right thickness crescent
                    ctx.beginPath();
                    ctx.arc(0, 0, R_BADGE + 0.1, 0, TWO_PI);
                    ctx.arc(-0.018, 0.022, R_BADGE, 0, TWO_PI, true);
                    ctx.fillStyle = 'rgba(190, 50, 42, 0.38)';
                    ctx.fill('evenodd');

                    // Crisp top-left bevel edge highlight
                    ctx.beginPath();
                    ctx.arc(0, 0, R_BADGE + 0.1, 0, TWO_PI);
                    ctx.arc(0.010, -0.012, R_BADGE - 0.008, 0, TWO_PI, true);
                    ctx.fillStyle = 'rgba(255, 243, 226, 0.24)';
                    ctx.fill('evenodd');
                    ctx.restore();
                }

                // 4. Diagonal matte studio sheen ribbon
                if (this._sheenProgress > 0.001 && this._sheenProgress < 0.999) {
                    const center = -0.62 + 1.24 * this._sheenProgress;
                    const sheenFade = Math.sin(this._sheenProgress * PI) * this._fillCoral;
                    ctx.save();
                    ctx.rotate(0.58);
                    const gWide = ctx.createLinearGradient(center - 0.11, 0, center + 0.11, 0);
                    gWide.addColorStop(0, 'rgba(255,243,226,0)');
                    gWide.addColorStop(0.5, 'rgba(255,243,226,' + (0.20 * sheenFade).toFixed(3) + ')');
                    gWide.addColorStop(1, 'rgba(255,243,226,0)');
                    ctx.fillStyle = gWide;
                    ctx.fillRect(center - 0.11, -0.6, 0.22, 1.2);

                    const tCenter = center + 0.11;
                    const gThin = ctx.createLinearGradient(tCenter - 0.032, 0, tCenter + 0.032, 0);
                    gThin.addColorStop(0, 'rgba(255,243,226,0)');
                    gThin.addColorStop(0.5, 'rgba(255,243,226,' + (0.14 * sheenFade).toFixed(3) + ')');
                    gThin.addColorStop(1, 'rgba(255,243,226,0)');
                    ctx.fillStyle = gThin;
                    ctx.fillRect(tCenter - 0.032, -0.6, 0.064, 1.2);
                    ctx.restore();
                }

                // 5. Dual-layer cut-paper checkmark stroke with spring pop & tilt
                if (this._checkTrail > 0.002 || this._checkProgress > 0.002) {
                    const ckScale = Math.max(this._checkScale, 0.25);
                    const rTrail = 0.052 * smooth(0, 0.08, this._checkTrail);
                    const rCheck = 0.051 * smooth(0, 0.07, this._checkProgress);

                    if (this._checkProgress > 0.002) {
                        ctx.save();
                        ctx.globalAlpha = 0.62 * smooth(0, 0.15, this._checkProgress);
                        ctx.translate(0.013, -0.019);
                        ctx.scale(ckScale, ckScale);
                        ctx.rotate(-this._checkTilt);
                        strokeCheck(this._checkProgress, rCheck, COL_CORAL_DARK);
                        ctx.restore();
                    }
                    ctx.save();
                    ctx.scale(ckScale, ckScale);
                    ctx.rotate(-this._checkTilt);
                    if (this._checkTrail > this._checkProgress + 0.002) {
                        strokeCheck(this._checkTrail, rTrail, COL_MARIGOLD);
                    }
                    if (this._checkProgress > 0.002) {
                        strokeCheck(this._checkProgress, rCheck, COL_CREAM);
                    }
                    ctx.restore();
                }

                ctx.restore();
                ctx.restore();
                ctx.restore();
            }

            _loop(ts) {
                if (this._destroyed) return;
                const dt = Math.min(Math.max((ts - this._lastTs) / 1000, 0.001), 0.05);
                this._lastTs = ts;

                const keepRunning = this._step(dt);
                this._render();

                if (keepRunning) {
                    this._rafId = requestAnimationFrame(this._boundLoop);
                } else {
                    this._badgeScale = this._badgeScaleTarget;
                    this._badgeVel = 0;
                    this._rafId = null;
                    this._render();
                }
            }

            destroy() {
                this._destroyed = true;
                if (this._rafId !== null) {
                    cancelAnimationFrame(this._rafId);
                    this._rafId = null;
                }
                if (this._ro) {
                    this._ro.disconnect();
                }
                this._pointerEl.removeEventListener('pointerenter', this._boundPointerEnter);
                this._pointerEl.removeEventListener('pointerleave', this._boundPointerLeave);
                this._pointerEl.removeEventListener('pointerdown', this._boundPointerDown);
                this._pointerEl.removeEventListener('pointerup', this._boundPointerUp);
                this._pointerEl.removeEventListener('pointercancel', this._boundPointerLeave);
                this._pointerEl.removeEventListener('click', this._boundClick);
                window.removeEventListener('resize', this._boundResize);

                WebGLPaperCheckmarkEffect._releaseSharedGL(this);
                if (this.canvas.parentNode) {
                    this.canvas.parentNode.removeChild(this.canvas);
                }
            }
        }
if (typeof module !== "undefined" && module.exports) {
    module.exports = WebGLPaperCheckmarkEffect;
} else if (typeof window !== "undefined") {
    window.WebGLPaperCheckmarkEffect = WebGLPaperCheckmarkEffect;
}
})();
