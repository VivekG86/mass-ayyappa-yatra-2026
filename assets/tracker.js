// Tracker page: runs on the phone in the bus, publishes its location, and lets the bus team edit times.
(function () {
  const T = window.TRIP, S = T.stops, N = S.length, Y = window.Yatra;
  const $ = (id) => document.getElementById(id);
  const err = (m) => { $('err').textContent = m || ''; };
  let progress = Y.normalize(null);
  let schedule = {};
  let board = null; // the published bus time
  const loaded = { board: false, progress: false, schedule: false };
  let timer = null, sharing = false, wakeLock = null, lastSent = null, lastTrail = null, count = 0, lastFix = null, nextAt = 0;
  const everyMs = () => parseInt($('everyMin').value, 10) * 60000;
  $('everyMin').value = localStorage.getItem('yatra-every') || '5';

  if (!window.FIREBASE_CONFIG) {
    err('Firebase is not configured yet. Fill in assets/config.js (see README) and reload.');
    $('uid').textContent = '—';
    renderEditors();
    disableAll();
    return;
  }

  const store = firebaseStore();

  store.ready((id) => {
    $('uid').textContent = id;
    $('startBtn').disabled = false;
    $('nowBtn').disabled = false;
    // publish the bus time only once all three are known, so opening this page never wipes a time set by hand
    Y.store.on('boardBy', (v) => { const first = !loaded.board; board = v; loaded.board = true; if (v && v.m) lastBoard = undefined; if (first) publishBoardBy(); });
    store.onProgress((p) => { loaded.progress = true; progress = Y.normalize(p); renderStops(); renderEditors(); publishBoardBy(); });
    store.onSchedule((s) => { loaded.schedule = true; schedule = s || {}; Y.applySchedule(S, schedule); renderEditors(); publishBoardBy(); });
    Y.store.on('stopInfo', (v) => { Y.applyStopInfo(S, v); renderStops(); renderEditors(); });
    if (localStorage.getItem('yatra-sharing') === '1') start(); // resume after a reload
  });
  store.onConnected((on) => { $('kNet').textContent = on ? 'Online' : 'Offline — updates will be sent when signal returns'; });

  // ---------- location sharing ----------
  // Not continuous: one GPS reading every few minutes (and right away when the page is opened again).
  $('startBtn').onclick = () => (sharing ? stop() : start());
  $('nowBtn').onclick = () => { err(''); readNow(true); };
  $('everyMin').onchange = () => { localStorage.setItem('yatra-every', $('everyMin').value); if (sharing) schedule_(); };

  function readNow(manual) {
    if (!('geolocation' in navigator)) { err('This browser cannot share location.'); return; }
    if (manual) $('kShare').textContent = (sharing ? 'On' : 'Off') + ' — reading GPS…';
    navigator.geolocation.getCurrentPosition((p) => onFix(p, manual), onGeoError, { enableHighAccuracy: true, maximumAge: 20000, timeout: 45000 });
  }
  function schedule_() {
    clearInterval(timer);
    timer = setInterval(() => readNow(false), everyMs());
    nextAt = Date.now() + everyMs();
  }

  function start() {
    err('');
    if (!('geolocation' in navigator)) { err('This browser cannot share location.'); return; }
    sharing = true;
    readNow(false);
    schedule_();
    localStorage.setItem('yatra-sharing', '1');
    $('startBtn').textContent = 'Stop sharing';
    $('startBtn').classList.add('stop');
    $('kShare').textContent = 'On — reading GPS…';
    keepAwake();
  }
  function stop() {
    clearInterval(timer);
    timer = null;
    sharing = false;
    nextAt = 0;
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
    if (document.visibilityState === 'visible' && sharing) { keepAwake(); readNow(false); schedule_(); }
  });

  function onGeoError(e) {
    const msg = { 1: 'Location permission denied. Allow location for this site in the browser/phone settings.', 2: 'Location unavailable right now.', 3: 'Waiting for GPS…' }[e.code];
    if (e.code === 1) { stop(); err(msg); } else $('kShare').textContent = (sharing ? 'On — ' : '') + msg;
  }

  function onFix(p, manual) {
    const c = p.coords, now = Date.now(), pos = [c.latitude, c.longitude];
    lastFix = now;
    $('kShare').textContent = sharing ? 'On' : 'Off (sent once)';
    $('kFix').textContent = new Date(now).toLocaleTimeString();
    $('kAcc').textContent = Math.round(c.accuracy) + ' m';

    const moved = lastSent ? Y.distM(lastSent.pos, pos) : Infinity;
    if (manual || !lastSent || moved > 40 || now - lastSent.t > 60000) {
      store.sendLive({
        lat: +pos[0].toFixed(6), lng: +pos[1].toFixed(6), acc: Math.round(c.accuracy),
        speed: c.speed == null ? null : +c.speed.toFixed(1), heading: c.heading == null || isNaN(c.heading) ? null : Math.round(c.heading),
      }).catch((e) => err('Send failed: ' + e.message));
      lastSent = { pos, t: now };
      $('kSent').textContent = new Date(now).toLocaleTimeString();
      $('kCount').textContent = ++count;
    }
    if (c.accuracy < 150) {
      const tMoved = lastTrail ? Y.distM(lastTrail.pos, pos) : Infinity;
      if (tMoved > 200 || (tMoved > 40 && now - lastTrail.t > 120000)) {
        store.pushTrail({ lat: +pos[0].toFixed(5), lng: +pos[1].toFixed(5) });
        lastTrail = { pos, t: now };
      }
      if (now >= Y.opensAt() && loaded.progress && sharing && !Object.keys(progress.arrived).length) { progress.arrived[0] = now; saveProgress(); }
      else if (now >= Y.opensAt() && Y.autoProgress(progress, pos, S, now)) saveProgress();
    }
  }

  // "Be back on the bus by": while the bus is parked at a stop, its departure time.
  // The app shows the countdown/alarm from this, and the push service sends reminders from it.
  // A time set or cleared by hand (m) wins while the bus stays at that stop, for up to 6 hours after it;
  // saving a new planned departure here (force) replaces it.
  let lastBoard;
  function heldByHand(cur) {
    return board && board.m && Date.now() < Math.max(board.at || 0, board.ts || 0) + 6 * 3600000
      && (String(board.i) === String(cur) || board.c === cur + '/' + Y.nextStop(progress, N));
  }
  function publishBoardBy(force) {
    if (!loaded.board || !loaded.progress || !loaded.schedule) return;
    const cur = Y.currentStop(progress, N);
    if (!force && heldByHand(cur)) { lastBoard = undefined; return; }
    const v = cur >= 0 && cur < N - 1 && S[cur].depart ? { i: cur, name: S[cur].name, at: Date.parse(S[cur].depart) } : null;
    const j = JSON.stringify(v);
    if (j === lastBoard) return;
    lastBoard = j;
    Y.store.set('boardBy', v).catch((e) => err('Could not publish the bus time: ' + e.message));
  }

  function saveProgress() {
    renderStops();
    renderEditors();
    publishBoardBy();
    return store.setProgress(progress).catch((e) => { err('Could not save stop progress: ' + e.message); throw e; });
  }

  // ---------- quick stop buttons ----------
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  function renderStops() {
    const cur = Y.currentStop(progress, N), nx = Y.nextStop(progress, N);
    if (nx === -1 && cur === -1) $('stopNow').textContent = 'Trip complete.';
    else if (cur >= 0) $('stopNow').innerHTML = `At <b>${esc(S[cur].name)}</b>. Next: ${S[cur + 1] ? esc(S[cur + 1].name) : '—'}`;
    else $('stopNow').innerHTML = `Driving to <b>${esc(S[nx].name)}</b>`;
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
      for (const [i, t] of Object.entries(progress[kind])) if (t != null && (!best || t > best.t)) best = { kind, i, t };
    if (!best || !confirm(`Undo "${best.kind}" at ${S[best.i].name}?`)) return;
    delete progress[best.kind][best.i];
    saveProgress();
  };

  // ---------- edit times ----------
  function editMsg(text, ok) {
    $('editMsg').textContent = text;
    $('editMsg').className = 'small' + (ok ? ' ok-msg' : ' warn');
    if (ok) setTimeout(() => { if ($('editMsg').textContent === text) $('editMsg').textContent = ''; }, 4000);
  }
  function saveSchedule(next, okText) {
    const cur = Y.currentStop(progress, N), before = cur >= 0 && S[cur].depart;
    schedule = next;
    Y.applySchedule(S, schedule);
    renderEditors();
    publishBoardBy(cur >= 0 && Date.parse(S[cur].depart) !== Date.parse(before));
    store.setSchedule(schedule).then(() => editMsg(okText, true)).catch((e) => editMsg('Could not save: ' + e.message));
  }

  function renderEditors() {
    // "from stop" picker for the shift tool, defaulting to the next stop not yet reached
    const nx = Y.nextStop(progress, N), cur = Y.currentStop(progress, N);
    const sel = $('shiftFrom'), keep = sel.value;
    sel.innerHTML = '';
    S.forEach((s, i) => {
      if (i === 0) return;
      const o = document.createElement('option');
      o.value = i;
      o.textContent = s.name;
      sel.appendChild(o);
    });
    sel.value = keep || String(cur >= 0 ? cur : nx > 0 ? nx : 1);

    const openNow = new Set([...document.querySelectorAll('details.ed[open]')].map((d) => d.dataset.i));
    const box = $('stopEditors');
    box.innerHTML = '';
    S.forEach((s, i) => {
      const d = document.createElement('details');
      d.className = 'ed';
      d.dataset.i = i;
      if (openNow.has(String(i))) d.open = true;
      const st = i === cur ? ['here', 'Here now'] : progress.arrived[i] != null ? ['done', 'Visited'] : i === nx ? ['', 'Next'] : ['', ''];
      const sum = document.createElement('summary');
      sum.innerHTML = `<span></span>${s.changed ? '<span class="changed">edited</span>' : ''}<span class="st ${st[0]}">${st[1]}</span>`;
      sum.firstChild.textContent = s.name;
      d.appendChild(sum);

      const body = document.createElement('div');
      body.className = 'body';
      const field = (label, key, ms, clearable) => {
        const row = document.createElement('div');
        row.className = 'f';
        row.innerHTML = `<label>${label}</label><input type="datetime-local" data-k="${key}">` + (clearable ? '<button type="button" class="clr">Clear</button>' : '<span></span>');
        row.querySelector('input').value = Y.toInput(ms, T.tz);
        if (clearable) row.querySelector('.clr').onclick = () => { row.querySelector('input').value = ''; };
        return row;
      };
      const ms = (iso) => (iso ? Date.parse(iso) : null);
      const g1 = document.createElement('div'); g1.className = 'grp'; g1.textContent = 'Actual';
      body.appendChild(g1);
      if (i > 0) body.appendChild(field('Arrived', 'arrived', progress.arrived[i], true));
      if (i < N - 1) body.appendChild(field(i === 0 ? 'Left' : 'Left', 'departed', progress.departed[i], true));
      const g2 = document.createElement('div'); g2.className = 'grp'; g2.textContent = 'Planned';
      body.appendChild(g2);
      if (s._orig ? s._orig.arrive : s.arrive) body.appendChild(field('Arrive', 'arrive', ms(s.arrive), false));
      if (s._orig ? s._orig.depart : s.depart) body.appendChild(field('Depart', 'depart', ms(s.depart), false));
      const save = document.createElement('button');
      save.type = 'button';
      save.className = 'btn primary save';
      save.textContent = 'Save ' + s.name;
      save.onclick = () => saveStop(i, body);
      body.appendChild(save);
      d.appendChild(body);
      box.appendChild(d);
    });
  }

  function saveStop(i, body) {
    const val = (k) => { const el = body.querySelector(`input[data-k="${k}"]`); return el ? { has: true, ms: Y.fromInput(el.value, T.utcOffset) } : { has: false }; };
    const a = val('arrived'), dp = val('departed'), pa = val('arrive'), pd = val('depart');
    if (a.has && dp.has && a.ms != null && dp.ms != null && dp.ms < a.ms) { editMsg('"Left" is before "Arrived". Please check the times.'); return; }
    if (pa.has && pd.has && pa.ms != null && pd.ms != null && pd.ms < pa.ms) { editMsg('Planned depart is before planned arrive. Please check the times.'); return; }
    if (dp.has && dp.ms != null && i > 0 && (a.ms == null)) { editMsg('Set "Arrived" before "Left".'); return; }

    // actual times
    const next = Y.normalize(progress);
    if (a.has) { if (a.ms == null) delete next.arrived[i]; else next.arrived[i] = a.ms; }
    if (dp.has) { if (dp.ms == null) delete next.departed[i]; else next.departed[i] = dp.ms; }
    progress = next;

    // planned times: store only what differs from the original plan
    const orig = S[i]._orig || { arrive: S[i].arrive, depart: S[i].depart };
    const o = {};
    if (pa.has && pa.ms != null && pa.ms !== Date.parse(orig.arrive)) o.arrive = pa.ms;
    if (pd.has && pd.ms != null && pd.ms !== Date.parse(orig.depart)) o.depart = pd.ms;
    const sched = Object.assign({}, cleanSchedule(schedule));
    if (Object.keys(o).length) sched[i] = o; else delete sched[i];

    saveProgress().then(() => saveSchedule(sched, 'Saved ' + S[i].name + ' ✓')).catch(() => {});
  }

  function cleanSchedule(s) {
    const r = {};
    if (s) Object.entries(s).forEach(([k, v]) => { if (v) r[k] = v; });
    return r;
  }

  $('shiftBtn').onclick = () => {
    const mins = Math.abs(parseInt($('shiftMin').value, 10) || 0) * parseInt($('shiftDir').value, 10);
    const from = parseInt($('shiftFrom').value, 10);
    if (!mins) { editMsg('Enter the number of minutes.'); return; }
    const label = `${Math.abs(mins)} min ${mins > 0 ? 'later' : 'earlier'}`;
    if (!confirm(`Move planned times ${label} for ${S[from].name} and every stop after it?`)) return;
    const sched = cleanSchedule(schedule);
    for (let i = from; i < N; i++) {
      const s = S[i], orig = s._orig || s, o = {};
      // the arrival at the "from" stop moves only if the bus hasn't arrived there yet
      if (s.arrive && !(i === from && progress.arrived[i] != null)) o.arrive = Date.parse(s.arrive) + mins * 60000;
      else if (sched[i] && sched[i].arrive != null) o.arrive = sched[i].arrive;
      if (s.depart) o.depart = Date.parse(s.depart) + mins * 60000;
      if (o.arrive === Date.parse(orig.arrive)) delete o.arrive;
      if (o.depart === Date.parse(orig.depart)) delete o.depart;
      if (Object.keys(o).length) sched[i] = o; else delete sched[i];
    }
    saveSchedule(sched, `Planned times moved ${label} ✓`);
  };
  $('resetPlanBtn').onclick = () => {
    if (!confirm('Put every planned time back to the original itinerary? Actual arrived/left times are kept.')) return;
    saveSchedule({}, 'Planned times reset to the original plan ✓');
  };

  // Countdown to the next reading, and a warning if readings stopped (screen locked, app in background).
  setInterval(() => {
    $('kNext').textContent = sharing && nextAt ? (nextAt - Date.now() > 0 ? 'in ' + Math.ceil((nextAt - Date.now()) / 60000) + ' min' : 'now') : '—';
    if (sharing && nextAt && Date.now() > nextAt) nextAt += everyMs();
    if (sharing && lastFix && Date.now() - lastFix > everyMs() * 2.5) $('kShare').textContent = 'On — no update for ' + Y.ago(lastFix).replace(' ago', '') + '. Is the page open?';
  }, 5000);

  function disableAll() {
    document.querySelectorAll('#editCard button, #editCard input, #editCard select').forEach((el) => { el.disabled = true; });
  }

  // ---------- data stores ----------
  function firebaseStore() {
    if (!firebase.apps.length) firebase.initializeApp(window.FIREBASE_CONFIG);
    const db = firebase.database();
    const ref = db.ref('trips/' + T.id);
    const TS = firebase.database.ServerValue.TIMESTAMP;
    return {
      ready(cb) {
        Y.store.ready.then(cb).catch((e) => err('Sign-in failed: ' + e.message + ' (enable Anonymous sign-in in Firebase)'));
      },
      onProgress(cb) { Y.store.on('progress', cb, () => err('Only coordinators can use this page. Open the app and enter the coordinator code.')); },
      onSchedule(cb) { Y.store.on('schedule', cb); },
      onConnected(cb) { db.ref('.info/connected').on('value', (s) => cb(!!s.val())); },
      setProgress(p) { return ref.child('progress').set(p); },
      setSchedule(s) { return ref.child('schedule').set(Object.keys(s).length ? s : null); },
      sendLive(o) { return ref.child('live').set(Object.assign(o, { ts: TS })); },
      pushTrail(o) { return ref.child('trail').push(Object.assign(o, { ts: TS })); },
    };
  }

})();
