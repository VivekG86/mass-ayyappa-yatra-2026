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

  window.Yatra = { distMi, distM, fmtTime, fmtDay, ago, fmtDur, normalize, currentStop, nextStop, autoProgress };
})();
