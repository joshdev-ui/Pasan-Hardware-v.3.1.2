// Pasan Hardware POS — Electron main process.
// Owns the window, the database file on disk, backups and printing.
// The app screens live in ../app and talk to this file only through preload.js.

const { app, BrowserWindow, ipcMain, dialog, shell, Menu, protocol, net } = require('electron');
const path = require('path');
const { pathToFileURL } = require('url');
const fs = require('fs');
const os = require('os');

app.setName('Pasan Hardware POS');
// Version 3 keeps its data in its own folder, so an older copy that is still open or still
// has data in "%APPDATA%\Pasan Hardware POS" cannot block it or mix records with it.
app.setPath('userData', path.join(app.getPath('appData'), 'PasanPOS'));

// The screens are served from app://pos/ instead of file:// so ES modules and a proper
// security policy work. Only files inside ../app can be reached.
const APP_ROOT = path.join(__dirname, '..', 'app');
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }
]);
function serveApp() {
  protocol.handle('app', req => {
    const { pathname } = new URL(req.url);
    const file = path.normalize(path.join(APP_ROOT, decodeURIComponent(pathname)));
    if (!file.startsWith(APP_ROOT + path.sep)) return new Response('Not found', { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });
}

const DATA_DIR = app.getPath('userData');            // %APPDATA%\PasanPOS
const DB_FILE = path.join(DATA_DIR, 'pasan.db');
const BACKUP_DIR = path.join(DATA_DIR, 'backups');
const LOG_FILE = path.join(DATA_DIR, 'pasan.log');
const KEEP_BACKUPS = 30;

let win = null;

// ---------- log file (for troubleshooting) ----------

function logLine(msg) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > 1024 * 1024) fs.renameSync(LOG_FILE, LOG_FILE + '.old');
    fs.appendFileSync(LOG_FILE, `${new Date().toISOString()}  ${msg}\n`);
  } catch { /* logging must never stop the program */ }
}

process.on('uncaughtException', err => {
  logLine('Error: ' + (err && err.stack || err));
  dialog.showErrorBox('Pasan Hardware POS', 'Something went wrong:\n\n' + (err && err.message || err) + '\n\nDetails are in ' + LOG_FILE);
});

// ---------- database file ----------

function ensureDirs() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
}

function today() {
  const d = new Date();
  const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return z.toISOString().slice(0, 10);
}

// One automatic copy per day, taken the first time the app opens that day.
function dailyBackup() {
  if (!fs.existsSync(DB_FILE)) return;
  const target = path.join(BACKUP_DIR, `pasan-${today()}.db`);
  if (!fs.existsSync(target)) fs.copyFileSync(DB_FILE, target);
  const files = fs.readdirSync(BACKUP_DIR).filter(f => /^pasan-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort();
  while (files.length > KEEP_BACKUPS) fs.unlinkSync(path.join(BACKUP_DIR, files.shift()));
}

// Write to a temp file first, then rename, so a power cut never leaves a half-written database.
function writeAtomic(file, bytes) {
  const tmp = file + '.tmp';
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeSync(fd, bytes);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, file);
}

function looksLikeSqlite(buf) {
  return buf && buf.length > 100 && buf.slice(0, 15).toString('latin1') === 'SQLite format 3';
}

ipcMain.handle('db:load', () => {
  if (!fs.existsSync(DB_FILE)) return null;
  return fs.readFileSync(DB_FILE);
});

ipcMain.handle('db:save', (_e, bytes) => {
  writeAtomic(DB_FILE, Buffer.from(bytes));
  return { ok: true, at: new Date().toISOString() };
});

ipcMain.handle('db:backup-to', async () => {
  const res = await dialog.showSaveDialog(win, {
    title: 'Save a copy of the database',
    defaultPath: path.join(app.getPath('documents'), `Pasan POS backup ${today()}.db`),
    filters: [{ name: 'Database', extensions: ['db'] }]
  });
  if (res.canceled || !res.filePath) return { ok: false };
  fs.copyFileSync(DB_FILE, res.filePath);
  return { ok: true, file: res.filePath };
});

ipcMain.handle('db:restore-from', async () => {
  const res = await dialog.showOpenDialog(win, {
    title: 'Restore database from a backup',
    defaultPath: BACKUP_DIR,
    properties: ['openFile'],
    filters: [{ name: 'Database', extensions: ['db'] }]
  });
  if (res.canceled || !res.filePaths.length) return { ok: false };
  const buf = fs.readFileSync(res.filePaths[0]);
  if (!looksLikeSqlite(buf)) return { ok: false, error: 'That file is not a Pasan POS database.' };
  if (fs.existsSync(DB_FILE)) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    fs.copyFileSync(DB_FILE, path.join(BACKUP_DIR, `before-restore-${stamp}.db`));
  }
  writeAtomic(DB_FILE, buf);
  return { ok: true, bytes: buf };
});

// ---------- app info / window ----------

ipcMain.handle('app:info', () => ({
  version: app.getVersion(),
  dataDir: DATA_DIR,
  logFile: LOG_FILE,
  dbFile: DB_FILE,
  backupDir: BACKUP_DIR,
  platform: process.platform,
  hostname: os.hostname()
}));

ipcMain.handle('app:open-data-folder', () => shell.openPath(DATA_DIR));

ipcMain.handle('win:fullscreen', (_e, on) => {
  if (win) win.setFullScreen(!!on);
  return win ? win.isFullScreen() : false;
});

ipcMain.handle('app:quit', () => app.quit());

// ---------- printing ----------

ipcMain.handle('print:list', async () => {
  if (!win) return [];
  const list = await win.webContents.getPrintersAsync();
  return list.map(p => ({ name: p.name, displayName: p.displayName || p.name, isDefault: !!p.isDefault }));
});

// Prints a self-contained HTML document (receipt, statement, payslip).
// widthMm: 58 or 80 for thermal paper, 0 for a normal A4/Letter printer.
ipcMain.handle('print:html', async (_e, opts) => {
  const { html, deviceName = '', widthMm = 0, silent = true, copies = 1 } = opts || {};
  const pw = new BrowserWindow({
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true, javascript: false }
  });
  try {
    await pw.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
    const printOpts = {
      silent: !!silent && !!deviceName,
      deviceName: deviceName || undefined,
      printBackground: true,
      copies: Math.max(1, copies | 0),
      margins: { marginType: widthMm ? 'none' : 'default' }
    };
    if (widthMm) {
      // Thermal printers: page as tall as the receipt so the printer does not feed blank paper.
      const px = await pw.webContents.executeJavaScript('document.documentElement.scrollHeight', true).catch(() => 800);
      const heightMicrons = Math.max(50000, Math.ceil((px * 25.4 / 96) * 1000) + 8000);
      printOpts.pageSize = { width: widthMm * 1000, height: heightMicrons };
    }
    return await new Promise(resolve => {
      pw.webContents.print(printOpts, (ok, reason) => resolve({ ok, error: ok ? null : reason }));
    });
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  } finally {
    setTimeout(() => { if (!pw.isDestroyed()) pw.destroy(); }, 1500);
  }
});

// ---------- window ----------

function createWindow() {
  win = new BrowserWindow({
    width: 1366,
    height: 800,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    backgroundColor: '#f4f4f2',
    title: 'Pasan Hardware POS',
    icon: path.join(__dirname, 'icon.ico'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  });

  // Show the window when the first screen is drawn, and in any case after a few seconds,
  // so the program never keeps running without a visible window.
  let shown = false;
  const reveal = () => {
    if (shown || !win) return;
    shown = true;
    win.maximize();
    win.show();
  };
  win.once('ready-to-show', reveal);
  setTimeout(reveal, 5000);

  win.webContents.on('did-fail-load', (_e, code, desc, url) => {
    logLine(`Load failed ${code} ${desc} ${url}`);
    reveal();
    dialog.showErrorBox('Pasan Hardware POS', `The screens could not be loaded (${desc}).\n\nDetails are in ${LOG_FILE}`);
  });
  win.webContents.on('render-process-gone', async (_e, details) => {
    logLine('Screen stopped: ' + details.reason);
    if (!win || details.reason === 'clean-exit') return;
    const r = await dialog.showMessageBox(win, {
      type: 'error', title: 'Pasan Hardware POS', message: 'The program stopped responding.',
      detail: 'Everything saved before this is kept. Reload to continue.', buttons: ['Reload', 'Close the program'], defaultId: 0
    });
    if (r.response === 0) win.reload(); else app.quit();
  });
  win.webContents.on('console-message', (e) => {
    if (e.level === 'error') logLine('Screen error: ' + e.message);
  });

  win.loadURL('app://pos/index.html');

  // Never open other sites inside the POS window.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('app://pos/')) e.preventDefault();
  });

  // Ctrl+Shift+I opens developer tools for troubleshooting; F11 toggles full screen.
  win.webContents.on('before-input-event', (_e, input) => {
    if (input.type !== 'keyDown') return;
    if (input.control && input.shift && input.key.toLowerCase() === 'i') win.webContents.toggleDevTools();
    if (input.key === 'F11') win.setFullScreen(!win.isFullScreen());
  });

  win.on('closed', () => { win = null; });
}

// Only one copy runs at a time, so two windows never write the same database.
// Opening the program again brings the open window to the front.
const single = app.requestSingleInstanceLock();
if (!single) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) { createWindow(); return; }
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });
  app.whenReady().then(() => {
    ensureDirs();
    logLine(`Start ${app.getVersion()} (${process.platform}, Electron ${process.versions.electron})`);
    try { dailyBackup(); } catch (err) { console.error('backup failed', err); }
    Menu.setApplicationMenu(null);
    serveApp();
    createWindow();
  });
  app.on('window-all-closed', () => app.quit());
}
