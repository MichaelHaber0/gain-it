// The private league: members, weekly matchups, standings, XP, badges, feed and commissioner tools.
import crypto from 'node:crypto';
import { tx } from './db.js';
import { HttpError, num, str, oneOf, isoDate, round } from './util.js';
import { addDays, dateIn, defaultSeason, firstMonday, weekOf, weekRange, lastWeek, pairings, isRivalryWeek } from './schedule.js';
import { RULES, BADGES, COSMETICS, RARITY_XP, nutritionDay, workoutDay, weekScore, levelFor, unlocked } from './scoring.js';

export const LEAGUE_SCHEMA = `
CREATE TABLE IF NOT EXISTS members(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, username TEXT NOT NULL UNIQUE COLLATE NOCASE, division INTEGER NOT NULL, role TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active', joined INTEGER NOT NULL, avatar TEXT, cosmetics TEXT NOT NULL DEFAULT '{}', privacy TEXT NOT NULL DEFAULT '{}');
CREATE TABLE IF NOT EXISTS google_ids(sub TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS goal_log(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, week_start TEXT NOT NULL, goals TEXT NOT NULL, PRIMARY KEY(user_id, week_start));
CREATE TABLE IF NOT EXISTS matchups(id INTEGER PRIMARY KEY, season INTEGER NOT NULL, week INTEGER NOT NULL, kind TEXT NOT NULL, a INTEGER NOT NULL, b INTEGER, a_nut REAL DEFAULT 0, a_work REAL DEFAULT 0, b_nut REAL DEFAULT 0, b_work REAL DEFAULT 0, a_pts REAL DEFAULT 0, b_pts REAL DEFAULT 0, winner INTEGER, final INTEGER NOT NULL DEFAULT 0, UNIQUE(season, week, a));
CREATE TABLE IF NOT EXISTS adjustments(id INTEGER PRIMARY KEY, season INTEGER NOT NULL, week INTEGER NOT NULL, user_id INTEGER NOT NULL, points REAL NOT NULL, reason TEXT NOT NULL, ts INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS xp(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, key TEXT NOT NULL, amount REAL NOT NULL, PRIMARY KEY(user_id, key));
CREATE TABLE IF NOT EXISTS badges(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, badge TEXT NOT NULL, earned_at INTEGER NOT NULL, PRIMARY KEY(user_id, badge));
CREATE TABLE IF NOT EXISTS awards(season INTEGER NOT NULL, week INTEGER NOT NULL, award TEXT NOT NULL, user_id INTEGER NOT NULL, detail TEXT NOT NULL, PRIMARY KEY(season, week, award));
CREATE TABLE IF NOT EXISTS champions(season INTEGER NOT NULL, kind TEXT NOT NULL, user_id INTEGER NOT NULL, name TEXT NOT NULL, PRIMARY KEY(season, kind));
CREATE TABLE IF NOT EXISTS feed(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, type TEXT NOT NULL, text TEXT NOT NULL, ref TEXT UNIQUE, ts INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS reactions(feed_id INTEGER NOT NULL REFERENCES feed(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, emoji TEXT NOT NULL, PRIMARY KEY(feed_id, user_id, emoji));
CREATE TABLE IF NOT EXISTS comments(id INTEGER PRIMARY KEY, feed_id INTEGER NOT NULL REFERENCES feed(id) ON DELETE CASCADE, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, body TEXT NOT NULL, ts INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY, actor TEXT NOT NULL, action TEXT NOT NULL, detail TEXT NOT NULL, ts INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS disputes(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, week INTEGER NOT NULL, body TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', answer TEXT, ts INTEGER NOT NULL);
`;
export const REACTIONS = ['🔥', '💪', '👏', '😂', '👀'];
const MAX_MEMBERS = 16;

export function createLeague(db, { readProfile }) {
  const meta = (key) => db.prepare('SELECT value FROM meta WHERE key=?').get(key)?.value;
  const setMeta = (key, value) => db.prepare('INSERT INTO meta VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, String(value));
  const newCode = () => [...crypto.randomBytes(8)].map((x) => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[x % 32]).join('');
  if (!meta('invite_code')) setMeta('invite_code', newCode());

  const zone = () => meta('tz') || 'America/New_York';
  const today = () => dateIn(zone());
  const season = () => {
    const year = Number(today().slice(0, 4));
    const saved = JSON.parse(meta(`season:${year}`) || 'null');
    return saved || defaultSeason(year);
  };
  const labels = () => JSON.parse(meta('labels') || '{}');
  const weekLabel = (s, w) => labels()[`${s.year}:${w}`] || (w === 0 ? 'Preseason' : w > lastWeek(s) ? 'Awards Ceremony' : w === lastWeek(s) ? 'Championship Week' : w > s.regularWeeks ? 'Playoffs' : isRivalryWeek(w) ? 'Rivalry Week' : `Week ${w}`);

  const members = (all = false) => db.prepare(`SELECT * FROM members ${all ? '' : "WHERE status='active'"} ORDER BY joined, user_id`).all();
  const member = (id) => db.prepare('SELECT * FROM members WHERE user_id=?').get(id);
  const nameOf = (id) => (id === null || id === undefined ? 'Bye' : member(id)?.username || 'Former member');
  const requireMember = (user) => {
    const m = member(user.id);
    if (!m || m.status !== 'active') throw new HttpError(403, 'You are not a member of this league.', 'NOT_MEMBER');
    return m;
  };
  const requireBoss = (user) => {
    if (requireMember(user).role !== 'commissioner') throw new HttpError(403, 'Only the commissioner can do that.');
  };
  const audit = (actor, action, detail) => db.prepare('INSERT INTO audit(actor,action,detail,ts) VALUES(?,?,?,?)').run(nameOf(actor), action, detail, Date.now());
  const post = (userId, type, text, ref = null) => db.prepare('INSERT OR IGNORE INTO feed(user_id,type,text,ref,ts) VALUES(?,?,?,?,?)').run(userId, type, text, ref, Date.now());

  function join(userId, username) {
    if (member(userId)) throw new HttpError(409, 'You have already joined.');
    const name = str(username, 'Username', 20);
    if (!/^[\p{L}\p{N}_. -]{3,20}$/u.test(name)) throw new HttpError(400, 'Use 3 to 20 letters, numbers, spaces, dots or underscores.');
    if (db.prepare('SELECT 1 FROM members WHERE username=?').get(name)) throw new HttpError(409, 'That username is taken.');
    const active = members();
    if (active.length >= MAX_MEMBERS) throw new HttpError(403, 'The league is full.');
    const count = (d) => active.filter((m) => m.division === d).length;
    const first = !db.prepare('SELECT 1 FROM members LIMIT 1').get();
    db.prepare('INSERT INTO members(user_id,username,division,role,joined) VALUES(?,?,?,?,?)').run(userId, name, count(1) <= count(2) ? 1 : 2, first ? 'commissioner' : 'member', Date.now());
    post(userId, 'join', 'joined the league', `join:${userId}`);
    sync(userId);
  }

  // ----- goals are fixed for the week so nobody can move their own target after the fact -----
  function goalsFor(userId, weekStart) {
    const row = db.prepare('SELECT goals FROM goal_log WHERE user_id=? AND week_start=?').get(userId, weekStart);
    if (row) return JSON.parse(row.goals);
    const p = readProfile(db, userId);
    if (!p.goals?.calories) return {};
    const goals = { ...p.goals, workout_days: p.workout_days || 4 };
    if (weekStart <= today()) db.prepare('INSERT OR IGNORE INTO goal_log VALUES(?,?,?)').run(userId, weekStart, JSON.stringify(goals));
    return goals;
  }

  // Only what was logged around the day itself scores: no backfilling, no filling a week in advance.
  const onTime = (date, createdAt) => {
    const made = dateIn(zone(), createdAt);
    return made >= addDays(date, -1) && made <= addDays(date, 1);
  };

  function daysBetween(userId, start, end, goals) {
    const now = today();
    const last = end < now ? end : now;
    const food = new Map();
    for (const r of db.prepare('SELECT date, grams, kcal, protein, carbs, fat, created_at FROM entries WHERE user_id=? AND date BETWEEN ? AND ?').all(userId, start, last)) {
      if (!onTime(r.date, r.created_at)) continue;
      const t = food.get(r.date) || { foods: 0, kcal: 0, protein: 0, carbs: 0, fat: 0 };
      t.foods += 1;
      for (const k of ['kcal', 'protein', 'carbs', 'fat']) t[k] += ((r[k] || 0) * r.grams) / 100;
      food.set(r.date, t);
    }
    const train = new Map();
    for (const r of db.prepare('SELECT date, minutes, sets, volume, created_at FROM workouts WHERE user_id=? AND date BETWEEN ? AND ?').all(userId, start, last)) {
      if (!onTime(r.date, r.created_at)) continue;
      const t = train.get(r.date) || { workouts: 0, sets: 0, minutes: 0, volume: 0 };
      t.workouts += 1;
      t.sets += r.sets;
      t.minutes += r.minutes;
      t.volume += r.volume;
      train.set(r.date, t);
    }
    const out = [];
    for (let date = start; date <= end; date = addDays(date, 1)) {
      const t = food.get(date) || { foods: 0, kcal: 0, protein: 0, carbs: 0, fat: 0 };
      const w = train.get(date) || { workouts: 0, sets: 0, minutes: 0, volume: 0 };
      const n = nutritionDay(t, t.foods, goals);
      out.push({ date, ...t, ...w, nutrition: n.points, workout: workoutDay(w), logged: n.logged, onTarget: n.onTarget, proteinHit: n.protein });
    }
    return out;
  }

  function scoreWeek(userId, s, week) {
    const { start, end } = weekRange(s, week);
    const goals = goalsFor(userId, start);
    const days = daysBetween(userId, start, end, goals);
    const prs = db.prepare('SELECT COUNT(*) n FROM prs WHERE user_id=? AND date BETWEEN ? AND ?').get(userId, start, end).n;
    const past = db.prepare('SELECT SUM(volume) v FROM workouts WHERE user_id=? AND date BETWEEN ? AND ? GROUP BY CAST((julianday(?) - julianday(date) - 1) / 7 AS INTEGER)').all(userId, addDays(start, -28), addDays(start, -1), start);
    const baseline = past.length ? past.reduce((a, r) => a + r.v, 0) / past.length : 0;
    const score = weekScore(days, { prs, volume: days.reduce((a, d) => a + d.volume, 0), baseline, trainingGoal: goals.workout_days });
    const adjust = db.prepare('SELECT COALESCE(SUM(points),0) p FROM adjustments WHERE season=? AND week=? AND user_id=?').get(s.year, week, userId).p;
    return { ...score, adjust, total: round(score.total + adjust), days, goals, prs };
  }

  // ----- schedule -----
  const rows = (s, week) => db.prepare('SELECT * FROM matchups WHERE season=? AND week=? ORDER BY id').all(s.year, week);
  const addMatch = (s, week, kind, a, b) => db.prepare('INSERT OR IGNORE INTO matchups(season,week,kind,a,b) VALUES(?,?,?,?,?)').run(s.year, week, kind, a, b);
  const kindOf = (s, week) => (week === 0 ? 'preseason' : week > s.regularWeeks ? 'consolation' : 'regular');

  function seeds(s) {
    const table = standings(s);
    const byDiv = [1, 2].map((d) => table.filter((t) => t.division === d));
    if (byDiv.every((d) => d.length >= 4)) {
      const [A, B] = byDiv;
      return [[A[0], B[3]], [B[1], A[2]], [B[0], A[3]], [A[1], B[2]]].map((p) => p.map((t) => t.id));
    }
    const size = table.length >= 8 ? 8 : table.length >= 4 ? 4 : 2;
    const ids = table.slice(0, size).map((t) => t.id);
    if (size === 8) return [[0, 7], [3, 4], [1, 6], [2, 5]].map(([x, y]) => [ids[x], ids[y]]);
    if (size === 4) return [[ids[0], ids[3]], [ids[1], ids[2]]];
    return ids.length === 2 ? [ids] : [];
  }

  function playoffPairs(s, week) {
    const first = seeds(s);
    const round1 = s.regularWeeks + 1 + (3 - Math.max(1, Math.log2(first.length * 2 || 2)));
    if (week < round1 || !first.length) return [];
    if (week === round1) return first;
    const winners = rows(s, week - 1).filter((m) => m.kind === 'playoff' || m.kind === 'final').map((m) => m.winner);
    const out = [];
    for (let i = 0; i + 1 < winners.length; i += 2) out.push([winners[i], winners[i + 1]]);
    return out;
  }

  function ensureWeek(s, week) {
    if (week > lastWeek(s)) return [];
    const active = members().map((m) => ({ id: m.user_id, division: m.division }));
    const have = rows(s, week);
    if (!have.length) {
      let pool = active;
      if (week > s.regularWeeks) {
        const bracket = playoffPairs(s, week);
        for (const [a, b] of bracket) addMatch(s, week, week === lastWeek(s) ? 'final' : 'playoff', a, b);
        pool = active.filter((m) => !bracket.flat().includes(m.id));
      }
      for (const [a, b] of pairings(pool, week)) addMatch(s, week, kindOf(s, week), a, b);
    } else {
      // Someone who joins mid-week takes the open spot, or gets a bye.
      for (const m of active) {
        if (have.some((x) => x.a === m.id || x.b === m.id)) continue;
        const open = rows(s, week).find((x) => x.b === null && !x.final);
        if (open) db.prepare('UPDATE matchups SET b=? WHERE id=?').run(m.id, open.id);
        else addMatch(s, week, kindOf(s, week), m.id, null);
      }
    }
    return rows(s, week);
  }

  function projected(s, week) {
    const saved = rows(s, week);
    if (saved.length) return saved.map((m) => [m.a, m.b]);
    return week > s.regularWeeks ? [] : pairings(members().map((m) => ({ id: m.user_id, division: m.division })), week);
  }

  function standings(s) {
    const table = new Map(members().map((m) => [m.user_id, { id: m.user_id, division: m.division, w: 0, l: 0, t: 0, pf: 0, pa: 0, weeks: [] }]));
    for (const m of db.prepare('SELECT * FROM matchups WHERE season=? AND final=1 AND week BETWEEN 1 AND ? ORDER BY week').all(s.year, s.regularWeeks)) {
      for (const [me, mine, them] of [[m.a, m.a_pts, m.b_pts], [m.b, m.b_pts, m.a_pts]]) {
        const row = table.get(me);
        if (!row) continue;
        row.pf = round(row.pf + mine);
        row.weeks.push(mine);
        if (m.b === null) continue;
        row.pa = round(row.pa + them);
        row[m.winner === me ? 'w' : m.winner === null ? 't' : 'l'] += 1;
      }
    }
    const pct = (r) => (r.w + r.l + r.t ? (r.w + r.t / 2) / (r.w + r.l + r.t) : 0);
    return [...table.values()].map((r) => ({ ...r, pct: pct(r) })).sort((a, b) => b.pct - a.pct || b.w - a.w || b.pf - a.pf);
  }

  // ----- XP, badges and the feed -----
  const setXp = (userId, key, amount) => (amount > 0
    ? db.prepare('INSERT INTO xp VALUES(?,?,?) ON CONFLICT(user_id,key) DO UPDATE SET amount=excluded.amount').run(userId, key, amount)
    : db.prepare('DELETE FROM xp WHERE user_id=? AND key=?').run(userId, key));
  const xpOf = (userId) => Math.round(db.prepare('SELECT COALESCE(SUM(amount),0) x FROM xp WHERE user_id=?').get(userId).x);

  function statsOf(userId) {
    const count = (sql) => db.prepare(sql).get(userId).n || 0;
    const days = db.prepare("SELECT key, amount FROM xp WHERE user_id=? AND key LIKE 'n:%' ORDER BY key").all(userId).map((r) => r.key.slice(2));
    let streak = 0;
    let run = 0;
    let prev = null;
    for (const d of days) {
      // A skipped Saturday keeps the streak alive.
      const gapOk = prev && (addDays(prev, 1) === d || (addDays(prev, 2) === d && new Date(`${addDays(prev, 1)}T00:00:00Z`).getUTCDay() === 6));
      run = gapOk ? run + 1 : 1;
      streak = Math.max(streak, run);
      prev = d;
    }
    const weeks = new Map();
    for (const d of days) {
      const monday = addDays(d, -((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7));
      weeks.set(monday, (weeks.get(monday) || 0) + 1);
    }
    const marks = (p) => count(`SELECT COUNT(*) n FROM xp WHERE user_id=? AND key LIKE '${p}:%'`);
    return {
      foods: count('SELECT COUNT(*) n FROM entries WHERE user_id=?'), workouts: count('SELECT COUNT(*) n FROM workouts WHERE user_id=?'),
      sets: count('SELECT SUM(sets) n FROM workouts WHERE user_id=?'), prs: count('SELECT COUNT(*) n FROM prs WHERE user_id=?'),
      streak, currentStreak: prev && prev >= addDays(today(), -2) ? run : 0, perfectWeeks: [...weeks.values()].filter((n) => n >= 6).length,
      onTarget: marks('t'), protein: marks('p'), wins: marks('win'), comebacks: marks('comeback'),
      bestWeek: count('SELECT MAX(pts) n FROM (SELECT CASE WHEN a=?1 THEN a_pts ELSE b_pts END pts FROM matchups WHERE final=1 AND (a=?1 OR b=?1))'),
      divisionTitles: count("SELECT COUNT(*) n FROM champions WHERE user_id=? AND kind LIKE 'division%'"), titles: count("SELECT COUNT(*) n FROM champions WHERE user_id=? AND kind='league'"),
      level: levelFor(xpOf(userId)).level,
    };
  }

  function awardBadges(userId) {
    const have = new Set(db.prepare('SELECT badge FROM badges WHERE user_id=?').all(userId).map((r) => r.badge));
    const stats = statsOf(userId);
    for (const badge of BADGES) {
      if (have.has(badge.id) || stats[badge.stat] < badge.target) continue;
      db.prepare('INSERT OR IGNORE INTO badges VALUES(?,?,?)').run(userId, badge.id, Date.now());
      setXp(userId, `badge:${badge.id}`, RARITY_XP[badge.rarity]);
      post(userId, 'badge', `earned the ${badge.name} badge`, `badge:${userId}:${badge.id}`);
    }
  }

  // Recalculate the days still open for scoring. Safe to run any number of times.
  function sync(userId) {
    if (!member(userId)) return;
    const now = today();
    const s = season();
    const before = levelFor(xpOf(userId)).level;
    const from = addDays(now, -8);
    const start = from < `${s.year}-01-01` ? `${s.year}-01-01` : from;
    const open = [];
    for (let w = weekOf(s, start); w <= weekOf(s, now); w += 1) {
      const range = weekRange(s, w);
      open.push(...daysBetween(userId, range.start < start ? start : range.start, range.end, goalsFor(userId, range.start)).filter((d) => d.date <= now));
    }
    for (const day of open) {
      setXp(userId, `n:${day.date}`, Math.round(day.nutrition));
      setXp(userId, `w:${day.date}`, day.workout);
      setXp(userId, `t:${day.date}`, day.onTarget ? 5 : 0);
      setXp(userId, `p:${day.date}`, day.proteinHit ? 5 : 0);
      if (day.date === now && day.workout) post(userId, 'workout', `completed a workout${day.sets ? `: ${day.sets} sets` : ''}${day.minutes ? `, ${Math.round(day.minutes)} min` : ''}`, `workout:${userId}:${now}`);
    }
    for (const r of db.prepare('SELECT exercise, workout_id FROM prs WHERE user_id=? AND date>=?').all(userId, start)) {
      setXp(userId, `pr:${r.workout_id}:${r.exercise}`, 20);
      post(userId, 'pr', `set a new record on ${r.exercise}`, `pr:${userId}:${r.workout_id}:${r.exercise}`);
    }
    awardBadges(userId);
    const level = levelFor(xpOf(userId)).level;
    if (level > before) post(userId, 'level', `reached level ${level}`, `level:${userId}:${level}`);
  }

  // ----- closing a week -----
  function finalize(s, week) {
    const list = ensureWeek(s, week).filter((m) => !m.final);
    if (!list.length) return;
    const table = standings(s);
    const pct = (id) => table.find((t) => t.id === id)?.pct ?? 0;
    const leader = table.find((t) => t.w)?.id;
    const results = [];
    tx(db, () => {
      for (const m of list) {
        const a = scoreWeek(m.a, s, week);
        const b = m.b === null ? null : scoreWeek(m.b, s, week);
        let winner = !b ? (['playoff', 'final'].includes(m.kind) ? m.a : null) : a.total > b.total ? m.a : b.total > a.total ? m.b : null;
        if (winner === null && ['playoff', 'final'].includes(m.kind)) winner = m.a; // the higher seed advances a tie
        db.prepare('UPDATE matchups SET a_nut=?,a_work=?,b_nut=?,b_work=?,a_pts=?,b_pts=?,winner=?,final=1 WHERE id=?')
          .run(a.nutrition, a.workout, b?.nutrition || 0, b?.workout || 0, a.total, b?.total || 0, winner, m.id);
        for (const [id, score, other] of [[m.a, a, b], [m.b, b, a]]) {
          if (!score) continue;
          results.push({ id, score, won: !!other && winner === id, other });
          if (other && winner === id && week > 0) {
            const early = (x) => x.days.slice(0, 4).reduce((n, d) => n + d.nutrition + d.workout, 0);
            setXp(id, `win:${s.year}:${week}`, 100);
            if (early(score) < early(other)) setXp(id, `comeback:${s.year}:${week}`, 40);
            post(id, 'matchup', `beat ${nameOf(other === b ? m.b : m.a)} ${score.total} to ${other.total}`, `win:${s.year}:${week}:${id}`);
          }
        }
      }
      if (week > 0) weeklyAwards(s, week, results, pct);
      if (week === s.regularWeeks) {
        for (const division of [1, 2]) {
          const top = standings(s).find((t) => t.division === division);
          if (top) db.prepare('INSERT OR IGNORE INTO champions VALUES(?,?,?,?)').run(s.year, `division${division}`, top.id, nameOf(top.id));
        }
      }
      const final = rows(s, week).find((m) => m.kind === 'final');
      if (final?.winner) {
        db.prepare('INSERT OR IGNORE INTO champions VALUES(?,?,?,?)').run(s.year, 'league', final.winner, nameOf(final.winner));
        post(final.winner, 'award', `is the ${s.year} league champion`, `champion:${s.year}`);
      }
      const now = standings(s).find((t) => t.w)?.id;
      if (now && now !== leader) post(now, 'rank', 'moved into first place', `first:${s.year}:${week}`);
      for (const r of results) awardBadges(r.id);
    });
  }

  function weeklyAwards(s, week, results, pct) {
    const give = (award, list, value, detail) => {
      const top = list.map((r) => [r, value(r)]).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1])[0];
      if (!top) return;
      db.prepare('INSERT OR IGNORE INTO awards VALUES(?,?,?,?,?)').run(s.year, week, award, top[0].id, detail(top[0], top[1]));
      setXp(top[0].id, `award:${s.year}:${week}:${award}`, 50);
      post(top[0].id, 'award', `won ${award}`, `award:${s.year}:${week}:${award}`);
    };
    const prior = (id) => {
      const m = db.prepare('SELECT * FROM matchups WHERE season=? AND week=? AND (a=? OR b=?)').get(s.year, week - 1, id, id);
      return m ? (m.a === id ? m.a_pts : m.b_pts) : null;
    };
    const won = results.filter((r) => r.won);
    give('Highest Scorer', results, (r) => r.score.total, (r) => `${r.score.total} points`);
    give('Biggest Upset', won, (r) => pct(results.find((x) => x.score === r.other).id) - pct(r.id), () => 'beat a better record');
    give('Most Consistent', results, (r) => r.score.days.filter((d) => d.logged).length * 1000 + r.score.nutrition, (r) => `${r.score.days.filter((d) => d.logged).length} days logged`);
    give('Most Improved', results.filter((r) => prior(r.id) !== null), (r) => r.score.total - prior(r.id), (r, v) => `+${round(v)} on last week`);
    give('Comeback of the Week', won.filter((r) => db.prepare('SELECT 1 FROM xp WHERE user_id=? AND key=?').get(r.id, `comeback:${s.year}:${week}`)), (r) => r.score.total, () => 'trailed on Thursday, won');
    give('Workout Machine', results, (r) => r.score.workout, (r) => `${r.score.workout} workout points`);
    give('Nutrition Consistency', results, (r) => r.score.nutrition, (r) => `${r.score.nutrition} nutrition points`);
  }

  // Closes finished weeks and opens the current one. Runs on league requests and hourly.
  // A week closes on Tuesday, after late entries for Sunday are no longer accepted.
  function tick() {
    if (!members().length) return;
    const s = season();
    const now = today();
    const close = (year, w) => {
      for (const m of members()) sync(m.user_id);
      finalize(year, w);
    };
    for (const row of db.prepare('SELECT DISTINCT season, week FROM matchups WHERE final=0 AND season<? ORDER BY season, week').all(s.year)) close(JSON.parse(meta(`season:${row.season}`) || 'null') || defaultSeason(row.season), row.week);
    const current = Math.min(weekOf(s, now), lastWeek(s));
    if (meta(`since:${s.year}`) === undefined) setMeta(`since:${s.year}`, current);
    // Every week since the league opened exists, even if nobody opened the app that week.
    for (let w = Number(meta(`since:${s.year}`)); w <= current; w += 1) {
      const have = rows(s, w);
      if (have.length && have.every((m) => m.final)) continue;
      ensureWeek(s, w);
      if (now >= addDays(weekRange(s, w).end, 2)) close(s, w);
    }
    for (const m of members()) goalsFor(m.user_id, weekRange(s, current).start);
  }

  // Takes someone out of weeks that have not closed (removed or deleted account).
  function drop(userId) {
    db.prepare('DELETE FROM matchups WHERE final=0 AND a=? AND b IS NULL').run(userId);
    db.prepare('UPDATE matchups SET a=b, b=NULL WHERE final=0 AND a=?').run(userId);
    db.prepare('UPDATE matchups SET b=NULL WHERE final=0 AND b=?').run(userId);
  }

  // ----- what members see -----
  const card = (id) => {
    const m = member(id);
    if (!m) return { id, username: 'Former member', level: 1, cosmetics: {} };
    return { id, username: m.username, avatar: m.avatar, division: m.division, level: levelFor(xpOf(id)).level, cosmetics: JSON.parse(m.cosmetics), role: m.role };
  };
  const share = (id) => ({ nutrition: true, workouts: true, ...JSON.parse(member(id)?.privacy || '{}') });

  // Totals and progress only. Food names and diary entries never leave their owner.
  function side(id, s, week, viewer, stored) {
    const live = scoreWeek(id, s, week);
    const open = share(id);
    const mine = id === viewer;
    return {
      ...card(id),
      nutrition: stored ? stored.nut : live.nutrition, workout: stored ? stored.work : live.workout, total: stored ? stored.pts : live.total,
      bonus: live.bonus, adjust: live.adjust, trained: live.trained,
      days: live.days.map((d) => ({
        date: d.date, points: round(d.nutrition + d.workout), nutritionPoints: d.nutrition, workoutPoints: d.workout, logged: d.logged,
        ...(mine || open.nutrition ? { kcal: Math.round(d.kcal), protein: Math.round(d.protein), carbs: Math.round(d.carbs), fat: Math.round(d.fat) } : {}),
        ...(mine || open.workouts ? { sets: d.sets, volume: d.volume, minutes: d.minutes } : {}),
      })),
      goals: mine || open.nutrition ? live.goals : null,
    };
  }

  function matchupOut(m, s, viewer, detail) {
    const stored = (x) => (m.final ? { nut: m[`${x}_nut`], work: m[`${x}_work`], pts: m[`${x}_pts`] } : null);
    const build = (id, x) => {
      if (id === null) return null;
      if (detail) return side(id, s, m.week, viewer, stored(x));
      const live = m.final ? null : scoreWeek(id, s, m.week);
      return { ...card(id), nutrition: live ? live.nutrition : m[`${x}_nut`], workout: live ? live.workout : m[`${x}_work`], total: live ? live.total : m[`${x}_pts`] };
    };
    return { id: m.id, season: m.season, week: m.week, label: weekLabel(s, m.week), kind: m.kind, final: !!m.final, winner: m.winner, ...weekRange(s, m.week), a: build(m.a, 'a'), b: build(m.b, 'b') };
  }

  const mineFirst = (x, id) => {
    if (x && x.b && x.b.id === id) [x.a, x.b] = [x.b, x.a];
    return x;
  };

  const feed = (viewer, limit = 40) => db.prepare('SELECT * FROM feed ORDER BY ts DESC, id DESC LIMIT ?').all(limit).map((f) => ({
    id: f.id, type: f.type, text: f.text, ts: f.ts, user: card(f.user_id),
    reactions: REACTIONS.map((emoji) => ({ emoji, n: db.prepare('SELECT COUNT(*) n FROM reactions WHERE feed_id=? AND emoji=?').get(f.id, emoji).n, mine: !!db.prepare('SELECT 1 FROM reactions WHERE feed_id=? AND emoji=? AND user_id=?').get(f.id, emoji, viewer) })),
    comments: db.prepare('SELECT * FROM comments WHERE feed_id=? ORDER BY id').all(f.id).map((c) => ({ id: c.id, user: nameOf(c.user_id), body: c.body, ts: c.ts })),
  }));

  function summary(viewer) {
    tick();
    const s = season();
    const week = weekOf(s, today());
    const m = rows(s, week).find((x) => x.a === viewer || x.b === viewer);
    const table = standings(s);
    const xp = xpOf(viewer);
    return {
      season: s, week, label: weekLabel(s, week), ...weekRange(s, Math.min(week, lastWeek(s) + 1)), today: today(),
      me: card(viewer), level: levelFor(xp), streak: statsOf(viewer).currentStreak,
      matchup: m ? mineFirst(matchupOut(m, s, viewer, true), viewer) : null,
      rank: table.findIndex((t) => t.id === viewer) + 1, count: table.length, record: table.find((t) => t.id === viewer),
    };
  }

  function overview(viewer) {
    tick();
    const s = season();
    const week = weekOf(s, today());
    const live = new Map(members().map((m) => [m.user_id, scoreWeek(m.user_id, s, Math.min(week, lastWeek(s))).total]));
    const avg = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : 0);
    const table = standings(s).map((r) => ({ ...r, ...card(r.id), live: live.get(r.id) }));
    const power = table.map((r) => ({ id: r.id, username: r.username, rating: Math.round(r.weeks.length ? 0.5 * avg(r.weeks.slice(-4)) + 0.3 * avg(r.weeks) + 0.2 * r.pct * 600 : r.live) })).sort((a, b) => b.rating - a.rating);
    const rivals = {};
    for (const m of db.prepare("SELECT * FROM matchups WHERE final=1 AND week>0 AND b IS NOT NULL AND (a=? OR b=?)").all(viewer, viewer)) {
      const other = m.a === viewer ? m.b : m.a;
      const r = rivals[other] || (rivals[other] = { id: other, username: nameOf(other), w: 0, l: 0, t: 0 });
      r[m.winner === viewer ? 'w' : m.winner === null ? 't' : 'l'] += 1;
    }
    return {
      season: s, week, label: weekLabel(s, week), today: today(), standings: table, power,
      matchups: rows(s, week).map((m) => matchupOut(m, s, viewer, false)),
      rivals: Object.values(rivals).sort((a, b) => b.w + b.l + b.t - (a.w + a.l + a.t)),
      champions: db.prepare('SELECT * FROM champions ORDER BY season DESC, kind').all().map((r) => ({ ...r })),
      awards: db.prepare('SELECT * FROM awards ORDER BY season DESC, week DESC LIMIT 28').all().map((r) => ({ ...r, username: nameOf(r.user_id) })),
      history: db.prepare('SELECT * FROM matchups WHERE final=1 AND b IS NOT NULL ORDER BY season DESC, week DESC, id LIMIT 60').all().map((m) => ({ id: m.id, week: m.week, season: m.season, a: nameOf(m.a), b: nameOf(m.b), a_pts: m.a_pts, b_pts: m.b_pts, winner: m.winner && nameOf(m.winner) })),
      schedule: Array.from({ length: lastWeek(s) }, (_, i) => i + 1).map((w) => ({ week: w, label: weekLabel(s, w), ...weekRange(s, w), pairs: projected(s, w).map(([a, b]) => [nameOf(a), b === null ? 'Bye' : nameOf(b)]) })),
    };
  }

  function rewards(userId) {
    sync(userId);
    const stats = statsOf(userId);
    const xp = xpOf(userId);
    const got = new Map(db.prepare('SELECT badge, earned_at FROM badges WHERE user_id=?').all(userId).map((r) => [r.badge, r.earned_at]));
    const level = levelFor(xp);
    const chosen = JSON.parse(member(userId).cosmetics);
    return {
      level, stats,
      badges: BADGES.map((x) => ({ ...x, earned: got.get(x.id) || null, progress: Math.min(x.target, Math.round(stats[x.stat] || 0)) })),
      cosmetics: Object.fromEntries(Object.entries(COSMETICS).map(([slot, list]) => [slot, list.map((c) => ({ ...c, open: unlocked(c, level.level, got), on: (chosen[slot] || list[0].id) === c.id }))])),
      trophies: db.prepare('SELECT * FROM champions WHERE user_id=? ORDER BY season DESC').all(userId).map((r) => ({ ...r })),
      awards: db.prepare('SELECT * FROM awards WHERE user_id=? ORDER BY season DESC, week DESC').all(userId).map((r) => ({ ...r })),
    };
  }

  function profileOf(id, viewer) {
    const m = member(id);
    if (!m) throw new HttpError(404, 'That member is no longer here.');
    const s = season();
    const week = Math.min(weekOf(s, today()), lastWeek(s));
    const got = db.prepare('SELECT badge, earned_at FROM badges WHERE user_id=? ORDER BY earned_at DESC').all(id);
    const stats = statsOf(id);
    const open = share(id);
    return {
      ...side(id, s, week, viewer), week, label: weekLabel(s, week), xp: levelFor(xpOf(id)), record: standings(s).find((t) => t.id === id),
      stats: id === viewer || open.workouts ? stats : { ...stats, workouts: null, sets: null, prs: null },
      badges: got.map((g) => ({ ...BADGES.find((x) => x.id === g.badge), earned: g.earned_at })).filter((x) => x.id),
      privacy: id === viewer ? open : undefined,
      history: db.prepare('SELECT * FROM matchups WHERE final=1 AND (a=?1 OR b=?1) ORDER BY season DESC, week DESC LIMIT 20').all(id).map((x) => ({ week: x.week, season: x.season, opponent: nameOf(x.a === id ? x.b : x.a), mine: x.a === id ? x.a_pts : x.b_pts, theirs: x.a === id ? x.b_pts : x.a_pts, result: x.b === null ? 'Bye' : x.winner === id ? 'W' : x.winner === null ? 'T' : 'L' })),
    };
  }

  function rescore(matchupId) {
    const m = db.prepare('SELECT * FROM matchups WHERE id=?').get(matchupId);
    const s = JSON.parse(meta(`season:${m.season}`) || 'null') || defaultSeason(m.season);
    const a = scoreWeek(m.a, s, m.week);
    const b = m.b === null ? null : scoreWeek(m.b, s, m.week);
    const winner = !b || a.total === b.total ? (['playoff', 'final'].includes(m.kind) ? m.a : null) : a.total > b.total ? m.a : m.b;
    // Stored category points stay as closed; only the correction changes the totals.
    const adj = (id) => db.prepare('SELECT COALESCE(SUM(points),0) p FROM adjustments WHERE season=? AND week=? AND user_id=?').get(m.season, m.week, id).p;
    const aPts = round(m.a_nut + m.a_work + adj(m.a));
    const bPts = m.b === null ? 0 : round(m.b_nut + m.b_work + adj(m.b));
    const result = m.b === null || aPts === bPts ? winner : aPts > bPts ? m.a : m.b;
    db.prepare('UPDATE matchups SET a_pts=?, b_pts=?, winner=? WHERE id=?').run(aPts, bPts, result, m.id);
    if (m.week > 0) for (const id of [m.a, m.b]) if (id !== null) setXp(id, `win:${m.season}:${m.week}`, result === id && m.b !== null ? 100 : 0);
  }

  function suspicious() {
    const flags = [];
    for (const r of db.prepare('SELECT user_id, date, SUM(kcal*grams/100) kcal, SUM(protein*grams/100) protein FROM entries WHERE date>=? GROUP BY user_id, date HAVING kcal>8000 OR protein>500').all(addDays(today(), -30))) flags.push(`${nameOf(r.user_id)}: ${Math.round(r.kcal)} kcal, ${Math.round(r.protein)} g protein on ${r.date}`);
    for (const r of db.prepare('SELECT user_id, date, sets, volume FROM workouts WHERE date>=? AND (sets>60 OR volume>60000)').all(addDays(today(), -30))) flags.push(`${nameOf(r.user_id)}: ${r.sets} sets, ${r.volume} kg lifted on ${r.date}`);
    for (const r of db.prepare('SELECT user_id, date, created_at FROM workouts WHERE date>=?').all(addDays(today(), -30))) if (!onTime(r.date, r.created_at)) flags.push(`${nameOf(r.user_id)}: workout for ${r.date} added late (not scored)`);
    return flags;
  }

  function routes(route) {
    const guard = (method, path, handler, boss = false) => route(method, path, (ctx) => {
      if (boss) requireBoss(ctx.user);
      else requireMember(ctx.user);
      return handler(ctx);
    });
    guard('GET', '/api/league/summary', ({ user }) => ({ ...summary(user.id), feed: feed(user.id, 8) }));
    guard('GET', '/api/league', ({ user }) => overview(user.id));
    guard('GET', '/api/league/feed', ({ user }) => ({ feed: feed(user.id) }));
    guard('GET', '/api/league/rules', () => ({ lines: RULES.lines }));
    guard('GET', '/api/league/matchups/:id', ({ user, params }) => {
      const m = db.prepare('SELECT * FROM matchups WHERE id=?').get(num(params.id, 'Matchup', 1, 1e12));
      if (!m) throw new HttpError(404, 'That matchup no longer exists.');
      const s = JSON.parse(meta(`season:${m.season}`) || 'null') || defaultSeason(m.season);
      return matchupOut(m, s, user.id, true);
    });
    guard('GET', '/api/league/members/:id', ({ user, params }) => profileOf(num(params.id, 'Member', 1, 1e12), user.id));
    guard('GET', '/api/rewards', ({ user }) => rewards(user.id));
    guard('PUT', '/api/me/cosmetics', ({ user, body }) => {
      const slot = oneOf(body.slot, 'Slot', Object.keys(COSMETICS));
      const item = COSMETICS[slot].find((c) => c.id === body.id);
      const got = new Set(db.prepare('SELECT badge FROM badges WHERE user_id=?').all(user.id).map((r) => r.badge));
      if (!item || !unlocked(item, levelFor(xpOf(user.id)).level, got)) throw new HttpError(403, "You haven't unlocked that yet.");
      db.prepare('UPDATE members SET cosmetics=? WHERE user_id=?').run(JSON.stringify({ ...JSON.parse(member(user.id).cosmetics), [slot]: item.id }), user.id);
      return rewards(user.id);
    });
    guard('PUT', '/api/me/member', ({ user, body }) => {
      if (body.privacy) db.prepare('UPDATE members SET privacy=? WHERE user_id=?').run(JSON.stringify({ nutrition: !!body.privacy.nutrition, workouts: !!body.privacy.workouts }), user.id);
      if (body.avatar !== undefined) {
        if (body.avatar && !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]{1,90000}$/.test(body.avatar)) throw new HttpError(400, 'That picture is too large.');
        db.prepare('UPDATE members SET avatar=? WHERE user_id=?').run(body.avatar || null, user.id);
      }
      return { ok: true };
    });
    const limit = new Map();
    const slow = (id) => {
      const list = (limit.get(id) || []).filter((t) => Date.now() - t < 60000);
      if (list.length >= 20) throw new HttpError(429, 'Slow down a little.');
      limit.set(id, [...list, Date.now()]);
    };
    guard('POST', '/api/league/posts', ({ user, body }) => {
      slow(user.id);
      post(user.id, 'post', str(body.body, 'Message', 280));
      return { ok: true };
    });
    const item = (id) => {
      const f = db.prepare('SELECT * FROM feed WHERE id=?').get(num(id, 'Post', 1, 1e12));
      if (!f) throw new HttpError(404, 'That post is gone.');
      return f;
    };
    guard('POST', '/api/league/feed/:id/react', ({ user, params, body }) => {
      const emoji = oneOf(body.emoji, 'Reaction', REACTIONS);
      const f = item(params.id);
      const gone = db.prepare('DELETE FROM reactions WHERE feed_id=? AND user_id=? AND emoji=?').run(f.id, user.id, emoji);
      if (!gone.changes) db.prepare('INSERT INTO reactions VALUES(?,?,?)').run(f.id, user.id, emoji);
      return { ok: true };
    });
    guard('POST', '/api/league/feed/:id/comments', ({ user, params, body }) => {
      slow(user.id);
      db.prepare('INSERT INTO comments(feed_id,user_id,body,ts) VALUES(?,?,?,?)').run(item(params.id).id, user.id, str(body.body, 'Comment', 280), Date.now());
      return { ok: true };
    });
    guard('POST', '/api/league/share', ({ user, body }) => {
      const badge = BADGES.find((x) => x.id === body.badge);
      if (!badge || !db.prepare('SELECT 1 FROM badges WHERE user_id=? AND badge=?').get(user.id, badge.id)) throw new HttpError(403, "You haven't earned that yet.");
      post(user.id, 'badge', `is showing off the ${badge.name} badge`, `share:${user.id}:${badge.id}`);
      return { ok: true };
    });
    guard('POST', '/api/league/disputes', ({ user, body }) => {
      slow(user.id);
      db.prepare('INSERT INTO disputes(user_id,week,body,ts) VALUES(?,?,?,?)').run(user.id, num(body.week, 'Week', 0, 60), str(body.body, 'What happened', 400), Date.now());
      return { ok: true };
    });

    // ----- commissioner -----
    const admin = () => {
      const s = season();
      return {
        invite: meta('invite_code'), season: s, tz: zone(), googleClientId: meta('google_client_id') || '',
        members: members(true).map((m) => ({ id: m.user_id, username: m.username, division: m.division, role: m.role, status: m.status })),
        week: weekOf(s, today()), labels: Object.fromEntries(Object.entries(labels()).filter(([k]) => k.startsWith(`${s.year}:`)).map(([k, v]) => [k.split(':')[1], v])),
        matchups: db.prepare('SELECT * FROM matchups WHERE season=? ORDER BY week DESC, id LIMIT 40').all(s.year).map((m) => ({ id: m.id, week: m.week, a: m.a, b: m.b, an: nameOf(m.a), bn: nameOf(m.b), final: !!m.final })),
        disputes: db.prepare("SELECT * FROM disputes ORDER BY status='open' DESC, ts DESC LIMIT 30").all().map((d) => ({ ...d, username: nameOf(d.user_id) })),
        flags: suspicious(), audit: db.prepare('SELECT * FROM audit ORDER BY id DESC LIMIT 60').all().map((a) => ({ ...a })),
        activity: feed(0, 15).map((f) => ({ user: f.user.username, text: f.text, ts: f.ts })),
      };
    };
    guard('GET', '/api/admin', () => admin(), true);
    guard('PUT', '/api/admin/settings', ({ user, body }) => {
      const s = season();
      if (body.start !== undefined || body.regularWeeks !== undefined) {
        if (db.prepare('SELECT 1 FROM matchups WHERE season=? AND final=1 AND week>0').get(s.year)) throw new HttpError(409, 'Season dates are locked once a week has closed.');
        const start = isoDate(body.start ?? s.start, 'Season start');
        if (new Date(`${start}T00:00:00Z`).getUTCDay() !== 1 || start.slice(0, 4) !== String(s.year) || start > addDays(firstMonday(s.year), 70)) throw new HttpError(400, 'Start on a Monday early in the season year.');
        const regularWeeks = Math.round(num(body.regularWeeks ?? s.regularWeeks, 'Regular season weeks', 4, 49));
        if (addDays(start, (regularWeeks + 3) * 7 - 1) > `${s.year + 1}-01-02`) throw new HttpError(400, 'That runs past the end of the year.');
        setMeta(`season:${s.year}`, JSON.stringify({ year: s.year, start, regularWeeks }));
        db.prepare('DELETE FROM matchups WHERE season=? AND final=0').run(s.year);
        audit(user.id, 'Season dates', `start ${start}, ${regularWeeks} regular weeks`);
      }
      if (body.newInvite) {
        setMeta('invite_code', newCode());
        audit(user.id, 'Invite code', 'replaced');
      }
      if (body.googleClientId !== undefined) {
        const id = String(body.googleClientId).trim();
        if (id && !/^[\w-]+\.apps\.googleusercontent\.com$/.test(id)) throw new HttpError(400, 'A Google client ID ends in .apps.googleusercontent.com');
        setMeta('google_client_id', id);
        audit(user.id, 'Google sign-in', id ? 'turned on' : 'turned off');
      }
      if (body.label !== undefined) {
        const week = Math.round(num(body.week, 'Week', 1, 60));
        const all = labels();
        const text = str(body.label, 'Event name', 40, { optional: true });
        if (text) all[`${s.year}:${week}`] = text;
        else delete all[`${s.year}:${week}`];
        setMeta('labels', JSON.stringify(all));
        audit(user.id, 'Special event', `week ${week}: ${text || 'cleared'}`);
      }
      return admin();
    }, true);
    guard('PATCH', '/api/admin/members/:id', ({ user, params, body }) => {
      const m = member(num(params.id, 'Member', 1, 1e12));
      if (!m) throw new HttpError(404, 'No such member.');
      if (body.status !== undefined) {
        const status = oneOf(body.status, 'Status', ['active', 'removed']);
        if (m.role === 'commissioner') throw new HttpError(403, 'The commissioner is permanent.');
        db.prepare('UPDATE members SET status=? WHERE user_id=?').run(status, m.user_id);
        if (status === 'removed') drop(m.user_id);
        audit(user.id, status === 'removed' ? 'Removed member' : 'Reinstated member', m.username);
      }
      if (body.division !== undefined) {
        const division = Math.round(num(body.division, 'Division', 1, 2));
        if (members().filter((x) => x.division === division && x.user_id !== m.user_id).length >= MAX_MEMBERS / 2) throw new HttpError(409, 'That division is full.');
        db.prepare('UPDATE members SET division=? WHERE user_id=?').run(division, m.user_id);
        audit(user.id, 'Moved division', `${m.username} to division ${division}`);
      }
      return admin();
    }, true);
    // Swap opponents in a week that has not closed.
    guard('POST', '/api/admin/swap', ({ user, body }) => {
      const s = season();
      const week = Math.round(num(body.week, 'Week', 0, lastWeek(s)));
      const a = num(body.a, 'First member', 1, 1e12);
      const b = num(body.b, 'Second member', 1, 1e12);
      const list = ensureWeek(s, week);
      const find = (id) => list.find((m) => m.a === id || m.b === id);
      const x = find(a);
      const y = find(b);
      if (!x || !y) throw new HttpError(404, 'Both members need to be in that week.');
      if (x.final || y.final) throw new HttpError(409, 'That week has already closed.');
      if (x.id === y.id) return admin();
      const oa = x.a === a ? x.b : x.a;
      const ob = y.a === b ? y.b : y.a;
      tx(db, () => {
        db.prepare('DELETE FROM matchups WHERE id IN (?,?)').run(x.id, y.id);
        addMatch(s, week, x.kind, a, b);
        if (oa !== null) addMatch(s, week, y.kind, oa, ob);
        else if (ob !== null) addMatch(s, week, y.kind, ob, null);
      });
      audit(user.id, 'Schedule', `week ${week}: ${nameOf(a)} now plays ${nameOf(b)}`);
      return admin();
    }, true);
    guard('POST', '/api/admin/adjust', ({ user, body }) => {
      const s = season();
      const week = Math.round(num(body.week, 'Week', 0, lastWeek(s)));
      const who = member(num(body.user_id, 'Member', 1, 1e12));
      if (!who) throw new HttpError(404, 'No such member.');
      const points = num(body.points, 'Points', -600, 600);
      const reason = str(body.reason, 'Reason', 200);
      db.prepare('INSERT INTO adjustments(season,week,user_id,points,reason,ts) VALUES(?,?,?,?,?,?)').run(s.year, week, who.user_id, points, reason, Date.now());
      const m = db.prepare('SELECT * FROM matchups WHERE season=? AND week=? AND (a=? OR b=?)').get(s.year, week, who.user_id, who.user_id);
      if (m?.final) rescore(m.id);
      audit(user.id, 'Score correction', `${who.username}, week ${week}: ${points > 0 ? '+' : ''}${points} (${reason})`);
      return admin();
    }, true);
    guard('PATCH', '/api/admin/disputes/:id', ({ user, params, body }) => {
      const answer = str(body.answer, 'Answer', 300);
      const res = db.prepare("UPDATE disputes SET status='resolved', answer=? WHERE id=?").run(answer, num(params.id, 'Dispute', 1, 1e12));
      if (!res.changes) throw new HttpError(404, 'No such dispute.');
      audit(user.id, 'Resolved dispute', answer);
      return admin();
    }, true);
  }

  // Call before a member changes their goals, so this week keeps the old ones.
  const lockWeek = (userId) => {
    if (!member(userId)) return;
    const s = season();
    goalsFor(userId, weekRange(s, Math.min(weekOf(s, today()), lastWeek(s))).start);
  };

  return { routes, join, drop, member, members, sync, tick, today, lockWeek, meta, setMeta, inviteCode: () => meta('invite_code') };
}
