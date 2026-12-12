// Shareable result poster.
export function recap(cv, S, av, ROLES) {
  const c = cv.getContext('2d'), W = 1080, H = 1350, town = S.winner === 'town', P = id => S.players.find(p => p.id === id)?.name || '?';
  const g = c.createLinearGradient(0, 0, 0, H); g.addColorStop(0, town ? '#1d3557' : '#1a0508'); g.addColorStop(1, town ? '#d9822b' : '#8c1427'); c.fillStyle = g; c.fillRect(0, 0, W, H);
  c.fillStyle = 'rgba(8,8,16,.5)'; for (let i = 0, x = -20; x < W; i++) { const w = 60 + (i * 37) % 70, h = 190 + (i * 91) % 240; c.fillRect(x, H - h, w, h); x += w + 5; }
  c.textAlign = 'center'; c.fillStyle = '#efe4cd'; c.font = '150px Marquee'; c.fillText('Mafia', W / 2, 160); c.font = '54px Marquee'; c.fillText(S.headline, W / 2, 246);
  const n = S.players.length, cols = n <= 6 ? 3 : n <= 12 ? 4 : 5, rows = Math.ceil(n / cols), gap = 16, w = (W - 100 - gap * (cols - 1)) / cols, h = Math.min((720 - gap * (rows - 1)) / rows, w * 1.15), top = 290 + Math.max(0, (730 - rows * h - (rows - 1) * gap) / 2);
  const pics = av.portraits(S.players);
  S.players.forEach((p, i) => { const r = Math.floor(i / cols), k = Math.min(cols, n - r * cols), x = (W - k * w - (k - 1) * gap) / 2 + (i % cols) * (w + gap), y = top + r * (h + gap), R = ROLES[p.role];
    c.fillStyle = '#efe4cd'; c.fillRect(x, y, w, h); c.fillStyle = '#12141f'; c.fillRect(x + 7, y + 7, w - 14, h - 62); const t = pics[i];
    c.save(); c.beginPath(); c.rect(x + 7, y + 7, w - 14, h - 62); c.clip(); if (!p.alive) c.filter = 'grayscale(1) brightness(.6)'; const s = Math.max((w - 14) / 400, (h - 62) / 300); c.drawImage(t, x + w / 2 - 200 * s, y + 7 + (h - 62) - 300 * s, 400 * s, 300 * s); c.restore();
    c.fillStyle = '#17130e'; const f = Math.min(27, w / 7.5); c.font = `700 ${f}px UI`; c.fillText(p.name, x + w / 2, y + h - 33, w - 16); c.fillStyle = R.c; c.font = `${f * .84}px Typed`; c.fillText(R.n + (p.alive ? '' : ', out'), x + w / 2, y + h - 9, w - 16); });
  const L = S.timeline, heat = L.find(e => e.k === 'heat'), txt = [...L.filter(e => e.k !== 'heat').slice(-4).map(e => ({ kill: `Night ${e.day}: ${P(e.id)} was killed`, save: `Night ${e.day}: ${P(e.id)} was saved by the doctor`, hang: `Day ${e.day}: ${P(e.id)} was voted out`, free: `Day ${e.day}: ${P(e.id)} talked their way out` })[e.k]), heat && `Sweatiest face: ${P(heat.id)}, ${heat.v}% heat`].filter(Boolean);
  c.fillStyle = 'rgba(8,8,16,.72)'; c.fillRect(50, 1040, W - 100, 60 + txt.length * 42); c.fillStyle = '#efe4cd'; c.font = '30px Typed'; txt.forEach((t, i) => c.fillText(t, W / 2, 1094 + i * 42, W - 140));
}
