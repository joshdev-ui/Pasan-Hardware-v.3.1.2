// Small UI toolkit: escaped HTML templates, formatting, dialogs, status bar messages.

// ---------- HTML templates ----------
class Raw { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = s => new Raw(String(s ?? ''));
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function part(v) {
  if (v == null || v === false || v === true) return '';
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(part).join('');
  return esc(v);
}
// html`<b>${name}</b>` escapes every value unless it is raw() or another html`` result.
export function html(strings, ...vals) {
  let out = '';
  strings.forEach((s, i) => { out += s; if (i < vals.length) out += part(vals[i]); });
  return new Raw(out);
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export function on(root, event, selector, fn) {
  root.addEventListener(event, e => {
    const t = e.target.closest(selector);
    if (t && root.contains(t)) fn(e, t);
  });
}

// ---------- money (stored as centavos) ----------
const fmt2 = new Intl.NumberFormat('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const peso = c => (c < 0 ? '-' : '') + '₱' + fmt2.format(Math.abs(c || 0) / 100);
export const amt = c => (c < 0 ? '-' : '') + fmt2.format(Math.abs(c || 0) / 100);   // no sign, for receipts and tables
export const toCents = v => {
  if (typeof v === 'number') return Math.round(v * 100);
  const n = parseFloat(String(v ?? '').replace(/[₱,\s]/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
};
export const centsToInput = c => (c / 100).toFixed(2);

// ---------- quantities ----------
export const roundQty = q => Math.round((Number(q) || 0) * 1000) / 1000;
const fmtQ = new Intl.NumberFormat('en-PH', { maximumFractionDigits: 3 });
export const qty = q => fmtQ.format(roundQty(q));
export const lineTotal = (q, priceCents) => Math.round(roundQty(q) * priceCents);

export const UNITS = ['pc', 'bag', 'kg', 'm', 'ft', 'length', 'sheet', 'roll', 'box', 'set', 'pair', 'sack', 'cu.m', 'L', 'gal', 'can', 'pack', 'board ft'];

// ---------- dates (local time, stored as "YYYY-MM-DD HH:MM:SS") ----------
const pad = n => String(n).padStart(2, '0');
export const isoDay = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const stamp = (d = new Date()) => `${isoDay(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
export const parseStamp = s => new Date(String(s).replace(' ', 'T'));
export const addDays = (day, n) => { const d = new Date(day + 'T00:00:00'); d.setDate(d.getDate() + n); return isoDay(d); };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const fmtDay = day => { if (!day) return ''; const [y, m, d] = day.slice(0, 10).split('-'); return `${+d} ${MONTHS[+m - 1]} ${y}`; };
export const fmtTime = s => {
  if (!s) return '';
  const t = s.length > 10 ? s.slice(11, 16) : s.slice(0, 5);
  let [h, m] = t.split(':').map(Number);
  const ap = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  return `${h}:${pad(m)} ${ap}`;
};
export const fmtStamp = s => s ? `${fmtDay(s)}, ${fmtTime(s)}` : '';
export const fmtDayShort = day => { const [, m, d] = day.split('-'); return `${+d} ${MONTHS[+m - 1]}`; };
export const weekday = day => ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(day + 'T00:00:00').getDay()];
export const daysBetween = (a, b) => Math.round((new Date(b + 'T00:00:00') - new Date(a + 'T00:00:00')) / 864e5);

// ---------- misc ----------
export const debounce = (fn, ms = 200) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
export const phoneFmt = p => (/^09\d{9}$/.test(p || '') ? p.replace(/^(\d{4})(\d{3})(\d{4})$/, '$1 $2 $3') : (p || ''));
export const plural = (n, one, many = one + 's') => `${qty(n)} ${n === 1 ? one : many}`;

export function downloadText(filename, text, type = 'text/csv') {
  const blob = new Blob([text], { type: type + ';charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}
export function toCsv(rows) {
  const cell = v => {
    const s = String(v ?? '');
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  return '﻿' + rows.map(r => r.map(cell).join(',')).join('\r\n');
}
export function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  text = text.replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(c => c.trim() !== ''));
}

// ---------- status bar ----------
let statusTimer;
export function status(text, kind = '') {
  const el = document.getElementById('status-msg');
  if (!el) return;
  el.textContent = text;
  el.className = 'msg flash' + (kind ? ' ' + kind : '');
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => { el.className = 'msg'; }, 6000);
}

// ---------- dialogs ----------
// openDialog({ title, body, foot, width, onOpen }) → { el, close, done }  (done resolves with the close value)
export function openDialog({ title, body = '', foot = '', width = 560, cls = '', dismissable = true }) {
  const d = document.createElement('dialog');
  d.className = 'dlg ' + cls;
  d.style.width = `min(${width}px, calc(100vw - 40px))`;
  d.innerHTML = String(html`
    <div class="dlg-head"><h3>${title}</h3>${dismissable ? raw('<button class="x" type="button" data-close aria-label="Close">×</button>') : ''}</div>
    <div class="dlg-body">${body}</div>
    ${foot ? html`<div class="dlg-foot">${foot}</div>` : ''}`);
  document.body.appendChild(d);
  let resolveFn;
  const done = new Promise(r => { resolveFn = r; });
  let value;
  const close = v => { value = v; if (d.open) d.close(); };
  d.addEventListener('close', () => { d.remove(); resolveFn(value); });
  d.addEventListener('cancel', e => { if (!dismissable) e.preventDefault(); });
  d.addEventListener('click', e => {
    if (e.target.closest('[data-close]')) close(undefined);
  });
  d.showModal();
  return { el: d, close, done, $: s => d.querySelector(s), $$: s => [...d.querySelectorAll(s)] };
}

export function confirmBox({ title = 'Confirm', message, ok = 'OK', cancel = 'Cancel', danger = false }) {
  const dlg = openDialog({
    title, width: 440,
    body: html`<p>${message}</p>`,
    foot: html`<button class="btn" data-close>${cancel}</button><button class="btn ${danger ? 'danger-fill' : 'primary'}" data-ok>${ok}</button>`
  });
  dlg.$('[data-ok]').addEventListener('click', () => dlg.close(true));
  dlg.$('[data-ok]').focus();
  return dlg.done.then(v => v === true);
}

export function alertBox(title, message) {
  const dlg = openDialog({
    title, width: 440, body: html`<p>${message}</p>`,
    foot: html`<button class="btn primary" data-close>OK</button>`
  });
  dlg.$('.dlg-foot .btn').focus();
  return dlg.done;
}

// Asks for text (e.g. a void reason). Resolves with the string or null.
export function promptBox({ title, label, value = '', ok = 'OK', required = true, placeholder = '' }) {
  const dlg = openDialog({
    title, width: 460,
    body: html`<label class="field"><span>${label}</span><input class="input" data-v value="${value}" placeholder="${placeholder}"></label><div class="error"></div>`,
    foot: html`<button class="btn" data-close>Cancel</button><button class="btn primary" data-ok>${ok}</button>`
  });
  const inp = dlg.$('[data-v]');
  const submit = () => {
    const v = inp.value.trim();
    if (required && !v) { dlg.$('.error').textContent = 'This is required.'; inp.focus(); return; }
    dlg.close(v);
  };
  dlg.$('[data-ok]').addEventListener('click', submit);
  inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
  inp.focus();
  return dlg.done.then(v => (typeof v === 'string' ? v : null));
}

// Numeric keypad markup for the payment screen (touchscreens).
export function keypad(extra = '') {
  return html`<div class="keypad">
    ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => html`<button type="button" data-key="${n}">${n}</button>`)}
    ${extra ? raw(extra) : html`<button type="button" class="fn" data-key="clear">Clear</button>`}
    <button type="button" data-key="0">0</button>
    <button type="button" class="fn" data-key="back">Back</button>
  </div>`;
}
// Small popup menu anchored to a button.
export function popupMenu(anchor, items) {
  document.querySelectorAll('.menu').forEach(m => m.remove());
  const m = document.createElement('div');
  m.className = 'menu';
  m.innerHTML = String(html`${items.map((it, i) => it === '-' ? raw('<hr>') : it.head ? html`<div class="menu-head">${it.head}</div>` : html`<button type="button" data-i="${i}">${it.label}${it.hint ? html`<span class="faint">${it.hint}</span>` : ''}</button>`)}`);
  document.body.appendChild(m);
  const r = anchor.getBoundingClientRect();
  m.style.top = (r.bottom + 4) + 'px';
  m.style.left = Math.max(8, Math.min(r.right - m.offsetWidth, window.innerWidth - m.offsetWidth - 8)) + 'px';
  const close = () => { m.remove(); document.removeEventListener('mousedown', outside, true); document.removeEventListener('keydown', esc_, true); };
  const outside = e => { if (!m.contains(e.target)) close(); };
  const esc_ = e => { if (e.key === 'Escape') close(); };
  setTimeout(() => { document.addEventListener('mousedown', outside, true); document.addEventListener('keydown', esc_, true); });
  m.addEventListener('click', e => {
    const b = e.target.closest('[data-i]');
    if (!b) return;
    close();
    items[+b.dataset.i].run();
  });
}

// Bar chart drawn at the container's real pixel width (no stretched text).
// data: [{ label, value, tip, hi }]. Call drawCharts(root) after the markup is in the page.
export function barChart(data, { height = 200, money = true } = {}) {
  return html`<div class="chart-box" style="height:${height}px" data-chart="${JSON.stringify({ data, height, money })}"></div>`;
}
export function drawCharts(root) {
  root.querySelectorAll('.chart-box[data-chart]').forEach(box => {
    const cfg = JSON.parse(box.dataset.chart);
    const fmt = cfg.money ? shortPeso : v => String(Math.round(v));
    let lastW = 0;
    const paint = () => {
      const w = Math.floor(box.clientWidth);
      if (!w || w === lastW) return;
      lastW = w;
      box.innerHTML = svgBars(cfg.data, w, cfg.height, fmt);
    };
    paint();
    new ResizeObserver(paint).observe(box);
    bindChartTips(box);
  });
}
function niceStep(max, n = 4) {
  const raw = Math.max(1, max) / n, mag = Math.pow(10, Math.floor(Math.log10(raw))), r = raw / mag;
  return (r <= 1 ? 1 : r <= 2 ? 2 : r <= 2.5 ? 2.5 : r <= 5 ? 5 : 10) * mag;
}
function svgBars(data, W, H, fmt) {
  const padL = 50, padB = 22, padT = 8, padR = 4;
  const max = Math.max(fmt === shortPeso ? 100000 : 4, ...data.map(d => d.value));
  const step = niceStep(max), top = Math.ceil(max / step) * step;
  const plotH = H - padT - padB, bw = (W - padL - padR) / Math.max(1, data.length);
  const y = v => padT + plotH * (1 - v / top);
  const every = Math.max(1, Math.ceil(46 / bw));
  let s = `<svg class="chart" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`;
  for (let v = 0; v <= top + 1e-9; v += step) {
    const yy = Math.round(y(v)) + 0.5;
    s += `<line class="${v ? 'grid' : 'axis'}" x1="${padL}" x2="${W - padR}" y1="${yy}" y2="${yy}"/>`;
    s += `<text x="${padL - 8}" y="${yy + 4}" text-anchor="end">${esc(fmt(v))}</text>`;
  }
  data.forEach((d, i) => {
    const gap = Math.min(10, bw * 0.28), x = padL + i * bw + gap / 2, w = Math.max(1, bw - gap);
    const h = d.value > 0 ? Math.max(1, plotH * d.value / top) : 0;
    s += `<rect class="bar${d.hi ? ' hi' : ''}" x="${x.toFixed(1)}" y="${(padT + plotH - h).toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" data-tip="${esc(d.tip || '')}"/>`;
    const fromEnd = data.length - 1 - i;
    if (d.label && fromEnd % every === 0) s += `<text x="${(padL + i * bw + bw / 2).toFixed(1)}" y="${H - 6}" text-anchor="middle">${esc(d.label)}</text>`;
  });
  return s + '</svg>';
}
export function bindChartTips(root) {
  if (root._tips) return;
  root._tips = true;
  let tip;
  const hide = () => { if (tip) { tip.remove(); tip = null; } };
  root.addEventListener('mousemove', e => {
    const r = e.target.closest('rect[data-tip]');
    if (!r || !r.dataset.tip) { hide(); return; }
    if (!tip) { tip = document.createElement('div'); tip.className = 'chart-tip'; document.body.appendChild(tip); }
    tip.textContent = r.dataset.tip;
    tip.style.left = Math.min(e.clientX + 12, window.innerWidth - tip.offsetWidth - 8) + 'px';
    tip.style.top = (e.clientY - 34) + 'px';
  });
  root.addEventListener('mouseleave', hide);
}
export const shortPeso = c => {
  const v = c / 100;
  if (v >= 1e6) return '₱' + (v / 1e6).toFixed(v >= 1e7 ? 0 : 1) + 'M';
  if (v >= 1e3) return '₱' + (v / 1e3).toFixed(v >= 1e4 ? 0 : 1) + 'k';
  return '₱' + Math.round(v);
};
