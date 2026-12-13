// Webcam -> background filter -> MediaPipe landmarks (positioning only) -> optional look composited INTO the outgoing video.
// The unfiltered camera picture never leaves this file: the table, the host's models and chat stills all use the filtered one.
// Everyone therefore sees a perfectly aligned mask without running any face model on remote video.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { fedora } from './props.js';

export const EMO = { neutral: '#9fb4c7', happy: '#ffd166', sad: '#5aa9ff', anger: '#ff4d4d', angry: '#ff4d4d', fear: '#b388ff', disgust: '#7bd88f', contempt: '#ff9f5a', surprise: '#5ef1e4' };
export const FACES = { f: null, async load() {
  const t = await (await fetch('vendor/mediapipe/canonical_face_model.obj')).text();
  this.f = t.split('\n').filter(l => l.startsWith('f ')).flatMap(l => l.trim().split(/\s+/).slice(1).map(s => parseInt(s) - 1));
} };
const W = 640, H = 480, SW = 256, SH = 256;
const canvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });

export const VIDEO = { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 }, facingMode: 'user' };

export class Face {
  constructor() {
    this.canvas = Object.assign(document.createElement('canvas'), { width: W, height: H });
    this.ctx = this.canvas.getContext('2d', { alpha: false });
    this.base = canvas(W, H); this.b = this.base.getContext('2d', { alpha: false });      // filtered, no mask
    this.fg = canvas(W, H); this.f = this.fg.getContext('2d'); this.tiny = canvas(40, 30); this.small = canvas(W / 4, H / 4);
    this.alpha = canvas(SW, SH); this.a = this.alpha.getContext('2d'); this.crop = canvas(256, 256); this.ring = []; this.seq = 0;
    // Clear is the default. Anyone who had chosen a mask that hides their face keeps it.
    this.style = localStorage.look || (['porcelain', 'gold'].includes(localStorage.mask) ? localStorage.mask : 'clear');
    this.hat = localStorage.fedora === '1'; this.bg = localStorage.bg || 'off';
    this.heat = 0; this.color = new THREE.Color(EMO.neutral); this.target = new THREE.Color(EMO.neutral);
    this.blinks = []; this.gaze = []; this.motion = []; this.found = false; this.visible = true;
  }
  async start(track) {
    this.stream = new MediaStream([track || (await navigator.mediaDevices.getUserMedia({ video: VIDEO })).getVideoTracks()[0]]);
    this.video = Object.assign(document.createElement('video'), { muted: true, playsInline: true, srcObject: this.stream });
    await this.video.play();
    if (!this.gl) { this.build(); }
    const { FaceLandmarker, FilesetResolver } = await import('mediapipe');
    this.contours ??= [...FaceLandmarker.FACE_LANDMARKS_CONTOURS].map(c => [c.start, c.end]);
    const files = this.files ??= await FilesetResolver.forVisionTasks('vendor/mediapipe/wasm');
    const make = d => FaceLandmarker.createFromOptions(files, { baseOptions: { modelAssetPath: 'vendor/mediapipe/face_landmarker.task', delegate: d },
      runningMode: 'VIDEO', numFaces: 1, outputFaceBlendshapes: true });
    this.gpu = true; this.lm = await make('GPU').catch(() => { this.gpu = false; return make('CPU'); });
    this.toCpu = async () => { this.gpu = false; const old = this.lm, cpu = await make('CPU').catch(() => null); if (cpu && this.on) { this.lm = cpu; old?.close(); } else cpu?.close(); }; this.t1 = performance.now(); this.ever = false;
    if (this.bg !== 'off') await this.loadSeg();
    this.on = true; this.loop();
    return this.canvas.captureStream(24).getVideoTracks()[0];
  }
  stop() { this.on = false; this.stream?.getTracks().forEach(t => t.stop()); this.lm?.close(); this.lm = null; }

  build() {
    const gl = this.gl = new THREE.WebGLRenderer({ alpha: true, antialias: true, premultipliedAlpha: true });
    gl.setSize(W, H, false); gl.toneMapping = THREE.ACESFilmicToneMapping;
    const sc = this.scene = new THREE.Scene();
    sc.environment = new THREE.PMREMGenerator(gl).fromScene(new RoomEnvironment(), .04).texture; sc.environmentIntensity = .55;
    this.cam = new THREE.OrthographicCamera(0, W, H, 0, -2000, 2000);
    const key = new THREE.DirectionalLight('#ffe0b0', 2.4); key.position.set(-200, 500, 600); sc.add(key);
    this.rim = new THREE.DirectionalLight('#ff3040', 2); this.rim.position.set(500, 100, 150); sc.add(this.rim);
    const g = this.geo = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(new Float32Array(478 * 3), 3).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.pos); g.setIndex(FACES.f);
    this.uni = { uT: { value: 0 }, uC: { value: this.color }, uH: { value: 0 }, uY: { value: new THREE.Vector2(0, 1) } };
    this.mats = {
      holo: new THREE.ShaderMaterial({ transparent: true, depthWrite: true, uniforms: this.uni,
        vertexShader: 'varying vec3 n; varying vec3 p; void main(){ n=normalize(normalMatrix*normal); p=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
        fragmentShader: `varying vec3 n; varying vec3 p; uniform float uT,uH; uniform vec3 uC; uniform vec2 uY;
          void main(){ float f=pow(1.-abs(n.z),1.6); float y=(p.y-uY.x)/(uY.y-uY.x);
            float scan=.5+.5*sin(p.y*1.5-uT*5.); float sweep=smoothstep(.06,0.,abs(fract(uT*.22)*1.4-.2-y));
            vec3 c=mix(uC,vec3(1.,.12,.1),uH*(.45+.35*sin(uT*(5.+9.*uH))));
            float a=.07+.42*f+.05*scan+.22*sweep; float l=.5+.8*max(0.,dot(n,normalize(vec3(-.4,.6,.7))));
            vec3 o=c*(l+f*.9+sweep); a=clamp(a,0.,.6); gl_FragColor=vec4(o*a,a); }`, premultipliedAlpha: true }),
      porcelain: new THREE.MeshPhysicalMaterial({ color: '#f3ede2', roughness: .22, clearcoat: 1, clearcoatRoughness: .12, side: THREE.DoubleSide }),
      gold: new THREE.MeshPhysicalMaterial({ color: '#e0a437', metalness: 1, roughness: .24, side: THREE.DoubleSide }),
    };
    this.mesh = new THREE.Mesh(g, this.mats.holo); this.mesh.frustumCulled = false; sc.add(this.mesh);
    this.wire = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ transparent: true, opacity: .2, blending: THREE.AdditiveBlending }));
    const seen = new Set(), e = []; for (let i = 0; i < FACES.f.length; i += 3) for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) {
      const x = FACES.f[i + a], y = FACES.f[i + b], k = x < y ? x * 1000 + y : y * 1000 + x; if (!seen.has(k)) { seen.add(k); e.push(x, y); } }
    this.wire.geometry.setAttribute('position', this.pos); this.wire.geometry.setIndex(e); this.wire.frustumCulled = false; sc.add(this.wire);
    this.head = new THREE.Group(); this.head.matrixAutoUpdate = false; sc.add(this.head);
    this.hatObj = fedora('#17171c', '#8e1f2b'); this.head.add(this.hatObj);
    // Invisible skull: hides the far side of the brim so the hat sits ON the head.
    const skull = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), new THREE.MeshBasicMaterial({ colorWrite: false, transparent: true }));
    // Draw order is mask, wire, skull, hat. The skull may hide the hat but can never hide the mask.
    this.mesh.renderOrder = -4; this.wire.renderOrder = -3; this.hatObj.traverse(o => { if (o.material) o.material.transparent = true; });
    skull.scale.set(.5, .72, .56); skull.position.set(0, -.02, -.46); skull.renderOrder = -2; this.head.add(skull);
  }
  setSignal(s) { if (!s) return; this.heat = s.heat / 100; this.target.set(EMO[s.emotion] || EMO.neutral); }

  loop() {
    if (!this.on) return;
    requestAnimationFrame(() => this.loop());
    const v = this.video, now = performance.now();
    if (v.readyState < 2 || v.currentTime === this.lastT) return;
    this.lastT = v.currentTime;
    const c = this.ctx, s = Math.max(W / v.videoWidth, H / v.videoHeight), dw = v.videoWidth * s, dh = v.videoHeight * s, ox = (W - dw) / 2, oy = (H - dh) / 2;
    this.map = { dw, dh, ox, oy }; this.backdrop(v, now, ox, oy, dw, dh);
    if (this.plain && this.style === 'clear' && !this.hat) { c.drawImage(this.base, 0, 0); return; }      // AI is off at this table: no face model at all
    let r; try { r = this.lm.detectForVideo(v, now); } catch { return; }
    const L = r.faceLandmarks[0]; this.found = !!L; if (L) this.ever = true;
    else if (this.gpu && !this.ever && now - this.t1 > 5000) this.toCpu();      // some phone GPUs run the model but never find a face
    const full = this.style === 'porcelain' || this.style === 'gold';
    // With an opaque mask and no face found, never leak the bare face into the video.
    if (!L && full) { c.fillStyle = '#0c0d12'; c.fillRect(0, 0, W, H); return; }
    c.drawImage(this.base, 0, 0);
    if (!L) return;
    this.L = L; this.measure(L, r.faceBlendshapes[0]?.categories, now);
    const a = this.pos.array; let y0 = 1e9, y1 = -1e9;
    for (let i = 0; i < 478; i++) { const y = H - (L[i].y * dh + oy); a[i * 3] = L[i].x * dw + ox; a[i * 3 + 1] = y; a[i * 3 + 2] = -L[i].z * dw; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    this.pos.needsUpdate = true; this.geo.computeVertexNormals();
    this.uni.uT.value = now / 1000; this.uni.uH.value += (this.heat - this.uni.uH.value) * .06; this.uni.uY.value.set(y0, y1); this.color.lerp(this.target, .06);
    this.rim.color.copy(this.color); this.wire.material.color.copy(this.color);
    if (this.style === 'trace') this.trace(c, a);
    if (!this.hat && ['clear', 'trace'].includes(this.style)) return;
    this.mesh.visible = !['clear', 'trace'].includes(this.style); this.wire.visible = this.style === 'holo'; if (this.mesh.visible) this.mesh.material = this.mats[this.style];
    for (const m of [this.mats.porcelain, this.mats.gold]) { m.emissive.setRGB(1, .05, .03); m.emissiveIntensity = this.uni.uH.value > .4 ? (this.uni.uH.value - .4) * (.8 + .5 * Math.sin(now / 90)) : 0; }
    this.placeHead(a); this.hatObj.visible = this.hat;
    this.gl.render(this.scene, this.cam); c.drawImage(this.gl.domElement, 0, 0, W, H);
  }
  trace(c, a) {      // hairlines on eyes, brows, lips and jaw; the face stays fully visible
    c.save(); c.strokeStyle = '#' + this.color.getHexString(); c.globalAlpha = .5 + .3 * this.uni.uH.value; c.lineWidth = 1.2; c.beginPath();
    for (const [i, j] of this.contours) { c.moveTo(a[i * 3], H - a[i * 3 + 1]); c.lineTo(a[j * 3], H - a[j * 3 + 1]); } c.stroke(); c.restore();
  }
  // ---------- background filter ----------
  async setBg(k) { this.bg = localStorage.bg = k; if (k !== 'off' && this.on) await this.loadSeg(); }
  async loadSeg() {
    if (this.seg || this.segFail) return;
    try { const { ImageSegmenter } = await import('mediapipe');
      this.seg = await ImageSegmenter.createFromOptions(this.files, { baseOptions: { modelAssetPath: 'vendor/mediapipe/selfie_segmenter.tflite', delegate: 'CPU' }, runningMode: 'VIDEO', outputConfidenceMasks: true, outputCategoryMask: false }); }
    catch (e) { this.segFail = true; console.warn('[background]', e.message); }
  }
  blurred(g, src, ox, oy, dw, dh) {      // downscale blur: also works in Safari, which lacks canvas filters
    const t = this.tiny.getContext('2d'), s = this.small.getContext('2d'); t.imageSmoothingQuality = s.imageSmoothingQuality = g.imageSmoothingQuality = 'high';
    s.drawImage(src, ox / 4, oy / 4, dw / 4, dh / 4); t.drawImage(this.small, 0, 0, 40, 30); s.drawImage(this.tiny, 0, 0, W / 4, H / 4); g.drawImage(this.small, 0, 0, W, H);
  }
  backdrop(v, now, ox, oy, dw, dh) {
    const g = this.b; if (this.bg === 'off') { g.drawImage(v, ox, oy, dw, dh); return; }
    let m = null;
    if (this.seg) try { this.seg.segmentForVideo(v, now, r => { const x = r.confidenceMasks[0], w = x.width, h = x.height; m = [x.getAsFloat32Array(), w, h]; if (this.alpha.width !== w || this.alpha.height !== h) { this.alpha.width = w; this.alpha.height = h; this.img = null; } this.img ??= this.a.createImageData(w, h);
      const d = this.img.data, q = m[0]; for (let i = 0; i < q.length; i++) { const p = Math.min(1, Math.max(0, (q[i] - .25) * 2)), o = i * 4 + 3; d[o] = d[o] * .35 + p * 255 * .65; } }); } catch { m = null; }
    if (!m) { this.blurred(g, v, ox, oy, dw, dh); return; }      // no cut-out yet: blur everything rather than show the room
    this.a.putImageData(this.img, 0, 0);
    const f = this.f; f.globalCompositeOperation = 'copy'; f.drawImage(this.alpha, ox, oy, dw, dh); f.globalCompositeOperation = 'source-in'; f.drawImage(v, ox, oy, dw, dh);
    if (this.bg === 'blur') this.blurred(g, v, ox, oy, dw, dh); else this.scene2d(g, now / 1000); g.drawImage(this.fg, 0, 0);
  }
  scene2d(g, t) {
    const grad = (a, b, y0 = 0, y1 = H) => { const x = g.createLinearGradient(0, y0, 0, y1); x.addColorStop(0, a); x.addColorStop(1, b); return x; };
    if (this.bg === 'city') { this.cityCv ??= canvas(W, H); if (this.cityOn) { g.drawImage(this.cityCv, 0, 0); } else { g.fillStyle = grad('#0b1022', '#3a2230'); g.fillRect(0, 0, W, H); } return; }
    if (this.bg === 'office') {      // lamp light through blinds
      g.fillStyle = grad('#2a1d16', '#0d0a0c'); g.fillRect(0, 0, W, H); g.save(); g.transform(1, -.12, 0, 1, 0, 40);
      for (let i = 0; i < 11; i++) { g.fillStyle = `rgba(242,180,90,${.17 + .03 * Math.sin(t * .7 + i)})`; g.fillRect(60, 12 + i * 30, W - 170, 15); } g.restore();
      g.fillStyle = 'rgba(0,0,0,.55)'; g.fillRect(W / 2 - 6, 0, 12, H); return; }
    const r = g.createRadialGradient(W / 2, H * .35, 20, W / 2, H * .4, W * .6); r.addColorStop(0, '#33384e'); r.addColorStop(1, '#07080f'); g.fillStyle = r; g.fillRect(0, 0, W, H);
  }
  feedCity(src) {      // the live skyline, copied straight after it is drawn
    if (!this.on || this.bg !== 'city') return; const c = this.cityCv ??= canvas(W, H), s = Math.max(W / src.width, H / src.height);
    const q = c.getContext('2d'); q.drawImage(src, (W - src.width * s) / 2, (H - src.height * s) / 2, src.width * s, src.height * s); q.fillStyle = 'rgba(6,8,18,.25)'; q.fillRect(0, 0, W, H); this.cityOn = true;
  }
  placeHead(a) {
    const P = i => new THREE.Vector3(a[i * 3], a[i * 3 + 1], a[i * 3 + 2]);
    const l = P(234), r = P(454), top = P(10), chin = P(152), x = r.clone().sub(l), w = x.length(); x.normalize();
    const y = top.clone().sub(chin).normalize(), z = x.clone().cross(y).normalize(); y.copy(z).cross(x);
    const o = l.add(r).multiplyScalar(.5).lerp(top, .35);
    this.head.matrix.makeBasis(x.multiplyScalar(w), y.multiplyScalar(w), z.multiplyScalar(w)).setPosition(o); this.head.matrixWorldNeedsUpdate = true;
  }
  measure(L, B, now) {
    if (!B) return; const b = Object.fromEntries(B.map(x => [x.categoryName, x.score]));
    const shut = (b.eyeBlinkLeft + b.eyeBlinkRight) / 2;
    if (shut > .5 && !this.shut) this.blinks.push(now); this.shut = shut > (this.shut ? .3 : .5);
    this.blinks = this.blinks.filter(t => now - t < 20000); this.t0 ??= now;
    const g = [b.eyeLookOutLeft - b.eyeLookInLeft, b.eyeLookUpLeft - b.eyeLookDownLeft];
    if (this.lg && !this.shut) this.gaze.push([now, Math.hypot(g[0] - this.lg[0], g[1] - this.lg[1])]); this.lg = g;
    const w = Math.hypot(L[454].x - L[234].x, L[454].y - L[234].y) || 1;
    if (this.ln) this.motion.push([now, Math.hypot(L[1].x - this.ln.x, L[1].y - this.ln.y) / w]); this.ln = { ...L[1] };
    const pair = k => [b[k + 'Left'] || 0, b[k + 'Right'] || 0], avg = k => (pair(k)[0] + pair(k)[1]) / 2, gap = k => Math.abs(pair(k)[0] - pair(k)[1]);
    this.bs = { press: avg('mouthPress'), smile: avg('mouthSmile'), squint: avg('eyeSquint'), brow: Math.max(avg('browDown'), (b.browInnerUp || 0) * .8), chin: b.mouthShrugLower || 0, asym: (gap('mouthSmile') + gap('browDown') + gap('mouthFrown') + gap('browOuterUp')) / 2 };
    for (const k of ['gaze', 'motion']) this[k] = this[k].filter(x => now - x[0] < 3000);
  }
  live() {
    const m = a => a.length ? a.reduce((s, x) => s + x[1], 0) / a.length : 0, span = Math.min(20000, Math.max(5000, performance.now() - (this.t0 ?? performance.now())));
    return { blink: this.blinks.length * 60000 / span, gaze: m(this.gaze) * 4, head: m(this.motion) * 4, ...this.bs };
  }
  // Keeps the last few analysed moments, so a trigger gets the exact frame that caused it rather than the next one.
  keep() {
    if (!this.L || !this.found) return null;
    let x0 = 1, x1 = 0, y0 = 1, y1 = 0; for (const p of this.L) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y); }
    const { dw, dh, ox, oy } = this.map, s = Math.max((x1 - x0) * dw, (y1 - y0) * dh) * 1.9, cx = (x0 + x1) / 2 * dw + ox, cy = (y0 + y1) / 2 * dh + oy;
    const m = this.ring.length < 6 ? { face: canvas(384, 384), pub: canvas(400, 300) } : this.ring.shift(), k = m.face.getContext('2d');
    k.fillStyle = '#000'; k.fillRect(0, 0, 384, 384); k.drawImage(this.base, cx - s / 2, cy - s * .55, s, s, 0, 0, 384, 384);
    m.pub.getContext('2d').drawImage(this.canvas, 0, 0, 400, 300); m.seq = ++this.seq; m.mesh = this.L; this.ring.push(m); return m;
  }
  // The host only needs a closer look when the face moves. A calm face is sent far less often.
  calm() { const n = Object.values(this.bs || {}), o = this.sentBs; const d = o ? n.reduce((s, v, i) => s + Math.abs(v - o[i]), 0) : 9; this.sentBs_ = n; return d < .16; }
  async frame() {      // small crop for the always-on models; goes only to the host
    const m = this.keep(); if (!m) return null; this.sentBs = this.sentBs_; this.crop.getContext('2d').drawImage(m.face, 0, 0, 256, 256);
    return [m.seq, await new Promise(r => this.crop.toBlob(r, 'image/jpeg', .8))];
  }
  async moment(seq) {      // a trigger asked for this one
    const m = seq && this.ring.find(x => x.seq === seq) || this.keep(); if (!m) return null;
    const photo = m.pub.toDataURL('image/jpeg', .72).split(',')[1], mesh = this.meshData(m.mesh);
    return { photo, mesh, seq: m.seq, blob: await new Promise(r => m.face.toBlob(r, 'image/jpeg', .88)) };
  }
  meshData(lm) {
    const v = this.video, L = lm.slice(0, 468), asp = v.videoHeight / v.videoWidth, m = [0, 0, 0];
    for (const p of L) { m[0] += p.x / 468; m[1] += p.y * asp / 468; m[2] += p.z / 468; }
    const q = L.flatMap(p => [p.x - m[0], -(p.y * asp - m[1]), -(p.z - m[2])]), k = 32000 / Math.max(...q.map(Math.abs));
    const u = new Uint8Array(Int16Array.from(q, x => x * k).buffer); let s = ''; for (const b of u) s += String.fromCharCode(b); return btoa(s);
  }
}
