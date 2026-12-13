// Open microphone for the call. People hear each other directly, peer to peer. Only speech, found here in the
// browser, is also sent to the host in small slices so it can be captioned and so AI players can hear it.
const ENC = new Uint8Array(65536), DEC = new Float32Array(256);
for (let i = 0; i < 65536; i++) { let s = i - 32768, sign = 0; if (s < 0) { s = -s; sign = 0x80; } s = Math.min(32635, s) + 0x84; let e = 7; for (let m = 0x4000; !(s & m) && e > 0; m >>= 1) e--; ENC[i] = ~(sign | e << 4 | (s >> (e + 3)) & 0x0f); }
for (let i = 0; i < 256; i++) { const u = i ^ 0xff, m = (((u & 0x0f) << 3) + 0x84) << ((u & 0x70) >> 4); DEC[i] = (u & 0x80 ? 0x84 - m : m - 0x84) / 32768; }
const WANT = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };

export class Mic {
  constructor(send, onSpeak) { this.send = send; this.onSpeak = onSpeak; this.level = 0; this.floor = .004; this.pre = []; this.buf = []; this.loud = 0; this.quiet = 0; this.speaking = false; this.open = false; }
  get on() { return !!this.track; }
  async start(ac, track) {
    this.stop(); const id = localStorage.micId;
    this.track = track || (await navigator.mediaDevices.getUserMedia({ audio: { ...WANT, ...(id ? { deviceId: { ideal: id } } : {}) } })).getAudioTracks()[0];
    this.track.enabled = this.open; this.track.onended = () => this.stop();
    if (!ac.audioWorklet) return this.track;      // the call still works, only captions need the worklet
    await (ac.frames_ ??= ac.audioWorklet.addModule('js/mic-worklet.js'));
    this.src = ac.createMediaStreamSource(new MediaStream([this.track])); this.node = new AudioWorkletNode(ac, 'frames'); const mute = ac.createGain(); mute.gain.value = 0;
    this.src.connect(this.node).connect(mute).connect(ac.destination); this.node.port.onmessage = e => this.frame(e.data); return this.track;
  }
  stop() { this.finish(); this.track?.stop(); this.src?.disconnect(); this.node?.disconnect(); if (this.node) this.node.port.onmessage = null; this.track = this.src = this.node = null; this.level = 0; }
  gate(open) { if (open === this.open) return; this.open = open; if (this.track) this.track.enabled = open; if (!open) { this.finish(); this.pre = []; this.level = 0; } }
  frame(f) {
    let s = 0; for (const x of f) s += x * x; const rms = Math.sqrt(s / f.length); this.level += (Math.min(1, rms * 7) - this.level) * .45;
    if (!this.open) return;
    if (!this.speaking) this.floor += ((rms < this.floor ? rms : Math.min(rms, this.floor * 2)) - this.floor) * (rms < this.floor ? .2 : .01);
    const voice = rms > Math.max(.007, this.floor * 3.2); this.loud = voice ? this.loud + 1 : Math.max(0, this.loud - .5); this.quiet = voice ? 0 : this.quiet + 1;
    const u = new Uint8Array(320); for (let i = 0; i < 320; i++) u[i] = ENC[(Math.max(-1, Math.min(1, f[i])) * 32767 | 0) + 32768];
    if (!this.speaking) { this.pre.push(u); if (this.pre.length > 18) this.pre.shift(); if (this.loud < 4) return; this.speaking = true; this.first = true; this.buf = this.pre; this.pre = []; this.onSpeak(true); this.flush(0); return; }
    this.buf.push(u); if (this.quiet > 34) this.finish(); else if (this.buf.length >= 10) this.flush(0);
  }
  finish() { if (!this.speaking) return; this.speaking = false; this.loud = 0; this.flush(2); this.onSpeak(false); }
  flush(flag) { const n = this.buf.length * 320, b = new Uint8Array(n + 2); b[0] = 5; b[1] = flag | (this.first ? 1 : 0) | (this.loud_?.() ? 4 : 0); this.first = false; this.buf.forEach((u, i) => b.set(u, 2 + i * 320)); this.buf = []; this.send(b); }
}

// Voice that had to come through the host because a network blocks direct calls.
export class Relayed {
  constructor(snd) { this.snd = snd; this.next = new Map(); }
  play(id, data) {
    const ac = this.snd.ac, n = data.length - 1; if (!ac || n < 1) return; const b = ac.createBuffer(1, n, 16000), d = b.getChannelData(0); for (let i = 0; i < n; i++) d[i] = DEC[data[i + 1]];
    const s = ac.createBufferSource(); s.buffer = b; s.connect(this.snd.call); let t = this.next.get(id) || 0; const now = ac.currentTime; if (t < now + .02 || t > now + 2.5) t = now + .18; s.start(t); this.next.set(id, t + b.duration);
  }
  busy(id) { return (this.next.get(id) || 0) > (this.snd.ac?.currentTime || 0); }
}

// How loud each person is, read from the call itself.
export class Meters {
  constructor() { this.m = new Map(); this.buf = new Float32Array(512); }
  set(ac, id, stream) { const t = stream?.getAudioTracks()[0], o = this.m.get(id); if (o?.t === t) return; o?.s.disconnect(); this.m.delete(id); if (!t || !ac) return; const s = ac.createMediaStreamSource(new MediaStream([t])), a = ac.createAnalyser(); a.fftSize = 512; s.connect(a); this.m.set(id, { t, s, a, v: 0 }); }
  read(id) { const o = this.m.get(id); if (!o) return 0; o.a.getFloatTimeDomainData(this.buf); let s = 0; for (const x of this.buf) s += x * x; const r = Math.min(1, Math.sqrt(s / 512) * 7); o.v = r > o.v ? r : o.v * .86 + r * .14; return o.v; }
}
