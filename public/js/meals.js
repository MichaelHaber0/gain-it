// Saved meals and recipes.
import { h, api, toast, act, sheet, closeSheets, field, numberInput, mealSelect, segmented, confirmSheet, backLink, icon, empty, header, fmt, trim, niceDate, MEAL_NAMES } from './core.js';
import { foodSearch, target } from './food.js';
import { refresh } from './app.js';

const sum = (items, k) => items.reduce((s, i) => s + ((i.per100[k] || 0) * i.grams) / 100, 0);

function logSheet(recipe) {
  const t = target();
  const portions = numberInput({ value: recipe.kind === 'meal' ? trim(recipe.servings) : 1, min: 0.1, required: true });
  const meal = mealSelect(t.meal);
  const date = h('input', { type: 'date', value: t.date });
  const info = h('p', { class: 'muted small' });
  const draw = () => { const n = Number(portions.value) || 0; info.textContent = `${fmt(recipe.per_serving.kcal * n)} kcal · ${fmt(recipe.per_serving.protein * n)} g protein · ${fmt(recipe.per_serving.carbs * n)} g carbs · ${fmt(recipe.per_serving.fat * n)} g fat · ${fmt(recipe.per_serving.sugar * n)} g sugar`; };
  portions.addEventListener('input', draw);
  draw();
  const button = h('button', { class: 'btn primary block', onclick: () => act(button, async () => {
    await api(`/api/recipes/${recipe.id}/log`, { method: 'POST', body: { portions: portions.value, meal: meal.value, date: date.value } });
    s.close();
    toast(`${recipe.name} added to ${MEAL_NAMES[meal.value].toLowerCase()} · ${niceDate(date.value)}`);
    refresh();
  }) }, 'Add to diary');
  const s = sheet(recipe.name, h('div', { class: 'stack' }, field('Servings', portions), info, h('div', { class: 'grid2' }, field('Meal', meal), field('Date', date)), button,
    h('div', { class: 'grid2' },
      h('a', { class: 'btn', href: `#/meal/${recipe.id}` }, 'Edit'),
      h('button', { class: 'btn del', onclick: () => act(null, async () => {
        if (!await confirmSheet('Delete', `Delete “${recipe.name}”? Diary entries stay.`)) return;
        await api(`/api/recipes/${recipe.id}`, { method: 'DELETE' });
        closeSheets();
        refresh();
      }) }, 'Delete'))));
}

export function mealRow(r) {
  return h('button', { class: 'item', 'data-recipe': r.name, onclick: () => logSheet(r) },
    h('div', { class: 'grow' }, h('span', { class: 'name' }, r.name), h('span', { class: 'sub' }, `${r.kind === 'meal' ? 'Meal' : 'Recipe'} · ${fmt(r.per_serving.protein)} g protein per serving`)),
    h('span', { class: 'num' }, fmt(r.per_serving.kcal)), icon('right'));
}

export async function mealsView() {
  const { recipes } = await api('/api/recipes');
  return h('div', { class: 'stack' },
    backLink('#/settings', 'Settings'),
    header('Meals'),
    h('div', { class: 'list' }, recipes.length ? recipes.map(mealRow) : empty('Save a shake, a lunch or a recipe once, then log it in two taps.')),
    h('a', { class: 'btn primary block', href: '#/meal/new' }, 'New meal or recipe'));
}

export async function mealEditView({ param }) {
  const existing = param === 'new' ? null : await api(`/api/recipes/${param}`);
  const items = (existing?.items || []).map((i) => ({
    food_id: i.food_id, name: i.name, grams: i.grams,
    per100: Object.fromEntries(['kcal', 'protein', 'carbs', 'fat', 'sugar'].map((k) => [k, ((i[k] || 0) * 100) / i.grams])),
  }));
  let kind = existing?.kind || 'recipe';
  const name = h('input', { value: existing?.name || '', placeholder: 'e.g. Mass shake', maxlength: 120, required: true, 'aria-label': 'Name' });
  const servings = numberInput({ value: trim(existing?.servings || 1, 2), min: 0.25 });
  const list = h('div', { class: 'list' });
  const totals = h('div', { class: 'card stack' });

  const drawTotals = () => {
    const n = Number(servings.value) || 1;
    totals.replaceChildren(
      h('h2', null, 'Calculated from ingredients'),
      h('div', { class: 'table-wrap' }, h('table', null,
        h('tr', null, h('th', null, ''), h('th', null, 'kcal'), h('th', null, 'Protein'), h('th', null, 'Carbs'), h('th', null, 'Fat'), h('th', null, 'Sugar')),
        [['Total', 1], ['Per serving', n]].map(([label, div]) => h('tr', null, h('td', null, label), ['kcal', 'protein', 'carbs', 'fat', 'sugar'].map((k) => h('td', { 'data-total': `${label}-${k}` }, fmt(sum(items, k) / div))))))));
  };
  const drawList = () => {
    list.replaceChildren(...(items.length ? items.map((item, index) => {
      const grams = numberInput({ value: trim(item.grams), min: 0.1, 'aria-label': `${item.name} grams`, oninput: () => { item.grams = Number(grams.value) || 0; drawTotals(); } });
      grams.style.width = '92px';
      return h('div', { class: 'item' }, h('div', { class: 'grow' }, h('span', { class: 'name' }, item.name), h('span', { class: 'sub' }, `${fmt(item.per100.kcal)} kcal per 100 g`)), grams, h('span', { class: 'muted small' }, 'g'),
        h('button', { type: 'button', class: 'icon-btn sm', 'aria-label': `Remove ${item.name}`, onclick: () => { items.splice(index, 1); drawList(); drawTotals(); } }, icon('trash')));
    }) : [empty('No ingredients yet.')]));
  };
  servings.addEventListener('input', drawTotals);
  drawList();
  drawTotals();

  const save = h('button', { class: 'btn primary block', onclick: () => act(save, async () => {
    await api(existing ? `/api/recipes/${existing.id}` : '/api/recipes', { method: existing ? 'PUT' : 'POST', body: { kind, name: name.value, servings: servings.value, items } });
    toast('Saved');
    location.hash = '#/meals';
  }) }, 'Save');

  return h('div', { class: 'stack' },
    backLink('#/meals', 'Meals'),
    header(existing ? 'Edit' : 'New recipe'),
    segmented([['recipe', 'Recipe'], ['meal', 'Meal']], kind, (k) => { kind = k; }),
    h('p', { class: 'small muted' }, 'A recipe logs as one dish by the serving. A meal logs each food separately.'),
    field('Name', name), field('Servings this makes', servings),
    h('h2', null, 'Ingredients'), list,
    h('button', { class: 'btn block', onclick: () => {
      const s = sheet('Add ingredient', foodSearch({ onPick: (food) => {
        items.push({ food_id: food.id, name: food.name, grams: food.serving_g, per100: { kcal: food.kcal, protein: food.protein, carbs: food.carbs, fat: food.fat, sugar: food.sugar } });
        s.close();
        drawList();
        drawTotals();
      } }).el);
    } }, icon('plus'), 'Add ingredient'),
    totals, save);
}
