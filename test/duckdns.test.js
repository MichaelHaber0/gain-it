// DuckDNS HTTPS. The last test needs Let's Encrypt's local test server:
//   go install github.com/letsencrypt/pebble/v2/cmd/{pebble,pebble-challtestsrv}@latest
//   PEBBLE_BIN=~/go/bin PEBBLE_SRC=<pebble module folder> npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { duckConfig, pickAddress, pointName } from '../src/duckdns.js';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const TOKEN = '11111111-2222-3333-4444-555555555555';

function mockDuck(onTxt = async () => {}) {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    const q = Object.fromEntries(new URL(req.url, 'http://x').searchParams);
    calls.push(q);
    if (q.token !== TOKEN) return res.end('KO');
    if (q.txt !== undefined) await onTxt(q);
    return res.end('OK');
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, calls, url: `http://127.0.0.1:${server.address().port}` })));
}

test('settings are read, tidied and checked', () => {
  assert.equal(duckConfig({}), null);
  const cfg = duckConfig({ DUCKDNS_DOMAIN: 'https://GainIt.duckdns.org/', DUCKDNS_TOKEN: TOKEN, ACME_AGREE: 'yes' });
  assert.equal(cfg.host, 'gainit.duckdns.org');
  assert.match(cfg.directory, /acme-v02\.api\.letsencrypt\.org/);
  assert.throws(() => duckConfig({ DUCKDNS_DOMAIN: 'gainit', ACME_AGREE: 'yes' }), /token/);
  assert.throws(() => duckConfig({ DUCKDNS_DOMAIN: 'gainit', DUCKDNS_TOKEN: TOKEN }), /terms/);
});

test('the home network address is picked, not virtual or public ones', () => {
  const v4 = (address) => [{ family: 'IPv4', internal: false, address }];
  const list = { 'vEthernet (WSL)': v4('172.20.0.1'), Ethernet: v4('10.0.0.8'), 'Wi-Fi': v4('192.168.1.20'), Tailscale: v4('100.64.0.2') };
  assert.equal(pickAddress('192.168.1.33', list), '192.168.1.33');
  assert.equal(pickAddress('100.64.0.2', list), '192.168.1.20');
  assert.equal(pickAddress(null, { 'Wi-Fi': v4('203.0.113.7') }), null);
});

test('the name is pointed at this computer, and a wrong token is reported', async () => {
  const duck = await mockDuck();
  const env = { DUCKDNS_DOMAIN: 'gainit', DUCKDNS_TOKEN: TOKEN, ACME_AGREE: 'yes', DUCKDNS_URL: duck.url, DUCKDNS_IP: '192.168.1.20' };
  assert.equal(await pointName(duckConfig(env)), '192.168.1.20');
  assert.deepEqual(duck.calls[0], { domains: 'gainit', token: TOKEN, ip: '192.168.1.20' });
  await assert.rejects(pointName(duckConfig({ ...env, DUCKDNS_TOKEN: 'wrong' })), (err) => /refused/.test(err.message) && !err.message.includes('wrong'));
  duck.server.close();
});

test('setup saves the answers to .env and keeps other settings', () => {
  const envFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gi-env-')), '.env');
  fs.writeFileSync(envFile, 'PORT=8443\nDUCKDNS_TOKEN=old\n');
  const run = (input) => spawnSync('node', ['setup-duckdns.js'], { cwd: root, env: { ...process.env, ENV_FILE: envFile }, input, encoding: 'utf8' });
  assert.equal(run('\nnot-a-token\n').status, 1);
  assert.equal(run(`\n${TOKEN}\nno\n`).status, 1);
  assert.match(fs.readFileSync(envFile, 'utf8'), /DUCKDNS_TOKEN=old/);
  const ok = run(`\n${TOKEN}\nyes\n`);
  assert.equal(ok.status, 0);
  assert.match(ok.stdout, /https:\/\/gainit\.duckdns\.org/);
  assert.equal(fs.readFileSync(envFile, 'utf8'), `PORT=8443\nDUCKDNS_DOMAIN=gainit\nDUCKDNS_TOKEN=${TOKEN}\nACME_AGREE=yes\n`);
});

const { PEBBLE_BIN, PEBBLE_SRC } = process.env;

test('the server gets a certificate and serves the app over https', { skip: !(PEBBLE_BIN && PEBBLE_SRC) && 'Pebble not set up', timeout: 90000 }, async (t) => {
  const children = [];
  t.after(() => children.forEach((c) => c.kill()));
  const start = (cmd, args, opts, ready) => new Promise((resolve, reject) => {
    const child = spawn(cmd, args, opts);
    children.push(child);
    let out = '';
    const read = (chunk) => { out += chunk; if (ready.test(out)) resolve({ child, out: () => out }); };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    child.on('exit', (code) => reject(new Error(`${cmd} stopped (${code}): ${out}`)));
  });
  await start(path.join(PEBBLE_BIN, 'pebble-challtestsrv'), ['-defaultIPv6', '', '-dnsserver', '127.0.0.1:8053', '-http01', '', '-https01', '', '-tlsalpn01', '', '-doh', ''], {}, /Starting management server/);
  await start(path.join(PEBBLE_BIN, 'pebble'), ['-config', 'test/config/pebble-config.json', '-dnsserver', '127.0.0.1:8053'], { cwd: PEBBLE_SRC, env: { ...process.env, PEBBLE_VA_NOSLEEP: '1' } }, /ACME directory available/);
  const duck = await mockDuck(async (q) => {
    const host = '_acme-challenge.gainit.duckdns.org.';
    await fetch(`http://127.0.0.1:8055/${q.clear ? 'clear-txt' : 'set-txt'}`, { method: 'POST', body: JSON.stringify({ host, value: q.txt }) });
  });
  t.after(() => duck.server.close());

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gi-https-'));
  const env = {
    ...process.env, NODE_EXTRA_CA_CERTS: path.join(PEBBLE_SRC, 'test/certs/pebble.minica.pem'),
    DB_FILE: path.join(dir, 'app.db'), PORT: '8444', HOST: '127.0.0.1',
    DUCKDNS_DOMAIN: 'gainit', DUCKDNS_TOKEN: TOKEN, ACME_AGREE: 'yes', DUCKDNS_URL: duck.url, DUCKDNS_IP: '192.168.1.20',
    DUCKDNS_WAIT: '1', ACME_DIRECTORY: 'https://localhost:14000/dir',
  };
  for (const k of Object.keys(env)) if (/^(https?|all)_proxy$/i.test(k)) delete env[k];
  const boot = () => start('node', ['--disable-warning=ExperimentalWarning', 'src/server.js'], { cwd: root, env }, /On your iPhone, open \S+|HTTPS setup failed[\s\S]*running at/);

  const app = await boot();
  assert.match(app.out(), /open https:\/\/gainit\.duckdns\.org:8444/);
  assert.ok(!app.out().includes(TOKEN), 'the token is never printed');
  assert.ok(duck.calls.some((q) => q.ip === '192.168.1.20'));
  assert.ok(duck.calls.some((q) => q.txt && q.clear === 'true'), 'the DNS record is cleaned up');

  // Trust the test authority's root, then check the certificate really is for this name.
  const get = (url, options) => new Promise((resolve, reject) => {
    const req = https.request(url, options, (res) => { let body = ''; res.on('data', (c) => { body += c; }); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body })); });
    req.on('error', reject);
    req.end(options.body);
  });
  const ca = (await get('https://localhost:15000/roots/0', { ca: fs.readFileSync(env.NODE_EXTRA_CA_CERTS) })).body;
  const secure = { ca, servername: 'gainit.duckdns.org', agent: false };
  const signUp = await get('https://127.0.0.1:8444/api/auth/register', {
    ...secure, method: 'POST', headers: { host: 'gainit.duckdns.org', 'content-type': 'application/json', 'x-requested-with': 'gainit' },
    body: JSON.stringify({ email: 'me@example.test', password: 'testpass-123' }),
  });
  assert.ok(signUp.status < 300, signUp.body);
  assert.match(signUp.headers['set-cookie'][0], /Secure/);

  // Restarting reuses the saved certificate instead of asking for a new one.
  app.child.removeAllListeners('exit');
  app.child.kill();
  await new Promise((resolve) => setTimeout(resolve, 500));
  const before = duck.calls.filter((q) => q.txt).length;
  const again = await boot();
  assert.match(again.out(), /open https:/);
  assert.equal(duck.calls.filter((q) => q.txt).length, before);
});
