// Service worker: lets the app open with weak or no signal, and shows bus-time notifications.
const VERSION = 'yatra-v36';
const SHELL = [
  './', 'index.html', 'tracker.html', 'paused.html', 'manifest.webmanifest',
  'assets/app.css', 'assets/config.js', 'assets/itinerary.js', 'assets/route.js', 'assets/common.js',
  'assets/onetab.js', 'assets/viewer.js', 'assets/store.js', 'assets/social.js', 'assets/app.js', 'assets/match.js', 'assets/crew.js', 'assets/bustime.js', 'assets/help.js', 'assets/rooms.js', 'assets/notify.js',
  'assets/tracker.js', 'assets/coord.js', 'assets/icons/icon-192.png', 'assets/icons/icon-512.png',
];
const CDN = [
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js',
  'https://www.gstatic.com/firebasejs/10.12.2/firebase-app-compat.js',
  'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth-compat.js',
  'https://www.gstatic.com/firebasejs/10.12.2/firebase-database-compat.js',
];
const TILES = 'yatra-tiles';
const STATE = 'yatra-state'; // "I'm already on the bus", written by bustime.js
const MAX_TILES = 600;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => Promise.all([
    c.addAll(SHELL),
    ...CDN.map((u) => c.add(new Request(u, { mode: 'cors' })).catch(() => {})),
  ])).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION && k !== TILES && k !== STATE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Live data (Firebase, push service) always goes to the network.
  if (/firebaseio\.com|firebasedatabase\.app|googleapis\.com|workers\.dev/.test(url.host)) return;

  if (url.host.endsWith('tile.openstreetmap.org')) { e.respondWith(tile(req)); return; }
  if (url.origin === location.origin) {
    // Our own files: newest from the network when possible, saved copy when offline.
    e.respondWith(fetch(req, { cache: 'no-cache' }).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then((r) => r || caches.match('index.html'))));
    return;
  }
  if (CDN.includes(req.url)) e.respondWith(caches.match(req).then((r) => r || fetch(req)));
});

// Map tiles the phone has already shown are kept (up to MAX_TILES) so the map still draws offline.
async function tile(req) {
  const c = await caches.open(TILES);
  const hit = await c.match(req);
  if (hit) return hit;
  try {
    const res = await fetch(req);
    if (res.ok || res.type === 'opaque') {
      await c.put(req, res.clone());
      const keys = await c.keys();
      if (keys.length > MAX_TILES) await Promise.all(keys.slice(0, keys.length - MAX_TILES).map((k) => c.delete(k)));
    }
    return res;
  } catch (err) {
    return new Response('', { status: 504 });
  }
}

// ---------- notifications ----------
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { body: e.data && e.data.text() }; }
  const title = d.title || 'Ayyappa Yatra';
  const opts = {
    body: d.body || 'Please return to the bus.',
    tag: d.tag || 'yatra',
    renotify: true,
    requireInteraction: !!d.alarm,
    vibrate: d.alarm ? [800, 300, 800, 300, 800, 300, 1500] : [300, 150, 300],
    icon: 'assets/icons/icon-192.png',
    badge: 'assets/icons/badge-96.png',
    data: { url: d.url || (d.kind === 'help' ? './#help' : './#bus') },
  };
  e.waitUntil(Promise.all([
    onBus(d.key).then((on) => {
      if (on) { // phones require every push to show something, so show a quiet note instead of the alarm
        opts.body = 'You are marked on the bus ✓ Nothing to do.';
        opts.requireInteraction = false; opts.renotify = false; opts.silent = true; delete opts.vibrate;
      }
      return self.registration.showNotification(on ? '🚌 Bus time' : title, opts);
    }),
    // if the app is open, let it ring its own alarm too
    self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      .then((cs) => cs.forEach((c) => c.postMessage({ type: 'push', kind: d.kind, title, body: opts.body, alarm: !!d.alarm, key: d.key }))),
  ]));
});

// did this phone say "I'm already on the bus" for this bus-time reminder? key = place-time-minutes
async function onBus(key) {
  try {
    const m = /^(.+)-(\d+)-(0|5|15)$/.exec(key || '');
    if (!m) return false;
    const r = await (await caches.open(STATE)).match('onbus');
    const v = r && (await r.json());
    return !!v && String(v.i) === m[1] && Math.abs(v.at - Number(m[2])) <= 30 * 60000;
  } catch (err) { return false; }
}

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || './';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => {
    const c = cs.find((x) => new URL(x.url).pathname.endsWith('/') || x.url.includes('index.html'));
    if (c) { c.navigate(new URL(url, self.registration.scope).href).catch(() => {}); return c.focus(); }
    return self.clients.openWindow(url);
  }));
});
