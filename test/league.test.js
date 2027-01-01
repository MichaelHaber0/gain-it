import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/server.js';
import { roundRobin, pairings, defaultSeason, weekRange, lastWeek } from '../src/schedule.js';
import { nutritionDay, weekScore, workoutDay } from '../src/scoring.js';

test('schedule: 15 and 16 members meet everyone once, with no one booked twice', () => {
  for (const size of [15, 16]) {
    const ids = Array.from({ length: size }, (_, i) => i + 1);
    const rounds = size % 2 ? size : size - 1;
    const met = new Map();
    for (let r = 0; r < rounds; r += 1) {
      const pairs = roundRobin(ids, r);
      assert.deepEqual(pairs.flat().filter((x) => x !== null).sort((a, b) => a - b), ids);
      for (const [a, b] of pairs) if (b !== null) met.set([a, b].sort((x, y) => x - y).join('-'), (met.get([a, b].sort((x, y) => x - y).join('-')) || 0) + 1);
    }
    assert.equal(met.size, (size * (size - 1)) / 2);
    assert.ok([...met.values()].every((n) => n === 1));
    const members = ids.map((id) => ({ id, division: id % 2 ? 1 : 2 }));
    assert.deepEqual(pairings(members, 16).flat().filter((x) => x !== null).sort((a, b) => a - b), ids); // rivalry week
  }
  const s = defaultSeason(2027);
  assert.equal(s.start, '2027-01-04');
  assert.equal(lastWeek(s), 51);
  assert.equal(weekRange(s, 51).end, '2027-12-26');
});

test('scoring: eating less never helps and consistency beats one huge workout', () => {
  const goals = { calories: 3000, protein: 150, carbs: 400, fat: 90 };
  const at = (kcal) => nutritionDay({ kcal, protein: 150, carbs: 400, fat: 90 }, 4, goals).points;
  assert.equal(at(3000), 50);
  assert.ok(at(2600) < at(2900) && at(2000) < at(2600));
  assert.equal(at(2000), at(4000));
  assert.equal(nutritionDay({ kcal: 100, protein: 0, carbs: 0, fat: 0 }, 1, goals).points, 0);
  const day = (w) => ({ nutrition: 0, workout: w });
  const huge = weekScore([day(workoutDay({ sets: 200, minutes: 300 }))]);
  const steady = weekScore(Array.from({ length: 4 }, () => day(workoutDay({ sets: 12, minutes: 45 }))));
  assert.ok(steady.workout > huge.workout * 3);
  assert.equal(weekScore(Array.from({ length: 7 }, () => ({ nutrition: 50, workout: 55 }))).nutrition, 300);
});

test('league: Google sign-in, invite code, scoring, privacy, commissioner and a full season', async (t) => {
  process.env.TRUST_PROXY = 'true';
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-01-04T15:00:00Z') });
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwks = http.createServer((req, res) => res.end(JSON.stringify({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1' }] })));
  await new Promise((r) => jwks.listen(0, '127.0.0.1', r));
  process.env.GOOGLE_JWKS_URL = `http://127.0.0.1:${jwks.address().port}`;
  process.env.GOOGLE_CLIENT_ID = 'test.apps.googleusercontent.com';
  const dbFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gainit-league-')), 'test.db');
  let app = createApp({ dbFile });
  const listen = () => new Promise((r) => app.server.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${app.server.address().port}`)));
  let base = await listen();
  t.after(() => { app.server.closeAllConnections(); app.server.close(); jwks.close(); });

  let ip = 0;
  const client = () => {
    let cookie = '';
    ip += 1;
    const from = `10.0.0.${ip}`;
    const call = async (url, { method = 'GET', body, expect = 200 } = {}) => {
      const res = await fetch(base + url, { method, headers: { cookie, 'x-requested-with': 'gainit', 'x-forwarded-for': from, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
      if (res.headers.get('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
      const data = await res.json();
      assert.equal(res.status, expect, `${method} ${url} -> ${res.status} ${JSON.stringify(data).slice(0, 300)}`);
      return data;
    };
    call.google = async (claims, { csrf = 'abc' } = {}) => {
      const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
      const head = `${enc({ alg: 'RS256', kid: 'k1' })}.${enc({ iss: 'https://accounts.google.com', aud: 'test.apps.googleusercontent.com', exp: Date.now() / 1000 + 600, email_verified: true, ...claims })}`;
      const credential = `${head}.${crypto.sign('RSA-SHA256', Buffer.from(head), privateKey).toString('base64url')}`;
      const res = await fetch(`${base}/api/auth/google/redirect`, { method: 'POST', redirect: 'manual', headers: { cookie: 'g_csrf_token=abc', 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ credential, g_csrf_token: csrf }) });
      if (res.headers.get('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
      return res.headers.get('location');
    };
    return call;
  };
  const stats = { age: 25, sex: 'male', height_cm: 180, weight_kg: 75, target_weight_kg: 80, activity: 'moderate', objective: 'gain', rate_kg_week: 0.25, onboarded: true, date: '2027-01-04' };

  const boss = client();
  await boss('/api/auth/register', { method: 'POST', body: { email: 'boss@x.co', password: 'password123', username: 'Boss' } });
  const invite = (await boss('/api/admin')).invite;
  const friends = [];
  for (let i = 2; i <= 14; i += 1) {
    const f = client();
    await f('/api/auth/register', { method: 'POST', body: { email: `f${i}@x.co`, password: 'password123', username: `Friend ${i}`, invite } });
    friends.push(f);
  }
  await client()('/api/auth/register', { method: 'POST', body: { email: 'no@x.co', password: 'password123', username: 'Nope', invite: 'WRONG123' }, expect: 403 });

  // Google: new account, then username + code; signing in again finds the same account.
  const g = client();
  assert.equal(await g.google({ sub: 'g-1', email: 'gee@x.co' }, { csrf: 'bad' }), '/#/login?error=google');
  assert.equal(await g.google({ sub: 'g-1', email: 'gee@x.co', aud: 'someone-else' }), '/#/login?error=google');
  assert.equal(await g.google({ sub: 'g-1', email: 'gee@x.co' }), '/#/home');
  assert.equal((await g('/api/me')).member, null);
  await g('/api/league', { expect: 403 });
  await g('/api/day?date=2027-01-04', { expect: 403 });
  await g('/api/league/join', { method: 'POST', body: { username: 'boss', invite }, expect: 409 });
  await g('/api/league/join', { method: 'POST', body: { username: 'Gee', invite } });
  const again = client();
  await again.google({ sub: 'g-1', email: 'gee@x.co' });
  assert.equal((await again('/api/me')).member.username, 'Gee');
  assert.equal(app.db.prepare('SELECT COUNT(*) n FROM users').get().n, 15);

  // Log food and a workout; duplicates are refused and points come from the server.
  await boss('/api/profile', { method: 'PUT', body: stats });
  const goals = (await boss('/api/me')).profile.goals;
  await boss('/api/entries', { method: 'POST', body: { date: '2027-01-04', meal: 'lunch', quick: { name: 'Secret sandwich', kcal: goals.calories, protein: goals.protein, carbs: goals.carbs, fat: goals.fat, grams: 900 } } });
  await boss('/api/entries', { method: 'POST', body: { date: '2027-01-04', meal: 'dinner', quick: { name: 'Water melon', kcal: 10, grams: 100 } } });
  const workout = { date: '2027-01-04', name: 'Push', minutes: 45, client_id: 'a1', exercises: [{ name: 'Bench press', sets: [{ reps: 8, kg: 60 }, { reps: 8, kg: 60 }, { reps: 8, kg: 60 }] }] };
  await boss('/api/workouts', { method: 'POST', body: workout });
  await boss('/api/workouts', { method: 'POST', body: workout }); // a retry is not a second workout
  await boss('/api/workouts', { method: 'POST', body: { ...workout, client_id: 'a2' }, expect: 409 });
  assert.equal((await boss('/api/workouts')).workouts.length, 1);
  await boss('/api/workouts', { method: 'POST', body: { ...workout, client_id: 'a3', date: '2027-01-09' }, expect: 400 });
  const mine = await boss('/api/league/summary');
  assert.equal(mine.matchup.a.username, 'Boss');
  assert.equal(mine.matchup.a.workout, 50); // 35 for the day + 15 for 45 minutes
  assert.ok(mine.matchup.a.nutrition >= 49);
  assert.ok(mine.level.xp > 80);
  const xp = mine.level.xp;
  assert.equal((await boss('/api/league/summary')).level.xp, xp); // no double awards

  // Others see totals, never the diary; the privacy switch hides the numbers too.
  const bossId = (await boss('/api/me')).member.id;
  let seen = await friends[0](`/api/league/members/${bossId}`);
  assert.ok(seen.days.find((d) => d.date === '2027-01-04').kcal > 2000);
  assert.ok(!JSON.stringify(seen).includes('Secret sandwich'));
  await boss('/api/me/member', { method: 'PUT', body: { privacy: { nutrition: false, workouts: false } } });
  seen = await friends[0](`/api/league/members/${bossId}`);
  assert.equal(seen.days[0].kcal, undefined);
  assert.equal(seen.days[0].sets, undefined);

  // Records, badges, feed, reactions and cosmetics.
  t.mock.timers.setTime(Date.parse('2027-01-05T15:00:00Z'));
  const pr = await boss('/api/workouts', { method: 'POST', body: { ...workout, date: '2027-01-05', client_id: 'b1', exercises: [{ name: 'Bench press', sets: [{ reps: 8, kg: 70 }, { reps: 8, kg: 70 }, { reps: 8, kg: 70 }] }] } });
  assert.deepEqual(pr.records, ['Bench press']);
  const rewards = await boss('/api/rewards');
  for (const id of ['first-meal', 'first-workout', 'pr-1']) assert.ok(rewards.badges.find((x) => x.id === id).earned, id);
  await boss('/api/me/cosmetics', { method: 'PUT', body: { slot: 'name', id: 'gold' }, expect: 403 });
  const { feed } = await friends[0]('/api/league/feed');
  await friends[0](`/api/league/feed/${feed[0].id}/react`, { method: 'POST', body: { emoji: '🔥' } });
  await friends[0](`/api/league/feed/${feed[0].id}/comments`, { method: 'POST', body: { body: 'lucky' } });
  await friends[0]('/api/league/posts', { method: 'POST', body: { body: 'See you Sunday' } });

  // Only the commissioner can manage, and every scoring change is recorded.
  await friends[0]('/api/admin', { expect: 403 });
  await friends[0]('/api/admin/adjust', { method: 'POST', body: { week: 1, user_id: bossId, points: 500, reason: 'me' }, expect: 403 });
  let admin = await boss('/api/admin/adjust', { method: 'POST', body: { week: 1, user_id: bossId, points: 5, reason: 'Gym app was down' } });
  assert.equal(admin.audit[0].action, 'Score correction');
  assert.equal(admin.members.length, 15);

  // Week 1 closes on Tuesday the 12th and is saved.
  t.mock.timers.setTime(Date.parse('2027-01-12T15:00:00Z'));
  let league = await boss('/api/league');
  const closed = app.db.prepare('SELECT * FROM matchups WHERE week=1').all();
  assert.equal(closed.length, 8); // 15 members: seven matchups and a bye
  assert.ok(closed.every((m) => m.final));
  const me = league.standings.find((r) => r.id === bossId);
  assert.equal(me.w + me.l + me.t + (closed.some((m) => m.b === null && m.a === bossId) ? 1 : 0), 1);
  assert.equal(league.schedule.length, 51);
  await boss('/api/admin/settings', { method: 'PUT', body: { regularWeeks: 20 }, expect: 409 });

  // Survives a restart, then runs to the end of the year with no missing or repeated week.
  app.server.closeAllConnections();
  app.server.close();
  app.db.close();
  app = createApp({ dbFile });
  base = await listen();
  t.mock.timers.setTime(Date.parse('2027-12-29T15:00:00Z'));
  await boss('/api/auth/login', { method: 'POST', body: { email: 'boss@x.co', password: 'password123' } });
  league = await boss('/api/league');
  const weeks = app.db.prepare('SELECT week, COUNT(*) n, SUM(final) f FROM matchups WHERE season=2027 GROUP BY week ORDER BY week').all();
  assert.deepEqual(weeks.map((w) => w.week), Array.from({ length: 51 }, (_, i) => i + 1));
  assert.ok(weeks.every((w) => w.n === w.f));
  for (let w = 1; w <= 51; w += 1) {
    const ids = app.db.prepare('SELECT a, b FROM matchups WHERE week=?').all(w).flatMap((m) => [m.a, m.b]).filter((x) => x !== null);
    assert.equal(ids.length, 15, `week ${w}`);
    assert.equal(new Set(ids).size, 15, `week ${w}`);
  }
  assert.equal(app.db.prepare("SELECT COUNT(*) n FROM matchups WHERE kind='final'").get().n, 1);
  assert.deepEqual(league.champions.map((c) => c.kind).sort(), ['division1', 'division2', 'league']);
  assert.equal(app.db.prepare('SELECT COUNT(*) n FROM xp WHERE key=?').get('badge:first-meal').n, 1);
});
