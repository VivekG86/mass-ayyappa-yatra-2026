// App shell: bottom navigation, install-as-app (PWA), service worker and small toasts.
(function () {
  const $ = (id) => document.getElementById(id);
  const views = ['gate', 'roll', 'trip', 'info', 'notify', 'food', 'rooms', 'contacts', 'help'];
  // guest = no trip code yet (sees only the code screen), swami = trip code, admin = coordinator code.
  // visitor = guest code: follows the trip on the map (the Yatra screen) and nothing else.
  // Tab order for each role is set in app.css (.appnav order).
  const TABS = {
    guest: ['gate'],
    visitor: ['trip', 'gate'], // gate: to enter the trip code later
    swami: ['trip', 'info', 'food', 'rooms', 'help'],
    admin: ['roll', 'trip', 'notify', 'food', 'rooms', 'contacts', 'help'],
  };
  let role = localStorage.getItem('yatra-role') || 'guest';
  document.body.dataset.role = role;
  const allowed = () => TABS[role] || TABS.guest;
  const home = () => (role === 'admin' ? 'roll' : role === 'swami' || role === 'visitor' ? 'trip' : 'gate'); // the screen the app opens on

  // ---------- views (#roll, #trip, #info, #notify, #food, #rooms, #contacts, #help) ----------
  function show(v) {
    if (v === 'bus') v = role === 'admin' ? 'notify' : 'info'; // old links (#bus) and notifications
    if (!allowed().includes(v)) v = home();
    if (v === 'info' || v === 'notify') { // the bus-time panel lives in whichever of the two is open
      const panel = $('busPanel');
      $('view-' + v).querySelector('.bus-slot').appendChild(panel);
      panel.hidden = false;
    }
    views.forEach((x) => { $('view-' + x).hidden = x !== v; });
    document.querySelectorAll('.appnav button').forEach((b) => b.classList.toggle('on', b.dataset.view === v));
    document.body.dataset.view = v;
    if (v === 'trip') setTimeout(() => window.dispatchEvent(new Event('resize')), 0); // let the map re-measure
    window.dispatchEvent(new CustomEvent('yatra:view', { detail: v }));
  }
  document.querySelectorAll('.appnav button').forEach((b) => {
    b.onclick = () => {
      const v = b.dataset.view;
      history.replaceState(null, '', v === home() ? location.pathname + location.search : '#' + v);
      show(v);
      window.scrollTo(0, 0);
    };
  });
  window.addEventListener('hashchange', () => show(location.hash.slice(1)));
  show(location.hash.slice(1));
  window.Yatra.showView = (v) => { location.hash = v === home() ? '' : v; show(v); };
  window.Yatra.role = () => role;
  window.Yatra.setRole = (r) => {
    if (r === role) return;
    role = r;
    localStorage.setItem('yatra-role', r);
    document.body.dataset.role = r;
    show(location.hash.slice(1));
    if (r !== 'guest') window.dispatchEvent(new Event('yatra:access')); // reads refused so far can start now
    if (window.Yatra.renderTrip) window.Yatra.renderTrip(); // coordinators get the "actual time" buttons
  };

  // ---------- toast ----------
  let toastT = null;
  window.Yatra.toast = (text, ms) => {
    const t = $('toast');
    t.textContent = text;
    t.hidden = false;
    clearTimeout(toastT);
    toastT = setTimeout(() => { t.hidden = true; }, ms || 3500);
  };

  // ---------- install ----------
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  let deferred = null;
  window.Yatra.pwa = { standalone, ios, canPrompt: () => !!deferred, install };
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e;
    $('installBtn').hidden = false;
    window.dispatchEvent(new Event('yatra:install'));
  });
  window.addEventListener('appinstalled', () => { deferred = null; $('installBtn').hidden = true; });
  async function install() {
    if (deferred) {
      deferred.prompt();
      await deferred.userChoice.catch(() => {});
      deferred = null;
      $('installBtn').hidden = true;
    } else if (role === 'guest' || role === 'visitor') { // the install card is on a screen they don't have
      window.Yatra.toast(ios ? 'In Safari: tap Share (square with an arrow ↑), then “Add to Home Screen”.' : 'Use your browser menu, then “Add to Home screen”.', 8000);
    } else {
      window.Yatra.showView('bus');
      const c = $('installCard');
      if (c) c.scrollIntoView({ behavior: 'smooth' });
    }
  }
  $('installBtn').onclick = install;
  if (!standalone && ios) $('installBtn').hidden = false; // iPhone: the button shows the Add to Home Screen steps

  // ---------- service worker (offline + notifications) ----------
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch((e) => console.warn('Service worker not registered:', e));
  }
})();
