// Workouts, saved routines and personal records. Weights are stored in kilograms.
import { tx } from './db.js';
import { HttpError, num, str, oneOf, isoDate, round } from './util.js';

export const WORKOUT_SCHEMA = `
CREATE TABLE IF NOT EXISTS workouts(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, date TEXT NOT NULL, name TEXT NOT NULL, minutes REAL NOT NULL, exercises TEXT NOT NULL, sets INTEGER NOT NULL, volume REAL NOT NULL, client_id TEXT NOT NULL, created_at INTEGER NOT NULL, UNIQUE(user_id, client_id));
CREATE INDEX IF NOT EXISTS workouts_day ON workouts(user_id, date);
CREATE TABLE IF NOT EXISTS routines(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL, exercises TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS prs(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, workout_id INTEGER NOT NULL REFERENCES workouts(id) ON DELETE CASCADE, exercise TEXT NOT NULL, value REAL NOT NULL, date TEXT NOT NULL);
`;

// A routine is a plan, so its sets may still be blank.
function parseExercises(list, { blanks = false } = {}) {
  if (!Array.isArray(list) || list.length > 40) throw new HttpError(400, 'Add up to 40 exercises.');
  return list.map((e) => {
    const name = str(e.name, 'Exercise', 60);
    if (!Array.isArray(e.sets) || !e.sets.length || e.sets.length > 20) throw new HttpError(400, `${name} needs 1 to 20 sets.`);
    return {
      name,
      // Which boxes the app shows for it: weights, bodyweight, time or cardio.
      ...(e.kind ? { kind: oneOf(e.kind, 'Exercise type', ['w', 'b', 't', 'c']) } : {}),
      // A set is weight and reps, or a length of time (holds and cardio), optionally with a distance in metres.
      sets: e.sets.map((s) => {
        const reps = Math.round(num(s.reps || 0, `${name} reps`, 0, 300));
        const kg = round(num(s.kg || 0, `${name} weight`, 0, 700), 2);
        const sec = Math.round(num(s.sec || 0, `${name} time`, 0, 36000));
        const m = Math.round(num(s.m || 0, `${name} distance`, 0, 500000));
        if (!blanks && !reps && !sec && !m) throw new HttpError(400, `${name} needs reps or a time.`);
        return { reps, kg, ...(sec ? { sec } : {}), ...(m ? { m } : {}) };
      }),
    };
  });
}

// Estimated one-rep max (Epley); bodyweight moves compare reps.
const strength = (s) => (s.kg > 0 && s.reps > 0 ? s.kg * (1 + Math.min(s.reps, 12) / 30) : 0);
export function records(exercises) {
  const out = new Map();
  for (const e of exercises) for (const s of e.sets) {
    const value = strength(s);
    if (value > (out.get(e.name) || 0)) out.set(e.name, value);
  }
  return out;
}

const out = (w) => ({ id: w.id, date: w.date, name: w.name, minutes: w.minutes, sets: w.sets, volume: w.volume, exercises: JSON.parse(w.exercises) });

export function workoutRoutes(route, db, today) {
  const own = (userId, id) => {
    const w = db.prepare('SELECT * FROM workouts WHERE id=? AND user_id=?').get(id, userId);
    if (!w) throw new HttpError(404, 'That workout no longer exists.');
    return w;
  };
  const read = (body) => {
    const exercises = parseExercises(body.exercises || []);
    // Timed sets count towards the length of the workout, so a logged run does not need the time typed twice.
    const timed = Math.floor(exercises.flatMap((e) => e.sets).reduce((s, x) => s + (x.sec || 0), 0) / 60);
    const minutes = Math.max(num(body.minutes || 0, 'Duration (minutes)', 0, 360), Math.min(360, timed));
    // One number for the whole day instead of set by set.
    const lifted = !exercises.length && body.lifted_kg ? num(body.lifted_kg, 'Total lifted', 1, 200000) : 0;
    if (!exercises.length && minutes < 1 && !lifted) throw new HttpError(400, 'Add an exercise or a duration.');
    const all = exercises.flatMap((e) => e.sets);
    return { date: isoDate(body.date), name: str(body.name, 'Workout name', 80), minutes, exercises, sets: all.length, volume: Math.round(lifted || all.reduce((s, x) => s + x.reps * x.kg, 0)) };
  };
  // A record only counts when it beats something logged earlier.
  const findRecords = (userId, workoutId, w) => {
    db.prepare('DELETE FROM prs WHERE workout_id=?').run(workoutId);
    const before = records(db.prepare('SELECT exercises FROM workouts WHERE user_id=? AND id!=? AND date<=?').all(userId, workoutId, w.date).flatMap((r) => JSON.parse(r.exercises)));
    const found = [];
    for (const [exercise, value] of records(w.exercises)) {
      if (before.get(exercise) && value > before.get(exercise) + 0.01) {
        db.prepare('INSERT INTO prs VALUES(?,?,?,?,?)').run(userId, workoutId, exercise, value, w.date);
        found.push(exercise);
      }
    }
    return found;
  };

  route('GET', '/api/workouts', ({ user }) => ({
    workouts: db.prepare('SELECT * FROM workouts WHERE user_id=? ORDER BY date DESC, id DESC LIMIT 200').all(user.id).map(out),
    routines: db.prepare('SELECT * FROM routines WHERE user_id=? ORDER BY name').all(user.id).map((r) => ({ id: r.id, name: r.name, exercises: JSON.parse(r.exercises) })),
    records: db.prepare('SELECT exercise, MAX(value) value, COUNT(*) times FROM prs WHERE user_id=? GROUP BY exercise ORDER BY exercise').all(user.id).map((r) => ({ ...r })),
  }));
  route('GET', '/api/workouts/:id', ({ user, params }) => out(own(user.id, params.id)));
  route('POST', '/api/workouts', ({ user, body }) => {
    const w = read(body);
    const clientId = str(body.client_id, 'Submission id', 64);
    const seen = db.prepare('SELECT * FROM workouts WHERE user_id=? AND client_id=?').get(user.id, clientId);
    if (seen) return { ...out(seen), records: [] };
    if (w.date > today()) throw new HttpError(400, "Workouts can't be logged for a future day.");
    const json = JSON.stringify(w.exercises);
    if (db.prepare('SELECT 1 FROM workouts WHERE user_id=? AND date=? AND exercises=? AND minutes=? AND volume=?').get(user.id, w.date, json, w.minutes, w.volume)) throw new HttpError(409, 'That exact workout is already logged for this day.');
    if (db.prepare('SELECT COUNT(*) n FROM workouts WHERE user_id=? AND date=?').get(user.id, w.date).n >= 4) throw new HttpError(429, 'Four workouts a day is the limit.');
    return tx(db, () => {
      const id = Number(db.prepare('INSERT INTO workouts(user_id,date,name,minutes,exercises,sets,volume,client_id,created_at) VALUES(?,?,?,?,?,?,?,?,?)').run(user.id, w.date, w.name, w.minutes, json, w.sets, w.volume, clientId, Date.now()).lastInsertRowid);
      const found = findRecords(user.id, id, w);
      return { ...out(own(user.id, id)), records: found };
    });
  });
  route('PUT', '/api/workouts/:id', ({ user, body, params }) => {
    const old = own(user.id, params.id);
    const w = read({ ...body, date: old.date });
    return tx(db, () => {
      db.prepare('UPDATE workouts SET name=?, minutes=?, exercises=?, sets=?, volume=? WHERE id=?').run(w.name, w.minutes, JSON.stringify(w.exercises), w.sets, w.volume, old.id);
      return { ...out(own(user.id, old.id)), records: findRecords(user.id, old.id, w) };
    });
  });
  route('DELETE', '/api/workouts/:id', ({ user, params }) => {
    db.prepare('DELETE FROM workouts WHERE id=?').run(own(user.id, params.id).id);
    return { ok: true };
  });
  route('POST', '/api/routines', ({ user, body }) => {
    const id = Number(db.prepare('INSERT INTO routines(user_id,name,exercises) VALUES(?,?,?)').run(user.id, str(body.name, 'Routine name', 80), JSON.stringify(parseExercises(body.exercises, { blanks: true }))).lastInsertRowid);
    return { id };
  });
  route('DELETE', '/api/routines/:id', ({ user, params }) => {
    db.prepare('DELETE FROM routines WHERE id=? AND user_id=?').run(params.id, user.id);
    return { ok: true };
  });
  route('GET', '/api/exercises/:name', ({ user, params }) => {
    const points = [];
    for (const w of db.prepare('SELECT date, exercises FROM workouts WHERE user_id=? ORDER BY date, id').all(user.id)) {
      const sets = JSON.parse(w.exercises).filter((e) => e.name === params.name).flatMap((e) => e.sets);
      if (!sets.length) continue;
      const total = (key) => sets.reduce((s, x) => s + (x[key] || 0), 0);
      points.push({ date: w.date, best: round(Math.max(...sets.map(strength))), top: Math.max(...sets.map((s) => s.kg)), reps: total('reps'), sec: total('sec'), m: total('m'), sets: sets.length });
    }
    return { name: params.name, points };
  });
}
