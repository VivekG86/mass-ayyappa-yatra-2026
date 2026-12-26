// Service worker: lets the app open with weak or no signal, and shows bus-time notifications.
const VERSION = 'yatra-v48';
self.window = self; importScripts('assets/config.js'); // PUSH_CONFIG: where the push service is
const SHELL = [
  './', 'index.html', 'tracker.html', 'paused.html', 'manifest.webmanifest',
  'assets/app.css', 'assets/config.js', 'assets/itinerary.js', 'assets/route.js', 'assets/common.js',
  'assets/onetab.js', 'assets/viewer.js', 'assets/store.js', 'assets/social.js', 'assets/app.js', 'assets/match.js', 'assets/find.js', 'assets/crew.js', 'assets/bustime.js', 'assets/help.js', 'assets/rooms.js', 'assets/notify.js',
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
    data: { key: d.key, url: d.url || (d.kind === 'help' ? './#help' : './#bus') },
  };
  // "I'm on the bus" right on the notification (Android; iPhones show no buttons, there a tap opens the app)
  const board = BOARD.test(d.key || '');
  if (board) opts.actions = [{ action: 'onbus', title: '✅ I’m on the bus' }];
  e.waitUntil(Promise.all([
    (board ? closeBoard() : Promise.resolve()).then(() => onBus(d.key)).then((on) => {
      if (on) { // phones require every push to show something, so show a quiet note instead of the alarm
        opts.body = 'You are marked on the bus ✓ Nothing to do.';
        opts.requireInteraction = false; opts.renotify = false; opts.silent = true; delete opts.vibrate; delete opts.actions;
      }
      return self.registration.showNotification(on ? '🚌 Bus time' : title, opts);
    }),
    // if the app is open, let it ring its own alarm too
    self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      .then((cs) => cs.forEach((c) => c.postMessage({ type: 'push', kind: d.kind, title, body: opts.body, alarm: !!d.alarm, key: d.key }))),
  ]));
});

const BOARD = /^(.+)-(\d+)-(0|5|15)$/;
async function closeBoard() { // the newest bus-time reminder replaces the earlier ones
  try { (await self.registration.getNotifications()).forEach((n) => { if (/^board-/.test(n.tag)) n.close(); }); } catch (err) { /* not supported */ }
}
// tapped on the notification: remember it for this phone, tell the push service to stop, and tell the app if it is open
async function markOnBus(key) {
  const m = BOARD.exec(key || '');
  if (!m) return;
  const v = { i: m[1], at: Number(m[2]) };
  await (await caches.open(STATE)).put('onbus', new Response(JSON.stringify(v)));
  (await self.clients.matchAll({ type: 'window', includeUncontrolled: true })).forEach((c) => c.postMessage({ type: 'onbus', v }));
  await closeBoard();
  const sub = await self.registration.pushManager.getSubscription();
  if (sub) await fetch(self.PUSH_CONFIG.url.replace(/\/$/, '') + '/aboard', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ endpoint: sub.endpoint, on: true, ...v }),
  });
}
// did this phone say "I'm already on the bus" for this bus-time reminder? key = place-time-minutes
async function onBus(key) {
  try {
    const m = BOARD.exec(key || '');
    if (!m) return false;
    const r = await (await caches.open(STATE)).match('onbus');
    const v = r && (await r.json());
    return !!v && String(v.i) === m[1] && Math.abs(v.at - Number(m[2])) <= 30 * 60000;
  } catch (err) { return false; }
}

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  if (e.action === 'onbus') { e.waitUntil(markOnBus((e.notification.data || {}).key).catch(() => {})); return; }
  const url = (e.notification.data && e.notification.data.url) || './';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => {
    const c = cs.find((x) => new URL(x.url).pathname.endsWith('/') || x.url.includes('index.html'));
    if (c) { c.navigate(new URL(url, self.registration.scope).href).catch(() => {}); return c.focus(); }
    return self.clients.openWindow(url);
  }));
});
