# MASS Ayyappa Yatra 2026 — yatra app

An installable phone app (a PWA): one link opens it, and **Install** / **Add to Home Screen** puts it on the phone like a normal app.
Everything is free: no app store, no paid map keys, no server to rent.

| Tab / page | Who uses it | What it does |
|------------|-------------|--------------|
| **Attendance** (coordinators only, opens first) | Coordinators | Type or pick the **Place**, tap each name as they board, set the **back on the bus by** time, call or WhatsApp anyone, change the order of names |
| **Trip** | Everyone, including family at home | Map with all stops, where the bus was last seen (updated every few minutes), itinerary, "Swamiye Saranam" reactions |
| **Bus time** | Swamis | Big "Be back on the bus by 3:15 PM" countdown, alarm sound, phone notifications |
| **Food** | Travellers and sponsors | Each temple's sponsor and menu. People choose their food; live totals plus a "Copy order" text for the sponsor |
| **Help** | Everyone with a code | 🆘 button: every swami's and coordinator's phone rings, shows who needs help, the reason and (if shared) where they are. "I'm on my way" tells the swami help is coming |
| `tracker.html` | Coordinators / the bus phone | Location updates, arrived/left, edit times, call everyone back, people list with phone numbers, food menus, both trip codes |

**Two trip codes.** Nothing is visible without a code: a phone without one sees only the code screen, and the database refuses every read.
- **Swami code**: food choices, bus-time alarms and the Help button. Share it in the yatra WhatsApp group.
- **Coordinator code**: everything above plus Attendance, phone numbers, return times and `tracker.html`.
  Share it only with coordinators: it shows everyone's phone numbers. Codes are not case-sensitive.
Both codes are set on `tracker.html` and kept only in the database, never in this repo. The push worker signs in with the swami code (its `JOIN_CODE` secret): if you change the swami code, update it with `npx wrangler secret put JOIN_CODE`. So are phone numbers, which only coordinator phones can read.

## 1. Set up the free database (about 10 min, one time)

1. Go to <https://console.firebase.google.com>, sign in with a Google account, and click **Create a project** (e.g. `mass-yatra`). Google Analytics is not needed.
2. **Build → Realtime Database → Create database** → pick the US location → start in **locked mode**.
3. **Build → Authentication → Get started → Sign-in method → Anonymous → Enable.**
4. **Project settings (⚙) → Your apps → Web (`</>`)**, register an app (no hosting needed), and copy the `firebaseConfig` values into `assets/config.js` (replace `null`).
   Make sure `databaseURL` is included; it is shown on the Realtime Database page.
5. **Realtime Database → Rules**: replace everything with the contents of [`database.rules.json`](database.rules.json) and click **Publish**.
6. Make the first coordinator: open `tracker.html`, copy the **tracker ID** shown at the bottom, then in **Realtime Database → Data**
   add a key `admins` and under it that ID with the value `true`. Other coordinators just enter the coordinator code in the app.
7. On `tracker.html`: set both **Trip codes**, paste the **People** list (one per line, `Name, phone`), and add **Food** menus for the temples.

The Firebase web config is not a secret, so it is fine to have it in the public site.
The free plan is far more than a 3-day trip needs.

## 2. Bus-time notifications (free, about 15 min, one time)

The in-app alarm rings by itself while the app is open on screen. To also reach **locked phones**, a tiny free
"push worker" on Cloudflare sends the notifications: 15 minutes before, 5 minutes before, at the bus time,
then every minute for 10 minutes until the swami taps **I'm already on the bus** or a coordinator ticks them in Attendance,
plus any "Please return to the bus now" alert a coordinator sends. It uses standard web push, so there's no
third-party app to install.

You need a free Cloudflare account (<https://dash.cloudflare.com/sign-up>, no card needed) and Node.js on a computer.

```bash
cd push-worker
node make-keys.mjs                      # prints a public key, a private key and a coordinator key
npx wrangler login
npx wrangler kv namespace create SUBS   # copy the id it prints into wrangler.toml
```

Edit `push-worker/wrangler.toml`: set the KV `id`, `FIREBASE_DB_URL` (from Firebase) and `VAPID_PUBLIC` (the public key). Then:

```bash
npx wrangler secret put VAPID_PRIVATE_JWK   # paste the private key line
npx wrangler secret put ADMIN_KEY           # paste the coordinator key
npx wrangler deploy                         # prints https://yatra-push.<you>.workers.dev
```

Finally, in `assets/config.js`, set `PUSH_CONFIG.url` to that address and `PUSH_CONFIG.publicKey` to the public key, then publish the site.
Coordinators type the coordinator key once on `tracker.html` → Call back → Notification settings.

How phones get notifications:
- **Android (Chrome):** open the link → **Bus time → Phone notifications → Turn on**. Installing the app is recommended.
- **iPhone (iOS 16.4 or newer):** Apple allows web notifications only for installed apps. In Safari: Share → **Add to Home Screen**,
  open the app from the Home Screen, then **Bus time → Turn on**.
- Notifications use the phone's normal notification sound; a website cannot play a long alarm on a locked phone.
  The loud repeating alarm plays when the app is open. The time's-up notification stays on screen until tapped,
  and on Android it has an **I'm on the bus** button.

The free Cloudflare plan allows about 40 phones per send. Bigger groups are split into batches automatically through the
`SELF` binding in `wrangler.toml`.

## 3. Put the site online

The site is already on GitHub Pages: <https://vivekg86.github.io/mass-ayyappa-yatra-2026/>. Push to `main` and it updates within a few minutes.
Installed apps pick up the new version the next time they're opened with signal.

## 4. On the day

**Bus phone / coordinators (`tracker.html`)**
- Tap **Start sharing location**. The bus location is sent **every 5 minutes** (choose 2–15) while the page is open; it is not tracked all the time.
  If the phone locks, updates pause, and an update is sent as soon as the page is opened again. **📍 Send location now** sends one at any time.
- When an update arrives near a stop, the stop is marked **arrived**. That starts the **bus time** for everyone: the stop's planned departure.
  Use **Arrived / Left / Undo** to correct it. Leaving a stop clears the bus time.
- **Running late?** Edit times → "Late by 20 min, from this stop" → the bus time, countdowns and reminders all move.
- **📣 Call everyone back** rings every phone that has notifications on.

**Swamis (the app)**
- Once: enter your name and the swami code. The name is looked up on the traveller list (part of a name is enough; if several fit, you pick yours). A name that isn't on the list gets the guest view only.
- Coordinators see who has and hasn't logged in under **Attendance → App logins**.
- Turn on notifications on the **Bus time** tab.
- At each stop: watch the **Bus time** countdown; the alarm rings when it is time to be back.
- Choose food for each temple in **Food** before it closes.
- Need help anywhere? **Help → 🆘 Send help alert** (tap twice). Every phone rings; tap **I'm OK now** to cancel.

**Roommates.** Each swami sees only their own room and roommates. Coordinators see every room (**Rooms** tab) and type the hotel's room numbers there. The room list itself lives in Firebase, not in this repo.

**Guests (family and friends at home)**
- Enter your name and the guest code. Coordinators see the guests' names under Attendance → App logins. They see only the Yatra screen: live map and itinerary, and can send prayers. The database refuses them everything else. Coordinators set the code on `tracker.html` → Trip codes.
- A swami who used the guest code by mistake: **Move to swami** next to the name (Attendance → App logins → Guests), pick the traveller. Or the swami enters the swami code from the link at the bottom of the Yatra screen.

**Attendance.** Open Attendance before leaving a stop. The **Place** box at the top starts on the stop being left. Tap it to pick another, or type: matching places are suggested, and a name that isn't in the list is saved as a new place (coordinators can remove added places with ✕). Tap a name to mark them on the bus; tap again to undo. Only coordinators tick names. **Back on the bus by**: pick a time and tap **Set**; every swami's countdown and alarm follow it (**Clear** removes it). The same time can be changed, moved by 10 or 30 minutes, or turned off for everyone under **Notification**. A time set by hand is kept until the bus leaves that stop. Anyone can tap **I'm already on the bus** to quiet their own phone for that stop; it does not tick attendance. 📞 and 💬 call or WhatsApp a swami. **↕ Change order** moves names up or down for everyone.
**Food.** Each temple card shows the sponsor, the menu and live totals. **Copy order for the sponsor** gives a WhatsApp-ready list with item counts and names.

### Fixing times (Edit times on `tracker.html`)

- **Running late or early?** "Late by 45 min, from Sri Venkateswara Temple" → **Shift planned times** moves that stop and all later ones. **Reset to original plan** undoes it.
- **One stop:** open it, change **Actual Arrived / Left** or **Planned Arrive / Depart**, tap **Save**. The new planned time replaces the Est. time on the Yatra screen, and early/late is counted from it.
- All times are US Eastern, even if the phone is set to another time zone.

## Changing the plan

Edit `assets/itinerary.js` (times, names, notes). The home stop shows only "Troy, MI" because the site is public.
If you add or move stops, the dashed road line in `assets/route.js` will not follow the change. Ask to regenerate it.

## Try it locally

```bash
python3 -m http.server 8787
```

Then open <http://localhost:8787/> and <http://localhost:8787/tracker.html>. Attendance, food and alarms need the Firebase setup above.
