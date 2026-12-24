// Free push service for the yatra app (Cloudflare Workers free plan, no credit card).
//  • Phones register here when someone taps "Turn on" under Bus time → stored in KV.
//  • Every minute (cron) it reads trips/<TRIP_ID>/boardBy from Firebase and, 15 min before,
//    5 min before and at the bus time, sends a notification to every registered phone. After the bus time it
//    repeats every minute (REPEAT times) to phones that are not on the bus yet: a phone says so with POST /aboard
//    ("I'm already on the bus"), and coordinators' attendance ticks do the same for the ticked swamis' phones.
//  • Coordinators can send "Please return to the bus now" at any time (POST /send with ADMIN_KEY).
//  • Help alerts: the app writes a nameless trips/<TRIP_ID>/helpPing/{id} = {ts} and calls POST /help;
//    this sends "A swami needs help" to every phone (once per alert). The cron also checks, in case that call was lost.
// Standard Web Push (RFC 8030/8291/8292): works with Chrome/Android, Safari/iPhone (installed app), Firefox, Edge.
//
// The database is readable only with a trip code, so the worker signs in like a phone: an anonymous Firebase
// user that has entered the swami code (secret JOIN_CODE; update it if the coordinators change the code).
// Settings (wrangler.toml [vars] + secrets): FIREBASE_DB_URL, FIREBASE_API_KEY, TRIP_ID, TZ, VAPID_PUBLIC, VAPID_SUBJECT, JOIN_CODE,
// secrets VAPID_PRIVATE_JWK and ADMIN_KEY, KV namespace SUBS, optional service binding SELF (to itself).

const REMIND = [15, 5, 0];
const REPEAT = 10; // extra notifications after the bus time, one a minute
const NEAR = 30 * 60000; // "on the bus" still counts if the time moves by up to this much
const BATCH = 40; // stays under the free plan's 50 outgoing requests per run; bigger groups are split via SELF

export default {
  async fetch(req, env, ctx) {
    if (req.method === 'OPTIONS') return cors(new Response(null, { status: 204 }));
    const url = new URL(req.url);
    try {
      if (req.method === 'GET' && url.pathname === '/') return cors(text('Yatra push service is running.'));
      if (req.method !== 'POST') return cors(text('Not found', 404));
      const body = await req.json().catch(() => ({}));

      if (url.pathname === '/subscribe') {
        const sub = body.sub;
        if (!sub || typeof sub.endpoint !== 'string' || !/^https:\/\//.test(sub.endpoint) || !sub.keys || !sub.keys.p256dh || !sub.keys.auth) {
          return cors(text('Bad subscription', 400));
        }
        const clean = { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } };
        if (JSON.stringify(clean).length > 900) return cors(text('Subscription too large', 400));
        // the phone's sign-in, checked with Firebase, so a coordinator can reach this phone's swamis by name
        const uid = body.token ? await uidOf(env, String(body.token)) : null;
        if (uid) clean.uid = uid;
        const id = 'sub:' + (await sha(sub.endpoint));
        const old = await env.SUBS.getWithMetadata(id);
        if (!uid && old.metadata && old.metadata.uid) clean.uid = old.metadata.uid; // keep a link made earlier
        if (!old.metadata || JSON.stringify(old.metadata) !== JSON.stringify(clean)) await env.SUBS.put(id, String(Date.now()), { metadata: clean });
        return cors(json200({ ok: true, linked: !!uid }));
      }
      if (url.pathname === '/unsubscribe') {
        if (typeof body.endpoint === 'string') await env.SUBS.delete('sub:' + (await sha(body.endpoint)));
        return cors(text('ok'));
      }

      if (url.pathname === '/aboard') { // {i, at, on} + the phone's own endpoint, or uids (coordinators only)
        const i = String(body.i == null ? '' : body.i).slice(0, 40), at = Number(body.at);
        if (!i || !Number.isFinite(at)) return cors(text('Bad request', 400));
        const mark = (id, on) => (on
          ? env.SUBS.put('on:' + id, '1', { expirationTtl: 43200, metadata: { i, at } })
          : env.SUBS.delete('on:' + id));
        if (typeof body.endpoint === 'string') { // only a registered phone knows its own address
          const id = 'sub:' + (await sha(body.endpoint));
          if ((await env.SUBS.get(id)) == null) return cors(text('Not registered', 404));
          await mark(id, !!body.on);
          return cors(json200({ ok: true }));
        }
        if (!(await isCoord(env, body))) return cors(text('Coordinators only', 403));
        const list = Object.entries(body.uids || {}).filter(([u]) => /^[\w-]{10,64}$/.test(u)).slice(0, 40);
        await Promise.all(list.map(([u, on]) => mark('uid:' + u, !!on)));
        return cors(json200({ ok: true, phones: list.length }));
      }

      if (url.pathname === '/help') { // anyone may call it; it only sends if a fresh help ping really exists
        const r = await sendHelp(env, String(body.id || ''), Date.now());
        return cors(json200(r));
      }

      // ----- coordinators only: the ADMIN_KEY (bus phone) or the sign-in of a phone that entered the coordinator code -----
      if (!(await isCoord(env, body))) return cors(text('Coordinators only', 403));
      if (url.pathname === '/count') {
        const subs = await listSubs(env);
        return cors(json200({ phones: subs.length }));
      }
      if (url.pathname === '/reach') { // which sign-ins can get notifications (no addresses leave the worker)
        const subs = await listSubs(env), uids = {};
        subs.forEach((x) => { if (x.uid) uids[x.uid] = (uids[x.uid] || 0) + 1; });
        return cors(json200({ phones: subs.length, uids }));
      }
      if (url.pathname === '/send') { // everyone, or only the phones of the given sign-ins
        // the bus phone's "call everyone back" (sent with the ADMIN_KEY) is a bus alert
        if (body.key && (await isOff(env, 'bus'))) return cors(text('Bus alerts are switched off. Turn them on in the Notification tab first.', 409));
        const title = String(body.title || '🚌 Please return to the bus').slice(0, 80);
        const msg = String(body.body || 'The bus is about to leave. Please come back now 🙏').slice(0, 240);
        const stamp = Date.now();
        const payload = { kind: 'msg', title, body: msg, alarm: body.alarm !== false, tag: 'call-' + stamp, key: 'call-' + stamp, url: './' };
        if (Array.isArray(body.uids)) {
          const want = new Set(body.uids.map(String).slice(0, 200));
          const subs = (await listSubs(env)).filter((x) => x.uid && want.has(x.uid));
          const r = await sendBatch(env, subs.slice(0, 45), payload, 900);
          return cors(json200({ ...r, phones: subs.length }));
        }
        const r = await sendAll(env, payload, 900);
        return cors(json200(r));
      }
      if (url.pathname === '/fanout') { // internal: one batch of a large send
        return json200(await sendBatch(env, body.subs || [], body.payload, body.ttl));
      }
      return cors(text('Not found', 404));
    } catch (e) {
      return cors(text('Error: ' + e.message, 500));
    }
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(Promise.all([checkBoardBy(env, event.scheduledTime), checkHelp(env, event.scheduledTime)]));
  },
};

// ---------- the coordinators' master switches ----------
async function isOff(env, k) { // 'sos' or 'bus'; if the switch cannot be read, alerts stay on
  try {
    const r = await dbGet(env, 'settings/' + k);
    return r.ok && (await r.json()) === false;
  } catch (e) { return false; }
}

// ---------- the minute-by-minute check ----------
async function checkBoardBy(env, now) {
  const r = await dbGet(env, 'boardBy');
  if (!r.ok) return;
  const bb = await r.json();
  if (!bb || typeof bb.at !== 'number') return;
  const time = new Date(bb.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: env.TZ || 'America/New_York' });
  const where = bb.name || 'this stop';
  for (const m of REMIND) {
    const t = bb.at - m * 60000;
    // cron runs once a minute, so exactly one run falls in [t, t + 60s)
    if (now < t || now >= t + 60000) continue;
    if (await isOff(env, 'bus')) return;
    const payload = m
      ? { title: `⏰ ${m} minutes to bus time`, body: `The bus leaves ${where} at ${time}. Please start walking back to the bus.`, alarm: false }
      : { title: '🚌 Time to return to the bus!', body: `The bus leaves ${where} at ${time}. Please come back now 🙏 (Already on the bus? Ignore this.)`, alarm: true };
    payload.tag = `board-${bb.i}-${bb.at}-${m}`;
    payload.key = `${bb.i}-${bb.at}-${m}`;
    await sendTo(env, await notAboard(env, bb), payload, m ? 600 : 900);
    return;
  }
  // after the bus time: once a minute, until the phone is on the bus, or the time is cleared or moved
  const n = Math.floor((now - bb.at) / 60000);
  if (n < 1 || n > REPEAT || (await isOff(env, 'bus'))) return;
  await sendTo(env, await notAboard(env, bb), {
    title: '🚌 Please return to the bus now!',
    body: `The bus time at ${where} was ${time}. Already on the bus? Open this and tap “On the bus” to stop these reminders.`,
    alarm: true, tag: `board-${bb.i}-${bb.at}-0-r${n}`, key: `${bb.i}-${bb.at}-0`,
  }, 60); // short life: a phone that was offline does not get them all at once
}
async function notAboard(env, bb) {
  const [subs, marks] = await Promise.all([listSubs(env), listKeys(env, 'on:')]);
  const on = new Set(marks.filter((x) => String(x.i) === String(bb.i) && Math.abs(x.at - bb.at) <= NEAR).map((x) => x.id.slice(3)));
  return subs.filter((s) => !on.has(s.id) && !(s.uid && on.has('uid:' + s.uid)));
}

// ---------- reading the database as a joined phone ----------
async function dbGet(env, path, query) {
  const url = (tok) => `${env.FIREBASE_DB_URL.replace(/\/$/, '')}/trips/${env.TRIP_ID}/${path}.json?auth=${tok}${query ? '&' + query : ''}`;
  let r = await fetch(url(await idToken(env)));
  if (r.status === 401) r = await fetch(url(await idToken(env, true))); // token or code changed: sign in again
  return r;
}
async function idToken(env, fresh) {
  const saved = fresh ? null : JSON.parse((await env.SUBS.get('auth')) || 'null');
  if (saved && saved.exp > Date.now() + 120000) return saved.idToken;
  const key = env.FIREBASE_API_KEY;
  const post = (u, b) => fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then((x) => (x.ok ? x.json() : null));
  let a = null;
  if (saved && saved.refreshToken) { // renew the hourly token
    const t = await post(`https://securetoken.googleapis.com/v1/token?key=${key}`, { grant_type: 'refresh_token', refresh_token: saved.refreshToken });
    if (t) a = { idToken: t.id_token, refreshToken: t.refresh_token, uid: t.user_id, exp: Date.now() + t.expires_in * 1000 };
  }
  if (!a) { // new anonymous user, then enter the swami code
    const t = await post(`https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${key}`, { returnSecureToken: true });
    if (!t) throw new Error('Firebase sign-in failed');
    a = { idToken: t.idToken, refreshToken: t.refreshToken, uid: t.localId, exp: Date.now() + t.expiresIn * 1000 };
    await fetch(`${env.FIREBASE_DB_URL.replace(/\/$/, '')}/trips/${env.TRIP_ID}/members/${a.uid}.json?auth=${a.idToken}`,
      { method: 'PUT', body: JSON.stringify(String(env.JOIN_CODE || '').toUpperCase()) });
  }
  await env.SUBS.put('auth', JSON.stringify(a));
  return a.idToken;
}

// ---------- help alerts ----------
const HELP_FRESH = 10 * 60000; // only alerts from the last 10 minutes are sent
async function sendHelp(env, id, now) {
  if (!/^[-\w]{10,40}$/.test(id)) return { sent: 0, why: 'bad id' };
  if (await env.SUBS.get('help:' + id)) return { sent: 0, why: 'already sent' };
  const r = await dbGet(env, `helpPing/${id}`);
  const ping = r.ok ? await r.json() : null;
  if (!ping || typeof ping.ts !== 'number' || now - ping.ts > HELP_FRESH || ping.ts - now > 60000) return { sent: 0, why: 'no fresh alert' };
  if (await isOff(env, 'sos')) return { sent: 0, why: 'switched off' };
  await env.SUBS.put('help:' + id, String(now), { expirationTtl: 86400 });
  return sendAll(env, {
    kind: 'help', title: '🆘 A swami needs help', body: 'Open the yatra app to see who needs help and where.',
    alarm: true, tag: 'help-' + id, key: 'help-' + id, url: './#help',
  }, 900);
}
async function checkHelp(env, now) {
  const q = `orderBy=%22ts%22&startAt=${now - HELP_FRESH}`;
  const r = await dbGet(env, 'helpPing', q);
  if (!r.ok) return;
  const pings = (await r.json()) || {};
  for (const id of Object.keys(pings)) await sendHelp(env, id, now);
}

// ---------- sending ----------
const listSubs = (env) => listKeys(env, 'sub:');
async function listKeys(env, prefix) {
  const out = [];
  let cursor;
  do {
    const page = await env.SUBS.list({ prefix, cursor });
    page.keys.forEach((k) => { if (k.metadata) out.push({ id: k.name, ...k.metadata }); });
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  return out;
}

const sendAll = async (env, payload, ttl) => sendTo(env, await listSubs(env), payload, ttl);
async function sendTo(env, subs, payload, ttl) {
  if (subs.length <= BATCH || !env.SELF) return sendBatch(env, subs, payload, ttl);
  const parts = [];
  for (let i = 0; i < subs.length; i += BATCH) parts.push(subs.slice(i, i + BATCH));
  const results = await Promise.all(parts.map((p) => env.SELF.fetch('https://self/fanout', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ key: env.ADMIN_KEY, subs: p, payload, ttl }),
  }).then((r) => r.json()).catch(() => ({ sent: 0, failed: p.length, removed: 0 }))));
  return results.reduce((a, b) => ({ sent: a.sent + b.sent, failed: a.failed + b.failed, removed: a.removed + b.removed }), { sent: 0, failed: 0, removed: 0 });
}

async function sendBatch(env, subs, payload, ttl) {
  let sent = 0, failed = 0, removed = 0;
  await Promise.all(subs.map(async (s) => {
    try {
      const res = await pushOne(env, s, JSON.stringify(payload), ttl || 600);
      if (res.status === 404 || res.status === 410) { await env.SUBS.delete(s.id); removed++; } // phone unsubscribed
      else if (res.ok) sent++;
      else failed++;
    } catch (e) { failed++; }
  }));
  return { sent, failed, removed };
}

async function pushOne(env, sub, text, ttl) {
  const body = await encrypt(sub, text);
  return fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: await vapid(sub.endpoint, env),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: String(ttl),
      Urgency: 'high',
    },
    body,
  });
}

// ---------- Web Push crypto (WebCrypto only, no libraries) ----------
const enc = (s) => new TextEncoder().encode(s);
function concat(...arrs) {
  const out = new Uint8Array(arrs.reduce((n, a) => n + a.length, 0));
  let o = 0;
  arrs.forEach((a) => { out.set(a, o); o += a.length; });
  return out;
}
function b64uDecode(s) {
  const p = s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4);
  return Uint8Array.from(atob(p), (c) => c.charCodeAt(0));
}
function b64u(bytes) {
  let s = '';
  bytes.forEach((b) => { s += String.fromCharCode(b); });
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
async function hkdf(salt, ikm, info, len) {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, len * 8));
}

// RFC 8291 message encryption with the aes128gcm content coding (RFC 8188), one record.
async function encrypt(sub, text) {
  const uaPublic = b64uDecode(sub.keys.p256dh);
  const authSecret = b64uDecode(sub.keys.auth);
  const local = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', local.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, local.privateKey, 256));

  const ikm = await hkdf(authSecret, shared, concat(enc('WebPush: info\0'), uaPublic, asPublic), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc('Content-Encoding: nonce\0'), 12);

  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, concat(enc(text), new Uint8Array([2]))));
  const header = new Uint8Array(21 + asPublic.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096);
  header[20] = asPublic.length;
  header.set(asPublic, 21);
  return concat(header, cipher);
}

// RFC 8292 VAPID: a short signed token that proves the notifications come from this service.
async function vapid(endpoint, env) {
  const head = b64u(enc(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64u(enc(JSON.stringify({
    aud: new URL(endpoint).origin,
    exp: Math.floor(Date.now() / 1000) + 12 * 3600,
    sub: env.VAPID_SUBJECT,
  })));
  const jwk = JSON.parse(env.VAPID_PRIVATE_JWK);
  const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, d: jwk.d },
    { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc(head + '.' + claims)));
  return `vapid t=${head}.${claims}.${b64u(sig)}, k=${env.VAPID_PUBLIC}`;
}

// ---------- who is asking ----------
async function uidOf(env, token) { // a Firebase sign-in token → its user id (null if not valid)
  if (!/^[\w.-]{100,4000}$/.test(token)) return null;
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${env.FIREBASE_API_KEY}`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken: token }) });
  if (!r.ok) return null;
  const u = ((await r.json()).users || [])[0];
  return u && typeof u.localId === 'string' ? u.localId : null;
}
async function isCoord(env, body) {
  if (env.ADMIN_KEY && safeEqual(String(body.key || ''), env.ADMIN_KEY)) return true;
  const token = String(body.token || '');
  if (!/^[\w.-]{100,4000}$/.test(token)) return false;
  // the database itself decides: the phone sign-in lists, readable only by coordinators
  const r = await fetch(`${env.FIREBASE_DB_URL.replace(/\/$/, '')}/trips/${env.TRIP_ID}/claims.json?shallow=true&auth=${token}`);
  return r.ok;
}

// ---------- small helpers ----------
async function sha(s) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', enc(s)));
  return [...h.slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
const text = (t, status) => new Response(t, { status: status || 200, headers: { 'content-type': 'text/plain' } });
const json200 = (o) => new Response(JSON.stringify(o), { headers: { 'content-type': 'application/json' } });
function cors(res) {
  res.headers.set('Access-Control-Allow-Origin', '*');
  res.headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.headers.set('Access-Control-Allow-Headers', 'content-type');
  return res;
}
