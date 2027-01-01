// Food detail, logging, custom foods, quick add, entry editing and the Add screen.
import { h, api, state, sheet, closeSheets, toast, act, submitForm, field, numberInput, select, mealSelect, segmented, confirmSheet, backLink, icon, empty, spinner, header, fmt, trim, today, defaultMeal, niceDate, MEALS, MEAL_NAMES } from './core.js';
import { aiSheet } from './account.js';
import { refresh } from './app.js';

const UNIT_G = { g: 1, ml: 1, oz: 28.3495, lb: 453.592, floz: 29.5735 };
const STEP = { serving: 0.5, g: 10, ml: 10, oz: 1, lb: 0.25, floz: 1 };
const SOURCE = { usda: 'USDA', off: 'Open Food Facts', custom: 'Your food', ai: 'AI estimate', recipe: 'Recipe', meal: 'Saved meal', quick: 'Quick add' };
const NUTRIENTS = ['kcal', 'protein', 'carbs', 'fat', 'fiber', 'sugar', 'sodium'];
export const unitOptions = (food) => [['serving', food.serving_label || `serving (${trim(food.serving_g)} g)`], ...(food.liquid ? [['ml', 'ml'], ['floz', 'fl oz']] : [['g', 'grams'], ['oz', 'ounces']])];
export const gramsOf = (qty, unit, servingG) => Number(qty) * (unit === 'serving' ? servingG || 100 : UNIT_G[unit]);

export function nutritionPanel(per100, grams) {
  const v = (n, d = 1) => (per100[n] === null || per100[n] === undefined ? '—' : fmt((per100[n] * grams) / 100, d));
  const unit = (n, d, u) => (v(n, d) === '—' ? '—' : `${v(n, d)}${u}`);
  return h('div', { class: 'card stack center' },
    h('div', null, h('div', { class: 'huge', 'data-n': 'kcal' }, v('kcal', 0)), h('div', { class: 'muted' }, 'calories')),
    h('div', { class: 'grid4' }, [['protein', 'Protein'], ['carbs', 'Carbs'], ['fat', 'Fat'], ['sugar', 'Sugar']].map(([k, label]) => h('div', { class: 'stat' }, h('b', { 'data-n': k }, unit(k, 1, 'g')), h('span', null, label)))),
    h('p', { class: 'small muted' }, `Fiber ${unit('fiber', 1, ' g')} · Sodium ${unit('sodium', 0, ' mg')}`));
}

// Amount with − and + buttons, plus the unit picker. Switching units keeps the same quantity of food.
function amountPicker(food, startQty, startUnit, onChange) {
  const qty = numberInput({ value: trim(startQty, 2), min: 0.01, required: true, name: 'qty', 'aria-label': 'Amount' });
  const unit = select(unitOptions(food), startUnit, { name: 'unit', 'aria-label': 'Unit' });
  let previous = startUnit;
  const bump = (dir) => {
    const step = STEP[unit.value];
    qty.value = trim(Math.max(step, (Number(qty.value) || 0) + dir * step), 2);
    onChange();
  };
  unit.addEventListener('change', () => {
    const grams = gramsOf(qty.value || 1, previous, food.serving_g);
    qty.value = trim(grams / gramsOf(1, unit.value, food.serving_g), 2);
    previous = unit.value;
    onChange();
  });
  qty.addEventListener('input', onChange);
  const el = h('div', { class: 'row' },
    h('div', { class: 'stepper' },
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Less', onclick: () => bump(-1) }, icon('minus')),
      qty,
      h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'More', onclick: () => bump(1) }, icon('plus'))),
    h('div', { class: 'grow' }, unit));
  return { el, qty, unit };
}

const mealTabs = (value, onChange) => segmented(MEALS.map((m) => [m, MEAL_NAMES[m]]), value, onChange);

export async function logFood(food, { qty = 1, unit = 'serving', meal, date }) {
  const entry = await api('/api/entries', { method: 'POST', body: { food_id: food.id, qty, unit, meal, date } });
  toast(`Added to ${MEAL_NAMES[meal].toLowerCase()}`, {
    action: 'Undo', onAction: () => act(null, async () => { await api(`/api/entries/${entry.id}`, { method: 'DELETE' }); refresh(); }),
  });
  return entry;
}

export const target = () => ({ meal: state.meal || defaultMeal(), date: state.date || today() });

export function foodSheet(food, opts = {}) {
  const t = { ...target(), ...opts };
  const panel = h('div');
  const add = h('button', { class: 'btn primary block', type: 'submit' });
  const amount = amountPicker(food, 1, 'serving', () => draw());
  const meal = mealTabs(t.meal, (m) => { add.textContent = `Add to ${MEAL_NAMES[m]}`; });
  const date = h('input', { type: 'date', value: t.date, required: true, 'aria-label': 'Date' });
  const draw = () => panel.replaceChildren(nutritionPanel(food, gramsOf(amount.qty.value || 0, amount.unit.value, food.serving_g)));
  add.textContent = `Add to ${MEAL_NAMES[t.meal]}`;
  draw();

  const star = h('button', { type: 'button', class: `icon-btn sm${food.favorite ? ' on' : ''}`, 'aria-label': 'Favorite', 'aria-pressed': String(food.favorite), onclick: () => act(star, async () => {
    const f = await api(`/api/foods/${food.id}/favorite`, { method: 'POST', body: { favorite: !food.favorite } });
    food.favorite = f.favorite;
    star.classList.toggle('on', f.favorite);
    star.setAttribute('aria-pressed', String(f.favorite));
    toast(f.favorite ? 'Saved to favorites' : 'Removed from favorites');
    refresh();
  }) }, icon('star'));

  const s = sheet(food.name, h('form', { class: 'stack', onsubmit: submitForm(async () => {
    await logFood(food, { qty: Number(amount.qty.value), unit: amount.unit.value, meal: meal.value, date: date.value });
    closeSheets();
    opts.onLogged ? opts.onLogged() : refresh();
  }) },
    h('p', { class: 'small muted' }, [food.brand, SOURCE[food.source]].filter(Boolean).join(' · ')),
    panel, amount.el, meal,
    h('details', null, h('summary', null, 'Date and options'),
      h('div', { class: 'stack' },
        field('Date', date),
        food.barcode && h('p', { class: 'small muted' }, `Barcode ${food.barcode}`),
        food.source === 'off' && h('p', { class: 'small muted' }, 'Community-entered data. Check it against the package label.'),
        h('button', { type: 'button', class: 'btn', onclick: () => { s.close(); customFoodSheet({ food, copy: !food.mine }); } }, food.mine ? 'Edit food' : 'Edit a copy'),
        food.mine && h('button', { type: 'button', class: 'btn del', onclick: () => act(null, async () => {
          if (!await confirmSheet('Delete food', `Delete “${food.name}” from your foods? Diary entries stay.`)) return;
          await api(`/api/foods/${food.id}`, { method: 'DELETE' });
          closeSheets();
          refresh();
        }) }, 'Delete food'))),
    h('div', { class: 'dock' }, add)), { accessory: star });
}

export function customFoodSheet({ food, copy = false, prefill = {}, onSaved } = {}) {
  const base = food || prefill;
  const serving = food?.serving_g ?? 100;
  const val = (n) => (food && food[n] !== null && food[n] !== undefined ? trim((food[n] * serving) / 100, 1) : '');
  const f = {
    name: h('input', { value: base.name || '', required: true, maxlength: 150 }),
    brand: h('input', { value: base.brand || '', maxlength: 100 }),
    barcode: h('input', { value: base.barcode || '', inputmode: 'numeric' }),
    serving_label: h('input', { value: food?.serving_label || '', placeholder: 'e.g. 1 scoop', maxlength: 60 }),
    serving_g: numberInput({ value: trim(serving, 1), required: true, min: 0.1 }),
    liquid: h('input', { type: 'checkbox', checked: !!food?.liquid }),
  };
  const names = [['kcal', 'Calories'], ['protein', 'Protein (g)'], ['carbs', 'Carbs (g)'], ['fat', 'Fat (g)'], ['fiber', 'Fiber (g)'], ['sugar', 'Sugar (g)'], ['sodium', 'Sodium (mg)']];
  const n = Object.fromEntries(names.map(([k]) => [k, numberInput({ value: val(k), name: k, required: k === 'kcal' })]));
  const editing = food && !copy;
  const s = sheet(editing ? 'Edit food' : 'New food', h('form', { class: 'stack', onsubmit: submitForm(async () => {
    const body = {
      name: f.name.value, brand: f.brand.value, barcode: f.barcode.value, serving_label: f.serving_label.value, serving_g: f.serving_g.value, liquid: f.liquid.checked,
      per_serving: Object.fromEntries(Object.entries(n).map(([k, el]) => [k, el.value])),
    };
    const saved = await api(editing ? `/api/foods/${food.id}` : '/api/foods', { method: editing ? 'PUT' : 'POST', body });
    s.close();
    toast('Food saved');
    refresh();
    onSaved ? onSaved(saved) : foodSheet(saved);
  }) },
    field('Name', f.name),
    h('div', { class: 'grid2' }, field('Serving name', f.serving_label), field('Serving size (g or ml)', f.serving_g)),
    h('label', { class: 'row between' }, 'This is a drink', f.liquid),
    h('h2', null, 'Per serving'),
    h('div', { class: 'grid2' }, names.slice(0, 4).map(([k, label]) => field(label, n[k]))),
    h('details', null, h('summary', null, 'More details'),
      h('div', { class: 'stack' },
        h('div', { class: 'grid3' }, names.slice(4).map(([k, label]) => field(label, n[k]))),
        field('Brand (optional)', f.brand), field('Barcode (optional)', f.barcode))),
    h('button', { class: 'btn primary block', type: 'submit' }, 'Save food')));
}

// Quick AI add: type what you had and it goes straight into the diary as an estimate.
async function aiAdd(words, { meal, date }) {
  const { entries } = await api('/api/ai-add', { method: 'POST', body: { text: words, meal, date } });
  const kcal = entries.reduce((sum, e) => sum + e.kcal, 0);
  const sugar = entries.reduce((sum, e) => sum + (e.sugar || 0), 0);
  toast(`Added ${entries.map((e) => e.name).join(', ')} · ≈${fmt(kcal)} kcal, ${fmt(sugar)} g sugar to ${MEAL_NAMES[meal].toLowerCase()}`, {
    action: 'Undo',
    onAction: () => act(null, async () => {
      await Promise.all(entries.map((e) => api(`/api/entries/${e.id}`, { method: 'DELETE' })));
      refresh();
    }),
  });
  refresh();
}

function aiFields(send) {
  const input = h('input', { required: true, maxlength: 300, placeholder: 'e.g. cereal and milk', 'aria-label': 'What did you have?', enterkeyhint: 'send', autocomplete: 'off' });
  const button = h('button', { class: 'btn primary', type: 'submit' }, 'Add it');
  const onsubmit = submitForm(async () => {
    button.textContent = 'Adding…';
    try {
      await send(input.value);
      input.value = '';
    } finally {
      button.textContent = 'Add it';
    }
  });
  return { input, button, onsubmit };
}

// The one-line version on the Today screen. The meal follows the time of day.
export function aiAddBar() {
  if (!state.me.ai.configured) return h('button', { class: 'btn', type: 'button', onclick: () => aiSheet(refresh) }, 'Add your AI key to turn this on');
  const f = aiFields((words) => aiAdd(words, target()));
  return h('form', { class: 'ai-row', onsubmit: f.onsubmit }, f.input, f.button);
}

export function aiAddSheet(opts = {}) {
  if (!state.me.ai.configured) return aiSheet(() => { refresh(); if (state.me.ai.configured) aiAddSheet(opts); });
  const t = { ...target(), ...opts };
  const meal = mealTabs(t.meal);
  const f = aiFields(async (words) => {
    await aiAdd(words, { meal: meal.value, date: t.date });
    s.close();
  });
  const s = sheet('Quick AI add', h('form', { class: 'stack', onsubmit: f.onsubmit },
    field('What did you have?', f.input), meal, f.button,
    h('p', { class: 'small muted' }, 'Calories are an estimate. Tap the food in your diary to change it.')));
  f.input.focus();
  return s;
}

// Type the whole day's calories once. It replaces any total typed earlier today.
const TOTAL = 'Daily total';
export async function totalSheet() {
  const date = today();
  const day = await api(`/api/day?date=${date}`);
  const old = day.entries.filter((e) => e.name === TOTAL);
  const add = (list, k) => list.reduce((s, e) => s + (e[k] || 0), 0);
  const others = day.entries.filter((e) => e.name !== TOTAL);
  const kcal = numberInput({ required: true, value: old.length ? trim(day.totals.kcal) : '', 'aria-label': 'Total calories today' });
  const protein = numberInput({ value: old.length ? trim(day.totals.protein) : '', 'aria-label': 'Total protein today' });
  const s = sheet('What you ate today', h('form', { class: 'stack', onsubmit: submitForm(async () => {
    const rest = Math.round(Number(kcal.value) - add(others, 'kcal'));
    if (rest < 0) throw new Error(`You already logged ${fmt(add(others, 'kcal'))} calories today. Type that or more.`);
    const grams = protein.value === '' ? add(old, 'protein') : Math.max(0, Number(protein.value) - add(others, 'protein'));
    if (rest || grams) await api('/api/entries', { method: 'POST', body: { quick: { name: TOTAL, kcal: rest, protein: grams }, meal: 'snack', date } });
    for (const e of old) await api(`/api/entries/${e.id}`, { method: 'DELETE' });
    s.close();
    toast('Total saved');
    refresh();
  }) },
    h('p', { class: 'muted' }, 'Type the total for the whole day, not one food.'),
    field('Calories', kcal), field('Protein in grams (optional)', protein),
    h('button', { class: 'btn primary block', type: 'submit' }, 'Save total')));
}

export function quickAddSheet(opts = {}) {
  const t = { ...target(), ...opts };
  const name = h('input', { required: true, maxlength: 150, placeholder: 'e.g. Restaurant burger' });
  const inputs = Object.fromEntries(['kcal', 'protein', 'carbs', 'fat', 'sugar'].map((k) => [k, numberInput({ required: k === 'kcal' })]));
  const meal = mealTabs(t.meal);
  const s = sheet('Quick add', h('form', { class: 'stack', onsubmit: submitForm(async () => {
    const quick = { name: name.value, ...Object.fromEntries(Object.entries(inputs).map(([k, el]) => [k, el.value])) };
    await api('/api/entries', { method: 'POST', body: { quick, meal: meal.value, date: t.date } });
    s.close();
    toast(`Added to ${MEAL_NAMES[meal.value].toLowerCase()} · ${niceDate(t.date)}`);
    refresh();
  }) },
    field('What did you have?', name),
    h('div', { class: 'grid2' }, field('Calories', inputs.kcal), field('Protein (g)', inputs.protein), field('Carbs (g)', inputs.carbs), field('Fat (g)', inputs.fat), field('Sugar (g)', inputs.sugar)),
    meal,
    h('button', { class: 'btn primary block', type: 'submit' }, 'Add to diary')));
}

export function entrySheet(entry) {
  const per100 = Object.fromEntries(NUTRIENTS.map((n) => [n, entry[n] === null ? null : (entry[n] * 100) / entry.grams]));
  const liquid = ['ml', 'floz'].includes(entry.unit);
  const name = h('input', { value: entry.name, required: true, maxlength: 150, 'aria-label': 'Name' });
  const overrides = Object.fromEntries(['kcal', 'protein', 'carbs', 'fat', 'sugar'].map((k) => [k, numberInput({ value: trim(entry[k], 1), name: k })]));
  let edited = false;
  const panel = h('div');
  const amount = amountPicker({ serving_g: entry.serving_g, serving_label: entry.serving_label, liquid }, entry.qty, entry.unit, () => rescale());
  const grams = () => gramsOf(amount.qty.value || 0, amount.unit.value, entry.serving_g);
  const draw = () => panel.replaceChildren(nutritionPanel(per100, grams()));
  const rescale = () => {
    draw();
    if (!edited) for (const k of Object.keys(overrides)) overrides[k].value = per100[k] === null ? '' : trim((per100[k] * grams()) / 100, 1);
  };
  const meal = mealTabs(entry.meal);
  const date = h('input', { type: 'date', value: entry.date, required: true, 'aria-label': 'Date' });
  for (const el of Object.values(overrides)) el.addEventListener('input', () => { edited = true; });
  draw();

  const s = sheet('Edit entry', h('form', { class: 'stack', onsubmit: submitForm(async () => {
    const body = { name: name.value, qty: Number(amount.qty.value), unit: amount.unit.value, meal: meal.value, date: date.value };
    if (edited) body.totals = { ...Object.fromEntries(['fiber', 'sodium'].map((k) => [k, per100[k] === null ? null : (per100[k] * grams()) / 100])), ...Object.fromEntries(Object.entries(overrides).map(([k, el]) => [k, el.value])) };
    await api(`/api/entries/${entry.id}`, { method: 'PATCH', body });
    s.close();
    toast('Entry updated');
    refresh();
  }) },
    entry.estimated && h('div', null, h('span', { class: 'badge est' }, '≈ AI estimate')),
    name, panel, amount.el, meal,
    h('details', null, h('summary', null, 'Date and corrections'),
      h('div', { class: 'stack' }, field('Date', date),
        h('div', { class: 'grid2' }, field('Calories', overrides.kcal), field('Protein (g)', overrides.protein), field('Carbs (g)', overrides.carbs), field('Fat (g)', overrides.fat), field('Sugar (g)', overrides.sugar)))),
    h('div', { class: 'grid2' },
      h('button', { type: 'button', class: 'btn', onclick: (e) => act(e.currentTarget, async () => {
        await api(`/api/entries/${entry.id}/duplicate`, { method: 'POST', body: {} });
        s.close();
        toast('Entry duplicated');
        refresh();
      }) }, 'Duplicate'),
      h('button', { type: 'button', class: 'btn del', onclick: (e) => act(e.currentTarget, async () => {
        await api(`/api/entries/${entry.id}`, { method: 'DELETE' });
        s.close();
        refresh();
        toast('Entry deleted', { action: 'Undo', onAction: () => act(null, async () => {
          await api('/api/entries', { method: 'POST', body: { meal: entry.meal, date: entry.date, quick: { name: entry.name, grams: entry.grams, liquid, source: entry.estimated ? 'ai' : 'quick', ...Object.fromEntries(NUTRIENTS.map((k) => [k, entry[k]])) } } });
          refresh();
        }) });
      }) }, 'Delete')),
    h('div', { class: 'dock' }, h('button', { class: 'btn primary block', type: 'submit' }, 'Save changes'))));
}

export function foodRow(food, { onPick } = {}) {
  const kcal = fmt((food.kcal * food.serving_g) / 100);
  const pick = onPick || foodSheet;
  return h('div', { class: 'item', role: 'button', tabindex: 0, 'data-food': food.name,
    onclick: () => pick(food), onkeydown: (e) => e.key === 'Enter' && pick(food) },
    h('div', { class: 'grow' },
      h('span', { class: 'name' }, food.name),
      h('span', { class: 'sub' }, [`${kcal} kcal`, food.serving_label || `${trim(food.serving_g)} g`, food.brand].filter(Boolean).join(' · '))),
    onPick ? icon('right') : h('button', { class: 'plus', 'aria-label': `Quick add ${food.name}`, onclick: (e) => {
      e.stopPropagation();
      act(e.currentTarget, async () => { await logFood(food, { ...target() }); refresh(); });
    } }, icon('plus')));
}

const listOf = (items, message, opts) => h('div', { class: 'list' }, items.length ? items.map((f) => foodRow(f, opts)) : empty(message));

// Search box and results. With `tabs`, the empty state also offers favorites, own foods and saved meals.
export function foodSearch({ onPick, initial = '', tabs = false, actions = [], footer } = {}) {
  const input = h('input', { type: 'search', placeholder: 'Search food', 'aria-label': 'Search foods', value: initial, enterkeyhint: 'search', autocorrect: 'off' });
  const results = h('div', { class: 'stack' });
  let tab = 'suggested';
  let category = null;
  let run = 0;
  let timer;
  const tabBar = tabs && segmented([['suggested', 'Suggested'], ['favorites', 'Favorites'], ['mine', 'My foods'], ['meals', 'Meals']], tab, (k) => { tab = k; search(); });

  async function idle() {
    if (tab === 'favorites') {
      const { foods } = await api('/api/foods/list/favorites');
      return [listOf(foods, 'Tap the star on a food to save it here.', { onPick })];
    }
    if (tab === 'mine') {
      const { foods } = await api('/api/foods/search?scope=mine');
      return [listOf(foods, 'Foods you create appear here.', { onPick })];
    }
    if (tab === 'meals') {
      const { mealRow } = await import('./meals.js');
      const { recipes } = await api('/api/recipes');
      return [h('div', { class: 'list' }, recipes.length ? recipes.map(mealRow) : empty('No saved meals yet.')), h('a', { class: 'btn block', href: '#/meal/new' }, 'New meal or recipe')];
    }
    const [recent, common, cats] = await Promise.all([tabs ? api('/api/foods/list/recent') : { foods: [] }, api('/api/foods/search?scope=common'), api('/api/foods/categories')]);
    return [
      h('div', { class: 'chips' }, cats.categories.map((c) => h('button', { type: 'button', class: 'chip', onclick: () => { category = c.name; search(); } }, c.name))),
      recent.foods.length && h('h2', null, 'Recent'),
      recent.foods.length && listOf(recent.foods.slice(0, 6), '', { onPick }),
      h('h2', null, 'Bulking staples'),
      listOf(common.foods, 'Nothing here yet.', { onPick }),
    ].filter(Boolean);
  }

  async function search() {
    const id = ++run;
    const q = input.value.trim();
    if (tabBar) tabBar.hidden = !!(q || category);
    try {
      if (!q && !category) {
        const content = await idle();
        if (id === run) results.replaceChildren(...content);
        return;
      }
      const params = new URLSearchParams({ q });
      if (category) params.set('category', category);
      const local = await api(`/api/foods/search?${params}`);
      if (id !== run) return;
      const branded = h('div', { class: 'stack' });
      const brandBtn = q.length > 1 && h('button', { type: 'button', class: 'btn block', 'data-branded': true, onclick: () => searchBrands(q, branded, brandBtn) }, icon('search'), 'Search branded products');
      results.replaceChildren(
        category ? h('div', { class: 'chips' }, h('button', { type: 'button', class: 'chip', 'aria-pressed': 'true', onclick: () => { category = null; search(); } }, `${category} ✕`)) : '',
        listOf(local.foods, 'No saved or built-in foods match. Try branded products, or create your own.', { onPick }),
        brandBtn || '', branded);
    } catch (err) {
      if (id === run) results.replaceChildren(empty(err.message));
    }
  }

  async function searchBrands(q, host, button) {
    button.disabled = true;
    host.replaceChildren(spinner());
    try {
      const { foods } = await api(`/api/foods/branded?${new URLSearchParams({ q })}`);
      host.replaceChildren(h('h2', null, 'Branded'), listOf(foods, 'No branded products found.', { onPick }), h('p', { class: 'small muted center' }, 'From Open Food Facts'));
    } catch (err) {
      host.replaceChildren(empty(err.message));
      button.disabled = false;
    }
  }

  input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(search, 220); });
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    clearTimeout(timer);
    input.blur();
    search().then(() => results.querySelector('[data-branded]')?.click());
  });
  search();
  return { el: h('div', { class: 'stack' }, h('div', { class: 'searchbar' }, h('div', { class: 'grow' }, input), ...actions), tabBar, results, footer), search };
}

export async function addView({ query }) {
  if (MEALS.includes(query.get('meal'))) state.meal = query.get('meal');
  if (query.get('date')) state.date = query.get('date');
  const { meal, date } = target();
  state.meal = meal;
  state.date = date;
  const pick = mealSelect(meal, { class: 'pill-select', 'aria-label': 'Meal', onchange: () => { state.meal = pick.value; } });
  const row = (ic, label, onclick) => h('button', { class: 'item', onclick }, h('span', { class: 'tile' }, icon(ic)), h('span', { class: 'grow name' }, label), icon('right'));
  const link = (path, ic, label) => h('a', { class: 'icon-btn', 'aria-label': label, href: `#/${path}?date=${date}` }, icon(ic));
  const parent = date === today() ? ['#/home', 'Today'] : [`#/diary?date=${date}`, niceDate(date)];

  return h('div', { class: 'stack' },
    backLink(...parent),
    header('Add food', pick),
    h('button', { class: 'btn block', type: 'button', onclick: () => aiAddSheet({ meal: state.meal || meal, date }) }, icon('spark'), 'Quick AI add'),
    foodSearch({
      initial: query.get('q') || '',
      tabs: true,
      actions: [link('scan', 'scan', 'Scan barcode'), link('photo', 'camera', 'Photo of meal')],
      footer: h('div', { class: 'list' }, row('bolt', 'Quick add calories', () => quickAddSheet()), row('plus', 'Create a food', () => customFoodSheet())),
    }).el);
}
