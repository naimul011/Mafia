// Friend app: asks for the host's link, then shows that table. Nothing else can be opened in it.
const { app, BrowserWindow, ipcMain, session, shell } = require('electron'); const path = require('path'), fs = require('fs');
const store = () => path.join(app.getPath('userData'), 'last.json'); let win, home = null;
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
function parse(raw) { try { const t = String(raw).trim(), u = new URL(/^https?:\/\//i.test(t) ? t : 'https://' + t), local = ['localhost', '127.0.0.1'].includes(u.hostname); return u.protocol === 'https:' || (u.protocol === 'http:' && local) ? u : null; } catch { return null; } }
const inside = u => { try { return home && new URL(u).origin === home; } catch { return false; } };
app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb, d) => cb(inside(d.requestingUrl || wc.getURL()) && ['media', 'clipboard-sanitized-write', 'fullscreen'].includes(perm)));
  session.defaultSession.setPermissionCheckHandler((_, perm, origin) => inside(origin) && ['media', 'clipboard-sanitized-write', 'fullscreen'].includes(perm));
  win = new BrowserWindow({ width: 1400, height: 880, minWidth: 380, minHeight: 600, backgroundColor: '#090b16', autoHideMenuBar: true, webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false } });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!inside(url)) e.preventDefault(); });
  win.webContents.on('did-fail-load', (_, code, __, url, main) => { if (main && code !== -3 && !url.startsWith('file:')) door('Could not reach that table. Ask your host if it is still open.'); });
  const arg = process.argv.slice(1).map(parse).find(u => u); arg ? go(arg) : door('');
});
function door(err) { let last = ''; try { last = JSON.parse(fs.readFileSync(store())).link; } catch {} home = null; win.loadFile('door.html', { query: { err, last } }); }
function go(u) { home = u.origin; fs.writeFileSync(store(), JSON.stringify({ link: u.href })); win.loadURL(u.href); }
ipcMain.handle('join', (e, raw) => { if (!e.senderFrame.url.startsWith('file:')) return 'no'; const u = parse(raw); if (!u) return 'Paste the full https link your host sent you.'; go(u); return ''; });
app.on('window-all-closed', () => app.quit());
