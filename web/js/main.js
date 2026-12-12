import { Net } from './net.js';
import { Mesh } from './rtc.js';
import { Face, FACES, EMO } from './face.js';
import { Avatars } from './avatars.js';
import { City } from './city.js';
import { Sound } from './audio.js';
import { recap } from './card.js';

const $ = s => document.querySelector(s), body = document.body;
const el = (tag, cls = '', text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const net = new Net(), snd = new Sound(), city = new City($('#city')), av = new Avatars(), face = new Face(), mesh = new Mesh(net, onStream);
let S = null, me = null, end = 0, tiles = new Map(), signals = {}, streams = new Map(), localTrack = null, lastKey = '', flameFaces = [], talking = new Map(), seen = new Set();
await FACES.load();
fetch('api/health').then(r => r.json()).then(h => { mesh.ice = h.ice; if (h.flame) fetch('api/flame-faces').then(r => r.json()).then(d => flameFaces = d.f); });

export const ROLES = {
  mafia: { n: 'Mafia', c: '#b3172b', t: 'Each night, choose someone to remove. By day, lie beautifully.', s: '<path d="M6 66c14 11 74 11 88 0-5-6-13-7-18-10L70 24c-4-8-13-1-20-1s-16-7-20 1l-6 32c-5 3-13 4-18 10z"/><path d="M27 46h46l2 10H25z" fill="#1a1410"/>' },
  detective: { n: 'Detective', c: '#1f5f8b', t: 'Each night, learn whether one player is mafia. Choose when to speak up.', s: '<path fill-rule="evenodd" d="M42 12a30 30 0 1 0 17 55l20 21 9-9-20-21A30 30 0 0 0 42 12zm0 11a19 19 0 1 1 0 38 19 19 0 0 1 0-38z"/>' },
  doctor: { n: 'Doctor', c: '#1f7a56', t: 'Each night, protect one player. You cannot pick the same person twice in a row.', s: '<path fill-rule="evenodd" d="M35 22v-6q0-6 6-6h18q6 0 6 6v6h19q6 0 6 6v50q0 6-6 6H16q-6 0-6-6V28q0-6 6-6zm8 0h14v-4H43zm0 15v10H33v13h10v10h14V60h10V47H57V37z"/>' },
  villager: { n: 'Villager', c: '#8a5a1c', t: 'No powers. Just your eyes, your voice and one vote. Find the liars.', s: '<path fill-rule="evenodd" d="M50 10 8 46h10v42h64V46h10zM42 88V62h16v26zM27 50h12v12H27zm34 0h12v12H61z"/>' } };
const PHASES = { lobby: 'The table', reveal: 'Your role', night: 'Night', dawn: 'Dawn', discuss: 'Discussion', vote: 'Nominations', defense: 'On trial', judge: 'The verdict', verdict: 'The verdict', over: 'Game over' };
const AU = { AU1: 'Inner brow', AU2: 'Outer brow', AU4: 'Brow lowered', AU5: 'Eyes widened', AU6: 'Cheeks raised', AU7: 'Lids tight', AU9: 'Nose wrinkle', AU10: 'Upper lip', AU11: 'Nose fold', AU12: 'Smile', AU13: 'Sharp smile', AU14: 'Dimpler', AU15: 'Lip corners down', AU16: 'Lower lip', AU17: 'Chin raised', AU18: 'Pucker', AU19: 'Tongue', AU20: 'Lips stretched', AU22: 'Lips funnelled', AU23: 'Lips tight', AU24: 'Lips pressed', AU25: 'Lips parted', AU26: 'Jaw dropped', AU27: 'Mouth wide', AU32: 'Lip bite', AU38: 'Nostrils flared', AU39: 'Nostrils tight' };
const EMN = { happy: 'Happy', sad: 'Sad', anger: 'Angry', angry: 'Angry', fear: 'Afraid', disgust: 'Disgusted', contempt: 'Smug', surprise: 'Surprised', neutral: 'Calm' };
const P = id => S?.players.find(p => p.id === id), toast = t => { const e = $('#toast'); e.textContent = t; e.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => e.classList.remove('on'), 3200); };

// ---------- joining ----------
if (/Android/.test(navigator.userAgent) && !window.MafiaApp) { $('#app').hidden = false; $('#openapp').onclick = () => location.href = `intent://${location.host}${location.pathname}${location.search}#Intent;scheme=mafia;package=party.mafia.table;S.browser_fallback_url=${encodeURIComponent(location.origin + '/Mafia.apk')};end`; }
const url = new URL(location.href); $('#code').value = (url.searchParams.get('t') || '').slice(0, 5); $('#name').value = localStorage.name_ || ''; $('#email').value = localStorage.email_ || '';
$('#join').onsubmit = e => { e.preventDefault(); snd.unlock(); $('#err').textContent = ''; $('#go').disabled = true; localStorage.name_ = $('#name').value; localStorage.email_ = $('#email').value; sessionStorage.cam = $('#usecam').checked ? '1' : '';
  net.open({ name: $('#name').value, email: $('#email').value, code: $('#code').value }); };
if (sessionStorage.seat) { net.seated = true; net.open(JSON.parse(sessionStorage.seat)); addEventListener('pointerdown', () => snd.unlock(), { once: true }); }
net.addEventListener('msg', ({ detail: m }) => (on[m.t] || (() => {}))(m));

const on = {
  welcome(m) { me = m.id; asked = []; relaying = false; body.dataset.screen = 'room'; $('#go').disabled = false; mesh.me = me; for (const id of [...mesh.pcs.keys()]) mesh.drop(id);
    const u = new URL(location.href); u.searchParams.set('t', m.code); history.replaceState(null, '', u); if (!localTrack) { if (sessionStorage.cam) camera(true); } else net.send({ t: 'cam', on: true }); },
  error(m) { $('#err').textContent = m.text; $('#go').disabled = false; if (body.dataset.screen === 'room') toast(m.text); },
  expired() { body.dataset.screen = 'door'; S = null; $('#err').textContent = 'That table has closed. Open a new one.'; },
  replaced() { toast('You opened this seat in another tab.'); }, offline() { toast('Connection lost. Getting your seat back…'); },
  state(m) { const prev = S; S = m; end = performance.now() + m.left; render(prev); },
  signals(m) { Object.assign(signals, m.s); if (m.s[me]) face.setSignal(m.s[me]); for (const id in m.s) paint(id); },
  chat(m) { say(m); }, typing(m) { bubble(m.id, null, 9000); },
  vote(m) { if (S) { const n = Object.keys(S.votes).length; S.votes = m.votes; if (Object.keys(m.votes).length > n) snd.play('vote'); pips(); } }, picked(m) { if (S) { S.me.pick = m.target; marks(); buttons(); snd.play('click'); } },
  rtc(m) { mesh.signal(m.from, m.data); }, 'peer-joined'(m) { mesh.drop(m.id); wire(); }, 'peer-left'(m) { mesh.drop(m.id); },
  async snap(m) { const k = await face.moment(m.seq); if (!k) return; snd.play('shutter'); tiles.get(me)?.querySelector('.pic').animate([{ filter: 'brightness(2.2)' }, { filter: 'none' }], 380); net.binary(2, { live: face.live(), seq: k.seq, mesh: k.mesh, photo: localStorage.photo === '0' ? '' : k.photo }, k.blob); },
  relay(m) { relaying = m.on; },
  async media(m) {
    if (m.kind === 3) { const a = new Audio(URL.createObjectURL(new Blob([m.data], { type: m.data[0] === 0x1a ? 'audio/webm' : 'audio/mp4' }))); a.onended = a.onerror = () => { URL.revokeObjectURL(a.src); tiles.get(m.id)?.classList.remove('talking'); }; tiles.get(m.id)?.classList.add('talking'); a.play().catch(a.onerror); return; }
    const t = tiles.get(m.id); if (!t || !asked.includes(m.id)) return; try { const b = await createImageBitmap(new Blob([m.data], { type: 'image/jpeg' })); t.rl.getContext('2d').drawImage(b, 0, 0, 320, 240); b.close(); t.relayed = performance.now(); video(m.id); } catch {} },
  juror(m) { if (!S) return; S.me.juror = { thread: m.thread, left: m.left, busy: m.busy }; if (!m.busy && m.thread.length && !m.thread.at(-1).me) { snd.play('tick'); if (tab() !== 'juror') unread(1); } jurorUI(); },
  board(m) { if (S) { S.juror.board = m.board; jurorUI(); } }, jurorvote(m) { if (S) { S.juror.vote = m.vote; snd.play('vote'); pips(); } },
  report: caught, fx, forgot(m) { toast(m.ok ? 'Face profile deleted.' : 'No saved profile to delete.'); if (m.ok) camera(false); } };

// ---------- camera ----------
async function camera(on_) {
  if (on_ && !localTrack) {
    if (!navigator.mediaDevices) { toast('Cameras need https or localhost. Ask the host for the share link.'); return; }
    try { localTrack = await face.start(); sessionStorage.cam = '1'; mesh.setLocal(localTrack, face.mic); streams.set(me, new MediaStream([localTrack])); net.send({ t: 'cam', on: true }); if (!localStorage.camseen) { localStorage.camseen = 1; openCam(); } }
    catch (e) { localTrack = null; toast(e.name === 'NotAllowedError' ? 'Camera blocked. Allow it in your browser, or play without.' : 'No camera found. You can still play.'); }
  } else if (!on_ && localTrack) { face.stop(); localTrack = null; sessionStorage.cam = ''; streams.delete(me); mesh.video = mesh.audio = null; for (const c of mesh.pcs.values()) mesh.attach(c); net.send({ t: 'cam', on: false }); delete signals[me]; }
  if (S) render(S); camUI();
}
// ---------- relay: when a phone network blocks direct video, pictures and voice clips go through the host ----------
let relaying = false, asked = []; const shot = Object.assign(document.createElement('canvas'), { width: 320, height: 240 });
setInterval(() => { if (!S || !net.up) return; const want = mesh.blocked(S.players.filter(p => !p.bot && p.online && p.cam && p.id !== me).map(p => p.id)); if (want.join() !== asked.join()) { asked = want; net.send({ t: 'relay', ids: want }); for (const id of tiles.keys()) video(id); } }, 1000);
setInterval(() => { if (!relaying || !localTrack || !S || S.phase === 'night' || !net.up) return; shot.getContext('2d').drawImage(face.canvas, 0, 0, 320, 240); shot.toBlob(async b => b && net.picture(await b.arrayBuffer()), 'image/jpeg', .55); }, 140);
let busy = false;
setInterval(async () => { if (busy || !localTrack || !S || S.phase === 'night' || !S.me.alive && S.phase !== 'over') return; busy = true; try { const k = await face.frame(); if (k) await net.binary(1, { live: face.live(), seq: k[0] }, k[1]); } finally { busy = false; } }, 400);
function onStream(id, st) { st ? streams.set(id, st) : streams.delete(id); if (S && tiles.has(id)) video(id); }
function wire() { if (!S) return; const ids = S.players.filter(p => !p.bot && p.online && p.id !== me).map(p => p.id); mesh.tune(ids.length + 1); mesh.sync(me, ids); }

// ---------- tiles ----------
function tile(p) {
  let t = tiles.get(p.id); if (t) return t;
  t = el('article', 'tile'); t.style.setProperty('--c', p.color); const pic = el('div', 'pic'), c = el('canvas', 'av'); c.width = 400; c.height = 300; const v = el('video'); v.autoplay = true; v.playsInline = true; const rl = el('canvas', 'rl'); rl.width = 320; rl.height = 240; t.rl = rl; pic.append(c, v, rl);
  t.append(pic, el('div', 'cue')); const foot = el('div', 'foot'), nm = el('div', 'nm'); nm.append(el('span', '', p.name), el('small'), el('b', 'emo')); const h = el('div', 'heat'); h.append(el('i')); foot.append(nm, h); const st = el('div', 'stamp'); st.append(el('b')); t.append(foot, st, el('div', 'pips'));
  t.ctx = c.getContext('2d'); t.vid = v; if (p.id === me) { v.muted = true; t.classList.add('me'); } t.onclick = () => choose(p.id); t.onkeydown = e => { if (e.key === 'Enter') choose(p.id); }; $('#table').append(t); tiles.set(p.id, t); return t;
}
function video(id) { const t = tiles.get(id), p = P(id), st = streams.get(id); if (!t || !p) return; if (t.vid.srcObject !== (st || null)) { t.vid.srcObject = st || null; st && t.vid.play().catch(() => {}); }
  const viaHost = asked.includes(id) && performance.now() - (t.relayed || -1e9) < 5000; t.classList.toggle('relay', viaHost); const show = (asked.includes(id) ? viaHost : !!st) && p.cam && p.online && S.phase !== 'night'; t.classList.toggle('vid', show); if (id !== me) t.vid.muted = S.phase === 'night' || (S.me.alive && !p.alive && S.phase !== 'over'); }
function layout() {
  if (!S) return; const box = $('#table').getBoundingClientRect(), g = 12, W = box.width - 24, H = box.height - 12; let list = S.players; const A = 4 / 3, put = (p, x, y, w, stand) => { const t = tiles.get(p.id); t.style.width = w + 'px'; t.style.height = w / A + 'px'; t.style.transform = `translate(${x}px,${y}px)`; t.style.zIndex = stand ? 2 : 1;
    t.classList.toggle('small', w < 190); t.classList.toggle('tiny', w < 120); t.classList.toggle('stand', !!stand); t.classList.toggle('top', y < 60); t.classList.toggle('left', x < 90 && w < 260); t.classList.toggle('right', x + w > W - 70 && w < 260); };
  if (W < 50 || H < 50) return;
  const acc = ['defense', 'judge'].includes(S.phase) && P(S.accused); let top = 6, area = H;
  if (acc) { const w = Math.min(W * .62, H * .62 * A); put(acc, 12 + (W - w) / 2, 6, w, true); list = list.filter(p => p !== acc); top = w / A + 18; area = H - top; }
  const n = list.length; let best = { w: 0 }; for (let c = 1; c <= n; c++) { const r = Math.ceil(n / c), w = Math.min((W - g * (c - 1)) / c, (area - g * (r - 1)) / r * A); if (w > best.w) best = { w, c, r }; }
  const w = Math.min(best.w, 460), h = w / A, oy = top + Math.max(0, (area - best.r * h - (best.r - 1) * g) / 2);
  list.forEach((p, i) => { const r = Math.floor(i / best.c), inRow = Math.min(best.c, n - r * best.c), ox = 12 + (W - inRow * w - (inRow - 1) * g) / 2; put(p, ox + (i % best.c) * (w + g), oy + r * (h + g), w); });
}
addEventListener('resize', layout);
function paint(id) { const t = tiles.get(id), s = signals[id]; if (!t || !s) return; t.style.setProperty('--h', s.heat); t.classList.toggle('hot', s.heat >= 60); t.style.setProperty('--ec', EMO[s.emotion]); t.querySelector('.emo').textContent = s.calibrating ? 'Reading…' : EMN[s.emotion] || ''; const c = t.querySelector('.cue'), k = s.cues.slice(0, 2).join('|'); if (c.dataset.k !== k) { c.dataset.k = k; c.replaceChildren(...s.cues.slice(0, 2).map(x => el('span', '', x))); } }
function pips() { for (const [id, t] of tiles) { const b = t.querySelector('.pips'), vs = Object.entries(S.votes).filter(([, v]) => v === id), k = vs.map(v => v[0]).join(); if (b.dataset.k === k) continue; const old = new Set((b.dataset.k || '').split(',')); b.dataset.k = k; b.replaceChildren(...vs.map(([v]) => { const q = P(v), i = el('i', '', q?.name[0]); i.style.setProperty('--c', q?.color); i.title = q?.name; if (old.has(v)) i.style.animation = 'none'; return i; })); }
  if (S.phase === 'judge') { const v = [...Object.values(S.votes), S.juror.vote]; $('#hint').textContent = `Guilty ${v.filter(x => x === 'guilty').length}, innocent ${v.filter(x => x === 'innocent').length}${S.juror.on ? S.juror.vote ? `. The Juror says ${S.juror.vote}.` : '. The Juror is thinking.' : ''}`; } }
const canPick = id => { const p = P(id), m = S.me; if (!m.alive || !p?.alive) return false; if (S.phase === 'vote') return id !== me; if (S.phase !== 'night') return false; return m.role === 'mafia' ? p.role !== 'mafia' : m.role === 'doctor' ? id !== m.lastSave : id !== me; };
const choose = id => canPick(id) && net.send({ t: 'pick', target: id });
function marks() { for (const [id, t] of tiles) { const c = canPick(id); t.classList.toggle('can', c); t.tabIndex = c ? 0 : -1; c ? t.setAttribute('role', 'button') : t.removeAttribute('role'); t.classList.toggle('picked', S.me.pick === id); } }

// ---------- rendering ----------
function render(prev) {
  const key = S.phase + S.day, changed = key !== lastKey, M = S.me; lastKey = key; body.dataset.phase = S.phase;
  const ids = S.players.map(p => p.id); for (const [id, t] of tiles) if (!ids.includes(id)) { t.remove(); tiles.delete(id); delete signals[id]; } av.prune([...ids, ...LINE.map((_, i) => 'L' + i)]);
  for (const p of S.players) { const t = tile(p); t.classList.toggle('dead', !p.alive); t.classList.toggle('off', !p.online); t.style.setProperty('--c', p.color); t.querySelector('.nm span').textContent = p.name + (p.id === me ? ' (you)' : '');
    const intel = M.intel.find(i => i.id === p.id), s = t.querySelector('small'), b = p.role && S.phase !== 'reveal' && p.id !== me ? [ROLES[p.role].n, p.role === 'mafia' ? 'bad' : 'ok'] : intel ? [intel.mafia ? 'Mafia' : 'Innocent', intel.mafia ? 'bad' : 'ok'] : p.face === 'mismatch' ? ['Different face', 'bad'] : p.face === 'shared' ? ['Shared face', 'bad'] : p.bot ? ['AI', ''] : !p.online ? ['Away', ''] : ['', '']; s.textContent = b[0]; s.className = b[0] ? 'badge ' + b[1] : ''; t.querySelector('.stamp b').textContent = p.role ? ROLES[p.role].n : 'Out'; if (p.alive) t.querySelector('.crack')?.remove(); video(p.id); paint(p.id); }
  if (S.phase === 'lobby' || S.phase === 'reveal' && changed) { $('#over').hidden = true; } if (S.phase === 'lobby') lobby();
  $('#codebtn').textContent = 'Table ' + S.code; $('#phase').textContent = PHASES[S.phase] + (S.day && ['discuss', 'night', 'vote'].includes(S.phase) ? ' ' + S.day : ''); const rb = $('#rolebtn'); rb.hidden = !M.role; rb.textContent = M.role ? 'You: ' + ROLES[M.role].n : '';
  layout(); marks(); pips(); jurorUI(); hint(); buttons(); wire(); micGate(); if (changed) enter(prev);
}
function lobby() { const host = S.host === me; $('#bigcode').textContent = S.code; $('#hostopts').classList.toggle('locked', !host); for (const i of $('#hostopts').querySelectorAll('input,select')) i.disabled = !host; if (document.activeElement !== $('#seats')) $('#seats').value = S.seats; $('#seatsv').textContent = S.seats; $('#fill').checked = S.fill; $('#pace').value = String(S.pace); $('#watch').value = S.watch; $('#juroropt').checked = S.juror.on; $('#start').hidden = !host; $('#waiting').hidden = host;
  const n = S.fill ? Math.max(S.seats, S.players.length) : S.players.length; $('#deck').textContent = n < 3 ? 'You need at least 3 players.' : `${n} players: ` + Object.entries(S.deck).map(([r, c]) => `${c} ${r}${c > 1 && r !== 'mafia' ? 's' : ''}`).join(', '); $('#start').disabled = n < 3; }
function enter(prev) {
  const p = S.phase; if (!prev && p !== 'reveal') { city.mood(p === 'night' ? 'night' : 'lobby'); return; }
  const mood = { lobby: 'lobby', reveal: 'night', night: 'night', dawn: 'day', discuss: 'day', vote: 'day', defense: 'trial', judge: 'trial', verdict: 'trial', over: S.winner }[p]; city.mood(mood); snd.chord(mood);
  if (['night', 'reveal', 'dawn'].includes(p)) { $('#dossier').hidden = true; snd.hush(); speech.length = 0; } if (p !== 'reveal' && $('#rolecard').open) $('#rolecard').close();
  if (S.headline && p !== 'over') title(S.headline, p === 'dawn' || p === 'verdict' ? 5 : 2.8);
  if (p === 'reveal') { $('#log').replaceChildren(); unread(0); signals = {}; for (const t of tiles.values()) t.querySelector('.crack')?.remove(); setTimeout(roleCard, 250); }
  if (p === 'night') snd.play('night'); if (p === 'discuss') snd.play('day'); if (['dawn', 'verdict'].includes(p)) log(S.headline, 'sys'); if (p === 'over') setTimeout(finish, 900);
}
function hint() { const M = S.me, r = M.role, p = S.phase, pk = P(M.pick)?.name; let t = '';
  if (!M.alive && p !== 'over' && p !== 'lobby') t = 'You are out. Only other ghosts can read your messages.';
  else if (p === 'night') t = pk ? { mafia: `${pk} is the target.`, detective: `Investigating ${pk}.`, doctor: `Protecting ${pk}.`, villager: `You dream about ${pk}.` }[r] : { mafia: 'Choose who dies tonight.', detective: 'Choose someone to investigate.', doctor: 'Choose someone to protect. You may pick yourself.', villager: 'Sleep. Tap whoever you suspect most.' }[r];
  else if (p === 'discuss') t = 'Talk it out. Watch their heat.'; else if (p === 'vote') t = M.pick === 'skip' ? 'You passed.' : pk ? `You nominated ${pk}.` : 'Tap a player to put them on trial.';
  else if (p === 'defense') t = S.accused === me ? 'Speak! The camera is about to take your picture.' : `${P(S.accused)?.name} has the floor.`; else if (p === 'judge') t = S.accused === me ? 'They are deciding your fate.' : 'Decide.'; else if (p === 'verdict' || p === 'dawn') t = S.headline; $('#hint').textContent = t; }
function buttons() { const b = [], M = S.me, add = (t, v, c = '') => { const x = el('button', c + (M.pick === v ? ' chosen' : ''), t); x.onclick = () => net.send({ t: 'pick', target: v }); b.push(x); };
  if (M.alive) { if (S.phase === 'discuss') add(M.pick === 'ready' ? 'Waiting for others' : 'Ready to vote', 'ready'); if (S.phase === 'vote') add('Pass', 'skip'); if (S.phase === 'defense' && S.accused === me) add('I rest my case', 'ready'); if (S.phase === 'judge' && S.accused !== me) { add('Guilty', 'guilty', 'guilty'); add('Innocent', 'innocent', 'innocent'); } } if (S.phase === 'over') { const x = el('button', 'primary', 'Show results'); x.onclick = () => $('#over').hidden = false; b.push(x); } $('#btns').replaceChildren(...b); if (['night', 'vote'].includes(S.phase)) hint(); }
function title(t, d) { const e = $('#title'); e.classList.remove('show'); void e.offsetWidth; e.style.setProperty('--d', d + 's'); e.firstElementChild.textContent = t; e.classList.add('show'); clearTimeout(title.t); title.t = setTimeout(() => e.classList.remove('show'), d * 1000); }
function roleCard() { const r = ROLES[S.me.role]; if (!r) return; const d = $('#rolecard'); d.style.setProperty('--rc', r.c); $('#remblem').innerHTML = `<svg viewBox="0 0 100 100" aria-hidden="true">${r.s}</svg>`; $('#rname').textContent = r.n; $('#rtext').textContent = r.t; const m = S.players.filter(p => p.role === 'mafia' && p.id !== me).map(p => p.name); $('#rmates').textContent = S.me.role === 'mafia' ? m.length ? 'With you: ' + m.join(', ') : 'You work alone.' : ''; if (!d.open) d.showModal(); snd.play('card'); }

// ---------- talk ----------
function log(t, cls, p) { const li = el('li', cls); if (p) { li.style.setProperty('--c', p.color); li.append(el('b', '', p.name)); } li.append(t); const L = $('#log'); L.append(li); while (L.children.length > 120) L.firstChild.remove(); L.scrollTop = 1e6; }
const speech = []; let speaking = false;
const JUROR = { id: 'juror', name: 'The Juror', color: '#8fd3ff', bot: true };
function say(m) { const p = m.from === 'juror' ? JUROR : P(m.from); if (!p) return; if (p.bot) { speech.push([m, p]); pump(); } else { log(m.text, m.kind, p); bubble(p.id, m.text, 2500 + m.text.length * 60); } }
function pump() { if (speaking || !speech.length) return; const [m, p] = speech.shift(); speaking = true; log(m.text, m.kind, p); let h = 0; for (const c of p.name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  snd.speak(m.text, h, () => { bubble(p.id, m.text, 2500 + m.text.length * 60); talking.set(p.id, m.mood); tiles.get(p.id)?.classList.add('talking'); }, () => { talking.delete(p.id); tiles.get(p.id)?.classList.remove('talking'); speaking = false; pump(); }); }
function bubble(id, text, ms) { const t = tiles.get(id); if (!t) return; t.querySelector('.bub')?.remove(); const b = el('div', 'bub', text); if (text == null) { b.classList.add('dots'); b.append(el('i'), el('i'), el('i')); } t.append(b); t.style.zIndex = 5; clearTimeout(t.bt); t.bt = setTimeout(() => { b.remove(); t.style.zIndex = 1; }, ms); }
$('#say').onsubmit = e => { e.preventDefault(); const t = $('#msg').value.trim(); if (!t) return; if (tab() === 'juror') { if (!mayWhisper()) { toast(whisperNote()); return; } net.send({ t: 'whisper', text: t }); } else net.send({ t: 'chat', text: t }); $('#msg').value = ''; };
// Hold to talk: opens the mic to the table and sends the clip to Whisper on the host, so AI players hear it too.
let rec = null, chunks = [];
const mayTalk = () => S && (S.phase === 'over' || S.phase === 'lobby' || S.me.alive && ['discuss', 'vote', 'judge'].includes(S.phase) || S.phase === 'defense' && S.accused === me);
function micGate() { const ok = mayTalk(); $('#ptt').disabled = !ok; if (!ok) talk(false); }
function talk(on_) { if (on_) { if (rec || !mayTalk()) return; if (tab() === 'juror') { toast('Go back to the Table tab to talk out loud.'); return; } if (!face.mic || !localTrack) { toast('Turn on your camera and microphone to talk.'); return; } face.mic.enabled = true; snd.hush(); chunks = []; const type = ['audio/webm;codecs=opus', 'audio/mp4'].find(x => MediaRecorder.isTypeSupported(x)); rec = new MediaRecorder(new MediaStream([face.mic]), { mimeType: type, audioBitsPerSecond: 32000 }); const r = rec; r.ondataavailable = e => chunks.push(e.data); r.onstop = () => net.binary(3, {}, new Blob(chunks, { type })); r.start(); talk.t = setTimeout(() => talk(false), 25000); $('#ptt').classList.add('live'); $('#ptt').textContent = 'Listening'; tiles.get(me)?.classList.add('talking'); }
  else if (rec) { clearTimeout(talk.t); const r = rec; rec = null; setTimeout(() => { r.state !== 'inactive' && r.stop(); if (!rec && face.mic) face.mic.enabled = false; }, 180); $('#ptt').classList.remove('live'); $('#ptt').textContent = 'Hold to talk'; tiles.get(me)?.classList.remove('talking'); } }
const ptt = $('#ptt'); ptt.onpointerdown = e => { ptt.setPointerCapture(e.pointerId); talk(true); }; ptt.onpointerup = ptt.onpointercancel = () => talk(false); ptt.oncontextmenu = e => e.preventDefault();
const typing = e => /INPUT|SELECT|TEXTAREA|BUTTON/.test(e.target.tagName) || document.querySelector('dialog[open]'); addEventListener('keydown', e => { if (e.code === 'Space' && !typing(e) && S) { e.preventDefault(); if (!e.repeat) talk(true); } }); addEventListener('keyup', e => e.code === 'Space' && talk(false)); addEventListener('blur', () => talk(false));

// ---------- the Neural Juror ----------
const tab = () => $('#talk').dataset.tab, mayWhisper = () => S?.juror.on && S.me.alive && S.me.juror.left > 0 && !S.me.juror.busy && ['night', 'dawn', 'discuss', 'vote', 'defense', 'judge'].includes(S.phase);
const whisperNote = () => !S || ['lobby', 'reveal', 'over', 'verdict'].includes(S.phase) ? 'The Juror listens once the first night falls.' : !S.me.alive ? 'The Juror does not hear ghosts.' : S.me.juror.busy ? 'The Juror is thinking…' : S.me.juror.left < 1 ? 'No whispers left until tomorrow.' : `Only the Juror reads this (${S.me.juror.left} left)`;
function unread(n) { unread.n = n ? (unread.n || 0) + n : 0; $('#tabs [data-tab=juror]').classList.toggle('new', !!unread.n); }
function setTab(k) { $('#talk').dataset.tab = k; for (const b of $('#tabs').children) b.setAttribute('aria-selected', b.dataset.tab === k); $(`#tabs [data-tab=${k}]`).classList.remove('new'); if (k === 'juror') { unread(0); talk(false); } else $('#log').scrollTop = 1e6; jurorUI(); $('#jthread').scrollIntoView?.({ block: 'nearest' }); }
$('#tabs').onclick = e => { const b = e.target.closest('button'); if (b) setTab(b.dataset.tab); };
function jurorUI() {
  if (!S) return; const J = S.juror, M = S.me.juror; $('#tabs').hidden = !J.on; if (!J.on && tab() === 'juror') return setTab('table');
  const on_ = tab() === 'juror'; $('#jleft').textContent = S.phase === 'lobby' || !S.me.alive ? '' : M.left; $('#msg').placeholder = on_ ? whisperNote() : 'Say something'; $('#msg').setAttribute('aria-label', on_ ? 'Private message to the Juror' : 'Message'); $('#ptt').hidden = on_; if (!on_) return;
  $('#jweak').replaceChildren(...J.weak.map(w => el('li', '', w)), ...(J.hidden ? [el('li', 'q', `${J.hidden} more to find`)] : []));
  const key = JSON.stringify(J.board); if ($('#jboard').dataset.k !== key) { $('#jboard').dataset.k = key; $('#jboard').replaceChildren(...J.board.filter(b => P(b.id)).map(b => { const p = P(b.id), li = el('li'), bar = el('i'), n = el('b', '', p.name + (p.id === me ? ' (you)' : '')); li.style.setProperty('--c', p.color); li.style.setProperty('--d', b.d); bar.append(el('i')); li.append(n, el('span', 'n', b.d), bar); if (b.w) li.append(el('small', '', b.w)); return li; })); }
  if (!J.board.length) $('#jboard').replaceChildren(el('li', 'empty', 'Its doubt scores appear during the first discussion.'));
  $('#jthread').replaceChildren(...M.thread.map(x => el('li', x.me ? 'mine' : '', x.x)), ...(M.busy ? [el('li', 'dots')] : [])); if (M.busy) $('#jthread').lastChild.append(el('i'), el('i'), el('i')); $('#juror').scrollTop = 1e6;
}
function eye(t) {      // a small neural iris that widens while it is thinking
  const c = $('#jeye').getContext('2d'), busy = S.me.juror.busy, n = 22, a = t * (busy ? 1.6 : .25), r0 = 17 + 5 * Math.sin(t * (busy ? 7 : 1.1)), dx = 7 * Math.sin(t * .6), dy = 4 * Math.sin(t * .43); c.clearRect(0, 0, 160, 160); c.lineWidth = 1.5;
  const pt = (i, r) => [80 + dx * (1 - r / 80) + Math.cos(a + i * 6.283 / n) * r, 80 + dy * (1 - r / 80) + Math.sin(a + i * 6.283 / n) * r];
  for (let i = 0; i < n; i++) { const r1 = 46 + 9 * Math.sin(i * 2.4 + t), r2 = 66 + 7 * Math.sin(i * 1.7 - t * .8), p = pt(i, r0), q = pt(i + .5, r1), s = pt(i + (i % 3 - 1), r2); c.strokeStyle = `rgba(143,211,255,${.25 + .3 * Math.abs(Math.sin(t * 2 + i * 1.3))})`; c.beginPath(); c.moveTo(...p); c.lineTo(...q); c.lineTo(...s); c.stroke(); c.fillStyle = '#8fd3ff'; for (const z of [q, s]) { c.beginPath(); c.arc(...z, 2.2, 0, 7); c.fill(); } }
  c.fillStyle = '#e9f6ff'; c.beginPath(); c.arc(80 + dx, 80 + dy, r0 * .55, 0, 7); c.fill();
}

// ---------- effects ----------
function fx(m) { snd.play({ kill: 'kill', safe: 'free', trial: 'trial', hang: 'hang', free: 'free' }[m.k]); if (m.k === 'kill' || m.k === 'hang') { const t = tiles.get(m.id); if (t) { t.insertAdjacentHTML('beforeend', '<svg class="crack" viewBox="0 0 100 75" preserveAspectRatio="none"><path d="M46 34 30 20 24 0M46 34 14 40 0 34M46 34 38 56 42 75M46 34 70 48 100 52M46 34 66 18 78 0M30 20 8 14M70 48 78 75M66 18 100 14M38 56 12 75"/></svg>'); } const f = $('#fx'); f.className = ''; void f.offsetWidth; f.className = 'red'; $('#table').classList.remove('shake'); void $('#table').offsetWidth; $('#table').classList.add('shake'); city.bolt(); } if (m.k === 'trial') city.bolt(); }
// A trigger fired: the still and its reading go into the chat. The big report only opens on request.
function caught(m) {
  const p = P(m.id); if (!p) return; const t = tiles.get(p.id); t?.classList.remove('caught'); void t?.offsetWidth; t?.classList.add('caught'); snd.play('shutter');
  const li = el('li', 'card'), b = el('button'); li.style.setProperty('--c', p.color); let src = m.photo ? 'data:image/jpeg;base64,' + m.photo : p.bot && t ? t.ctx.canvas.toDataURL('image/webp', .8) : '';
  if (src) { const i = el('img'); i.src = src; i.alt = `Still of ${p.name}`; if (p.id === me && m.photo) i.className = 'mirrored'; b.append(i); m.still = src; }
  const h = el('div', 'ch'); h.append(el('b', '', p.name), el('span', '', m.why)); const g = el('i', 'ten'); g.append(el('i')); g.firstChild.style.width = m.tension * 10 + '%'; g.title = `Tension ${m.tension} of 10`;
  b.append(h, el('p', '', m.read), g); b.title = 'Open the full face report'; b.onclick = () => dossier(m); li.append(b); const L = $('#log'); L.append(li); while (L.children.length > 120) L.firstChild.remove(); L.scrollTop = 1e6; if (tab() === 'juror') $('#tabs [data-tab=table]').classList.add('new');
}
function dossier(m) { const p = P(m.id); if (!p) return; const d = $('#dossier'); d.hidden = true; void d.offsetWidth; d.hidden = false; const ph = $('#dphoto'); ph.hidden = !m.still || p.bot; if (m.still) ph.src = m.still; ph.style.scale = p.id === me ? '-1 1' : ''; av.setScan(m.mesh, m.mesh?.kind === 'flame' ? flameFaces : FACES.f, p.color); d.scan = m.mesh ? null : p; $('#dname').textContent = p.name + (m.signal?.emotion ? `: ${EMN[m.signal.emotion].toLowerCase()}` : ''); $('#dten').style.width = '0'; setTimeout(() => $('#dten').style.width = m.tension * 10 + '%', 50);
  const au = Object.entries(m.au || {}); $('#dau').replaceChildren(...(au.length ? au.map(([k, v]) => { const r = el('div', '', AU[k] || k), b = el('i'), f = el('i'); f.style.width = v * 100 + '%'; b.append(f); r.append(b); return r; }) : (m.signal?.cues || []).map(c => el('div', '', c)))); const R = $('#dread'); R.textContent = ''; let i = 0; clearInterval(dossier.i); dossier.i = setInterval(() => { R.textContent = m.read.slice(0, ++i); if (i >= m.read.length) clearInterval(dossier.i); }, 24); clearTimeout(dossier.t); dossier.t = setTimeout(() => d.hidden = true, 17000); }
async function finish() { const won = (S.me.role === 'mafia') === (S.winner === 'mafia'); $('#owin').textContent = S.headline; $('#osub').textContent = won ? 'You won.' : 'You lost this one.'; $('#again').hidden = S.host !== me; await document.fonts.load('40px Marquee'); await document.fonts.load('40px Typed'); recap($('#card'), S, av, ROLES); $('#over').hidden = false; snd.play(won ? 'win' : 'lose'); if (won && !matchMedia('(prefers-reduced-motion:reduce)').matches) for (let i = 0; i < 110; i++) { const c = el('i', 'conf'); c.style.cssText = `left:${Math.random() * 100}%;background:${['#d7263d', '#f2b45a', '#efe4cd', '#4fd1a5'][i % 4]};--x:${Math.random() * 200 - 100}px;--r:${Math.random() * 1400}deg;animation-duration:${2.4 + Math.random() * 2.6}s;animation-delay:${Math.random() * .8}s`; $('#fx').append(c); setTimeout(() => c.remove(), 6500); } }

// ---------- controls ----------
const App = window.MafiaApp;
const invite = async () => { if (App) { App.share(location.href); return; } try { await navigator.clipboard.writeText(location.href); toast('Invite link copied'); } catch { toast(location.href); } }; $('#codebtn').onclick = $('#bigcode').onclick = invite;
const settings = () => net.send({ t: 'settings', seats: +$('#seats').value, fill: $('#fill').checked, pace: +$('#pace').value, watch: +$('#watch').value, juror: $('#juroropt').checked }); $('#seats').oninput = () => { $('#seatsv').textContent = $('#seats').value; clearTimeout(settings.t); settings.t = setTimeout(settings, 150); }; $('#fill').onchange = $('#pace').onchange = $('#watch').onchange = $('#juroropt').onchange = settings;
$('#start').onclick = $('#again').onclick = () => { snd.unlock(); net.send({ t: 'start' }); }; $('#hideover').onclick = () => $('#over').hidden = true; $('#rok').onclick = () => $('#rolecard').close(); $('#rolebtn').onclick = roleCard; $('#dx').onclick = () => $('#dossier').hidden = true;
$('#save').onclick = () => App ? App.saveImage($('#card').toDataURL('image/png').split(',')[1]) : $('#card').toBlob(async b => { const f = new File([b], 'mafia-result.png', { type: 'image/png' }); if (navigator.canShare?.({ files: [f] }) && matchMedia('(pointer:coarse)').matches) { try { await navigator.share({ files: [f], title: 'Mafia' }); } catch {} } else { const a = el('a'); a.href = URL.createObjectURL(b); a.download = f.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); } });
const lab = () => { $('#soundbtn').textContent = snd.on ? 'Sound on' : 'Sound off'; $('#voicebtn').textContent = snd.voice ? 'AI voices on' : 'AI voices off'; }; lab(); $('#soundbtn').onclick = () => { snd.unlock(); snd.toggle(); lab(); }; $('#voicebtn').onclick = () => { snd.voice = !snd.voice; localStorage.voice = snd.voice ? '1' : '0'; if (!snd.voice) snd.hush(); lab(); };
function openCam() { camUI(); if (!$('#campanel').open) $('#campanel').showModal(); } $('#camera').onclick = openCam; $('#camok').onclick = () => $('#campanel').close(); $('#camtoggle').onclick = () => camera(!localTrack); $('#forget').onclick = () => net.send({ t: 'forget' });
function camUI() { $('#camtoggle').textContent = localTrack ? 'Turn camera off' : 'Turn camera on'; $('#hat').checked = face.hat; $('#sharephoto').checked = localStorage.photo !== '0'; for (const [k, v] of [['#masks', face.style], ['#bgs', face.bg], ['#huds', body.dataset.hud]]) for (const b of $(k).querySelectorAll('button')) { b.classList.toggle('on', b.dataset.m === v); b.setAttribute('aria-pressed', b.dataset.m === v); } const f = P(me)?.face; $('#facestat').textContent = { learning: 'Learning your face…', new: 'Face profile saved for next time.', verified: 'Face verified. Welcome back.', mismatch: 'This face does not match the profile for this email.', shared: 'Another seat is using this face.' }[f] || ''; }
const seg = (k, f) => $(k).onclick = e => { const m = e.target.dataset.m; if (m) { f(m); camUI(); } };
body.dataset.hud = localStorage.hud || 'simple'; seg('#masks', m => face.style = localStorage.look = m); seg('#huds', m => body.dataset.hud = localStorage.hud = m);
seg('#bgs', async m => { await face.setBg(m); if (m !== 'off' && face.segFail) toast('Background filter could not load, so your whole picture is blurred.'); }); $('#hat').onchange = e => { face.hat = e.target.checked; localStorage.fedora = face.hat ? '1' : '0'; }; $('#sharephoto').onchange = e => localStorage.photo = e.target.checked ? '1' : '0';

// ---------- frame loop ----------
const LINE = [['Vinnie', '#ff5d5d'], ['Roxy', '#c77dff'], ['Nadia', '#f2b45a'], ['Mickey', '#4dd4c6'], ['Edith', '#5ab0ff']], lineup = LINE.map(([name, color], i) => { const c = el('canvas'); c.width = 400; c.height = 300; return { id: 'L' + i, name, color, ctx: c.getContext('2d'), mood: ['angry', 'contempt', 'neutral', 'happy', 'neutral'][i], heat: 20 }; });
let last = performance.now(), beat = 0;
function frame(now) {
  requestAnimationFrame(frame); if (now - last < 24) return; const dt = Math.min(.1, (now - last) / 1000), t = now / 1000; last = now; city.draw(t, dt); face.feedCity($('#city'));
  if (body.dataset.screen === 'door') { av.draw(lineup, t, dt); const c = $('#lineup').getContext('2d'); c.clearRect(0, 0, 1500, 460); for (const i of [0, 4, 1, 3, 2]) { const s = i === 2 ? 1.5 : 1.22; c.drawImage(lineup[i].ctx.canvas, 60 + i * 270 - 200 * (s - 1), 462 - 300 * s, 400 * s, 300 * s); } return; }
  if (!S) return; if (tab() === 'juror') eye(t); const sleep = S.phase === 'night';
  const d = $('#dossier'), scan = d.hidden ? null : $('#dscan').getContext('2d');
  av.draw(S.players.filter(p => !tiles.get(p.id)?.classList.contains('vid')).map(p => ({ id: p.id, name: p.name, color: p.color, ctx: tiles.get(p.id).ctx, sleep: sleep || !p.alive, talk: talking.has(p.id), mood: talking.get(p.id) || signals[p.id]?.emotion || 'neutral', heat: signals[p.id]?.heat || 0 })), t, dt, d.scan ? null : scan);
  if (scan && d.scan) { const k = tiles.get(d.scan.id)?.ctx.canvas; if (k) { scan.clearRect(0, 0, 400, 300); scan.drawImage(k, 0, 0, 400, 300); } }
  if ($('#campanel').open) { const c = $('#mirror').getContext('2d'); localTrack ? c.drawImage(face.canvas, 0, 0) : c.clearRect(0, 0, 640, 480); camUI(); }
  const left = Math.max(0, end - now), sec = Math.ceil(left / 1000); $('#time').textContent = S.total ? sec + 's' : ''; if (S.phase === 'lobby' || S.phase === 'over') $('#time').textContent = ''; const low = sec <= 8 && sec > 0 && ['discuss', 'vote', 'judge', 'defense', 'night'].includes(S.phase); $('#time').classList.toggle('low', low); $('#fuse i').style.transform = `scaleX(${S.total ? left / S.total : 0})`; if (low && sec !== beat) { beat = sec; snd.play('heart'); }
}
requestAnimationFrame(frame);
window.__mafia = { get state() { return S; }, net, face, signals: () => signals, mesh, streams };   // for tests
