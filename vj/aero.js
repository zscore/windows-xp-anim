// XP VJ — Frutiger Aero layer: animated wallpapers (aqua ocean / meadow sky), glossy bubbles,
// dolphins that leap between windows, and three extra window contents (Aqua Bubbles, Aurora, Screen Mirror).
// Loaded after viz.js (registers into window.VIZ) and before vj.js.
window.AERO = (() => {
  const TAU = Math.PI * 2;
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const rand = (a = 0, b = 1) => a + Math.random() * (b - a);
  const SW = 1280, SH = 720, BW = 640, BH = 360;
  let bgg = null, fxg = null, T = 0;

  // ---------- shared sprites ----------
  const bubbleSprite = (() => {
    const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
    let gr = g.createRadialGradient(64, 64, 20, 64, 64, 62);
    gr.addColorStop(0, 'rgba(160,230,255,0.05)'); gr.addColorStop(0.75, 'rgba(170,235,255,0.22)'); gr.addColorStop(0.95, 'rgba(230,250,255,0.85)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.beginPath(); g.arc(64, 64, 62, 0, TAU); g.fill();
    gr = g.createRadialGradient(44, 38, 2, 44, 38, 28); gr.addColorStop(0, 'rgba(255,255,255,0.95)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.beginPath(); g.ellipse(46, 40, 26, 16, -0.6, 0, TAU); g.fill();
    g.fillStyle = 'rgba(255,255,255,0.5)'; g.beginPath(); g.ellipse(88, 94, 10, 5, -0.6, 0, TAU); g.fill();
    return c;
  })();

  // Side-view dolphin facing +x, ~100 units long, centred on the origin.
  function drawDolphin(g, L, wag, alpha = 1) {
    const k = L / 100, tl = Math.sin(wag) * 5;
    g.save(); g.scale(k, k); g.globalAlpha = alpha;
    const gr = g.createLinearGradient(0, -16, 0, 12);
    gr.addColorStop(0, '#1f4f7a'); gr.addColorStop(0.45, '#4f90c4'); gr.addColorStop(0.62, '#9cc8e8'); gr.addColorStop(1, '#f2fbff');
    g.fillStyle = gr;
    g.beginPath();
    g.moveTo(50, 3);                                   // beak
    g.quadraticCurveTo(46, -2, 37, -4);                // melon
    g.bezierCurveTo(30, -14, 12, -15, 4, -13);         // back
    g.bezierCurveTo(0, -18, -6, -25, -13, -28);        // dorsal fin leading edge
    g.quadraticCurveTo(-11, -18, -14, -11);            // fin trailing edge
    g.bezierCurveTo(-26, -9, -38, -5 + tl * 0.3, -45, -1 + tl * 0.6); // tail stock
    g.quadraticCurveTo(-52, -12 + tl, -60, -13 + tl);  // upper fluke
    g.quadraticCurveTo(-54, -2 + tl, -59, 9 + tl);     // fluke notch
    g.quadraticCurveTo(-51, 7 + tl, -45, 2 + tl * 0.6);
    g.bezierCurveTo(-30, 8, -8, 12, 14, 10);           // belly
    g.bezierCurveTo(30, 9, 42, 7, 50, 3);
    g.closePath(); g.fill();
    g.fillStyle = '#2a5f8f';                           // pectoral fin
    g.beginPath(); g.moveTo(18, 6); g.quadraticCurveTo(12, 16, 5, 19); g.quadraticCurveTo(9, 11, 9, 6); g.closePath(); g.fill();
    g.fillStyle = '#0b1f33'; g.beginPath(); g.arc(35, -2, 1.6, 0, TAU); g.fill(); // eye
    g.strokeStyle = 'rgba(255,255,255,0.55)'; g.lineWidth = 2; g.lineCap = 'round'; // gloss
    g.beginPath(); g.moveTo(34, -8); g.bezierCurveTo(24, -13, 8, -13, -4, -11); g.stroke();
    g.restore();
  }

  // ---------- animated wallpapers (drawn at 640×360, CSS-scaled) ----------
  function sky(g, w, hz, A) {
    let gr = g.createLinearGradient(0, 0, 0, hz);
    gr.addColorStop(0, '#0a4cb0'); gr.addColorStop(0.55, '#3aa6f2'); gr.addColorStop(1, '#cdf3ff');
    g.fillStyle = gr; g.fillRect(0, 0, w, hz + 1);
    const sx = w * 0.8, sy = hz * 0.28, sr = 26 + A.level * 22;
    gr = g.createRadialGradient(sx, sy, 0, sx, sy, sr * 4);
    gr.addColorStop(0, 'rgba(255,255,245,1)'); gr.addColorStop(0.12, 'rgba(255,255,225,.85)'); gr.addColorStop(0.4, 'rgba(255,250,220,.25)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(sx - sr * 4, sy - sr * 4, sr * 8, sr * 8);
    g.globalCompositeOperation = 'lighter';
    const cols = ['rgba(120,255,210,.22)', 'rgba(120,200,255,.22)', 'rgba(255,255,255,.18)'];
    for (let k = 0; k < 3; k++) {
      g.strokeStyle = cols[k]; g.lineWidth = 8 + k * 6 + A.bands.mid * 12; g.lineCap = 'round';
      g.beginPath();
      for (let x = -10; x <= w + 10; x += 8) {
        const y = hz * (0.42 + k * 0.1) + Math.sin(x * 0.011 + T * (0.35 + k * 0.13) + k * 2) * (14 + A.bands.bass * 26) + Math.sin(x * 0.027 - T * 0.5) * 5;
        x < 0 ? g.moveTo(x, y) : g.lineTo(x, y);
      }
      g.stroke();
    }
    // lens flare along the sun → centre line
    const fl = 0.06 + A.bands.high * 0.2;
    [[0.35, 14, '120,220,255'], [0.6, 7, '255,230,150'], [0.85, 20, '160,255,200'], [1.25, 10, '200,180,255'], [1.6, 30, '120,200,255']].forEach(([u, r, c]) => {
      const x = sx + (w / 2 - sx) * u, y = sy + (BH / 2 - sy) * u;
      g.fillStyle = `rgba(${c},${fl})`; g.beginPath(); g.arc(x, y, r * (1 + A.env.kick * 0.4), 0, TAU); g.fill();
    });
    g.globalCompositeOperation = 'source-over';
  }
  function drawBg(kind, A) {
    const g = bgg, w = BW, h = BH;
    if (kind === 'aqua') {
      const hz = h * 0.5; sky(g, w, hz, A);
      let gr = g.createLinearGradient(0, hz, 0, h);
      gr.addColorStop(0, '#36c0ef'); gr.addColorStop(0.35, '#0f6fb5'); gr.addColorStop(1, '#042a58');
      g.fillStyle = gr; g.fillRect(0, hz, w, h - hz);
      g.fillStyle = 'rgba(255,255,255,.7)'; g.fillRect(0, hz, w, 1);
      g.globalCompositeOperation = 'lighter';
      gr = g.createLinearGradient(0, hz, 0, h); gr.addColorStop(0, `rgba(255,255,255,${0.1 + A.bands.high * 0.18})`); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr;
      for (let i = 0; i < 7; i++) {
        const x0 = w * (i + 0.5) / 7 + Math.sin(T * 0.3 + i * 1.7) * 30, sp = 50 + Math.sin(T * 0.5 + i) * 20;
        g.beginPath(); g.moveTo(x0 - 5, hz); g.lineTo(x0 + 5, hz); g.lineTo(x0 + sp, h); g.lineTo(x0 - sp, h); g.closePath(); g.fill();
      }
      g.strokeStyle = 'rgba(200,245,255,.12)'; g.lineWidth = 1.5;
      for (let j = 0; j < 9; j++) {
        g.beginPath(); const y0 = hz + 14 + j * 18;
        for (let x = 0; x <= w; x += 10) { const y = y0 + Math.sin(x * 0.04 + T * 1.5 + j) * 3 + Math.sin(x * 0.013 - T + j * 2) * 4; x ? g.lineTo(x, y) : g.moveTo(x, y); }
        g.stroke();
      }
      g.globalCompositeOperation = 'source-over';
    } else {
      const hz = h * 0.62; sky(g, w, hz, A);
      const hill = (pts, c0, c1, gloss) => {
        const gr = g.createLinearGradient(0, pts[1], 0, h); gr.addColorStop(0, c0); gr.addColorStop(1, c1);
        g.fillStyle = gr; g.beginPath(); g.moveTo(0, h); g.lineTo(0, pts[1]);
        g.bezierCurveTo(pts[2], pts[3], pts[4], pts[5], w, pts[6]); g.lineTo(w, h); g.closePath(); g.fill();
        g.strokeStyle = gloss; g.lineWidth = 3; g.beginPath(); g.moveTo(0, pts[1] + 2); g.bezierCurveTo(pts[2], pts[3] + 2, pts[4], pts[5] + 2, w, pts[6] + 2); g.stroke();
      };
      const sway = Math.sin(T * 0.4) * 4 + A.bands.bass * 8;
      hill([0, hz + 18, w * 0.3, hz - 40 - sway, w * 0.6, hz + 10, hz - 10], '#86e45c', '#2f8f2a', 'rgba(255,255,255,.35)');
      hill([0, h * 0.86, w * 0.35, h * 0.64 - sway, w * 0.7, h * 0.92, h * 0.72], '#b4f57a', '#3caa2c', 'rgba(255,255,255,.5)');
    }
  }

  // ---------- bubbles, splashes, dolphins (drawn on the 1280×720 overlay) ----------
  const bubbles = [], drops = [], rings = [], dolphins = [];
  let bubAcc = 0;
  function bubble(x, y, r, vy) {
    bubbles.push({ x, y, r, vy: vy ?? -(25 + r * 2.2 + rand(0, 30)), ph: rand(0, TAU) });
    if (bubbles.length > 260) bubbles.shift();
  }
  function burst(s = 1, x, y) {
    const n = Math.round(3 + s * 9), cx = x ?? rand(150, SW - 150), cy = y ?? SH + 20;
    for (let i = 0; i < n; i++) bubble(cx + rand(-90, 90), cy + rand(0, 60), rand(4, 10 + s * 16), -rand(140, 260));
  }
  function splash(x, y, s, up) {
    for (let i = 0; i < 18 + s * 16; i++) drops.push({ x: x + rand(-14, 14), y, vx: rand(-160, 160), vy: (up ? -1 : -0.6) * rand(180, 420), r: rand(1.5, 4), life: 0 });
    rings.push({ x, y, t0: T });
  }
  // A, B: { rect() } in stage coords (window bodies). Missing → the bottom edge of the screen is the "sea".
  const SEA = { rect: () => ({ x: 0, y: SH - 1, w: SW, h: 400 }) };
  function leap(s = 1, bodies = [], delay = 0) {
    let A = SEA, B = SEA;
    if (bodies.length >= 2) { const i = Math.floor(Math.random() * bodies.length); let j = Math.floor(Math.random() * (bodies.length - 1)); if (j >= i) j++; A = bodies[i]; B = bodies[j]; }
    else if (bodies.length === 1) { if (Math.random() < 0.5) A = bodies[0]; else B = bodies[0]; }
    dolphins.push({ A, B, ax: rand(0.2, 0.8), bx: rand(0.2, 0.8), t0: T + delay, dur: rand(1.3, 1.8), L: rand(80, 110) + s * 40, s, wag: rand(0, TAU), side: [0, 0], acc: 0 });
    if (dolphins.length > 8) dolphins.shift();
  }
  function stepDolphin(g, d, dt) {
    const u = (T - d.t0) / d.dur; if (u < 0) return true; if (u > 1.25) return false;
    const RA = d.A.rect(), RB = d.B.rect();
    const P0 = { x: RA.x + RA.w * d.ax, y: Math.min(RA.y + RA.h * 0.8, RA.y + 160) }, P3 = { x: RB.x + RB.w * d.bx, y: Math.min(RB.y + RB.h * 0.8, RB.y + 160) };
    if (d.A === d.B) P3.x = P0.x + (P0.x < SW / 2 ? 260 : -260);
    const peak = Math.min(RA.y, RB.y) - 70 - d.s * 110, C = { x: (P0.x + P3.x) / 2, y: 2 * peak - (P0.y + P3.y) / 2 };
    const uu = Math.min(u, 1), a = (1 - uu) ** 2, b = 2 * uu * (1 - uu), c = uu * uu;
    let x = a * P0.x + b * C.x + c * P3.x, y = a * P0.y + b * C.y + c * P3.y;
    const tx = 2 * (1 - uu) * (C.x - P0.x) + 2 * uu * (P3.x - C.x), ty = 2 * (1 - uu) * (C.y - P0.y) + 2 * uu * (P3.y - C.y);
    if (u > 1) { const n = Math.hypot(tx, ty) || 1; x += tx / n * (u - 1) * 120; y += ty / n * (u - 1) * 120; }
    const R = u < 0.5 ? RA : RB, inside = y > R.y;
    const side = u < 0.5 ? 0 : 1, sgn = Math.sign(y - R.y);
    if (d.side[side] && sgn !== d.side[side]) splash(x, R.y, d.s, side === 0);
    d.side[side] = sgn;
    d.wag += dt * (inside ? 14 : 5);
    d.acc += dt; if (inside && d.acc > 0.04) { d.acc = 0; bubble(x - tx * 0.02, y, rand(2, 6), -rand(30, 70)); }
    g.save();
    g.beginPath(); g.rect(R.x, R.y, R.w, R.h); g.rect(-SW, -SH * 2, SW * 3, R.y + SH * 2); g.clip();
    g.translate(x, y); g.rotate(Math.atan2(ty, tx)); if (tx < 0) g.scale(1, -1);
    drawDolphin(g, d.L, d.wag, u > 1 ? clamp(1 - (u - 1) * 4) : 1);
    g.restore();
    return true;
  }
  function drawFx(A, dt, opts) {
    const g = fxg; g.clearRect(0, 0, SW, SH);
    bubAcc += dt * opts.bubbles * (1.5 + A.level * 14);
    while (bubAcc > 1) { bubAcc--; bubble(rand(0, SW), SH + 30, rand(4, 26)); }
    for (let i = bubbles.length - 1; i >= 0; i--) {
      const p = bubbles[i]; p.y += p.vy * dt; p.x += Math.sin(T * 2 + p.ph) * 18 * dt;
      if (p.y < -60) { bubbles.splice(i, 1); continue; }
      const r = p.r * (1 + A.env.kick * 0.12);
      g.drawImage(bubbleSprite, p.x - r, p.y - r, r * 2, r * 2);
    }
    for (let i = dolphins.length - 1; i >= 0; i--) if (!stepDolphin(g, dolphins[i], dt)) dolphins.splice(i, 1);
    g.fillStyle = 'rgba(225,248,255,.9)';
    for (let i = drops.length - 1; i >= 0; i--) {
      const p = drops[i]; p.life += dt; p.vy += 900 * dt; p.x += p.vx * dt; p.y += p.vy * dt;
      if (p.life > 1.2) { drops.splice(i, 1); continue; }
      g.beginPath(); g.arc(p.x, p.y, p.r, 0, TAU); g.fill();
    }
    g.lineWidth = 2;
    for (let i = rings.length - 1; i >= 0; i--) {
      const r = rings[i], u = (T - r.t0) / 0.6; if (u > 1) { rings.splice(i, 1); continue; }
      g.strokeStyle = `rgba(255,255,255,${1 - u})`; g.beginPath(); g.ellipse(r.x, r.y, 10 + u * 60, 3 + u * 9, 0, 0, TAU); g.stroke();
    }
  }

  // ---------- extra window contents ----------
  const V = window.VIZ;
  V.bubbles = {
    name: 'Aqua Bubbles', title: 'Aqua Bubbles', icon: 'icon-internet',
    init(st) { st.b = []; st.k = 0; },
    draw(st, g, w, h, A, x) {
      let gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#5fd3ff'); gr.addColorStop(0.5, '#1683cc'); gr.addColorStop(1, '#03315f');
      g.fillStyle = gr; g.fillRect(0, 0, w, h);
      g.globalCompositeOperation = 'lighter';
      gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, `rgba(255,255,255,${0.12 + A.bands.high * 0.2})`); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr;
      for (let i = 0; i < 5; i++) { const x0 = w * (i + 0.5) / 5 + Math.sin(x.t * 0.4 + i * 2) * w * 0.06, sp = w * 0.1; g.beginPath(); g.moveTo(x0 - 4, 0); g.lineTo(x0 + 4, 0); g.lineTo(x0 + sp, h); g.lineTo(x0 - sp, h); g.fill(); }
      g.globalCompositeOperation = 'source-over';
      const m = Math.min(w, h), kick = A.env.kick > st.k + 0.3; st.k = A.env.kick;
      if (kick) for (let i = 0; i < 10; i++) st.b.push({ x: Math.random() * w, y: h + Math.random() * 30, r: m * (0.03 + Math.random() * 0.08), ph: Math.random() * TAU });
      if (Math.random() < x.dt * (2 + A.level * 18)) st.b.push({ x: Math.random() * w, y: h + 20, r: m * (0.01 + Math.random() * 0.05), ph: Math.random() * TAU });
      for (let i = st.b.length - 1; i >= 0; i--) {
        const p = st.b[i]; p.y -= (m * 0.15 + p.r * 2) * x.dt * x.speed; p.x += Math.sin(x.t * 2 + p.ph) * m * 0.04 * x.dt;
        if (p.y < -p.r * 2) { st.b.splice(i, 1); continue; }
        const r = p.r * (1 + A.bands.bass * 0.15); g.drawImage(bubbleSprite, p.x - r, p.y - r, r * 2, r * 2);
      }
      if (st.b.length > 160) st.b.splice(0, st.b.length - 160);
    },
  };
  V.aurora = {
    name: 'Aurora', title: 'Aurora', icon: 'icon-shield',
    init(st, w, h) { st.s = Array.from({ length: 70 }, () => [Math.random() * w, Math.random() * h * 0.7, Math.random()]); },
    draw(st, g, w, h, A, x) {
      const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, '#02081f'); gr.addColorStop(0.7, '#06324a'); gr.addColorStop(1, '#0d6a6a');
      g.fillStyle = gr; g.fillRect(0, 0, w, h);
      for (const [sx, sy, p] of st.s) { g.fillStyle = `rgba(255,255,255,${0.3 + 0.7 * Math.abs(Math.sin(x.t * 2 + p * 10)) * (0.4 + A.env.hat)})`; g.fillRect(sx, sy, 1.5, 1.5); }
      g.globalCompositeOperation = 'lighter';
      const bands = [A.bands.bass, A.bands.lowmid, A.bands.mid, A.bands.himid];
      ['90,255,180', '80,200,255', '180,140,255', '160,255,240'].forEach((c, k) => {
        const amp = h * (0.06 + bands[k] * 0.12), base = h * (0.3 + k * 0.1);
        for (let layer = 0; layer < 3; layer++) {
          g.strokeStyle = `rgba(${c},${0.08 + bands[k] * 0.12})`; g.lineWidth = h * (0.04 + layer * 0.05);
          g.beginPath();
          for (let px = 0; px <= w; px += 6) { const y = base + Math.sin(px / w * 5 + x.t * (0.5 + k * 0.2) * x.speed + k) * amp + Math.sin(px / w * 11 - x.t * 0.8) * amp * 0.3; px ? g.lineTo(px, y) : g.moveTo(px, y); }
          g.stroke();
        }
      });
      g.globalCompositeOperation = 'source-over';
    },
  };
  // Recursive "screen share pointed at itself": x.stage is a downscaled composite of the whole desktop
  // (including this window from the previous frame), so each frame nests one level deeper.
  V.mirror = {
    name: 'Screen Mirror', title: 'Screen Share - Meeting', icon: 'icon-computer',
    init(st, w, h, g) { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); st.r = 0; },
    draw(st, g, w, h, A, x) {
      if (!x.stage) return;
      st.r += x.dt * 0.15 * x.speed;
      g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(0, 0, w, h);
      g.save(); g.translate(w / 2, h / 2);
      g.rotate(0.025 + Math.sin(st.r) * 0.04 + A.env.snare * 0.06);
      const z = 1.03 + A.bands.bass * 0.08 + A.env.kick * 0.06; g.scale(z, z);
      g.filter = `hue-rotate(${Math.round(10 + A.level * 30)}deg) saturate(1.25) brightness(1.05)`;
      g.drawImage(x.stage, -w / 2, -h / 2, w, h);
      g.restore(); g.filter = 'none';
    },
  };

  return {
    bubbleSprite, drawDolphin, leap, burst,
    init(bg, fx) { bg.width = BW; bg.height = BH; bgg = bg.getContext('2d'); fx.width = SW; fx.height = SH; fxg = fx.getContext('2d'); },
    frame(dt, A, opts) { T += dt; if (opts.wall !== 'bliss') drawBg(opts.wall, A); drawFx(A, dt, opts); },
  };
})();
