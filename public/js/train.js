// Track tab: food diary and workouts.
import { h, api, state, sheet, closeSheets, toast, act, submitForm, field, numberInput, icon, empty, header, backLink, lineChart, fmt, trim, today, niceDate, units, toDisplayWeight, toKg, confirmSheet } from './core.js';
import { diaryView } from './pages.js';
import { refresh } from './app.js';

const switcher = (on) => h('nav', { class: 'tabs' }, h('a', { href: '#/diary', 'aria-current': on === 'food' ? 'page' : null }, 'Food'), h('a', { href: '#/workouts', 'aria-current': on === 'work' ? 'page' : null }, 'Workouts'));

export async function foodView(route) {
  const el = await diaryView(route);
  el.prepend(switcher('food'));
  return el;
}

// The workout being written survives moving around the app.
let draft = null;
const newId = () => globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
const weightIn = (kg) => (kg ? trim(toDisplayWeight(kg), 1) : '');
const blank = (from) => ({
  id: null, client_id: newId(), date: today(), name: from?.name || 'Workout', minutes: '',
  exercises: (from?.exercises || []).map((e) => ({ name: e.name, sets: e.sets.map((s) => ({ reps: String(s.reps), weight: weightIn(s.kg) })) })),
});

function start(from) {
  draft = blank(from);
  location.hash = '#/workout';
}
function edit(w) {
  draft = { ...blank(w), id: w.id, date: w.date, minutes: w.minutes || '' };
  location.hash = '#/workout';
}

async function progressSheet(name) {
  const { points } = await api(`/api/exercises/${encodeURIComponent(name)}`);
  const u = units().weight;
  sheet(name, h('div', { class: 'stack' },
    h('p', { class: 'muted small' }, `Estimated one-rep max (${u})`),
    lineChart(points.filter((p) => p.best > 0).map((p) => ({ date: p.date, value: toDisplayWeight(p.best) })), { label: `${name} progress` }),
    h('div', { class: 'list' }, [...points].reverse().slice(0, 12).map((p) => h('div', { class: 'item' }, h('span', { class: 'grow name' }, niceDate(p.date)), h('span', { class: 'value' }, `${p.sets} sets, ${p.reps} reps${p.top ? `, top ${weightIn(p.top)} ${u}` : ''}`))))));
}

// One number for everything lifted today. It replaces any total typed earlier today.
export async function liftedSheet() {
  const u = units().weight;
  const { workouts } = await api('/api/workouts');
  const old = workouts.filter((w) => w.date === today() && !w.sets && w.volume > 0);
  const total = numberInput({ required: true, value: old[0] ? trim(toDisplayWeight(old[0].volume), 0) : '', 'aria-label': 'Total lifted today' });
  const s = sheet('What you lifted today', h('form', { class: 'stack', onsubmit: submitForm(async () => {
    const kg = toKg(total.value);
    if (!old.some((w) => w.volume === Math.round(kg))) {
      await api('/api/workouts', { method: 'POST', body: { client_id: `total-${Date.now()}`, date: today(), name: 'Total lifted', lifted_kg: kg, exercises: [] } });
      for (const w of old) await api(`/api/workouts/${w.id}`, { method: 'DELETE' });
    }
    s.close();
    toast('Total saved');
    refresh();
  }) },
    field(`Total weight (${u})`, total),
    h('button', { class: 'btn primary block', type: 'submit' }, 'Save total'),
    h('button', { class: 'btn plain', type: 'button', onclick: () => { s.close(); location.hash = '#/workouts'; } }, 'Log set by set instead')));
}

export async function workoutsView() {
  const data = await api('/api/workouts');
  const u = units().weight;
  const since = new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10);
  const week = data.workouts.filter((w) => w.date >= since);
  const stat = (label, value) => h('div', { class: 'stat' }, h('b', null, value), h('span', null, label));
  const done = [...new Set(data.workouts.flatMap((w) => w.exercises.map((e) => e.name)))].sort();
  const row = (w) => h('button', { class: 'item', onclick: () => {
    sheet(w.name, h('div', { class: 'stack' },
      h('div', { class: 'list' }, w.exercises.map((e) => h('div', { class: 'item' }, h('div', { class: 'grow' }, h('span', { class: 'name' }, e.name), h('span', { class: 'sub full' }, e.sets.map((s) => `${s.reps}${s.kg ? ` × ${weightIn(s.kg)}` : ''}`).join(', ')))))),
      w.exercises.length > 0 && h('div', { class: 'grid2' },
        h('button', { class: 'btn primary', onclick: () => { closeSheets(); start(w); } }, 'Do again'),
        h('button', { class: 'btn', onclick: () => { closeSheets(); edit(w); } }, 'Edit')),
      h('button', { class: 'btn plain del', onclick: async () => {
        closeSheets();
        if (await confirmSheet('Delete workout?', 'Its points are removed too.')) await act(null, async () => { await api(`/api/workouts/${w.id}`, { method: 'DELETE' }); refresh(); });
      } }, 'Delete')));
  } }, h('div', { class: 'grow' }, h('span', { class: 'name' }, w.name), h('span', { class: 'sub' }, `${niceDate(w.date)}, ${w.sets || !w.volume ? `${w.sets} sets` : `${fmt(toDisplayWeight(w.volume))} ${u} total`}${w.minutes ? `, ${fmt(w.minutes)} min` : ''}`)), icon('right'));
  const days = state.me.profile.workout_days || 4;

  return h('div', { class: 'stack' },
    switcher('work'), header('Workouts'),
    h('button', { class: 'btn primary block', onclick: (e) => act(e.currentTarget, liftedSheet) }, icon('dumbbell'), 'Enter total lifted'),
    h('button', { class: 'btn block', onclick: () => start() }, icon('plus'), 'Start workout'),
    h('section', { class: 'card grid4 center' }, stat('Last 7 days', String(week.length)), stat('Sets', fmt(week.reduce((s, w) => s + w.sets, 0))), stat(`Volume ${u}`, fmt(toDisplayWeight(week.reduce((s, w) => s + w.volume, 0)))), stat('Records', String(data.records.reduce((s, r) => s + r.times, 0)))),
    h('div', { class: 'card stack' }, h('h3', null, 'Training days a week'),
      h('div', { class: 'grid7' }, [1, 2, 3, 4, 5, 6, 7].map((n) => h('button', { class: `day-btn${n === days ? ' on' : ''}`, 'aria-label': `${n} day${n === 1 ? '' : 's'}`, 'aria-pressed': String(n === days), onclick: (e) => act(e.currentTarget, async () => { state.me = await api('/api/profile', { method: 'PUT', body: { workout_days: n } }); toast('Applies from next week'); refresh(); }) }, String(n)))),
      h('p', { class: 'muted small' }, 'Your best 5 days score. The goal bonus needs at least 3 days.')),
    data.routines.length > 0 && [h('h2', null, 'Routines'), h('div', { class: 'list' }, data.routines.map((r) => h('div', { class: 'item' }, h('button', { class: 'plain-btn grow', onclick: () => start(r) }, h('span', { class: 'name' }, r.name), h('span', { class: 'sub' }, r.exercises.map((e) => e.name).join(', '))), h('button', { class: 'icon-btn sm', 'aria-label': `Delete ${r.name}`, onclick: (e) => act(e.currentTarget, async () => { await api(`/api/routines/${r.id}`, { method: 'DELETE' }); refresh(); }) }, icon('trash')))))],
    done.length > 0 && [h('h2', null, 'Progress'), h('div', { class: 'chips' }, done.map((n) => h('button', { class: 'chip', onclick: (e) => act(e.currentTarget, () => progressSheet(n)) }, n)))],
    h('h2', null, 'History'),
    data.workouts.length ? h('div', { class: 'list' }, data.workouts.slice(0, 30).map(row)) : empty('No workouts yet. Start one and your history builds here.'));
}

export async function workoutView() {
  draft ||= blank();
  const { exercises } = await api('/api/workouts');
  const u = units().weight;
  const root = h('div', { class: 'stack' });
  const payload = () => ({
    client_id: draft.client_id, date: draft.date, name: draft.name, minutes: draft.minutes || 0,
    exercises: draft.exercises.map((e) => ({ name: e.name, sets: e.sets.filter((s) => s.reps !== '').map((s) => ({ reps: s.reps, kg: s.weight ? toKg(s.weight) : 0 })) })).filter((e) => e.sets.length),
  });
  const bind = (input, obj, key) => { input.addEventListener('input', () => { obj[key] = input.value; }); return input; };

  function draw() {
    const pick = h('input', { list: 'exercise-names', placeholder: 'Add an exercise', 'aria-label': 'Exercise name', maxlength: 60 });
    const add = () => {
      const name = pick.value.trim();
      if (!name) return;
      draft.exercises.push({ name, sets: [{ reps: '', weight: '' }] });
      draw();
    };
    pick.addEventListener('change', () => exercises.includes(pick.value) && add());
    root.replaceChildren(
      backLink('#/workouts', 'Workouts'), header(draft.id ? 'Edit workout' : 'New workout'),
      h('div', { class: 'grid2' }, field('Name', bind(h('input', { value: draft.name, maxlength: 80, 'aria-label': 'Workout name' }), draft, 'name')),
        field('Minutes', bind(numberInput({ value: draft.minutes, max: 360, 'aria-label': 'Minutes' }), draft, 'minutes'))),
      !draft.id && field('Date', bind(h('input', { type: 'date', value: draft.date, max: today() }), draft, 'date')),
      ...draft.exercises.map((e, i) => h('section', { class: 'card stack tight', 'data-exercise': e.name },
        h('div', { class: 'row between' }, h('h3', null, e.name), h('button', { class: 'icon-btn sm', 'aria-label': `Remove ${e.name}`, onclick: () => { draft.exercises.splice(i, 1); draw(); } }, icon('x'))),
        h('div', { class: 'set-row muted small' }, h('span', null, 'Set'), h('span', null, `Weight (${u})`), h('span', null, 'Reps')),
        e.sets.map((s, n) => h('div', { class: 'set-row' }, h('b', null, String(n + 1)),
          bind(numberInput({ value: s.weight, 'aria-label': `${e.name} set ${n + 1} weight` }), s, 'weight'),
          bind(numberInput({ value: s.reps, step: 1, 'aria-label': `${e.name} set ${n + 1} reps` }), s, 'reps'))),
        h('button', { class: 'btn sm', onclick: () => { e.sets.push({ ...e.sets.at(-1) }); draw(); } }, 'Add set'))),
      h('div', { class: 'row' }, h('div', { class: 'grow' }, pick), h('button', { class: 'btn', onclick: add }, 'Add')),
      h('datalist', { id: 'exercise-names' }, exercises.map((n) => h('option', { value: n }))),
      h('button', { class: 'btn primary block', onclick: (e) => act(e.currentTarget, async () => {
        const saved = await api(draft.id ? `/api/workouts/${draft.id}` : '/api/workouts', { method: draft.id ? 'PUT' : 'POST', body: payload() });
        draft = null;
        toast(saved.records.length ? `New record: ${saved.records.join(', ')}` : 'Workout saved');
        location.hash = '#/workouts';
      }) }, 'Save workout'),
      h('button', { class: 'btn plain', onclick: (e) => act(e.currentTarget, async () => {
        const p = payload();
        await api('/api/routines', { method: 'POST', body: { name: p.name, exercises: p.exercises } });
        toast('Routine saved');
      }) }, 'Save as routine'));
  }
  draw();
  return root;
}
