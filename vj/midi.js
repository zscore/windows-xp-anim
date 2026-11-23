// XP VJ — Web MIDI input.
// Listens to every connected MIDI input (hot-plug aware) and emits, with channels numbered 1–16:
//   'note' (ch, num, vel 0..1)   note-on
//   'noteoff' (ch, num)
//   'cc' (ch, num, val 0..1)
//   'bend' (ch, -1..1)
//   'ports' (names[])            whenever devices connect or disconnect
// What the messages do is decided in vj.js (default map + MIDI learn).
window.MidiIn = (() => {
  const M = { ok: false, error: '', names: [] }, ls = {};
  M.on = (n, f) => (ls[n] = ls[n] || []).push(f);
  const emit = (n, ...a) => (ls[n] || []).forEach(f => f(...a));

  function onMsg(e) {
    const [st, d1, d2] = e.data;
    if (st >= 0xf0) return; // clock, sysex, active sensing
    const type = st & 0xf0, ch = (st & 0x0f) + 1;
    if (type === 0x90 && d2 > 0) emit('note', ch, d1, d2 / 127);
    else if (type === 0x80 || type === 0x90) emit('noteoff', ch, d1);
    else if (type === 0xb0) emit('cc', ch, d1, d2 / 127);
    else if (type === 0xe0) emit('bend', ch, ((d2 << 7 | d1) - 8192) / 8192);
  }
  function scan(access) {
    M.names = [];
    for (const inp of access.inputs.values()) {
      if (inp.state !== 'connected') continue;
      inp.onmidimessage = onMsg; M.names.push(inp.name || 'MIDI input');
    }
    emit('ports', M.names);
  }
  M.start = async () => {
    if (!navigator.requestMIDIAccess) { M.error = 'This browser has no Web MIDI. Use Chrome or Edge.'; emit('ports', []); return false; }
    try {
      const access = await navigator.requestMIDIAccess({ sysex: false });
      M.ok = true; M.error = '';
      access.onstatechange = () => scan(access);
      scan(access);
      return true;
    } catch (e) { M.ok = false; M.error = 'MIDI access was blocked (' + (e.message || e) + '). Allow MIDI for this page, then press Connect.'; emit('ports', []); return false; }
  };
  return M;
})();
