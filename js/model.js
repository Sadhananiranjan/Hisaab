/* Hisaab ledger model (Module 2): orders, payments, advance, returns, refunds.

   The saved format is unchanged: every entry is still a "credit" or a "payment"
   and a customer's balance is still credits minus payments. New OPTIONAL fields
   only say where an entry belongs:
     kind    order | payment | return | refund | adjustment   (missing = old-style entry)
     order   the Order ID, for entries that belong to one order
     pocket  'advance' for money kept in advance (missing = earlier balance)
     method  cash | upi | card | bank | cheque | other
     link    ties together the parts of one action (for example a payment that is
             partly for the order and partly advance)
   Paid amount, outstanding amount and status are always worked out from the
   entries and never stored, so they cannot drift out of step. */
(() => {
'use strict';
const H = window.H;
const { AppError } = H;
const M = H.model = {};

M.METHODS = ['cash', 'upi', 'card', 'bank', 'cheque', 'other'];
const KINDS = { credit: 'credit', order: 'credit', payment: 'payment', return: 'payment', refund: 'credit' };
const ORDER_KINDS = ['order', 'payment', 'return', 'adjustment'];
const ORDER_ID = /^[A-Za-z0-9][A-Za-z0-9\-_/.]{0,29}$/;
M.validOrderId = s => typeof s === 'string' && ORDER_ID.test(s);
const signed = e => (e.type === 'credit' ? e.paise : -e.paise);
const bySeq = (a, b) => a.seq - b.seq;

/* What an entry means. Old entries with no new fields read as plain credit or payment in the "earlier" pocket. */
M.read = e => {
  let kind = e.kind === 'adjustment' ? 'adjustment' : (KINDS[e.kind] === e.type ? e.kind : null);
  if (!kind) kind = e.type === 'payment' ? 'payment' : 'credit';
  const order = ORDER_KINDS.includes(kind) && M.validOrderId(e.order) ? e.order : '';
  const pocket = order ? 'order' : e.pocket === 'advance' ? 'advance' : 'earlier';
  return { kind, order, pocket, method: M.METHODS.includes(e.method) ? e.method : '' };
};
M.tracked = e => { const r = M.read(e); return r.kind !== 'credit' && r.kind !== 'payment' || r.order !== '' || r.pocket !== 'earlier' || !!e.link; };

/* Everything about one customer's money, worked out from the entries. */
M.summary = c => {
  const orders = new Map();
  const pockets = { earlier: 0, advance: 0 };
  [...c.entries].sort(bySeq).forEach(e => {
    const r = M.read(e);
    if (!r.order) { pockets[r.pocket] += signed(e); return; }
    let o = orders.get(r.order);
    if (!o) { o = { id: r.order, date: '', ordered: 0, returned: 0, paid: 0, orderEntries: 0, entries: [] }; orders.set(r.order, o); }
    o.entries.push(e);
    if (r.kind === 'order') { o.ordered += e.paise; o.orderEntries += 1; if (!o.date || e.date < o.date) o.date = e.date; }
    else if (r.kind === 'return') o.returned += e.paise;
    else o.paid += e.type === 'payment' ? e.paise : -e.paise;
  });
  const list = [...orders.values()];
  list.forEach(o => {
    o.net = o.ordered - o.returned;
    o.outstanding = o.net - o.paid;
    o.status = o.returned > 0 && o.returned >= o.ordered ? 'returned' : o.returned > 0 ? 'partReturned'
      : o.outstanding <= 0 ? 'paid' : o.paid > 0 ? 'partPaid' : 'unpaid';
    o.payStatus = o.outstanding <= 0 ? 'paid' : o.paid > 0 ? 'partPaid' : 'unpaid';
  });
  const balances = [...list.map(o => o.outstanding), pockets.earlier, pockets.advance];
  const dues = balances.reduce((s, b) => s + Math.max(0, b), 0);
  const advance = balances.reduce((s, b) => s + Math.max(0, -b), 0);
  /* Money that can be handed back or used on an order: the advance pocket, then old overpayments. */
  const fromAdvance = Math.max(0, -pockets.advance), fromEarlier = Math.max(0, -pockets.earlier);
  return { orders: list, byId: orders, earlier: pockets.earlier, advancePocket: pockets.advance, dues, advance, net: dues - advance,
    fromAdvance, fromEarlier, available: fromAdvance + fromEarlier };
};

/* Is the customer's money still consistent? Returns null or { key, vars }. */
M.check = c => {
  const s = M.summary(c);
  for (const o of s.orders) {
    if (o.orderEntries === 0) return { key: 'eChkNoOrder', vars: { order: o.id } };
    if (o.orderEntries > 1) return { key: 'eChkTwice', vars: { order: o.id } };
    if (o.returned > o.ordered) return { key: 'eChkReturn', vars: { order: o.id } };
    if (o.outstanding < 0) return { key: 'eChkOver', vars: { order: o.id } };
    if (o.entries.some(e => e.date < o.date)) return { key: 'eChkDate', vars: { order: o.id } };
  }
  /* A refund or a move out of advance can only use money that was there at that moment. */
  const bal = { earlier: 0, advance: 0 };
  for (const e of [...c.entries].sort(bySeq)) {
    const r = M.read(e);
    if (r.order) continue;
    bal[r.pocket] += signed(e);
    if (e.type === 'credit' && (r.kind === 'refund' || r.kind === 'adjustment') && bal[r.pocket] > 0) return { key: 'eChkAdvance', vars: {} };
  }
  return null;
};
M.checkOrderIds = db => {
  const seen = new Map();
  for (const c of db.customers) for (const e of c.entries) {
    const r = M.read(e);
    if (r.kind !== 'order' || !r.order) continue;
    if (seen.has(r.order) && seen.get(r.order) !== c.phone) return { key: 'eOrderDup', vars: { order: r.order } };
    seen.set(r.order, c.phone);
  }
  return null;
};
const fail = (key, vars) => { throw new AppError(key, vars); };
const failIf = problem => { if (problem) fail(problem.key, problem.vars); };

/* ---------- adding entries (all work on a copy of the ledger; the caller saves it) ---------- */
const freeId = (db, wanted) => {
  const used = new Set(db.customers.flatMap(c => c.entries.map(e => e.id)));
  if (wanted) { if (used.has(wanted)) fail('eDupSubmit'); return wanted; }
  let id;
  do { db.seq += 1; id = 'e' + db.seq; } while (used.has(id));
  return id;
};
const add = (db, c, fields, wantedId) => {
  const id = freeId(db, wantedId);
  db.seq += 1;
  const entry = { id, seq: db.seq, shot: null, note: '', ...fields };
  Object.keys(entry).forEach(k => { if (entry[k] === undefined || entry[k] === '') { if (k !== 'note') delete entry[k]; } });
  if (!entry.shot) entry.shot = null;
  c.entries.push(entry);
  return entry;
};
const newLink = db => 'l' + (db.seq + 1) + '-' + Date.now().toString(36);
const needOrder = (s, order) => { const o = s.byId.get(order); if (!o) fail('eOrderUnknown', { order }); return o; };
const notBefore = (o, date) => { if (date < o.date) fail('ePayBefore', { order: o.id, date: H.niceDate(o.date) }); };
const methodOk = m => { if (!M.METHODS.includes(m)) fail('eMethod'); return m; };
const finish = (db, c) => { failIf(M.check(c)); failIf(M.checkOrderIds(db)); };

/* A new order: its amount is recorded once, here. */
M.addOrder = (db, c, { order, date, paise, note, id, extra }) => {
  order = String(order || '').trim();
  if (!M.validOrderId(order)) fail('eOrderId');
  if (db.customers.some(x => x.entries.some(e => M.read(e).kind === 'order' && M.read(e).order === order))) fail('eOrderDup', { order });
  add(db, c, { ...extra, type: 'credit', kind: 'order', order, paise, date, note }, id);
  finish(db, c);
};

/* A payment for an order, for the earlier balance, or kept as advance.
   Returns { confirm: { extra, out } } (and changes nothing) if part of it would be extra and has not been confirmed. */
M.addPayment = (db, c, { order, to, paise, date, method, note, shot, id, confirmed, extra: tag }) => {
  methodOk(method);
  const s = M.summary(c);
  if (order) {
    const o = needOrder(s, order);
    notBefore(o, date);
    const pay = Math.min(paise, Math.max(0, o.outstanding)), extra = paise - pay;
    if (extra > 0 && !confirmed) return { confirm: { extra, out: Math.max(0, o.outstanding), order } };
    const link = extra > 0 && pay > 0 ? newLink(db) : undefined;
    if (pay > 0) add(db, c, { ...tag, type: 'payment', kind: 'payment', order, paise: pay, date, method, note, shot, link }, id);
    if (extra > 0) add(db, c, { type: 'payment', kind: 'payment', pocket: 'advance', paise: extra, date, method,
      note: note || H.t('advExtraNote', { order }), shot: pay > 0 ? null : shot, link }, pay > 0 && id ? id + '-x' : id);
  } else if (to === 'previous') {
    if (s.earlier <= 0) fail('ePrevNone');
    if (paise > s.earlier) fail('ePrevMax', { max: H.money(s.earlier) });
    add(db, c, { type: 'payment', kind: 'payment', paise, date, method, note, shot }, id);
  } else if (to === 'advance') {
    add(db, c, { type: 'payment', kind: 'payment', pocket: 'advance', paise, date, method, note, shot }, id);
  } else fail('ePayTo');
  finish(db, c);
  return {};
};

/* Moves advance onto an order or onto the earlier balance. The customer's balance does not change. */
M.useAdvance = (db, c, { order, to, paise, date, note, id }) => {
  const s = M.summary(c);
  let room, target = {};
  if (order) { const o = needOrder(s, order); notBefore(o, date); room = Math.max(0, o.outstanding); target = { order }; }
  else if (to === 'previous') room = Math.max(0, s.earlier);
  else fail('ePayTo');
  const source = to === 'previous' && !order ? s.fromAdvance : s.available;
  if (source <= 0) fail('eAdvNone');
  if (paise > source) fail('eAdvLow', { max: H.money(source) });
  if (paise > room) fail('eAdvRoom', { max: H.money(room) });
  const link = newLink(db);
  let left = paise;
  const take = (pocket, have) => {
    const a = Math.min(left, have);
    if (a > 0) { add(db, c, { type: 'credit', kind: 'adjustment', pocket: pocket === 'advance' ? 'advance' : undefined, paise: a, date, note: note || H.t('advUsedNote'), link }); left -= a; }
  };
  take('advance', s.fromAdvance);
  if (!(to === 'previous' && !order)) take('earlier', s.fromEarlier);
  add(db, c, { type: 'payment', kind: 'adjustment', ...target, paise, date, note: note || H.t('advUsedNote'), link }, id);
  finish(db, c);
};

/* Goods brought back. Any money already paid for them moves to the advance. */
M.addReturn = (db, c, { order, paise, date, note, id, extra: tag }) => {
  const s = M.summary(c);
  const o = needOrder(s, order);
  notBefore(o, date);
  if (o.ordered - o.returned <= 0) fail('eReturnNone');
  if (paise > o.ordered - o.returned) fail('eReturnMax', { max: H.money(o.ordered - o.returned) });
  const link = o.paid > o.net - paise ? newLink(db) : undefined;
  add(db, c, { ...tag, type: 'payment', kind: 'return', order, paise, date, note, link }, id);
  const excess = o.paid - (o.net - paise);
  if (excess > 0) {
    add(db, c, { type: 'credit', kind: 'adjustment', order, paise: excess, date, note: H.t('retMovedNote'), link });
    add(db, c, { type: 'payment', kind: 'adjustment', pocket: 'advance', paise: excess, date, note: H.t('retMovedNote', {}), link });
  }
  finish(db, c);
};

/* Cash handed back. Never more than the advance the customer has. */
M.addRefund = (db, c, { paise, date, method, note, id, extra: tag }) => {
  methodOk(method);
  const s = M.summary(c);
  if (s.available <= 0) fail('eRefundNone');
  if (paise > s.available) fail('eRefundMax', { max: H.money(s.available) });
  const link = paise > s.fromAdvance && s.fromAdvance > 0 ? newLink(db) : undefined;
  let left = paise;
  const take = (pocket, have, wanted) => {
    const a = Math.min(left, have);
    if (a > 0) { add(db, c, { ...tag, type: 'credit', kind: 'refund', pocket: pocket === 'advance' ? 'advance' : undefined, paise: a, date, method, note, link }, wanted); left -= a; }
  };
  take('advance', s.fromAdvance, id);
  take('earlier', s.fromEarlier, left === paise ? id : undefined);
  finish(db, c);
};

/* ---------- changing and removing entries ---------- */
/* Runs a change on one customer and undoes it if it makes the money stop adding up
   (a problem that was already there before the change does not block it). */
M.guard = (c, change, key) => {
  const before = M.check(c), saved = JSON.parse(JSON.stringify(c.entries));
  change();
  const after = M.check(c);
  if (after && (!before || before.key !== after.key)) { c.entries = saved; fail(key, { why: H.t(after.key, after.vars) }); }
};
/* Entries that belong to the order system can change only their date, note and method:
   changing an amount would silently rewrite history, so a correction is a new entry. */
M.editTracked = (db, c, entry, { date, note, method }) => {
  const r = M.read(entry);
  if (method) methodOk(method);
  M.guard(c, () => {
    Object.assign(entry, { date, note });
    if (method && (r.kind === 'payment' || r.kind === 'refund')) entry.method = method;
  }, 'eEditBreaks');
};
/* Removes an entry and every entry tied to it, only if everything left still adds up. */
M.remove = (db, c, entry) => {
  const group = entry.link ? c.entries.filter(e => e.link === entry.link) : [entry];
  const ids = new Set(group.map(e => e.id));
  M.guard(c, () => { c.entries = c.entries.filter(e => !ids.has(e.id)); }, 'eDelBreaks');
  return group.length;
};

/* ---------- labels ---------- */
M.rowType = e => {
  const r = M.read(e);
  if (r.kind === 'adjustment') return e.type === 'payment' ? 'advanceUsed' : 'advanceReleased';
  return r.kind;
};
M.ROW_NAMES = { credit: 'Credit', order: 'Order', payment: 'Payment', return: 'Return', refund: 'Refund', advanceUsed: 'Advance used', advanceReleased: 'Advance released' };
const ROW_FROM_NAME = Object.fromEntries(Object.entries(M.ROW_NAMES).map(([k, v]) => [v.toLowerCase(), k]));
const POCKET_NAMES = { order: 'Order', earlier: 'Earlier', advance: 'Advance' };
const STATUS_NAMES = { unpaid: 'Unpaid', partPaid: 'Part Paid', paid: 'Paid', partReturned: 'Partially Returned', returned: 'Returned' };
M.STATUS_NAMES = STATUS_NAMES;

/* ---------- CSV ---------- */
M.CSV_HEAD = ['Customer name', 'Phone', 'Order ID', 'Order date', 'Transaction date', 'Row type', 'Pocket', 'Amount', 'Ordered amount', 'Amount paid',
  'Payment method', 'Order Outstanding', 'Customer Outstanding', 'Customer Advance', 'Payment status', 'Note', 'Entry ID', 'Link ID'];

/* One row per entry, oldest first. The three balance columns are the balances AFTER that row
   (the last row of each customer is therefore the final balance). */
H.ledgerCsvRows = db => {
  const rows = [M.CSV_HEAD];
  db.customers.forEach(c => {
    const sorted = [...c.entries].sort(bySeq);
    if (!sorted.length) return rows.push([c.name, c.phone, '', '', '', '', '', '', '', '', '', '', '0', '0', '', '', '', '']);
    sorted.forEach((e, i) => {
      const r = M.read(e), s = M.summary({ entries: sorted.slice(0, i + 1) });
      const o = r.order ? s.byId.get(r.order) : null, type = M.rowType(e);
      rows.push([c.name, c.phone, r.order, o ? o.date : '', e.date, M.ROW_NAMES[type], POCKET_NAMES[r.pocket], H.plain(e.paise),
        r.kind === 'order' ? H.plain(e.paise) : '', r.kind === 'payment' ? H.plain(e.paise) : '', r.method,
        o ? H.plain(o.outstanding) : '', H.plain(s.dues), H.plain(s.advance), o ? STATUS_NAMES[o.status] : '', e.note, e.id, e.link || '']);
    });
  });
  return rows;
};

const REQUIRED = ['Customer name', 'Phone', 'Transaction date', 'Row type', 'Amount'];
M.isTrackedCsv = text => /^"?customer name"?\s*[,;\t]/i.test(String(text).replace(/^﻿/, '').trim());

M.parseCsv = (text, current) => {
  const table = H.csvTable(text, REQUIRED);
  const byPhone = new Map(), orderOwner = new Map(), usedIds = new Set(), pairs = [];
  const db = { shop: current.shop, upi: current.upi, seq: 0, customers: [] };
  let converted = 0, check = false;
  const withRow = (n, e) => (e instanceof AppError ? new AppError(e.key, { ...e.vars, n }) : e);
  const rowError = (n, key, vars) => new AppError('iCsvRowWhy', { n, why: H.t(key, vars) });

  /* Rows that belong to one action share a Link ID (for example a return and the paid money it moves to advance).
     Midway through such a group the money can briefly not add up, so the check waits for the group's last row. */
  const lastOfLink = new Map();
  table.forEach(r => { const l = r.get('Link ID'); if (l) lastOfLink.set(l.slice(0, 40), r.line); });
  table.forEach(r => {
    const n = r.line, name = r.get('Customer name'), phone = H.normalisePhone(r.get('Phone'));
    if (!name) throw new AppError('iCsvName', { n });
    if (!phone && /^\d(\.\d+)?E\+\d+$/i.test(r.get('Phone'))) throw new AppError('iCsvPhoneSci', { n, value: r.get('Phone') });
    if (!phone) throw new AppError('iCsvPhone', { n });
    let c = byPhone.get(phone);
    if (!c) { c = { name, phone, entries: [] }; byPhone.set(phone, c); db.customers.push(c); }
    else if (c.name !== name) throw new AppError('iCsvTwoNames', { n, phone });

    const rawDate = r.get('Transaction date'), kindText = r.get('Row type'), amount = r.get('Amount');
    if (!rawDate && !kindText && !amount) return; /* a customer with no entries */
    const rowType = ROW_FROM_NAME[kindText.toLowerCase()];
    if (!rowType) throw new AppError('iCsvRowType', { n });
    const paise = H.parseAmount(H.cleanMoney(amount));
    if (paise === null) throw new AppError('iCsvAmount', { n });
    let read;
    try { read = H.parseDateCell(rawDate); } catch (e) { throw withRow(n, e); }
    if (rawDate.trim() !== read.date) {
      converted += 1;
      if (read.ambiguous || read.how === 'serial') check = true;
      if (!pairs.some(p => p.from === rawDate.trim()) && pairs.length < 3) pairs.push({ from: rawDate.trim(), to: read.date });
    }

    const order = r.get('Order ID');
    const pocketText = r.get('Pocket').toLowerCase();
    const pocket = pocketText || (order ? 'order' : 'earlier');
    if (!['order', 'earlier', 'advance'].includes(pocket)) throw rowError(n, 'eCsvPocketName');
    if ((pocket === 'order') !== !!order) throw rowError(n, 'eCsvPocket');
    if (order && !M.validOrderId(order)) throw rowError(n, 'eOrderId');
    const method = r.get('Payment method').toLowerCase();
    if (method && !M.METHODS.includes(method)) throw rowError(n, 'eMethod');

    const kind = { credit: 'credit', order: 'order', payment: 'payment', return: 'return', refund: 'refund', advanceUsed: 'adjustment', advanceReleased: 'adjustment' }[rowType];
    const type = rowType === 'advanceReleased' ? 'credit' : KINDS[kind] || 'payment';
    if (kind === 'credit' && pocket !== 'earlier') throw rowError(n, 'eCsvPocket');
    if ((kind === 'order' || kind === 'return') && pocket !== 'order') throw rowError(n, 'eCsvNeedOrder');
    if (kind === 'refund' && pocket === 'order') throw rowError(n, 'eCsvPocket');
    if (kind === 'order') {
      if (orderOwner.has(order) && orderOwner.get(order) !== phone) throw rowError(n, 'eOrderDup', { order });
      orderOwner.set(order, phone);
    }
    if (order && !orderOwner.has(order)) throw rowError(n, 'eOrderUnknown', { order });
    if (order && orderOwner.get(order) !== phone) throw rowError(n, 'eOrderUnknown', { order });

    let id = r.get('Entry ID');
    if (id) {
      if (id.length > 40) throw rowError(n, 'eCsvIdLong');
      if (usedIds.has(id)) throw new AppError('iCsvDupId', { n, id });
      usedIds.add(id);
    }
    db.seq += 1;
    if (!id) { id = 'e' + db.seq; while (usedIds.has(id)) id += 'a'; usedIds.add(id); }
    const entry = { id, seq: db.seq, type, paise, date: read.date, note: r.get('Note'), shot: null };
    if (kind !== 'credit' && kind !== 'payment') entry.kind = kind;
    else if (kind === 'payment') entry.kind = 'payment';
    if (order) entry.order = order;
    if (pocket === 'advance') entry.pocket = 'advance';
    if (method) entry.method = method;
    if (r.get('Link ID')) entry.link = r.get('Link ID').slice(0, 40);
    c.entries.push(entry);

    /* The row must make sense, and any balances written on it must match the numbers worked out here. */
    const problem = M.check(c), link = r.get('Link ID').slice(0, 40), midGroup = link && lastOfLink.get(link) > n;
    if (problem && !midGroup) throw rowError(n, problem.key, problem.vars);
    const s = M.summary(c), o = order ? s.byId.get(order) : null;
    const same = (col, value) => { const cell = r.get(col); if (cell === '') return true; const p = H.toPaise(H.cleanMoney(cell)); return p !== null && p === value; };
    const statusCell = r.get('Payment status').toLowerCase();
    if (!midGroup && (!same('Customer Outstanding', s.dues) || !same('Customer Advance', s.advance) || (o && !same('Order Outstanding', o.outstanding)) ||
        (o && statusCell && statusCell !== STATUS_NAMES[o.status].toLowerCase()) || (kind === 'order' && !same('Ordered amount', paise)) ||
        (kind === 'payment' && !same('Amount paid', paise)))) throw new AppError('iCsvRunning', { n, name });
  });
  const problem = M.checkOrderIds(db);
  if (problem) throw new AppError('iCsvRowWhy', { n: 1, why: H.t(problem.key, problem.vars) });
  return { ledger: db, droppedShots: 0, dateNotes: { count: converted, pairs, check } };
};
})();
