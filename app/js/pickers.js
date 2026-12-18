// Shared dialogs: customer picker, admin approval, item picker.

import * as db from './db.js';
import * as store from './store.js';
import { html, openDialog, peso, stamp, status, qty, phoneFmt } from './ui.js';

// Resolves with a customer row, null for walk-in, or undefined if cancelled.
export function pickCustomer({ allowWalkIn = true, title = 'Customer' } = {}) {
  const bals = store.balances();
  const dlg = openDialog({
    title, width: 600,
    body: html`
      <div style="display:flex;gap:8px">
        <input class="input" style="flex:1;height:40px" data-q placeholder="Search name or phone">
        <button class="btn" style="height:40px" data-new type="button">New customer</button>
      </div>
      <div class="pick-list" data-list></div>
      <form class="form hidden" data-form style="margin-top:14px">
        <label class="field"><span>Name</span><input class="input" name="name" required></label>
        <label class="field"><span>Mobile number</span><input class="input" name="phone" inputmode="numeric" maxlength="11" placeholder="09xxxxxxxxx"></label>
        <label class="field full"><span>Address</span><input class="input" name="address"></label>
        <div class="full" style="display:flex;gap:8px;justify-content:flex-end"><button class="btn" type="button" data-cancelnew>Cancel</button><button class="btn primary">Save and use</button></div>
        <div class="error full"></div>
      </form>`,
    foot: html`${allowWalkIn ? html`<button class="btn" data-walkin>Walk-in customer</button>` : ''}<button class="btn" data-close>Cancel</button>`
  });
  const q = dlg.$('[data-q]'), list = dlg.$('[data-list]');
  let rows = [], kb = 0;
  const draw = () => {
    const words = q.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const where = ['active = 1'], params = [];
    for (const w of words) { where.push('(lower(name) LIKE ? OR phone LIKE ?)'); params.push(`%${w}%`, `%${w}%`); }
    rows = db.all(`SELECT * FROM customers WHERE ${where.join(' AND ')} ORDER BY name LIMIT 80`, params);
    kb = Math.min(kb, Math.max(0, rows.length - 1));
    list.innerHTML = String(rows.length ? html`${rows.map((c, i) => html`<button type="button" data-id="${c.id}" class="${i === kb ? 'kb' : ''}">
        <b>${c.name}</b><span class="r ${(bals.get(c.id) || 0) > 0 ? 'warn' : 'faint'}">${(bals.get(c.id) || 0) > 0 ? 'Owes ' + peso(bals.get(c.id)) : 'No balance'}</span>
        <small>${phoneFmt(c.phone) || 'No phone'}${c.address ? ' · ' + c.address : ''}</small><span></span></button>`)}`
      : html`<div class="empty">No customer found. Use New customer to add one.</div>`);
  };
  draw();
  q.addEventListener('input', () => { kb = 0; draw(); });
  q.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') { kb = Math.min(rows.length - 1, kb + 1); draw(); e.preventDefault(); }
    if (e.key === 'ArrowUp') { kb = Math.max(0, kb - 1); draw(); e.preventDefault(); }
    if (e.key === 'Enter' && rows[kb]) { e.preventDefault(); dlg.close(rows[kb]); }
  });
  list.addEventListener('click', e => {
    const b = e.target.closest('[data-id]');
    if (b) dlg.close(rows.find(r => r.id === +b.dataset.id));
  });
  const form = dlg.$('[data-form]');
  dlg.$('[data-new]').addEventListener('click', () => { form.classList.remove('hidden'); form.name.value = q.value; form.name.focus(); });
  dlg.$('[data-cancelnew]').addEventListener('click', () => form.classList.add('hidden'));
  form.addEventListener('submit', e => {
    e.preventDefault();
    const name = form.name.value.trim(), phone = form.phone.value.trim();
    if (!name) return;
    if (phone && !/^09\d{9}$/.test(phone)) { form.querySelector('.error').textContent = 'Mobile number should be 11 digits starting with 09.'; return; }
    const id = db.tx(() => {
      const r = db.run('INSERT INTO customers(name, phone, address, created_at) VALUES (?, ?, ?, ?)', [name, phone, form.address.value.trim(), stamp()]);
      db.log('Customer added', name);
      return r.id;
    });
    status(`Customer ${name} added.`);
    dlg.close(store.customer(id));
  });
  if (allowWalkIn) dlg.$('[data-walkin]').addEventListener('click', () => dlg.close(null));
  q.focus();
  return dlg.done;
}

// Asks an admin to approve with their username and password. Resolves with { id, name } or null.
// When an admin is the one signed in, no second sign-in is needed.
export function adminApproval(reason) {
  if (store.isAdmin()) return Promise.resolve({ id: store.me().id, name: store.me().name });
  const dlg = openDialog({
    title: 'Admin approval', width: 400,
    body: html`<p class="muted" style="margin-bottom:14px">${reason}</p>
      <form class="form c1" data-form autocomplete="off">
        <label class="field"><span>Admin username</span><input class="input" name="u" autocapitalize="off" spellcheck="false"></label>
        <label class="field"><span>Password</span><input class="input" name="p" type="password"></label>
      </form><div class="error"></div>`,
    foot: html`<button class="btn" data-close>Cancel</button><button class="btn primary" data-ok>Approve</button>`
  });
  const f = dlg.$('[data-form]');
  let busy = false;
  const submit = async () => {
    if (busy) return;
    busy = true;
    const r = await store.adminApprove(f.elements.u.value, f.elements.p.value);
    busy = false;
    if (r.error) { dlg.$('.error').textContent = r.error; f.elements.p.value = ''; f.elements.p.focus(); return; }
    dlg.close({ id: r.user.id, name: r.user.name });
  };
  dlg.$('[data-ok]').addEventListener('click', submit);
  f.addEventListener('submit', e => { e.preventDefault(); submit(); });
  f.elements.u.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); f.elements.p.focus(); } });
  f.elements.p.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
  f.elements.u.focus();
  return dlg.done.then(v => v || null);
}

// Text field with a dropdown of matching items. onPick(item) is called when one is chosen.
export function itemAutocomplete(input, onPick, { includeInactive = false } = {}) {
  const wrap = input.parentElement;
  wrap.classList.add('ac');
  let box = null, rows = [], kb = 0;
  const close = () => { if (box) { box.remove(); box = null; } };
  const draw = () => {
    const v = input.value.trim();
    if (!v) { close(); return; }
    const exact = store.findByCode(v);
    rows = exact ? [exact] : store.searchItems(v, { limit: 12, includeInactive });
    if (!box) { box = document.createElement('div'); box.className = 'ac-list'; wrap.appendChild(box); }
    kb = Math.min(kb, Math.max(0, rows.length - 1));
    box.innerHTML = String(rows.length ? html`${rows.map((r, i) => html`<button type="button" data-id="${r.id}" class="${i === kb ? 'kb' : ''}"><span>${r.name} <small>${r.sku}</small></span><small>${qty(r.stock)} ${r.unit}</small></button>`)}`
      : html`<div class="empty" style="padding:12px">No item matches.</div>`);
  };
  input.addEventListener('input', () => { kb = 0; draw(); });
  input.addEventListener('keydown', e => {
    if (!box) return;
    if (e.key === 'ArrowDown') { kb = Math.min(rows.length - 1, kb + 1); draw(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { kb = Math.max(0, kb - 1); draw(); e.preventDefault(); }
    else if (e.key === 'Enter') { e.preventDefault(); if (rows[kb]) { onPick(rows[kb]); input.value = ''; close(); } }
    else if (e.key === 'Escape') { close(); e.stopPropagation(); }
  });
  wrap.addEventListener('mousedown', e => {
    const b = e.target.closest('.ac-list [data-id]');
    if (!b) return;
    e.preventDefault();
    onPick(rows.find(r => r.id === +b.dataset.id));
    input.value = ''; close(); input.focus();
  });
  input.addEventListener('blur', () => setTimeout(close, 150));
}
