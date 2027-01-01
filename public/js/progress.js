// Progress: private photos, body measurements and the charts shown on Profile.
import { h, api, state, sheet, toast, act, submitForm, field, numberInput, select, segmented, icon, empty, header, backLink, lineChart, barChart, fmt, trim, today, addDays, niceDate, shortDate, parseDay, units, toDisplayWeight, fmtWeight, confirmSheet } from './core.js';
import { weightSheet } from './pages.js';
import { progressSheet } from './train.js';
import { refresh } from './app.js';

const POSES = [['front', 'Front'], ['side', 'Side'], ['back', 'Back']];
const poseName = (pose) => POSES.find(([key]) => key === pose)?.[1] || 'Photo';
let lastPose = 'front';
let filter = 'all';

// ---------- photos ----------
// The chosen photo is redrawn as a smaller JPEG before it is sent. That also drops the place and camera details inside it.
function draw(bitmap, max, quality) {
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', quality);
}

async function newPhoto(file) {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => { throw new Error('That photo could not be opened.'); });
  let quality = 0.85;
  let image = draw(bitmap, 1280, quality);
  while (image.length > 800_000 && quality > 0.4) image = draw(bitmap, 1280, (quality -= 0.1));
  const thumb = draw(bitmap, 360, 0.72);
  const pose = segmented(POSES, lastPose);
  const date = h('input', { type: 'date', value: today(), max: today(), required: true, 'aria-label': 'Date' });
  const note = h('input', { maxlength: 200, placeholder: 'Optional', 'aria-label': 'Note' });
  const s = sheet('New photo', h('form', { class: 'stack', onsubmit: submitForm(async () => {
    await api('/api/photos', { method: 'POST', body: { image, thumb, date: date.value, pose: pose.value, note: note.value } });
    lastPose = pose.value;
    s.close();
    toast('Photo saved');
    refresh();
  }) },
    h('img', { class: 'photo-full', src: image, alt: 'Your new photo' }),
    pose, field('Date', date), field('Note', note),
    h('button', { class: 'btn primary block', type: 'submit' }, 'Save photo')));
}

// One button: the iPhone then offers the camera or the photo library.
function addButton(label, cls) {
  const input = h('input', { type: 'file', accept: 'image/*', 'aria-label': label, onchange: () => {
    const file = input.files[0];
    input.value = '';
    if (file) act(null, () => newPhoto(file));
  } });
  return h('label', { class: `${cls} file-btn` }, icon('camera'), label, input);
}

const thumbnail = (p, onclick) => h('button', { type: 'button', class: 'shot', 'aria-label': `${poseName(p.pose)} photo, ${niceDate(p.date)}`, onclick },
  h('img', { src: `/api/photos/${p.id}/thumb`, alt: '' }), h('span', null, shortDate(p.date)));

function compare(photos, pose) {
  const same = photos.filter((p) => p.pose === pose);
  const list = same.length > 1 ? same : photos;
  const column = (first, label) => {
    const img = h('img', { alt: `${label} photo` });
    const pick = select(list.map((p) => [String(p.id), `${shortDate(p.date)}, ${poseName(p.pose).toLowerCase()}`]), String(first.id), { 'aria-label': `${label} date` });
    const show = () => img.setAttribute('src', `/api/photos/${pick.value}`);
    pick.addEventListener('change', show);
    show();
    return h('div', { class: 'stack tight' }, h('b', { class: 'center' }, label), img, pick);
  };
  sheet('Before and after', h('div', { class: 'versus' }, column(list[0], 'Before'), column(list.at(-1), 'After')));
}

function openPhoto(p, photos) {
  const s = sheet(`${poseName(p.pose)}, ${niceDate(p.date)}`, h('div', { class: 'stack' },
    h('img', { class: 'photo-full', src: `/api/photos/${p.id}`, alt: `${poseName(p.pose)} photo from ${shortDate(p.date)}` }),
    p.note && h('p', null, p.note),
    photos.length > 1 && h('button', { class: 'btn block', onclick: () => { s.close(); compare(photos, p.pose); } }, 'Compare before and after'),
    h('button', { class: 'btn plain del', onclick: async () => {
      if (!(await confirmSheet('Delete this photo?', 'It is removed for good.'))) return;
      await act(null, async () => {
        await api(`/api/photos/${p.id}`, { method: 'DELETE' });
        s.close();
        toast('Photo deleted');
        refresh();
      });
    } }, 'Delete photo')));
}

const privacyNote = () => h('p', { class: 'private muted small' }, icon('lock'), "Friends and the commissioner can't open these.");

export async function photosView() {
  const { photos, limit } = await api('/api/photos');
  const shown = filter === 'all' ? photos : photos.filter((p) => p.pose === filter);
  const months = new Map();
  for (const p of [...shown].reverse()) {
    const key = parseDay(p.date).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    if (!months.has(key)) months.set(key, []);
    months.get(key).push(p);
  }
  return h('div', { class: 'stack' },
    backLink('#/profile', 'Profile'),
    header('Progress photos'),
    privacyNote(),
    photos.length < limit ? addButton('Add photo', 'btn primary block') : h('p', { class: 'muted' }, `You have ${limit} photos. Delete one to add another.`),
    photos.length > 1 && h('button', { class: 'btn block', onclick: () => compare(photos, photos.at(-1).pose) }, 'Compare before and after'),
    photos.length > 0 && segmented([['all', 'All'], ...POSES], filter, (value) => { filter = value; refresh(); }),
    !shown.length && empty(photos.length ? 'No photos of this pose yet.' : 'Take one every week or two, in the same spot and light.'),
    [...months].map(([month, list]) => [h('h2', null, month), h('div', { class: 'shots' }, list.map((p) => thumbnail(p, () => openPhoto(p, photos))))]));
}

// ---------- body measurements ----------
const MEASURES = [['waist', 'Waist'], ['chest', 'Chest'], ['arm', 'Arm'], ['thigh', 'Thigh'], ['hips', 'Hips']];
const lengthUnit = () => (units().height === 'cm' ? 'cm' : 'in');
const toLength = (cm) => (lengthUnit() === 'cm' ? cm : cm / 2.54);
const toCm = (v) => (lengthUnit() === 'cm' ? Number(v) : Number(v) * 2.54);
const change = (n, d = 1) => `${n > 0.04 ? '+' : ''}${fmt(n, d)}`;

function measureSheet() {
  const u = lengthUnit();
  const inputs = MEASURES.map(([key, label]) => [key, label, numberInput({ 'aria-label': `${label} (${u})` })]);
  const date = h('input', { type: 'date', value: today(), max: today(), required: true, 'aria-label': 'Date' });
  const s = sheet('Body measurements', h('form', { class: 'stack', onsubmit: submitForm(async () => {
    const body = { date: date.value };
    for (const [key, , input] of inputs) if (input.value !== '') body[key] = toCm(input.value);
    await api('/api/measures', { method: 'POST', body });
    s.close();
    toast('Measurements saved');
    refresh();
  }) },
    h('p', { class: 'muted small' }, 'Fill in any of them.'),
    h('div', { class: 'grid2' }, inputs.map(([, label, input]) => field(`${label} (${u})`, input))),
    field('Date', date),
    h('button', { class: 'btn primary block', type: 'submit' }, 'Save measurements')));
}

function measureHistory(key, label, measures) {
  const points = measures.filter((m) => m[key] !== null).map((m) => ({ date: m.date, value: toLength(m[key]) }));
  const s = sheet(label, h('div', { class: 'stack' },
    lineChart(points, { label: `${label} over time` }),
    h('div', { class: 'list' }, [...points].reverse().map((p) => h('div', { class: 'item' },
      h('span', { class: 'grow name' }, niceDate(p.date)),
      h('span', { class: 'value' }, `${trim(p.value, 1)} ${lengthUnit()}`),
      h('button', { class: 'icon-btn sm', 'aria-label': `Delete measurements from ${shortDate(p.date)}`, onclick: async () => {
        if (!(await confirmSheet('Delete this day?', 'All measurements from that day are removed.'))) return;
        await act(null, async () => {
          await api(`/api/measures/${p.date}`, { method: 'DELETE' });
          s.close();
          refresh();
        });
      } }, icon('trash')))))));
}

// ---------- the cards on Profile ----------
const cardHead = (title, side) => h('div', { class: 'row between' }, h('h3', null, title), side && h('span', { class: 'muted small' }, side));

function photoCard(photos) {
  const latest = photos.slice(-3).reverse();
  return h('section', { class: 'card stack', 'data-card': 'photos' },
    cardHead('Photos', photos.length ? `${photos.length} saved` : ''),
    privacyNote(),
    latest.length > 0 && h('div', { class: 'shots' }, latest.map((p) => thumbnail(p, () => openPhoto(p, photos)))),
    h('div', { class: 'grid2' }, addButton('Add photo', 'btn sm primary'), h('a', { class: 'btn sm', href: '#/photos' }, 'All photos')));
}

function weightCard(weights) {
  const p = state.me.profile;
  const current = weights.at(-1)?.kg ?? p.weight_kg;
  const start = p.start_weight_kg ?? weights[0]?.kg ?? current;
  const points = weights.filter((w) => w.date >= addDays(today(), -89)).map((w) => ({ date: w.date, value: toDisplayWeight(w.kg) }));
  return h('section', { class: 'card stack', 'data-card': 'weight' },
    cardHead('Weight', p.target_weight_kg ? `Goal ${fmtWeight(p.target_weight_kg)}` : ''),
    current > 0 && h('div', { class: 'row between' }, h('span', { class: 'big' }, fmtWeight(current)), h('span', { class: 'accent' }, `${change(toDisplayWeight(current - start))} ${units().weight} since start`)),
    points.length > 1 && lineChart(points, { target: p.target_weight_kg ? toDisplayWeight(p.target_weight_kg) : undefined, label: 'Weight over 90 days' }),
    h('div', { class: 'grid2' }, h('button', { class: 'btn sm', onclick: weightSheet }, 'Log weight'), h('a', { class: 'btn sm', href: '#/weight' }, 'History')));
}

// The best of every exercise, most recently trained first (workouts arrive newest first).
function bests(workouts) {
  const found = new Map();
  for (const w of workouts) for (const e of w.exercises) {
    const b = found.get(e.name) || { name: e.name, max: 0, kg: 0, reps: 0, most: 0, sec: 0, m: 0 };
    for (const s of e.sets) {
      const max = s.kg > 0 && s.reps > 0 ? s.kg * (1 + Math.min(s.reps, 12) / 30) : 0;
      if (max > b.max) Object.assign(b, { max, kg: s.kg, reps: s.reps });
      b.most = Math.max(b.most, s.reps || 0);
      b.sec = Math.max(b.sec, s.sec || 0);
      b.m = Math.max(b.m, s.m || 0);
    }
    found.set(e.name, b);
  }
  return [...found.values()];
}

function bestText(b) {
  const u = units().weight;
  if (b.max) return `${trim(toDisplayWeight(b.kg), 1)} ${u} × ${b.reps}`;
  if (b.most) return `${b.most} reps`;
  const far = units().weight === 'lb' ? [b.m / 1609.344, 'mi'] : [b.m / 1000, 'km'];
  return [b.sec && (b.sec >= 60 ? `${trim(b.sec / 60, 1)} min` : `${b.sec}s`), b.m && `${trim(far[0], 2)} ${far[1]}`].filter(Boolean).join(', ');
}

function strengthCard(workouts) {
  const all = bests(workouts);
  return h('section', { class: 'card stack tight', 'data-card': 'bests' },
    cardHead('Personal bests', all.length ? 'Tap for the chart' : ''),
    !all.length && h('p', { class: 'muted small' }, 'Log a workout with sets and your bests show up here.'),
    all.slice(0, 5).map((b) => h('button', { class: 'best', onclick: (e) => act(e.currentTarget, () => progressSheet(b.name)) },
      h('span', { class: 'grow' }, b.name), h('b', null, bestText(b)), icon('right'))),
    all.length > 5 && h('a', { class: 'btn plain', href: '#/workouts' }, `All ${all.length} exercises`));
}

function trainingCard(workouts) {
  const monday = (date) => addDays(date, -((parseDay(date).getDay() + 6) % 7));
  const weeks = Array.from({ length: 8 }, (_, i) => addDays(monday(today()), -7 * (7 - i)));
  const days = weeks.map((week) => new Set(workouts.filter((w) => monday(w.date) === week).map((w) => w.date)).size);
  const goal = state.me.profile.workout_days || 4;
  return h('section', { class: 'card stack', 'data-card': 'training' },
    cardHead('Training days a week', `${days.at(-1)} of ${goal} this week`),
    barChart(weeks.map(shortDate), days, { goal, whole: true, label: 'Training days per week, last 8 weeks' }),
    h('a', { class: 'btn sm', href: '#/workouts' }, 'Workouts'));
}

function measureCard(measures) {
  const rows = MEASURES.map(([key, label]) => {
    const list = measures.filter((m) => m[key] !== null);
    if (!list.length) return null;
    const now = toLength(list.at(-1)[key]);
    return h('button', { class: 'best', onclick: () => measureHistory(key, label, measures) },
      h('span', { class: 'grow' }, label),
      list.length > 1 && h('span', { class: 'accent small' }, change(now - toLength(list[0][key]))),
      h('b', null, `${trim(now, 1)} ${lengthUnit()}`), icon('right'));
  }).filter(Boolean);
  return h('section', { class: 'card stack tight', 'data-card': 'body' },
    cardHead('Body measurements', rows.length ? 'Only you' : ''),
    !rows.length && h('p', { class: 'muted small' }, 'Waist, chest, arms and more. Only you can see them.'),
    rows,
    h('button', { class: 'btn sm', onclick: measureSheet }, 'Add measurements'));
}

function foodCard({ summary: s }) {
  const stat = (value, label) => h('div', { class: 'stat' }, h('b', null, value), h('span', null, label));
  return h('a', { class: 'card stack', href: '#/stats', 'data-card': 'food' },
    cardHead('Food, last 7 days', 'Charts'),
    h('div', { class: 'grid3 center' }, stat(fmt(s.avg_kcal), 'calories a day'), stat(`${fmt(s.avg_protein)}g`, 'protein a day'), stat(`${s.logged_days}/7`, 'days logged')));
}

export async function progressCards() {
  const [{ photos }, { weights }, { workouts }, { measures }, stats] = await Promise.all([
    api('/api/photos'), api('/api/weights'), api('/api/workouts'), api('/api/measures'), api(`/api/stats?from=${addDays(today(), -6)}&to=${today()}`),
  ]);
  return [h('h2', null, 'Progress'), photoCard(photos), weightCard(weights), trainingCard(workouts), strengthCard(workouts), measureCard(measures), foodCard(stats)];
}
