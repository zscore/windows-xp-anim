// XP VJ — live, audio-reactive Windows XP desktop.
// Windows hold visualizers or videos; transients fire actions (trigger matrix) and band levels
// drive continuous parameters (modulation matrix). Runs in real time from requestAnimationFrame.
(() => {
'use strict';
const A = window.AudioEngine, VIZ = window.VIZ, VIZ_KEYS = Object.keys(VIZ);
const TRACKS = window.TRACKS || [], ALBUMS = [...new Set(TRACKS.map(t => t.album))];
const artistOf = a => TRACKS.find(t => t.album === a)?.artist || 'glaciære';
let trackOn = false; // the current source is a track from the playlist
const SW = 1280, SH = 720, TB = 30, DH = SH - TB;
const AS = n => `../assets/${n}.svg`;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const rand = (a = 0, b = 1) => a + Math.random() * (b - a);
const pick = a => a[Math.floor(Math.random() * a.length)];
const lerp = (a, b, u) => a + (b - a) * u;
const easeIO = u => (u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2);
const backOut = u => { const c = 1.7; return 1 + (c + 1) * (u - 1) ** 3 + c * (u - 1) ** 2; };
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const mk = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
// Cache every stage element now: after a pop-out they live in another document.
const D = {};
for (const id of ['view', 'stage', 'world', 'desk', 'icons', 'folders', 'wins', 'errors', 'marqs', 'tasks', 'cursors', 'crt', 'flash', 'clock', 'traybpm', 'filewarn', 'xlayer', 'aerobg', 'aerofx', 'startmenu', 'ghosts'])
  D[id] = document.getElementById(id);
// Controls can live in the side panel or inside the stage (utility windows), possibly in the pop-out document.
const PBODY = document.querySelector('#panel .pbody');
const $ = id => PBODY.querySelector('#' + id) || D.stage.querySelector('#' + id) || document.getElementById(id);
const QA = sel => [...PBODY.querySelectorAll(sel), ...D.stage.querySelectorAll(sel)];
const Q1 = sel => QA(sel)[0];
let host = D.view, outWin = null, stageScale = 1;
// Controls can also sit in their own window (for a second screen). actWin is the window the user last clicked or
// typed in: file pickers and screen/tab capture need a fresh user gesture in the window that asks for them.
const PANEL = document.getElementById('panel');
let ctlWin = null, ctlPrev = 'desktop', actWin = window;
const aw = () => (actWin && !actWin.closed ? actWin : window);
function trackWin(w) { for (const t of ['pointerdown', 'keydown']) w.addEventListener(t, () => (actWin = w), true); }
trackWin(window);

// ---------- settings ----------
const MOD_SRC = ['none', 'sub', 'bass', 'lowmid', 'mid', 'himid', 'high', 'level', 'kick', 'snare', 'hat', 'beat', 'lfo', 'bend', 'note'];
// [label, default source, default amount, group]. The group says which element on screen the parameter moves;
// the Modulation table is headed by it. Shows add their own under the show's name (SHOWS.host.tables).
const MODS = {
  camZoom: ['Camera zoom', 'none', 0.3, 'Whole screen'], camShake: ['Camera shake', 'none', 0.2, 'Whole screen'], crt: ['CRT scanlines', 'high', 0.3, 'Whole screen'],
  wallHue: ['Wallpaper hue', 'mid', 0.35, 'Wallpaper'], wallBright: ['Wallpaper brightness', 'level', 0.5, 'Wallpaper'],
  iconBounce: ['Desktop icon bounce', 'none', 0.6, 'Desktop icons'],
  cursorJitter: ['Cursor jitter', 'none', 0.5, 'Cursors'],
  winPulse: ['Window pulse', 'bass', 0.5, 'All windows'], titleHue: ['Title bar hue', 'himid', 0.3, 'All windows'], vizGlitch: ['Glitch', 'none', 0.25, 'All windows'],
  vizSpeed: ['Visualizer speed', 'level', 0.6, 'Visualizer windows'],
  vidBright: ['Video brightness', 'kick', 0.5, 'Video, webcam and screen share windows'], vidZoom: ['Video zoom punch', 'kick', 0.4, 'Video, webcam and screen share windows'], vidSat: ['Video saturation', 'mid', 0.4, 'Video, webcam and screen share windows'], vidHue: ['Video hue', 'none', 0.5, 'Video, webcam and screen share windows'],
};
const ACTS = {
  pulse: 'Window pulse', flash: 'Flash', invert: 'Invert', focus: 'Focus next window', layout: 'Next layout', rotate: 'Rotate windows',
  shuffle: 'Shuffle contents', step: 'Step one window', error: 'Error popup', folder: 'New Folder', click: 'Cursor clicks',
  clone: 'Clone cursor', hourglass: 'Hourglass flip', marquee: 'Marquee select', shake: 'Shake', glitch: 'Glitch', stutter: 'Video stutter',
  dolphin: 'Dolphin leap', bubbles: 'Bubble burst',
  assist: 'Assistant tip', balloon: 'Tray balloon', arrange: 'Arrange icons', maxi: 'Maximize / restore', minall: 'Show desktop', roll: 'Barrel roll', wall: 'Next wallpaper',
};
// Audio effects: [label, min, max]. The values live in S.fx and are applied by AudioEngine.setFx.
const FXP = {
  echo: ['Echo', 0, 1], time: ['Echo delay', 0.03, 1], fb: ['Echo repeats', 0, 0.95], phone: ['Phone line', 0, 1], crush: ['Codec crunch', 0, 1],
  drop: ['Dropouts', 0, 1], jitter: ['Jitter warble', 0, 1], howl: ['Feedback howl', 0, 1], vol: ['Output volume', 0, 1.5],
};
const FX_CLEAR = { echo: 0, time: 0.28, fb: 0.45, phone: 0, crush: 0, drop: 0, jitter: 0, howl: 0 };
const FXPRE = {
  off: ['Off', { on: false }],
  speaker: ['Speakerphone', { echo: 0.55, time: 0.24, fb: 0.5, phone: 0.5 }],
  far: ['Far-end echo', { echo: 0.7, time: 0.46, fb: 0.65, phone: 0.8, crush: 0.2 }],
  room: ['Two laptops, one room', { echo: 0.75, time: 0.11, fb: 0.75, phone: 0.35, howl: 0.8 }],
  wifi: ['Bad Wi-Fi', { phone: 0.6, crush: 0.55, drop: 0.55, jitter: 0.7 }],
};
const TRIGS = [['kick', 'Kick'], ['snare', 'Snr'], ['hat', 'Hat'], ['beat', 'Beat'], ['bar', 'Bar']];
const LAYOUTS = ['grid', 'hero', 'cascade', 'nested', 'ring', 'strip', 'scatter', 'diagonal'];
// Shows (shows.js + shows/*.js) plug in through SHOWS.host: here their mods and hit actions join the tables above.
SHOWS.host.tables(MODS, ACTS);
// A new project is blank: a bare desktop with one cursor, no windows, no trigger actions, no modulation.
// The show the app used to open with lives on as the "Classic XP" starter (Presets → Start from).
const WA_DEF = () => ({ style: 'cycle', motion: 'auto', enter: 'pop', every: 4, order: 'seq', size: 1, amp: 1, speed: 1, pulse: 1, depth: 1, bg: 'style', hue: false });
const defaults = () => ({
  nWin: 0, layout: 'grid', barEvery: 2, cursors: 1, pixel: true, crt: false, icons: true, taskbar: true,
  contents: ['spectrum', 'milk', 'scope', 'fire', 'radial', 'plasma', 'stars', 'waterfall', 'mystify'],
  mods: Object.fromEntries(Object.entries(MODS).map(([k, [, src, amt]]) => [k, { src: k.includes('.') ? src : 'none', amt }])), // a show's own mods ("storm.x") keep their sources
  show: SHOWS.host.defaults(),
  matrix: { kick: [], snare: [], hat: [], beat: [], bar: [] },
  sens: { kick: 1.4, snare: 1.6, hat: 1.7 }, gain: 1, autoBpm: true, manual: false, theme: 'luna', wall: 'bliss', bubbles: 0, camFx: 'none', camFlip: false, camZoom: 1, ctlMode: 'desktop', loopBars: 0, track: 1, autoNext: false, midi: { src: {}, assign: {} },
  fx: { on: false, monitor: false, vol: 1, ...FX_CLEAR },
  scr: { screen: { ...AERO.SCR_DEF.screen }, mirror: { ...AERO.SCR_DEF.mirror } },
  text: '', trails: false, orbTrail: true, autoScene: 0, wa: WA_DEF(),
});
const STARTERS = {
  blank: { name: 'Blank project', make: () => ({}) },
  classic: { name: 'Classic XP', make: () => ({
    nWin: 4, cursors: 6, crt: true,
    mods: Object.fromEntries(Object.entries(MODS).map(([k, [, src, amt]]) => [k, { src, amt }])),
    matrix: { kick: ['pulse', 'folder'], snare: ['focus', 'click'], hat: ['hourglass'], beat: [], bar: ['layout', 'dolphin'] },
  }) },
  shows: { name: 'Live shows', make: () => ({
    nWin: 3, cursors: 2, layout: 'hero', contents: ['powerline', 'excel', 'storm'], wall: 'show:storm', barEvery: 4,
    mods: { winPulse: { src: 'kick', amt: 0.25 } },
    matrix: { kick: ['pulse'], snare: [], hat: [], beat: [], bar: ['storm.desk'] }, // every 4 bars a bolt hits a window, surging the pylon and #REF!-ing the sheet
  }) },
  savers: { name: 'Screen savers', make: () => ({
    nWin: 4, cursors: 0, crt: true, layout: 'grid', contents: ['pipes', 'maze', 'logo', 'mystify', 'stars', 'plasma'],
    mods: { winPulse: { src: 'kick', amt: 0.4 }, vizSpeed: { src: 'level', amt: 0.6 }, crt: { src: 'high', amt: 0.3 } },
    matrix: { kick: ['pulse'], snare: ['focus'], hat: [], beat: [], bar: ['layout'] }, barEvery: 4,
  }) },
  office: { name: 'Office hours', make: () => ({
    nWin: 5, cursors: 3, layout: 'hero', contents: ['wordart', 'notepad', 'mines', 'paint', 'defrag'], trails: true,
    mods: { winPulse: { src: 'bass', amt: 0.4 }, vizSpeed: { src: 'level', amt: 0.6 }, iconBounce: { src: 'kick', amt: 0.6 } },
    matrix: { kick: ['pulse'], snare: ['click'], hat: ['hourglass'], beat: [], bar: ['rotate', 'balloon', 'arrange'] }, barEvery: 2,
  }) },
  lagoon: { name: 'Aero lagoon', make: () => ({
    nWin: 3, cursors: 2, theme: 'aero', wall: 'aqua', bubbles: 0.4, layout: 'hero', contents: ['aurora', 'bubbles', 'radial'],
    mods: { winPulse: { src: 'bass', amt: 0.35 }, wallBright: { src: 'level', amt: 0.5 }, vizSpeed: { src: 'level', amt: 0.6 } },
    matrix: { kick: ['bubbles'], snare: ['focus'], hat: [], beat: [], bar: ['rotate', 'dolphin'] }, barEvery: 2,
  }) },
  night: { name: 'Night drive', make: () => ({
    nWin: 3, cursors: 0, wall: 'grid', icons: false, crt: true, layout: 'strip', contents: ['scope', 'spectrum', 'wordart'],
    mods: { winPulse: { src: 'kick', amt: 0.5 }, titleHue: { src: 'lfo', amt: 0.6 }, crt: { src: 'high', amt: 0.4 }, vizSpeed: { src: 'level', amt: 0.6 } },
    matrix: { kick: ['pulse'], snare: [], hat: [], beat: [], bar: ['roll', 'shuffle'] }, barEvery: 4,
  }) },
};
function merge(d, s) {
  const o = { ...d, ...s, mods: { ...d.mods }, matrix: { ...d.matrix, ...(s.matrix || {}) }, sens: { ...d.sens, ...(s.sens || {}) } };
  for (const k in d.mods) if (s.mods?.[k]) o.mods[k] = { ...d.mods[k], ...s.mods[k] };
  o.midi = { src: { ...(s.midi?.src || {}) }, assign: { ...(s.midi?.assign || {}) } };
  o.fx = { ...d.fx, ...(s.fx || {}) };
  o.wa = { ...d.wa, ...(s.wa || {}) };
  o.scr = { screen: { ...d.scr.screen, ...(s.scr?.screen || {}) }, mirror: { ...d.scr.mirror, ...(s.scr?.mirror || {}) } };
  o.show = SHOWS.host.merge(s.show);
  o.contents = d.contents.map((c, i) => (VIZ[s.contents?.[i]] ? s.contents[i] : c));
  return o;
}
const store = {
  get: k => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
// v2 changed the starting screen: controls on the desktop, no shake/glitch/jitter. Settings saved before that
// are moved over once; anything switched back on afterwards sticks.
const saved = store.get('xpvj') || {};
if (saved.matrix && !(saved.v >= 2)) {
  saved.ctlMode = 'desktop';
  for (const t in saved.matrix) saved.matrix[t] = saved.matrix[t].filter(a => a !== 'shake' && a !== 'glitch');
  for (const k of ['camShake', 'camZoom', 'vizGlitch', 'cursorJitter']) if (saved.mods?.[k]) saved.mods[k].src = 'none';
}
// v3 starts blank. Whatever was on screen before is kept as "Previous session" (Presets → Start from);
// MIDI mappings, audio calibration and the chosen track carry straight over.
if (saved.matrix && !(saved.v >= 3)) {
  store.set('xpvj.prev', saved);
  for (const k of Object.keys(saved)) if (!['midi', 'ctlMode', 'track', 'autoNext', 'gain', 'sens', 'autoBpm', 'fx'].includes(k)) delete saved[k];
}
let S = merge(defaults(), saved); S.v = 3;
if (!(S.track >= 0 && S.track < TRACKS.length)) S.track = 0;
let saveT = 0; const save = () => { clearTimeout(saveT); saveT = setTimeout(() => store.set('xpvj', ctlWin ? { ...S, ctlMode: ctlPrev } : S), 300); };

// ---------- media ----------
const media = []; let mediaN = 0, webcam = null, screenCap = null;
const pool = $('media-pool');
function addVideo(file) {
  const v = mk('video'); v.muted = true; v.loop = true; v.playsInline = true; v.autoplay = true;
  v.src = URL.createObjectURL(file); pool.append(v); v.play().catch(() => {});
  const m = { key: 'video:' + (++mediaN), name: file.name, el: v, cue: 0 };
  media.push(m); return m;
}
// My Videos = assets/videos/, listed by the VJ server (npm run vj). Each one loads the first time it's opened.
// Videos added in the browser are symlinked in there from where they live on disk (or copied, if the server can't find them).
const LIBRARY = [], libSrc = name => '../assets/videos/' + encodeURIComponent(name);
function setLibrary(list) { LIBRARY.splice(0, LIBRARY.length, ...list.map(v => ({ key: 'lib:' + v.name, name: v.name, src: v.src || libSrc(v.name) }))); if (EX.open) refreshExplorer(); }
fetch('/api/videos').then(r => (r.ok ? r.json() : [])).then(setLibrary).catch(() => {});
function libVideo(key) {
  if (typeof key !== 'string' || !key.startsWith('lib:')) return null;
  const name = key.slice(4), v = mk('video'); v.muted = true; v.loop = true; v.playsInline = true; v.autoplay = true; v.preload = 'auto';
  v.src = LIBRARY.find(l => l.key === key)?.src || libSrc(name); pool.append(v); v.play().catch(() => {});
  const m = { key, name, el: v, cue: 0 };
  media.push(m); syncMediaUI(); return m;
}
// Put a just-added video into My Videos, then switch it to its library key so saved layouts find it after a reload.
async function saveToLibrary(file, m) {
  try {
    let r = await fetch('/api/videos/link', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: file.name, size: file.size }) });
    const linked = r.ok;
    if (r.status === 404) r = await fetch('/api/videos/upload?name=' + encodeURIComponent(file.name), { method: 'POST', body: file });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.statusText);
    const v = await r.json(), key = 'lib:' + v.name;
    setLibrary(await (await fetch('/api/videos')).json());
    if (!media.some(x => x.key === key)) { const old = m.key; m.key = key; m.name = v.name; wins.forEach(w => { if (w.content === old) setContent(w, key); }); syncMediaUI(); }
    status(linked ? `My Videos: linked ${v.name} → ${v.link}` : `My Videos: couldn't find the original of ${file.name}, saved a copy as ${v.name}`);
  } catch (e) { status(`My Videos: couldn't save ${file.name} (${e.message}). Run the VJ with npm run vj.`); }
}
function removeVideo(key) {
  const i = media.findIndex(m => m.key === key); if (i < 0) return;
  const m = media.splice(i, 1)[0]; m.el.pause(); URL.revokeObjectURL(m.el.src); m.el.remove();
  wins.forEach(w => { if (w.content === key) setContent(w, pick(VIZ_KEYS)); });
  syncMediaUI();
}
async function toggleWebcam() {
  if (webcam) { webcam.el.srcObject.getTracks().forEach(t => t.stop()); webcam.el.remove(); webcam = null; wins.forEach(w => { if (w.content === 'webcam') setContent(w, pick(VIZ_KEYS)); }); syncMediaUI(); return; }
  try {
    const s = await navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720 } });
    const v = mk('video'); v.muted = true; v.playsInline = true; v.srcObject = s; pool.append(v); await v.play();
    webcam = { key: 'webcam', name: 'Webcam', el: v, cue: 0, live: true };
    const w = wins.find(w => !mediaOf(w.content)) || wins[0]; if (w) setContent(w, 'webcam'); else openContent('webcam');
    syncMediaUI();
  } catch (e) { status('Webcam: ' + e.message); }
}
// Share a screen/tab back into the stage: share this tab (or the pop-out) for the Zoom-style infinite mirror.
async function toggleScreen() {
  if (screenCap) { screenCap.el.srcObject.getTracks().forEach(t => t.stop()); screenCap.el.remove(); screenCap = null; wins.forEach(w => { if (w.content === 'screen') setContent(w, 'mirror'); }); syncMediaUI(); return; }
  try {
    const cw = aw(), self = cw === ctlWin ? {} : { preferCurrentTab: true, selfBrowserSurface: 'include' }; // from the controls window, pick the output yourself
    const s = await cw.navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: false, ...self });
    const v = mk('video'); v.muted = true; v.playsInline = true; v.srcObject = s; pool.append(v); await v.play();
    screenCap = { key: 'screen', name: 'Screen share', el: v, cue: 0, live: true };
    s.getVideoTracks()[0].addEventListener('ended', () => { if (screenCap) toggleScreen(); });
    const w = wins[active] || wins[0]; if (w) setContent(w, 'screen'); else openContent('screen');
    syncMediaUI();
  } catch (e) { status('Screen share: ' + e.message); }
}
const mediaOf = k => (k === 'webcam' ? webcam : k === 'screen' ? screenCap : media.find(m => m.key === k) || libVideo(k)) || null;
const contentKeys = () => [...VIZ_KEYS, ...media.map(m => m.key), ...(webcam ? ['webcam'] : []), ...(screenCap ? ['screen'] : [])];
function contentInfo(k) {
  if (VIZ[k]) return { name: VIZ[k].name, title: VIZ[k].title, icon: VIZ[k].icon };
  const m = mediaOf(k); return { name: m ? m.name : 'No media', title: `${m ? m.name : 'No media'} - Media Player`, icon: k === 'webcam' ? 'icon-user' : k === 'screen' ? 'icon-network' : 'icon-image' };
}
function pickFile(video) {
  const d = aw().document; d.getElementById('pick')?.remove();
  const inp = d.createElement('input'); Object.assign(inp, { type: 'file', id: 'pick', hidden: true, accept: video ? 'video/*' : 'audio/*', multiple: !!video });
  inp.addEventListener('change', () => { if (video) handleFiles(inp.files); else if (inp.files[0]) startSource('file', inp.files[0]); inp.remove(); });
  d.body.append(inp); inp.click();
}
function handleFiles(files, target) {
  let first = true;
  for (const f of files) {
    if (f.type.startsWith('video/')) {
      const m = addVideo(f); saveToLibrary(f, m);
      const w = target && first ? target : wins[(media.length - 1) % wins.length];
      if (w) setContent(w, m.key); else openContent(m.key);
      first = false;
    } else if (f.type.startsWith('audio/')) startSource('file', f);
    else if (/\.json$/i.test(f.name)) importFile(f);
  }
  syncMediaUI();
}

// ---------- windows ----------
const wins = [];
// zTop: visual windows (beat actions raise these). uz: utilities/Explorer/Start, always above visuals and dolphins.
let uz = 200000;
let T = 0, zTop = 10, active = 0, rot = 0, solo = null, ringTurn = 0, layoutSeed = 1;
function mkWin(i) {
  const el = mk('div', 'xp-window vjwin', `<div class="xp-titlebar"><img class="icon"><span class="xp-title"></span>
    <div class="xp-controls"><span class="xp-btn-ctl"><img src="${AS('ctl-min')}" width="13"></span><span class="xp-btn-ctl"><img src="${AS('ctl-max')}" width="13"></span><span class="xp-btn-ctl close"><img src="${AS('ctl-close')}" width="13"></span></div></div>
    <div class="xp-menubar wbar" hidden></div><div class="vbody"><canvas width="320" height="200"></canvas></div><div class="xp-statusbar"><span class="s1"></span><span class="s2"></span></div>`);
  const q = s => el.querySelector(s);
  const w = { i, el, cv: q('canvas'), ttl: q('.xp-title'), ic: q('.icon'), s1: q('.s1'), s2: q('.s2'), mbar: q('.wbar'), mb: 0, st: {}, ready: false, content: null,
    cur: { x: SW / 2 - 60, y: DH / 2 - 40, w: 120, h: 80 }, tgt: { x: SW / 2 - 60, y: DH / 2 - 40, w: 120, h: 80 },
    pulse: 0, glitch: 0, born: T, z: zTop++, css: '', filt: '' };
  w.g = w.cv.getContext('2d');
  el.addEventListener('contextmenu', e => { e.preventDefault(); stepContent(w, e.shiftKey ? -1 : 1); });
  // A press on the title bar captures the pointer (attachDrag), so its click and dblclick are targeted at the
  // window, not the title bar: hit-test by position instead.
  el.addEventListener('dblclick', e => {
    const b = q('.xp-titlebar').getBoundingClientRect(), c = q('.xp-controls').getBoundingClientRect();
    if (e.clientY >= b.top && e.clientY <= b.bottom && e.clientX >= b.left && e.clientX < c.left) maximizeWin(w);
  });
  const [bMin, bMax, bClose] = el.querySelectorAll('.xp-btn-ctl');
  bMin.addEventListener('click', () => minimizeWin(w));
  bMax.addEventListener('click', () => maximizeWin(w));
  bClose.addEventListener('click', () => removeWin(w));
  w.mbar.addEventListener('click', e => { const i = e.target.closest('[data-m]')?.dataset.m; if (i == null) return; if (wmenu?.w === w && wmenu.i === +i) closeWinMenu(); else openWinMenu(w, +i); });
  w.mbar.addEventListener('pointerover', e => { const i = e.target.closest('[data-m]')?.dataset.m; if (i != null && wmenu?.w === w && wmenu.i !== +i) openWinMenu(w, +i); });
  el.addEventListener('click', e => { const li = e.target.closest('.wmenu li[data-j]'); if (!li || wmenu?.w !== w) return; wmenu.items[li.dataset.j].run(); save(); fillWinMenu(); followScr(w.content); syncScr(); });
  el.addEventListener('input', e => {
    const inp = e.target.closest('.wmenu input'); if (!inp || wmenu?.w !== w) return;
    const it = wmenu.items[inp.dataset.j]; it.set(+inp.value); inp.nextElementSibling.textContent = it.fmt(+inp.value); save(); followScr(w.content); syncScr();
  });
  attachDrag(el, () => w.tgt, r => { w.tgt = r; w.cur = { ...r }; w.max = null; }, () => setActive(w));
  el.addEventListener('dragover', e => e.preventDefault());
  el.addEventListener('drop', e => { e.preventDefault(); e.stopPropagation(); document.body.classList.remove('dragging'); handleFiles(e.dataTransfer.files, w); });
  D.wins.append(el);
  return w;
}
function setContent(w, k) {
  w.content = k; w.ready = false;
  const inf = contentInfo(k); w.ttl.textContent = inf.title; w.ic.src = AS(inf.icon);
  S.contents[w.i] = k; save(); updateTasks(); syncSlots(); syncWinMenu(w); followScr(k);
}

// ---------- in-window menus: webcam filter, screen share / Screen Mirror motion ----------
const deg = v => Math.round(v * 180 / Math.PI) + '°', pct = v => Math.round(v * 100) + '%';
const SCR_P = { // key: [label, min, max, step, format]
  tilt: ['Tilt', -0.3, 0.3, 0.005, deg], sway: ['Sway', 0, 0.3, 0.005, deg], speed: ['Sway speed', 0, 2, 0.01, v => v.toFixed(2)],
  zoom: ['Zoom', 0.7, 1.5, 0.01, v => v.toFixed(2) + '×'], drift: ['Drift', 0, 0.2, 0.005, pct], beat: ['Beat react', 0, 2, 0.05, pct],
  hue: ['Hue shift', 0, 180, 1, v => v + '°'], sat: ['Saturation', 0, 2, 0.05, pct], trail: ['Trails', 0, 0.95, 0.01, pct],
};
const SCR_PRESETS = {
  'Still': AERO.SCR_DEF.screen, 'Tunnel': AERO.SCR_DEF.mirror,
  'Spiral': { tilt: 0.12, sway: 0, speed: 0.15, zoom: 1.08, drift: 0, beat: 0.5, hue: 25, sat: 1.3, trail: 0.8, flip: false },
  'Zoom out': { tilt: 0, sway: 0.03, speed: 0.3, zoom: 0.85, drift: 0.02, beat: 1, hue: 15, sat: 1.2, trail: 0.9, flip: false },
  'Seasick': { tilt: 0, sway: 0.25, speed: 1.2, zoom: 1.1, drift: 0.08, beat: 1.5, hue: 0, sat: 1, trail: 0.5, flip: false },
};
// Menus for a window's content (null: no menu bar). Items are built when a menu opens, so they always show the live state.
function winMenus(k) {
  if (SHOWS.list[k]) return SHOWS.host.menus(k);
  if (k === 'webcam') return [
    { t: 'Filter', items: () => Object.entries(AERO.CAM_FX).map(([f, n]) => ({ label: n, on: S.camFx === f, run: () => setCamFx(f) })) },
    { t: 'View', items: () => [
      { label: 'Mirror image', on: S.camFlip, run: () => (S.camFlip = !S.camFlip) },
      { label: 'Zoom', min: 1, max: 3, step: 0.05, fmt: v => v.toFixed(2) + '×', get: () => S.camZoom, set: v => (S.camZoom = v) }] }];
  if (k !== 'screen' && k !== 'mirror') return null;
  const sl = ks => ks.map(p => { const [label, min, max, step, fmt] = SCR_P[p]; return { label, min, max, step, fmt, get: () => S.scr[k][p], set: v => (S.scr[k][p] = v) }; });
  return [
    { t: 'Motion', items: () => sl(['tilt', 'sway', 'speed', 'zoom', 'drift', 'beat']) },
    { t: 'Picture', items: () => [...sl(['hue', 'sat', 'trail']), { sep: 1 }, { label: 'Flip horizontally', on: S.scr[k].flip, run: () => (S.scr[k].flip = !S.scr[k].flip) }] },
    { t: 'Presets', items: () => [...Object.entries(SCR_PRESETS).map(([n, p]) => ({ label: n, on: Object.keys(p).every(q => S.scr[k][q] === p[q]), run: () => (S.scr[k] = { ...p }) })),
      { sep: 1 }, { label: 'Reset', run: () => (S.scr[k] = { ...AERO.SCR_DEF[k] }) }] }];
}
// The same settings in the control panel (fs-scr), for whichever of the two the "Adjust" picker shows.
let scrK = 'mirror';
const followScr = k => { if ((k === 'screen' || k === 'mirror') && scrK !== k) { scrK = k; syncScr(); } }; // the picker follows the window you're working with
function buildScr() {
  $('scrrows').innerHTML = Object.entries(SCR_P).map(([p, [label, min, max, step]]) => `<div class="row"><span class="l">${label}</span><input type="range" data-scr="${p}" min="${min}" max="${max}" step="${step}"><span class="v" data-scrv="${p}"></span></div>`).join('');
  $('scrpre').innerHTML = Object.keys(SCR_PRESETS).map(n => `<button class="xp-button" data-scrp="${esc(n)}">${esc(n)}</button>`).join('') + '<button class="xp-button" data-scrp="">Reset</button>';
  const set = (fn) => { fn(S.scr[scrK]); syncScr(); fillWinMenu(); save(); };
  $('scrk').addEventListener('change', e => { scrK = e.target.value; syncScr(); });
  $('scrrows').addEventListener('input', e => { const p = e.target.dataset.scr; if (p) set(c => (c[p] = +e.target.value)); });
  $('scrflip').addEventListener('change', e => set(c => (c.flip = e.target.checked)));
  $('scrpre').addEventListener('click', e => {
    const n = e.target.dataset.scrp; if (n == null) return;
    S.scr[scrK] = { ...(n ? SCR_PRESETS[n] : AERO.SCR_DEF[scrK]) }; syncScr(); fillWinMenu(); save();
  });
}
function syncScr() {
  const c = S.scr[scrK]; if (!c) return;
  $('scrk').value = scrK; $('scrflip').checked = !!c.flip;
  for (const [p, [, , , , fmt]] of Object.entries(SCR_P)) {
    const r = Q1(`[data-scr="${p}"]`); if (!r) continue;
    if (r.ownerDocument.activeElement !== r) r.value = c[p];
    Q1(`[data-scrv="${p}"]`).textContent = fmt(c[p]);
  }
  QA('[data-scrp]').forEach(b => { const p = SCR_PRESETS[b.dataset.scrp]; b.classList.toggle('on', !!p && Object.keys(p).every(q => c[q] === p[q])); });
}
let wmenu = null; // the open dropdown: { w, i, el, items }
function closeWinMenu() { if (!wmenu) return; wmenu.el.remove(); wmenu.w.mbar.querySelector('.hl')?.classList.remove('hl'); wmenu = null; }
function syncWinMenu(w) {
  if (wmenu?.w === w) closeWinMenu();
  const ms = winMenus(w.content);
  w.mb = ms ? 20 : 0; w.mbar.hidden = !ms;
  w.mbar.innerHTML = ms ? ms.map((m, i) => `<span data-m="${i}">${m.t}</span>`).join('') : '';
}
function openWinMenu(w, i) {
  closeWinMenu();
  const sp = w.mbar.children[i]; if (!sp) return;
  const el = mk('ul', 'xp-menu wmenu'); el.style.left = sp.offsetLeft + 'px'; el.style.top = w.mbar.offsetTop + w.mbar.offsetHeight + 'px';
  w.el.append(el); sp.classList.add('hl'); wmenu = { w, i, el }; fillWinMenu();
}
function fillWinMenu() {
  if (!wmenu) return;
  const items = wmenu.items = winMenus(wmenu.w.content)[wmenu.i].items();
  wmenu.el.innerHTML = items.map((it, j) => it.sep ? '<li class="sep"></li>' : it.min != null
    ? `<li class="sl"><span>${it.label}</span><input type="range" data-j="${j}" min="${it.min}" max="${it.max}" step="${it.step}" value="${it.get()}"><span class="v">${it.fmt(it.get())}</span></li>`
    : `<li data-j="${j}"${it.on ? ' class="on"' : ''}>${esc(it.label)}</li>`).join('');
}
function updateTasks() {
  const items = wins.map((w, i) => { const inf = contentInfo(w.content); return { cls: `xp-task${i === active && !w.min ? ' active' : ''}${w.min ? ' min' : ''}`, i, icon: AS(inf.icon), name: inf.name }; })
    .concat(Object.entries(UTILS).filter(([, u]) => u.open).map(([k, u]) => ({ cls: `xp-task util${u.min ? ' min' : ''}`, u: k, icon: AS(u.icon), name: u.title })));
  // Buttons are updated in place. This runs on every snare ("Focus next window"): rebuilding the buttons
  // would drop any click whose press and release fall on either side of the rebuild.
  const kids = D.tasks.children;
  while (kids.length > items.length) D.tasks.lastChild.remove();
  items.forEach((it, j) => {
    let el = kids[j];
    if (!el) { el = mk('div', '', '<img>'); el.append(''); D.tasks.append(el); }
    if (el.className !== it.cls) el.className = it.cls;
    for (const a of ['i', 'u']) { if (it[a] == null) delete el.dataset[a]; else if (el.dataset[a] !== String(it[a])) el.dataset[a] = it[a]; }
    if (el.firstChild.getAttribute('src') !== it.icon) el.firstChild.src = it.icon;
    if (el.lastChild.nodeValue !== it.name) el.lastChild.nodeValue = it.name;
  });
}

// ---------- direct manipulation (your own mouse) ----------
const DESK = () => ({ x: 0, y: 0, w: SW, h: DH });
const MINW = 170, MINH = 110;
function setActive(w) {
  const i = wins.indexOf(w); if (i < 0) return;
  active = i; w.z = ++zTop; updateTasks();
}
function minimizeWin(w) {
  w.min = true;
  if (wins[active] === w) { const next = wins.findIndex(x => !x.min); if (next >= 0) active = next; }
  updateTasks();
}
function restoreWin(w) { w.min = false; w.born = T; setActive(w); }
function maximizeWin(w) {
  if (w.max) { w.tgt = w.max; w.max = null; } else { w.max = { ...w.tgt }; w.tgt = DESK(); }
  setActive(w);
}
const recycled = [];
function removeWin(w) {
  const i = wins.indexOf(w); if (i < 0) return;
  recycled.unshift(w.content); recycled.length = Math.min(recycled.length, 12);
  if (wmenu?.w === w) closeWinMenu();
  w.el.remove(); wins.splice(i, 1); wins.forEach((x, j) => (x.i = j));
  const rest = S.contents.filter((_, j) => j !== i);
  S.contents = rest.concat(defaults().contents.slice(rest.length));
  S.nWin = wins.length; active = clamp(active > i ? active - 1 : active, 0, Math.max(0, wins.length - 1));
  updateTasks(); syncSlots(); syncUI(); save(); refreshExplorer();
}
let casc = 0;
function openContent(key) {
  if (wins.length >= 9) { const w = wins[active]; setContent(w, key); w.min = false; w.pulse = 1; setActive(w); return; }
  const w = mkWin(wins.length); wins.push(w);
  const k = casc++ % 8; w.tgt = { x: 150 + k * 36, y: 24 + k * 30, w: 540, h: 360 }; w.cur = { ...w.tgt }; w.born = T;
  setContent(w, key); S.nWin = wins.length; setActive(w); syncUI(); save();
}
function toStage(e) { const r = D.stage.getBoundingClientRect(); return { x: (e.clientX - r.left) / stageScale, y: (e.clientY - r.top) / stageScale }; }
// Edge hit-test against the element's on-screen box (windows pulse-scale, so the layout rect is not what you see).
function edgeMode(el, e) {
  const b = el.getBoundingClientRect(), lx = e.clientX - b.left, ly = e.clientY - b.top, E = 8;
  const m = (ly < 5 ? 'n' : ly > b.height - E ? 's' : '') + (lx > b.width - E ? 'e' : lx < E ? 'w' : '');
  return m || null;
}
const CURVAR = { n: 'ns', s: 'ns', e: 'ew', w: 'ew', se: 'nwse', nw: 'nwse', ne: 'nesw', sw: 'nesw' };
// Drag by the title bar, resize from any edge/corner. getRect/setRect are in stage coordinates.
function attachDrag(el, getRect, setRect, onFocus) {
  el.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    onFocus();
    if (e.target.closest('.xp-controls, .xp-button, [data-n], select, input, .wmenu')) return;
    const p0 = toStage(e), r0 = { ...getRect() };
    const mode = edgeMode(el, e) || (e.target.closest('.xp-titlebar') ? 'move' : null);
    if (!mode) return;
    e.preventDefault(); try { el.setPointerCapture(e.pointerId); } catch {} // looper replays use synthetic pointer ids
    const mv = ev => {
      const q = toStage(ev), dx = q.x - p0.x, dy = q.y - p0.y, n = { ...r0 };
      if (mode === 'move') { n.x += dx; n.y = clamp(r0.y + dy, -10, DH - 30); }
      else {
        if (mode.includes('e')) n.w = Math.max(MINW, r0.w + dx);
        if (mode.includes('s')) n.h = Math.max(MINH, r0.h + dy);
        if (mode.includes('w')) { n.w = Math.max(MINW, r0.w - dx); n.x = r0.x + r0.w - n.w; }
        if (mode.includes('n')) { n.h = Math.max(MINH, r0.h - dy); n.y = r0.y + r0.h - n.h; }
      }
      setRect(n);
    };
    const up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); };
    el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  });
  el.addEventListener('pointermove', e => {
    if (e.buttons) return;
    const m = edgeMode(el, e);
    const c = m ? `var(--cur-${CURVAR[m]}), ${CURVAR[m]}-resize` : '';
    if (el.style.cursor !== c) el.style.cursor = c;
  });
}

// Explorer window for browsing and launching content from inside the stage.
const EX = { el: null, rect: { x: 180, y: 70, w: 500, h: 340 }, path: 'root', back: [], open: false };
const FOLDERS = {
  root: { title: 'My Computer', icon: 'icon-computer', items: () => [
    { icon: 'icon-folder', label: 'Visualizations', go: 'viz' }, { icon: 'icon-folder-pictures', label: 'My Videos', go: 'videos' },
    { icon: 'icon-folder-music', label: 'My Music', go: 'music' }, { icon: 'icon-recycle', label: 'Recycle Bin', go: 'bin' },
    { icon: 'icon-settings', label: 'VJ Control Panel', go: 'cp' }] },
  cp: { title: 'VJ Control Panel', icon: 'icon-settings', items: () => [...Object.entries(UTILS).map(([k, u]) => ({ icon: u.icon, label: u.title, run: () => openUtil(k) })),
    { icon: 'icon-drive', label: 'MPK Mini Setup', run: () => openMpk() },
    { icon: 'icon-network', label: 'Controls in a second window', run: () => openCtlWin() },
    { icon: 'icon-logoff', label: 'Use the side panel instead', run: () => setCtlMode('panel') }] },
  viz: { title: 'Visualizations', icon: 'icon-folder-open', items: () => VIZ_KEYS.map(k => ({ icon: VIZ[k].icon, label: VIZ[k].name, run: () => openContent(k) })) },
  videos: { title: 'My Videos', icon: 'icon-folder-pictures', items: () => [
    ...LIBRARY.filter(l => !media.some(m => m.key === l.key)).map(l => ({ icon: 'icon-image', label: l.name, run: () => openContent(l.key) })),
    ...media.map(m => ({ icon: 'icon-image', label: m.name, run: () => openContent(m.key) })),
    webcam ? { icon: 'icon-user', label: 'Webcam', run: () => openContent('webcam') } : { icon: 'icon-user', label: 'Start webcam', run: () => toggleWebcam() },
    screenCap ? { icon: 'icon-network', label: 'Screen share', run: () => openContent('screen') } : { icon: 'icon-network', label: 'Share screen/tab…', run: () => toggleScreen() },
    { icon: 'icon-folder-open', label: 'Add videos…', run: () => pickFile(true) }] },
  music: { title: 'My Music', icon: 'icon-folder-music', items: () => [
    ...ALBUMS.map(a => ({ icon: 'icon-folder-music', label: a, go: 'album:' + a })),
    { icon: 'icon-document', label: 'Open audio file…', run: () => startSource('file') },
    { icon: 'icon-network', label: 'Microphone / line-in', run: () => startSource('mic') },
    { icon: 'icon-internet', label: 'Browser tab audio', run: () => startSource('tab') }] },
  bin: { title: 'Recycle Bin', icon: 'icon-recycle', items: () => recycled.map((k, j) => ({ icon: contentInfo(k).icon, label: contentInfo(k).name, run: () => { recycled.splice(j, 1); if (VIZ[k] || mediaOf(k)) openContent(k); refreshExplorer(); } })) },
};
SHOWS.host.folders(FOLDERS);
for (const a of ALBUMS) FOLDERS['album:' + a] = { title: a + ' — ' + artistOf(a), icon: 'icon-folder-open',
  items: () => TRACKS.map((t, i) => [t, i]).filter(([t]) => t.album === a).map(([t, i]) => ({ icon: 'icon-cd', label: `${String(t.n).padStart(2, '0')} ${t.title}`, run: () => playTrack(i) })) };
let exItems = [];
function renderExplorer() {
  const F = FOLDERS[EX.path];
  // Like Explorer: folders first, then everything else, each A–Z.
  exItems = F.items().sort((a, b) => (!a.go - !b.go) || a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: 'base' }));
  EX.el.innerHTML = `<div class="xp-titlebar"><img class="icon" src="${AS(F.icon)}"><span class="xp-title">${F.title}</span>
    <div class="xp-controls"><span class="xp-btn-ctl" data-ctl="min"><img src="${AS('ctl-min')}" width="13"></span><span class="xp-btn-ctl" data-ctl="max"><img src="${AS('ctl-max')}" width="13"></span><span class="xp-btn-ctl close" data-ctl="close"><img src="${AS('ctl-close')}" width="13"></span></div></div>
    <div class="xp-menubar"><span>File</span><span>Edit</span><span>View</span><span>Favorites</span><span>Tools</span><span>Help</span></div>
    <div class="xp-addressbar"><button class="xp-button up" data-ctl="up"${EX.path === 'root' ? ' disabled' : ''}>⬆ Up</button>Address <span class="xp-input"><img src="${AS(F.icon)}">${F.title}</span></div>
    <div class="xbody">${exItems.map((it, j) => `<div class="xp-desk-icon" data-n="${j}"><img src="${AS(it.icon)}"><span>${esc(it.label)}</span></div>`).join('') || '<div class="empty">This folder is empty.</div>'}</div>
    <div class="xp-statusbar"><span>${exItems.length} objects</span><span style="flex:.5">Double-click to open</span></div>`;
}
function applyExRect() { const r = EX.rect; Object.assign(EX.el.style, { transform: `translate(${r.x}px,${r.y}px)`, width: r.w + 'px', height: r.h + 'px' }); }
function openExplorer(path = 'root') {
  if (path === 'cp' && ctlWin) { focusCtl(); return; } // the control panel is in its own window: go there, keep the stage clean
  if (!EX.el) {
    EX.el = mk('div', 'xp-window xwin'); D.xlayer.append(EX.el);
    attachDrag(EX.el, () => EX.rect, r => { EX.rect = r; EX.max = null; applyExRect(); }, () => (EX.el.style.zIndex = ++uz));
    EX.el.addEventListener('click', e => {
      const c = e.target.closest('[data-ctl]')?.dataset.ctl;
      if (c === 'close' || c === 'min') { EX.el.style.display = 'none'; EX.open = false; }
      else if (c === 'max') { if (EX.max) { EX.rect = EX.max; EX.max = null; } else { EX.max = EX.rect; EX.rect = DESK(); } applyExRect(); }
      else if (c === 'up') { EX.path = EX.back.pop() || 'root'; renderExplorer(); }
      const it = e.target.closest('[data-n]');
      if (it) { EX.el.querySelectorAll('[data-n].selected').forEach(x => x.classList.remove('selected')); it.classList.add('selected'); }
    });
    EX.el.addEventListener('dblclick', e => {
      const it = exItems[e.target.closest('[data-n]')?.dataset.n]; if (!it) return;
      if (it.go === 'cp' && ctlWin) focusCtl();
      else if (it.go) { EX.back.push(EX.path); EX.path = it.go; renderExplorer(); } else it.run();
    });
    EX.el.addEventListener('contextmenu', e => e.preventDefault());
  }
  if (EX.path !== path) { EX.back = path === 'root' ? [] : ['root']; EX.path = path; }
  renderExplorer(); applyExRect();
  EX.el.style.display = ''; EX.el.style.zIndex = ++uz; EX.open = true;
}
function refreshExplorer() { if (EX.open) renderExplorer(); }

function setManual(on) {
  S.manual = on; D.stage.classList.toggle('manual', on); syncUI(); save();
  status(on ? 'Manual: your mouse drives the desktop. Auto cursors and layout changes are paused (M to switch back).' : 'Auto: cursors and layout changes are back.');
}
// Inline the cursor SVGs with explicit sizes so CSS can use them (the files have only a viewBox).
async function loadCursors() {
  const defs = { arrow: [22, 30, 1.5, 1.5], ns: [24, 24, 12, 12], ew: [24, 24, 12, 12], nwse: [24, 24, 12, 12], nesw: [24, 24, 12, 12] }, K = 1.3;
  for (const [k, [w, h, hx, hy]] of Object.entries(defs)) {
    try {
      const svg = await (await fetch(AS(k === 'arrow' ? 'cursor-arrow' : 'cursor-resize-' + k))).text();
      const sized = svg.replace('<svg ', `<svg width="${Math.round(w * K)}" height="${Math.round(h * K)}" `);
      D.stage.style.setProperty('--cur-' + k, `url("data:image/svg+xml,${encodeURIComponent(sized)}") ${Math.round(hx * K)} ${Math.round(hy * K)}`);
    } catch {}
  }
}
function stepContent(w, dir = 1) {
  const ks = contentKeys(); setContent(w, ks[(ks.indexOf(w.content) + dir + ks.length) % ks.length]);
}
function setNWin(n) {
  n = clamp(Math.round(n), 0, 9); S.nWin = n;
  while (wins.length < n) {
    const w = mkWin(wins.length); wins.push(w); w.born = T;
    const k = S.contents[w.i]; setContent(w, VIZ[k] || mediaOf(k) ? k : VIZ_KEYS[w.i % VIZ_KEYS.length]);
  }
  while (wins.length > n) { const w = wins.pop(); w.el.remove(); if (solo === w) solo = null; }
  active = n ? active % n : 0; relayout(); updateTasks(); syncSlots(); syncUI(); save();
}

// Layout rects for n windows inside the desktop area.
function layoutRects(name, n) {
  const x0 = S.icons ? 100 : 16, x1 = SW - 16, y0 = 14, y1 = DH - 14, W = x1 - x0, H = y1 - y0, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, gap = 14;
  const R = [];
  const shrink = (r, k) => ({ x: r.x + r.w * (1 - k) / 2, y: r.y + r.h * (1 - k) / 2, w: r.w * k, h: r.h * k });
  if (n === 1 && name !== 'scatter') return [{ x: cx - W * 0.4, y: cy - H * 0.42, w: W * 0.8, h: H * 0.84 }];
  switch (name) {
    case 'grid': {
      let best = 1, bs = 1e9;
      for (let c = 1; c <= n; c++) { const r = Math.ceil(n / c), s = Math.abs(Math.log((W / c) / (H / r) / 1.5)); if (s < bs) { bs = s; best = c; } }
      const cols = best, rows = Math.ceil(n / cols), cw = (W - gap * (cols - 1)) / cols, ch = (H - gap * (rows - 1)) / rows;
      for (let i = 0; i < n; i++) {
        const r = Math.floor(i / cols), inRow = r === rows - 1 ? n - r * cols : cols, off = (cols - inRow) * (cw + gap) / 2;
        R.push({ x: x0 + off + (i % cols) * (cw + gap), y: y0 + r * (ch + gap), w: cw, h: ch });
      }
      break;
    }
    case 'hero': {
      const colW = W * 0.19, mw = W - 2 * (colW + gap * 2), mh = H * 0.8;
      R.push({ x: cx - mw / 2, y: cy - mh / 2, w: mw, h: mh });
      const left = Math.ceil((n - 1) / 2), right = n - 1 - left;
      for (const [cnt, x] of [[left, x0], [right, x1 - colW]]) {
        const hh = (H - gap * (cnt - 1)) / Math.max(cnt, 1);
        for (let j = 0; j < cnt; j++) R.push({ x, y: y0 + j * (hh + gap), w: colW, h: Math.min(hh, colW * 0.9) });
      }
      break;
    }
    case 'cascade': {
      const w = W * 0.5, h = H * 0.56, step = Math.min(48, (W - w) / n, (H - h) / n);
      const sx = cx - (w + step * (n - 1)) / 2, sy = cy - (h + step * (n - 1)) / 2;
      for (let i = 0; i < n; i++) R.push({ x: sx + i * step, y: sy + i * step, w, h });
      break;
    }
    case 'nested': {
      const full = { x: x0 + W * 0.04, y: y0 + H * 0.02, w: W * 0.92, h: H * 0.96 };
      for (let i = 0; i < n; i++) R.push(shrink(full, 1 - i * (0.8 / Math.max(1, n - 1))));
      break;
    }
    case 'ring': {
      const rx = W * 0.35, ry = H * 0.33, w = Math.min(W * 0.3, TAU * rx / n * 0.8), h = w * 0.7;
      for (let i = 0; i < n; i++) { const a = (i + ringTurn) / n * TAU - Math.PI / 2; R.push({ x: cx + Math.cos(a) * rx - w / 2, y: cy + Math.sin(a) * ry - h / 2, w, h }); }
      break;
    }
    case 'strip': {
      const w = (W - gap * (n - 1)) / n, h = Math.min(H * 0.6, w * 0.75 + 60);
      for (let i = 0; i < n; i++) R.push({ x: x0 + i * (w + gap), y: cy - h / 2 + (i % 2 ? 1 : -1) * Math.min(H * 0.14, (H - h) / 2), w, h });
      break;
    }
    case 'scatter': {
      let s = layoutSeed * 9301 + 49297; const r = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
      for (let i = 0; i < n; i++) { const w = W * (0.22 + r() * 0.2), h = w * (0.6 + r() * 0.2); R.push({ x: x0 + r() * (W - w), y: y0 + r() * (H - h), w, h }); }
      break;
    }
    case 'diagonal': {
      const w = W * 0.42, h = H * 0.46, flip = layoutSeed % 2;
      for (let i = 0; i < n; i++) { const u = i / (n - 1), x = x0 + (flip ? 1 - u : u) * (W - w); R.push({ x, y: y0 + u * (H - h), w, h }); }
      break;
    }
  }
  return R;
}
const TAU = Math.PI * 2;
function relayout() {
  const n = wins.length; if (!n) return;
  let order = wins.map((_, i) => wins[(i + rot) % n]);
  if (solo && wins.includes(solo)) order = [solo, ...order.filter(w => w !== solo)];
  const R = layoutRects(solo ? 'hero' : S.layout, n);
  order.forEach((w, i) => { w.tgt = R[i]; w.max = null; if (S.layout === 'nested' && !solo) w.z = 10 + i; });
  if (S.layout !== 'nested' || solo) order[0].z = Math.max(order[0].z, solo ? ++zTop : order[0].z);
}

// ---------- cursors ----------
const SPR = { arrow: { w: 22, h: 30, hx: 1.5, hy: 1.5 }, busy: { w: 32, h: 30, hx: 1.5, hy: 1.5 }, hourglass: { w: 24, h: 32, hx: 12, hy: 16 }, hand: { w: 28, h: 31, hx: 10, hy: 1.5 } };
const CS = 1.35, curs = [];
function setSpr(c, s) {
  c.spr = s; const p = SPR[s]; c.el.src = AS('cursor-' + s);
  c.el.style.width = p.w * CS + 'px'; c.el.style.height = p.h * CS + 'px'; c.el.style.transformOrigin = `${p.hx * CS}px ${p.hy * CS}px`;
}
function spot() {
  if (wins.length && Math.random() < 0.65) { const w = pick(wins); return { x: w.tgt.x + w.tgt.w * rand(0.2, 0.8), y: w.tgt.y + 14 }; }
  return { x: rand(60, SW - 60), y: rand(40, DH - 40) };
}
function aim(c, p, dur) { c.sx = c.x; c.sy = c.y; c.tx = p.x; c.ty = p.y; c.t0 = T; c.dur = dur ?? A.beatLen() * rand(0.5, 1.5); c.wait = rand(0.1, 1.2); }
function mkCursor(p, life = Infinity) {
  const el = mk('img', 'cur'); D.cursors.append(el);
  const c = { el, x: p.x, y: p.y, rot: 0, rotT: 0, click: 0, born: T, life, spr: 'arrow' };
  setSpr(c, 'arrow'); aim(c, spot()); curs.push(c); return c;
}
function removeCursor(c) { c.el.remove(); curs.splice(curs.indexOf(c), 1); }
function setCursorCount(n) {
  S.cursors = n;
  const base = curs.filter(c => c.life === Infinity);
  for (let i = base.length; i < n; i++) mkCursor(curs.length ? { x: curs[0].x, y: curs[0].y } : spot());
  base.slice(n).forEach(removeCursor);
}
function winAt(x, y) {
  let best = null;
  for (const w of wins) { const r = w.cur; if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h && (!best || w.z > best.z)) best = w; }
  return best;
}

// ---------- transient FX (folders, errors, marquees, ripples) ----------
const fx = [];
function addFx(type, el, parent, life, upd) { parent.append(el); const f = { type, el, t0: T, life, upd }; fx.push(f); upd(0, f); return f; }
function capFx(type, max) { const of = fx.filter(f => f.type === type); for (let i = 0; i < of.length - max; i++) { of[i].el.remove(); fx.splice(fx.indexOf(of[i]), 1); } }
let folderN = 0, folderPat = 0;
const PATS = ['ring', 'spiral', 'grid', 'diamond'];
function folderPos(i) {
  const cx = SW / 2, cy = DH / 2;
  switch (PATS[folderPat]) {
    case 'ring': { const per = 14, ring = Math.floor(i / per) % 3, a = (i % per) / per * TAU + ring * 0.22, r = 140 + ring * 100; return { x: cx + Math.cos(a) * r * 1.6, y: cy + Math.sin(a) * r }; }
    case 'spiral': { const k = i % 50, a = k * 0.55, r = 30 + k * 7; return { x: cx + Math.cos(a) * r * 1.6, y: cy + Math.sin(a) * r }; }
    case 'grid': { const k = i % 60, cols = 12; return { x: cx + ((k % cols) - (cols - 1) / 2) * 92, y: cy + (Math.floor(k / cols) - 2) * 100 }; }
    default: { const k = i % 40, side = Math.floor(k / 10), u = (k % 10) / 10, C = [[cx, cy - 270], [cx + 440, cy], [cx, cy + 270], [cx - 440, cy]], a = C[side], b = C[(side + 1) % 4]; return { x: lerp(a[0], b[0], u), y: lerp(a[1], b[1], u) }; }
  }
}
function spawnFolder(s) {
  const p = folderPos(folderN++), n = folderN;
  const el = mk('div', 'xp-desk-icon folder', `<img src="${AS(pick(['icon-folder', 'icon-folder', 'icon-folder-music', 'icon-folder-pictures']))}"><span>${n > 1 ? `New Folder (${n})` : 'New Folder'}</span>`);
  const life = A.beatLen() * 4 + s;
  addFx('folder', el, D.folders, life, (u, f) => {
    const t = (T - f.t0), sc = t < 0.18 ? backOut(t / 0.18) : 1;
    el.style.transform = `translate(${p.x - 38}px,${p.y - 24}px) scale(${sc})`; el.style.opacity = u > 0.75 ? 1 - (u - 0.75) * 4 : 1;
  });
  capFx('folder', 48);
}
const MSGS = ['The bass has performed an illegal operation and will be shut down.', 'Not enough memory to hold this drop.', 'Kick drum not responding. End now?',
  'A fatal exception 0E has occurred at 0028:C0011E36 in VXD BASS(01).', 'Windows cannot find "silence". Make sure you typed the name correctly.',
  'The snare is being used by another program.', 'Low disk space on drive (C:). Too many New Folders.', 'This operation has been cancelled due to restrictions in effect on this groove.'];
let errPhase = 0;
function spawnError(s, life = 2.4) {
  errPhase += 0.22;
  const x = SW / 2 + Math.sin(errPhase * 1.3) * 380 - 150, y = DH / 2 + Math.sin(errPhase * 0.8 + 1) * 200 - 60;
  const el = mk('div', 'xp-window err', `<div class="xp-titlebar"><span class="xp-title">${pick(['Error', 'Warning', 'System Error'])}</span><div class="xp-controls"><span class="xp-btn-ctl close"><img src="${AS('ctl-close')}" width="13"></span></div></div>
    <div class="eb"><img src="${AS(pick(['icon-error', 'icon-error', 'icon-warning']))}"><p>${pick(MSGS)}</p></div><div class="ea"><button class="xp-button">OK</button></div>`);
  el.style.zIndex = ++zTop;
  const f = addFx('error', el, D.errors, life, (u, f) => {
    const t = T - f.t0, sc = t < 0.12 ? lerp(0.6, 1, backOut(t / 0.12)) : 1;
    el.style.transform = `translate(${x}px,${y}px) scale(${sc})`; el.style.opacity = u > 0.7 ? 1 - (u - 0.7) / 0.3 : 1;
  });
  f.pos = { x, y };
  capFx('error', 40);
  return f;
}
function spawnMarquee(s) {
  const ax = rand(80, SW - 80), ay = rand(60, DH - 60), w = rand(160, 520) * (0.5 + s), h = rand(100, 320) * (0.5 + s), dx = Math.random() < 0.5 ? -1 : 1, dy = Math.random() < 0.5 ? -1 : 1;
  const el = mk('div', 'marq');
  addFx('marq', el, D.marqs, 0.4, u => {
    const g = easeIO(clamp(u / 0.45)), cw = w * g, ch = h * g;
    el.style.transform = `translate(${dx < 0 ? ax - cw : ax}px,${dy < 0 ? ay - ch : ay}px)`; el.style.width = cw + 'px'; el.style.height = ch + 'px';
    el.style.opacity = u > 0.55 ? 1 - (u - 0.55) / 0.45 : 1;
  });
  capFx('marq', 12);
}
function ripple(x, y) {
  const el = mk('div', 'rip');
  addFx('rip', el, D.marqs, 0.3, u => { el.style.transform = `translate(${x}px,${y}px) scale(${0.2 + u * 1.3})`; el.style.opacity = 1 - u; });
}

// ---------- actions ----------
let flash = 0, shake = 0, invUntil = 0;
// Photosensitive safety: full-screen flashes and inverts are capped at 3 per second (the WCAG / broadcast limit),
// whatever fires them (strobe, beat repeat, trigger rows, shows). A flash inside the gap is dropped, not queued.
const FLASH_GAP = 1 / 3;
let flashAt = -9, invAt = -9;
function bang(v) { if (T - flashAt < FLASH_GAP) return; flash = Math.max(flash, v); flashAt = T; }
const ACT = {
  pulse: s => wins.forEach(w => (w.pulse = Math.max(w.pulse, s))),
  flash: s => bang(0.25 + 0.6 * s),
  invert: () => { if (T - invAt < FLASH_GAP) return; invAt = T; invUntil = T + 0.09; },
  focus: () => { if (!wins.length) return; active = (active + 1) % wins.length; wins[active].z = ++zTop; updateTasks(); },
  layout: () => { S.layout = LAYOUTS[(LAYOUTS.indexOf(S.layout) + 1) % LAYOUTS.length]; folderPat = (folderPat + 1) % PATS.length; layoutSeed++; ringTurn++; relayout(); syncUI(); save(); },
  rotate: () => { rot++; ringTurn++; layoutSeed++; relayout(); },
  shuffle: () => { const ks = wins.map(w => w.content); wins.forEach((w, i) => setContent(w, ks[(i + 1) % ks.length])); },
  step: () => wins.length && stepContent(pick(wins), 1),
  error: s => spawnError(s),
  folder: s => { for (let i = 0, k = 1 + Math.floor(s * 2.5); i < k; i++) spawnFolder(s); },
  click: s => {
    for (const c of curs) {
      if (Math.random() > 0.35 + s * 0.65) continue;
      c.click = 1; ripple(c.x, c.y);
      const w = winAt(c.x, c.y); if (w) w.pulse = Math.max(w.pulse, 0.6 * s);
      if (c.spr !== 'arrow' && Math.random() < 0.3) { setSpr(c, 'arrow'); c.rotT = c.rot = 0; }
      aim(c, spot(), A.beatLen() * rand(0.4, 0.9));
    }
  },
  clone: s => {
    if (curs.length >= 40) return;
    const src = curs.length ? pick(curs) : { x: SW / 2, y: DH / 2 };
    for (let i = 0, k = 1 + Math.floor(s * 2); i < k; i++) { const c = mkCursor({ x: src.x, y: src.y }, T + A.beatLen() * 8); c.click = 1; }
  },
  hourglass: s => {
    for (let i = 0, k = 1 + Math.floor(s * 3); i < k && curs.length; i++) {
      const c = pick(curs);
      if (c.spr === 'arrow' || c.spr === 'hand') setSpr(c, 'hourglass');
      else if (c.spr === 'hourglass') { c.rotT += 180; if (Math.random() < 0.3) { setSpr(c, 'busy'); c.rotT = c.rot = 0; } }
      else setSpr(c, 'arrow');
    }
  },
  marquee: s => spawnMarquee(s),
  shake: s => (shake = Math.max(shake, s)),
  glitch: s => wins.forEach(w => (w.glitch = Math.max(w.glitch, s))),
  dolphin: s => { const n = s > 0.75 ? 2 + (Math.random() < 0.4) : 1; for (let i = 0; i < n; i++) AERO.leap(s, bodies(), i * 0.22); },
  bubbles: s => AERO.burst(s),
  stutter: () => { const seen = new Set(); for (const w of wins) { const m = mediaOf(w.content); if (m && !m.live && !seen.has(m)) { seen.add(m); m.el.currentTime = m.cue; } } },
};
SHOWS.host.acts(ACT);
const lamps = {}, HOLD = new Set(['layout', 'rotate', 'shuffle', 'step', 'click', 'clone', 'hourglass']);
function fire(trig, s = 1) {
  if (H.kill && !forceFire) return; // kill switch: only hits you play yourself get through
  for (const a of S.matrix[trig] || []) if (!(S.manual && HOLD.has(a))) ACT[a]?.(s);
  lamps[trig] = T;
}
A.on('kick', s => fire('kick', s));
A.on('snare', s => fire('snare', s));
A.on('hat', s => fire('hat', s));
A.on('beat', () => fire('beat', 1));
let barN = 0;
A.on('bar', () => { for (const m of media) m.cue = m.el.currentTime; if (++barN % S.barEvery === 0) fire('bar', 1); });

// ---------- modulation ----------
const M = {};
const knobSeen = {}; // last value each absolute MIDI knob sent
const bias = {}; // MIDI knob offsets, added on top of the modulation matrix (not saved)
let midiBend = 0, joyUp = 0, joyDn = 0, noteEnv = 0;
function srcVal(s) {
  switch (s) {
    case 'none': return 0;
    case 'bend': return Math.abs(midiBend);
    case 'note': return noteEnv;
    case 'level': return A.level;
    case 'kick': case 'snare': case 'hat': return A.env[s];
    case 'beat': return (1 - A.beatFrac()) ** 3;
    case 'lfo': return 0.5 + 0.5 * Math.sin(T * 0.6);
    default: return A.bands[s] || 0;
  }
}

// ---------- drawing window contents ----------
function noSignal(g, w, h, text) {
  const cols = ['#c0c0c0', '#c0c000', '#00c0c0', '#00c000', '#c000c0', '#c00000', '#0000c0'];
  cols.forEach((c, i) => { g.fillStyle = c; g.fillRect(i * w / 7, 0, w / 7 + 1, h * 0.7); });
  g.fillStyle = '#101010'; g.fillRect(0, h * 0.7, w, h * 0.3);
  const fs = Math.max(10, Math.round(h * 0.08));
  g.font = `bold ${fs}px Tahoma, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
  const tw = g.measureText(text).width + fs;
  g.fillStyle = '#0000aa'; g.fillRect(w / 2 - tw / 2, h * 0.35 - fs, tw, fs * 2);
  g.fillStyle = '#fff'; g.fillText(text, w / 2, h * 0.35);
}
function drawMedia(w, g, cw, ch, X) {
  const m = mediaOf(w.content), v = m && m.el;
  if (!v || v.readyState < 2 || !v.videoWidth) { noSignal(g, cw, ch, m ? 'Loading…' : 'Drop a video here'); return; }
  const z = (1 + M.vidZoom * 0.3) * (m.key === 'webcam' ? S.camZoom : 1), vr = v.videoWidth / v.videoHeight, cr = cw / ch;
  let sw, sh;
  if (vr > cr) { sh = v.videoHeight / z; sw = sh * cr; } else { sw = v.videoWidth / z; sh = sw / cr; }
  const sx = (v.videoWidth - sw) / 2, sy = (v.videoHeight - sh) / 2;
  const flip = m.key === 'webcam' && S.camFlip;
  if (flip) { g.save(); g.translate(cw, 0); g.scale(-1, 1); }
  if (m.key === 'webcam' && S.camFx !== 'none' && AERO.CAM_FX[S.camFx]) AERO.camFx(S.camFx, w.st, g, v, [sx, sy, sw, sh], cw, ch, A, X);
  else if (m.key === 'screen') AERO.feedback(w.st, g, v, [sx, sy, sw, sh], cw, ch, A, X, S.scr.screen);
  else g.drawImage(v, sx, sy, sw, sh, 0, 0, cw, ch);
  if (flip) g.restore();
}
function glitchFx(g, w, h, gl) {
  for (let i = 0, n = 2 + Math.floor(gl * 8); i < n; i++) {
    const y = Math.random() * h, hh = rand(2, h * 0.12), dx = (Math.random() - 0.5) * gl * w * 0.3;
    g.drawImage(g.canvas, 0, y, w, hh, dx, y, w, hh);
  }
}

// ---------- desktop composite (feeds Screen Mirror) ----------
const comp = mk('canvas'); comp.width = 640; comp.height = 360; const cg = comp.getContext('2d');
const wallImg = new Image();
fetch(AS('wallpaper-bliss')).then(r => r.text()).then(t => { wallImg.src = 'data:image/svg+xml,' + encodeURIComponent(t.replace('<svg ', '<svg width="1280" height="720" ')); }).catch(() => {});
function bodyRect(w) { const r = w.cur; return { x: r.x + 4, y: r.y + 30 + w.mb, w: r.w - 8, h: r.h - 52 - w.mb }; }
const bodies = () => wins.filter(w => !w.min).map(w => ({ rect: () => bodyRect(w) }));
function buildComposite() {
  const k = 0.5, aero = S.theme === 'aero';
  if (S.wall !== 'bliss') cg.drawImage(D.aerobg, 0, 0, 640, 360);
  else if (wallImg.complete && wallImg.naturalWidth) cg.drawImage(wallImg, 0, 0, 640, 360);
  else { cg.fillStyle = '#4a8ee0'; cg.fillRect(0, 0, 640, 360); }
  for (const w of wins.filter(w => !w.min).sort((a, b) => a.z - b.z)) {
    const r = w.cur, b = bodyRect(w);
    cg.fillStyle = aero ? 'rgba(200,235,255,.8)' : '#0a5ce8'; cg.fillRect(r.x * k, r.y * k, r.w * k, r.h * k);
    cg.fillStyle = aero ? 'rgba(235,248,255,.85)' : '#ece9d8'; cg.fillRect(r.x * k, (r.y + r.h - 22) * k, r.w * k, 22 * k);
    cg.drawImage(w.cv, b.x * k, b.y * k, b.w * k, b.h * k);
  }
  cg.drawImage(D.aerofx, 0, 0, 640, 360);
  cg.fillStyle = aero ? 'rgba(10,40,70,.7)' : '#245edb'; cg.fillRect(0, DH * k, 640, TB * k);
}

// ---------- per-frame update ----------
let last = performance.now(), statT = 0, clockT = 0;
function frame() {
  const now = performance.now(), dt = Math.min(0.05, (now - last) / 1000); last = now; T += dt;
  A.update(dt);
  perfFrame(dt);
  noteEnv *= Math.exp(-dt * 5);
  for (const k in MODS) M[k] = (H.kill ? 0 : srcVal(S.mods[k].src) * S.mods[k].amt) + (bias[k] || 0);
  const X = { dt, t: T, speed: 0.6 + M.vizSpeed * 1.6, stage: null, scr: S.scr.mirror, text: TXT, wa: S.wa };
  if (wins.some(w => w.content === 'mirror' && !w.min)) { buildComposite(); X.stage = comp; }
  if (!H.freeze) SHOWS.host.frame(dt, X, M);
  const settleK = 1 - Math.exp(-dt * 11), q = (S.pixel ? 0.5 : 1) * Math.max(0.5, stageScale);
  const updStatus = T - statT > 0.25; if (updStatus) statT = T;

  wins.forEach((w, idx) => {
    if (w.min !== w.hid) { w.el.style.display = w.min ? 'none' : ''; w.hid = w.min; }
    if (w.min) return;
    if (H.freeze) { w.born += dt; if (w.roll != null) w.roll += dt; return; } // Freeze: windows hold still too
    let moving = false;
    for (const p of ['x', 'y', 'w', 'h']) { const d = w.tgt[p] - w.cur[p]; w.cur[p] += d * settleK; if (Math.abs(d) > 1.5) moving = true; }
    w.pulse *= Math.exp(-dt * 8); w.glitch *= Math.exp(-dt * 6);
    const age = T - w.born, pop = age < 0.25 ? backOut(age / 0.25) : 1, sc = pop * (1 + 0.07 * (w.pulse + M.winPulse));
    const r = w.cur, el = w.el, P = w.disp = winFx(w, dt, sc);
    el.style.transform = `translate(${P.x.toFixed(1)}px,${P.y.toFixed(1)}px) rotate(${P.rot.toFixed(2)}deg) scale(${P.sc.toFixed(4)})`;
    const css = `${Math.round(r.w)}x${Math.round(r.h)}`;
    if (css !== w.css) { el.style.width = Math.round(r.w) + 'px'; el.style.height = Math.round(r.h) + 'px'; w.css = css; }
    el.style.zIndex = w.z;
    el.classList.toggle('inactive', idx !== active);

    // Canvas backing size follows the window once it settles (resizing resets feedback visualizers).
    // Shows marked hires keep full resolution in Pixelated mode. A canvas that would pass the size cap shrinks on both axes, so its aspect stays the window's.
    const wq = VIZ[w.content]?.hires ? Math.max(0.5, stageScale) : q, cw0 = (w.tgt.w - 8) * wq, ch0 = (w.tgt.h - 54 - w.mb) * wq, fq = Math.min(1, 960 / cw0, 600 / ch0);
    const tw = clamp(Math.round(cw0 * fq), 32, 960), th = clamp(Math.round(ch0 * fq), 24, 600);
    if (!w.ready || (!moving && (Math.abs(w.cv.width - tw) > tw * 0.08 || Math.abs(w.cv.height - th) > th * 0.08))) {
      w.cv.width = tw; w.cv.height = th; w.st = {}; w.ready = true;
      VIZ[w.content]?.init?.(w.st, tw, th, w.g);
    }
    const g = w.g, cw = w.cv.width, ch = w.cv.height, isViz = !!VIZ[w.content];
    const gl = Math.max(w.glitch, M.vizGlitch * 0.6);
    if (!H.freeze && !H.hang) {
      if (isViz) VIZ[w.content].draw(w.st, g, cw, ch, A, X); else drawMedia(w, g, cw, ch, X);
      if (gl > 0.04) glitchFx(g, cw, ch, gl);
    }
    const filt = isViz ? '' : `brightness(${(1 + M.vidBright * 0.9).toFixed(2)}) saturate(${(1 + M.vidSat * 1.5).toFixed(2)}) hue-rotate(${Math.round(M.vidHue * 360)}deg)`;
    if (filt !== w.filt) { w.cv.style.filter = filt; w.filt = filt; }
    if (updStatus) {
      w.s1.textContent = contentInfo(w.content).name;
      const m = mediaOf(w.content), t = m && !m.live ? m.el.currentTime : T;
      w.s2.textContent = m && m.live ? 'LIVE' : `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
    }
  });

  if (updStatus) { syncPads(); syncSections(); if (MPK.open && showNow() !== MPK.show) renderMpk(); }
  if (!H.freeze) {
    trailFrame(dt);
    AERO.frame(dt, A, { wall: S.wall, bubbles: S.bubbles });
    SHOWS.host.post(X);
  }
  loopFrame(dt);
  extrasFrame(dt, X);

  for (let i = curs.length - 1; i >= 0; i--) {
    const c = curs[i];
    if (T > c.life) { removeCursor(c); continue; }
    if (H.freeze) { c.t0 += dt; c.life += dt; continue; } // resume where it stopped
    const u = clamp((T - c.t0) / c.dur), e = easeIO(u);
    c.x = lerp(c.sx, c.tx, e); c.y = lerp(c.sy, c.ty, e);
    if (u >= 1 && T > c.t0 + c.dur + c.wait) aim(c, spot());
    c.click *= Math.exp(-dt * 14); c.rot += (c.rotT - c.rot) * (1 - Math.exp(-dt * 18));
    const p = SPR[c.spr], j = M.cursorJitter * 14, born = T - c.born < 0.15 ? backOut((T - c.born) / 0.15) : 1;
    const x = c.x - p.hx * CS + (Math.random() - 0.5) * j, y = c.y - p.hy * CS + (Math.random() - 0.5) * j;
    c.el.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) rotate(${c.rot.toFixed(1)}deg) scale(${((1 - c.click * 0.25) * born).toFixed(3)})`;
  }

  for (let i = fx.length - 1; i >= 0; i--) {
    const f = fx[i];
    if (H.freeze) { f.t0 += dt; continue; }
    const u = (T - f.t0) / f.life;
    if (u >= 1) { f.el.remove(); fx.splice(i, 1); } else f.upd(u, f);
  }

  flash *= Math.exp(-dt * 9); shake *= Math.exp(-dt * 10);
  D.flash.style.opacity = flash.toFixed(3);
  const sh = H.freeze ? 0 : shake + M.camShake, z = 1 + M.camZoom * 0.05;
  D.world.style.transform = `translate(${((Math.random() - 0.5) * sh * 24).toFixed(1)}px,${((Math.random() - 0.5) * sh * 16).toFixed(1)}px) scale(${z.toFixed(4)})`;
  D.stage.classList.toggle('inv', T < invUntil || H.inv);
  D.desk.style.filter = `hue-rotate(${Math.round(M.wallHue * 180)}deg) brightness(${(0.75 + M.wallBright * 0.6).toFixed(2)}) saturate(${(1 + M.wallHue * 0.5).toFixed(2)})`;
  D.crt.style.opacity = S.crt ? (0.35 + M.crt * 0.65).toFixed(2) : 0;
  D.stage.style.setProperty('--th', Math.round(M.titleHue * 300) + 'deg');
  if (T - clockT > 1) { clockT = T; D.clock.textContent = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); }
  D.traybpm.textContent = (LOOP.rec ? '● REC  ' : '') + `♪ ${Math.round(A.bpm)}`;

  if (ctlWin || document.body.classList.contains('ui') || S.ctlMode === 'desktop') drawPanel();
  (outWin && !outWin.closed ? outWin : window).requestAnimationFrame(frame);
}

// ---------- stage fit / pop-out / fullscreen ----------
function fit() {
  const r = host.getBoundingClientRect(), s = Math.min(r.width / SW, r.height / SH) || 1;
  stageScale = s;
  D.stage.style.transform = `translate(${((r.width - SW * s) / 2).toFixed(1)}px,${((r.height - SH * s) / 2).toFixed(1)}px) scale(${s})`;
}
function popOut() {
  if (outWin && !outWin.closed) { outWin.focus(); return; }
  outWin = window.open('', 'xpvj-output', 'width=1280,height=720');
  if (!outWin) { status('The pop-out was blocked. Allow pop-ups for this page.'); return; }
  const d = outWin.document;
  d.open();
  d.write(`<!doctype html><html><head><meta charset="utf-8"><title>XP VJ — Output</title><link rel="stylesheet" href="${new URL('../xp.css', location)}"><link rel="stylesheet" href="${new URL('vj.css', location)}"></head><body class="xp out"><div id="view"></div></body></html>`);
  d.close();
  host = d.getElementById('view'); host.append(D.stage);
  document.body.classList.add('popped');
  outWin.addEventListener('resize', fit); outWin.addEventListener('keydown', onKey); outWin.addEventListener('keyup', onKeyUp); trackWin(outWin);
  outWin.addEventListener('pagehide', () => { host = D.view; D.view.append(D.stage); document.body.classList.remove('popped'); outWin = null; fit(); requestAnimationFrame(frame); });
  setTimeout(fit, 50); fit();
  outWin.requestAnimationFrame(frame);
}
function fullscreen() {
  const d = host.ownerDocument;
  if (d.fullscreenElement) d.exitFullscreen();
  else { d.documentElement.requestFullscreen?.(); if (d === document) toggleUI(false); }
}
function toggleUI(on) { document.body.classList.toggle('ui', ctlWin ? false : on); setTimeout(fit, 0); }
// The side panel in its own window, e.g. on a second screen. The same DOM nodes move over, so every control keeps working.
function openCtlWin() {
  if (ctlWin && !ctlWin.closed) { ctlWin.focus(); return; }
  const w = window.open('', 'xpvj-controls', 'width=1100,height=860');
  if (!w) { status('The controls window was blocked. Allow pop-ups for this page.'); return; }
  const prev = S.ctlMode, d = w.document;
  d.open();
  d.write(`<!doctype html><html class="ctl"><head><meta charset="utf-8"><title>XP VJ — Controls</title><link rel="stylesheet" href="${new URL('../xp.css', location)}"><link rel="stylesheet" href="${new URL('vj.css', location)}"></head><body class="xp"></body></html>`);
  d.close();
  setCtlMode('panel'); ctlPrev = prev;
  ctlWin = w; d.body.append(PANEL); toggleUI(false);
  if (EX.open && EX.path === 'cp') { EX.el.style.display = 'none'; EX.open = false; }
  D.startmenu.hidden = true;
  w.addEventListener('keydown', onKey); w.addEventListener('keyup', onKeyUp); trackWin(w);
  w.addEventListener('pagehide', () => { if (ctlWin === w) { dockCtl(); setCtlMode(ctlPrev); } });
  status('Controls are in their own window: drag it to your second screen. Close it (or press K) to bring them back.');
}
// Bring the controls window forward, optionally scrolled to one section (a fieldset id).
function focusCtl(fs) {
  if (!ctlWin) return;
  ctlWin.focus();
  const el = fs && ctlWin.document.getElementById(fs);
  if (el) { el.scrollIntoView({ block: 'start', behavior: 'smooth' }); el.animate([{ outline: '3px solid #316ac5' }, { outline: '3px solid transparent' }], { duration: 1200 }); }
}
function dockCtl() {
  if (!ctlWin) return;
  const w = ctlWin; ctlWin = null; if (actWin === w) actWin = window;
  document.body.append(PANEL); if (!w.closed) w.close();
}
window.addEventListener('pagehide', () => ctlWin?.close());

// ---------- audio sources ----------
function status(msg) { $('status').textContent = msg; }
async function startSource(src, file) {
  try {
    if (src === 'file' && !file) { pickFile(false); return; }
    status('Starting…');
    if (src === 'track') {
      const t = TRACKS[S.track]; if (!t) throw new Error('No tracks found. Run npm run vj:tracks');
      try { await A.useFile(t.src, `"${t.title}" — ${t.artist || 'glaciære'}, ${t.album} (${t.lic || 'CC BY 4.0'})`); }
      catch (e) { throw new Error(`Couldn't play "${t.title}". Is it downloaded to assets/audio/glaciaere/? (${e.message || e})`); }
      A.el.loop = !S.autoNext;
    }
    else if (src === 'mic') await A.useMic($('dev').value || undefined);
    else if (src === 'tab') await A.useTab(aw().navigator);
    else if (src === 'file') { await A.useFile(file, file.name); A.el.loop = true; }
    trackOn = src === 'track';
    A.setGain(S.gain);
    status('Listening: ' + A.srcName);
    refreshDevices();
  } catch (e) { status('⚠ ' + (e.message || e)); }
}
function playTrack(i) {
  S.track = (i + TRACKS.length) % TRACKS.length; syncTracks(); save(); return startSource('track');
}
function stepTrack(d) {
  // While another source is live, prev/next only moves the selection; it starts playback from a track or nothing.
  if (A.srcKind === 'file' && trackOn || A.srcKind === 'none') playTrack(S.track + d);
  else { S.track = (S.track + d + TRACKS.length) % TRACKS.length; syncTracks(); save(); }
}
function syncTracks() { QA('.trackpick').forEach(sel => (sel.value = S.track)); }
A.onEnded = () => { if (S.autoNext && A.srcKind === 'file' && trackOn) playTrack(S.track + 1); };
// ---------- audio effects ----------
function setFx(patch) { Object.assign(S.fx, patch); A.setFx(S.fx); syncFx(); save(); }
function fxPreset(k) { setFx(k === 'off' ? { on: false } : { ...FX_CLEAR, on: true, ...FXPRE[k][1] }); }
function syncFx() {
  const el = $('fs-fx'); if (!el) return;
  el.querySelectorAll('[data-fx]').forEach(r => {
    const k = r.dataset.fx, v = S.fx[k]; r.value = v;
    el.querySelector(`[data-fxv="${k}"]`).textContent = k !== 'time' ? Math.round(v * 100) + '%' : v < 1 ? Math.round(v * 1000) + 'ms' : '1s';
  });
  $('fxon').checked = S.fx.on; $('fxmon').checked = S.fx.monitor;
}
async function refreshDevices() {
  const sel = $('dev'), cur = sel.value, ds = await A.devices();
  sel.innerHTML = '<option value="">Default input</option>' + ds.map((d, i) => `<option value="${esc(d.deviceId)}">${esc(d.label || 'Input ' + (i + 1))}</option>`).join('');
  sel.value = cur;
}

// ---------- panel ----------
const meters = $('meters'), mg = meters.getContext('2d');
function drawPanel() {
  const w = meters.width, h = meters.height, B = ['sub', 'bass', 'lowmid', 'mid', 'himid', 'high'];
  mg.fillStyle = '#000'; mg.fillRect(0, 0, w, h);
  mg.font = '18px Tahoma, sans-serif'; mg.textBaseline = 'alphabetic';
  const bw = 66;
  B.forEach((k, i) => {
    const v = A.bands[k], x = 10 + i * (bw + 8), bh = v * (h - 40);
    mg.fillStyle = `hsl(${120 - v * 120},90%,45%)`; mg.fillRect(x, h - 28 - bh, bw, bh);
    mg.fillStyle = '#9ab'; mg.fillText(k, x, h - 6);
  });
  const lx = 10 + 6 * (bw + 8) + 6;
  [['kick', '#ff5a3c'], ['snare', '#ffd34d'], ['hat', '#5ad1ff']].forEach(([k, c], i) => {
    const v = A.env[k], y = 14 + i * 40;
    mg.fillStyle = '#222'; mg.beginPath(); mg.arc(lx + 16, y + 12, 14, 0, TAU); mg.fill();
    mg.globalAlpha = clamp(v * 1.4); mg.fillStyle = c; mg.beginPath(); mg.arc(lx + 16, y + 12, 14, 0, TAU); mg.fill(); mg.globalAlpha = 1;
    mg.fillStyle = '#9ab'; mg.fillText(k, lx + 38, y + 18);
  });
  for (let b = 0; b < 4; b++) {
    mg.fillStyle = A.beatInBar() === b ? (b ? '#7be47d' : '#ff5a3c') : '#333';
    mg.fillRect(lx + 4 + b * 34, h - 26, 26, 18);
  }
  $('bpm').textContent = `${A.bpm.toFixed(1)} BPM`;
  for (const [k] of TRIGS) Q1(`th[data-lamp=${k}]`)?.classList.toggle('on', T - (lamps[k] ?? -9) < 0.08);
}
function buildPanel() {
  $('layout').innerHTML = LAYOUTS.map((l, i) => `<option value="${l}">${i + 1}. ${l}</option>`).join('');
  $('mx').innerHTML = `<tr><th></th>${TRIGS.map(([k, l]) => `<th class="lamp" data-lamp="${k}">${l}</th>`).join('')}</tr>` +
    Object.entries(ACTS).map(([a, label]) => `<tr><td>${label}</td>${TRIGS.map(([k]) => `<td><input type="checkbox" data-t="${k}" data-a="${a}"></td>`).join('')}</tr>`).join('');
  let modGrp; // a heading row each time the element changes
  $('mods').innerHTML = Object.entries(MODS).map(([k, [label, , , grp]]) => `${grp !== modGrp ? `<tr class="grp"><td colspan="3">${modGrp = grp}</td></tr>` : ''}<tr><td>${label}</td><td><select data-ms="${k}">${MOD_SRC.map(s => `<option>${s}</option>`).join('')}</select></td><td><input type="range" data-ma="${k}" min="0" max="1.5" step="0.05"></td></tr>`).join('');
  $('camfx').innerHTML = Object.entries(AERO.CAM_FX).map(([k, n]) => `<option value="${k}">${n}</option>`).join('');
  $('starters').innerHTML = Object.entries(STARTERS).map(([k, s]) => `<button class="xp-button" data-start="${k}">${s.name}</button>`).join('') + (store.get('xpvj.prev') ? '<button class="xp-button" data-start="prev">Previous session</button>' : '');
  $('presets').innerHTML = [1, 2, 3, 4, 5, 6].map(i => `<button class="xp-button" data-p="${i}">${i}</button>`).join('');

  document.querySelectorAll('[data-src]').forEach(b => b.addEventListener('click', () => startSource(b.dataset.src)));
  $('addvid').addEventListener('click', () => pickFile(true));
  $('cam').addEventListener('click', toggleWebcam);
  const trackOpts = ALBUMS.map(a => `<optgroup label="${esc(a + ' — ' + artistOf(a))}">` + TRACKS.map((t, i) => t.album === a ? `<option value="${i}">${String(t.n).padStart(2, '0')} ${esc(t.title)}</option>` : '').join('') + '</optgroup>').join('');
  QA('.trackpick').forEach(sel => { sel.innerHTML = trackOpts; sel.addEventListener('change', e => playTrack(+e.currentTarget.value)); });
  syncTracks();
  $('tprev').addEventListener('click', () => stepTrack(-1));
  $('tnext').addEventListener('click', () => stepTrack(1));
  $('tshuf').addEventListener('click', () => playTrack(Math.floor(Math.random() * TRACKS.length)));
  $('autonext').addEventListener('change', e => { S.autoNext = e.target.checked; if (A.el && trackOn) A.el.loop = !S.autoNext; save(); });
  $('pp').addEventListener('click', () => A.togglePlay());
  $('dev').addEventListener('change', () => { if (A.srcKind === 'mic') startSource('mic'); });
  $('gain').addEventListener('input', e => { S.gain = +e.target.value; A.setGain(S.gain); syncUI(); save(); });
  document.querySelectorAll('[data-sens]').forEach(r => r.addEventListener('input', () => { S.sens[r.dataset.sens] = +r.value; A.sens[r.dataset.sens] = +r.value; save(); }));
  $('fxpre').innerHTML = Object.entries(FXPRE).map(([k, [label]]) => `<button class="xp-button" data-fxp="${k}">${label}</button>`).join('');
  $('fxrows').innerHTML = Object.entries(FXP).map(([k, [label, min, max]]) => `<div class="row"><span class="l">${label}</span><input type="range" data-fx="${k}" min="${min}" max="${max}" step="0.01"><span class="v" data-fxv="${k}"></span></div>`).join('');
  // Moving an effect slider switches the effects on (the volume slider works either way).
  $('fs-fx').addEventListener('input', e => { const k = e.target.dataset.fx; if (k) setFx({ [k]: +e.target.value, on: k === 'vol' ? S.fx.on : true }); });
  $('fs-fx').addEventListener('click', e => { const k = e.target.dataset.fxp; if (k) fxPreset(k); });
  $('fxon').addEventListener('change', e => setFx({ on: e.target.checked }));
  $('fxmon').addEventListener('change', e => setFx({ monitor: e.target.checked }));
  $('tap').addEventListener('click', () => { A.tap(); S.autoBpm = false; syncUI(); });
  $('resync').addEventListener('click', () => A.resync());
  $('autobpm').addEventListener('change', e => { S.autoBpm = A.autoBpm = e.target.checked; save(); });
  $('nwin').addEventListener('input', e => setNWin(+e.target.value));
  $('layout').addEventListener('change', e => { S.layout = e.target.value; solo = null; relayout(); save(); });
  $('barevery').addEventListener('change', e => { S.barEvery = +e.target.value; save(); });
  // Shortcuts for the two things a blank project leaves off: layout changes on the bar, and a cursor swarm.
  const setTrig = (t, a, on) => { const l = S.matrix[t] = (S.matrix[t] || []).filter(x => x !== a); if (on) l.push(a); };
  $('autolayout').addEventListener('change', e => { setTrig('bar', 'layout', e.target.checked); syncUI(); save(); });
  $('swarmc').addEventListener('change', e => { const on = e.target.checked; setCursorCount(on ? 6 : 1); setTrig('snare', 'click', on); syncUI(); save(); });
  $('rand').addEventListener('click', randomize);
  $('mx').addEventListener('change', e => {
    const { t, a } = e.target.dataset; if (!t) return;
    const set = new Set(S.matrix[t]); e.target.checked ? set.add(a) : set.delete(a); S.matrix[t] = [...set]; save();
  });
  $('mods').addEventListener('input', e => {
    const d = e.target.dataset;
    if (d.ms) S.mods[d.ms].src = e.target.value;
    if (d.ma) S.mods[d.ma].amt = +e.target.value;
    save();
  });
  $('ncur').addEventListener('input', e => { setCursorCount(+e.target.value); syncUI(); save(); });
  for (const [id, key] of [['pixel', 'pixel'], ['crtc', 'crt'], ['iconsc', 'icons'], ['taskc', 'taskbar']])
    $(id).addEventListener('change', e => { S[key] = e.target.checked; applyScene(); save(); });
  $('manualc').addEventListener('change', e => setManual(e.target.checked));
  $('screen').addEventListener('click', toggleScreen);
  buildScr();
  $('theme').addEventListener('change', e => { S.theme = e.target.value; applyScene(); save(); });
  $('wall').addEventListener('change', e => { S.wall = e.target.value; applyScene(); save(); });
  $('bubbles').addEventListener('input', e => { S.bubbles = +e.target.value; save(); });
  $('dolphinbtn').addEventListener('click', () => ACT.dolphin(1));
  $('burstbtn').addEventListener('click', () => ACT.bubbles(1));
  $('stopbub').addEventListener('click', stopBubbles);
  $('camfx').addEventListener('change', e => setCamFx(e.target.value));
  $('aeropreset').addEventListener('click', goAero);
  $('todesk').addEventListener('click', () => setCtlMode('desktop'));
  $('toctl').addEventListener('click', openCtlWin);
  $('looprec').addEventListener('click', toggleRec);
  $('loopundo').addEventListener('click', undoLoop);
  $('loopclear').addEventListener('click', clearLoops);
  $('looplen').addEventListener('change', e => { S.loopBars = +e.target.value; save(); });
  $('loopcur').innerHTML = loopCurOpts() + '<option value="random">Random (each layer)</option>';
  $('loopcur').addEventListener('change', e => { S.loopCur = e.target.value; save(); });
  $('looplayers').addEventListener('change', e => {
    const c = e.target.dataset.lc; if (c == null) return;
    setLoopCur(LOOP.layers[+c], e.target.value); syncLoopUI();
  });
  $('looplayers').addEventListener('click', e => {
    const m = e.target.dataset.lm, x = e.target.dataset.lx;
    if (m != null) { const L = LOOP.layers[+m]; L.muted = !L.muted; if (L.muted && L.press) loopDispatch(L, { type: 'up', x: L.x, y: L.y, button: 0 }); syncLoopUI(); }
    if (x != null) removeLoop(LOOP.layers[+x]);
  });
  $('popout').addEventListener('click', popOut);
  $('fs').addEventListener('click', fullscreen);
  $('pclose').addEventListener('click', () => (ctlWin ? ctlWin.close() : toggleUI(false)));
  $('presets').addEventListener('click', e => {
    const i = e.target.dataset.p; if (!i) return;
    if (e.shiftKey) { store.set('xpvj.p' + i, S); status(`Saved preset ${i}`); }
    else { const p = store.get('xpvj.p' + i); if (!p) { status(`Preset ${i} is empty. Shift+click to save.`); return; } loadProject(p, `Loaded preset ${i}`); }
    syncUI();
  });
  $('starters').addEventListener('click', e => {
    const k = e.target.dataset.start; if (!k) return;
    if (k === 'prev') { const p = store.get('xpvj.prev'); if (p) loadProject(p, 'Loaded your previous session'); return; }
    if (k === 'blank') { clearLoops(); AERO.clearBubbles(); }
    loadProject(STARTERS[k].make(), k === 'blank' ? 'New blank project' : `Loaded ${STARTERS[k].name}`);
  });
}
function syncSlots() {
  const el = $('slots'); if (!el) return;
  const ks = contentKeys();
  const opts = ks.map(k => `<option value="${esc(k)}">${esc(contentInfo(k).name)}</option>`).join('');
  if (el.children.length !== wins.length || el.dataset.opts !== String(ks.length)) {
    el.innerHTML = wins.map((w, i) => `<div class="row"><span class="l">Window ${i + 1}</span><select class="grow" data-slot="${i}">${opts}</select></div>`).join('');
    el.dataset.opts = String(ks.length);
    el.querySelectorAll('select').forEach(s => s.addEventListener('change', () => setContent(wins[+s.dataset.slot], s.value)));
  }
  wins.forEach((w, i) => { const s = el.querySelector(`[data-slot="${i}"]`); if (s && s.value !== w.content) s.value = w.content; });
}
function syncMediaUI() {
  $('vids').innerHTML = [...media, ...(webcam ? [webcam] : []), ...(screenCap ? [screenCap] : [])].map(m => `<div class="vid"><img src="${AS(contentInfo(m.key).icon)}" width="16"><span title="${esc(m.name)}">${esc(m.name)}</span><button class="xp-button" data-rm="${esc(m.key)}">✕</button></div>`).join('');
  $('vids').querySelectorAll('[data-rm]').forEach(b => b.addEventListener('click', () => (b.dataset.rm === 'webcam' ? toggleWebcam() : b.dataset.rm === 'screen' ? toggleScreen() : removeVideo(b.dataset.rm))));
  $('cam').textContent = webcam ? 'Stop webcam' : 'Webcam';
  $('screen').textContent = screenCap ? 'Stop screen share' : 'Share screen/tab';
  syncSlots(); refreshExplorer();
}
function syncUI() {
  SHOWS.host.sync();
  $('gain').value = S.gain; $('gainv').textContent = S.gain.toFixed(2);
  QA('[data-sens]').forEach(r => (r.value = S.sens[r.dataset.sens]));
  $('autobpm').checked = A.autoBpm; $('autonext').checked = S.autoNext; syncTracks(); syncFx();
  $('nwin').value = S.nWin; $('nwinv').textContent = S.nWin;
  $('layout').value = S.layout; $('barevery').value = S.barEvery;
  QA('#mx input').forEach(c => (c.checked = (S.matrix[c.dataset.t] || []).includes(c.dataset.a)));
  for (const k in MODS) { Q1(`[data-ms="${k}"]`).value = S.mods[k].src; Q1(`[data-ma="${k}"]`).value = S.mods[k].amt; }
  $('looplen').value = S.loopBars; $('loopcur').value = S.loopCur = S.loopCur === 'random' || LOOP_CURS[S.loopCur] ? S.loopCur : 'arrow';
  $('ncur').value = S.cursors; $('ncurv').textContent = S.cursors;
  $('autolayout').checked = S.matrix.bar.includes('layout'); $('swarmc').checked = S.cursors > 1;
  $('pixel').checked = S.pixel; $('crtc').checked = S.crt; $('iconsc').checked = S.icons; $('taskc').checked = S.taskbar; $('manualc').checked = S.manual; $('theme').value = S.theme; $('wall').value = S.wall; $('bubbles').value = S.bubbles; $('camfx').value = S.camFx;
  QA('[data-p]').forEach(b => b.classList.toggle('has', !!store.get('xpvj.p' + b.dataset.p)));
  syncScr(); syncExtras();
}
function applyScene() {
  D.stage.classList.toggle('manual', S.manual); D.stage.classList.toggle('aero', S.theme === 'aero');
  D.stage.classList.remove('wall-aqua', 'wall-meadow'); if (S.wall !== 'bliss') D.stage.classList.add('wall-' + S.wall); D.stage.classList.toggle('pixel', S.pixel); D.stage.classList.toggle('noicons', !S.icons); D.stage.classList.toggle('notaskbar', !S.taskbar);
  D.stage.classList.toggle('wall-anim', S.wall !== 'bliss');
  relayout();
}
function applyAll() {
  SHOWS.host.bind(S);
  A.sens = { ...S.sens }; A.autoBpm = S.autoBpm; A.setGain(S.gain); A.setFx(S.fx);
  setNWin(S.nWin);
  wins.forEach((w, i) => { const k = S.contents[i]; if (k && k !== w.content && (VIZ[k] || mediaOf(k))) setContent(w, k); });
  setCursorCount(S.cursors); applyScene(); syncUI();
}
// Everything that makes bubbles, switched off at once: the ambient slider, "Bubble burst" in the trigger rows,
// recorded bubble presses in the looper, and the ones already on screen.
function stopBubbles() {
  S.bubbles = 0; knobSeen.bubbles = null;
  for (const t in S.matrix) S.matrix[t] = S.matrix[t].filter(a => a !== 'bubbles');
  for (const L of LOOP.layers) L.ev = L.ev.filter(e => !(e.type === 'key' && e.key === 'u') && !(e.type === 'midi' && e.id === 'act:bubbles'));
  AERO.clearBubbles(); syncUI(); syncLoopUI(); save(); status('Bubbles stopped.');
}
function setCamFx(k) {
  S.camFx = AERO.CAM_FX[k] ? k : 'none'; $('camfx').value = S.camFx; save(); fillWinMenu();
  status(`Webcam effect: ${AERO.CAM_FX[S.camFx]}` + (webcam ? '' : ' (start the webcam to see it)'));
}
function nextCamFx() { const ks = Object.keys(AERO.CAM_FX); setCamFx(ks[(ks.indexOf(S.camFx) + 1) % ks.length]); }
// Replace the project (windows, triggers, modulation, look). MIDI mappings and where the controls live stay put.
function loadProject(p, msg) {
  const { midi, ctlMode, autoScene } = S; S = merge(defaults(), p); Object.assign(S, { midi, ctlMode, autoScene, v: 3 });
  applyAll(); save(); status(msg);
}
function goAero() {
  S.theme = 'aero'; S.wall = 'aqua'; S.bubbles = 0.5;
  for (const [t, a] of [['bar', 'dolphin'], ['kick', 'bubbles']]) if (!S.matrix[t].includes(a)) S.matrix[t].push(a);
  ['aurora', 'bubbles', 'mirror', 'radial'].forEach((k, i) => { if (wins[i]) setContent(wins[i], k); });
  applyScene(); syncUI(); save(); ACT.dolphin(1);
}
function randomize() {
  const ks = contentKeys(), vids = ks.filter(k => !VIZ[k]);
  const bag = [...VIZ_KEYS].sort(() => Math.random() - 0.5);
  wins.forEach((w, i) => setContent(w, vids.length && Math.random() < 0.4 ? pick(vids) : bag[i % bag.length]));
}

// ---------- keyboard + drag/drop ----------
const REC_KEYS = new Set(['q', 'w', 'e', ' ', 'd', 'u', 'x', 'n', 'g', 'i', 'c', 'b']);
// Arrow keys hold gravity in that direction (two at once for a diagonal), the same as the Gravity pads.
const GRAV_KEYS = { arrowdown: 'gravity', arrowup: 'gravu', arrowleft: 'gravl', arrowright: 'gravr' };
function onKeyUp(e) { const g = GRAV_KEYS[e.key.toLowerCase()]; if (g) H[g] = false; }
function onKey(e) {
  const t = e.target;
  if (e.metaKey || e.ctrlKey || e.altKey || (t && (t.tagName === 'SELECT' || (t.tagName === 'INPUT' && !['range', 'checkbox'].includes(t.type))))) return;
  const k = e.key.toLowerCase();
  if (GRAV_KEYS[k]) { if (t?.tagName !== 'INPUT') { H[GRAV_KEYS[k]] = true; e.preventDefault(); } return; } // on a focused slider the arrows still move the slider
  const map = {
    h: () => (S.ctlMode === 'desktop' ? D.stage.classList.toggle('hideutil') : toggleUI()), f: fullscreen, p: popOut, t: () => { A.tap(); S.autoBpm = false; syncUI(); }, y: () => A.resync(),
    ' ': () => ACT.flash(1), b: () => D.stage.classList.toggle('blackout'), i: ACT.invert, g: () => ACT.glitch(1), x: () => ACT.error(1),
    n: () => ACT.folder(1), c: () => ACT.clone(1), q: () => A.trigger('kick', 1), w: () => A.trigger('snare', 1), e: () => A.trigger('hat', 1),
    r: randomize, l: ACT.layout, m: () => setManual(!S.manual), o: () => openExplorer('root'), j: openMpk, escape: () => { allOff(); if (saver) { saverOff(); syncPads(); } if (MPK.detect) { MPK.detect = false; renderMpk(); } }, d: () => ACT.dolphin(1), u: () => (e.shiftKey ? stopBubbles() : ACT.bubbles(1)), v: nextCamFx,
    k: () => setCtlMode(S.ctlMode === 'desktop' ? 'panel' : 'desktop'), s: openCtlWin, v: () => setFx({ on: !S.fx.on }),
    a: () => { S.theme = S.theme === 'aero' ? 'luna' : 'aero'; applyScene(); syncUI(); save(); }, ',': () => stepTrack(-1), '.': () => stepTrack(1), '[': () => setNWin(S.nWin - 1), ']': () => setNWin(S.nWin + 1),
  };
  map.z = () => (e.shiftKey ? undoLoop() : toggleRec());
  Object.assign(map, SHOWS.host.keymap);
  Object.assign(map, XKEYS);
  if (map[k] && LOOP.rec && e.isTrusted && !e.shiftKey && REC_KEYS.has(k)) LOOP.rec.ev.push({ b: A.beatPos - LOOP.rec.origin, type: 'key', key: k });
  if (map[k]) { e.preventDefault(); map[k](); }
  else if (k >= '1' && k <= '8') { S.layout = LAYOUTS[+k - 1]; solo = null; relayout(); syncUI(); save(); }
}
window.addEventListener('keydown', onKey); window.addEventListener('keyup', onKeyUp);
window.addEventListener('blur', () => { for (const g of Object.values(GRAV_KEYS)) H[g] = false; }); // a key released in another app never sends keyup
window.addEventListener('resize', fit);
let dragDepth = 0;
window.addEventListener('dragenter', e => { e.preventDefault(); dragDepth++; document.body.classList.add('dragging'); });
window.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('dragging'); } });
window.addEventListener('dragover', e => e.preventDefault());
window.addEventListener('drop', e => { e.preventDefault(); dragDepth = 0; document.body.classList.remove('dragging'); handleFiles(e.dataTransfer.files); });
document.addEventListener('fullscreenchange', fit);

// ---------- utility programs: the control panel, but as windows on the desktop ----------
const UTILS = {
  audio: { title: 'Audio Mixer', icon: 'icon-folder-music', desc: 'Inputs, levels, beat', fs: ['fs-audio'], w: 390, h: 540 },
  fx: { title: 'Conference Call', icon: 'icon-internet', desc: 'Echo, dropouts, howl', fs: ['fs-fx'], w: 380, h: 440 },
  aero: { title: 'Display Properties', icon: 'icon-settings', desc: 'Aero, wallpaper, cursors', fs: ['fs-aero', 'fs-scene'], w: 390, h: 470 },
  wins: { title: 'Window Manager', icon: 'icon-computer', desc: 'Layouts and contents', fs: ['fs-windows'], w: 380, h: 470 },
  media: { title: 'Media Library', icon: 'icon-folder-pictures', desc: 'Videos, webcam, screen', fs: ['fs-media', 'fs-scr'], w: 380, h: 520 },
  trig: { title: 'Trigger Matrix', icon: 'icon-search', desc: 'Hits → actions', fs: ['fs-trig'], w: 360, h: 560 },
  mods: { title: 'Modulation', icon: 'icon-network', desc: 'Bands → parameters', fs: ['fs-mods'], w: 360, h: 430 },
  midi: { title: 'MIDI Controller', icon: 'icon-drive', desc: 'Pads, keys, knobs', fs: ['fs-midi'], w: 370, h: 230 },
  loop: { title: 'Cursor Looper', icon: 'icon-restart', desc: 'Record & loop your mouse', fs: ['fs-loop'], w: 360, h: 320 },
  presets: { title: 'Presets', icon: 'icon-cd', desc: 'Save, recall, export', fs: ['fs-presets'], w: 340, h: 250 },
  perf: { title: 'Performance Pads', icon: 'icon-power', desc: 'Holds and set pieces', fs: ['fs-perf'], w: 380, h: 600 },
  text: { title: 'Text', icon: 'icon-notepad', desc: 'Words for Notepad and WordArt', fs: ['fs-text', 'fs-wordart'], w: 360, h: 600 },
  help: { title: 'Keyboard Help', icon: 'icon-question', desc: 'Shortcuts', fs: ['fs-keys'], w: 360, h: 290 },
};
SHOWS.host.utils(UTILS);
const FS_ORDER = [...PBODY.querySelectorAll(':scope > fieldset')];
// Sections: click a heading to collapse it. A section is "live" while it is doing something on stage or to the sound;
// "Only what's active" hides the rest of the side panel / controls window. Kept apart from the project (xpvj.ui).
const UI = Object.assign({ shut: {}, onlyActive: false }, store.get('xpvj.ui'));
const onStage = k => wins.some(w => !w.min && w.content === k);
const FS_LIVE = {
  'fs-audio': () => A.srcKind !== 'none',
  'fs-fx': () => S.fx.on,
  'fs-windows': () => wins.length > 0,
  'fs-media': () => media.length > 0 || !!webcam || !!screenCap,
  'fs-scr': () => onStage('mirror') || onStage('screen'),
  'fs-aero': () => S.theme === 'aero' || S.wall !== 'bliss' || S.bubbles > 0,
  'fs-trig': () => Object.values(S.matrix).some(r => r.length),
  'fs-mods': () => Object.values(S.mods).some(m => m.src !== 'none' && m.amt),
  'fs-scene': () => S.manual || S.crt || S.cursors > 1,
  'fs-loop': () => !!LOOP.rec || LOOP.layers.length > 0,
  'fs-midi': () => MIDI.names.length > 0,
  'fs-presets': () => S.autoScene > 0,
  'fs-perf': () => Object.values(H).some(Boolean) || !!saver || !!repeat,
  'fs-text': () => onStage('notepad') || onStage('wordart'),
  'fs-wordart': () => onStage('wordart'),
};
const fsLive = id => (id.startsWith('fs-show-') ? onStage(id.slice(8)) || S.wall === 'show:' + id.slice(8) : !!FS_LIVE[id]?.());
function syncSections() {
  let any = false;
  for (const f of FS_ORDER) { const live = fsLive(f.id); any = any || live; f.classList.toggle('live', live); f.classList.toggle('shut', !!UI.shut[f.id]); }
  PBODY.classList.toggle('onlyact', UI.onlyActive);
  $('onlyact').checked = UI.onlyActive; $('noact').hidden = !UI.onlyActive || any;
}
function setSections(patch) { Object.assign(UI, patch); store.set('xpvj.ui', UI); syncSections(); }
for (const f of FS_ORDER) f.addEventListener('click', e => { if (e.target.closest('legend')?.parentNode === f) setSections({ shut: { ...UI.shut, [f.id]: !UI.shut[f.id] } }); });
$('collall').addEventListener('click', () => setSections({ shut: Object.fromEntries(FS_ORDER.map(f => [f.id, true])) }));
$('expall').addEventListener('click', () => setSections({ shut: {} }));
$('onlyact').addEventListener('change', e => setSections({ onlyActive: e.target.checked }));
function mkUtil(k, i) {
  const u = UTILS[k];
  u.el = mk('div', 'xp-window xwin uwin', `<div class="xp-titlebar"><img class="icon" src="${AS(u.icon)}"><span class="xp-title">${u.title}</span>
    <div class="xp-controls"><span class="xp-btn-ctl" data-c="min"><img src="${AS('ctl-min')}" width="13"></span><span class="xp-btn-ctl close" data-c="close"><img src="${AS('ctl-close')}" width="13"></span></div></div><div class="ubody"></div>`);
  u.body = u.el.querySelector('.ubody');
  u.rect = { x: SW - u.w - 16 - (i % 4) * 28, y: 12 + (i % 4) * 26, w: u.w, h: Math.min(u.h, DH - 24) };
  const apply = () => Object.assign(u.el.style, { transform: `translate(${u.rect.x}px,${u.rect.y}px)`, width: u.rect.w + 'px', height: u.rect.h + 'px' });
  u.apply = apply; apply();
  attachDrag(u.el, () => u.rect, r => { u.rect = r; apply(); }, () => (u.el.style.zIndex = ++uz));
  u.el.querySelector('[data-c=min]').addEventListener('click', () => minimizeUtil(k));
  u.el.querySelector('[data-c=close]').addEventListener('click', () => closeUtil(k));
  u.el.style.display = 'none'; D.xlayer.append(u.el);
}
function openUtil(k) {
  if (ctlWin) { focusCtl(UTILS[k]?.fs[0]); return; } // don't pull the controls back onto the perform window
  if (S.ctlMode !== 'desktop') setCtlMode('desktop', []);
  const u = UTILS[k]; u.open = true; u.min = false; u.el.style.display = ''; u.el.style.zIndex = ++uz;
  D.stage.classList.remove('hideutil'); updateTasks();
}
function minimizeUtil(k) { const u = UTILS[k]; u.min = true; u.el.style.display = 'none'; updateTasks(); }
function closeUtil(k) { const u = UTILS[k]; u.open = false; u.min = false; u.el.style.display = 'none'; updateTasks(); }
function setCtlMode(mode, open = ['audio', 'aero']) {
  dockCtl(); S.ctlMode = mode; save();
  if (mode === 'desktop') {
    Object.keys(UTILS).forEach((k, i) => { const u = UTILS[k]; if (!u.el) mkUtil(k, i); u.fs.forEach(id => u.body.append(FS_ORDER.find(f => f.id === id))); });
    toggleUI(false); D.stage.classList.add('deskctl');
    open.forEach(openUtil);
    status('Controls are on the desktop: Start menu or the VJ Control Panel icon opens them. K puts them back in the side panel.');
  } else {
    FS_ORDER.forEach(f => PBODY.append(f));
    Object.keys(UTILS).forEach(k => UTILS[k].el && closeUtil(k));
    D.stage.classList.remove('deskctl', 'hideutil'); toggleUI(true);
  }
  syncUI();
}
function toggleStart() {
  const m = D.startmenu;
  if (!m.hidden) { m.hidden = true; return; }
  m.innerHTML = `<div class="xp-sm-head"><img src="${AS('icon-user')}">VJ</div>
    <div class="xp-sm-cols"><ul>${Object.entries(UTILS).map(([k, u]) => `<li data-u="${k}"><img src="${AS(u.icon)}"><div><b>${u.title}</b><small>${u.desc}</small></div></li>`).join('')}</ul>
    <ul class="xp-sm-right"><li data-x="root"><img src="${AS('icon-computer')}">My Computer</li><li data-x="viz"><img src="${AS('icon-folder-open')}">Visualizations</li><li data-x="shows"><img src="${AS('icon-folder-open')}">My Shows</li>
    <li data-x="videos"><img src="${AS('icon-folder-pictures')}">My Videos</li><li data-x="music"><img src="${AS('icon-folder-music')}">My Music</li>
    <li data-x="cp"><img src="${AS('icon-settings')}">Control Panel</li><li data-a="mpk"><img src="${AS('icon-drive')}">MPK Mini Setup</li><li class="sep"></li>
    <li data-a="screen"><img src="${AS('icon-network')}">${screenCap ? 'Stop screen share' : 'Share screen/tab…'}</li>
    <li data-a="aero"><img src="${AS('icon-internet')}">Go full Aero</li><li data-a="dolphin"><img src="${AS('icon-shield')}">Release a dolphin</li>
    <li data-a="panel"><img src="${AS('icon-logoff')}">${S.ctlMode === 'desktop' ? 'Use side panel' : 'Controls on desktop'}</li>
    <li data-a="ctlwin"><img src="${AS('icon-network')}">Controls in a second window</li></ul></div>
    <div class="xp-sm-foot"><span data-a="manual"><img src="${AS('icon-logoff')}">${S.manual ? 'Auto cursors' : 'Manual mouse'}</span><span data-a="black"><img src="${AS('icon-power')}">Turn Off Visuals</span></div>`;
  m.hidden = false; m.style.zIndex = ++uz;
}
D.startmenu.addEventListener('click', e => {
  const t = e.target.closest('[data-u],[data-x],[data-a]'); if (!t) return;
  D.startmenu.hidden = true;
  const { u, x, a } = t.dataset;
  if (u) openUtil(u); else if (x) openExplorer(x);
  else ({ mpk: openMpk, ctlwin: openCtlWin, screen: toggleScreen, aero: goAero, dolphin: () => ACT.dolphin(1), panel: () => setCtlMode(S.ctlMode === 'desktop' ? 'panel' : 'desktop'),
    manual: () => setManual(!S.manual), black: () => D.stage.classList.toggle('blackout') })[a]?.();
});

// ---------- cursor looper: record your mouse against the beat, replay it with ghost cursors ----------
// Events are stored in beats relative to the bar the recording started in, so loops stay locked to the
// beat clock (and follow tempo changes). Replays dispatch synthetic pointer/mouse events at the recorded
// stage positions, so ghosts really drag, resize, click and double-click whatever is under them.
const LOOP = { rec: null, layers: [], n: 0 };
// Ghost cursor looks: [label, asset, width, height, hotspot x, hotspot y]. S.loopCur picks the look for new
// layers ('random' draws one per layer); each layer's look can also be changed afterwards in its row.
const LOOP_CURS = {
  arrow: ['Arrow', 'cursor-arrow', 22, 30, 1.5, 1.5], hand: ['Hand', 'cursor-hand', 28, 31, 10, 1.5],
  busy: ['Arrow + hourglass', 'cursor-busy', 32, 30, 1.5, 1.5], hourglass: ['Hourglass', 'cursor-hourglass', 24, 32, 12, 16],
  ibeam: ['Text I-beam', 'cursor-ibeam', 12, 24, 6, 12], move: ['Move', 'cursor-move', 24, 24, 12, 12], no: ['Not allowed', 'cursor-no', 24, 24, 12, 12],
  ew: ['Resize ↔', 'cursor-resize-ew', 24, 24, 12, 12], ns: ['Resize ↕', 'cursor-resize-ns', 24, 24, 12, 12],
  nwse: ['Resize ⤡', 'cursor-resize-nwse', 24, 24, 12, 12], nesw: ['Resize ⤢', 'cursor-resize-nesw', 24, 24, 12, 12],
};
const loopCurOpts = sel => Object.entries(LOOP_CURS).map(([k, [n]]) => `<option value="${k}"${k === sel ? ' selected' : ''}>${n}</option>`).join('');
function setLoopCur(L, k) {
  if (!LOOP_CURS[k]) k = 'arrow';
  const [, asset, w, h, hx, hy] = LOOP_CURS[k];
  L.cur = k; L.el.src = AS(asset);
  Object.assign(L.el.style, { width: w * CS + 'px', height: h * CS + 'px', transformOrigin: `${hx * CS}px ${hy * CS}px` });
}
const loopPt = e => { const p = toStage(e); return { b: A.beatPos - LOOP.rec.origin, x: p.x, y: p.y }; };
function toggleRec() { LOOP.rec ? stopRec() : startRec(); }
function startRec() {
  const origin = Math.round(A.beatPos / 4) * 4; // nearest downbeat: a slightly late press still means "this bar"
  LOOP.rec = { origin, ev: [], samples: [], down: false, last: null };
  syncLoopUI();
}
function stopRec() {
  const r = LOOP.rec; LOOP.rec = null;
  const end = A.beatPos - r.origin, len = S.loopBars ? S.loopBars * 4 : Math.max(4, Math.ceil(end / 4) * 4);
  if (r.down && r.last) r.ev.push({ ...r.last, b: end, type: 'up', button: 0 });
  for (const k in held) r.ev.push({ b: end, type: 'midioff', id: held[k] }); // a hold still down ends with the loop
  if (!r.samples.length && !r.ev.length) { status('Looper: nothing was recorded.'); syncLoopUI(); return; }
  const wrap = o => ({ ...o, b: ((o.b % len) + len) % len });
  const ev = r.ev.map(wrap).sort((a, b) => a.b - b.b), samples = r.samples.map(wrap).sort((a, b) => a.b - b.b);
  if (!samples.length) ev.forEach(e => e.x != null && samples.push({ b: e.b, x: e.x, y: e.y }));
  const el = mk('img', 'cur ghost'); D.ghosts.append(el);
  const L = { id: ++LOOP.n, origin: r.origin, len, ev, samples, el, muted: false, prev: ((A.beatPos - r.origin) % len + len) % len, press: null, downPt: null, click: 0, x: samples[0]?.x ?? 0, y: samples[0]?.y ?? 0 };
  setLoopCur(L, S.loopCur === 'random' ? pick(Object.keys(LOOP_CURS)) : S.loopCur);
  LOOP.layers.push(L);
  status(`Looper: layer ${L.id}, ${len / 4} bar${len > 4 ? 's' : ''}, ${ev.length} actions.`);
  syncLoopUI();
}
function removeLoop(L) { if (L.ev.some(e => e.type === 'midioff')) allOff(); if (L.press) loopDispatch(L, { type: 'up', x: L.x, y: L.y, button: 0 }); L.el.remove(); LOOP.layers.splice(LOOP.layers.indexOf(L), 1); syncLoopUI(); }
function undoLoop() { if (LOOP.rec) { LOOP.rec = null; syncLoopUI(); return; } const L = LOOP.layers.at(-1); if (L) removeLoop(L); }
function clearLoops() { LOOP.rec = null; [...LOOP.layers].forEach(removeLoop); }
// Recording taps (trusted events only, so replays are never re-recorded).
for (const [type, kind] of [['pointermove', 'move'], ['pointerdown', 'down'], ['pointerup', 'up'], ['dblclick', 'dbl'], ['contextmenu', 'ctx']]) {
  D.stage.addEventListener(type, e => {
    const r = LOOP.rec; if (!r || !e.isTrusted) return;
    const pt = loopPt(e); r.last = pt;
    const ls = r.samples.at(-1); if (!ls || pt.b - ls.b > 0.004) r.samples.push(pt);
    if (kind === 'move') return;
    // The looper's own buttons are not part of the take: a recorded press on Stop would make the ghost press Record every loop.
    if (kind === 'up' ? !r.down : e.target.closest?.('#fs-loop')) return;
    if (kind === 'down') r.down = true; if (kind === 'up') r.down = false;
    r.ev.push({ ...pt, type: kind, button: e.button });
  }, true);
}
function loopDispatch(L, ev) {
  const doc = D.stage.ownerDocument, win = doc.defaultView, sr = D.stage.getBoundingClientRect();
  const cx = sr.left + ev.x * stageScale, cy = sr.top + ev.y * stageScale;
  if (ev.type === 'midi') { MT[ev.id]?.trig(ev.s); return; }
  if (ev.type === 'midioff') { MT[ev.id]?.off?.(); return; }
  if (ev.type === 'key') { onKey({ key: ev.key, target: null, shiftKey: false, isTrusted: false, preventDefault() {} }); return; }
  const under = doc.elementFromPoint(cx, cy), inStage = under && D.stage.contains(under) && !under.closest('#fs-loop'); // ghosts never work the looper itself
  const tgt = (ev.type === 'up' || ev.type === 'move') ? L.press : inStage ? under : null;
  const base = { bubbles: true, cancelable: true, composed: true, clientX: cx, clientY: cy, button: ev.button || 0, view: win };
  const ptr = (type, buttons) => tgt.dispatchEvent(new win.PointerEvent(type, { ...base, buttons, pointerId: 70 + L.id, pointerType: 'mouse', isPrimary: false }));
  if (ev.type === 'move') { if (tgt) ptr('pointermove', 1); return; }
  if (ev.type === 'down') { L.click = 1; if (!tgt) return; L.press = tgt; L.downPt = { x: ev.x, y: ev.y }; ptr('pointerdown', 1); tgt.dispatchEvent(new win.MouseEvent('mousedown', base)); return; }
  if (ev.type === 'up') {
    if (!tgt) return;
    ptr('pointerup', 0); tgt.dispatchEvent(new win.MouseEvent('mouseup', base));
    if ((ev.button || 0) === 0 && L.downPt && Math.hypot(ev.x - L.downPt.x, ev.y - L.downPt.y) < 6) tgt.dispatchEvent(new win.MouseEvent('click', base));
    L.press = null; L.downPt = null; return;
  }
  if (!tgt) return;
  if (ev.type === 'dbl') tgt.dispatchEvent(new win.MouseEvent('dblclick', base));
  if (ev.type === 'ctx') tgt.dispatchEvent(new win.MouseEvent('contextmenu', base));
}
function loopFrame(dt) {
  const r = LOOP.rec;
  if (r && S.loopBars && A.beatPos - r.origin >= S.loopBars * 4) stopRec();
  for (const L of LOOP.layers) {
    const p = ((A.beatPos - L.origin) % L.len + L.len) % L.len;
    const due = p >= L.prev ? L.ev.filter(e => e.b > L.prev && e.b <= p) : [...L.ev.filter(e => e.b > L.prev), ...L.ev.filter(e => e.b <= p)];
    L.prev = p;
    // ghost position: interpolate recorded samples (wrapping around the loop end)
    const sm = L.samples;
    if (sm.length) {
      let lo = 0, hi = sm.length - 1;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (sm[mid].b <= p) lo = mid; else hi = mid - 1; }
      let a = sm[lo], b = sm[lo + 1];
      if (sm[lo].b > p) { a = { ...sm[sm.length - 1], b: sm[sm.length - 1].b - L.len }; b = sm[0]; }
      else if (!b) b = { ...sm[0], b: sm[0].b + L.len };
      const u = b.b > a.b ? clamp((p - a.b) / (b.b - a.b)) : 0;
      L.x = lerp(a.x, b.x, u); L.y = lerp(a.y, b.y, u);
    }
    if (!L.muted) {
      if (L.press) loopDispatch(L, { type: 'move', x: L.x, y: L.y });
      for (const e of due) loopDispatch(L, e);
    }
    L.click *= Math.exp(-dt * 14);
    const [, , , , hx, hy] = LOOP_CURS[L.cur];
    L.el.style.display = L.muted ? 'none' : '';
    L.el.style.transform = `translate(${(L.x - hx * CS).toFixed(1)}px,${(L.y - hy * CS).toFixed(1)}px) scale(${(1 - L.click * 0.25).toFixed(3)})`;
  }
  const st = $('looprecstate');
  if (st) st.textContent = r ? `● Recording… bar ${Math.floor((A.beatPos - r.origin) / 4) + 1}${S.loopBars ? ' / ' + S.loopBars : ''}, beat ${A.beatInBar() + 1}` : LOOP.layers.length ? `${LOOP.layers.length} layer(s) looping` : 'Idle';
}
function syncLoopUI() {
  const b = $('looprec'); if (!b) return;
  b.textContent = LOOP.rec ? '■ Stop (Z)' : '● Record (Z)'; b.classList.toggle('recording', !!LOOP.rec);
  $('looplayers').innerHTML = LOOP.layers.map((L, i) => `<div class="vid"><img src="${AS(LOOP_CURS[L.cur][1])}" width="12" height="16" style="object-fit:contain"><span>Loop ${L.id}: ${L.len / 4} bar${L.len > 4 ? 's' : ''}, ${L.ev.length} actions</span>
    <select data-lc="${i}" title="Cursor for this layer">${loopCurOpts(L.cur)}</select><button class="xp-button" data-lm="${i}">${L.muted ? 'Unmute' : 'Mute'}</button><button class="xp-button" data-lx="${i}">✕</button></div>`).join('');
}

// ---------- performance moves: held effects and set pieces, played from MIDI ----------
// H flags are on while a key or pad is held. Everything here is driven from perfFrame / winFx / trailFrame.
const H = { build: false, kill: false, strobe: false, freeze: false, smear: false, gravity: false, gravl: false, gravr: false, gravu: false, orbit: false, bounce: false, float: false, aval: false, inv: false };
let buildAmt = 0, repeat = null, lastAct = null, forceFire = false, pendingScene = 0, perfStep = 0, trailLive = 0, solEnd = 0, formN = 0, booting = false, avals = [];
const laters = [], later = (sec, fn) => laters.push({ t: T + sec, fn });
// Trails (window smear, Solitaire win) are stamped onto a half-resolution canvas that sits just under the windows.
const trail = mk('canvas'); trail.id = 'trail'; trail.width = 640; trail.height = 360; D.wins.parentNode.insertBefore(trail, D.wins);
const tg = trail.getContext('2d');
function takeover(id, cls, html) {
  let e = D.stage.querySelector('#' + id);
  if (!e) { e = mk('div'); e.id = id; D.stage.insertBefore(e, D.crt); }
  e.className = 'takeover ' + cls; e.innerHTML = html; e.hidden = false;
}
function takeoff(id) { const e = D.stage.querySelector('#' + id); if (e) e.hidden = true; }
const BSOD = `A problem has been detected and Windows has been shut down to prevent damage
to your speakers.

BASS_IRQL_NOT_LESS_OR_EQUAL

If this is the first time you've seen this drop, turn it up. If this screen
appears again, follow these steps:

Check to make sure any new kick drums or snares are properly installed.
If this is a new installation, ask your DJ for any subwoofer updates you
might need.

Technical information:

*** STOP: 0x0000008E (0xC0000005, 0x808B5A3C, 0xF7A9E8C0, 0x00000000)

***      bass.sys - Address 808B5A3C base at 80800000, DateStamp 3b7d82e9

Beginning dump of physical memory`;
function drop(k) {
  bang(0.4 + 0.6 * k); shake = Math.max(shake, k); wins.forEach(w => (w.pulse = 1 + k));
  if (k < 0.25) return; // a short hold is only a flash
  ACT.layout(); ACT.dolphin(1); ACT.marquee(1);
  for (let i = 0; i < 8 * k; i++) spawnFolder(1);
}
function solitaire() {
  const live = wins.filter(w => !w.min && !w.sol); if (!live.length) return;
  const b = A.beatLen();
  live.forEach((w, i) => (w.sol = { t0: T + i * b, x: w.cur.x + w.cur.w / 2, y: w.cur.y + w.cur.h / 2, vx: (i % 2 ? -1 : 1) * rand(170, 300), vy: -rand(150, 520), done: false }));
  solEnd = T + live.length * b + 7;
}
// A point u (0..1) along the outline of a closed polygon.
function polyPt(P, u) {
  const L = P.map((p, i) => Math.hypot(P[(i + 1) % P.length][0] - p[0], P[(i + 1) % P.length][1] - p[1])), tot = L.reduce((a, b) => a + b, 0);
  let d = (u % 1) * tot, i = 0; while (d > L[i]) d -= L[i++];
  const a = P[i], b = P[(i + 1) % P.length], f = d / L[i];
  return { x: lerp(a[0], b[0], f), y: lerp(a[1], b[1], f) };
}
const ARROW = [[0, 0], [0, 17], [4, 13], [7, 20], [9.5, 19], [6.5, 12], [12, 12]]; // the cursor's own outline
function formation() {
  while (curs.length < 16) mkCursor(spot(), T + A.beatLen() * 16);
  const n = curs.length, cx = SW / 2, cy = DH / 2, kind = formN++ % 4, cols = Math.ceil(Math.sqrt(n * 1.6)), rows = Math.ceil(n / cols);
  curs.forEach((c, i) => {
    let p;
    if (kind === 0) p = { x: cx + Math.cos(i / n * TAU) * 300, y: cy + Math.sin(i / n * TAU) * 230 };
    else if (kind === 1) p = { x: cx + ((i % cols) - (cols - 1) / 2) * 90, y: cy + (Math.floor(i / cols) - (rows - 1) / 2) * 90 };
    else if (kind === 2) { const q = polyPt(ARROW, i / n); p = { x: cx + (q.x - 6) * 24, y: cy + (q.y - 10) * 24 }; }
    else p = spot();
    if (c.spr !== 'arrow') { setSpr(c, 'arrow'); c.rot = c.rotT = 0; }
    aim(c, p, A.beatLen() * 0.5); c.wait = kind === 3 ? rand(0.1, 1) : A.beatLen() * 6;
  });
}
function shutdown() {
  if (booting) return; booting = true;
  const b = A.beatLen(), flag = `<img src="${AS('logo-window')}">`;
  D.world.style.transition = 'filter .5s'; D.world.style.filter = 'grayscale(1) brightness(.75)';
  takeover('boot', 'dlg', `<div class="xp-window"><div class="xp-titlebar"><span class="xp-title">Turn off computer</span></div><div class="offrow">${
    [['icon-standby', 'Stand By'], ['icon-power', 'Turn Off'], ['icon-restart', 'Restart']].map(([i, l]) => `<div><img src="${AS(i)}"><span>${l}</span></div>`).join('')}</div></div>`);
  later(b * 2, () => takeover('boot', 'shut', `${flag}<i>Windows is shutting down...</i>`));
  later(b * 5, () => { takeover('boot', 'dark', ''); wins.forEach(w => (w.el.style.visibility = 'hidden')); D.world.style.transition = ''; D.world.style.filter = ''; });
  later(b * 6, () => takeover('boot', 'dark', `${flag}<div class="bootbar"><b></b></div>`));
  later(b * 10, () => takeover('boot', 'shut', `${flag}<i>welcome</i>`));
  later(b * 12, () => {
    takeoff('boot'); booting = false; flash = 0.6;
    wins.forEach((w, i) => later(i * b / 2, () => { w.el.style.visibility = ''; w.born = T; w.pulse = 1; }));
  });
}
function endAvalanche() {
  H.aval = false;
  avals.forEach((f, i) => later(0.05 + i * 0.02, () => {
    if (!fx.includes(f)) return;
    const ok = { x: f.pos.x + 150, y: f.pos.y + 96 }, c = curs[i % Math.max(1, curs.length)];
    if (c) { aim(c, ok, 0.02); c.click = 1; }
    ripple(ok.x, ok.y); f.t0 = T - 2.25; f.life = 2.4; // jump to the popup's normal fade-out
  }));
  avals = [];
}
function perfFrame(dt) {
  for (let i = laters.length - 1; i >= 0; i--) if (T >= laters[i].t) laters.splice(i, 1)[0].fn();
  if (H.build) {
    buildAmt = Math.min(1, buildAmt + dt / (A.beatLen() * 8)); shake = Math.max(shake, buildAmt * 0.5);
    if (curs.length < 40 && Math.random() < dt * (1 + buildAmt * 10)) ACT.clone(0.2);
  } else buildAmt *= Math.exp(-dt * 12);
  const step = Math.floor(A.beatPos * 4); // 16th notes
  if (step !== perfStep) {
    perfStep = step;
    if (repeat && step % repeat.every === 0) MT[repeat.id]?.trig(repeat.s);
    if (H.aval && step % 2 === 0) avals.push(spawnError(1, 999));
    if (H.strobe && step % 4 === 0) bang(0.9); // on the beat: 2 Hz at 120 BPM, and bang() never lets it pass 3 Hz
  }
  if (solEnd && (T > solEnd || wins.every(w => !w.sol || w.sol.done))) { solEnd = 0; wins.forEach(w => { if (w.sol) { w.sol = null; w.born = T; } }); }
}
// Held window motion, as an offset from the window's layout rect (state in w.ph).
// Gravity (four directions, which add up; the joystick tilts it sideways) and Bounce are one simulation: the window
// has a velocity and the desktop edges are walls. Orbit and Float fade in and out (ob, fl) so they start and end smoothly.
function winPhys(w, dt) {
  const r = w.cur, p = w.ph || (w.ph = { x: 0, y: 0, vx: 0, vy: 0, tilt: null, kicked: false, ob: 0, oa: 0, fl: 0, seed: rand(0, TAU) });
  const grav = H.gravity || H.gravu || H.gravl || H.gravr;
  if (grav || H.bounce) {
    if (H.bounce && !p.kicked) { const a = (Math.floor(rand(0, 4)) + rand(0.25, 0.75)) * TAU / 4, v = rand(240, 380); p.vx += Math.cos(a) * v; p.vy += Math.sin(a) * v; }
    // While a gravity is held the joystick steers it: pushed fully against the held direction, the windows fall the other way.
    const gx = grav ? clamp((H.gravr ? 1 : 0) - (H.gravl ? 1 : 0) + midiBend * 1.5, -1, 1) : 0, gy = grav ? clamp((H.gravity ? 1 : 0) - (H.gravu ? 1 : 0) + (joyDn - joyUp) * 1.5, -1, 1) : 0;
    p.vx = clamp(p.vx + gx * 2600 * dt, -2400, 2400); p.vy = clamp(p.vy + gy * 2600 * dt, -2400, 2400);
    p.x += p.vx * dt; p.y += p.vy * dt;
    // Bounce keeps all its speed at a wall; gravity alone loses over half and comes to rest.
    const hit = v => { if (grav && p.tilt == null) p.tilt = rand(-7, 7); return H.bounce ? -v : Math.abs(v) > 150 ? -v * 0.45 : 0; };
    const x0 = Math.min(0, -r.x), x1 = Math.max(0, SW - r.x - r.w), y0 = Math.min(0, -r.y), y1 = Math.max(0, DH - r.y - r.h);
    if (p.x <= x0 && p.vx <= 0) { p.x = x0; if (p.vx) p.vx = hit(p.vx); } else if (p.x >= x1 && p.vx >= 0) { p.x = x1; if (p.vx) p.vx = hit(p.vx); }
    if (p.y <= y0 && p.vy <= 0) { p.y = y0; if (p.vy) p.vy = hit(p.vy); } else if (p.y >= y1 && p.vy >= 0) { p.y = y1; if (p.vy) p.vy = hit(p.vy); }
  } else if (p.x || p.y) {
    const k = Math.exp(-dt * 9); p.x *= k; p.y *= k; p.vx = p.vy = 0;
    if (Math.hypot(p.x, p.y) < 0.5) { p.x = p.y = 0; p.tilt = null; }
  }
  p.kicked = H.bounce;
  let x = p.x, y = p.y, rot = (p.tilt || 0) * Math.min(1, Math.hypot(p.x, p.y) / 120);
  const fade = 1 - Math.exp(-dt * 6);
  p.ob += ((H.orbit ? 1 : 0) - p.ob) * fade; p.fl += ((H.float ? 1 : 0) - p.fl) * fade;
  if (H.orbit) p.oa += dt * TAU / (A.beatLen() * 8 || 4); // one lap every two bars
  else if (p.ob < 0.003) p.ob = p.oa = 0;
  if (p.ob) {
    // An ellipse around the desktop centre, in half-screen units. The window starts from its own angle;
    // windows stacked on the centre (one window, Nested layout) are spread around the ring instead.
    const cx = r.x + r.w / 2 - SW / 2, cy = r.y + r.h / 2 - DH / 2, nx = cx / (SW / 2), ny = cy / (DH / 2), d = Math.hypot(nx, ny);
    const a = (d < 0.05 ? wins.indexOf(w) / wins.length * TAU : Math.atan2(ny, nx)) + p.oa, rad = clamp(d, 0.3, 0.75);
    x += (Math.cos(a) * rad * SW / 2 - cx) * p.ob; y += (Math.sin(a) * rad * DH / 2 - cy) * p.ob;
  }
  if (p.fl > 0.003) { x += Math.sin(T * 0.9 + p.seed) * 46 * p.fl; y += Math.cos(T * 0.7 + p.seed * 2.3) * 34 * p.fl; rot += Math.sin(T * 0.6 + p.seed * 1.7) * 7 * p.fl; }
  return { x, y, rot };
}
// Where a window is drawn this frame: its layout rect, bent by build-up, the held motions above and the Solitaire bounce.
function winFx(w, dt, sc) {
  const r = w.cur; let x = r.x, y = r.y, rot = 0;
  if (buildAmt > 0.001) { const k = buildAmt * 0.75; x = lerp(x, SW / 2 - r.w / 2, k); y = lerp(y, DH / 2 - r.h / 2, k); sc *= 1 - buildAmt * 0.55; }
  const ph = winPhys(w, dt); x += ph.x; y += ph.y; rot = ph.rot;
  const s = w.sol;
  if (s && T >= s.t0) {
    sc = 0.4;
    if (!s.done) {
      s.vy += 1900 * dt; s.x += s.vx * dt; s.y += s.vy * dt;
      const fl = DH - r.h * sc / 2; if (s.y > fl) { s.y = fl; s.vy *= -0.84; }
      if (s.x < -r.w || s.x > SW + r.w) s.done = true;
    }
    x = s.x - r.w / 2; y = s.y - r.h / 2; rot = 0;
  }
  if (w.roll != null) { const u = (T - w.roll) / (A.beatLen() * 0.9); if (u >= 1) w.roll = null; else if (u > 0) rot += 360 * easeIO(u); }
  return { x, y, rot, sc };
}
function stampWin(w) {
  const P = w.disp, r = w.cur, k = 0.5 * P.sc, W = r.w * k, Hh = r.h * k, x = (P.x + r.w / 2) * 0.5 - W / 2, y = (P.y + r.h / 2) * 0.5 - Hh / 2, aero = S.theme === 'aero';
  tg.fillStyle = aero ? 'rgba(200,235,255,.9)' : '#0a5ce8'; tg.fillRect(x, y, W, Hh);
  tg.fillStyle = aero ? '#eef8ff' : '#ece9d8'; tg.fillRect(x + 4 * k, y + Hh - 24 * k, W - 8 * k, 20 * k);
  tg.drawImage(w.cv, x + 4 * k, y + 30 * k, W - 8 * k, Hh - 52 * k);
  tg.strokeStyle = 'rgba(0,20,90,.9)'; tg.lineWidth = 1; tg.strokeRect(x + 0.5, y + 0.5, W - 1, Hh - 1);
}
function trailFrame(dt) {
  // Smear and Solitaire stamps stay; Orbit trails (S.orbTrail) fade behind each window like a comet tail.
  const hard = H.smear || wins.some(w => w.sol && T >= w.sol.t0 && !w.sol.done);
  if (hard || (S.orbTrail && wins.some(w => w.ph && w.ph.ob > 0.02))) {
    trailLive = 1;
    if (!hard) { tg.globalCompositeOperation = 'destination-out'; tg.fillStyle = `rgba(0,0,0,${(1 - Math.exp(-dt * 5)).toFixed(3)})`; tg.fillRect(0, 0, 640, 360); tg.globalCompositeOperation = 'source-over'; }
    for (const w of wins.filter(w => !w.min && w.disp).sort((a, b) => a.z - b.z)) stampWin(w);
  } else if (trailLive > 0) {
    trailLive -= dt * 1.3;
    if (trailLive <= 0) tg.clearRect(0, 0, 640, 360);
    else { tg.globalCompositeOperation = 'destination-out'; tg.fillStyle = `rgba(0,0,0,${Math.min(1, dt * 5).toFixed(3)})`; tg.fillRect(0, 0, 640, 360); tg.globalCompositeOperation = 'source-over'; }
  }
}
// Keys or pads currently held on a hold target: MIDI message key → target id.
const held = {};
function allOff() { for (const k in held) delete held[k]; for (const id in MT) MT[id].off?.(); }

// ---------- MIDI controller (Web MIDI: pads, keys, knobs) ----------
// Targets (MT) are the things a control can do: triggers fire on a hit (velocity → strength), knobs follow a 0..1 value.
// Slots are the physical controls drawn in the MPK Mini Setup app. Each pad/knob slot listens to one MIDI message
// (slotSrc: default, or found with Detect) and does one target (slotTgt: default, or chosen in the app).
// The 25 keyboard keys are one slot each (two octaves that repeat up and down the keyboard) and need no detection.
// A target with off() is a hold: trig on press, off on release.
const MIDI = window.MidiIn, MT = {};
for (const [a, label] of Object.entries(ACTS)) MT['act:' + a] = { label, trig: s => ACT[a](s), rec: true };
for (const k of ['kick', 'snare', 'hat']) MT['hit:' + k] = { label: `Fake ${k} (fires its trigger row)`, short: k[0].toUpperCase() + k.slice(1), trig: s => { forceFire = true; A.trigger(k, s); forceFire = false; }, rec: true };
Object.assign(MT, {
  black: { label: 'Blackout', trig: () => D.stage.classList.toggle('blackout'), rec: true },
  random: { label: 'Randomize contents', short: 'Randomize', trig: () => randomize() },
  tap: { label: 'Tap tempo', trig: () => { A.tap(); S.autoBpm = false; syncUI(); } },
  resync: { label: 'Beat 1 now', trig: () => A.resync() },
  rec: { label: 'Looper record / stop', short: 'Looper rec', trig: () => toggleRec() },
  undo: { label: 'Looper undo layer', short: 'Looper undo', trig: () => undoLoop() },
  next: { label: 'Next track', trig: () => stepTrack(1) },
  prev: { label: 'Previous track', short: 'Prev track', trig: () => stepTrack(-1) },
  nobub: { label: 'Stop all bubbles', short: 'Stop bubbles', trig: () => stopBubbles() },
  camfx: { label: 'Next webcam effect', short: 'Cam effect', trig: () => nextCamFx() },
  manual: { label: 'Manual mouse on/off', short: 'Manual mouse', trig: () => setManual(!S.manual) },
  aero: { label: 'Aero theme on/off', short: 'Aero theme', trig: () => { S.theme = S.theme === 'aero' ? 'luna' : 'aero'; applyScene(); syncUI(); save(); } },
});
for (const [k, [label, , , grp]] of Object.entries(MODS)) MT['bias:' + k] = { label: k.includes('.') ? `${grp.replace(/ show$/, '')}: ${label}` : label, knob: v => (bias[k] = v) }; // a show's mods carry its name: two shows have a "Camera punch"
Object.assign(MT, {
  gain: { label: 'Input gain', knob: v => { S.gain = Math.round(v * 80) / 20; A.setGain(S.gain); $('gain').value = S.gain; $('gainv').textContent = S.gain.toFixed(2); save(); } },
  bubbles: { label: 'Ambient bubbles', knob: v => { const p = knobSeen.bubbles; if (p != null && v > 0 && v < 1 && Math.abs(v - p) < 0.03) return; /* a resting knob jitters; that must not undo the slider */ knobSeen.bubbles = v; if (p == null && v > 0) return; /* first message only tells us where the knob sits */ S.bubbles = v; $('bubbles').value = v; save(); } },
  cursors: { label: 'Cursor count', knob: v => { const n = Math.round(v * 24); if (n !== S.cursors) { setCursorCount(n); $('ncur').value = n; $('ncurv').textContent = n; save(); } } },
  nwin: { label: 'Window count', knob: v => { const n = Math.round(v * 9); if (n !== S.nWin) setNWin(n); } },
});
for (const [k, [label, min, max]] of Object.entries(FXP)) MT['fx:' + k] = { label: 'Audio FX: ' + label, short: label, knob: v => setFx({ [k]: lerp(min, max, v), on: k === 'vol' ? S.fx.on : true }) };
// The joystick's up/down axis (a CC each way, found with Detect in MPK Mini Setup) steers gravity; left/right is pitch bend.
MT.tiltu = { label: 'Gravity tilt up', knob: v => { joyUp = v; joyDot(); } };
MT.tiltd = { label: 'Gravity tilt down', knob: v => { joyDn = v; joyDot(); } };
MT.fxon = { label: 'Audio effects on/off', short: 'Audio FX', trig: () => setFx({ on: !S.fx.on }) };
// Performance targets. With an off function they are holds.
const perf = (id, label, short, trig, off) => (MT[id] = { label: off ? label + ' (hold)' : label, short, trig, off, rec: true, g: 'perf' });
perf('build', 'Build and drop', 'Build + drop', () => (H.build = true), () => { H.build = false; if (buildAmt > 0.03) drop(buildAmt); });
perf('kill', 'Kill switch: mute the automation', 'Kill switch', () => (H.kill = true), () => (H.kill = false));
perf('repeat', 'Beat repeat: re-fire the last hit', 'Beat repeat', s => (repeat = { ...(lastAct || { id: 'act:flash', s: 1 }), every: s > 0.8 ? 1 : 2 }), () => (repeat = null));
perf('strobe', 'Strobe', 'Strobe', () => (H.strobe = true), () => (H.strobe = false));
perf('freeze', 'Freeze frame', 'Freeze', () => (H.freeze = true), () => (H.freeze = false));
perf('smear', 'Window smear', 'Smear', () => (H.smear = true), () => (H.smear = false));
perf('gravity', 'Gravity down: windows fall to the bottom', 'Gravity ↓', () => (H.gravity = true), () => (H.gravity = false));
for (const [id, dir, arrow, edge] of [['gravl', 'left', '←', 'the left edge'], ['gravr', 'right', '→', 'the right edge'], ['gravu', 'up', '↑', 'the top']])
  perf(id, `Gravity ${dir}: windows fall to ${edge}`, 'Gravity ' + arrow, () => (H[id] = true), () => (H[id] = false));
perf('orbit', 'Orbit: windows circle the desktop, one lap every two bars', 'Orbit', () => (H.orbit = true), () => (H.orbit = false));
perf('bounce', 'Bounce: windows ricochet off the screen edges', 'Bounce', () => (H.bounce = true), () => (H.bounce = false));
perf('float', 'Float: windows drift and sway, weightless', 'Float', () => (H.float = true), () => (H.float = false));
perf('bsod', 'Blue screen', 'Blue screen', () => takeover('bsod', 'bsod', BSOD), () => takeoff('bsod'));
perf('aval', 'Error avalanche', 'Error avalanche', () => { H.aval = true; avals = []; }, endAvalanche);
perf('hinv', 'Invert', 'Invert hold', () => (H.inv = true), () => (H.inv = false));
perf('hblack', 'Blackout', 'Blackout hold', () => D.stage.classList.add('blackout'), () => D.stage.classList.remove('blackout'));
perf('sol', 'Solitaire win', 'Solitaire', solitaire);
perf('shut', 'Shut down and reboot', 'Shut down', shutdown);
perf('form', 'Cursor formation: ring, grid, arrow, scatter', 'Cursor shape', formation);
perf('bars', 'Bar actions every 1, 2, 4 or 8 bars', 'Bar rate', () => { S.barEvery = { 1: 2, 2: 4, 4: 8 }[S.barEvery] || 1; syncUI(); save(); status(`"Bar" now fires every ${S.barEvery} bar${S.barEvery > 1 ? 's' : ''}.`); });
SHOWS.host.midi(MT, perf);
for (let n = 1; n <= 6; n++) MT['scene:' + n] = { label: `Scene ${n}: load preset ${n} on the next bar`, short: 'Scene ' + n, g: 'sel',
  trig: () => { if (store.get('xpvj.p' + n)) { pendingScene = n; status(`Scene ${n} on the next bar…`); } else status(`Preset ${n} is empty. Shift+click it in Presets to save one.`); } };
for (let n = 1; n <= 8; n++) MT['win:' + n] = { label: `Solo window ${n} on/off`, short: 'Solo win ' + n, g: 'sel', rec: true,
  trig: () => { const w = wins[n - 1]; if (!w) return; solo = solo === w ? null : w; if (solo) { w.min = false; setActive(w); } relayout(); } };
for (let n = 1; n <= 8; n++) MT['loop:' + n] = { label: `Mute loop layer ${n} on/off`, short: 'Mute loop ' + n, g: 'sel',
  trig: () => { const L = LOOP.layers[n - 1]; if (!L) return; L.muted = !L.muted; if (L.muted && L.press) loopDispatch(L, { type: 'up', x: L.x, y: L.y, button: 0 }); syncLoopUI(); } };
A.on('bar', () => { if (!pendingScene) return; const n = pendingScene; pendingScene = 0; loadProject(store.get('xpvj.p' + n), `Scene ${n}`); syncUI(); bang(0.5); });
const tgtShort = id => (MT[id] ? MT[id].short || MT[id].label : '—');
const KEY_DEF = ['hit:kick', 'act:dolphin', 'hit:snare', 'act:bubbles', 'hit:hat', 'act:flash', 'act:invert', 'act:glitch', 'act:clone', 'act:error', 'act:marquee', 'act:folder'];
const PAD_DEF = ['act:layout', 'act:rotate', 'act:shuffle', 'act:focus', 'random', 'act:step', 'tap', 'rec',
  'scene:1', 'scene:2', 'scene:3', 'scene:4', 'scene:5', 'scene:6', 'next', 'undo'];
// The upper octave of the keyboard: holds and set pieces.
const HI_DEF = ['build', 'strobe', 'kill', 'freeze', 'repeat', 'sol', 'smear', 'bsod', 'form', 'aval', 'bars', 'gravity', 'shut'];
const KNOB_DEF = ['bias:wallHue', 'bias:titleHue', 'bias:camZoom', 'bias:vizSpeed', 'bias:vizGlitch', 'bias:crt', 'bubbles', 'cursors'];
const NOTES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
const SLOTS = { joy: { kind: 'joy', name: 'Joystick' }, joyu: { kind: 'joyy', name: 'Joystick up', def: 'tiltu' }, joyd: { kind: 'joyy', name: 'Joystick down', def: 'tiltd' } };
PAD_DEF.forEach((def, i) => (SLOTS['pad' + (i + 1)] = { kind: 'pad', n: i % 8 + 1, bank: i < 8 ? 'A' : 'B', name: `Pad ${i % 8 + 1} (bank ${i < 8 ? 'A' : 'B'})`, src: `n10:${36 + i}`, def }));
KNOB_DEF.forEach((def, i) => (SLOTS['knob' + (i + 1)] = { kind: 'knob', n: i + 1, name: `Knob ${i + 1}`, src: `c1:${i + 1}`, def }));
for (let i = 0; i < 25; i++) SLOTS['key' + i] = { kind: 'key', name: `${NOTES[i % 12]} key (${i < 12 ? 'low' : i < 24 ? 'high' : 'top'})`, def: i < 12 ? KEY_DEF[i] : HI_DEF[i - 12] };
// Note 48–72 is the MPK's default range; other octaves fold onto the same two.
const keyIdx = num => (num === 72 ? 24 : (((num - 48) % 24) + 24) % 24);
const slotSrc = id => S.midi.src[id] ?? SLOTS[id].src;
const ownTgt = id => S.midi.assign[id] ?? SLOTS[id].def;
// Pads play the focused show (bank A its main moves, bank B the extras), and knobs its knob params if it has any;
// with no show up they do their own jobs.
const showPad = id => { const sl = SLOTS[id]; return sl?.kind === 'pad' ? SHOWS.host.padTgt(showNow(), sl.bank, sl.n) : sl?.kind === 'knob' ? SHOWS.host.knobTgt(showNow(), sl.n) : null; };
const slotTgt = id => showPad(id) ?? ownTgt(id);
// The show the pads play: the active window's, else the topmost open show window, else a show wallpaper.
function showNow() {
  const w = wins[active]; if (w && !w.min && SHOWS.list[w.content]) return w.content;
  let top = null; for (const x of wins) if (!x.min && SHOWS.list[x.content] && (!top || x.z > top.z)) top = x;
  if (top) return top.content;
  return typeof S.wall === 'string' && S.wall.startsWith('show:') ? S.wall.slice(5) : null;
}
let srcBy = {};
function midiIndex() { srcBy = {}; for (const id in SLOTS) { const k = slotSrc(id); if (k) srcBy[k] = id; } }
const ctlName = key => { const [, kind, ch, num] = key.match(/^(.)(\d+):(\d+)$/); return `ch${ch} ${kind === 'n' ? 'note' : 'CC'} ${num}`; };
const ccPrev = {};
function midiSay(text) { $('midilast').textContent = MPK.last = text; const e = MPK.el?.querySelector('.mpk-last'); if (e) e.textContent = text; }
function midiIn(kind, ch, num, v) {
  const key = `${kind}${ch}:${num}`;
  if (MPK.detect) {
    // key === lastDet: the knob that was just detected is still turning; it must not grab the next slot too
    const ds = typeof MPK.detect === 'string' ? MPK.detect : MPK.sel, dk = SLOTS[ds].kind; // a string is one of the joystick's two slots
    if (v === 0 || key === MPK.lastDet || (dk !== 'pad' && kind !== 'c')) return;
    const sameAxis = dk === 'joyy' && slotSrc(ds === 'joyu' ? 'joyd' : 'joyu') === key; // the stick sends one CC for both ways
    for (const id in SLOTS) if (id !== ds && slotSrc(id) === key) S.midi.src[id] = '';
    S.midi.src[ds] = key; MPK.lastDet = key;
    midiSay(sameAxis ? `The joystick sends ${ctlName(key)} for both up and down, so they can't be told apart. In Akai's MPK mini editor set Joystick Y to Dual CC with two different CC numbers, send the program to the MPK, then Detect both again.`
      : `${SLOTS[ds].name} is ${ctlName(key)}`);
    if (dk === 'joyy' || SLOTS[ds].n === 8) MPK.detect = false; /* end of the row of eight */ else MPK.sel = MPK.sel.replace(/\d+$/, d => +d + 1);
    midiIndex(); save(); renderMpk();
    return;
  }
  const slot = srcBy[key] || (kind === 'n' ? 'key' + keyIdx(num) : null), id = slot && slotTgt(slot), t = MT[id];
  const rising = kind === 'n' ? v > 0 : v > 0 && !(ccPrev[key] > 0);
  if (kind === 'c') ccPrev[key] = v;
  if (t?.knob) t.knob(v);
  else if (t && rising) {
    const s = 0.3 + 0.7 * v; t.trig(s);
    if (t.off) held[key] = id;
    if (t.rec && !t.g) lastAct = { id, s }; // what Beat repeat re-fires
    if (t.rec && LOOP.rec) LOOP.rec.ev.push({ b: A.beatPos - LOOP.rec.origin, type: 'midi', id, s });
  } else if (v === 0 && held[key]) {
    const hid = held[key]; delete held[key]; MT[hid].off();
    if (LOOP.rec) LOOP.rec.ev.push({ b: A.beatPos - LOOP.rec.origin, type: 'midioff', id: hid });
  }
  mpkLive(slot, num, v);
  if (v > 0 || kind === 'c') midiSay(`${ctlName(key)} = ${Math.round(v * 127)} → ${slot ? `${SLOTS[slot].name}: ${t ? t.label : 'nothing'}` : 'not set up yet (select a control and press Detect)'}`);
}
function syncMidiUI() {
  const text = MIDI.error ? '⚠ ' + MIDI.error : !MIDI.ok ? 'Not connected' : MIDI.names.length ? 'Connected: ' + MIDI.names.join(', ') : 'No MIDI devices found. Plug one in.';
  $('midistatus').textContent = text;
  const e = MPK.el?.querySelector('.mpk-dev'); if (e) e.textContent = text;
}
function initMidi() {
  $('midion').addEventListener('click', () => MIDI.start());
  $('mpkopen').addEventListener('click', openMpk);
  MIDI.on('note', (ch, num, v) => { noteEnv = Math.max(noteEnv, v); midiIn('n', ch, num, v); });
  MIDI.on('noteoff', (ch, num) => midiIn('n', ch, num, 0));
  MIDI.on('cc', (ch, num, v) => midiIn('c', ch, num, v));
  MIDI.on('bend', (ch, v) => { midiBend = v; joyDot(); });
  MIDI.on('ports', syncMidiUI);
  midiIndex(); syncMidiUI(); MIDI.start();
}

function joyDot() { const d = MPK.open && MPK.el.querySelector('.mpk-joy i'); if (d) d.style.transform = `translate(${(midiBend * 15).toFixed(1)}px,${((joyDn - joyUp) * 15).toFixed(1)}px)`; }
// MPK Mini Setup: a picture of the controller. Click a control to choose what it does; Detect teaches the app
// which MIDI message a pad or knob sends (it depends on the program loaded on the MPK).
const MPK = { el: null, rect: { x: 290, y: 70, w: 700, h: 462 }, open: false, sel: 'pad1', bank: 'A', detect: false, lastDet: '', vals: {}, last: 'Hit a pad, key or knob to see it here.' };
function mpkInspector() {
  const id = MPK.sel, sl = SLOTS[id];
  if (sl.kind === 'joy') {
    const axis = (ds, dir) => `<div class="row"><b>${dir}</b><span class="grow src">${slotSrc(ds) ? `listens to ${ctlName(slotSrc(ds))}` : 'not detected yet'}</span><button class="xp-button${MPK.detect === ds ? ' recording' : ''}" data-m="detect" data-ds="${ds}">${MPK.detect === ds ? '■ Stop' : 'Detect'}</button></div>`;
    return `<div class="row"><b>Joystick</b><span class="grow src">steers gravity while a Gravity pad is held</span></div>${axis('joyu', 'Up')}${axis('joyd', 'Down')}
      <div class="hint${MPK.detect ? ' det' : ''}">${MPK.detect ? `Now push the joystick <b>${MPK.detect === 'joyu' ? 'up' : 'down'}</b> only, as straight as you can.`
      : 'Left/right sends pitch bend and needs no setup. It is also a Modulation source: pick <b>bend</b> as the source of any parameter. Up and down each send a CC that depends on the program loaded on the MPK: press Detect, then push the stick that way.'}</div>`;
  }
  const src = sl.kind === 'key' ? '' : slotSrc(id) ? `listens to ${ctlName(slotSrc(id))}` : 'not detected yet';
  const sp = showPad(id), cur = ownTgt(id), opt = f => Object.entries(MT).filter(([, t]) => f(t)).map(([k, t]) => `<option value="${k}"${k === cur ? ' selected' : ''}>${esc(t.label)}</option>`).join('');
  const trig = `<optgroup label="Hits and actions">${opt(t => t.trig && !t.g)}</optgroup><optgroup label="Holds and set pieces">${opt(t => t.g === 'perf')}</optgroup><optgroup label="Scenes, windows, loops">${opt(t => t.g === 'sel')}</optgroup>`, knob = `<optgroup label="Knob parameters">${opt(t => t.knob)}</optgroup>`;
  const verb = sl.kind === 'knob' ? 'turn' : 'hit';
  return `<div class="row"><b>${sl.name}</b><span class="grow src">${src}</span>${sl.kind === 'key' ? '' : `<button class="xp-button${MPK.detect ? ' recording' : ''}" data-m="detect">${MPK.detect ? '■ Stop' : 'Detect'}</button>`}</div>
    <div class="row"><span>Does</span><select class="grow" data-m="tgt"><option value="none">Nothing</option>${sl.kind === 'knob' ? knob + trig : trig + knob}</select>
      ${MT[cur]?.trig ? '<button class="xp-button" data-m="test">Test</button>' : ''}<button class="xp-button" data-m="def">Default</button></div>
    ${sp ? `<div class="hint">While <b>${esc(SHOWS.list[showNow()].name)}</b> is up, this pad plays <b>${esc(MT[sp].label)}</b>. "Does" is its job when no show is up.</div>` : ''}
    <div class="hint${MPK.detect ? ' det' : ''}">${MPK.detect ? `Now ${verb} <b>${sl.name}</b> on the MPK. It moves on to the next ${sl.kind} by itself.`
      : sl.kind === 'key' ? 'Every key has its own job. Harder hits are stronger, and a (hold) action lasts as long as the key is down. Esc releases anything stuck.'
      : `If this ${sl.kind} does nothing or lights up the wrong control here, press Detect and ${verb} it. Detect keeps going, so you can do all eight in a row.`}</div>`;
}
function renderMpk() {
  if (!MPK.el) return;
  const cls = id => (id === MPK.sel ? ' sel' : '');
  MPK.show = showNow();
  const pad = n => { const id = 'pad' + (n + (MPK.bank === 'B' ? 8 : 0)); return `<div class="mpk-pad${cls(id)}" data-slot="${id}"><b>${n}</b><span>${esc(tgtShort(slotTgt(id)))}</span></div>`; };
  const knob = n => { const id = 'knob' + n; return `<div class="mpk-knob${cls(id)}" data-slot="${id}"><i style="--v:${MPK.vals[id] || 0}"></i><b>K${n}</b><span>${esc(tgtShort(slotTgt(id)))}</span></div>`; };
  let keys = '', wi = 0;
  for (let i = 0; i < 25; i++) {
    const pc = i % 12, id = 'key' + i, tip = `${NOTES[pc]}: ${tgtShort(slotTgt(id))}`;
    if ([1, 3, 6, 8, 10].includes(pc)) keys += `<div class="mpk-key blk${cls(id)}" data-slot="${id}" data-k="${i}" title="${esc(tip)}" style="left:${(wi * 100 / 15 - 2.1).toFixed(2)}%"></div>`;
    else keys += `<div class="mpk-key${cls(id)}" data-slot="${id}" data-k="${i}" title="${esc(tip)}" style="left:${(wi++ * 100 / 15).toFixed(2)}%"><span>${esc(tgtShort(slotTgt(id)))}</span></div>`;
  }
  MPK.el.innerHTML = `<div class="xp-titlebar"><img class="icon" src="${AS('icon-drive')}"><span class="xp-title">MPK Mini Setup</span>
    <div class="xp-controls"><span class="xp-btn-ctl close" data-m="close"><img src="${AS('ctl-close')}" width="13"></span></div></div>
    <div class="ubody mpk">
      <div class="mpk-dev"></div>
      <div class="mpk-unit">
        <div class="mpk-top">
          <div class="mpk-side"><div class="mpk-joy${cls('joy')}" data-slot="joy"><i></i></div>
            <div class="mpk-bank"><span>Pad bank</span><button class="xp-button${MPK.bank === 'A' ? ' bankon' : ''}" data-bank="A">A</button><button class="xp-button${MPK.bank === 'B' ? ' bankon' : ''}" data-bank="B">B</button>${MPK.show ? `<span class="mpk-show" title="The pads play the focused show">▶ ${esc(SHOWS.list[MPK.show].name)}</span>` : ''}</div></div>
          <div class="mpk-pads">${[5, 6, 7, 8, 1, 2, 3, 4].map(pad).join('')}</div>
          <div class="mpk-knobs">${[1, 2, 3, 4, 5, 6, 7, 8].map(knob).join('')}</div>
        </div>
        <div class="mpk-keys">${keys}</div>
      </div>
      <fieldset class="mpk-insp">${mpkInspector()}</fieldset>
      <div class="row"><span class="grow mpk-last">${esc(MPK.last)}</span><button class="xp-button" data-m="reset">Reset everything</button></div>
    </div>`;
  syncMidiUI();
}
function mpkLive(slot, num, v) {
  if (!MPK.open || !slot) return;
  const sl = SLOTS[slot];
  if (sl.kind === 'joyy') return; // the stick's dot is moved by joyDot
  if (sl.kind === 'pad' && sl.bank !== MPK.bank && v > 0) { MPK.bank = sl.bank; if (SLOTS[MPK.sel].kind === 'pad') MPK.sel = slot; renderMpk(); }
  if (sl.kind === 'knob') { MPK.vals[slot] = v; MPK.el.querySelector(`[data-slot="${slot}"] i`)?.style.setProperty('--v', v); return; }
  MPK.el.querySelector(`[data-slot="${slot}"]`)?.classList.toggle('on', v > 0);
}
function openMpk() {
  if (!MPK.el) {
    const el = MPK.el = mk('div', 'xp-window xwin mpkwin'); D.xlayer.append(el);
    const apply = () => Object.assign(el.style, { transform: `translate(${MPK.rect.x}px,${MPK.rect.y}px)`, width: MPK.rect.w + 'px', height: MPK.rect.h + 'px' });
    MPK.apply = apply;
    attachDrag(el, () => MPK.rect, r => { MPK.rect = r; apply(); }, () => (el.style.zIndex = ++uz));
    el.addEventListener('click', e => {
      const m = e.target.closest('[data-m]')?.dataset.m, bank = e.target.closest('[data-bank]')?.dataset.bank, slot = e.target.closest('[data-slot]')?.dataset.slot;
      if (m === 'close') { el.style.display = 'none'; MPK.open = false; MPK.detect = false; return; }
      if (m === 'detect') { MPK.detect = MPK.detect ? false : e.target.closest('[data-ds]')?.dataset.ds || true; MPK.lastDet = ''; }
      else if (m === 'test') { const t = MT[ownTgt(MPK.sel)]; t?.trig(1); if (t?.off) later(1.6, () => t.off()); }
      else if (m === 'def') { delete S.midi.src[MPK.sel]; delete S.midi.assign[MPK.sel]; midiIndex(); save(); }
      else if (m === 'reset') { S.midi = { src: {}, assign: {} }; MPK.detect = false; midiIndex(); save(); }
      else if (bank) { MPK.bank = bank; if (SLOTS[MPK.sel].kind === 'pad') MPK.sel = 'pad' + (SLOTS[MPK.sel].n + (bank === 'B' ? 8 : 0)); }
      else if (slot) { MPK.sel = slot; MPK.detect = false; }
      else return;
      renderMpk();
    });
    el.addEventListener('change', e => { if (e.target.dataset.m !== 'tgt') return; S.midi.assign[MPK.sel] = e.target.value; save(); renderMpk(); });
    el.addEventListener('contextmenu', e => e.preventDefault());
  }
  MPK.open = true; renderMpk(); MPK.apply();
  MPK.el.style.display = ''; MPK.el.style.zIndex = ++uz;
}

// ---------- extras: text, desktop icon moves, pointer trails, assistant, tray balloons, more actions and set pieces ----------
// The Text control feeds the Notepad and WordArt contents (x.text in retro.js).
let TXT = [];
const WALLS = ['bliss', 'aqua', 'meadow', 'clouds', 'grid'];
// Desktop icons hop with the "Desktop icon bounce" modulation and fly into formations with "Arrange icons".
const ICONS = [...D.icons.children].map(el => ({ el, x: 0, y: 0, tx: 0, ty: 0, css: '' }));
const ICON_PATS = ['home', 'ring', 'row', 'diagonal', 'scatter'];
let iconPat = 0;
function arrangeIcons(pat) {
  iconPat = pat ?? (iconPat + 1) % ICON_PATS.length;
  const n = ICONS.length, cx = SW / 2, cy = DH / 2 - 10;
  ICONS.forEach((ic, i) => {
    const hx = 8 + ic.el.offsetLeft + ic.el.offsetWidth / 2, hy = 12 + ic.el.offsetTop + ic.el.offsetHeight / 2; // where it normally sits
    const a = i / n * TAU - Math.PI / 2, u = n > 1 ? i / (n - 1) : 0.5;
    const p = { ring: { x: cx + Math.cos(a) * 340, y: cy + Math.sin(a) * 230 }, row: { x: cx + (u - 0.5) * 840, y: 64 }, diagonal: { x: 170 + u * (SW - 340), y: 70 + u * (DH - 160) },
      scatter: { x: rand(90, SW - 90), y: rand(60, DH - 80) } }[ICON_PATS[iconPat]] || { x: hx, y: hy };
    ic.tx = p.x - hx; ic.ty = p.y - hy;
  });
}
// XP's "Display pointer trails", for the auto cursors and the looper ghosts.
const ptrail = mk('canvas'); ptrail.id = 'ptrail'; ptrail.width = SW; ptrail.height = SH; D.cursors.parentNode.insertBefore(ptrail, D.cursors);
const pg = ptrail.getContext('2d');
let ptAcc = 0, ptStamps = [];
function ptrailFrame(dt) {
  if (!S.trails && !ptStamps.length) return;
  pg.clearRect(0, 0, SW, SH);
  if (S.trails && (ptAcc += dt) >= 0.04) {
    ptAcc = 0;
    if (!S.manual) for (const c of curs) { const p = SPR[c.spr]; ptStamps.push([c.el, c.x - p.hx * CS, c.y - p.hy * CS, p.w * CS, p.h * CS, T]); }
    for (const L of LOOP.layers) if (!L.muted) { const [, , w, h, hx, hy] = LOOP_CURS[L.cur]; ptStamps.push([L.el, L.x - hx * CS, L.y - hy * CS, w * CS, h * CS, T]); }
  }
  const LIFE = 0.32; ptStamps = S.trails ? ptStamps.filter(p => T - p[5] < LIFE) : [];
  for (const [el, x, y, w, h, t] of ptStamps) { pg.globalAlpha = 0.55 * (1 - (T - t) / LIFE); try { if (el.complete && el.naturalWidth) pg.drawImage(el, x, y, w, h); } catch {} }
  pg.globalAlpha = 1;
}
// The assistant: a floppy disk with opinions. It pops up in the corner with a tip and hops on the kick.
const ASSIST = { el: null, until: 0, t0: 0, n: 0 };
const TIPS = ["It looks like you're dropping the bass. Would you like help with that?", "It looks like you're writing a banger. Shall I open a wizard?", 'Tip: a window that is vibing cannot be closed.',
  'Have you tried turning the volume off and on again?', 'You have 47 unread kick drums.', 'Did you know? Pressing Q makes a kick. Pressing it a lot makes techno.', 'Your snare is running low on disk space.',
  'Remember to save your work. I certainly will not.', 'I can hold 1.44 MB. This drop is 1.45.', 'Would you like to search for the beat online? (No connection found.)', 'Click OK to continue dancing.'];
function tipText() {
  const ctx = [];
  if (!wins.length) ctx.push('No windows open. Minimalism. I respect it.');
  if (curs.length > 12) ctx.push(`There are ${curs.length} cursors on screen. I am calling IT.`);
  if (A.bpm > 150) ctx.push(`${Math.round(A.bpm)} BPM exceeds the recommended system requirements.`);
  if (A.srcKind === 'none') ctx.push('It looks like nothing is playing. Would you like help choosing a track?');
  if (LOOP.layers.length) ctx.push(`You have ${LOOP.layers.length} ghost cursor${LOOP.layers.length > 1 ? 's' : ''}. I would not click what they click.`);
  return ctx.length && Math.random() < 0.4 ? pick(ctx) : TIPS[ASSIST.n++ % TIPS.length];
}
function assistSay(text, beats = 8) {
  if (!ASSIST.el) { ASSIST.el = mk('div', '', `<div class="xp-balloon"></div><img src="${AS('assistant-floppy')}">`); ASSIST.el.id = 'assist'; D.world.append(ASSIST.el); }
  ASSIST.el.firstChild.textContent = text || tipText(); ASSIST.el.hidden = false; ASSIST.t0 = T; ASSIST.until = T + A.beatLen() * beats;
}
function assistFrame() {
  if (!ASSIST.until) return;
  if (T > ASSIST.until) { ASSIST.el.hidden = true; ASSIST.until = 0; return; }
  const age = T - ASSIST.t0, pop = age < 0.2 ? backOut(age / 0.2) : 1;
  ASSIST.el.style.opacity = clamp((ASSIST.until - T) / 0.3).toFixed(2);
  ASSIST.el.lastChild.style.transform = `translateY(${(-A.env.kick * 16 - (1 - A.beatFrac()) ** 3 * 5).toFixed(1)}px) rotate(${(Math.sin(T * 3) * 4).toFixed(1)}deg) scale(${pop.toFixed(3)})`;
}
// Notification balloons over the tray.
const BALLOONS = [['icon-info', 'Found New Hardware', 'Kick drum (USB)'], ['icon-shield', 'Your computer might be at risk', 'Bass protection is turned off. Click this balloon to do nothing about it.'],
  ['icon-info', 'Updates are ready', '808 new updates are ready for your subwoofer.'], ['icon-warning', 'Low Disk Space', 'You are running out of space on New Folder (C:).'],
  ['icon-network', 'Wireless Network Connection', 'Connected to: the groove. Signal strength: Excellent'], ['icon-info', 'Take a tour of your snare', 'Click here to learn about the exciting new hits.'],
  ['icon-drive', 'Safe To Remove Hardware', 'The hi-hat can now be safely removed from the mix.'], ['icon-mail', 'You have new mail', '1 unread message from the bass player.']];
let balN = 0;
function spawnBalloon() {
  const now = trackOn && balN % 4 === 3 ? ['icon-cd', 'Now playing', A.srcName.replace(/ \(CC.*$/, '')] : null;
  const [ic, title, text] = now || BALLOONS[balN % BALLOONS.length]; balN++;
  const el = mk('div', 'xp-balloon tray', `<b><img src="${AS(ic)}">${esc(title)}</b>${esc(text)}`);
  addFx('balloon', el, D.world, A.beatLen() * 7, u => { el.style.opacity = (u < 0.05 ? u / 0.05 : u > 0.85 ? (1 - u) / 0.15 : 1).toFixed(2); el.style.transform = `translateY(${(u < 0.05 ? (1 - u / 0.05) * 10 : 0).toFixed(1)}px)`; });
  capFx('balloon', 1);
}
Object.assign(ACT, {
  assist: () => assistSay(),
  balloon: () => spawnBalloon(),
  arrange: () => arrangeIcons(),
  maxi: () => { const w = wins[active]; if (w && !w.min) maximizeWin(w); },
  // every window drops to the taskbar for a beat, then pops back
  minall: () => {
    if (!wins.some(w => !w.min)) return;
    wins.forEach(w => { if (!w.min) w.min = w.amin = true; }); updateTasks();
    later(A.beatLen(), () => { wins.forEach(w => { if (w.amin) { w.amin = w.min = false; w.born = T; w.pulse = 1; } }); updateTasks(); });
  },
  roll: () => wins.forEach((w, i) => (w.roll = T + i * 0.05)),
  wall: () => { S.wall = WALLS[(WALLS.indexOf(S.wall) + 1) % WALLS.length]; applyScene(); syncUI(); save(); },
});
for (const a of ['maxi', 'minall']) HOLD.add(a);
// Keys for the actions above (merged into the key map in onKey).
const XKEYS = { '/': () => ACT.assist(), '0': () => ACT.balloon(), ';': () => ACT.arrange(), '9': () => ACT.maxi(), '-': () => ACT.minall(), "'": () => ACT.roll(), '=': () => ACT.wall() };
for (const k of ['/', '0', ';', "'", '-']) REC_KEYS.add(k);

// More holds and set pieces.
let saver = null, updN = 0, xStep = 0;
function showUpdate() {
  takeover('update', 'upd', `<img src="${AS('logo-window')}"><div><b>Installing update ${updN} of 47…</b><div class="updbar"><i style="width:${(updN / 47 * 100).toFixed(1)}%"></i></div><span>Do not turn off or unplug your speakers.</span></div>`);
}
perf('update', 'Installing updates', 'Updates', () => { H.update = true; updN = 1; showUpdate(); }, () => { H.update = false; takeoff('update'); });
function saverOn() {
  const c = wins[active]?.content, k = VIZ[c] && c !== 'mirror' ? c : pick(['pipes', 'maze', 'logo', 'stars', 'mystify']);
  takeover('saver', 'saver', '<canvas width="640" height="360"></canvas>');
  const g = D.stage.querySelector('#saver canvas').getContext('2d'), st = {};
  VIZ[k].init?.(st, 640, 360, g); saver = { k, g, st };
}
function saverOff() { saver = null; takeoff('saver'); }
// A toggle, not a hold: one hit turns it on, the next turns it off (Esc also turns it off).
perf('saver', 'Screen saver on/off: the active window, full screen', 'Screen saver', () => { saver ? saverOff() : saverOn(); syncPads(); });
MT.saver.isOn = () => !!saver;
perf('hang', 'Not responding', 'Not responding', () => {
  H.hang = true;
  wins.forEach(w => { w.el.classList.add('hang'); w.ttl.textContent = contentInfo(w.content).title + ' (Not Responding)'; });
  curs.forEach(c => { if (c.pspr == null) c.pspr = c.spr; setSpr(c, 'hourglass'); c.rot = c.rotT = 0; });
}, () => {
  H.hang = false;
  wins.forEach(w => { w.el.classList.remove('hang'); w.ttl.textContent = contentInfo(w.content).title; w.pulse = 1; });
  curs.forEach(c => { if (c.pspr != null) { setSpr(c, c.pspr); c.pspr = null; } });
});
function extrasFrame(dt, X) {
  const k = 1 - Math.exp(-dt * 9), ib = M.iconBounce;
  ICONS.forEach((ic, i) => {
    ic.x += (ic.tx - ic.x) * k; ic.y += (ic.ty - ic.y) * k;
    const hop = ib > 0.01 ? -ib * 26 * (i % 2 ? 1 : 0.55) : 0, home = Math.abs(ic.x) < 0.3 && Math.abs(ic.y) < 0.3 && !ic.tx && !ic.ty;
    const css = home && !hop ? '' : `translate(${ic.x.toFixed(1)}px,${(ic.y + hop).toFixed(1)}px)`;
    if (css !== ic.css) ic.el.style.transform = ic.css = css;
  });
  ptrailFrame(dt); assistFrame();
  if (saver) VIZ[saver.k].draw(saver.st, saver.g, 640, 360, A, X);
  const step = Math.floor(A.beatPos * 2); // 8th notes
  if (step !== xStep) { xStep = step; if (H.update) { updN = updN >= 47 ? 1 : updN + 1; showUpdate(); } }
}

// Auto-cycle: every S.autoScene bars, load the next saved preset.
let sceneAt = 0, sceneBars = 0;
A.on('bar', () => {
  if (!S.autoScene || pendingScene || booting) return;
  if (++sceneBars < S.autoScene) return;
  sceneBars = 0;
  const have = [1, 2, 3, 4, 5, 6].filter(n => store.get('xpvj.p' + n)); if (have.length < 2) return;
  sceneAt = have[(have.indexOf(sceneAt) + 1) % have.length];
  loadProject(store.get('xpvj.p' + sceneAt), `Scene ${sceneAt} (auto-cycle)`); bang(0.3);
});
// Project files: the current project plus the six presets, as one JSON file.
function exportProject() {
  const presets = {}; for (let i = 1; i <= 6; i++) { const p = store.get('xpvj.p' + i); if (p) presets[i] = p; }
  const d = aw().document, a = d.createElement('a'), url = URL.createObjectURL(new Blob([JSON.stringify({ app: 'xpvj', v: 3, project: S, presets }, null, 1)], { type: 'application/json' }));
  a.href = url; a.download = `xpvj-${new Date().toISOString().slice(0, 10)}.json`; d.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 10000);
  status(`Saved the project${Object.keys(presets).length ? ` and ${Object.keys(presets).length} preset(s)` : ''} to your downloads folder.`);
}
function importProject() {
  const d = aw().document; d.getElementById('pickjson')?.remove();
  const inp = d.createElement('input'); Object.assign(inp, { type: 'file', id: 'pickjson', hidden: true, accept: '.json,application/json' });
  inp.addEventListener('change', () => { if (inp.files[0]) importFile(inp.files[0]); inp.remove(); });
  d.body.append(inp); inp.click();
}
async function importFile(f) {
  try {
    const j = JSON.parse(await f.text());
    if (j?.app !== 'xpvj' || !j.project || typeof j.project !== 'object') throw new Error('it is not an XP VJ project file');
    let n = 0; for (const [i, p] of Object.entries(j.presets || {})) if (+i >= 1 && +i <= 6 && p && typeof p === 'object') { store.set('xpvj.p' + (+i), p); n++; }
    loadProject(j.project, `Loaded ${f.name}` + (n ? ` and ${n} preset(s)` : ''));
  } catch (e) { status('⚠ Could not load that file: ' + (e.message || e)); }
}
function setText(s) { S.text = String(s ?? ''); TXT = S.text.split('\n').map(l => l.trimEnd()); while (TXT.length && !TXT.at(-1)) TXT.pop(); }
function syncWa() {
  const W = S.wa;
  for (const [id, k] of [['wa-style', 'style'], ['wa-motion', 'motion'], ['wa-enter', 'enter'], ['wa-every', 'every'], ['wa-order', 'order'], ['wa-bg', 'bg']]) $(id).value = String(W[k]);
  document.querySelectorAll('[data-wa]').forEach(el => { const k = el.dataset.wa; el.value = W[k]; $(el.id + 'v').textContent = Math.round(W[k] * 100) + '%'; });
  $('wa-hue').checked = !!W.hue;
}
function buildExtras() {
  const ta = $('vjtext');
  ta.addEventListener('input', () => { setText(ta.value); save(); });
  ta.addEventListener('keydown', e => e.stopPropagation()); // typing must not trigger the shortcut keys
  $('textnote').addEventListener('click', () => openContent('notepad'));
  $('textart').addEventListener('click', () => openContent('wordart'));
  const waSel = { 'wa-style': 'style', 'wa-motion': 'motion', 'wa-enter': 'enter', 'wa-every': 'every', 'wa-order': 'order', 'wa-bg': 'bg' };
  for (const [id, k] of Object.entries(waSel)) $(id).addEventListener('change', e => { S.wa[k] = k === 'every' ? +e.target.value : e.target.value; save(); });
  document.querySelectorAll('[data-wa]').forEach(el => el.addEventListener('input', () => { S.wa[el.dataset.wa] = +el.value; syncWa(); save(); }));
  $('wa-hue').addEventListener('change', e => { S.wa.hue = e.target.checked; save(); });
  $('wa-reset').addEventListener('click', () => { S.wa = WA_DEF(); syncWa(); save(); });
  $('trailsc').addEventListener('change', e => { S.trails = e.target.checked; save(); });
  $('orbtrailc').addEventListener('change', e => { S.orbTrail = e.target.checked; save(); });
  $('autoscene').addEventListener('change', e => {
    S.autoScene = +e.target.value; sceneBars = 0; save();
    const n = [1, 2, 3, 4, 5, 6].filter(i => store.get('xpvj.p' + i)).length;
    status(!S.autoScene ? 'Auto-cycle is off.' : n < 2 ? 'Auto-cycle needs at least two saved presets (Shift+click a number to save one).' : `Auto-cycle: the next of your ${n} presets every ${S.autoScene} bars.`);
  });
  $('pexport').addEventListener('click', exportProject);
  $('pimport').addEventListener('click', importProject);
  $('iconarr').addEventListener('click', () => arrangeIcons());
  $('assistbtn').addEventListener('click', () => assistSay());
  $('starters').addEventListener('click', e => { if (e.target.dataset.start === 'blank') arrangeIcons(0); });
  // Performance pads: every action, hold and set piece as a button. Holds last while the button is down.
  const pads = $('perfpads'), btn = id => `<button class="xp-button${MT[id].off ? ' hold' : ''}" data-pp="${id}" title="${esc(MT[id].label)}">${esc(MT[id].short || MT[id].label)}</button>`;
  pads.innerHTML = `<div class="ppg">${Object.keys(MT).filter(id => MT[id].g === 'perf').map(btn).join('')}</div><div class="pph">Actions</div><div class="ppg">${Object.keys(ACTS).map(a => btn('act:' + a)).join('')}</div>`;
  pads.addEventListener('pointerdown', e => {
    const b = e.target.closest('[data-pp]'); if (!b || e.button !== 0) return;
    const t = MT[b.dataset.pp]; t.trig(1);
    if (b.classList.contains('idle')) status(`${t.short || t.label}: ${b.title.split(' — ')[1] || 'nothing for it to act on yet.'}`);
    if (t.rec && !t.g) lastAct = { id: b.dataset.pp, s: 1 }; // what Beat repeat re-fires, same as a MIDI hit
    if (!t.off || b.classList.contains('on')) return;
    b.classList.add('on'); try { b.setPointerCapture(e.pointerId); } catch {} // looper replays use synthetic pointer ids
    const up = ev => { if (ev.pointerId !== e.pointerId) return; b.classList.remove('on'); t.off(); for (const n of ['pointerup', 'pointercancel']) b.removeEventListener(n, up); };
    for (const n of ['pointerup', 'pointercancel']) b.addEventListener(n, up);
  });
}
// Pads that have nothing to act on right now are dimmed (still clickable), with the reason in the tooltip.
const NEEDS_WIN = new Set(['smear', 'gravity', 'gravl', 'gravr', 'gravu', 'orbit', 'bounce', 'float', 'sol', 'act:pulse', 'act:focus', 'act:rotate', 'act:shuffle', 'act:step', 'act:glitch', 'act:stutter', 'act:maxi', 'act:roll']);
function padIdle(id) {
  if (NEEDS_WIN.has(id) && !wins.some(w => !w.min)) return 'needs at least one open window (Windows count in Layout).';
  if (id === 'kill' && !Object.values(S.matrix).some(r => r.length) && !Object.values(S.mods).some(m => m.src !== 'none')) return 'mutes trigger rows and modulation, and this project has none.';
  return '';
}
function syncPads() {
  const pads = $('perfpads'); if (!pads) return;
  for (const b of pads.querySelectorAll('[data-pp]')) {
    const why = padIdle(b.dataset.pp), t = MT[b.dataset.pp], tip = why ? `${t.label} — ${why}` : t.label;
    b.classList.toggle('idle', !!why); if (b.title !== tip) b.title = tip;
    if (t.isOn) b.classList.toggle('on', t.isOn());
  }
}
function syncExtras() {
  setText(S.text);
  const ta = $('vjtext'); if (ta.value !== S.text && ta.ownerDocument.activeElement !== ta) ta.value = S.text;
  $('trailsc').checked = !!S.trails; $('orbtrailc').checked = !!S.orbTrail; $('autoscene').value = S.autoScene;
  syncWa();
  if (!WALLS.includes(S.wall)) S.wall = 'bliss';
}

// ---------- boot ----------
if (location.protocol === 'file:') D.filewarn.hidden = false;
buildPanel();
SHOWS.host.boot({ D, $, A, WALLS, wins, comp, buildComposite, save, status, openContent, openUtil, later, fillWinMenu, REC_KEYS, S: () => S,
  media: () => [...media, webcam, screenCap].filter(Boolean),
  cursors: () => (S.manual ? [] : curs.map(c => ({ x: c.x, y: c.y, click: c.click }))),
  fx: { flash: s => bang(s), shake: s => (shake = Math.max(shake, s)), invert: () => ACT.invert() },
  setWall: k => { S.wall = k; applyScene(); syncUI(); save(); } });
buildExtras();
initMidi();
AERO.init(D.aerobg, D.aerofx);
loadCursors();
D.tasks.addEventListener('click', e => {
  const uk = e.target.closest('[data-u]')?.dataset.u;
  if (uk) {
    // On top = above every other open desktop program (uz also counts Start menu openings, so it can't tell).
    const u = UTILS[uk], top = Math.max(0, ...[...D.xlayer.children].filter(x => x !== u.el && x.style.display !== 'none').map(x => +x.style.zIndex || 0));
    if (u.min || D.stage.classList.contains('hideutil') || +u.el.style.zIndex < top) openUtil(uk); else minimizeUtil(uk);
    return;
  }
  const w = wins[e.target.closest('[data-i]')?.dataset.i]; if (!w) return;
  if (w.min) restoreWin(w); else if (wins[active] === w) minimizeWin(w); else setActive(w);
});
D.stage.querySelector('.xp-start').addEventListener('click', e => { e.stopPropagation(); toggleStart(); });
D.stage.addEventListener('pointerdown', e => { if (!D.startmenu.hidden && !e.target.closest('#startmenu, .xp-start')) D.startmenu.hidden = true; });
D.stage.addEventListener('pointerdown', e => { if (wmenu && !e.target.closest('.wmenu, .wbar')) closeWinMenu(); }, true);
D.icons.addEventListener('click', e => { const ic = e.target.closest('[data-open]'); D.icons.querySelectorAll('.selected').forEach(x => x.classList.remove('selected')); ic?.classList.add('selected'); });
D.icons.addEventListener('dblclick', e => { const o = e.target.closest('[data-open]')?.dataset.open; if (o === 'panel') openExplorer('cp'); else if (o === 'mpk') openMpk(); else if (o) openExplorer(o); });
D.desk.addEventListener('pointerdown', () => D.icons.querySelectorAll('.selected').forEach(x => x.classList.remove('selected')));
D.folders.addEventListener('dblclick', e => { if (e.target.closest('.folder')) openContent(pick(VIZ_KEYS)); });
D.stage.addEventListener('pointerdown', e => { if (S.manual && e.button === 0) { const p = toStage(e); ripple(p.x, p.y); } }, true);
applyAll();
syncMediaUI();
if (S.ctlMode === 'desktop') setCtlMode('desktop', ['audio']);
fit();
requestAnimationFrame(frame);
window.XPVJ = { A, get S() { return S; }, H, MT, wins, curs, fire, ACT, MIDI, midiIn, slotTgt, showNow, openContent, openMpk, MPK }; // console access for tinkering
})();
