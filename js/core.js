/* Hisaab core: money, dates, safe storage, ledger rules, import and export.
   Classic script (no modules) so the app also works when opened as a file. */
(() => {
'use strict';
const H = window.H = window.H || {};

const KEY = 'hisaab.v1', BACKUP = 'hisaab.v1.beforeImport', LANG = 'hisaab.lang';
const STORE_KEY = 'hisaab.store.v1', CART_KEY = 'hisaab.cart.v1';
Object.assign(H, { KEY, BACKUP, LANG, STORE_KEY, CART_KEY });

/* ---------- language and DOM ---------- */
H.lang = 'en';
H.t = (key, vars = {}) => (H.TEXT[H.lang][key] ?? H.TEXT.en[key] ?? key)
  .replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
const t = H.t;

H.$ = id => document.getElementById(id);
H.el = (tag, attrs = {}, ...kids) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  node.append(...kids.flat().filter(k => k !== null && k !== undefined && k !== false));
  return node;
};

/* An error that can be shown in whichever language is selected. */
class AppError extends Error {
  constructor(key, vars) { super(key); this.key = key; this.vars = vars || {}; }
}
H.AppError = AppError;
H.errorText = e => (e instanceof AppError ? t(e.key, e.vars) : t('eUnknown'));

/* ---------- money and dates (amounts are stored in paise) ---------- */
const MAX_PAISE = 1e13;
H.money = paise => {
  const abs = Math.abs(paise);
  const text = (abs / 100).toLocaleString('en-IN', { minimumFractionDigits: abs % 100 ? 2 : 0, maximumFractionDigits: 2 });
  return (paise < 0 ? '-' : '') + '₹' + text;
};
H.plain = paise => (paise / 100).toFixed(2);
/* Commas are accepted only where Indian or international grouping puts them. */
function toPaise(value) {
  let s = String(value ?? '').trim();
  if (s.includes(',')) {
    if (!/^(\d{1,3}(,\d{3})+|\d{1,2}(,\d{2})*,\d{3})(\.\d{1,2})?$/.test(s)) return null;
    s = s.replace(/,/g, '');
  }
  if (!/^(\d+(\.\d{1,2})?|\.\d{1,2})$/.test(s)) return null;
  const paise = Math.round(Number(s) * 100);
  return paise <= MAX_PAISE ? paise : null;
}
H.toPaise = toPaise;
H.parseAmount = value => toPaise(value) || null; /* must be above zero */

H.validDate = s => {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !isNaN(d) && d.toISOString().slice(0, 10) === s;
};
H.today = () => {
  const q = new URLSearchParams(location.search).get('today');
  if (q && H.validDate(q)) return q;
  const d = new Date();
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
};
H.addDays = (date, n) => new Date(Date.parse(date + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
H.daysBetween = (a, b) => Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 86400000));
H.niceDate = s => new Date(s + 'T00:00:00Z').toLocaleDateString(
  { en: 'en-IN', hi: 'hi-IN', te: 'te-IN' }[H.lang], { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
H.newestFirst = (a, b) => b.date.localeCompare(a.date) || b.seq - a.seq;

H.validPhone = s => typeof s === 'string' && /^\d{10}$/.test(s);
H.validUpi = s => /^[\w.\-]+@[\w.\-]+$/.test(s);
H.normalisePhone = value => {
  let d = String(value ?? '').replace(/[\s()+-]/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return H.validPhone(d) ? d : null;
};
H.safeImage = s => (typeof s === 'string' && /^data:image\/(png|jpe?g|webp|gif);base64,[a-z0-9+/=\s]+$/i.test(s) ? s : null);

/* ---------- ledger shape ---------- */
const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
H.isObject = isObject;
H.blankLedger = () => ({ shop: '', upi: '', seq: 0, customers: [] });

/* Checks saved data. Missing optional text is filled in; anything that would
   change a balance (type, amount, date, customer) must be exactly right. */
H.normaliseLedger = data => {
  const bad = () => { throw new AppError('eBadData'); };
  if (!isObject(data) || !Array.isArray(data.customers)) bad();
  let seq = Number.isInteger(data.seq) ? data.seq : 0;
  const phones = new Set();
  const customers = data.customers.map(c => {
    if (!isObject(c) || typeof c.name !== 'string' || !H.validPhone(c.phone) || phones.has(c.phone) || !Array.isArray(c.entries)) bad();
    phones.add(c.phone);
    return { ...c, entries: c.entries.map((e, i) => {
      if (!isObject(e) || (e.type !== 'credit' && e.type !== 'payment') || !Number.isInteger(e.paise) || e.paise <= 0 || !H.validDate(e.date)) bad();
      const n = Number.isInteger(e.seq) ? e.seq : i + 1;
      seq = Math.max(seq, n);
      return { ...e, seq: n, id: typeof e.id === 'string' ? e.id : 'e' + n, note: typeof e.note === 'string' ? e.note : '', shot: H.safeImage(e.shot) };
    }) };
  });
  return { ...data, shop: typeof data.shop === 'string' ? data.shop : '', upi: typeof data.upi === 'string' ? data.upi : '', seq, customers };
};

/* ---------- storage ---------- */
/* One localStorage key. The screen only changes if the save worked, and a save
   is refused if another tab changed the data since this tab last read it. */
function makeBox(key, blank, normalise) {
  const box = {
    key, data: blank(), raw: null, broken: false,
    reload() {
      box.broken = false;
      try {
        box.raw = localStorage.getItem(key);
        box.data = box.raw === null ? blank() : normalise(JSON.parse(box.raw));
      } catch (e) { box.broken = true; box.data = blank(); }
    },
    commit(next) {
      if (box.broken) return 'eBroken';
      let text;
      try {
        if (localStorage.getItem(key) !== box.raw) { box.reload(); return 'eStale'; }
        text = JSON.stringify(next);
        localStorage.setItem(key, text);
      } catch (e) { return 'eFull'; }
      box.raw = text; box.data = next;
      return null;
    },
    /* Puts back an earlier saved text, used to undo half of a two-part save. */
    restore(raw) {
      try { if (raw === null) localStorage.removeItem(key); else localStorage.setItem(key, raw); }
      catch (e) { return false; }
      box.reload();
      return true;
    },
    copy: () => JSON.parse(JSON.stringify(box.data))
  };
  box.reload();
  return box;
}
H.makeBox = makeBox;
H.ledger = makeBox(KEY, H.blankLedger, H.normaliseLedger);

/* ---------- balances ---------- */
H.balanceOf = c => c.entries.reduce((s, e) => s + (e.type === 'credit' ? e.paise : -e.paise), 0);
H.totalDue = (db = H.ledger.data) => db.customers.reduce((s, c) => s + H.balanceOf(c), 0);
/* The three figures shown on the dashboard, the Ledger page and the Payments screens. Read-only: each customer's own
   balance decides, so one customer's advance is never set against another customer's dues.
   collect = what customers owe (a customer who is ahead counts zero), ahead = advance held beyond a customer's own dues,
   net = collect - ahead, which is exactly totalDue(). */
H.collectTotals = (db = H.ledger.data) => {
  const bal = db.customers.map(H.balanceOf), collect = bal.reduce((a, b) => a + Math.max(0, b), 0), ahead = bal.reduce((a, b) => a + Math.max(0, -b), 0);
  return { collect, ahead, net: collect - ahead, owing: bal.filter(b => b > 0).length };
};

/* How long the current debt has gone without a payment. The count restarts
   whenever the customer has cleared the balance. */
H.overdueInfo = c => {
  const now = H.today();
  const past = c.entries.filter(e => e.date <= now).sort(H.newestFirst).reverse();
  /* Within one day the order of typing must not matter, so look at end-of-day balances. */
  let balance = 0, start = null, lastPay = null;
  for (let i = 0; i < past.length;) {
    const day = past[i].date;
    let paidToday = false;
    for (; i < past.length && past[i].date === day; i++) {
      balance += past[i].type === 'credit' ? past[i].paise : -past[i].paise;
      if (past[i].type === 'payment' && (!H.model || H.model.read(past[i]).kind === 'payment')) paidToday = true;
    }
    if (balance <= 0) { start = null; lastPay = null; }
    else { if (start === null) start = day; if (paidToday) lastPay = day; }
  }
  if (lastPay) return { days: H.daysBetween(lastPay, now), paid: true };
  return { days: start ? H.daysBetween(start, now) : 0, paid: false };
};

/* ---------- reminder ---------- */
H.upiLink = (upi, shop, paise) => 'upi://pay?pa=' + encodeURIComponent(upi).replace(/%40/g, '@') +
  '&pn=' + encodeURIComponent(shop || 'Shop') + '&am=' + H.plain(paise) + '&cu=INR';
H.waLink = (phone, text) => 'https://wa.me/91' + phone + '?text=' + encodeURIComponent(text);
H.reminderLink = c => {
  const db = H.ledger.data;
  const bal = H.balanceOf(c);
  const key = bal > 0 ? 'msgDue' : bal < 0 ? 'msgAdvance' : 'msgClear';
  let msg = t(key, { name: c.name, shop: db.shop || t('ourShop'), amt: H.money(Math.abs(bal)) });
  if (bal > 0 && db.upi && H.validUpi(db.upi)) msg += '\n' + t('payUpi') + ' ' + H.upiLink(db.upi, db.shop, bal);
  return H.waLink(c.phone, msg);
};

/* ---------- JSON import ---------- */
const pick = (obj, ...keys) => { for (const k of keys) if (obj && obj[k] !== undefined && obj[k] !== null) return obj[k]; };
const TYPES = { credit: 'credit', udhaar: 'credit', udhar: 'credit', gave: 'credit', given: 'credit', payment: 'payment', paid: 'payment', received: 'payment' };

function parseJson(text) {
  try { return JSON.parse(text); }
  catch (e) {
    const at = /position (\d+)/.exec(e.message);
    const line = at ? text.slice(0, Number(at[1])).split('\n').length : (/line (\d+)/.exec(e.message) || [])[1];
    throw new AppError(line ? 'iJsonLine' : 'iJson', { line });
  }
}

function parseShopJson(raw) {
  const people = Array.isArray(raw) ? raw : pick(raw, 'customers');
  if (!Array.isArray(people)) throw new AppError('iNoList');
  if (!people.length) throw new AppError('iEmpty');
  const root = Array.isArray(raw) ? {} : raw;
  const shopInfo = pick(root, 'shop', 'shopName', 'shop_name');
  const shop = typeof shopInfo === 'string' ? shopInfo : String(pick(shopInfo, 'name', 'shopName') || '');
  const upi = String(pick(root, 'upi', 'upiId', 'upi_id') || pick(shopInfo, 'upi', 'upiId', 'upi_id') || '').trim();
  if (upi && !H.validUpi(upi)) throw new AppError('iUpi');
  const next = { shop: shop.trim(), upi, seq: 0, customers: [] };
  const byPhone = new Map(), byId = new Map(), loose = [];
  let droppedShots = 0;

  people.forEach((p, i) => {
    const n = i + 1;
    if (!isObject(p)) throw new AppError('iNoName', { n });
    const name = String(pick(p, 'name', 'customerName') || '').trim();
    const phone = H.normalisePhone(pick(p, 'phone', 'mobile', 'phoneNumber', 'phone_number'));
    if (!name) throw new AppError('iNoName', { n });
    if (!phone) throw new AppError('iPhone', { n, name });
    if (byPhone.has(phone)) throw new AppError('iTwice', { phone });
    const c = { name, phone, entries: [] };
    next.customers.push(c);
    byPhone.set(phone, c);
    const id = pick(p, 'id', 'customerId', 'customer_id');
    if (id !== undefined) byId.set(String(id), c);
    const nested = pick(p, 'entries', 'transactions');
    if (nested !== undefined && !Array.isArray(nested)) throw new AppError('iEntriesList', { name });
    (nested || []).forEach(e => loose.push([c, e]));
  });

  const flat = pick(root, 'entries', 'transactions') || [];
  if (!Array.isArray(flat)) throw new AppError('iFlatList');
  flat.forEach((e, i) => {
    const ref = pick(e, 'customerId', 'customer_id', 'customer');
    const phone = H.normalisePhone(pick(e, 'phone', 'customerPhone', 'customer_phone'));
    const c = (phone && byPhone.get(phone)) || (ref !== undefined && (byId.get(String(ref)) || byPhone.get(String(ref))));
    if (!c) throw new AppError('iNoMatch', { n: i + 1 });
    loose.push([c, e]);
  });

  /* Saved order numbers keep same-day entries in their original order. */
  const order = e => (Number.isInteger(e && e.seq) ? e.seq : Infinity);
  loose.map((x, i) => [x, i]).sort((a, b) => order(a[0][1]) - order(b[0][1]) || a[1] - b[1]).forEach(([[c, e]]) => {
    const name = c.name;
    const type = TYPES[String(pick(e, 'type', 'kind') || '').trim().toLowerCase()];
    let paise = H.parseAmount(pick(e, 'amount'));
    /* Hisaab's own saved format stores whole paise instead of "amount". */
    if (pick(e, 'amount') === undefined && Number.isInteger(e && e.paise) && e.paise > 0 && e.paise <= MAX_PAISE) paise = e.paise;
    const date = String(pick(e, 'date') || '').slice(0, 10);
    if (!type) throw new AppError('iType', { name });
    if (paise === null) throw new AppError('iAmount', { name });
    if (!H.validDate(date)) throw new AppError('iDate', { name });
    const given = pick(e, 'screenshot', 'shot');
    const shot = H.safeImage(given);
    if (given && !shot) droppedShots += 1;
    next.seq += 1;
    const entry = { id: 'e' + next.seq, seq: next.seq, type, paise, date, note: String(pick(e, 'note', 'description') || ''), shot };
    if (typeof e.orderId === 'string') entry.orderId = e.orderId;
    c.entries.push(entry);
  });
  return { ledger: next, droppedShots };
}

/* ---------- reading dates typed or saved by a spreadsheet ---------- */
const MONTHS = { jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6, jul: 7, july: 7,
  aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12 };
const TIME = '(?:[T ]\\d{1,2}:\\d{2}(?::\\d{2}(?:\\.\\d+)?)?Z?)?';
const two = n => String(n).padStart(2, '0');
/* Returns {date: 'YYYY-MM-DD', how, ambiguous} or throws an AppError that says what is wrong.
   Day always comes first in numeric forms (31/12/2026), as is usual in India. */
H.parseDateCell = raw => {
  const value = String(raw ?? '').replace(/^[\s\u00a0'\u2019]+|[\s\u00a0]+$/g, '');
  if (!value) throw new AppError('iCsvDateMissing');
  const shown = value.length > 30 ? value.slice(0, 30) + '…' : value;
  const make = (y, m, d, how, ambiguous = false) => {
    const date = y + '-' + two(m) + '-' + two(d);
    if (!H.validDate(date)) throw new AppError('iCsvDateNone', { value: shown });
    return { date, how, ambiguous };
  };
  let m = new RegExp('^(\\d{4})[-/.](\\d{1,2})[-/.](\\d{1,2})' + TIME + '$').exec(value);
  if (m) return make(+m[1], +m[2], +m[3], 'iso');
  m = new RegExp('^(\\d{1,2})[-/.](\\d{1,2})[-/.](\\d{4})' + TIME + '$').exec(value);
  if (m) {
    const a = +m[1], b = +m[2];
    if (b > 12 && a <= 12) throw new AppError('iCsvDateMonthFirst', { value: shown });
    return make(+m[3], b, a, 'dmy', a <= 12 && b <= 12 && a !== b);
  }
  if (/^\d{1,2}[-/.]\d{1,2}[-/.]\d{2}$/.test(value)) throw new AppError('iCsvDateYear', { value: shown });
  m = /^(\d{1,2})[-/. ]+([A-Za-z]{3,9})\.?[-/. ,]+(\d{4}|\d{2})$/.exec(value);
  if (m && MONTHS[m[2].toLowerCase()]) return make(m[3].length === 2 ? 2000 + +m[3] : +m[3], MONTHS[m[2].toLowerCase()], +m[1], 'name');
  m = /^(\d{5})(?:\.\d+)?$/.exec(value);
  if (m) {
    const serial = +m[1];
    if (serial < 36526 || serial > 73050) throw new AppError('iCsvDateSerial', { value: shown });
    const date = new Date(Date.UTC(1899, 11, 30) + serial * 86400000).toISOString().slice(0, 10);
    return { date, how: 'serial', ambiguous: false };
  }
  throw new AppError('iCsvDate', { value: shown });
};
/* "₹1200", "Rs. 1200" and "INR 1200" are common in edited sheets. */
H.cleanMoney = s => String(s).trim().replace(/^(-?)\s*(?:₹|Rs\.?|INR)\s*/i, '$1');

/* ---------- CSV ---------- */
H.csvCell = value => {
  let s = String(value);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s; /* stops spreadsheet formulas */
  return '"' + s.replace(/"/g, '""') + '"';
};
H.toCsv = rows => '﻿' + rows.map(r => r.map(H.csvCell).join(',')).join('\r\n');
/* Excel in some regions saves with ; or tab instead of a comma. Use whichever the header row uses most. */
H.csvDelimiter = text => {
  const first = String(text).replace(/^\ufeff/, '').split(/\r?\n/)[0] || '';
  let best = ',', most = 0;
  for (const d of [',', ';', '\t']) { const n = first.split(d).length - 1; if (n > most) { most = n; best = d; } }
  return best;
};
H.parseCsv = (text, delim = ',') => {
  const rows = [];
  let row = [], cell = '', quoted = false, closed = false, line = 1, openedAt = 1;
  const endCell = () => { row.push(cell.replace(/^'(?=[=+\-@\t\r])/, '')); cell = ''; closed = false; };
  const endRow = () => { endCell(); if (row.some(v => v.trim() !== '')) rows.push({ line: openedAt, cells: row }); row = []; };
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else { quoted = false; closed = true; } }
      else { if (ch === '\n') line++; cell += ch; }
    } else if (ch === delim) endCell();
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && s[i + 1] === '\n') i++; endRow(); line++; openedAt = line; }
    else if (closed) throw new AppError('iCsvQuote', { n: line });
    else if (ch === '"' && cell === '') quoted = true;
    else cell += ch;
  }
  if (quoted) throw new AppError('iCsvQuote', { n: openedAt });
  if (cell !== '' || row.length) endRow();
  return rows;
};
/* Returns each data row as an object keyed by lower-case column name. */
H.csvTable = (text, required) => {
  const rows = H.parseCsv(text, H.csvDelimiter(text));
  if (!rows.length) throw new AppError('iCsvEmpty');
  const head = rows[0].cells.map(h => h.trim().toLowerCase());
  const missing = required.filter(h => !head.includes(h.toLowerCase()));
  if (missing.length) throw new AppError('iCsvHeader', { cols: missing.join(', ') });
  if (rows.length === 1) throw new AppError('iCsvEmpty');
  return rows.slice(1).map(r => {
    if (r.cells.length !== head.length) throw new AppError('iCsvColumns', { n: r.line });
    return { line: r.line, get: name => { const i = head.indexOf(name.toLowerCase()); return i < 0 ? '' : r.cells[i].trim(); } };
  });
};

H.ledgerCsvRows = db => {
  const rows = [['Name', 'Phone', 'Date', 'Type', 'Amount', 'Note', 'Customer balance']];
  db.customers.forEach(c => {
    const bal = H.plain(H.balanceOf(c));
    if (!c.entries.length) rows.push([c.name, c.phone, '', '', '', '', bal]);
    [...c.entries].sort(H.newestFirst).forEach(e => rows.push([c.name, c.phone, e.date, e.type, H.plain(e.paise), e.note, bal]));
  });
  return rows;
};

function parseLedgerCsv(text, current) {
  const table = H.csvTable(text, ['Name', 'Phone', 'Date', 'Type', 'Amount']);
  const byPhone = new Map(), entries = [], stated = new Map(), pairs = [];
  let converted = 0, check = false;
  table.forEach(r => {
    const n = r.line, name = r.get('Name'), phone = H.normalisePhone(r.get('Phone'));
    if (!name) throw new AppError('iCsvName', { n });
    if (!phone && /^\d(\.\d+)?E\+\d+$/i.test(r.get('Phone'))) throw new AppError('iCsvPhoneSci', { n, value: r.get('Phone') });
    if (!phone) throw new AppError('iCsvPhone', { n });
    let c = byPhone.get(phone);
    if (!c) { c = { name, phone, entries: [] }; byPhone.set(phone, c); }
    else if (c.name !== name) throw new AppError('iCsvTwoNames', { n, phone });
    if (r.get('Customer balance') !== '') stated.set(phone, { n, value: r.get('Customer balance') });
    const [rawDate, kind, amount] = [r.get('Date'), r.get('Type').toLowerCase(), r.get('Amount')];
    if (!rawDate && !kind && !amount) return;
    const type = TYPES[kind], paise = H.parseAmount(H.cleanMoney(amount));
    if (!type) throw new AppError('iCsvType', { n });
    if (paise === null) throw new AppError('iCsvAmount', { n });
    let read;
    try { read = H.parseDateCell(rawDate); }
    catch (e) { if (e instanceof AppError) throw new AppError(e.key, { ...e.vars, n }); throw e; }
    const date = read.date;
    if (rawDate.trim() !== date) {
      converted += 1;
      if (read.ambiguous || read.how === 'serial') check = true;
      if (!pairs.some(p => p.from === rawDate.trim()) && pairs.length < 3) pairs.push({ from: rawDate.trim(), to: date });
    }
    entries.push([c, { type, paise, date, note: r.get('Note'), shot: null }]);
  });
  let seq = 0;
  /* The export lists newest first, so number from the bottom up. */
  entries.reverse().forEach(([c, e]) => { seq += 1; c.entries.push({ id: 'e' + seq, seq, ...e }); });
  const ledger = { shop: current.shop, upi: current.upi, seq, customers: [...byPhone.values()] };
  ledger.customers.forEach(c => {
    const s = stated.get(c.phone);
    if (!s) return;
    const sign = s.value.startsWith('-') ? -1 : 1;
    const paise = toPaise(H.cleanMoney(s.value).replace(/^-/, ''));
    if (paise === null || sign * paise !== H.balanceOf(c)) throw new AppError('iCsvBalance', { n: s.n, name: c.name });
  });
  return { ledger, droppedShots: 0, dateNotes: { count: converted, pairs, check } };
}

/* Accepts a full backup, a shop JSON, or a ledger CSV. Throws AppError. */
H.parseImport = text => {
  const body = String(text).replace(/^﻿/, '').trim();
  if (!body) throw new AppError('iNothing');
  if (H.model && H.model.isTrackedCsv(body)) return { kind: 'csv', ...H.model.parseCsv(body, H.ledger.data) };
  if (/^"?name"?\s*[,;\t]/i.test(body)) return { kind: 'csv', ...parseLedgerCsv(body, H.ledger.data) };
  if (!/^[[{]/.test(body)) throw new AppError('iUnknownFormat');
  const raw = parseJson(body);
  if (isObject(raw) && raw.format === 'hisaab-backup') {
    if (raw.version !== 1) throw new AppError('iVersion');
    let ledger, store;
    try { ledger = H.normaliseLedger(raw.ledger); store = H.normaliseStore(raw.store); }
    catch (e) { throw new AppError('iBackupBad'); }
    if (!ledger.customers.length && !store.products.length && !store.orders.length) throw new AppError('iEmpty');
    return { kind: 'backup', ledger, store, droppedShots: 0 };
  }
  return { kind: 'json', ...parseShopJson(raw) };
};

/* ---------- replacing data, with undo ---------- */
const fingerprint = s => {
  if (s === null) return 'none';
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return s.length + ':' + h;
};
H.hasLedgerData = () => { const d = H.ledger.data; return !!(d.customers.length || d.shop || d.upi); };
H.hasStoreData = () => { const d = H.shopBox.data; return !!(d.products.length || d.orders.length || d.settings.phone); };

/* Replaces the ledger (and the store, if given). The undo copy is saved BEFORE
   anything changes; if it cannot be saved, nothing happens unless the caller
   has explicitly accepted that there will be no undo. */
H.replaceData = (ledger, store, { withoutUndo = false } = {}) => {
  if (H.ledger.broken || H.shopBox.broken) return 'eBroken';
  const before = { ledger: H.ledger.raw, store: H.shopBox.raw };
  const hadData = H.hasLedgerData() || (store ? H.hasStoreData() : false);
  let oldUndo = null;
  try {
    oldUndo = localStorage.getItem(BACKUP);
    if (hadData && !withoutUndo) {
      localStorage.setItem(BACKUP, JSON.stringify({ kind: 'undo', ledger: before.ledger, store: before.store, withStore: !!store,
        after: { ledger: fingerprint(JSON.stringify(ledger)), store: store ? fingerprint(JSON.stringify(store)) : null } }));
    } else localStorage.removeItem(BACKUP);
  } catch (e) { return 'eNoUndo'; }
  const putBackUndo = () => { try { if (oldUndo === null) localStorage.removeItem(BACKUP); else localStorage.setItem(BACKUP, oldUndo); } catch (e) {} };
  let error = H.ledger.commit(ledger);
  if (!error && store) {
    error = H.shopBox.commit(store);
    if (error) H.ledger.restore(before.ledger);
  }
  if (error) putBackUndo();
  return error;
};

H.undoInfo = () => {
  let u;
  try { u = JSON.parse(localStorage.getItem(BACKUP)); } catch (e) { return null; }
  if (!u) return null;
  if (u.kind !== 'undo') return Array.isArray(u.customers) ? { legacy: u, changed: true } : null; /* copy made by the old app */
  const changed = fingerprint(H.ledger.raw) !== u.after.ledger || (u.withStore && fingerprint(H.shopBox.raw) !== u.after.store);
  return { saved: u, changed };
};
H.undoImport = () => {
  const info = H.undoInfo();
  if (!info) return 'eNoUndo';
  const current = { ledger: H.ledger.raw, store: H.shopBox.raw };
  if (!info.legacy && !info.saved.withStore) {
    /* A ledger-only undo would drop entries that delivered credit orders depend on. */
    let kept = '';
    try { kept = info.saved.ledger || ''; } catch (e) {}
    const lost = H.shopBox.data.orders.filter(o => o.posted && o.status === 'delivered' && !kept.includes('"orderId":' + JSON.stringify(o.id)));
    if (lost.length) return { key: 'eUndoOrders', vars: { n: lost.length } };
  }
  if (info.legacy) {
    let old;
    try { old = H.normaliseLedger(info.legacy); } catch (e) { return 'eBadData'; }
    const error = H.ledger.commit(old);
    if (error) return error;
  } else {
    if (!H.ledger.restore(info.saved.ledger)) return 'eFull';
    if (info.saved.withStore && !H.shopBox.restore(info.saved.store)) { H.ledger.restore(current.ledger); return 'eFull'; }
  }
  try { localStorage.removeItem(BACKUP); } catch (e) {}
  return null;
};

/* ---------- files and pictures ---------- */
H.download = (name, text, type) => {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = H.el('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
H.downloadCsv = (name, rows) => H.download(name + '-' + H.today() + '.csv', H.toCsv(rows), 'text/csv;charset=utf-8');

/* Shrinks a picture so that many fit in browser storage. */
H.shrink = (file, max = 900) => new Promise((resolve, reject) => {
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    const scale = Math.min(1, max / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    URL.revokeObjectURL(url);
    resolve(canvas.toDataURL('image/jpeg', 0.7));
  };
  img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('image')); };
  img.src = url;
});

/* ---------- small UI helpers ---------- */
H.say = (id, text, isError) => {
  const node = H.$(id);
  if (!node) return;
  node.textContent = text;
  node.className = 'msg ' + (isError ? 'err' : 'ok');
};
/* A button that must be tapped twice before it does anything destructive. */
H.confirmButton = (label, attrs, run) => {
  let timer;
  const button = H.el('button', { type: 'button', class: 'danger', ...attrs }, label);
  button.addEventListener('click', () => {
    if (!button.classList.contains('armed')) {
      button.classList.add('armed'); button.textContent = t('sure');
      timer = setTimeout(() => { button.classList.remove('armed'); button.textContent = label; }, 4000);
      return;
    }
    clearTimeout(timer);
    run();
  });
  return button;
};
})();
