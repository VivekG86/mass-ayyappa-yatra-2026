// Tracker page: runs on the phone in the van and publishes its location to Firebase.
(function () {
  const T = window.TRIP, S = T.stops, N = S.length, Y = window.Yatra;
  const $ = (id) => document.getElementById(id);
  const err = (m) => { $('err').textContent = m || ''; };

  if (!window.FIREBASE_CONFIG) {
    err('Firebase is not configured yet. Fill in assets/config.js (see README) and reload.');
    $('uid').textContent = '—';
    return;
  }
  if (!('geolocation' in navigator)) { err('This browser cannot share location.'); return; }

  firebase.initializeApp(window.FIREBASE_CONFIG);
  const db = firebase.database();
  const ref = db.ref('trips/' + T.id);
  const TS = firebase.database.ServerValue.TIMESTAMP;

  let progress = Y.normalize(null);
  let watchId = null, wakeLock = null, lastSent = null, lastTrail = null, count = 0, lastFix = null;

  firebase.auth().signInAnonymously().catch((e) => err('Sign-in failed: ' + e.message + ' (enable Anonymous sign-in in Firebase)'));
  firebase.auth().onAuthStateChanged((u) => {
    if (!u) return;
    $('uid').textContent = u.uid;
    $('startBtn').disabled = false;
    ref.child('progress').on('value', (s) => { progress = Y.normalize(s.val()); renderStops(); },
      (e) => err('Cannot read trip data: ' + e.message));
    if (localStorage.getItem('yatra-sharing') === '1') start(); // resume after a reload
  });
  db.ref('.info/connected').on('value', (s) => { $('kNet').textContent = s.val() ? 'Online' : 'Offline — updates will be sent when signal returns'; });

  $('startBtn').onclick = () => (watchId == null ? start() : stop());

  function start() {
    err('');
    watchId = navigator.geolocation.watchPosition(onFix, onGeoError, { enableHighAccuracy: true, maximumAge: 5000, timeout: 60000 });
    localStorage.setItem('yatra-sharing', '1');
    $('startBtn').textContent = 'Stop sharing';
    $('startBtn').classList.add('stop');
    $('kShare').textContent = 'On — waiting for GPS…';
    if (!Object.keys(progress.arrived).length) {
      progress.arrived[0] = Date.now();
      saveProgress();
    }
    keepAwake();
  }
  function stop() {
    if (watchId != null) navigator.geolocation.clearWatch(watchId);
    watchId = null;
    localStorage.removeItem('yatra-sharing');
    $('startBtn').textContent = 'Start sharing location';
    $('startBtn').classList.remove('stop');
    $('kShare').textContent = 'Off';
    if (wakeLock) wakeLock.release().catch(() => {});
    wakeLock = null;
  }

  async function keepAwake() {
    if (!('wakeLock' in navigator)) { $('kWake').textContent = 'Not supported — set Auto-Lock to Never'; return; }
    try {
      wakeLock = await navigator.wakeLock.request('screen');
      $('kWake').textContent = 'Screen kept on';
      wakeLock.addEventListener('release', () => { $('kWake').textContent = 'Released'; });
    } catch (e) { $('kWake').textContent = 'Could not keep screen on — set Auto-Lock to Never'; }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && watchId != null) keepAwake();
  });

  function onGeoError(e) {
    const msg = { 1: 'Location permission denied. Allow location for this site in the browser/phone settings.', 2: 'Location unavailable right now.', 3: 'Waiting for GPS…' }[e.code];
    if (e.code === 1) { stop(); err(msg); } else $('kShare').textContent = 'On — ' + msg;
  }

  function onFix(p) {
    const c = p.coords, now = Date.now(), pos = [c.latitude, c.longitude];
    lastFix = now;
    $('kShare').textContent = 'On';
    $('kFix').textContent = new Date(now).toLocaleTimeString();
    $('kAcc').textContent = Math.round(c.accuracy) + ' m';

    const moved = lastSent ? Y.distM(lastSent.pos, pos) : Infinity;
    if (!lastSent || moved > 40 || now - lastSent.t > 20000) {
      ref.child('live').set({
        lat: +pos[0].toFixed(6), lng: +pos[1].toFixed(6), acc: Math.round(c.accuracy),
        speed: c.speed == null ? null : +c.speed.toFixed(1), heading: c.heading == null || isNaN(c.heading) ? null : Math.round(c.heading),
        ts: TS,
      }).catch((e) => err('Send failed: ' + e.message));
      lastSent = { pos, t: now };
      $('kSent').textContent = new Date(now).toLocaleTimeString();
      $('kCount').textContent = ++count;
    }
    if (c.accuracy < 150) {
      const tMoved = lastTrail ? Y.distM(lastTrail.pos, pos) : Infinity;
      if (tMoved > 300 || (tMoved > 40 && now - lastTrail.t > 120000)) {
        ref.child('trail').push({ lat: +pos[0].toFixed(5), lng: +pos[1].toFixed(5), ts: TS });
        lastTrail = { pos, t: now };
      }
      if (Y.autoProgress(progress, pos, S, now)) saveProgress();
    }
  }

  function saveProgress() {
    ref.child('progress').set(progress).catch((e) => err('Could not save stop progress: ' + e.message));
    renderStops();
  }

  function renderStops() {
    const cur = Y.currentStop(progress, N), nx = Y.nextStop(progress, N);
    if (nx === -1 && cur === -1) $('stopNow').textContent = 'Trip complete.';
    else if (cur >= 0) $('stopNow').innerHTML = `At <b>${S[cur].name}</b>. Next: ${S[cur + 1] ? S[cur + 1].name : '—'}`;
    else $('stopNow').innerHTML = `Driving to <b>${S[nx].name}</b>`;
    $('arriveBtn').disabled = cur >= 0 || nx === -1;
    $('departBtn').disabled = cur < 0 || cur === N - 1;
    $('arriveBtn').textContent = nx >= 0 && cur < 0 ? 'Arrived at ' + S[nx].name : 'Mark arrived';
    $('departBtn').textContent = cur >= 0 ? 'Left ' + S[cur].name : 'Mark departed';
  }
  $('arriveBtn').onclick = () => {
    const nx = Y.nextStop(progress, N);
    if (nx >= 0) { progress.arrived[nx] = Date.now(); saveProgress(); }
  };
  $('departBtn').onclick = () => {
    const cur = Y.currentStop(progress, N);
    if (cur >= 0) { progress.departed[cur] = Date.now(); saveProgress(); }
  };
  $('undoBtn').onclick = () => {
    let best = null;
    for (const kind of ['arrived', 'departed'])
      for (const [i, t] of Object.entries(progress[kind])) if (!best || t > best.t) best = { kind, i, t };
    if (!best || !confirm(`Undo "${best.kind}" at ${S[best.i].name}?`)) return;
    delete progress[best.kind][best.i];
    saveProgress();
  };

  // Warn if the phone stops delivering fixes (screen locked, app backgrounded).
  setInterval(() => {
    if (watchId != null && lastFix && Date.now() - lastFix > 90000) $('kShare').textContent = 'On — no GPS fix for ' + Y.ago(lastFix).replace(' ago', '') + '. Is the page in front?';
  }, 15000);
})();
