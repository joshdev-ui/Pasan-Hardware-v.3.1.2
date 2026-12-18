// First-run data. The item list is a starting point taken from what the store sells
// (signboard: coco lumber, sand and gravel, hollow blocks, amakan, plumbing and electrical supplies).
// Prices are typical Bohol retail prices and should be checked against the store's own price list.

import * as db from './db.js';
import { stamp, isoDay, addDays, roundQty, lineTotal } from './ui.js';
import { hashPassword } from './store.js';

// [sku, name, category, unit, price, cost, stock, reorder, quick, barcode?]
const CATALOG = [
  ['CEM-001', 'Portland cement, 40 kg', 'Cement & aggregates', 'bag', 275, 248, 180, 50, 1],
  ['CEM-002', 'Hollow blocks 4"', 'Cement & aggregates', 'pc', 17, 13.5, 1200, 300, 1],
  ['CEM-003', 'Hollow blocks 5"', 'Cement & aggregates', 'pc', 20, 16, 600, 200, 0],
  ['CEM-004', 'Hollow blocks 6"', 'Cement & aggregates', 'pc', 25, 20, 400, 150, 0],
  ['CEM-005', 'Sand, washed', 'Cement & aggregates', 'cu.m', 1350, 1050, 24, 6, 0],
  ['CEM-006', 'Sand, per sack', 'Cement & aggregates', 'sack', 70, 50, 150, 40, 1],
  ['CEM-007', 'Gravel 3/4"', 'Cement & aggregates', 'cu.m', 1600, 1280, 5, 6, 0],
  ['CEM-008', 'Gravel, per sack', 'Cement & aggregates', 'sack', 85, 62, 120, 30, 0],
  ['CEM-009', 'Tile adhesive, 25 kg', 'Cement & aggregates', 'bag', 360, 300, 35, 10, 0],
  ['CEM-010', 'Tile grout, 2 kg', 'Cement & aggregates', 'pack', 85, 66, 40, 10, 0],
  ['LUM-001', 'Coco lumber 2" x 2" x 10\'', 'Lumber & plywood', 'pc', 75, 58, 260, 80, 1],
  ['LUM-002', 'Coco lumber 2" x 3" x 10\'', 'Lumber & plywood', 'pc', 110, 86, 150, 50, 1],
  ['LUM-003', 'Coco lumber 2" x 4" x 10\'', 'Lumber & plywood', 'pc', 150, 118, 120, 40, 0],
  ['LUM-004', 'Coco lumber 2" x 2" x 8\'', 'Lumber & plywood', 'pc', 60, 46, 140, 40, 0],
  ['LUM-005', 'Amakan, 4\' x 8\'', 'Lumber & plywood', 'sheet', 220, 170, 60, 15, 1],
  ['LUM-006', 'Plywood, ordinary 1/4" 4\' x 8\'', 'Lumber & plywood', 'sheet', 395, 330, 45, 10, 0],
  ['LUM-007', 'Marine plywood 1/4" 4\' x 8\'', 'Lumber & plywood', 'sheet', 540, 455, 30, 8, 0],
  ['LUM-008', 'Marine plywood 1/2" 4\' x 8\'', 'Lumber & plywood', 'sheet', 990, 840, 20, 6, 0],
  ['LUM-009', 'Phenolic board 3/4" 4\' x 8\'', 'Lumber & plywood', 'sheet', 1290, 1100, 12, 4, 0],
  ['STL-001', 'Deformed bar 10 mm x 6 m', 'Steel & wire', 'length', 195, 165, 220, 60, 1],
  ['STL-002', 'Deformed bar 12 mm x 6 m', 'Steel & wire', 'length', 285, 245, 140, 40, 0],
  ['STL-003', 'Deformed bar 16 mm x 6 m', 'Steel & wire', 'length', 495, 425, 40, 10, 0],
  ['STL-004', 'Tie wire #16', 'Steel & wire', 'kg', 95, 74, 85, 20, 1],
  ['STL-005', 'GI wire #12', 'Steel & wire', 'kg', 110, 88, 30, 8, 0],
  ['NAI-001', 'Common wire nails 2"', 'Nails & fasteners', 'kg', 90, 72, 60, 15, 1],
  ['NAI-002', 'Common wire nails 3"', 'Nails & fasteners', 'kg', 88, 70, 75, 15, 1],
  ['NAI-003', 'Common wire nails 4"', 'Nails & fasteners', 'kg', 88, 70, 55, 15, 1],
  ['NAI-004', 'Concrete nails 2"', 'Nails & fasteners', 'kg', 145, 115, 4.5, 5, 0],
  ['NAI-005', 'Umbrella nails (roofing)', 'Nails & fasteners', 'kg', 150, 120, 22, 5, 0],
  ['NAI-006', 'Tek screw 2"', 'Nails & fasteners', 'pc', 4, 2.6, 800, 200, 0],
  ['NAI-007', 'Expansion bolt 3/8"', 'Nails & fasteners', 'pc', 18, 12, 120, 30, 0],
  ['ROF-001', 'Corrugated GI sheet ga. 26 x 8\'', 'Roofing', 'sheet', 455, 390, 70, 20, 0],
  ['ROF-002', 'Corrugated GI sheet ga. 26 x 10\'', 'Roofing', 'sheet', 565, 485, 40, 10, 0],
  ['ROF-003', 'Roof sealant, 1 L', 'Roofing', 'can', 320, 260, 3, 4, 0],
  ['ROF-004', 'Ridge roll ga. 26', 'Roofing', 'pc', 185, 150, 20, 6, 0],
  ['PLU-001', 'PVC pipe 1/2" x 3 m, blue', 'Plumbing', 'length', 115, 90, 90, 20, 0],
  ['PLU-002', 'PVC pipe 3/4" x 3 m, blue', 'Plumbing', 'length', 155, 124, 60, 15, 0],
  ['PLU-003', 'Sanitary pipe 2" x 3 m', 'Plumbing', 'length', 225, 180, 40, 10, 0],
  ['PLU-004', 'Sanitary pipe 4" x 3 m', 'Plumbing', 'length', 525, 430, 25, 6, 0],
  ['PLU-005', 'PVC elbow 1/2"', 'Plumbing', 'pc', 12, 7.5, 300, 80, 1],
  ['PLU-006', 'PVC tee 1/2"', 'Plumbing', 'pc', 15, 9.5, 220, 60, 0],
  ['PLU-007', 'PVC solvent cement, 100 cc', 'Plumbing', 'can', 78, 58, 40, 10, 0, 1],
  ['PLU-008', 'Teflon tape', 'Plumbing', 'roll', 15, 9, 200, 50, 1, 1],
  ['PLU-009', 'Faucet, brass 1/2"', 'Plumbing', 'pc', 185, 140, 25, 6, 0, 1],
  ['PLU-010', 'Ball valve 1/2"', 'Plumbing', 'pc', 165, 125, 20, 6, 0],
  ['PLU-011', 'P-trap, PVC 1-1/2"', 'Plumbing', 'pc', 120, 90, 15, 4, 0],
  ['ELE-001', 'THHN wire #14', 'Electrical', 'm', 18, 13.5, 600, 150, 1],
  ['ELE-002', 'THHN wire #12', 'Electrical', 'm', 26, 20, 450, 150, 0],
  ['ELE-003', 'PDX wire 2.0 mm²', 'Electrical', 'm', 22, 16.5, 300, 100, 0],
  ['ELE-004', 'Convenience outlet, duplex', 'Electrical', 'pc', 95, 70, 40, 10, 0, 1],
  ['ELE-005', 'Switch, 1-gang', 'Electrical', 'pc', 85, 62, 40, 10, 0, 1],
  ['ELE-006', 'LED bulb 9 W', 'Electrical', 'pc', 95, 68, 60, 15, 0, 1],
  ['ELE-007', 'Electrical tape', 'Electrical', 'roll', 35, 24, 90, 20, 1, 1],
  ['ELE-008', 'Circuit breaker 20 A', 'Electrical', 'pc', 320, 255, 2, 4, 0],
  ['ELE-009', 'Utility box, PVC', 'Electrical', 'pc', 25, 17, 80, 20, 0],
  ['ELE-010', 'PVC conduit 1/2" x 3 m', 'Electrical', 'length', 48, 36, 70, 20, 0],
  ['PNT-001', 'Latex paint, flat white 4 L', 'Paint', 'gal', 690, 575, 18, 5, 0, 1],
  ['PNT-002', 'Enamel paint, gloss white 1 L', 'Paint', 'can', 285, 230, 20, 6, 0, 1],
  ['PNT-003', 'Red oxide primer, 1 L', 'Paint', 'can', 225, 180, 16, 5, 0],
  ['PNT-004', 'Paint thinner, 1 L', 'Paint', 'can', 95, 72, 30, 8, 0],
  ['PNT-005', 'Paint brush 2"', 'Paint', 'pc', 45, 30, 40, 10, 0],
  ['PNT-006', 'Paint roller 7"', 'Paint', 'pc', 125, 92, 15, 5, 0],
  ['PNT-007', 'Masking tape 1"', 'Paint', 'roll', 48, 34, 30, 8, 0, 1],
  ['TLS-001', 'Claw hammer 16 oz', 'Tools', 'pc', 285, 215, 10, 3, 0, 1],
  ['TLS-002', 'Hacksaw frame', 'Tools', 'pc', 255, 195, 8, 3, 0],
  ['TLS-003', 'Hacksaw blade', 'Tools', 'pc', 45, 30, 50, 12, 0],
  ['TLS-004', 'Measuring tape 5 m', 'Tools', 'pc', 155, 112, 14, 4, 0, 1],
  ['TLS-005', 'Trowel, pointed', 'Tools', 'pc', 125, 90, 12, 4, 0],
  ['TLS-006', 'Shovel, round point', 'Tools', 'pc', 385, 300, 8, 3, 0],
  ['TLS-007', 'Spirit level 24"', 'Tools', 'pc', 325, 250, 1, 2, 0],
  ['TLS-008', 'Wheelbarrow', 'Tools', 'pc', 2850, 2350, 3, 1, 0],
  ['GEN-001', 'Nylon rope 6 mm', 'General', 'm', 10, 6.5, 400, 100, 0],
  ['GEN-002', 'Plastic net, green', 'General', 'm', 45, 32, 120, 30, 0],
  ['GEN-003', 'Walis tingting', 'General', 'pc', 35, 24, 30, 10, 0],
  ['GEN-004', 'Sack, empty', 'General', 'pc', 10, 6, 200, 50, 0],
  ['GEN-005', 'Contact cement, 200 ml', 'General', 'can', 120, 92, 20, 6, 0, 1],
  ['GEN-006', 'Epoxy, A and B', 'General', 'set', 155, 118, 15, 5, 0, 1],
  ['GEN-007', 'Pail, plastic 16 L', 'General', 'pc', 120, 85, 20, 6, 0]
];

function rng(seed) {
  return () => {
    seed |= 0; seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
// EAN-13 with the Philippine GS1 prefix 480 (sample codes only).
function ean(r) {
  const d = [4, 8, 0];
  while (d.length < 12) d.push(Math.floor(r() * 10));
  const sum = d.reduce((a, n, i) => a + n * (i % 2 ? 3 : 1), 0);
  return d.join('') + ((10 - sum % 10) % 10);
}

// Starting accounts. Their passwords are listed in README.md and are never shown in the program.
const STARTING_ACCOUNTS = [
  ['admin', 'Pasan N.', 'admin', 'admin123'],
  ['cashier', 'Cashier', 'cashier', 'cashier123']
];

// Creates the starting accounts when no account can sign in: a new database, or one restored
// from version 2 (which used PINs). Returns true when it did.
export async function ensureAccounts({ demo = false } = {}) {
  if (db.value("SELECT COUNT(*) FROM users WHERE active = 1 AND pass_hash <> ''")) return false;
  for (const [username, name, role, password] of STARTING_ACCOUNTS) {
    const h = await hashPassword(password);
    const ex = db.one('SELECT id FROM users WHERE username = ?', [username]);
    if (ex) db.run('UPDATE users SET pass_hash = ?, role = ?, active = 1 WHERE id = ?', [h, role, ex.id]);
    else db.run('INSERT INTO users(username, name, role, pass_hash, active, created_at) VALUES (?, ?, ?, ?, 1, ?)',
      [username, demo && role === 'cashier' ? 'Joy Ramirez' : name, role, h, stamp()]);
  }
  await db.save();
  return true;
}

// The store's item list. Desktop: zero stock, to be counted and entered in Items.
// Browser preview: sample stock so every screen has something to show.
export function seedCatalog({ withStock = false } = {}) {
  const r = rng(480);
  db.tx(() => {
    const now = stamp();
    for (const [sku, name, cat, unit, price, cost, sample, reorder, quick, bc] of CATALOG) {
      const stock = withStock ? sample : 0;
      const res = db.run(`INSERT OR IGNORE INTO items(sku, barcode, name, category, unit, price, cost, stock, reorder, quick, active, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        [sku, bc ? ean(r) : '', name, cat, unit, Math.round(price * 100), Math.round(cost * 100), stock, reorder, quick, now, now]);
      if (stock && res.changes) {
        db.run("INSERT INTO stock_moves(item_id, created_at, qty, balance, kind, ref, note, user_id) VALUES (?, ?, ?, ?, 'opening', '', ?, NULL)", [res.id, now, stock, stock, 'Opening count']);
      }
    }
    db.log('Item list created', `${CATALOG.length} items`);
  });
}

// Full sample data for the browser preview: 45 days of sales, customers on account, staff, deliveries.
export function seedDemo() {
  const r = rng(20261216);
  const pick = a => a[Math.floor(r() * a.length)];
  const T = isoDay();
  const days = 45;
  const start = addDays(T, -days);
  const at = (day, mins) => `${day} ${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}:${String(Math.floor(r() * 60)).padStart(2, '0')}`;

  db.tx(() => {
    db.run("INSERT INTO settings(key, value) VALUES ('store_phone', '0917 000 0000') ON CONFLICT(key) DO UPDATE SET value = excluded.value");
    const admin = db.one("SELECT id FROM users WHERE username = 'admin'").id;
    const joy = db.one("SELECT id FROM users WHERE username = 'cashier'").id;

    // items: final stock is the catalog stock; history is rebuilt backwards from it.
    const items = db.all('SELECT * FROM items');
    const byId = new Map(items.map(i => [i.id, i]));
    const weight = it => (it.quick ? 9 : 2) * (it.price < 30000 ? 2 : it.price < 100000 ? 1 : 0.35);
    const bag = []; for (const it of items) { const w = Math.round(weight(it) * 2); for (let k = 0; k < w; k++) bag.push(it); }
    const qtyFor = it => {
      if (it.unit === 'kg') return roundQty(pick([0.5, 1, 1, 2, 2.5, 3, 5]));
      if (it.unit === 'm') return pick([2, 5, 10, 10, 15, 20, 50]);
      if (it.sku.startsWith('CEM-002') || it.sku.startsWith('CEM-003') || it.sku.startsWith('CEM-004')) return pick([20, 50, 100, 100, 150, 200]);
      if (it.unit === 'cu.m') return pick([0.5, 1, 1, 2]);
      if (it.unit === 'pc' && it.price < 3000) return pick([1, 2, 4, 6, 10, 12]);
      if (it.unit === 'bag') return pick([1, 2, 3, 5, 10, 20]);
      return pick([1, 1, 1, 2, 2, 3, 4, 6]);
    };

    const custs = [
      ['Engr. Rolando Cabahug', '09171234501', 'Dampas District, Tagbilaran City', 5000000, 'Contractor, two house projects'],
      ['Nestor Lumapas', '09181234502', 'Tiptip District, Tagbilaran City', 1500000, ''],
      ['Gemma Tirol', '09191234503', 'Booy District, Tagbilaran City', 1000000, ''],
      ['Barangay Tiptip', '09201234504', 'Barangay Hall, Tiptip', 3000000, 'Pays by check at month end'],
      ['Danilo Butalid', '09211234505', 'Cortes, Bohol', 800000, 'Carpenter'],
      ['Lorna Inting', '09221234506', 'Dao District, Tagbilaran City', 0, ''],
      ['Rey Ochea', '09231234507', 'Baclayon, Bohol', 1000000, 'Electrician'],
      ['Marites Gulle', '09241234508', 'Mansasa District, Tagbilaran City', 0, '']
    ];
    const custIds = custs.map(([name, phone, address, limit, note]) =>
      db.run('INSERT INTO customers(name, phone, address, credit_limit, note, active, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)', [name, phone, address, limit, note, at(start, 480)]).id);
    const onAccount = custIds.slice(0, 5).concat(custIds[6]);

    const events = []; // { t, item, qty, kind, ref }
    let receipt = 1, payNo = 1;
    let shiftId = null;

    for (let d = 0; d <= days; d++) {
      const day = addDays(start, d);
      const dow = new Date(day + 'T00:00:00').getDay();
      if (dow === 0 && d !== days) continue; // closed most Sundays
      const isToday = day === T;
      const cashier = dow % 2 ? joy : admin;
      const opening = 0;
      shiftId = db.run('INSERT INTO shifts(user_id, opened_at, opening_cash) VALUES (?, ?, ?)', [cashier, at(day, 450 + Math.floor(r() * 15)), opening]).id;
      const n = isToday ? 9 : Math.floor(12 + r() * 14 + (dow === 6 ? 6 : 0));
      const times = [];
      for (let k = 0; k < n; k++) {
        const peak = r() < 0.55 ? 480 + r() * 150 : r() < 0.6 ? 870 + r() * 120 : 480 + r() * 570;
        times.push(Math.floor(peak));
      }
      times.sort((a, b) => a - b);
      const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
      let cashTotal = 0, payCash = 0;
      for (const m of times) {
        if (isToday && m > nowMin - 5) continue;
        const t = at(day, m);
        const nl = 1 + Math.floor(r() * r() * 5);
        const lines = []; const seen = new Set();
        for (let k = 0; k < nl; k++) {
          const it = pick(bag);
          if (seen.has(it.id)) continue;
          seen.add(it.id);
          lines.push({ it, q: qtyFor(it) });
        }
        const subtotal = lines.reduce((a, l) => a + lineTotal(l.q, l.it.price), 0);
        const roll = r();
        let method = roll < 0.74 ? 'cash' : roll < 0.86 ? 'gcash' : roll < 0.9 ? 'bank' : 'charge';
        let cust = null;
        if (method === 'charge' || (subtotal > 300000 && r() < 0.5)) { cust = pick(onAccount); if (method !== 'charge' && r() < 0.5) method = 'charge'; }
        else if (r() < 0.12) cust = pick(custIds);
        const discount = subtotal > 500000 && r() < 0.4 ? Math.round(subtotal * 0.02 / 100) * 100 : 0;
        const total = subtotal - discount;
        const tendered = method === 'cash' ? Math.ceil(total / 10000) * 10000 + (r() < 0.3 ? 50000 : 0) : total;
        const no = 'S-' + String(receipt++).padStart(6, '0');
        const custName = cust ? db.value('SELECT name FROM customers WHERE id = ?', [cust]) : 'Walk-in';
        const voided = !isToday && r() < 0.012;
        const sid = db.run(`INSERT INTO sales(receipt_no, created_at, user_id, shift_id, customer_id, customer_name, subtotal, discount, total, method, tendered, change_due, reference, note, status, void_reason, voided_at, voided_by)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?)`,
          [no, t, cashier, shiftId, cust, custName, subtotal, discount, total, method, tendered, method === 'cash' ? tendered - total : 0,
            method === 'gcash' ? String(1000000000000 + Math.floor(r() * 8999999999999)).slice(0, 13) : method === 'bank' ? 'BDO ' + Math.floor(100000 + r() * 899999) : '',
            voided ? 'void' : 'completed', voided ? 'Wrong item rung up' : null, voided ? t : null, voided ? admin : null]).id;
        for (const l of lines) {
          db.run('INSERT INTO sale_lines(sale_id, item_id, sku, name, unit, qty, price, cost, total) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [sid, l.it.id, l.it.sku, l.it.name, l.it.unit, l.q, l.it.price, l.it.cost, lineTotal(l.q, l.it.price)]);
          if (!voided) events.push({ t, item: l.it.id, qty: -l.q, kind: 'sale', ref: no });
        }
        if (method === 'cash' && !voided) cashTotal += total;
      }
      // account payments now and then
      if (r() < 0.35) {
        const c = pick(onAccount);
        const amount = Math.round((2000 + r() * 12000) / 100) * 10000;
        const t = at(day, 600 + Math.floor(r() * 300));
        if (!isToday || 600 < nowMin) {
          db.run('INSERT INTO payments(receipt_no, customer_id, created_at, amount, method, reference, note, user_id, shift_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
            ['P-' + String(payNo++).padStart(6, '0'), c, t, amount, r() < 0.7 ? 'cash' : 'gcash', '', '', cashier, shiftId]);
        }
      }
      payCash = db.value("SELECT COALESCE(SUM(amount), 0) FROM payments WHERE shift_id = ? AND method = 'cash'", [shiftId]);
      if (!isToday) {
        const expected = opening + cashTotal + payCash;
        const counted = expected + (r() < 0.8 ? 0 : (r() < 0.5 ? -1 : 1) * Math.round(r() * 20) * 500);
        db.run('UPDATE shifts SET closed_at = ?, closed_by = ?, expected_cash = ?, counted_cash = ? WHERE id = ?', [at(day, 1050 + Math.floor(r() * 20)), cashier, expected, counted, shiftId]);
      }
      // deliveries roughly weekly
      if (dow === 2 || (dow === 5 && r() < 0.5)) {
        const suppliers = [
          ['Cement and blocks dealer, Tagbilaran', ['CEM-001', 'CEM-002', 'CEM-003', 'CEM-009']],
          ['Coco lumber supplier, Cortes', ['LUM-001', 'LUM-002', 'LUM-003', 'LUM-004', 'LUM-005']],
          ['Steel trading, Cebu', ['STL-001', 'STL-002', 'STL-004', 'NAI-001', 'NAI-002', 'NAI-003']],
          ['Electrical and plumbing supply, Cebu', ['ELE-001', 'ELE-002', 'ELE-007', 'PLU-001', 'PLU-005', 'PLU-008']]
        ];
        const [sup, skus] = pick(suppliers);
        const t = at(day, 560 + Math.floor(r() * 60));
        const did = db.run('INSERT INTO deliveries(ref_no, supplier, received_on, created_at, user_id, total, note, status) VALUES (?, ?, ?, ?, ?, 0, ?, ?)',
          ['DR ' + Math.floor(10000 + r() * 89999), sup, day, t, admin, '', 'posted']).id;
        let tot = 0;
        for (const sku of skus) {
          if (r() < 0.25) continue;
          const it = items.find(i => i.sku === sku);
          const q = it.unit === 'pc' && it.price < 3000 ? 500 : it.unit === 'm' ? 300 : it.unit === 'kg' ? 50 : 40;
          const total = lineTotal(q, it.cost);
          tot += total;
          db.run('INSERT INTO delivery_lines(delivery_id, item_id, name, unit, qty, cost, total) VALUES (?, ?, ?, ?, ?, ?, ?)', [did, it.id, it.name, it.unit, q, it.cost, total]);
          events.push({ t, item: it.id, qty: q, kind: 'delivery', ref: 'RCV-' + String(did).padStart(4, '0') });
        }
        db.run('UPDATE deliveries SET total = ? WHERE id = ?', [tot, did]);
      }
    }
    db.run("UPDATE settings SET value = ? WHERE key = 'next_receipt'", [String(receipt)]);
    db.run("UPDATE settings SET value = ? WHERE key = 'next_payment'", [String(payNo)]);

    // keep every account balance positive: trim payments that overshoot
    for (const c of custIds) {
      const pays = db.all('SELECT id, amount FROM payments WHERE customer_id = ? ORDER BY created_at', [c]);
      const charges = db.all("SELECT created_at, total FROM sales WHERE customer_id = ? AND method = 'charge' AND status = 'completed' ORDER BY created_at", [c]);
      let chargedSoFar = 0, paidSoFar = 0, ci = 0;
      for (const p of pays) {
        const pt = db.value('SELECT created_at FROM payments WHERE id = ?', [p.id]);
        while (ci < charges.length && charges[ci].created_at <= pt) chargedSoFar += charges[ci++].total;
        const room = Math.floor((chargedSoFar - paidSoFar) * 0.8 / 10000) * 10000;
        if (room <= 0) db.run('DELETE FROM payments WHERE id = ?', [p.id]);
        else { const a = Math.min(p.amount, room); db.run('UPDATE payments SET amount = ? WHERE id = ?', [a, p.id]); paidSoFar += a; }
      }
    }

    // stock history: opening balance = final - (sum of all movements)
    events.sort((a, b) => a.t.localeCompare(b.t));
    const net = new Map();
    for (const e of events) net.set(e.item, roundQty((net.get(e.item) || 0) + e.qty));
    db.run('DELETE FROM stock_moves');
    const bal = new Map();
    for (const it of items) {
      let open = roundQty(it.stock - (net.get(it.id) || 0));
      if (open < 0) { // more was delivered than sold; start from zero and let the history set the stock
        open = 0;
        db.run('UPDATE items SET stock = ? WHERE id = ?', [roundQty(net.get(it.id) || 0), it.id]);
      }
      bal.set(it.id, open);
      db.run("INSERT INTO stock_moves(item_id, created_at, qty, balance, kind, ref, note, user_id) VALUES (?, ?, ?, ?, 'opening', '', 'Opening count', ?)", [it.id, at(start, 420), open, open, admin]);
    }
    for (const e of events) {
      const b = roundQty(bal.get(e.item) + e.qty); bal.set(e.item, b);
      db.run('INSERT INTO stock_moves(item_id, created_at, qty, balance, kind, ref, note, user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [e.item, e.t, e.qty, b, e.kind, e.ref, '', admin]);
    }

    // staff and attendance
    const emps = [['Arnel Lagura', 'Helper and delivery', 54000], ['Joy Ramirez', 'Cashier', 56000], ['Ben Sarigumba', 'Stockman', 54000]];
    const empIds = emps.map(([n, p, rate]) => db.run('INSERT INTO employees(name, position, daily_rate, active, created_at) VALUES (?, ?, ?, 1, ?)', [n, p, rate, at(start, 420)]).id);
    for (let d = 0; d < days; d++) {
      const day = addDays(start, d);
      if (new Date(day + 'T00:00:00').getDay() === 0) continue;
      for (const id of empIds) {
        const x = r();
        if (x < 0.04) { db.run('INSERT INTO attendance(employee_id, day, status) VALUES (?, ?, ?)', [id, day, 'absent']); continue; }
        if (x < 0.06) { db.run('INSERT INTO attendance(employee_id, day, status) VALUES (?, ?, ?)', [id, day, 'leave']); continue; }
        const late = r() < 0.18 ? 5 + Math.floor(r() * 35) : 0;
        const inM = 470 + Math.floor(r() * 10) + late;
        const outM = 1020 + Math.floor(r() * (r() < 0.2 ? 120 : 20));
        const hm = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
        db.run('INSERT INTO attendance(employee_id, day, status, time_in, time_out) VALUES (?, ?, ?, ?, ?)', [id, day, inM > 480 ? 'late' : 'present', hm(inM), hm(outM)]);
      }
    }
    for (const id of empIds) db.run("INSERT OR REPLACE INTO attendance(employee_id, day, status, time_in, time_out) VALUES (?, ?, 'present', '07:54', '')", [id, T]);

    db.run('INSERT INTO activity(created_at, user_id, user_name, action, detail) VALUES (?, ?, ?, ?, ?)', [stamp(), null, 'System', 'Sample data loaded', 'Preview with sample sales, customers and staff']);
  });
}
