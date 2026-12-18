// Staff: attendance, payroll, employees. Admins and cashiers; a cashier needs an admin to set or change a daily rate.
// Pay = daily rate × days worked + overtime (hourly rate × OT multiplier) − late minutes − other deductions.

import * as db from '../db.js';
import * as store from '../store.js';
import { html, $, peso, amt, toCents, centsToInput, stamp, isoDay, addDays, fmtDay, fmtStamp, weekday, openDialog, status, confirmBox } from '../ui.js';
import { page as printPage, printDoc } from '../print.js';
import { adminApproval } from '../pickers.js';

const state = { tab: 'attendance', day: null, from: null, to: null, other: {} };
const STATUS = { present: 'Present', late: 'Late', half: 'Half day', absent: 'Absent', leave: 'On leave' };

function work() {
  const s = db.settings();
  return { start: s.work_start || '08:00', hours: parseFloat(s.work_hours) || 8, breakH: parseFloat(s.break_hours) || 1, ot: parseFloat(s.ot_multiplier) || 1.25 };
}
const toMin = t => { if (!t) return null; const [h, m] = t.split(':').map(Number); return h * 60 + m; };
function calc(rec) {
  const W = work();
  if (!rec || !rec.time_in) return { hours: 0, late: 0, ot: 0 };
  const late = Math.max(0, toMin(rec.time_in) - toMin(W.start));
  if (!rec.time_out) return { hours: 0, late, ot: 0 };
  let h = (toMin(rec.time_out) - toMin(rec.time_in)) / 60;
  if (h > 5) h -= W.breakH;
  h = Math.max(0, h);
  return { hours: h, late, ot: Math.max(0, h - W.hours) };
}
function halfMonth() {
  const T = isoDay(), d = +T.slice(8, 10), ym = T.slice(0, 8);
  if (d <= 15) return [ym + '01', ym + '15'];
  const last = new Date(+T.slice(0, 4), +T.slice(5, 7), 0).getDate();
  return [ym + '16', ym + String(last).padStart(2, '0')];
}

export default {
  title: 'Staff',
  render(root) {
    if (!state.day) state.day = isoDay();
    if (!state.from) [state.from, state.to] = halfMonth();
    root.innerHTML = String(html`<div class="page">
      <div class="page-head"><h1>Staff</h1></div>
      <div class="tabs"><button type="button" data-t="attendance">Attendance</button><button type="button" data-t="payroll">Payroll</button><button type="button" data-t="employees">Employees</button></div>
      <div id="staff-body"></div></div>`);
    const page = root.firstElementChild;
    const mark = () => page.querySelectorAll('[data-t]').forEach(b => b.classList.toggle('on', b.dataset.t === state.tab));
    page.querySelector('.tabs').addEventListener('click', e => {
      const b = e.target.closest('[data-t]'); if (!b) return;
      state.tab = b.dataset.t; mark(); draw(page);
    });
    mark(); draw(page);
  }
};

function draw(page) {
  const body = $('#staff-body', page);
  const fresh = body.cloneNode(false); // drop old listeners
  body.replaceWith(fresh);
  ({ attendance, payroll, employees })[state.tab](fresh, page);
}

// ---------- attendance ----------
function attendance(el, page) {
  const emps = db.all('SELECT * FROM employees WHERE active = 1 ORDER BY name');
  const recs = new Map(db.all('SELECT * FROM attendance WHERE day = ?', [state.day]).map(r => [r.employee_id, r]));
  const vals = emps.map(e => (recs.get(e.id) || {}).status || '');
  const W = work();
  el.innerHTML = String(html`
    <div class="toolbar">
      <button class="btn" data-d="-1" aria-label="Previous day">Previous</button>
      <input class="input" type="date" data-day value="${state.day}">
      <button class="btn" data-d="1" aria-label="Next day">Next</button>
      <button class="btn" data-today>Today</button>
      <span class="muted" style="margin-left:8px">${weekday(state.day)}, ${fmtDay(state.day)} · Work starts ${W.start}, ${W.hours} hours, ${W.breakH} hour break</span>
    </div>
    <div class="figures">
      <div class="fig"><div class="label">Present</div><div class="value">${vals.filter(s => s === 'present' || s === 'half').length}</div></div>
      <div class="fig"><div class="label">Late</div><div class="value">${vals.filter(s => s === 'late').length}</div></div>
      <div class="fig"><div class="label">Absent or not marked</div><div class="value">${vals.filter(s => s === 'absent' || !s).length}</div></div>
      <div class="fig"><div class="label">On leave</div><div class="value">${vals.filter(s => s === 'leave').length}</div></div>
    </div>
    <section class="panel">${emps.length ? html`<table class="grid">
      <thead><tr><th>Employee</th><th>Status</th><th>Time in</th><th>Time out</th><th class="n">Hours</th><th class="n">Late</th><th class="n">Overtime</th></tr></thead>
      <tbody>${emps.map(e => {
        const r = recs.get(e.id) || {}, c = calc(r);
        return html`<tr data-emp="${e.id}">
          <td class="strong">${e.name}<span class="sub">${e.position}</span></td>
          <td><select class="select" data-f="status"><option value="">Not marked</option>${Object.entries(STATUS).map(([k, v]) => html`<option value="${k}" ${r.status === k ? 'selected' : ''}>${v}</option>`)}</select></td>
          <td class="nowrap"><input class="input" type="time" data-f="time_in" value="${r.time_in || ''}" style="width:120px"> <button class="btn sm" data-now="time_in">Now</button></td>
          <td class="nowrap"><input class="input" type="time" data-f="time_out" value="${r.time_out || ''}" style="width:120px"> <button class="btn sm" data-now="time_out">Now</button></td>
          <td class="n">${c.hours ? c.hours.toFixed(2) + ' h' : '—'}</td>
          <td class="n ${c.late ? 'warn' : ''}">${c.late ? c.late + ' min' : '—'}</td>
          <td class="n">${c.ot ? c.ot.toFixed(2) + ' h' : '—'}</td></tr>`;
      })}</tbody></table>` : html`<div class="empty">No employees yet. Add them in the Employees tab.</div>`}</section>`);
  const setDay = d => { state.day = d; draw(page); };
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-d]'); if (b) { setDay(addDays(state.day, +b.dataset.d)); return; }
    if (e.target.closest('[data-today]')) { setDay(isoDay()); return; }
    const n = e.target.closest('[data-now]');
    if (n) { const now = new Date(); save(+n.closest('tr').dataset.emp, n.dataset.now, `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`); }
  });
  el.addEventListener('change', e => {
    if (e.target.matches('[data-day]')) { setDay(e.target.value || isoDay()); return; }
    const f = e.target.dataset.f;
    if (f) save(+e.target.closest('tr').dataset.emp, f, e.target.value);
  });
  function save(empId, field, val) {
    const cur = db.one('SELECT * FROM attendance WHERE employee_id = ? AND day = ?', [empId, state.day]) || { status: '', time_in: '', time_out: '' };
    cur[field] = val;
    if (field === 'status' && (val === 'absent' || val === 'leave')) { cur.time_in = ''; cur.time_out = ''; }
    else if (cur.time_in && (!cur.status || cur.status === 'present' || cur.status === 'late')) cur.status = calc(cur).late > 0 ? 'late' : 'present';
    const e = db.one('SELECT name FROM employees WHERE id = ?', [empId]);
    db.tx(() => {
      db.run('INSERT INTO attendance(employee_id, day, status, time_in, time_out) VALUES (?, ?, ?, ?, ?) ON CONFLICT(employee_id, day) DO UPDATE SET status = excluded.status, time_in = excluded.time_in, time_out = excluded.time_out',
        [empId, state.day, cur.status, cur.time_in, cur.time_out]);
      db.log('Attendance', `${state.day} ${e.name}: ${field === 'status' ? (STATUS[val] || 'cleared') : (field === 'time_in' ? 'in ' : 'out ') + val}`);
    });
    draw(page);
  }
}

// ---------- payroll ----------
function computePayroll() {
  const W = work();
  const emps = db.all('SELECT * FROM employees WHERE active = 1 ORDER BY name');
  return emps.map(e => {
    let days = 0, late = 0, ot = 0;
    for (const r of db.all('SELECT * FROM attendance WHERE employee_id = ? AND day BETWEEN ? AND ?', [e.id, state.from, state.to])) {
      const c = calc(r);
      if (r.status === 'present' || r.status === 'late') days += 1;
      else if (r.status === 'half') days += 0.5;
      if (r.status === 'present' || r.status === 'late' || r.status === 'half') { late += c.late; ot += c.ot; }
    }
    const rate = e.daily_rate, hourly = rate / W.hours;
    const basic = Math.round(days * rate);
    const otPay = Math.round(ot * hourly * W.ot);
    const lateD = Math.round(late * hourly / 60);
    const other = toCents(state.other[e.id] || 0);
    return { e, days, late, ot, basic, otPay, lateD, other, net: Math.max(0, basic + otPay - lateD - other) };
  });
}

function payroll(el, page) {
  const lines = computePayroll();
  const sum = k => lines.reduce((a, l) => a + l[k], 0);
  const gross = sum('basic') + sum('otPay'), ded = sum('lateD') + sum('other');
  const hist = db.all('SELECT p.*, u.name AS user_name FROM payroll_runs p LEFT JOIN users u ON u.id = p.user_id ORDER BY p.id DESC LIMIT 30');
  const W = work();
  el.innerHTML = String(html`
    <div class="toolbar">
      <input class="input" type="date" data-from value="${state.from}" aria-label="From"><span class="muted">to</span><input class="input" type="date" data-to value="${state.to}" aria-label="To">
      <div class="seg"><button type="button" data-q="a">1st to 15th</button><button type="button" data-q="b">16th to end</button><button type="button" data-q="w">This week</button></div>
      <span class="spacer"></span>
      <button class="btn" data-print>Print sheet</button><button class="btn" data-slips>Print payslips</button><button class="btn primary" data-record ${lines.length ? '' : 'disabled'}>Record payroll</button>
    </div>
    <div class="figures">
      <div class="fig"><div class="label">Employees</div><div class="value">${lines.length}</div></div>
      <div class="fig"><div class="label">Gross pay</div><div class="value">${peso(gross)}</div></div>
      <div class="fig"><div class="label">Deductions</div><div class="value">${peso(ded)}</div></div>
      <div class="fig"><div class="label">Net payroll</div><div class="value">${peso(sum('net'))}</div></div>
    </div>
    <section class="panel">${lines.length ? html`<div class="table-wrap"><table class="grid">
      <thead><tr><th>Employee</th><th class="n">Daily rate</th><th class="n">Days</th><th class="n">Late (min)</th><th class="n">OT (h)</th><th class="n">Basic</th><th class="n">Overtime</th><th class="n">Late deduction</th><th class="n">Other deductions (₱)</th><th class="n">Net pay</th></tr></thead>
      <tbody>${lines.map(l => html`<tr data-emp="${l.e.id}"><td class="strong">${l.e.name}<span class="sub">${l.e.position}</span></td>
        <td class="n">${amt(l.e.daily_rate)}</td><td class="n">${l.days}</td><td class="n">${l.late}</td><td class="n">${l.ot.toFixed(2)}</td>
        <td class="n">${amt(l.basic)}</td><td class="n">${amt(l.otPay)}</td><td class="n">${amt(l.lateD)}</td>
        <td class="n"><input class="input num" data-other value="${state.other[l.e.id] || ''}" placeholder="0.00" style="width:110px" inputmode="decimal"></td>
        <td class="n strong">${peso(l.net)}</td></tr>`)}</tbody>
      <tfoot><tr><td colspan="5">Totals</td><td class="n">${amt(sum('basic'))}</td><td class="n">${amt(sum('otPay'))}</td><td class="n">${amt(sum('lateD'))}</td><td class="n">${amt(sum('other'))}</td><td class="n">${peso(sum('net'))}</td></tr></tfoot>
    </table></div>
    <div class="panel-foot muted" style="font-size:12.5px">Overtime is paid at ${Math.round(W.ot * 100)}% of the hourly rate. Hourly rate is the daily rate divided by ${W.hours}. Late minutes are deducted at the per-minute rate.</div>`
    : html`<div class="empty">No employees yet. Add them in the Employees tab.</div>`}</section>
    <section class="panel"><div class="panel-head"><h2>Recorded payrolls</h2></div>
      ${hist.length ? html`<table class="grid"><thead><tr><th>Recorded</th><th>Period</th><th class="n">Employees</th><th class="n">Gross</th><th class="n">Deductions</th><th class="n">Net</th><th>By</th></tr></thead>
        <tbody>${hist.map(h => html`<tr><td>${fmtStamp(h.created_at)}</td><td>${fmtDay(h.period_from)} to ${fmtDay(h.period_to)}</td><td class="n">${h.employees}</td>
          <td class="n">${h.gross || h.deductions ? amt(h.gross) : '—'}</td><td class="n">${h.gross || h.deductions ? amt(h.deductions) : '—'}</td><td class="n strong">${peso(h.net)}</td><td class="muted">${h.user_name || ''}</td></tr>`)}</tbody></table>`
        : html`<div class="empty">Nothing recorded yet. Check the sheet, then use Record payroll to keep a copy.</div>`}
    </section>`);

  el.addEventListener('change', e => {
    if (e.target.matches('[data-from], [data-to]')) {
      state.from = $('[data-from]', el).value || state.from; state.to = $('[data-to]', el).value || state.to;
      if (state.to < state.from) [state.from, state.to] = [state.to, state.from];
      draw(page);
    }
    if (e.target.matches('[data-other]')) { state.other[+e.target.closest('tr').dataset.emp] = e.target.value; draw(page); }
  });
  el.addEventListener('click', async e => {
    const q = e.target.closest('[data-q]');
    if (q) {
      const T = isoDay(), ym = T.slice(0, 8);
      if (q.dataset.q === 'a') [state.from, state.to] = [ym + '01', ym + '15'];
      if (q.dataset.q === 'b') { const last = new Date(+T.slice(0, 4), +T.slice(5, 7), 0).getDate(); [state.from, state.to] = [ym + '16', ym + String(last).padStart(2, '0')]; }
      if (q.dataset.q === 'w') { const dow = (new Date().getDay() + 6) % 7; state.from = addDays(T, -dow); state.to = addDays(state.from, 6); }
      state.other = {}; draw(page); return;
    }
    if (e.target.closest('[data-print]')) printDoc(sheetDoc(lines), { kind: 'page' });
    if (e.target.closest('[data-slips]')) printDoc(slipsDoc(lines), { kind: 'page' });
    if (e.target.closest('[data-record]')) {
      if (!(await confirmBox({ title: 'Record payroll', message: `Save the payroll for ${fmtDay(state.from)} to ${fmtDay(state.to)}, net ${peso(sum('net'))}?`, ok: 'Record' }))) return;
      db.tx(() => {
        db.run('INSERT INTO payroll_runs(period_from, period_to, created_at, user_id, employees, gross, deductions, net, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [state.from, state.to, stamp(), store.me().id, lines.length, gross, ded, sum('net'), JSON.stringify(lines.map(l => ({ id: l.e.id, name: l.e.name, rate: l.e.daily_rate, days: l.days, late: l.late, ot: l.ot, basic: l.basic, otPay: l.otPay, lateD: l.lateD, other: l.other, net: l.net })))]);
        db.log('Payroll recorded', `${state.from} to ${state.to}, net ${peso(sum('net'))}`);
      });
      status('Payroll recorded.');
      draw(page);
    }
  });
}

function sheetDoc(lines) {
  const sum = k => lines.reduce((a, l) => a + l[k], 0);
  return printPage('Payroll Sheet', `<p>Period: <b>${fmtDay(state.from)} to ${fmtDay(state.to)}</b></p>
    <table><thead><tr><th>Employee</th><th class="n">Rate</th><th class="n">Days</th><th class="n">Late</th><th class="n">OT h</th><th class="n">Basic</th><th class="n">OT pay</th><th class="n">Late ded.</th><th class="n">Other ded.</th><th class="n">Net pay</th><th>Signature</th></tr></thead>
    <tbody>${lines.map(l => `<tr><td>${l.e.name.replace(/</g, '&lt;')}</td><td class="n">${amt(l.e.daily_rate)}</td><td class="n">${l.days}</td><td class="n">${l.late}</td><td class="n">${l.ot.toFixed(2)}</td>
      <td class="n">${amt(l.basic)}</td><td class="n">${amt(l.otPay)}</td><td class="n">${amt(l.lateD)}</td><td class="n">${amt(l.other)}</td><td class="n"><b>${amt(l.net)}</b></td><td style="width:120px"></td></tr>`).join('')}</tbody>
    <tfoot><tr><td colspan="5">Totals</td><td class="n">${amt(sum('basic'))}</td><td class="n">${amt(sum('otPay'))}</td><td class="n">${amt(sum('lateD'))}</td><td class="n">${amt(sum('other'))}</td><td class="n">${amt(sum('net'))}</td><td></td></tr></tfoot></table>
    <div class="sign"><div>Prepared by</div><div>Approved by</div></div>`);
}
function slipsDoc(lines) {
  return printPage('Payslips', lines.map((l, i) => `<div style="border:1px solid #111;padding:12px 14px;margin-bottom:14px;page-break-inside:avoid">
    <table class="kv"><tr><td class="muted">Employee</td><td><b>${l.e.name.replace(/</g, '&lt;')}</b> · ${l.e.position.replace(/</g, '&lt;')}</td></tr><tr><td class="muted">Period</td><td>${fmtDay(state.from)} to ${fmtDay(state.to)}</td></tr></table>
    <table style="margin-top:8px"><tbody>
      <tr><td>Basic pay (${l.days} days × ${amt(l.e.daily_rate)})</td><td class="n">${amt(l.basic)}</td></tr>
      <tr><td>Overtime (${l.ot.toFixed(2)} h)</td><td class="n">${amt(l.otPay)}</td></tr>
      <tr><td>Less: late (${l.late} min)</td><td class="n">-${amt(l.lateD)}</td></tr>
      <tr><td>Less: other deductions</td><td class="n">-${amt(l.other)}</td></tr></tbody>
      <tfoot><tr><td>Net pay</td><td class="n">${peso(l.net)}</td></tr></tfoot></table>
    <div class="sign" style="margin-top:26px"><div>Received by</div><div>Date</div></div></div>${i % 3 === 2 ? '<div class="break"></div>' : ''}`).join(''));
}

// ---------- employees ----------
function employees(el, page) {
  const rows = db.all('SELECT * FROM employees ORDER BY active DESC, name');
  el.innerHTML = String(html`
    <div class="toolbar"><span class="spacer"></span><button class="btn primary" data-add>Add employee</button></div>
    <section class="panel">${rows.length ? html`<table class="grid">
      <thead><tr><th>Name</th><th>Position</th><th class="n">Daily rate</th><th>Status</th></tr></thead>
      <tbody>${rows.map(e => html`<tr class="click" data-id="${e.id}"><td class="strong">${e.name}</td><td>${e.position}</td><td class="n">${peso(e.daily_rate)}</td>
        <td>${e.active ? html`<span class="tag ok">Active</span>` : html`<span class="tag plain faint">Inactive</span>`}</td></tr>`)}</tbody></table>`
      : html`<div class="empty">No employees yet.</div>`}</section>`);
  el.addEventListener('click', e => {
    if (e.target.closest('[data-add]')) edit(null);
    const r = e.target.closest('tr[data-id]');
    if (r) edit(+r.dataset.id);
  });
  function edit(id) {
    const e = id ? db.one('SELECT * FROM employees WHERE id = ?', [id]) : { name: '', position: '', daily_rate: 0, active: 1 };
    const dlg = openDialog({
      title: id ? 'Edit employee' : 'Add employee', width: 480,
      body: html`<form class="form" data-form autocomplete="off">
        <label class="field full"><span>Full name</span><input class="input" name="name" value="${e.name}"></label>
        <label class="field"><span>Position</span><input class="input" name="position" value="${e.position}" placeholder="For example: cashier"></label>
        <label class="field"><span>Daily rate (₱)</span><input class="input num" name="rate" value="${e.daily_rate ? centsToInput(e.daily_rate) : ''}" inputmode="decimal"></label>
        ${id ? html`<label class="check full"><input type="checkbox" name="active" ${e.active ? '' : 'checked'}> No longer working here (past records are kept)</label>` : ''}
      </form><div class="error"></div>`,
      foot: html`<button class="btn" data-close>Cancel</button><button class="btn primary" data-ok>Save</button>`
    });
    const f = dlg.$('[data-form]');
    f.name.focus();
    dlg.$('[data-ok]').addEventListener('click', async () => {
      const name = f.name.value.trim(), rate = toCents(f.rate.value);
      if (!name) { dlg.$('.error').textContent = 'Enter the name.'; return; }
      if (!(rate > 0)) { dlg.$('.error').textContent = 'Enter the daily rate.'; return; }
      let by = '';
      if (rate !== e.daily_rate && !store.isAdmin()) {
        const ok = await adminApproval(id ? `Change the daily rate of ${e.name} from ${peso(e.daily_rate)} to ${peso(rate)}.` : `Add ${name} with a daily rate of ${peso(rate)}.`);
        if (!ok) return;
        by = `, rate ${peso(rate)} approved by ${ok.name}`;
      }
      db.tx(() => {
        if (id) { db.run('UPDATE employees SET name = ?, position = ?, daily_rate = ?, active = ? WHERE id = ?', [name, f.position.value.trim(), rate, f.active.checked ? 0 : 1, id]); db.log('Employee updated', name + (rate !== e.daily_rate ? `: daily rate ${peso(e.daily_rate)} to ${peso(rate)}` : '') + by); }
        else { db.run('INSERT INTO employees(name, position, daily_rate, active, created_at) VALUES (?, ?, ?, 1, ?)', [name, f.position.value.trim(), rate, stamp()]); db.log('Employee added', name + by); }
      });
      dlg.close(true);
    });
    dlg.done.then(v => { if (v) { status('Employee saved.'); draw(page); } });
  }
}
