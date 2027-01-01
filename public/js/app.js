import { h, api, state, icon, spinner, toast, sheet, closeSheets, toMl, units } from './core.js';
import { homeView, waterView, weightView, statsView, weightSheet, addWater, QUICK_WATER, SHORT_UNIT } from './pages.js';
import { addView, quickAddSheet, aiAddSheet } from './food.js';
import { scanView, photoView, leaveScanner } from './scan.js';
import { mealsView, mealEditView } from './meals.js';
import { loginView, joinView, onboardingView, settingsView } from './account.js';
import { leagueView, matchupView, memberView, profileView, rewardsView, adminView } from './league.js';
import { foodView, workoutsView, workoutView } from './train.js';

const ROUTES = {
  home: homeView, diary: foodView, track: foodView, workouts: workoutsView, workout: workoutView, join: joinView,
  league: leagueView, matchup: matchupView, member: memberView, profile: profileView, rewards: rewardsView, admin: adminView, add: addView, scan: scanView, photo: photoView, meals: mealsView, meal: mealEditView,
  water: waterView, weight: weightView, stats: statsView, settings: settingsView, login: loginView, onboarding: onboardingView,
};
// Which tab stays lit on each screen.
const TAB = {
  home: 'home', water: 'home', weight: 'home', stats: 'home', league: 'league', matchup: 'league', member: 'league',
  diary: 'diary', track: 'diary', add: 'diary', scan: 'diary', photo: 'diary', workouts: 'diary', workout: 'diary', meals: 'diary', meal: 'diary',
  rewards: 'rewards', profile: 'profile', settings: 'profile', admin: 'profile',
};
// Screens that show shared numbers and redraw when the server says something changed.
const LIVE = ['home', 'league', 'matchup', 'member', 'rewards', 'profile'];
const view = document.getElementById('view');
const nav = document.getElementById('nav');
let token = 0;

export { addMenu };

export function applyTheme() {
  const theme = state.me?.profile.theme || { accent: 'lime', bg: 'charcoal' };
  document.documentElement.dataset.accent = theme.accent;
  document.documentElement.dataset.bg = theme.bg;
  document.querySelector('meta[name=theme-color]').content = theme.bg === 'black' ? '#000000' : '#0d0d0f';
}

function parseHash() {
  const [path, search = ''] = location.hash.replace(/^#\/?/, '').split('?');
  const [name, param] = path.split('/');
  return { name: ROUTES[name] ? name : 'home', param, query: new URLSearchParams(search) };
}

function addMenu() {
  const go = (hash) => () => { closeSheets(); location.hash = hash; };
  const then = (fn) => () => { closeSheets(); fn(); };
  const tile = (ic, label, onclick) => h('button', { class: 'quick', onclick }, icon(ic), label);
  const row = (ic, label, onclick) => h('button', { class: 'item', onclick }, h('span', { class: 'tile' }, icon(ic)), h('span', { class: 'grow name' }, label), icon('right'));
  sheet('Add', h('div', { class: 'stack' },
    h('button', { class: 'btn primary block', onclick: then(() => aiAddSheet()) }, icon('spark'), 'Quick AI add'),
    h('button', { class: 'btn block', onclick: go('#/workouts') }, icon('dumbbell'), 'Log a workout'),
    h('div', { class: 'grid2' },
      tile('search', 'Search food', go('#/add')),
      tile('scan', 'Scan barcode', go('#/scan')),
      tile('camera', 'Photo of meal', go('#/photo')),
      tile('bolt', 'Quick add', then(() => quickAddSheet()))),
    h('div', { class: 'card stack' },
      h('h3', null, 'Water'),
      h('div', { class: 'grid4' }, QUICK_WATER().map((v) => h('button', { class: 'btn sm', onclick: then(() => addWater(toMl(v)).catch((e) => toast(e.message, { error: true }))) }, `+${v} ${SHORT_UNIT[units().water]}`)))),
    h('div', { class: 'list' },
      row('meals', 'Saved meals', go('#/meals')),
      row('scale', 'Log weight', then(() => weightSheet())))));
}

function drawNav(current) {
  const link = (name, label, ic) => h('a', { href: `#/${name}`, 'aria-current': TAB[current] === name ? 'page' : null }, icon(ic || name), label);
  nav.replaceChildren(
    link('home', 'Home'), link('league', 'League'), link('diary', 'Track', 'plus'), link('rewards', 'Rewards', 'trophy'), link('profile', 'Profile', 'user'));
}

async function render({ keepScroll = false } = {}) {
  const mine = ++token;
  const route = parseHash();
  if (!state.me && route.name !== 'login') { location.hash = '#/login'; return; }
  if (state.me && !state.me.member && route.name !== 'join') { location.hash = '#/join'; return; }
  if (state.me?.member && !state.me.profile.onboarded && route.name !== 'onboarding') { location.hash = '#/onboarding'; return; }
  if (state.me?.member && (route.name === 'join' || (state.me.profile.onboarded && (route.name === 'login' || route.name === 'onboarding')))) { location.hash = '#/home'; return; }
  const bare = ['login', 'join', 'onboarding'].includes(route.name);
  if (!bare) listen();
  nav.hidden = bare;
  if (!bare) drawNav(route.name);
  // A day or meal picked in the diary only applies to the screens reached from it.
  if (!['diary', 'track', 'add', 'scan', 'photo', 'meals', 'meal'].includes(route.name)) { state.date = null; state.meal = null; }
  const scroll = window.scrollY;
  const wait = keepScroll ? null : setTimeout(() => mine === token && view.replaceChildren(spinner()), 150);
  try {
    const el = await ROUTES[route.name](route);
    clearTimeout(wait);
    if (mine !== token) return;
    view.replaceChildren(el);
    if (keepScroll) { el.style.animation = 'none'; window.scrollTo(0, scroll); } else window.scrollTo(0, 0);
  } catch (err) {
    clearTimeout(wait);
    if (mine !== token || err.status === 401) return;
    view.replaceChildren(h('div', { class: 'stack' }, h('div', { class: 'card stack' }, h('p', null, err.message), h('button', { class: 'btn', onclick: () => render() }, 'Try again'))));
  }
}

// Re-draw after a change. Screens with unsaved work (add, scan, photo, meal editor) are left in place.
export function refresh() {
  if (!['add', 'scan', 'photo', 'meal', 'onboarding', 'workout', 'join', 'login'].includes(parseHash().name)) render({ keepScroll: true });
}

// Live updates from the rest of the league.
let events = null;
let missed = false;
const busy = () => document.getElementById('sheets').children.length || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName);
function listen() {
  if (events || !window.EventSource) return;
  events = new EventSource('/api/events');
  events.onmessage = () => {
    if (!LIVE.includes(parseHash().name)) return;
    if (busy() || document.hidden) missed = true;
    else render({ keepScroll: true });
  };
  events.onerror = () => { if (events.readyState === 2) events = null; };
}

async function checkReminders() {
  if (!state.me?.profile.onboarded || document.hidden) return;
  try {
    const { reminders } = await api('/api/reminders/due');
    for (const r of reminders) {
      toast(`${r.title} — ${r.body}`, { action: 'Open', onAction: () => { location.hash = r.url; } });
      if (window.Notification?.permission === 'granted') {
        const reg = await navigator.serviceWorker?.getRegistration();
        reg?.showNotification(r.title, { body: r.body, data: { url: r.url }, icon: '/icons/icon-192.png' });
      }
    }
  } catch { /* offline: try again next minute */ }
}

async function start() {
  view.replaceChildren(spinner());
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  try {
    state.me = await api('/api/me');
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (state.me.member && state.me.profile.onboarded && state.me.profile.timezone !== zone) state.me = await api('/api/profile', { method: 'PUT', body: { timezone: zone } });
  } catch (err) {
    if (err.status !== 401) {
      view.replaceChildren(h('div', { class: 'card stack' }, h('p', null, err.message), h('button', { class: 'btn', onclick: () => location.reload() }, 'Try again')));
      return;
    }
  }
  applyTheme();
  window.addEventListener('hashchange', () => { closeSheets(); leaveScanner(); render(); });
  window.addEventListener('pagehide', leaveScanner);
  // Coming back to the app from the home screen shows today's numbers, not yesterday's.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    if (!busy() && [...LIVE, 'water', 'weight', 'stats'].includes(parseHash().name)) { missed = false; render({ keepScroll: true }); }
    checkReminders();
  });
  setInterval(checkReminders, 60000);
  setInterval(() => { if (missed && !busy() && !document.hidden && LIVE.includes(parseHash().name)) { missed = false; render({ keepScroll: true }); } }, 4000);
  window.addEventListener('offline', () => toast("You're offline. Nothing can be saved until you reconnect.", { error: true }));
  window.addEventListener('online', () => { toast('Back online'); refresh(); });
  if (!location.hash) history.replaceState(null, '', '#/home');
  render();
  checkReminders();
}

start();
