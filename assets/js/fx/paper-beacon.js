/* Groundwave — on-air beacon — one dot, harmonic paper rings
   Adapted from the studio cardstock module: retinted to the atlas palette
   (paper, ink, one signal accent) and wrapped as a browser-only IIFE.
   The module body below is the original, unchanged apart from colour. */

(function () {
/**
 * WebGLPaperBeaconRings — Complete Standalone Effect (Transparent Canvas)
 * Direct 60 FPS WebGL cut-paper beacon dot with sculpted harmonic rings,
 * tapered orbital arcs, crest glints, click surge, and Canvas 2D fallback.
 *
 * Usage:
 *   const beacon = new WebGLPaperBeaconRings("#myBeacon", { speed: 1.0 });
 *   beacon.emitSurge();
 */

const VERTEX_SHADER_SOURCE = "attribute vec2 a_position;\nvoid main() {\n    gl_Position = vec4(a_position, 0.0, 1.0);\n}";

const FRAGMENT_SHADER_SOURCE = "#ifdef GL_FRAGMENT_PRECISION_HIGH\nprecision highp float;\n#else\nprecision mediump float;\n#endif\n\nuniform vec2  u_vp;      // Physical canvas size in pixels\nuniform float u_time;    // Continuous 60 FPS clock (seconds)\nuniform float u_hover;   // 0..1 pointer hover presence\nuniform float u_recoil;  // Elastic dot recoil impulse on surge\nuniform float u_surge;   // 0..1 active surge progress (-1 inactive)\nuniform float u_seed;    // Variation seed for surge sparks\n\nconst float PI  = 3.14159265359;\nconst float TAU = 6.28318530718;\n\n// Grain-free Studio Coral flat-cut cardstock palette\nconst vec3 COL_SHADOW   = vec3(0.070, 0.062, 0.050);\nconst vec3 COL_SLATE_DK = vec3(0.180, 0.169, 0.145); // ##2e2b25\nconst vec3 COL_SLATE_MD = vec3(0.110, 0.102, 0.086); // ##1c1a16\nconst vec3 COL_CORAL_DP = vec3(0.400, 0.140, 0.060); // ##66240f\nconst vec3 COL_CORAL_FC = vec3(0.545, 0.190, 0.075); // ##8b3013\nconst vec3 COL_CORAL    = vec3(0.690, 0.263, 0.114); // ##b0431d\nconst vec3 COL_TANG     = vec3(0.788, 0.396, 0.180); // ##c9652e\nconst vec3 COL_MARIGOLD = vec3(0.847, 0.706, 0.537); // ##d8b489\nconst vec3 COL_CREAM    = vec3(0.957, 0.945, 0.906); // ##f4f1e7\n\nmat2 rot2(float a) {\n    float c = cos(a);\n    float s = sin(a);\n    return mat2(c, -s, s, c);\n}\n\nfloat hash11(float n) {\n    return fract(sin(n * 127.1 + 311.7) * 43758.5453123);\n}\n\n// Premultiplied Porter-Duff source-over composite\nvoid over(inout vec4 dst, vec3 col, float alpha) {\n    float a = clamp(alpha, 0.0, 1.0);\n    dst.rgb = col * a + dst.rgb * (1.0 - a);\n    dst.a   = a + dst.a * (1.0 - a);\n}\n\n// Analytical anti-aliased fill from signed distance\nfloat aaMask(float d, float px) {\n    return 1.0 - smoothstep(-px * 0.85, px * 0.85, d);\n}\n\n// Soft directional cardstock drop shadow mask\nfloat shadowMask(float d, float blur) {\n    float b = max(blur, 0.002);\n    return 1.0 - smoothstep(-b * 0.2, b, d);\n}\n\n// Exact SDF for a crisp diamond / rhombus\nfloat sdDiamond(vec2 p, vec2 b) {\n    vec2 q = abs(p);\n    return (q.x / max(b.x, 0.0001) + q.y / max(b.y, 0.0001) - 1.0) * min(b.x, b.y) * 0.7071;\n}\n\n// Exact SDF for a rounded box\nfloat sdRoundBox(vec2 p, vec2 b, float r) {\n    vec2 q = abs(p) - b + vec2(r);\n    return length(max(q, vec2(0.0))) + min(max(q.x, q.y), 0.0) - r;\n}\n\n// Fast polar-repeated tapered orbital arc SDF using precomputed r and ang\nfloat sdOrbitalArcsFast(float r, float ang, float radius, float thickness, float count, float rotAngle, float fillFrac) {\n    float sector = TAU / count;\n    float folded = mod(ang - rotAngle + sector * 0.5, sector) - sector * 0.5;\n    float halfSpan = sector * 0.5 * fillFrac;\n    float spanRatio = clamp(abs(folded) / max(halfSpan, 0.001), 0.0, 1.0);\n    float taper = mix(1.0, 0.24, spanRatio * spanRatio);\n    float clampedAng = clamp(folded, -halfSpan, halfSpan);\n    vec2 q = vec2(r * cos(folded), r * sin(folded));\n    vec2 c = vec2(radius * cos(clampedAng), radius * sin(clampedAng));\n    return length(q - c) - thickness * taper;\n}\n\nvoid main() {\n    vec2 vpSafe = max(u_vp, vec2(1.0));\n    float minDim = min(vpSafe.x, vpSafe.y);\n    // Centered aspect-corrected coordinates in [-1, +1] along shortest axis\n    vec2 p = (gl_FragCoord.xy - 0.5 * vpSafe) / (0.5 * minDim);\n    p.y = -p.y; // +Y downward for consistent top-left cardstock lighting\n    float px = 2.0 / minDim;\n\n    float rLen = length(p);\n    // Fast outer circular cull\n    if (rLen > 1.04) {\n        gl_FragColor = vec4(0.0);\n        return;\n    }\n\n    vec2 dir = p / max(rLen, 0.0001);\n    float ang = atan(p.y, p.x);\n    vec2 shadowOff = vec2(0.011, 0.020);\n    // First-order analytical radial shadow projection (avoids re-running trig)\n    float shProj = dot(dir, shadowOff);\n    float rSh = rLen - shProj;\n    float rShSoft = rLen - shProj * 0.65;\n\n    vec4 outCol = vec4(0.0);\n    float t = u_time;\n\n    // =================================================================\n    // 1. WARM NEAR-FIELD HARMONIC GLOW (grain-free, subtle depth)\n    // =================================================================\n    if (rLen < 0.78) {\n        float auraWave = 0.5 + 0.5 * sin(rLen * 20.0 - t * 3.8);\n        float auraEnv = exp(-rLen * rLen * 5.2) * (0.09 + 0.04 * u_hover);\n        over(outCol, mix(COL_CORAL_FC, COL_MARIGOLD, 0.32), auraEnv * (0.70 + 0.30 * auraWave));\n    }\n\n    // =================================================================\n    // 2. THREE STAGGERED SCULPTED CUT-PAPER HARMONIC RINGS\n    //    Single harmonic evaluation per ring + radial bounding culls\n    // =================================================================\n    const float PERIOD = 3.2;\n    float dotPulse = 0.0;\n\n    for (int i = 0; i < 3; i++) {\n        float fi = float(i);\n        float age = fract(t / PERIOD + fi / 3.0);\n        float spinDir = (i == 1) ? -1.0 : 1.0;\n\n        // Smooth ballistic expansion (crisp launch, silky float-out)\n        float easeOut = 1.0 - pow(max(1.0 - age, 0.0001), 2.45);\n        float baseR = mix(0.145, 0.90, easeOut);\n\n        // Smooth birth & fade envelope\n        float birth = smoothstep(0.0, 0.09, age);\n        float fade  = 1.0 - smoothstep(0.55, 1.0, age);\n        float alpha = birth * fade;\n\n        // Couple subtle central dot breathing to each newly emitted ring\n        dotPulse += exp(-age * 15.0) * 0.55;\n\n        if (alpha > 0.004) {\n            float phase = t * 1.25 + fi * 2.1;\n\n            // --- Sculpted 3-tier cut-paper ribbon (culled to radial band) ---\n            if (abs(rLen - baseR) < 0.115) {\n                float halfW = mix(0.025, 0.0085, easeOut);\n                float sculptEnv = sin(clamp(age, 0.0, 1.0) * PI);\n                float warp =\n                      0.022 * sin(3.0 * ang + phase * 1.9 * spinDir)\n                    + 0.011 * cos(5.0 * ang - phase * 1.35 * spinDir + 1.1)\n                    + 0.008 * sin(2.0 * ang + phase * 2.4 * spinDir + 2.2);\n                float targetR = baseR + warp * sculptEnv * (0.45 + 0.55 * baseR);\n                float wMod = 0.76 + 0.36 * (0.5 + 0.5 * sin(3.0 * ang - phase * 2.1 * spinDir + 0.5));\n                float localHW = halfW * wMod;\n\n                // Layer A: Leading Marigold cut-paper crest + directional shadow\n                float rMar = targetR + 0.013;\n                float dMarSh = abs(rSh - rMar) - localHW * 0.92;\n                over(outCol, COL_SHADOW, shadowMask(dMarSh, 0.024) * alpha * 0.30);\n                float dMar = abs(rLen - rMar) - localHW * 0.82;\n                over(outCol, COL_MARIGOLD, aaMask(dMar, px) * alpha * 0.84);\n\n                // Layer B: Mid Tangerine offset ribbon\n                float dTan = abs(rLen - (targetR + 0.004)) - localHW * 0.90;\n                over(outCol, COL_TANG, aaMask(dTan, px) * alpha * 0.92);\n\n                // Layer C: Primary Studio Coral cardstock ring + inner lip shadow\n                float rCor = targetR - 0.006;\n                float dCorSh = abs(rShSoft - rCor) - localHW;\n                over(outCol, COL_CORAL_DP, shadowMask(dCorSh, 0.015) * alpha * 0.42);\n                float dCor = abs(rLen - rCor) - localHW;\n                over(outCol, COL_CORAL, aaMask(dCor, px) * alpha * 0.97);\n\n                // Crisp Cream Ivory leading-edge catch filament while young\n                float filAlpha = (1.0 - smoothstep(0.0, 0.58, age)) * birth * 0.80;\n                if (filAlpha > 0.01) {\n                    float dFil = abs(rLen - (rMar + localHW * 0.55)) - 0.0024;\n                    over(outCol, COL_CREAM, aaMask(dFil, px) * filAlpha);\n                }\n            }\n\n            // --- Counter-rotating tapered orbital arcs (culled to arc band) ---\n            float arcAge = clamp((age - 0.05) / 0.95, 0.0, 1.0);\n            if (arcAge > 0.01) {\n                float arcEase = 1.0 - pow(max(1.0 - arcAge, 0.0001), 2.05);\n                float arcR = mix(0.20, 0.93, arcEase);\n                if (abs(rLen - arcR) < 0.065) {\n                    float arcThick = mix(0.0125, 0.0040, arcEase);\n                    float arcCount = (i == 1) ? 5.0 : 4.0;\n                    float arcRot = -spinDir * (t * (0.50 + 0.12 * fi) + fi * 1.35);\n                    float fillFrac = mix(0.42, 0.24, arcEase);\n                    float arcAlpha = smoothstep(0.0, 0.12, arcAge) * (1.0 - smoothstep(0.60, 1.0, arcAge));\n\n                    float dArcSh = sdOrbitalArcsFast(rShSoft, ang, arcR, arcThick, arcCount, arcRot, fillFrac);\n                    over(outCol, COL_SHADOW, shadowMask(dArcSh, 0.016) * arcAlpha * 0.28);\n\n                    float dArc = sdOrbitalArcsFast(rLen, ang, arcR, arcThick, arcCount, arcRot, fillFrac);\n                    vec3 arcCol = (i == 1) ? COL_CREAM : mix(COL_MARIGOLD, COL_CREAM, 0.38);\n                    over(outCol, arcCol, aaMask(dArc, px) * arcAlpha * 0.86);\n                }\n            }\n\n            // --- 3 Analytical crest glint diamonds riding wave peaks ---\n            float nodeR = baseR + 0.026;\n            if (abs(rLen - nodeR) < 0.055) {\n                float nodeAlpha = sin(clamp(age, 0.0, 1.0) * PI) * (1.0 - smoothstep(0.66, 1.0, age));\n                if (nodeAlpha > 0.02) {\n                    float nSize = mix(0.022, 0.0085, easeOut);\n                    for (int k = 0; k < 3; k++) {\n                        float fk = float(k);\n                        float nAng = (fk * TAU / 3.0) - phase * 0.64 * spinDir + 0.52;\n                        vec2 nPos = vec2(cos(nAng), sin(nAng)) * nodeR;\n                        vec2 delta = p - nPos;\n                        if (dot(delta, delta) < 0.0022) {\n                            vec2 np = rot2(-nAng) * delta;\n                            float dNode = sdDiamond(np, vec2(nSize * 1.45, nSize * 0.76));\n                            over(outCol, COL_CREAM, aaMask(dNode, px) * nodeAlpha * 0.92);\n                        }\n                    }\n                }\n            }\n        }\n    }\n\n    // =================================================================\n    // 3. INTERACTIVE OVERDRIVE SURGE WAVE + 8 TUMBLING PAPER SPARKS\n    // =================================================================\n    if (u_surge >= 0.0 && u_surge < 1.0) {\n        float st = u_surge;\n        float sEase = 1.0 - pow(max(1.0 - st, 0.0001), 3.0);\n        float sFade = 1.0 - smoothstep(0.46, 1.0, st);\n        float sR = mix(0.14, 0.96, sEase);\n\n        // Scalloped 6-lobe shockwave crest (culled to surge band)\n        if (abs(rLen - sR) < 0.12) {\n            float sW = mix(0.034, 0.0065, sEase);\n            float sWarp = 0.028 * sin(6.0 * ang + st * 7.2) * (1.0 - st);\n            float dSSh = abs(rSh - (sR + sWarp)) - sW;\n            float dS2  = abs(rLen - (sR - 0.024 - sWarp * 0.55)) - sW * 0.62;\n            float dS1  = abs(rLen - (sR + sWarp)) - sW;\n            over(outCol, COL_SHADOW, shadowMask(dSSh, 0.024) * sFade * 0.34);\n            over(outCol, COL_CORAL, aaMask(dS2, px) * sFade * 0.92);\n            over(outCol, mix(COL_CREAM, COL_MARIGOLD, st), aaMask(dS1, px) * sFade * 0.98);\n        }\n\n        // 8 Radial tumbling cut-paper spark chips (each distance-culled)\n        float sparkDrag = 1.0 - exp(-st * 4.2);\n        float sparkFade = 1.0 - smoothstep(0.50, 1.0, st);\n        if (sparkFade > 0.01) {\n            for (int j = 0; j < 8; j++) {\n                float fj = float(j);\n                float h1 = hash11(fj * 3.7 + u_seed * 5.1);\n                float h2 = hash11(fj * 7.3 + u_seed * 9.7);\n                float sAng = (fj / 8.0) * TAU + (h1 - 0.5) * 0.30 + st * (0.42 * (h2 - 0.5));\n                float dist = mix(0.16, 0.72 + h1 * 0.22, sparkDrag);\n                vec2 spPos = vec2(cos(sAng), sin(sAng)) * dist;\n                vec2 delta = p - spPos;\n                if (dot(delta, delta) < 0.0024) {\n                    float flip = max(0.28, abs(cos(st * 8.5 + h2 * TAU)));\n                    vec2 lp = rot2(-(sAng + st * 3.6)) * delta;\n                    lp.x /= flip;\n                    vec2 sz = (h2 > 0.45) ? vec2(0.025, 0.010) : vec2(0.016, 0.016);\n                    float dChip = sdRoundBox(lp, sz * mix(1.1, 0.45, st), 0.0045);\n                    vec3 chipCol = (h1 < 0.33) ? COL_CREAM : ((h1 < 0.66) ? COL_MARIGOLD : COL_CORAL);\n                    over(outCol, chipCol, aaMask(dChip, px) * sparkFade * 0.96);\n                }\n            }\n        }\n    }\n\n    // =================================================================\n    // 4. CENTRAL LAYERED CUT-PAPER BEACON DOT (always crisp on top)\n    // =================================================================\n    if (rLen < 0.30) {\n        float breathe = 1.0 + 0.052 * dotPulse + 0.045 * u_hover + u_recoil * 0.18;\n        float dotR = 0.142 * breathe;\n\n        // Soft directional drop shadow beneath dot\n        float dDotSh = length(p - shadowOff * 1.15) - dotR * 1.06;\n        over(outCol, COL_SHADOW, shadowMask(dDotSh, 0.052) * 0.54);\n\n        // Outer matte dark slate collar + subtle rim\n        float dCollar = rLen - (dotR * 1.18);\n        over(outCol, COL_SLATE_DK, aaMask(dCollar, px));\n        float dCollarRim = abs(dCollar + 0.003) - 0.0028;\n        over(outCol, COL_SLATE_MD, aaMask(dCollarRim, px) * 0.85);\n\n        // Extruded deep coral bottom lip\n        float dLip = length(p - vec2(0.0, 0.014)) - dotR;\n        over(outCol, COL_CORAL_DP, aaMask(dLip, px));\n\n        // Main Studio Coral cardstock disc\n        float dMain = rLen - dotR;\n        float mainMask = aaMask(dMain, px);\n        over(outCol, COL_CORAL, mainMask);\n\n        // Crisp upper-left die-cut bevel crescent\n        float dBevel = length(p - vec2(0.007, 0.012)) - (dotR * 0.96);\n        float bevelMask = mainMask * (1.0 - aaMask(dBevel, px * 1.3));\n        over(outCol, COL_CREAM, bevelMask * 0.30);\n\n        // Inner Tangerine & Marigold concentric cut-paper heart\n        float dInner1 = length(p - vec2(0.0, -0.004)) - (dotR * 0.66);\n        over(outCol, COL_TANG, aaMask(dInner1, px));\n\n        float dInner2 = length(p - vec2(0.0, -0.007)) - (dotR * 0.43);\n        over(outCol, COL_MARIGOLD, aaMask(dInner2, px));\n\n        // Breathing Cream Ivory core pip\n        float coreScale = 0.21 + 0.05 * dotPulse + clamp(u_recoil, 0.0, 1.0) * 0.08;\n        float dCore = length(p - vec2(0.0, -0.010)) - (dotR * coreScale);\n        over(outCol, COL_CREAM, aaMask(dCore, px));\n    }\n\n    gl_FragColor = outCol;\n}";

function renderPaperBeaconCanvas2D(ctx, w, h, u) {
            ctx.save();
            ctx.clearRect(0, 0, w, h);
            const cx = w * 0.5;
            const cy = h * 0.5;
            const scale = Math.min(w, h) * 0.5;
            const t = u.time;
            const TAU = Math.PI * 2;
            const PERIOD = 3.2;

            const strokeSculpted = (baseR, lineW, phase, age, spinDir, col, alpha) => {
                if (alpha <= 0.005) return;
                const env = Math.sin(Math.min(1, Math.max(0, age)) * Math.PI);
                ctx.save();
                ctx.globalAlpha = alpha;
                ctx.strokeStyle = col;
                ctx.lineWidth = Math.max(1, lineW * scale * 2);
                ctx.beginPath();
                const steps = 64;
                for (let s = 0; s <= steps; s++) {
                    const a = (s / steps) * TAU;
                    const warp = 0.022 * Math.sin(3 * a + phase * 1.9 * spinDir)
                        + 0.011 * Math.cos(5 * a - phase * 1.35 * spinDir + 1.1)
                        + 0.008 * Math.sin(2 * a + phase * 2.4 * spinDir + 2.2);
                    const rr = (baseR + warp * env * (0.45 + 0.55 * baseR)) * scale;
                    const x = cx + Math.cos(a) * rr;
                    const y = cy + Math.sin(a) * rr;
                    if (s === 0) ctx.moveTo(x, y);
                    else ctx.lineTo(x, y);
                }
                ctx.closePath();
                ctx.stroke();
                ctx.restore();
            };

            let dotPulse = 0;
            for (let i = 0; i < 3; i++) {
                const age = ((t / PERIOD) + i / 3) % 1;
                const spinDir = i === 1 ? -1 : 1;
                const easeOut = 1 - Math.pow(1 - age, 2.45);
                const baseR = 0.145 + (0.90 - 0.145) * easeOut;
                const birth = Math.min(1, age / 0.09);
                const fade = age > 0.55 ? 1 - (age - 0.55) / 0.45 : 1;
                const alpha = birth * fade;
                dotPulse += Math.exp(-age * 15) * 0.55;
                if (alpha > 0.005) {
                    const hw = 0.025 + (0.0085 - 0.025) * easeOut;
                    const phase = t * 1.25 + i * 2.1;
                    strokeSculpted(baseR + 0.013, hw * 0.82, phase, age, spinDir, '#d8b489', alpha * 0.84);
                    strokeSculpted(baseR + 0.004, hw * 0.90, phase, age, spinDir, '#c96a3a', alpha * 0.92);
                    strokeSculpted(baseR - 0.006, hw, phase, age, spinDir, '#b0431d', alpha * 0.97);

                    const arcCount = i === 1 ? 5 : 4;
                    const arcRot = -spinDir * (t * (0.50 + 0.12 * i) + i * 1.35);
                    const sector = TAU / arcCount;
                    const span = sector * 0.32;
                    ctx.save();
                    ctx.globalAlpha = alpha * 0.84;
                    ctx.strokeStyle = i === 1 ? '#f4f1e7' : '#d8b489';
                    ctx.lineWidth = Math.max(1.2, (0.013 - 0.0085 * easeOut) * scale * 2);
                    ctx.lineCap = 'round';
                    for (let a = 0; a < arcCount; a++) {
                        const start = arcRot + a * sector - span * 0.5;
                        ctx.beginPath();
                        ctx.arc(cx, cy, (0.20 + 0.73 * easeOut) * scale, start, start + span);
                        ctx.stroke();
                    }
                    ctx.restore();
                }
            }

            if (u.surge >= 0 && u.surge < 1) {
                const st = u.surge;
                const se = 1 - Math.pow(1 - st, 3);
                const sf = st > 0.46 ? 1 - (st - 0.46) / 0.54 : 1;
                ctx.save();
                ctx.globalAlpha = sf * 0.95;
                ctx.strokeStyle = '#f4f1e7';
                ctx.lineWidth = Math.max(1.5, (0.034 - 0.0275 * se) * scale * 2);
                ctx.beginPath();
                ctx.arc(cx, cy, (0.14 + 0.82 * se) * scale, 0, TAU);
                ctx.stroke();
                ctx.restore();
            }

            const dotR = 0.142 * (1 + 0.052 * dotPulse + 0.045 * u.hover + u.recoil * 0.18) * scale;
            const fillDisc = (ox, oy, rad, col) => {
                ctx.fillStyle = col;
                ctx.beginPath();
                ctx.arc(cx + ox * scale, cy + oy * scale, Math.max(1, rad), 0, TAU);
                ctx.fill();
            };
            fillDisc(0, 0, dotR * 1.18, '#4a453b');
            fillDisc(0, 0.014, dotR, '#7c2a12');
            fillDisc(0, 0, dotR, '#b0431d');
            fillDisc(0, -0.004, dotR * 0.66, '#c96a3a');
            fillDisc(0, -0.007, dotR * 0.43, '#d8b489');
            fillDisc(0, -0.010, dotR * 0.22, '#f4f1e7');
            ctx.restore();
        }

class WebGLPaperBeaconRings {
            constructor(container, options = {}) {
                this.host = typeof container === 'string' ? document.querySelector(container) : container;
                if (!this.host) throw new Error('WebGLPaperBeaconRings: container not found');

                this.speed = typeof options.speed === 'number' ? options.speed : 1.0;
                this.interactive = options.interactive !== false;
                this.phaseOffset = typeof options.phaseOffset === 'number' ? options.phaseOffset : 0;
                this.maxDpr = typeof options.maxDpr === 'number' ? options.maxDpr : 1.75;

                this.time = this.phaseOffset;
                this.hoverTarget = 0;
                this.hoverVal = 0;
                this.recoilPos = 0;
                this.recoilVel = 0;
                this.surge = -1;
                this.seed = 1.42;

                this.gl = null;
                this.program = null;
                this.buffer = null;
                this.locs = null;
                this.ctx2d = null;
                this.useWebGL = false;

                this._rafId = null;
                this._lastTime = 0;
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
                    // Replace with a clean 2D canvas if WebGL is unavailable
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
                        u_vp:     gl.getUniformLocation(program, 'u_vp'),
                        u_time:   gl.getUniformLocation(program, 'u_time'),
                        u_hover:  gl.getUniformLocation(program, 'u_hover'),
                        u_recoil: gl.getUniformLocation(program, 'u_recoil'),
                        u_surge:  gl.getUniformLocation(program, 'u_surge'),
                        u_seed:   gl.getUniformLocation(program, 'u_seed')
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

                if (this.interactive) {
                    this._onEnter = (e) => {
                        if (e.pointerType === 'mouse' || e.pointerType === 'pen') this.hoverTarget = 1;
                    };
                    this._onLeave = () => { this.hoverTarget = 0; };
                    this._onClick = () => { this.emitSurge(); };
                    this._onKeyDown = (e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            this.emitSurge();
                        }
                    };
                    this.host.addEventListener('pointerenter', this._onEnter);
                    this.host.addEventListener('pointerleave', this._onLeave);
                    this.host.addEventListener('click', this._onClick);
                    this.host.addEventListener('keydown', this._onKeyDown);
                }
            }

            /* Public, so the atlas can re-measure after the player bar appears
               or a breakpoint resizes the dot. */
            resize() {
                this._resize();
            }

            _resize() {
                const rect = this.host.getBoundingClientRect();
                const dpr = Math.min(window.devicePixelRatio || 1, this.maxDpr);
                const w = Math.max(32, Math.round(rect.width * dpr));
                const h = Math.max(32, Math.round(rect.height * dpr));
                if (this.canvas.width !== w || this.canvas.height !== h) {
                    this.canvas.width = w;
                    this.canvas.height = h;
                    if (this.useWebGL && this.gl) {
                        this.gl.viewport(0, 0, w, h);
                    }
                }
            }

            emitSurge() {
                if (this._destroyed) return;
                this.surge = 0.0;
                this.recoilVel = 4.2;
                this.seed = ((this.seed + 1.618) % 9.7) + 0.3;
            }

            /* Groundwave: the beacon is only lit while the station is on air, so
               the loop has to survive a deliberate stop across tab switches. */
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

                this.time += dt * this.speed;
                this.hoverVal += (this.hoverTarget - this.hoverVal) * Math.min(1, dt * 10);

                // Damped spring for elastic dot recoil on surge
                const force = -this.recoilPos * 210;
                this.recoilVel += (force - this.recoilVel * 14.5) * dt;
                this.recoilPos += this.recoilVel * dt;

                if (this.surge >= 0) {
                    this.surge += dt * 1.15;
                    if (this.surge >= 1.0) this.surge = -1;
                }

                if (this.useWebGL && this.gl) {
                    const gl = this.gl;
                    const L = this.locs;
                    gl.clear(gl.COLOR_BUFFER_BIT);
                    gl.uniform2f(L.u_vp, this.canvas.width, this.canvas.height);
                    gl.uniform1f(L.u_time, this.time);
                    gl.uniform1f(L.u_hover, this.hoverVal);
                    gl.uniform1f(L.u_recoil, this.recoilPos);
                    gl.uniform1f(L.u_surge, this.surge);
                    gl.uniform1f(L.u_seed, this.seed);
                    gl.drawArrays(gl.TRIANGLES, 0, 6);
                } else if (this.ctx2d) {
                    renderPaperBeaconCanvas2D(this.ctx2d, this.canvas.width, this.canvas.height, {
                        time: this.time,
                        hover: this.hoverVal,
                        recoil: this.recoilPos,
                        surge: this.surge,
                        seed: this.seed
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
                if (this.interactive) {
                    this.host.removeEventListener('pointerenter', this._onEnter);
                    this.host.removeEventListener('pointerleave', this._onLeave);
                    this.host.removeEventListener('click', this._onClick);
                    this.host.removeEventListener('keydown', this._onKeyDown);
                }
                if (this.gl) {
                    try {
                        if (this.buffer) this.gl.deleteBuffer(this.buffer);
                        if (this.program) this.gl.deleteProgram(this.program);
                    } catch (_) { /* ignore */ }
                    this.gl = null;
                }
            }
        }

if (typeof window !== "undefined") window.WebGLPaperBeaconRings = WebGLPaperBeaconRings;

})();
