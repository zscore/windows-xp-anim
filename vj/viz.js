// XP VJ — retro visualizers drawn into each window's canvas.
// Each entry: { name, title, icon, init(st, w, h), draw(st, g, w, h, A, x) }
//   st: per-window state (reset on resize / content change), g: 2D context, A: AudioEngine,
//   x: { dt, t, speed } where speed is the "Visualizer speed" modulation (≈0.6–2.2).
window.VIZ = (() => {
  const TAU = Math.PI * 2;
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const lowres = (st, w, h, base) => {
    st.lw = clamp(Math.round(w / base), 40, 120); st.lh = Math.max(16, Math.round(st.lw * h / w));
    st.oc = document.createElement('canvas'); st.oc.width = st.lw; st.oc.height = st.lh;
    st.og = st.oc.getContext('2d'); st.id = st.og.createImageData(st.lw, st.lh);
  };
  const V = {};

  // Classic LED spectrum analyzer with falling peak caps.
  V.spectrum = {
    name: 'Spectrum Analyzer', title: 'Spectrum Analyzer', icon: 'icon-folder-music',
    init(st) { st.pk = new Float32Array(64); },
    draw(st, g, w, h, A, x) {
      g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
      const n = clamp(Math.round(w / 16), 10, 48), v = A.logBands(n);
      if (st.gh !== h) {
        st.grad = g.createLinearGradient(0, h, 0, 0);
        st.grad.addColorStop(0, '#00a000'); st.grad.addColorStop(0.5, '#d8e000'); st.grad.addColorStop(0.8, '#ff8a00'); st.grad.addColorStop(1, '#ff2020');
        st.gh = h;
      }
      const bw = w / n, gap = Math.max(1, bw * 0.18), seg = Math.max(3, Math.round(h / 34));
      g.fillStyle = st.grad;
      for (let i = 0; i < n; i++) {
        const val = Math.min(1, v[i] * 1.1), bh = val * h * 0.95;
        g.fillRect(i * bw + gap / 2, h - bh, bw - gap, bh);
        st.pk[i] = Math.max(val, st.pk[i] - x.dt * 0.45);
      }
      g.fillStyle = '#000';
      for (let y = h; y > 0; y -= seg) g.fillRect(0, y - 1, w, Math.max(1, Math.round(seg * 0.28)));
      g.fillStyle = '#d0d0d0';
      for (let i = 0; i < n; i++) g.fillRect(i * bw + gap / 2, h - st.pk[i] * h * 0.95 - 2, bw - gap, 2);
    },
  };

  // Phosphor oscilloscope, triggered on a rising zero crossing so it stands still.
  V.scope = {
    name: 'Oscilloscope', title: 'Oscilloscope', icon: 'icon-cd',
    init(st, w, h, g) { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); },
    draw(st, g, w, h, A, x) {
      g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(0, 0, w, h);
      g.strokeStyle = 'rgba(0,80,0,.6)'; g.lineWidth = 1;
      g.beginPath(); for (let i = 1; i < 4; i++) { g.moveTo(0, h * i / 4); g.lineTo(w, h * i / 4); g.moveTo(w * i / 4, 0); g.lineTo(w * i / 4, h); } g.stroke();
      const wv = A.wave, N = wv.length;
      let s0 = 0; for (let i = 1; i < N / 2; i++) if (wv[i - 1] < 0 && wv[i] >= 0) { s0 = i; break; }
      const span = N / 2, amp = h * 0.42 * (1.5 + A.level * 2);
      const hue = 110 - A.env.snare * 70;
      g.globalCompositeOperation = 'lighter';
      for (const [lw, a] of [[5 + A.env.kick * 8, 0.18], [1.6 + A.env.kick * 2, 0.95]]) {
        g.strokeStyle = `hsla(${hue},100%,55%,${a})`; g.lineWidth = lw;
        g.beginPath();
        for (let px = 0; px <= w; px += 2) {
          const y = h / 2 + clamp(wv[s0 + Math.floor(px / w * span)] || 0, -1, 1) * amp;
          px ? g.lineTo(px, y) : g.moveTo(px, y);
        }
        g.stroke();
      }
      g.globalCompositeOperation = 'source-over';
    },
  };

  // Spectrum-fed pixel fire, bass in the middle.
  const FIRE = (() => { const p = new Uint8ClampedArray(768); for (let i = 0; i < 256; i++) { const t = i / 255; p[i * 3] = clamp(t * 3) * 255; p[i * 3 + 1] = clamp(t * 3 - 1) * 255; p[i * 3 + 2] = clamp(t * 3 - 2) * 255; } return p; })();
  V.fire = {
    name: 'Fire', title: 'Fire', icon: 'icon-warning',
    init(st, w, h) { lowres(st, w, h, 5); st.heat = new Float32Array(st.lw * (st.lh + 2)); },
    draw(st, g, w, h, A, x) {
      const fw = st.lw, fh = st.lh, heat = st.heat, lb = A.logBands(24);
      for (let xx = 0; xx < fw; xx++) {
        const v = lb[Math.min(23, Math.floor(Math.abs(xx / fw * 2 - 1) * 24))];
        for (const r of [fh, fh + 1]) heat[r * fw + xx] = Math.min(1.4, v * 1.35 * (0.45 + Math.random() * 0.8) + A.env.kick * 0.7 * Math.random());
      }
      const cool = (0.55 + (1 - A.level) * 0.9) / fh;
      for (let y = 0; y < fh; y++) for (let xx = 0; xx < fw; xx++) {
        const b = (y + 1) * fw, xl = xx ? xx - 1 : xx, xr = xx < fw - 1 ? xx + 1 : xx;
        heat[y * fw + xx] = Math.max(0, (heat[b + xl] + heat[b + xx] + heat[b + xr] + heat[b + fw + xx]) * 0.25 - cool);
      }
      const d = st.id.data;
      for (let i = 0; i < fw * fh; i++) { const v = Math.min(255, heat[i] * 255) | 0; d[i * 4] = FIRE[v * 3]; d[i * 4 + 1] = FIRE[v * 3 + 1]; d[i * 4 + 2] = FIRE[v * 3 + 2]; d[i * 4 + 3] = 255; }
      st.og.putImageData(st.id, 0, 0);
      g.imageSmoothingEnabled = true; g.drawImage(st.oc, 0, 0, w, h);
    },
  };

  // Feedback warp: zoom/rotate the previous frame and draw a waveform ring on top.
  V.milk = {
    name: 'Ambient Warp', title: 'Ambient Warp', icon: 'icon-internet',
    init(st, w, h, g) { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); st.hue = Math.random() * 360; st.rot = 0; },
    draw(st, g, w, h, A, x) {
      const b = A.bands.bass, m = A.bands.mid;
      g.save(); g.globalAlpha = 0.93; g.translate(w / 2, h / 2);
      g.rotate((0.004 + m * 0.025 + A.env.snare * 0.04) * x.speed);
      const sc = 1.012 + b * 0.03 + A.env.kick * 0.05; g.scale(sc, sc);
      g.drawImage(g.canvas, -w / 2, -h / 2, w, h); g.restore();
      g.fillStyle = 'rgba(0,0,0,0.05)'; g.fillRect(0, 0, w, h);
      st.hue += x.dt * (25 + A.level * 140) * x.speed; st.rot += x.dt * (0.3 + m) * x.speed;
      const wv = A.wave, K = 128, R = Math.min(w, h) * (0.16 + b * 0.12);
      g.globalCompositeOperation = 'lighter';
      g.strokeStyle = `hsl(${st.hue % 360},95%,58%)`; g.lineWidth = 1.5 + A.env.kick * 4;
      g.beginPath();
      for (let k = 0; k <= K; k++) {
        const idx = k <= K / 2 ? k : K - k, a = k / K * TAU + st.rot, r = R * (1 + clamp(wv[idx * 6] || 0, -1, 1) * 1.6);
        const px = w / 2 + Math.cos(a) * r, py = h / 2 + Math.sin(a) * r;
        k ? g.lineTo(px, py) : g.moveTo(px, py);
      }
      g.stroke();
      if (A.env.hat > 0.3) {
        g.fillStyle = `hsla(${(st.hue + 180) % 360},100%,70%,${A.env.hat})`;
        for (let i = 0; i < 6; i++) { const a = st.rot * 2 + i / 6 * TAU; g.fillRect(w / 2 + Math.cos(a) * R * 1.8 - 2, h / 2 + Math.sin(a) * R * 1.8 - 2, 4, 4); }
      }
      g.globalCompositeOperation = 'source-over';
    },
  };

  // Chunky sine plasma with a cycling palette.
  V.plasma = {
    name: 'Plasma', title: 'Plasma', icon: 'icon-image',
    init(st, w, h) { lowres(st, w, h, 7); st.t = Math.random() * 100; st.pal = new Uint8ClampedArray(768); },
    draw(st, g, w, h, A, x) {
      st.t += x.dt * (0.4 + x.speed * 1.1);
      const t = st.t, pal = st.pal, h0 = t * 0.05 + A.bands.mid * 0.3, br = A.env.kick * 90, bass = A.bands.bass;
      for (let i = 0; i < 256; i++) {
        const a = i / 256 * TAU + h0 * TAU;
        pal[i * 3] = 128 + 127 * Math.cos(a) + br; pal[i * 3 + 1] = 128 + 127 * Math.cos(a + 2.1) + br; pal[i * 3 + 2] = 128 + 127 * Math.cos(a + 4.2) + br;
      }
      const pw = st.lw, ph = st.lh, d = st.id.data, cx = pw / 2 + Math.sin(t * 0.7) * pw * 0.3, cy = ph / 2 + Math.cos(t * 0.5) * ph * 0.3, k = 80 / pw;
      for (let y = 0; y < ph; y++) for (let xx = 0; xx < pw; xx++) {
        const X = xx * k, Y = y * k;
        const v = Math.sin(X * 0.11 + t) + Math.sin(Y * 0.13 - t * 0.8) + Math.sin((X + Y) * 0.07 + t * 1.3) + Math.sin(Math.hypot(xx - cx, y - cy) * k * (0.18 + bass * 0.15) - t * 2);
        const c = (((v + 4) * 32) & 255) * 3, o = (y * pw + xx) * 4;
        d[o] = pal[c]; d[o + 1] = pal[c + 1]; d[o + 2] = pal[c + 2]; d[o + 3] = 255;
      }
      st.og.putImageData(st.id, 0, 0);
      g.imageSmoothingEnabled = false; g.drawImage(st.oc, 0, 0, w, h);
    },
  };

  // Warp-speed starfield; loudness = speed, kicks = jumps.
  V.stars = {
    name: 'Starfield', title: 'Starfield', icon: 'icon-search',
    init(st, w, h, g) { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); st.s = Array.from({ length: 260 }, () => ({ x: Math.random() * 2 - 1, y: Math.random() * 2 - 1, z: Math.random() })); },
    draw(st, g, w, h, A, x) {
      g.fillStyle = 'rgba(0,0,0,0.45)'; g.fillRect(0, 0, w, h);
      const spd = (0.12 + A.level * 1.1 + A.env.kick * 2.6) * x.dt * x.speed, f = w * 0.5;
      g.lineWidth = 1.2 + A.env.kick * 1.5;
      const tint = A.env.snare > 0.3 ? `hsl(${(x.t * 90) % 360},100%,75%)` : '#fff';
      for (const [lo, hi, col] of [[0, 0.5, tint], [0.5, 1.01, 'rgba(160,170,255,.6)']]) {
        g.strokeStyle = col; g.beginPath();
        for (const s of st.s) {
          if (s.z < lo || s.z >= hi) continue;
          const pz = s.z; s.z -= spd;
          if (s.z <= 0.02) { s.z = 1; s.x = Math.random() * 2 - 1; s.y = Math.random() * 2 - 1; continue; }
          g.moveTo(w / 2 + s.x / pz * f, h / 2 + s.y / pz * f * 0.6);
          g.lineTo(w / 2 + s.x / s.z * f, h / 2 + s.y / s.z * f * 0.6);
        }
        g.stroke();
      }
    },
  };

  // Circular spectrum around a pulsing core.
  V.radial = {
    name: 'Radial Bars', title: 'Radial Bars', icon: 'icon-settings',
    init(st) { st.r = 0; st.hue = Math.random() * 360; },
    draw(st, g, w, h, A, x) {
      if (st.bgh !== h) { st.bg = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.max(w, h) * 0.7); st.bg.addColorStop(0, '#0b1a5a'); st.bg.addColorStop(1, '#000'); st.bgh = h; }
      g.fillStyle = st.bg; g.fillRect(0, 0, w, h);
      st.r += x.dt * (0.15 + A.bands.mid * 0.8) * x.speed; st.hue += x.dt * 30 * x.speed;
      const v = A.logBands(32), n = 64, m = Math.min(w, h), R = m * 0.17 * (1 + A.env.kick * 0.35);
      g.globalCompositeOperation = 'lighter'; g.lineWidth = Math.max(1.5, TAU * R / n * 0.55); g.lineCap = 'round';
      for (let i = 0; i < n; i++) {
        const val = v[i < 32 ? i : 63 - i], a = st.r + i / n * TAU, len = 2 + val * m * 0.3;
        g.strokeStyle = `hsl(${(st.hue + i / n * 360) % 360},100%,${45 + val * 25}%)`;
        g.beginPath(); g.moveTo(w / 2 + Math.cos(a) * R, h / 2 + Math.sin(a) * R); g.lineTo(w / 2 + Math.cos(a) * (R + len), h / 2 + Math.sin(a) * (R + len)); g.stroke();
      }
      g.fillStyle = `hsla(${st.hue % 360},100%,60%,${0.2 + A.bands.bass * 0.6})`;
      g.beginPath(); g.arc(w / 2, h / 2, R * 0.8, 0, TAU); g.fill();
      g.globalCompositeOperation = 'source-over';
    },
  };

  // Scrolling spectrogram.
  const HEAT = Array.from({ length: 64 }, (_, i) => { const v = i / 63; return `hsl(${240 - 240 * v},100%,${4 + v * 56}%)`; });
  V.waterfall = {
    name: 'Spectrogram', title: 'Spectrogram', icon: 'icon-network',
    init(st, w, h, g) { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); },
    draw(st, g, w, h, A, x) {
      const px = Math.max(1, Math.round(2 * x.speed));
      g.drawImage(g.canvas, -px, 0);
      const rows = Math.min(96, Math.floor(h / 2)), rh = h / rows, v = A.logBands(rows);
      for (let r = 0; r < rows; r++) { g.fillStyle = HEAT[Math.min(63, (v[r] * 63) | 0)]; g.fillRect(w - px, h - (r + 1) * rh, px, Math.ceil(rh)); }
    },
  };

  // Bouncing polygon trails, screensaver style.
  V.mystify = {
    name: 'Mystify', title: 'Mystify', icon: 'icon-shield',
    init(st, w, h) {
      st.p = [0, 1].map(i => ({ hue: i * 160 + Math.random() * 60, hist: [], pts: Array.from({ length: 4 }, () => ({ x: Math.random() * w, y: Math.random() * h, vx: Math.random() * 2 - 1, vy: Math.random() * 2 - 1 })) }));
      st.acc = 0; st.k = 0;
    },
    draw(st, g, w, h, A, x) {
      g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
      const spd = (0.12 + A.level * 0.6 + A.env.kick * 1.2) * Math.min(w, h) * x.dt * x.speed;
      const jump = A.env.kick > st.k + 0.3; st.k = A.env.kick;
      st.acc += x.dt;
      for (const P of st.p) {
        if (jump) P.hue += 70;
        for (const q of P.pts) {
          q.x += q.vx * spd; q.y += q.vy * spd;
          if (q.x < 0 || q.x > w) { q.vx *= -1; q.x = clamp(q.x, 0, w); }
          if (q.y < 0 || q.y > h) { q.vy *= -1; q.y = clamp(q.y, 0, h); }
        }
        if (st.acc > 0.035) { P.hist.unshift(P.pts.map(q => [q.x, q.y])); if (P.hist.length > 9) P.hist.pop(); }
        g.lineWidth = 1.5;
        P.hist.forEach((pts, i) => {
          g.strokeStyle = `hsla(${P.hue % 360},100%,${55 + A.env.hat * 25}%,${1 - i / 9})`;
          g.beginPath(); pts.forEach(([a, b], j) => j ? g.lineTo(a, b) : g.moveTo(a, b)); g.closePath(); g.stroke();
        });
      }
      if (st.acc > 0.035) st.acc = 0;
    },
  };

  return V;
})();
