/* Payments screen (shopkeeper only): who still owes money, and a history of money in and out.
   It only READS the ledger. Every number comes from the existing Module 2 functions
   (H.balanceOf, H.model.summary, H.overdueInfo); nothing here is a new balance calculation. */
(() => {
const { el, t, money } = H;
const M = H.model;
const PAGE = 40;
const ps = { tab: 'collect', sort: 'high', q: '', open: new Set(), customer: '', kind: 'all', method: '', from: '', to: '', shown: PAGE, bq: '', bsort: 'old', bstatus: 'all', bfrom: '', bto: '', bage: 0, bshown: PAGE };

/* ---------- To collect ---------- */
const lastPayment = c => c.entries.filter(e => M.read(e).kind === 'payment').reduce((d, e) => (e.date > d ? e.date : d), '');
const matches = (c, q) => {
  const text = q.trim().toLowerCase(), digits = text.replace(/\D/g, '');
  return !text || c.name.toLowerCase().includes(text) || c.phone.includes(text) || (digits.length >= 3 && c.phone.includes(digits));
};
function collectRows() {
  const rows = H.ledger.data.customers.filter(c => H.balanceOf(c) > 0).map(c => ({ c, net: H.balanceOf(c), s: M.summary(c), info: H.overdueInfo(c) }));
  rows.sort(ps.sort === 'old' ? (a, b) => b.info.days - a.info.days || b.net - a.net : (a, b) => b.net - a.net || b.info.days - a.info.days);
  return rows;
}
function customerCard(r) {
  const { c, net, s, info } = r, last = lastPayment(c), open = ps.open.has(c.phone);
  const owing = s.orders.filter(o => o.outstanding > 0).sort((a, b) => a.date.localeCompare(b.date) || String(a.id).localeCompare(String(b.id)));
  const detail = el('div', { class: 'pay-detail', 'data-pay-detail': c.phone, hidden: !open },
    el('ul', { class: 'plain' }, [
      ...owing.map(o => el('li', { class: 'total-row', 'data-pay-order': o.id }, el('span', {}, t('payOrder', { id: o.id }) + (o.date ? ' · ' + H.niceDate(o.date) : '')), el('strong', {}, money(o.outstanding)))),
      ...(s.earlier > 0 ? [el('li', { class: 'total-row', 'data-pay-earlier': '' }, el('span', {}, t('payEarlier')), el('strong', {}, money(s.earlier)))] : [])]),
    s.advance > 0 ? el('p', { class: 'note', 'data-pay-advance': '' }, t('payAdvance') + ': ' + money(s.advance) + ' — ' + t('payAdvanceNote')) : '',
    el('a', { class: 'btn', 'data-pay-ledger': c.phone, href: '#c/' + c.phone }, t('openLedger')));
  const toggle = el('button', { type: 'button', class: 'ghost', 'data-pay-toggle': c.phone, 'aria-expanded': String(open), onclick: () => {
    if (ps.open.has(c.phone)) ps.open.delete(c.phone); else ps.open.add(c.phone);
    const now = ps.open.has(c.phone); detail.hidden = !now; toggle.setAttribute('aria-expanded', String(now)); toggle.textContent = t(now ? 'payHide' : 'payShow'); } }, t(open ? 'payHide' : 'payShow'));
  return el('li', { class: 'card pay-card', 'data-pay-customer': c.phone },
    el('p', { class: 'total-row' }, el('span', { class: 'who' }, el('strong', {}, c.name), el('span', { class: 'muted block' }, c.phone)), el('strong', { class: 'due', 'data-pay-net': '' }, money(net))),
    s.advance > 0 ? el('p', { class: 'muted', 'data-pay-split': '' }, t('payDues') + ' ' + money(s.dues) + ' − ' + t('payAdvance') + ' ' + money(s.advance)) : '',
    el('p', { class: 'muted', 'data-pay-last': last }, last ? t('payLast', { date: H.niceDate(last) }) : t('payNever')),
    el('p', { class: 'muted', 'data-pay-days': info.days }, t(info.paid ? 'sincePay' : 'never', { n: info.days })),
    toggle, detail);
}
function fillCollect() {
  const all = collectRows(), rows = all.filter(r => matches(r.c, ps.q));
  H.$('pay-list').replaceChildren(...rows.map(customerCard));
  H.$('pay-empty').textContent = rows.length ? '' : t(all.length ? 'payNoMatch' : 'payNoDues');
  const total = all.reduce((a, r) => a + r.net, 0), ahead = H.ledger.data.customers.reduce((a, c) => a + Math.max(0, -H.balanceOf(c)), 0);
  H.$('pay-total').replaceChildren(
    el('p', { class: 'total-row' }, el('span', {}, t('payToCollect')), el('strong', { 'data-pay-total': '' }, money(total))),
    el('p', { class: 'muted', 'data-pay-count': all.length }, t('payCustomers', { n: all.length })),
    ahead > 0 ? el('p', { class: 'muted', 'data-pay-ahead': '' }, t('payAhead') + ': ' + money(ahead)) : '',
    el('p', { class: 'muted', 'data-pay-dash': '' }, t('payDash') + ': ' + money(H.totalDue())));
}
function collectView() {
  const search = el('input', { id: 'pay-search', type: 'search', autocomplete: 'off', placeholder: t('paySearch'), 'aria-label': t('paySearch') });
  search.value = ps.q; search.addEventListener('input', () => { ps.q = search.value; fillCollect(); });
  const chip = (k, key) => el('button', { type: 'button', class: 'chip', 'data-pay-sort': k, 'aria-pressed': String(ps.sort === k), onclick: ev => {
    ps.sort = k; document.querySelectorAll('[data-pay-sort]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.paySort === k))); fillCollect(); } }, t(key));
  return [el('div', { class: 'card', id: 'pay-total' }), search, el('div', { class: 'chips', role: 'group', 'aria-label': t('paySort') }, chip('high', 'paySortHigh'), chip('old', 'paySortOld')),
    el('ul', { class: 'plain', id: 'pay-list' }), el('p', { class: 'muted', id: 'pay-empty' })];
}

/* ---------- History ---------- */
const KIND = { payment: 'payments', refund: 'refunds', return: 'returns' };
function historyRows() {
  const out = [];
  for (const c of H.ledger.data.customers) for (const e of c.entries) {
    const r = M.read(e);
    if (!(r.kind in KIND)) continue; /* orders and balance moves between pockets are not money in or out */
    out.push({ c, e, r });
  }
  out.sort((a, b) => H.newestFirst(a.e, b.e) || a.c.phone.localeCompare(b.c.phone));
  return out;
}
const kindLabel = k => t(k === 'payment' ? 'payKPayment' : k === 'refund' ? 'payKRefund' : 'payKReturn');
function historyRow({ c, e, r }) {
  const what = r.order ? t('payOrder', { id: r.order }) : r.pocket === 'advance' ? t('payAdvanceRec') : t('payEarlier');
  return el('li', { class: 'card pay-row', 'data-pay-row': r.kind, 'data-pay-phone': c.phone },
    el('p', { class: 'total-row' }, el('span', {}, el('span', { class: 'badge pay-' + r.kind, 'data-pay-kind': r.kind }, kindLabel(r.kind)), ' ', el('strong', {}, c.name)), el('strong', { 'data-pay-amt': '' }, money(e.paise))),
    el('p', { class: 'muted' }, H.niceDate(e.date) + ' · ' + c.phone + (r.method ? ' · ' + t('m_' + r.method) : '') + ' · ' + what));
}
function fillHistory() {
  const all = historyRows();
  const rows = all.filter(({ c, e, r }) => (!ps.customer || c.phone === ps.customer) && (ps.kind === 'all' || KIND[r.kind] === ps.kind)
    && (!ps.method || r.method === ps.method) && (!ps.from || e.date >= ps.from) && (!ps.to || e.date <= ps.to));
  const sum = k => rows.filter(x => x.r.kind === k).reduce((a, x) => a + x.e.paise, 0);
  H.$('pay-sums').replaceChildren(
    el('p', { class: 'total-row' }, el('span', {}, t('payCollected')), el('strong', { 'data-sum-payment': '' }, money(sum('payment')))),
    el('p', { class: 'total-row' }, el('span', {}, t('payRefunded')), el('strong', { 'data-sum-refund': '' }, money(sum('refund')))),
    el('p', { class: 'total-row' }, el('span', {}, t('payReturned')), el('strong', { 'data-sum-return': '' }, money(sum('return')))),
    el('p', { class: 'muted' }, t('payNotCollections')));
  H.$('pay-hist').replaceChildren(...rows.slice(0, ps.shown).map(historyRow));
  H.$('pay-more').hidden = rows.length <= ps.shown; H.$('pay-more').textContent = t('payMore', { n: rows.length - ps.shown });
  H.$('pay-hist-empty').textContent = rows.length ? '' : t(all.length ? 'payNoMatch' : 'payNoHistory');
}
function historyView() {
  const redo = () => { ps.shown = PAGE; fillHistory(); };
  const field = (id, label, node) => el('div', {}, el('label', { for: id }, label), node);
  const cust = el('select', { id: 'pay-f-customer' }, [el('option', { value: '' }, t('payAllCustomers')), ...H.ledger.data.customers.filter(c => c.entries.some(e => M.read(e).kind in KIND)).map(c => el('option', { value: c.phone }, c.name + ' · ' + c.phone))]);
  const kind = el('select', { id: 'pay-f-kind' }, [['all', 'payTypeAll'], ['payments', 'payTypePay'], ['refunds', 'payTypeRefund'], ['returns', 'payTypeReturn']].map(([v, k]) => el('option', { value: v }, t(k))));
  const method = el('select', { id: 'pay-f-method' }, [el('option', { value: '' }, t('payAllMethods')), ...M.METHODS.map(m => el('option', { value: m }, t('m_' + m)))]);
  const from = el('input', { id: 'pay-f-from', type: 'date' }), to = el('input', { id: 'pay-f-to', type: 'date' });
  cust.value = ps.customer; kind.value = ps.kind; method.value = ps.method; from.value = ps.from; to.value = ps.to;
  cust.addEventListener('change', () => { ps.customer = cust.value; redo(); }); kind.addEventListener('change', () => { ps.kind = kind.value; redo(); });
  method.addEventListener('change', () => { ps.method = method.value; redo(); }); from.addEventListener('input', () => { ps.from = from.value; redo(); }); to.addEventListener('input', () => { ps.to = to.value; redo(); });
  const clear = el('button', { type: 'button', class: 'ghost', id: 'pay-f-clear', onclick: () => { Object.assign(ps, { customer: '', kind: 'all', method: '', from: '', to: '' }); cust.value = ''; kind.value = 'all'; method.value = ''; from.value = ''; to.value = ''; redo(); } }, t('payClear'));
  return [el('div', { class: 'card pay-filters' }, field('pay-f-customer', t('payFCustomer'), cust), field('pay-f-kind', t('payFType'), kind), field('pay-f-method', t('payFMethod'), method),
      field('pay-f-from', t('payFrom'), from), field('pay-f-to', t('payTo'), to), clear),
    el('div', { class: 'card', id: 'pay-sums' }), el('ul', { class: 'plain', id: 'pay-hist' }), el('p', { class: 'muted', id: 'pay-hist-empty' }),
    el('button', { type: 'button', class: 'ghost', id: 'pay-more', onclick: () => { ps.shown += PAGE; fillHistory(); } })];
}

/* ---------- By order ---------- */
/* Rows come straight from M.summary. An advance is shown on its own and is NEVER applied to an order:
   an order that is unpaid stays unpaid even when the customer holds an advance. */
const STATUS_EN = { unpaid: 'Unpaid', partPaid: 'Part Paid', partReturned: 'Partially Returned', returned: 'Returned', paid: 'Paid' };
const net0 = c => Math.max(0, H.balanceOf(c)); /* what this customer really owes: never below zero */
function globalTotals() {
  const cs = H.ledger.data.customers;
  return { collect: cs.reduce((a, c) => a + net0(c), 0), ahead: cs.reduce((a, c) => a + Math.max(0, -H.balanceOf(c)), 0), dash: H.totalDue() };
}
function dueGroups() {
  const today = H.today(), q = ps.bq.trim().toLowerCase().replace(/^#/, ''), digits = q.replace(/\D/g, ''), groups = [];
  const dated = ps.bfrom || ps.bto || ps.bage > 0 || ps.bstatus !== 'all';
  for (const c of H.ledger.data.customers) {
    const s = M.summary(c), nameHit = !q || c.name.toLowerCase().includes(q) || c.phone.includes(q) || (digits.length >= 3 && c.phone.includes(digits));
    const orders = s.orders.filter(o => o.outstanding > 0 && (nameHit || String(o.id).toLowerCase().includes(q))
      && (ps.bstatus === 'all' || o.payStatus === ps.bstatus) && (!ps.bfrom || o.date >= ps.bfrom) && (!ps.bto || o.date <= ps.bto)
      && (!(ps.bage > 0) || (o.date && H.daysBetween(o.date, today) >= ps.bage)));
    const earlier = nameHit && !dated && s.earlier > 0 ? s.earlier : 0;
    if (!orders.length && !earlier) continue;
    orders.sort((a, b) => a.date.localeCompare(b.date) || String(a.id).localeCompare(String(b.id)));
    groups.push({ c, s, orders, earlier, net: net0(c), listed: orders.reduce((a, o) => a + o.outstanding, 0) + earlier, oldest: orders.length ? orders[0].date : '9999-12-31' });
  }
  const by = { old: (a, b) => a.oldest.localeCompare(b.oldest) || b.listed - a.listed, high: (a, b) => b.listed - a.listed || a.oldest.localeCompare(b.oldest),
    name: (a, b) => a.c.name.localeCompare(b.c.name) };
  return groups.sort(by[ps.bsort] || by.old);
}
const sumsOf = gs => ({ orders: gs.reduce((a, g) => a + g.orders.reduce((x, o) => x + o.outstanding, 0), 0), earlier: gs.reduce((a, g) => a + g.earlier, 0),
  advance: gs.reduce((a, g) => a + g.s.advance, 0), collect: gs.reduce((a, g) => a + g.net, 0) });
function byOrderCsv(gs) {
  const rows = [['Customer', 'Phone', 'Row type', 'Order', 'Order date', 'Ordered', 'Returned', 'Paid', 'Outstanding', 'Status', 'Net to collect']];
  const P = H.plain;
  for (const g of gs) {
    for (const o of g.orders) rows.push([g.c.name, g.c.phone, 'Order', o.id, o.date, P(o.ordered), P(o.returned), P(o.paid), P(o.outstanding), STATUS_EN[o.status] || o.status, '']);
    if (g.earlier > 0) rows.push([g.c.name, g.c.phone, 'Earlier balance', '', '', '', '', '', P(g.earlier), '', '']);
    if (g.s.advance > 0) rows.push([g.c.name, g.c.phone, 'Advance', '', '', '', '', '', P(-g.s.advance), 'Not applied to any order', '']);
    rows.push([g.c.name, g.c.phone, 'Customer net to collect', '', '', '', '', '', '', '', P(g.net)]);
  }
  const t = sumsOf(gs);
  rows.push(['', '', 'Total dues listed', '', '', '', '', '', P(t.orders + t.earlier), '', '']);
  rows.push(['', '', 'Total advances', '', '', '', '', '', P(-t.advance), '', '']);
  rows.push(['', '', 'Total to collect', '', '', '', '', '', '', '', P(t.collect)]);
  return rows;
}
function groupCard(g) {
  const { c, s } = g;
  const line = (k, v, a) => el('p', { class: 'total-row' }, el('span', { class: 'muted' }, k), el('strong', a || {}, v));
  return el('li', { class: 'card pay-card', 'data-by-customer': c.phone },
    el('p', { class: 'total-row' }, el('span', { class: 'who' }, el('strong', {}, c.name), el('span', { class: 'muted block' }, c.phone)),
      el('span', { class: 'right' }, el('span', { class: 'muted block' }, t('byNet')), el('strong', { class: 'due', 'data-by-net': '' }, money(g.net)))),
    ...g.orders.map(o => el('div', { class: 'by-order', 'data-by-order': o.id },
      el('p', { class: 'total-row' }, el('strong', {}, t('payOrder', { id: o.id }) + (o.date ? ' · ' + H.niceDate(o.date) : '')), el('span', { class: 'badge st-' + o.status, 'data-by-status': o.status }, t('st_' + o.status))),
      line(t('byOrdered'), money(o.ordered)), ...(o.returned > 0 ? [line(t('byReturned'), money(o.returned))] : []), line(t('byPaid'), money(o.paid)),
      line(t('byOwed'), money(o.outstanding), { 'data-by-owed': '' }))),
    ...(g.earlier > 0 ? [el('div', { class: 'by-order', 'data-by-earlier': '' }, line(t('payEarlier'), money(g.earlier), { 'data-by-owed': '' }))] : []),
    ...(s.advance > 0 ? [el('p', { class: 'note', 'data-by-advance': '' }, t('payAdvance') + ': ' + money(s.advance) + ' — ' + t('byAdvNote'))] : []),
    ...(g.net === 0 && g.listed > 0 ? [el('p', { class: 'muted', 'data-by-covered': '' }, t('byCovered'))] : []),
    el('a', { class: 'btn ghost', href: '#c/' + c.phone }, t('openLedger')));
}
function fillByOrder() {
  const gs = dueGroups(), tot = sumsOf(gs), all = globalTotals();
  H.$('by-list').replaceChildren(...gs.slice(0, ps.bshown).map(groupCard));
  H.$('by-empty').textContent = gs.length ? '' : t('byNone');
  H.$('by-more').hidden = gs.length <= ps.bshown; H.$('by-more').textContent = t('payMore', { n: gs.length - ps.bshown });
  const row = (k, v, a) => el('p', { class: 'total-row' }, el('span', {}, k), el('strong', { [a]: '' }, v));
  H.$('by-totals').replaceChildren(row(t('byTotOrders'), money(tot.orders), 'data-by-tot-orders'), row(t('byTotEarlier'), money(tot.earlier), 'data-by-tot-earlier'),
    row(t('byTotAdvance'), money(tot.advance), 'data-by-tot-advance'), row(t('byTotCollect'), money(tot.collect), 'data-by-tot-collect'), el('p', { class: 'muted' }, t('byTotNote')),
    el('hr', {}), row(t('byAllCollect'), money(all.collect), 'data-by-all-collect'), row(t('byAllAhead'), money(all.ahead), 'data-by-all-ahead'), row(t('payDash'), money(all.dash), 'data-by-all-dash'));
}
function byOrderView() {
  const redo = () => { ps.bshown = PAGE; fillByOrder(); }; /* any new search or filter starts again at the first page */
  const search = el('input', { id: 'by-search', type: 'search', autocomplete: 'off', placeholder: t('byPlaceholder'), 'aria-label': t('byPlaceholder') }); search.value = ps.bq;
  search.addEventListener('input', () => { ps.bq = search.value; redo(); });
  const sel = (id, label, opts, key, num) => { const n = el('select', { id }, opts.map(([v, k]) => el('option', { value: String(v) }, t(k)))); n.value = String(ps[key]);
    n.addEventListener('change', () => { ps[key] = num ? Number(n.value) : n.value; redo(); }); return el('div', {}, el('label', { for: id }, label), n); };
  const from = el('input', { id: 'by-from', type: 'date' }), to = el('input', { id: 'by-to', type: 'date' }); from.value = ps.bfrom; to.value = ps.bto;
  from.addEventListener('input', () => { ps.bfrom = from.value; redo(); }); to.addEventListener('input', () => { ps.bto = to.value; redo(); });
  const clear = el('button', { type: 'button', class: 'ghost', id: 'by-clear', onclick: () => { Object.assign(ps, { bq: '', bsort: 'old', bstatus: 'all', bfrom: '', bto: '', bage: 0, bshown: PAGE }); H.render(); } }, t('payClear'));
  const csv = el('button', { type: 'button', id: 'by-csv', onclick: () => { const gs = dueGroups(); if (!gs.length) return H.say('page-msg', t('nothingToExport'), true); H.downloadCsv('hisaab-dues-by-order', byOrderCsv(gs)); H.say('page-msg', t('downloaded'), false); } }, t('csv'));
  return [search, el('div', { class: 'card pay-filters' },
    sel('by-sort', t('paySort'), [['old', 'byOldest'], ['high', 'paySortHigh'], ['name', 'byName']], 'bsort'),
    sel('by-status', t('byStatusF'), [['all', 'payTypeAll'], ['unpaid', 'st_unpaid'], ['partPaid', 'st_partPaid']], 'bstatus'),
    sel('by-age', t('byAge'), [[0, 'byAnyAge'], [7, 'byOlder7'], [30, 'byOlder30'], [60, 'byOlder60']], 'bage', true),
    el('div', {}, el('label', { for: 'by-from' }, t('byOrderFrom')), from), el('div', {}, el('label', { for: 'by-to' }, t('byOrderTo')), to), clear),
    el('div', { class: 'card', id: 'by-totals' }), csv, el('ul', { class: 'plain', id: 'by-list' }), el('p', { class: 'muted', id: 'by-empty' }),
    el('button', { type: 'button', class: 'ghost', id: 'by-more', onclick: () => { ps.bshown += PAGE; fillByOrder(); } })];
}
H.byOrderCsvRows = () => byOrderCsv(dueGroups());

function payments() {
  const tab = (k, key) => el('button', { type: 'button', class: 'chip', id: 'pay-tab-' + k, 'aria-pressed': String(ps.tab === k), onclick: () => { ps.tab = k; H.render(); } }, t(key));
  const views = { collect: [collectView, fillCollect], history: [historyView, fillHistory], orders: [byOrderView, fillByOrder] }[ps.tab];
  return { nodes: [el('h1', {}, t('payTitle')), el('div', { class: 'chips', role: 'group' }, tab('collect', 'payTabCollect'), tab('orders', 'payTabOrders'), tab('history', 'payTabHistory')), ...views[0]()], after: views[1] };
}
H.adminPages.payments = payments;
})();
