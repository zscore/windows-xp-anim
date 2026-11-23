// XP VJ — live audio analysis.
// Inputs: audio file / demo track (monitored), mic or line-in, or a shared browser tab (analysed only, unless fx.monitor).
// What you hear passes through the conference-call effects (echo, phone line, crunch, dropouts, jitter, howl).
// Every frame update(dt) produces:
//   bands     sub/bass/lowmid/mid/himid/high, 0..1, auto-gained per band with attack/release smoothing
//   level     overall loudness 0..1
//   env       kick/snare/hat envelopes: jump to the hit strength on a transient, then decay
//   spec      smoothed spectrum (0..1 per FFT bin) and wave (time domain) for the visualizers
//   beat clock  bpm + beatPos (auto-estimated from kicks, or tap tempo); emits 'beat' and 'bar'
// Transients use spectral flux per detector band, gated by an adaptive threshold (mean + sens·std
// over the last ~0.75 s) and a refractory time. Emits 'kick' | 'snare' | 'hat' with strength 0..1.
window.AudioEngine = (() => {
  const BANDS = { sub: [20, 60], bass: [60, 160], lowmid: [160, 400], mid: [400, 2000], himid: [2000, 6000], high: [6000, 16000] };
  const DET = { kick: [[40, 140]], snare: [[180, 450], [1800, 5000]], hat: [[7000, 16000]] };
  const REFRACTORY = { kick: 0.13, snare: 0.11, hat: 0.06 };
  const DECAY = { kick: 7, snare: 9, hat: 14 };
  const HIST = 45;

  const E = {
    ctx: null, an: null, gainNode: null, inNode: null, el: null, elNode: null, stream: null,
    freq: new Uint8Array(1024), prev: new Uint8Array(1024), spec: new Float32Array(1024), wave: new Float32Array(2048),
    bands: {}, peak: {}, env: { kick: 0, snare: 0, hat: 0 }, flux: {}, level: 0,
    sens: { kick: 1.4, snare: 1.6, hat: 1.7 }, autoBpm: true, bpm: 120, beatPos: 0,
    srcName: 'No input', srcKind: 'none', t: 0,
  };
  const hist = {}, lastHit = {}, ls = {};
  for (const k in BANDS) { E.bands[k] = 0; E.peak[k] = 0.15; }
  for (const k in DET) { hist[k] = []; lastHit[k] = -9; E.flux[k] = 0; }
  let onsets = [], taps = [], bpmCand = 0, bpmCandN = 0;

  E.on = (n, f) => (ls[n] = ls[n] || []).push(f);
  const emit = (n, ...a) => (ls[n] || []).forEach(f => f(...a));
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));

  function ensure() {
    if (!E.ctx) {
      E.ctx = new (window.AudioContext || window.webkitAudioContext)();
      E.an = E.ctx.createAnalyser();
      E.an.fftSize = 2048; E.an.smoothingTimeConstant = 0; E.an.minDecibels = -85; E.an.maxDecibels = -15;
      E.gainNode = E.ctx.createGain(); E.gainNode.connect(E.an);
      const n = E.an.frequencyBinCount;
      E.freq = new Uint8Array(n); E.prev = new Uint8Array(n); E.spec = new Float32Array(n); E.wave = new Float32Array(E.an.fftSize);
      buildFx();
    }
    if (E.ctx.state === 'suspended') E.ctx.resume();
    return E.ctx;
  }
  // ---------- output effects: what a conference call does to sound ----------
  // Only what you hear goes through here; the analyser keeps listening to the clean input, so beat
  // detection is not thrown off by echoes and dropouts.
  //   in ─ bypass ───────────────────────────────────────────────┐
  //   in ─ send ─ hp ─ lp ─ crush ─ warp ─ drop ─┬───────── lim ─ out ─ speakers
  //                                              ├ echo loop ┘ (delay ─ tone ─ fb)
  //                                              └ howl loop ┘ (delay ─ narrow band ─ saturate ─ fb)
  E.fx = { on: false, monitor: false, vol: 1, echo: 0, time: 0.28, fb: 0.45, phone: 0, crush: 0, drop: 0, jitter: 0, howl: 0 };
  let F = null, nextDrop = 0, nextJit = 0, crushN = 0;
  function buildFx() {
    const c = E.ctx, g = v => { const n = c.createGain(); n.gain.value = v; return n; };
    const bq = (type, f, q) => { const n = c.createBiquadFilter(); n.type = type; n.frequency.value = f; n.Q.value = q; return n; };
    const chain = (...ns) => ns.reduce((a, b) => (a.connect(b), b));
    F = { in: g(1), live: g(0), bypass: g(1), send: g(0), hp: bq('highpass', 20, 0.7), lp: bq('lowpass', 20000, 0.7),
      crush: c.createWaveShaper(), warp: c.createDelay(0.5), drop: g(1),
      echoSend: g(0), delay: c.createDelay(2), tone: bq('bandpass', 1400, 0.5), fb: g(0),
      howlIn: g(0), hDelay: c.createDelay(0.1), hBand: bq('bandpass', 2300, 14), hSat: c.createWaveShaper(), hFb: g(0), howlOut: g(0.35),
      lim: c.createDynamicsCompressor(), out: g(1) };
    F.warp.delayTime.value = 0; F.hDelay.delayTime.value = 0.013;
    const sat = new Float32Array(1025); for (let i = 0; i < 1025; i++) sat[i] = Math.tanh(i / 512 - 1);
    F.hSat.curve = sat; // unity gain for quiet sound, so the howl loop takes off when its feedback goes past 1, and stays bounded
    Object.assign(F.lim.threshold, { value: -8 }); F.lim.ratio.value = 20; F.lim.attack.value = 0.003; F.lim.release.value = 0.15;
    F.live.connect(F.in);
    chain(F.in, F.bypass, F.out, c.destination);
    chain(F.in, F.send, F.hp, F.lp, F.crush, F.warp, F.drop, F.lim, F.out);
    chain(F.drop, F.echoSend, F.delay, F.tone, F.lim); chain(F.tone, F.fb, F.delay); // each repeat comes back tinnier
    chain(F.drop, F.howlIn, F.hDelay, F.hBand, F.hSat, F.howlOut, F.lim); chain(F.hSat, F.hFb, F.hDelay);
    applyFx();
  }
  function applyFx() {
    if (!F) return;
    const x = E.fx, t = E.ctx.currentTime, set = (p, v, tc = 0.03) => p.setTargetAtTime(v, t, tc);
    set(F.live.gain, x.monitor ? 1 : 0); set(F.out.gain, x.vol);
    set(F.bypass.gain, x.on ? 0 : 1); set(F.send.gain, x.on ? 1 : 0);
    set(F.hp.frequency, 20 * 20 ** x.phone); set(F.lp.frequency, 20000 * 0.15 ** x.phone); // → 400 Hz – 3 kHz, a phone line
    set(F.echoSend.gain, x.echo); set(F.delay.delayTime, x.time, 0.12); set(F.fb.gain, Math.min(0.95, x.fb));
    set(F.howlIn.gain, x.on && x.howl > 0 ? 0.35 : 0); set(F.hFb.gain, x.on ? x.howl * 1.2 : 0);
    const n = x.crush > 0 ? Math.round(3 * (128 / 3) ** (1 - x.crush)) : 0; // quantisation steps per half wave: 128 … 3
    if (n !== crushN) {
      crushN = n;
      if (!n) F.crush.curve = null;
      else { const cv = new Float32Array(4097); for (let i = 0; i < 4097; i++) cv[i] = Math.round((i / 2048 - 1) * n) / n; F.crush.curve = cv; }
    }
    if (!x.drop || !x.on) set(F.drop.gain, 1, 0.005);
    if (!x.jitter || !x.on) set(F.warp.delayTime, 0, 0.05);
  }
  // Dropouts and jitter are random events, scheduled from the frame loop.
  function fxTick() {
    if (!F || !E.fx.on) return;
    const x = E.fx, t = E.ctx.currentTime;
    if (x.drop > 0 && t > nextDrop) {
      const len = 0.03 + Math.random() * (0.05 + 0.3 * x.drop);
      F.drop.gain.setTargetAtTime(0, t, 0.003); F.drop.gain.setTargetAtTime(1, t + len, 0.003);
      nextDrop = t + len + (0.08 + Math.random() * 1.6) * (1.15 - x.drop);
    }
    if (x.jitter > 0 && t > nextJit) { // the delay line slides around like a struggling jitter buffer: pitch warbles
      F.warp.delayTime.setTargetAtTime(0.07 + (Math.random() * 2 - 1) * 0.06 * x.jitter, t, 0.04 + Math.random() * 0.1);
      nextJit = t + 0.1 + Math.random() * 0.5;
    }
  }
  E.setFx = fx => { Object.assign(E.fx, fx); applyFx(); };

  function detach() {
    if (E.inNode) { try { E.inNode.disconnect(); } catch {} E.inNode = null; }
    if (E.stream) { E.stream.getTracks().forEach(t => t.stop()); E.stream = null; }
    if (E.el) E.el.pause();
  }

  E.useFile = async (src, name) => {
    ensure(); detach();
    if (!E.el) {
      E.el = new Audio(); E.el.loop = true; E.el.crossOrigin = 'anonymous';
      E.el.addEventListener('ended', () => E.onEnded && E.onEnded());
      E.elNode = E.ctx.createMediaElementSource(E.el);
    }
    E.el.src = typeof src === 'string' ? src : URL.createObjectURL(src);
    E.elNode.connect(E.gainNode); E.elNode.connect(F.in); // analysed + monitored (through the effects)
    E.inNode = E.elNode;
    E.srcName = name || (typeof src === 'string' ? src.split('/').pop() : src.name); E.srcKind = 'file';
    await E.el.play();
  };
  E.useMic = async deviceId => {
    ensure(); detach();
    E.stream = await navigator.mediaDevices.getUserMedia({ audio: {
      deviceId: deviceId ? { exact: deviceId } : undefined, echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    E.inNode = E.ctx.createMediaStreamSource(E.stream); E.inNode.connect(E.gainNode); E.inNode.connect(F.live); // only heard if fx.monitor is on: avoids feedback
    E.srcName = E.stream.getAudioTracks()[0]?.label || 'Microphone'; E.srcKind = 'mic';
  };
  E.useTab = async (nav = navigator) => {
    ensure(); detach();
    const s = await nav.mediaDevices.getDisplayMedia({ video: true, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    if (!s.getAudioTracks().length) { s.getTracks().forEach(t => t.stop()); throw new Error('No audio was shared. Pick a tab and tick "Share tab audio".'); }
    s.getVideoTracks().forEach(t => t.stop());
    E.stream = s; E.inNode = E.ctx.createMediaStreamSource(s); E.inNode.connect(E.gainNode); E.inNode.connect(F.live);
    E.srcName = 'Shared tab audio'; E.srcKind = 'tab';
  };
  E.devices = async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    return (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput');
  };
  E.setGain = g => { if (E.gainNode) E.gainNode.gain.value = g; E._gain = g; };
  E.togglePlay = () => { if (E.srcKind === 'file' && E.el) E.el.paused ? E.el.play() : E.el.pause(); };

  // Max of the smoothed spectrum between two frequencies.
  E.at = (f0, f1) => {
    if (!E.an) return 0;
    const hz = E.ctx.sampleRate / E.an.fftSize, N = E.spec.length;
    const b0 = Math.max(1, Math.floor(f0 / hz)), b1 = Math.min(N - 1, Math.max(b0, Math.floor(f1 / hz)));
    let m = 0; for (let b = b0; b <= b1; b++) if (E.spec[b] > m) m = E.spec[b];
    return m;
  };
  // n log-spaced bands 40 Hz – 16 kHz with a gentle tilt so highs read as loud as lows.
  E.logBands = n => {
    const out = new Float32Array(n);
    if (!E.an) return out;
    for (let i = 0; i < n; i++) out[i] = Math.min(1, E.at(40 * 400 ** (i / n), 40 * 400 ** ((i + 1) / n)) * (0.85 + 0.45 * i / n));
    return out;
  };
  E.beatLen = () => 60 / E.bpm;
  E.beatFrac = () => E.beatPos - Math.floor(E.beatPos);
  E.beatInBar = () => ((Math.floor(E.beatPos) % 4) + 4) % 4;

  function hit(k, s) {
    E.env[k] = Math.max(E.env[k], s); lastHit[k] = E.t;
    if (k === 'kick') onKick(s);
    emit(k, s);
  }
  E.trigger = (k, s = 1) => hit(k, s); // manual / keyboard triggers

  function onKick(s) {
    onsets.push(E.t); onsets = onsets.filter(t => E.t - t < 8);
    if (E.autoBpm && onsets.length >= 6) {
      // Histogram of inter-onset intervals (all pairs < 2 s), folded into 80–170 BPM.
      const score = new Float32Array(181);
      for (let i = 0; i < onsets.length; i++) for (let j = i + 1; j < onsets.length; j++) {
        const d = onsets[j] - onsets[i]; if (d < 0.25 || d > 2) continue;
        let b = 60 / d; while (b < 80) b *= 2; while (b > 170) b /= 2;
        const bi = Math.round((b - 80) * 2);
        for (let o = -2; o <= 2; o++) if (score[bi + o] !== undefined) score[bi + o] += 1 - Math.abs(o) * 0.3;
      }
      let best = 0; for (let i = 1; i < score.length; i++) if (score[i] > score[best]) best = i;
      const cand = 80 + best / 2;
      if (Math.abs(cand - E.bpm) < 6) E.bpm += (cand - E.bpm) * 0.15;
      else if (Math.abs(cand - bpmCand) < 2 && ++bpmCandN >= 4) { E.bpm = cand; bpmCandN = 0; }
      else if (Math.abs(cand - bpmCand) >= 2) { bpmCand = cand; bpmCandN = 1; }
    }
    // Phase-lock: pull the beat grid toward strong kicks that land near a beat.
    if (E.autoBpm && s > 0.4) {
      const frac = E.beatPos - Math.round(E.beatPos);
      if (Math.abs(frac) < 0.3) E.beatPos -= frac * 0.25;
    }
  }
  E.tap = () => {
    if (taps.length && E.t - taps[taps.length - 1] > 2) taps = [];
    taps.push(E.t); if (taps.length > 8) taps.shift();
    if (taps.length >= 2) { E.bpm = 60 / ((taps[taps.length - 1] - taps[0]) / (taps.length - 1)); E.autoBpm = false; }
    const N = Math.round(E.beatPos); E.beatPos = N <= E.beatPos ? N + 1e-6 : N - 1e-6;
  };
  E.resync = () => { E.beatPos = (Math.floor(E.beatPos / 4) + 1) * 4 - 1e-6; }; // "now is beat 1"

  E.update = dt => {
    E.t += dt; fxTick();
    if (E.an && E.inNode) {
      [E.prev, E.freq] = [E.freq, E.prev];
      E.an.getByteFrequencyData(E.freq); E.an.getFloatTimeDomainData(E.wave);
      const N = E.freq.length, hz = E.ctx.sampleRate / E.an.fftSize;
      const up = 1 - Math.exp(-dt * 40), down = 1 - Math.exp(-dt * 6);
      for (let i = 0; i < N; i++) { const v = E.freq[i] / 255, s = E.spec[i]; E.spec[i] = s + (v - s) * (v > s ? up : down); }

      let lvl = 0;
      for (const k in BANDS) {
        const [f0, f1] = BANDS[k], b0 = Math.max(1, Math.floor(f0 / hz)), b1 = Math.min(N - 1, Math.ceil(f1 / hz));
        let sum = 0; for (let b = b0; b <= b1; b++) sum += E.freq[b];
        const raw = sum / (b1 - b0 + 1) / 255;
        E.peak[k] = Math.max(raw, E.peak[k] * Math.exp(-dt * 0.08), 0.08);
        const tgt = clamp(raw / E.peak[k]) ** 1.6, cur = E.bands[k];
        E.bands[k] = cur + (tgt - cur) * (tgt > cur ? 1 - Math.exp(-dt * 30) : 1 - Math.exp(-dt * 7));
        lvl += E.bands[k];
      }
      E.level = lvl / 6;

      for (const k in DET) {
        let f = 0, n = 0;
        for (const [f0, f1] of DET[k]) {
          const b0 = Math.max(1, Math.floor(f0 / hz)), b1 = Math.min(N - 1, Math.ceil(f1 / hz));
          for (let b = b0; b <= b1; b++) { const d = E.freq[b] - E.prev[b]; if (d > 0) f += d; n++; }
        }
        f /= n * 255; E.flux[k] = f;
        const h = hist[k];
        let mean = 0; for (const v of h) mean += v; mean /= h.length || 1;
        let vr = 0; for (const v of h) vr += (v - mean) ** 2; const sd = Math.sqrt(vr / (h.length || 1));
        const thr = mean + E.sens[k] * sd + 0.004;
        h.push(f); if (h.length > HIST) h.shift();
        if (h.length > 10 && f > thr && E.t - lastHit[k] > REFRACTORY[k]) hit(k, clamp((f - thr) / (thr + 0.01) * 1.5 + 0.35));
      }
    } else {
      for (const k in BANDS) E.bands[k] *= Math.exp(-dt * 4);
      E.level *= Math.exp(-dt * 4);
      for (let i = 0; i < E.spec.length; i++) E.spec[i] *= Math.exp(-dt * 4);
      E.wave.fill(0);
    }
    for (const k in E.env) E.env[k] *= Math.exp(-dt * DECAY[k]);

    const pb = Math.floor(E.beatPos);
    E.beatPos += dt * E.bpm / 60;
    const nb = Math.floor(E.beatPos);
    if (nb > pb) { emit('beat', nb); if (nb % 4 === 0) emit('bar', nb / 4); }
  };

  return E;
})();
