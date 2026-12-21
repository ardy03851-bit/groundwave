/* Groundwave — entry cutscene — paper flames round a glass orb
   Adapted from the studio cardstock module: retinted to the atlas palette
   (paper, ink, one signal accent) and wrapped as a browser-only IIFE.
   The module body below is the original, unchanged apart from colour. */

(function () {
/**
 * WebGLGlassOrbFireCutscene — Flat-Cut Paper Cardstock Edition (Transparent Canvas)
 * Direct 60 FPS WebGL cutscene: sculpted matte cut-paper flames and 3D
 * wrapping ribbons engulf a smooth crystal glass orb with directional
 * shadows, shifting cerulean -> magenta -> marigold -> crimson red.
 *
 * Usage:
 *   const cutscene = new WebGLGlassOrbFireCutscene("#myOrb", {
 *       duration: 7800,
 *       autoPlay: true,
 *       onProgress: (p) => {},
 *       onComplete: () => {}
 *   });
 *   cutscene.replay();
 *   cutscene.destroy();
 */

const VERTEX_SHADER_SOURCE = [
    "attribute vec2 a_pos;",
    "void main() {",
    "    gl_Position = vec4(a_pos, 0.0, 1.0);",
    "}"
].join('\n');

const FRAGMENT_SHADER_SOURCE = [
    "#ifdef GL_FRAGMENT_PRECISION_HIGH",
    "precision highp float;",
    "#else",
    "precision mediump float;",
    "#endif",
    "",
    "uniform vec2  u_vp;       // Physical canvas size in pixels",
    "uniform float u_progress; // 0.0 -> 1.0 cutscene timeline",
    "uniform float u_flow;     // Smoothly integrated flame motion clock (coasts to 0 at end)",
    "",
    "const float PI  = 3.14159265359;",
    "const float TAU = 6.28318530718;",
    "",
    "// =====================================================================",
    "// PRIMITIVES & COMPOSITING (Premultiplied Porter-Duff, Grain-Free SDF)",
    "// =====================================================================",
    "mat2 rot2(float a) {",
    "    float s = sin(a);",
    "    float c = cos(a);",
    "    return mat2(c, -s, s, c);",
    "}",
    "",
    "float smin(float a, float b, float k) {",
    "    float h = clamp(0.5 + 0.5 * (b - a) / max(k, 0.0001), 0.0, 1.0);",
    "    return mix(b, a, h) - k * h * (1.0 - h);",
    "}",
    "",
    "float smax(float a, float b, float k) {",
    "    return -smin(-a, -b, k);",
    "}",
    "",
    "float sdCircle(vec2 p, float r) {",
    "    return length(p) - r;",
    "}",
    "",
    "float sdSegment(vec2 p, vec2 a, vec2 b) {",
    "    vec2 pa = p - a;",
    "    vec2 ba = b - a;",
    "    float h = clamp(dot(pa, ba) / max(dot(ba, ba), 0.00001), 0.0, 1.0);",
    "    return length(pa - ba * h);",
    "}",
    "",
    "float sdDiamond(vec2 p, vec2 b) {",
    "    vec2 q = abs(p);",
    "    float h = clamp((b.y - q.y) / max(b.y, 0.0001), 0.0, 1.0);",
    "    return (q.x / max(b.x, 0.0001) + q.y / max(b.y, 0.0001) - 1.0) * min(b.x, b.y) * 0.72 + max(0.0, -h);",
    "}",
    "",
    "void over(inout vec4 dst, vec3 col, float alpha) {",
    "    float a = clamp(alpha, 0.0, 1.0);",
    "    dst.rgb = col * a + dst.rgb * (1.0 - a);",
    "    dst.a   = a + dst.a * (1.0 - a);",
    "}",
    "",
    "// Crisp-to-soft flat-cut cardstock mask",
    "float fillAA(float d, float aa) {",
    "    return 1.0 - smoothstep(-aa, aa, d);",
    "}",
    "",
    "// Consistent directional paper drop shadow (light from upper-left)",
    "float paperShadow(float d, float soft) {",
    "    return 1.0 - smoothstep(-0.022, soft, d);",
    "}",
    "",
    "// =====================================================================",
    "// MATTE CARDSTOCK COLOR PROGRESSION",
    "// Cerulean Cyan -> Plum Magenta -> Marigold Amber -> Crimson Red",
    "// =====================================================================",
    "void getPaperPalette(float prog, out vec3 cDeep, out vec3 cOuter, out vec3 cMid, out vec3 cInner, out vec3 cCore) {",
    "    // Stage 0: Cool Cerulean / Slate-Cyan cardstock",
    "    vec3 d0 = vec3(0.300, 0.280, 0.255);",
    "    vec3 o0 = vec3(0.450, 0.420, 0.375);",
    "    vec3 m0 = vec3(0.620, 0.580, 0.520);",
    "    vec3 i0 = vec3(0.810, 0.760, 0.690);",
    "    vec3 c0 = vec3(0.965, 0.945, 0.900);",
    "",
    "    // Stage 1: Berry Plum & Magenta cardstock",
    "    vec3 d1 = vec3(0.300, 0.100, 0.070);",
    "    vec3 o1 = vec3(0.500, 0.160, 0.090);",
    "    vec3 m1 = vec3(0.720, 0.280, 0.120);",
    "    vec3 i1 = vec3(0.850, 0.440, 0.220);",
    "    vec3 c1 = vec3(0.985, 0.935, 0.865);",
    "",
    "    // Stage 2: Solar Amber & Marigold cardstock (Surface GL palette)",
    "    vec3 d2 = vec3(0.390, 0.125, 0.045);",
    "    vec3 o2 = vec3(0.785, 0.275, 0.088);",
    "    vec3 m2 = vec3(0.965, 0.520, 0.130);",
    "    vec3 i2 = vec3(1.000, 0.745, 0.230);",
    "    vec3 c2 = vec3(1.000, 0.953, 0.886);",
    "",
    "    // Stage 3: Studio Coral & Deep Crimson Red Finale",
    "    vec3 d3 = vec3(0.320, 0.040, 0.048);",
    "    vec3 o3 = vec3(0.610, 0.080, 0.082);",
    "    vec3 m3 = vec3(0.835, 0.145, 0.132);",
    "    vec3 i3 = vec3(0.940, 0.285, 0.225);",
    "    vec3 c3 = vec3(1.000, 0.935, 0.870);",
    "",
    "    float t01 = smoothstep(0.24, 0.43, prog);",
    "    float t12 = smoothstep(0.46, 0.64, prog);",
    "    float t23 = smoothstep(0.67, 0.86, prog);",
    "",
    "    cDeep  = mix(mix(mix(d0, d1, t01), d2, t12), d3, t23);",
    "    cOuter = mix(mix(mix(o0, o1, t01), o2, t12), o3, t23);",
    "    cMid   = mix(mix(mix(m0, m1, t01), m2, t12), m3, t23);",
    "    cInner = mix(mix(mix(i0, i1, t01), i2, t12), i3, t23);",
    "    cCore  = mix(mix(mix(c0, c1, t01), c2, t12), c3, t23);",
    "",
    "    // Lock unmistakably into rich crimson red at the end",
    "    float redLock = smoothstep(0.88, 1.00, prog);",
    "    cDeep  = mix(cDeep,  vec3(0.280, 0.028, 0.036), redLock * 0.45);",
    "    cOuter = mix(cOuter, vec3(0.560, 0.062, 0.068), redLock * 0.42);",
    "    cMid   = mix(cMid,   vec3(0.820, 0.122, 0.115), redLock * 0.36);",
    "    cInner = mix(cInner, vec3(0.945, 0.250, 0.200), redLock * 0.34);",
    "}",
    "",
    "// =====================================================================",
    "// SCULPTED ANALYTICAL CUT-PAPER FLAME SDF",
    "// Lush teardrop cradle + S-curve blade + curling side licks + notches",
    "// =====================================================================",
    "float sdCurvedLick(vec2 p, float xBase, float yBase, float h, float wBase, float cOut, float cIn, float sway) {",
    "    float t = clamp((p.y - yBase) / max(h, 0.05), 0.0, 1.0);",
    "    float cx = xBase + cOut * sin(t * PI) + cIn * t * t + sway * t * sin(t * 2.5);",
    "    float w = wBase * pow(max(1.0 - t, 0.0001), 0.78) * (0.94 + 0.18 * sin(t * PI));",
    "    float dy = max(0.0, max(yBase - p.y, p.y - (yBase + h)));",
    "    float dx = abs(p.x - cx) - w;",
    "    if (dy > 0.0) return length(vec2(max(dx, 0.0), dy));",
    "    return dx * 0.74;",
    "}",
    "",
    "float sdSculptedFlame(vec2 p, float scale, float hGrow, float phase, float swayAmp, float seed, out float outSpine) {",
    "    float sc = max(scale, 0.05);",
    "    vec2 q = p / sc;",
    "    float y0 = -0.07;",
    "    float y1 = mix(0.24, 1.04, hGrow);",
    "    float bulbR = mix(0.32, 0.50, hGrow);",
    "",
    "    // Rounded cradle bulb hugging below the glass orb",
    "    float dBulb = length(vec2(q.x, (q.y - y0) * 1.02)) - bulbR;",
    "",
    "    // Main upper S-curve flame blade",
    "    float t = clamp((q.y - y0) / max(y1 - y0, 0.06), 0.0, 1.0);",
    "    float sw = sin(phase + seed) * swayAmp;",
    "    float spine = sin(phase + t * 2.75 + seed) * (0.042 + 0.105 * swayAmp) * t * t + sw * 0.30 * t;",
    "    outSpine = spine * sc;",
    "    float bladeW = bulbR * pow(max(1.0 - t, 0.0001), 0.80) * (1.0 + 0.22 * sin(t * PI));",
    "    float dyB = max(0.0, max(y0 - q.y, q.y - y1));",
    "    float dxB = abs(q.x - spine) - bladeW;",
    "    float dBlade = (dyB > 0.0) ? length(vec2(max(dxB, 0.0), dyB)) : dxB * 0.72;",
    "",
    "    float d = smin(dBulb, dBlade, 0.085);",
    "",
    "    // Asymmetric curling side licks with clean scissor-cut shoulder notches",
    "    float lickEnv = smoothstep(0.08, 0.82, hGrow);",
    "    if (lickEnv > 0.01) {",
    "        float lSway = sin(phase * 1.15 + 1.3 + seed) * 0.065 * swayAmp;",
    "        float dL = sdCurvedLick(q, -0.22, -0.25, 0.94 * hGrow + 0.10, 0.20 * lickEnv, -0.34 * lickEnv, 0.21 * lickEnv, lSway);",
    "        float rSway = sin(phase * 1.05 - 0.9 + seed * 1.3) * 0.070 * swayAmp;",
    "        float dR = sdCurvedLick(q,  0.22, -0.23, 0.84 * hGrow + 0.10, 0.19 * lickEnv,  0.32 * lickEnv, -0.19 * lickEnv, rSway);",
    "        d = smin(d, dL, 0.075);",
    "        d = smin(d, dR, 0.075);",
    "",
    "        // Sculpted concave edge curls along outer shoulders",
    "        float dNotchL = sdCircle(q - vec2(-0.62 * hGrow - 0.01, 0.21 * hGrow + 0.03 * sin(phase + seed)), 0.070 * lickEnv);",
    "        float dNotchR = sdCircle(q - vec2( 0.60 * hGrow + 0.01, 0.27 * hGrow - 0.03 * sin(phase * 0.9 + seed)), 0.064 * lickEnv);",
    "        d = smax(d, -dNotchL, 0.030);",
    "        d = smax(d, -dNotchR, 0.026);",
    "    }",
    "    return d * sc;",
    "}",
    "",
    "// =====================================================================",
    "// TILTED ELLIPTICAL 3D WRAPPING CUT-PAPER RIBBON",
    "// Returns vec2(sdf, q.y) so front (q.y < 0) & back (q.y >= 0) sort cleanly",
    "// =====================================================================",
    "vec2 evalWrapRibbon(vec2 p, float tilt, float rx, float ry, float centerA, float span, float peakW, out float outEdgeU) {",
    "    vec2 q = rot2(tilt) * p;",
    "    float er = length(vec2(q.x / max(rx, 0.01), q.y / max(ry, 0.01)));",
    "    vec2 grad = vec2(q.x / max(rx * rx, 0.0001), q.y / max(ry * ry, 0.0001)) / max(er, 0.001);",
    "    float dEll = (er - 1.0) / max(length(grad), 0.001);",
    "",
    "    float a = atan(q.y / max(ry, 0.01), q.x / max(rx, 0.01));",
    "    float da = mod(a - centerA + PI * 3.0, TAU) - PI;",
    "    float u = clamp(abs(da) / max(0.5 * span, 0.01), 0.0, 1.0);",
    "    float w = peakW * pow(max(1.0 - u * u, 0.0001), 0.86);",
    "    float dAlong = (abs(da) - 0.5 * span) * min(rx, ry);",
    "    float dRib = max(abs(dEll) - w, dAlong);",
    "    // Normalized cross-ribbon coordinate (-1 inner -> +1 outer) for 2-tier lip",
    "    outEdgeU = clamp(dEll / max(w, 0.001), -1.0, 1.0);",
    "    return vec2(dRib, q.y);",
    "}",
    "",
    "// Crisp cardstock shockwave ring with cream leading edge",
    "void compositeRing(inout vec4 dst, float r, float shockT, float rStart, float rEnd, float wBase, vec3 cMain, vec3 cLead, float px) {",
    "    if (shockT <= 0.0 || shockT >= 1.0) return;",
    "    float ease = 1.0 - pow(max(1.0 - shockT, 0.0001), 3.0);",
    "    float rad = mix(rStart, rEnd, ease);",
    "    float w = mix(wBase, 0.003, ease);",
    "    float fade = 1.0 - smoothstep(0.32, 1.0, shockT);",
    "    float dRing = abs(r - rad) - w;",
    "    over(dst, vec3(0.02, 0.025, 0.04), paperShadow(abs(r - (rad - 0.006)) - w, 0.045) * 0.24 * fade);",
    "    over(dst, cMain, fillAA(dRing, px * 1.15) * fade * 0.90);",
    "    float dLead = abs(r - (rad + w * 0.65)) - max(w * 0.28, px * 0.7);",
    "    over(dst, cLead, fillAA(dLead, px * 1.0) * fade * 0.82);",
    "}",
    "",
    "void main() {",
    "    vec2 vpSafe = max(u_vp, vec2(1.0));",
    "    float unit = 0.5 * min(vpSafe.x, vpSafe.y);",
    "    // Slightly lower origin so flame crown has ample headroom & shockwave fits unclipped",
    "    vec2 p = (gl_FragCoord.xy - 0.5 * vpSafe) / unit;",
    "    p.y += 0.14;",
    "    float px = 1.0 / unit;",
    "    float aa = px * 1.15;",
    "",
    "    float prog = clamp(u_progress, 0.0, 1.0);",
    "    float flow = u_flow;",
    "",
    "    // Smooth cutscene envelopes",
    "    float ignite  = smoothstep(0.02, 0.16, prog);",
    "    float engulf  = smoothstep(0.08, 0.72, prog);",
    "    float climax  = sin(smoothstep(0.72, 0.98, prog) * PI);",
    "    float endHold = smoothstep(0.90, 1.00, prog);",
    "    float swayAmp = mix(1.0, 0.34, endHold);",
    "",
    "    vec3 cDeep, cOuter, cMid, cInner, cCore;",
    "    getPaperPalette(prog, cDeep, cOuter, cMid, cInner, cCore);",
    "",
    "    // Consistent upper-left paper lighting shadow offsets",
    "    vec2 shBack = vec2(0.024, -0.032);",
    "    vec2 shMid  = vec2(0.019, -0.026);",
    "    vec2 shOrb  = vec2(0.026, -0.036);",
    "",
    "    float orbR = 0.395 * (1.0 + 0.018 * climax);",
    "    float r = length(p);",
    "",
    "    vec4 outCol = vec4(0.0);",
    "",
    "    // =================================================================",
    "    // 1. CUT-PAPER SHOCKWAVE RINGS (Color Milestones + Red Lock Climax)",
    "    // =================================================================",
    "    float ring1 = clamp((prog - 0.34) / 0.20, 0.0, 1.0);",
    "    compositeRing(outCol, r, ring1, orbR * 1.05, 0.78, 0.024, cMid, cCore, px);",
    "",
    "    float ring2 = clamp((prog - 0.54) / 0.20, 0.0, 1.0);",
    "    compositeRing(outCol, r, ring2, orbR * 1.04, 0.80, 0.026, cInner, cCore, px);",
    "",
    "    // Dramatic staggered double ring as fire locks into crimson red",
    "    float ringRedA = clamp((prog - 0.75) / 0.21, 0.0, 1.0);",
    "    float ringRedB = clamp((prog - 0.79) / 0.19, 0.0, 1.0);",
    "    compositeRing(outCol, r, ringRedA, orbR * 1.02, 0.83, 0.032, cOuter, cCore, px);",
    "    compositeRing(outCol, r, ringRedB, orbR * 0.98, 0.74, 0.020, cInner, cCore, px);",
    "",
    "    // =================================================================",
    "    // 2. BACK HALF OF 3D WRAPPING CUT-PAPER RIBBONS",
    "    // =================================================================",
    "    float wrap1Env = smoothstep(0.14, 0.52, prog);",
    "    float wrap2Env = smoothstep(0.30, 0.72, prog);",
    "    float ribEdge1 = 0.0, ribEdge2 = 0.0;",
    "    vec2 rib1 = evalWrapRibbon(p,  0.42, orbR * 1.18, orbR * 0.39, -1.55 + flow * 1.55, 2.55 * wrap1Env, 0.044 * wrap1Env, ribEdge1);",
    "    vec2 rib2 = evalWrapRibbon(p, -0.38, orbR * 1.25, orbR * 0.34,  1.25 - flow * 1.18, 2.30 * wrap2Env, 0.036 * wrap2Env, ribEdge2);",
    "",
    "    if (wrap1Env > 0.01) {",
    "        over(outCol, vec3(0.070, 0.062, 0.050), paperShadow(rib1.x - 0.004, 0.040) * 0.26 * wrap1Env);",
    "        float m1 = fillAA(rib1.x, aa);",
    "        vec3 col1 = mix(cOuter, cMid, step(-0.2, ribEdge1));",
    "        over(outCol, col1, m1);",
    "    }",
    "    if (wrap2Env > 0.01) {",
    "        over(outCol, vec3(0.070, 0.062, 0.050), paperShadow(rib2.x - 0.004, 0.038) * 0.24 * wrap2Env);",
    "        float m2 = fillAA(rib2.x, aa);",
    "        vec3 col2 = mix(cMid, cInner, smoothstep(0.15, 0.35, ribEdge2));",
    "        over(outCol, col2, m2);",
    "    }",
    "",
    "    // =================================================================",
    "    // 3. LAYERED SCULPTED CUT-PAPER FLAME STACK (Behind the Orb)",
    "    // 3 staggered sheets + origami vertical crease on the inner sheet",
    "    // =================================================================",
    "    if (ignite > 0.005) {",
    "        // Flame origin rises gracefully from lower pole into full cradle",
    "        vec2 fp = p - vec2(0.0, mix(-0.34, -0.05, engulf));",
    "        float fGrow = smoothstep(0.03, 0.72, prog);",
    "        float fScale = mix(0.28, 1.00 + 0.035 * climax, fGrow) * smoothstep(0.0, 0.14, prog);",
    "",
    "        float spO = 0.0, spM = 0.0, spI = 0.0;",
    "        float dOut   = sdSculptedFlame(fp, fScale * 1.06, fGrow, flow * 2.15, swayAmp, 0.0, spO);",
    "        float dOutSh = sdSculptedFlame(fp - shBack, fScale * 1.06, fGrow, flow * 2.15, swayAmp, 0.0, spO);",
    "",
    "        float dMid   = sdSculptedFlame(fp - vec2(0.0, 0.02 * fGrow), fScale * 0.90, fGrow * 0.98, flow * 2.45 + 0.55, swayAmp * 1.08, 1.2, spM);",
    "        float dMidSh = sdSculptedFlame(fp - vec2(0.0, 0.02 * fGrow) - shMid, fScale * 0.90, fGrow * 0.98, flow * 2.45 + 0.55, swayAmp * 1.08, 1.2, spM);",
    "",
    "        float dInn   = sdSculptedFlame(fp - vec2(0.0, 0.03 * fGrow), fScale * 0.74, fGrow * 0.95, flow * 2.75 + 1.15, swayAmp * 1.15, 2.5, spI);",
    "        float dInnSh = sdSculptedFlame(fp - vec2(0.0, 0.03 * fGrow) - vec2(0.015, -0.020), fScale * 0.74, fGrow * 0.95, flow * 2.75 + 1.15, swayAmp * 1.15, 2.5, spI);",
    "",
    "        // Subtle stage drop shadow behind outer flame sheet",
    "        over(outCol, vec3(0.015, 0.020, 0.035), paperShadow(dOutSh, 0.068) * 0.36);",
    "",
    "        // Outer dark-edged cardstock lip + primary outer flame sheet",
    "        float mOut = fillAA(dOut, aa);",
    "        float dLipRim = max(dOut, -(dOut + 0.014));",
    "        over(outCol, cOuter, mOut);",
    "        over(outCol, cDeep, fillAA(dLipRim, aa) * 0.28 * step(0.0, -(fp.y + 0.02)));",
    "",
    "        // Mid flame sheet with crisp directional shadow cast onto outer sheet",
    "        over(outCol, cDeep, paperShadow(dMidSh, 0.044) * 0.36 * mOut);",
    "        float mMid = fillAA(dMid, aa);",
    "        over(outCol, cMid, mMid);",
    "",
    "        // Inner flame sheet with origami center spine crease",
    "        over(outCol, cOuter, paperShadow(dInnSh, 0.038) * 0.28 * mMid);",
    "        float mInn = fillAA(dInn, aa);",
    "        float creaseSide = smoothstep(-aa * 1.1, aa * 1.1, (fp.x - spI));",
    "        vec3 innerCol = mix(min(cInner * 1.05, vec3(1.0)), cInner * 0.91, creaseSide);",
    "        over(outCol, innerCol, mInn);",
    "",
    "        // Subtle cream crown filament riding the very tip during high engulfment",
    "        float crownHint = smoothstep(0.32, 0.85, fGrow) * mInn * (1.0 - smoothstep(-0.026, -0.008, dInn));",
    "        float tipMask = smoothstep(0.35, 0.88, fp.y / max(fScale, 0.2));",
    "        over(outCol, cCore, crownHint * tipMask * 0.42);",
    "",
    "        // Crisp initial paper ignition spark droplet before main flames rise",
    "        if (engulf < 0.42) {",
    "            float sparkFade = ignite * (1.0 - smoothstep(0.18, 0.42, engulf));",
    "            vec2 spP = p - vec2(0.0, -orbR - 0.06);",
    "            float dSp = sdDiamond(spP, vec2(0.042, 0.066) * (0.6 + 0.5 * sparkFade));",
    "            over(outCol, cCore, fillAA(dSp, aa) * sparkFade);",
    "        }",
    "    }",
    "",
    "    // =================================================================",
    "    // 4. ULTRA-SMOOTH FLAT-CUT CRYSTAL GLASS ORB",
    "    // Layered cardstock bevel rim, internal caustic lens, specular stickers",
    "    // =================================================================",
    "    float dOrb = sdCircle(p, orbR);",
    "    float dOrbSh = sdCircle(p - shOrb, orbR);",
    "    // Orb casts a crisp directional shadow onto the back flames",
    "    over(outCol, mix(vec3(0.070, 0.062, 0.050), cDeep, 0.35 * engulf), paperShadow(dOrbSh, 0.064) * (0.34 + 0.14 * engulf));",
    "",
    "    float mOrb = fillAA(dOrb, aa);",
    "    if (mOrb > 0.001) {",
    "        vec2 np = p / orbR;",
    "        float nr = length(np);",
    "",
    "        // Outer slate cardstock collar bevel ring (classic Surface GL edge)",
    "        vec3 collarCol = mix(vec3(0.105, 0.100, 0.090), mix(vec3(0.115, 0.105, 0.092), cDeep, 0.45), engulf);",
    "        over(outCol, collarCol, mOrb);",
    "",
    "        // Smooth crystal glass face inset cleanly inside collar",
    "        float dGlass = sdCircle(p, orbR - 0.017);",
    "        float mGlass = fillAA(dGlass, aa);",
    "",
    "        // Silky matte tonal diagonal base (cool upper-left -> deep obsidian -> warm tint)",
    "        float diagT = clamp(0.5 + 0.5 * dot(np, normalize(vec2(0.55, -0.83))), 0.0, 1.0);",
    "        vec3 glassTop = mix(vec3(0.150, 0.140, 0.125), mix(vec3(0.125, 0.118, 0.108), cOuter * 0.46, 0.55), engulf * 0.72);",
    "        vec3 glassBot = mix(vec3(0.055, 0.050, 0.044), mix(vec3(0.052, 0.046, 0.040), cDeep * 0.85, 0.78), engulf * 0.85);",
    "        vec3 glassBase = mix(glassTop, glassBot, smoothstep(0.05, 0.95, diagT));",
    "",
    "        // Subtle translucent inner glass aperture disc (optical sphere thickness)",
    "        float dInnerDisc = sdCircle(np - vec2(-0.08, 0.09), 0.72);",
    "        glassBase = mix(glassBase, glassBase * 1.18 + vec3(0.03, 0.04, 0.06), fillAA(dInnerDisc, px * 4.5 / orbR) * 0.32);",
    "",
    "        // Clean layered cut-paper refracted caustic crescent inside upper interior",
    "        float dCaustOuter = sdCircle(np - vec2(0.05, 0.28 + 0.03 * sin(flow * 1.9)), 0.52);",
    "        float dCaustCut   = sdCircle(np - vec2(0.02, 0.04 + 0.02 * sin(flow * 1.9)), 0.58);",
    "        float dCaust = max(dCaustOuter, -dCaustCut);",
    "        float mCaust = fillAA(dCaust, aa * 1.8 / orbR) * mGlass;",
    "        glassBase = mix(glassBase, mix(cMid, cInner, 0.45), mCaust * (0.20 + 0.44 * engulf));",
    "",
    "        // Lower-rim warm fire bounce crescent hugging inside bottom of sphere",
    "        float dBounceOuter = sdCircle(np - vec2(0.0, -0.02), 0.96);",
    "        float dBounceCut   = sdCircle(np - vec2(0.0,  0.14), 0.94);",
    "        float dBounce = max(dBounceOuter, -dBounceCut);",
    "        float mBounce = fillAA(dBounce, aa * 1.6 / orbR) * mGlass;",
    "        glassBase = mix(glassBase, mix(cOuter, cMid, 0.60), mBounce * (0.14 + 0.62 * engulf));",
    "",
    "        // Crisp hairline bevel rim inside the glass perimeter",
    "        float rimMask = fillAA(abs(nr - 0.955) - 0.016, aa / orbR);",
    "        float rimTop  = smoothstep(-0.35, 0.72, dot(normalize(np + vec2(0.0001)), normalize(vec2(-0.58, 0.81))));",
    "        vec3 rimTopCol = mix(vec3(0.84, 0.91, 1.00), cCore, engulf * 0.45);",
    "        glassBase = mix(glassBase, rimTopCol, rimMask * rimTop * 0.58);",
    "        float rimBot  = smoothstep(-0.20, 0.75, dot(normalize(np + vec2(0.0001)), normalize(vec2(0.18, -0.98))));",
    "        glassBase = mix(glassBase, mix(cInner, cCore, 0.30), rimMask * rimBot * (0.20 + 0.52 * engulf));",
    "",
    "        // Diagonal polished glass sheen gliding cleanly on color shift & red lock",
    "        float sh1 = clamp((prog - 0.50) / 0.16, 0.0, 1.0);",
    "        float sh2 = clamp((prog - 0.84) / 0.14, 0.0, 1.0);",
    "        float sheenCoord = dot(np, normalize(vec2(0.76, 0.65)));",
    "        if (sh1 > 0.0 && sh1 < 1.0) {",
    "            float pos = mix(-1.45, 1.45, sh1);",
    "            float band = fillAA(abs(sheenCoord - pos) - 0.13, aa * 1.4 / orbR);",
    "            glassBase = mix(glassBase, cCore, band * sin(sh1 * PI) * 0.22);",
    "        }",
    "        if (sh2 > 0.0 && sh2 < 1.0) {",
    "            float pos = mix(-1.45, 1.45, sh2);",
    "            float band = fillAA(abs(sheenCoord - pos) - 0.15, aa * 1.4 / orbR);",
    "            glassBase = mix(glassBase, cCore, band * sin(sh2 * PI) * 0.26);",
    "        }",
    "",
    "        // Razor-sharp curved flat-cut glass specular sticker arc (upper-left)",
    "        float angP = atan(np.y, np.x);",
    "        float arcDiff = mod(angP - 2.34 + PI * 3.0, TAU) - PI;",
    "        float dSpecArc = max(abs(nr - 0.72) - 0.044, (abs(arcDiff) - 0.34) * 0.72);",
    "        // Round capsule ends smoothly on the specular sticker",
    "        vec2 capA = vec2(cos(2.34 - 0.34), sin(2.34 - 0.34)) * 0.72;",
    "        vec2 capB = vec2(cos(2.34 + 0.34), sin(2.34 + 0.34)) * 0.72;",
    "        float dArcCap = min(length(np - capA), length(np - capB)) - 0.044;",
    "        float dSpecSticker = min(dSpecArc, dArcCap);",
    "        // Secondary tiny specular pill dot",
    "        vec2 dotC = vec2(cos(2.90), sin(2.90)) * 0.72;",
    "        float dSpecDot = sdCircle(np - dotC, 0.044);",
    "        float mSpec = fillAA(min(dSpecSticker, dSpecDot), aa * 0.9 / orbR);",
    "        glassBase = mix(glassBase, vec3(1.00, 0.975, 0.94), mSpec * 0.88);",
    "",
    "        over(outCol, glassBase, mGlass);",
    "    }",
    "",
    "    // =================================================================",
    "    // 5. FRONT HALF OF 3D WRAPPING RIBBONS (Cast Shadow onto Glass Orb)",
    "    // Cleanly sorted in front of the orb where q.y < 0 (no overlap seam)",
    "    // =================================================================",
    "    if (wrap1Env > 0.01) {",
    "        float front1 = 1.0 - smoothstep(-0.015, 0.020, rib1.y);",
    "        vec2 q1Sh = rot2(0.42) * (p - vec2(0.016, -0.022));",
    "        float shE1 = 0.0;",
    "        vec2 rib1Sh = evalWrapRibbon(p - vec2(0.016, -0.022), 0.42, orbR * 1.18, orbR * 0.39, -1.55 + flow * 1.55, 2.55 * wrap1Env, 0.044 * wrap1Env, shE1);",
    "        float shFront1 = 1.0 - smoothstep(-0.015, 0.020, q1Sh.y);",
    "        over(outCol, vec3(0.02, 0.015, 0.03), paperShadow(rib1Sh.x, 0.036) * 0.34 * mOrb * shFront1 * wrap1Env);",
    "",
    "        float mF1 = fillAA(rib1.x, aa) * front1;",
    "        vec3 colF1 = mix(cMid, cInner, smoothstep(-0.08, 0.16, ribEdge1));",
    "        colF1 = mix(colF1, cCore, smoothstep(0.55, 0.72, ribEdge1) * 0.65);",
    "        over(outCol, colF1, mF1);",
    "    }",
    "    if (wrap2Env > 0.01) {",
    "        float front2 = 1.0 - smoothstep(-0.015, 0.020, rib2.y);",
    "        vec2 q2Sh = rot2(-0.38) * (p - vec2(0.015, -0.020));",
    "        float shE2 = 0.0;",
    "        vec2 rib2Sh = evalWrapRibbon(p - vec2(0.015, -0.020), -0.38, orbR * 1.25, orbR * 0.34, 1.25 - flow * 1.18, 2.30 * wrap2Env, 0.036 * wrap2Env, shE2);",
    "        float shFront2 = 1.0 - smoothstep(-0.015, 0.020, q2Sh.y);",
    "        over(outCol, vec3(0.02, 0.015, 0.03), paperShadow(rib2Sh.x, 0.034) * 0.30 * mOrb * shFront2 * wrap2Env);",
    "",
    "        float mF2 = fillAA(rib2.x, aa) * front2;",
    "        vec3 colF2 = mix(cInner, cCore, smoothstep(0.28, 0.58, ribEdge2) * 0.78);",
    "        over(outCol, colF2, mF2);",
    "    }",
    "",
    "    // =================================================================",
    "    // 6. RISING CUT-PAPER DIAMOND EMBERS (Flat Matte Snips + Shadows)",
    "    // =================================================================",
    "    if (engulf > 0.12) {",
    "        float emberEnv = smoothstep(0.12, 0.36, engulf) * (1.0 - endHold * 0.85);",
    "        for (int i = 0; i < 8; i++) {",
    "            float fi = float(i);",
    "            float phase = fract(fi * 0.37 + flow * (0.24 + 0.04 * mod(fi, 3.0)));",
    "            float ang = fi * 2.39996 + flow * (0.70 + 0.14 * mod(fi, 2.0));",
    "            float rad = orbR * (1.14 + 0.40 * sin(phase * PI)) + 0.04 * sin(fi * 3.7);",
    "            vec2 ep = vec2(cos(ang) * rad, mix(-orbR * 0.68, orbR * 2.02, phase));",
    "            float spin = fi * 1.1 + flow * (1.6 - 0.5 * mod(fi, 2.0));",
    "            float eScale = sin(phase * PI) * emberEnv;",
    "            if (eScale > 0.04) {",
    "                vec2 lp = rot2(spin) * (p - ep);",
    "                vec2 lpSh = rot2(spin) * (p - (ep + vec2(0.014, -0.018)));",
    "                vec2 sz = vec2(0.022, 0.036) * (0.70 + 0.42 * eScale);",
    "                float dEm = sdDiamond(lp, sz);",
    "                float dEmSh = sdDiamond(lpSh, sz);",
    "                over(outCol, vec3(0.02, 0.02, 0.035), paperShadow(dEmSh, 0.026) * 0.28 * eScale);",
    "                vec3 eCol = (mod(fi, 2.0) < 0.5) ? cCore : cInner;",
    "                over(outCol, eCol, fillAA(dEm, aa) * clamp(eScale * 1.25, 0.0, 1.0));",
    "            }",
    "        }",
    "    }",
    "",
    "    gl_FragColor = clamp(outCol, 0.0, 1.0);",
    "}"
].join('\n');

function renderGlassOrbCutsceneCanvas2D(ctx, w, h, prog, flow) {
            ctx.save();
            ctx.clearRect(0, 0, w, h);
            const unit = 0.5 * Math.min(w, h);
            const cx = w * 0.5;
            const cy = h * 0.5 + 0.14 * unit;
            const orbR = 0.395 * unit;
            const engulf = Math.max(0, Math.min(1, (prog - 0.08) / 0.64));
            const endHold = Math.max(0, Math.min(1, (prog - 0.90) / 0.10));

            const stops = [
                { o: '#195298', m: '#309ada', i: '#cfc7b2', c: '#f4f1e7' },
                { o: '#8a3416', m: '#a03a17', i: '#c96a3a', c: '#f4f1e7' },
                { o: '#a03a17', m: '#c96a3a', i: '#d8b489', c: '#f4f1e7' },
                { o: '#7c2a12', m: '#a03a17', i: '#b0431d', c: '#f4f1e7' }
            ];
            const s = Math.max(0, Math.min(1, prog)) * (stops.length - 1);
            const idx = Math.min(stops.length - 2, Math.floor(s));
            const frac = s - idx;
            const lerpHex = (a, b, t) => {
                const pa = [parseInt(a.slice(1, 3), 16), parseInt(a.slice(3, 5), 16), parseInt(a.slice(5, 7), 16)];
                const pb = [parseInt(b.slice(1, 3), 16), parseInt(b.slice(3, 5), 16), parseInt(b.slice(5, 7), 16)];
                return `rgb(${Math.round(pa[0] + (pb[0] - pa[0]) * t)},${Math.round(pa[1] + (pb[1] - pa[1]) * t)},${Math.round(pa[2] + (pb[2] - pa[2]) * t)})`;
            };
            const cOut = lerpHex(stops[idx].o, stops[idx + 1].o, frac);
            const cMid = lerpHex(stops[idx].m, stops[idx + 1].m, frac);
            const cInn = lerpHex(stops[idx].i, stops[idx + 1].i, frac);
            const cCore = lerpHex(stops[idx].c, stops[idx + 1].c, frac);

            const drawFlameLayer = (scale, swayPhase, fill, shX, shY, shAlpha) => {
                if (engulf <= 0.01) return;
                const sway = Math.sin(flow * 2.2 + swayPhase) * orbR * 0.14 * (1 - 0.6 * endHold);
                const topY = cy - orbR * (0.95 + 1.48 * engulf) * scale;
                const baseY = cy + orbR * (1.28 * scale);
                const wSpread = orbR * 1.38 * scale * (0.45 + 0.55 * engulf);

                const path = () => {
                    ctx.beginPath();
                    ctx.moveTo(cx + sway, topY);
                    ctx.bezierCurveTo(cx + wSpread * 0.72, topY + orbR * 0.9, cx + wSpread, cy + orbR * 0.95, cx, baseY);
                    ctx.bezierCurveTo(cx - wSpread, cy + orbR * 0.95, cx - wSpread * 0.72, topY + orbR * 0.9, cx + sway, topY);
                    ctx.closePath();
                };
                ctx.save();
                ctx.translate(shX, shY);
                ctx.fillStyle = `rgba(10,12,20,${shAlpha})`;
                path();
                ctx.fill();
                ctx.restore();

                ctx.fillStyle = fill;
                path();
                ctx.fill();
            };

            drawFlameLayer(1.06, 0.0, cOut, orbR * 0.06, orbR * 0.08, 0.34);
            drawFlameLayer(0.90, 0.55, cMid, orbR * 0.04, orbR * 0.06, 0.30);
            drawFlameLayer(0.74, 1.15, cInn, orbR * 0.03, orbR * 0.04, 0.24);

            // Cut-paper glass orb shadow
            ctx.fillStyle = 'rgba(10,12,20,0.40)';
            ctx.beginPath();
            ctx.arc(cx + orbR * 0.065, cy + orbR * 0.09, orbR, 0, Math.PI * 2);
            ctx.fill();

            // Outer slate collar bevel
            ctx.fillStyle = '#1d2230';
            ctx.beginPath();
            ctx.arc(cx, cy, orbR, 0, Math.PI * 2);
            ctx.fill();

            // Smooth matte crystal interior
            const gR = orbR * 0.95;
            const grad = ctx.createLinearGradient(cx - gR * 0.6, cy - gR * 0.8, cx + gR * 0.6, cy + gR * 0.8);
            grad.addColorStop(0, '#2a354d');
            grad.addColorStop(0.65, '#0e131e');
            grad.addColorStop(1, cOut);
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.arc(cx, cy, gR, 0, Math.PI * 2);
            ctx.fill();

            // Crisp curved specular sticker arc + dot
            ctx.strokeStyle = 'rgba(255,249,240,0.88)';
            ctx.lineCap = 'round';
            ctx.lineWidth = Math.max(2, orbR * 0.088);
            ctx.beginPath();
            ctx.arc(cx, cy, orbR * 0.72, Math.PI * 1.14, Math.PI * 1.38);
            ctx.stroke();

            ctx.fillStyle = 'rgba(255,249,240,0.88)';
            ctx.beginPath();
            ctx.arc(cx + Math.cos(Math.PI * 1.07) * orbR * 0.72, cy + Math.sin(Math.PI * 1.07) * orbR * 0.72, orbR * 0.044, 0, Math.PI * 2);
            ctx.fill();

            // Subtle front ribbon wrap
            if (engulf > 0.14) {
                ctx.save();
                ctx.translate(cx, cy);
                ctx.rotate(0.42);
                ctx.strokeStyle = cCore;
                ctx.lineWidth = Math.max(2, orbR * 0.065 * engulf);
                ctx.beginPath();
                ctx.ellipse(0, 0, orbR * 1.16, orbR * 0.38, 0, 0.18, Math.PI - 0.18);
                ctx.stroke();
                ctx.restore();
            }

            ctx.restore();
        }

class WebGLGlassOrbFireCutscene {
            constructor(target, options = {}) {
                this._host = typeof target === 'string' ? document.querySelector(target) : target;
                if (!this._host) {
                    throw new Error('WebGLGlassOrbFireCutscene: target element not found.');
                }

                this._duration = Math.max(1200, Number(options.duration) || 7800);
                this._maxDpr = Math.max(1, Math.min(2, Number(options.maxDpr) || 1.75));
                this._autoPlay = options.autoPlay !== false;
                this._onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;
                this._onComplete = typeof options.onComplete === 'function' ? options.onComplete : null;

                // Mount canvas (or reuse directly if a canvas element was passed)
                this._ownsCanvas = this._host.tagName.toLowerCase() !== 'canvas';
                this._canvas = this._ownsCanvas ? this._createCanvas() : this._host;
                if (this._ownsCanvas) {
                    this._host.appendChild(this._canvas);
                }

                // Renderer state
                this._mode = 'none';
                this._gl = null;
                this._program = null;
                this._quadBuffer = null;
                this._uVp = null;
                this._uProgress = null;
                this._uFlow = null;
                this._ctx2d = null;
                this._glLost = false;
                this._destroyed = false;

                // Animation timeline state
                this._progress = 0;
                this._flow = 0;
                this._playing = false;
                this._completed = false;
                this._rafId = null;
                this._lastTs = 0;
                this._width = 1;
                this._height = 1;

                // Bound event handlers
                this._onResizeBound = () => this._resize();
                this._onVisibilityBound = () => this._handleVisibilityChange();
                this._onContextLostBound = (e) => {
                    e.preventDefault();
                    this._glLost = true;
                    this._activateCanvas2DFallback();
                    this._render();
                };
                this._onContextRestoredBound = () => {
                    this._glLost = false;
                    if (this._initWebGL()) {
                        this._resize();
                        this._render();
                    }
                };

                this._bindContextEvents(this._canvas);

                if (!this._initWebGL()) {
                    this._activateCanvas2DFallback();
                }

                // Responsive sizing via ResizeObserver + window fallback
                this._resizeObserver = null;
                if (typeof ResizeObserver !== 'undefined') {
                    try {
                        this._resizeObserver = new ResizeObserver(this._onResizeBound);
                        this._resizeObserver.observe(this._ownsCanvas ? this._host : this._canvas);
                    } catch (_) {
                        this._resizeObserver = null;
                    }
                }
                window.addEventListener('resize', this._onResizeBound, { passive: true });
                document.addEventListener('visibilitychange', this._onVisibilityBound);

                this._resize();
                this._render();

                if (this._autoPlay) {
                    this.play();
                }
            }

            _createCanvas() {
                const canvas = document.createElement('canvas');
                canvas.style.display = 'block';
                canvas.style.width = '100%';
                canvas.style.height = '100%';
                canvas.style.background = 'transparent';
                canvas.setAttribute('aria-hidden', 'true');
                return canvas;
            }

            _bindContextEvents(canvas) {
                if (!canvas) return;
                canvas.addEventListener('webglcontextlost', this._onContextLostBound, false);
                canvas.addEventListener('webglcontextrestored', this._onContextRestoredBound, false);
            }

            _unbindContextEvents(canvas) {
                if (!canvas) return;
                canvas.removeEventListener('webglcontextlost', this._onContextLostBound, false);
                canvas.removeEventListener('webglcontextrestored', this._onContextRestoredBound, false);
            }

            _smoothstep(edge0, edge1, x) {
                const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(edge1 - edge0, 0.0001)));
                return t * t * (3 - 2 * t);
            }

            _compileShader(gl, type, source) {
                const label = type === gl.VERTEX_SHADER ? 'VERTEX' : 'FRAGMENT';
                const shader = gl.createShader(type);
                if (!shader) {
                    throw new Error(`Shader alloc failed (${label}), contextLost=${gl.isContextLost()}, error=${gl.getError()}`);
                }
                gl.shaderSource(shader, source);
                gl.compileShader(shader);
                if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
                    const log = gl.getShaderInfoLog(shader) || 'empty log';
                    const err = gl.getError();
                    const lost = gl.isContextLost();
                    gl.deleteShader(shader);
                    throw new Error(`Shader compile error (${label}, contextLost=${lost}, glError=${err}): ${log}`);
                }
                return shader;
            }

            _releaseWebGL() {
                const gl = this._gl;
                if (gl) {
                    try {
                        if (this._quadBuffer) gl.deleteBuffer(this._quadBuffer);
                        if (this._program) gl.deleteProgram(this._program);
                    } catch (_) {
                        // Ignore cleanup errors on lost contexts
                    }
                }
                this._quadBuffer = null;
                this._program = null;
                this._uVp = null;
                this._uProgress = null;
                this._uFlow = null;
                this._gl = null;
            }

            _initWebGL() {
                this._releaseWebGL();

                const attrs = {
                    alpha: true,
                    antialias: false,
                    depth: false,
                    stencil: false,
                    premultipliedAlpha: true,
                    preserveDrawingBuffer: false,
                    powerPreference: 'default'
                };

                let gl = null;
                try {
                    gl = this._canvas.getContext('webgl', attrs) || this._canvas.getContext('experimental-webgl', attrs);
                } catch (_) {
                    gl = null;
                }
                if (!gl || (typeof gl.isContextLost === 'function' && gl.isContextLost())) {
                    return false;
                }

                let vertShader = null;
                let fragShader = null;
                let program = null;

                try {
                    vertShader = this._compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SOURCE);
                    fragShader = this._compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SOURCE);

                    program = gl.createProgram();
                    if (!program) {
                        throw new Error('Program allocation failed.');
                    }
                    gl.attachShader(program, vertShader);
                    gl.attachShader(program, fragShader);
                    gl.linkProgram(program);

                    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
                        throw new Error(`Program link error: ${gl.getProgramInfoLog(program) || 'empty log'}`);
                    }

                    gl.deleteShader(vertShader);
                    gl.deleteShader(fragShader);
                    vertShader = null;
                    fragShader = null;

                    const quadBuffer = gl.createBuffer();
                    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
                    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

                    const posLoc = gl.getAttribLocation(program, 'a_pos');
                    gl.useProgram(program);
                    gl.enableVertexAttribArray(posLoc);
                    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

                    gl.disable(gl.DEPTH_TEST);
                    gl.disable(gl.CULL_FACE);
                    gl.clearColor(0, 0, 0, 0);

                    this._gl = gl;
                    this._program = program;
                    this._quadBuffer = quadBuffer;
                    this._uVp = gl.getUniformLocation(program, 'u_vp');
                    this._uProgress = gl.getUniformLocation(program, 'u_progress');
                    this._uFlow = gl.getUniformLocation(program, 'u_flow');
                    this._ctx2d = null;
                    this._mode = 'webgl';
                    return true;
                } catch (err) {
                    if (vertShader) try { gl.deleteShader(vertShader); } catch (_) {}
                    if (fragShader) try { gl.deleteShader(fragShader); } catch (_) {}
                    if (program) try { gl.deleteProgram(program); } catch (_) {}
                    if (typeof console !== 'undefined' && console.warn) {
                        console.warn('WebGLGlassOrbFireCutscene falling back to Canvas 2D:', err);
                    }
                    this._gl = null;
                    return false;
                }
            }

            _activateCanvas2DFallback() {
                this._releaseWebGL();
                let ctx = null;
                try {
                    ctx = this._canvas.getContext('2d');
                } catch (_) {
                    ctx = null;
                }

                // Per HTML Canvas spec, a canvas that once held a WebGL context cannot return a 2D context.
                // Swap in a fresh canvas when owned so the fallback renders cleanly.
                if (!ctx && this._ownsCanvas && this._canvas.parentNode) {
                    const replacement = this._createCanvas();
                    this._unbindContextEvents(this._canvas);
                    this._canvas.parentNode.replaceChild(replacement, this._canvas);
                    this._canvas = replacement;
                    this._bindContextEvents(this._canvas);
                    try {
                        ctx = this._canvas.getContext('2d');
                    } catch (_) {
                        ctx = null;
                    }
                }

                this._ctx2d = ctx;
                this._mode = ctx ? '2d' : 'none';
                this._resize();
            }

            _resize() {
                if (this._destroyed) return;
                const container = this._ownsCanvas ? this._host : this._canvas;
                const rect = container.getBoundingClientRect();
                const dpr = Math.min(window.devicePixelRatio || 1, this._maxDpr);
                const w = Math.max(1, Math.round(rect.width * dpr));
                const h = Math.max(1, Math.round(rect.height * dpr));

                if (this._canvas.width !== w || this._canvas.height !== h) {
                    this._canvas.width = w;
                    this._canvas.height = h;
                }
                this._width = w;
                this._height = h;

                if (this._mode === 'webgl' && this._gl) {
                    this._gl.viewport(0, 0, w, h);
                }
                if (!this._playing) {
                    this._render();
                }
            }

            _handleVisibilityChange() {
                if (this._destroyed) return;
                if (document.hidden) {
                    this._stopLoop();
                } else if (this._playing && !this._completed) {
                    this._lastTs = performance.now();
                    this._startLoop();
                }
            }

            _startLoop() {
                if (this._rafId !== null || this._destroyed) return;
                this._lastTs = performance.now();
                const tick = (now) => {
                    if (this._destroyed || !this._playing) {
                        this._rafId = null;
                        return;
                    }

                    const dt = Math.min(0.05, Math.max(0, (now - this._lastTs) / 1000));
                    this._lastTs = now;

                    this._progress = Math.min(1, this._progress + (dt * 1000) / this._duration);

                    // Gently ramp flame velocity through peak engulfment, then coast to 0 at end
                    const swell = Math.sin(this._smoothstep(0.18, 0.86, this._progress) * Math.PI);
                    const coast = 1 - this._smoothstep(0.84, 1.0, this._progress);
                    const flowSpeed = (0.78 + 0.52 * swell) * coast;
                    this._flow += dt * flowSpeed;

                    this._render();

                    if (this._onProgress) {
                        try { this._onProgress(this._progress); } catch (_) {}
                    }

                    if (this._progress >= 1) {
                        this._progress = 1;
                        this._playing = false;
                        this._completed = true;
                        this._rafId = null;
                        this._render();
                        if (this._onComplete) {
                            try { this._onComplete(); } catch (_) {}
                        }
                        return;
                    }

                    this._rafId = requestAnimationFrame(tick);
                };
                this._rafId = requestAnimationFrame(tick);
            }

            _stopLoop() {
                if (this._rafId !== null) {
                    cancelAnimationFrame(this._rafId);
                    this._rafId = null;
                }
            }

            _render() {
                if (this._destroyed) return;
                if (this._mode === 'webgl' && this._gl && !this._glLost) {
                    const gl = this._gl;
                    gl.useProgram(this._program);
                    gl.clear(gl.COLOR_BUFFER_BIT);
                    if (this._uVp !== null) gl.uniform2f(this._uVp, this._width, this._height);
                    if (this._uProgress !== null) gl.uniform1f(this._uProgress, this._progress);
                    if (this._uFlow !== null) gl.uniform1f(this._uFlow, this._flow);
                    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
                } else if (this._mode === '2d' && this._ctx2d) {
                    renderGlassOrbCutsceneCanvas2D(this._ctx2d, this._width, this._height, this._progress, this._flow);
                }
            }

            play() {
                if (this._destroyed) return this;
                if (this._completed || this._progress >= 1) {
                    this._progress = 0;
                    this._flow = 0;
                    this._completed = false;
                }
                this._playing = true;
                if (!document.hidden) {
                    this._startLoop();
                }
                return this;
            }

            replay() {
                if (this._destroyed) return this;
                this._progress = 0;
                this._flow = 0;
                this._completed = false;
                this._playing = true;
                this._render();
                if (!document.hidden) {
                    this._startLoop();
                }
                return this;
            }

            pause() {
                this._playing = false;
                this._stopLoop();
                return this;
            }

            setProgress(value) {
                const p = Math.max(0, Math.min(1, Number(value) || 0));
                this._progress = p;
                this._flow = p * 7.8;
                this._completed = p >= 1;
                if (this._completed) {
                    this._playing = false;
                    this._stopLoop();
                }
                this._render();
                return this;
            }

            getProgress() {
                return this._progress;
            }

            isPlaying() {
                return this._playing;
            }

            isComplete() {
                return this._completed;
            }

            destroy() {
                if (this._destroyed) return;
                this._destroyed = true;
                this._playing = false;
                this._stopLoop();

                if (this._resizeObserver) {
                    try { this._resizeObserver.disconnect(); } catch (_) {}
                    this._resizeObserver = null;
                }
                window.removeEventListener('resize', this._onResizeBound);
                document.removeEventListener('visibilitychange', this._onVisibilityBound);
                this._unbindContextEvents(this._canvas);
                this._releaseWebGL();
                this._ctx2d = null;

                if (this._ownsCanvas && this._canvas && this._canvas.parentNode) {
                    this._canvas.parentNode.removeChild(this._canvas);
                }
            }
        }

if (typeof window !== "undefined") {
    window.WebGLGlassOrbFireCutscene = WebGLGlassOrbFireCutscene;
}

})();
