// Where the app starts: what the device needs before there is a table, then the lobby
// (src/ui/lobby.ts), which hands over to the chrome (src/app.ts) once somebody sits down.
// A table screen (`?display=1#room=…`, src/ui/display.ts) is asked nothing and goes straight in.

import { DEFAULT_RELAYS } from './net';

// Keep bottom-anchored UI above the on-screen keyboard (iOS overlays it instead of resizing the page).
const vv = window.visualViewport;
if (vv) {
  // (Only when the page is not zoomed: a zoomed viewport is smaller too, but that is not a keyboard.)
  const fit = () => { if (Math.abs(vv.scale - 1) < 0.01) document.documentElement.style.setProperty('--kb', `${Math.max(0, innerHeight - vv.height - vv.offsetTop)}px`); };
  vv.addEventListener('resize', fit);
  vv.addEventListener('scroll', fit);
}

// iOS ignores CSS that forbids pinch-zooming the page; a pinch that starts on a
// panel would zoom the whole app instead of the table. Refuse it.
for (const type of ['gesturestart', 'gesturechange']) document.addEventListener(type, (e) => e.preventDefault(), { passive: false });

// Installable, and opens offline.
if (import.meta.env.PROD && 'serviceWorker' in navigator) void navigator.serviceWorker.register('./sw.js').catch(() => {});

const query = new URLSearchParams(location.search), hash = new URLSearchParams(location.hash.slice(1));
const room = hash.get('room')?.trim() ?? '';
if (query.get('display') === '1' && room.length >= 6) {
  let stored: string[] | null = null;
  try { stored = JSON.parse(localStorage.getItem('cottontale:relays') ?? 'null'); } catch { /* none kept */ }
  const relays = (hash.get('relays')?.split(',') ?? stored ?? DEFAULT_RELAYS).filter((r) => /^wss?:\/\//.test(r));
  void import('./app').then((m) => m.play('', room, relays, '', { display: true }));
} else {
  void import('./ui/lobby').then((m) => m.mountLobby());
  void import('./app'); // on its way while a name is typed
}
