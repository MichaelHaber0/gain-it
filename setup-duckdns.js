// Asks for your DuckDNS name and token on this computer and saves them to .env.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const envFile = process.env.ENV_FILE || path.join(path.dirname(fileURLToPath(import.meta.url)), '.env');
const rl = readline.createInterface({ input: process.stdin });
const lines = rl[Symbol.asyncIterator]();
const ask = async (question) => {
  process.stdout.write(question);
  return ((await lines.next()).value || '').trim();
};
const stop = (message) => { console.log(`\n${message}`); process.exit(1); };

const name = (await ask('DuckDNS name (press Enter for gainit): ') || 'gainit').toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/\.duckdns\.org$/, '');
if (!/^[a-z0-9-]+$/.test(name)) stop('That name is not valid. Nothing was saved.');
const token = await ask('Token from duckdns.org (paste it, then press Enter): ');
if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(token)) stop("That doesn't look like a DuckDNS token. Nothing was saved.");
console.log("\nThe free certificate comes from Let's Encrypt. Their terms: https://letsencrypt.org/repository/");
if ((await ask('Type yes to agree: ')).toLowerCase() !== 'yes') stop('Nothing was saved.');
rl.close();

const kept = fs.existsSync(envFile) ? fs.readFileSync(envFile, 'utf8').split(/\r?\n/).filter((line) => !/^\s*(DUCKDNS_DOMAIN|DUCKDNS_TOKEN|ACME_AGREE)\s*=/.test(line)) : [];
while (kept.length && !kept.at(-1)) kept.pop();
fs.writeFileSync(envFile, [...kept, `DUCKDNS_DOMAIN=${name}`, `DUCKDNS_TOKEN=${token}`, 'ACME_AGREE=yes', ''].join('\n'), { mode: 0o600 });
console.log(`\nSaved. Your address will be https://${name}.duckdns.org`);
