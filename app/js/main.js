// App start: open the database, sign in, then the main window with its menu and status bar.

import * as db from './db.js';
import * as store from './store.js';
import { html, $, status, fmtTime, popupMenu, openDialog, confirmBox } from './ui.js';
import { ensureAccounts, seedCatalog, seedDemo } from './seed.js';
import loginView from './views/login.js';
import overview from './views/overview.js';
import register from './views/register.js';
import sales from './views/sales.js';
import items from './views/items.js';
import receiving from './views/receiving.js';
import customers from './views/customers.js';
import staff from './views/staff.js';
import settingsView from './views/settings.js';
import activity from './views/activity.js';

const VIEWS = { overview, register, sales, items, receiving, customers, staff, settings: settingsView, activity };
// [screen, label, admin only]. Cashiers see Register, Sales (today's receipts), Items (view only), Customers and Staff.
const NAV = [
  ['overview', 'Overview', true],
  ['register', 'Register'],
  ['sales', 'Sales'],
  ['items', 'Items'],
  ['receiving', 'Receiving', true],
  ['customers', 'Customers'],
  ['staff', 'Staff'],
  ['activity', 'Activity', true],
  ['settings', 'Settings', true]
];

const app = document.getElementById('app');
let current = null;      // active view module
let currentName = '';
let clockTimer = null;

export function applyTheme(t = db.setting('theme')) {
  let theme = t;
  if (t === 'system') theme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem('pasan-theme', theme); } catch { /* storage blocked */ }
}

async function boot() {
  try {
    await db.open();
    // New or erased database: starting accounts and the item list at zero stock.
    // The browser preview also gets sample sales, customers and staff.
    const demo = !db.isDesktop();
    const created = await ensureAccounts({ demo });
    if (created && !db.value('SELECT COUNT(*) FROM items')) {
      seedCatalog({ withStock: demo });
      if (demo) seedDemo();
    }
    applyTheme();
    if (db.isDesktop() && db.setting('fullscreen') === '1') window.pos.app.fullscreen(true);
    showLogin();
  } catch (err) {
    console.error(err);
    app.innerHTML = String(html`<div class="boot"><div style="max-width:520px;text-align:center">
      <h2 style="margin-bottom:8px">The database could not be opened</h2>
      <p class="muted">${String(err && err.message || err)}</p></div></div>`);
  }
}

function showLogin() {
  teardown();
  loginView.render(app, { onSignedIn: user => { store.signIn(user); afterSignIn(); } });
}

function afterSignIn() {
  showShell();
  const start = location.hash.slice(2).split('?')[0];
  go(VIEWS[start] && allowed(start) ? location.hash.slice(2) : (store.isAdmin() ? 'overview' : 'register'));
}

function allowed(name) {
  const n = NAV.find(x => x[0] === name);
  return !n || !n[2] || store.isAdmin();
}

function showShell() {
  const u = store.me();
  app.innerHTML = String(html`
    <div class="frame">
      <header class="topbar">
        <div class="brand"><img src="img/mark.png" alt=""><b>${db.setting('store_name')}</b></div>
        <nav class="nav">${NAV.filter(n => !n[2] || store.isAdmin()).map(([k, label]) => html`<a href="#/${k}" data-nav="${k}">${label}</a>`)}</nav>
        <div class="topright">
          <span class="shift-chip" id="shift-chip"></span>
          <button class="userbtn" id="userbtn" type="button">${u.name} <span class="role">${u.role === 'admin' ? 'Admin' : 'Cashier'}</span><i class="caret"></i></button>
          <span class="clock" id="clock"></span>
        </div>
      </header>
      <main class="content" id="content"></main>
      <footer class="statusbar">
        <span class="msg" id="status-msg">Signed in: ${u.name}</span>
        <span class="cell" id="st-saved"></span>
        <span class="cell" id="st-printer"></span>
        <span class="cell">${db.isDesktop() ? 'Desktop' : 'Browser preview'}</span>
      </footer>
    </div>`);

  $('#userbtn').addEventListener('click', e => popupMenu(e.currentTarget, [
    { head: `${u.name} · ${u.username}` },
    { label: 'Change my password', run: changeMyPassword },
    { label: 'Switch user', hint: 'Ctrl+L', run: lock },
    { label: document.documentElement.dataset.theme === 'dark' ? 'Light theme' : 'Dark theme', run: toggleTheme },
    ...(db.isDesktop() ? [{ label: 'Full screen', hint: 'F11', run: () => window.pos.app.fullscreen(true) }] : []),
    '-',
    { label: 'Sign out', run: signOut },
    ...(db.isDesktop() ? [{ label: 'Close the program', run: quit }] : [])
  ]));

  const tick = () => { const el = $('#clock'); if (el) el.textContent = fmtTime(new Date().toTimeString().slice(0, 5)); };
  tick();
  clockTimer = setInterval(tick, 15000);
  refreshChrome();
}

export function refreshChrome() {
  const sh = store.openShift();
  const chip = $('#shift-chip');
  if (chip) {
    chip.className = 'shift-chip' + (sh ? ' open' : '');
    chip.textContent = sh ? `Shift since ${fmtTime(sh.opened_at)}` : '';
  }
  const p = $('#st-printer');
  if (p) {
    const s = db.settings();
    p.textContent = s.printer_name ? `Printer: ${s.printer_name} (${s.paper_width} mm)` : 'Printer: not set';
  }
  const saved = $('#st-saved');
  if (saved && db.savedAt()) saved.textContent = 'Saved ' + fmtTime(db.savedAt().toTimeString().slice(0, 5));
}

db.onSaved((at, err) => {
  const el = $('#st-saved');
  if (!el) return;
  if (err) { el.textContent = 'Not saved'; el.classList.add('bad'); status(err, 'err'); }
  else { el.textContent = 'Saved ' + fmtTime(at.toTimeString().slice(0, 5)); el.classList.remove('bad'); }
});

function changeMyPassword() {
  const u = store.me();
  const dlg = openDialog({
    title: 'Change my password', width: 400,
    body: html`<form class="form c1" data-form autocomplete="off">
      <label class="field"><span>Current password</span><input class="input" name="cur" type="password" autocomplete="current-password"></label>
      <label class="field"><span>New password</span><input class="input" name="a" type="password" autocomplete="new-password"><span class="hint">At least ${store.PASSWORD_MIN} characters.</span></label>
      <label class="field"><span>Type the new password again</span><input class="input" name="b" type="password" autocomplete="new-password"></label>
    </form><div class="error"></div>`,
    foot: html`<button class="btn" data-close>Cancel</button><button class="btn primary" data-ok>Change password</button>`
  });
  const f = dlg.$('[data-form]');
  f.elements.cur.focus();
  dlg.$('[data-ok]').addEventListener('click', async () => {
    const err = m => { dlg.$('.error').textContent = m; };
    const check = await store.checkLogin(u.username, f.elements.cur.value);
    if (check.error) return err(check.error === 'Wrong username or password.' ? 'The current password is wrong.' : check.error);
    const problem = store.passwordProblem(f.elements.a.value);
    if (problem) return err(problem);
    if (f.elements.a.value !== f.elements.b.value) return err('The two new passwords do not match.');
    if (f.elements.a.value === f.elements.cur.value) return err('Choose a password different from the current one.');
    await store.setPassword(u.id, f.elements.a.value);
    dlg.close(true);
  });
  dlg.done.then(v => { if (v) status('Your password was changed.'); });
}

function toggleTheme() {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  db.setSettings({ theme: next });
  applyTheme(next);
}

async function lock() {
  if (current && current.canLeave && !(await current.canLeave())) return;
  store.signOut();
  showLogin();
}
async function signOut() {
  if (current && current.canLeave && !(await current.canLeave())) return;
  store.signOut();
  location.hash = '';
  showLogin();
}
async function quit() {
  if (current && current.canLeave && !(await current.canLeave())) return;
  if (await confirmBox({ title: 'Close the program', message: 'Close Pasan Hardware POS?', ok: 'Close' })) {
    store.signOut();
    await db.save();
    window.pos.app.quit();
  }
}

function teardown() {
  if (current && current.destroy) current.destroy();
  current = null;
  currentName = '';
  clearInterval(clockTimer);
}

// ---------- routing ----------
export function go(path) {
  const target = '#/' + path;
  if (location.hash !== target) location.hash = target;
  else route();
}

let leaving = false;
async function route() {
  if (!store.me() || !$('#content')) return;
  const [name, query] = location.hash.slice(2).split('?');
  const view = VIEWS[name];
  if (!view || !allowed(name)) { go(store.isAdmin() ? 'overview' : 'register'); return; }
  if (current && currentName !== name && current.canLeave && !leaving) {
    leaving = true;
    const ok = await current.canLeave();
    leaving = false;
    if (!ok) { history.replaceState(null, '', '#/' + currentName); return; }
  }
  if (current && current.destroy) current.destroy();
  current = view;
  currentName = name;
  document.querySelectorAll('[data-nav]').forEach(a => a.classList.toggle('active', a.dataset.nav === name));
  const params = Object.fromEntries(new URLSearchParams(query || ''));
  const root = $('#content');
  root.scrollTop = 0;
  root.innerHTML = '';
  document.title = `${view.title} · ${db.setting('store_name')}`;
  try {
    view.render(root, params, { go, refresh: refreshChrome });
  } catch (err) {
    console.error(err);
    root.innerHTML = String(html`<div class="page"><div class="panel"><div class="empty">This screen could not be shown: ${String(err.message || err)}</div></div></div>`);
  }
}
window.addEventListener('hashchange', route);

document.addEventListener('keydown', e => {
  if (!store.me() || document.querySelector('dialog[open]')) return;
  if (e.ctrlKey && e.key.toLowerCase() === 'l') { e.preventDefault(); lock(); return; }
  if (current && current.onKey) current.onKey(e);
});

window.addEventListener('error', e => status('Error: ' + (e.message || 'unexpected problem'), 'err'));
window.addEventListener('unhandledrejection', e => status('Error: ' + ((e.reason && e.reason.message) || 'unexpected problem'), 'err'));

boot();
