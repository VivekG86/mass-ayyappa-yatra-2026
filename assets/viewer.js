// Viewer page: map + itinerary + live van position.
(function () {
  const T = window.TRIP, S = T.stops, N = S.length, Y = window.Yatra;
  const ROUTE = window.ROUTE;
  const $ = (id) => document.getElementById(id);
  const STALE_MS = 15 * 60 * 1000; // the bus phone sends its location every few minutes, not continuously
  // Average speed for the ETA: 55 mph up to 100 miles left, 65 mph from 200 miles (mostly highway), and evenly in between so the ETA never jumps.
  const avgMph = (mi) => 55 + 10 * Math.min(1, Math.max(0, (mi - 100) / 100));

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
  map.fitBounds(routeLine.getBounds(), { padding: [24, 24] });
  // The map starts on a hidden tab (Attendance is the home screen): size and frame it the first time it is shown.
  let mapShown = false;
  window.addEventListener('yatra:view', (e) => {
    if (e.detail !== 'trip') return;
    setTimeout(() => {
      map.invalidateSize();
      if (mapShown) return;
      mapShown = true;
      if (map.hasLayer(vanMarker)) map.setView(vanMarker.getLatLng(), 11);
      else map.fitBounds(routeLine.getBounds(), { padding: [24, 24] });
    }, 0);
  });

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
    return `<b>${esc(s.name)}</b><br>${esc((!s.hideAddress && s.address) || s.city)}<br><small>${t}</small>` +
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
  Y.applyStopInfo(S, null); // keeps the original names
  const state = { live: null, progress: Y.normalize(null), places: {} };

  // ---------- stops added on the day (Attendance → Place: places/{id} = {n, ts, a: address, lat, lng, ar: arrived, de: left}) ----------
  // Shown only: the planned stops, their numbers and the bus tracking know nothing about them.
  const SLOW = 2.5; // m/s: the bus is standing (or creeping)
  const added = () => Object.entries(state.places || {})
    .filter(([, x]) => x && x.n && x.ts >= Y.opensAt()) // older ones were tests, or places before the yatra
    .map(([k, x]) => ({ k, n: x.n, ts: x.ts, at: x.ar || x.ts, ar: x.ar || null, de: x.de || null, a: x.a || '', pos: typeof x.lat === 'number' && typeof x.lng === 'number' ? [x.lat, x.lng] : null }))
    .sort((a, b) => a.at - b.at);
  // the planned stop it comes after: the last one reached before it (its arrival time, or else when it was added)
  const addedAfter = (x) => { let at = 0; S.forEach((s, i) => { const t = state.progress.arrived[i]; if (t != null && t <= x.at) at = i; }); return at; };
  // where the bus stands now, or null (moving, or no fresh location)
  const busStands = () => { const l = state.live; return l && Date.now() - l.ts < 5 * 60000 && !(l.speed > SLOW) ? [l.lat, l.lng] : null; };
  // the added stop the bus is at: arrived and not left (by the times entered), or standing at its pin
  function addedHere(list, cur) {
    if (cur >= 0) return null;
    const stands = busStands(), l = state.live, moving = l && Date.now() - l.ts < 5 * 60000 && l.speed > SLOW;
    const last = Math.max(0, ...Object.values(state.progress.arrived));
    return list.filter((x) => !x.de && ((x.pos && stands && Y.distM(stands, x.pos) < 400)
      || (x.ar && x.ar > last && !moving && Date.now() - x.ar < 3 * 3600000))).pop() || null;
  }
  Y.busSpot = () => { // for a new place: only between planned stops, so a place typed in early gets no wrong pin
    const at = Y.currentStop(state.progress, N) < 0 ? busStands() : null;
    return at ? { lat: at[0], lng: at[1] } : {};
  };
  // Directions go to the address, or to the pin if there is none
  const mapsUrl = (x) => 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(x.a || x.pos.join(','));
  const addedPins = {};
  const addedIcon = (visited) => L.divIcon({ className: '', html: `<div class="stop-pin iconic ${visited ? 'done' : ''}">☕</div>`, iconSize: [34, 34], iconAnchor: [17, 17] });
  function drawAdded(list) {
    Object.keys(addedPins).forEach((k) => { if (!list.some((x) => x.k === k && x.pos)) { addedPins[k].remove(); delete addedPins[k]; } });
    list.filter((x) => x.pos).forEach((x) => {
      const m = addedPins[x.k] || (addedPins[x.k] = L.marker(x.pos, { icon: addedIcon(false) }).addTo(map));
      m.setLatLng(x.pos);
      if (m.visited !== !!x.ar) { m.visited = !!x.ar; m.setIcon(addedIcon(m.visited)); }
      if (m.getPopup()) return; // bound once, so an open popup survives the redraws
      m.bindPopup(() => { // as it is when opened
        const now = added().find((y) => y.k === x.k) || x;
        return `<b>${esc(now.n)}</b><br>${now.a ? esc(now.a) : '<small>Added stop</small>'}<br><a target="_blank" rel="noopener" href="${mapsUrl(now)}">Directions</a>`;
      });
    });
  }
  function addedHtml(x, here) {
    const admin = Y.role && Y.role() === 'admin';
    const t = (ms) => Y.fmtTime(new Date(ms).toISOString(), T.tz);
    const act = [x.ar && 'arrived ' + t(x.ar), x.de && 'left ' + t(x.de)].filter(Boolean).join(' · ');
    return `<div class="stop ${here ? 'here' : x.ar ? 'done' : ''}" data-x="${esc(x.k)}">
          <div class="num iconic">☕</div>
          <div>
            <div class="name">${esc(x.n)}</div>
            <div class="city">${esc(x.a || 'Added stop')}${x.a || x.pos ? `<a class="dir" target="_blank" rel="noopener" href="${mapsUrl(x)}" onclick="event.stopPropagation()">Directions ↗</a>` : ''}</div>
            ${act ? `<div class="actual"><span class="lbl">Actual</span> ${act}</div>` : `<div class="times">Added ${t(x.ts)}</div>`}
            ${here ? '<div class="status">● Here now</div>' : x.ar ? '<div class="status">✓ Visited</div>' : ''}
            ${admin ? `<button type="button" class="act-edit" data-act="${esc(x.k)}">✎ ${act ? 'Edit' : 'Enter'} actual time</button> <button type="button" class="act-edit" data-addr="${esc(x.k)}">✎ Edit name / address</button> <button type="button" class="act-edit" data-pin="${esc(x.k)}">📍 ${x.pos ? 'Move the pin to' : 'Put a pin'} where the bus is now</button>` : ''}
          </div></div>`;
  }
  // Coordinators: the name and address of a stop. k = a planned stop's number, or the id of an added one (place: its record).
  Y.editStop = (k, place) => {
    const plan = S[k] && !S[k].home ? S[k] : null;
    const x = plan ? { n: plan.name, a: plan.address } : place || (state.places || {})[k];
    if (!x) return;
    const max = plan ? 60 : 40;
    const box = document.createElement('div');
    box.className = 'sheet-wrap';
    box.innerHTML = `<form class="sheet" role="dialog" aria-label="Edit stop"><h3>Edit stop</h3>
      <label class="small" for="stopNameIn">Name</label>
      <textarea id="stopNameIn" class="addr-in" rows="1" maxlength="${max}" enterkeyhint="next">${esc(x.n)}</textarea>
      <label class="small" for="addrIn">Address</label>
      <textarea id="addrIn" class="addr-in" rows="2" maxlength="150" placeholder="Street, town, state">${esc(x.a || '')}</textarea>
      <p class="small">Everyone sees these, guests too.${plan ? ' The map pin stays where it was. If the bus goes to a different place, enter the arrival time by hand. Leave a box empty to go back to the original.' : ''}</p>
      <p class="warn addr-err"></p>
      <div class="row"><button type="submit" class="btn primary">Save</button><button type="button" class="btn" data-cancel>Cancel</button></div></form>`;
    const f = box.querySelector('form'), nameIn = f.querySelector('#stopNameIn'), addrIn = f.querySelector('#addrIn'), errEl = f.querySelector('.addr-err');
    nameIn.onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); addrIn.focus(); } };
    box.onclick = (e) => { if (e.target === box || e.target.closest('[data-cancel]')) box.remove(); };
    f.onsubmit = (e) => {
      e.preventDefault();
      const n = nameIn.value.trim().replace(/\s+/g, ' ').slice(0, max);
      const a = addrIn.value.split('\n').map((t) => t.trim().replace(/\s+/g, ' ').replace(/,$/, '')).filter(Boolean).join(', ').slice(0, 150);
      if (!n && !plan) { errEl.textContent = 'Please enter a name.'; return; }
      const b = f.querySelector('[type="submit"]');
      b.disabled = true;
      const save = plan // only what differs from the original is kept
        ? Y.store.set('stopInfo/' + k, { n: n && n !== plan._text.name ? n : null, a: a && a !== plan._text.address ? a : null })
        : Y.store.update('places/' + k, { n, a: a || null });
      save.then(() => { box.remove(); Y.toast('Stop saved ✓'); })
        .catch((err) => { b.disabled = false; errEl.textContent = 'Could not save: ' + err.message; });
    };
    document.body.appendChild(box);
  };
  function pinAdded(k) {
    const l = state.live;
    if (!l || Date.now() - l.ts > 5 * 60000) { Y.toast('No fresh bus location. Try again when the map says "Live".'); return; }
    Y.store.update('places/' + k, { lat: l.lat, lng: l.lng }).then(() => Y.toast('Pin saved ✓')).catch((err) => Y.toast('Could not save: ' + err.message));
  }

  function render() {
    const p = state.progress;
    const cur = Y.currentStop(p, N), nx = Y.nextStop(p, N);
    const notStarted = !Object.keys(p.arrived).length && p.departed[0] == null;
    // an old location from a test before the trip is not shown
    const live = notStarted && state.live && (state.live.ts < Y.opensAt() && Date.now() - state.live.ts > STALE_MS) ? null : state.live;
    const stale = live && Date.now() - live.ts > STALE_MS;

    // live pill
    const pill = $('livePill');
    pill.classList.toggle('live', !!live && !stale);
    pill.classList.toggle('stale', !!stale);
    $('liveText').textContent = !live ? 'Not live yet' : stale ? 'Last seen ' + Y.ago(live.ts) : 'Live';

    // van marker
    if (live) {
      vanMarker.setLatLng([live.lat, live.lng]).addTo(map);
      vanMarker.getElement() && vanMarker.getElement().firstChild.classList.toggle('stale', !!stale);
      if (Date.now() > pausedUntil) map.setView([live.lat, live.lng], firstFix ? 11 : map.getZoom(), { animate: !firstFix });
      firstFix = false;
    } else vanMarker.remove();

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

    // an added stop the bus is standing at
    const extra = added(), hereX = addedHere(extra, cur);
    drawAdded(extra);

    // now card
    const meta = [];
    if (nx === -1 && p.arrived[N - 1]) {
      $('nowLabel').textContent = 'Completed';
      $('nowHeadline').textContent = 'Yatra complete — Swamiye Saranam! 🙏';
      meta.push(`Back in Troy at <b>${Y.fmtTime(new Date(p.arrived[N - 1]).toISOString(), T.tz)}</b>`);
    } else if (notStarted) {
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
      $('nowLabel').textContent = hereX ? 'At a stop' : 'On the way to';
      $('nowHeadline').textContent = hereX ? hereX.n : s.name;
      if (hereX) meta.push(`Next: <b>${esc(s.name)}</b>`);
      if (remain != null) {
        meta.push(`<b>${Math.round(remain)} mi</b> to go`);
        meta.push(`ETA <b>${etaClock(remain)}</b>`);
      }
      if (live && live.speed != null && live.speed >= 0) meta.push(`<b>${Math.round(live.speed * 2.237)}</b> mph`);
    }
    const lag = Y.lagLabel(Y.tripDelay(p, S), true);
    if (lag) meta.unshift(`<b class="lag ${lag.cls}">${lag.text}</b>`);
    if (live) meta.push('Updated ' + Y.ago(live.ts));
    $('nowMeta').innerHTML = meta.map((m) => `<span>${m}</span>`).join('');

    // notice
    let note = '';
    if (!window.FIREBASE_CONFIG) note = 'Live tracking isn’t switched on yet.';
    else if (stale) note = 'No update for a while — the van may be in an area with weak mobile signal. The map will catch up automatically.';
    $('notice').innerHTML = note ? `<div class="notice">${note}</div>` : '';

    // markers + timeline
    S.forEach((s, i) => {
      const st = status(i, cur, nx);
      if (stopMarkers[i]) stopMarkers[i].setIcon(pinIcon(i, i === 0 ? (p.departed[0] ? 'done' : '') : st));
    });
    renderTimeline(cur, nx, remain, extra, hereX);
  }

  function status(i, cur, nx) {
    const p = state.progress;
    if (i === cur) return 'here';
    if (p.arrived[i] != null) return 'done';
    if (i === nx && state.live) return 'next';
    return '';
  }

  function etaClock(mi) {
    return new Date(Date.now() + (mi / avgMph(mi)) * 3600e3).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: T.tz });
  }
  function countdown(ms) {
    const m = Math.floor(ms / 60000), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60);
    return d ? `${d}d ${h}h` : h ? `${h}h ${m % 60}m` : `${m % 60}m`;
  }

  function renderTimeline(cur, nx, remain, extra, hereX) {
    const p = state.progress;
    const days = {};
    S.forEach((s, i) => {
      const key = Y.fmtDay(s.arrive || s.depart, T.tz);
      (days[key] = days[key] || []).push(i);
      extra.filter((x) => addedAfter(x) === i).forEach((x) => {
        const d = Y.fmtDay(new Date(x.ts).toISOString(), T.tz);
        (days[d] = days[d] || []).push(x);
      });
    });
    let html = '', dayNo = 0;
    for (const [day, list] of Object.entries(days)) {
      dayNo++;
      html += `<div class="day"><h2>Day ${dayNo} · ${day}</h2>`;
      for (const i of list) {
        if (typeof i === 'object') { html += addedHtml(i, hereX && hereX.k === i.k); continue; }
        const s = S[i], st = status(i, cur, nx);
        const ft = (iso) => Y.fmtTime(iso, T.tz);
        const est = [s.arrive && 'arrive ' + ft(s.arrive), s.depart && 'depart ' + ft(s.depart)].filter(Boolean).join(' · ');
        const times = est ? '<span class="lbl">Est.</span> ' + est : ''; // a time changed by a coordinator replaces the original one
        const t = (ts) => Y.fmtTime(new Date(ts).toISOString(), T.tz);
        const act = [p.arrived[i] != null && i > 0 && 'arrived ' + t(p.arrived[i]), p.departed[i] != null && 'left ' + t(p.departed[i])].filter(Boolean).join(' · ');
        const lag = Y.lagLabel(Y.stopDelay(p, S, i));
        const actual = act ? `<div class="actual"><span class="lbl">Actual</span> ${act}${lag ? ` <span class="lag ${lag.cls}">${lag.text}</span>` : ''}</div>` : '';
        let line = '';
        if (st === 'here') line = i === 0 ? '● Getting ready to leave' : '● Here now';
        else if (st === 'done') line = '✓ Visited';
        else if (st === 'next' && remain != null) line = `Next · ~${Math.round(remain)} mi · ETA ${etaClock(remain)}`;
        else if (st === 'next') line = 'Next stop';
        if (i === 0 && p.departed[0]) line = '';
        const edit = Y.role && Y.role() === 'admin' ? `<button type="button" class="act-edit" data-act="${i}">✎ ${act ? 'Edit' : 'Enter'} actual time</button>${s.home ? '' : ` <button type="button" class="act-edit" data-addr="${i}">✎ Edit name / address</button>`}` : '';
        html += `<div class="stop ${i === 0 && p.departed[0] ? 'done' : st} ${i === N - 1 ? 'last' : ''}" data-i="${i}">
          <div class="num ${S[i].final ? 'final' : S[i].temple ? 'temple' : S[i].icon ? 'iconic' : ''} ${i === 0 ? 'start' : ''}">${badge(i)}</div>
          <div>
            <div class="name">${esc(s.name)}${s.final ? ' <span class="final-chip">Ayyappa Temple</span>' : ''}</div>
            <div class="city">${esc(s.newAddress ? s.address : s.city)}${s.address ? `<a class="dir" target="_blank" rel="noopener" href="${dirUrl(s)}" onclick="event.stopPropagation()">Directions ↗</a>` : ''}</div>
            <div class="times">${times}</div>
            ${actual}
            ${s.note ? `<div class="note">${esc(s.note)}</div>` : ''}
            ${line ? `<div class="status">${line}</div>` : ''}
            ${edit}
          </div></div>`;
      }
      html += '</div>';
    }
    $('timeline').innerHTML = html;
  }
  $('timeline').addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (b) { openActual(b.dataset.act); return; }
    const addr = e.target.closest('[data-addr]');
    if (addr) { Y.editStop(addr.dataset.addr); return; }
    const pin = e.target.closest('[data-pin]');
    if (pin) { pinAdded(pin.dataset.pin); return; }
    const el = e.target.closest('.stop');
    if (!el) return;
    if (el.dataset.x) {
      const mk = addedPins[el.dataset.x];
      if (!mk) return;
      pauseFollow();
      map.setView(mk.getLatLng(), 14);
      mk.openPopup();
      if (window.innerWidth <= 820) window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const i = +el.dataset.i, s = S[i];
    pauseFollow();
    map.setView([s.lat, s.lng], 14);
    const m = stopMarkers[i] || stopMarkers[0];
    m && m.openPopup();
    if (window.innerWidth <= 820) window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  // ---------- coordinators: enter the actual arrive / leave time of a stop ----------
  function openActual(key) { // a planned stop's number, or the id of an added one
    const own = S[key] ? null : added().find((x) => x.k === key);
    if (!S[key] && !own) return;
    const i = own ? 1 : +key; // an added stop has both times, like any stop on the way
    const s = own ? { name: own.n } : S[i], o = own ? {} : s;
    const p = own ? { arrived: { [i]: own.ar }, departed: { [i]: own.de } } : state.progress;
    const hhmm = (ms) => (ms == null ? '' : Y.toInput(ms, T.tz).slice(11, 16));
    let box = $('actualSheet');
    if (!box) { box = document.createElement('div'); box.id = 'actualSheet'; box.className = 'sheet-wrap'; document.body.appendChild(box); }
    const row = (k, label, plan) => `<label class="act-row"><span>${label}<small>${plan ? 'Est. ' + Y.fmtTime(plan, T.tz) : ''}</small></span>
      <input type="time" data-k="${k}" value="${hhmm(p[k][i])}"><button type="button" class="btn" data-now="${k}">Now</button></label>`;
    box.innerHTML = `<div class="sheet" role="dialog" aria-label="Actual time">
      <h3>${esc(s.name)}</h3>
      ${i > 0 ? row('arrived', 'Arrived', o.arrive) : ''}
      ${i < N - 1 ? row('departed', 'Left', o.depart) : ''}
      <p class="small act-msg"></p>
      <div class="row"><button type="button" class="btn primary" data-save>Save</button><button type="button" class="btn" data-cancel>Cancel</button></div>
    </div>`;
    box.hidden = false;
    const msg = (t) => { box.querySelector('.act-msg').textContent = t; };
    // a time like 7:41 belongs to the day of the planned time (or the day before/after, whichever is closest)
    const toMs = (k, v) => {
      if (!v) return null;
      const plan = own ? own.at : Date.parse(k === 'arrived' ? (o.arrive || o.depart) : (o.depart || o.arrive));
      let ms = Y.fromInput(Y.toInput(plan, T.tz).slice(0, 10) + 'T' + v, T.utcOffset);
      while (ms - plan > 12 * 3600e3) ms -= 86400e3;
      while (plan - ms > 12 * 3600e3) ms += 86400e3;
      return ms;
    };
    box.onclick = (e) => {
      if (e.target === box || e.target.closest('[data-cancel]')) { box.hidden = true; return; }
      const nb = e.target.closest('[data-now]');
      if (nb) { box.querySelector(`input[data-k="${nb.dataset.now}"]`).value = hhmm(Date.now()); return; }
      if (!e.target.closest('[data-save]')) return;
      const v = {};
      box.querySelectorAll('input[data-k]').forEach((inp) => { v[inp.dataset.k] = toMs(inp.dataset.k, inp.value); });
      if (v.arrived != null && v.departed != null && v.departed < v.arrived) { msg('"Left" is before "Arrived". Please check the times.'); return; }
      if (i > 0 && v.departed != null && v.arrived == null) { msg('Enter "Arrived" too.'); return; }
      if (own) {
        msg('Saving…');
        Y.store.update('places/' + key, { ar: v.arrived, de: v.departed }).then(() => { box.hidden = true; Y.toast('Saved ' + own.n + ' ✓'); })
          .catch((err) => msg('Could not save: ' + err.message));
        return;
      }
      const up = {};
      if ('arrived' in v) up['arrived/' + i] = v.arrived;
      if ('departed' in v) up['departed/' + i] = v.departed;
      msg('Saving…');
      Y.store.update('progress', up).then(() => { box.hidden = true; Y.toast && Y.toast('Saved ' + s.name + ' ✓'); })
        .catch((err) => msg('Could not save: ' + err.message));
    };
  }

  // ---------- data sources ----------
  // after store.js has loaded (it signs in first; nothing is readable without a trip code)
  if (window.FIREBASE_CONFIG && window.firebase) document.addEventListener('DOMContentLoaded', startFirebase);
  render();
  Y.renderTrip = render;
  // The house where the bus starts and ends (info/home: {n, a, lat, lng}). It is a home address, so it is kept in the
  // database and never written on the screen ("Troy, MI" is); only logged-in swamis and coordinators get the pin and Directions.
  const ends = [0, N - 1], town = ends.map((i) => ({ name: S[i].name, city: S[i].city, address: S[i].address, hideAddress: false, lat: S[i].lat, lng: S[i].lng }));
  let homeNow = '';
  Y.setHome = (h) => {
    const key = h && h.a ? JSON.stringify(h) : '';
    if (key === homeNow) return;
    homeNow = key;
    ends.forEach((i, k) => {
      Object.assign(S[i], town[k]);
      if (key) Object.assign(S[i], { name: town[k].name.split(' — ')[0] + ' — ' + (h.n || 'Troy'), address: h.a, hideAddress: true }, h.lat && h.lng ? { lat: h.lat, lng: h.lng } : {});
    });
    stopMarkers[0].setLatLng([S[0].lat, S[0].lng]);
    stopMarkers[0].options.title = S[0].name;
    render();
  };
  setInterval(render, 30000); // refresh "x min ago" and countdowns

  function startFirebase() {
    const store = Y.store;
    store.on('live', (v) => { state.live = v; render(); });
    store.on('progress', (v) => { state.progress = Y.normalize(v); render(); });
    store.on('stopInfo', (v) => {
      Y.applyStopInfo(S, v);
      stopMarkers.forEach((m, i) => { if (m) m.options.title = S[i].name; });
      render();
      window.dispatchEvent(new Event('yatra:stops')); // Attendance, Food, … show the names too
    });
    store.on('places', (v) => { state.places = v || {}; render(); });
    store.on('schedule', (v) => { Y.applySchedule(S, v); render(); });
    firebase.database().ref('.info/connected').on('value', (s) => {
      if (!s.val() && !state.live) $('liveText').textContent = 'Connecting…';
    });
  }

})();
