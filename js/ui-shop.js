/* Customer-facing storefront. */
(() => {
'use strict';
const H = window.H;
const { el, t, money } = H;
const state = { q: '' };

const img = (src, alt, cls) => el('img', { src, alt, class: cls, loading: 'lazy', width: 200, height: 200 });
const flash = (text, isError) => H.say('page-msg', text, isError);
/* Runs a change, redraws, and shows any problem in plain words. */
function attempt(change, done) {
  try { change(); H.render(); if (done) flash(done, false); }
  catch (e) { H.shopBox.reload(); H.render(); flash(H.errorText(e), true); }
}

H.emptyState = (message, ...actions) => el('div', { class: 'empty-state' },
  img(H.art('basket', '#c68b4e'), '', 'empty-art'), el('p', {}, message), el('div', { class: 'actions center' }, actions));

/* Offered only on an empty app, so it can never replace real records. */
H.demoOffer = () => (H.hasLedgerData() || H.hasStoreData() ? null :
  el('button', { type: 'button', id: 'load-demo', onclick: () => {
    const error = H.replaceData(H.demoLedger(), H.demoStore());
    if (error) return flash(t(error), true);
    H.clearCart(); H.dataReplaced(); flash(t('demoLoaded'), false);
  } }, t('loadDemo')));

function stepper(p) {
  const qty = H.cart()[p.id] || 0;
  if (p.stock === 0 && !qty) return el('button', { type: 'button', class: 'add', disabled: true }, t('outOfStock'));
  if (!qty) return el('button', { type: 'button', class: 'add', 'data-add': p.id, 'data-focus': 'qty-' + p.id,
    'aria-label': t('addNamed', { name: H.productName(p) }), onclick: () => attempt(() => H.setQty(p.id, 1)) }, t('add'));
  return el('div', { class: 'stepper', role: 'group', 'aria-label': H.productName(p) },
    el('button', { type: 'button', 'data-dec': p.id, 'data-focus': 'dec-' + p.id, 'aria-label': t('less'), onclick: () => attempt(() => H.setQty(p.id, qty - 1)) }, '−'),
    el('span', { class: 'qty', 'data-qty': p.id }, String(qty)),
    el('button', { type: 'button', 'data-inc': p.id, 'data-focus': 'qty-' + p.id, 'aria-label': t('more'), disabled: qty >= p.stock, onclick: () => attempt(() => H.setQty(p.id, qty + 1)) }, '+'));
}
const stockText = p => {
  const s = H.stockState(p);
  return el('p', { class: 'stock ' + s }, s === 'out' ? t('outOfStock') : s === 'low' ? t('onlyLeft', { n: p.stock }) : t('inStock'));
};
const productCard = p => el('li', { class: 'product', 'data-product': p.id },
  el('div', { class: 'picture' }, img(H.productImage(p), H.productName(p))),
  el('h3', {}, H.productName(p)),
  el('p', { class: 'muted' }, p.unit),
  el('p', { class: 'price' }, money(p.paise)),
  stockText(p), stepper(p));

function searchForm() {
  const input = el('input', { id: 'shop-search', type: 'search', placeholder: t('searchProducts'), 'aria-label': t('searchProducts'), autocomplete: 'off', value: state.q });
  input.value = state.q;
  input.addEventListener('input', () => { state.q = input.value; if (H.$('product-grid')) fillGrid(); });
  return el('form', { class: 'searchbar', role: 'search', novalidate: true, onsubmit: ev => {
    ev.preventDefault();
    state.q = input.value;
    if (H.$('product-grid')) return fillGrid();
    if (!state.q.trim()) return flash(t('eSearch'), true);
    location.hash = '#/shop/products';
  } }, input, el('button', { type: 'submit' }, t('searchBtn')));
}

const catalogueEmpty = () => H.emptyState(t('noProductsShop'), H.demoOffer(), el('a', { class: 'btn ghost', href: '#/admin/products' }, t('addProducts')));

function home() {
  const products = H.shopBox.data.products;
  const banner = (cls, title, text, link, cta, art) => el('article', { class: 'banner ' + cls },
    el('div', {}, el('h2', {}, title), el('p', {}, text), el('a', { class: 'btn', href: link }, cta)),
    img(art, '', 'banner-art'));
  return [
    el('section', { class: 'hero' },
      el('div', {}, el('p', { class: 'eyebrow' }, t('heroEyebrow')), el('h1', {}, t('heroTitle')), el('p', {}, t('heroText')),
        searchForm(), el('a', { class: 'btn', href: '#/shop/products' }, t('shopNow'))),
      el('div', { class: 'hero-art', 'aria-hidden': 'true' },
        img(H.art('sack', '#e2bd7c'), ''), img(H.art('basket', '#c68b4e'), ''), img(H.art('bottle', '#edb93c'), ''))),
    el('section', { class: 'banners' },
      banner('green', t('b1Title'), t('b1Text'), '#/shop/products/produce', t('b1Cta'), H.art('tomato')),
      banner('amber', t('b2Title'), t('b2Text'), '#/shop/products/staples', t('b2Cta'), H.art('sack', '#e2bd7c'))),
    el('section', {}, el('h2', {}, t('byCategory')),
      el('ul', { class: 'categories' }, H.CATEGORIES.map(c => el('li', {},
        el('a', { href: '#/shop/products/' + c.id, 'data-category': c.id }, img(H.art(c.art, c.color), ''), el('span', {}, t('cat_' + c.id))))))),
    el('section', {}, el('h2', {}, t('popular')),
      products.length ? el('ul', { class: 'products' }, products.filter(p => p.stock > 0).slice(0, 8).map(productCard)) : catalogueEmpty())
  ];
}

let gridCategory = '';
function fillGrid() {
  const q = state.q.trim().toLowerCase();
  const all = H.shopBox.data.products;
  const list = all.filter(p => (!gridCategory || p.category === gridCategory) &&
    (!q || [p.name, ...Object.values(p.names || {})].some(n => n.toLowerCase().includes(q))));
  H.$('product-grid').replaceChildren(...list.map(productCard));
  H.$('grid-count').textContent = list.length ? t('nProducts', { n: list.length }) : '';
  H.$('grid-empty').replaceChildren(...(list.length ? [] : [all.length ? H.emptyState(t('noProductMatch'),
    el('button', { type: 'button', class: 'ghost', id: 'clear-filters', onclick: () => { state.q = ''; if (gridCategory) location.hash = '#/shop/products'; else H.render(); } }, t('clearFilters')))
    : catalogueEmpty()]));
}
function products(category) {
  gridCategory = H.CATEGORIES.some(c => c.id === category) ? category : '';
  const chip = (id, text) => el('a', { class: 'chip', href: '#/shop/products' + (id ? '/' + id : ''), 'aria-current': gridCategory === id ? 'true' : null }, text);
  return {
    nodes: [el('h1', {}, gridCategory ? t('cat_' + gridCategory) : t('allProducts')), searchForm(),
      el('nav', { class: 'chips', 'aria-label': t('byCategory') }, chip('', t('allCategories')), H.CATEGORIES.map(c => chip(c.id, t('cat_' + c.id)))),
      el('p', { class: 'muted', id: 'grid-count', role: 'status' }),
      el('ul', { class: 'products', id: 'product-grid' }), el('div', { id: 'grid-empty' })],
    after: fillGrid
  };
}

const problemText = l => (l.problem === 'gone' ? t('cartGone') : l.problem === 'out' ? t('cartOut') : t('cartShort', { n: l.p.stock }));
function cart() {
  const lines = H.cartLines();
  if (!lines.length) return [el('h1', {}, t('yourCart')), H.emptyState(t('cartEmpty'), el('a', { class: 'btn', href: '#/shop/products' }, t('shopNow')))];
  const blocked = lines.some(l => l.problem);
  return [el('h1', {}, t('yourCart')),
    el('div', { class: 'split' },
      el('ul', { class: 'card lines' }, lines.map(l => el('li', { class: 'line', 'data-line': l.pid },
        l.p ? img(H.productImage(l.p), '') : el('span', {}),
        el('div', { class: 'who' }, el('strong', {}, l.p ? H.productName(l.p) : t('removedProduct')),
          l.p ? el('span', { class: 'muted block' }, l.p.unit + ' · ' + money(l.p.paise)) : null,
          l.problem ? el('span', { class: 'due block' }, problemText(l)) : null),
        el('strong', { class: 'amt' }, l.p ? money(l.total) : ''),
        el('div', { class: 'line-actions' },
          l.p && l.p.stock > 0 ? stepper(l.p) : null,
          l.problem === 'short' ? el('button', { type: 'button', class: 'ghost', onclick: () => attempt(() => H.setQty(l.pid, l.p.stock)) }, t('fixQty', { n: l.p.stock })) : null,
          el('button', { type: 'button', class: 'danger', 'data-remove': l.pid, onclick: () => attempt(() => H.setQty(l.pid, 0)) }, t('remove')))))),
      el('aside', { class: 'card summary' },
        el('p', { class: 'total-row' }, el('span', {}, t('orderTotal')), el('strong', { id: 'cart-total' }, money(H.cartTotal()))),
        blocked ? el('p', { class: 'msg err' }, t('eCartProblem')) : null,
        blocked ? el('button', { type: 'button', disabled: true }, t('checkout')) : el('a', { class: 'btn', href: '#/shop/checkout', id: 'go-checkout' }, t('checkout')),
        el('a', { class: 'btn ghost', href: '#/shop/products' }, t('keepShopping'))))];
}

function checkout() {
  const lines = H.cartLines();
  if (!lines.length || lines.some(l => l.problem)) return cart();
  const total = H.cartTotal();
  const field = (id, label, attrs = {}) => [el('label', { for: id }, label), el('input', { id, autocomplete: 'off', ...attrs })];
  const radio = (name, value, label, checked) => el('label', {}, el('input', { type: 'radio', name, value, id: name + '-' + value, checked }), el('span', {}, label));
  const address = el('div', { id: 'address-wrap' }, el('label', { for: 'co-address' }, t('address')), el('textarea', { id: 'co-address', maxlength: 300, rows: 3 }));
  const form = el('form', { class: 'card', id: 'checkout-form', novalidate: true },
    el('h2', {}, t('yourDetails')),
    field('co-name', t('name'), { maxlength: 80 }),
    field('co-phone', t('phone'), { inputmode: 'numeric', maxlength: 20 }),
    el('fieldset', {}, el('legend', {}, t('howGet')), el('div', { class: 'seg' }, radio('mode', 'pickup', t('pickup'), true), radio('mode', 'delivery', t('delivery'), false))),
    address,
    el('fieldset', {}, el('legend', {}, t('howPay')), el('div', { class: 'seg three' },
      radio('pay', 'cash', t('pay_cash'), true),
      H.ledger.data.upi ? radio('pay', 'upi', t('pay_upi'), false) : null,
      radio('pay', 'credit', t('pay_credit'), false))),
    el('p', { class: 'muted' }, t('payHint')),
    el('button', { type: 'submit', id: 'place-order' }, t('placeOrder', { amt: money(total) })),
    el('p', { class: 'msg', id: 'checkout-msg', role: 'alert' }));
  const sync = () => { address.hidden = !form.querySelector('#mode-delivery').checked; };
  form.addEventListener('change', sync);
  let sent = false;
  form.addEventListener('submit', ev => {
    ev.preventDefault();
    if (sent) return;
    const value = name => (form.querySelector(`input[name=${name}]:checked`) || {}).value;
    try {
      const order = H.placeOrder({ name: H.$('co-name').value, phone: H.$('co-phone').value, address: H.$('co-address').value, mode: value('mode'), pay: value('pay') }, total);
      sent = true;
      location.hash = '#/shop/confirmed/' + order.id;
    } catch (e) {
      if (e.key === 'eStale' || e.key === 'eCartChanged') { H.shopBox.reload(); H.render(); }
      H.say('checkout-msg', H.errorText(e), true);
    }
  });
  return {
    nodes: [el('h1', {}, t('checkout')), el('div', { class: 'split' }, form,
      el('aside', { class: 'card summary' }, el('h2', {}, t('orderSummary')),
        el('ul', {}, lines.map(l => el('li', { class: 'total-row' }, el('span', {}, `${l.qty} × ${H.productName(l.p)}`), el('span', { class: 'amt' }, money(l.total))))),
        el('p', { class: 'total-row' }, el('span', {}, t('orderTotal')), el('strong', {}, money(total))),
        el('a', { class: 'btn ghost', href: '#/shop/cart' }, t('editCart'))))],
    after: sync
  };
}

H.orderItems = o => el('ul', { class: 'order-items' }, o.items.map(i => el('li', { class: 'total-row' },
  el('span', {}, `${i.qty} × ${H.productName(i)} (${i.unit})`), el('span', { class: 'amt' }, money(i.paise * i.qty)))));
H.statusBadge = o => el('span', { class: 'badge ' + o.status }, t('st_' + o.status));

function orderText(o) {
  return [t('waOrderHead', { no: o.no, name: o.customer.name, phone: o.customer.phone }),
    ...o.items.map(i => `${i.qty} x ${H.productName(i)} (${i.unit}) = ${money(i.paise * i.qty)}`),
    t('orderTotal') + ': ' + money(o.total), t('pay_' + o.pay) + ' · ' + t(o.mode), o.address].filter(Boolean).join('\n');
}
/* What the customer sees of an order's progress: only steps and dates, nothing from the shopkeeper's side. */
function customerTimeline(o) {
  const steps = o.history || [], when = st => { const h = steps.find(x => x.status === st); return h && h.on ? H.niceDate(h.on) : ''; };
  const wasAccepted = o.status === 'accepted' || o.status === 'delivered' || steps.some(x => x.status === 'accepted');
  const list = [['placed', 'tlPlaced', true, o.history ? when('placed') : H.niceDate(o.date)]];
  list.push(['accepted', 'tlAccepted', wasAccepted, wasAccepted ? when('accepted') : '']);
  if (o.status === 'cancelled') { if (!wasAccepted) list.pop(); list.push(['cancelled', 'tlCancelled', true, when('cancelled')]); }
  else list.push(['delivered', 'tlDelivered', o.status === 'delivered', o.status === 'delivered' ? (o.deliveredOn ? H.niceDate(o.deliveredOn) : when('delivered')) : '']);
  if ((o.returns || []).length) { /* only that something came back, and when: never an amount */
    const full = H.returnState(o) === 'full', last = o.returns[o.returns.length - 1];
    list.push(['returned', full ? 'tlReturnedFull' : 'tlReturnedPart', true, H.niceDate(last.on)]);
  }
  const open = o.status === 'placed' || o.status === 'accepted';
  return el('section', { class: 'card', 'data-customer-timeline': '' }, el('h2', {}, t('tlTitle')),
    el('ol', { class: 'timeline cust' }, list.map(([k, key, done, on]) => el('li', { 'data-step': k, class: done ? 'done' : 'todo' },
      el('strong', {}, t(key)), el('span', { class: 'muted' }, done ? on : t('tlWaiting'))))),
    open && o.expectedOn ? el('p', { class: 'note', 'data-expected': '' }, t('tlExpected', { date: H.niceDate(o.expectedOn) })) : null);
}
function orderDetail(id, confirmed) {
  const o = H.order(id);
  if (!o) return [H.emptyState(t('orderMissing'), el('a', { class: 'btn', href: '#/shop/orders' }, t('orderHistory')))];
  const shopPhone = H.shopBox.data.settings.phone, upi = H.ledger.data.upi;
  const open = o.status === 'placed' || o.status === 'accepted';
  return [
    confirmed ? el('div', { class: 'success', role: 'status' }, el('span', { 'aria-hidden': 'true' }, '✓'),
      el('h1', {}, t('orderPlaced')), el('p', {}, t('orderSavedHere'))) : el('h1', {}, t('orderNo', { no: o.no })),
    el('section', { class: 'card', 'data-order': o.id },
      el('p', { class: 'total-row' }, el('strong', {}, t('orderNo', { no: o.no })), H.statusBadge(o)),
      el('p', { class: 'muted' }, H.niceDate(o.date) + ' · ' + o.customer.name + ' · ' + t(o.mode) + ' · ' + t('pay_' + o.pay)),
      o.address ? el('p', { class: 'muted' }, o.address) : null,
      H.orderItems(o),
      el('p', { class: 'total-row' }, el('span', {}, t('orderTotal')), el('strong', {}, money(o.total))),
      !shopPhone && open ? el('p', { class: 'note', id: 'no-shop-phone' }, t('noShopPhone')) : null,
      o.pay === 'credit' && open ? el('p', { class: 'note' }, t('creditPending')) : null,
      o.pay === 'upi' && !o.paid && o.status !== 'cancelled' && upi ? [el('p', { class: 'note' }, t('upiUnverified')),
        el('a', { class: 'btn', id: 'upi-link', href: H.upiLink(upi, H.ledger.data.shop, o.total) }, t('payNowUpi'))] : null,
      el('div', { class: 'actions' },
        shopPhone && open ? el('a', { class: 'btn wa', id: 'send-order', href: H.waLink(shopPhone, orderText(o)), target: '_blank', rel: 'noopener' }, t('sendOrderWa')) : null,
        el('a', { class: 'btn ghost', href: '#/shop/orders' }, t('orderHistory')),
        el('a', { class: 'btn ghost', href: '#/shop/products' }, t('keepShopping')))),
    customerTimeline(o)];
}

function orders() {
  const list = [...H.shopBox.data.orders].sort((a, b) => b.no - a.no);
  return [el('h1', {}, t('orderHistory')), el('p', { class: 'muted' }, t('historyNote')),
    list.length ? el('ul', { class: 'order-list' }, list.map(o => el('li', { class: 'card', 'data-order': o.id },
      el('a', { class: 'open', href: '#/shop/order/' + o.id },
        el('span', { class: 'who' }, el('strong', {}, t('orderNo', { no: o.no })),
          el('span', { class: 'muted block' }, H.niceDate(o.date) + ' · ' + t('nItems', { n: o.items.reduce((s, i) => s + i.qty, 0) })),
          el('span', { class: 'muted block' }, o.customer.name + ' · ••••••' + o.customer.phone.slice(-4))),
        el('span', { class: 'right' }, el('strong', { class: 'block' }, money(o.total)), H.statusBadge(o))))))
      : H.emptyState(t('noOrders'), el('a', { class: 'btn', href: '#/shop/products' }, t('shopNow')))];
}

H.shopPages = {
  '': home, products, cart, checkout, orders,
  order: id => orderDetail(id, false),
  confirmed: id => orderDetail(id, true)
};
})();
