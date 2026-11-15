// XP Cursor Loop — choreography + deterministic renderer.
// All state is a pure function of t (seconds into the loop): render(t) can draw any frame in any order.
// Choreography is written against bars/16th-steps and snapped to detected transients (see REQUIREMENTS.md §4–5).
(() => {
const R = window.REEL, L = R.duration, FRAME = 1 / R.fps;
const W = 540, H = 960, CX = 270, CY = 450;
const A = n => `../assets/${n}.svg`;
const $ = id => document.getElementById(id);

// ---------- timing ----------
const bar = b => R.bars[b - 1];
const g = (b, s = 0) => b > R.bars.length ? L + s * bar(R.bars.length).len / 16 : bar(b).t + s * bar(b).len / 16;
const roles = r => (Array.isArray(r) ? r : [r]);
// Nearest detected event of `role` within ±0.6 of a 16th of grid slot (b, s); falls back to the grid.
function hit(b, s, role = ['kick', 'snare', 'hat'], thr = 0.6) {
  const t = g(b, s), tol = bar(b).len / 16 * 0.6;
  let best = null;
  for (const r of roles(role)) for (const e of R.events[r])
    if (e.s >= thr && Math.abs(e.t - t) < tol && (!best || Math.abs(e.t - t) < Math.abs(best.t - t))) best = e;
  return best ? best.t : t;
}
const evIn = (t0, t1, role, thr = 0) => roles(role)
  .flatMap(r => R.events[r].filter(e => e.t >= t0 && e.t < t1 && e.s >= thr).map(e => ({ ...e, r })))
  .sort((a, b) => a.t - b.t)
  .filter((e, i, arr) => i === 0 || e.t - arr[i - 1].t > 0.05); // merge near-simultaneous hits
const HATS = R.events.hat;

// ---------- easing / interpolation ----------
const E = {
  lin: u => u,
  io: u => (u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2),
  o: u => 1 - (1 - u) ** 3,
  o5: u => 1 - (1 - u) ** 5,
  i: u => u * u * u,
  back: u => { const c = 1.6; return 1 + (c + 1) * (u - 1) ** 3 + c * (u - 1) ** 2; },
};
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
function lerp(a, b, u) {
  if (typeof a === 'number') return a + (b - a) * u;
  if (typeof a === 'object') { const o = {}; for (const k in a) o[k] = lerp(a[k], b[k], u); return o; }
  return u < 1 ? a : b;
}
const add = (p, d) => ({ x: p.x + d.x, y: p.y + d.y });

// Keyframe track. to(): arrive at value v at time t, interpolating from the previous key. set(): jump at t.
class Track {
  constructor(v) { this.k = [{ t: -Infinity, v }]; }
  get last() { return this.k[this.k.length - 1]; }
  at(t) {
    const k = this.k; let i = k.length - 1;
    while (i > 0 && k[i].t > t) i--;
    const a = k[i], b = k[i + 1];
    if (!b || b.jump || b.t <= a.t || a.t === -Infinity) return a.v;
    return lerp(a.v, b.v, E[b.e](clamp((t - a.t) / (b.t - a.t))));
  }
  push(key) {
    if (key.t < this.last.t - 1e-6) throw new Error(`track out of order: ${key.t} < ${this.last.t}`);
    this.k.push(key); return this;
  }
  hold(t) { return t > this.last.t ? this.push({ t, v: this.at(t), e: 'lin' }) : this; }
  to(t, v, e = 'io') { return this.push({ t, v, e }); }
  set(t, v) { return this.push({ t, v, jump: true }); }
  move(t0, t1, v, e = 'io') { this.hold(t0); return this.to(Math.max(t1, t0 + 1e-3), v, e); }
  keyTime(t) { let i = this.k.length - 1; while (i > 0 && this.k[i].t > t) i--; return this.k[i].t; }
}

// Deterministic randomness.
let seed = 0x5eed;
const rnd = () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
const hash = n => { let x = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b); x ^= x >>> 13; x = Math.imul(x, 0xc2b2ae35); return ((x ^ (x >>> 16)) >>> 0) / 4294967296; };

// ---------- scene model ----------
const S = { cursors: [], wins: [], folders: [], menus: [], marqs: [], flashes: [], freeze: null };
const icons = {
  comp: { img: 'icon-computer', label: 'My Computer', y: 130, sel: new Track(0) },
  docs: { img: 'icon-folder', label: 'My Documents', y: 215, sel: new Track(0) },
  bin: { img: 'icon-recycle', label: 'Recycle Bin', y: 300, sel: new Track(0), full: new Track(0) },
};
const gray = new Track(0), dialogOp = new Track(0), restartHl = new Track(0);

// Cursors. Sprite sizes are SVG viewBox units; CS scales them to ~2.5× native in the 1080 output.
const CS = 1.25;
const SPR = {
  arrow: { w: 22, h: 30, hx: 1.5, hy: 1.5 }, busy: { w: 32, h: 30, hx: 1.5, hy: 1.5 },
  hourglass: { w: 24, h: 32, hx: 12, hy: 16 }, 'resize-nwse': { w: 24, h: 24, hx: 12, hy: 12 },
  move: { w: 24, h: 24, hx: 12, hy: 12 }, hand: { w: 28, h: 31, hx: 10, hy: 1.5 },
};
function mkCursor(p, born, sprite = 'arrow') {
  const c = { id: S.cursors.length, pos: new Track(p), spr: new Track(sprite), vis: new Track(born === -Infinity ? 1 : 0),
    pops: [born], die: [], clicks: [], presses: [], jitter: false };
  if (born !== -Infinity) c.vis.set(born, 1);
  S.cursors.push(c); return c;
}
const mv = (c, t0, t1, p, e = 'io') => c.pos.move(t0, t1, p, e);
const click = (c, t) => c.clicks.push(t);
const press = (c, t0, t1) => c.presses.push([t0, t1]);
const sprite = (c, t, s) => c.spr.set(t, s);
function split(c, t) {
  c.pos.hold(t);
  const n = mkCursor(c.pos.at(t), t, c.spr.at(t));
  n.pos.hold(t); n.jitter = c.jitter; return n;
}
function hide(c, t) { c.die.push(t); c.vis.set(t + 0.09, 0); }
function show(c, t, p) { c.vis.set(t, 1); c.pos.set(t, p); c.pops.push(t); }
function flip(c, t) { t = Math.max(t, c.spr.last.t + 1e-3); const s = c.spr.at(t); if (s === 'arrow' || s === 'move' || s === 'resize-nwse') sprite(c, t, 'busy'); else if (s === 'busy') sprite(c, t, 'hourglass'); }

// Windows.
const ITEMS = {
  comp: [['icon-drive', 'Local Disk (C:)'], ['icon-cd', 'CD Drive (D:)'], ['icon-folder', 'Shared Documents'], ['icon-network', 'My Network']],
  docs: [['icon-folder-pictures', 'My Pictures'], ['icon-folder-music', 'My Music'], ['icon-document', 'notes.txt'], ['icon-image', 'beach.jpg']],
  misc: [['icon-folder', 'New Folder'], ['icon-document', 'readme.txt'], ['icon-image', 'bliss.bmp'], ['icon-folder', 'New Folder (2)']],
};
const TITLES = [['My Pictures', 'icon-folder-pictures'], ['My Music', 'icon-folder-music'], ['Control Panel', 'icon-settings'], ['My Network Places', 'icon-network'],
  ['Search Results', 'icon-search'], ['New Folder', 'icon-folder-open'], ['Shared Documents', 'icon-folder'], ['Recycle Bin', 'icon-recycle']];
let zTop = 10;
function mkWin(title, icon, items, opts = {}) {
  const w = { id: S.wins.length, title, icon, items, rect: new Track(opts.rect || { x: 0, y: 0, w: 200, h: 150 }), op: new Track(0),
    z: new Track(zTop++), task: null, trail: !!opts.trail };
  S.wins.push(w); return w;
}
const shrink = (r, k) => ({ x: r.x + r.w * (1 - k) / 2, y: r.y + r.h * (1 - k) / 2, w: r.w * k, h: r.h * k });
const titlePt = (r, f = 0.5) => ({ x: r.x + r.w * f, y: r.y + 14 });
const cornerPt = r => ({ x: r.x + r.w - 2, y: r.y + r.h - 2 });
const minPt = r => ({ x: r.x + r.w - 62, y: r.y + 15 });
const TASK_X0 = 104, TASK_X1 = 392;
const taskRect = (i, n) => { const tw = (TASK_X1 - TASK_X0) / n; return { x: TASK_X0 + i * tw + 2, y: H - 27, w: Math.max(tw - 4, 20), h: 24 }; };
function openWin(w, t0, t1, from, to, e = 'o') {
  w.rect.set(t0, from).to(t1, to, e);
  w.op.set(t0, 0.35).to(t1, 1, 'o');
  w.z.set(t0, zTop++);
  w.task = [t0, Infinity];
}
function popWin(w, t, r, d = 0.16) { openWin(w, t, t + d, shrink(r, 0.25), r, 'back'); }
function minimize(w, t0, t1, to) { w.rect.move(t0, t1, to, 'i'); w.op.move(t0, t1, 0, 'i'); }

// Folders on the desktop. `p` is the icon's centre.
let folderN = 0;
function mkFolder(t, p, label) {
  const f = { id: S.folders.length, pos: new Track(p), vis: new Track(0).set(t, 1), born: t, sc: new Track(1), op: new Track(1),
    label: label || (folderN++ ? `New Folder (${folderN})` : 'New Folder') };
  S.folders.push(f); return f;
}

// ---------- layout ----------
function measure() {
  const r = el => { const b = el.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; };
  for (const k in icons) icons[k].c = r(icons[k].el.querySelector('img'));
  return r($('restart').querySelector('img'));
}

// ---------- choreography ----------
function choreograph(P0) {
  const IC = k => icons[k].c, iconRect = k => ({ x: IC(k).x - 24, y: IC(k).y - 24, w: 48, h: 48 });

  // BAR 1 — one cursor drifts over to My Computer and double-clicks it.
  const C0 = mkCursor(P0, -Infinity);
  const h12 = hit(1, 2, 'hat');
  mv(C0, g(1, 0), h12, add(P0, { x: -16, y: -12 }), 'o');
  mv(C0, h12, hit(1, 6, 'snare'), add(IC('comp'), { x: 4, y: 2 }), 'io');
  const k1a = hit(1, 10, 'snare'), k1b = hit(1, 12, ['kick', 'snare']);
  mv(C0, hit(1, 6, 'snare'), k1a, add(IC('comp'), { x: 2, y: 4 }), 'io');
  click(C0, k1a); click(C0, k1b);
  icons.comp.sel.set(k1a, 1);

  // BAR 2 — window zooms open on the downbeat; the cursor splits; the clone opens My Documents.
  const A1 = { x: 120, y: 190, w: 270, h: 190 }, A2 = { x: 160, y: 470, w: 270, h: 190 };
  const W1 = mkWin('My Computer', 'icon-computer', ITEMS.comp), W2 = mkWin('My Documents', 'icon-folder-open', ITEMS.docs);
  openWin(W1, k1b, g(2, 0), iconRect('comp'), A1);
  const ts = hit(2, 2, 'snare');
  mv(C0, k1b + 0.04, ts, titlePt(A1), 'io');
  const C1 = split(C0, ts);
  const d1 = hit(2, 6, 'snare'), d2 = hit(2, 9, 'kick');
  mv(C1, ts, d1, add(IC('docs'), { x: 3, y: 2 }), 'io');
  click(C1, d1); click(C1, d2);
  icons.comp.sel.set(d1, 0); icons.docs.sel.set(d1, 1);
  mv(C0, ts, hit(2, 4, 'hat'), add(titlePt(A1), { x: 10, y: -3 }), 'o');
  mv(C0, hit(2, 4, 'hat'), hit(2, 8, 'hat'), titlePt(A1), 'io');
  const w2open = hit(2, 12, 'kick');
  openWin(W2, d2, w2open, iconRect('docs'), A2);
  mv(C1, d2 + 0.04, g(3, 0) - 0.02, titlePt(A2), 'io');

  // BAR 3 — grab on kicks, drop on snares: windows mirror around the centre lines.
  const B1 = { ...A1, x: 10, y: 330 }, B2 = { ...A2, x: 260, y: 330 };
  const C1r = { ...A1, x: 135, y: 160 }, C2r = { ...A2, x: 135, y: 550 };
  const ga = hit(3, 0, ['kick', 'snare']), da = hit(3, 6, 'snare'), gb = hit(3, 9, 'kick'), db = hit(3, 12, 'kick');
  icons.docs.sel.set(ga, 0);
  const drag = (c, w, t0, t1, r) => { w.rect.move(t0, t1, r, 'io'); mv(c, t0, t1, titlePt(r), 'io'); press(c, t0, t1); w.z.set(t0, zTop++); };
  drag(C0, W1, ga, da, B1); drag(C1, W2, ga, da, B2);
  drag(C0, W1, gb, db, C1r); drag(C1, W2, gb, db, C2r);

  // BAR 4 — cursors (and windows) double; corner-drags resize the four windows through geometric layouts.
  const t40 = hit(4, 0, ['kick', 'snare']);
  const C2 = split(C0, t40), C3 = split(C1, t40);
  const W3 = mkWin('My Pictures', 'icon-folder-pictures', ITEMS.docs), W4 = mkWin('My Music', 'icon-folder-music', ITEMS.misc);
  const P3 = { x: 10, y: 355, w: 220, h: 180 }, P4 = { x: 310, y: 355, w: 220, h: 180 };
  popWin(W3, t40, P3); popWin(W4, t40, P4);
  const quad = [W1, W2, W3, W4], q4 = [C0, C1, C2, C3];
  const r0 = hit(4, 4, 'hat'), s1 = hit(4, 6, 'snare'), s2 = hit(4, 10, 'snare'), s3 = hit(4, 12, 'kick');
  const LAY = [
    [{ x: 15, y: 160, w: 250, h: 290 }, { x: 275, y: 460, w: 250, h: 290 }, { x: 15, y: 460, w: 250, h: 290 }, { x: 275, y: 160, w: 250, h: 290 }], // 2×2 grid
    [{ x: 15, y: 150, w: 510, h: 610 }, { x: 65, y: 210, w: 410, h: 490 }, { x: 115, y: 270, w: 310, h: 370 }, { x: 165, y: 330, w: 210, h: 250 }], // concentric
    [0, 1, 2, 3].map(i => ({ x: 20 + i * 62, y: 150 + i * 92, w: 270, h: 250 })), // cascade
  ];
  quad.forEach((w, i) => {
    const c = q4[i], start = w.rect.at(r0);
    mv(c, t40 + 0.03, r0, cornerPt(start), 'io');
    sprite(c, r0 - 0.05, 'resize-nwse');
    press(c, r0, s3);
    [[s1, LAY[0][i]], [s2, LAY[1][i]], [s3, LAY[2][i]]].forEach(([tk, r], k, arr) => {
      const t0 = k ? arr[k - 1][0] : r0;
      w.rect.move(t0 + 0.02, tk, r, 'back'); mv(c, t0 + 0.02, tk, cornerPt(r), 'back');
    });
  });

  // BAR 5 — minimize to taskbar, cursors double to 8, right-click → New Folder builds rings, then a grid.
  const m5 = hit(5, 0, 'snare');
  quad.forEach((w, i) => {
    const c = q4[i]; sprite(c, s3 + 0.05, 'arrow');
    mv(c, s3 + 0.03, m5 - 0.01, minPt(LAY[2][i]), 'io'); click(c, m5);
    minimize(w, m5 + 0.04, m5 + 0.3, taskRect(i, 4));
  });
  const C8 = [...q4, ...q4.map(c => split(c, m5 + 0.02))];
  C8.forEach(c => (c.jitter = true));
  const ring = (r, a) => ({ x: CX + r * Math.cos(a), y: CY + r * Math.sin(a) * 1.08 });
  const waves = [
    { t: hit(5, 2, ['snare', 'kick']), r: 180, a: 0 },
    { t: hit(5, 6, 'snare'), r: 180, a: Math.PI / 8 },
    { t: hit(5, 8, 'kick'), r: 92, a: Math.PI / 8 },
  ];
  let prev = m5 + 0.05;
  waves.forEach(wv => {
    const lead = Math.min(0.15, (wv.t - prev) * 0.35);
    C8.forEach((c, j) => {
      const p = ring(wv.r, -Math.PI / 2 + wv.a + j * Math.PI / 4);
      mv(c, prev, wv.t - lead, p, 'io'); click(c, wv.t - lead);
      S.menus.push({ x: p.x, y: p.y, t0: wv.t - lead, t1: wv.t });
      mv(c, wv.t - lead + 0.01, wv.t, add(p, { x: 46, y: 88 }), 'o'); click(c, wv.t);
      mkFolder(wv.t, p);
    });
    prev = wv.t + 0.03;
  });
  const folders = [...S.folders].sort((a, b) => (a.pos.at(1e9).y - b.pos.at(1e9).y) || (a.pos.at(1e9).x - b.pos.at(1e9).x));
  const NF = folders.length;
  const gr = hit(5, 12, 'kick');
  const GRID = folders.map((_, i) => ({ x: CX + ((i % 6) - 2.5) * 78, y: CY + (Math.floor(i / 6) - 1.5) * 96 }));
  folders.forEach((f, i) => f.pos.move(prev, gr, GRID[i], 'io'));
  C8.forEach((c, j) => { const p = GRID[(j * 3 + 1) % NF]; mv(c, prev, gr, add(p, { x: 6, y: 4 }), 'io'); press(c, prev + 0.08, gr); });

  // BAR 6 — folders re-pattern on snares; mirrored marquees sweep on hats; windows drag back as trails; hourglasses creep in.
  const PAT = {
    spiral: folders.map((_, i) => { const a = -Math.PI / 2 + i * 0.62; const r = 26 + i * 7.4; return { x: CX + r * Math.cos(a), y: CY + r * Math.sin(a) * 1.1 }; }),
    diamond: folders.map((_, i) => {
      const P = [[0, -215], [175, 0], [0, 215], [-175, 0]], s = Math.floor(i / 6) % 4, u = (i % 6) / 6, a = P[s], b = P[(s + 1) % 4];
      return { x: CX + a[0] + (b[0] - a[0]) * u, y: CY + a[1] + (b[1] - a[1]) * u };
    }),
    flag: folders.map((_, i) => {
      const blk = Math.floor(i / 6) % 4, k = i % 6, bx = blk % 2 ? 1 : -1, by = blk < 2 ? -1 : 1;
      const x = CX + bx * 100 + ((k % 3) - 1) * 62, y0 = CY + by * 108 + (Math.floor(k / 3) - 0.5) * 72;
      return { x, y: y0 + 14 * Math.sin((x - CX) / 55) };
    }),
  };
  const p6 = [[hit(6, 0, 'snare'), PAT.spiral], [hit(6, 6, 'snare'), PAT.diamond], [hit(6, 10, 'snare'), PAT.flag]];
  let pt = gr + 0.04;
  p6.forEach(([tk, pat]) => { folders.forEach((f, i) => f.pos.move(pt, tk, pat[i], 'io')); pt = tk + 0.03; });

  // Marquees: cursors 0–3 drag mirrored selection boxes, each one grows from one hat to the next.
  const hats6 = evIn(g(6, 0), g(7, 0), 'hat', 0.6);
  const MQ = [[-240, -270], [-40, -40], [-205, -70], [-55, -250], [-150, -160], [-15, -20], [-230, -150]];
  const mir = (q, d) => ({ x: CX + d[0] * (q % 2 ? -1 : 1), y: CY + d[1] * (q < 2 ? 1 : -1) });
  C8.slice(0, 4).forEach((c, q) => {
    mv(c, gr + 0.04, hats6[0].t, mir(q, MQ[0]), 'io');
    for (let k = 0; k + 1 < hats6.length; k++) {
      const a = mir(q, MQ[k % MQ.length]), b = mir(q, MQ[(k + 1) % MQ.length]);
      mv(c, hats6[k].t, hats6[k + 1].t, b, 'o'); press(c, hats6[k].t, hats6[k + 1].t - 0.01);
      S.marqs.push({ t0: hats6[k].t, t1: hats6[k + 1].t, a, b });
    }
  });

  // Trails: W1–W4 restore from the taskbar on kicks and get dragged round the screen edge, leaving XP lag-trails.
  const kicks6 = [hit(6, 2, 'kick'), hit(6, 5, 'kick'), hit(6, 7, 'kick'), hit(6, 12, 'kick'), g(7, 0)];
  const TW = 150, TH = 110, X0 = 0, X1 = W - TW, Y0 = 130, Y1 = 690;
  const paths = [
    u => ({ x: X0 + (X1 - X0) * u, y: Y0 + 26 * Math.sin(2 * Math.PI * u) }),
    u => ({ x: X1 - 26 * Math.sin(2 * Math.PI * u), y: Y0 + (Y1 - Y0) * u }),
    u => ({ x: X1 - (X1 - X0) * u, y: Y1 - 26 * Math.sin(2 * Math.PI * u) }),
    u => ({ x: X0 + 26 * Math.sin(2 * Math.PI * u), y: Y1 - (Y1 - Y0) * u }),
  ];
  quad.forEach((w, k) => {
    const c = C8[4 + k], t0 = kicks6[k], t1 = kicks6[k + 1], at = u => ({ ...paths[k](u), w: TW, h: TH });
    w.rect.set(t0 - 0.13, taskRect(k, 4)).to(t0, at(0), 'o');
    w.op.set(t0 - 0.13, 0.4).to(t0, 1, 'o');
    w.z.set(t0 - 0.13, 100000 + k);
    mv(c, gr + 0.05, t0 - 0.02, titlePt(at(0)), 'io');
    press(c, t0, t1);
    let lastStamp = t0;
    for (let f = Math.ceil(t0 / FRAME); f * FRAME <= t1; f++) {
      const t = f * FRAME, r = at(E.io((t - t0) / (t1 - t0)));
      w.rect.to(t, r, 'lin'); mv(c, t - FRAME, t, titlePt(r), 'lin');
      if (t - lastStamp >= 2 * FRAME - 1e-6) {
        lastStamp = t;
        const tr = mkWin(w.title, w.icon, w.items, { rect: r, trail: true });
        tr.op.set(t, 1); tr.z.set(t, zTop++);
      }
    }
  });

  // Hourglasses: one more cursor flips (arrow → busy → hourglass) on each hat.
  const order = [7, 5, 3, 1, 6, 4, 2, 0];
  hats6.forEach((h, k) => { flip(C8[order[k % 8]], h.t); if (k) flip(C8[order[(k - 1) % 8]], h.t + 0.001); });

  // BAR 7 — peak: 16 → 32 cursors in mirrored groups, every hit spawns something, kaleidoscope folders, freeze.
  const c70 = hit(7, 0, ['kick', 'snare']), c76 = hit(7, 6, 'snare');
  let all = [...C8, ...C8.map(c => split(c, c70))];
  const ev7 = evIn(c70, g(7, 15), ['kick', 'snare', 'hat'], 0.5);
  const gpt = () => [-20 - rnd() * 235, -30 - rnd() * 300];
  let groupPts = [];
  ev7.forEach((e, k) => {
    if (Math.abs(e.t - c76) < 0.03 && all.length < 32) all = [...all, ...all.map(c => split(c, e.t))];
    const ng = Math.ceil(all.length / 4);
    groupPts = Array.from({ length: ng }, gpt);
    const t1 = ev7[k + 1] ? ev7[k + 1].t : g(7, 15);
    all.forEach((c, i) => { mv(c, e.t + 0.01, t1 - 0.01, mir(i % 4, groupPts[Math.floor(i / 4)]), 'io'); click(c, e.t); });
    if (e.r === 'hat') { flip(all[(k * 5) % all.length], e.t); all.forEach((c, i) => { if (hash(i + k * 97) < 0.5) flip(c, e.t); }); }
    S.flashes.push({ t: e.t, a: (e.r === 'hat' ? 0.06 : 0.1) * e.s });
  });
  all.forEach(c => flip(c, hit(7, 10, 'hat'))); all.forEach(c => flip(c, hit(7, 12, ['snare', 'hat'], 0) + 0.001));

  // Kaleidoscope windows: each kick pops four mirrored windows.
  const QR = [{ x: 8, y: 135, w: 180, h: 130 }, { x: 96, y: 210, w: 160, h: 120 }, { x: 14, y: 300, w: 200, h: 105 },
    { x: 150, y: 140, w: 112, h: 160 }, { x: 50, y: 360, w: 150, h: 85 }, { x: 180, y: 300, w: 86, h: 140 }];
  const mirR = (q, r) => ({ x: q % 2 ? W - r.x - r.w : r.x, y: q < 2 ? r.y : 2 * CY - r.y - r.h, w: r.w, h: r.h });
  evIn(c70 - 0.01, g(7, 15), 'kick', 0.5).forEach((e, k) => {
    const [title, ic] = TITLES[k % TITLES.length];
    for (let q = 0; q < 4; q++) popWin(mkWin(title, ic, ITEMS.misc), e.t, mirR(q, QR[k % QR.length]), 0.14);
  });

  // Folders: kaleidoscope steps on snares; copies spawn on the big snare.
  const snares7 = evIn(c70 - 0.01, g(7, 15), 'snare', 0.6);
  const rot = (p, a, s) => { const dx = p.x - CX, dy = p.y - CY; return { x: CX + s * (dx * Math.cos(a) - dy * Math.sin(a)), y: CY + s * (dx * Math.sin(a) + dy * Math.cos(a)) }; };
  const copies = [];
  let fp = p6[2][0] + 0.03;
  snares7.forEach((e, k) => {
    folders.forEach((f, i) => f.pos.move(fp, e.t, rot(PAT.flag[i], (k + 1) * Math.PI / 6, 1 + 0.05 * (k + 1)), 'io'));
    copies.forEach((f, i) => f.pos.move(fp, e.t, rot(PAT.flag[i], (k + 1) * Math.PI / 6 + Math.PI / 4, 0.55), 'io'));
    if (Math.abs(e.t - c76) < 0.03) folders.forEach(f => copies.push(mkFolder(e.t, f.pos.at(e.t), `Copy of ${f.label}`)));
    fp = e.t + 0.03;
  });
  S.freeze = { t: hit(7, 14, 'snare'), d: bar(7).len / 16 };
  S.flashes.push({ t: S.freeze.t, a: 0.35 });

  // BAR 8 — everything collapses on the first three hits, the screen empties, a fresh cursor hits Restart.
  const e80 = hit(8, 0, 'kick'), e82 = hit(8, 2, ['snare', 'kick']), e85 = hit(8, 5, 'kick'), e86 = hit(8, 6, 'snare');
  const e810 = hit(8, 10, ['kick', 'snare']), e812 = hit(8, 12, 'hat');
  const groups = [e80, e82, e85];
  S.wins.forEach((w, i) => {
    const t0 = e80 + (i % 17) * 0.006;
    minimize(w, t0, t0 + 0.2, w.trail ? shrink(w.rect.at(t0), 0.6) : taskRect(i % 8, 8));
    if (w.task) w.task[1] = e85;
  });
  const BIN = icons.bin.c;
  S.folders.forEach((f, i) => {
    const t0 = groups[i % 3] + (Math.floor(i / 3) % 6) * 0.012;
    f.pos.move(t0, t0 + 0.22, BIN, 'i'); f.sc.move(t0, t0 + 0.22, 0.15, 'i'); f.vis.set(t0 + 0.22, 0);
  });
  icons.bin.full.set(e80 + 0.22, 1);
  all.forEach((c, i) => hide(c, groups[i % 3] + Math.floor(i / 3) % 4 * 0.01));
  show(C0, e86, { x: W + 30, y: 760 }); sprite(C0, e86, 'arrow'); C0.jitter = false;
  mv(C0, e86, e810 - 0.04, P0, 'io'); click(C0, e810);
  restartHl.set(e810 - 0.12, 1).set(e810 + 0.06, 0);
  dialogOp.set(e86, 0).to(e86 + 0.12, 1, 'o').hold(e810 + 0.06).to(e810 + 0.14, 0, 'o');
  gray.move(e86, e86 + 0.5, 1, 'o'); gray.move(e810 + 0.06, e812, 0, 'o');
  icons.bin.full.set(e810 + 0.06, 0);
  S.flashes.push({ t: e810 + 0.06, a: 0.18 });
}

// ---------- DOM ----------
function iconEl(img, label, cls = 'xp-desk-icon') {
  const d = document.createElement('div'); d.className = cls;
  d.innerHTML = `<img decoding="sync" src="${A(img)}"><span>${label}</span>`; return d;
}
function winEl(w) {
  const d = document.createElement('div'); d.className = 'xp-window win';
  d.innerHTML = `<div class="xp-titlebar"><img class="icon" src="${A(w.icon)}"><span class="xp-title">${w.title}</span>
    <div class="xp-controls"><span class="xp-btn-ctl"><img src="${A('ctl-min')}" width="13"></span><span class="xp-btn-ctl"><img src="${A('ctl-max')}" width="13"></span><span class="xp-btn-ctl close"><img src="${A('ctl-close')}" width="13"></span></div></div>
    <div class="xp-menubar"><span>File</span><span>Edit</span><span>View</span><span>Favorites</span><span>Tools</span><span>Help</span></div>
    <div class="xp-addressbar">Address <span class="xp-input"><img src="${A(w.icon)}">${w.title}</span></div>
    <div class="wbody">${w.items.map(([i, l]) => `<div class="xp-desk-icon"><img src="${A(i)}"><span>${l}</span></div>`).join('')}</div>
    <div class="xp-statusbar"><span>${w.items.length} objects</span><span style="flex:.5">My Computer</span></div>`;
  return d;
}
const MENU_HTML = '<li class="sub">Arrange Icons By</li><li>Refresh</li><li class="sep"></li><li class="dis">Paste</li><li class="sep"></li><li class="sub hl">New</li><li class="sep"></li><li>Properties</li>';

function build() {
  for (const k in icons) {
    const ic = icons[k]; ic.el = iconEl(ic.img, ic.label, 'xp-desk-icon deskicon');
    ic.el.style.left = '14px'; ic.el.style.top = ic.y + 'px'; $('icons').append(ic.el);
  }
  $('dialog').style.visibility = 'visible';
}
function buildEntities() {
  for (const w of S.wins) { w.el = winEl(w); $('wins').append(w.el); }
  for (const f of S.folders) { f.el = iconEl('icon-folder', f.label, 'xp-desk-icon folder'); $('folders').append(f.el); }
  for (const m of S.marqs) { m.el = document.createElement('div'); m.el.className = 'marq'; $('marqs').append(m.el); }
  for (const m of S.menus) { m.el = document.createElement('ul'); m.el.className = 'xp-menu menu'; m.el.innerHTML = MENU_HTML; $('menus').append(m.el); }
  for (const c of S.cursors) { c.el = document.createElement('img'); c.el.className = 'cur'; c.el.decoding = 'sync'; $('cursors').append(c.el); }
}

// ---------- render ----------
const bump = x => (x > 0 && x < 0.18 ? Math.sin(Math.PI * x / 0.18) : 0);
const JIT_T0 = () => g(5, 0), JIT_T1 = () => g(8, 0);
let lastTasks = '';
function render(tIn) {
  let t = ((tIn % L) + L) % L;
  if (S.freeze && t >= S.freeze.t && t < S.freeze.t + S.freeze.d) t = S.freeze.t;

  for (const k in icons) {
    const ic = icons[k]; ic.el.classList.toggle('selected', ic.sel.at(t) > 0);
    if (ic.full) ic.el.querySelector('img').src = A(ic.full.at(t) > 0 ? 'icon-recycle-full' : 'icon-recycle');
  }

  // Windows: topmost visible full window is the active one.
  let top = null, topZ = -1;
  for (const w of S.wins) {
    const op = w.op.at(t), s = w.el.style;
    if (op <= 0.001) { s.display = 'none'; continue; }
    const r = w.rect.at(t), z = w.z.at(t);
    s.display = 'flex'; s.opacity = op; s.zIndex = Math.round(z);
    s.transform = `translate(${r.x}px,${r.y}px)`; s.width = r.w + 'px'; s.height = r.h + 'px';
    if (!w.trail && z > topZ) { topZ = z; top = w; }
  }
  for (const w of S.wins) w.el.classList.toggle('inactive', !w.trail && w !== top);

  // Marquees (and the folders they cover).
  const boxes = [];
  for (const m of S.marqs) {
    const on = t >= m.t0 && t < m.t1; m.el.style.display = on ? 'block' : 'none';
    if (!on) continue;
    const b = lerp(m.a, m.b, E.o((t - m.t0) / (m.t1 - m.t0)));
    const x0 = Math.min(m.a.x, b.x), y0 = Math.min(m.a.y, b.y), x1 = Math.max(m.a.x, b.x), y1 = Math.max(m.a.y, b.y);
    Object.assign(m.el.style, { left: x0 + 'px', top: y0 + 'px', width: x1 - x0 + 'px', height: y1 - y0 + 'px' });
    boxes.push([x0, y0, x1, y1]);
  }
  const selFlash = S.flashes.some(f => t >= f.t && t < f.t + 0.1 && f.a < 0.1 && f.t > g(7, 0));
  for (const f of S.folders) {
    const s = f.el.style;
    if (t < f.born || f.vis.at(t) <= 0) { s.display = 'none'; continue; }
    const p = f.pos.at(t), age = t - f.born, sc = f.sc.at(t) * (age < 0.16 ? 0.3 + 0.7 * E.back(age / 0.16) : 1);
    s.display = 'flex'; s.transform = `translate(${p.x - 32}px,${p.y - 20}px) scale(${sc})`;
    f.el.classList.toggle('selected', selFlash || boxes.some(([x0, y0, x1, y1]) => p.x > x0 && p.x < x1 && p.y > y0 && p.y < y1));
  }
  for (const m of S.menus) {
    const on = t >= m.t0 && t < m.t1, s = m.el.style; s.display = on ? 'block' : 'none';
    if (on) { s.left = m.x + 'px'; s.top = m.y + 'px'; }
  }

  // Taskbar buttons.
  const tasks = S.wins.filter(w => w.task && t >= w.task[0] && t < w.task[1]);
  const key = tasks.map(w => w.id).join(',') + '|' + (top && top.task ? top.id : '');
  if (key !== lastTasks) {
    lastTasks = key;
    $('tasks').innerHTML = tasks.map(w => `<div class="xp-task${w === top ? ' active' : ''}"><img src="${A(w.icon)}">${w.title}</div>`).join('');
  }

  // Dialog, grayscale, flash.
  const dop = dialogOp.at(t);
  $('dialog').style.opacity = dop; $('dialog').style.display = dop > 0.001 ? 'inline-flex' : 'none';
  $('restart').classList.toggle('hl', restartHl.at(t) > 0);
  const gv = gray.at(t); $('world').style.filter = gv > 0.001 ? `grayscale(${gv}) brightness(${1 - 0.15 * gv})` : 'none';
  let fl = 0; for (const f of S.flashes) if (t >= f.t && t < f.t + 0.12) fl = Math.max(fl, f.a * (1 - (t - f.t) / 0.12));
  $('flash').style.opacity = fl;

  // Cursors.
  const hatsUpTo = HATS.filter(h => h.t <= t);
  for (const c of S.cursors) {
    const s = c.el.style;
    if (c.vis.at(t) <= 0) { s.display = 'none'; continue; }
    let p = c.pos.at(t);
    if (c.jitter && t > JIT_T0() && t < JIT_T1()) {
      for (let k = 0; k < HATS.length; k++) {
        const h = HATS[k], b = bump(t - h.t); if (!b) continue;
        const a = hash(c.id * 131 + k * 17) * Math.PI * 2; p = add(p, { x: Math.cos(a) * 7 * h.s * b, y: Math.sin(a) * 7 * h.s * b });
      }
    }
    const name = c.spr.at(t), sp = SPR[name];
    let sc = 1, rotDeg = 0;
    for (const b of c.pops) if (t >= b && t < b + 0.16) sc *= 0.35 + 0.65 * E.back((t - b) / 0.16);
    for (const d of c.die) if (t >= d && t < d + 0.09) sc *= 1 - (t - d) / 0.09;
    if (c.clicks.some(k => t >= k && t < k + 0.075) || c.presses.some(([a, b]) => t >= a && t < b)) sc *= 0.86;
    if (name === 'hourglass') {
      const since = c.spr.keyTime(t);
      for (const h of hatsUpTo) if (h.t > since) rotDeg += 180 * E.io(clamp((t - h.t) / 0.14));
    }
    const src = A('cursor-' + name);
    if (c.el.dataset.src !== src) { c.el.src = src; c.el.dataset.src = src; c.el.width = sp.w * CS; c.el.height = sp.h * CS; }
    const hx = sp.hx * CS, hy = sp.hy * CS;
    s.display = 'block'; s.zIndex = c.id; s.transformOrigin = `${hx}px ${hy}px`;
    s.transform = `translate(${p.x - hx}px,${p.y - hy}px) rotate(${rotDeg}deg) scale(${sc})`;
  }
}

// ---------- boot ----------
build();
const imgs = [...new Set(['cursor-arrow', 'cursor-busy', 'cursor-hourglass', 'cursor-resize-nwse', 'cursor-move', 'cursor-hand', 'icon-recycle-full'].map(A))];
window.sceneReady = Promise.all([document.fonts.ready, ...imgs.map(src => { const i = new Image(); i.src = src; return i.decode().catch(() => {}); })])
  .then(() => {
    const P0 = measure();
    $('dialog').style.display = 'none';
    choreograph(P0);
    buildEntities();
    render(0);
    return Promise.all([...document.images].map(i => i.decode().catch(() => {})));
  })
  .then(() => { window.render = render; window.sceneInfo = { cursors: S.cursors.length, windows: S.wins.length, folders: S.folders.length }; });
window.render = () => {};
})();
