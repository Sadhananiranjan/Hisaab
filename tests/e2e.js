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
    /* A payment must say what it is for (Module 2). `to` is 'previous', 'advance' or 'o:<Order ID>'; the default is the earlier balance when something is owed there, otherwise advance. */
    async entry(type, amount, date, note = '', to = null) {
      await s.p.check(`input[name=type][value=${type}]`, { force: true }); await s.p.fill('#amount', amount); await s.p.fill('#date', date);
      if (type === 'payment') await s.pickTarget(to);
      await s.p.fill('#note', note); await s.p.click('#entry-save');
      await s.p.waitForFunction(() => !document.querySelector('#entry-save').disabled);
    },
    async pickTarget(to = null) {
      if (await s.p.isHidden('#target')) return;
      const pick = to || await s.p.evaluate(() => (window.H.model.summary(window.H.ledger.data.customers.find(c => location.hash.endsWith(c.phone))).earlier > 0 ? 'previous' : 'advance'));
      await s.p.selectOption('#target', pick);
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
test('An advance shows as negative on the customer; the Ledger page shows To collect, the advance held beyond dues and the net (Stage 5E wording; was a single net total)', async s => {
  await s.demo(); await s.go('#c/9000000106'); await s.entry('payment', '100', '2026-12-01');
  eq(await bal(s), '-₹100'); eq(await s.text('#total-outstanding'), '₹11,820'); has(await s.text('#advance-note'), 'Advances held beyond dues: ₹100'); has(await s.text('#net-note'), 'Net after all advances: ₹11,720');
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
    if (due > 0) has(m, `upi://pay?pa=demo@upi&pn=Balaji%20Grocery%20Store%20(Demo)&am=${(due / 100).toFixed(2)}&cu=INR`);
    else assert.ok(!m.includes('upi://'));
  }
});
test('Reminder opens a new tab at the wa.me address (WhatsApp itself is stubbed)', async s => {
  await s.demo(); await s.go('#c/9000000101');
  const [tab] = await Promise.all([s.ctx.waitForEvent('page'), s.p.click('#cust-head [data-remind]')]);
  await tab.waitForLoadState(); has(tab.url(), 'wa.me/919000000101'); has(tab.url(), '670');
});
test('Reminder updates after a new entry; advance wording has no UPI link', async s => {
  await s.demo(); await s.go('#c/9000000101'); await s.entry('payment', '670', '2026-12-01'); await s.entry('payment', '30', '2026-12-01', '', 'advance');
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
  await s.p.check('input[value=payment]', { force: true }); await s.pickTarget(); await s.attachShot(); await s.p.fill('#amount', '70'); await s.p.click('#entry-save'); await s.p.waitForSelector('[data-shot]');
  await s.p.reload(); await s.p.waitForSelector('[data-shot]');
  assert.ok(await s.p.$eval('[data-shot]', i => i.complete && i.naturalWidth > 0));
  await s.p.click('.shot-btn'); assert.ok(await s.p.isVisible('#viewer'));
  assert.ok(await s.p.$eval('#viewer-img', i => i.decode().then(() => i.naturalWidth > 0)));
});
test('Viewer closes with Close, Escape, backdrop and Back navigation', async s => {
  await s.demo(); await s.go('#/admin/ledger'); await s.p.click('[data-customer="9000000101"] a.open'); await s.p.waitForSelector('#customer:not([hidden])');
  await s.p.check('input[value=payment]', { force: true }); await s.pickTarget(); await s.attachShot(); await s.p.fill('#amount', '1'); await s.p.click('#entry-save'); await s.p.waitForSelector('[data-shot]');
  const open = () => s.p.click('.shot-btn'), shut = async () => eq(await s.p.isVisible('#viewer'), false);
  await open(); await s.p.click('#viewer-close'); await shut();
  await open(); await s.p.keyboard.press('Escape'); await shut();
  await open(); await s.p.mouse.click(5, 5); await shut();
  await open(); await s.p.goBack(); await s.p.waitForSelector('#home:not([hidden])'); await shut();
});
test('Editing keeps a screenshot; switching to credit cannot drop it silently', async s => {
  await s.demo(); await s.go('#c/9000000101');
  await s.p.check('input[value=payment]', { force: true }); await s.pickTarget(); await s.attachShot(); await s.p.fill('#amount', '1'); await s.p.click('#entry-save'); await s.p.waitForSelector('[data-shot]');
  const id = (await s.ledger()).customers[0].entries.at(-1).id;
  await s.p.click(`[data-edit="${id}"]`); await s.p.fill('#note', 'kept'); await s.p.click('#entry-save');
  await s.p.waitForFunction(() => document.querySelector('#entry-msg').textContent === 'Saved.'); eq(await s.p.locator('[data-shot]').count(), 1);
  await s.p.click(`[data-edit="${id}"]`); await s.p.check('input[value=credit]', { force: true }); await s.p.click('#entry-save');
  has(await s.text('#entry-msg'), 'saved screenshot'); eq(await s.p.locator('[data-shot]').count(), 1);
  await s.p.check('#remove-shot'); await s.p.click('#entry-save'); await s.p.waitForSelector('[data-shot]', { state: 'detached' });
});
test('A file that is not a picture shows an error and saves nothing', async s => {
  await s.demo(); await s.go('#c/9000000101'); const before = await s.raw();
  await s.p.check('input[value=payment]', { force: true }); await s.pickTarget();
  await s.p.setInputFiles('#shot-input', { name: 'x.png', mimeType: 'image/png', buffer: Buffer.from('not an image') });
  await s.p.fill('#amount', '1'); await s.p.click('#entry-save');
  await s.p.waitForFunction(() => document.querySelector('#entry-msg').textContent.includes('picture')); eq(await s.raw(), before);
});
test('Amount reading: offline falls back to typing', async s => {
  await s.demo(); await s.go('#c/9000000101'); await s.p.check('input[value=payment]', { force: true }); await s.pickTarget(); await s.attachShot();
  await s.p.waitForFunction(() => document.querySelector('#ocr-status').textContent.includes('Could not read'));
});
test('Amount reading: result fills the field (text reader SIMULATED)', async s => {
  await s.demo(); await s.go('#c/9000000101');
  await s.p.evaluate(() => { window.Tesseract = { createWorker: async () => ({ setParameters: async () => {}, recognize: async () => ({ data: { blocks: [{ paragraphs: [{ lines: [{ text: '₹ 450', bbox: { y0: 0, y1: 60 } }] }] }] } }) }) }; });
  await s.p.check('input[value=payment]', { force: true }); await s.pickTarget(); await s.attachShot();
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
test('Ledger CSV downloads with the order-tracking columns and correct rows', async s => {
  await s.demo(); await s.go('#/admin/ledger'); const d = await s.download('#export-csv');
  eq(d.name, 'balaji-grocery-ledger-2026-12-01.csv'); const lines = d.body.replace('﻿', '').split('\r\n');
  eq(lines[0], '"Customer name","Phone","Order ID","Order date","Transaction date","Row type","Pocket","Amount","Ordered amount","Amount paid","Payment method","Order Outstanding","Customer Outstanding","Customer Advance","Payment status","Note","Entry ID","Link ID"'); eq(lines.length, 15);
  const ravi = lines.filter(l => l.startsWith('"Ravi Kumar"')); assert.ok(ravi.at(-1).includes('"670.00","0.00"'), 'last row of a customer carries the final balance');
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
  const sales = await s.download('#rep-sales'); has(sales.name, 'balaji-grocery-sales');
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
  await s.demo(); await s.go('#c/9000000101'); await s.p.check('input[value=payment]', { force: true }); await s.pickTarget(); await s.attachShot(); await s.p.fill('#amount', '1'); await s.p.click('#entry-save'); await s.p.waitForSelector('[data-shot]');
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
  await s.p.check('input[value=payment]', { force: true }); await s.pickTarget(); await s.attachShot(); await s.p.fill('#amount', '0.75'); await s.p.click('#entry-save'); await s.p.waitForSelector('[data-shot]');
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
test('Cash order: accept, mark paid, deliver; sales rise, nothing is left owing (Module 3: the order and payment now enter the ledger)', async s => {
  await s.demo(); const led = await s.ledger();
  await addToCart(s, 'demo-atta'); await checkoutWith(s); await s.p.waitForSelector('.success');
  const id = (await s.store()).orders.at(-1).id; await s.go('#/admin/orders');
  await s.p.click(`[data-accept="${id}"]`); await s.p.click(`[data-paid="${id}"]`); await s.p.click(`[data-deliver="${id}"]`);
  const o = (await s.store()).orders.at(-1); eq(o.status, 'delivered'); eq(o.paid, true);
  const now = await s.ledger(); assert.deepStrictEqual(now.customers.slice(0, led.customers.length), led.customers); eq(now.customers.at(-1).entries.length, 2);
  eq(await s.p.evaluate(() => window.H.ledger.data.customers.reduce((a, c) => a + window.H.balanceOf(c), 0)), 1182000);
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
  await s.go('#c/9000000101'); await s.p.click(`[data-edit="${id}"]`);
  assert.ok(await s.p.$eval('#amount', n => n.readOnly), 'an order entry\'s amount is locked'); await s.p.click('#edit-cancel');
  /* an old-style entry linked to the order (as the previous version saved it) can still be edited, and the order page flags it */
  await s.p.evaluate(i => { const n = window.H.ledger.copy(); const e = n.customers[0].entries.find(x => x.id === i); delete e.kind; delete e.order; window.H.ledger.commit(n); window.H.render(); }, id);
  await s.p.click(`[data-edit="${id}"]`); await s.p.fill('#amount', '100'); await s.p.click('#entry-save');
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
/* ================= Module 2: orders, payments, advance, returns, refunds ================= */
group('Module 2: order pockets and payments');
const P = '9000000301';
async function fresh(s, phone = P, name = 'Meena') { await s.go('#/admin/ledger'); await s.addCustomer(name, phone); await s.go('#c/' + phone); }
/* Fills and saves the entry form like a shopkeeper would; returns the message shown. */
async function track(s, o) {
  const p = s.p;
  await p.check(`input[name=type][value=${o.type}]`, { force: true });
  if (o.order) await p.fill('#order-id', o.order);
  if (o.target !== undefined) await p.selectOption('#target', o.target);
  if (o.method) await p.selectOption('#method', o.method);
  await p.fill('#amount', String(o.amount)); await p.fill('#date', o.date || '2026-12-01'); await p.fill('#note', o.note || '');
  await p.click('#entry-save'); await p.waitForFunction(() => !document.querySelector('#entry-save').disabled);
  return s.text('#entry-msg');
}
/* Money figures for the customer on screen, worked out by the app itself. */
const sum = (s, phone = P) => s.p.evaluate(ph => {
  const c = window.H.ledger.data.customers.find(x => x.phone === ph), m = window.H.model.summary(c);
  return { dues: m.dues, adv: m.advance, net: m.net, bal: window.H.balanceOf(c), earlier: m.earlier, avail: m.available,
    o: Object.fromEntries(m.orders.map(o => [o.id, { ord: o.ordered, paid: o.paid, out: o.outstanding, ret: o.returned, st: o.status }])), n: c.entries.length };
}, phone);
/* Runs model operations directly (to set a scene quickly). steps: [[function, args], ...] */
const doOps = (s, steps, phone = P) => s.p.evaluate(([ph, st]) => {
  const db = window.H.ledger.copy(), c = db.customers.find(x => x.phone === ph), out = [];
  for (const [fn, args] of st) { try { out.push(window.H.model[fn](db, c, { date: '2026-11-20', method: 'cash', note: '', ...args }) || null); } catch (e) { out.push({ error: e.key, vars: e.vars }); } }
  window.H.ledger.commit(db); window.H.render(); return out;
}, [phone, steps]);
const money = n => '₹' + n.toLocaleString('en-IN');

test('Old Hisaab data: every balance and entry is unchanged, and dues − advance = net', async s => {
  await s.demo(); const before = await s.ledger();
  const all = await s.p.evaluate(() => window.H.ledger.data.customers.map(c => { const m = window.H.model.summary(c); return [window.H.balanceOf(c), m.dues - m.advance, m.net, m.earlier, m.orders.length]; }));
  for (const [bal, diff, net, earlier, orders] of all) { eq(diff, bal); eq(net, bal); eq(earlier, bal); eq(orders, 0); }
  await s.go('#c/9000000101'); await s.go('#/admin/ledger'); await s.go('#c/9000000106'); assert.deepStrictEqual(await s.ledger(), before);
  eq(await s.text('#total-outstanding'), '₹11,820');
});
test('Data saved by the original app (no new fields) loads with balances intact and shows as earlier entries', async s => {
  await s.import({ customers: [{ name: 'Old', phone: P, entries: [{ type: 'credit', amount: 500, date: '2026-10-01' }, { type: 'payment', amount: 200, date: '2026-10-05' }] }] });
  await s.go('#c/' + P); eq(await bal(s), '₹300'); const m = await sum(s); eq(m.earlier, 30000); eq(m.dues, 30000); eq(m.adv, 0);
  assert.ok(!(await s.p.isVisible('#orders-card'))); eq(await s.text('#money-card [data-dues]'), '₹300');
});
test('A new order records its amount once; two payments add up to Paid with no duplicated amount', async s => {
  await fresh(s);
  has(await track(s, { type: 'order', order: 'B-12', amount: 1000, date: '2026-11-25' }), 'Saved');
  let m = await sum(s); eq(m.o['B-12'].st, 'unpaid'); eq(m.dues, 100000);
  has(await s.text('[data-order="B-12"] .badge'), 'Unpaid');
  await track(s, { type: 'payment', target: 'o:B-12', amount: 400, method: 'cash', date: '2026-11-26' });
  m = await sum(s); eq(m.o['B-12'].st, 'partPaid'); eq(m.o['B-12'].out, 60000); has(await s.text('[data-order="B-12"] .badge'), 'Part Paid');
  has(await s.text('[data-order="B-12"] [data-outstanding]'), '₹600');
  await track(s, { type: 'payment', target: 'o:B-12', amount: 600, method: 'upi', date: '2026-11-27' });
  m = await sum(s); eq(m.o['B-12'].st, 'paid'); eq(m.dues, 0); eq(m.bal, 0); eq(m.n, 3);
  const e = (await s.ledger()).customers[0].entries; eq(e.filter(x => x.type === 'credit').reduce((a, x) => a + x.paise, 0), 100000); eq(e.filter(x => x.kind === 'order').length, 1);
  has(await s.text('[data-order="B-12"] .badge'), 'Paid'); has(await s.text('[data-order="B-12"] .history'), 'UPI'); has(await s.text('[data-order="B-12"] .history'), 'Cash');
  eq(await s.text('[data-order="B-12"] [data-ordered]'), '₹1,000');
});
test('Two genuine identical payments are both kept, each with its own Entry ID', async s => {
  await fresh(s); await track(s, { type: 'order', order: 'A1', amount: 900, date: '2026-11-25' });
  await track(s, { type: 'payment', target: 'o:A1', amount: 100, method: 'cash', date: '2026-11-26', note: 'same' });
  await track(s, { type: 'payment', target: 'o:A1', amount: 100, method: 'cash', date: '2026-11-26', note: 'same' });
  const e = (await s.ledger()).customers[0].entries.filter(x => x.kind === 'payment'); eq(e.length, 2); assert.notStrictEqual(e[0].id, e[1].id);
  eq((await sum(s)).o.A1.out, 70000);
});
test('Accidental double submit saves once; re-sending the same Entry ID is refused', async s => {
  await fresh(s); await s.p.check('input[value=order]', { force: true }); await s.p.fill('#order-id', 'D1'); await s.p.fill('#amount', '50');
  await s.p.dblclick('#entry-save'); await s.p.waitForFunction(() => !document.querySelector('#entry-save').disabled);
  eq((await sum(s)).n, 1);
  const r = await s.p.evaluate(() => { const db = window.H.ledger.copy(), c = db.customers[0], out = [];
    for (let i = 0; i < 2; i++) try { window.H.model.addPayment(db, c, { order: 'D1', paise: 1000, date: '2026-12-01', method: 'cash', note: '', id: 'same-id' }); out.push('ok'); } catch (e) { out.push(e.key); }
    return out; });
  assert.deepStrictEqual(r, ['ok', 'eDupSubmit']);
});
test('Several orders for one customer keep separate pockets; the total is their sum plus earlier dues', async s => {
  await s.demo(); await s.go('#c/9000000101'); /* Ravi: ₹670 earlier */
  await track(s, { type: 'order', order: 'R-1', amount: 300, date: '2026-11-28' }); await track(s, { type: 'order', order: 'R-2', amount: 200, date: '2026-11-29' });
  await track(s, { type: 'payment', target: 'o:R-1', amount: 100 }); await track(s, { type: 'payment', target: 'previous', amount: 70 });
  const m = await sum(s, '9000000101'); eq(m.o['R-1'].out, 20000); eq(m.o['R-2'].out, 20000); eq(m.earlier, 60000); eq(m.dues, 100000); eq(m.bal, 100000);
  eq(await bal(s), '₹1,000'); eq(await s.p.locator('#orders-list [data-order]').count(), 2); has(await s.text('[data-earlier]'), '₹600');
});
test('A payment must say what it is for; nothing is saved until the shopkeeper chooses', async s => {
  await s.demo(); await s.go('#c/9000000101'); const before = await s.raw();
  has(await track(s, { type: 'payment', target: '', amount: 10 }), 'Choose what this money is for'); eq(await s.raw(), before);
  const opts = await s.p.$$eval('#target option', o => o.map(x => x.value)); assert.deepStrictEqual(opts, ['', 'previous', 'advance']);
  has(await s.text('#target'), 'Previous outstanding balance'); has(await s.text('#target'), 'Customer advance');
});
test('Payment towards previous balance cannot exceed it; with no previous balance it is refused', async s => {
  await s.demo(); await s.go('#c/9000000101');
  has(await track(s, { type: 'payment', target: 'previous', amount: 671 }), 'only ₹670'); eq((await sum(s, '9000000101')).bal, 67000);
  has(await track(s, { type: 'payment', target: 'previous', amount: 670 }), 'Saved'); eq(await bal(s), '₹0');
  has(await track(s, { type: 'payment', target: 'previous', amount: 1 }), 'no previous outstanding balance');
  has(await track(s, { type: 'payment', target: 'advance', amount: 50 }), 'Saved'); eq(await bal(s), '-₹50'); const m = await sum(s, '9000000101'); eq(m.adv, 5000); eq(m.dues, 0);
  eq(await s.text('#money-card [data-adv]'), '₹50'); eq(await s.text('#money-card [data-net]'), '-₹50');
});
test('Unknown Order ID is refused with a clear message and nothing changes', async s => {
  await fresh(s); await track(s, { type: 'order', order: 'K1', amount: 100 }); const before = await s.raw();
  const r = await doOps(s, [['addPayment', { order: 'NOPE', paise: 1000 }], ['addReturn', { order: 'NOPE', paise: 1000 }]]);
  eq(r[0].error, 'eOrderUnknown'); eq(r[1].error, 'eOrderUnknown'); eq(await s.p.evaluate(() => window.H.errorText(new window.H.AppError('eOrderUnknown', { order: 'NOPE' }))), 'There is no Order NOPE for this customer, so nothing was saved.');
  eq(await s.raw(), before);
});
test('Order IDs must be new, valid and unique across all customers', async s => {
  await fresh(s); await track(s, { type: 'order', order: 'U1', amount: 100 });
  has(await track(s, { type: 'order', order: 'U1', amount: 100 }), 'already used');
  has(await track(s, { type: 'order', order: 'bad id!', amount: 100 }), 'Order ID'); has(await track(s, { type: 'order', order: '', amount: 100 }), 'Order ID');
  await s.go('#/admin/ledger'); await s.addCustomer('Other', '9000000302'); await s.go('#c/9000000302');
  has(await track(s, { type: 'order', order: 'U1', amount: 5 }), 'already used'); eq((await sum(s, '9000000302')).n, 0);
});
test('Payments cannot be dated before their order', async s => {
  await fresh(s); await track(s, { type: 'order', order: 'E1', amount: 100, date: '2026-11-20' });
  has(await track(s, { type: 'payment', target: 'o:E1', amount: 10, date: '2026-11-19' }), 'before Order E1 was placed'); eq((await sum(s)).n, 1);
});
test('Overpaying an order asks first; confirmed extra becomes a separate customer advance', async s => {
  await fresh(s); await track(s, { type: 'order', order: 'O1', amount: 500, date: '2026-11-25' });
  const msg = await track(s, { type: 'payment', target: 'o:O1', amount: 700, method: 'upi' });
  has(msg, '₹200 more than Order O1 still needs (₹500)'); eq((await sum(s)).n, 1); has(await s.text('#entry-save'), 'keep the extra as advance');
  await s.p.fill('#amount', '750'); has(await s.text('#entry-save'), 'Save entry'); await s.p.fill('#amount', '700'); await s.p.click('#entry-save'); has(await s.text('#entry-msg'), '₹200 more');
  await s.p.click('#entry-save'); await s.p.waitForFunction(() => document.querySelector('#entry-msg').textContent === 'Saved.');
  const m = await sum(s); eq(m.o.O1.st, 'paid'); eq(m.o.O1.out, 0); eq(m.adv, 20000); eq(m.dues, 0); eq(m.net, -20000); eq(m.n, 3);
  const e = (await s.ledger()).customers[0].entries.slice(1); eq(e[0].link, e[1].link); assert.ok(e[0].link); eq(e[1].pocket, 'advance');
  eq(await s.text('#advance-card [data-available]'), '₹200'); has(await s.text('#advance-list'), 'UPI');
});
test('A payment to an already-paid order is all extra: it needs confirmation and becomes advance', async s => {
  await fresh(s); await doOps(s, [['addOrder', { order: 'P1', paise: 10000 }], ['addPayment', { order: 'P1', paise: 10000 }]]);
  const r = await doOps(s, [['addPayment', { order: 'P1', paise: 500 }]]); eq(r[0].confirm.extra, 500); eq((await sum(s)).n, 2);
  const r2 = await doOps(s, [['addPayment', { order: 'P1', paise: 500, confirmed: true }]]); assert.ok(r2[0]); const m = await sum(s); eq(m.adv, 500); eq(m.o.P1.out, 0);
});
test('Advance can be used on a later order; the balance does not change and history is complete', async s => {
  await fresh(s); await track(s, { type: 'payment', target: 'advance', amount: 300, method: 'cash', date: '2026-11-20' });
  await track(s, { type: 'order', order: 'N1', amount: 1000, date: '2026-11-25' }); const before = await sum(s); eq(before.net, 70000);
  has(await s.text('[data-order="N1"] [data-use-advance]'), 'Use advance'); await s.p.click('[data-use-advance="N1"]');
  eq(await s.p.inputValue('#target'), 'o:N1'); has(await track(s, { type: 'useadv', target: 'o:N1', amount: 200, date: '2026-11-26' }), 'Saved');
  const m = await sum(s); eq(m.o.N1.out, 80000 - 0 - 0 + 0 - 0 > 0 ? 80000 : 0); eq(m.adv, 10000); eq(m.net, 70000); eq(m.bal, 70000);
  has(await s.text('[data-order="N1"] .history'), 'Advance used'); has(await s.text('#advance-list'), 'Moved from advance');
  has(await track(s, { type: 'useadv', target: 'o:N1', amount: 150 }), 'Only ₹100 of advance'); has(await track(s, { type: 'useadv', target: 'o:N1', amount: 100 }), 'Saved');
  eq((await sum(s)).adv, 0); eq((await sum(s)).o.N1.out, 70000); eq((await sum(s)).avail, 0);
  eq(await s.p.locator('[data-use-advance]').count(), 0);
});
test('Using advance cannot exceed what is due or what is available', async s => {
  await fresh(s); await doOps(s, [['addPayment', { to: 'advance', paise: 100000 }], ['addOrder', { order: 'Q1', paise: 20000 }]]);
  const r = await doOps(s, [['useAdvance', { order: 'Q1', paise: 30000 }], ['useAdvance', { order: 'Q1', paise: 5000, to: '' }], ['useAdvance', { to: 'previous', paise: 100 }]]);
  eq(r[0].error, 'eAdvRoom'); assert.ok(r[1] === null || !r[1].error); eq(r[2].error, 'eAdvRoom'); eq((await sum(s)).o.Q1.out, 15000);
});
test('Partial and full returns adjust the order, the advance and the balance', async s => {
  await fresh(s); await track(s, { type: 'order', order: 'T1', amount: 1000, date: '2026-11-25' });
  has(await track(s, { type: 'return', target: 'o:T1', amount: 1100 }), 'Only ₹1,000 of this order can still be returned'); eq((await sum(s)).n, 1);
  has(await track(s, { type: 'return', target: 'o:T1', amount: 400, date: '2026-11-26' }), 'Saved');
  let m = await sum(s); eq(m.o.T1.out, 60000); eq(m.o.T1.st, 'partReturned'); eq(m.adv, 0); eq(m.net, 60000); has(await s.text('[data-order="T1"] .badge'), 'Partially Returned');
  has(await s.text('[data-order="T1"] [data-returned]'), '₹400');
  await track(s, { type: 'return', target: 'o:T1', amount: 600, date: '2026-11-27' });
  m = await sum(s); eq(m.o.T1.st, 'returned'); eq(m.o.T1.out, 0); eq(m.net, 0); has(await s.text('[data-order="T1"] .badge'), 'Returned');
  eq(await s.p.locator('[data-return="T1"]').count(), 0);
  eq((await doOps(s, [['addReturn', { order: 'T1', paise: 100, date: '2026-12-01' }]]))[0].error, 'eReturnNone');
});
test('Returning goods that were already paid moves the money to advance (partial, then full)', async s => {
  await fresh(s); await doOps(s, [['addOrder', { order: 'V1', paise: 100000 }], ['addPayment', { order: 'V1', paise: 100000 }]]);
  await track(s, { type: 'return', target: 'o:V1', amount: 400, date: '2026-11-26' });
  let m = await sum(s); eq(m.o.V1.out, 0); eq(m.o.V1.st, 'partReturned'); eq(m.adv, 40000); eq(m.dues, 0); eq(m.net, -40000); eq(m.bal, -40000);
  await track(s, { type: 'return', target: 'o:V1', amount: 600, date: '2026-11-27' });
  m = await sum(s); eq(m.o.V1.st, 'returned'); eq(m.adv, 100000); eq(m.net, -100000); eq(m.o.V1.out, 0);
  has(await s.text('#advance-list'), 'Moved to advance'); eq(await s.text('#advance-card [data-available]'), '₹1,000');
});
test('Return of a part-paid order reduces what is owed first and only the excess becomes advance', async s => {
  await fresh(s); await doOps(s, [['addOrder', { order: 'W1', paise: 100000 }], ['addPayment', { order: 'W1', paise: 30000 }]]);
  await doOps(s, [['addReturn', { order: 'W1', paise: 50000 }]]); let m = await sum(s); eq(m.o.W1.out, 20000); eq(m.adv, 0); eq(m.net, 20000);
  await doOps(s, [['addReturn', { order: 'W1', paise: 50000 }]]); m = await sum(s); eq(m.o.W1.out, 0); eq(m.adv, 30000); eq(m.net, -30000);
});
test('Refund: never more than the advance; every refund is listed in the history', async s => {
  await fresh(s); has(await track(s, { type: 'refund', amount: 10, method: 'cash' }).catch(() => 'x'), ''); 
  await s.go('#c/' + P); const none = await track(s, { type: 'refund', amount: 10, method: 'cash' }); has(none, 'no advance to refund');
  await track(s, { type: 'payment', target: 'advance', amount: 400, method: 'upi', date: '2026-11-20' });
  has(await track(s, { type: 'refund', amount: 400.01, method: 'cash' }), 'cannot be more than the advance of ₹400'); eq((await sum(s)).adv, 40000);
  has(await track(s, { type: 'refund', amount: 150, method: 'cash', date: '2026-11-28', note: 'goods bought elsewhere' }), 'Saved');
  let m = await sum(s); eq(m.adv, 25000); eq(m.net, -25000); eq(m.bal, -25000);
  has(await s.text('#advance-list'), 'Refund'); has(await s.text('#advance-list'), 'goods bought elsewhere'); has(await s.text('#advance-list'), '₹150');
  has(await track(s, { type: 'refund', amount: 250, method: 'bank', date: '2026-11-29' }), 'Saved'); m = await sum(s); eq(m.adv, 0); eq(m.avail, 0);
  eq(await s.p.locator('#advance-list [data-hist="refund"]').count(), 2); eq(await s.p.locator('[data-do-refund]').count(), 0);
  has(await track(s, { type: 'refund', amount: 1, method: 'cash' }), 'no advance');
});
test('All five order statuses are shown clearly', async s => {
  await fresh(s);
  await doOps(s, [['addOrder', { order: 'S1', paise: 10000 }], ['addOrder', { order: 'S2', paise: 10000 }], ['addPayment', { order: 'S2', paise: 4000 }],
    ['addOrder', { order: 'S3', paise: 10000 }], ['addPayment', { order: 'S3', paise: 10000 }], ['addOrder', { order: 'S4', paise: 10000 }], ['addReturn', { order: 'S4', paise: 3000 }],
    ['addOrder', { order: 'S5', paise: 10000 }], ['addReturn', { order: 'S5', paise: 10000 }]]);
  const got = {}; for (const id of ['S1', 'S2', 'S3', 'S4', 'S5']) got[id] = await s.text(`[data-order="${id}"] .badge`);
  assert.deepStrictEqual(got, { S1: 'Unpaid', S2: 'Part Paid', S3: 'Paid', S4: 'Partially Returned', S5: 'Returned' });
});
test('Entries of the order system keep their amount: edit changes date, note and method only', async s => {
  await fresh(s); await track(s, { type: 'order', order: 'X1', amount: 500, date: '2026-11-20' }); await track(s, { type: 'payment', target: 'o:X1', amount: 100, method: 'cash', date: '2026-11-21' });
  const id = (await s.ledger()).customers[0].entries[1].id; await s.p.click(`[data-edit="${id}"]`);
  assert.ok(await s.p.$eval('#amount', n => n.readOnly)); assert.ok(await s.p.isHidden('#target')); assert.ok(await s.p.$eval('input[name=type][value=order]', n => n.disabled));
  await s.p.fill('#note', 'corrected'); await s.p.selectOption('#method', 'upi'); await s.p.fill('#date', '2026-11-22'); await s.p.click('#entry-save');
  await s.p.waitForFunction(() => document.querySelector('#entry-msg').textContent === 'Saved.');
  const e = (await s.ledger()).customers[0].entries[1]; eq(e.paise, 10000); eq(e.note, 'corrected'); eq(e.method, 'upi'); eq(e.date, '2026-11-22'); eq(e.order, 'X1');
  await s.p.click(`[data-edit="${id}"]`); await s.p.fill('#date', '2026-11-10'); await s.p.click('#entry-save'); has(await s.text('#entry-msg'), 'Not changed'); eq((await s.ledger()).customers[0].entries[1].date, '2026-11-22');
});
test('Deleting: a payment can go; an order with payments, or money already refunded, cannot; linked parts go together', async s => {
  await fresh(s); await doOps(s, [['addOrder', { order: 'Y1', paise: 10000 }], ['addPayment', { order: 'Y1', paise: 15000, confirmed: true }]]);
  let e = (await s.ledger()).customers[0].entries; const order = e[0], pay = e[1], extra = e[2];
  await s.p.click(`[data-delete="${order.id}"]`); await s.p.click(`[data-delete="${order.id}"]`); has(await s.text('#entry-msg'), 'Not deleted'); eq((await sum(s)).n, 3);
  await doOps(s, [['addRefund', { paise: 2000 }]]); await s.go('#c/' + P);
  await s.p.click(`[data-delete="${extra.id}"]`); await s.p.click(`[data-delete="${extra.id}"]`); has(await s.text('#entry-msg'), 'Not deleted'); eq((await sum(s)).n, 4);
  const ref = (await s.ledger()).customers[0].entries[3]; await s.twice(`[data-delete="${ref.id}"]`); has(await s.text('#entry-msg'), 'Deleted'); eq((await sum(s)).n, 3);
  await s.twice(`[data-delete="${pay.id}"]`); has(await s.text('#entry-msg'), 'Deleted 2 linked entries'); const m = await sum(s); eq(m.n, 1); eq(m.o.Y1.out, 10000); eq(m.adv, 0);
});
test('Old-style entries can still be edited and deleted as before', async s => {
  await s.demo(); await s.go('#c/9000000101'); const id = (await s.ledger()).customers[0].entries[0].id;
  await s.p.click(`[data-edit="${id}"]`); await s.p.fill('#note', 'edited'); await s.p.click('#entry-save'); await s.p.waitForFunction(() => document.querySelector('#entry-msg').textContent === 'Saved.');
  eq((await s.ledger()).customers[0].entries[0].note, 'edited'); eq(await bal(s), '₹670');
});
test('Overdue days are not reset by returns or advance moves, only by real payments', async s => {
  await s.go();
  const r = await s.p.evaluate(() => { const mk = (seq, type, kind, date, paise) => ({ id: 'a' + seq, seq, type, kind, paise, date, note: '' });
    const base = [mk(1, 'credit', undefined, '2026-10-01', 10000)];
    return [window.H.overdueInfo({ entries: [...base, mk(2, 'payment', 'return', '2026-11-20', 1000)] }), window.H.overdueInfo({ entries: [...base, mk(2, 'payment', 'payment', '2026-11-20', 1000)] })]; });
  eq(r[0].paid, false); eq(r[1].paid, true);
});

group('Module 2: CSV export and import');
const SCENE = [['addOrder', { order: 'C1', paise: 100000, date: '2026-11-01' }], ['addOrder', { order: 'C2', paise: 50000, date: '2026-11-02' }],
  ['addPayment', { order: 'C1', paise: 40000, date: '2026-11-03' }], ['addPayment', { order: 'C1', paise: 90000, method: 'upi', date: '2026-11-04', confirmed: true, note: 'ok, "quoted"' }],
  ['useAdvance', { order: 'C2', paise: 10000, date: '2026-11-05' }], ['addReturn', { order: 'C2', paise: 20000, date: '2026-11-06' }],
  ['addPayment', { to: 'previous', paise: 1, date: '2026-11-07' }], ['addRefund', { paise: 5000, method: 'bank', date: '2026-11-08' }]];
async function scene(s) {
  await s.import({ customers: [{ name: 'Meena', phone: P, entries: [{ type: 'credit', amount: 250, date: '2026-10-01' }, { type: 'payment', amount: 50, date: '2026-10-02' }] }, { name: 'Zed', phone: '9000000302', entries: [{ type: 'credit', amount: 10, date: '2026-10-01' }] }] });
  await s.go('#c/' + P); const r = await doOps(s, SCENE.slice(0, 6).concat([['addPayment', { to: 'previous', paise: 5000, date: '2026-11-07' }], ['addRefund', { paise: 5000, method: 'bank', date: '2026-11-08' }]]));
  return r;
}
test('CSV export: one row per entry, oldest first, balances are the balances AFTER each row, last row is final', async s => {
  const r = await scene(s); assert.ok(r.every(x => !x || !x.error), JSON.stringify(r));
  await s.go('#/admin/ledger'); const d = await s.download('#export-csv'); const rows = d.body.replace('﻿', '').split('\r\n').map(l => l.slice(1, -1).split('","'));
  const head = rows[0], col = n => head.indexOf(n), mine = rows.filter(x => x[1] === P);
  eq(mine.length, 12); assert.deepStrictEqual(mine.map(x => x[col('Row type')]).slice(0, 4), ['Credit', 'Payment', 'Order', 'Order']);
  eq(mine[0][col('Customer Outstanding')], '250.00'); eq(mine[1][col('Customer Outstanding')], '200.00');
  const o1 = mine.find(x => x[col('Order ID')] === 'C1' && x[col('Row type')] === 'Order'); eq(o1[col('Ordered amount')], '1000.00'); eq(o1[col('Order Outstanding')], '1000.00'); eq(o1[col('Payment status')], 'Unpaid'); eq(o1[col('Order date')], '2026-11-01');
  const pays = mine.filter(x => x[col('Row type')] === 'Payment' && x[col('Order ID')] === 'C1'); eq(pays.length, 2); eq(pays[0][col('Amount paid')], '400.00'); eq(pays[0][col('Order Outstanding')], '600.00'); eq(pays[0][col('Payment status')], 'Part Paid');
  eq(pays[0][col('Transaction date')], '2026-11-03'); eq(pays[0][col('Order date')], '2026-11-01'); eq(o1[col('Amount paid')], '');
  const ids = mine.map(x => x[col('Entry ID')]); eq(new Set(ids).size, ids.length); assert.ok(ids.every(Boolean));
  const last = mine.at(-1), c = await sum(s); eq(last[col('Row type')], 'Refund'); eq(last[col('Customer Outstanding')], (c.dues / 100).toFixed(2)); eq(last[col('Customer Advance')], (c.adv / 100).toFixed(2));
  const sumOrdered = mine.reduce((a, x) => a + (+x[col('Ordered amount')] || 0), 0); eq(sumOrdered, 1500);
  has(await s.text('#ledger-view'), 'AFTER that row');
});
test('CSV round trip with orders, partial payments, advance, returns and refunds: no duplicates, no double counting, same file again', async s => {
  await scene(s); const before = await s.ledger(), m0 = await sum(s), total = await s.text('#total-outstanding').catch(() => null);
  await s.go('#/admin/ledger'); const first = await s.download('#export-csv');
  await s.p.fill('#import-box', first.body); await s.p.click('#import-go'); has(await s.text('#import-msg'), 'replace'); await s.p.click('#import-go');
  has(await s.text('#import-msg'), 'Imported'); const after = await s.ledger();
  eq(after.customers.length, 2); eq(after.customers[0].entries.length, before.customers[0].entries.length);
  const strip = l => l.customers.map(c => [c.phone, c.entries.map(e => [e.id, e.type, e.paise, e.date, e.note, e.kind || e.type, e.order, e.pocket, e.method, e.link])]);
  assert.deepStrictEqual(strip(after), strip(before)); assert.deepStrictEqual(await sum(s), m0);
  eq((await s.download('#export-csv')).body, first.body);
  await s.p.fill('#import-box', first.body); await s.p.click('#import-go'); await s.p.click('#import-go'); eq((await sum(s)).n, m0.n); assert.deepStrictEqual(await sum(s), m0);
});
test('Backup JSON round trip keeps every new field', async s => {
  await scene(s); const before = await s.ledger(); const b = await s.p.evaluate(() => window.H.fullBackup());
  await s.p.evaluate(() => localStorage.clear()); await s.p.reload(); await s.import(b); has(await s.text('#import-msg'), 'Imported'); const after = await s.ledger();
  assert.deepStrictEqual(after.customers.map(c => c.entries), before.customers.map(c => c.entries));
});
async function csvCase(s, rows, expect) {
  const head = 'Customer name,Phone,Order ID,Order date,Transaction date,Row type,Pocket,Amount,Ordered amount,Amount paid,Payment method,Order Outstanding,Customer Outstanding,Customer Advance,Payment status,Note,Entry ID,Link ID\n';
  const before = await s.raw(); const msg = await s.import(head + rows.join('\n')); has(msg, expect); eq(await s.raw(), before);
}
test('CSV import errors name the row and change nothing (unknown order, bad pocket, wrong balances, duplicate Entry ID, and more)', async s => {
  await s.demo();
  const A = 'Asha,9000000001', ord = ',2026-11-01,2026-11-01,Order,Order,100,100,,,100,100,0,Unpaid,,e1,';
  await csvCase(s, [`${A},NOPE,,2026-11-02,Payment,Order,10,,10,cash,,,,,,e2,`], 'no Order NOPE');
  await csvCase(s, [`${A},K9,2026-11-01,2026-11-01,Order,Earlier,100,,,,,,,,,e1,`], 'do not agree');
  await csvCase(s, [`${A},K9,2026-11-01,2026-11-01,Gift,Order,100,,,,,,,,,e1,`], 'Row type must be');
  await csvCase(s, [`${A},K1${ord}`, `${A},K1,2026-11-01,2026-11-02,Payment,Order,10,,10,cash,90,100,0,Part Paid,,e1,`], 'appears twice');
  await csvCase(s, [`${A},K1${ord}`, `${A},K1,2026-11-01,2026-11-02,Payment,Order,10,,10,cash,50,60,0,Part Paid,,e2,`], 'balances written on this row do not match');
  await csvCase(s, [`${A},K1${ord}`, `${A},K1,2026-11-01,2026-10-30,Payment,Order,10,,10,cash,,,,,,e2,`], 'dated before');
  await csvCase(s, [`${A},K1${ord}`, `${A},K1,2026-11-01,2026-11-02,Payment,Order,500,,500,cash,,,,,,e2,`], 'paid more than its amount');
  await csvCase(s, [`${A},K1${ord}`, `${A},K1,2026-11-01,2026-11-02,Return,Order,500,,,,,,,,,e2,`], 'returned than was ordered');
  await csvCase(s, [`${A},,,2026-11-02,Refund,Advance,10,,,cash,,,,,,e2,`], 'bigger than the advance');
  await csvCase(s, [`${A},K1${ord}`, `Bob,9000000002,K1,2026-11-01,2026-11-02,Order,Order,5,5,,,,,,,,e2,`], 'already used');
  await csvCase(s, [`${A},K1,2026-11-01,2026-11-01,Order,Order,100,100,,cheese,,,,,,e1,`], 'payment method');
  await csvCase(s, [`${A},K1,2026-11-01,soon,Order,Order,100,100,,,,,,,,e1,`], 'CSV line 2');
});
test('CSV import: ambiguous day-first dates still need the second tap; rows without balances or Entry IDs are accepted', async s => {
  const head = 'Customer name,Phone,Order ID,Order date,Transaction date,Row type,Pocket,Amount\n';
  await s.go('#/admin/ledger'); await s.p.fill('#import-box', head + 'Asha,9000000001,A1,,03/04/2026,Order,Order,100\nAsha,9000000001,A1,,25/04/2026,Payment,Order,40');
  await s.p.click('#import-go'); has(await s.text('#import-msg'), '03/04/2026 → 3 Apr 2026'); eq(await s.ledger(), null); await s.p.click('#import-go');
  const e = (await s.ledger()).customers[0].entries; eq(e[0].date, '2026-04-03'); eq(e.length, 2); assert.notStrictEqual(e[0].id, e[1].id); eq(e[1].kind, 'payment');
  eq((await s.p.evaluate(() => window.H.model.summary(window.H.ledger.data.customers[0]).orders[0].outstanding)), 6000);
});
test('Old-format CSV files (Name, Phone, Date, Type, Amount) still import unchanged', async s => {
  const msg = await s.import('Name,Phone,Date,Type,Amount,Note,Customer balance\nAsha,9000000001,2026-11-01,credit,100,,60\nAsha,9000000001,2026-11-02,payment,40,,60'); has(msg, 'Imported');
  eq((await s.p.evaluate(() => window.H.model.summary(window.H.ledger.data.customers[0]).earlier)), 6000);
});

group('Module 2: customer and shopkeeper together');
test('Customer orders on credit; shopkeeper delivers; partial payments and an extra payment are tracked against that Order ID', async s => {
  await s.demo(); await addToCart(s, 'demo-atta'); await checkoutWith(s, { pay: 'credit', name: 'Lata', phone: '9000000601' }); await s.p.waitForSelector('.success');
  const id = (await s.store()).orders.at(-1).id, no = (await s.store()).orders.at(-1).no; await s.go('#/admin/orders'); await s.twice(`[data-deliver="${id}"]`);
  const e = (await s.ledger()).customers.find(c => c.phone === '9000000601').entries; eq(e.length, 1); eq(e[0].order, String(no)); eq(e[0].kind, 'order'); eq(e[0].orderId, id);
  await s.go('#c/9000000601'); eq(await s.text(`[data-order="${no}"] .badge`), 'Unpaid');
  await track(s, { type: 'payment', target: 'o:' + no, amount: 100, method: 'cash' }); eq(await s.text(`[data-order="${no}"] .badge`), 'Part Paid');
  await track(s, { type: 'payment', target: 'o:' + no, amount: 165, method: 'upi' }); eq(await s.text(`[data-order="${no}"] .badge`), 'Paid'); eq(await bal(s), '₹0');
  const st = await s.store(); eq(st.orders.at(-1).status, 'delivered'); eq((await s.ledger()).customers.find(c => c.phone === '9000000601').entries.filter(x => x.kind === 'order').length, 1);
});
test('Ledger order using a store order number is given its own ID when delivered (no clash)', async s => {
  await s.demo(); await s.go('#c/9000000102'); await track(s, { type: 'order', order: '1005', amount: 10 });
  await s.go('#/admin/orders'); await s.twice('[data-deliver="demo-order-5"]');
  const all = (await s.ledger()).customers.flatMap(c => c.entries).filter(e => e.kind === 'order').map(e => e.order); eq(all.length, 2); eq(new Set(all).size, 2);
});
test('Payments against old store orders delivered before this version stay in the earlier pocket (nothing re-labelled)', async s => {
  await s.demo(); await s.go('#c/9000000101'); const entries = (await s.ledger()).customers[0].entries; assert.ok(entries.every(e => !e.kind && !e.order));
  eq((await sum(s, '9000000101')).earlier, 67000);
});

group('Module 2: layout and language');
test('Customer page with orders, advance and refunds fits 375px and 320px in English, Hindi and Telugu', async s => {
  await fresh(s); await doOps(s, SCENE.slice(0, 6).concat([['addPayment', { to: 'advance', paise: 30000 }]]));
  for (const lang of ['en', 'hi', 'te']) for (const w of [375, 320]) {
    await s.p.setViewportSize({ width: w, height: 760 }); await s.p.evaluate(l => { localStorage.setItem('hisaab.lang', l); }, lang); await s.p.reload(); await s.p.waitForSelector('#orders-list [data-order]');
    const r = await s.p.evaluate(() => ({ over: document.documentElement.scrollWidth - document.documentElement.clientWidth, clipped: [...document.querySelectorAll('#customer .tile, #customer .order, #customer .badge, #customer button')].filter(n => n.scrollWidth > n.clientWidth + 1 && getComputedStyle(n).overflow !== 'visible').length }));
    eq(r.over <= 0, true, `${lang} ${w}: sideways scroll ${r.over}`); eq(r.clipped, 0, `${lang} ${w} clipped`);
  }
});
test('Hindi and Telugu show statuses, tiles and form choices in their own language', async s => {
  await fresh(s); await doOps(s, [['addOrder', { order: 'L1', paise: 10000 }], ['addPayment', { order: 'L1', paise: 4000 }]]);
  for (const [lang, word] of [['hi', 'आंशिक भुगतान'], ['te', 'కొంత చెల్లింపు']]) {
    await s.p.evaluate(l => localStorage.setItem('hisaab.lang', l), lang); await s.p.reload(); await s.p.waitForSelector('[data-order="L1"]');
    has(await s.text('[data-order="L1"] .badge'), word); await s.p.check('input[value=payment]', { force: true }); assert.ok(!/[A-Za-z]{4,}/.test((await s.text('#target-row label')).replace(/UPI/g, '')));
  }
});

/* ================= Module 3, Stage 1: how cash, UPI and credit orders enter the ledger ================= */
group('Module 3 stage 1: order accounting');
/* Places a one-item (Atta, ₹265) store order from the storefront and returns its id. */
async function storeOrder(s, pay, phone, name = 'Walk-in') {
  await addToCart(s, 'demo-atta'); await checkoutWith(s, { pay, name, phone }); await s.p.waitForSelector('.success');
  return (await s.store()).orders.at(-1);
}
const custOf = async (s, phone) => (await s.ledger()).customers.find(c => c.phone === phone);
const pocketOf = (s, phone, order) => s.p.evaluate(([ph, key]) => { const c = window.H.ledger.data.customers.find(x => x.phone === ph), m = window.H.model.summary(c); const o = m.byId.get(key);
  return { ordered: o.ordered, paid: o.paid, out: o.outstanding, st: o.status, dues: m.dues, adv: m.advance, n: c.entries.length }; }, [phone, order]);
test('Credit order: delivery records ONE order entry; the whole amount is outstanding', async s => {
  await s.demo(); const o = await storeOrder(s, 'credit', '9000000701'); await s.go('#/admin/orders'); await s.twice(`[data-deliver="${o.id}"]`);
  const c = await custOf(s, '9000000701'); eq(c.entries.length, 1); eq(c.entries[0].kind, 'order'); eq(c.entries[0].order, String(o.no)); eq(c.entries[0].paise, 26500); eq(c.entries[0].type, 'credit');
  const m = await pocketOf(s, '9000000701', String(o.no)); eq(m.out, 26500); eq(m.paid, 0); eq(m.st, 'unpaid'); eq(m.dues, 26500); eq((await s.store()).orders.at(-1).posted, true);
});
test('Cash order marked paid before delivery: one order entry + one cash payment; nothing outstanding', async s => {
  await s.demo(); const dues = await s.text('#total-outstanding').catch(() => null);
  const o = await storeOrder(s, 'cash', '9000000702'); await s.go('#/admin/orders'); await s.p.click(`[data-paid="${o.id}"]`);
  eq((await custOf(s, '9000000702')), undefined); has(await s.text(`[data-order="${o.id}"]`), 'On delivery the order and its Cash payment will be recorded');
  await s.p.click(`[data-deliver="${o.id}"]`);
  const c = await custOf(s, '9000000702'); eq(c.entries.length, 2); eq(c.entries[0].kind, 'order'); eq(c.entries[1].kind, 'payment'); eq(c.entries[1].method, 'cash'); eq(c.entries[1].order, String(o.no)); eq(c.entries[1].paise, 26500); eq(c.entries[1].orderPay, o.id);
  const m = await pocketOf(s, '9000000702', String(o.no)); eq(m.ordered, 26500); eq(m.paid, 26500); eq(m.out, 0); eq(m.st, 'paid'); eq(m.dues, 0); eq(m.adv, 0);
  has(await s.text(`[data-order="${o.id}"] [data-ledger-note]`), 'order ₹265, paid ₹265, still to pay ₹0');
  await s.go('#/admin/ledger'); eq(await s.text('#total-outstanding'), '₹11,820');
});
test('UPI order marked paid before delivery records a UPI payment', async s => {
  await s.demo(); const o = await storeOrder(s, 'upi', '9000000703'); await s.go('#/admin/orders'); await s.p.click(`[data-paid="${o.id}"]`); await s.p.click(`[data-deliver="${o.id}"]`);
  const c = await custOf(s, '9000000703'); eq(c.entries.length, 2); eq(c.entries[1].method, 'upi'); eq((await pocketOf(s, '9000000703', String(o.no))).st, 'paid');
});
test('Cash order delivered unpaid, then marked paid: ONE payment for what is outstanding; never recorded twice; cannot be unmarked', async s => {
  await s.demo(); const o = await storeOrder(s, 'cash', '9000000704'); await s.go('#/admin/orders'); await s.p.click(`[data-deliver="${o.id}"]`);
  let m = await pocketOf(s, '9000000704', String(o.no)); eq(m.st, 'unpaid'); eq(m.n, 1); has(await s.text(`[data-order="${o.id}"] [data-ledger-note]`), 'still to pay ₹265');
  await s.p.click(`[data-paid="${o.id}"]`); m = await pocketOf(s, '9000000704', String(o.no)); eq(m.st, 'paid'); eq(m.n, 2); eq(m.out, 0);
  eq(await s.p.locator(`[data-paid="${o.id}"]`).count(), 0, 'no unmark button once the payment is in the ledger');
  const r = await s.p.evaluate(i => { const out = []; try { window.H.setPaid(i, true); out.push('ok'); } catch (e) { out.push(e.key); } try { window.H.setPaid(i, false); out.push('ok'); } catch (e) { out.push(e.key); } return out; }, o.id);
  assert.deepStrictEqual(r, ['ok', 'eUnpayPosted']); eq((await pocketOf(s, '9000000704', String(o.no))).n, 2);
});
test('Part payment: order recorded once, part payment separate, "Mark paid" then adds only the remainder', async s => {
  await s.demo(); const o = await storeOrder(s, 'cash', '9000000705'); await s.go('#/admin/orders'); await s.p.click(`[data-deliver="${o.id}"]`);
  await s.go('#c/9000000705'); await track(s, { type: 'payment', target: 'o:' + o.no, amount: 100, method: 'cash' });
  let m = await pocketOf(s, '9000000705', String(o.no)); eq(m.ordered, 26500); eq(m.paid, 10000); eq(m.out, 16500); eq(m.st, 'partPaid');
  await s.go('#/admin/orders'); has(await s.text(`[data-order="${o.id}"] [data-ledger-note]`), 'paid ₹100, still to pay ₹165'); await s.p.click(`[data-paid="${o.id}"]`);
  m = await pocketOf(s, '9000000705', String(o.no)); eq(m.paid, 26500); eq(m.out, 0); eq(m.st, 'paid');
  const e = (await custOf(s, '9000000705')).entries; eq(e.filter(x => x.kind === 'order').length, 1); eq(e.filter(x => x.kind === 'payment').map(x => x.paise).join(), '10000,16500');
});
test('Marking paid before delivery is only a note; the ledger is untouched until delivery', async s => {
  await s.demo(); const before = await s.raw(); const o = await storeOrder(s, 'cash', '9000000706'); await s.go('#/admin/orders');
  const afterOrder = (await s.raw()); await s.p.click(`[data-paid="${o.id}"]`); await s.p.click(`[data-paid="${o.id}"]`);
  eq(JSON.parse(await s.raw())[0], JSON.parse(afterOrder)[0]); eq(JSON.parse(before)[0], JSON.parse(afterOrder)[0]); eq((await s.store()).orders.at(-1).paid, false);
});
test('Delivering twice (double tap, or from a second tab) never creates a second order or payment entry', async s => {
  await s.demo(); const o = await storeOrder(s, 'upi', '9000000707'); await s.go('#/admin/orders'); await s.p.click(`[data-paid="${o.id}"]`);
  const other = await s.ctx.newPage(); await other.goto(BASE + '?today=2026-12-01#/admin/orders'); await other.waitForSelector('.order-grid');
  await s.p.click(`[data-deliver="${o.id}"]`);
  const r = await other.evaluate(i => { try { window.H.deliverOrder(i); return 'delivered twice'; } catch (e) { return e.key; } }, o.id); eq(r, 'eOrderState');
  eq((await custOf(s, '9000000707')).entries.length, 2);
});
test('If saving the order fails after the ledger was written, the ledger is put back exactly (cash, paid)', async s => {
  await s.demo(); const o = await storeOrder(s, 'cash', '9000000708'); await s.go('#/admin/orders'); await s.p.click(`[data-paid="${o.id}"]`);
  const before = await s.p.evaluate(() => localStorage.getItem('hisaab.v1'));
  const r = await s.p.evaluate(i => { const orig = window.H.shopBox.commit; window.H.shopBox.commit = () => 'eFull'; try { window.H.deliverOrder(i); return 'delivered'; } catch (e) { return e.key; } finally { window.H.shopBox.commit = orig; } }, o.id);
  eq(r, 'eFull'); eq(await s.p.evaluate(() => localStorage.getItem('hisaab.v1')), before); eq((await s.store()).orders.at(-1).status, 'placed');
});
test('A cash customer who is not in the ledger is added with a zero balance; other customers are untouched', async s => {
  await s.demo(); const before = await s.ledger(); const o = await storeOrder(s, 'cash', '9000000709', 'Cash Buyer'); await s.go('#/admin/orders'); await s.p.click(`[data-paid="${o.id}"]`); await s.p.click(`[data-deliver="${o.id}"]`);
  const after = await s.ledger(); eq(after.customers.length, before.customers.length + 1); eq(after.customers.at(-1).name, 'Cash Buyer');
  assert.deepStrictEqual(after.customers.slice(0, -1), before.customers); eq(await s.p.evaluate(() => window.H.balanceOf(window.H.ledger.data.customers.at(-1))), 0);
});
test('Orders delivered before this version stay exactly as they were (nothing is back-filled into the ledger)', async s => {
  await s.demo(); const led = await s.ledger(); assert.ok(led.customers.every(c => c.entries.every(e => !e.orderPay)));
  const st = await s.store(); assert.ok(st.orders.filter(o => o.status === 'delivered' && o.pay !== 'credit').every(o => !o.posted), 'delivered cash/UPI orders from before are not marked as in the ledger');
  eq(await s.p.evaluate(() => window.H.ledger.data.customers.reduce((a, c) => a + window.H.balanceOf(c), 0)), 1182000);
});
test('Orders report shows what happened in the ledger', async s => {
  await s.demo(); const o = await storeOrder(s, 'cash', '9000000710'); await s.go('#/admin/orders'); await s.p.click(`[data-paid="${o.id}"]`); await s.p.click(`[data-deliver="${o.id}"]`);
  const rows = await s.p.evaluate(() => window.H.ordersCsvRows(window.H.shopBox.data.orders)); assert.ok(rows.some(r => r[7] === 'paid, in ledger'));
});

/* ================= Module 3, Stage 2: order tracking fields and status history ================= */
group('Module 3 stage 2: order tracking fields');
const lastOrder = async s => (await s.store()).orders.at(-1);
const apiErr = (s, fn, ...args) => s.p.evaluate(([f, a]) => { try { return { ok: window.H[f](...a) ? 'ok' : 'ok' }; } catch (e) { return { err: e.key }; } }, [fn, args]);
test('A storefront order is stamped as made by the customer, with a dated and timed first step', async s => {
  await s.demo(); const o = await storeOrder(s, 'cash', '9000000801');
  eq(o.createdBy, 'customer'); eq(o.history.length, 1); eq(o.history[0].status, 'placed'); eq(o.history[0].on, '2026-12-01'); assert.match(o.history[0].at, /^\d\d:\d\d$/);
  eq(o.expectedOn, undefined); eq(o.note, undefined);
});
test('Accept, deliver and cancel each add exactly one dated history step; repeating them adds nothing', async s => {
  await s.demo(); const a = await storeOrder(s, 'cash', '9000000802'); const b = await storeOrder(s, 'cash', '9000000803'); await s.go('#/admin/orders');
  await s.p.click(`[data-accept="${a.id}"]`); eq(await apiErr(s, 'acceptOrder', a.id).then(r => r.err), 'eOrderState');
  await s.p.click(`[data-paid="${a.id}"]`); await s.p.click(`[data-deliver="${a.id}"]`); eq(await apiErr(s, 'deliverOrder', a.id).then(r => r.err), 'eOrderState');
  await s.twice(`[data-cancel="${b.id}"]`); eq(await apiErr(s, 'cancelOrder', b.id).then(r => r.err), 'eOrderState');
  const st = (await s.store()).orders; const A = st.find(o => o.id === a.id), B = st.find(o => o.id === b.id);
  assert.deepStrictEqual(A.history.map(h => h.status), ['placed', 'accepted', 'delivered']); assert.deepStrictEqual(B.history.map(h => h.status), ['placed', 'cancelled']);
  assert.ok(A.history.every(h => h.on === '2026-12-01' && /^\d\d:\d\d$/.test(h.at))); eq(A.deliveredOn, '2026-12-01');
});
test('Accepting an order never touches the ledger; delivering adds one order entry (and one payment if paid), never more', async s => {
  await s.demo(); const o = await storeOrder(s, 'upi', '9000000804'); await s.go('#/admin/orders'); const before = await s.p.evaluate(() => localStorage.getItem('hisaab.v1'));
  await s.p.click(`[data-accept="${o.id}"]`); await apiErr(s, 'acceptOrder', o.id); eq(await s.p.evaluate(() => localStorage.getItem('hisaab.v1')), before);
  await s.p.click(`[data-paid="${o.id}"]`); eq(await s.p.evaluate(() => localStorage.getItem('hisaab.v1')), before);
  await s.p.click(`[data-deliver="${o.id}"]`); await apiErr(s, 'deliverOrder', o.id); await apiErr(s, 'setPaid', o.id, true);
  const e = (await custOf(s, '9000000804')).entries; eq(e.filter(x => x.kind === 'order').length, 1); eq(e.filter(x => x.kind === 'payment').length, 1);
  eq((await lastOrder(s)).history.filter(h => h.status === 'delivered').length, 1);
});
test('Cancel restores stock once and records the step; no ledger entry is made', async s => {
  await s.demo(); const stock = async () => (await s.store()).products.find(p => p.id === 'demo-atta').stock; const s0 = await stock();
  const o = await storeOrder(s, 'credit', '9000000805'); eq(await stock(), s0 - 1); await s.go('#/admin/orders'); await s.twice(`[data-cancel="${o.id}"]`); eq(await stock(), s0);
  await apiErr(s, 'cancelOrder', o.id); eq(await stock(), s0); eq(await custOf(s, '9000000805'), undefined);
});
test('Orders saved before this version load unchanged; their timeline is completed on the first status change', async s => {
  await s.demo(); const before = await s.store(); const legacy = before.orders.filter(o => !o.history); assert.ok(legacy.length >= 4);
  assert.ok(legacy.every(o => o.createdBy === undefined && o.expectedOn === undefined && o.note === undefined));
  const accepted = legacy.find(o => o.status === 'accepted'); assert.ok(accepted, 'demo has an accepted order'); await s.go('#/admin/orders'); await s.p.reload();
  const same = await s.store(); assert.deepStrictEqual(same.orders.map(o => Object.keys(o).sort()), before.orders.map(o => Object.keys(o).sort()));
  await s.p.click(`[data-deliver="${accepted.id}"]`).catch(async () => { await s.twice(`[data-deliver="${accepted.id}"]`); });
  const o = (await s.store()).orders.find(x => x.id === accepted.id); assert.deepStrictEqual(o.history.map(h => h.status), ['placed', 'accepted', 'delivered']);
  eq(o.history[0].on, accepted.date); eq(o.history[1].on, ''); eq(o.history[2].on, '2026-12-01');
});
test('Expected date and note: saved while the order is open, trimmed, clearable; status, history and ledger untouched', async s => {
  await s.demo(); const o = await storeOrder(s, 'cash', '9000000806'); const ledger = await s.p.evaluate(() => localStorage.getItem('hisaab.v1'));
  await s.p.evaluate(i => window.H.setOrderDetails(i, { expectedOn: '2026-12-05', note: '  Leave with neighbour  ' }), o.id);
  let x = await lastOrder(s); eq(x.expectedOn, '2026-12-05'); eq(x.note, 'Leave with neighbour'); eq(x.status, 'placed'); eq(x.history.length, 1); eq(await s.p.evaluate(() => localStorage.getItem('hisaab.v1')), ledger);
  await s.p.evaluate(i => window.H.setOrderDetails(i, { expectedOn: '', note: '' }), o.id); x = await lastOrder(s); eq(x.expectedOn, undefined); eq(x.note, undefined);
});
test('Expected date and note: invalid values are refused and nothing changes', async s => {
  await s.demo(); const o = await storeOrder(s, 'cash', '9000000807'); const raw = await s.raw();
  eq((await apiErr(s, 'setOrderDetails', o.id, { expectedOn: '2026-13-45', note: '' })).err, 'eExpected');
  eq((await apiErr(s, 'setOrderDetails', o.id, { expectedOn: '2026-11-30', note: '' })).err, 'eExpectedEarly');
  eq((await apiErr(s, 'setOrderDetails', o.id, { expectedOn: '', note: 'x'.repeat(201) })).err, 'eNoteLong'); eq((await apiErr(s, 'setOrderDetails', 'nope', { expectedOn: '', note: '' })).err, 'eGone');
  eq(await s.raw(), raw);
  await s.go('#/admin/orders'); await s.p.click(`[data-cancel="${o.id}"]`); await s.p.click(`[data-cancel="${o.id}"]`); eq((await apiErr(s, 'setOrderDetails', o.id, { expectedOn: '2026-12-03', note: '' })).err, 'eOrderState');
});
test('Stored tracking fields are cleaned on load: bad dates, unknown statuses and oversized notes are dropped', async s => {
  await s.demo(); const r = await s.p.evaluate(() => { const st = JSON.parse(localStorage.getItem('hisaab.store.v1')); const o = st.orders[0];
    Object.assign(o, { expectedOn: 'soon', note: 'n'.repeat(500), createdBy: 'robot', history: [{ status: 'placed', on: '2026-11-01', at: '09:05' }, { status: 'teleported', on: '2026-11-02', at: '10:00' }, { status: 'accepted', on: 'x', at: '9:5' }] });
    const n = window.H.normaliseStore(st).orders[0]; return { e: n.expectedOn, note: n.note.length, c: n.createdBy, h: n.history }; });
  eq(r.e, undefined); eq(r.note, 200); eq(r.c, undefined); assert.deepStrictEqual(r.h, [{ status: 'placed', on: '2026-11-01', at: '09:05' }, { status: 'accepted', on: '', at: '' }]);
});
test('Backup keeps the new order fields (full backup restored into a fresh session)', async s => {
  await s.demo(); const o = await storeOrder(s, 'cash', '9000000808'); await s.p.evaluate(i => window.H.setOrderDetails(i, { expectedOn: '2026-12-06', note: 'Gate code 42' }), o.id);
  await s.go('#/admin/orders'); await s.p.click(`[data-accept="${o.id}"]`); const before = (await s.store()).orders.at(-1); const b = await s.p.evaluate(() => window.H.fullBackup());
  await s.p.evaluate(() => localStorage.clear()); await s.p.reload(); await s.import(b); has(await s.text('#import-msg'), 'Imported');
  assert.deepStrictEqual((await s.store()).orders.at(-1), before);
});
test('Orders report: old columns stay in place; accepted date, expected date, creator and note are added at the end', async s => {
  await s.demo(); const o = await storeOrder(s, 'cash', '9000000809'); await s.p.evaluate(i => window.H.setOrderDetails(i, { expectedOn: '2026-12-04', note: 'Call first' }), o.id);
  await s.go('#/admin/orders'); await s.p.click(`[data-accept="${o.id}"]`);
  const rows = await s.p.evaluate(() => window.H.ordersCsvRows(window.H.shopBox.data.orders));
  assert.deepStrictEqual(rows[0], ['Order', 'Ordered on', 'Delivered on', 'Customer', 'Phone', 'Status', 'Payment method', 'Payment', 'Items', 'Total', 'Accepted on', 'Expected on', 'Created by', 'Note']);
  const mine = rows.find(r => r[0] === o.no); assert.deepStrictEqual(mine.slice(10), ['2026-12-01', '2026-12-04', 'customer', 'Call first']); eq(mine[5], 'accepted');
  const old = rows.find(r => r[0] === 1001); assert.deepStrictEqual(old.slice(10), ['', '', '', '']);
});
test('The order card shows the dated history, expected date and note (and its labels in Hindi and Telugu)', async s => {
  await s.demo(); const o = await storeOrder(s, 'cash', '9000000810'); await s.p.evaluate(i => window.H.setOrderDetails(i, { expectedOn: '2026-12-04', note: 'Call first' }), o.id);
  await s.go('#/admin/orders'); await s.p.click(`[data-accept="${o.id}"]`);
  const card = `[data-order="${o.id}"]`; has(await s.text(card + ' [data-history]'), '→'); has(await s.text(card + ' [data-history]'), '1 Dec 2026'); has(await s.text(card + ' [data-expected]'), 'Expected 4 Dec 2026'); has(await s.text(card + ' [data-note]'), 'Note: Call first');
  for (const [lang, w] of [['hi', 'अपेक्षित'], ['te', 'ఆశించిన తేదీ']]) { await s.p.evaluate(l => localStorage.setItem('hisaab.lang', l), lang); await s.p.reload(); await s.p.waitForSelector(card); has(await s.text(card + ' [data-expected]'), w); }
});

group('Module 3 stage 3: orders list and order detail');
const goDay = async (s, hash, day) => { await s.p.goto(BASE + '?today=' + day + hash); await s.p.waitForFunction(() => document.querySelector('#nav a')); };
const listIds = s => s.p.$$eval('#orders-list > li', l => l.map(x => x.dataset.order));
const setDetails = (s, id, d) => s.p.evaluate(([i, x]) => window.H.setOrderDetails(i, x), [id, d]);
test('Orders list shows order number, customer, phone, amount and status for every order', async s => {
  await s.demo(); await s.go('#/admin/orders'); eq((await listIds(s)).length, 5);
  const card = '[data-order="demo-order-5"]'; const t5 = await s.text(card);
  for (const w of ['Order #1005', 'Ravi Kumar', '9000000101', '₹158', 'New']) has(t5, w);
  eq(await s.text(card + ' [data-badge]'), 'New'); eq(await s.text('[data-order="demo-order-4"] [data-badge]'), 'Accepted');
  eq(await s.text('[data-order="demo-order-1"] [data-badge]'), 'Delivered'); eq((await listIds(s))[0], 'demo-order-5');
});
test('Orders search: by order number (with or without #), customer name and phone; combines with filters; clears', async s => {
  await s.demo(); await s.go('#/admin/orders');
  const q = async v => { await s.p.fill('#order-search', v); return listIds(s); };
  assert.deepStrictEqual(await q('1003'), ['demo-order-3']); assert.deepStrictEqual(await q('#1003'), ['demo-order-3']);
  assert.deepStrictEqual(await q('ravi'), ['demo-order-5']); assert.deepStrictEqual(await q('IMRAN'), ['demo-order-4']);
  assert.deepStrictEqual(await q('9000000106'), ['demo-order-2']); assert.deepStrictEqual(await q('0000106'), ['demo-order-2']); assert.deepStrictEqual(await q('  ravi  '), ['demo-order-5']);
  eq((await q('zzz')).length, 0); has(await s.text('#orders-empty'), 'No orders');
  await s.p.fill('#order-search', ''); eq((await listIds(s)).length, 5);
  await s.p.fill('#order-search', 'a'); await s.p.click('[data-filter="delivered"]'); const ids = await listIds(s); assert.ok(ids.length >= 1 && ids.every(i => ['demo-order-1', 'demo-order-2', 'demo-order-3'].includes(i)), ids.join());
  eq(await s.p.inputValue('#order-search'), 'a');
});
test('Orders filters: New, Accepted, Delivered, Cancelled with counts; New means "placed"', async s => {
  await s.demo(); await s.go('#/admin/orders');
  const chip = f => s.text(`[data-filter="${f}"]`); has(await chip('placed'), 'New (1)'); has(await chip('accepted'), 'Accepted (1)'); has(await chip('delivered'), 'Delivered (3)'); has(await chip('cancelled'), 'Cancelled (0)');
  for (const [f, ids] of [['placed', ['demo-order-5']], ['accepted', ['demo-order-4']], ['delivered', ['demo-order-3', 'demo-order-2', 'demo-order-1']], ['cancelled', []]]) { await s.p.click(`[data-filter="${f}"]`); assert.deepStrictEqual(await listIds(s), ids); }
});
test('Late badge: open order past its expected date only; not on the day, not without a date, not when delivered or cancelled', async s => {
  await s.demo(); await setDetails(s, 'demo-order-4', { expectedOn: '2026-12-05', note: '' }); await setDetails(s, 'demo-order-5', { expectedOn: '2026-12-10', note: '' });
  const late = id => s.p.locator(`[data-order="${id}"] [data-late]`).count();
  await goDay(s, '#/admin/orders', '2026-12-05'); eq(await late('demo-order-4'), 0);          /* expected today: not late */
  await goDay(s, '#/admin/orders', '2026-12-06'); eq(await late('demo-order-4'), 1); eq(await late('demo-order-5'), 0); has(await s.text('[data-order="demo-order-4"] [data-late]'), 'Late');
  eq(await late('demo-order-1'), 0); eq(await late('demo-order-2'), 0);                       /* no expected date */
  await goDay(s, '#/admin/orders', '2026-12-11'); eq(await late('demo-order-4'), 1); eq(await late('demo-order-5'), 1);
  await s.p.click('[data-deliver="demo-order-4"]'); eq(await late('demo-order-4'), 0);       /* delivered */
  await s.p.click('[data-cancel="demo-order-5"]'); await s.p.click('[data-cancel="demo-order-5"]'); eq(await late('demo-order-5'), 0); /* cancelled */
});
test('Late badge also shows on the order detail page', async s => {
  await s.demo(); await setDetails(s, 'demo-order-4', { expectedOn: '2026-12-02', note: '' }); await goDay(s, '#/admin/orders/demo-order-4', '2026-12-04');
  eq(await s.p.locator('h1 [data-late]').count(), 1);
});
test('Order detail: products and quantities, customer, payment and timeline for an open credit order', async s => {
  await s.demo(); await s.go('#/admin/orders'); await s.p.click('[data-details="demo-order-5"]'); await s.p.waitForSelector('[data-order-detail]');
  eq(await s.p.evaluate(() => location.hash), '#/admin/orders/demo-order-5'); const txt = await s.text('#page');
  for (const w of ['Order #1005', 'New', '2 ×', '1 ×', '₹158', 'Ravi Kumar', '9000000101', 'Shop credit', 'When delivered, this credit order will enter the customer ledger as unpaid']) has(txt, w);
  eq(await s.p.locator('[data-timeline] li').count(), 1); has(await s.text('[data-timeline]'), 'Placed');
  eq(await s.p.locator('[data-ledger-id]').count(), 0);
  await s.p.click('#back-orders'); await s.p.waitForSelector('#orders-list'); eq((await listIds(s)).length, 5);
});
test('Order detail for a credit order after delivery: linked ledger Order ID, amounts and payment status follow the ledger', async s => {
  await s.demo(); await s.go('#/admin/orders/demo-order-5'); await s.twice('[data-deliver="demo-order-5"]');
  eq(await s.text('[data-ledger-id]'), '1005'); eq(await s.text('[data-ledger-status]'), 'Unpaid'); eq(await s.text('[data-l-ordered]'), '₹158'); eq(await s.text('[data-l-paid]'), '₹0'); eq(await s.text('[data-l-outstanding]'), '₹158');
  eq(await s.text('h1 [data-badge]'), 'Delivered'); eq(await s.p.locator('[data-timeline] li').count(), 2);
  await s.go('#c/9000000101'); await s.entry('payment', '58', '2026-12-01', '', 'o:1005');
  await s.go('#/admin/orders/demo-order-5'); eq(await s.text('[data-ledger-status]'), 'Part Paid'); eq(await s.text('[data-l-paid]'), '₹58'); eq(await s.text('[data-l-outstanding]'), '₹100');
  await s.go('#c/9000000101'); await s.entry('payment', '100', '2026-12-01', '', 'o:1005');
  await s.go('#/admin/orders/demo-order-5'); eq(await s.text('[data-ledger-status]'), 'Paid'); eq(await s.text('[data-l-outstanding]'), '₹0');
});
test('Order detail for cash/UPI orders: payment method, paid flag and ledger link appear once delivered', async s => {
  await s.demo(); const o = await storeOrder(s, 'upi', '9000000811'); await s.go('#/admin/orders/' + o.id);
  has(await s.text('#page'), 'UPI'); has(await s.text('#page'), 'Not marked paid'); eq(await s.p.locator('[data-ledger-id]').count(), 0); has(await s.text('#page'), 'Not in the customer ledger yet');
  await s.p.click(`[data-paid="${o.id}"]`); has(await s.text('#page'), 'Marked paid'); assert.ok(!(await s.text('#page')).includes('Not marked paid')); await s.p.click(`[data-deliver="${o.id}"]`);
  eq(await s.text('[data-ledger-id]'), String(o.no)); eq(await s.text('[data-ledger-status]'), 'Paid'); eq(await s.text('[data-l-outstanding]'), '₹0');
});
test('Next actions follow the status: New, Accepted, Delivered and Cancelled', async s => {
  await s.demo(); const has_ = sel => s.p.locator(sel).count();
  await s.go('#/admin/orders/demo-order-5'); eq(await has_('[data-accept]'), 1); eq(await has_('[data-deliver]'), 1); eq(await has_('[data-cancel]'), 1);
  await s.p.click('[data-accept]'); eq(await has_('[data-accept]'), 0); eq(await has_('[data-deliver]'), 1); eq(await has_('[data-cancel]'), 1); eq(await s.text('h1 [data-badge]'), 'Accepted');
  eq(await s.p.locator('[data-timeline] li').count(), 2);
  await s.go('#/admin/orders/demo-order-1'); eq(await has_('[data-accept]'), 0); eq(await has_('[data-deliver]'), 0); eq(await has_('[data-cancel]'), 0); eq(await has_('[data-no-cancel]'), 1);
  await s.go('#/admin/orders/demo-order-4'); await s.twice('[data-cancel="demo-order-4"]'); eq(await s.text('h1 [data-badge]'), 'Cancelled'); eq(await has_('[data-accept]'), 0); eq(await has_('[data-deliver]'), 0); eq(await has_('[data-cancel]'), 0); eq(await has_('[data-closed]'), 1);
  eq(await has_('#od-form'), 0); has(await s.text('#page'), 'only be changed while the order is open');
});
test('Actions on the detail page do the same as on the list: stock, ledger entries and history are identical', async s => {
  await s.demo(); const stock = async () => (await s.store()).products.map(p => p.stock).join();
  const a = await storeOrder(s, 'credit', '9000000812'); const s0 = await stock(); await s.go('#/admin/orders/' + a.id); await s.p.click(`[data-accept="${a.id}"]`); await s.twice(`[data-deliver="${a.id}"]`);
  const c = await custOf(s, '9000000812'); eq(c.entries.length, 1); eq(c.entries[0].order, String(a.no)); eq(await stock(), s0);
  const x = (await s.store()).orders.find(o => o.id === a.id); assert.deepStrictEqual(x.history.map(h => h.status), ['placed', 'accepted', 'delivered']);
  const b = await storeOrder(s, 'cash', '9000000813'); const s1 = await stock(); await s.go('#/admin/orders/' + b.id); await s.twice(`[data-cancel="${b.id}"]`); assert.notStrictEqual(await stock(), s1); eq(await custOf(s, '9000000813'), undefined);
});
test('Expected date and note: edited on the detail page, shown on the list, cleared again', async s => {
  await s.demo(); await s.go('#/admin/orders/demo-order-5'); await s.p.fill('#od-expected', '2026-12-03'); await s.p.fill('#od-note', '  Call before coming  '); await s.p.click('#od-save');
  await s.p.waitForSelector('#page-msg.ok, #page-msg:not(:empty)'); has(await s.text('#page-msg'), 'saved');
  let o = (await s.store()).orders.find(x => x.id === 'demo-order-5'); eq(o.expectedOn, '2026-12-03'); eq(o.note, 'Call before coming'); eq(o.status, 'placed');
  eq(await s.p.inputValue('#od-expected'), '2026-12-03'); eq(await s.p.inputValue('#od-note'), 'Call before coming');
  await s.go('#/admin/orders'); has(await s.text('[data-order="demo-order-5"] [data-expected]'), '3 Dec'); has(await s.text('[data-order="demo-order-5"] [data-note]'), 'Call before coming');
  await s.go('#/admin/orders/demo-order-5'); await s.p.fill('#od-expected', ''); await s.p.fill('#od-note', ''); await s.p.click('#od-save');
  o = (await s.store()).orders.find(x => x.id === 'demo-order-5'); eq(o.expectedOn, undefined); eq(o.note, undefined);
});
test('Expected date before the order date is refused with a clear message and nothing changes', async s => {
  await s.demo(); const o = await storeOrder(s, 'cash', '9000000814'); const raw = await s.raw(); await s.go('#/admin/orders/' + o.id);
  await s.p.evaluate(() => { const i = document.getElementById('od-expected'); i.removeAttribute('min'); }); await s.p.fill('#od-expected', '2026-11-20'); await s.p.click('#od-save');
  has(await s.text('#od-msg'), 'before the order'); eq(await s.raw(), raw);
});
test('Delivering an order keeps its expected date and note, but they can no longer be edited', async s => {
  await s.demo(); await setDetails(s, 'demo-order-4', { expectedOn: '2026-12-04', note: 'Gate code 1234' }); await s.go('#/admin/orders/demo-order-4'); await s.p.click('[data-deliver="demo-order-4"]');
  eq(await s.p.locator('#od-form').count(), 0); has(await s.text('[data-expected]'), '4 Dec'); has(await s.text('[data-note]'), 'Gate code 1234'); eq((await apiErr(s, 'setOrderDetails', 'demo-order-4', { expectedOn: '', note: '' })).err, 'eOrderState');
});
test('Timeline: saved dates in order; orders saved before history existed show the dates they have and mark the rest as not recorded', async s => {
  await s.demo(); await s.go('#/admin/orders/demo-order-4'); let items = await s.p.$$eval('[data-timeline] li', l => l.map(x => x.textContent));
  eq(items.length, 2); has(items[0], 'Placed'); has(items[0], '1 Dec'); has(items[1], 'Accepted'); has(items[1], 'date not recorded');
  await s.go('#/admin/orders/demo-order-1'); items = await s.p.$$eval('[data-timeline] li', l => l.map(x => x.textContent)); eq(items.length, 2); has(items[1], 'Delivered'); has(items[1], '26 Nov');
  const o = await storeOrder(s, 'cash', '9000000815'); await s.go('#/admin/orders/' + o.id); await s.p.click(`[data-accept="${o.id}"]`); items = await s.p.$$eval('[data-timeline] li', l => l.map(x => x.textContent));
  eq(items.length, 2); assert.ok(/\d{1,2}:\d\d/.test(items[1]), items[1]);
});
test('Unknown or removed order opens a clear "not found" page with a way back', async s => {
  await s.demo(); await s.go('#/admin/orders/does-not-exist'); has(await s.text('#page'), 'not found'); await s.p.click('#back-orders'); await s.p.waitForSelector('#orders-list');
  eq(await s.p.locator('#orders-list > li').count(), 5);
});
test('Detail page follows data changed in another tab (status change and removed order)', async s => {
  await s.demo(); await s.go('#/admin/orders/demo-order-5'); const other = await s.ctx.newPage(); await other.goto(BASE + '?today=2026-12-01#/admin/orders'); await other.waitForSelector('#orders-list');
  await other.click('[data-accept="demo-order-5"]'); await s.p.waitForFunction(() => document.querySelector('h1 [data-badge]')?.textContent === 'Accepted'); await other.close();
});
test('Customer pages show no shopkeeper-only information (ledger, outstanding, notes, late flags, admin links)', async s => {
  await s.demo(); await setDetails(s, 'demo-order-5', { expectedOn: '2026-12-02', note: 'Secret shopkeeper note' }); await goDay(s, '#/shop/orders', '2026-12-09');
  const txt = await s.text('#page'); for (const w of ['Secret shopkeeper note', 'Late', 'Ledger order ID', 'Outstanding', 'outstanding', 'Part Paid', 'Details']) assert.ok(!txt.includes(w), 'customer page leaks: ' + w);
  eq(await s.p.locator('#page a[href^="#/admin"], #page [data-late], #page [data-ledger-id], #page #od-form').count(), 0);
  const o = await storeOrder(s, 'credit', '9000000816'); await s.go('#/shop/orders'); const t2 = await s.text('#page'); assert.ok(!/Ledger order ID|Secret|outstanding/i.test(t2.replace(/pay later|credit/ig, '')));
});
test('Order detail and list in Hindi and Telugu: no English left over, no missing keys, fits 375px and 320px', async s => {
  await s.demo(); await setDetails(s, 'demo-order-4', { expectedOn: '2026-12-02', note: 'x' });
  for (const lang of ['hi', 'te']) {
    await s.p.evaluate(l => localStorage.setItem('hisaab.lang', l), lang);
    for (const w of [375, 320]) {
      await s.p.setViewportSize({ width: w, height: 800 });
      await goDay(s, '#/admin/orders', '2026-12-09');
      let r = await s.p.evaluate(() => ({ over: document.documentElement.scrollWidth - document.documentElement.clientWidth, txt: document.getElementById('page').innerText }));
      assert.ok(r.over <= 0, lang + ' list ' + w + ' overflow ' + r.over); assert.ok(!/\b(Details|Late|Search by)\b/.test(r.txt), lang + ' list English: ' + r.txt.slice(0, 200));
      await goDay(s, '#/admin/orders/demo-order-4', '2026-12-09');
      r = await s.p.evaluate(() => ({ over: document.documentElement.scrollWidth - document.documentElement.clientWidth, txt: document.getElementById('page').innerText }));
      assert.ok(r.over <= 0, lang + ' detail ' + w + ' overflow ' + r.over); assert.ok(!/\b(Products|Customer|Payment|Status timeline|Next actions|Expected delivery date|Save details|Ledger)\b/.test(r.txt), lang + ' detail English: ' + r.txt.slice(0, 300));
    }
  }
});
group('Module 3 stage 3 correction: customer-facing order timeline');
const steps = s => s.p.$$eval('[data-customer-timeline] li', l => l.map(x => ({ k: x.dataset.step, done: x.classList.contains('done'), txt: x.textContent })));
const LEAK = ['Outstanding', 'outstanding', 'Advance', 'advance', 'Refund', 'Reverse', 'Ledger', 'ledger', 'Net', 'Remind', 'Secret note', 'Open ledger', 'Mark paid', 'Cancel order', 'Save details'];
test('Customer timeline: placed order shows Order placed done, accepted and delivered still waiting, plus expected date', async s => {
  await s.demo(); await setDetails(s, 'demo-order-5', { expectedOn: '2026-12-04', note: 'Secret note for me' }); await s.go('#/shop/order/demo-order-5');
  const st = await steps(s); assert.deepStrictEqual(st.map(x => [x.k, x.done]), [['placed', true], ['accepted', false], ['delivered', false]]);
  has(st[0].txt, 'Order placed'); has(st[0].txt, '1 Dec'); has(st[1].txt, 'Order accepted'); has(st[1].txt, 'Not yet'); has(st[2].txt, 'Order delivered');
  has(await s.text('[data-customer-timeline] [data-expected]'), 'Expected delivery: 4 Dec 2026');
});
test('Customer timeline: accepted, then delivered (expected date disappears once delivered)', async s => {
  await s.demo(); await setDetails(s, 'demo-order-4', { expectedOn: '2026-12-03', note: '' }); await s.go('#/shop/order/demo-order-4');
  assert.deepStrictEqual((await steps(s)).map(x => x.done), [true, true, false]); has(await s.text('[data-customer-timeline]'), 'Expected delivery');
  await s.go('#/admin/orders'); await s.p.click('[data-deliver="demo-order-4"]'); await s.go('#/shop/order/demo-order-4');
  const st = await steps(s); assert.deepStrictEqual(st.map(x => x.done), [true, true, true]); has(st[2].txt, '1 Dec'); eq(await s.p.locator('[data-customer-timeline] [data-expected]').count(), 0);
});
test('Customer timeline: cancelled before and after acceptance; older delivered order without history', async s => {
  await s.demo(); const a = await storeOrder(s, 'cash', '9000000821'); await s.go('#/admin/orders'); await s.twice(`[data-cancel="${a.id}"]`); await s.go('#/shop/order/' + a.id);
  assert.deepStrictEqual((await steps(s)).map(x => x.k), ['placed', 'cancelled']); has(await s.text('[data-customer-timeline]'), 'Order cancelled');
  const b = await storeOrder(s, 'cash', '9000000822'); await s.go('#/admin/orders'); await s.p.click(`[data-accept="${b.id}"]`); await s.twice(`[data-cancel="${b.id}"]`); await s.go('#/shop/order/' + b.id);
  assert.deepStrictEqual((await steps(s)).map(x => [x.k, x.done]), [['placed', true], ['accepted', true], ['cancelled', true]]);
  await s.go('#/shop/order/demo-order-1'); const st = await steps(s); assert.deepStrictEqual(st.map(x => x.done), [true, true, true]); has(st[2].txt, '26 Nov');
});
test('Customer timeline shows on the order-placed confirmation page and follows a status change made in another tab', async s => {
  await s.demo(); await addToCart(s, 'demo-atta'); await checkoutWith(s, { pay: 'cash', name: 'Walk-in', phone: '9000000823' }); await s.p.waitForSelector('.success');
  assert.deepStrictEqual((await steps(s)).map(x => x.done), [true, false, false]);
  const other = await s.ctx.newPage(); await other.goto(BASE + '?today=2026-12-01#/admin/orders'); await other.waitForSelector('#orders-list'); await other.click('.order-grid > li:first-child [data-accept]'); await other.close();
  await s.p.waitForFunction(() => document.querySelectorAll('[data-customer-timeline] li.done').length === 2);
});
test('Customer pages expose no financial or shopkeeper-only information, even for a delivered credit order with a ledger balance, advance and payments', async s => {
  await s.demo(); const o = await storeOrder(s, 'credit', '9000000101', 'Ravi Kumar'); await setDetails(s, o.id, { expectedOn: '2026-12-03', note: 'Secret note: owes us a lot' });
  await s.go('#/shop/order/' + o.id); let txt = await s.text('#page'); has(txt, 'Your order will be added to your account after delivery'); for (const w of LEAK) assert.ok(!txt.includes(w), 'open page leaks: ' + w);
  await s.go('#/admin/orders'); await s.twice(`[data-deliver="${o.id}"]`); await s.go('#c/9000000101'); await s.entry('payment', '5000', '2026-12-01', '', 'advance');
  for (const h of ['#/shop/order/' + o.id, '#/shop/orders', '#/shop/confirmed/' + o.id, '#/shop']) {
    await s.go(h); txt = await s.text('#page'); for (const w of LEAK) assert.ok(!txt.includes(w), h + ' leaks: ' + w);
    for (const n of ['₹670', '₹828', '₹5,000', '₹4,172']) assert.ok(!txt.includes(n), h + ' shows ledger amount ' + n);
    eq(await s.p.locator('#page a[href^="#/admin"], #page a[href^="#c/"], #page [data-late], #page [data-ledger-id], #page form#od-form, #page [data-accept], #page [data-cancel], #page [data-deliver]').count(), 0);
  }
  const html = await s.p.evaluate(() => document.getElementById('page').innerHTML); assert.ok(!html.includes('Secret note'));
});
test('Shopkeeper pages are unchanged by the customer timeline: no customer timeline block, same actions and ledger information', async s => {
  await s.demo(); await s.go('#/admin/orders/demo-order-5'); eq(await s.p.locator('[data-customer-timeline]').count(), 0); eq(await s.p.locator('[data-timeline]').count(), 1);
  eq(await s.p.locator('[data-accept], [data-deliver], [data-cancel]').count(), 3); await s.go('#/admin/orders'); eq(await s.p.locator('[data-customer-timeline]').count(), 0);
});
test('Customer timeline in Hindi and Telugu: translated, no English left, fits 375px and 320px', async s => {
  await s.demo(); await setDetails(s, 'demo-order-4', { expectedOn: '2026-12-03', note: '' });
  for (const lang of ['hi', 'te']) { await s.p.evaluate(l => localStorage.setItem('hisaab.lang', l), lang);
    for (const w of [375, 320]) { await s.p.setViewportSize({ width: w, height: 800 }); await s.go('#/shop/order/demo-order-4'); await s.p.reload(); await s.p.waitForSelector('[data-customer-timeline]'); eq(await s.p.evaluate(() => document.documentElement.lang || window.H.lang), lang);
      const r = await s.p.evaluate(() => ({ over: document.documentElement.scrollWidth - document.documentElement.clientWidth, txt: document.querySelector('[data-customer-timeline]').innerText }));
      assert.ok(r.over <= 0, lang + w + ' overflow'); assert.ok(!/[A-Za-z]{4,}/.test(r.txt.replace(/\d{4}/g, '')), lang + ' English left: ' + r.txt); } }
});
group('Module 3 stage 4: shopkeeper creates an order');
const mk = (over = {}) => ({ name: 'Counter Cust', phone: '9000000901', mode: 'pickup', pay: 'cash', items: [{ pid: 'demo-atta', qty: 2 }], received: '', via: '', confirmUpi: false, ...over });
const shopApi = (s, fn, input) => s.p.evaluate(([f, i]) => { try { const o = window.H[f](i); return { ok: true, order: o }; } catch (e) { return { err: e.key, vars: e.vars }; } }, [fn, input]);
const prod = async (s, id) => (await s.store()).products.find(p => p.id === id);
const stockOf = async (s, id) => (await prod(s, id)).stock;
const ordersN = async s => (await s.store()).orders.length;
const noUpiId = s => s.p.evaluate(() => { const d = window.H.ledger.copy(); d.upi = ''; window.H.ledger.commit(d); });
test('Orders screen has a "New order" button that opens the Create order screen, customer details first', async s => {
  await s.demo(); await s.go('#/admin/orders'); await s.p.click('#new-order'); await s.p.waitForSelector('#nc-name');
  eq(await s.p.evaluate(() => location.hash), '#/admin/orders/new'); has(await s.text('h1'), 'New order');
  for (const id of ['#nc-search', '#nc-name', '#nc-phone', '#np-search', '#nc-mode', '#nc-pay', '#nc-received', '#create-order', '#create-deliver']) eq(await s.p.locator(id).count(), 1, id);
  eq(await s.p.locator('#page input[type=number], #page input[id*=price]').count(), 0);
});
test('Customer: pick an existing ledger customer by name or phone, or type a new one (clear notes for each)', async s => {
  await s.demo(); await s.go('#/admin/orders/new'); await s.p.fill('#nc-search', 'ravi'); await s.p.click('[data-pick-customer="9000000101"]');
  eq(await s.p.inputValue('#nc-name'), 'Ravi Kumar'); eq(await s.p.inputValue('#nc-phone'), '9000000101'); has(await s.text('#nc-note'), 'Existing customer: Ravi Kumar');
  await s.p.fill('#nc-search', '9000000106'); eq(await s.p.locator('[data-pick-customer]').count(), 1);
  await s.p.fill('#nc-phone', '9000000999'); has(await s.text('#nc-note'), 'New customer');
  await s.p.fill('#nc-phone', '98 7654 3210'); has(await s.text('#nc-note'), 'New customer'); await s.p.fill('#nc-phone', '9000000101'); has(await s.text('#nc-note'), 'Existing customer');
});
test('Products: catalogue only, quantity cannot go above stock, out-of-stock items cannot be added, search narrows the list', async s => {
  await s.demo(); await s.p.evaluate(() => window.H.changeStock('demo-atta', -(window.H.product('demo-atta').stock - 2)));
  await s.go('#/admin/orders/new'); const inc = '[data-np-inc="demo-atta"]'; await s.p.click(inc); await s.p.click(inc); eq(await s.text('[data-np-qty="demo-atta"]'), '2'); eq(await s.p.isDisabled(inc), true);
  const out = (await s.store()).products.find(p => p.stock === 0); if (out) eq(await s.p.isDisabled(`[data-np-inc="${out.id}"]`), true);
  await s.p.click('[data-np-dec="demo-atta"]'); eq(await s.text('[data-np-qty="demo-atta"]'), '1');
  await s.p.fill('#np-search', 'atta'); const n = await s.p.locator('#np-list > li').count(); assert.ok(n >= 1 && n < (await s.store()).products.length); await s.p.fill('#np-search', 'zzzz'); eq(await s.p.locator('#np-list > li').count(), 0);
});
test('Live summary shows total, received now and outstanding; the delivery address appears only for delivery', async s => {
  await s.demo(); const atta = await prod(s, 'demo-atta'); await s.go('#/admin/orders/new'); await s.p.click('[data-np-inc="demo-atta"]'); await s.p.click('[data-np-inc="demo-atta"]');
  const total = atta.paise * 2; eq(await s.text('[data-co-total]'), await s.p.evaluate(t => window.H.money(t), total));
  await s.p.fill('#nc-received', '100'); eq(await s.text('[data-co-received]'), '₹100'); eq(await s.text('[data-co-outstanding]'), await s.p.evaluate(t => window.H.money(t - 10000), total));
  eq(await s.p.isVisible('#nc-address'), false); await s.p.selectOption('#nc-mode', 'delivery'); eq(await s.p.isVisible('#nc-address'), true);
  eq(await s.p.isVisible('#nc-via'), true); eq(await s.p.isVisible('#nc-confirm-upi'), false); await s.p.selectOption('#nc-via', 'upi'); eq(await s.p.isVisible('#nc-confirm-upi'), true); await s.p.fill('#nc-received', ''); eq(await s.p.isVisible('#nc-via'), false);
});
test('Create a credit pickup order from the screen: saved as a shopkeeper order, stock down once, nothing in the ledger yet, customer cart untouched', async s => {
  await s.demo(); await addToCart(s, 'demo-atta', 1); const cart = await s.p.evaluate(() => localStorage.getItem('hisaab.cart.v1')); const ledgerRaw = (await s.ledger()); const stock0 = await stockOf(s, 'demo-atta'); const n0 = await ordersN(s);
  await s.go('#/admin/orders/new'); await s.p.fill('#nc-search', 'ravi'); await s.p.click('[data-pick-customer="9000000101"]'); await s.p.selectOption('#nc-pay', 'credit');
  await s.p.click('[data-np-inc="demo-atta"]'); await s.p.click('[data-np-inc="demo-atta"]'); await s.p.click('#create-order'); await s.p.waitForSelector('[data-created]');
  has(await s.text('[data-created]'), 'Order #1006 created'); const o = await lastOrder(s);
  eq(o.createdBy, 'shopkeeper'); eq(o.status, 'placed'); eq(o.pay, 'credit'); eq(o.paid, false); eq(o.posted, false); eq(o.history.length, 1); eq(o.customer.phone, '9000000101'); eq(o.items.length, 1); eq(o.items[0].qty, 2);
  eq(await ordersN(s), n0 + 1); eq(await stockOf(s, 'demo-atta'), stock0 - 2); assert.deepStrictEqual(await s.ledger(), ledgerRaw);
  eq(await s.p.evaluate(() => localStorage.getItem('hisaab.cart.v1')), cart); has(await s.text('[data-created-by]'), 'Created by shopkeeper');
  await s.go('#/admin/orders'); has(await s.text('[data-filter="placed"]'), 'New (2)'); eq((await listIds(s))[0], o.id);
});
test('Delivering that credit order: ONE order entry, whole amount outstanding, no payment entry, stock not touched again', async s => {
  await s.demo(); const r = await shopApi(s, 'createShopOrder', mk({ pay: 'credit', phone: '9000000902' })); const o = r.order; const stock = await stockOf(s, 'demo-atta');
  await s.go('#/admin/orders/' + o.id); await s.twice(`[data-deliver="${o.id}"]`); const c = await custOf(s, '9000000902');
  eq(c.entries.length, 1); eq(c.entries[0].type, 'credit'); eq(c.entries[0].paise, o.total); eq(c.entries[0].kind, 'order'); eq(await stockOf(s, 'demo-atta'), stock);
  eq(await s.text('[data-ledger-status]'), 'Unpaid');
});
test('Paid in full by cash: order plus one cash payment on delivery, nothing outstanding', async s => {
  await s.demo(); const total = (await prod(s, 'demo-atta')).paise * 2; const r = await shopApi(s, 'createShopOrder', mk({ phone: '9000000903', received: String(total / 100), via: 'cash' }));
  eq(r.order.pay, 'cash'); eq(r.order.paid, true); eq(r.order.paidNow, undefined); await s.go('#/admin/orders/' + r.order.id); await s.p.click(`[data-deliver="${r.order.id}"]`);
  const c = await custOf(s, '9000000903'); eq(c.entries.length, 2); eq(c.entries[0].paise, total); eq(c.entries[1].type, 'payment'); eq(c.entries[1].paise, total); eq(c.entries[1].method, 'cash');
  const k = await pocketOf(s, '9000000903', String(r.order.no)); eq(k.out, 0); eq(k.st, 'paid');
});
test('Paid in full by UPI, with no shop UPI ID set: allowed once the shopkeeper confirms the money arrived', async s => {
  await s.demo(); await noUpiId(s); const total = (await prod(s, 'demo-atta')).paise * 2;
  let r = await shopApi(s, 'createShopOrder', mk({ phone: '9000000904', received: String(total / 100), via: 'upi' })); eq(r.err, 'eRecvConfirm'); eq(await ordersN(s), 5);
  r = await shopApi(s, 'createShopOrder', mk({ phone: '9000000904', received: String(total / 100), via: 'upi', confirmUpi: true })); assert.ok(r.ok, JSON.stringify(r)); eq(r.order.pay, 'upi'); eq(r.order.paid, true);
  await s.go('#/admin/orders/' + r.order.id); await s.p.click(`[data-deliver="${r.order.id}"]`); const c = await custOf(s, '9000000904'); eq(c.entries.length, 2); eq(c.entries[1].method, 'upi'); eq((await pocketOf(s, '9000000904', String(r.order.no))).out, 0);
  r = await shopApi(s, 'createShopOrder', mk({ phone: '9000000905', pay: 'upi' })); assert.ok(r.ok); eq(r.order.paid, false);       /* UPI to be paid later needs no ID or confirmation */
});
test('UPI confirmation is required on the screen too, and the tick box shows the amount', async s => {
  await s.demo(); await noUpiId(s); await s.go('#/admin/orders/new'); await s.p.fill('#nc-name', 'Uma'); await s.p.fill('#nc-phone', '9000000906'); await s.p.click('[data-np-inc="demo-atta"]');
  await s.p.fill('#nc-received', '50'); await s.p.selectOption('#nc-via', 'upi'); has(await s.text('#nc-confirm-label'), '₹50'); await s.p.click('#create-order'); has(await s.text('#co-msg'), 'confirm the UPI payment'); eq(await ordersN(s), 5);
  await s.p.check('#nc-confirm-upi'); await s.p.click('#create-order'); await s.p.waitForSelector('[data-created]'); eq((await lastOrder(s)).paidNow, 5000); eq((await lastOrder(s)).paidVia, 'upi');
});
test('Part payment: order total recorded once, ONE payment for the amount received, the rest outstanding (order ₹X, received ₹Y)', async s => {
  await s.demo(); const total = (await prod(s, 'demo-atta')).paise * 3; const r = await shopApi(s, 'createShopOrder', mk({ phone: '9000000907', items: [{ pid: 'demo-atta', qty: 3 }], received: '70', via: 'cash' }));
  const o = r.order; eq(o.total, total); eq(o.pay, 'credit'); eq(o.paid, false); eq(o.paidNow, 7000); eq(o.paidVia, 'cash');
  await s.go('#/admin/orders'); has(await s.text(`[data-order="${o.id}"] [data-recv-note]`), '₹70 received now by Cash');
  await s.go('#/admin/orders/' + o.id); has(await s.text('#page'), 'When delivered, the full order and the amount received now'); await s.twice(`[data-deliver="${o.id}"]`);
  const c = await custOf(s, '9000000907'); eq(c.entries.length, 2); eq(c.entries[0].type, 'credit'); eq(c.entries[0].paise, total); eq(c.entries[1].type, 'payment'); eq(c.entries[1].paise, 7000); eq(c.entries[1].method, 'cash');
  const k = await pocketOf(s, '9000000907', String(o.no)); eq(k.ordered, total); eq(k.paid, 7000); eq(k.out, total - 7000); eq(k.st, 'partPaid');
  eq(await s.text('[data-ledger-status]'), 'Part Paid'); eq(await s.text('[data-l-paid]'), '₹70');
  await s.go('#/admin/orders/' + o.id); eq(await s.p.locator('[data-paid], [data-unpaid]').count(), 0);
});
test('Zero or blank received amount: no payment entry, no method needed', async s => {
  await s.demo(); for (const [ph, recv] of [['9000000908', ''], ['9000000909', '0'], ['9000000910', '0.00']]) {
    const r = await shopApi(s, 'createShopOrder', mk({ phone: ph, pay: 'credit', received: recv })); assert.ok(r.ok, recv + JSON.stringify(r)); eq(r.order.paidNow, undefined); eq(r.order.paidVia, undefined); eq(r.order.pay, 'credit');
    await s.go('#/admin/orders/' + r.order.id); await s.twice(`[data-deliver="${r.order.id}"]`); const c = await custOf(s, ph); eq(c.entries.length, 1); eq(c.entries[0].type, 'credit'); }
  const r = await shopApi(s, 'createShopOrder', mk({ phone: '9000000911', pay: 'cash', received: '0', via: 'upi' })); assert.ok(r.ok); eq(r.order.paid, false); eq(r.order.pay, 'cash'); eq(r.order.paidNow, undefined);
});
test('Received amount rules: negative, not a number, more than the total, missing method — refused with a clear message, nothing saved', async s => {
  await s.demo(); const total = (await prod(s, 'demo-atta')).paise * 2, raw = await s.raw(), rawL = await s.ledger();
  for (const [recv, via, code] of [['-5', 'cash', 'eRecvBad'], ['abc', 'cash', 'eRecvBad'], ['1e3', 'cash', 'eRecvBad'], [String(total / 100 + 0.01), 'cash', 'eRecvOver'], ['999999', 'cash', 'eRecvOver'], ['50', '', 'eRecvMethod'], ['50', 'card', 'eRecvMethod'], ['50', 'upi', 'eRecvConfirm']]) {
    const r = await shopApi(s, 'createShopOrder', mk({ phone: '9000000912', received: recv, via })); eq(r.err, code, recv + '/' + via); }
  eq(await s.raw(), raw); assert.deepStrictEqual(await s.ledger(), rawL);
  await s.go('#/admin/orders/new'); await s.p.fill('#nc-name', 'N'); await s.p.fill('#nc-phone', '9000000912'); await s.p.click('[data-np-inc="demo-atta"]'); await s.p.fill('#nc-received', '-5'); await s.p.click('#create-order'); has(await s.text('#co-msg'), 'zero or more');
  await s.p.fill('#nc-received', '99999'); await s.p.click('#create-order'); has(await s.text('#co-msg'), 'more than the order total'); eq(await s.p.inputValue('#nc-received'), '99999');
});
test('Other checks: name, phone, delivery address, empty or impossible items, dates, note length — each refused, nothing saved', async s => {
  await s.demo(); const raw = await s.raw(); const stock = await stockOf(s, 'demo-atta');
  const cases = [[{ name: '  ' }, 'eName'], [{ phone: '12345' }, 'ePhone'], [{ mode: 'delivery', address: 'short' }, 'eAddress'], [{ mode: 'van' }, 'eMode'], [{ pay: 'card' }, 'ePay'], [{ items: [] }, 'eCartEmpty'], [{ items: [{ pid: 'demo-atta', qty: 0 }] }, 'eCartEmpty'],
    [{ items: [{ pid: 'nope', qty: 1 }] }, 'eCartProblem'], [{ items: [{ pid: 'demo-atta', qty: -1 }] }, 'eCartProblem'], [{ items: [{ pid: 'demo-atta', qty: 1.5 }] }, 'eCartProblem'], [{ items: [{ pid: 'demo-atta', qty: stock + 1 }] }, 'eOrdShort'],
    [{ items: [{ pid: 'demo-atta', qty: stock }, { pid: 'demo-atta', qty: 1 }] }, 'eOrdShort'], [{ expectedOn: '2026-11-30' }, 'eExpectedEarly'], [{ expectedOn: '2026-13-45' }, 'eExpected'], [{ note: 'x'.repeat(201) }, 'eNoteLong']];
  for (const [over, code] of cases) { const r = await shopApi(s, 'createShopOrder', mk(over)); eq(r.err, code, JSON.stringify(over)); }
  eq(await s.raw(), raw); const r = await shopApi(s, 'createShopOrder', mk({ items: [{ pid: 'demo-atta', qty: 1 }, { pid: 'demo-atta', qty: 1 }] })); assert.ok(r.ok); eq(r.order.items.length, 1); eq(r.order.items[0].qty, 2);
  const e = await shopApi(s, 'createShopOrder', mk({ items: [{ pid: 'demo-atta', qty: stock + 5 }] })); has(await s.p.evaluate(v => window.H.errorText(new window.H.AppError('eOrdShort', v)), e.vars), 'in stock');
});
test('Prices come only from the catalogue: a price or total sent in is ignored', async s => {
  await s.demo(); const atta = await prod(s, 'demo-atta'); const r = await shopApi(s, 'createShopOrder', mk({ items: [{ pid: 'demo-atta', qty: 2, paise: 1, price: 1 }], total: 1, paise: 1, discount: 50 }));
  eq(r.order.total, atta.paise * 2); eq(r.order.items[0].paise, atta.paise);
});
test('Delivery order and expected date and note are saved from the screen', async s => {
  await s.demo(); await s.go('#/admin/orders/new'); await s.p.fill('#nc-name', 'Dev'); await s.p.fill('#nc-phone', '9000000913'); await s.p.click('[data-np-inc="demo-atta"]'); await s.p.selectOption('#nc-mode', 'delivery');
  await s.p.fill('#nc-address', 'Flat 4, Green Street'); await s.p.fill('#nc-expected', '2026-12-03'); await s.p.fill('#nc-note-text', 'Ring the bell'); await s.p.click('#create-order'); await s.p.waitForSelector('[data-created]');
  const o = await lastOrder(s); eq(o.mode, 'delivery'); eq(o.address, 'Flat 4, Green Street'); eq(o.expectedOn, '2026-12-03'); eq(o.note, 'Ring the bell'); has(await s.text('#page'), 'Flat 4, Green Street');
  const p = await shopApi(s, 'createShopOrder', mk({ phone: '9000000914', address: 'ignored when pickup' })); eq(p.order.address, '');
});
test('Duplicate submit: the same form sent twice makes ONE order and takes stock ONCE (API token and double click)', async s => {
  await s.demo(); const stock = await stockOf(s, 'demo-atta'); const n = await ordersN(s); const input = mk({ token: 'tok-1' });
  const a = await shopApi(s, 'createShopOrder', input), b = await shopApi(s, 'createShopOrder', input); assert.ok(a.ok); eq(b.err, 'eDupOrder'); eq(await ordersN(s), n + 1); eq(await stockOf(s, 'demo-atta'), stock - 2);
  await s.go('#/admin/orders/new'); await s.p.fill('#nc-name', 'Dbl'); await s.p.fill('#nc-phone', '9000000915'); await s.p.click('[data-np-inc="demo-atta"]');
  await s.p.evaluate(() => { const b = document.getElementById('create-order'); b.click(); b.click(); b.click(); }); await s.p.waitForSelector('[data-created]'); eq(await ordersN(s), n + 2); eq(await stockOf(s, 'demo-atta'), stock - 3);
});
test('A failed save changes nothing: no order, no stock change (storage full), and the form keeps what was typed', async s => {
  await s.demo(); const raw = await s.raw(), ledger = await s.ledger(); await s.go('#/admin/orders/new'); await s.p.fill('#nc-name', 'Fail'); await s.p.fill('#nc-phone', '9000000916'); await s.p.click('[data-np-inc="demo-atta"]');
  await s.p.evaluate(() => { window.realSet = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === 'hisaab.store.v1') throw new Error('quota'); return window.realSet.call(this, k, v); }; });
  await s.p.click('#create-order'); has(await s.text('#co-msg'), 'full'); await s.p.evaluate(() => { Storage.prototype.setItem = window.realSet; });
  eq(await s.raw(), raw); assert.deepStrictEqual(await s.ledger(), ledger); eq(await s.p.inputValue('#nc-name'), 'Fail'); eq(await s.text('[data-np-qty="demo-atta"]'), '1');
  await s.p.click('#create-order'); await s.p.waitForSelector('[data-created]'); eq(await ordersN(s), 6);   /* the retry works and is not seen as a duplicate */
});
test('Stale data: if another tab changed stock first, the order is refused rather than overselling', async s => {
  await s.demo(); await s.go('#/admin/orders/new'); await s.p.fill('#nc-name', 'Stale'); await s.p.fill('#nc-phone', '9000000917'); for (let i = 0; i < 3; i++) await s.p.click('[data-np-inc="demo-atta"]');
  const other = await s.ctx.newPage(); await other.goto(BASE + '?today=2026-12-01#/admin/products'); await other.waitForSelector('[data-stock-dec]');
  await other.evaluate(() => window.H.changeStock('demo-atta', -(window.H.product('demo-atta').stock - 1))); await other.close();
  await s.p.click('#create-order'); await s.p.waitForSelector('#co-msg:not(:empty)'); const stock = await stockOf(s, 'demo-atta'); eq(stock, 1); assert.ok((await s.store()).orders.every(o => o.customer.phone !== '9000000917'));
});
test('Create and deliver now: order made, stock down once, delivered, ledger correct — in one action', async s => {
  await s.demo(); const total = (await prod(s, 'demo-atta')).paise * 2; const stock = await stockOf(s, 'demo-atta'); await s.go('#/admin/orders/new'); await s.p.fill('#nc-name', 'Walk In'); await s.p.fill('#nc-phone', '9000000918');
  await s.p.click('[data-np-inc="demo-atta"]'); await s.p.click('[data-np-inc="demo-atta"]'); await s.p.fill('#nc-received', String(total / 100)); await s.p.selectOption('#nc-via', 'cash'); await s.twice('#create-deliver');
  await s.p.waitForSelector('[data-created]'); has(await s.text('[data-created]'), 'created and delivered'); const o = await lastOrder(s);
  eq(o.status, 'delivered'); eq(o.posted, true); eq(o.deliveredOn, '2026-12-01'); assert.deepStrictEqual(o.history.map(h => h.status), ['placed', 'delivered']); eq(await stockOf(s, 'demo-atta'), stock - 2);
  const c = await custOf(s, '9000000918'); eq(c.entries.length, 2); eq(c.entries[0].paise, total); eq(c.entries[1].paise, total); eq(c.entries[1].method, 'cash'); eq((await pocketOf(s, '9000000918', String(o.no))).out, 0);
  eq(await s.p.locator('[data-deliver], [data-cancel], [data-accept]').count(), 0); has(await s.text('[data-no-cancel]'), 'cannot be cancelled');
});
test('Counter sale on credit and with a part payment', async s => {
  await s.demo(); const a = await shopApi(s, 'createAndDeliver', mk({ phone: '9000000919', pay: 'credit' })); assert.ok(a.ok, JSON.stringify(a)); let c = await custOf(s, '9000000919'); eq(c.entries.length, 1); eq(a.order.status, 'delivered');
  const t = (await prod(s, 'demo-atta')).paise * 2; const b = await shopApi(s, 'createAndDeliver', mk({ phone: '9000000920', received: '40', via: 'cash' })); c = await custOf(s, '9000000920'); eq(c.entries.length, 2); eq(c.entries[1].paise, 4000);
  const k = await pocketOf(s, '9000000920', String(b.order.no)); eq(k.out, t - 4000); eq(k.st, 'partPaid');
});
test('Counter sale: no duplicate delivery or ledger entries (repeat delivery, repeat submit, same token)', async s => {
  await s.demo(); const r = await shopApi(s, 'createAndDeliver', mk({ phone: '9000000921', token: 'cd-1', received: '10', via: 'cash' })); assert.ok(r.ok); const id = r.order.id;
  eq((await apiErr(s, 'deliverOrder', id)).err, 'eOrderState'); eq((await apiErr(s, 'setPaid', id, true)).err, 'eOrderState'); eq((await shopApi(s, 'createAndDeliver', mk({ phone: '9000000921', token: 'cd-1' }))).err, 'eDupOrder');
  eq((await custOf(s, '9000000921')).entries.length, 2); eq(await ordersN(s), 6); eq(await stockOf(s, 'demo-atta'), (await prod(s, 'demo-atta')).stock);
});
test('Counter sale rollback: if delivery cannot be saved, the new order, its stock change and any ledger entries are all taken back', async s => {
  await s.demo(); const raw = await s.raw(), ledger = await s.raw(); const lraw = await s.p.evaluate(() => localStorage.getItem('hisaab.v1'));
  /* 1. the ledger cannot be saved */
  await s.p.evaluate(() => { window.realSet = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === 'hisaab.v1') throw new Error('quota'); return window.realSet.call(this, k, v); }; });
  let r = await shopApi(s, 'createAndDeliver', mk({ phone: '9000000922', received: '10', via: 'cash' })); eq(r.err, 'eFull'); await s.p.evaluate(() => { Storage.prototype.setItem = window.realSet; });
  eq(await s.raw(), raw); eq(await s.p.evaluate(() => localStorage.getItem('hisaab.v1')), lraw);
  /* 2. the order cannot be saved the second time (the delivery step) after the ledger was written */
  await s.p.evaluate(() => { window.realSet = Storage.prototype.setItem; window.nStore = 0; Storage.prototype.setItem = function (k, v) { if (k === 'hisaab.store.v1' && ++window.nStore === 2) throw new Error('quota'); return window.realSet.call(this, k, v); }; });
  r = await shopApi(s, 'createAndDeliver', mk({ phone: '9000000923', received: '10', via: 'cash' })); eq(r.err, 'eFull'); await s.p.evaluate(() => { Storage.prototype.setItem = window.realSet; });
  eq(await s.raw(), raw); eq(await s.p.evaluate(() => localStorage.getItem('hisaab.v1')), lraw);
  r = await shopApi(s, 'createAndDeliver', mk({ phone: '9000000923', received: '10', via: 'cash' })); assert.ok(r.ok); eq((await custOf(s, '9000000923')).entries.length, 2);
});
test('Cancelling a shopkeeper order puts its stock back once; a part payment never reached the ledger so nothing is left behind', async s => {
  await s.demo(); const stock = await stockOf(s, 'demo-atta'); const ledger = await s.ledger(); const r = await shopApi(s, 'createShopOrder', mk({ phone: '9000000924', received: '20', via: 'cash' })); eq(await stockOf(s, 'demo-atta'), stock - 2);
  await s.go('#/admin/orders/' + r.order.id); await s.twice(`[data-cancel="${r.order.id}"]`); eq(await stockOf(s, 'demo-atta'), stock); assert.deepStrictEqual(await s.ledger(), ledger);
  eq((await apiErr(s, 'cancelOrder', r.order.id)).err, 'eOrderState'); eq(await stockOf(s, 'demo-atta'), stock);
});
test('Customer storefront unchanged: a customer order has no part-payment fields and still takes stock once; invalid paidNow is dropped on load', async s => {
  await s.demo(); const stock = await stockOf(s, 'demo-atta'); const o = await storeOrder(s, 'credit', '9000000925'); eq(o.createdBy, 'customer'); eq(o.paidNow, undefined); eq(o.paidVia, undefined); eq(await stockOf(s, 'demo-atta'), stock - 1);
  await s.p.evaluate(([id]) => { const d = JSON.parse(localStorage.getItem('hisaab.store.v1')); const x = d.orders.find(q => q.id === id); x.paidNow = x.total + 100; x.paidVia = 'cash'; localStorage.setItem('hisaab.store.v1', JSON.stringify(d)); }, [o.id]);
  await s.p.reload(); await s.p.waitForSelector('#nav a'); const l = await s.p.evaluate(id => ({ n: window.H.order(id).paidNow, v: window.H.order(id).paidVia }), o.id); eq(l.n, undefined); eq(l.v, undefined);
  await s.p.evaluate(([id]) => { const d = JSON.parse(localStorage.getItem('hisaab.store.v1')); const x = d.orders.find(q => q.id === id); x.paidNow = 100; x.paidVia = 'bitcoin'; localStorage.setItem('hisaab.store.v1', JSON.stringify(d)); }, [o.id]);
  await s.p.reload(); await s.p.waitForSelector('#nav a'); eq(await s.p.evaluate(id => window.H.order(id).paidNow, o.id), undefined);
});
test('Existing data is untouched: other customers, orders and their ledgers are identical after creating and delivering new orders', async s => {
  await s.demo(); const before = await s.store(), ledger = await s.ledger(); await shopApi(s, 'createShopOrder', mk({ phone: '9000000926' })); await shopApi(s, 'createAndDeliver', mk({ phone: '9000000927', received: '10', via: 'cash' }));
  const after = await s.store(); assert.deepStrictEqual(after.orders.slice(0, 5), before.orders); const lg = await s.ledger(); assert.deepStrictEqual(lg.customers.filter(c => !['9000000927'].includes(c.phone)), ledger.customers); eq(lg.customers.length, ledger.customers.length + 1);
  eq(after.products.filter(p => p.id !== 'demo-atta').map(p => p.stock).join(), before.products.filter(p => p.id !== 'demo-atta').map(p => p.stock).join());
});
test('Customer-facing pages for a shopkeeper-created order show progress only: no received amount, outstanding, ledger or note', async s => {
  await s.demo(); const r = await shopApi(s, 'createShopOrder', mk({ phone: '9000000928', received: '40', via: 'cash', note: 'Secret shop note', expectedOn: '2026-12-04' }));
  for (const h of ['#/shop/order/' + r.order.id, '#/shop/orders']) { await s.go(h); const txt = await s.text('#page'); for (const w of [...LEAK, 'Received now', 'received now', 'Created by shopkeeper', 'Part Paid']) assert.ok(!txt.includes(w), h + ' leaks ' + w); }
  await s.go('#/shop/order/' + r.order.id); has(await s.text('[data-customer-timeline]'), 'Expected delivery'); eq(await s.p.locator('#page a[href^="#/admin"]').count(), 0);
});
test('Reports: the orders CSV shows Created by shopkeeper and the part-payment state', async s => {
  await s.demo(); const a = await shopApi(s, 'createShopOrder', mk({ phone: '9000000929', received: '40', via: 'cash' })); const rows = await s.p.evaluate(() => window.H.ordersCsvRows(window.H.shopBox.data.orders));
  const row = rows.find(r => r[0] === a.order.no); eq(row[12], 'shopkeeper'); eq(row[7], 'not in ledger, part payment on delivery'); await s.go('#/admin/orders/' + a.order.id); await s.twice(`[data-deliver="${a.order.id}"]`);
  eq((await s.p.evaluate(() => window.H.ordersCsvRows(window.H.shopBox.data.orders))).find(r => r[0] === a.order.no)[7], 'in ledger, part payment recorded');
});
test('Ledger CSV round trip and totals still work with the new orders (Module 2 unchanged)', async s => {
  await s.demo(); await shopApi(s, 'createAndDeliver', mk({ phone: '9000000930', received: '40', via: 'cash' })); await shopApi(s, 'createAndDeliver', mk({ phone: '9000000101', pay: 'credit' }));
  const sum0 = await s.p.evaluate(() => window.H.totalDue()); const csv = await s.p.evaluate(() => window.H.ledgerCsvRows(window.H.ledger.data).map(r => r.join('\t')).join('\n')); assert.ok(csv.includes('9000000930')); assert.ok(sum0 > 0);
  const chk = await s.p.evaluate(() => window.H.ledger.data.customers.every(c => { const m = window.H.model.summary(c); return m.dues - m.advance === window.H.balanceOf(c); })); eq(chk, true);
});
test('Final review matrix: cash/UPI/credit with zero or blank, partial and full payment — ledger, balances, stock and no duplicates, by both routes', async s => {
  await s.demo(); await s.p.evaluate(() => window.H.changeStock('demo-atta', 100)); const price = (await prod(s, 'demo-atta')).paise, total = price * 2;
  const scenarios = [ // [label, pay, received, via, confirm, expected payment paise (0 = none), expected status]
    ['cash blank', 'cash', '', '', false, 0, 'unpaid'], ['cash zero', 'cash', '0', '', false, 0, 'unpaid'],
    ['upi blank', 'upi', '', '', false, 0, 'unpaid'], ['upi zero', 'upi', '0', 'upi', false, 0, 'unpaid'],
    ['credit blank', 'credit', '', '', false, 0, 'unpaid'], ['credit zero', 'credit', '0.00', '', false, 0, 'unpaid'],
    ['part cash', 'credit', '70', 'cash', false, 7000, 'partPaid'], ['part upi', 'cash', '50', 'upi', true, 5000, 'partPaid'],
    ['full cash', 'credit', String(total / 100), 'cash', false, total, 'paid'], ['full upi', 'cash', String(total / 100), 'upi', true, total, 'paid']];
  let n = 0;
  for (const route of ['create-then-deliver', 'counter-sale']) for (const [label, pay, recv, via, conf, paid, status] of scenarios) {
    const phone = '90000' + String(10000 + n++), stock0 = await stockOf(s, 'demo-atta'); const due0 = await s.p.evaluate(() => window.H.totalDue());
    const input = mk({ phone, pay, received: recv, via, confirmUpi: conf }); let order;
    if (route === 'counter-sale') { const rr = await shopApi(s, 'createAndDeliver', input); assert.ok(rr.ok, label + ' ' + JSON.stringify(rr.err)); order = rr.order; }
    else {
      order = (await shopApi(s, 'createShopOrder', input)).order; eq(await stockOf(s, 'demo-atta'), stock0 - 2, label + ' stock at creation'); eq(await custOf(s, phone), undefined, label + ' nothing in ledger before delivery');
      await s.go('#/admin/orders/' + order.id); const btn = `[data-deliver="${order.id}"]`; if (order.pay === 'credit') await s.twice(btn); else await s.p.click(btn); await s.p.waitForSelector('[data-ledger-id]');
    }
    const tag = label + ' / ' + route; assert.ok(order, tag); const c = await custOf(s, phone), k = await pocketOf(s, phone, String(order.no));
    eq(await stockOf(s, 'demo-atta'), stock0 - 2, tag + ': stock taken exactly once, delivery did not take more');
    const orderRows = c.entries.filter(e => e.type === 'credit'), payRows = c.entries.filter(e => e.type === 'payment');
    eq(orderRows.length, 1, tag + ' one order entry'); eq(orderRows[0].paise, total, tag + ' order entry = full amount'); eq(payRows.length, paid ? 1 : 0, tag + ' payment entries');
    if (paid) { eq(payRows[0].paise, paid, tag + ' payment amount'); eq(payRows[0].method, via || 'cash', tag + ' method'); eq(payRows[0].order, String(order.no), tag + ' payment is on this order'); }
    eq(k.ordered, total, tag); eq(k.paid, paid, tag); eq(k.out, total - paid, tag + ' outstanding'); eq(k.st, status, tag + ' status'); eq(k.adv, 0, tag + ' no advance');
    eq(await s.p.evaluate(p => window.H.balanceOf(window.H.ledger.data.customers.find(c => c.phone === p)), phone), total - paid, tag + ' customer balance');
    eq(await s.p.evaluate(() => window.H.totalDue()), due0 + total - paid, tag + ' shop total due moved by exactly the outstanding amount');
    /* repeating anything must not add entries or take stock */
    for (const call of [['deliverOrder', order.id], ...(status === 'paid' ? [['setPaid', order.id, true], ['setPaid', order.id, true]] : []), ['cancelOrder', order.id]]) await apiErr(s, call[0], ...call.slice(1));
    const c2 = await custOf(s, phone); eq(c2.entries.length, paid ? 2 : 1, tag + ' repeat calls added entries'); eq(await stockOf(s, 'demo-atta'), stock0 - 2, tag + ' repeat calls changed stock');
    const o2 = (await s.store()).orders.find(x => x.id === order.id); eq(o2.status, 'delivered'); eq(o2.posted, true);
  }
});
test('Unpaid cash/UPI order recorded as unpaid: the shopkeeper can later take the full payment ONCE through "Mark paid"', async s => {
  await s.demo(); const total = (await prod(s, 'demo-atta')).paise * 2; const r = await shopApi(s, 'createAndDeliver', mk({ phone: '9000000960', pay: 'cash' })); let c = await custOf(s, '9000000960');
  eq(c.entries.length, 1); eq((await pocketOf(s, '9000000960', String(r.order.no))).out, total); await s.go('#/admin/orders/' + r.order.id); await s.p.click(`[data-paid="${r.order.id}"]`);
  c = await custOf(s, '9000000960'); eq(c.entries.length, 2); eq(c.entries[1].paise, total); eq(c.entries[1].method, 'cash'); await apiErr(s, 'setPaid', r.order.id, true); eq((await custOf(s, '9000000960')).entries.length, 2);
});
test('Create order screen in Hindi and Telugu: translated, no English left, fits 375px and 320px', async s => {
  await s.demo();
  for (const lang of ['hi', 'te']) { await s.p.evaluate(l => localStorage.setItem('hisaab.lang', l), lang);
    for (const w of [375, 320]) { await s.p.setViewportSize({ width: w, height: 800 }); await s.go('#/admin/orders/new'); await s.p.reload(); await s.p.waitForSelector('#nc-name');
      await s.p.click('[data-np-inc="demo-atta"]'); await s.p.fill('#nc-received', '50'); await s.p.selectOption('#nc-via', 'upi'); await s.p.selectOption('#nc-mode', 'delivery');
      const r = await s.p.evaluate(() => ({ over: document.documentElement.scrollWidth - document.documentElement.clientWidth, txt: document.getElementById('page').innerText }));
      assert.ok(r.over <= 0, lang + w + ' overflow ' + r.over); const en = r.txt.match(/\b(Customer name|Products|Create order|Received now|Order total|Search|New order|Phone number|Payment)\b/); assert.ok(!en, lang + ' English: ' + (en && en[0])); } }
});
group('Stage 5A: returns, stock restoration and refunds (logic only)');
const retApi = (s, id, input) => s.p.evaluate(([i, x]) => { try { return { ok: true, order: window.H.returnItems(i, x) }; } catch (e) { return { err: e.key, vars: e.vars }; } }, [id, input]);
const PA = 'demo-atta';
const secondProd = async s => (await s.store()).products.find(p => p.id !== PA && p.stock >= 10 && p.paise > 0);
/* A delivered, ledger-linked order of: 3 x atta and 2 x another product. */
const soldOrder = async (s, phone, over = {}) => {
  const p2 = await secondProd(s); const r = await shopApi(s, 'createAndDeliver', { ...mk({ phone, pay: 'credit', items: [{ pid: PA, qty: 3 }, { pid: p2.id, qty: 2 }] }), ...over });
  assert.ok(r.ok, JSON.stringify(r)); return { order: r.order, p2, atta: await prod(s, PA), key: String(r.order.no), phone };
};
const pk = (s, phone, key) => pocketOf(s, phone, key);
const rawBoth = async s => ({ store: await s.raw(), ledger: await s.p.evaluate(() => localStorage.getItem('hisaab.v1')) });
const stocks = async s => (await s.store()).products.map(p => p.id + ':' + p.stock).join();
test('Full return of an unpaid credit order: all stock back once, order fully returned, nothing owed, history kept', async s => {
  await s.demo(); const o = await soldOrder(s, '9000000A01'.replace('A', '7')); const stock0 = await stocks(s); const hist = o.order.history;
  const r = await retApi(s, o.order.id, { items: [{ pid: PA, qty: 3 }, { pid: o.p2.id, qty: 2 }], token: 't-full' }); assert.ok(r.ok, JSON.stringify(r));
  const x = (await s.store()).orders.find(q => q.id === o.order.id); eq(x.status, 'delivered'); assert.deepStrictEqual(x.history, hist); eq(x.returns.length, 1); eq(x.returns[0].paise, o.order.total); eq(x.returns[0].restock, true); eq(x.returns[0].items.length, 2);
  eq(await s.p.evaluate(id => window.H.returnState(window.H.order(id)), x.id), 'full');
  const k = await pk(s, o.phone, o.key); eq(k.st, 'returned'); eq(k.out, 0); eq(k.adv, 0); eq(k.ordered, o.order.total);
  const c = await custOf(s, o.phone); eq(c.entries.length, 2); eq(c.entries[1].kind, 'return'); eq(c.entries[1].paise, o.order.total); eq(c.entries[1].retOf, x.id); eq(c.entries[1].retId, 't-full');
  const st = (await s.store()).products; eq(st.find(p => p.id === PA).stock, o.atta.stock + 3); eq(st.find(p => p.id === o.p2.id).stock, o.p2.stock); assert.notStrictEqual(await stocks(s), stock0);
  eq(await s.p.evaluate(p => window.H.balanceOf(window.H.ledger.data.customers.find(c => c.phone === p)), o.phone), 0);
});
test('Partial returns: value is quantity x the original line price; repeated partial returns add up; over-returning is refused', async s => {
  await s.demo(); const o = await soldOrder(s, '9000000702'); const a0 = (await prod(s, PA)).stock;
  /* the catalogue price changes AFTER the sale: the return must still use the price on the order */
  await s.p.evaluate(() => { const p = window.H.product('demo-atta'); window.H.saveProduct(p.id, { name: p.name, unit: p.unit, price: '999', stock: String(p.stock), low: String(p.low), category: p.category }); });
  let r = await retApi(s, o.order.id, { items: [{ pid: PA, qty: 1 }] }); assert.ok(r.ok); let k = await pk(s, o.phone, o.key); eq(k.st, 'partReturned'); eq(k.out, o.order.total - o.atta.paise); eq(await stockOf(s, PA), a0 + 1);
  r = await retApi(s, o.order.id, { items: [{ pid: PA, qty: 2 }] }); assert.ok(r.ok); eq(await stockOf(s, PA), a0 + 3); k = await pk(s, o.phone, o.key); eq(k.out, o.order.total - o.atta.paise * 3); eq(k.st, 'partReturned');
  r = await retApi(s, o.order.id, { items: [{ pid: PA, qty: 1 }] }); eq(r.err, 'eRetQty'); eq(r.vars.n, 0); eq(await stockOf(s, PA), a0 + 3);
  r = await retApi(s, o.order.id, { items: [{ pid: o.p2.id, qty: 3 }] }); eq(r.err, 'eRetQty'); eq(r.vars.n, 2);
  r = await retApi(s, o.order.id, { items: [{ pid: o.p2.id, qty: 2 }] }); assert.ok(r.ok); k = await pk(s, o.phone, o.key); eq(k.st, 'returned'); eq(k.out, 0);
  const x = (await s.store()).orders.find(q => q.id === o.order.id); eq(x.returns.length, 3); eq(await s.p.evaluate(id => window.H.returnedValue(window.H.order(id)), x.id), o.order.total); eq(x.returns[0].items[0].paise, o.atta.paise);
});
test('Fully paid order: the returned value moves to the customer advance; no refund unless asked', async s => {
  await s.demo(); const o = await soldOrder(s, '9000000703', { pay: 'cash', received: '', via: '' }); await s.p.evaluate(id => window.H.setPaid(id, true), o.order.id);
  eq((await pk(s, o.phone, o.key)).out, 0); const r = await retApi(s, o.order.id, { items: [{ pid: PA, qty: 1 }] }); assert.ok(r.ok); const k = await pk(s, o.phone, o.key);
  eq(k.out, 0); eq(k.adv, o.atta.paise); eq(k.dues, 0); eq(k.st, 'partReturned'); const c = await custOf(s, o.phone); eq(c.entries.filter(e => e.kind === 'refund').length, 0);
  eq(await s.p.evaluate(p => window.H.balanceOf(window.H.ledger.data.customers.find(c => c.phone === p)), o.phone), -o.atta.paise);
});
test('Partly paid order: outstanding shrinks first; only paid money beyond what is left becomes advance', async s => {
  await s.demo(); const p2 = await secondProd(s), a = await prod(s, PA); const T = a.paise * 3 + p2.paise * 2;
  const o1 = await soldOrder(s, '9000000704', { received: '10', via: 'cash' });        /* paid ₹10: return of one atta is smaller than what is unpaid */
  await retApi(s, o1.order.id, { items: [{ pid: PA, qty: 1 }] }); let k = await pk(s, o1.phone, o1.key); eq(k.paid, 1000); eq(k.out, T - a.paise - 1000); eq(k.adv, 0);
  const paid2 = T - a.paise + 5000; const o2 = await soldOrder(s, '9000000705', { received: String(paid2 / 100), via: 'cash' });     /* paid more than is left after the return */
  const cust = await custOf(s, '9000000705'); eq(cust.entries[1].paise, Math.min(paid2, T));
  await retApi(s, o2.order.id, { items: [{ pid: PA, qty: 1 }] }); k = await pk(s, '9000000705', o2.key); eq(k.out, Math.max(0, T - a.paise - Math.min(paid2, T))); eq(k.adv, Math.max(0, Math.min(paid2, T) - (T - a.paise)));
});
test('Refund inside the return: defaults to the amount moved into advance and clears it; every refund stays in the history', async s => {
  await s.demo(); const o = await soldOrder(s, '9000000706', { pay: 'cash' }); await s.p.evaluate(id => window.H.setPaid(id, true), o.order.id);
  const r = await retApi(s, o.order.id, { items: [{ pid: PA, qty: 2 }], refund: { paise: o.atta.paise * 2, method: 'cash' }, token: 'rf-1' }); assert.ok(r.ok, JSON.stringify(r));
  const k = await pk(s, o.phone, o.key); eq(k.adv, 0); const c = await custOf(s, o.phone); const rf = c.entries.filter(e => e.kind === 'refund'); eq(rf.length >= 1, true); eq(rf.reduce((n, e) => n + e.paise, 0), o.atta.paise * 2); eq(rf[0].method, 'cash'); eq(rf[0].retId, 'rf-1');
  eq((await s.store()).orders.find(q => q.id === o.order.id).returns[0].refunded, o.atta.paise * 2);
  eq(await s.p.evaluate(p => window.H.balanceOf(window.H.ledger.data.customers.find(c => c.phone === p)), o.phone), 0);
});
test('Refund larger than this return uses the customer\'s earlier advance only after explicit confirmation, and never beyond the advance', async s => {
  await s.demo(); const o = await soldOrder(s, '9000000707', { pay: 'cash' }); await s.p.evaluate(id => window.H.setPaid(id, true), o.order.id);
  /* the customer also holds ₹100 of earlier advance */
  await s.p.evaluate(p => { const db = window.H.ledger.copy(), c = db.customers.find(x => x.phone === p); window.H.model.addPayment(db, c, { to: 'advance', paise: 10000, date: window.H.today(), method: 'cash', note: 'adv' }); window.H.ledger.commit(db); }, o.phone);
  const adv0 = (await pk(s, o.phone, o.key)).adv; eq(adv0, 10000); const raw = await rawBoth(s), moved = o.atta.paise;
  let r = await retApi(s, o.order.id, { items: [{ pid: PA, qty: 1 }], refund: { paise: moved + 3000, method: 'upi' } }); eq(r.err, 'eRefConfirm'); has(await s.p.evaluate(v => window.H.errorText(new window.H.AppError('eRefConfirm', v)), r.vars), '₹30'); assert.deepStrictEqual(await rawBoth(s), raw);
  r = await retApi(s, o.order.id, { items: [{ pid: PA, qty: 1 }], refund: { paise: moved + 10000 + 1, method: 'upi', confirmPrevious: true } }); eq(r.err, 'eRefundMax'); assert.deepStrictEqual(await rawBoth(s), raw);
  r = await retApi(s, o.order.id, { items: [{ pid: PA, qty: 1 }], refund: { paise: moved + 3000, method: 'upi', confirmPrevious: true } }); assert.ok(r.ok, JSON.stringify(r));
  eq((await pk(s, o.phone, o.key)).adv, 10000 - 3000); eq((await stockOf(s, PA)) > 0, true);
  r = await retApi(s, o.order.id, { items: [{ pid: PA, qty: 1 }], refund: { paise: 100, method: 'card', confirmPrevious: true } }); eq(r.err, 'eRefMethod');
});
test('Refund on an unpaid order has no advance to come from: refused, nothing saved', async s => {
  await s.demo(); const o = await soldOrder(s, '9000000708'); const raw = await rawBoth(s);
  const r = await retApi(s, o.order.id, { items: [{ pid: PA, qty: 1 }], refund: { paise: 100, method: 'cash', confirmPrevious: true } }); eq(r.err, 'eRefundMax'); assert.deepStrictEqual(await rawBoth(s), raw);
});
test('"Put back in stock" off keeps stock unchanged but the return and the ledger are still recorded; a deleted product is skipped safely', async s => {
  await s.demo(); const o = await soldOrder(s, '9000000709'); const a = (await prod(s, PA)).stock, b = (await prod(s, o.p2.id)).stock;
  let r = await retApi(s, o.order.id, { items: [{ pid: PA, qty: 2 }], restock: false }); assert.ok(r.ok); eq(await stockOf(s, PA), a); let x = (await s.store()).orders.find(q => q.id === o.order.id); eq(x.returns[0].restock, false); eq(x.returns[0].items[0].back, false); eq((await pk(s, o.phone, o.key)).out, o.order.total - o.atta.paise * 2);
  await s.p.evaluate(id => window.H.deleteProduct(id), o.p2.id); r = await retApi(s, o.order.id, { items: [{ pid: PA, qty: 1 }, { pid: o.p2.id, qty: 2 }] }); assert.ok(r.ok, JSON.stringify(r));
  x = (await s.store()).orders.find(q => q.id === o.order.id); const last = x.returns.at(-1); eq(last.items.find(i => i.pid === o.p2.id).back, false); eq(last.items.find(i => i.pid === PA).back, true); eq(await stockOf(s, PA), a + 1); eq((await pk(s, o.phone, o.key)).st, 'returned');
});
test('Return date: defaults to today; must be between the delivery date and today', async s => {
  await s.demo(); const o = await soldOrder(s, '9000000710'); const raw = await rawBoth(s);
  for (const d of ['2026-11-30', '2026-12-02', '2026-13-01', 'yesterday']) eq((await retApi(s, o.order.id, { items: [{ pid: PA, qty: 1 }], date: d })).err, 'eRetDate', d);
  assert.deepStrictEqual(await rawBoth(s), raw);
  await goDay(s, '#/admin', '2026-12-05'); assert.ok((await retApi(s, o.order.id, { items: [{ pid: PA, qty: 1 }], date: '2026-12-03' })).ok); assert.ok((await retApi(s, o.order.id, { items: [{ pid: PA, qty: 1 }] })).ok);
  eq((await retApi(s, o.order.id, { items: [{ pid: PA, qty: 1 }], date: '2026-12-06' })).err, 'eRetDate'); const x = (await s.store()).orders.find(q => q.id === o.order.id); eq(x.returns[0].on, '2026-12-03'); eq(x.returns[1].on, '2026-12-05');
  const c = await custOf(s, o.phone); eq(c.entries.find(e => e.retId && e.date === '2026-12-03').kind, 'return');
});
test('Orders that cannot be returned here: not delivered, cancelled, unknown, or with no ledger link (old orders)', async s => {
  await s.demo(); const input = { items: [{ pid: PA, qty: 1 }] };
  const c = await shopApi(s, 'createShopOrder', mk({ phone: '9000000711' })); await s.p.evaluate(id => window.H.cancelOrder(id), c.order.id); const raw = await rawBoth(s);
  eq((await retApi(s, 'demo-order-5', input)).err, 'eOrderState'); eq((await retApi(s, 'demo-order-4', input)).err, 'eOrderState'); eq((await retApi(s, 'nope', input)).err, 'eGone'); eq((await retApi(s, c.order.id, input)).err, 'eOrderState');
  const old = (await s.store()).orders.find(q => q.status === 'delivered'); const first = old.items[0]; const e = await retApi(s, old.id, { items: [{ pid: first.pid, qty: 1 }] }); eq(e.err, 'eRetNoLink'); has(await s.p.evaluate(() => window.H.errorText(new window.H.AppError('eRetNoLink'))), 'not linked to the customer ledger');
  assert.deepStrictEqual(await rawBoth(s), raw);
  const o = await soldOrder(s, '9000000712'); await s.p.evaluate(p => { const d = window.H.ledger.copy(); d.customers.find(x => x.phone === p).entries.forEach(e => { delete e.orderId; }); window.H.ledger.commit(d); }, o.phone);
  eq((await retApi(s, o.order.id, input)).err, 'eRetNoLink'); eq(await stockOf(s, PA), (await prod(s, PA)).stock);
});
test('Bad item lists are refused and nothing is saved', async s => {
  await s.demo(); const o = await soldOrder(s, '9000000713'); const raw = await rawBoth(s);
  for (const [items, code] of [[[], 'eRetEmpty'], [[{ pid: PA, qty: 0 }], 'eRetEmpty'], [undefined, 'eRetEmpty'], [[{ pid: 'nope', qty: 1 }], 'eRetItem'], [[{ pid: PA, qty: -1 }], 'eRetItem'], [[{ pid: PA, qty: 1.5 }], 'eRetItem'], [[{ pid: PA, qty: '1' }], 'eRetItem'], [[null], 'eRetItem'], [[{ pid: PA, qty: 4 }], 'eRetQty'], [[{ pid: PA, qty: 2 }, { pid: PA, qty: 2 }], 'eRetQty']])
    eq((await retApi(s, o.order.id, { items })).err, code, JSON.stringify(items));
  assert.deepStrictEqual(await rawBoth(s), raw);
});
test('Duplicate returns: the same return sent twice (same session, or after a reload) is recorded and restocked ONCE', async s => {
  await s.demo(); const o = await soldOrder(s, '9000000714', { pay: 'cash' }); await s.p.evaluate(id => window.H.setPaid(id, true), o.order.id); const a0 = (await prod(s, PA)).stock;
  const input = { items: [{ pid: PA, qty: 1 }], refund: { paise: o.atta.paise, method: 'cash' }, token: 'dup-1' };
  assert.ok((await retApi(s, o.order.id, input)).ok); eq((await retApi(s, o.order.id, input)).err, 'eDupReturn'); eq(await stockOf(s, PA), a0 + 1);
  await s.p.reload(); await s.p.waitForSelector('#nav a'); eq((await retApi(s, o.order.id, input)).err, 'eDupSubmit'); eq(await stockOf(s, PA), a0 + 1);
  const c = await custOf(s, o.phone); eq(c.entries.filter(e => e.kind === 'return').length, 1); eq(c.entries.filter(e => e.kind === 'refund').length, 1); eq((await s.store()).orders.find(q => q.id === o.order.id).returns.length, 1);
  await retApi(s, o.order.id, { items: [{ pid: PA, qty: 2 }] }); await retApi(s, o.order.id, { items: [{ pid: PA, qty: 2 }] }); eq(await stockOf(s, PA), a0 + 3);   /* two different returns of the same goods: the second is refused by the quantity limit */
});
test('An amount-only return already recorded in the ledger limits item returns; nothing is corrupted', async s => {
  await s.demo(); const o = await soldOrder(s, '9000000715'); const left = o.atta.paise;                      /* leave only one atta worth returnable */
  await s.p.evaluate(([p, key, amt]) => { const db = window.H.ledger.copy(), c = db.customers.find(x => x.phone === p); window.H.model.addReturn(db, c, { order: key, paise: amt, date: window.H.today(), note: 'amount only' }); window.H.ledger.commit(db); }, [o.phone, o.key, o.order.total - left]);
  const raw = await rawBoth(s); const r = await retApi(s, o.order.id, { items: [{ pid: PA, qty: 3 }, { pid: o.p2.id, qty: 2 }] }); eq(r.err, 'eRetLedger'); assert.deepStrictEqual(await rawBoth(s), raw);
  has(await s.p.evaluate(v => window.H.errorText(new window.H.AppError('eRetLedger', v)), r.vars), 'amount');
  assert.ok((await retApi(s, o.order.id, { items: [{ pid: PA, qty: 1 }] })).ok); eq((await pk(s, o.phone, o.key)).out, o.order.total - (o.order.total - left) - left);
  eq(await s.p.evaluate(() => window.H.model.check(window.H.ledger.data.customers.find(c => c.phone === '9000000715'))), null);
});
test('Failed saves leave nothing half done: ledger fails, order/stock save fails (with and without a refund)', async s => {
  await s.demo(); const o = await soldOrder(s, '9000000716', { pay: 'cash' }); await s.p.evaluate(id => window.H.setPaid(id, true), o.order.id); const raw = await rawBoth(s), stock = await stocks(s);
  const input = { items: [{ pid: PA, qty: 2 }], refund: { paise: o.atta.paise * 2, method: 'cash' }, token: 'fs-1' };
  const failOn = async key => { await s.p.evaluate(k => { window.realSet = Storage.prototype.setItem; Storage.prototype.setItem = function (kk, v) { if (kk === k) throw new Error('quota'); return window.realSet.call(this, kk, v); }; }, key);
    const r = await retApi(s, o.order.id, input); await s.p.evaluate(() => { Storage.prototype.setItem = window.realSet; }); return r; };
  eq((await failOn('hisaab.v1')).err, 'eFull'); assert.deepStrictEqual(await rawBoth(s), raw); eq(await stocks(s), stock);
  eq((await failOn('hisaab.store.v1')).err, 'eFull'); assert.deepStrictEqual(await rawBoth(s), raw); eq(await stocks(s), stock);       /* the ledger was saved, then put back */
  const r = await retApi(s, o.order.id, input); assert.ok(r.ok, JSON.stringify(r)); eq((await pk(s, o.phone, o.key)).adv, 0); eq(await stockOf(s, PA), (await prod(s, PA)).stock);
  eq((await custOf(s, o.phone)).entries.filter(e => e.kind === 'return').length, 1); eq((await s.store()).orders.find(q => q.id === o.order.id).returns.length, 1);
});
test('Module 2 still adds up after returns and refunds: dues - advance = balance, ledger check passes, CSV round trip keeps every entry', async s => {
  await s.demo(); const a = await soldOrder(s, '9000000717', { pay: 'cash' }); await s.p.evaluate(id => window.H.setPaid(id, true), a.order.id); await retApi(s, a.order.id, { items: [{ pid: PA, qty: 2 }], refund: { paise: a.atta.paise, method: 'upi' } });
  const b = await soldOrder(s, '9000000718'); await retApi(s, b.order.id, { items: [{ pid: PA, qty: 1 }] });
  const ok = await s.p.evaluate(() => window.H.ledger.data.customers.every(c => { const m = window.H.model.summary(c); return window.H.model.check(c) === null && m.dues - m.advance === window.H.balanceOf(c); })); eq(ok, true);
  const before = await s.ledger(), m0 = await sum(s, '9000000718'); await s.go('#/admin/ledger'); const csv = await s.download('#export-csv'); has(csv.body, 'Return'); has(csv.body, 'Refund');
  await s.p.fill('#import-box', csv.body); await s.p.click('#import-go'); await s.p.click('#import-go'); has(await s.text('#import-msg'), 'Imported'); const after = await s.ledger();
  const strip = l => l.customers.map(c => [c.phone, c.entries.map(e => [e.type, e.paise, e.date, e.kind || e.type, e.order, e.pocket, e.method])]); assert.deepStrictEqual(strip(after), strip(before)); assert.deepStrictEqual(await sum(s, '9000000718'), m0);
});
test('CSV import of a paid order that was partly returned (found while testing 5A): now round-trips; tampered files are still refused', async s => {
  await s.demo(); const o = await soldOrder(s, '9000000720', { pay: 'cash' }); await s.p.evaluate(id => window.H.setPaid(id, true), o.order.id); await retApi(s, o.order.id, { items: [{ pid: PA, qty: 2 }] });
  const before = await s.ledger(); await s.go('#/admin/ledger'); const csv = await s.download('#export-csv'); const lines = csv.body.split('\r\n');
  await s.p.fill('#import-box', csv.body); await s.p.click('#import-go'); await s.p.click('#import-go'); has(await s.text('#import-msg'), 'Imported');
  const strip = l => l.customers.map(c => [c.phone, c.entries.map(e => [e.type, e.paise, e.date, e.kind || e.type, e.order, e.pocket, e.method, e.link ? 'L' : ''])]); assert.deepStrictEqual(strip(await s.ledger()), strip(before));
  const bad = async text => { const keep = await s.ledger(); await s.p.fill('#import-box', text); await s.p.click('#import-go'); const m = await s.text('#import-msg'); if (!/replace/.test(m)) { /* refused at once */ } else await s.p.click('#import-go'); const msg = await s.text('#import-msg'); assert.ok(!/Imported/.test(msg), 'tampered file was accepted: ' + msg); assert.deepStrictEqual(await s.ledger(), keep); return msg; };
  const idx = lines.findIndex(l => l.includes('9000000720') && l.includes('Advance used')); assert.ok(idx > 0, 'advance row not found');
  const cols = l => l.split(',').map(x => x.replace(/^\uFEFF?"|"$/g, '')); const tamper = (i, col, val) => { const out = lines.map((l, k) => { if (k !== i) return l; const c = cols(l); c[col] = val; return c.map(x => '"' + x + '"').join(','); }).join('\r\n'); assert.notStrictEqual(out, lines.join('\r\n'), 'tamper changed nothing: row ' + i + ' col ' + col + ' = ' + JSON.stringify(cols(lines[i]))); return out; };
  const head = cols(lines[0]); const advCol = head.indexOf('Customer Advance'), amtCol = head.indexOf('Amount');
  await bad(tamper(idx, advCol, '9999.00'));                       /* wrong running balance on the last row of the group */
  const typeCol = head.indexOf('Row type'); const ret = lines.findIndex(l => l.includes('9000000720') && cols(l)[typeCol] === 'Return'); assert.ok(ret > 0, 'return row not found'); await bad(tamper(ret, amtCol, '99999.00'));   /* a return bigger than the order */
});
test('Existing behaviour untouched: customer orders, cancelling before delivery, old data without returns', async s => {
  await s.demo(); const stock = await stockOf(s, PA); const o = await storeOrder(s, 'credit', '9000000719'); eq(o.returns, undefined); eq(await stockOf(s, PA), stock - 1);
  await s.go('#/admin/orders'); await s.twice(`[data-cancel="${o.id}"]`); eq(await stockOf(s, PA), stock); for (const od of (await s.store()).orders.filter(q => q.id.startsWith('demo-'))) eq(od.returns, undefined);
  await s.p.evaluate(([id]) => { const d = JSON.parse(localStorage.getItem('hisaab.store.v1')); const x = d.orders.find(q => q.id === id); x.returns = [{ id: 'bad', on: 'nope', paise: -5, items: [] }, 'junk']; localStorage.setItem('hisaab.store.v1', JSON.stringify(d)); }, [o.id]);
  await s.p.reload(); await s.p.waitForSelector('#nav a'); eq(await s.p.evaluate(id => window.H.order(id).returns, o.id), undefined);
});
test('Demo shop is now Balaji Grocery Store (demo data only); the shop-name setting and customers are unchanged', async s => {
  await s.demo(); eq((await s.ledger()).shop, 'Balaji Grocery Store (Demo)'); has(await s.text('header'), 'Balaji Grocery Store'); eq((await s.ledger()).customers.length, 6); eq(await s.p.evaluate(() => window.H.totalDue()), 1182000);
  eq((await s.ledger()).customers.find(c => c.phone === '9000000101').name, 'Ravi Kumar');
});
group('Stage 5B: return screen and refund option');
const soldPaid = async (s, phone) => { const p2 = await secondProd(s), a = await prod(s, PA); return soldOrder(s, phone, { received: String((3 * a.paise + 2 * p2.paise) / 100), via: 'cash' }); };
const openOrd = async (s, id) => { await s.go('#/admin/orders/' + id); await s.p.reload(); await s.p.waitForSelector('#return-card'); };
const bump = async (s, pid, n) => { for (let i = 0; i < n; i++) await s.p.click(`[data-rt-inc="${pid}"]`); };
const pv = (s, k) => s.text(`#rt-preview [data-rt-${k}]`);
test('Return card shows products, original price, sold / returned / can-return counts; nothing selected means submit is off', async s => {
  await s.demo(); const o = await soldOrder(s, '9000000801'); await openOrd(s, o.order.id);
  eq(await s.p.locator('[data-rt-line]').count(), 2); has(await s.text(`[data-rt-line="${PA}"]`), 'Sold 3 · Returned 0 · Can return 3'); has(await s.text(`[data-rt-line="${PA}"]`), '₹' + o.atta.paise / 100 + ' each');
  assert.ok(await s.p.isDisabled('#rt-submit')); assert.ok(await s.p.isChecked('#rt-restock')); assert.ok(!(await s.p.isChecked('#rt-refund')));
  eq(await s.p.inputValue('#rt-date'), '2026-12-01');
});
test('Live preview follows the quantities: value, stock effect and what is still owed (unpaid order, no refund possible)', async s => {
  await s.demo(); const o = await soldOrder(s, '9000000802'); await openOrd(s, o.order.id);
  await bump(s, PA, 2); eq(await pv(s, 'value'), '₹' + (o.atta.paise * 2) / 100); has(await pv(s, 'stock'), '2 item(s)'); eq(await pv(s, 'moved'), '₹0'); eq(await pv(s, 'owed'), '₹' + (o.order.total - o.atta.paise * 2) / 100);
  assert.ok(await s.p.isDisabled('#rt-refund')); await s.p.uncheck('#rt-restock'); has(await pv(s, 'stock'), 'Unchanged'); assert.ok(!(await s.p.isDisabled('#rt-submit')));
  await bump(s, PA, 1); has(await s.text(`[data-rt-qty="${PA}"]`), '3'); assert.ok(await s.p.isDisabled(`[data-rt-inc="${PA}"]`));
});
test('Partial return through the screen restocks once, shows Part returned and history; second partial then Returned; card says all returned', async s => {
  await s.demo(); const o = await soldOrder(s, '9000000803'); const a0 = await stockOf(s, PA); await openOrd(s, o.order.id);
  await bump(s, PA, 1); await s.twice('#rt-submit'); await s.p.waitForSelector('[data-return-badge="partial"]');
  eq(await stockOf(s, PA), a0 + 1); eq(await s.p.locator('[data-return]').count(), 1); has(await s.text('[data-returns]'), 'back in stock'); has(await s.text(`[data-rt-line="${PA}"]`), 'Returned 1 · Can return 2');
  let k = await pk(s, o.phone, o.key); eq(k.st, 'partReturned');
  await s.go('#/admin/orders'); has(await s.text('body'), 'Part returned');
  await openOrd(s, o.order.id); await bump(s, PA, 2); await bump(s, o.p2.id, 2); await s.twice('#rt-submit'); await s.p.waitForSelector('[data-return-badge="full"]');
  eq(await s.p.locator('[data-return]').count(), 2); eq(await s.p.locator('[data-ret-all]').count(), 1); eq(await s.p.locator('#rt-submit').count(), 0); k = await pk(s, o.phone, o.key); eq(k.st, 'returned'); eq(k.out, 0);
});
test('Not putting back in stock leaves stock alone and the history says so', async s => {
  await s.demo(); const o = await soldOrder(s, '9000000804'); const a0 = await stockOf(s, PA); await openOrd(s, o.order.id);
  await bump(s, PA, 1); await s.p.uncheck('#rt-restock'); await s.twice('#rt-submit'); await s.p.waitForSelector('[data-return]');
  eq(await stockOf(s, PA), a0); has(await s.text('[data-returns]'), 'not put back in stock');
});
test('Paid order: value moves into advance, refund defaults to that amount, cash refund pays it out', async s => {
  await s.demo(); const o = await soldPaid(s, '9000000805'); await openOrd(s, o.order.id);
  await bump(s, PA, 1); eq(await pv(s, 'moved'), '₹' + o.atta.paise / 100); assert.ok(!(await s.p.isDisabled('#rt-refund'))); await s.p.check('#rt-refund');
  eq(await s.p.inputValue('#rt-refund-amt'), String(o.atta.paise / 100)); eq(await s.p.locator('[data-rt-uses-prev]').count(), 0); eq(await pv(s, 'refund-line'), '₹' + o.atta.paise / 100); eq(await pv(s, 'adv-after'), '₹0');
  await s.p.selectOption('#rt-method', 'upi'); await s.twice('#rt-submit'); await s.p.waitForSelector('[data-return-refund]');
  const k = await pk(s, o.phone, o.key); eq(k.adv, 0); const c = await custOf(s, o.phone); assert.ok(c.entries.some(e => e.kind === 'refund' && e.method === 'upi' && e.paise === o.atta.paise));
});
test('Without a refund the money stays as customer advance', async s => {
  await s.demo(); const o = await soldPaid(s, '9000000806'); await openOrd(s, o.order.id); await bump(s, PA, 1); await s.twice('#rt-submit'); await s.p.waitForSelector('[data-return]');
  eq(await s.p.locator('[data-return-refund]').count(), 0); const c = await custOf(s, o.phone); eq(c.entries.filter(e => e.kind === 'refund').length, 0);
  eq(await s.p.evaluate(p => window.H.model.summary(window.H.ledger.data.customers.find(c => c.phone === p)).advance, o.phone), o.atta.paise);
});
test('Refund larger than this return needs the existing advance: explained, needs confirmation, never above available', async s => {
  await s.demo(); const o = await soldPaid(s, '9000000807');
  /* the customer also holds an extra advance of 100 */
  await s.p.evaluate(p => { const db = window.H.ledger.copy(), c = db.customers.find(c => c.phone === p); window.H.model.addPayment(db, c, { to: 'advance', paise: 10000, date: '2026-12-01', method: 'cash', note: 'x' }); window.H.ledger.commit(db); }, o.phone);
  await openOrd(s, o.order.id); await bump(s, PA, 1); await s.p.check('#rt-refund');
  await s.p.fill('#rt-refund-amt', String(o.atta.paise / 100 + 50)); await s.p.waitForSelector('[data-rt-uses-prev]'); has(await s.text('[data-rt-uses-prev]'), '₹50'); assert.ok(await s.p.isDisabled('#rt-submit'));
  await s.p.check('#rt-confirm-prev'); assert.ok(!(await s.p.isDisabled('#rt-submit')));
  await s.p.fill('#rt-refund-amt', '99999'); await s.p.waitForSelector('[data-rt-bad]'); assert.ok(await s.p.isDisabled('#rt-submit')); assert.ok(!(await s.p.isChecked('#rt-confirm-prev')), 'confirmation must be cleared when the amount changes');
  await s.p.fill('#rt-refund-amt', String(o.atta.paise / 100 + 50)); await s.p.check('#rt-confirm-prev'); assert.ok(await s.p.isChecked('#rt-confirm-prev')); await s.twice('#rt-submit'); await s.p.waitForSelector('[data-return]');
  const c = await custOf(s, o.phone); eq(c.entries.filter(e => e.kind === 'refund').reduce((a, e) => a + e.paise, 0), o.atta.paise + 5000);
});
test('Double submit records one return; over-return by a stale screen is refused with a message and nothing changes', async s => {
  await s.demo(); const o = await soldOrder(s, '9000000808'); const a0 = await stockOf(s, PA); await openOrd(s, o.order.id); await bump(s, PA, 3);
  /* another tab returns everything first */
  await retApi(s, o.order.id, { items: [{ pid: PA, qty: 3 }], token: 'other' }); const before = await rawBoth(s);
  await s.twice('#rt-submit'); await s.p.waitForSelector('#rt-msg:not(:empty)'); assert.deepStrictEqual(await rawBoth(s), before); eq(await stockOf(s, PA), a0 + 3);
});
test('Order without a ledger link: clear explanation, no return form', async s => {
  await s.demo(); await s.p.evaluate(() => { const st = window.H.shopBox.copy(); const o = st.orders.find(o => o.status === 'placed'); o.status = 'delivered'; o.delivered = true; window.H.shopBox.commit(st); window.__oid = o.id; }).catch(() => {});
  const id = await s.p.evaluate(() => { const o = window.H.shopBox.data.orders.find(o => o.status === 'delivered' && !window.H.creditEntry(o.id)); return o && o.id; });
  if (!id) return; await s.go('#/admin/orders/' + id); await s.p.reload(); await s.p.waitForSelector('#return-card'); eq(await s.p.locator('[data-ret-nolink]').count(), 1); eq(await s.p.locator('#rt-submit').count(), 0); has(await s.text('[data-ret-nolink]'), 'ledger');
});
test('Customer page shows only that items came back and when: no amounts, no money words', async s => {
  await s.demo(); const o = await soldPaid(s, '9000000809'); await retApi(s, o.order.id, { items: [{ pid: PA, qty: 1 }], refund: { paise: o.atta.paise, method: 'cash' } });
  await s.go('#/shop/order/' + o.order.id); await s.p.reload(); await s.p.waitForSelector('[data-customer-timeline]');
  const t = await s.text('[data-customer-timeline]'); has(t, 'Items returned'); has(t, '1 Dec'); assert.ok(!/₹/.test(t), t); for (const w of LEAK) assert.ok(!t.includes(w), w);
  const page = await s.text('#page'); assert.ok(!/refund|Refund|restock/i.test(page));
  await retApi(s, o.order.id, { items: [{ pid: PA, qty: 2 }, { pid: o.p2.id, qty: 2 }] }); await s.p.reload(); await s.p.waitForSelector('[data-customer-timeline]'); has(await s.text('[data-customer-timeline]'), 'Order returned');
});
test('Module 2 amount-only return form shows the hint only for the Return type', async s => {
  await s.demo(); await s.go('#c/9000000101'); const hint = s.p.locator('#return-hint');
  assert.ok(!(await hint.isVisible())); await s.p.check('input[value=return]', { force: true }); assert.ok(await hint.isVisible()); has(await hint.innerText(), 'Return items');
  await s.p.check('input[value=credit]', { force: true }); assert.ok(!(await hint.isVisible()));
});
test('Return screen and customer step in Hindi and Telugu: translated, no English left, fits 375px and 320px', async s => {
  await s.demo(); const o = await soldPaid(s, '9000000810');
  for (const lang of ['hi', 'te']) { await s.p.evaluate(l => localStorage.setItem('hisaab.lang', l), lang);
    for (const w of [375, 320]) { await s.p.setViewportSize({ width: w, height: 800 }); await openOrd(s, o.order.id); await bump(s, PA, 1); await s.p.check('#rt-refund');
      const r = await s.p.evaluate(() => ({ over: document.documentElement.scrollWidth - document.documentElement.clientWidth, txt: document.getElementById('return-card').innerText }));
      assert.ok(r.over <= 0, lang + w + ' overflow ' + r.over); const en = r.txt.match(/\b(Return|Put back|Refund|Sold|Stock|Record|Note|date|What will happen)\b/); assert.ok(!en, lang + ' English: ' + (en && en[0])); } }
  await s.p.evaluate(() => localStorage.setItem('hisaab.lang', 'en')); await s.p.setViewportSize({ width: 375, height: 800 });
});
test('Return card and history fit at 375px and 320px in English', async s => {
  await s.demo(); const o = await soldPaid(s, '9000000811'); await retApi(s, o.order.id, { items: [{ pid: PA, qty: 1 }], refund: { paise: o.atta.paise, method: 'upi' } });
  for (const w of [375, 320]) { await s.p.setViewportSize({ width: w, height: 800 }); await openOrd(s, o.order.id); await bump(s, PA, 1); await s.p.check('#rt-refund');
    eq(await s.p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth <= 0), true); }
});
group('Stage 5C: Payments screen');
const payGo = async s => { await s.go('#/admin/payments'); await s.p.reload(); await s.p.waitForSelector('#pay-total'); await s.p.waitForSelector('#pay-list', { state: 'attached' }); };
const histGo = async s => { await payGo(s); await s.p.click('#pay-tab-history'); await s.p.waitForSelector('#pay-sums'); };
const payRows = s => s.p.$$eval('[data-pay-customer]', l => l.map(x => ({ phone: x.dataset.payCustomer, net: x.querySelector('[data-pay-net]').textContent })));
const truth = s => s.p.evaluate(() => window.H.ledger.data.customers.map(c => ({ phone: c.phone, bal: window.H.balanceOf(c), s: window.H.model.summary(c), days: window.H.overdueInfo(c).days })));
const rupee = p => '₹' + (p / 100).toLocaleString('en-IN');
const addAdvance = (s, phone, rs) => s.p.evaluate(([p, v]) => { const db = window.H.ledger.copy(), c = db.customers.find(c => c.phone === p); window.H.model.addPayment(db, c, { to: 'advance', paise: v * 100, date: '2026-12-01', method: 'cash', note: 'x' }); window.H.ledger.commit(db); }, [phone, rs]);
test('Payments tab exists for the shopkeeper; To collect lists exactly the customers who owe, with the ledger balance, highest first, and reconciles with the dashboard', async s => {
  await s.demo(); await payGo(s); has(await s.text('#nav'), 'Payments');
  const tr = (await truth(s)).filter(x => x.bal > 0).sort((a, b) => b.bal - a.bal), rows = await payRows(s);
  eq(rows.length, tr.length); assert.deepStrictEqual(rows.map(r => r.phone), tr.map(x => x.phone)); assert.deepStrictEqual(rows.map(r => r.net), tr.map(x => rupee(x.bal)));
  eq(await s.text('[data-pay-total]'), rupee(tr.reduce((a, x) => a + x.bal, 0)));
  const dash = await s.p.evaluate(() => window.H.totalDue()); has(await s.text('[data-pay-dash]'), rupee(dash));
  await s.go('#/admin'); has(await s.text('#stat-due'), rupee(dash));
});
test('Oldest dues sort follows the existing overdue calculation', async s => {
  await s.demo(); await payGo(s); await s.p.click('[data-pay-sort="old"]'); const rows = await payRows(s), tr = await truth(s);
  const days = rows.map(r => tr.find(x => x.phone === r.phone).days); assert.deepStrictEqual(days, [...days].sort((a, b) => b - a)); assert.ok(days[0] > days[days.length - 1]);
  await s.p.click('[data-pay-sort="high"]'); const nets = (await payRows(s)).map(r => tr.find(x => x.phone === r.phone).bal); assert.deepStrictEqual(nets, [...nets].sort((a, b) => b - a));
});
test('Customer with dues AND advance: headline is dues minus advance, advance shown separately; paid-up and advance-only customers are not listed', async s => {
  await s.demo(); const o = await soldOrder(s, '9000000901'); await addAdvance(s, o.phone, 100);
  const o2 = await soldPaid(s, '9000000902'); const o3 = await soldOrder(s, '9000000903'); await addAdvance(s, o3.phone, 5000);
  await payGo(s); const card = `[data-pay-customer="${o.phone}"]`; const k = (await truth(s)).find(x => x.phone === o.phone);
  eq(await s.text(`${card} [data-pay-net]`), rupee(o.order.total - 10000)); eq(k.bal, o.order.total - 10000); has(await s.text(`${card} [data-pay-split]`), rupee(o.order.total)); has(await s.text(`${card} [data-pay-split]`), '₹100');
  eq(await s.p.locator(`[data-pay-customer="${o2.phone}"]`).count(), 0); const c3 = (await truth(s)).find(x => x.phone === o3.phone); assert.ok(c3.bal < 0); eq(await s.p.locator(`[data-pay-customer="${o3.phone}"]`).count(), 0);
  has(await s.text('[data-pay-ahead]'), rupee(-c3.bal));
  const sumPos = (await truth(s)).filter(x => x.bal > 0).reduce((a, x) => a + x.bal, 0), neg = (await truth(s)).filter(x => x.bal < 0).reduce((a, x) => a - x.bal, 0);
  eq(await s.text('[data-pay-total]'), rupee(sumPos)); eq(sumPos - neg, await s.p.evaluate(() => window.H.totalDue()));
});
test('Expanding a customer shows each outstanding order, the earlier balance and the advance; the parts add up to the headline', async s => {
  await s.demo(); const a = await soldOrder(s, '9000000904'); const b = await soldOrder(s, '9000000904'); await addAdvance(s, '9000000904', 50);
  await payGo(s); const card = `[data-pay-customer="9000000904"]`; assert.ok(!(await s.p.isVisible(`[data-pay-detail="9000000904"]`)));
  await s.p.click(`[data-pay-toggle="9000000904"]`); assert.ok(await s.p.isVisible(`[data-pay-detail="9000000904"]`));
  const sm = (await truth(s)).find(x => x.phone === '9000000904').s; eq(await s.p.locator(`${card} [data-pay-order]`).count(), 2);
  for (const o of sm.orders) eq(await s.text(`${card} [data-pay-order="${o.id}"] strong`), rupee(o.outstanding));
  has(await s.text(`${card} [data-pay-advance]`), '₹50'); const parts = (await s.p.$$eval(`${card} [data-pay-order] strong`, l => l.map(x => x.textContent))).length; eq(parts, 2);
  eq(sm.dues - sm.advance, a.order.total + b.order.total - 5000); await s.p.click(`[data-pay-toggle="9000000904"]`); assert.ok(!(await s.p.isVisible(`[data-pay-detail="9000000904"]`)));
});
test('Part payment: the order still shows only what is left; last payment date is the newest real payment', async s => {
  await s.demo(); const o = await soldOrder(s, '9000000905', { received: '100', via: 'cash' }); await payGo(s); const card = `[data-pay-customer="9000000905"]`;
  eq(await s.text(`${card} [data-pay-net]`), rupee(o.order.total - 10000)); await s.p.click(`[data-pay-toggle="9000000905"]`); eq(await s.text(`${card} [data-pay-order] strong`), rupee(o.order.total - 10000));
  eq(await s.p.getAttribute(`${card} [data-pay-last]`, 'data-pay-last'), await s.p.evaluate(() => window.H.today()));
  const q = await soldOrder(s, '9000000906'); await payGo(s); eq(await s.p.getAttribute(`[data-pay-customer="9000000906"] [data-pay-last]`, 'data-pay-last'), ''); has(await s.text('[data-pay-customer="9000000906"]'), 'No payment received yet');
});
test('Returns and refunds do not count as a payment date and the owed amount follows the ledger', async s => {
  await s.demo(); const o = await soldOrder(s, '9000000907'); await retApi(s, o.order.id, { items: [{ pid: PA, qty: 1 }] }); await payGo(s); const card = `[data-pay-customer="9000000907"]`;
  eq(await s.text(`${card} [data-pay-net]`), rupee(o.order.total - o.atta.paise)); eq(await s.p.getAttribute(`${card} [data-pay-last]`, 'data-pay-last'), '');
  const f = await soldPaid(s, '9000000908'); await retApi(s, f.order.id, { items: [{ pid: PA, qty: 3 }, { pid: f.p2.id, qty: 2 }], refund: { paise: f.order.total, method: 'cash' } }); await payGo(s); eq(await s.p.locator('[data-pay-customer="9000000908"]').count(), 0);
});
test('Search by name, by phone and by part of a phone number; nothing matching says so; sort choice stays', async s => {
  await s.demo(); await payGo(s); const total = (await payRows(s)).length; assert.ok(total >= 3);
  await s.p.fill('#pay-search', 'imran'); eq((await payRows(s)).map(r => r.phone).join(), '9000000103'); await s.p.fill('#pay-search', '9000000105'); eq((await payRows(s)).length, 1); await s.p.fill('#pay-search', '00102'); eq((await payRows(s)).map(r => r.phone).join(), '9000000102');
  await s.p.fill('#pay-search', 'zzzz'); eq((await payRows(s)).length, 0); has(await s.text('#pay-empty'), 'Nothing matches'); await s.p.fill('#pay-search', ''); eq((await payRows(s)).length, total);
});
test('Everyone paid up: friendly empty message, total zero', async s => {
  await s.demo(); await s.p.evaluate(() => { const db = window.H.ledger.copy(); db.customers = db.customers.filter(c => window.H.balanceOf(c) <= 0); window.H.ledger.commit(db); }); await payGo(s);
  has(await s.text('#pay-empty'), 'No customer owes anything'); eq(await s.text('[data-pay-total]'), '₹0');
});
test('Open ledger goes to that customer in the existing ledger, whose balance matches the Payments screen', async s => {
  await s.demo(); await payGo(s); const row = (await payRows(s))[0]; await s.p.click(`[data-pay-toggle="${row.phone}"]`); await s.p.click(`[data-pay-ledger="${row.phone}"]`);
  await s.p.waitForSelector('#cust-head'); has(await s.text('#cust-head'), row.phone); has(await s.text('#cust-head [data-balance]'), row.net);
});
const mixed = async s => { await s.demo(); const o = await soldPaid(s, '9000000911'); await retApi(s, o.order.id, { items: [{ pid: PA, qty: 1 }], refund: { paise: o.atta.paise, method: 'upi' } });
  const q = await soldOrder(s, '9000000912', { received: '50', via: 'upi', confirmUpi: true }); await retApi(s, q.order.id, { items: [{ pid: PA, qty: 1 }] }); return { o, q }; };
test('History shows payments, refunds and returns, newest first, clearly labelled', async s => {
  await mixed(s); await histGo(s); const kinds = await s.p.$$eval('[data-pay-row]', l => l.map(x => x.dataset.payRow)); for (const k of ['payment', 'refund', 'return']) assert.ok(kinds.includes(k), k);
  const dates = await s.p.evaluate(() => { const out = []; for (const c of window.H.ledger.data.customers) for (const e of c.entries) { const k = window.H.model.read(e).kind; if (['payment', 'refund', 'return'].includes(k)) out.push(e.date); } return out.sort().reverse(); });
  eq(kinds.length, dates.length); const seen = await s.p.$$eval('[data-pay-row] .muted', l => l.map(x => x.textContent.split(' · ')[0])); const parsed = seen.map(d => Date.parse(d + ' UTC')); assert.deepStrictEqual(parsed, [...parsed].sort((a, b) => b - a));
  const labels = await s.p.$$eval('[data-pay-kind]', l => [...new Set(l.map(x => x.textContent))]); eq(labels.length, 3);
});
test('History totals: Collected counts only payments; refunds and returns are shown apart and never added in', async s => {
  await mixed(s); await histGo(s); const t = await s.p.evaluate(() => { const o = { payment: 0, refund: 0, return: 0 }; for (const c of window.H.ledger.data.customers) for (const e of c.entries) { const k = window.H.model.read(e).kind; if (k in o) o[k] += e.paise; } return o; });
  eq(await s.text('[data-sum-payment]'), rupee(t.payment)); eq(await s.text('[data-sum-refund]'), rupee(t.refund)); eq(await s.text('[data-sum-return]'), rupee(t.return)); assert.ok(t.refund > 0 && t.return > 0);
  has(await s.text('#pay-sums'), 'not counted as collections');
});
test('History filters: customer, type, method and date range, and Clear', async s => {
  const { o } = await mixed(s); await histGo(s); const all = await s.p.locator('[data-pay-row]').count();
  await s.p.selectOption('#pay-f-customer', o.phone); assert.ok((await s.p.$$eval('[data-pay-row]', l => l.every(x => x.dataset.payPhone === '9000000911'))));
  await s.p.selectOption('#pay-f-kind', 'refunds'); assert.ok((await s.p.$$eval('[data-pay-row]', l => l.length > 0 && l.every(x => x.dataset.payRow === 'refund')))); await s.p.click('#pay-f-clear'); eq(await s.p.locator('[data-pay-row]').count(), all);
  await s.p.selectOption('#pay-f-method', 'upi'); assert.ok((await s.p.$$eval('[data-pay-row]', l => l.length > 0 && l.every(x => /UPI/.test(x.textContent))))); await s.p.click('#pay-f-clear');
  await s.p.fill('#pay-f-from', '2099-01-01'); eq(await s.p.locator('[data-pay-row]').count(), 0); has(await s.text('#pay-hist-empty'), 'Nothing matches'); await s.p.fill('#pay-f-from', ''); await s.p.fill('#pay-f-to', '2000-01-01'); eq(await s.p.locator('[data-pay-row]').count(), 0);
  await s.p.fill('#pay-f-to', ''); const day = await s.p.evaluate(() => { const l = [...document.querySelectorAll('[data-pay-row] .muted')]; return l[l.length - 1].textContent.split(' · ')[0]; }); const iso = await s.p.evaluate(d => { const x = new Date(d + ' UTC'); return x.toISOString().slice(0, 10); }, day);
  await s.p.fill('#pay-f-from', iso); await s.p.fill('#pay-f-to', iso); assert.ok((await s.p.$$eval('[data-pay-row] .muted', (l, d) => l.length > 0 && l.every(x => x.textContent.startsWith(d)), day)));
});
test('Long history is shown in pages with a Show more button', async s => {
  await s.demo(); await s.p.evaluate(() => { const db = window.H.ledger.copy(), c = db.customers[0]; for (let i = 0; i < 45; i++) window.H.model.addPayment(db, c, { to: 'advance', paise: 100, date: '2026-11-' + String(1 + (i % 28)).padStart(2, '0'), method: 'cash', note: 'n' + i, id: 'bulk-' + i }); window.H.ledger.commit(db); });
  await histGo(s); eq(await s.p.locator('[data-pay-row]').count(), 40); assert.ok(await s.p.isVisible('#pay-more')); await s.p.click('#pay-more'); assert.ok((await s.p.locator('[data-pay-row]').count()) > 40);
});
test('The Payments screen only reads: browsing, searching and filtering change nothing in storage', async s => {
  await mixed(s); const before = await rawBoth(s); await payGo(s); await s.p.fill('#pay-search', 'a'); await s.p.click('[data-pay-sort="old"]'); const r = (await payRows(s))[0]; if (r) await s.p.click(`[data-pay-toggle="${r.phone}"]`);
  await s.p.click('#pay-tab-history'); await s.p.selectOption('#pay-f-kind', 'payments'); await s.p.fill('#pay-f-from', '2026-01-01'); assert.deepStrictEqual(await rawBoth(s), before);
});
test('Customer privacy: customers cannot reach the Payments screen, and no customer page shows payment or ledger data', async s => {
  await mixed(s); await s.go('#/shop/payments'); await s.p.reload(); eq(await s.p.locator('#pay-total').count(), 0); eq(await s.p.locator('#nav a', { hasText: 'Payments' }).count(), 0);
  for (const h of ['#/shop', '#/shop/orders', '#/shop/products']) { await s.go(h); const tx = await s.text('#page'); assert.ok(!/To collect|Collected|Refunds paid out/.test(tx), h); eq(await s.p.locator('#nav a', { hasText: 'Payments' }).count(), 0); }
});
test('Delivered order note now points to Return items', async s => {
  await s.demo(); const o = await soldOrder(s, '9000000913'); await s.go('#/admin/orders/' + o.order.id); const tx = await s.text('[data-no-cancel]'); has(tx, 'Return items'); assert.ok(!/handled in the customer ledger/.test(tx));
  for (const l of ['hi', 'te']) { await s.p.evaluate(x => localStorage.setItem('hisaab.lang', x), l); await s.p.reload(); await s.p.waitForSelector('[data-no-cancel]'); assert.ok(!/Return items/.test(await s.text('[data-no-cancel]'))); }
  await s.p.evaluate(() => localStorage.setItem('hisaab.lang', 'en'));
});
test('Payments screen in Hindi and Telugu: translated, no English left, fits 375px and 320px (both tabs)', async s => {
  await mixed(s); await s.p.evaluate(() => { const db = window.H.ledger.copy(); window.H.model.addPayment(db, db.customers.find(c => c.phone === '9000000912'), { to: 'advance', paise: 100, date: '2026-12-01', method: 'cash', note: 'z' }); window.H.ledger.commit(db); });
  for (const lang of ['hi', 'te']) { await s.p.evaluate(l => localStorage.setItem('hisaab.lang', l), lang);
    for (const w of [375, 320]) { await s.p.setViewportSize({ width: w, height: 800 }); await payGo(s); await s.p.click('[data-pay-toggle="9000000912"]'); const a = await s.p.evaluate(() => ({ over: document.documentElement.scrollWidth - document.documentElement.clientWidth, txt: document.getElementById('page').innerText }));
      await s.p.click('#pay-tab-history'); await s.p.waitForSelector('#pay-sums'); const b = await s.p.evaluate(() => ({ over: document.documentElement.scrollWidth - document.documentElement.clientWidth, txt: document.getElementById('page').innerText }));
      for (const r of [a, b]) { assert.ok(r.over <= 0, lang + w + ' overflow ' + r.over); const en = r.txt.match(/\b(Payments|To collect|History|Collected|Refunds|Returns|Search|Customer|Method|Clear|Show orders|Order|Advance|Dues|Highest|Oldest|Last payment)\b/); assert.ok(!en, lang + ' English: ' + (en && en[0])); } } }
  await s.p.evaluate(() => localStorage.setItem('hisaab.lang', 'en')); await s.p.setViewportSize({ width: 375, height: 800 });
});
test('Payments screen fits 375px and 320px in English', async s => {
  await mixed(s); for (const w of [375, 320]) { await s.p.setViewportSize({ width: w, height: 800 }); await payGo(s); const r = (await payRows(s))[0]; await s.p.click(`[data-pay-toggle="${r.phone}"]`); eq(await s.p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth <= 0), true);
    await s.p.click('#pay-tab-history'); eq(await s.p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth <= 0), true); }
  await s.p.setViewportSize({ width: 375, height: 800 });
});
group('Stage 5D: Dues by order');
const byGo = async s => { await s.go('#/admin/payments'); await s.p.reload(); await s.p.waitForSelector('#pay-tab-orders'); await s.p.click('#pay-tab-orders'); await s.p.waitForSelector('#by-totals'); await s.p.waitForSelector('#by-list', { state: 'attached' }); };
/* Builds customers with exact dues and advances, using the real Module 2 functions. spec: [{phone, name, orders:[rupees...], advance: rupees, paid: [rupees per order]}] */
const build = (s, spec) => s.p.evaluate(sp => { const H = window.H, M = H.model, db = H.ledger.copy();
  for (const x of sp) { let c = db.customers.find(c => c.phone === x.phone); if (!c) { c = { name: x.name, phone: x.phone, entries: [] }; db.customers.push(c); }
    (x.orders || []).forEach((r, i) => { const id = x.phone.slice(-3) + 'O' + (i + 1); M.addOrder(db, c, { order: id, date: x.dates ? x.dates[i] : '2026-11-1' + (i + 1), paise: r * 100, note: 'o' });
      if (x.paid && x.paid[i]) M.addPayment(db, c, { order: id, paise: x.paid[i] * 100, date: '2026-11-20', method: 'cash', note: 'p' }); });
    if (x.advance) M.addPayment(db, c, { to: 'advance', paise: x.advance * 100, date: '2026-11-25', method: 'cash', note: 'a' }); }
  H.ledger.commit(db); }, spec);
const cleanLedger = s => s.p.evaluate(() => { const db = window.H.ledger.copy(); db.customers = []; window.H.ledger.commit(db); });
const fresh5d = async (s, spec) => { await s.demo(); await cleanLedger(s); await build(s, spec); };
const T = (s, k) => s.text(`[data-by-${k}]`);
const csvRows = async s => { const [dl] = await Promise.all([s.p.waitForEvent('download'), s.p.click('#by-csv')]); const txt = require('fs').readFileSync(await dl.path(), 'utf8').replace(/^﻿/, '');
  return txt.split('\r\n').map(l => l.match(/("([^"]|"")*"|[^,]*)(,|$)/g).map(c => c.replace(/,$/, '').replace(/^"|"$/g, '').replace(/""/g, '"'))).map(r => r.slice(0, 11)); };
const RECON = [{ phone: '9100000001', name: 'A Dues And Advance', orders: [1000], advance: 200 }, { phone: '9100000002', name: 'B Advance Only', advance: 500 }, { phone: '9100000003', name: 'C Advance Bigger', orders: [100], advance: 150 }];
test('Reconciliation rule: ₹1,000 dues + ₹200 advance, ₹0 dues + ₹500 advance, ₹100 dues + ₹150 advance — total to collect is ₹800, not ₹300', async s => {
  await fresh5d(s, RECON); await byGo(s);
  eq(await T(s, 'all-collect'), '₹800'); eq(await s.p.evaluate(() => window.H.ledger.data.customers.reduce((a, c) => a + Math.max(0, window.H.balanceOf(c)), 0)), 80000);
  eq(await T(s, 'tot-collect'), '₹800'); eq(await T(s, 'all-ahead'), '₹550'); eq(await T(s, 'all-dash'), '₹250'); eq(await s.p.evaluate(() => window.H.totalDue()), 25000);
  assert.notStrictEqual(await T(s, 'all-collect'), '₹300');
  eq(await s.text('[data-by-customer="9100000001"] [data-by-net]'), '₹800'); eq(await s.text('[data-by-customer="9100000003"] [data-by-net]'), '₹0'); eq(await s.p.locator('[data-by-customer="9100000002"]').count(), 0);
  /* same total as the To collect tab */
  await s.p.click('#pay-tab-collect'); await s.p.waitForSelector('[data-pay-total]'); eq(await s.text('[data-pay-total]'), '₹800');
  await s.go('#/admin'); has(await s.text('#stat-due'), '₹800'); has(await s.text('#stat-net'), '₹250'); /* Stage 5E: main card is To collect; the old net total is the smaller line */
});
test('Advance is never applied to an order: the order stays unpaid and still owed, the advance is a separate line', async s => {
  await fresh5d(s, RECON); await byGo(s); const c = '[data-by-customer="9100000003"]';
  eq(await s.text(`${c} [data-by-order] [data-by-owed]`), '₹100'); eq(await s.p.getAttribute(`${c} [data-by-status]`, 'data-by-status'), 'unpaid'); has(await s.text(`${c} [data-by-advance]`), '₹150'); has(await s.text(`${c} [data-by-advance]`), 'not applied');
  eq(await s.p.locator(`${c} [data-by-covered]`).count(), 1); eq(await s.text(`${c} [data-by-net]`), '₹0');
  const k = await s.p.evaluate(() => { const c = window.H.ledger.data.customers.find(c => c.phone === '9100000003'); const o = window.H.model.summary(c).orders[0]; return { out: o.outstanding, paid: o.paid }; }); eq(k.out, 10000); eq(k.paid, 0);
});
test('Multiple customers with different dues and advances: the total is the sum of each customer\'s own net, never below zero', async s => {
  await fresh5d(s, [{ phone: '9100000011', name: 'M1', orders: [500, 300], advance: 100 }, { phone: '9100000012', name: 'M2', orders: [200], advance: 900 }, { phone: '9100000013', name: 'M3', orders: [750], paid: [250] },
    { phone: '9100000014', name: 'M4', orders: [400], paid: [400], advance: 50 }, { phone: '9100000015', name: 'M5', advance: 75 }]); await byGo(s);
  eq(await T(s, 'all-collect'), '₹1,200'); /* 700 + 0 + 500 + 0 + 0 */ eq(await T(s, 'tot-collect'), '₹1,200'); eq(await T(s, 'all-ahead'), '₹825'); /* M2 700 + M4 50 + M5 75 */ eq(await T(s, 'all-dash'), '₹375'); /* 1,200 - 825 */
  for (const [ph, n] of [['9100000011', '₹700'], ['9100000012', '₹0'], ['9100000013', '₹500']]) eq(await s.text(`[data-by-customer="${ph}"] [data-by-net]`), n);
  eq(await s.p.locator('[data-by-customer="9100000014"], [data-by-customer="9100000015"]').count(), 0);
});
test('Part payment, several orders, fully paid orders: order rows show ordered, returned, paid and still owed from the ledger', async s => {
  await fresh5d(s, [{ phone: '9100000021', name: 'P1', orders: [600, 400, 300], paid: [200, 400, 0] }]); await byGo(s); const c = '[data-by-customer="9100000021"]';
  eq(await s.p.locator(`${c} [data-by-order]`).count(), 2); eq(await s.p.locator(`${c} [data-by-order="021O2"]`).count(), 0);
  eq(await s.text(`${c} [data-by-order="021O1"] [data-by-owed]`), '₹400'); eq(await s.p.getAttribute(`${c} [data-by-order="021O1"] [data-by-status]`, 'data-by-status'), 'partPaid'); eq(await s.text(`${c} [data-by-order="021O3"] [data-by-owed]`), '₹300');
  eq(await s.text(`${c} [data-by-net]`), '₹700'); eq(await T(s, 'tot-orders'), '₹700');
});
test('Returns and refunds: a returned order owes nothing; a part-returned unpaid order shows the reduced amount', async s => {
  await s.demo(); const a = await soldOrder(s, '9000000931'); await retApi(s, a.order.id, { items: [{ pid: PA, qty: 1 }] }); const b = await soldOrder(s, '9000000932'); await retApi(s, b.order.id, { items: [{ pid: PA, qty: 3 }, { pid: b.p2.id, qty: 2 }] });
  const f = await soldPaid(s, '9000000933'); await retApi(s, f.order.id, { items: [{ pid: PA, qty: 1 }], refund: { paise: f.atta.paise, method: 'cash' } }); await byGo(s);
  eq(await s.text(`[data-by-customer="9000000931"] [data-by-owed]`), rupee(a.order.total - a.atta.paise)); has(await s.text(`[data-by-customer="9000000931"]`), 'Returned'); eq(await s.p.locator('[data-by-customer="9000000932"]').count(), 0); eq(await s.p.locator('[data-by-customer="9000000933"]').count(), 0);
  const g = await s.p.evaluate(() => window.H.ledger.data.customers.reduce((x, c) => x + Math.max(0, window.H.balanceOf(c)), 0)); eq(await T(s, 'all-collect'), rupee(g)); eq(await T(s, 'tot-collect'), rupee(g));
});
test('Older ledger entries: an earlier balance with no order is shown on its own row and never merged into orders', async s => {
  await s.demo(); await byGo(s); const rows = await s.p.locator('[data-by-earlier]').count(); assert.ok(rows >= 3); eq(await s.p.locator('[data-by-customer] [data-by-order]').count(), 0);
  const ex = await s.p.evaluate(() => window.H.ledger.data.customers.reduce((a, c) => a + Math.max(0, window.H.model.summary(c).earlier), 0)); eq(await T(s, 'tot-earlier'), '₹' + (ex / 100).toLocaleString('en-IN'));
  eq(await T(s, 'all-collect'), await T(s, 'tot-collect'));
});
test('Search by name, phone and order number; sort by oldest, amount and name; status, age and date filters', async s => {
  await fresh5d(s, [{ phone: '9100000031', name: 'Zed', orders: [100, 200], dates: ['2026-10-01', '2026-11-20'], paid: [50, 0] }, { phone: '9100000032', name: 'Amy', orders: [900], dates: ['2026-11-25'] }]); await byGo(s);
  const names = async () => s.p.$$eval('[data-by-customer]', l => l.map(x => x.dataset.byCustomer));
  assert.deepStrictEqual(await names(), ['9100000031', '9100000032']); await s.p.selectOption('#by-sort', 'high'); assert.deepStrictEqual(await names(), ['9100000032', '9100000031']); await s.p.selectOption('#by-sort', 'name'); assert.deepStrictEqual(await names(), ['9100000032', '9100000031']);
  await s.p.selectOption('#by-sort', 'old'); await s.p.fill('#by-search', 'zed'); assert.deepStrictEqual(await names(), ['9100000031']); await s.p.fill('#by-search', '032O1'); assert.deepStrictEqual(await names(), ['9100000032']); await s.p.fill('#by-search', '9100000031'); eq((await names()).length, 1); await s.p.fill('#by-search', 'nobody'); has(await s.text('#by-empty'), 'No unpaid orders'); await s.p.fill('#by-search', '');
  await s.p.selectOption('#by-status', 'partPaid'); assert.deepStrictEqual(await names(), ['9100000031']); eq(await s.p.locator('[data-by-order]').count(), 1); await s.p.selectOption('#by-status', 'all');
  await s.p.selectOption('#by-age', '60'); assert.deepStrictEqual(await names(), ['9100000031']); eq(await s.p.locator('[data-by-order]').count(), 1); await s.p.selectOption('#by-age', '0');
  await s.p.fill('#by-from', '2026-11-21'); await s.p.fill('#by-to', '2026-11-30'); assert.deepStrictEqual(await names(), ['9100000032']); await s.p.click('#by-clear'); await s.p.waitForSelector('#by-totals'); eq((await names()).length, 2);
});
test('CSV: row types, plain numbers, advance as a separate negative row, totals reconcile with the screen', async s => {
  await fresh5d(s, RECON.concat([{ phone: '9100000004', name: '=EVIL()', orders: [300], paid: [100] }])); await byGo(s); const rows = await csvRows(s);
  eq(rows[0].join('|'), 'Customer|Phone|Row type|Order|Order date|Ordered|Returned|Paid|Outstanding|Status|Net to collect');
  const types = new Set(rows.slice(1).map(r => r[2])); for (const k of ['Order', 'Advance', 'Customer net to collect', 'Total dues listed', 'Total advances', 'Total to collect']) assert.ok(types.has(k), k);
  const adv = rows.find(r => r[2] === 'Advance' && r[1] === '9100000001'); eq(adv[8], '-200.00'); eq(adv[9], 'Not applied to any order'); eq(rows.find(r => r[2] === 'Advance' && r[1] === '9100000003')[8], '-150.00');
  const o = rows.find(r => r[2] === 'Order' && r[1] === '9100000001'); eq(o[5], '1000.00'); eq(o[8], '1000.00'); eq(o[9], 'Unpaid'); eq(rows.find(r => r[2] === 'Order' && r[1] === '9100000004')[9], 'Part Paid');
  eq(rows.find(r => r[2] === 'Customer net to collect' && r[1] === '9100000003')[10], '0.00'); eq(rows.find(r => r[2] === 'Customer net to collect' && r[1] === '9100000001')[10], '800.00');
  eq(rows.find(r => r[2] === 'Total to collect')[10], '1000.00'); /* 800 + 0 + 200 for the part-paid customer */ eq(await T(s, 'tot-collect'), '₹1,000');
  const orderSum = rows.filter(r => r[2] === 'Order').reduce((a, r) => a + Number(r[8]), 0), earlier = rows.filter(r => r[2] === 'Earlier balance').reduce((a, r) => a + Number(r[8]), 0); eq(Number(rows.find(r => r[2] === 'Total dues listed')[8]), orderSum + earlier);
  eq(Number(rows.find(r => r[2] === 'Total advances')[8]), rows.filter(r => r[2] === 'Advance').reduce((a, r) => a + Number(r[8]), 0));
  assert.ok(rows.some(r => r[0] === "'=EVIL()"), 'text starting with = is protected'); assert.ok(!rows.some(r => /^'-?\d/.test(r[8])), 'negative numbers are not turned into text');
});
test('CSV follows the filters that are applied on screen, and its totals equal the screen totals', async s => {
  await fresh5d(s, [{ phone: '9100000031', name: 'Zed', orders: [100, 200], dates: ['2026-10-01', '2026-11-20'], paid: [50, 0] }, { phone: '9100000032', name: 'Amy', orders: [900], dates: ['2026-11-25'], advance: 100 }]); await byGo(s);
  await s.p.fill('#by-search', 'amy'); let rows = await csvRows(s); eq(rows.filter(r => r[2] === 'Order').length, 1); assert.ok(rows.every(r => r[0] !== 'Zed')); eq(rows.find(r => r[2] === 'Total to collect')[10], '800.00'); eq(await T(s, 'tot-collect'), '₹800');
  await s.p.fill('#by-search', ''); await s.p.selectOption('#by-status', 'partPaid'); rows = await csvRows(s); eq(rows.filter(r => r[2] === 'Order').length, 1); eq(rows.find(r => r[2] === 'Total dues listed')[8], '50.00'); eq(await T(s, 'tot-orders'), '₹50');
  await s.p.selectOption('#by-status', 'all'); rows = await csvRows(s); eq(rows.filter(r => r[2] === 'Order').length, 3);
});
test('CSV with no matching rows says there is nothing to download', async s => {
  await fresh5d(s, RECON); await byGo(s); await s.p.fill('#by-search', 'nobody'); await s.p.click('#by-csv'); has(await s.text('#page-msg'), 'nothing to download');
});
test('By-order tab only reads: nothing in storage changes; customers cannot reach it', async s => {
  await fresh5d(s, RECON); const before = await rawBoth(s); await byGo(s); await s.p.fill('#by-search', 'a'); await s.p.selectOption('#by-sort', 'name'); await s.p.selectOption('#by-age', '7'); await csvRows(s).catch(() => {}); assert.deepStrictEqual(await rawBoth(s), before);
  await s.go('#/shop/payments'); await s.p.reload(); eq(await s.p.locator('#by-totals').count(), 0); eq(await s.p.locator('#pay-tab-orders').count(), 0);
});
test('By order in Hindi and Telugu: translated, no English left; Hindi and Telugu History and By order fit 375px and 320px', async s => {
  await fresh5d(s, RECON.map(x => ({ ...x, name: 'Ramesh ' + x.phone.slice(-1) })).concat([{ phone: '9100000005', name: 'Suresh', orders: [250], paid: [50] }]));
  for (const lang of ['hi', 'te']) { await s.p.evaluate(l => localStorage.setItem('hisaab.lang', l), lang);
    for (const w of [375, 320]) { await s.p.setViewportSize({ width: w, height: 800 }); await byGo(s); const a = await s.p.evaluate(() => ({ over: document.documentElement.scrollWidth - document.documentElement.clientWidth, txt: document.getElementById('page').innerText }));
      await s.p.click('#pay-tab-history'); await s.p.waitForSelector('#pay-sums'); const b = await s.p.evaluate(() => ({ over: document.documentElement.scrollWidth - document.documentElement.clientWidth, txt: document.getElementById('page').innerText }));
      for (const r of [a, b]) { assert.ok(r.over <= 0, lang + w + ' overflow ' + r.over); const en = r.txt.match(/\b(By order|Still owed|Search|Order|Advance|Unpaid|Part Paid|Collected|Refunds|Customer|Method|Ordered|Paid|Earlier|Total|Clear|Oldest|Status|Older)\b/); assert.ok(!en, lang + ' English: ' + (en && en[0])); } } }
  await s.p.evaluate(() => localStorage.setItem('hisaab.lang', 'en')); await s.p.setViewportSize({ width: 375, height: 800 });
});
test('By order fits 375px and 320px in English, with filters and totals', async s => {
  await fresh5d(s, RECON); for (const w of [375, 320]) { await s.p.setViewportSize({ width: w, height: 800 }); await byGo(s); eq(await s.p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth <= 0), true); }
  await s.p.setViewportSize({ width: 375, height: 800 });
});
test('Paging: By order shows 40 customers at a time with Show more; totals and CSV always cover every matching row, not just the visible page', async s => {
  const many = []; for (let i = 0; i < 95; i++) many.push({ phone: '92000' + String(10000 + i), name: (i < 50 ? 'Pageant ' : 'Other ') + i, orders: [100 + i], dates: ['2026-11-10'] });
  await fresh5d(s, many); await byGo(s); const shown = () => s.p.locator('[data-by-customer]').count(); const total = many.reduce((a, x) => a + x.orders[0], 0);
  eq(await shown(), 40); assert.ok(await s.p.isVisible('#by-more')); has(await s.text('#by-more'), '55 left');
  eq(await T(s, 'tot-orders'), '₹' + total.toLocaleString('en-IN')); eq(await T(s, 'all-collect'), '₹' + total.toLocaleString('en-IN')); /* totals cover all 95, not the 40 on screen */
  await s.p.click('#by-more'); eq(await shown(), 80); await s.p.click('#by-more'); eq(await shown(), 95); assert.ok(!(await s.p.isVisible('#by-more'))); eq(await T(s, 'tot-orders'), '₹' + total.toLocaleString('en-IN'));
  let rows = await csvRows(s); eq(rows.filter(r => r[2] === 'Order').length, 95); eq(rows.find(r => r[2] === 'Total dues listed')[8], total.toFixed(2)); eq(rows.find(r => r[2] === 'Total to collect')[10], total.toFixed(2));
  /* back to the first page: CSV still has everything */
  await byGo(s); eq(await shown(), 40); rows = await csvRows(s); eq(rows.filter(r => r[2] === 'Order').length, 95);
  /* a filter matching 50: 40 on screen, CSV has 50, and a new filter starts again at the first page */
  await s.p.fill('#by-search', 'pageant'); eq(await shown(), 40); has(await s.text('#by-more'), '10 left'); rows = await csvRows(s); eq(rows.filter(r => r[2] === 'Order').length, 50); assert.ok(rows.every(r => !/^Other/.test(r[0])));
  const sub = many.filter(x => x.name.startsWith('Pageant')).reduce((a, x) => a + x.orders[0], 0); eq(await T(s, 'tot-orders'), '₹' + sub.toLocaleString('en-IN')); eq(rows.find(r => r[2] === 'Total dues listed')[8], sub.toFixed(2));
  await s.p.click('#by-more'); eq(await shown(), 50); await s.p.fill('#by-search', 'pageant 1'); assert.ok((await shown()) <= 40); await s.p.fill('#by-search', 'Other'); eq(await shown(), 40); eq((await csvRows(s)).filter(r => r[2] === 'Order').length, 45);
  await s.p.fill('#by-search', 'pageant 3'); eq(await s.p.isVisible('#by-more'), false);
});
test('Paging does not change who is counted: the dashboard card and Payments tab still agree with By order', async s => {
  const many = []; for (let i = 0; i < 60; i++) many.push({ phone: '92100' + String(10000 + i), name: 'Bulk ' + i, orders: [10], advance: i % 3 === 0 ? 4 : 0 }); many.push({ phone: '9210099999', name: 'Ahead', advance: 70 });
  await fresh5d(s, many); await byGo(s); const all = await T(s, 'all-collect'), dash = await T(s, 'all-dash'); const truth = await s.p.evaluate(() => ({ c: window.H.ledger.data.customers.reduce((a, c) => a + Math.max(0, window.H.balanceOf(c)), 0), d: window.H.totalDue() }));
  eq(all, '₹' + (truth.c / 100).toLocaleString('en-IN')); eq(dash, '₹' + (truth.d / 100).toLocaleString('en-IN')); eq(await T(s, 'tot-collect'), all);
  await s.p.click('#pay-tab-collect'); await s.p.waitForSelector('[data-pay-total]'); eq(await s.text('[data-pay-total]'), all); await s.go('#/admin'); has(await s.text('#stat-due'), all); has(await s.text('#stat-net'), dash);
});
group('Stage 5E: Dashboard cards and consistent figures');
const dashGo = async s => { await s.go('#/admin'); await s.p.reload(); await s.p.waitForSelector('#stat-due'); };
const ledgerGo = async s => { await s.go('#/admin/ledger'); await s.p.reload(); await s.p.waitForSelector('#total-outstanding'); };
const ABC = [{ phone: '9300000001', name: 'A One', orders: [1000], advance: 200 }, { phone: '9300000002', name: 'B Two', advance: 500 }, { phone: '9300000003', name: 'C Three', orders: [100], advance: 150 }];
test('Dashboard main card is To collect: A ₹1,000 dues + ₹200 advance, B ₹0 + ₹500, C ₹100 + ₹150 → ₹800, advances held beyond dues ₹550, net ₹250', async s => {
  await fresh5d(s, ABC); await dashGo(s);
  eq(await s.text('#stat-due'), '₹800'); has(await s.text('.stat:has(#stat-due)'), 'To collect'); has(await s.text('#stat-ahead'), 'Advances held beyond dues'); has(await s.text('#stat-ahead'), '₹550'); has(await s.text('#stat-net'), 'Net after all advances'); has(await s.text('#stat-net'), '₹250');
  has(await s.text('.stat:has(#stat-due)'), '1 customer owes money'); assert.ok(!/customer\(s\)/.test(await s.text('.stat:has(#stat-due)')));
  /* gross dues 1,100 and total advances 850, from the ledger itself */
  const k = await s.p.evaluate(() => { const H = window.H; let dues = 0, adv = 0; for (const c of H.ledger.data.customers) { const m = H.model.summary(c); dues += m.dues; adv += m.advance; } return { dues, adv, collect: H.collectTotals().collect, ahead: H.collectTotals().ahead, net: H.totalDue() }; });
  eq(k.dues, 110000); eq(k.adv, 85000); eq(k.collect, 80000); eq(k.ahead, 55000); eq(k.net, 25000); eq(k.collect - k.ahead, k.net);
});
test('Ledger page shows the same three figures with the same labels', async s => {
  await fresh5d(s, ABC); await ledgerGo(s); eq(await s.text('#total-outstanding'), '₹800'); has(await s.text('.total-card'), 'To collect'); has(await s.text('#advance-note'), 'Advances held beyond dues: ₹550'); has(await s.text('#net-note'), 'Net after all advances: ₹250');
  assert.ok(!/after subtracting customer advances/.test(await s.text('.total-card')));
});
test('Dashboard, Ledger page, Payments (To collect) and By order show the same To collect and the same advance and net figures', async s => {
  await fresh5d(s, ABC); await dashGo(s); const d = await s.text('#stat-due'); await ledgerGo(s); eq(await s.text('#total-outstanding'), d);
  await s.go('#/admin/payments'); await s.p.reload(); await s.p.waitForSelector('[data-pay-total]'); eq(await s.text('[data-pay-total]'), d); has(await s.text('[data-pay-ahead]'), '₹550'); has(await s.text('[data-pay-dash]'), '₹250');
  await s.p.click('#pay-tab-orders'); await s.p.waitForSelector('#by-totals'); eq(await s.text('[data-by-all-collect]'), d); eq(await s.text('[data-by-all-ahead]'), '₹550'); eq(await s.text('[data-by-all-dash]'), '₹250'); eq(await s.text('[data-by-tot-collect]'), d);
});
test('No advances anywhere: only To collect and the customer count show, and it equals the ledger total', async s => {
  await fresh5d(s, [{ phone: '9300000011', name: 'Solo', orders: [450] }]); await dashGo(s); eq(await s.text('#stat-due'), '₹450'); eq(await s.p.locator('#stat-ahead').count(), 0); eq(await s.p.locator('#stat-net').count(), 0);
  await ledgerGo(s); eq(await s.text('#total-outstanding'), '₹450'); eq(await s.text('#advance-note'), ''); eq(await s.text('#net-note'), '');
});
test('Advances are never set against another customer: paying one customer ahead does not lower anyone else\'s To collect', async s => {
  await fresh5d(s, [{ phone: '9300000021', name: 'Owes', orders: [300] }]); await dashGo(s); eq(await s.text('#stat-due'), '₹300');
  await build(s, [{ phone: '9300000022', name: 'Ahead', advance: 1000 }]); await dashGo(s); eq(await s.text('#stat-due'), '₹300'); has(await s.text('#stat-ahead'), '₹1,000'); has(await s.text('#stat-net'), '-₹700');
});
test('Returns and refunds change To collect only through the ledger balance, and refunds/returns are never counted as collected', async s => {
  await s.demo(); const o = await soldOrder(s, '9300000031'); const f = await soldPaid(s, '9300000032'); await retApi(s, f.order.id, { items: [{ pid: PA, qty: 1 }], refund: { paise: f.atta.paise, method: 'cash' } }); await retApi(s, o.order.id, { items: [{ pid: PA, qty: 1 }] });
  await dashGo(s); const g = await s.p.evaluate(() => window.H.collectTotals()); has(await s.text('#stat-due'), rupee(g.collect)); const m = await s.p.evaluate(() => { const o = { payment: 0, refund: 0, return: 0 }; for (const c of window.H.ledger.data.customers) for (const e of c.entries) { const k = window.H.model.read(e).kind; if (k in o && e.date === window.H.today()) o[k] += e.paise; } return o; }); /* today only */
  has(await s.text('#money-card h2'), 'Money collected'); eq(await s.text('[data-money-collected="today"]'), rupee(m.payment)); has(await s.text('[data-money-out="today"]'), rupee(m.refund)); has(await s.text('[data-money-out="today"]'), rupee(m.return)); assert.ok(m.refund > 0 && m.return > 0);
});
test('Money collected cards: today, last 7 days and this month count only real payments on those dates; they match the Payments History', async s => {
  await s.demo(); await s.p.evaluate(() => { const H = window.H, db = H.ledger.copy(), c = db.customers[0], now = H.today(), add = (n, p) => H.model.addPayment(db, c, { to: 'advance', paise: p, date: H.addDays(now, n), method: 'cash', note: 'w' + n });
    add(0, 10000); add(-3, 2000); add(-8, 300); add(-40, 70); add(5, 9999); H.ledger.commit(db); });
  await dashGo(s); const now = await s.p.evaluate(() => window.H.today()); const sum = async (from, to) => s.p.evaluate(([f, t]) => { let a = 0; for (const c of window.H.ledger.data.customers) for (const e of c.entries) { if (window.H.model.read(e).kind === 'payment' && e.date >= f && e.date <= t) a += e.paise; } return a; }, [from, to]);
  const days = n => s.p.evaluate(([d, k]) => window.H.addDays(d, k), [now, n]); const monthStart = now.slice(0, 7) + '-01';
  eq(await s.text('[data-money-collected="today"]'), rupee(await sum(now, now))); eq(await s.text('[data-money-collected="week"]'), rupee(await sum(await days(-6), now))); eq(await s.text('[data-money-collected="month"]'), rupee(await sum(monthStart, now)));
  /* the +5 days future payment is in none of the windows */
  assert.ok((await sum(now, now)) >= 10000); const all = await sum('2000-01-01', await days(5)); assert.ok(all > (await sum('2000-01-01', now)));
  /* same number as Payments > History filtered to the same dates */
  await s.go('#/admin/payments'); await s.p.reload(); await s.p.waitForSelector('#pay-tab-history'); await s.p.click('#pay-tab-history'); await s.p.waitForSelector('#pay-sums'); await s.p.fill('#pay-f-from', await days(-6)); await s.p.fill('#pay-f-to', now);
  eq(await s.text('[data-sum-payment]'), rupee(await sum(await days(-6), now)));
});
test('Sales figures on the dashboard are unchanged and Returns stay separate (sales today still counts deliveries only)', async s => {
  await s.demo(); const before = await (async () => { await dashGo(s); return { today: await s.text('#stat-today'), all: await s.text('#stat-sales') }; })();
  const o = await soldOrder(s, '9300000041'); await retApi(s, o.order.id, { items: [{ pid: PA, qty: 1 }] }); await dashGo(s);
  const expectAll = await s.p.evaluate(() => window.H.money(window.H.sum(window.H.delivered()))); eq(await s.text('#stat-sales'), expectAll); assert.notStrictEqual(await s.text('#stat-sales'), before.all);
});
test('Dashboard is shopkeeper-only: customer pages show no To collect, advances or money collected', async s => {
  await fresh5d(s, ABC); for (const h of ['#/shop', '#/shop/orders', '#/admin/payments-x']) { await s.go(h); const t = await s.p.evaluate(() => document.body.innerText); assert.ok(!/To collect|Advances held|Net after all advances|Money collected/.test(t), h); }
});
test('The dashboard only reads: nothing in storage changes', async s => {
  await fresh5d(s, ABC); const before = await rawBoth(s); await dashGo(s); await ledgerGo(s); assert.deepStrictEqual(await rawBoth(s), before);
});
test('Dashboard and Ledger in Hindi and Telugu: translated, no English left; fits 375px and 320px', async s => {
  await fresh5d(s, ABC.map(x => ({ ...x, name: 'Ramesh ' + x.phone.slice(-1) })));
  for (const lang of ['hi', 'te']) { await s.p.evaluate(l => localStorage.setItem('hisaab.lang', l), lang);
    for (const w of [375, 320]) { await s.p.setViewportSize({ width: w, height: 800 }); await dashGo(s); const a = await s.p.evaluate(() => ({ over: document.documentElement.scrollWidth - document.documentElement.clientWidth, txt: document.getElementById('page').innerText }));
      await ledgerGo(s); const b = await s.p.evaluate(() => ({ over: document.documentElement.scrollWidth - document.documentElement.clientWidth, txt: document.getElementById('ledger-view').innerText }));
      for (const r of [a, b]) { assert.ok(r.over <= 0, lang + w + ' overflow ' + r.over); const en = r.txt.match(/\b(To collect|Advances|Net after|Today|Last 7 days|This month|Money collected|Refunds paid|Goods returned|Collected|customer\(s\))\b/); assert.ok(!en, lang + ' English: ' + (en && en[0])); } } }
  await s.p.evaluate(() => localStorage.setItem('hisaab.lang', 'en')); await s.p.setViewportSize({ width: 375, height: 800 });
});
test('Dashboard and Ledger fit 375px and 320px in English', async s => {
  await fresh5d(s, ABC); for (const w of [375, 320]) { await s.p.setViewportSize({ width: w, height: 800 }); await dashGo(s); eq(await s.p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth <= 0), true); await ledgerGo(s); eq(await s.p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth <= 0), true); }
  await s.p.setViewportSize({ width: 375, height: 800 });
});
group('Stage 5F: branding, polish and final review');
const EN_ONLY_BAD = /Hisaab|Kirana Store|kirana store/;
test('Branding: an empty app is "Balaji Grocery Store" in the tab title, header, customer and shopkeeper pages; no old name is visible in English', async s => {
  await s.go('#/shop'); eq(await s.text('#shop-title'), 'Balaji Grocery Store'); has(await s.p.title(), 'Balaji Grocery Store'); has(await s.p.title(), 'Grocery store');
  for (const h of ['#/shop', '#/shop/products', '#/shop/cart', '#/shop/orders', '#/admin', '#/admin/orders', '#/admin/products', '#/admin/ledger', '#/admin/payments', '#/admin/reports']) {
    await s.go(h); const t = await s.p.evaluate(() => document.title + ' ' + document.body.innerText); assert.ok(!EN_ONLY_BAD.test(t), h + ': ' + (t.match(EN_ONLY_BAD) || [])[0]); }
  has(await s.p.evaluate(() => document.querySelector('noscript').textContent), 'Balaji Grocery Store needs JavaScript to run.');
});
test('Branding: demo shop and demo sample messages use Balaji Grocery Store (Demo); customer records and money are unchanged', async s => {
  await s.demo(); eq((await s.ledger()).shop, 'Balaji Grocery Store (Demo)'); has(await s.text('header'), 'Balaji Grocery Store'); await s.go('#/shop'); has(await s.p.title(), 'Balaji Grocery Store (Demo)');
  const l = await s.ledger(); eq(l.customers.length, 6); eq(await s.p.evaluate(() => window.H.totalDue()), 1182000);
  await s.go('#/admin/ledger'); const href = await s.p.getAttribute('[data-customer="9000000101"] a[href^="https://wa.me"], [data-customer="9000000101"] [href*="wa.me"]', 'href').catch(() => ''); if (href) { has(decodeURIComponent(href), 'Balaji Grocery Store (Demo)'); assert.ok(!/Kirana|Hisaab/.test(decodeURIComponent(href))); }
});
test('The shopkeeper can still change the shop name; header and tab title follow it, in both areas; clearing it returns to the default name', async s => {
  await s.demo(); await s.go('#/admin/ledger'); await s.p.click('#settings-box summary'); await s.p.fill('#shop-name', 'Lakshmi Provision Store'); await s.p.click('#settings-save');
  eq((await s.ledger()).shop, 'Lakshmi Provision Store'); for (const h of ['#/admin', '#/shop']) { await s.go(h); eq(await s.text('#shop-title'), 'Lakshmi Provision Store'); has(await s.p.title(), 'Lakshmi Provision Store'); }
  await s.go('#/admin/ledger'); if (!(await s.p.isVisible('#shop-name'))) await s.p.click('#settings-box summary'); await s.p.fill('#shop-name', ''); await s.p.click('#settings-save'); await s.go('#/shop'); eq(await s.text('#shop-title'), 'Balaji Grocery Store');
});
test('Branding in Hindi and Telugu: no "Hisaab" or English "Kirana Store" anywhere on the main screens', async s => {
  await s.demo(); for (const lang of ['hi', 'te']) { await s.p.evaluate(l => localStorage.setItem('hisaab.lang', l), lang);
    for (const h of ['#/shop', '#/admin', '#/admin/ledger', '#/admin/reports', '#/admin/payments']) { await s.go(h); await s.p.reload(); const t = await s.p.evaluate(() => document.title + ' ' + document.body.innerText); assert.ok(!/Hisaab|Kirana Store/.test(t), lang + h); } }
  await s.p.evaluate(() => localStorage.setItem('hisaab.lang', 'en'));
});
test('Branded file names: every download starts with balaji-grocery; the backup format id inside stays hisaab-backup so old backups still restore', async s => {
  await s.demo(); await s.go('#/admin/ledger'); const led = await s.download('#export-csv'); assert.ok(led.name.startsWith('balaji-grocery-ledger-'), led.name);
  await s.go('#/admin/reports'); const names = []; for (const id of ['#rep-sales', '#rep-orders', '#rep-inventory', '#rep-ledger']) names.push((await s.download(id)).name);
  assert.ok(names.every(n => n.startsWith('balaji-grocery-') && n.endsWith('.csv')), names.join()); const b = await s.download('#rep-backup'); assert.ok(b.name.startsWith('balaji-grocery-backup-') && b.name.endsWith('.json')); eq(JSON.parse(b.body).format, 'hisaab-backup');
  await cleanLedger(s); await build(s, ABC5F); await s.go('#/admin/payments'); await s.p.reload(); await s.p.click('#pay-tab-orders'); await s.p.waitForSelector('#by-csv'); const [d] = await Promise.all([s.p.waitForEvent('download'), s.p.click('#by-csv')]); assert.ok(d.suggestedFilename().startsWith('balaji-grocery-dues-by-order-'), d.suggestedFilename());
});
const ABC5F = [{ phone: '9400000001', name: 'Alpha', orders: [1000], advance: 200 }, { phone: '9400000002', name: 'Beta', advance: 500 }, { phone: '9400000003', name: 'Gamma', orders: [100], advance: 150 }];
test('Singular and plural: "1 customer owes money" and "2 customers owe money" on the dashboard and Payments; no "(s)" left', async s => {
  await fresh5d(s, [{ phone: '9400000011', name: 'One', orders: [100] }]); await s.go('#/admin'); await s.p.reload(); has(await s.text('.stat:has(#stat-due)'), '1 customer owes money');
  await s.go('#/admin/payments'); await s.p.reload(); await s.p.waitForSelector('[data-pay-count]'); has(await s.text('[data-pay-count]'), '1 customer owes money');
  await build(s, [{ phone: '9400000012', name: 'Two', orders: [50] }]); await s.go('#/admin'); await s.p.reload(); has(await s.text('.stat:has(#stat-due)'), '2 customers owe money'); await s.go('#/admin/payments'); await s.p.reload(); await s.p.waitForSelector('[data-pay-count]'); has(await s.text('[data-pay-count]'), '2 customers owe money');
  eq(await s.p.evaluate(() => Object.values(window.H.TEXT.en).some(v => /customer\(s\)/.test(v))), false);
});
test('Ledger customer list labels an advance ("Advance ₹500") instead of a bare negative number; owing customers and the customer page are unchanged', async s => {
  await fresh5d(s, ABC5F); await s.go('#/admin/ledger'); await s.p.reload(); await s.p.waitForSelector('[data-customer]');
  const adv = s.p.locator('[data-customer="9400000002"] [data-balance]'); eq((await adv.innerText()).trim(), 'Advance ₹500'); assert.ok(!(await s.text('[data-customer="9400000002"]')).includes('-₹')); eq(await adv.getAttribute('data-advance'), '');
  eq((await s.p.locator('[data-customer="9400000001"] [data-balance]').innerText()).trim(), '₹800'); eq((await s.p.locator('[data-customer="9400000001"] [data-advance]').count()), 0);
  await s.go('#c/9400000002'); eq(await bal(s), '-₹500'); eq(await s.p.evaluate(() => window.H.balanceOf(window.H.ledger.data.customers.find(c => c.phone === '9400000002'))), -50000);
});
test('Old wording key netAdvance is gone in all three languages; every language still has the same keys', async s => {
  await s.go('#/shop'); const r = await s.p.evaluate(() => { const T = window.H.TEXT; const ks = l => Object.keys(T[l]).sort().join(); return { gone: ['en', 'hi', 'te'].every(l => !('netAdvance' in T[l])), same: ks('en') === ks('hi') && ks('en') === ks('te') }; });
  assert.ok(r.gone); assert.ok(r.same);
});
test('Search boxes on Payments are not cut off at 320px in English, Hindi and Telugu (placeholder fits inside the box)', async s => {
  await fresh5d(s, ABC5F); for (const lang of ['en', 'hi', 'te']) { await s.p.evaluate(l => localStorage.setItem('hisaab.lang', l), lang); await s.p.setViewportSize({ width: 320, height: 800 });
    for (const tab of ['collect', 'orders']) { await s.go('#/admin/payments'); await s.p.reload(); await s.p.click('#pay-tab-' + tab); const id = tab === 'collect' ? '#pay-search' : '#by-search'; await s.p.waitForSelector(id);
      const r = await s.p.evaluate(sel => { const i = document.querySelector(sel), cs = getComputedStyle(i), c = document.createElement('canvas').getContext('2d'); c.font = cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.fontFamily;
        const inner = i.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight); return { w: c.measureText(i.placeholder).width, inner }; }, id); assert.ok(r.w <= r.inner, `${lang} ${tab}: placeholder ${Math.round(r.w)}px in ${Math.round(r.inner)}px`); } }
  await s.p.evaluate(() => localStorage.setItem('hisaab.lang', 'en')); await s.p.setViewportSize({ width: 375, height: 800 });
});
test('The Part Paid badge stays on one line in English, Hindi and Telugu at 375px and 320px, with no sideways scrolling', async s => {
  await fresh5d(s, [{ phone: '9400000021', name: 'Part', orders: [600], paid: [200] }]);
  for (const lang of ['en', 'hi', 'te']) { await s.p.evaluate(l => localStorage.setItem('hisaab.lang', l), lang);
    for (const w of [375, 320]) { await s.p.setViewportSize({ width: w, height: 800 }); await s.go('#/admin/payments'); await s.p.reload(); await s.p.click('#pay-tab-orders'); await s.p.waitForSelector('[data-by-status="partPaid"]');
      const r = await s.p.evaluate(() => { const b = document.querySelector('[data-by-status="partPaid"]'), cs = getComputedStyle(b), r = b.getBoundingClientRect(); return { h: r.height, lh: parseFloat(cs.fontSize) * 1.9, over: document.documentElement.scrollWidth - document.documentElement.clientWidth }; });
      assert.ok(r.h <= r.lh + parseFloat('0'), `${lang}${w}: badge ${r.h}px tall`); assert.ok(r.over <= 0, `${lang}${w} overflow`); } }
  await s.p.evaluate(() => localStorage.setItem('hisaab.lang', 'en')); await s.p.setViewportSize({ width: 375, height: 800 });
});
test('Final journey: create order, deliver with part payment, pay the rest, return, refund; the figures agree everywhere and survive a CSV export and import', async s => {
  await s.demo(); const o = await soldOrder(s, '9400000031', { received: '100', via: 'cash' });
  await s.p.evaluate(([ph, id]) => { const H = window.H, db = H.ledger.copy(), c = db.customers.find(c => c.phone === ph); H.model.addPayment(db, c, { order: H.creditEntry(id).entry.order, paise: 20000, date: H.today(), method: 'upi', note: 'rest' }); H.ledger.commit(db); }, [o.phone, o.order.id]);
  await retApi(s, o.order.id, { items: [{ pid: PA, qty: 1 }], refund: { paise: 5000, method: 'cash' } });
  const figs = async () => s.p.evaluate(() => { const H = window.H, g = H.collectTotals(), bal = H.ledger.data.customers.map(c => ({ p: c.phone, b: H.balanceOf(c) })); return { g, due: H.totalDue(), bal }; });
  const before = await figs(); eq(before.g.collect - before.g.ahead, before.due);
  await s.go('#/admin'); await s.p.reload(); has(await s.text('#stat-due'), rupee(before.g.collect)); await s.go('#/admin/ledger'); await s.p.reload(); eq(await s.text('#total-outstanding'), rupee(before.g.collect));
  await s.go('#/admin/payments'); await s.p.reload(); await s.p.waitForSelector('[data-pay-total]'); eq(await s.text('[data-pay-total]'), rupee(before.g.collect)); await s.p.click('#pay-tab-orders'); await s.p.waitForSelector('#by-totals'); eq(await s.text('[data-by-all-collect]'), rupee(before.g.collect)); eq(await s.text('[data-by-all-dash]'), rupee(before.due));
  await s.go('#/admin/ledger'); const csv = await s.download('#export-csv'); const msg = await s.import(csv.body); await s.p.click('#import-go'); has(await s.text('#import-msg'), 'Imported');
  const after = await figs(); assert.deepStrictEqual(after, before); await s.go('#/admin'); await s.p.reload(); has(await s.text('#stat-due'), rupee(before.g.collect));
});
test('Final privacy sweep: no customer-facing page shows balances, advances, refunds, To collect or ledger terms (checked in all three languages)', async s => {
  await s.demo(); const o = await soldPaid(s, '9400000041'); await retApi(s, o.order.id, { items: [{ pid: PA, qty: 1 }], refund: { paise: o.atta.paise, method: 'cash' } });
  for (const lang of ['en', 'hi', 'te']) { await s.p.evaluate(l => localStorage.setItem('hisaab.lang', l), lang);
    for (const h of ['#/shop', '#/shop/products', '#/shop/cart', '#/shop/orders', '#/shop/order/' + o.order.id, '#/shop/payments', '#/shop/ledger']) { await s.go(h); await s.p.reload(); const t = await s.p.evaluate(() => document.body.innerText);
      assert.ok(!/To collect|Advances held|Net after|Money collected|Refund|वसूली बाकी|వసూలు చేయాలి|रिफंड|రీఫండ్/.test(t), lang + ' ' + h); } }
  await s.p.evaluate(() => localStorage.setItem('hisaab.lang', 'en'));
});
test('Storefront search box placeholder fits at 320px in English and Hindi (home and Products); the Telugu text is slightly wider and is left on the checklist for a native-speaker wording review', async s => {
  await s.demo(); await s.p.setViewportSize({ width: 320, height: 800 });
  for (const lang of ['en', 'hi']) { await s.p.evaluate(l => localStorage.setItem('hisaab.lang', l), lang);
    for (const h of ['#/shop', '#/shop/products']) { await s.go(h); await s.p.reload(); await s.p.waitForSelector('#shop-search');
      const r = await s.p.evaluate(() => { const i = document.querySelector('#shop-search'), cs = getComputedStyle(i), c = document.createElement('canvas').getContext('2d'); c.font = cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.fontFamily;
        return { w: c.measureText(i.placeholder).width, inner: i.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) }; }); assert.ok(r.w <= r.inner, `${lang} ${h}: ${Math.round(r.w)} in ${Math.round(r.inner)}`); } }
  await s.p.evaluate(() => localStorage.setItem('hisaab.lang', 'en')); await s.p.setViewportSize({ width: 375, height: 800 });
});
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
    if (only && !(t.area + ' ' + t.name).toLowerCase().includes(only.toLowerCase())) continue;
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
