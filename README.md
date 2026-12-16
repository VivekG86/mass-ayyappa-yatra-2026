# MASS Ayyappa Yatra 2026 — live tracking site

Everything here is free: no paid map keys, no server to run.

| Page | Who opens it | What it does |
|------|--------------|--------------|
| `index.html` | Families, devotees, anyone with the link | Map with all stops, the road route, the bus's live position and driven trail, the itinerary with Visited / Here now / Next + ETA, "Swamiye Saranam" emoji reactions and the blessings wall |
| `tracker.html` | **One phone in the van** (plus a backup phone if you like) | Shares that phone's GPS location every ~20 s and marks stops as arrived/departed automatically |
| `index.html?demo=1` | You, to try it out | Plays a sped-up simulated drive along the real route, with pretend visitors sending reactions and blessings |

**How it works.** The map is [Leaflet](https://leafletjs.com) with OpenStreetMap tiles (free, no key).
The road route was calculated once and saved in `assets/route.js`. The van phone uses the browser's location
permission ("Allow location?"), and the position goes through a free **Firebase Realtime Database**, which pushes it
to every open map instantly. Viewers never share their own location; only the van phone does.

## 1. Set up live tracking (about 10 min, free, one time)

1. Go to <https://console.firebase.google.com>, sign in with a Google account, and click **Create a project** (e.g. `mass-yatra`). Google Analytics is not needed.
2. **Build → Realtime Database → Create database** → pick the US location → start in **locked mode**.
3. **Build → Authentication → Get started → Sign-in method → Anonymous → Enable.**
4. **Project settings (⚙) → Your apps → Web (`</>`)**, register an app (no hosting needed), and copy the `firebaseConfig` values into `assets/config.js` (replace `null`).
   Make sure `databaseURL` is included; it is shown on the Realtime Database page.
5. **Realtime Database → Rules**: replace everything with the contents of [`database.rules.json`](database.rules.json) and click **Publish**.
6. Publish the site (step 2 below), open `tracker.html` on the bus phone, and copy the **tracker ID** shown at the bottom.
7. **Realtime Database → Data**: hover the top line, click **+**, and add a key `admins`. Under it add a child with the
   tracker ID as the key and `true` as the value. Do the same for a backup phone if you have one.

What the rules allow:
- **Everyone** can watch the map, send emoji reactions and post on the blessings wall. Opening the site never shares their location.
- **Only phones listed under `admins`** can send the bus location, mark stops, post "🚌 From the bus" updates and delete wall messages.
  If an admin phone opens the main page, it sees a "Post as bus update" option and Delete buttons.
- Wall messages are limited to 200 characters, and each visitor can post at most once every 15 seconds.

The Firebase web config is not a secret, so it is fine to have it in the public site.
The free plan (1 GB stored, 10 GB/month downloads) is far more than a 3-day trip needs.

## 2. Put the site online (free, HTTPS is required for phone GPS)

Pick one:

- **Netlify Drop** (easiest): go to <https://app.netlify.com/drop> and drag this whole `yatra` folder onto the page. You get a link like `https://mass-yatra.netlify.app`.
- **GitHub Pages**: push this folder to a repo → Settings → Pages → deploy from the `main` branch.
- **Firebase Hosting** (same project): `npm i -g firebase-tools && firebase init hosting && firebase deploy`.

Share `https://…/` in the WhatsApp group. Keep the `tracker.html` link to the van team.

## 3. On the day: the van phone

- **Plug it into the car charger.** GPS with the screen on uses a lot of battery.
- Open `tracker.html`, tap **Start sharing location**, and allow location (choose "Allow while using" / "Precise").
- **Keep the page in front with the screen on.** The page asks the phone to keep the screen awake.
  If it shows "not supported", set Auto-Lock to Never (iPhone: Settings → Display & Brightness → Auto-Lock) for the trip.
  Phones pause location for web pages that are in the background or behind a locked screen.
- If you reload the page, sharing resumes by itself. Positions taken with no signal are sent when signal returns.
- Stops are marked when the van comes within a few hundred metres. Use **Arrived / Left / Undo** to correct them.
- At the hotel overnight you can tap **Stop sharing**. Tap Start again in the morning.

### Fixing times from the bus phone (Edit times)

At the bottom of `tracker.html`, **Edit times** lets the bus phones change times, and everyone's map updates right away:

- **Running late or early?** Choose "Late by 45 min, from Sri Venkateswara Temple" and tap **Shift planned times**.
  That stop and every stop after it move by 45 minutes. **Reset to original plan** undoes all planned-time changes.
- **One stop:** tap a stop to open it.
  - **Actual Arrived / Left** are the real times. Change them if a stop was marked at the wrong time, or tap **Clear** to remove a mark.
  - **Planned Arrive / Depart** change just that stop's schedule.
  - Tap **Save**. Stops with changed planned times show "updated" on the public map.

All times are US Eastern, even if the phone is set to another time zone.
To try it without Firebase, open `tracker.html?demo=1` and `index.html?demo=1` side by side in the same browser.

**Backup (also free):** a trip leader can also share their location in Google Maps (Share location → Until you turn this off)
with a few family members. That keeps working in the background and is a good safety net next to the website.

## Changing the plan

Edit `assets/itinerary.js` (times, names, notes). Stop coordinates are already set.
The home stop shows only "Troy, MI", not the house address, because the site is public.
If you add or move stops, the dashed road line in `assets/route.js` will not follow the change. Ask to regenerate it.

## Try it locally

```bash
python3 -m http.server 8787
```

Then open <http://localhost:8787/?demo=1>.
