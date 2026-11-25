// XP VJ — Storm: a port of "lightning-static" (1-bit lightning for a 9:16 reel) as a show.
//
// Everything is strictly two-colour pixels. The sky is TV static rerolled every few frames; little cumulonimbus
// clouds are nothing but denser, mottled static; bolts are random walks / recursive forks / midpoint zig-zags that
// drop out of a cloud, get revealed by a descending front and then fade the way the piece fades them: each pixel
// stores when it was struck, and it stays lit while its linear brightness (to the 0.55) beats a fixed per-pixel
// dissolve threshold, so a dying channel thins out evenly into the static instead of vanishing. A one-pixel
// black clearance (halo) is punched around whatever survives. The ground is an 8×8 Bayer dither with hollow glints,
// impacts flip the whole frame's polarity in short runs, and strikes set off stuttering sheet flashes in the cloud.
//
// Three faces share the renderer: the window (any aspect, own low-res buffer scaled up nearest-neighbour),
// the wallpaper (320×180 doubled), and a stage overlay that throws a big outlined bolt onto one of the windows.
(() => {
  if (!window.SHOWS) return;
  const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
  const R = Math.random, U = (a, b) => a + (b - a) * R();
  let spare = null;
  const gauss = () => {
    if (spare !== null) { const s = spare; spare = null; return s; }
    let u = 0; while (u === 0) u = R();
    const m = Math.sqrt(-2 * Math.log(u)), a = 6.283185307 * R();
    spare = m * Math.sin(a); return m * Math.cos(a);
  };
  const now = () => performance.now();

  // ---------------------------------------------------------------- colours --
  const SCHEMES = {
    mono: ['White on black', '#ffffff', '#000000'],
    paper: ['Black on white', '#000000', '#ffffff'],
    xp: ['XP blue', '#ffffff', '#0b3aa8'],
    green: ['Phosphor green', '#4dff6a', '#021806'],
    amber: ['Amber', '#ffb627', '#1c0e00'],
    lcd: ['Pocket LCD', '#1f2e12', '#a9bd72'],
    red: ['Red alert', '#ff3b30', '#1e0000'],
  };
  const abgr = hex => { const n = parseInt(hex.slice(1), 16); return ((255 << 24) | ((n & 255) << 16) | (n & 0xff00) | (n >> 16)) >>> 0; };
  const COL = {}; for (const k in SCHEMES) COL[k] = [abgr(SCHEMES[k][1]), abgr(SCHEMES[k][2])];
  const SKEYS = Object.keys(SCHEMES);
  // X: what the pad acts change while they run. Kept apart from def.P (the user's saved settings) so a hold can just let go.
  const X = { stut: false, dark: false, freeze: false, pal: false, palBase: 0, woUntil: 0, seq: [] };
  let AE = null;   // the audio engine, picked up in tick()
  const beatLen = () => { try { return (AE && AE.beatLen && AE.beatLen()) || 0.5; } catch (e) { return 0.5; } };
  const beatPos = () => (AE && AE.beatPos != null ? AE.beatPos : now() / 1000 / beatLen());
  // palette hold steps through the schemes on 8th notes, starting from the one after the user's
  const schemeOf = P => (X.pal ? SKEYS[(X.palBase + Math.floor(beatPos() * 2)) % SKEYS.length] : P.scheme);
  const colours = (P, flip) => { const c = COL[schemeOf(P)] || COL.mono; return (!!P.inv !== !!flip) ? [c[1], c[0]] : c; };

  // ------------------------------------------------------------------ discs --
  // Stamp shapes by half-pixel radius: 0 dot, 1 plus, 1.5 3×3, 2 the python r=2 disc, ...
  const DISC = [];
  for (let k = 0; k <= 8; k++) {
    const r = k / 2, ri = Math.ceil(r), out = [];
    for (let dy = -ri; dy <= ri; dy++) for (let dx = -ri; dx <= ri; dx++) if (dx * dx + dy * dy <= r * r + 0.25) out.push(dx, dy);
    DISC.push(Int8Array.from(out.length ? out : [0, 0]));
  }
  const discOf = r => DISC[clamp(Math.round(r * 2), 0, 8)];

  // ------------------------------------------------------------ the pen ------
  // Bolt generators rasterize into the scene's scratch list (deduplicated per strike with a generation mark),
  // counting pixels per row so the strike can be stored row-sorted and revealed by a descending front.
  let PW = 0, PH = 0, PMark = null, PGen = 0, PTmp = null, PCnt = 0, PRow = null;
  let PX0 = 1e9, PX1 = -1e9;
  function stamp(x, y, r) {
    const d = discOf(r);
    for (let k = 0; k < d.length; k += 2) {
      const xx = x + d[k], yy = y + d[k + 1];
      if (xx < 0 || yy < 0 || xx >= PW || yy >= PH) continue;
      const i = yy * PW + xx;
      if (PMark[i] !== PGen) { PMark[i] = PGen; PTmp[PCnt++] = i; PRow[yy]++; if (xx < PX0) PX0 = xx; if (xx > PX1) PX1 = xx; }
    }
  }
  function line(x0, y0, x1, y1, r) {
    x0 |= 0; y0 |= 0; x1 |= 0; y1 |= 0;
    const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx + dy, guard = 4096;
    for (;;) {
      stamp(x0, y0, r);
      if ((x0 === x1 && y0 === y1) || !guard--) return;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
  }
  function path(pts, r) { for (let i = 0; i + 3 < pts.length; i += 2) line(pts[i], pts[i + 1], pts[i + 2], pts[i + 3], r); }

  // ------------------------------------------------------------ generators ---
  // Ported from lightning.py. s scales the step lengths / lateral jitter to the scene (the piece was tuned at
  // 360×640); br is the branching knob; tx (optional) steers the trunk onto a target x at the ground line.
  function boltWalk(x0, y0, gy, r0, s, br, tx) {
    const W = PW;
    const walkers = [[x0, y0, U(-0.6, 0.6) * s, r0, gy, 0]];
    let n = 0;
    while (walkers.length && n++ < 400) {
      let [x, y, vx, r, life, gen] = walkers.pop();
      const pts = [x, y], ys = y;
      while (y < life) {
        vx = clamp(vx * 0.82 + gauss() * 1.5 * s, -4 * s, 4 * s);
        if (tx != null && gen === 0) {
          const rem = Math.max(1, (life - y) / (3.5 * s)), k = clamp((y - ys) / Math.max(1, life - ys)) ** 2;
          vx += ((tx - x) / rem - vx) * (0.04 + 0.7 * k);
        }
        x = clamp(x + vx, 1, W - 2); y += U(2, 5) * s;
        if (tx != null && gen === 0 && y >= life) { x = tx; y = life; }
        pts.push(x, y);
        const p = (gen === 0 ? 0.09 : 0.035) * br;
        if (gen < 3 && R() < p) {
          const side = R() < 0.5 ? 1 : -1;
          walkers.push([x, y, vx + side * U(1.5, 3.5) * s, Math.max(0, r - 1), Math.min(gy, y + U(0.15, 0.5) * (gy - y)), gen + 1]);
        }
      }
      path(pts, r);
    }
  }
  function boltTree(x0, y0, gy, r0, s, br) {
    const W = PW, maxGen = Math.round(1 + 4 * br);
    let limbs = 0;
    const grow = (x, y, vx, r, gen, trunk) => {
      if (++limbs > 260) return;
      const pts = [x, y], target = Math.min(gy, y + U(0.12, 0.3) * (gy - y) + 8 * s);
      while (y < target) {
        vx = vx * 0.9 + gauss() * 1.1 * s;
        x = clamp(x + vx, 1, W - 2); y += U(2, 4) * s;
        pts.push(x, y);
      }
      path(pts, r);
      if (y >= gy - 1) return;
      if (gen >= maxGen && !trunk) return;
      const n = R() < 0.78 ? 2 : 3;
      for (let i = 0; i < n; i++) {
        const side = (i - (n - 1) / 2) || (R() < 0.5 ? -1 : 1), keep = trunk && i === 0;
        grow(x, y, vx + side * U(1.2, 3.0) * s, keep ? r : Math.max(0, r - 1), gen + 1, keep);
      }
    };
    grow(x0, y0, U(-0.5, 0.5) * s, r0, 0, true);
  }
  function boltMidpoint(x0, y0, gy, r0, s, br) {
    const W = PW, ls = W / 360;
    const displace = (ax, ay, bx, by, amp, depth, out) => {
      if (depth === 0) { out.push(bx, by); return; }
      const mx = clamp((ax + bx) / 2 + gauss() * amp, 1, W - 2), my = (ay + by) / 2;
      displace(ax, ay, mx, my, amp * 0.55, depth - 1, out);
      displace(mx, my, bx, by, amp * 0.55, depth - 1, out);
    };
    const channel = (ax, ay, bx, by, amp, r, gen) => {
      const pts = [ax, ay];
      displace(ax, ay, bx, by, amp, 6, pts);
      path(pts, r);
      if (gen >= 2) return;
      const nb = Math.round((2 + Math.floor(R() * 3)) * br);
      const np = pts.length / 2;
      for (let k = 0; k < nb; k++) {
        const i = Math.floor(U(np / 6, np - 2)), px = pts[i * 2], py = pts[i * 2 + 1];
        const drop = U(0.25, 0.6) * (gy - py);
        channel(px, py, clamp(px + gauss() * Math.min(60 * ls, drop * 0.45), 1, W - 2), py + drop, amp * 0.45 + drop * 0.04, Math.max(0, r - 1), gen + 1);
      }
    };
    channel(x0, y0, U(W * 0.05, W * 0.95) * 0.5 + x0 * 0.5, gy, W * 0.16 * (1 - y0 / Math.max(1, gy)) * Math.min(1, 1.6 * gy / W), r0, 0);
  }
  // If a bolt stopped short, walk its lowest tip down to the ground line.
  function ensureGround(gy, s) {
    for (let y = Math.min(gy, PH) - 1; y >= 0; y--) {
      if (!PRow[y]) continue;
      if (y >= gy - 3) return;
      let x = 0; for (let k = PCnt - 1; k >= 0; k--) if (((PTmp[k] / PW) | 0) === y) { x = PTmp[k] % PW; break; }
      const pts = [x, y]; let vx = U(-1, 1) * s, yy = y;
      while (yy < gy) {
        vx = clamp(vx * 0.85 + gauss() * 1.4 * s, -4 * s, 4 * s);
        x = clamp(x + vx, 1, PW - 2); yy = Math.min(gy, yy + U(2, 4.5) * s);
        pts.push(x, yy);
      }
      path(pts, 1);
      return;
    }
  }
  // Where the bolt enters the soil, lateral root tracery that crawls outward (it barely sinks).
  function addRoots(gy, s, sink = 1) {
    const xs = [];
    for (let k = 0; k < PCnt; k++) { const y = (PTmp[k] / PW) | 0; if (y === gy - 1 || y === gy) xs.push(PTmp[k] % PW); }
    if (!xs.length) return;
    xs.sort((a, b) => a - b);
    const entries = []; for (const x of xs) if (!entries.length || x - entries[entries.length - 1] > 6) entries.push(x);
    const walkers = [];
    for (const ex of entries.slice(0, 3)) for (let j = 1 + Math.floor(R() * 3); j > 0; j--) walkers.push([ex, gy, (R() < 0.5 ? 1 : -1) * U(2, 5) * s, 1, Math.floor(U(30, 85)), 0]);
    let n = 0;
    while (walkers.length && n++ < 60) {
      let [x, y, vx, r, budget, gen] = walkers.pop();
      const pts = [x, y];
      for (let k = 0; k < budget; k++) {
        if (y >= PH - 1 || x < 1 || x > PW - 2) break;
        vx = clamp(vx * 0.94 + gauss() * 0.9 * s, -5 * s, 5 * s);
        x = clamp(x + vx, 1, PW - 2); y += U(0.15, 0.9) * s * sink;
        pts.push(x, y);
        if (gen < 3 && R() < 0.045) walkers.push([x, y, -vx * U(0.4, 0.9) + gauss() * 1.5 * s, 0, Math.floor(budget * U(0.3, 0.6)), gen + 1]);
      }
      path(pts, r);
    }
  }
  // Pen → a strike: row-sorted pixel indices (CSR) plus a descending front.
  function penBegin(o) {
    PW = o.W; PH = o.H; PMark = o.mark; PTmp = o.tmp; PRow = o.rowCnt; PCnt = 0; PX0 = 1e9; PX1 = -1e9;
    PGen = o.gen = (o.gen + 1) >>> 0 || 1;
    PRow.fill(0);
  }
  function penEnd(o) {
    const H = o.H, rs = new Int32Array(H + 1), px = new Int32Array(PCnt), cur = o.cur;
    let acc = 0; for (let y = 0; y < H; y++) { rs[y] = acc; cur[y] = acc; acc += PRow[y]; } rs[H] = acc;
    for (let k = 0; k < PCnt; k++) { const i = PTmp[k]; px[cur[(i / PW) | 0]++] = i; }
    return { px, rs, x0: PX0, x1: PX1 };
  }

  // ------------------------------------------------------------- noise -------
  const hash3 = (x, y, z) => {
    let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177);
    h = Math.imul(h ^ (h >>> 13), 1103515245); h ^= h >>> 16;
    return (h & 0xffff) / 65535;
  };
  const sm = t => t * t * (3 - 2 * t);
  // A frame's worth of 3-D value noise flattened to 2-D: time is one number per frame, so blend the two time
  // slices once per lattice point, then each sample is a bilinear lookup.
  function plane(o, x0, y0, z) {
    const zi = Math.floor(z), fz = sm(z - zi), L = o.L, cols = o.cols, rows = o.rows;
    o.x0 = x0; o.y0 = y0;
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const a = hash3(x0 + c, y0 + r, zi);
      L[r * cols + c] = a + (hash3(x0 + c, y0 + r, zi + 1) - a) * fz;
    }
  }
  function psample(o, x, y) {
    const xi = Math.floor(x), yi = Math.floor(y), fx = sm(x - xi), fy = sm(y - yi);
    const c = xi - o.x0, r = yi - o.y0, L = o.L, cols = o.cols;
    if (c < 0 || r < 0 || c + 1 >= cols || r + 1 >= o.rows) return 0.5;
    const j = r * cols + c, a = L[j] + (L[j + 1] - L[j]) * fx, b = L[j + cols] + (L[j + cols + 1] - L[j + cols]) * fx;
    return a + (b - a) * fy;
  }
  const mkPlane = (cols, rows) => ({ cols, rows, x0: 0, y0: 0, L: new Float32Array(cols * rows) });

  // ------------------------------------------------------------- bayer -------
  const BAYER = (() => {
    let m = [[0]];
    while (m.length < 8) {
      const k = m.length, o = [];
      for (let y = 0; y < 2 * k; y++) { o.push([]); for (let x = 0; x < 2 * k; x++) { const v = m[y % k][x % k] * 4; o[y].push(v + [[0, 2], [3, 1]][(y / k) | 0][(x / k) | 0]); } }
      m = o;
    }
    return m.map(r => r.map(v => v / 64));
  })();
  const STAMPS = [[-1, 0, 1, 0, 0, -1, 0, 1], [-1, -1, -1, 1, 1, -1, 1, 1], [-2, 0, 2, 0, 0, -2, 0, 2], [-1, 0, 1, 0, 0, -2, 0, 2]];

  // ------------------------------------------------------------- global clock --
  // Hits are read off the envelopes once per frame (a jump = a new hit); scenes compare counters.
  const G = { last: 0, kick: 0, kickS: 0, snare: 0, hat: 0, pk: 0, ps: 0, ph: 0, rolling: false, wo: 0, woOn: false, t: 0 };
  const live = new Set();          // window states drawn recently
  let wallSc = null, wallSeen = -1e9;
  let def = null;
  // sequenced acts: f runs sec seconds from now (checked once per frame, so good to about a frame)
  const later = (sec, f) => X.seq.push({ at: now() + sec * 1000, f });
  function tick(A, dt) {
    const t = now();
    if (t - G.last < 4) return;
    G.last = t; G.t = t;
    if (A) AE = A;
    for (let i = X.seq.length - 1; i >= 0; i--) if (X.seq[i].at <= t) { const q = X.seq[i]; X.seq.splice(i, 1); try { q.f(); } catch (e) { console.error(e); } }
    const e = A && A.env ? A.env : { kick: 0, snare: 0, hat: 0 };
    if (e.kick > G.pk + 0.18) { G.kick++; G.kickS = e.kick; }
    if (e.snare > G.ps + 0.18) G.snare++;
    if (e.hat > G.ph + 0.15) G.hat++;
    G.pk = e.kick; G.ps = e.snare; G.ph = e.hat;
    dt = clamp(dt || 1 / 60, 0, 0.1);
    G.wo = G.woOn || t < X.woUntil ? Math.min(1, G.wo + dt * 6) : Math.max(0, G.wo - dt * 1.3);
    for (const st of live) if (t - st.seen > 1000) live.delete(st);
  }
  const scenes = () => { const out = []; for (const st of live) if (st.sc) out.push(st.sc); if (wallSc && now() - wallSeen < 1000) out.push(wallSc); return out; };

  // ------------------------------------------------------------- scene -------
  let sceneId = 1;
  function makeScene(W, H, wall) {
    const n = W * H, oc = document.createElement('canvas');
    oc.width = W; oc.height = H;
    const og = oc.getContext('2d'), img = og.createImageData(W, H);
    const sc = {
      id: sceneId++, W, H, n, wall, oc, og, img, buf: new Uint32Array(img.data.buffer),
      lumT: new Float32Array(n).fill(-1e9), disT: new Float32Array(n),
      mark: new Uint32Array(n), tmp: new Int32Array(n), rowCnt: new Int32Array(H + 1), cur: new Int32Array(H + 1), gen: 0,
      t: 0, bt: 0, strikes: [], queue: [], inv: [], pend: [], 
      gy: -1, gb: null, life: null, gyC: -1, cw: 0, ch: 0, S: null, D: null, Gl: null, A: null, glowMax: 0,
      clouds: [], ckey: '', kc: G.kick, sn: G.snare, nextAuto: U(0.6, 2), nextRoll: 0, sparkT: 0,
      rowThr: null, N1: null, N2: null, churn: R() * 50, drift: 0,
    };
    // the fixed dissolve field, pre-raised so "lum^0.55 > d" becomes "lum > disT"
    for (let i = 0; i < n; i++) sc.disT[i] = Math.pow(R(), 1 / 0.55);
    return sc;
  }
  const scaleOf = sc => clamp(sc.gy / 380, 0.4, 1.2);

  // ground band: Bayer dither getting denser toward the viewer, a crisp horizon line, glint lifetimes
  function layout(sc, P) {
    const gy = P.ground <= 0.001 ? sc.H : clamp(Math.round(sc.H * (1 - P.ground)), Math.round(sc.H * 0.35), sc.H - 2);
    if (gy !== sc.gy) {
      sc.gy = gy;
      const gh = sc.H - gy, W = sc.W;
      sc.gb = new Uint8Array(Math.max(1, gh * W)); sc.life = new Int8Array(Math.max(1, gh * W));
      for (let y = 0; y < gh; y++) {
        const dens = 0.10 + 0.42 * clamp(y / Math.max(1, gh - 1));
        for (let x = 0; x < W; x++) sc.gb[y * W + x] = y === 0 || BAYER[y & 7][x & 7] < dens ? 1 : 0;
      }
      sc.cw = ((sc.W - 1) >> 2) + 2; sc.ch = ((Math.max(1, gy) - 1) >> 2) + 2;
      const m = sc.cw * sc.ch;
      sc.S = new Float32Array(m); sc.D = new Float32Array(m); sc.Gl = new Float32Array(m); sc.A = new Float32Array(m);
      sc.rowThr = new Float64Array(sc.cw);
      sc.N1 = mkPlane(Math.ceil(sc.cw * 0.33) + 3, Math.ceil(sc.ch * 0.45) + 3);
      sc.N2 = mkPlane(Math.ceil(sc.cw * 0.9) + 3, Math.ceil(sc.ch * 0.9) + 3);
      sc.ckey = '';
    }
    const key = `${P.clouds}|${P.csize}|${gy}`;
    if (key !== sc.ckey) { sc.ckey = key; makeClouds(sc, P); }
  }

  // Cumulonimbus: a flat-based cluster of puffs, a tower, and a wide anvil leaning downwind.
  function makeClouds(sc, P) {
    const old = sc.clouds; sc.clouds = [];
    const W = sc.W, sky = sc.gy, aspect = W / Math.max(1, sky);
    let n = Math.round(P.clouds * clamp(aspect / 1.7, 0.45, 1.6));
    if (P.clouds > 0) n = Math.max(1, n);
    const x0 = sc.wall ? W * 0.2 : 0, span = W - x0;
    for (let i = 0; i < n; i++) {
      const Rr = clamp(sky * 0.14 * P.csize * U(0.75, 1.2), 3, W * 0.15);
      const c = { x: old[i] ? old[i].x : x0 + span * (i + 0.5) / n + U(-0.25, 0.25) * span / n, base: clamp(sky * U(0.32, 0.5), Rr * 2.4, sky * 0.62), R: Rr, puffs: [] };
      const bw = Rr * U(2.0, 3.0), lean = U(0.2, 0.9) * (R() < 0.5 ? -1 : 1);
      const add = (dx, dy, rx, ry) => c.puffs.push({ dx, dy, rx, ry, ph: U(0, 6.28), sp: U(0.25, 0.8) });
      const nb = 3 + Math.floor(R() * 2);
      for (let k = 0; k < nb; k++) add(-bw / 2 + bw * (k + 0.5) / nb + U(-0.2, 0.2) * Rr, -Rr * U(0.5, 0.7), Rr * U(0.75, 1.0), Rr * U(0.6, 0.8));
      const tw = 2 + Math.floor(R() * 2);
      for (let k = 0; k < tw; k++) {
        const dx = U(-0.3, 0.3) * Rr + lean * Rr * 0.3 * k, dy = -Rr * (1.15 + 0.7 * k);
        add(dx, dy, Rr * U(0.85, 1.05) * (1 - 0.08 * k), Rr * U(0.7, 0.85));
        if (R() < 0.6) add(dx + (R() < 0.5 ? -1 : 1) * Rr * U(0.6, 0.8), dy + Rr * U(0, 0.3), Rr * U(0.5, 0.7), Rr * U(0.45, 0.6));
      }
      const top = -Rr * (1.15 + 0.7 * (tw - 1)) - Rr * 0.6;
      add(lean * Rr * 0.5, top, Rr * U(2.1, 2.7), Rr * U(0.45, 0.55));
      add(lean * Rr * 1.8, top + Rr * 0.12, Rr * U(1.2, 1.7), Rr * U(0.3, 0.4));
      c.top = c.base + top - Rr * 0.4; c.bw = bw;
      sc.clouds.push(c);
    }
  }

  // ----- spawning -----
  function flashAt(sc, x, y, r, amp) {
    let t = sc.t;
    for (let k = 1 + Math.floor(R() * 3), j = 0; j < k; j++) { sc.pend.push({ at: t, x, y, r, amp: amp * 0.72 ** j }); t += U(2, 7) / 30; }
  }
  function strobe(sc, big, P, s = 1) {
    const amt = P.strobe * s * (sc.wall ? 0.5 : 1); if (amt <= 0.02) return;
    const runs = big ? [2 + Math.floor(R() * 2), 1, 1 + Math.floor(R() * 2), 1, 1, 1, 1].slice(0, amt > 0.66 ? 7 : amt > 0.33 ? 3 : 1) : [1];
    let on = true, t = sc.t;
    for (const r of runs) { if (on) sc.inv.push(t, t + r / 30); t += r / 30; on = !on; }
  }
  // fx (0..1, optional) puts the bolt at that fraction across the sky instead of under a random cloud
  function spawn(sc, P, s = 1, style, fx) {
    let falling = 0; for (const k of sc.strikes) if (k.front < sc.H) falling++;
    if (falling > 14) return;
    if (sc.strikes.length > 40) sc.strikes.shift();
    const W = sc.W, gy = sc.gy, sk = scaleOf(sc);
    let bx, by;
    const cs = sc.clouds;
    const lo = sc.wall ? 0.24 : 0.06;
    if (fx != null) {
      bx = W * (lo + (0.94 - lo) * clamp(fx));
      const c = cs.length ? cs.reduce((a, b) => (Math.abs(b.x - bx) < Math.abs(a.x - bx) ? b : a)) : null;
      by = c ? clamp(c.base - U(0, 0.4) * (c.base - Math.max(0, c.top)), 0, gy * 0.7) : U(0, gy * 0.12);
      flashAt(sc, bx, by, (c ? c.R : W * 0.06) * U(1.4, 2.2), 2.0);
    } else if (cs.length) {
      const vis = cs.filter(c => c.x > W * lo && c.x < W * 0.94);
      const c = (vis.length ? vis : cs)[Math.floor(R() * (vis.length || cs.length))];
      bx = clamp(c.x + U(-0.4, 0.4) * c.bw, W * lo, W * 0.94);
      by = clamp(c.base - U(0, 0.55) * (c.base - Math.max(0, c.top)), 0, gy * 0.7);
      flashAt(sc, bx, by, c.R * U(1.4, 2.4), 2.0);
    } else { bx = U(W * lo, W * 0.94); by = U(0, gy * 0.12); }
    const r0 = clamp(P.thick * (0.55 + 0.45 * s) * clamp(gy / 170, 0.45, 1.25), 0, 4);
    penBegin(sc);
    const st = style || (P.style === 'mix' ? ['walk', 'tree', 'midpoint', 'walk'][Math.floor(R() * 4)] : P.style);
    const ground = Math.min(gy, sc.H - 1);
    if (st === 'tree') boltTree(bx, by, ground, r0, sk, P.branch);
    else if (st === 'midpoint') boltMidpoint(bx, by, ground, r0, sk, P.branch);
    else boltWalk(bx, by, ground, r0, sk, P.branch);
    ensureGround(ground, sk);
    if (P.roots && gy < sc.H - 2) addRoots(gy, sk);
    const k = penEnd(sc);
    k.rev = 0; k.last = sc.t; k.front = by; k.speed = sc.H * 30 / U(4, 9) * (sc.H < 250 ? 0.7 : 1); k.hit = false; k.s = s;
    sc.strikes.push(k);
  }
  const spawnAll = (s, n = 1, spread = 0, style, fx) => {
    if (!def) return;
    for (const sc of scenes()) for (let i = 0; i < n; i++) {
      if (i === 0 && !spread) spawn(sc, def.P, s, style, fx); else sc.queue.push({ at: sc.t + (spread ? U(0, spread) : 0), s, style, fx });
    }
  };

  // ----- per-frame step -----
  function update(sc, P, M, dt) {
    sc.t += dt;
    if (!X.freeze) sc.bt += dt;   // the bolts' own clock: frozen, nothing fades (or gets dropped) until release
    const t = sc.t, bt = sc.bt;
    layout(sc, P);
    const busy = sc.wall ? 0.6 : 1;
    // music
    if (sc.kc !== G.kick) { sc.kc = G.kick; if (X.dark || R() < P.kick * (0.5 + 0.5 * G.kickS) * busy) spawn(sc, P, 0.7 + 0.3 * G.kickS); }
    if (sc.sn !== G.snare) { sc.sn = G.snare; if (sc.clouds.length && R() < P.sheet * 0.8) { const c = sc.clouds[Math.floor(R() * sc.clouds.length)]; flashAt(sc, c.x + U(-0.5, 0.5) * c.bw, (c.top + c.base) / 2, c.R * U(1.2, 2.2), U(0.9, 1.6)); } }
    // auto strikes: exponential gaps, with the odd quick double/triple tap
    if (P.rate > 0 && t >= sc.nextAuto) {
      spawn(sc, P, U(0.6, 1));
      const mean = 14 * Math.pow(0.7 / 14, P.rate) / busy;
      sc.nextAuto = t + (R() < 0.3 ? U(0.08, 0.22) : -Math.log(1 - R()) * mean + 0.35);
    } else if (P.rate <= 0) sc.nextAuto = t + 0.5;
    if (G.rolling && t >= sc.nextRoll) { spawn(sc, P, U(0.6, 1)); sc.nextRoll = t + U(0.07, 0.3); }
    for (let i = sc.queue.length - 1; i >= 0; i--) if (sc.queue[i].at <= t) { const q = sc.queue[i]; sc.queue.splice(i, 1); spawn(sc, P, q.s, q.style, q.fx); }
    // random sheet flashes in the cloud
    if (sc.clouds.length && R() < P.sheet * 1.1 * dt) { const c = sc.clouds[Math.floor(R() * sc.clouds.length)]; flashAt(sc, c.x + U(-0.5, 0.5) * c.bw, c.base - U(0.2, 0.7) * (c.base - c.top), c.R * U(1.1, 2), U(1, 1.8)); }
    // advance the fronts
    const gy = sc.gy, H = sc.H, lumT = sc.lumT;
    for (let k = sc.strikes.length - 1; k >= 0; k--) {
      const s = sc.strikes[k];
      if (s.front >= H) { if (bt - s.last > P.fade + 0.05) sc.strikes.splice(k, 1); continue; }   // fully revealed: kept until it has faded
      const y0 = Math.max(0, s.front | 0);
      s.front = Math.min(H, s.front + s.speed * dt);
      const y1 = Math.min(H, s.front | 0);
      if (y1 > y0) {
        const a = s.rs[y0], b = s.rs[y1], px = s.px;
        for (let j = a; j < b; j++) lumT[px[j]] = bt;
        s.rev = b; if (b > a) s.last = bt;
      }
      if (!s.hit && R() < (1 - Math.pow(0.88, dt * 30)) * P.strobe) strobe(sc, false, P);
      if (!s.hit && s.front >= gy) { s.hit = true; s.speed = Math.max(1, H - gy) * 30 / U(7, 16); strobe(sc, true, P, s.s); }
    }
    while (sc.inv.length && sc.inv[1] < t) sc.inv.splice(0, 2);
    // glints on the ground, at the piece's 30 fps
    sc.sparkT += dt;
    if (gy < H - 2 && sc.sparkT >= 1 / 30) {
      sc.sparkT %= 1 / 30;
      const life = sc.life, gb = sc.gb, W = sc.W, gh = H - gy;
      for (let i = 0; i < life.length; i++) { const v = life[i]; if (v > 0) life[i] = v - 1; else if (v < 0) life[i] = v + 1; }
      let cnt = P.glint * W * gh * 0.0012; cnt = Math.floor(cnt) + (R() < cnt % 1 ? 1 : 0);
      for (let c = 0; c < cnt; c++) {
        const yy = 1 + Math.floor(Math.sqrt(R()) * (gh - 1)), xx = Math.floor(R() * W), st = STAMPS[Math.floor(R() * 4)];
        const u = R(), sign = u < 0.2 ? 1 : u < 0.7 ? -1 : 0;
        for (let q = 0; q < 8; q += 2) {
          const y = yy + st[q + 1], x = (xx + st[q] + W) % W;
          if (y <= 0 || y >= gh) continue;
          const sg = sign || (R() < 0.5 ? 1 : -1), j = y * W + x;
          if ((gb[j] === 0) === (sg > 0)) life[j] = sg * (1 + Math.floor(R() * 3));
        }
      }
    }
    // clouds drift on the wind and wrap
    const W = sc.W, wind = (P.wind - 0.5) * 2;
    for (const c of sc.clouds) {
      c.x += wind * dt * W * 0.012 * (0.7 + c.R / (sc.gy * 0.12));
      const m = c.bw * 1.6;
      if (c.x > W + m) c.x = -m; else if (c.x < -m) c.x = W + m;
    }
  }

  // ----- density field (coarse grid, 4 px cells) -----
  function density(sc, P, M, dt) {
    const cw = sc.cw, ch = sc.ch, S = sc.S, D = sc.D, Gl = sc.Gl, Al = sc.A, gy = sc.gy, t = sc.t;
    S.fill(0);
    const swell = 1 + 0.35 * (M.swell || 0);
    for (const c of sc.clouds) {
      for (const p of c.puffs) {
        const boil = (1 + 0.09 * Math.sin(t * p.sp + p.ph)) * swell;
        const rx = p.rx * boil, ry = p.ry * boil, cx = c.x + p.dx, cy = c.base + p.dy * (0.92 + 0.08 * swell);
        const gx0 = Math.max(0, Math.floor((cx - rx) / 4)), gx1 = Math.min(cw - 1, Math.ceil((cx + rx) / 4));
        const gy0 = Math.max(0, Math.floor((cy - ry) / 4)), gy1 = Math.min(ch - 1, Math.ceil((cy + ry) / 4));
        const irx = 1 / rx, iry = 1 / ry;
        for (let yy = gy0; yy <= gy1; yy++) {
          const dy = (yy * 4 - cy) * iry, dy2 = dy * dy;
          if (dy2 >= 1) continue;
          const cut = clamp((c.base + 3 - yy * 4) / 6);
          if (cut <= 0) continue;
          const row = yy * cw;
          for (let xx = gx0; xx <= gx1; xx++) {
            const dx = (xx * 4 - cx) * irx, d2 = dx * dx + dy2;
            if (d2 < 1) S[row + xx] += (1 - d2) * cut;
          }
        }
      }
    }
    // glow: decays like the piece (×0.78 per 1/30 s); queued sheet-flash pulses bump in squashed gaussians
    if (sc.glowMax > 0.005) { const k = Math.exp(-dt * 7.45); let m = 0; for (let i = 0; i < Gl.length; i++) { const v = Gl[i] * k; Gl[i] = v; if (v > m) m = v; } sc.glowMax = m; }
    for (let i = sc.pend.length - 1; i >= 0; i--) {
      const p = sc.pend[i]; if (p.at > t) continue;
      sc.pend.splice(i, 1);
      const r = p.r / 4, sq = 2.1, ry = Math.max(1, r / sq), cx = p.x / 4, cy = p.y / 4, amp = p.amp * (0.6 + 0.6 * P.sheet + 0.2);
      const s2 = 2 * (r / 2.2) ** 2;
      for (let yy = Math.max(0, Math.floor(cy - ry)); yy <= Math.min(ch - 1, Math.ceil(cy + ry)); yy++) {
        const dy = (yy - cy) * sq;
        for (let xx = Math.max(0, Math.floor(cx - r)); xx <= Math.min(cw - 1, Math.ceil(cx + r)); xx++) {
          const dx = xx - cx, gv = amp * Math.exp(-(dx * dx + dy * dy) / s2), j = yy * cw + xx;
          if (gv > Gl[j]) Gl[j] = gv;
          if (gv > sc.glowMax) sc.glowMax = gv;
        }
      }
    }
    const stat = P.stat * (sc.wall ? 0.75 : 1) * (1 + 0.9 * (M.shimmer || 0));
    const cd = clamp(P.stat * 3.6 + 0.2, 0, 0.9);
    // churn and drift are integrated, so moving the knob or the modulation never makes the field jump
    sc.churn += dt * (0.18 + 0.6 * (M.churn || 0)) * (0.4 + P.wind * 0.6); sc.drift += dt * (P.wind - 0.5) * 0.4;
    const churn = sc.churn, drift = sc.drift;
    if (sc.clouds.length) { plane(sc.N1, Math.floor(-drift), 0, churn); plane(sc.N2, 17, Math.floor(-drift * 2), churn * 1.9 + 5); }
    const glowK = (M.glow || 0) * 0.3, wo = G.wo, hasGlow = sc.glowMax > 0.01;
    for (let yy = 0; yy < ch; yy++) {
      const base = stat * (0.68 + 0.32 * clamp(yy * 4 / (0.45 * gy)));
      const row = yy * cw;
      for (let xx = 0; xx < cw; xx++) {
        const j = row + xx, s = S[j];
        let d = base, a = 0;
        if (s > 0.03) {
          d = base * (1 - 0.55 * clamp(s * 2.5));
          const n1 = psample(sc.N1, xx * 0.33 - drift, yy * 0.45), n2 = psample(sc.N2, xx * 0.9 + 17, yy * 0.9 - drift * 2);
          a = clamp((s * (0.6 + 0.8 * n1) - 0.3) / 0.35); a = a * a * (3 - 2 * a);
          const gr = clamp(0.25 + 1.5 * (0.55 * n1 + 0.45 * n2), 0.05, 2);
          d = d + (cd * gr - d) * a + glowK * a;
        }
        Al[j] = a;
        if (hasGlow) { const gv = Gl[j]; if (gv > 0.01) d += Math.min(gv, 1) * (0.12 + 0.88 * a) * 0.7; }
        if (X.dark) d = hasGlow ? Math.min(Gl[j], 1) * (0.12 + 0.88 * a) * 0.7 : 0;   // no static, no cloud: only flashes and bolts
        if (wo > 0) d += (1 - d) * wo * (0.75 + 0.25 * a);
        D[j] = d > 1 ? 1 : d;
      }
    }
  }

  // ----- compose into the 1-bit buffer -----
  const T32 = 4294967296;
  function render(sc, P, M, dt) {
    density(sc, P, M, dt);
    const W = sc.W, H = sc.H, gy = sc.gy, buf = sc.buf, lumT = sc.lumT, disT = sc.disT;
    let flip = false; for (let k = 0; k < sc.inv.length; k += 2) if (sc.t >= sc.inv[k] && sc.t < sc.inv[k + 1]) flip = true;
    if (X.stut && (Math.floor(beatPos() * 4) & 1)) flip = !flip;   // 16th-note polarity gate
    const [INK, PAP] = colours(P, flip);
    // static: xorshift reseeded per static frame, so it rerolls at the static rate
    let s = (Math.imul(sc.id, 0x9e3779b1) ^ Math.imul(Math.floor(sc.t * P.sfps) + 1, 0x85ebca6b)) | 1;
    for (let k = 0; k < 3; k++) { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; }
    const D = sc.D, cw = sc.cw, rowThr = sc.rowThr, gb = sc.gb, life = sc.life;
    for (let y = 0; y < H; y++) {
      const o = y * W;
      if (y < gy) {
        const cy = y >> 2, fy = (y & 3) / 4, r0 = cy * cw, r1 = r0 + cw;
        for (let cx = 0; cx < cw; cx++) rowThr[cx] = (D[r0 + cx] + (D[r1 + cx] - D[r0 + cx]) * fy) * T32;
        for (let cx = 0, x = 0; x < W; cx++) {
          let a = rowThr[cx]; const d = (rowThr[cx + 1] - a) * 0.25, e = Math.min(W, x + 4);
          for (; x < e; x++) { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; buf[o + x] = (s >>> 0) < a ? INK : PAP; a += d; }
        }
      } else {
        const go = (y - gy) * W;
        for (let x = 0; x < W; x++) { const l = life[go + x]; buf[o + x] = (l > 0 || (l === 0 && gb[go + x] === 1)) ? INK : PAP; }
      }
    }
    // bolts: walk the revealed pixels of every strike still fading. A pixel is lit while its brightness (to the 0.55)
    // beats its fixed dissolve threshold; first the 3×3 black clearance around every lit pixel, then the lit pixels.
    if (sc.strikes.length) {
      const fade = Math.max(0.05, P.fade), fl = 1 - 0.75 * clamp(M.flicker || 0);
      const c0 = sc.bt - fade, c1 = fade * fl, lo = W + 1, hi = sc.n - W - 1;
      if (P.halo) for (const k of sc.strikes) {
        const px = k.px;
        for (let j = 0, e = k.rev; j < e; j++) {
          const i = px[j];
          if (lumT[i] > c0 + c1 * disT[i] && i >= lo && i < hi) {
            buf[i - W - 1] = PAP; buf[i - W] = PAP; buf[i - W + 1] = PAP; buf[i - 1] = PAP; buf[i + 1] = PAP; buf[i + W - 1] = PAP; buf[i + W] = PAP; buf[i + W + 1] = PAP;
          }
        }
      }
      for (const k of sc.strikes) {
        const px = k.px;
        for (let j = 0, e = k.rev; j < e; j++) { const i = px[j]; if (lumT[i] > c0 + c1 * disT[i]) buf[i] = INK; }
      }
    }
    sc.og.putImageData(sc.img, 0, 0);
  }

  // ------------------------------------------------------------- overlay -----
  // A big outlined bolt from the top of the stage onto a window. 640×360 = half the stage resolution.
  const OW = 640, OH = 360, NB8 = [-OW - 1, -OW, -OW + 1, -1, 1, OW - 1, OW, OW + 1];
  const ov = { sc: null, strikes: [], bx0: OW, by0: OH, bx1: -1, by1: -1, t: 0, lastStamp: -1e9, flick: [] };
  function ovScene() {
    if (ov.sc) return ov.sc;
    const n = OW * OH, c = document.createElement('canvas'); c.width = OW; c.height = OH;
    const g = c.getContext('2d'), img = g.createImageData(OW, OH);
    const sc = { W: OW, H: OH, n, img, buf: new Uint32Array(img.data.buffer), lumT: new Float32Array(n).fill(-1e9), disT: new Float32Array(n), dl: new Int32Array(n), dn: 0,
      mark: new Uint32Array(n), tmp: new Int32Array(n), rowCnt: new Int32Array(OH + 1), cur: new Int32Array(OH + 1), gen: 0 };
    for (let i = 0; i < n; i++) sc.disT[i] = Math.pow(R(), 1 / 0.55);
    return (ov.sc = sc);
  }
  function deskStrike(s = 1) {
    if (!def) return;
    if (ov.strikes.length > 8) ov.strikes.shift();
    const P = def.P, env = SHOWS.env, sc = ovScene();
    let tg = null;
    try {
      // any window can be hit, but ones further down the screen (a longer bolt) are likelier
      const ts = ((env.targets && env.targets()) || []).filter(w => w && w.w > 8 && w.h > 8);
      let sum = 0; for (const w of ts) sum += 120 + w.y;
      let r = R() * sum; for (const w of ts) { r -= 120 + w.y; if (r <= 0) { tg = w; break; } }
      if (!tg && ts.length) tg = ts[ts.length - 1];
    } catch (e) { tg = null; }
    const SW = env.SW || 1280, SH = env.SH || 720, kx = OW / SW, ky = OH / SH;
    let X, Y;
    if (tg) { X = clamp(tg.x + tg.w * U(0.15, 0.85), 4, SW - 4); Y = clamp(tg.y + 2, 30, SH - 4); }
    else { X = U(SW * 0.08, SW * 0.92); Y = env.DH || 690; }
    const tx = Math.round(X * kx), ty = Math.round(Y * ky);
    const sx = clamp(tx + U(-0.3, 0.3) * ty, 8, OW - 8);
    penBegin(sc);
    const sk = clamp(ty / 260, 0.45, 1.3), r0 = clamp(P.thick + 0.25 + 0.25 * s, 1, 4);
    boltWalk(sx, 0, ty, r0, sk, P.branch * 0.9, tx);
    addRoots(ty, sk * 0.8, 0.25);
    const k = penEnd(sc);
    k.rev = 0; k.last = ov.t; k.front = 0; k.speed = ty * U(4.5, 7); k.hit = false; k.s = s; k.tg = tg; k.X = X; k.Y = Y; k.ty = ty;
    ov.strikes.push(k);
  }
  function ovDraw(g, w, h, A, x) {
    tick(A, x && x.dt);
    if (!def || (!ov.strikes.length && ov.lastStamp < -1e8)) return false;   // idle: nothing to do
    const P = def.P, sc = ovScene(), dt = clamp((x && x.dt) || 1 / 60, 0, 0.1);
    ov.t += dt;
    const t = ov.t, lumT = sc.lumT;
    const fade = Math.max(0.05, P.fade * 0.85);
    for (let k = ov.strikes.length - 1; k >= 0; k--) {
      const s = ov.strikes[k];
      if (s.front >= OH) { if (t - s.last > fade + 0.05) ov.strikes.splice(k, 1); continue; }
      const y0 = Math.max(0, s.front | 0);
      s.front = Math.min(OH, s.front + s.speed * dt);
      const y1 = Math.min(OH, s.front | 0);
      if (y1 > y0) {
        const a = s.rs[y0], b = s.rs[y1], px = s.px;
        for (let j = a; j < b; j++) lumT[px[j]] = t;
        s.rev = b;
        if (b > a) {
          s.last = ov.lastStamp = t;
          ov.bx0 = Math.min(ov.bx0, s.x0 - 3); ov.bx1 = Math.max(ov.bx1, s.x1 + 3);
          ov.by0 = Math.min(ov.by0, y0 - 2); ov.by1 = Math.max(ov.by1, y1 + 2);
        }
      }
      if (!s.hit && s.front >= s.ty) {
        s.hit = true; s.speed = 60;
        const str = 0.6 + 0.4 * s.s;
        try { s.tg && s.tg.hit && s.tg.hit(str); } catch (e) { /* window gone */ }
        try { SHOWS.env.flash && SHOWS.env.flash(str); } catch (e) { /* host fx */ }
        SHOWS.emit('strike', { x: s.X, y: s.Y, s: str });
        // the return stroke flickers: a couple of re-strikes over the next quarter second
        if (P.strobe > 0.02) for (const d of [0.05, 0.12, 0.2]) if (R() < 0.4 + 0.6 * P.strobe) ov.flick.push(t + d, t + d + 1 / 30);
      }
    }
    while (ov.flick.length && ov.flick[1] < t) ov.flick.splice(0, 2);
    const buf = sc.buf, dl = sc.dl;
    for (let j = 0; j < sc.dn; j++) buf[dl[j]] = 0;   // wipe what the last frame drew
    sc.dn = 0;
    if (!ov.strikes.length) {
      g.clearRect(0, 0, w, h);
      ov.lastStamp = -1e9; ov.bx0 = OW; ov.by0 = OH; ov.bx1 = -1; ov.by1 = -1; ov.flick.length = 0;
      return false;
    }
    let dim = false; for (let k = 0; k < ov.flick.length; k += 2) if (t >= ov.flick[k] && t < ov.flick[k + 1]) dim = true;
    const x0 = clamp(ov.bx0, 0, OW - 1), x1 = clamp(ov.bx1, 0, OW - 1), y0 = clamp(ov.by0, 0, OH - 1), y1 = clamp(ov.by1, 0, OH - 1);
    if (x1 < x0 || y1 < y0) return true;
    // outline first (the opposite colour on all 8 neighbours of every lit pixel), then the lit pixels over it
    const [INK, PAP] = colours(P, false), disT = sc.disT;
    const fl = 1 - 0.75 * clamp(def.M.flicker || 0), c0 = t - fade, c1 = fade * fl, lo = OW + 1, hi = sc.n - OW - 1;
    let dn = 0;
    if (!dim) {
      for (const k of ov.strikes) {
        const px = k.px;
        for (let j = 0, e = k.rev; j < e; j++) {
          const i = px[j];
          if (i < lo || i >= hi || !(lumT[i] > c0 + c1 * disT[i])) continue;
          for (let q = 0; q < 8; q++) { const m = i + NB8[q]; if (buf[m] === 0) { buf[m] = PAP; dl[dn++] = m; } }
        }
      }
      for (const k of ov.strikes) {
        const px = k.px;
        for (let j = 0, e = k.rev; j < e; j++) {
          const i = px[j];
          if (i < lo || i >= hi || !(lumT[i] > c0 + c1 * disT[i])) continue;
          if (buf[i] === 0) dl[dn++] = i;
          buf[i] = INK;
        }
      }
    }
    sc.dn = dn;
    if (w !== OW || h !== OH) {   // host gave another size: go through a scratch canvas
      if (!ov.tc) { ov.tc = document.createElement('canvas'); ov.tc.width = OW; ov.tc.height = OH; ov.tg = ov.tc.getContext('2d'); }
      ov.tg.putImageData(sc.img, 0, 0, x0, y0, x1 - x0 + 1, y1 - y0 + 1);
      g.clearRect(0, 0, w, h); g.imageSmoothingEnabled = false; g.drawImage(ov.tc, 0, 0, w, h);
    } else g.putImageData(sc.img, 0, 0, x0, y0, x1 - x0 + 1, y1 - y0 + 1);
    return true;
  }

  // ------------------------------------------------------------- the show ----
  const pct = v => Math.round(v * 100) + '%';
  def = SHOWS.register({
    key: 'storm',
    name: 'Storm',
    title: 'storm.scr - Screen Saver',
    icon: 'icon-warning',
    desc: '1-bit lightning in TV static: bolts drop out of evil little clouds and thin back into the noise',
    hires: true,

    params: {
      rate:   { label: 'Auto strikes', min: 0, max: 1, step: 0.01, def: 0.3, menu: 'Storm', fmt: v => (v <= 0 ? 'off' : '~' + (14 * Math.pow(0.05, v)).toFixed(1) + ' s') },
      kick:   { label: 'Strikes on kick', min: 0, max: 1, step: 0.01, def: 0.3, menu: 'Storm', fmt: pct },
      sheet:  { label: 'Cloud flashes', min: 0, max: 1, step: 0.01, def: 0.5, menu: 'Storm', fmt: pct },
      strobe: { label: 'Impact strobe', min: 0, max: 1, step: 0.01, def: 0.6, menu: 'Storm', fmt: v => (v <= 0.02 ? 'off' : pct(v)) },
      wind:   { label: 'Wind', min: 0, max: 1, step: 0.01, def: 0.62, menu: 'Storm', fmt: v => { const d = Math.round((v - 0.5) * 200); return d === 0 ? 'calm' : (d > 0 ? '→ ' : '← ') + Math.abs(d) + '%'; } },

      style:  { label: 'Bolt style', options: { mix: 'Mixed bolts', walk: 'Classic walk', tree: 'Forked tree', midpoint: 'Jagged zig-zag' }, def: 'mix', menu: 'Bolts' },
      branch: { label: 'Branching', min: 0, max: 2, step: 0.05, def: 1, menu: 'Bolts', fmt: v => '×' + v.toFixed(2) },
      thick:  { label: 'Thickness', min: 0, max: 3, step: 0.5, def: 1.5, menu: 'Bolts', fmt: v => (v * 2 + 1).toFixed(0) + ' px' },
      fade:   { label: 'Fade time', min: 0.2, max: 6, step: 0.1, def: 2.2, menu: 'Bolts', fmt: v => v.toFixed(1) + ' s' },
      halo:   { label: 'Black halo', bool: true, def: true, menu: 'Bolts' },
      roots:  { label: 'Ground roots', bool: true, def: true, menu: 'Bolts' },

      stat:   { label: 'Static', min: 0, max: 0.4, step: 0.005, def: 0.075, menu: 'Sky', fmt: v => (v * 100).toFixed(1) + '%' },
      sfps:   { label: 'Static speed', min: 4, max: 60, step: 1, def: 30, menu: 'Sky', fmt: v => v + ' fps' },
      clouds: { label: 'Clouds', min: 0, max: 8, step: 1, def: 3, menu: 'Sky', fmt: v => (v ? String(v) : 'none') },
      csize:  { label: 'Cloud size', min: 0.4, max: 2.2, step: 0.05, def: 1, menu: 'Sky', fmt: v => '×' + v.toFixed(2) },
      ground: { label: 'Ground', min: 0, max: 0.45, step: 0.01, def: 0.18, menu: 'Sky', fmt: v => (v <= 0.001 ? 'none' : pct(v)) },
      glint:  { label: 'Ground glints', min: 0, max: 1, step: 0.01, def: 0.3, menu: 'Sky', fmt: pct },

      scheme: { label: 'Colours', options: Object.fromEntries(Object.entries(SCHEMES).map(([k, v]) => [k, v[0]])), def: 'mono', menu: 'View' },
      inv:    { label: 'Inverted', bool: true, def: false, menu: 'View' },
      px:     { label: 'Pixel size', min: 1, max: 8, step: 1, def: 2, menu: 'View', fmt: v => v + ' px' },
    },

    acts: {
      strike: { label: 'Lightning strike', short: 'Strike', key: 'F1', run(s = 1) { spawnAll(s); } },
      big:    { label: 'Big strike', short: 'Big strike', run(s = 1) {
        if (!def) return;
        for (const sc of scenes()) { spawn(sc, def.P, 1, 'tree'); for (let i = 0; i < 2 + Math.round(3 * s); i++) sc.queue.push({ at: sc.t + U(0.02, 0.3), s: U(0.6, 1) }); strobe(sc, true, def.P, 1); }
      } },
      desk:   { label: 'Desktop strike', short: 'Desk strike', key: 'F2', run(s = 1) { deskStrike(s); } },
      flash:  { label: 'Sheet lightning', short: 'Sheet', run(s = 1) {
        for (const sc of scenes()) for (const c of sc.clouds) flashAt(sc, c.x, c.base - (c.base - c.top) * U(0.2, 0.6), c.R * U(2, 3) * (0.6 + 0.4 * s), 1.2 + s);
      } },
      invert: { label: 'Strobe invert', short: 'Strobe', run(s = 1) { if (def) for (const sc of scenes()) strobe(sc, true, { strobe: 1 }, Math.max(0.4, s)); } },
      roll:   { label: 'Rolling thunder', short: 'Rolling', run() { G.rolling = true; }, off() { G.rolling = false; } },
      white:  { label: 'Whiteout', short: 'Whiteout', run() { G.woOn = true; }, off() { G.woOn = false; } },
      // ---- pad acts: sequences are spaced in beats from the press (the player is the downbeat) ----
      sweep:  { label: 'Strike sweep', short: 'Sweep', run(s = 1) {   // 8 bolts marching across the sky on 16ths, alternating direction
        const bl = beatLen() / 4, n = 4 + Math.round(4 * s), dir = (X.swDir = !X.swDir);
        for (let i = 0; i < n; i++) later(i * bl, () => spawnAll(0.6 + 0.4 * s, 1, 0, 'walk', dir ? i / (n - 1) : 1 - i / (n - 1)));
      } },
      stutter: { label: 'Polarity stutter', short: 'Stutter', run() { X.stut = true; }, off() { X.stut = false; } },
      dark:   { label: 'Blackout (bolts only)', short: 'Blackout', run() { X.dark = true; }, off() { X.dark = false; } },
      freeze: { label: 'Freeze bolts', short: 'Freeze', run() { X.freeze = true; spawnAll(1); }, off() { X.freeze = false; } },
      palette: { label: 'Palette cycle', short: 'Palette', run() { X.palBase = SKEYS.indexOf(def.P.scheme) + 1; X.pal = true; }, off() { X.pal = false; } },
      build:  { label: 'Build-up (1 bar)', short: 'Build', run(s = 1) {   // 1, 2, 3, 5 bolts on the beats, then a whiteout hit on the next downbeat
        const bl = beatLen();
        [1, 2, 3, 5].forEach((n, i) => later(i * bl, () => spawnAll(0.5 + 0.15 * i, n, n > 1 ? bl * 0.4 : 0)));
        later(4 * bl, () => { X.woUntil = now() + bl * 500; spawnAll(1, 3, 0.1, 'tree'); if (def) for (const sc of scenes()) strobe(sc, true, { strobe: 1 }, Math.max(0.5, s)); });
      } },
      trident: { label: 'Trident', short: 'Trident', run(s = 1) {   // three jagged bolts at once, left / centre / right
        for (const fx of [0.12, 0.5, 0.88]) spawnAll(0.7 + 0.3 * s, 1, 0, 'midpoint', fx);
        if (def) for (const sc of scenes()) strobe(sc, true, { strobe: 1 }, 0.5);
      } },
      restrike: { label: 'Re-strike (16ths)', short: 'Re-strike', run(s = 1) {   // the newest bolt flares back to full on 16ths: a channel re-striking
        const bl = beatLen() / 4, n = 2 + Math.round(4 * s);
        for (let i = 0; i < n; i++) later(i * bl, () => {
          for (const sc of scenes()) {
            const k = sc.strikes[sc.strikes.length - 1];
            if (!k) { if (i === 0) spawn(sc, def.P, 1); continue; }
            for (let j = 0, px = k.px; j < k.rev; j++) sc.lumT[px[j]] = sc.bt;
            k.last = sc.bt; if (i % 2 === 0) sc.inv.push(sc.t, sc.t + 1 / 30);
          }
        });
      } },
      chase:  { label: 'Cloud chase', short: 'Chase', run(s = 1) {   // sheet flashes running across the cloud deck on 32nds, there and back (two beats)
        const bl = beatLen() / 4, n = 8;
        for (let i = 0; i < 2 * n - 1; i++) later(i * bl * 0.5, () => {
          const u = i < n ? i / (n - 1) : (2 * n - 2 - i) / (n - 1);
          for (const sc of scenes()) {
            const cs = sc.clouds, y = cs.length ? cs.reduce((m, c) => m + (c.base + c.top) / 2, 0) / cs.length : sc.gy * 0.25;
            flashAt(sc, sc.W * (0.06 + 0.88 * u), y, sc.W * 0.11, 1.2 + 0.8 * s);
          }
        });
      } },
    },

    // MIDI pads 1..8 in two banks
    pads: {
      A: ['strike', 'big', 'desk', 'flash', 'invert', 'roll', 'white', 'sweep'],
      B: ['build', 'trident', 'restrike', 'chase', 'stutter', 'dark', 'freeze', 'palette'],
    },

    mods: {
      shimmer: ['Static shimmer', 'hat', 0.6],
      swell:   ['Cloud swell', 'bass', 0.6],
      churn:   ['Cloud churn', 'mid', 0.5],
      glow:    ['Cloud glow', 'kick', 0.4],
      flicker: ['Bolt flicker', 'snare', 0.5],
    },

    init(st) { st.sc = null; st.px = 0; },
    frame(dt, A) { tick(A, dt); },
    draw(st, g, w, h, A, x) {
      const dt = clamp((x && x.dt) || 1 / 60, 0, 0.1);
      tick(A, dt);
      const P = def.P;
      // pixel size from the knob, but never more than ~100k buffer pixels (a non-integer size is fine: the window is scaled anyway)
      const px = Math.max(Math.round(P.px), Math.sqrt((w * h) / 100000));
      const W = Math.max(16, Math.ceil(w / px)), H = Math.max(12, Math.ceil(h / px));
      if (!st.sc || st.px !== px || st.sc.W !== W || st.sc.H !== H) { st.sc = makeScene(W, H, false); st.px = px; }
      st.seen = now(); live.add(st);
      update(st.sc, P, def.M, dt);
      render(st.sc, P, def.M, dt);
      g.imageSmoothingEnabled = false;
      g.drawImage(st.sc.oc, 0, 0, W * px, H * px);
    },
    wall: {
      name: 'Storm', pixel: true,
      draw(g, w, h, A, x) {
        const dt = clamp((x && x.dt) || 1 / 60, 0, 0.1);
        tick(A, dt);
        if (!wallSc) wallSc = makeScene(320, 180, true);
        wallSeen = now();
        update(wallSc, def.P, def.M, dt);
        render(wallSc, def.P, def.M, dt);
        g.imageSmoothingEnabled = false;
        g.drawImage(wallSc.oc, 0, 0, w, h);
      },
    },
    overlay: { w: OW, h: OH, draw: ovDraw },
  });
})();
