// All sound is synthesised, so there are no audio files to ship or license.
export class Sound {
  constructor() { this.on = localStorage.sound !== '0'; this.voice = localStorage.voice !== '0'; this.q = []; }
  unlock() {
    if (this.ac) { this.ac.resume(); return; }
    const ac = this.ac = new AudioContext(), m = this.master = ac.createGain(); m.gain.value = this.on ? .5 : 0; const c = ac.createDynamicsCompressor(); m.connect(c).connect(ac.destination);
    const len = ac.sampleRate * 2, b = this.noiseBuf = ac.createBuffer(1, len, ac.sampleRate), d = b.getChannelData(0); for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const r = ac.createBufferSource(); r.buffer = b; r.loop = true; const f = ac.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 900; f.Q.value = .3; this.rain = ac.createGain(); this.rain.gain.value = .025; r.connect(f).connect(this.rain).connect(m); r.start();
    this.pad = ac.createGain(); this.pad.gain.value = .05; const pf = ac.createBiquadFilter(); pf.type = 'lowpass'; pf.frequency.value = 380; this.pad.connect(pf).connect(m); this.osc = [55, 82.4, 110, 130.8].map((x, i) => { const o = ac.createOscillator(); o.type = i % 2 ? 'triangle' : 'sawtooth'; o.frequency.value = x; o.detune.value = i * 5 - 7; const g = ac.createGain(); g.gain.value = .25; o.connect(g).connect(this.pad); o.start(); return o; });
  }
  toggle() { this.on = !this.on; localStorage.sound = this.on ? '1' : '0'; if (this.master) this.master.gain.setTargetAtTime(this.on ? .5 : 0, this.ac.currentTime, .1); if (!this.on) this.hush(); return this.on; }
  chord(k) { if (!this.ac) return; const c = { lobby: [55, 82.4, 110, 130.8], night: [49, 73.4, 98, 116.5], day: [65.4, 98, 130.8, 164.8], trial: [51.9, 73.4, 103.8, 110], town: [65.4, 98, 130.8, 196], mafia: [46.2, 69.3, 92.5, 110] }[k]; c && this.osc.forEach((o, i) => o.frequency.setTargetAtTime(c[i], this.ac.currentTime, .9)); this.rain.gain.setTargetAtTime(k === 'night' ? .06 : k === 'day' || k === 'town' ? .012 : .03, this.ac.currentTime, 1); }
  tone(f, t0, d, { type = 'sine', g = .25, to = f, a = .005 } = {}) { const ac = this.ac, t = ac.currentTime + t0, o = ac.createOscillator(), v = ac.createGain(); o.type = type; o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(Math.max(1, to), t + d); v.gain.setValueAtTime(0, t); v.gain.linearRampToValueAtTime(g, t + a); v.gain.exponentialRampToValueAtTime(.0001, t + d); o.connect(v).connect(this.master); o.start(t); o.stop(t + d + .05); }
  noise(t0, d, f, g = .3, type = 'lowpass') { const ac = this.ac, t = ac.currentTime + t0, s = ac.createBufferSource(), q = ac.createBiquadFilter(), v = ac.createGain(); s.buffer = this.noiseBuf; q.type = type; q.frequency.value = f; v.gain.setValueAtTime(g, t); v.gain.exponentialRampToValueAtTime(.0001, t + d); s.connect(q).connect(v).connect(this.master); s.start(t, Math.random()); s.stop(t + d); }
  play(k) {
    if (!this.ac || !this.on) return; const n = (...a) => this.tone(...a);
    ({ tick: () => n(900, 0, .05, { g: .06 }), click: () => n(420, 0, .07, { type: 'triangle', g: .12 }), heart: () => { n(62, 0, .16, { g: .55, to: 38 }); n(56, .2, .18, { g: .4, to: 34 }); },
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
