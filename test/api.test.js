import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/server.js';
import { calculateTargets } from '../src/targets.js';
import { dueReminders } from '../src/reminders.js';
import { startMocks, seen, AI_REPLY } from './mocks.js';

const dbFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gainit-')), 'test.db');
const listen = (app) => new Promise((r) => app.server.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${app.server.address().port}`)));
const DATE = '2026-03-10';
const PHOTO = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6, 7, 8]).toString('base64')}`;

function client(base) {
  let cookie = '';
  return async (url, { method = 'GET', body, expect = 200, headers } = {}) => {
    const res = await fetch(base + url, { method, headers: { cookie, 'x-requested-with': 'gainit', 'content-type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
    if (res.headers.get('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
    const text = await res.text();
    const data = (res.headers.get('content-type') || '').includes('json') ? JSON.parse(text) : text;
    assert.equal(res.status, expect, `${method} ${url} -> ${res.status}: ${text.slice(0, 300)}`);
    return data;
  };
}

test('targets: Mifflin-St Jeor with activity and surplus', () => {
  const t = calculateTargets({ age: 30, sex: 'male', height_cm: 180, weight_kg: 70, activity: 'moderate', objective: 'gain', rate_kg_week: 0.25 });
  assert.equal(t.bmr, 1680); // 700 + 1125 - 150 + 5
  assert.equal(t.tdee, 2604);
  assert.equal(t.calories, 2880); // + 275, rounded to 10
  assert.equal(t.protein, 126);
  assert.ok(Math.abs(t.protein * 4 + t.carbs * 4 + t.fat * 9 - t.calories) < 8);
  const lose = calculateTargets({ age: 60, sex: 'female', height_cm: 150, weight_kg: 50, activity: 'sedentary', objective: 'lose', rate_kg_week: 0.75 });
  assert.ok(lose.calories >= 1200);
});

test('full API journey, persistence and isolation', async (t) => {
  const mocks = await startMocks();
  let app = createApp({ dbFile });
  let base = await listen(app);
  let api = client(base);
  t.after(() => { app.server.close(); mocks.server.close(); });

  await t.test('auth and request protection', async () => {
    await api('/api/me', { expect: 401 });
    await api('/api/auth/register', { method: 'POST', body: { email: 'bad', password: 'longenough' }, expect: 400 });
    await api('/api/auth/register', { method: 'POST', body: { email: 'a@b.co', password: 'short' }, expect: 400 });
    await api('/api/auth/register', { method: 'POST', body: { email: 'a@b.co', password: 'password123' }, headers: { 'x-requested-with': '' }, expect: 403 });
    await api('/api/auth/register', { method: 'POST', body: { email: 'a@b.co', password: 'password123', username: 'Owner' } });
    assert.equal((await api('/api/me')).member.role, 'commissioner');
    // After the first account, an invitation code is required.
    await client(base)('/api/auth/register', { method: 'POST', body: { email: 'x@y.co', password: 'password123' }, expect: 403 });
    await client(base)('/api/auth/login', { method: 'POST', body: { email: 'a@b.co', password: 'wrongpassword' }, expect: 401 });
  });

  await t.test('onboarding, goals and overrides', async () => {
    const stats = { age: 30, sex: 'male', height_cm: 180, weight_kg: 70, target_weight_kg: 77, activity: 'moderate', objective: 'gain', rate_kg_week: 0.25 };
    assert.equal((await api('/api/targets/preview', { method: 'POST', body: stats })).calories, 2880);
    await api('/api/targets/preview', { method: 'POST', body: { ...stats, age: 12 }, expect: 400 });
    await api('/api/targets/preview', { method: 'POST', body: { ...stats, weight_kg: 55, objective: 'lose' }, expect: 400 });
    let me = await api('/api/profile', { method: 'PUT', body: { ...stats, onboarded: true, date: DATE, goals: { water_ml: 3000 } } });
    assert.equal(me.profile.goals.calories, 2880);
    assert.equal(me.profile.goals.water_ml, 3000);
    assert.equal(me.profile.start_weight_kg, 70);
    me = await api('/api/profile', { method: 'PUT', body: { goals: { protein: 170 } } });
    assert.equal(me.profile.goals.protein, 170);
    me = await api('/api/profile', { method: 'PUT', body: { activity: 'very' } });
    assert.equal(me.profile.goals.protein, 170, 'manual value is kept');
    assert.ok(me.profile.goals.calories > 2880, 'calculated value follows the profile');
    me = await api('/api/profile', { method: 'PUT', body: { activity: 'moderate', reset_goals: true } });
    assert.equal(me.profile.goals.protein, 126);
    me = await api('/api/profile', { method: 'PUT', body: { goals: { water_ml: 3000 }, units: { weight: 'kg', water: 'ml' }, theme: { accent: 'blue' } } });
    assert.equal(me.profile.units.weight, 'kg');
    assert.equal(me.profile.theme.accent, 'blue');
    await api('/api/profile', { method: 'PUT', body: { goals: { calories: 10 } }, expect: 400 });
  });

  let chicken;
  await t.test('reference search, categories, custom foods, favorites', async () => {
    const { foods } = await api('/api/foods/search?q=chicken%20breast');
    chicken = foods[0];
    assert.equal(chicken.name, 'Chicken breast, cooked');
    assert.equal(chicken.kcal, 165);
    assert.equal((await api('/api/foods/search?q=eggs')).foods[0].name, 'Egg, large');
    const { categories } = await api('/api/foods/categories');
    assert.equal(categories.length, 20);
    assert.ok((await api(`/api/foods/search?q=&category=${encodeURIComponent('Fruit')}`)).foods.length > 10);
    const custom = await api('/api/foods', { method: 'POST', body: { name: 'My oat shake', serving_g: 500, liquid: true, serving_label: '1 bottle', per_serving: { kcal: 800, protein: 50, carbs: 90, fat: 25 } } });
    assert.equal(custom.kcal, 160);
    assert.equal(custom.mine, true);
    const edited = await api(`/api/foods/${custom.id}`, { method: 'PUT', body: { name: 'My oat shake v2', serving_g: 500, per_serving: { kcal: 900, protein: 55, carbs: 100, fat: 28 } } });
    assert.equal(edited.kcal, 180);
    await api(`/api/foods/${chicken.id}`, { method: 'DELETE', expect: 403 });
    await api(`/api/foods/${chicken.id}/favorite`, { method: 'POST', body: { favorite: true } });
    assert.equal((await api('/api/foods/list/favorites')).foods.length, 1);
    await api('/api/foods', { method: 'POST', body: { name: 'x', serving_g: 0, per_serving: { kcal: 1 } }, expect: 400 });
  });

  let entry;
  await t.test('diary: add, edit, move, duplicate, delete, totals', async () => {
    entry = await api('/api/entries', { method: 'POST', body: { food_id: chicken.id, qty: 1, unit: 'serving', meal: 'lunch', date: DATE } });
    assert.equal(entry.grams, 172);
    assert.equal(entry.kcal, 284);
    const oz = await api('/api/entries', { method: 'POST', body: { food_id: chicken.id, qty: 4, unit: 'oz', meal: 'dinner', date: DATE } });
    assert.equal(oz.kcal, 187);
    const edited = await api(`/api/entries/${entry.id}`, { method: 'PATCH', body: { qty: 2, meal: 'snack' } });
    assert.equal(edited.kcal, 568);
    assert.equal(edited.meal, 'snack');
    const fixed = await api(`/api/entries/${entry.id}`, { method: 'PATCH', body: { totals: { kcal: 500, protein: 100, carbs: 0, fat: 10 } } });
    assert.equal(fixed.kcal, 500);
    const dup = await api(`/api/entries/${entry.id}/duplicate`, { method: 'POST', body: { meal: 'breakfast' } });
    let day = await api(`/api/day?date=${DATE}`);
    assert.equal(day.entries.length, 3);
    assert.equal(day.totals.kcal, 1187);
    await api(`/api/entries/${dup.id}`, { method: 'DELETE' });
    await api(`/api/entries/${dup.id}`, { method: 'DELETE', expect: 404 });
    await api('/api/entries', { method: 'POST', body: { quick: { name: 'Burger', kcal: 700, protein: 35 }, meal: 'dinner', date: DATE } });
    day = await api(`/api/day?date=${DATE}`);
    assert.equal(day.totals.kcal, 1387);
    assert.equal((await api('/api/foods/list/recent')).foods[0].id, chicken.id);
    await api('/api/entries', { method: 'POST', body: { food_id: chicken.id, meal: 'brunch', date: DATE }, expect: 400 });
    await api('/api/entries', { method: 'POST', body: { food_id: chicken.id, meal: 'lunch', date: '2026-02-30' }, expect: 400 });
  });

  await t.test('barcode: lookup, saved copy, unknown, missing data', async () => {
    const bar = await api('/api/barcode/4006381333931');
    assert.equal(bar.name, 'Test Protein Bar');
    assert.equal(bar.serving_g, 60);
    assert.equal(bar.sodium, 300);
    const calls = seen.length;
    assert.equal((await api('/api/barcode/4006381333931')).id, bar.id);
    assert.equal(seen.length, calls, 'second scan is served from the database');
    assert.equal((await api('/api/foods/list/scanned')).foods.length, 1);
    assert.equal((await api('/api/barcode/9999999999999', { expect: 404 })).code, 'NOT_FOUND');
    const none = await api('/api/barcode/5000000000005', { expect: 422 });
    assert.equal(none.name, 'Mystery Drink');
    await api('/api/barcode/12', { expect: 400 });
    // A product created by hand is found on the next scan.
    await api('/api/foods', { method: 'POST', body: { name: 'Local jerky', barcode: '9999999999999', serving_g: 30, per_serving: { kcal: 110, protein: 15 } } });
    assert.equal((await api('/api/barcode/9999999999999')).name, 'Local jerky');
    assert.ok(seen.find((s) => s.path.includes('4006381333931')).headers['user-agent'].startsWith('GainIt/'));
  });

  await t.test('branded search with fallback', async () => {
    assert.equal((await api('/api/foods/branded?q=protein%20bar')).foods[0].brand, 'Testco');
    assert.equal((await api('/api/foods/branded?q=fallback')).foods[0].name, 'Test Protein Bar');
  });

  await t.test('photo recognition: off, Anthropic, Groq, bad input', async () => {
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.GROQ_API_KEY;
    assert.equal((await api('/api/recognize', { method: 'POST', body: { image: PHOTO }, expect: 503 })).code, 'AI_NOT_CONFIGURED');
    process.env.ANTHROPIC_API_KEY = 'test-key';
    const a = await api('/api/recognize', { method: 'POST', body: { image: PHOTO, hint: 'lunch' } });
    assert.equal(a.items.length, 2);
    assert.equal(a.items[0].kcal, AI_REPLY.items[0].calories);
    const sent = seen.filter((s) => s.path === '/v1/messages').at(-1);
    assert.equal(sent.body.output_config.format.type, 'json_schema');
    assert.equal(sent.body.messages[0].content[0].source.media_type, 'image/jpeg');
    assert.equal(sent.headers.authorization, 'Bearer test-key'); // this SDK sends the key as a bearer token
    delete process.env.ANTHROPIC_API_KEY;
    process.env.GROQ_API_KEY = 'groq-test';
    assert.equal((await api('/api/recognize', { method: 'POST', body: { image: PHOTO } })).items[1].name, 'White rice');
    const groq = seen.filter((s) => s.path === '/openai/v1/chat/completions').at(-1).body;
    assert.equal(groq.reasoning_effort, 'none');
    assert.equal(groq.max_completion_tokens, 1500);
    assert.equal((await api('/api/recognize', { method: 'POST', body: { image: PHOTO, hint: 'picky model' } })).items.length, 2);
    assert.equal(seen.filter((s) => s.path === '/openai/v1/chat/completions').at(-1).body.reasoning_effort, undefined);
    await api('/api/recognize', { method: 'POST', body: { image: 'data:text/plain;base64,aGk=' }, expect: 400 });
    delete process.env.GROQ_API_KEY;
    const saved = await api('/api/entries', { method: 'POST', body: { quick: { ...a.items[0], source: 'ai' }, meal: 'dinner', date: DATE } });
    assert.equal(saved.estimated, true);
    assert.equal(saved.kcal, 248);
    const lift = await api('/api/workouts', { method: 'POST', body: { client_id: 'total-1', date: DATE, name: 'Total lifted', lifted_kg: 4000, exercises: [] } });
    assert.equal(lift.volume, 4000);
    assert.equal(lift.sets, 0);
    await api(`/api/workouts/${lift.id}`, { method: 'DELETE' });
  });

  await t.test('AI key saved in the app: checked, used, never sent back', async () => {
    const good = `gsk_good${'0'.repeat(30)}`;
    const put = (key, expect = 200) => api('/api/ai-key', { method: 'PUT', body: { key }, expect });
    await put('not a key', 400);
    await put(`gsk_bad${'0'.repeat(30)}`, 400);
    assert.equal((await api('/api/me')).ai.configured, false);
    const me = await put(`  ${good}\n`);
    assert.deepEqual(me.ai, { configured: true, provider: 'groq', saved: { provider: 'groq', ends: '0000' } });
    for (const url of ['/api/me', '/api/export']) assert.ok(!JSON.stringify(await api(url)).includes(good), url);
    process.env.ANTHROPIC_API_KEY = 'server-key'; // the person's own key wins over the server's
    await api('/api/recognize', { method: 'POST', body: { image: PHOTO } });
    assert.equal(seen.at(-1).path, '/openai/v1/chat/completions');
    assert.equal(seen.at(-1).headers.authorization, `Bearer ${good}`);
    delete process.env.ANTHROPIC_API_KEY;

    const claude = `sk-ant-api03-good-${'x'.repeat(30)}`;
    assert.equal((await put(claude)).ai.provider, 'anthropic');
    await api('/api/recognize', { method: 'POST', body: { image: PHOTO } });
    assert.equal(seen.at(-1).path, '/v1/messages');
    assert.ok(`${seen.at(-1).headers['x-api-key']}${seen.at(-1).headers.authorization}`.includes(claude));

    // Quick AI add: typed words are estimated and logged straight into the diary.
    await put(good);
    const typed = { text: 'spaghetti and meatballs', meal: 'dinner', date: '2026-03-20' };
    const { entries } = await api('/api/ai-add', { method: 'POST', body: typed });
    assert.deepEqual(entries.map((e) => [e.name, e.kcal, e.estimated, e.source, e.meal]), [['Grilled chicken', 248, true, 'ai', 'dinner'], ['White rice', 208, true, 'ai', 'dinner']]);
    assert.ok(seen.at(-1).body.messages[0].content[0].text.includes('spaghetti and meatballs'));
    assert.equal(seen.at(-1).body.messages[0].content.length, 1); // words only, no image
    assert.equal((await api('/api/day?date=2026-03-20')).totals.kcal, 456);
    await api('/api/ai-add', { method: 'POST', body: { ...typed, text: 'nothing edible' }, expect: 422 });
    await api('/api/ai-add', { method: 'POST', body: { ...typed, text: '' }, expect: 400 });
    await api('/api/ai-add', { method: 'POST', body: { ...typed, meal: 'brunch' }, expect: 400 });
    assert.equal((await api('/api/day?date=2026-03-20')).entries.length, 2);

    assert.equal((await api('/api/ai-key', { method: 'DELETE' })).ai.configured, false);
    await api('/api/ai-add', { method: 'POST', body: typed, expect: 503 });
    await api('/api/recognize', { method: 'POST', body: { image: PHOTO }, expect: 503 });
    await put(good); // left saved for the restart and delete-account checks
  });

  await t.test('meals and recipes', async () => {
    const rice = (await api('/api/foods/search?q=white%20rice')).foods[0];
    const recipe = await api('/api/recipes', { method: 'POST', body: { kind: 'recipe', name: 'Chicken rice', servings: 2, items: [{ food_id: chicken.id, grams: 300 }, { food_id: rice.id, grams: 400 }] } });
    assert.equal(recipe.total.kcal, 1015); // 495 + 520
    assert.equal(recipe.per_serving.kcal, 507.5);
    await api(`/api/recipes/${recipe.id}/log`, { method: 'POST', body: { date: '2026-03-11', meal: 'lunch', portions: 1 } });
    let day = await api('/api/day?date=2026-03-11');
    assert.equal(day.entries.length, 1);
    assert.equal(day.totals.kcal, 508);
    const upd = await api(`/api/recipes/${recipe.id}`, { method: 'PUT', body: { kind: 'meal', name: 'Chicken rice', servings: 1, items: recipe.items } });
    assert.equal(upd.kind, 'meal');
    await api(`/api/recipes/${recipe.id}/log`, { method: 'POST', body: { date: '2026-03-12', meal: 'lunch', portions: 1 } });
    assert.equal((await api('/api/day?date=2026-03-12')).entries.length, 2);
    const saved = await api('/api/recipes/from-day', { method: 'POST', body: { date: '2026-03-12', meal: 'lunch', name: 'Saved lunch' } });
    assert.equal(saved.total.kcal, 1015);
    await api(`/api/recipes/${saved.id}`, { method: 'DELETE' });
    await api('/api/recipes', { method: 'POST', body: { name: 'empty', items: [] }, expect: 400 });
  });

  await t.test('water, weight, statistics and export', async () => {
    const w = await api('/api/water', { method: 'POST', body: { date: DATE, ml: 500 } });
    await api('/api/water', { method: 'POST', body: { date: DATE, ml: 2600 } });
    assert.equal((await api(`/api/day?date=${DATE}`)).water_ml, 3100);
    await api(`/api/water/${w.id}`, { method: 'DELETE' });
    await api('/api/water', { method: 'POST', body: { date: DATE, ml: -5 }, expect: 400 });
    await api('/api/weights', { method: 'POST', body: { date: '2026-03-17', kg: 71 } });
    await api('/api/weights', { method: 'POST', body: { date: '2026-03-17', kg: 71.4 } });
    const { weights } = await api('/api/weights');
    assert.equal(weights.length, 2);
    assert.equal((await api('/api/me')).profile.weight_kg, 71.4);
    const s = await api('/api/stats?from=2026-03-09&to=2026-03-17');
    assert.equal(s.days.length, 9);
    assert.equal(s.summary.logged_days, 3);
    assert.equal(s.summary.avg_water, 2600);
    assert.equal(s.summary.weight_change_kg, 1.4);
    await api('/api/stats?from=2026-03-17&to=2026-03-09', { expect: 400 });
    const all = await api('/api/export');
    assert.ok(all.entries.length >= 5 && all.meals_and_recipes.length === 1 && all.custom_foods.length === 2);
    assert.ok(!JSON.stringify(all).includes('pass'), 'no password hash in export');
    await api('/api/entries', { method: 'POST', body: { quick: { name: '=HYPERLINK("x")', kcal: 1 }, meal: 'snack', date: DATE } });
    assert.match(await api('/api/export?format=csv&type=entries'), /'=HYPERLINK/);
    assert.match(await api('/api/export?format=csv&type=weights'), /^date,kg\n/);
  });

  await t.test('reminders are due once, and skipped when already done', async () => {
    const userId = 1;
    const profile = { timezone: 'America/New_York', goals: { calories: 3000, protein: 150, water_ml: 3000 }, reminders: { water: { on: true, start: '09:00', end: '21:00', every: 3 }, meals: { on: true, lunch: '12:00' }, weight: { on: true, time: '12:00', weekdays: [2] }, goals: { on: true, time: '12:00' } } };
    const noon = new Date('2026-03-24T16:02:00Z'); // Tuesday 12:02 in New York
    const due = dueReminders(app.db, userId, profile, noon).map((r) => r.title);
    assert.deepEqual(due, ['Time for water', 'Log your lunch', 'Weigh-in', 'Today’s targets']);
    assert.equal(dueReminders(app.db, userId, profile, noon).length, 0);
    assert.equal(dueReminders(app.db, userId, { ...profile, reminders: { ...profile.reminders, days: [0] } }, new Date('2026-03-25T16:02:00Z')).length, 0);
    await api('/api/profile', { method: 'PUT', body: { reminders: { water: { on: true, start: '25:00' } } }, expect: 400 });
    await api('/api/push/subscribe', { method: 'POST', body: { subscription: { endpoint: 'http://insecure', keys: {} } }, expect: 400 });
    assert.equal((await api('/api/push/test', { method: 'POST', body: {} })).sent, 0);
  });

  await t.test('data survives a restart', async () => {
    const before = await api(`/api/day?date=${DATE}`);
    app.server.closeAllConnections();
    app.server.close();
    app.db.close();
    app = createApp({ dbFile });
    base = await listen(app);
    api = client(base);
    await api('/api/auth/login', { method: 'POST', body: { email: 'a@b.co', password: 'password123' } });
    assert.deepEqual(await api(`/api/day?date=${DATE}`), before);
    assert.equal((await api('/api/recipes')).recipes.length, 1);
    assert.equal((await api('/api/me')).ai.saved.ends, '0000');
  });

  await t.test('second user is isolated; password change; account deletion', async () => {
    const invite = (await api('/api/admin')).invite;
    const other = client(base);
    await other('/api/auth/register', { method: 'POST', body: { email: 'o@b.co', password: 'password123', username: 'Other', invite } });
    const day = await api(`/api/day?date=${DATE}`);
    await other(`/api/entries/${day.entries[0].id}`, { method: 'DELETE', expect: 404 });
    await other(`/api/entries/${day.entries[0].id}`, { method: 'PATCH', body: { qty: 3 }, expect: 404 });
    await other('/api/recipes/1', { expect: 404 });
    assert.equal((await other('/api/foods/search?q=oat%20shake&scope=mine')).foods.length, 0);
    assert.equal((await other('/api/me')).ai.saved, null); // keys are per account
    await api('/api/account/password', { method: 'POST', body: { current: 'nope', next: 'password456' }, expect: 403 });
    await api('/api/account/password', { method: 'POST', body: { current: 'password123', next: 'password456' } });
    await api('/api/me');
    // The commissioner stays while the league has other members.
    await api('/api/account', { method: 'DELETE', body: { password: 'password456' }, expect: 403 });
    await other('/api/account', { method: 'DELETE', body: { password: 'password123' } });
    await api('/api/account', { method: 'DELETE', body: { password: 'password456' } });
    await api('/api/me', { expect: 401 });
    assert.equal(app.db.prepare('SELECT COUNT(*) n FROM entries WHERE user_id=1').get().n, 0);
    assert.equal(app.db.prepare('SELECT COUNT(*) n FROM ai_keys').get().n, 0);
  });

  await t.test('static files, traversal and headers', async () => {
    const res = await fetch(`${base}/`);
    assert.match(res.headers.get('content-security-policy'), /default-src 'self'/);
    for (const p of ['/js/app.js', '/styles.css', '/sw.js', '/manifest.webmanifest', '/vendor/zxing.js', '/vendor/zxing_reader.wasm', '/icons/icon-192.png']) assert.equal((await fetch(base + p)).status, 200, p);
    for (const p of ['/..%2fpackage.json', '/%2e%2e/src/server.js', '/.env']) assert.equal((await fetch(base + p)).status, 404, p);
  });
});
