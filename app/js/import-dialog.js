// Dialog for bringing in records from the old system (version 1).

import * as db from './db.js';
import * as store from './store.js';
import { html, openDialog, peso, qty, status } from './ui.js';
import { readFile, summarize, unusedPreparedItems, importOld } from './importer.js';

async function saveExportPage() {
  try {
    const text = await (await fetch('tools/export-old-data.html')).text();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/html' }));
    a.download = 'export-old-data.html';
    document.body.appendChild(a); a.click(); a.remove();
  } catch { status('Could not save the export page.', 'err'); }
}

// Resolves with the import result, or null if nothing was imported.
export function importDialog() {
  let data = null;
  const dlg = openDialog({
    title: 'Import from the old system', width: 620,
    body: html`
      <div data-step="pick">
        <p>The old version kept its records inside the web browser, not in its files. To bring them over:</p>
        <ol style="margin:10px 0 0;padding-left:20px;line-height:1.7">
          <li>Save the export page and put it in the old system's folder, next to <span class="mono">home.html</span>.</li>
          <li>Open it in the same browser on the same computer you used for the old system.</li>
          <li>Press <b>Save pasan-old-data.json</b>, then choose that file here.</li>
        </ol>
        <div style="display:flex;gap:8px;margin-top:16px">
          <button class="btn" type="button" data-page>Save the export page</button>
          <button class="btn primary" type="button" data-choose>Choose pasan-old-data.json</button>
          <input type="file" accept=".json,application/json" data-file hidden>
        </div>
      </div>
      <div data-step="review" class="hidden"></div>
      <div class="error"></div>`,
    foot: html`<button class="btn" data-close>Cancel</button><button class="btn primary hidden" data-ok>Import</button>`
  });
  const err = m => { dlg.$('.error').textContent = m || ''; };
  dlg.$('[data-page]').addEventListener('click', saveExportPage);
  dlg.$('[data-choose]').addEventListener('click', () => dlg.$('[data-file]').click());
  dlg.$('[data-file]').addEventListener('change', async e => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    err('');
    try { data = readFile(await f.text()); } catch (ex) { err(ex.message); return; }
    const s = summarize(data);
    const unused = unusedPreparedItems();
    const existingSales = db.value('SELECT COUNT(*) FROM sales');
    const rows = [
      ['Items', `${s.items} items, ${qty(s.stockUnits)} units in stock`],
      ['Customers', s.customers],
      ['Sales', `${s.salesLines} lines, ${s.creditLines} of them on credit`],
      ['Utang still owed', s.owed ? `${peso(s.owed)} by ${s.owingCustomers} ${s.owingCustomers === 1 ? 'customer' : 'customers'}` : 'None'],
      ['Purchases (stock in)', s.stockIn],
      ['Employees', `${s.employees}, with ${s.attendanceDays} days of attendance`],
      ['Recorded payrolls', s.payroll],
      ['Activity log', s.log]
    ];
    const review = dlg.$('[data-step="review"]');
    review.innerHTML = String(html`
      <p style="margin-bottom:10px">Found in <b>${f.name}</b>:</p>
      <div class="panel"><table class="grid"><tbody>${rows.map(([k, v]) => html`<tr><td class="muted">${k}</td><td class="strong">${v}</td></tr>`)}</tbody></table></div>
      ${!s.items && s.stockIn ? html`<p class="warn" style="margin-top:10px">The old item list is empty. Items are made from the purchases, with stock = received minus sold.</p>` : ''}
      ${unused ? html`<label class="check" style="margin-top:14px"><input type="checkbox" data-remove ${s.items ? 'checked' : ''}> Remove the ${unused} unused items of the prepared list first (no stock, never sold or received)</label>` : ''}
      ${existingSales ? html`<p class="muted" style="margin-top:10px;font-size:13px">This database already has ${existingSales} sales. The old records are added next to them.</p>` : ''}
      <p class="muted" style="margin-top:10px;font-size:13px">Stock counts are taken as they were in the old system. Purchases are kept as history and are not added to stock a second time.</p>`);
    dlg.$('[data-step="pick"]').classList.add('hidden');
    review.classList.remove('hidden');
    dlg.$('[data-ok]').classList.remove('hidden');
  });
  let busy = false;
  dlg.$('[data-ok]').addEventListener('click', async () => {
    if (!data || busy) return;
    busy = true;
    try {
      const box = dlg.$('[data-remove]');
      const res = await importOld(data, { removeUnused: !!(box && box.checked), actorId: store.me() ? store.me().id : null });
      dlg.close(res);
    } catch (ex) { err('Import stopped, nothing was changed: ' + ex.message); busy = false; }
  });
  return dlg.done.then(res => (res ? showResult(res) : null));
}

function showResult(r) {
  const ok = r.owed === r.owedCheck;
  const dlg = openDialog({
    title: 'Import finished', width: 540,
    body: html`<div class="sumlines">
        <span>Items added</span><span class="r">${r.items}</span>
        ${r.itemsUpdated ? html`<span>Items updated (same code)</span><span class="r">${r.itemsUpdated}</span>` : ''}
        ${r.itemsFromHistory ? html`<span>Items made from purchase or sales history</span><span class="r">${r.itemsFromHistory}</span>` : ''}
        ${r.removedPrepared ? html`<span>Unused prepared items removed</span><span class="r">${r.removedPrepared}</span>` : ''}
        <span>Units in stock</span><span class="r">${qty(r.stockUnits)}</span>
        <span>Customers</span><span class="r">${r.customers}</span>
        <span>Sales (receipts)</span><span class="r">${r.sales}</span>
        <span>Credit sales and payments</span><span class="r">${r.charges} and ${r.payments}</span>
        <span>Purchases</span><span class="r">${r.deliveries}</span>
        <span>Employees, attendance entries</span><span class="r">${r.employees}, ${r.attendance}</span>
        <hr><span class="big">Utang owed</span><span class="r big">${peso(r.owedCheck)}</span>
      </div>
      <p class="${ok ? 'ok' : 'warn'}" style="margin-top:10px;font-size:13px">${ok ? 'Matches the old Credit page.' : `The old Credit page showed ${peso(r.owed)}. Check credit sales that had no customer.`}</p>
      ${r.users.length ? html`<p class="muted" style="margin-top:10px;font-size:13px">Accounts added from the old system: ${r.users.map(u => u.username).join(', ')}. They sign in with their old passwords.</p>` : ''}`,
    foot: html`<button class="btn primary" data-close>Done</button>`
  });
  status('Records from the old system imported.');
  return dlg.done.then(() => r);
}
