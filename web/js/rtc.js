// Full-mesh WebRTC: video and voice go straight between players, never through the host.
// The lower player id always makes the offer, so there is never glare.
export class Mesh {
  constructor(net, onStream) { this.net = net; this.onStream = onStream; this.pcs = new Map(); this.ice = []; this.video = null; this.audio = null; this.hears = () => true; }
  setLocal(video, audio) {
    if (video) this.video = video; if (audio) this.audio = audio;
    for (const c of this.pcs.values()) this.attach(c);
  }
  tune(n) { this.n = n; for (const c of this.pcs.values()) this.limit(c); }
  attach(c) { c.v?.sender.replaceTrack(this.video).catch(() => {}); this.voice(c); this.limit(c); }
  // Each player only gets my voice while the rules let them hear me: mafia at night, the accused on trial, nobody once I am out.
  voice(c) { if (!c.a) return; const t = this.hears(c.id) ? this.audio : null; if (c.a.sender.track !== t) c.a.sender.replaceTrack(t).catch(() => {}); }
  gate() { for (const c of this.pcs.values()) this.voice(c); }
  limit(c) {
    const n = this.n || 4, s = c.v?.sender; if (!s) return;
    const p = s.getParameters(); if (!p.encodings?.length) return;
    p.encodings[0].maxBitrate = n <= 4 ? 900e3 : n <= 7 ? 450e3 : n <= 11 ? 220e3 : 110e3;
    p.encodings[0].scaleResolutionDownBy = n <= 7 ? 1 : n <= 11 ? 1.5 : 2;
    p.encodings[0].maxFramerate = n <= 7 ? 24 : 15;
    s.setParameters(p).catch(() => {});
  }
  sync(me, ids) {
    this.me = me;
    for (const id of this.pcs.keys()) if (!ids.includes(id)) this.drop(id);
    for (const id of ids) if (!this.pcs.has(id) && me < id) this.offer(id);
  }
  // Peers with no working direct path after a fair try. The caller asks the host to relay those.
  blocked(ids) { const now = Date.now(); this.born ??= new Map(); for (const id of this.born.keys()) if (!ids.includes(id)) this.born.delete(id);
    return ids.filter(id => { const ok = this.pcs.get(id)?.pc.connectionState === 'connected'; if (ok) { this.born.set(id, now); return false; } if (!this.born.has(id)) this.born.set(id, now); return now - this.born.get(id) > 7000; }); }
  direct(id) { return this.pcs.get(id)?.pc.connectionState === 'connected'; }
  drop(id) { this.pcs.get(id)?.pc.close(); this.pcs.delete(id); this.onStream(id, null); }
  make(id) {
    this.pcs.get(id)?.pc.close();
    const pc = new RTCPeerConnection({ iceServers: this.ice }), c = { pc, queue: [], id };
    this.pcs.set(id, c);
    const stream = new MediaStream();
    pc.ontrack = e => { stream.addTrack(e.track); this.onStream(id, stream); };
    pc.onicecandidate = e => e.candidate && this.tell(id, { ice: e.candidate });
    pc.onconnectionstatechange = () => {
      if (this.pcs.get(id) !== c) return;
      if (pc.connectionState === 'connected') this.limit(c);
      if (pc.connectionState === 'failed') { this.drop(id); if (this.me < id) setTimeout(() => !this.pcs.has(id) && this.offer(id), 2500); }
    };
    return c;
  }
  tell(to, data) { this.net.send({ t: 'rtc', to, data }); }
  async offer(id) {
    const c = this.make(id);
    c.v = c.pc.addTransceiver('video', { direction: 'sendrecv' }); c.a = c.pc.addTransceiver('audio', { direction: 'sendrecv' });
    this.attach(c);
    await c.pc.setLocalDescription(); this.tell(id, { sdp: c.pc.localDescription });
  }
  async signal(id, d) {
    try {
      if (d.sdp?.type === 'offer') {
        const c = this.make(id); await c.pc.setRemoteDescription(d.sdp);
        for (const t of c.pc.getTransceivers()) { t.direction = 'sendrecv'; c[t.receiver.track.kind === 'video' ? 'v' : 'a'] = t; }
        this.attach(c); await c.pc.setLocalDescription(); this.tell(id, { sdp: c.pc.localDescription }); await this.flush(c);
      } else {
        const c = this.pcs.get(id); if (!c) return;
        if (d.sdp) { await c.pc.setRemoteDescription(d.sdp); await this.flush(c); }
        else if (d.ice) c.pc.remoteDescription ? await c.pc.addIceCandidate(d.ice) : c.queue.push(d.ice);
      }
    } catch (e) { console.warn('[rtc]', e.message); }
  }
  async flush(c) { for (const i of c.queue.splice(0)) await c.pc.addIceCandidate(i).catch(() => {}); }
}
