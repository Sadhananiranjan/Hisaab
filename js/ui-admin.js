/* Shopkeeper dashboard: summary, orders, products and reports. */
(() => {
'use strict';
const H = window.H;
const { el, t, money } = H;
const state = { created: null, orderFilter: 'all', oq: '', stockFilter: 'all', q: '', editId: null, photo: null, pendingCsv: null };

const flash = (text, isError) => H.say('page-msg', text, isError);
function attempt(change, done) {
  try { change(); H.render(); if (done) flash(done, false); }
  catch (e) { H.ledger.reload(); H.shopBox.reload(); H.render(); flash(H.errorText(e), true); }
}
const stat = (id, label, value, sub, link) => el(link ? 'a' : 'div', { class: 'stat', href: link },
  el('span', { class: 'muted' }, label), el('strong', { id }, value), sub ? el('span', { class: 'muted' }, sub) : null);

/* "To collect" is the main figure. Advances are shown beside it, never set against someone else's dues. */
function dueCard() {
  const g = H.collectTotals(), sub = [H.owingText(g.owing)];
  const lines = g.ahead > 0 ? [el('span', { class: 'muted', id: 'stat-ahead' }, t('dashAhead', { amt: money(g.ahead) })), el('small', { class: 'muted', id: 'stat-net' }, t('dashNet', { amt: money(g.net) }))] : [];
  return el('a', { class: 'stat', href: '#/admin/payments' }, el('span', { class: 'muted' }, t('toCollect')), el('strong', { id: 'stat-due' }, money(g.collect)), el('span', { class: 'muted' }, sub[0]), ...lines);
}
/* Money in and out for a date window, from the real ledger entries only. */
function moneyWindow(from, to) {
  const out = { payment: 0, refund: 0, return: 0 };
  for (const c of H.ledger.data.customers) for (const e of c.entries) { const k = H.model.read(e).kind; if (k in out && e.date >= from && e.date <= to) out[k] += e.paise; }
  return out;
}
function moneyCard() {
  const now = H.today(), rows = [['today', 'winToday', now], ['week', 'win7', H.addDays(now, -6)], ['month', 'winMonth', now.slice(0, 7) + '-01']];
  return el('section', { class: 'card', id: 'money-card' }, el('h2', {}, t('collTitle')),
    ...rows.map(([k, label, from]) => { const m = moneyWindow(from, now);
      return el('div', { class: 'money-row', 'data-money': k }, el('p', { class: 'total-row' }, el('strong', {}, t(label)), el('strong', { 'data-money-collected': k }, money(m.payment))),
        el('p', { class: 'muted', 'data-money-out': k }, t('mOut', { r: money(m.refund), g: money(m.return) }))); }),
    el('p', { class: 'muted' }, t('mNote')));
}
function dashboard() {
  const s = H.shopBox.data, done = H.delivered(), now = H.today();
  const todays = done.filter(o => o.deliveredOn === now);
  const open = s.orders.filter(o => o.status === 'placed' || o.status === 'accepted');
  const low = s.products.filter(p => H.stockState(p) !== 'in').sort((a, b) => a.stock - b.stock);
  const units = s.products.reduce((n, p) => n + p.stock, 0);
  const value = s.products.reduce((n, p) => n + p.stock * p.paise, 0);
  const days = [...Array(7)].map((_, i) => H.addDays(now, i - 6));
  const sales = days.map(d => H.sum(done.filter(o => o.deliveredOn === d)));
  const peak = Math.max(...sales, 1);
  const offer = H.demoOffer();
  return [el('h1', {}, t('dashboard')),
    offer ? H.emptyState(t('dashboardEmpty'), offer) : null,
    el('div', { class: 'stats' },
      stat('stat-today', t('salesToday'), money(H.sum(todays)), t('nOrders', { n: todays.length }), '#/admin/reports'),
      stat('stat-sales', t('salesAll'), money(H.sum(done)), t('nOrders', { n: done.length }), '#/admin/reports'),
      stat('stat-open', t('openOrders'), String(open.length), t('allOrdersN', { n: s.orders.length }), '#/admin/orders'),
      dueCard(),
      stat('stat-products', t('inventory'), t('nProducts', { n: s.products.length }), t('stockValue', { n: units, amt: money(value) }), '#/admin/products'),
      stat('stat-low', t('lowStock'), String(low.length), t('outCount', { n: low.filter(p => p.stock === 0).length }), '#/admin/products')),
    moneyCard(),
    el('section', { class: 'card' }, el('h2', {}, t('last7')),
      sales.some(Boolean) ? el('ul', { class: 'bars' }, days.map((d, i) => el('li', {},
        el('span', {}, H.niceDate(d).replace(/,? \d{4}$/, '')), el('span', { class: 'bar' }, el('i', { style: `width:${Math.round(sales[i] / peak * 100)}%` })),
        el('span', { class: 'amt' }, money(sales[i]))))) : el('p', { class: 'muted' }, t('noSales'))),
    el('div', { class: 'split even' },
      el('section', { class: 'card' }, el('h2', {}, t('lowStock')),
        low.length ? el('ul', {}, low.slice(0, 8).map(p => el('li', { class: 'total-row' }, el('span', {}, H.productName(p) + ' (' + p.unit + ')'),
          el('span', { class: 'badge ' + H.stockState(p) }, p.stock ? t('onlyLeft', { n: p.stock }) : t('outOfStock')))))
          : el('p', { class: 'muted' }, t(s.products.length ? 'stockFine' : 'noProductsAdmin')),
        el('a', { class: 'btn ghost', href: '#/admin/products' }, t('manageStock'))),
      el('section', { class: 'card' }, el('h2', {}, t('recentOrders')),
        s.orders.length ? el('ul', {}, [...s.orders].sort((a, b) => b.no - a.no).slice(0, 5).map(o => el('li', { class: 'total-row' },
          el('span', {}, '#' + o.no + ' · ' + o.customer.name + ' · ' + money(o.total)), H.statusBadge(o)))) : el('p', { class: 'muted' }, t('noOrders')),
        el('a', { class: 'btn ghost', href: '#/admin/orders' }, t('manageOrders'))))];
}

/* ---------- orders ---------- */
const isOpen = o => o.status === 'placed' || o.status === 'accepted';
const isLate = o => isOpen(o) && !!o.expectedOn && o.expectedOn < H.today();
const adminBadge = o => el('span', { class: 'badge ' + o.status, 'data-badge': o.status }, t(o.status === 'placed' ? 'stNew' : 'st_' + o.status));
const lateBadge = o => isLate(o) ? el('span', { class: 'badge late', 'data-late': '', title: t('lateTip', { date: H.niceDate(o.expectedOn) }) }, t('lateBadge')) : null;
const returnBadge = o => { const r = H.returnState(o); return r === 'none' ? null : el('span', { class: 'badge ' + (r === 'full' ? 'returned' : 'partReturned'), 'data-return-badge': r }, t(r === 'full' ? 'rtBadgeFull' : 'rtBadgePart')); };
const badges = o => el('span', { class: 'badges' }, adminBadge(o), returnBadge(o), lateBadge(o));

function orderParts(o) {
  const open = o.status === 'placed' || o.status === 'accepted';
  const link = H.creditEntry(o.id);
  const inLedger = H.ledger.data.customers.find(c => c.phone === o.customer.phone);
  let ledgerNote = null;
  if (o.pay === 'credit') {
    if (o.status === 'delivered') {
      if (!link) ledgerNote = el('p', { class: 'note warn' }, t('creditMissing'));
      else if (link.entry.paise !== o.total || link.entry.type !== 'credit') ledgerNote = el('p', { class: 'note warn' }, t('creditEdited', { amt: money(link.entry.paise) }));
      else ledgerNote = el('p', { class: 'note' }, t('creditPosted'));
    } else if (open) {
      ledgerNote = el('p', { class: 'note' }, inLedger ? t('creditWill', { name: inLedger.name, now: money(H.balanceOf(inLedger)), after: money(H.balanceOf(inLedger) + o.total - (o.paidNow || 0)) })
        : t('creditNewCustomer', { name: o.customer.name }));
    }
  }
  if (o.pay !== 'credit') {
    if (o.status === 'delivered' && link) {
      const c = link.customer, m = H.model.summary(c).byId.get(link.entry.order);
      if (m) ledgerNote = el('p', { class: 'note', 'data-ledger-note': '' }, t('payPosted', { amt: money(m.ordered), paid: money(m.paid), out: money(Math.max(0, m.outstanding)) }));
    } else if (open) ledgerNote = el('p', { class: 'note' }, t(o.paid ? 'payWillPaid' : 'payWillUnpaid', { method: t('pay_' + o.pay) }));
  }
  if (o.paidNow && open) {
    const recv = el('p', { class: 'note', 'data-recv-note': '' }, t('odRecvNow', { amt: money(o.paidNow), method: t('pay_' + o.paidVia) }));
    ledgerNote = ledgerNote ? el('div', {}, ledgerNote, recv) : recv;
  }
  const ledgerPhone = link ? link.customer.phone : inLedger && inLedger.phone;
  const message = t('msgOrder', { name: o.customer.name, shop: H.ledger.data.shop || t('ourShop'), no: o.no, status: t('st_' + o.status), amt: money(o.total) });
  const actions =
    el('div', { class: 'actions' },
      o.status === 'placed' ? el('button', { type: 'button', 'data-accept': o.id, onclick: () => attempt(() => H.acceptOrder(o.id), t('orderUpdated')) }, t('accept')) : null,
      !open ? null : o.pay === 'credit' ? H.confirmButton(t('deliverCredit'), { 'data-deliver': o.id, class: 'primary-confirm' }, () => attempt(() => H.deliverOrder(o.id), t('orderUpdated')))
        : el('button', { type: 'button', 'data-deliver': o.id, onclick: () => attempt(() => H.deliverOrder(o.id), t('orderUpdated')) }, t('deliver')),
      o.pay !== 'credit' && o.status !== 'cancelled' && !(o.paid && H.paymentEntry(o.id)) ? el('button', { type: 'button', class: 'ghost', 'data-paid': o.id, onclick: () => attempt(() => H.setPaid(o.id, !o.paid), t('orderUpdated')) }, t(o.paid ? 'unmarkPaid' : 'markPaid')) : null,
      ledgerPhone ? el('a', { class: 'btn ghost', href: '#c/' + ledgerPhone }, t('openLedger')) : null,
      el('a', { class: 'btn wa', 'data-wa-order': o.id, href: H.waLink(o.customer.phone, message), target: '_blank', rel: 'noopener' }, t('waCustomer')),
      open ? H.confirmButton(t('cancelOrder'), { 'data-cancel': o.id }, () => attempt(() => H.cancelOrder(o.id), t('orderCancelled'))) : null);
  return { open, link, ledgerNote, actions };
}
function orderCard(o) {
  const { ledgerNote, actions } = orderParts(o);
  return el('li', { class: 'card', 'data-order': o.id, 'data-status': o.status },
    el('p', { class: 'total-row' }, el('strong', {}, t('orderNo', { no: o.no })), badges(o)),
    el('p', {}, el('strong', {}, o.customer.name), ' · ' + o.customer.phone),
    el('p', { class: 'muted' }, H.niceDate(o.date) + ' · ' + t(o.mode) + ' · ' + t('pay_' + o.pay) + (o.pay === 'credit' ? '' : ' · ' + t(o.paid ? 'markedPaid' : 'notPaid'))),
    o.address ? el('p', { class: 'muted' }, o.address) : null,
    o.history ? el('p', { class: 'muted', 'data-history': '' }, o.history.map(h => t('st_' + h.status) + ' ' + (h.on ? H.niceDate(h.on) + (h.at ? ' ' + h.at : '') : '—')).join(' → ')) : null,
    o.expectedOn ? el('p', { class: 'muted', 'data-expected': '' }, t('expectedOn', { date: H.niceDate(o.expectedOn) })) : null,
    o.note ? el('p', { class: 'muted', 'data-note': '' }, t('noteLine', { note: o.note })) : null,
    H.orderItems(o),
    el('p', { class: 'total-row' }, el('span', {}, t('orderTotal')), el('strong', {}, money(o.total))),
    ledgerNote,
    actions,
    el('div', { class: 'actions' }, el('a', { class: 'btn ghost', 'data-details': o.id, href: '#/admin/orders/' + o.id }, t('orderDetails'))));
}
const orderMatches = (o, q) => {
  const text = q.trim().toLowerCase().replace(/^#/, '');
  if (!text) return true;
  const digits = text.replace(/\D/g, '');
  return String(o.no) === text || String(o.no).startsWith(text) || o.customer.name.toLowerCase().includes(text) || (digits.length >= 3 && o.customer.phone.includes(digits));
};
function fillOrderList() {
  const all = [...H.shopBox.data.orders].sort((a, b) => b.no - a.no);
  const list = all.filter(o => (state.orderFilter === 'all' || o.status === state.orderFilter) && orderMatches(o, state.oq));
  H.$('orders-list').replaceChildren(...list.map(orderCard));
  H.$('orders-empty').textContent = list.length ? '' : t(all.length ? 'noOrdersFilter' : 'noOrders');
}
function orderList() {
  const all = [...H.shopBox.data.orders];
  const search = el('input', { id: 'order-search', type: 'search', autocomplete: 'off', 'aria-label': t('searchOrders'), placeholder: t('searchOrders') });
  search.value = state.oq;
  search.addEventListener('input', () => { state.oq = search.value; fillOrderList(); });
  return { nodes: [el('h1', {}, t('orders')), el('a', { class: 'btn', id: 'new-order', href: '#/admin/orders/new' }, '+ ' + t('newOrder')), search,
    el('div', { class: 'chips', role: 'group', 'aria-label': t('filter') }, ['all', 'placed', 'accepted', 'delivered', 'cancelled'].map(f =>
      el('button', { type: 'button', class: 'chip', 'data-filter': f, 'aria-pressed': String(state.orderFilter === f), onclick: () => { state.orderFilter = f; H.render(); } },
        t(f === 'all' ? 'filterAll' : f === 'placed' ? 'stNew' : 'st_' + f) + ' (' + all.filter(o => f === 'all' || o.status === f).length + ')'))),
    el('ul', { class: 'order-grid', id: 'orders-list' }), el('p', { class: 'muted', id: 'orders-empty' })], after: fillOrderList };
}

/* One order in full: what was bought, who by, how it is paid, where it is in the ledger, and its status history. */
function timeline(o) {
  let steps = o.history;
  if (!steps) { // order saved before status history existed
    steps = [{ status: 'placed', on: o.date, at: '' }];
    if (o.status === 'accepted') steps.push({ status: 'accepted', on: '', at: '' });
    if (o.status === 'delivered') steps.push({ status: 'delivered', on: o.deliveredOn || '', at: '' });
    if (o.status === 'cancelled') steps.push({ status: 'cancelled', on: '', at: '' });
  }
  return el('ol', { class: 'timeline', 'data-timeline': '' }, steps.map(h => el('li', { 'data-step': h.status },
    el('strong', {}, t('st_' + h.status)),
    el('span', { class: 'muted' }, h.on ? H.niceDate(h.on) + (h.at ? ' · ' + h.at : '') : t('odNoDate')))));
}
function ledgerBlock(o, link) {
  if (link) {
    const m = H.model.summary(link.customer).byId.get(link.entry.order);
    const line = (key, value, attr) => el('div', {}, el('span', { class: 'muted' }, t(key)), el('strong', { [attr]: '' }, money(value)));
    return el('div', { 'data-ledger-block': '' },
      el('p', { class: 'total-row' }, el('span', { class: 'muted' }, t('odLedgerId')), el('strong', { 'data-ledger-id': '' }, link.entry.order)),
      m ? el('p', { class: 'total-row' }, el('span', { class: 'muted' }, t('odLedgerPaymentOf')), el('span', { class: 'badge st-' + m.status, 'data-ledger-status': m.status }, t('st_' + m.status))) : null,
      m ? el('div', { class: 'figs' }, line('ordered', m.ordered, 'data-l-ordered'), line('paid', m.paid, 'data-l-paid'), line('outstanding', Math.max(0, m.outstanding), 'data-l-outstanding')) : null);
  }
  return el('p', { class: 'note', 'data-ledger-block': '' }, t(o.status === 'cancelled' ? 'odLedgerCancelled' : o.pay === 'credit' && isOpen(o) ? (o.paidNow ? 'odLedgerWillPart' : 'odLedgerWillCredit') : 'odLedgerNone'));
}

/* ---------- returning items of a delivered order (Stage 5B) ---------- */
let retDraft = null;
const freshRet = id => ({ id, qty: {}, restock: true, refund: false, method: 'cash', amt: '', amtEdited: false, confirmPrev: false, date: '', note: '',
  token: 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8) });
/* What would happen, worked out by the real ledger functions on a throw-away copy, so the preview cannot disagree with the result. */
function retPreview(o, link, d) {
  const key = link.entry.order, M = H.model;
  const value = o.items.reduce((n, i) => n + (d.qty[i.pid] || 0) * i.paise, 0);
  const db = H.ledger.copy(), c = db.customers.find(x => x.phone === link.customer.phone);
  const before = M.summary(c), lo = before.byId.get(key);
  const res = { value, moved: 0, outAfter: Math.max(0, lo.outstanding), advAfter: before.available, maxRefund: before.available, problem: '' };
  if (!value) return res;
  try {
    M.addReturn(db, c, { order: key, paise: value, date: d.date || H.today(), note: '' });
    const after = M.summary(c);
    res.moved = after.available - before.available; res.outAfter = Math.max(0, after.byId.get(key).outstanding); res.advAfter = after.available; res.maxRefund = after.available;
  } catch (e) { res.problem = H.errorText(e); }
  return res;
}
function returnsHistory(o) {
  if (!(o.returns || []).length) return null;
  return el('section', { class: 'card', 'data-returns': '' }, el('h2', {}, t('rtHistory')),
    el('ul', { class: 'plain' }, [...o.returns].reverse().map(r => el('li', { 'data-return': r.id },
      el('p', { class: 'total-row' }, el('strong', {}, H.niceDate(r.on) + (r.at ? ' · ' + r.at : '')), el('strong', {}, money(r.paise))),
      el('ul', {}, r.items.map(i => el('li', { class: 'muted' }, t('rtLine', { qty: i.qty, name: H.productName(i), price: money(i.paise) }) + ' · ' + t(i.back ? 'rtItemBack' : 'rtItemNotBack')))),
      r.refunded ? el('p', { class: 'muted', 'data-return-refund': '' }, t('rtRefundedLine', { amt: money(r.refunded) })) : null,
      r.note ? el('p', { class: 'muted' }, r.note) : null))));
}
function returnCard(o, link) {
  const lo = link && H.model.summary(link.customer).byId.get(link.entry.order);
  const card = (...kids) => el('section', { class: 'card', id: 'return-card', 'data-return-card': '' }, el('h2', {}, t('rtTitle')), ...kids);
  if (!lo || lo.ordered <= 0) return { node: card(el('p', { class: 'note', 'data-ret-nolink': '' }, t('eRetNoLink'))) };
  if (H.returnState(o) === 'full' || lo.ordered - lo.returned <= 0) return { node: card(el('p', { class: 'note', 'data-ret-all': '' }, t('rtAllBack'))) };
  if (!retDraft || retDraft.id !== o.id) retDraft = freshRet(o.id);
  const d = retDraft;
  const lines = o.items.map(i => ({ i, left: i.qty - H.returnedQty(o, i.pid), back: H.returnedQty(o, i.pid) }));
  const rows = el('ul', { class: 'plain', id: 'rt-lines' });
  const dateIn = el('input', { id: 'rt-date', type: 'date', min: lo.date, max: H.today() }); dateIn.value = d.date || H.today();
  const restock = el('input', { id: 'rt-restock', type: 'checkbox' }); restock.checked = d.restock;
  const refund = el('input', { id: 'rt-refund', type: 'checkbox' }); refund.checked = d.refund;
  const method = el('select', { id: 'rt-method' }, ['cash', 'upi'].map(v => el('option', { value: v }, t('pay_' + v)))); method.value = d.method;
  const amt = el('input', { id: 'rt-refund-amt', inputmode: 'decimal', autocomplete: 'off' }); amt.value = d.amt;
  const confirm = el('input', { id: 'rt-confirm-prev', type: 'checkbox' }); confirm.checked = d.confirmPrev;
  const note = el('input', { id: 'rt-note', maxlength: 200, autocomplete: 'off' }); note.value = d.note;
  const refundBox = el('div', { id: 'rt-refund-box' }), usesPrev = el('div', { id: 'rt-uses-prev' }), preview = el('div', { class: 'card', id: 'rt-preview', 'aria-live': 'polite' });
  const msg = el('p', { class: 'msg', id: 'rt-msg', role: 'alert' });
  restock.addEventListener('change', () => { d.restock = restock.checked; refresh(); });
  refund.addEventListener('change', () => { d.refund = refund.checked; if (!d.refund) { d.amtEdited = false; d.confirmPrev = false; } refresh(); });
  method.addEventListener('change', () => { d.method = method.value; refresh(); });
  amt.addEventListener('input', () => { d.amt = amt.value; d.amtEdited = true; d.confirmPrev = false; refresh(); });
  confirm.addEventListener('change', () => { d.confirmPrev = confirm.checked; refresh(); });
  dateIn.addEventListener('input', () => { d.date = dateIn.value; refresh(); });
  note.addEventListener('input', () => { d.note = note.value; });
  const submit = H.confirmButton(t('rtSubmit'), { id: 'rt-submit', class: 'btn' }, () => {
    try {
      const p = retPreview(o, link, d), got = d.refund ? (d.amt.trim() === '' ? 0 : H.toPaise(d.amt)) : 0;
      if (got === null) throw new H.AppError('eRefBad');
      H.returnItems(o.id, { items: o.items.map(i => ({ pid: i.pid, qty: d.qty[i.pid] || 0 })), date: d.date || H.today(), restock: d.restock, note: d.note, token: d.token,
        refund: got > 0 ? { paise: got, method: d.method, confirmPrevious: d.confirmPrev } : undefined });
      retDraft = null; H.render({ fresh: true }); flash(t('rtDone'), false);
    } catch (e) { H.shopBox.reload(); H.ledger.reload(); refresh(); H.say('rt-msg', H.errorText(e), true); }
  });
  function refresh() {
    rows.replaceChildren(...lines.map(({ i, left, back }) => {
      const n = d.qty[i.pid] || 0, set = v => { const q = Math.max(0, Math.min(v, left)); if (q) d.qty[i.pid] = q; else delete d.qty[i.pid]; d.confirmPrev = false; refresh(); };
      return el('li', { class: 'card inventory', 'data-rt-line': i.pid },
        el('div', { class: 'who' }, el('strong', {}, H.productName(i)),
          el('span', { class: 'muted block' }, i.unit + ' · ' + money(i.paise) + ' ' + t('rtEach')),
          el('span', { class: 'muted block', 'data-rt-counts': '' }, t('rtCounts', { sold: i.qty, back, left }))),
        left > 0 ? el('div', { class: 'stepper', role: 'group', 'aria-label': H.productName(i) },
          el('button', { type: 'button', 'data-rt-dec': i.pid, 'aria-label': t('less'), disabled: n === 0, onclick: () => set(n - 1) }, '−'),
          el('span', { class: 'qty', 'data-rt-qty': i.pid }, String(n)),
          el('button', { type: 'button', 'data-rt-inc': i.pid, 'aria-label': t('more'), disabled: n >= left, onclick: () => set(n + 1) }, '+')) : el('span', { class: 'muted' }, ''));
    }));
    const p = retPreview(o, link, d);
    const canRefund = p.value > 0 && p.maxRefund > 0;
    if (!canRefund && d.refund) { d.refund = false; refund.checked = false; }
    refund.disabled = !canRefund;
    if (d.refund && !d.amtEdited) { d.amt = p.moved ? String(p.moved / 100) : ''; amt.value = d.amt; }
    refundBox.hidden = !d.refund;
    const got = d.refund ? (d.amt.trim() === '' ? 0 : H.toPaise(d.amt)) : 0, used = got > p.moved ? got - p.moved : 0;
    confirm.checked = d.confirmPrev;
    usesPrev.replaceChildren(...(d.refund && used > 0 ? [el('p', { class: 'note', 'data-rt-uses-prev': '' }, t('rtUsesPrev', { used: money(used), moved: money(p.moved) })),
      el('label', { class: 'check' }, confirm, el('span', {}, t('rtConfirmPrev')))] : []));
    const items = lines.reduce((n, l) => n + (d.qty[l.i.pid] || 0), 0);
    const bad = got === null ? t('eRefBad') : got > p.maxRefund ? t('rtRefundTooBig', { max: money(p.maxRefund) }) : '';
    const row = (k, v, a) => el('p', { class: 'total-row' }, el('span', {}, k), el('strong', { [a]: '' }, v));
    preview.replaceChildren(el('h3', {}, t('rtPreview')),
      row(t('rtValue'), money(p.value), 'data-rt-value'),
      row(t('rtStock'), items === 0 ? '—' : d.restock ? t('rtStockBack', { n: items }) : t('rtStockNo'), 'data-rt-stock'),
      row(t('rtAdvanceNew'), money(p.moved), 'data-rt-moved'),
      row(t('rtRefundLine'), money(got || 0), 'data-rt-refund-line'),
      row(t('rtAdvanceAfter'), money(p.advAfter - (got || 0)), 'data-rt-adv-after'),
      row(t('rtStillOwed'), money(p.outAfter), 'data-rt-owed'),
      ...(p.problem ? [el('p', { class: 'msg bad', 'data-rt-problem': '' }, p.problem)] : []), ...(bad ? [el('p', { class: 'msg bad', 'data-rt-bad': '' }, bad)] : []),
      ...(items === 0 ? [el('p', { class: 'muted' }, t('rtNothing'))] : []));
    submit.disabled = items === 0 || !!p.problem || !!bad || (used > 0 && !d.confirmPrev);
  }
  const node = card(rows, el('div', {}, el('label', { for: 'rt-date' }, t('rtDate')), dateIn),
    el('label', { class: 'check' }, restock, el('span', {}, t('rtRestock'))), el('p', { class: 'muted' }, t('rtRestockHelp')),
    el('label', { class: 'check' }, refund, el('span', {}, t('rtRefund'))),
    refundBox, usesPrev, el('div', {}, el('label', { for: 'rt-note' }, t('rtNote')), note), preview, msg, el('div', { class: 'actions' }, submit));
  refundBox.append(el('div', {}, el('label', { for: 'rt-method' }, t('rtMethod')), method), el('div', {}, el('label', { for: 'rt-refund-amt' }, t('rtRefundAmt')), amt));
  return { node, refresh };
}
function orderDetail(id) {
  const o = H.order(id);
  const back = el('a', { class: 'btn ghost', id: 'back-orders', href: '#/admin/orders' }, t('backOrders'));
  if (!o) return [back, H.emptyState(t('odNotFound'))];
  const { link, ledgerNote, actions } = orderParts(o);
  const open = isOpen(o);
  const row = (k, v) => el('p', { class: 'total-row' }, el('span', { class: 'muted' }, k), el('strong', {}, v));
  const expected = el('input', { id: 'od-expected', type: 'date', value: o.expectedOn || '', min: o.date });
  const note = el('textarea', { id: 'od-note', maxlength: 200, rows: 3 });
  note.value = o.note || '';
  const form = open ? el('form', { id: 'od-form', novalidate: true },
    el('div', { class: 'fields' },
      el('div', {}, el('label', { for: 'od-expected' }, t('odExpectedLbl')), expected),
      el('div', {}, el('label', { for: 'od-note' }, t('odNoteLbl')), note)),
    el('button', { type: 'submit', id: 'od-save' }, t('odSave')),
    el('p', { class: 'msg', id: 'od-msg', role: 'alert' })) : null;
  if (form) form.addEventListener('submit', ev => {
    ev.preventDefault();
    try { H.setOrderDetails(o.id, { expectedOn: expected.value, note: note.value }); H.render({ fresh: true }); flash(t('odSaved'), false); }
    catch (e) { H.shopBox.reload(); H.say('od-msg', H.errorText(e), true); }
  });
  const readOnly = !open && (o.expectedOn || o.note) ? el('div', {}, o.expectedOn ? el('p', { class: 'muted', 'data-expected': '' }, t('expectedOn', { date: H.niceDate(o.expectedOn) })) : null, o.note ? el('p', { class: 'muted', 'data-note': '' }, t('noteLine', { note: o.note })) : null) : null;
  const rc = o.status === 'delivered' ? returnCard(o, link) : null;
  const made = state.created && state.created.id === o.id ? state.created : null;
  state.created = null;
  const nodes = [back, made ? el('p', { class: 'msg ok', role: 'status', 'data-created': '' }, t(made.delivered ? 'coDelivered' : 'coCreated', { no: o.no })) : null,
    el('h1', {}, t('orderNo', { no: o.no }), ' ', badges(o), o.createdBy === 'shopkeeper' ? el('small', { class: 'muted block', 'data-created-by': '' }, t('createdBy_shopkeeper')) : null),
    el('div', { class: 'split even', 'data-order-detail': o.id, 'data-status': o.status },
      el('section', { class: 'card' }, el('h2', {}, t('odItems')), H.orderItems(o),
        el('p', { class: 'total-row' }, el('span', {}, t('orderTotal')), el('strong', {}, money(o.total)))),
      el('section', { class: 'card' }, el('h2', {}, t('odCustomer')),
        el('p', {}, el('strong', { 'data-od-name': '' }, o.customer.name)), row(t('odCustomerPhone'), o.customer.phone),
        el('p', { class: 'muted' }, H.niceDate(o.date) + ' · ' + t(o.mode)), o.address ? el('p', { class: 'muted' }, o.address) : null)),
    el('div', { class: 'split even' },
      el('section', { class: 'card' }, el('h2', {}, t('odPayment')),
        row(t('pay_' + o.pay), o.pay === 'credit' ? '' : t(o.paid ? 'markedPaid' : 'notPaid')),
        ledgerBlock(o, link), ledgerNote),
      el('section', { class: 'card' }, el('h2', {}, t('odTimeline')), timeline(o))),
    el('section', { class: 'card' }, el('h2', {}, t('odEdit')), open ? form : el('p', { class: 'note' }, t('odClosedEdit')), readOnly),
    el('section', { class: 'card' }, el('h2', {}, t('odNextActions')), actions,
      o.status === 'delivered' ? el('p', { class: 'note', 'data-no-cancel': '' }, t('odNoCancel')) : null,
      o.status === 'cancelled' ? el('p', { class: 'note', 'data-closed': '' }, t('odDone')) : null),
    rc ? rc.node : null, returnsHistory(o)];
  return { nodes, after: rc && rc.refresh };
}

/* ---------- create an order (shopkeeper) ---------- */
let draft = null;
const freshDraft = () => ({ name: '', phone: '', cq: '', pq: '', qty: {}, mode: 'pickup', address: '', pay: 'cash', received: '', via: 'cash', confirmUpi: false, expectedOn: '', note: '',
  token: 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8) });
const draftLines = () => Object.entries(draft.qty).map(([pid, qty]) => ({ pid, qty, p: H.product(pid) })).filter(l => l.p && l.qty > 0);
const draftTotal = () => draftLines().reduce((s, l) => s + l.p.paise * l.qty, 0);
function createOrderScreen() {
  if (!draft) draft = freshDraft();
  const back = el('a', { class: 'btn ghost', id: 'back-orders', href: '#/admin/orders' }, t('coBack'));
  const field = (id, label, node) => el('div', {}, el('label', { for: id }, label), node);
  const bind = (id, key, attrs = {}, tag = 'input') => {
    const node = el(tag, { id, autocomplete: 'off', ...attrs }); node.value = draft[key];
    node.addEventListener('input', () => { draft[key] = node.type === 'checkbox' ? node.checked : node.value; refresh(); });
    return node;
  };
  /* customer */
  const cSearch = bind('nc-search', 'cq', { type: 'search', placeholder: t('coFind'), 'aria-label': t('coFind') });
  const cList = el('ul', { class: 'pick-list', id: 'nc-results' }), cNote = el('p', { class: 'note', id: 'nc-note' });
  const nameIn = bind('nc-name', 'name', { maxlength: 80 }), phoneIn = bind('nc-phone', 'phone', { inputmode: 'numeric', maxlength: 14 });
  /* products */
  const pSearch = bind('np-search', 'pq', { type: 'search', placeholder: t('coFindProduct'), 'aria-label': t('coFindProduct') });
  const pList = el('ul', { class: 'order-grid', id: 'np-list' }), pEmpty = el('p', { class: 'muted', id: 'np-empty' });
  /* handover and payment */
  const modeIn = bind('nc-mode', 'mode', {}, 'select'); modeIn.append(el('option', { value: 'pickup' }, t('pickup')), el('option', { value: 'delivery' }, t('delivery'))); modeIn.value = draft.mode;
  const addrIn = bind('nc-address', 'address', { rows: 2, maxlength: 200 }, 'textarea'), addrBox = field('nc-address', t('address'), addrIn);
  const expIn = bind('nc-expected', 'expectedOn', { type: 'date', min: H.today() }), noteIn = bind('nc-note-text', 'note', { rows: 2, maxlength: 200 }, 'textarea');
  const payIn = bind('nc-pay', 'pay', {}, 'select'); payIn.append(...['cash', 'upi', 'credit'].map(v => el('option', { value: v }, t('pay_' + v)))); payIn.value = draft.pay;
  const recvIn = bind('nc-received', 'received', { inputmode: 'decimal', placeholder: '0' });
  const viaIn = bind('nc-via', 'via', {}, 'select'); viaIn.append(...['cash', 'upi'].map(v => el('option', { value: v }, t('pay_' + v)))); viaIn.value = draft.via;
  const confirmIn = bind('nc-confirm-upi', 'confirmUpi', { type: 'checkbox' }); confirmIn.checked = draft.confirmUpi;
  const confirmLabel = el('label', { class: 'check', id: 'nc-confirm-label' }, confirmIn, el('span', {}));
  const viaBox = field('nc-via', t('coVia'), viaIn), summary = el('div', { class: 'card', id: 'nc-summary', 'aria-live': 'polite' });
  const msg = el('p', { class: 'msg', id: 'co-msg', role: 'alert' });
  const make = (deliverNow) => () => {
    if (!draft) return;            /* already created: a second click must do nothing */
    try {
      const input = { ...draft, items: draftLines().map(l => ({ pid: l.pid, qty: l.qty })) };
      const order = deliverNow ? H.createAndDeliver(input) : H.createShopOrder(input);
      state.created = { id: order.id, delivered: !!deliverNow };
      draft = null; H.ledger.reload(); location.hash = '#/admin/orders/' + order.id;
    } catch (e) { H.shopBox.reload(); H.ledger.reload(); refresh(); H.say('co-msg', H.errorText(e), true); }
  };
  const createBtn = el('button', { type: 'button', id: 'create-order', onclick: make(false) }, t('coCreate'));
  const deliverBtn = H.confirmButton(t('coCreateDeliver'), { id: 'create-deliver', class: 'ghost' }, make(true));
  function refresh() {
    const phone = H.normalisePhone(draft.phone), known = phone && H.ledger.data.customers.find(c => c.phone === phone);
    cNote.textContent = !phone ? '' : known ? t('coExisting', { name: known.name }) : t('coNewCust');
    const q = draft.cq.trim().toLowerCase(), digits = q.replace(/\D/g, '');
    const found = q ? H.ledger.data.customers.filter(c => c.name.toLowerCase().includes(q) || (digits.length >= 3 && c.phone.includes(digits))).slice(0, 5) : [];
    cList.replaceChildren(...found.map(c => el('li', {}, el('button', { type: 'button', class: 'ghost', 'data-pick-customer': c.phone, onclick: () => {
      draft.name = c.name; draft.phone = c.phone; draft.cq = ''; cSearch.value = ''; nameIn.value = c.name; phoneIn.value = c.phone; refresh(); } }, c.name + ' · ' + c.phone))));
    const pq = draft.pq.trim().toLowerCase();
    const prods = H.shopBox.data.products.filter(p => !pq || [p.name, ...Object.values(p.names || {})].some(n => n.toLowerCase().includes(pq)));
    pList.replaceChildren(...prods.map(p => {
      const n = draft.qty[p.id] || 0, set = v => { const q2 = Math.max(0, Math.min(v, p.stock)); if (q2) draft.qty[p.id] = q2; else delete draft.qty[p.id]; refresh(); };
      return el('li', { class: 'card inventory', 'data-np': p.id },
        el('div', { class: 'who' }, el('strong', {}, H.productName(p)), el('span', { class: 'muted block' }, p.unit + ' · ' + money(p.paise)),
          el('span', { class: 'badge ' + H.stockState(p) }, p.stock === 0 ? t('outOfStock') : t('stock') + ': ' + p.stock)),
        el('div', { class: 'stepper', role: 'group', 'aria-label': H.productName(p) },
          el('button', { type: 'button', 'data-np-dec': p.id, 'aria-label': t('less'), disabled: n === 0, onclick: () => set(n - 1) }, '−'),
          el('span', { class: 'qty', 'data-np-qty': p.id }, String(n)),
          el('button', { type: 'button', 'data-np-inc': p.id, 'aria-label': t('more'), disabled: n >= p.stock, onclick: () => set(n + 1) }, '+')));
    }));
    pEmpty.textContent = prods.length ? '' : t('noProductMatch');
    addrBox.hidden = draft.mode !== 'delivery';
    const total = draftTotal(), got = draft.received.trim() === '' ? 0 : H.toPaise(draft.received), shown = got === null ? 0 : Math.min(got, total);
    viaBox.hidden = !(got > 0); confirmLabel.hidden = !(got > 0 && draft.via === 'upi');
    confirmLabel.lastChild.textContent = t('coConfirmUpi', { amt: money(shown) });
    summary.replaceChildren(el('p', { class: 'total-row' }, el('span', {}, t('coTotal')), el('strong', { 'data-co-total': '' }, money(total))),
      el('p', { class: 'total-row' }, el('span', {}, t('coReceivedLine')), el('strong', { 'data-co-received': '' }, money(shown))),
      el('p', { class: 'total-row' }, el('span', {}, t('outstanding')), el('strong', { 'data-co-outstanding': '' }, money(total - shown))),
      ...(draftLines().length ? [] : [el('p', { class: 'muted' }, t('coNoItems'))]));
  }
  const nodes = [back, el('h1', {}, t('newOrder')),
    el('section', { class: 'card' }, el('h2', {}, t('coCustomer')), cSearch, cList, field('nc-name', t('coName'), nameIn), field('nc-phone', t('coPhone'), phoneIn), cNote),
    el('section', { class: 'card' }, el('h2', {}, t('coProducts')), el('p', { class: 'muted' }, t('coPickHint')), pSearch, pList, pEmpty),
    el('section', { class: 'card' }, el('h2', {}, t('coMode')), field('nc-mode', t('coMode'), modeIn), addrBox,
      field('nc-expected', t('odExpectedLbl'), expIn), field('nc-note-text', t('odNoteLbl'), noteIn)),
    el('section', { class: 'card' }, el('h2', {}, t('coPayment')), field('nc-pay', t('coPayment'), payIn), field('nc-received', t('coReceived'), recvIn), viaBox, confirmLabel),
    summary, msg, el('div', { class: 'actions' }, createBtn, deliverBtn)];
  return { nodes, after: refresh };
}
function orders(arg) { return arg === 'new' ? createOrderScreen() : arg ? orderDetail(arg) : orderList(); }

/* ---------- products ---------- */
function fillProductList() {
  const q = state.q.trim().toLowerCase();
  const all = H.shopBox.data.products;
  const list = all.filter(p => (state.stockFilter === 'all' || H.stockState(p) === state.stockFilter) &&
    (!q || [p.name, ...Object.values(p.names || {})].some(n => n.toLowerCase().includes(q))));
  H.$('admin-products').replaceChildren(...list.map(p => {
    const s = H.stockState(p);
    return el('li', { class: 'card inventory', 'data-product': p.id },
      el('img', { src: H.productImage(p), alt: '', width: 72, height: 72 }),
      el('div', { class: 'who' }, el('strong', {}, H.productName(p)),
        el('span', { class: 'muted block' }, t('cat_' + p.category) + ' · ' + p.unit + ' · ' + money(p.paise)),
        el('span', { class: 'badge ' + s }, t(s === 'out' ? 'outOfStock' : s === 'low' ? 'lowStock' : 'inStock'))),
      el('div', { class: 'stepper', role: 'group', 'aria-label': t('stock') + ': ' + H.productName(p) },
        el('button', { type: 'button', 'data-stock-dec': p.id, 'data-focus': 'sd-' + p.id, 'aria-label': t('less'), disabled: p.stock === 0, onclick: () => attempt(() => H.changeStock(p.id, -1)) }, '−'),
        el('span', { class: 'qty', 'data-stock': p.id }, String(p.stock)),
        el('button', { type: 'button', 'data-stock-inc': p.id, 'data-focus': 'si-' + p.id, 'aria-label': t('more'), onclick: () => attempt(() => H.changeStock(p.id, 1)) }, '+')),
      el('div', { class: 'actions' },
        el('button', { type: 'button', class: 'ghost', 'data-edit-product': p.id, onclick: () => { state.editId = p.id; state.photo = p.photo; H.render({ fresh: true }); H.$('product-form').scrollIntoView(); } }, t('edit')),
        H.confirmButton(t('del'), { 'data-delete-product': p.id }, () => attempt(() => { H.deleteProduct(p.id); if (state.editId === p.id) { state.editId = null; state.photo = null; } }, t('deleted')))));
  }));
  H.$('admin-products-empty').textContent = list.length ? '' : t(all.length ? 'noProductMatch' : 'noProductsAdmin');
}

function productForm() {
  const p = state.editId ? H.product(state.editId) : null;
  if (state.editId && !p) { state.editId = null; state.photo = null; }
  const input = (id, label, value, attrs = {}) => {
    const node = el('input', { id, autocomplete: 'off', value, ...attrs });
    return el('div', {}, el('label', { for: id }, label), node);
  };
  const select = (id, label, options, value) => {
    const node = el('select', { id }, options.map(([v, text]) => el('option', { value: v }, text)));
    node.value = value;
    return el('div', {}, el('label', { for: id }, label), node);
  };
  const preview = el('img', { id: 'pf-preview', alt: t('picturePreview'), width: 96, height: 96 });
  const form = el('form', { id: 'product-form', class: 'card', novalidate: true },
    el('h2', {}, t(p ? 'editProduct' : 'addProduct')),
    el('div', { class: 'fields' },
      input('pf-name', t('productName'), p ? p.name : '', { maxlength: 80 }),
      select('pf-category', t('category'), H.CATEGORIES.map(c => [c.id, t('cat_' + c.id)]), p ? p.category : 'staples'),
      input('pf-unit', t('unit'), p ? p.unit : '', { maxlength: 30, placeholder: '1 kg' }),
      input('pf-price', t('price'), p ? String(p.paise / 100) : '', { inputmode: 'decimal' }),
      input('pf-stock', t('stock'), p ? String(p.stock) : '', { inputmode: 'numeric' }),
      input('pf-low', t('lowAt'), p ? String(p.low) : '5', { inputmode: 'numeric' }),
      select('pf-art', t('illustration'), H.ART_KINDS.map(k => [k, t('art_' + k)]), p ? p.art : 'packet'),
      el('div', {}, el('label', { for: 'pf-photo' }, t('photo')), el('input', { id: 'pf-photo', type: 'file', accept: 'image/*' }))),
    el('div', { class: 'preview' }, preview,
      el('button', { type: 'button', class: 'ghost', id: 'pf-remove-photo', onclick: () => { state.photo = null; H.$('pf-photo').value = ''; showPreview(); } }, t('removePhoto'))),
    el('button', { type: 'submit', id: 'pf-save' }, t(p ? 'saveChanges' : 'addProduct')),
    p ? el('div', { class: 'actions' }, el('button', { type: 'button', class: 'ghost', id: 'pf-cancel', onclick: () => { state.editId = null; state.photo = null; H.render({ fresh: true }); } }, t('cancel'))) : null,
    el('p', { class: 'msg', id: 'pf-msg', role: 'alert' }));
  const colour = () => (p && p.art === H.$('pf-art').value ? p.color : H.CATEGORIES.find(c => c.id === H.$('pf-category').value).color);
  const showPreview = () => {
    preview.src = state.photo || H.art(H.$('pf-art').value, colour());
    H.$('pf-remove-photo').hidden = !state.photo;
  };
  let reading = false;
  form.addEventListener('change', async ev => {
    if (ev.target.id === 'pf-photo' && ev.target.files[0]) {
      reading = true;
      try { state.photo = await H.shrink(ev.target.files[0], 400); H.say('pf-msg', '', false); }
      catch (e) { ev.target.value = ''; H.say('pf-msg', t('eImage'), true); }
      reading = false;
    }
    if (H.$('pf-art')) showPreview();
  });
  form.addEventListener('submit', ev => {
    ev.preventDefault();
    if (reading) return H.say('pf-msg', t('photoBusy'), true);
    const v = id => H.$(id).value;
    const editing = state.editId;
    try {
      H.saveProduct(editing, { name: v('pf-name'), category: v('pf-category'), unit: v('pf-unit'), price: v('pf-price'), stock: v('pf-stock'), low: v('pf-low'),
        art: v('pf-art'), color: colour(), photo: state.photo });
      state.editId = null; state.photo = null;
      H.render({ fresh: true });
      flash(t(editing ? 'productSaved' : 'productAdded'), false);
      H.$('page-msg').scrollIntoView({ block: 'center' });
    } catch (e) { H.say('pf-msg', H.errorText(e), true); }
  });
  return { form, showPreview };
}

function csvImportCard() {
  const box = el('textarea', { id: 'products-csv', 'aria-label': t('importProducts'), spellcheck: 'false' });
  const button = el('button', { type: 'button', id: 'products-csv-go' }, t('importGo'));
  const reset = () => { state.pendingCsv = null; button.textContent = t('importGo'); };
  box.addEventListener('input', () => { reset(); H.$('products-csv-msg').textContent = ''; });
  const file = el('input', { id: 'products-csv-file', type: 'file', accept: '.csv,text/csv' });
  file.addEventListener('change', async () => {
    if (!file.files[0]) return;
    reset();
    if (!/\.(csv|txt)$/i.test(file.files[0].name)) { file.value = ''; return H.say('products-csv-msg', t('iFileCsv'), true); }
    try { box.value = await file.files[0].text(); H.say('products-csv-msg', t('fileReady', { name: file.files[0].name }), false); }
    catch (e) { H.say('products-csv-msg', t('iFileRead'), true); }
    file.value = '';
  });
  button.addEventListener('click', () => {
    let parsed;
    try {
      if (!box.value.trim()) throw new H.AppError('iNothingCsv');
      parsed = H.parseProductsCsv(box.value);
    } catch (e) { reset(); return H.say('products-csv-msg', H.errorText(e) + ' ' + t('nothingChanged'), true); }
    const signature = box.value + H.shopBox.raw;
    if (parsed.updated && state.pendingCsv !== signature) {
      state.pendingCsv = signature; button.textContent = t('importConfirm');
      return H.say('products-csv-msg', t('confirmProducts', { a: parsed.added, u: parsed.updated }), true);
    }
    const error = H.shopBox.commit(parsed.next);
    reset();
    if (error) return H.say('products-csv-msg', t(error), true);
    box.value = '';
    H.render({ fresh: true });
    H.$('csv-card').open = true;
    H.say('products-csv-msg', t('productsImported', { a: parsed.added, u: parsed.updated }), false);
  });
  return el('details', { class: 'card', id: 'csv-card' }, el('summary', {}, t('importProducts')),
    el('p', { class: 'muted' }, t('importProductsHint')), el('label', { for: 'products-csv-file' }, t('chooseFile')), file, box,
    el('div', { class: 'actions' }, button, el('button', { type: 'button', class: 'ghost', id: 'inventory-csv', onclick: () => {
      if (!H.shopBox.data.products.length) return H.say('products-csv-msg', t('nothingToExport'), true);
      H.downloadCsv('balaji-grocery-inventory', H.inventoryCsvRows());
    } }, t('csvInventory'))),
    el('p', { class: 'msg', id: 'products-csv-msg', role: 'status' }));
}

function products() {
  const { form, showPreview } = productForm();
  const search = el('input', { id: 'admin-search', type: 'search', autocomplete: 'off', 'aria-label': t('searchProducts'), placeholder: t('searchProducts') });
  search.value = state.q;
  search.addEventListener('input', () => { state.q = search.value; fillProductList(); });
  return {
    nodes: [el('h1', {}, t('products')),
      el('div', { class: 'split wide-right' },
        el('div', {}, form, csvImportCard()),
        el('div', {}, search,
          el('div', { class: 'chips', role: 'group', 'aria-label': t('filter') }, [['all', 'filterAll'], ['low', 'lowStock'], ['out', 'outOfStock']].map(([f, key]) =>
            el('button', { type: 'button', class: 'chip', 'data-stock-filter': f, 'aria-pressed': String(state.stockFilter === f), onclick: () => { state.stockFilter = f; H.render(); } }, t(key)))),
          el('ul', { id: 'admin-products' }), el('p', { class: 'muted', id: 'admin-products-empty' })))],
    after: () => { showPreview(); fillProductList(); }
  };
}

/* ---------- reports ---------- */
function reports() {
  const s = H.shopBox.data;
  const report = (id, title, text, has, name, rows) => el('section', { class: 'card' }, el('h2', {}, title), el('p', { class: 'muted' }, text),
    el('button', { type: 'button', id, onclick: () => {
      if (!has()) return flash(t('nothingToExport'), true);
      H.downloadCsv(name, rows()); flash(t('downloaded'), false);
    } }, t('csv')));
  return [el('h1', {}, t('reports')), el('div', { class: 'report-grid' },
    report('rep-sales', t('repSales'), t('repSalesText'), () => H.delivered().length, 'balaji-grocery-sales', H.salesCsvRows),
    report('rep-orders', t('orders'), t('repOrdersText'), () => s.orders.length, 'balaji-grocery-orders', () => H.ordersCsvRows(s.orders)),
    report('rep-inventory', t('inventory'), t('repInventoryText'), () => s.products.length, 'balaji-grocery-inventory', H.inventoryCsvRows),
    report('rep-ledger', t('ledger'), t('repLedgerText'), () => H.ledger.data.customers.length, 'balaji-grocery-ledger', () => H.ledgerCsvRows(H.ledger.data)),
    el('section', { class: 'card' }, el('h2', {}, t('fullBackup')), el('p', { class: 'muted' }, t('backupText')),
      el('button', { type: 'button', id: 'rep-backup', onclick: () => { H.download('balaji-grocery-backup-' + H.today() + '.json', H.fullBackup(), 'application/json'); flash(t('downloaded'), false); } }, t('downloadBackup')),
      el('a', { class: 'btn ghost', href: '#/admin/ledger' }, t('restoreLink'))))];
}

H.adminPages = { '': dashboard, orders, products, reports };
H.adminLeft = () => { state.editId = null; state.photo = null; state.pendingCsv = null; };
})();
