/* Groundwave — background wash — slow, non-interactive paper liquid
   Adapted from the studio cardstock module: retinted to the atlas palette
   (paper, ink, one signal accent) and wrapped as a browser-only IIFE.
   The module body below is the original, unchanged apart from colour. */

(function () {
/**
 * WebGLPaperLiquidPhysics — Pure GPU 2D Incompressible Navier-Stokes Liquid
 * Grain-free Studio Coral layered liquid physics with C² B-spline smoothing,
 * 3D height-gradient normals, directional shadows, wet Fresnel specular rims,
 * gentle autonomous currents, pointer/touch stirring, and universal fallbacks.
 *
 * Usage:
 *   const liquid = new WebGLPaperLiquidPhysics("#myBgContainer", {
 *       simResolution: 108,
 *       dyeResolution: 208,
 *       pressureIterations: 12,
 *       curl: 11.5,
 *       interactive: true,
 *       maxDpr: 1.5,
 *       autoPlay: true
 *   });
 *   liquid.pulseAt(0.5, 0.5, 1.0);
 *   liquid.pause();
 *   liquid.play();
 *   liquid.destroy();
 */

const BASE_VERT_SOURCE = [
    "attribute vec2 a_pos;",
    "varying vec2 v_uv;",
    "void main() {",
    "    v_uv = a_pos * 0.5 + 0.5;",
    "    gl_Position = vec4(a_pos, 0.0, 1.0);",
    "}"
].join('\n');

const CODEC_HEADER = [
    "#ifdef GL_FRAGMENT_PRECISION_HIGH",
    "precision highp float;",
    "#else",
    "precision mediump float;",
    "#endif",
    "",
    "varying vec2 v_uv;",
    "",
    "// Encoding ranges (exact fixed-point fallback uses 65534 steps so 0.0 maps exactly to 32767)",
    "const float VEL_SCALE  = 3.0;",
    "const float CURL_SCALE = 3.0;",
    "const float DIV_SCALE  = 3.0;",
    "const float PRES_SCALE = 6.0;",
    "const float DYE_SCALE  = 2.2;",
    "",
    "#ifdef PACKED_8BIT",
    "vec2 pack16(float v) {",
    "    float x = clamp(v * 0.5 + 0.5, 0.0, 1.0);",
    "    float q = floor(x * 65534.0 + 0.5);",
    "    float hi = floor(q / 256.0);",
    "    float lo = q - hi * 256.0;",
    "    return vec2(hi / 255.0, lo / 255.0);",
    "}",
    "float unpack16(vec2 rg) {",
    "    float hi = floor(rg.x * 255.0 + 0.5);",
    "    float lo = floor(rg.y * 255.0 + 0.5);",
    "    return ((hi * 256.0 + lo) / 65534.0) * 2.0 - 1.0;",
    "}",
    "vec4 encodeV2(vec2 v, float sc) {",
    "    return vec4(pack16(v.x / sc), pack16(v.y / sc));",
    "}",
    "vec4 encodeS(float s, float sc) {",
    "    return vec4(pack16(s / sc), 0.5, 0.5);",
    "}",
    "vec2 readV2Nearest(sampler2D tex, vec2 uv, vec2 tx, float sc) {",
    "    vec2 c = clamp(uv, tx * 0.5, 1.0 - tx * 0.5);",
    "    vec4 p = texture2D(tex, c);",
    "    return vec2(unpack16(p.rg), unpack16(p.ba)) * sc;",
    "}",
    "float readSNearest(sampler2D tex, vec2 uv, vec2 tx, float sc) {",
    "    vec2 c = clamp(uv, tx * 0.5, 1.0 - tx * 0.5);",
    "    return unpack16(texture2D(tex, c).rg) * sc;",
    "}",
    "vec2 readV2Linear(sampler2D tex, vec2 uv, vec2 tx, float sc) {",
    "    vec2 tc = uv / tx - 0.5;",
    "    vec2 f = fract(tc);",
    "    vec2 b = (floor(tc) + 0.5) * tx;",
    "    vec2 v00 = readV2Nearest(tex, b, tx, sc);",
    "    vec2 v10 = readV2Nearest(tex, b + vec2(tx.x, 0.0), tx, sc);",
    "    vec2 v01 = readV2Nearest(tex, b + vec2(0.0, tx.y), tx, sc);",
    "    vec2 v11 = readV2Nearest(tex, b + tx, tx, sc);",
    "    return mix(mix(v00, v10, f.x), mix(v01, v11, f.x), f.y);",
    "}",
    "#else",
    "vec4 encodeV2(vec2 v, float sc) {",
    "    return vec4(v, 0.0, 1.0);",
    "}",
    "vec4 encodeS(float s, float sc) {",
    "    return vec4(s, 0.0, 0.0, 1.0);",
    "}",
    "vec2 readV2Nearest(sampler2D tex, vec2 uv, vec2 tx, float sc) {",
    "    vec2 c = clamp(uv, tx * 0.5, 1.0 - tx * 0.5);",
    "    return texture2D(tex, c).xy;",
    "}",
    "float readSNearest(sampler2D tex, vec2 uv, vec2 tx, float sc) {",
    "    vec2 c = clamp(uv, tx * 0.5, 1.0 - tx * 0.5);",
    "    return texture2D(tex, c).x;",
    "}",
    "vec2 readV2Linear(sampler2D tex, vec2 uv, vec2 tx, float sc) {",
    "    vec2 c = clamp(uv, tx * 0.5, 1.0 - tx * 0.5);",
    "    return texture2D(tex, c).xy;",
    "}",
    "#endif"
].join('\n');

const CURL_FRAG_BODY = [
    "uniform sampler2D u_vel;",
    "uniform vec2 u_texel;",
    "",
    "void main() {",
    "    float vL = readV2Nearest(u_vel, v_uv - vec2(u_texel.x, 0.0), u_texel, VEL_SCALE).y;",
    "    float vR = readV2Nearest(u_vel, v_uv + vec2(u_texel.x, 0.0), u_texel, VEL_SCALE).y;",
    "    float vB = readV2Nearest(u_vel, v_uv - vec2(0.0, u_texel.y), u_texel, VEL_SCALE).x;",
    "    float vT = readV2Nearest(u_vel, v_uv + vec2(0.0, u_texel.y), u_texel, VEL_SCALE).x;",
    "    float curl = 0.5 * ((vR - vL) - (vT - vB));",
    "    gl_FragColor = encodeS(curl, CURL_SCALE);",
    "}"
].join('\n');

const VORTICITY_FRAG_BODY = [
    "uniform sampler2D u_vel;",
    "uniform sampler2D u_curl;",
    "uniform vec2 u_texel;",
    "uniform float u_curlStrength;",
    "uniform float u_dt;",
    "",
    "void main() {",
    "    float cL = abs(readSNearest(u_curl, v_uv - vec2(u_texel.x, 0.0), u_texel, CURL_SCALE));",
    "    float cR = abs(readSNearest(u_curl, v_uv + vec2(u_texel.x, 0.0), u_texel, CURL_SCALE));",
    "    float cB = abs(readSNearest(u_curl, v_uv - vec2(0.0, u_texel.y), u_texel, CURL_SCALE));",
    "    float cT = abs(readSNearest(u_curl, v_uv + vec2(0.0, u_texel.y), u_texel, CURL_SCALE));",
    "    float cC = readSNearest(u_curl, v_uv, u_texel, CURL_SCALE);",
    "",
    "    vec2 force = vec2(cT - cB, cL - cR);",
    "    float lenF = length(force) + 0.00015;",
    "    force = (force / lenF) * (u_curlStrength * cC);",
    "",
    "    vec2 v = readV2Nearest(u_vel, v_uv, u_texel, VEL_SCALE);",
    "    v += force * u_dt;",
    "    float spd = length(v);",
    "    if (spd > 2.35) v = v * (2.35 / spd);",
    "    gl_FragColor = encodeV2(v, VEL_SCALE);",
    "}"
].join('\n');

const SPLAT_FRAG_BODY = [
    "uniform sampler2D u_target;",
    "uniform vec2 u_texel;",
    "uniform float u_aspect;",
    "uniform vec2 u_point;",
    "uniform vec2 u_value;",
    "uniform float u_radius;",
    "uniform float u_scale;",
    "uniform float u_isDye;",
    "",
    "void main() {",
    "    vec2 d = v_uv - u_point;",
    "    d.x *= u_aspect;",
    "    float r2 = max(u_radius * u_radius, 0.00001);",
    "    float splat = exp(-dot(d, d) / r2);",
    "",
    "    vec2 cur = readV2Nearest(u_target, v_uv, u_texel, u_scale);",
    "    if (u_isDye > 0.5) {",
    "        // Soft asymptotic blend keeps overlapping molten colors rich & silky",
    "        cur = clamp(cur + u_value * splat, vec2(0.0), vec2(u_scale * 0.98));",
    "    } else {",
    "        cur += u_value * splat;",
    "        float spd = length(cur);",
    "        if (spd > 2.35) cur = cur * (2.35 / spd);",
    "    }",
    "    gl_FragColor = encodeV2(cur, u_scale);",
    "}"
].join('\n');

const ADVECT_FRAG_BODY = [
    "uniform sampler2D u_vel;",
    "uniform sampler2D u_src;",
    "uniform vec2 u_velTexel;",
    "uniform vec2 u_srcTexel;",
    "uniform float u_aspect;",
    "uniform float u_dt;",
    "uniform vec2 u_decay;",
    "uniform float u_scale;",
    "uniform float u_isDye;",
    "",
    "void main() {",
    "    vec2 v = readV2Linear(u_vel, v_uv, u_velTexel, VEL_SCALE);",
    "    vec2 uvBack = v_uv - vec2(v.x / max(u_aspect, 0.001), v.y) * u_dt;",
    "    vec2 val = readV2Linear(u_src, uvBack, u_srcTexel, u_scale);",
    "    val *= u_decay;",
    "",
    "    if (u_isDye > 0.5) {",
    "        // Soft border fade prevents stagnant pooling right against edges",
    "        float edgeX = smoothstep(0.0, 0.045, v_uv.x) * smoothstep(0.0, 0.045, 1.0 - v_uv.x);",
    "        float edgeY = smoothstep(0.0, 0.045, v_uv.y) * smoothstep(0.0, 0.045, 1.0 - v_uv.y);",
    "        val = max(vec2(0.0), val * mix(0.96, 1.0, edgeX * edgeY));",
    "    } else {",
    "        // Gentle cushion damping near boundaries so fluid curls cleanly back inward",
    "        float bx = smoothstep(0.0, 0.055, v_uv.x) * smoothstep(0.0, 0.055, 1.0 - v_uv.x);",
    "        float by = smoothstep(0.0, 0.055, v_uv.y) * smoothstep(0.0, 0.055, 1.0 - v_uv.y);",
    "        val *= mix(0.84, 1.0, bx * by);",
    "        // Very gentle ambient thermal drift stops fluid from ever freezing flat",
    "        float edgeMask = bx * by;",
    "        if (length(val) > 2.35) val = normalize(val) * 2.35;",
    "        val *= edgeMask;",
    "    }",
    "    gl_FragColor = encodeV2(val, u_scale);",
    "}"
].join('\n');

const DIVERGENCE_FRAG_BODY = [
    "uniform sampler2D u_vel;",
    "uniform vec2 u_texel;",
    "",
    "void main() {",
    "    vec2 vC = readV2Nearest(u_vel, v_uv, u_texel, VEL_SCALE);",
    "    vec2 uvL = v_uv - vec2(u_texel.x, 0.0);",
    "    vec2 uvR = v_uv + vec2(u_texel.x, 0.0);",
    "    vec2 uvB = v_uv - vec2(0.0, u_texel.y);",
    "    vec2 uvT = v_uv + vec2(0.0, u_texel.y);",
    "",
    "    float L = (uvL.x < 0.0) ? -vC.x : readV2Nearest(u_vel, uvL, u_texel, VEL_SCALE).x;",
    "    float R = (uvR.x > 1.0) ? -vC.x : readV2Nearest(u_vel, uvR, u_texel, VEL_SCALE).x;",
    "    float B = (uvB.y < 0.0) ? -vC.y : readV2Nearest(u_vel, uvB, u_texel, VEL_SCALE).y;",
    "    float T = (uvT.y > 1.0) ? -vC.y : readV2Nearest(u_vel, uvT, u_texel, VEL_SCALE).y;",
    "",
    "    float div = 0.5 * ((R - L) + (T - B));",
    "    gl_FragColor = encodeS(div, DIV_SCALE);",
    "}"
].join('\n');

const PRESSURE_FRAG_BODY = [
    "uniform sampler2D u_pres;",
    "uniform sampler2D u_div;",
    "uniform vec2 u_texel;",
    "",
    "void main() {",
    "    float pL = readSNearest(u_pres, v_uv - vec2(u_texel.x, 0.0), u_texel, PRES_SCALE);",
    "    float pR = readSNearest(u_pres, v_uv + vec2(u_texel.x, 0.0), u_texel, PRES_SCALE);",
    "    float pB = readSNearest(u_pres, v_uv - vec2(0.0, u_texel.y), u_texel, PRES_SCALE);",
    "    float pT = readSNearest(u_pres, v_uv + vec2(0.0, u_texel.y), u_texel, PRES_SCALE);",
    "    float d  = readSNearest(u_div, v_uv, u_texel, DIV_SCALE);",
    "    float p  = (pL + pR + pB + pT - d) * 0.25;",
    "    gl_FragColor = encodeS(p, PRES_SCALE);",
    "}"
].join('\n');

const GRAD_SUB_FRAG_BODY = [
    "uniform sampler2D u_pres;",
    "uniform sampler2D u_vel;",
    "uniform vec2 u_texel;",
    "",
    "void main() {",
    "    float pL = readSNearest(u_pres, v_uv - vec2(u_texel.x, 0.0), u_texel, PRES_SCALE);",
    "    float pR = readSNearest(u_pres, v_uv + vec2(u_texel.x, 0.0), u_texel, PRES_SCALE);",
    "    float pB = readSNearest(u_pres, v_uv - vec2(0.0, u_texel.y), u_texel, PRES_SCALE);",
    "    float pT = readSNearest(u_pres, v_uv + vec2(0.0, u_texel.y), u_texel, PRES_SCALE);",
    "    vec2 v = readV2Nearest(u_vel, v_uv, u_texel, VEL_SCALE);",
    "    v -= 0.5 * vec2(pR - pL, pT - pB);",
    "    gl_FragColor = encodeV2(v, VEL_SCALE);",
    "}"
].join('\n');

const DISPLAY_FRAG_BODY = [
    "uniform sampler2D u_dye;",
    "uniform sampler2D u_vel;",
    "uniform vec2 u_dyeSize;",
    "uniform vec2 u_dyeTexel;",
    "uniform vec2 u_velTexel;",
    "uniform vec2 u_vp;",
    "",
    "void blendOver(inout vec3 dst, vec3 src, float a) {",
    "    dst = mix(dst, src, clamp(a, 0.0, 1.0));",
    "}",
    "",
    "// 4-tap uniform cubic B-spline sampling (strictly positive weights = zero ringing)",
    "vec2 sampleDyeSmooth(vec2 uv) {",
    "#ifdef PACKED_8BIT",
    "    return readV2Linear(u_dye, uv, u_dyeTexel, DYE_SCALE);",
    "#else",
    "    vec2 tc = uv * u_dyeSize - 0.5;",
    "    vec2 f  = fract(tc);",
    "    vec2 f2 = f * f;",
    "    vec2 f3 = f2 * f;",
    "    vec2 omf = 1.0 - f;",
    "    float inv6 = 1.0 / 6.0;",
    "",
    "    vec2 w0 = (omf * omf * omf) * inv6;",
    "    vec2 w1 = (3.0 * f3 - 6.0 * f2 + 4.0) * inv6;",
    "    vec2 w2 = (-3.0 * f3 + 3.0 * f2 + 3.0 * f + 1.0) * inv6;",
    "    vec2 w3 = f3 * inv6;",
    "",
    "    vec2 s0 = w0 + w1;",
    "    vec2 s1 = w2 + w3;",
    "    vec2 f0 = w1 / max(s0, vec2(0.0001));",
    "    vec2 f1 = w3 / max(s1, vec2(0.0001));",
    "",
    "    vec2 base = tc - f;",
    "    vec2 t0 = clamp((base - 0.5 + f0) * u_dyeTexel, u_dyeTexel * 0.5, 1.0 - u_dyeTexel * 0.5);",
    "    vec2 t1 = clamp((base + 1.5 + f1) * u_dyeTexel, u_dyeTexel * 0.5, 1.0 - u_dyeTexel * 0.5);",
    "",
    "    vec2 d00 = texture2D(u_dye, vec2(t0.x, t0.y)).xy;",
    "    vec2 d10 = texture2D(u_dye, vec2(t1.x, t0.y)).xy;",
    "    vec2 d01 = texture2D(u_dye, vec2(t0.x, t1.y)).xy;",
    "    vec2 d11 = texture2D(u_dye, vec2(t1.x, t1.y)).xy;",
    "    return (d00 * s0.x + d10 * s1.x) * s0.y + (d01 * s0.x + d11 * s1.x) * s1.y;",
    "#endif",
    "}",
    "",
    "// Tone-map raw advected concentrations into silky asymptotic liquid thickness",
    "vec2 toThickness(vec2 raw) {",
    "    vec2 r = max(raw, vec2(0.0));",
    "    return vec2(1.0 - exp(-r.x * 1.55), 1.0 - exp(-r.y * 2.05));",
    "}",
    "",
    "// Soft physical meniscus dome elevation across strata",
    "float evalHeight(vec2 mc) {",
    "    float lip = smoothstep(0.04, 0.22, mc.x);",
    "    float rib = max(mc.y * 0.92, (mc.x - 0.50) * 1.25);",
    "    return lip * 0.26 + mc.x * 0.62 + clamp(rib, 0.0, 1.0) * 0.34;",
    "}",
    "",
    "void main() {",
    "    vec2 vpSafe = max(u_vp, vec2(1.0));",
    "    float aspect = vpSafe.x / vpSafe.y;",
    "    vec2 uv = v_uv;",
    "",
    "    // Sample silky smoothed liquid fields and surrounding stencil for true normals",
    "    vec2 e = u_dyeTexel * 1.45;",
    "    vec2 dC = toThickness(sampleDyeSmooth(uv));",
    "    vec2 dL = toThickness(sampleDyeSmooth(uv - vec2(e.x, 0.0)));",
    "    vec2 dR = toThickness(sampleDyeSmooth(uv + vec2(e.x, 0.0)));",
    "    vec2 dB = toThickness(sampleDyeSmooth(uv - vec2(0.0, e.y)));",
    "    vec2 dT = toThickness(sampleDyeSmooth(uv + vec2(0.0, e.y)));",
    "",
    "    // Aspect-corrected velocity for subtle dark-oil backdrop sheen",
    "    vec2 vel = readV2Linear(u_vel, uv, u_velTexel, VEL_SCALE);",
    "    float velMag = length(vel);",
    "",
    "    float m = dC.x; // Primary liquid body mass [0..1)",
    "    float c = dC.y; // Inner warm marigold/cream energy core [0..1)",
    "    float rib = clamp(max(c * 0.94, (m - 0.52) * 1.18), 0.0, 1.0);",
    "",
    "    // True 3D liquid surface normal from finite-difference height slopes",
    "    float hL = evalHeight(dL);",
    "    float hR = evalHeight(dR);",
    "    float hB = evalHeight(dB);",
    "    float hT = evalHeight(dT);",
    "    float gradM = length(vec2(dR.x - dL.x, dT.x - dB.x));",
    "    float gradR = length(vec2(",
    "        max(dR.y * 0.94, (dR.x - 0.52) * 1.18) - max(dL.y * 0.94, (dL.x - 0.52) * 1.18),",
    "        max(dT.y * 0.94, (dT.x - 0.52) * 1.18) - max(dB.y * 0.94, (dB.x - 0.52) * 1.18)",
    "    ));",
    "    vec3 N = normalize(vec3((hL - hR) * 4.4, (hB - hT) * 4.4, 0.36));",
    "",
    "    // Studio Coral flat-cut matte/lacquer palette (exact continuity, zero grain)",
    "    vec3 cObsidian  = vec3(0.878, 0.855, 0.790);",
    "    vec3 cSlateLit  = vec3(0.945, 0.930, 0.892);",
    "    vec3 cWine      = vec3(0.420, 0.140, 0.060);",
    "    vec3 cCoralDeep = vec3(0.545, 0.190, 0.075);",
    "    vec3 cCoralFace = vec3(0.690, 0.263, 0.114);",
    "    vec3 cCoralLit  = vec3(0.760, 0.310, 0.140);",
    "    vec3 cTangerine = vec3(0.788, 0.396, 0.180);",
    "    vec3 cMarigold  = vec3(0.847, 0.706, 0.537);",
    "    vec3 cCream     = vec3(0.984, 0.976, 0.955);",
    "",
    "    // 1. Quiet dark obsidian liquid bed reacting subtly to ambient velocity",
    "    vec2 centered = (uv - 0.5) * vec2(aspect * 0.72, 1.0);",
    "    vec3 col = mix(cSlateLit, cObsidian, smoothstep(0.05, 0.95, length(centered)));",
    "    float bedSheen = smoothstep(0.04, 0.55, velMag) * 0.045;",
    "    col += vec3(0.18, 0.21, 0.34) * bedSheen;",
    "",
    "    // Soft warm ambient bounce halo cast across the obsidian oil under molten ribbons",
    "    float dWide = toThickness(sampleDyeSmooth(uv + vec2(-0.008, 0.011))).x;",
    "    col += vec3(0.17, 0.042, 0.040) * smoothstep(0.01, 0.45, dWide) * (1.0 - smoothstep(0.06, 0.22, m)) * 0.62;",
    "",
    "    // Directional drop shadow cast down-right onto the dark obsidian bed",
    "    vec2 shUv1 = uv + vec2(-0.012 / max(aspect, 0.6), 0.015);",
    "    vec2 shUv2 = uv + vec2(-0.006 / max(aspect, 0.6), 0.0075);",
    "    float shBed = smoothstep(0.08, 0.24, toThickness(sampleDyeSmooth(shUv1)).x);",
    "    blendOver(col, vec3(0.012, 0.014, 0.024), shBed * 0.54);",
    "",
    "    // 2. Silky layered liquid contours with gradient-normalized anti-aliasing",
    "    float aaM = clamp(gradM * 0.52 + 0.014, 0.012, 0.062);",
    "    float aaR = clamp(gradR * 0.50 + 0.016, 0.014, 0.068);",
    "",
    "    // Layer A: Deep Wine / Velvet Plum outer liquid shelf",
    "    float mWine = smoothstep(0.08 - aaM, 0.08 + aaM, m);",
    "    vec3 wineCol = mix(cWine * 0.88, cWine * 1.12, smoothstep(0.08, 0.26, m));",
    "    blendOver(col, wineCol, mWine);",
    "",
    "    // Soft inner drop shadow from coral layer onto wine shelf",
    "    float shCoral = smoothstep(0.22, 0.34, toThickness(sampleDyeSmooth(shUv2)).x) * mWine;",
    "    blendOver(col, vec3(0.20, 0.032, 0.045), shCoral * 0.38);",
    "",
    "    // Layer B: Deep Crimson Coral",
    "    float mDeep = smoothstep(0.23 - aaM, 0.23 + aaM, m);",
    "    blendOver(col, cCoralDeep, mDeep);",
    "",
    "    // Layer C: Hero Studio Coral main liquid sheet",
    "    float mHero = smoothstep(0.39 - aaM, 0.39 + aaM, m);",
    "    vec3 heroCol = mix(cCoralFace, cCoralLit, smoothstep(0.39, 0.72, m));",
    "    blendOver(col, heroCol, mHero);",
    "",
    "    // Subtle step shadow beneath the hot inner tangerine/marigold ribbon",
    "    vec2 shD = toThickness(sampleDyeSmooth(shUv2));",
    "    float shRib = clamp(max(shD.y * 0.94, (shD.x - 0.52) * 1.18), 0.0, 1.0);",
    "    blendOver(col, cCoralDeep * 0.78, smoothstep(0.26, 0.36, shRib) * mDeep * 0.34);",
    "",
    "    // Layer D: Molten Tangerine ribbons swirling inside the flow core",
    "    float mTang = smoothstep(0.26 - aaR, 0.26 + aaR, rib) * mWine;",
    "    blendOver(col, cTangerine, mTang);",
    "",
    "    // Layer E: Luminous Marigold crown pooling at vortex hearts",
    "    float mGold = smoothstep(0.50 - aaR, 0.50 + aaR, rib) * mDeep;",
    "    blendOver(col, cMarigold, mGold);",
    "",
    "    // Layer F: Whisper-thin Warm Cream silk filament along crest cores",
    "    float mCreamCore = smoothstep(0.76 - aaR * 0.9, 0.76 + aaR * 0.9, rib) * mHero;",
    "    blendOver(col, cCream, mCreamCore * 0.92);",
    "",
    "    // 3. True 3D Wet Liquid Lighting (Blinn-Phong + Crisp Specular Glints + Fresnel)",
    "    vec3 L1 = normalize(vec3(-0.46, 0.62, 0.63));",
    "    vec3 L2 = normalize(vec3(0.68, -0.34, 0.65));",
    "    vec3 V  = vec3(0.0, 0.0, 1.0);",
    "    vec3 H1 = normalize(L1 + V);",
    "    vec3 H2 = normalize(L2 + V);",
    "",
    "    float diff = clamp(dot(N, L1) * 0.5 + 0.5, 0.0, 1.0);",
    "    float ndh1 = max(dot(N, H1), 0.0);",
    "    float ndh2 = max(dot(N, H2), 0.0);",
    "    float fres = pow(max(1.0 - max(N.z, 0.0), 0.0001), 2.8);",
    "",
    "    // Gentle volumetric roll shading across the coral liquid body",
    "    float liquidMask = smoothstep(0.05, 0.20, m);",
    "    col *= mix(1.0, 0.90 + 0.17 * diff, liquidMask);",
    "",
    "    // Warm satin lobe sheen + crisp Studio Coral wet specular ribbons",
    "    float satinSheen = pow(max(ndh1, 0.0001), 16.0) * 0.11 * liquidMask;",
    "    float crispGlint = smoothstep(0.915, 0.972, ndh1) * 0.54 * mWine;",
    "    float coolRim    = smoothstep(0.920, 0.985, ndh2) * 0.20 * mWine;",
    "    col += cCream * (satinSheen + crispGlint);",
    "    col += mix(cCoralLit, cCream, 0.55) * (fres * 0.28 * mWine + coolRim);",
    "",
    "    // 4. Delicate resting vignette so foreground UI always stays crisp & calm",
    "    vec2 vn = uv - 0.5;",
    "    float vig = 1.0 - smoothstep(0.30, 0.86, length(vn * vec2(1.02, 1.12)));",
    "    col *= mix(0.70, 1.0, vig);",
    "",
    "    gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);",
    "}"
].join('\n');

function renderLiquidFallback2D(ctx, w, h, time) {
            ctx.save();
            const bg = ctx.createRadialGradient(w * 0.5, h * 0.5, 0, w * 0.5, h * 0.5, Math.max(w, h) * 0.72);
            bg.addColorStop(0, '#1c1a16');
            bg.addColorStop(1, '#1a1814');
            ctx.fillStyle = bg;
            ctx.fillRect(0, 0, w, h);

            const drawWave = (yBase, amp, freq, phase, color, glowRim) => {
                ctx.beginPath();
                const steps = 48;
                ctx.moveTo(0, h);
                for (let i = 0; i <= steps; i++) {
                    const u = i / steps;
                    const x = u * w;
                    const y = h * (yBase
                        + amp * Math.sin(u * freq + phase)
                        + amp * 0.45 * Math.cos(u * freq * 1.9 - phase * 1.3));
                    ctx.lineTo(x, y);
                }
                ctx.lineTo(w, h);
                ctx.closePath();
                ctx.fillStyle = color;
                ctx.fill();

                if (glowRim) {
                    ctx.strokeStyle = glowRim;
                    ctx.lineWidth = Math.max(1.5, h * 0.004);
                    ctx.beginPath();
                    for (let i = 0; i <= steps; i++) {
                        const u = i / steps;
                        const x = u * w;
                        const y = h * (yBase
                            + amp * Math.sin(u * freq + phase)
                            + amp * 0.45 * Math.cos(u * freq * 1.9 - phase * 1.3));
                        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
                    }
                    ctx.stroke();
                }
            };

            drawWave(0.42, 0.075, 5.2, time * 0.42, '#6b2310', 'rgba(239,72,59,0.22)');
            drawWave(0.51, 0.068, 6.1, -time * 0.54 + 1.2, '#7c2a12', 'rgba(244,130,42,0.28)');
            drawWave(0.60, 0.056, 7.0, time * 0.65 + 2.4, '#ef483b', 'rgba(249,182,46,0.45)');
            drawWave(0.71, 0.044, 7.8, -time * 0.72 + 0.7, '#c96a3a', 'rgba(255,243,226,0.55)');
            drawWave(0.83, 0.032, 8.8, time * 0.8 + 3.1, '#d8b489', 'rgba(255,243,226,0.75)');
            ctx.restore();
        }

class WebGLPaperLiquidPhysics {
            constructor(target, options = {}) {
                this._host = typeof target === 'string' ? document.querySelector(target) : target;
                if (!this._host) {
                    throw new Error('WebGLPaperLiquidPhysics: target element not found.');
                }

                // Tuned for ultra-smooth 60 FPS on desktop & mobile phones
                this._simRes = Math.max(64, Math.min(180, Number(options.simResolution) || 108));
                this._dyeRes = Math.max(128, Math.min(320, Number(options.dyeResolution) || 208));
                this._pressureIters = Math.max(6, Math.min(24, Number(options.pressureIterations) || 12));
                this._curlStrength = Number.isFinite(options.curl) ? Number(options.curl) : 11.5;
                this._velDiss = Number.isFinite(options.velocityDissipation) ? Number(options.velocityDissipation) : 0.42;
                this._massDiss = Number.isFinite(options.massDissipation) ? Number(options.massDissipation) : 0.16;
                this._coreDiss = Number.isFinite(options.coreDissipation) ? Number(options.coreDissipation) : 0.36;
                this._maxDpr = Math.max(1, Math.min(2, Number(options.maxDpr) || 1.5));
                this._interactive = options.interactive !== false;
                this._autoPlay = options.autoPlay !== false;

                this._ownsCanvas = this._host.tagName.toLowerCase() !== 'canvas';
                this._canvas = this._ownsCanvas ? this._createCanvas() : this._host;
                if (this._ownsCanvas) {
                    this._host.appendChild(this._canvas);
                }

                this._mode = 'none';
                this._gl = null;
                this._isWebGL2 = false;
                this._usePacked8 = false;
                this._texConfig = null;
                this._programs = {};
                this._quadBuffer = null;
                this._fbos = {
                    vel: null,
                    dye: null,
                    pres: null,
                    curl: null,
                    div: null
                };
                this._simW = 192;
                this._simH = 108;
                this._dyeW = 370;
                this._dyeH = 208;
                this._aspect = 16 / 9;
                this._width = 1;
                this._height = 1;

                this._ctx2d = null;
                this._glLost = false;
                this._destroyed = false;
                this._playing = false;
                this._rafId = null;
                this._lastTs = 0;
                this._simTime = 0;

                // Pointer interaction state
                this._pointerActive = false;
                this._pointerX = 0.5;
                this._pointerY = 0.5;
                this._pointerDX = 0;
                this._pointerDY = 0;
                this._pendingDrops = [];
                this._nextPulseAt = 4.2;

                // Bound listeners
                this._onResizeBound = () => this._resize();
                this._onVisibilityBound = () => this._handleVisibilityChange();
                this._onPointerMoveBound = (e) => this._handlePointerMove(e);
                this._onPointerDownBound = (e) => this._handlePointerDown(e);
                this._onPointerUpBound = () => { this._pointerActive = false; };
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
                        this._prewarm();
                        this._render();
                    }
                };

                this._bindContextEvents(this._canvas);

                if (!this._initWebGL()) {
                    this._activateCanvas2DFallback();
                }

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
                if (this._interactive) {
                    window.addEventListener('pointermove', this._onPointerMoveBound, { passive: true });
                    window.addEventListener('pointerdown', this._onPointerDownBound, { passive: true });
                    window.addEventListener('pointerup', this._onPointerUpBound, { passive: true });
                    window.addEventListener('pointercancel', this._onPointerUpBound, { passive: true });
                }

                this._resize();
                if (this._mode === 'webgl') {
                    this._prewarm();
                }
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

            _toCanvasUV(clientX, clientY) {
                const rect = this._canvas.getBoundingClientRect();
                const u = (clientX - rect.left) / Math.max(1, rect.width);
                const v = 1.0 - (clientY - rect.top) / Math.max(1, rect.height);
                return { u, v };
            }

            _handlePointerMove(e) {
                if (this._destroyed) return;
                const { u, v } = this._toCanvasUV(e.clientX, e.clientY);
                if (u < 0 || u > 1 || v < 0 || v > 1) return;

                if (!this._pointerActive) {
                    this._pointerX = u;
                    this._pointerY = v;
                    this._pointerActive = true;
                    return;
                }
                const dx = u - this._pointerX;
                const dy = v - this._pointerY;
                this._pointerX = u;
                this._pointerY = v;
                this._pointerDX += dx;
                this._pointerDY += dy;
            }

            _handlePointerDown(e) {
                if (this._destroyed) return;
                // Ignore clicks on header buttons / UI controls
                if (e.target && typeof e.target.closest === 'function' && e.target.closest('button, a, header')) {
                    return;
                }
                const { u, v } = this._toCanvasUV(e.clientX, e.clientY);
                if (u >= 0 && u <= 1 && v >= 0 && v <= 1) {
                    this._pointerX = u;
                    this._pointerY = v;
                    this._pointerActive = true;
                    this.pulseAt(u, v, 1.0);
                }
            }

            _compileShader(gl, type, source, name) {
                const shader = gl.createShader(type);
                if (!shader) {
                    throw new Error(`Shader alloc failed (${name}), contextLost=${gl.isContextLost()}, err=${gl.getError()}`);
                }
                gl.shaderSource(shader, source);
                gl.compileShader(shader);
                if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
                    const log = gl.getShaderInfoLog(shader) || 'empty log';
                    gl.deleteShader(shader);
                    throw new Error(`Shader compile error (${name}): ${log}`);
                }
                return shader;
            }

            _buildProgram(gl, fragBody, name, packed8) {
                const defineLine = packed8 ? '#define PACKED_8BIT 1\n' : '';
                const fragSrc = defineLine + CODEC_HEADER + '\n' + fragBody;
                const vs = this._compileShader(gl, gl.VERTEX_SHADER, BASE_VERT_SOURCE, name + '_VERT');
                const fs = this._compileShader(gl, gl.FRAGMENT_SHADER, fragSrc, name + '_FRAG');
                const program = gl.createProgram();
                if (!program) {
                    gl.deleteShader(vs);
                    gl.deleteShader(fs);
                    throw new Error(`Program alloc failed (${name})`);
                }
                gl.attachShader(program, vs);
                gl.attachShader(program, fs);
                gl.bindAttribLocation(program, 0, 'a_pos');
                gl.linkProgram(program);
                gl.deleteShader(vs);
                gl.deleteShader(fs);

                if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
                    const log = gl.getProgramInfoLog(program) || 'empty log';
                    gl.deleteProgram(program);
                    throw new Error(`Program link error (${name}): ${log}`);
                }

                // Cache uniform locations once at compile time for zero per-frame lookups
                const uniforms = {};
                const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
                for (let i = 0; i < count; i++) {
                    const info = gl.getActiveUniform(program, i);
                    if (info) {
                        uniforms[info.name] = gl.getUniformLocation(program, info.name);
                    }
                }
                return { program, uniforms };
            }

            _testRenderable(gl, internalFormat, format, type, filtering) {
                const tex = gl.createTexture();
                const fbo = gl.createFramebuffer();
                if (!tex || !fbo) {
                    if (tex) gl.deleteTexture(tex);
                    if (fbo) gl.deleteFramebuffer(fbo);
                    return false;
                }
                gl.bindTexture(gl.TEXTURE_2D, tex);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filtering);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filtering);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

                let ok = false;
                try {
                    gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, 4, 4, 0, format, type, null);
                    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
                    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
                    ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
                } catch (_) {
                    ok = false;
                }
                gl.bindFramebuffer(gl.FRAMEBUFFER, null);
                gl.deleteFramebuffer(fbo);
                gl.deleteTexture(tex);
                return ok;
            }

            _detectTexConfig(gl, isWebGL2) {
                if (isWebGL2) {
                    const hasFloatBuf = gl.getExtension('EXT_color_buffer_float');
                    const hasHalfBuf = gl.getExtension('EXT_color_buffer_half_float');
                    if (hasFloatBuf || hasHalfBuf) {
                        if (this._testRenderable(gl, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, gl.LINEAR)) {
                            return {
                                internalFormat: gl.RGBA16F,
                                format: gl.RGBA,
                                type: gl.HALF_FLOAT,
                                filter: gl.LINEAR,
                                packed8: false
                            };
                        }
                    }
                } else {
                    const halfExt = gl.getExtension('OES_texture_half_float');
                    const halfLin = gl.getExtension('OES_texture_half_float_linear');
                    if (halfExt && halfLin) {
                        if (this._testRenderable(gl, gl.RGBA, gl.RGBA, halfExt.HALF_FLOAT_OES, gl.LINEAR)) {
                            return {
                                internalFormat: gl.RGBA,
                                format: gl.RGBA,
                                type: halfExt.HALF_FLOAT_OES,
                                filter: gl.LINEAR,
                                packed8: false
                            };
                        }
                    }
                    const floatExt = gl.getExtension('OES_texture_float');
                    const floatLin = gl.getExtension('OES_texture_float_linear');
                    if (floatExt && floatLin) {
                        if (this._testRenderable(gl, gl.RGBA, gl.RGBA, gl.FLOAT, gl.LINEAR)) {
                            return {
                                internalFormat: gl.RGBA,
                                format: gl.RGBA,
                                type: gl.FLOAT,
                                filter: gl.LINEAR,
                                packed8: false
                            };
                        }
                    }
                }

                // Universal guaranteed fallback: exact 16-bit fixed-point packed into RGBA8
                const hiPrec = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT);
                if (hiPrec && hiPrec.precision >= 23 &&
                    this._testRenderable(gl, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST)) {
                    return {
                        internalFormat: gl.RGBA,
                        format: gl.RGBA,
                        type: gl.UNSIGNED_BYTE,
                        filter: gl.NEAREST,
                        packed8: true
                    };
                }
                return null;
            }

            _createFBO(w, h) {
                const gl = this._gl;
                const cfg = this._texConfig;
                const tex = gl.createTexture();
                gl.bindTexture(gl.TEXTURE_2D, tex);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, cfg.filter);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, cfg.filter);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
                gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
                gl.texImage2D(gl.TEXTURE_2D, 0, cfg.internalFormat, w, h, 0, cfg.format, cfg.type, null);

                const fbo = gl.createFramebuffer();
                gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
                gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);

                // Initialize cleanly to physical neutral zero (0.5, 0.5 for packed16 signed zero!)
                gl.viewport(0, 0, w, h);
                if (cfg.packed8) {
                    gl.clearColor(127 / 255, 1.0, 127 / 255, 1.0);
                } else {
                    gl.clearColor(0, 0, 0, 0);
                }
                gl.clear(gl.COLOR_BUFFER_BIT);
                gl.bindFramebuffer(gl.FRAMEBUFFER, null);

                return { fbo, tex, w, h, tx: 1 / w, ty: 1 / h };
            }

            _createDoubleFBO(w, h) {
                const a = this._createFBO(w, h);
                const b = this._createFBO(w, h);
                return {
                    read: a,
                    write: b,
                    w,
                    h,
                    tx: 1 / w,
                    ty: 1 / h,
                    swap() {
                        const t = this.read;
                        this.read = this.write;
                        this.write = t;
                    }
                };
            }

            _destroyFBO(obj) {
                const gl = this._gl;
                if (!gl || !obj) return;
                if (obj.read && obj.write) {
                    this._destroyFBO(obj.read);
                    this._destroyFBO(obj.write);
                    return;
                }
                try {
                    if (obj.fbo) gl.deleteFramebuffer(obj.fbo);
                    if (obj.tex) gl.deleteTexture(obj.tex);
                } catch (_) {}
            }

            _releaseSimBuffers() {
                this._destroyFBO(this._fbos.vel);
                this._destroyFBO(this._fbos.dye);
                this._destroyFBO(this._fbos.pres);
                this._destroyFBO(this._fbos.curl);
                this._destroyFBO(this._fbos.div);
                this._fbos = { vel: null, dye: null, pres: null, curl: null, div: null };
            }

            _releaseWebGL() {
                const gl = this._gl;
                if (gl) {
                    this._releaseSimBuffers();
                    Object.keys(this._programs).forEach((k) => {
                        try { gl.deleteProgram(this._programs[k].program); } catch (_) {}
                    });
                    if (this._quadBuffer) {
                        try { gl.deleteBuffer(this._quadBuffer); } catch (_) {}
                    }
                }
                this._programs = {};
                this._quadBuffer = null;
                this._gl = null;
                this._texConfig = null;
            }

            _initWebGL() {
                this._releaseWebGL();
                const attrs = {
                    alpha: false,
                    antialias: false,
                    depth: false,
                    stencil: false,
                    preserveDrawingBuffer: false,
                    powerPreference: 'default'
                };

                let gl = null;
                let isWebGL2 = false;
                try {
                    gl = this._canvas.getContext('webgl2', attrs);
                    if (gl) {
                        isWebGL2 = true;
                    } else {
                        gl = this._canvas.getContext('webgl', attrs) || this._canvas.getContext('experimental-webgl', attrs);
                    }
                } catch (_) {
                    gl = null;
                }

                if (!gl || (typeof gl.isContextLost === 'function' && gl.isContextLost())) {
                    return false;
                }

                const cfg = this._detectTexConfig(gl, isWebGL2);
                if (!cfg) {
                    return false;
                }

                try {
                    this._gl = gl;
                    this._isWebGL2 = isWebGL2;
                    this._texConfig = cfg;
                    this._usePacked8 = cfg.packed8;

                    this._programs = {
                        curl: this._buildProgram(gl, CURL_FRAG_BODY, 'CURL', cfg.packed8),
                        vorticity: this._buildProgram(gl, VORTICITY_FRAG_BODY, 'VORT', cfg.packed8),
                        splat: this._buildProgram(gl, SPLAT_FRAG_BODY, 'SPLAT', cfg.packed8),
                        advect: this._buildProgram(gl, ADVECT_FRAG_BODY, 'ADV', cfg.packed8),
                        div: this._buildProgram(gl, DIVERGENCE_FRAG_BODY, 'DIV', cfg.packed8),
                        pres: this._buildProgram(gl, PRESSURE_FRAG_BODY, 'PRES', cfg.packed8),
                        gradSub: this._buildProgram(gl, GRAD_SUB_FRAG_BODY, 'GRAD', cfg.packed8),
                        display: this._buildProgram(gl, DISPLAY_FRAG_BODY, 'DISP', cfg.packed8)
                    };

                    const quadBuffer = gl.createBuffer();
                    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
                    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
                    gl.enableVertexAttribArray(0);
                    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
                    this._quadBuffer = quadBuffer;

                    gl.disable(gl.DEPTH_TEST);
                    gl.disable(gl.CULL_FACE);
                    gl.disable(gl.BLEND);

                    this._ctx2d = null;
                    this._mode = 'webgl';
                    return true;
                } catch (err) {
                    if (typeof console !== 'undefined' && console.warn) {
                        console.warn('WebGLPaperLiquidPhysics falling back to Canvas 2D:', err);
                    }
                    this._releaseWebGL();
                    return false;
                }
            }

            _initSimBuffers() {
                if (this._mode !== 'webgl' || !this._gl) return;
                this._releaseSimBuffers();

                const aspect = Math.max(0.42, Math.min(2.8, this._aspect));
                const shortSim = this._simRes;
                const shortDye = this._dyeRes;

                if (aspect >= 1) {
                    this._simH = shortSim;
                    this._simW = Math.round(shortSim * aspect);
                    this._dyeH = shortDye;
                    this._dyeW = Math.round(shortDye * aspect);
                } else {
                    this._simW = shortSim;
                    this._simH = Math.round(shortSim / aspect);
                    this._dyeW = shortDye;
                    this._dyeH = Math.round(shortDye / aspect);
                }

                this._fbos.vel  = this._createDoubleFBO(this._simW, this._simH);
                this._fbos.pres = this._createDoubleFBO(this._simW, this._simH);
                this._fbos.curl = this._createFBO(this._simW, this._simH);
                this._fbos.div  = this._createFBO(this._simW, this._simH);
                this._fbos.dye  = this._createDoubleFBO(this._dyeW, this._dyeH);
            }

            _activateCanvas2DFallback() {
                this._releaseWebGL();
                let ctx = null;
                try {
                    ctx = this._canvas.getContext('2d');
                } catch (_) {
                    ctx = null;
                }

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
                const newAspect = w / Math.max(1, h);
                const aspectChanged = Math.abs(newAspect - this._aspect) > 0.08;

                if (this._canvas.width !== w || this._canvas.height !== h) {
                    this._canvas.width = w;
                    this._canvas.height = h;
                }
                this._width = w;
                this._height = h;
                this._aspect = newAspect;

                if (this._mode === 'webgl' && this._gl) {
                    if (!this._fbos.vel || aspectChanged) {
                        this._initSimBuffers();
                        this._prewarm();
                    }
                }
                this._render();
            }

            _bindTex(unit, tex) {
                const gl = this._gl;
                gl.activeTexture(gl.TEXTURE0 + unit);
                gl.bindTexture(gl.TEXTURE_2D, tex);
                return unit;
            }

            _blit(targetFbo) {
                const gl = this._gl;
                if (targetFbo) {
                    gl.bindFramebuffer(gl.FRAMEBUFFER, targetFbo.fbo);
                    gl.viewport(0, 0, targetFbo.w, targetFbo.h);
                } else {
                    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
                    gl.viewport(0, 0, this._width, this._height);
                }
                gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
            }

            _splat(doubleFbo, x, y, vx, vy, radius, scale, isDye) {
                const gl = this._gl;
                const p = this._programs.splat;
                gl.useProgram(p.program);
                gl.uniform1i(p.uniforms.u_target, this._bindTex(0, doubleFbo.read.tex));
                gl.uniform2f(p.uniforms.u_texel, doubleFbo.tx, doubleFbo.ty);
                gl.uniform1f(p.uniforms.u_aspect, this._aspect);
                gl.uniform2f(p.uniforms.u_point, x, y);
                gl.uniform2f(p.uniforms.u_value, vx, vy);
                gl.uniform1f(p.uniforms.u_radius, radius);
                gl.uniform1f(p.uniforms.u_scale, scale);
                gl.uniform1f(p.uniforms.u_isDye, isDye ? 1.0 : 0.0);
                this._blit(doubleFbo.write);
                doubleFbo.swap();
            }

            _injectAutonomousCurrents(dt) {
                const t = this._simTime;
                const scaleR = Math.min(1.0, Math.max(0.68, this._aspect / 1.35));

                // Stream 1: Slow gliding primary Studio Coral current sweeping an infinity ribbon
                const p1x = 0.50 + 0.25 * Math.sin(t * 0.27);
                const p1y = 0.50 + 0.21 * Math.sin(t * 0.54 + 0.45);
                const v1x = 0.25 * 0.27 * Math.cos(t * 0.27) * 5.2 * this._aspect;
                const v1y = 0.21 * 0.54 * Math.cos(t * 0.54 + 0.45) * 5.2;
                this._splat(this._fbos.vel, p1x, p1y, v1x * dt * 2.2, v1y * dt * 2.2, 0.145 * scaleR, 3.0, false);
                this._splat(this._fbos.dye, p1x, p1y, 1.35 * dt, 0.72 * dt, 0.105 * scaleR, 2.2, true);

                // Stream 2: Counter-gliding hot Marigold/Tangerine current braiding into coral eddies
                const p2x = 0.50 - 0.27 * Math.sin(t * 0.31 + 1.4);
                const p2y = 0.50 + 0.23 * Math.cos(t * 0.43 + 0.7);
                const v2x = -0.27 * 0.31 * Math.cos(t * 0.31 + 1.4) * 5.8 * this._aspect;
                const v2y = -0.23 * 0.43 * Math.sin(t * 0.43 + 0.7) * 5.8;
                this._splat(this._fbos.vel, p2x, p2y, v2x * dt * 2.4, v2y * dt * 2.4, 0.130 * scaleR, 3.0, false);
                this._splat(this._fbos.dye, p2x, p2y, 1.15 * dt, 1.55 * dt, 0.088 * scaleR, 2.2, true);

                // Stream 3: Subtle deep balancing swell keeping the corners lush & alive
                const p3x = 0.50 + 0.31 * Math.cos(t * 0.21 + 2.5);
                const p3y = 0.50 - 0.25 * Math.sin(t * 0.33 + 0.2);
                const v3x = -0.31 * 0.21 * Math.sin(t * 0.21 + 2.5) * 4.5 * this._aspect;
                const v3y = -0.25 * 0.33 * Math.cos(t * 0.33 + 0.2) * 4.5;
                this._splat(this._fbos.vel, p3x, p3y, v3x * dt * 2.1, v3y * dt * 2.1, 0.165 * scaleR, 3.0, false);
                this._splat(this._fbos.dye, p3x, p3y, 0.98 * dt, 0.35 * dt, 0.118 * scaleR, 2.2, true);

                // Periodic calm upwelling bloom drop (keeps visual cadence rich & organic)
                if (t >= this._nextPulseAt) {
                    const bx = 0.26 + 0.48 * (0.5 + 0.5 * Math.sin(t * 0.73 + 1.1));
                    const by = 0.28 + 0.44 * (0.5 + 0.5 * Math.cos(t * 0.61 + 2.3));
                    this.pulseAt(bx, by, 0.68);
                    this._nextPulseAt = t + 5.4;
                }
            }

            _applyUserForces(dt) {
                if (Math.abs(this._pointerDX) > 0.0002 || Math.abs(this._pointerDY) > 0.0002) {
                    const vx = Math.max(-1.8, Math.min(1.8, this._pointerDX * 18.0 * this._aspect));
                    const vy = Math.max(-1.8, Math.min(1.8, this._pointerDY * 18.0));
                    const mag = Math.min(1.0, Math.hypot(vx, vy));
                    this._splat(this._fbos.vel, this._pointerX, this._pointerY, vx, vy, 0.11, 3.0, false);
                    this._splat(this._fbos.dye, this._pointerX, this._pointerY, 0.55 * mag + 0.08, 0.75 * mag + 0.06, 0.075, 2.2, true);
                    this._pointerDX *= 0.25;
                    this._pointerDY *= 0.25;
                }

                // Drain queued bloom drops into real radial velocity ring + molten core
                while (this._pendingDrops.length > 0) {
                    const drop = this._pendingDrops.shift();
                    const s = drop.strength;
                    const baseAngle = this._simTime * 1.7 + drop.x * 6.0;
                    for (let i = 0; i < 4; i++) {
                        const ang = baseAngle + (i / 4) * Math.PI * 2;
                        const ox = drop.x + (Math.cos(ang) * 0.042) / Math.max(this._aspect, 0.5);
                        const oy = drop.y + Math.sin(ang) * 0.042;
                        this._splat(
                            this._fbos.vel,
                            ox,
                            oy,
                            Math.cos(ang) * 0.55 * s,
                            Math.sin(ang) * 0.55 * s,
                            0.11,
                            3.0,
                            false
                        );
                    }
                    this._splat(this._fbos.dye, drop.x, drop.y, 0.92 * s, 1.05 * s, 0.105, 2.2, true);
                }
            }

            _stepPhysics(dt) {
                if (this._mode !== 'webgl' || !this._gl || !this._fbos.vel) return;
                const gl = this._gl;
                const { vel, dye, pres, curl, div } = this._fbos;
                const progs = this._programs;

                this._simTime += dt;

                // 1) Inject smooth autonomous currents + user interaction impulses
                this._injectAutonomousCurrents(dt);
                this._applyUserForces(dt);

                // 2) Compute curl (scalar vorticity)
                gl.useProgram(progs.curl.program);
                gl.uniform1i(progs.curl.uniforms.u_vel, this._bindTex(0, vel.read.tex));
                gl.uniform2f(progs.curl.uniforms.u_texel, vel.tx, vel.ty);
                this._blit(curl);

                // 3) Vorticity confinement force -> keeps liquid rolling in lush curls
                gl.useProgram(progs.vorticity.program);
                gl.uniform1i(progs.vorticity.uniforms.u_vel, this._bindTex(0, vel.read.tex));
                gl.uniform1i(progs.vorticity.uniforms.u_curl, this._bindTex(1, curl.tex));
                gl.uniform2f(progs.vorticity.uniforms.u_texel, vel.tx, vel.ty);
                gl.uniform1f(progs.vorticity.uniforms.u_curlStrength, this._curlStrength);
                gl.uniform1f(progs.vorticity.uniforms.u_dt, dt);
                this._blit(vel.write);
                vel.swap();

                // 4) Divergence
                gl.useProgram(progs.div.program);
                gl.uniform1i(progs.div.uniforms.u_vel, this._bindTex(0, vel.read.tex));
                gl.uniform2f(progs.div.uniforms.u_texel, vel.tx, vel.ty);
                this._blit(div);

                // 5) Jacobi Pressure Solve (enforces incompressibility)
                gl.useProgram(progs.pres.program);
                gl.uniform1i(progs.pres.uniforms.u_div, this._bindTex(1, div.tex));
                gl.uniform2f(progs.pres.uniforms.u_texel, pres.tx, pres.ty);
                for (let i = 0; i < this._pressureIters; i++) {
                    gl.uniform1i(progs.pres.uniforms.u_pres, this._bindTex(0, pres.read.tex));
                    this._blit(pres.write);
                    pres.swap();
                }

                // 6) Subtract pressure gradient
                gl.useProgram(progs.gradSub.program);
                gl.uniform1i(progs.gradSub.uniforms.u_pres, this._bindTex(0, pres.read.tex));
                gl.uniform1i(progs.gradSub.uniforms.u_vel, this._bindTex(1, vel.read.tex));
                gl.uniform2f(progs.gradSub.uniforms.u_texel, vel.tx, vel.ty);
                this._blit(vel.write);
                vel.swap();

                // 7) Advect velocity
                const velDecay = Math.exp(-this._velDiss * dt);
                gl.useProgram(progs.advect.program);
                gl.uniform1i(progs.advect.uniforms.u_vel, this._bindTex(0, vel.read.tex));
                gl.uniform1i(progs.advect.uniforms.u_src, this._bindTex(1, vel.read.tex));
                gl.uniform2f(progs.advect.uniforms.u_velTexel, vel.tx, vel.ty);
                gl.uniform2f(progs.advect.uniforms.u_srcTexel, vel.tx, vel.ty);
                gl.uniform1f(progs.advect.uniforms.u_aspect, this._aspect);
                gl.uniform1f(progs.advect.uniforms.u_dt, dt);
                gl.uniform2f(progs.advect.uniforms.u_decay, velDecay, velDecay);
                gl.uniform1f(progs.advect.uniforms.u_scale, 3.0);
                gl.uniform1f(progs.advect.uniforms.u_isDye, 0.0);
                this._blit(vel.write);
                vel.swap();

                // 8) Advect coupled liquid density field (mass + hot core)
                const massDecay = Math.exp(-this._massDiss * dt);
                const coreDecay = Math.exp(-this._coreDiss * dt);
                gl.uniform1i(progs.advect.uniforms.u_vel, this._bindTex(0, vel.read.tex));
                gl.uniform1i(progs.advect.uniforms.u_src, this._bindTex(1, dye.read.tex));
                gl.uniform2f(progs.advect.uniforms.u_velTexel, vel.tx, vel.ty);
                gl.uniform2f(progs.advect.uniforms.u_srcTexel, dye.tx, dye.ty);
                gl.uniform1f(progs.advect.uniforms.u_aspect, this._aspect);
                gl.uniform1f(progs.advect.uniforms.u_dt, dt);
                gl.uniform2f(progs.advect.uniforms.u_decay, massDecay, coreDecay);
                gl.uniform1f(progs.advect.uniforms.u_scale, 2.2);
                gl.uniform1f(progs.advect.uniforms.u_isDye, 1.0);
                this._blit(dye.write);
                dye.swap();
            }

            _prewarm() {
                if (this._mode !== 'webgl' || !this._fbos.vel) return;
                // Run silent warmup steps so lush curling coral/marigold liquid greets the viewer immediately
                for (let i = 0; i < 42; i++) {
                    this._stepPhysics(1 / 28);
                }
            }

            _render() {
                if (this._destroyed) return;
                if (this._mode === 'webgl' && this._gl && !this._glLost && this._fbos.dye) {
                    const gl = this._gl;
                    const p = this._programs.display;
                    gl.useProgram(p.program);
                    gl.uniform1i(p.uniforms.u_dye, this._bindTex(0, this._fbos.dye.read.tex));
                    gl.uniform1i(p.uniforms.u_vel, this._bindTex(1, this._fbos.vel.read.tex));
                    gl.uniform2f(p.uniforms.u_dyeSize, this._fbos.dye.w, this._fbos.dye.h);
                    gl.uniform2f(p.uniforms.u_dyeTexel, this._fbos.dye.tx, this._fbos.dye.ty);
                    gl.uniform2f(p.uniforms.u_velTexel, this._fbos.vel.tx, this._fbos.vel.ty);
                    gl.uniform2f(p.uniforms.u_vp, this._width, this._height);
                    this._blit(null);
                } else if (this._mode === '2d' && this._ctx2d) {
                    renderLiquidFallback2D(this._ctx2d, this._width, this._height, this._simTime);
                }
            }

            _handleVisibilityChange() {
                if (this._destroyed) return;
                if (document.hidden) {
                    this._stopLoop();
                } else if (this._playing) {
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
                    const dt = Math.min(0.033, Math.max(0.004, (now - this._lastTs) / 1000));
                    this._lastTs = now;

                    if (this._mode === 'webgl') {
                        this._stepPhysics(dt);
                    } else {
                        this._simTime += dt;
                    }
                    this._render();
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

            // Public API
            pulseAt(u = 0.5, v = 0.5, strength = 1.0) {
                if (this._destroyed) return this;
                this._pendingDrops.push({
                    x: Math.max(0.08, Math.min(0.92, Number(u) || 0.5)),
                    y: Math.max(0.08, Math.min(0.92, Number(v) || 0.5)),
                    strength: Math.max(0.25, Math.min(1.6, Number(strength) || 1.0))
                });
                if (this._pendingDrops.length > 6) this._pendingDrops.shift();
                return this;
            }

            play() {
                if (this._destroyed) return this;
                this._playing = true;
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

            isPlaying() {
                return this._playing;
            }

            getRendererMode() {
                if (this._mode === 'webgl') {
                    return this._usePacked8 ? 'webgl-packed16' : (this._isWebGL2 ? 'webgl2-rgba16f' : 'webgl1-half-float');
                }
                return this._mode;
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
                if (this._interactive) {
                    window.removeEventListener('pointermove', this._onPointerMoveBound);
                    window.removeEventListener('pointerdown', this._onPointerDownBound);
                    window.removeEventListener('pointerup', this._onPointerUpBound);
                    window.removeEventListener('pointercancel', this._onPointerUpBound);
                }
                this._unbindContextEvents(this._canvas);
                this._releaseWebGL();
                this._ctx2d = null;

                if (this._ownsCanvas && this._canvas && this._canvas.parentNode) {
                    this._canvas.parentNode.removeChild(this._canvas);
                }
            }
        }

if (typeof module !== "undefined" && module.exports) {
    module.exports = WebGLPaperLiquidPhysics;
}
if (typeof window !== "undefined") {
    window.WebGLPaperLiquidPhysics = WebGLPaperLiquidPhysics;
}

})();
