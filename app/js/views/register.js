// Register: the selling screen.

import * as db from '../db.js';
import * as store from '../store.js';
import {
  html, raw, $, $$, peso, amt, qty, toCents, centsToInput, roundQty, lineTotal, status, openDialog, confirmBox,
  keypad, fmtTime, popupMenu
} from '../ui.js';
import { pickCustomer, adminApproval } from '../pickers.js';
import { saleReceipt, shiftReport, printDoc } from '../print.js';

// The sale in progress survives moving to other screens.
let cart = newCart();
let sel = -1;
let cat = 'Quick';
let kb = 0;
let results = [];
let root = null;
let ctx = null;

const stockMsg = (name, stock, unit) => (stock <= 0 ? `${name} is out of stock.` : `Only ${qty(stock)} ${unit} of ${name} in stock.`);
function newCart() { return { lines: [], customer: null, discount: 0, note: '' }; }
const subtotal = () => cart.lines.reduce((a, l) => a + lineTotal(l.qty, l.price), 0);
const total = () => Math.max(0, subtotal() - cart.discount);
const allowNeg = () => db.setting('allow_negative_stock') === '1';

export default {
  title: 'Register',
  render(r, _params, c) {
    root = r; ctx = c;
    const params = _params || {};
    if (params.customer) {
      const cu = store.customer(+params.customer);
      if (cu) cart.customer = cu;
      history.replaceState(null, '', '#/register');
    }
    root.innerHTML = String(html`
      <div class="register">
        <section class="reg-left">
          <div class="shiftbar" id="shiftbar"></div>
          <div class="scan">
            <input class="input" id="scan" placeholder="Scan a barcode, or type an item name or code" autocomplete="off" spellcheck="false">
            <label class="qtymul" title="Quantity for the next item. You can also type 5* before a code."><span>Qty</span><input class="num" id="mul" value="1" inputmode="decimal" aria-label="Quantity for the next item"></label>
          </div>
          <div class="cats" id="cats"></div>
          <div class="picker" id="picker"></div>
          <div class="keys">
            <span><kbd>F2</kbd> Find item</span><span><kbd>F3</kbd> Customer</span><span><kbd>F4</kbd> Discount</span>
            <span><kbd>F6</kbd> Hold</span><span><kbd>F7</kbd> Recall</span><span><kbd>F9</kbd> Pay</span>
            <span><kbd>Num +</kbd> <kbd>Num −</kbd> Quantity</span><span><kbd>Del</kbd> Remove line</span>
          </div>
        </section>
        <section class="reg-right">
          <div class="cust-row" id="custrow"></div>
          <div class="lines" id="lines"></div>
          <div class="totals" id="totals"></div>
          <div class="reg-actions">
            <button class="btn" data-a="hold">Hold <kbd>F6</kbd></button>
            <button class="btn" data-a="recall">Recall <kbd>F7</kbd></button>
            <button class="btn" data-a="discount">Discount <kbd>F4</kbd></button>
            <button class="btn" data-a="clear">Clear</button>
            <button class="btn primary pay" data-a="pay" id="paybtn"></button>
          </div>
        </section>
      </div>`);

    const scan = $('#scan', root);
    scan.addEventListener('input', () => { kb = 0; drawPicker(); });
    scan.addEventListener('keydown', onScanKey);
    $('#mul', root).addEventListener('focus', e => e.target.select());
    $('#mul', root).addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); scan.focus(); } });

    $('#cats', root).addEventListener('click', e => {
      const b = e.target.closest('[data-cat]');
      if (!b) return;
      cat = b.dataset.cat; scan.value = ''; drawCats(); drawPicker(); scan.focus();
    });
    $('#picker', root).addEventListener('click', e => {
      const b = e.target.closest('[data-item]');
      if (b) { addItem(store.item(+b.dataset.item)); }
    });
    $('#lines', root).addEventListener('click', onLinesClick);
    $('#lines', root).addEventListener('change', e => {
      if (e.target.dataset.act === 'qty') setQty(sel, e.target.value);
    });
    $('#lines', root).addEventListener('keydown', e => {
      if (e.target.dataset.act === 'qty' && e.key === 'Enter') { e.preventDefault(); setQty(sel, e.target.value); scan.focus(); }
    });
    root.querySelector('.reg-actions').addEventListener('click', e => {
      const b = e.target.closest('[data-a]');
      if (!b) return;
      ({ hold, recall, discount: discountDialog, clear: clearSale, pay })[b.dataset.a]();
    });
    $('#custrow', root).addEventListener('click', e => { if (e.target.closest('[data-cust]')) chooseCustomer(); });
    $('#shiftbar', root).addEventListener('click', onShiftBar);

    drawAll();
    scan.focus();
  },
  destroy() { root = null; },
  onKey(e) {
    const k = e.key;
    const map = { F2: focusScan, F3: chooseCustomer, F4: discountDialog, F6: hold, F7: recall, F9: pay, F12: pay };
    if (map[k]) { e.preventDefault(); map[k](); return; }
    if (e.code === 'NumpadAdd' && sel >= 0) { e.preventDefault(); bump(sel, 1); return; }
    if (e.code === 'NumpadSubtract' && sel >= 0) { e.preventDefault(); bump(sel, -1); return; }
    const inText = e.target.matches('input, textarea, select') && e.target.value !== '';
    if (k === 'Delete' && sel >= 0 && !inText) { e.preventDefault(); removeLine(sel); return; }
    if ((k === 'ArrowUp' || k === 'ArrowDown') && !e.target.matches('#scan') && cart.lines.length && !e.target.matches('input')) {
      e.preventDefault();
      sel = Math.max(0, Math.min(cart.lines.length - 1, sel + (k === 'ArrowDown' ? 1 : -1)));
      drawLines();
    }
  }
};

// ---------- drawing ----------
function drawAll() { drawShift(); drawCats(); drawPicker(); drawCustomer(); drawLines(); }

function drawShift() {
  const el = $('#shiftbar', root);
  if (!el) return;
  const sh = store.openShift();
  if (!sh) {
    el.innerHTML = String(html`<span>No sales yet. A new shift starts with the next sale.</span>
      <span class="actions"><button class="btn sm" data-s="cash">Cash in / out</button></span>`);
  } else {
    const sum = store.shiftSummary(sh.id);
    el.innerHTML = String(html`<span>Shift <b>${sh.id}</b> · since ${fmtTime(sh.opened_at)} · ${sum.salesCount} ${sum.salesCount === 1 ? 'sale' : 'sales'} · cash on hand <b>${peso(sum.expected)}</b></span>
      <span class="actions">
        <button class="btn sm" data-s="cash">Cash in / out</button>
        <button class="btn sm" data-s="more">Shift</button>
      </span>`);
  }
  ctx && ctx.refresh();
}

function drawCats() {
  const cats = ['Quick', 'All', ...store.categories()];
  if (!cats.includes(cat)) cat = 'Quick';
  $('#cats', root).innerHTML = String(html`${cats.map(c => html`<button type="button" data-cat="${c}" class="${c === cat ? 'on' : ''}">${c === 'Quick' ? 'Quick items' : c === 'All' ? 'All items' : c}</button>`)}`);
}

function inCart(id) { return cart.lines.filter(l => l.item_id === id).reduce((a, l) => a + l.qty, 0); }

function drawPicker() {
  const el = $('#picker', root);
  if (!el) return;
  const q = $('#scan', root).value.trim();
  if (q) {
    const exact = store.findByCode(q);
    results = exact ? [exact] : store.searchItems(q, { limit: 50 });
    kb = Math.min(kb, Math.max(0, results.length - 1));
    el.innerHTML = String(results.length ? html`
      <div class="panel results"><table class="grid">
        <thead><tr><th>Item</th><th>Code</th><th class="n">In stock</th><th class="n">Price</th></tr></thead>
        <tbody>${results.map((it, i) => html`<tr class="click ${i === kb ? 'kb' : ''}" data-item="${it.id}">
          <td class="strong">${it.name}</td><td class="muted">${it.sku}${it.barcode ? html`<span class="sub">${it.barcode}</span>` : ''}</td>
          <td class="n ${it.stock <= 0 ? 'bad' : it.reorder && it.stock <= it.reorder ? 'warn' : ''}">${qty(it.stock)} ${it.unit}</td>
          <td class="n strong">${peso(it.price)}<span class="sub">per ${it.unit}</span></td></tr>`)}</tbody>
      </table></div>
      <p class="faint" style="font-size:12px;margin-top:8px">Enter adds the highlighted item. Arrow keys move the highlight. Esc clears the search.</p>`
      : html`<div class="empty">No item matches “${q}”. Check the spelling or the barcode, or add the item in Items.</div>`);
    return;
  }
  let list;
  if (cat === 'Quick') list = db.all('SELECT * FROM items WHERE active = 1 AND quick = 1 ORDER BY category, name');
  else if (cat === 'All') list = db.all('SELECT * FROM items WHERE active = 1 ORDER BY name LIMIT 400');
  else list = db.all('SELECT * FROM items WHERE active = 1 AND category = ? ORDER BY name', [cat]);
  el.innerHTML = String(list.length ? html`<div class="tiles">${list.map(it => {
    const left = roundQty(it.stock - inCart(it.id));
    return html`<button type="button" class="tile ${left <= 0 ? 'out' : ''}" data-item="${it.id}">
      <span class="nm">${it.name}</span>
      <span class="meta"><b>${peso(it.price)}</b><span class="stock">${left <= 0 ? 'None left' : qty(left) + ' ' + it.unit}</span></span>
    </button>`;
  })}</div>`
    : html`<div class="empty">${cat === 'Quick' ? 'No quick items yet. In Items, tick “Show on register” for the items you ring up most.' : 'No items in this group.'}</div>`);
}

function drawCustomer() {
  const c = cart.customer;
  const bal = c ? store.balance(c.id) : 0;
  $('#custrow', root).innerHTML = String(html`
    <div class="who"><b>${c ? c.name : 'Walk-in customer'}</b>
      <small>${c ? (bal > 0 ? `Balance on account ${peso(bal)}` : (c.phone || 'No balance')) : 'No customer selected'}</small></div>
    <button class="btn sm" data-cust>${c ? 'Change' : 'Choose customer'} <kbd>F3</kbd></button>`);
}

function drawLines() {
  const el = $('#lines', root);
  if (!el) return;
  if (!cart.lines.length) {
    sel = -1;
    el.innerHTML = String(html`<div class="empty">No items yet.<br>Scan a barcode or tap an item on the left.</div>`);
  } else {
    if (sel >= cart.lines.length) sel = cart.lines.length - 1;
    el.innerHTML = String(html`${cart.lines.map((l, i) => {
      const changed = l.price !== l.base_price;
      return html`<div class="line ${i === sel ? 'on' : ''}" data-i="${i}">
        <div class="nm" title="${l.name}">${l.name}</div><div class="tot">${peso(lineTotal(l.qty, l.price))}</div>
        <div class="calc">${qty(l.qty)} ${l.unit} × ${peso(l.price)}${changed ? html` <span class="chg">(was ${peso(l.base_price)})</span>` : ''}${i === sel ? html` · ${qty(l.stock)} in stock` : ''}</div><div></div>
        ${i === sel ? html`<div class="line-tools">
          <button class="btn" data-act="minus" type="button" aria-label="Less">−</button>
          <input class="input num" data-act="qty" value="${qty(l.qty).replace(/,/g, '')}" inputmode="decimal" aria-label="Quantity">
          <button class="btn" data-act="plus" type="button" aria-label="More">+</button>
          <button class="btn" data-act="price" type="button">Price</button>
          <button class="btn danger" data-act="remove" type="button">Remove</button>
        </div>` : ''}
      </div>`;
    })}`);
    const on = el.querySelector('.line.on');
    if (on) on.scrollIntoView({ block: 'nearest' });
  }
  drawTotals();
}

function drawTotals() {
  const n = cart.lines.length;
  const units = cart.lines.reduce((a, l) => a + l.qty, 0);
  $('#totals', root).innerHTML = String(html`
    <div class="row"><span>${n} ${n === 1 ? 'line' : 'lines'} · ${qty(units)} ${units === 1 ? 'unit' : 'units'}</span><span>${peso(subtotal())}</span></div>
    ${cart.discount ? html`<div class="row"><span>Discount</span><span>−${peso(cart.discount)}</span></div>` : ''}
    <div class="row grand"><span>Total</span><span>${peso(total())}</span></div>`);
  const pb = $('#paybtn', root);
  pb.innerHTML = String(html`<span>Pay</span><span>${peso(total())} <kbd>F9</kbd></span>`);
  pb.disabled = !n;
}

// ---------- cart actions ----------
function focusScan() { const s = $('#scan', root); if (s) { s.focus(); s.select(); } }

function readMultiplier(fromScan) {
  const mulEl = $('#mul', root);
  let m = parseFloat(mulEl.value.replace(/,/g, ''));
  if (fromScan) {
    const mm = /^(\d+(?:\.\d+)?)\*(.*)$/.exec(fromScan);
    if (mm) return { m: parseFloat(mm[1]), rest: mm[2].trim() };
  }
  return { m: m > 0 ? m : 1, rest: fromScan };
}

function addItem(it, mult) {
  if (!it) return;
  const { m } = mult != null ? { m: mult } : readMultiplier();
  const q = roundQty(m);
  if (!(q > 0)) return;
  if (!allowNeg() && inCart(it.id) + q > it.stock + 1e-9) {
    status(stockMsg(it.name, it.stock, it.unit), 'err');
    return;
  }
  const i = cart.lines.findIndex(l => l.item_id === it.id && l.price === it.price);
  if (i >= 0) { cart.lines[i].qty = roundQty(cart.lines[i].qty + q); sel = i; }
  else {
    cart.lines.push({ item_id: it.id, sku: it.sku, name: it.name, unit: it.unit, qty: q, price: it.price, base_price: it.price, cost: it.cost, stock: it.stock });
    sel = cart.lines.length - 1;
  }
  $('#mul', root).value = '1';
  $('#scan', root).value = '';
  drawPicker();
  drawLines();
  focusScan();
}

function onScanKey(e) {
  const scan = e.target;
  if (e.key === 'ArrowDown' && results.length && scan.value) { kb = Math.min(results.length - 1, kb + 1); drawPicker(); e.preventDefault(); return; }
  if (e.key === 'ArrowUp' && results.length && scan.value) { kb = Math.max(0, kb - 1); drawPicker(); e.preventDefault(); return; }
  if (e.key === 'Escape') { scan.value = ''; drawPicker(); return; }
  if (e.key !== 'Enter') return;
  e.preventDefault();
  const raw_ = scan.value.trim();
  if (!raw_) { if (cart.lines.length) pay(); return; }
  const { m, rest } = readMultiplier(raw_);
  if (!rest) { $('#mul', root).value = String(m); scan.value = ''; return; }
  const exact = store.findByCode(rest);
  if (exact) { addItem(exact, m); return; }
  const found = store.searchItems(rest, { limit: 50 });
  if (found.length) addItem(found[Math.min(kb, found.length - 1)], m);
  else { status(`No item matches “${rest}”.`, 'err'); scan.select(); }
}

function setQty(i, v) {
  const l = cart.lines[i];
  if (!l) return;
  const q = roundQty(parseFloat(String(v).replace(/,/g, '')));
  if (!(q > 0)) { drawLines(); return; }
  const other = inCart(l.item_id) - l.qty;
  if (!allowNeg() && other + q > l.stock + 1e-9) { status(stockMsg(l.name, l.stock, l.unit), 'err'); drawLines(); return; }
  l.qty = q;
  drawLines(); drawPicker();
}
function bump(i, d) {
  const l = cart.lines[i];
  if (!l) return;
  const step = l.qty % 1 !== 0 && l.qty < 1 ? 0.5 : 1;
  const q = roundQty(l.qty + d * step);
  if (q <= 0) { removeLine(i); return; }
  setQty(i, q);
}
function removeLine(i) {
  cart.lines.splice(i, 1);
  sel = Math.min(i, cart.lines.length - 1);
  drawLines(); drawPicker();
}

async function onLinesClick(e) {
  const act = e.target.closest('[data-act]');
  const line = e.target.closest('.line');
  if (!line) return;
  const i = +line.dataset.i;
  if (!act) { if (sel !== i) { sel = i; drawLines(); } return; }
  const a = act.dataset.act;
  if (a === 'minus') bump(i, -1);
  else if (a === 'plus') bump(i, 1);
  else if (a === 'remove') removeLine(i);
  else if (a === 'price') priceDialog(i);
}

function priceDialog(i) {
  const l = cart.lines[i];
  const dlg = openDialog({
    title: 'Change price', width: 420,
    body: html`<p style="margin-bottom:12px"><b>${l.name}</b><br><span class="muted">List price ${peso(l.base_price)} per ${l.unit}</span></p>
      <label class="field"><span>Price per ${l.unit}</span><input class="input num" style="height:44px;font-size:18px" data-v value="${centsToInput(l.price)}" inputmode="decimal"></label>
      <div class="error"></div>`,
    foot: html`<button class="btn" data-reset>Use list price</button><span class="spacer"></span><button class="btn" data-close>Cancel</button><button class="btn primary" data-ok>Apply</button>`
  });
  const v = dlg.$('[data-v]');
  v.select();
  const apply = async () => {
    const c = toCents(v.value);
    if (!(c >= 0)) { dlg.$('.error').textContent = 'Enter a valid price.'; return; }
    let by = '';
    if (c !== l.base_price && c !== l.price && !store.isAdmin()) {
      const ok = await adminApproval(`Change the price of ${l.name} from ${peso(l.base_price)} to ${peso(c)}.`);
      if (!ok) return;
      by = `, approved by ${ok.name}`;
    }
    l.price = c;
    if (c !== l.base_price) db.tx(() => db.log('Price changed on sale', `${l.name}: ${peso(l.base_price)} to ${peso(c)}${by}`));
    dlg.close(true);
  };
  dlg.$('[data-ok]').addEventListener('click', apply);
  dlg.$('[data-reset]').addEventListener('click', () => { l.price = l.base_price; dlg.close(true); });
  v.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); apply(); } });
  dlg.done.then(() => { drawLines(); focusScan(); });
}

async function chooseCustomer() {
  const c = await pickCustomer();
  if (c !== undefined) { cart.customer = c; drawCustomer(); }
  focusScan();
}

function discountDialog() {
  if (!cart.lines.length) { status('Add items before giving a discount.'); return; }
  const sub = subtotal();
  let mode = 'amount';
  const dlg = openDialog({
    title: 'Discount', width: 420,
    body: html`<div class="seg" data-mode><button type="button" class="on" data-m="amount">Amount (₱)</button><button type="button" data-m="pct">Percent (%)</button></div>
      <label class="field" style="margin-top:12px"><span data-lbl>Discount in pesos</span><input class="input num" style="height:44px;font-size:18px" data-v value="${cart.discount ? centsToInput(cart.discount) : ''}" inputmode="decimal"></label>
      <div class="sumlines" style="margin-top:14px"><span>Subtotal</span><span class="r">${peso(sub)}</span><span>Discount</span><span class="r" data-d></span><hr><span class="big">New total</span><span class="r big" data-t></span></div>
      <div class="error"></div>`,
    foot: html`${cart.discount ? html`<button class="btn danger" data-remove>Remove discount</button>` : ''}<span class="spacer"></span><button class="btn" data-close>Cancel</button><button class="btn primary" data-ok>Apply</button>`
  });
  const v = dlg.$('[data-v]');
  const calc = () => {
    const n = parseFloat(v.value.replace(/,/g, '')) || 0;
    const d = mode === 'amount' ? toCents(n) : Math.round(sub * Math.min(100, n) / 100);
    return Math.max(0, Math.min(sub, d));
  };
  const show = () => { const d = calc(); dlg.$('[data-d]').textContent = '−' + peso(d); dlg.$('[data-t]').textContent = peso(sub - d); };
  dlg.$('[data-mode]').addEventListener('click', e => {
    const b = e.target.closest('[data-m]'); if (!b) return;
    mode = b.dataset.m;
    dlg.$$('[data-m]').forEach(x => x.classList.toggle('on', x === b));
    dlg.$('[data-lbl]').textContent = mode === 'amount' ? 'Discount in pesos' : 'Discount in percent';
    v.value = ''; v.focus(); show();
  });
  v.addEventListener('input', show);
  show(); v.select();
  const apply = async () => {
    const d = calc();
    if (d > 0 && d !== cart.discount && !store.isAdmin()) {
      const ok = await adminApproval(`Discount of ${peso(d)} on a ${peso(sub)} sale.`);
      if (!ok) return;
      db.tx(() => db.log('Discount approved', `${peso(d)} on ${peso(sub)}, approved by ${ok.name}`));
    }
    cart.discount = d;
    dlg.close(true);
  };
  dlg.$('[data-ok]').addEventListener('click', apply);
  v.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); apply(); } });
  const rm = dlg.$('[data-remove]');
  if (rm) rm.addEventListener('click', () => { cart.discount = 0; dlg.close(true); });
  dlg.done.then(() => { drawTotals(); focusScan(); });
}

async function clearSale() {
  if (!cart.lines.length && !cart.customer) return;
  if (await confirmBox({ title: 'Clear sale', message: 'Remove all items from this sale?', ok: 'Clear sale', danger: true })) {
    cart = newCart(); sel = -1; drawAll(); focusScan();
  }
}

function hold() {
  if (!cart.lines.length) { status('Nothing to hold.'); return; }
  const label = cart.customer ? cart.customer.name : `Sale held at ${fmtTime(new Date().toTimeString().slice(0, 5))}`;
  store.holdSale(label, cart);
  status(`Sale put on hold: ${label}. Press F7 to bring it back.`);
  cart = newCart(); sel = -1; drawAll(); focusScan();
}

async function recall() {
  const held = store.heldSales();
  if (!held.length) { status('There are no held sales.'); return; }
  const dlg = openDialog({
    title: 'Held sales', width: 520,
    body: html`<div class="pick-list" style="margin-top:0">${held.map(h => {
      const d = JSON.parse(h.data);
      const t = d.lines.reduce((a, l) => a + lineTotal(l.qty, l.price), 0) - (d.discount || 0);
      return html`<button type="button" data-id="${h.id}"><b>${h.label}</b><span class="r">${peso(t)}</span><small>${d.lines.length} lines · held ${fmtTime(h.created_at)} by ${h.user_name || ''}</small><span></span></button>`;
    })}</div>`,
    foot: html`<button class="btn" data-close>Cancel</button>`
  });
  dlg.$('.pick-list').addEventListener('click', e => { const b = e.target.closest('[data-id]'); if (b) dlg.close(+b.dataset.id); });
  const id = await dlg.done;
  if (!id) return;
  if (cart.lines.length) {
    if (!(await confirmBox({ title: 'Recall sale', message: 'The current sale will be put on hold first.', ok: 'Continue' }))) return;
    hold();
  }
  const data = store.takeHeld(id);
  if (data) {
    cart = data;
    for (const l of cart.lines) { const it = store.item(l.item_id); l.stock = it ? it.stock : 0; }
    sel = cart.lines.length - 1;
    drawAll(); focusScan();
    status('Held sale recalled.');
  }
}

// ---------- payment ----------
async function pay() {
  if (!cart.lines.length) return;
  const due = total();
  let method = 'cash';
  const dlg = openDialog({
    title: 'Payment', width: 720,
    body: html`<div class="pay-grid">
      <div>
        <div class="seg" data-methods style="width:100%;display:grid;grid-template-columns:repeat(4,1fr)">
          ${Object.entries(store.METHODS).map(([k, v]) => html`<button type="button" data-m="${k}" class="${k === 'cash' ? 'on' : ''}">${v}</button>`)}
        </div>
        <div class="due"><span>Amount due</span><b>${peso(due)}</b></div>
        <div data-panel></div>
        <label class="field" style="margin-top:12px"><span>Note on receipt (optional)</span><input class="input" data-note value="${cart.note}" placeholder="For example: deliver to site, Dampas"></label>
        <div class="error"></div>
      </div>
      <div data-pad>${keypad('<button type="button" class="fn" data-key="00">00</button>')}
        <button class="btn" type="button" data-key="clear" style="width:100%;margin-top:6px;height:40px">Clear</button></div>
    </div>`,
    foot: html`<button class="btn" data-close>Back to sale</button><button class="btn primary lg" data-ok>Complete sale <kbd>Enter</kbd></button>`
  });
  const panel = dlg.$('[data-panel]');
  let tender = null, ref = null;
  const err = m => { dlg.$('.error').textContent = m || ''; };

  const drawPanel = () => {
    err('');
    if (method === 'cash') {
      const steps = [due, Math.ceil(due / 5000) * 5000, Math.ceil(due / 10000) * 10000, Math.ceil(due / 50000) * 50000, Math.ceil(due / 100000) * 100000, Math.ceil(due / 100000) * 100000 + 100000];
      const opts = [...new Set(steps)].slice(0, 6);
      panel.innerHTML = String(html`
        <label class="field"><span>Cash received</span><input class="input tender" data-tender inputmode="decimal" autocomplete="off"></label>
        <div class="quickcash">${opts.map((c, i) => html`<button type="button" class="btn" data-cash="${c}">${i === 0 ? 'Exact' : peso(c).replace('.00', '')}</button>`)}</div>
        <div class="change" data-change><span>Change</span><b>₱0.00</b></div>`);
      tender = dlg.$('[data-tender]');
      tender.addEventListener('input', showChange);
      tender.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); complete(); } });
      tender.focus();
      showChange();
    } else if (method === 'charge') {
      const c = cart.customer;
      const bal = c ? store.balance(c.id) : 0;
      panel.innerHTML = String(c ? html`
        <dl class="kv"><dt>Customer</dt><dd><b>${c.name}</b></dd>
          <dt>Current balance</dt><dd>${peso(bal)}</dd>
          <dt>Balance after this sale</dt><dd><b>${peso(bal + due)}</b></dd>
          <dt>Credit limit</dt><dd>${c.credit_limit ? peso(c.credit_limit) : 'Not set'}</dd></dl>
        ${c.credit_limit && bal + due > c.credit_limit ? html`<p class="warn" style="margin-top:10px">This goes over the credit limit. An admin has to approve it.</p>` : ''}
        ${!c.credit_limit && !store.isAdmin() ? html`<p class="warn" style="margin-top:10px">No credit limit is set for this customer. An admin has to approve it.</p>` : ''}
        <button class="btn sm" type="button" data-pickc style="margin-top:12px">Change customer</button>`
        : html`<p>A charge sale needs a customer.</p><button class="btn primary" type="button" data-pickc style="margin-top:10px">Choose customer</button>`);
      tender = null;
    } else {
      panel.innerHTML = String(html`<label class="field"><span>${method === 'gcash' ? 'GCash reference number' : 'Bank reference or depositor name'}</span>
        <input class="input" data-ref style="height:44px;font-size:16px" autocomplete="off"></label>
        <p class="faint" style="font-size:12.5px;margin-top:8px">Check that the payment shows as received before completing the sale.</p>`);
      ref = dlg.$('[data-ref]');
      ref.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); complete(); } });
      ref.focus();
      tender = null;
    }
    dlg.$('[data-pad]').style.visibility = method === 'cash' ? 'visible' : 'hidden';
  };
  const showChange = () => {
    const t = toCents(tender.value);
    const box = dlg.$('[data-change]');
    const diff = t - due;
    box.classList.toggle('short', tender.value !== '' && diff < 0);
    box.innerHTML = String(html`<span>${tender.value !== '' && diff < 0 ? 'Still needed' : 'Change'}</span><b>${peso(Math.abs(tender.value === '' ? 0 : diff))}</b>`);
  };

  dlg.$('[data-methods]').addEventListener('click', e => {
    const b = e.target.closest('[data-m]'); if (!b) return;
    method = b.dataset.m;
    dlg.$$('[data-m]').forEach(x => x.classList.toggle('on', x === b));
    drawPanel();
  });
  panel.addEventListener('click', async e => {
    const q = e.target.closest('[data-cash]');
    if (q) { tender.value = centsToInput(+q.dataset.cash); showChange(); tender.focus(); return; }
    if (e.target.closest('[data-pickc]')) {
      const c = await pickCustomer({ allowWalkIn: false, title: 'Charge to customer' });
      if (c) { cart.customer = c; drawCustomer(); }
      drawPanel();
    }
  });
  dlg.$('[data-pad]').addEventListener('click', e => {
    const b = e.target.closest('[data-key]');
    if (!b || !tender) return;
    const k = b.dataset.key;
    if (k === 'clear') tender.value = '';
    else if (k === 'back') tender.value = tender.value.slice(0, -1);
    else tender.value += k;
    showChange(); tender.focus();
  });

  let busy = false;
  const complete = async () => {
    if (busy) return;
    err('');
    let tendered = 0, reference = '';
    if (method === 'cash') {
      tendered = tender.value === '' ? due : toCents(tender.value);
      if (tendered < due) { err('Cash received is less than the amount due.'); tender.focus(); return; }
    } else if (method === 'charge') {
      if (!cart.customer) { err('Choose the customer to charge.'); return; }
      const c = cart.customer, bal = store.balance(c.id);
      if (!c.credit_limit && !store.isAdmin()) {
        busy = true;
        const ok = await adminApproval(`${c.name} has no credit limit yet. Charging ${peso(due)} to the account needs an admin.`);
        busy = false;
        if (!ok) return;
        db.tx(() => db.log('Charge approved', `${c.name} ${peso(due)} with no credit limit, approved by ${ok.name}`));
      } else if (c.credit_limit && bal + due > c.credit_limit) {
        busy = true;
        const ok = await adminApproval(`${c.name} will owe ${peso(bal + due)}, over the ${peso(c.credit_limit)} limit.`);
        busy = false;
        if (!ok) return;
        db.tx(() => db.log('Credit limit override', `${c.name} to ${peso(bal + due)}, approved by ${ok.name}`));
      }
    } else {
      reference = ref.value.trim();
      if (!reference) { err('Enter the reference number.'); ref.focus(); return; }
    }
    busy = true;
    try {
      const s = store.completeSale({ lines: cart.lines, customer: cart.customer, discount: cart.discount, method, tendered, reference, note: dlg.$('[data-note]').value.trim() });
      dlg.close(s);
    } catch (ex) {
      err(ex.message);
      busy = false;
    }
  };
  dlg.$('[data-ok]').addEventListener('click', complete);
  dlg.el.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.target.matches('input, button')) { e.preventDefault(); complete(); }
    if (e.key === 'F9') { e.preventDefault(); complete(); }
  });
  drawPanel();

  const done = await dlg.done;
  if (!done || !done.receipt_no) { focusScan(); return; }
  finishSale(done);
}

async function finishSale(sale) {
  cart = newCart(); sel = -1;
  drawAll();
  status(`Sale ${sale.receipt_no} saved. ${peso(sale.total)} ${store.METHODS[sale.method]}.`);
  const autoPrint = db.isDesktop() && db.setting('auto_print') === '1' && !!db.setting('printer_name');
  if (autoPrint) printDoc(saleReceipt(sale), { copies: parseInt(db.setting('receipt_copies'), 10) || 1 });

  const dlg = openDialog({
    title: `Sale ${sale.receipt_no} complete`, width: 460,
    body: html`<div class="done-change">${sale.method === 'cash'
      ? html`<span>Change</span><b>${peso(sale.change_due)}</b><span>Cash received ${peso(sale.tendered)} · Total ${peso(sale.total)}</span>`
      : html`<span>${store.METHODS[sale.method]}${sale.method === 'charge' ? ' to ' + sale.customer_name : ''}</span><b>${peso(sale.total)}</b>`}</div>`,
    foot: html`<button class="btn" data-print>${autoPrint ? 'Print again' : 'Print receipt'}</button><button class="btn primary" data-close>New sale <kbd>Enter</kbd></button>`
  });
  dlg.$('[data-print]').addEventListener('click', () => printDoc(saleReceipt(sale)));
  dlg.$('[data-close].primary').focus();
  await dlg.done;
  focusScan();
}

// ---------- shift ----------
function onShiftBar(e) {
  const b = e.target.closest('[data-s]');
  if (!b) return;
  const a = b.dataset.s;
  if (a === 'cash') cashDialog();
  else if (a === 'more') popupMenu(b, [
    { label: 'Print shift reading', run: () => printDoc(shiftReport(store.shiftSummary(store.openShift().id))) },
    { label: 'Close shift', run: closeShiftDialog }
  ]);
}

function cashDialog() {
  let dir = -1;
  const dlg = openDialog({
    title: 'Cash in or out', width: 440,
    body: html`<div class="seg" data-dir><button type="button" class="on" data-d="-1">Cash out</button><button type="button" data-d="1">Cash in</button></div>
      <div class="form c1" style="margin-top:12px">
        <label class="field"><span>Amount</span><input class="input num" data-v inputmode="decimal" style="height:42px;font-size:18px"></label>
        <label class="field"><span>Reason</span><input class="input" data-r placeholder="For example: paid tricycle delivery, added change"></label>
      </div><div class="error"></div>`,
    foot: html`<button class="btn" data-close>Cancel</button><button class="btn primary" data-ok>Save</button>`
  });
  dlg.$('[data-dir]').addEventListener('click', e => {
    const b = e.target.closest('[data-d]'); if (!b) return;
    dir = +b.dataset.d; dlg.$$('[data-d]').forEach(x => x.classList.toggle('on', x === b));
  });
  dlg.$('[data-v]').focus();
  dlg.$('[data-ok]').addEventListener('click', async () => {
    const a = toCents(dlg.$('[data-v]').value), r = dlg.$('[data-r]').value.trim();
    if (!(a > 0)) { dlg.$('.error').textContent = 'Enter an amount.'; return; }
    if (!r) { dlg.$('.error').textContent = 'Enter a reason.'; return; }
    if (dir < 0) {
      const ok = await adminApproval(`Taking ${peso(a)} out of the cash: ${r}.`);
      if (!ok) return;
      if (!store.isAdmin()) db.tx(() => db.log('Cash out approved', `${peso(a)}, approved by ${ok.name}`));
    }
    store.cashMove(dir * a, r);
    dlg.close(true);
  });
  dlg.done.then(v => { if (v) { status('Cash movement saved.'); drawShift(); } focusScan(); });
}

function closeShiftDialog() {
  const sh = store.openShift();
  if (!sh) return;
  const sum = store.shiftSummary(sh.id);
  const dlg = openDialog({
    title: `Close shift ${sh.id}`, width: 520,
    body: html`<div class="sumlines">
        ${sh.opening_cash ? html`<span>Opening cash</span><span class="r">${peso(sh.opening_cash)}</span>` : ''}
        <span>Cash sales (${sum.byMethod.cash ? sum.byMethod.cash.n : 0})</span><span class="r">${peso(sum.cashSales)}</span>
        <span>Cash payments on accounts</span><span class="r">${peso(sum.cashPayments.t)}</span>
        <span>Cash in</span><span class="r">${peso(sum.cashIn)}</span>
        <span>Cash out</span><span class="r">${peso(sum.cashOut)}</span>
        <hr><span class="big">Expected cash on hand</span><span class="r big">${peso(sum.expected)}</span>
      </div>
      <p class="faint" style="font-size:12.5px;margin:6px 0 14px">GCash ${peso(sum.byMethod.gcash ? sum.byMethod.gcash.t : 0)} · Bank ${peso(sum.byMethod.bank ? sum.byMethod.bank.t : 0)} · Charge ${peso(sum.byMethod.charge ? sum.byMethod.charge.t : 0)} are not part of the cash count.</p>
      <div class="form">
        <label class="field"><span>Cash counted</span><input class="input num" data-v inputmode="decimal" style="height:44px;font-size:18px"></label>
        <div class="field"><span>Difference</span><div data-diff style="height:44px;display:flex;align-items:center;font-weight:600">—</div></div>
        <label class="field full"><span>Note (optional)</span><input class="input" data-n></label>
      </div><div class="error"></div>`,
    foot: html`<button class="btn" data-close>Cancel</button><button class="btn primary" data-ok>Close shift and print</button>`
  });
  const v = dlg.$('[data-v]');
  v.addEventListener('input', () => {
    if (v.value === '') { dlg.$('[data-diff]').textContent = '—'; return; }
    const d = toCents(v.value) - sum.expected;
    const el = dlg.$('[data-diff]');
    el.textContent = d === 0 ? 'Balanced' : (d > 0 ? 'Over ' : 'Short ') + peso(Math.abs(d));
    el.className = d === 0 ? 'ok' : 'bad';
    el.style.cssText = 'height:44px;display:flex;align-items:center;font-weight:600';
  });
  v.focus();
  dlg.$('[data-ok]').addEventListener('click', () => {
    if (v.value === '') { dlg.$('.error').textContent = 'Enter the cash you counted.'; v.focus(); return; }
    const res = store.closeShift(sh.id, toCents(v.value), dlg.$('[data-n]').value.trim());
    dlg.close(res);
  });
  dlg.done.then(res => {
    if (!res) return;
    status(`Shift ${sh.id} closed.`);
    printDoc(shiftReport(res));
    if (root) drawShift();
  });
}
