/* Navigation, language, drawing the current screen, and cross-tab updates. */
(() => {
'use strict';
const H = window.H;
const { $, el, t } = H;

let where = { area: 'shop', page: '', arg: '' }, drawnRoute = null;

function readRoute() {
  const hash = location.hash;
  let m = hash.match(/^#c\/(\d{10})$/);
  if (m) return H.ledger.data.customers.some(c => c.phone === m[1]) ? { area: 'admin', page: 'ledger', arg: m[1] } : { area: 'admin', page: 'ledger', arg: '', redirect: '#/admin/ledger' };
  if (hash === '' || hash === '#') return { area: 'shop', page: '', arg: '' };
  m = hash.match(/^#\/(shop|admin)(?:\/([\w-]+))?(?:\/([\w-]+))?$/);
  if (m) {
    const [, area, page = '', arg = ''] = m;
    const known = area === 'shop' ? page in H.shopPages : page in H.adminPages || page === 'ledger';
    if (known) return { area, page, arg };
  }
  return { area: 'shop', page: 'missing', arg: '' };
}

const NAV = {
  shop: [['#/shop', '', 'navHome'], ['#/shop/products', 'products', 'navProducts'], ['#/shop/cart', 'cart', 'navCart'], ['#/shop/orders', 'orders', 'orders']],
  admin: [['#/admin', '', 'dashboard'], ['#/admin/orders', 'orders', 'orders'], ['#/admin/products', 'products', 'products'], ['#/admin/ledger', 'ledger', 'ledger'], ['#/admin/payments', 'payments', 'payTitle'], ['#/admin/reports', 'reports', 'reports']]
};

function drawChrome() {
  const { area, page } = where;
  document.documentElement.lang = H.lang;
  document.body.dataset.area = area;
  const shop = H.ledger.data.shop;
  $('shop-title').textContent = shop || 'Balaji Grocery Store';
  $('shop-title').setAttribute('href', area === 'shop' ? '#/shop' : '#/admin');
  $('area-label').textContent = t(area === 'shop' ? 'tagline' : 'adminLabel');
  $('switch-area').textContent = t(area === 'shop' ? 'toAdmin' : 'toShop');
  $('switch-area').setAttribute('href', area === 'shop' ? '#/admin' : '#/shop');
  document.title = (shop || 'Balaji Grocery Store') + ' · ' + t(area === 'shop' ? 'tagline' : 'adminLabel');
  const active = page === 'checkout' ? 'cart' : page === 'order' || page === 'confirmed' ? 'orders' : page;
  const inCart = H.cartCount();
  $('nav').replaceChildren(...NAV[area].map(([href, name, key]) => el('a', { href, 'aria-current': name === active ? 'page' : null },
    t(key), key === 'navCart' && inCart ? el('span', { class: 'count', id: 'cart-count' }, String(inCart)) : null)));
  $('nav').setAttribute('aria-label', t('mainMenu'));
  document.querySelectorAll('[data-t]').forEach(n => { n.textContent = t(n.dataset.t); });
  document.querySelectorAll('[data-t-label]').forEach(n => { n.setAttribute('aria-label', t(n.dataset.tLabel)); });
  document.querySelectorAll('[data-t-alt]').forEach(n => { n.setAttribute('alt', t(n.dataset.tAlt)); });
  const broken = H.ledger.broken || H.shopBox.broken;
  $('storage-warning').hidden = !broken;
  $('storage-text').textContent = broken ? t('eBrokenLong') : '';
  $('demo-banner').hidden = !H.shopBox.data.demo;
  $('footer-note').textContent = t(area === 'admin' ? 'footerAdmin' : 'footerShop');
}

/* Typed text, choices and focus survive a redraw of the same screen. */
function snapshot(root) {
  /* Fields still holding the value they were built with are not kept, so they follow newer stored data. */
  const fields = [...root.querySelectorAll('input[id], textarea[id], select[id]')].filter(n => n.type !== 'file')
    .filter(n => n.type === 'radio' || n.type === 'checkbox' || n.tagName === 'SELECT' || n.value !== n.defaultValue)
    .map(n => [n.id, n.type === 'radio' || n.type === 'checkbox' ? n.checked : n.value, n.type]);
  const open = [...root.querySelectorAll('details[id]')].map(n => [n.id, n.open]);
  const active = document.activeElement;
  return { fields, open, focus: active && root.contains(active) ? active.dataset.focus || active.id : '' };
}
function restore(root, s) {
  s.fields.forEach(([id, value, type]) => {
    const n = $(id);
    if (!n || !root.contains(n)) return;
    if (type === 'radio' || type === 'checkbox') n.checked = value; else n.value = value;
  });
  s.open.forEach(([id, value]) => { if ($(id)) $(id).open = value; });
  if (s.focus) {
    const n = root.querySelector(`[data-focus="${s.focus}"]`) || $(s.focus);
    if (n && root.contains(n)) n.focus({ preventScroll: true });
  }
}

H.render = ({ fresh = false } = {}) => {
  drawChrome();
  const ledger = where.area === 'admin' && where.page === 'ledger';
  $('ledger-view').hidden = !ledger;
  $('page').hidden = ledger;
  if (ledger) { $('page').replaceChildren(); drawnRoute = location.hash; H.ledgerUI.render(); return; }
  const pages = where.area === 'shop' ? H.shopPages : H.adminPages;
  const draw = pages[where.page];
  const result = draw ? draw(where.arg) : [H.emptyState(t('notFound'), el('a', { class: 'btn', href: '#/shop' }, t('navHome')))];
  const { nodes, after } = Array.isArray(result) ? { nodes: result } : result;
  const same = drawnRoute === location.hash && !fresh;
  const kept = same ? snapshot($('page')) : null;
  const message = same && $('page-msg') ? [$('page-msg').textContent, $('page-msg').className] : null;
  $('page').replaceChildren(el('p', { class: 'msg', id: 'page-msg', role: 'status' }), ...nodes.flat().filter(Boolean));
  if (kept) restore($('page'), kept);
  if (message) { $('page-msg').textContent = message[0]; $('page-msg').className = message[1]; }
  if (after) after();
  if (kept) restore($('page'), kept);
  drawnRoute = location.hash;
};

H.route = () => {
  H.closeViewer();
  let next = readRoute();
  if (next.redirect) { history.replaceState(null, '', next.redirect); next = readRoute(); }
  const moved = drawnRoute !== location.hash;
  where = next;
  if (moved) H.adminLeft();
  if (where.area === 'admin' && where.page === 'ledger') H.ledgerUI.show(where.arg || null);
  H.render();
  if (moved) {
    window.scrollTo(0, 0);
    /* Messages belong to the screen they appeared on. */
    ['cust-msg', 'import-msg', 'settings-msg', 'export-msg'].forEach(id => { $(id).textContent = ''; });
  }
};

H.dataReplaced = () => {
  H.render({ fresh: true });
  H.ledgerUI.refreshForms();
  H.ledgerUI.render();
  drawChrome();
};

$('lang').addEventListener('change', () => {
  H.lang = $('lang').value;
  try { localStorage.setItem(H.LANG, H.lang); } catch (e) {}
  H.ledgerUI.languageChanged();
  document.querySelectorAll('#ledger-view .msg').forEach(n => { n.textContent = ''; });
  H.render();
  document.querySelectorAll('#page .msg[id]').forEach(n => { n.textContent = ''; });
});

$('download-raw').addEventListener('click', () => {
  let raw = {};
  try { raw = { ledger: localStorage.getItem(H.KEY), store: localStorage.getItem(H.STORE_KEY) }; } catch (e) {}
  H.download('balaji-grocery-saved-data.json', JSON.stringify(raw), 'application/json');
});
$('skip').addEventListener('click', ev => { ev.preventDefault(); $('main').focus(); });

window.addEventListener('hashchange', H.route);
window.addEventListener('storage', e => {
  if (e.key !== null && ![H.KEY, H.STORE_KEY, H.CART_KEY, H.BACKUP].includes(e.key)) return;
  const before = H.ledger.raw + '\n' + H.shopBox.raw;
  H.ledger.reload(); H.shopBox.reload();
  const dataChanged = before !== H.ledger.raw + '\n' + H.shopBox.raw;
  if (where.page === 'ledger' && where.arg && !H.ledger.data.customers.some(c => c.phone === where.arg)) return H.route();
  if (!dataChanged && where.area === 'admin') return;
  H.render();
  /* Cart changes must not wipe something being typed in the ledger forms. */
  if (dataChanged) H.ledgerUI.refreshForms();
});

try { const saved = localStorage.getItem(H.LANG); if (H.TEXT[saved]) H.lang = saved; } catch (e) {}
$('lang').value = H.lang;
H.route();
})();
