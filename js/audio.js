// Ambient music: a generative, Shire-like folk tune. Everything is synthesised, so there are no sound files.
//   - a soft flute (sine + a touch of triangle, slow vibrato, a little breath noise) wanders over the D major pentatonic scale
//   - a plucked harp plays a gentle lilting arpeggio in 3/4, and a warm drone pad holds each chord
//   - everything runs through a long, soft reverb
// Each 4-bar phrase picks a chord progression and melody at random, so it never repeats exactly. `createMusic` takes any
// AudioContext (the tools use an OfflineAudioContext to render it for testing).
function createMusic(ctx, out, rnd = Math.random) {
  const BEAT = 0.86, BAR = BEAT * 3;                         // ~70 bpm, waltz-like 3/4
  const mtof = m => 440 * Math.pow(2, (m - 69) / 12);

  // chords as [root, fifth, octave, third] in MIDI notes
  const CHORD = { D:[50,57,62,66], A:[45,52,57,61], Bm:[47,54,59,62], G:[43,50,55,59], Em:[52,59,64,67] };
  const PROGS = [['D','A','Bm','G'], ['D','G','D','A'], ['Bm','G','D','A'], ['G','D','Em','A'], ['D','Bm','G','A'], ['D','Em','G','D']];
  const SCALE = [62, 64, 66, 69, 71, 74, 76, 78, 81];       // D major pentatonic, D4 .. A5
  const RHYTHMS = [[3], [1, 2], [2, 1], [1, 1, 1], [1.5, 1.5], [1, .5, .5, 1], [.5, .5, 1, 1], [1, 1, .5, .5], [1.5, .5, 1]];

  // ---- signal chain: bus -> dry + reverb -> out
  const bus = ctx.createGain(); bus.gain.value = 0;
  const dry = ctx.createGain(); dry.gain.value = 0.7;
  const wet = ctx.createGain(); wet.gain.value = 0.55;
  const verb = ctx.createConvolver();
  {
    const len = Math.floor(ctx.sampleRate * 3.2), buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const d = buf.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6); }
    verb.buffer = buf;
  }
  bus.connect(dry); dry.connect(out); bus.connect(verb); verb.connect(wet); wet.connect(out);

  let noiseBuf = null;
  const noise = () => {
    if (!noiseBuf) { noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate); const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
    return noiseBuf;
  };

  // ---- instruments
  function flute(midi, t, dur, gain) {
    const f = mtof(midi), end = t + dur;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2600;
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(gain, t + 0.09);            // soft attack
    env.gain.linearRampToValueAtTime(gain * 0.82, t + Math.max(0.12, dur * 0.5));
    env.gain.linearRampToValueAtTime(0.0001, end + 0.3);          // gentle release
    lp.connect(env); env.connect(bus);
    const o1 = ctx.createOscillator(); o1.type = 'sine'; o1.frequency.value = f;
    const o2 = ctx.createOscillator(); o2.type = 'triangle'; o2.frequency.value = f * 2;
    const g2 = ctx.createGain(); g2.gain.value = 0.10;
    const lfo = ctx.createOscillator(), lfoG = ctx.createGain();   // vibrato fades in after the note starts
    lfo.frequency.value = 5 + rnd() * 0.6; lfoG.gain.setValueAtTime(0, t); lfoG.gain.linearRampToValueAtTime(f * 0.0075, t + 0.45);
    lfo.connect(lfoG); lfoG.connect(o1.frequency); lfoG.connect(o2.frequency);
    o1.connect(lp); o2.connect(g2); g2.connect(lp);
    const br = ctx.createBufferSource(); br.buffer = noise(); br.loop = true;   // breathy chiff at the start of each note
    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = Math.min(5000, f * 3); bp.Q.value = 0.9;
    const bg = ctx.createGain(); bg.gain.setValueAtTime(gain * 0.28, t); bg.gain.exponentialRampToValueAtTime(gain * 0.03, t + 0.25); bg.gain.linearRampToValueAtTime(0.0001, end + 0.25);
    br.connect(bp); bp.connect(bg); bg.connect(bus);
    for (const n of [o1, o2, lfo, br]) { n.start(t); n.stop(end + 0.4); }
  }
  function pluck(midi, t, gain) {
    const f = mtof(midi), lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.setValueAtTime(2800, t); lp.frequency.exponentialRampToValueAtTime(600, t + 1.2);
    const env = ctx.createGain(); env.gain.setValueAtTime(0.0001, t); env.gain.exponentialRampToValueAtTime(gain, t + 0.006); env.gain.exponentialRampToValueAtTime(0.0001, t + 1.8);
    lp.connect(env); env.connect(bus);
    const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = f;
    const o3 = ctx.createOscillator(); o3.type = 'sine'; o3.frequency.value = f * 2; const g3 = ctx.createGain(); g3.gain.value = 0.25;
    o.connect(lp); o3.connect(g3); g3.connect(lp);
    for (const n of [o, o3]) { n.start(t); n.stop(t + 1.9); }
  }
  function pad(chord, t, dur, gain) {
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 650;
    const env = ctx.createGain(); env.gain.setValueAtTime(0.0001, t); env.gain.linearRampToValueAtTime(gain, t + 1.1); env.gain.setValueAtTime(gain, t + dur - 0.2); env.gain.linearRampToValueAtTime(0.0001, t + dur + 1.6);
    lp.connect(env); env.connect(bus);
    for (const [m, det] of [[chord[0], -4], [chord[0], 4], [chord[1], 0], [chord[3] , 0]]) {
      const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = mtof(m); o.detune.value = det;
      const g = ctx.createGain(); g.gain.value = m === chord[3] ? 0.35 : 0.6; o.connect(g); g.connect(lp); o.start(t); o.stop(t + dur + 1.7);
    }
  }

  // ---- composition: one bar at a time
  let prog = PROGS[0], barIdx = 0, mIdx = 3, melodyRest = 0;
  function pickChordNote(chord) { // scale note closest to the chord's octave root or fifth, for phrase endings
    const targets = [chord[2], chord[1] + 12, chord[2] + 7].filter(m => m >= SCALE[0]);
    const want = targets[Math.floor(rnd() * targets.length)];
    let best = 0; SCALE.forEach((n, i) => { if (Math.abs(n - want) < Math.abs(SCALE[best] - want)) best = i; });
    return best;
  }
  function scheduleBar(t) {
    if (barIdx % 4 === 0) { prog = PROGS[Math.floor(rnd() * PROGS.length)]; melodyRest = rnd() < 0.25 ? 1 : 0; }
    const name = prog[barIdx % 4], chord = CHORD[name], lastBar = barIdx % 4 === 3;

    // harp: root, fifth, octave, third, fifth in a lilting pattern
    [[0, 0, 0.075], [1, 1, 0.05], [1.5, 2, 0.045], [2, 3, 0.05], [2.5, 1, 0.04]].forEach(([beat, ci, g]) => pluck(chord[ci] + (ci === 0 ? 0 : 0), t + beat * BEAT, g));
    pad(chord, t, BAR, 0.03);

    // flute: sometimes the flute rests for a bar and just lets the harp breathe
    if (!(melodyRest && barIdx % 4 < 2) && !(rnd() < 0.12)) {
      const rhythm = RHYTHMS[Math.floor(rnd() * RHYTHMS.length)];
      let at = 0;
      rhythm.forEach((len, i) => {
        const isLast = i === rhythm.length - 1;
        if (lastBar && isLast) mIdx = pickChordNote(chord);                   // land on a chord tone to close the phrase
        else if (rnd() < 0.14 && i > 0) { at += len; return; }                 // a small rest between notes
        else { const r = rnd(); mIdx += r < 0.3 ? 1 : r < 0.6 ? -1 : r < 0.72 ? 2 : r < 0.84 ? -2 : r < 0.92 ? 0 : (rnd() < 0.5 ? 3 : -3); }
        mIdx = Math.max(0, Math.min(SCALE.length - 1, mIdx));
        flute(SCALE[mIdx], t + at * BEAT, len * BEAT * 0.96, 0.085 + rnd() * 0.02);
        at += len;
      });
    }
    barIdx++;
  }

  // ---- playback: schedule a little ahead of the audio clock
  let timer = null, next = 0;
  function pump() { while (next < ctx.currentTime + 1.6) { scheduleBar(next); next += BAR; } }
  return {
    start() { if (timer) return; next = ctx.currentTime + 0.4; pump(); timer = setInterval(pump, 250); },
    stop() { if (timer) { clearInterval(timer); timer = null; } },
    setLevel(v) { bus.gain.setTargetAtTime(v, ctx.currentTime, 0.15); },
    get playing() { return !!timer; },
    renderBars(n, t0 = 0.1) { for (let i = 0; i < n; i++) scheduleBar(t0 + i * BAR); return BAR; },   // used by tests
  };
}

// Sound: everything is synthesised with the Web Audio API, so there are no sound files. Only two kinds of sound exist:
// a subtle shot sound per turret type, and a small chime when a new wave starts. Volume is saved between sessions.
const TOUCH_SND = (() => { try { return MOBILE || matchMedia('(pointer: coarse)').matches; } catch (e) { return false; } })();
const Snd = (() => {
  let ctx = null, master = null, volume = 0.5, muted = false, off = false;   // `off` is used by the balance simulator
  let music = null, musicVol = 0.7, musicOn = true;
  try { const v = parseFloat(localStorage.getItem('td-volume')); if (!isNaN(v)) volume = Math.max(0, Math.min(1, v)); muted = localStorage.getItem('td-muted') === '1'; const mv = parseFloat(localStorage.getItem('td-music-vol')); if (!isNaN(mv)) musicVol = Math.max(0, Math.min(1, mv)); musicOn = localStorage.getItem('td-music-on') !== '0'; } catch (e) {}

  const level = () => (muted ? 0 : volume * volume * (MOBILE ? 3 : 1));   // squared so the slider feels even; phone speakers are weak, so phones get 3x
  const musicLevel = () => (musicOn ? musicVol * musicVol * 4.8 : 0);
  function syncMusic() {   // start or stop the generator depending on the settings, and apply its level
    if (!music) return;
    music.setLevel(musicLevel());
    if (musicLevel() > 0) music.start(); else music.stop();
  }
  function ensure() {
    if (off) return false;
    if (!ctx) {
      try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { off = true; return false; }
      master = ctx.createGain(); master.gain.value = level(); master.connect(ctx.destination);
      music = createMusic(ctx, master); syncMusic();
    }
    if (ctx.state !== 'running') { try { const p = ctx.resume(); if (p && p.catch) p.catch(() => {}); } catch (e) {} }   // 'interrupted' happens on iPhones after a call or alarm
    return true;
  }

  // one short oscillator blip: frequency glides from f0 to f1
  function tone(f0, f1, dur, type, gain, delay = 0) {
    const t = ctx.currentTime + delay, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + Math.min(0.01, dur / 3)); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + 0.02);
  }
  let noiseBuf = null;
  function noise(dur, gain, filterType, freq, q = 1) {
    if (!noiseBuf) { noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.5, ctx.sampleRate); const d = noiseBuf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; }
    const t = ctx.currentTime, s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noiseBuf; f.type = filterType; f.frequency.value = freq; f.Q.value = q;
    g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(master); s.start(t); s.stop(t + dur + 0.02);
  }

  // shot sounds, kept quiet; each plays at most once every 60ms per type, and at most 6 sounds per 100ms overall
  const SHOT = {
    gun:         () => tone(1100, 600, 0.05, 'triangle', 0.05),
    cannon:      () => { tone(150, 45, 0.14, 'sine', 0.12); noise(0.08, 0.04, 'lowpass', 500); },
    frost:       () => tone(1500, 1000, 0.07, 'sine', 0.04),
    toxin:       () => tone(300, 520, 0.08, 'sine', 0.05),
    flak:        () => noise(0.07, 0.07, 'bandpass', 1400, 2),
    tesla:       () => tone(1400, 220, 0.08, 'sawtooth', 0.04),
    rail:        () => { tone(2200, 160, 0.16, 'sine', 0.07); noise(0.05, 0.04, 'highpass', 3000); },
    inferno:     () => noise(0.07, 0.06, 'lowpass', 900),
    singularity: () => tone(90, 50, 0.3, 'sine', 0.14),
    orbital:     () => { tone(1300, 250, 0.22, 'triangle', 0.06); tone(65, 40, 0.3, 'sine', 0.08); },
    comet:       () => { tone(220, 60, 0.35, 'sawtooth', 0.05); tone(55, 30, 0.4, 'sine', 0.09); },
  };
  const lastKind = {}; let windowStart = 0, windowCount = 0;
  function shot(kind) {
    if (off || level() === 0 || !SHOT[kind] || !ensure()) return;
    const now = ctx.currentTime;
    if (lastKind[kind] !== undefined && now - lastKind[kind] < 0.06) return;
    if (now - windowStart > 0.1) { windowStart = now; windowCount = 0; }
    if (++windowCount > 6) return;
    lastKind[kind] = now; SHOT[kind]();
  }
  function wave(boss) {
    if (off || level() === 0 || !ensure()) return;
    if (boss) { tone(196, 196, 0.35, 'triangle', 0.13); tone(147, 147, 0.5, 'triangle', 0.13, 0.18); tone(98, 98, 0.7, 'sine', 0.16, 0.38); }
    else { tone(660, 660, 0.18, 'sine', 0.09); tone(880, 880, 0.3, 'sine', 0.09, 0.12); }
  }
  // Interface sounds (phones only): building, upgrading, selling, button taps and "can't do that".
  const UI = {
    place:   () => { tone(180, 90, 0.12, 'sine', 0.12); noise(0.09, 0.05, 'lowpass', 700); tone(520, 780, 0.1, 'triangle', 0.05, 0.05); },
    upgrade: () => { tone(523, 523, 0.09, 'triangle', 0.07); tone(784, 784, 0.14, 'triangle', 0.07, 0.07); },
    big:     () => { tone(523, 523, 0.08, 'triangle', 0.07); tone(659, 659, 0.08, 'triangle', 0.07, 0.06); tone(1047, 1047, 0.2, 'triangle', 0.08, 0.12); },
    sell:    () => { tone(1300, 1300, 0.06, 'sine', 0.06); tone(1700, 1700, 0.12, 'sine', 0.06, 0.06); },
    tap:     () => tone(900, 700, 0.035, 'sine', 0.035),
    pick:    () => tone(600, 900, 0.06, 'triangle', 0.05),
    no:      () => { tone(220, 160, 0.12, 'square', 0.035); },
    stun:    () => { tone(1200, 120, 0.5, 'sawtooth', 0.06); noise(0.4, 0.07, 'bandpass', 900, 1); },
  };
  function ui(kind) { if (off || level() === 0 || !UI[kind] || !ensure()) return; UI[kind](); }
  function setVolume(v) { volume = Math.max(0, Math.min(1, v)); if (master) master.gain.value = level(); try { localStorage.setItem('td-volume', volume); } catch (e) {} }
  function setMusicVolume(v) { musicVol = Math.max(0, Math.min(1, v)); try { localStorage.setItem('td-music-vol', musicVol); } catch (e) {} syncMusic(); }
  function setMusicOn(on) { musicOn = on; try { localStorage.setItem('td-music-on', on ? '1' : '0'); } catch (e) {} syncMusic(); }
  function setMuted(m) { muted = m; if (master) master.gain.value = level(); try { localStorage.setItem('td-muted', m ? '1' : '0'); } catch (e) {} }
  // browsers only allow audio after a click or key press
  // iPhones: Web Audio is silent while the ring/silent switch is on, unless the page asks for "playback" audio or an <audio>
  // element has played. Both are done on the first touch.
  // A looping, silent <audio> element keeps the phone's audio session in "media" mode, so the game is heard even on silent.
  let silent = null;
  const prime = () => {
    try { if (navigator.audioSession && navigator.audioSession.type !== 'playback') navigator.audioSession.type = 'playback'; } catch (e) {}
    try {
      if (!silent) { silent = document.createElement('audio'); silent.setAttribute('playsinline', ''); silent.loop = true; silent.src = 'data:audio/wav;base64,UklGRsQPAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YaAPAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICA'; }
      if (silent.paused) { const p = silent.play(); if (p && p.catch) p.catch(() => {}); }
    } catch (e) {}
    if (ctx) {   // the classic iOS unlock: play one silent sample from inside the tap
      try { const b = ctx.createBuffer(1, 1, 22050), s = ctx.createBufferSource(); s.buffer = b; s.connect(ctx.destination); s.start(0); } catch (e) {}
    }
  };
  const unlock = () => { try { ensure(); if (TOUCH_SND) prime(); syncMusic(); } catch (e) {} };
  if (!TOUCH_SND) addEventListener('load', () => { try { ensure(); } catch (e) {} });   // computer: start the music straight away if allowed. Phones wait for a tap.
  addEventListener('pointerdown', unlock); addEventListener('keydown', unlock); addEventListener('touchend', unlock); addEventListener('click', unlock);   // iPhones only unlock sound on touchend / click

  return { shot, wave, ui, unlock, get state() { return ctx ? ctx.state : 'none'; }, setVolume, setMuted, setMusicVolume, setMusicOn, get musicVolume() { return musicVol; }, get musicOn() { return musicOn; }, get musicPlaying() { return !!(music && music.playing); }, get volume() { return volume; }, get muted() { return muted; }, set off(v) { off = v; if (v && music) music.stop(); } };
})();
