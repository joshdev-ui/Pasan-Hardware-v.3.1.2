// Business rules: users, stock, shifts, sales, voids, customer accounts.
// Screens call these; nothing here touches the DOM.

import * as db from './db.js';
import { stamp, isoDay, roundQty, lineTotal, peso, qty as fq, daysBetween } from './ui.js';

// ---------- users and passwords ----------
// Passwords are stored as PBKDF2-SHA256 hashes: "pbkdf2$<iterations>$<salt hex>$<hash hex>".
const ITERATIONS = 150000;
export const PASSWORD_MIN = 6;
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const unhex = h => new Uint8Array((h.match(/../g) || []).map(x => parseInt(x, 16)));

async function derive(password, saltHex, iterations) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unhex(saltHex), iterations }, key, 256);
  return hex(bits);
}
export async function hashPassword(password) {
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  return `pbkdf2$${ITERATIONS}$${salt}$${await derive(password, salt, ITERATIONS)}`;
}
export async function verifyPassword(password, stored) {
  const [alg, it, salt, hash] = String(stored || '').split('$');
  if (alg !== 'pbkdf2' || !hash) return false;
  const got = await derive(password, salt, parseInt(it, 10) || ITERATIONS);
  let diff = got.length ^ hash.length;
  for (let i = 0; i < Math.min(got.length, hash.length); i++) diff |= got.charCodeAt(i) ^ hash.charCodeAt(i);
  return diff === 0;
}
export function passwordProblem(pw) {
  if (pw.length < PASSWORD_MIN) return `Use at least ${PASSWORD_MIN} characters.`;
  if (/^\s|\s$/.test(pw)) return 'The password cannot start or end with a space.';
  return '';
}

export function users({ activeOnly = true } = {}) {
  return db.all(`SELECT id, username, name, role, active, created_at FROM users ${activeOnly ? 'WHERE active = 1' : ''} ORDER BY role = 'admin' DESC, name`);
}
export async function createUser({ username, name, role, password }) {
  const h = await hashPassword(password);
  return db.tx(() => {
    const r = db.run('INSERT INTO users(username, name, role, pass_hash, active, created_at) VALUES (?, ?, ?, ?, 1, ?)',
      [username.trim().toLowerCase(), name.trim(), role, h, stamp()]);
    db.log('User added', `${name} (${role === 'admin' ? 'Admin' : 'Cashier'})`);
    return r.id;
  });
}
export async function setPassword(userId, password) {
  const h = await hashPassword(password);
  db.tx(() => {
    db.run('UPDATE users SET pass_hash = ? WHERE id = ?', [h, userId]);
    const u = db.one('SELECT name FROM users WHERE id = ?', [userId]);
    db.log('Password changed', u ? u.name : '');
  });
}

// Five wrong passwords in a row lock that username for 30 seconds.
const failures = new Map();
export async function checkLogin(username, password) {
  const key = String(username || '').trim().toLowerCase();
  const f = failures.get(key);
  if (f && f.until > Date.now()) return { error: `Too many wrong tries. Wait ${Math.ceil((f.until - Date.now()) / 1000)} seconds.` };
  const u = db.one('SELECT * FROM users WHERE username = ? AND active = 1', [key]);
  // Unknown usernames take as long as known ones, so the timing does not tell which exist.
  const ok = u ? await verifyPassword(password, u.pass_hash) : (await verifyPassword(password, `pbkdf2$${ITERATIONS}$00$00`), false);
  if (!ok) {
    const n = (f && !(f.n >= 5 && f.until <= Date.now()) ? f.n : 0) + 1;
    failures.set(key, { n, until: n >= 5 ? Date.now() + 30000 : 0 });
    return { error: n >= 5 ? 'Too many wrong tries. Wait 30 seconds.' : 'Wrong username or password.' };
  }
  failures.delete(key);
  return { user: { id: u.id, username: u.username, name: u.name, role: u.role } };
}
// An admin's username and password, used to approve voids and charges over the credit limit.
export async function adminApprove(username, password) {
  const r = await checkLogin(username, password);
  if (r.error) return r;
  if (r.user.role !== 'admin') return { error: 'That account is not an admin.' };
  return { user: r.user };
}

// ---------- session ----------
let current = null;
export const me = () => current;
export const isAdmin = () => !!current && current.role === 'admin';
export function signIn(u) {
  current = u;
  db.setActor(u);
  db.tx(() => db.log('Signed in', u.role === 'admin' ? 'Administrator' : 'Cashier'));
}
export function signOut() {
  if (current) db.tx(() => db.log('Signed out', ''));
  current = null;
  db.setActor(null);
}

// ---------- items ----------
export function findByCode(code) {
  const c = String(code || '').trim();
  if (!c) return null;
  return db.one('SELECT * FROM items WHERE active = 1 AND (barcode = ? OR sku = ? COLLATE NOCASE) LIMIT 1', [c, c]);
}
export function searchItems(q, { limit = 60, includeInactive = false } = {}) {
  const words = String(q || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  const where = [], params = [];
  if (!includeInactive) where.push('active = 1');
  for (const w of words) {
    where.push("(lower(name) LIKE ? OR lower(sku) LIKE ? OR barcode = ? OR lower(category) LIKE ?)");
    params.push(`%${w}%`, `%${w}%`, w, `%${w}%`);
  }
  // Ranking: name starts with the first word, then name contains it (not just the category),
  // then register favourites, then the most sold.
  const first = words[0] || '';
  return db.all(`SELECT * FROM items ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY (CASE WHEN lower(name) LIKE ? THEN 2 WHEN lower(name) LIKE ? THEN 1 ELSE 0 END) DESC, quick DESC,
      (SELECT COUNT(*) FROM sale_lines sl WHERE sl.item_id = items.id) DESC, name
    LIMIT ${limit | 0}`, [...params, first + '%', '%' + first + '%']);
}
export function categories() {
  return db.all("SELECT category, COUNT(*) AS n FROM items WHERE active = 1 AND category <> '' GROUP BY category ORDER BY category").map(r => r.category);
}
export function item(id) { return db.one('SELECT * FROM items WHERE id = ?', [id]); }

// Changes stock and keeps a history line. Must be called inside db.tx().
export function moveStock(itemId, delta, kind, ref = '', note = '') {
  const it = db.one('SELECT stock FROM items WHERE id = ?', [itemId]);
  if (!it) throw new Error('Item not found');
  const bal = roundQty(it.stock + delta);
  db.run('UPDATE items SET stock = ?, updated_at = ? WHERE id = ?', [bal, stamp(), itemId]);
  db.run('INSERT INTO stock_moves(item_id, created_at, qty, balance, kind, ref, note, user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [itemId, stamp(), roundQty(delta), bal, kind, ref, note, current ? current.id : null]);
  return bal;
}

export function stockStatus(it) {
  if (it.stock <= 0) return { key: 'out', label: 'Out of stock', cls: 'bad' };
  if (it.reorder > 0 && it.stock <= it.reorder) return { key: 'low', label: 'Low', cls: 'warn' };
  return { key: 'ok', label: 'In stock', cls: 'ok' };
}

// ---------- shifts ----------
export function openShift() {
  return db.one('SELECT s.*, u.name AS user_name FROM shifts s LEFT JOIN users u ON u.id = s.user_id WHERE s.closed_at IS NULL ORDER BY s.id DESC LIMIT 1');
}
// A shift starts by itself with the first sale, payment or cash movement after the last close.
// No starting cash is asked. Must be called inside db.tx().
function ensureShift() {
  const sh = openShift();
  if (sh) return sh;
  const r = db.run('INSERT INTO shifts(user_id, opened_at, opening_cash) VALUES (?, ?, 0)', [current.id, stamp()]);
  db.log('Shift started', `Shift ${r.id}`);
  return openShift();
}
export function cashMove(amount, reason) {
  db.tx(() => {
    const sh = ensureShift();
    db.run('INSERT INTO cash_moves(shift_id, created_at, amount, reason, user_id) VALUES (?, ?, ?, ?, ?)', [sh.id, stamp(), amount, reason, current.id]);
    db.log(amount >= 0 ? 'Cash in' : 'Cash out', `${peso(Math.abs(amount))} — ${reason}`);
  });
}
export function shiftSummary(shiftId) {
  const s = db.one('SELECT s.*, u.name AS user_name FROM shifts s LEFT JOIN users u ON u.id = s.user_id WHERE s.id = ?', [shiftId]);
  if (!s) return null;
  const byMethod = {};
  for (const r of db.all("SELECT method, COUNT(*) AS n, SUM(total) AS t FROM sales WHERE shift_id = ? AND status = 'completed' GROUP BY method", [shiftId])) byMethod[r.method] = { n: r.n, t: r.t };
  const voids = db.one("SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS t FROM sales WHERE shift_id = ? AND status = 'void'", [shiftId]);
  const pay = db.one("SELECT COUNT(*) AS n, COALESCE(SUM(amount), 0) AS t FROM payments WHERE shift_id = ? AND method = 'cash'", [shiftId]);
  const payOther = db.one("SELECT COUNT(*) AS n, COALESCE(SUM(amount), 0) AS t FROM payments WHERE shift_id = ? AND method <> 'cash'", [shiftId]);
  const cin = db.value('SELECT COALESCE(SUM(amount), 0) FROM cash_moves WHERE shift_id = ? AND amount > 0', [shiftId]);
  const cout = db.value('SELECT COALESCE(SUM(amount), 0) FROM cash_moves WHERE shift_id = ? AND amount < 0', [shiftId]);
  const cashSales = byMethod.cash ? byMethod.cash.t : 0;
  const expected = s.opening_cash + cashSales + pay.t + cin + cout;
  const salesTotal = Object.values(byMethod).reduce((a, m) => a + m.t, 0);
  const salesCount = Object.values(byMethod).reduce((a, m) => a + m.n, 0);
  return { shift: s, byMethod, voids, cashPayments: pay, otherPayments: payOther, cashIn: cin, cashOut: cout, cashSales, expected, salesTotal, salesCount };
}
export function closeShift(shiftId, counted, note) {
  return db.tx(() => {
    const sum = shiftSummary(shiftId);
    db.run('UPDATE shifts SET closed_at = ?, closed_by = ?, expected_cash = ?, counted_cash = ?, note = ? WHERE id = ?',
      [stamp(), current.id, sum.expected, counted, note || '', shiftId]);
    const diff = counted - sum.expected;
    db.log('Shift closed', `Shift ${shiftId}, expected ${peso(sum.expected)}, counted ${peso(counted)}${diff ? (diff > 0 ? ', over ' : ', short ') + peso(Math.abs(diff)) : ''}`);
    return shiftSummary(shiftId);
  });
}

// ---------- sales ----------
export const METHODS = { cash: 'Cash', gcash: 'GCash', bank: 'Bank transfer', charge: 'Charge' };

// lines: [{ item_id, sku, name, unit, qty, price, cost }]
export function completeSale({ lines, customer, discount = 0, method, tendered = 0, reference = '', note = '' }) {
  if (!lines.length) throw new Error('There are no items on this sale.');
  if (method === 'charge' && !customer) throw new Error('Choose a customer before charging to an account.');
  const allowNeg = db.setting('allow_negative_stock') === '1';
  return db.tx(() => {
    const shift = ensureShift();
    const need = {};
    for (const l of lines) need[l.item_id] = roundQty((need[l.item_id] || 0) + l.qty);
    if (!allowNeg) {
      for (const [id, q] of Object.entries(need)) {
        const it = db.one('SELECT name, stock, unit FROM items WHERE id = ?', [id]);
        if (!it) throw new Error('An item on this sale no longer exists.');
        if (q > it.stock + 1e-9) throw new Error(it.stock <= 0 ? `${it.name} is out of stock.` : `Only ${fq(it.stock)} ${it.unit} of ${it.name} in stock.`);
      }
    }
    const subtotal = lines.reduce((a, l) => a + lineTotal(l.qty, l.price), 0);
    const disc = Math.max(0, Math.min(discount, subtotal));
    const total = subtotal - disc;
    const paid = method === 'cash' ? tendered : total;
    if (method === 'cash' && paid < total) throw new Error('Cash received is less than the total.');
    const receipt = db.nextNo('next_receipt', 'S-');
    const r = db.run(`INSERT INTO sales(receipt_no, created_at, user_id, shift_id, customer_id, customer_name, subtotal, discount, total,
      method, tendered, change_due, reference, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [receipt, stamp(), current.id, shift ? shift.id : null, customer ? customer.id : null, customer ? customer.name : 'Walk-in',
        subtotal, disc, total, method, paid, method === 'cash' ? paid - total : 0, reference, note]);
    for (const l of lines) {
      db.run('INSERT INTO sale_lines(sale_id, item_id, sku, name, unit, qty, price, cost, total) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [r.id, l.item_id, l.sku || '', l.name, l.unit, roundQty(l.qty), l.price, l.cost || 0, lineTotal(l.qty, l.price)]);
      moveStock(l.item_id, -l.qty, 'sale', receipt);
    }
    db.log('Sale', `${receipt} ${peso(total)} ${METHODS[method]}${customer ? ' — ' + customer.name : ''}`);
    return sale(r.id);
  });
}

export function sale(id) {
  const s = db.one('SELECT s.*, u.name AS cashier FROM sales s LEFT JOIN users u ON u.id = s.user_id WHERE s.id = ?', [id]);
  if (!s) return null;
  s.lines = db.all('SELECT * FROM sale_lines WHERE sale_id = ? ORDER BY id', [id]);
  return s;
}

export function voidSale(id, reason, approver) {
  return db.tx(() => {
    const s = sale(id);
    if (!s || s.status !== 'completed') throw new Error('This sale cannot be voided.');
    db.run("UPDATE sales SET status = 'void', void_reason = ?, voided_at = ?, voided_by = ? WHERE id = ?", [reason, stamp(), approver.id, id]);
    for (const l of s.lines) if (l.item_id) moveStock(l.item_id, l.qty, 'void', s.receipt_no, reason);
    // Cash handed back for a sale from an earlier shift is recorded as a cash-out in the open shift.
    const sh = openShift();
    if (s.method === 'cash' && sh && sh.id !== s.shift_id) {
      db.run('INSERT INTO cash_moves(shift_id, created_at, amount, reason, user_id) VALUES (?, ?, ?, ?, ?)', [sh.id, stamp(), -s.total, `Refund ${s.receipt_no}`, current.id]);
    }
    db.log('Sale voided', `${s.receipt_no} ${peso(s.total)} — ${reason} (approved by ${approver.name})`);
    return sale(id);
  });
}

// ---------- held sales ----------
export function holdSale(label, data) {
  db.tx(() => { db.run('INSERT INTO held_sales(created_at, user_id, label, data) VALUES (?, ?, ?, ?)', [stamp(), current.id, label, JSON.stringify(data)]); });
}
export function heldSales() { return db.all('SELECT h.*, u.name AS user_name FROM held_sales h LEFT JOIN users u ON u.id = h.user_id ORDER BY h.id DESC'); }
export function takeHeld(id) {
  return db.tx(() => {
    const h = db.one('SELECT * FROM held_sales WHERE id = ?', [id]);
    db.run('DELETE FROM held_sales WHERE id = ?', [id]);
    return h ? JSON.parse(h.data) : null;
  });
}

// ---------- customers ----------
export function customer(id) { return db.one('SELECT * FROM customers WHERE id = ?', [id]); }
export function balance(customerId) {
  const ch = db.value("SELECT COALESCE(SUM(total), 0) FROM sales WHERE customer_id = ? AND method = 'charge' AND status = 'completed'", [customerId]);
  const pd = db.value('SELECT COALESCE(SUM(amount), 0) FROM payments WHERE customer_id = ?', [customerId]);
  return ch - pd;
}
export function balances() {
  const m = new Map();
  for (const r of db.all("SELECT customer_id AS id, SUM(total) AS t FROM sales WHERE method = 'charge' AND status = 'completed' AND customer_id IS NOT NULL GROUP BY customer_id")) m.set(r.id, r.t);
  for (const r of db.all('SELECT customer_id AS id, SUM(amount) AS t FROM payments GROUP BY customer_id')) m.set(r.id, (m.get(r.id) || 0) - r.t);
  return m;
}
// Account ledger with running balance (oldest first).
export function ledger(customerId) {
  const rows = [
    ...db.all("SELECT created_at, receipt_no AS ref, 'charge' AS kind, total AS amount, id AS sale_id, NULL AS note FROM sales WHERE customer_id = ? AND method = 'charge' AND status = 'completed'", [customerId]),
    ...db.all("SELECT created_at, receipt_no AS ref, 'payment' AS kind, amount, NULL AS sale_id, method, reference FROM payments WHERE customer_id = ?", [customerId])
      .map(r => ({ ...r, note: [METHODS[r.method] || r.method, r.reference].filter(Boolean).join(' ') }))
  ].sort((a, b) => a.created_at.localeCompare(b.created_at) || (a.kind === 'charge' ? -1 : 1));
  let bal = 0;
  for (const r of rows) { bal += r.kind === 'charge' ? r.amount : -r.amount; r.balance = bal; }
  return rows;
}
// Age of the oldest charge that is still unpaid (payments cover the oldest charges first).
export function oldestUnpaid(customerId) {
  const charges = db.all("SELECT created_at, total FROM sales WHERE customer_id = ? AND method = 'charge' AND status = 'completed' ORDER BY created_at", [customerId]);
  let paid = db.value('SELECT COALESCE(SUM(amount), 0) FROM payments WHERE customer_id = ?', [customerId]);
  for (const c of charges) {
    if (paid >= c.total) { paid -= c.total; continue; }
    return { since: c.created_at.slice(0, 10), days: daysBetween(c.created_at.slice(0, 10), isoDay()) };
  }
  return null;
}
export function recordPayment({ customerId, amount, method = 'cash', reference = '', note = '' }) {
  if (!(amount > 0)) throw new Error('Enter an amount greater than zero.');
  const bal = balance(customerId);
  if (amount > bal) throw new Error(`That is more than the balance of ${peso(bal)}.`);
  return db.tx(() => {
    const sh = ensureShift();
    const no = db.nextNo('next_payment', 'P-');
    const r = db.run('INSERT INTO payments(receipt_no, customer_id, created_at, amount, method, reference, note, user_id, shift_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [no, customerId, stamp(), amount, method, reference, note, current.id, sh ? sh.id : null]);
    const c = customer(customerId);
    db.log('Payment received', `${no} ${peso(amount)} from ${c.name} (${METHODS[method] || method})`);
    return db.one('SELECT * FROM payments WHERE id = ?', [r.id]);
  });
}
