// XP VJ — Sand: a live, playable version of sand-mandala's sand.py (a top-down sand mandala: funnels lay coloured
// sand on a dark plate, it gets stirred, a void swallows it, and it all blasts back out).
//
// The sand is the original's: a height field with an angle of repose and a colour per grain, lit from the upper
// left. The original renders 30 seconds offline on a timeline; here the same steps run as shaders on the graphics
// card, forever, and everything the timeline decided is a control:
//   - the plate is a turntable. The funnels hang still over it, so the spin (speed, direction, brake, scratching it
//     with the mouse) turns their paths into spirographs, and a still funnel draws a ring.
//   - the sand: which colours pour and how they take turns, the grain, how much, how wide a line.
//   - the pattern: the paths the funnels trace (rose, Lissajous, spiral, billiard, rings), how many funnels, how
//     many times the plate repeats (the original is 4 with mirrors), how far out they reach.
//   - the stir (the original's chaotic vortices), a twist (the middle turns faster than the rim), a slosh, and wear
//     (old sand blows away, so the plate never fills up for good).
//   - the ending is a pad: hold Void and the sand falls into the centre while the plate goes black; let go and it
//     blasts back out in its own colours and leaves a clean plate.
//   - audio: bass swells the pour, kicks jolt the plate, hats raise glitter.
//   - hands: the mouse scratches the deck, pours, or draws in the sand with a finger (repeated by the symmetry);
//     the desktop's ghost cursors are fingers too.
//
// Layout of this file: the shaders, the GL plumbing, one simulation step, the picture, then the page side (views,
// pointer, perform controls, the show definition).
(() => {
  if (!window.SHOWS) return;
  const N = 768, RAD = N / 2;            // the plate: N×N texels, a disc of radius RAD
  const Q = RAD / 480;                   // the original's quadrant is 480 px; its pixel constants are scaled by this
  const OUT = 1024;                      // the finished picture (square); windows frame it their own way
  const KOUT = OUT / 2 / (RAD * 1.045);  // picture pixels per plate texel (leaves room for the platter's rim)
  const DT = 1 / 60, TAU = Math.PI * 2;
  const BLAST_N = 420000, BLAST_LEN = 1.75;
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const lerp = (a, b, k) => a + (b - a) * k;
  const smooth = (a, b, v) => { const u = clamp((v - a) / (b - a), 0, 1); return u * u * (3 - 2 * u); };
  const now = () => performance.now();

  // =====================================================================================================
  // SHADERS. State texture: rgb = the colour of the top grain, a = the height of the sand.
  // =====================================================================================================
  const HEAD = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
uint hu(uint x) { x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15; x *= 0x846ca68bu; x ^= x >> 16; return x; }
float h1(uint x) { return float(hu(x) >> 8) * (1. / 16777216.); }
uint seed2(ivec2 p, uint s) { return hu(uint(p.x) * 0x9e3779b1u + hu(uint(p.y) * 0x85ebca77u + s)); }
vec2 gauss(float a, float b) { return sqrt(-2. * log(max(a, 1e-6))) * vec2(cos(6.2831853 * b), sin(6.2831853 * b)); }
vec2 rot(vec2 v, float a) { float c = cos(a), s = sin(a); return vec2(c * v.x - s * v.y, s * v.x + c * v.y); }
float vnoise(vec2 p) {
  ivec2 i = ivec2(floor(p)); vec2 f = fract(p); f = f * f * (3. - 2. * f);
  float a = h1(seed2(i, 7u)), b = h1(seed2(i + ivec2(1, 0), 7u)), c = h1(seed2(i + ivec2(0, 1), 7u)), d = h1(seed2(i + ivec2(1, 1), 7u));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
`;
  const VS_QUAD = HEAD + `void main() { gl_Position = vec4(vec2((gl_VertexID << 1) & 2, gl_VertexID & 2) * 2. - 1., 0., 1.); }`;

  // Pour: every vertex is a grain. It lands near the funnel's path this step (uA → uB, in plate texels from the
  // centre), and every instance is one of the symmetry's copies. Drawn twice: heights add, then colours replace.
  const VS_POUR = HEAD + `
uniform vec2 uA, uB; uniform vec3 uCol, uCol2; uniform float uSig, uVol, uTone, uFleck, uN, uSize;
uniform uint uSeed; uniform int uSym, uMirror, uPass;
flat out vec4 vC;
void main() {
  uint b = hu(uint(gl_VertexID) * 0x9e3779b1u + hu(uSeed));
  vec2 p = mix(uA, uB, h1(b)) + uSig * (h1(b + 1u) < .035 ? 3. : 1.) * gauss(h1(b + 2u), h1(b + 3u));
  int k = uMirror == 1 ? gl_InstanceID >> 1 : gl_InstanceID;
  if (uMirror == 1 && (gl_InstanceID & 1) == 1) p.y = -p.y;
  p = rot(p, 6.2831853 * float(k) / float(uSym));
  float tone = 1. + uTone * gauss(h1(b + 4u), h1(b + 5u)).x, roll = h1(b + 6u);
  if (roll < .03) tone *= .45; else if (roll > .985) tone *= 1.35;
  vC = vec4((h1(b + 7u) < uFleck ? uCol2 : uCol) * max(tone, .1), .5 * uVol * (.6 + .8 * h1(b + 8u)));
  gl_Position = vec4((floor(p + uN * .5) + .5) / uN * 2. - 1., 0., 1.);
  gl_PointSize = uPass == 0 ? 3. : uSize;
}`;
  const FS_POUR = HEAD + `
uniform int uPass; uniform float uSize, uEdge; uniform uint uSeed;
flat in vec4 vC; out vec4 o;
void main() {
  vec2 d = abs(gl_PointCoord - .5) * 3.;
  bool ex = d.x >= .5, ey = d.y >= .5;
  if (uPass == 0) { o = vec4(0., 0., 0., vC.a * (ex ? .25 : .5) * (ey ? .25 : .5)); return; }
  if (uSize > 2.5 && uEdge < 1.5) {   // a grain colours its own texel and about half of the four beside it
    if (ex && ey) discard;
    if ((ex || ey) && h1(seed2(ivec2(gl_FragCoord.xy), uSeed)) > uEdge) discard;
  }
  o = vec4(vC.rgb, 0.);
}`;

  // Avalanche: any neighbour pair steeper than the angle of repose evens out, and moving sand carries its colour.
  const FS_RELAX = HEAD + `
uniform sampler2D uS; uniform float uK, uSlope; uniform uint uFrame;
out vec4 o;
const ivec2 OFS[8] = ivec2[8](ivec2(1, 0), ivec2(-1, 0), ivec2(0, 1), ivec2(0, -1), ivec2(1, 1), ivec2(-1, -1), ivec2(1, -1), ivec2(-1, 1));
void main() {
  ivec2 ij = ivec2(gl_FragCoord.xy), top = textureSize(uS, 0) - 1;
  vec4 s = texelFetch(uS, ij, 0);
  float h = s.a, d = 0., best = 0.; vec3 c = s.rgb;
  uint sd = seed2(ij, uFrame);
  for (int i = 0; i < 8; i++) {
    ivec2 q = ij + OFS[i];
    if (q.x < 0 || q.y < 0 || q.x > top.x || q.y > top.y) continue;
    vec4 n = texelFetch(uS, q, 0);
    float diff = h - n.a, over = abs(diff) - uSlope * (i < 4 ? 1. : 1.414);
    if (over <= 0.) continue;
    float f = uK * (i < 4 ? 1. : .5) * over;
    if (diff > 0.) { d -= f; continue; }
    d += f;
    if (f > best && (h < .04 || h1(sd + uint(i)) < min(.35, f * .35))) { best = f; c = n.rgb; }
  }
  o = vec4(c, clamp(h + d, 0., 9.));
}`;

  // Everything that moves sand that is already down: the stir, the twist, the pull into the void, fingers, the
  // rake, wear, and the edge of the plate. Heights are filtered; colour stays nearest-grain so it never muddies.
  const FS_MOVE = HEAD + `
uniform sampler2D uS; uniform float uRad, uQ, uTwist, uSuck, uVoid, uWear, uRake, uJit;
uniform vec4 uStir; uniform int uSym, uMirror; uniform uint uFrame;
uniform vec2 uBrA[4], uBrB[4]; uniform float uBrR[4];
out vec4 o;
const vec4 MA = vec4(1., 1., 2., 1.), MR = vec4(1., 2., 1., 3.);
vec2 fold(vec2 q) {
  if (uSym <= 1 && uMirror == 0) return q;
  float w = 6.2831853 / float(uSym), a = mod(atan(q.y, q.x), w);
  if (uMirror == 1 && a > w * .5) a = w - a;
  return length(q) * vec2(cos(a), sin(a));
}
void main() {
  ivec2 ij = ivec2(gl_FragCoord.xy), top = textureSize(uS, 0) - 1;
  vec2 p = gl_FragCoord.xy - uRad; float r = length(p);
  if (r > uRad - .5) { o = vec4(0.); return; }
  vec2 er = r > 1e-3 ? p / r : vec2(1., 0.), et = vec2(-er.y, er.x);
  float phi = atan(p.y, p.x);
  // the stir: overlapping vortices that keep the plate's symmetry
  vec2 v = vec2(0.);
  if (dot(abs(uStir), vec4(1.)) > 0.) {
    float reach = .69 * uRad, core = exp(-(r * r) / (reach * reach)), S = float(max(uSym, 2));
    for (int i = 0; i < 4; i++) {
      float am = S * MA[i], kr = 3.14159265 * MR[i] / uRad;
      float g = sin(kr * r) * core, dg = (kr * cos(kr * r) - 2. * r / (reach * reach) * sin(kr * r)) * core;
      float norm = uRad / max(2. * am * MR[i], 3.14159265 * MR[i]);
      v += uStir[i] * norm * (am * cos(am * phi) * g / max(r, 1.) * er - sin(am * phi) * dg * et);
    }
    v *= smoothstep(0., 30. * uQ, r);
  }
  float stirred = length(v);
  // the twist: the middle turns faster than the rim
  vec2 src = rot(p, -uTwist * exp(-pow(r / (.5 * uRad), 2.)));
  stirred += length(src - p);
  src -= v;
  // the void: falls faster toward the middle, unevenly, so the sand tears into streaks
  if (uSuck > 0.) {
    float F = 180. * uQ, tear = (vnoise(p / (22. * uQ) + 50.) - .5) * 3.4;
    src += er * uSuck * (.35 + .65 * F / (r + F)) * clamp(1. + .25 * tear, .7, 1.6);
  }
  vec4 s;
  if (distance(src, p) < .02) s = texelFetch(uS, ij, 0);
  else if (length(src) > uRad - 1.) s = vec4(0.);
  else {
    vec2 f = src + uRad - .5; ivec2 i0 = ivec2(floor(f)); vec2 fr = f - vec2(i0);
    ivec2 a = clamp(i0, ivec2(0), top), b = clamp(i0 + 1, ivec2(0), top);
    float h = mix(mix(texelFetch(uS, a, 0).a, texelFetch(uS, ivec2(b.x, a.y), 0).a, fr.x),
                  mix(texelFetch(uS, ivec2(a.x, b.y), 0).a, texelFetch(uS, b, 0).a, fr.x), fr.y);
    uint sd = seed2(ij, uFrame);
    vec2 jit = uJit * stirred * gauss(h1(sd), h1(sd + 1u));
    s = vec4(texelFetch(uS, clamp(ivec2(floor(src + jit + uRad)), ivec2(0), top), 0).rgb, max(h, 0.));
  }
  float h = s.a * uWear;
  if (uVoid > 0.) h *= smoothstep(uVoid - 3., uVoid, r);
  if (uRake > 0.) h *= 1. + .85 * uRake * sin(r / (13. * uQ) * 6.2831853);
  // fingers: push the sand out of a groove and up into a ridge beside it
  vec2 pf = fold(p);
  for (int i = 0; i < 4; i++) {
    float R = uBrR[i]; if (R <= 0.) continue;
    vec2 a = fold(uBrA[i]), b = fold(uBrB[i]);
    if (distance(a, b) > distance(uBrA[i], uBrB[i]) + 1.) a = b;   // the stroke crossed a mirror line
    vec2 ab = b - a, ap = pf - a;
    float d = length(ap - ab * clamp(dot(ap, ab) / max(dot(ab, ab), 1e-4), 0., 1.));
    float moved = min(1., length(ab) * .5);
    float h0 = h;
    h *= smoothstep(R * .45, R, d);
    h += min(h0, 2.) * .5 * moved * exp(-pow((d - R * 1.3) / (R * .3), 2.));
  }
  o = vec4(s.rgb, min(h, 9.));
}`;

  // The blast: grains picked from the sand as it stood when the void opened, flung out from the centre along the
  // direction they came from, streaked along this step's travel.
  const VS_BLAST = HEAD + `
uniform sampler2D uG; uniform float uTau, uDt, uRad, uQ;
flat out vec4 vC;
void main() {
  uint b = hu(uint(gl_VertexID >> 1) * 0x9e3779b1u + 17u);
  float a = 6.2831853 * h1(b), rr = sqrt(h1(b + 1u)) * uRad;
  vec2 dir = vec2(cos(a), sin(a));
  vec4 s = texelFetch(uG, ivec2(dir * rr + uRad), 0);
  float dur = mix(1., 1.7, h1(b + 4u));
  gl_PointSize = 1.; vC = vec4(s.rgb, 1.2);
  if (s.a < .15 + 1.3 * h1(b + 2u) || uTau >= dur) { gl_Position = vec4(3., 3., 0., 1.); return; }
  float reach = 720. * uQ + .25 * rr + h1(b + 3u) * 120. * uQ;
  float t = (gl_VertexID & 1) == 1 ? uTau : max(uTau - uDt, 0.), u = 1. - t / dur;
  gl_Position = vec4(dir * reach * (1. - u * u) / uRad, 0., 1.);
}`;
  const FS_BLAST = HEAD + `flat in vec4 vC; out vec4 o; void main() { o = vC; }`;

  // The light needs the heights softened twice: a little (the lumps the light catches) and a lot (where a pile
  // stands over its surroundings, for the shade around it).
  const FS_LUMPY = HEAD + `
uniform sampler2D uS; out vec4 o;
void main() {
  ivec2 ij = ivec2(gl_FragCoord.xy), top = textureSize(uS, 0) - 1; float a = 0.;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++)
    a += texelFetch(uS, clamp(ij + ivec2(x, y), ivec2(0), top), 0).a * (x == 0 ? 2. : 1.) * (y == 0 ? 2. : 1.);
  o = vec4(a / 16.);
}`;
  const FS_FAR = HEAD + `
uniform sampler2D uT; uniform vec2 uStep, uRes; out vec4 o;
void main() {
  vec2 uv = gl_FragCoord.xy / uRes; float a = 0., ws = 0.;
  for (int j = -6; j <= 6; j++) { float w = exp(-.5 * float(j * j) / 7.84); a += w * texture(uT, uv + uStep * float(j)).r; ws += w; }
  o = vec4(a / ws);
}`;

  // The picture: the plate under its sand, turned to the deck's angle, lit from the upper left of the screen.
  const FS_LIGHT = HEAD + `
uniform sampler2D uS, uL, uF;
uniform float uN, uRad, uQ, uOut, uK, uTheta, uPlate, uFront, uFlash, uVoid, uSpark, uLook, uGlow;
uniform vec2 uShA, uShB;
out vec4 o;
const vec3 LIGHT = vec3(-.56, -.52, .66);
const vec3 TABLE = vec3(.028, .028, .034);
void main() {
  vec2 w = (vec2(gl_FragCoord.x, uOut - gl_FragCoord.y) - uOut * .5) / uK;   // plate texels from the centre, y down
  float rw = length(w);
  // the slosh: the middle slides like liquid in a dish, the rim stays put and the outer sand lags behind
  float fall = exp(-(rw * rw) / (90000. * uQ * uQ)) * (1. - smoothstep(.7 * uRad, .98 * uRad, rw));
  vec2 p = rot(w - mix(uShA, uShB, clamp(rw / uRad, 0., 1.)) * fall, -uTheta);
  float r = length(p);
  if (r > uRad) {   // the platter's rim, with its ring of strobe dots, and the table
    float e = (r - uRad) / (uRad * .04);
    vec3 c = TABLE;
    if (e < 1.) {
      float dots = step(.5, fract(atan(p.y, p.x) * 28.6479)) * step(.3, e) * step(e, .7);
      vec3 rim = vec3(.06 + .1 * dots) + .09 * pow(max(0., dot(normalize(w), -normalize(LIGHT.xy))), 3.);
      c = mix(rim * (.4 + .6 * uPlate), TABLE, smoothstep(.85, 1., e));
    }
    o = vec4(c, 1.); return;
  }
  vec2 t = p + uRad, uv = t / uN; float px = 1. / uN;
  ivec2 ij = clamp(ivec2(floor(t)), ivec2(0), ivec2(int(uN) - 1));
  vec4 s = texelFetch(uS, ij, 0); float h = s.a;
  float lum = texture(uL, uv).r, far = texture(uF, uv).r;
  // static grain tooth lives on the plate and only shows where there is sand on it
  float tx = (h1(seed2(ij + ivec2(1, 0), 3u)) - h1(seed2(ij - ivec2(1, 0), 3u))) * 1.6;
  float ty = (h1(seed2(ij + ivec2(0, 1), 3u)) - h1(seed2(ij - ivec2(0, 1), 3u))) * 1.6;
  float gx = .425 * (texture(uL, uv + vec2(px, 0.)).r - texture(uL, uv - vec2(px, 0.)).r) + tx * .30;
  float gy = .425 * (texture(uL, uv + vec2(0., px)).r - texture(uL, uv - vec2(0., px)).r) + ty * .30;
  vec2 lp = rot(LIGHT.xy, -uTheta);
  float len = length(LIGHT), lt = clamp((-gx * lp.x - gy * lp.y + LIGHT.z) / sqrt(gx * gx + gy * gy + 1.), 0., 1.3) / LIGHT.z;
  float cover = smoothstep(.12, 1.1, h);
  float occl = clamp(1. - .055 * max(far - h, 0.), .4, 1.);
  float shade = texture(uL, uv + rot(vec2(-3., -3.) * uQ, -uTheta) * px).r - lum;
  occl *= clamp(1. - .09 * max(shade - .9, 0.), .55, 1.);
  float lit = (.42 + .62 * lt) * occl;
  float glint = h1(seed2(ij, 5u)) > uSpark ? clamp(lt - .85, 0., 1.) * 1.1 : 0.;
  float alpha = clamp((cover - h1(seed2(ij, 9u)) * .55) / .45, 0., 1.);
  float ground = 1. - .35 * clamp(far, 0., 1.);
  // the plate: brushed dark metal with a spindle hole
  float brush = (vnoise(p * vec2(1. / 34., 1. / 1.5) / uQ) - .5) * 3.4;
  vec3 plate = vec3(1.03, 1., .98) * (.074 + .0065 * brush) * (.9 + .22 * clamp((-w.x - w.y) / (2. * uRad), -1., 1.));
  plate *= 1. - (1. - smoothstep(8.5 * uQ, 11. * uQ, r)) * .96;
  plate += exp(-pow((r - 12. * uQ) / (1.6 * uQ), 2.)) * vec3(.12, .10, .07);
  plate *= uPlate;
  if (uFront >= 0.) plate *= 1. - smoothstep(uFront - 120. * uQ, uFront, r);   // it comes back behind the blast
  // blacklight: the sand glows in its own colour over a violet plate
  vec3 c = s.rgb;
  if (uLook > 0.) {
    c = mix(c, clamp(mix(vec3(dot(c, vec3(.3, .5, .2))), c, 1.5) * 1.15, 0., 1.4), uLook);
    lit = mix(lit, (.5 + .62 * lt) * occl, uLook);
    plate = mix(plate, plate * vec3(.55, .3, 1.9), uLook);
  }
  vec3 col = plate * ground * (1. - alpha) + (c * lit + glint * cover) * alpha;
  col *= 1. + uGlow * alpha;
  if (uFlash >= 0.) col += exp(-uFlash / .09) * exp(-pow(rw / ((150. + 900. * uFlash) * uQ), 2.)) * vec3(1., .86, .62);
  if (uVoid > 0.) col *= smoothstep(uVoid - 6. * uQ, uVoid + 10. * uQ, r);
  o = vec4(col, 1.);
}`;

  // =====================================================================================================
  // GL — made on first use, never at script load. G.state: idle → ready | failed | lost.
  // =====================================================================================================
  const G = { state: 'idle', msg: '', cv: null, gl: null, prog: {}, S: [], cur: 0, snap: null, lumpy: null, farA: null, farB: null };
  function glInit() {
    if (!G.cv) {
      G.cv = document.createElement('canvas'); G.cv.width = G.cv.height = OUT;
      G.cv.addEventListener('webglcontextlost', e => { e.preventDefault(); G.state = 'lost'; G.msg = 'Waiting for the graphics card…'; });
      G.cv.addEventListener('webglcontextrestored', () => { G.state = 'idle'; });
    }
    const gl = G.gl = G.cv.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    const fail = msg => { G.state = 'failed'; G.msg = msg; console.warn('sand:', msg); };
    if (!gl) return fail('The sand needs WebGL 2');
    if (!gl.getExtension('EXT_color_buffer_float')) return fail('The sand needs float textures');
    const f32 = !!gl.getExtension('EXT_float_blend');   // heights add up by blending; without this they are kept in half floats
    const compile = (name, vs, fs) => {
      const sh = (t, src) => { const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) console.error(`sand: ${name} shader:`, gl.getShaderInfoLog(s)); return s; };
      const p = gl.createProgram();
      gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) console.error(`sand: ${name} link:`, gl.getProgramInfoLog(p));
      return { p, u: {} };
    };
    G.prog = {
      pour: compile('pour', VS_POUR, FS_POUR), relax: compile('relax', VS_QUAD, FS_RELAX), move: compile('move', VS_QUAD, FS_MOVE),
      blast: compile('blast', VS_BLAST, FS_BLAST), lumpy: compile('lumpy', VS_QUAD, FS_LUMPY), far: compile('far', VS_QUAD, FS_FAR), light: compile('light', VS_QUAD, FS_LIGHT),
    };
    const target = (w, h, ifmt, type, filter) => {
      const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, ifmt, w, h, 0, gl.RGBA, type, null);
      for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, filter], [gl.TEXTURE_MAG_FILTER, filter], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
      const fbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      return { tex, fbo, w, h, ok };
    };
    const state = () => (f32 ? target(N, N, gl.RGBA32F, gl.FLOAT, gl.NEAREST) : target(N, N, gl.RGBA16F, gl.HALF_FLOAT, gl.NEAREST));
    G.S = [state(), state()]; G.cur = 0; G.snap = state();
    G.lumpy = target(N, N, gl.RGBA16F, gl.HALF_FLOAT, gl.LINEAR);
    G.farA = target(N / 4, N / 4, gl.RGBA16F, gl.HALF_FLOAT, gl.LINEAR); G.farB = target(N / 4, N / 4, gl.RGBA16F, gl.HALF_FLOAT, gl.LINEAR);
    if (![...G.S, G.snap, G.lumpy, G.farA, G.farB].every(t => t.ok) && !gl.isContextLost()) return fail('The sand needs float textures it can draw into');
    gl.bindVertexArray(gl.createVertexArray());
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND);
    G.state = 'ready'; G.msg = '';
    sim.mode = 'run'; sim.warm = 150;
  }
  // use(program, target, { uniform: value }) — numbers are floats unless the name is listed in INTS / UINTS
  const INTS = new Set(['uSym', 'uMirror', 'uPass', 'uS', 'uL', 'uF', 'uG', 'uT']), UINTS = new Set(['uSeed', 'uFrame']);
  function use(pr, tgt, U) {
    const gl = G.gl;
    gl.useProgram(pr.p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, tgt ? tgt.fbo : null);
    gl.viewport(0, 0, tgt ? tgt.w : OUT, tgt ? tgt.h : OUT);
    for (const k in U) {
      const loc = pr.u[k] ??= gl.getUniformLocation(pr.p, k), v = U[k];
      if (loc == null) continue;
      if (typeof v === 'number') { if (INTS.has(k)) gl.uniform1i(loc, v); else if (UINTS.has(k)) gl.uniform1ui(loc, v >>> 0); else gl.uniform1f(loc, v); }
      else if (v.length === 2) gl.uniform2fv(loc, v); else if (v.length === 3) gl.uniform3fv(loc, v); else if (k === 'uBrR') gl.uniform1fv(loc, v); else if (k === 'uBrA' || k === 'uBrB') gl.uniform2fv(loc, v); else gl.uniform4fv(loc, v);
    }
  }
  const bind = (unit, t) => { const gl = G.gl; gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t.tex); };
  const quad = () => G.gl.drawArrays(G.gl.TRIANGLES, 0, 3);
  const cur = () => G.S[G.cur], flip = () => { G.cur ^= 1; };
  function pass(pr, U) { bind(0, cur()); use(pr, G.S[G.cur ^ 1], { uS: 0, ...U }); quad(); flip(); }   // current state → the other one
  function clearState() { const gl = G.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, cur().fbo); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); }

  // =====================================================================================================
  // THE SAND: colours, grains and the paths the funnels trace
  // =====================================================================================================
  const C = {
    indigo: [.09, .15, .52], teal: [.04, .58, .60], saffron: [.98, .62, .08], vermilion: [.86, .17, .11], magenta: [.74, .11, .42], cream: [.97, .92, .80], gold: [.95, .76, .28],
    chalk: [.9, .9, .88], black: [.045, .045, .055], ash: [.46, .46, .5], coal: [.28, .05, .04], sky: [.12, .38, .8], foam: [.58, .86, .86],
  };
  const SETS = {
    classic: [C.indigo, C.teal, C.saffron, C.vermilion, C.magenta, C.cream, C.gold],
    ember: [C.vermilion, C.saffron, C.coal, C.gold, C.cream],
    ocean: [C.indigo, C.teal, C.sky, C.foam, C.cream],
    neon: [[1, .1, .7], [.1, .95, 1], [.6, .3, 1], [.3, 1, .5], [1, .9, .2]],
    bone: [C.cream, C.ash, C.black, C.chalk],
    indigo: [C.indigo], teal: [C.teal], saffron: [C.saffron], vermilion: [C.vermilion], magenta: [C.magenta], cream: [C.cream], gold: [C.gold], chalk: [C.chalk], black: [C.black],
  };
  const SAND_NAMES = {
    classic: 'Monastery colours take turns (original)', ember: 'Ember colours take turns', ocean: 'Ocean colours take turns', neon: 'Neon colours take turns', bone: 'Bone and ink take turns',
    indigo: 'Indigo', teal: 'Teal', saffron: 'Saffron', vermilion: 'Vermilion', magenta: 'Magenta', cream: 'Cream', gold: 'Gold', chalk: 'Chalk white', black: 'Black sand',
  };
  // tone: how much grains differ in brightness; edge: how much of a grain's surround takes its colour (2 = all of it)
  const GRAINS = {
    fine: { tone: .16, edge: .5, vol: 1, rate: 1, fleck: 0 },
    coarse: { tone: .3, edge: 2, vol: 1.7, rate: .6, fleck: 0 },
    speckled: { tone: .2, edge: .5, vol: 1, rate: 1, fleck: .28 },
  };
  const tri = (v, n) => { v = Math.abs(v) % (2 * n); return v > n ? 2 * n - v : v; };   // reflect v into [0, n]
  // Paths in units of the plate's radius, from the original's layers (its pixels over 480). v picks a variant.
  const ROSE = [[285, 150, 4, 1.05, 0], [285, 175, 4, 1.45, .35], [140, 95, 8, .82, 0], [380, 72, 12, .72, .2], [315, 150, 8, .62, .39], [205, 118, 4, 1.1, .78], [400, 44, 8, .75, 0]];
  const LISS = [[470, 430, 2.3, 3.1, .4, 1.1], [405, 405, 2.1, 2.8, 0, .8], [300, 440, 3.1, 1.7, 1.3, .2], [220, 220, 1.3, 3.7, .7, 2.1]];
  const SPIRAL = [[5.1, 4, 7.2, 0], [3.7, 6, 9.5, .5], [6.3, 3, 5.6, .25], [4.4, 8, 11, .75]];
  const BILLIARD = [[232, 232, 60, 300], [300, 150, 0, 150], [180, 310, 200, 40], [330, 90, 120, 260]];
  const RINGS = [.62, .34, .86, .16];
  const PATHS = {
    rose(t, v) { const [r0, r1, k, w, ph] = ROSE[v % ROSE.length], a = w * t + ph, r = (r0 + r1 * Math.cos(k * a)) / 480; return [r * Math.cos(a), r * Math.sin(a)]; },
    liss(t, v) { const [ax, ay, fx, fy, px, py] = LISS[v % LISS.length]; return [ax / 480 * .72 * Math.sin(fx * t + px), ay / 480 * .72 * Math.sin(fy * t + py)]; },
    spiral(t, v) { const [w, k, per, ph] = SPIRAL[v % SPIRAL.length], u = tri(t / per + ph, 1), a = w * t, r = (.02 + .8 * u) * (1 + .18 * Math.cos(k * a)); return [r * Math.cos(a), r * Math.sin(a)]; },
    billiard(t, v) { const [vx, vy, x0, y0] = BILLIARD[v % BILLIARD.length]; return [tri((x0 + vx * t) / 480, .69), tri((y0 + vy * t) / 480, .69)]; },
    rings(t, v) { const r = RINGS[v % RINGS.length] + .05 * Math.sin(t * .23 + v * 2), a = v * 2.4; return [r * Math.cos(a), r * Math.sin(a)]; },
  };
  const KINDS = Object.keys(PATHS);
  const SIG = [6.5, 6.0, 4.2, 3.6], RATE = [420, 520, 340, 300];   // the original's line widths (px) and grains per frame
  const STIR_PERIODS = [5.1, 6.7, 4.3, 7.9], STIR_PHASES = [0, 2.4, 4.8, 1.2];

  // =====================================================================================================
  // ONE STEP OF THE SIMULATION
  // =====================================================================================================
  let def = null;
  const P = () => def.P, M = () => def.M;
  const AE = window.AudioEngine;
  const bpm = () => (AE && AE.bpm) || 120;
  const sim = { mode: 'run', frame: 0, t: 0, pathT: 0, suckT: 0, tau: 0, warm: 0, turn: 0, shape: 0, prev: [], rake: 0 };
  const deck = { theta: 0, omega: 0, pending: 0, brake: false };
  const act = { burst: 0, whisk: false, wind: false, pump: 0, lift: false, light: false, lightK: 0, punch: 0, joltPrev: 0 };
  const hand = { on: false, down: false, wx: 0, wy: 0, ang: 0, seen: 0 };   // the mouse, in plate texels from the centre of the picture
  const fingers = [];                                                      // this step's fingers: { id, x, y, r } in the same coordinates
  const fingerPrev = new Map();
  const toPlate = (x, y, th) => { const c = Math.cos(-th), s = Math.sin(-th); return [c * x - s * y, s * x + c * y]; };
  const copies = p => Math.max(1, +p.sym) * (p.mirror ? 2 : 1);
  const colourSet = p => SETS[p.sand] || SETS.classic;

  function pourOne(j, a, b, col, col2, sig, rate, gr, p) {
    const gl = G.gl, n = copies(p), want = rate / n, count = Math.floor(want) + (Math.random() < want % 1 ? 1 : 0);
    if (count <= 0) return;
    const U = { uA: a, uB: b, uCol: col, uCol2: col2, uSig: sig, uVol: 3.4 * .42 * gr.vol, uTone: gr.tone, uFleck: gr.fleck, uN: N, uSize: 3, uEdge: gr.edge,
      uSeed: sim.frame * 16 + j, uSym: Math.max(1, +p.sym), uMirror: p.mirror ? 1 : 0 };
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.colorMask(false, false, false, true);
    use(G.prog.pour, cur(), { ...U, uPass: 0 }); gl.drawArraysInstanced(gl.POINTS, 0, count, n);
    gl.disable(gl.BLEND); gl.colorMask(true, true, true, false);
    use(G.prog.pour, cur(), { uPass: 1 }); gl.drawArraysInstanced(gl.POINTS, 0, count, n);
    gl.colorMask(true, true, true, true);
  }

  function step(K) {
    const gl = G.gl, p = P();
    sim.frame++; sim.t += DT;
    // the deck
    const thPrev = deck.theta;
    if (hand.down && p.mouse === 'scratch') { const d = deck.pending; deck.pending = 0; deck.theta += d; deck.omega = lerp(deck.omega, d / DT, .3); }
    else { deck.omega += (K.spin - deck.omega) * (1 - Math.exp(-DT / (deck.brake ? .4 : .28))); deck.theta += deck.omega * DT; }

    if (sim.mode === 'blast') {
      sim.tau += DT;
      clearState();
      bind(0, G.snap);
      gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ZERO, gl.ONE, gl.ONE);
      use(G.prog.blast, cur(), { uG: 0, uTau: sim.tau, uDt: DT, uRad: RAD, uQ: Q });
      gl.drawArrays(gl.LINES, 0, BLAST_N * 2); gl.drawArrays(gl.POINTS, 0, BLAST_N * 2);
      gl.disable(gl.BLEND);
      if (sim.tau >= BLAST_LEN) { clearState(); sim.mode = 'run'; sim.prev.length = 0; }
      return;
    }
    const suck = sim.mode === 'suck' ? (sim.suckT += DT, Math.min(1, sim.suckT / K.suckLen)) : 0;

    // the funnels: still over the table, so the plate turns under them
    sim.pathT += DT * K.pace;
    const set = colourSet(p), gr = GRAINS[p.grain] || GRAINS.fine, nf = clamp(Math.round(+p.funnels), 1, 4);
    const pour = K.pour * (1 - suck) * gr.rate;
    for (let j = 0; j < nf; j++) {
      const kind = p.pattern in PATHS ? p.pattern : KINDS[(sim.shape + j) % KINDS.length], v = p.pattern in PATHS ? j + sim.shape : j + (sim.shape >> 1);
      const [x, y] = PATHS[kind](sim.pathT + j * 1.7, v), reach = +p.reach * RAD * .97;
      const b = toPlate(x * reach, y * reach, deck.theta), was = sim.prev[j];
      const a = was && was.kind === kind && was.v === v ? toPlate(was.x, was.y, thPrev) : b;
      sim.prev[j] = { kind, v, x: x * reach, y: y * reach };
      if (pour > 0) pourOne(j, Math.hypot(a[0] - b[0], a[1] - b[1]) > 90 * Q ? b : a, b, set[(sim.turn + j) % set.length], set[(sim.turn + j + 1) % set.length], SIG[j] * Q * +p.spread * K.wide, RATE[j] * pour, gr, p);
    }
    sim.prev.length = nf;
    if (hand.down && p.mouse === 'pour' && suck < 1) {
      const b = toPlate(hand.wx, hand.wy, deck.theta), was = fingerPrev.get('pour'), a = was ? toPlate(was[0], was[1], thPrev) : b;
      fingerPrev.set('pour', [hand.wx, hand.wy]);
      pourOne(9, a, b, set[(sim.turn + nf) % set.length], set[(sim.turn + nf + 1) % set.length], 5 * Q * +p.spread, 700 * gr.rate, gr, p);
    } else fingerPrev.delete('pour');

    for (let k = 0; k < 4; k++) pass(G.prog.relax, { uK: .22, uSlope: .62, uFrame: sim.frame * 4 + k });

    // everything that moves the sand that is already down
    const mix = STIR_PERIODS.map((per, i) => Math.sin(TAU * sim.t / per + STIR_PHASES[i])), norm = Math.hypot(...mix) || 1;
    const brA = new Float32Array(8), brB = new Float32Array(8), brR = new Float32Array(4);
    fingers.slice(0, 4).forEach((f, i) => {
      const b = toPlate(f.x, f.y, deck.theta), was = fingerPrev.get(f.id), a = was && Math.hypot(was[0] - f.x, was[1] - f.y) < 120 * Q ? toPlate(was[0], was[1], thPrev) : b;
      brA.set(a, i * 2); brB.set(b, i * 2); brR[i] = f.r;
    });
    for (const k of [...fingerPrev.keys()]) if (k !== 'pour' && !fingers.some(f => f.id === k)) fingerPrev.delete(k);
    for (const f of fingers) fingerPrev.set(f.id, [f.x, f.y]);
    const voidR = suck > 0 ? (11 + (100 - 11) * smooth(0, .8, sim.suckT) * (1 - .8 * smooth(.15, 1, suck))) * Q : 0;
    sim.voidR = voidR;
    pass(G.prog.move, {
      uRad: RAD, uQ: Q, uSym: Math.max(1, +p.sym), uMirror: p.mirror ? 1 : 0, uFrame: sim.frame,
      uStir: mix.map(a => a / norm * 3.5 * Q * K.stir), uTwist: K.twist * .02, uJit: .55,
      uSuck: 10.25 * Q * suck * suck, uVoid: voidR, uWear: 1 - K.wear * DT, uRake: sim.rake,
      uBrA: brA, uBrB: brB, uBrR: brR,
    });
    sim.rake = 0;
  }

  function snapshot() {
    const gl = G.gl;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, cur().fbo); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, G.snap.fbo);
    gl.blitFramebuffer(0, 0, N, N, 0, 0, N, N, gl.COLOR_BUFFER_BIT, gl.NEAREST);
  }
  function blast() {
    if (G.state !== 'ready' || sim.mode === 'blast') return;
    if (sim.mode !== 'suck') snapshot();
    sim.mode = 'blast'; sim.tau = 0;
    SHOWS.env.flash(.3); SHOWS.env.shake(.35);
  }

  // ---- the picture ----
  const slosh = { x: 0, y: 0, vx: 0, vy: 0, lagX: 0, lagY: 0, n: 0 };
  function jolt(s) { const a = slosh.n++ * 2.39996; slosh.vx += Math.cos(a) * 300 * Q * s; slosh.vy += Math.sin(a) * 300 * Q * s; }
  function picture(dt, K) {
    // the plate's slide: a spring the kicks knock, plus a slow side-to-side that turns with the bars
    const w0 = TAU * 2.3, z = .2;
    for (let k = 0; k < 2; k++) {
      slosh.vx += (-w0 * w0 * slosh.x - 2 * z * w0 * slosh.vx) * dt / 2; slosh.vy += (-w0 * w0 * slosh.y - 2 * z * w0 * slosh.vy) * dt / 2;
      slosh.x += slosh.vx * dt / 2; slosh.y += slosh.vy * dt / 2;
    }
    const bp = AE?.beatPos ?? now() / 500, amp = 42 * Q * K.slosh * Math.sin(TAU * bp / 8), dir = TAU * bp / 64;
    const sx = slosh.x + amp * Math.cos(dir), sy = slosh.y + amp * Math.sin(dir), lag = 1 - Math.exp(-dt / .16);
    slosh.lagX += (sx - slosh.lagX) * lag; slosh.lagY += (sy - slosh.lagY) * lag;

    bind(0, cur()); use(G.prog.lumpy, G.lumpy, { uS: 0 }); quad();
    bind(0, G.lumpy); use(G.prog.far, G.farA, { uT: 0, uStep: [2 / N, 0], uRes: [N / 4, N / 4] }); quad();
    bind(0, G.farA); use(G.prog.far, G.farB, { uT: 0, uStep: [0, 2 / N], uRes: [N / 4, N / 4] }); quad();
    const blasting = sim.mode === 'blast', suck = sim.mode === 'suck' ? Math.min(1, sim.suckT / K.suckLen) : 0;
    bind(0, cur()); bind(1, G.lumpy); bind(2, G.farB);
    use(G.prog.light, null, {
      uS: 0, uL: 1, uF: 2, uN: N, uRad: RAD, uQ: Q, uOut: OUT, uK: KOUT, uTheta: deck.theta, uShA: [sx, sy], uShB: [slosh.lagX, slosh.lagY],
      uPlate: 1 - smooth(0, 1, suck), uFront: blasting ? 900 * Q * sim.tau : -1, uFlash: blasting ? sim.tau : -1, uVoid: sim.mode === 'suck' ? sim.voidR || 0 : 0,
      uSpark: .992 - .05 * clamp(K.sparkle, 0, 1.5), uLook: K.look, uGlow: K.glow,
    });
    quad();
  }

  // =====================================================================================================
  // PAGE SIDE — views, the pointer, perform controls, the show definition
  // =====================================================================================================
  const view = { punch: 0, close: 0, until: 0 };
  function frameView(cw, ch, fit, zoom) {
    const sc = Math.max(cw, ch) / OUT, sf = Math.min(cw, ch) / OUT;
    const s = lerp(sc, sf, clamp(fit, 0, 1)) * zoom * (1 + view.punch) * (1 + view.close);
    const vw = cw / s, vh = ch / s;
    return { sx: OUT / 2 - vw / 2, sy: OUT / 2 - vh / 2, s, vw, vh };
  }
  function blit(g, cw, ch, v) {
    const x0 = Math.max(0, v.sx), y0 = Math.max(0, v.sy), x1 = Math.min(OUT, v.sx + v.vw), y1 = Math.min(OUT, v.sy + v.vh);
    if (x0 > v.sx + .5 || y0 > v.sy + .5 || x1 < v.sx + v.vw - .5 || y1 < v.sy + v.vh - .5) { g.fillStyle = 'rgb(7,7,9)'; g.fillRect(0, 0, cw, ch); }
    if (x1 <= x0 || y1 <= y0) return;
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
    g.drawImage(G.cv, x0, y0, x1 - x0, y1 - y0, (x0 - v.sx) * v.s, (y0 - v.sy) * v.s, (x1 - x0) * v.s, (y1 - y0) * v.s);
  }
  function placeholder(g, w, h) {
    g.fillStyle = 'rgb(7,7,9)'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#d8c9a0'; g.font = '12px Tahoma, sans-serif'; g.textAlign = 'center';
    g.fillText(G.msg || 'Filling the funnels…', w / 2, h / 2);
  }

  // ---- the pointer: over a Sand window the mouse scratches the deck, pours, or draws with a finger ----
  const live = new Set();   // canvases that drew the sand recently: { cv, v, t }
  function toWorld(cv, cx, cy) {
    const m = cv._sand; if (!m || now() - m.t > 400) return null;
    const r = cv.getBoundingClientRect(); if (!r.width || !r.height) return null;
    const px = (cx - r.left) / r.width * cv.width, py = (cy - r.top) / r.height * cv.height;
    return [(m.v.sx + px / m.v.s - OUT / 2) / KOUT, (m.v.sy + py / m.v.s - OUT / 2) / KOUT];
  }
  function hookCanvas(cv) {
    if (cv._sandHooked) return;
    cv._sandHooked = true;
    const mine = () => cv._sand && now() - cv._sand.t < 400;
    const moveTo = p => {
      const ang = Math.atan2(p[1], p[0]);
      if (hand.down) deck.pending += ((ang - hand.ang + Math.PI) % TAU + TAU) % TAU - Math.PI;
      [hand.wx, hand.wy] = p; hand.ang = ang; hand.on = true; hand.seen = now();
    };
    cv.addEventListener('pointermove', e => { const p = toWorld(cv, e.clientX, e.clientY); if (p) moveTo(p); });
    cv.addEventListener('pointerleave', () => { if (!hand.down) hand.on = false; });
    cv.addEventListener('pointerdown', e => {
      if (e.button !== 0 || !mine()) return;
      const p = toWorld(cv, e.clientX, e.clientY); if (!p) return;
      try { cv.setPointerCapture(e.pointerId); } catch {}   // looper replays use synthetic pointer ids
      hand.down = false; moveTo(p); hand.down = true; deck.pending = 0;
    });
    const lift = () => { hand.down = false; };
    cv.addEventListener('pointerup', lift);
    cv.addEventListener('pointercancel', lift);
    const sync = () => { cv.style.cursor = !mine() ? '' : P().mouse === 'scratch' ? 'grab' : 'crosshair'; };
    cv.addEventListener('pointerenter', sync);
    cv.addEventListener('pointerover', sync);
  }
  // the desktop's ghost cursors, while they are over a Sand window with nothing on top of it
  function ghostFingers() {
    const out = [], env = SHOWS.env, cs = P().hands && env.cursors ? env.cursors() : [];
    const stage = cs.length && document.getElementById('stage');
    if (!stage) return out;
    const sr = stage.getBoundingClientRect(), k = sr.width / (env.SW || 1280);
    const recs = [...live].filter(L => now() - L.t < 400).map(L => ({ L, r: L.cv.getBoundingClientRect() }));
    cs.forEach((c, i) => {
      if (out.length >= 3) return;
      const ex = sr.left + c.x * k, ey = sr.top + c.y * k;
      for (const { L, r } of recs) {
        if (ex < r.left || ex >= r.right || ey < r.top || ey >= r.bottom) continue;
        if (document.elementFromPoint(ex, ey) !== L.cv) continue;
        const px = (ex - r.left) / r.width * L.cv.width, py = (ey - r.top) / r.height * L.cv.height;
        out.push({ id: 'g' + i, x: (L.v.sx + px / L.v.s - OUT / 2) / KOUT, y: (L.v.sy + py / L.v.s - OUT / 2) / KOUT, r: (5 + 5 * (c.click || 0)) * Q });
        break;
      }
    });
    return out;
  }

  // ---- perform ----
  let liveNow = false, acc = 0;
  const barMs = () => 240000 / bpm();
  const nextOf = (k, dir = 1) => { const o = Object.keys(SHOWS.opts(def.params[k])); def.P[k] = o[(o.indexOf(String(def.P[k])) + dir + o.length) % o.length]; };
  if (AE && AE.on) AE.on('bar', n => {
    if (!liveNow) return;
    const every = +P().turn || 0;
    if (every && n % every === 0) { sim.turn++; sim.shape++; }
  });

  const pct = v => Math.round(v * 100) + '%', times = v => (+v).toFixed(2) + '×';
  def = SHOWS.register({
    key: 'sand',
    name: 'Sand',
    title: 'sand.scr - Sand Mandala',
    icon: 'icon-cd',
    desc: 'A sand mandala on a turntable: spin it, pick the sand, stir it, pull it all into the centre and blast it back out',
    hires: true,

    params: {
      sand: { label: 'Sand', options: SAND_NAMES, def: 'classic', menu: 'Sand' },
      turn: { label: 'Next colour', options: { 0: 'Hold these colours', 1: 'Next colour every bar', 2: 'Next colour every 2 bars', 4: 'Next colour every 4 bars', 8: 'Next colour every 8 bars' }, def: '2', menu: 'Sand' },
      grain: { label: 'Grain', options: { fine: 'Fine grains (original)', coarse: 'Coarse grains', speckled: 'Speckled with the next colour' }, def: 'fine', menu: 'Sand' },
      pour: { label: 'Pour', min: 0, max: 3, step: 0.01, def: 1, fmt: pct, menu: 'Sand' },
      spread: { label: 'Line width', min: 0.3, max: 4, step: 0.01, def: 1, fmt: times, menu: 'Sand' },

      pattern: { label: 'Pattern', options: { turns: 'Patterns take turns', rose: 'Rose', liss: 'Lissajous', spiral: 'Spiral', billiard: 'Billiard', rings: 'Rings (still funnels: spin the plate)' }, def: 'turns', menu: 'Pattern' },
      sym: { label: 'Repeats', options: { 1: 'No repeats', 2: '2 repeats', 3: '3 repeats', 4: '4 repeats (original)', 5: '5 repeats', 6: '6 repeats', 8: '8 repeats', 12: '12 repeats', 16: '16 repeats' }, def: '4', menu: 'Pattern' },
      funnels: { label: 'Funnels', min: 1, max: 4, step: 1, def: 2, fmt: v => String(Math.round(v)), menu: 'Pattern' },
      reach: { label: 'Reach', min: 0.15, max: 1, step: 0.01, def: 1, fmt: pct, menu: 'Pattern' },
      pace: { label: 'Funnel speed', min: 0, max: 3, step: 0.01, def: 1, fmt: times, menu: 'Pattern' },
      mirror: { label: 'Mirrored', bool: true, def: true, menu: 'Pattern' },

      spin: { label: 'Spin (turns per bar)', min: -1.25, max: 1.25, step: 0.01, def: 0.06, fmt: v => (+v).toFixed(2), menu: 'Deck' },
      stir: { label: 'Stir', min: 0, max: 2, step: 0.01, def: 0.15, fmt: pct, menu: 'Deck' },
      twist: { label: 'Twist', min: -1, max: 1, step: 0.01, def: 0, fmt: pct, menu: 'Deck' },
      slosh: { label: 'Slosh', min: 0, max: 2, step: 0.01, def: 0.4, fmt: pct, menu: 'Deck' },
      wear: { label: 'Wear (old sand blows away)', min: 0, max: 1, step: 0.01, def: 0.5, fmt: pct, menu: 'Deck' },
      mouse: { label: 'Mouse', options: { scratch: 'Mouse scratches the deck', pour: 'Mouse pours sand', finger: 'Mouse draws in the sand' }, def: 'scratch', menu: 'Deck' },
      hands: { label: 'Ghost cursors draw in the sand', bool: true, def: true, menu: 'Deck' },

      look: { label: 'Light', options: { day: 'Daylight (original)', black: 'Blacklight' }, def: 'day', menu: 'View' },
      zoom: { label: 'Zoom', min: 1, max: 3, step: 0.01, def: 1, fmt: times, menu: 'View' },
      fit: { label: 'Fit to screen', min: 0, max: 1, step: 0.01, def: 0.5, fmt: pct, menu: 'View' },
    },

    acts: {
      next: { label: 'Next colour', short: 'Colour', run() { sim.turn++; } },
      shape: { label: 'Next pattern', short: 'Pattern', run() { sim.shape++; } },
      burst: { label: 'Dump: a burst of sand, laid wide', short: 'Dump', run(s = 1) { act.burst = Math.max(act.burst, .5 + .5 * s); } },
      jolt: { label: 'Jolt the plate', short: 'Jolt', run(s = 1) { jolt(.6 + .8 * s); act.punch = Math.max(act.punch, .04 * s); } },
      reverse: { label: 'Reverse the spin', short: 'Reverse', run() { def.P.spin = -def.P.spin || .25; } },
      brake: { label: 'Brake: hold to stop the deck', short: 'Brake', run() { deck.brake = true; }, off() { deck.brake = false; } },
      void: { label: 'Void: hold to pull the sand into the centre, let go to blast it back out', short: 'Void', run() {
        if (G.state !== 'ready' || sim.mode !== 'run') return;
        snapshot(); sim.mode = 'suck'; sim.suckT = 0;
      }, off() { if (sim.mode === 'suck') blast(); } },
      blast: { label: 'Blast the plate clean', short: 'Blast', run() { blast(); } },
      whisk: { label: 'Whisk: hold to stir hard', short: 'Whisk', run() { act.whisk = true; }, off() { act.whisk = false; } },
      wind: { label: 'Wind up: hold to twist the middle round', short: 'Wind', run() { act.wind = true; }, off() { act.wind = false; } },
      pump: { label: 'Pump: hold to gate the funnels to the beat', short: 'Pump', run(s = 1) { act.pump = .6 + .4 * s; }, off() { act.pump = 0; } },
      rake: { label: 'Rake rings into the sand', short: 'Rake', run(s = 1) { sim.rake = .5 + .5 * s; } },
      sym: { label: 'Next number of repeats', short: 'Repeats', run() { nextOf('sym'); } },
      lift: { label: 'Lift the funnels: hold to stop pouring', short: 'Lift', run() { act.lift = true; }, off() { act.lift = false; } },
      close: { label: 'Close-up for one bar', short: 'Close-up', run(s = 1) { view.until = now() + barMs(); act.punch = Math.max(act.punch, .1 * s); } },
      light: { label: 'Flip the light: hold for the other one', short: 'Light', run() { act.light = true; }, off() { act.light = false; } },
    },

    pads: {
      A: ['next', 'shape', 'burst', 'jolt', 'reverse', 'brake', 'void', 'blast'],
      B: ['whisk', 'wind', 'pump', 'rake', 'sym', 'lift', 'close', 'light'],
    },
    knobs: ['spin', 'pour', 'spread', 'reach', 'pace', 'stir', 'twist', 'wear'],

    mods: {
      pour: ['Pour swell', 'bass', 0.5],
      jolt: ['Plate jolt', 'kick', 0.5],
      stir: ['Stir', 'lowmid', 0.2],
      spin: ['Spin push', 'none', 0.5],
      sparkle: ['Glitter', 'hat', 0.8],
      glow: ['Light swell', 'level', 0.25],
      punch: ['Camera punch', 'kick', 0.1],
    },

    frame(dt, A, isLive) {
      liveNow = isLive;
      if (!isLive) return;
      if (G.state === 'idle') glInit();
      if (G.state !== 'ready') return;
      const p = P(), m = M(), gl = G.gl;
      dt = Math.min(.1, dt);
      act.burst = Math.max(0, act.burst - dt * 2.5); act.punch = Math.max(0, act.punch - dt * 1.5);
      act.lightK = clamp(act.lightK + ((p.look === 'black') !== act.light ? dt : -dt) / .12, 0, 1);
      view.punch = m.punch * .1 + act.punch;
      view.close += ((now() < view.until ? 1.1 : 0) - view.close) * (1 - Math.exp(-dt / .09));
      if (m.jolt > act.joltPrev + .12) jolt(m.jolt * 1.2);
      act.joltPrev = m.jolt;
      if (hand.on && !hand.down && now() - hand.seen > 1500) hand.on = false;
      fingers.length = 0;
      if (hand.down && p.mouse === 'finger') fingers.push({ id: 'mouse', x: hand.wx, y: hand.wy, r: 9 * Q });
      fingers.push(...ghostFingers());

      const bp = AE?.beatPos ?? now() / 500, env = (1 - (bp - Math.floor(bp))) ** 3, bps = bpm() / 60, dir = Math.sign(p.spin) || 1;
      const K = {
        spin: deck.brake ? 0 : (p.spin + dir * m.spin * .5) * TAU * bps / 4,
        pour: act.lift ? 0 : p.pour * (1 + m.pour * 1.2) * (1 + act.burst * 7) * (act.pump ? 1 - act.pump + act.pump * 3 * env : 1),
        wide: 1 + act.burst * 2.5,
        pace: p.pace * bps / 2,
        stir: p.stir + m.stir + (act.whisk ? 1.6 : 0),
        twist: p.twist + (act.wind ? dir : 0),
        wear: (p.wear ** 2) * .1,
        slosh: p.slosh, sparkle: m.sparkle, glow: m.glow * .5, look: act.lightK,
        suckLen: Math.max(1.2, 8 / bps),
      };
      // the plate starts with a few seconds of sand already on it
      if (sim.warm > 0) { for (; sim.warm > 0; sim.warm--) step({ ...K, spin: K.spin || .4, pour: 3, wide: 1, stir: 0, twist: 0, wear: 0 }); acc = 0; }
      acc += dt;
      let n = Math.min(3, Math.floor(acc / DT)); acc -= n * DT; if (acc > 3 * DT) acc = 0;
      while (n-- > 0) step(K);
      picture(dt, K);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    },

    init(st, w, h, g) { if (g?.canvas) hookCanvas(g.canvas); },
    draw(st, g, w, h) {
      if (G.state !== 'ready') return placeholder(g, w, h);
      const p = P(), v = frameView(w, h, p.fit, p.zoom);
      blit(g, w, h, v);
      const cv = g.canvas;
      if (cv) { hookCanvas(cv); const rec = cv._sand || (cv._sand = { cv }); rec.v = v; rec.t = now(); live.add(rec); }
    },

    wall: {
      name: 'Sand',
      draw(g, w, h) {
        if (G.state !== 'ready') return placeholder(g, w, h);
        blit(g, w, h, frameView(w, h, 0, 1));
      },
    },
  });
  def._debug = { G, sim, deck, act, hand, view, fingers };

  // the other shows: lightning jolts the plate and dumps sand; a power surge spins the deck up
  SHOWS.on('strike', a => { if (!liveNow) return; const s = typeof a === 'number' ? a : (a && a.s) ?? 1; jolt(.8 * s); act.burst = Math.max(act.burst, .5 * s); });
  SHOWS.on('surge', () => { if (liveNow) deck.omega += 6 * (Math.sign(deck.omega) || 1); });
})();
