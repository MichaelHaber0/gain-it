import * as webpush from 'web-push';

export const DEFAULT_REMINDERS = {
  days: [0, 1, 2, 3, 4, 5, 6],
  water: { on: false, start: '09:00', end: '21:00', every: 2 },
  meals: { on: false, breakfast: '08:30', lunch: '13:00', dinner: '19:00' },
  weight: { on: false, time: '07:30', weekdays: [1] },
  goals: { on: false, time: '20:30' },
};

const toMin = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

export function localNow(timezone, now = new Date()) {
  let fmt;
  const opts = { hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short' };
  try {
    fmt = new Intl.DateTimeFormat('en-US', { ...opts, timeZone: timezone || 'UTC' });
  } catch {
    fmt = new Intl.DateTimeFormat('en-US', { ...opts, timeZone: 'UTC' });
  }
  const p = Object.fromEntries(fmt.formatToParts(now).map((x) => [x.type, x.value]));
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    minutes: Number(p.hour) * 60 + Number(p.minute),
    weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday),
  };
}

// Which reminders are due now for one user, skipping anything already done. Marks them as sent.
export function dueReminders(db, userId, profile, now = new Date(), windowMin = 10) {
  const r = { ...DEFAULT_REMINDERS, ...(profile.reminders || {}) };
  const t = localNow(profile.timezone, now);
  if (!r.days.includes(t.weekday)) return [];
  const due = (slot) => t.minutes >= slot && t.minutes < slot + windowMin;
  const goals = profile.goals || {};
  const day = () => db.prepare('SELECT COALESCE(SUM(kcal*grams/100),0) kcal, COALESCE(SUM(protein*grams/100),0) protein FROM entries WHERE user_id=? AND date=?').get(userId, t.date);
  const waterMl = () => db.prepare('SELECT COALESCE(SUM(ml),0) ml FROM water WHERE user_id=? AND date=?').get(userId, t.date).ml;
  const out = [];
  const push = (key, title, body, url) => {
    const res = db.prepare('INSERT OR IGNORE INTO sent(user_id,key) VALUES(?,?)').run(userId, `${t.date}:${key}`);
    if (res.changes) out.push({ title, body, url });
  };
  if (r.water.on) {
    const step = Math.max(1, Number(r.water.every) || 2) * 60;
    for (let slot = toMin(r.water.start); slot <= toMin(r.water.end); slot += step) {
      if (due(slot) && waterMl() < (goals.water_ml || Infinity)) push(`water:${slot}`, 'Time for water', 'A glass now keeps you on target.', '#/water');
    }
  }
  if (r.meals.on) {
    for (const meal of ['breakfast', 'lunch', 'dinner']) {
      if (!r.meals[meal] || !due(toMin(r.meals[meal]))) continue;
      if (!db.prepare('SELECT 1 FROM entries WHERE user_id=? AND date=? AND meal=?').get(userId, t.date, meal)) {
        push(`meal:${meal}`, `Log your ${meal}`, 'Add what you ate while you remember it.', `#/add?meal=${meal}`);
      }
    }
  }
  if (r.weight.on && r.weight.weekdays.includes(t.weekday) && due(toMin(r.weight.time))
    && !db.prepare('SELECT 1 FROM weights WHERE user_id=? AND date=?').get(userId, t.date)) {
    push('weight', 'Weigh-in', 'Record today’s weight to keep the trend accurate.', '#/weight');
  }
  if (r.goals.on && due(toMin(r.goals.time))) {
    const d = day();
    const left = Math.round((goals.calories || 0) - d.kcal);
    const protein = Math.round((goals.protein || 0) - d.protein);
    if (left > 100 || protein > 10) {
      push('goals', 'Today’s targets', `${Math.max(0, left)} kcal and ${Math.max(0, protein)} g protein to go.`, '#/home');
    }
  }
  return out;
}

export function setupPush(db) {
  let keys;
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    keys = { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY };
  } else {
    const row = db.prepare("SELECT value FROM meta WHERE key='vapid'").get();
    keys = row ? JSON.parse(row.value) : webpush.generateVAPIDKeys();
    if (!row) db.prepare("INSERT INTO meta VALUES('vapid',?)").run(JSON.stringify(keys));
  }
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:admin@example.com', keys.publicKey, keys.privateKey);
  return keys.publicKey;
}

export async function sendPush(db, userId, payload) {
  let sent = 0;
  for (const row of db.prepare('SELECT endpoint, sub FROM push_subs WHERE user_id=?').all(userId)) {
    try {
      await webpush.sendNotification(JSON.parse(row.sub), JSON.stringify(payload), { TTL: 3600 });
      sent += 1;
    } catch (err) {
      if (err.statusCode === 404 || err.statusCode === 410) db.prepare('DELETE FROM push_subs WHERE endpoint=?').run(row.endpoint);
      else console.error('Push failed:', err.statusCode || err.message);
    }
  }
  return sent;
}

export function startScheduler(db) {
  const tick = async () => {
    const users = db.prepare('SELECT p.user_id, p.data FROM profiles p WHERE EXISTS (SELECT 1 FROM push_subs s WHERE s.user_id=p.user_id)').all();
    for (const u of users) {
      for (const msg of dueReminders(db, u.user_id, JSON.parse(u.data))) await sendPush(db, u.user_id, msg);
    }
  };
  const timer = setInterval(() => tick().catch((e) => console.error('Reminder tick failed:', e.message)), 60000);
  timer.unref();
  return timer;
}
