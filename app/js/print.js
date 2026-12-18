// Printed documents: receipts (58/80 mm thermal), payment slips, shift summaries,
// statements of account, payslips. Desktop app prints directly; the browser preview shows a print preview.

import * as db from './db.js';
import { html, esc, amt, peso, qty, fmtStamp, fmtDay, openDialog, status, stamp, isoDay, phoneFmt } from './ui.js';
import { METHODS } from './store.js';

function storeHeader(s) {
  return html`<div class="c b big">${s.store_name.toUpperCase()}</div>
    <div class="c">${s.store_address}</div>
    ${s.store_phone ? html`<div class="c">Tel. ${s.store_phone}</div>` : ''}
    ${s.store_tin ? html`<div class="c">TIN ${s.store_tin}</div>` : ''}`;
}

function receiptPage(body, widthMm) {
  const w = widthMm === 80 ? 72 : 48; // printable width
  const fs = widthMm === 80 ? 12 : 11;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    @page { margin: 0; }
    * { box-sizing: border-box; }
    html, body { margin: 0; padding: 0; background: #fff; color: #000; }
    body { width: ${w}mm; margin: 0 auto; padding: 3mm 0 6mm; font: ${fs}px/1.3 "Segoe UI", Arial, sans-serif; }
    .c { text-align: center; } .r { text-align: right; } .b { font-weight: 700; } .big { font-size: ${fs + 3}px; }
    hr { border: 0; border-top: 1px dashed #000; margin: 5px 0; }
    table { width: 100%; border-collapse: collapse; }
    td { padding: 0; vertical-align: top; font-variant-numeric: tabular-nums; }
    td.r { text-align: right; white-space: nowrap; }
    .it td { padding-top: 3px; }
    .sm { font-size: ${fs - 1}px; }
    .tot td { font-size: ${fs + 3}px; font-weight: 700; padding: 2px 0; }
    .foot { margin-top: 6px; white-space: pre-line; text-align: center; }
  </style></head><body>${body}</body></html>`;
}

export function saleReceipt(sale, { reprint = false } = {}) {
  const s = db.settings();
  const width = parseInt(s.paper_width, 10) || 58;
  const count = sale.lines.reduce((a, l) => a + l.qty, 0);
  const body = html`
    ${storeHeader(s)}
    <hr>
    <table>
      <tr><td class="b">${sale.status === 'void' ? 'VOIDED SALE' : 'SALES RECEIPT'}</td><td class="r b">${sale.receipt_no}</td></tr>
      <tr><td colspan="2">${fmtStamp(sale.created_at)}</td></tr>
      <tr><td colspan="2">Cashier: ${sale.cashier || ''}</td></tr>
      <tr><td colspan="2">Customer: ${sale.customer_name}</td></tr>
    </table>
    <hr>
    <table>
      ${sale.lines.map(l => html`
        <tr class="it"><td colspan="2">${l.name}</td></tr>
        <tr class="sm"><td>&nbsp;&nbsp;${qty(l.qty)} ${l.unit} x ${amt(l.price)}</td><td class="r">${amt(l.total)}</td></tr>`)}
    </table>
    <hr>
    <table>
      ${sale.discount ? html`<tr><td>Subtotal</td><td class="r">${amt(sale.subtotal)}</td></tr><tr><td>Discount</td><td class="r">-${amt(sale.discount)}</td></tr>` : ''}
      <tr class="tot"><td>TOTAL</td><td class="r">${amt(sale.total)}</td></tr>
      ${sale.method === 'cash'
        ? html`<tr><td>Cash</td><td class="r">${amt(sale.tendered)}</td></tr><tr><td>Change</td><td class="r">${amt(sale.change_due)}</td></tr>`
        : html`<tr><td>${METHODS[sale.method]}${sale.reference ? ' ' + sale.reference : ''}</td><td class="r">${amt(sale.total)}</td></tr>`}
    </table>
    ${sale.method === 'charge' ? html`<hr><div>Charged to account of ${sale.customer_name}.</div><div style="margin-top:14px">Received by: ____________________</div>` : ''}
    <hr>
    <div class="sm">Items: ${sale.lines.length} &nbsp; Qty: ${qty(count)}</div>
    ${sale.note ? html`<div class="sm">Note: ${sale.note}</div>` : ''}
    ${reprint ? html`<div class="sm b">REPRINT ${fmtStamp(stamp())}</div>` : ''}
    ${sale.status === 'void' ? html`<div class="sm b">VOID: ${sale.void_reason || ''}</div>` : ''}
    <div class="foot">${s.receipt_footer}</div>`;
  return { html: receiptPage(String(body), width), width };
}

export function paymentReceipt(p, customer, balanceAfter, cashier) {
  const s = db.settings();
  const width = parseInt(s.paper_width, 10) || 58;
  const body = html`
    ${storeHeader(s)}
    <hr>
    <table>
      <tr><td class="b">PAYMENT RECEIVED</td><td class="r b">${p.receipt_no}</td></tr>
      <tr><td colspan="2">${fmtStamp(p.created_at)}</td></tr>
      <tr><td colspan="2">Received by: ${cashier}</td></tr>
      <tr><td colspan="2">From: ${customer.name}</td></tr>
    </table>
    <hr>
    <table>
      <tr class="tot"><td>AMOUNT</td><td class="r">${amt(p.amount)}</td></tr>
      <tr><td>${METHODS[p.method] || p.method}${p.reference ? ' ' + p.reference : ''}</td><td></td></tr>
      <tr><td>Balance after payment</td><td class="r">${amt(balanceAfter)}</td></tr>
    </table>
    ${p.note ? html`<div class="sm">Note: ${p.note}</div>` : ''}
    <hr>
    <div class="foot">${s.receipt_footer}</div>`;
  return { html: receiptPage(String(body), width), width };
}

export function shiftReport(sum) {
  const s = db.settings();
  const width = parseInt(s.paper_width, 10) || 58;
  const sh = sum.shift;
  const m = k => sum.byMethod[k] || { n: 0, t: 0 };
  const diff = sh.counted_cash != null ? sh.counted_cash - sum.expected : null;
  const body = html`
    ${storeHeader(s)}
    <hr>
    <div class="b">SHIFT ${sh.closed_at ? 'CLOSING' : 'READING'} — No. ${sh.id}</div>
    <div>Opened ${fmtStamp(sh.opened_at)}</div>
    ${sh.closed_at ? html`<div>Closed ${fmtStamp(sh.closed_at)}</div>` : html`<div>Printed ${fmtStamp(stamp())}</div>`}
    <div>Opened by ${sh.user_name || ''}</div>
    <hr>
    <table>
      ${Object.keys(METHODS).map(k => html`<tr><td>${METHODS[k]} (${m(k).n})</td><td class="r">${amt(m(k).t)}</td></tr>`)}
      <tr class="b"><td>Total sales (${sum.salesCount})</td><td class="r">${amt(sum.salesTotal)}</td></tr>
      <tr><td>Voided (${sum.voids.n})</td><td class="r">${amt(sum.voids.t)}</td></tr>
      <tr><td>Account payments, cash (${sum.cashPayments.n})</td><td class="r">${amt(sum.cashPayments.t)}</td></tr>
      <tr><td>Account payments, other (${sum.otherPayments.n})</td><td class="r">${amt(sum.otherPayments.t)}</td></tr>
    </table>
    <hr>
    <table>
      ${sh.opening_cash ? html`<tr><td>Opening cash</td><td class="r">${amt(sh.opening_cash)}</td></tr>` : ''}
      <tr><td>Cash sales</td><td class="r">${amt(sum.cashSales)}</td></tr>
      <tr><td>Cash payments</td><td class="r">${amt(sum.cashPayments.t)}</td></tr>
      <tr><td>Cash in</td><td class="r">${amt(sum.cashIn)}</td></tr>
      <tr><td>Cash out</td><td class="r">${amt(sum.cashOut)}</td></tr>
      <tr class="b"><td>Expected cash on hand</td><td class="r">${amt(sum.expected)}</td></tr>
      ${sh.counted_cash != null ? html`<tr class="b"><td>Counted</td><td class="r">${amt(sh.counted_cash)}</td></tr>
        <tr><td>${diff === 0 ? 'Balanced' : diff > 0 ? 'Over' : 'Short'}</td><td class="r">${amt(Math.abs(diff))}</td></tr>` : ''}
    </table>
    ${sh.note ? html`<hr><div class="sm">Note: ${sh.note}</div>` : ''}
    <div style="margin-top:18px">Signature: ____________________</div>`;
  return { html: receiptPage(String(body), width), width };
}

// ---------- full-page documents (A4 / Letter) ----------
export function page(title, inner) {
  const s = db.settings();
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
    @page { size: A4; margin: 14mm; }
    body { font: 12px/1.45 "Segoe UI", Arial, sans-serif; color: #111; margin: 0; }
    .head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #111; padding-bottom: 8px; margin-bottom: 14px; }
    .head h1 { font-size: 18px; margin: 0; }
    .head .doc { text-align: right; }
    .head .doc b { font-size: 15px; display: block; }
    h2 { font-size: 13px; margin: 16px 0 6px; }
    table { width: 100%; border-collapse: collapse; }
    th { text-align: left; border-bottom: 1px solid #111; padding: 5px 6px; font-size: 11px; }
    td { border-bottom: 1px solid #ddd; padding: 5px 6px; font-variant-numeric: tabular-nums; }
    th.n, td.n { text-align: right; white-space: nowrap; }
    tfoot td { font-weight: 700; border-top: 1px solid #111; border-bottom: 0; }
    table.kv { width: auto; }
    .kv td { border: 0; padding: 2px 24px 2px 0; }
    .muted { color: #555; }
    .sign { margin-top: 40px; display: flex; gap: 60px; }
    .sign div { border-top: 1px solid #111; padding-top: 4px; width: 220px; font-size: 11px; }
    .break { page-break-after: always; }
  </style></head><body>
  <div class="head"><div><h1>${esc(s.store_name)}</h1><div>${esc(s.store_address)}${s.store_phone ? ' · Tel. ' + esc(s.store_phone) : ''}</div>${s.store_tin ? `<div>TIN ${esc(s.store_tin)}</div>` : ''}</div>
  <div class="doc"><b>${esc(title)}</b>${esc(fmtDay(isoDay()))}</div></div>
  ${inner}</body></html>`;
}

export function statement(customer, rows, bal) {
  const inner = html`
    <table class="kv"><tr><td class="muted">Customer</td><td><b>${customer.name}</b></td></tr>
      ${customer.phone ? html`<tr><td class="muted">Phone</td><td>${phoneFmt(customer.phone)}</td></tr>` : ''}
      ${customer.address ? html`<tr><td class="muted">Address</td><td>${customer.address}</td></tr>` : ''}
      <tr><td class="muted">Balance due</td><td><b>${peso(bal)}</b></td></tr></table>
    <h2>Account activity</h2>
    <table><thead><tr><th>Date</th><th>Reference</th><th>Details</th><th class="n">Charges</th><th class="n">Payments</th><th class="n">Balance</th></tr></thead>
    <tbody>${rows.length ? rows.map(r => html`<tr><td>${fmtDay(r.created_at)}</td><td>${r.ref}</td><td>${r.kind === 'charge' ? 'Purchase on account' : 'Payment' + (r.note ? ' — ' + r.note : '')}</td>
      <td class="n">${r.kind === 'charge' ? amt(r.amount) : ''}</td><td class="n">${r.kind === 'payment' ? amt(r.amount) : ''}</td><td class="n">${amt(r.balance)}</td></tr>`) : html`<tr><td colspan="6">No account activity.</td></tr>`}</tbody>
    <tfoot><tr><td colspan="5">Balance due</td><td class="n">${amt(bal)}</td></tr></tfoot></table>
    <p class="muted" style="margin-top:18px">Please settle the balance at the store. For questions about this statement, call or visit us.</p>`;
  return page('Statement of Account', String(inner));
}

// ---------- output ----------
// kind: 'receipt' → receipt printer (thermal width from settings); 'page' → normal printer with dialog.
export async function printDoc(doc, { kind = 'receipt', copies = 1 } = {}) {
  const s = db.settings();
  const isReceipt = kind === 'receipt';
  const htmlStr = typeof doc === 'string' ? doc : doc.html;
  if (window.pos && window.pos.printer) {
    const res = await window.pos.printer.printHtml({
      html: htmlStr,
      deviceName: isReceipt ? s.printer_name : '',
      widthMm: isReceipt ? (parseInt(s.paper_width, 10) || 0) : 0,
      silent: isReceipt,
      copies
    });
    if (res.ok) status(isReceipt ? 'Sent to receipt printer.' : 'Sent to printer.');
    else status('Printing failed: ' + (res.error || 'unknown error'), 'err');
    return res.ok;
  }
  previewDoc(htmlStr, isReceipt ? 'Receipt' : 'Print preview', isReceipt);
  return true;
}

export function previewDoc(htmlStr, title = 'Print preview', narrow = true) {
  const dlg = openDialog({
    title, width: narrow ? 420 : 860,
    body: html`<iframe class="print-frame" title="Print preview"></iframe>
      <p class="faint" style="font-size:12px;margin-top:8px">${window.pos ? '' : narrow ? 'Browser preview. In the desktop app receipts go straight to the receipt printer.' : 'Browser preview. In the desktop app this opens the Windows print dialog.'}</p>`,
    foot: html`<button class="btn" data-close>Close</button><button class="btn primary" data-print>Print</button>`
  });
  const fr = dlg.$('iframe');
  fr.srcdoc = htmlStr;
  if (narrow) fr.style.height = '64vh';
  dlg.$('[data-print]').addEventListener('click', () => {
    try { fr.contentWindow.focus(); fr.contentWindow.print(); } catch { status('This browser blocked printing from the preview.', 'err'); }
  });
  return dlg.done;
}
