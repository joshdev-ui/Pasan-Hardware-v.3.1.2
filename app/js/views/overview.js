// Overview: today at a glance.

import * as db from '../db.js';
import * as store from '../store.js';
import { html, peso, qty, isoDay, addDays, fmtDay, fmtDayShort, fmtTime, weekday, barChart, drawCharts } from '../ui.js';

export default {
  title: 'Overview',
  render(root, _p, ctx) {
    const s = db.settings();
    const T = isoDay();
    const admin = store.isAdmin();
    const day = db.one(`SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS t,
        COALESCE(SUM(CASE WHEN method = 'cash' THEN total END), 0) AS cash,
        COALESCE(SUM(CASE WHEN method = 'charge' THEN total END), 0) AS charge
      FROM sales WHERE status = 'completed' AND substr(created_at, 1, 10) = ?`, [T]);
    const cost = db.value(`SELECT COALESCE(SUM(l.qty * l.cost), 0) FROM sale_lines l JOIN sales s ON s.id = l.sale_id
      WHERE s.status = 'completed' AND substr(s.created_at, 1, 10) = ?`, [T]);
    const yday = db.value(`SELECT COALESCE(SUM(total), 0) FROM sales WHERE status = 'completed' AND substr(created_at, 1, 10) = ?`, [addDays(T, -1)]);
    const bals = store.balances();
    const owed = [...bals.values()].filter(v => v > 0).reduce((a, v) => a + v, 0);
    const owing = [...bals.entries()].filter(([, v]) => v > 0).length;
    const low = db.all('SELECT * FROM items WHERE active = 1 AND (stock <= 0 OR (reorder > 0 AND stock <= reorder)) ORDER BY stock <= 0 DESC, stock / MAX(reorder, 1) LIMIT 12');
    const lowCount = db.value('SELECT COUNT(*) FROM items WHERE active = 1 AND (stock <= 0 OR (reorder > 0 AND stock <= reorder))');
    const sh = store.openShift();
    const cashOnHand = sh ? store.shiftSummary(sh.id).expected : null;

    const from = addDays(T, -13);
    const daily = new Map(db.all(`SELECT substr(created_at, 1, 10) AS d, SUM(total) AS t, COUNT(*) AS n FROM sales
      WHERE status = 'completed' AND substr(created_at, 1, 10) BETWEEN ? AND ? GROUP BY d`, [from, T]).map(r => [r.d, r]));
    const chart = [];
    for (let i = 0; i < 14; i++) {
      const d = addDays(from, i), r = daily.get(d);
      chart.push({ label: fmtDayShort(d), value: r ? r.t : 0, hi: d === T, tip: `${weekday(d)} ${fmtDay(d)}: ${peso(r ? r.t : 0)}, ${r ? r.n : 0} sales` });
    }
    const recent = db.all("SELECT * FROM sales ORDER BY id DESC LIMIT 8");
    const topOwed = [...bals.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 5)
      .map(([id, v]) => ({ c: store.customer(id), v }));
    const diff = day.t - yday;

    root.innerHTML = String(html`
      <div class="page">
        <div class="banner" style="background-image:url('img/storefront-sign.jpg')">
          <span class="credit">Photo: Google Street View</span>
          <div class="cap">
            <div><b>${s.store_name}</b><span>${s.store_address}</span></div>
            <div class="when">${weekday(T)}, ${fmtDay(T)}</div>
          </div>
        </div>

        <div class="figures">
          <div class="fig"><div class="label">Sales today</div><div class="value">${peso(day.t)}</div>
            <div class="note">${yday || day.t ? (diff >= 0 ? '+' : '−') + peso(Math.abs(diff)) + ' vs yesterday' : 'No sales yet'}</div></div>
          <div class="fig"><div class="label">Transactions</div><div class="value">${day.n}</div><div class="note">${day.n ? 'Average ' + peso(Math.round(day.t / day.n)) : '—'}</div></div>
          ${admin ? html`<div class="fig"><div class="label">Gross profit today</div><div class="value">${peso(Math.round(day.t - cost))}</div><div class="note">${day.t ? Math.round((day.t - cost) / day.t * 100) + '% margin' : '—'}</div></div>` : ''}
          <div class="fig"><div class="label">Cash on hand</div><div class="value">${cashOnHand == null ? '—' : peso(cashOnHand)}</div><div class="note">${sh ? 'Since ' + fmtTime(sh.opened_at) + ', before counting' : 'No sales since the last close'}</div></div>
          <div class="fig"><div class="label">Customers owe</div><div class="value">${peso(owed)}</div><div class="note">${owing} ${owing === 1 ? 'account' : 'accounts'}</div></div>
          <div class="fig"><div class="label">Low or out of stock</div><div class="value ${lowCount ? 'warn' : ''}">${lowCount}</div><div class="note">items to reorder</div></div>
        </div>

        <div class="cols c2">
          <section class="panel">
            <div class="panel-head"><h2>Sales, last 14 days</h2><div class="actions"><a class="btn sm ghost" href="#/sales">Sales report</a></div></div>
            <div class="panel-body">${barChart(chart, { height: 200 })}</div>
          </section>
          <section class="panel">
            <div class="panel-head"><h2>Low stock</h2><div class="actions"><a class="btn sm ghost" href="#/items?stock=low">All ${lowCount}</a></div></div>
            ${low.length ? html`<div class="table-wrap" style="max-height:236px"><table class="grid">
              <thead><tr><th>Item</th><th class="n">Stock</th><th class="n">Reorder at</th></tr></thead>
              <tbody>${low.map(it => html`<tr><td>${it.name}</td><td class="n ${it.stock <= 0 ? 'bad' : 'warn'}">${qty(it.stock)} ${it.unit}</td><td class="n muted">${qty(it.reorder)}</td></tr>`)}</tbody>
            </table></div>` : html`<div class="empty">Every item is above its reorder level.</div>`}
          </section>
        </div>

        <div class="cols c2" style="margin-top:14px">
          <section class="panel">
            <div class="panel-head"><h2>Latest sales</h2><div class="actions"><a class="btn sm ghost" href="#/sales">All sales</a></div></div>
            ${recent.length ? html`<table class="grid">
              <thead><tr><th>Receipt</th><th>Time</th><th>Customer</th><th>Payment</th><th class="n">Total</th></tr></thead>
              <tbody>${recent.map(r => html`<tr class="${r.status === 'void' ? 'void' : ''}"><td class="mono">${r.receipt_no}</td>
                <td class="nowrap">${r.created_at.slice(0, 10) === T ? fmtTime(r.created_at) : fmtDayShort(r.created_at.slice(0, 10)) + ', ' + fmtTime(r.created_at)}</td>
                <td>${r.customer_name}</td><td>${store.METHODS[r.method]}</td><td class="n strong">${peso(r.total)}</td></tr>`)}</tbody>
            </table>` : html`<div class="empty">No sales yet. Sales from the Register show up here.</div>`}
          </section>
          <section class="panel">
            <div class="panel-head"><h2>Largest balances</h2><div class="actions"><a class="btn sm ghost" href="#/customers?filter=owing">Customers</a></div></div>
            ${topOwed.length ? html`<table class="grid"><tbody>${topOwed.map(({ c, v }) => {
              const age = store.oldestUnpaid(c.id);
              return html`<tr class="click" data-c="${c.id}"><td>${c.name}<span class="sub">${age ? `Oldest unpaid ${age.days} ${age.days === 1 ? 'day' : 'days'}` : ''}</span></td><td class="n strong">${peso(v)}</td></tr>`;
            })}</tbody></table>` : html`<div class="empty">No one owes the store right now.</div>`}
          </section>
        </div>
      </div>`);

    drawCharts(root);
    root.firstElementChild.addEventListener('click', e => {
      const r = e.target.closest('[data-c]');
      if (r) ctx.go('customers?id=' + r.dataset.c);
    });
  }
};
