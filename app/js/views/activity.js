// Activity: every sign-in, sale, void, price change, delivery and setting change. Admin only.

import * as db from '../db.js';
import { html, $, isoDay, addDays, fmtDay, fmtTime, debounce, downloadText, toCsv, status } from '../ui.js';

const state = { from: null, to: null, user: '', action: '', q: '' };

export default {
  title: 'Activity',
  render(root) {
    if (!state.from) { state.to = isoDay(); state.from = addDays(state.to, -6); }
    const users = db.all("SELECT DISTINCT user_name FROM activity WHERE user_name <> '' ORDER BY user_name").map(r => r.user_name);
    const actions = db.all('SELECT DISTINCT action FROM activity ORDER BY action').map(r => r.action);
    root.innerHTML = String(html`<div class="page">
      <div class="page-head"><h1>Activity</h1><span class="sub">Everything done in the program, newest first</span>
        <div class="actions"><button class="btn" data-export>Export CSV</button></div></div>
      <div class="toolbar">
        <input class="input" type="date" data-from value="${state.from}" aria-label="From"><span class="muted">to</span><input class="input" type="date" data-to value="${state.to}" aria-label="To">
        <select class="select" data-user aria-label="User"><option value="">Everyone</option>${users.map(u => html`<option>${u}</option>`)}</select>
        <select class="select" data-action aria-label="Action"><option value="">All actions</option>${actions.map(a => html`<option>${a}</option>`)}</select>
        <input class="input" data-q placeholder="Search details" value="${state.q}" style="width:220px">
      </div>
      <section class="panel"><div class="table-wrap" id="log"></div></section></div>`);
    const page = root.firstElementChild;
    $('[data-user]', page).value = state.user;
    $('[data-action]', page).value = state.action;
    const upd = () => {
      state.from = $('[data-from]', page).value || state.from; state.to = $('[data-to]', page).value || state.to;
      state.user = $('[data-user]', page).value; state.action = $('[data-action]', page).value;
      draw(page);
    };
    page.querySelectorAll('[data-from],[data-to],[data-user],[data-action]').forEach(el => el.addEventListener('change', upd));
    $('[data-q]', page).addEventListener('input', debounce(e => { state.q = e.target.value.trim(); draw(page); }, 150));
    $('[data-export]', page).addEventListener('click', () => {
      const rows = query(5000);
      downloadText(`activity ${state.from} to ${state.to}.csv`, toCsv([['Date', 'Time', 'User', 'Action', 'Details'], ...rows.map(r => [r.created_at.slice(0, 10), r.created_at.slice(11, 19), r.user_name, r.action, r.detail])]));
      status(`Exported ${rows.length} entries.`);
    });
    draw(page);
  }
};

function query(limit) {
  const w = ['substr(created_at, 1, 10) BETWEEN ? AND ?'], p = [state.from, state.to];
  if (state.user) { w.push('user_name = ?'); p.push(state.user); }
  if (state.action) { w.push('action = ?'); p.push(state.action); }
  if (state.q) { w.push('(lower(detail) LIKE ? OR lower(action) LIKE ?)'); p.push(`%${state.q.toLowerCase()}%`, `%${state.q.toLowerCase()}%`); }
  return db.all(`SELECT * FROM activity WHERE ${w.join(' AND ')} ORDER BY id DESC LIMIT ${limit}`, p);
}

function draw(page) {
  const rows = query(1000);
  let lastDay = '';
  $('#log', page).innerHTML = String(rows.length ? html`<table class="grid">
    <thead><tr><th style="width:150px">Date</th><th style="width:90px">Time</th><th style="width:150px">User</th><th style="width:190px">Action</th><th>Details</th></tr></thead>
    <tbody>${rows.map(r => {
      const d = r.created_at.slice(0, 10), show = d !== lastDay; lastDay = d;
      return html`<tr><td class="${show ? 'strong' : 'faint'}">${show ? fmtDay(d) : ''}</td><td class="muted nowrap">${fmtTime(r.created_at)}</td><td>${r.user_name}</td><td>${r.action}</td><td class="muted">${r.detail}</td></tr>`;
    })}</tbody></table>${rows.length === 1000 ? html`<div class="empty">Showing the latest 1,000 entries. Narrow the dates to see older ones.</div>` : ''}`
    : html`<div class="empty">Nothing recorded for these filters.</div>`);
}
