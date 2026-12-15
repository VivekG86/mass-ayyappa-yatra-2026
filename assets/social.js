// Emoji reactions ("Swamiye Saranam") and the Blessings wall.
// Live mode uses the same free Firebase database as the tracking. ?demo=1 simulates other visitors.
(function () {
  const T = window.TRIP;
  const $ = (id) => document.getElementById(id);
  const DEMO = new URLSearchParams(location.search).has('demo');
  const LIVE = !DEMO && window.FIREBASE_CONFIG && window.firebase && firebase.apps.length > 0;
  const MODE = DEMO ? 'demo' : LIVE ? 'live' : 'off';
  const COOLDOWN_MS = 15000;
  const loadedAt = Date.now();

  let me = JSON.parse(localStorage.getItem('yatra-me') || 'null'); // {name, city}
  let uid = null, isAdmin = false, ref = null;

  // ---------- tabs ----------
  let wallOpen = false, unread = 0;
  document.querySelectorAll('.tabs button').forEach((b) => {
    b.onclick = () => {
      document.querySelectorAll('.tabs button').forEach((x) => x.classList.toggle('on', x === b));
      wallOpen = b.dataset.tab === 'wall';
      $('tab-itin').hidden = wallOpen;
      $('tab-wall').hidden = !wallOpen;
      if (wallOpen) { unread = 0; badge(); }
    };
  });
  function badge() { $('wallBadge').textContent = unread ? String(unread) : ''; }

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
  const whoLabel = (n, c) => (n ? n + (c ? ' · ' + c : '') : c || '');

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
    if (MODE === 'live') {
      const k = ref.child('reactions').push().key;
      mine.add(k);
      ref.child('reactions/' + k).set({ e, n: me ? me.name : null, c: me ? me.city || null : null, ts: firebase.database.ServerValue.TIMESTAMP }).catch(() => {});
      ref.child('counts/total').transaction((v) => (v || 0) + 1).catch(() => {});
    } else {
      total++;
      showCount();
    }
  }

  // ---------- blessings wall ----------
  const msgs = new Map(); // key -> message
  let initialDone = false;

  function fmtWhen(ts) {
    const s = (Date.now() - ts) / 1000;
    if (s < 60) return 'just now';
    if (s < 3600) return Math.floor(s / 60) + ' min ago';
    return new Date(ts).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZone: T.tz });
  }
  function renderWall() {
    const list = $('wallList');
    list.textContent = '';
    if (MODE === 'off') {
      list.innerHTML = '<div class="wall-empty">The blessings wall opens once live tracking is switched on.<br><a href="?demo=1">See a demo</a></div>';
      return;
    }
    const items = [...msgs.entries()].sort((a, b) => (b[1].ts || 0) - (a[1].ts || 0));
    if (!items.length) {
      list.innerHTML = '<div class="wall-empty">Be the first to send a blessing 🙏</div>';
      return;
    }
    for (const [key, m] of items) {
      const card = document.createElement('div');
      card.className = 'msg' + (m.bus ? ' bus' : '');
      const h = document.createElement('div');
      h.className = 'h';
      if (m.bus) { const t = document.createElement('span'); t.className = 'bus-tag'; t.textContent = '🚌 From the bus'; h.appendChild(t); }
      const n = document.createElement('b'); n.textContent = m.name || 'Devotee'; h.appendChild(n);
      if (m.city) { const c = document.createElement('span'); c.className = 'city'; c.textContent = m.city; h.appendChild(c); }
      const t = document.createElement('span'); t.className = 't'; t.textContent = m.ts ? fmtWhen(m.ts) : 'sending…'; h.appendChild(t);
      if (isAdmin) {
        const d = document.createElement('button');
        d.className = 'del'; d.type = 'button'; d.textContent = 'Delete'; d.title = 'Remove this message';
        d.onclick = () => { if (confirm('Delete this message for everyone?')) removeMsg(key); };
        h.appendChild(d);
      }
      const body = document.createElement('div');
      body.className = 'body';
      body.textContent = m.text;
      card.append(h, body);
      list.appendChild(card);
    }
  }
  function addMsg(key, m, isNew) {
    msgs.set(key, m);
    if (isNew && !wallOpen && m.uid !== uid) { unread++; badge(); }
    if (isNew && m.uid !== uid) float(m.bus ? '🚌' : '💌', whoLabel(m.name, m.city));
    renderWall();
  }
  function removeMsg(key) {
    if (MODE === 'live') ref.child('messages/' + key).remove().catch((e) => alert('Could not delete: ' + e.message));
    else { msgs.delete(key); renderWall(); }
  }

  // name / city
  function showWho() {
    const saved = !!(me && me.name);
    $('whoRow').hidden = saved;
    $('whoSaved').hidden = !saved;
    $('wName').required = !saved;
    if (saved) $('whoName').textContent = whoLabel(me.name, me.city);
  }
  $('whoEdit').onclick = (ev) => {
    ev.preventDefault();
    $('wName').value = me ? me.name : '';
    $('wCity').value = me ? me.city || '' : '';
    me = null;
    showWho();
    $('wName').focus();
  };
  $('wText').addEventListener('input', () => { $('wChars').textContent = $('wText').value.length + '/200'; });

  let cooldownUntil = 0;
  $('wallForm').onsubmit = (ev) => {
    ev.preventDefault();
    $('wErr').textContent = '';
    if (MODE === 'off') { $('wErr').textContent = 'The blessings wall opens once live tracking is switched on.'; return; }
    const text = $('wText').value.trim();
    if (!me || !me.name) {
      const name = $('wName').value.trim();
      if (!name) { $('wErr').textContent = 'Please enter your name.'; return; }
      me = { name, city: $('wCity').value.trim() };
      localStorage.setItem('yatra-me', JSON.stringify(me));
      showWho();
    }
    if (!text) return;
    if (Date.now() < cooldownUntil) { $('wErr').textContent = 'Please wait a few seconds before sending another message.'; return; }
    const msg = { name: me.name, text, uid: uid || 'demo-me' };
    if (me.city) msg.city = me.city;
    if (isAdmin && $('wBus').checked) msg.bus = true;

    if (MODE === 'live') {
      const key = ref.child('messages').push().key;
      const TS = firebase.database.ServerValue.TIMESTAMP;
      ref.update({ ['messages/' + key]: Object.assign({}, msg, { ts: TS }), ['rate/' + uid]: TS })
        .then(() => { $('wText').value = ''; $('wChars').textContent = '0/200'; startCooldown(); })
        .catch((e) => {
          $('wErr').textContent = /permission/i.test(e.message)
            ? 'Please wait a few seconds before sending another message.'
            : 'Could not send: ' + e.message;
        });
    } else {
      addMsg('local-' + Date.now(), Object.assign({}, msg, { ts: Date.now() }), false);
      $('wText').value = '';
      $('wChars').textContent = '0/200';
      startCooldown();
    }
  };
  function startCooldown() {
    if (isAdmin) return; // the bus team can post updates back-to-back
    cooldownUntil = Date.now() + COOLDOWN_MS;
    const btn = document.querySelector('.send');
    btn.disabled = true;
    const tick = () => {
      const left = Math.ceil((cooldownUntil - Date.now()) / 1000);
      if (left <= 0) { btn.disabled = false; btn.textContent = 'Send'; return; }
      btn.textContent = 'Wait ' + left + 's';
      setTimeout(tick, 500);
    };
    tick();
  }

  // ---------- start ----------
  showWho();
  showCount();
  renderWall();
  setInterval(renderWall, 60000); // refresh "x min ago"

  if (MODE === 'live') startLive();
  else if (MODE === 'demo') startDemo();

  function startLive() {
    ref = firebase.database().ref('trips/' + T.id);
    firebase.auth().signInAnonymously().catch((e) => { $('wErr').textContent = 'Could not connect: ' + e.message; });
    firebase.auth().onAuthStateChanged((u) => {
      if (!u || uid) return;
      uid = u.uid;
      firebase.database().ref('admins/' + uid).once('value').then((s) => {
        isAdmin = s.val() === true;
        $('busToggle').hidden = !isAdmin;
        if (isAdmin) $('wBus').checked = true;
        renderWall();
      });
    });
    ref.child('counts/total').on('value', (s) => { total = s.val() || 0; showCount(); });
    ref.child('reactions').limitToLast(1).on('child_added', (s) => {
      const r = s.val();
      if (mine.has(s.key) || !r || !r.ts || r.ts < loadedAt - 5000) return;
      float(r.e, whoLabel(r.n, r.c));
    });
    const mref = ref.child('messages').limitToLast(100);
    mref.on('child_added', (s) => addMsg(s.key, s.val(), initialDone));
    mref.on('child_removed', (s) => { msgs.delete(s.key); renderWall(); });
    mref.once('value').then(() => { initialDone = true; });
  }

  // Pretend other devotees are watching, so the demo shows what it will feel like.
  function startDemo() {
    isAdmin = true; // show the bus-team controls in the demo
    $('busToggle').hidden = false;
    total = 1186;
    showCount();
    const people = [
      ['Lakshmi', 'Troy'], ['Ravi', 'Chennai'], ['Suresh', 'Dallas'], ['Priya', 'Bengaluru'],
      ['Ganesh', 'Novi'], ['Meena', 'Kochi'], ['Arun', 'Toronto'], ['Kavya', 'Hyderabad'],
    ];
    const lines = [
      'Swamiye Saranam Ayyappa 🙏 Safe journey to all the swamis!',
      'Watching the bus live from here, feels like we are with you 🙏',
      'Please pray for our family at SSVT 🪔',
      'Saranam Ayyappa! Drive safe tonight.',
      'Kids are following the map, they love it 😊',
      'Have a blessed darshan 🌺',
      'Swamy saranam! Send photos from the temple please',
    ];
    const t0 = Date.now();
    [
      [{ name: 'Yatra team', text: 'All swamis on board, starting from Troy 🙏 Swamiye Saranam!', bus: true }, 50],
      [{ name: 'Lakshmi', city: 'Troy', text: lines[0] }, 38],
      [{ name: 'Ravi', city: 'Chennai', text: lines[1] }, 21],
      [{ name: 'Meena', city: 'Kochi', text: lines[2] }, 6],
    ].forEach(([m, minsAgo], i) => addMsg('d' + i, Object.assign({ uid: 'x', ts: t0 - minsAgo * 60000 }, m), false));
    initialDone = true;

    const emojis = ['🙏', '🙏', '🙏', '🕉️', '🪔', '🌺', '🔥', '❤️'];
    const pick = (a) => a[Math.floor(Math.random() * a.length)];
    (function reactLoop() {
      const [n, c] = pick(people);
      float(pick(emojis), Math.random() < 0.7 ? whoLabel(n, c) : '');
      total++;
      showCount();
      setTimeout(reactLoop, 900 + Math.random() * 2200);
    })();
    let k = 0;
    (function msgLoop() {
      const [n, c] = pick(people);
      const bus = k % 4 === 3;
      addMsg('dl' + k++, bus
        ? { name: 'Yatra team', text: pick(['Reached the temple, darshan starting now 🙏', 'Short tea break, everyone doing well ☕', 'Back on the road, next stop soon 🚌']), bus: true, uid: 'x', ts: Date.now() }
        : { name: n, city: c, text: pick(lines), uid: 'x', ts: Date.now() }, true);
      setTimeout(msgLoop, 9000 + Math.random() * 6000);
    })();
  }
})();
