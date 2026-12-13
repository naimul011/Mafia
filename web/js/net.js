// Socket with automatic seat recovery.
export class Net extends EventTarget {
  open(hello) {
    this.hello = hello;
    const ws = this.ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => ws.send(JSON.stringify(this.hello));
    ws.onmessage = e => {
      if (typeof e.data !== 'string') { const u = new Uint8Array(e.data); this.emit({ t: 'media', kind: u[0], id: String.fromCharCode(...u.subarray(1, 9)), data: u.subarray(9) }); return; }
      const m = JSON.parse(e.data);
      if (m.t === 'welcome') {
        this.seated = true; this.tries = 0; this.hello = { code: m.code, token: m.token };
        sessionStorage.seat = JSON.stringify(this.hello);
      }
      if (m.t === 'error' && m.text === 'expired') { this.forget(); this.emit({ t: 'expired' }); return; }
      this.emit(m);
    };
    ws.onclose = e => {
      if (ws !== this.ws || !this.seated) return;
      if (e.code === 4001) { this.emit({ t: 'replaced' }); return; }
      this.emit({ t: 'offline' });
      this.tries = (this.tries || 0) + 1;
      setTimeout(() => this.open(this.hello), Math.min(8000, 500 * 2 ** this.tries));
    };
  }
  emit(m) { this.dispatchEvent(new CustomEvent('msg', { detail: m })); }
  forget() { this.seated = false; delete sessionStorage.seat; }
  get up() { return this.ws?.readyState === 1; }
  send(d) { if (this.up) this.ws.send(JSON.stringify(d)); }
  voice(u) { if (this.up && this.ws.bufferedAmount < 120000) this.ws.send(u); }
  picture(buf) { if (!this.up || this.ws.bufferedAmount > 60000) return; const u = new Uint8Array(buf.byteLength + 1); u[0] = 4; u.set(new Uint8Array(buf), 1); this.ws.send(u); }
  async binary(kind, meta, blob) {
    if (!this.up || this.ws.bufferedAmount > 400000) return;      // slow link: skip, never pile up
    const j = new TextEncoder().encode(JSON.stringify(meta)), h = new Uint8Array(3);
    h[0] = kind; new DataView(h.buffer).setUint16(1, j.length, true);
    this.ws.send(await new Blob([h, j, blob]).arrayBuffer());
  }
}
