// Paste your free Firebase web-app config here (see README.md, "Set up live tracking").
// While this is null the app still shows the map and itinerary; tracking, attendance, food and alarms stay off.
window.FIREBASE_CONFIG = {
  apiKey: "AIzaSyC8J8MFbb6Ug0YkWeCsu2-aKEkU0f4Kh3s",
  authDomain: "mass-yatra.firebaseapp.com",
  databaseURL: "https://mass-yatra-default-rtdb.firebaseio.com",
  projectId: "mass-yatra",
  appId: "1:919836551173:web:2e5733405e8ecec7a0146c"
};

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
