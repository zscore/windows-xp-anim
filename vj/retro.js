// XP VJ — screen savers and accessories: more window contents in the same shape as viz.js
// ({ name, title, icon, init(st, w, h, g), draw(st, g, w, h, A, x) }). Loaded after aero.js, before vj.js.
// 3D Pipes, 3D Maze, Disk Defragmenter, Minesweeper, Bouncing Logo, Notepad, WordArt, Paint.
// Notepad and WordArt show the lines typed into the Text control (x.text).
(() => {
  const V = window.VIZ, TAU = Math.PI * 2;
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const rand = (a = 0, b = 1) => a + Math.random() * (b - a);
  const pick = a => a[Math.floor(Math.random() * a.length)];
  // A transient this frame? The envelopes jump up on a hit and then only decay. Returns the strength, or 0.
  const hit = (st, A, k) => { const v = A.env[k], p = st['e' + k] || 0; st['e' + k] = v; return v > p + 0.15 ? v : 0; };
  // True on the first frame of every beat (the beat clock runs with or without sound).
  const beat = (st, A) => { const b = Math.floor(A.beatPos); if (b === st.bt) return false; st.bt = b; return true; };
  const FONT = 'Tahoma, Verdana, sans-serif', MONO = '"Lucida Console", Monaco, monospace';

  // ---------- 3D Pipes: pipes grow through a lattice, drawn in an isometric view ----------
  const PIPE_COL = ['#e04040', '#3d8ee0', '#3cb84c', '#e0c832', '#b458d8', '#34c8c8', '#e88a34', '#d0d0d0'];
  const DIRS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  const PX = 10, PY = 6; // lattice: PX × PY × PX
  V.pipes = {
    name: '3D Pipes', title: '3D Pipes - Screen Saver', icon: 'icon-settings',
    init(st, w, h, g) { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); st.occ = new Set(); st.pipes = []; st.acc = 0; st.n = 0; st.fade = 0; st.col = Math.floor(rand(0, 8)); },
    draw(st, g, w, h, A, x) {
      const a = Math.min(w / 2 / (PX - 1), h / 2 / ((PX - 1) * 0.5 + (PY - 1) * 0.5)) * 1.3, r = a * 0.27;
      const P = p => [w / 2 + (p[0] - p[2]) * a, h / 2 + (p[0] + p[2] - (PX - 1)) * a * 0.5 - (p[1] - (PY - 1) / 2) * a];
      const key = p => p[0] + p[1] * 16 + p[2] * 256;
      const tube = (p, q, col, k = 1) => {
        const [ax, ay] = P(p), [bx, by] = P(q);
        g.lineCap = 'round';
        for (const [c, lw, o] of [[col, 2, 0], ['rgba(0,0,0,.45)', 2, 0], [col, 1.25, -0.16], ['rgba(255,255,255,.5)', 0.34, -0.42]]) {
          g.strokeStyle = c; g.lineWidth = r * lw * k; g.beginPath(); g.moveTo(ax + o * r * k, ay + o * r * k); g.lineTo(bx + o * r * k, by + o * r * k); g.stroke();
        }
      };
      const spawn = () => {
        for (let i = 0; i < 40; i++) {
          const p = [Math.floor(rand(0, PX)), Math.floor(rand(0, PY)), Math.floor(rand(0, PX))];
          if (!st.occ.has(key(p))) { st.occ.add(key(p)); st.n++; st.pipes.push({ p, d: pick(DIRS), col: PIPE_COL[st.col++ % 8] }); tube(p, p, st.pipes.at(-1).col, 1.5); return; }
        }
      };
      if (st.fade > 0) {
        g.fillStyle = 'rgba(0,0,0,.1)'; g.fillRect(0, 0, w, h); st.fade -= x.dt;
        if (st.fade <= 0) { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); st.occ.clear(); st.pipes = []; st.n = 0; }
        return;
      }
      if (!st.pipes.length) spawn();
      if (hit(st, A, 'kick') && st.pipes.length < 5) spawn();
      st.acc += x.dt * (7 + A.level * 26 + A.env.kick * 30) * x.speed;
      while (st.acc >= 1) {
        st.acc--;
        for (let i = st.pipes.length - 1; i >= 0; i--) {
          const pp = st.pipes[i], opts = (Math.random() < 0.62 ? [pp.d] : []).concat([...DIRS].sort(() => Math.random() - 0.5));
          let moved = false;
          for (const d of opts) {
            const q = [pp.p[0] + d[0], pp.p[1] + d[1], pp.p[2] + d[2]];
            if (q[0] < 0 || q[1] < 0 || q[2] < 0 || q[0] >= PX || q[1] >= PY || q[2] >= PX || st.occ.has(key(q))) continue;
            if (d !== pp.d && Math.random() < 0.55) tube(pp.p, pp.p, pp.col, 1.5); // ball joint on a turn
            tube(pp.p, q, pp.col); st.occ.add(key(q)); st.n++; pp.p = q; pp.d = d; moved = true; break;
          }
          if (!moved) { tube(pp.p, pp.p, pp.col, 1.5); st.pipes.splice(i, 1); }
        }
        if (st.n > PX * PY * PX * 0.36) { st.fade = 1.2; break; }
      }
    },
  };

  // ---------- 3D Maze: a ray-cast walk through brick corridors ----------
  function mazeGen(N) {
    const S = 2 * N + 1, m = new Uint8Array(S * S).fill(1), seen = new Uint8Array(N * N), stack = [[0, 0]];
    m[S + 1] = 0; seen[0] = 1;
    while (stack.length) {
      const [cx, cy] = stack[stack.length - 1];
      const opts = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([dx, dy]) => { const nx = cx + dx, ny = cy + dy; return nx >= 0 && ny >= 0 && nx < N && ny < N && !seen[ny * N + nx]; });
      if (!opts.length) { stack.pop(); continue; }
      const [dx, dy] = pick(opts), nx = cx + dx, ny = cy + dy;
      seen[ny * N + nx] = 1; m[(cy * 2 + 1 + dy) * S + cx * 2 + 1 + dx] = 0; m[(ny * 2 + 1) * S + nx * 2 + 1] = 0; stack.push([nx, ny]);
    }
    for (let i = 0; i < N * 2; i++) { // a few extra openings, so the walk does not only retrace dead ends
      const gx = 1 + Math.floor(rand(0, S - 2)), gy = 1 + Math.floor(rand(0, S - 2));
      if ((gx % 2) !== (gy % 2)) m[gy * S + gx] = 0;
    }
    return { m, S };
  }
  const MD = [[1, 0], [0, 1], [-1, 0], [0, -1]];
  V.maze = {
    name: '3D Maze', title: '3D Maze - Screen Saver', icon: 'icon-search',
    init(st, w, h) {
      Object.assign(st, mazeGen(9));
      st.lw = clamp(Math.round(w / 3), 80, 220); st.lh = Math.max(40, Math.round(st.lw * h / w));
      st.oc = document.createElement('canvas'); st.oc.width = st.lw; st.oc.height = st.lh; st.og = st.oc.getContext('2d');
      st.x = 1; st.y = 1; st.d = 0; st.ang = 0; st.mode = 'think'; st.u = 0; st.hue = 0; st.steps = 0;
      if (st.m[st.S + 2]) { st.d = 1; st.ang = Math.PI / 2; }
    },
    draw(st, g, w, h, A, x) {
      const { m, S, lw, lh, og } = st, free = (gx, gy) => gx >= 0 && gy >= 0 && gx < S && gy < S && !m[gy * S + gx];
      // walk: forward one square at a time, quarter turns at junctions
      let left = x.dt * A.bpm / 60 * 2 * (0.6 + 0.4 * x.speed) * (1 + A.env.kick * 0.6);
      for (let guard = 0; left > 0 && guard < 8; guard++) {
        if (st.mode === 'think') {
          const opts = [0, 1, 3].map(t => (st.d + t) % 4).filter(d => free(st.x + MD[d][0], st.y + MD[d][1]));
          const nd = !opts.length ? (st.d + 1) % 4 : opts.includes(st.d) && (opts.length === 1 || Math.random() < 0.55) ? st.d : pick(opts.filter(d => d !== st.d).concat(opts.length === 1 ? opts : []));
          if (nd === st.d) st.mode = 'move'; else { st.mode = 'turn'; st.td = nd; st.ta = st.ang + ((nd - st.d + 4) % 4 === 1 ? 1 : -1) * Math.PI / 2; st.a0 = st.ang; }
          st.u = 0;
        }
        const need = (1 - st.u) * (st.mode === 'turn' ? 0.6 : 1), use = Math.min(left, need);
        st.u += use / (st.mode === 'turn' ? 0.6 : 1); left -= use;
        if (st.u >= 0.9999) {
          if (st.mode === 'move') { st.x += MD[st.d][0]; st.y += MD[st.d][1]; if (++st.steps > 260) { Object.assign(st, mazeGen(9)); st.x = st.y = 1; st.steps = 0; } }
          else { st.d = st.td; st.ang = st.ta; }
          st.mode = 'think'; st.u = 0;
        }
      }
      const e = st.u * st.u * (3 - 2 * st.u);
      const px = st.x + 0.5 + (st.mode === 'move' ? MD[st.d][0] * st.u : 0), py = st.y + 0.5 + (st.mode === 'move' ? MD[st.d][1] * st.u : 0);
      const ang = st.mode === 'turn' ? st.a0 + (st.ta - st.a0) * e : st.ang;
      st.hue += x.dt * (0.05 + A.level * 0.4);
      const hue = (368 + Math.sin(st.hue) * 26 + A.env.snare * 40) % 360, hz = Math.round(lh / 2 + A.env.kick * lh * 0.05 + Math.sin(px * TAU + py * TAU) * lh * 0.012);
      const cg = og.createLinearGradient(0, 0, 0, lh);
      cg.addColorStop(0, `hsl(${(hue + 200) % 360},40%,${10 + A.bands.bass * 18}%)`); cg.addColorStop(0.5, '#000'); cg.addColorStop(0.5, '#1a1a1a'); cg.addColorStop(1, `hsl(${(hue + 30) % 360},25%,${30 + A.bands.mid * 18}%)`);
      og.fillStyle = cg; og.fillRect(0, 0, lw, lh);
      const dx = Math.cos(ang), dy = Math.sin(ang), plx = -dy * 0.7, ply = dx * 0.7;
      for (let c = 0; c < lw; c++) {
        const cx = 2 * c / lw - 1, rx = dx + plx * cx, ry = dy + ply * cx;
        let mx = Math.floor(px), my = Math.floor(py);
        const ddx = Math.abs(1 / rx), ddy = Math.abs(1 / ry), sx = rx < 0 ? -1 : 1, sy = ry < 0 ? -1 : 1;
        let sdx = (rx < 0 ? px - mx : mx + 1 - px) * ddx, sdy = (ry < 0 ? py - my : my + 1 - py) * ddy, side = 0;
        for (let i = 0; i < 64; i++) {
          if (sdx < sdy) { sdx += ddx; mx += sx; side = 0; } else { sdy += ddy; my += sy; side = 1; }
          if (!free(mx, my)) break;
        }
        const dist = Math.max(0.05, side ? sdy - ddy : sdx - ddx), lineH = lh / dist, y0 = hz - lineH / 2;
        let u = side ? px + dist * rx : py + dist * ry; u -= Math.floor(u);
        const lum = clamp((side ? 30 : 42) / (1 + dist * 0.28) + A.env.kick * 10, 4, 70);
        og.fillStyle = `hsl(${hue},18%,${lum * 0.55}%)`; og.fillRect(c, y0, 1, lineH); // mortar
        og.fillStyle = `hsl(${hue},62%,${lum}%)`;
        for (let k = 0; k < 4; k++) {
          const bu = (u * 2 + (k % 2) * 0.5) % 1;
          if (bu < 0.07) continue;
          og.fillRect(c, y0 + k * lineH / 4, 1, Math.max(1, lineH / 4 - Math.max(1, lineH * 0.03)));
        }
      }
      g.imageSmoothingEnabled = false; g.drawImage(st.oc, 0, 0, w, h);
    },
  };

  // ---------- Disk Defragmenter ----------
  const DF = ['#fff', '#e02020', '#2040d8', '#20a020'];
  V.defrag = {
    name: 'Disk Defragmenter', title: 'Disk Defragmenter', icon: 'icon-drive',
    init(st, w, h) {
      st.cs = clamp(Math.round(w / 60), 4, 14); st.bar = Math.max(16, Math.round(h * 0.16));
      st.cols = Math.max(4, Math.floor((w - 6) / st.cs)); st.rows = Math.max(2, Math.floor((h - st.bar - 6) / st.cs));
      const n = st.n = st.cols * st.rows; st.c = new Uint8Array(n); st.wt = new Float32Array(n).fill(-9);
      this.scramble(st);
    },
    scramble(st) {
      const n = st.n, lead = Math.floor(n * 0.08);
      for (let i = 0; i < n; i++) st.c[i] = i < lead ? 2 : Math.random() < 0.05 ? 3 : Math.random() < 0.55 ? 1 : 0;
      st.ptr = 0; st.tail = n - 1; st.acc = 0; st.done = 0; st.rd = -1; st.total = st.c.reduce((a, v) => a + (v === 1), 0) || 1; st.moved = 0;
    },
    draw(st, g, w, h, A, x) {
      const { cs, cols, rows, n, c } = st, ox = Math.floor((w - cols * cs) / 2), oy = 3;
      if (st.done) { if (beat(st, A) && --st.done <= 0) this.scramble(st); }
      else {
        st.acc += x.dt * (5 + A.level * 55 + A.env.kick * 110 + A.env.hat * 30) * x.speed;
        while (st.acc >= 1 && !st.done) {
          st.acc--;
          while (st.ptr < n && c[st.ptr] >= 2) st.ptr++;
          if (st.ptr >= n) { st.done = 5; break; }
          if (c[st.ptr] === 1) { c[st.ptr] = 2; st.wt[st.ptr] = x.t; st.moved++; continue; }
          while (st.tail > st.ptr && c[st.tail] !== 1) st.tail--;
          if (st.tail <= st.ptr) { st.done = 5; break; }
          c[st.tail] = 0; st.rd = st.tail; c[st.ptr] = 2; st.wt[st.ptr] = x.t; st.moved++;
        }
      }
      g.fillStyle = '#ece9d8'; g.fillRect(0, 0, w, h);
      g.fillStyle = '#808080'; g.fillRect(ox - 1, oy - 1, cols * cs + 1, rows * cs + 1);
      for (let i = 0; i < n; i++) {
        const age = x.t - st.wt[i];
        g.fillStyle = i === st.rd && !st.done ? '#20d8d8' : age < 0.25 ? '#f0e020' : DF[c[i]];
        g.fillRect(ox + (i % cols) * cs, oy + Math.floor(i / cols) * cs, cs - 1, cs - 1);
      }
      const by = oy + rows * cs + 3, bh = h - by - 3, pct = st.done ? 100 : Math.floor(st.moved / st.total * 100), fs = clamp(Math.round(bh * 0.42), 7, 18);
      g.fillStyle = '#fff'; g.fillRect(4, by + bh * 0.5, w - 8, bh * 0.5); g.strokeStyle = '#7f9db9'; g.lineWidth = 1; g.strokeRect(4.5, Math.round(by + bh * 0.5) + 0.5, w - 9, Math.floor(bh * 0.5) - 1);
      const chunk = Math.max(4, Math.round(bh * 0.4)), nch = Math.floor((w - 12) / (chunk + 2) * pct / 100);
      g.fillStyle = st.done && A.beatFrac() < 0.5 ? '#7be47d' : '#32b432';
      for (let i = 0; i < nch; i++) g.fillRect(6 + i * (chunk + 2), by + bh * 0.5 + 2, chunk, bh * 0.5 - 4);
      g.fillStyle = '#000'; g.font = `${fs}px ${FONT}`; g.textBaseline = 'top'; g.textAlign = 'left';
      g.fillText(st.done ? 'Defragmentation is complete for: (C:)' : `Defragmenting (C:)… ${pct}%   Moving file BASSLINE.WAV`, 5, by);
    },
  };

  // ---------- Minesweeper that plays itself: hats open squares, kicks open more, and every other game ends badly ----------
  const NUMC = ['', '#0000ff', '#008000', '#ff0000', '#000080', '#800000', '#008080', '#000', '#808080'];
  V.mines = {
    name: 'Minesweeper', title: 'Minesweeper', icon: 'icon-warning',
    init(st, w, h) {
      st.cs = clamp(Math.floor(Math.min(w / 14, h / 9.5)), 8, 48); st.top = Math.round(st.cs * 1.7);
      st.cols = Math.max(4, Math.floor((w - 8) / st.cs)); st.rows = Math.max(3, Math.floor((h - st.top - 8) / st.cs));
      st.games = st.games || 0; this.deal(st);
    },
    deal(st) {
      const n = st.cols * st.rows;
      st.mine = new Uint8Array(n); st.open = new Uint8Array(n); st.flag = new Uint8Array(n); st.cnt = new Uint8Array(n);
      st.nm = Math.max(1, Math.round(n * 0.15)); st.state = 'play'; st.hold = 0; st.boom = -1; st.safe = n - st.nm; st.opened = 0;
      st.lose = st.games++ % 2 === 1; st.loseAt = rand(0.45, 0.8);
      for (let k = 0; k < st.nm;) { const i = Math.floor(rand(0, n)); if (!st.mine[i]) { st.mine[i] = 1; k++; } }
      for (let i = 0; i < n; i++) st.cnt[i] = this.nb(st, i).reduce((a, j) => a + st.mine[j], 0);
    },
    nb(st, i) {
      const cx = i % st.cols, cy = Math.floor(i / st.cols), out = [];
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const nx = cx + dx, ny = cy + dy; if ((dx || dy) && nx >= 0 && ny >= 0 && nx < st.cols && ny < st.rows) out.push(ny * st.cols + nx); }
      return out;
    },
    reveal(st, i) {
      const q = [i];
      while (q.length) { const j = q.pop(); if (st.open[j] || st.mine[j]) continue; st.open[j] = 1; st.flag[j] = 0; st.opened++; if (!st.cnt[j]) q.push(...this.nb(st, j)); }
    },
    move(st) {
      const n = st.cols * st.rows, edge = [], any = [];
      for (let i = 0; i < n; i++) if (!st.open[i] && !st.mine[i]) { any.push(i); if (this.nb(st, i).some(j => st.open[j])) edge.push(i); }
      if (!any.length) return;
      if (!st.opened) { const z = any.filter(i => !st.cnt[i]); this.reveal(st, pick(z.length ? z : any)); return; }
      this.reveal(st, pick(edge.length ? edge : any));
    },
    draw(st, g, w, h, A, x) {
      const { cs, cols, rows, top } = st, n = cols * rows, ox = Math.floor((w - cols * cs) / 2), oy = top + Math.floor((h - top - rows * cs) / 2);
      const k = hit(st, A, 'kick'), ht = hit(st, A, 'hat'), sn = hit(st, A, 'snare'), bt = beat(st, A);
      if (st.state === 'play') {
        for (let i = (k ? 3 : 0) + (ht ? 1 : 0) + (bt ? 1 : 0); i > 0; i--) this.move(st);
        if (sn || bt) { const c = []; for (let i = 0; i < n; i++) if (st.mine[i] && !st.flag[i] && this.nb(st, i).some(j => st.open[j])) c.push(i); if (c.length) st.flag[pick(c)] = 1; }
        if (st.lose && (k || bt) && st.opened > st.safe * st.loseAt) { const c = []; for (let i = 0; i < n; i++) if (st.mine[i] && !st.flag[i]) c.push(i); if (c.length) { st.boom = pick(c); st.state = 'dead'; st.hold = 4; } }
        else if (st.opened >= st.safe) { st.state = 'win'; st.hold = 4; st.flag.set(st.mine); }
      } else if (bt && --st.hold <= 0) this.deal(st);
      g.fillStyle = '#c0c0c0'; g.fillRect(0, 0, w, h);
      const bevel = (bx, by, bw, bh, t, up) => {
        g.fillStyle = up ? '#fff' : '#808080'; g.fillRect(bx, by, bw, t); g.fillRect(bx, by, t, bh);
        g.fillStyle = up ? '#808080' : '#fff'; g.fillRect(bx, by + bh - t, bw, t); g.fillRect(bx + bw - t, by, t, bh);
      };
      const t = Math.max(1, Math.round(cs * 0.1));
      g.textAlign = 'center'; g.textBaseline = 'middle';
      for (let i = 0; i < n; i++) {
        const bx = ox + (i % cols) * cs, by = oy + Math.floor(i / cols) * cs, cx = bx + cs / 2, cy = by + cs / 2;
        const showMine = st.mine[i] && st.state === 'dead' && !st.flag[i];
        if (st.open[i] || showMine) {
          g.fillStyle = i === st.boom ? '#ff0000' : '#c0c0c0'; g.fillRect(bx, by, cs, cs); g.fillStyle = '#808080'; g.fillRect(bx, by, cs, 1); g.fillRect(bx, by, 1, cs);
          if (showMine) {
            g.fillStyle = '#000'; g.beginPath(); g.arc(cx, cy, cs * 0.26, 0, TAU); g.fill();
            g.strokeStyle = '#000'; g.lineWidth = Math.max(1, cs * 0.08); g.beginPath();
            for (let a = 0; a < 4; a++) { g.moveTo(cx - Math.cos(a * Math.PI / 4) * cs * 0.38, cy - Math.sin(a * Math.PI / 4) * cs * 0.38); g.lineTo(cx + Math.cos(a * Math.PI / 4) * cs * 0.38, cy + Math.sin(a * Math.PI / 4) * cs * 0.38); }
            g.stroke(); g.fillStyle = '#fff'; g.fillRect(cx - cs * 0.14, cy - cs * 0.14, cs * 0.1, cs * 0.1);
          } else if (st.cnt[i]) { g.fillStyle = NUMC[st.cnt[i]]; g.font = `bold ${Math.round(cs * 0.72)}px ${FONT}`; g.fillText(st.cnt[i], cx, cy + cs * 0.04); }
        } else {
          bevel(bx, by, cs, cs, t, true);
          if (st.flag[i]) {
            g.fillStyle = '#000'; g.fillRect(cx - cs * 0.04, cy - cs * 0.28, Math.max(1, cs * 0.08), cs * 0.56); g.fillRect(cx - cs * 0.24, cy + cs * 0.2, cs * 0.48, Math.max(1, cs * 0.1));
            g.fillStyle = '#ff0000'; g.beginPath(); g.moveTo(cx + cs * 0.04, cy - cs * 0.3); g.lineTo(cx - cs * 0.28, cy - cs * 0.12); g.lineTo(cx + cs * 0.04, cy + cs * 0.04); g.fill();
          }
        }
      }
      bevel(ox - t, oy - t, cols * cs + 2 * t, rows * cs + 2 * t, t, false);
      // top panel: mines left, the face, and the tempo
      const ph = top - 2 * t - 4, py = 3, lf = Math.round(ph * 0.78), led = (txt, lx, al) => {
        g.font = `bold ${lf}px ${MONO}`; const tw = g.measureText('000').width + 6, bx = al ? lx - tw : lx;
        g.fillStyle = '#000'; g.fillRect(bx, py + 2, tw, ph - 4); g.fillStyle = '#ff2020'; g.textAlign = 'center'; g.fillText(txt, bx + tw / 2, py + ph / 2 + 1);
      };
      bevel(ox - t, py - 1, cols * cs + 2 * t, ph + 2, t, false);
      led(String(Math.max(0, st.nm - st.flag.reduce((a, v) => a + v, 0))).padStart(3, '0'), ox + 3, false);
      led(String(Math.round(A.bpm)).padStart(3, '0'), ox + cols * cs - 3, true);
      const fx = w / 2, fy = py + ph / 2, fr = ph * 0.36;
      bevel(fx - ph / 2 + 1, py + 1, ph - 2, ph - 2, t, !(A.env.kick > 0.5));
      g.fillStyle = '#ffe000'; g.strokeStyle = '#000'; g.lineWidth = Math.max(1, fr * 0.12); g.beginPath(); g.arc(fx, fy, fr, 0, TAU); g.fill(); g.stroke();
      g.fillStyle = '#000';
      if (st.state === 'win') { g.fillRect(fx - fr * 0.7, fy - fr * 0.4, fr * 1.4, fr * 0.3); g.fillRect(fx - fr * 0.6, fy - fr * 0.4, fr * 0.5, fr * 0.5); g.fillRect(fx + fr * 0.1, fy - fr * 0.4, fr * 0.5, fr * 0.5); }
      else if (st.state === 'dead') { g.font = `bold ${Math.round(fr * 0.7)}px ${FONT}`; g.fillText('x', fx - fr * 0.36, fy - fr * 0.2); g.fillText('x', fx + fr * 0.36, fy - fr * 0.2); }
      else { g.beginPath(); g.arc(fx - fr * 0.35, fy - fr * 0.25, fr * 0.13, 0, TAU); g.arc(fx + fr * 0.35, fy - fr * 0.25, fr * 0.13, 0, TAU); g.fill(); }
      g.beginPath();
      if (st.state === 'dead') g.arc(fx, fy + fr * 0.65, fr * 0.4, Math.PI * 1.15, Math.PI * 1.85);
      else if (st.state === 'play' && A.env.kick > 0.5) g.arc(fx, fy + fr * 0.4, fr * 0.2, 0, TAU);
      else g.arc(fx, fy + fr * 0.1, fr * 0.5, Math.PI * 0.15, Math.PI * 0.85);
      g.stroke();
    },
  };

  // ---------- Bouncing Logo: changes colour on every wall, celebrates a corner ----------
  const logo = new Image();
  fetch('../assets/logo-window.svg').then(r => r.text()).then(t => { logo.src = 'data:image/svg+xml,' + encodeURIComponent(t.replace('<svg ', '<svg width="196" height="182" ')); }).catch(() => {});
  V.logo = {
    name: 'Bouncing Logo', title: 'Bouncing Logo - Screen Saver', icon: 'logo-window',
    init(st, w, h, g) { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); st.x = w * rand(0.3, 0.6); st.y = h * rand(0.3, 0.6); st.vx = pick([-1, 1]); st.vy = pick([-1, 1]); st.hue = 0; st.corner = 0; st.hits = 0; },
    draw(st, g, w, h, A, x) {
      const lh = Math.min(w * 0.3, h * 0.42) * (1 + A.env.kick * 0.14), lw = lh * 196 / 182, v = Math.min(w, h) * (0.32 + A.level * 0.5 + A.env.kick * 0.5) * x.speed * x.dt;
      st.x += st.vx * v * 1.15; st.y += st.vy * v;
      let hx = false, hy = false;
      if (st.x < 0) { st.x = 0; st.vx = 1; hx = true; } else if (st.x > w - lw) { st.x = Math.max(0, w - lw); st.vx = -1; hx = true; }
      if (st.y < 0) { st.y = 0; st.vy = 1; hy = true; } else if (st.y > h - lh) { st.y = Math.max(0, h - lh); st.vy = -1; hy = true; }
      if (hx || hy) { st.hue = (st.hue + 67) % 360; st.hits++; }
      if (hx && hy) st.corner = 1;
      st.corner = Math.max(0, st.corner - x.dt * 0.8);
      g.fillStyle = `rgba(0,0,0,${0.3 - A.level * 0.2})`; g.fillRect(0, 0, w, h);
      if (st.corner > 0) { g.fillStyle = `hsla(${st.hue},100%,60%,${st.corner * 0.5})`; g.fillRect(0, 0, w, h); }
      if (!logo.complete || !logo.naturalWidth) return;
      g.filter = `hue-rotate(${st.hue}deg) saturate(${(1.2 + A.env.snare).toFixed(2)})`;
      g.drawImage(logo, st.x, st.y, lw, lh); g.filter = 'none';
    },
  };

  // ---------- Notepad: types the Text lines, faster when the music is busier ----------
  const NOTE_DEF = ['Dear diary,', 'The bass dropped again today.', 'I have made 47 new folders.', 'None of them contain the snare.', 'The hourglass will not stop spinning.', '', 'Please do not turn off your computer.'];
  V.notepad = {
    name: 'Notepad', title: 'Untitled - Notepad', icon: 'icon-notepad',
    init(st) { st.doc = ['']; st.li = 0; st.ci = 0; st.acc = 0; st.src = ''; },
    draw(st, g, w, h, A, x) {
      const lines = x.text && x.text.length ? x.text : NOTE_DEF, key = lines.join('\n');
      if (key !== st.src) { st.src = key; st.doc = ['']; st.li = 0; st.ci = 0; }
      const fs = clamp(Math.round(h / 10), 9, 34), lhh = Math.round(fs * 1.3), mg = Math.round(fs * 0.5);
      g.font = `${fs}px ${MONO}`; g.textBaseline = 'top'; g.textAlign = 'left';
      const cw = g.measureText('M').width, maxc = Math.max(4, Math.floor((w - mg * 2) / cw)), maxr = Math.max(1, Math.floor((h - mg) / lhh));
      st.acc += x.dt * (5 + A.level * 26) * x.speed + (hit(st, A, 'hat') ? 2 : 0) + (hit(st, A, 'snare') ? 3 : 0);
      while (st.acc >= 1) {
        st.acc--;
        const src = lines[st.li % lines.length] || '';
        if (st.ci >= src.length) { st.doc.push(''); st.li++; st.ci = 0; st.acc -= 3; } // a little pause at the end of a line
        else {
          const ch = src[st.ci++], cur = st.doc[st.doc.length - 1];
          if (cur.length >= maxc) { const sp = cur.lastIndexOf(' '); if (ch !== ' ' && sp > 0) { st.doc[st.doc.length - 1] = cur.slice(0, sp); st.doc.push(cur.slice(sp + 1) + ch); } else st.doc.push(ch === ' ' ? '' : ch); }
          else st.doc[st.doc.length - 1] = cur + ch;
        }
        while (st.doc.length > maxr) st.doc.shift();
      }
      g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
      const last = st.doc.length - 1, cur = st.doc[last], sel = A.env.kick > 0.35 ? cur.length - (cur.trimEnd().lastIndexOf(' ') + 1) : 0;
      st.doc.forEach((ln, i) => {
        g.fillStyle = '#000'; g.fillText(ln, mg, mg + i * lhh);
        if (i === last && sel > 0) { const sx = mg + (ln.length - sel) * cw; g.fillStyle = '#316ac5'; g.fillRect(sx, mg + i * lhh - 1, sel * cw, lhh); g.fillStyle = '#fff'; g.fillText(ln.slice(-sel), sx, mg + i * lhh); }
      });
      if (A.beatFrac() < 0.5) { g.fillStyle = '#000'; g.fillRect(mg + cur.length * cw + 1, mg + last * lhh, Math.max(1, Math.round(fs * 0.09)), fs); }
    },
  };

  // ---------- WordArt: one Text line at a time, in the loud styles of an office suite from 1997 ----------
  // Settings come from the WordArt controls (x.wa): style, motion, entrance, timing, size, wiggle, speed, pulse, depth, background.
  const WA_DEF = ['XP VJ', 'TURN IT UP', 'NOT RESPONDING', 'PLEASE WAIT', 'MY MUSIC'];
  const WA_STYLE = [
    { stops: ['#ff2a2a', '#ffd400', '#33d433', '#2a7bff', '#b03aff'], ext: '#3a2a6a', line: '#201040', bg: ['#0a1440', '#000'] },
    { stops: ['#fffbd0', '#ffd23a', '#c87800'], ext: '#5a3200', line: '#3a2000', bg: ['#402000', '#0a0500'] },
    { stops: ['#f4fbff', '#6ab4ff', '#0a2a9a'], ext: '#04104a', line: '#020830', bg: ['#b8d8f8', '#3a6ab8'] },
    { stops: ['#ffd0f4', '#ff4ac0', '#7a1aa8'], ext: '#3a0a50', line: '#28063a', bg: ['#102a2a', '#000'] },
    { stops: ['#e8ffe0', '#58e03a', '#0a6a1a'], ext: '#04300a', line: '#021a06', bg: ['#f8f8f0', '#c8c8b8'] },
    { stops: ['#fff6a0', '#ff9a1a', '#e01a00', '#600000'], ext: '#2a0000', line: '#180000', bg: ['#200000', '#000'] },
    { stops: ['#ffffff', '#c8f4ff', '#4ac0e8', '#1a5a9a'], ext: '#0a2a4a', line: '#06182a', bg: ['#e8f8ff', '#8ab8d8'] },
    { stops: ['#ffffff', '#a0a0a0', '#202020'], ext: '#000', line: '#000', bg: ['#606060', '#101010'] },
  ];
  const WA_BG = { black: ['#000', '#000'], white: ['#fff', '#fff'], xp: ['#3a7ae0', '#0a2a8a'] };
  const WA_X = { style: 'cycle', motion: 'auto', enter: 'pop', every: 4, order: 'seq', size: 1, amp: 1, speed: 1, pulse: 1, depth: 1, bg: 'style', hue: false };
  V.wordart = {
    name: 'WordArt', title: 'WordArt Gallery', icon: 'icon-document',
    init(st) { st.slot = null; st.style = Math.floor(rand(0, WA_STYLE.length)); st.i = 0; st.pop = 0; st.age = 0; st.hue = 0; st.n = 0; },
    draw(st, g, w, h, A, x) {
      const W = { ...WA_X, ...(x.wa || {}) };
      const lines = (x.text || []).filter(s => s.trim()), src = lines.length ? lines : WA_DEF;
      const slot = Math.floor(A.beatPos / Math.max(1, W.every));
      if (slot !== st.slot) {
        const first = st.slot === null; st.slot = slot;
        if (!first) st.i = W.order === 'shuffle' && src.length > 1 ? (st.i + 1 + Math.floor(rand(0, src.length - 1))) % src.length : (st.i + 1) % src.length;
        if (W.style === 'cycle') st.style = (st.style + 1) % WA_STYLE.length;
        else if (W.style === 'random') st.style = (st.style + 1 + Math.floor(rand(0, WA_STYLE.length - 1))) % WA_STYLE.length;
        st.pop = 1; st.age = 0; st.n++;
      }
      if (W.style !== 'cycle' && W.style !== 'random') st.style = clamp(+W.style || 0, 0, WA_STYLE.length - 1);
      st.pop = Math.max(0, st.pop - x.dt * 4); st.age += x.dt;
      if (W.hue && hit(st, A, 'kick')) st.hue = (st.hue + rand(40, 120)) % 360;
      const S = WA_STYLE[st.style], text = src[st.i % src.length].trim().slice(0, 40), t = x.t * W.speed * x.speed;
      const bgc = WA_BG[W.bg] || S.bg, bg = g.createLinearGradient(0, 0, 0, h); bg.addColorStop(0, bgc[0]); bg.addColorStop(1, bgc[1]); g.fillStyle = bg; g.fillRect(0, 0, w, h);
      let fs = h * 0.5; g.font = `900 ${fs}px Impact, "Arial Black", sans-serif`;
      const tw0 = g.measureText(text).width || 1; fs = Math.min(fs, fs * w * 0.84 / tw0) * W.size; g.font = `900 ${fs}px Impact, "Arial Black", sans-serif`;
      g.textBaseline = 'middle'; g.textAlign = 'center'; g.lineJoin = 'round';
      const chars = [...text], widths = chars.map(ch => g.measureText(ch).width), tw = widths.reduce((a, b) => a + b, 0);
      const sc = 1 + (A.env.kick * 0.16 + (W.enter === 'pop' ? st.pop * 0.25 : 0)) * W.pulse;
      const fill = g.createLinearGradient(0, -fs * 0.42, 0, fs * 0.42); S.stops.forEach((c, i) => fill.addColorStop(i / (S.stops.length - 1), c));
      const amp = fs * (0.1 + A.bands.bass * 0.16) * W.amp, ext = Math.round(fs * 0.09 * W.depth);
      const motion = W.motion === 'auto' ? (st.n % 2 ? 'wave' : 'arch') : W.motion;
      // entrance: how much of the line is in, and per-letter offsets while it arrives
      const beatLen = 60 / Math.max(40, A.bpm || 120), inDur = Math.min(beatLen * Math.max(1, W.every) * 0.5, 0.6);
      const prog = W.enter === 'none' || W.enter === 'pop' ? 1 : clamp(st.age / inDur);
      const shown = W.enter === 'type' ? Math.ceil(prog * chars.length) : chars.length;
      let zs = 1; if (W.enter === 'zoom') { const e = 1 - Math.pow(1 - prog, 3); zs = 0.05 + e * 0.95; }
      if (W.hue && st.hue) g.filter = `hue-rotate(${st.hue}deg)`;
      g.save(); g.translate(w / 2, h / 2); g.scale(sc * zs, sc * zs); if (W.enter === 'zoom') g.rotate((1 - prog) * -1.2);
      let cx = -tw / 2;
      chars.forEach((ch, i) => {
        const cw = widths[i], u = tw ? (cx + cw / 2) / tw : 0; // −0.5 … 0.5 across the word
        if (i >= shown) { cx += cw; return; }
        let y = 0, rot = 0, dx = 0, sy = 1;
        if (motion === 'wave') { y = Math.sin(i * 0.55 + t * 3.2) * amp; rot = Math.cos(i * 0.55 + t * 3.2) * 0.1 * W.amp; }
        else if (motion === 'arch') { y = (u * u * 4 - 0.33) * amp * 1.6 + Math.sin(t * 2 + i * 0.3) * amp * 0.25; rot = u * 0.5 * Math.min(1.5, W.amp); }
        else if (motion === 'bounce') { const ph = (A.beatPos * Math.max(0.25, W.speed) + i * 0.12) % 1; y = -Math.abs(Math.sin(ph * Math.PI)) * amp * 1.8 + amp * 0.6; sy = 1 + Math.max(0, 0.25 - ph) * 1.2 * W.amp; }
        else if (motion === 'spin') { rot = Math.sin(t * 1.8 + i * 0.4) * Math.PI * 0.35 * W.amp; y = Math.sin(t * 2.4 + i * 0.6) * amp * 0.4; }
        else if (motion === 'jitter') { const s = W.amp * fs * (0.03 + A.level * 0.08); dx = rand(-s, s); y = rand(-s, s); rot = rand(-0.12, 0.12) * W.amp; }
        else if (motion === 'circle') { const a = t * 2.6 + i * 0.7; dx = Math.cos(a) * amp * 0.5; y = Math.sin(a) * amp * 0.6; rot = Math.cos(a) * 0.08 * W.amp; }
        if (W.enter === 'drop') { const d = clamp(prog * 1.6 - i / Math.max(1, chars.length) * 0.6), e = 1 - Math.pow(1 - d, 3); y -= (1 - e) * h * 0.9; }
        g.save(); g.translate(cx + cw / 2 + dx, y); g.rotate(rot); g.scale(1, sy * (1 + A.env.snare * 0.2 * W.pulse));
        if (ext > 0) { g.fillStyle = S.ext; for (let k = ext; k > 0; k--) g.fillText(ch, k, k); }
        g.strokeStyle = S.line; g.lineWidth = Math.max(1.5, fs * 0.045); g.strokeText(ch, 0, 0);
        g.fillStyle = fill; g.fillText(ch, 0, 0);
        g.restore(); cx += cw;
      });
      g.restore(); g.filter = 'none';
    },
  };

  // ---------- Paint: the brush follows the music; snares change colour, kicks stamp shapes ----------
  const PAL = ['#000000', '#808080', '#800000', '#808000', '#008000', '#008080', '#000080', '#800080', '#ffffff', '#c0c0c0', '#ff0000', '#ffff00', '#00ff00', '#00ffff', '#0000ff', '#ff00ff', '#ff8040', '#8000ff', '#ff0080', '#40c0ff'];
  V.paint = {
    name: 'Paint', title: 'untitled - Paint', icon: 'icon-image',
    init(st, w, h) {
      st.tw = clamp(Math.round(w * 0.085), 14, 46); st.ph = clamp(Math.round(h * 0.11), 10, 30);
      st.oc = document.createElement('canvas'); st.oc.width = Math.max(8, w - st.tw); st.oc.height = Math.max(8, h - st.ph); st.og = st.oc.getContext('2d');
      st.og.fillStyle = '#fff'; st.og.fillRect(0, 0, st.oc.width, st.oc.height);
      st.c = 10; st.ph0 = rand(0, 9); st.tool = 7; st.lx = null; st.beats = 0; st.a = rand(0.7, 1.3); st.b = rand(1.1, 1.9);
    },
    draw(st, g, w, h, A, x) {
      const og = st.og, W = st.oc.width, H = st.oc.height, t = x.t * x.speed + st.ph0;
      const k = hit(st, A, 'kick'), sn = hit(st, A, 'snare'), ht = hit(st, A, 'hat');
      if (beat(st, A) && ++st.beats % 16 === 0) { og.fillStyle = pick(['#ffffff', '#ffffff', '#ffffd8', '#d8f0ff', '#000000']); og.fillRect(0, 0, W, H); st.tool = 3; st.lx = null; }
      const wv = A.wave[Math.floor(rand(0, 512))] || 0;
      const bx = W / 2 + Math.cos(t * st.a * 1.6) * W * (0.3 + A.bands.mid * 0.12) + Math.cos(t * 4.3) * W * 0.07, by = H / 2 + Math.sin(t * st.b * 1.6) * H * (0.28 + A.bands.bass * 0.1) + wv * H * 0.25;
      if (sn) { st.c = (st.c + 1 + Math.floor(rand(0, 5))) % PAL.length; st.tool = pick([6, 7, 8]); }
      og.lineCap = og.lineJoin = 'round';
      if (st.lx != null) { og.strokeStyle = PAL[st.c]; og.lineWidth = 1.5 + A.bands.bass * Math.max(2, W * 0.012); og.beginPath(); og.moveTo(st.lx, st.ly); og.lineTo(bx, by); og.stroke(); }
      st.lx = bx; st.ly = by;
      if (k) {
        const s = Math.min(W, H) * (0.05 + k * 0.1), c2 = PAL[(st.c + 5) % PAL.length]; st.tool = pick([12, 13, 14, 15]);
        og.strokeStyle = PAL[st.c]; og.fillStyle = c2; og.lineWidth = Math.max(1, W * 0.006); og.beginPath();
        if (st.tool % 2) og.ellipse(bx, by, s, s * 0.7, 0, 0, TAU); else og.rect(bx - s, by - s * 0.7, s * 2, s * 1.4);
        if (Math.random() < 0.35) og.fill(); og.stroke();
      }
      if (ht) { og.fillStyle = PAL[st.c]; for (let i = 0; i < 26; i++) { const a = rand(0, TAU), r = Math.sqrt(Math.random()) * Math.min(W, H) * 0.07; og.fillRect(bx + Math.cos(a) * r, by + Math.sin(a) * r, 1.5, 1.5); } st.tool = 9; }
      g.fillStyle = '#c0c0c0'; g.fillRect(0, 0, w, h);
      g.drawImage(st.oc, st.tw, 0);
      g.strokeStyle = '#000'; g.lineWidth = 1; const cs = Math.max(4, W * 0.025); g.beginPath(); g.moveTo(st.tw + bx - cs, by); g.lineTo(st.tw + bx + cs, by); g.moveTo(st.tw + bx, by - cs); g.lineTo(st.tw + bx, by + cs); g.stroke();
      // tool box: 2 × 8 buttons, the current tool pressed in
      const bs = Math.floor((st.tw - 4) / 2);
      for (let i = 0; i < 16; i++) {
        const tx = 2 + (i % 2) * bs, ty = 2 + Math.floor(i / 2) * bs, on = i === st.tool;
        if (ty + bs > H) break;
        g.fillStyle = on ? '#fff' : '#c0c0c0'; g.fillRect(tx, ty, bs - 1, bs - 1);
        g.fillStyle = on ? '#808080' : '#fff'; g.fillRect(tx, ty, bs - 1, 1); g.fillRect(tx, ty, 1, bs - 1);
        g.fillStyle = on ? '#fff' : '#808080'; g.fillRect(tx, ty + bs - 2, bs - 1, 1); g.fillRect(tx + bs - 2, ty, 1, bs - 1);
        g.fillStyle = '#404040'; const q = bs * 0.28, mx = tx + bs / 2 - 0.5, my = ty + bs / 2 - 0.5; // a hint of an icon
        if (i % 4 === 0) g.fillRect(mx - q, my - q, q * 2, q * 2 * 0.2); else if (i % 4 === 1) { g.beginPath(); g.arc(mx, my, q * 0.8, 0, TAU); g.fill(); }
        else if (i % 4 === 2) { g.beginPath(); g.moveTo(mx - q, my + q); g.lineTo(mx + q, my - q); g.lineTo(mx + q * 0.4, my - q); g.lineTo(mx - q, my + q * 0.4); g.fill(); } else g.fillRect(mx - q * 0.3, my - q, q * 0.6, q * 2);
      }
      // colour box
      const ps = Math.floor((st.ph - 4) / 2), px0 = st.tw + ps * 2 + 8;
      g.fillStyle = PAL[(st.c + 5) % PAL.length]; g.fillRect(st.tw + ps * 0.7, H + 2 + ps * 0.7, ps * 1.2, ps * 1.2);
      g.fillStyle = PAL[st.c]; g.fillRect(st.tw + 2, H + 3, ps * 1.2, ps * 1.2); g.strokeStyle = '#000'; g.strokeRect(st.tw + 2.5, H + 3.5, ps * 1.2, ps * 1.2);
      for (let i = 0; i < PAL.length; i++) {
        const cx = px0 + Math.floor(i / 2) * ps, cy = H + 2 + (i % 2) * ps;
        if (cx + ps > w) break;
        g.fillStyle = '#808080'; g.fillRect(cx, cy, ps - 1, ps - 1); g.fillStyle = PAL[i]; g.fillRect(cx + 1, cy + 1, ps - 2, ps - 2);
      }
    },
  };
})();
