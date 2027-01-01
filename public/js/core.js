// Shared helpers: DOM, API, units, dates, sheets, toasts and charts.
export const state = { me: null, meal: null, date: null };
export const MEALS = ['breakfast', 'lunch', 'dinner', 'snack'];
export const MEAL_NAMES = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snacks' };

const SVG_NS = 'http://www.w3.org/2000/svg';
export function h(tag, props, ...children) {
  const svg = tag.startsWith('svg:');
  const el = svg ? document.createElementNS(SVG_NS, tag.slice(4)) : document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === false || v === null || v === undefined) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value' && !svg) continue;
    else if (k === 'checked') el.checked = !!v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat(Infinity).filter((c) => c !== false && c !== null && c !== undefined));
  if (!svg && props && props.value !== undefined && props.value !== null) el.value = props.value;
  return el;
}

const ICONS = {
  home: 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  diary: 'M6 3h12a1 1 0 0 1 1 1v17l-3-2-2 2-2-2-2 2-2-2-3 2V4a1 1 0 0 1 1-1zm3 6h6M9 13h6',
  plus: 'M12 5v14M5 12h14',
  stats: 'M4 20V10m6 10V4m6 16v-7m4 7H2',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zm9 16-4-4',
  scan: 'M4 8V5a1 1 0 0 1 1-1h3m8 0h3a1 1 0 0 1 1 1v3m0 8v3a1 1 0 0 1-1 1h-3m-8 0H5a1 1 0 0 1-1-1v-3M8 8v8m3-8v8m2-8v8m3-8v8',
  camera: 'M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1zm8 2.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z',
  drop: 'M12 3s7 7.5 7 12a7 7 0 0 1-14 0c0-4.500 7-12 7-12z',
  scale: 'M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zm3 5a6 6 0 0 1 8 0l-3 3h-2z',
  left: 'm15 5-7 7 7 7',
  right: 'm9 5 7 7-7 7',
  x: 'M6 6l12 12M18 6 6 18',
  star: 'm12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z',
  trash: 'M5 7h14M10 7V4h4v3m-7 0 1 13h8l1-13',
  meals: 'M7 3v8m-3-8v5a3 3 0 0 0 6 0V3M7 11v10m10 0V3c-2 1-3.500 4-3.500 8H17',
  gear: 'M4 7h10m4 0h2M4 17h4m4 0h8M16 5v4M10 15v4',
  bolt: 'M13 3 5 14h6l-1 7 8-11h-6z',
  spark: 'M10 4l1.8 5.2L17 11l-5.2 1.8L10 18l-1.8-5.2L3 11l5.2-1.8zM18 3v5M15.500 5.5h5',
  minus: 'M5 12h14',
  user: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM5 21c1-4 4-6 7-6s6 2 7 6',
  target: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 5a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
  ruler: 'M3 17 17 3l4 4L7 21zm5-5 2 2m1-5 2 2m1-5 2 2',
  bell: 'M6 16v-5a6 6 0 0 1 12 0v5l2 2H4zm4 5h4',
  palette: 'M12 3a9 9 0 1 0 0 18c2 0 2-1.5 1.5-2.5s0-2.5 2-2.5H18a3 3 0 0 0 3-3c0-5.5-4-10-9-10zM7.5 11h.01M10.5 7.5h.01M15 8h.01',
  download: 'M12 4v11m-5-4 5 5 5-5M5 20h14',
  lock: 'M6 11h12v9H6zm2 0V8a4 4 0 0 1 8 0v3',
  image: 'M4 5h16v14H4zm0 11 5-5 4 4 3-3 4 4M15.5 9h.01',
  keypad: 'M4 6h16v12H4zm3 4h.01M11 10h.01M15 10h.01M8 14h8',
  trophy: 'M8 4h8v5a4 4 0 0 1-8 0zm0 2H4v1a4 4 0 0 0 4 4m8-5h4v1a4 4 0 0 1-4 4m-4 2v4m-4 3h8m-6-3h4v3h-4z',
  dumbbell: 'M3 9v6m3-9v12m12-12v12m3-9v6M6 12h12',
  league: 'M4 21V11h5v10m0 0V4h6v17m0 0v-7h5v7M2 21h20',
  shield: 'M12 3 4 6v6c0 5 4 8 8 9 4-1 8-4 8-9V6z',
};
export const icon = (name) => h('svg:svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.9, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }, h('svg:path', { d: ICONS[name] }));

export async function api(url, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: { 'X-Requested-With': 'gainit', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error("Can't reach the server. Check your connection.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status}).`);
    Object.assign(err, { status: res.status, code: data.code, data });
    if (data.code === 'NOT_MEMBER' && state.me) {
      state.me.member = null;
      location.hash = '#/join';
    }
    if (res.status === 401 && state.me) {
      state.me = null;
      location.hash = '#/login';
    }
    throw err;
  }
  return data;
}

// ---------- units (the server stores kg, cm and ml) ----------
export const units = () => state.me?.profile.units || { weight: 'lb', height: 'ftin', water: 'floz' };
const LB = 2.2046226218;
export const FLOZ = 29.5735;
export const toDisplayWeight = (kg, u = units().weight) => (kg === null || kg === undefined ? null : u === 'lb' ? kg * LB : kg);
export const toKg = (v, u = units().weight) => (u === 'lb' ? Number(v) / LB : Number(v));
export const fmtWeight = (kg) => (kg === null || kg === undefined ? '—' : `${fmt(toDisplayWeight(kg), 1)} ${units().weight}`);
export const waterValue = (ml, u = units().water) => (u === 'floz' ? ml / FLOZ : u === 'l' ? ml / 1000 : ml);
export const toMl = (v, u = units().water) => (u === 'floz' ? Number(v) * FLOZ : u === 'l' ? Number(v) * 1000 : Number(v));
export const UNIT_LABEL = { ml: 'ml', l: 'L', floz: 'fl oz' };
// Value for an input box: whole ml are stored, so round fl oz enough to read back what was typed.
export const waterInput = (ml, u = units().water) => trim(waterValue(ml, u), u === 'l' ? 2 : u === 'floz' ? 1 : 0);
export const fmtWater = (ml, u = units().water) => `${fmt(waterValue(ml, u), u === 'l' ? 2 : 0)} ${UNIT_LABEL[u]}`;
export const fmt = (n, d = 0) => (n === null || n === undefined || Number.isNaN(n) ? '—' : Number(n).toLocaleString('en-US', { maximumFractionDigits: d }));
export const trim = (n, d = 1) => (n === null || n === undefined ? '' : String(Math.round(n * 10 ** d) / 10 ** d));

// ---------- dates (local calendar days) ----------
export const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const today = () => iso(new Date());
export const parseDay = (s) => new Date(`${s}T12:00:00`);
export const addDays = (s, n) => {
  const d = parseDay(s);
  d.setDate(d.getDate() + n);
  return iso(d);
};
export const niceDate = (s) => (s === today() ? 'Today' : s === addDays(today(), -1) ? 'Yesterday' : parseDay(s).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' }));
export const shortDate = (s) => parseDay(s).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
export function defaultMeal() {
  const hour = new Date().getHours();
  return hour < 11 ? 'breakfast' : hour < 15 ? 'lunch' : hour >= 17 && hour < 22 ? 'dinner' : 'snack';
}

// ---------- UI building blocks ----------
// Only real form controls get a <label>: around a group of buttons, a tap on the text would press the first one.
export const field = (label, control) => h(/^(INPUT|SELECT|TEXTAREA)$/.test(control.tagName) ? 'label' : 'div', { class: 'field' }, h('span', null, label), control);
export const numberInput = (props) => h('input', { type: 'number', inputmode: 'decimal', step: 'any', min: 0, ...props });
export const select = (options, value, props = {}) => h('select', { ...props, value }, options.map(([v, label]) => h('option', { value: v }, label)));
export const spinner = () => h('div', { class: 'spinner', role: 'progressbar', 'aria-label': 'Loading' });
export const empty = (text) => h('div', { class: 'empty' }, text);
export const header = (title, ...right) => h('div', { class: 'head' }, h('h1', null, title), h('div', { class: 'row' }, ...right));
export const backLink = (href, label) => h('a', { class: 'back', href }, icon('left'), label);
export const mealSelect = (value, props) => select(MEALS.map((m) => [m, MEAL_NAMES[m]]), value, props);

export function segmented(options, value, onChange) {
  const el = h('div', { class: 'seg' });
  const draw = (v) => el.replaceChildren(...options.map(([key, label]) => h('button', {
    type: 'button', 'aria-pressed': String(key === v),
    onclick: () => { el.value = key; draw(key); onChange?.(key); },
  }, label)));
  el.value = value;
  draw(value);
  return el;
}

export function toast(message, { error = false, action, onAction } = {}) {
  const el = h('div', { class: `toast${error ? ' error' : ''}` }, h('span', null, message),
    action && h('button', { onclick: () => { el.remove(); onAction(); } }, action));
  document.getElementById('toasts').replaceChildren(el);
  setTimeout(() => el.remove(), error ? 5500 : action ? 5000 : 2600);
}

// Runs an async action from a button: blocks double taps and reports errors.
export async function act(button, fn) {
  if (button?.disabled) return undefined;
  if (button) button.disabled = true;
  try {
    return await fn();
  } catch (err) {
    toast(err.message, { error: true });
    return undefined;
  } finally {
    if (button) button.disabled = false;
  }
}

export const submitForm = (fn) => (e) => {
  e.preventDefault();
  act(e.submitter || e.target.querySelector('[type=submit]'), () => fn(e));
};

export function sheet(title, content, { accessory } = {}) {
  const host = document.getElementById('sheets');
  const vv = window.visualViewport;
  // Keep the sheet above the iPhone keyboard.
  const fit = () => {
    overlay.style.top = `${vv.offsetTop}px`;
    overlay.style.height = `${vv.height}px`;
    overlay.style.bottom = 'auto';
  };
  const close = () => {
    overlay.remove();
    document.removeEventListener('keydown', onKey);
    vv?.removeEventListener('resize', fit);
    vv?.removeEventListener('scroll', fit);
    if (!host.children.length) document.body.style.overflow = '';
  };
  const onKey = (e) => e.key === 'Escape' && host.lastElementChild === overlay && close();
  const grab = h('div', { class: 'grab' },
    h('div', { class: 'sheet-head' }, h('h3', { class: 'grow' }, title), accessory, h('button', { class: 'icon-btn sm', 'aria-label': 'Close', onclick: () => close() }, icon('x'))));
  const panel = h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, grab, h('div', { class: 'sheet-body' }, content));
  const overlay = h('div', { class: 'overlay', onclick: (e) => e.target === overlay && close() }, panel);
  overlay.close = close;

  // Swipe the handle down to dismiss.
  let from = null;
  grab.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    from = e.clientY;
    grab.setPointerCapture(e.pointerId);
  });
  grab.addEventListener('pointermove', (e) => { if (from !== null) panel.style.transform = `translateY(${Math.max(0, e.clientY - from)}px)`; });
  const release = (e) => {
    if (from === null) return;
    const moved = e.clientY - from;
    from = null;
    if (moved > 90) close();
    else panel.style.transform = '';
  };
  grab.addEventListener('pointerup', release);
  grab.addEventListener('pointercancel', release);

  host.append(overlay);
  document.body.style.overflow = 'hidden';
  document.addEventListener('keydown', onKey);
  vv?.addEventListener('resize', fit);
  vv?.addEventListener('scroll', fit);
  return { close, panel };
}
export const closeSheets = () => [...document.getElementById('sheets').children].forEach((o) => o.close());

export function confirmSheet(title, message, label = 'Delete') {
  return new Promise((resolve) => {
    const s = sheet(title, h('div', { class: 'stack' }, h('p', { class: 'muted' }, message),
      h('div', { class: 'grid2' },
        h('button', { class: 'btn', onclick: () => { s.close(); resolve(false); } }, 'Cancel'),
        h('button', { class: 'btn del', 'data-confirm': true, onclick: () => { s.close(); resolve(true); } }, label))));
  });
}

export const bar = (value, goal) => h('div', { class: 'bar' }, h('i', { style: `width:${Math.min(100, goal ? (value / goal) * 100 : 0)}%` }));

export function ring(value, goal, ...center) {
  const r = 87;
  const c = 2 * Math.PI * r;
  const pct = Math.min(1, goal ? value / goal : 0);
  return h('div', { class: 'ring-wrap', role: 'img', 'aria-label': `${fmt(value)} of ${fmt(goal)}` },
    h('svg:svg', { viewBox: '0 0 196 196' },
      h('svg:circle', { class: 'ring-bg', cx: 98, cy: 98, r, fill: 'none', 'stroke-width': 18 }),
      pct > 0 && h('svg:circle', { class: 'ring-fg', cx: 98, cy: 98, r, fill: 'none', 'stroke-width': 18, 'stroke-dasharray': c, 'stroke-dashoffset': c * (1 - pct) })),
    h('div', { class: 'ring-center' }, ...center));
}

// ---------- charts ----------
const W = 340;
const H = 150;
const PAD = { l: 34, r: 6, t: 8, b: 18 };
const axis = (min, max, y) => [max, (max + min) / 2, min].map((v) => [
  h('svg:line', { class: 'grid', x1: PAD.l, x2: W - PAD.r, y1: y(v), y2: y(v) }),
  h('svg:text', { x: PAD.l - 5, y: y(v) + 3, 'text-anchor': 'end' }, fmt(v, max - min < 10 ? 1 : 0)),
]);

export function barChart(labels, values, { goal, label = 'chart', whole = false } = {}) {
  if (!values.some((v) => v > 0)) return empty('No data in this range yet.');
  // Counts (like days) get whole numbers on the side.
  const max = whole ? Math.ceil(Math.max(goal || 0, ...values) / 2) * 2 : Math.max(goal || 0, ...values) * 1.08;
  const y = (v) => PAD.t + (1 - v / max) * (H - PAD.t - PAD.b);
  const step = (W - PAD.l - PAD.r) / values.length;
  const every = Math.ceil(values.length / 7);
  return h('svg:svg', { class: 'chart', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': label },
    axis(0, max, y),
    values.map((v, i) => h('svg:rect', { class: v ? 'col' : 'col zero', x: PAD.l + i * step + step * 0.18, y: v ? y(v) : y(0) - 1.5, width: Math.max(1, step * 0.64), height: v ? y(0) - y(v) : 1.5, rx: Math.min(3, step * 0.2) }, h('svg:title', null, `${labels[i]}: ${fmt(v)}`))),
    goal && h('svg:line', { class: 'goal', x1: PAD.l, x2: W - PAD.r, y1: y(goal), y2: y(goal) }),
    labels.map((l, i) => i % every === 0 && h('svg:text', { x: PAD.l + i * step + step / 2, y: H - 4, 'text-anchor': 'middle' }, l)));
}

// points: [{date, value}] placed by real date spacing.
export function lineChart(points, { target, label = 'chart', none = 'No weigh-ins in this range yet.' } = {}) {
  if (!points.length) return empty(none);
  const all = [...points.map((p) => p.value), ...(target ? [target] : [])];
  let min = Math.min(...all);
  let max = Math.max(...all);
  const pad = Math.max(1, (max - min) * 0.15);
  min -= pad;
  max += pad;
  const t0 = parseDay(points[0].date).getTime();
  const span = parseDay(points.at(-1).date).getTime() - t0;
  const x = (p) => PAD.l + 8 + (span ? (parseDay(p.date).getTime() - t0) / span : 0.5) * (W - PAD.l - PAD.r - 16);
  const y = (v) => PAD.t + (1 - (v - min) / (max - min)) * (H - PAD.t - PAD.b);
  return h('svg:svg', { class: 'chart', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': label },
    axis(min, max, y),
    target && h('svg:line', { class: 'goal', x1: PAD.l, x2: W - PAD.r, y1: y(target), y2: y(target) }),
    points.length > 1 && h('svg:polyline', { class: 'line', points: points.map((p) => `${x(p)},${y(p.value)}`).join(' ') }),
    points.map((p) => h('svg:circle', { class: 'dot', cx: x(p), cy: y(p.value), r: points.length > 40 ? 1.8 : 3.2 }, h('svg:title', null, `${p.date}: ${fmt(p.value, 1)}`))),
    h('svg:text', { x: PAD.l, y: H - 4 }, shortDate(points[0].date)),
    points.length > 1 && h('svg:text', { x: W - PAD.r, y: H - 4, 'text-anchor': 'end' }, shortDate(points.at(-1).date)));
}
