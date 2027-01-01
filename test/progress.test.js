// Private progress (photos, measurements) and the kinds of sets a workout can hold.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../src/server.js';

const jpeg = (size = 16) => `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(size - 4, 7)]).toString('base64')}`;

test('progress is private to its owner, and workouts take weights, holds and cardio', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-01-04T15:00:00Z') });
  const app = createApp({ dbFile: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gainit-progress-')), 'test.db') });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  t.after(() => { app.server.closeAllConnections(); app.server.close(); });

  const client = () => {
    let cookie = '';
    const raw = (url, { method = 'GET', body } = {}) => fetch(base + url, { method, headers: { cookie, 'x-requested-with': 'gainit', 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const call = async (url, { expect = 200, ...options } = {}) => {
      const res = await raw(url, options);
      if (res.headers.get('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
      const text = await res.text();
      assert.equal(res.status, expect, `${options.method || 'GET'} ${url} -> ${res.status} ${text.slice(0, 200)}`);
      return JSON.parse(text);
    };
    call.raw = raw;
    return call;
  };
  const post = (who, url, body, expect = 200) => who(url, { method: 'POST', body, expect });

  const boss = client();
  await post(boss, '/api/auth/register', { email: 'boss@x.co', password: 'password123', username: 'Boss' });
  const { invite } = await boss('/api/admin');
  const friend = client();
  await post(friend, '/api/auth/register', { email: 'pal@x.co', password: 'password123', username: 'Pal', invite });
  const friendId = (await friend('/api/me')).member.id;

  // Only real JPEG files, small enough, dated today or earlier.
  const photo = { image: jpeg(), thumb: jpeg(8), date: '2027-01-04', pose: 'front', note: 'week one' };
  await post(friend, '/api/photos', { ...photo, image: 'data:image/png;base64,iVBORw0KGgo=' }, 400);
  await post(friend, '/api/photos', { ...photo, image: `data:image/jpeg;base64,${Buffer.from('<svg onload=1>').toString('base64')}` }, 400);
  await post(friend, '/api/photos', { ...photo, image: jpeg(700_001) }, 413);
  await post(friend, '/api/photos', { ...photo, image: jpeg(2_000_000) }, 413);
  await post(friend, '/api/photos', { ...photo, date: '2027-01-05' }, 400);
  await post(friend, '/api/photos', { ...photo, pose: 'up' }, 400);
  const saved = await post(friend, '/api/photos', photo);

  const mine = await friend.raw(`/api/photos/${saved.id}`);
  assert.equal(mine.status, 200);
  assert.equal(mine.headers.get('content-type'), 'image/jpeg');
  assert.equal(mine.headers.get('cache-control'), 'no-store');
  assert.equal(Buffer.from(await mine.arrayBuffer()).toString('base64'), photo.image.split(',')[1]);
  assert.equal((await friend.raw(`/api/photos/${saved.id}/thumb`)).status, 200);
  assert.deepEqual((await friend('/api/photos')).photos, [{ id: saved.id, date: '2027-01-04', pose: 'front', note: 'week one' }]);

  await post(friend, '/api/measures', {}, 400);
  await post(friend, '/api/measures', { date: '2027-01-04' }, 400);
  await post(friend, '/api/measures', { date: '2027-01-04', waist: 5 }, 400);
  await post(friend, '/api/measures', { date: '2027-01-04', waist: 80 });
  await post(friend, '/api/measures', { date: '2027-01-04', arm: 35 }); // adds to the same day
  assert.deepEqual((await friend('/api/measures')).measures, [{ date: '2027-01-04', chest: null, waist: 80, hips: null, arm: 35, thigh: null }]);

  // The commissioner cannot open, list, delete or export a friend's progress.
  assert.equal((await boss.raw(`/api/photos/${saved.id}`)).status, 404);
  assert.equal((await boss.raw(`/api/photos/${saved.id}/thumb`)).status, 404);
  await boss(`/api/photos/${saved.id}`, { method: 'DELETE', expect: 404 });
  await boss('/api/measures/2027-01-04', { method: 'DELETE', expect: 404 });
  assert.deepEqual((await boss('/api/photos')).photos, []);
  assert.deepEqual((await boss('/api/measures')).measures, []);
  for (const url of [`/api/league/members/${friendId}`, '/api/admin', '/api/league', '/api/export']) {
    const seen = JSON.stringify(await boss(url));
    assert.ok(!seen.includes('week one') && !seen.includes(photo.image.split(',')[1]), url);
  }
  assert.equal((await client().raw(`/api/photos/${saved.id}`)).status, 401);
  const exported = await friend('/api/export');
  assert.equal(exported.progress_photos[0].image, photo.image);
  assert.equal(exported.measurements_cm.length, 1);

  // Weights, holds and cardio.
  const run = await post(friend, '/api/workouts', { client_id: 'r1', date: '2027-01-04', name: 'Mixed', exercises: [
    { name: 'Running', kind: 'c', sets: [{ sec: 1800, m: 5000 }] },
    { name: 'Plank', kind: 't', sets: [{ sec: 90 }] },
    { name: 'Bench press', kind: 'w', sets: [{ reps: 5, kg: 60 }] },
  ] });
  assert.equal(run.minutes, 31); // the timed sets count as the length of the workout
  assert.equal(run.volume, 300);
  assert.deepEqual(run.exercises[0], { name: 'Running', kind: 'c', sets: [{ reps: 0, kg: 0, sec: 1800, m: 5000 }] });
  await post(friend, '/api/workouts', { client_id: 'r2', date: '2027-01-04', name: 'Empty', exercises: [{ name: 'Plank', sets: [{}] }] }, 400);
  await post(friend, '/api/workouts', { client_id: 'r3', date: '2027-01-04', name: 'Odd', exercises: [{ name: 'Plank', kind: 'x', sets: [{ sec: 30 }] }] }, 400);
  await post(friend, '/api/routines', { name: 'Plan', exercises: [{ name: 'Bench press', kind: 'w', sets: [{}, {}] }, { name: 'Running', kind: 'c', sets: [{}] }] });
  assert.equal((await friend('/api/workouts')).routines[0].exercises.length, 2);
  assert.equal((await friend('/api/exercises/Running')).points[0].m, 5000);
  assert.equal((await friend('/api/exercises/Plank')).points[0].sec, 90);

  // There is a limit per person, and deleting removes the file.
  const insert = app.db.prepare("INSERT INTO photos(user_id,date,pose,image,thumb,bytes,created_at) SELECT user_id,date,pose,image,thumb,bytes,created_at FROM photos WHERE id=?");
  for (let i = 1; i < 100; i += 1) insert.run(saved.id);
  await post(friend, '/api/photos', photo, 429);

  // A full set of big photos comes out as one valid file, and giving up halfway upsets nothing.
  app.db.prepare('UPDATE photos SET image=randomblob(200000) WHERE id<>?').run(saved.id);
  const full = await friend('/api/export');
  assert.equal(full.progress_photos.length, 100);
  assert.equal(full.progress_photos[0].image, photo.image);
  const halfway = (await friend.raw('/api/export')).body.getReader();
  await halfway.read();
  await halfway.cancel();
  assert.equal((await friend('/api/measures')).measures.length, 1);
  await friend(`/api/photos/${saved.id}`, { method: 'DELETE' });
  assert.equal((await friend.raw(`/api/photos/${saved.id}`)).status, 404);

  // Deleting the account takes its progress with it.
  await friend('/api/account', { method: 'DELETE', body: { password: 'password123' } });
  assert.equal(app.db.prepare('SELECT COUNT(*) n FROM photos').get().n, 0);
  assert.equal(app.db.prepare('SELECT COUNT(*) n FROM measures').get().n, 0);
});
