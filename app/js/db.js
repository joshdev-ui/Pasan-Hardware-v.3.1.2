// SQLite database (sql.js) with persistence.
// Desktop app: the file %APPDATA%\Pasan Hardware POS\pasan.db, written by the main process.
// Browser preview: the same database bytes kept in IndexedDB.

import { stamp } from './ui.js';

let SQL = null;
let db = null;
let saving = Promise.resolve();
let dirty = false;
let lastSaved = null;
const listeners = new Set();

export const isDesktop = () => !!(window.pos && window.pos.desktop);
export const savedAt = () => lastSaved;
export const onSaved = fn => listeners.add(fn);

const SCHEMA_VERSION = 2;
const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'cashier', pass_hash TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY, sku TEXT UNIQUE COLLATE NOCASE, barcode TEXT NOT NULL DEFAULT '', name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '', unit TEXT NOT NULL DEFAULT 'pc', price INTEGER NOT NULL DEFAULT 0,
  cost INTEGER NOT NULL DEFAULT 0, stock REAL NOT NULL DEFAULT 0, reorder REAL NOT NULL DEFAULT 0,
  quick INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS items_barcode ON items(barcode);
CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '', address TEXT NOT NULL DEFAULT '',
  credit_limit INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '', active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS shifts (
  id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, opened_at TEXT NOT NULL, opening_cash INTEGER NOT NULL DEFAULT 0,
  closed_at TEXT, closed_by INTEGER, expected_cash INTEGER, counted_cash INTEGER, note TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS sales (
  id INTEGER PRIMARY KEY, receipt_no TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, user_id INTEGER NOT NULL,
  shift_id INTEGER, customer_id INTEGER, customer_name TEXT NOT NULL DEFAULT 'Walk-in',
  subtotal INTEGER NOT NULL, discount INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL, method TEXT NOT NULL,
  tendered INTEGER NOT NULL DEFAULT 0, change_due INTEGER NOT NULL DEFAULT 0, reference TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'completed', void_reason TEXT, voided_at TEXT, voided_by INTEGER);
CREATE INDEX IF NOT EXISTS sales_created ON sales(created_at);
CREATE INDEX IF NOT EXISTS sales_customer ON sales(customer_id);
CREATE INDEX IF NOT EXISTS sales_shift ON sales(shift_id);
CREATE TABLE IF NOT EXISTS sale_lines (
  id INTEGER PRIMARY KEY, sale_id INTEGER NOT NULL, item_id INTEGER, sku TEXT NOT NULL DEFAULT '', name TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT 'pc', qty REAL NOT NULL, price INTEGER NOT NULL, cost INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS sale_lines_sale ON sale_lines(sale_id);
CREATE INDEX IF NOT EXISTS sale_lines_item ON sale_lines(item_id);
CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY, receipt_no TEXT NOT NULL DEFAULT '', customer_id INTEGER NOT NULL, created_at TEXT NOT NULL,
  amount INTEGER NOT NULL, method TEXT NOT NULL DEFAULT 'cash', reference TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '', user_id INTEGER, shift_id INTEGER);
CREATE INDEX IF NOT EXISTS payments_customer ON payments(customer_id);
CREATE TABLE IF NOT EXISTS deliveries (
  id INTEGER PRIMARY KEY, ref_no TEXT NOT NULL DEFAULT '', supplier TEXT NOT NULL DEFAULT '', received_on TEXT NOT NULL,
  created_at TEXT NOT NULL, user_id INTEGER, total INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'posted', cancelled_at TEXT, cancelled_by INTEGER);
CREATE TABLE IF NOT EXISTS delivery_lines (
  id INTEGER PRIMARY KEY, delivery_id INTEGER NOT NULL, item_id INTEGER NOT NULL, name TEXT NOT NULL,
  unit TEXT NOT NULL, qty REAL NOT NULL, cost INTEGER NOT NULL, total INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS stock_moves (
  id INTEGER PRIMARY KEY, item_id INTEGER NOT NULL, created_at TEXT NOT NULL, qty REAL NOT NULL, balance REAL NOT NULL,
  kind TEXT NOT NULL, ref TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', user_id INTEGER);
CREATE INDEX IF NOT EXISTS stock_moves_item ON stock_moves(item_id, id);
CREATE TABLE IF NOT EXISTS cash_moves (
  id INTEGER PRIMARY KEY, shift_id INTEGER NOT NULL, created_at TEXT NOT NULL, amount INTEGER NOT NULL,
  reason TEXT NOT NULL, user_id INTEGER);
CREATE TABLE IF NOT EXISTS held_sales (
  id INTEGER PRIMARY KEY, created_at TEXT NOT NULL, user_id INTEGER, label TEXT NOT NULL, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS employees (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, position TEXT NOT NULL DEFAULT '', daily_rate INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS attendance (
  employee_id INTEGER NOT NULL, day TEXT NOT NULL, status TEXT NOT NULL DEFAULT '', time_in TEXT NOT NULL DEFAULT '',
  time_out TEXT NOT NULL DEFAULT '', PRIMARY KEY (employee_id, day));
CREATE TABLE IF NOT EXISTS payroll_runs (
  id INTEGER PRIMARY KEY, period_from TEXT NOT NULL, period_to TEXT NOT NULL, created_at TEXT NOT NULL, user_id INTEGER,
  employees INTEGER NOT NULL, gross INTEGER NOT NULL, deductions INTEGER NOT NULL, net INTEGER NOT NULL, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS activity (
  id INTEGER PRIMARY KEY, created_at TEXT NOT NULL, user_id INTEGER, user_name TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS activity_created ON activity(created_at);
`;

export const DEFAULT_SETTINGS = {
  store_name: 'Pasan Hardware',
  store_address: 'Tiptip District, Tagbilaran City, Bohol',
  store_phone: '',
  store_tin: '',
  receipt_footer: 'Thank you for your purchase.\nThis document is not valid for claim of input tax.',
  paper_width: '58',
  printer_name: '',
  auto_print: '1',
  receipt_copies: '1',
  theme: 'light',
  fullscreen: '0',
  allow_negative_stock: '0',
  work_start: '08:00',
  work_hours: '8',
  break_hours: '1',
  ot_multiplier: '1.25',
  next_receipt: '1',
  next_payment: '1'
};

// ---------- persistence backends ----------
const IDB_NAME = 'pasan-pos', IDB_STORE = 'files', IDB_KEY = 'pasan.db';
function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(IDB_NAME, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(IDB_STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function idbGet() {
  try {
    const d = await idb();
    return await new Promise((res, rej) => {
      const t = d.transaction(IDB_STORE).objectStore(IDB_STORE).get(IDB_KEY);
      t.onsuccess = () => res(t.result || null);
      t.onerror = () => rej(t.error);
    });
  } catch { return null; }
}
async function idbSet(bytes) {
  try {
    const d = await idb();
    await new Promise((res, rej) => {
      const t = d.transaction(IDB_STORE, 'readwrite');
      t.objectStore(IDB_STORE).put(bytes, IDB_KEY);
      t.oncomplete = res;
      t.onerror = () => rej(t.error);
    });
    return true;
  } catch { return false; }
}

async function loadBytes() {
  if (isDesktop()) {
    const b = await window.pos.db.load();
    return b ? new Uint8Array(b) : null;
  }
  return await idbGet();
}
async function writeBytes(bytes) {
  if (isDesktop()) return (await window.pos.db.save(bytes)).ok;
  return await idbSet(bytes);
}

// ---------- open / migrate ----------
export async function open() {
  SQL = await window.initSqlJs();
  const bytes = await loadBytes();
  db = bytes ? new SQL.Database(bytes) : new SQL.Database();
  const fresh = !bytes;
  pragmas();
  db.exec(SCHEMA);
  migrate();
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    run('INSERT OR IGNORE INTO settings(key, value) VALUES (?, ?)', [k, v]);
  }
  if (fresh) await save();
  return { fresh };
}

function pragmas() {
  db.exec('PRAGMA foreign_keys = OFF; PRAGMA recursive_triggers = OFF;');
}

function migrate() {
  // Version 2: sign-in by username and password instead of PIN. A database from version 2.x
  // (for example one restored from a backup) keeps its users; they get a password from an admin.
  const cols = all('PRAGMA table_info(users)').map(c => c.name);
  if (cols.includes('pin_hash')) {
    db.exec(`
      CREATE TABLE users_new (
        id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'cashier', pass_hash TEXT NOT NULL DEFAULT '',
        active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
      INSERT INTO users_new(id, username, name, role, pass_hash, active, created_at)
        SELECT id, username, name, role, '', active, created_at FROM users;
      DROP TABLE users;
      ALTER TABLE users_new RENAME TO users;`);
  }
  const v = one('PRAGMA user_version').user_version | 0;
  if (v < SCHEMA_VERSION) db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
}

// Replace the whole database (restore from backup).
export async function replaceWith(bytes) {
  db.close();
  db = new SQL.Database(new Uint8Array(bytes));
  pragmas();
  db.exec(SCHEMA);
  migrate();
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) run('INSERT OR IGNORE INTO settings(key, value) VALUES (?, ?)', [k, v]);
  await save();
}

export async function reset() {
  db.close();
  db = new SQL.Database();
  pragmas();
  db.exec(SCHEMA);
  migrate();
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) run('INSERT OR IGNORE INTO settings(key, value) VALUES (?, ?)', [k, v]);
  await save();
}

// ---------- queries ----------
export function all(sql, params = []) {
  const st = db.prepare(sql);
  try {
    st.bind(params);
    const rows = [];
    while (st.step()) rows.push(st.getAsObject());
    return rows;
  } finally { st.free(); }
}
export function one(sql, params = []) { return all(sql, params)[0] || null; }
export function value(sql, params = []) {
  const r = one(sql, params);
  return r ? Object.values(r)[0] : null;
}
export function run(sql, params = []) {
  db.run(sql, params);
  return { changes: db.getRowsModified(), id: value('SELECT last_insert_rowid() AS id') };
}

let depth = 0;
// Runs fn inside a transaction and saves the file afterwards. Rolls back on any error.
export function tx(fn) {
  if (depth > 0) return fn();
  depth++;
  db.exec('BEGIN');
  try {
    const out = fn();
    db.exec('COMMIT');
    depth--;
    save();
    return out;
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* already rolled back */ }
    depth--;
    throw err;
  }
}

// Saves the database. Calls made while a save is running are merged into one more save.
export function save() {
  dirty = true;
  saving = saving.then(async () => {
    if (!dirty) return;
    dirty = false;
    const bytes = db.export();
    pragmas();
    const ok = await writeBytes(bytes);
    if (ok) { lastSaved = new Date(); listeners.forEach(f => f(lastSaved, null)); }
    else listeners.forEach(f => f(null, 'Could not save the database.'));
  }).catch(err => listeners.forEach(f => f(null, String(err && err.message || err))));
  return saving;
}
export const exportBytes = () => { const b = db.export(); pragmas(); return b; };

// ---------- settings ----------
let cache = null;
export function settings() {
  if (!cache) {
    cache = { ...DEFAULT_SETTINGS };
    for (const r of all('SELECT key, value FROM settings')) cache[r.key] = r.value;
  }
  return cache;
}
export function setting(k) { return settings()[k]; }
export function setSettings(obj) {
  tx(() => {
    for (const [k, v] of Object.entries(obj)) run('INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [k, String(v ?? '')]);
  });
  cache = null;
}
// Next number in a series (receipts, payments). Must be called inside tx().
export function nextNo(key, prefix) {
  const n = parseInt(value('SELECT value FROM settings WHERE key = ?', [key]) || '1', 10);
  run('INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [key, String(n + 1)]);
  cache = null;
  return prefix + String(n).padStart(6, '0');
}

// ---------- activity log ----------
let actor = { id: null, name: 'System' };
export function setActor(u) { actor = u ? { id: u.id, name: u.name } : { id: null, name: 'System' }; }
export function log(action, detail = '') {
  run('INSERT INTO activity(created_at, user_id, user_name, action, detail) VALUES (?, ?, ?, ?, ?)', [stamp(), actor.id, actor.name, action, detail]);
}
