// XP VJ — Power Line: a live port of "dancing-power-line" (one photo of a transmission monopole, 20 skies swapped
// behind it bay by bay, the steel re-lit by whatever sky is behind it, electricity running out along the conductors
// and down the shaft, a rig of 14 rigid tiles that sways, breathes and sweeps).
//
// It is the reel's GPU compositor (vj_gl.py) moved to raw WebGL2, with vj_state.Deck's idea of a live driver in place
// of the reel timeline: everything that decides *what happens* is in sim (beat-synced, music-driven, or played from
// the acts), everything that decides *what it looks like* is in the shaders.
//
//   frame()   once per frame: step the scene, draw the rig (15 premultiplied quads -> two half-float buffers + mips)
//             and its glow, in canvas space (675x1200, half the reel's resolution).
//   draw()    per window: the composite (sky, bays, relight, signs, flash, electricity, grade) evaluated straight at
//             the window's own size and framing, then chromatic split + grain, then drawImage into the window.
//             The composite is cheap per pixel and a window is at most ~0.6 Mpx, so each view gets its own framing
//             (and a sharp sky) instead of everyone resampling one portrait buffer.
//
// Assets: ../assets/shows/powerline/ (built by scripts/pack-powerline.py from the dancing-power-line pack).
// Skies are Wikimedia Commons images under CC licences: see assets/shows/powerline/CREDITS.md.
(() => {
  if (!window.SHOWS) return;
  const BASE = '../assets/shows/powerline/';
  const TAU = Math.PI * 2, D2R = Math.PI / 180;
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const ease = x => { x = clamp(x); return x * x * (3 - 2 * x); };
  const fract = x => x - Math.floor(x);
  // timeline.py's deterministic hash, so seeded choices read like the reel's
  const rng = seed => { let x = (seed * 1103515245 + 12345) & 0x7fffffff; x ^= x >> 13; x = Math.imul(x, 1274126177) & 0x7fffffff; return x / 0x7fffffff; };

  const SKY_W = 720, SKY_H = 1280;          // GPU size of each sky layer (the JPEGs are 844x1500, the reel's plate at half res)
  const MAXP = 24;                           // electricity pulses carried at once
  // fx_wires.py
  const TRAVEL_OUT = 0.46, TRAVEL_DOWN = 0.34, CORE_W = 0.048, HALO_W = 0.100, POLE_CORE_W = 0.011, POLE_HALO_W = 0.030;
  const ORDERS = ['down', 'up', 'right', 'left', 'out', 'in', 'scatter'];
  const SPLITS = ['bays_down', 'bays_out', 'vsplit', 'bays_scatter', 'bays_right', 'bays_up'];   // timeline.SPLIT_KINDS
  const BAY_STAGGER = 0.55, CUT_WIPE = 0.12;

  // The 20 skies, by pack index (meta.sky_names), and the reel's day-cycle order.
  const SKY_NAMES = ['Night 1', 'Night 2', 'Dawn 1', 'Dawn 2', 'Sunrise 1', 'Sunrise 2', 'Morning', 'Midday 2', 'Midday 3', 'Afternoon 1',
    'Afternoon 2', 'Storm 1', 'Storm 2', 'Golden hour', 'Sunset 2', 'Dusk 1', 'Dusk 2', 'Blue hour', 'Sunset 1', 'Midday 1'];
  const SKY_ORDER = [0, 1, 2, 3, 4, 5, 6, 19, 7, 8, 9, 10, 11, 12, 13, 18, 14, 15, 16, 17];
  const NSKY = SKY_NAMES.length;
  const SKY_KEY = SKY_NAMES.map(n => n.toLowerCase().replace(/\s+/g, '-'));
  const SKY_OPTS = Object.fromEntries(SKY_ORDER.map(i => [SKY_KEY[i], SKY_NAMES[i]]));
  const skyIndex = k => Math.max(0, SKY_KEY.indexOf(k));

  // ======================================================================= shaders
  const VS_QUAD = `#version 300 es
layout(location = 0) in vec2 a_uv;
void main() { gl_Position = vec4(a_uv * 2.0 - 1.0, 0.0, 1.0); }`;

  // One rigid rotation per tile about its pivot, in pixel-edge canvas coordinates (pixel n spans [n, n+1)).
  // Canvas y is image rows, so the buffers hold the picture with row 0 at GL y = 0, as in vj_gl.py.
  const VS_RIG = `#version 300 es
layout(location = 0) in vec2 a_uv;
uniform vec2 u_canvas, u_org, u_size, u_pivot, u_cs, u_atl0, u_atlas;
out vec2 v_uv;
void main() {
  v_uv = (u_atl0 + a_uv * u_size) / u_atlas;
  vec2 d = u_org + a_uv * u_size - u_pivot;
  vec2 q = u_pivot + vec2(u_cs.x * d.x - u_cs.y * d.y, u_cs.y * d.x + u_cs.x * d.y);
  gl_Position = vec4((q / u_canvas) * 2.0 - 1.0, 0.0, 1.0);
}`;
  const FS_RIG = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_col, u_msk, u_maps;
uniform int u_diag;
layout(location = 0) out vec4 o_col;
layout(location = 1) out vec4 o_msk;
void main() {
  vec4 c = texture(u_col, v_uv);
  vec4 m = vec4(texture(u_msk, v_uv).rgb, 0.0);
  if (u_diag == 1) {          // a diagonal runs behind the shaft: knocked out by its silhouette where it lands
    float v = texelFetch(u_maps, ivec2(gl_FragCoord.xy), 0).b;
    c *= v; m *= v;
  }
  o_col = c; o_msk = m;
}`;

  // glow: average down by 3 (a mip read instead of the reel's decimation; same expectation), then a separable blur
  const FS_GDOWN = `#version 300 es
precision highp float;
uniform sampler2D u_col, u_msk;
uniform vec2 u_canvas;
out vec4 o;
void main() {
  vec2 uv = (floor(gl_FragCoord.xy) * 3.0 + 1.5) / u_canvas;
  float a = textureLod(u_col, uv, 1.0).a;
  vec4 m = textureLod(u_msk, uv, 1.0);
  float over = min(1.0, 1.0 / max(a, 1e-4));
  o = vec4(clamp(m.rg * over, 0.0, 1.0), 0.0, 1.0);
}`;
  const FS_GBLUR = `#version 300 es
precision highp float;
uniform sampler2D u_src;
uniform ivec2 u_dir;
uniform vec2 u_sigma;
out vec4 o;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy), lim = textureSize(u_src, 0) - 1;
  vec2 acc = vec2(0.0), ws = vec2(0.0);
  for (int i = -8; i <= 8; ++i) {
    float f = float(i * i);
    vec2 w = exp(-f / (2.0 * u_sigma * u_sigma));
    acc += texelFetch(u_src, clamp(p + u_dir * i, ivec2(0), lim), 0).rg * w;
    ws += w;
  }
  o = vec4(acc / ws, 0.0, 1.0);
}`;

  // The composite (vj_gl.COMPOSITE_FS), evaluated per output pixel of a view.
  //   pc  canvas coordinate of this output pixel (the camera)        ps  pc folded back into the plate (the structure)
  // The sky is read at pc (continuous, scaled by u_k for wide views); the steel, the bays and the effects at ps.
  const FS_COMP = `#version 300 es
precision highp float; precision highp int; precision highp sampler2DArray;
#define CORE_W ${CORE_W}
#define HALO_W ${HALO_W.toFixed(3)}
#define POLE_CORE_W ${POLE_CORE_W}
#define POLE_HALO_W ${POLE_HALO_W}
uniform sampler2D u_accC, u_accM, u_glow, u_maps, u_lab, u_lad;
uniform int u_ladOn, u_ladChan;
uniform ivec2 u_ladCell, u_ladDim;
uniform sampler2DArray u_sky;
uniform vec2 u_canvas, u_plate, u_view, u_O;
uniform float u_gap, u_sag;
uniform float u_s, u_k, u_axis, u_pgmax, u_E, u_lit, u_relight, u_pump, u_vig, u_left, u_dark;
uniform int u_fold;
uniform vec4 u_carry[16];
uniform int u_skyA, u_skyB;
uniform vec4 u_motA, u_motB;
uniform float u_blend, u_stagger, u_nA, u_edge;
uniform int u_wkind, u_big;
uniform float u_rankA[24];
uniform int u_panel, u_panelN;
uniform int u_panelSky[24];
uniform int u_split, u_splitLayer, u_splitN;
uniform float u_splitU;
uniform float u_rankS[24];
uniform int u_chop, u_chopLayer, u_chopInv;
uniform float u_chopHit;
uniform vec3 u_key, u_shadow;
uniform float u_rlo, u_rhi;
uniform int u_sign;
uniform vec3 u_signA, u_signB, u_flashPole, u_flashGlow;
uniform int u_np;
uniform vec4 u_pulse[24];
uniform vec3 u_pcol, u_phot, u_scol;
uniform float u_spark;
out vec4 o;

float sst(float e0, float e1, float x) { float t = clamp((x - e0) / (e1 - e0), 0.0, 1.0); return t * t * (3.0 - 2.0 * t); }
float wipe(float u, float rank, float n, float stg) {
  float start = rank / max(n - 1.0, 1.0) * (1.0 - stg);
  return sst(0.0, 1.0, (u - start) / stg);
}
vec3 skyAt(int layer, vec4 m, vec2 pc) {
  vec2 d = (pc - 0.5 * u_canvas) / u_k + m.zw;
  vec2 s = 0.5 * u_plate + vec2(m.x * d.x + m.y * d.y, -m.y * d.x + m.x * d.y);
  return texture(u_sky, vec3(s / u_plate, float(layer))).rgb;
}
vec3 skyStill(int layer, vec2 pc) { return skyAt(layer, vec4(1.0, 0.0, 0.0, 0.0), pc); }

void main() {
  vec2 q  = gl_FragCoord.xy;                 // output pixel, row 0 at the top of the picture
  vec2 nn = q / u_view;
  vec2 pc = u_O + q * u_s;
  vec2 ps = pc;
  float keep = 1.0, gx = -1.0;
  if (u_fold == 1) {
    // a line of pylons: the plate mirrored, with a span of wire between each pair. In the span the conductors
    // that cross the plate's edge carry on as catenaries and meet their mirrored twins.
    float wc = u_canvas.x, per = 2.0 * (wc + u_gap), xm = mod(pc.x, per);
    if (xm < wc) ps.x = xm;
    else if (xm < wc + u_gap) { gx = xm - wc; ps.x = wc - 1.5; }
    else if (xm < 2.0 * wc + u_gap) ps.x = 2.0 * wc + u_gap - xm;
    else { gx = xm - 2.0 * wc - u_gap; ps.x = 1.5; }
  } else if (u_fold == 2) {
    // one pylon: the conductors leave the plate and sag away towards towers just out of frame
    if (pc.x > u_canvas.x) { gx = pc.x - u_canvas.x; ps.x = u_canvas.x - 1.5; }
    else if (pc.x < 0.0) { gx = -pc.x; ps.x = 1.5; }
  } else {
    keep = step(0.0, min(pc.x, u_canvas.x - pc.x));
  }
  float gt = gx / u_gap;
  if (gx >= 0.0) ps.y = pc.y - u_sag * 4.0 * gt * (1.0 - gt);
  keep *= step(0.0, pc.y) * step(pc.y, u_canvas.y);
  vec2 uv = ps / u_canvas;

  // ---- the rig, out of premultiply
  vec4 ac = texture(u_accC, uv);
  vec4 am = texture(u_accM, uv);
  float over  = min(1.0, 1.0 / max(ac.a, 1e-4));
  float alpha = min(ac.a, 1.0) * keep;
  vec3  plate = clamp(ac.rgb / max(ac.a, 1e-3), 0.0, 1.0);
  vec3  msk   = clamp(am.rgb * over, 0.0, 1.0) * keep;     // wires, hardware, ID signs
  if (gx >= 0.0) {
    // in a span only the conductors carry on. A wire that crossed the edge steeply is tall in that column, so it
    // is thinned by its vertical run there instead of becoming a heavy band.
    float run = 0.0;
    for (int i = -4; i <= 4; ++i) run += texture(u_accM, (ps + vec2(0.0, float(i))) / u_canvas).r;
    msk.r *= clamp(1.5 / max(run, 1e-3), 0.22, 1.0);
    alpha = msk.r; msk.gb = vec2(0.0);
  }

  // ---- the bays: the rest-pose map read back through the rig's own rotation (vj_gl carry())
  ivec2 lim = ivec2(u_canvas) - 1;
  ivec2 ip = clamp(ivec2(floor(ps)), ivec2(0), lim);
  int own = int(texelFetch(u_lab, ip, 0).r * 255.0 + 0.5);
  vec4 kc = u_carry[own];
  vec2 dd = ps - kc.zw;
  vec2 sp = kc.zw + vec2(kc.x * dd.x + kc.y * dd.y, -kc.y * dd.x + kc.x * dd.y);
  vec4 lb = texelFetch(u_lab, clamp(ivec2(floor(sp)), ivec2(0), lim), 0);
  int bay = int(lb.g * 255.0 + 0.5), big = int(lb.b * 255.0 + 0.5);
  if (u_ladOn == 1) {   // past a couple of degrees: the reel's own labelling at this angle (decimated ladder rung)
    ivec2 lq = clamp(ivec2(floor(ps * 0.5)), ivec2(0), u_ladDim - 1);
    bay = int(texelFetch(u_lad, u_ladCell + lq, 0)[u_ladChan] * 255.0 + 0.5);
  }

  // ---- sky, panned and turned under the structure; the incoming one arrives through the openings
  vec3 sky = skyAt(u_skyA, u_motA, pc);
  if (u_blend < 0.999) {
    vec3 prev = skyAt(u_skyB, u_motB, pc);
    float w;
    if (u_wkind == 1) w = 1.0 - sst(u_edge - 0.002, u_edge + 0.002, nn.x);     // a hard vertical edge, left to right
    else { int b = u_big == 1 ? big : bay; w = wipe(u_blend, u_rankA[b], u_nA, u_stagger); }
    sky = mix(prev, sky, w);
  }
  if (u_panel == 1) {
    sky = skyStill(u_panelSky[bay % u_panelN], pc);
  } else if (u_split >= 0) {
    float m;
    if (u_split >= 10) {                       // a wave through the openings and out again
      m = clamp(wipe(min(1.0, u_splitU / 0.62), u_rankS[bay], 24.0, 0.5)
              - wipe(max(0.0, (u_splitU - 0.62) / 0.38), u_rankS[bay], 24.0, 0.5), 0.0, 1.0);
    } else {
      float soft = 0.035;
      if (u_split == 0)      m = sst(0.18 + 0.5 * u_splitU - soft, 0.18 + 0.5 * u_splitU + soft, nn.y);
      else if (u_split == 1) m = sst(0.30 + 0.40 * u_splitU - 0.004, 0.30 + 0.40 * u_splitU + 0.004, nn.x);
      else if (u_split == 2) { float d0 = 0.20 + 0.55 * u_splitU; m = sst(d0 - soft * 1.6, d0 + soft * 1.6, (nn.x + nn.y) * 0.5); }
      else if (u_split == 3) m = sst(-0.46, 0.46, sin((nn.y * float(u_splitN) + u_splitU * 0.5) * 6.283185307));
      else { float k = 0.52 - 0.16 * cos(u_splitU * 3.141592654); m = sst(k - 0.13, k + 0.13, dot(sky, vec3(1.0 / 3.0))); }
      m *= sst(0.0, 0.14, u_splitU) * (1.0 - sst(0.86, 1.0, u_splitU));
    }
    sky = mix(sky, skyStill(u_splitLayer, pc), m);
  }
  if (u_chop == 1) {
    sky = skyStill(u_chopLayer, pc);
    if (u_chopInv == 1) sky = 1.0 - sky;
  }

  // ---- grade: more contrast and colour as the energy climbs; the pump on top
  float gain = 1.0 + 0.16 * u_E + 0.10 * u_chopHit;
  sky = clamp((sky - 0.5) * gain + 0.5 + 0.02 * u_E, 0.0, 1.0) * u_pump;

  // ---- relight: the metal keeps its luminance and borrows the sky's shadow->key chroma
  float ramp = clamp((dot(plate, vec3(1.0 / 3.0)) - u_rlo) / max(u_rhi - u_rlo, 1e-3), 0.0, 1.0);
  vec3 tint = mix(u_shadow, u_key, ramp);
  tint /= max(dot(tint, vec3(1.0 / 3.0)), 1e-3);
  vec3 strct = mix(plate, plate * ((0.28 + 0.72 * tint) * u_lit), u_relight);
  if (u_sign == 1) {
    vec3 sc = ps.x < u_axis ? u_signA : u_signB;
    strct = mix(strct, clamp(sc * (0.30 + 0.95 * ramp), 0.0, 1.0), msk.b);
  }
  // blackout: the sky goes out and the steel drops to a silhouette; the electricity below is added on top, so it is all that's lit
  sky *= 1.0 - 0.96 * u_dark; strct *= 1.0 - 0.78 * u_dark;
  vec3 c = mix(sky, strct, alpha);

  // ---- pole flashes (summed into one colour on the way in)
  vec3 mp = texture(u_maps, uv).rgb;
  float gk = gx >= 0.0 ? 0.0 : keep;
  float pole = mp.r * gk, pglow = mp.g * u_pgmax * gk;
  c += pole * u_flashPole + pglow * u_flashGlow;

  // ---- electricity out along the conductors and down the shaft
  vec2 bloom = texture(u_glow, uv).rg * vec2(2.9, 1.15) * keep;
  float fx = gx >= 0.0 ? 1.0 + gx / (u_canvas.x * 0.5) : clamp(abs(ps.x - u_axis) / (u_canvas.x * 0.5), 0.0, 1.0);
  float fy = ps.y / (u_canvas.y - 1.0);
  for (int i = 0; i < 24; ++i) {
    if (i >= u_np) break;
    vec4 pu = u_pulse[i];
    float core, halo;
    if (pu.z > 0.5) {
      float d = fy - pu.x;
      core = pole * exp(-(d / POLE_CORE_W) * (d / POLE_CORE_W));
      halo = pglow * exp(-(d / POLE_HALO_W) * (d / POLE_HALO_W));
    } else {
      float d = fx - pu.x;
      core = msk.r * exp(-(d / CORE_W) * (d / CORE_W));
      halo = bloom.r * exp(-(d / HALO_W) * (d / HALO_W));
    }
    c += core * u_phot * pu.y + halo * u_pcol * (pu.y * 0.38);
  }
  if (u_spark > 0.001) c += msk.g * u_scol * (u_spark * 0.30) + bloom.g * u_scol * (u_spark * 0.16);

  // ---- vignette (screen space), the wallpaper's dimmer left edge for the icon labels
  vec2 v = (nn - 0.5) * 2.0;
  float r = sqrt(v.x * v.x * 0.85 + v.y * v.y * 0.55);
  c *= 1.0 - u_vig * sst(0.45, 1.35, r);
  c *= 1.0 - u_left * (1.0 - sst(0.0, 0.22, nn.x));
  o = vec4(c, 1.0);
}`;

  // chromatic split + grain, flipped into the default framebuffer for drawImage
  const FS_FIN = `#version 300 es
precision highp float;
uniform sampler2D u_src;
uniform vec2 u_view, u_tex;
uniform float u_shift, u_grain, u_seed, u_neg;
out vec4 o;
float hash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
void main() {
  vec2 f = vec2(gl_FragCoord.x, u_view.y - gl_FragCoord.y);
  float lo = 0.5, hi = u_view.x - 0.5;
  vec3 c;
  if (u_shift > 0.05) {
    c = vec3(texture(u_src, vec2(clamp(f.x - u_shift, lo, hi), f.y) / u_tex).r,
             texture(u_src, f / u_tex).g,
             texture(u_src, vec2(clamp(f.x + u_shift, lo, hi), f.y) / u_tex).b);
  } else c = texture(u_src, f / u_tex).rgb;
  c = mix(c, 1.0 - c, u_neg);    // the strobe act: a photo negative
  vec2 g = floor(f) + u_seed;
  float n = (hash(g) + hash(g * 1.37 + 17.0) + hash(g * 0.71 + 41.0) - 1.5) * 2.0;
  o = vec4(clamp(c + n * u_grain, 0.0, 1.0), 1.0);
}`;

  // ======================================================================= GL resources
  // R.state: idle -> loading -> ready | failed. Everything is created lazily on first use, never at script load.
  const R = { state: 'idle', prog: 0, msg: '', gl: null, cv: null, meta: null, sky: new Array(NSKY).fill(false), nsky: 0, queue: [], gen: 0 };
  let preview = null;

  function glInit() {
    const cv = document.createElement('canvas'); cv.width = 64; cv.height = 64;
    const gl = cv.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
    if (!gl) return false;
    cv.addEventListener('webglcontextlost', e => { e.preventDefault(); R.state = 'lost'; R.gen++; R.msg = 'Waiting for the graphics card…'; R.prog = 0; });
    cv.addEventListener('webglcontextrestored', () => { R.state = 'idle'; R.sky.fill(false); R.nsky = 0; R.queue = []; });
    R.gl = gl; R.cv = cv;
    return true;
  }

  function compile(vs, fs, name) {
    const gl = R.gl;
    const sh = (t, src) => { const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) console.error(`powerline: ${name} shader:`, gl.getShaderInfoLog(s)); return s; };
    const p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
    gl.bindAttribLocation(p, 0, 'a_uv'); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { if (!gl.isContextLost()) console.error(`powerline: ${name} link:`, gl.getProgramInfoLog(p)); throw new Error('shader'); }
    const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i), k = a.name.replace(/\[0\]$/, ''); u[k] = gl.getUniformLocation(p, a.name); }
    return { p, u: new Proxy(u, { get: (o, k) => o[k] ?? null }) };
  }

  function tex2d(w, h, ifmt, fmt, type, filt, data = null, mips = false) {
    const gl = R.gl, t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    if (mips) gl.texStorage2D(gl.TEXTURE_2D, Math.floor(Math.log2(Math.max(w, h))) + 1, ifmt, w, h);
    else gl.texStorage2D(gl.TEXTURE_2D, 1, ifmt, w, h);
    if (data) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, fmt, type, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : filt);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filt);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (data && mips) gl.generateMipmap(gl.TEXTURE_2D);
    return t;
  }
  function fbo(...texs) {
    const gl = R.gl, f = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    texs.forEach((t, i) => gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0));
    gl.drawBuffers(texs.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (!ok) throw new Error('framebuffer incomplete');
    return f;
  }

  const bitmap = async (url, opt = {}) => {
    const r = await fetch(BASE + url); if (!r.ok) throw new Error(`${url}: ${r.status}`);
    return createImageBitmap(await r.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none', ...opt });
  };

  async function load() {
    R.state = 'loading'; R.prog = 0.02; R.msg = 'Opening pylon.jpg…';
    const gen = R.gen;
    try {
      if (!R.gl && !glInit()) { R.state = 'failed'; R.msg = 'This picture needs WebGL2.'; return; }
      const gl = R.gl;
      R.half = !!gl.getExtension('EXT_color_buffer_float');    // (again after a context restore: extensions do not survive it)
      const meta = R.meta || (R.meta = await (await fetch(BASE + 'meta.json')).json());
      R.prog = 0.1;
      const files = ['tiles_col.png', 'tiles_msk.png', 'maps.png', 'labels.png'];
      if (meta.ladder) files.push('ladder.png');
      const [ac, am, mp, lb, ld] = await Promise.all(files.map(bitmap));
      if (gen !== R.gen) return;
      R.prog = 0.5;
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
      const W = meta.W, H = meta.H;
      const T = R.T = {};
      T.atlC = tex2d(ac.width, ac.height, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR, ac);
      T.atlM = tex2d(am.width, am.height, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR, am);
      T.maps = tex2d(W, H, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR, mp, true);
      T.lab = tex2d(W, H, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST, lb);
      T.lad = ld ? tex2d(ld.width, ld.height, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST, ld) : tex2d(1, 1, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.NEAREST);
      [ac, am, mp, lb, ld].forEach(b => b?.close?.());
      const F = R.half ? [gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT] : [gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE];
      T.accC = tex2d(W, H, ...F, gl.LINEAR, null, true);
      T.accM = tex2d(W, H, ...F, gl.LINEAR, null, true);
      R.fbRig = fbo(T.accC, T.accM);
      R.gw = Math.ceil(W / 3); R.gh = Math.ceil(H / 3);
      T.g0 = tex2d(R.gw, R.gh, ...F, gl.LINEAR); T.g1 = tex2d(R.gw, R.gh, ...F, gl.LINEAR); T.g2 = tex2d(R.gw, R.gh, ...F, gl.LINEAR);
      R.fbG0 = fbo(T.g0); R.fbG1 = fbo(T.g1); R.fbG2 = fbo(T.g2);
      // the skies: one array, filled layer by layer as they arrive
      T.sky = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, T.sky);
      gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA8, SKY_W, SKY_H, NSKY);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.MIRRORED_REPEAT);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.MIRRORED_REPEAT);
      R.view = { w: 0, h: 0, tex: null, fb: null };
      R.P = {
        rig: compile(VS_RIG, FS_RIG, 'rig'), gdown: compile(VS_QUAD, FS_GDOWN, 'glow-down'), gblur: compile(VS_QUAD, FS_GBLUR, 'glow-blur'),
        comp: compile(VS_QUAD, FS_COMP, 'composite'), fin: compile(VS_QUAD, FS_FIN, 'finish'),
      };
      R.vao = gl.createVertexArray(); gl.bindVertexArray(R.vao);
      const vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      R.prog = 0.6; R.msg = 'Loading skies…';
      // skies: the one asked for first, then the day cycle from there
      const first = skyIndex(def.P.sky), k0 = SKY_ORDER.indexOf(first);
      const order = [first, ...SKY_ORDER.slice(k0 + 1), ...SKY_ORDER.slice(0, k0)];
      let next = 0;
      const worker = async () => {
        while (next < order.length) {
          const i = order[next++];
          try {
            const b = await bitmap(meta.sky_files[i], { resizeWidth: SKY_W, resizeHeight: SKY_H, resizeQuality: 'high', colorSpaceConversion: 'default' });
            if (gen !== R.gen) { b.close?.(); return; }
            R.queue.push([i, b]);
          } catch (e) { console.warn('powerline: sky', i, e.message); }
        }
      };
      Promise.all([worker(), worker(), worker()]);
      // ready once the first sky is on the GPU (uploads happen in frame(), one per frame)
      R.state = 'skies';
    } catch (e) {
      console.error('powerline: load failed', e);
      if (gen === R.gen) { R.state = 'failed'; R.msg = 'pylon.jpg could not be opened.'; }
    }
  }

  function uploadSkies() {
    if (!R.queue.length) return;
    const gl = R.gl, [i, b] = R.queue.shift();
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, R.T.sky);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, SKY_W, SKY_H, 1, gl.RGBA, gl.UNSIGNED_BYTE, b);
    b.close?.();
    R.sky[i] = true; R.nsky++;
    R.prog = 0.6 + 0.4 * R.nsky / NSKY;
    if (R.state === 'skies') { R.state = 'ready'; sim.started = false; }
  }

  // ======================================================================= the live driver (vj_state.Deck, played)
  const sim = {
    t: 0, E: 0.3, lvl: 0, started: false,
    cur: 4, prev: 4, blend: 1, tDur: 1, wkind: 0, big: 0, order: 6, stagger: BAY_STAGGER, edge: 0,
    seg: 0, segA: 0, segB: 0, tA: 0, tB: 0,
    split: null, splitN: 0, chop: null, chopHeld: 0, chopHit: 0, panel: null, shatterHeld: 0,
    pulses: [], flashes: [], spark: 0, flashSeed: 0,
    signIdx: 0, signUntil: -1,
    uni: 0, mir: 0, arm: new Float32Array(8), sweep: { held: false, t0: 0, v: 0, rel: -1, from: 0 },
    punch: 0, surge: 0,
    whip: null, whipDir: 1, strobe: null, neg: 0, darkHeld: false, dark: 0, rise: null, riseV: 0,
    beat: null, bar: null, s16: null, bp: 0,
    hit: { kick: 0, snare: 0, hat: 0 }, kickBar: false,
    pendingSky: -1, lastSkyP: null,
  };
  const A0 = window.AudioEngine;
  if (A0?.on) for (const k of ['kick', 'snare', 'hat']) A0.on(k, s => { sim.hit[k] = Math.max(sim.hit[k], s || 0.8); });

  const P = () => def.P;
  // The 8 arms a knob can lift on its own (K1–K4 top row: the cap and the top crossarm; K5–K8: the two below),
  // in knob order, and which arm each rig tile belongs to (a *_diag tile is part of its arm).
  const ARMS = ['capL', 'capR', 'topL', 'topR', 'midL', 'midR', 'lowL', 'lowR'];
  const ARM_TILE = { 'cap-1': 0, cap1: 1, arm0: 2, arm1: 3, arm2: 4, arm3: 5, arm4: 6, arm5: 7 };
  // a group's angle: the whole-rig lean, the mirrored breathe, and its own arm (positive lifts the tip on either side)
  const angle = tl => clamp(sim.uni + (sim.mir + (sim.arm[ARM_TILE[tl.name.replace('_diag', '')]] || 0)) * tl.side, -60, 60);
  const loaded = () => SKY_ORDER.filter(i => R.sky[i]);
  const vivid = (c, floor) => { const m = Math.max(...c); return m < floor ? c.map(v => Math.min(1, v * floor / m)) : c.slice(); };
  const beatLen = () => (A0 ? A0.beatLen() : 0.5);

  function setSkyParam(i) { sim.lastSkyP = def.P.sky = SKY_KEY[i]; }

  // Bring sky i in through the chosen transition (or straight away for 'cut').
  function goSky(i, style) {
    if (!R.sky[i]) { sim.pendingSky = i; return; }
    if (i === sim.cur && sim.blend >= 1) return;
    sim.pendingSky = -1;
    let st = style || P().trans;
    if (st === 'mixed') { const r = Math.random(); st = r < 0.32 ? 'dissolve' : r < 0.62 ? 'ripple' : r < 0.9 ? 'wave' : 'vsplit'; }
    sim.prev = sim.cur; sim.segB = sim.segA; sim.tB = sim.tA;
    sim.cur = i; sim.segA = ++sim.seg; sim.tA = 0;
    setSkyParam(i);
    const bl = beatLen();
    sim.blend = 0; sim.wkind = 0; sim.big = 0; sim.stagger = BAY_STAGGER;
    if (st === 'cut') { sim.blend = 1; sim.tDur = 0.001; }
    else if (st === 'dissolve') { sim.big = 1; sim.order = 0; sim.tDur = clamp(bl * 4, 0.9, 2.2); }
    else if (st === 'ripple') { sim.order = 6; sim.tDur = CUT_WIPE; }
    else if (st === 'wave') { sim.order = Math.floor(Math.random() * 6); sim.stagger = 0.35; sim.tDur = clamp(bl * 2, 0.5, 1.4); }
    else { sim.wkind = 1; sim.tDur = clamp(bl * 1.5, 0.35, 1.0); }
  }
  function stepSky(dir, style) {
    const L = loaded(); if (!L.length) return;
    const ord = P().order;
    let k = L.indexOf(sim.cur); if (k < 0) k = 0;
    let i;
    if (ord === 'random' && dir !== -1) { do { i = L[Math.floor(Math.random() * L.length)]; } while (L.length > 1 && i === sim.cur); }
    else if (ord === 'stride') i = L[(k + dir * 7 + L.length * 8) % L.length];
    else i = L[(k + dir + L.length) % L.length];
    goSky(i, style);
  }
  const otherSky = (off = 6) => { const L = loaded(); if (L.length < 2) return sim.cur; const k = Math.max(0, L.indexOf(sim.cur)); return L[(k + off) % L.length]; };

  function fire(down, s = 1, delay = 0) { sim.pulses.push({ t: sim.t + delay, down, s }); if (sim.pulses.length > MAXP) sim.pulses.shift(); }
  function flash(strong, s = 1) { sim.flashes.push({ t: sim.t, strong, s, seed: ++sim.flashSeed }); if (sim.flashes.length > 12) sim.flashes.shift(); }
  function recolour() { sim.signIdx++; if (P().signs === 'off') sim.signUntil = sim.t + beatLen() * 8; }
  function surge(s = 1) {
    fire(false, 1.8 * s); fire(true, 1.6 * s); fire(false, 1.2 * s, 0.07); fire(true, 1.0 * s, 0.1); fire(false, 0.8 * s, 0.16);
    flash(true, 2.4 * s); sim.spark = Math.max(sim.spark, 1.2 * s); sim.punch = Math.max(sim.punch, s); sim.surge = Math.max(sim.surge, s);
  }

  function sweepShape(u) {           // timeline.rig_pose 'sweep': 0 -> hard left -> hard right -> 0
    const lead = 0.15, cross = 0.6;
    if (u < lead) return -ease(u / lead);
    if (u < lead + cross) return -1 + 2 * ease((u - lead) / cross);
    return 1 - ease((u - lead - cross) / (1 - lead - cross));
  }

  function step(dt, A) {
    const p = P(), M = def.M;
    sim.t += dt;
    const t = sim.t, bp = A.beatPos, bl = beatLen();
    // energy: the reel's 0..1 curve, measured from the music instead of drawn
    const lv = clamp(A.level * 1.3 + A.bands.bass * 0.25);
    sim.lvl += (lv - sim.lvl) * (1 - Math.exp(-dt * 3));
    sim.E = clamp(0.18 + 0.82 * sim.lvl, 0, 1.5);

    // sky choice from the panel / menus (acts write it back silently, so only a real change lands here)
    if (p.sky !== sim.lastSkyP) { sim.lastSkyP = p.sky; goSky(skyIndex(p.sky)); }
    if (sim.pendingSky >= 0 && R.sky[sim.pendingSky]) goSky(sim.pendingSky);

    // beat grid
    const b = Math.floor(bp), s16 = Math.floor(bp * 4), bar = Math.floor(bp / 4);
    const newBeat = sim.beat !== null && b !== sim.beat, newBar = sim.bar !== null && bar !== sim.bar, new16 = sim.s16 !== null && s16 !== sim.s16;
    sim.beat = b; sim.bar = bar; sim.s16 = s16; sim.bp = bp;
    if (newBar) {
      sim.kickBar = true;
      const n = +p.auto;
      if (n > 0 && ((bar % n) + n) % n === 0) stepSky(1);
      if (p.signs === 'bars') sim.signIdx++;
    }
    if (newBeat && p.signs === 'beats') sim.signIdx++;

    // hits from the music
    const H = sim.hit;
    if (H.kick > 0) {
      if (p.onKick) fire(false, H.kick);
      if (p.flash > 0) { flash(sim.kickBar, H.kick * p.flash); }
      sim.kickBar = false;
    }
    if (H.snare > 0 && p.onSnare) fire(true, H.snare);
    if (H.hat > 0) sim.spark = Math.max(sim.spark, H.hat * 0.45);
    H.kick = H.snare = H.hat = 0;
    sim.spark *= Math.exp(-dt * 60 / 2.6);
    sim.punch *= Math.exp(-dt / 0.34);
    sim.surge *= Math.exp(-dt / 0.25);

    // strobe: a negative on every other 8th for a bar, counted on the grid so it lands with the music
    if (sim.strobe) {
      const n = Math.floor(bp * 2) - sim.strobe.e0;
      const on = n >= 0 && n < 8;
      sim.neg = on && !(n & 1) ? sim.strobe.s : 0;
      if (!on) sim.strobe = null;
    } else sim.neg = 0;
    // blackout: fast in, half a beat out; while held the line fires on every beat (out on the beat, down just after)
    sim.dark += ((sim.darkHeld ? 1 : 0) - sim.dark) * (1 - Math.exp(-dt * (sim.darkHeld ? 40 : 4 / bl)));
    if (sim.darkHeld && newBeat) { fire(false, 1.4); fire(true, 1.2, bl / 4); if (b % 4 === 0) flash(true, 1.6); }
    // riser: 8ths for a bar, then 16ths, out and down in turn, growing over two bars (the drop is in its off())
    if (sim.rise) {
      const r = clamp((t - sim.rise.t0) / (bl * 8));
      if (new16 && (r > 0.5 || !(s16 & 1))) { fire(!!(s16 & 2), 0.4 + 1.0 * r); sim.spark = Math.max(sim.spark, 0.3 + 0.8 * r); }
      sim.riseV = r;
    } else sim.riseV *= Math.exp(-dt / 0.12);

    // sky transition progress
    if (sim.blend < 1) { sim.blend = Math.min(1, sim.blend + dt / sim.tDur); sim.edge = sim.blend * 1.04 - 0.02; }
    sim.tA += dt; sim.tB += dt;

    // split: a second sky bleeding through and out again over half a bar
    if (sim.split) { sim.split.u = (t - sim.split.t0) / sim.split.dur; if (sim.split.u > 1) sim.split = null; }
    // chops: 16th notes while held
    if (sim.chopHeld > 0 && new16) {
      if (Math.random() < 0.45 + 0.4 * sim.chopHeld || !sim.chop) {
        const L = loaded();
        sim.chop = { t0: t, dur: bl / 4 * 0.85, sky: L[Math.floor(Math.random() * L.length)] ?? sim.cur, inv: Math.random() < 0.28 };
      }
    }
    if (sim.chop) { const u = (t - sim.chop.t0) / sim.chop.dur; sim.chopHit = 1 - u; if (u >= 1) { sim.chop = null; sim.chopHit = 0; } }
    // shatter: a different sky in every bay, reshuffled on 8ths (16ths when hit hard)
    if (sim.shatterHeld > 0) {
      const sub = sim.shatterHeld > 0.8 ? 4 : 2, stp = Math.floor(bp * sub);
      if (!sim.panel || stp !== sim.panel.step) {
        const L = loaded(), n = L.length || 1, seed = sim.panel?.seed ?? Math.floor(Math.random() * 1000), vr = Math.max(2, Math.round(3 + sim.shatterHeld * 5));
        sim.panel = { step: stp, seed, sky: Array.from({ length: 24 }, (_, i) => L[(seed + stp * 3 + (i % vr) * 7) % n] ?? sim.cur), pal: L[(seed + stp * 3) % n] ?? sim.cur };
      }
    }

    // the rig: beat-synced LFOs, a hand on it, and the sweep hold. Uniform (lean) and mirrored (breathe) at once.
    const cyc = bp / (4 * +p.rigBars);
    const sway = p.sway * (1 + 1.2 * (M.sway || 0));
    let uni = sway * Math.sin(TAU * cyc) + p.sweep * sweepShape(fract(cyc)) + p.turn;
    const mir = p.breathe * Math.sin(TAU * 2 * cyc);
    const sw = sim.sweep, D = Math.max(30, p.sweep);
    if (sw.held) {
      const tau = (t - sw.t0) / bl;
      sw.v = tau < 1 ? -ease(tau) : tau < 5 ? -1 + 2 * ease((tau - 1) / 4) : 1;
    } else if (sw.rel >= 0) {
      const u = (t - sw.rel) / (bl * 2);
      sw.v = sw.from * (1 - ease(u)); if (u >= 1) { sw.rel = -1; sw.v = 0; }
    }
    uni += D * sw.v;
    // whip: a hard throw of the whole rig that springs back past centre, its extremes landing on the beats, dying over ~3
    if (sim.whip) {
      const tau = (t - sim.whip.t0) / bl;
      uni += sim.whip.amp * Math.exp(-1.1 * tau) * Math.cos(Math.PI * tau);
      if (tau > 4) sim.whip = null;
    }
    const k = 1 - Math.exp(-dt * 16);
    sim.uni += (clamp(uni, -40, 40) - sim.uni) * k;
    sim.mir += (clamp(mir, -12, 12) - sim.mir) * k;
    ARMS.forEach((a, i) => { sim.arm[i] += (+p[a] - sim.arm[i]) * k; });

    sim.pulses = sim.pulses.filter(q => t - q.t < (q.down ? TRAVEL_DOWN : TRAVEL_OUT) * 1.9);
    sim.flashes = sim.flashes.filter(f => t - f.t < 1.0);
  }

  // sky plate drift: a bounded wander per sky (timeline.sky_motion, but it never runs into the plate's edge)
  function motion(seg, u) {
    const d = P().drift, a = rng(seg * 37 + 5) * TAU, spin = rng(seg * 53 + 11) > 0.5 ? 1 : -1;
    const L = 46, w = Math.max(1e-3, (60 * d) / L), s = Math.sin(w * u);
    const deg = spin * 2.6 * d * Math.sin(w * 0.7 * u);
    const th = deg * D2R;
    return [Math.cos(th), Math.sin(th), Math.cos(a) * L * s, Math.sin(a) * L * s * 0.6];
  }

  // ======================================================================= render: rig + glow (once per frame)
  function renderRig() {
    const gl = R.gl, m = R.meta, T = R.T, pr = R.P.rig, W = m.W, H = m.H;
    gl.bindVertexArray(R.vao);
    gl.bindFramebuffer(gl.FRAMEBUFFER, R.fbRig);
    gl.viewport(0, 0, W, H);
    gl.disable(gl.SCISSOR_TEST); gl.disable(gl.DEPTH_TEST);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.blendEquation(gl.FUNC_ADD);
    gl.useProgram(pr.p);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, T.atlC);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, T.atlM);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, T.maps);
    gl.uniform1i(pr.u.u_col, 0); gl.uniform1i(pr.u.u_msk, 1); gl.uniform1i(pr.u.u_maps, 2);
    gl.uniform2f(pr.u.u_canvas, W, H); gl.uniform2f(pr.u.u_atlas, m.atlas[0], m.atlas[1]);
    m.tiles.forEach((tl, i) => {
      const phi = i < m.n_groups ? -angle(tl) * D2R : 0;   // the shaft and what is pinned to it never move
      gl.uniform2f(pr.u.u_org, tl.org[0], tl.org[1]);
      gl.uniform2f(pr.u.u_size, tl.rect[2], tl.rect[3]);
      gl.uniform2f(pr.u.u_atl0, tl.rect[0], tl.rect[1]);
      gl.uniform2f(pr.u.u_pivot, tl.c[0], tl.c[1]);
      gl.uniform2f(pr.u.u_cs, Math.cos(phi), Math.sin(phi));
      gl.uniform1i(pr.u.u_diag, tl.diag ? 1 : 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    });
    gl.disable(gl.BLEND);
    gl.bindTexture(gl.TEXTURE_2D, T.accC); gl.generateMipmap(gl.TEXTURE_2D);
    gl.bindTexture(gl.TEXTURE_2D, T.accM); gl.generateMipmap(gl.TEXTURE_2D);
    // glow
    gl.viewport(0, 0, R.gw, R.gh);
    const gd = R.P.gdown, gb = R.P.gblur;
    gl.bindFramebuffer(gl.FRAMEBUFFER, R.fbG0); gl.useProgram(gd.p);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, T.accC);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, T.accM);
    gl.uniform1i(gd.u.u_col, 0); gl.uniform1i(gd.u.u_msk, 1); gl.uniform2f(gd.u.u_canvas, W, H);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.useProgram(gb.p); gl.uniform1i(gb.u.u_src, 0); gl.uniform2f(gb.u.u_sigma, 8 / 6, 10 / 6);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, R.fbG1); gl.bindTexture(gl.TEXTURE_2D, T.g0); gl.uniform2i(gb.u.u_dir, 1, 0); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, R.fbG2); gl.bindTexture(gl.TEXTURE_2D, T.g1); gl.uniform2i(gb.u.u_dir, 0, 1); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  // ======================================================================= render: one view
  const COVER = { top: 1, middle: 1, drift: 1 };
  function viewMap(w, h, framing, wall) {
    const m = R.meta, W = m.W, H = m.H, p = P();
    const zoom = Math.max(1, p.zoom) * (1 + 0.05 * sim.punch + 0.05 * (def.M.punch || 0) + 0.16 * sim.riseV);
    let s, fold = 0, cy;
    const drift = 0.5 - 0.5 * Math.cos(TAU * ((A0?.beatPos || sim.t * 2) / 64));
    if (COVER[framing]) {
      // fit: 0 crops the plate to fill the window; 1 scales down until the whole pole's height fits, and the extra
      // width either side becomes sky (the conductors sag away out of the plate, as in 'One pylon')
      const sc = Math.min(W / w, H / h), sf = Math.max(sc, H / h);
      s = (sc + (sf - sc) * clamp(+(p.fit ?? 1))) / zoom;
      if (w * s > W + 0.5) fold = 2;
    } else { s = H / h / zoom; fold = framing === 'fade' ? 2 : 1; }
    const vw = w * s, vh = h * s;
    const fy = framing === 'top' ? 0.0 : framing === 'drift' ? drift : 0.5;
    cy = vh / 2 + (H - vh) * fy;
    // top: the cap and the first crossarm with its two signs; zoomed in, centred on the crossarm itself
    if (framing === 'top') cy = 280 + (vh / 2 + 4 - 280) * clamp((vh - 200) / 220);
    cy = clamp(cy, vh / 2, H - vh / 2);
    let cx = W / 2;
    if (fold === 0) cx = clamp(cx + Math.sin(sim.t * TAU / 9.7) * 6 * (zoom - 1), vw / 2, W - vw / 2);
    const k = fold ? Math.max(1, vw / (m.plate[0] * 0.92), vh / (m.plate[1] * 0.92)) : 1;
    // the span between pylons; for one pylon, long enough that the next tower stands just past the frame edge
    const gap = fold === 1 ? Math.max(W * 0.3, vw / 3 - W) : Math.max(W * 0.42, 2 * (vw / 2 - W / 2) + 40);
    return { s, O: [cx - vw / 2, cy - vh / 2], fold, k, gap, sag: Math.min(gap * 0.16, 140) };
  }

  function ensureView(w, h) {
    const gl = R.gl, V = R.view;
    if (R.cv.width < w || R.cv.height < h) { R.cv.width = Math.max(R.cv.width, w); R.cv.height = Math.max(R.cv.height, h); }
    if (V.w < w || V.h < h) {
      V.w = Math.max(V.w, w); V.h = Math.max(V.h, h);
      if (V.tex) { gl.deleteTexture(V.tex); gl.deleteFramebuffer(V.fb); }
      V.tex = tex2d(V.w, V.h, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, gl.LINEAR);
      V.fb = fbo(V.tex);
    }
  }

  const BUF = { carry: new Float32Array(64), rk: new Float32Array(24), rs: new Float32Array(24), pul: new Float32Array(MAXP * 4), panel: new Int32Array(24) };
  function renderView(w, h, framing, wall) {
    const gl = R.gl, m = R.meta, T = R.T, p = P(), M = def.M;
    w = Math.max(1, Math.min(2048, Math.round(w))); h = Math.max(1, Math.min(2048, Math.round(h)));
    ensureView(w, h);
    const vm = viewMap(w, h, framing, wall);
    const c = R.P.comp, u = c.u;
    gl.bindVertexArray(R.vao);
    gl.bindFramebuffer(gl.FRAMEBUFFER, R.view.fb);
    gl.viewport(0, 0, w, h);
    gl.disable(gl.BLEND);
    gl.useProgram(c.p);
    const bind = (unit, target, t, name) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(target, t); gl.uniform1i(u[name], unit); };
    bind(0, gl.TEXTURE_2D, T.accC, 'u_accC'); bind(1, gl.TEXTURE_2D, T.accM, 'u_accM'); bind(2, gl.TEXTURE_2D, T.g2, 'u_glow');
    bind(3, gl.TEXTURE_2D, T.maps, 'u_maps'); bind(4, gl.TEXTURE_2D, T.lab, 'u_lab'); bind(5, gl.TEXTURE_2D_ARRAY, T.sky, 'u_sky'); bind(6, gl.TEXTURE_2D, T.lad, 'u_lad');
    const L = m.ladder, ladOn = !!L && Math.abs(sim.uni) >= 2;
    gl.uniform1i(u.u_ladOn, ladOn ? 1 : 0);
    if (ladOn) {
      const kq = clamp(Math.round(sim.uni) - L.deg0, 0, L.n - 1), cell = kq >> 2;
      gl.uniform1i(u.u_ladChan, kq & 3);
      gl.uniform2i(u.u_ladCell, (cell % L.cols) * L.cell[0], Math.floor(cell / L.cols) * L.cell[1]);
      gl.uniform2i(u.u_ladDim, L.cell[0], L.cell[1]);
    }
    gl.uniform2f(u.u_canvas, m.W, m.H); gl.uniform2f(u.u_plate, m.plate[0], m.plate[1]); gl.uniform2f(u.u_view, w, h);
    gl.uniform2f(u.u_O, vm.O[0], vm.O[1]); gl.uniform1f(u.u_s, vm.s); gl.uniform1f(u.u_k, vm.k); gl.uniform1i(u.u_fold, vm.fold);
    gl.uniform1f(u.u_gap, vm.gap); gl.uniform1f(u.u_sag, vm.sag);
    gl.uniform1f(u.u_axis, m.axis); gl.uniform1f(u.u_pgmax, m.pole_glow_max);
    const E = clamp(sim.E * (1 + 0.6 * (M.energy || 0)), 0, 1.6);
    gl.uniform1f(u.u_E, E);
    // carry table: slot 0 static, slot g+1 the inverse rotation of group g (cos phi, sin phi, pivot)
    const carry = BUF.carry; carry.fill(0); carry[0] = 1;
    for (let g = 0; g < m.n_groups; g++) {
      const tl = m.tiles[g], phi = -angle(tl) * D2R;
      carry.set([Math.cos(phi), Math.sin(phi), tl.c[0], tl.c[1]], (g + 1) * 4);
    }
    gl.uniform4fv(u.u_carry, carry);
    // sky
    gl.uniform1i(u.u_skyA, sim.cur); gl.uniform1i(u.u_skyB, sim.prev);
    gl.uniform4fv(u.u_motA, motion(sim.segA, sim.tA)); gl.uniform4fv(u.u_motB, motion(sim.segB, sim.tB));
    gl.uniform1f(u.u_blend, sim.blend); gl.uniform1f(u.u_stagger, sim.stagger); gl.uniform1f(u.u_edge, sim.edge);
    const big = sim.big && !ladOn;   // the ladder only knows the 24 small bays
    gl.uniform1i(u.u_wkind, sim.wkind); gl.uniform1i(u.u_big, big ? 1 : 0);
    const ranks = big ? m.order_ranks_big[sim.order] : m.order_ranks[sim.order];
    const rk = BUF.rk; rk.fill(0); rk.set(ranks); gl.uniform1fv(u.u_rankA, rk); gl.uniform1f(u.u_nA, ranks.length);
    let pal = sim.blend >= 0.5 ? sim.cur : sim.prev;
    if (sim.panel) {
      gl.uniform1i(u.u_panel, 1); BUF.panel.set(sim.panel.sky); gl.uniform1iv(u.u_panelSky, BUF.panel); gl.uniform1i(u.u_panelN, 24); pal = sim.panel.pal;
    } else gl.uniform1i(u.u_panel, 0);
    const sp = sim.split;
    if (sp) {
      const kind = SPLITS[sp.kind];
      gl.uniform1i(u.u_split, kind.startsWith('bays_') ? 10 + ORDERS.indexOf(kind.slice(5)) : 1);
      gl.uniform1f(u.u_splitU, clamp(sp.u)); gl.uniform1i(u.u_splitLayer, sp.sky); gl.uniform1i(u.u_splitN, 2);
      const rs = BUF.rs; rs.fill(0); rs.set(m.order_ranks[kind.startsWith('bays_') ? ORDERS.indexOf(kind.slice(5)) : 0]); gl.uniform1fv(u.u_rankS, rs);
    } else gl.uniform1i(u.u_split, -1);
    if (sim.chop) { gl.uniform1i(u.u_chop, 1); gl.uniform1i(u.u_chopLayer, sim.chop.sky); gl.uniform1i(u.u_chopInv, sim.chop.inv ? 1 : 0); pal = sim.chop.sky; }
    else gl.uniform1i(u.u_chop, 0);
    gl.uniform1f(u.u_chopHit, sim.chopHit);
    // relight from the palette of what is behind the steel
    gl.uniform3fv(u.u_key, m.keys[pal]); gl.uniform3fv(u.u_shadow, m.shadows[pal]);
    gl.uniform1f(u.u_lit, clamp((m.bright[pal] / 0.62) ** 1.40, 0.26, 1.10));
    gl.uniform1f(u.u_rlo, m.ramp_lo); gl.uniform1f(u.u_rhi, m.ramp_hi); gl.uniform1f(u.u_relight, p.relight);
    gl.uniform1f(u.u_pump, 1 + 0.28 * (M.pump || 0) + 0.22 * sim.surge);
    // ID signs
    const signOn = p.signs !== 'off' || sim.t < sim.signUntil;
    gl.uniform1i(u.u_sign, signOn ? 1 : 0);
    const pool = m.sign_pool, n = pool.length;
    gl.uniform3fv(u.u_signA, pool[(sim.signIdx * 7) % n]); gl.uniform3fv(u.u_signB, pool[(sim.signIdx * 7 + 9) % n]);
    // pole flashes, summed
    const fp = [0, 0, 0], si = sim.cur;
    for (const f of sim.flashes) {
      const dt = sim.t - f.t, dec = f.strong ? 0.115 : 0.075;
      const e = dt < 0 ? 0 : dt < 0.012 ? dt / 0.012 : Math.exp(-(dt - 0.012) / dec);
      if (e <= 0.004) continue;
      const cl = m.clusters[si], col = f.strong && f.seed % 3 === 0 ? m.comps[si] : cl[(f.seed * 2) % cl.length];
      const amp = (0.14 + 0.20 * E) * (f.strong ? 1.30 : 1.0) * e * f.s;
      vivid(col, 0.62).forEach((v, i) => { fp[i] += v * amp; });
    }
    gl.uniform3fv(u.u_flashPole, fp); gl.uniform3fv(u.u_flashGlow, fp.map(v => v * 0.28));
    // electricity
    const pul = BUF.pul; pul.fill(0); let np = 0;
    for (const q of sim.pulses) {
      const dt = sim.t - q.t; if (dt < 0) continue;
      const travel = q.down ? TRAVEL_DOWN : TRAVEL_OUT, life = travel * 1.9; if (dt > life) continue;
      const g = (q.down ? 0.52 + 0.44 * E : 0.95 + 0.75 * E) * (1 - dt / life) * q.s * p.elec;
      pul.set([dt / travel, g, q.down ? 1 : 0, 0], np * 4); np++;
    }
    gl.uniform4fv(u.u_pulse, pul); gl.uniform1i(u.u_np, np);
    const pc = vivid(m.accents[si], 0.60);
    gl.uniform3fv(u.u_pcol, pc); gl.uniform3fv(u.u_phot, pc.map(v => Math.min(v * 0.35 + 0.65, 1)));
    gl.uniform1f(u.u_spark, sim.spark * (0.5 + 0.7 * E) * p.spark); gl.uniform3fv(u.u_scol, vivid(m.keys[si], 0.80));
    gl.uniform1f(u.u_dark, sim.dark); gl.uniform1f(u.u_vig, 0.30 + 0.4 * sim.riseV); gl.uniform1f(u.u_left, wall ? 0.28 : 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    // finish into the default framebuffer, flipped upright
    const f = R.P.fin;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    gl.useProgram(f.p);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, R.view.tex); gl.uniform1i(f.u.u_src, 0);
    gl.uniform2f(f.u.u_view, w, h); gl.uniform2f(f.u.u_tex, R.view.w, R.view.h);
    const shift = p.chroma * (3 * (sim.chopHit > 0.35 ? sim.chopHit : 0) + 5 * (M.chroma || 0) + 3 * sim.surge + 4 * sim.riseV) * Math.max(0.6, w / 640);
    gl.uniform1f(f.u.u_shift, shift); gl.uniform1f(f.u.u_neg, sim.neg);
    gl.uniform1f(f.u.u_grain, (0.007 + 0.004 * E) * p.grain);
    gl.uniform1f(f.u.u_seed, Math.floor(sim.t * 60) % 997 * 13.7);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return true;
  }

  // ======================================================================= placeholder while loading / without WebGL2
  function placeholder(g, w, h) {
    if (!preview) { preview = new Image(); preview.src = BASE + 'preview.jpg'; }
    g.fillStyle = '#10141c'; g.fillRect(0, 0, w, h);
    if (preview.complete && preview.naturalWidth) {
      const s = Math.max(w / preview.naturalWidth, h / preview.naturalHeight) * 1.02;
      const iw = preview.naturalWidth * s, ih = preview.naturalHeight * s;
      g.globalAlpha = R.state === 'failed' ? 0.85 : 0.45;
      g.drawImage(preview, (w - iw) / 2, Math.min(0, (h - ih) * 0.25), iw, ih);
      g.globalAlpha = 1;
    }
    const bw = Math.min(220, w * 0.7), bx = (w - bw) / 2, by = h / 2 + 6;
    g.font = `${Math.max(10, Math.min(13, w / 26))}px Tahoma, Verdana, sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'bottom';
    g.fillStyle = 'rgba(0,0,0,.6)'; g.fillText(R.msg || 'Opening pylon.jpg…', w / 2 + 1, by - 3);
    g.fillStyle = '#fff'; g.fillText(R.msg || 'Opening pylon.jpg…', w / 2, by - 4);
    if (R.state === 'failed') return;
    // an XP progress bar: green blocks in a sunken white trough
    g.fillStyle = '#fff'; g.fillRect(bx, by, bw, 14);
    g.strokeStyle = '#7a8fa8'; g.strokeRect(bx + 0.5, by + 0.5, bw - 1, 13);
    const nb = Math.floor((bw - 6) / 9), on = Math.round(nb * clamp(R.prog));
    for (let i = 0; i < on; i++) {
      const gr = g.createLinearGradient(0, by + 2, 0, by + 12); gr.addColorStop(0, '#b8f0a8'); gr.addColorStop(0.5, '#2ec02a'); gr.addColorStop(1, '#a8e898');
      g.fillStyle = gr; g.fillRect(bx + 3 + i * 9, by + 3, 7, 8);
    }
  }

  // live = the scene can be drawn this frame
  function ready() {
    if (R.state === 'idle') load();
    return R.state === 'ready' && R.gl && !R.gl.isContextLost();
  }

  const pct = v => Math.round(v * 100) + '%', deg = v => (v > 0 ? '+' : '') + (+v).toFixed(1) + '°';
  const ARM = { min: -45, max: 45, step: 1, def: 0, fmt: deg, menu: 'Arms' };   // step 1: a knob at its centre (64/127) lands on 0
  const def = SHOWS.register({
    key: 'powerline',
    name: 'Power Line',
    title: 'pylon.jpg - Windows Picture and Fax Viewer',
    icon: 'icon-image',
    desc: 'A transmission pylon under 20 skies: bays, relight, electricity on the beat',
    hires: true,

    params: {
      sky: { label: 'Sky', options: SKY_OPTS, def: 'sunrise-1', menu: 'Sky' },
      auto: { label: 'Change sky', options: { 0: 'Hold the sky', 1: 'New sky every bar', 2: 'Every 2 bars', 4: 'Every 4 bars', 8: 'Every 8 bars' }, def: '4', menu: 'Sky' },
      order: { label: 'Sky order', options: { day: 'Walk the day cycle', stride: 'Stride the day (contrast)', random: 'Random sky' }, def: 'day', menu: 'Sky' },
      trans: { label: 'Transition', options: { mixed: 'Mixed transitions', dissolve: 'Bay-by-bay dissolve', ripple: 'Bay ripple cut', wave: 'Split wave', vsplit: 'Hard vertical split', cut: 'Plain cut' }, def: 'mixed', menu: 'Sky' },
      drift: { label: 'Sky drift', min: 0, max: 1, step: 0.01, def: 0.35, fmt: pct, menu: 'Sky' },

      sway: { label: 'Sway', min: 0, max: 8, step: 0.1, def: 2.6, fmt: v => (+v).toFixed(1) + '°', menu: 'Rig' },
      breathe: { label: 'Breathe', min: 0, max: 8, step: 0.1, def: 1.2, fmt: v => (+v).toFixed(1) + '°', menu: 'Rig' },
      sweep: { label: 'Sweep', min: 0, max: 40, step: 0.5, def: 0, fmt: v => (+v).toFixed(0) + '°', menu: 'Rig' },
      turn: { label: 'Turn the rig', min: -40, max: 40, step: 0.5, def: 0, fmt: deg, menu: 'Rig' },
      rigBars: { label: 'Rig cycle', options: { 2: 'Rig cycle: 2 bars', 4: 'Rig cycle: 4 bars', 8: 'Rig cycle: 8 bars' }, def: '4', menu: 'Rig' },

      armKnobs: { label: 'MPK knobs play the arms', bool: true, def: true, menu: 'Arms' },
      capL: { label: 'Cap, left', ...ARM },
      capR: { label: 'Cap, right', ...ARM },
      topL: { label: 'Top arm, left', ...ARM },
      topR: { label: 'Top arm, right', ...ARM },
      midL: { label: 'Middle arm, left', ...ARM },
      midR: { label: 'Middle arm, right', ...ARM },
      lowL: { label: 'Bottom arm, left', ...ARM },
      lowR: { label: 'Bottom arm, right', ...ARM },

      elec: { label: 'Electricity', min: 0, max: 2, step: 0.01, def: 1, fmt: pct, menu: 'Power' },
      onKick: { label: 'Fire out on kicks', bool: true, def: true, menu: 'Power' },
      onSnare: { label: 'Fire down on snares', bool: true, def: true, menu: 'Power' },
      flash: { label: 'Pole flash', min: 0, max: 1.5, step: 0.01, def: 0.7, fmt: pct, menu: 'Power' },
      spark: { label: 'Insulator sparkle', min: 0, max: 2, step: 0.01, def: 1, fmt: pct, menu: 'Power' },
      signs: { label: 'Sign colours', options: { off: 'Signs: yellow', bars: 'Recolour signs every bar', beats: 'Recolour signs every beat' }, def: 'bars', menu: 'Power' },

      framing: { label: 'Framing', options: { top: 'Top crossarm', middle: 'Middle of the pole', drift: 'Slow vertical drift', line: 'Line of pylons (wide)', fade: 'One pylon (wide)' }, def: 'top', menu: 'View' },
      zoom: { label: 'Zoom', min: 1, max: 3, step: 0.01, def: 1, fmt: v => (+v).toFixed(2) + '×', menu: 'View' },
      fit: { label: 'Fit to screen', min: 0, max: 1, step: 0.01, def: 1, fmt: pct, menu: 'View' },
      relight: { label: 'Relight', min: 0, max: 1, step: 0.01, def: 1, fmt: pct, menu: 'View' },
      chroma: { label: 'Chromatic split', min: 0, max: 2, step: 0.01, def: 0.6, fmt: pct, menu: 'View' },
      grain: { label: 'Grain', min: 0, max: 4, step: 0.01, def: 1, fmt: pct, menu: 'View' },
      wall: { label: 'As wallpaper', options: { line: 'Wallpaper: line of pylons', fade: 'Wallpaper: one pylon' }, def: 'line', menu: 'View' },
    },

    acts: {
      next: { label: 'Next sky', short: 'Next sky', key: 'F6', run() { stepSky(1); } },
      prev: { label: 'Previous sky', short: 'Prev sky', run() { stepSky(-1); } },
      random: { label: 'Random sky', short: 'Random', run() { const L = loaded().filter(i => i !== sim.cur); if (L.length) goSky(L[Math.floor(Math.random() * L.length)]); } },
      out: { label: 'Fire out along the wires', short: 'Fire out', run(s) { fire(false, 0.6 + 0.6 * s); } },
      down: { label: 'Fire down the shaft', short: 'Fire down', run(s) { fire(true, 0.6 + 0.6 * s); } },
      surge: { label: 'Surge (everything at once)', short: 'Surge', key: 'F7', run(s) { surge(0.5 + 0.5 * s); SHOWS.emit('surge', { s }); } },
      flash: { label: 'Pole flash', short: 'Flash', run(s) { flash(true, 1.0 + 1.0 * s); } },
      chop: { label: 'Sky chop', short: 'Chop', run(s) { sim.chopHeld = Math.max(0.2, s); sim.chop = null; sim.s16 = null; const L = loaded(); sim.chop = { t0: sim.t, dur: beatLen() / 4 * 0.85, sky: L[Math.floor(Math.random() * L.length)] ?? sim.cur, inv: false }; }, off() { sim.chopHeld = 0; } },
      shatter: { label: 'Shatter the bays', short: 'Shatter', run(s) { sim.shatterHeld = Math.max(0.2, s); sim.panel = null; }, off() { sim.shatterHeld = 0; sim.panel = null; } },
      split: { label: 'Split', short: 'Split', run() { const k = sim.splitN++ % SPLITS.length; sim.split = { t0: sim.t, dur: Math.max(0.35, beatLen() * 2), kind: k, sky: otherSky(6), u: 0 }; } },
      sweep: { label: 'Sweep the rig', short: 'Sweep', run() { Object.assign(sim.sweep, { held: true, t0: sim.t, rel: -1 }); }, off() { const s = sim.sweep; if (!s.held) return; s.held = false; s.rel = sim.t; s.from = s.v; } },
      signs: { label: 'Recolour the signs', short: 'Signs', run() { recolour(); } },
      whip: { label: 'Whip the rig', short: 'Whip', run(s) { sim.whipDir = -sim.whipDir; sim.whip = { t0: sim.t, amp: sim.whipDir * (14 + 18 * s) }; fire(false, 0.8 + 0.6 * s); } },
      strobe: { label: 'Negative strobe (one bar)', short: 'Strobe', run(s) { sim.strobe = { e0: Math.floor((sim.bp || 0) * 2), s: 0.6 + 0.4 * s }; flash(true, 1.2 * s); } },
      dark: { label: 'Blackout (only the power lit)', short: 'Blackout', run(s) { sim.darkHeld = true; fire(false, 1 + 0.6 * s); fire(true, 1 + 0.4 * s); }, off() { sim.darkHeld = false; } },
      arms: { label: 'Arms back to rest', short: 'Arms rest', run() { for (const a of ARMS) SHOWS.host.set(def, a, 0); } },
      riser: { label: 'Riser (release to drop)', short: 'Riser', run() { sim.rise = { t0: sim.t }; }, off() { if (!sim.rise) return; const r = sim.riseV; sim.rise = null; surge(0.5 + 0.5 * r); SHOWS.emit('surge', { s: r }); } },
    },
    pads: {
      A: ['next', 'out', 'down', 'surge', 'flash', 'chop', 'shatter', 'split'],
      B: ['prev', 'random', 'sweep', 'signs', 'whip', 'strobe', 'dark', 'riser'],
    },
    knobs: ARMS,                       // MPK knobs 1..8, while this show has the floor and armKnobs is on
    knobsOn: () => def.P.armKnobs,

    mods: {
      energy: ['Electricity energy', 'level', 0.6],
      sway: ['Rig sway push', 'bass', 0.3],
      chroma: ['Chromatic split', 'snare', 0.5],
      pump: ['Sky brightness pump', 'kick', 0.25],
      punch: ['Camera punch', 'kick', 0.3],
    },

    frame(dt, A, live) {
      if (!live) return;
      try {
        if (R.state === 'idle') load();
        if (R.state !== 'ready' && R.state !== 'skies') return;
        if (R.gl.isContextLost()) return;
        uploadSkies();
        if (R.state !== 'ready') return;
        if (!sim.started) {          // first light: straight onto the asked-for sky (or whatever arrived first)
          sim.started = true;
          const want = skyIndex(def.P.sky), i = R.sky[want] ? want : loaded()[0];
          sim.cur = sim.prev = i; sim.blend = 1; sim.lastSkyP = def.P.sky;
          if (i !== want) sim.pendingSky = want;
        }
        step(Math.min(0.1, dt), A);
        renderRig();
      } catch (e) { console.error('powerline:', e); R.state = 'failed'; R.msg = 'pylon.jpg could not be shown.'; }
    },

    init() {},
    draw(st, g, w, h) {
      if (!ready()) return placeholder(g, w, h);
      try {
        if (renderView(w, h, P().framing, false)) g.drawImage(R.cv, 0, R.cv.height - h, w, h, 0, 0, w, h);
      } catch (e) { console.error('powerline:', e); R.state = 'failed'; placeholder(g, w, h); }
    },

    wall: {
      name: 'Power line',
      draw(g, w, h) {
        if (!ready()) return placeholder(g, w, h);
        try {
          if (renderView(w, h, P().wall === 'fade' ? 'fade' : 'line', true)) g.drawImage(R.cv, 0, R.cv.height - h, w, h, 0, 0, w, h);
        } catch (e) { console.error('powerline:', e); R.state = 'failed'; }
      },
    },
  });
  def._debug = { R, sim };   // console access for testing (T.def._debug)

  // lightning elsewhere on the desktop: a hard surge down the shaft and out the wires
  SHOWS.on('strike', a => { const s = typeof a === 'number' ? a : (a && a.s) ?? 1; surge(clamp(0.6 + 0.4 * s)); });
})();
