// "Swamiye Saranam" emoji reactions: tap to send a prayer; everyone's taps float up over the map.
// Uses the same free Firebase database as the rest of the app.
(function () {
  const T = window.TRIP;
  const $ = (id) => document.getElementById(id);
  const LIVE = window.Yatra.store.mode === 'live';
  const loadedAt = Date.now();
  let ref = null, skew = 0; // skew: server clock minus this phone's clock

  // ---------- floating emojis ----------
  function float(e, label) {
    const box = $('floaters');
    if (document.hidden || !box.offsetParent) return; // Trip screen not showing: nothing to animate
    if (box.childElementCount > 40) return; // keep it light if many arrive at once
    const el = document.createElement('div');
    el.className = 'floater';
    el.style.left = 8 + Math.random() * 78 + '%';
    el.style.animationDuration = 3 + Math.random() * 1.4 + 's';
    const em = document.createElement('div');
    em.className = 'e';
    em.textContent = e;
    el.appendChild(em);
    if (label) {
      const w = document.createElement('div');
      w.className = 'who';
      w.textContent = label;
      el.appendChild(w);
    }
    box.appendChild(el);
    el.addEventListener('animationend', () => el.remove());
  }

  // first name of whoever uses this phone (from "Who uses this phone?"), if set
  function myName() {
    const c = window.Yatra.crew;
    if (!c) return null;
    const n = c.names(c.state.mine.filter((p) => c.state.people[p]))[0];
    return n ? n.split(' ')[0].slice(0, 30) : null;
  }

  // ---------- reactions ----------
  let total = 0, lastSend = 0;
  const mine = new Set();
  function showCount() {
    $('reactCount').innerHTML = total
      ? `<b>${total.toLocaleString()}</b> ${total === 1 ? 'prayer' : 'prayers'} sent to the yatra 🙏`
      : 'Tap to send your prayers to the yatra team';
  }
  document.querySelectorAll('.react button[data-e]').forEach((b) => {
    b.onclick = () => react(b.dataset.e);
  });
  function react(e) {
    float(e, 'You');
    const now = Date.now();
    if (now - lastSend < 1000) return; // tapping fast still animates, but sends at most once a second
    lastSend = now;
    if (!LIVE) return;
    const k = ref.child('reactions').push().key;
    mine.add(k);
    const r = { e, ts: firebase.database.ServerValue.TIMESTAMP };
    const n = myName();
    if (n) r.n = n;
    ref.child('reactions/' + k).set(r).catch(() => {});
    ref.child('prayers/' + k).set({ e, ts: r.ts }).catch(() => {}); // the icon alone, for guests
    ref.child('counts/total').transaction((v) => (v || 0) + 1).catch(() => {});
  }

  showCount();
  if (LIVE) {
    ref = firebase.database().ref('trips/' + T.id);
    const store = window.Yatra.store;
    firebase.database().ref('.info/serverTimeOffset').on('value', (s) => { skew = s.val() || 0; });
    store.on('counts/total', (v) => {
      total = v || 0;
      showCount();
    });
    // Swamis get the icon with a first name (reactions). Guests may not read names, so they get the icon alone (prayers).
    // Both carry the same key, so a phone that can read both shows each prayer once.
    const shown = new Set();
    let named = false;
    const arrive = (s) => {
      const r = s.val(), now = Date.now() + skew;
      if (mine.has(s.key) || shown.has(s.key) || !r || !r.ts || r.ts < loadedAt + skew - 5000 || r.ts < now - 60000) return; // only new ones
      shown.add(s.key);
      float(r.e, r.n || '');
    };
    store.listen('reactions', (s) => { named = true; arrive(s); }, { event: 'child_added', limit: 20, onErr: () => { named = false; } });
    store.listen('prayers', (s) => { if (!named) arrive(s); }, { event: 'child_added', limit: 20 });
  }
})();
