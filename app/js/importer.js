// Import from version 1 (the separate HTML pages), whose records lived in the browser's localStorage.
// The file comes from tools/export-old-data.html: { app: 'pasan-hardware-v1', data: { pasan_inventory: [...], ... } }.
//
// Old formats:
//   pasan_inventory  [{ code, name, cat, qty, price, min, cost?, unit? }]          qty is the current stock
//   pasan_customers  [{ id, name, phone, addr }]
//   pasan_sales      [{ date, time, code, item, qty, price, customerId, customerName, pay: 'paid'|'credit', note, paidAmt?, paidAt? }]
//                    one record per line; a credit line that was paid off has pay 'paid' and paidAt
//   pasan_payments   [{ customerId, customerName, amount, at, by, note }]          log only
//   pasan_stock_in   [{ date, code, name, qty, unitCost, supplier, note }]          did not change stock in v1
//   pasan_employees  [{ id, name, position, rate }]
//   pasan_attendance { 'YYYY-MM-DD': { [employeeId]: { status, in, out } } }
//   pasan_payroll    [{ at, from, to, count, net, by, lines }]
//   pasan_log        [{ time, icon, text, by }]
//   pasan_accounts   [{ username, password, name, role }]

import * as db from './db.js';
import { hashPassword } from './store.js';
import { stamp, roundQty } from './ui.js';

const arr = v => (Array.isArray(v) ? v : []);
const num = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const cents = v => Math.round(num(v) * 100);
const str = v => (v == null ? '' : String(v)).trim();
const localStamp = iso => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? null : stamp(d); };
const validDay = d => /^\d{4}-\d{2}-\d{2}$/.test(str(d));
const validTime = t => /^\d{2}:\d{2}/.test(str(t));
// The old item list had no unit; read it from the name when the name says it, e.g. "Common Nails 3\" (kg)".
function unitFromName(name) {
  const n = str(name).toLowerCase();
  if (/\((kg|kilo)\)|per kg|per kilo/.test(n)) return 'kg';
  if (/\((m|meter|metre)\)|per meter|per metre|per m\b/.test(n)) return 'm';
  if (/\((ft|foot|feet)\)|per (foot|ft)\b/.test(n)) return 'ft';
  if (/\(bag\)|per bag/.test(n)) return 'bag';
  if (/\(sack\)|per sack/.test(n)) return 'sack';
  if (/\(roll\)|per roll/.test(n)) return 'roll';
  if (/\(box\)|per box/.test(n)) return 'box';
  if (/\(sheet\)|per sheet/.test(n)) return 'sheet';
  if (/\(cu\.? ?m\)|cubic/.test(n)) return 'cu.m';
  return 'pc';
}
const stripIcons = s => str(s).replace(/[\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu, '').replace(/\s+/g, ' ').trim();

export function readFile(text) {
  let j;
  try { j = JSON.parse(text); } catch { throw new Error('This is not a JSON file from the export page.'); }
  const data = j && j.data && typeof j.data === 'object' ? j.data : j;
  if (!data || typeof data !== 'object' || !Object.keys(data).some(k => k.startsWith('pasan_'))) {
    throw new Error('No records from the old system were found in this file.');
  }
  return data;
}

// Was this line sold on credit originally? (Paid-off credit lines keep paidAt.)
const wasCredit = s => s.pay === 'credit' || !!s.paidAt || num(s.paidAmt) > 0;
const lineCents = s => Math.round(num(s.qty) * num(s.price) * 100);
const owedCents = s => (s.pay === 'credit' ? Math.max(0, lineCents(s) - cents(s.paidAmt)) : 0);

export function summarize(data) {
  const items = arr(data.pasan_inventory), sales = arr(data.pasan_sales);
  const owing = new Map();
  for (const s of sales) {
    const o = owedCents(s);
    if (o > 0) owing.set(String(s.customerId ?? s.customerName), (owing.get(String(s.customerId ?? s.customerName)) || 0) + o);
  }
  return {
    items: items.length,
    stockUnits: items.reduce((a, it) => a + num(it.qty), 0),
    customers: arr(data.pasan_customers).length,
    salesLines: sales.length,
    creditLines: sales.filter(wasCredit).length,
    owingCustomers: owing.size,
    owed: [...owing.values()].reduce((a, v) => a + v, 0),
    stockIn: arr(data.pasan_stock_in).length,
    employees: arr(data.pasan_employees).length,
    attendanceDays: data.pasan_attendance && typeof data.pasan_attendance === 'object' ? Object.keys(data.pasan_attendance).length : 0,
    payroll: arr(data.pasan_payroll).length,
    log: arr(data.pasan_log).length,
    accounts: arr(data.pasan_accounts).length
  };
}

// Items in the new database that look like the untouched prepared list (no stock, never sold or received).
// Items still exactly as the prepared list left them: no stock, never sold, received or counted.
const UNUSED_SQL = `SELECT id FROM items
  WHERE stock = 0
    AND id NOT IN (SELECT item_id FROM sale_lines WHERE item_id IS NOT NULL)
    AND id NOT IN (SELECT item_id FROM delivery_lines)
    AND id NOT IN (SELECT item_id FROM stock_moves)`;
export function unusedPreparedItems() {
  return db.all(UNUSED_SQL).length;
}

export async function importOld(data, { removeUnused = false, actorId = null } = {}) {
  const inv = arr(data.pasan_inventory), custs = arr(data.pasan_customers), sales = arr(data.pasan_sales);
  const stockIn = arr(data.pasan_stock_in), emps = arr(data.pasan_employees), payroll = arr(data.pasan_payroll);
  const att = data.pasan_attendance && typeof data.pasan_attendance === 'object' ? data.pasan_attendance : {};
  const payLog = arr(data.pasan_payments), log = arr(data.pasan_log), accounts = arr(data.pasan_accounts);

  // Old accounts keep their old password (hashing is asynchronous, so it happens before the transaction).
  const newUsers = [];
  for (const a of accounts) {
    const username = str(a.username).toLowerCase();
    const password = String(a.password ?? '');
    if (!username || !password || db.one('SELECT id FROM users WHERE username = ?', [username])) continue;
    newUsers.push({ username, name: str(a.name) || username, role: /admin/i.test(str(a.role)) ? 'admin' : 'cashier', hash: await hashPassword(password) });
  }

  const now = stamp();
  const res = { items: 0, itemsUpdated: 0, itemsFromHistory: 0, removedPrepared: 0, stockUnits: 0, customers: 0, sales: 0, saleLines: 0,
    charges: 0, payments: 0, owed: 0, chargedTotal: 0, paidTotal: 0, deliveries: 0, employees: 0, attendance: 0, payroll: 0, log: 0, users: [] };

  db.tx(() => {
    if (removeUnused) {
      const ids = db.all(UNUSED_SQL).map(r => r.id);
      for (const id of ids) { db.run('DELETE FROM stock_moves WHERE item_id = ?', [id]); db.run('DELETE FROM items WHERE id = ?', [id]); }
      res.removedPrepared = ids.length;
    }

    // ---- items ----
    const lastCost = new Map(), received = new Map(), sold = new Map(), lastPrice = new Map(), names = new Map();
    for (const r of [...stockIn].reverse()) { // oldest first, so the newest cost wins
      const code = str(r.code).toUpperCase(); if (!code) continue;
      if (num(r.unitCost) > 0) lastCost.set(code, cents(r.unitCost));
      received.set(code, (received.get(code) || 0) + num(r.qty));
      if (!names.has(code)) names.set(code, str(r.name));
    }
    for (const s of [...sales].reverse()) {
      const code = str(s.code).toUpperCase(); if (!code) continue;
      sold.set(code, (sold.get(code) || 0) + num(s.qty));
      lastPrice.set(code, cents(s.price));
      if (!names.has(code)) names.set(code, str(s.item));
    }
    const itemId = new Map();
    const upsertItem = (code, it, stock, active, note) => {
      const ex = db.one('SELECT * FROM items WHERE sku = ? COLLATE NOCASE', [code]);
      const price = it.price != null && it.price !== '' ? cents(it.price) : (lastPrice.get(code) || 0);
      const cost = it.cost != null && it.cost !== '' ? cents(it.cost) : (lastCost.get(code) || 0);
      const vals = {
        name: str(it.name) || names.get(code) || code,
        category: str(it.cat ?? it.category),
        unit: str(it.unit) || unitFromName(it.name || names.get(code)),
        barcode: str(it.barcode),
        reorder: roundQty(num(it.min ?? it.reorder)),
        price, cost
      };
      stock = roundQty(stock);
      let id;
      if (ex) {
        id = ex.id;
        db.run('UPDATE items SET name = ?, category = ?, unit = ?, barcode = ?, reorder = ?, price = ?, cost = ?, active = ?, updated_at = ? WHERE id = ?',
          [vals.name, vals.category || ex.category, vals.unit, vals.barcode || ex.barcode, vals.reorder, vals.price, vals.cost || ex.cost, active, now, id]);
        const delta = roundQty(stock - ex.stock);
        if (delta) {
          db.run('UPDATE items SET stock = ? WHERE id = ?', [stock, id]);
          db.run("INSERT INTO stock_moves(item_id, created_at, qty, balance, kind, ref, note, user_id) VALUES (?, ?, ?, ?, 'count', '', ?, ?)", [id, now, delta, stock, note, actorId]);
        }
        res.itemsUpdated++;
      } else {
        id = db.run(`INSERT INTO items(sku, barcode, name, category, unit, price, cost, stock, reorder, quick, active, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`, [code, vals.barcode, vals.name, vals.category, vals.unit, vals.price, vals.cost, stock, vals.reorder, active, now, now]).id;
        db.run("INSERT INTO stock_moves(item_id, created_at, qty, balance, kind, ref, note, user_id) VALUES (?, ?, ?, ?, 'opening', '', ?, ?)", [id, now, stock, stock, note, actorId]);
        res.items++;
      }
      itemId.set(code, id);
      res.stockUnits += stock;
    };
    let gen = 1;
    for (const it of inv) {
      let code = str(it.code).toUpperCase();
      if (!code) { while (db.one('SELECT id FROM items WHERE sku = ?', ['OLD-' + String(gen).padStart(3, '0')])) gen++; code = 'OLD-' + String(gen++).padStart(3, '0'); }
      if (itemId.has(code)) continue; // duplicate code in the old list
      upsertItem(code, it, num(it.qty), 1, 'Stock from the old system');
    }
    // Items that appear only in purchases or sales. If the old item list was empty (its Inventory page was broken),
    // stock is what was received minus what was sold; otherwise the item had been removed, so it comes in hidden.
    const codes = new Set([...received.keys(), ...sold.keys()]);
    for (const code of codes) {
      if (itemId.has(code)) continue;
      if (inv.length) upsertItem(code, {}, 0, 0, 'Removed in the old system');
      else upsertItem(code, {}, Math.max(0, (received.get(code) || 0) - (sold.get(code) || 0)), 1, 'Received minus sold in the old system');
      res.itemsFromHistory++;
    }

    // ---- customers ----
    const custId = new Map();
    const findOrAddCustomer = (name, phone = '', addr = '') => {
      const ex = db.one('SELECT * FROM customers WHERE lower(name) = lower(?) AND active = 1', [name]);
      if (ex) {
        if ((phone && !ex.phone) || (addr && !ex.address)) db.run('UPDATE customers SET phone = ?, address = ? WHERE id = ?', [ex.phone || phone, ex.address || addr, ex.id]);
        return ex.id;
      }
      res.customers++;
      return db.run('INSERT INTO customers(name, phone, address, created_at) VALUES (?, ?, ?, ?)', [name, phone, addr, now]).id;
    };
    for (const c of custs) {
      const name = str(c.name); if (!name) continue;
      custId.set(String(c.id), findOrAddCustomer(name, str(c.phone), str(c.addr ?? c.address)));
    }
    const customerFor = s => {
      if (s.customerId != null && custId.has(String(s.customerId))) return custId.get(String(s.customerId));
      const name = str(s.customerName);
      if (!name || /^walk-?in/i.test(name)) return null;
      const id = findOrAddCustomer(name);
      if (s.customerId != null) custId.set(String(s.customerId), id);
      return id;
    };

    // ---- sales: lines saved together share date, time, customer and note ----
    const groups = new Map();
    for (const s of sales) {
      const day = validDay(s.date) ? str(s.date) : (s.paidAt ? (localStamp(s.paidAt) || now).slice(0, 10) : now.slice(0, 10));
      const time = validTime(s.time) ? str(s.time).slice(0, 5) : '00:00';
      const key = [day, time, s.customerId ?? '', str(s.customerName), str(s.note), wasCredit(s) ? 'C' : 'P'].join('|');
      if (!groups.has(key)) groups.set(key, { at: `${day} ${time}:00`, credit: wasCredit(s), note: str(s.note), lines: [], first: s });
      groups.get(key).lines.push(s);
    }
    const lastPayDay = new Map(); // latest logged payment per customer, for partial payments that have no date
    for (const p of payLog) {
      const t = localStamp(p.at); if (!t) continue;
      const k = String(p.customerId ?? p.customerName);
      if (!lastPayDay.has(k) || lastPayDay.get(k) < t) lastPayDay.set(k, t);
    }
    const pays = new Map(); // customer|day -> { customer, at, amount }
    const owner = db.value("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1");
    for (const g of [...groups.values()].sort((a, b) => a.at.localeCompare(b.at))) {
      const cust = customerFor(g.first);
      const credit = g.credit && cust != null;
      const custName = cust ? db.value('SELECT name FROM customers WHERE id = ?', [cust]) : 'Walk-in';
      const total = g.lines.reduce((a, s) => a + lineCents(s), 0);
      const receipt = db.nextNo('next_receipt', 'S-');
      const saleId = db.run(`INSERT INTO sales(receipt_no, created_at, user_id, shift_id, customer_id, customer_name, subtotal, discount, total, method, tendered, change_due, reference, note)
        VALUES (?, ?, ?, NULL, ?, ?, ?, 0, ?, ?, ?, 0, '', ?)`,
        [receipt, g.at, actorId || owner, cust, custName, total, total, credit ? 'charge' : 'cash', total, g.note || '']).id;
      for (const s of g.lines) {
        const code = str(s.code).toUpperCase();
        const iid = itemId.get(code) || null;
        const it = iid ? db.one('SELECT unit, cost FROM items WHERE id = ?', [iid]) : null;
        db.run('INSERT INTO sale_lines(sale_id, item_id, sku, name, unit, qty, price, cost, total) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [saleId, iid, code, str(s.item) || names.get(code) || code, it ? it.unit : 'pc', roundQty(num(s.qty)), cents(s.price), it ? it.cost : 0, lineCents(s)]);
        res.saleLines++;
        if (credit) {
          const paid = s.pay === 'credit' ? Math.min(lineCents(s), cents(s.paidAmt)) : lineCents(s);
          if (paid > 0) {
            const at = (s.paidAt && localStamp(s.paidAt)) || lastPayDay.get(String(s.customerId ?? s.customerName)) || g.at;
            const k = cust + '|' + at.slice(0, 10);
            const p = pays.get(k) || { cust, at, amount: 0 };
            p.amount += paid;
            if (at > p.at) p.at = at;
            pays.set(k, p);
          }
        }
      }
      res.sales++;
      if (credit) { res.charges++; res.chargedTotal += total; }
    }
    for (const p of [...pays.values()].sort((a, b) => a.at.localeCompare(b.at))) {
      db.run("INSERT INTO payments(receipt_no, customer_id, created_at, amount, method, reference, note, user_id, shift_id) VALUES (?, ?, ?, ?, 'cash', '', 'From the old system', ?, NULL)",
        [db.nextNo('next_payment', 'P-'), p.cust, p.at, p.amount, actorId || owner]);
      res.payments++;
      res.paidTotal += p.amount;
    }

    // ---- purchases (history only: v1 did not add them to stock, and the item counts above are current) ----
    const dGroups = new Map();
    for (const r of stockIn) {
      const day = validDay(r.date) ? str(r.date) : now.slice(0, 10);
      const k = day + '|' + str(r.supplier);
      if (!dGroups.has(k)) dGroups.set(k, { day, supplier: str(r.supplier), lines: [], notes: [] });
      dGroups.get(k).lines.push(r);
      if (str(r.note)) dGroups.get(k).notes.push(str(r.note));
    }
    for (const g of [...dGroups.values()].sort((a, b) => a.day.localeCompare(b.day))) {
      const total = g.lines.reduce((a, r) => a + Math.round(num(r.qty) * num(r.unitCost) * 100), 0);
      const did = db.run("INSERT INTO deliveries(ref_no, supplier, received_on, created_at, user_id, total, note, status) VALUES ('', ?, ?, ?, ?, ?, ?, 'posted')",
        [g.supplier, g.day, g.day + ' 08:00:00', actorId || owner, total, ['From the old system', ...g.notes].join('. ')]).id;
      for (const r of g.lines) {
        const code = str(r.code).toUpperCase();
        const iid = itemId.get(code) || db.value('SELECT id FROM items WHERE sku = ? COLLATE NOCASE', [code]);
        if (!iid) continue;
        const it = db.one('SELECT name, unit FROM items WHERE id = ?', [iid]);
        db.run('INSERT INTO delivery_lines(delivery_id, item_id, name, unit, qty, cost, total) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [did, iid, str(r.name) || it.name, it.unit, roundQty(num(r.qty)), cents(r.unitCost), Math.round(num(r.qty) * num(r.unitCost) * 100)]);
      }
      res.deliveries++;
    }

    // ---- staff ----
    const empId = new Map();
    for (const e of emps) {
      const name = str(e.name); if (!name) continue;
      const ex = db.one('SELECT id FROM employees WHERE lower(name) = lower(?)', [name]);
      const id = ex ? ex.id : db.run('INSERT INTO employees(name, position, daily_rate, active, created_at) VALUES (?, ?, ?, 1, ?)', [name, str(e.position), cents(e.rate), now]).id;
      if (!ex) res.employees++;
      empId.set(String(e.id), id);
    }
    for (const [day, recs] of Object.entries(att)) {
      if (!validDay(day) || !recs || typeof recs !== 'object') continue;
      for (const [eid, r] of Object.entries(recs)) {
        const id = empId.get(String(eid));
        if (!id || !r) continue;
        db.run('INSERT OR REPLACE INTO attendance(employee_id, day, status, time_in, time_out) VALUES (?, ?, ?, ?, ?)', [id, day, str(r.status), str(r.in), str(r.out)]);
        res.attendance++;
      }
    }
    for (const p of payroll) {
      if (!validDay(p.from) || !validDay(p.to)) continue;
      db.run('INSERT INTO payroll_runs(period_from, period_to, created_at, user_id, employees, gross, deductions, net, data) VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?)',
        [p.from, p.to, localStamp(p.at) || now, actorId || owner, num(p.count) | 0, cents(p.net), JSON.stringify({ imported: true, by: str(p.by), lines: arr(p.lines) })]);
      res.payroll++;
    }

    // ---- users ----
    for (const u of newUsers) {
      db.run('INSERT INTO users(username, name, role, pass_hash, active, created_at) VALUES (?, ?, ?, ?, 1, ?)', [u.username, u.name, u.role, u.hash, now]);
      res.users.push(u);
    }

    // ---- activity log ----
    for (const l of [...log].reverse()) {
      const t = localStamp(l.time); if (!t) continue;
      db.run("INSERT INTO activity(created_at, user_id, user_name, action, detail) VALUES (?, NULL, ?, 'Old system', ?)", [t, str(l.by) || 'System', stripIcons(l.text)]);
      res.log++;
    }

    // Check: what customers owe now must equal what the old Credit page showed.
    res.owed = sales.reduce((a, s) => a + owedCents(s), 0);
    res.owedCheck = res.chargedTotal - res.paidTotal;
    db.log('Imported from old system', `${res.items + res.itemsUpdated} items, ${res.customers} customers, ${res.sales} sales, ${res.payments} payments, ${res.deliveries} purchases, ${res.employees} employees`);
  });
  return res;
}
