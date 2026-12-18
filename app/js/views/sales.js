// Sales: history, totals, charts, receipt details, reprint and void.

import * as db from '../db.js';
import * as store from '../store.js';
import {
  html, $, peso, amt, qty, isoDay, addDays, fmtDay, fmtDayShort, fmtTime, fmtStamp, weekday, barChart, drawCharts,
  openDialog, promptBox, status, downloadText, toCsv, debounce, daysBetween
} from '../ui.js';
import { adminApproval } from '../pickers.js';
import { saleReceipt, printDoc } from '../print.js';

const state = { from: null, to: null, method: '', statusF: '', q: '', by: 'day', preset: 'month' };

function presetRange(p) {
  const T = isoDay(), d = new Date();
  if (p === 'today') return [T, T];
  if (p === 'yesterday') return [addDays(T, -1), addDays(T, -1)];
  if (p === 'week') return [addDays(T, -((d.getDay() + 6) % 7)), T];
  if (p === 'month') return [T.slice(0, 8) + '01', T];
  if (p === '30') return [addDays(T, -29), T];
  return [state.from, state.to];
}

export default {
  title: 'Sales',
  render(root, params) {
    if (!store.isAdmin()) { renderCashier(root, params); return; }
    if (!state.from) [state.from, state.to] = presetRange(state.preset);
    if (params.q) state.q = params.q;
    root.innerHTML = String(html`
      <div class="page sales-page">
        <div class="page-head"><h1>Sales</h1>
          <div class="actions"><button class="btn" data-export>Export CSV</button></div></div>
        <div class="toolbar">
          <div class="seg" data-presets>
            ${[['today', 'Today'], ['yesterday', 'Yesterday'], ['week', 'This week'], ['month', 'This month'], ['30', 'Last 30 days']].map(([k, v]) => html`<button type="button" data-p="${k}">${v}</button>`)}
          </div>
          <input class="input" type="date" data-from value="${state.from}" aria-label="From">
          <span class="muted">to</span>
          <input class="input" type="date" data-to value="${state.to}" aria-label="To">
          <select class="select" data-method aria-label="Payment">
            <option value="">All payments</option>${Object.entries(store.METHODS).map(([k, v]) => html`<option value="${k}">${v}</option>`)}
          </select>
          <select class="select" data-status aria-label="Status"><option value="">Completed and voided</option><option value="completed">Completed only</option><option value="void">Voided only</option></select>
          <input class="input" data-q placeholder="Receipt no. or customer" value="${state.q}" style="width:260px">
        </div>
        <div id="sales-body"></div>
      </div>`);
    const page = root.firstElementChild;
    $('[data-method]', page).value = state.method;
    $('[data-status]', page).value = state.statusF;
    const markPreset = () => page.querySelectorAll('[data-p]').forEach(b => b.classList.toggle('on', b.dataset.p === state.preset));
    markPreset();
    page.querySelector('[data-presets]').addEventListener('click', e => {
      const b = e.target.closest('[data-p]'); if (!b) return;
      state.preset = b.dataset.p;
      [state.from, state.to] = presetRange(state.preset);
      $('[data-from]', page).value = state.from; $('[data-to]', page).value = state.to;
      markPreset(); draw(page);
    });
    const onRange = () => {
      state.from = $('[data-from]', page).value || isoDay(); state.to = $('[data-to]', page).value || state.from;
      if (state.to < state.from) [state.from, state.to] = [state.to, state.from];
      state.preset = ''; markPreset(); draw(page);
    };
    $('[data-from]', page).addEventListener('change', onRange);
    $('[data-to]', page).addEventListener('change', onRange);
    $('[data-method]', page).addEventListener('change', e => { state.method = e.target.value; draw(page); });
    $('[data-status]', page).addEventListener('change', e => { state.statusF = e.target.value; draw(page); });
    $('[data-q]', page).addEventListener('input', debounce(e => { state.q = e.target.value.trim(); draw(page); }, 200));
    $('[data-export]', page).addEventListener('click', exportCsv);
    page.addEventListener('click', e => {
      const by = e.target.closest('[data-by]');
      if (by) { state.by = by.dataset.by; draw(page); return; }
      const r = e.target.closest('tr[data-id]');
      if (r) showSale(+r.dataset.id, () => draw(page));
    });
    draw(page);
    if (params.id) showSale(+params.id, () => draw(page));
  }
};

// Cashiers see today's receipts only: no totals, profit, charts or export.
function renderCashier(root, params) {
  const T = isoDay();
  let q = params.q || '';
  root.innerHTML = String(html`
    <div class="page sales-page">
      <div class="page-head"><h1>Sales</h1><span class="sub">Today's receipts, ${fmtDay(T)}</span></div>
      <div class="toolbar"><input class="input" data-q placeholder="Receipt no. or customer" value="${q}" style="width:320px"></div>
      <section class="panel"><div class="table-wrap" id="rlist"></div></section>
    </div>`);
  const page = root.firstElementChild;
  const draw = () => {
    const rows = db.all(`SELECT s.*, u.name AS cashier, (SELECT COUNT(*) FROM sale_lines WHERE sale_id = s.id) AS nlines
      FROM sales s LEFT JOIN users u ON u.id = s.user_id
      WHERE substr(s.created_at, 1, 10) = ? AND (s.receipt_no LIKE ? OR lower(s.customer_name) LIKE ?)
      ORDER BY s.created_at DESC LIMIT 300`, [T, `%${q}%`, `%${q.toLowerCase()}%`]);
    $('#rlist', page).innerHTML = String(rows.length ? html`<table class="grid big">
      <thead><tr><th>Receipt</th><th>Time</th><th>Customer</th><th class="n">Lines</th><th>Payment</th><th>Cashier</th><th class="n">Total</th><th>Status</th></tr></thead>
      <tbody>${rows.map(r => html`<tr class="click ${r.status === 'void' ? 'void' : ''}" data-id="${r.id}">
        <td class="mono">${r.receipt_no}</td><td class="nowrap">${fmtTime(r.created_at)}</td><td>${r.customer_name}</td>
        <td class="n">${r.nlines}</td><td>${store.METHODS[r.method]}</td><td class="muted">${r.cashier || ''}</td>
        <td class="n strong">${peso(r.total)}</td><td class="keep">${r.status === 'void' ? html`<span class="tag bad">Voided</span>` : html`<span class="tag ok">Completed</span>`}</td></tr>`)}</tbody>
    </table>` : html`<div class="empty">${q ? 'No receipt today matches that.' : 'No sales yet today.'}</div>`);
  };
  $('[data-q]', page).addEventListener('input', debounce(e => { q = e.target.value.trim(); draw(); }, 200));
  page.addEventListener('click', e => { const r = e.target.closest('tr[data-id]'); if (r) showSale(+r.dataset.id, draw); });
  draw();
  if (params.id) showSale(+params.id, draw);
}

function where(alias = '') {
  const a = alias ? alias + '.' : '';
  const w = [`substr(${a}created_at, 1, 10) BETWEEN ? AND ?`], p = [state.from, state.to];
  if (state.method) { w.push(`${a}method = ?`); p.push(state.method); }
  if (state.statusF) { w.push(`${a}status = ?`); p.push(state.statusF); }
  if (state.q) { w.push(`(${a}receipt_no LIKE ? OR lower(${a}customer_name) LIKE ?)`); p.push(`%${state.q}%`, `%${state.q.toLowerCase()}%`); }
  return { sql: w.join(' AND '), p };
}

function draw(page) {
  const admin = store.isAdmin();
  const w = where();
  const ws = where('s');
  const tot = db.one(`SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS t, COALESCE(SUM(discount), 0) AS d FROM sales WHERE ${w.sql} AND status = 'completed'`, w.p);
  const voids = db.one(`SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS t FROM sales WHERE ${w.sql} AND status = 'void'`, w.p);
  const cost = db.value(`SELECT COALESCE(SUM(l.qty * l.cost), 0) FROM sale_lines l JOIN sales s ON s.id = l.sale_id WHERE ${ws.sql} AND s.status = 'completed'`, ws.p);
  const rows = db.all(`SELECT s.*, u.name AS cashier, (SELECT COUNT(*) FROM sale_lines WHERE sale_id = s.id) AS nlines FROM sales s LEFT JOIN users u ON u.id = s.user_id WHERE ${ws.sql} ORDER BY s.created_at DESC LIMIT 500`, ws.p);
  const top = db.all(`SELECT l.name, l.unit, SUM(l.qty) AS q, SUM(l.total) AS t FROM sale_lines l JOIN sales s ON s.id = l.sale_id
    WHERE ${ws.sql} AND s.status = 'completed' GROUP BY l.item_id ORDER BY t DESC LIMIT 10`, ws.p);
  const byMethod = db.all(`SELECT method, COUNT(*) AS n, SUM(total) AS t FROM sales WHERE ${w.sql} AND status = 'completed' GROUP BY method`, w.p);

  // chart data
  let chart = [];
  const span = daysBetween(state.from, state.to) + 1;
  if (state.by === 'day') {
    const m = new Map(db.all(`SELECT substr(created_at, 1, 10) AS d, SUM(total) AS t, COUNT(*) AS n FROM sales WHERE ${w.sql} AND status = 'completed' GROUP BY d`, w.p).map(r => [r.d, r]));
    for (let i = 0; i < Math.min(span, 400); i++) {
      const d = addDays(state.from, i), r = m.get(d);
      chart.push({ label: fmtDayShort(d), value: r ? r.t : 0, tip: `${weekday(d)} ${fmtDay(d)}: ${peso(r ? r.t : 0)}, ${r ? r.n : 0} sales` });
    }
  } else if (state.by === 'hour') {
    const m = new Map(db.all(`SELECT CAST(substr(created_at, 12, 2) AS INTEGER) AS h, SUM(total) AS t, COUNT(*) AS n FROM sales WHERE ${w.sql} AND status = 'completed' GROUP BY h`, w.p).map(r => [r.h, r]));
    const best = [...m.values()].sort((a, b) => b.t - a.t)[0];
    for (let h = 6; h <= 19; h++) {
      const r = m.get(h);
      chart.push({ label: (h % 12 || 12) + (h < 12 ? 'am' : 'pm'), value: r ? r.t : 0, hi: best && r === best, tip: `${h % 12 || 12}:00 ${h < 12 ? 'AM' : 'PM'}: ${peso(r ? r.t : 0)}, ${r ? r.n : 0} sales` });
    }
  } else {
    const m = new Map(db.all(`SELECT CAST(strftime('%w', substr(created_at, 1, 10)) AS INTEGER) AS d, SUM(total) AS t, COUNT(*) AS n FROM sales WHERE ${w.sql} AND status = 'completed' GROUP BY d`, w.p).map(r => [r.d, r]));
    const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const best = [...m.values()].sort((a, b) => b.t - a.t)[0];
    for (const d of [1, 2, 3, 4, 5, 6, 0]) {
      const r = m.get(d);
      chart.push({ label: names[d], value: r ? r.t : 0, hi: best && r === best, tip: `${names[d]}: ${peso(r ? r.t : 0)}, ${r ? r.n : 0} sales` });
    }
  }
  const profit = tot.t - Math.round(cost);

  $('#sales-body', page).innerHTML = String(html`
    <div class="figures">
      <div class="fig"><div class="label">Net sales</div><div class="value">${peso(tot.t)}</div><div class="note">${fmtDay(state.from)}${state.to !== state.from ? ' to ' + fmtDay(state.to) : ''}</div></div>
      <div class="fig"><div class="label">Transactions</div><div class="value">${tot.n}</div><div class="note">Average ${tot.n ? peso(Math.round(tot.t / tot.n)) : '—'}</div></div>
      ${admin ? html`<div class="fig"><div class="label">Gross profit</div><div class="value">${peso(profit)}</div><div class="note">${tot.t ? Math.round(profit / tot.t * 100) + '% of sales' : '—'}</div></div>` : ''}
      <div class="fig"><div class="label">Discounts given</div><div class="value">${peso(tot.d)}</div><div class="note">&nbsp;</div></div>
      <div class="fig"><div class="label">Voided</div><div class="value">${voids.n}</div><div class="note">${peso(voids.t)}</div></div>
    </div>
    <div class="cols c2">
      <section class="panel">
        <div class="panel-head"><h2>Sales by ${state.by === 'day' ? 'day' : state.by === 'hour' ? 'time of day' : 'day of week'}</h2>
          <div class="actions"><div class="seg">
            <button type="button" data-by="day" class="${state.by === 'day' ? 'on' : ''}">By day</button>
            <button type="button" data-by="hour" class="${state.by === 'hour' ? 'on' : ''}">By hour</button>
            <button type="button" data-by="weekday" class="${state.by === 'weekday' ? 'on' : ''}">By weekday</button>
          </div></div></div>
        <div class="panel-body">${barChart(chart, { height: 300 })}</div>
        <div class="panel-foot muted" style="font-size:12.5px;gap:18px;flex-wrap:wrap">
          ${byMethod.length ? byMethod.map(m => html`<span>${store.METHODS[m.method]}: <b style="color:var(--text)">${peso(m.t)}</b> (${m.n})</span>`) : 'No completed sales in this range.'}
        </div>
      </section>
      <section class="panel">
        <div class="panel-head"><h2>Top items by sales</h2></div>
        ${top.length ? html`<table class="grid big"><thead><tr><th>Item</th><th class="n">Qty</th><th class="n">Sales</th></tr></thead>
          <tbody>${top.map(t => html`<tr><td>${t.name}</td><td class="n muted">${qty(t.q)} ${t.unit}</td><td class="n strong">${peso(t.t)}</td></tr>`)}</tbody></table>`
          : html`<div class="empty">Nothing sold in this range.</div>`}
      </section>
    </div>
    <section class="panel" style="margin-top:14px">
      <div class="panel-head"><h2>Receipts</h2><span class="muted" style="font-size:13.5px">${rows.length === 500 ? 'Showing the latest 500' : rows.length + ' receipts'}</span></div>
      ${rows.length ? html`<div class="table-wrap"><table class="grid big">
        <thead><tr><th>Receipt</th><th>Date and time</th><th>Customer</th><th class="n">Lines</th><th>Payment</th><th>Cashier</th><th class="n">Total</th><th>Status</th></tr></thead>
        <tbody>${rows.map(r => html`<tr class="click ${r.status === 'void' ? 'void' : ''}" data-id="${r.id}">
          <td class="mono">${r.receipt_no}</td><td class="nowrap">${fmtDay(r.created_at)}, ${fmtTime(r.created_at)}</td><td>${r.customer_name}</td>
          <td class="n">${r.nlines}</td><td>${store.METHODS[r.method]}</td><td class="muted">${r.cashier || ''}</td>
          <td class="n strong">${peso(r.total)}</td><td class="keep">${r.status === 'void' ? html`<span class="tag bad">Voided</span>` : html`<span class="tag ok">Completed</span>`}</td></tr>`)}</tbody>
      </table></div>` : html`<div class="empty">No receipts match these filters.</div>`}
    </section>`);
  drawCharts(page);
}

export function showSale(id, after) {
  const s = store.sale(id);
  if (!s) return;
  const voider = s.voided_by ? db.value('SELECT name FROM users WHERE id = ?', [s.voided_by]) : '';
  const dlg = openDialog({
    title: `Receipt ${s.receipt_no}`, width: 680,
    body: html`
      <dl class="kv" style="margin-bottom:14px">
        <dt>Date</dt><dd>${fmtStamp(s.created_at)}</dd>
        <dt>Customer</dt><dd>${s.customer_name}</dd>
        <dt>Cashier</dt><dd>${s.cashier || ''}</dd>
        <dt>Payment</dt><dd>${store.METHODS[s.method]}${s.reference ? ' · ' + s.reference : ''}${s.method === 'cash' ? ` · received ${peso(s.tendered)}, change ${peso(s.change_due)}` : ''}</dd>
        ${s.note ? html`<dt>Note</dt><dd>${s.note}</dd>` : ''}
        ${s.status === 'void' ? html`<dt>Status</dt><dd class="bad">Voided ${fmtStamp(s.voided_at)} by ${voider}: ${s.void_reason}</dd>` : ''}
      </dl>
      <div class="panel"><table class="grid big">
        <thead><tr><th>Item</th><th class="n">Qty</th><th class="n">Price</th><th class="n">Amount</th></tr></thead>
        <tbody>${s.lines.map(l => html`<tr><td>${l.name}<span class="sub">${l.sku}</span></td><td class="n">${qty(l.qty)} ${l.unit}</td><td class="n">${amt(l.price)}</td><td class="n strong">${amt(l.total)}</td></tr>`)}</tbody>
        <tfoot>
          ${s.discount ? html`<tr><td colspan="3">Subtotal</td><td class="n">${amt(s.subtotal)}</td></tr><tr><td colspan="3">Discount</td><td class="n">−${amt(s.discount)}</td></tr>` : ''}
          <tr><td colspan="3">Total</td><td class="n">${peso(s.total)}</td></tr>
        </tfoot></table></div>`,
    foot: html`${s.status === 'completed' ? html`<div class="left"><button class="btn danger" data-void>Void sale</button></div>` : ''}
      <button class="btn" data-close>Close</button><button class="btn primary" data-print>Reprint receipt</button>`
  });
  dlg.$('[data-print]').addEventListener('click', () => {
    printDoc(saleReceipt(s, { reprint: true }));
    db.tx(() => db.log('Receipt reprinted', s.receipt_no));
  });
  const vb = dlg.$('[data-void]');
  if (vb) vb.addEventListener('click', async () => {
    const reason = await promptBox({ title: `Void ${s.receipt_no}`, label: 'Reason for voiding', ok: 'Continue', placeholder: 'For example: customer returned the items' });
    if (!reason) return;
    const approver = await adminApproval(`Voiding ${s.receipt_no} for ${peso(s.total)} puts the items back in stock.`);
    if (!approver) return;
    try {
      store.voidSale(s.id, reason, approver);
      status(`${s.receipt_no} voided. Items returned to stock.`);
      dlg.close(true);
    } catch (ex) { status(ex.message, 'err'); }
  });
  dlg.done.then(v => { if (v && after) after(); });
}

function exportCsv() {
  const ws = where('s');
  const rows = db.all(`SELECT s.receipt_no, s.created_at, s.customer_name, s.method, s.reference, s.status, u.name AS cashier,
      l.sku, l.name, l.unit, l.qty, l.price, l.total, s.discount, s.total AS sale_total
    FROM sales s JOIN sale_lines l ON l.sale_id = s.id LEFT JOIN users u ON u.id = s.user_id WHERE ${ws.sql} ORDER BY s.created_at, l.id`, ws.p);
  const out = [['Receipt', 'Date', 'Time', 'Customer', 'Payment', 'Reference', 'Status', 'Cashier', 'SKU', 'Item', 'Unit', 'Qty', 'Price', 'Line total', 'Sale discount', 'Sale total']];
  for (const r of rows) out.push([r.receipt_no, r.created_at.slice(0, 10), r.created_at.slice(11, 16), r.customer_name, store.METHODS[r.method], r.reference, r.status, r.cashier,
    r.sku, r.name, r.unit, r.qty, (r.price / 100).toFixed(2), (r.total / 100).toFixed(2), (r.discount / 100).toFixed(2), (r.sale_total / 100).toFixed(2)]);
  downloadText(`sales ${state.from} to ${state.to}.csv`, toCsv(out));
  status(`Exported ${rows.length} lines.`);
}
