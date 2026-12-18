// Viewer page: map + itinerary + live van position.
(function () {
  const T = window.TRIP, S = T.stops, N = S.length, Y = window.Yatra;
  const ROUTE = window.ROUTE;
  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);
  const DEMO = params.has('demo');
  const STALE_MS = 15 * 60 * 1000; // the bus phone sends its location every few minutes, not continuously
  const AVG_MPH = 55;

  // ---------- route geometry ----------
  const cum = [0];
  for (let i = 1; i < ROUTE.length; i++) cum[i] = cum[i - 1] + Y.distMi(ROUTE[i - 1], ROUTE[i]);
  const TOTAL = cum[cum.length - 1];

  // Route index nearest each stop, walking forward so the return leg isn't confused with the outbound one.
  const stopIdx = [];
  (function () {
    let from = 0;
    S.forEach((s, i) => {
      if (i === 0) { stopIdx.push(0); return; }
      if (i === N - 1) { stopIdx.push(ROUTE.length - 1); return; }
      const p = [s.lat, s.lng];
      let best = -1, bestD = Infinity;
      for (let j = from; j < ROUTE.length; j++) {
        const d = Y.distMi(p, ROUTE[j]);
        if (d < bestD) { bestD = d; best = j; }
        else if (bestD < 1.5 && d > bestD + 3) break; // passed the closest approach
      }
      stopIdx.push(best);
      from = best;
    });
  })();

  function nearestIdx(pos, a, b) {
    let best = a, bestD = Infinity;
    for (let j = a; j <= b; j++) {
      const d = Y.distMi(pos, ROUTE[j]);
      if (d < bestD) { bestD = d; best = j; }
    }
    return { idx: best, off: bestD };
  }

  // ---------- map ----------
  const map = L.map('map', { zoomControl: true, attributionControl: true });
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '© OpenStreetMap',
  }).addTo(map);
  const routeLine = L.polyline(ROUTE, { color: '#1d1a17', weight: 4, opacity: 0.35, dashArray: '6 8' }).addTo(map);
  const trailLine = L.polyline([], { color: '#e8670c', weight: 5, opacity: 0.9 }).addTo(map);
  map.fitBounds(routeLine.getBounds(), { padding: [24, 24] });

  // Ayyappa picture for the Ayyappa temple stop: put your own image at assets/ayyappa.png.
  // Until then (or if it fails to load) a temple symbol is shown instead.
  let AYYAPPA = '🛕';
  const ayyImg = new Image();
  ayyImg.onload = () => {
    AYYAPPA = '<img src="assets/ayyappa.png" alt="Ayyappa">';
    stopMarkers.forEach((m, i) => m && S[i].final && m.setIcon(pinIcon(i, '')));
    render();
  };
  ayyImg.src = 'assets/ayyappa.png';
  const stopMarkers = S.map((s, i) => {
    if (i === N - 1) return null; // drop-off is the same place as the start
    const m = L.marker([s.lat, s.lng], { icon: pinIcon(i, ''), title: s.name, zIndexOffset: s.final ? 500 : s.temple ? 100 : 0 }).addTo(map);
    m.bindPopup(() => popupHtml(i));
    return m;
  });
  function badge(i) {
    if (i === 0) return '🚌';
    if (S[i].final) return AYYAPPA;
    if (S[i].temple) return '🛕';
    if (S[i].icon) return S[i].icon;
    if (i === N - 1) return '⌂';
    return String(i);
  }
  function pinIcon(i, cls) {
    if (S[i].final) {
      return L.divIcon({ className: '', html: `<div class="stop-pin final ${cls}">${AYYAPPA}</div><div class="final-tag">Ayyappa Temple</div>`,
        iconSize: [66, 66], iconAnchor: [33, 33] });
    }
    const extra = i === 0 ? 'start' : S[i].temple ? 'temple' : S[i].icon ? 'iconic' : '';
    const size = extra ? 34 : 26;
    return L.divIcon({ className: '', html: `<div class="stop-pin ${extra} ${cls}">${badge(i)}</div>`,
      iconSize: [size, size], iconAnchor: [size / 2, size / 2] });
  }
  function popupHtml(i) {
    const s = S[i];
    const t = [s.arrive && 'Arrive ' + Y.fmtTime(s.arrive, T.tz), s.depart && 'Depart ' + Y.fmtTime(s.depart, T.tz)].filter(Boolean).join(' · ');
    return `<b>${esc(s.name)}</b><br>${esc(s.address || s.city)}<br><small>${t}</small>` +
      (s.address ? `<br><a target="_blank" rel="noopener" href="${dirUrl(s)}">Directions</a>` : '');
  }
  function dirUrl(s) {
    return 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(s.address || `${s.lat},${s.lng}`);
  }
  function esc(t) { return String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

  const vanMarker = L.marker([0, 0], {
    icon: L.divIcon({ className: '', html: '<div class="van">🚐</div>', iconSize: [40, 40], iconAnchor: [20, 20] }),
    zIndexOffset: 1000,
  });
  // The map keeps the van in view. If a viewer pans/zooms or picks a stop, it waits a minute before re-centering.
  let pausedUntil = 0, firstFix = true;
  const pauseFollow = () => { pausedUntil = Date.now() + 60000; };
  map.on('dragstart', pauseFollow);
  map.getContainer().addEventListener('wheel', pauseFollow, { passive: true });
  map.getContainer().addEventListener('touchstart', pauseFollow, { passive: true });
  $('fitBtn').onclick = () => { pauseFollow(); map.fitBounds(routeLine.getBounds(), { padding: [24, 24] }); };

  $('shareBtn').onclick = async () => {
    const url = location.origin + location.pathname;
    try {
      if (navigator.share) await navigator.share({ title: T.title, text: 'Follow our Ayyappa Yatra live 🙏', url });
      else { await navigator.clipboard.writeText(url); $('shareBtn').textContent = 'Link copied'; setTimeout(() => ($('shareBtn').textContent = 'Share'), 2000); }
    } catch (e) { /* user cancelled */ }
  };

  // ---------- state + rendering ----------
  const state = { live: null, progress: Y.normalize(null), trail: [] };

  function render() {
    const p = state.progress, live = state.live;
    const cur = Y.currentStop(p, N), nx = Y.nextStop(p, N);
    const stale = live && Date.now() - live.ts > STALE_MS;

    // live pill
    const pill = $('livePill');
    pill.classList.toggle('live', !!live && !stale);
    pill.classList.toggle('stale', !!stale);
    $('liveText').textContent = !live ? (DEMO ? 'Demo' : 'Not live yet') : stale ? 'Last seen ' + Y.ago(live.ts) : (DEMO ? 'Demo · live' : 'Live');

    // van marker
    if (live) {
      vanMarker.setLatLng([live.lat, live.lng]).addTo(map);
      vanMarker.getElement() && vanMarker.getElement().firstChild.classList.toggle('stale', !!stale);
      if (Date.now() > pausedUntil) map.setView([live.lat, live.lng], firstFix ? 11 : map.getZoom(), { animate: !firstFix });
      firstFix = false;
    }

    // distance / ETA to next stop along the route
    let remain = null, along = null;
    if (live) {
      const pos = [live.lat, live.lng];
      if (cur >= 0) along = cum[stopIdx[cur]];
      else if (nx > 0) {
        const a = stopIdx[nx - 1], b = stopIdx[nx];
        const hit = nearestIdx(pos, Math.min(a, b), Math.max(a, b));
        remain = Math.max(0, cum[b] - cum[hit.idx]) + hit.off;
        along = cum[hit.idx];
      } else if (nx === 0) along = 0;
      else along = TOTAL;
    }
    $('tripBar').style.width = along == null ? '0%' : Math.min(100, (along / TOTAL) * 100).toFixed(1) + '%';

    // now card
    const meta = [];
    if (nx === -1 && p.arrived[N - 1]) {
      $('nowLabel').textContent = 'Completed';
      $('nowHeadline').textContent = 'Yatra complete — Swamiye Saranam! 🙏';
      meta.push(`Back in Troy at <b>${Y.fmtTime(new Date(p.arrived[N - 1]).toISOString(), T.tz)}</b>`);
    } else if (!live) {
      $('nowLabel').textContent = 'Starts ' + Y.fmtDay(S[0].depart, T.tz);
      $('nowHeadline').textContent = 'Depart ' + Y.fmtTime(S[0].depart, T.tz);
      const ms = new Date(S[0].depart) - Date.now();
      if (ms > 0) meta.push(`<b>${countdown(ms)}</b> to go`);
      meta.push(`${N - 2} stops · ~${Math.round(TOTAL)} miles`);
    } else if (cur >= 0) {
      const s = S[cur];
      $('nowLabel').textContent = cur === 0 ? 'Getting ready' : 'At a stop';
      $('nowHeadline').textContent = s.name;
      meta.push(`Since <b>${Y.fmtTime(new Date(p.arrived[cur]).toISOString(), T.tz)}</b>`);
      if (s.depart) meta.push(`Planned departure <b>${Y.fmtTime(s.depart, T.tz)}</b>`);
    } else if (nx > 0) {
      const s = S[nx];
      $('nowLabel').textContent = 'On the way to';
      $('nowHeadline').textContent = s.name;
      if (remain != null) {
        meta.push(`<b>${Math.round(remain)} mi</b> to go`);
        meta.push(`ETA <b>${etaClock(remain)}</b>`);
      }
      if (live.speed != null && live.speed >= 0) meta.push(`<b>${Math.round(live.speed * 2.237)}</b> mph`);
    }
    if (live) meta.push('Updated ' + Y.ago(live.ts));
    $('nowMeta').innerHTML = meta.map((m) => `<span>${m}</span>`).join('');

    // notice
    let note = '';
    if (DEMO) note = 'Demo mode — a simulated, sped-up drive so you can see how live tracking looks.';
    else if (!window.FIREBASE_CONFIG) note = 'Live tracking isn’t switched on yet. <a href="?demo=1">See a demo</a>.';
    else if (stale) note = 'No update for a while — the van may be in an area with weak mobile signal. The map will catch up automatically.';
    $('notice').innerHTML = note ? `<div class="notice">${note}</div>` : '';

    // markers + timeline
    S.forEach((s, i) => {
      const st = status(i, cur, nx);
      if (stopMarkers[i]) stopMarkers[i].setIcon(pinIcon(i, i === 0 ? (p.departed[0] ? 'done' : '') : st));
    });
    renderTimeline(cur, nx, remain);
  }

  function status(i, cur, nx) {
    const p = state.progress;
    if (i === cur) return 'here';
    if (p.arrived[i] != null) return 'done';
    if (i === nx && state.live) return 'next';
    return '';
  }

  function etaClock(mi) {
    return new Date(Date.now() + (mi / AVG_MPH) * 3600e3).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: T.tz });
  }
  function countdown(ms) {
    const m = Math.floor(ms / 60000), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60);
    return d ? `${d}d ${h}h` : h ? `${h}h ${m % 60}m` : `${m % 60}m`;
  }

  function renderTimeline(cur, nx, remain) {
    const p = state.progress;
    const days = {};
    S.forEach((s, i) => {
      const key = Y.fmtDay(s.arrive || s.depart, T.tz);
      (days[key] = days[key] || []).push(i);
    });
    let html = '', dayNo = 0;
    for (const [day, list] of Object.entries(days)) {
      dayNo++;
      html += `<div class="day"><h2>Day ${dayNo} · ${day}</h2>`;
      for (const i of list) {
        const s = S[i], st = status(i, cur, nx);
        const times = [s.arrive && 'Arrive ' + Y.fmtTime(s.arrive, T.tz), s.depart && 'Depart ' + Y.fmtTime(s.depart, T.tz)].filter(Boolean).join(' · ')
          + (s.changed ? '<span class="upd">updated</span>' : '');
        let line = '';
        const t = (ts) => Y.fmtTime(new Date(ts).toISOString(), T.tz);
        if (st === 'here') line = i === 0 ? '● Getting ready to leave' : `● Here now · since ${t(p.arrived[i])}`;
        else if (st === 'done') line = i === 0 ? `✓ Left at ${t(p.departed[0])}` : `✓ Visited · ${t(p.arrived[i])}` + (p.departed[i] ? `–${t(p.departed[i])}` : '');
        else if (st === 'next' && remain != null) line = `Next · ~${Math.round(remain)} mi · ETA ${etaClock(remain)}`;
        else if (st === 'next') line = 'Next stop';
        if (i === 0 && p.departed[0]) line = `✓ Left at ${t(p.departed[0])}`;
        html += `<div class="stop ${i === 0 && p.departed[0] ? 'done' : st} ${i === N - 1 ? 'last' : ''}" data-i="${i}">
          <div class="num ${S[i].final ? 'final' : S[i].temple ? 'temple' : S[i].icon ? 'iconic' : ''} ${i === 0 ? 'start' : ''}">${badge(i)}</div>
          <div>
            <div class="name">${esc(s.name)}${s.final ? ' <span class="final-chip">Ayyappa Temple</span>' : ''}</div>
            <div class="city">${esc(s.city)}${s.address ? `<a class="dir" target="_blank" rel="noopener" href="${dirUrl(s)}" onclick="event.stopPropagation()">Directions ↗</a>` : ''}</div>
            <div class="times">${times}</div>
            ${s.note ? `<div class="note">${esc(s.note)}</div>` : ''}
            ${line ? `<div class="status">${line}</div>` : ''}
          </div></div>`;
      }
      html += '</div>';
    }
    $('timeline').innerHTML = html;
  }
  $('timeline').addEventListener('click', (e) => {
    const el = e.target.closest('.stop');
    if (!el) return;
    const i = +el.dataset.i, s = S[i];
    pauseFollow();
    map.setView([s.lat, s.lng], 14);
    const m = stopMarkers[i] || stopMarkers[0];
    m && m.openPopup();
    if (window.innerWidth <= 820) window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  function setTrail(points) {
    state.trail = points;
    trailLine.setLatLngs(points);
  }

  // ---------- data sources ----------
  if (DEMO) startDemo();
  else if (window.FIREBASE_CONFIG && window.firebase) startFirebase();
  render();
  setInterval(render, 30000); // refresh "x min ago" and countdowns

  function startFirebase() {
    firebase.initializeApp(window.FIREBASE_CONFIG);
    const ref = firebase.database().ref('trips/' + T.id);
    ref.child('live').on('value', (snap) => { state.live = snap.val(); render(); });
    ref.child('progress').on('value', (snap) => { state.progress = Y.normalize(snap.val()); render(); });
    ref.child('schedule').on('value', (snap) => { Y.applySchedule(S, snap.val()); render(); });
    ref.child('trail').limitToLast(4000).on('child_added', (snap) => {
      const v = snap.val();
      state.trail.push([v.lat, v.lng]);
      trailLine.addLatLng([v.lat, v.lng]);
    });
    firebase.database().ref('.info/connected').on('value', (s) => {
      if (!s.val() && !state.live) $('liveText').textContent = 'Connecting…';
    });
  }

  // Simulated drive along the real route (sped up) — used by ?demo=1.
  function startDemo() {
    // planned-time edits made on tracker.html?demo=1 in this browser
    const loadEdits = () => { Y.applySchedule(S, (JSON.parse(localStorage.getItem('yatra-demo-edits') || '{}')).schedule); render(); };
    loadEdits();
    window.addEventListener('storage', (e) => { if (e.key === 'yatra-demo-edits') loadEdits(); });
    let d = 0, pause = 8, stopPtr = 1;
    const STEP = 3.5; // miles per tick
    state.progress = Y.normalize({ arrived: { 0: Date.now() } });
    const tick = () => {
      if (pause > 0) pause--;
      else {
        const target = stopPtr < N ? cum[stopIdx[stopPtr]] : TOTAL;
        d = Math.min(d + STEP, target);
        if (d >= target - 1e-6) { pause = stopPtr === N - 1 ? Infinity : 10; stopPtr++; }
      }
      const pos = pointAt(d);
      const now = Date.now();
      state.live = { lat: pos[0], lng: pos[1], ts: now, speed: pause > 0 ? 0 : 29 };
      // at a stop the GPS is near the stop itself, so snap there for arrival detection
      const near = stopPtr - 1 < N && pause > 0 ? [S[stopPtr - 1].lat, S[stopPtr - 1].lng] : pos;
      Y.autoProgress(state.progress, near, S, now);
      if (!state.trail.length || Y.distMi(state.trail[state.trail.length - 1], pos) > 0.5) { state.trail.push(pos); trailLine.addLatLng(pos); }
      render();
      if (pause !== Infinity) setTimeout(tick, 220);
    };
    setTimeout(tick, 600);
  }
  function pointAt(d) {
    let lo = 0, hi = cum.length - 1;
    while (lo < hi - 1) { const m = (lo + hi) >> 1; if (cum[m] <= d) lo = m; else hi = m; }
    const seg = cum[hi] - cum[lo] || 1, f = Math.min(1, Math.max(0, (d - cum[lo]) / seg));
    return [ROUTE[lo][0] + (ROUTE[hi][0] - ROUTE[lo][0]) * f, ROUTE[lo][1] + (ROUTE[hi][1] - ROUTE[lo][1]) * f];
  }
})();
