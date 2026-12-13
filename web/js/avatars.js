// Procedural 3D characters. One shared WebGL renderer draws every head, then blits into each tile.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { fedora, std } from './props.js';

const W = 400, H = 300, COLS = 4, V = (x, y, z) => new THREE.Vector3(x, y, z);
const LOOKS = {
  Vinnie: { skin: '#d9a07a', hat: 'cap', hatc: '#4a4238', nose: 1.35, jaw: 1.14, brow: 1.5, hair: '#2a211c' },
  Dolores: { skin: '#e9b795', hair: '#b5402c', style: 'big', lips: '#c2183c', lashes: 1, pearls: 1 },
  'Professor Kline': { skin: '#c99a78', hair: '#8d8f94', style: 'sides', glasses: 'round', stache: '#8d8f94', bow: 1 },
  Roxy: { skin: '#8a5638', hair: '#15100f', style: 'bob', lips: '#b3122e', lashes: 1, pearls: 1 },
  Sal: { skin: '#e2ab88', hat: 'chef', nose: 1.25, stache: '#2b211b', hair: '#2b211b', jaw: 1.1 },
  Nadia: { skin: '#e6bd9f', hat: 'fedora', hatc: '#23262f', hair: '#1c1a1d', style: 'bob', lips: '#8f2f3a', lashes: 1 },
  'Father Tom': { skin: '#e0b090', hair: '#e8e6e0', style: 'short', collar: 1, brow: 1.2 },
  Mickey: { skin: '#b98055', hair: '#0f0d0d', style: 'slick', stache: '#0f0d0d', thin: 1 },
  Edith: { skin: '#ecc7ae', hair: '#dcdce2', style: 'bun', glasses: 'round', pearls: 1, jaw: .92 },
};
const pick = (a, n) => a[n % a.length], hash = s => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
function look(name) {
  if (LOOKS[name]) return LOOKS[name];
  const h = hash(name);
  return { skin: pick(['#e9b795', '#d9a07a', '#b98055', '#8a5638', '#6b4129', '#ecc7ae'], h), hair: pick(['#1a1512', '#4a2f1f', '#8b5a2b', '#c9a05a', '#8d8f94', '#9c3b22'], h >>> 3),
    style: pick(['short', 'bob', 'slick', 'big', 'bun', 'sides'], h >>> 6), hat: pick([null, 'fedora', null, 'cap', null], h >>> 9), hatc: pick(['#3a3d48', '#5a4632', '#2f3b35', '#4a2530'], h >>> 11),
    glasses: pick([null, null, 'round', null], h >>> 13), stache: pick([null, null, null, '#2a211c'], h >>> 15), nose: 1 + ((h >>> 4) % 5) / 12, jaw: .94 + ((h >>> 7) % 5) / 25 };
}
// brow height, brow tilt (+ = angry), lid openness, smile, mouth open
const FACE = { neutral: [0, 0, 1, .05, 0], happy: [.03, -.05, .82, .85, .18], angry: [-.07, .42, .78, -.5, .05], anger: [-.07, .42, .78, -.5, .05], fear: [.09, -.38, 1.28, -.35, .22],
  surprise: [.14, -.08, 1.35, 0, .6], sad: [.02, -.42, .72, -.75, 0], contempt: [0, .12, .7, .3, 0], disgust: [-.04, .25, .65, -.6, .08], sleep: [-.01, -.05, 0, 0, .03] };

function head(name, accent) {
  const L = look(name), g = new THREE.Group(), neck = new THREE.Group(), skin = std(L.skin, .58), hair = std(L.hair, .7), add = (p, m, x = 0, y = 0, z = 0, par = neck) => { m.position.set(x, y, z); par.add(m); return m; };
  const mk = (geo, mat) => new THREE.Mesh(geo, mat), ball = (r, m, s = [1, 1, 1], seg = 24) => { const o = mk(new THREE.SphereGeometry(r, seg, seg), m); o.scale.set(...s); return o; };
  const skull = mk(new THREE.SphereGeometry(1, 96, 80), skin), p = skull.geometry.attributes.position, jaw = L.jaw || 1;
  const surf = (x, y) => Math.sqrt(Math.max(0, 1 - x * x / .72 - y * y / 1.32)) * .86;
  for (let i = 0; i < p.count; i++) { let x = p.getX(i), y = p.getY(i), z = p.getZ(i); const t = Math.max(0, -y); p.setXYZ(i, x * .85 * (1 - .26 * t * t * (2 - jaw)) * (y < 0 ? 1 + (jaw - 1) * t : 1), y * 1.15, z * .88 * (1 + .05 * t)); }
  skull.geometry.computeVertexNormals(); neck.add(skull);
  for (const s of [-1, 1]) add(0, ball(.19, skin, [.5, 1, .8]), s * .85, -.02, -.02);
  const n = L.nose || 1; add(0, ball(.145 * n, skin, [.9, .82, 1.05]), 0, -.16, .90); add(0, ball(.1, skin, [.75, 2.2, .9]), 0, .03, .85);
  const eyes = [], lids = [], brows = [], white = std('#f6f2ea', .18), lidm = std(new THREE.Color(L.skin).multiplyScalar(.82), .6);
  for (const s of [-1, 1]) {
    const e = new THREE.Group(); e.position.set(s * .31, .13, .70); neck.add(e); e.add(ball(.165, white));
    const look = new THREE.Group(); e.add(look); add(0, ball(.085, std(pick(['#3d2817', '#2f5d50', '#34618f', '#4a3a22'], hash(name) >>> 2), .15), [1, 1, .4]), 0, 0, .138, look); add(0, ball(.045, std('#050505', .05), [1, 1, .4]), 0, 0, .163, look); add(0, ball(.017, new THREE.MeshBasicMaterial({ color: '#fff' })), .03, .035, .178, look);
    eyes.push(look);
    const up = mk(new THREE.SphereGeometry(.178, 24, 14, 0, Math.PI * 2, 0, Math.PI / 2), lidm); e.add(up);
    const lo = mk(new THREE.SphereGeometry(.176, 24, 14, 0, Math.PI * 2, 0, Math.PI / 2), lidm); lo.rotation.x = Math.PI + .62; e.add(lo);
    if (L.lashes) { const la = mk(new THREE.TorusGeometry(.18, .014, 6, 20, Math.PI), std('#0b0909')); la.rotation.x = Math.PI / 2; up.add(la); }
    lids.push(up);
    const b = mk(new THREE.CapsuleGeometry(.034 * (L.brow || 1), .25, 4, 10), hair); b.rotation.z = Math.PI / 2; const bg = new THREE.Group(); bg.add(b); bg.position.set(s * .31, .40, .80); bg.s = s; neck.add(bg); brows.push(bg);
  }
  // Mouth: a live strip geometry, so it can smile, frown and talk.
  const N = 15, dark = mk(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ color: '#2a0709', side: 2 })), teeth = mk(new THREE.BufferGeometry(), std('#f3ece0', .3, { side: 2 })), lipm = std(L.lips || new THREE.Color(L.skin).multiply(new THREE.Color('#c97b74')), L.lips ? .25 : .55, { side: 2 }), lu = mk(new THREE.BufferGeometry(), lipm), ll = mk(new THREE.BufferGeometry(), lipm);
  const idx = []; for (let i = 0; i < N - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  for (const m of [dark, teeth, lu, ll]) { m.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 6), 3)); m.geometry.setIndex(idx); m.frustumCulled = false; neck.add(m); }
  const strip = (m, A, B, off) => { const a = m.geometry.attributes.position; for (let i = 0; i < N; i++) { for (const [j, q] of [[0, A[i]], [1, B[i]]]) a.setXYZ(i * 2 + j, q[0], q[1], surf(q[0], q[1]) + off); } a.needsUpdate = true; m.geometry.computeVertexNormals(); };
  const mouth = (smile, open, skew) => {
    const w = .30 + .07 * smile - .09 * open, up = [], lo = [], uo = [], lw = [], th = [];
    for (let i = 0; i < N; i++) { const u = i / (N - 1) * 2 - 1, x = u * w, arch = 1 - u * u, c = -.50 + smile * .12 * (u * u - .45) + skew * .07 * u, o = open * .17 * Math.pow(arch, .6);
      up.push([x, c + o * .45]); lo.push([x, c - o]); uo.push([x, c + o * .45 + .05 * arch + .01]); lw.push([x, c - o - .062 * arch - .008]); th.push([x * .94, c + o * .45 - Math.min(.065, o * .8)]); }
    strip(dark, up, lo, .03); strip(teeth, up, th, .036); strip(lu, uo, up, .055); strip(ll, lo, lw, .06); dark.visible = teeth.visible = open > .03;
  };
  // Hair grows out of the skull shape itself, above a hairline that is high in front and low at the back.
  const st = L.style, sm = (a, b, x) => { const k = Math.min(1, Math.max(0, (x - a) / (b - a))); return k * k * (3 - 2 * k); };
  const hairCap = (vol, front = .60) => { const geo = skull.geometry.clone(), q = geo.attributes.position; for (let i = 0; i < q.count; i++) { const x = q.getX(i), y = q.getY(i), z = q.getZ(i), line = -.45 + (front + .45) * sm(-.12, .62, z), k = .95 + (vol - .95) * sm(line - .03, line + .05, y); q.setXYZ(i, x * k, y * (1 + (k - 1) * 1.25), z * k); } geo.computeVertexNormals(); add(0, mk(geo, hair)); };
  if (st === 'short') hairCap(1.07); if (st === 'slick') hairCap(1.06, .52); if (!st && !L.hat) hairCap(1.05);
  if (L.hat && !st) hairCap(1.03, .7);
  if (st === 'sides') for (const s of [-1, 1]) add(0, ball(.34, hair, [.5, 1, 1.35]), s * .77, .22, -.2);
  if (st === 'bob') { hairCap(1.11, .56); for (const s of [-1, 1]) add(0, ball(.46, hair, [.52, 1.75, 1.15]), s * .84, -.18, -.12); add(0, ball(.8, hair, [1.05, 1.1, .7]), 0, -.05, -.5); }
  if (st === 'big') { hairCap(1.08, .55); const r = hash(name); for (let i = 0; i < 26; i++) { const a = i * 2.4, y = 1.15 - i * .062, q = .92 + .12 * Math.sin(i * 3 + r), z = Math.sin(a) * q * .8 - .28; if (z > .35 && y < .75) continue; add(0, ball(.34, hair, [1, 1, 1], 14), Math.cos(a) * q * .93, y, z); } }
  if (st === 'bun') { hairCap(1.08, .58); add(0, ball(.34, hair), 0, 1.30, -.22); }
  if (L.stache) for (const s of [-1, 1]) { const m = add(0, ball(.15, std(L.stache, .8), [1.25, L.thin ? .18 : .5, .4]), s * .15, -.335, .83); m.rotation.z = -s * .22; }
  if (L.glasses) { const f = std('#17130f', .3, { metalness: .5 }); for (const s of [-1, 1]) { add(0, mk(new THREE.TorusGeometry(.235, .02, 8, 36), f), s * .31, .12, .90); const gl = mk(new THREE.CircleGeometry(.23, 30), new THREE.MeshPhysicalMaterial({ color: '#cfe6ff', transparent: true, opacity: .13, roughness: .05 })); add(0, gl, s * .31, .12, .895); } const br = mk(new THREE.CylinderGeometry(.016, .016, .16), f); br.rotation.z = Math.PI / 2; add(0, br, 0, .15, .92); }
  if (L.hat === 'fedora') { const f = fedora(L.hatc || '#23262f', accent); f.scale.setScalar(1.98); add(0, f, 0, .56, -.02); f.rotation.x = -.06; }
  if (L.hat === 'cap') { const m = std(L.hatc, .95); add(0, ball(.97, m, [.98, .42, 1.05]), 0, .80, -.04); const b = add(0, ball(.56, m, [1.1, .09, .85]), 0, .70, .82); b.rotation.x = .22; }
  if (L.hat === 'chef') { const m = std('#f5f3ee', .9); add(0, mk(new THREE.CylinderGeometry(.80, .78, .46, 40), m), 0, .98, -.04); for (let i = 0; i < 8; i++) add(0, ball(.46, m, [1, .85, 1], 18), Math.cos(i * .785) * .46, 1.38, Math.sin(i * .785) * .46 - .04); }
  // Body
  const suit = std(new THREE.Color(accent).lerp(new THREE.Color('#0d0e14'), .86), .85), body = new THREE.Group(); g.add(body);
  add(0, mk(new THREE.CylinderGeometry(.34, .42, .7, 24), skin), 0, -1.25, -.1, body); const sh = ball(1, suit, [1.62, .86, .8], 36); add(0, sh, 0, -2.22, -.12, body);
  if (!L.collar) { for (const s of [-1, 1]) { const c = mk(new THREE.ConeGeometry(.25, .52, 4), std('#e9e5dc', .7)); c.scale.z = .35; c.rotation.set(.1, 0, s * .95); add(0, c, s * .24, -1.52, .46, body); } if (!L.bow && !L.pearls) { const t = mk(new THREE.ConeGeometry(.15, .9, 4), std(accent, .5)); t.scale.z = .4; add(0, t, 0, -1.92, .68, body); } }
  else { const c = mk(new THREE.CylinderGeometry(.43, .47, .25, 32), std('#15151a')); add(0, c, 0, -1.40, -.08, body); add(0, mk(new THREE.BoxGeometry(.25, .17, .06), std('#fff')), 0, -1.40, .37, body); }
  if (L.bow) for (const s of [-1, 1]) { const c = mk(new THREE.ConeGeometry(.16, .28, 12), std(accent, .5)); c.rotation.z = s * Math.PI / 2; add(0, c, s * .14, -1.50, .55, body); }
  if (L.pearls) for (let i = 0; i < 13; i++) { const a = Math.PI * (i / 12); add(0, ball(.062, std('#f7f1e6', .15), [1, 1, 1], 12), Math.cos(a) * .48, -1.45 - Math.sin(a) * .22, .16 + Math.sin(a) * .42, body); }
  g.add(neck); const seed = hash(name) % 100;
  const cur = [...FACE.neutral]; let next = 1 + Math.random() * 3, blink = 0, gx = 0, gy = 0, tx = 0, ty = 0, tg = 0;
  g.animate = (t, dt, a) => {
    const f = FACE[a.sleep ? 'sleep' : a.mood] || FACE.neutral, k = 1 - Math.exp(-dt * 7); for (let i = 0; i < 5; i++) cur[i] += (f[i] - cur[i]) * k;
    if (t > next) { blink = 1; next = t + (a.heat > 55 ? .7 : 2) + Math.random() * 3; } blink = Math.max(0, blink - dt * 6);
    if (t > tg) { tg = t + .5 + Math.random() * (a.heat > 55 ? .7 : 2.6); tx = (Math.random() - .5) * .6; ty = (Math.random() - .5) * .25; } gx += (tx - gx) * k * 2; gy += (ty - gy) * k * 2;
    const open = Math.max(0, cur[2] * (1 - Math.sin(blink * Math.PI))); lids.forEach(l => l.rotation.x = 1.25 - open * 1.25 + gy * .4); eyes.forEach(e => e.rotation.set(-gy, gx, 0));
    brows.forEach(b => { b.position.y = .40 + cur[0] + (a.talk ? .025 * Math.sin(t * 5) : 0); b.rotation.z = b.s * cur[1]; });
    const talk = a.talk ? Math.abs(Math.sin(t * 11) * .6 + Math.sin(t * 17.3) * .4) * .6 : 0; mouth(cur[3], Math.min(.9, cur[4] + talk), a.mood === 'contempt' ? 1 : 0);
    const q = t + seed, e = a.talk ? 1 : .35; neck.rotation.set((a.sleep ? .28 : 0) + Math.sin(q * 1.1) * .03 + e * Math.sin(q * 3.1) * .05, Math.sin(q * .6) * .13 + gx * .25, Math.sin(q * .83) * .04 * (1 + e) + (a.sleep ? .16 : 0));
    neck.position.y = Math.sin(q * 1.6) * .012; body.scale.y = 1 + Math.sin(q * 1.6) * .006; g.position.x = a.heat > 70 && !a.sleep ? Math.sin(t * 45) * .007 : 0;
  };
  return g;
}

export class Avatars {
  constructor() {
    const gl = this.gl = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true }); gl.autoClear = false; this.rows = 0; this.grid(1); gl.toneMapping = THREE.ACESFilmicToneMapping;
    this.sc = new THREE.Scene(); this.sc.environment = new THREE.PMREMGenerator(gl).fromScene(new RoomEnvironment(), .04).texture; this.sc.environmentIntensity = .28;
    this.cam = new THREE.PerspectiveCamera(27, W / H, .1, 50); this.cam.position.set(0, -.08, 7.2); this.cam.lookAt(0, -.30, 0);
    this.key = new THREE.DirectionalLight('#ffd9a0', 3); this.key.position.set(-2.5, 4, 4); this.rim = new THREE.DirectionalLight('#fff', 4); this.rim.position.set(3.5, 1.5, -2.5); this.sc.add(this.key, this.rim);
    this.heads = new Map(); this.turn = 0;
    this.msc = new THREE.Scene(); this.msc.add(new THREE.HemisphereLight('#ffe9c8', '#12203a', 1.4)); const l = new THREE.DirectionalLight('#fff', 2.2); l.position.set(-1, 1, 2); this.msc.add(l); this.mcam = new THREE.PerspectiveCamera(30, W / H, .1, 20); this.mcam.position.z = 4.4;
  }
  get(id, name, color) { let h = this.heads.get(id); if (!h || h.key !== name + color) { if (h) this.free(h); h = head(name, color); h.key = name + color; h.tint = new THREE.Color(color); h.visible = false; this.sc.add(h); this.heads.set(id, h); } return h; }
  free(h) { this.sc.remove(h); h.traverse(o => { o.geometry?.dispose(); o.material?.dispose?.(); }); }
  prune(ids) { for (const [id, h] of this.heads) if (!ids.includes(id)) { this.free(h); this.heads.delete(id); } }
  // Everything is drawn into one atlas per frame and then copied out cell by cell.
  grid(n) { const rows = Math.max(1, Math.ceil(n / COLS)); if (rows !== this.rows) { this.rows = rows; this.gl.setSize(COLS * W, rows * H, false); } this.gl.setScissorTest(false); this.gl.clear(); this.gl.setScissorTest(true); }
  cell(i, scene, cam) { const x = (i % COLS) * W, y = (this.rows - 1 - Math.floor(i / COLS)) * H; this.gl.setViewport(x, y, W, H); this.gl.setScissor(x, y, W, H); this.gl.render(scene, cam); }
  blit(i, ctx, x = 0, y = 0, w = ctx.canvas.width, h = ctx.canvas.height) { ctx.drawImage(this.gl.domElement, (i % COLS) * W, Math.floor(i / COLS) * H, W, H, x, y, w, h); }
  face(i, h, sleep) { h.visible = true; this.key.color.set(sleep ? '#6f8fff' : '#ffd9a0'); this.key.intensity = sleep ? .9 : 3; this.rim.color.copy(h.tint); this.cell(i, this.sc, this.cam); h.visible = false; }
  /** list: [{id,name,color,ctx,mood,talk,heat,sleep}]; scan: optional 2D context for the dossier turntable */
  draw(list, t, dt, scan) {
    const n = list.length + 1; this.grid(n);
    list.forEach((a, i) => { const h = this.get(a.id, a.name, a.color); h.animate(t, dt, a); this.face(i, h, a.sleep); });
    if (scan && this.scan) { this.scan.rotation.set(Math.sin(t * .7) * .12, Math.sin(t * .9) * .85, 0); this.cell(n - 1, this.msc, this.mcam); }
    list.forEach((a, i) => { a.ctx.clearRect(0, 0, a.ctx.canvas.width, a.ctx.canvas.height); this.blit(i, a.ctx); });
    if (scan && this.scan) { scan.clearRect(0, 0, scan.canvas.width, scan.canvas.height); this.blit(n - 1, scan); }
  }
  /** Still portraits for the result card. */
  portraits(ps) { this.grid(ps.length); ps.forEach((p, i) => { const h = this.get(p.id, p.look || p.name, p.color); h.animate(1, 3, { mood: p.alive ? 'happy' : 'sad', heat: 0 }); this.face(i, h, false); }); return ps.map((_, i) => { const c = document.createElement('canvas'); c.width = W; c.height = H; this.blit(i, c.getContext('2d')); return c; }); }
  /** Turntable of a captured face mesh for the dossier. */
  setScan(mesh, faces, color) {
    if (this.scan) { this.msc.remove(this.scan); this.scan.traverse(o => o.geometry?.dispose()); this.scan = null; } if (!mesh?.v || !faces?.length) return;
    const b = Uint8Array.from(atob(mesh.v), c => c.charCodeAt(0)); const q = new Int16Array(b.buffer, 0, b.length >> 1); if (q.length % 3) return; const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(q, x => x / 32000), 3)); g.setIndex(faces); g.computeVertexNormals(); this.scan = new THREE.Group();
    this.scan.add(new THREE.Mesh(g, std('#cfc6b4', .5, { side: 2 })), new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, wireframe: true, transparent: true, opacity: .28 }))); this.msc.add(this.scan);
  }
}
