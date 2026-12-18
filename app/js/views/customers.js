// Customers and charge accounts (utang): balances, payments, statements.

import * as db from '../db.js';
import * as store from '../store.js';
import { html, $, peso, amt, toCents, centsToInput, stamp, fmtDay, fmtTime, openDialog, status, debounce, confirmBox, phoneFmt } from '../ui.js';
import { paymentReceipt, statement, printDoc } from '../print.js';
import { showSale } from './sales.js';

const state = { q: '', filter: '', id: null, tab: 'account' };

export default {
  title: 'Customers',
  render(root, params, ctx) {
    if (params.filter) state.filter = params.filter;
    if (params.id) state.id = +params.id;
    root.innerHTML = String(html`
      <div class="page wide">
        <div class="page-head"><h1>Customers</h1><span class="sub" id="recv"></span>
          <div class="actions"><button class="btn primary" data-new>New customer</button></div></div>
        <div class="split">
          <section class="panel listpane">
            <div class="panel-head" style="gap:6px;padding:0 8px">
              <input class="input" data-q placeholder="Search name or phone" value="${state.q}" style="flex:1;height:30px">
              <div class="seg"><button type="button" data-f="">All</button><button type="button" data-f="owing">Owing</button></div>
            </div>
            <div class="cust-list" id="clist"></div>
          </section>
          <div id="detail"></div>
        </div>
      </div>`);
    const page = root.firstElementChild;
    const markF = () => page.querySelectorAll('[data-f]').forEach(b => b.classList.toggle('on', b.dataset.f === state.filter));
    markF();
    $('[data-q]', page).addEventListener('input', debounce(e => { state.q = e.target.value.trim(); drawList(page); }, 150));
    page.querySelector('.seg').addEventListener('click', e => {
      const b = e.target.closest('[data-f]'); if (!b) return;
      state.filter = b.dataset.f; markF(); drawList(page);
    });
    $('#clist', page).addEventListener('click', e => {
      const b = e.target.closest('[data-id]'); if (!b) return;
      state.id = +b.dataset.id; drawList(page); drawDetail(page, ctx);
    });
    $('[data-new]', page).addEventListener('click', () => editCustomer(null, id => { state.id = id; drawList(page); drawDetail(page, ctx); }));
    $('#detail', page).addEventListener('click', e => onDetailClick(e, page, ctx));
    drawList(page);
    drawDetail(page, ctx);
  }
};

function onDetailClick(e, page, ctx) {
  const c = state.id ? store.customer(state.id) : null;
  if (!c) return;
  const el = $('#detail', page);
  const redraw = () => { drawList(page); drawDetail(page, ctx); };
  const t = e.target.closest('[data-t]');
  if (t) { state.tab = t.dataset.t; markTab(el); drawTab(el, c); return; }
  const s = e.target.closest('[data-sale]');
  if (s) { showSale(+s.dataset.sale, redraw); return; }
  const a = e.target.closest('[data-a]');
  if (!a) return;
  if (a.dataset.a === 'edit') editCustomer(c.id, redraw);
  if (a.dataset.a === 'sale') ctx.go('register?customer=' + c.id);
  if (a.dataset.a === 'statement') printDoc(statement(c, store.ledger(c.id), store.balance(c.id)), { kind: 'page' });
  if (a.dataset.a === 'pay') receivePayment(c, redraw);
}

function markTab(el) { el.querySelectorAll('[data-t]').forEach(b => b.classList.toggle('on', b.dataset.t === state.tab)); }

function drawList(page) {
  const bals = store.balances();
  const total = [...bals.values()].filter(v => v > 0).reduce((a, v) => a + v, 0);
  const n = [...bals.values()].filter(v => v > 0).length;
  $('#recv', page).textContent = !store.isAdmin() ? '' : n ? `${peso(total)} owed across ${n} ${n === 1 ? 'account' : 'accounts'}` : 'No balances owed';
  const w = ['active = 1'], p = [];
  for (const word of state.q.toLowerCase().split(/\s+/).filter(Boolean)) { w.push('(lower(name) LIKE ? OR phone LIKE ?)'); p.push(`%${word}%`, `%${word}%`); }
  let rows = db.all(`SELECT * FROM customers WHERE ${w.join(' AND ')} ORDER BY name`, p);
  if (state.filter === 'owing') rows = rows.filter(c => (bals.get(c.id) || 0) > 0).sort((a, b) => bals.get(b.id) - bals.get(a.id));
  if (state.id == null && rows.length) state.id = rows[0].id;
  $('#clist', page).innerHTML = String(rows.length ? html`${rows.map(c => {
    const b = bals.get(c.id) || 0;
    return html`<button type="button" data-id="${c.id}" class="${c.id === state.id ? 'on' : ''}">
      <b>${c.name}</b><span class="bal ${b > 0 ? 'warn' : 'faint'}">${b > 0 ? peso(b) : '—'}</span>
      <small>${phoneFmt(c.phone) || 'No phone'}</small><span></span></button>`;
  })}` : html`<div class="empty">${state.filter === 'owing' ? 'No one owes the store.' : 'No customers found.'}</div>`);
}

function drawDetail(page, ctx) {
  const el = $('#detail', page);
  const c = state.id ? store.customer(state.id) : null;
  if (!c) { el.innerHTML = String(html`<section class="panel"><div class="empty">Choose a customer on the left, or add a new one.</div></section>`); return; }
  const bal = store.balance(c.id);
  const age = store.oldestUnpaid(c.id);
  const stats = db.one("SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS t, MAX(created_at) AS last FROM sales WHERE customer_id = ? AND status = 'completed'", [c.id]);
  el.innerHTML = String(html`
    <section class="panel">
      <div class="panel-head" style="height:auto;padding:12px 14px">
        <div><h2 style="font-size:16px">${c.name}</h2>
          <div class="muted" style="font-size:12.5px">${[phoneFmt(c.phone), c.address].filter(Boolean).join(' · ') || 'No contact details'}${c.note ? ' · ' + c.note : ''}</div></div>
        <div class="actions">
          <button class="btn sm" data-a="edit">Edit</button>
          <button class="btn sm" data-a="statement">Print statement</button>
          <button class="btn sm" data-a="sale">New sale</button>
          <button class="btn sm primary" data-a="pay" ${bal > 0 ? '' : 'disabled'}>Receive payment</button>
        </div>
      </div>
      <div class="figures" style="border:0;border-bottom:1px solid var(--line);border-radius:0;margin:0">
        <div class="fig"><div class="label">Balance owed</div><div class="value ${bal > 0 ? 'warn' : ''}">${peso(bal)}</div><div class="note">${c.credit_limit ? 'Credit limit ' + peso(c.credit_limit) : 'Credit limit not set'}</div></div>
        <div class="fig"><div class="label">Oldest unpaid</div><div class="value">${age ? age.days + (age.days === 1 ? ' day' : ' days') : '—'}</div><div class="note">${age ? 'since ' + fmtDay(age.since) : 'Nothing unpaid'}</div></div>
        <div class="fig"><div class="label">Purchases</div><div class="value">${peso(stats.t)}</div><div class="note">${stats.n} ${stats.n === 1 ? 'sale' : 'sales'}</div></div>
        <div class="fig"><div class="label">Last purchase</div><div class="value" style="font-size:17px">${stats.last ? fmtDay(stats.last) : '—'}</div><div class="note">&nbsp;</div></div>
      </div>
      <div style="padding:0 14px"><div class="tabs" style="margin:0"><button type="button" data-t="account">Account</button><button type="button" data-t="purchases">All purchases</button></div></div>
      <div id="tabbody"></div>
    </section>`);
  markTab(el);
  drawTab(el, c);
}

function drawTab(el, c) {
  const tb = $('#tabbody', el);
  if (state.tab === 'account') {
    const rows = store.ledger(c.id).reverse();
    tb.innerHTML = String(rows.length ? html`<div class="table-wrap" style="max-height:calc(100vh - 360px)"><table class="grid">
      <thead><tr><th>Date</th><th>Reference</th><th>Details</th><th class="n">Charge</th><th class="n">Payment</th><th class="n">Balance</th></tr></thead>
      <tbody>${rows.map(r => html`<tr class="${r.sale_id ? 'click' : ''}" ${r.sale_id ? html`data-sale="${r.sale_id}"` : ''}>
        <td class="nowrap">${fmtDay(r.created_at)}, ${fmtTime(r.created_at)}</td><td class="mono">${r.ref}</td>
        <td>${r.kind === 'charge' ? 'Purchase on account' : html`Payment <span class="muted">${r.note}</span>`}</td>
        <td class="n">${r.kind === 'charge' ? amt(r.amount) : ''}</td><td class="n ok">${r.kind === 'payment' ? amt(r.amount) : ''}</td>
        <td class="n strong">${amt(r.balance)}</td></tr>`)}</tbody></table></div>`
      : html`<div class="empty">No charges or payments on this account.</div>`);
  } else {
    const rows = db.all('SELECT * FROM sales WHERE customer_id = ? ORDER BY created_at DESC LIMIT 300', [c.id]);
    tb.innerHTML = String(rows.length ? html`<div class="table-wrap" style="max-height:calc(100vh - 360px)"><table class="grid">
      <thead><tr><th>Receipt</th><th>Date</th><th>Payment</th><th class="n">Total</th><th>Status</th></tr></thead>
      <tbody>${rows.map(r => html`<tr class="click ${r.status === 'void' ? 'void' : ''}" data-sale="${r.id}"><td class="mono">${r.receipt_no}</td><td>${fmtDay(r.created_at)}, ${fmtTime(r.created_at)}</td>
        <td>${store.METHODS[r.method]}</td><td class="n strong">${peso(r.total)}</td><td class="keep">${r.status === 'void' ? html`<span class="tag bad">Voided</span>` : html`<span class="tag ok">Completed</span>`}</td></tr>`)}</tbody></table></div>`
      : html`<div class="empty">No purchases recorded for this customer.</div>`);
  }
  }


function receivePayment(c, after) {
  const bal = store.balance(c.id);
  let method = 'cash';
  const dlg = openDialog({
  title: `Payment from ${c.name}`, width: 480,
  body: html`<div class="due" style="padding-top:0"><span>Balance owed</span><b>${peso(bal)}</b></div>
    <div class="seg" data-m style="margin-bottom:12px"><button type="button" class="on" data-v="cash">Cash</button><button type="button" data-v="gcash">GCash</button><button type="button" data-v="bank">Bank transfer</button></div>
    <div class="form">
      <label class="field"><span>Amount received</span><input class="input num" data-amt inputmode="decimal" style="height:44px;font-size:18px"></label>
      <div class="field"><span>&nbsp;</span><button type="button" class="btn" data-full style="height:44px">Full balance</button></div>
      <label class="field"><span>Reference</span><input class="input" data-ref placeholder="GCash or bank reference"></label>
      <label class="field"><span>Note</span><input class="input" data-note placeholder="Optional"></label>
    </div>
    <p class="faint" style="font-size:12.5px;margin-top:10px" data-after></p>
    <div class="error"></div>`,
  foot: html`<button class="btn" data-close>Cancel</button><button class="btn primary" data-ok>Save and print</button>`
  });
  const a = dlg.$('[data-amt]');
  const showAfter = () => { const v = toCents(a.value); dlg.$('[data-after]').textContent = v > 0 ? `Balance after this payment: ${peso(bal - v)}` : ''; };
  a.addEventListener('input', showAfter);
  dlg.$('[data-full]').addEventListener('click', () => { a.value = centsToInput(bal); showAfter(); a.focus(); });
  dlg.$('[data-m]').addEventListener('click', e => {
  const b = e.target.closest('[data-v]'); if (!b) return;
  method = b.dataset.v; dlg.$$('[data-v]').forEach(x => x.classList.toggle('on', x === b));
  });
  a.focus();
  dlg.$('[data-ok]').addEventListener('click', () => {
  try {
    const p = store.recordPayment({ customerId: c.id, amount: toCents(a.value), method, reference: dlg.$('[data-ref]').value.trim(), note: dlg.$('[data-note]').value.trim() });
    dlg.close(p);
  } catch (ex) { dlg.$('.error').textContent = ex.message; }
  });
  dlg.done.then(p => {
  if (!p) return;
  status(`Payment ${p.receipt_no} saved. ${c.name} now owes ${peso(store.balance(c.id))}.`);
  printDoc(paymentReceipt(p, c, store.balance(c.id), store.me().name));
  after();
  });
}

function editCustomer(id, after) {
  const c = id ? store.customer(id) : { name: '', phone: '', address: '', credit_limit: 0, note: '' };
  const admin = store.isAdmin();
  const dlg = openDialog({
    title: id ? 'Edit customer' : 'New customer', width: 520,
    body: html`<form class="form" data-form autocomplete="off">
      <label class="field full"><span>Name</span><input class="input" name="name" value="${c.name}" required></label>
      <label class="field"><span>Mobile number</span><input class="input" name="phone" value="${c.phone}" inputmode="numeric" maxlength="11" placeholder="09xxxxxxxxx"></label>
      <label class="field"><span>Credit limit (₱)</span><input class="input num" name="limit" value="${c.credit_limit ? centsToInput(c.credit_limit) : ''}" placeholder="Not set" ${admin ? '' : 'readonly'}><span class="hint">Cashiers can charge only up to this amount.</span></label>
      <label class="field full"><span>Address</span><input class="input" name="address" value="${c.address}"></label>
      <label class="field full"><span>Note</span><input class="input" name="note" value="${c.note}" placeholder="For example: contractor, pays every 15th"></label>
    </form><div class="error"></div>`,
    foot: html`${id && admin ? html`<div class="left"><button class="btn danger" data-del>Remove customer</button></div>` : ''}<button class="btn" data-close>Cancel</button><button class="btn primary" data-ok>Save</button>`
  });
  const f = dlg.$('[data-form]');
  f.name.focus();
  dlg.$('[data-ok]').addEventListener('click', () => {
    const name = f.name.value.trim(), phone = f.phone.value.trim();
    if (!name) { dlg.$('.error').textContent = 'Enter the customer name.'; return; }
    if (phone && !/^09\d{9}$/.test(phone)) { dlg.$('.error').textContent = 'Mobile number should be 11 digits starting with 09.'; return; }
    const vals = [name, phone, f.address.value.trim(), toCents(f.limit.value), f.note.value.trim()];
    const newId = db.tx(() => {
      if (id) { db.run('UPDATE customers SET name = ?, phone = ?, address = ?, credit_limit = ?, note = ? WHERE id = ?', [...vals, id]); db.log('Customer updated', name); return id; }
      const r = db.run('INSERT INTO customers(name, phone, address, credit_limit, note, created_at) VALUES (?, ?, ?, ?, ?, ?)', [...vals, stamp()]);
      db.log('Customer added', name);
      return r.id;
    });
    status(id ? 'Customer saved.' : `${name} added.`);
    dlg.close(newId);
  });
  const del = dlg.$('[data-del]');
  if (del) del.addEventListener('click', async () => {
    if (store.balance(id) > 0) { dlg.$('.error').textContent = 'This customer still owes money. Settle the balance first.'; return; }
    if (!(await confirmBox({ title: 'Remove customer', message: `Remove ${c.name} from the list? Past sales stay on record.`, ok: 'Remove', danger: true }))) return;
    db.tx(() => { db.run('UPDATE customers SET active = 0 WHERE id = ?', [id]); db.log('Customer removed', c.name); });
    state.id = null;
    dlg.close(null);
    after();
  });
  dlg.done.then(v => { if (v) after(v); });
}
