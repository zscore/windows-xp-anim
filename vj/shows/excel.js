// XP VJ show — Excel Dancer: a dancer (or any video source) quantised into spreadsheet cells.
// Ported from the excel-dancing-video project (README there explains the look). Jittered column widths,
// uniform rows, 1px gridlines, flat fills posterised onto a palette ramp, white/black "static" cells
// re-rolling on the 16th-note grid, and text cells spawning on beats. With the dancer source the figure is
// separated from the room by a matte: room on the coarse grid in one ramp, figure on a finer grid in another.
//
// Rendering: one module-level WebGL2 canvas shared by every window. Each window renders its sheet into the
// bottom-left of that canvas and copies it out with drawImage; text cells, the selection and the Excel 2003
// chrome (formula bar, headers, sheet tabs, status bar) are drawn in 2D on top. The video frame is uploaded
// once per frame, not per window. No GL object lives in a window's st.
//
// Asset: ../assets/shows/excel/dancer-split.mp4, three 540x960 tiles side by side [composite | plate | matte].
(() => {
  const SH = window.SHOWS;
  if (!SH) return;
  const VIDEO_URL = '../assets/shows/excel/dancer-split.mp4';
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const clock = () => performance.now() / 1000;
  const AE = () => window.AudioEngine;
  const beatLen = () => { try { return AE()?.beatLen() || 0.5; } catch { return 0.5; } };
  const mulberry = seed => { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
  const pick = (r, a) => a[Math.floor(r() * a.length) % a.length];
  const colName = i => { let s = ''; i++; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
  const hex = h => { const n = parseInt(h.slice(1), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]; };
  const css = c => `rgb(${c[0]},${c[1]},${c[2]})`;

  // ---------- word banks ----------
  const FORMULAS = ['=SUM()', '=AVERAGE()', '=COUNTIF()', '=SUMIF()', '=SUMPRODUCT()', '=VLOOKUP()', '=XLOOKUP()', '=INDEX()', '=MATCH()', '=IFERROR()',
    '=FILTER()', '=UNIQUE()', '=SORT()', '=LET()', '=LAMBDA()', '=TEXTJOIN()', '=CONCAT()', '=TRIM()', '=LEN()', '=ROUND()', '=OFFSET()', '=INDIRECT()',
    '=STDEV()', '=NPV()', '=IRR()', '=XIRR()', '=PMT()', '=NOW()', '=TODAY()', '=EOMONTH()', '=RAND()', '=PI()'];
  const ERRORS = ['#REF!', '#VALUE!', '#DIV/0!', '#N/A', '#NAME?', '#NUM!', '#NULL!', '#SPILL!'];
  const CORPO = ['SYNERGY', 'LEVERAGE', 'BANDWIDTH', 'CIRCLE BACK', 'DEEP DIVE', 'TOUCH BASE', 'ALIGNMENT', 'STAKEHOLDER', 'DELIVERABLE', 'ROADMAP',
    'ACTION ITEM', 'PARKING LOT', 'TAKEAWAYS', 'NORTH STAR', 'QUICK WIN', 'LOW HANGING', 'MOVE THE NEEDLE', 'BOIL THE OCEAN', 'DOUBLE CLICK',
    'BLUE SKY', 'GREENFIELD', 'HEADWINDS', 'TAILWINDS', 'PIVOT', 'SCALE', 'DISRUPT', 'PARADIGM', 'RUNWAY', 'BURN RATE', 'HEADCOUNT', 'PIPELINE',
    'BLOCKER', 'OFFSITE', 'ALL HANDS', 'STANDUP', 'RETRO', 'BACKLOG', 'VELOCITY', 'SPRINT', 'SHIP IT', 'PER MY LAST', 'PING ME', 'EOD FRIDAY',
    'BEST REGARDS', 'PLEASE ADVISE', 'FYI', 'ASAP', 'EOD', 'COB', 'WFH', 'PTO', 'NDA', 'SOW', 'KPI', 'ROI', 'OKR', 'Q3', 'Q4', 'FY26',
    'EBITDA', 'YOY', 'CAGR', 'TAM', 'HEADCOUNT +1', 'SYNERGIES', ...FORMULAS, ...ERRORS.slice(0, 6),
    '$A$1', 'B7', '$C$4', 'D12', 'AA1048576', 'CTRL+S', 'F9', 'F4', 'PIVOT TABLE', 'CIRCULAR REF', 'MACRO', 'FREEZE PANES', 'GOAL SEEK'];
  // assets/lyrics.txt from excel-dancing-video (a vocabulary list from the song), inlined.
  const LYRICS = ['MY GIRLS', 'HOUSE', 'GRAVE', 'ADOBE', 'SLABS', 'FOUR WALLS', 'SPOUSE', 'SOUL', 'BLOOD', 'BLEED', 'HEART', 'FATHER', 'NEED', 'WANT',
    'PROPER', 'SOLID', 'LITTLE', 'GIRL', 'MINE', 'PROVIDE', 'CARE', 'FEEL', 'ASK', 'FANCY', 'THINGS', 'MATERIAL', 'STATUS', 'SOCIAL', 'FRESHEST', 'WAVE',
    'TAKE PART', 'SEEM', 'SUM()', '=NOW()', '#REF!', '#VALUE!', 'A1', 'B7', '$C$4', 'D12', 'TOKYO', 'DANCE', 'FEELS', 'REPEAT', 'LOOP', 'AVG()',
    'TRUE', 'FALSE', 'NULL', 'COUNT', 'PIVOT', 'FILTER', 'INDEX'];
  const XPWORDS = ['START', 'MY COMPUTER', 'RECYCLE BIN', 'LOG OFF', 'TURN OFF', 'CTRL+ALT+DEL', 'BLISS', 'MY DOCUMENTS', 'CONTROL PANEL', 'RUN...',
    'NOT RESPONDING', 'END TASK', 'SAVE AS...', 'READ-ONLY', 'DONE', 'PLEASE WAIT', 'BALLOON TIP', 'SYSTEM TRAY', 'SERVICE PACK 2', 'DEFRAG',
    'C:\\', 'DESKTOP.INI', 'NEW FOLDER', 'SHORTCUT', 'WIZARD', 'NEXT >', '< BACK', 'FINISH', 'OK', 'CANCEL', 'APPLY', 'AUTOSAVE', 'TRUE', 'FALSE',
    ...FORMULAS.slice(0, 16), '#REF!', '#N/A', '$A$1', 'Sheet1!B2', 'BOOK1.XLS'];
  const HEATWORDS = ['Q1', 'Q2', 'Q3', 'Q4', 'TARGET', 'ACTUAL', 'VARIANCE', 'FORECAST', 'BUDGET', 'OVER', 'UNDER', 'ON TRACK', 'AT RISK', 'MISSED',
    '+12.4%', '-3.1%', '+0.8%', '-17%', '+41%', '98.6%', '1,024', '4,096', '$1.2M', '($880K)', 'YTD', 'MTD', 'RUN RATE', 'P&L', 'MARGIN', 'CHURN',
    'GOOD', 'BAD', 'NEUTRAL', 'TOTAL', 'SUBTOTAL', 'GRAND TOTAL', ...FORMULAS.slice(0, 12), '#DIV/0!', '#N/A'];
  const PRINTWORDS = ['PAGE 1 OF 1', 'CONFIDENTIAL', 'DRAFT', 'PRINT AREA', 'HEADER', 'FOOTER', '&[DATE]', '&[PAGE]', 'LANDSCAPE', 'PORTRAIT',
    'FIT TO 1 PAGE', 'A4', 'LETTER', 'MARGINS', 'PAGE BREAK', 'COLLATE', 'COPIES: 1', 'TONER LOW', 'PC LOAD LETTER', 'PAPER JAM', 'FAX', 'CC: ALL',
    'FOR REVIEW', 'v2_FINAL', 'v2_FINAL_FINAL', 'SIGN HERE', 'APPROVED', 'VOID', ...FORMULAS.slice(0, 10), '#REF!', '$A$1:$H$40'];
  const NIGHTWORDS = ['DROP', 'BASS', 'AFTER HOURS', 'VIP', 'GUEST LIST', '+1', 'OPEN BAR', '4AM', 'STROBE', 'LASERS', 'SUBWOOFER', 'ENCORE',
    'ONE MORE', 'BPM', 'FOUR ON THE FLOOR', 'HANDS UP', 'B2B', 'WAREHOUSE', 'SMOKE MACHINE', 'RAVE', 'LOOP', 'REPEAT', 'MY GIRLS', 'DANCE',
    '=RAND()', '=NOW()', '=BPM*2', '=SUM(BASS)', '=MAX(KICK)', '#REF!', '#VALUE!', 'TOKYO', 'NEON', 'NIGHT SHIFT', 'OVERTIME', 'NO SLEEP'];

  // ---------- palettes ("sheets") ----------
  // Ramps are dark -> light; every stop a visibly different brightness (see the README on ramps).
  // bg paints the room (or the whole frame without separation), fg paints the figure. single: the ramp used when
  // there is no matte (other sources, or separation off); default = bg's lower half into fg's bright end.
  const R = a => a.map(([at, c]) => ({ at, c: hex(c) }));
  const SHEETS = {
    bliss: { name: 'Bliss', grid: '#060F1C',
      bg: R([[0, '#06182E'], [0.16, '#0E2E58'], [0.34, '#17457F'], [0.52, '#2A66A8'], [0.70, '#4F8CC4'], [0.85, '#85B8DF'], [1, '#D8E9F7']]),
      fg: R([[0, '#0C2109'], [0.16, '#17400F'], [0.34, '#2C6A1B'], [0.52, '#4E9C24'], [0.70, '#7CC63A'], [0.85, '#B6E356'], [1, '#EDFBC4']]),
      text: [[[234, 244, 255], [42, 102, 168]], [[6, 24, 46], [133, 184, 223]], [[234, 244, 255], [23, 69, 127]], [[23, 69, 127], [216, 233, 247]],
        [[216, 233, 247], [6, 24, 46]], [[234, 244, 255], [44, 106, 27]], [[42, 102, 168], [216, 233, 247]]],
      words: CORPO },
    merri: { name: 'Merriweather', grid: '#0E113E',
      bg: R([[0, '#0A0C33'], [0.18, '#1A2178'], [0.36, '#2B34A8'], [0.52, '#3F4ED8'], [0.62, '#9A2F92'], [0.72, '#6BA82E'], [0.88, '#93CC3C'], [1, '#C8EC74']]),
      fg: null,
      text: [[[147, 204, 60], [38, 44, 142]], [[200, 236, 116], [21, 26, 92]], [[147, 204, 60], [154, 47, 146]], [[38, 44, 142], [147, 204, 60]],
        [[200, 236, 116], [154, 47, 146]], [[154, 47, 146], [200, 236, 116]], [[147, 204, 60], [21, 26, 92]]],
      words: LYRICS },
    luna: { name: 'Luna', grid: '#06123C',
      bg: R([[0, '#071640'], [0.16, '#0B2C7A'], [0.34, '#1449B8'], [0.52, '#2A6CE6'], [0.70, '#5D97F2'], [0.85, '#A3C6F8'], [1, '#EEF5FF']]),
      fg: R([[0, '#2A1000'], [0.16, '#5A2600'], [0.34, '#9A4300'], [0.52, '#DB6E0B'], [0.70, '#F79B2E'], [0.85, '#FFC979'], [1, '#FFF2D9']]),
      text: [[[255, 255, 255], [36, 94, 220]], [[10, 36, 106], [255, 255, 255]], [[255, 255, 255], [224, 122, 16]], [[60, 30, 0], [255, 214, 140]],
        [[255, 255, 255], [58, 152, 58]], [[255, 255, 255], [10, 36, 106]], [[36, 94, 220], [236, 233, 216]]],
      words: XPWORDS },
    heat: { name: 'Heatmap', grid: '#2A0A0A',
      bg: R([[0, '#2E0709'], [0.17, '#6E1416'], [0.34, '#B0302A'], [0.52, '#EA5D5F'], [0.70, '#F99A6E'], [0.86, '#FFDF7E'], [1, '#FFF8D6']]),
      fg: R([[0, '#00230E'], [0.16, '#064A22'], [0.34, '#137A3C'], [0.52, '#3FA864'], [0.70, '#7ACB8E'], [0.85, '#B8E8C4'], [1, '#F0FBF2']]),
      text: [[[0, 97, 0], [198, 239, 206]], [[156, 0, 6], [255, 199, 206]], [[156, 101, 0], [255, 235, 156]], [[0, 0, 0], [255, 255, 255]],
        [[255, 255, 255], [248, 105, 107]], [[255, 255, 255], [99, 190, 123]], [[0, 0, 0], [255, 235, 132]]],
      words: HEATWORDS },
    print: { name: 'Print Preview', grid: '#9A9A9A',
      bg: R([[0, '#707070'], [0.18, '#8E8E8E'], [0.36, '#AAAAAA'], [0.54, '#C4C4C4'], [0.72, '#DADADA'], [0.87, '#EDEDED'], [1, '#FFFFFF']]),
      fg: R([[0, '#000000'], [0.2, '#141414'], [0.4, '#2B2B2B'], [0.6, '#444444'], [0.8, '#5F5F5F'], [1, '#7D7D7D']]),
      single: R([[0, '#000000'], [0.15, '#222222'], [0.3, '#444444'], [0.45, '#686868'], [0.6, '#8E8E8E'], [0.75, '#B4B4B4'], [0.88, '#D8D8D8'], [1, '#FFFFFF']]),
      text: [[[0, 0, 0], [255, 255, 255]], [[255, 255, 255], [0, 0, 0]], [[0, 0, 0], [217, 217, 217]], [[64, 64, 64], [242, 242, 242]], [[255, 255, 255], [89, 89, 89]]],
      words: PRINTWORDS },
    night: { name: 'Night Shift', grid: '#06000C',
      bg: R([[0, '#0A0012'], [0.16, '#1E0636'], [0.34, '#3A0B5E'], [0.52, '#64127F'], [0.70, '#9C1C9F'], [0.85, '#D63DB9'], [1, '#FF94E4']]),
      fg: R([[0, '#001A1F'], [0.16, '#00404C'], [0.34, '#00707F'], [0.52, '#00A6B8'], [0.70, '#19D6E6'], [0.85, '#86F4FF'], [1, '#EBFFFF']]),
      text: [[[255, 61, 200], [10, 0, 18]], [[0, 20, 26], [25, 214, 230]], [[255, 255, 255], [100, 18, 127]], [[255, 242, 0], [10, 0, 18]],
        [[10, 0, 18], [255, 148, 228]], [[235, 255, 255], [0, 112, 127]]],
      words: NIGHTWORDS },
  };
  const SHEET_KEYS = Object.keys(SHEETS);
  for (const s of Object.values(SHEETS)) {
    s.gridC = hex(s.grid);
    if (!s.single) s.single = s.fg ? [...s.bg.map(p => ({ at: p.at * 0.56, c: p.c })), ...s.fg.filter(p => p.at >= 0.5).map(p => ({ at: 0.56 + (p.at - 0.5) / 0.5 * 0.44, c: p.c }))] : s.bg;
  }
  const MAXS = 12;
  const pack = st => {
    const c = new Float32Array(MAXS * 3), s = new Float32Array(MAXS);
    for (let i = 0; i < MAXS; i++) { const p = st[Math.min(i, st.length - 1)]; c.set(p.c, i * 3); s[i] = p.at; }
    return { c, s, n: Math.min(st.length, MAXS) };
  };
  for (const s of Object.values(SHEETS)) { s.pBg = pack(s.bg); s.pFg = pack(s.fg || s.bg); s.pSingle = pack(s.single); }

  // ---------- module state shared by every window (act effects live here: acts get no window) ----------
  const FX = {
    seed: 0, recalcT: -9, burst: [], errs: [], errT: -9, frozen: false, selT: -9, autoT: -9, autoS: 1,
    fill: null, wipe: null, sheet: null, drift: 0, lastBeat: null, loopT: -9,
    zoomT: -9, zoomS: 1, sortT: -9, sortK: 0, sortS: 1, shuf: false, shufK: 0, cfT: -9, cfS: 1, bars: false, chart: null, tabsT: -9, tabsD: 0, scroll: null,
  };
  const V = { el: null, url: null, drawT: 0, lastTime: -1, playTry: 0, failed: false, w: 1620, h: 960 };
  const LV = { floor: 0.05, ceil: 0.9, n: 0, cv: null, g: null }; // running levels of a non-dancer source
  const F = { t: null, spec: new Float32Array(32), src: null, srcW: 540, srcH: 960, tiles: 3, hasFrame: false, M: {} };

  // ---------- WebGL2 ----------
  const VS = `#version 300 es
void main() { vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;
  const FS = `#version 300 es
precision highp float;
precision highp int;
#define MAXS ${MAXS}
uniform sampler2D uSrc;
uniform highp sampler2D uLut;      // per sheet pixel column: x0, x1 (px), column index
uniform vec2 uRes;                 // sheet size, px
uniform float uRowH, uRows, uCols, uAvgW;
uniform float uTiles, uSep, uInset;
uniform vec2 uDisp, uOff;          // footage placement in sheet px (one tile)
uniform float uLayout, uFlipX;     // 0 cover, 1 repeat, 2 mirror pairs
uniform vec3 uBgC[MAXS]; uniform float uBgS[MAXS]; uniform float uBgN;
uniform vec3 uFgC[MAXS]; uniform float uFgS[MAXS]; uniform float uFgN;
uniform vec3 uOBgC[MAXS]; uniform float uOBgS[MAXS]; uniform float uOBgN;
uniform vec3 uOFgC[MAXS]; uniform float uOFgS[MAXS]; uniform float uOFgN;
uniform float uWipe;               // rows already repainted with the new sheet
uniform vec3 uBgL, uFgL;           // luminance floor, ceil, gamma
uniform float uContrast, uPost, uPaint, uSat;
uniform vec3 uGridC; uniform float uGridA;
uniform float uFlash, uFlashFg, uSix, uSeed, uSparkle, uHigh, uBand, uBass;
uniform float uFgScale, uThresh;
uniform float uInvert, uTint;
uniform vec4 uFill;                // source row, rows (start, end] copy it, on
uniform float uAuto; uniform float uSpec[32];
uniform vec2 uShuf;                // column shuffle: on, seed
uniform vec4 uSort;                // sort: seed, beats since press, max row shift, on
uniform float uCF, uBars;          // colour-scale and data-bar conditional formats
out vec4 outC;
vec2 gSo = vec2(0.0);              // this pixel's column's footage offset (shuffle / sort)
float gWrap = 0.0;                 // wrap the footage vertically while sorted columns are shifted past its ends

float hash21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }

#define RAMP(T, C, S, N, OUT) { OUT = C[0]; for (int i = 1; i < MAXS; i++) { if (float(i) >= N) break; float sp_ = max(S[i] - S[i - 1], 1e-5); OUT = mix(OUT, C[i], clamp((T - S[i - 1]) / sp_, 0.0, 1.0)); } }

vec2 mapUV(vec2 p) {
  vec2 q = (p + gSo - uOff) / uDisp;
  if (gWrap > 0.5) q.y = fract(q.y);
  if (uLayout > 0.5) {
    float i = floor(q.x);
    q.x = fract(q.x);
    if (uLayout > 1.5 && mod(i, 2.0) > 0.5) q.x = 1.0 - q.x;
  }
  if (uFlipX > 0.5) q.x = 1.0 - q.x;
  return q;
}
// One tile of the source atlas (0 composite, 1 plate, 2 matte), inset a pixel so bilinear taps never reach the neighbour tile.
vec3 tap(float tile, vec2 q) {
  q = clamp(q, vec2(uInset, 0.001), vec2(1.0 - uInset, 0.999));
  return texture(uSrc, vec2((q.x + tile) / uTiles, q.y)).rgb;
}
vec3 box(float tile, vec2 x, vec2 y) {
  vec3 a = vec3(0.0);
  for (int i = 0; i < 3; i++) for (int j = 0; j < 3; j++)
    a += tap(tile, mapUV(vec2(mix(x.x, x.y, (float(i) + 0.5) / 3.0), mix(y.x, y.y, (float(j) + 0.5) / 3.0))));
  return a / 9.0;
}
// Fine (figure) cells are small; 2x2 bilinear taps already cover them.
vec3 box2(float tile, vec2 x, vec2 y) {
  vec3 a = vec3(0.0);
  for (int i = 0; i < 2; i++) for (int j = 0; j < 2; j++)
    a += tap(tile, mapUV(vec2(mix(x.x, x.y, 0.25 + 0.5 * float(i)), mix(y.x, y.y, 0.25 + 0.5 * float(j)))));
  return a * 0.25;
}
// Matte coverage; zero outside the footage vertically so the clamp never smears her feet down the sheet.
float matte(vec2 x, vec2 y) {
  float a = 0.0;
  // 2x2 taps (each bilinear, so 16 texels): a cell is a few source pixels across, and this test runs for every pixel.
  for (int i = 0; i < 2; i++) for (int j = 0; j < 2; j++) {
    vec2 q = mapUV(vec2(mix(x.x, x.y, 0.25 + 0.5 * float(i)), mix(y.x, y.y, 0.25 + 0.5 * float(j))));
    a += (q.y < 0.0 || q.y > 1.0) ? 0.0 : tap(2.0, q).r;
  }
  return a * 0.25;
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  vec2 ip = floor(p);
  vec4 lut = texelFetch(uLut, ivec2(int(ip.x), 0), 0);
  float ci = lut.b;
  float row = floor(ip.y / uRowH);
  vec2 bx = vec2(lut.r, lut.g);
  vec2 by = vec2(row * uRowH, row * uRowH + uRowH);
  vec2 cid = vec2(ci, row);
  // Shuffle: about half the columns show footage a few columns away, re-dealt every 16th.
  if (uShuf.x > 0.5 && hash21(vec2(ci, floor(uSix) + uShuf.y)) < 0.55)
    gSo.x = floor((hash21(vec2(ci * 1.3, floor(uSix) * 2.1 + uShuf.y)) - 0.5) * 12.0 + 0.5) * uAvgW;
  // Sort: every column slides by whole rows, then they settle left to right in six groups, one per 16th.
  if (uSort.w > 0.5 && uSort.y * 4.0 < floor(ci / max(uCols, 1.0) * 6.0) + 1.0) {
    gSo.y = floor((hash21(vec2(ci, uSort.x)) - 0.5) * 2.0 * uSort.z + 0.5) * uRowH; gWrap = 1.0;
  }
  // Fill Down: rows in (start, end] show the source row's footage.
  bool filled = uFill.w > 0.5 && row > uFill.y && row <= uFill.z;
  float dy = filled ? (uFill.x - row) * uRowH : 0.0;
  vec2 sy = by + dy;
  bool fg = false;
  vec3 src;
  if (uSep > 0.5) {
    vec2 f = vec2(uAvgW, uRowH) / uFgScale;
    vec2 pp = ip + vec2(0.0, dy);
    vec2 fi = floor(pp / f);                         // pixel ip is in fine cell fi iff ceil(fi*f) <= ip < ceil((fi+1)*f)
    vec2 s0 = ceil(fi * f), s1 = ceil((fi + 1.0) * f);
    if (matte(vec2(s0.x, s1.x), vec2(s0.y, s1.y)) > uThresh) {
      fg = true;
      bx = vec2(s0.x, s1.x);
      by = vec2(s0.y, s1.y) - dy;
      cid = fi + 137.0;
      src = box2(0.0, bx, vec2(s0.y, s1.y));
    } else src = box(1.0, bx, sy);
  } else src = box(0.0, bx, sy);

  float lum = dot(src, vec3(0.299, 0.587, 0.114));
  vec3 col = mix(vec3(lum), src, uSat);
  col = clamp((col - 0.5) * uContrast + 0.5, 0.0, 1.0);
  col = floor(col * uPost + 0.5) / uPost;
  vec3 L = fg ? uFgL : uBgL;
  float pl = pow(clamp((lum - L.x) / max(L.y - L.x, 1e-4), 0.0, 1.0), L.z);
  pl = clamp((pl - 0.5) * uContrast + 0.5, 0.0, 1.0);
  pl = floor(pl * uPost + 0.5) / uPost;
  bool fresh = row < uWipe;
  vec3 painted;
  if (fg) { if (fresh) RAMP(pl, uFgC, uFgS, uFgN, painted) else RAMP(pl, uOFgC, uOFgS, uOFgN, painted) }
  else    { if (fresh) RAMP(pl, uBgC, uBgS, uBgN, painted) else RAMP(pl, uOBgC, uOBgS, uOBgN, painted) }
  col = mix(col, painted, uPaint);

  // Highs lift the brightest cells; sparkle pops single bright cells to white on the 16ths.
  col += vec3(smoothstep(0.62, 1.0, lum) * uHigh * 0.22);
  if (pl > 0.45 && hash21(cid + vec2(floor(uSix) * 1.37 + 9.1, uSeed)) < uSparkle * 0.09) col = mix(col, vec3(1.0), 0.85);
  // Per-column banding keeps flat dark areas reading as columns.
  col += (hash21(vec2(ci, 3.7)) - 0.5) * 0.13 * (1.0 + uBass * 0.9) * uBand * (1.0 - smoothstep(0.32, 0.72, lum));

  // AutoSum: every column becomes a spectrum bar.
  if (uAuto > 0.001) {
    float b = uSpec[int(clamp(floor(ci / max(uCols, 1.0) * 32.0), 0.0, 31.0))];
    float lv = (uRows - row - 0.5) / uRows;
    vec3 bar;
    if (lv < b) { float t = 0.55 + 0.45 * lv; if (uSep > 0.5) RAMP(t, uFgC, uFgS, uFgN, bar) else RAMP(t, uBgC, uBgS, uBgN, bar) }
    else { RAMP(0.06 + 0.05 * hash21(cid), uBgC, uBgS, uBgN, bar) }
    col = mix(col, bar, uAuto * (fg ? 0.75 : 1.0));
  }

  // Conditional formatting: a red-yellow-green colour scale on the cell's level.
  if (uCF > 0.001) {
    vec3 cs = pl < 0.5 ? mix(vec3(0.973, 0.412, 0.42), vec3(1.0, 0.922, 0.518), pl * 2.0) : mix(vec3(1.0, 0.922, 0.518), vec3(0.388, 0.745, 0.482), pl * 2.0 - 1.0);
    col = mix(col, cs, uCF);
  }
  // Data bars: each cell a white cell with a gradient bar as long as its level (room blue, figure orange), pumped by the bass.
  if (uBars > 0.5) {
    float fx = (ip.x - bx.x) / max(bx.y - bx.x, 1.0), len = clamp(pl * (0.75 + uBass * 0.45), 0.05, 1.0);
    bool edge = ip.y - by.x < 1.5 || by.y - ip.y < 1.5;
    vec3 bc = fg ? vec3(1.0, 0.714, 0.157) : vec3(0.388, 0.557, 0.776);
    col = (fx < len && !edge) ? mix(bc, vec3(1.0), fx / len * 0.75) : vec3(1.0);
  }

  // Static: each cell holds its state for its own number of 16ths from its own phase, so the field shimmers on the grid without pulsing.
  float hold = hash21(cid + 11.37) < 0.3 ? 1.0 + floor(hash21(cid + 27.91) * 2.0) : 6.0 + floor(hash21(cid + 71.53) * 42.0);
  float ph = floor(hash21(cid + 53.19) * hold);
  float slot = floor((uSix + ph) / hold);
  float r = hash21(cid + vec2(slot * 7.13 + 1.7 + uSeed, slot * 3.71));
  float fl = fg ? uFlash * uFlashFg : uFlash;
  if (r < fl) col = vec3(0.96); else if (r < fl * 1.7) col = vec3(0.04);

  col = mix(col, 1.0 - col, uInvert);
  if (filled || (uFill.w > 0.5 && row == uFill.x)) col = mix(col, vec3(0.70, 0.78, 0.93) * (0.55 + 0.5 * col), 0.35);
  col = mix(col, vec3(0.70, 0.78, 0.93) * (0.55 + 0.5 * col), uTint * 0.5);
  if (uWipe > 0.0 && uWipe < uRows + 1.0 && abs(row - floor(uWipe)) < 0.5) col = mix(col, vec3(1.0), 0.55);

  // Gridlines: the left/top pixel of every cell, so they stay 1px at any size.
  if (ip.x - bx.x < 0.5 || ip.y - by.x < 0.5) col = mix(col, uGridC, uGridA);
  outC = vec4(col, 1.0);
}`;

  const G = { cv: null, gl: null, prog: null, loc: {}, vao: null, srcTex: null, luts: new Map(), ok: false, failed: false, lost: false, upKey: null };
  function glInit() {
    if (G.ok || G.failed || G.lost) return G.ok;
    try {
      if (!G.cv) {
        G.cv = document.createElement('canvas'); G.cv.width = 640; G.cv.height = 400;
        G.cv.addEventListener('webglcontextlost', e => { e.preventDefault(); G.lost = true; G.ok = false; G.luts.clear(); G.upKey = null; console.warn('[excel] WebGL context lost'); });
        G.cv.addEventListener('webglcontextrestored', () => { G.lost = false; G.prog = null; G.gl = null; console.warn('[excel] WebGL context restored'); });
      }
      const gl = G.gl || G.cv.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: false, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
      if (!gl) { G.failed = true; console.warn('[excel] no WebGL2, using the 2D fallback'); return false; }
      G.gl = gl;
      const sh = (type, src) => {
        const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error('shader: ' + gl.getShaderInfoLog(s));
        return s;
      };
      const pr = gl.createProgram();
      gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pr);
      if (!gl.getProgramParameter(pr, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error('link: ' + gl.getProgramInfoLog(pr));
      G.prog = pr; G.loc = {};
      const n = gl.getProgramParameter(pr, gl.ACTIVE_UNIFORMS);
      for (let i = 0; i < n; i++) { const u = gl.getActiveUniform(pr, i), k = u.name.replace(/\[0\]$/, ''); G.loc[k] = gl.getUniformLocation(pr, u.name); }
      G.vao = gl.createVertexArray();
      G.srcTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, G.srcTex);
      for (const [p, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, p, v);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
      G.luts.clear(); G.upKey = null;
      G.ok = true;
    } catch (e) { console.error('[excel]', e.message || e); G.failed = true; G.ok = false; }
    return G.ok;
  }
  function lutTex(sw, edges, key) {
    const gl = G.gl; let t = G.luts.get(key);
    if (t) return t;
    if (G.luts.size > 10) { const [k0, t0] = G.luts.entries().next().value; gl.deleteTexture(t0); G.luts.delete(k0); }
    const d = new Float32Array(sw * 4);
    for (let c = 0, x = 0; x < sw; x++) {
      while (c < edges.length - 2 && x >= edges[c + 1]) c++;
      d[x * 4] = edges[c]; d[x * 4 + 1] = edges[c + 1]; d[x * 4 + 2] = c; d[x * 4 + 3] = 1;
    }
    t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, sw, 1, 0, gl.RGBA, gl.FLOAT, d);
    G.luts.set(key, t);
    return t;
  }

  // ---------- video ----------
  function ensureVideo() {
    if (V.el) return;
    const v = V.el = document.createElement('video');
    v.muted = true; v.loop = true; v.playsInline = true; v.autoplay = true; v.preload = 'auto';
    v.setAttribute('muted', ''); v.setAttribute('playsinline', '');
    v.addEventListener('error', () => { if (V.url && v.src !== V.url) { v.src = V.url; } else V.failed = true; });
    const go = src => { v.src = src; v.play().catch(() => {}); };
    // A blob URL seeks (and so loops) even from a server without range requests; fall back to the plain URL.
    V.url = new URL(VIDEO_URL, document.baseURI).href;
    if (location.protocol.startsWith('http') && window.fetch) fetch(VIDEO_URL).then(r => (r.ok ? r.blob() : Promise.reject())).then(b => go(URL.createObjectURL(b))).catch(() => go(V.url));
    else go(V.url);
  }
  const vidReady = el => el && el.readyState >= 2 && el.videoWidth > 0;

  // ---------- params / acts / mods ----------
  const pct = v => Math.round(v * 100) + '%';
  const def = SH.register({
    key: 'excel', name: 'Excel Dancer', title: 'dancer.xls - Microsoft Excel', icon: 'icon-document', hires: true,
    desc: 'A dancer (or any video) quantised into spreadsheet cells',
    params: {
      layout: { label: 'Layout', options: { mirror: 'Mirror pairs', repeat: 'Repeat', cover: 'Single (crop)' }, def: 'mirror', menu: 'View' },
      zoom: { label: 'Zoom', min: 0.6, max: 3, step: 0.01, def: 1.25, fmt: v => '×' + (+v).toFixed(2), menu: 'View' },
      pan: { label: 'Pan (vertical)', min: -1, max: 1, step: 0.01, def: 0, fmt: v => (v < -0.02 ? 'up ' : v > 0.02 ? 'down ' : '') + Math.round(Math.abs(v) * 100) + '%', menu: 'View' },
      drift: { label: 'Drift', min: -1, max: 1, step: 0.01, def: 0, fmt: v => (Math.abs(v) < 0.01 ? 'still' : (v < 0 ? '← ' : '→ ') + pct(Math.abs(v))), menu: 'View' },
      chrome: { label: 'Excel chrome', bool: true, def: true, menu: 'View' },
      contrast: { label: 'Contrast', min: 0.6, max: 2.4, step: 0.02, def: 1.22, fmt: v => (+v).toFixed(2), menu: 'Format' },
      post: { label: 'Posterise steps', min: 2, max: 24, step: 1, def: 11, fmt: v => String(Math.round(v)), menu: 'Format' },
      paint: { label: 'Palette', min: 0, max: 1, step: 0.01, def: 1, fmt: v => (v < 0.01 ? 'source colours' : pct(v)), menu: 'Format' },
      static: { label: 'Static', min: 0, max: 0.25, step: 0.005, def: 0.035, fmt: pct, menu: 'Format' },
      text: { label: 'Text cells', min: 0, max: 1, step: 0.01, def: 0.5, fmt: pct, menu: 'Format' },
      grid: { label: 'Gridlines', min: 0, max: 1, step: 0.01, def: 0.9, fmt: pct, menu: 'Format' },
      source: { label: 'Source', options: () => { const o = { dancer: 'Dancer' }; try { for (const s of SH.env.sources() || []) if (s && s.key && s.key !== 'dancer') o[s.key] = s.name; } catch {} return o; }, def: 'dancer', menu: 'Data' },
      sep: { label: 'Separate figure', bool: true, def: true, menu: 'Data' },
      fsub: { label: 'Figure detail', min: 1, max: 3, step: 0.1, def: 1.8, fmt: v => '×' + (+v).toFixed(1), menu: 'Data' },
      cols: { label: 'Columns', min: 8, max: 72, step: 1, def: 34, fmt: v => String(Math.round(v)), menu: 'Data' },
      speed: { label: 'Playback speed', min: 0.25, max: 2, step: 0.05, def: 1, fmt: v => '×' + (+v).toFixed(2), menu: 'Data' },
      sheet: { label: 'Sheet', options: Object.fromEntries(SHEET_KEYS.map(k => [k, SHEETS[k].name])), def: 'bliss', menu: 'Sheet' },
    },
    acts: {
      recalc: { label: 'Recalculate', short: 'Recalc', key: 'F4', run(s) { recalc(s); } },
      ref: { label: '#REF! burst', short: '#REF!', run(s) { refBurst(s); } },
      next: { label: 'Next sheet', short: 'Next sheet', key: 'F3', run() { nextSheet(); } },
      selall: { label: 'Select All', short: 'Select All', run(s) { FX.selT = clock(); FX.selS = 0.4 + 0.6 * s; } },
      fill: { label: 'Fill Down', short: 'Fill Down', run(s) { FX.fill = { t0: clock(), v: 0.15 + Math.random() * 0.45, s }; } },
      autosum: { label: 'AutoSum', short: 'AutoSum', run(s) { FX.autoT = clock(); FX.autoS = 0.5 + 0.5 * s; FX.autoK = Math.random() * 1e6 | 0; } },
      freeze: { label: 'Freeze Panes', short: 'Freeze', run() { FX.frozen = true; FX.freezeAt = [0.3 + Math.random() * 0.4, 0.3 + Math.random() * 0.4]; }, off() { FX.frozen = false; } },
      // Act effects live in FX only: def.P is the user's saved settings.
      zoom: { label: 'Zoom punch', short: 'Zoom 200%', run(s) { FX.zoomT = clock(); FX.zoomS = 0.4 + 0.6 * s; } },
      sort: { label: 'Sort A to Z', short: 'Sort A-Z', run(s) { FX.sortT = clock(); FX.sortK = Math.random() * 97; FX.sortS = 0.3 + 0.7 * s; } },
      shuf: { label: 'Shuffle columns (hold)', short: 'Shuffle', run() { FX.shuf = true; FX.shufK = Math.random() * 97; }, off() { FX.shuf = false; } },
      cf: { label: 'Conditional formatting: colour scale', short: 'Cond. Fmt', run(s) { FX.cfT = clock(); FX.cfS = 0.6 + 0.4 * s; } },
      bars: { label: 'Data bars (hold)', short: 'Data Bars', run() { FX.bars = true; }, off() { FX.bars = false; } },
      div0: { label: '#DIV/0! cascade', short: '#DIV/0!', run(s) { div0(s); } },
      chart: { label: 'Chart pop-up (hold)', short: 'Chart', run(s) { const r = Math.random; FX.chart = { t0: clock(), u: 0.1 + r() * 0.8, v: 0.1 + r() * 0.8, title: pick(r, CHART_TITLES), val: new Float32Array(16) }; }, off() { FX.chart = null; } },
      tabs: { label: 'Sheet tab flip', short: 'Tab Flip', run(s) { FX.tabsT = clock(); FX.tabsD = beatLen() * (1 + Math.round(s * 4) / 4); } },
      scroll: { label: 'Scroll right (hold)', short: 'Scroll ->', run(s) { FX.scroll = { t0: clock(), k: 1 + Math.round(2 * s) }; }, off() { FX.scroll = null; } },
    },
    pads: {
      A: ['recalc', 'ref', 'next', 'selall', 'fill', 'autosum', 'freeze', 'zoom'],
      B: ['sort', 'shuf', 'cf', 'bars', 'div0', 'chart', 'tabs', 'scroll'],
    },
    mods: {
      punch: ['Contrast punch', 'kick', 0.6],
      sparkle: ['Sparkle', 'hat', 0.7],
      static: ['Static burst', 'snare', 0.35],
      zoom: ['Zoom punch', 'kick', 0.15],
      band: ['Column banding', 'bass', 0.6],
    },
    init(st) { st.sig = ''; ensureVideo(); },
    draw(st, g, w, h, A, x) { try { drawWin(st, g, w, h, A, x); } catch (e) { if (!st.err) { st.err = 1; console.error('[excel]', e); } } },
    frame() {
      // Nothing has drawn us for a while (window closed or minimised): stop decoding.
      if (V.el && !V.el.paused && clock() - V.drawT > 1.5) V.el.pause();
    },
  });
  const P = def.P;
  def._dbg = { G, F, FX, V }; // console / test access

  function setP(k, v) { try { if (SH.host?.set) SH.host.set(def, k, v); else P[k] = v; } catch { P[k] = v; } }
  function nextSheet() { const i = SHEET_KEYS.indexOf(P.sheet); setP('sheet', SHEET_KEYS[(i + 1) % SHEET_KEYS.length]); }
  function recalc(s = 1) {
    const t = clock(), r = Math.random;
    FX.seed = (FX.seed + 1) % 997; FX.recalcT = t;
    const n = Math.round(6 + 14 * s);
    for (let i = 0; i < n; i++) FX.burst.push({ u: r(), v: r(), t0: t + r() * 0.12, life: (1.5 + r() * 2.5) * beatLen(), span: 2 + Math.floor(r() * 3), k: Math.floor(r() * 1e6) });
    if (FX.burst.length > 120) FX.burst.splice(0, FX.burst.length - 120);
  }
  function refBurst(s = 1) {
    const t = clock(), r = Math.random;
    FX.errT = t; FX.errS = Math.max(0.4, s);
    const n = Math.round(20 + 50 * s);
    for (let i = 0; i < n; i++) FX.errs.push({ u: r(), v: r(), t0: t + r() * 0.3 * (i / n), life: (0.9 + r() * 1.4) * beatLen() + 0.2, w: pick(r, ERRORS), bad: r() < 0.3, hash: r() < 0.12 });
    if (FX.errs.length > 220) FX.errs.splice(0, FX.errs.length - 220);
  }
  // #DIV/0! cascade: a few columns fill top to bottom on 64ths, each column dropping in on its own 16th.
  function div0(s = 1) {
    const t = clock(), r = Math.random, bl = beatLen(), nc = Math.round(3 + 6 * s);
    FX.errT = t; FX.errS = 0.5 + 0.5 * s;
    for (let c = 0; c < nc; c++) {
      const u = r(), t1 = t + Math.floor(r() * 4) * bl / 4;
      for (let i = 0; i < 24; i++) FX.errs.push({ u, v: i / 24, t0: t1 + i * bl / 16, life: bl * 1.2, w: '#DIV/0!', bad: true, hash: false });
    }
    if (FX.errs.length > 440) FX.errs.splice(0, FX.errs.length - 440);
  }
  const CHART_TITLES = ['Q4 KICK REPORT', '=SUM(BASS)', 'Sales by Band', 'Chart1', 'FY26 FORECAST', 'Bass vs. Treble', 'YOY GROWTH', 'Untitled Chart'];
  // Zoom punch steps back down Excel's zoom presets on the 16ths (cells and footage both).
  const zoomF = now => { const e = (now - FX.zoomT) / beatLen(); return e < 0 || e >= 1 ? 1 : 1 + FX.zoomS * [1, 0.5, 0.25, 0.1][Math.floor(e * 4)]; };
  // Tab flip: a different sheet each 16th for a beat or two, then back to the chosen one.
  const sheetKey = now => { const e = now - FX.tabsT; if (e < 0 || e >= FX.tabsD) return P.sheet; return SHEET_KEYS[(SHEET_KEYS.indexOf(P.sheet) + 1 + Math.floor(e / (beatLen() / 4))) % SHEET_KEYS.length]; };
  // Scroll: k columns further right every 16th while held.
  const scrollN = now => (FX.scroll ? (Math.floor((now - FX.scroll.t0) / (beatLen() / 4)) + 1) * FX.scroll.k : 0);
  SH.on('strike', s => refBurst(typeof s === 'number' ? clamp(s, 0.3, 1) : 1));

  // ---------- per-frame (once, shared by all windows) ----------
  function frameUpdate(A, x) {
    if (F.t === x.t) return;
    const dt = F.t == null ? 0 : clamp(x.t - F.t, 0, 0.1);
    F.t = x.t;
    const now = clock();
    for (const k in def.M) F.M[k] = def.M[k] || 0;
    // sheet change -> wipe the new palette in row by row
    if (FX.sheet == null) FX.sheet = P.sheet;
    if (P.sheet !== FX.sheet) { FX.wipe = { t0: now, from: FX.sheet in SHEETS ? FX.sheet : 'bliss' }; FX.sheet = P.sheet; }
    if (FX.wipe && now - FX.wipe.t0 > 0.45) FX.wipe = null;
    FX.drift += (P.drift || 0) * dt * 0.35;
    FX.drift -= Math.floor(FX.drift / 2) * 2;
    FX.burst = FX.burst.filter(b => now - b.t0 < b.life);
    FX.errs = FX.errs.filter(b => now - b.t0 < b.life);
    if (FX.fill && now - FX.fill.t0 > beatLen() * 2.6) FX.fill = null;
    if (now - FX.autoT < beatLen() * 3) {
      const b = A.logBands ? A.logBands(32) : null, B = A.bands || {}, six = [B.sub, B.bass, B.lowmid, B.mid, B.himid, B.high].map(v => v || 0);
      const kick = mulberry(FX.autoK || 1), e = (now - FX.autoT) / beatLen();
      for (let i = 0; i < 32; i++) {
        const imp = (0.45 + 0.55 * kick()) * Math.exp(-Math.max(0, e - 0.3) * 0.6) * (0.8 + 0.2 * Math.cos(e * 6 + i)); // each hit throws the bars up, so it lands even in silence
        const u = i / 31 * 5, j = Math.min(4, Math.floor(u)), band = six[j] + (six[j + 1] - six[j]) * (u - j);
        const v = Math.min(1, Math.max(imp, b ? b[i] * 1.15 : 0, band * (0.85 + 0.3 * Math.sin(i * 2.3 + now * 3) ** 2)));
        F.spec[i] += (v - F.spec[i]) * 0.5;
      }
    }
    if (FX.chart) { // columns follow the spectrum, with a beat-locked fallback so the chart dances in silence too
      const b = A.logBands ? A.logBands(16) : null, bp = A.beatPos || 0, r = mulberry(Math.floor(bp) * 31 + 7), dec = Math.exp(-(bp % 1) * 1.5);
      for (let i = 0; i < 16; i++) { const v = Math.max(b ? Math.sqrt(b[i]) : 0, (0.35 + 0.6 * r()) * dec); FX.chart.val[i] += (v - FX.chart.val[i]) * 0.35; }
    }
    pickSource();
    upload();
  }
  // Resolve the source element (falls back to the dancer when the chosen one is missing or has no frames yet).
  function pickSource() {
    let el = null, ext = false;
    if (P.source && P.source !== 'dancer') {
      try { const s = (SH.env.sources() || []).find(o => o && o.key === P.source); el = s?.el || null; } catch {}
      if (el) {
        if (el.tagName === 'VIDEO' ? !vidReady(el) : !(el.width > 0 && el.height > 0)) el = null;
        else ext = true;
      }
    }
    if (!ext) el = V.el;
    F.src = el; F.ext = ext;
    if (ext) { F.srcW = el.videoWidth || el.width; F.srcH = el.videoHeight || el.height; F.tiles = 1; }
    else { F.srcW = (V.el?.videoWidth || 1620) / 3; F.srcH = V.el?.videoHeight || 960; F.tiles = 3; }
    F.hasFrame = ext || vidReady(V.el);
    // speed + keep the dancer playing while someone draws it (and not while another source is on)
    if (V.el) {
      V.drawT = ext ? -9 : clock();
      if (Math.abs(V.el.playbackRate - P.speed) > 0.001) try { V.el.playbackRate = clamp(P.speed, 0.0625, 4); } catch {}
      if (V.el.paused && V.drawT - V.playTry > 1 && V.el.src) { V.playTry = V.drawT; V.el.play().catch(() => {}); }
      const ct = V.el.currentTime;
      if (ct < V.lastTime - 1) FX.loopT = clock(); // loop seam: hide it under a static shimmer
      V.lastTime = ct;
    }
  }
  function upload() {
    if (!F.hasFrame || FX.frozen) return;
    const el = F.src;
    if (F.ext) levels(el);
    if (!G.ok) return;
    const key = el.tagName === 'VIDEO' ? el.currentTime + '|' + el.videoWidth : null; // canvases change every frame
    if (key && key === G.upKey && G.upEl === el) return;
    const gl = G.gl;
    try {
      gl.bindTexture(gl.TEXTURE_2D, G.srcTex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, el);
      G.upKey = key; G.upEl = el;
    } catch (e) { /* a tainted or not-ready source: keep the last frame */ }
  }
  // Cheap running black/white point of an arbitrary source (a 32x18 read every 8th frame), so any footage spreads over the ramp.
  function levels(el) {
    if (LV.n++ % 8) return;
    try {
      if (!LV.cv) { LV.cv = document.createElement('canvas'); LV.cv.width = 32; LV.cv.height = 18; LV.g = LV.cv.getContext('2d', { willReadFrequently: true }); }
      LV.g.drawImage(el, 0, 0, 32, 18);
      const d = LV.g.getImageData(0, 0, 32, 18).data, hist = new Uint16Array(64);
      for (let i = 0; i < d.length; i += 4) hist[Math.min(63, (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) >> 2)]++;
      const N = d.length / 4; let acc = 0, lo = 0, hi = 63;
      for (let i = 0; i < 64; i++) { acc += hist[i]; if (acc < N * 0.04) lo = i; if (acc < N * 0.97) hi = i + 1; }
      const f = lo / 64, c = Math.max(f + 0.15, hi / 64);
      LV.floor += (f - LV.floor) * 0.25; LV.ceil += (c - LV.ceil) * 0.25;
    } catch { /* tainted canvas: keep the defaults */ }
  }

  // ---------- per-window layout: chrome metrics + the column/row grid ----------
  const JIT = (() => { const r = mulberry(7), a = []; for (let i = 0; i < 256; i++) a.push(1 - 0.62 + r() * 0.62 * 2); return a; })();
  function layout(st, w, h) {
    const chrome = !!P.chrome, cols = Math.round(P.cols / zoomF(clock()));
    const sig = `${w}x${h}|${chrome}|${cols}`;
    if (st.sig === sig) return st.L;
    st.sig = sig;
    const k = clamp(Math.sqrt(w * h) / 560, 0.75, 1.5), r = n => Math.max(1, Math.round(n * k));
    let lvl = 0;
    if (chrome) lvl = h >= 330 && w >= 420 ? 3 : h >= 220 && w >= 300 ? 2 : h >= 130 && w >= 200 ? 1 : 0;
    const L = { k, lvl, fb: lvl >= 2 ? r(23) : 0, hdr: lvl >= 1 ? r(17) : 0, tabs: lvl >= 2 ? r(18) : 0, status: lvl >= 3 ? r(19) : 0, vs: lvl >= 3 ? r(16) : 0, font: Math.max(9, Math.round(11 * k)) };
    // provisional row header width, fixed after we know how many rows there are
    // "Columns" is the count across a 600px sheet; bigger sheets get more (sub-linearly), so cells grow a little with the window.
    const colsAt = sw => Math.max(4, Math.round(cols * Math.sqrt(Math.max(60, sw) / 600)));
    const avgW0 = Math.max(6, (w - (lvl ? 26 * k : 0)) / colsAt(w));
    const rowH = Math.max(5, Math.round(avgW0 / 1.12));
    const rowsGuess = Math.ceil(h / rowH);
    L.rh = lvl >= 1 ? Math.max(r(lvl >= 2 ? 26 : 20), Math.round(String(rowsGuess).length * L.font * 0.62 + 8 * k)) : 0;
    L.sx = L.rh; L.sy = L.fb + L.hdr;
    L.sw = Math.max(8, w - L.sx - L.vs); L.sh = Math.max(8, h - L.sy - L.tabs - L.status);
    // columns: jittered integer widths from a fixed seed, cut off at the right edge like a real sheet
    const base = L.sw / colsAt(L.sw), edges = [0];
    for (let i = 0; edges[edges.length - 1] < L.sw && i < 255; i++) edges.push(edges[edges.length - 1] + Math.max(4, Math.round(base * JIT[i])));
    edges[edges.length - 1] = Math.min(edges[edges.length - 1], L.sw);
    if (edges.length > 2 && edges[edges.length - 1] - edges[edges.length - 2] < 3) { edges.pop(); edges[edges.length - 1] = L.sw; }
    L.edges = edges; L.ncols = edges.length - 1; L.avgW = base;
    L.rowH = Math.max(5, Math.round(base / 1.12)); L.nrows = Math.ceil(L.sh / L.rowH);
    L.lutKey = `${L.sw}|${edges.join(',')}`;
    L.fontCell = clamp(Math.round(L.rowH * 0.7), 7, 15);
    st.L = L;
    return L;
  }

  // ---------- one window ----------
  function drawWin(st, g, w, h, A, x) {
    if (!V.el) ensureVideo();
    frameUpdate(A, x);
    const L = layout(st, w, h);
    const now = clock(), bl = beatLen(), bp = A.beatPos || 0;
    const sheet = SHEETS[sheetKey(now)] || SHEETS.bliss;
    g.save();
    if (!F.hasFrame) placeholder(g, L, now);
    else {
      const ok = glInit() && !G.lost && renderGL(L, sheet, A, now, bl);
      if (ok) g.drawImage(G.cv, 0, G.cv.height - L.sh, L.sw, L.sh, L.sx, L.sy, L.sw, L.sh);
      else fallback2D(g, L, sheet);
    }
    g.beginPath(); g.rect(L.sx, L.sy, L.sw, L.sh); g.clip();
    const act = activeCell(L, bp, sheet);
    if (F.hasFrame) {
      textCells(g, L, sheet, bp, now);
      errorCells(g, L, now);
      selection(g, L, act, now, bl, A);
      drawChart(g, L, now);
    }
    if (FX.frozen) freezeLines(g, L);
    g.restore();
    if (L.lvl) chrome(g, L, w, h, act, sheet, A, now, bl);
  }

  function renderGL(L, sheet, A, now, bl) {
    const gl = G.gl, U = G.loc, M = F.M;
    if (gl.isContextLost()) return false;
    const need = (n, c) => Math.min(2048, Math.max(c, Math.ceil(n / 64) * 64));
    const cw = need(L.sw, G.cv.width), ch = need(L.sh, G.cv.height);
    if (cw !== G.cv.width || ch !== G.cv.height) { G.cv.width = cw; G.cv.height = ch; }
    if (L.sw > cw || L.sh > ch) return false;
    gl.viewport(0, 0, L.sw, L.sh);
    gl.useProgram(G.prog); gl.bindVertexArray(G.vao);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, G.srcTex); gl.uniform1i(U.uSrc, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, lutTex(L.sw, L.edges, L.lutKey)); gl.uniform1i(U.uLut, 1);
    const f1 = (k, v) => U[k] && gl.uniform1f(U[k], v);
    gl.uniform2f(U.uRes, L.sw, L.sh);
    f1('uRowH', L.rowH); f1('uRows', L.nrows); f1('uCols', L.ncols); f1('uAvgW', L.avgW);
    const sep = !F.ext && P.sep && !!sheet.fg;
    f1('uTiles', F.tiles); f1('uSep', sep ? 1 : 0); f1('uInset', F.tiles > 1 ? 1.5 / F.srcW : 0.5 / F.srcW);
    // footage placement
    const srcA = F.srcW / F.srcH, zoom = P.zoom * (1 + (M.zoom || 0) * 0.25) * zoomF(now);
    // cover is one big tile wrapped with mirroring, so Drift can scroll it without a seam
    const lay = P.layout === 'repeat' ? 1 : 2;
    let dh, dw, ox, oy;
    if (P.layout === 'cover') dh = Math.max(L.sh, L.sw / srcA) * zoom; else dh = L.sh * zoom;
    dw = dh * srcA; ox = L.sw / 2 - dw / 2 - FX.drift * dw - scrollN(now) * L.avgW;
    if (lay === 1) ox -= Math.floor(ox / dw) * dw; else ox -= Math.floor(ox / (2 * dw)) * 2 * dw;
    oy = (L.sh - dh) * (0.5 + 0.5 * P.pan);
    gl.uniform2f(U.uDisp, dw, dh); gl.uniform2f(U.uOff, ox, oy);
    f1('uLayout', lay); f1('uFlipX', 0);
    // ramps (old set is the sheet being wiped away)
    const old = FX.wipe ? SHEETS[FX.wipe.from] : sheet;
    const ramps = s => (sep ? [s.pBg, s.fg ? s.pFg : s.pBg] : [s.pSingle, s.pSingle]);
    const [nb, nf] = ramps(sheet), [obg, ofg] = ramps(old);
    const setR = (n, r) => { gl.uniform3fv(U['u' + n + 'C'], r.c); gl.uniform1fv(U['u' + n + 'S'], r.s); f1('u' + n + 'N', r.n); };
    setR('Bg', nb); setR('Fg', nf); setR('OBg', obg); setR('OFg', ofg);
    f1('uWipe', FX.wipe ? clamp((now - FX.wipe.t0) / 0.4) * (L.nrows + 1) : L.nrows + 2);
    // levels: dancer values from the original; other sources from the running estimate
    if (F.ext) gl.uniform3f(U.uBgL, LV.floor, LV.ceil, 0.8);
    else if (sep) gl.uniform3f(U.uBgL, 0.06, 1.0, 0.55);
    else gl.uniform3f(U.uBgL, 0.05, 0.85, 0.6);
    gl.uniform3f(U.uFgL, 0.12, 0.82, 0.9);
    const bass = A.bands?.bass || 0, high = A.bands?.high || 0;
    f1('uContrast', P.contrast + (M.punch || 0) * 0.7 + bass * 0.25);
    f1('uPost', Math.round(P.post)); f1('uPaint', P.paint); f1('uSat', sheet === SHEETS.merri ? 1.45 : 1.3);
    gl.uniform3fv(U.uGridC, sheet.gridC); f1('uGridA', P.grid);
    const errA = clamp(1 - (now - FX.errT) / (bl * 1.5)) * (FX.errS || 1), loopA = clamp(1 - (now - FX.loopT) / 0.35);
    f1('uFlash', P.static + (M.static || 0) * 0.08 + errA * 0.12 + loopA * 0.1);
    f1('uFlashFg', 0.4);
    f1('uSix', Math.floor((A.beatPos || 0) * 4) % 4096);
    f1('uSeed', FX.seed * 3.17);
    f1('uSparkle', M.sparkle || 0); f1('uHigh', high); f1('uBand', 0.4 + (M.band || 0)); f1('uBass', bass);
    f1('uFgScale', P.fsub); f1('uThresh', 0.5);
    const se = now - FX.selT;
    f1('uInvert', se < 0.11 ? 1 : 0);
    f1('uTint', se < bl * 1.2 ? (1 - se / (bl * 1.2)) * (FX.selS || 1) : 0);
    const fd = fillState(L, now, bl);
    gl.uniform4f(U.uFill, fd ? fd.src : 0, fd ? fd.a : 0, fd ? fd.b : 0, fd ? 1 : 0);
    f1('uAuto', autoAmt(now, bl));
    gl.uniform1fv(U.uSpec, F.spec);
    if (U.uShuf) gl.uniform2f(U.uShuf, FX.shuf ? 1 : 0, FX.shufK);
    const se2 = (now - FX.sortT) / bl;
    if (U.uSort) gl.uniform4f(U.uSort, FX.sortK, se2, Math.max(2, L.nrows * 0.5 * FX.sortS), se2 >= 0 && se2 < 1.5 ? 1 : 0);
    const ce = (now - FX.cfT) / bl;
    f1('uCF', ce >= 0 && ce < 2 ? (1 - Math.floor(ce * 4) / 8) * FX.cfS : 0); // steps down on the 16ths
    f1('uBars', FX.bars ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return true;
  }
  // Fill Down: the front runs from the source row to the bottom over a beat, holds, then a second front restores the rows.
  function fillState(L, now, bl) {
    const f = FX.fill; if (!f) return null;
    const e = (now - f.t0) / bl, src = Math.floor(f.v * L.nrows);
    const end = src + Math.ceil((L.nrows - src) * clamp(e / 0.9));
    const start = e < 1.6 ? src : src + Math.ceil((L.nrows - src) * clamp((e - 1.6) / 0.9));
    if (start >= L.nrows) return null;
    return { src, a: start, b: end };
  }
  const autoAmt = (now, bl) => { const e = (now - FX.autoT) / bl; return e < 0 ? 0 : (e < 0.15 ? e / 0.15 : e < 1.6 ? 1 : clamp(1 - (e - 1.6) / 0.6)) * FX.autoS; };

  // ---------- text cells (2D, on the window's own grid) ----------
  const wcache = new Map();
  function tw(g, font, s) { const k = font + '|' + s; let v = wcache.get(k); if (v == null) { g.font = font; v = g.measureText(s).width; if (wcache.size > 3000) wcache.clear(); wcache.set(k, v); } return v; }
  const REFS = r => { const c = colName(Math.floor(r() * 12)), n = 1 + Math.floor(r() * 40); const kind = r(); return kind < 0.3 ? `=SUM(${c}${n}:${colName(Math.floor(r() * 12) + 1)}${n + 1 + Math.floor(r() * 30)})` : kind < 0.55 ? `$${c}$${n}` : kind < 0.8 ? `=${c}${n}*${(r() * 9).toFixed(2)}` : `=${pick(r, ['MAX', 'MIN', 'AVERAGE', 'COUNT'])}(${c}:${c})`; };
  // Widen a cell towards what its text needs (bold caps ~0.7em a glyph) rather than shrinking the type to nothing.
  const spanFor = (L, col, base, w) => {
    const need = w.length * L.fontCell * 0.7 + 6; let s = Math.min(base, L.ncols - col);
    while (col + s < L.ncols && L.edges[col + s] - L.edges[col] < need && s < base + 5) s++;
    return Math.max(1, s);
  };
  const word = (r, sheet) => (r() < 0.18 ? REFS(r) : pick(r, sheet.words));
  function itemsForBeat(b, L, sheet) {
    const r = mulberry(b * 9781 + 12345), cells = L.ncols * L.nrows;
    const base = P.text * P.text * cells / 60, n = Math.floor(base * (0.5 + r()) + r());
    const out = [];
    for (let i = 0; i < n && i < 80; i++) {
      const col = Math.floor(r() * L.ncols), row = Math.floor(r() * L.nrows), w = word(r, sheet);
      out.push({ col, row, span: spanFor(L, col, 2 + Math.floor(r() * 3), w), w, style: Math.floor(r() * 64), life: 2 + Math.floor(r() * 5) });
    }
    return out;
  }
  function cellText(g, L, col, row, span, txt, fg, bg, alpha, right) {
    const x0 = L.sx + L.edges[Math.min(col, L.ncols)], x1 = L.sx + L.edges[Math.min(col + span, L.ncols)], y0 = L.sy + row * L.rowH;
    if (x1 - x0 < 3) return;
    g.globalAlpha = alpha;
    g.fillStyle = bg; g.fillRect(x0 + 1, y0 + 1, x1 - x0 - 1, L.rowH - 1);
    let fs = L.fontCell, font = `bold ${fs}px Arial, Helvetica, sans-serif`;
    const avail = x1 - x0 - 4, tw0 = tw(g, font, txt);
    if (tw0 > avail) { fs = Math.max(6, Math.floor(fs * avail / tw0)); font = `bold ${fs}px Arial, Helvetica, sans-serif`; }
    g.font = font; g.fillStyle = fg;
    if (right) { g.textAlign = 'right'; g.fillText(txt, x1 - 3, y0 + L.rowH * 0.55); g.textAlign = 'left'; }
    else g.fillText(txt, x0 + 3, y0 + L.rowH * 0.55);
  }
  function textCells(g, L, sheet, bp, now) {
    if (L.rowH < 6) return;
    g.textBaseline = 'middle'; g.textAlign = 'left';
    const beat = Math.floor(bp), frac = bp - beat;
    if (P.text > 0.001) for (let b = beat - 6; b <= beat; b++) {
      const age = beat - b;
      for (const it of itemsForBeat(b, L, sheet)) {
        if (age >= it.life) continue;
        const [fg, bg] = sheet.text[it.style % sheet.text.length];
        const fade = 1 - (age + frac) / it.life;
        cellText(g, L, it.col, it.row, it.span, it.w, css(fg), css(bg), Math.min(1, 0.6 + fade * 0.4 + (age === 0 ? (1 - frac) * 0.2 : 0)), /^[-+$(\d]/.test(it.w) && !/[A-Z]/.test(it.w.replace(/[KM]$/, '')));
      }
    }
    for (const b of FX.burst) {
      if (now < b.t0) continue;
      const r = mulberry(b.k), [fg, bg] = sheet.text[Math.floor(r() * sheet.text.length)];
      const e = (now - b.t0) / b.life;
      const col = Math.floor(b.u * L.ncols), wd = word(r, sheet);
      cellText(g, L, col, Math.floor(b.v * L.nrows), spanFor(L, col, b.span, wd), wd, css(fg), css(bg), clamp(1.4 - e));
    }
    g.globalAlpha = 1;
  }
  function errorCells(g, L, now) {
    if (!FX.errs.length || L.rowH < 5) return;
    g.textBaseline = 'middle';
    for (const e of FX.errs) {
      if (now < e.t0) continue;
      const col = Math.floor(e.u * L.ncols), row = Math.floor(e.v * L.nrows), a = clamp((1 - (now - e.t0) / e.life) * 2.5);
      const x0 = L.sx + L.edges[col], x1 = L.sx + L.edges[col + 1], y0 = L.sy + row * L.rowH;
      const txt = e.hash ? '#'.repeat(Math.max(2, Math.floor((x1 - x0 - 4) / (L.fontCell * 0.62)))) : e.w;
      cellText(g, L, col, row, e.hash ? 1 : spanFor(L, col, 1, txt), txt, e.bad ? '#9C0006' : '#000', e.bad ? '#FFC7CE' : '#FFF', a);
      if (!e.hash && L.rowH >= 9) { const s = Math.max(3, Math.round(L.rowH * 0.32)); g.fillStyle = '#008000'; g.beginPath(); g.moveTo(x0 + 1, y0 + 1); g.lineTo(x0 + 1 + s, y0 + 1); g.lineTo(x0 + 1, y0 + 1 + s); g.fill(); }
    }
    g.globalAlpha = 1;
  }

  // ---------- active cell / formula bar ----------
  // Pure function of the beat: even beats select the newest text cell, odd beats a cell showing a live formula.
  const LIVE = [
    ['=SUM(BASS:KICK)', A => ((A.bands.bass + A.env.kick) * 100).toFixed(1)],
    ['=ROUND(HIGH*100,0)', A => Math.round(A.bands.high * 100)],
    ['=AVERAGE(SUB,BASS,LOWMID)', A => ((A.bands.sub + A.bands.bass + A.bands.lowmid) / 3).toFixed(3)],
    ['=BPM()', A => (A.bpm || 120).toFixed(1)],
    ['=MOD(BEAT,4)+1', A => ((Math.floor(A.beatPos) % 4 + 4) % 4) + 1],
    ['=MAX(KICK,SNARE,HAT)', A => Math.max(A.env.kick, A.env.snare, A.env.hat).toFixed(2)],
    ['=LEVEL*100', A => (A.level * 100).toFixed(1)],
    ['=VLOOKUP(KICK,A:F,2,FALSE)', () => '#N/A'],
    ['=NOW()', () => new Date().toTimeString().slice(0, 8)],
    ['=SUMPRODUCT(MID,HIMID)', A => (A.bands.mid * A.bands.himid).toFixed(3)],
    ['=1/0', () => '#DIV/0!'],
    ['=COUNTIF(B:B,">0.5")', A => A.logBands ? Array.from(A.logBands(16)).filter(v => v > 0.5).length : 0],
  ];
  function activeCell(L, bp, sheet) {
    const beat = Math.floor(bp), r = mulberry(beat * 7919 + 3);
    if (beat % 2 === 0 && P.text > 0.001) {
      const it = itemsForBeat(beat, L, sheet)[0];
      if (it) return { col: it.col, row: it.row, span: Math.min(it.span, L.ncols - it.col), text: it.w };
    }
    const f = LIVE[Math.floor(r() * LIVE.length)], col = Math.floor(r() * Math.max(1, L.ncols - 2)), row = Math.floor(r() * L.nrows);
    // wide enough for its value (numbers are right-aligned like Excel's)
    const need = 9 * L.fontCell * 0.62 + 6;
    let span = 1; while (col + span < L.ncols && L.edges[col + span] - L.edges[col] < need && span < 5) span++;
    return { col, row, span, formula: f[0], val: f[1] };
  }
  function selection(g, L, act, now, bl, A) {
    const fd = fillState(L, now, bl);
    let c0 = act.col, c1 = act.col + act.span, r0 = act.row, r1 = act.row + 1;
    if (now - FX.selT < bl * 1.2) { c0 = 0; c1 = L.ncols; r0 = 0; r1 = L.nrows; }
    else if (fd) { c0 = 0; c1 = L.ncols; r0 = fd.src; r1 = Math.min(L.nrows, Math.max(fd.b, fd.src) + 1); }
    if (act.formula && c1 - c0 === act.span && r1 - r0 === 1) {
      let v = ''; try { v = String(act.val(A)); } catch { v = '#VALUE!'; }
      cellText(g, L, act.col, act.row, act.span, v, '#000', '#FFFFFF', 1, v[0] !== '#');
      g.globalAlpha = 1;
    }
    const x0 = L.sx + L.edges[c0], x1 = L.sx + L.edges[Math.min(c1, L.ncols)], y0 = L.sy + r0 * L.rowH, y1 = L.sy + r1 * L.rowH;
    const lw = Math.max(2, Math.round(2 * L.k));
    g.strokeStyle = '#000'; g.lineWidth = lw;
    g.strokeRect(x0 + lw / 2, y0 + lw / 2, x1 - x0 - lw / 2, y1 - y0 - lw / 2);
    const hs = Math.max(4, Math.round(5 * L.k));
    g.fillStyle = '#fff'; g.fillRect(x1 - hs / 2 - 1, y1 - hs / 2 - 1, hs + 2, hs + 2);
    g.fillStyle = '#000'; g.fillRect(x1 - hs / 2, y1 - hs / 2, hs, hs);
    // AutoSum marching ants round the bottom row
    if (autoAmt(now, bl) > 0.05) {
      g.save(); g.setLineDash([4, 3]); g.lineDashOffset = -now * 30; g.lineWidth = 1.5; g.strokeStyle = '#000';
      g.strokeRect(L.sx + 1, L.sy + 1, L.sw - 2, L.sh - 2); g.restore();
    }
  }
  // An Excel 2003 chart object: grey plot area, 9999FF / 993366 series, legend and selection handles; pops in with an overshoot.
  function drawChart(g, L, now) {
    const c = FX.chart; if (!c || L.sw < 80 || L.sh < 50) return;
    const cw = Math.round(clamp(L.sw * 0.46, 120, 560)), ch = Math.round(Math.min(cw * 0.62, L.sh - 8));
    const x = Math.round(L.sx + c.u * (L.sw - cw)), y = Math.round(L.sy + c.v * (L.sh - ch));
    const e = clamp((now - c.t0) / 0.16) - 1, sc = 1 + 2.70158 * e ** 3 + 1.70158 * e ** 2;
    g.save(); g.translate(x + cw / 2, y + ch / 2); g.scale(sc, sc); g.translate(-cw / 2, -ch / 2);
    g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(4, 4, cw, ch);
    g.fillStyle = '#fff'; g.fillRect(0, 0, cw, ch); g.strokeStyle = '#000'; g.lineWidth = 1; g.strokeRect(0.5, 0.5, cw - 1, ch - 1);
    const f = Math.max(7, Math.round(cw / 28)), lgW = Math.round(f * 6.4), px = Math.round(f * 2.4), py = Math.round(f * 2.6);
    const pw = cw - px - lgW - f, ph = ch - py - Math.round(f * 2), cols = ['#9999FF', '#993366'];
    g.textBaseline = 'middle'; g.textAlign = 'center'; g.fillStyle = '#000'; g.font = `bold ${Math.round(f * 1.2)}px Arial, sans-serif`;
    g.fillText(c.title, cw / 2, f * 1.3);
    g.fillStyle = '#C0C0C0'; g.fillRect(px, py, pw, ph);
    g.fillStyle = '#000'; g.font = `${f}px Arial, sans-serif`; g.textAlign = 'right';
    for (let i = 0; i <= 4; i++) { const yy = Math.round(py + ph - ph * i / 4); g.fillRect(px, yy, pw, 1); g.fillText(String(i * 25), px - 3, yy); }
    const n = 8, slot = pw / n, bw = Math.ceil(slot * 0.34);
    for (let i = 0; i < n; i++) for (let j = 0; j < 2; j++) {
      const bh = Math.round(ph * clamp(c.val[i * 2 + j])), bx = Math.round(px + slot * i + slot * 0.16 + j * bw);
      g.fillStyle = cols[j]; g.fillRect(bx, py + ph - bh, bw, bh); g.strokeRect(bx + 0.5, py + ph - bh + 0.5, bw - 1, bh);
    }
    g.strokeStyle = '#808080'; g.strokeRect(px + 0.5, py + 0.5, pw - 1, ph - 1);
    g.fillStyle = '#000'; g.textAlign = 'center';
    for (let i = 0; i < n; i++) g.fillText(String(i + 1), px + slot * (i + 0.5), py + ph + f * 0.9);
    const lx = px + pw + Math.round(f * 0.6), ly = Math.round(py + ph / 2 - f * 1.6);
    g.strokeStyle = '#000'; g.strokeRect(lx + 0.5, ly + 0.5, lgW - f * 0.2, f * 3.2); g.textAlign = 'left';
    for (let j = 0; j < 2; j++) {
      const sy = ly + f * (0.6 + j * 1.4);
      g.fillStyle = cols[j]; g.fillRect(lx + f * 0.4, sy, f * 0.8, f * 0.8); g.strokeRect(lx + f * 0.4 + 0.5, sy + 0.5, f * 0.8, f * 0.8);
      g.fillStyle = '#000'; g.fillText('Series' + (j + 1), lx + f * 1.5, sy + f * 0.45);
    }
    const hs = Math.max(4, Math.round(5 * L.k)); g.fillStyle = '#000';
    for (const [hx, hy] of [[0, 0], [0.5, 0], [1, 0], [0, 0.5], [1, 0.5], [0, 1], [0.5, 1], [1, 1]]) g.fillRect(Math.round(hx * cw - hs / 2), Math.round(hy * ch - hs / 2), hs, hs);
    g.restore();
  }
  function freezeLines(g, L) {
    const [u, v] = FX.freezeAt || [0.4, 0.4], c = Math.floor(u * L.ncols), r = Math.floor(v * L.nrows);
    const x = L.sx + L.edges[c], y = L.sy + r * L.rowH;
    g.fillStyle = '#000'; g.fillRect(L.sx, y - 1, L.sw, 2); g.fillRect(x - 1, L.sy, 2, L.sh);
  }

  // ---------- Excel 2003 chrome ----------
  const FACE = '#ECE9D8';
  function hdrGrad(g, y, h, hot) {
    const gr = g.createLinearGradient(0, y, 0, y + h);
    if (hot) { gr.addColorStop(0, '#FCE3A8'); gr.addColorStop(1, '#F2B755'); } else { gr.addColorStop(0, '#FBFAF6'); gr.addColorStop(1, '#E2DFD2'); }
    return gr;
  }
  function chrome(g, L, w, h, act, sheet, A, now, bl) {
    const k = L.k, f = L.font, selAll = now - FX.selT < bl * 1.2, fd = fillState(L, now, bl);
    g.textBaseline = 'middle';
    // formula bar
    if (L.fb) {
      g.fillStyle = FACE; g.fillRect(0, 0, w, L.fb);
      g.fillStyle = '#fff'; g.fillRect(0, L.fb - 1, w, 1);
      const pad = Math.round(3 * k), bh = L.fb - pad * 2, nbw = Math.round(72 * k);
      g.fillStyle = '#fff'; g.fillRect(pad, pad, nbw, bh);
      g.strokeStyle = '#7F9DB9'; g.lineWidth = 1; g.strokeRect(pad + 0.5, pad + 0.5, nbw - 1, bh - 1);
      // dropdown button
      const db = Math.round(bh * 0.8);
      const dg = g.createLinearGradient(0, pad, 0, pad + bh); dg.addColorStop(0, '#E3ECFE'); dg.addColorStop(1, '#B3CBF6');
      g.fillStyle = dg; g.fillRect(pad + nbw - db - 1, pad + 1, db, bh - 2);
      g.fillStyle = '#4D6185'; const ax = pad + nbw - db / 2 - 1, ay = pad + bh / 2;
      g.beginPath(); g.moveTo(ax - 3 * k, ay - 1.5 * k); g.lineTo(ax + 3 * k, ay - 1.5 * k); g.lineTo(ax, ay + 2 * k); g.fill();
      const ref = selAll ? `${L.nrows}R x ${L.ncols}C` : fd ? `${colName(0)}${fd.src + 1}` : `${colName(act.col)}${act.row + 1}`;
      g.fillStyle = '#000'; g.font = `${f}px Arial, sans-serif`; g.textAlign = 'left';
      g.fillText(ref, pad + 4 * k, pad + bh / 2 + 0.5);
      // fx
      let x = pad + nbw + Math.round(6 * k);
      g.fillStyle = '#A0A0A0'; g.fillRect(x, pad + 2, 1, bh - 4); x += Math.round(6 * k);
      g.fillStyle = '#000'; g.font = `italic bold ${Math.round(f * 1.05)}px "Times New Roman", serif`;
      g.fillText('fx', x, pad + bh / 2 + 0.5); x += Math.round(20 * k);
      g.fillStyle = '#fff'; g.fillRect(x, pad, w - x - pad, bh);
      g.strokeStyle = '#7F9DB9'; g.strokeRect(x + 0.5, pad + 0.5, w - x - pad - 1, bh - 1);
      let txt = act.formula || act.text || '';
      if (selAll) txt = ''; else if (fd) txt = '=' + colName(0) + (fd.src + 1);
      g.fillStyle = '#000'; g.font = `${f}px Arial, sans-serif`;
      g.save(); g.beginPath(); g.rect(x + 2, pad, w - x - pad - 4, bh); g.clip();
      g.fillText(txt, x + 4 * k, pad + bh / 2 + 0.5);
      if (now % 1 < 0.5 && !selAll) { const cx = x + 4 * k + tw(g, `${f}px Arial, sans-serif`, txt) + 1; g.fillRect(cx, pad + 3, 1, bh - 6); }
      g.restore();
    }
    // headers
    if (L.hdr) {
      const y = L.fb, hh = L.hdr;
      g.fillStyle = hdrGrad(g, y, hh, false); g.fillRect(0, y, w, hh);
      g.fillStyle = hdrGrad(g, y, hh, false); g.fillRect(0, L.sy, L.rh, L.sh);
      // highlighted ranges
      const c0 = selAll || fd ? 0 : act.col, c1 = selAll || fd ? L.ncols : act.col + act.span;
      const r0 = selAll ? 0 : fd ? fd.src : act.row, r1 = selAll ? L.nrows : fd ? Math.min(L.nrows, fd.b + 1) : act.row + 1;
      g.fillStyle = hdrGrad(g, y, hh, true);
      g.fillRect(L.sx + L.edges[c0], y, L.edges[Math.min(c1, L.ncols)] - L.edges[c0], hh);
      const hg = g.createLinearGradient(0, 0, L.rh, 0); hg.addColorStop(0, '#FCE3A8'); hg.addColorStop(1, '#F2B755');
      g.fillStyle = hg; g.fillRect(0, L.sy + r0 * L.rowH, L.rh, (r1 - r0) * L.rowH);
      g.save(); g.beginPath(); g.rect(L.sx, y, L.sw, hh); g.clip();
      g.fillStyle = '#9D9A8C';
      for (let c = 0; c <= L.ncols; c++) g.fillRect(L.sx + L.edges[c] - 1, y + 2, 1, hh - 3);
      g.fillStyle = '#000'; g.textAlign = 'center'; g.font = `${f}px Arial, sans-serif`;
      for (let c = 0; c < L.ncols; c++) {
        const a = L.edges[c], b = L.edges[c + 1], nm = colName(c + scrollN(now));
        if (b - a >= f * 0.55 * nm.length) g.fillText(nm, L.sx + (a + b) / 2, y + hh / 2 + 0.5);
      }
      g.restore();
      g.save(); g.beginPath(); g.rect(0, L.sy, L.rh, L.sh); g.clip();
      g.fillStyle = '#9D9A8C';
      for (let r = 0; r <= L.nrows; r++) g.fillRect(2, L.sy + r * L.rowH - 1, L.rh - 3, 1);
      const rf = Math.min(f, Math.max(7, L.rowH - 2)), every = L.rowH >= 8 ? 1 : 5;
      g.fillStyle = '#000'; g.font = `${rf}px Arial, sans-serif`;
      for (let r = 0; r < L.nrows; r++) if ((r + 1) % every === 0 || every === 1) g.fillText(String(r + 1), L.rh / 2, L.sy + (r + 0.5) * L.rowH + 0.5);
      g.restore();
      g.fillStyle = '#9D9A8C'; g.fillRect(0, y + hh - 1, w, 1); g.fillRect(L.rh - 1, y, 1, h - y - L.tabs - L.status);
      // select-all corner with its little triangle
      g.fillStyle = selAll ? '#F2B755' : '#E6E3D7'; g.fillRect(0, y, L.rh - 1, hh - 1);
      g.fillStyle = '#B9B6A8'; const t = Math.round(hh * 0.55);
      g.beginPath(); g.moveTo(L.rh - 3, y + hh - 3); g.lineTo(L.rh - 3 - t, y + hh - 3); g.lineTo(L.rh - 3, y + hh - 3 - t); g.fill();
    }
    // vertical scrollbar
    if (L.vs) scrollbar(g, w - L.vs, L.sy, L.vs, L.sh, true, 0.08 + (A.bands?.bass || 0) * 0.05, k);
    // sheet tabs + horizontal scrollbar
    if (L.tabs) {
      const y = h - L.tabs - L.status, th = L.tabs;
      g.fillStyle = FACE; g.fillRect(0, y, w, th);
      g.fillStyle = '#9D9A8C'; g.fillRect(0, y, w, 1);
      // nav buttons
      const bw = Math.round(14 * k); let x = Math.round(3 * k);
      g.fillStyle = '#8E8B7E';
      for (let i = 0; i < 4; i++) {
        const cx = x + bw / 2, cy = y + th / 2, s = 3 * k, dir = i < 2 ? -1 : 1;
        g.beginPath(); g.moveTo(cx + dir * s, cy); g.lineTo(cx - dir * s, cy - s); g.lineTo(cx - dir * s, cy + s); g.fill();
        if (i === 0 || i === 3) g.fillRect(cx + dir * s + (dir < 0 ? -1.5 * k : 0), cy - s, 1.5 * k, 2 * s);
        x += bw;
      }
      x += Math.round(4 * k);
      const tabsEnd = Math.round(w * (L.lvl >= 3 ? 0.62 : 1)) - 4;
      g.save(); g.beginPath(); g.rect(x - 4, y, tabsEnd - x + 4, th); g.clip();
      const sl = Math.round(6 * k), tf = Math.max(9, Math.round(f * 0.95));
      const tabsArr = SHEET_KEYS.map(key => ({ key, name: SHEETS[key].name }));
      const xs = []; let xx = x;
      const sk = sheetKey(now);
      for (const t of tabsArr) { g.font = `${t.key === sk ? 'bold ' : ''}${tf}px Arial, sans-serif`; const tw0 = g.measureText(t.name).width + 16 * k; xs.push([xx, tw0]); xx += tw0 + sl * 0.2; }
      const drawTab = (i, active) => {
        const [tx, twid] = xs[i], t = tabsArr[i];
        g.beginPath(); g.moveTo(tx - sl / 2, y); g.lineTo(tx + sl / 2, y + th - 2); g.lineTo(tx + twid - sl / 2, y + th - 2); g.lineTo(tx + twid + sl / 2, y); g.closePath();
        g.fillStyle = active ? '#FFFFFF' : '#F4F2E8'; g.fill();
        g.strokeStyle = '#6F6C60'; g.lineWidth = 1; g.stroke();
        if (active) { g.fillStyle = '#FFFFFF'; g.fillRect(tx - sl / 2 + 1, y - 1, twid + sl - 2, 2); }
        g.fillStyle = '#000'; g.font = `${active ? 'bold ' : ''}${tf}px Arial, sans-serif`; g.textAlign = 'center';
        g.fillText(t.name, tx + twid / 2, y + th / 2);
      };
      const ai = Math.max(0, SHEET_KEYS.indexOf(sk));
      for (let i = tabsArr.length - 1; i >= 0; i--) if (i !== ai) drawTab(i, false);
      drawTab(ai, true);
      g.restore();
      if (L.lvl >= 3) scrollbar(g, tabsEnd + 4, y + 1, w - tabsEnd - 4 - L.vs, th - 1, false, 0.1, k);
    }
    // status bar
    if (L.status) {
      const y = h - L.status, sh = L.status;
      g.fillStyle = FACE; g.fillRect(0, y, w, sh);
      g.fillStyle = '#fff'; g.fillRect(0, y, w, 1);
      let msg = 'Ready';
      if (now - FX.recalcT < 0.7) msg = `Calculating (4 Processor(s)): ${Math.min(100, Math.round((now - FX.recalcT) / 0.5 * 100))}%`;
      else if (now - FX.errT < bl * 1.5) msg = 'Circular Reference: ' + colName(act.col) + (act.row + 1);
      else if (fd) msg = 'Drag outside selection to extend series or fill; drag inside to clear';
      else if (FX.frozen) msg = 'Freeze Panes';
      else if (autoAmt(now, bl) > 0.05) msg = 'Select destination and press ENTER or choose Paste';
      else if (FX.wipe) msg = 'Opening ' + sheet.name + '...';
      else if (zoomF(now) > 1) msg = `Zoom: ${Math.round(zoomF(now) * 100)}%`;
      else if (now - FX.sortT < bl * 1.5) msg = 'Sorting...';
      else if (FX.chart) msg = 'Chart Wizard - Step 1 of 4 - Chart Type';
      else if (FX.bars) msg = 'Conditional Formatting: Data Bars';
      else if (FX.shuf) msg = 'Cut cells: select destination and press ENTER';
      g.fillStyle = '#000'; g.font = `${f}px Tahoma, Arial, sans-serif`; g.textAlign = 'left';
      g.fillText(msg, Math.round(6 * k), y + sh / 2 + 0.5);
      // panels on the right: Sum=, NUM
      const lv = A.logBands ? A.logBands(8) : [], sum = Array.from(lv).reduce((a, b) => a + b, 0) * 100 + (A.env?.kick || 0) * 50;
      const panels = [[`Sum=${sum.toFixed(2)}`, 120], ['NUM', 44]];
      let x = w - 4;
      g.textAlign = 'left';
      for (const [t, pw0] of panels) {
        const pw = Math.round(pw0 * k); x -= pw;
        g.fillStyle = '#ACA899'; g.fillRect(x, y + 3, 1, sh - 5); g.fillStyle = '#fff'; g.fillRect(x + 1, y + 3, 1, sh - 5);
        g.fillStyle = '#000'; g.fillText(t, x + 6 * k, y + sh / 2 + 0.5);
        x -= 2;
      }
    }
  }
  function scrollbar(g, x, y, w, h, vert, pos, k) {
    g.fillStyle = '#F3F1EA'; g.fillRect(x, y, w, h);
    const b = vert ? w : h, arrow = (bx, by, dir) => {
      const gr = vert ? g.createLinearGradient(bx, 0, bx + b, 0) : g.createLinearGradient(0, by, 0, by + b);
      gr.addColorStop(0, '#E3ECFE'); gr.addColorStop(1, '#BBD0F8');
      g.fillStyle = gr; g.fillRect(bx + 1, by + 1, b - 2, b - 2);
      g.strokeStyle = '#B0C4EE'; g.strokeRect(bx + 1.5, by + 1.5, b - 3, b - 3);
      const cx = bx + b / 2, cy = by + b / 2, s = 2.5 * k; g.fillStyle = '#4D6185'; g.beginPath();
      if (vert) { g.moveTo(cx - s, cy + dir * s * 0.6); g.lineTo(cx + s, cy + dir * s * 0.6); g.lineTo(cx, cy - dir * s * 0.8); }
      else { g.moveTo(cx + dir * s * 0.6, cy - s); g.lineTo(cx + dir * s * 0.6, cy + s); g.lineTo(cx - dir * s * 0.8, cy); }
      g.fill();
    };
    if (vert) { arrow(x, y, 1); arrow(x, y + h - b, -1); } else { arrow(x, y, 1); arrow(x + w - b, y, -1); }
    const len = (vert ? h : w) - 2 * b, tl = Math.max(b, len * 0.3), tp = b + (len - tl) * clamp(pos);
    const gr = vert ? g.createLinearGradient(x, 0, x + w, 0) : g.createLinearGradient(0, y, 0, y + h);
    gr.addColorStop(0, '#CCDAFB'); gr.addColorStop(1, '#AFC6F4');
    g.fillStyle = gr;
    if (vert) g.fillRect(x + 1, y + tp, w - 2, tl); else g.fillRect(x + tp, y + 1, tl, h - 2);
    g.strokeStyle = '#98AEDC'; if (vert) g.strokeRect(x + 1.5, y + tp + 0.5, w - 3, tl - 1); else g.strokeRect(x + tp + 0.5, y + 1.5, tl - 1, h - 3);
  }

  // ---------- no frames yet: an empty workbook with an "opening" dialog ----------
  function emptySheet(g, L) {
    g.fillStyle = '#fff'; g.fillRect(L.sx, L.sy, L.sw, L.sh);
    g.fillStyle = '#D0D7E5';
    for (const e of L.edges) g.fillRect(L.sx + e, L.sy, 1, L.sh);
    for (let r = 0; r <= L.nrows; r++) g.fillRect(L.sx, L.sy + r * L.rowH, L.sw, 1);
  }
  function placeholder(g, L, now) {
    emptySheet(g, L);
    const k = L.k, bw = Math.min(L.sw - 16, Math.round(250 * k)), bh = Math.round(64 * k);
    if (bw < 80 || L.sh < bh + 8) return;
    const x = Math.round(L.sx + (L.sw - bw) / 2), y = Math.round(L.sy + (L.sh - bh) / 2);
    g.fillStyle = 'rgba(0,0,0,.18)'; g.fillRect(x + 3, y + 3, bw, bh);
    g.fillStyle = FACE; g.fillRect(x, y, bw, bh);
    g.strokeStyle = '#0831D9'; g.lineWidth = 1; g.strokeRect(x + 0.5, y + 0.5, bw - 1, bh - 1);
    g.fillStyle = '#000'; g.font = `${Math.round(11 * k)}px Tahoma, Arial, sans-serif`; g.textBaseline = 'middle'; g.textAlign = 'left';
    g.fillText(V.failed ? 'dancer.xls could not be opened.' : 'Opening dancer.xls...', x + 10 * k, y + 17 * k);
    const px = x + 10 * k, py = y + 32 * k, pw = bw - 20 * k, ph = Math.round(14 * k);
    g.fillStyle = '#fff'; g.fillRect(px, py, pw, ph); g.strokeStyle = '#7F9DB9'; g.strokeRect(px + 0.5, py + 0.5, pw - 1, ph - 1);
    if (!V.failed) {
      const blk = Math.round(8 * k), gap = 2, n = Math.floor((pw - 4) / (blk + gap)), off = Math.floor(now * 14) % (n + 6) - 3;
      g.fillStyle = '#2FB12F';
      for (let i = 0; i < 3; i++) { const j = off + i; if (j >= 0 && j < n) g.fillRect(px + 2 + j * (blk + gap), py + 2, blk, ph - 4); }
    }
  }

  // ---------- 2D fallback when WebGL2 is missing / lost: cells sampled on the CPU from a tiny downscale ----------
  const FB = { cv: null, g: null };
  function fallback2D(g, L, sheet) {
    try {
      if (!FB.cv) { FB.cv = document.createElement('canvas'); FB.g = FB.cv.getContext('2d', { willReadFrequently: true }); }
      const nc = L.ncols, nr = L.nrows;
      if (FB.cv.width !== nc || FB.cv.height !== nr) { FB.cv.width = nc; FB.cv.height = nr; }
      const el = F.src, tw0 = F.srcW, th0 = F.srcH, a = tw0 / th0, sa = L.sw / L.sh;
      let cw = tw0, ch = th0; if (a > sa) cw = th0 * sa; else ch = tw0 / sa;
      FB.g.drawImage(el, (tw0 - cw) / 2, (th0 - ch) / 2, cw, ch, 0, 0, nc, nr);
      const d = FB.g.getImageData(0, 0, nc, nr).data, ramp = sheet.single, lo = F.ext ? LV.floor : 0.05, hi = F.ext ? LV.ceil : 0.85;
      for (let r = 0; r < nr; r++) for (let c = 0; c < nc; c++) {
        const i = (r * nc + c) * 4, l = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) / 255;
        let t = clamp((l - lo) / (hi - lo)) ** 0.6; t = Math.round(t * P.post) / P.post;
        let j = 1; while (j < ramp.length - 1 && ramp[j].at < t) j++;
        const p0 = ramp[j - 1], p1 = ramp[j], u = clamp((t - p0.at) / Math.max(1e-4, p1.at - p0.at));
        g.fillStyle = `rgb(${(p0.c[0] + (p1.c[0] - p0.c[0]) * u) * 255 | 0},${(p0.c[1] + (p1.c[1] - p0.c[1]) * u) * 255 | 0},${(p0.c[2] + (p1.c[2] - p0.c[2]) * u) * 255 | 0})`;
        g.fillRect(L.sx + L.edges[c], L.sy + r * L.rowH, L.edges[c + 1] - L.edges[c], L.rowH);
      }
      g.fillStyle = css(sheet.gridC.map(v => v * 255 | 0));
      g.globalAlpha = P.grid;
      for (const e of L.edges) g.fillRect(L.sx + e, L.sy, 1, L.sh);
      for (let r = 0; r <= nr; r++) g.fillRect(L.sx, L.sy + r * L.rowH, L.sw, 1);
      g.globalAlpha = 1;
    } catch { emptySheet(g, L); }
  }
})();
