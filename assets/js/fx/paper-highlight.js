(function () {
/*
 * WebGLPaperTextHighlightEffect — Standalone 2D WebGL Effect
 * Style: Studio Coral Flat-Cut Cardstock · Grain-Free · 60 FPS
 *
 * Recommended CSS for the target text element:
 *   .fx-phrase {
 *       position: relative;
 *       display: inline-block;
 *       isolation: isolate;
 *       color: #e4e4e7;
 *       transition: color 0.22s ease, text-shadow 0.22s ease;
 *   }
 *   .fx-phrase[data-highlighted="true"] {
 *       color: #fff3e2;
 *       text-shadow: 0 1px 0 rgba(128, 26, 20, 0.42);
 *   }
 *
 * Usage:
 *   const el = document.getElementById("myHeadline");
 *   const fx = new WebGLPaperTextHighlightEffect(el, {
 *       active: false,
 *       interactive: true,
 *       onChange: (active, state) => console.log(active, state)
 *   });
 *
 *   fx.highlight();
 *   fx.clear();
 *   fx.toggle();
 *   fx.replay();
 *   fx.destroy();
 */
const VERTEX_SHADER_SOURCE = "attribute vec2 a_position;\nvoid main() {\n    gl_Position = vec4(a_position, 0.0, 1.0);\n}";

const FRAGMENT_SHADER_SOURCE = "#ifdef GL_FRAGMENT_PRECISION_HIGH\nprecision highp float;\n#else\nprecision mediump float;\n#endif\n\nuniform vec2  u_resolution;\nuniform float u_dpr;\nuniform vec2  u_boxHalf;\nuniform float u_hover;\nuniform float u_mStart;\nuniform float u_mEnd;\nuniform float u_tStart;\nuniform float u_tEnd;\nuniform float u_cStart;\nuniform float u_cEnd;\nuniform float u_cVel;\nuniform float u_scalePop;\nuniform float u_burstTime;\nuniform float u_sheenProgress;\nuniform float u_clearFlash;\n\nconst float PI = 3.14159265359;\n\n// Studio Coral matte flat-cut paper palette (zero grain, AA contrast under cream text)\nconst vec3 COL_SHADOW     = vec3(0.086, 0.078, 0.063);\nconst vec3 COL_RULE_IDLE  = vec3(0.486, 0.459, 0.396);\nconst vec3 COL_CORAL_DEEP = vec3(0.729, 0.694, 0.612);\nconst vec3 COL_CORAL_FACE = vec3(0.886, 0.863, 0.796);\nconst vec3 COL_CORAL      = vec3(0.886, 0.863, 0.796);\nconst vec3 COL_TANGERINE  = vec3(0.925, 0.902, 0.842);\nconst vec3 COL_MARIGOLD   = vec3(0.690, 0.263, 0.114);\nconst vec3 COL_CREAM      = vec3(0.957, 0.945, 0.906);\n\n// Exact premultiplied source-over compositing helper\nvoid over(inout vec3 pCol, inout float pA, vec3 srcCol, float srcA) {\n    float a = clamp(srcA, 0.0, 1.0);\n    pCol = srcCol * a + pCol * (1.0 - a);\n    pA = a + pA * (1.0 - a);\n}\n\n// 2D rotation helper\nvec2 rot2(vec2 p, float ang) {\n    float c = cos(ang);\n    float s = sin(ang);\n    return vec2(p.x * c - p.y * s, p.x * s + p.y * c);\n}\n\n// Convert signed distance to crisp anti-aliased coverage mask\nfloat fillMask(float d, float aa) {\n    return 1.0 - smoothstep(-aa, aa, d);\n}\n\n// Exact rounded-cap segment SDF\nfloat sdSegment(vec2 p, vec2 a, vec2 b) {\n    vec2 pa = p - a;\n    vec2 ba = b - a;\n    float denom = max(dot(ba, ba), 0.000001);\n    float h = clamp(dot(pa, ba) / denom, 0.0, 1.0);\n    return length(pa - ba * h);\n}\n\n// Exact rhombus SDF for crisp die-cut diamond snips\nfloat ndot(vec2 a, vec2 b) {\n    return a.x * b.x - a.y * b.y;\n}\n\nfloat sdRhombus(vec2 p, vec2 b) {\n    p = abs(p);\n    float h = clamp(ndot(b - 2.0 * p, b) / max(dot(b, b), 0.000001), -1.0, 1.0);\n    float d = length(p - 0.5 * b * vec2(1.0 - h, 1.0 + h));\n    return d * sign(p.x * b.y + p.y * b.x - b.x * b.y);\n}\n\n// Slanted scissor-cut highlighter tape ribbon SDF\nfloat sdSlantedRibbon(vec2 p, float x0, float x1, float hh, float slant, float r) {\n    float span = x1 - x0;\n    if (span <= 0.002) return 1000.0;\n    float cx = 0.5 * (x0 + x1);\n    float hx = 0.5 * span;\n    vec2 q = vec2(p.x - p.y * slant - cx, p.y);\n    float rc = min(r, min(hx, hh));\n    vec2 b = vec2(max(hx - rc, 0.0), max(hh - rc, 0.0));\n    vec2 d = abs(q) - b;\n    float sd = length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - rc;\n    return sd * inversesqrt(1.0 + slant * slant);\n}\n\nvoid main() {\n    float dpr = max(u_dpr, 0.5);\n    // CSS pixel coordinates centered at (0, 0), Y-up\n    vec2 p = (gl_FragCoord.xy - 0.5 * u_resolution) / dpr;\n    float aa = 0.92 / dpr;\n\n    vec2 bh = max(u_boxHalf, vec2(8.0, 8.0));\n    float hU = bh.y;\n    float cSpan = max(u_cEnd - u_cStart, 0.0);\n    float mSpan = max(u_mEnd - u_mStart, 0.0);\n    float tSpan = max(u_tEnd - u_tStart, 0.0);\n\n    vec3 pCol = vec3(0.0);\n    float pA = 0.0;\n\n    // =================================================================\n    // 1. Subtle editorial resting baseline rule & left bookmark hover tab\n    // =================================================================\n    float ruleFade = 1.0 - smoothstep(0.0, 0.25, max(cSpan, mSpan * 0.7));\n    if (ruleFade > 0.002) {\n        float ruleHalfH = max(0.85, hU * mix(0.055, 0.088, u_hover));\n        float ruleY = -bh.y + hU * 0.06;\n        float ruleX0 = -bh.x * 0.94;\n        float ruleX1 =  bh.x * mix(0.94, 0.98, u_hover);\n        float dRule = sdSlantedRibbon(p - vec2(0.0, ruleY), ruleX0, ruleX1, ruleHalfH, 0.16, ruleHalfH * 0.75);\n        vec3 ruleCol = mix(COL_RULE_IDLE, COL_CORAL, u_hover * 0.85);\n        over(pCol, pA, ruleCol, fillMask(dRule, aa) * ruleFade * mix(0.76, 0.96, u_hover));\n\n        // Quiet leading coral anchor chip peeking gently on hover\n        float chipW = hU * mix(0.16, 0.34, u_hover);\n        float dChip = sdSlantedRibbon(p - vec2(0.0, ruleY + ruleHalfH * 0.3), ruleX0, ruleX0 + chipW, ruleHalfH * mix(1.05, 1.55, u_hover), 0.22, ruleHalfH * 0.6);\n        over(pCol, pA, COL_CORAL, fillMask(dChip, aa) * ruleFade * mix(0.68, 1.0, u_hover));\n    }\n\n    // =================================================================\n    // 2. Arrival echo contour & tumbling cut-paper snips behind ribbon\n    // =================================================================\n    float slantLead = 0.21 + 0.16 * clamp(u_cVel, 0.0, 1.0);\n    float baseR = hU * 0.18;\n\n    if (u_burstTime >= 0.0 && u_burstTime < 0.85) {\n        float bt = u_burstTime;\n\n        // Thin expanding Studio Coral echo outline wrapping settled ribbon\n        float te = clamp(bt / 0.42, 0.0, 1.0);\n        float invE = 1.0 - te;\n        float easeE = 1.0 - invE * invE * invE;\n        float padOut = mix(hU * 0.02, hU * 0.36, easeE);\n        float ringW = max(0.7, hU * mix(0.085, 0.008, te)) * (1.0 - smoothstep(0.6, 1.0, te));\n        if (ringW > 0.05) {\n            float dEchoBox = sdSlantedRibbon(p, -bh.x - padOut, bh.x + padOut, bh.y * 0.96 + padOut * 0.72, 0.21, baseR + padOut * 0.45);\n            float dEcho = abs(dEchoBox) - ringW;\n            over(pCol, pA, COL_CORAL, fillMask(dEcho, aa) * (1.0 - smoothstep(0.28, 1.0, te)) * 0.76);\n        }\n\n        // Twin crisp arrival slash ticks bracketing the right leading edge\n        for (int k = 0; k < 2; k++) {\n            float fk = float(k);\n            float sideY = (k == 0) ? 1.0 : -1.0;\n            float tk = clamp((bt - fk * 0.025) / 0.34, 0.0, 1.0);\n            if (tk > 0.001 && tk < 0.999) {\n                float ek = 1.0 - pow(max(1.0 - tk, 0.0), 3.2);\n                float ang = (k == 0) ? 0.58 : -0.46;\n                vec2 dir = vec2(cos(ang), sin(ang));\n                vec2 origin = vec2(bh.x + sideY * hU * 0.14, sideY * bh.y * 0.86);\n                float len = hU * 0.30 * sin(tk * PI);\n                float r0 = hU * mix(0.08, 0.50, ek);\n                float tw = max(0.7, hU * mix(0.068, 0.015, tk));\n                float dTick = sdSegment(p, origin + dir * r0, origin + dir * (r0 + len)) - tw;\n                vec3 tkCol = (k == 0) ? COL_MARIGOLD : COL_CREAM;\n                over(pCol, pA, tkCol, fillMask(dTick, aa) * (1.0 - smoothstep(0.65, 1.0, tk)));\n            }\n        }\n    }\n\n    // =================================================================\n    // 3. Staggered 3-layer flat-cut cardstock ribbons (Marigold -> Tangerine -> Coral)\n    // =================================================================\n    float hoverLift = u_hover * hU;\n    float sy = max(u_scalePop, 0.72);\n    float totalW = bh.x * 2.0;\n\n    // Layer A: Marigold under-card peeking bottom-right with slight scissor tilt\n    if (mSpan > 0.002) {\n        vec2 mp = rot2(p - vec2(hU * 0.10 + hoverLift * 0.08, -hU * 0.12 - hoverLift * 0.09), 0.022);\n        float mx0 = -bh.x + totalW * u_mStart;\n        float mx1 = -bh.x + totalW * u_mEnd;\n        float mHH = bh.y * 0.94 * sy;\n        float dmS = sdSlantedRibbon(mp - vec2(hU * 0.08, -hU * 0.13 - hoverLift * 0.04), mx0, mx1, mHH, 0.25, baseR);\n        over(pCol, pA, COL_SHADOW, fillMask(dmS, aa * 3.0 + hU * 0.11) * mix(0.38, 0.48, u_hover));\n        float dm = sdSlantedRibbon(mp, mx0, mx1, mHH, 0.25, baseR);\n        over(pCol, pA, COL_MARIGOLD, fillMask(dm, aa));\n    }\n\n    // Layer B: Tangerine mid-card peeking upper-left with directional lip shadow\n    if (tSpan > 0.002) {\n        vec2 tp = rot2(p - vec2(-hU * 0.07 - hoverLift * 0.05, -hU * 0.03 + hoverLift * 0.04), -0.015);\n        float tx0 = -bh.x + totalW * u_tStart;\n        float tx1 = -bh.x + totalW * u_tEnd;\n        float tHH = bh.y * 0.95 * sy;\n        float dtS = sdSlantedRibbon(tp - vec2(hU * 0.055, -hU * 0.095), tx0, tx1, tHH, 0.18, baseR);\n        over(pCol, pA, COL_SHADOW, fillMask(dtS, aa * 2.2 + hU * 0.05) * 0.30);\n        float dt = sdSlantedRibbon(tp, tx0, tx1, tHH, 0.18, baseR);\n        over(pCol, pA, COL_TANGERINE, fillMask(dt, aa));\n    }\n\n    // Layer C: Hero Studio Coral matte top cardstock ribbon\n    if (cSpan > 0.002) {\n        vec2 cp = rot2(p - vec2(0.0, hoverLift * 0.035), 0.007);\n        float cx0 = -bh.x + totalW * u_cStart;\n        float cx1 = -bh.x + totalW * u_cEnd;\n        float cHH = bh.y * 0.96 * sy;\n\n        // Sharp grounded directional shadow onto mid-sheet behind\n        float dcS = sdSlantedRibbon(cp - vec2(hU * 0.06, -hU * 0.10 - hoverLift * 0.04), cx0, cx1, cHH, slantLead, baseR);\n        over(pCol, pA, COL_SHADOW, fillMask(dcS, aa * 2.4 + hU * 0.06) * mix(0.36, 0.44, u_hover));\n\n        float dc = sdSlantedRibbon(cp, cx0, cx1, cHH, slantLead, baseR);\n        float coralMask = fillMask(dc, aa);\n        if (coralMask > 0.001) {\n            vec3 faceCol = mix(COL_CORAL_FACE, COL_CORAL, u_hover * 0.28);\n\n            // Die-cut lower-right thickness lip for physical cardstock depth\n            float dBackCut = sdSlantedRibbon(cp - vec2(-hU * 0.045, hU * 0.075), cx0, cx1, cHH, slantLead, baseR);\n            float lipMask = 1.0 - fillMask(dBackCut, aa * 1.4);\n            faceCol = mix(faceCol, COL_CORAL_DEEP, lipMask * 0.48);\n\n            // Vivid Studio Coral top rim glow line along upper cardstock lip\n            float dUpper = sdSlantedRibbon(cp - vec2(hU * 0.03, -hU * 0.065), cx0, cx1, cHH, slantLead, baseR);\n            float upperLip = 1.0 - fillMask(dUpper, aa * 1.4);\n            faceCol = mix(faceCol, COL_CORAL, upperLip * 0.65);\n\n            // Razor-crisp top-left cream paper bevel edge highlight\n            float dBevel = sdSlantedRibbon(cp - vec2(hU * 0.025, -hU * 0.035), cx0, cx1, cHH - max(0.8, hU * 0.022), slantLead, baseR);\n            float bevel = 1.0 - fillMask(dBevel, aa * 1.2);\n            faceCol = mix(faceCol, COL_CREAM, bevel * 0.26);\n\n            // Diagonal matte studio sheen ribbon gliding strictly inside Coral mask\n            if (u_sheenProgress > 0.001 && u_sheenProgress < 0.999) {\n                vec2 sp = rot2(cp, -0.52);\n                float edgeX = bh.x + hU * 0.9;\n                float sCenter = mix(-edgeX, edgeX, u_sheenProgress);\n                float wWide = hU * 0.56;\n                float wThin = hU * 0.16;\n                float bandWide = 1.0 - smoothstep(wWide * 0.18, wWide, abs(sp.x - sCenter));\n                float bandThin = 1.0 - smoothstep(wThin * 0.20, wThin, abs(sp.x - (sCenter + hU * 0.54)));\n                float sheenFade = sin(u_sheenProgress * PI);\n                faceCol = mix(faceCol, COL_CREAM, (bandWide * 0.22 + bandThin * 0.15) * sheenFade);\n            }\n\n            // Brief warm leading-edge highlight streak while wiping or peeling\n            if (u_cVel > 0.02) {\n                float edgePos = (u_cStart > 0.01) ? cx0 : cx1;\n                float qEdge = abs((cp.x - cp.y * slantLead) - edgePos);\n                float tipGlow = 1.0 - smoothstep(0.0, hU * 0.34, qEdge);\n                faceCol = mix(faceCol, COL_CREAM, tipGlow * clamp(u_cVel, 0.0, 1.0) * 0.32);\n            }\n\n            if (u_clearFlash > 0.002) {\n                faceCol = mix(faceCol, COL_CREAM, u_clearFlash * 0.18);\n            }\n\n            over(pCol, pA, faceCol, coralMask);\n        }\n    }\n\n    // =================================================================\n    // 4. Floating cut-paper marker snips erupting cleanly in front\n    // =================================================================\n    if (u_burstTime >= 0.0 && u_burstTime < 0.85) {\n        float bt = u_burstTime;\n        for (int j = 0; j < 8; j++) {\n            float fj = float(j);\n            bool isLeft = (j >= 6);\n            float delay = isLeft ? (0.04 + float(j - 6) * 0.03) : (mod(fj, 3.0) * 0.028);\n            float tp = clamp((bt - delay) / 0.60, 0.0, 1.0);\n            if (tp > 0.001 && tp < 0.999) {\n                float ease = 1.0 - pow(max(1.0 - tp, 0.0), 3.1);\n                vec2 origin;\n                float baseAng;\n                if (!isLeft) {\n                    float ySpread = -0.82 + 1.64 * (fj / 5.0);\n                    origin = vec2(bh.x + ySpread * hU * 0.18, ySpread * bh.y * 0.85);\n                    baseAng = mix(-0.92, 0.98, fj / 5.0) + sin(fj * 2.3) * 0.16;\n                } else {\n                    float li = float(j - 6);\n                    origin = vec2(-bh.x - hU * 0.10, (li == 0.0 ? 0.72 : -0.78) * bh.y);\n                    baseAng = (li == 0.0) ? 2.42 : -2.48;\n                }\n                float dist = hU * mix(0.06, (isLeft ? 0.52 : 0.74) + 0.24 * fract(fj * 0.43 + 0.17), ease);\n                vec2 pos = origin + vec2(cos(baseAng), sin(baseAng)) * dist + vec2(0.0, sin(tp * PI) * hU * 0.08 - tp * tp * hU * 0.12);\n                float popSc = smoothstep(0.0, 0.10, tp) * (1.0 - smoothstep(0.55, 1.0, tp));\n                float spin = baseAng + tp * ((mod(fj, 2.0) < 0.5) ? 2.8 : -2.4);\n                vec2 q = rot2(p - pos, spin);\n                vec2 qs = rot2(p - (pos + vec2(hU * 0.035, -hU * 0.055)), spin);\n                float dSnip;\n                float dSnipS;\n                if (mod(fj, 2.0) < 0.5) {\n                    vec2 rb = vec2(hU * 0.105, hU * 0.145) * popSc;\n                    float rr = hU * 0.018 * popSc;\n                    dSnip = sdRhombus(q, max(rb, vec2(0.0001))) - rr;\n                    dSnipS = sdRhombus(qs, max(rb, vec2(0.0001))) - rr;\n                } else {\n                    float ch = hU * 0.095 * popSc;\n                    float cr = hU * 0.052 * popSc;\n                    dSnip = sdSegment(q, vec2(-ch, 0.0), vec2(ch, 0.0)) - cr;\n                    dSnipS = sdSegment(qs, vec2(-ch, 0.0), vec2(ch, 0.0)) - cr;\n                }\n                vec3 sCol = COL_MARIGOLD;\n                if (j == 1 || j == 4 || j == 6) sCol = COL_CREAM;\n                if (j == 2 || j == 5 || j == 7) sCol = COL_CORAL;\n                over(pCol, pA, COL_SHADOW, fillMask(dSnipS, aa * 1.4) * 0.28 * popSc);\n                over(pCol, pA, sCol, fillMask(dSnip, aa));\n            }\n        }\n    }\n\n    gl_FragColor = vec4(pCol, pA);\n}";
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

class WebGLPaperTextHighlightEffect {
            static _acquireSharedGL() {
                let shared = WebGLPaperTextHighlightEffect._sharedGL;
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
                    shared.instances.forEach((inst) => {
                        if (!inst._destroyed) inst._render();
                    });
                };

                shared.onRestored = () => {
                    shared.lost = false;
                    shared.failed = false;
                    WebGLPaperTextHighlightEffect._initSharedGL(shared, true);
                    shared.instances.forEach((inst) => {
                        if (!inst._destroyed) inst._render();
                    });
                };

                canvas.addEventListener('webglcontextlost', shared.onLost, false);
                canvas.addEventListener('webglcontextrestored', shared.onRestored, false);

                WebGLPaperTextHighlightEffect._sharedGL = shared;
                WebGLPaperTextHighlightEffect._initSharedGL(shared, false);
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
                const vs = WebGLPaperTextHighlightEffect._compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SOURCE);
                const fs = WebGLPaperTextHighlightEffect._compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SOURCE);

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
                    'u_dpr',
                    'u_boxHalf',
                    'u_hover',
                    'u_mStart',
                    'u_mEnd',
                    'u_tStart',
                    'u_tEnd',
                    'u_cStart',
                    'u_cEnd',
                    'u_cVel',
                    'u_scalePop',
                    'u_burstTime',
                    'u_sheenProgress',
                    'u_clearFlash'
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
                        WebGLPaperTextHighlightEffect._setupGLProgram(shared, shared.gl);
                        return;
                    } catch (err) {
                        lastReason = err && err.message ? err.message : String(err);
                    }
                } else {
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
                            WebGLPaperTextHighlightEffect._setupGLProgram(shared, gl);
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
                    console.warn('WebGLPaperTextHighlightEffect: ' + lastReason + ' — using Canvas 2D fallback.');
                }
            }

            static _releaseSharedGL(inst) {
                const shared = WebGLPaperTextHighlightEffect._sharedGL;
                if (!shared) return;
                shared.instances.delete(inst);
                if (shared.instances.size === 0) {
                    shared.canvas.removeEventListener('webglcontextlost', shared.onLost);
                    shared.canvas.removeEventListener('webglcontextrestored', shared.onRestored);
                    if (shared.gl && !(typeof shared.gl.isContextLost === 'function' && shared.gl.isContextLost())) {
                        if (shared.vertexBuffer) shared.gl.deleteBuffer(shared.vertexBuffer);
                        if (shared.program) shared.gl.deleteProgram(shared.program);
                    }
                    WebGLPaperTextHighlightEffect._sharedGL = null;
                }
            }

            /**
             * @param {HTMLElement} container Text wrapper or button holding the phrase to highlight.
             * @param {Object} [options]
             * @param {boolean} [options.active=false] Initial highlighted state.
             * @param {boolean} [options.interactive=true] Toggle highlight automatically on click/tap.
             * @param {Function|null} [options.onChange=null] Callback receiving (active, stateName).
             */
            constructor(container, options = {}) {
                this.container = container;
                this.interactive = options.interactive !== false;
                this.onChange = typeof options.onChange === 'function' ? options.onChange : null;

                // Ensure canvas renders strictly behind the element's text content
                const cs = window.getComputedStyle(container);
                if (cs.position === 'static') container.style.position = 'relative';
                if (cs.display === 'inline') container.style.display = 'inline-block';
                container.style.isolation = 'isolate';

                this.active = Boolean(options.active);
                this._state = this.active ? 'highlighted' : 'idle';
                this._elapsed = 0;
                this._lastTs = 0;
                this._rafId = null;
                this._destroyed = false;

                // Layout metrics updated in resize()
                this._dpr = 1;
                this._boxHalfX = 60;
                this._boxHalfY = 16;

                // Animated uniform states
                this._hover = 0;
                this._hoverTarget = 0;
                this._mStart = 0;
                this._mEnd = this.active ? 1 : 0;
                this._tStart = 0;
                this._tEnd = this.active ? 1 : 0;
                this._cStart = 0;
                this._cEnd = this.active ? 1 : 0;
                this._cVel = 0;
                this._scalePop = 1;
                this._scaleVel = 0;
                this._burstTime = -1;
                this._sheenProgress = 0;
                this._clearFlash = 0;

                // Snapshots for smooth mid-animation toggling
                this._snapMStart = this._mStart;
                this._snapMEnd = this._mEnd;
                this._snapTStart = this._tStart;
                this._snapTEnd = this._tEnd;
                this._snapCStart = this._cStart;
                this._snapCEnd = this._cEnd;

                // Create transparent canvas behind text with bleed room for shadows & snips
                this.canvas = document.createElement('canvas');
                this.canvas.setAttribute('aria-hidden', 'true');
                this.canvas.style.position = 'absolute';
                this.canvas.style.pointerEvents = 'none';
                this.canvas.style.zIndex = '-1';
                this.canvas.style.display = 'block';
                this.container.insertBefore(this.canvas, this.container.firstChild);

                this.ctx2d = this.canvas.getContext('2d', { alpha: true });
                this._sharedGL = WebGLPaperTextHighlightEffect._acquireSharedGL();
                this._sharedGL.instances.add(this);

                this._boundLoop = this._loop.bind(this);
                this._boundResize = this.resize.bind(this);
                this._boundPointerEnter = () => {
                    this._hoverTarget = 1;
                    this._ensureLoop();
                };
                this._boundPointerLeave = () => {
                    this._hoverTarget = 0;
                    this._ensureLoop();
                };
                this._boundClick = () => {
                    if (this.interactive) this.toggle();
                };

                this._bindEvents();
                this._syncDomState();
                this.resize();
                this._render();
            }

            _bindEvents() {
                this.container.addEventListener('pointerenter', this._boundPointerEnter);
                this.container.addEventListener('pointerleave', this._boundPointerLeave);
                this.container.addEventListener('pointercancel', this._boundPointerLeave);
                if (this.interactive) {
                    this.container.addEventListener('click', this._boundClick);
                }
                window.addEventListener('resize', this._boundResize);

                if (typeof ResizeObserver !== 'undefined') {
                    this._ro = new ResizeObserver(() => this.resize());
                    this._ro.observe(this.container);
                }
            }

            _syncDomState() {
                this.container.setAttribute('data-highlighted', String(this.active));
                this.container.setAttribute('data-fx-busy', String(this._state === 'highlighting' || this._state === 'clearing'));
                if (this.container.tagName === 'BUTTON') {
                    this.container.setAttribute('aria-pressed', String(this.active));
                }
            }

            isActive() {
                return this.active;
            }

            toggle() {
                this.setActive(!this.active, { animate: true });
            }

            highlight(opts) {
                this.setActive(true, opts);
            }

            clear(opts) {
                this.setActive(false, opts);
            }

            setActive(nextActive, opts = {}) {
                const target = Boolean(nextActive);
                const animate = opts.animate !== false;
                this.active = target;

                // Snapshot current layer spans so rapid toggling blends seamlessly
                this._snapMStart = this._mStart;
                this._snapMEnd = this._mEnd;
                this._snapTStart = this._tStart;
                this._snapTEnd = this._tEnd;
                this._snapCStart = this._cStart;
                this._snapCEnd = this._cEnd;
                this._elapsed = 0;

                if (!animate) {
                    this._state = target ? 'highlighted' : 'idle';
                    this._mStart = 0;
                    this._tStart = 0;
                    this._cStart = 0;
                    this._mEnd = target ? 1 : 0;
                    this._tEnd = target ? 1 : 0;
                    this._cEnd = target ? 1 : 0;
                    this._cVel = 0;
                    this._scalePop = 1;
                    this._scaleVel = 0;
                    this._burstTime = -1;
                    this._sheenProgress = 0;
                    this._clearFlash = 0;
                    this._syncDomState();
                    this._render();
                } else if (target) {
                    this._state = 'highlighting';
                    this._burstTime = -1;
                    this._sheenProgress = 0;
                    this._clearFlash = 0;
                    this._scaleVel = 0;
                    this._syncDomState();
                    this._ensureLoop();
                } else {
                    this._state = 'clearing';
                    this._burstTime = -1;
                    this._sheenProgress = 0;
                    this._clearFlash = 1;
                    this._scaleVel = -0.35;
                    this._syncDomState();
                    this._ensureLoop();
                }

                if (this.onChange) {
                    this.onChange(this.active, this._state);
                }
            }

            replay() {
                this.active = true;
                this._mStart = 0;
                this._tStart = 0;
                this._cStart = 0;
                this._mEnd = 0;
                this._tEnd = 0;
                this._cEnd = 0;
                this._snapMStart = 0;
                this._snapTStart = 0;
                this._snapCStart = 0;
                this._snapMEnd = 0;
                this._snapTEnd = 0;
                this._snapCEnd = 0;
                this._cVel = 0;
                this._scalePop = 1;
                this._scaleVel = 0;
                this._burstTime = -1;
                this._sheenProgress = 0;
                this._clearFlash = 0;
                this._elapsed = 0;
                this._state = 'highlighting';
                this._syncDomState();

                if (this.onChange) {
                    this.onChange(true, this._state);
                }
                this._ensureLoop();
            }

            resize() {
                if (this._destroyed) return;
                const rect = this.container.getBoundingClientRect();
                const boxW = Math.max(24, rect.width);
                const boxH = Math.max(16, rect.height);
                const padX = Math.max(26, Math.round(boxH * 0.86));
                const padY = Math.max(20, Math.round(boxH * 0.78));
                const dpr = Math.min(window.devicePixelRatio || 1, 2);

                const cssW = boxW + padX * 2;
                const cssH = boxH + padY * 2;

                this.canvas.style.left = (-padX) + 'px';
                this.canvas.style.top = (-padY) + 'px';
                this.canvas.style.width = cssW + 'px';
                this.canvas.style.height = cssH + 'px';

                const w = Math.max(1, Math.round(cssW * dpr));
                const h = Math.max(1, Math.round(cssH * dpr));

                this._dpr = dpr;
                this._boxHalfX = boxW * 0.5;
                this._boxHalfY = boxH * 0.5;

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

                // Damped spring settles vertical cardstock pop cleanly
                const springF = (1.0 - this._scalePop) * 320;
                this._scaleVel += (springF - this._scaleVel * 20) * dt;
                this._scalePop += this._scaleVel * dt;

                const prevCStart = this._cStart;
                const prevCEnd = this._cEnd;

                if (this._state === 'highlighting') {
                    this._elapsed += dt;
                    const t = this._elapsed;

                    // Staggered three-layer tape wipe left -> right
                    const pM = easeOutQuint(t / 0.34);
                    const pT = easeOutQuint((t - 0.048) / 0.35);
                    const pC = easeOutCubic((t - 0.095) / 0.36);

                    this._mStart = this._snapMStart * (1 - pM);
                    this._mEnd = this._snapMEnd + (1 - this._snapMEnd) * pM;

                    this._tStart = this._snapTStart * (1 - pT);
                    this._tEnd = this._snapTEnd + (1 - this._snapTEnd) * pT;

                    this._cStart = this._snapCStart * (1 - pC);
                    this._cEnd = this._snapCEnd + (1 - this._snapCEnd) * pC;

                    // Arrival vertical pop right as top Coral ribbon lands
                    if (t >= 0.35 && t - dt < 0.35) {
                        this._scaleVel += 1.45;
                    }

                    // Expanding echo contour + tumbling cut-paper snips
                    this._burstTime = t >= 0.34 ? (t - 0.34) : -1;

                    // Crisp diagonal matte cream sheen sweep inside settled ribbon
                    if (t >= 0.42 && t <= 0.90) {
                        this._sheenProgress = easeInOutCubic((t - 0.42) / 0.48);
                    } else {
                        this._sheenProgress = 0;
                    }

                    this._clearFlash = 0;

                    if (t >= 1.18) {
                        this._state = 'highlighted';
                        this._mStart = 0;
                        this._tStart = 0;
                        this._cStart = 0;
                        this._mEnd = 1;
                        this._tEnd = 1;
                        this._cEnd = 1;
                        this._cVel = 0;
                        this._scalePop = 1;
                        this._scaleVel = 0;
                        this._burstTime = -1;
                        this._sheenProgress = 0;
                        this._syncDomState();
                        if (this.onChange) this.onChange(true, 'highlighted');
                    }
                } else if (this._state === 'clearing') {
                    this._elapsed += dt;
                    const t = this._elapsed;

                    // Clean reverse peel rightwards in reading direction
                    const pC = easeInCubic(t / 0.23);
                    const pT = easeInCubic((t - 0.045) / 0.24);
                    const pM = easeInCubic((t - 0.09) / 0.25);

                    this._cStart = this._snapCStart + (this._snapCEnd - this._snapCStart) * pC;
                    this._cEnd = this._snapCEnd;

                    this._tStart = this._snapTStart + (this._snapTEnd - this._snapTStart) * pT;
                    this._tEnd = this._snapTEnd;

                    this._mStart = this._snapMStart + (this._snapMEnd - this._snapMStart) * pM;
                    this._mEnd = this._snapMEnd;

                    this._clearFlash = Math.max(0, 1 - t / 0.16);
                    this._burstTime = -1;
                    this._sheenProgress = 0;

                    if (t >= 0.42) {
                        this._state = 'idle';
                        this._mStart = 0;
                        this._tStart = 0;
                        this._cStart = 0;
                        this._mEnd = 0;
                        this._tEnd = 0;
                        this._cEnd = 0;
                        this._cVel = 0;
                        this._scalePop = 1;
                        this._scaleVel = 0;
                        this._clearFlash = 0;
                        this._syncDomState();
                        if (this.onChange) this.onChange(false, 'idle');
                    }
                }

                // Velocity drives subtle dynamic slant flare along the moving tape edge
                const rawVel = Math.max(Math.abs(this._cEnd - prevCEnd), Math.abs(this._cStart - prevCStart)) / Math.max(dt, 0.008);
                const velTarget = clamp01(rawVel * 0.28);
                this._cVel += (velTarget - this._cVel) * (1 - Math.exp(-18 * dt));
                if (this._cVel < 0.005) this._cVel = 0;

                const hoverActive = Math.abs(this._hover - this._hoverTarget) > 0.001;
                const springActive = Math.abs(this._scalePop - 1.0) > 0.0008 || Math.abs(this._scaleVel) > 0.005;
                const timelineActive = this._state === 'highlighting' || this._state === 'clearing';
                return hoverActive || springActive || timelineActive || this._cVel > 0;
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
                            gl.uniform1f(u.u_dpr, this._dpr);
                            gl.uniform2f(u.u_boxHalf, this._boxHalfX, this._boxHalfY);
                            gl.uniform1f(u.u_hover, this._hover);
                            gl.uniform1f(u.u_mStart, this._mStart);
                            gl.uniform1f(u.u_mEnd, this._mEnd);
                            gl.uniform1f(u.u_tStart, this._tStart);
                            gl.uniform1f(u.u_tEnd, this._tEnd);
                            gl.uniform1f(u.u_cStart, this._cStart);
                            gl.uniform1f(u.u_cEnd, this._cEnd);
                            gl.uniform1f(u.u_cVel, this._cVel);
                            gl.uniform1f(u.u_scalePop, this._scalePop);
                            gl.uniform1f(u.u_burstTime, this._burstTime);
                            gl.uniform1f(u.u_sheenProgress, this._sheenProgress);
                            gl.uniform1f(u.u_clearFlash, this._clearFlash);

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
                            console.warn('WebGLPaperTextHighlightEffect: runtime WebGL fallback activated.', err);
                        }
                    }
                }

                this._renderCanvas2D(ctx, w, h);
            }

            // Pixel-matched Canvas 2D fallback using identical CSS-pixel Y-up coordinates
            _renderCanvas2D(ctx, w, h) {
                const smooth = (e0, e1, x) => {
                    const t = clamp01((x - e0) / (e1 - e0));
                    return t * t * (3 - 2 * t);
                };

                const traceRibbon = (x0, x1, hh, slant, r) => {
                    const span = x1 - x0;
                    if (span <= 0.002) return false;
                    const cx = 0.5 * (x0 + x1);
                    const hx = 0.5 * span;
                    const rc = Math.min(r, hx, hh);
                    const xA = cx - hx;
                    const xB = cx + hx;
                    const tlx = xA + hh * slant;
                    const trx = xB + hh * slant;
                    const blx = xA - hh * slant;
                    const brx = xB - hh * slant;

                    ctx.beginPath();
                    ctx.moveTo(tlx + rc, hh);
                    ctx.lineTo(trx - rc, hh);
                    ctx.quadraticCurveTo(trx, hh, trx - rc * slant, hh - rc);
                    ctx.lineTo(brx + rc * slant, -hh + rc);
                    ctx.quadraticCurveTo(brx, -hh, brx - rc, -hh);
                    ctx.lineTo(blx + rc, -hh);
                    ctx.quadraticCurveTo(blx, -hh, blx + rc * slant, -hh + rc);
                    ctx.lineTo(tlx - rc * slant, hh - rc);
                    ctx.quadraticCurveTo(tlx, hh, tlx + rc, hh);
                    ctx.closePath();
                    return true;
                };

                const dpr = this._dpr;
                const bx = Math.max(8, this._boxHalfX);
                const by = Math.max(8, this._boxHalfY);
                const hU = by;
                const totalW = bx * 2;
                const baseR = hU * 0.18;
                const slantLead = 0.21 + 0.16 * clamp01(this._cVel);
                const hoverLift = this._hover * hU;
                const sy = Math.max(this._scalePop, 0.72);
                const cSpan = Math.max(this._cEnd - this._cStart, 0);
                const mSpan = Math.max(this._mEnd - this._mStart, 0);
                const tSpan = Math.max(this._tEnd - this._tStart, 0);

                const COL_SHADOW = 'rgba(6, 5, 8, ';
                const COL_CORAL_DEEP = '#ad2a22';
                const COL_CORAL_FACE = '#d54032';
                const COL_CORAL = '#ef5343';
                const COL_TANGERINE = '#f78145';
                const COL_MARIGOLD = '#fbb84f';
                const COL_CREAM = '#fff3e2';

                ctx.setTransform(1, 0, 0, 1, 0, 0);
                ctx.globalAlpha = 1;
                ctx.clearRect(0, 0, w, h);
                ctx.save();
                ctx.translate(w * 0.5, h * 0.5);
                ctx.scale(dpr, -dpr);

                // 1. Subtle resting baseline rule & left hover bookmark chip
                const ruleFade = 1 - smooth(0, 0.25, Math.max(cSpan, mSpan * 0.7));
                if (ruleFade > 0.002) {
                    const ruleHalfH = Math.max(0.85, hU * (0.055 + 0.033 * this._hover));
                    const ruleY = -by + hU * 0.06;
                    const ruleX0 = -bx * 0.94;
                    const ruleX1 = bx * (0.94 + 0.04 * this._hover);
                    const rr = Math.round(73 + (239 - 73) * this._hover * 0.85);
                    const rg = Math.round(80 + (83 - 80) * this._hover * 0.85);
                    const rb = Math.round(97 + (67 - 97) * this._hover * 0.85);
                    ctx.save();
                    ctx.translate(0, ruleY);
                    ctx.globalAlpha = ruleFade * (0.76 + 0.20 * this._hover);
                    if (traceRibbon(ruleX0, ruleX1, ruleHalfH, 0.16, ruleHalfH * 0.75)) {
                        ctx.fillStyle = 'rgb(' + rr + ',' + rg + ',' + rb + ')';
                        ctx.fill();
                    }
                    const chipW = hU * (0.16 + 0.18 * this._hover);
                    ctx.globalAlpha = ruleFade * (0.68 + 0.32 * this._hover);
                    ctx.translate(0, ruleHalfH * 0.3);
                    if (traceRibbon(ruleX0, ruleX0 + chipW, ruleHalfH * (1.05 + 0.5 * this._hover), 0.22, ruleHalfH * 0.6)) {
                        ctx.fillStyle = COL_CORAL;
                        ctx.fill();
                    }
                    ctx.restore();
                }

                // 2. Arrival echo outline & right-edge bracket ticks
                const bt = this._burstTime;
                if (bt >= 0 && bt < 0.85) {
                    const te = clamp01(bt / 0.42);
                    const invE = 1 - te;
                    const padOut = hU * 0.02 + hU * 0.34 * (1 - invE * invE * invE);
                    const ringW = Math.max(0.7, hU * (0.085 - 0.077 * te)) * (1 - smooth(0.6, 1, te));
                    if (ringW > 0.05) {
                        ctx.save();
                        ctx.globalAlpha = (1 - smooth(0.28, 1, te)) * 0.76;
                        if (traceRibbon(-bx - padOut, bx + padOut, by * 0.96 + padOut * 0.72, 0.21, baseR + padOut * 0.45)) {
                            ctx.strokeStyle = COL_CORAL;
                            ctx.lineWidth = ringW * 2;
                            ctx.stroke();
                        }
                        ctx.restore();
                    }
                    for (let k = 0; k < 2; k++) {
                        const sideY = k === 0 ? 1 : -1;
                        const tk = clamp01((bt - k * 0.025) / 0.34);
                        if (tk > 0.001 && tk < 0.999) {
                            const ek = 1 - Math.pow(1 - tk, 3.2);
                            const ang = k === 0 ? 0.58 : -0.46;
                            const ox = bx + sideY * hU * 0.14;
                            const oy = sideY * by * 0.86;
                            const r0 = hU * (0.08 + 0.42 * ek);
                            const len = hU * 0.30 * Math.sin(tk * Math.PI);
                            ctx.save();
                            ctx.globalAlpha = 1 - smooth(0.65, 1, tk);
                            ctx.beginPath();
                            ctx.moveTo(ox + Math.cos(ang) * r0, oy + Math.sin(ang) * r0);
                            ctx.lineTo(ox + Math.cos(ang) * (r0 + len), oy + Math.sin(ang) * (r0 + len));
                            ctx.strokeStyle = k === 0 ? COL_MARIGOLD : COL_CREAM;
                            ctx.lineWidth = Math.max(0.7, hU * (0.068 - 0.053 * tk)) * 2;
                            ctx.lineCap = 'round';
                            ctx.stroke();
                            ctx.restore();
                        }
                    }
                }

                // 3. Layer A: Marigold under-card
                if (mSpan > 0.002) {
                    const mx0 = -bx + totalW * this._mStart;
                    const mx1 = -bx + totalW * this._mEnd;
                    ctx.save();
                    ctx.translate(hU * 0.10 + hoverLift * 0.08, -hU * 0.12 - hoverLift * 0.09);
                    ctx.rotate(-0.022);
                    ctx.shadowColor = COL_SHADOW + (0.38 + 0.10 * this._hover).toFixed(3) + ')';
                    ctx.shadowBlur = hU * 0.22 * dpr;
                    ctx.shadowOffsetX = hU * 0.08 * dpr;
                    ctx.shadowOffsetY = (hU * 0.13 + hoverLift * 0.04) * dpr;
                    if (traceRibbon(mx0, mx1, by * 0.94 * sy, 0.25, baseR)) {
                        ctx.fillStyle = COL_MARIGOLD;
                        ctx.fill();
                    }
                    ctx.restore();
                }

                // 3. Layer B: Tangerine mid-card
                if (tSpan > 0.002) {
                    const tx0 = -bx + totalW * this._tStart;
                    const tx1 = -bx + totalW * this._tEnd;
                    ctx.save();
                    ctx.translate(-hU * 0.07 - hoverLift * 0.05, -hU * 0.03 + hoverLift * 0.04);
                    ctx.rotate(0.015);
                    ctx.shadowColor = COL_SHADOW + '0.30)';
                    ctx.shadowBlur = hU * 0.12 * dpr;
                    ctx.shadowOffsetX = hU * 0.055 * dpr;
                    ctx.shadowOffsetY = hU * 0.095 * dpr;
                    if (traceRibbon(tx0, tx1, by * 0.95 * sy, 0.18, baseR)) {
                        ctx.fillStyle = COL_TANGERINE;
                        ctx.fill();
                    }
                    ctx.restore();
                }

                // 3. Layer C: Hero Studio Coral matte ribbon
                if (cSpan > 0.002) {
                    const cx0 = -bx + totalW * this._cStart;
                    const cx1 = -bx + totalW * this._cEnd;
                    const cHH = by * 0.96 * sy;
                    ctx.save();
                    ctx.translate(0, hoverLift * 0.035);
                    ctx.rotate(-0.007);

                    ctx.save();
                    ctx.shadowColor = COL_SHADOW + (0.36 + 0.08 * this._hover).toFixed(3) + ')';
                    ctx.shadowBlur = hU * 0.14 * dpr;
                    ctx.shadowOffsetX = hU * 0.06 * dpr;
                    ctx.shadowOffsetY = (hU * 0.10 + hoverLift * 0.04) * dpr;
                    if (traceRibbon(cx0, cx1, cHH, slantLead, baseR)) {
                        ctx.fillStyle = COL_CORAL_FACE;
                        ctx.fill();
                    }
                    ctx.restore();

                    if (traceRibbon(cx0, cx1, cHH, slantLead, baseR)) {
                        ctx.save();
                        ctx.clip();

                        // Slight hover tint brightening
                        if (this._hover > 0.005) {
                            ctx.fillStyle = 'rgba(239, 83, 67, ' + (0.28 * this._hover).toFixed(3) + ')';
                            ctx.fillRect(-bx - hU, -by * 2, totalW + hU * 2, by * 4);
                        }

                        // Lower edge die-cut shadow lip
                        ctx.beginPath();
                        ctx.rect(-bx - hU, -by * 2, totalW + hU * 2, hU * 1.15);
                        ctx.fillStyle = 'rgba(173, 42, 34, 0.34)';
                        ctx.fill();

                        // Top-left bevel highlight
                        ctx.strokeStyle = 'rgba(255, 243, 226, 0.28)';
                        ctx.lineWidth = Math.max(1.2, hU * 0.045);
                        if (traceRibbon(cx0, cx1, cHH, slantLead, baseR)) {
                            ctx.stroke();
                        }

                        // Diagonal matte cream sheen sweep
                        if (this._sheenProgress > 0.001 && this._sheenProgress < 0.999) {
                            const edgeX = bx + hU * 0.9;
                            const sCenter = -edgeX + edgeX * 2 * this._sheenProgress;
                            const fade = Math.sin(this._sheenProgress * Math.PI);
                            ctx.save();
                            ctx.rotate(0.52);
                            const wWide = hU * 0.56;
                            const gw = ctx.createLinearGradient(sCenter - wWide, 0, sCenter + wWide, 0);
                            gw.addColorStop(0, 'rgba(255,243,226,0)');
                            gw.addColorStop(0.5, 'rgba(255,243,226,' + (0.22 * fade).toFixed(3) + ')');
                            gw.addColorStop(1, 'rgba(255,243,226,0)');
                            ctx.fillStyle = gw;
                            ctx.fillRect(sCenter - wWide, -by * 4, wWide * 2, by * 8);
                            ctx.restore();
                        }

                        if (this._clearFlash > 0.005) {
                            ctx.fillStyle = 'rgba(255,243,226,' + (0.18 * this._clearFlash).toFixed(3) + ')';
                            ctx.fillRect(-bx - hU, -by * 2, totalW + hU * 2, by * 4);
                        }

                        ctx.restore();
                    }
                    ctx.restore();
                }

                // 4. Floating cut-paper marker snips
                if (bt >= 0 && bt < 0.85) {
                    for (let j = 0; j < 8; j++) {
                        const isLeft = j >= 6;
                        const delay = isLeft ? (0.04 + (j - 6) * 0.03) : ((j % 3) * 0.028);
                        const tp = clamp01((bt - delay) / 0.60);
                        if (tp > 0.001 && tp < 0.999) {
                            const ease = 1 - Math.pow(1 - tp, 3.1);
                            let ox, oy, baseAng;
                            if (!isLeft) {
                                const ys = -0.82 + 1.64 * (j / 5);
                                ox = bx + ys * hU * 0.18;
                                oy = ys * by * 0.85;
                                baseAng = -0.92 + 1.90 * (j / 5) + Math.sin(j * 2.3) * 0.16;
                            } else {
                                const li = j - 6;
                                ox = -bx - hU * 0.10;
                                oy = (li === 0 ? 0.72 : -0.78) * by;
                                baseAng = li === 0 ? 2.42 : -2.48;
                            }
                            const frac = (j * 0.43 + 0.17) % 1;
                            const dist = hU * (0.06 + ((isLeft ? 0.52 : 0.74) + 0.24 * frac - 0.06) * ease);
                            const px = ox + Math.cos(baseAng) * dist;
                            const py = oy + Math.sin(baseAng) * dist + Math.sin(tp * Math.PI) * hU * 0.08 - tp * tp * hU * 0.12;
                            const popSc = smooth(0, 0.10, tp) * (1 - smooth(0.55, 1, tp));
                            if (popSc > 0.01) {
                                const spin = baseAng + tp * (j % 2 === 0 ? 2.8 : -2.4);
                                let col = COL_MARIGOLD;
                                if (j === 1 || j === 4 || j === 6) col = COL_CREAM;
                                if (j === 2 || j === 5 || j === 7) col = COL_CORAL;
                                const draw = (dx, dy, fill, alpha) => {
                                    ctx.save();
                                    ctx.globalAlpha = alpha;
                                    ctx.translate(px + dx, py + dy);
                                    ctx.rotate(-spin);
                                    if (j % 2 === 0) {
                                        const rx = hU * 0.105 * popSc;
                                        const ry = hU * 0.145 * popSc;
                                        ctx.beginPath();
                                        ctx.moveTo(0, ry);
                                        ctx.lineTo(rx, 0);
                                        ctx.lineTo(0, -ry);
                                        ctx.lineTo(-rx, 0);
                                        ctx.closePath();
                                        ctx.fillStyle = fill;
                                        ctx.fill();
                                    } else {
                                        const ch = hU * 0.095 * popSc;
                                        ctx.beginPath();
                                        ctx.moveTo(-ch, 0);
                                        ctx.lineTo(ch, 0);
                                        ctx.lineCap = 'round';
                                        ctx.lineWidth = hU * 0.104 * popSc;
                                        ctx.strokeStyle = fill;
                                        ctx.stroke();
                                    }
                                    ctx.restore();
                                };
                                draw(hU * 0.035, -hU * 0.055, 'rgb(6,5,8)', 0.28 * popSc);
                                draw(0, 0, col, 1);
                            }
                        }
                    }
                }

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
                    this._scalePop = 1;
                    this._scaleVel = 0;
                    this._cVel = 0;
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
                this.container.removeEventListener('pointerenter', this._boundPointerEnter);
                this.container.removeEventListener('pointerleave', this._boundPointerLeave);
                this.container.removeEventListener('pointercancel', this._boundPointerLeave);
                if (this.interactive) {
                    this.container.removeEventListener('click', this._boundClick);
                }
                window.removeEventListener('resize', this._boundResize);

                WebGLPaperTextHighlightEffect._releaseSharedGL(this);
                if (this.canvas.parentNode) {
                    this.canvas.parentNode.removeChild(this.canvas);
                }
            }
        }
if (typeof module !== "undefined" && module.exports) {
    module.exports = WebGLPaperTextHighlightEffect;
} else if (typeof window !== "undefined") {
    window.WebGLPaperTextHighlightEffect = WebGLPaperTextHighlightEffect;
}
})();
