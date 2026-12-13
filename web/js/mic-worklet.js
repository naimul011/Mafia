// Turns the microphone into 20 ms frames at 16 kHz, whatever the device runs at.
class Frames extends AudioWorkletProcessor {
  constructor() { super(); this.step = sampleRate / 16000; this.pos = 0; this.sum = 0; this.n = 0; this.out = new Float32Array(320); this.i = 0; }
  process([input]) {
    const x = input[0]; if (!x) return true;
    for (let k = 0; k < x.length; k++) {      // averaging over each output step doubles as the low-pass filter
      this.sum += x[k]; this.n++; this.pos++;
      if (this.pos >= this.step) { this.pos -= this.step; this.out[this.i++] = this.sum / this.n; this.sum = this.n = 0; if (this.i === 320) { this.port.postMessage(this.out, [this.out.buffer]); this.out = new Float32Array(320); this.i = 0; } }
    }
    return true;
  }
}
registerProcessor('frames', Frames);
