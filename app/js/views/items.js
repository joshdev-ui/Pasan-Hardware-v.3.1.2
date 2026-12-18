// Items: catalogue, prices, stock levels (edited directly or many at once), stock history, CSV import and export.

import * as db from '../db.js';
import * as store from '../store.js';
import {
  html, $, peso, amt, qty, roundQty, toCents, centsToInput, stamp, fmtStamp, openDialog, status, debounce,
  downloadText, toCsv, parseCsv, UNITS, confirmBox
} from '../ui.js';

const state = { q: '', cat: '', stock: '', sort: 'name', editing: false, edits: new Map() };
const REASONS = ['Stock count', 'Delivery not recorded', 'Damaged', 'Lost or missing', 'Used by the store', 'Returned to supplier', 'Correction'];
const KINDS = { opening: 'Opening count', sale: 'Sale', void: 'Void', delivery: 'Delivery', adjust: 'Adjustment', count: 'Stock count', cancel: 'Delivery cancelled' };

export default {
  title: 'Items',
  render(root, params) {
    if (params.stock) state.stock = params.stock;
    const admin = store.isAdmin();
    if (!admin) { if (state.stock === 'inactive') state.stock = ''; state.editing = false; state.edits.clear(); }
    root.innerHTML = String(html`
      <div class="page">
        <div class="page-head"><h1>Items</h1>
          <div class="actions" data-normal>
            ${admin ? html`<button class="btn" data-import>Import CSV</button>` : ''}
            ${admin ? html`<button class="btn" data-export>Export CSV</button><button class="btn" data-editstock>Edit stock</button><button class="btn primary" data-new>New item</button>` : ''}
          </div>
          <div class="actions hidden" data-editing>
            <span class="muted" data-changed style="align-self:center;font-size:13px"></span>
            <button class="btn" data-editcancel>Cancel</button><button class="btn primary" data-editsave>Save stock</button>
          </div></div>
        <div class="toolbar">
          <input class="input" data-q placeholder="Search name, code or barcode" value="${state.q}" style="width:280px">
          <select class="select" data-cat aria-label="Category"></select>
          <select class="select" data-stock aria-label="Stock">
            <option value="">All items</option><option value="low">Low or out of stock</option><option value="out">Out of stock</option>
            <option value="quick">Quick items on register</option>${admin ? html`<option value="inactive">Hidden items</option>` : ''}
          </select>
          <span class="spacer"></span>
          <span class="muted" data-count style="font-size:12.5px"></span>
        </div>
        <div id="items-figs"></div>
        <section class="panel"><div class="table-wrap" id="items-table"></div></section>
        <input type="file" accept=".csv,text/csv" data-file hidden>
      </div>`);
    const page = root.firstElementChild;
    fillCats(page);
    $('[data-stock]', page).value = state.stock;
    $('[data-q]', page).addEventListener('input', debounce(e => { state.q = e.target.value; draw(page); }, 150));
    $('[data-cat]', page).addEventListener('change', e => { state.cat = e.target.value; draw(page); });
    $('[data-stock]', page).addEventListener('change', e => { state.stock = e.target.value; draw(page); });
    if (admin) {
      $('[data-export]', page).addEventListener('click', exportCsv);
      $('[data-new]', page).addEventListener('click', () => editItem(null, () => { fillCats(page); draw(page); }));
      $('[data-import]', page).addEventListener('click', () => $('[data-file]', page).click());
      $('[data-file]', page).addEventListener('change', async e => {
        const f = e.target.files[0]; e.target.value = '';
        if (f) { await importCsv(await f.text()); fillCats(page); draw(page); }
      });
    }
    page.addEventListener('click', async e => {
      const th = e.target.closest('th[data-sort]');
      if (th) { state.sort = state.sort === th.dataset.sort ? th.dataset.sort + ' desc' : th.dataset.sort; draw(page); return; }
      if (e.target.closest('[data-editstock]')) { state.editing = true; state.edits.clear(); draw(page); focusFirstStock(page); return; }
      if (e.target.closest('[data-editcancel]')) { if (await leaveEditing()) draw(page); return; }
      if (e.target.closest('[data-editsave]')) { saveStock(page); return; }
      if (state.editing) return;
      const r = e.target.closest('tr[data-id]');
      if (r) editItem(+r.dataset.id, () => { fillCats(page); draw(page); });
    });
    page.addEventListener('input', e => {
      const inp = e.target.closest('.stock-in');
      if (!inp) return;
      state.edits.set(+inp.dataset.stockId, inp.value);
      const was = inp.parentElement.querySelector('.was');
      if (was) was.textContent = isChanged(+inp.dataset.stockId) ? `was ${qty(store.item(+inp.dataset.stockId).stock)}` : '';
      countChanges(page);
    });
    page.addEventListener('keydown', e => {
      const inp = e.target.closest('.stock-in');
      if (!inp || (e.key !== 'Enter' && e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
      e.preventDefault();
      const all = [...page.querySelectorAll('.stock-in')];
      const next = all[all.indexOf(inp) + (e.key === 'ArrowUp' ? -1 : 1)];
      if (next) { next.focus(); next.select(); }
    });
    page.addEventListener('focusin', e => { if (e.target.closest('.stock-in')) e.target.select(); });
    draw(page);
    $('[data-q]', page).focus();
  },
  canLeave: () => leaveEditing()
};

// ---------- editing stock for many items at once ----------
function parseStock(v) {
  const n = parseFloat(String(v).replace(/,/g, '').trim());
  return Number.isFinite(n) ? roundQty(n) : null;
}
function isChanged(id) {
  if (!state.edits.has(id)) return false;
  const it = store.item(id), n = parseStock(state.edits.get(id));
  return n === null || n !== roundQty(it.stock);
}
function changedIds() { return [...state.edits.keys()].filter(isChanged); }
function countChanges(page) {
  const n = changedIds().length;
  const el = $('[data-changed]', page);
  if (el) el.textContent = n ? `${n} ${n === 1 ? 'item' : 'items'} changed` : 'No changes yet';
}
function focusFirstStock(page) { const f = page.querySelector('.stock-in'); if (f) { f.focus(); f.select(); } }
async function leaveEditing() {
  if (!state.editing) return true;
  if (changedIds().length && !(await confirmBox({ title: 'Stock not saved', message: `${changedIds().length} stock changes are not saved. Leave without saving them?`, ok: 'Leave without saving', danger: true }))) return false;
  state.editing = false;
  state.edits.clear();
  return true;
}
function saveStock(page) {
  const ids = changedIds();
  if (!ids.length) { state.editing = false; state.edits.clear(); draw(page); return; }
  for (const id of ids) {
    const n = parseStock(state.edits.get(id));
    if (n === null || n < 0) {
      status(`Check the stock for ${store.item(id).name}: enter 0 or more.`, 'err');
      const inp = page.querySelector(`.stock-in[data-stock-id="${id}"]`);
      if (inp) { inp.focus(); inp.select(); }
      return;
    }
  }
  db.tx(() => {
    for (const id of ids) {
      const it = store.item(id);
      store.moveStock(id, roundQty(parseStock(state.edits.get(id)) - it.stock), 'count', '', 'Stock count');
    }
    db.log('Stock counted', `${ids.length} ${ids.length === 1 ? 'item' : 'items'}`);
  });
  state.editing = false;
  state.edits.clear();
  status(`Stock saved for ${ids.length} ${ids.length === 1 ? 'item' : 'items'}.`);
  draw(page);
}

function fillCats(page) {
  const cats = db.all("SELECT DISTINCT category FROM items WHERE category <> '' ORDER BY category").map(r => r.category);
  $('[data-cat]', page).innerHTML = String(html`<option value="">All categories</option>${cats.map(c => html`<option>${c}</option>`)}`);
  $('[data-cat]', page).value = state.cat;
}

const SORTS = { name: 'name COLLATE NOCASE', sku: 'sku', category: 'category COLLATE NOCASE, name COLLATE NOCASE', price: 'price', stock: 'stock', value: 'stock * cost' };

function draw(page) {
  const admin = store.isAdmin();
  const w = [], p = [];
  if (state.stock === 'inactive') w.push('active = 0'); else w.push('active = 1');
  if (state.stock === 'low') w.push('(stock <= 0 OR (reorder > 0 AND stock <= reorder))');
  if (state.stock === 'out') w.push('stock <= 0');
  if (state.stock === 'quick') w.push('quick = 1');
  if (state.cat) { w.push('category = ?'); p.push(state.cat); }
  for (const word of state.q.trim().toLowerCase().split(/\s+/).filter(Boolean)) {
    w.push('(lower(name) LIKE ? OR lower(sku) LIKE ? OR barcode LIKE ?)'); p.push(`%${word}%`, `%${word}%`, `%${word}%`);
  }
  const [key, dir] = state.sort.split(' ');
  const rows = db.all(`SELECT * FROM items WHERE ${w.join(' AND ')} ORDER BY ${SORTS[key] || 'name'} ${dir === 'desc' ? 'DESC' : 'ASC'}`, p);
  const all = db.one(`SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN stock > 0 THEN stock * cost END), 0) AS v,
    SUM(CASE WHEN stock <= 0 THEN 1 ELSE 0 END) AS out_, SUM(CASE WHEN stock > 0 AND reorder > 0 AND stock <= reorder THEN 1 ELSE 0 END) AS low
    FROM items WHERE active = 1`);
  $('[data-count]', page).textContent = state.editing
    ? 'Type the stock for each item. Enter goes to the next one.'
    : `${rows.length} of ${all.n} items`;
  $('[data-normal]', page).classList.toggle('hidden', state.editing);
  $('[data-editing]', page).classList.toggle('hidden', !state.editing);
  if (state.editing) countChanges(page);
  $('#items-figs', page).innerHTML = String(html`<div class="figures">
    <div class="fig"><div class="label">Active items</div><div class="value">${all.n}</div></div>
    ${admin ? html`<div class="fig"><div class="label">Stock value at cost</div><div class="value">${peso(Math.round(all.v))}</div></div>` : ''}
    <div class="fig"><div class="label">Low stock</div><div class="value ${all.low ? 'warn' : ''}">${all.low || 0}</div></div>
    <div class="fig"><div class="label">Out of stock</div><div class="value ${all.out_ ? 'bad' : ''}">${all.out_ || 0}</div></div>
  </div>`);
  const sortMark = k => key === k ? (dir === 'desc' ? ' ↓' : ' ↑') : '';
  $('#items-table', page).innerHTML = String(rows.length ? html`<table class="grid">
    <thead><tr>
      <th data-sort="sku" style="cursor:pointer">Code${sortMark('sku')}</th>
      <th data-sort="name" style="cursor:pointer">Item${sortMark('name')}</th>
      <th data-sort="category" style="cursor:pointer">Category${sortMark('category')}</th>
      <th class="n" data-sort="price" style="cursor:pointer">Price${sortMark('price')}</th>
      ${admin ? html`<th class="n">Cost</th>` : ''}
      <th class="n" data-sort="stock" style="cursor:pointer">In stock${sortMark('stock')}</th>
      <th class="n">Reorder at</th><th>Status</th>
    </tr></thead>
    <tbody>${rows.map(it => {
      const st = store.stockStatus(it);
      const editVal = state.edits.has(it.id) ? state.edits.get(it.id) : qty(it.stock).replace(/,/g, '');
      return html`<tr class="${state.editing ? '' : 'click'}" data-id="${it.id}">
        <td class="mono muted">${it.sku}</td>
        <td class="strong">${it.name}${it.barcode ? html`<span class="sub">${it.barcode}</span>` : ''}</td>
        <td class="muted">${it.category}</td>
        <td class="n">${peso(it.price)}<span class="sub">per ${it.unit}</span></td>
        ${admin ? html`<td class="n muted">${peso(it.cost)}</td>` : ''}
        <td class="n strong">${state.editing
          ? html`<input class="input num stock-in" data-stock-id="${it.id}" value="${editVal}" inputmode="decimal" aria-label="Stock of ${it.name}"> <span class="muted unit">${it.unit}</span><span class="was">${isChanged(it.id) ? `was ${qty(it.stock)}` : ''}</span>`
          : html`${qty(it.stock)} ${it.unit}`}</td>
        <td class="n muted">${it.reorder ? qty(it.reorder) : '—'}</td>
        <td>${it.active ? html`<span class="tag ${st.cls}">${st.label}</span>` : html`<span class="tag plain faint">Hidden</span>`}</td>
      </tr>`;
    })}</tbody></table>` : html`<div class="empty">${all.n ? 'No items match these filters.' : 'No items yet. Add one with New item, or import a CSV file.'}</div>`);
}

function nextSku(cat) {
  const prefix = (cat || 'GEN').replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase() || 'GEN';
  const existing = db.all('SELECT sku FROM items WHERE sku LIKE ?', [prefix + '-%']).map(r => parseInt(r.sku.split('-')[1], 10) || 0);
  return `${prefix}-${String((existing.length ? Math.max(...existing) : 0) + 1).padStart(3, '0')}`;
}

function editItem(id, after) {
  const admin = store.isAdmin();
  const it = id ? store.item(id) : { sku: '', barcode: '', name: '', category: '', unit: 'pc', price: 0, cost: 0, stock: 0, reorder: 0, quick: 0, active: 1 };
  const cats = db.all("SELECT DISTINCT category FROM items WHERE category <> '' ORDER BY category").map(r => r.category);
  const ro = admin ? '' : 'readonly';
  const dlg = openDialog({
    title: id ? it.name : 'New item', width: 720,
    body: html`
      ${id ? html`<div class="tabs" data-tabs><button type="button" class="on" data-t="details">Details</button><button type="button" data-t="history">Stock history</button></div>` : ''}
      <div data-pane="details">
        <form class="form c3" data-form autocomplete="off">
          <label class="field full"><span>Item name</span><input class="input" name="name" value="${it.name}" required ${ro}></label>
          <label class="field"><span>Code (SKU)</span><input class="input" name="sku" value="${it.sku}" placeholder="Made from the category" ${ro}></label>
          <label class="field"><span>Barcode</span><input class="input" name="barcode" value="${it.barcode}" placeholder="Scan into this field" ${ro}></label>
          <label class="field"><span>Category</span><input class="input" name="category" value="${it.category}" list="catlist" ${ro}><datalist id="catlist">${cats.map(c => html`<option value="${c}">`)}</datalist></label>
          <label class="field"><span>Sold per</span><select class="select" name="unit" ${admin ? '' : 'disabled'}>${[...new Set([...UNITS, it.unit])].map(u => html`<option ${u === it.unit ? 'selected' : ''}>${u}</option>`)}</select></label>
          <label class="field"><span>Selling price (₱)</span><input class="input num" name="price" value="${centsToInput(it.price)}" inputmode="decimal" ${ro}></label>
          ${admin ? html`<label class="field"><span>Cost (₱)</span><input class="input num" name="cost" value="${centsToInput(it.cost)}" inputmode="decimal"><span class="hint" data-margin></span></label>` : html`<span></span>`}
          <label class="field"><span>In stock (${it.unit})</span><input class="input num" name="stock" value="${qty(it.stock).replace(/,/g, '')}" ${ro} inputmode="decimal"></label>
          <label class="field"><span>Reorder when stock is at</span><input class="input num" name="reorder" value="${qty(it.reorder).replace(/,/g, '')}" inputmode="decimal" ${ro}></label>
          <div class="field"><span>&nbsp;</span>
            <label class="check"><input type="checkbox" name="quick" ${it.quick ? 'checked' : ''} ${admin ? '' : 'disabled'}> Show on register</label></div>
          ${id && admin ? html`<label class="field hidden" data-reasonbox><span>Reason for the stock change</span><select class="select" name="reason">${REASONS.map(r => html`<option>${r}</option>`)}</select></label>` : ''}
          ${id ? html`<div class="field full"><label class="check"><input type="checkbox" name="active" ${it.active ? '' : 'checked'} ${admin ? '' : 'disabled'}> Hide this item (no longer sold)</label></div>` : ''}
        </form>
        <div class="error"></div>
      </div>
      <div data-pane="history" class="hidden"></div>`,
    foot: admin ? html`<button class="btn" data-close>Cancel</button><button class="btn primary" data-save>${id ? 'Save changes' : 'Add item'}</button>`
      : html`<button class="btn" data-close>Close</button>`
  });
  const f = dlg.$('[data-form]');
  const margin = () => {
    const m = dlg.$('[data-margin]'); if (!m) return;
    const p = toCents(f.price.value), c = toCents(f.cost.value);
    m.textContent = p > 0 && c > 0 ? `Margin ${peso(p - c)} (${Math.round((p - c) / p * 100)}%)` : '';
  };
  if (admin) { f.price.addEventListener('input', margin); f.cost.addEventListener('input', margin); margin(); }
  if (!id && admin) f.category.addEventListener('change', () => { if (!f.sku.value) f.sku.placeholder = nextSku(f.category.value); });
  // Show the reason box only when the stock number is changed.
  const reasonBox = dlg.$('[data-reasonbox]');
  if (reasonBox) f.stock.addEventListener('input', () => {
    const n = parseStock(f.stock.value);
    reasonBox.classList.toggle('hidden', n === null || n === roundQty(it.stock));
  });
  const tabs = dlg.$('[data-tabs]');
  if (tabs) tabs.addEventListener('click', e => {
    const b = e.target.closest('[data-t]'); if (!b) return;
    dlg.$$('[data-t]').forEach(x => x.classList.toggle('on', x === b));
    dlg.$$('[data-pane]').forEach(p => p.classList.toggle('hidden', p.dataset.pane !== b.dataset.t));
    if (b.dataset.t === 'history') drawHistory(dlg.$('[data-pane="history"]'), id);
  });
  const save = dlg.$('[data-save]');
  if (save) save.addEventListener('click', () => {
    const err = m => { dlg.$('.error').textContent = m; };
    const name = f.name.value.trim();
    if (!name) return err('Enter the item name.');
    const price = toCents(f.price.value), cost = toCents(f.cost.value);
    if (price < 0 || cost < 0) return err('Prices cannot be negative.');
    const sku = (f.sku.value.trim() || nextSku(f.category.value)).toUpperCase();
    const barcode = f.barcode.value.trim();
    const dupe = db.one('SELECT name FROM items WHERE sku = ? COLLATE NOCASE AND id <> ?', [sku, id || 0]);
    if (dupe) return err(`Code ${sku} is already used by ${dupe.name}.`);
    if (barcode) {
      const d2 = db.one('SELECT name FROM items WHERE barcode = ? AND id <> ?', [barcode, id || 0]);
      if (d2) return err(`Barcode ${barcode} is already used by ${d2.name}.`);
    }
    const stock = parseStock(f.stock.value);
    if (stock === null || stock < 0) return err('Enter the stock: 0 or more.');
    const vals = [sku, barcode, name, f.category.value.trim(), f.unit.value, price, cost, roundQty(parseFloat(f.reorder.value) || 0), f.quick.checked ? 1 : 0];
    try {
      db.tx(() => {
        if (id) {
          const active = f.active.checked ? 0 : 1;
          db.run('UPDATE items SET sku = ?, barcode = ?, name = ?, category = ?, unit = ?, price = ?, cost = ?, reorder = ?, quick = ?, active = ?, updated_at = ? WHERE id = ?', [...vals, active, stamp(), id]);
          const changes = [];
          if (price !== it.price) changes.push(`price ${peso(it.price)} to ${peso(price)}`);
          if (cost !== it.cost) changes.push(`cost ${peso(it.cost)} to ${peso(cost)}`);
          if (active !== it.active) changes.push(active ? 'shown again' : 'hidden');
          const now = store.item(id).stock;
          if (stock !== roundQty(now)) {
            const reason = f.reason.value;
            store.moveStock(id, roundQty(stock - now), reason === 'Stock count' ? 'count' : 'adjust', '', reason);
            changes.push(`stock ${qty(now)} to ${qty(stock)} (${reason})`);
          }
          db.log('Item updated', `${name}${changes.length ? ': ' + changes.join(', ') : ''}`);
        } else {
          const r = db.run('INSERT INTO items(sku, barcode, name, category, unit, price, cost, reorder, quick, stock, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 1, ?, ?)', [...vals, stamp(), stamp()]);
          if (stock) store.moveStock(r.id, stock, 'opening', '', 'Starting stock');
          db.log('Item added', `${name} (${sku}) at ${peso(price)}`);
        }
      });
      status(id ? 'Item saved.' : `${name} added.`);
      dlg.close(true);
    } catch (ex) { err(ex.message); }
  });
  dlg.done.then(v => { if (v && after) after(); });
  setTimeout(() => (id ? null : f.name.focus()), 0);
}

function drawHistory(el, id) {
  const rows = db.all('SELECT m.*, u.name AS user_name FROM stock_moves m LEFT JOIN users u ON u.id = m.user_id WHERE item_id = ? ORDER BY m.id DESC LIMIT 200', [id]);
  el.innerHTML = String(rows.length ? html`<div class="panel table-wrap" style="max-height:420px"><table class="grid">
    <thead><tr><th>Date</th><th>What</th><th>Reference</th><th class="n">Change</th><th class="n">Balance</th><th>By</th></tr></thead>
    <tbody>${rows.map(r => html`<tr><td class="nowrap">${fmtStamp(r.created_at)}</td><td>${KINDS[r.kind] || r.kind}${r.note && r.kind !== 'opening' && r.note !== KINDS[r.kind] ? html`<span class="sub">${r.note}</span>` : ''}</td>
      <td class="mono muted">${r.ref}</td><td class="n ${r.qty < 0 ? 'bad' : 'ok'}">${r.qty > 0 ? '+' : ''}${qty(r.qty)}</td><td class="n strong">${qty(r.balance)}</td><td class="muted">${r.user_name || ''}</td></tr>`)}</tbody>
  </table></div>` : html`<div class="empty">No stock movements yet.</div>`);
}

function exportCsv() {
  const rows = db.all('SELECT * FROM items ORDER BY category, name');
  const out = [['sku', 'barcode', 'name', 'category', 'unit', 'price', 'cost', 'stock', 'reorder', 'quick', 'active']];
  for (const r of rows) out.push([r.sku, r.barcode, r.name, r.category, r.unit, (r.price / 100).toFixed(2), (r.cost / 100).toFixed(2), r.stock, r.reorder, r.quick, r.active]);
  downloadText('items.csv', toCsv(out));
  status(`Exported ${rows.length} items.`);
}

async function importCsv(text) {
  const rows = parseCsv(text);
  if (rows.length < 2) { status('The file has no item rows.', 'err'); return; }
  const head = rows[0].map(h => h.trim().toLowerCase());
  const col = k => head.indexOf(k);
  if (col('name') < 0 || col('price') < 0) { status('The CSV needs at least the columns name and price. Export first to see the format.', 'err'); return; }
  const get = (r, k) => (col(k) >= 0 ? (r[col(k)] || '').trim() : '');
  let added = 0, updated = 0;
  const data = rows.slice(1).filter(r => get(r, 'name'));
  if (!(await confirmBox({ title: 'Import items', message: `${data.length} rows found. Items with a matching code are updated (price, cost, category, reorder level); new codes are added. Stock is only set for new items.`, ok: 'Import' }))) return;
  db.tx(() => {
    for (const r of data) {
      const sku = (get(r, 'sku') || nextSku(get(r, 'category'))).toUpperCase();
      const ex = db.one('SELECT * FROM items WHERE sku = ? COLLATE NOCASE', [sku]);
      const price = toCents(get(r, 'price')), cost = toCents(get(r, 'cost'));
      const unit = get(r, 'unit') || 'pc';
      if (ex) {
        db.run('UPDATE items SET name = ?, barcode = ?, category = ?, unit = ?, price = ?, cost = ?, reorder = ?, updated_at = ? WHERE id = ?',
          [get(r, 'name'), get(r, 'barcode') || ex.barcode, get(r, 'category') || ex.category, unit, price, cost || ex.cost, parseFloat(get(r, 'reorder')) || ex.reorder, stamp(), ex.id]);
        updated++;
      } else {
        const res = db.run('INSERT INTO items(sku, barcode, name, category, unit, price, cost, stock, reorder, quick, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 1, ?, ?)',
          [sku, get(r, 'barcode'), get(r, 'name'), get(r, 'category'), unit, price, cost, parseFloat(get(r, 'reorder')) || 0, get(r, 'quick') === '1' ? 1 : 0, stamp(), stamp()]);
        const st = parseFloat(get(r, 'stock'));
        if (st) store.moveStock(res.id, st, 'opening', '', 'Imported');
        added++;
      }
    }
    db.log('Items imported', `${added} added, ${updated} updated`);
  });
  status(`Import done: ${added} added, ${updated} updated.`);
}
