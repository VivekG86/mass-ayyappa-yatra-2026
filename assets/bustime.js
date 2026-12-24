// Bus time: "be back on the bus by …" countdown, alarm sound, and phone notifications (web push).
// The bus phone (tracker.html) publishes trips/<id>/boardBy = {i, name, at} while the bus is parked at a stop.
// Coordinators can change or clear it by hand ({…, m: 1}; at 0 = cleared), see setReturn in crew.js.
// The free push worker (push-worker/) reads the same value every minute and sends the reminders
// 15 min before, 5 min before and at the time, so phones get them even when locked.
(function () {
  const T = window.TRIP, S = T.stops, N = S.length, Y = window.Yatra, store = Y.store;
  const PUSH = window.PUSH_CONFIG || {};
  const $ = (id) => document.getElementById(id);
  const esc = (t) => String(t == null ? '' : t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const t12 = (ms) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: T.tz });
  const REMIND = [15, 5]; // minutes before; plus the alarm at the time itself

  let bb = null; // {i, name, at}
  try { bb = JSON.parse(localStorage.getItem('yatra-boardBy-' + store.mode)); } catch (e) { /* none */ }
  store.on('boardBy', (v) => {
    bb = v;
    localStorage.setItem('yatra-boardBy-' + store.mode, JSON.stringify(v));
    if (last && last.bus && !$('alarm').hidden && (!active() || bb.at !== last.at)) stopAlarm(); // cleared or moved while ringing
    if (!active()) closeNotes();
    render();
  });
  let progress = Y.normalize(null);
  store.on('progress', (p) => { progress = Y.normalize(p); render(); });
  // planned-time edits are applied to the stops by viewer.js; the list refreshes every minute
  const busOn = () => Y.crew.isOn('bus'); // the coordinators' master switch
  Y.crew.onChange(() => {
    render();
    if (!busOn() && last && last.bus && !$('alarm').hidden) stopAlarm(); // switched off while ringing
  });

  const active = () => bb && bb.at && Date.now() < bb.at + 30 * 60000;
  const crew = () => Y.crew.state;
  const myPids = () => crew().mine.filter((p) => crew().people[p]);
  const allAboard = () => {
    const a = (crew().att || {})[bb.i] || {};
    const m = myPids();
    return m.length > 0 && m.every((p) => a[p] > bb.at - 12 * 3600000); // ticks from an earlier day don't count
  };
  // "I'm already on the bus": quiets this phone for this stop. It stays on if the time moves a little
  // (up to 30 minutes); a very different time rings again. Kept on this phone only; attendance stays with the coordinators.
  const ONBUS = 'yatra-onbus', NEAR = 30 * 60000;
  let onBus = null; // {i, at}
  try { onBus = JSON.parse(localStorage.getItem(ONBUS)); } catch (e) { /* none */ }
  const saidAboard = () => !!(bb && onBus && String(onBus.i) === String(bb.i) && Math.abs(bb.at - onBus.at) <= NEAR);
  const aboard = () => saidAboard() || allAboard();
  const onBusLabel = () => (myPids().length > 1 ? 'We are all on the bus' : 'I’m already on the bus');
  // tell the push service, so it stops (or resumes) repeating to this phone while it is locked
  let tellT = null;
  function tellAboard(v, on, tries) {
    clearTimeout(tellT);
    if (!v || !PUSH.url || localStorage.getItem('yatra-push') !== '1' || !('serviceWorker' in navigator)) return;
    navigator.serviceWorker.ready.then((r) => r.pushManager.getSubscription())
      .then((s) => s && api('/aboard', { endpoint: s.endpoint, i: v.i, at: v.at, on }))
      .catch(() => { if (tries > 1) tellT = setTimeout(() => tellAboard(v, on, tries - 1), 15000); }); // weak signal: try again
  }
  // coordinators: a tick in Attendance stops the reminders on that swami's phone too (once everyone using it is ticked)
  const ticked = new Set();
  let tickT = null;
  Y.busTick = (place, pid) => {
    if (!PUSH.url || !active() || String(place) !== String(bb.i)) return;
    Object.entries(crew().claimsAll || {}).forEach(([uid, c]) => { if (c && c[pid]) ticked.add(uid); });
    clearTimeout(tickT);
    tickT = setTimeout(async () => { // a few ticks in a row go together
      if (!active()) { ticked.clear(); return; }
      const a = (crew().att || {})[bb.i] || {}, uids = {};
      [...ticked].slice(0, 40).forEach((uid) => {
        ticked.delete(uid);
        const mine = Object.keys(crew().claimsAll[uid] || {}).filter((p) => crew().people[p] && Y.crew.linkFits(crew().profiles[uid], p, crew().people));
        if (mine.length) uids[uid] = mine.every((p) => a[p]);
      });
      if (Object.keys(uids).length) api('/aboard', { token: await Y.signInToken(), uids, i: String(bb.i), at: bb.at }).catch(() => {});
    }, 1500);
  };
  function setOnBus(yes) {
    tellAboard(yes && bb ? { i: String(bb.i), at: bb.at } : onBus, yes, 8);
    onBus = yes && bb ? { i: String(bb.i), at: bb.at } : null;
    localStorage.setItem(ONBUS, JSON.stringify(onBus));
    if (window.caches) { // the service worker reads this, so a reminder that arrives later stays quiet
      caches.open('yatra-state').then((c) => c.put('onbus', new Response(JSON.stringify(onBus)))).catch(() => {});
    }
    if (yes) {
      clearTimeout(snoozeT);
      stopAlarm();
      closeNotes();
      Y.toast('✓ On the bus — this phone will not ring for this stop', 5000);
    }
    render();
  }
  function closeNotes() { // bus-time notifications still showing on this phone
    if (!('serviceWorker' in navigator)) return;
    navigator.serviceWorker.getRegistration().then((r) => (r && r.getNotifications ? r.getNotifications() : []))
      .then((ns) => ns.forEach((n) => { if (/^board-/.test(n.tag)) n.close(); })).catch(() => {});
  }
  function left(ms) {
    if (ms <= 0) return '0:00';
    const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
    if (h >= 24) return `${Math.floor(h / 24)}d ${h % 24}h`;
    return h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}:${String(s % 60).padStart(2, '0')}`;
  }
  const level = (ms) => (ms <= 0 ? 'late' : ms <= 5 * 60000 ? 'red' : ms <= 15 * 60000 ? 'amber' : 'green');

  // ---------- screens ----------
  function render() {
    const card = $('boardCard'), main = $('boardMain');
    if (!active()) {
      card.className = 'card board';
      main.innerHTML = `<div class="label">Bus time</div><div class="bt-none">No return time right now</div>
        <p class="small">When the bus parks at a stop, the time to be back on the bus shows here with a countdown. The alarm rings when it is time.</p>`;
    } else {
      const ms = bb.at - Date.now();
      const on = aboard();
      card.className = 'card board ' + (on ? 'green' : level(ms));
      main.innerHTML = `<div class="label">Be back on the bus by</div>
        <div class="bt-time">${t12(bb.at)}</div>
        <div class="bt-stop">at ${esc(bb.name || (S[bb.i] && S[bb.i].name) || '')}</div>
        <div class="bt-count" ${on ? '' : 'id="btCount"'}>${on ? '✓ On the bus' : ms > 0 ? left(ms) : 'Time’s up — please return now!'}</div>
        ${ms > 0 && !on ? '<div class="small">left</div>' : ''}
        ${busOn() ? '' : '<div class="small">🔕 Bus alerts are switched off by the coordinators. This phone will not ring.</div>'}
        ${allAboard() ? '<div class="aboard">✓ The coordinators have marked you on the bus</div>'
          : on ? '<div class="small">This phone will not ring for this stop.</div><button type="button" class="btn onbus" data-onbus="0">I’m not on the bus</button>'
            : `<button type="button" class="btn primary onbus" data-onbus="1">✅ ${onBusLabel()}</button>`}`;
    }
    renderCtl();
    renderBar();
    renderPush();
    renderInstall();
  }
  $('boardMain').addEventListener('click', (e) => {
    const b = e.target.closest('[data-onbus]');
    if (b) setOnBus(b.dataset.onbus === '1');
  });

  // coordinators: change or clear the return time right here (Attendance has the same, per place)
  const ctlIn = $('bcTime');
  function renderCtl() {
    $('boardCtl').hidden = !(crew().admin && active());
    if (document.activeElement !== ctlIn && !ctlIn.dataset.touched && active()) {
      ctlIn.value = new Date(bb.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: T.tz });
    }
  }
  ctlIn.oninput = () => { ctlIn.dataset.touched = '1'; };
  $('bcSet').onclick = () => {
    const at = Y.crew.returnMs(ctlIn.value);
    if (at == null) { Y.toast('Pick a time first'); return; }
    delete ctlIn.dataset.touched;
    Y.crew.setReturn(bb.i, bb.name, at);
  };
  document.querySelectorAll('[data-more]').forEach((b) => (b.onclick = () => {
    delete ctlIn.dataset.touched;
    Y.crew.setReturn(bb.i, bb.name, Math.ceil(Math.max(bb.at, Date.now()) / 60000) * 60000 + b.dataset.more * 60000);
  }));
  $('bcClear').onclick = () => { delete ctlIn.dataset.touched; Y.crew.clearReturn(); };

  function renderBar() {
    const bar = $('boardBar');
    if (!active() || aboard()) { bar.hidden = true; return; }
    const ms = bb.at - Date.now();
    bar.hidden = false;
    bar.className = 'board-bar ' + level(ms);
    $('boardBarOn').textContent = '✓ On the bus';
    $('boardBarText').innerHTML = ms > 0
      ? `⏰ Back on the bus by <b>${t12(bb.at)}</b> · ${left(ms)} left`
      : `🚌 <b>Time to return to the bus!</b> (${t12(bb.at)})`;
  }
  $('boardBarText').onclick = () => Y.showView('bus');
  $('boardBarOn').onclick = () => setOnBus(true); // the bar's buttons stay in place while its text updates

  // ---------- sound ----------
  // Sounds are built in the browser (no files to download) and "unlocked" on the first tap,
  // because phones only let a page make sound after the user has touched it.
  function wav(parts, seconds) {
    const rate = 22050, n = Math.floor(rate * seconds), buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
    const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
    w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true);
    v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    w(36, 'data'); v.setUint32(40, n * 2, true);
    for (let k = 0; k < n; k++) {
      const t = k / rate, p = parts.find((x) => t >= x[0] && t < x[1]);
      let s = 0;
      if (p) {
        const env = Math.min(1, (t - p[0]) * 80, (p[1] - t) * 80);
        s = Math.max(-1, Math.min(1, Math.sin(2 * Math.PI * p[2] * t) * 1.6)) * 0.9 * env; // slightly clipped = louder
      }
      v.setInt16(44 + k * 2, s * 32767, true);
    }
    return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
  }
  const alarmSnd = new Audio(wav([[0, 0.18, 988], [0.26, 0.44, 988], [0.52, 0.7, 988], [0.78, 1.25, 1319]], 1.7));
  alarmSnd.loop = true;
  const chimeSnd = new Audio(wav([[0, 0.22, 880], [0.3, 0.7, 1175]], 0.9));
  let unlocked = false;
  function unlock() {
    if (unlocked) return;
    if (navigator.audioSession) { try { navigator.audioSession.type = 'playback'; } catch (e) { /* older phones */ } }
    Promise.all([alarmSnd, chimeSnd].map((a) => {
      a.muted = true;
      return a.play().then(() => { a.pause(); a.currentTime = 0; a.muted = false; });
    })).then(() => { unlocked = true; renderSoundHint(); }).catch(() => {});
  }
  ['pointerdown', 'keydown', 'touchend'].forEach((ev) => document.addEventListener(ev, unlock, { capture: true, passive: true }));
  // ---------- vibration, screen flash and flashlight while an alarm rings ----------
  // Vibration: Android only (iPhones do not let web apps vibrate). Flashlight: Android Chrome only, after the swami allows the camera once.
  const torchOn = () => localStorage.getItem('yatra-torch') === 'on';
  const torchPossible = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) && /Android/i.test(navigator.userAgent);
  let buzzT = null, torch = null, torchT = null;
  async function openTorch() {
    const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } } });
    const track = s.getVideoTracks()[0];
    const caps = track && track.getCapabilities ? track.getCapabilities() : {};
    if (!caps.torch) { s.getTracks().forEach((t) => t.stop()); throw new Error('no torch'); }
    return { s, track };
  }
  function closeTorch() {
    clearInterval(torchT); torchT = null;
    if (torch) { const t = torch; torch = null; t.track.applyConstraints({ advanced: [{ torch: false }] }).catch(() => {}).finally(() => t.s.getTracks().forEach((x) => x.stop())); }
  }
  function startEffects() {
    stopEffects();
    document.body.classList.add('ringing');
    if (navigator.vibrate) {
      const buzz = () => navigator.vibrate([700, 300, 700, 300, 700]);
      buzz(); buzzT = setInterval(buzz, 3000);
    }
    if (torchOn() && torchPossible) {
      openTorch().then((t) => {
        if (!document.body.classList.contains('ringing')) { t.s.getTracks().forEach((x) => x.stop()); return; }
        torch = t; let on = false;
        torchT = setInterval(() => { on = !on; t.track.applyConstraints({ advanced: [{ torch: on }] }).catch(() => {}); }, 400);
      }).catch(() => {});
    }
  }
  function stopEffects() {
    document.body.classList.remove('ringing');
    clearInterval(buzzT); buzzT = null;
    if (navigator.vibrate) navigator.vibrate(0);
    closeTorch();
  }
  // flashlight setting (hidden on phones that cannot do it)
  if (torchPossible) {
    $('torchRow').hidden = false;
    $('torchOn').checked = torchOn();
    $('torchOn').onchange = async () => {
      if (!$('torchOn').checked) { localStorage.setItem('yatra-torch', 'off'); $('torchHint').textContent = ''; return; }
      $('torchHint').textContent = 'Allow the camera when asked: it is used only to blink the flashlight.';
      try {
        const t = await openTorch();
        await t.track.applyConstraints({ advanced: [{ torch: true }] });
        setTimeout(() => { t.track.applyConstraints({ advanced: [{ torch: false }] }).catch(() => {}).finally(() => t.s.getTracks().forEach((x) => x.stop())); }, 600);
        localStorage.setItem('yatra-torch', 'on');
        $('torchHint').textContent = 'Flashlight will blink with the alarm ✓';
      } catch (e) {
        $('torchOn').checked = false; localStorage.setItem('yatra-torch', 'off');
        $('torchHint').textContent = 'This phone does not let the app use the flashlight. The screen will still flash.';
      }
    };
  }

  // shared with help.js, which rings the same loud sound for help alerts
  Y.sound = {
    ring() { if (!alarmOn()) return; alarmSnd.currentTime = 0; alarmSnd.play().catch(() => {}); startEffects(); },
    stop() { alarmSnd.pause(); stopEffects(); },
    unlocked: () => unlocked,
  };

  const alarmOn = () => localStorage.getItem('yatra-alarm') !== 'off';
  $('alarmOn').checked = alarmOn();
  $('alarmOn').onchange = () => {
    localStorage.setItem('yatra-alarm', $('alarmOn').checked ? 'on' : 'off');
    if (!$('alarmOn').checked) stopAlarm();
    renderSoundHint();
  };
  function renderAlarmHint() {
    $('alarmHint').innerHTML = alarmOn()
      ? 'Rings, vibrates and flashes the screen when it is time to return, while this app is open on your screen.'
      : '<b class="warn-inline">Off</b> — you will only see the countdown. Please keep it on so you don’t miss the bus.';
  }
  function renderSoundHint() {
    renderAlarmHint();
    $('soundHint').textContent = alarmOn() && !unlocked && active()
      ? 'Tap anywhere on the screen once so the alarm is allowed to ring.' : '';
  }

  let alarmStopT = null, snoozeT = null, last = null;
  const SNOOZE_MIN = 2;
  function startAlarm(title, body, test, bus) { // bus: the automatic return-time alarm
    clearTimeout(snoozeT);
    last = { title, body, test, bus, at: bb && bb.at };
    $('alarmSnooze').hidden = false;
    $('alarmOnBus').hidden = !(bus && active());
    $('alarmOnBus').textContent = '✅ ' + onBusLabel();
    $('alarmTitle').textContent = title || 'Time to return to the bus!';
    $('alarmBody').textContent = body || '';
    $('alarm').hidden = false;
    if (alarmOn()) {
      alarmSnd.currentTime = 0;
      alarmSnd.play().catch(() => {});
      startEffects();
      clearTimeout(alarmStopT);
      alarmStopT = setTimeout(() => { alarmSnd.pause(); stopEffects(); }, 3 * 60000); // stop ringing after 3 minutes
    }
  }
  function stopAlarm() {
    alarmSnd.pause();
    stopEffects();
    clearTimeout(alarmStopT);
    $('alarm').hidden = true;
  }
  function chime(text) {
    if (alarmOn()) {
      chimeSnd.currentTime = 0;
      chimeSnd.play().catch(() => {});
      if (navigator.vibrate) navigator.vibrate([300, 150, 300]);
    }
    Y.toast(text, 8000);
  }
  $('alarmOnBus').onclick = () => setOnBus(true);
  $('alarmStop').onclick = () => { clearTimeout(snoozeT); stopAlarm(); };
  // Snooze: quiet now, ring again in 2 minutes, unless the return time was cleared/changed or the coordinators marked this phone's people on the bus
  $('alarmSnooze').onclick = () => {
    stopAlarm();
    const l = last;
    clearTimeout(snoozeT);
    snoozeT = setTimeout(() => {
      if (l.bus && !(busOn() && active() && bb.at === l.at && !aboard())) return;
      startAlarm(l.title, l.body, l.test, l.bus);
    }, SNOOZE_MIN * 60000);
    Y.toast(`😴 Snoozed — the alarm rings again at ${t12(Date.now() + SNOOZE_MIN * 60000)}`, 5000);
  };
  $('testAlarm').onclick = () => {
    unlock();
    startAlarm('Test alarm 🔔', 'This is how the alarm sounds when it is time to return to the bus. Turn your volume up.', true);
  };

  // ---------- reminder timing (while the app is open) ----------
  const FIRED = 'yatra-fired';
  const fired = (() => { try { return JSON.parse(localStorage.getItem(FIRED)) || {}; } catch (e) { return {}; } })();
  function markFired(k) {
    fired[k] = Date.now();
    Object.keys(fired).forEach((x) => { if (Date.now() - fired[x] > 2 * 86400e3) delete fired[x]; });
    localStorage.setItem(FIRED, JSON.stringify(fired));
  }
  function tick() {
    const c = $('btCount');
    if (c && active()) {
      const ms = bb.at - Date.now();
      c.textContent = ms > 0 ? left(ms) : 'Time’s up — please return now!';
      const lv = 'card board ' + level(ms); // (no countdown while marked on the bus)
      if ($('boardCard').className !== lv) render();
    }
    if (active()) renderBar(); else if (!$('boardBar').hidden) render();
    if (!active() || !busOn()) return;
    const now = Date.now(), name = bb.name || S[bb.i].name;
    if (aboard()) return; // already on the bus: no need to remind
    for (const m of REMIND) {
      const t = bb.at - m * 60000, k = `${bb.i}-${bb.at}-${m}`;
      if (now >= t && now < t + 2 * 60000 && !fired[k]) {
        markFired(k);
        chime(`⏰ ${m} minutes left — please start walking back to the bus (leaves ${name} at ${t12(bb.at)})`);
      }
    }
    const k0 = `${bb.i}-${bb.at}-0`;
    if (now >= bb.at && now < bb.at + 5 * 60000 && !fired[k0]) {
      markFired(k0);
      startAlarm('Time to return to the bus!', `The bus leaves ${name} at ${t12(bb.at)}. Please come back now 🙏`, false, true);
    }
  }
  setInterval(tick, 1000);
  setInterval(render, 60000);

  // A push arriving while the app is open rings the alarm here too (the service worker passes it on).
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (e) => {
      const d = e.data || {};
      if (d.type === 'onbus') { // tapped on the notification
        onBus = d.v;
        localStorage.setItem(ONBUS, JSON.stringify(onBus));
        clearTimeout(snoozeT);
        if (last && last.bus) stopAlarm();
        render();
        return;
      }
      if (d.type !== 'push' || d.kind === 'help') return; // help alerts are rung by help.js
      if (d.key && fired[d.key]) return;
      if (d.key) markFired(d.key);
      const isBus = /-\d+-(0|5|15)$/.test(d.key || ''); // a bus-time reminder, not a coordinator's message
      if (isBus && aboard()) return;
      if (d.alarm) startAlarm(d.title, d.body, false, isBus); else chime(d.body || d.title);
    });
  }

  // ---------- phone notifications (web push) ----------
  const pwa = Y.pwa;
  const pushCapable = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  let pushOn = false;
  function renderPush() {
    const hint = $('pushHint'), btn = $('pushBtn');
    $('pushSwitch').hidden = false;
    btn.checked = pushOn;
    btn.hidden = false;
    const base = 'Bus-time reminders and help alerts — even when the phone is locked.';
    if (!PUSH.url || !PUSH.publicKey) { hint.textContent = base + ' Coordinators: set up the free push service to switch this on (see README).'; $('pushSwitch').hidden = true; }
    else if (pwa.ios && !pwa.standalone) { hint.innerHTML = 'On iPhone, first <b>install the app</b> (steps below), open it from your Home Screen, then turn this on.'; $('pushSwitch').hidden = true; }
    else if (!pushCapable) { hint.textContent = 'This browser cannot receive notifications. Try Chrome on Android or Safari on iPhone (installed app).'; $('pushSwitch').hidden = true; }
    else if (Notification.permission === 'denied') { hint.textContent = 'Notifications are blocked for this app. Allow them in your phone’s settings, then come back.'; $('pushSwitch').hidden = true; }
    else hint.innerHTML = pushOn ? 'On ✓ — bus-time reminders and help alerts reach this phone even when it is locked. At bus time they repeat every minute until you tap “On the bus”.' : base + ' <b class="warn-inline">Off</b>';
  }
  const b64 = (s) => {
    const p = '='.repeat((4 - (s.length % 4)) % 4), raw = atob((s + p).replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(raw, (c) => c.charCodeAt(0));
  };
  // the phone's Firebase sign-in, so coordinators can send to this phone's swamis by name
  Y.signInToken = () => (window.firebase && firebase.apps.length && firebase.auth().currentUser
    ? firebase.auth().currentUser.getIdToken().catch(() => null) : Promise.resolve(null));
  Y.pushApi = (path, body) => api(path, body);
  const api = (path, body) => fetch(PUSH.url.replace(/\/$/, '') + path, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  }).then((r) => { if (!r.ok) throw new Error('push service answered ' + r.status); return r; });

  async function subscribe(silent) {
    const reg = await navigator.serviceWorker.ready;
    if (!silent && (await Notification.requestPermission()) !== 'granted') { renderPush(); return; }
    const sub = (await reg.pushManager.getSubscription())
      || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(PUSH.publicKey) }));
    await api('/subscribe', { sub: sub.toJSON(), token: await Y.signInToken() });
    pushOn = true;
    localStorage.setItem('yatra-push', '1');
    renderPush();
    if (!silent) Y.toast('Notifications on ✓');
  }
  async function unsubscribe() {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) { await api('/unsubscribe', { endpoint: sub.endpoint }).catch(() => {}); await sub.unsubscribe(); }
    pushOn = false;
    localStorage.removeItem('yatra-push');
    renderPush();
  }
  Y.pushOff = () => (localStorage.getItem('yatra-push') === '1' && pushCapable ? unsubscribe() : Promise.resolve());
  $('pushBtn').onchange = () => {
    unlock();
    (pushOn ? unsubscribe() : subscribe(false)).catch((e) => { renderPush(); Y.toast('Could not change notifications: ' + e.message, 6000); });
  };
  if (pushCapable && PUSH.url && PUSH.publicKey && store.mode === 'live' && localStorage.getItem('yatra-push') === '1' && Notification.permission === 'granted') {
    store.ready.then(() => subscribe(true)).catch(() => {}); // re-register each time the app opens, in case the phone renewed it
  }

  // ---------- install card ----------
  function renderInstall() {
    const card = $('installCard');
    if (pwa.standalone) { card.hidden = true; return; }
    card.hidden = false;
    const android = /android/i.test(navigator.userAgent);
    $('installBody').innerHTML = pwa.canPrompt()
      ? '<p class="small">Put the yatra app on your Home Screen. It opens full screen, works with weak signal and can ring the bus-time alarm.</p><button type="button" class="btn primary" id="installNow">Install the app</button>'
      : pwa.ios
        ? '<ol class="steps"><li>Open this page in <b>Safari</b>.</li><li>Tap the <b>Share</b> button (square with an arrow ↑).</li><li>Choose <b>Add to Home Screen</b>, then <b>Add</b>.</li><li>Open <b>Ayyappa Yatra</b> from your Home Screen and turn on notifications here.</li></ol>'
        : android
          ? '<ol class="steps"><li>Open the browser menu <b>⋮</b>.</li><li>Tap <b>Install app</b> or <b>Add to Home screen</b>.</li></ol>'
          : '<p class="small">On a computer, use the install icon at the right end of the address bar (Chrome / Edge). Best on your phone, though.</p>';
    const b = $('installNow');
    if (b) b.onclick = () => pwa.install();
  }
  window.addEventListener('yatra:install', renderInstall);
  window.addEventListener('yatra:view', (e) => { if (e.detail === 'info' || e.detail === 'notify') render(); });

  render();
  renderSoundHint();
})();
