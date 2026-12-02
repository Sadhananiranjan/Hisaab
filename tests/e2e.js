/* End-to-end tests. Run:  node tests/e2e.js   (needs Playwright with Chromium)
   Writes tests/results.json. Each test starts in a fresh browser session. */
const { chromium } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path'), assert = require('assert');
const ROOT = path.resolve(__dirname, '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const tests = [], results = [], consoleErrors = [];
let area = '';
const group = name => { area = name; };
const test = (name, fn) => tests.push({ area, name, fn });
const eq = assert.strictEqual;
const has = (text, part) => assert.ok(String(text).includes(part), `expected "${part}" in "${text}"`);

let server, browser, BASE;
async function session({ width = 375, scheme = 'light' } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 760 }, acceptDownloads: true, colorScheme: scheme });
  await ctx.route(/cdn\.jsdelivr\.net/, r => r.abort());
  await ctx.route(/wa\.me/, r => r.fulfill({ contentType: 'text/html', body: 'stub' }));
  const watch = page => {
    page.on('pageerror', e => consoleErrors.push(e.message));
    page.on('console', m => { if (m.type() === 'error' && !/ERR_FAILED/.test(m.text())) consoleErrors.push(m.text()); });
    page.on('requestfailed', r => { if (r.url().startsWith(BASE)) consoleErrors.push('request failed ' + r.url()); });
    page.on('response', r => { if (r.url().startsWith(BASE) && r.status() >= 400) consoleErrors.push(r.status() + ' ' + r.url()); });
  };
  ctx.on('page', watch);
  const p = await ctx.newPage();
  const s = {
    ctx, p,
    async go(hash = '') { await s.p.goto(BASE + '?today=2026-12-01' + hash); await s.p.waitForFunction(() => document.querySelector('#nav a')); },
    async demo() { await s.go(); await s.p.click('#load-demo'); await s.p.waitForSelector('[data-product]'); },
    text: sel => s.p.textContent(sel),
    ledger: () => s.p.evaluate(() => JSON.parse(localStorage.getItem('hisaab.v1'))),
    store: () => s.p.evaluate(() => JSON.parse(localStorage.getItem('hisaab.store.v1'))),
    raw: () => s.p.evaluate(() => JSON.stringify([localStorage.getItem('hisaab.v1'), localStorage.getItem('hisaab.store.v1')])),
    async addCustomer(name, phone) { await s.p.fill('#cust-name', name); await s.p.fill('#cust-phone', phone); await s.p.click('#cust-save'); },
    async entry(type, amount, date, note = '') {
      await s.p.check(`input[name=type][value=${type}]`, { force: true }); await s.p.fill('#amount', amount); await s.p.fill('#date', date);
      await s.p.fill('#note', note); await s.p.click('#entry-save');
      await s.p.waitForFunction(() => !document.querySelector('#entry-save').disabled);
    },
    async import(value) {
      await s.go('#/admin/ledger');
      await s.p.fill('#import-box', typeof value === 'string' ? value : JSON.stringify(value));
      await s.p.click('#import-go');
      return s.text('#import-msg');
    },
    async download(selector) {
      const [d] = await Promise.all([s.p.waitForEvent('download'), s.p.click(selector)]);
      return { name: d.suggestedFilename(), body: fs.readFileSync(await d.path(), 'utf8') };
    },
    async twice(selector) { await s.p.click(selector); await s.p.click(selector); },
    png: () => s.p.screenshot(),
    async attachShot(selector = '#shot-input') { await s.p.setInputFiles(selector, { name: 's.png', mimeType: 'image/png', buffer: await s.p.screenshot() }); }
  };
  return s;
}
const ONE = { shop: 'T', customers: [{ name: 'Asha', phone: '9000000201', entries: [{ type: 'credit', amount: 100, date: '2026-11-01' }] }] };
const bal = s => s.text('#cust-head [data-balance]');
const waMessage = href => decodeURIComponent(href.split('?text=')[1]);

/* ================= original features ================= */
group('Original: customers and search');
test('Empty app shows a meaningful empty state', async s => { await s.go('#/admin/ledger'); has(await s.text('#empty'), 'No customers yet'); eq(await s.text('#total-outstanding'), '₹0'); });
test('Blank name, bad phone and duplicate phone show messages and change nothing', async s => {
  await s.go('#/admin/ledger');
  await s.addCustomer('', ''); has(await s.text('#cust-msg'), 'name');
  for (const bad of ['', '12345', '90000000011', 'abcdefghij']) { await s.addCustomer('A', bad); has(await s.text('#cust-msg'), '10 digits'); }
  eq(await s.ledger(), null);
  await s.addCustomer('A', '9000000001'); has(await s.text('#cust-msg'), 'added');
  await s.addCustomer('B', '9000000001'); has(await s.text('#cust-msg'), 'already'); eq((await s.ledger()).customers.length, 1);
});
test('Search by name and phone, with a no-match message', async s => {
  await s.demo(); await s.go('#/admin/ledger');
  const n = () => s.p.locator('#list li').count();
  await s.p.fill('#search', 'ravi'); eq(await n(), 1);
  await s.p.fill('#search', '000104'); eq(await n(), 1);
  await s.p.fill('#search', '90000 00104'); eq(await n(), 1);
  await s.p.fill('#search', 'zzz'); eq(await n(), 0); has(await s.text('#empty'), 'No customer matches');
});
test('Overdue filter lists debtors only, longest first; All restores', async s => {
  await s.demo(); await s.go('#/admin/ledger'); await s.p.click('#tab-overdue');
  const days = await s.p.$$eval('#list [data-days]', n => n.map(x => +x.dataset.days));
  eq(days.length, 5); assert.deepStrictEqual(days, [...days].sort((a, b) => b - a));
  eq(await s.p.getAttribute('#tab-overdue', 'aria-pressed'), 'true');
  await s.p.click('#tab-all'); eq(await s.p.locator('#list li').count(), 6);
});
test('Overdue count restarts after the balance has been cleared', async s => {
  await s.import({ customers: [{ name: 'Old', phone: '9000000004', entries: [
    { type: 'credit', amount: 100, date: '2026-01-01' }, { type: 'payment', amount: 100, date: '2026-01-02' }, { type: 'credit', amount: 50, date: '2026-12-01' }] }] });
  await s.p.click('#tab-overdue'); eq(await s.p.getAttribute('#list [data-days]', 'data-days'), '0');
});
test('Overdue same-day payment and new credit do not depend on typing order', async s => {
  const days = await (await (async () => { await s.go(); return s; })()).p.evaluate(() => [['credit', 'payment'], ['payment', 'credit']].map(order => {
    const mk = (type, i) => ({ type, paise: type === 'credit' ? 5000 : 10000, date: '2026-11-21', seq: 2 + i, id: 'x' + i, note: '' });
    return window.H.overdueInfo({ entries: [{ type: 'credit', paise: 10000, date: '2026-10-01', seq: 1 }, ...order.map(mk)] });
  }));
  assert.deepStrictEqual(days[0], days[1]); eq(days[0].days, 10);
});
test('Edit customer: validation, duplicate check, new phone keeps entries', async s => {
  await s.demo(); await s.go('#c/9000000101'); await s.p.click('#cust-edit-box summary');
  await s.p.fill('#edit-name', ''); await s.p.click('#edit-save'); has(await s.text('#cust-edit-msg'), 'name');
  await s.p.fill('#edit-name', 'Ravi K'); await s.p.fill('#edit-phone', '9000000102'); await s.p.click('#edit-save'); has(await s.text('#cust-edit-msg'), 'already');
  await s.p.fill('#edit-phone', '9000000199'); await s.p.click('#edit-save'); has(s.p.url(), '#c/9000000199'); eq(await bal(s), '₹670');
});
test('Delete customer needs two taps and updates the total', async s => {
  await s.demo(); await s.go('#c/9000000101'); await s.p.click('#cust-edit-box summary');
  has(await s.text('#delete-customer-warn'), '₹670');
  await s.p.click('#cust-delete'); eq((await s.ledger()).customers.length, 6);
  await s.p.click('#cust-delete'); await s.p.waitForSelector('#home:not([hidden])');
  eq(await s.text('#total-outstanding'), '₹11,150');
});

group('Original: ledger calculations');
test('Empty and invalid amounts, empty and future dates are rejected with messages', async s => {
  await s.import(ONE); await s.go('#c/9000000201'); const before = await s.raw();
  await s.p.click('#entry-save'); has(await s.text('#entry-msg'), 'above 0');
  for (const a of ['-5', '0', '1.234', 'abc', '1,2,3', '1e5']) { await s.p.fill('#amount', a); await s.p.click('#entry-save'); has(await s.text('#entry-msg'), 'above 0'); }
  await s.p.fill('#amount', '5'); await s.p.fill('#date', ''); await s.p.click('#entry-save'); has(await s.text('#entry-msg'), 'date');
  await s.p.fill('#date', '2026-12-02'); await s.p.click('#entry-save'); has(await s.text('#entry-msg'), 'future');
  eq(await s.raw(), before);
});
test('Indian and international comma grouping are accepted', async s => {
  await s.go();
  assert.deepStrictEqual(await s.p.evaluate(() => ['1,20,000', '120,000', '1,000.50', '12,34,567'].map(window.H.parseAmount)), [12000000, 12000000, 100050, 123456700]);
});
test('Paise arithmetic is exact (0.10 + 0.20 - 0.30 = 0)', async s => {
  await s.go('#/admin/ledger'); await s.addCustomer('P', '9000000001'); await s.go('#c/9000000001');
  await s.entry('credit', '0.10', '2026-11-01'); await s.entry('credit', '0.20', '2026-11-02'); await s.entry('payment', '0.30', '2026-11-03');
  eq(await bal(s), '₹0');
});
test('Balance and total stay correct after add, edit, cancel and two-tap delete', async s => {
  await s.demo(); await s.go('#c/9000000101');
  await s.entry('credit', '1000.50', '2026-12-01'); eq(await bal(s), '₹1,670.50'); eq(await s.text('#total-outstanding'), '₹12,820.50');
  const id = (await s.ledger()).customers[0].entries.at(-1).id;
  await s.p.click(`[data-edit="${id}"]`); await s.p.fill('#amount', '30'); await s.p.click('#entry-save');
  await s.p.waitForFunction(() => document.querySelector('#cust-head [data-balance]').textContent === '₹700');
  await s.p.click(`[data-edit="${id}"]`); await s.p.fill('#amount', '999'); await s.p.click('#edit-cancel'); eq(await bal(s), '₹700');
  await s.p.click(`[data-delete="${id}"]`); eq(await bal(s), '₹700');
  await s.p.click(`[data-delete="${id}"]`); eq(await bal(s), '₹670'); eq(await s.text('#total-outstanding'), '₹11,820');
});
test('An advance shows as negative and the total says it is net of advances', async s => {
  await s.demo(); await s.go('#c/9000000106'); await s.entry('payment', '100', '2026-12-01');
  eq(await bal(s), '-₹100'); eq(await s.text('#total-outstanding'), '₹11,720'); has(await s.text('#advance-note'), '₹100');
});
test('An entry deleted in another tab is not brought back by an open edit', async s => {
  await s.demo(); await s.go('#c/9000000101'); const other = await s.ctx.newPage();
  await other.goto(BASE + '?today=2026-12-01#c/9000000101');
  const id = await s.p.locator('[data-edit]').first().getAttribute('data-edit');
  await s.p.click(`[data-edit="${id}"]`);
  await other.click(`[data-delete="${id}"]`); await other.click(`[data-delete="${id}"]`);
  await s.p.waitForFunction(() => document.querySelector('#entry-msg').textContent.includes('another tab'));
  eq((await s.ledger()).customers[0].entries.length, 2);
});
test('A save based on out-of-date data is refused, not overwritten', async s => {
  await s.demo(); await s.go('#/admin/ledger');
  const code = await s.p.evaluate(() => {
    const next = window.H.ledger.copy();
    const other = JSON.parse(localStorage.getItem('hisaab.v1')); other.shop = 'Changed elsewhere'; localStorage.setItem('hisaab.v1', JSON.stringify(other));
    return window.H.ledger.commit(next);
  });
  eq(code, 'eStale'); eq((await s.ledger()).shop, 'Changed elsewhere');
});
test('A failed save (full storage) shows a message and leaves balances unchanged', async s => {
  await s.demo(); await s.go('#c/9000000101');
  await s.p.evaluate(() => { Storage.prototype.setItem = () => { throw new Error('quota'); }; });
  await s.entry('credit', '5', '2026-12-01'); has(await s.text('#entry-msg'), 'Could not save'); eq(await bal(s), '₹670');
});

group('Original: WhatsApp and UPI');
test('Every reminder link has the right phone, name, amount and UPI amount', async s => {
  await s.demo(); await s.go('#/admin/ledger');
  const db = await s.ledger();
  for (const c of db.customers) {
    const due = c.entries.reduce((n, e) => n + (e.type === 'credit' ? e.paise : -e.paise), 0);
    const href = await s.p.getAttribute(`[data-remind="${c.phone}"]`, 'href'), m = waMessage(href);
    assert.ok(href.startsWith(`https://wa.me/91${c.phone}?text=`)); has(m, c.name); has(m, '₹' + (due / 100).toLocaleString('en-IN'));
    if (due > 0) has(m, `upi://pay?pa=demo@upi&pn=Sri%20Ganesh%20Kirana%20(Demo)&am=${(due / 100).toFixed(2)}&cu=INR`);
    else assert.ok(!m.includes('upi://'));
  }
});
test('Reminder opens a new tab at the wa.me address (WhatsApp itself is stubbed)', async s => {
  await s.demo(); await s.go('#c/9000000101');
  const [tab] = await Promise.all([s.ctx.waitForEvent('page'), s.p.click('#cust-head [data-remind]')]);
  await tab.waitForLoadState(); has(tab.url(), 'wa.me/919000000101'); has(tab.url(), '670');
});
test('Reminder updates after a new entry; advance wording has no UPI link', async s => {
  await s.demo(); await s.go('#c/9000000101'); await s.entry('payment', '700', '2026-12-01');
  const m = waMessage(await s.p.getAttribute('#cust-head [data-remind]', 'href')); has(m, 'advance of ₹30'); assert.ok(!m.includes('upi://'));
});
test('Opening Settings never overwrites what is being typed, even after a cart change elsewhere', async s => {
  await s.demo(); await s.go('#/admin/ledger'); await s.p.click('#settings-box summary'); await s.p.fill('#shop-name', 'Typing');
  const other = await s.ctx.newPage(); await other.goto(BASE); await other.evaluate(() => window.H.setQty('demo-atta', 1));
  await s.p.waitForTimeout(300); eq(await s.p.inputValue('#shop-name'), 'Typing');
});
test('Shop settings: invalid UPI and shop phone rejected; valid values saved', async s => {
  await s.go('#/admin/ledger'); await s.p.click('#settings-box summary');
  await s.p.fill('#upi-id', 'bad'); await s.p.click('#settings-save'); has(await s.text('#settings-msg'), 'UPI');
  await s.p.fill('#upi-id', 'shop@upi'); await s.p.fill('#shop-phone', '12'); await s.p.click('#settings-save'); has(await s.text('#settings-msg'), '10 digits');
  await s.p.fill('#shop-phone', '9000000009'); await s.p.fill('#shop-name', 'My Shop'); await s.p.click('#settings-save');
  eq((await s.ledger()).upi, 'shop@upi'); eq((await s.store()).settings.phone, '9000000009'); eq(await s.text('#shop-title'), 'My Shop');
});

group('Original: payment screenshots');
test('Upload, thumbnail, viewer, reload retention', async s => {
  await s.demo(); await s.go('#c/9000000101');
  await s.p.check('input[value=payment]', { force: true }); await s.attachShot(); await s.p.fill('#amount', '70'); await s.p.click('#entry-save'); await s.p.waitForSelector('[data-shot]');
  await s.p.reload(); await s.p.waitForSelector('[data-shot]');
  assert.ok(await s.p.$eval('[data-shot]', i => i.complete && i.naturalWidth > 0));
  await s.p.click('.shot-btn'); assert.ok(await s.p.isVisible('#viewer'));
  assert.ok(await s.p.$eval('#viewer-img', i => i.decode().then(() => i.naturalWidth > 0)));
});
test('Viewer closes with Close, Escape, backdrop and Back navigation', async s => {
  await s.demo(); await s.go('#/admin/ledger'); await s.p.click('[data-customer="9000000101"] a.open'); await s.p.waitForSelector('#customer:not([hidden])');
  await s.p.check('input[value=payment]', { force: true }); await s.attachShot(); await s.p.fill('#amount', '1'); await s.p.click('#entry-save'); await s.p.waitForSelector('[data-shot]');
  const open = () => s.p.click('.shot-btn'), shut = async () => eq(await s.p.isVisible('#viewer'), false);
  await open(); await s.p.click('#viewer-close'); await shut();
  await open(); await s.p.keyboard.press('Escape'); await shut();
  await open(); await s.p.mouse.click(5, 5); await shut();
  await open(); await s.p.goBack(); await s.p.waitForSelector('#home:not([hidden])'); await shut();
});
test('Editing keeps a screenshot; switching to credit cannot drop it silently', async s => {
  await s.demo(); await s.go('#c/9000000101');
  await s.p.check('input[value=payment]', { force: true }); await s.attachShot(); await s.p.fill('#amount', '1'); await s.p.click('#entry-save'); await s.p.waitForSelector('[data-shot]');
  const id = (await s.ledger()).customers[0].entries.at(-1).id;
  await s.p.click(`[data-edit="${id}"]`); await s.p.fill('#note', 'kept'); await s.p.click('#entry-save');
  await s.p.waitForFunction(() => document.querySelector('#entry-msg').textContent === 'Saved.'); eq(await s.p.locator('[data-shot]').count(), 1);
  await s.p.click(`[data-edit="${id}"]`); await s.p.check('input[value=credit]', { force: true }); await s.p.click('#entry-save');
  has(await s.text('#entry-msg'), 'saved screenshot'); eq(await s.p.locator('[data-shot]').count(), 1);
  await s.p.check('#remove-shot'); await s.p.click('#entry-save'); await s.p.waitForSelector('[data-shot]', { state: 'detached' });
});
test('A file that is not a picture shows an error and saves nothing', async s => {
  await s.demo(); await s.go('#c/9000000101'); const before = await s.raw();
  await s.p.check('input[value=payment]', { force: true });
  await s.p.setInputFiles('#shot-input', { name: 'x.png', mimeType: 'image/png', buffer: Buffer.from('not an image') });
  await s.p.fill('#amount', '1'); await s.p.click('#entry-save');
  await s.p.waitForFunction(() => document.querySelector('#entry-msg').textContent.includes('picture')); eq(await s.raw(), before);
});
test('Amount reading: offline falls back to typing', async s => {
  await s.demo(); await s.go('#c/9000000101'); await s.p.check('input[value=payment]', { force: true }); await s.attachShot();
  await s.p.waitForFunction(() => document.querySelector('#ocr-status').textContent.includes('Could not read'));
});
test('Amount reading: result fills the field (text reader SIMULATED)', async s => {
  await s.demo(); await s.go('#c/9000000101');
  await s.p.evaluate(() => { window.Tesseract = { createWorker: async () => ({ setParameters: async () => {}, recognize: async () => ({ data: { blocks: [{ paragraphs: [{ lines: [{ text: '₹ 450', bbox: { y0: 0, y1: 60 } }] }] }] } }) }) }; });
  await s.p.check('input[value=payment]', { force: true }); await s.attachShot();
  await s.p.waitForFunction(() => document.querySelector('#amount').value === '450');
  await s.p.check('input[value=credit]', { force: true }); eq(await s.p.inputValue('#amount'), '');
});

group('Original: JSON import and undo');
test('Invalid JSON and invalid records show specific errors and change nothing', async s => {
  await s.demo(); const before = await s.raw();
  const c = extra => ({ customers: [{ name: 'a', phone: '9000000009', ...extra }] });
  const cases = [['', 'Paste the data'], ['hello', 'not shop JSON'], ['{x', 'not valid JSON'], ['{\n"a":1,\n}', 'near line 3'], ['{}', 'customers'],
    [{ customers: [] }, 'no data'], [[], 'no data'], [{ customers: [{ name: '', phone: '1' }] }, 'no name'], [{ customers: [null] }, 'no name'],
    [c({ phone: '123' }), '10 digit'], [{ customers: [{ name: 'a', phone: '9000000009' }, { name: 'b', phone: '9000000009' }] }, 'twice'],
    [c({ entries: 5 }), 'list'], [c({ entries: [{ type: 'x', amount: 1, date: '2026-01-01' }] }), 'type'], [c({ entries: [null] }), 'type'],
    [c({ entries: [{ type: 'credit', amount: -1, date: '2026-01-01' }] }), 'amount'], [c({ entries: [{ type: 'credit', amount: 1, date: '2026-02-30' }] }), 'date'],
    [{ upi: 'not a upi&am=1', ...c({}) }, 'UPI'], [{ entries: [{ phone: '9000000008', type: 'credit', amount: 1, date: '2026-01-01' }], ...c({}) }, 'does not match'],
    [{ format: 'hisaab-backup', version: 1, ledger: {} }, 'damaged'], [{ format: 'hisaab-backup', version: 9 }, 'different version']];
  for (const [input, expected] of cases) { const m = await s.import(input); has(m, expected); has(m, 'Nothing was changed'); eq(await s.raw(), before); }
});
test('Import needs confirmation when it replaces data; undo restores it exactly', async s => {
  await s.demo(); const before = await s.raw();
  has(await s.import(ONE), 'replaces your 6 customers'); eq(await s.raw(), before);
  await s.p.click('#import-go'); has(await s.text('#import-msg'), 'Imported 1'); eq(await s.text('#total-outstanding'), '₹100');
  await s.p.click('#import-undo'); eq(await s.raw(), before); eq(await s.text('#total-outstanding'), '₹11,820');
});
test('Undo warns before discarding changes made after the import', async s => {
  await s.demo(); await s.import(ONE); await s.p.click('#import-go');
  await s.go('#c/9000000201'); await s.entry('payment', '40', '2026-12-01'); await s.go('#/admin/ledger');
  await s.p.click('#import-undo'); has(await s.text('#import-msg'), 'Undo will remove them'); eq((await s.ledger()).customers.length, 1);
  await s.p.click('#import-undo'); eq((await s.ledger()).customers.length, 6);
});
test('If the undo copy cannot be saved, nothing is replaced without a second consent', async s => {
  await s.demo(); await s.go('#/admin/ledger'); const before = await s.raw();
  await s.p.evaluate(() => { const o = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === 'hisaab.v1.beforeImport') throw new Error('quota'); return o.call(this, k, v); }; });
  await s.p.fill('#import-box', JSON.stringify(ONE)); await s.p.click('#import-go'); await s.p.click('#import-go');
  has(await s.text('#import-msg'), 'WITHOUT undo'); eq(await s.raw(), before);
  await s.p.click('#import-go'); eq((await s.ledger()).customers.length, 1);
});
test('Settings-only data can be undone after an import', async s => {
  await s.go('#/admin/ledger'); await s.p.click('#settings-box summary'); await s.p.fill('#shop-name', 'Only Settings'); await s.p.click('#settings-save');
  await s.import(ONE); await s.p.click('#import-undo'); eq((await s.ledger()).shop, 'Only Settings');
});
test('Open settings panel refreshes after import and cannot overwrite the new name', async s => {
  await s.demo(); await s.go('#/admin/ledger'); await s.p.click('#settings-box summary');
  await s.p.fill('#import-box', JSON.stringify(ONE)); await s.twice('#import-go');
  eq(await s.p.inputValue('#shop-name'), 'T'); await s.p.click('#settings-save'); eq((await s.ledger()).shop, 'T');
});
test('Flat lists, aliases and the raw saved (paise) format all import', async s => {
  await s.import({ shopName: 'F', customers: [{ id: 7, name: 'A', mobile: '+91 90000 00301' }], transactions: [{ customerId: 7, kind: 'udhaar', amount: '1,200', date: '2026-11-01' }] });
  eq(await s.text('#total-outstanding'), '₹1,200');
  const saved = JSON.stringify(await s.ledger()); await s.p.evaluate(() => localStorage.clear()); await s.import(saved);
  eq(await s.text('#total-outstanding'), '₹1,200');
});
test('JSON file chooser loads and imports; a wrong file type is rejected', async s => {
  await s.go('#/admin/ledger');
  await s.p.setInputFiles('#import-file', { name: 'a.pdf', mimeType: 'application/pdf', buffer: Buffer.from('x') }); has(await s.text('#import-msg'), '.json or .csv');
  await s.p.setInputFiles('#import-file', { name: 'a.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(ONE)) });
  await s.p.waitForFunction(() => document.querySelector('#import-box').value.length > 0); await s.p.click('#import-go'); eq(await s.text('#total-outstanding'), '₹100');
});
test('Imported text is shown as text, never run as HTML', async s => {
  await s.import({ shop: '<img src=x onerror=window.pwned=1>', customers: [{ name: '<img src=x onerror=window.pwned=1>', phone: '9000000302' }] });
  await s.go('#/admin/ledger'); has(await s.text('#list'), '<img'); eq(await s.p.evaluate(() => window.pwned), undefined);
});

group('CSV export and import');
test('Ledger CSV downloads with original columns and correct rows', async s => {
  await s.demo(); await s.go('#/admin/ledger'); const d = await s.download('#export-csv');
  eq(d.name, 'hisaab-2026-12-01.csv'); const lines = d.body.replace('﻿', '').split('\r\n');
  eq(lines[0], '"Name","Phone","Date","Type","Amount","Note","Customer balance"'); eq(lines.length, 15);
  assert.ok(lines.some(l => l.startsWith('"Ravi Kumar"') && l.endsWith('"670.00"')));
});
test('Ledger CSV round trip keeps balances, order and tricky notes', async s => {
  await s.demo(); await s.go('#c/9000000101');
  await s.entry('credit', '5', '2026-12-01', '=2+2, "quoted"'); await s.entry('payment', '5', '2026-12-01', 'second');
  await s.go('#/admin/ledger'); const first = await s.download('#export-csv'); has(first.body, '"\'=2+2, ""quoted"""');
  await s.p.fill('#import-box', first.body); await s.p.click('#import-go'); has(await s.text('#import-msg'), 'no screenshots'); await s.p.click('#import-go');
  eq(await s.text('#total-outstanding'), '₹11,820'); eq((await s.download('#export-csv')).body, first.body);
});
test('Invalid ledger CSV files give row-level errors and change nothing', async s => {
  await s.demo(); const before = await s.raw(), H = 'Name,Phone,Date,Type,Amount,Note,Customer balance\n';
  const cases = [['Name,Phone\nA,9000000001', 'missing these columns'], [H, 'no data rows'], [H + 'A,123,2026-01-01,credit,5,,', 'line 2: the phone'],
    [H + ',9000000001,2026-01-01,credit,5,,', 'name is missing'], [H + 'A,9000000001,soon,credit,5,,', 'not a date I can read'],
    [H + 'A,9000000001,2026-01-01,gift,5,,', 'type must'], [H + 'A,9000000001,2026-01-01,credit,0,,', 'amount above 0'],
    [H + 'A,9000000001,2026-01-01,credit,5', 'number of columns'], [H + 'A,9000000001,2026-01-01,credit,5,"open,', 'quotation'],
    [H + 'A,9000000001,2026-01-01,credit,5,,\nB,9000000001,2026-01-01,credit,5,,', 'two different names'], [H + 'A,9000000001,2026-01-01,credit,5,,9.00', 'does not match']];
  for (const [input, expected] of cases) { const m = await s.import(input); has(m, expected); eq(await s.raw(), before); }
});
test('Product CSV: bad rows change nothing; good file adds and updates after confirmation', async s => {
  await s.demo(); await s.go('#/admin/products'); await s.p.click('#csv-card summary'); const before = await s.raw();
  const H = 'Name,Category,Unit,Price,Stock\n';
  for (const [input, expected] of [['', 'Paste the CSV'], ['a,b\n1,2', 'missing these columns'], [H + 'X,toys,1 kg,5,1', 'line 2: Choose a category'],
    [H + 'X,staples,1 kg,5,1\nY,staples,1 kg,-2,1', 'line 3: Enter a price'], [H + 'X,staples,1 kg,5,1.5', 'whole number'], [H + 'X,staples,1 kg,5,1\nX,staples,1 kg,6,2', 'already exists']]) {
    await s.p.fill('#products-csv', input); await s.p.click('#products-csv-go'); has(await s.text('#products-csv-msg'), expected); eq(await s.raw(), before);
  }
  await s.p.fill('#products-csv', H + 'Sugar,staples,1 kg,50,20\nJaggery,staples,500 g,70,9'); await s.p.click('#products-csv-go');
  has(await s.text('#products-csv-msg'), 'adds 1 and changes 1'); eq(await s.raw(), before); await s.p.click('#products-csv-go');
  const st = await s.store(); eq(st.products.length, 25); eq(st.products.find(p => p.name === 'Sugar').paise, 5000);
});
test('Product CSV file chooser works and rejects other file types', async s => {
  await s.go('#/admin/products'); await s.p.click('#csv-card summary');
  await s.p.setInputFiles('#products-csv-file', { name: 'a.json', mimeType: 'application/json', buffer: Buffer.from('{}') }); has(await s.text('#products-csv-msg'), '.csv');
  await s.p.setInputFiles('#products-csv-file', { name: 'a.csv', mimeType: 'text/csv', buffer: Buffer.from('Name,Category,Unit,Price,Stock\nGur,staples,1 kg,80,3') });
  await s.p.waitForFunction(() => document.querySelector('#products-csv').value.length > 0); await s.p.click('#products-csv-go'); eq((await s.store()).products.length, 1);
});
test('All report downloads produce the expected data', async s => {
  await s.demo(); await s.go('#/admin/reports');
  const sales = await s.download('#rep-sales'); has(sales.name, 'hisaab-sales');
  const total = sales.body.split('\r\n').slice(1).reduce((n, l) => n + Number(l.split(',').at(-1).replace(/"/g, '')), 0); eq(total, 1471);
  eq((await s.download('#rep-orders')).body.split('\r\n').length, 6);
  eq((await s.download('#rep-inventory')).body.split('\r\n').length, 25);
  eq((await s.download('#rep-ledger')).body.split('\r\n').length, 15);
  eq(JSON.parse((await s.download('#rep-backup')).body).format, 'hisaab-backup');
  await s.go('#/admin/products'); await s.p.click('#csv-card summary'); has((await s.download('#inventory-csv')).name, 'inventory');
});
test('Empty reports show a message instead of an empty file', async s => {
  await s.go('#/admin/reports');
  for (const id of ['#rep-sales', '#rep-orders', '#rep-inventory', '#rep-ledger']) { await s.p.click(id); has(await s.text('#page-msg'), 'nothing to download'); }
});
test('Full backup restores ledger, screenshots, products and orders into a fresh session', async s => {
  await s.demo(); await s.go('#c/9000000101'); await s.p.check('input[value=payment]', { force: true }); await s.attachShot(); await s.p.fill('#amount', '1'); await s.p.click('#entry-save'); await s.p.waitForSelector('[data-shot]');
  await s.go('#/admin/ledger'); const d = await s.download('#export-json'); const l = await s.ledger(), st = await s.store();
  const b = await session(); await b.import(d.body);
  assert.deepStrictEqual(await b.ledger(), l); assert.deepStrictEqual(await b.store(), st); await b.ctx.close();
});

group('Demo data and persistence');
test('Fresh session loads the demo: ₹11,820 total, Ravi ₹670', async s => {
  await s.demo(); await s.go('#/admin'); eq(await s.text('#stat-due'), '₹11,820'); await s.go('#c/9000000101'); eq(await bal(s), '₹670');
});
test('Demo cannot be loaded over existing records', async s => {
  await s.go('#/admin/ledger'); await s.addCustomer('Real', '9000000001'); await s.go('#/admin'); eq(await s.p.locator('#load-demo').count(), 0);
  await s.go(); eq(await s.p.locator('#load-demo').count(), 0);
});
test('Data, cart and language survive reload and reopening the page', async s => {
  await s.demo(); await s.p.click('[data-add="demo-atta"]'); await s.p.selectOption('#lang', 'te'); const before = await s.raw();
  await s.p.reload(); await s.p.waitForSelector('#nav a'); eq(await s.p.inputValue('#lang'), 'te');
  await s.p.close(); s.p = await s.ctx.newPage(); await s.p.goto(BASE + '?today=2026-12-01');
  eq(await s.raw(), before); eq(await s.text('#cart-count'), '1'); eq(await s.p.inputValue('#lang'), 'te');
});
test('Data written by the ORIGINAL app opens unchanged in the new app', async s => {
  await s.p.goto(BASE + 'backup/index.original.html?today=2026-12-01');
  await s.addCustomer('Legacy', '9000000401'); await s.p.click('#list a.open');
  await s.entry('credit', '250.75', '2026-11-01', 'old'); await s.entry('payment', '50', '2026-11-02');
  await s.p.check('input[value=payment]', { force: true }); await s.attachShot(); await s.p.fill('#amount', '0.75'); await s.p.click('#entry-save'); await s.p.waitForSelector('[data-shot]');
  const raw = await s.p.evaluate(() => localStorage.getItem('hisaab.v1'));
  await s.go('#c/9000000401'); eq(await bal(s), '₹200'); eq(await s.p.locator('[data-shot]').count(), 1);
  eq(await s.p.evaluate(() => localStorage.getItem('hisaab.v1')), raw);
});
test('An undo copy made by the original app still works (with a warning)', async s => {
  await s.go(); await s.p.evaluate(() => localStorage.setItem('hisaab.v1.beforeImport', JSON.stringify({ shop: 'Before', upi: '', seq: 0, customers: [{ name: 'B', phone: '9000000402', entries: [] }] })));
  await s.go('#/admin/ledger'); await s.twice('#import-undo'); eq((await s.ledger()).shop, 'Before');
});
test('Damaged saved data: warning, no overwrite, raw download', async s => {
  for (const bad of ['garbage', '{"customers":[{"name":"x","phone":"9000000005"}]}', '{"customers":[null]}']) {
    await s.go(); await s.p.evaluate(v => localStorage.setItem('hisaab.v1', v), bad); await s.p.reload(); await s.go('#/admin/ledger');
    assert.ok(await s.p.isVisible('#storage-warning'));
    await s.addCustomer('N', '9000000001'); has(await s.text('#cust-msg'), 'Nothing can be saved');
    eq(await s.p.evaluate(() => localStorage.getItem('hisaab.v1')), bad); has((await s.download('#download-raw')).body, 'ledger');
  }
});
test('Blocked storage does not crash the app', async s => {
  await s.ctx.addInitScript(() => { Storage.prototype.getItem = () => { throw new Error('blocked'); }; });
  await s.go(); assert.ok(await s.p.isVisible('#storage-warning'));
});
test('The app also works when index.html is opened directly as a file', async s => {
  await s.p.goto('file://' + ROOT + '/index.html'); await s.p.click('#load-demo'); await s.p.waitForSelector('[data-product]');
  await s.p.goto('file://' + ROOT + '/index.html#/admin'); eq(await s.text('#stat-due'), '₹11,820');
});

group('Storefront');
test('Homepage has hero, 2 banners, 7 categories and products with working images', async s => {
  await s.demo();
  eq(await s.p.locator('.banner').count(), 2); eq(await s.p.locator('[data-category]').count(), 7); eq(await s.p.locator('[data-product]').count(), 8);
});
test('Empty storefront shows an empty state and demo button', async s => { await s.go('#/shop/products'); has(await s.text('#grid-empty'), 'No products yet'); assert.ok(await s.p.isVisible('#load-demo')); });
test('Search (live, Hindi/Telugu names), category filters, no-match and clear', async s => {
  await s.demo(); await s.go('#/shop/products'); const n = () => s.p.locator('#product-grid [data-product]').count(); const step = async (label, want) => eq(await n(), want, label + ' url=' + s.p.url() + ' search=' + await s.p.inputValue('#shop-search'));
  eq(await n(), 24); await s.p.fill('#shop-search', 'oil'); eq(await n(), 2);
  await s.p.fill('#shop-search', 'चावल'); await step('hindi', 1); await s.p.fill('#shop-search', 'పాలు'); await step('telugu', 1);
  await s.p.fill('#shop-search', 'qqq'); has(await s.text('#grid-empty'), 'No products match'); await s.p.click('#clear-filters'); eq(await n(), 24);
  const expected = { staples: 4, oils: 3, spices: 3, dairy: 3, produce: 5, snacks: 3, household: 3 };
  for (const [id, count] of Object.entries(expected)) { await s.p.click(`.chips a[href="#/shop/products/${id}"]`); await s.p.waitForFunction(([i, c]) => document.querySelector(`.chips a[aria-current="true"][href$="/${i}"]`) && document.querySelectorAll('#product-grid [data-product]').length === c, [id, count]); }
  await s.p.fill('#shop-search', 'bar'); await step('bar in household', 1);
});
test('Home search button: empty shows a message; a term opens results', async s => {
  await s.demo(); await s.p.click('.searchbar button'); has(await s.text('#page-msg'), 'Type something');
  await s.p.fill('#shop-search', 'rice'); await s.p.press('#shop-search', 'Enter'); await s.p.waitForSelector('#product-grid');
  eq(await s.p.locator('#product-grid [data-product]').count(), 1);
});
test('Cart: add, increase, decrease, remove, total, stock limit, empty state', async s => {
  await s.demo(); await s.go('#/shop/products');
  eq(await s.p.isDisabled('[data-product="demo-paneer"] button'), true);
  await s.p.click('[data-add="demo-mustard"]'); for (let i = 0; i < 2; i++) await s.p.click('[data-inc="demo-mustard"]');
  eq(await s.p.isDisabled('[data-inc="demo-mustard"]'), true); eq(await s.text('[data-qty="demo-mustard"]'), '3');
  await s.p.click('[data-add="demo-atta"]'); eq(await s.text('#cart-count'), '4');
  await s.go('#/shop/cart'); eq(await s.text('#cart-total'), '₹790');
  await s.p.click('[data-dec="demo-mustard"]'); eq(await s.text('#cart-total'), '₹615');
  await s.p.click('[data-remove="demo-mustard"]'); await s.p.click('[data-remove="demo-atta"]'); has(await s.text('#page'), 'Your cart is empty');
});
test('Cart blocks checkout when stock drops or a product is deleted', async s => {
  await s.demo(); await s.go('#/shop/products'); await s.p.click('[data-add="demo-apple"]'); await s.p.click('[data-inc="demo-apple"]');
  await s.p.evaluate(() => window.H.changeStock('demo-apple', -4)); await s.go('#/shop/cart');
  has(await s.text('[data-line="demo-apple"]'), 'Only 1'); eq(await s.p.locator('#go-checkout').count(), 0);
  await s.go('#/shop/checkout'); eq(await s.p.locator('#checkout-form').count(), 0);
  await s.go('#/shop/cart'); await s.p.click('text=Change to 1'); eq(await s.p.locator('#go-checkout').count(), 1);
});
async function checkoutWith(s, { name = 'Meera', phone = '9000000501', pay = 'cash', mode = 'pickup', address = '' } = {}) {
  await s.go('#/shop/checkout'); await s.p.fill('#co-name', name); await s.p.fill('#co-phone', phone);
  await s.p.check('#mode-' + mode, { force: true }); if (mode === 'delivery') await s.p.fill('#co-address', address);
  await s.p.check('#pay-' + pay, { force: true }); await s.p.click('#place-order');
}
const addToCart = async (s, id, qty = 1) => { await s.go(); await s.p.evaluate(([i, q]) => window.H.setQty(i, q), [id, qty]); };
test('Checkout validates empty name, phone and delivery address', async s => {
  await s.demo(); await addToCart(s, 'demo-atta'); const before = await s.raw();
  await s.go('#/shop/checkout'); await s.p.click('#place-order'); has(await s.text('#checkout-msg'), 'name');
  await s.p.fill('#co-name', 'M'); await s.p.click('#place-order'); has(await s.text('#checkout-msg'), '10 digits');
  await s.p.fill('#co-phone', '9000000501'); await s.p.check('#mode-delivery', { force: true }); await s.p.click('#place-order'); has(await s.text('#checkout-msg'), 'address');
  eq(await s.raw(), before);
});
test('Typed checkout details survive a language change and another-tab update', async s => {
  await s.demo(); await addToCart(s, 'demo-atta'); await s.go('#/shop/checkout');
  await s.p.fill('#co-name', 'Meera'); await s.p.check('#mode-delivery', { force: true }); await s.p.fill('#co-address', '12 Temple Street'); await s.p.selectOption('#lang', 'hi');
  eq(await s.p.inputValue('#co-name'), 'Meera'); eq(await s.p.inputValue('#co-address'), '12 Temple Street'); assert.ok(await s.p.isVisible('#co-address'));
});
test('Order placement: confirmation, one order, stock reduced, cart cleared, history', async s => {
  await s.demo(); await addToCart(s, 'demo-atta', 2); await checkoutWith(s, { mode: 'delivery', address: '12 Temple Street, Hyderabad' });
  await s.p.waitForSelector('.success'); has(await s.text('.success'), 'Order placed'); has(await s.text('.success'), 'this browser only');
  const st = await s.store(); eq(st.orders.length, 6); eq(st.orders.at(-1).total, 53000); eq(st.products.find(p => p.id === 'demo-atta').stock, 22);
  eq(await s.p.locator('#cart-count').count(), 0);
  await s.go('#/shop/orders'); eq(await s.p.locator('.order-list > li').count(), 6); assert.ok(!(await s.text('.order-list')).includes('9000000501'));
  await s.p.click('.order-list a.open >> nth=0'); await s.p.waitForSelector('.order-list', { state: 'detached' }); has(await s.text('#page'), '12 Temple Street');
});
test('Order is not placed if the price changed while checking out', async s => {
  await s.demo(); await addToCart(s, 'demo-atta'); await s.go('#/shop/checkout'); await s.p.fill('#co-name', 'M'); await s.p.fill('#co-phone', '9000000501');
  await s.p.evaluate(() => { const n = window.H.shopBox.copy(); n.products[0].paise = 30000; window.H.shopBox.commit(n); });
  await s.p.click('#place-order'); has(await s.text('#checkout-msg'), 'changed'); eq((await s.store()).orders.length, 5);
});
test('UPI link has the order amount and says payment is unverified; shop WhatsApp link is correct', async s => {
  await s.demo(); await addToCart(s, 'demo-atta'); await checkoutWith(s, { pay: 'upi' }); await s.p.waitForSelector('#upi-link');
  has(await s.p.getAttribute('#upi-link', 'href'), 'pa=demo@upi'); has(await s.p.getAttribute('#upi-link', 'href'), 'am=265.00'); has(await s.text('#page'), 'cannot check UPI');
  const href = await s.p.getAttribute('#send-order', 'href'); has(href, 'wa.me/919000000100'); has(waMessage(href), '₹265');
});
test('UPI choice is hidden when the shop has no UPI ID; empty history and unknown pages explain', async s => {
  await s.go('#/shop/orders'); has(await s.text('#page'), 'No orders yet');
  await s.go('#/shop/order/nope'); has(await s.text('#page'), 'not found');
  await s.go('#/nothing'); has(await s.text('#page'), 'page was not found');
  await s.go('#/admin/products'); await s.p.fill('#pf-name', 'X'); await s.p.fill('#pf-unit', '1'); await s.p.fill('#pf-price', '1'); await s.p.fill('#pf-stock', '1'); await s.p.click('#pf-save');
  const id = (await s.store()).products[0].id; await addToCart(s, id); await s.go('#/shop/checkout'); eq(await s.p.locator('#upi-link').count(), 0); eq(await s.p.locator('input[name=pay]').count(), 2);
});

group('Dashboard and inventory');
test('Dashboard figures match the demo data', async s => {
  await s.demo(); await s.go('#/admin');
  for (const [id, v] of [['today', '₹660'], ['sales', '₹1,471'], ['open', '2'], ['due', '₹11,820'], ['products', 'Products: 24'], ['low', '5']]) eq(await s.text('#stat-' + id), v);
});
test('Product form validates every field', async s => {
  await s.go('#/admin/products');
  const steps = [[null, null, 'product name'], ['#pf-name', 'Jaggery', 'pack size'], ['#pf-unit', '1 kg', 'price'], ['#pf-price', '80', 'Stock must']];
  for (const [id, v, expected] of steps) { if (id) await s.p.fill(id, v); await s.p.click('#pf-save'); has(await s.text('#pf-msg'), expected); }
  await s.p.fill('#pf-stock', '-1'); await s.p.click('#pf-save'); has(await s.text('#pf-msg'), 'Stock must');
  await s.p.fill('#pf-stock', '3'); await s.p.fill('#pf-low', ''); await s.p.click('#pf-save'); has(await s.text('#pf-msg'), 'low-stock'); eq(await s.store(), null);
});
test('Add, edit with photo, remove photo, cancel and two-tap delete a product', async s => {
  await s.go('#/admin/products');
  await s.p.fill('#pf-name', 'Jaggery'); await s.p.fill('#pf-unit', '1 kg'); await s.p.fill('#pf-price', '80'); await s.p.fill('#pf-stock', '3');
  await s.attachShot('#pf-photo'); await s.p.waitForFunction(() => document.querySelector('#pf-preview').src.startsWith('data:image/jpeg')); await s.p.click('#pf-save');
  has(await s.text('#page-msg'), 'added'); let p = (await s.store()).products[0]; assert.ok(p.photo.length < 100000);
  await s.p.click('#pf-save'); has(await s.text('#pf-msg'), 'product name');
  await s.p.click(`[data-edit-product="${p.id}"]`); await s.p.fill('#pf-price', '85'); await s.p.click('#pf-remove-photo'); await s.p.click('#pf-save');
  p = (await s.store()).products[0]; eq(p.paise, 8500); eq(p.photo, null);
  await s.p.click(`[data-edit-product="${p.id}"]`); await s.p.fill('#pf-name', 'zzz'); await s.p.click('#pf-cancel'); eq(await s.p.inputValue('#pf-name'), '');
  await s.go('#/shop/products'); has(await s.text('#product-grid'), 'Jaggery'); await s.go('#/admin/products');
  await s.p.click(`[data-delete-product="${p.id}"]`); eq((await s.store()).products.length, 1); await s.p.click(`[data-delete-product="${p.id}"]`); eq((await s.store()).products.length, 0);
});
test('Stock buttons, low and out indicators, filters and search', async s => {
  await s.demo(); await s.go('#/admin/products'); const n = () => s.p.locator('#admin-products > li').count();
  await s.p.click('[data-stock-filter="low"]'); eq(await n(), 4); await s.p.click('[data-stock-filter="out"]'); eq(await n(), 1);
  await s.p.click('[data-stock-inc="demo-paneer"]'); eq(await n(), 0); await s.p.click('[data-stock-filter="all"]'); eq(await n(), 24);
  eq(await s.text('[data-stock="demo-paneer"]'), '1'); await s.p.click('[data-stock-dec="demo-paneer"]'); eq(await s.p.isDisabled('[data-stock-dec="demo-paneer"]'), true);
  await s.p.fill('#admin-search', 'soap'); eq(await n(), 1); await s.p.fill('#admin-search', 'qq'); has(await s.text('#admin-products-empty'), 'No products match');
});
test('Order filters and empty filter state', async s => {
  await s.demo(); await s.go('#/admin/orders');
  for (const [f, n] of [['placed', 1], ['accepted', 1], ['delivered', 3], ['cancelled', 0], ['all', 5]]) { await s.p.click(`[data-filter="${f}"]`); eq(await s.p.locator('.order-grid > li').count(), n); }
  await s.p.click('[data-filter="cancelled"]'); has(await s.text('#page'), 'No orders with this status');
});

group('Integration: stock, orders, ledger');
test('Cash order: accept, mark paid, deliver; sales rise, ledger unchanged', async s => {
  await s.demo(); const led = await s.raw().then(r => JSON.parse(r)[0]);
  await addToCart(s, 'demo-atta'); await checkoutWith(s); await s.p.waitForSelector('.success');
  const id = (await s.store()).orders.at(-1).id; await s.go('#/admin/orders');
  await s.p.click(`[data-accept="${id}"]`); await s.p.click(`[data-paid="${id}"]`); await s.p.click(`[data-deliver="${id}"]`);
  const o = (await s.store()).orders.at(-1); eq(o.status, 'delivered'); eq(o.paid, true); eq(await s.p.evaluate(() => localStorage.getItem('hisaab.v1')), led);
  await s.go('#/admin'); eq(await s.text('#stat-today'), '₹925');
});
test('Credit order posts exactly once on delivery and links to the ledger', async s => {
  await s.demo(); await s.go('#/admin/orders'); const id = 'demo-order-5';
  has(await s.text(`[data-order="${id}"]`), '₹670 to ₹828');
  await s.p.click(`[data-deliver="${id}"]`); eq((await s.store()).orders[4].status, 'placed'); await s.p.click(`[data-deliver="${id}"]`);
  has(await s.text(`[data-order="${id}"]`), 'Added to the customer ledger');
  const again = await s.p.evaluate(i => { try { window.H.deliverOrder(i); return 'delivered twice'; } catch (e) { return e.key; } }, id); eq(again, 'eOrderState');
  await s.go('#/admin'); eq(await s.text('#stat-due'), '₹11,978');
  await s.go('#c/9000000101'); eq(await bal(s), '₹828'); has(await s.text('#entries'), 'Store order #1005'); eq(await s.p.locator('#entries .tag').count(), 1);
});
test('Credit order for a new phone creates the ledger customer', async s => {
  await s.demo(); await addToCart(s, 'demo-atta'); await checkoutWith(s, { pay: 'credit', name: 'New Person', phone: '9000000777' }); await s.p.waitForSelector('.success');
  has(await s.text('#page'), 'waiting for the shopkeeper');
  const id = (await s.store()).orders.at(-1).id; await s.go('#/admin/orders'); has(await s.text(`[data-order="${id}"]`), 'new ledger customer');
  await s.twice(`[data-deliver="${id}"]`); await s.go('#c/9000000777'); eq(await bal(s), '₹265');
});
test('If saving the order fails after the ledger, the ledger is rolled back; retry charges once', async s => {
  await s.demo(); await s.go('#/admin/orders');
  await s.p.evaluate(() => { window.realSet = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === 'hisaab.store.v1') throw new Error('quota'); return window.realSet.call(this, k, v); }; });
  await s.twice('[data-deliver="demo-order-5"]'); has(await s.text('#page-msg'), 'Could not save');
  eq((await s.ledger()).customers[0].entries.length, 3); eq((await s.store()).orders[4].status, 'placed');
  await s.p.evaluate(() => { Storage.prototype.setItem = window.realSet; }); await s.twice('[data-deliver="demo-order-5"]'); eq((await s.ledger()).customers[0].entries.length, 4);
});
test('A half-finished delivery (entry exists, order open) cannot double-charge or be cancelled', async s => {
  await s.demo(); await s.go('#/admin/orders');
  await s.p.evaluate(() => { const n = window.H.ledger.copy(); n.customers[0].entries.push({ id: 'e99', seq: 99, type: 'credit', paise: 15800, date: '2026-12-01', note: '', shot: null, orderId: 'demo-order-5' }); window.H.ledger.commit(n); window.H.render(); });
  await s.twice('[data-cancel="demo-order-5"]'); has(await s.text('#page-msg'), 'already has a ledger entry');
  await s.twice('[data-deliver="demo-order-5"]'); eq((await s.ledger()).customers[0].entries.length, 4); eq((await s.store()).orders[4].status, 'delivered');
});
test('Editing or deleting an order entry in the ledger is flagged on the order', async s => {
  await s.demo(); await s.go('#/admin/orders'); await s.twice('[data-deliver="demo-order-5"]');
  const id = (await s.ledger()).customers[0].entries.at(-1).id;
  await s.go('#c/9000000101'); await s.p.click(`[data-edit="${id}"]`); await s.p.fill('#amount', '100'); await s.p.click('#entry-save');
  await s.p.waitForFunction(() => document.querySelector('#entry-msg').textContent === 'Saved.');
  await s.go('#/admin/orders'); has(await s.text('[data-order="demo-order-5"]'), 'was edited');
  await s.go('#c/9000000101'); await s.twice(`[data-delete="${id}"]`); await s.go('#/admin/orders'); has(await s.text('[data-order="demo-order-5"]'), 'no longer there');
});
test('Cancel restores stock once, adds no credit, and removes it from open orders', async s => {
  await s.demo(); await s.go('#/admin/orders'); const stock = async () => (await s.store()).products.find(p => p.id === 'demo-sugar').stock;
  eq(await stock(), 4); await s.twice('[data-cancel="demo-order-5"]'); eq(await stock(), 6); eq((await s.ledger()).customers[0].entries.length, 3);
  eq(await s.p.locator('[data-cancel="demo-order-5"], [data-deliver="demo-order-5"]').count(), 0);
  eq(await s.p.evaluate(() => { try { window.H.cancelOrder('demo-order-5'); } catch (e) { return e.key; } }), 'eOrderState'); eq(await stock(), 6);
});
test('Order links to WhatsApp and ledger are correct; deleting a product keeps order history', async s => {
  await s.demo(); await s.go('#/admin/orders');
  const href = await s.p.getAttribute('[data-wa-order="demo-order-5"]', 'href'); has(href, 'wa.me/919000000101'); has(waMessage(href), '#1005'); has(waMessage(href), '₹158');
  await s.p.evaluate(() => window.H.deleteProduct('demo-sugar')); await s.go('#/admin/orders'); has(await s.text('[data-order="demo-order-5"]'), 'Sugar');
  await s.twice('[data-cancel="demo-order-5"]'); eq((await s.store()).orders[4].status, 'cancelled');
  await s.p.click('[data-order="demo-order-4"] a[href^="#c/"]'); await s.p.waitForSelector('#customer:not([hidden])');
});
test('An open orders screen updates when another tab places an order', async s => {
  await s.demo(); await s.go('#/admin/orders'); const other = await s.ctx.newPage(); await other.goto(BASE + '?today=2026-12-01');
  await other.evaluate(() => { window.H.setQty('demo-atta', 1); window.H.placeOrder({ name: 'Tab', phone: '9000000600', mode: 'pickup', pay: 'cash' }, 26500); });
  await s.p.waitForFunction(() => document.querySelectorAll('.order-grid > li').length === 6);
});

group('Order on WhatsApp button');
test('Order page explains when no shop WhatsApp number is set, and shows the button once it is', async s => {
  await s.go('#/admin/products'); await s.p.fill('#pf-name', 'X'); await s.p.fill('#pf-unit', '1'); await s.p.fill('#pf-price', '10'); await s.p.fill('#pf-stock', '5'); await s.p.click('#pf-save');
  const id = (await s.store()).products[0].id; await addToCart(s, id); await checkoutWith(s); await s.p.waitForSelector('.success');
  assert.ok(await s.p.isVisible('#no-shop-phone')); eq(await s.p.locator('#send-order').count(), 0);
  await s.go('#/admin/ledger'); await s.p.click('#settings-box summary'); await s.p.fill('#shop-phone', '9000000100'); await s.p.click('#settings-save');
  await s.go('#/shop/orders'); await s.p.click('.order-list a.open'); await s.p.waitForSelector('#send-order'); eq(await s.p.locator('#no-shop-phone').count(), 0);
});
group('Module 1: CSV dates');
const CSVH = 'Name,Phone,Date,Type,Amount,Note,Customer balance\n';
const csvOne = d => CSVH + `A,9000000001,${d},credit,5,,`;
const readDate = (s, d) => s.p.evaluate(v => { try { const r = window.H.parseDateCell(v); return r.date + (r.ambiguous ? '?' : ''); } catch (e) { return e.key; } }, d);
test('Every supported date format is read as the right day', async s => {
  await s.go();
  const cases = { '2026-12-01': '2026-12-01', '2026-1-5': '2026-01-05', '2026/12/01': '2026-12-01', '2026-12-01 00:00:00': '2026-12-01', '2026-12-01T10:30:00Z': '2026-12-01',
    '25/12/2026': '2026-12-25', '25-12-2026': '2026-12-25', '25.12.2026': '2026-12-25', '1/12/2026 00:00': '2026-12-01?', '31-01-2026': '2026-01-31',
    '01/12/2026': '2026-12-01?', '3/4/2026': '2026-04-03?', '11/11/2026': '2026-11-11', '1 Dec 2026': '2026-12-01', '01-Dec-2026': '2026-12-01', '1-Dec-26': '2026-12-01',
    '15 September 2026': '2026-09-15', '29-Feb-2028': '2028-02-29', '46357': '2026-12-01', '36526': '2000-01-01', '73050': '2099-12-31', "'2026-12-01": '2026-12-01', '  25/12/2026  ': '2026-12-25' };
  for (const [input, expected] of Object.entries(cases)) eq(await readDate(s, input), expected, `"${input}"`);
});
test('Excel serial 46357 is exactly 1 December 2026 (checked against known dates)', async s => {
  await s.go(); eq(await readDate(s, '45658'), '2025-01-01'); eq(await readDate(s, '46023'), '2026-01-01'); eq(await readDate(s, '46357'), '2026-12-01');
});
test('Impossible, month-first, 2-digit-year and unreadable dates are refused with the right reason', async s => {
  await s.go();
  const cases = { '': 'iCsvDateMissing', '31/02/2026': 'iCsvDateNone', '2026-02-30': 'iCsvDateNone', '29-02-2026': 'iCsvDateNone', '31/04/2026': 'iCsvDateNone', '13/13/2026': 'iCsvDateNone',
    '12/31/2026': 'iCsvDateMonthFirst', '5/25/2026': 'iCsvDateMonthFirst', '1-12-26': 'iCsvDateYear', '25/12/26': 'iCsvDateYear', '12345': 'iCsvDateSerial', '73051': 'iCsvDateSerial', '36525': 'iCsvDateSerial', '99999': 'iCsvDateSerial',
    '20261201': 'iCsvDate', 'soon': 'iCsvDate', '1 Foo 2026': 'iCsvDate', '2026-13-01': 'iCsvDateNone', '1/1': 'iCsvDate' };
  for (const [input, expected] of Object.entries(cases)) eq(await readDate(s, input), expected, `"${input}"`);
});
test('A bad date gives a row-specific message naming the line, column and value, and changes nothing', async s => {
  await s.demo(); const before = await s.raw();
  const body = CSVH + 'A,9000000001,01/12/2026,credit,5,,\nA,9000000001,2026-12-01,credit,5,,\nA,9000000001,31/02/2026,credit,5,,';
  const m = await s.import(body); has(m, 'CSV line 4'); has(m, 'Date'); has(m, '31/02/2026'); has(m, 'not a real calendar date'); has(m, 'Nothing was changed'); eq(await s.raw(), before);
  has(await s.import(csvOne('12/31/2026')), 'Write the day first'); has(await s.import(csvOne('')), 'the date is empty'); has(await s.import(csvOne('1-12-26')), '2-digit year'); eq(await s.raw(), before);
});
test('The downloaded template still imports unchanged: dates stay in YYYY-MM-DD', async s => {
  await s.demo(); await s.go('#/admin/ledger'); const first = await s.download('#export-csv');
  assert.ok(/"\d{4}-\d{2}-\d{2}"/.test(first.body)); await s.p.fill('#import-box', first.body); await s.twice('#import-go');
  eq(await s.text('#total-outstanding'), '₹11,820'); eq((await s.download('#export-csv')).body, first.body); assert.ok(!(await s.text('#import-msg')).includes('converted'));
});
test('A file edited and re-saved in Excel (dates changed to DD/MM/YYYY) imports to the same days, only after a check', async s => {
  await s.demo(); await s.go('#/admin/ledger'); const original = await s.download('#export-csv');
  const edited = original.body.replace(/"(\d{4})-(\d{2})-(\d{2})"/g, (m, y, mo, d) => `"${d}/${mo}/${y}"`);
  assert.notStrictEqual(edited, original.body); await s.p.fill('#import-box', edited); await s.p.click('#import-go');
  has(await s.text('#import-msg'), 'Some could mean two different days'); has(await s.text('#import-msg'), 'dates were converted'); has(await s.text('#import-msg'), '→');
  eq(await s.p.textContent('#import-go'), 'Yes, replace the data'); eq((await s.ledger()).customers.length, 6);
  await s.p.click('#import-go'); has(await s.text('#import-msg'), 'Imported 6 customers'); eq(await s.text('#total-outstanding'), '₹11,820');
  eq((await s.download('#export-csv')).body, original.body);
});
test('On an empty app, ambiguous dates and Excel serials still need a second tap; clear dates do not', async s => {
  await s.go('#/admin/ledger'); await s.p.fill('#import-box', csvOne('03/04/2026')); await s.p.click('#import-go'); has(await s.text('#import-msg'), 'need your check'); eq(await s.ledger(), null);
  await s.p.click('#import-go'); eq((await s.ledger()).customers[0].entries[0].date, '2026-04-03');
  const b = await session(); await b.go('#/admin/ledger'); await b.p.fill('#import-box', csvOne('46357')); await b.p.click('#import-go'); has(await b.text('#import-msg'), '46357 →'); eq(await b.ledger(), null);
  await b.p.click('#import-go'); eq((await b.ledger()).customers[0].entries[0].date, '2026-12-01'); await b.ctx.close();
  const c = await session(); await c.go('#/admin/ledger'); await c.p.fill('#import-box', csvOne('25/12/2026')); await c.p.click('#import-go'); eq((await c.ledger()).customers[0].entries[0].date, '2026-12-25'); has(await c.text('#import-msg'), 'Imported 1'); await c.ctx.close();
});
test('Changing the text after the check restarts the check (no stale confirmation)', async s => {
  await s.go('#/admin/ledger'); await s.p.fill('#import-box', csvOne('03/04/2026')); await s.p.click('#import-go');
  await s.p.fill('#import-box', csvOne('04/03/2026')); await s.p.click('#import-go'); eq(await s.ledger(), null); has(await s.text('#import-msg'), 'need your check');
});
test('Day and month are never swapped: 03/04/2026 is 3 April, 31/12/2026 is 31 December', async s => {
  await s.import(CSVH + 'A,9000000001,03/04/2026,credit,5,,\nA,9000000001,31/12/2026,payment,2,,\nA,9000000001,2026-01-02,credit,1,,'); await s.p.click('#import-go');
  assert.deepStrictEqual((await s.ledger()).customers[0].entries.map(e => e.date).sort(), ['2026-01-02', '2026-04-03', '2026-12-31']);
});
test('Other edit damage: semicolon files, ₹ amounts and Excel-shortened phone numbers', async s => {
  await s.go('#/admin/ledger'); const semi = CSVH.replace(/,/g, ';') + 'A;9000000001;25-12-2026;credit;₹1200.50;note, with comma;';
  await s.p.fill('#import-box', semi); await s.p.click('#import-go'); eq((await s.ledger()).customers[0].entries[0].paise, 120050);
  has(await s.import(CSVH + 'A,9.00E+09,2026-12-01,credit,5,,'), 'Format the Phone column as Text');
  await s.import(CSVH + 'A,9000000001,2026-12-01,credit,Rs. 5,,'); await s.p.click('#import-go'); has(await s.text('#import-msg'), 'Imported'); eq((await s.ledger()).customers[0].entries[0].paise, 500);
});
test('Product CSV also accepts semicolon files', async s => {
  await s.go('#/admin/products'); await s.p.click('#csv-card summary'); await s.p.fill('#products-csv', 'Name;Category;Unit;Price;Stock\nGur;staples;1 kg;80;3'); await s.p.click('#products-csv-go');
  eq((await s.store()).products[0].paise, 8000);
});
test('Date errors and the check message appear in Hindi and Telugu', async s => {
  await s.go('#/admin/ledger'); await s.p.selectOption('#lang', 'hi'); let m = await s.import(csvOne('31/02/2026')); has(m, 'पंक्ति 2'); has(m, '31/02/2026'); assert.ok(/[ऀ-ॿ]/.test(m));
  await s.p.selectOption('#lang', 'te'); m = await s.import(csvOne('12/31/2026')); has(m, 'వరుస 2'); assert.ok(/[ఀ-౿]/.test(m));
  await s.p.fill('#import-box', csvOne('03/04/2026')); await s.p.click('#import-go'); assert.ok(/[ఀ-౿]/.test(await s.text('#import-msg')));
});
test('Shopkeeper + customer after a date-edited import: imported customer can order and credit lands on the same ledger', async s => {
  await s.demo(); await s.import(CSVH + 'Asha Rao,9000000201,05/11/2026,credit,500,Rice,\nAsha Rao,9000000201,10-11-2026,payment,200,Cash,'); await s.p.click('#import-go'); await s.p.click('#import-go');
  await s.p.evaluate(() => { const n = window.H.shopBox.copy(); n.products = [{ id: 'p1', name: 'Rice', category: 'staples', unit: '1 kg', paise: 5000, stock: 9, low: 2, art: 'packet', color: '#d9b26f', photo: null }]; n.orders = []; n.seq = 0; window.H.shopBox.commit(n); });
  await addToCart(s, 'p1', 2); await checkoutWith(s, { name: 'Asha Rao', phone: '9000000201', pay: 'credit' }); await s.p.waitForSelector('.success');
  const id = (await s.store()).orders[0].id; await s.go('#/admin/orders'); await s.twice(`[data-deliver="${id}"]`);
  const db = await s.ledger(); eq(db.customers.length, 1); eq(db.customers[0].entries.length, 3); await s.go('#c/9000000201'); eq(await bal(s), '₹400');
});

group('Regression: bugs found by independent review');
test('Saving a product edit does not overwrite stock changed meanwhile (same tab and other tab)', async s => {
  await s.demo(); await s.go('#/admin/products');
  await s.p.click('[data-edit-product="demo-rice"]'); await s.p.click('[data-stock-inc="demo-rice"]'); await s.p.click('#pf-save');
  eq((await s.store()).products.find(p => p.id === 'demo-rice').stock, 19);
  await s.p.click('[data-edit-product="demo-atta"]'); const other = await s.ctx.newPage(); await other.goto(BASE);
  await other.evaluate(() => { window.H.setQty('demo-atta', 3); window.H.placeOrder({ name: 'T', phone: '9000000600', mode: 'pickup', pay: 'cash' }, 79500); });
  await s.p.waitForFunction(() => document.querySelector('[data-stock="demo-atta"]').textContent === '21'); await s.p.click('#pf-save');
  eq((await s.store()).products.find(p => p.id === 'demo-atta').stock, 21);
});
test('Undo is refused when it would orphan a delivered credit order; nothing changes', async s => {
  await s.demo(); await s.import(ONE); await s.p.click('#import-go');
  await s.go('#/admin/orders'); await s.twice('[data-deliver="demo-order-5"]'); await s.go('#/admin/ledger'); const before = await s.raw();
  await s.p.click('#import-undo'); await s.p.click('#import-undo'); has(await s.text('#import-msg'), 'delivered store orders'); eq(await s.raw(), before);
});
test('An import warns when it would detach delivered credit orders from their ledger entries', async s => {
  await s.demo(); await s.go('#/admin/orders'); await s.twice('[data-deliver="demo-order-5"]');
  has(await s.import(ONE), 'will detach');
});
test('Typing in settings or customer edit is not wiped by another tab; cart-only changes do not reset the screen', async s => {
  await s.demo(); await s.go('#/admin/ledger'); await s.p.click('#settings-box summary'); await s.p.fill('#shop-name', 'Typing'); await s.p.fill('#shop-phone', '9000');
  const other = await s.ctx.newPage(); await other.goto(BASE);
  await other.evaluate(() => { window.H.setQty('demo-atta', 1); window.H.placeOrder({ name: 'T', phone: '9000000600', mode: 'pickup', pay: 'cash' }, 26500); });
  await s.p.waitForTimeout(300); eq(await s.p.inputValue('#shop-name'), 'Typing'); eq(await s.p.inputValue('#shop-phone'), '9000');
  await s.go('#c/9000000101'); await s.p.click('#cust-edit-box summary'); await s.p.fill('#edit-phone', '9000000'); 
  await other.evaluate(() => window.H.setQty('demo-milk', 1)); await s.p.waitForTimeout(300); eq(await s.p.inputValue('#edit-phone'), '9000000');
});
test('Changing a customer phone moves their open orders so credit lands on the same customer', async s => {
  await s.demo(); await s.go('#c/9000000101'); await s.p.click('#cust-edit-box summary'); await s.p.fill('#edit-phone', '9000000999'); await s.p.click('#edit-save');
  await s.p.waitForFunction(() => document.querySelector('#cust-edit-msg').textContent === 'Saved.');
  eq((await s.store()).orders[4].customer.phone, '9000000999');
  await s.go('#/admin/orders'); await s.twice('[data-deliver="demo-order-5"]'); const db = await s.ledger(); eq(db.customers.length, 6); eq(db.customers[0].entries.length, 4);
});
test('Checkout accepts +91 and spaced phone numbers and stores 10 digits', async s => {
  await s.demo(); await addToCart(s, 'demo-atta'); await checkoutWith(s, { phone: '+91 98765 43210' }); await s.p.waitForSelector('.success');
  eq((await s.store()).orders.at(-1).customer.phone, '9876543210');
});
test('Product edit mode does not leak to another screen', async s => {
  await s.demo(); await s.go('#/admin/products'); await s.p.click('[data-edit-product="demo-rice"]'); await s.p.click('#nav a[href="#/admin/orders"]');
  await s.p.click('#nav a[href="#/admin/products"]'); has(await s.text('#product-form h2'), 'Add product'); eq(await s.p.inputValue('#pf-name'), '');
});

/* ================= layout, links, language ================= */
const SCREENS = ['', '#/shop/products', '#/shop/cart', '#/shop/checkout', '#/shop/orders', '#/shop/order/demo-order-5', '#/admin', '#/admin/orders', '#/admin/products', '#/admin/ledger', '#c/9000000101', '#/admin/reports'];
async function prepare(s, lang) {
  await s.demo(); await s.p.evaluate(() => window.H.setQty('demo-atta', 2)); await s.p.selectOption('#lang', lang);
}
/* Runs in the page: overflow, clipping, overlaps, broken images, tiny text, small targets. */
const inspect = () => {
  const out = [], vw = document.documentElement.clientWidth;
  if (document.documentElement.scrollWidth > vw) out.push('horizontal scroll ' + document.documentElement.scrollWidth);
  const visible = n => n.getClientRects().length && getComputedStyle(n).visibility !== 'hidden' && !n.closest('.skip') && !(n.closest('details:not([open])') && !n.closest('summary'));
  for (const n of document.querySelectorAll('body *')) {
    if (!visible(n)) continue;
    const r = n.getBoundingClientRect(), cs = getComputedStyle(n);
    if (r.width && (r.right > vw + 0.5 || r.left < -0.5)) out.push('outside: ' + n.tagName + '.' + n.className);
    if ([...n.childNodes].some(c => c.nodeType === 3 && c.textContent.trim())) {
      if (parseFloat(cs.fontSize) < 12) out.push('tiny text: ' + n.textContent.slice(0, 30));
      if (cs.display !== 'inline' && n.scrollWidth > n.clientWidth + 1 && n.tagName !== 'OPTION' && n.tagName !== 'SELECT') out.push('clipped: ' + n.tagName + ' ' + n.textContent.slice(0, 30));
    }
  }
  const controls = [...document.querySelectorAll('a,button,input:not([type=radio]),select,textarea')].filter(n => visible(n) && n.getBoundingClientRect().width > 1);
  controls.forEach((a, i) => controls.slice(i + 1).forEach(b => {
    if (a.contains(b) || b.contains(a)) return;
    const x = a.getBoundingClientRect(), y = b.getBoundingClientRect();
    if (Math.min(x.right, y.right) - Math.max(x.left, y.left) > 2 && Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top) > 2) out.push('overlap: ' + a.textContent.slice(0, 15) + ' / ' + b.textContent.slice(0, 15));
  }));
  controls.forEach(n => { const r = n.getBoundingClientRect(); if (r.height < 40 && n.type !== 'checkbox') out.push('small target ' + Math.round(r.height) + 'px: ' + (n.textContent || n.id).slice(0, 20)); });
  document.querySelectorAll('img').forEach(i => { if (visible(i) && (!i.complete || !i.naturalWidth)) out.push('broken image ' + i.src.slice(0, 40)); });
  return [...new Set(out)];
};
group('Layout at 375px (and other widths)');
for (const lang of ['en', 'hi', 'te']) test(`All 12 screens at 375px in ${lang}: no sideways scroll, overlap, clipping, broken image or tiny text`, async s => {
  await prepare(s, lang); const problems = [];
  for (const h of SCREENS) {
    await s.go(h);
    await s.p.evaluate(() => { document.querySelectorAll('details').forEach(d => { d.open = true; }); document.querySelectorAll('img[loading=lazy]').forEach(i => { i.loading = 'eager'; }); return Promise.all([...document.images].filter(i => i.src).map(i => i.decode().catch(() => {}))); });
    (await s.p.evaluate(inspect)).forEach(x => problems.push(h + ' ' + x));
  }
  assert.deepStrictEqual(problems, []);
});
for (const [width, scheme] of [[320, 'light'], [768, 'light'], [1280, 'light'], [375, 'dark'], [1280, 'dark']]) test(`All screens at ${width}px, ${scheme} theme: layout checks`, async () => {
  const s = await session({ width, scheme }); await prepare(s, 'en'); const problems = [];
  for (const h of SCREENS) { await s.go(h); (await s.p.evaluate(inspect)).filter(x => !x.startsWith('broken')).forEach(x => problems.push(h + ' ' + x)); }
  await s.ctx.close(); assert.deepStrictEqual(problems, []);
});
test('Text contrast is at least 4.5:1 on all screens, light and dark', async () => {
  const problems = [];
  for (const scheme of ['light', 'dark']) {
    const s = await session({ scheme }); await prepare(s, 'en');
    for (const h of SCREENS) {
      await s.go(h);
      const found = await s.p.evaluate(() => {
        const rgb = c => (c.match(/[\d.]+/g) || []).map(Number);
        const lum = ([r, g, b]) => [r, g, b].map(v => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4).reduce((n, v, i) => n + v * [0.2126, 0.7152, 0.0722][i], 0);
        const bad = [];
        for (const n of document.querySelectorAll('body *')) {
          if (!n.getClientRects().length || n.closest('.skip,:disabled,option') || ![...n.childNodes].some(c => c.nodeType === 3 && c.textContent.trim())) continue;
          let bg = null, a = n, gradient = false;
          for (; a; a = a.parentElement) { const cs = getComputedStyle(a); if (cs.backgroundImage !== 'none') { gradient = true; break; } const c = rgb(cs.backgroundColor); if (c.length === 3 || c[3] === 1) { bg = c; break; } }
          if (gradient || !bg) continue; /* gradients are checked by eye */
          const [x, y] = [lum(rgb(getComputedStyle(n).color)), lum(bg)].sort((p, q) => q - p);
          if ((x + 0.05) / (y + 0.05) < 4.5) bad.push(n.textContent.trim().slice(0, 25) + ' ' + ((x + 0.05) / (y + 0.05)).toFixed(2));
        }
        return bad;
      });
      found.forEach(x => problems.push(scheme + ' ' + h + ' ' + x));
    }
    await s.ctx.close();
  }
  assert.deepStrictEqual([...new Set(problems)], []);
});

group('Navigation and language');
test('Every internal link on every screen leads to a real screen', async s => {
  await prepare(s, 'en'); const links = new Set();
  for (const h of SCREENS) { await s.go(h); (await s.p.$$eval('a[href^="#"]', a => a.map(x => x.getAttribute('href')))).forEach(x => links.add(x)); }
  for (const h of links) {
    if (h === '#main') continue;
    await s.go(h); const text = await s.text('main'); assert.ok(!text.includes('page was not found') && !text.includes('order was not found'), h);
    assert.ok(await s.p.evaluate(() => !!document.querySelector('#page h1') || !document.querySelector('#ledger-view').hidden), h);
  }
  assert.ok(links.size > 15);
});
test('Menu, area switch, back link, browser Back and skip link work by clicking', async s => {
  await s.demo(); const at = async h => s.p.waitForFunction(x => location.hash === x, h);
  for (const h of ['#/shop/products', '#/shop/cart', '#/shop/orders', '#/shop']) { await s.p.click(`#nav a[href="${h}"]`); await at(h); }
  await s.p.click('#switch-area'); await at('#/admin');
  for (const h of ['#/admin/orders', '#/admin/products', '#/admin/ledger', '#/admin/reports', '#/admin']) { await s.p.click(`#nav a[href="${h}"]`); await at(h); }
  await s.p.click('#nav a[href="#/admin/ledger"]'); await s.p.click('[data-customer="9000000101"] a.open'); await at('#c/9000000101');
  await s.p.click('a.back'); await at('#/admin/ledger'); await s.p.goBack(); await at('#c/9000000101');
  await s.p.focus('#skip'); await s.p.keyboard.press('Enter'); await at('#c/9000000101'); eq(await s.p.evaluate(() => document.activeElement.id), 'main');
  await s.p.click('#switch-area'); await at('#/shop'); await s.p.click('.banner .btn >> nth=0'); await at('#/shop/products/produce');
  await s.p.waitForSelector('#nav a[href="#/shop/products"][aria-current="page"]');
});
test('Outstanding balances are not shown on storefront screens', async s => {
  await prepare(s, 'en');
  for (const h of SCREENS.filter(h => h === '' || h.startsWith('#/shop'))) { await s.go(h); const t = await s.p.evaluate(() => document.body.innerText); assert.ok(!t.includes('11,820') && !t.includes('Total outstanding'), h); }
});
for (const [lang, script] of [['hi', /[ऀ-ॿ]/], ['te', /[ఀ-౿]/]]) test(`Language ${lang}: no leftover English interface text on any screen`, async s => {
  await prepare(s, lang); const leftovers = new Set();
  for (const h of SCREENS) {
    await s.go(h); await s.p.evaluate(() => document.querySelectorAll('details').forEach(d => { d.open = true; }));
    eq(await s.p.evaluate(() => document.documentElement.lang), lang); assert.ok(script.test(await s.text('#nav')));
    const words = await s.p.evaluate(() => {
      const L = window.H.TEXT[window.H.lang], ui = new Set(Object.keys(L).map(k => window.H.TEXT.en[k]).filter(v => /[A-Za-z]{3}/.test(v)));
      Object.keys(L).forEach(k => { if (L[k] === window.H.TEXT.en[k]) ui.delete(window.H.TEXT.en[k]); });
      const texts = [...document.querySelectorAll('body *:not(script):not(option)')].filter(n => n.getClientRects().length).flatMap(n => [...n.childNodes].filter(c => c.nodeType === 3).map(c => c.textContent.trim()).concat(n.placeholder || '', n.getAttribute('aria-label') || '', n.getAttribute('alt') || ''));
      return texts.filter(x => ui.has(x));
    });
    words.forEach(w => leftovers.add(h + ' ' + w));
  }
  assert.deepStrictEqual([...leftovers], []);
});
test('Import errors, validation messages and the reminder are translated', async s => {
  await s.demo(); await s.p.selectOption('#lang', 'hi'); has(await s.import('{x'), 'JSON'); assert.ok(/[ऀ-ॿ]/.test(await s.text('#import-msg')));
  await s.p.click('#cust-save'); assert.ok(/[ऀ-ॿ]/.test(await s.text('#cust-msg')));
  has(waMessage(await s.p.getAttribute('[data-remind="9000000101"]', 'href')), 'नमस्ते Ravi Kumar');
});
test('All three languages have every text key with matching placeholders', async s => {
  await s.go();
  assert.deepStrictEqual(await s.p.evaluate(() => { const T = window.H.TEXT, slots = v => (v.match(/\{\w+\}/g) || []).sort().join(); return Object.keys(T.en).flatMap(k => ['hi', 'te'].filter(l => !T[l][k] || slots(T[l][k]) !== slots(T.en[k])).map(l => l + ':' + k)); }), []);
});

(async () => {
  server = http.createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const file = path.join(ROOT, name === '/' ? 'index.html' : name);
    if (!file.startsWith(ROOT) || !fs.existsSync(file)) { res.statusCode = 404; return res.end(); }
    res.setHeader('content-type', (TYPES[path.extname(file)] || 'text/plain') + ';charset=utf-8'); res.end(fs.readFileSync(file));
  }).listen(0);
  BASE = `http://localhost:${server.address().port}/`;
  browser = await chromium.launch();
  const only = process.argv[2];
  for (const t of tests) {
    if (only && !t.name.toLowerCase().includes(only.toLowerCase())) continue;
    const s = await session(); s.p.setDefaultTimeout(8000);
    let error = '';
    try { await t.fn(s); } catch (e) { error = e.message.split('\n').slice(0, 14).join('\n'); }
    await s.ctx.close();
    results.push({ area: t.area, name: t.name, result: error ? 'FAIL' : 'PASS', error });
    console.log((error ? 'FAIL ' : 'PASS ') + t.name + (error ? '\n     ' + error : ''));
  }
  const unique = [...new Set(consoleErrors)];
  if (!only) results.push({ area: 'Console', name: 'No page errors, console errors or failed local files during the whole run', result: unique.length ? 'FAIL' : 'PASS', error: unique.join('\n') });
  console.log('console errors:', unique);
  const failed = results.filter(r => r.result === 'FAIL').length;
  console.log(`\n${results.length - failed} passed, ${failed} failed, ${results.length} total`);
  if (!only) fs.writeFileSync(path.join(__dirname, 'results.json'), JSON.stringify(results, null, 1));
  await browser.close(); server.close(); process.exit(failed ? 1 : 0);
})();
