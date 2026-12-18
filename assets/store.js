// One small data layer for the traveller features (roll call, food, bus time, coordinator tools).
// Live: the free Firebase Realtime Database. ?demo=1: a pretend database kept in this browser's
// localStorage, shared between index.html?demo=1 and tracker.html?demo=1 (open both to try it).
// Paths are relative to trips/<trip id>/ unless they start with "/".
(function () {
  const T = window.TRIP;
  const DEMO = new URLSearchParams(location.search).has('demo');
  const MODE = DEMO ? 'demo' : window.FIREBASE_CONFIG && window.firebase ? 'live' : 'off';
  const BASE = 'trips/' + T.id + '/';
  const full = (p) => (p.startsWith('/') ? p.slice(1) : BASE + p).replace(/\/+$/, '');

  const store = MODE === 'live' ? liveStore() : MODE === 'demo' ? demoStore() : offStore();
  store.mode = MODE;
  window.Yatra.store = store;

  function liveStore() {
    if (!firebase.apps.length) firebase.initializeApp(window.FIREBASE_CONFIG);
    const db = firebase.database();
    // Wait for the saved sign-in first, so two scripts never create two anonymous users.
    const ready = new Promise((resolve, reject) => {
      let asked = false;
      firebase.auth().onAuthStateChanged((u) => {
        if (u) resolve(u.uid);
        else if (!asked) { asked = true; firebase.auth().signInAnonymously().catch(reject); }
      });
    });
    let adminP = null;
    return {
      ready,
      on(p, cb, onErr) {
        const r = db.ref(full(p));
        const h = r.on('value', (s) => cb(s.val()), (e) => onErr && onErr(e));
        return () => r.off('value', h);
      },
      get(p) { return db.ref(full(p)).once('value').then((s) => s.val()); },
      set(p, v) { return db.ref(full(p)).set(v); },
      update(p, o) { return db.ref(full(p)).update(o); },
      newKey() { return db.ref().push().key; },
      onConnected(cb) { db.ref('.info/connected').on('value', (s) => cb(!!s.val())); },
      isAdmin() {
        if (!adminP) adminP = ready.then((uid) => db.ref('admins/' + uid).once('value')).then((s) => s.val() === true).catch(() => false);
        return adminP;
      },
    };
  }

  function demoStore() {
    const KEY = 'yatra-demo-db';
    const listeners = new Set();
    const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } };
    let tree = load();
    if (!tree.seeded) { tree = demoSeed(); localStorage.setItem(KEY, JSON.stringify(tree)); }
    // A fresh "time to return" a few minutes away, so the Bus time screen and alarm can be tried.
    const bb = getAt(tree, full('boardBy'));
    if (!bb || bb.at < Date.now() - 10 * 60000) {
      setAt(tree, full('boardBy'), { i: 3, name: T.stops[3].name, at: Math.ceil((Date.now() + 2.5 * 60000) / 60000) * 60000 });
      localStorage.setItem(KEY, JSON.stringify(tree));
    }

    function getAt(t, path) {
      let o = t;
      for (const k of path.split('/')) { if (o == null || typeof o !== 'object') return null; o = o[k]; }
      return o === undefined ? null : o;
    }
    function setAt(t, path, v) {
      const ks = path.split('/');
      let o = t;
      for (let i = 0; i < ks.length - 1; i++) { if (o[ks[i]] == null || typeof o[ks[i]] !== 'object') o[ks[i]] = {}; o = o[ks[i]]; }
      if (v == null) delete o[ks[ks.length - 1]];
      else o[ks[ks.length - 1]] = JSON.parse(JSON.stringify(v));
    }
    function notify() {
      listeners.forEach((l) => {
        const v = getAt(tree, l.path), j = JSON.stringify(v);
        if (j !== l.last) { l.last = j; l.cb(v == null ? null : JSON.parse(j)); }
      });
    }
    function commit() { localStorage.setItem(KEY, JSON.stringify(tree)); setTimeout(notify, 0); return Promise.resolve(); }
    window.addEventListener('storage', (e) => { if (e.key === KEY) { tree = load(); notify(); } });

    return {
      ready: Promise.resolve('demo-me'),
      on(p, cb) {
        const l = { path: full(p), cb, last: undefined };
        listeners.add(l);
        setTimeout(() => { const v = getAt(tree, l.path); l.last = JSON.stringify(v); cb(v); }, 0);
        return () => listeners.delete(l);
      },
      get(p) { return Promise.resolve(getAt(tree, full(p))); },
      set(p, v) { setAt(tree, full(p), v); return commit(); },
      update(p, o) { Object.entries(o).forEach(([k, v]) => setAt(tree, full(p) + '/' + k, v)); return commit(); },
      newKey() { return 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); },
      onConnected(cb) { cb(true); },
      isAdmin() { return Promise.resolve(true); },
      resetDemo() { localStorage.removeItem(KEY); location.reload(); },
    };
  }

  function offStore() {
    const no = () => Promise.reject(new Error('Firebase is not set up yet (see README).'));
    return {
      ready: new Promise(() => {}),
      on() { return () => {}; },
      get: no, set: no, update: no,
      newKey() { return ''; },
      onConnected(cb) { cb(false); },
      isAdmin() { return Promise.resolve(false); },
    };
  }

  // Pretend data for ?demo=1
  function demoSeed() {
    const names = ['Arun Kumar', 'Bala Subramanian', 'Deepa Raman', 'Ganesh Iyer', 'Hari Prasad', 'Indira Nair',
      'Jagan Mohan', 'Karthik Raja', 'Lakshmi Narayanan', 'Mahesh Babu', 'Meena Krishnan', 'Murali Dharan',
      'Nandini Rao', 'Pradeep Menon', 'Priya Shankar', 'Rajesh Pillai', 'Ravi Chandran', 'Saravanan M',
      'Senthil Kumar', 'Shanthi Venkat', 'Srinivasan R', 'Suresh Babu', 'Uma Mahesh', 'Venkatesh Gopal'];
    const people = {};
    names.forEach((n, i) => { people['p' + (i + 1)] = { n, o: i }; });
    const menu = (list) => { const o = {}; list.forEach((n, i) => { o['m' + (i + 1)] = { n, o: i }; }); return o; };
    const day = (iso, h, m) => Date.parse(iso.slice(0, 11) + String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ':00-05:00');
    const S = T.stops;
    const trip = {
      people,
      food: {
        3: { sponsor: 'Iyer & Nair families', items: menu(['Veg meals box', 'Curd rice', 'Chapati + kurma', 'Kids meal']),
          by: day(S[3].arrive, 11, 0), note: 'Temple canteen — pick up at the side entrance.' },
        4: { sponsor: 'Raman family', items: menu(['Idli + vada', 'Pongal', 'Masala dosa']), by: day(S[4].arrive, 15, 0) },
        7: { sponsor: 'MASS Detroit group', items: menu(['Prasadam lunch', 'Lemon rice', 'Tea / coffee']), by: day(S[7].arrive, 6, 0),
          note: 'Lunch after the Ayyappa pooja.' },
      },
      orders: { 3: {} },
      att: { 0: {} },
    };
    const items3 = ['m1', 'm1', 'm2', 'm3', 'm1', 'm4'];
    names.slice(2, 16).forEach((_, i) => { trip.orders[3]['p' + (i + 3)] = { [items3[i % items3.length]]: 1 }; });
    trip.orders[3].p17 = { none: 1 };
    names.forEach((_, i) => { if (i % 7 !== 3) trip.att[0]['p' + (i + 1)] = Date.now() - (40 - i) * 60000; });
    const tree = { seeded: true, trips: { [T.id]: trip } };
    tree.trips[T.id].secret = { joinCode: 'SARANAM' };
    return tree;
  }
})();
