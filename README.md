# GAIN IT

A private fantasy fitness league (up to 16 people) on top of a nutrition and bulking tracker: weekly head-to-head matchups, divisions, playoffs, XP, badges, workouts, and calories, macros, food and drinks, barcode scanning, photo estimates, water, body weight, meals and recipes, statistics and reminders. It is a small Node.js server with its own SQLite database and an iPhone web app you add to your Home Screen. It is not an App Store app.

## Start it

1. Install [Node.js](https://nodejs.org) 22.13 or newer.
2. Windows: double-click `start.bat`. macOS/Linux: `sh start.sh`. (Or `npm ci` then `npm start`.)
3. Open <http://localhost:3000> and **create your account right away** — the first account is the commissioner. Everyone else needs the invite code from the Commissioner screen (Profile → Commissioner).

The first start needs internet to install a few packages.

## Put it on your iPhone

The app is designed for iPhone. It runs from your computer or a host, and you open it in Safari.

1. On the same Wi-Fi, open `http://YOUR-PC-ADDRESS:3000` in Safari (allow Node through the firewall when asked).
2. Tap Share, then **Add to Home Screen**. It now opens full screen with its own icon.

## HTTPS with your free DuckDNS name (recommended)

The live barcode camera and push notifications need HTTPS. With a name from <https://www.duckdns.org>:

1. Double-click `setup-duckdns.bat` (macOS/Linux: `node setup-duckdns.js`, then `npm start`). Enter the name and token on your computer, and agree to Let's Encrypt's terms. Do this once; after that use `start.bat`.
2. On the iPhone, on the same Wi-Fi, open `https://YOURNAME.duckdns.org` in Safari, then Share → **Add to Home Screen**.

At each start the app points the name at your computer's **home network** address, so the DuckDNS page will show a number like 192.168.x.x. It gets and renews a free certificate through a DNS record. No router ports are opened, and the app is not reachable from the internet. It works only on your home Wi-Fi.

If the page won't load, your router may block public names that point to home addresses ("DNS rebinding protection").

Other ways to get HTTPS: **Tailscale** (`tailscale serve 3000`, also works away from home), a **host** running the included `Dockerfile` with `/app/storage` mounted and `TRUST_PROXY=true`, or your own certificate in `HTTPS_KEY` and `HTTPS_CERT`.

## The league

- The commissioner shares the invite code, manages members and divisions, corrects scores, answers disputes and sets the season dates. Every change is recorded.
- Points are calculated on the server. The formulas are in the app (League → Scoring) and in `src/scoring.js`.
- A season is one calendar year: 48 regular weeks and 3 playoff weeks by default. A week closes on the following Tuesday. Times are America/New_York.
- Friends see totals and summaries, never the food diary.
- Google sign-in: create an OAuth client ID (web application) in Google Cloud, add `https://YOUR-SITE` as an authorized JavaScript origin and `https://YOUR-SITE/api/auth/google/redirect` as a redirect URI, then paste the ID on the Commissioner screen or set `GOOGLE_CLIENT_ID`. The ID is public; no client secret is used.
- Food and workouts are self-reported. The app limits and flags odd entries but cannot verify them.

## Keys

| Feature | Needs |
|---|---|
| Photo food recognition | Paste a Groq or Anthropic key in the app under **Settings → AI key** (also turns on Quick AI add), or set `ANTHROPIC_API_KEY` / `GROQ_API_KEY` in `.env` (paid or free tier set by the provider) |
| Barcode and branded search | Nothing. Uses Open Food Facts |
| Everyday food search | Nothing. 7,000+ USDA foods are built in |
| Push notifications | Nothing. Keys are generated on first run (needs HTTPS) |
| DuckDNS HTTPS | Your DuckDNS token, entered in `setup-duckdns.bat`. It stays on your computer and goes only to DuckDNS |

Copy `.env.example` to `.env`, fill in the key, restart. Keys are only read by the server and never sent to the browser. A key already set in your system environment is used too.

Photos are sent to the AI provider you configure when you tap "Analyze photo", and are not stored by this app.

## Your data

Everything is in `storage/gainit.db`. Back up that folder. Settings also exports JSON and CSV. When updating the app, keep `storage/` and `.env`.

There is no "forgot password" email. Keep your password somewhere safe.

## Accuracy

- Calorie, macro and water targets are estimates (Mifflin-St Jeor plus activity), not medical advice. Edit any of them.
- Photo results are estimates and are never saved until you confirm them.
- Open Food Facts is entered by volunteers. Check against the label.

## Test

`npm test` runs the server tests. `python3 test/e2e.py` runs the iPhone browser test (needs Python Playwright with WebKit and Chromium, Pillow and ffmpeg). Both use local stand-ins for Open Food Facts and the AI service.

Not covered by these tests: the live DuckDNS and Let's Encrypt services, the live Open Food Facts service, a real AI key, real Google sign-in, delivery of a push notification to a device, and a physical iPhone.

## Credits

Food nutrition data from TempoLife (tempolife.app), CC-BY-4.0 (compiled from USDA FoodData Central, SR Legacy). Branded product data from [Open Food Facts](https://openfoodfacts.org), ODbL. Barcode reading by zxing-wasm.
