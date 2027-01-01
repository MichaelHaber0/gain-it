// Sign in, onboarding and settings.
import { h, api, state, sheet, closeSheets, toast, act, submitForm, field, numberInput, select, segmented, icon, header, fmt, trim, today, units, toDisplayWeight, toKg, waterInput, toMl, UNIT_LABEL } from './core.js';
import { refresh, applyTheme } from './app.js';

const ACTIVITY = [['sedentary', 'Sedentary — desk job, little exercise'], ['light', 'Light — 1–3 workouts a week'], ['moderate', 'Moderate — 3–5 workouts a week'], ['very', 'Very active — 6–7 hard workouts'], ['extra', 'Extra — physical job plus training']];
const OBJECTIVE = [['gain', 'Gain weight / muscle'], ['maintain', 'Maintain'], ['lose', 'Lose weight']];
const SEX = [['male', 'Male'], ['female', 'Female'], ['unspecified', 'Prefer not to say']];
const rates = (u) => (u === 'lb' ? [[0.113, '0.25 lb / week (lean)'], [0.227, '0.5 lb / week'], [0.34, '0.75 lb / week'], [0.454, '1 lb / week']] : [[0.1, '0.1 kg / week (lean)'], [0.25, '0.25 kg / week'], [0.35, '0.35 kg / week'], [0.5, '0.5 kg / week']]);
const nearest = (list, v) => String(list.reduce((a, b) => (Math.abs(b[0] - v) < Math.abs(a[0] - v) ? b : a))[0]);
export const DISCLAIMER = 'Calorie, macro and hydration targets are estimates from the Mifflin-St Jeor formula, not medical advice.';

// Inputs for the stats that drive the targets, in the chosen units.
function statFields(p, u) {
  const age = numberInput({ value: p.age ?? '', min: 18, max: 100, step: 1, required: true, name: 'age' });
  const sex = select(SEX, p.sex || 'unspecified', { name: 'sex' });
  const cm = numberInput({ value: trim(p.height_cm), required: true, name: 'height_cm' });
  const inches = p.height_cm ? Math.round(p.height_cm / 2.54) : null;
  const feet = numberInput({ value: inches ? Math.floor(inches / 12) : '', step: 1, required: true, name: 'feet' });
  const inch = numberInput({ value: inches ? inches % 12 : '', max: 11, name: 'inches' });
  const height = () => (u.height === 'cm' ? Number(cm.value) : (Number(feet.value) * 12 + Number(inch.value || 0)) * 2.54);
  const heightFields = u.height === 'cm' ? field('Height (cm)', cm) : h('div', { class: 'grid2' }, field('Height (ft)', feet), field('(in)', inch));
  const weight = numberInput({ value: trim(toDisplayWeight(p.weight_kg, u.weight)), required: true, name: 'weight' });
  const goal = numberInput({ value: trim(toDisplayWeight(p.target_weight_kg, u.weight)), required: true, name: 'target' });
  const activity = select(ACTIVITY, p.activity || 'moderate', { name: 'activity' });
  const objective = select(OBJECTIVE, p.objective || 'gain', { name: 'objective' });
  const rateList = rates(u.weight);
  const rate = select(rateList, nearest(rateList, p.rate_kg_week ?? rateList[1][0]), { name: 'rate' });
  const rateField = field('Pace', rate);
  const syncRate = () => { rateField.hidden = objective.value === 'maintain'; };
  objective.addEventListener('change', syncRate);
  syncRate();
  return {
    age, sex, heightFields, weight, goal, activity, objective, rateField,
    read: () => ({ age: age.value, sex: sex.value, height_cm: height(), weight_kg: toKg(weight.value, u.weight), target_weight_kg: toKg(goal.value, u.weight), activity: activity.value, objective: objective.value, rate_kg_week: Number(rate.value) }),
  };
}

const unitFields = (u, onChange) => {
  const make = (key, options) => segmented(options, u[key], (v) => { u[key] = v; onChange?.(); });
  return h('div', { class: 'stack' },
    field('Body weight', make('weight', [['lb', 'Pounds'], ['kg', 'Kilograms']])),
    field('Height', make('height', [['ftin', 'Feet & inches'], ['cm', 'Centimeters']])),
    field('Water', make('water', [['floz', 'fl oz'], ['ml', 'ml'], ['l', 'Liters']])));
};

// Google's own button, in redirect mode so it also works from the iPhone Home Screen.
function googleButton(clientId) {
  const box = h('div', { class: 'google' });
  const draw = () => {
    window.google.accounts.id.initialize({ client_id: clientId, ux_mode: 'redirect', login_uri: `${location.origin}/api/auth/google/redirect` });
    window.google.accounts.id.renderButton(box, { theme: 'filled_black', size: 'large', shape: 'pill', text: 'continue_with', width: Math.min(340, window.innerWidth - 48) });
  };
  if (window.google?.accounts) setTimeout(draw);
  else document.head.append(h('script', { src: 'https://accounts.google.com/gsi/client', async: true, onload: draw, onerror: () => box.append("Google sign-in didn't load. Use email below.") }));
  return box;
}

const enter = async () => {
  state.me = await api('/api/me');
  applyTheme();
  location.hash = !state.me.member ? '#/join' : state.me.profile.onboarded ? '#/home' : '#/onboarding';
};

export async function joinView() {
  const username = h('input', { required: true, minlength: 3, maxlength: 20, name: 'username', autocomplete: 'nickname' });
  const invite = h('input', { required: true, maxlength: 12, name: 'invite', autocapitalize: 'characters', autocomplete: 'off' });
  const needsCode = state.me.needsCode;
  const leave = h('button', { class: 'btn plain', type: 'button', onclick: (e) => act(e.currentTarget, async () => {
    await api('/api/auth/logout', { method: 'POST', body: {} });
    state.me = null;
    location.hash = '#/login';
  }) }, 'Sign out');
  if (state.me.user.removed) return h('div', { class: 'auth' }, h('h1', null, 'Removed'), h('p', { class: 'muted center' }, 'Your commissioner removed this account from the league. Ask them to let you back in.'), leave);
  return h('form', { class: 'auth', onsubmit: submitForm(async () => {
    await api('/api/league/join', { method: 'POST', body: { username: username.value, invite: invite.value } });
    await enter();
  }) },
    h('div', { class: 'center' }, h('h1', null, 'Join the league'), h('p', { class: 'muted' }, needsCode ? 'Pick your name and enter the code from your commissioner.' : 'Pick your name. You will be the commissioner.')),
    field('Username', username), needsCode && field('Invitation code', invite),
    h('button', { class: 'btn primary block', type: 'submit' }, 'Join'), leave);
}

export async function loginView({ query }) {
  const { needsInvite, googleClientId } = await api('/api/status');
  let mode = needsInvite ? 'login' : 'register';
  const username = h('input', { minlength: 3, maxlength: 20, name: 'username', autocomplete: 'nickname' });
  const invite = h('input', { maxlength: 12, name: 'invite', autocapitalize: 'characters', autocomplete: 'off' });
  const extra = h('div', { class: 'stack' });
  const email = h('input', { type: 'email', required: true, autocomplete: 'email', name: 'email' });
  const password = h('input', { type: 'password', required: true, minlength: 8, name: 'password' });
  const button = h('button', { class: 'btn primary block', type: 'submit' });
  const draw = () => {
    button.textContent = mode === 'login' ? 'Sign in' : 'Create account';
    extra.replaceChildren(...(mode === 'register' ? [field('Username', username), ...(needsInvite ? [field('Invitation code', invite)] : [])] : []));
    username.required = mode === 'register';
    invite.required = mode === 'register' && needsInvite;
    password.setAttribute('autocomplete', mode === 'login' ? 'current-password' : 'new-password');
  };
  draw();
  return h('form', { class: 'auth', onsubmit: submitForm(async () => {
    await api(`/api/auth/${mode}`, { method: 'POST', body: { email: email.value, password: password.value, ...(mode === 'register' ? { username: username.value, invite: invite.value } : {}) } });
    await enter();
  }) },
    h('img', { class: 'logo', src: '/icons/icon-192.png', alt: '' }),
    h('div', { class: 'center' }, h('h1', null, 'GAIN IT'), h('p', { class: 'muted' }, 'Your private fantasy fitness league.')),
    query?.get('error') && h('p', { class: 'danger center small' }, "Google sign-in didn't work. Try again."),
    googleClientId && googleButton(googleClientId),
    segmented([['register', 'New account'], ['login', 'Sign in']], mode, (m) => { mode = m; draw(); }),
    field('Email', email), field('Password (8+ characters)', password), extra, button);
}

export async function onboardingView() {
  const p = { ...state.me.profile };
  const u = { ...p.units };
  let step = 0;
  let f;
  let water;
  let targets;
  let goalInputs;
  const root = h('div', { class: 'stack' });
  const collected = {};

  // Remember what was typed (in the units it was typed in) before stepping back.
  function keep() {
    for (const [k, v] of Object.entries(f?.read() || {})) if (v !== '' && !(typeof v === 'number' && !(v > 0))) collected[k] = v;
  }

  function show() {
    const titles = ['Your units', 'About you', 'Weight', 'Activity & goal', 'Water', 'Your daily targets'];
    let body;
    if (step === 0) body = unitFields(u);
    if (step === 1) body = [h('div', { class: 'grid2' }, field('Age', f.age), field('Sex (for the formula)', f.sex)), f.heightFields];
    if (step === 2) body = h('div', { class: 'grid2' }, field(`Current weight (${u.weight})`, f.weight), field(`Target weight (${u.weight})`, f.goal));
    if (step === 3) body = [field('Activity level', f.activity), field('Fitness objective', f.objective), f.rateField];
    if (step === 4) body = [field(`Daily water goal (${UNIT_LABEL[u.water]})`, water), h('p', { class: 'small muted' }, 'Suggested from body weight. An estimate — change it to suit you.')];
    if (step === 5) body = [h('p', { class: 'muted small' }, `Estimated maintenance: ${fmt(targets.tdee)} kcal. Edit anything below. ${DISCLAIMER}`), h('div', { class: 'grid2' }, Object.entries(goalInputs).map(([k, el]) => field(k === 'calories' ? 'Calories (kcal)' : `${k[0].toUpperCase()}${k.slice(1)} (g)`, el)))];

    root.replaceChildren(
      h('div', { class: 'steps' }, titles.map((_, i) => h('i', { class: i <= step ? 'on' : '' }))),
      header(titles[step]),
      h('form', { class: 'stack', onsubmit: submitForm(next) }, body,
        h('button', { type: 'submit', class: 'btn primary block' }, step === 5 ? 'Start tracking' : 'Continue'),
        step > 0 && h('button', { type: 'button', class: 'btn plain', onclick: () => { keep(); step -= 1; show(); } }, 'Back')));
  }

  async function next() {
    if (step === 0) f = statFields({ ...p, ...collected }, u);
    if (step === 3) {
      Object.assign(collected, f.read());
      targets = await api('/api/targets/preview', { method: 'POST', body: collected });
      water = numberInput({ value: waterInput(targets.water_ml, u.water), required: true, name: 'water' });
    }
    if (step === 4) goalInputs = Object.fromEntries(['calories', 'protein', 'carbs', 'fat'].map((k) => [k, numberInput({ value: targets[k], required: true, name: k })]));
    if (step === 5) {
      const goals = { water_ml: toMl(water.value, u.water) };
      // Only values the person changed become fixed; the rest keep following their weight.
      for (const [k, el] of Object.entries(goalInputs)) if (Number(el.value) !== targets[k]) goals[k] = el.value;
      state.me = await api('/api/profile', { method: 'PUT', body: { ...collected, units: u, goals, onboarded: true, date: today(), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone } });
      location.hash = '#/home';
      return;
    }
    step += 1;
    show();
  }
  show();
  return root;
}

// ---------- notifications ----------
const b64 = (s) => Uint8Array.from(atob((s + '='.repeat((4 - (s.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function enableNotifications() {
  if (!('Notification' in window)) throw new Error('This browser has no notifications. On iPhone, add the app to your Home Screen first.');
  if (await Notification.requestPermission() !== 'granted') throw new Error('Notifications are blocked. Allow them in your browser settings.');
  if (!('serviceWorker' in navigator) || !window.PushManager) return 'Reminders will show while the app is open.';
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(state.me.vapidKey) });
  await api('/api/push/subscribe', { method: 'POST', body: { subscription: sub.toJSON() } });
  return 'Notifications are on for this device.';
}

async function disableNotifications() {
  const reg = await navigator.serviceWorker?.getRegistration();
  await (await reg?.pushManager?.getSubscription())?.unsubscribe();
  await api('/api/push/unsubscribe', { method: 'POST', body: {} });
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const dayChips = (selected) => {
  const set = new Set(selected);
  const el = h('div', { class: 'chips' }, DAY_NAMES.map((d, i) => {
    const chip = h('button', { type: 'button', class: 'chip', 'aria-pressed': String(set.has(i)), onclick: () => {
      set.has(i) ? set.delete(i) : set.add(i);
      chip.setAttribute('aria-pressed', String(set.has(i)));
    } }, d);
    return chip;
  }));
  el.read = () => [...set].sort();
  return el;
};

function reminderForm(p) {
  const r = p.reminders;
  const check = (on, name) => h('input', { type: 'checkbox', checked: on, name });
  // Times only show for reminders that are switched on.
  const group = (box, ...content) => {
    const el = h('div', { class: 'stack', hidden: !box.checked }, ...content);
    box.addEventListener('change', () => { el.hidden = !box.checked; });
    return el;
  };
  const time = (value, label) => h('input', { type: 'time', value, required: true, 'aria-label': label });
  const water = { on: check(r.water.on, 'water'), start: time(r.water.start, 'Water from'), end: time(r.water.end, 'Water until'), every: numberInput({ value: r.water.every, min: 1, max: 12, required: true }) };
  const meals = { on: check(r.meals.on, 'meals'), breakfast: time(r.meals.breakfast || '08:30', 'Breakfast'), lunch: time(r.meals.lunch || '13:00', 'Lunch'), dinner: time(r.meals.dinner || '19:00', 'Dinner') };
  const weight = { on: check(r.weight.on, 'weight'), time: time(r.weight.time, 'Weigh-in time'), weekdays: dayChips(r.weight.weekdays) };
  const goals = { on: check(r.goals.on, 'goals'), time: time(r.goals.time, 'Goal check time') };
  const days = dayChips(r.days);
  const toggle = (box, label) => h('label', { class: 'row between' }, h('h3', null, label), box);
  return h('form', { class: 'stack', onsubmit: submitForm(async () => {
    const values = (set) => Object.fromEntries(Object.entries(set).map(([k, el]) => [k, k === 'on' ? el.checked : el.read ? el.read() : el.value]));
    state.me = await api('/api/profile', { method: 'PUT', body: { reminders: { days: days.read(), water: values(water), meals: values(meals), weight: values(weight), goals: values(goals) }, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone } });
    closeSheets();
    toast('Reminders saved');
    refresh();
  }) },
    h('div', { class: 'card stack' }, toggle(water.on, 'Drink water'), group(water.on, h('div', { class: 'grid2' }, field('From', water.start), field('Until', water.end)), field('Every (hours)', water.every))),
    h('div', { class: 'card stack' }, toggle(meals.on, 'Log meals'), group(meals.on, h('div', { class: 'grid3' }, field('Breakfast', meals.breakfast), field('Lunch', meals.lunch), field('Dinner', meals.dinner)))),
    h('div', { class: 'card stack' }, toggle(weight.on, 'Record weight'), group(weight.on, field('Time', weight.time), weight.weekdays)),
    h('div', { class: 'card stack' }, toggle(goals.on, 'Daily nutrition goals'), group(goals.on, field('Evening check', goals.time))),
    field('Days reminders may run', days),
    h('button', { class: 'btn primary block', type: 'submit' }, 'Save reminders'),
    h('p', { class: 'small muted center' }, 'For alerts when the app is closed, add GAIN IT to your Home Screen and allow notifications.'),
    h('button', { type: 'button', class: 'btn', onclick: (e) => act(e.currentTarget, async () => toast(await enableNotifications())) }, 'Allow notifications'),
    h('button', { type: 'button', class: 'btn', onclick: (e) => act(e.currentTarget, async () => {
      const { sent } = await api('/api/push/test', { method: 'POST', body: {} });
      toast(sent ? 'Test notification sent' : 'No device is subscribed yet. Tap “Allow notifications” first.', { error: !sent });
    }) }, 'Send a test notification'),
    h('button', { type: 'button', class: 'btn plain', onclick: (e) => act(e.currentTarget, async () => { await disableNotifications(); toast('Push turned off for your devices'); }) }, 'Turn off push'));
}

async function save(body, message) {
  state.me = await api('/api/profile', { method: 'PUT', body });
  applyTheme();
  closeSheets();
  toast(message);
  refresh();
}

function profileSheet() {
  const p = state.me.profile;
  const u = units();
  const stats = statFields(p, u);
  sheet('Profile', h('form', { class: 'stack', onsubmit: submitForm(() => save(stats.read(), 'Profile saved')) },
    h('div', { class: 'grid2' }, field('Age', stats.age), field('Sex (for the formula)', stats.sex)), stats.heightFields,
    h('div', { class: 'grid2' }, field(`Weight (${u.weight})`, stats.weight), field(`Target (${u.weight})`, stats.goal)),
    field('Activity level', stats.activity), field('Objective', stats.objective), stats.rateField,
    h('button', { class: 'btn primary block', type: 'submit' }, 'Save profile')));
}

function goalsSheet() {
  const p = state.me.profile;
  const keys = [['calories', 'Calories (kcal)'], ['protein', 'Protein (g)'], ['carbs', 'Carbs (g)'], ['fat', 'Fat (g)'], ['water_ml', `Water (${UNIT_LABEL[units().water]})`]];
  const shown = (k) => (k === 'water_ml' ? waterInput(p.goals[k]) : String(p.goals[k]));
  const inputs = Object.fromEntries(keys.map(([k]) => [k, numberInput({ value: shown(k), required: true, name: k })]));
  sheet('Daily goals', h('form', { class: 'stack', onsubmit: submitForm(async () => {
    const goals = {};
    for (const [k] of keys) if (inputs[k].value !== shown(k)) goals[k] = k === 'water_ml' ? toMl(inputs[k].value) : inputs[k].value;
    await save({ goals }, 'Goals saved');
  }) },
    h('div', { class: 'grid2' }, keys.map(([k, label]) => field(label + (p.custom[k] ? ' · yours' : ''), inputs[k]))),
    h('p', { class: 'small muted' }, DISCLAIMER),
    h('button', { class: 'btn primary block', type: 'submit' }, 'Save goals'),
    h('button', { class: 'btn plain', type: 'button', onclick: (e) => act(e.currentTarget, () => save({ reset_goals: true }, 'Back to calculated goals')) }, 'Reset to calculated')));
}

function unitsSheet() {
  const draft = { ...units() };
  sheet('Units', h('form', { class: 'stack', onsubmit: submitForm(() => save({ units: draft }, 'Units saved')) },
    unitFields(draft), h('button', { class: 'btn primary block', type: 'submit' }, 'Save units')));
}

function appearanceSheet() {
  const theme = { ...state.me.profile.theme };
  const set = (key, value) => act(null, async () => {
    theme[key] = value;
    state.me = await api('/api/profile', { method: 'PUT', body: { theme } });
    applyTheme();
    toast('Theme saved');
  });
  sheet('Appearance', h('div', { class: 'stack' },
    field('Accent', segmented([['lime', 'Lime'], ['blue', 'Blue'], ['orange', 'Orange']], theme.accent, (v) => set('accent', v))),
    field('Background', segmented([['charcoal', 'Charcoal'], ['black', 'Pure black']], theme.bg, (v) => set('bg', v)))));
}

function exportSheet() {
  const row = (href, file, label) => h('a', { class: 'item', href, download: file }, h('span', { class: 'grow name' }, label), icon('download'));
  sheet('Export your data', h('div', { class: 'list' },
    row('/api/export', 'gain-it-export.json', 'Everything (JSON)'),
    [['entries', 'Food (CSV)'], ['water', 'Water (CSV)'], ['weights', 'Weight (CSV)']].map(([t, label]) => row(`/api/export?format=csv&type=${t}`, `gain-it-${t}.csv`, label))));
}

function accountSheet() {
  const current = h('input', { type: 'password', autocomplete: 'current-password', required: true });
  const next = h('input', { type: 'password', autocomplete: 'new-password', minlength: 8, required: true });
  const hasPassword = state.me.user.password;
  const deleteAccount = () => {
    const password = h('input', hasPassword ? { type: 'password', autocomplete: 'current-password', required: true } : { required: true, autocapitalize: 'characters' });
    sheet('Delete account', h('form', { class: 'stack', onsubmit: submitForm(async () => {
      await api('/api/account', { method: 'DELETE', body: hasPassword ? { password: password.value } : { confirm: password.value } });
      state.me = null;
      closeSheets();
      location.hash = '#/login';
    }) }, h('p', { class: 'muted' }, 'This permanently removes your account and all data. Export first if you want a copy.'),
      field(hasPassword ? 'Your password' : 'Type DELETE to confirm', password), h('button', { class: 'btn del block', type: 'submit' }, 'Delete everything')));
  };
  sheet('Account', h('div', { class: 'stack' },
    h('p', { class: 'muted' }, state.me.user.email),
    hasPassword && h('form', { class: 'card stack', onsubmit: submitForm(async () => {
      await api('/api/account/password', { method: 'POST', body: { current: current.value, next: next.value } });
      closeSheets();
      toast('Password changed');
    }) }, field('Current password', current), field('New password', next), h('button', { class: 'btn', type: 'submit' }, 'Change password')),
    h('button', { class: 'btn', type: 'button', onclick: (e) => act(e.currentTarget, async () => {
      await api('/api/auth/logout', { method: 'POST', body: {} });
      state.me = null;
      closeSheets();
      location.hash = '#/login';
    }) }, 'Sign out'),
    h('button', { class: 'btn plain del', type: 'button', onclick: deleteAccount }, 'Delete account')));
}

// The key goes straight to the server and is never shown again.
export function aiSheet(onChange) {
  const names = { groq: 'Groq', anthropic: 'Anthropic' };
  const { saved } = state.me.ai;
  const key = h('input', { type: 'password', name: 'key', required: true, autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', placeholder: 'Paste your key' });
  const done = (me, message) => {
    state.me = me;
    closeSheets();
    toast(message);
    onChange?.();
  };
  sheet('AI key', h('div', { class: 'stack' },
    h('p', { class: 'muted small' }, saved ? `Your ${names[saved.provider]} key ending in ${saved.ends} is saved. Paste a new one to replace it.` : 'Paste a Groq key (starts with gsk_) or an Anthropic key (sk-ant-) once. It stays on your GAIN IT server.'),
    h('form', { class: 'card stack', onsubmit: submitForm(async () => {
      done(await api('/api/ai-key', { method: 'PUT', body: { key: key.value } }), 'Key saved. AI is on.');
    }) }, field('API key', key), h('button', { class: 'btn primary', type: 'submit' }, 'Save key')),
    h('p', { class: 'muted small' }, 'Photos you analyze and meals you type for the AI are sent to that company.'),
    saved && h('button', { class: 'btn plain del', type: 'button', onclick: (e) => act(e.currentTarget, async () => {
      done(await api('/api/ai-key', { method: 'DELETE' }), 'Key removed');
    }) }, 'Remove key')));
}

const listContent = (ic, title, value) => [h('span', { class: 'tile' }, icon(ic)), h('span', { class: 'grow name' }, title), h('span', { class: 'value' }, value || ''), icon('right')];

// Every setting, shown on both the Profile and Settings screens.
export function preferenceLists() {
  const p = state.me.profile;
  const on = ['water', 'meals', 'weight', 'goals'].filter((k) => p.reminders[k]?.on).length;
  const row = (ic, title, value, onclick) => h('button', { class: 'item', onclick }, listContent(ic, title, value));
  return [
    h('div', { class: 'list' },
      row('user', 'My details', `${p.age} yrs`, profileSheet),
      row('target', 'Daily goals', `${fmt(p.goals.calories)} kcal`, goalsSheet),
      row('ruler', 'Units', `${p.units.weight}, ${UNIT_LABEL[p.units.water]}`, unitsSheet),
      row('bell', 'Reminders', on ? `${on} on` : 'Off', () => sheet('Reminders', reminderForm(state.me.profile))),
      row('palette', 'Appearance', '', appearanceSheet),
      row('spark', 'AI key', state.me.ai.configured ? 'On' : 'Off', () => aiSheet(refresh))),
    h('div', { class: 'list' },
      row('download', 'Export data', '', exportSheet),
      row('lock', 'Account', '', accountSheet)),
  ];
}

export const credits = () => [
  h('p', { class: 'small muted center' }, 'Food data: USDA FoodData Central (SR Legacy), compiled by TempoLife (tempolife.app, CC BY 4.0); branded products from Open Food Facts (ODbL).'),
  h('p', { class: 'small muted center' }, DISCLAIMER),
];

export async function settingsView() {
  state.me = await api('/api/me');
  return h('div', { class: 'stack' },
    header('Settings', '#/profile'),
    h('div', { class: 'list' }, h('a', { class: 'item', href: '#/meals' }, listContent('meals', 'Meals & recipes')), h('a', { class: 'item', href: '#/stats' }, listContent('stats', 'Nutrition, weight & water trends'))),
    preferenceLists(),
    credits());
}
