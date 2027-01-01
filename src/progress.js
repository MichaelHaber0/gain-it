// Private progress: photos and body measurements. Every query is scoped to the signed-in person,
// and nothing here is read by the league, the commissioner or the AI.
import { HttpError, num, str, oneOf, isoDate } from './util.js';

export const PROGRESS_SCHEMA = `
CREATE TABLE IF NOT EXISTS photos(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, date TEXT NOT NULL, pose TEXT NOT NULL, note TEXT, image BLOB NOT NULL, thumb BLOB NOT NULL, bytes INTEGER NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS photos_day ON photos(user_id, date);
CREATE TABLE IF NOT EXISTS measures(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, date TEXT NOT NULL, chest REAL, waist REAL, hips REAL, arm REAL, thigh REAL, PRIMARY KEY(user_id, date));
`;

export const PHOTO_LIMIT = 100;
const STORE_LIMIT = 350 * 1024 * 1024; // leaves room on a 500 MB disk for everything else
const MEASURES = ['chest', 'waist', 'hips', 'arm', 'thigh'];

// Only real JPEG files are kept. The app makes them from the chosen photo, which drops its location data.
function jpeg(data, max, label) {
  const found = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+=*)$/.exec(typeof data === 'string' ? data : '');
  const bytes = found && Buffer.from(found[1], 'base64');
  if (!bytes || bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) throw new HttpError(400, 'That is not a photo this app can save.');
  if (bytes.length > max) throw new HttpError(413, `${label} is too large.`);
  return bytes;
}

const measureRows = (db, userId) => db.prepare(`SELECT date, ${MEASURES.join(', ')} FROM measures WHERE user_id=? ORDER BY date`).all(userId).map((m) => ({ ...m }));

// The owner's own copy, for "Export data".
export const exportMeasures = (db, userId) => measureRows(db, userId);

// A full set of photos is tens of megabytes, so the export is written one photo at a time
// instead of being built in memory, which could take the whole server down.
export async function writeExport(res, db, userId, data) {
  const drained = () => new Promise((resolve) => {
    const done = () => { res.off('drain', done); res.off('close', done); resolve(); };
    res.on('drain', done);
    res.on('close', done);
  });
  const one = db.prepare('SELECT date, pose, note, image FROM photos WHERE id=? AND user_id=?');
  const ids = db.prepare('SELECT id FROM photos WHERE user_id=? ORDER BY date, id').all(userId);
  res.write(`${JSON.stringify(data).slice(0, -1)},"progress_photos":[`);
  let comma = '';
  for (const { id } of ids) {
    if (res.destroyed) return;
    const p = one.get(id, userId);
    if (!p) continue;
    const photo = { date: p.date, pose: p.pose, note: p.note, image: `data:image/jpeg;base64,${Buffer.from(p.image).toString('base64')}` };
    if (!res.write(comma + JSON.stringify(photo))) await drained();
    comma = ',';
  }
  res.end(']}');
}

export function progressRoutes(route, db, today) {
  const mine = (userId, id, column) => {
    const row = db.prepare(`SELECT ${column} AS value FROM photos WHERE id=? AND user_id=?`).get(id, userId);
    if (!row) throw new HttpError(404, 'That photo no longer exists.');
    return row.value;
  };
  const picture = (column) => ({ user, params, res }) => {
    const bytes = mine(user.id, params.id, column);
    res.setHeader('Content-Type', 'image/jpeg');
    return { raw: bytes };
  };
  const past = (value) => {
    const date = isoDate(value);
    if (date > today()) throw new HttpError(400, "That date hasn't happened yet.");
    return date;
  };

  route('GET', '/api/photos', ({ user }) => ({ photos: db.prepare('SELECT id, date, pose, note FROM photos WHERE user_id=? ORDER BY date, id').all(user.id).map((p) => ({ ...p })), limit: PHOTO_LIMIT }));
  route('POST', '/api/photos', ({ user, body }) => {
    const image = jpeg(body.image, 700_000, 'That photo');
    const thumb = jpeg(body.thumb, 100_000, 'The preview');
    const date = past(body.date);
    const pose = oneOf(body.pose || 'front', 'Pose', ['front', 'side', 'back']);
    const note = str(body.note, 'Note', 200, { optional: true });
    if (db.prepare('SELECT COUNT(*) n FROM photos WHERE user_id=?').get(user.id).n >= PHOTO_LIMIT) throw new HttpError(429, `You can keep ${PHOTO_LIMIT} photos. Delete one to add another.`);
    if ((db.prepare('SELECT SUM(bytes) n FROM photos').get().n || 0) + image.length + thumb.length > STORE_LIMIT) throw new HttpError(507, 'Photo storage on this server is full.');
    const id = Number(db.prepare('INSERT INTO photos(user_id,date,pose,note,image,thumb,bytes,created_at) VALUES(?,?,?,?,?,?,?,?)').run(user.id, date, pose, note, image, thumb, image.length + thumb.length, Date.now()).lastInsertRowid);
    return { id, date, pose, note };
  }, { limit: 1_200_000 });
  route('GET', '/api/photos/:id', picture('image'));
  route('GET', '/api/photos/:id/thumb', picture('thumb'));
  route('DELETE', '/api/photos/:id', ({ user, params }) => {
    db.prepare('DELETE FROM photos WHERE id=?').run(mine(user.id, params.id, 'id'));
    return { ok: true };
  });

  // Measurements are stored in centimetres, one row a day. Blank fields keep what was already there.
  route('GET', '/api/measures', ({ user }) => ({ measures: measureRows(db, user.id) }));
  route('POST', '/api/measures', ({ user, body }) => {
    const date = past(body.date);
    const values = MEASURES.map((k) => num(body[k], `${k[0].toUpperCase()}${k.slice(1)}`, 10, 300, { optional: true }));
    if (values.every((v) => v === null)) throw new HttpError(400, 'Enter at least one measurement.');
    db.prepare(`INSERT INTO measures(user_id,date,${MEASURES.join(',')}) VALUES(?,?,?,?,?,?,?) ON CONFLICT(user_id,date) DO UPDATE SET ${MEASURES.map((k) => `${k}=COALESCE(excluded.${k},${k})`).join(',')}`).run(user.id, date, ...values);
    return { ok: true };
  });
  route('DELETE', '/api/measures/:date', ({ user, params }) => {
    const res = db.prepare('DELETE FROM measures WHERE user_id=? AND date=?').run(user.id, params.date);
    if (!res.changes) throw new HttpError(404, 'Those measurements no longer exist.');
    return { ok: true };
  });
}
