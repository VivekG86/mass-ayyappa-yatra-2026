// Shared helpers for the viewer (index.html) and the tracker (tracker.html).
(function () {
  const R_MI = 3958.8;
  const toRad = (d) => (d * Math.PI) / 180;

  function distMi(a, b) {
    const dLat = toRad(b[0] - a[0]), dLng = toRad(b[1] - a[1]);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLng / 2) ** 2;
    return 2 * R_MI * Math.asin(Math.sqrt(h));
  }
  const distM = (a, b) => distMi(a, b) * 1609.34;

  function fmtTime(iso, tz) {
    return new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz });
  }
  function fmtDay(iso, tz) {
    return new Date(iso).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: tz });
  }
  function ago(ts) {
    const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
    if (s < 60) return s + 's ago';
    const m = Math.round(s / 60);
    if (m < 60) return m + ' min ago';
    const h = Math.floor(m / 60);
    return h + 'h ' + (m % 60) + 'm ago';
  }
  function fmtDur(hours) {
    const m = Math.round(hours * 60);
    if (m < 60) return m + ' min';
    return Math.floor(m / 60) + 'h ' + String(m % 60).padStart(2, '0') + 'm';
  }

  // Progress = { arrived: {i: ts}, departed: {i: ts} }, stops visited strictly in order.
  // Firebase may hand back {0:..,1:..} as an array with holes, so copy only real values.
  function normalize(p) {
    const clean = (o) => {
      const r = {};
      if (o) for (const [k, v] of Object.entries(o)) if (v != null) r[k] = v;
      return r;
    };
    return { arrived: clean(p && p.arrived), departed: clean(p && p.departed) };
  }
  // Index of the stop the van is currently at (arrived, not departed), or -1.
  function currentStop(p, n) {
    for (let i = n - 1; i >= 0; i--) {
      if (p.arrived[i] != null) return p.departed[i] == null ? i : -1;
    }
    return -1;
  }
  // Index of the next stop the van has not reached yet, or -1 when the trip is complete.
  function nextStop(p, n) {
    for (let i = 0; i < n; i++) if (p.arrived[i] == null) return i;
    return -1;
  }
  // Before this, a shared location is only a test: it must not start the trip. (3 hours before the planned departure)
  const opensAt = () => { const s = window.TRIP.stops[0]; return Date.parse((s._orig || s).depart) - 3 * 3600000; };

  // Apply a new GPS fix. Returns true when progress changed.
  function autoProgress(p, pos, stops, now) {
    const n = stops.length;
    const cur = currentStop(p, n);
    if (cur >= 0) {
      const s = stops[cur];
      if (cur < n - 1 && distM(pos, [s.lat, s.lng]) > s.radius * 1.6) { p.departed[cur] = now; return true; }
      return false;
    }
    const nx = nextStop(p, n);
    if (nx < 0) return false;
    const s = stops[nx];
    if (distM(pos, [s.lat, s.lng]) < s.radius) { p.arrived[nx] = now; return true; }
    return false;
  }

  // <input type="datetime-local"> values, always in trip time (US Eastern), whatever the phone's own time zone.
  function toInput(ms, tz) {
    if (ms == null) return '';
    const p = {};
    new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date(ms)).forEach((x) => { p[x.type] = x.value; });
    return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
  }
  function fromInput(v, offset) {
    if (!v) return null;
    const ms = Date.parse(v + ':00' + offset);
    return isNaN(ms) ? null : ms;
  }

  // Planned-time overrides edited from the tracker: schedule = { i: { arrive: ms, depart: ms } }.
  // Copies the original plan once, then rewrites stop.arrive/depart (ISO strings) from it.
  function applySchedule(stops, sched) {
    stops.forEach((s, i) => {
      if (!s._orig) s._orig = { arrive: s.arrive, depart: s.depart };
      const o = (sched && sched[i]) || {};
      s.arrive = o.arrive != null ? new Date(o.arrive).toISOString() : s._orig.arrive;
      s.depart = o.depart != null ? new Date(o.depart).toISOString() : s._orig.depart;
      s.changed = o.arrive != null || o.depart != null;
    });
  }

  // Names and addresses the coordinators changed: stopInfo/{i} = {n, a}. The start and drop-off (a home) are not part of it.
  // Only the words change: the map pin and the place where the arrival is noticed stay.
  function applyStopInfo(stops, info) {
    stops.forEach((s, i) => {
      if (s.home) return;
      if (!s._text) s._text = { name: s.name, address: s.address };
      const o = (info && info[i]) || {};
      s.name = o.n || s._text.name;
      s.address = o.a || s._text.address;
      s.newAddress = !!o.a;
    });
  }

  // ---------- on time / late / early, against the planned times on the screen (with the coordinators' changes) ----------
  const ON_TIME_MIN = 5; // within 5 minutes counts as on time
  const planned = (s, k) => { const v = s[k]; return v ? Date.parse(v) : null; };
  // Delay at one stop: its departure if it has left, else its arrival. null when nothing is recorded or planned.
  function stopDelay(p, stops, i) {
    const s = stops[i];
    for (const [k, pk] of [['departed', 'depart'], ['arrived', 'arrive']]) {
      const at = p[k][i], plan = planned(s, pk);
      if (at != null && plan != null) return { mins: Math.round((at - plan) / 60000), kind: pk, at, plan };
    }
    return null;
  }
  // The latest recorded delay along the trip = how the yatra is running right now.
  function tripDelay(p, stops) {
    for (let i = stops.length - 1; i >= 0; i--) { const d = stopDelay(p, stops, i); if (d) return Object.assign({ i }, d); }
    return null;
  }
  function fmtMins(m) { m = Math.abs(m); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60 ? (m % 60) + ' min' : ''}`.trim() : m + ' min'; }
  // {cls, text} for a delay: late in red, early or on time in green
  function lagLabel(d, running) {
    if (!d) return null;
    if (Math.abs(d.mins) <= ON_TIME_MIN) return { cls: 'ontime', text: 'On time' };
    return d.mins > 0 ? { cls: 'late', text: (running ? 'Running ' : '') + fmtMins(d.mins) + ' late' }
      : { cls: 'early', text: fmtMins(d.mins) + ' early' };
  }

  window.Yatra = { distMi, distM, fmtTime, fmtDay, ago, fmtDur, normalize, opensAt, currentStop, nextStop, autoProgress, toInput, fromInput, applySchedule, applyStopInfo,
    planned, stopDelay, tripDelay, lagLabel };
})();
