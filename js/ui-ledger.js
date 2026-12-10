/* Customer ledger screens (the original Hisaab, with fixes). */
(() => {
'use strict';
const H = window.H;
const { $, el, t, say, money, balanceOf } = H;

let view = 'all', currentPhone = null, editingId = null, editingSnapshot = '', viewerReturn = null;
const db = () => H.ledger.data;
const current = () => db().customers.find(c => c.phone === currentPhone);
const balanceClass = b => 'amt ' + (b > 0 ? 'due' : 'paid');
const errorKey = code => t(code);

const remindButton = c => el('a', { class: 'btn wa', 'data-remind': c.phone, href: H.reminderLink(c), target: '_blank', rel: 'noopener' }, t('remind'));
/* In the customer list a customer who is ahead shows "Advance ₹500" instead of a bare negative number. */
function listBalance(bal) {
  if (bal >= 0) return balanceBlock(bal);
  return el('span', { class: balanceClass(bal) }, el('span', { 'data-balance': '', 'data-advance': '' }, t('advanceHeld', { amt: money(-bal) })));
}
function balanceBlock(bal) {
  return el('span', { class: balanceClass(bal) },
    el('span', { 'data-balance': '' }, money(bal)),
    bal < 0 ? el('span', { class: 'muted' }, ' ' + t('advance')) : null);
}

/* ---------- list ---------- */
function renderHome() {
  const q = $('search').value.trim().toLowerCase();
  const digits = /^[\d\s+()-]+$/.test(q) ? q.replace(/\D/g, '') : '';
  let list = db().customers.filter(c => !q || c.name.toLowerCase().includes(q) || c.phone.includes(q) || (digits && c.phone.includes(digits)));
  if (view === 'overdue') {
    list = list.filter(c => balanceOf(c) > 0).sort((a, b) => H.overdueInfo(b).days - H.overdueInfo(a).days || balanceOf(b) - balanceOf(a));
  }
  $('list').replaceChildren(...list.map(c => {
    const info = view === 'overdue' ? H.overdueInfo(c) : null;
    return el('li', { class: 'row', 'data-customer': c.phone },
      el('a', { class: 'open', href: '#c/' + c.phone },
        el('span', { class: 'who' }, el('strong', {}, c.name), el('span', { class: 'muted' }, c.phone),
          info ? el('span', { class: 'muted block', 'data-days': info.days }, t(info.paid ? 'sincePay' : 'never', { n: info.days })) : null),
        listBalance(balanceOf(c))),
      el('div', { class: 'actions' }, remindButton(c)));
  }));
  $('empty').textContent = list.length ? '' : t(!db().customers.length ? 'noCustomers' : q ? 'noMatch' : 'noOverdue');
  for (const [id, name] of [['tab-all', 'all'], ['tab-overdue', 'overdue']]) {
    $(id).className = view === name ? '' : 'ghost';
    $(id).setAttribute('aria-pressed', String(view === name));
  }
  $('overdue-hint').hidden = view !== 'overdue';
  $('import-undo').hidden = H.undoInfo() === null;
}

/* ---------- one customer ---------- */
const M = H.model;
const rowLabel = e => {
  const r = M.read(e);
  if (r.kind === 'adjustment' && e.type === 'payment' && r.pocket === 'advance') return t('row_toAdvance');
  if (r.kind === 'adjustment' && e.type === 'credit' && r.order) return t('row_fromOrder');
  return t('row_' + M.rowType(e));
};
const statusBadge = s => el('span', { class: 'badge st-' + s, 'data-status': s }, t('st_' + s));
const methodText = m => (m ? t('m_' + m) : '');

function renderCustomer() {
  const c = current(), s = M.summary(c);
  $('cust-head').setAttribute('data-customer', c.phone);
  $('cust-head').replaceChildren(
    el('div', { class: 'open' },
      el('span', { class: 'who' }, el('strong', {}, c.name), el('span', { class: 'muted' }, c.phone)),
      balanceBlock(balanceOf(c))),
    el('div', { class: 'actions' }, remindButton(c)));
  const tile = (key, value, attr) => el('div', { class: 'tile' }, el('span', { class: 'muted' }, t(key)), el('strong', { [attr]: '' }, money(value)));
  $('money-card').replaceChildren(el('h2', {}, t('moneyTitle')),
    el('div', { class: 'tiles' }, tile('dues', s.dues, 'data-dues'), tile('advTile', s.advance, 'data-adv'), tile('netBal', s.net, 'data-net')),
    el('p', { class: 'muted' }, t('moneyRule')),
    s.orders.length && s.earlier !== 0 ? el('p', { class: 'muted', 'data-earlier': '' }, t('earlierLine', { amt: money(s.earlier) })) : null);
  renderOrders(c, s);
  const sorted = [...c.entries].sort(H.newestFirst);
  $('entries').replaceChildren(...(sorted.length ? sorted.map(entryRow) : [el('li', { class: 'muted' }, t('noEntries'))]));
  $('delete-customer').replaceChildren(H.confirmButton(t('delCustomer'), { id: 'cust-delete' }, deleteCustomer));
  $('delete-customer-warn').textContent = balanceOf(c) ? t('delCustomerBalance', { amt: money(balanceOf(c)) }) : t('delCustomerHint');
  syncEntryForm();
}

const bySeqAsc = (a, b) => a.seq - b.seq;
function historyRow(e) {
  const r = M.read(e);
  const bits = [H.niceDate(e.date), rowLabel(e), methodText(r.method), e.note].filter(Boolean);
  return el('li', { class: 'hist', 'data-hist': M.rowType(e) }, el('span', {}, bits.join(' · ')), el('span', { class: 'amt' }, money(e.paise)));
}
function renderOrders(c, s) {
  const orders = [...s.orders].sort((a, b) => b.date.localeCompare(a.date) || (a.id < b.id ? 1 : -1));
  $('orders-card').hidden = !orders.length;
  const line = (key, value, attr) => el('div', {}, el('span', { class: 'muted' }, t(key)), el('strong', { [attr]: '' }, money(value)));
  $('orders-list').replaceChildren(...orders.map(o => el('li', { class: 'row order', 'data-order': o.id },
    el('div', { class: 'entry' },
      el('div', { class: 'who' }, el('strong', {}, t('orderN', { id: o.id })), el('span', { class: 'muted' }, t('orderedOn', { date: H.niceDate(o.date) }))),
      statusBadge(o.status)),
    el('div', { class: 'figs' }, line('ordered', o.ordered, 'data-ordered'), o.returned ? line('returned', o.returned, 'data-returned') : null,
      line('paid', o.paid, 'data-paid'), line('outstanding', Math.max(0, o.outstanding), 'data-outstanding')),
    el('ul', { class: 'history' }, ...[...o.entries].sort(bySeqAsc).map(historyRow)),
    el('div', { class: 'actions' },
      o.outstanding > 0 ? el('button', { type: 'button', class: 'ghost', 'data-add-payment': o.id, onclick: () => prefill('payment', o.id) }, t('addPayment')) : null,
      o.outstanding > 0 && s.available > 0 ? el('button', { type: 'button', class: 'ghost', 'data-use-advance': o.id, onclick: () => prefill('useadv', o.id) }, t('tUseAdv')) : null,
      o.ordered - o.returned > 0 ? el('button', { type: 'button', class: 'ghost', 'data-return': o.id, onclick: () => prefill('return', o.id) }, t('tReturn')) : null))));
  /* Advance money and every refund, in one place. */
  const money2 = c.entries.filter(e => { const r = M.read(e); return r.pocket === 'advance' || r.kind === 'refund' || (r.kind === 'adjustment' && r.pocket !== 'order' && e.type === 'credit' && !r.order); });
  $('advance-card').hidden = !money2.length && !s.available;
  $('advance-list').replaceChildren(
    el('li', { class: 'row' }, el('div', { class: 'entry' }, el('strong', {}, t('advAvail')), el('strong', { 'data-available': '' }, money(s.available)))),
    ...money2.sort((a, b) => b.seq - a.seq).map(e => historyRow(e)),
    s.available > 0 ? el('li', { class: 'actions' }, el('button', { type: 'button', class: 'ghost', 'data-do-refund': '', onclick: () => prefill('refund') }, t('tRefund'))) : null);
}

function entryRow(e) {
  const remove = H.confirmButton(t('del'), { 'data-delete': e.id }, () => {
    const next = H.ledger.copy();
    const c = next.customers.find(x => x.phone === currentPhone);
    if (!c) return;
    const target = c.entries.find(x => x.id === e.id);
    let count = 1;
    try { count = target ? M.remove(next, c, target) : 0; }
    catch (err) { if (err instanceof H.AppError) { H.render(); return say('entry-msg', H.errorText(err), true); } throw err; }
    const error = H.ledger.commit(next);
    if (error) { H.render(); return say('entry-msg', errorKey(error), true); }
    if (editingId === e.id) resetEntryForm();
    H.render();
    say('entry-msg', count > 1 ? t('deletedMany', { n: count }) : t('deleted'), false);
  });
  const shot = e.shot ? el('button', { type: 'button', class: 'shot-btn', 'aria-label': t('viewShot'), onclick: ev => openViewer(e.shot, ev.currentTarget) },
    el('img', { 'data-shot': '', src: e.shot, alt: t('shotAlt') })) : null;
  const r = M.read(e);
  return el('li', { class: 'row', 'data-entry': e.type, 'data-kind': M.rowType(e) },
    el('div', { class: 'entry' },
      el('div', { class: 'who' }, el('strong', {}, rowLabel(e)),
        el('span', { class: 'muted' }, H.niceDate(e.date) + (e.note ? ' · ' + e.note : '')),
        r.order ? el('span', { class: 'tag' }, t('orderN', { id: r.order })) : null,
        r.pocket === 'advance' ? el('span', { class: 'tag' }, t('advTile')) : null,
        r.method ? el('span', { class: 'tag' }, methodText(r.method)) : null,
        e.orderId && !r.order ? el('span', { class: 'tag' }, t('fromOrder')) : null),
      el('span', { class: 'amt ' + (e.type === 'credit' ? 'due' : 'paid') }, (e.type === 'credit' ? '+ ' : '− ') + money(e.paise))),
    shot,
    el('div', { class: 'actions' }, el('button', { type: 'button', class: 'ghost', 'data-edit': e.id, onclick: () => startEdit(e) }, t('edit')), remove));
}

/* ---------- screenshot viewer ---------- */
function openViewer(src, from) {
  viewerReturn = from;
  $('viewer-img').src = src;
  $('viewer').hidden = false;
  document.body.classList.add('locked');
  $('viewer-close').focus();
}
H.closeViewer = () => {
  if ($('viewer').hidden) return;
  $('viewer').hidden = true;
  $('viewer-img').removeAttribute('src');
  document.body.classList.remove('locked');
  if (viewerReturn && viewerReturn.isConnected) viewerReturn.focus();
};

/* ---------- entry form ---------- */
const form = $('entry-form');
const chosenType = () => form.elements.type.value;
const editedEntry = () => { const c = current(); return c && c.entries.find(e => e.id === editingId); };
const token = () => 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
let submitId = token(), confirmSig = '';
const trackedType = e => { const k = M.read(e).kind; return k === 'adjustment' ? 'adj' : k === 'credit' ? 'credit' : k; };
const setType = v => form.querySelectorAll('input[name=type]').forEach(r => { r.checked = r.value === v; });

/* Rebuilds a list only if its choices changed, so a dropdown being used keeps its focus. */
function setOptions(select, opts) {
  const same = [...select.options].map(o => o.value + '|' + o.textContent).join('\n') === opts.map(o => o[0] + '|' + o[1]).join('\n');
  if (same) return;
  const keep = select.value;
  select.replaceChildren(...opts.map(([v, l]) => el('option', { value: v }, l)));
  select.value = opts.some(o => o[0] === keep) ? keep : opts[0][0];
}
function fillMethod(withBlank) {
  const keep = $('method').value;
  setOptions($('method'), [...(withBlank ? [['', '—']] : []), ...M.METHODS.map(m => [m, t('m_' + m)])]);
  if (!keep && !withBlank) $('method').value = 'cash';
}
/* The list of places a payment, return or advance can go. */
function fillTarget(type) {
  const c = current();
  if (!c) return;
  const s = M.summary(c);
  const opts = [['', t(type === 'return' ? 'chooseOrder' : 'chooseWhere')]];
  const due = s.orders.filter(o => o.outstanding > 0).map(o => ['o:' + o.id, t('optOrder', { id: o.id, amt: money(o.outstanding) })]);
  if (type === 'payment') opts.push(...due, ['previous', t('optPrevious', { amt: money(Math.max(0, s.earlier)) })], ['advance', t('optAdvance')]);
  else if (type === 'useadv') opts.push(...due, ['previous', t('optPrevious', { amt: money(Math.max(0, s.earlier)) })]);
  else if (type === 'return') s.orders.filter(o => o.ordered - o.returned > 0).forEach(o => opts.push(['o:' + o.id, t('optReturn', { id: o.id, amt: money(o.net) })]));
  setOptions($('target'), opts);
  $('target-label').textContent = t({ return: 'returnFor', useadv: 'useAdvOn' }[type] || 'payFor');
}
function syncEntryForm() {
  const editing = editedEntry();
  const tracked = !!(editing && M.tracked(editing));
  const type = tracked ? trackedType(editing) : chosenType();
  const payment = type === 'payment';
  const saved = !!(editing && editing.shot);
  form.querySelectorAll('[data-new-only]').forEach(l => { l.hidden = !!editing; });
  form.querySelectorAll('input[name=type]').forEach(r => { r.disabled = tracked; });
  $('amount').readOnly = tracked;
  $('order-id-row').hidden = !!editing || type !== 'order';
  $('target-row').hidden = !!editing || !['payment', 'return', 'useadv'].includes(type);
  $('method-row').hidden = !(payment || type === 'refund');
  fillMethod(!!editing);
  if (!editing) { fillTarget(type); $('method').value = $('method').value || 'cash'; }
  $('type-help').textContent = tracked ? t('trackedEditHelp') : editing ? '' : t('help_' + type);
  $('return-hint').hidden = !!editing || type !== 'return';
  /* Stay visible while a saved screenshot is at stake, so it is never dropped silently. */
  $('shot-wrap').hidden = !payment && !saved;
  $('shot-pick').hidden = !payment;
  $('remove-shot-wrap').hidden = !saved;
  $('entry-title').textContent = t(editingId ? 'editEntry' : 'newEntry');
  $('entry-save').textContent = confirmSig ? t('confirmExtra') : t(editingId ? 'update' : 'saveEntry');
  $('edit-cancel').hidden = !editingId;
}
function resetEntryForm() {
  H.clearReading();
  editingId = null; editingSnapshot = ''; confirmSig = ''; submitId = token();
  form.reset();
  $('date').value = H.today();
  $('date').max = H.today();
  $('entry-msg').textContent = '';
  syncEntryForm();
}
function prefill(type, order) {
  resetEntryForm();
  setType(type);
  syncEntryForm();
  if (order) $('target').value = 'o:' + order;
  $('amount').focus();
  $('entry-title').scrollIntoView({ block: 'start' });
}
function startEdit(e) {
  resetEntryForm();
  editingId = e.id;
  editingSnapshot = JSON.stringify(e);
  if (M.tracked(e)) setType(trackedType(e)); else form.elements.type.value = e.type;
  $('amount').value = String(e.paise / 100);
  $('date').value = e.date;
  /* An older entry may carry a later date (imported data); do not block editing it. */
  if (e.date > H.today()) $('date').max = e.date;
  $('note').value = e.note;
  renderCustomer();
  $('method').value = M.read(e).method;
  $('entry-title').scrollIntoView({ block: 'start' });
}

let saving = false;
form.addEventListener('submit', async ev => {
  ev.preventDefault();
  if (saving) return;
  const phone = currentPhone, id = editingId, snapshot = editingSnapshot;
  const before = editedEntry();
  const tracked = !!(before && M.tracked(before));
  const type = tracked ? null : chosenType();
  const paise = tracked ? before.paise : H.parseAmount($('amount').value);
  const date = $('date').value, note = $('note').value.trim(), method = $('method').value;
  const target = $('target').value, orderText = $('order-id').value.trim();
  if (paise === null) return say('entry-msg', t('eAmount'), true);
  if (!H.validDate(date)) return say('entry-msg', t('eDate'), true);
  if (date > H.today() && !(before && before.date === date)) return say('entry-msg', t('eFuture'), true);
  if (!id) {
    if (type === 'order' && !M.validOrderId(orderText)) return say('entry-msg', t('eOrderId'), true);
    if (type === 'payment' && !target) return say('entry-msg', t('ePayTo'), true);
    if ((type === 'return' || type === 'useadv') && !target) return say('entry-msg', t(type === 'return' ? 'eChooseOrder' : 'ePayTo'), true);
  }
  const wantsShot = tracked ? before.type === 'payment' : type === 'payment';
  const file = wantsShot ? $('shot-input').files[0] : null;
  const removeShot = !!id && $('remove-shot').checked;
  if (!wantsShot && before && before.shot && !removeShot) return say('entry-msg', t('eKeepShot'), true);
  const sig = JSON.stringify([phone, submitId, type, target, paise, date, method, note, orderText, H.ledger.raw]);
  saving = true; $('entry-save').disabled = true;
  try {
    let shot = null;
    if (file) {
      try { shot = await H.shrink(file); }
      catch (e) { return say('entry-msg', t('eImage'), true); }
    }
    const next = H.ledger.copy();
    const c = next.customers.find(x => x.phone === phone);
    if (!c) { H.route(); return; }
    let entry = c.entries.find(x => x.id === id);
    if (id && (!entry || JSON.stringify(entry) !== snapshot)) {
      /* Deleted or changed in another tab: never bring it back or overwrite it. */
      resetEntryForm(); H.render();
      return say('entry-msg', t('eEntryChanged'), true);
    }
    const where = target.startsWith('o:') ? target.slice(2) : '';
    try {
      if (id && tracked) {
        M.editTracked(next, c, entry, { date, note, method });
        if (shot) entry.shot = shot; else if (removeShot) entry.shot = null;
      } else if (id) {
        M.guard(c, () => {
          Object.assign(entry, { type, paise, date, note });
          if (type === 'payment' && method) entry.method = method; else delete entry.method;
          if (shot) entry.shot = shot; else if (removeShot) entry.shot = null;
        }, 'eEditBreaks');
      } else if (type === 'credit') {
        if (next.customers.some(x => x.entries.some(e => e.id === submitId))) throw new H.AppError('eDupSubmit');
        next.seq += 1;
        c.entries.push({ id: submitId, seq: next.seq, type, paise, date, note, shot: null });
      } else if (type === 'order') M.addOrder(next, c, { order: orderText, date, paise, note, id: submitId });
      else if (type === 'payment') {
        const res = M.addPayment(next, c, { order: where, to: where ? '' : target, paise, date, method, note, shot, id: submitId, confirmed: confirmSig === sig });
        if (res.confirm) {
          confirmSig = sig; syncEntryForm();
          return say('entry-msg', t('confirmExtraMsg', { extra: money(res.confirm.extra), out: money(res.confirm.out), order: res.confirm.order }), true);
        }
      } else if (type === 'return') M.addReturn(next, c, { order: where, paise, date, note, id: submitId });
      else if (type === 'refund') M.addRefund(next, c, { paise, date, method, note, id: submitId });
      else if (type === 'useadv') M.useAdvance(next, c, { order: where, to: where ? '' : target, paise, date, note, id: submitId });
    } catch (e) {
      if (e instanceof H.AppError) { confirmSig = ''; syncEntryForm(); return say('entry-msg', H.errorText(e), true); }
      throw e;
    }
    const error = H.ledger.commit(next);
    if (error) { H.render(); return say('entry-msg', errorKey(error), true); }
    if (currentPhone === phone) { resetEntryForm(); H.render(); say('entry-msg', t('saved'), false); }
    else H.render();
  } finally {
    saving = false; $('entry-save').disabled = false;
  }
});
form.addEventListener('change', ev => {
  if (ev.target.id === 'shot-input') {
    if (ev.target.files.length) { setType('payment'); H.readShot(ev.target.files[0]); }
    else H.clearReading();
  }
  if (ev.target.name === 'type') {
    if (chosenType() !== 'payment') H.clearReading();
    else if ($('shot-input').files.length) H.readShot($('shot-input').files[0]);
    $('entry-msg').textContent = '';
  }
  confirmSig = '';
  syncEntryForm();
});
form.addEventListener('input', () => { if (confirmSig) { confirmSig = ''; syncEntryForm(); } });
$('amount').addEventListener('input', H.forgetAutoAmount);
$('edit-cancel').addEventListener('click', () => { resetEntryForm(); H.render(); });

/* ---------- customers ---------- */
function checkCustomer(name, phone, ownPhone) {
  if (!name) return 'eName';
  if (!H.validPhone(phone)) return 'ePhone';
  if (phone !== ownPhone && db().customers.some(c => c.phone === phone)) return 'eDup';
  return null;
}
$('customer-form').addEventListener('submit', ev => {
  ev.preventDefault();
  const name = $('cust-name').value.trim(), phone = $('cust-phone').value.trim();
  const invalid = checkCustomer(name, phone, null);
  if (invalid) return say('cust-msg', t(invalid), true);
  const next = H.ledger.copy();
  next.customers.push({ name, phone, entries: [] });
  const error = H.ledger.commit(next);
  if (error) { H.render(); return say('cust-msg', errorKey(error), true); }
  $('customer-form').reset(); $('search').value = ''; view = 'all';
  H.render();
  say('cust-msg', t('custAdded', { name }), false);
});

function fillCustomerEdit(force) {
  const c = current();
  refill('edit-name', c ? c.name : '', force);
  refill('edit-phone', c ? c.phone : '', force);
  if (force) $('cust-edit-msg').textContent = '';
}
$('cust-edit-form').addEventListener('submit', ev => {
  ev.preventDefault();
  const name = $('edit-name').value.trim(), phone = $('edit-phone').value.trim();
  const invalid = checkCustomer(name, phone, currentPhone);
  if (invalid) return say('cust-edit-msg', t(invalid), true);
  const next = H.ledger.copy();
  const c = next.customers.find(x => x.phone === currentPhone);
  if (!c) return H.route();
  const oldPhone = c.phone, before = H.ledger.raw;
  Object.assign(c, { name, phone });
  let error = H.ledger.commit(next);
  if (!error && phone !== oldPhone) {
    /* Open store orders must follow the new number, or their credit would start a second customer. */
    const store = H.shopBox.copy();
    store.orders.forEach(o => { if ((o.status === 'placed' || o.status === 'accepted') && o.customer.phone === oldPhone) o.customer.phone = phone; });
    error = H.shopBox.commit(store);
    if (error) H.ledger.restore(before);
  }
  if (error) { H.render(); return say('cust-edit-msg', errorKey(error), true); }
  currentPhone = phone;
  markFilled(['edit-name', 'edit-phone']);
  history.replaceState(null, '', '#c/' + phone);
  H.render();
  say('cust-edit-msg', t('saved'), false);
});
function deleteCustomer() {
  const next = H.ledger.copy();
  next.customers = next.customers.filter(c => c.phone !== currentPhone);
  const error = H.ledger.commit(next);
  if (error) { H.render(); return say('cust-edit-msg', errorKey(error), true); }
  location.hash = '#/admin/ledger';
}

/* ---------- import, export, undo ---------- */
let pending = null; /* an import waiting for the second tap */
function resetPending() {
  pending = null;
  $('import-go').textContent = t('importGo');
  $('import-go').classList.remove('armed-import');
}
function ask(signature, message, label = 'importConfirm') {
  pending = signature;
  $('import-go').textContent = t(label);
  $('import-go').classList.add('armed-import');
  say('import-msg', message, true);
}
/* Tells the person, in words, which dates were converted and how they were read. */
const dateText = p => {
  const d = p.dateNotes;
  if (!d || !d.count) return '';
  return t('dateRead', { n: d.count, ex: d.pairs.map(x => x.from + ' → ' + H.niceDate(x.to)).join('; ') });
};
$('import-box').addEventListener('input', () => { resetPending(); $('import-msg').textContent = ''; });
$('import-file').addEventListener('change', async () => {
  const file = $('import-file').files[0];
  if (!file) return;
  resetPending();
  if (!/\.(json|csv|txt)$/i.test(file.name)) { $('import-file').value = ''; return say('import-msg', t('iFileType'), true); }
  if (file.size > 12e6) { $('import-file').value = ''; return say('import-msg', t('iFileBig'), true); }
  try { $('import-box').value = await file.text(); say('import-msg', t('fileReady', { name: file.name }), false); }
  catch (e) { say('import-msg', t('iFileRead'), true); }
  $('import-file').value = '';
});
$('import-go').addEventListener('click', () => {
  const text = $('import-box').value;
  let parsed;
  try { parsed = H.parseImport(text); }
  catch (e) { resetPending(); return say('import-msg', H.errorText(e) + ' ' + t('nothingChanged'), true); }
  const replacesStore = parsed.kind === 'backup';
  const destructive = db().customers.length > 0 || (replacesStore && H.hasStoreData());
  const signature = text + '|' + H.ledger.raw + '|' + (replacesStore ? H.shopBox.raw : '');
  let withoutUndo = false;
  /* Dates that could mean two different days are never accepted without a second tap. */
  const checkDates = !!(parsed.dateNotes && parsed.dateNotes.check);
  if (destructive || checkDates) {
    if (!pending || pending.signature !== signature) {
      const key = replacesStore ? 'confirmBackup' : parsed.kind === 'csv' ? 'confirmCsv' : 'confirmImport';
      const linked = replacesStore ? 0 : H.shopBox.data.orders.filter(o => o.posted && o.status === 'delivered').length;
      const base = destructive ? t(key, { old: db().customers.length, n: parsed.ledger.customers.length }) : t('confirmDates');
      return ask({ signature }, base + (checkDates ? ' ' + t('confirmDatesMore') : '') + (dateText(parsed) ? ' ' + dateText(parsed) : '') +
        (linked ? ' ' + t('linkedWarn', { n: linked }) : ''), destructive ? 'importConfirm' : 'importConfirmDates');
    }
    withoutUndo = !!pending.withoutUndo;
  }
  const error = H.replaceData(parsed.ledger, parsed.store || null, { withoutUndo });
  if (error === 'eNoUndo') return ask({ signature, withoutUndo: true }, t('confirmNoUndo'));
  resetPending();
  if (error) return say('import-msg', t(error) + ' ' + t('nothingChanged'), true);
  const entries = parsed.ledger.customers.reduce((s, c) => s + c.entries.length, 0);
  $('import-box').value = ''; $('search').value = ''; view = 'all';
  H.dataReplaced();
  say('import-msg', t('imported', { c: parsed.ledger.customers.length, e: entries }) +
    (parsed.droppedShots ? ' ' + t('droppedShots', { n: parsed.droppedShots }) : '') + (dateText(parsed) ? ' ' + dateText(parsed) : ''), false);
  $('import-msg').scrollIntoView({ block: 'center' });
});

let undoArmed = false;
$('import-undo').addEventListener('click', () => {
  const info = H.undoInfo();
  if (!info) return;
  if (info.changed && !undoArmed) {
    undoArmed = true;
    $('import-undo').textContent = t('undoConfirm');
    return say('import-msg', t('undoWarn'), true);
  }
  undoArmed = false;
  const error = H.undoImport();
  $('import-undo').textContent = t('undo');
  if (error) return say('import-msg', typeof error === 'object' ? t(error.key, error.vars) : t(error), true);
  H.dataReplaced();
  say('import-msg', t('undone'), false);
});

$('export-csv').addEventListener('click', () => {
  if (!db().customers.length) return say('export-msg', t('nothingToExport'), true);
  H.downloadCsv('balaji-grocery-ledger', H.ledgerCsvRows(db()));
  say('export-msg', t('downloaded'), false);
});
$('export-json').addEventListener('click', () => {
  H.download('balaji-grocery-backup-' + H.today() + '.json', H.fullBackup(), 'application/json');
  say('export-msg', t('downloaded'), false);
});

/* ---------- settings ---------- */
/* Fills a field, but never over text the person is in the middle of typing. */
function refill(id, value, force) {
  const n = $(id);
  if (force || n.dataset.filled === undefined || n.value === n.dataset.filled) n.value = value;
  n.dataset.filled = value;
}
const markFilled = ids => ids.forEach(id => { $(id).dataset.filled = $(id).value; });
function fillSettings(force) {
  refill('shop-name', db().shop, force);
  refill('upi-id', db().upi, force);
  refill('shop-phone', H.shopBox.data.settings.phone, force);
  if (force) $('settings-msg').textContent = '';
}
$('settings-form').addEventListener('submit', ev => {
  ev.preventDefault();
  const upi = $('upi-id').value.trim(), phone = $('shop-phone').value.trim();
  if (upi && !H.validUpi(upi)) return say('settings-msg', t('eUpi'), true);
  if (phone && !H.validPhone(phone)) return say('settings-msg', t('ePhone'), true);
  const before = H.ledger.raw;
  const next = H.ledger.copy();
  next.shop = $('shop-name').value.trim(); next.upi = upi;
  let error = H.ledger.commit(next);
  if (!error && phone !== H.shopBox.data.settings.phone) {
    const store = H.shopBox.copy();
    store.settings.phone = phone;
    error = H.shopBox.commit(store);
    if (error) H.ledger.restore(before);
  }
  if (error) { H.render(); return say('settings-msg', t(error), true); }
  H.render();
  markFilled(['shop-name', 'upi-id', 'shop-phone']);
  say('settings-msg', t('saved'), false);
});

$('search').addEventListener('input', renderHome);
$('tab-all').addEventListener('click', () => { view = 'all'; renderHome(); });
$('tab-overdue').addEventListener('click', () => { view = 'overdue'; renderHome(); });
$('viewer-close').addEventListener('click', H.closeViewer);
$('viewer').addEventListener('click', ev => { if (ev.target === $('viewer')) H.closeViewer(); });
document.addEventListener('keydown', e => {
  if ($('viewer').hidden) return;
  if (e.key === 'Escape') H.closeViewer();
  if (e.key === 'Tab') { e.preventDefault(); $('viewer-close').focus(); }
});

H.ledgerUI = {
  /* phone is null for the customer list */
  show(phone) {
    if (phone !== currentPhone) {
      currentPhone = phone;
      resetEntryForm();
      $('cust-edit-box').open = false;
      fillCustomerEdit(true);
    }
    resetPending();
    undoArmed = false;
  },
  render() {
    const g = H.collectTotals(db());
    $('total-outstanding').textContent = money(g.collect);
    $('advance-note').textContent = g.ahead ? t('dashAhead', { amt: money(g.ahead) }) : '';
    $('net-note').textContent = g.ahead ? t('dashNet', { amt: money(g.net) }) : '';
    $('import-undo').textContent = t(undoArmed ? 'undoConfirm' : 'undo');
    $('import-go').textContent = t(pending ? 'importConfirm' : 'importGo');
    const onCustomer = !!current();
    $('home').hidden = onCustomer;
    $('customer').hidden = !onCustomer;
    if (onCustomer) { $('list').replaceChildren(); renderCustomer(); }
    else {
      currentPhone = null;
      $('cust-head').replaceChildren(); $('cust-head').removeAttribute('data-customer'); $('entries').replaceChildren();
      renderHome();
    }
  },
  /* Called after import, undo, demo load, or a change made in another tab. */
  refreshForms() {
    resetPending();
    undoArmed = false;
    fillSettings();
    fillCustomerEdit();
    if (editingId) {
      const e = editedEntry();
      if (!e || JSON.stringify(e) !== editingSnapshot) { resetEntryForm(); say('entry-msg', t('eEntryChanged'), true); }
    }
  },
  languageChanged() {
    resetPending();
    $('ocr-status').textContent = ''; $('ocr-choices').replaceChildren();
  }
};
resetEntryForm();
fillSettings(true);
})();
