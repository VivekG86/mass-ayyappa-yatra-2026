// One small data layer for the traveller features (attendance, food, bus time, coordinator tools).
// Uses the free Firebase Realtime Database; until assets/config.js is filled in, the features stay off.
// Paths are relative to trips/<trip id>/ unless they start with "/".
(function () {
  const T = window.TRIP;
  const MODE = window.FIREBASE_CONFIG && window.firebase ? 'live' : 'off';
  const BASE = 'trips/' + T.id + '/';
  const full = (p) => (p.startsWith('/') ? p.slice(1) : BASE + p).replace(/\/+$/, '');

  const store = MODE === 'live' ? liveStore() : offStore();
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
        if (!adminP) {
          adminP = ready.then((uid) => Promise.all([
            db.ref('admins/' + uid).once('value').then((s) => s.val() === true).catch(() => false),
            db.ref(full('coords/' + uid)).once('value').then((s) => s.exists()).catch(() => false),
          ])).then(([a, c]) => a || c).catch(() => false);
        }
        return adminP;
      },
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

})();
