// League screens: scoreboard, matchups, standings, member profiles, rewards and the commissioner desk.
import { h, api, state, sheet, closeSheets, toast, act, submitForm, field, numberInput, select, segmented, icon, empty, header, backLink, bar, lineChart, fmt, shortDate, today, confirmSheet } from './core.js';
import { refresh } from './app.js';
import { preferenceLists, credits } from './account.js';
import { progressCards } from './progress.js';

const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const pts = (n) => fmt(n ?? 0, 1);
const post = (url, body = {}, method = 'POST') => api(url, { method, body });
const ago = (ts) => {
  const m = Math.max(0, Math.round((Date.now() - ts) / 60000));
  return m < 1 ? 'now' : m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`;
};

export function avatar(u, size = '') {
  return h('span', { class: `avatar ${size} frame-${u.cosmetics?.frame || 'none'}`, 'aria-hidden': 'true' },
    u.avatar ? h('img', { src: u.avatar, alt: '' }) : (u.username || '?').slice(0, 1).toUpperCase());
}
export const uname = (u) => h('span', { class: `uname name-${u.cosmetics?.name || 'plain'}` }, u.username);
const TITLES = { rookie: 'Rookie', grinder: 'Grinder', ironclad: 'Ironclad', champion: 'Champion', legend: 'Legend' };
const title = (u) => TITLES[u.cosmetics?.title || 'rookie'];
const record = (r) => (r ? `${r.w}-${r.l}${r.t ? `-${r.t}` : ''}` : '0-0');

const countdown = (end) => {
  const days = Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${state.leagueToday}T00:00:00Z`)) / 86400000);
  return days > 1 ? `${days + 1} days left` : days === 1 ? '2 days left' : days === 0 ? 'Last day' : 'Closing';
};

// The signature element: two sides, two big numbers and a tug-of-war line between them.
export function scoreboard(m, { link = true } = {}) {
  const side = (u, right) => h('div', { class: `side${right ? ' right' : ''}` },
    u ? avatar(u, 'lg') : h('span', { class: 'avatar lg' }, '–'),
    h('b', { class: 'side-name' }, u ? uname(u) : 'Bye week'),
    h('span', { class: `score${m.final && u && m.winner === u.id ? ' won' : ''}` }, u ? pts(u.total) : ''));
  const a = m.a?.total || 0;
  const b = m.b?.total || 0;
  const share = m.b ? (a + b ? (a / (a + b)) * 100 : 50) : 100;
  const status = m.final ? (m.winner ? `Final. ${m.winner === m.a.id ? m.a.username : m.b?.username} won` : 'Final. Tie')
    : !m.b ? 'You still earn points and XP' : a === b ? `Tied. ${countdown(m.end)}` : `${a > b ? m.a.username : m.b.username} leads by ${pts(Math.abs(a - b))}. ${countdown(m.end)}`;
  const body = [
    h('div', { class: 'row between board-top' }, h('span', null, m.label), h('span', null, `${shortDate(m.start)} to ${shortDate(m.end)}`)),
    h('div', { class: 'sides' }, side(m.a), side(m.b, true)),
    h('div', { class: 'tug', role: 'img', 'aria-label': status }, h('i', { style: `width:${share}%` })),
    h('p', { class: 'board-status' }, status)];
  return link ? h('a', { class: 'board', href: `#/matchup/${m.id}`, 'data-board': true }, body) : h('div', { class: 'board', 'data-board': true }, body);
}

function commentSheet(item) {
  const input = h('input', { required: true, maxlength: 280, placeholder: 'Talk your talk', 'aria-label': 'Comment' });
  sheet('Comments', h('div', { class: 'stack' },
    item.comments.length ? h('div', { class: 'list' }, item.comments.map((c) => h('div', { class: 'item' }, h('div', { class: 'grow' }, h('span', { class: 'name' }, c.user), h('span', { class: 'sub full' }, c.body)), h('span', { class: 'muted small' }, ago(c.ts))))) : empty('No comments yet.'),
    h('form', { class: 'row', onsubmit: submitForm(async () => {
      await post(`/api/league/feed/${item.id}/comments`, { body: input.value });
      closeSheets();
      toast('Comment posted');
      refresh();
    }) }, h('div', { class: 'grow' }, input), h('button', { class: 'btn primary', type: 'submit' }, 'Post'))));
}

export function feedList(items) {
  if (!items.length) return empty('Nothing has happened yet. Log something and start it off.');
  return h('div', { class: 'list' }, items.map((f) => h('div', { class: 'feed' },
    h('a', { href: `#/member/${f.user.id}` }, avatar(f.user)),
    h('div', { class: 'grow stack tight' },
      h('p', null, h('b', null, uname(f.user)), f.type === 'post' ? '' : ` ${f.text}`, h('span', { class: 'muted small' }, ` ${ago(f.ts)}`)),
      f.type === 'post' && h('p', { class: 'talk' }, f.text),
      h('div', { class: 'row wrap reacts' },
        f.reactions.map((r) => h('button', { class: 'react', 'aria-pressed': String(r.mine), 'aria-label': `React ${r.emoji}`, onclick: (e) => act(e.currentTarget, async () => { await post(`/api/league/feed/${f.id}/react`, { emoji: r.emoji }); refresh(); }) }, r.emoji, r.n ? h('b', null, String(r.n)) : '')),
        h('button', { class: 'react', onclick: () => commentSheet(f) }, f.comments.length ? `${f.comments.length} replies` : 'Reply'))))));
}

export function trashTalk() {
  const input = h('input', { required: true, maxlength: 280, placeholder: 'Say something to the league', 'aria-label': 'Message to the league' });
  return h('form', { class: 'row', onsubmit: submitForm(async () => {
    await post('/api/league/posts', { body: input.value });
    input.value = '';
    input.blur();
    refresh();
  }) }, h('div', { class: 'grow' }, input), h('button', { class: 'btn primary', type: 'submit' }, 'Post'));
}

export async function rulesSheet() {
  const { lines } = await api('/api/league/rules');
  sheet('How points work', h('div', { class: 'list' }, lines.map(([name, text]) => h('div', { class: 'item' }, h('div', { class: 'grow' }, h('span', { class: 'name' }, name), h('span', { class: 'sub full' }, text))))));
}

function disputeSheet(week) {
  const body = h('textarea', { required: true, maxlength: 400, rows: 3, 'aria-label': 'What looks wrong' });
  sheet('Report a scoring problem', h('form', { class: 'stack', onsubmit: submitForm(async () => {
    await post('/api/league/disputes', { week, body: body.value });
    closeSheets();
    toast('Sent to the commissioner');
  }) }, field('What looks wrong?', body), h('button', { class: 'btn primary block', type: 'submit' }, 'Send')));
}

// ---------- league tab ----------
const TABS = [['matchups', 'Matchups'], ['standings', 'Table'], ['power', 'Power'], ['season', 'Season'], ['talk', 'Talk']];

function table(rows) {
  return h('div', { class: 'list' }, rows.map((r, i) => h('a', { class: `item${r.id === state.me.member.id ? ' mine' : ''}`, href: `#/member/${r.id}` },
    h('span', { class: 'rank' }, String(i + 1)), avatar(r),
    h('div', { class: 'grow' }, h('span', { class: 'name' }, uname(r)), h('span', { class: 'sub' }, `${pts(r.pf)} points, ${pts(r.live)} this week`)),
    h('span', { class: 'num record' }, record(r)))));
}

export async function leagueView({ query }) {
  const [data, { feed }] = await Promise.all([api('/api/league'), api('/api/league/feed')]);
  state.leagueToday = data.today;
  const tab = query.get('tab') || 'matchups';
  let body;
  if (tab === 'matchups') body = data.matchups.length ? data.matchups.map((m) => scoreboard(m)) : empty('Matchups appear once the week starts.');
  if (tab === 'standings') {
    body = [h('h2', null, 'Overall'), table(data.standings), [1, 2].map((d) => [h('h2', null, `Division ${d}`), table(data.standings.filter((r) => r.division === d))]),
      data.standings.length < 16 && h('p', { class: 'muted small center' }, `${16 - data.standings.length} open spot${data.standings.length === 15 ? '' : 's'}. An odd number of players means one bye each week.`)];
  }
  if (tab === 'power') {
    body = [h('p', { class: 'muted small' }, 'Form over the last four weeks, season average and win rate.'),
      h('div', { class: 'list' }, data.power.map((r, i) => h('a', { class: 'item', href: `#/member/${r.id}` }, h('span', { class: 'rank' }, String(i + 1)), h('span', { class: 'grow name' }, r.username), h('span', { class: 'num record' }, String(r.rating))))),
      h('h2', null, 'Your rivalries'),
      data.rivals.length ? h('div', { class: 'list' }, data.rivals.map((r) => h('a', { class: 'item', href: `#/member/${r.id}` }, h('span', { class: 'grow name' }, r.username), h('span', { class: 'num record' }, record(r))))) : empty('Head-to-head records start after your first matchup.')];
  }
  if (tab === 'season') {
    body = [
      h('h2', null, 'Champions'),
      data.champions.length ? h('div', { class: 'list' }, data.champions.map((c) => h('div', { class: 'item' }, h('span', { class: 'grow name' }, c.name), h('span', { class: 'value' }, `${c.season} ${c.kind === 'league' ? 'champion' : `division ${c.kind.slice(-1)}`}`)))) : empty('The first champion is crowned in December.'),
      data.awards.length > 0 && [h('h2', null, 'Weekly awards'), h('div', { class: 'list' }, data.awards.map((a) => h('div', { class: 'item' }, h('div', { class: 'grow' }, h('span', { class: 'name' }, a.award), h('span', { class: 'sub' }, `${a.username}, ${a.detail}`)), h('span', { class: 'value' }, `Wk ${a.week}`))))],
      data.history.length > 0 && [h('h2', null, 'Results'), h('div', { class: 'list' }, data.history.map((m) => h('a', { class: 'item', href: `#/matchup/${m.id}` }, h('div', { class: 'grow' }, h('span', { class: 'name' }, `${m.a} ${pts(m.a_pts)}, ${m.b} ${pts(m.b_pts)}`), h('span', { class: 'sub' }, `Week ${m.week}. ${m.winner ? `${m.winner} won` : 'Tie'}`)))))],
      h('h2', null, 'Schedule'),
      h('div', { class: 'list' }, data.schedule.filter((w) => w.week >= data.week).map((w) => h('button', { class: 'item', onclick: () => sheet(`${w.label}`, w.pairs.length ? h('div', { class: 'list' }, w.pairs.map(([a, b]) => h('div', { class: 'item' }, h('span', { class: 'grow name' }, `${a} vs ${b}`)))) : empty('Decided by the standings at the end of the regular season.')) },
        h('div', { class: 'grow' }, h('span', { class: 'name' }, w.label), h('span', { class: 'sub' }, `${shortDate(w.start)} to ${shortDate(w.end)}`)), icon('right'))))];
  }
  if (tab === 'talk') body = [trashTalk(), feedList(feed)];
  return h('div', { class: 'stack' },
    header('League', h('button', { class: 'btn sm', onclick: (e) => act(e.currentTarget, rulesSheet) }, 'Scoring')),
    h('nav', { class: 'tabs' }, TABS.map(([k, label]) => h('a', { href: `#/league?tab=${k}`, 'aria-current': tab === k ? 'page' : null }, label))),
    body);
}

// ---------- one matchup ----------
export async function matchupView({ param }) {
  const m = await api(`/api/league/matchups/${param}`);
  state.leagueToday ||= today();
  const rows = m.a.days.map((d, i) => {
    const o = m.b?.days[i];
    const top = Math.max(1, d.points, o?.points || 0);
    return h('div', { class: 'duel' },
      h('b', { class: d.points > (o?.points || 0) ? 'lead' : '' }, pts(d.points)),
      h('div', { class: 'duel-bar left' }, h('i', { style: `width:${(d.points / top) * 100}%` })),
      h('span', null, new Date(`${d.date}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short' })),
      h('div', { class: 'duel-bar' }, h('i', { style: `width:${((o?.points || 0) / top) * 100}%` })),
      h('b', { class: (o?.points || 0) > d.points ? 'lead' : '' }, o ? pts(o.points) : ''));
  });
  const compare = (label, get) => h('div', { class: 'compare' }, h('b', null, get(m.a)), h('span', null, label), h('b', null, m.b ? get(m.b) : ''));
  const sum = (u, k) => (u.days.some((d) => d[k] !== undefined) ? fmt(u.days.reduce((s, d) => s + (d[k] || 0), 0)) : 'Private');
  const logged = (u) => u.days.filter((d) => d.logged).length;
  return h('div', { class: 'stack' },
    backLink('#/league', 'League'),
    scoreboard(m, { link: false }),
    h('section', { class: 'card stack' },
      compare('Nutrition points', (u) => pts(u.nutrition)), compare('Workout points', (u) => pts(u.workout)),
      compare('Days logged', (u) => String(logged(u))), compare('Training days', (u) => String(u.trained)),
      compare('Calories', (u) => sum(u, 'kcal')), compare('Protein (g)', (u) => sum(u, 'protein')), compare('Carbs (g)', (u) => sum(u, 'carbs')), compare('Fat (g)', (u) => sum(u, 'fat')),
      compare('Sets', (u) => sum(u, 'sets')), compare('Volume (kg)', (u) => sum(u, 'volume'))),
    h('h2', null, 'Day by day'),
    h('section', { class: 'card stack tight' }, rows),
    h('button', { class: 'btn plain', onclick: () => disputeSheet(m.week) }, 'Report a scoring problem'));
}

// ---------- profiles ----------
async function pickPicture(file) {
  const img = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const side = Math.min(img.width, img.height);
  canvas.getContext('2d').drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 128, 128);
  await post('/api/me/member', { avatar: canvas.toDataURL('image/jpeg', 0.8) }, 'PUT');
  state.me = await api('/api/me');
  refresh();
}

function badgeChip(b) {
  return h('button', { class: `medal ${b.rarity}${b.earned ? '' : ' locked'}`, onclick: () => badgeSheet(b) },
    h('span', { class: 'medal-mark' }, icon(b.stat === 'streak' ? 'bolt' : /workouts|sets|prs/.test(b.stat) ? 'dumbbell' : /wins|titles|divisionTitles|comebacks|bestWeek/.test(b.stat) ? 'trophy' : 'star')),
    h('span', { class: 'medal-name' }, b.name));
}
function badgeSheet(b) {
  sheet(b.name, h('div', { class: 'stack center' },
    h('div', { class: `medal big-medal ${b.rarity}${b.earned ? ' pop' : ' locked'}` }, h('span', { class: 'medal-mark' }, icon('trophy'))),
    h('p', null, b.desc),
    h('p', { class: 'muted small' }, `${b.rarity[0].toUpperCase()}${b.rarity.slice(1)}. ${b.earned ? `Earned ${new Date(b.earned).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}` : `${fmt(b.progress ?? 0)} of ${fmt(b.target)}`}`),
    b.progress !== undefined && !b.earned && bar(b.progress, b.target),
    b.earned && b.progress !== undefined && h('button', { class: 'btn primary block', onclick: (e) => act(e.currentTarget, async () => { await post('/api/league/share', { badge: b.id }); closeSheets(); toast('Shared with the league'); }) }, 'Share with the league')));
}

const xpBar = (level) => h('div', { class: 'stack tight' }, h('div', { class: 'row between' }, h('b', { class: 'level' }, `Level ${level.level}`), h('span', { class: 'muted small' }, `${fmt(level.into)} / ${fmt(level.need)} XP`)), bar(level.into, level.need));

const stat = (label, value) => h('div', { class: 'stat' }, h('b', null, value), h('span', null, label));
const statCard = (p) => h('section', { class: 'card grid4 center' }, stat('W-L', record(p.record)), stat('Points', pts(p.record?.pf)), stat('Streak', `${p.stats.currentStreak}d`), stat('PRs', p.stats.prs === null ? '–' : String(p.stats.prs)));

function hero(p, own) {
  const picker = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: () => picker.files[0] && act(null, () => pickPicture(picker.files[0])) });
  return h('section', { class: `hero bg-${p.cosmetics.background || 'plain'}${own ? ' own' : ''}` },
    own ? h('button', { class: 'plain-btn', 'aria-label': 'Change profile picture', onclick: () => picker.click() }, avatar(p, 'xl')) : avatar(p, 'xl'),
    picker,
    h('div', { class: 'stack tight hero-text' },
      h('h1', null, uname(p)),
      h('p', { class: 'muted small' }, `${title(p)}, division ${p.division}`),
      xpBar(p.xp)));
}

// What other members can see. Only totals are ever shared.
function privacyList(p) {
  const toggle = (key, label) => {
    const box = h('input', { type: 'checkbox', checked: p.privacy[key], onchange: () => act(null, () => post('/api/me/member', { privacy: { ...p.privacy, [key]: (p.privacy[key] = box.checked) } }, 'PUT')) });
    return h('label', { class: 'item' }, h('span', { class: 'grow name' }, label), box);
  };
  return [h('div', { class: 'list' }, toggle('nutrition', 'Calorie and macro totals'), toggle('workouts', 'Sets and volume')), h('p', { class: 'muted small' }, 'Your food diary and individual entries are never shown to anyone.')];
}

function memberPage(p, own) {
  const sum = (k) => (p.days.some((d) => d[k] !== undefined) ? fmt(p.days.reduce((s, d) => s + (d[k] || 0), 0)) : 'Private');
  return [
    hero(p, own),
    statCard(p),
    h('section', { class: 'card stack' }, h('h3', null, `${p.label} summary`),
      h('div', { class: 'grid4 center' }, stat('Calories', sum('kcal')), stat('Protein g', sum('protein')), stat('Sets', sum('sets')), stat('Points', pts(p.total))),
      h('p', { class: 'muted small' }, `${count(p.days.filter((d) => d.logged).length, 'day')} logged, ${count(p.trained, 'training day')}. ${p.stats.workouts === null ? '' : `${count(p.stats.workouts, 'workout')} all time.`}`)),
    own && h('a', { class: 'list item', href: '#/rewards' }, h('span', { class: 'grow name' }, 'Trophies and badges'), icon('right')),
    p.badges.length > 0 && [h('h2', null, 'Badges'), h('div', { class: 'medals' }, p.badges.slice(0, 12).map(badgeChip))],
    p.history.length > 0 && [h('h2', null, 'Matchup history'), h('div', { class: 'list' }, p.history.map((x) => h('div', { class: 'item' }, h('span', { class: `result ${x.result}` }, x.result), h('span', { class: 'grow name' }, x.opponent), h('span', { class: 'value' }, `${pts(x.mine)} to ${pts(x.theirs)}`))))],
    own && [h('h2', null, 'What friends can see'), privacyList(p)],
  ];
}

export async function memberView({ param }) {
  const p = await api(`/api/league/members/${param}`);
  const own = p.id === state.me.member.id;
  return h('div', { class: 'stack' }, own ? backLink('#/profile', 'Profile') : backLink('#/league?tab=standings', 'League'), memberPage(p, own));
}

// One screen with everything about you.
export async function profileView() {
  state.me = await api('/api/me');
  const me = state.me.member;
  const boss = me.role === 'commissioner';
  const [p, admin, progress] = await Promise.all([api(`/api/league/members/${me.id}`), boss ? api('/api/admin') : null, progressCards()]);
  const inside = (ic, label) => [h('span', { class: 'tile' }, icon(ic)), h('span', { class: 'grow name' }, label), icon('right')];
  const link = (href, ic, label) => h('a', { class: 'item', href }, inside(ic, label));
  const row = (ic, label, onclick) => h('button', { class: 'item', onclick }, inside(ic, label));
  const invite = () => {
    const text = `Join my fitness league: ${location.origin}  Code: ${admin.invite}`;
    if (navigator.share) navigator.share({ text }).catch(() => {});
    else act(null, async () => { await navigator.clipboard.writeText(text); toast('Invite copied'); });
  };
  return h('div', { class: 'stack' },
    hero(p, true),
    statCard(p),
    progress,
    h('h2', null, 'More'),
    h('div', { class: 'list' },
      link(`#/member/${p.id}`, 'stats', 'My week and history'),
      link('#/rewards', 'trophy', 'Trophies and badges'),
      link('#/stats', 'scale', 'Weight and trends'),
      link('#/workouts', 'dumbbell', 'Workouts'),
      link('#/meals', 'meals', 'Saved meals')),
    h('div', { class: 'list' },
      boss && row('plus', 'Invite friends', invite),
      boss && link('#/admin', 'shield', 'Commissioner'),
      row('lock', 'What friends can see', () => sheet('What friends can see', h('div', { class: 'stack' }, privacyList(p))))),
    preferenceLists(),
    credits());
}

// ---------- rewards ----------
export async function rewardsView() {
  const r = await api('/api/rewards');
  const names = { frame: 'Frame', name: 'Name colour', title: 'Title', background: 'Background' };
  const need = (c) => (c.need?.level ? `Level ${c.need.level}` : r.badges.find((b) => b.id === c.need?.badge)?.name);
  const earned = r.badges.filter((b) => b.earned);
  return h('div', { class: 'stack' },
    header('Rewards'),
    h('section', { class: 'card stack' }, xpBar(r.level), h('p', { class: 'muted small' }, `${fmt(r.level.xp)} lifetime XP. It never resets.`)),
    h('h2', null, 'Trophies'),
    r.trophies.length || r.awards.length ? h('div', { class: 'list' }, r.trophies.map((t) => h('div', { class: 'item' }, h('span', { class: 'tile' }, icon('trophy')), h('span', { class: 'grow name' }, `${t.season} ${t.kind === 'league' ? 'League champion' : 'Division champion'}`))), r.awards.slice(0, 8).map((a) => h('div', { class: 'item' }, h('span', { class: 'tile' }, icon('star')), h('span', { class: 'grow name' }, a.award), h('span', { class: 'value' }, `Week ${a.week}`)))) : empty('Win a week or an award and it lands here.'),
    h('h2', null, `Badges, ${earned.length} of ${r.badges.length}`),
    h('div', { class: 'medals' }, [...earned, ...r.badges.filter((b) => !b.earned)].map(badgeChip)),
    h('h2', null, 'Your look'),
    Object.entries(r.cosmetics).map(([slot, list]) => h('section', { class: 'stack tight' }, h('h3', null, names[slot]),
      h('div', { class: 'chips' }, list.map((c) => h('button', { class: 'chip', 'aria-pressed': String(c.on), disabled: !c.open, onclick: (e) => act(e.currentTarget, async () => { await post('/api/me/cosmetics', { slot, id: c.id }, 'PUT'); refresh(); }) }, c.open ? c.name : `${c.name} (${need(c)})`))))),
    h('p', { class: 'muted small center' }, 'Everything is earned. Nothing can be bought.'));
}

// ---------- commissioner ----------
export async function adminView() {
  const d = await api('/api/admin');
  const run = (button, url, body, method = 'POST', done = 'Saved') => act(button, async () => { await post(url, body, method); toast(done); refresh(); });
  const active = d.members.filter((m) => m.status === 'active');
  const people = () => select(active.map((m) => [String(m.id), m.username]), String(active[0]?.id));
  const memberSheet = (m) => sheet(m.username, h('div', { class: 'stack' },
    h('button', { class: 'btn', onclick: (e) => { closeSheets(); run(e.currentTarget, `/api/admin/members/${m.id}`, { division: m.division === 1 ? 2 : 1 }, 'PATCH'); } }, `Move to division ${m.division === 1 ? 2 : 1}`),
    m.role !== 'commissioner' && h('button', { class: 'btn del', onclick: async (e) => {
      const button = e.currentTarget;
      closeSheets();
      if (m.status === 'removed') run(button, `/api/admin/members/${m.id}`, { status: 'active' }, 'PATCH');
      else if (await confirmSheet(`Remove ${m.username}?`, 'They lose access to the league. Their history stays.', 'Remove')) run(null, `/api/admin/members/${m.id}`, { status: 'removed' }, 'PATCH');
    } }, m.status === 'removed' ? 'Let back in' : 'Remove from league')));

  const week = numberInput({ value: d.week, min: 0, step: 1, required: true });
  const who = people();
  const amount = numberInput({ required: true, min: -600, max: 600, step: 'any' });
  const reason = h('input', { required: true, maxlength: 200 });
  const swapWeek = numberInput({ value: d.week, min: 0, step: 1, required: true });
  const a = people();
  const b = people();
  const start = h('input', { type: 'date', value: d.season.start, required: true });
  const regular = numberInput({ value: d.season.regularWeeks, min: 4, max: 49, step: 1, required: true });
  const eventWeek = numberInput({ value: d.week + 1, min: 1, step: 1, required: true });
  const eventName = h('input', { maxlength: 40, placeholder: 'All-Star Week (blank clears it)' });
  const google = h('input', { value: d.googleClientId, placeholder: '…apps.googleusercontent.com', autocomplete: 'off', autocapitalize: 'off' });
  const form = (fn, ...kids) => h('form', { class: 'card stack', onsubmit: submitForm(fn) }, ...kids);
  const save = (label) => h('button', { class: 'btn primary', type: 'submit' }, label);

  return h('div', { class: 'stack' },
    backLink('#/profile', 'Profile'), header('Commissioner'),
    h('section', { class: 'card stack' }, h('h3', null, 'Invite code'), h('p', { class: 'invite', 'data-invite': true }, d.invite),
      h('div', { class: 'grid2' },
        h('button', { class: 'btn', onclick: () => act(null, async () => { await navigator.clipboard.writeText(`Join my fitness league: ${location.origin}  Code: ${d.invite}`); toast('Invite copied'); }) }, 'Copy invite'),
        h('button', { class: 'btn', onclick: (e) => run(e.currentTarget, '/api/admin/settings', { newInvite: true }, 'PUT', 'New code made') }, 'New code'))),
    h('h2', null, `Members, ${active.length} of 16`),
    h('div', { class: 'list' }, d.members.map((m) => h('button', { class: 'item', onclick: () => memberSheet(m) }, h('span', { class: 'grow name' }, m.username), h('span', { class: 'value' }, m.status === 'removed' ? 'Removed' : `Division ${m.division}`), icon('right')))),
    d.disputes.length > 0 && [h('h2', null, 'Disputes'), h('div', { class: 'list' }, d.disputes.map((x) => h('button', { class: 'item', onclick: () => {
      const answer = h('input', { required: true, maxlength: 300, value: x.answer || '' });
      sheet(`${x.username}, week ${x.week}`, h('form', { class: 'stack', onsubmit: submitForm(async () => { await post(`/api/admin/disputes/${x.id}`, { answer: answer.value }, 'PATCH'); closeSheets(); refresh(); }) }, h('p', null, x.body), field('Your answer', answer), h('button', { class: 'btn primary', type: 'submit' }, 'Resolve')));
    } }, h('div', { class: 'grow' }, h('span', { class: 'name' }, x.username), h('span', { class: 'sub' }, x.body)), h('span', { class: 'value' }, x.status))))],
    d.flags.length > 0 && [h('h2', null, 'Worth a look'), h('div', { class: 'list' }, d.flags.map((f) => h('div', { class: 'item' }, h('span', { class: 'sub full' }, f))))],
    h('h2', null, 'Correct a score'),
    form(async () => { await post('/api/admin/adjust', { week: week.value, user_id: who.value, points: amount.value, reason: reason.value }); toast('Score corrected'); refresh(); },
      h('div', { class: 'grid2' }, field('Week', week), field('Member', who)), h('div', { class: 'grid2' }, field('Points (+ or −)', amount), field('Reason', reason)), save('Apply correction')),
    h('h2', null, 'Change a matchup'),
    form(async () => { await post('/api/admin/swap', { week: swapWeek.value, a: a.value, b: b.value }); toast('Schedule changed'); refresh(); },
      field('Week', swapWeek), h('div', { class: 'grid2' }, field('This member', a), field('Now plays', b)), save('Change matchup')),
    h('h2', null, 'Season and events'),
    form(async () => { await post('/api/admin/settings', { start: start.value, regularWeeks: regular.value }, 'PUT'); toast('Season saved'); refresh(); },
      h('div', { class: 'grid2' }, field('Week 1 starts', start), field('Regular weeks', regular)), h('p', { class: 'muted small' }, 'Three playoff weeks follow. Locked once a week has closed.'), save('Save season')),
    form(async () => { await post('/api/admin/settings', { week: eventWeek.value, label: eventName.value }, 'PUT'); toast('Event saved'); refresh(); },
      h('div', { class: 'grid2' }, field('Week', eventWeek), field('Event name', eventName)), save('Save event')),
    form(async () => { await post('/api/admin/settings', { googleClientId: google.value }, 'PUT'); toast('Saved'); refresh(); },
      field('Google client ID', google), h('p', { class: 'muted small' }, `In Google Cloud, add ${location.origin} as a JavaScript origin and ${location.origin}/api/auth/google/redirect as a redirect URI.`), save('Turn on Google sign-in')),
    h('h2', null, 'Change history'),
    d.audit.length ? h('div', { class: 'list' }, d.audit.map((x) => h('div', { class: 'item' }, h('div', { class: 'grow' }, h('span', { class: 'name' }, x.action), h('span', { class: 'sub full' }, `${x.detail}. ${x.actor}, ${new Date(x.ts).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`))))) : empty('No changes yet.'),
    h('h2', null, 'Recent activity'),
    h('div', { class: 'list' }, d.activity.map((x) => h('div', { class: 'item' }, h('span', { class: 'sub full' }, `${x.user} ${x.text}`), h('span', { class: 'muted small' }, ago(x.ts))))));
}
