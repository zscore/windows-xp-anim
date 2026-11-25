// XP VJ — Fountain (key 'mandala', kept so saved sets still load): a live port of pixel-mandala's cascade.html (a pixel temple of waterfalls and water-driven
// machines on black), laid out wide for the 16:9 stage.
//
// The simulation is the original's: every step each spring's water is traced pixel by pixel through a collision
// mask, so the streams re-route as the diamonds, wheels, sōzu, seesaw and buckets they turn move. What is new:
//   - a wide front, 1136×640 instead of 360×640. The original temple stands in the middle; each wing adds two more
//     towers (spring, turning diamond, ledges, bowl, sōzu, wheel, basins) and a curtain over a field of pins, so the
//     mandala fans out to both edges.
//   - perform controls: flow, neon, rain, spray, ledges (their own cycle / flip on the beat / solid), speed and
//     freeze, a drop (hold to choke the springs, let go to flood), palettes (channel swaps that turn the night-blue
//     water molten, jade, ultraviolet, ...), framings with cuts on the bar.
//   - audio: bass swells the springs, kicks shove the diamonds (mirrored, so the mandala stays symmetric), snares
//     flicker the ledges, hats run neon down the streams, kicks flare the gems.
//   - hands: your mouse over the window is the pixel glove (press on a part to turn it by hand; water lands on the
//     glove), and the desktop's ghost cursors become gloves too; a ghost click flicks the nearest wheel.
//
// Threads: the whole simulation and its 1136×640 picture live in SIM(), which runs in a Worker (it is
// self-contained and started from its own source text), so the stage's frame only pays for drawing a bitmap. The
// page sends a tick (time, knob values, hands, events) whenever the last frame has come back; the worker steps,
// renders, and answers with an ImageBitmap plus the sounds that happened. If a Worker can't be started, the same
// SIM() runs in the page.
(() => {
  if (!window.SHOWS) return;
  const W = 1136, H = 640, CX = W / 2, TAU = Math.PI * 2;
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;

  // =====================================================================================================
  // SIM — runs in the worker. Nothing from outside this function is visible in there.
  // =====================================================================================================
  function SIM(self) {
  const W = 1136, H = 640, CX = W / 2, N = W * H * 4;
  const OX = CX - 180;          // the original 360-wide temple sits here
  const L = x => OX + x;        // an x in the original layout's left half → the wide front
  const POOL = 594;             // water surface of the lake
  const TAU = Math.PI * 2;
  const bitmaps = typeof OffscreenCanvas !== 'undefined';
  const OFF = bitmaps ? new OffscreenCanvas(W, H) : Object.assign(document.createElement('canvas'), { width: W, height: H });
  const octx = OFF.getContext('2d');
  const img = new ImageData(W, H), O = img.data, O32 = new Uint32Array(O.buffer);
  let T = null;       // buffer currently being drawn into
  let drawOn = true;  // false on simulation steps that won't be shown: shapes only write the collision mask

  // ---------- utils ----------
  function rng(seed) {
    return function () {
      seed |= 0; seed = seed + 0x6D2B79F5 | 0;
      let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  const hex = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  const lerp = (a, b, k) => a + (b - a) * k;
  const lerpC = (a, b, k) => [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)];
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const mod = (a, n) => ((a % n) + n) % n;
  const MX = x => 2 * CX - x; // mirror across the center column

  function h2(x, y) {
    let n = (Math.imul(x, 374761393) + Math.imul(y, 668265263)) | 0;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  }
  function vnoise(x, y) {
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const a = h2(xi, yi), b = h2(xi + 1, yi), c = h2(xi, yi + 1), d = h2(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }
  const fbm = (x, y) => vnoise(x, y) * .5 + vnoise(x * 2.1, y * 2.1) * .3 + vnoise(x * 4.3, y * 4.3) * .2;
  const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map(v => v / 16 - .5);

  // "over" blend into the current buffer (straight alpha; on the opaque output it is a plain over)
  function mix(x, y, c, a = 1) {
    x |= 0; y |= 0;
    if (x < 0 || y < 0 || x >= W || y >= H || a <= 0) return;
    const i = (y * W + x) << 2, oa = T[i + 3] / 255;
    if (a >= 1 || oa === 0) { T[i] = c[0]; T[i + 1] = c[1]; T[i + 2] = c[2]; T[i + 3] = (a > 1 ? 1 : a) * 255; return; }
    const na = a + oa * (1 - a), k = a / na;
    T[i] += (c[0] - T[i]) * k; T[i + 1] += (c[1] - T[i + 1]) * k; T[i + 2] += (c[2] - T[i + 2]) * k; T[i + 3] = na * 255;
  }
  const put = (x, y, c) => mix(x, y, c, 1);
  function line(x0, y0, x1, y1, c, a) {
    x0 = Math.round(x0); y0 = Math.round(y0); x1 = Math.round(x1); y1 = Math.round(y1);
    const dx = Math.abs(x1 - x0), sx = x0 < x1 ? 1 : -1, dy = -Math.abs(y1 - y0), sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (let n = 0; n < 3000; n++) {
      mix(x0, y0, c, a);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
  }

  // ---------- palette ----------
  const C = {
    ink: hex('#07070d'), inkRim: hex('#2a2f48'), shine: hex('#c8d0e8'), gold: hex('#ffe9a8'),
    navy: hex('#13205e'), deep: hex('#0d1640'), white: hex('#f4f6ff'), mist: hex('#e2e8ff'),
    stone0: hex('#1a2560'), stone1: hex('#26368a'), stone2: hex('#3a52b8'), stoneTop: hex('#9fb4ff'),
    purpleDk: hex('#3a2a8a'), purpleEdge: hex('#a07ae8'),
    foam: hex('#f4fcff'), facet0: hex('#7d8fc0'), facet1: hex('#a8b8e0'), pupil: hex('#3fb8e0'),
    guide: hex('#1a3f9a'), jade0: hex('#35b096'), jade1: hex('#2fa48e'),
  };
  const BG = [11, 15, 28];
  const WATER = ['#1f4fb8', '#2f78d8', '#4a9ae8', '#5cb4f0', '#93dcff', '#c8f0ff', '#f4fcff'].map(hex);
  const RAIN = ['#c9f2e2', '#9fe3d8', '#bfe9f5', '#d2c4f5', '#b9a6ec', '#f0f4ff', '#f3c6dc', '#86c9ee', '#5fd3be', '#e8f7b0', '#a8b8f4'].map(hex);
  const NEON = ['#3dfcff', '#ff4fd8', '#a46bff', '#4dffb0'].map(hex);
  const TILE = ['#2fd3c0', '#1e48c8', '#8f5ae6', '#f39a3c', '#3bb6f0', '#5ee08a', '#e75fa8'].map(hex);
  const CIRC = ['#1d47c9', '#f08d2e', '#9b52e0', '#e9f4ff', '#1f2e7a', '#ffd84a'].map(hex);
  const SILVER = ['#5d6582', '#aeb6cc', '#e4e8f2', '#8a92ac'].map(hex);
  const GEM_TOP = ['#e8fff0', '#bff7c8', '#7fe8a0', '#3fc78a', '#9af0d0'].map(hex);
  const GEM_SIDE = ['#ff9ae8', '#ff5fd0', '#c040e0', '#7a3ae0', '#3a6af0'].map(hex);
  const GEM_LIP = ['#ffd0e0', '#ff7fa8', '#ff4f88', '#5fd6d6', '#2a9fc0'].map(hex);
  const GEM_WING = ['#fff4c8', '#ffd86a', '#ff9a3c', '#3fd6c8', '#2a7ad0'].map(hex);

  // live amounts the drawing reads (set once per frame from the knobs, mods and acts)
  const K = { neon: 1, rain: 1, spray: 1, flare: 0, flow: 1, flicker: 0, shimmer: 1, lake: true, spin: 0, vanish: false, ledges: 'cycle', pal: 'night', palPrev: 'night', palK: 1, strobe: -1, dark: 0 };

  // ============================================================
  // SHAPES — every piece of the temple is a shape in its own local coordinates, rasterized each step with a
  // rotation and a "phase" (1 = solid, 0 = gone, in between = ordered-dither dissolve). Solid shapes also write the
  // collision mask the water reads.
  // ============================================================
  const mask = new Uint8Array(W * H);
  // box: [u0, u1, v0, v1], the shape's extent in its own coordinates, used to tighten the scan when it isn't turned
  function raster(x0, y0, ang, R, col, phase = 1, isSolid = true, box = null) {
    if (phase <= 0) return;
    const ca = Math.cos(ang), sa = Math.sin(ang), bx = box && ang === 0;
    const xa = Math.max(0, Math.floor(bx ? x0 + box[0] : x0 - R)), xb = Math.min(W - 1, Math.ceil(bx ? x0 + box[1] : x0 + R));
    const ya = Math.max(0, Math.floor(bx ? y0 + box[2] : y0 - R)), yb = Math.min(H - 1, Math.ceil(bx ? y0 + box[3] : y0 + R));
    for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) {
      if (phase < 1 && phase <= BAYER[(y & 3) * 4 + (x & 3)] + .5) continue;
      const dx = x - x0, dy = y - y0, c = col(dx * ca + dy * sa, -dx * sa + dy * ca);
      if (!c) continue;
      if (isSolid) mask[y * W + x] = 1;
      if (drawOn) put(x, y, c);
    }
  }
  const toScreen = (x0, y0, ang, u, v) => [x0 + u * Math.cos(ang) - v * Math.sin(ang), y0 + u * Math.sin(ang) + v * Math.cos(ang)];
  // 1 while present → dissolves out → stays gone → dissolves back in
  function cycle(t, period, offset, gone = .25, fade = .12) {
    const u = mod(t / period + offset, 1), on = 1 - gone - 2 * fade;
    if (u < on) return 1;
    if (u < on + fade) return 1 - (u - on) / fade;
    if (u < on + fade + gone) return 0;
    return (u - on - fade - gone) / fade;
  }
  const edgeD = (u, v, r) => r + .35 - Math.abs(u) - Math.abs(v); // distance inside a diamond's edge

  const stoneDiamond = r => (u, v) => {
    const e = edgeD(u, v, r);
    if (e < 0) return null;
    return e < 1 ? C.ink : e < 2 ? C.stoneTop : Math.round(Math.abs(u) + Math.abs(v)) % 6 === 0 ? C.stone2 : C.stone1;
  };
  const stoneRect = (hw, hh) => (u, v) => {
    if (Math.abs(u) > hw + .5 || Math.abs(v) > hh + .5) return null;
    const x = Math.round(u + hw), y = Math.round(v + hh);
    return y <= 0 ? C.stoneTop : y >= 2 * hh ? C.ink : (x <= 0 || x >= 2 * hw) ? C.ink : y === 1 ? C.stone2 : ((x + 2) % 8 < 2 ? C.stone0 : C.stone1);
  };
  const gemShape = (r, pal, t) => {
    const sheen = Math.floor(t * 40), inner = (r - 5) * .75, spin = Math.floor(t * 4), fl = K.flare;
    const col = (u, v) => {
      const e = edgeD(u, v, r);
      if (e < 0) return null;
      const ei = Math.floor(e), m = Math.round(Math.max(Math.abs(u), Math.abs(v)));
      if (ei < 1) return C.ink;
      if (ei < 4) return mod(Math.round(u - v) + sheen, 80) < 5 ? C.white : SILVER[ei - 1];
      if (ei < 5) return C.deep;
      if (m <= inner) return m === Math.floor(inner) ? C.deep : m < 2 ? C.white : pal[mod((m >> 1) - spin, pal.length)];
      return Math.round(Math.abs(u) + Math.abs(v)) & 1 ? C.facet0 : C.facet1;
    };
    if (fl < .03) return col;
    return (u, v) => { const c = col(u, v); return c && c !== C.ink ? lerpC(c, C.white, fl) : c; };
  };
  // a circuit maze for a diamond face: one quadrant of random traces and pads (values 1..ncol pick the color),
  // mirrored four ways when drawn
  function circuitMaze(r, cell, ncol, seed) {
    const R = rng(seed), n = Math.ceil((r + 1) / cell), m = new Uint8Array((r + 1) * (r + 1)), pad = cell >> 1;
    for (let gy = 0; gy < n; gy++) for (let gx = 0; gx < n; gx++) {
      const top = R() < .5, left = R() < .5, dot = R() < .3, col = 1 + Math.floor(R() * ncol);
      for (let ly = 0; ly < cell; ly++) for (let lx = 0; lx < cell; lx++) {
        const dx = gx * cell + lx, dy = gy * cell + ly;
        if (dx > r || dy > r) continue;
        if ((top && ly === 0) || (left && lx === 0) || (dot && lx === pad && ly === pad)) m[dy * (r + 1) + dx] = col;
      }
    }
    return m;
  }
  // side diamond faces: a finer circuit in the tile colors over dark violet, with a sweep of light
  const TILE_BG = ['#1a1f5c', '#221a66', '#2c3a9a'].map(hex);
  const tileMazes = {};
  const tileShape = (r, t, seed) => {
    const maze = tileMazes[r + ':' + seed] ??= circuitMaze(r, 3, TILE.length, 97 + seed * 31);
    const wave = mod(t * 18 + seed * 9, r + 20), shift = t * 1.5;
    return (u, v) => {
      const e = edgeD(u, v, r);
      if (e < 0) return null;
      if (e < 2) return C.navy;
      const ax = Math.min(r, Math.round(Math.abs(u))), ay = Math.min(r, Math.round(Math.abs(v))), d = ax + ay;
      const cv = maze[ay * (r + 1) + ax];
      let c = cv ? TILE[mod(cv - 1 + seed + Math.floor(shift - d / 6), TILE.length)] : d % 9 === 0 ? TILE_BG[2] : TILE_BG[(d >> 2) & 1];
      if (Math.abs(d - wave) < 1.5) c = lerpC(c, C.white, cv ? .7 : .3);
      return c;
    };
  };
  // stone sōzu tube: hollow chamber from the node (v = 0) out to the mouth (v = -depth), solid butt behind the node
  const stoneTube = (R, inner, depth, butt) => (u, v) => {
    const au = Math.abs(u);
    if (au > R + .5 || v < -depth - .5 || v > butt + .5) return null;
    if (v < -.5 && au < inner) return null;
    if (au > R - .8 || v > butt - 1 || v < -depth + .5) return v < -depth + .5 ? C.stoneTop : C.ink;
    if (Math.abs(v) < 1.2) return C.stoneTop;                        // the node
    return u < -R + 2.2 ? C.stoneTop : mod(Math.round(v), 8) < 2 ? C.stone0 : C.stone1;
  };
  // half of a split-bamboo trough: a floor, the middle node on its inner end, and an open outer end
  const bambooHalf = (hw, depth, side) => (u, v) => {
    if (Math.abs(u) > hw + .5) return null;
    if (v >= 0 && v <= 4.5) return v < 1 ? C.stoneTop : v > 3.5 ? C.ink : Math.abs(Math.round(u) - side * hw * .2) < 1 ? C.stone0 : C.stone1;
    if (v < 0 && v >= -depth && u * -side >= hw - 3) return u * -side >= hw - .5 || v < -depth + 1 ? C.stoneTop : C.stone2;
    return null;
  };
  const troughBack = (hw, depth) => (u, v) => Math.abs(u) <= hw && v <= -depth + 1.5 && v >= -depth ? C.stone2 : null; // the trough's far rim
  // a cup: floor plus two walls, pivoting about its middle
  const cupShape = (hw, depth) => (u, v) => {
    const au = Math.abs(u);
    if (au > hw + .5) return null;
    if (v >= 0 && v <= 5.5) return v < 1 ? C.stoneTop : v > 4.5 ? C.ink : (Math.round(u) + 2) % 8 < 2 ? C.stone0 : C.stone1;
    if (v < 0 && v >= -depth && au >= hw - 3.5) return (au >= hw - .5 || v < -depth + 1) ? C.stoneTop : C.stone2;
    return null;
  };

  // great diamond face: a circuit maze (one quadrant, mirrored four ways)
  const D1 = { x: CX, y: 150, r: 50 };
  const circ = circuitMaze(D1.r, 4, CIRC.length, 42);
  const greatDiamond = t => {
    const r = D1.r, wave = mod(t * 22, r + 24), shift = t * 1.5;
    return (u, v) => {
      const e = edgeD(u, v, r);
      if (e < 0) return null;
      if (e < 1) return C.ink;
      if (e < 3) return C.stoneTop;
      if (e < 4.5) return C.deep;
      const ax = Math.min(r, Math.round(Math.abs(u))), ay = Math.min(r, Math.round(Math.abs(v))), d = ax + ay;
      const cv = circ[ay * (r + 1) + ax];
      let c = cv ? CIRC[mod(cv - 1 + Math.floor(shift - d / 8), CIRC.length)] : d % 12 === 0 ? C.guide : ((d >> 2) & 1) ? C.jade0 : C.jade1;
      if (Math.abs(d - wave) < 2) c = lerpC(c, C.white, cv ? .7 : .35);
      return c;
    };
  };

  // ---------- small sprites ----------
  const BEAD = ['.XXX.', 'XHXXX', 'XXXXX', 'XXXXr', '.XrX.'];
  let beadIdx = 0;
  function bead(x, y, t) {
    x = Math.round(x); y = Math.round(y);
    const i = beadIdx++, glint = mod(i * .29 - t * 1.4, 7) < .35;
    for (let r = 0; r < 5; r++) for (let q = 0; q < 5; q++) {
      const ch = BEAD[r][q];
      if (ch !== '.') put(x + q - 2, y + r - 2, ch === 'X' ? C.ink : ch === 'r' ? C.inkRim : glint ? C.gold : C.shine);
    }
  }
  function beadPath(pts, t, spacing = 4) {
    for (let s = 0; s < pts.length - 1; s++) {
      const [x0, y0] = pts[s], [x1, y1] = pts[s + 1];
      const n = Math.max(1, Math.round(Math.hypot(x1 - x0, y1 - y0) / spacing));
      for (let k = 0; k < n; k++) bead(lerp(x0, x1, k / n), lerp(y0, y1, k / n), t);
    }
  }
  const diamondRing = (x, y, r, ang) => [[0, -r], [r, 0], [0, r], [-r, 0], [0, -r]].map(([u, v]) => toScreen(x, y, ang, u, v));
  const EYE = ['..xxxxx..', '.xwwbwwx.', 'xwwbpbwwx', '.xwwbwwx.', '..xxxxx..'];
  function eye(cx, cy, t, seed) {
    const blink = mod(t + seed * 1.7, 5.3) < .14, look = Math.round(Math.sin(t * .7 + seed) * 1.2);
    const col = { x: C.ink, w: C.white, b: C.pupil, p: C.ink };
    for (let r = 0; r < 5; r++) for (let q = 0; q < 9; q++) {
      let ch = EYE[r][q];
      if (ch === '.') continue;
      if (blink) { if (r === 2) put(cx + q - 4, cy, C.ink); continue; }
      if ((ch === 'b' || ch === 'p') && (q + look < 2 || q + look > 6)) ch = 'w';
      put(cx + q - 4 + ((ch === 'b' || ch === 'p') ? look : 0), cy + r - 2, col[ch]);
    }
  }

  // ---- rising rain: faint pixel curtains drifting up off the lake ----------
  const PL = 256;
  const rain = [];
  (function buildRain() {
    const R = rng(3);
    for (let x = 0; x < W; x++) {
      const pat = new Uint8Array(PL), dens = x % 2 === 0 ? .45 : .2;
      let p = 0;
      while (p < PL) {
        if (R() < dens) { const len = 1 + Math.floor(R() * 5), ci = 1 + Math.floor(R() * RAIN.length); for (let k = 0; k < len && p < PL; k++) pat[p++] = ci; p++; }
        else p += 1 + Math.floor(R() * 3);
      }
      const top = 40 + Math.floor(fbm(x * .07, 5) * 160 + R() * 40); // where it has faded out entirely
      const a = x % 2 === 0 ? .24 : .13, fade = new Float32Array(H); // strongest just above the lake, gone by the top
      for (let y = top; y < POOL; y++) fade[y] = a * ((y - top) / (POOL - top)) ** .7 * Math.min(1, (POOL - y) / 12);
      rain.push({ pat, top, fade, sp: 6 + R() * 18, ph: R() * PL });
    }
  })();
  // flat copies for the row-major loop: RPAT[p * W + x] (pattern p of column x), RFADE[y * W + x]
  const RPAT = new Uint8Array(PL * W), RFADE = new Float32Array(H * W), RCTOP = new Int32Array(W);
  rain.forEach((col, x) => { RCTOP[x] = col.top; for (let p = 0; p < PL; p++) RPAT[p * W + x] = col.pat[p]; for (let y = 0; y < H; y++) RFADE[y * W + x] = col.fade[y]; });
  const rainOff = new Int32Array(W), rainTop = new Int32Array(W);
  // rain is the first thing over the plain background, so each pixel is just a lookup: RLUT[ci * (RQ + 1) + alpha step]
  const RQ = 40, RLUT = new Uint32Array((RAIN.length + 1) * (RQ + 1));
  RAIN.forEach((c, i) => { for (let q = 0; q <= RQ; q++) { const a = q / RQ, r = Math.round(11 + (c[0] - 11) * a), g = Math.round(15 + (c[1] - 15) * a), b = Math.round(28 + (c[2] - 28) * a); RLUT[(i + 1) * (RQ + 1) + q] = (255 << 24 | b << 16 | g << 8 | r) >>> 0; } });
  function drawRain(t) {
    const k = K.rain;
    if (k <= 0.01) return;
    let y0 = POOL;
    for (let x = 0; x < W; x++) {
      const col = rain[x];
      rainOff[x] = Math.floor(t * col.sp + col.ph);
      rainTop[x] = k > 1 ? Math.max(4, Math.round(col.top - (k - 1) * 90)) : col.top;
      if (rainTop[x] < y0) y0 = rainTop[x];
    }
    // row by row (the output is row-major), straight onto the opaque output
    for (let y = y0; y < POOL; y++) {
      const row = y * W;
      for (let x = 0; x < W; x++) {
        const ci = RPAT[((y + rainOff[x]) & (PL - 1)) * W + x];
        if (!ci || y < rainTop[x]) continue;
        const ct = RCTOP[x];
        let a = y >= ct ? RFADE[row + x] * k : (k - 1) * .06 * (y - rainTop[x]) / (ct - rainTop[x] + 1);
        if (a <= 0) continue;
        if (a > .9) a = .9;
        O32[row + x] = RLUT[ci * (RQ + 1) + ((a * RQ + .5) | 0)];
      }
    }
  }

  // ============================================================
  // THE FRONT. Everything is built for the left half and mirrored across the center column.
  // ============================================================
  const S0 = { x: CX, y: 30, r: 16 };                         // crown spring
  const G = { x: CX, y: 228, r: 18 };                          // curtain gem
  const LIP = { x: CX, y: 249, hw: 22, hh: 3 };                // curtain lip
  // towers: a spring gem pouring onto a turning tile diamond, with ledges below that dissolve and re-form.
  // The first is the original temple's pair; the other two stand in the wings.
  const TOWERS = [
    { spring: [L(40), 50, 11], d2: [L(40), 120, 22], seed: 0, ledges: [[L(118), 234, 22, 14, 0], [L(68), 292, 18, 11, .25]] },
    { spring: [326, 84, 12], d2: [326, 166, 24], seed: 1, ledges: [[300, 294, 18, 13, .1], [352, 262, 14, 9, .6]] },
    { spring: [70, 124, 10], d2: [70, 200, 20], seed: 2, ledges: [[92, 318, 16, 12, .35], [48, 300, 14, 10, .8]] },
  ];
  const SIDE = TOWERS.flatMap(o => [-1, 1].map(s => {
    const X = x => s < 0 ? x : MX(x);
    return {
      s, seed: o.seed + (s < 0 ? 0 : 3),
      spring: { x: X(o.spring[0]), y: o.spring[1], r: o.spring[2] },
      d2: { x: X(o.d2[0]), y: o.d2[1], r: o.d2[2] },
      ledges: o.ledges.map(([x, y, hw, period, off], j) => ({ x: X(x), y, hw, hh: 3, period, off: s < 0 ? off : off + .5, ph: 1, tgt: 1, par: (j + o.seed) & 1 })),
    };
  }));
  const LEDGES = SIDE.flatMap(sd => sd.ledges);
  // wing curtains: a gem over a lip that lets down a curtain of thin streams onto a triangle of stone pins
  const WCUR = [-1, 1].map(s => {
    const X = x => s < 0 ? x : MX(x), y = 330, r = 12;
    return { gem: { x: X(196), y, r }, lip: { x: X(196), y: y + r + 4, hw: 16, hh: 3 } };
  });
  const PINS = [];
  for (const wc of WCUR) for (let row = 0; row < 5; row++) for (let j = 0; j <= row + 1; j++)
    PINS.push({ x: Math.round(wc.lip.x + (j - (row + 1) / 2) * 22), y: wc.lip.y + 24 + row * 24, r: 5 });
  const pose = {};

  // ---- bodies on axles: nothing turns them but the water (and the music) ----------
  function body(x, y, R, o) { return { x, y, R, a: 0, w: 0, I: 1, bal: 0, fric: .4, ...o }; }
  const BODY = {
    d1: body(D1.x, D1.y, D1.r * 1.05 + 2, { I: 14000, bal: .3, fric: .5 }),
    d2: SIDE.map(sd => body(sd.d2.x, sd.d2.y, sd.d2.r * 1.05 + 2, { I: 1400 * (sd.d2.r / 22) ** 4, bal: .4, fric: .7 })),
  };
  // torque about (cx, cy) from the water within R of it: the weight of water running over a surface plus its drag,
  // and the punch of falling water where it lands
  function waterTorque(cx, cy, R) {
    let tq = 0;
    for (const s of streams) {
      for (let i = 0; i < s.nd; i++) {
        if (s.kind[i] !== 1) continue;
        const dx = s.xs[i] - cx, dy = s.ys[i] - cy;
        if (dx * dx + dy * dy > R * R) continue;
        const j = Math.min(i + 1, s.nd - 1), fx = (s.xs[j] - s.xs[i]) * .6, fy = 1 + (s.ys[j] - s.ys[i]) * .6;
        tq += s.width[i] * (dx * fy - dy * fx);
      }
      for (const i of s.impacts) {
        if (i >= s.nd) break;
        const dx = s.xs[i] - cx, dy = s.ys[i] - cy;
        if (dx * dx + dy * dy <= R * R) tq += dx * s.width[i] * fallSpeed(s.run[i]) / 25;
      }
    }
    return tq;
  }
  function spinBody(b, tq) {
    b.w += (tq / b.I - b.bal * Math.sin(b.a) - b.fric * b.w) * DT;
    b.a += b.w * DT;
  }
  let kickDir = 1;
  const mirrorSign = b => (b.x < CX - 1 ? -1 : b.x > CX + 1 ? 1 : kickDir);
  function stepBodies() {
    const push = K.spin * 26 * DT;
    for (const b of [BODY.d1, ...BODY.d2]) {
      spinBody(b, waterTorque(b.x, b.y, b.R));
      if (push) b.w += push * mirrorSign(b) * (b === BODY.d1 ? .45 : 1);
    }
  }

  // ---- machines: the clockwork below the temple ----------------
  // Vessels hold water by volume: it fills them from the bottom up at any tilt and pours over whichever lip ends up
  // below the surface (see fillVessel).
  const vessels = [];
  function vessel(o) {
    const V = { x: 0, y: 0, ang: 0, vol: 0, cap: 1, surf: 0, pix: [], spill: [], qin: 10, qout: 24, ...o };
    vessels.push(V); return V;
  }
  const rasterVessel = V => {
    V.shp ??= V.shape || cupShape(V.hw, V.depth);
    raster(V.x, V.y, V.ang, V.reach || Math.hypot(V.hw + 1, V.depth + 6), V.shp, 1, true, V.reach ? null : [-V.hw - 1, V.hw + 1, -V.depth - 1, 6]);
  };

  // double-sided pipe at the bottom: a split bamboo trough with a node in the middle, open at both ends, on one pivot.
  // The curtain fills the raised half against the node until it outweighs the rest, and the pipe flips over.
  const PIPE = { x: CX, y: 540, hw: 31, depth: 13, lift: 5, stop: .4, th: .4, w: 0, M: 360, I: 9000 };
  const FUNNEL = [-1, 1].map(s => ({ x: CX + s * 23, y: 491, ang: -s * .45, hw: 19 }));
  PIPE.H = [-1, 1].map(s => vessel({ hw: PIPE.hw, depth: PIPE.depth, inner: PIPE.hw - 3, lips: s < 0 ? [.5, PIPE.depth] : [PIPE.depth, .5], qin: 3.2, qout: 70,
    shape: bambooHalf(PIPE.hw, PIPE.depth, s), side: s, vol: s < 0 ? 120 : 0 }));
  // center shuttle: hangs from the chain's top run, so the chained buckets slide it back and forth under the curtain
  const SHUTTLE = { y: 306, hw: 18, reach: 66 };
  // seesaw: two buckets on a beam; the heavier side sinks and tips its bucket inward
  const SEE = { x: CX, y: 404, L: 47, th: 0, w: 0 };
  SEE.A = vessel({ hw: 17, depth: 13, qin: 10, qout: 26 });
  SEE.B = vessel({ hw: 17, depth: 13, qin: 10, qout: 26 });
  // noria: a wheel of buckets in the curtain, turned only by the weight of the water they hold
  const NORIA = { x: CX, y: 356, R: 27, n: 8, a: .2, w: 0, I: 500 };
  NORIA.B = Array.from({ length: NORIA.n }, () => vessel({ hw: 6, depth: 7, qin: 12, qout: 30 }));
  // flippers: stone paddles balanced either side of the noria
  const FLIP = [-1, 1].map(s => ({ s, x: s < 0 ? L(124) : MX(L(124)), y: 343, hw: 14, a: 0, w: 0 }));
  // basins along the lake's edge that fill and brim over both lips
  const TSUKUBAI = [L(118), 252, 352, 130, 24, 168, 224].flatMap(x => [x, MX(x)]).map(x => vessel({ x, y: 586, hw: 13, depth: 7, qin: 6, qout: 8, vol: 60 }));
  // swing: a pendulum hanging from the seesaw's axle, batting the curtain's middle
  const PEND = { L: 60, hw: 13, a: .5, w: 0, tilt: 0, tw: 0 };
  const seatPos = () => [SEE.x + Math.sin(PEND.a) * PEND.L, SEE.y + Math.cos(PEND.a) * PEND.L];
  // sōzu (shishi-odoshi): a bamboo tube pivoted off its balance point with its mouth up under a fall. Water collects
  // behind the node until its weight outreaches the heavy butt; the tube tips, pours, and knocks back on its rock.
  // s = -1 leans its mouth (and pours) toward +x.
  const mkSozu = (s, x, y) => ({ s, P: { x, y }, th: .75, w: 0, rest: .75, max: 2.25, M: 70, I: 420,
    V: vessel({ hw: 6, inner: 3, depth: 26, qin: 20, qout: 40, shape: stoneTube(5, 3, 26, 16), reach: 30 }) });
  const SOZU = [[-1, L(74), 384], [1, 300, 430], [-1, 88, 452]].flatMap(([s, x, y]) => [mkSozu(s, x, y), mkSozu(-s, MX(x), y)]);
  const SOZU_PIV = 3, SOZU_CM = 7;
  // drip bowls: fill, brim over both lips, and leak from a hole in the floor
  const BOWLS = [[L(93), 274], [282, 334], [106, 352]].flatMap(([x, y]) => [x, MX(x)].map(x => vessel({ x, y, hw: 10, depth: 9, qin: 14, qout: 20, leak: .8 })));
  // overshot water wheels: cups on the rim catch the sōzu's dump, and their weight turns the wheel
  const mkWheel = (s, x, y, r) => ({ s, x, y, r, n: 8, a: 0, w: 0, B: Array.from({ length: 8 }, () => vessel({ hw: 5, depth: 6, qin: 14, qout: 30 })) });
  const WHEELS = [[-1, L(108), 458, 20], [1, 264, 506, 20], [-1, 124, 528, 18]].flatMap(([s, x, y, r]) => [mkWheel(s, x, y, r), mkWheel(-s, MX(x), y, r)]);
  // chained buckets: one chain over two pulleys, a bucket on each end under the outer falls of the temple
  const CHAIN = { top: 300, y0: 336, travel: 200, pos: 100, v: 0 };
  CHAIN.B = [-1, 1].map(s => ({ s, x: s < 0 ? L(22) : MX(L(22)), V: vessel({ hw: 11, depth: 14, qin: 7, qout: 30, drain: .14 }) }));
  const chainY = c => CHAIN.y0 + (c.s < 0 ? CHAIN.pos : CHAIN.travel - CHAIN.pos);

  const wheelShape = (r, n) => (u, v) => {
    const rr = Math.hypot(u, v);
    if (rr > r + .5) return null;
    if (rr < 5.5) return rr < 2.2 ? C.gold : rr > 4.5 ? C.ink : C.stoneTop;
    const step = TAU / n, a = Math.atan2(v, u), da = a - Math.round(a / step) * step;
    const along = rr * Math.cos(da), perp = rr * Math.sin(da);
    if (along > r - 2.5 && perp > -1.5 && perp < 5.5) return along > r - .8 || perp > 4.6 ? C.ink : C.stoneTop;
    if (Math.abs(perp) <= 1.5) return Math.abs(perp) > .8 ? C.ink : C.stone2;
    return null;
  };
  function thickLine(x0, y0, x1, y1, c, th = 1) {
    for (let o = -th; o <= th; o++) line(x0, y0 + o, x1, y1 + o, o === -th ? C.stoneTop : o === th ? C.ink : c);
  }
  function stand(x, y, y1, hw) { // a little A-frame from an axle down to the ground behind it
    line(x, y, x - hw, y1, C.inkRim); line(x, y, x + hw, y1, C.inkRim); line(x - hw - 2, y1, x + hw + 2, y1, C.stone1);
  }
  function placeMachines() {
    pose.shuttle = CX + (CHAIN.travel / 2 - CHAIN.pos) / (CHAIN.travel / 2) * SHUTTLE.reach;
    const ca = Math.cos(SEE.th), sa = Math.sin(SEE.th);
    for (const [V, s] of [[SEE.A, -1], [SEE.B, 1]]) { V.x = SEE.x + s * SEE.L * ca; V.y = SEE.y + s * SEE.L * sa - 1; V.ang = -SEE.th * 2.1; }
    for (const c of CHAIN.B) { c.V.x = c.x; c.V.y = chainY(c); }
    for (const wh of WHEELS) wh.B.forEach((V, k) => {
      const f = wh.a + k * TAU / wh.n;
      V.x = wh.x + wh.r * Math.sin(f); V.y = wh.y - wh.r * Math.cos(f); V.ang = f;
    });
    NORIA.B.forEach((V, k) => {
      const f = NORIA.a + k * TAU / NORIA.n;
      V.x = NORIA.x + NORIA.R * Math.sin(f); V.y = NORIA.y - NORIA.R * Math.cos(f); V.ang = f;
    });
    for (const z of SOZU) {
      const a = -z.s * z.th; z.V.ang = a;
      z.V.x = z.P.x - SOZU_PIV * Math.sin(a); z.V.y = z.P.y + SOZU_PIV * Math.cos(a);
    }
    for (const V of PIPE.H) { const q = toScreen(PIPE.x, PIPE.y, PIPE.th, V.side * (PIPE.hw - 1.5), -PIPE.lift); V.x = q[0]; V.y = q[1]; V.ang = PIPE.th; }
  }
  function drawMachines(t) {
    placeMachines();
    if (drawOn) {
      // fixed fittings, drawn behind the moving parts
      line(CX - SHUTTLE.reach - SHUTTLE.hw - 4, SHUTTLE.y + 5, CX + SHUTTLE.reach + SHUTTLE.hw + 4, SHUTTLE.y + 5, C.inkRim);
      const link = (x, y, d) => { if (mod(d, 4) < 2.5) put(x, y, mod(d, 8) < 4 ? C.shine : C.gold); else put(x, y, C.inkRim); };
      const [cl, cr] = CHAIN.B, run = CHAIN.pos;
      for (let x = cl.x; x <= cr.x; x++) link(x, CHAIN.top - 9, x - cl.x + run);
      for (const c of CHAIN.B) {
        const yb = Math.round(chainY(c) - c.V.depth - 7);
        for (let y = CHAIN.top - 9; y <= yb; y++) link(c.x, y, (y - CHAIN.top) * -c.s + run);
        line(c.x, yb, c.V.x - c.V.hw + 1, chainY(c) - c.V.depth, C.inkRim); line(c.x, yb, c.V.x + c.V.hw - 1, chainY(c) - c.V.depth, C.inkRim);
        raster(c.x, CHAIN.top - 9, run / 6 * -c.s, 7, wheelShape(6, 4), 1, false);
        const hx = Math.round(pose.shuttle + c.s * (SHUTTLE.hw - 4));
        for (let y = CHAIN.top - 9; y < SHUTTLE.y - 3; y++) put(hx, y, y & 1 ? C.shine : C.inkRim);
        line(c.x - 4, CHAIN.y0 + CHAIN.travel + 4, c.x + 4, CHAIN.y0 + CHAIN.travel + 4, C.stoneTop);
      }
      for (const z of SOZU) {
        const b = toScreen(z.P.x, z.P.y, -z.s * z.rest, 0, SOZU_PIV + 16);
        raster(b[0] + z.s * 2, b[1] + 6, 0, 7, (u, v) => { const r = u * u / 36 + v * v / 16; return r > 1 ? null : r > .7 ? C.ink : v < -1 ? C.stoneTop : C.stone1; }, 1, false);
        for (let y = z.P.y; y < z.P.y + 28; y++) { put(z.P.x - 1, y, C.inkRim); put(z.P.x, y, C.stone0); put(z.P.x + 1, y, C.inkRim); }
      }
      stand(PIPE.x, PIPE.y, PIPE.y + 18, 9);
      for (const f of FLIP) { line(f.x, f.y, f.x, f.y + 12, C.inkRim); bead(f.x, f.y + 14, t); }
      for (let k = 0; k < 64; k++) { const f = k / 64 * TAU; put(NORIA.x + Math.cos(f) * (NORIA.R - 2), NORIA.y + Math.sin(f) * (NORIA.R - 2), k & 1 ? C.stone2 : C.inkRim); }
      NORIA.B.forEach((V, k) => { const f = NORIA.a + (k + .5) * TAU / NORIA.n; line(NORIA.x, NORIA.y, NORIA.x + Math.sin(f) * (NORIA.R - 2), NORIA.y - Math.cos(f) * (NORIA.R - 2), C.inkRim); });
      for (const V of PIPE.H) raster(V.x, V.y, V.ang, PIPE.hw + 2, troughBack(PIPE.hw - 3, PIPE.depth), 1, false);
      for (const wh of WHEELS) stand(wh.x, wh.y, Math.min(POOL - 4, wh.y + 36), 14);
      stand(SEE.x, SEE.y, SEE.y + 92, 10);
      const [px, py] = seatPos(), hang = toScreen(px, py, 0, 0, -9);
      line(SEE.x, SEE.y, hang[0], hang[1], C.shine);
      for (const e of [-1, 1]) { const q = toScreen(px, py, PEND.tilt, e * (PEND.hw - 2), -3); line(hang[0], hang[1], q[0], q[1], C.shine); }
      put(hang[0], hang[1], C.gold);
      const ca = Math.cos(SEE.th), sa = Math.sin(SEE.th);
      thickLine(SEE.x - SEE.L * ca, SEE.y - SEE.L * sa + 6, SEE.x + SEE.L * ca, SEE.y + SEE.L * sa + 6, C.stone1);
      eye(SEE.x, SEE.y + 1, t, 5);
    }
    for (const f of FUNNEL) raster(f.x, f.y, f.ang, f.hw + 2, stoneRect(f.hw, 2));
    for (const f of FLIP) raster(f.x, f.y, f.a, f.hw + 2, stoneRect(f.hw, 2));
    raster(pose.shuttle, SHUTTLE.y, 0, SHUTTLE.hw + 1, stoneRect(SHUTTLE.hw, 3));
    const [px, py] = seatPos();
    raster(px, py, PEND.tilt, PEND.hw + 1, stoneRect(PEND.hw, 2));
    for (const wh of WHEELS) {
      if (drawOn) wh.B.forEach(V => line(wh.x, wh.y, V.x, V.y, C.stone2));
      raster(wh.x, wh.y, 0, 6, (u, v) => { const r = Math.hypot(u, v); return r > 5.5 ? null : r < 2.2 ? C.gold : r > 4.5 ? C.ink : C.stoneTop; });
    }
    for (const V of vessels) rasterVessel(V);
    if (drawOn) for (const p of [...SOZU.map(z => z.P), PIPE, NORIA, ...FLIP]) { put(p.x, p.y, C.gold); put(p.x + 1, p.y, C.ink); put(p.x, p.y + 1, C.ink); }
  }
  // physics for the machines that respond to the water (runs after the water is traced)
  function stepMachines() {
    for (const z of SOZU) {
      const a = z.V.ang, sg = -z.s;
      let tq = 0;
      for (const k of z.V.pix) tq += (k % W) - z.P.x;
      tq += z.M * -(SOZU_PIV + SOZU_CM) * Math.sin(a);
      z.w += (sg * tq / z.I - .5 * z.w) * DT; z.th += z.w * DT;
      if (z.th < z.rest) { if (z.w < -.6) sfx('knock', Math.min(1, -z.w / 5), z.P.x); z.th = z.rest; z.w *= -.3; }
      if (z.th > z.max) { z.th = z.max; z.w *= -.2; }
    }
    for (const f of FLIP) {
      const ca = Math.cos(f.a), sa = Math.sin(f.a);
      let tq = 0;
      for (const s of streams) for (let i = 0; i < s.nd; i++) {
        if (s.kind[i] !== 1) continue;
        const dx = s.xs[i] - f.x, dy = s.ys[i] - f.y, u = dx * ca + dy * sa, v = -dx * sa + dy * ca;
        if (Math.abs(u) <= f.hw + 1 && v >= -6 && v <= 1) tq += dx * s.width[i];
      }
      for (const s of streams) for (const i of s.impacts) {
        if (i >= s.nd) break;
        const dx = s.xs[i] - f.x, dy = s.ys[i] - f.y;
        if (Math.abs(dx) <= f.hw + 1 && Math.abs(dy) <= 6) tq += dx * s.width[i] * fallSpeed(s.run[i]) / 40;
      }
      f.w += (tq / 150 - 3 * Math.sin(f.a) - 1.6 * f.w) * DT; f.a += f.w * DT;
      if (Math.abs(f.a) > .7) { f.a = Math.sign(f.a) * .7; f.w *= -.3; }
    }
    {
      let tq = 0;
      for (const V of NORIA.B) for (const k of V.pix) tq += (k % W) - NORIA.x;
      NORIA.w += (tq / NORIA.I - .5 * NORIA.w) * DT; NORIA.a += NORIA.w * DT;
    }
    {
      let tq = PIPE.M * PIPE.lift * Math.sin(PIPE.th);
      for (const V of PIPE.H) for (const k of V.pix) tq += (k % W) - PIPE.x;
      PIPE.w += (tq / PIPE.I - .3 * PIPE.w) * DT; PIPE.th += PIPE.w * DT;
      if (Math.abs(PIPE.th) > PIPE.stop) {
        if (Math.abs(PIPE.w) > .25) sfx('tok', Math.min(1, Math.abs(PIPE.w) / 1.5), PIPE.x + Math.sign(PIPE.th) * 60);
        PIPE.th = Math.sign(PIPE.th) * PIPE.stop; PIPE.w *= -.25;
      }
    }
    const [cl, cr] = CHAIN.B;
    CHAIN.v += ((cl.V.vol - cr.V.vol) / cl.V.cap * 90 - CHAIN.v * 1.1) * DT;
    CHAIN.pos += CHAIN.v * DT;
    if (CHAIN.pos < 0 || CHAIN.pos > CHAIN.travel) { CHAIN.pos = clamp(CHAIN.pos, 0, CHAIN.travel); CHAIN.v *= -.25; }
    for (const c of CHAIN.B) {
      const atBottom = chainY(c) > CHAIN.y0 + CHAIN.travel - 3 && c.V.vol > 4;
      c.V.ang += ((atBottom ? c.s * -1.7 : 0) - c.V.ang) * (atBottom ? .06 : .1);
    }
    {
      const [px, py] = seatPos(), ca = Math.cos(PEND.tilt), sa = Math.sin(PEND.tilt);
      let push = 0, tq = 0;
      for (const s of streams) for (let i = 0; i < s.nd; i++) {
        if (s.kind[i] !== 1) continue;
        const dx = s.xs[i] - px, dy = s.ys[i] - py, u = dx * ca + dy * sa, v = -dx * sa + dy * ca;
        if (Math.abs(u) > PEND.hw + 1 || v < -7 || v > 1) continue;
        tq += u / PEND.hw * s.width[i]; push += s.dir[i] * s.width[i];
      }
      PEND.w += (-1.7 * Math.sin(PEND.a) - .12 * PEND.w + push * .012) * DT; PEND.a += PEND.w * DT;
      const accel = (PEND.w - (PEND.wPrev ?? PEND.w)) / DT; PEND.wPrev = PEND.w;
      PEND.tw += (-14 * PEND.tilt - 2.5 * PEND.tw + tq * .25 - accel * .6) * DT; PEND.tilt += PEND.tw * DT;
      if (Math.abs(PEND.tilt) > .5) { PEND.tilt = Math.sign(PEND.tilt) * .5; PEND.tw *= -.3; }
    }
    const tq = (SEE.B.vol - SEE.A.vol) / Math.max(1, SEE.A.cap) * 2.6 - SEE.th * 1.1 - SEE.w * 1.4;
    SEE.w += tq * DT; SEE.th += SEE.w * DT;
    if (Math.abs(SEE.th) > .34) { SEE.th = Math.sign(SEE.th) * .34; SEE.w *= -.2; }
    for (const wh of WHEELS) {
      let tq = 0;
      for (const V of wh.B) for (const k of V.pix) tq += (k % W) - wh.x;
      wh.w += ((tq + waterTorque(wh.x, wh.y, wh.r + 7) * .3) / 380 - wh.w * .6) * DT; wh.a += wh.w * DT;
    }
  }

  // ---- hands: solid gloves the water lands on ----------------
  // HAND is the mouse: pressing on anything on an axle takes hold of it to turn it by hand; the chain's buckets run
  // along their chain. GHOSTS are the desktop's ghost cursors while they are over a Fountain window.
  const GLOVE = { o: C.ink, w: C.white, s: hex('#b4bee6'), c: C.purpleEdge, d: C.purpleDk };
  const GHOST_GLOVE = { o: C.ink, w: hex('#d8f4ff'), s: hex('#7fb4d8'), c: hex('#3fb8e0'), d: hex('#1f4fb8') };
  const POINT = [
    '....oo..........',
    '...owwo.........',
    '...owso.........',
    '...owso.........',
    '...owsooo.......',
    '...owsowsooo....',
    '...owsowsowsooo.',
    'oooowsowsowsowso',
    'owwswwwwwwwwwwso',
    'owsswwwwwwwwwwso',
    '.owwwwwwwwwwwwso',
    '..owwwwwwwwwwsso',
    '..owwwwwwwwwwso.',
    '...owwwwwwwwsso.',
    '...occcccccccco.',
    '...ocdcdcdcdcdo.',
    '...oooooooooooo.',
  ];
  const FIST = ['....oo.oo.......', '...owsowsooo....', '...owsowsowsooo.', ...POINT.slice(7)];
  const HAND = { on: false, tx: 0, ty: 0, x: 0, y: 0, vx: 0, vy: 0, down: false, grab: null, phi: 0, turn: 0, base: 0, x0: 0, y0: 0, wet: 0, pal: GLOVE };
  const GHOSTS = [];

  const disc = (at, r) => (x, y) => { const [px, py] = at(); return Math.hypot(x - px, y - py) / r; };
  const box = (at, hw, hh, ang = () => 0, off = 0) => (x, y) => {
    const [px, py] = at(), a = ang(), ca = Math.cos(a), sa = Math.sin(a), dx = x - px, dy = y - py;
    return Math.max(Math.abs(dx * ca + dy * sa) / hw, Math.abs(-dx * sa + dy * ca - off) / hh);
  };
  const pos = o => () => [o.x, o.y];
  const axle = (o, key, at, hit, sg = 1) => ({ o, key, at, hit, sg });
  const AXLES = [
    axle(BODY.d1, 'a', pos(D1), disc(pos(D1), D1.r * .9)),
    ...SIDE.map((sd, i) => axle(BODY.d2[i], 'a', pos(sd.d2), disc(pos(sd.d2), sd.d2.r + 2))),
    ...WHEELS.map(wh => axle(wh, 'a', pos(wh), disc(pos(wh), wh.r + 3))),
    axle(NORIA, 'a', pos(NORIA), disc(pos(NORIA), NORIA.R + 5)),
    ...FLIP.map(f => axle(f, 'a', pos(f), box(pos(f), f.hw + 1, 5, () => f.a))),
    ...SOZU.map(z => axle(z, 'th', pos(z.P), box(pos(z.P), 7, 23, () => z.V.ang, -5), -z.s)),
    axle(PIPE, 'th', pos(PIPE), box(pos(PIPE), PIPE.hw * 2 + 2, 11, () => PIPE.th, -6)),
    axle(SEE, 'th', pos(SEE), box(pos(SEE), SEE.L + 18, 10, () => SEE.th, -4)),
    axle(PEND, 'a', pos(SEE), box(seatPos, PEND.hw + 1, 5, () => PEND.tilt), -1),
  ];
  const TRACKS = [
    ...CHAIN.B.map(c => ({ hit: box(pos(c.V), c.V.hw + 1, c.V.depth / 2 + 4, () => c.V.ang, -c.V.depth / 2), along: (dx, dy) => c.s < 0 ? dy : -dy })),
    { hit: box(() => [pose.shuttle, SHUTTLE.y], SHUTTLE.hw + 1, 6), along: dx => -dx * CHAIN.travel / 2 / SHUTTLE.reach },
  ];
  const handAngle = A => { const [px, py] = A.at(); return Math.atan2(HAND.y - py, HAND.x - px); };
  function press() {
    HAND.on = HAND.down = true;
    HAND.x = HAND.tx; HAND.y = HAND.ty;
    HAND.grab = null;
    let bs = 1;
    for (const A of [...AXLES, ...TRACKS]) { const s = A.hit(HAND.x, HAND.y); if (s < bs) { bs = s; HAND.grab = A; } }
    if (HAND.grab && HAND.grab.along) { HAND.x0 = HAND.x; HAND.y0 = HAND.y; HAND.base = CHAIN.pos; }
    else if (HAND.grab) { HAND.phi = handAngle(HAND.grab); HAND.turn = 0; HAND.base = HAND.grab.o[HAND.grab.key]; }
  }
  function release() { HAND.down = false; HAND.grab = null; }
  function moveHand() {
    HAND.vx = lerp(HAND.vx, (HAND.tx - HAND.x) / DT, .5); HAND.vy = lerp(HAND.vy, (HAND.ty - HAND.y) / DT, .5);
    HAND.x = HAND.tx; HAND.y = HAND.ty;
    const A = HAND.grab;
    if (A && A.along) {
      const target = clamp(HAND.base + A.along(HAND.x - HAND.x0, HAND.y - HAND.y0), 0, CHAIN.travel);
      CHAIN.v = clamp((target - CHAIN.pos) / DT, -400, 400);
    } else if (A) {
      const phi = handAngle(A);
      HAND.turn += mod(phi - HAND.phi + Math.PI, TAU) - Math.PI; HAND.phi = phi;
      A.o.w = clamp((HAND.base + A.sg * HAND.turn - A.o[A.key]) / DT, -15, 15);
    }
    for (const g of GHOSTS) {
      g.vx = lerp(g.vx, (g.tx - g.x) / DT, .3); g.vy = lerp(g.vy, (g.ty - g.y) / DT, .3);
      g.x = g.tx; g.y = g.ty;
    }
  }
  const hands = () => (HAND.on ? [HAND, ...GHOSTS] : GHOSTS);
  function drawHands() {
    for (const h of hands()) {
      const rows = h.down ? FIST : POINT, ox = Math.round(h.x - (h.down ? 8 : 4)), oy = Math.round(h.y - (h.down ? 8 : 0));
      for (let r = 0; r < rows.length; r++) for (let q = 0; q < 16; q++) {
        const ch = rows[r][q], x = ox + q, y = oy + r;
        if (ch === '.' || x < 0 || y < 0 || x >= W || y >= H) continue;
        mask[y * W + x] = 1;
        if (drawOn) put(x, y, h.pal[ch]);
      }
    }
  }
  // water on a glove: a fast hand flings it off, and a wet one drips
  function handFx() {
    for (const h of hands()) {
      const cx = h.x + (h.down ? 0 : 4), cy = h.y + (h.down ? 0 : 8);
      const { vx, vy } = h, fast = vx * vx + vy * vy > 3600;
      let hits = 0;
      for (const s of streams) for (let i = 0; i < s.nd; i++) {
        const dx = s.xs[i] - cx, dy = s.ys[i] - cy;
        if (dx * dx > 100 || dy * dy > 121) continue;
        hits += s.width[i];
        if (fast && Math.random() < .12) drop(s.xs[i], s.ys[i], vx * .6 + (Math.random() - .5) * 50, vy * .6 - 30 - Math.random() * 70, .35 + Math.random() * .4, Math.random() < .3);
      }
      h.wet = Math.min(1, h.wet * .993 + hits * .003);
      if (Math.random() < h.wet * .5) drop(cx + (Math.random() - .5) * 12, cy + 7 + Math.random() * 3, vx * .3 + (Math.random() - .5) * 6, Math.max(0, vy * .3) + 8, .4 + Math.random() * .4);
    }
  }
  // a flick from a ghost click (or an act): the nearest thing on an axle gets a spin
  function flick(x, y, s = 1) {
    let best = null, bd = 60;
    for (const A of AXLES) { const [px, py] = A.at(), d = Math.hypot(x - px, y - py); if (d < bd) { bd = d; best = A; } }
    if (best) best.o.w += (x < best.at()[0] ? 1 : -1) * (best.key === 'th' ? 2.5 : 6) * s * (best.o === BODY.d1 ? .4 : 1);
    for (let k = 0; k < 14 * s; k++) drop(x, y, (Math.random() - .5) * 160, -40 - Math.random() * 140, .4 + Math.random() * .4, Math.random() < .3);
  }

  // ---- ledges: their own slow cycle, flipped on the beat, or held ----------------
  function stepLedges(dt) {
    const mode = K.ledges;
    for (const l of LEDGES) {
      const tgt = K.vanish ? 0 : K.strobe >= 0 ? (l.par ^ K.strobe) : mode === 'solid' ? 1 : mode === 'cycle' ? cycle(simT, l.period, l.off, .22, .1) : l.tgt;
      l.ph += clamp(tgt - l.ph, -dt / .12, dt / .12);
    }
  }
  const ledgePhase = l => clamp(l.ph * (1 - K.flicker * .75), 0, 1);
  function ledgesOnBeat(n) {
    const mode = K.ledges;
    if (mode === 'beat') {
      const gone = LEDGES.filter(l => l.tgt < .5);
      const pick = gone.length > LEDGES.length * .35 || Math.random() < .5 ? gone : LEDGES.filter(l => l.tgt >= .5);
      const l = pick[Math.floor(Math.random() * pick.length)];
      if (l) { l.tgt = l.tgt < .5 ? 1 : 0; const twin = LEDGES.find(m => m !== l && Math.abs(MX(m.x) - l.x) < 1 && m.y === l.y); if (twin) twin.tgt = l.tgt; }
    } else if (mode === 'bar' && n % 4 === 0) {
      // the pairs stay mirrored: each left ledge and its twin on the right share a coin
      LEDGES.forEach(l => { const xl = Math.min(l.x, MX(l.x)); l.tgt = h2(Math.round(xl) * 7 + l.y, n) > .35 ? 1 : 0; });
    }
  }

  // ---- the front, drawn and collided every step ----------------
  const templeBuf = new Uint8ClampedArray(N);
  function templeUpdate(t) {
    mask.fill(0);
    T = templeBuf;
    if (drawOn) { T.fill(0); beadIdx = 0; }

    pose.d1 = BODY.d1.a;
    raster(D1.x, D1.y, pose.d1, D1.r * 1.05, greatDiamond(t));
    if (drawOn) beadPath(diamondRing(D1.x, D1.y, D1.r + 7, pose.d1), t);

    raster(S0.x, S0.y, 0, S0.r, gemShape(S0.r, GEM_TOP, t));
    raster(G.x, G.y, 0, G.r, gemShape(G.r, GEM_LIP, t));
    raster(LIP.x, LIP.y, 0, LIP.hw + 1, stoneRect(LIP.hw, LIP.hh), 1, true, [-LIP.hw - 1, LIP.hw + 1, -LIP.hh - 1, LIP.hh + 1]);
    if (drawOn) beadPath([[LIP.x - LIP.hw, LIP.y + 7], [LIP.x + LIP.hw, LIP.y + 7]], t);

    SIDE.forEach((sd, i) => {
      raster(sd.spring.x, sd.spring.y, 0, sd.spring.r, gemShape(sd.spring.r, GEM_SIDE, t));
      const a = BODY.d2[i].a;
      raster(sd.d2.x, sd.d2.y, a, sd.d2.r * 1.05, tileShape(sd.d2.r, t, sd.seed));
      if (drawOn) beadPath(diamondRing(sd.d2.x, sd.d2.y, sd.d2.r + 6, a), t);
      for (const l of sd.ledges) raster(l.x, l.y, 0, l.hw + 1, l.shp ??= stoneRect(l.hw, l.hh), ledgePhase(l), true, [-l.hw - 1, l.hw + 1, -l.hh - 1, l.hh + 1]);
    });
    for (const wc of WCUR) {
      raster(wc.gem.x, wc.gem.y, 0, wc.gem.r, gemShape(wc.gem.r, GEM_WING, t));
      raster(wc.lip.x, wc.lip.y, 0, wc.lip.hw + 1, stoneRect(wc.lip.hw, wc.lip.hh), 1, true, [-wc.lip.hw - 1, wc.lip.hw + 1, -4, 4]);
      if (drawOn) beadPath([[wc.lip.x - wc.lip.hw, wc.lip.y + 7], [wc.lip.x + wc.lip.hw, wc.lip.y + 7]], t);
    }
    const pin = stoneDiamond(5);
    for (const p of PINS) raster(p.x, p.y, 0, 6, pin);

    drawMachines(t);
    drawHands();
  }

  // ---- water: traced streams that re-route every step as the front moves ----------
  // Every step, each spring's water is traced pixel-by-pixel through the collision mask: fall straight down → if
  // blocked, slip diagonally → else run along the surface → spill off the end. A stream that runs into another merges
  // and widens it downstream. Water only exists where it has had time to flow, so a new route grows at flow speed,
  // and water cut off from its spring drains away as a "ghost".
  const DT = 1 / 60, G_ACC = 420;
  const owner = new Int32Array(W * H), ownerI = new Int32Array(W * H);
  const wmask = new Uint8Array(W * H);
  const blockedW = (x, y) => x < 0 || x >= W || y >= H || (y >= 0 && (mask[y * W + x] === 1 || wmask[y * W + x] === 1));
  const PATS = Array.from({ length: 48 }, (_, seed) => {
    const R = rng(seed * 13 + 7), pat = new Uint8Array(64);
    for (let p = 0; p < 64;) {
      const len = 2 + Math.floor(R() * 6), c = R() < .12 ? 6 : R() < .35 ? 5 : 1 + Math.floor(R() * 4);
      for (let k = 0; k < len && p < 64; k++) pat[p++] = c;
    }
    return pat;
  });

  let streams = [];
  const splits = [];
  const bump = (x, y, d) => !blockedW(x + d, y - 1) && !blockedW(x, y - 1) && (!blockedW(x + 2 * d, y) || !blockedW(x + 3 * d, y));
  function vesselAt(x, y) {
    for (const V of vessels) {
      const dx = x - V.x, dy = y - V.y;
      if (dx * dx + dy * dy > 1600) continue;
      const ca = Math.cos(V.ang), sa = Math.sin(V.ang);
      const u = dx * ca + dy * sa, v = -dx * sa + dy * ca;
      if (Math.abs(u) < V.hw && v > -V.depth - 4 && v < 2) return V;
    }
    return null;
  }
  function overflow(x, y, dir) {
    if (vesselAt(x, y)) return null;
    for (let h = 1; h <= 10 && !blockedW(x, y - h); h++)
      for (const d of [dir, -dir]) if (!blockedW(x + d, y - h)) return [x + d, y - h, d];
    return null;
  }
  function trace(x, y, w, dir, seed, from = null) {
    const id = streams.length;
    const s = { id, seed, xs: [], ys: [], kind: [], dir: [], tau: [], width: [], run: [], impacts: [], end: 'stuck', merge: null, nd: 0, parent: from && from.slice(0, 2) };
    streams.push(s);
    let tau = from ? from[2] : 0, run = 0, falling = !from, moved = !!from, revisits = 0;
    for (let step = 0; step < 1500; step++) {
      if (y >= POOL) { s.end = 'pool'; break; }
      if (y >= 0) {
        const k = y * W + x, o = owner[k];
        if (o === id && ++revisits > 3) {
          const e = overflow(x, y, dir);
          if (!e) break;
          [x, y, dir] = e; revisits = 0; tau += 1.3; continue;
        }
        if (o >= 0 && o !== id) { s.merge = [o, ownerI[k]]; s.end = 'merge'; break; }
        owner[k] = id; ownerI[k] = s.xs.length;
      }
      s.xs.push(x); s.ys.push(y); s.tau.push(tau); s.width.push(w); s.run.push(run);
      s.kind.push(falling ? 0 : 1); s.dir.push(moved ? dir : 0);
      if (!blockedW(x, y + 1)) {
        if (!falling) run = 0;
        falling = true; run++; y++;
        tau += 1 / Math.min(4.5, 1 + run * .07);
      } else {
        if (falling) {
          s.impacts.push(s.xs.length - 1);
          const dl = !blockedW(x - 1, y + 1), dr = !blockedW(x + 1, y + 1), fl = !blockedW(x - 1, y), fr = !blockedW(x + 1, y);
          if (dl !== dr) dir = dl ? -1 : 1;
          else if (dl || (fl && fr)) {
            if (w >= 2 && splits.length < 200) {
              const h = w >> 1, cx = x - dir, cy = blockedW(cx, y + 1) ? y : y + 1;
              w -= h;
              splits.push([cx, cy, h, -dir, (seed + 17) % PATS.length, [id, s.xs.length - 1, tau]]);
            }
          } else if (fl !== fr) dir = fl ? -1 : 1;
        }
        falling = false; moved = true;
        if (!blockedW(x + dir, y + 1)) { x += dir; y++; }
        else if (!blockedW(x + dir, y)) x += dir;
        else if (bump(x, y, dir)) { x += dir; y--; }
        else if (!blockedW(x - dir, y)) { dir = -dir; x += dir; }
        else if (bump(x, y, -dir)) { dir = -dir; x += dir; y--; }
        else { const e = overflow(x, y, dir); if (!e) break; [x, y, dir] = e; }
        tau += 1.3;
      }
    }
    return s;
  }

  // vessels: the water's volume fills the cavity from the lowest pixels up, so the surface stays level at any tilt
  const rowN = new Int32Array(H);
  function fillVessel(V) {
    const ca = Math.cos(V.ang), sa = Math.sin(V.ang), inner = V.inner ?? V.hw - 3.5, R = Math.ceil(Math.hypot(V.hw, V.depth)) + 1;
    const cx = Math.round(V.x), cy = Math.round(V.y), ya = Math.max(0, cy - R), yb = Math.min(H - 1, cy + R);
    const cav = [];
    for (let y = ya; y <= yb; y++) {
      rowN[y] = 0;
      for (let x = Math.max(0, cx - R); x <= Math.min(W - 1, cx + R); x++) {
        const dx = x - V.x, dy = y - V.y, u = dx * ca + dy * sa, v = -dx * sa + dy * ca;
        if (Math.abs(u) < inner && v < -.5 && v >= -V.depth && !mask[y * W + x]) { cav.push(y * W + x); rowN[y]++; }
      }
    }
    V.cap = Math.max(1, cav.length);
    V.vol = clamp(V.vol, 0, V.cap);
    let need = V.vol, surf = yb + 1;
    while (need > .5 && surf > ya) need -= rowN[--surf];
    V.surf = surf;
    V.pix.length = 0;
    for (const k of cav) if (k >= surf * W) { wmask[k] = 1; V.pix.push(k); }
    V.spill.length = 0;
    if (V.vol < 1) return;
    for (const side of [-1, 1]) {
      const lip = V.lips ? V.lips[side < 0 ? 0 : 1] : V.depth;
      const p = toScreen(V.x, V.y, V.ang, side * (V.hw - 1), -lip), out = toScreen(V.x, V.y, V.ang, side * (V.hw + 2), -lip - 1);
      let excess = p[1] - surf;
      if (V.vol >= V.cap * .97) excess = Math.max(excess, 1.5);
      if (excess > .5) V.spill.push({ x: Math.round(out[0]), y: Math.round(out[1]), w: clamp(Math.round(excess * .7) + 1, 1, 9), dir: side * Math.sign(Math.cos(V.ang)) || side, excess });
    }
    if (V.leak || V.drain) {
      const p = toScreen(V.x, V.y, V.ang, 0, 7), q = (V.leak || 0) + (V.drain || 0) * V.vol / V.qout;
      V.spill.push({ x: Math.round(p[0]), y: Math.round(p[1]), w: q * V.qout > 15 ? 2 : 1, dir: 1, excess: q });
      if (Math.random() < DT * .2 * Math.min(1, q * V.qout / 8)) sfx('bell', .5 + Math.random() * .5, V.x);
    }
  }
  function vesselWater() { wmask.fill(0); for (const V of vessels) fillVessel(V); }
  // springs pour from both lower faces of their gems and surge unevenly, so the bodies below get shoved around
  const surge = (base, amp, f, ph) => t => base + amp * (Math.sin(t * f + ph) * .7 + Math.sin(t * f * 2.63 + ph * 1.7) * .3);
  const curtain = (lip, n, k0) => Array.from({ length: n }, (_, k) => {
    const half = n / 2, dx = k < half ? -2 * half + k * 2 : 2 + (k - half) * 2;
    return [() => [lip.x + dx, lip.y + lip.hh + 1], 1, Math.sign(dx), null, k0 + k];
  });
  // [position, base width, direction, pulse, curtain index]
  const SOURCES = [
    [() => [S0.x - 12, S0.y + 6], 5, -1, surge(4.5, 4, .37, 0)], [() => [S0.x + 12, S0.y + 6], 5, 1, surge(4.5, 4, .37, Math.PI)],
    ...SIDE.flatMap(sd => [-1, 1].map(e => {
      const r = sd.spring.r, k = r / 11;
      return [() => [sd.spring.x + e * Math.round(r * .73), sd.spring.y + Math.round(r * .45)], 3, e, surge(3 * k, 2.5 * k, .5 + sd.s * .06 + sd.seed * .03, sd.s + sd.seed + (e > 0 ? Math.PI : 0))];
    })),
    ...curtain(LIP, 20, 0),
    ...WCUR.flatMap((wc, i) => curtain(wc.lip, 14, 40 + i * 20)),
  ];
  function traceAll() {
    owner.fill(-1);
    streams = [];
    const fm = K.flow;
    SOURCES.forEach(([at, w, d, pulse, ck], k) => {
      let wd;
      if (pulse) wd = fm < .12 ? 0 : Math.max(1, Math.round(pulse(simT) * fm));
      else wd = h2(ck, 7) < fm ? (fm > 1.7 ? 2 : 1) : 0;   // the curtain thins out thread by thread
      if (!wd) return;
      const [x, y] = at(); trace(x, y, wd, d, k % PATS.length);
    });
    vessels.forEach((V, j) => V.spill.forEach((sp, k) => trace(sp.x, sp.y, sp.w, sp.dir, (SOURCES.length + j * 2 + k) % PATS.length)));
    for (let q = 0; q < splits.length; q++) trace(...splits[q]);
    splits.length = 0;
    settleFronts();
    for (const s of streams) {
      const n = s.xs.length;
      if (!n || s.nd < n) continue;
      let x = s.xs[n - 1], y = s.ys[n - 1];
      if (s.end === 'merge') { const [o, j] = s.merge, t = streams[o]; if (t.nd > j) continue; x = t.xs[j]; y = t.ys[j]; }
      else if (s.end !== 'stuck') continue;
      const V = vesselAt(x, y);
      if (V) V.vol += DT * s.width[n - 1] * V.qin;
    }
    const fed = new Map();
    for (const gh of ghosts) {
      const s = gh.s, n = s.xs.length;
      if (s.end !== 'stuck' || gh.end < s.tau[n - 1]) continue;
      const V = vesselAt(s.xs[n - 1], s.ys[n - 1]);
      if (V) fed.set(V, Math.max(fed.get(V) || 0, s.width[n - 1]));
    }
    for (const [V, w] of fed) V.vol += DT * w * V.qin;
    for (const V of vessels) for (const sp of V.spill) V.vol = Math.max(0, V.vol - DT * sp.excess * V.qout);
  }

  const SPEED = 50; // flow speed in path units / sec
  const near = new Int32Array(W * H);
  let stamp = 1, prevStreams = [];
  const ghosts = [];
  function stampNear(x, y) {
    for (let dy = -1; dy <= 1; dy++) for (let dx = -2; dx <= 2; dx++) {
      const xx = x + dx, yy = y + dy;
      if (xx >= 0 && xx < W && yy >= 0 && yy < H) near[yy * W + xx] = stamp;
    }
  }
  const wasWet = (x, y) => y < 0 || near[y * W + x] >= stamp - 1;
  function settleFronts() {
    stamp++;
    const adv = SPEED * DT;
    for (const s of streams) {
      const n = s.xs.length;
      if (s.parent && streams[s.parent[0]].nd <= s.parent[1]) { s.nd = 0; continue; }
      let k = 0;
      for (let i = 0, gap = 0; i < n && gap <= 40; i++) {
        if (wasWet(s.xs[i], s.ys[i])) { k = i + 1; gap = 0; } else gap++;
      }
      const front = k < n ? s.tau[k] + adv : Infinity;
      let nd = k;
      while (nd < n && s.tau[nd] <= front) nd++;
      s.nd = nd;
      for (let i = 0; i < nd; i++) stampNear(s.xs[i], s.ys[i]);
    }
    for (const s of streams) if (s.merge && s.xs.length && s.nd === s.xs.length) {
      const [o, j] = s.merge, other = streams[o], w = s.width[s.width.length - 1];
      for (let i = j; i < other.width.length; i++) other.width[i] = Math.min(11, other.width[i] + w);
    }
    for (const p of prevStreams) {
      let i = 0;
      while (i < p.nd && (near[p.ys[i] * W + p.xs[i]] === stamp || (i + 3 < p.nd && near[p.ys[i + 3] * W + p.xs[i + 3]] === stamp))) i++;
      if (p.nd - i >= 3 && ghosts.length < 200) ghosts.push({ s: p, head: p.tau[i], end: p.tau[p.nd - 1] });
    }
    prevStreams = streams;
    for (let g = ghosts.length - 1; g >= 0; g--) {
      const gh = ghosts[g], last = gh.s.tau[gh.s.xs.length - 1];
      gh.head += adv; gh.end = Math.min(last, gh.end + adv);
      if (gh.head >= last) ghosts.splice(g, 1);
    }
  }

  // particles on top: spray, shed droplets, ripples (purely visual)
  const SPRAYN = 12000;   // a ring: roomy enough that a geyser's drops aren't recycled by the falls' own spray mid-flight
  const sx = new Float32Array(SPRAYN), sy = new Float32Array(SPRAYN), svx = new Float32Array(SPRAYN), svy = new Float32Array(SPRAYN), slife = new Float32Array(SPRAYN), sbig = new Uint8Array(SPRAYN);
  let sprayHead = 0;
  function drop(x, y, vx, vy, life, big = 0) {
    const j = sprayHead; sprayHead = (sprayHead + 1) % SPRAYN;
    sx[j] = x; sy[j] = y; svx[j] = vx; svy[j] = vy; slife[j] = life; sbig[j] = big;
  }
  const ripples = [];
  // geyser: a tall column out of the lake under the great diamond, and a lower one under each wing curtain
  function geyser(s = 1) {
    for (const [x, k] of [[CX, 1], [WCUR[0].lip.x, .7], [WCUR[1].lip.x, .7]]) {
      for (let j = 0; j < 1100 * k * s; j++) { const r = Math.random(); drop(x + (Math.random() + Math.random() - 1) * 9 * (1 + r), POOL - 1, (Math.random() - .5) * 50 * (1.4 - r), -(260 + 400 * Math.sqrt(r)) * k * (.75 + .25 * s), 2 + Math.random() * 1.5, Math.random() < .6); }
      for (let j = 0; j < 3 && ripples.length < 160; j++) ripples.push({ x, age: j * .15, w: 6 + j * 6 });
    }
  }
  const fallSpeed = run => Math.min(330, 40 + run * 9);
  function emit() {
    const ks = K.spray;
    for (const s of streams) {
      const n = s.xs.length;
      if (!n) continue;
      for (const i of s.impacts) {
        if (i >= s.nd) break;
        const sp = fallSpeed(s.run[i]), w = s.width[i];
        let k = w * sp / 900 * ks;
        for (; k > 0; k--) if (Math.random() < k) drop(s.xs[i] + (Math.random() - .5) * w, s.ys[i] - 1, (Math.random() - .5) * sp * .7, -(.25 + Math.random() * .6) * sp * .55, .3 + Math.random() * .4, Math.random() < .2);
      }
      if (s.end === 'pool' && s.nd === n) {
        const i = n - 1, sp = fallSpeed(s.run[i]), w = s.width[i], d = s.dir[i], x0 = s.xs[i] + (d < 0 ? -(w >> 1) : d > 0 ? w >> 1 : 0);
        for (let k = w * sp / 500 * ks; k > 0; k--) if (Math.random() < k) drop(x0 + (Math.random() - .5) * w, POOL - 1, (Math.random() - .5) * sp * .8, -(.3 + Math.random() * .7) * sp * .5, .35 + Math.random() * .5, Math.random() < .25);
        if (Math.random() < .02 * w && ripples.length < 160) ripples.push({ x: x0, age: 0, w: w * .7 + 2 });
      }
      if (Math.random() < .5 * Math.min(1, ks)) {
        const i = Math.floor(Math.random() * s.nd);
        if (s.nd && s.kind[i] === 0 && s.run[i] > 6) {
          const w = s.width[i], side = Math.random() < .5 ? -1 : 1;
          drop(s.xs[i] + side * (w >> 1) + side, s.ys[i], side * (8 + Math.random() * 20), fallSpeed(s.run[i]) * .8, .4 + Math.random() * .5);
        }
      }
    }
    for (let j = 0; j < SPRAYN; j++) if (slife[j] > 0) { svy[j] += G_ACC * .7 * DT; sx[j] += svx[j] * DT; sy[j] += svy[j] * DT; slife[j] -= DT; if (sy[j] >= POOL) slife[j] = 0; }
    for (let k = ripples.length - 1; k >= 0; k--) if ((ripples[k].age += DT) > 1.2) ripples.splice(k, 1);
  }
  // a burst of spray off every landing and all along the lake
  function splash(s = 1) {
    for (const st of streams) for (const i of st.impacts) {
      if (i >= st.nd) break;
      for (let k = 0; k < 6 * s; k++) drop(st.xs[i] + (Math.random() - .5) * 6, st.ys[i] - 1, (Math.random() - .5) * 220, -(60 + Math.random() * 200) * s, .4 + Math.random() * .5, Math.random() < .35);
    }
    for (let k = 0; k < 500 * s; k++) drop(Math.random() * W, POOL - 1, (Math.random() - .5) * 120, -(80 + Math.random() * 260) * s, .5 + Math.random() * .6, Math.random() < .3);
    for (let k = 0; k < 12 * s && ripples.length < 160; k++) ripples.push({ x: Math.random() * W, age: 0, w: 4 + Math.random() * 8 });
  }
  function simStep() { vesselWater(); traceAll(); stepMachines(); stepBodies(); handFx(); emit(); }

  // pulses of neon riding down the streams with the water (blends looked up, not built per pixel)
  const NQ = 24;
  const NEONLUT = WATER.map(c => NEON.map(n => Array.from({ length: NQ + 1 }, (_, q) => lerpC(c, n, q / NQ))));
  const FOAMY = WATER.map(c => lerpC(c, C.foam, .35));
  function neon(ci, v, seed, t) {
    const amt = K.neon;
    if (amt <= 0.01) return WATER[ci];
    const p = v * .045 + seed * .61, k = Math.sin(p * TAU);
    if (k <= 0) return WATER[ci];
    const f = k * k * (.75 + .2 * Math.sin(t * 2.3 + seed)) * amt;
    return NEONLUT[ci][mod(Math.floor(p) + seed, NEON.length)][f >= 1 ? NQ : (f * NQ) | 0];
  }
  const COLOFF = PATS.map((_, seed) => Array.from({ length: 12 }, (_, o) => Math.floor(h2(o, seed * 5) * 64)));
  function drawStream(s, t, i0, i1, ghost) {
    const n = s.xs.length, pat = PATS[s.seed], off = COLOFF[s.seed];
    const tip = !ghost && i1 < n ? i1 - 3 : Infinity;
    for (let i = i0; i < i1; i++) {
      const x = s.xs[i], y = s.ys[i], w = s.width[i], v = s.tau[i] - t * SPEED;
      if (ghost && (mask[y * W + x] || near[y * W + x] === stamp)) continue;
      if (ghost && s.kind[i] === 1 && !blockedW(x, y + 1)) continue;
      if (i >= tip || (ghost && i < i0 + 2)) { for (let o = -(w >> 1); o <= (w >> 1); o++) mix(x + o, y, C.foam, ghost ? .5 : .85); continue; }
      if (s.kind[i] === 0) {
        const d = s.dir[i], x0 = d < 0 ? x - w + 1 : d > 0 ? x : x - (w >> 1), row = y * W;
        let lo = x, hi = x;
        if (y >= 0) {
          while (lo > Math.max(0, x0) && !mask[row + lo - 1]) lo--;
          while (hi < Math.min(W - 1, x0 + w - 1) && !mask[row + hi + 1]) hi++;
        } else { lo = x0; hi = x0 + w - 1; }
        const lip = i > 0 && s.kind[i - 1] === 1;
        for (let px = lo; px <= hi; px++) {
          const o = px - x0, c = lip ? C.foam : neon(pat[mod(Math.floor(v * .8) + off[mod(o, 12)], 64)], v, s.seed, t);
          mix(px, y, c, (px === lo || px === hi) && hi - lo > 1 ? .6 : .94);
        }
      } else {
        const slope = i > 0 && s.ys[i - 1] !== y, d = s.dir[i] || 1;
        const th = slope ? 2 + Math.min(2, w >> 1) : 1 + Math.min(2, w >> 2);
        for (let k = 0; k < th; k++) {
          const ci = pat[mod(Math.floor(v) + k * 17, 64)];
          const c = k === th - 1 ? FOAMY[ci] : neon(ci, v, s.seed, t), a = k === th - 1 ? .75 : .95;
          if (slope) { mix(x + d * k, y, c, a); mix(x + d * k, y - 1, c, a * .8); }
          else mix(x, y - k, c, a);
        }
      }
    }
    if (ghost) return;
    for (const i of s.impacts) {
      if (i >= i1) break;
      const w = s.width[i];
      for (let k = 0; k < w + 3; k++) {
        const fx = s.xs[i] - ((w + 3) >> 1) + k, fy = s.ys[i] - (k & 1);
        if (h2(k + s.seed * 31, Math.floor(t * 12) + i) < .6 && !(fx >= 0 && fx < W && fy >= 0 && mask[fy * W + fx])) mix(fx, fy, C.foam, .8);
      }
    }
  }
  function drawWater(t) {
    for (const V of vessels) for (const k of V.pix) {
      const x = k % W, y = (k / W) | 0, depth = y - V.surf;
      const c = depth === 0 ? (h2(x, Math.floor(t * 6)) < .3 ? C.foam : WATER[5]) : depth < 3 ? WATER[3] : h2(x >> 1, y + Math.floor(t * 3)) < .08 ? WATER[4] : WATER[1 + ((x + y) & 1)];
      mix(x, y, c, .92);
    }
    for (const gh of ghosts) {
      const s = gh.s;
      let i0 = 0; while (i0 < s.xs.length && s.tau[i0] < gh.head) i0++;
      let i1 = i0; while (i1 < s.xs.length && s.tau[i1] <= gh.end) i1++;
      drawStream(s, t, i0, i1, true);
    }
    for (const s of streams) drawStream(s, t, 0, s.nd, false);
  }

  // ---- lake: mirrors everything composited above it ----
  const lakeDark = hex('#0a1a48');
  function drawLake(t) {
    const amp = K.shimmer;
    for (let y = POOL; y < H; y++) {
      const k = y - POOL, src = K.lake ? POOL - 1 - k : y, offx = Math.round(Math.sin(y * .7 + t * 2) * (1 + k * .06) * amp);
      for (let x = 0; x < W; x++) {
        const sxx = clamp(x + offx, 0, W - 1), si = (src * W + sxx) << 2, i = (y * W + x) << 2;
        if (K.lake) { O[i] = O[si] * .55 + lakeDark[0] * .45; O[i + 1] = O[si + 1] * .55 + lakeDark[1] * .45; O[i + 2] = O[si + 2] * .55 + lakeDark[2] * .45; }
        else { O[i] = lakeDark[0] * .5; O[i + 1] = lakeDark[1] * .5; O[i + 2] = lakeDark[2] * .5; }
        if (h2(x >> 1, y * 13 + Math.floor(t * 5)) > .985) { O[i] = O[i] * .4 + 150; O[i + 1] = O[i + 1] * .4 + 155; O[i + 2] = O[i + 2] * .4 + 160; }
      }
    }
    for (let x = 0; x < W; x++) { const i = (POOL * W + x) << 2; O[i] = O[i] * .5 + 110; O[i + 1] = O[i + 1] * .5 + 120; O[i + 2] = O[i + 2] * .5 + 128; }
  }

  // ---- spray & mist ----
  const MISTL = 720, mistTex = new Float32Array(MISTL * 32);
  for (let y = 0; y < 32; y++) for (let x = 0; x < MISTL; x++) {
    const k = x / MISTL;
    mistTex[y * MISTL + x] = .2 * Math.sin(Math.PI * y / 32) * (fbm(x * .04, (y + 372) * .15) * (1 - k) + fbm((x - MISTL) * .04, (y + 372) * .15) * k);
  }
  function drawSpray(t) {
    const offm = Math.floor(t * 6);
    for (let y = 0; y < 32; y++) for (let x = 0; x < W; x++) mix(x, y + POOL - 32, C.mist, mistTex[y * MISTL + mod(x + offm, MISTL)]);
    for (let j = 0; j < SPRAYN; j++) if (slife[j] > 0) {
      const a = Math.min(1, slife[j] * 2.5) * .9;
      mix(sx[j], sy[j], C.foam, a);
      if (sbig[j]) { mix(sx[j] + 1, sy[j], WATER[5], a * .6); mix(sx[j], sy[j] - 1, WATER[5], a * .6); }
    }
    for (const r of ripples) {
      const k = r.age / 1.2, rad = r.w + k * 16, a = (1 - k) * .5;
      for (let ang = 0; ang < TAU; ang += .09) mix(r.x + Math.cos(ang) * rad, POOL + 2 + Math.sin(ang) * rad * .25, C.white, a);
    }
  }

  // ---- palettes: channel swaps (and one grey), cross-faded on the output ----
  const PALS = { night: [0, 1, 2], molten: [2, 1, 0], jade: [0, 2, 1], violet: [1, 0, 2], rose: [2, 0, 1], acid: [1, 2, 0], ghost: null };
  const MONO = new Uint32Array(256);
  for (let l = 0; l < 256; l++) MONO[l] = (255 << 24 | Math.min(255, Math.round(l * 1.06)) << 16 | Math.round(l * .97) << 8 | Math.round(l * .92)) >>> 0;
  function grade() {
    const pick = n => (n in PALS ? PALS[n] : PALS.night);
    const a = pick(K.pal), b = pick(K.palPrev), k = K.palK;
    if (k >= 1 && a === PALS.night) return;
    if (k >= 1) {   // settled: one 32-bit shuffle (or grey lookup) per pixel
      const n = W * H;
      if (a) {
        const s0 = a[0] * 8, s1 = a[1] * 8, s2 = a[2] * 8;
        for (let j = 0; j < n; j++) { const v = O32[j]; O32[j] = (0xff000000 | ((v >>> s2) & 255) << 16 | ((v >>> s1) & 255) << 8 | ((v >>> s0) & 255)) >>> 0; }
      } else for (let j = 0; j < n; j++) { const v = O32[j]; O32[j] = MONO[((v & 255) * 77 + ((v >>> 8) & 255) * 141 + ((v >>> 16) & 255) * 38) >> 8]; }
      return;
    }
    const one = false;
    for (let i = 0; i < N; i += 4) {
      const r = O[i], g = O[i + 1], bl = O[i + 2];
      let r1, g1, b1;
      if (a) { const c0 = a[0] === 0 ? r : a[0] === 1 ? g : bl, c1 = a[1] === 0 ? r : a[1] === 1 ? g : bl, c2 = a[2] === 0 ? r : a[2] === 1 ? g : bl; r1 = c0; g1 = c1; b1 = c2; }
      else { const l = r * .3 + g * .55 + bl * .15; r1 = l * .92; g1 = l * .97; b1 = l * 1.06; }
      if (!one) {
        let r0, g0, b0;
        if (b) { r0 = b[0] === 0 ? r : b[0] === 1 ? g : bl; g0 = b[1] === 0 ? r : b[1] === 1 ? g : bl; b0 = b[2] === 0 ? r : b[2] === 1 ? g : bl; }
        else { const l = r * .3 + g * .55 + bl * .15; r0 = l * .92; g0 = l * .97; b0 = l * 1.06; }
        r1 = r0 + (r1 - r0) * k; g1 = g0 + (g1 - g0) * k; b1 = b0 + (b1 - b0) * k;
      }
      O[i] = r1; O[i + 1] = g1; O[i + 2] = b1;
    }
  }

  // ============================================================
  // COMPOSITOR + FIXED-STEP SIMULATION
  // ============================================================
  function blend(S) {
    for (let i = 0; i < N; i += 4) {
      const a = S[i + 3];
      if (a === 0) continue;
      if (a === 255) { O[i] = S[i]; O[i + 1] = S[i + 1]; O[i + 2] = S[i + 2]; continue; }
      const k = a / 255;
      O[i] += (S[i] - O[i]) * k; O[i + 1] += (S[i + 1] - O[i + 1]) * k; O[i + 2] += (S[i + 2] - O[i + 2]) * k;
    }
  }
  const BG32 = (255 << 24 | BG[2] << 16 | BG[1] << 8 | BG[0]) >>> 0;
  let simT = 0, clock = 0;
  function step() { simT += DT; stepLedges(DT); moveHand(); templeUpdate(simT); simStep(); }
  function advance(t) {
    const n = Math.min(3, Math.floor((t - simT) / DT));
    for (let k = 0; k < n; k++) { drawOn = k === n - 1; step(); }
    drawOn = true;
    if (simT + 3 * DT <= t) simT = t - DT; // fell behind: skip ahead
  }
  // background + rain is cached and redrawn every other frame (the rain drifts a fraction of a pixel per frame)
  const rainBuf = new Uint32Array(W * H);
  let rainTick = 0, rainK = -1;
  function render(t) {
    if (rainTick++ % 2 === 0 || rainK !== K.rain) {
      rainK = K.rain;
      O32.fill(BG32);
      drawRain(t);
      rainBuf.set(O32);
    } else O32.set(rainBuf);
    T = O;
    blend(templeBuf);
    if (K.dark > .01) { const f = 1 - .88 * Math.min(1, K.dark); for (let i = 0; i < N; i += 4) { O[i] *= f; O[i + 1] *= f; O[i + 2] *= f; } }
    T = O;
    drawWater(t);
    drawLake(t);
    T = O;
    drawSpray(t);
    grade();
    octx.putImageData(img, 0, 0);
  }


  // ---- what the worker does on the page's behalf ----
  const outbox = [];   // sounds since the last frame: [type, velocity, x]
  function sfx(type, vel = 1, x = CX) { if (outbox.length < 32) outbox.push([type, Math.round(vel * 100) / 100, Math.round(x)]); }
  let started = false;
  function warm() {
    // pre-run the world a few seconds so the water is already flowing when the window opens
    simT = 0; clock = 0; drawOn = false;
    for (let k = 0; k < 200; k++) step();
    outbox.length = 0;
    drawOn = true; templeUpdate(simT); clock = simT;
    started = true;
  }
  function spinAll(s = 1) {
    for (const b of [BODY.d1, ...BODY.d2]) b.w += (b === BODY.d1 ? 1.6 : 4.5) * s * mirrorSign(b);
    for (const wh of WHEELS) wh.w += 4 * s * (wh.x < CX ? -1 : 1);
    NORIA.w += 3 * s * kickDir;
  }
  function tipAll(s = 1) {
    PIPE.w += -Math.sign(PIPE.th || 1) * 3.2 * s;
    SEE.w += (SEE.th > 0 ? -1 : 1) * 1.6 * s;
    for (const z of SOZU) z.w += 6 * s;
    CHAIN.v += (CHAIN.pos > CHAIN.travel / 2 ? -1 : 1) * 160 * s;
    PEND.w += (PEND.w >= 0 ? 1 : -1) * 2 * s;
    for (const f of FLIP) f.w += (f.s < 0 ? 1 : -1) * 4 * s;
  }
  const EVENTS = {
    spin: e => spinAll(e.s), splash: e => splash(e.s), geyser: e => geyser(e.s), tip: e => tipAll(e.s), flick: e => flick(e.x, e.y, e.s),
    beat: e => ledgesOnBeat(e.n), bar: () => { kickDir = -kickDir; },
    press: e => { HAND.tx = e.x; HAND.ty = e.y; press(); }, release: () => release(),
  };
  self.onmessage = ev => {
    const m = ev.data;
    if (!m || m.type !== 'tick') return;
    const t0 = performance.now();
    try {
      Object.assign(K, m.K);
      if (!started) warm();
      const h = m.hand;
      HAND.tx = clamp(h.x, 0, W - 1); HAND.ty = clamp(h.y, 0, H - 1);
      if (h.on && !HAND.on) { HAND.on = true; HAND.x = HAND.tx; HAND.y = HAND.ty; HAND.vx = HAND.vy = 0; }
      if (!h.on && !HAND.down) HAND.on = false;
      for (const e of m.events) EVENTS[e.type]?.(e);
      for (let i = GHOSTS.length - 1; i >= 0; i--) if (!m.ghosts.some(g => g.id === GHOSTS[i].id)) GHOSTS.splice(i, 1);
      for (const w of m.ghosts) {
        let g = GHOSTS.find(q => q.id === w.id);
        if (!g) { g = { id: w.id, x: w.x, y: w.y, tx: w.x, ty: w.y, vx: 0, vy: 0, wet: 0, down: false, pal: GHOST_GLOVE }; GHOSTS.push(g); }
        g.tx = clamp(w.x, 0, W - 1); g.ty = clamp(w.y, 0, H - 1); g.down = w.down;
      }
      clock += m.dt;
      advance(clock);
      render(clock);
    } catch (e) { console.error('mandala sim:', e); }
    const sounds = outbox.splice(0), ms = performance.now() - t0;
    if (bitmaps) { const bitmap = OFF.transferToImageBitmap(); self.postMessage({ type: 'frame', bitmap, sounds, ms }, [bitmap]); }
    else self.postMessage({ type: 'frame', canvas: OFF, sounds, ms });
  };
  }

  // =====================================================================================================
  // PAGE SIDE — the show definition, views, hands, sound, and the link to SIM
  // =====================================================================================================
  let def = null;
  const P = () => def.P, M = () => def.M;
  const now = () => performance.now();

  // ---- the link: a worker if we can, the page if we can't ----
  const link = { mode: 'none', send: null, busy: false, sentAt: 0, frame: null, ms: 0, worker: null, failed: false };
  function onFrame(m) {
    if (!m || m.type !== 'frame') return;
    link.busy = false; link.ms = m.ms;
    const src = m.bitmap || m.canvas;
    if (src) { if (link.frame && link.frame !== src && link.frame.close) link.frame.close(); link.frame = src; }
    for (const [type, vel, x] of m.sounds || []) heard(type, vel, x);
  }
  function inline() {
    const port = { postMessage: m => onFrame(m), onmessage: null };
    SIM(port);
    link.mode = 'inline'; link.send = m => port.onmessage({ data: m });
  }
  function connect() {
    if (link.mode !== 'none') return;
    try {
      if (window.MANDALA_INLINE || /[?&]inline\b/.test(location.search) || typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') throw new Error('no worker canvas');
      const url = URL.createObjectURL(new Blob([`(${SIM.toString()})(self);`], { type: 'text/javascript' }));
      const w = new Worker(url);
      w.onmessage = e => onFrame(e.data);
      w.onerror = e => { console.warn('mandala: worker failed, running in the page', e.message || e); w.terminate(); link.mode = 'none'; link.busy = false; inline(); };
      link.worker = w; link.mode = 'worker'; link.send = m => w.postMessage(m);
    } catch (e) { inline(); }
  }

  // ---- sound — the sōzu's hollow knock, the pipe's tok, and drips ringing in a buried jar (suikinkutsu).
  // Off by default (the set has its own music); "Garden sounds" turns them up. ----
  const SOUND = { ctx: null, out: null, master: null };
  const IN_SCALE = [0, 1, 5, 7, 8].map(k => 2 ** (k / 12));
  let lastJolt = 0;
  function heard(type, vel, x) {
    if (type === 'knock' && P().knocks && now() - lastJolt > 220) {
      lastJolt = now();
      const s = .25 + .55 * vel;
      for (const tg of SHOWS.env.targets()) if (tg.key !== 'mandala') tg.hit(s * (.4 + .6 * Math.random()));
    }
    if (+P().garden <= 0 || !SOUND.ctx || SOUND.ctx.state !== 'running') return;
    voice(SOUND.ctx, SOUND.out, SOUND.ctx.currentTime + .02, { type, vel, x, note: Math.floor(Math.random() * 10) });
  }
  function soundUpdate() {
    const vol = +P().garden;
    if (vol > 0 && !SOUND.ctx) {
      try {
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        const master = ctx.createGain(); master.gain.value = 0; master.connect(ctx.destination);
        const verb = ctx.createConvolver(), ir = ctx.createBuffer(2, ctx.sampleRate * 2.8, ctx.sampleRate);
        for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-i / ctx.sampleRate * 2.2); }
        verb.buffer = ir;
        const wet = ctx.createGain(); wet.gain.value = .35; verb.connect(wet).connect(master);
        const dry = ctx.createGain(); dry.connect(master); dry.connect(verb);
        // the bed: the falls themselves, as soft filtered noise
        const nb = ctx.createBuffer(2, ctx.sampleRate * 4, ctx.sampleRate);
        for (let c = 0; c < 2; c++) { const d = nb.getChannelData(c); let b = 0; for (let i = 0; i < d.length; i++) { b = b * .97 + (Math.random() * 2 - 1) * .03; d[i] = b * 4 + (Math.random() * 2 - 1) * .15; } }
        const src = ctx.createBufferSource(); src.buffer = nb; src.loop = true;
        const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1400;
        const g = ctx.createGain(); g.gain.value = .07;
        src.connect(lp).connect(g).connect(master); src.start();
        Object.assign(SOUND, { ctx, out: dry, master });
      } catch (e) { console.warn('mandala: no sound', e); return; }
    }
    if (!SOUND.ctx) return;
    if (vol > 0 && SOUND.ctx.state === 'suspended') SOUND.ctx.resume().catch(() => {});
    SOUND.master.gain.setTargetAtTime(vol * 1.6, SOUND.ctx.currentTime, .1);
  }
  function voice(ctx, out, when, e) {
    const pan = ctx.createStereoPanner(); pan.pan.value = clamp((e.x - CX) / CX, -1, 1) * .8; pan.connect(out);
    const tone = (f, a, dec, f1 = f) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.setValueAtTime(f, when); o.frequency.exponentialRampToValueAtTime(f1, when + dec);
      g.gain.setValueAtTime(0, when); g.gain.linearRampToValueAtTime(a, when + .003); g.gain.exponentialRampToValueAtTime(1e-4, when + dec);
      o.connect(g).connect(pan); o.start(when); o.stop(when + dec + .05);
    };
    const click = (f, a, dec) => {
      const b = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * dec), ctx.sampleRate), d = b.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 3;
      const s = ctx.createBufferSource(), bp = ctx.createBiquadFilter(), g = ctx.createGain();
      s.buffer = b; bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = 2; g.gain.value = a;
      s.connect(bp).connect(g).connect(pan); s.start(when);
    };
    const v = e.vel;
    if (e.type === 'knock') { tone(540, .5 * v, .22, 470); tone(1290, .22 * v, .09); tone(2210, .08 * v, .05); click(2600, .5 * v, .025); }
    else if (e.type === 'tok') { tone(330, .4 * v, .16, 300); tone(860, .14 * v, .07); click(1800, .3 * v, .02); }
    else if (e.type === 'bell') { const f = 880 * IN_SCALE[e.note % 5] * (e.note >= 5 ? 2 : 1); tone(f, .16 * v, 2.4); tone(f * 2.76, .05 * v, .9); tone(f * 5.4, .025 * v, .35); }
  }

  // ---- palettes (the worker grades the picture; the page only needs the background for letterboxing) ----
  const PALS = { night: [0, 1, 2], molten: [2, 1, 0], jade: [0, 2, 1], violet: [1, 0, 2], rose: [2, 0, 1], acid: [1, 2, 0], ghost: null };
  const PAL_NAMES = { night: 'Moonlit blue (original)', molten: 'Molten gold', jade: 'Jade', violet: 'Ultraviolet', rose: 'Rose', acid: 'Acid', ghost: 'Ghost white' };
  const pal = { cur: 'night', prev: 'night', k: 1 };
  const bgCSS = () => {
    const c = [11, 15, 28], p = PALS[pal.cur];
    const o = p ? [c[p[0]], c[p[1]], c[p[2]]] : [15, 16, 18];
    return `rgb(${o[0]},${o[1]},${o[2]})`;
  };

  // ---- views: each window frames the finished picture its own way ----
  const OX = CX - 180;
  const FOCUS = {
    wide: () => [0, 6, W, H - 6],
    temple: () => [OX - 24, 0, 408, H],
    crown: () => [OX - 40, 0, 440, 300],
    machines: () => [OX - 30, 270, 420, 345],
    left: () => [0, 0, 470, H],
    right: () => [W - 470, 0, 470, H],
    pan: () => { const w = 470, u = .5 - .5 * Math.cos((window.AudioEngine?.beatPos ?? now() / 500) / 32 * TAU); return [u * (W - w), 0, w, H]; },
  };
  const CUTS = ['wide', 'temple', 'crown', 'machines', 'left', 'right'];
  const view = { cut: 'temple', punch: 0, over: null, until: 0 };   // over: a Cut act's framing, held until `until`
  function frameView(cw, ch, framing, fit, zoom) {
    const key = framing === 'cut' ? view.cut : framing;
    const [fx, fy, fw, fh] = (FOCUS[key] || FOCUS.wide)();
    const sc = Math.max(cw / fw, ch / fh), sf = Math.min(cw / fw, ch / fh);
    const s = (sc + (sf - sc) * clamp(fit, 0, 1)) * zoom * (1 + view.punch);
    const vw = cw / s, vh = ch / s;
    let cx = fx + fw / 2, cy = fy + fh / 2;
    cx = vw <= W ? clamp(cx, vw / 2, W - vw / 2) : W / 2;
    cy = vh <= H ? clamp(cy, vh / 2, H - vh / 2) : H / 2;
    return { sx: cx - vw / 2, sy: cy - vh / 2, s, vw, vh };
  }
  function blit(g, cw, ch, v) {
    const src = link.frame;
    const x0 = Math.max(0, v.sx), y0 = Math.max(0, v.sy), x1 = Math.min(W, v.sx + v.vw), y1 = Math.min(H, v.sy + v.vh);
    if (x0 > v.sx + .5 || y0 > v.sy + .5 || x1 < v.sx + v.vw - .5 || y1 < v.sy + v.vh - .5) { g.fillStyle = bgCSS(); g.fillRect(0, 0, cw, ch); }
    if (x1 <= x0 || y1 <= y0) return;
    g.imageSmoothingEnabled = v.s < .999;
    g.imageSmoothingQuality = 'high';
    g.drawImage(src, x0, y0, x1 - x0, y1 - y0, (x0 - v.sx) * v.s, (y0 - v.sy) * v.s, (x1 - x0) * v.s, (y1 - y0) * v.s);
  }
  function placeholder(g, w, h) {
    g.fillStyle = '#0b0f1c'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#9fb4ff'; g.font = '12px Tahoma, sans-serif'; g.textAlign = 'center';
    g.fillText('Filling the springs…', w / 2, h / 2);
  }

  // ---- hands: the mouse over any Fountain window is the glove; ghost cursors over one are gloves too ----
  const hand = { on: false, x: 0, y: 0, down: false, seen: 0 };
  const events = [];
  const live = new Set();   // canvases that drew the Fountain recently: { cv, v, t }
  function toWorld(cv, cx, cy) {
    const m = cv._mandala; if (!m || now() - m.t > 400) return null;
    const r = cv.getBoundingClientRect(); if (!r.width || !r.height) return null;
    const px = (cx - r.left) / r.width * cv.width, py = (cy - r.top) / r.height * cv.height;
    return [m.v.sx + px / m.v.s, m.v.sy + py / m.v.s];
  }
  function hookCanvas(cv) {
    if (cv._mandalaHooked) return;
    cv._mandalaHooked = true;
    const mine = () => cv._mandala && now() - cv._mandala.t < 400;
    cv.addEventListener('pointermove', e => {
      const p = toWorld(cv, e.clientX, e.clientY); if (!p) return;
      [hand.x, hand.y] = p; hand.on = true; hand.seen = now();
    });
    cv.addEventListener('pointerleave', () => { if (!hand.down) hand.on = false; });
    cv.addEventListener('pointerdown', e => {
      if (e.button !== 0 || !mine()) return;
      const p = toWorld(cv, e.clientX, e.clientY); if (!p) return;
      try { cv.setPointerCapture(e.pointerId); } catch {}   // looper replays use synthetic pointer ids
      [hand.x, hand.y] = p; hand.on = true; hand.down = true; hand.seen = now();
      events.push({ type: 'press', x: Math.round(p[0]), y: Math.round(p[1]) });
      if (+P().garden > 0) soundUpdate();
    });
    const lift = e => {
      if (!hand.down) return;
      hand.down = false; events.push({ type: 'release' });
      if (e.pointerType && e.pointerType !== 'mouse') hand.on = false;
    };
    cv.addEventListener('pointerup', lift);
    cv.addEventListener('pointercancel', lift);
    const sync = () => { cv.style.cursor = mine() ? 'none' : ''; };
    cv.addEventListener('pointerenter', sync);
    cv.addEventListener('pointerover', sync);
  }
  const ghostIds = new WeakMap(), ghostClick = new Map();
  let ghostN = 0;
  function ghostHands() {
    const out = [], env = SHOWS.env, cs = P().hands && env.cursors ? env.cursors() : [];
    const stage = cs.length && document.getElementById('stage');
    if (!stage) return out;
    const sr = stage.getBoundingClientRect(), k = sr.width / (env.SW || 1280);
    const recs = [...live].filter(L => now() - L.t < 400).map(L => ({ L, r: L.cv.getBoundingClientRect() }));
    cs.forEach((c, i) => {
      if (out.length >= 10) return;
      const ex = sr.left + c.x * k, ey = sr.top + c.y * k;
      for (const { L, r } of recs) {
        if (ex < r.left || ex >= r.right || ey < r.top || ey >= r.bottom) continue;
        if (document.elementFromPoint(ex, ey) !== L.cv) continue;   // another window is on top here
        const px = (ex - r.left) / r.width * L.cv.width, py = (ey - r.top) / r.height * L.cv.height;
        const x = L.v.sx + px / L.v.s, y = L.v.sy + py / L.v.s, id = i + 1;
        const was = ghostClick.get(id) || 0;
        if (c.click > .85 && was <= .85) events.push({ type: 'flick', x, y, s: .8 });
        ghostClick.set(id, c.click || 0);
        out.push({ id, x, y, down: (c.click || 0) > .3 });
        break;
      }
    });
    return out;
  }

  // ---- perform ----
  const act = { flood: 0, choke: false, release: 0, vanish: false, freeze: false, neon: 0, rain: 0, flare: 0, punch: 0, hue: null, hueUntil: 0, palFade: .6, pump: 0, strobe: false, strobePh: -1, dark: false, darkK: 0 };
  const barMs = () => (AE?.beatLen?.() || .5) * 4000;
  let liveNow = false, acc = 0;
  const AE = window.AudioEngine;
    if (AE && AE.on) {
    AE.on('beat', n => { if (liveNow) events.push({ type: 'beat', n }); });
    AE.on('bar', n => {
      if (!liveNow) return;
      events.push({ type: 'bar', n });
      const p = P(), every = +p.cutBars || 0;
      if (p.framing === 'cut' && every && n % every === 0) { const o = CUTS.filter(c => c !== view.cut); view.cut = o[Math.floor(Math.random() * o.length)]; }
      const pe = +p.palAuto || 0;
      if (pe && n % pe === 0) { const ks = Object.keys(PALS), i = ks.indexOf(p.pal); p.pal = ks[(i + 1) % ks.length]; }
    });
  }
  const queue = (type, s = 1) => { if (liveNow) events.push({ type, s }); };

  const pct = v => Math.round(v * 100) + '%';
  def = SHOWS.register({
    key: 'mandala',
    name: 'Fountain',
    title: 'fountain.scr - Cascade',
    icon: 'icon-folder-pictures',
    desc: 'A pixel temple of waterfalls: the water turns the machines, the music turns the water',
    hires: true,

    params: {
      flow: { label: 'Flow', min: 0, max: 2.5, step: 0.01, def: 1, fmt: pct, menu: 'Water' },
      neon: { label: 'Neon pulses', min: 0, max: 2.5, step: 0.01, def: 1, fmt: pct, menu: 'Water' },
      rain: { label: 'Rising rain', min: 0, max: 2.5, step: 0.01, def: 1, fmt: pct, menu: 'Water' },
      spray: { label: 'Spray', min: 0, max: 3, step: 0.01, def: 1, fmt: pct, menu: 'Water' },
      lake: { label: 'Lake reflection', bool: true, def: true, menu: 'Water' },

      ledges: { label: 'Ledges', options: { cycle: 'Ledges come and go', beat: 'Ledges flip on the beat', bar: 'Ledges reshuffle every bar', solid: 'Ledges stay put' }, def: 'cycle', menu: 'Temple' },
      speed: { label: 'Speed', min: 0.1, max: 2.5, step: 0.01, def: 1, fmt: v => (+v).toFixed(2) + '×', menu: 'Temple' },
      hands: { label: 'Ghost cursors are hands', bool: true, def: true, menu: 'Temple' },
      knocks: { label: 'Sōzu knocks jolt windows', bool: true, def: true, menu: 'Temple' },
      garden: { label: 'Garden sounds', min: 0, max: 1, step: 0.01, def: 0, fmt: pct, menu: 'Temple' },

      pal: { label: 'Palette', options: PAL_NAMES, def: 'night', menu: 'Colour' },
      palAuto: { label: 'Change palette', options: { 0: 'Hold the palette', 4: 'New palette every 4 bars', 8: 'Every 8 bars', 16: 'Every 16 bars' }, def: '0', menu: 'Colour' },

      framing: { label: 'Framing', options: { wide: 'The whole front (wide)', temple: 'The temple', crown: 'The crown', machines: 'The machines', left: 'Left wing', right: 'Right wing', pan: 'Slow pan', cut: 'Cut on the bar' }, def: 'wide', menu: 'View' },
      cutBars: { label: 'Cut every', options: { 1: 'Cut every bar', 2: 'Cut every 2 bars', 4: 'Cut every 4 bars' }, def: '2', menu: 'View' },
      zoom: { label: 'Zoom', min: 1, max: 3, step: 0.01, def: 1, fmt: v => (+v).toFixed(2) + '×', menu: 'View' },
      fit: { label: 'Fit to screen', min: 0, max: 1, step: 0.01, def: 0.5, fmt: pct, menu: 'View' },
    },

    acts: {
      spin: { label: 'Spin the diamonds', short: 'Spin', key: 'F8', run(s = 1) { queue('spin', .6 + .6 * s); } },
      splash: { label: 'Splash', short: 'Splash', key: 'F9', run(s = 1) { queue('splash', .6 + .6 * s); } },
      tip: { label: 'Tip the machines', short: 'Tip', key: 'F10', run(s = 1) { queue('tip', .6 + .5 * s); } },
      neon: { label: 'Neon flash', short: 'Neon', run(s = 1) { act.neon = Math.max(act.neon, 1.5 + s); } },
      flare: { label: 'Flare the gems', short: 'Flare', run(s = 1) { act.flare = Math.max(act.flare, .6 + .4 * s); } },
      rainup: { label: 'Rain burst', short: 'Rain', run(s = 1) { act.rain = Math.max(act.rain, 1 + s); } },
      flood: { label: 'Flood the springs', short: 'Flood', run() { act.flood = 1; }, off() { act.flood = 0; } },
      drop: { label: 'Drop: hold to choke the springs, let go to flood', short: 'Drop', run() { act.choke = true; }, off() {
        if (!act.choke) return;
        act.choke = false; act.release = 1; act.flare = 1; act.neon = 2.5;
        queue('spin', 1.3); queue('splash', 1.2);
        SHOWS.env.flash(.35); SHOWS.env.shake(.4);
      } },
      vanish: { label: 'Dissolve the ledges', short: 'Dissolve', run() { act.vanish = true; }, off() { act.vanish = false; } },
      freeze: { label: 'Freeze the water', short: 'Freeze', run() { act.freeze = true; }, off() { act.freeze = false; } },
      geyser: { label: 'Geyser: columns of spray out of the lake', short: 'Geyser', run(s = 1) { queue('geyser', .6 + .4 * s); act.flare = Math.max(act.flare, .7); act.punch = Math.max(act.punch, .05 * s); } },
      hue: { label: 'Hue hit: a different palette for one bar', short: 'Hue', run() {
        const ks = Object.keys(PALS).filter(k => k !== pal.cur && k !== 'ghost');
        act.hue = ks[Math.floor(Math.random() * ks.length)]; act.hueUntil = now() + barMs(); act.palFade = .08;
      } },
      cut: { label: 'Cut to a close-up for one bar', short: 'Cut', run(s = 1) {
        const cur = view.over || (P().framing === 'cut' ? view.cut : P().framing), o = CUTS.filter(c => c !== cur && c !== 'wide');
        view.over = o[Math.floor(Math.random() * o.length)]; view.until = now() + barMs(); act.punch = Math.max(act.punch, .12 * s);
      } },
      pump: { label: 'Pump: hold to gate the springs to the kick', short: 'Pump', run(s = 1) { act.pump = .6 + .4 * s; }, off() { act.pump = 0; } },
      strobe: { label: 'Ledge strobe: hold to flip the ledges in a checker on the 8ths', short: 'Strobe', run() { act.strobe = true; act.strobePh = -1; }, off() { act.strobe = false; } },
      blackout: { label: 'Blackout: hold to put out the temple, only the water glows', short: 'Blackout', run() { act.dark = true; }, off() { act.dark = false; } },
    },

    pads: {
      A: ['spin', 'splash', 'tip', 'neon', 'flare', 'rainup', 'flood', 'drop'],
      B: ['vanish', 'freeze', 'geyser', 'hue', 'cut', 'pump', 'strobe', 'blackout'],
    },

    mods: {
      flow: ['Spring swell', 'bass', 0.6],
      spin: ['Diamond kick', 'kick', 0.5],
      neon: ['Neon pulses', 'hat', 0.8],
      flicker: ['Ledge flicker', 'snare', 0.35],
      flare: ['Gem flare', 'kick', 0.4],
      punch: ['Camera punch', 'kick', 0.15],
      shimmer: ['Lake shimmer', 'level', 0.6],
    },

    frame(dt, A, isLive) {
      liveNow = isLive;
      if (!isLive) { events.length = 0; return; }
      if (link.mode === 'none') connect();
      const p = P(), m = M();
      dt = Math.min(.1, dt);
      if (act.hue && now() > act.hueUntil) act.hue = null;
      const want = act.hue || (p.pal in PALS ? p.pal : 'night');   // a Hue hit overrides the saved palette for a bar
      if (want !== pal.cur) { pal.prev = pal.cur; pal.cur = want; pal.k = 0; }
      pal.k = Math.min(1, pal.k + dt / act.palFade);
      if (pal.k >= 1 && !act.hue) act.palFade = .6;
      if (view.over && now() > view.until) view.over = null;
      const bp = AE?.beatPos ?? now() / 500, env = (1 - (bp - Math.floor(bp))) ** 3;
      if (act.strobe) { const ph = Math.floor(bp * 2) & 1; if (ph !== act.strobePh) { act.strobePh = ph; act.flare = Math.max(act.flare, .45); } }
      act.darkK = clamp(act.darkK + (act.dark ? dt : -dt) / .08, 0, 1);
      act.neon = Math.max(0, act.neon - dt * 2.5); act.rain = Math.max(0, act.rain - dt * 1.2); act.flare = Math.max(0, act.flare - dt * 2); act.punch = Math.max(0, act.punch - dt * 1.5);
      act.release = Math.max(0, act.release - dt / Math.max(.5, (A?.beatLen?.() || .5) * 4));
      view.punch = m.punch * .1 + act.punch;
      if (hand.on && !hand.down && now() - hand.seen > 1500) hand.on = false;   // the mouse went still somewhere else
      if (+p.garden > 0 || SOUND.ctx) soundUpdate();
      if (!act.freeze) acc += dt * p.speed;
      // a tick goes out when the last frame is back (a lost one is given up on after 2 s)
      if (link.busy && now() - link.sentAt > 2000) link.busy = false;
      if (link.busy) return;
      // Pump gates the springs to the kick: near-dry between beats, so the water falls in packets
      const flood = act.choke ? 0 : (1 + act.flood * 1.6 + act.release * 2.2) * (act.pump ? 1 - act.pump + act.pump * (.04 + 2.4 * env) : 1);
      const K = {
        flow: p.flow * (1 + m.flow * .8) * flood,
        neon: p.neon * (1 + m.neon) + act.neon + act.darkK * 1.5,
        rain: p.rain + act.rain,
        spray: p.spray * (1 + act.release),
        flare: clamp(m.flare * .9 + act.flare, 0, 1),
        flicker: clamp(m.flicker, 0, 1),
        shimmer: 1 + m.shimmer * 3,
        lake: !!p.lake, spin: m.spin, vanish: act.vanish, ledges: p.ledges, strobe: act.strobe ? act.strobePh : -1, dark: act.darkK,
        pal: pal.cur, palPrev: pal.prev, palK: pal.k,
      };
      const msg = { type: 'tick', dt: Math.min(.1, acc), K, hand: { on: hand.on, x: hand.x, y: hand.y }, ghosts: ghostHands(), events: events.splice(0) };
      acc = 0; link.busy = true; link.sentAt = now(); link.ghosts = msg.ghosts.length;
      try { link.send(msg); } catch (e) { console.error('mandala:', e); link.busy = false; }
    },

    init(st, w, h, g) { if (g?.canvas) hookCanvas(g.canvas); },
    draw(st, g, w, h) {
      if (!link.frame) return placeholder(g, w, h);
      const p = P(), v = frameView(w, h, view.over || p.framing, p.fit, p.zoom);
      blit(g, w, h, v);
      const cv = g.canvas;
      if (cv) { hookCanvas(cv); const rec = cv._mandala || (cv._mandala = { cv }); rec.v = v; rec.t = now(); live.add(rec); }
    },

    wall: {
      name: 'Fountain',
      draw(g, w, h) {
        if (!link.frame) return placeholder(g, w, h);
        blit(g, w, h, frameView(w, h, 'wide', 1, 1));
      },
    },
  });
  def._debug = { link, hand, act, view, events };

  // the other shows: lightning spins everything and splashes; a power surge floods the springs
  SHOWS.on('strike', a => { const s = typeof a === 'number' ? a : (a && a.s) ?? 1; queue('spin', .8 * s); queue('splash', .7 * s); act.flare = 1; });
  SHOWS.on('surge', () => { if (!liveNow) return; act.release = Math.max(act.release, .7); act.neon = 2; });
})();
