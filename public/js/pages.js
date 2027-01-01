// Today, Diary and the three Progress screens (nutrition, weight, water).
import { h, api, state, sheet, toast, act, submitForm, field, numberInput, select, segmented, icon, empty, header, bar, ring, barChart, lineChart, fmt, trim, today, addDays, niceDate, shortDate, parseDay, iso, units, toDisplayWeight, toKg, fmtWeight, waterValue, waterInput, toMl, fmtWater, UNIT_LABEL, MEALS, MEAL_NAMES } from './core.js';
import { entrySheet, aiAddBar, target } from './food.js';
import { refresh, addMenu } from './app.js';
import { scoreboard, feedList } from './league.js';

const goals = () => state.me.profile.goals;
const sum = (list, k) => list.reduce((s, x) => s + (x[k] || 0), 0);

export const SHORT_UNIT = { floz: 'oz', ml: 'ml', l: 'L' };
export const QUICK_WATER = () => (units().water === 'floz' ? [8, 12, 16, 24] : units().water === 'l' ? [0.25, 0.33, 0.5, 1] : [250, 330, 500, 750]);

export async function addWater(ml, date = today()) {
  const added = await api('/api/water', { method: 'POST', body: { ml, date } });
  toast(`Added ${fmtWater(ml)} of water`, { action: 'Undo', onAction: () => act(null, async () => { await api(`/api/water/${added.id}`, { method: 'DELETE' }); refresh(); }) });
  refresh();
}

const waterButtons = (date) => h('div', { class: 'grid4' }, QUICK_WATER().map((v) => h('button', { class: 'btn sm', 'data-water': v, onclick: (e) => act(e.currentTarget, () => addWater(toMl(v), date)) }, `+${v} ${SHORT_UNIT[units().water]}`)));

export function weightSheet() {
  const u = units().weight;
  const value = numberInput({ required: true, min: 1, 'aria-label': 'Weight' });
  const date = h('input', { type: 'date', value: today(), max: today(), required: true, 'aria-label': 'Date' });
  const s = sheet('Log weight', h('form', { class: 'stack', onsubmit: submitForm(async () => {
    await api('/api/weights', { method: 'POST', body: { kg: toKg(value.value), date: date.value } });
    state.me = await api('/api/me');
    s.close();
    toast('Weight saved');
    refresh();
  }) }, field(`Weight (${u})`, value), field('Date', date), h('button', { class: 'btn primary block', type: 'submit' }, 'Save weight')));
}

function portion(e) {
  if (e.unit === 'serving') {
    if (e.source === 'quick' && !e.serving_label) return 'Quick add';
    return `${trim(e.qty, 2)} × ${e.serving_label || `${trim(e.serving_g)} g`}`;
  }
  return `${trim(e.qty)} ${e.unit === 'floz' ? 'fl oz' : e.unit}`;
}

const entryRow = (e) => h('button', { class: 'item', 'data-entry': e.name, onclick: () => entrySheet(e) },
  h('div', { class: 'grow' },
    h('span', { class: 'name' }, e.name),
    h('span', { class: 'sub full' }, `${e.estimated ? '≈ ' : ''}${portion(e)} · P ${fmt(e.protein)} · C ${fmt(e.carbs)} · F ${fmt(e.fat)}${e.sugar === null ? '' : ` · Sugar ${fmt(e.sugar)}g`}`)),
  h('span', { class: 'num' }, fmt(e.kcal)));

// ---------- weight progress ----------
function weightSummary(weights) {
  const p = state.me.profile;
  const current = weights.at(-1)?.kg ?? p.weight_kg;
  const start = p.start_weight_kg ?? weights[0]?.kg ?? current;
  const goal = p.target_weight_kg;
  const change = current - start;
  const total = goal - start;
  const pct = !goal ? 0 : Math.abs(total) < 0.05 ? (Math.abs(current - goal) < 0.5 ? 1 : 0) : Math.max(0, Math.min(1, change / total));
  return { current, start, goal, change, pct };
}
const signed = (kg) => `${kg > 0.0001 ? '+' : ''}${fmt(toDisplayWeight(kg), 1)} ${units().weight}`;

// On iPhone, the app is meant to live on the Home Screen.
function installTip() {
  const iphone = /iPhone|iPod/.test(navigator.userAgent);
  const installed = navigator.standalone || window.matchMedia('(display-mode: standalone)').matches;
  let dismissed = false;
  try { dismissed = localStorage.getItem('gi-tip') === '1'; } catch { /* private mode */ }
  if (!iphone || installed || dismissed) return '';
  const el = h('div', { class: 'card row', 'data-tip': true },
    h('div', { class: 'grow' }, h('h3', null, 'Add to your Home Screen'), h('p', { class: 'small muted' }, 'In Safari, tap the Share button, then “Add to Home Screen”.')),
    h('button', { class: 'icon-btn sm', 'aria-label': 'Dismiss tip', onclick: () => { try { localStorage.setItem('gi-tip', '1'); } catch { /* private mode */ } el.remove(); } }, icon('x')));
  return el;
}

// ---------- today ----------
export async function homeView() {
  state.date = today();
  state.meal = null;
  const [day, { weights }, lg, train] = await Promise.all([api(`/api/day?date=${today()}`), api('/api/weights'), api('/api/league/summary'), api('/api/workouts')]);
  state.leagueToday = lg.today;
  const g = goals();
  const t = day.totals;
  const left = g.calories - t.kcal;
  const w = weightSummary(weights);
  const noSugar = day.entries.filter((e) => e.sugar === null).length;

  const calories = h('section', { class: 'card stack' },
    ring(t.kcal, g.calories,
      h('span', { class: 'huge', 'data-remaining': true }, fmt(Math.abs(left))),
      h('span', { class: 'muted' }, left >= 0 ? 'calories left' : 'calories over')),
    h('p', { class: 'center muted small' }, h('span', { 'data-eaten': true }, fmt(t.kcal)), ` eaten · goal ${fmt(g.calories)} (estimate)`),
    h('div', { class: 'grid3' }, [['Protein', 'protein'], ['Carbs', 'carbs'], ['Fat', 'fat']].map(([label, k]) => h('div', { class: 'macro' },
      h('span', null, label),
      h('b', { 'data-macro': k }, fmt(t[k]), h('small', null, ` / ${fmt(g[k])}g`)),
      bar(t[k], g[k])))),
    h('div', { class: 'row between sugar-row' },
      h('span', { class: 'muted small' }, noSugar ? `Sugar (${noSugar} ${noSugar === 1 ? 'food has' : 'foods have'} no sugar info)` : 'Sugar'),
      h('b', { 'data-macro': 'sugar' }, `${fmt(t.sugar)} g`)));

  const meals = h('div', { class: 'list' }, MEALS.map((meal) => {
    const list = day.entries.filter((e) => e.meal === meal);
    return h('div', { class: 'item', 'data-meal': meal },
      h('a', { class: 'grow', href: `#/diary?date=${today()}` },
        h('span', { class: 'name' }, MEAL_NAMES[meal]),
        h('span', { class: 'sub' }, list.length ? list.map((e) => e.name).join(', ') : 'Nothing yet')),
      list.length ? h('span', { class: 'num' }, fmt(sum(list, 'kcal'))) : '',
      h('a', { class: 'plus', href: `#/add?meal=${meal}&date=${today()}`, 'aria-label': `Add to ${MEAL_NAMES[meal]}` }, icon('plus')));
  }));

  const water = h('section', { class: 'card stack' },
    h('a', { class: 'row between', href: '#/water' }, h('h3', null, 'Water'), h('span', { class: 'muted', 'data-water-total': true }, `${fmtWater(day.water_ml)} of ${fmtWater(g.water_ml)}`)),
    bar(day.water_ml, g.water_ml), waterButtons(today()));

  const weight = h('a', { class: 'card stack', href: '#/weight', 'data-weight-card': true },
    h('div', { class: 'row between' }, h('h3', null, 'Weight'), h('span', { class: 'muted' }, w.goal ? `Goal ${fmtWeight(w.goal)}` : '')),
    h('div', { class: 'row between' }, h('span', { class: 'big' }, fmtWeight(w.current)), h('span', { class: 'accent' }, `${signed(w.change)} so far`)),
    bar(w.pct, 1));

  return h('div', { class: 'stack' },
    h('div', { class: 'head' },
      h('div', null, h('h1', null, 'Today'), h('p', { class: 'muted small' }, parseDay(today()).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }))),
      h('button', { class: 'icon-btn add-btn', 'aria-label': 'Add', onclick: addMenu }, icon('plus'))),
    installTip(),
    h('div', { class: 'cols' },
      h('div', { class: 'stack' },
        lg.matchup ? scoreboard(lg.matchup) : h('a', { class: 'board', href: '#/league', 'data-board': true }, h('p', { class: 'board-status' }, 'Your first matchup starts with the next week.')),
        h('div', { class: 'card grid4 center', 'data-rank': true }, [['Rank', `${lg.rank}/${lg.count}`], ['Record', `${lg.record?.w || 0}-${lg.record?.l || 0}`], ['Level', String(lg.level.level)], ['Streak', `${lg.streak}d`]].map(([k, v]) => h('div', { class: 'stat' }, h('b', null, v), h('span', null, k)))),
        calories,
        h('section', { class: 'card stack' }, h('h3', null, 'Quick AI add'), aiAddBar())),
      h('div', { class: 'stack' },
        h('a', { class: 'card stack', href: '#/workouts', 'data-training': true },
          h('div', { class: 'row between' }, h('h3', null, 'Training this week'), h('span', { class: 'muted' }, `${lg.matchup?.a.trained || 0} of ${g.workout_days || state.me.profile.workout_days || 4} days`)),
          bar(lg.matchup?.a.trained || 0, state.me.profile.workout_days || 4),
          h('p', { class: 'muted small' }, train.workouts[0] ? `Last: ${train.workouts[0].name}, ${niceDate(train.workouts[0].date)}` : 'No workouts yet. Tap to start one.')),
        meals, water, weight,
        lg.feed.length > 0 && [h('h2', null, 'League activity'), feedList(lg.feed.slice(0, 5))])));
}

// ---------- diary ----------
async function savedMealPicker(meal, date) {
  const { recipes } = await api('/api/recipes');
  const s = sheet(`Add to ${MEAL_NAMES[meal]}`, h('div', { class: 'list' }, recipes.length ? recipes.map((r) => h('button', { class: 'item', onclick: (e) => act(e.currentTarget, async () => {
    await api(`/api/recipes/${r.id}/log`, { method: 'POST', body: { meal, date, portions: r.kind === 'meal' ? r.servings : 1 } });
    s.close();
    toast(`${r.name} added`);
    refresh();
  }) }, h('div', { class: 'grow' }, h('span', { class: 'name' }, r.name), h('span', { class: 'sub' }, r.kind === 'meal' ? 'Whole meal' : '1 serving')), h('span', { class: 'num' }, fmt(r.kind === 'meal' ? r.total.kcal : r.per_serving.kcal)))) : empty('No saved meals yet. Create one in Settings → Meals & recipes.')));
}

function saveMealSheet(meal, date) {
  const name = h('input', { required: true, maxlength: 120, value: `My ${MEAL_NAMES[meal].toLowerCase()}`, 'aria-label': 'Meal name' });
  const s = sheet('Save as a meal', h('form', { class: 'stack', onsubmit: submitForm(async () => {
    await api('/api/recipes/from-day', { method: 'POST', body: { meal, date, name: name.value } });
    s.close();
    toast('Meal saved');
  }) }, field('Name', name), h('button', { class: 'btn primary block', type: 'submit' }, 'Save meal')));
}

function mealMenu(meal, date) {
  const row = (label, fn) => h('button', { class: 'item', onclick: () => { s.close(); act(null, fn); } }, h('span', { class: 'grow name' }, label), icon('right'));
  const s = sheet(MEAL_NAMES[meal], h('div', { class: 'list' },
    row('Add food', async () => { location.hash = `#/add?meal=${meal}&date=${date}`; }),
    row('Add saved meal', () => savedMealPicker(meal, date)),
    row('Save as meal', async () => saveMealSheet(meal, date))));
}

export async function diaryView({ query }) {
  const date = query.get('date') || state.date || today();
  state.date = date;
  state.meal = null;
  const day = await api(`/api/day?date=${date}`);
  const g = goals();
  const t = day.totals;
  const go = (d) => { location.hash = `#/diary?date=${d}`; };
  const picker = h('input', { type: 'date', value: date, 'aria-label': 'Choose date', onchange: () => picker.value && go(picker.value) });
  const way = (ic, label, href) => h('a', { class: 'way', href: `${href}?date=${date}` }, icon(ic), label);
  const meals = MEALS.map((meal) => [meal, day.entries.filter((e) => e.meal === meal)]).filter(([, list]) => list.length);

  return h('div', { class: 'stack' },
    h('h1', { class: 'sr-only' }, 'Food'),
    h('div', { class: 'datebar' },
      h('button', { class: 'icon-btn', 'aria-label': 'Previous day', onclick: () => go(addDays(date, -1)) }, icon('left')),
      h('div', { class: 'datepill' }, h('span', { 'data-day': date }, niceDate(date)), picker),
      h('button', { class: 'icon-btn', 'aria-label': 'Next day', onclick: () => go(addDays(date, 1)) }, icon('right'))),
    date !== today() && h('button', { class: 'btn sm', onclick: () => go(today()) }, 'Back to today'),
    h('section', { class: 'card stack tight' },
      h('p', null, h('b', { class: 'huge', 'data-total': 'kcal' }, fmt(t.kcal)), h('span', { class: 'muted' }, ` of ${fmt(g.calories)} calories`)),
      bar(t.kcal, g.calories),
      h('div', { class: 'grid3 center' }, [['protein', 'Protein'], ['carbs', 'Carbs'], ['fat', 'Fat']].map(([k, label]) => h('div', { class: 'stat' }, h('b', { 'data-total': k }, `${fmt(t[k])}g`), h('span', null, label))))),
    aiAddBar(),
    h('div', { class: 'grid4' }, way('search', 'Search', '#/add'), way('scan', 'Scan', '#/scan'), way('camera', 'Photo', '#/photo'),
      h('button', { class: 'way', type: 'button', onclick: (e) => act(e.currentTarget, () => savedMealPicker(target().meal, date)) }, icon('meals'), 'Saved')),
    meals.length === 0 && empty('Nothing logged yet. Type what you ate, or pick a button above.'),
    meals.map(([meal, list]) => h('section', { class: 'stack tight', 'data-meal': meal },
      h('div', { class: 'row between' },
        h('h3', null, MEAL_NAMES[meal]),
        h('div', { class: 'row' }, h('span', { class: 'muted' }, `${fmt(sum(list, 'kcal'))} cal`),
          h('button', { class: 'icon-btn sm', 'aria-label': `${MEAL_NAMES[meal]} options`, onclick: () => mealMenu(meal, date) }, icon('more')))),
      h('div', { class: 'list' }, list.map(entryRow)))),
    day.entries.length > 0 && h('details', null, h('summary', null, 'More nutrition'),
      h('p', { class: 'small muted center' }, `Fiber ${fmt(t.fiber)} g, sugar ${fmt(t.sugar)} g, sodium ${fmt(t.sodium)} mg, water ${fmtWater(day.water_ml)}`)));
}

// ---------- progress ----------
function progressHead(current) {
  return [header('Progress'), segmented([['stats', 'Nutrition'], ['weight', 'Weight'], ['water', 'Water']], current, (k) => { location.hash = `#/${k}`; })];
}

export async function waterView() {
  const from = addDays(today(), -13);
  const [day, range] = await Promise.all([api(`/api/day?date=${today()}`), api(`/api/stats?from=${from}&to=${today()}`)]);
  const goal = goals().water_ml;
  const history = range.days.filter((d) => d.water_ml).reverse();

  const custom = () => {
    const amount = numberInput({ required: true, min: 0.01, 'aria-label': 'Custom amount' });
    const unit = select(Object.entries(UNIT_LABEL), units().water, { 'aria-label': 'Unit' });
    const date = h('input', { type: 'date', value: today(), max: today(), required: true, 'aria-label': 'Date' });
    const s = sheet('Add water', h('form', { class: 'stack', onsubmit: submitForm(async () => {
      await addWater(toMl(amount.value, unit.value), date.value);
      s.close();
    }) }, h('div', { class: 'grid2' }, amount, unit), field('Date', date), h('button', { class: 'btn primary block', type: 'submit' }, 'Add water')));
  };
  const goalSheet = () => {
    const input = numberInput({ value: waterInput(goal), required: true, 'aria-label': 'Daily water goal' });
    const s = sheet('Water goal', h('form', { class: 'stack', onsubmit: submitForm(async () => {
      state.me = await api('/api/profile', { method: 'PUT', body: { goals: { water_ml: toMl(input.value) } } });
      s.close();
      toast('Water goal saved');
      refresh();
    }) }, field(`Every day (${UNIT_LABEL[units().water]})`, input), h('p', { class: 'small muted' }, 'An estimate. Adjust it to your needs.'), h('button', { class: 'btn primary block', type: 'submit' }, 'Save goal')));
  };

  return h('div', { class: 'stack' },
    progressHead('water'),
    h('section', { class: 'card stack' },
      ring(day.water_ml, goal, h('span', { class: 'huge' }, fmt(waterValue(day.water_ml), units().water === 'l' ? 2 : 0)), h('span', { class: 'muted' }, `of ${fmtWater(goal)}`)),
      h('p', { class: 'center', 'data-water-left': true }, day.water_ml >= goal ? 'Goal reached today' : `${fmtWater(goal - day.water_ml)} to go`),
      waterButtons(today()),
      h('button', { class: 'btn plain', onclick: custom }, 'Custom amount')),
    day.water.length ? h('div', { class: 'list' }, [...day.water].reverse().map((w) => h('div', { class: 'item' },
      h('div', { class: 'grow' }, h('span', { class: 'name' }, fmtWater(w.ml)), h('span', { class: 'sub' }, new Date(w.ts).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }))),
      h('button', { class: 'icon-btn sm', 'aria-label': 'Delete water entry', onclick: (e) => act(e.currentTarget, async () => { await api(`/api/water/${w.id}`, { method: 'DELETE' }); refresh(); }) }, icon('trash'))))) : '',
    h('section', { class: 'card stack' }, h('h3', null, 'Last 14 days'),
      barChart(range.days.map((d) => shortDate(d.date)), range.days.map((d) => waterValue(d.water_ml)), { goal: waterValue(goal), label: 'Water per day' }),
      history.length ? h('table', null, history.map((d) => h('tr', null, h('td', null, niceDate(d.date)), h('td', null, fmtWater(d.water_ml)), h('td', null, `${fmt((d.water_ml / goal) * 100)}%`)))) : ''),
    h('div', { class: 'list' }, h('button', { class: 'item', onclick: goalSheet }, h('span', { class: 'grow name' }, 'Daily goal'), h('span', { class: 'value' }, fmtWater(goal)), icon('right'))));
}

export async function weightView() {
  const { weights } = await api('/api/weights');
  const w = weightSummary(weights);
  const u = units().weight;
  const show = (kg) => (kg === null || kg === undefined ? '' : trim(toDisplayWeight(kg), 1));

  const targetSheet = () => {
    const goal = numberInput({ value: show(w.goal), required: true, 'aria-label': 'Target weight' });
    const gain = numberInput({ value: w.goal ? trim(toDisplayWeight(w.goal - w.start), 1) : '', min: null, 'aria-label': 'Target change' });
    const start = numberInput({ value: show(w.start), required: true, 'aria-label': 'Starting weight' });
    goal.addEventListener('input', () => { gain.value = goal.value ? trim(goal.value - start.value, 1) : ''; });
    gain.addEventListener('input', () => { goal.value = gain.value ? trim(Number(start.value) + Number(gain.value), 1) : ''; });
    start.addEventListener('input', () => { if (goal.value) gain.value = trim(goal.value - start.value, 1); });
    const s = sheet('Weight goal', h('form', { class: 'stack', onsubmit: submitForm(async () => {
      state.me = await api('/api/profile', { method: 'PUT', body: { target_weight_kg: toKg(goal.value), start_weight_kg: toKg(start.value) } });
      s.close();
      toast('Target saved');
      refresh();
    }) }, field(`Starting weight (${u})`, start), h('div', { class: 'grid2' }, field(`Gain (${u})`, gain), field(`Target (${u})`, goal)), h('button', { class: 'btn primary block', type: 'submit' }, 'Save target')));
  };

  return h('div', { class: 'stack' },
    progressHead('weight'),
    h('section', { class: 'card stack' },
      h('div', { class: 'hero-num' },
        h('span', { class: 'huge', 'data-current': true }, fmtWeight(w.current)),
        h('span', { class: 'accent', 'data-change': true }, signed(w.change))),
      bar(w.pct, 1),
      h('p', { class: 'small muted center', 'data-progress': true }, w.goal ? `${fmt(w.pct * 100)}% of the way from ${fmtWeight(w.start)} to ${fmtWeight(w.goal)}` : 'Set a target below.')),
    h('button', { class: 'btn primary block', onclick: () => weightSheet() }, 'Log weight'),
    h('section', { class: 'card stack' }, lineChart(weights.map((x) => ({ date: x.date, value: toDisplayWeight(x.kg) })), { target: w.goal ? toDisplayWeight(w.goal) : null, label: 'Body weight over time' })),
    h('div', { class: 'list' }, h('button', { class: 'item', onclick: targetSheet }, h('span', { class: 'grow name' }, 'Weight goal'), h('span', { class: 'value' }, fmtWeight(w.goal)), icon('right'))),
    h('h2', null, 'History'),
    h('div', { class: 'list' }, weights.length ? [...weights].reverse().map((x, i, all) => h('div', { class: 'item' },
      h('div', { class: 'grow' }, h('span', { class: 'name' }, fmtWeight(x.kg)), h('span', { class: 'sub' }, niceDate(x.date))),
      h('span', { class: 'value' }, all[i + 1] ? signed(x.kg - all[i + 1].kg) : ''),
      h('button', { class: 'icon-btn sm', 'aria-label': `Delete weigh-in ${x.date}`, onclick: (e) => act(e.currentTarget, async () => {
        await api(`/api/weights/${x.id}`, { method: 'DELETE' });
        state.me = await api('/api/me');
        refresh();
      }) }, icon('trash')))) : empty('No weigh-ins yet.')));
}

// ---------- nutrition statistics ----------
let range = { preset: '7', from: null, to: null };
let showDetail = false;

function periodTable(days, keyOf, label) {
  const groups = new Map();
  for (const d of days) {
    const k = keyOf(d.date);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(d);
  }
  const mean = (list, k) => (list.length ? fmt(sum(list, k) / list.length) : '—');
  return h('table', null,
    h('tr', null, h('th', null, label), h('th', null, 'Days'), h('th', null, 'Avg kcal'), h('th', null, 'Protein'), h('th', null, 'Water')),
    [...groups].reverse().map(([k, list]) => {
      const eaten = list.filter((d) => d.entries);
      const drank = list.filter((d) => d.water_ml);
      return h('tr', null, h('td', null, k), h('td', null, eaten.length), h('td', null, mean(eaten, 'kcal')), h('td', null, eaten.length ? `${mean(eaten, 'protein')} g` : '—'),
        h('td', null, drank.length ? fmtWater(sum(drank, 'water_ml') / drank.length) : '—'));
    }));
}

export async function statsView() {
  const to = range.preset === 'custom' ? range.to : today();
  const from = range.preset === 'custom' ? range.from : addDays(today(), 1 - Number(range.preset));
  const data = await api(`/api/stats?from=${from}&to=${to}`);
  const s = data.summary;
  const g = data.goals;
  const labels = data.days.map((d) => shortDate(d.date));
  const fromInput = h('input', { type: 'date', value: from, required: true, 'aria-label': 'From' });
  const toInput = h('input', { type: 'date', value: to, required: true, 'aria-label': 'To' });
  const tile = (value, label, key) => h('div', { class: 'card stat' }, h('b', { 'data-stat': key }, value), h('span', null, label));
  const completion = (label, met, total, noun = 'logged days') => h('div', { class: 'stack' }, h('div', { class: 'row between small' }, h('span', null, label), h('span', { class: 'muted' }, `${met} of ${total} ${noun}`)), bar(met, total));
  const monday = (date) => {
    const d = parseDay(date);
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return shortDate(iso(d));
  };
  const history = data.days.filter((d) => d.entries).reverse();
  const chart = (title, node) => h('section', { class: 'card stack' }, h('h3', null, title), node);

  const detail = h('details', { class: 'detail', open: showDetail, ontoggle: () => { showDetail = detail.open; } },
    h('summary', null, 'More detail'),
    h('div', { class: 'stack' },
      chart(`Water (${UNIT_LABEL[units().water]})`, barChart(labels, data.days.map((d) => waterValue(d.water_ml)), { goal: waterValue(g.water_ml), label: 'Water per day' })),
      chart('Weight', lineChart(data.weights.map((x) => ({ date: x.date, value: toDisplayWeight(x.kg) })), { label: 'Weight progression' })),
      h('section', { class: 'card stack' }, h('h3', null, 'Goal completion'),
        completion(data.objective === 'gain' ? 'Calories (90%+)' : data.objective === 'lose' ? 'Calories (within limit)' : 'Calories (within 10%)', s.calorie_days_met, s.logged_days),
        completion('Protein (90%+)', s.protein_days_met, s.logged_days),
        completion('Water', s.water_days_met, s.total_days, 'days')),
      chart('Weekly progress', h('div', { class: 'table-wrap' }, periodTable(data.days, monday, 'Week of'))),
      chart('Monthly progress', h('div', { class: 'table-wrap' }, periodTable(data.days, (d) => parseDay(d).toLocaleDateString('en-US', { month: 'short', year: '2-digit' }), 'Month'))),
      chart('Nutrition history', history.length ? h('div', { class: 'table-wrap' }, h('table', null,
        h('tr', null, ['Day', 'kcal', 'Protein', 'Carbs', 'Fat', 'Fiber', 'Sugar', 'Sodium'].map((x) => h('th', null, x))),
        history.map((d) => h('tr', null, h('td', null, h('a', { class: 'accent', href: `#/diary?date=${d.date}` }, shortDate(d.date))), ['kcal', 'protein', 'carbs', 'fat', 'fiber', 'sugar', 'sodium'].map((k) => h('td', null, fmt(d[k])))))))
        : empty('Log food to build your history.'))));

  return h('div', { class: 'stack' },
    progressHead('stats'),
    segmented([['7', 'Week'], ['30', 'Month'], ['90', '3 mo'], ['365', 'Year'], ['custom', 'Custom']], range.preset, (p) => { range = { preset: p, from, to }; refresh(); }),
    range.preset === 'custom' && h('form', { class: 'stack', onsubmit: submitForm(() => {
      if (fromInput.value > toInput.value) throw new Error('The start date is after the end date.');
      range = { preset: 'custom', from: fromInput.value, to: toInput.value };
      refresh();
    }) }, h('div', { class: 'grid2' }, field('From', fromInput), field('To', toInput)), h('button', { class: 'btn', type: 'submit' }, 'Apply')),
    h('div', { class: 'grid2' },
      tile(fmt(s.avg_kcal), 'Calories a day', 'kcal'),
      tile(`${fmt(s.avg_protein)} g`, 'Protein a day', 'protein'),
      tile(fmtWater(s.avg_water), 'Water a day', 'water'),
      tile(s.weight_change_kg === null ? '—' : signed(s.weight_change_kg), 'Weight change', 'weight')),
    chart('Calories', barChart(labels, data.days.map((d) => d.kcal), { goal: g.calories, label: 'Calories per day' })),
    chart('Protein (g)', barChart(labels, data.days.map((d) => d.protein), { goal: g.protein, label: 'Protein per day' })),
    detail);
}
