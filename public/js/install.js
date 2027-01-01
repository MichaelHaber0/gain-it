// The first thing a phone visitor sees: how to put the app on the Home Screen.
import { h } from './core.js';

const KEY = 'gi-skip-install';

export function installScreen(view) {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const android = /Android/.test(ua);
  const installed = navigator.standalone || window.matchMedia('(display-mode: standalone)').matches;
  let skipped = false;
  try { skipped = sessionStorage.getItem(KEY) === '1'; } catch { /* private mode */ }
  if ((!ios && !android) || installed || skipped) return Promise.resolve();
  const steps = ios
    ? [['Tap Share', 'The square with an arrow. If you don’t see it, tap ••• first.'], ['Tap “Add to Home Screen”', 'Scroll down the list to find it.'], ['Tap Add', 'Then open GAIN IT from your Home Screen and sign in there.']]
    : [['Tap the ⋮ menu', 'Top right of your browser.'], ['Tap “Add to Home screen”', 'It may say “Install app”.'], ['Open GAIN IT', 'Use the new icon and sign in there.']];
  return new Promise((done) => view.replaceChildren(h('div', { class: 'auth install', 'data-install': true },
    h('img', { class: 'logo', src: '/icons/icon-192.png', alt: '' }),
    h('div', { class: 'center' }, h('h1', null, 'Add GAIN IT to your Home Screen'), h('p', { class: 'muted' }, 'It takes 10 seconds and works like a normal app.')),
    h('ol', { class: 'steps' }, steps.map(([title, text]) => h('li', null, h('b', null, title), h('span', { class: 'muted' }, text)))),
    ios && h('p', { class: 'small muted center' }, 'Opened this from another app? Open it in Safari first.'),
    h('button', { class: 'btn plain', type: 'button', onclick: () => { try { sessionStorage.setItem(KEY, '1'); } catch { /* private mode */ } done(); } }, 'Continue in the browser'))));
}
