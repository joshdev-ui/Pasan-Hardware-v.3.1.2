// Receiving: deliveries from suppliers add stock and update cost.

import * as db from '../db.js';
import * as store from '../store.js';
import { html, $, peso, amt, qty, roundQty, toCents, centsToInput, lineTotal, stamp, isoDay, fmtDay, fmtStamp, openDialog, status, confirmBox, promptBox } from '../ui.js';
import { itemAutocomplete } from '../pickers.js';

let draft = newDraft();
function newDraft() { return { supplier: '', ref_no: '', received_on: isoDay(), note: '', updateCost: true, lines: [] }; }

const view = {
  title: 'Receiving',
  render(root, params) {
    const suppliers = db.all("SELECT supplier, MAX(created_at) AS last FROM deliveries WHERE supplier <> '' GROUP BY supplier ORDER BY last DESC").map(r => r.supplier);
    root.innerHTML = String(html`
      <div class="page">
        <div class="page-head"><h1>Receiving</h1><span class="sub">Record deliveries from suppliers. Stock goes up when you post.</span></div>
        <section class="panel">
          <div class="panel-head"><h2>New delivery</h2></div>
          <div class="panel-body">
            <div class="form c3" style="grid-template-columns:2fr 1fr 1fr">
              <label class="field"><span>Supplier</span><input class="input" data-f="supplier" list="suplist" value="${draft.supplier}" placeholder="Who delivered"><datalist id="suplist">${suppliers.map(s => html`<option value="${s}">`)}</datalist></label>
              <label class="field"><span>DR or invoice no.</span><input class="input" data-f="ref_no" value="${draft.ref_no}"></label>
              <label class="field"><span>Date received</span><input class="input" type="date" data-f="received_on" value="${draft.received_on}"></label>
            </div>
            <div style="margin-top:14px"><div><input class="input" id="additem" placeholder="Add an item: scan, or type a name or code" style="width:100%;height:40px" autocomplete="off"></div></div>
          </div>
          <div class="table-wrap recv-lines" id="lines"></div>
          <div class="panel-foot">
            <label class="check"><input type="checkbox" data-f="updateCost" ${draft.updateCost ? 'checked' : ''}> Update item cost to this delivery's cost</label>
            <input class="input" data-f="note" value="${draft.note}" placeholder="Note (optional)" style="flex:1;max-width:340px">
            <span class="spacer"></span>
            <button class="btn" data-clear>Clear</button>
            <button class="btn primary" data-post>Post delivery</button>
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>Recent deliveries</h2></div>
          <div id="history"></div>
        </section>
      </div>`);
    const page = root.firstElementChild;
    page.querySelectorAll('[data-f]').forEach(el => el.addEventListener(el.type === 'checkbox' ? 'change' : 'input', () => {
      draft[el.dataset.f] = el.type === 'checkbox' ? el.checked : el.value;
    }));
    itemAutocomplete($('#additem', page), it => {
      const ex = draft.lines.find(l => l.item_id === it.id);
      if (ex) ex.qty = roundQty(ex.qty + 1);
      else draft.lines.push({ item_id: it.id, name: it.name, sku: it.sku, unit: it.unit, qty: 1, cost: it.cost, old_cost: it.cost, stock: it.stock });
      drawLines(page);
      const inputs = page.querySelectorAll('[data-l="qty"]');
      const idx = draft.lines.findIndex(l => l.item_id === it.id);
      if (inputs[idx]) { inputs[idx].focus(); inputs[idx].select(); }
    });
    const lines = $('#lines', page);
    lines.addEventListener('input', e => {
      const i = +e.target.closest('tr').dataset.i, k = e.target.dataset.l;
      if (k === 'qty') draft.lines[i].qty = roundQty(parseFloat(e.target.value) || 0);
      if (k === 'cost') draft.lines[i].cost = toCents(e.target.value);
      drawTotals(page);
    });
    lines.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.dataset.l) { e.preventDefault(); $('#additem', page).focus(); } });
    lines.addEventListener('click', e => {
      const b = e.target.closest('[data-rm]');
      if (b) { draft.lines.splice(+b.dataset.rm, 1); drawLines(page); }
    });
    $('[data-clear]', page).addEventListener('click', async () => {
      if (draft.lines.length && !(await confirmBox({ title: 'Clear delivery', message: 'Remove everything entered for this delivery?', ok: 'Clear', danger: true }))) return;
      draft = newDraft(); view.render(root, {});
    });
    $('[data-post]', page).addEventListener('click', () => post(page, root));
    $('#history', page).addEventListener('click', e => {
      const r = e.target.closest('tr[data-id]');
      if (r) showDelivery(+r.dataset.id, () => drawHistory(page));
    });
    drawLines(page);
    drawHistory(page);
    $('#additem', page).focus();
  }
};
export default view;

function drawLines(page) {
  $('#lines', page).innerHTML = String(draft.lines.length ? html`<table class="grid">
    <thead><tr><th>Item</th><th class="n">In stock now</th><th class="n">Quantity received</th><th class="n">Unit cost (₱)</th><th class="n">Amount</th><th></th></tr></thead>
    <tbody>${draft.lines.map((l, i) => html`<tr data-i="${i}">
      <td class="strong">${l.name}<span class="sub">${l.sku} · per ${l.unit}</span></td>
      <td class="n muted">${qty(l.stock)}</td>
      <td class="n"><input class="input num" data-l="qty" value="${l.qty}" inputmode="decimal"></td>
      <td class="n"><input class="input num" data-l="cost" value="${centsToInput(l.cost)}" inputmode="decimal"></td>
      <td class="n strong" data-amt>${peso(lineTotal(l.qty, l.cost))}</td>
      <td class="n"><button class="btn sm ghost" data-rm="${i}" aria-label="Remove line">Remove</button></td></tr>`)}</tbody>
    <tfoot><tr><td colspan="4">Total</td><td class="n" data-total></td><td></td></tr></tfoot></table>`
    : html`<div class="empty">No items on this delivery yet.</div>`);
  drawTotals(page);
}
function drawTotals(page) {
  page.querySelectorAll('#lines tbody tr').forEach(tr => {
    const l = draft.lines[+tr.dataset.i];
    tr.querySelector('[data-amt]').textContent = peso(lineTotal(l.qty, l.cost));
  });
  const t = page.querySelector('[data-total]');
  if (t) t.textContent = peso(draft.lines.reduce((a, l) => a + lineTotal(l.qty, l.cost), 0));
}

function post(page, root) {
  if (!draft.lines.length) { status('Add at least one item.', 'err'); return; }
  if (draft.lines.some(l => !(l.qty > 0))) { status('Every line needs a quantity above zero.', 'err'); return; }
  const total = draft.lines.reduce((a, l) => a + lineTotal(l.qty, l.cost), 0);
  const id = db.tx(() => {
    const r = db.run('INSERT INTO deliveries(ref_no, supplier, received_on, created_at, user_id, total, note, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [draft.ref_no.trim(), draft.supplier.trim(), draft.received_on || isoDay(), stamp(), store.me().id, total, draft.note.trim(), 'posted']);
    const ref = 'RCV-' + String(r.id).padStart(4, '0');
    for (const l of draft.lines) {
      db.run('INSERT INTO delivery_lines(delivery_id, item_id, name, unit, qty, cost, total) VALUES (?, ?, ?, ?, ?, ?, ?)', [r.id, l.item_id, l.name, l.unit, l.qty, l.cost, lineTotal(l.qty, l.cost)]);
      store.moveStock(l.item_id, l.qty, 'delivery', ref, draft.supplier.trim());
      if (draft.updateCost && l.cost > 0) db.run('UPDATE items SET cost = ? WHERE id = ?', [l.cost, l.item_id]);
    }
    db.log('Delivery posted', `${ref}${draft.supplier ? ' from ' + draft.supplier : ''}, ${draft.lines.length} items, ${peso(total)}`);
    return r.id;
  });
  status(`Delivery RCV-${String(id).padStart(4, '0')} posted. Stock updated.`);
  draft = newDraft();
  view.render(root, {}); // redraw so the supplier list includes the new one
}

function drawHistory(page) {
  const rows = db.all(`SELECT d.*, u.name AS user_name, (SELECT COUNT(*) FROM delivery_lines WHERE delivery_id = d.id) AS n
    FROM deliveries d LEFT JOIN users u ON u.id = d.user_id ORDER BY d.id DESC LIMIT 100`);
  $('#history', page).innerHTML = String(rows.length ? html`<div class="table-wrap"><table class="grid">
    <thead><tr><th>No.</th><th>Received</th><th>Supplier</th><th>DR / invoice</th><th class="n">Lines</th><th class="n">Amount</th><th>Posted by</th><th>Status</th></tr></thead>
    <tbody>${rows.map(r => html`<tr class="click ${r.status === 'cancelled' ? 'void' : ''}" data-id="${r.id}">
      <td class="mono">RCV-${String(r.id).padStart(4, '0')}</td><td class="nowrap">${fmtDay(r.received_on)}</td><td>${r.supplier || '—'}</td><td class="muted">${r.ref_no || '—'}</td>
      <td class="n">${r.n}</td><td class="n strong">${peso(r.total)}</td><td class="muted">${r.user_name || ''}</td>
      <td class="keep">${r.status === 'cancelled' ? html`<span class="tag bad">Cancelled</span>` : html`<span class="tag ok">Posted</span>`}</td></tr>`)}</tbody>
  </table></div>` : html`<div class="empty">No deliveries recorded yet.</div>`);
}

function showDelivery(id, after) {
  const d = db.one('SELECT d.*, u.name AS user_name FROM deliveries d LEFT JOIN users u ON u.id = d.user_id WHERE d.id = ?', [id]);
  const lines = db.all('SELECT * FROM delivery_lines WHERE delivery_id = ? ORDER BY id', [id]);
  const ref = 'RCV-' + String(id).padStart(4, '0');
  const dlg = openDialog({
    title: `Delivery ${ref}`, width: 680,
    body: html`<dl class="kv" style="margin-bottom:14px">
        <dt>Supplier</dt><dd>${d.supplier || '—'}</dd><dt>DR / invoice</dt><dd>${d.ref_no || '—'}</dd>
        <dt>Received</dt><dd>${fmtDay(d.received_on)}</dd><dt>Posted</dt><dd>${fmtStamp(d.created_at)} by ${d.user_name || ''}</dd>
        ${d.note ? html`<dt>Note</dt><dd>${d.note}</dd>` : ''}
        ${d.status === 'cancelled' ? html`<dt>Status</dt><dd class="bad">Cancelled ${fmtStamp(d.cancelled_at)}</dd>` : ''}</dl>
      <div class="panel"><table class="grid"><thead><tr><th>Item</th><th class="n">Qty</th><th class="n">Unit cost</th><th class="n">Amount</th></tr></thead>
        <tbody>${lines.map(l => html`<tr><td>${l.name}</td><td class="n">${qty(l.qty)} ${l.unit}</td><td class="n">${amt(l.cost)}</td><td class="n strong">${amt(l.total)}</td></tr>`)}</tbody>
        <tfoot><tr><td colspan="3">Total</td><td class="n">${peso(d.total)}</td></tr></tfoot></table></div>`,
    foot: html`${store.isAdmin() && d.status === 'posted' ? html`<div class="left"><button class="btn danger" data-cancel>Cancel delivery</button></div>` : ''}<button class="btn" data-close>Close</button>`
  });
  const cb = dlg.$('[data-cancel]');
  if (cb) cb.addEventListener('click', async () => {
    const reason = await promptBox({ title: `Cancel ${ref}`, label: 'Reason', ok: 'Cancel delivery', placeholder: 'For example: entered twice' });
    if (!reason) return;
    try {
      db.tx(() => {
        for (const l of lines) {
          const it = store.item(l.item_id);
          if (it.stock - l.qty < -1e-9 && db.setting('allow_negative_stock') !== '1') throw new Error(`${it.name} has only ${qty(it.stock)} left; some of this delivery was already sold.`);
          store.moveStock(l.item_id, -l.qty, 'cancel', ref, reason);
        }
        db.run("UPDATE deliveries SET status = 'cancelled', cancelled_at = ?, cancelled_by = ? WHERE id = ?", [stamp(), store.me().id, id]);
        db.log('Delivery cancelled', `${ref}: ${reason}`);
      });
      status(`${ref} cancelled. Stock taken back out.`);
      dlg.close(true);
    } catch (ex) { status(ex.message, 'err'); }
  });
  dlg.done.then(v => { if (v && after) after(); });
}
