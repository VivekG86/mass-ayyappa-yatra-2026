// "Swamiye Saranam" emoji reactions: tap to send a prayer; everyone's taps float up over the map.
// Uses the same free Firebase database as the rest of the app.
(function () {
  const T = window.TRIP;
  const $ = (id) => document.getElementById(id);
  const LIVE = window.Yatra.store.mode === 'live';
  const loadedAt = Date.now();
  let ref = null;

  // ---------- floating emojis ----------
  function float(e, label) {
    const box = $('floaters');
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
    ref.child('counts/total').transaction((v) => (v || 0) + 1).catch(() => {});
  }

  showCount();
  if (LIVE) {
    ref = firebase.database().ref('trips/' + T.id);
    window.Yatra.store.ready.then(() => {
      ref.child('counts/total').on('value', (s) => { total = s.val() || 0; showCount(); });
      ref.child('reactions').limitToLast(1).on('child_added', (s) => {
        const r = s.val();
        if (mine.has(s.key) || !r || !r.ts || r.ts < loadedAt - 5000) return;
        float(r.e, r.n || '');
      });
    }).catch(() => {});
  }
})();
