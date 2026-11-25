// XP VJ — shows: bigger pieces that live in a window and come with their own perform controls.
// Loaded after viz.js / aero.js and before the show modules (vj/shows/*.js) and vj.js.
//
// A show is a window content (same shape as viz.js: init + draw into the window's 2D canvas) plus a
// description of what can be played on it. The host half of this file (SHOWS.host, called from vj.js) turns
// that description into panel rows, in-window menus, trigger-matrix rows, modulation rows, MIDI targets and
// keyboard shortcuts, and saves the values with the project.
//
//   SHOWS.register({
//     key: 'storm',                      // id; also the key in window.VIZ
//     name: 'Storm',                     // short name (taskbar, lists)
//     title: 'storm.scr',                // window title
//     icon: 'icon-warning',              // assets/<icon>.svg
//     desc: 'One line for the Start menu',
//     hires: true,                       // optional: the window canvas is not halved by the "Pixelated" setting
//
//     params: {                          // KNOBS AND SWITCHES. Live values are in def.P[key]; read them every frame.
//       rate:  { label: 'Strike rate', min: 0, max: 1, step: 0.01, def: 0.3, fmt: v => Math.round(v * 100) + '%', menu: 'Storm' },
//       look:  { label: 'Look', options: { night: 'Night', day: 'Day' }, def: 'night', menu: 'View' },   // options may be a function
//       rain:  { label: 'Rain', bool: true, def: false, menu: 'View' },
//     },                                 // menu: which in-window menu the control also appears in (optional)
//
//     acts: {                            // BUTTONS. run(s) with strength s in 0..1. With off() it is a hold (press / release).
//       strike: { label: 'Lightning strike', short: 'Strike', run(s) {}, key: 'F1' },   // key: keyboard shortcut (F1–F12 are free; letters, digits and most punctuation are taken)
//     },
//
//     pads: { A: [...8 act keys], B: [...] },   // optional: what MPK pad banks A / B play while this show has the floor
//     knobs: [...8 param keys], knobsOn() {},   // optional: what MPK knobs 1..8 play then (knobsOn: return false to give them back)
//
//     mods: {                            // AUDIO-DRIVEN AMOUNTS. def.M[key] is set every frame (0 = idle, about 0..1.5).
//       glow: ['Storm glow', 'kick', 0.5],   // [label, default source, default amount]
//     },
//
//     init(st, w, h, g) {},              // st is reset when the window is resized or its content changes
//     draw(st, g, w, h, A, x) {},        // A: AudioEngine; x: { dt, t, speed, stage }
//     frame(dt, A, live) {},             // optional: once per frame before any window draws; live = some window or wallpaper shows it
//     wall: { name: 'Storm', draw(g, w, h, A, x) {} },          // optional: can be the desktop wallpaper (640×360 2D canvas)
//     overlay: { w: 320, h: 180, draw(g, w, h, A, x) {} },      // optional: a canvas over the whole stage; return true while it has anything on it
//   });
//
// def.P and def.M are created by register() and stay the same objects for the life of the page.
// SHOWS.env is what the host offers back (filled in at boot; the stubs here keep modules working alone).
// SHOWS.on / SHOWS.emit is a small bus so shows can react to each other (a strike can surge the power line).
window.SHOWS = (() => {
  const list = {}, ls = {};
  const SHOWS = {
    list,
    register(def) {
      def.P = {}; def.M = {};
      for (const [k, p] of Object.entries(def.params || {})) def.P[k] = p.def;
      for (const k in def.mods || {}) def.M[k] = 0;
      list[def.key] = def; window.VIZ[def.key] = def;
      return def;
    },
    on(n, f) { (ls[n] = ls[n] || []).push(f); },
    emit(n, ...a) { (ls[n] || []).forEach(f => { try { f(...a); } catch (e) { console.error(e); } }); },
    opts(p) { return typeof p.options === 'function' ? p.options() : p.options; },
    env: {
      SW: 1280, SH: 720, DH: 690,
      // Visible windows, in stage coordinates: [{ x, y, w, h, key, hit(s) }]. hit(s) makes that window jump.
      targets: () => [],
      // Things that can be drawn with drawImage / used as a texture: [{ key, name, el }] (webcam, loaded videos, the desktop).
      sources: () => [],
      // The desktop's ghost cursors, in stage coordinates: [{ x, y, click }] (click jumps to 1 on a click, then decays). Empty in manual mode.
      cursors: () => [],
      flash() {}, shake() {}, invert() {}, status() {},
    },
  };

  // ---------- host: everything vj.js needs to make the shows playable ----------
  // vj.js calls these at fixed points (search it for "SHOWS.host"). C is the bundle of its internals handed over at boot.
  let C = null;
  const defs = () => Object.values(list);
  const id = (d, k) => `${d.key}.${k}`;
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const fmt = (p, v) => (p.fmt ? p.fmt(v) : (+v).toFixed(2));
  const file = d => d.title.split(' - ')[0];
  const isHold = a => typeof a.off === 'function';
  const kind = p => (p.bool ? 'bool' : p.options ? 'opt' : 'num');
  const snap = (p, v) => { const s = p.step || 0.01, q = Math.round((v - p.min) / s) * s + p.min; return Math.min(p.max, Math.max(p.min, +q.toFixed(6))); };
  const fsOf = d => document.getElementById('fs-show-' + d.key) || C?.$('fs-show-' + d.key);
  const wallOf = k => (typeof k === 'string' && k.startsWith('show:') && list[k.slice(5)]?.wall ? list[k.slice(5)] : null);
  const fire = (a, s = 1) => { a.run(s); if (isHold(a) && C) C.later(C.A.beatLen() * 2, () => a.off()); }; // a hold played from a click lasts two beats
  const fieldsets = {};
  // The show's buttons, grouped the way the MPK pads play them (bank A, bank B), then any the pads don't reach.
  const actBtn = (k, a) => `<button class="xp-button${isHold(a) ? ' hold' : ''}" data-sa="${k}" title="${esc(a.label)}${isHold(a) ? ' (hold)' : ''}">${esc(a.short || a.label)}${a.key ? `<kbd>${esc(a.key)}</kbd>` : ''}</button>`;
  const actRows = (d, acts) => {
    if (!acts.length) return '';
    const row = ks => `<div class="row sacts">${ks.map(k => actBtn(k, d.acts[k])).join('')}</div>`;
    if (!d.pads) return row(acts.map(([k]) => k));
    const A = (d.pads.A || []).filter(k => d.acts[k]), B = (d.pads.B || []).filter(k => d.acts[k]), rest = acts.map(([k]) => k).filter(k => !A.includes(k) && !B.includes(k));
    return (A.length ? `<div class="sgrp pads">Pads, bank A</div>${row(A)}` : '') + (B.length ? `<div class="sgrp pads">Pads, bank B</div>${row(B)}` : '') + (rest.length ? `<div class="sgrp pads">More</div>${row(rest)}` : '');
  };

  const host = {
    _seen: {},
    // Called while vj.js builds its tables: mods and hit actions join the matrices, and each show gets an (empty)
    // fieldset in the panel so it can become a utility window like the rest of the controls.
    tables(MODS, ACTS) {
      const pbody = document.querySelector('#panel .pbody'), before = pbody?.querySelector('#fs-trig');
      for (const d of defs()) {
        for (const [k, m] of Object.entries(d.mods || {})) MODS[id(d, k)] = [m[0], m[1], m[2], d.name + ' show'];
        for (const [k, a] of Object.entries(d.acts || {})) if (!isHold(a)) ACTS[id(d, k)] = `${d.name}: ${a.label}`;
        const fs = fieldsets[d.key] = document.createElement('fieldset'); fs.id = 'fs-show-' + d.key; fs.className = 'showfs'; fs.innerHTML = `<legend>${esc(d.name)}</legend>`;
        pbody?.insertBefore(fs, before || null);
      }
    },
    acts(ACT) { for (const d of defs()) for (const [k, a] of Object.entries(d.acts || {})) if (!isHold(a)) ACT[id(d, k)] = s => a.run(s); },
    utils(UTILS) { for (const d of defs()) UTILS['show-' + d.key] = { title: d.name, icon: d.icon, desc: d.desc || 'Show controls', fs: ['fs-show-' + d.key], w: 380, h: 500 }; },
    folders(FOLDERS) {
      FOLDERS.shows = { title: 'My Shows', icon: 'icon-folder-open', items: () => [
        ...defs().map(d => ({ icon: d.icon, label: file(d), run: () => C.openContent(d.key) })),
        ...defs().map(d => ({ icon: 'icon-settings', label: d.name + ' controls', run: () => C.openUtil('show-' + d.key) }))] };
      const root = FOLDERS.root.items;
      FOLDERS.root.items = () => { const it = root(); it.splice(1, 0, { icon: 'icon-folder-open', label: 'My Shows', go: 'shows' }); return it; };
    },
    // Saved values: S.show[key] = { param: value }.
    defaults: () => Object.fromEntries(defs().map(d => [d.key, Object.fromEntries(Object.entries(d.params || {}).map(([k, p]) => [k, p.def]))])),
    merge(saved) {
      const o = host.defaults();
      for (const d of defs()) for (const [k, p] of Object.entries(d.params || {})) {
        const v = saved?.[d.key]?.[k]; if (v == null) continue;
        if (p.bool) o[d.key][k] = !!v;
        else if (p.options) { if (typeof p.options === 'function' ? typeof v === 'string' : v in p.options) o[d.key][k] = v; }
        else if (typeof v === 'number' && isFinite(v)) o[d.key][k] = Math.min(p.max, Math.max(p.min, v));
      }
      return o;
    },
    // After a project loads: the shows' live value objects become the saved ones.
    bind(S) {
      if (!S.show) S.show = host.defaults();
      for (const d of defs()) { Object.assign(d.P, S.show[d.key]); S.show[d.key] = d.P; }
      if (typeof S.wall === 'string' && S.wall.startsWith('show:') && !wallOf(S.wall)) S.wall = 'bliss';
    },
    set(d, k, v, from) {
      if (d.P[k] === v) return;
      d.P[k] = v; host.syncP(d, k);
      if (C) { C.save(); if (from !== 'menu') C.fillWinMenu(); }
    },
    step(d, k, dir = 1) { const o = Object.keys(SHOWS.opts(d.params[k])); host.set(d, k, o[(o.indexOf(d.P[k]) + dir + o.length) % o.length]); },
    syncP(d, k) {
      const p = d.params[k], v = d.P[k];
      for (const el of fieldsets[d.key]?.querySelectorAll(`[data-sp="${k}"]`) || []) {
        if (p.bool) el.checked = !!v;
        else if (p.options) { if (el.value !== v) { host.fillOpts(el, p); el.value = v; } }
        else { el.value = v; if (el.nextElementSibling) el.nextElementSibling.textContent = fmt(p, v); }
      }
    },
    fillOpts(sel, p) { sel.innerHTML = Object.entries(SHOWS.opts(p)).map(([o, n]) => `<option value="${esc(o)}">${esc(n)}</option>`).join(''); },
    sync() {
      for (const d of defs()) {
        for (const k in d.params || {}) host.syncP(d, k);
        const c = fieldsets[d.key]?.querySelector('[data-swall]'); if (c && C) c.checked = C.S().wall === 'show:' + d.key;
      }
    },
    // In-window menu bar: one menu per `menu` name, plus Perform with every button.
    menus(key) {
      const d = list[key], groups = {};
      for (const [k, p] of Object.entries(d.params || {})) (groups[p.menu || 'Options'] = groups[p.menu || 'Options'] || []).push([k, p]);
      const ms = Object.entries(groups).map(([t, ps]) => ({ t, items: () => {
        const out = [];
        ps.forEach(([k, p]) => {
          if (p.bool) out.push({ label: p.label, on: !!d.P[k], run: () => host.set(d, k, !d.P[k]) });
          else if (p.options) {
            if (out.length && !out.at(-1).sep) out.push({ sep: 1 });
            for (const [o, n] of Object.entries(SHOWS.opts(p))) out.push({ label: n, on: d.P[k] === o, run: () => host.set(d, k, o) });
            out.push({ sep: 1 });
          } else out.push({ label: p.label, min: p.min, max: p.max, step: p.step, fmt: v => fmt(p, v), get: () => d.P[k], set: v => host.set(d, k, v, 'menu') });
        });
        while (out.length && out.at(-1).sep) out.pop();
        return out;
      } }));
      const acts = Object.values(d.acts || {});
      if (acts.length) ms.push({ t: 'Perform', items: () => acts.map(a => ({ label: a.label + (isHold(a) ? ' (hold)' : '') + (a.key ? `   ${a.key === ' ' ? 'Space' : a.key}` : ''), run: () => fire(a) })) });
      return ms.length ? ms : null;
    },
    // MIDI targets: every number is a knob, every choice is a knob plus a "next" button, every switch and hold is a pad or key.
    midi(MT, perf) {
      for (const d of defs()) {
        for (const [k, p] of Object.entries(d.params || {})) {
          const t = `sp:${id(d, k)}`, label = `${d.name}: ${p.label}`;
          if (p.bool) MT[t] = { label: label + ' on/off', short: p.label, trig: () => host.set(d, k, !d.P[k]), rec: true };
          else if (p.options) {
            MT[t] = { label, short: p.label, knob: v => { const o = Object.keys(SHOWS.opts(p)); host.set(d, k, o[Math.min(o.length - 1, Math.floor(v * o.length))]); } };
            MT[t + '+'] = { label: `${label}: next`, short: `Next ${p.label.toLowerCase()}`, trig: () => host.step(d, k, 1), rec: true };
          } else MT[t] = { label, short: p.label, knob: v => host.set(d, k, snap(p, p.min + (p.max - p.min) * v)) };
        }
        for (const [k, a] of Object.entries(d.acts || {})) if (!isHold(a) && MT[`act:${id(d, k)}`]) MT[`act:${id(d, k)}`].short = a.short || a.label; // short pad labels
        for (const [k, a] of Object.entries(d.acts || {})) if (isHold(a)) perf(`sh:${id(d, k)}`, `${d.name}: ${a.label}`, a.short || a.label, s => a.run(s), () => a.off());
      }
    },
    // MPK pads: while a show has the floor, pad bank A / B plays def.pads.A / B (act keys for pads 1..8).
    // Returns the MIDI target id made by acts() / midi() above, or null to fall back to the pad's own job.
    padTgt(key, bank, n) {
      const d = list[key], k = d?.pads?.[bank]?.[n - 1], a = k && d.acts?.[k];
      return a ? (isHold(a) ? 'sh:' : 'act:') + id(d, k) : null;
    },
    // MPK knobs: while a show has the floor, knobs 1..8 play def.knobs (param keys), unless def.knobsOn() says not now.
    knobTgt(key, n) {
      const d = list[key], k = d?.knobs?.[n - 1];
      return k && d.params?.[k] && !d.params[k].bool && (!d.knobsOn || d.knobsOn()) ? `sp:${id(d, k)}` : null;
    },
    keymap: null,
    // Boot: fill the fieldsets, the wallpaper list, the overlays and the environment the shows see.
    boot(ctx) {
      C = ctx;
      const { D } = C;
      host.keymap = {};
      for (const d of defs()) {
        const fs = fieldsets[d.key]; if (!fs) continue;
        const acts = Object.entries(d.acts || {}), groups = {};
        for (const [k, p] of Object.entries(d.params || {})) (groups[p.menu || 'Options'] = groups[p.menu || 'Options'] || []).push([k, p]);
        fs.innerHTML = `<legend>${esc(d.name)}</legend>
          <div class="row"><button class="xp-button" data-sopen><b>Open ${esc(file(d))}</b></button>${d.wall ? '<label title="Show it behind the desktop instead of in a window"><input type="checkbox" data-swall> As wallpaper</label>' : ''}</div>
          ${actRows(d, acts)}
          ${Object.entries(groups).map(([t, ps]) => `<div class="sgrp">${esc(t)}</div>` +
            ps.filter(([, p]) => kind(p) === 'opt').map(([k, p]) => `<div class="row"><span class="l">${esc(p.label)}</span><select class="grow" data-sp="${k}"></select></div>`).join('') +
            ps.filter(([, p]) => kind(p) === 'num').map(([k, p]) => `<div class="row"><span class="l">${esc(p.label)}</span><input type="range" data-sp="${k}" min="${p.min}" max="${p.max}" step="${p.step || 0.01}"><span class="v"></span></div>`).join('') +
            (ps.some(([, p]) => p.bool) ? `<div class="row">${ps.filter(([, p]) => p.bool).map(([k, p]) => `<label><input type="checkbox" data-sp="${k}"> ${esc(p.label)}</label>`).join('')}</div>` : '')).join('')}`;
        fs.querySelectorAll('select[data-sp]').forEach(s => host.fillOpts(s, d.params[s.dataset.sp]));
        fs.addEventListener('input', e => {
          const k = e.target.dataset.sp, p = d.params[k]; if (!p) return;
          host.set(d, k, p.bool ? e.target.checked : p.options ? e.target.value : +e.target.value);
        });
        // A choice whose options change (video sources) is refilled just before it opens.
        fs.addEventListener('pointerdown', e => { const k = e.target.dataset?.sp, p = d.params[k]; if (p && typeof p.options === 'function' && e.target.tagName === 'SELECT') { host.fillOpts(e.target, p); e.target.value = d.P[k]; } }, true);
        fs.addEventListener('click', e => {
          const b = e.target.closest('button'); if (!b) return;
          if ('sopen' in b.dataset) C.openContent(d.key);
          else if (b.dataset.sa && !isHold(d.acts[b.dataset.sa])) d.acts[b.dataset.sa].run(1);
        });
        fs.addEventListener('change', e => { if ('swall' in e.target.dataset) C.setWall(e.target.checked ? 'show:' + d.key : 'bliss'); });
        const press = e => { const a = d.acts[e.target.closest?.('[data-sa]')?.dataset.sa]; if (a && isHold(a) && e.button === 0) { a.run(1); fs._held = a; } };
        const release = () => { if (fs._held) { fs._held.off(); fs._held = null; } };
        fs.addEventListener('pointerdown', press);
        for (const t of ['pointerup', 'pointercancel', 'pointerleave']) fs.addEventListener(t, release);
        for (const [, a] of acts) if (a.key && !isHold(a)) { const k = a.key.toLowerCase(); host.keymap[k] = () => a.run(1); C.REC_KEYS.add(k); }
        if (d.wall) { C.WALLS?.push('show:' + d.key); } if (d.wall) C.$('wall')?.insertAdjacentHTML('beforeend', `<option value="show:${d.key}">${esc(d.wall.name || d.name)}</option>`);
        if (d.overlay) {
          const c = document.createElement('canvas'); c.className = 'showover'; c.width = d.overlay.w || 640; c.height = d.overlay.h || 360;
          D.aerofx.after(c); d._ov = { c, g: c.getContext('2d') };
        }
      }
      const keys = (document.querySelector('#fs-keys .keys') || C.$('fs-keys')?.querySelector('.keys'));
      if (keys) for (const d of defs()) for (const a of Object.values(d.acts || {})) if (a.key && !isHold(a)) keys.insertAdjacentHTML('beforeend', `<div><b>${esc(a.key)}</b> ${esc((a.short || a.label).toLowerCase())}</div>`);
      D.icons.querySelector('[data-open=bin]')?.insertAdjacentHTML('beforebegin', '<div class="xp-desk-icon" data-open="shows"><img src="../assets/icon-folder-open.svg"><span>My Shows</span></div>');
      host._wallG = D.aerobg.getContext('2d');
      Object.assign(SHOWS.env, {
        targets: () => C.wins.filter(w => !w.min).map(w => ({ x: w.cur.x, y: w.cur.y, w: w.cur.w, h: w.cur.h, key: w.content,
          hit: s => { w.pulse = Math.max(w.pulse, s); w.glitch = Math.max(w.glitch, s * 0.7); } })),
        cursors: () => (C.cursors ? C.cursors() : []),
        sources: () => [...C.media().map(m => ({ key: m.key, name: m.name, el: m.el })), { key: 'desktop', name: 'The desktop', el: C.comp }],
        flash: s => C.fx.flash(s), shake: s => C.fx.shake(s), invert: () => C.fx.invert(), status: m => C.status(m),
      });
    },
    // Every frame, before the windows draw: hand each show its modulation amounts and let it step its scene.
    frame(dt, X, M) {
      if (!C) return;
      // Shows may change their own params (an auto-advancing sky): a few times a second, catch the controls up and save.
      if ((host._tick = (host._tick || 0) + 1) % 15 === 0) {
        let dirty = false;
        for (const d of defs()) { const seen = host._seen[d.key] = host._seen[d.key] || {}; for (const k in d.P) if (seen[k] !== d.P[k]) { if (k in seen) { host.syncP(d, k); dirty = true; } seen[k] = d.P[k]; } }
        if (dirty) C.save();
      }
      const wins = C.wins, wall = wallOf(C.S().wall);
      let desk = false;
      for (const d of defs()) {
        for (const k in d.M) d.M[k] = M[id(d, k)] || 0;
        const open = wins.some(w => w.content === d.key && !w.min);
        if (open && d.P.source === 'desktop') desk = true;
        d.frame?.(dt, C.A, open || wall === d);
      }
      if (desk && !X.stage) C.buildComposite(); // a show is filming the desktop
    },
    // Every frame, after the windows and the Aero layer: the wallpaper and the stage-wide overlays.
    post(X) {
      if (!C) return;
      const wall = wallOf(C.S().wall), cl = C.D.stage.classList;
      if (cl.contains('wall-show') !== !!wall) cl.toggle('wall-show', !!wall);
      if (cl.contains('wall-px') !== !!wall?.wall.pixel) cl.toggle('wall-px', !!wall?.wall.pixel);
      if (wall) wall.wall.draw(host._wallG, 640, 360, C.A, X);
      for (const d of defs()) if (d._ov) d.overlay.draw(d._ov.g, d._ov.c.width, d._ov.c.height, C.A, X);
    },
  };
  SHOWS.host = host;
  return SHOWS;
})();
