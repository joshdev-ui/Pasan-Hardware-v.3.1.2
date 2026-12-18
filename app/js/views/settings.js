// Settings: store details, receipt and printer, users, display, work hours, data and backups.

import * as db from '../db.js';
import * as store from '../store.js';
import { html, $, status, openDialog, confirmBox, alertBox, fmtStamp, stamp } from '../ui.js';
import { saleReceipt, printDoc } from '../print.js';
import { importDialog } from '../import-dialog.js';

let section = 'store';
const SECTIONS = [['store', 'Store'], ['receipt', 'Receipt and printer'], ['users', 'Users'], ['display', 'Display'], ['staff', 'Work hours'], ['data', 'Data and backup']];

export default {
  title: 'Settings',
  render(root, _p, ctx) {
    root.innerHTML = String(html`<div class="page"><div class="page-head"><h1>Settings</h1></div>
      <div class="settings"><nav>${SECTIONS.map(([k, v]) => html`<button type="button" data-s="${k}">${v}</button>`)}</nav><div id="set-body"></div></div></div>`);
    const page = root.firstElementChild;
    const show = () => {
      page.querySelectorAll('[data-s]').forEach(b => b.classList.toggle('on', b.dataset.s === section));
      const old = $('#set-body', page), el = old.cloneNode(false);
      old.replaceWith(el);
      ({ store: storeSec, receipt, users, display, staff: staffSec, data })[section](el, ctx, show);
    };
    page.querySelector('.settings nav').addEventListener('click', e => {
      const b = e.target.closest('[data-s]'); if (!b) return;
      section = b.dataset.s; show();
    });
    show();
  }
};

// Generic form section: fields are [key, label, type, extra]
function formSection(el, title, fields, { note = '', after } = {}) {
  const s = db.settings();
  el.innerHTML = String(html`<section class="panel"><div class="panel-head"><h2>${title}</h2></div>
    <div class="panel-body"><form class="form" data-form autocomplete="off">
      ${fields.map(([k, label, type = 'text', extra = {}]) => {
        if (type === 'textarea') return html`<label class="field full"><span>${label}</span><textarea class="input" name="${k}" rows="3">${s[k]}</textarea>${extra.hint ? html`<span class="hint">${extra.hint}</span>` : ''}</label>`;
        if (type === 'check') return html`<label class="check ${extra.full ? 'full' : ''}"><input type="checkbox" name="${k}" ${s[k] === '1' ? 'checked' : ''}> ${label}</label>`;
        if (type === 'select') return html`<label class="field"><span>${label}</span><select class="select" name="${k}">${extra.options.map(([v, t]) => html`<option value="${v}" ${s[k] === v ? 'selected' : ''}>${t}</option>`)}</select>${extra.hint ? html`<span class="hint">${extra.hint}</span>` : ''}</label>`;
        return html`<label class="field ${extra.full ? 'full' : ''}"><span>${label}</span><input class="input" name="${k}" type="${type}" value="${s[k]}" placeholder="${extra.placeholder || ''}">${extra.hint ? html`<span class="hint">${extra.hint}</span>` : ''}</label>`;
      })}
    </form>${note ? html`<p class="faint" style="font-size:12.5px;margin-top:12px">${note}</p>` : ''}</div>
    <div class="panel-foot"><span class="spacer"></span><button class="btn primary" data-save>Save</button></div></section>`);
  const f = $('[data-form]', el);
  $('[data-save]', el).addEventListener('click', () => {
    const out = {};
    for (const [k, , type] of fields) out[k] = type === 'check' ? (f.elements[k].checked ? '1' : '0') : f.elements[k].value.trim();
    db.setSettings(out);
    db.tx(() => db.log('Settings changed', title));
    status('Settings saved.');
    if (after) after(out);
  });
  return f;
}

function storeSec(el, ctx) {
  formSection(el, 'Store details', [
    ['store_name', 'Store name', 'text', { full: true }],
    ['store_address', 'Address', 'text', { full: true }],
    ['store_phone', 'Phone', 'text', { placeholder: '0917 000 0000' }],
    ['store_tin', 'TIN', 'text', { placeholder: '000-000-000-000' }]
  ], { note: 'These appear on receipts, statements and payslips.', after: () => { const b = document.querySelector('.brand b'); if (b) b.textContent = db.setting('store_name'); } });
}

async function receipt(el, ctx) {
  const printers = db.isDesktop() ? await window.pos.printer.list() : [];
  const f = formSection(el, 'Receipt and printer', [
    ['printer_name', 'Receipt printer', 'select', { options: [['', db.isDesktop() ? 'Ask each time (system dialog)' : 'Browser print dialog'], ...printers.map(p => [p.name, p.displayName + (p.isDefault ? ' (default)' : '')])], hint: db.isDesktop() ? 'Install the printer driver in Windows first.' : 'Printers are listed in the desktop app.' }],
    ['paper_width', 'Paper width', 'select', { options: [['58', '58 mm thermal'], ['80', '80 mm thermal'], ['0', 'Regular paper (A4 or Letter)']] }],
    ['receipt_copies', 'Copies per sale', 'select', { options: [['1', '1'], ['2', '2 (customer and store copy)']] }],
    ['auto_print', 'Print the receipt automatically after each sale', 'check', { full: true }],
    ['receipt_footer', 'Receipt footer', 'textarea', { hint: 'Printed at the bottom of every receipt. Ask your accountant what your receipts must say.' }]
  ], { after: () => ctx.refresh() });
  const foot = el.querySelector('.panel-foot');
  foot.insertAdjacentHTML('afterbegin', String(html`<button class="btn" data-test type="button">Print a test receipt</button>`));
  $('[data-test]', el).addEventListener('click', () => {
    const sample = { receipt_no: 'S-TEST', created_at: stamp(), cashier: store.me().name, customer_name: 'Walk-in', status: 'completed',
      subtotal: 55000, discount: 0, total: 55000, method: 'cash', tendered: 100000, change_due: 45000, reference: '', note: 'Test print',
      lines: [{ name: 'Portland cement, 40 kg', unit: 'bag', qty: 2, price: 27500, total: 55000 }] };
    printDoc(saleReceipt(sample));
  });
  void f;
}

function users(el, ctx, show) {
  const list = store.users({ activeOnly: false });
  const meId = store.me().id;
  el.innerHTML = String(html`<section class="panel"><div class="panel-head"><h2>Users</h2><div class="actions"><button class="btn sm primary" data-add>Add user</button></div></div>
    <table class="grid"><thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Status</th><th></th></tr></thead>
    <tbody>${list.map(u => html`<tr><td class="strong">${u.name}${u.id === meId ? html`<span class="sub">Signed in now</span>` : ''}</td><td class="mono">${u.username}</td>
      <td>${u.role === 'admin' ? 'Admin' : 'Cashier'}</td>
      <td>${u.active ? html`<span class="tag ok">Active</span>` : html`<span class="tag plain faint">Disabled</span>`}</td>
      <td class="n"><button class="btn sm" data-edit="${u.id}">Edit</button> <button class="btn sm" data-pass="${u.id}">Set password</button>
        ${u.id !== meId ? html` <button class="btn sm" data-toggle="${u.id}">${u.active ? 'Disable' : 'Enable'}</button>` : ''}</td></tr>`)}</tbody></table>
    <div class="panel-foot muted" style="font-size:12.5px">Admins: everything, including costs, profit, stock, receiving, staff and payroll, settings and the activity log.
      Cashiers: Register, today's receipts, items (view only, no costs), customers, and staff and payroll. Voids, price changes, discounts, cash out, charges outside a credit limit and daily rates need an admin's username and password. The full list is in the README.</div></section>`);
  el.addEventListener('click', async e => {
    const p = e.target.closest('[data-pass]');
    if (p) { await setPasswordDialog(list.find(x => x.id === +p.dataset.pass)); return; }
    const ed = e.target.closest('[data-edit]');
    if (ed) { editUser(list.find(x => x.id === +ed.dataset.edit), list, show); return; }
    const t = e.target.closest('[data-toggle]');
    if (t) {
      const u = list.find(x => x.id === +t.dataset.toggle);
      if (u.active && u.role === 'admin' && list.filter(x => x.role === 'admin' && x.active).length < 2) { alertBox('Keep one admin', 'There has to be at least one active admin.'); return; }
      db.tx(() => { db.run('UPDATE users SET active = ? WHERE id = ?', [u.active ? 0 : 1, u.id]); db.log(u.active ? 'User disabled' : 'User enabled', u.name); });
      show();
      return;
    }
    if (e.target.closest('[data-add]')) addUser(show);
  });
}

function editUser(u, list, show) {
  const lastAdmin = u.role === 'admin' && list.filter(x => x.role === 'admin' && x.active).length < 2;
  const dlg = openDialog({
    title: 'Edit user', width: 440,
    body: html`<form class="form" data-form autocomplete="off">
      <label class="field full"><span>Name shown on receipts</span><input class="input" name="name" value="${u.name}"></label>
      <label class="field"><span>Username</span><input class="input" value="${u.username}" readonly></label>
      <label class="field"><span>Role</span><select class="select" name="role" ${lastAdmin ? 'disabled' : ''}><option value="cashier" ${u.role === 'cashier' ? 'selected' : ''}>Cashier</option><option value="admin" ${u.role === 'admin' ? 'selected' : ''}>Admin</option></select></label>
    </form>${lastAdmin ? html`<p class="faint" style="font-size:12.5px;margin-top:10px">This is the only admin, so the role stays Admin.</p>` : ''}<div class="error"></div>`,
    foot: html`<button class="btn" data-close>Cancel</button><button class="btn primary" data-ok>Save</button>`
  });
  const f = dlg.$('[data-form]');
  dlg.$('[data-ok]').addEventListener('click', () => {
    const name = f.elements.name.value.trim();
    if (!name) { dlg.$('.error').textContent = 'Enter a name.'; return; }
    const role = lastAdmin ? 'admin' : f.elements.role.value;
    db.tx(() => { db.run('UPDATE users SET name = ?, role = ? WHERE id = ?', [name, role, u.id]); db.log('User updated', `${name} (${role === 'admin' ? 'Admin' : 'Cashier'})`); });
    dlg.close(true);
  });
  dlg.done.then(v => { if (v) { status('User saved. Changes show at the next sign-in.'); show(); } });
}

function setPasswordDialog(u) {
  const dlg = openDialog({
    title: `Set password for ${u.name}`, width: 400,
    body: html`<form class="form c1" data-form autocomplete="off">
      <label class="field"><span>New password</span><input class="input" name="a" type="password" autocomplete="new-password"><span class="hint">At least ${store.PASSWORD_MIN} characters.</span></label>
      <label class="field"><span>Type it again</span><input class="input" name="b" type="password" autocomplete="new-password"></label>
    </form><div class="error"></div>`,
    foot: html`<button class="btn" data-close>Cancel</button><button class="btn primary" data-ok>Save password</button>`
  });
  const f = dlg.$('[data-form]');
  f.elements.a.focus();
  dlg.$('[data-ok]').addEventListener('click', async () => {
    const a = f.elements.a.value, b = f.elements.b.value;
    const problem = store.passwordProblem(a);
    if (problem) { dlg.$('.error').textContent = problem; return; }
    if (a !== b) { dlg.$('.error').textContent = 'The two passwords do not match.'; return; }
    await store.setPassword(u.id, a);
    dlg.close(true);
  });
  return dlg.done.then(v => { if (v) status(`Password for ${u.name} changed.`); });
}

function addUser(show) {
  const dlg = openDialog({
    title: 'Add user', width: 480,
    body: html`<form class="form" data-form autocomplete="off">
      <label class="field"><span>Name shown on receipts</span><input class="input" name="name"></label>
      <label class="field"><span>Username</span><input class="input" name="username" autocapitalize="off" spellcheck="false"></label>
      <label class="field"><span>Role</span><select class="select" name="role"><option value="cashier">Cashier</option><option value="admin">Admin</option></select></label>
      <span></span>
      <label class="field"><span>Password</span><input class="input" name="pw" type="password" autocomplete="new-password"><span class="hint">At least ${store.PASSWORD_MIN} characters.</span></label>
      <label class="field"><span>Type it again</span><input class="input" name="pw2" type="password" autocomplete="new-password"></label>
    </form><div class="error"></div>`,
    foot: html`<button class="btn" data-close>Cancel</button><button class="btn primary" data-ok>Add user</button>`
  });
  const f = dlg.$('[data-form]');
  f.elements.name.focus();
  dlg.$('[data-ok]').addEventListener('click', async () => {
    const name = f.elements.name.value.trim(), username = f.elements.username.value.trim().toLowerCase(), pw = f.elements.pw.value;
    const err = m => { dlg.$('.error').textContent = m; };
    if (!name || !username) return err('Enter a name and a username.');
    if (!/^[a-z0-9._-]{3,20}$/.test(username)) return err('Username: 3 to 20 letters or numbers, no spaces.');
    if (db.one('SELECT id FROM users WHERE username = ?', [username])) return err('That username is taken.');
    const problem = store.passwordProblem(pw);
    if (problem) return err(problem);
    if (pw !== f.elements.pw2.value) return err('The two passwords do not match.');
    await store.createUser({ username, name, role: f.elements.role.value, password: pw });
    dlg.close(true);
  });
  dlg.done.then(v => { if (v) { status('User added.'); show(); } });
}

function display(el, ctx) {
  formSection(el, 'Display', [
    ['theme', 'Theme', 'select', { options: [['light', 'Light'], ['dark', 'Dark'], ['system', 'Follow Windows setting']] }],
    ...(db.isDesktop() ? [['fullscreen', 'Start in full screen (F11 switches)', 'check', { full: true }]] : []),
    ['allow_negative_stock', 'Allow selling more than the recorded stock', 'check', { full: true }]
  ], {
    note: 'Allowing negative stock helps when deliveries are recorded late, but stock counts will be off until they are.',
    after: out => {
      const t = out.theme === 'system' ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : out.theme;
      document.documentElement.dataset.theme = t;
      try { localStorage.setItem('pasan-theme', t); } catch { /* ignore */ }
      if (db.isDesktop()) window.pos.app.fullscreen(out.fullscreen === '1');
    }
  });
}

function staffSec(el) {
  formSection(el, 'Work hours', [
    ['work_start', 'Work starts at', 'time'],
    ['work_hours', 'Paid hours per day', 'number'],
    ['break_hours', 'Unpaid break (hours)', 'number'],
    ['ot_multiplier', 'Overtime pay multiplier', 'number', { hint: '1.25 means 125% of the hourly rate.' }]
  ], { note: 'Used by Attendance and Payroll. Anyone who clocks in after the start time is marked late.' });
}

async function data(el, ctx, show) {
  const info = db.isDesktop() ? await window.pos.app.info() : null;
  const counts = db.one(`SELECT (SELECT COUNT(*) FROM items) AS items, (SELECT COUNT(*) FROM sales) AS sales, (SELECT COUNT(*) FROM customers) AS customers, (SELECT COUNT(*) FROM activity) AS log`);
  el.innerHTML = String(html`<section class="panel"><div class="panel-head"><h2>Data and backup</h2></div>
    <div class="panel-body">
      <dl class="kv">
        ${info ? html`<dt>Database file</dt><dd class="mono">${info.dbFile}</dd><dt>Daily backups</dt><dd class="mono">${info.backupDir}</dd>` : html`<dt>Stored in</dt><dd>This browser only (preview)</dd>`}
        <dt>Last saved</dt><dd>${db.savedAt() ? fmtStamp(stamp(db.savedAt())) : 'Not yet this session'}</dd>
        <dt>Contents</dt><dd>${counts.items} items, ${counts.sales} sales, ${counts.customers} customers, ${counts.log} log entries</dd>
      </dl>
      <p class="muted" style="margin-top:14px;font-size:13px">${info ? 'A copy of the database is kept automatically each day for the last 30 days. Also copy it to a USB drive or another computer every week.' : 'In the browser preview, data stays in this browser. Use the desktop app for the store.'}</p>
    </div>
    <div class="panel-foot">
      <button class="btn" data-import>Import from old system</button>
      ${info ? html`<button class="btn" data-open>Open data folder</button><button class="btn" data-backup>Save a backup copy</button><button class="btn" data-restore>Restore from backup</button>`
        : html`<button class="btn" data-download>Download database file</button>`}
      <span class="spacer"></span><button class="btn danger" data-reset>${info ? 'Erase all data' : 'Reset preview data'}</button>
    </div></section>`);
  el.addEventListener('click', async e => {
    if (e.target.closest('[data-import]')) { if (await importDialog()) { ctx.refresh(); show(); } return; }
    if (e.target.closest('[data-open]')) window.pos.app.openDataFolder();
    if (e.target.closest('[data-backup]')) {
      await db.save();
      const r = await window.pos.db.backupTo();
      if (r.ok) { status('Backup saved to ' + r.file); db.tx(() => db.log('Backup saved', r.file)); }
    }
    if (e.target.closest('[data-restore]')) {
      if (!(await confirmBox({ title: 'Restore from backup', message: 'This replaces everything in the current database with the backup. The current data is copied to the backups folder first.', ok: 'Choose backup file', danger: true }))) return;
      const r = await window.pos.db.restoreFrom();
      if (r.error) { alertBox('Restore failed', r.error); return; }
      if (r.ok) { await db.replaceWith(r.bytes); await alertBox('Restored', 'The backup was restored. Sign in again.'); location.reload(); }
    }
    if (e.target.closest('[data-download]')) {
      const bytes = db.exportBytes();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
      a.download = 'pasan.db'; a.click();
    }
    if (e.target.closest('[data-reset]')) {
      const ok = await confirmBox({ title: info ? 'Erase all data' : 'Reset preview', message: info ? 'This deletes every item, sale, customer and setting. Save a backup first. This cannot be undone here.' : 'Start the preview again with fresh sample data?', ok: info ? 'Erase everything' : 'Reset', danger: true });
      if (!ok) return;
      await db.reset();
      location.hash = '';
      location.reload();
    }
  });
}
