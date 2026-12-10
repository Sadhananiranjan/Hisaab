/* Products, cart, orders, stock, and the link between orders and the ledger.
   Saved under separate keys so the original ledger format stays as it was. */
(() => {
'use strict';
const H = window.H;
const { AppError, isObject, validDate, today, addDays } = H;

H.CATEGORIES = [
  { id: 'staples', art: 'sack', color: '#e2bd7c' },
  { id: 'oils', art: 'bottle', color: '#edb93c' },
  { id: 'spices', art: 'jar', color: '#d2602a' },
  { id: 'dairy', art: 'pouch', color: '#d8ecf7' },
  { id: 'produce', art: 'basket', color: '#c68b4e' },
  { id: 'snacks', art: 'box', color: '#c85a3d' },
  { id: 'household', art: 'soap', color: '#63b6a6' }
];
const CATEGORY_IDS = H.CATEGORIES.map(c => c.id);
const STATUSES = ['placed', 'accepted', 'delivered', 'cancelled'];
const MAX_STOCK = 1000000;

H.blankStore = () => ({ version: 1, seq: 0, demo: false, settings: { phone: '' }, products: [], orders: [] });
const count = v => Number.isInteger(v) && v >= 0 && v <= MAX_STOCK;
const price = v => Number.isInteger(v) && v > 0 && v <= 1e13;

/* Optional order tracking fields (Module 3). Orders saved before have none and are left exactly as they were. */
const HISTORY_STATUSES = ['placed', 'accepted', 'delivered', 'cancelled'];
const orderExtras = o => {
  const out = {};
  if (typeof o.expectedOn === 'string' && validDate(o.expectedOn)) out.expectedOn = o.expectedOn;
  if (typeof o.note === 'string' && o.note.trim()) out.note = o.note.trim().slice(0, 200);
  if (o.createdBy === 'customer' || o.createdBy === 'shopkeeper') out.createdBy = o.createdBy;
  /* Part payment taken when a shopkeeper creates the order: recorded in the ledger on delivery. */
  if (Number.isInteger(o.paidNow) && o.paidNow > 0 && (o.paidVia === 'cash' || o.paidVia === 'upi') && Array.isArray(o.items) &&
    o.paidNow < o.items.reduce((t, i) => t + (Number(i.paise) * Number(i.qty) || 0), 0)) { out.paidNow = o.paidNow; out.paidVia = o.paidVia; }
  if (Array.isArray(o.returns)) {
    const pos = v => Number.isInteger(v) && v > 0;
    const list = o.returns.filter(r => isObject(r) && typeof r.id === 'string' && r.id && typeof r.on === 'string' && validDate(r.on) && pos(r.paise) && Array.isArray(r.items) && r.items.length &&
      r.items.every(i => isObject(i) && typeof i.pid === 'string' && typeof i.name === 'string' && pos(i.qty) && pos(i.paise))).slice(0, 50)
      .map(r => ({ id: r.id, on: r.on, at: typeof r.at === 'string' && /^\d\d:\d\d$/.test(r.at) ? r.at : '', paise: r.paise, restock: !!r.restock,
        refunded: Number.isInteger(r.refunded) && r.refunded > 0 ? r.refunded : 0, note: typeof r.note === 'string' ? r.note.trim().slice(0, 200) : '',
        items: r.items.map(i => ({ pid: i.pid, name: i.name, unit: typeof i.unit === 'string' ? i.unit : '', qty: i.qty, paise: i.paise, back: !!i.back })) }));
    if (list.length) out.returns = list;
  }
  if (Array.isArray(o.history)) {
    const list = o.history.filter(h => isObject(h) && HISTORY_STATUSES.includes(h.status)).slice(0, 20)
      .map(h => ({ status: h.status, on: typeof h.on === 'string' && validDate(h.on) ? h.on : '', at: typeof h.at === 'string' && /^\d\d:\d\d$/.test(h.at) ? h.at : '' }));
    if (list.length) out.history = list;
  }
  return out;
};
H.nowTime = () => { const d = new Date(); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
H.normaliseStore = data => {
  const bad = () => { throw new AppError('eBadData'); };
  if (!isObject(data) || data.version !== 1 || !Array.isArray(data.products) || !Array.isArray(data.orders)) bad();
  const ids = new Set(), orderIds = new Set();
  const products = data.products.map(p => {
    if (!isObject(p) || typeof p.id !== 'string' || ids.has(p.id) || typeof p.name !== 'string' || !p.name || !price(p.paise) || !count(p.stock) || !count(p.low)) bad();
    ids.add(p.id);
    return { ...p, category: CATEGORY_IDS.includes(p.category) ? p.category : 'staples', unit: String(p.unit || ''),
      art: String(p.art || 'packet'), color: /^#[0-9a-f]{6}$/i.test(p.color) ? p.color : '#d9b26f', photo: H.safeImage(p.photo) };
  });
  const orders = data.orders.map(o => {
    if (!isObject(o) || typeof o.id !== 'string' || !/^[\w-]+$/.test(o.id) || orderIds.has(o.id) || !Number.isInteger(o.no) || !STATUSES.includes(o.status) ||
      !['cash', 'upi', 'credit'].includes(o.pay) || !['delivery', 'pickup'].includes(o.mode) || !validDate(o.date) ||
      !isObject(o.customer) || typeof o.customer.name !== 'string' || !H.validPhone(o.customer.phone) || !Array.isArray(o.items) || !o.items.length) bad();
    orderIds.add(o.id);
    let total = 0;
    o.items.forEach(i => {
      if (!isObject(i) || typeof i.pid !== 'string' || typeof i.name !== 'string' || !price(i.paise) || !count(i.qty) || !i.qty) bad();
      total += i.paise * i.qty;
    });
    if (o.total !== total) bad();
    const base = { ...o, address: String(o.address || ''), paid: !!o.paid, posted: !!o.posted };
    ['expectedOn', 'note', 'createdBy', 'history', 'paidNow', 'paidVia', 'returns'].forEach(k => { delete base[k]; });
    return { ...base, ...orderExtras(o) };
  });
  const phone = data.settings && H.validPhone(data.settings.phone) ? data.settings.phone : '';
  return { version: 1, seq: orders.reduce((m, o) => Math.max(m, o.no - 1000), Number.isInteger(data.seq) ? data.seq : 0),
    demo: !!data.demo, settings: { phone }, products, orders };
};
H.shopBox = H.makeBox(H.STORE_KEY, H.blankStore, H.normaliseStore);

const newId = prefix => prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const store = () => H.shopBox.data;
H.product = id => store().products.find(p => p.id === id);
H.order = id => store().orders.find(o => o.id === id);
H.productName = p => (p.names && p.names[H.lang]) || p.name;
H.productImage = p => p.photo || H.art(p.art, p.color);
H.stockState = p => (p.stock === 0 ? 'out' : p.stock <= p.low ? 'low' : 'in');
const fail = code => { if (code) throw new AppError(code); };

/* ---------- cart: {productId: quantity} ---------- */
H.cart = () => {
  let raw = {};
  try { raw = JSON.parse(localStorage.getItem(H.CART_KEY)) || {}; } catch (e) {}
  return Object.fromEntries(Object.entries(isObject(raw) ? raw : {}).filter(([, q]) => count(q) && q > 0));
};
function saveCart(cart) {
  try { localStorage.setItem(H.CART_KEY, JSON.stringify(cart)); return true; } catch (e) { return false; }
}
H.clearCart = () => saveCart({});
H.setQty = (pid, qty) => {
  const cart = H.cart(), p = H.product(pid);
  const next = p ? Math.max(0, Math.min(qty, p.stock)) : 0;
  if (next) cart[pid] = next; else delete cart[pid];
  if (!saveCart(cart)) fail('eFull');
  return next;
};
/* Lines for display. "problem" explains why a line cannot be ordered as it is. */
H.cartLines = () => Object.entries(H.cart()).map(([pid, qty]) => {
  const p = H.product(pid);
  return { pid, qty, p, problem: !p ? 'gone' : p.stock === 0 ? 'out' : qty > p.stock ? 'short' : null,
    total: p ? p.paise * qty : 0 };
});
H.cartTotal = () => H.cartLines().reduce((s, l) => s + (l.problem === 'gone' ? 0 : l.total), 0);
H.cartCount = () => H.cartLines().reduce((s, l) => s + (l.p ? l.qty : 0), 0);

/* ---------- products ---------- */
H.checkProduct = input => {
  const name = String(input.name || '').trim(), unit = String(input.unit || '').trim();
  const paise = H.parseAmount(input.price);
  const whole = v => (/^\d+$/.test(String(v).trim()) && count(Number(v)) ? Number(v) : null);
  const stock = whole(input.stock), low = whole(input.low);
  if (!name) fail('ePName');
  if (!unit) fail('ePUnit');
  if (paise === null) fail('ePPrice');
  if (stock === null) fail('ePStock');
  if (low === null) fail('ePLow');
  if (!CATEGORY_IDS.includes(input.category)) fail('ePCategory');
  return { name, unit, paise, stock, low, category: input.category };
};
H.saveProduct = (id, input) => {
  const clean = H.checkProduct(input);
  const next = H.shopBox.copy();
  if (next.products.some(p => p.id !== id && p.name.toLowerCase() === clean.name.toLowerCase() && p.unit.toLowerCase() === clean.unit.toLowerCase())) fail('ePDup');
  let p = next.products.find(x => x.id === id);
  if (id && !p) fail('eGone');
  if (!p) { p = { id: newId('p') }; next.products.push(p); }
  /* A renamed product must not keep the old translated names. */
  if (p.names && p.name !== clean.name) delete p.names;
  Object.assign(p, clean, { art: input.art || 'packet', color: input.color || '#d9b26f', photo: input.photo || null });
  fail(H.shopBox.commit(next));
  return p;
};
H.changeStock = (id, delta) => {
  const next = H.shopBox.copy();
  const p = next.products.find(x => x.id === id);
  if (!p) fail('eGone');
  p.stock = Math.max(0, Math.min(MAX_STOCK, p.stock + delta));
  fail(H.shopBox.commit(next));
};
H.deleteProduct = id => {
  const next = H.shopBox.copy();
  next.products = next.products.filter(p => p.id !== id);
  fail(H.shopBox.commit(next));
  const cart = H.cart(); delete cart[id]; saveCart(cart);
};

H.inventoryCsvRows = () => [['ID', 'Name', 'Category', 'Unit', 'Price', 'Stock', 'Low stock at'],
  ...store().products.map(p => [p.id, p.name, p.category, p.unit, H.plain(p.paise), p.stock, p.low])];
/* All rows are checked before anything changes. Matches by ID, then name + unit. */
H.parseProductsCsv = text => {
  const table = H.csvTable(text, ['Name', 'Category', 'Unit', 'Price', 'Stock']);
  const next = H.shopBox.copy(), touched = new Set();
  let added = 0, updated = 0;
  table.forEach(r => {
    let clean;
    try {
      clean = H.checkProduct({ name: r.get('Name'), unit: r.get('Unit'), price: r.get('Price'), stock: r.get('Stock'),
        low: r.get('Low stock at') || '5', category: r.get('Category').toLowerCase() });
    } catch (e) { throw new AppError('iCsvRow', { n: r.line, reason: H.errorText(e) }); }
    const same = p => p.name.toLowerCase() === clean.name.toLowerCase() && p.unit.toLowerCase() === clean.unit.toLowerCase();
    let p = (r.get('ID') && next.products.find(x => x.id === r.get('ID'))) || next.products.find(same);
    if ((p && touched.has(p)) || next.products.some(x => x !== p && same(x))) throw new AppError('iCsvRow', { n: r.line, reason: H.t('ePDup') });
    if (p) { updated += 1; if (p.names && p.name !== clean.name) delete p.names; }
    else { p = { id: newId('p'), art: 'packet', color: H.CATEGORIES.find(c => c.id === clean.category).color, photo: null }; next.products.push(p); added += 1; }
    Object.assign(p, clean);
    touched.add(p);
  });
  return { next, added, updated };
};

/* ---------- orders ---------- */
H.placeOrder = (input, expectedTotal) => {
  const name = String(input.name || '').trim(), phone = H.normalisePhone(input.phone), address = String(input.address || '').trim();
  if (!name) fail('eName');
  if (!phone) fail('ePhone');
  if (!['delivery', 'pickup'].includes(input.mode)) fail('eMode');
  if (input.mode === 'delivery' && address.length < 8) fail('eAddress');
  if (!['cash', 'upi', 'credit'].includes(input.pay)) fail('ePay');
  if (input.pay === 'upi' && !H.ledger.data.upi) fail('eNoUpi');
  const lines = H.cartLines();
  if (!lines.length) fail('eCartEmpty');
  if (lines.some(l => l.problem)) fail('eCartProblem');
  if (H.cartTotal() !== expectedTotal) fail('eCartChanged');
  const order = addOrderTo(H.shopBox.copy(), { name, phone, address, mode: input.mode, pay: input.pay, lines, total: expectedTotal, createdBy: 'customer' });
  saveCart({});
  return order;
};
/* The one place where a new order is built and its stock is taken. Customers and shopkeepers both come through here,
   so stock can only be taken once per order, in the same save that stores the order. */
function addOrderTo(next, o) {
  const items = o.lines.map(l => {
    const p = next.products.find(x => x.id === l.pid);
    p.stock -= l.qty;
    return { pid: p.id, name: p.name, names: p.names, unit: p.unit, paise: p.paise, qty: l.qty };
  });
  next.seq += 1;
  const order = { id: newId('o'), no: 1000 + next.seq, date: today(), customer: { name: o.name, phone: o.phone }, mode: o.mode,
    address: o.mode === 'delivery' ? o.address : '', pay: o.pay, items, total: o.total, status: 'placed', paid: !!o.paid, posted: false,
    createdBy: o.createdBy, history: [{ status: 'placed', on: today(), at: H.nowTime() }] };
  Object.assign(order, o.extra || {});
  next.orders.push(order);
  fail(H.shopBox.commit(next));
  return order;
}

function editOrder(id, allowed, change) {
  const next = H.shopBox.copy();
  const o = next.orders.find(x => x.id === id);
  if (!o) fail('eGone');
  if (!allowed.includes(o.status)) fail('eOrderState');
  const was = o.status;
  change(o, next);
  if (o.status !== was) {
    /* An order saved before status history existed gets its earlier steps filled in, so the timeline is complete. */
    const history = Array.isArray(o.history) ? [...o.history] : [{ status: 'placed', on: o.date, at: '' }, ...(was === 'accepted' ? [{ status: 'accepted', on: '', at: '' }] : [])];
    history.push({ status: o.status, on: today(), at: H.nowTime() });
    o.history = history.slice(-20);
  }
  fail(H.shopBox.commit(next));
  return o;
}
/* Expected delivery date and a short note, while the order is still open. */
H.setOrderDetails = (id, { expectedOn, note }) => {
  const day = String(expectedOn || '').trim(), text = String(note || '').trim();
  if (day && !validDate(day)) fail('eExpected');
  if (text.length > 200) fail('eNoteLong');
  return editOrder(id, ['placed', 'accepted'], o => {
    if (day && day < o.date) fail('eExpectedEarly');
    if (day) o.expectedOn = day; else delete o.expectedOn;
    if (text) o.note = text; else delete o.note;
  });
};
H.acceptOrder = id => editOrder(id, ['placed'], o => { o.status = 'accepted'; });
H.cancelOrder = id => editOrder(id, ['placed', 'accepted'], (o, next) => {
  if (H.creditEntry(o.id)) fail('eOrderPosted');
  o.status = 'cancelled';
  o.items.forEach(i => { const p = next.products.find(x => x.id === i.pid); if (p) p.stock = Math.min(MAX_STOCK, p.stock + i.qty); });
});
/* Cash or UPI "paid". Before delivery it is only a note on the order. Once the order is in the ledger,
   marking it paid records ONE payment for what is still outstanding; it is never recorded twice,
   and a recorded payment can only be undone by reversing it in the ledger. */
H.setPaid = (id, paid) => {
  H.ledger.reload(); H.shopBox.reload();
  const order = H.order(id);
  if (!order) fail('eGone');
  if (order.pay === 'credit' || !['placed', 'accepted', 'delivered'].includes(order.status)) fail('eOrderState');
  const link = H.creditEntry(id);
  if (!link) { editOrder(id, ['placed', 'accepted', 'delivered'], o => { o.paid = paid; }); return; }
  if (!paid) { if (H.paymentEntry(id)) fail('eUnpayPosted'); editOrder(id, ['delivered'], o => { o.paid = false; }); return; }
  const before = H.ledger.raw;
  let added = false;
  if (!H.paymentEntry(id)) {
    const db = H.ledger.copy();
    const c = db.customers.find(x => x.phone === link.customer.phone);
    const o = H.model.summary(c).byId.get(link.entry.order);
    const out = o ? Math.max(0, o.outstanding) : 0;
    if (out > 0) {
      H.model.addPayment(db, c, { order: link.entry.order, paise: out, date: today(), method: order.pay, note: H.t('orderPaidNote', { no: order.no }), extra: { orderPay: id } });
      fail(H.ledger.commit(db));
      added = true;
    }
  }
  try { editOrder(id, ['delivered'], o => { o.paid = true; }); }
  catch (e) { if (added) H.ledger.restore(before); throw e; }
};

/* The ledger entry made for an order, wherever that customer's record now is. */
/* The payment entry made when a cash or UPI order was marked paid (at most one per order). */
H.paymentEntry = orderId => {
  for (const customer of H.ledger.data.customers) {
    const entry = customer.entries.find(e => e.orderPay === orderId);
    if (entry) return { customer, entry };
  }
  return null;
};
H.creditEntry = orderId => {
  for (const customer of H.ledger.data.customers) {
    const entry = customer.entries.find(e => e.orderId === orderId);
    if (entry) return { customer, entry };
  }
  return null;
};

/* Delivering a credit order adds exactly one credit entry. The ledger is saved
   first; if the order cannot then be saved the ledger is put back. The order id
   on the entry stops a retry from charging twice. */
H.deliverOrder = id => {
  H.ledger.reload(); H.shopBox.reload();
  const order = H.order(id);
  if (!order) fail('eGone');
  if (order.status !== 'placed' && order.status !== 'accepted') fail('eOrderState');
  const before = H.ledger.raw;
  let posted = false;
  /* Every order, whatever the payment type, enters the ledger once, on delivery:
     one order entry for the full amount, plus (cash or UPI already marked paid) one payment entry. */
  if (!H.creditEntry(id)) {
    const db = H.ledger.copy();
    let c = db.customers.find(x => x.phone === order.customer.phone);
    if (!c) { c = { name: order.customer.name, phone: order.customer.phone, entries: [] }; db.customers.push(c); }
    const taken = db.customers.some(x => x.entries.some(e => e.order === String(order.no)));
    const key = taken ? order.no + '-' + id : String(order.no), date = today();
    H.model.addOrder(db, c, { order: key, date, paise: order.total, note: H.t('orderNote', { no: order.no }), extra: { orderId: id } });
    if (order.pay !== 'credit' && order.paid && !H.paymentEntry(id)) {
      H.model.addPayment(db, c, { order: key, paise: order.total, date, method: order.pay, note: H.t('orderPaidNote', { no: order.no }), extra: { orderPay: id } });
    } else if (order.paidNow && !H.paymentEntry(id)) { /* part payment taken when the shopkeeper created the order */
      H.model.addPayment(db, c, { order: key, paise: order.paidNow, date, method: order.paidVia, note: H.t('orderPaidNote', { no: order.no }), extra: { orderPay: id } });
    }
    fail(H.ledger.commit(db));
    posted = true;
  }
  try {
    editOrder(id, ['placed', 'accepted'], o => {
      o.status = 'delivered';
      o.deliveredOn = today();
      o.posted = true;
    });
  } catch (e) {
    if (posted) H.ledger.restore(before);
    throw e;
  }
};

/* ---------- orders created by the shopkeeper (Stage 4) ---------- */
const usedTokens = new Set();
/* input: { name, phone, mode, address, items: [{pid, qty}], pay, received, via, confirmUpi, expectedOn, note, token }.
   Prices come only from the catalogue. Nothing is saved unless every check passes, and the order and its stock change are one save. */
H.createShopOrder = input => {
  H.shopBox.reload();
  if (input.token && usedTokens.has(input.token)) fail('eDupOrder');
  const name = String(input.name || '').trim(), phone = H.normalisePhone(input.phone), address = String(input.address || '').trim();
  if (!name) fail('eName');
  if (!phone) fail('ePhone');
  if (!['delivery', 'pickup'].includes(input.mode)) fail('eMode');
  if (input.mode === 'delivery' && address.length < 8) fail('eAddress');
  if (!['cash', 'upi', 'credit'].includes(input.pay)) fail('ePay');
  const want = new Map();
  (Array.isArray(input.items) ? input.items : []).forEach(i => {
    if (!i || typeof i.pid !== 'string' || !Number.isInteger(i.qty) || i.qty < 0) fail('eCartProblem');
    if (i.qty) want.set(i.pid, (want.get(i.pid) || 0) + i.qty);
  });
  if (!want.size) fail('eCartEmpty');
  const lines = [...want].map(([pid, qty]) => {
    const p = H.product(pid);
    if (!p) fail('eCartProblem');
    if (qty > p.stock) throw new AppError('eOrdShort', { name: H.productName(p), n: p.stock });
    return { pid, qty, total: p.paise * qty };
  });
  const total = lines.reduce((t, l) => t + l.total, 0);
  /* Money received now: blank or 0 means nothing received. */
  const got = String(input.received ?? '').trim() === '' ? 0 : H.toPaise(input.received);
  if (got === null) fail('eRecvBad');
  if (got > total) fail('eRecvOver');
  let pay = input.pay, paid = false, extra = {};
  if (got > 0) {
    if (input.via !== 'cash' && input.via !== 'upi') fail('eRecvMethod');
    if (input.via === 'upi' && !input.confirmUpi) fail('eRecvConfirm');
    if (got === total) { pay = input.via; paid = true; }
    else { pay = 'credit'; extra = { paidNow: got, paidVia: input.via }; }
  }
  const day = String(input.expectedOn || '').trim(), text = String(input.note || '').trim();
  if (day && !validDate(day)) fail('eExpected');
  if (day && day < today()) fail('eExpectedEarly');
  if (text.length > 200) fail('eNoteLong');
  if (day) extra.expectedOn = day;
  if (text) extra.note = text;
  const order = addOrderTo(H.shopBox.copy(), { name, phone, address, mode: input.mode, pay, paid, lines, total, createdBy: 'shopkeeper', extra });
  if (input.token) usedTokens.add(input.token);
  return order;
};
/* Counter sale: create and deliver in one go. If delivery cannot be completed, the new order and its stock change are taken back,
   so a failed save never leaves a half-made sale. */
H.createAndDeliver = input => {
  H.shopBox.reload();
  const before = H.shopBox.raw, token = input.token;
  if (token && usedTokens.has(token)) fail('eDupOrder');
  const order = H.createShopOrder({ ...input, token: undefined });
  try { H.deliverOrder(order.id); }
  catch (e) { H.shopBox.restore(before); throw e; }
  if (token) usedTokens.add(token);
  return H.order(order.id);
};

/* ---------- returns of delivered orders (Stage 5A) ---------- */
/* How much of one product on an order has already come back, and the order's overall return state. */
H.returnedQty = (order, pid) => (order.returns || []).reduce((n, r) => n + r.items.filter(i => i.pid === pid).reduce((m, i) => m + i.qty, 0), 0);
H.returnedValue = order => (order.returns || []).reduce((n, r) => n + r.paise, 0);
H.returnState = order => {
  if (!(order.returns || []).length) return 'none';
  return order.items.every(i => H.returnedQty(order, i.pid) >= i.qty) ? 'full' : 'partial';
};
/* input: { items: [{pid, qty}], date (default today), restock (default true), note,
            refund: { paise, method: 'cash'|'upi', confirmPrevious } }.
   The value of each returned item is quantity x the price on the ORIGINAL order line.
   The ledger is saved first; if the order and its stock cannot then be saved, the ledger is put back, so nothing is half done. */
H.returnItems = (orderId, input) => {
  H.ledger.reload(); H.shopBox.reload();
  const token = input.token || newId('ret');
  if (usedTokens.has('ret:' + token)) fail('eDupReturn');
  const order = H.order(orderId);
  if (!order) fail('eGone');
  if (order.status !== 'delivered') fail('eOrderState');
  const link = H.creditEntry(orderId);
  if (!link) fail('eRetNoLink');
  const key = link.entry.order, date = input.date ? String(input.date).trim() : today();
  /* what is being returned */
  const want = new Map();
  (Array.isArray(input.items) ? input.items : []).forEach(i => {
    if (!i || typeof i.pid !== 'string' || !Number.isInteger(i.qty) || i.qty < 0) fail('eRetItem');
    if (i.qty) want.set(i.pid, (want.get(i.pid) || 0) + i.qty);
  });
  if (!want.size) fail('eRetEmpty');
  const lines = [...want].map(([pid, qty]) => {
    const line = order.items.find(x => x.pid === pid);
    if (!line) fail('eRetItem');
    const left = line.qty - H.returnedQty(order, pid);
    if (qty > left) throw new AppError('eRetQty', { name: H.productName(H.product(pid) || line), n: left });
    return { line, qty, paise: line.paise * qty };
  });
  const value = lines.reduce((t, l) => t + l.paise, 0);
  /* date: from the day it was delivered to today */
  if (!validDate(date) || date > today()) fail('eRetDate');
  /* money */
  const db = H.ledger.copy(), c = db.customers.find(x => x.phone === link.customer.phone);
  const before0 = H.model.summary(c).byId.get(key);
  if (!before0 || before0.ordered <= 0) fail('eRetNoLink');
  if (date < before0.date) fail('eRetDate');
  if (before0.ordered - before0.returned <= 0 || value > before0.ordered - before0.returned) throw new AppError('eRetLedger', { max: H.money(Math.max(0, before0.ordered - before0.returned)) });
  const tag = { retOf: orderId, retId: token };
  H.model.addReturn(db, c, { order: key, paise: value, date, note: H.t('retNote', { no: order.no }), id: 'r-' + token, extra: tag });
  const moved = Math.max(0, before0.paid - (before0.ordered - before0.returned - value));  /* paid money that becomes advance */
  let refunded = 0;
  const rf = input.refund;
  if (rf && rf.paise > 0) {
    if (!Number.isInteger(rf.paise)) fail('eRefBad');
    if (rf.method !== 'cash' && rf.method !== 'upi') fail('eRefMethod');
    const avail = H.model.summary(c).available;
    if (rf.paise > avail) throw new AppError('eRefundMax', { max: H.money(avail) });
    if (rf.paise > moved && !rf.confirmPrevious) throw new AppError('eRefConfirm', { used: H.money(rf.paise - moved), moved: H.money(moved) });
    H.model.addRefund(db, c, { paise: rf.paise, date, method: rf.method, note: H.t('retRefundNote', { no: order.no }), id: 'f-' + token, extra: tag });
    refunded = rf.paise;
  }
  /* save: ledger first, then the order and its stock */
  const before = H.ledger.raw;
  fail(H.ledger.commit(db));
  try {
    const next = H.shopBox.copy(), o = next.orders.find(x => x.id === orderId);
    if (!o) fail('eGone');
    const restock = input.restock !== false;
    const items = lines.map(l => {
      const p = next.products.find(x => x.id === l.line.pid);
      const back = restock && !!p;
      if (back) p.stock = Math.min(MAX_STOCK, p.stock + l.qty);
      return { pid: l.line.pid, name: l.line.name, unit: l.line.unit || '', qty: l.qty, paise: l.line.paise, back };
    });
    o.returns = [...(o.returns || []), { id: token, on: date, at: H.nowTime(), paise: value, restock, refunded, note: String(input.note || '').trim().slice(0, 200), items }];
    fail(H.shopBox.commit(next));
  } catch (e) {
    H.ledger.restore(before);
    throw e;
  }
  usedTokens.add('ret:' + token);
  return H.order(orderId);
};

H.delivered = () => store().orders.filter(o => o.status === 'delivered');
H.sum = list => list.reduce((s, o) => s + o.total, 0);

const acceptedOn = o => { const h = (o.history || []).find(x => x.status === 'accepted'); return h ? h.on : ''; };
H.ordersCsvRows = list => [['Order', 'Ordered on', 'Delivered on', 'Customer', 'Phone', 'Status', 'Payment method', 'Payment', 'Items', 'Total', 'Accepted on', 'Expected on', 'Created by', 'Note'],
  ...[...list].sort((a, b) => b.no - a.no).map(o => [o.no, o.date, o.deliveredOn || '', o.customer.name, o.customer.phone, o.status, o.pay,
    o.pay === 'credit' ? (o.paidNow ? (o.posted ? 'in ledger, part payment recorded' : 'not in ledger, part payment on delivery') : o.posted ? 'in ledger' : 'not in ledger') : o.posted ? (o.paid ? 'paid, in ledger' : 'in ledger, not paid') : o.paid ? 'marked paid' : 'not marked paid',
    o.items.map(i => `${i.qty} x ${i.name} (${i.unit})`).join('; '), H.plain(o.total), acceptedOn(o), o.expectedOn || '', o.createdBy || '', o.note || ''])];
H.salesCsvRows = () => {
  const rows = [['Delivered on', 'Order', 'Product', 'Unit', 'Quantity', 'Unit price', 'Line total']];
  [...H.delivered()].sort((a, b) => String(b.deliveredOn).localeCompare(String(a.deliveredOn)) || b.no - a.no)
    .forEach(o => o.items.forEach(i => rows.push([o.deliveredOn, o.no, i.name, i.unit, i.qty, H.plain(i.paise), H.plain(i.paise * i.qty)])));
  return rows;
};

H.fullBackup = () => JSON.stringify({ format: 'hisaab-backup', version: 1, ledger: H.ledger.data, store: H.shopBox.data }, null, 1);

/* ---------- demonstration data (invented people and prices) ---------- */
const P = (id, category, name, hi, te, unit, rupees, stock, low, art, color) =>
  ({ id: 'demo-' + id, category, name, names: { en: name, hi, te }, unit, paise: rupees * 100, stock, low, art, color, photo: null });
function demoProducts() {
  return [
    P('atta', 'staples', 'Whole Wheat Atta', 'गेहूं का आटा', 'గోధుమ పిండి', '5 kg', 265, 24, 6, 'sack', '#e2bd7c'),
    P('rice', 'staples', 'Sona Masoori Rice', 'सोना मसूरी चावल', 'సోనా మసూరి బియ్యం', '5 kg', 340, 18, 5, 'sack', '#d9c9a3'),
    P('dal', 'staples', 'Toor Dal', 'तूर दाल', 'కందిపప్పు', '1 kg', 160, 30, 8, 'packet', '#f0b93a'),
    P('sugar', 'staples', 'Sugar', 'चीनी', 'పంచదార', '1 kg', 48, 4, 6, 'packet', '#9cc7dd'),
    P('sunoil', 'oils', 'Sunflower Oil', 'सूरजमुखी तेल', 'పొద్దుతిరుగుడు నూనె', '1 L', 145, 20, 5, 'bottle', '#f2c230'),
    P('mustard', 'oils', 'Mustard Oil', 'सरसों का तेल', 'ఆవ నూనె', '1 L', 175, 3, 5, 'bottle', '#c98f1d'),
    P('ghee', 'oils', 'Cow Ghee', 'गाय का घी', 'ఆవు నెయ్యి', '500 ml', 330, 11, 4, 'jar', '#f6d35b'),
    P('turmeric', 'spices', 'Turmeric Powder', 'हल्दी पाउडर', 'పసుపు', '200 g', 62, 25, 6, 'jar', '#e8a513'),
    P('chilli', 'spices', 'Red Chilli Powder', 'लाल मिर्च पाउडर', 'కారం', '200 g', 78, 19, 6, 'jar', '#bf2f24'),
    P('salt', 'spices', 'Iodised Salt', 'आयोडीन नमक', 'అయోడైజ్డ్ ఉప్పు', '1 kg', 28, 40, 10, 'packet', '#6ea8d0'),
    P('milk', 'dairy', 'Toned Milk', 'टोन्ड दूध', 'టోన్డ్ పాలు', '500 ml', 29, 36, 12, 'pouch', '#d8ecf7'),
    P('curd', 'dairy', 'Fresh Curd', 'ताज़ा दही', 'తాజా పెరుగు', '400 g', 40, 14, 6, 'tub', '#eef3f6'),
    P('paneer', 'dairy', 'Paneer', 'पनीर', 'పనీర్', '200 g', 95, 0, 4, 'block', '#f4ecd0'),
    P('tomato', 'produce', 'Tomatoes', 'टमाटर', 'టమాటాలు', '1 kg', 36, 22, 8, 'tomato', '#d93a2b'),
    P('onion', 'produce', 'Onions', 'प्याज़', 'ఉల్లిపాయలు', '1 kg', 34, 45, 10, 'onion', '#a8457a'),
    P('potato', 'produce', 'Potatoes', 'आलू', 'బంగాళాదుంపలు', '1 kg', 30, 50, 10, 'potato', '#c99a58'),
    P('banana', 'produce', 'Bananas', 'केले', 'అరటిపండ్లు', '12 pcs', 60, 16, 5, 'banana', '#f7d447'),
    P('apple', 'produce', 'Apples', 'सेब', 'ఆపిల్ పండ్లు', '1 kg', 180, 5, 5, 'apple', '#c92f38'),
    P('biscuit', 'snacks', 'Butter Biscuits', 'बटर बिस्कुट', 'బటర్ బిస్కెట్లు', '250 g', 45, 32, 8, 'box', '#d98a34'),
    P('namkeen', 'snacks', 'Mixture Namkeen', 'मिक्स्चर नमकीन', 'మిక్చర్', '400 g', 110, 15, 5, 'packet', '#cf5631'),
    P('tea', 'snacks', 'Strong Leaf Tea', 'कड़क चाय पत्ती', 'టీ పొడి', '500 g', 260, 13, 4, 'box', '#8a3b2b'),
    P('detergent', 'household', 'Detergent Powder', 'डिटर्जेंट पाउडर', 'డిటర్జెంట్ పౌడర్', '1 kg', 125, 17, 5, 'packet', '#3b82b8'),
    P('bathsoap', 'household', 'Bath Soap', 'नहाने का साबुन', 'స్నానపు సబ్బు', '4 pcs', 120, 21, 6, 'soap', '#73b88f'),
    P('dishbar', 'household', 'Dishwash Bar', 'बर्तन साबुन', 'పాత్రలు తోమే సబ్బు', '3 pcs', 55, 2, 6, 'soap', '#c3cf45')
  ];
}

/* Six invented customers. Balances add up to exactly ₹11,820; Ravi owes ₹670.
   This set was built for the demo. It is not the owner's original dataset. */
H.demoLedger = () => {
  const now = today();
  let seq = 0;
  const person = (name, phone, list) => ({ name, phone, entries: list.map(([type, rupees, ago, note]) => {
    seq += 1;
    return { id: 'e' + seq, seq, type, paise: rupees * 100, date: addDays(now, -ago), note, shot: null };
  }) });
  const customers = [
    person('Ravi Kumar', '9000000101', [['credit', 850, 20, 'Rice and oil'], ['credit', 320, 12, 'Dal and sugar'], ['payment', 500, 5, 'Cash']]),
    person('Lakshmi Devi', '9000000102', [['credit', 2400, 45, 'Monthly groceries'], ['credit', 1150, 33, 'Ghee and atta'], ['payment', 1000, 30, 'UPI']]),
    person('Imran Shaikh', '9000000103', [['credit', 4200, 60, 'Function supplies'], ['payment', 1500, 40, 'Cash'], ['credit', 900, 8, 'Tea and snacks']]),
    person('Sunita Sharma', '9000000104', [['credit', 3100, 25, 'Monthly groceries'], ['payment', 1000, 3, 'UPI']]),
    person('Venkatesh Rao', '9000000105', [['credit', 2900, 50, 'Rice bags']]),
    person('Anita Joseph', '9000000106', [['credit', 540, 15, 'Milk and bread'], ['payment', 540, 1, 'Cash']])
  ];
  return { shop: 'Balaji Grocery Store (Demo)', upi: 'demo@upi', seq, customers };
};
H.demoStore = () => {
  const now = today(), products = demoProducts();
  const order = (n, ago, name, phone, pay, status, paid, lines) => {
    const items = lines.map(([id, qty]) => {
      const p = products.find(x => x.id === 'demo-' + id);
      return { pid: p.id, name: p.name, names: p.names, unit: p.unit, paise: p.paise, qty };
    });
    const date = addDays(now, -ago);
    return { id: 'demo-order-' + n, no: 1000 + n, date, deliveredOn: status === 'delivered' ? date : undefined,
      customer: { name, phone }, mode: 'pickup', address: '', pay, items, total: items.reduce((s, i) => s + i.paise * i.qty, 0), status, paid, posted: false };
  };
  const orders = [
    order(1, 5, 'Lakshmi Devi', '9000000102', 'cash', 'delivered', true, [['atta', 1], ['sunoil', 2]]),
    order(2, 2, 'Anita Joseph', '9000000106', 'upi', 'delivered', true, [['milk', 4], ['curd', 2], ['banana', 1]]),
    order(3, 0, 'Sunita Sharma', '9000000104', 'cash', 'delivered', true, [['rice', 1], ['dal', 2]]),
    order(4, 0, 'Imran Shaikh', '9000000103', 'upi', 'accepted', false, [['tea', 1], ['biscuit', 4]]),
    order(5, 0, 'Ravi Kumar', '9000000101', 'credit', 'placed', false, [['sugar', 2], ['turmeric', 1]])
  ];
  return JSON.parse(JSON.stringify({ version: 1, seq: orders.length, demo: true, settings: { phone: '9000000100' }, products, orders }));
};
})();
