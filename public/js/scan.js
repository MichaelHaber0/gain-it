// Barcode scanner (live camera or photo) and photo food recognition.
import { h, api, state, toast, act, submitForm, sheet, field, numberInput, mealSelect, backLink, icon, empty, spinner, header, trim, niceDate, MEAL_NAMES } from './core.js';
import { foodSheet, customFoodSheet, foodSearch, quickAddSheet, target, foodRow } from './food.js';
import { aiSheet } from './account.js';

let stopCamera = () => {};
export const leaveScanner = () => stopCamera();

const loadScript = (src) => new Promise((resolve, reject) => {
  if (window.ZXingWASM) return resolve();
  const s = h('script', { src, onload: resolve, onerror: () => { s.remove(); reject(new Error('Could not load the barcode reader.')); } });
  document.head.append(s);
  return undefined;
});

let decoder;
async function getDecoder() {
  if (decoder) return decoder;
  if ('BarcodeDetector' in window) {
    const supported = await window.BarcodeDetector.getSupportedFormats().catch(() => []);
    if (supported.includes('ean_13') && supported.includes('upc_a')) {
      const detector = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e'] });
      decoder = async (canvas) => (await detector.detect(canvas))[0]?.rawValue || null;
      return decoder;
    }
  }
  await loadScript('/vendor/zxing.js');
  window.ZXingWASM.prepareZXingModule({ overrides: { locateFile: (p, prefix) => (p.endsWith('.wasm') ? '/vendor/zxing_reader.wasm' : prefix + p) } });
  decoder = async (canvas) => {
    const data = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, canvas.width, canvas.height);
    const found = await window.ZXingWASM.readBarcodes(data, { formats: ['EAN13', 'EAN8', 'UPCA', 'UPCE'], tryHarder: true, maxNumberOfSymbols: 1 });
    return found.find((r) => r.isValid !== false && r.text)?.text || null;
  };
  return decoder;
}

function drawTo(canvas, source, w, h2, max) {
  const scale = Math.min(1, max / Math.max(w, h2));
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h2 * scale);
  canvas.getContext('2d', { willReadFrequently: true }).drawImage(source, 0, 0, canvas.width, canvas.height);
}

export async function scanView({ query }) {
  if (query.get('meal')) state.meal = query.get('meal');
  if (query.get('date')) state.date = query.get('date');
  stopCamera();
  const video = h('video', { playsinline: true, muted: true, autoplay: true });
  video.muted = true;
  const box = h('div', { class: 'scanner', hidden: true }, video, h('div', { class: 'frame' }));
  const status = h('p', { class: 'muted center', 'data-status': true }, 'Point your iPhone at a barcode.');
  const result = h('div', { class: 'stack' });
  const start = h('button', { class: 'btn primary block', hidden: true, onclick: () => act(start, openCamera) }, icon('camera'), 'Start camera');
  const canvas = document.createElement('canvas');
  let looking = false;
  const history = h('div', { class: 'stack' });
  const showHistory = () => api('/api/foods/list/scanned').then(({ foods }) => history.replaceChildren(
    ...(foods.length ? [h('h2', null, 'Previously scanned'), h('div', { class: 'list' }, foods.slice(0, 10).map((f) => foodRow(f)))] : []))).catch(() => {});
  showHistory();

  async function found(code) {
    if (looking) return;
    looking = true;
    stopCamera();
    status.textContent = `Looking up ${code}…`;
    result.replaceChildren(spinner());
    try {
      const food = await api(`/api/barcode/${encodeURIComponent(code)}`);
      status.textContent = `Found: ${food.name}`;
      result.replaceChildren(h('button', { class: 'btn block', onclick: () => foodSheet(food) }, `Add ${food.name}`));
      foodSheet(food);
      showHistory();
    } catch (err) {
      if (err.code === 'NOT_FOUND' || err.code === 'NO_NUTRITION') {
        const prefill = { barcode: String(code).replace(/\D/g, ''), name: err.data.name, brand: err.data.brand };
        status.textContent = err.code === 'NOT_FOUND' ? `Barcode ${code} isn't in the database.` : err.message;
        result.replaceChildren(h('div', { class: 'card stack' },
          h('p', null, 'Add it once from the label and the next scan will find it.'),
          h('button', { class: 'btn primary block', onclick: () => customFoodSheet({ prefill }) }, 'Create this product')));
      } else {
        status.textContent = err.message;
        result.replaceChildren(h('button', { class: 'btn block', onclick: () => found(code) }, 'Try again'));
      }
    } finally {
      looking = false;
      start.hidden = false;
      start.lastChild.textContent = 'Scan another';
    }
  }

  async function openCamera() {
    result.replaceChildren();
    if (!navigator.mediaDevices?.getUserMedia) {
      status.textContent = 'The live camera needs a secure (https) address. Use “Use a photo” below instead.';
      start.hidden = false;
      return;
    }
    const [decode, stream] = await Promise.all([
      getDecoder(),
      navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false }).catch((err) => {
        status.textContent = err.name === 'NotAllowedError' ? 'Camera permission was denied. Allow it in your browser, or scan from a photo.' : 'No camera available. Scan from a photo or type the number.';
        return null;
      }),
    ]);
    if (!stream) { start.hidden = false; return; }
    let active = true;
    stopCamera = () => {
      active = false;
      stream.getTracks().forEach((t) => t.stop());
      box.hidden = true;
      start.hidden = false;
      stopCamera = () => {};
    };
    if (!box.isConnected) { stopCamera(); return; }
    video.srcObject = stream;
    box.hidden = false;
    start.hidden = true;
    status.textContent = 'Hold the barcode inside the frame.';
    await video.play().catch(() => {});
    (async function loop() {
      if (!active) return;
      if (!video.isConnected) { stopCamera(); return; }
      if (video.videoWidth) {
        drawTo(canvas, video, video.videoWidth, video.videoHeight, 1280);
        const code = await decode(canvas).catch(() => null);
        if (code && active) { navigator.vibrate?.(60); found(code); return; }
      }
      setTimeout(loop, 180);
    }());
  }

  const file = h('input', { type: 'file', accept: 'image/*', capture: 'environment', 'aria-label': 'Scan from a photo', onchange: () => act(null, async () => {
    const f = file.files[0];
    if (!f) return;
    stopCamera();
    status.textContent = 'Reading photo…';
    const bitmap = await createImageBitmap(f).catch(() => { throw new Error('That photo could not be opened.'); });
    const decode = await getDecoder();
    let code = null;
    for (const max of [1600, 1000, 2600]) {
      drawTo(canvas, bitmap, bitmap.width, bitmap.height, max);
      code = await decode(canvas).catch(() => null);
      if (code) break;
    }
    file.value = '';
    if (code) await found(code);
    else status.textContent = 'No barcode found in that photo. Get closer, keep it flat and well lit.';
  }) });

  const manual = h('input', { inputmode: 'numeric', placeholder: 'Barcode number', 'aria-label': 'Barcode number', required: true, pattern: '[0-9 ]{6,18}' });
  const manualForm = h('form', { class: 'row', hidden: true, onsubmit: submitForm(async () => { manual.blur(); stopCamera(); await found(manual.value.replace(/\s/g, '')); }) },
    h('div', { class: 'grow' }, manual), h('button', { class: 'btn primary', type: 'submit' }, 'Look up'));
  // Open the camera as soon as the screen is showing, like the iPhone scanner.
  setTimeout(() => { if (box.parentElement?.isConnected) act(null, openCamera); }, 80);

  return h('div', { class: 'stack' },
    backLink('#/add', 'Add food'),
    header('Scan', h('span', { class: 'badge' }, `${MEAL_NAMES[target().meal]} · ${niceDate(target().date)}`)),
    box, status, start,
    h('div', { class: 'grid2' },
      h('button', { type: 'button', class: 'btn', onclick: () => { manualForm.hidden = !manualForm.hidden; if (!manualForm.hidden) manual.focus(); } }, icon('keypad'), 'Type it'),
      h('label', { class: 'btn file-btn' }, icon('image'), 'Use a photo', file)),
    manualForm, result, history,
    h('p', { class: 'small muted center' }, 'Product data from Open Food Facts, a community database.'));
}

// ---------- photo recognition ----------
async function shrink(file) {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => { throw new Error('That photo could not be opened.'); });
  const canvas = document.createElement('canvas');
  drawTo(canvas, bitmap, bitmap.width, bitmap.height, 1280);
  return canvas.toDataURL('image/jpeg', 0.85);
}

const places = (k) => (k === 'kcal' || k === 'sodium' ? 0 : 1);
const MACROS = [['kcal', 'Calories'], ['protein', 'Protein (g)'], ['carbs', 'Carbs (g)'], ['fat', 'Fat (g)'], ['fiber', 'Fiber (g)'], ['sugar', 'Sugar (g)'], ['sodium', 'Sodium (mg)']];

function estimateCard(item) {
  let basis = { ...item };
  const include = h('input', { type: 'checkbox', checked: true, 'aria-label': `Include ${item.name}` });
  const name = h('input', { value: item.name, maxlength: 150, 'aria-label': 'Food name' });
  const grams = numberInput({ value: trim(item.grams), min: 1, 'aria-label': 'Portion weight' });
  const inputs = Object.fromEntries(MACROS.map(([k]) => [k, numberInput({ value: trim(item[k]), name: k })]));
  const note = h('span', { class: 'small muted' }, item.portion);
  const badge = h('span', { class: 'badge est' }, `≈ estimate · ${item.confidence} confidence`);

  grams.addEventListener('input', () => {
    const g = Number(grams.value);
    if (g > 0) for (const [k] of MACROS) inputs[k].value = basis[k] === null ? '' : trim((basis[k] * g) / basis.grams, places(k));
  });
  for (const [k] of MACROS) {
    inputs[k].addEventListener('input', () => {
      const g = Number(grams.value) || basis.grams;
      basis = { ...Object.fromEntries(MACROS.map(([n]) => [n, Number(inputs[n].value) || 0])), grams: g };
    });
  }

  const match = h('button', { type: 'button', class: 'btn', onclick: () => {
    const s = sheet('Correct the food', foodSearch({ initial: name.value, onPick: (food) => {
      const g = Number(grams.value) || 100;
      basis = { grams: 100, ...Object.fromEntries(MACROS.map(([k]) => [k, food[k]])) };
      name.value = food.name;
      for (const [k] of MACROS) inputs[k].value = food[k] === null ? '' : trim((food[k] * g) / 100, places(k));
      note.textContent = `Values from ${food.source === 'off' ? 'Open Food Facts' : food.source === 'usda' ? 'USDA reference' : 'your food'}; portion is still an estimate.`;
      s.close();
    } }).el);
  } }, icon('search'), 'Swap for a database food');

  const el = h('div', { class: 'card stack', 'data-estimate': true },
    h('div', { class: 'row' }, h('div', { class: 'grow' }, name), include),
    h('div', { class: 'row between wrap' }, badge, note),
    h('div', { class: 'grid2' }, field(item.liquid ? 'Amount (ml)' : 'Portion (g)', grams), field('Calories', inputs.kcal)),
    h('div', { class: 'grid2' }, field('Protein (g)', inputs.protein), field('Carbs (g)', inputs.carbs), field('Fat (g)', inputs.fat), field('Sugar (g)', inputs.sugar)),
    h('details', null, h('summary', null, 'Fiber, sodium'),
      h('div', { class: 'grid2' }, field('Fiber (g)', inputs.fiber), field('Sodium (mg)', inputs.sodium))),
    match);
  el.read = () => include.checked && {
    name: name.value.trim() || item.name, grams: Number(grams.value), liquid: item.liquid, portion: item.portion, source: 'ai',
    ...Object.fromEntries(MACROS.map(([k]) => [k, inputs[k].value])),
  };
  return el;
}

export async function photoView({ query }) {
  if (query.get('meal')) state.meal = query.get('meal');
  if (query.get('date')) state.date = query.get('date');
  stopCamera();
  const { meal, date } = target();
  let image = null;
  const preview = h('img', { class: 'preview', alt: 'Your food photo', hidden: true });
  const placeholder = h('div', { class: 'dropzone' }, icon('camera'), h('h3', null, 'Snap your meal or drink'), h('p', { class: 'small' }, 'You check the estimate before anything is saved.'));
  const hint = h('input', { placeholder: 'Add a note (optional): 2 scoops, whole milk', maxlength: 200, 'aria-label': 'Note about the photo', hidden: true });
  const result = h('div', { class: 'stack' });
  const analyze = h('button', { class: 'btn primary block', hidden: true, onclick: () => act(analyze, run) }, 'Analyze photo');
  hint.addEventListener('input', () => { if (image) analyze.hidden = false; });

  async function run() {
    result.replaceChildren(spinner(), h('p', { class: 'center muted' }, 'Estimating…'));
    let data;
    try {
      data = await api('/api/recognize', { method: 'POST', body: { image, hint: hint.value } });
    } catch (err) {
      result.replaceChildren(h('div', { class: 'card stack' }, h('p', null, err.message),
        h('button', { class: 'btn block', onclick: () => quickAddSheet({ meal, date }) }, 'Enter it manually')));
      return;
    }
    if (!data.items.length) {
      result.replaceChildren(empty(data.notes || 'No food or drink was recognized. Try another photo.'));
      return;
    }
    const cards = data.items.map(estimateCard);
    const mealPick = mealSelect(meal, { 'aria-label': 'Meal' });
    const save = h('button', { class: 'btn primary block', onclick: () => act(save, async () => {
      const chosen = cards.map((c) => c.read()).filter(Boolean);
      if (!chosen.length) throw new Error('Switch on at least one item.');
      if (chosen.some((c) => !(c.grams > 0) || c.kcal === '')) throw new Error('Each item needs a portion and calories.');
      // Remove each card as it saves so a retry after an error never logs twice.
      for (const card of cards.filter((c) => c.isConnected)) {
        const quick = card.read();
        if (!quick) continue;
        await api('/api/entries', { method: 'POST', body: { quick, meal: mealPick.value, date } });
        card.remove();
      }
      toast(`Saved ${chosen.length} item${chosen.length > 1 ? 's' : ''} to ${MEAL_NAMES[mealPick.value].toLowerCase()}`);
      location.hash = `#/diary?date=${date}`;
    }) }, 'Confirm and save');
    // The same photo isn't sent twice by accident. Changing the note brings the button back.
    analyze.hidden = true;
    result.replaceChildren(
      h('p', { class: 'small muted' }, `These are estimates from a photo, not measurements. ${data.notes}`),
      ...cards, field('Meal', mealPick), save);
  }

  const picker = (label, capture, cls, ic) => {
    const input = h('input', { type: 'file', accept: 'image/*', capture: capture || null, 'aria-label': label, onchange: () => act(null, async () => {
      if (!input.files[0]) return;
      image = await shrink(input.files[0]);
      preview.src = image;
      preview.hidden = false;
      placeholder.hidden = true;
      analyze.hidden = false;
      hint.hidden = false;
      result.replaceChildren();
      input.value = '';
    }) });
    return h('label', { class: `btn block file-btn ${cls}` }, icon(ic), label, input);
  };

  const offCard = !state.me.ai.configured && h('div', { class: 'card stack' },
    h('h3', null, 'Photo recognition is not switched on'),
    h('p', { class: 'muted small' }, 'Paste your AI key once and it is remembered.'),
    h('button', { class: 'btn', type: 'button', onclick: () => aiSheet(() => { if (state.me.ai.configured) offCard.remove(); }) }, 'Add AI key'));

  return h('div', { class: 'stack' },
    backLink('#/add', 'Add food'),
    header('Photo', h('span', { class: 'badge' }, `${MEAL_NAMES[meal]} · ${niceDate(date)}`)),
    offCard,
    placeholder, preview, hint, analyze,
    h('div', { class: 'grid2' }, picker('Take photo', 'environment', '', 'camera'), picker('Choose photo', null, '', 'image')),
    result);
}
