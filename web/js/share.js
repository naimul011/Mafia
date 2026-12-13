// Invite panel: QR code, copy, the phone's own share sheet, and direct links into chat apps.
import qrcode from '../vendor/qrcode.js';
const $ = s => document.querySelector(s), enc = encodeURIComponent, phone = matchMedia('(pointer:coarse)').matches;
let link = '', say = '';
const VIA = [
  ['WhatsApp', '#25d366', () => `https://wa.me/?text=${enc(say + ' ' + link)}`], ['Telegram', '#2aabee', () => `https://t.me/share/url?url=${enc(link)}&text=${enc(say)}`],
  ['Messenger', '#a033ff', () => `fb-messenger://share?link=${enc(link)}`, 1], ['Facebook', '#1877f2', () => `https://www.facebook.com/sharer/sharer.php?u=${enc(link)}`],
  ['X', '#e7e9ea', () => `https://x.com/intent/post?text=${enc(say)}&url=${enc(link)}`], ['Text message', '#34c759', () => `sms:?&body=${enc(say + ' ' + link)}`, 1],
  ['Reddit', '#ff4500', () => `https://www.reddit.com/submit?url=${enc(link)}&title=${enc(say)}`], ['Email', '#f2b45a', () => `mailto:?subject=${enc('Mafia tonight?')}&body=${enc(say + '\n\n' + link)}`] ];
export async function inviteLink(code) {
  const local = /^(localhost|127\.|\[::1\])/.test(location.host); let base = location.origin, only = false;
  if (local) { const d = await fetch('api/link').then(r => r.json()).catch(() => ({})); d.url ? base = d.url : only = true; }
  return { link: `${base}/?t=${code}`, only };
}
export async function openShare(code, text, toast) {
  say = text || `Come play Mafia with me. Table ${code}, camera on:`; const r = await inviteLink(code); link = r.link;
  if (window.MafiaApp) { MafiaApp.share(link); return; }      // Android already lists every app the player has
  const q = qrcode(0, 'M'); q.addData(link); q.make(); $('#qr').innerHTML = q.createSvgTag({ cellSize: 4, margin: 2, scalable: true }); $('#sharecode').textContent = code; $('#sharelink').value = link;
  $('#sharewarn').hidden = !r.only; $('#sharewarn').textContent = 'This link only works on this PC. To play with friends elsewhere, close the game and start it with ./play --share.';
  const b = VIA.filter(v => !v[3] || phone).map(([n, c, url]) => { const a = document.createElement('a'); a.textContent = n; a.href = url(); a.style.setProperty('--b', c); if (!/^(sms|mailto|fb-)/.test(a.href)) { a.target = '_blank'; a.rel = 'noopener noreferrer'; } return a; });
  if (navigator.share) { const m = document.createElement('button'); m.className = 'more'; m.textContent = phone ? 'All my apps' : 'More apps'; m.onclick = () => navigator.share({ title: 'Mafia', text: say, url: link }).catch(() => {}); b.unshift(m); }
  $('#sharevia').replaceChildren(...b); $('#copylink').onclick = async () => { try { await navigator.clipboard.writeText(link); } catch { $('#sharelink').select(); document.execCommand('copy'); } $('#copylink').textContent = 'Copied'; setTimeout(() => $('#copylink').textContent = 'Copy', 1500); toast('Invite link copied. Paste it anywhere, like Discord or Instagram.'); };
  $('#sharelink').onclick = e => e.target.select(); if (!$('#sharepanel').open) $('#sharepanel').showModal();
}
