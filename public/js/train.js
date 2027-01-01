// Track tab: food diary and workouts.
import { h, api, state, sheet, closeSheets, toast, act, submitForm, field, numberInput, icon, empty, header, backLink, lineChart, fmt, trim, today, addDays, niceDate, units, toDisplayWeight, toKg, confirmSheet } from './core.js';
import { diaryView } from './pages.js';
import { refresh } from './app.js';
import { LIBRARY, EXERCISES, KINDS, TEMPLATES } from './exercises.js';

const switcher = (on) => h('nav', { class: 'tabs' }, h('a', { href: '#/diary', 'aria-current': on === 'food' ? 'page' : null }, 'Food'), h('a', { href: '#/workouts', 'aria-current': on === 'work' ? 'page' : null }, 'Workouts'));

export async function foodView(route) {
  const el = await diaryView(route);
  el.prepend(switcher('food'));
  return el;
}

// ---------- sets ----------
const distUnit = () => (units().weight === 'lb' ? 'mi' : 'km');
const METRES = { mi: 1609.344, km: 1000 };
const toDist = (m) => m / METRES[distUnit()];
const weightIn = (kg) => (kg ? trim(toDisplayWeight(kg), 1) : '');
const clock = (sec) => (sec >= 60 ? `${trim(sec / 60, 1)} min` : `${sec}s`);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const kindOf = (e) => e.kind || KINDS.get(e.name) || (e.sets.some((s) => s.m || s.sec >= 300) ? 'c' : e.sets.some((s) => s.sec && !s.reps) ? 't' : 'w');
const setText = (s) => {
  if (!s.reps) return [s.sec && clock(s.sec), s.m && `${trim(toDist(s.m), 2)} ${distUnit()}`, s.kg && `${weightIn(s.kg)} ${units().weight}`].filter(Boolean).join(', ');
  return s.kg ? `${weightIn(s.kg)} × ${s.reps}` : `${s.reps} reps`;
};

// A set being typed holds the text of its boxes.
const blankSet = () => ({ weight: '', reps: '', sec: '', min: '', dist: '' });
const fromSet = (s) => ({ weight: weightIn(s.kg), reps: s.reps ? String(s.reps) : '', sec: s.sec ? String(s.sec) : '', min: s.sec ? trim(s.sec / 60, 1) : '', dist: s.m ? trim(toDist(s.m), 2) : '' });
const MAIN = { w: 'reps', b: 'reps', t: 'sec', c: 'min' };
const filled = (kind, s) => (kind === 'c' ? s.min !== '' || s.dist !== '' : s[MAIN[kind]] !== '');
function toSet(kind, s) {
  if (kind === 'c') return { sec: Math.round(Number(s.min || 0) * 60), m: Math.round(Number(s.dist || 0) * METRES[distUnit()]) };
  const kg = s.weight ? toKg(s.weight) : 0;
  return kind === 't' ? { sec: Number(s.sec), kg } : { reps: Number(s.reps), kg };
}
// The two boxes for each kind: [key, heading, what it is, step, first value].
function boxes(kind) {
  const u = units().weight;
  const plate = u === 'lb' ? 5 : 2.5;
  const reps = ['reps', 'Reps', 'reps', 1, 8];
  if (kind === 'c') return [['min', 'Minutes', 'minutes', 1, 20], ['dist', distUnit() === 'mi' ? 'Miles' : 'Km', 'distance', 0.1, 1]];
  if (kind === 't') return [['sec', 'Seconds', 'seconds', 5, 30], ['weight', u, 'weight', plate, plate]];
  if (kind === 'b') return [['weight', `Extra ${u}`, 'weight', plate, plate], reps];
  return [['weight', u, 'weight', plate, u === 'lb' ? 45 : 20], reps];
}

// ---------- the workout being written ----------
// It is kept on the phone, so switching apps mid-workout does not lose it.
const KEY = 'gi-workout';
let draft = null;
const newId = () => globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
function keep() {
  try {
    if (draft) localStorage.setItem(KEY, JSON.stringify({ ...draft, owner: state.me?.member?.id }));
    else localStorage.removeItem(KEY);
  } catch { /* private browsing: the workout just stays in memory */ }
}
function restore() {
  if (draft && draft.owner === state.me?.member?.id) return;
  draft = null;
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    if (saved && saved.owner === state.me?.member?.id && saved.date >= addDays(today(), -1)) draft = saved;
  } catch { /* nothing usable saved */ }
}
const blank = (from) => ({
  id: null, owner: state.me?.member?.id, client_id: newId(), date: today(), name: from?.name || 'Workout', minutes: '',
  exercises: (from?.exercises || []).map((e) => ({ name: e.name, kind: kindOf(e), sets: e.sets.map(fromSet) })),
});
async function open(next) {
  if (next !== draft && draft?.exercises.length && !(await confirmSheet('Start over?', 'The workout you were writing will be thrown away.', 'Start over'))) return;
  draft = next;
  keep();
  location.hash = '#/workout';
}
const start = (from) => open(blank(from));
const template = (name, list) => open({ ...blank(), name, exercises: list.map((n) => ({ name: n, kind: KINDS.get(n), sets: KINDS.get(n) === 'c' ? [blankSet()] : [blankSet(), blankSet(), blankSet()] })) });
function edit(w) {
  const timed = Math.floor(w.exercises.flatMap((e) => e.sets).reduce((s, x) => s + (x.sec || 0), 0) / 60);
  open({ ...blank(w), id: w.id, date: w.date, minutes: w.minutes && w.minutes !== timed ? w.minutes : '' });
}

export async function progressSheet(name) {
  const { points } = await api(`/api/exercises/${encodeURIComponent(name)}`);
  const u = units().weight;
  const has = (key) => points.some((p) => p[key] > 0);
  const [key, title, value] = has('best') ? ['best', `Estimated one-rep max (${u})`, (p) => toDisplayWeight(p.best)]
    : has('m') ? ['m', `Distance (${distUnit()})`, (p) => toDist(p.m)]
      : has('sec') ? ['sec', 'Minutes', (p) => p.sec / 60] : ['reps', 'Reps', (p) => p.reps];
  const detail = (p) => [plural(p.sets, 'set'), p.reps > 0 && `${p.reps} reps`, p.top > 0 && `top ${weightIn(p.top)} ${u}`, !p.reps && p.sec > 0 && clock(p.sec), p.m > 0 && `${trim(toDist(p.m), 2)} ${distUnit()}`].filter(Boolean).join(', ');
  sheet(name, h('div', { class: 'stack' },
    h('p', { class: 'muted small' }, title),
    lineChart(points.filter((p) => p[key] > 0).map((p) => ({ date: p.date, value: value(p) })), { label: `${name} progress`, none: 'Nothing logged yet.' }),
    h('div', { class: 'list' }, [...points].reverse().slice(0, 12).map((p) => h('div', { class: 'item' }, h('span', { class: 'grow name' }, niceDate(p.date)), h('span', { class: 'value' }, detail(p)))))));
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
  restore();
  const data = await api('/api/workouts');
  const u = units().weight;
  const since = addDays(today(), -6);
  const week = data.workouts.filter((w) => w.date >= since);
  const stat = (label, value) => h('div', { class: 'stat' }, h('b', null, value), h('span', null, label));
  const done = [...new Set(data.workouts.flatMap((w) => w.exercises.map((e) => e.name)))].sort();
  const summary = (w) => {
    const sets = w.exercises.flatMap((e) => e.sets);
    const metres = sets.reduce((s, x) => s + (x.m || 0), 0);
    if (sets.length && sets.every((s) => !s.reps)) return [w.minutes > 0 && `${fmt(w.minutes)} min`, metres > 0 && `${trim(toDist(metres), 2)} ${distUnit()}`].filter(Boolean).join(', ') || plural(w.sets, 'set');
    return [w.sets || !w.volume ? plural(w.sets, 'set') : `${fmt(toDisplayWeight(w.volume))} ${u} total`, w.minutes > 0 && `${fmt(w.minutes)} min`].filter(Boolean).join(', ');
  };
  const row = (w) => h('button', { class: 'item', onclick: () => {
    sheet(w.name, h('div', { class: 'stack' },
      h('div', { class: 'list' }, w.exercises.map((e) => h('div', { class: 'item' }, h('div', { class: 'grow' }, h('span', { class: 'name' }, e.name), h('span', { class: 'sub full' }, e.sets.map(setText).join(', ')))))),
      w.exercises.length > 0 && h('div', { class: 'grid2' },
        h('button', { class: 'btn primary', onclick: () => { closeSheets(); start(w); } }, 'Do again'),
        h('button', { class: 'btn', onclick: () => { closeSheets(); edit(w); } }, 'Edit')),
      h('button', { class: 'btn plain del', onclick: async () => {
        closeSheets();
        if (await confirmSheet('Delete workout?', 'Its points are removed too.')) await act(null, async () => { await api(`/api/workouts/${w.id}`, { method: 'DELETE' }); refresh(); });
      } }, 'Delete')));
  } }, h('div', { class: 'grow' }, h('span', { class: 'name' }, w.name), h('span', { class: 'sub' }, `${niceDate(w.date)}, ${summary(w)}`)), icon('right'));
  const days = state.me.profile.workout_days || 4;
  const going = draft && draft.exercises.length > 0;

  return h('div', { class: 'stack' },
    switcher('work'), header('Workouts'),
    going && h('button', { class: 'btn primary block', onclick: () => open(draft) }, icon('dumbbell'), `Continue ${draft.id ? 'editing' : 'workout'}`),
    h('button', { class: `btn block${going ? '' : ' primary'}`, onclick: () => start() }, icon('plus'), 'Start workout'),
    h('div', { class: 'grid3' }, TEMPLATES.map(([name, list]) => h('button', { type: 'button', class: 'way', 'aria-label': `${name} workout`, onclick: () => template(name, list) }, icon(name === 'Cardio' ? 'bolt' : 'dumbbell'), name))),
    h('button', { class: 'btn block', onclick: (e) => act(e.currentTarget, liftedSheet) }, 'Enter total lifted'),
    h('section', { class: 'card grid4 center' }, stat('Last 7 days', String(week.length)), stat('Sets', fmt(week.reduce((s, w) => s + w.sets, 0))), stat(`Volume ${u}`, fmt(toDisplayWeight(week.reduce((s, w) => s + w.volume, 0)))), stat('PRs', String(data.records.reduce((s, r) => s + r.times, 0)))),
    h('div', { class: 'card stack' }, h('h3', null, 'Training days a week'),
      h('div', { class: 'grid7' }, [1, 2, 3, 4, 5, 6, 7].map((n) => h('button', { class: `day-btn${n === days ? ' on' : ''}`, 'aria-label': `${n} day${n === 1 ? '' : 's'}`, 'aria-pressed': String(n === days), onclick: (e) => act(e.currentTarget, async () => { state.me = await api('/api/profile', { method: 'PUT', body: { workout_days: n } }); toast('Applies from next week'); refresh(); }) }, String(n)))),
      h('p', { class: 'muted small' }, 'Your best 5 days score. The goal bonus needs at least 3 days.')),
    data.routines.length > 0 && [h('h2', null, 'Routines'), h('div', { class: 'list' }, data.routines.map((r) => h('div', { class: 'item' }, h('button', { class: 'plain-btn grow', onclick: () => start(r) }, h('span', { class: 'name' }, r.name), h('span', { class: 'sub' }, r.exercises.map((e) => e.name).join(', '))), h('button', { class: 'icon-btn sm', 'aria-label': `Delete ${r.name}`, onclick: (e) => act(e.currentTarget, async () => { await api(`/api/routines/${r.id}`, { method: 'DELETE' }); refresh(); }) }, icon('trash')))))],
    done.length > 0 && [h('h2', null, 'Progress'), h('div', { class: 'chips' }, done.map((n) => h('button', { class: 'chip', onclick: (e) => act(e.currentTarget, () => progressSheet(n)) }, n)))],
    h('h2', null, 'History'),
    data.workouts.length ? h('div', { class: 'list' }, data.workouts.slice(0, 30).map(row)) : empty('No workouts yet. Start one and your history builds here.'));
}

// ---------- choosing exercises ----------
function pickExercises(recent, onDone) {
  const picked = new Map(); // name -> kind
  let group = 'All';
  const search = h('input', { type: 'search', placeholder: `Search ${EXERCISES.length} exercises`, 'aria-label': 'Search exercises', maxlength: 60, autocomplete: 'off' });
  const names = ['All', ...(recent.length ? ['Recent'] : []), ...LIBRARY.map(([g]) => g)];
  const chips = h('div', { class: 'chips' }, names.map((g) => h('button', { type: 'button', class: 'chip', onclick: () => { group = g; search.value = ''; draw(); } }, g)));
  const list = h('div', { class: 'list' });
  const add = h('button', { type: 'button', class: 'btn primary block', onclick: () => { s.close(); onDone([...picked]); } });
  const count = () => {
    add.disabled = !picked.size;
    add.textContent = picked.size ? `Add ${plural(picked.size, 'exercise')}` : 'Tap exercises to add';
  };
  const option = ({ name, kind, group: where }) => {
    const el = h('button', { type: 'button', class: 'item pick', 'data-pick': name, 'aria-pressed': String(picked.has(name)), onclick: () => {
      if (!picked.delete(name)) picked.set(name, kind);
      el.setAttribute('aria-pressed', String(picked.has(name)));
      count();
    } }, h('div', { class: 'grow' }, h('span', { class: 'name' }, name), h('span', { class: 'sub' }, where)), h('span', { class: 'check', 'aria-hidden': 'true' }, '✓'));
    return el;
  };
  const known = (name) => EXERCISES.find((e) => e.name === name) || { name, kind: picked.get(name) || 'w', group: 'Your own' };
  const draw = () => {
    const typed = search.value.trim();
    const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
    [...chips.children].forEach((c) => c.setAttribute('aria-pressed', String(!words.length && c.textContent === group)));
    let items;
    if (words.length) {
      const first = (e) => (e.name.toLowerCase().startsWith(words[0]) ? 0 : 1);
      items = EXERCISES.filter((e) => words.every((w) => `${e.name} ${e.group}`.toLowerCase().includes(w))).sort((a, b) => first(a) - first(b));
    } else if (group === 'Recent') items = recent.map(known);
    else if (group === 'All') items = [...recent.map(known), ...EXERCISES.filter((e) => !recent.includes(e.name))];
    else items = EXERCISES.filter((e) => e.group === group);
    // Exercises the person named themselves stay in view once chosen.
    const mine = [...picked.keys()].filter((n) => !KINDS.has(n) && !items.some((e) => e.name === n)).map(known);
    const custom = typed && !EXERCISES.some((e) => e.name.toLowerCase() === typed.toLowerCase()) && h('div', { class: 'item' },
      h('div', { class: 'grow' }, h('span', { class: 'name' }, `Add “${typed}”`), h('span', { class: 'sub' }, 'Your own exercise')),
      [['w', 'Weights'], ['c', 'Cardio']].map(([kind, label]) => h('button', { type: 'button', class: 'btn sm', onclick: () => { picked.set(typed, kind); search.value = ''; count(); draw(); } }, label)));
    list.replaceChildren(...[...mine.map(option), ...items.map(option), custom].filter(Boolean));
  };
  search.addEventListener('input', draw);
  const s = sheet('Add exercise', h('div', { class: 'stack' }, h('div', { class: 'pick-top stack tight' }, search, chips), list, h('div', { class: 'dock' }, add)));
  s.panel.classList.add('tall');
  count();
  draw();
}

function setLine(e, s, i, ghost) {
  const n = i + 1;
  const inputs = {};
  const line = h('div', { class: `set-line${s.done ? ' done' : ''}` });
  const tick = h('button', { type: 'button', class: 'tick', 'aria-label': `${e.name} set ${n} done`, 'aria-pressed': String(!!s.done), onclick: () => {
    // Ticking an empty set fills in what you did last time.
    if (!s.done && !filled(e.kind, s)) {
      for (const [key] of boxes(e.kind)) if (ghost?.[key]) { s[key] = ghost[key]; inputs[key].value = ghost[key]; }
      if (!filled(e.kind, s)) { inputs[MAIN[e.kind]].focus(); return; }
    }
    s.done = !s.done;
    line.classList.toggle('done', s.done);
    tick.setAttribute('aria-pressed', String(s.done));
    tick.textContent = s.done ? '✓' : String(n);
  } }, s.done ? '✓' : String(n));
  line.append(tick, ...boxes(e.kind).map(([key, , what, step, firstValue]) => {
    const input = numberInput({ value: s[key], placeholder: ghost?.[key] || '', step: key === 'reps' || key === 'sec' ? 1 : 'any', 'aria-label': `${e.name} set ${n} ${what}` });
    inputs[key] = input;
    input.addEventListener('input', () => { s[key] = input.value; });
    const nudge = (direction) => {
      const next = input.value !== '' ? Number(input.value) + direction * step : Number(ghost?.[key] || firstValue);
      input.value = trim(Math.max(0, next), 2);
      s[key] = input.value;
      input.classList.remove('bump');
      void input.offsetWidth; // restarts the little jump
      input.classList.add('bump');
    };
    return h('div', { class: 'num' },
      h('button', { type: 'button', 'aria-label': `${e.name}, set ${n}: less ${what}`, onclick: () => nudge(-1) }, '−'),
      input,
      h('button', { type: 'button', 'aria-label': `${e.name}, set ${n}: more ${what}`, onclick: () => nudge(1) }, '+'));
  }));
  return line;
}

function exerciseCard(e, last, onRemove) {
  const ghosts = (last || []).map(fromSet);
  const lines = h('div', { class: 'stack tight' });
  const append = (s, i) => lines.appendChild(setLine(e, s, i, ghosts[Math.min(i, ghosts.length - 1)]));
  e.sets.forEach(append);
  const less = h('button', { type: 'button', class: 'btn sm', onclick: () => { e.sets.pop(); lines.lastElementChild.remove(); less.disabled = e.sets.length < 2; } }, 'Remove set');
  less.disabled = e.sets.length < 2;
  return h('section', { class: 'card stack tight', 'data-exercise': e.name },
    h('div', { class: 'row between' },
      h('div', { class: 'grow' }, h('h3', null, e.name), last && h('p', { class: 'muted small' }, `Last time: ${last.map(setText).join(', ')}`)),
      h('button', { type: 'button', class: 'icon-btn sm', 'aria-label': `Remove ${e.name}`, onclick: onRemove }, icon('x'))),
    h('div', { class: 'set-line labels muted small' }, h('span', null, 'Set'), boxes(e.kind).map(([, heading]) => h('span', null, heading))),
    lines,
    h('div', { class: 'grid2' },
      h('button', { type: 'button', class: 'btn sm', onclick: () => {
        if (e.sets.length >= 20) return;
        const next = { ...e.sets.at(-1), done: false };
        e.sets.push(next);
        append(next, e.sets.length - 1).classList.add('enter');
        less.disabled = false;
      } }, icon('plus'), 'Add set'),
      less));
}

function celebrate(title, detail) {
  const el = h('div', { class: 'celebrate', role: 'status' }, h('div', null,
    h('svg:svg', { viewBox: '0 0 52 52', 'aria-hidden': 'true' }, h('svg:circle', { cx: 26, cy: 26, r: 23 }), h('svg:path', { d: 'm15 27 7 7 15-16' })),
    h('b', null, title), detail && h('span', null, detail)));
  document.body.append(el);
  setTimeout(() => el.remove(), 1900);
}

export async function workoutView() {
  restore();
  draft ||= blank();
  const { workouts } = await api('/api/workouts');
  const u = units().weight;
  const last = new Map(); // exercise -> the sets from the most recent time
  for (const w of workouts) if (w.id !== draft.id) for (const e of w.exercises) if (!last.has(e.name)) last.set(e.name, e.sets);
  const cards = h('div', { class: 'stack' });
  const hint = h('p', { class: 'muted center' }, 'Add exercises, or just enter the minutes.');
  const showHint = () => { hint.hidden = draft.exercises.length > 0; };
  const addCard = (e, fresh) => {
    const el = exerciseCard(e, last.get(e.name), () => {
      draft.exercises.splice(draft.exercises.indexOf(e), 1);
      showHint();
      el.classList.add('leave');
      setTimeout(() => el.remove(), 200);
    });
    if (fresh) el.classList.add('enter');
    cards.append(el);
    return el;
  };
  draft.exercises.forEach((e) => addCard(e));
  showHint();

  const choose = () => pickExercises([...last.keys()].slice(0, 15), (chosen) => {
    let first = null;
    for (const [name, kind] of chosen.slice(0, 40 - draft.exercises.length)) {
      const e = { name, kind, sets: [blankSet()] };
      draft.exercises.push(e);
      const el = addCard(e, true);
      first ||= el;
    }
    showHint();
    keep();
    first?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
  const payload = () => ({
    client_id: draft.client_id, date: draft.date, name: draft.name, minutes: draft.minutes || 0,
    exercises: draft.exercises.map((e) => ({ name: e.name, kind: e.kind, sets: e.sets.filter((s) => filled(e.kind, s)).map((s) => toSet(e.kind, s)) })).filter((e) => e.sets.length),
  });
  const bind = (input, key) => { input.addEventListener('input', () => { draft[key] = input.value; }); return input; };

  const root = h('div', { class: 'stack' },
    backLink('#/workouts', 'Workouts'), header(draft.id ? 'Edit workout' : 'New workout'),
    h('div', { class: 'grid2' }, field('Name', bind(h('input', { value: draft.name, maxlength: 80, 'aria-label': 'Workout name' }), 'name')),
      field('Minutes', bind(numberInput({ value: draft.minutes, max: 360, 'aria-label': 'Minutes' }), 'minutes'))),
    !draft.id && field('Date', bind(h('input', { type: 'date', value: draft.date, max: today() }), 'date')),
    hint,
    cards,
    h('button', { type: 'button', class: 'btn block', onclick: choose }, icon('plus'), 'Add exercise'),
    h('button', { class: 'btn primary block', onclick: (e) => act(e.currentTarget, async () => {
      const saved = await api(draft.id ? `/api/workouts/${draft.id}` : '/api/workouts', { method: draft.id ? 'PUT' : 'POST', body: payload() });
      draft = null;
      keep();
      location.hash = '#/workouts';
      const strength = saved.exercises.some((x) => x.sets.some((s) => s.reps));
      celebrate(saved.records.length ? 'New record!' : 'Workout saved', saved.records.join(', ')
        || [strength && plural(saved.sets, 'set'), saved.volume > 0 && `${fmt(toDisplayWeight(saved.volume))} ${u} lifted`, saved.minutes > 0 && `${fmt(saved.minutes)} min`].filter(Boolean).join(', '));
    }) }, 'Save workout'),
    h('div', { class: 'grid2' },
      h('button', { type: 'button', class: 'btn plain', onclick: (e) => act(e.currentTarget, async () => {
        // A routine keeps every exercise, filled in or not.
        await api('/api/routines', { method: 'POST', body: { name: draft.name, exercises: draft.exercises.map((x) => ({ name: x.name, kind: x.kind, sets: x.sets.map((s) => toSet(x.kind, s)) })) } });
        toast('Routine saved');
      }) }, 'Save as routine'),
      h('button', { type: 'button', class: 'btn plain del', onclick: async () => {
        if (draft.exercises.length && !(await confirmSheet('Discard this workout?', 'What you typed here is not saved.', 'Discard'))) return;
        draft = null;
        keep();
        location.hash = '#/workouts';
      } }, 'Discard')));
  // Everything typed or tapped is remembered on the phone.
  for (const type of ['input', 'click']) root.addEventListener(type, () => draft && keep());
  return root;
}
