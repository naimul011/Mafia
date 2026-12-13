// All sound is synthesised, so there are no audio files to ship or license.
export class Sound {
  constructor() { this.on = localStorage.sound !== '0'; this.music = localStorage.music !== '0'; this.voice = localStorage.voice !== '0'; this.q = []; }
  unlock() {
    if (this.ac) { this.ac.resume(); return; }
    const ac = this.ac = new AudioContext(), m = this.master = ac.createGain(); m.gain.value = this.on ? .5 : 0; const c = ac.createDynamicsCompressor(); m.connect(c).connect(ac.destination); this.call = ac.createGain(); this.call.connect(ac.destination); this.band = ac.createGain(); this.band.gain.value = 0; this.band.connect(c); this.tune('lobby');
    const len = ac.sampleRate * 2, b = this.noiseBuf = ac.createBuffer(1, len, ac.sampleRate), d = b.getChannelData(0); for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const r = ac.createBufferSource(); r.buffer = b; r.loop = true; const f = ac.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 900; f.Q.value = .3; this.rain = ac.createGain(); this.rain.gain.value = .025; r.connect(f).connect(this.rain).connect(m); r.start();
    this.pad = ac.createGain(); this.pad.gain.value = .05; const pf = ac.createBiquadFilter(); pf.type = 'lowpass'; pf.frequency.value = 380; this.pad.connect(pf).connect(m); this.osc = [55, 82.4, 110, 130.8].map((x, i) => { const o = ac.createOscillator(); o.type = i % 2 ? 'triangle' : 'sawtooth'; o.frequency.value = x; o.detune.value = i * 5 - 7; const g = ac.createGain(); g.gain.value = .25; o.connect(g).connect(this.pad); o.start(); return o; });
  }
  toggle() { this.on = !this.on; localStorage.sound = this.on ? '1' : '0'; if (this.master) this.master.gain.setTargetAtTime(this.on ? .5 : 0, this.ac.currentTime, .1); if (!this.on) this.hush(); return this.on; }
  // ---------- a small noir trio: walking bass, brushes, vibraphone ----------
  tune(k) { this.part = k; if (!this.ac) return; const v = { lobby: .3, reveal: .2, night: .26, day: .1, trial: .16, town: .3, mafia: .3 }[k] ?? .12; this.band.gain.setTargetAtTime(this.music ? v : 0, this.ac.currentTime, .6);
    if (this.clock) return; this.step = 0; this.at = this.ac.currentTime + .1; this.clock = setInterval(() => this.sequence(), 90); }
  setMusic(on) { this.music = on; localStorage.music = on ? '1' : '0'; this.tune(this.part); }
  sequence() {
    const ac = this.ac; if (ac.state !== 'running') return; if (this.at < ac.currentTime) this.at = ac.currentTime + .05;
    const slow = this.part === 'night' || this.part === 'trial' ? 1.35 : 1, beat = .56 * slow;
    while (this.at < ac.currentTime + .35) {
      const i = this.step++, bar = Math.floor(i / 8) % 4, q = i % 8, t = this.at, root = [55, 73.42, 65.41, 51.91][bar], mn = this.part !== 'town';
      if (q % 2 === 0) { const w = [1, mn ? 1.189 : 1.26, 1.498, 1.335][q / 2] * root * (Math.random() < .12 ? 2 : 1); this.note(w, t, beat * .95, 'triangle', .5, 620); if (this.part !== 'night') this.brush(t, q % 4 === 2 ? .12 : .05); }
      else if (Math.random() < .6 && this.part !== 'night') this.brush(t, .035);
      if (this.part === 'trial' && q === 0) this.note(41, t, .5, 'sine', .9, 200);
      if (q === 1 && Math.random() < .75 || q === 5 && Math.random() < .3) for (const [j, x] of [mn ? 2.378 : 2.52, 2.997, mn ? 3.564 : 3.775, 4.49].entries()) if (Math.random() < .8) this.note(root * x, t + j * .022, beat * 3.2, 'sine', .07, 4000, 5.5);
      if (q === 7 && Math.random() < .28) [4, 4.757, 5.993].forEach((x, j) => this.note(root * x, t + j * beat * .25, .5, 'triangle', .055, 2400));
      this.at += beat * (q % 2 ? .37 : .63);      // swung eighths
    }
  }
  note(f, t, d, type, g, cut, trem) { const ac = this.ac, o = ac.createOscillator(), v = ac.createGain(), q = ac.createBiquadFilter(); o.type = type; o.frequency.value = f; q.type = 'lowpass'; q.frequency.value = cut; v.gain.setValueAtTime(0, t); v.gain.linearRampToValueAtTime(g, t + .012); v.gain.exponentialRampToValueAtTime(.0008, t + d); o.connect(q).connect(v).connect(this.band); o.start(t); o.stop(t + d + .05);
    if (trem) { const l = ac.createOscillator(), lg = ac.createGain(); l.frequency.value = trem; lg.gain.value = g * .35; l.connect(lg).connect(v.gain); l.start(t); l.stop(t + d); } }
  brush(t, g) { const ac = this.ac, s = ac.createBufferSource(), q = ac.createBiquadFilter(), v = ac.createGain(); s.buffer = this.noiseBuf; q.type = 'bandpass'; q.frequency.value = 6200; q.Q.value = .6; v.gain.setValueAtTime(0, t); v.gain.linearRampToValueAtTime(g, t + .015); v.gain.exponentialRampToValueAtTime(.0005, t + .16); s.connect(q).connect(v).connect(this.band); s.start(t, Math.random()); s.stop(t + .2); }
  chord(k) { this.tune(k); if (!this.ac) return; const c = { lobby: [55, 82.4, 110, 130.8], night: [49, 73.4, 98, 116.5], day: [65.4, 98, 130.8, 164.8], trial: [51.9, 73.4, 103.8, 110], town: [65.4, 98, 130.8, 196], mafia: [46.2, 69.3, 92.5, 110] }[k]; c && this.osc.forEach((o, i) => o.frequency.setTargetAtTime(c[i], this.ac.currentTime, .9)); this.rain.gain.setTargetAtTime(k === 'night' ? .06 : k === 'day' || k === 'town' ? .012 : .03, this.ac.currentTime, 1); }
  tone(f, t0, d, { type = 'sine', g = .25, to = f, a = .005 } = {}) { const ac = this.ac, t = ac.currentTime + t0, o = ac.createOscillator(), v = ac.createGain(); o.type = type; o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(Math.max(1, to), t + d); v.gain.setValueAtTime(0, t); v.gain.linearRampToValueAtTime(g, t + a); v.gain.exponentialRampToValueAtTime(.0001, t + d); o.connect(v).connect(this.master); o.start(t); o.stop(t + d + .05); }
  noise(t0, d, f, g = .3, type = 'lowpass') { const ac = this.ac, t = ac.currentTime + t0, s = ac.createBufferSource(), q = ac.createBiquadFilter(), v = ac.createGain(); s.buffer = this.noiseBuf; q.type = type; q.frequency.value = f; v.gain.setValueAtTime(g, t); v.gain.exponentialRampToValueAtTime(.0001, t + d); s.connect(q).connect(v).connect(this.master); s.start(t, Math.random()); s.stop(t + d); }
  play(k) {
    if (!this.ac || !this.on) return; const n = (...a) => this.tone(...a);
    ({ hover: () => n(1250, 0, .03, { g: .018 }), pop: () => n(520, 0, .07, { g: .09, to: 760 }), join: () => { n(392, 0, .3, { g: .12, type: 'triangle' }); n(587, .1, .5, { g: .12, type: 'triangle' }); }, leave: () => { n(440, 0, .3, { g: .1, type: 'triangle' }); n(294, .1, .5, { g: .1, type: 'triangle' }); },
      unmute: () => { n(440, 0, .07, { g: .1 }); n(660, .07, .1, { g: .1 }); }, mute: () => { n(560, 0, .07, { g: .1 }); n(370, .07, .1, { g: .1 }); }, deal: () => this.noise(0, .09, 3400, .28, 'highpass'), whoosh: () => { this.noise(0, .28, 1300, .22, 'bandpass'); n(300, 0, .28, { g: .05, to: 900 }); },
      splat: () => { this.noise(0, .16, 700, .8); n(170, 0, .18, { g: .3, to: 50 }); }, gavel: () => [0, .3].forEach(t => { this.noise(t, .07, 1400, .9); n(210, t, .12, { type: 'triangle', g: .5, to: 85 }); }), coin: () => n(1180, 0, .09, { g: .07, to: 1500 }), badge: () => [523, 659, 784, 1047].forEach((f, i) => n(f, i * .07, .9, { g: .1, type: 'triangle' })),
      laugh: () => [0, .13, .26, .4, .55].forEach((t, i) => { n(330 - i * 24, t, .1, { type: 'sawtooth', g: .09, to: 235 - i * 18 }); this.noise(t, .07, 1500, .08, 'bandpass'); }), gasp: () => { this.noise(0, .4, 2600, .3, 'bandpass'); n(420, .02, .34, { g: .07, to: 980, a: .12 }); },
      clap: () => [0, .11, .2, .32, .41, .53].forEach(t => this.noise(t + Math.random() * .02, .045, 1500, .5, 'bandpass')), boo: () => { for (const d of [0, 5, -7]) n(168 + d, 0, 1, { type: 'sawtooth', g: .06, to: 112 + d, a: .12 }); }, hmm: () => n(150, 0, .5, { type: 'triangle', g: .22, to: 196, a: .06 }),
      heart_: () => [659, 988].forEach((f, i) => n(f, i * .1, .6, { g: .1 })), rose: () => [784, 988, 1175].forEach((f, i) => n(f, i * .08, .7, { g: .08 })), point: () => { n(98, 0, .9, { type: 'sawtooth', g: .16, to: 92 }); n(147, 0, .9, { type: 'sawtooth', g: .1, to: 138 }); this.noise(0, .12, 900, .5); },
      tick: () => n(900, 0, .05, { g: .06 }), click: () => n(420, 0, .07, { type: 'triangle', g: .12 }), heart: () => { n(62, 0, .16, { g: .55, to: 38 }); n(56, .2, .18, { g: .4, to: 34 }); },
      vote: () => { this.noise(0, .07, 1800, .25); n(180, 0, .1, { type: 'triangle', g: .2, to: 90 }); }, night: () => [392, 311, 261.6, 196].forEach((f, i) => n(f, i * .28, 1.6, { g: .12, type: 'triangle' })),
      day: () => [261.6, 329.6, 392, 523].forEach((f, i) => n(f, i * .12, 1, { g: .1, type: 'triangle' })), kill: () => { this.noise(0, .5, 900, .9); n(140, 0, .6, { g: .6, to: 30 }); [196, 207.6, 293].forEach(f => n(f, .12, 2.4, { type: 'sawtooth', g: .07, to: f * .94 })); },
      trial: () => { [0, .34, .68].forEach(t => { this.noise(t, .12, 700, .7); n(150, t, .2, { g: .5, to: 60 }); }); n(98, .9, 1.8, { type: 'sawtooth', g: .1, to: 92 }); }, hang: () => { this.noise(0, .2, 500, .8); n(110, 0, 1.2, { g: .6, to: 28 }); n(233, .1, 1.8, { type: 'sawtooth', g: .06, to: 208 }); },
      free: () => [392, 493.9, 587.3].forEach((f, i) => n(f, i * .09, .7, { g: .14, type: 'triangle' })), shutter: () => { this.noise(0, .04, 4000, .5, 'highpass'); this.noise(.07, .06, 3000, .4, 'highpass'); }, card: () => { this.noise(0, .18, 2600, .25, 'highpass'); n(82, .15, 1.4, { g: .35, to: 78 }); },
      win: () => [261.6, 329.6, 392, 523.3, 659.3, 784].forEach((f, i) => n(f, i * .11, 1.6, { g: .13, type: 'triangle' })), lose: () => [293.7, 277.2, 220, 146.8].forEach((f, i) => n(f, i * .3, 1.8, { g: .12, type: 'sawtooth', to: f * .97 })) }[k] || (() => {}))();
  }
  speak(text, seed, start, end) {
    const fallback = () => { start(); setTimeout(end, 900 + text.length * 55); };
    if (this.on && this.voice && window.MafiaApp) { MafiaApp.speak(text, .65 + (seed % 9) / 10, 1.04 + (seed % 4) / 18); return fallback(); }      // WebView has no speech of its own
    if (!this.on || !this.voice || !window.speechSynthesis) return fallback();
    const vs = speechSynthesis.getVoices().filter(v => v.lang.startsWith('en')); if (!vs.length) return fallback();
    const u = new SpeechSynthesisUtterance(text); u.voice = vs[seed % vs.length]; u.pitch = .65 + (seed % 9) / 10; u.rate = 1.04 + (seed % 4) / 18; u.volume = .9; let done = 0; const fin = () => { if (!done++) end(); };
    u.onstart = start; u.onend = u.onerror = fin; setTimeout(fin, 3500 + text.length * 110); speechSynthesis.speak(u);
  }
  hush() { window.MafiaApp?.hush(); window.speechSynthesis?.cancel(); }
}
