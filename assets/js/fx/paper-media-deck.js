/* Groundwave — transport deck — back / play / forward cut-paper keys
   Adapted from the studio cardstock module: retinted to the atlas palette
   (paper, ink, one signal accent) and wrapped as a browser-only IIFE.
   The module body below is the original, unchanged apart from colour. */

(function () {
/**
 * WebGLPaperMediaDeck — Complete Standalone Effect (Transparent Canvas)
 * Direct 60 FPS WebGL connected Back / Play-Pause / Forward transport deck
 * with sculpted smooth-min cardstock bridge, Play/Pause icon morph,
 * directional bridge pulses, wing bursts, and Canvas 2D fallback.
 *
 * Usage:
 *   const deck = new WebGLPaperMediaDeck("#myDeck", {
 *     playing: true,
 *     onToggle: (isPlaying) => {},
 *     onBack: () => {},
 *     onForward: () => {}
 *   });
 */

const VERTEX_SHADER_SOURCE = "attribute vec2 a_position;\nvoid main() {\n    gl_Position = vec4(a_position, 0.0, 1.0);\n}";

const FRAGMENT_SHADER_SOURCE = "#ifdef GL_FRAGMENT_PRECISION_HIGH\nprecision highp float;\n#else\nprecision mediump float;\n#endif\n\nuniform vec2  u_vp;        // Physical canvas size in pixels\nuniform float u_time;      // Continuous 60 FPS clock (seconds)\nuniform float u_morph;     // 0 = Paused (Play icon), 1 = Playing (Pause icon)\nuniform vec3  u_hover;     // Hover intensity (x: Back, y: Center, z: Forward)\nuniform vec3  u_press;     // Spring press depth (x: Back, y: Center, z: Forward)\nuniform float u_backT;     // 0..1 active Back kick pulse (-1 inactive)\nuniform float u_fwdT;      // 0..1 active Forward kick pulse (-1 inactive)\nuniform float u_toggleT;   // 0..1 active Play/Pause burst (-1 inactive)\nuniform float u_toggleDir; // +1 switched to Playing, -1 switched to Paused\nuniform float u_seed;      // Subtle pulse variation seed\n\nconst float PI  = 3.14159265359;\nconst float TAU = 6.28318530718;\nconst float WING_X = 1.68; // Elongated architectural wing spacing\n\n// Grain-free Studio Coral flat-cut cardstock palette\nconst vec3 COL_SHADOW   = vec3(0.000, 0.000, 0.000);\nconst vec3 COL_WELL     = vec3(0.086, 0.078, 0.063); // ##161410\nconst vec3 COL_SLATE_DK = vec3(0.180, 0.169, 0.145); // ##2e2b25\nconst vec3 COL_SLATE_MD = vec3(0.110, 0.102, 0.086); // ##1c1a16\nconst vec3 COL_SLATE_LT = vec3(0.290, 0.271, 0.231); // ##4a453b\nconst vec3 COL_CORAL_DP = vec3(0.400, 0.140, 0.060); // ##66240f\nconst vec3 COL_CORAL_FC = vec3(0.545, 0.190, 0.075); // ##8b3013\nconst vec3 COL_CORAL    = vec3(0.690, 0.263, 0.114); // ##b0431d\nconst vec3 COL_TANG     = vec3(0.788, 0.396, 0.180); // ##c9652e\nconst vec3 COL_MARIGOLD = vec3(0.925, 0.878, 0.784); // ##ece0c8\nconst vec3 COL_CREAM    = vec3(0.957, 0.945, 0.906); // ##f4f1e7\n\nmat2 rot2(float a) {\n    float c = cos(a);\n    float s = sin(a);\n    return mat2(c, -s, s, c);\n}\n\n// Polynomial smooth-min for crisp, architectural connected cardstock silhouettes\nfloat smin(float a, float b, float k) {\n    float h = clamp(0.5 + 0.5 * (b - a) / max(k, 0.0001), 0.0, 1.0);\n    return mix(b, a, h) - k * h * (1.0 - h);\n}\n\n// Premultiplied Porter-Duff source-over composite\nvoid over(inout vec4 dst, vec3 col, float alpha) {\n    float a = clamp(alpha, 0.0, 1.0);\n    dst.rgb = col * a + dst.rgb * (1.0 - a);\n    dst.a   = a + dst.a * (1.0 - a);\n}\n\n// Analytical anti-aliased fill from signed distance\nfloat aaMask(float d, float px) {\n    return 1.0 - smoothstep(-px * 0.85, px * 0.85, d);\n}\n\n// Soft directional drop shadow mask\nfloat shadowMask(float d, float blur) {\n    float b = max(blur, 0.002);\n    return 1.0 - smoothstep(-b * 0.22, b, d);\n}\n\n// Exact SDF for a rounded box\nfloat sdRoundBox(vec2 p, vec2 b, float r) {\n    vec2 q = abs(p) - b + vec2(r);\n    return length(max(q, vec2(0.0))) + min(max(q.x, q.y), 0.0) - r;\n}\n\n// Exact SDF for a right-pointing tailored triangle (for Play & Skip icons)\nfloat sdRightTri(vec2 p, float halfH, float leftX, float rightX, float rad) {\n    vec2 a = vec2(leftX, -halfH);\n    vec2 b = vec2(rightX, 0.0);\n    vec2 c = vec2(leftX,  halfH);\n    vec2 e0 = b - a, e1 = c - b, e2 = a - c;\n    vec2 v0 = p - a, v1 = p - b, v2 = p - c;\n    vec2 pq0 = v0 - e0 * clamp(dot(v0, e0) / dot(e0, e0), 0.0, 1.0);\n    vec2 pq1 = v1 - e1 * clamp(dot(v1, e1) / dot(e1, e1), 0.0, 1.0);\n    vec2 pq2 = v2 - e2 * clamp(dot(v2, e2) / dot(e2, e2), 0.0, 1.0);\n    float s = sign(e0.x * e2.y - e0.y * e2.x);\n    vec2 d = min(min(\n        vec2(dot(pq0, pq0), s * (v0.x * e0.y - v0.y * e0.x)),\n        vec2(dot(pq1, pq1), s * (v1.x * e1.y - v1.y * e1.x))),\n        vec2(dot(pq2, pq2), s * (v2.x * e2.y - v2.y * e2.x)));\n    return -sqrt(d.x) * sign(d.y) - rad;\n}\n\n// Elongated architectural connected deck silhouette SDF\nfloat sdChassis(vec2 p, float inflate) {\n    float dC = length(p) - (0.54 + inflate);\n    float dL = length(p - vec2(-WING_X, 0.0)) - (0.39 + inflate);\n    float dR = length(p - vec2( WING_X, 0.0)) - (0.39 + inflate);\n    float dBar = sdRoundBox(p, vec2(WING_X + 0.02 + inflate * 0.5, 0.215 + inflate * 0.65), 0.195);\n    // Tighter smooth-min fillet for machined architectural cardstock feel\n    float d = smin(dC, dBar, 0.11);\n    d = smin(d, dL, 0.10);\n    d = smin(d, dR, 0.10);\n    return d;\n}\n\n// Precision tapered orbital arc around center hub\nfloat sdTaperArc(vec2 p, float radius, float thick, float rotAngle, float halfSpan) {\n    float a = atan(p.y, p.x) - rotAngle;\n    a = mod(a + PI, TAU) - PI;\n    float r = length(p);\n    float spanRatio = clamp(abs(a) / max(halfSpan, 0.001), 0.0, 1.0);\n    float taper = mix(1.0, 0.16, spanRatio * spanRatio);\n    float ca = clamp(a, -halfSpan, halfSpan);\n    vec2 q = vec2(r * cos(a), r * sin(a));\n    vec2 c = vec2(radius * cos(ca), radius * sin(ca));\n    return length(q - c) - thick * taper;\n}\n\n// Crisp geometric Play <-> Pause morph SDF (m = 0 -> Play, m = 1 -> Pause)\nfloat sdPlayPauseMorph(vec2 p, float m) {\n    float mc = clamp(m, 0.0, 1.0);\n    float rot = (1.0 - mc) * mc * 0.24;\n    vec2 q = rot2(rot) * p;\n\n    // Tailored Play triangle (tighter corner radius for mature precision)\n    float dPlay = sdRightTri(q - vec2(0.022, 0.0), 0.132, -0.108, 0.132, 0.014);\n\n    // Clean twin Pause bars with crisp proportions\n    float sep  = mix(0.030, 0.068, mc);\n    float barW = mix(0.042, 0.036, mc);\n    float barH = mix(0.112, 0.132, mc);\n    float dBarL = sdRoundBox(q - vec2(-sep, 0.0), vec2(barW, barH), 0.012);\n    float dBarR = sdRoundBox(q - vec2( sep, 0.0), vec2(barW, barH), 0.012);\n    float dPause = min(dBarL, dBarR);\n\n    float blend = smoothstep(0.05, 0.95, mc);\n    return mix(dPlay, dPause, blend);\n}\n\n// Crisp hardware Skip icon: tailored chevron + precision end-bar (dir = +1 Fwd, -1 Back)\nfloat sdSkipIcon(vec2 p, float dir, float kick) {\n    vec2 q = vec2(p.x * dir, p.y);\n    float spread = 0.012 * kick;\n    float dTri = sdRightTri(q - vec2(-0.024 + spread, 0.0), 0.082, -0.056, 0.066, 0.010);\n    float dBar = sdRoundBox(q - vec2(0.072 - spread * 0.4, 0.0), vec2(0.017, 0.082), 0.008);\n    return min(dTri, dBar);\n}\n\nvoid main() {\n    vec2 vpSafe = max(u_vp, vec2(1.0));\n    // Fit elongated [-2.70, +2.70] horizontally and [-0.88, +0.88] vertically\n    float unit = 0.5 * min(vpSafe.x / 2.72, vpSafe.y / 0.88);\n    vec2 p = (gl_FragCoord.xy - 0.5 * vpSafe) / unit;\n    p.y = -p.y; // +Y downward for consistent top-left cardstock lighting\n    float px = 1.0 / unit;\n\n    vec4 outCol = vec4(0.0);\n    float t = u_time;\n    float m = clamp(u_morph, 0.0, 1.0);\n    vec2 shOff = vec2(0.014, 0.028);\n\n    float backActive = (u_backT >= 0.0 && u_backT < 1.0) ? 1.0 : 0.0;\n    float fwdActive  = (u_fwdT  >= 0.0 && u_fwdT  < 1.0) ? 1.0 : 0.0;\n    float togActive  = (u_toggleT >= 0.0 && u_toggleT < 1.0) ? 1.0 : 0.0;\n\n    float backEnv = backActive * sin(clamp(u_backT, 0.0, 1.0) * PI);\n    float fwdEnv  = fwdActive  * sin(clamp(u_fwdT,  0.0, 1.0) * PI);\n    float togEnv  = togActive  * sin(clamp(u_toggleT, 0.0, 1.0) * PI);\n\n    // =================================================================\n    // 1. REFINED BEHIND-CHASSIS VFX: HAIRLINE ECHO RINGS & WAKE ARCS\n    // =================================================================\n    if (togActive > 0.5) {\n        float st = u_toggleT;\n        float sEase = 1.0 - pow(max(1.0 - st, 0.0001), 3.0);\n        float sFade = 1.0 - smoothstep(0.42, 1.0, st);\n        float sR = mix(0.51, 0.84, sEase);\n        float sW = mix(0.016, 0.0035, sEase);\n        float rC = length(p);\n        if (abs(rC - sR) < 0.07) {\n            float dRing1 = abs(rC - sR) - sW;\n            float dRing2 = abs(rC - (sR - 0.022)) - sW * 0.55;\n            vec3 col1 = (u_toggleDir > 0.0) ? COL_MARIGOLD : COL_CREAM;\n            vec3 col2 = (u_toggleDir > 0.0) ? COL_CORAL : COL_SLATE_LT;\n            over(outCol, col2, aaMask(dRing2, px) * sFade * 0.72);\n            over(outCol, col1, aaMask(dRing1, px) * sFade * 0.88);\n        }\n    }\n\n    // Sleek architectural directional wake arcs off Back / Forward wings\n    for (int side = 0; side < 2; side++) {\n        float sDir = (side == 0) ? -1.0 : 1.0;\n        float kt = (side == 0) ? u_backT : u_fwdT;\n        if (kt >= 0.0 && kt < 1.0) {\n            float kEase = 1.0 - pow(max(1.0 - kt, 0.0001), 3.0);\n            float kFade = 1.0 - smoothstep(0.38, 1.0, kt);\n            vec2 origin = vec2(sDir * WING_X, 0.0);\n            vec2 dp = p - origin;\n            float rW = length(dp);\n            float arcR = mix(0.37, 0.76, kEase);\n            if (abs(rW - arcR) < 0.10 && dp.x * sDir > -0.05) {\n                float ang = atan(dp.y, dp.x * sDir);\n                float span1 = mix(0.95, 0.58, kEase);\n                float angMask1 = 1.0 - smoothstep(span1 * 0.65, span1, abs(ang));\n                float taper = mix(1.0, 0.25, clamp(abs(ang) / max(span1, 0.01), 0.0, 1.0));\n                float w1 = mix(0.015, 0.0035, kEase) * taper;\n                float dArc1 = abs(rW - arcR) - w1;\n                float dArc2 = abs(rW - (arcR - 0.036)) - w1 * 0.72;\n                float angMask2 = 1.0 - smoothstep(span1 * 0.45, span1 * 0.82, abs(ang));\n                over(outCol, COL_CORAL, aaMask(dArc2, px) * angMask2 * kFade * 0.80);\n                over(outCol, mix(COL_CREAM, COL_MARIGOLD, kt * 0.75), aaMask(dArc1, px) * angMask1 * kFade * 0.92);\n            }\n        }\n    }\n\n    // =================================================================\n    // 2. ELONGATED ARCHITECTURAL CUT-PAPER CHASSIS\n    // =================================================================\n    float dChassis = sdChassis(p, 0.0);\n    if (m > 0.01) {\n        float glow = exp(-max(dChassis, 0.0) * 6.5) * m * (0.11 + 0.02 * sin(t * 2.6));\n        over(outCol, COL_CORAL, glow);\n    }\n\n    // Grounded directional shadow beneath elongated chassis\n    float dChSh = sdChassis(p - vec2(0.016, 0.052), 0.012);\n    over(outCol, COL_SHADOW, shadowMask(dChSh, 0.088) * 0.56);\n\n    // Extruded dark cardstock base lip\n    float dChLip = sdChassis(p - vec2(0.0, 0.026), 0.0);\n    over(outCol, COL_WELL, aaMask(dChLip, px));\n\n    // Main matte slate cardstock deck body\n    float chMask = aaMask(dChassis, px);\n    over(outCol, COL_SLATE_DK, chMask);\n\n    // Subtle secondary recessed step inset inside the elongated bridge\n    float dChStep = sdChassis(p, -0.032);\n    float stepMask = aaMask(dChStep, px);\n    over(outCol, mix(COL_SLATE_DK, COL_SLATE_MD, 0.24), stepMask * 0.75);\n\n    // Crisp top-left die-cut rim highlight on outer chassis edge\n    float dChRim = abs(dChassis + 0.004) - 0.0038;\n    float topLight = clamp(0.58 - p.y * 0.72, 0.12, 1.0);\n    over(outCol, COL_SLATE_LT, aaMask(dChRim, px) * chMask * 0.58 * topLight);\n\n    // =================================================================\n    // 3. ELONGATED BRIDGE CHANNEL, CALIBRATION TICKS & TRAVELING PULSE\n    // =================================================================\n    // Deep recessed linear track physically linking Back <-> Center <-> Forward\n    float dTrack = sdRoundBox(p, vec2(WING_X, 0.068), 0.066);\n    float trackMask = aaMask(dTrack, px);\n    over(outCol, COL_WELL, trackMask * 0.98);\n\n    // Fine machined bevel catchlight along lower edge of recessed track\n    float dTrackLip = abs(sdRoundBox(p - vec2(0.0, -0.005), vec2(WING_X, 0.068), 0.066)) - 0.0035;\n    over(outCol, COL_SLATE_MD, aaMask(dTrackLip, px) * smoothstep(-0.01, 0.065, p.y) * 0.72);\n\n    // Precompute traveling pulse head positions along the elongated bridge\n    float symHead  = mix(0.46, WING_X + 0.06, 1.0 - pow(max(1.0 - clamp(u_toggleT, 0.0, 1.0), 0.0001), 2.4));\n    float backHead = mix(-0.46, -(WING_X + 0.14), 1.0 - pow(max(1.0 - clamp(u_backT, 0.0, 1.0), 0.0001), 2.8));\n    float fwdHead  = mix( 0.46,  (WING_X + 0.14), 1.0 - pow(max(1.0 - clamp(u_fwdT,  0.0, 1.0), 0.0001), 2.8));\n\n    // Precision calibration ticks flanking the elongated bridge (6 per side)\n    float absX = abs(p.x);\n    if (absX > 0.58 && absX < 1.24 && abs(p.y) < 0.165) {\n        float tickStep = 0.115;\n        float idx = floor((absX - 0.62) / tickStep + 0.5);\n        idx = clamp(idx, 0.0, 5.0);\n        float tx = 0.62 + idx * tickStep;\n        float isLeft = step(p.x, 0.0);\n        float signedTx = (isLeft > 0.5) ? -tx : tx;\n        // Pair of crisp hairline ticks above & below the channel\n        float dTick = sdRoundBox(vec2(p.x - signedTx, abs(p.y) - 0.114), vec2(0.0065, 0.022), 0.003);\n        // Subtle reactive illumination when hover or pulse passes this tick\n        float hovSide = (isLeft > 0.5) ? u_hover.x : u_hover.z;\n        float pulseLit = 0.0;\n        if (togActive > 0.5) {\n            pulseLit = max(pulseLit, exp(-abs(tx - symHead) * 6.5) * (1.0 - u_toggleT));\n        }\n        if (backActive > 0.5 && isLeft > 0.5) {\n            pulseLit = max(pulseLit, exp(-abs(signedTx - backHead) * 5.8) * (1.0 - u_backT));\n        }\n        if (fwdActive > 0.5 && isLeft < 0.5) {\n            pulseLit = max(pulseLit, exp(-abs(signedTx - fwdHead) * 5.8) * (1.0 - u_fwdT));\n        }\n        float idleWave = m * (0.25 + 0.25 * cos(tx * 4.2 - t * 3.4));\n        float lit = clamp(idleWave + hovSide * 0.42 + pulseLit * 1.15, 0.0, 1.0);\n        vec3 tickCol = mix(COL_SLATE_LT, mix(COL_CORAL, COL_CREAM, clamp(pulseLit, 0.0, 1.0)), lit);\n        over(outCol, tickCol, aaMask(dTick, px) * (0.42 + 0.55 * lit));\n    }\n\n    // Live hairline filaments & traveling cut-paper ribbons inside the recessed track\n    if (trackMask > 0.005) {\n        // Subtle recessed baseline rail\n        float dRail = sdRoundBox(p, vec2(WING_X - 0.04, 0.011), 0.010);\n        over(outCol, COL_SLATE_MD, aaMask(dRail, px) * 0.55);\n\n        // Smooth warm cadence filament while Playing\n        if (m > 0.01) {\n            float dFil = sdRoundBox(p, vec2(WING_X - 0.06, 0.016), 0.015);\n            float wave = 0.5 + 0.5 * cos(absX * 3.8 - t * 3.6);\n            float filAlpha = m * (0.24 + 0.34 * wave);\n            over(outCol, mix(COL_CORAL_FC, COL_MARIGOLD, wave * 0.38), aaMask(dFil, px) * filAlpha);\n        }\n\n        // Directional hover rail highlight on the hovered wing side\n        if (u_hover.x > 0.01) {\n            float dHL = sdRoundBox(p - vec2(-0.92, 0.0), vec2(0.56, 0.020), 0.018);\n            over(outCol, COL_CORAL, aaMask(dHL, px) * u_hover.x * 0.52);\n        }\n        if (u_hover.z > 0.01) {\n            float dHR = sdRoundBox(p - vec2( 0.92, 0.0), vec2(0.56, 0.020), 0.018);\n            over(outCol, COL_CORAL, aaMask(dHR, px) * u_hover.z * 0.52);\n        }\n\n        // Sympathetic outward pulse along BOTH elongated rails on Play/Pause toggle\n        if (togActive > 0.5) {\n            float pFade = 1.0 - smoothstep(0.32, 1.0, u_toggleT);\n            float dSym = sdRoundBox(vec2(absX - symHead, p.y), vec2(0.24, 0.028), 0.025);\n            over(outCol, (u_toggleDir > 0.0) ? COL_MARIGOLD : COL_CREAM, aaMask(dSym, px) * trackMask * pFade * 0.92);\n        }\n\n        // Tapered coral-to-cream directional ribbon zipping Center -> Left on Back\n        if (backActive > 0.5) {\n            float bFade = 1.0 - smoothstep(0.40, 1.0, u_backT);\n            float dRibC = sdRoundBox(p - vec2(backHead + 0.22, 0.0), vec2(0.36, 0.032), 0.030);\n            float dRibM = sdRoundBox(p - vec2(backHead, 0.0),        vec2(0.18, 0.026), 0.024);\n            over(outCol, COL_CORAL, aaMask(dRibC, px) * trackMask * bFade * 0.92);\n            over(outCol, COL_CREAM, aaMask(dRibM, px) * trackMask * bFade * 0.95);\n        }\n\n        // Tapered coral-to-cream directional ribbon zipping Center -> Right on Forward\n        if (fwdActive > 0.5) {\n            float fFade = 1.0 - smoothstep(0.40, 1.0, u_fwdT);\n            float dRibC = sdRoundBox(p - vec2(fwdHead - 0.22, 0.0), vec2(0.36, 0.032), 0.030);\n            float dRibM = sdRoundBox(p - vec2(fwdHead, 0.0),        vec2(0.18, 0.026), 0.024);\n            over(outCol, COL_CORAL, aaMask(dRibC, px) * trackMask * fFade * 0.92);\n            over(outCol, COL_CREAM, aaMask(dRibM, px) * trackMask * fFade * 0.95);\n        }\n    }\n\n    // =================================================================\n    // 4. LEFT (BACK) & RIGHT (FORWARD) PRECISION WING BUTTONS\n    // =================================================================\n    for (int side = 0; side < 2; side++) {\n        float sDir = (side == 0) ? -1.0 : 1.0;\n        float hov  = (side == 0) ? u_hover.x : u_hover.z;\n        float prs  = (side == 0) ? u_press.x : u_press.z;\n        float kt   = (side == 0) ? u_backT   : u_fwdT;\n        float kEnv = (side == 0) ? backEnv   : fwdEnv;\n\n        vec2 basePos = vec2(sDir * WING_X, 0.0);\n        // Restrained, weighted kinetic nudge (less bouncy, more machined)\n        float nudgeX = sDir * (kEnv * 0.026 + hov * 0.008);\n        float liftY  = -0.009 * hov + 0.020 * prs;\n        vec2 capPos  = basePos + vec2(nudgeX, liftY);\n        float capR   = 0.312 * (1.0 + 0.018 * hov - 0.034 * prs);\n\n        // Recessed circular socket well\n        float dWell = length(p - basePos) - 0.342;\n        over(outCol, COL_WELL, aaMask(dWell, px));\n\n        // Subtle directional drop shadow under floating wing cap\n        float dCapSh = length(p - (capPos + shOff * (1.0 - prs * 0.55))) - capR * 1.02;\n        over(outCol, COL_SHADOW, shadowMask(dCapSh, 0.042) * 0.50);\n\n        // Extruded bottom cardstock lip\n        vec3 lipCol = mix(COL_WELL, COL_CORAL_DP, clamp(hov * 0.55 + kEnv * 1.0, 0.0, 1.0));\n        float dLip = length(p - (capPos + vec2(0.0, 0.020 * (1.0 - prs * 0.65)))) - capR;\n        over(outCol, lipCol, aaMask(dLip, px));\n\n        // Main wing cardstock face (matte slate, refined coral warmth on kick)\n        float dCap = length(p - capPos) - capR;\n        float capMask = aaMask(dCap, px);\n        vec3 faceCol = mix(COL_SLATE_MD, COL_SLATE_LT, hov * 0.48);\n        faceCol = mix(faceCol, COL_CORAL_FC, clamp(kEnv * 0.72, 0.0, 1.0));\n        over(outCol, faceCol, capMask);\n\n        // Fine scored inner cardstock ring on wing cap\n        float dWingGroove = abs(length(p - capPos) - capR * 0.80) - 0.0032;\n        over(outCol, COL_CREAM, aaMask(dWingGroove, px) * capMask * (0.06 + 0.08 * hov));\n\n        // Crisp upper-left die-cut highlight crescent\n        float dCapBev = length(p - (capPos + vec2(0.009, 0.016))) - (capR * 0.965);\n        float capBevMask = capMask * (1.0 - aaMask(dCapBev, px * 1.3));\n        over(outCol, COL_CREAM, capBevMask * (0.14 + 0.12 * hov + 0.18 * kEnv));\n\n        // Crisp inner hairline flash ring on click\n        if (kt >= 0.0 && kt < 1.0) {\n            float inR = mix(0.08, capR * 0.95, 1.0 - pow(max(1.0 - kt, 0.0001), 2.5));\n            float inFade = (1.0 - smoothstep(0.32, 1.0, kt)) * 0.65;\n            float dIn = abs(length(p - capPos) - inR) - 0.012;\n            over(outCol, COL_MARIGOLD, aaMask(dIn, px) * capMask * inFade);\n        }\n\n        // Crisp Skip icon (chevron + vertical bar) with subtle velocity trail on click\n        vec2 ip = p - capPos;\n        if (kEnv > 0.02) {\n            float dGhost = sdSkipIcon(ip + vec2(sDir * kEnv * 0.045, 0.0), sDir, kEnv);\n            over(outCol, COL_MARIGOLD, aaMask(dGhost, px) * capMask * kEnv * 0.68);\n        }\n        float dIcSh = sdSkipIcon(ip - vec2(0.006, 0.014), sDir, kEnv);\n        over(outCol, COL_SHADOW, shadowMask(dIcSh, 0.016) * capMask * 0.36);\n        float dIc = sdSkipIcon(ip - vec2(sDir * kEnv * 0.016, 0.0), sDir, kEnv);\n        vec3 icCol = mix(vec3(0.88, 0.87, 0.84), COL_CREAM, clamp(0.45 + hov * 0.55 + kEnv, 0.0, 1.0));\n        over(outCol, icCol, aaMask(dIc, px) * capMask);\n    }\n\n    // =================================================================\n    // 5. CENTER HERO PLAY / PAUSE MEDALLION (WEIGHTED PRECISION HUB)\n    // =================================================================\n    float symX   = (fwdEnv - backEnv) * 0.014;\n    float cLiftY = -0.010 * u_hover.y + 0.024 * u_press.y;\n    vec2 cPos = vec2(symX, cLiftY);\n    float cR = 0.428 * (1.0 + 0.018 * u_hover.y - 0.034 * u_press.y + togEnv * 0.018);\n\n    // Recessed circular bezel housing the center hub\n    float dCWell = length(p) - 0.484;\n    over(outCol, COL_WELL, aaMask(dCWell, px));\n\n    // Precision rotating cadence arcs inside bezel while Playing\n    if (m > 0.01) {\n        float arcSpan = 0.92 * m;\n        float dOrb1 = sdTaperArc(p, 0.458, 0.013,  t * 1.25,       arcSpan);\n        float dOrb2 = sdTaperArc(p, 0.458, 0.010,  t * 1.25 + PI,  arcSpan * 0.65);\n        over(outCol, COL_MARIGOLD, aaMask(dOrb1, px) * m * 0.92);\n        over(outCol, COL_CORAL,    aaMask(dOrb2, px) * m * 0.78);\n    }\n\n    // Directional drop shadow under center medallion\n    float dCSh = length(p - (cPos + shOff * (1.15 - u_press.y * 0.55))) - cR * 1.02;\n    over(outCol, COL_SHADOW, shadowMask(dCSh, 0.054) * 0.56);\n\n    // Extruded deep coral bottom cardstock lip\n    float dCLip = length(p - (cPos + vec2(0.0, 0.026 * (1.0 - u_press.y * 0.65)))) - cR;\n    over(outCol, COL_CORAL_DP, aaMask(dCLip, px));\n\n    // Main Studio Coral cardstock medallion face\n    float dCMain = length(p - cPos) - cR;\n    float cMask = aaMask(dCMain, px);\n    vec3 cFaceCol = mix(COL_CORAL_FC, COL_CORAL, clamp(0.32 + m * 0.52 + u_hover.y * 0.22, 0.0, 1.0));\n    over(outCol, cFaceCol, cMask);\n\n    // Subtle scored concentric precision hairline ring on medallion face\n    float dCGroove = abs(length(p - cPos) - cR * 0.82) - 0.0036;\n    over(outCol, COL_CREAM, aaMask(dCGroove, px) * cMask * (0.12 + 0.08 * m));\n\n    // Crisp upper-left die-cut bevel rim on center cap\n    float dCBev = length(p - (cPos + vec2(0.010, 0.018))) - (cR * 0.968);\n    float cBevMask = cMask * (1.0 - aaMask(dCBev, px * 1.35));\n    over(outCol, COL_CREAM, cBevMask * 0.30);\n\n    // Diagonal cream cardstock sheen gliding across center cap on toggle\n    if (togActive > 0.5) {\n        float shPos = mix(-0.68, 0.68, 1.0 - pow(max(1.0 - u_toggleT, 0.0001), 2.1));\n        float diag = (p.x - cPos.x) * 0.78 + (p.y - cPos.y) * 0.62;\n        float dSheen = abs(diag - shPos) - 0.048;\n        float shFade = sin(clamp(u_toggleT, 0.0, 1.0) * PI) * 0.26;\n        over(outCol, COL_CREAM, aaMask(dSheen, px * 2.2) * cMask * shFade);\n    }\n\n    // Morphing Play <-> Pause cut-paper icon\n    vec2 mp = p - cPos;\n    float iconScale = 1.0 + togEnv * 0.045 - u_press.y * 0.035;\n    vec2 mps = mp / max(iconScale, 0.1);\n\n    float dMorphSh = sdPlayPauseMorph(mps - vec2(0.010, 0.018), m);\n    over(outCol, COL_CORAL_DP, shadowMask(dMorphSh, 0.022) * cMask * 0.54);\n\n    // Subtle staggered Marigold edge-catch during morph\n    float lagM = clamp(m - u_toggleDir * togEnv * 0.16, 0.0, 1.0);\n    float dMorphMar = sdPlayPauseMorph(mps - vec2(-0.004, 0.008), lagM);\n    over(outCol, COL_MARIGOLD, aaMask(dMorphMar, px) * cMask * (0.42 + 0.45 * togEnv));\n\n    // Crisp top Cream Ivory cut-paper icon\n    float dMorphTop = sdPlayPauseMorph(mps, m);\n    over(outCol, COL_CREAM, aaMask(dMorphTop, px) * cMask);\n\n    gl_FragColor = outCol;\n}";

function renderPaperMediaDeckCanvas2D(ctx, w, h, u) {
            ctx.save();
            ctx.clearRect(0, 0, w, h);
            const cx = w * 0.5;
            const cy = h * 0.5;
            const unit = 0.5 * Math.min(w / 2.72, h / 0.88);
            const TAU = Math.PI * 2;
            const WING_X = 1.68;
            const m = Math.max(0, Math.min(1, u.morph));

            const circle = (x, y, r, col) => {
                ctx.fillStyle = col;
                ctx.beginPath();
                ctx.arc(cx + x * unit, cy + y * unit, Math.max(1, r * unit), 0, TAU);
                ctx.fill();
            };

            const roundRect = (x, y, bw, bh, rad, col) => {
                ctx.fillStyle = col;
                const rx = cx + (x - bw) * unit;
                const ry = cy + (y - bh) * unit;
                const rw = bw * 2 * unit;
                const rh = bh * 2 * unit;
                const rr = Math.min(rad * unit, rw * 0.5, rh * 0.5);
                ctx.beginPath();
                ctx.moveTo(rx + rr, ry);
                ctx.arcTo(rx + rw, ry, rx + rw, ry + rh, rr);
                ctx.arcTo(rx + rw, ry + rh, rx, ry + rh, rr);
                ctx.arcTo(rx, ry + rh, rx, ry, rr);
                ctx.arcTo(rx, ry, rx + rw, ry, rr);
                ctx.closePath();
                ctx.fill();
            };

            // Elongated connected chassis base
            roundRect(0, 0.025, WING_X + 0.02, 0.215, 0.195, '#1c1a16');
            circle(-WING_X, 0.025, 0.39, '#1c1a16');
            circle( WING_X, 0.025, 0.39, '#1c1a16');
            circle( 0.00,   0.025, 0.54, '#1c1a16');

            roundRect(0, 0, WING_X + 0.02, 0.215, 0.195, '#4a453b');
            circle(-WING_X, 0, 0.39, '#4a453b');
            circle( WING_X, 0, 0.39, '#4a453b');
            circle( 0.00,   0, 0.54, '#4a453b');

            // Recessed connecting track + calibration ticks
            roundRect(0, 0, WING_X, 0.068, 0.066, '#1c1a16');
            for (let side = -1; side <= 1; side += 2) {
                for (let i = 0; i < 6; i++) {
                    const tx = side * (0.62 + i * 0.115);
                    roundRect(tx, -0.114, 0.0065, 0.022, 0.003, '#7c7565');
                    roundRect(tx,  0.114, 0.0065, 0.022, 0.003, '#7c7565');
                }
            }
            if (m > 0.02) {
                ctx.globalAlpha = 0.45 * m;
                roundRect(0, 0, WING_X - 0.06, 0.016, 0.015, '#b0431d');
                ctx.globalAlpha = 1;
            }

            // Left & Right precision wing buttons
            for (let side = 0; side < 2; side++) {
                const sDir = side === 0 ? -1 : 1;
                const prs = side === 0 ? u.press[0] : u.press[2];
                const hov = side === 0 ? u.hover[0] : u.hover[2];
                const capX = sDir * WING_X;
                const capY = -0.009 * hov + 0.020 * prs;
                const capR = 0.312 * (1 + 0.018 * hov - 0.034 * prs);

                circle(sDir * WING_X, 0, 0.342, '#1c1a16');
                circle(capX, capY + 0.020, capR, hov > 0.2 ? '#7c2a12' : '#1c1a16');
                circle(capX, capY, capR, hov > 0.2 ? '#7c7565' : '#5b5549');

                // Skip icon: tailored triangle + vertical end-bar
                ctx.fillStyle = '#f4f1e7';
                const ox = capX - sDir * 0.024;
                ctx.beginPath();
                ctx.moveTo(cx + (ox + sDir * 0.066) * unit, cy + capY * unit);
                ctx.lineTo(cx + (ox - sDir * 0.056) * unit, cy + (capY - 0.082) * unit);
                ctx.lineTo(cx + (ox - sDir * 0.056) * unit, cy + (capY + 0.082) * unit);
                ctx.closePath();
                ctx.fill();
                roundRect(capX + sDir * 0.072, capY, 0.017, 0.082, 0.008, '#f4f1e7');
            }

            // Center Play/Pause medallion
            const cY = -0.010 * u.hover[1] + 0.024 * u.press[1];
            const cR = 0.428 * (1 + 0.018 * u.hover[1] - 0.034 * u.press[1]);
            circle(0, 0, 0.484, '#1c1a16');
            if (m > 0.02) {
                ctx.strokeStyle = '#d8b489';
                ctx.lineWidth = Math.max(2, 0.024 * unit);
                ctx.lineCap = 'round';
                ctx.beginPath();
                ctx.arc(cx, cy, 0.458 * unit, u.time * 1.25 - 0.85 * m, u.time * 1.25 + 0.85 * m);
                ctx.stroke();
            }
            circle(0, cY + 0.026, cR, '#7c2a12');
            circle(0, cY, cR, m > 0.5 ? '#b0431d' : '#a03a17');

            ctx.fillStyle = '#f4f1e7';
            if (m < 0.5) {
                ctx.beginPath();
                ctx.moveTo(cx + 0.154 * unit, cy + cY * unit);
                ctx.lineTo(cx - 0.086 * unit, cy + (cY - 0.132) * unit);
                ctx.lineTo(cx - 0.086 * unit, cy + (cY + 0.132) * unit);
                ctx.closePath();
                ctx.fill();
            } else {
                roundRect(-0.068, cY, 0.036, 0.132, 0.012, '#f4f1e7');
                roundRect( 0.068, cY, 0.036, 0.132, 0.012, '#f4f1e7');
            }
            ctx.restore();
        }

class WebGLPaperMediaDeck {
            constructor(container, options = {}) {
                this.host = typeof container === 'string' ? document.querySelector(container) : container;
                if (!this.host) throw new Error('WebGLPaperMediaDeck: container not found');

                this.playing = options.playing !== undefined ? Boolean(options.playing) : true;
                this.maxDpr = typeof options.maxDpr === 'number' ? options.maxDpr : 1.75;
                this.onToggle = typeof options.onToggle === 'function' ? options.onToggle : null;
                this.onBack = typeof options.onBack === 'function' ? options.onBack : null;
                this.onForward = typeof options.onForward === 'function' ? options.onForward : null;

                // Animated state
                this.time = 0;
                this.morphPos = this.playing ? 1 : 0;
                this.morphVel = 0;

                this.hoverTarget = [0, 0, 0];
                this.hoverVal = [0, 0, 0];

                this.pressPos = [0, 0, 0];
                this.pressVel = [0, 0, 0];
                this.activeDownZone = -1;

                this.backT = -1;
                this.fwdT = -1;
                this.toggleT = -1;
                this.toggleDir = this.playing ? 1 : -1;
                this.seed = 1.37;

                this.gl = null;
                this.program = null;
                this.buffer = null;
                this.locs = null;
                this.ctx2d = null;
                this.useWebGL = false;

                this._rafId = null;
                this._lastTime = 0;
                this._retries = 0;
                this._destroyed = false;
                this._paused = false;

                this._mountCanvas();
                this._bindEvents();
                this._resize();
                this.start();
            }

            _createStyledCanvas() {
                const c = document.createElement('canvas');
                c.setAttribute('aria-hidden', 'true');
                c.style.display = 'block';
                c.style.width = '100%';
                c.style.height = '100%';
                c.style.background = 'transparent';
                return c;
            }

            _mountCanvas() {
                this.host.innerHTML = '';
                this.canvas = this._createStyledCanvas();
                this.host.appendChild(this.canvas);

                if (this._initWebGL(this.canvas)) {
                    this.useWebGL = true;
                } else {
                    this.canvas = this._createStyledCanvas();
                    this.host.innerHTML = '';
                    this.host.appendChild(this.canvas);
                    this.ctx2d = this.canvas.getContext('2d');
                    this.useWebGL = false;
                }
            }

            _compileShader(gl, type, src) {
                const shader = gl.createShader(type);
                if (!shader) return null;
                gl.shaderSource(shader, src);
                gl.compileShader(shader);
                if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
                    gl.deleteShader(shader);
                    return null;
                }
                return shader;
            }

            _initWebGL(canvas) {
                try {
                    const opts = {
                        alpha: true,
                        premultipliedAlpha: true,
                        antialias: false,
                        depth: false,
                        stencil: false,
                        preserveDrawingBuffer: false,
                        powerPreference: 'default'
                    };

                    let gl = null;
                    const names = ['webgl', 'webgl2', 'experimental-webgl'];
                    for (let i = 0; i < names.length && !gl; i++) {
                        try { gl = canvas.getContext(names[i], opts); } catch (_) { gl = null; }
                    }
                    if (!gl) {
                        try { gl = canvas.getContext('webgl'); } catch (_) { gl = null; }
                    }
                    if (!gl || (gl.isContextLost && gl.isContextLost())) return false;

                    const vs = this._compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SOURCE);
                    const fs = this._compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SOURCE);
                    if (!vs || !fs) return false;

                    const program = gl.createProgram();
                    if (!program) return false;
                    gl.attachShader(program, vs);
                    gl.attachShader(program, fs);
                    gl.linkProgram(program);
                    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
                        gl.deleteProgram(program);
                        return false;
                    }

                    const buffer = gl.createBuffer();
                    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
                    gl.bufferData(
                        gl.ARRAY_BUFFER,
                        new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
                        gl.STATIC_DRAW
                    );

                    const aPos = gl.getAttribLocation(program, 'a_position');
                    if (aPos < 0) return false;

                    gl.useProgram(program);
                    gl.enableVertexAttribArray(aPos);
                    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
                    gl.disable(gl.BLEND);
                    gl.clearColor(0, 0, 0, 0);

                    this.gl = gl;
                    this.program = program;
                    this.buffer = buffer;
                    this.locs = {
                        u_vp:        gl.getUniformLocation(program, 'u_vp'),
                        u_time:      gl.getUniformLocation(program, 'u_time'),
                        u_morph:     gl.getUniformLocation(program, 'u_morph'),
                        u_hover:     gl.getUniformLocation(program, 'u_hover'),
                        u_press:     gl.getUniformLocation(program, 'u_press'),
                        u_backT:     gl.getUniformLocation(program, 'u_backT'),
                        u_fwdT:      gl.getUniformLocation(program, 'u_fwdT'),
                        u_toggleT:   gl.getUniformLocation(program, 'u_toggleT'),
                        u_toggleDir: gl.getUniformLocation(program, 'u_toggleDir'),
                        u_seed:      gl.getUniformLocation(program, 'u_seed')
                    };

                    this._onContextLost = (e) => {
                        e.preventDefault();
                        this.useWebGL = false;
                        if (!this._destroyed) {
                            this.canvas = this._createStyledCanvas();
                            this.host.innerHTML = '';
                            this.host.appendChild(this.canvas);
                            this.ctx2d = this.canvas.getContext('2d');
                            this._resize();
                        }
                    };
                    canvas.addEventListener('webglcontextlost', this._onContextLost, false);
                    return true;
                } catch (_) {
                    return false;
                }
            }

            // Convert pointer client coordinates into shader logical space and hit-test buttons
            _hitTest(clientX, clientY) {
                const rect = this.host.getBoundingClientRect();
                if (rect.width <= 0 || rect.height <= 0) return -1;
                const unit = 0.5 * Math.min(rect.width / 2.72, rect.height / 0.88);
                const px = (clientX - (rect.left + rect.width * 0.5)) / unit;
                const py = (clientY - (rect.top + rect.height * 0.5)) / unit;

                // Center Play/Pause medallion
                if (Math.hypot(px, py) <= 0.52) return 1;
                // Left Back wing
                if (Math.hypot(px + 1.68, py) <= 0.44) return 0;
                // Right Forward wing
                if (Math.hypot(px - 1.68, py) <= 0.44) return 2;
                return -1;
            }

            _bindEvents() {
                this._onResize = () => this._resize();
                this._onVisibility = () => {
                    if (document.hidden) {
                        this.stop();
                    } else if (!this._destroyed && !this._paused) {
                        this.start();
                    }
                };

                window.addEventListener('resize', this._onResize);
                document.addEventListener('visibilitychange', this._onVisibility);
                if (typeof ResizeObserver !== 'undefined') {
                    this._ro = new ResizeObserver(this._onResize);
                    this._ro.observe(this.host);
                }

                this._onPointerMove = (e) => {
                    const zone = this._hitTest(e.clientX, e.clientY);
                    if (e.pointerType === 'mouse' || e.pointerType === 'pen') {
                        this.hoverTarget[0] = zone === 0 ? 1 : 0;
                        this.hoverTarget[1] = zone === 1 ? 1 : 0;
                        this.hoverTarget[2] = zone === 2 ? 1 : 0;
                        this.host.style.cursor = zone >= 0 ? 'pointer' : 'default';
                    }
                };

                this._onPointerLeave = () => {
                    this.hoverTarget[0] = 0;
                    this.hoverTarget[1] = 0;
                    this.hoverTarget[2] = 0;
                    this.activeDownZone = -1;
                    this.host.style.cursor = 'default';
                };

                this._onPointerDown = (e) => {
                    const zone = this._hitTest(e.clientX, e.clientY);
                    this.activeDownZone = zone;
                    if (zone >= 0) {
                        this.pressVel[zone] += 7.5;
                    }
                };

                this._onPointerUp = (e) => {
                    const zone = this._hitTest(e.clientX, e.clientY);
                    const started = this.activeDownZone;
                    this.activeDownZone = -1;
                    if (zone >= 0 && zone === started) {
                        if (zone === 0) this.triggerBack();
                        else if (zone === 1) this.togglePlay();
                        else if (zone === 2) this.triggerForward();
                    }
                };

                this._onKeyDown = (e) => {
                    if (e.key === ' ' || e.key === 'Enter') {
                        e.preventDefault();
                        this.togglePlay();
                    } else if (e.key === 'ArrowLeft') {
                        e.preventDefault();
                        this.triggerBack();
                    } else if (e.key === 'ArrowRight') {
                        e.preventDefault();
                        this.triggerForward();
                    }
                };

                this.host.addEventListener('pointermove', this._onPointerMove);
                this.host.addEventListener('pointerleave', this._onPointerLeave);
                this.host.addEventListener('pointerdown', this._onPointerDown);
                this.host.addEventListener('pointerup', this._onPointerUp);
                this.host.addEventListener('keydown', this._onKeyDown);
            }

            /* Public: the atlas calls this when the player bar is revealed or a
               breakpoint moves the deck, so a canvas built before layout gets
               its real pixel size without waiting for a window resize. */
            resize() {
                this._resize();
            }

            _resize() {
                const rect = this.host.getBoundingClientRect();
                const dpr = Math.min(window.devicePixelRatio || 1, this.maxDpr);
                const w = Math.max(64, Math.round(rect.width * dpr));
                const h = Math.max(32, Math.round(rect.height * dpr));
                if (this.canvas.width !== w || this.canvas.height !== h) {
                    this.canvas.width = w;
                    this.canvas.height = h;
                    if (this.useWebGL && this.gl) {
                        this.gl.viewport(0, 0, w, h);
                    }
                }
                /* No layout yet (hidden bar, font still loading, a sheet
                   animating open): try once on the next frame and once after
                   the bar has settled, then give up quietly. */
                if (rect.width < 8 && this._retries < 6) {
                    this._retries += 1;
                    setTimeout(() => { if (!this._destroyed) this._resize(); }, this._retries < 3 ? 16 : 90);
                } else {
                    this._retries = 0;
                }
            }

            setPlaying(isPlaying) {
                if (this._destroyed) return;
                const next = Boolean(isPlaying);
                if (next === this.playing) return;
                this.playing = next;
                this.toggleDir = this.playing ? 1 : -1;
                this.toggleT = 0.0;
                this.pressVel[1] = 8.2;
                if (this.onToggle) this.onToggle(this.playing);
            }

            togglePlay() {
                this.setPlaying(!this.playing);
            }

            triggerBack() {
                if (this._destroyed) return;
                this.backT = 0.0;
                this.pressVel[0] = 9.0;
                this.seed = ((this.seed + 1.618) % 9.7) + 0.3;
                if (this.onBack) this.onBack();
            }

            triggerForward() {
                if (this._destroyed) return;
                this.fwdT = 0.0;
                this.pressVel[2] = 9.0;
                this.seed = ((this.seed + 1.618) % 9.7) + 0.3;
                if (this.onForward) this.onForward();
            }

            /* Groundwave: the deck idles with the player bar instead of burning
               frames behind a hidden bar. */
            pause() {
                this._paused = true;
                this.stop();
            }

            resume() {
                this._paused = false;
                if (!document.hidden) this.start();
            }

            start() {
                if (this._destroyed || this._rafId !== null || this._paused) return;
                this._lastTime = performance.now();
                this._rafId = requestAnimationFrame((now) => this._tick(now));
            }

            stop() {
                if (this._rafId !== null) {
                    cancelAnimationFrame(this._rafId);
                    this._rafId = null;
                }
            }

            _tick(now) {
                this._rafId = null;
                if (this._destroyed) return;

                const dt = Math.min(0.05, Math.max(0.001, (now - this._lastTime) / 1000));
                this._lastTime = now;
                this.time += dt;

                // Weighted, crisply damped Play <-> Pause icon morph
                const morphTarget = this.playing ? 1.0 : 0.0;
                const mForce = (morphTarget - this.morphPos) * 260;
                this.morphVel += (mForce - this.morphVel * 25.0) * dt;
                this.morphPos += this.morphVel * dt;

                // Smooth hover + tactile weighted spring press per zone (0: Back, 1: Center, 2: Forward)
                for (let i = 0; i < 3; i++) {
                    this.hoverVal[i] += (this.hoverTarget[i] - this.hoverVal[i]) * Math.min(1, dt * 13);
                    const pTarget = this.activeDownZone === i ? 0.85 : 0.0;
                    const pForce = (pTarget - this.pressPos[i]) * 310;
                    this.pressVel[i] += (pForce - this.pressVel[i] * 24.0) * dt;
                    this.pressPos[i] += this.pressVel[i] * dt;
                }

                // Advance active kick / toggle pulse clocks
                if (this.backT >= 0) {
                    this.backT += dt * 1.85;
                    if (this.backT >= 1.0) this.backT = -1;
                }
                if (this.fwdT >= 0) {
                    this.fwdT += dt * 1.85;
                    if (this.fwdT >= 1.0) this.fwdT = -1;
                }
                if (this.toggleT >= 0) {
                    this.toggleT += dt * 1.65;
                    if (this.toggleT >= 1.0) this.toggleT = -1;
                }

                if (this.useWebGL && this.gl) {
                    const gl = this.gl;
                    const L = this.locs;
                    gl.clear(gl.COLOR_BUFFER_BIT);
                    gl.uniform2f(L.u_vp, this.canvas.width, this.canvas.height);
                    gl.uniform1f(L.u_time, this.time);
                    gl.uniform1f(L.u_morph, this.morphPos);
                    gl.uniform3f(L.u_hover, this.hoverVal[0], this.hoverVal[1], this.hoverVal[2]);
                    gl.uniform3f(L.u_press, this.pressPos[0], this.pressPos[1], this.pressPos[2]);
                    gl.uniform1f(L.u_backT, this.backT);
                    gl.uniform1f(L.u_fwdT, this.fwdT);
                    gl.uniform1f(L.u_toggleT, this.toggleT);
                    gl.uniform1f(L.u_toggleDir, this.toggleDir);
                    gl.uniform1f(L.u_seed, this.seed);
                    gl.drawArrays(gl.TRIANGLES, 0, 6);
                } else if (this.ctx2d) {
                    renderPaperMediaDeckCanvas2D(this.ctx2d, this.canvas.width, this.canvas.height, {
                        time: this.time,
                        morph: this.morphPos,
                        hover: this.hoverVal,
                        press: this.pressPos
                    });
                }

                this._rafId = requestAnimationFrame((t) => this._tick(t));
            }

            destroy() {
                this._destroyed = true;
                this.stop();
                if (this._ro) this._ro.disconnect();
                window.removeEventListener('resize', this._onResize);
                document.removeEventListener('visibilitychange', this._onVisibility);
                this.host.removeEventListener('pointermove', this._onPointerMove);
                this.host.removeEventListener('pointerleave', this._onPointerLeave);
                this.host.removeEventListener('pointerdown', this._onPointerDown);
                this.host.removeEventListener('pointerup', this._onPointerUp);
                this.host.removeEventListener('keydown', this._onKeyDown);
                if (this.gl) {
                    try {
                        if (this.buffer) this.gl.deleteBuffer(this.buffer);
                        if (this.program) this.gl.deleteProgram(this.program);
                    } catch (_) { /* ignore */ }
                    this.gl = null;
                }
            }
        }

if (typeof window !== "undefined") window.WebGLPaperMediaDeck = WebGLPaperMediaDeck;

})();
