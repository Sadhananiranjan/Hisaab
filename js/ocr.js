/* Reading the amount from a payment screenshot. Moved from the original app. */
(() => {
'use strict';
const H = window.H;
const { $, el, t, say, parseAmount } = H;
const rupees = H.money;
/* ---------- reading the amount from a payment screenshot ----------
   Uses the Tesseract.js text reader, downloaded only when a picture is chosen.
   The picture is read on this phone and is not uploaded. */
const OCR_SRC = 'https://cdn.jsdelivr.net/npm/tesseract.js@7.0.0/dist/tesseract.min.js';
const OCR_HASH = 'sha384-2BQ3U3OdKOb0Uczxqr41I9UvZkzr4V9Hv8uSzMMZAlmhsFClvdZX5wi5fDCzG+tM';
let ocrWorker = null, ocrRun = 0, autoAmount = null;

function getWorker() {
  if (!ocrWorker) {
    ocrWorker = new Promise((resolve, reject) => {
      if (window.Tesseract) return resolve();
      const tag = el('script', { src: OCR_SRC, integrity: OCR_HASH, crossorigin: 'anonymous' });
      tag.onload = resolve;
      tag.onerror = () => { tag.remove(); reject(new Error('offline')); };
      document.head.append(tag);
    }).then(() => window.Tesseract.createWorker('eng', 1, { errorHandler: () => {} }))
      .then(async w => { await w.setParameters({ tessedit_pageseg_mode: '3' }); return w; });
    ocrWorker.catch(() => { ocrWorker = null; });
  }
  return ocrWorker;
}

/* Grey picture with dark text on a light background, at a chosen width. */
function prepare(bitmap, width) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = Math.min(2600, Math.max(1, Math.round(bitmap.height * width / bitmap.width)));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, width, Math.round(bitmap.height * width / bitmap.width));
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height), px = image.data;
  let sum = 0;
  for (let i = 0; i < px.length; i += 4) { const g = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2]; px[i] = px[i + 1] = px[i + 2] = g; sum += g; }
  if (sum / (px.length / 4) < 110) for (let i = 0; i < px.length; i += 4) px[i] = px[i + 1] = px[i + 2] = 255 - px[i];
  ctx.putImageData(image, 0, 0);
  return canvas;
}

function amountInWords(text) {
  const m = text.match(/rupees\s+([a-z\s-]+?)\s+only/i);
  if (!m) return null;
  const small = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
  const tens = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
  const scale = { thousand: 1000, lakh: 100000, crore: 10000000 };
  let total = 0, part = 0;
  for (const w of m[1].toLowerCase().split(/[\s-]+/)) {
    if (small.includes(w)) part += small.indexOf(w);
    else if (w in tens) part += tens[w];
    else if (w === 'hundred') part *= 100;
    else if (w in scale) { total += part * scale[w]; part = 0; }
    else if (w !== 'and') return null;
  }
  return (total + part) * 100 || null;
}

/* Returns the likely amounts in paise: one if fairly clear, two if the user must choose. */
function findAmounts(lines) {
  for (const l of lines) { const words = amountInWords(l.text); if (words) return [words]; }
  const NUM = '(\\d{1,3}(?:,\\d{2,3})+|\\d{1,7})(\\.\\d{1,2})?(?:\\s?/-)?';
  const marked = new RegExp('(?:₹|\\bRs\\.?|\\bINR)\\s*' + NUM + '(?![\\d,])', 'i');
  const symbol = new RegExp('(?:^|\\s)[₹¥%<€£=&R]\\s?' + NUM + '$');
  const alone = new RegExp('^' + NUM + '$');
  const sure = [], bare = [];
  for (const l of lines) {
    const text = l.text.trim();
    if (/balance|cashback|reward/i.test(text)) continue;
    let m = text.match(marked) || text.match(symbol);
    if (m) { const p = parseAmount(m[1] + (m[2] || '')); if (p) sure.push({ p, size: l.size }); continue; }
    m = text.match(alone);
    if (m && !/^(19|20)\d\d$/.test(text)) { const p = parseAmount(m[1] + (m[2] || '')); if (p) bare.push({ p, size: l.size, num: m[1], dec: m[2] || '' }); }
  }
  /* biggest text wins, then the amount seen most often */
  const best = list => {
    const score = c => Math.max(...list.filter(x => x.p === c.p).map(x => x.size));
    const count = c => list.filter(x => x.p === c.p).length;
    return [...list].sort((a, b) => (Math.abs(score(b) - score(a)) > score(a) * 0.15 ? score(b) - score(a) : count(b) - count(a)))[0];
  };
  const big = bare.length ? best(bare) : null;
  if (sure.length) return [best(sure).p];
  if (!big) return [];
  /* The rupee sign is often read as a leading 3, for example Rs 5 as "35". */
  const rest = big.num.slice(1);
  if (big.num[0] === '3' && /^[1-9]/.test(rest)) {
    const without = parseAmount(rest + big.dec);
    if (bare.some(x => x.p === without)) return [without];
    return [without, big.p];
  }
  return [big.p];
}

async function readAmounts(file) {
  const worker = await getWorker();
  const bitmap = await createImageBitmap(file);
  const lines = [];
  for (const width of [720, 1080]) {
    const { data } = await worker.recognize(prepare(bitmap, width), {}, { blocks: true, text: true });
    (data.blocks || []).forEach(b => b.paragraphs.forEach(p => p.lines.forEach(l =>
      lines.push({ text: l.text.trim(), size: (l.bbox.y1 - l.bbox.y0) / width }))));
  }
  bitmap.close();
  return findAmounts(lines);
}

/* Forget any reading in progress and remove an amount that came from a picture. */
function clearReading() {
  ocrRun += 1;
  if (autoAmount !== null && $('amount').value === autoAmount) $('amount').value = '';
  autoAmount = null;
  $('ocr-status').textContent = '';
  $('ocr-choices').replaceChildren();
}

async function readShot(file) {
  clearReading();
  const run = ocrRun;
  say('ocr-status', t('ocrBusy'), false);
  let found = [], timer;
  try {
    found = await Promise.race([readAmounts(file), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('slow')), 60000); })]);
  } catch (e) { found = []; }
  clearTimeout(timer);
  if (run !== ocrRun) return;
  if (!found.length) return say('ocr-status', t('ocrNone'), true);
  const field = $('amount');
  if (found.length === 1 && !field.value.trim()) {
    field.value = autoAmount = String(found[0] / 100);
    return say('ocr-status', t('ocrFilled', { amt: rupees(found[0]) }), false);
  }
  if (found.length === 1 && parseAmount(field.value) === found[0]) { $('ocr-status').textContent = ''; return; }
  say('ocr-status', t('ocrPick'), false);
  $('ocr-choices').replaceChildren(...found.map(p => el('button', { type: 'button', class: 'ghost', 'data-ocr': String(p / 100), onclick: () => {
    field.value = String(p / 100); autoAmount = field.value;
    $('ocr-choices').replaceChildren();
    say('ocr-status', t('ocrFilled', { amt: rupees(p) }), false);
  } }, t('ocrUse', { amt: rupees(p) }))));
}

H.readShot = readShot;
H.clearReading = clearReading;
H.forgetAutoAmount = () => { autoAmount = null; };
H.findAmounts = findAmounts;
})();
