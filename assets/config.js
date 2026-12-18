// Paste your free Firebase web-app config here (see README.md, "Set up live tracking").
// While this is null the site still works: it shows the map and itinerary, and
// index.html?demo=1 plays a simulated drive so you can see how tracking will look.
window.FIREBASE_CONFIG = null;

/* Example — replace with the values Firebase gives you:
window.FIREBASE_CONFIG = {
  apiKey: "AIza...",
  authDomain: "mass-yatra.firebaseapp.com",
  databaseURL: "https://mass-yatra-default-rtdb.firebaseio.com",
  projectId: "mass-yatra",
  appId: "1:1234567890:web:abc123"
};
*/

// Free bus-time notifications (see README, "Bus-time notifications"). Leave null until the push worker is set up;
// the in-app alarm still rings while the app is open.
window.PUSH_CONFIG = {
  url: null,       // e.g. "https://yatra-push.YOUR-NAME.workers.dev"
  publicKey: null, // the public key printed by: node push-worker/make-keys.mjs
};
