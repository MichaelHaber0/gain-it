import http from 'node:http';
import { duckConfig, pointName, certificate, keepFresh } from './duckdns.js';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { openDb, tx, NUTRIENTS } from './db.js';
import { HttpError, num, str, oneOf, isoDate, MEALS, round } from './util.js';
import { calculateTargets, bmi, ACTIVITY } from './targets.js';
import * as foods from './foods.js';
import { aiConfig, checkKey, describe, recognize } from './ai.js';
import { createLeague, LEAGUE_SCHEMA } from './league.js';
import { workoutRoutes, WORKOUT_SCHEMA } from './workouts.js';
import { progressRoutes, exportMeasures, writeExport, PROGRESS_SCHEMA } from './progress.js';
import { verifyGoogle } from './google.js';
import { DEFAULT_REMINDERS, dueReminders, setupPush, sendPush, startScheduler } from './reminders.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SESSION_MS = 90 * 24 * 3600 * 1000;
const UNIT_G = { g: 1, ml: 1, oz: 28.3495, lb: 453.592, floz: 29.5735 };
const GOAL_LIMITS = { calories: [800, 10000], protein: [0, 600], carbs: [0, 1500], fat: [0, 500], water_ml: [250, 10000] };

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  return `${salt}:${crypto.scryptSync(password, salt, 64).toString('hex')}`;
}
function checkPassword(password, stored) {
  const [salt, hash] = stored.split(':');
  if (!hash) return false; // Google-only account
  return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), crypto.scryptSync(String(password), salt, 64));
}

// ---------- profile ----------
export function readProfile(db, userId) {
  const row = db.prepare('SELECT data FROM profiles WHERE user_id=?').get(userId);
  return row ? JSON.parse(row.data) : {
    onboarded: false, units: { weight: 'lb', height: 'ftin', water: 'floz' }, goals: {}, custom: {},
    theme: { accent: 'lime', bg: 'charcoal' }, reminders: DEFAULT_REMINDERS, timezone: 'UTC',
  };
}
function writeProfile(db, userId, p) {
  db.prepare('INSERT INTO profiles(user_id,data) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET data=excluded.data').run(userId, JSON.stringify(p));
}
const statsComplete = (p) => p.age && p.height_cm && p.weight_kg && p.activity && p.objective;

function applyTargets(p) {
  if (!statsComplete(p)) return p;
  const t = calculateTargets(p);
  p.computed = t;
  for (const key of Object.keys(GOAL_LIMITS)) if (!p.custom[key]) p.goals[key] = t[key];
  return p;
}

function mergeStats(p, b) {
  const set = (key, min, max, label) => {
    if (b[key] !== undefined) p[key] = num(b[key], label, min, max);
  };
  set('age', 18, 100, 'Age (18 or older for calorie estimates)');
  set('height_cm', 100, 250, 'Height');
  set('weight_kg', 30, 350, 'Weight');
  set('target_weight_kg', 30, 350, 'Target weight');
  set('start_weight_kg', 30, 350, 'Starting weight');
  set('rate_kg_week', 0, 1, 'Weekly rate');
  if (b.sex !== undefined) p.sex = oneOf(b.sex, 'Sex', ['male', 'female', 'unspecified']);
  if (b.activity !== undefined) p.activity = oneOf(b.activity, 'Activity level', Object.keys(ACTIVITY));
  if (b.objective !== undefined) p.objective = oneOf(b.objective, 'Objective', ['gain', 'maintain', 'lose']);
}

function checkSafety(p) {
  if (p.objective !== 'lose' || !p.height_cm) return;
  for (const w of [p.weight_kg, p.target_weight_kg]) {
    if (w && bmi(w, p.height_cm) < 18.5) {
      throw new HttpError(400, 'A weight-loss goal is not available below a healthy weight range. Choose maintain or gain, or talk with a doctor.');
    }
  }
}

function parseReminders(r) {
  const time = (v, label) => {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(v || '')) throw new HttpError(400, `${label} needs a time.`);
    return v;
  };
  const days = (list) => [...new Set((Array.isArray(list) ? list : []).map(Number).filter((d) => d >= 0 && d <= 6))];
  const d = DEFAULT_REMINDERS;
  const water = { ...d.water, ...r.water };
  const meals = { ...d.meals, ...r.meals };
  const weight = { ...d.weight, ...r.weight };
  const goals = { ...d.goals, ...r.goals };
  return {
    days: days(r.days ?? d.days),
    water: { on: !!water.on, start: time(water.start, 'Water start'), end: time(water.end, 'Water end'), every: num(water.every, 'Water interval (hours)', 1, 12) },
    meals: { on: !!meals.on, breakfast: meals.breakfast && time(meals.breakfast, 'Breakfast'), lunch: meals.lunch && time(meals.lunch, 'Lunch'), dinner: meals.dinner && time(meals.dinner, 'Dinner') },
    weight: { on: !!weight.on, time: time(weight.time, 'Weigh-in'), weekdays: days(weight.weekdays) },
    goals: { on: !!goals.on, time: time(goals.time, 'Goal check') },
  };
}

function latestWeight(db, userId) {
  return db.prepare('SELECT kg, date FROM weights WHERE user_id=? ORDER BY date DESC LIMIT 1').get(userId);
}

// ---------- entries ----------
const entryOut = (r) => {
  const out = {
    id: r.id, date: r.date, meal: r.meal, food_id: r.food_id, name: r.name, brand: r.brand, qty: r.qty, unit: r.unit,
    grams: r.grams, serving_g: r.serving_g, serving_label: r.serving_label, source: r.source, estimated: !!r.estimated,
  };
  for (const n of NUTRIENTS) out[n] = r[n] === null ? null : round((r[n] * r.grams) / 100, n === 'sodium' || n === 'kcal' ? 0 : 1);
  return out;
};

function sumEntries(list) {
  const t = Object.fromEntries(NUTRIENTS.map((n) => [n, 0]));
  for (const e of list) for (const n of NUTRIENTS) t[n] += e[n] || 0;
  for (const n of NUTRIENTS) t[n] = round(t[n]);
  return t;
}

function insertEntry(db, userId, e) {
  const cols = ['user_id', 'date', 'meal', 'food_id', 'name', 'brand', 'qty', 'unit', 'grams', 'serving_g', 'serving_label', ...NUTRIENTS, 'source', 'estimated', 'created_at'];
  const row = { ...e, user_id: userId, created_at: Date.now() };
  return Number(db.prepare(`INSERT INTO entries(${cols.join(',')}) VALUES(${cols.map(() => '?').join(',')})`).run(...cols.map((c) => row[c] ?? null)).lastInsertRowid);
}

function ownEntry(db, userId, id) {
  const row = db.prepare('SELECT * FROM entries WHERE id=? AND user_id=?').get(id, userId);
  if (!row) throw new HttpError(404, 'That entry no longer exists.');
  return { ...row };
}

function amount(body, servingG) {
  const unit = oneOf(body.unit || 'serving', 'Unit', ['serving', ...Object.keys(UNIT_G)]);
  const qty = num(body.qty ?? 1, 'Quantity', 0.01, 10000);
  const grams = qty * (unit === 'serving' ? servingG || 100 : UNIT_G[unit]);
  if (grams > 20000) throw new HttpError(400, 'That amount is too large.');
  return { unit, qty, grams };
}

function per100FromTotals(totals, grams) {
  const limits = { kcal: 20000, protein: 2000, carbs: 3000, fat: 2000, fiber: 1000, sugar: 2000, sodium: 200000 };
  const out = {};
  for (const n of NUTRIENTS) {
    const v = num(totals[n], n === 'kcal' ? 'Calories' : n, 0, limits[n], { optional: n !== 'kcal' });
    out[n] = v === null ? (['protein', 'carbs', 'fat'].includes(n) ? 0 : null) : (v * 100) / grams;
  }
  return out;
}

// ---------- recipes ----------
function recipeOut(db, r) {
  const items = db.prepare('SELECT * FROM recipe_items WHERE recipe_id=? ORDER BY id').all(r.id).map((i) => {
    const out = { food_id: i.food_id, name: i.name, grams: i.grams };
    for (const n of NUTRIENTS) out[n] = i[n] === null ? null : (i[n] * i.grams) / 100;
    return out;
  });
  const total = sumEntries(items);
  const per_serving = Object.fromEntries(NUTRIENTS.map((n) => [n, round(total[n] / r.servings)]));
  const grams = items.reduce((s, i) => s + i.grams, 0);
  return { id: r.id, kind: r.kind, name: r.name, servings: r.servings, items: items.map((i) => ({ ...i, kcal: round(i.kcal, 0), protein: round(i.protein), carbs: round(i.carbs), fat: round(i.fat) })), grams: round(grams, 0), total, per_serving };
}

function ownRecipe(db, userId, id) {
  const r = db.prepare('SELECT * FROM recipes WHERE id=? AND user_id=?').get(id, userId);
  if (!r) throw new HttpError(404, 'That meal no longer exists.');
  return { ...r };
}

function saveRecipe(db, userId, body, id) {
  const kind = oneOf(body.kind || 'recipe', 'Type', ['meal', 'recipe']);
  const name = str(body.name, 'Name', 120);
  const servings = num(body.servings ?? 1, 'Servings', 0.25, 200);
  const list = Array.isArray(body.items) ? body.items : [];
  if (!list.length || list.length > 60) throw new HttpError(400, 'Add between 1 and 60 ingredients.');
  const prior = id ? db.prepare('SELECT * FROM recipe_items WHERE recipe_id=?').all(id) : [];
  const items = list.map((i) => {
    const grams = num(i.grams, 'Ingredient amount', 0.1, 20000);
    const food = i.food_id ? foods.getFood(db, userId, i.food_id) : null;
    const source = food || prior.find((p) => p.name === i.name);
    if (!source) throw new HttpError(400, `Ingredient “${i.name || '?'}” could not be found.`);
    return { food_id: food ? food.id : null, grams, name: food ? food.name : source.name, ...Object.fromEntries(NUTRIENTS.map((n) => [n, source[n]])) };
  });
  return tx(db, () => {
    let rid = id;
    if (rid) {
      db.prepare('UPDATE recipes SET kind=?, name=?, servings=? WHERE id=?').run(kind, name, servings, rid);
      db.prepare('DELETE FROM recipe_items WHERE recipe_id=?').run(rid);
    } else {
      rid = Number(db.prepare('INSERT INTO recipes(user_id,kind,name,servings) VALUES(?,?,?,?)').run(userId, kind, name, servings).lastInsertRowid);
    }
    const cols = ['recipe_id', 'food_id', 'name', 'grams', ...NUTRIENTS];
    const ins = db.prepare(`INSERT INTO recipe_items(${cols.join(',')}) VALUES(${cols.map(() => '?').join(',')})`);
    for (const i of items) ins.run(rid, ...cols.slice(1).map((c) => i[c] ?? null));
    return recipeOut(db, ownRecipe(db, userId, rid));
  });
}

// ---------- stats & export ----------
function stats(db, userId, from, to) {
  const span = (new Date(to) - new Date(from)) / 86400000;
  if (span < 0 || span > 731) throw new HttpError(400, 'Choose a range of up to two years.');
  const days = [];
  for (let t = Date.parse(from); t <= Date.parse(to); t += 86400000) {
    days.push({ date: new Date(t).toISOString().slice(0, 10), kcal: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, sugar: 0, sodium: 0, water_ml: 0, entries: 0 });
  }
  const byDate = new Map(days.map((d) => [d.date, d]));
  const sums = NUTRIENTS.map((n) => `SUM(COALESCE(${n},0)*grams/100) AS ${n}`).join(',');
  for (const r of db.prepare(`SELECT date, COUNT(*) entries, ${sums} FROM entries WHERE user_id=? AND date BETWEEN ? AND ? GROUP BY date`).all(userId, from, to)) {
    const d = byDate.get(r.date);
    d.entries = r.entries;
    for (const n of NUTRIENTS) d[n] = round(r[n]);
  }
  for (const r of db.prepare('SELECT date, SUM(ml) ml FROM water WHERE user_id=? AND date BETWEEN ? AND ? GROUP BY date').all(userId, from, to)) byDate.get(r.date).water_ml = round(r.ml, 0);
  const weights = db.prepare('SELECT date, kg FROM weights WHERE user_id=? AND date BETWEEN ? AND ? ORDER BY date').all(userId, from, to).map((w) => ({ ...w }));
  const p = readProfile(db, userId);
  const g = p.goals;
  const eaten = days.filter((d) => d.entries);
  const drank = days.filter((d) => d.water_ml);
  const avg = (list, k) => (list.length ? round(list.reduce((s, d) => s + d[k], 0) / list.length, 0) : 0);
  const calorieMet = (d) => (p.objective === 'lose' ? d.kcal <= g.calories * 1.05 : p.objective === 'maintain' ? Math.abs(d.kcal - g.calories) <= g.calories * 0.1 : d.kcal >= g.calories * 0.9);
  return {
    days, weights, goals: g, objective: p.objective,
    summary: {
      logged_days: eaten.length, total_days: days.length,
      avg_kcal: avg(eaten, 'kcal'), avg_protein: avg(eaten, 'protein'), avg_carbs: avg(eaten, 'carbs'), avg_fat: avg(eaten, 'fat'), avg_water: avg(drank, 'water_ml'),
      calorie_days_met: eaten.filter(calorieMet).length,
      protein_days_met: eaten.filter((d) => d.protein >= g.protein * 0.9).length,
      water_days_met: drank.filter((d) => d.water_ml >= g.water_ml).length,
      weight_change_kg: weights.length > 1 ? round(weights.at(-1).kg - weights[0].kg, 2) : null,
    },
  };
}

function csv(rows) {
  if (!rows.length) return '';
  const cols = Object.keys(rows[0]);
  const cell = (v) => {
    if (v === null || v === undefined) return '';
    let s = String(v);
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\n');
}

// ---------- HTTP ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.wasm': 'application/wasm' };
const VENDOR = {
  '/vendor/zxing.js': 'node_modules/zxing-wasm/dist/iife/reader/index.js',
  '/vendor/zxing_reader.wasm': 'node_modules/zxing-wasm/dist/reader/zxing_reader.wasm',
};
const SECURITY = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' https://accounts.google.com/gsi/client; style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' https://accounts.google.com/gsi/; frame-src https://accounts.google.com/gsi/; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()',
};

async function readRaw(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw new HttpError(413, 'That upload is too large.');
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

async function readBody(req, limit) {
  const raw = await readRaw(req, limit);
  if (!raw.length) return {};
  try {
    const v = JSON.parse(raw.toString('utf8'));
    return v && typeof v === 'object' ? v : {};
  } catch {
    throw new HttpError(400, 'The request was not valid JSON.');
  }
}

export function createApp({ dbFile = process.env.DB_FILE || path.join(root, 'storage', 'gainit.db'), certificate: issued } = {}) {
  const db = openDb(dbFile);
  db.exec(WORKOUT_SCHEMA + LEAGUE_SCHEMA + PROGRESS_SCHEMA);
  const vapidKey = setupPush(db);
  const league = createLeague(db, { readProfile: (d, id) => readProfile(d, id) });
  const googleClientId = () => process.env.GOOGLE_CLIENT_ID || league.meta('google_client_id') || '';
  // Open pages are told when anything changes, and then reload what they show.
  const streams = new Map();
  let pending = null;
  const broadcast = () => {
    pending ||= setTimeout(() => {
      pending = null;
      for (const res of streams.keys()) res.write('data: changed\n\n');
    }, 400);
  };
  const STREAM = Symbol('stream');
  const attempts = new Map();
  const aiUse = new Map();

  function limitAttempts(key) {
    const now = Date.now();
    const list = (attempts.get(key) || []).filter((t) => now - t < 15 * 60000);
    if (list.length >= 10) throw new HttpError(429, 'Too many attempts. Wait 15 minutes.');
    list.push(now);
    attempts.set(key, list);
  }

  function session(req, res, userId) {
    const token = crypto.randomBytes(32).toString('hex');
    db.prepare('DELETE FROM sessions WHERE expires<?').run(Date.now());
    db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(sha(token), userId, Date.now() + SESSION_MS);
    cookie(req, res, token, SESSION_MS / 1000);
  }
  function cookie(req, res, token, maxAge) {
    const secure = req.socket.encrypted || req.headers['x-forwarded-proto'] === 'https';
    res.setHeader('Set-Cookie', `gi_session=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`);
  }
  const tokenOf = (req) => /(?:^|;\s*)gi_session=([a-f0-9]{64})/.exec(req.headers.cookie || '')?.[1];

  const routes = [];
  const route = (method, pattern, handler, opts = {}) => {
    const keys = [];
    const re = new RegExp(`^${pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; })}$`);
    routes.push({ method, re, keys, handler, auth: opts.auth !== false, anyone: !!opts.anyone, limit: opts.limit || 200_000 });
  };

  // ----- auth -----
  const credentials = (b) => {
    const email = str(b.email, 'Email', 200).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Enter a valid email address.');
    const password = String(b.password || '');
    if (password.length < 8 || password.length > 200) throw new HttpError(400, 'Password needs at least 8 characters.');
    return { email, password };
  };
  const firstUser = () => db.prepare('SELECT MIN(id) id FROM users').get().id;
  const checkInvite = (code, key) => {
    limitAttempts(`invite:${key}`);
    if (String(code || '').trim().toUpperCase() !== league.inviteCode()) throw new HttpError(403, 'That invitation code is not right. Ask your commissioner.');
  };

  route('GET', '/api/status', () => ({ needsInvite: !!firstUser(), googleClientId: googleClientId() }), { auth: false });
  route('POST', '/api/auth/register', ({ req, res, body, ip }) => {
    limitAttempts(`reg:${ip}`);
    const { email, password } = credentials(body);
    const invited = !!firstUser();
    if (invited) checkInvite(body.invite, ip);
    if (db.prepare('SELECT 1 FROM users WHERE email=?').get(email)) throw new HttpError(409, 'That email already has an account.');
    const id = tx(db, () => {
      const made = Number(db.prepare('INSERT INTO users(email,pass) VALUES(?,?)').run(email, hashPassword(password)).lastInsertRowid);
      if (body.username !== undefined) league.join(made, body.username);
      return made;
    });
    session(req, res, id);
    return { ok: true };
  }, { auth: false });
  route('POST', '/api/auth/login', ({ req, res, body, ip }) => {
    const { email, password } = credentials(body);
    limitAttempts(`login:${ip}:${email}`);
    const user = db.prepare('SELECT * FROM users WHERE email=?').get(email);
    if (!user || !checkPassword(password, user.pass)) throw new HttpError(401, 'Email or password is incorrect.');
    attempts.delete(`login:${ip}:${email}`);
    session(req, res, user.id);
    return { ok: true };
  }, { auth: false });
  route('POST', '/api/auth/logout', ({ req, res }) => {
    db.prepare('DELETE FROM sessions WHERE token=?').run(sha(tokenOf(req) || ''));
    cookie(req, res, '', 0);
    return { ok: true };
  }, { anyone: true });
  // The existing owner of this server needs no code; everyone after them does.
  route('POST', '/api/league/join', ({ user, body, ip }) => {
    if (league.members(true).length || user.id !== firstUser()) checkInvite(body.invite, `${ip}:${user.id}`);
    tx(db, () => league.join(user.id, body.username));
    return me(user);
  }, { anyone: true });
  route('GET', '/api/events', ({ req, res, user }) => {
    for (const [other, id] of streams) if (id === user.id && [...streams.values()].filter((x) => x === id).length >= 4) { other.end(); streams.delete(other); break; }
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
    res.write('retry: 5000\n\n');
    streams.set(res, user.id);
    const beat = setInterval(() => res.write(': ok\n\n'), 25000);
    req.on('close', () => { clearInterval(beat); streams.delete(res); });
    return STREAM;
  });
  route('POST', '/api/account/password', ({ req, res, user, body }) => {
    if (!checkPassword(body.current, user.pass)) throw new HttpError(403, 'Current password is incorrect.');
    const { password } = credentials({ email: user.email, password: body.next });
    db.prepare('UPDATE users SET pass=? WHERE id=?').run(hashPassword(password), user.id);
    db.prepare('DELETE FROM sessions WHERE user_id=?').run(user.id);
    session(req, res, user.id);
    return { ok: true };
  });
  route('DELETE', '/api/account', ({ req, res, user, body }) => {
    if (user.pass.includes(':') ? !checkPassword(body.password, user.pass) : body.confirm !== 'DELETE') throw new HttpError(403, user.pass.includes(':') ? 'Password is incorrect.' : 'Type DELETE to confirm.');
    if (league.member(user.id)?.role === 'commissioner' && league.members().length > 1) throw new HttpError(403, "The commissioner account is permanent while the league has members.");
    league.drop(user.id);
    db.prepare('DELETE FROM users WHERE id=?').run(user.id);
    cookie(req, res, '', 0);
    return { ok: true };
  }, { anyone: true });

  // ----- profile -----
  // Saved AI keys are only ever read here on the server: they are not sent back or exported.
  const ownKey = (userId) => db.prepare('SELECT provider, key FROM ai_keys WHERE user_id=?').get(userId);
  const me = (user) => {
    const profile = readProfile(db, user.id);
    const own = ownKey(user.id);
    const ai = aiConfig(own);
    const m = league.member(user.id);
    const member = m && m.status === 'active' ? { id: m.user_id, username: m.username, role: m.role, division: m.division, avatar: m.avatar, privacy: { nutrition: true, workouts: true, ...JSON.parse(m.privacy) } } : null;
    return { user: { email: user.email, password: user.pass.includes(':'), removed: m?.status === 'removed' }, member, needsCode: !member && (league.members(true).length > 0 || user.id !== firstUser()), profile, ai: { configured: !!ai, provider: ai?.provider || null, saved: own ? { provider: own.provider, ends: own.key.slice(-4) } : null }, vapidKey };
  };
  route('GET', '/api/me', ({ user }) => me(user), { anyone: true });
  route('POST', '/api/targets/preview', ({ user, body }) => {
    const p = { ...readProfile(db, user.id) };
    mergeStats(p, body);
    checkSafety(p);
    if (!statsComplete(p)) throw new HttpError(400, 'Fill in age, height, weight, activity and objective.');
    return calculateTargets(p);
  });
  route('PUT', '/api/profile', ({ user, body }) => {
    const p = readProfile(db, user.id);
    const wasOnboarded = p.onboarded;
    league.lockWeek(user.id);
    mergeStats(p, body);
    checkSafety(p);
    if (body.workout_days !== undefined) p.workout_days = Math.round(num(body.workout_days, 'Training days a week', 1, 7));
    if (body.units) {
      p.units = {
        weight: oneOf(body.units.weight ?? p.units.weight, 'Weight unit', ['kg', 'lb']),
        height: oneOf(body.units.height ?? p.units.height, 'Height unit', ['cm', 'ftin']),
        water: oneOf(body.units.water ?? p.units.water, 'Water unit', ['ml', 'l', 'floz']),
      };
    }
    if (body.theme) {
      p.theme = { accent: oneOf(body.theme.accent ?? p.theme.accent, 'Accent', ['lime', 'blue', 'orange']), bg: oneOf(body.theme.bg ?? p.theme.bg, 'Background', ['charcoal', 'black']) };
    }
    if (body.reminders) p.reminders = parseReminders(body.reminders);
    if (body.timezone) p.timezone = str(body.timezone, 'Time zone', 64);
    if (body.reset_goals) p.custom = {};
    for (const [key, [min, max]] of Object.entries(GOAL_LIMITS)) {
      if (body.goals?.[key] !== undefined) {
        p.goals[key] = Math.round(num(body.goals[key], key === 'water_ml' ? 'Water goal (ml)' : `${key} goal`, min, max));
        p.custom[key] = true;
      }
    }
    if (body.onboarded) {
      if (!statsComplete(p)) throw new HttpError(400, 'Fill in age, height, weight, activity and objective.');
      p.onboarded = true;
      if (!wasOnboarded) {
        const date = isoDate(body.date);
        p.start_weight_kg = p.weight_kg;
        db.prepare('INSERT INTO weights(user_id,date,kg) VALUES(?,?,?) ON CONFLICT(user_id,date) DO UPDATE SET kg=excluded.kg').run(user.id, date, p.weight_kg);
      }
    }
    writeProfile(db, user.id, applyTargets(p));
    return me(user);
  });

  // ----- diary -----
  route('GET', '/api/day', ({ user, query }) => {
    const date = isoDate(query.get('date'));
    const entries = db.prepare('SELECT * FROM entries WHERE user_id=? AND date=? ORDER BY created_at, id').all(user.id, date).map(entryOut);
    const water = db.prepare('SELECT id, ml, ts FROM water WHERE user_id=? AND date=? ORDER BY ts, id').all(user.id, date).map((w) => ({ ...w }));
    const w = latestWeight(db, user.id);
    return { date, entries, totals: sumEntries(entries), water, water_ml: round(water.reduce((s, x) => s + x.ml, 0), 0), weight: w ? { ...w } : null };
  });
  route('POST', '/api/entries', ({ user, body }) => {
    const base = { date: isoDate(body.date), meal: oneOf(body.meal, 'Meal', MEALS) };
    if (body.food_id) {
      const food = foods.getFood(db, user.id, num(body.food_id, 'Food', 1, 1e12));
      if (!food) throw new HttpError(404, 'That food no longer exists.');
      const a = amount(body, food.serving_g);
      const id = insertEntry(db, user.id, { ...base, ...a, food_id: food.id, name: food.name, brand: food.brand, serving_g: food.serving_g, serving_label: food.serving_label, source: food.source, ...Object.fromEntries(NUTRIENTS.map((n) => [n, food[n]])) });
      foods.touchFood(db, user.id, food.id, { used: 1 });
      return entryOut(ownEntry(db, user.id, id));
    }
    // Quick add or a confirmed photo estimate: totals for the portion.
    const q = body.quick || {};
    const grams = num(q.grams ?? 100, 'Weight in grams', 0.1, 20000);
    const source = q.source === 'ai' ? 'ai' : 'quick';
    const id = insertEntry(db, user.id, {
      ...base, name: str(q.name, 'Name', 150), qty: q.grams ? grams : 1, unit: q.grams ? (q.liquid ? 'ml' : 'g') : 'serving',
      grams, serving_g: grams, serving_label: str(q.portion, 'Portion', 80, { optional: true }), source, estimated: source === 'ai' ? 1 : 0,
      ...per100FromTotals(q, grams),
    });
    return entryOut(ownEntry(db, user.id, id));
  });
  route('PATCH', '/api/entries/:id', ({ user, body, params }) => {
    const e = ownEntry(db, user.id, params.id);
    if (body.meal !== undefined) e.meal = oneOf(body.meal, 'Meal', MEALS);
    if (body.date !== undefined) e.date = isoDate(body.date);
    if (body.name !== undefined) e.name = str(body.name, 'Name', 150);
    if (body.qty !== undefined || body.unit !== undefined) Object.assign(e, amount({ qty: body.qty ?? e.qty, unit: body.unit ?? e.unit }, e.serving_g));
    if (body.totals) Object.assign(e, per100FromTotals(body.totals, e.grams));
    const cols = ['meal', 'date', 'name', 'qty', 'unit', 'grams', ...NUTRIENTS];
    // Changing the amount or day of food counts as logging it again, now.
    if (body.qty !== undefined || body.unit !== undefined || body.totals || body.date !== undefined) db.prepare('UPDATE entries SET created_at=? WHERE id=?').run(Date.now(), e.id);
    db.prepare(`UPDATE entries SET ${cols.map((c) => `${c}=?`).join(',')} WHERE id=?`).run(...cols.map((c) => e[c] ?? null), e.id);
    return entryOut(ownEntry(db, user.id, e.id));
  });
  route('POST', '/api/entries/:id/duplicate', ({ user, body, params }) => {
    const e = ownEntry(db, user.id, params.id);
    if (body.meal) e.meal = oneOf(body.meal, 'Meal', MEALS);
    if (body.date) e.date = isoDate(body.date);
    return entryOut(ownEntry(db, user.id, insertEntry(db, user.id, e)));
  });
  route('DELETE', '/api/entries/:id', ({ user, params }) => {
    ownEntry(db, user.id, params.id);
    db.prepare('DELETE FROM entries WHERE id=?').run(params.id);
    return { ok: true };
  });

  // ----- foods -----
  route('GET', '/api/foods/search', ({ user, query }) => ({
    foods: foods.searchFoods(db, user.id, query.get('q'), {
      scope: oneOf(query.get('scope') || 'all', 'Scope', ['all', 'generic', 'branded', 'mine', 'common']),
      category: query.get('category'),
    }),
  }));
  route('GET', '/api/foods/branded', async ({ user, query }) => ({ foods: await foods.searchBranded(db, user.id, query.get('q')) }));
  route('GET', '/api/foods/categories', () => ({ categories: foods.categories(db) }));
  route('GET', '/api/foods/list/:kind', ({ user, params }) => ({ foods: foods.usedFoods(db, user.id, oneOf(params.kind, 'List', ['recent', 'favorites', 'scanned'])) }));
  const visibleFood = (userId, id) => {
    const f = foods.getFood(db, userId, id);
    if (!f) throw new HttpError(404, 'That food no longer exists.');
    return f;
  };
  route('GET', '/api/foods/:id', ({ user, params }) => foods.foodOut(visibleFood(user.id, params.id)));
  route('POST', '/api/foods', ({ user, body }) => {
    const id = foods.insertFood(db, user.id, 'custom', foods.parseCustomFood(body));
    return foods.foodOut(visibleFood(user.id, id));
  });
  route('PUT', '/api/foods/:id', ({ user, body, params }) => {
    const f = visibleFood(user.id, params.id);
    if (f.owner !== user.id) throw new HttpError(403, 'Only your own foods can be edited. Save a copy instead.');
    foods.updateFood(db, f.id, foods.parseCustomFood(body));
    return foods.foodOut(visibleFood(user.id, f.id));
  });
  route('DELETE', '/api/foods/:id', ({ user, params }) => {
    const f = visibleFood(user.id, params.id);
    if (f.owner !== user.id) throw new HttpError(403, 'Only your own foods can be deleted.');
    db.prepare('DELETE FROM foods WHERE id=?').run(f.id);
    return { ok: true };
  });
  route('POST', '/api/foods/:id/favorite', ({ user, body, params }) => {
    foods.setFavorite(db, user.id, visibleFood(user.id, params.id).id, !!body.favorite);
    return foods.foodOut(visibleFood(user.id, params.id));
  });
  route('GET', '/api/barcode/:code', ({ user, params }) => foods.lookupBarcode(db, user.id, params.code));

  // ----- photo recognition -----
  route('PUT', '/api/ai-key', async ({ user, body }) => {
    limitAttempts(`key:${user.id}`);
    const { provider, key } = await checkKey(body.key);
    db.prepare('INSERT INTO ai_keys(user_id,provider,key) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET provider=excluded.provider, key=excluded.key').run(user.id, provider, key);
    return me(user);
  });
  route('DELETE', '/api/ai-key', ({ user }) => {
    db.prepare('DELETE FROM ai_keys WHERE user_id=?').run(user.id);
    return me(user);
  });
  // One daily AI allowance, shared by photos and typed meals.
  const useAi = async (user, call) => {
    const day = `${user.id}:${new Date().toISOString().slice(0, 10)}`;
    const max = Number(process.env.AI_DAILY_LIMIT) || 60;
    if ((aiUse.get(day) || 0) >= max) throw new HttpError(429, `Daily limit of ${max} AI requests reached.`);
    const result = await call();
    aiUse.set(day, (aiUse.get(day) || 0) + 1);
    return result;
  };
  route('POST', '/api/recognize', ({ user, body }) => useAi(user, () => recognize(body.image, str(body.hint, 'Note', 200, { optional: true }), ownKey(user.id))), { limit: 8_000_000 });
  // Quick AI add: the typed meal is estimated and logged in one step.
  route('POST', '/api/ai-add', async ({ user, body }) => {
    const base = { date: isoDate(body.date), meal: oneOf(body.meal, 'Meal', MEALS) };
    const words = str(body.text, 'What you had', 300);
    const { items } = await useAi(user, () => describe(words, ownKey(user.id)));
    if (!items.length) throw new HttpError(422, "That didn't sound like food or drink. Try something like “spaghetti and meatballs”.");
    const entries = items.map((i) => entryOut(ownEntry(db, user.id, insertEntry(db, user.id, {
      ...base, name: i.name, qty: i.grams, unit: i.liquid ? 'ml' : 'g', grams: i.grams, serving_g: i.grams, serving_label: i.portion || null,
      source: 'ai', estimated: 1, ...per100FromTotals(i, i.grams),
    }))));
    return { entries };
  });

  // ----- meals & recipes -----
  route('GET', '/api/recipes', ({ user }) => ({ recipes: db.prepare('SELECT * FROM recipes WHERE user_id=? ORDER BY name').all(user.id).map((r) => recipeOut(db, r)) }));
  route('GET', '/api/recipes/:id', ({ user, params }) => recipeOut(db, ownRecipe(db, user.id, params.id)));
  route('POST', '/api/recipes', ({ user, body }) => saveRecipe(db, user.id, body));
  route('PUT', '/api/recipes/:id', ({ user, body, params }) => saveRecipe(db, user.id, body, ownRecipe(db, user.id, params.id).id));
  route('DELETE', '/api/recipes/:id', ({ user, params }) => {
    db.prepare('DELETE FROM recipes WHERE id=?').run(ownRecipe(db, user.id, params.id).id);
    return { ok: true };
  });
  route('POST', '/api/recipes/from-day', ({ user, body }) => {
    const rows = db.prepare('SELECT * FROM entries WHERE user_id=? AND date=? AND meal=? ORDER BY id').all(user.id, isoDate(body.date), oneOf(body.meal, 'Meal', MEALS));
    if (!rows.length) throw new HttpError(400, 'Log something in that meal first.');
    const name = str(body.name, 'Name', 120);
    return tx(db, () => {
      const id = Number(db.prepare("INSERT INTO recipes(user_id,kind,name,servings) VALUES(?,'meal',?,1)").run(user.id, name).lastInsertRowid);
      const cols = ['recipe_id', 'food_id', 'name', 'grams', ...NUTRIENTS];
      const ins = db.prepare(`INSERT INTO recipe_items(${cols.join(',')}) VALUES(${cols.map(() => '?').join(',')})`);
      for (const r of rows) ins.run(id, ...cols.slice(1).map((c) => r[c] ?? null));
      return recipeOut(db, ownRecipe(db, user.id, id));
    });
  });
  // A meal logs each item on its own; a recipe logs as one entry measured in servings.
  route('POST', '/api/recipes/:id/log', ({ user, body, params }) => {
    const r = ownRecipe(db, user.id, params.id);
    const date = isoDate(body.date);
    const meal = oneOf(body.meal, 'Meal', MEALS);
    const portions = num(body.portions ?? 1, 'Servings', 0.1, 100);
    const items = db.prepare('SELECT * FROM recipe_items WHERE recipe_id=?').all(r.id);
    const factor = portions / r.servings;
    tx(db, () => {
      if (r.kind === 'meal') {
        for (const i of items) insertEntry(db, user.id, { ...i, date, meal, grams: i.grams * factor, qty: round(i.grams * factor), unit: 'g', serving_g: i.grams, source: 'meal' });
        return;
      }
      const total = items.reduce((s, i) => s + i.grams, 0);
      const serving_g = total / r.servings;
      const per100 = Object.fromEntries(NUTRIENTS.map((n) => [n, items.every((i) => i[n] === null) ? null : (items.reduce((s, i) => s + ((i[n] || 0) * i.grams) / 100, 0) * 100) / total]));
      insertEntry(db, user.id, { date, meal, name: r.name, qty: portions, unit: 'serving', grams: serving_g * portions, serving_g, serving_label: '1 serving', source: 'recipe', ...per100 });
    });
    return { ok: true };
  });

  // ----- water -----
  route('POST', '/api/water', ({ user, body }) => {
    const ml = num(body.ml, 'Water amount (ml)', 1, 5000);
    const id = Number(db.prepare('INSERT INTO water(user_id,date,ml,ts) VALUES(?,?,?,?)').run(user.id, isoDate(body.date), ml, Date.now()).lastInsertRowid);
    return { id, ml };
  });
  route('DELETE', '/api/water/:id', ({ user, params }) => {
    const res = db.prepare('DELETE FROM water WHERE id=? AND user_id=?').run(params.id, user.id);
    if (!res.changes) throw new HttpError(404, 'That water entry no longer exists.');
    return { ok: true };
  });

  // ----- weight -----
  const afterWeight = (userId) => {
    league.lockWeek(userId);
    const p = readProfile(db, userId);
    const latest = latestWeight(db, userId);
    if (latest) {
      p.weight_kg = latest.kg;
      writeProfile(db, userId, applyTargets(p));
    }
  };
  route('GET', '/api/weights', ({ user }) => ({ weights: db.prepare('SELECT id, date, kg FROM weights WHERE user_id=? ORDER BY date').all(user.id).map((w) => ({ ...w })) }));
  route('POST', '/api/weights', ({ user, body }) => {
    const kg = num(body.kg, 'Weight', 30, 350);
    db.prepare('INSERT INTO weights(user_id,date,kg) VALUES(?,?,?) ON CONFLICT(user_id,date) DO UPDATE SET kg=excluded.kg').run(user.id, isoDate(body.date), kg);
    afterWeight(user.id);
    return { ok: true };
  });
  route('DELETE', '/api/weights/:id', ({ user, params }) => {
    const res = db.prepare('DELETE FROM weights WHERE id=? AND user_id=?').run(params.id, user.id);
    if (!res.changes) throw new HttpError(404, 'That weigh-in no longer exists.');
    afterWeight(user.id);
    return { ok: true };
  });

  // ----- stats, export, reminders -----
  route('GET', '/api/stats', ({ user, query }) => stats(db, user.id, isoDate(query.get('from'), 'Start date'), isoDate(query.get('to'), 'End date')));
  route('GET', '/api/export', async ({ user, query, res }) => {
    const entries = db.prepare('SELECT * FROM entries WHERE user_id=? ORDER BY date, id').all(user.id).map(entryOut);
    const water = db.prepare('SELECT date, ml FROM water WHERE user_id=? ORDER BY date, id').all(user.id).map((r) => ({ ...r }));
    const weights = db.prepare('SELECT date, kg FROM weights WHERE user_id=? ORDER BY date').all(user.id).map((r) => ({ ...r }));
    const type = query.get('type') || 'all';
    if (query.get('format') === 'csv') {
      const table = { entries, water, weights }[oneOf(type, 'Type', ['entries', 'water', 'weights'])];
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="gain-it-${type}.csv"`);
      return { raw: csv(table) };
    }
    res.setHeader('Content-Disposition', 'attachment; filename="gain-it-export.json"');
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    await writeExport(res, db, user.id, {
      exported_at: new Date().toISOString(), email: user.email, profile: readProfile(db, user.id), entries, water, weights,
      workouts: db.prepare('SELECT date, name, minutes, exercises FROM workouts WHERE user_id=? ORDER BY date, id').all(user.id).map((w) => ({ ...w, exercises: JSON.parse(w.exercises) })),
      custom_foods: db.prepare('SELECT * FROM foods WHERE owner=?').all(user.id).map((f) => foods.foodOut(f)),
      meals_and_recipes: db.prepare('SELECT * FROM recipes WHERE user_id=?').all(user.id).map((r) => recipeOut(db, r)),
      measurements_cm: exportMeasures(db, user.id),
    });
    return STREAM;
  });
  route('POST', '/api/push/subscribe', ({ user, body }) => {
    const endpoint = str(body.subscription?.endpoint, 'Subscription', 1000);
    if (!endpoint.startsWith('https://') || !body.subscription.keys) throw new HttpError(400, 'Invalid push subscription.');
    db.prepare('INSERT INTO push_subs(endpoint,user_id,sub) VALUES(?,?,?) ON CONFLICT(endpoint) DO UPDATE SET user_id=excluded.user_id, sub=excluded.sub')
      .run(endpoint, user.id, JSON.stringify(body.subscription));
    return { ok: true };
  });
  route('POST', '/api/push/unsubscribe', ({ user }) => {
    db.prepare('DELETE FROM push_subs WHERE user_id=?').run(user.id);
    return { ok: true };
  });
  route('POST', '/api/push/test', async ({ user }) => ({ sent: await sendPush(db, user.id, { title: 'GAIN IT', body: 'Notifications are working.', url: '#/home' }) }));
  route('GET', '/api/reminders/due', ({ user }) => {
    // Used while the app is open on devices without push. Devices with push are handled by the scheduler.
    if (db.prepare('SELECT 1 FROM push_subs WHERE user_id=?').get(user.id)) return { reminders: [] };
    return { reminders: dueReminders(db, user.id, readProfile(db, user.id)) };
  });

  workoutRoutes(route, db, league.today);
  progressRoutes(route, db, league.today);
  league.routes(route);

  // Google sends the person back here with a signed token (redirect mode works inside iPhone web apps).
  async function googleReturn(req, res) {
    const go = (hash) => { res.writeHead(303, { Location: `/#/${hash}` }); res.end(); };
    try {
      const form = new URLSearchParams((await readRaw(req, 20000)).toString('utf8'));
      const csrf = /(?:^|;\s*)g_csrf_token=([^;]+)/.exec(req.headers.cookie || '')?.[1];
      if (!csrf || csrf !== form.get('g_csrf_token')) throw new HttpError(403, 'Request blocked.');
      if (!googleClientId()) throw new HttpError(403, 'Google sign-in is not set up.');
      const who = await verifyGoogle(form.get('credential'), googleClientId());
      const id = tx(db, () => {
        const linked = db.prepare('SELECT user_id FROM google_ids WHERE sub=?').get(who.sub);
        if (linked) return linked.user_id;
        let userId = db.prepare('SELECT id FROM users WHERE email=?').get(who.email)?.id;
        if (userId) {
          // Google has proved the email, so earlier sessions and passwords (except the owner's) are dropped.
          db.prepare('DELETE FROM sessions WHERE user_id=?').run(userId);
          if (userId !== firstUser()) db.prepare("UPDATE users SET pass='!' WHERE id=?").run(userId);
        } else {
          userId = Number(db.prepare("INSERT INTO users(email,pass) VALUES(?,'!')").run(who.email).lastInsertRowid);
        }
        db.prepare('INSERT INTO google_ids VALUES(?,?)').run(who.sub, userId);
        return userId;
      });
      session(req, res, id);
      return go('home');
    } catch (err) {
      if (!(err instanceof HttpError)) console.error(err);
      return go('login?error=google');
    }
  }

  function serveStatic(req, res, pathname) {
    let file = VENDOR[pathname] ? path.join(root, VENDOR[pathname]) : null;
    if (!file) {
      const base = path.join(root, 'public');
      file = path.join(base, path.normalize(pathname === '/' ? 'index.html' : pathname));
      if (!file.startsWith(base + path.sep)) file = null;
    }
    if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      return res.end('Not found');
    }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': VENDOR[pathname] ? 'public, max-age=86400' : 'no-cache' });
    if (req.method === 'HEAD') return res.end();
    return fs.createReadStream(file).pipe(res);
  }

  async function handle(req, res) {
    for (const [k, v] of Object.entries(SECURITY)) res.setHeader(k, v);
    const url = new URL(req.url, 'http://local');
    let pathname;
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      pathname = url.pathname;
    }
    try {
      if (!pathname.startsWith('/api/')) return serveStatic(req, res, pathname);
      if (req.method === 'POST' && pathname === '/api/auth/google/redirect') return await googleReturn(req, res);
      const match = routes.find((r) => r.method === req.method && r.re.test(pathname));
      if (!match) throw new HttpError(404, 'Unknown request.');
      if (req.method !== 'GET' && req.headers['x-requested-with'] !== 'gainit') throw new HttpError(403, 'Request blocked.');
      let user = null;
      if (match.auth) {
        const token = tokenOf(req);
        user = token && db.prepare('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>?').get(sha(token), Date.now());
        if (!user) throw new HttpError(401, 'Please sign in.');
        // Private league: nothing else works until you have joined with the code.
        if (!match.anyone && league.member(user.id)?.status !== 'active') throw new HttpError(403, 'Join the league first.', 'NOT_MEMBER');
      }
      const values = match.re.exec(pathname).slice(1);
      const params = Object.fromEntries(match.keys.map((k, i) => [k, values[i]]));
      const body = req.method === 'GET' ? {} : await readBody(req, match.limit);
      const ip = process.env.TRUST_PROXY === 'true' ? String(req.headers['x-forwarded-for'] || '').split(',')[0] : req.socket.remoteAddress;
      const out = await match.handler({ req, res, user, body, params, query: url.searchParams, ip });
      if (out === STREAM) return undefined;
      if (req.method !== 'GET' && user) {
        league.sync(user.id);
        broadcast();
      }
      res.setHeader('Cache-Control', 'no-store');
      if (out && (typeof out.raw === 'string' || out.raw instanceof Uint8Array)) return res.end(out.raw);
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify(out));
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      if (status === 500) console.error(err);
      if (res.headersSent) return res.end();
      // After an oversized upload the rest of it is never read, so the connection cannot be used again.
      res.writeHead(status, { 'Content-Type': 'application/json', ...(status === 413 ? { Connection: 'close' } : {}) });
      return res.end(JSON.stringify({ error: status === 500 ? 'Something went wrong on the server.' : err.message, code: err.code, ...err.extra }));
    }
  }

  const own = process.env.HTTPS_KEY && process.env.HTTPS_CERT ? { key: fs.readFileSync(process.env.HTTPS_KEY), cert: fs.readFileSync(process.env.HTTPS_CERT) } : null;
  const tls = issued ? { key: issued.key, cert: issued.cert } : own;
  const server = tls ? https.createServer(tls, handle) : http.createServer(handle);
  return { server, db, tls, league };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const envFile = path.join(root, '.env');
  if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
  const certDir = path.join(path.dirname(process.env.DB_FILE || path.join(root, 'storage', 'gainit.db')), 'certs');
  let duck = null;
  let issued = null;
  try {
    duck = duckConfig();
    if (duck) {
      const ip = await pointName(duck);
      console.log(`${duck.host} now points to this computer (${ip}).`);
      issued = await certificate(duck, certDir);
    }
  } catch (err) {
    console.log(`\nHTTPS setup failed: ${err.message}\nStarting without it. The live camera and notifications need HTTPS.\n`);
    duck = null;
  }
  const { server, db, tls, league } = createApp({ certificate: issued });
  startScheduler(db);
  const closeWeeks = () => { try { league.tick(); } catch (err) { console.error('League tick failed:', err.message); } };
  closeWeeks();
  setInterval(closeWeeks, 3600_000).unref();
  const host = process.env.HOST || '0.0.0.0';
  // With a certificate, use the standard https port so the address needs no number after it.
  let port = Number(process.env.PORT) || (issued ? 443 : 3000);
  server.on('error', (err) => {
    if (!process.env.PORT && port === 443 && ['EADDRINUSE', 'EACCES'].includes(err.code)) {
      port = 3000;
      server.listen(port, host);
    } else {
      console.error(err.code === 'EADDRINUSE' ? `Port ${port} is already in use. Is GAIN IT already running?` : err.message);
      process.exit(1);
    }
  });
  server.once('listening', () => {
    if (duck) {
      console.log(`GAIN IT running. On your iPhone, open https://${duck.host}${port === 443 ? '' : `:${port}`}`);
      keepFresh(duck, certDir, server);
    } else console.log(`GAIN IT running at ${tls ? 'https' : 'http'}://localhost:${port}`);
    const ai = aiConfig();
    console.log(ai ? `Photo recognition: ${ai.provider} (${ai.model})` : 'Photo recognition: each user can add a key in Settings');
  });
  server.listen(port, host);
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { db.close(); process.exit(0); });
}
