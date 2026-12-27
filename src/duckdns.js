// HTTPS with a free duckdns.org name. Points the name at this computer's home network address and gets a
// Let's Encrypt certificate through a DNS record, so no router ports are opened to the internet.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import dgram from 'node:dgram';
import crypto from 'node:crypto';
import acme from 'acme-client';

const DAY = 86400000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function duckConfig(env = process.env) {
  const domain = String(env.DUCKDNS_DOMAIN || '').trim().toLowerCase();
  const token = String(env.DUCKDNS_TOKEN || '').trim();
  if (!domain && !token) return null;
  const sub = domain.replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/\.duckdns\.org$/, '');
  if (!/^[a-z0-9-]+$/.test(sub) || !token) throw new Error('Run setup-duckdns.bat again: the DuckDNS name or token is missing.');
  if (String(env.ACME_AGREE || '').trim().toLowerCase() !== 'yes') throw new Error("Run setup-duckdns.bat again and agree to Let's Encrypt's terms.");
  return {
    sub,
    host: `${sub}.duckdns.org`,
    token,
    ip: String(env.DUCKDNS_IP || '').trim() || null,
    api: env.DUCKDNS_URL || 'https://www.duckdns.org',
    directory: env.ACME_DIRECTORY || acme.directory.letsencrypt.production,
    wait: env.DUCKDNS_WAIT ? Number(env.DUCKDNS_WAIT) : 40,
  };
}

const isHome = (ip) => /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);

// The address this computer uses to reach the internet (nothing is sent to find it).
const routeAddress = () => new Promise((resolve) => {
  const socket = dgram.createSocket('udp4');
  const done = (value) => { try { socket.close(); } catch { /* already closed */ } resolve(value); };
  socket.on('error', () => done(null));
  socket.connect(53, '1.1.1.1', (err) => done(err ? null : socket.address().address));
});

export function pickAddress(route, interfaces = os.networkInterfaces()) {
  if (route && isHome(route)) return route;
  const virtual = /vethernet|virtual|vmware|vbox|wsl|docker|hyper-v|tailscale|zerotier|^br-|^veth|^utun|^tun|^tap/i;
  const rank = (ip) => (ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : 2);
  return Object.entries(interfaces)
    .filter(([name]) => !virtual.test(name))
    .flatMap(([, list]) => list)
    .filter((a) => a.family === 'IPv4' && !a.internal && isHome(a.address))
    .map((a) => a.address)
    .sort((a, b) => rank(a) - rank(b))[0] || null;
}

// The token travels in the address because that is DuckDNS's API. Never log that address.
export async function duckUpdate(cfg, params) {
  const url = new URL('/update', cfg.api);
  url.search = new URLSearchParams({ domains: cfg.sub, token: cfg.token, ...params });
  let text;
  try {
    text = await (await fetch(url, { signal: AbortSignal.timeout(20000) })).text();
  } catch {
    throw new Error("Couldn't reach DuckDNS. Check the internet connection.");
  }
  if (!text.trim().startsWith('OK')) throw new Error('DuckDNS refused the update. Check the name and token, then run setup-duckdns.bat again.');
}

export async function pointName(cfg) {
  const ip = cfg.ip || pickAddress(await routeAddress());
  if (!ip) throw new Error("Couldn't find this computer's home network address. Set DUCKDNS_IP in .env.");
  await duckUpdate(cfg, { ip });
  return ip;
}

export function readCertificate(dir, host) {
  try {
    const key = fs.readFileSync(path.join(dir, `${host}.key`));
    const cert = fs.readFileSync(path.join(dir, `${host}.crt`));
    const parsed = new crypto.X509Certificate(cert);
    if (!parsed.checkHost(host)) return null;
    return { key, cert, expires: Date.parse(parsed.validTo) };
  } catch {
    return null;
  }
}

async function orderCertificate(cfg, dir) {
  fs.mkdirSync(dir, { recursive: true });
  const accountFile = path.join(dir, 'account.key');
  if (!fs.existsSync(accountFile)) fs.writeFileSync(accountFile, await acme.crypto.createPrivateEcdsaKey(), { mode: 0o600 });
  const client = new acme.Client({ directoryUrl: cfg.directory, accountKey: fs.readFileSync(accountFile) });
  const [key, csr] = await acme.crypto.createCsr({ commonName: cfg.host }, await acme.crypto.createPrivateEcdsaKey());
  const cert = await client.auto({
    csr,
    termsOfServiceAgreed: true, // the person typed "yes" in setup-duckdns
    challengePriority: ['dns-01'],
    skipChallengeVerification: true, // home routers cache DNS; wait, then let Let's Encrypt check
    challengeCreateFn: async (authz, challenge, value) => {
      await duckUpdate(cfg, { txt: value });
      await sleep(cfg.wait * 1000);
    },
    challengeRemoveFn: async () => { await duckUpdate(cfg, { txt: 'removed', clear: 'true' }).catch(() => {}); },
  });
  fs.writeFileSync(path.join(dir, `${cfg.host}.key`), key, { mode: 0o600 });
  fs.writeFileSync(path.join(dir, `${cfg.host}.crt`), cert);
}

// Returns a certificate that is good for at least 30 days, or an older valid one if renewing fails.
export async function certificate(cfg, dir, log = console.log) {
  const saved = readCertificate(dir, cfg.host);
  if (saved && saved.expires - Date.now() > 30 * DAY) return saved;
  log(`Getting a secure certificate for ${cfg.host}. This takes about a minute…`);
  try {
    await orderCertificate(cfg, dir);
  } catch (err) {
    if (saved && saved.expires > Date.now()) {
      log(`Couldn't renew the certificate yet (${err.message}). Using the current one.`);
      return saved;
    }
    throw err;
  }
  return readCertificate(dir, cfg.host);
}

// Keeps the name pointed here if the address changes, and renews the certificate while the app runs.
export function keepFresh(cfg, dir, server, log = console.log) {
  let current = readCertificate(dir, cfg.host);
  setInterval(() => { pointName(cfg).catch((err) => log(err.message)); }, 10 * 60000).unref();
  setInterval(async () => {
    try {
      const next = await certificate(cfg, dir, log);
      if (next && next.expires !== current?.expires) {
        server.setSecureContext({ key: next.key, cert: next.cert });
        current = next;
      }
    } catch (err) {
      log(`Certificate check failed: ${err.message}`);
    }
  }, DAY / 2).unref();
}
